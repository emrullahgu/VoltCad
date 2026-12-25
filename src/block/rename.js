// r6-blok — RENAME: blok, çizgi tipi ve yazı stili adını çizimin tamamında değiştirir (saf mantık, DOM yok).
// Katman → src/ext/layerpalette.js rename, ölçü stili → src/ext/dimstyle.js commitStyles (src/ext/blockcmds.js seçer).
// Kapsam: model, paftalar (açılmamışlar dahil), blok tanımlarının içi, öznitelikler ve tablolar arası başvurular
// (katmanın çizgi tipi, çizgi tipindeki yazı, ölçü stilinin yazısı / ok bloğu). Tablo sırası ve kayıt kimliği (tutamaç)
// korunur; tek geri alma adımıdır. Belge: docs/features/blocks.md · Testler: tests/r6-blok.test.js
import { nameOk } from '../ops.js';
import { commitAcross } from '../multicommit.js';
import { t, N_ } from '../i18n.js';
import { blockNameError, nameKey, userBlocks, blockUsage } from './core.js';
import { renameInTable, renameInTableStyles } from '../table/names.js';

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
/**
 * Tablonun ad görünümü (belge değişmez): art arda adlandırmalar denetlenirken önceki adımların sonucu görülür. Adlar katlanmış
 * anahtarla dizinlenir; her çift için bütün tablo yeniden sıralanmaz (binlerce blokta jokerli RENAME dakikalar sürerdi).
 */
function nameView(doc, kind) {
  const map = new Map(doc[RENAME_KINDS.find((k) => k.id === kind).map]), fold = kind === 'blocks' ? nameKey : up, idx = new Map(); // fold: "KAPI" ≠ "kapı"
  const add = (k) => { const f = fold(k); if (idx.has(f)) idx.get(f).push(k); else idx.set(f, [k]); };
  for (const k of map.keys()) add(k);
  const can = new Set(renameNames(doc, kind).map(fold)), same = (n) => idx.get(fold(n)) || [];
  const find = (n) => (map.has(n) ? n : same(n)[0] ?? null);
  return {
    map, find,
    move(key, newKey, rec) { const l = same(key); l.splice(l.indexOf(key), 1); map.delete(key); map.set(newKey, rec); add(newKey); if (!l.length) can.delete(fold(key)); can.add(fold(newKey)); },
    /** Hata metni ya da null */
    error(from, to) {
      const key = find(from), n = String(to ?? '').trim();
      if (key == null || !can.has(fold(key))) return t('Yeniden adlandırılamaz ya da bulunamadı: {name}', { name: from });
      const hit = find(n); // yalnız harf büyüklüğü değişiyorsa kendisiyle çakışma sayılmaz
      if (kind === 'blocks') return blockNameError({ blocks: { has: (x) => map.has(x), get: (x) => map.get(x), keys: () => same(n) } }, n, { redefine: hit === key });
      if (!n || !nameOk(n)) return t('Geçersiz ad: {name}', { name: n });
      return hit != null && hit !== key ? t('Bu ad zaten kullanılıyor: {name}', { name: n }) : null;
    },
  };
}

/**
 * Nesnedeki başvuruları yerinde değiştirir → değişti mi. map: eski ad → yeni ad (bloklarda birebir, ötekilerde BÜYÜK harf anahtar).
 * dry: yalnız bakar (kopyalamadan önce: büyük çizimde her nesne kopyalanmasın)
 */
