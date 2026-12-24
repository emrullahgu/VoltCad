// Ölçek listesinin (SCALELISTEDIT) ek açıklamalı nesnelere yansıması — saf mantık, DOM yok.
// Nesneler ölçekleri ad olarak tutar: listede adı / değeri değişen ya da silinen ölçek nesne listelerinde de güncellenir (AutoCAD'de ölçek
// nesne başvurusudur). Liste ve nesneler TEK geri alma adımındadır. Belge: docs/features/annoscale.md · testler: tests/r5-annotative.test.js
import { isAnno, nOfName, nameOfN, kOfN } from '../annoscale.js';
import { sanitizeList, isCustomList, scaleListOf } from '../scalelist.js';
import { offOf } from './reps.js';
import { t } from '../i18n.js';

const U = (s) => String(s).toLocaleUpperCase('tr');
const near = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));

/**
 * @param {object} doc
 * @param {object[]} list yeni liste
 * @param {[string, string][]} [renames] eski ad → yeni ad (değişmeyen adlar da verilebilir; listede olmayan eski ad silinmiştir)
 * @returns {number} ölçek listesi güncellenen nesne sayısı
 */
export function applyScaleList(doc, list, renames = []) {
  const l = sanitizeList(list), now = l.length && isCustomList(l) ? l : null, was = doc._scaleList;
  const same = JSON.stringify(scaleListOf(doc)) === JSON.stringify(now || scaleListOf({}));
  if (same) return 0;
  const ren = new Map(renames.map(([a, b]) => [U(a), b])), names = new Set((now || scaleListOf({})).map((s) => U(s.name)));
  const N0 = new Map(), used = [];
  for (const [id, it] of doc.items) if (isAnno(it.e)) { used.push([id, it.e]); for (const nm of it.e._anno.scales || []) if (!N0.has(nm)) N0.set(nm, nOfName(doc, nm)); }
  const set = (v) => { if (v) doc._scaleList = v; else delete doc._scaleList; doc.dirty = true; };
  set(now);
  const to = new Map(); // nesnedeki ad → [yeni ad, eski N, yeni N]
  for (const [nm, n0] of N0) {
    const r = ren.get(U(nm));
    if (r != null && names.has(U(r))) { to.set(nm, [r, n0, nOfName(doc, r)]); continue; }
    if (n0 > 0 && !near(nOfName(doc, nm) || 0, n0)) to.set(nm, [nameOfN(doc, n0), n0, n0]); // silindi: aynı değerli kayıt ya da "1:N"
  }
  const changes = [];
  for (const [id, e] of used) {
    if (!(e._anno.scales || []).some((nm) => { const m = to.get(nm); return m && (m[0] !== nm || !near(m[1], m[2])); })) continue;
    const after = structuredClone(e), a = after._anno, out = [], off0 = e._anno.off;
    for (const nm of a.scales) {
      const m = to.get(nm), x = m ? m[0] : nm;
      if (!out.some((y) => U(y) === U(x))) out.push(x);
      if (!m || !a.off || near(m[1], m[2]) || !(m[1] > 0) || !(m[2] > 0)) continue;
      const k0 = kOfN(doc, m[1]), k1 = kOfN(doc, m[2]), v = [k1, ...offOf(off0, k0)]; // değeri değişen ölçeğin temsili yerinde kalır
      a.off = [...a.off.filter((o) => !near(o[0], k1)), v];
    }
    a.scales = out;
    if (JSON.stringify(after) !== JSON.stringify(e)) changes.push({ id, before: structuredClone(e), after });
  }
  const hooks = { undo: () => set(was), redo: () => set(now) };
  if (typeof doc.commit === 'function') doc.commit(t('Ölçek listesi'), changes, hooks);
  return changes.length;
}
