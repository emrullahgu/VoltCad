// Ü3.6 — QSELECT (hızlı seçim) ve SELECTSIMILAR ölçütleri. DOM yok. Ayrıntı: docs/features/ozellikler.md
import { t } from '../i18n.js';
import { wcmatch } from '../ops.js';
import { effectiveBlockName } from '../dxf/effname.js';
import { ctxOf } from './registry.js';
import { sharedDefs, selectionTypes } from './model.js';
import { colorValue, lwIndex } from './common.js';

/** İşleçler (AutoCAD sırası); '*' = joker eşleştirme, 'all' = tümünü seç */
export const OPERATORS = [['=', t('= Eşittir')], ['<>', t('<> Eşit değildir')], ['>', t('> Büyüktür')], ['<', t('< Küçüktür')], ['*', t('* Joker eşleştirme')], ['all', t('Tümünü seç')]];
const NUM = new Set(['num', 'int']);
const STR = new Set(['text', 'mtext']);
/** Alan türünün işleçleri: sayı = <> > < ; metin = <> joker ; liste = <> */
export function operatorsFor(def) {
  const ok = !def ? ['all'] : NUM.has(def.kind) ? ['=', '<>', '>', '<', 'all'] : STR.has(def.kind) || def.kind === 'layer' || def.kind === 'tstyle' ? ['=', '<>', '*', 'all'] : ['=', '<>', 'all'];
  return OPERATORS.filter(([k]) => ok.includes(k));
}

/** Kapsamdaki nesneler: 'all' → görünür ve kilitsiz bütün nesneler (VoltCAD'de kilitli katman seçilemez), 'sel' → geçerli seçim */
export function scopeIds(doc, sel, scope) {
  const src = scope === 'sel' ? [...sel] : doc.order;
  return src.filter((id) => { const it = doc.items.get(id); return it && doc.isVisible(it) && !doc.isLocked(it); });
}

/** Kapsamdaki türler (listede "Çoklu" + bunlar) */
export const typesIn = (doc, ids) => selectionTypes(ids.map((id) => doc.items.get(id).e));

/** Türün (boş: çoklu) süzülebilir özellikleri */
export function qprops(doc, ids, type) {
  const types = type ? [type] : typesIn(doc, ids).map((x) => x.type);
  return sharedDefs(types).filter((d) => d.q !== false && !d.single);
}

/** Sayı eşitliği: palette görünen yuvarlama (4 hane) kadar değil, sayısal gürültü kadar pay */
const numEq = (a, b) => Math.abs(a - b) <= Math.max(1e-6, 1e-9 * Math.abs(b));

export function matches(e, def, op, value, c) {
  if (op === 'all' || !def) return true;
  let v;
  try { v = (def.qget || def.get)(e, c); } catch { return false; }
  if (NUM.has(def.kind)) {
    if (!Number.isFinite(v)) return false; // özellik bu nesnede yok
    if (op === '=') return numEq(v, value);
    if (op === '<>') return !numEq(v, value);
    return op === '>' ? v > value && !numEq(v, value) : v < value && !numEq(v, value);
  }
  if (op === '*') return wcmatch(v, value);
  const eq = typeof v === 'string' && typeof value === 'string' ? (v.toLocaleUpperCase('tr') === value.toLocaleUpperCase('tr') || v.toUpperCase() === value.toUpperCase()) : v === value;
  return op === '<>' ? !eq : eq;
}

/**
 * QSELECT sonucu (nesne kimlikleri).
 * o: {scope: 'all'|'sel', type: ''|TÜR, prop, op, value, include: bool, append: bool}
 * include=false: kapsamda ölçüte UYMAYAN bütün nesneler. append: sonuç geçerli seçime eklenir (kapsam bütün çizim).
 */
export function qselect(doc, sel, o, ctx) {
  const c = ctxOf({ doc, ...ctx });
  const ids = scopeIds(doc, sel, o.append ? 'all' : o.scope);
  const def = o.op === 'all' ? null : qprops(doc, ids, o.type).find((d) => d.key === o.prop);
  if (o.op !== 'all' && !def) throw new Error(t('Özellik bulunamadı: {k}', { k: o.prop }));
  const hit = ids.filter((id) => { const e = doc.items.get(id).e; return ((!o.type || e.type === o.type) && matches(e, def, o.op, o.value, c)) === (o.include !== false); });
  return o.append ? [...new Set([...sel, ...hit])] : hit;
}

// ------------------------------------------------------------------ SELECTSIMILAR
/** SELECTSIMILARMODE bitleri (AutoCAD); 0 = yalnız nesne türü, varsayılan 130 = katman + ad */
export const SIMILAR_BITS = [[1, t('Renk')], [2, t('Katman')], [4, t('Çizgi tipi')], [8, t('Çizgi tipi ölçeği')], [16, t('Çizgi kalınlığı')], [32, t('Çizdirme stili')], [64, t('Nesne stili')], [128, t('Ad')]];
export const SIMILAR_DEFAULT = 130;

const TYPE_ALIAS = { POLYLINE2D: 'LWPOLYLINE', MLEADER: 'MULTILEADER' };
/** Nesnenin moda göre benzerlik anahtarı: aynı anahtar = benzer */
export function similarKey(e, mode = SIMILAR_DEFAULT, doc = null) {
  const k = [TYPE_ALIAS[e.type] || e.type];
  if (mode & 1) k.push('c', colorValue(e));
  if (mode & 2) k.push('l', String(e.layer || '0').toUpperCase());
  if (mode & 4) k.push('t', String(e.lineType || 'BYLAYER').toUpperCase());
  if (mode & 8) k.push('s', +(e.lineTypeScale || 1).toPrecision(9));
  if (mode & 16) k.push('w', lwIndex(e));
  if (mode & 32) k.push('p', e.plotStyleName || '');
  // yazı, ölçü, tablo, çoklu kılavuz stili
  if (mode & 64) k.push('o', String(e.styleName ?? e._ml?.style ?? e.tableStyleName ?? '').toUpperCase());
  // blok / dış referans adı, resim adı
  if (mode & 128) k.push('n', String((e.type === 'INSERT' ? effectiveBlockName(doc, e.name) : e.type === 'IMAGE' ? e._name : '') ?? '').toUpperCase());
  return k.join('\u0001');
}
export function similarIds(doc, seedIds, mode = SIMILAR_DEFAULT) {
  const keys = new Set();
  for (const id of seedIds) { const e = doc.items.get(id)?.e; if (e) keys.add(similarKey(e, mode, doc)); }
  return scopeIds(doc, [], 'all').filter((id) => keys.has(similarKey(doc.items.get(id).e, mode, doc)));
}
