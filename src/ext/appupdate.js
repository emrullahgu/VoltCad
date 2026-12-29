// Ü7 imzalı güncelleme kanalı: arayüz (GUNCELLEME / APPUPDATE). Ayrıntı: docs/features/guncelleme.md
// Kendiliğinden denetim, indirme ya da kurulum YOK: her adım bu penceredeki düğmeyle başlar.
// Bildirim çıkış kapısından alınır (rıza + önizleme + denetim kaydı); imza ana süreçte doğrulanır.
import { registerCommand, registerAction, registerMenuItem, getHost, registerEgressTarget, egressSend } from '../ext-api.js';
import { t, getLang } from '../i18n.js';
import { UPDATE_TARGET_ID, CHANNELS, channelUrl, updateTargetSpec, errorMessage, reasonMessage, progressText, sizeText, notesFor } from '../update/client.js';

const HAS_DOM = typeof window !== 'undefined' && typeof document !== 'undefined';
const H = () => getHost();
const desktop = () => (HAS_DOM && window.desktop && typeof window.desktop.call === 'function' ? window.desktop : null);
const toast = (m, err = false) => H()?.toast?.(m, err);

let unregister = null;
let targetKey = '';
/** Çıkış hedefini (besleme kökeni + gerekirse indirme kökeni) kaydet */
function ensureTarget(feed, extra = []) {
  const spec = updateTargetSpec(feed, extra);
  if (!spec) return null;
  const key = spec.origins.join(' ');
  if (key !== targetKey) { try { unregister?.(); } catch { /* yok */ } unregister = registerEgressTarget(spec); targetKey = key; }
  return spec;
}

const codeOf = (err) => String(err?.code || '');
const msgOf = (err) => errorMessage(codeOf(err), String(err?.message || err || ''));

// ---------------------------------------------------------------- akış durumu (pencereden bağımsız)
// Pencere kendi <dialog> öğesindedir (ana #dlg DEĞİL): çıkış kapısının rıza ve önizleme pencereleri #dlg'nin boşalmasını
// bekler (src/ext/privacy.js queuedDlg); #dlg burada açık tutulsaydı denetim kendi penceresini beklerdi. Kapı pencereleri
// bu pencerenin üstünde açılır. Durum modülde tutulur: pencere kapatılıp açılınca süren iş ve sonucu görünür.
//   s: idle | checking | available | consent (indirme izni) | downloading | downloaded | installing
const flow = { s: 'idle', text: '', notes: '', pending: null, version: '' };
let win = null; // {dlg, render}
function setFlow(s, text = '', more = {}) { Object.assign(flow, { s, text }, more); win?.render(); }
const BUSY = new Set(['checking', 'consent', 'downloading', 'installing']);

const availableText = (p) => t('Yeni sürüm: {version} ({size}, {kind}). İmza doğrulandı.', { version: p.version, size: sizeText(p.file?.size), kind: p.file?.kind || '' });
const downloadedText = (v) => t('{version} indirildi ve SHA-256 özeti doğrulandı.', { version: v });
const pendingOf = (p) => ({ version: p.version, file: p.file, origins: p.origins || [] });

/** Ana süreçteki durumu yansıt (pencere açılışı, 'state' olayı): bu penceresiz süren / bitmiş indirme kaybolmaz */
function syncFlow(st) {
  if (!st || flow.s === 'checking' || flow.s === 'consent' || flow.s === 'installing') return;
  const notes = st.pending ? notesFor(st.pending.notes, getLang() || 'tr') : '';
  const more = { pending: st.pending ? pendingOf(st.pending) : null, notes };
  if (st.downloading) { if (flow.s !== 'downloading') setFlow('downloading', t('İndirme sürüyor.'), more); return; }
  if (st.downloaded) { if (flow.s !== 'downloaded' || flow.version !== st.downloaded.version) setFlow('downloaded', downloadedText(st.downloaded.version), { ...more, version: st.downloaded.version }); return; }
  if (st.pending) { if (flow.s !== 'available') setFlow('available', availableText(st.pending), more); return; }
  if (flow.s !== 'idle') setFlow('idle', '', more);
}

