// Ajan CAD araçlarının kaydı ve ayarları (saf mantık: src/agent/tools/cad-*.js; belge: docs/features/agent-tools-cad.md)
//   AJANARACLARI, AJANARAÇLARI, AGENTTOOLS   ajan CAD araçları: liste, korumalı LISP aç/kapa, render_view görüntü izni
// Araçlar uygulama geneli ajan araç kaydına (registerAgentTool) yüklenirken kaydedilir; ajan döngüsünü agent-ui çalıştırır.
// Ağ erişimi yoktur. render_view görüntüsü yalnız ayrı egress-gate rızasıyla üretilir; gönderimi sağlayıcı yapar.
// Sağlayıcılarda görüntü eki yolu henüz olmadığı için render_view kaydedilmez (RENDER_VIEW_AVAILABLE, cad-view.js).
import { registerAgentTool, registerEgressTarget, getEgressGate, registerCommand, registerAction, registerMenuItem, registerInit, getHost, onActiveDoc } from '../ext-api.js';
import { createCadReadTools, wcmatchFn } from '../agent/tools/cad-read.js';
import { createCadProposeTools } from '../agent/tools/cad-propose.js';
import { createCadLispTool } from '../agent/tools/cad-lisp.js';
import { createCadBoqTool } from '../agent/tools/cad-boq.js';
import { createRenderViewTool, renderViewTarget, RENDER_VIEW_TARGET_ID, RENDER_VIEW_AVAILABLE, viewAttachments, viewScope } from '../agent/tools/cad-view.js';
import { newUid } from '../uid.js';
import { askConsent } from './privacy.js';
import { t } from '../i18n.js';

const HAS_DOM = typeof document !== 'undefined';
const KEY = 'voltcad.agentTools';
const H = () => getHost();

// ---------------- ayarlar ----------------
/**
 * K-A5 (propose_lisp açılsın mı) kullanıcı kararı bekliyor ve planda önerilen seçenek yok: karar verilene kadar
 * temkinli varsayılan KAPALI — yalnız tipli İşlem API araçları açık. Kullanıcı AJANARACLARI'ndan açabilir.
 */
const DEFAULTS = Object.freeze({ lisp: false });
let memSettings = { ...DEFAULTS };
export function settings() {
  if (!HAS_DOM) return { ...memSettings };
  try { return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) || 'null') || {}) }; } catch { return { ...DEFAULTS }; }
}
export function setSetting(k, v) {
  const s = { ...settings(), [k]: v };
  if (!HAS_DOM) { memSettings = s; return s; }
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* depolama kapalı */ }
  return s;
}

// ---------------- bağımlılıklar ----------------
const getDoc = () => H()?.doc ?? null;
const getProject = () => { try { return H()?.project?.() ?? null; } catch { return null; } };
// Oturum belirteci: .vcad dışı (içe alınmış / yeni) çizimler için her belge yüklemesinde yenilenir (viewScope)
let sessionToken = newUid();
const scopeDoc = () => H()?.modelDoc || H()?.doc || null;
/** Rıza kapsamı: proje başına (viewScope). Dosya adına asla düşmez; belirlenemezse '' (rıza sayılmaz). */
export const projectScope = () => viewScope(scopeDoc(), sessionToken);
/** Geçerli yüklemenin oturum kapsamı (.vcad dışı çizimler için viewScope'un döndürdüğü 'session:…' dizgisi) */
export const sessionScope = () => (sessionToken ? `session:${sessionToken}` : '');

export const renderConsent = {
  has: (scope) => !!scope && !!getEgressGate()?.hasConsent?.(RENDER_VIEW_TARGET_ID, scope),
  async request({ scope }) {
    const gate = getEgressGate();
    const tg = gate?.target?.(RENDER_VIEW_TARGET_ID);
    if (!RENDER_VIEW_AVAILABLE || !scope || !gate || !tg || !HAS_DOM) return false;
    const ok = await askConsent(tg, { method: 'IMAGE', origin: t('yapay zekâ sağlayıcısı'), size: 0, scope });
    if (ok) gate.consent.grant(tg.id, scope, Date.now(), tg.origins);
    return ok;
  },
  revoke: (scope) => { if (scope) getEgressGate()?.consent?.revoke?.(RENDER_VIEW_TARGET_ID, scope); },
};

/**
 * Belge yüklenince (DXF, .vcad, yeni çizim): görüntü ek deposu boşaltılır, önceki oturum kapsamının rızası geri alınır
 * (yalnız o yükleme içindi) ve yeni oturum belirteci üretilir. Testler doğrudan çağırabilir.
 */
export function onDocumentLoaded() {
  // viewScope(null, …) her zaman '' döner (belge yok); önceki oturum kapsamı belirteçten doğrudan kurulur
  const prev = sessionScope();
  viewAttachments.clear();
  renderConsent.revoke(prev);
  sessionToken = newUid();
}

/** SVG → PNG (base64). Yalnız tarayıcı / Electron renderer'da; CSP img-src data: izinlidir. */
export async function rasterize({ svg, width, height }) {
  if (!HAS_DOM) throw new Error(t('Görüntü üretici yok (yalnız arayüzde kullanılabilir)'));
  const img = new Image();
  const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error(t('Görünüm görüntüsü çizilemedi'))); img.src = url; });
  const c = document.createElement('canvas');
  c.width = width; c.height = height;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, width, height);
  g.drawImage(img, 0, 0, width, height);
  const dataUrl = c.toDataURL('image/png');
  const data = dataUrl.slice(dataUrl.indexOf(',') + 1);
  return { media_type: 'image/png', data, bytes: Math.floor((data.length * 3) / 4) };
}

