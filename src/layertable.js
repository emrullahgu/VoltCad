// Ü5.3 — Katman Özellikleri Yöneticisi (LAYER paleti): saf mantık. Sütunlar, süzme, sıralama, ad üretme, çoklu düzenleme
// kuralları. DOM: src/ext/layerpalette.js. Ayrıntı: docs/features/paletler-cekirdek.md
import { t, N_ } from './i18n.js';
import { fold, wcmatch, validateName } from './layerstates.js';
import { setLayerColor, ACI } from './colors.js';
import { layerRemovable } from './laytools.js';

/** Sütunlar (AutoCAD sırası). w: varsayılan genişlik; flag: aç/kapa simgesi; fixed: gizlenemez */
export const COLUMNS = Object.freeze([
  { key: 'status', label: N_('Durum'), short: '', w: 22 },
  { key: 'name', label: N_('Ad'), w: 132, min: 70, fixed: true },
  { key: 'on', label: N_('Açık'), short: '◉', w: 26, flag: 'off' },
  { key: 'frozen', label: N_('Dondur'), short: '❄', w: 26, flag: 'frozen' },
  { key: 'locked', label: N_('Kilit'), short: '⚿', w: 26, flag: 'locked' },
  { key: 'color', label: N_('Renk'), w: 62, min: 26 },
  { key: 'plot', label: N_('Çizdir'), short: '⎙', w: 26, flag: 'plot' },
  { key: 'lt', label: N_('Çizgi tipi'), w: 92, min: 50 },
  { key: 'lw', label: N_('Çizgi kalınlığı'), w: 76, min: 40 },
  { key: 'tr', label: N_('Saydamlık'), w: 58, min: 34 },
  { key: 'count', label: N_('Nesne'), w: 54, min: 34 },
  { key: 'vpnew', label: N_('Yeni pencerelerde dondur'), short: '▢', w: 26, flag: 'vpFrozenNew' },
  { key: 'desc', label: N_('Açıklama'), w: 140, min: 50 },
].map(Object.freeze));
const COL = new Map(COLUMNS.map((c) => [c.key, c]));

/** Kayıtlı görünüm ayarını doğrular → {w: {anahtar: px}, hidden: [anahtar], sort: {key, dir}, tree: bool|null} */
export function normalizePrefs(p) {
  const o = p && typeof p === 'object' ? p : {};
  const w = {};
  for (const c of COLUMNS) { const v = +o.w?.[c.key]; if (c.min && Number.isFinite(v)) w[c.key] = Math.round(Math.max(c.min, Math.min(600, v))); }
  const hidden = (Array.isArray(o.hidden) ? o.hidden : []).filter((k) => COL.has(k) && !COL.get(k).fixed);
  const sort = COL.has(o.sort?.key) ? { key: o.sort.key, dir: o.sort.dir === -1 ? -1 : 1 } : { key: 'name', dir: 1 };
  return { w, hidden: [...new Set(hidden)], sort, tree: typeof o.tree === 'boolean' ? o.tree : null };
}
export const visibleColumns = (prefs) => COLUMNS.filter((c) => !prefs.hidden.includes(c.key));
export const columnTemplate = (prefs) => visibleColumns(prefs).map((c) => `${prefs.w[c.key] || c.w}px`).join(' ');
export const tableWidth = (prefs) => visibleColumns(prefs).reduce((s, c) => s + (prefs.w[c.key] || c.w), 0);