async function check(D, info, channel) {
  if (BUSY.has(flow.s)) return;
  const url = channelUrl(info.feed, channel);
  const none = { pending: null, notes: '' };
  if (!url) { setFlow('idle', t('Bu sürümde otomatik güncelleme yok. Yeni sürümün kurulum dosyasını programı aldığınız yerden edinin.'), none); return; }
  if (!info.keys) { setFlow('idle', errorMessage('NO_KEYS'), none); return; }
  setFlow('checking', t('Denetleniyor…'), none);
  try {
    ensureTarget(info.feed);
    const res = await egressSend({ target: UPDATE_TARGET_ID, url, method: 'GET', headers: { accept: 'application/json' }, summary: t('Güncelleme bildirimi ({channel})', { channel }) });
    if (!res.ok) { setFlow('idle', t('Sunucu yanıtı: HTTP {status}', { status: res.status })); return; }
    const r = await D.call('update', 'verify', { envelope: await res.text() });
    const notes = notesFor(r.notes, getLang() || 'tr');
    const st = r.available ? await D.call('update', 'status', null) : null;
    if (st?.downloaded) setFlow('downloaded', downloadedText(st.downloaded.version), { notes, pending: pendingOf(r), version: st.downloaded.version }); // aynı dosya zaten indirilmiş
    else if (r.available) setFlow('available', availableText(r), { notes, pending: pendingOf(r) });
    else setFlow('idle', reasonMessage(r.reason, r) || t('Güncelleme yok.'), { notes });
  } catch (err) { setFlow('idle', msgOf(err)); }
}

async function download(D, info) {
  const p = flow.pending;
  if (BUSY.has(flow.s)) return;
  if (!p?.file?.url) { setFlow('idle', errorMessage('NO_PENDING')); return; }
  setFlow('consent', t('İndirme izni bekleniyor…'));
  try {
    // Dosya (ve manifestin imzalı yönlendirme kökenleri, ör. GitHub Releases) başka kökendeyse hedefe eklenir ve rıza
    // yeniden sorulur. HEAD isteği kapıdan geçer: rıza + önizleme + denetim kaydı ve ana süreç izin listesi eşitlenir.
    // Asıl indirme ana süreçte, yalnız bu kökenlere ve yalnız doğrulanmış manifestteki adrese yapılır.
    ensureTarget(info.feed, p.origins);
    await egressSend({ target: UPDATE_TARGET_ID, url: p.file.url, method: 'HEAD', summary: t('Kurulum dosyası indirme ({size})', { size: sizeText(p.file.size) }) });
    setFlow('downloading', t('İndirme başlıyor…'));
    await D.call('update', 'download', null);
    setFlow('downloaded', downloadedText(p.version), { version: p.version });
  } catch (err) { setFlow('available', msgOf(err)); }
}

async function install(D) {
  if (BUSY.has(flow.s)) return;
  setFlow('installing', t('Kurulum onayı bekleniyor…'));
  try {
    const r = await D.call('update', 'install', null);
    if (r?.started) setFlow('idle', r.quitting ? t('Kurulum başlatıldı; VoltCAD kapanıyor.') : t('Kurulum dosyası, bulunduğu klasörde gösterildi.'), { pending: null });
    else setFlow('downloaded', downloadedText(flow.version));
  } catch (err) {
    const gone = ['HASH', 'NOT_DOWNLOADED'].includes(codeOf(err));
    setFlow(!gone ? 'downloaded' : flow.pending ? 'available' : 'idle', msgOf(err));
  }
}

