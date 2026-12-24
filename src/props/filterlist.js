// R6 — FILTER: ölçüt listesi (VE / VEYA / DEĞİL grupları) ve adlandırılmış süzgeçler. DOM yok. Ayrıntı: docs/features/ozellikler.md
//
// Liste öğesi: {k: 'c', type, prop, op, value}  ölçüt (type boş: bütün türler; prop boş: yalnız tür)
//              {k: '(', op: 'AND'|'OR'|'NOT'} … {k: ')'}  grup. Grup dışındaki ölçütler VE ile birleşir (AutoCAD).
import { t } from '../i18n.js';
import { defsFor, ctxOf, typeLabel } from './registry.js';
import { matches, scopeIds, OPERATORS } from './qselect.js';
import { colorText, LW_OPTIONS } from './common.js';

export const GROUPS = [['AND', t('VE')], ['OR', t('VEYA')], ['NOT', t('DEĞİL')]];
const opName = (o) => GROUPS.find(([k]) => k === o)?.[1] || o;

/** Liste → ağaç {op, kids}; ayraç hatasında Error */
export function parseList(list) {
  const root = { op: 'AND', kids: [] }, st = [root];
  for (const x of list || []) {
    if (x.k === '(') { const g = { op: x.op, kids: [] }; st.at(-1).kids.push(g); st.push(g); }
    else if (x.k === ')') {
      if (st.length < 2) throw new Error(t('Grup bitişinin başlangıcı yok.'));
      const g = st.pop();
      if (!g.kids.length) throw new Error(t('Boş grup: {op}', { op: opName(g.op) }));
      if (g.op === 'NOT' && g.kids.length !== 1) throw new Error(t('DEĞİL grubunda tek ölçüt ya da grup olmalı.'));
    } else st.at(-1).kids.push(x);
  }
  if (st.length > 1) throw new Error(t('Grup kapatılmamış: {op}', { op: opName(st.at(-1).op) }));
  return root;
}
function test(n, e, c, defs) {
  if (n.k === 'c') {
    if (n.type && e.type !== n.type) return false;
    if (!n.prop) return true;
    const d = defs(e).get(n.prop);
    return !!d && matches(e, d, n.op, n.value, c);
  }
  if (n.op === 'NOT') return !test(n.kids[0], e, c, defs);
  return n.op === 'OR' ? n.kids.some((k) => test(k, e, c, defs)) : n.kids.every((k) => test(k, e, c, defs));
}
/** Süzgece uyan nesne kimlikleri. scope: 'all' | 'sel' */
export function filterIds(doc, sel, list, scope, ctx) {
  const root = parseList(list), c = ctxOf({ doc, ...ctx }), cache = new Map();
  if (!root.kids.length) throw new Error(t('Süzgeç listesi boş.'));
  const defs = (e) => { let m = cache.get(e.type); if (!m) cache.set(e.type, (m = new Map(defsFor(e.type, null, c).map((d) => [d.key, d])))); return m; };
  return scopeIds(doc, sel, scope).filter((id) => test(root, doc.items.get(id).e, c, defs));
}

/** Ölçütün okunur metni */
export function itemText(x, doc = null) {
  if (x.k === '(') return `** ${t('{op} başlangıcı', { op: opName(x.op) })}`;
  if (x.k === ')') return `** ${t('grup sonu')}`;
  const ty = x.type ? typeLabel(x.type) : '';
  if (!x.prop) return t('Nesne türü = {type}', { type: ty });
  const d = defsFor(x.type || 'LINE', null, ctxOf({ doc })).find((y) => y.key === x.prop);
  const v = d?.kind === 'color' ? colorText(x.value) : d?.kind === 'lw' ? LW_OPTIONS().find(([k]) => k === x.value)?.[1] : d?.kind === 'bool' ? (x.value ? t('Evet') : t('Hayır')) : x.value;
  return `${ty ? ty + ' · ' : ''}${d?.label || x.prop} ${x.op === '*' ? '≈' : x.op} ${v}`;
}

// ------------------------------------------------------------------ adlandırılmış süzgeçler (tarayıcı deposu)
const KEY = 'voltcad.filters';
const valid = (x) => x && (x.k === ')' || (x.k === '(' && GROUPS.some(([k]) => k === x.op)) || (x.k === 'c' && typeof (x.type ?? '') === 'string' && (!x.prop || OPERATORS.some(([k]) => k === x.op))));
export function savedFilters(store = globalThis.localStorage) {
  try { const o = JSON.parse(store?.getItem(KEY) || '{}'); return new Map(Object.entries(o && typeof o === 'object' ? o : {}).filter(([, l]) => Array.isArray(l) && l.every(valid))); } catch { return new Map(); }
}
export function storeFilters(map, store = globalThis.localStorage) { try { store?.setItem(KEY, JSON.stringify(Object.fromEntries(map))); return true; } catch { return false; } }
