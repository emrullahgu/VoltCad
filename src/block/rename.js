// r6-blok — RENAME: blok, çizgi tipi ve yazı stili adını çizimin tamamında değiştirir (saf mantık, DOM yok).
// Katman → src/ext/layerpalette.js rename, ölçü stili → src/ext/dimstyle.js commitStyles (src/ext/blockcmds.js seçer).
// Kapsam: model, paftalar (açılmamışlar dahil), blok tanımlarının içi, öznitelikler ve tablolar arası başvurular
// (katmanın çizgi tipi, çizgi tipindeki yazı, ölçü stilinin yazısı / ok bloğu). Tablo sırası ve kayıt kimliği (tutamaç)
// korunur; tek geri alma adımıdır. Belge: docs/features/blocks.md · Testler: tests/r6-blok.test.js
import { nameOk } from '../ops.js';
import { commitAcross } from '../multicommit.js';
import { t, N_ } from '../i18n.js';
import { blockNameError, findBlockName, userBlocks } from './core.js';

const up = (s) => String(s ?? '').toUpperCase();
/** RENAME'in türleri; map: belge tablosu */
export const RENAME_KINDS = Object.freeze([
  { id: 'blocks', label: N_('Bloklar'), map: 'blocks' }, { id: 'dimStyles', label: N_('Ölçü stilleri') }, { id: 'layers', label: N_('Katmanlar') },
  { id: 'ltypes', label: N_('Çizgi tipleri'), map: 'ltypes' }, { id: 'textStyles', label: N_('Yazı stilleri'), map: 'textStyles' },
]);
const DIM_STYLED = new Set(['DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'LEADER', 'TOLERANCE', 'MULTILEADER', 'MLEADER']);
const DIM_BLK = ['DIMBLK', 'DIMBLK1', 'DIMBLK2', 'DIMLDRBLK'];

/** Yeniden adlandırılabilen adlar (sıralı) */
export function renameNames(doc, kind) {
  const own = (l) => l.filter((n) => n && !String(n).includes('|')).sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }));
  if (kind === 'blocks') return own(userBlocks(doc));
  if (kind === 'layers') return own([...doc.layers.keys()]).filter((n) => n !== '0' && up(n) !== 'DEFPOINTS');
  if (kind === 'ltypes') return own([...doc.ltypes.keys()].filter((k) => !['BYLAYER', 'BYBLOCK', 'CONTINUOUS'].includes(up(k))));
  if (kind === 'textStyles') return own([...doc.textStyles.values()].filter((s) => s?.name && !s.shape && up(s.name) !== 'STANDARD').map((s) => s.name));
  return own(Object.keys(doc._dimStyles?.tbl || {}).filter((n) => up(n) !== 'STANDARD'));
}
/** Tablodaki anahtar (büyük/küçük harf duyarsız) ya da null */
export function renameKey(doc, kind, name) {
  if (kind === 'blocks') return findBlockName(doc, name);
  const map = doc[RENAME_KINDS.find((k) => k.id === kind)?.map];
  for (const k of map?.keys?.() || []) if (up(k) === up(name)) return k;
  return null;
}
/**
 * Jokerli yeniden adlandırma (AutoCAD RENAME): "XR$0$*" → "*", "KAPI?" → "DOOR?". Yeni addaki jokerler sırayla eski addakilerin
 * karşılığını alır.
 * @returns {[string,string][]|null}  [eski, yeni] çiftleri; from joker içermiyorsa null
 */
export function wildcardPairs(names, from, to) {
  if (!/[*?]/.test(from)) return null;
  const re = new RegExp('^' + String(from).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '(.*)').replace(/\?/g, '(.)') + '$', 'is');
  const out = [];
  for (const n of names) { const m = re.exec(n); if (!m) continue; let i = 0; out.push([n, String(to).replace(/[*?]/g, () => m[++i] ?? '')]); }
  return out;
}
/** Hata metni ya da null */
export function renameError(doc, kind, from, to) {
  const key = renameKey(doc, kind, from), n = String(to ?? '').trim();
  if (key == null || !renameNames(doc, kind).some((x) => up(x) === up(key))) return t('Yeniden adlandırılamaz ya da bulunamadı: {name}', { name: from });
  if (kind === 'blocks') {
    const hit = findBlockName(doc, n); // yalnız harf büyüklüğü değişiyorsa kendisiyle çakışma sayılmaz
    return blockNameError(doc, n, { redefine: hit === key });
  }
  if (!n || !nameOk(n)) return t('Geçersiz ad: {name}', { name: n });
  const hit = renameKey(doc, kind, n);
  return hit != null && hit !== key ? t('Bu ad zaten kullanılıyor: {name}', { name: n }) : null;
}