function patcher(kind, map) {
  const key = kind === 'blocks' ? (s) => s : up, val = kind === 'ltypes' ? up : (s) => s;
  const put = (o, k, dry) => { if (!o || typeof o[k] !== 'string') return false; const to = map.get(key(o[k])); if (to === undefined) return false; if (!dry) o[k] = val(to); return true; };
  if (kind === 'blocks') return (e, dry) => { let c = false; if ('name' in e && e.type !== 'IMAGE') c = put(e, 'name', dry); if (e._ml) { c = put(e._ml.ins, 'name', dry) || c; c = put(e._ml, 'block', dry) || c; } if (e._tbl) c = renameInTable(e, { block: (n) => map.get(n) }, dry) || c; return c; };
  if (kind === 'ltypes') return (e, dry) => { let c = put(e, 'lineType', dry); for (const a of e.attribs || []) c = put(a, 'lineType', dry) || c; return c; };
  const text = (e, dry) => { let c = DIM_STYLED.has(e.type) ? false : put(e, 'styleName', dry); c = put(e, 'textStyle', dry) || c; if (e.text && typeof e.text === 'object') c = put(e.text, 'styleName', dry) || c; return c; };
  return (e, dry) => { let c = text(e, dry); for (const a of e.attribs || []) c = text(a, dry) || c; if (e._tbl) c = renameInTable(e, { style: (n) => map.get(up(n)) }, dry) || c; return c; };
}
const touched = (list, fix) => { let any = false; const out = (list || []).map((e) => { if (!e || !fix(e, true)) return e; any = true; const c = structuredClone(e); fix(c); return c; }); return any ? out : null; };

/**
 * Blok / çizgi tipi / yazı stili adını değiştirir.
 * @param {{model:object, active?:object, onSide?:(fwd:boolean, from:string, to:string)=>void, refresh?:()=>void}} ctx  active: geri alma adımının yazılacağı belge
 * @returns {{error?:string, name?:string, n?:number}}
 */
export function renameInDrawing(ctx, kind, from, to) {
  const r = renameBatch(ctx, kind, [[from, to]]);
  return r.error ? { error: r.error } : { name: String(to).trim(), n: r.n };
}
/**
 * Birden çok ad (jokerli RENAME) tek geçişte ve tek geri alma adımında: çizim ad sayısı kadar değil bir kez gezilir.
 * Geçersiz / çakışan çift atlanır, ilk nedeni error'da döner.
 * @returns {{error?:string|null, done:number, n:number}}  done: değişen ad, n: değişen nesne sayısı
 */
