// B-rep modülü (OCCT WASM) arayüzü: OCCT / BREPMODUL / OCCTKUR / OCCTINSTALL komutu — durum, onaylı indirme, dosyadan kurma,
// deneme, kaldırma ve lisans metinleri. Mantık: src/brep/runtime.js (saf). Belge: docs/features/brep-runtime.md
//
// Gizlilik (KVKK): indirme bir ağ çıkışıdır. Varsayılan kapalı; yalnız bu diyalogdaki açık onayla ve yalnız sabit kaynak
// kökenlerine yapılır. Çizim/proje verisi gönderilmez. Onay olmadan (ör. bir .vcad açılırken) hiçbir indirme başlamaz.
import * as extApi from '../ext-api.js';
import { registerCommand, registerAction, registerMenuItem, registerInit, getHost } from '../ext-api.js';
import { t, getLang } from '../i18n.js';
import { getBrepRuntime } from '../brep/runtime.js';
import { describeError, BREP_ERR } from '../brep/errors.js';
import { detectWasmFeatures } from '../brep/caps.js';
import { OCCT_VERSION, OCCT_LICENSE, OCCT_UPSTREAM, OCCT_GLUE_DIR, OCCT_LICENSE_FILES, downloadSummary } from '../brep/manifest.js';
import { connectEgressGate } from '../brep/egress-link.js';

const mb = (bytes) => new Intl.NumberFormat(getLang(), { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(bytes / 1e6);
const storeName = (kind) => ({ desktop: t('uygulama veri klasörü'), opfs: t('tarayıcının özel dosya alanı (OPFS)'), cache: t('tarayıcı önbelleği (Cache Storage)'), memory: t('yalnız bu oturum (kalıcı depolama yok)') }[kind] || kind || '?');
const missingName = (m) => ({ simd: 'SIMD', 'tail-call': t('kuyruk çağrısı'), exceptions: t('WASM istisnaları'), webassembly: 'WebAssembly', validate: t('ikili doğrulanamadı') }[m] || m);

let egress = null;
const shown = new Set(); // oturum başına bir kez gösterilen geri düşme iletileri

function H() { return getHost(); }
function h(...a) { return H().h(...a); }

/** Hata iletisini arayüz dilinde ver ({missing} yer tutucusu çevrilmiş adlarla) */
function errText(err) {
  if (err?.code === BREP_ERR.UNSUPPORTED && err.params?.missing) {
    return describeError({ ...err, name: 'BrepRuntimeError', params: { ...err.params, missing: String(err.params.missing).split(/,\s*/).map(missingName).join(', ') } }, t);
  }
  return describeError(err, t);
}

/** Onay diyaloğu: boyut, kaynaklar, gönderilen veri, saklama yeri ve lisans gösterilir. true → indir */
async function askConsent(summary) {
  const rt = getBrepRuntime();
  const info = await rt.cacheInfo().catch(() => ({ storeKind: null }));
  const yes = await H().openDlg((f, resolve, close) => {
    f.append(
      h('h2', {}, t('B-rep modülünü indir')),
      h('p', {}, t('Kesin katı modelleme (B-rep), STEP ve kesin görünüşler için açık kaynak OCCT geometri çekirdeği (occt-wasm {version}) bir kez indirilecek.', { version: summary.version })),
      h('ul', { class: 'muted' },
        h('li', {}, summary.maxDownloadBytes > summary.downloadBytes
          ? t('İndirme boyutu: {size} MB (yedek kaynaklarda en çok {max} MB; açılınca {installed} MB)', { size: mb(summary.downloadBytes), max: mb(summary.maxDownloadBytes), installed: mb(summary.installedBytes) })
          : t('İndirme boyutu: {size} MB (açılınca {installed} MB)', { size: mb(summary.downloadBytes), installed: mb(summary.installedBytes) })),
        h('li', {}, t('Kaynak: {hosts} (sırayla denenir)', { hosts: summary.hosts.join(', ') })),
        h('li', {}, t('Gönderilen: yalnız standart indirme isteği (IP adresiniz ve tarayıcı kimliği). Çizim ve proje verisi, çerez ve sayfa adresi gönderilmez.')),
        h('li', {}, t('Dosya SHA-256 özetiyle doğrulanır ve bu bilgisayarda saklanır: {store}. Sonra çevrimdışı çalışır.', { store: storeName(info.storeKind) })),
        h('li', {}, t('Lisans: {license}. Bu yazılım Open CASCADE Technology yazılımının olanaklarını kullanır.', { license: summary.license })),
        egress?.kind === 'gate' ? h('li', {}, t('İndirme gizlilik kapısından geçer: kapı bu hedef için izin ve her istek için önizleme sorar; istek denetim kaydına yazılır.')) : null),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(false); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, 'data-act': 'occt-download', onclick: () => { resolve(true); close(); } }, t('İndir'))));
  });
  if (!yes) return false;
  showProgress();
  return true;
}

