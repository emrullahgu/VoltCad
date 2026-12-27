// Model ve paftaların geri alma yığınları ayrı, tanım tabloları (blok, katman, stil, çizgi tipi) ortaktır: bir adımın geri alınması ya da
// yinelenmesi tabloyu bütünüyle geri yazarsa öteki sekmede sonradan açılan tanımlar kaybolur. Burada yalnız adımın değiştirdiği kayıtlar yazılır. DOM yok.
import { mlBlockRefs } from './mleaderrefs.js';

const up = (v) => String(v ?? '').toUpperCase();
const json = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const isRec = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Nesnelerin kullandığı tanım adları (büyük harf): model, paftalar ve eklenen blokların içi.
 * was: adımdan önceki kullanım; geri alırken bunlar sayılmaz (tanımı adımdan önce de olmayan ad, ör. DENETLE'nin açtığı eksik katman).
 */
export function namesUsed(doc, was = null) {
  const n = { blocks: new Set(), layers: new Set(), textStyles: new Set(), ltypes: new Set(), dimStyles: new Set() }, by = new Map();
  for (const k of doc.blocks?.keys() || []) { const u = up(k); if (!by.has(u)) by.set(u, []); by.get(u).push(k); }
  const see = (e) => {
    if (!e || typeof e !== 'object') return;
    n.layers.add(up(e.layer || '0')); n.ltypes.add(up(e.lineType));
    for (const s of [e.styleName, e.text?.styleName, e._mlr?.tstyle]) if (s) n.textStyles.add(up(s));
    if (e.styleName && /DIMENSION|LEADER|TOLERANCE/.test(e.type)) n.dimStyles.add(up(e.styleName));
    for (const a of e.attribs || []) see(a);
    for (const r of [e.name, ...mlBlockRefs(e)]) if (typeof r === 'string') for (const k of by.get(up(r)) || []) if (!n.blocks.has(up(k))) { n.blocks.add(up(k)); for (const x of doc.blocks.get(k)?.entities || []) see(x); }
  };
  for (const it of doc.items?.values() || []) see(it.e);
  for (const L of doc.layouts || []) if (L._doc) for (const it of L._doc.items.values()) see(it.e); else (L.entities || []).forEach(see);
  for (const L of doc.layers?.values() || []) n.ltypes.add(up(L?.lt));
  if (was) for (const k of Object.keys(n)) for (const x of was[k]) n[k].delete(x);
  return n;
}

/**
 * Tabloyu from durumundan to durumuna getirir; iki durumda aynı olan ve adımdan sonra açılan kayıtlara dokunmaz.
 * from, to: [[anahtar, kayıt]]. used: silinmeyecek adlar (öteki sekmede sonradan kullanılmış tanım); adımın ilk uygulanışında nesneler henüz
 * değişmediğinden verilmez, geri alırken ve yinelerken nesneler yazıldıktan sonra hesaplanır.
 * auto: nesneler geri yazılırken eksik tanım boş açılır (document.js _ensureLayer): geri gelen kayıt onun yerine konur.
 * records: kayıt içeriğiyle karşılaştırılır ve değişen kayıtta yalnız değişen alanlar yazılır; yoksa kayıt nesnesi olduğu gibi konur.
 */
export function putTable(map, from, to, { records = false, used = null, auto = false } = {}) {
  const F = new Map(from), T = new Map(to), names = new Set([...T.keys()].map(up)), cur = new Map(map), copy = (v) => (records ? structuredClone(v) : v), same = records ? json : Object.is;
  map.clear();
  for (const [k, v] of T) {
    const now = cur.get(k);
    if (!cur.has(k)) { if (!F.has(k) || !same(F.get(k), v)) map.set(k, copy(v)); continue; } // adımın değiştirmediği kayıt sonradan silinmişse geri gelmez
    if (F.has(k) ? same(F.get(k), v) : !auto) { map.set(k, now); continue; } // aynı adla sonradan açılan ya da adımın dokunmadığı kayıt
    if (!records || !F.has(k) || !isRec(now) || !isRec(v)) { map.set(k, copy(v)); continue; }
    const f = F.get(k);
    for (const p of new Set([...Object.keys(f), ...Object.keys(v)])) if (!json(f[p], v[p])) { if (p in v) now[p] = structuredClone(v[p]); else delete now[p]; }
    map.set(k, now);
  }
  for (const [k, v] of cur) if (!map.has(k) && !T.has(k) && (!F.has(k) || (used?.has(up(k)) && !names.has(up(k))))) map.set(k, v);
}

/** Ölçü stili durumu ({tbl, cur, ovr}) için aynı kural (used: namesUsed(…).dimStyles); to boşsa ve sonradan stil eklenmemişse durum kaldırılır */
export function putDimState(doc, from, to, used = null) {
  const now = doc._dimStyles;
  if (!now) { if (to) doc._dimStyles = structuredClone(to); return; }
  const m = new Map(Object.entries(now.tbl || {})), T = Object.entries(to?.tbl || {});
  putTable(m, Object.entries(from?.tbl || {}), T, { records: true, used });
  if (!to && ![...m.keys()].some((k) => !(k in (from?.tbl || {})) || used?.has(up(k)))) { delete doc._dimStyles; return; }
  const next = { ...now, tbl: Object.fromEntries(m) };
  for (const k of ['cur', 'ovr']) if (to && !json(from?.[k], to[k])) next[k] = structuredClone(to[k]);
  if (!m.has(next.cur)) next.cur = to?.cur && m.has(to.cur) ? to.cur : [...m.keys()].find((k) => up(k) === 'STANDARD') ?? next.cur;
  doc._dimStyles = next;
}