// ---------------- kayıt ----------------
export const TOOLS = [
  ...createCadReadTools(),
  ...createCadProposeTools(),
  createCadLispTool({ getDoc, enabled: () => settings().lisp !== false }),
  createCadBoqTool({ getDoc, getProject }),
  // görüntü ekini sağlayıcı isteğine taşıyan yol yokken araç modele sunulmaz (sonuç görüntüyü gördüğünü sandırırdı)
  ...(RENDER_VIEW_AVAILABLE
    ? [createRenderViewTool({ getDoc, consent: renderConsent, scope: projectScope, rasterize, attachments: viewAttachments, layerMatch: wcmatchFn, imagesSupported: () => RENDER_VIEW_AVAILABLE })]
    : []),
];
const offs = [];
for (const def of TOOLS) {
  try { offs.push(registerAgentTool(def)); } catch (err) { console.warn('Ajan CAD aracı kaydedilemedi', def.name, err); }
}
registerInit(() => {
  // gönderim yolu yokken hedef kaydedilmez: Gizlilik sekmesi var olmayan bir gönderim için izin sunmasın
  if (RENDER_VIEW_AVAILABLE) { try { registerEgressTarget(renderViewTarget()); } catch (err) { console.warn('render_view çıkış hedefi', err); } }
  try { const h = H(); if ((h?.modelDoc || h?.doc)?.on) onActiveDoc((kind) => { if (kind === 'load') onDocumentLoaded(); }, h.modelDoc ? h : { modelDoc: h.doc }); } catch (err) { console.warn('render_view belge dinleyicisi', err); }
});

// ---------------- AJANARACLARI diyaloğu ----------------
function toolsDialog() {
  const host = H();
  if (!host?.openDlg) return null;
  return host.openDlg((f, resolve, close) => {
    const { h } = host;
    const body = h('div', {});
    const paint = () => {
      const s = settings();
      const scope = projectScope();
      const consentOn = renderConsent.has(scope);
      const lisp = h('input', { type: 'checkbox' });
      lisp.checked = s.lisp !== false;
      lisp.addEventListener('change', () => { setSetting('lisp', lisp.checked); paint(); });
      const cell = 'border-bottom:1px solid var(--line);padding:2px 6px 2px 0;vertical-align:top';
      body.replaceChildren(...[
        h('p', {}, t('Yapay zekâ ajanının çizimle çalışan araçları. Araçlar çizimi doğrudan değiştirmez: değişiklikler öneri olarak gösterilir ve yalnız "Uygula" derseniz tek geri alma adımıyla uygulanır.')),
        h('table', { style: 'border-collapse:collapse;font-size:12px;width:100%' },
          h('thead', {}, h('tr', {}, ...[t('Araç'), t('Ad'), t('Tür')].map((c) => h('th', { style: 'text-align:left;' + cell }, c)))),
          h('tbody', {}, ...TOOLS.map((d) => h('tr', {},
            h('td', { style: cell }, d.title), h('td', { style: cell }, h('code', {}, d.name)),
            h('td', { style: cell }, d.kind === 'propose' ? t('Öneri') : t('Okuma')))))),
        h('div', { class: 'section-title' }, t('Korumalı LISP')),
        h('label', { class: 'row', style: 'gap:6px;align-items:center' }, lisp, t('propose_lisp açık (kod çizimin kopyasında, süre sınırıyla çalışır; sonuç yalnız öneridir)')),
        h('div', { class: 'section-title' }, t('Görünüm görüntüsü (render_view)')),
        RENDER_VIEW_AVAILABLE
          ? h('p', { class: 'muted' }, t('Açıkken ajan çizimin bir bölgesinin görüntüsünü yapay zekâ sağlayıcısına gönderebilir. Varsayılan kapalıdır; izin bu proje içindir. Metinler varsayılan olarak görüntüye çizilmez.'))
          : h('p', { class: 'muted' }, t('Henüz kullanılamıyor: sağlayıcı bağlantısı görüntü eklerini taşımıyor. Görüntü üretilmez, izin istenmez ve hiçbir görüntü gönderilmez.')),
        !RENDER_VIEW_AVAILABLE ? null : h('div', { class: 'row', style: 'gap:6px;align-items:center' },
          h('span', {}, consentOn ? t('İzin: açık (bu proje)') : t('İzin: kapalı')),
          consentOn
            ? h('button', { class: 'btn small', type: 'button', onclick: () => { renderConsent.revoke(scope); paint(); } }, t('İzni geri al'))
            : h('button', { class: 'btn small', type: 'button', onclick: async () => { await renderConsent.request({ scope }); paint(); } }, t('İzin ver…'))),
      ].filter(Boolean));
    };
    paint();
    f.append(h('h2', {}, t('Ajan CAD araçları')), body,
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  });
}

registerCommand(['AJANARACLARI', 'AJANARAÇLARI', 'AGENTTOOLS'], 'agenttools');
registerAction('agenttools', () => { toolsDialog(); });
registerMenuItem({ label: t('Ajan CAD araçları…'), kbd: 'AJANARACLARI', run: () => toolsDialog() });

/** Testler ve eklenti kaldırma için: bu birimin araç kayıtlarını siler */
export function unregisterCadTools() { while (offs.length) { try { offs.pop()(); } catch { /* yok say */ } } }
