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

/** Pencere: sürüm, kanal, denetle → (varsa) indir → kur */
export function openUpdateDialog() {
  const D = desktop();
  if (!H()?.openDlg) return null;
  if (!D) { toast(t('Web sürümü tarayıcıda kendiliğinden güncellenir (PWA). Masaüstü güncellemesi yalnız masaüstü sürümünde.')); return null; }
  return H().openDlg(async (f, resolve, close) => {
    const { h } = H();
    let info = null;
    try { info = await D.call('update', 'info', null); } catch (err) { f.append(h('p', {}, msgOf(err))); return; }
    const status = h('p', { class: 'muted', 'aria-live': 'polite' }, '');
    const notes = h('pre', { style: 'white-space:pre-wrap;max-height:200px;overflow:auto;font-size:12px;display:none' });
    const sel = h('select', {}, ...CHANNELS.map((c) => h('option', { value: c }, c === 'stable' ? t('Kararlı') : t('Beta'))));
    sel.value = info.channel;
    sel.addEventListener('change', async () => { try { await D.call('update', 'setChannel', { channel: sel.value }); setState('idle'); } catch (err) { status.textContent = msgOf(err); } });
    const btnCheck = h('button', { class: 'btn primary', type: 'button' }, t('Güncellemeyi denetle'));
    const btnDl = h('button', { class: 'btn', type: 'button', style: 'display:none' }, t('İndir'));
    const btnInstall = h('button', { class: 'btn', type: 'button', style: 'display:none' }, t('Kur…'));
    let offProgress = null;
    let fileUrl = null;
    const setState = (s, extra = '') => {
      btnDl.style.display = s === 'available' ? '' : 'none';
      btnInstall.style.display = s === 'downloaded' ? '' : 'none';
      btnCheck.disabled = s === 'checking' || s === 'downloading';
      btnDl.disabled = s === 'downloading';
      if (s === 'idle') { status.textContent = ''; notes.style.display = 'none'; }
      if (extra) status.textContent = extra;
    };
    btnCheck.onclick = async () => {
      setState('checking', t('Denetleniyor…'));
      const url = channelUrl(info.feed, sel.value);
      if (!url) { setState('idle', t('Güncelleme adresi yapılandırılmamış.')); return; }
      if (!info.keys) { setState('idle', errorMessage('NO_KEYS')); return; }
      try {
        ensureTarget(info.feed);
        const res = await egressSend({ target: UPDATE_TARGET_ID, url, method: 'GET', headers: { accept: 'application/json' }, summary: t('Güncelleme bildirimi ({channel})', { channel: sel.value }) });
        if (!res.ok) { setState('idle', t('Sunucu yanıtı: HTTP {status}', { status: res.status })); return; }
        const envelope = await res.text();
        const r = await D.call('update', 'verify', { envelope });
        const txt = notesFor(r.notes, getLang() || 'tr');
        notes.textContent = txt; notes.style.display = txt ? '' : 'none';
        if (r.available) {
          fileUrl = r.file?.url || null;
          setState('available', t('Yeni sürüm: {version} ({size}, {kind}). İmza doğrulandı.', { version: r.version, size: sizeText(r.file?.size), kind: r.file?.kind || '' }));
        } else setState('idle', reasonMessage(r.reason, r) || t('Güncelleme yok.'));
      } catch (err) { setState('idle', msgOf(err)); }
    };
    btnDl.onclick = async () => {
      setState('downloading', t('İndirme başlıyor…'));
      offProgress?.();
      offProgress = D.on?.('update', 'progress', (p) => { status.textContent = progressText(p); }) || null;
      try {
        const st = await D.call('update', 'status', null);
        if (!st.pending || !fileUrl) { setState('idle', errorMessage('NO_PENDING')); return; }
        // İndirme dosyası başka kökendeyse (CDN) o köken de hedefe eklenir ve rıza yeniden sorulur. HEAD isteği kapıdan
        // geçer: rıza + önizleme + denetim kaydı ve ana süreç izin listesi eşitlenir. Asıl indirme ana süreçte, yalnız
        // izin listesindeki kökene ve yalnız doğrulanmış manifestteki adrese yapılır.
        ensureTarget(info.feed, [new URL(fileUrl).origin]);
        await egressSend({ target: UPDATE_TARGET_ID, url: fileUrl, method: 'HEAD', summary: t('Kurulum dosyası indirme ({size})', { size: sizeText(st.pending.file?.size) }) });
        // indirme ana süreçte yapılır; yalnız rıza verilmiş kökene (çıkış izin listesi) gidilebilir
        await D.call('update', 'download', null);
        setState('downloaded', t('İndirildi ve SHA-256 özeti doğrulandı.'));
      } catch (err) { setState('available', msgOf(err)); } finally { offProgress?.(); offProgress = null; }
    };
    btnInstall.onclick = async () => {
      try {
        const r = await D.call('update', 'install', null);
        if (r?.started) setState('idle', r.quitting ? t('Kurulum başlatıldı; VoltCAD kapanıyor.') : t('Kurulum dosyası klasöründe gösterildi.'));
      } catch (err) { status.textContent = msgOf(err); }
    };
    const done = () => { offProgress?.(); resolve(null); close(); };
    f.append(
      h('h2', {}, t('Güncellemeler')),
      h('p', {}, t('Kurulu sürüm: {version} ({platform}, {arch})', { version: info.version, platform: info.platform, arch: info.arch })),
      h('p', { class: 'muted' }, t('VoltCAD güncellemeleri kendiliğinden denetlemez ve indirmez. Denetim yalnız bu düğmeyle, izninizle yapılır; çiziminiz ya da kişisel veriniz gönderilmez. Bildirim ve kurulum dosyası Ed25519 imzası ve SHA-256 özetiyle doğrulanır.')),
      h('div', { class: 'row', style: 'gap:8px;align-items:center' }, h('label', {}, t('Kanal'), ' ', sel)),
      status, notes,
      h('div', { class: 'actions' }, btnCheck, btnDl, btnInstall, h('button', { class: 'btn', type: 'button', onclick: done }, t('Kapat'))));
  });
}

registerCommand(['GUNCELLEME', 'GÜNCELLEME', 'APPUPDATE', 'UPDATECHECK'], 'appupdate');
registerAction('appupdate', () => { openUpdateDialog(); });
registerMenuItem({ label: t('Güncellemeleri denetle…'), kbd: 'GUNCELLEME', run: () => openUpdateDialog() });
