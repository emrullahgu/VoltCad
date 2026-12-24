// R6 — CHPROP / CHANGE / SETBYLAYER / COLOR / LWEIGHT: saf mantık (DOM yok). Ayrıntı: docs/features/ozellikler.md
import { t } from '../i18n.js';
import { LW_TABLE } from '../geometry.js';
import { defsFor, ctxOf } from './registry.js';
import { BYLAYER, BYBLOCK, setColor, setTrans, colorValue, lwIndex, transValue } from './common.js';

const COLOR_WORDS = { RED: 1, KIRMIZI: 1, YELLOW: 2, SARI: 2, GREEN: 3, YEŞİL: 3, YESIL: 3, CYAN: 4, CAMGÖBEĞİ: 4, CAMGOBEGI: 4, BLUE: 5, MAVİ: 5, MAVI: 5, MAGENTA: 6, EFLATUN: 6, WHITE: 7, BEYAZ: 7,
  BYLAYER: 256, KATMANDAN: 256, BYBLOCK: 0, BLOKTAN: 0 };
/** Renk girdisi: ByLayer, ByBlock, 0–256, renk adı, "r,g,b" ya da #rrggbb → 0–256 | '#rrggbb' | null (geçersiz) */
export function parseEntityColor(s) {
  const v = String(s ?? '').trim(), u = v.toLocaleUpperCase('tr'), w = COLOR_WORDS[u] ?? COLOR_WORDS[v.toUpperCase()];
  if (w !== undefined) return w;
  if (/^\d+$/.test(v)) return +v <= 256 ? +v : null;
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  const m = v.match(/^(?:rgb\s*:?\s*)?(\d{1,3})\s*[,;]\s*(\d{1,3})\s*[,;]\s*(\d{1,3})$/i);
  if (!m || m.slice(1).some((x) => +x > 255)) return null;
  return '#' + m.slice(1).map((x) => (+x).toString(16).padStart(2, '0')).join('');
}
/** Kalınlık girdisi: ByLayer, ByBlock, Default/Varsayılan ya da mm (0,25) → DWG indeksi | null. nearest: en yakın standart kalınlık (komut satırı, AutoCAD gibi) */
export function parseEntityLw(s, nearest = false) {
  const u = String(s ?? '').trim().toLocaleUpperCase('tr').replace(/İ/g, 'I');
  if (['BYLAYER', 'KATMANDAN', '-1'].includes(u)) return 29;
  if (['BYBLOCK', 'BLOKTAN', '-2'].includes(u)) return 30;
  if (['DEFAULT', 'VARSAYILAN', '-3'].includes(u)) return 31;
  if (!/^\d*[.,]?\d+$/.test(u)) return null;
  const x = Number(u.replace(',', '.')) * 100, n = LW_TABLE.indexOf(Math.round(x));
  if (n < 0 && nearest && x <= 211) return LW_TABLE.reduce((b, v, i) => (Math.abs(v - x) < Math.abs(LW_TABLE[b] - x) ? i : b), 0);
  return n >= 0 ? n : null;
}
/** Çizgi tipi adı geçerli mi: ByLayer, ByBlock, Continuous ya da çizimde yüklü → AD | null */
export function parseEntityLtype(doc, s) {
  const u = String(s ?? '').trim().toUpperCase();
  return [BYLAYER, BYBLOCK, 'CONTINUOUS'].includes(u) || doc.ltypes?.has(u) ? u : null;
}

/**
 * Birden çok genel özelliği nesnelere TEK geri alma adımıyla uygular.
 * vals: {color?, layer?, ltype?, ltscale?, lweight?, transp?, thickness?} (registry alan anahtarları). Kilitli katmandaki nesne atlanır.
 * → {n: değişen, locked: atlanan}
 */
export function applyValues(doc, ids, vals, label = t('Özellik değiştir')) {
  const c = ctxOf({ doc }), changes = [];
  let locked = 0;
  for (const id of ids) {
    const it = doc.items.get(id);
    if (!it) continue;
    if (doc.isLocked(it)) { locked++; continue; }
    const before = structuredClone(it.e), after = structuredClone(it.e);
    for (const d of defsFor(it.e.type, it.e, c)) {
      if (!(d.key in vals) || !d.set || (d.cat !== 'general')) continue;
      if (d.get && d.get(after, c) === vals[d.key]) continue; // değer zaten aynı: "değişti" sayılmaz
      if (d.valid && !d.valid(vals[d.key], after, c)) continue;
      d.set(after, vals[d.key], c);
    }
    if (JSON.stringify(before) !== JSON.stringify(after)) changes.push({ id, before, after });
  }
  if (changes.length) doc.commit(label, changes);
  return { n: changes.length, locked };
}

// ------------------------------------------------------------------ SETBYLAYER
/** SETBYLAYERMODE bitleri (AutoCAD): 1 renk, 2 çizgi tipi, 4 kalınlık, 8 malzeme, 16 çizdirme stili, 32 ByBlock da, 64 bloklar, 128 saydamlık */
export const BYLAYER_DEFAULT = 255;
/** Nesnenin geçersiz kılmalarını ByLayer yapar; değiştiyse true */
function clear(e, mode) {
  const block = !!(mode & 32);
  let ch = false;
  const c = colorValue(e);
  if (mode & 1 && c !== 256 && (c !== 0 || block)) { setColor(e, 256); ch = true; }
  const lt = String(e.lineType || BYLAYER).toUpperCase();
  if (mode & 2 && lt !== BYLAYER && (lt !== BYBLOCK || block)) { e.lineType = BYLAYER; ch = true; }
  const lw = lwIndex(e);
  if (mode & 4 && lw !== 29 && (lw !== 30 || block)) { e.lineweight = 29; ch = true; }
  const tr = transValue(e);
  if (mode & 128 && tr !== BYLAYER && (tr !== BYBLOCK || block)) { setTrans(e, BYLAYER); ch = true; }
  for (const a of e.attribs || []) if (clear(a, mode)) ch = true;
  return ch;
}
/** Nesneler (ve istenirse kullandıkları blok tanımları) → {changes, blocks: Map(ad → yeni varlık listesi), locked} (uygulanmaz) */
export function byLayerChanges(doc, ids, mode = BYLAYER_DEFAULT) {
  const changes = [], blocks = new Map(), seen = new Set();
  let locked = 0;
  const visit = (name) => {
    const b = doc.blocks.get(name);
    if (!b || seen.has(name) || String(name).includes('|') || b.xref || b._xref) return;
    seen.add(name);
    let ch = false;
    const list = (b.entities || []).map((e) => { if (e.type === 'INSERT') visit(e.name); const x = structuredClone(e); if (!clear(x, mode)) return e; ch = true; return x; });
    if (ch) blocks.set(name, list);
  };
  for (const id of ids) {
    const it = doc.items.get(id);
    if (!it) continue;
    if (doc.isLocked(it)) { locked++; continue; }
    const after = structuredClone(it.e);
    if (clear(after, mode)) changes.push({ id, before: structuredClone(it.e), after });
    if (mode & 64 && it.e.type === 'INSERT') visit(it.e.name);
  }
  return { changes, blocks, locked };
}
