// Onaya göndermeden ön kontrol (Ü8A): ONKONTROL / PRECHECK. "Ön kontrol" sekmesi: profil seçimi, kontrol listesi (madde
// durumu), bulgular (tıkla → nesneyi seç ve yakınlaş), PDF / CSV. ONKONTROLAYAR / PRECHECKSET: projeye özel profil ayarı.
// Saf mantık: src/precheck.js · PDF: src/precheckreport.js · Belge: docs/features/precheck.md
// Yok sayılmış bulgular ve değiştirilen profil ayarları gizlenmez: sekmede, PDF'te ve CSV'de ayrı listelenir, sonuç "temiz" çıkmaz.
// ONKONTROL çizimi değiştirmez (inceleme modunda çalışır); seçilen profil uygulama tercihidir (tarayıcıda saklanır).
// ONKONTROLAYAR proje verisine yazar (project.ext.precheck) — inceleme modunda yasaktır.
import { registerCommand, registerAction, registerMenuItem, registerTab, getHost, getSysvar, extData } from '../ext-api.js';
import { runPrecheck, customizeProfile, statusText, precheckCsv, PROFILES, PROFILE_IDS, CATEGORIES, catLabel, TB_LABELS } from '../precheck.js';
import { buildPrecheckPdf } from '../precheckreport.js';
import { resolveRefs, parseIgnoreStore, mergeIgnoreStores, newIgnoreStore } from '../rules.js';
import { TB_TAGS } from '../titleblock.js';
import { goTo } from './messages.js';
import { docState } from './rules.js';
import { docStamp, stampValid, onDocLoad } from '../docstamp.js';
import { resultWatch } from '../resultwatch.js';
import { t, tn, tc, getLang, getOutLang, withOutLang } from '../i18n.js';

const KEY = 'precheck';
const PREF = 'voltcad.precheck';
const H = () => getHost();
const model = () => H()?.modelDoc || H()?.doc || null;
const msg = (s, err = false) => { const h = H(); if (h?.app?.message) h.app.message(s, err); else h?.toast?.(s, err); };
const docName = () => H()?.app?.fileName || model()?.name || '';
const baseName = (s) => String(s || 'cizim').replace(/\.[^.]+$/, '') || 'cizim';

/** Oturum durumu: son sonuç (stamp: ait olduğu belge yüklemesi), süzgeç; profile: uygulama tercihi, choice: bu çizimde seçilen profil */
export const PC = { res: null, ctx: null, stamp: null, filter: 'open', cat: '', profile: 'edas', choice: null };
try { const o = JSON.parse(globalThis.localStorage?.getItem(PREF) || 'null'); if (PROFILE_IDS.includes(o?.profile)) PC.profile = o.profile; } catch { /* yok say */ }
const savePref = () => { try { globalThis.localStorage?.setItem(PREF, JSON.stringify({ profile: PC.profile })); } catch { /* yok say */ } };

/** Çizim ve proje dışında sonucu belirleyenler: profil, yok saymalar, katmanların durumu */
const inputs = () => [activeProfile(), docState(model()).ignore?.items, H()?.project?.()?.ext?.rules?.ignored, [...(model()?.layers?.values?.() || [])].map(({ uid, ...L }) => L)];
const watch = resultWatch(() => paintStatus(), inputs);

/** Projeye özel profil ayarı (salt okunur erişim: yoksa boş nesne, proje verisine yazmaz) */
function projectOverrides() {
  const P = H()?.project?.();
  const o = P?.ext?.[KEY];
  return o && typeof o === 'object' ? o : {};
}
/** Etkin temel profil: bu çizimde listeden seçilen > projede kayıtlı > uygulama tercihi */
function activeBase() {
  const ov = projectOverrides();
  return PC.choice || (PROFILE_IDS.includes(ov.base) ? ov.base : PC.profile);
}
/** Etkin profil (temel + projeye özel ayar) */
export function activeProfile() {
  const base = activeBase();
  return customizeProfile(base, projectOverrides().profiles?.[base] || null);
}