/** Pencere: sürüm, kanal, denetle → (varsa) indir → kur. Açıksa öne alınır. */
export async function openUpdateDialog() {
  const D = desktop();
  if (!H()?.h) return null;
  if (!D) { toast(t('Web sürümü tarayıcıda kendiliğinden güncellenir (PWA). Masaüstü güncellemesi yalnız masaüstü sürümünde.')); return null; }
  if (win) return win.dlg;
  const { h } = H();
  const dlg = h('dialog', { class: 'dlg', id: 'appUpdate' });
  const offs = [];
  win = { dlg, render() {} };
  const done = () => { if (win?.dlg !== dlg) return; win = null; for (const f of offs) f?.(); if (dlg.open) dlg.close(); dlg.remove(); };
  dlg.addEventListener('close', done);
  let info = null, st = null;
  try { info = await D.call('update', 'info', null); st = await D.call('update', 'status', null); } catch (err) { done(); toast(msgOf(err), true); return null; }
  const status = h('p', { class: 'muted', 'aria-live': 'polite' }, '');
  const notes = h('pre', { style: 'white-space:pre-wrap;max-height:200px;overflow:auto;font-size:12px;display:none' });
  const sel = h('select', {}, ...CHANNELS.map((c) => h('option', { value: c }, c === 'stable' ? t('Kararlı') : t('Beta'))));
  sel.value = info.channel;
  const btnCheck = h('button', { class: 'btn primary', type: 'button', onclick: () => check(D, info, sel.value) }, t('Güncellemeyi denetle'));
  const btnDl = h('button', { class: 'btn', type: 'button', style: 'display:none', onclick: () => download(D, info) }, t('İndir'));
  const btnInstall = h('button', { class: 'btn', type: 'button', style: 'display:none', onclick: () => install(D) }, t('Kur…'));
  sel.addEventListener('change', async () => {
    try { await D.call('update', 'setChannel', { channel: sel.value }); info.channel = sel.value; setFlow('idle', '', { pending: null, notes: '' }); } catch (err) { sel.value = info.channel; status.textContent = msgOf(err); }
  });
  win.render = () => {
    const busy = BUSY.has(flow.s);
    btnDl.style.display = flow.s === 'available' ? '' : 'none';
    btnInstall.style.display = flow.s === 'downloaded' ? '' : 'none';
    btnCheck.disabled = busy;
    sel.disabled = busy; // süren indirme eski kanalındır (ana süreç de BUSY ile reddeder)
    status.textContent = flow.text;
    notes.textContent = flow.notes; notes.style.display = flow.notes ? '' : 'none';
  };
  offs.push(D.on?.('update', 'progress', (p) => { if (flow.s === 'downloading') setFlow('downloading', progressText(p)); }));
  offs.push(D.on?.('update', 'state', (s) => { if (flow.s !== 'downloading' || !s.downloading) syncFlow(s); }));
  dlg.append(h('form', { method: 'dialog' },
    h('h2', {}, t('Güncellemeler')),
    h('p', {}, t('Kurulu sürüm: {version} ({platform}, {arch})', { version: info.version, platform: info.platform, arch: info.arch })),
    h('p', { class: 'muted' }, t('VoltCAD güncellemeleri kendiliğinden denetlemez ve indirmez. Denetim yalnız bu düğmeyle, izninizle yapılır; çiziminiz ya da kişisel veriniz gönderilmez. Bildirim ve kurulum dosyası Ed25519 imzası ve SHA-256 özetiyle doğrulanır.')),
    h('div', { class: 'row', style: 'gap:8px;align-items:center' }, h('label', {}, t('Kanal'), ' ', sel)),
    status, notes,
    h('div', { class: 'actions' }, btnCheck, btnDl, btnInstall, h('button', { class: 'btn', type: 'button', onclick: done }, t('Kapat')))));
  syncFlow(st);
  win.render();
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}

registerCommand(['GUNCELLEME', 'GÜNCELLEME', 'APPUPDATE', 'UPDATECHECK'], 'appupdate');
registerAction('appupdate', () => { openUpdateDialog(); });
registerMenuItem({ label: t('Güncellemeleri denetle…'), kbd: 'GUNCELLEME', run: () => openUpdateDialog() });
