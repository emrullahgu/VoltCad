// r6 — İzometrik çizim: ISODRAFT, ISOPLANE (F5 / Ctrl+E) ve SNAPSTYL, SNAPISOPAIR, SNAPANG, SNAPBASE. Matematik: src/draftframe.js.
// Değerler çizim sekmesine aittir (src/tabs/state.js); dosyaya yazılmaz (builtin: ORTHOMODE / SNAPMODE gibi), değişince kayıt sorulmaz.
import { registerCommand, registerAction, getHost } from '../ext-api.js';
import { SYSVARS } from '../sysvars.js';
import { nextIsoPair, isIso } from '../draftframe.js';
import { normToken } from '../snaps.js';
import { t } from '../i18n.js';

registerCommand(['ISODRAFT', 'IZOMETRIK'], 'isodraftcmd');
registerAction('isodraftcmd', (ed) => isodraftCmd(ed));
registerCommand(['ISOPLANE', 'IZODUZLEM'], 'isoplanecmd');
registerAction('isoplanecmd', (ed) => isoplaneCmd(ed));

const changed = (c) => { const ed = c.editor; ed.refreshCursor?.(); c.app?.onDraftingChange?.(); if (ed.r) { ed.r._full = true; ed.r.request?.(); } };
const def = (name, spec, get, set) => SYSVARS.define(name, { scope: 'drawing', builtin: true, ...spec, get: (c) => (c.editor ? get(c.editor) : undefined), set: (v, c) => { if (c.editor) { set(c.editor, v); changed(c); } } });
def('SNAPSTYL', { type: 'int', values: [0, 1], default: 0, desc: t('Yakalama stili (0 dikdörtgen, 1 izometrik)') }, (ed) => (isIso(ed) ? 1 : 0), (ed, v) => { ed.snapStyl = v; if (v) ed.snapType = 0; });
def('SNAPISOPAIR', { type: 'int', values: [0, 1, 2], default: 0, desc: t('Etkin izometrik düzlem (0 sol, 1 üst, 2 sağ)') }, (ed) => ed.isoPair | 0, (ed, v) => { ed.isoPair = v; });
def('SNAPANG', { type: 'real', default: 0, desc: t('Izgara, yakalama, Ortho ve artı imlecinin UCS’ye göre dönüşü (derece)') }, (ed) => +(((ed.snapAng || 0) * 180) / Math.PI).toFixed(9), (ed, v) => { ed.snapAng = (((+v % 360) + 360) % 360) * (Math.PI / 180); });
def('SNAPBASE', { type: 'point', default: [0, 0, 0], desc: t('Izgara ve yakalama başlangıç noktası (UCS)') }, (ed) => [ed.snapBase?.[0] || 0, ed.snapBase?.[1] || 0, 0], (ed, v) => { ed.snapBase = [v[0], v[1]]; });

export const planeName = (p) => [t('Sol'), t('Üst'), t('Sağ')][p] || '';
const sv = (ed, n, v) => SYSVARS.set(n, v, { ctx: { editor: ed, app: ed.app, doc: ed.doc }, source: 'command' });
const sayPlane = (ed) => ed.app.message(isIso(ed) ? t('İzometrik düzlem: {name}', { name: planeName(ed.isoPair | 0) }) : t('İzometrik düzlem: {name} (izometrik kip kapalı — ISODRAFT)', { name: planeName(ed.isoPair | 0) }));

/** Düzlem adı → 0 sol, 1 üst, 2 sağ; tanınmazsa null */
export function parsePlane(s) {
  const k = normToken(s);
  if (['L', 'LEFT', 'SOL', 'S'].includes(k)) return 0;
  if (['T', 'TOP', 'UST', 'U'].includes(k)) return 1;
  if (['R', 'RIGHT', 'SAG', 'SA'].includes(k)) return 2;
  return null;
}
/** F5 / Ctrl+E: sıradaki düzlem; süren komutta imleç hemen yeniden çözülür */
export function cyclePlane(ed) { sv(ed, 'SNAPISOPAIR', nextIsoPair(ed.isoPair)); sayPlane(ed); }
export function setPlane(ed, p) { sv(ed, 'SNAPISOPAIR', p); if (!isIso(ed)) sv(ed, 'SNAPSTYL', 1); sayPlane(ed); }
export function setOrthographic(ed) { sv(ed, 'SNAPSTYL', 0); ed.app.message(t('İzometrik kip kapalı (dikdörtgen yakalama ve ızgara)')); }

async function ask(ed, p) { try { return await ed.ask('string', p); } catch { return null; } } // Esc → null
export async function isoplaneCmd(ed) {
  const s = await ask(ed, t('ISOPLANE — İzometrik düzlemi girin [Sol (L) / Üst (T) / Sağ (R)] <{v}>:', { v: planeName(nextIsoPair(ed.isoPair)) }));
  if (s == null) return;
  if (!String(s).trim()) { cyclePlane(ed); return; }
  const p = parsePlane(s);
  if (p == null) { ed.app.message(t('Geçersiz giriş: {input}', { input: s }), true); return; }
  sv(ed, 'SNAPISOPAIR', p); sayPlane(ed);
}
export async function isodraftCmd(ed) {
  const s = await ask(ed, t('ISODRAFT — Seçenek girin [Dik izdüşüm (O) / Sol (L) / Üst (T) / Sağ (R)] <{v}>:', { v: isIso(ed) ? planeName(ed.isoPair | 0) : t('Dik izdüşüm') }));
  if (s == null || !String(s).trim()) return;
  const k = normToken(s), p = parsePlane(s);
  if (p != null) setPlane(ed, p);
  else if (['O', 'ORTHOGRAPHIC', 'D', 'DIK', 'DIK IZDUSUM', 'OFF', 'KAPAT'].includes(k)) setOrthographic(ed);
  else ed.app.message(t('Geçersiz giriş: {input}', { input: s }), true);
}

/** Durum çubuğu SNAP düğmesi sağ tık menüsünün izometrik öğeleri (main.js) */
export function isoMenuItems(ed) {
  return [
    ...[0, 1, 2].map((p) => ({ label: t('İzometrik: {name} düzlem', { name: planeName(p) }), on: isIso(ed) && (ed.isoPair | 0) === p, run: () => setPlane(ed, p) })),
    ...(isIso(ed) ? [{ label: t('İzometrik kipi kapat'), run: () => setOrthographic(ed) }] : []),
  ];
}

const isPlaneKey = (e) => (e.key === 'F5' && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) || (e.ctrlKey && !e.shiftKey && !e.altKey && String(e.key).toLowerCase() === 'e');
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    if (!isPlaneKey(e) || e.defaultPrevented) return;
    const ed = getHost()?.editor;
    if (!ed || document.getElementById('dlg')?.open) return;
    e.preventDefault(); // tarayıcıda F5 sayfayı yenileyip açık çizimi kapatmasın
    if (!e.repeat) cyclePlane(ed);
  });
}