/** Sonuç başka bir çizime aitse (dosya açıldı / yeni çizim) atar */
function dropStale() {
  if (PC.res && !stampValid(PC.stamp, model())) PC.res = PC.ctx = PC.stamp = null;
}
/** Çizim yüklenince: sonuç, süzgeç ve oturum profili sıfırlanır; sekme, proje verisi de değiştikten sonra yenilenir */
function onLoad() {
  PC.res = PC.ctx = PC.stamp = PC.choice = null; PC.cat = '';
  queueMicrotask(() => { try { refresh(); } catch (err) { console.warn('Ön kontrol sekmesi', err); } });
}

/** Denetim metinleri çıktı dilinde üretilir; pencerede arayüz dilinde gösterilir (PDF ve CSV: outRes) */
const inUi = (fn) => withOutLang(getLang(), fn);
/** Ön kontrolü çalıştırır (çizimi değiştirmez) */
function check() {
  const P = H().project?.() || null;
  // yok sayılan kural bulguları (MESAJLAR): belge durumu + proje girdileri — salt okunur birleşim (proje verisine yazılmaz)
  let ignored = null;
  try {
    ignored = mergeIgnoreStores(newIgnoreStore(), docState(model()).ignore);
    const pi = P?.ext?.rules?.ignored;
    if (pi && typeof pi === 'object') mergeIgnoreStores(ignored, parseIgnoreStore({ items: pi }));
  } catch { ignored = null; }
  return runPrecheck({ doc: model(), project: P ? { list: P.list || [], source: P.source || null, meta: P.meta || {} } : null, profile: activeProfile(), ignored }, { keepCtx: true });
}
export function runNow({ quiet = false } = {}) {
  if (!H() || !model()) return null;
  const res = inUi(check);
  PC.ctx = res.ctx; delete res.ctx;
  PC.res = res;
  PC.stamp = docStamp(model());
  onDocLoad(model(), onLoad);
  watch.arm(model());
  if (!quiet) msg(`${t('Ön kontrol')}: ${inUi(() => statusText(res))}`, res.status === 'blocked');
  refresh();
  return res;
}