const nameCmp = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' }).compare;
const lowTr = (s) => String(s).toLocaleLowerCase('tr').replace(/i̇/g, 'i');
/** Arama: joker (* ? # @ ~) varsa AutoCAD deseni, yoksa "içinde geçen" */
export function searchMatch(name, q) {
  const s = String(q || '').trim();
  if (!s) return true;
  return (/[*?#@~]/.test(s) && wcmatch(name, s)) || lowTr(name).includes(lowTr(s)) || fold(name).includes(fold(s));
}

/** Gösterilecek katman adları: süzgeç + arama + sıralama. filter: (L) → bool */
export function listLayers(doc, { filter = null, search = '', sort = { key: 'name', dir: 1 }, counts = new Map(), current = '' } = {}) {
  const rows = [];
  for (const L of doc.layers.values()) if ((!filter || filter(L)) && searchMatch(L.name, search)) rows.push(L);
  const val = {
    status: (L) => (L.name === current ? 0 : counts.get(L.name) ? 1 : 2),
    on: (L) => +!!L.off, frozen: (L) => +!L.frozen, locked: (L) => +!L.locked, plot: (L) => +(L.plot === false),
    color: (L) => { const i = aciOf(L); return i || 1000 + parseInt(String(L.color || '#0').slice(1), 16); },
    lw: (L) => (L.lw == null ? -1 : L.lw), tr: (L) => +L.transparency || 0, count: (L) => counts.get(L.name) || 0, vpnew: (L) => +!L.vpFrozenNew,
  }[sort.key];
  const cmp = val ? (a, b) => val(a) - val(b) : sort.key === 'lt' ? (a, b) => nameCmp(a.lt || 'CONTINUOUS', b.lt || 'CONTINUOUS') : sort.key === 'desc' ? (a, b) => (!a.desc - !b.desc) || nameCmp(a.desc || '', b.desc || '') : () => 0;
  const byName = (a, b) => nameCmp(a.name, b.name);
  rows.sort((a, b) => (sort.key === 'name' ? byName(a, b) * sort.dir : cmp(a, b) * sort.dir || byName(a, b)));
  return rows.map((L) => L.name);
}

const ACI_INDEX = new Map(); for (let i = 255; i >= 1; i--) ACI_INDEX.set(String(ACI[i]).toLowerCase(), i);
/** Katmanın ACI numarası ya da 0 (gerçek renk) */
export const aciOf = (L) => L?.aci || ACI_INDEX.get(String(L?.color || '').toLowerCase()) || 0;
/** Renk sütunu metni: ACI numarası ya da onaltılı */
export const layerColorText = (L) => String(aciOf(L) || String(L?.color || '#ffffff').toUpperCase());

/** Kullanılan katman adları: nesne sayıları + blok tanımları (Set). Silme denetimi için */
export function usedLayerNames(model, counts) {
  const s = new Set(counts.keys());
  const add = (e) => { if (e?.layer) s.add(e.layer); for (const a of e?.attribs || []) if (a.layer) s.add(a.layer); };
  for (const b of model.blocks.values()) for (const e of b.entities || []) add(e);
  for (const it of model.items.values()) for (const a of it.e.attribs || []) if (a.layer) s.add(a.layer);
  for (const L of model.layouts || []) { for (const v of L.viewports || []) if (v.layer) s.add(v.layer); for (const e of L.entities || []) add(e); for (const it of L._doc?.items.values() || []) add(it.e); }
  return s;
}
/** Paletten silinemiyorsa neden (AutoCAD: 0, Defpoints, geçerli, dış referans ve nesne içeren katman silinmez) | null */
export function deleteBlocker(doc, name, { current, used }) {
  const e = layerRemovable(doc, name, current);
  if (e) return e;
  if (used.has(name)) return t('"{name}" katmanında nesne var; silmek için LAYDEL, taşımak için LAYMRG kullanın.', { name });
  return null;
}

/** Boştaki ilk "Katman1", "Katman2"… adı (AutoCAD Layer1) */
export function nextLayerName(doc, base = t('Katman')) {
  const have = new Set([...doc.layers.keys()].map(fold));
  let i = 1;
  while (have.has(fold(base + i))) i++;
  return base + i;
}
/** Yeni katman adı geçerli mi → hata | null */
export function newNameError(doc, name, except = null) {
  const e = validateName(name);
  if (e) return e;
  for (const n of doc.layers.keys()) if (n !== except && fold(n) === fold(name)) return t('Bu adda katman var');
  return null;
}
/** Yeni katman seçili katmanın özelliklerini alır (AutoCAD); kimlik taşınmaz */
export function layerFrom(src) {
  const o = {};
  for (const k of ['color', 'aci', 'off', 'frozen', 'locked', 'lt', 'lw', 'transparency', 'plot', 'desc', 'vpFrozenNew']) if (src?.[k] !== undefined) o[k] = src[k];
  return o;
}

/** Tek katmana özellik uygular. frozen: geçerli katman dondurulmaz (çağıran denetler) */
function patchLayer(L, patch) {
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'color') {
      if (typeof v === 'number') { if (v >= 1 && v <= 255) setLayerColor(L, ACI[v], v); } else if (/^#[0-9a-f]{6}$/i.test(v)) setLayerColor(L, v.toLowerCase());
    } else if (k === 'plot') { if (v) { if (L.plot === false) delete L.plot; } else L.plot = false; }
    else if (k === 'transparency') { const n = Math.max(0, Math.min(90, Math.round(+v) || 0)); if (n !== (+L.transparency || 0)) L.transparency = n; }
    else if (k === 'desc') { const d = String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 255); if (d !== (L.desc || '')) { if (d) L.desc = d; else delete L.desc; } }
    else if (k === 'vpFrozenNew') { if (!!L.vpFrozenNew !== !!v) { if (v) L.vpFrozenNew = true; else delete L.vpFrozenNew; } }
    else if (k === 'lt') { const n = !v || fold(v) === 'CONTINUOUS' ? '' : String(v).toUpperCase(); if (n !== (fold(L.lt || '') === 'CONTINUOUS' ? '' : L.lt || '')) L.lt = n; }
    else if (k === 'lw') { if ((L.lw ?? null) !== v) L.lw = v; }
    else if (!!L[k] !== !!v) L[k] = !!v;
  }
}
/**
 * Seçili katmanların özellik değişikliğini hesaplar ve uygular; yalnız değişen alanlar kaydedilir (5.000 katmanda ucuz).
 * patch: {off?, frozen?, locked?, plot?, color?: ACI | '#rrggbb', lt?, lw?: mm×100 | null, transparency?} ya da (L) → patch
 * @returns {{edits: Array<{name: string, keys: Array}>, notes: string[]}}  geri/ileri: applyLayerEdits
 */
export function patchLayers(doc, names, patch, { current = null } = {}) {
  const edits = [], notes = new Set();
  for (const name of names) {
    const L = doc.layers.get(name);
    if (!L) continue;
    const p = { ...(typeof patch === 'function' ? patch(L) : patch) };
    if (p.frozen && name === current) { notes.add(t('Geçerli katman dondurulamaz.')); delete p.frozen; }
    const before = { ...L };
    patchLayer(L, p);
    const keys = [...new Set([...Object.keys(before), ...Object.keys(L)])].filter((k) => before[k] !== L[k]).map((k) => [k, before[k], L[k]]);
    if (keys.length) edits.push({ name, keys });
    if (p.off && name === current && !before.off) notes.add(t('Geçerli katman kapatıldı.'));
  }
  return { edits, notes: [...notes] };
}
export function applyLayerEdits(doc, edits, side) {
  for (const { name, keys } of edits) {
    const L = doc.layers.get(name);
    if (L) for (const [k, b, a] of keys) { const v = side === 'before' ? b : a; if (v === undefined) delete L[k]; else L[k] = v; }
  }
}