export function renameBatch({ model, active = model, onSide = () => {}, refresh = () => {} }, kind, pairs, label = null) {
  const mapKey = RENAME_KINDS.find((k) => k.id === kind).map, map = model[mapKey], steps = [], names = new Map();
  const order = (ren) => { const all = [...map]; map.clear(); for (const [k, v] of all) map.set(ren.get(k) ?? k, v); };
  let error = null;
  // Adlar sırayla denetlenir (önceki çiftin boşalttığı ad kullanılabilir); denetim sahte bir tablo üzerindedir
  const view = nameView(model, kind);
  for (const [from, to] of pairs) {
    const err = view.error(from, to);
    if (err) { error ||= err; continue; }
    const key = view.find(from), name = String(to).trim(), newKey = kind === 'blocks' ? name : up(name), rec = map.get(key), old = kind === 'textStyles' ? rec.name : key;
    if (old === name) continue;
    steps.push({ key, newKey, old, name, rec, had: rec?.name, was: rec?.srcNames });
    const v = view.map.get(key); view.move(key, newKey, kind === 'textStyles' ? { ...v, name } : v);
    names.set(kind === 'blocks' ? old : up(old), name);
  }
  if (!steps.length) return { error, done: 0, n: 0 };
  // görünürlük durumlu blokta eski addan türetilmiş statik durum blokları (AD_DURUM, dosya yazılırken kurulur) çöp kalmasın
  const vis = kind === 'blocks' ? steps.filter((s) => s.rec?._vis).map((s) => s.key + '_') : [], use = vis.length ? blockUsage(model) : null;
  const stale = vis.length ? [...map].filter(([k, b]) => b?._derived && !use.has(k) && vis.some((p) => k.startsWith(p))) : [];
  const fix = patcher(kind, names);
  const docs = new Set([model, active, ...(model.layouts || []).map((L) => L._doc).filter(Boolean)]);
  const per = new Map(), side = [];
  let n = 0;
  const swap = (o, k, after) => { const before = o[k]; side.push((fwd) => { o[k] = fwd ? after : before; }); };
  for (const d of docs) {
    const ch = [];
    for (const [id, it] of d.items) if (fix(it.e, true)) { const after = structuredClone(it.e); fix(after); ch.push({ id, before: structuredClone(it.e), after }); }
    if (ch.length) per.set(d, ch);
    n += ch.length;
  }
  for (const L of model.layouts || []) if (!L._doc) { const a = touched(L.entities, fix); if (a) { swap(L, 'entities', a); n += a.length; } }
  for (const b of model.blocks.values()) { const a = touched(b?.entities, fix); if (a) swap(b, 'entities', a); }
  // Tablolar arası başvurular. Kayıtlar her seferinde canlı tablodan okunur: aradaki STYLE / DIMSTYLE geri almaları kayıt
  // nesnelerini yenileriyle değiştirebilir.
  const refs = (fwd) => {
    const ren = new Map(steps.map((s) => (fwd ? [up(s.old), s.name] : [up(s.name), s.old])));
    const put = (o, k) => { const v = o && typeof o[k] === 'string' ? ren.get(up(o[k])) : undefined; if (v !== undefined) o[k] = kind === 'ltypes' ? up(v) : v; };
    if (kind === 'ltypes') {
      for (const L of model.layers.values()) put(L, 'lt');
      for (const L of model.layouts || []) for (const v of L.viewports || []) for (const o of Object.values(v.layerOvr || {})) put(o, 'lt');
      put(model.header, 'CELTYPE');
      return;
    }
    for (const s of [...Object.values(model._dimStyles?.tbl || {}), model._dimStyles?.ovr]) for (const k of kind === 'blocks' ? DIM_BLK : ['DIMTXSTY']) put(s, k);
    if (kind === 'blocks') for (const s of Object.values(model._mlStyles || {})) put(s, 'block'); // çoklu kılavuz stilinin içerik bloğu
    if (kind === 'textStyles') for (const d of model.ltypes.values()) for (const x of d?.elems || []) put(x, 'style');
    if (kind === 'textStyles') for (const s of [model.tableStyles?.tbl, model._tblSrc]) renameInTableStyles(s, (n) => ren.get(up(n)));
  };
  // tablo: kayıt nesnesi (tutamacıyla) ve sırası aynı kalır; srcNames: dosyadaki kayıt yerinde adlandırılsın (dxf/patchwriter.js)
  const run = (fwd) => {
    if (fwd) for (const [k] of stale) map.delete(k); else for (const [k, b] of stale) map.set(k, b);
    order(new Map(steps.map((s) => (fwd ? [s.key, s.newKey] : [s.newKey, s.key]))));
    for (const s of steps) {
      const rec = map.get(fwd ? s.newKey : s.key);
      if (!rec) continue;
      if (s.had != null) rec.name = fwd ? s.name : s.had;
      if (kind === 'blocks') continue;
      if (fwd) rec.srcNames = [...(s.was || []), s.key]; else if (s.was) rec.srcNames = s.was; else delete rec.srcNames;
    }
    refs(fwd);
    for (const f of side) f(fwd);
    for (const s of steps) onSide(fwd, s.old, s.name);
  };
  const redraw = () => { for (const d of new Set([model, active, ...(model.layouts || []).map((L) => L._doc).filter(Boolean)])) d.rebuildAll(); refresh(); };
  // geri al / yinelede tablo çizimi, hücresindeki blok daha eski adındayken kurulmuş olabilir: atılır, redraw yeniden kurar
  const stalePics = (side) => { if (kind === 'blocks') for (const ch of per.values()) for (const c of ch) if (c[side]._tbl && model.blocks.get(c[side].name)?._tkey) model.blocks.delete(c[side].name); };
  run(true);
  commitAcross(active, per, label || t('Yeniden adlandır: {from} → {to}', { from: steps[0].old, to: steps[0].name }), { undo: () => { run(false); stalePics('before'); redraw(); }, redo: () => { run(true); stalePics('after'); redraw(); } });
  redraw();
  model.dirty = true; active.dirty = true;
  return { error, done: steps.length, n };
}