// Dışa aktarma her zaman yeniden denetler: eski bir sonuç ("temiz") güncel durum gibi yazılmaz
/** Güncel sonucun belge dilindeki eşi: aynı denetim, aynı sonuç */
function outRes() {
  const res = runNow({ quiet: true });
  return res && getLang() !== getOutLang() ? check() : res;
}
async function exportPdf() {
  const res = outRes();
  if (!res) return;
  const P = H()?.project?.() || {};
  const bytes = await buildPrecheckPdf(res, { project: P.meta?.project || baseName(docName()), file: docName(), user: getSysvar('LOGINNAME', '') || '' });
  await H().saveBlob(`${baseName(docName())}_on_kontrol.pdf`, bytes, 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
}
async function exportCsv() {
  const res = outRes();
  if (!res) return;
  await H().saveBlob(`${baseName(docName())}_on_kontrol.csv`, precheckCsv(res), 'text/csv;charset=utf-8', [{ name: 'CSV', extensions: ['csv'] }]);
}

/** Bulguya git: başvurular tembel tamamlanır (devre → yük sembolleri + güzergâh), sonra MESAJLAR ile aynı seç / yakınlaş */
function goFinding(f) {
  if (!stampValid(PC.stamp, model())) { dropStale(); refresh(); return; } // başka çizimin nesne kimlikleri
  try { resolveRefs(f, PC.ctx?.rulesCtx?.() || null); } catch { /* başvuru yok */ }
  try { goTo(f); } catch (err) { msg(err.message, true); }
}

// ---------------- sekme ----------------
let panelEl = null;
const visible = () => !!panelEl && panelEl.isConnected !== false;
function refresh() { if (visible()) render(panelEl); }
function showTab() {
  const b = typeof document !== 'undefined' && document.querySelector(`.tab[data-tab="x-${KEY}"]`);
  if (b) b.click(); else refresh();
}
const SEV_COLOR = { error: 'var(--danger, #d32f2f)', dimfail: 'var(--dimfail)', warning: 'var(--warn)', info: 'var(--muted, #888)', unchecked: 'var(--unchecked)' };
const ST_TXT = () => ({ pass: t('uygun'), fail: t('hata'), warn: t('uyarı'), info: t('bilgi'), skip: t('uygulanmadı'), off: t('kapalı'), error: t('kontrol edilemedi') });
const ST_COLOR = { pass: 'var(--ok)', fail: 'var(--danger, #d32f2f)', warn: 'var(--warn)', info: 'var(--muted, #888)', skip: 'var(--muted, #888)', off: 'var(--muted, #888)', error: 'var(--unchecked)' };

/** Sonuç satırı. Çizim, proje ya da ayar denetimden sonra değiştiyse sonuç eskidir: "hazır" yeşil gösterilmez, uyarı yazılır */
function statusNodes() {
  const res = PC.res, { h } = H(), old = watch.stale();
  return [
    old ? h('div', { style: 'color:var(--unchecked);font-weight:600' }, t('Bu sonuç eski: çizim, proje ya da ayarlar kontrolden sonra değişti. Yeniden kontrol edin.')) : null,
    h('b', { class: old ? 'muted' : res.status === 'blocked' ? 'bad' : res.status === 'ready' ? 'ok' : '' }, inUi(() => statusText(res)))].filter(Boolean);
}
let statusBox = null;
const paintStatus = () => { if (PC.res && statusBox && H()) statusBox.replaceChildren(...statusNodes()); };

function render(el) {
  panelEl = el;
  const h0 = H();
  if (!h0) return;
  const { h } = h0;
  el.textContent = '';
  onDocLoad(model(), onLoad);
  dropStale();
  const res = PC.res;
  const prof = h('select', { style: 'flex:1 1 100%', title: t('Kontrol profili (uygulama tercihi)'), onchange: (e) => { PC.choice = PC.profile = e.target.value; savePref(); runNow({ quiet: true }); } },
    ...PROFILE_IDS.map((id) => h('option', { value: id, selected: id === activeProfile().id }, t(PROFILES[id].name))));
  const btn = (label, title, onclick, cls = 'btn small') => h('button', { class: cls, type: 'button', title, onclick }, label);
  el.append(
    h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin-bottom:6px' }, prof,
      btn(res ? t('Yeniden kontrol et') : t('Kontrol et'), 'ONKONTROL', () => runNow(), 'btn small primary'),
      btn('PDF', t('Ön kontrol raporu (PDF)'), () => exportPdf().catch((err) => msg(err.message, true))),
      btn('CSV', t('Bulgular (CSV)'), () => exportCsv().catch((err) => msg(err.message, true))),
      btn(t('Ayarlar'), 'ONKONTROLAYAR', () => h0.editor.run('precheckset'))),
    h('p', { class: 'muted', style: 'margin:0 0 6px' }, t(PROFILES[activeProfile().id]?.desc || '')));
  if (!res) { el.append(h('p', { class: 'muted' }, t('Projeyi onaya göndermeden önce "Kontrol et" ile ön kontrolü çalıştırın.'))); return; }
  el.append(statusBox = h('div', { class: 'result', style: 'margin-top:0' }, ...statusNodes()));
  // sonucun hangi ayar ve istisnalarla çıktığı (PDF ve CSV'de de vardır)
  const extra = (label, rows) => (rows.length ? h('details', { open: true }, h('summary', {}, `${label} (${rows.length})`), ...rows) : null);
  const line = (f) => h('div', { class: 'finding', style: 'padding:3px 2px;cursor:pointer', onclick: () => goFinding(f) }, h('span', { style: `color:${SEV_COLOR[f.severity] || 'inherit'};margin-right:4px` }, '●'), h('span', {}, f.message), f.note ? h('div', { class: 'muted', style: 'font-size:90%;margin-left:14px' }, f.note) : null);
  for (const x of [extra(t('Değiştirilen profil ayarları'), res.profile.changes.map((c) => h('div', { class: 'muted' }, c))), extra(t('Yok sayılan bulgular'), res.ignored.slice(0, 400).map(line)),
    extra(t('Değiştirilen ayar yüzünden listelenmeyen bulgular'), res.suppressed.slice(0, 400).map(line))]) if (x) el.append(x);
  // kontrol listesi
  const ST = ST_TXT();
  const list = h('table', { class: 'grid', style: 'width:100%' });
  for (const cat of CATEGORIES) {
    const cs = res.checks.filter((c) => c.cat === cat.id);
    if (!cs.length) continue;
    list.append(h('tr', {}, h('th', { colspan: '3', style: 'text-align:left' }, inUi(() => catLabel(cat.id)))));
    for (const c of cs) list.append(h('tr', { style: c.count ? 'cursor:pointer' : '', title: c.error ? `${c.code}: ${c.error}` : c.code, onclick: () => { if (c.count) { PC.cat = c.code; render(el); } } },
      h('td', {}, c.title, c.error ? h('div', { class: 'muted', style: 'font-size:90%' }, t('{code} çalıştırılamadı: {msg}', { code: c.code, msg: c.error })) : ''), h('td', { style: `color:${ST_COLOR[c.status]};white-space:nowrap` }, ST[c.status] || c.status), h('td', { style: 'text-align:right' }, [c.count ? String(c.count) : '', c.ignored ? t('+{n} yok sayılan', { n: c.ignored }) : ''].filter(Boolean).join(' '))));
  }
  el.append(h('details', { open: true }, h('summary', {}, t('Kontrol listesi')), list));
  // bulgular
  const items = res.items.filter((f) => (!PC.cat || f.code === PC.cat) && (PC.filter === 'all' || f.state === 'open'));
  el.append(h('div', { class: 'row', style: 'gap:6px;margin:6px 0' },
    h('b', {}, tn('{n} bulgu', items.length, { n: items.length })),
    PC.cat ? btn(t('Tümünü göster ({code} filtresini kaldır)', { code: PC.cat }), '', () => { PC.cat = ''; render(el); }) : null));
  const ul = h('div', { style: 'max-height:46vh;overflow:auto' });
  for (const f of items.slice(0, 400)) {
    ul.append(h('div', { class: 'finding', style: 'padding:3px 2px;border-bottom:1px solid var(--line, #3334);cursor:pointer', title: f.fix || '', onclick: () => goFinding(f) },
      h('span', { style: `color:${SEV_COLOR[f.severity] || 'inherit'};margin-right:4px` }, '●'),
      h('span', {}, f.message),
      f.fix ? h('div', { class: 'muted', style: 'font-size:90%;margin-left:14px' }, f.fix) : null));
  }
  if (items.length > 400) ul.append(h('p', { class: 'muted' }, t('… {n} bulgu daha (CSV / PDF)', { n: items.length - 400 })));
  el.append(ul);
}
registerTab({ key: KEY, label: t('Ön kontrol'), render: (el) => { try { render(el); } catch (err) { console.warn('Ön kontrol sekmesi', err); el.textContent = t('Ön kontrol sekmesi çizilemedi: {message}', { message: err.message }); } } });