/** Nesnedeki başvuruları yerinde değiştirir → değişti mi */
function patcher(kind, from, to) {
  const F = up(from);
  const put = (o, k, v = to) => { if (o && typeof o[k] === 'string' && (kind === 'blocks' ? o[k] === from : up(o[k]) === F)) { o[k] = v; return true; } return false; };
  if (kind === 'blocks') return (e) => { let c = false; if ('name' in e && e.type !== 'IMAGE') c = put(e, 'name'); if (e._ml) { c = put(e._ml.ins, 'name') || c; c = put(e._ml, 'block') || c; } return c; };
  if (kind === 'ltypes') return (e) => { let c = put(e, 'lineType', up(to)); for (const a of e.attribs || []) c = put(a, 'lineType', up(to)) || c; return c; };
  const text = (e) => { let c = DIM_STYLED.has(e.type) ? false : put(e, 'styleName'); c = put(e, 'textStyle') || c; if (e.text && typeof e.text === 'object') c = put(e.text, 'styleName') || c; return c; };
  return (e) => { let c = text(e); for (const a of e.attribs || []) c = text(a) || c; return c; };
}
const touched = (list, fix) => { let any = false; const out = (list || []).map((e) => { const c = structuredClone(e); if (!fix(c)) return e; any = true; return c; }); return any ? out : null; };

/**
 * Blok / çizgi tipi / yazı stili adını değiştirir.
 * @param {{model:object, active?:object, onSide?:(fwd:boolean)=>void, refresh?:()=>void}} ctx  active: geri alma adımının yazılacağı belge
 * @returns {{error?:string, name?:string, n?:number}}
 */
export function renameInDrawing({ model, active = model, onSide = () => {}, refresh = () => {} }, kind, from, to) {
  const err = renameError(model, kind, from, to);
  if (err) return { error: err };
  const key = renameKey(model, kind, from), map = model[RENAME_KINDS.find((k) => k.id === kind).map], name = String(to).trim();
  const newKey = kind === 'blocks' ? name : up(name), oldName = kind === 'textStyles' ? map.get(key).name : key;
  if (oldName === name) return { name, n: 0 };
  const fix = patcher(kind, oldName, name);
  const per = new Map(), side = [];
  let n = 0;
  const swap = (o, k, after) => { const before = o[k]; side.push((fwd) => { o[k] = fwd ? after : before; }); };
  for (const d of new Set([model, active, ...(model.layouts || []).map((L) => L._doc).filter(Boolean)])) {
    const ch = [];
    for (const [id, it] of d.items) { const after = structuredClone(it.e); if (fix(after)) ch.push({ id, before: structuredClone(it.e), after }); }
    if (ch.length) per.set(d, ch);
    n += ch.length;
  }
  for (const L of model.layouts || []) if (!L._doc) { const a = touched(L.entities, fix); if (a) { swap(L, 'entities', a); n += a.length; } }
  for (const b of model.blocks.values()) { const a = touched(b.entities, fix); if (a) swap(b, 'entities', a); }
  // Tablolar arası başvurular. Kayıtlar her seferinde canlı tablodan okunur: aradaki STYLE / DIMSTYLE geri almaları kayıt
  // nesnelerini yenileriyle değiştirebilir.
  const refs = (fwd) => {
    const a = up(fwd ? oldName : name), b = fwd ? name : oldName;
    const put = (o, k, v = b) => { if (o && typeof o[k] === 'string' && up(o[k]) === a) o[k] = v; };
    if (kind === 'ltypes') {
      for (const L of model.layers.values()) put(L, 'lt', up(b));
      for (const L of model.layouts || []) for (const v of L.viewports || []) for (const o of Object.values(v.layerOvr || {})) put(o, 'lt', up(b));
      put(model.header, 'CELTYPE', up(b));
      return;
    }
    for (const s of [...Object.values(model._dimStyles?.tbl || {}), model._dimStyles?.ovr]) for (const k of kind === 'blocks' ? DIM_BLK : ['DIMTXSTY']) put(s, k);
    if (kind === 'textStyles') for (const d of model.ltypes.values()) for (const x of d?.elems || []) put(x, 'style');
  };
  // tablo: kayıt nesnesi (tutamacıyla) ve sırası aynı kalır
  const had = map.get(key)?.name, was = map.get(key)?.srcNames; // srcNames: dosyadaki kayıt yerinde adlandırılsın (dxf/patchwriter.js)
  const table = (a, b, label) => { const all = [...map]; map.clear(); for (const [k, v] of all) map.set(k === a ? b : k, v); const rec = map.get(b); if (!rec) return; if (had != null) rec.name = label; if (kind !== 'blocks') { if (b === newKey) rec.srcNames = [...(was || []), key]; else if (was) rec.srcNames = was; else delete rec.srcNames; } };
  const run = (fwd) => {
    if (fwd) table(key, newKey, name); else table(newKey, key, had);
    refs(fwd);
    for (const f of side) f(fwd);
    onSide(fwd);
  };
  const redraw = () => { for (const d of new Set([model, active, ...(model.layouts || []).map((L) => L._doc).filter(Boolean)])) d.rebuildAll(); refresh(); };
  const label = t('Yeniden adlandır: {from} → {to}', { from: oldName, to: name });
  run(true);
  commitAcross(active, per, label, { undo: () => { run(false); redraw(); }, redo: () => { run(true); redraw(); } });
  redraw();
  model.dirty = true; active.dirty = true;
  return { name, n };
}
