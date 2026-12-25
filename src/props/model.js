// Ü3.6 — Özellikler paleti modeli (DOM yok): seçim → tür listesi, kategoriler, ortak değer ya da *FARKLI*. Ayrıntı: docs/features/ozellikler.md
import { t, tn } from '../i18n.js';
import { CATEGORIES, defsFor, ctxOf, typeLabel } from './registry.js';

/** Ortak değer: hepsi eşitse (sayıda göreli 1e-9) {value}, değilse {varies: true}; hiçbirinde yoksa {none: true} */
export function common(ents, get) {
  let v0, first = true;
  for (const e of ents) {
    let v;
    try { v = get(e); } catch { v = NaN; }
    if (first) { v0 = v; first = false; continue; }
    const same = typeof v === 'number' && typeof v0 === 'number'
      ? (Number.isNaN(v) && Number.isNaN(v0)) || Math.abs(v - v0) <= 1e-9 * Math.max(1, Math.abs(v0))
      : v === v0;
    if (!same) return { varies: true };
  }
  return typeof v0 === 'number' && Number.isNaN(v0) ? { none: true } : { value: v0 };
}

/** Seçimdeki türler: [{type, label, count}] (çoktan aza) */
export function selectionTypes(ents) {
  const m = new Map();
  for (const e of ents) m.set(e.type, (m.get(e.type) || 0) + 1);
  return [...m].map(([type, count]) => ({ type, label: typeLabel(type), count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'tr'));
}

/** Türlerin ortak alanları (tek türde hepsi) */
export function sharedDefs(types, sample = null, c = ctxOf()) {
  if (!types.length) return [];
  const lists = types.map((ty) => defsFor(ty, types.length === 1 ? sample : null, c));
  if (lists.length === 1) return lists[0];
  // karışık seçim: yalnız ortak (genel, 3B) alanlar — aynı adlı geometri alanları tür başına farklı tanımlıdır
  return lists[0].filter((f) => (f.cat === 'general' || f.cat === 'v3d') && lists.every((l) => l.some((g) => g.key === f.key)));
}

/**
 * Palet modeli. type: tür süzgeci (null → tümü).
 * → {title, types, type, count, ents, cats: [{key, label, fields: [{def, value?, varies?, none?, ro}]}]}
 */
export function propsModel(ents, ctx, type = null) {
  const c = ctxOf(ctx);
  const all = (ents || []).filter(Boolean);
  const types = selectionTypes(all);
  if (type && !types.some((x) => x.type === type)) type = null;
  const sub = type ? all.filter((e) => e.type === type) : all;
  const keys = type ? [type] : types.map((x) => x.type);
  const one = sub.length === 1;
  const defs = sharedDefs(keys, one ? sub[0] : null, c);
  const cats = CATEGORIES.map(([key, label]) => ({
    key, label,
    fields: defs.filter((d) => d.cat === key && (one || !d.single)).map((d) => {
      const f = { def: d, ...common(sub, (e) => d.get(e, c)) };
      // hiçbir nesnede yoksa ya da düzenleme bu nesnede geçersizse alan gri
      f.ro = !d.set || !!f.none;
      return f;
    }).concat(!one && key === 'geometry' ? areaSum(sub, defs, c) : []),
  })).filter((x) => x.fields.length);
  const title = all.length === 1 ? types[0].label : tn('Tümü ({n})', all.length);
  return { title, types, type, count: sub.length, ents: sub, cats };
}

/** Birden çok tarama / polyline / daire / bölge seçiliyken toplam alan (AutoCAD "Cumulative Area") */
function areaSum(ents, defs, c) {
  const d = defs.find((x) => x.key === 'area' && x.unit === 'A');
  if (!d) return [];
  let S = 0;
  for (const e of ents) { const v = d.get(e, c); if (Number.isFinite(v)) S += v; }
  return [{ def: { key: 'areaSum', cat: 'geometry', label: t('Toplam alan'), kind: 'num', unit: 'A', get: () => S }, value: S, ro: true }];
}

/** Özellik bu nesnede yok mu (get → NaN) */
const lacks = (def, e, c) => { try { return Number.isNaN(def.get(e, c)); } catch { return true; } };

const same = (def, e, v, c) => { try { return !!def.get && def.get(e, c) === v; } catch { return false; } };

/**
 * Alanı seçime uygular (tek geri alma adımı). type: yalnız bu türdekiler. Kilitli katmandaki nesneler ve özelliği hiç
 * taşımayanlar (get → NaN; ör. ölçek yazılırken dolu tarama) atlanır; özelliği taşıyan bir nesne değeri reddederse hiçbiri değişmez.
 * → {n: değişen, locked: atlanan} | {error}
 */
export function applyField(doc, ids, def, v, ctx, type = null) {
  if (!def?.set) return { error: t('{label} salt okunur', { label: def?.label ?? '' }) };
  const c = ctxOf({ doc, ...ctx });
  const todo = [];
  const bad = { error: t('Geçersiz değer: {label}', { label: def.label }) };
  let locked = 0, absent = 0;
  for (const id of ids) {
    const it = doc.items.get(id);
    if (!it || (type && it.e.type !== type)) continue;
    if (doc.isLocked(it)) { locked++; continue; }
    if (def.valid && !def.valid(v, it.e, c)) { if (!lacks(def, it.e, c)) return bad; absent++; continue; }
    todo.push(id);
  }
  if (absent && !todo.length) return bad;
  const changes = [];
  for (const id of todo) {
    if (same(def, doc.items.get(id).e, v, c)) continue; // değer zaten aynı: boş geri alma adımı oluşmaz
    const before = structuredClone(doc.items.get(id).e), after = structuredClone(before);
    def.set(after, v, c);
    if (JSON.stringify(before) !== JSON.stringify(after)) changes.push({ id, before, after });
  }
  if (changes.length) doc.commit(t('Özellik: {label}', { label: def.label }), changes);
  return { n: changes.length, locked };
}