// ---------------- projeye özel ayar (ONKONTROLAYAR) ----------------
async function settingsDialog() {
  const h0 = H();
  if (!h0?.project?.()) { msg(t('Pano projesi yok: ayarlar proje verisinde saklanır'), true); return; }
  const { h } = h0;
  // pencere kopya üzerinde çalışır; proje verisine yalnız Kaydet yazar (İptal ayarı oluşturmaz, silmez)
  const st = structuredClone(projectOverrides());
  if (!st.profiles || typeof st.profiles !== 'object') st.profiles = {};
  const base = activeBase();
  const r = await h0.openDlg((f, resolve, close) => {
    const sel = h('select', {}, ...PROFILE_IDS.map((id) => h('option', { value: id, selected: id === base }, t(PROFILES[id].name))));
    const cur = () => customizeProfile(sel.value, st.profiles[sel.value] || null);
    const req = new Map(), rec = new Map();
    const tagRow = (tag) => {
      const a = h('input', { type: 'checkbox' }), b = h('input', { type: 'checkbox' });
      req.set(tag, a); rec.set(tag, b);
      return h('tr', {}, h('td', {}, t(TB_LABELS[tag] || tag)), h('td', {}, a), h('td', {}, b));
    };
    const layers = h('input', { type: 'text', style: 'width:100%', placeholder: 'PAFTA-CERCEVE, E-LINYE' });
    const layersElec = h('input', { type: 'text', style: 'width:100%' });
    const calcW = h('input', { type: 'checkbox' });
    const fill = () => {
      const p = cur();
      for (const tag of TB_TAGS) { req.get(tag).checked = p.titleRequired.includes(tag); rec.get(tag).checked = p.titleRecommended.includes(tag); }
      layers.value = p.layers.join(', '); layersElec.value = p.layersIfElec.join(', '); calcW.checked = !!p.calcWarnings;
    };
    sel.onchange = fill;
    const tbl = h('table', { class: 'grid' }, h('tr', {}, h('th', {}, t('Antet alanı')), h('th', {}, tc('antet', 'Zorunlu')), h('th', {}, t('Önerilen'))), ...TB_TAGS.map(tagRow));
    const split = (s) => String(s || '').split(/[,;]/).map((x) => x.trim()).filter(Boolean);
    const ok = () => {
      resolve({
        base: sel.value,
        prof: { titleRequired: TB_TAGS.filter((x) => req.get(x).checked), titleRecommended: TB_TAGS.filter((x) => rec.get(x).checked && !req.get(x).checked), layers: split(layers.value), layersIfElec: split(layersElec.value), calcWarnings: calcW.checked },
      });
      close();
    };
    f.append(h('h2', {}, t('Ön kontrol ayarları (bu proje)')),
      h('p', { class: 'muted' }, t('Bu ayarlar proje dosyasında saklanır ve projeyi açan herkes için geçerlidir. Profil adları VoltCAD\'in önerdiği başlangıç listeleridir; kontrol masasının resmî listesi değildir.')),
      h('label', {}, t('Temel profil'), sel), tbl,
      h('label', {}, t('Zorunlu katmanlar (virgülle)'), layers),
      h('label', {}, t('Çizimde elektrik sembolü varsa zorunlu katmanlar'), layersElec),
      h('label', { class: 'chk' }, calcW, t('Hesap uyarılarını da listele (yalnız hatalar yerine)')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { delete st.profiles[sel.value]; fill(); } }, t('Profil varsayılanına dön')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Kaydet'))));
    fill();
  });
  if (!r) return;
  st.base = r.base;
  st.profiles[r.base] = { ...(st.profiles[r.base] || {}), ...r.prof }; // pencerede olmayan alanlar (şiddet, birim, ölçek) kaybolmaz
  Object.assign(extData(KEY, {}), st);
  PC.choice = null; // projede kaydedilen temel profil geçerli
  try { h0.saveProject?.(); } catch { /* yok say */ }
  msg(t('Ön kontrol ayarları projeye kaydedildi'));
  runNow({ quiet: true });
}

registerCommand(['PRECHECK', 'ONKONTROL', 'ÖNKONTROL', 'ONAYKONTROL'], 'precheck');
registerAction('precheck', () => { showTab(); runNow(); });
registerCommand(['PRECHECKPDF', 'ONKONTROLPDF', 'ÖNKONTROLPDF'], 'precheckpdf');
registerAction('precheckpdf', () => { exportPdf().catch((err) => msg(t('PDF yazılamadı: {message}', { message: err.message }), true)); });
registerCommand(['PRECHECKSET', 'ONKONTROLAYAR', 'ÖNKONTROLAYAR'], 'precheckset');
registerAction('precheckset', () => { settingsDialog().catch((err) => msg(err.message, true)); });
registerMenuItem({ label: t('Onaya göndermeden ön kontrol (antet, devre, hesap, katman, ölçek)…'), kbd: 'ONKONTROL', run: () => getHost()?.editor.run('precheck') });

export { render as _render, settingsDialog as _settingsDialog };