/** İndirme ilerlemesi (diyalog; bitince kendiliğinden kapanır) */
function showProgress() {
  const rt = getBrepRuntime();
  const bar = h('progress', { max: '1', value: '0', style: 'width:100%' });
  const txt = h('div', { class: 'muted' }, t('Bağlanılıyor…'));
  let off = null;
  H().openDlg((f, resolve, close) => {
    f.append(h('h2', {}, t('B-rep modülü indiriliyor')), bar, txt,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Arka planda sürsün'))));
    off = rt.on((type, d) => {
      if (type === 'progress') {
        if (d.total) bar.value = Math.min(1, d.done / d.total);
        txt.textContent = t('{done} / {total} MB ({source})', { done: mb(d.done), total: d.total ? mb(d.total) : '?', source: d.source });
      } else if (type === 'state' && d.state !== 'loading') { off?.(); off = null; resolve(null); close(); }
    });
  }).then(() => { off?.(); });
}

/** Çalışma zamanı olayları: geri düşmeler bir kez Türkçe ileti olarak gösterilir */
function onRuntimeEvent(type, d) {
  if (type !== 'fallback') return;
  const key = d?.reason || 'x';
  if (shown.has(key)) return;
  shown.add(key);
  try { H()?.toast(errText(d.error || { code: key, params: {} }), key !== BREP_ERR.WORKER_CRASH); } catch { /* arayüz yok */ }
}

registerInit(() => {
  // egress-gate kuruluysa hedef kaydedilir ve indirme egressSend ile yapılır (rıza, önizleme, denetim kaydı; masaüstünde ana
  // süreç). egress-gate API'si yoksa yerel tek seferlik kapı + doğrudan fetch. Ayrıntı: src/brep/egress-link.js
  egress = connectEgressGate(extApi, { tr: (s) => t(s), summary: () => t('OCCT WASM modülünün indirilmesi (GET, gövde yok; çizim verisi gönderilmez)') });
  const rt = getBrepRuntime();
  rt.configure({ consent: askConsent, egress });
  rt.on(onRuntimeEvent);
});

async function licenseText(file) {
  try {
    const r = await fetch(new URL(OCCT_GLUE_DIR + file, document.baseURI));
    return r.ok ? await r.text() : t('Dosya okunamadı: {file}', { file });
  } catch { return t('Dosya okunamadı: {file}', { file }); }
}

async function openDialog() {
  const rt = getBrepRuntime();
  const body = h('div', { 'data-occt': 'body' });
  const out = h('pre', { style: 'max-height:40vh;overflow:auto;white-space:pre-wrap;font-size:12px;display:none' });
  const render = async () => {
    const info = await rt.cacheInfo().catch(() => ({ cached: false }));
    const caps = detectWasmFeatures();
    const st = rt.status();
    const sum = downloadSummary();
    const rows = [
      [t('Sürüm'), `occt-wasm ${OCCT_VERSION}`],
      [t('Durum'), info.cached ? (info.meta?.modified ? t('kurulu (değiştirilmiş modül, sabit özetle doğrulanmadı)') : t('kurulu, doğrulandı')) : t('kurulu değil')],
      [t('Boyut'), info.cached ? t('{size} MB', { size: mb(info.bytes) }) : t('indirme {size} MB, yedek kaynaklarda en çok {max} MB (açılınca {installed} MB)', { size: mb(sum.downloadBytes), max: mb(sum.maxDownloadBytes), installed: mb(sum.installedBytes) })],
      [t('Saklama yeri'), storeName(info.storeKind)],
      [t('Ortam desteği'), caps.ok ? t('uygun (SIMD, kuyruk çağrısı, WASM istisnaları)') : t('eksik: {missing}', { missing: caps.missing.map(missingName).join(', ') })],
      [t('Çekirdek'), st.state === 'ready' ? t('yüklü ({mode}, {ms} ms)', { mode: st.mode === 'worker' ? t('arka plan işlemi') : t('ana işlem'), ms: st.loadMs }) : t('yüklü değil')],
      [t('Lisans'), OCCT_LICENSE],
    ];
    body.replaceChildren(
      h('p', { class: 'muted' }, t('Kesin katı modelleme (B-rep), STEP ve kesin görünüşler açık kaynak Open CASCADE Technology (OCCT) çekirdeğini kullanır. Modül kuruluma dahil değildir; onayınızla bir kez indirilir, bu bilgisayarda saklanır ve sonra çevrimdışı çalışır. Modül yokken katı işlemleri ağ (mesh) çekirdeğiyle sürer.')),
      h('table', { class: 'grid' }, ...rows.map(([k, v]) => h('tr', {}, h('td', {}, k), h('td', {}, v)))),
      h('div', { class: 'actions', style: 'justify-content:flex-start;flex-wrap:wrap' },
        !info.cached ? h('button', { class: 'btn primary', type: 'button', 'data-act': 'install', onclick: install }, t('İndir…')) : null,
        h('button', { class: 'btn', type: 'button', 'data-act': 'file', onclick: () => fileInput.click() }, t('Dosyadan yükle…')),
        info.cached ? h('button', { class: 'btn', type: 'button', 'data-act': 'test', onclick: test }, t('Dene')) : null,
        info.cached ? h('button', { class: 'btn', type: 'button', 'data-act': 'remove', onclick: remove }, t('Kaldır')) : null,
        h('button', { class: 'btn', type: 'button', 'data-act': 'license', onclick: showLicenses }, t('Lisanslar ve kaynak'))),
      h('label', { class: 'muted' }, modChk, ' ', t('Değiştirilmiş ya da kendi derlediğim modülü kabul et (LGPL-2.1 §6; sabit özetle doğrulanmaz)')),
      out);
  };
  const modChk = h('input', { type: 'checkbox' });
  const fileInput = h('input', { type: 'file', accept: '.tgz,.gz,.tar,.wasm', style: 'display:none', onchange: async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const r = await rt.installFromFile(new Uint8Array(await file.arrayBuffer()), file.name, { allowModified: modChk.checked });
      H().toast(r.modified ? t('Değiştirilmiş B-rep modülü kuruldu (SHA-256 {sha}…)', { sha: r.sha256.slice(0, 12) }) : t('B-rep modülü dosyadan kuruldu ve doğrulandı'));
    } catch (err) { H().toast(errText(err), true); }
    render();
  } });
  async function install() {
    try { await rt.ensure({ interactive: true }); H().toast(t('B-rep modülü hazır')); } catch (err) { if (err?.code !== BREP_ERR.NO_CONSENT) H().toast(errText(err), true); }
    openDialog();
  }
  async function test() {
    try {
      const st = await rt.ensure({ interactive: false });
      const vol = await rt.withScope(async (s) => s.call('getVolume', await s.call('makeBox', 20, 20, 20)));
      out.style.display = '';
      out.textContent = t('Hazır: {mode}, yükleme {ms} ms. Deneme kutusu 20×20×20 hacmi: {v}', { mode: st.mode === 'worker' ? t('arka plan işlemi') : t('ana işlem'), ms: st.loadMs, v: Math.round(vol * 1e6) / 1e6 });
    } catch (err) { H().toast(errText(err), true); }
    render();
  }
  async function remove() {
    if (H().confirm && !(await H().confirm(t('B-rep modülünü kaldır'), t('İndirilen modül bu bilgisayardan silinsin mi? Tekrar gerektiğinde yeniden indirme onayı istenir.'), t('Kaldır')))) { openDialog(); return; }
    try { await rt.remove(); H().toast(t('B-rep modülü kaldırıldı')); } catch (err) { H().toast(errText(err), true); }
    openDialog();
  }
  async function showLicenses() {
    out.style.display = '';
    const parts = [t('Bu yazılım Open CASCADE Technology yazılımının olanaklarını kullanır.'), t('Kaynak kodu ve yeniden derleme: {url}', { url: OCCT_UPSTREAM }), ''];
    for (const f of ['occt-wasm.SOURCE.txt', ...OCCT_LICENSE_FILES.filter((x) => x !== 'SOURCE.txt')]) parts.push(`===== ${f} =====`, await licenseText(f), '');
    out.textContent = parts.join('\n');
  }
  await render();
  return H().openDlg((f, resolve, close) => {
    f.append(h('h2', {}, t('B-rep modülü (OCCT)')), body, fileInput,
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
  });
}

// Komut adları çevrilmez; Türkçe ve İngilizce adların ikisi de kayıtlıdır
registerCommand(['OCCT', 'BREPMODUL', 'BREPMODÜL', 'OCCTKUR', 'OCCTINSTALL', 'BREPRUNTIME'], 'occtruntime');
registerAction('occtruntime', () => openDialog());
registerMenuItem({ label: t('B-rep modülü (OCCT): indir, durum, lisanslar…'), kbd: 'OCCT', run: () => getHost().editor.run('OCCT') });
