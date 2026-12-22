// Ü7 O-2: blok açılımı sınırına takılan çizim için KALICI uyarı ve çıktı öncesi onay. Ayrıntı: docs/features/guvenlik-sertlestirme.md
// Kötü niyetli (üstel dallanan / dev MINSERT'li) çizim arayüzü dondurmasın diye geometry.js açılımı keser; kesilen çizim
// sessizce tam çizimmiş gibi gösterilmez: şerit nesneleri adıyla bildirir, PDF öncesi onay sorulur, çıktıya not basılır.
import { registerInit, registerOutputGuard, registerView3DAddon, getHost } from '../ext-api.js';
import { t, tn } from '../i18n.js';
import { truncatedItems, truncationInfo, truncationMessage, namesText } from '../drawlimit.js';

const HAS_DOM = typeof document !== 'undefined';
const H = () => getHost();
let bar = null;
let hiddenFor = ''; // kullanıcı şeridi bu durum için kapattı; durum değişince yeniden gösterilir

/** Model + açılmış kâğıt alanı belgeleri */
function docsOf(host) {
  const md = host?.modelDoc;
  return md ? [md, ...(md.layouts || []).map((L) => L._doc).filter(Boolean)] : [];
}
const removeBar = () => { bar?.remove(); bar = null; };

/** Şeridi belge durumuna göre göster / güncelle / kaldır */
export function refreshLimitBar({ force = false } = {}) {
  const host = H();
  const info = truncationInfo(docsOf(host));
  if (!info.n) { hiddenFor = ''; removeBar(); return null; }
  const key = info.n + '|' + namesText(info);
  if (force) hiddenFor = '';
  if (hiddenFor === key || !HAS_DOM || !document.body) { if (hiddenFor === key) removeBar(); return null; }
  if (bar?.dataset?.key === key) return bar;
  removeBar();
  const { h } = host;
  const text = truncationMessage(info) + ' ' + t('Çizdirme, resim ve 3B çıktıları da eksik olur. Nesne verisi eksilmez: çizim kaydedildiğinde bloklar aynen yazılır.');
  bar = h('div', { id: 'tessLimit', role: 'alert', style: 'position:fixed;z-index:59;left:50%;transform:translateX(-50%);top:calc(96px + env(safe-area-inset-top, 0px));display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:center;max-width:min(760px, calc(100% - 24px));background:var(--bg2,#1b1f26);border:1px solid var(--bad,#d1242f);border-radius:10px;padding:8px 12px;box-shadow:0 6px 24px rgba(0,0,0,.45)' },
    h('span', {}, text),
    h('button', { class: 'btn', type: 'button', onclick: () => selectTruncated() }, t('Nesneleri seç')),
    h('button', { class: 'btn', type: 'button', onclick: () => { hiddenFor = key; removeBar(); } }, t('Kapat')));
  if (bar.dataset) bar.dataset.key = key;
  document.body.append(bar);
  return bar;
}

/** Etkin belgedeki kesilen nesneleri seç */
function selectTruncated() {
  const host = H(), sel = host?.editor?.sel;
  if (!sel) return;
  sel.clear();
  for (const it of truncatedItems([host.doc])) sel.add(it.id);
  host.renderer?.request?.();
  host.app?.renderProps?.();
  host.toast?.(tn('{n} nesne seçildi', sel.size));
}

registerOutputGuard(async (docs) => {
  const info = truncationInfo(docs, { visible: true });
  if (!info.n) return true;
  refreshLimitBar({ force: true });
  const host = H();
  if (!host?.confirm) return true;
  return !!(await host.confirm(t('Çıktı eksik olacak'), truncationMessage(info) + ' ' + t('Eksik çıktı alınsın mı? Sayfaya "eksik çıktı" notu basılır.'), t('Yine de çıktı al')));
});

registerInit((host) => {
  if (!host) return;
  host.modelDoc?.on?.((kind) => { if (kind === 'load') hiddenFor = ''; if (kind === 'load' || kind === 'change') refreshLimitBar(); });
  refreshLimitBar();
});

// 3B görünümün kendi bütçesi var (src/view3d.js): kesildiyse görüntüleyici üzerinde kalıcı not
registerView3DAddon((viewer) => {
  let note = null;
  return {
    onBuild() {
      note?.remove?.(); note = null;
      const n = viewer.stats?.truncated || 0;
      if (!n || !H()?.h) return;
      note = H().h('div', { class: 'bad', role: 'alert', style: 'position:absolute;z-index:5;left:12px;bottom:12px;max-width:60%;background:var(--bg2,#1b1f26);border:1px solid var(--bad,#d1242f);border-radius:8px;padding:6px 10px' },
        tn('3B görünüm EKSİK: {n} nesnenin blok içeriği açılım sınırında kesildi.', n));
      viewer.container?.append?.(note);
    },
    dispose() { note?.remove?.(); note = null; },
  };
});
