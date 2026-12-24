// Ek açıklamalı nesnenin başka çizime / birime taşınması (pano, tasarım merkezi, WBLOCK) — saf mantık, DOM yok.
// Nesneler ölçekleri AD olarak tutar ve ölçek başına konum k'ye bağlıdır: hedefte adı bilinmeyen ya da başka orana ait ölçek "1:N" olur,
// birim değişince k'ler yeni birime çevrilir. Belge: docs/features/annoscale.md · testler: tests/r5-annotative.test.js
import { nOfName, nameOfN, unitMmOf, scaleSizes, curN, cfgOf } from '../annoscale.js';
import { resolveScale, scaleN, scaleListOf, isCustomList } from '../scalelist.js';

const okN = (v) => Number.isFinite(v) && v > 0;
const near = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
const plainN = (nm) => { const r = resolveScale([], nm); return r ? scaleN(r) : NaN; };

/** Nesnelerin kullandığı, adından "1:N" çözülemeyen (ya da listede başka anlamı olan) ölçekler: [[ad, N], …] */
export function customScales(doc, ents) {
  const m = new Map();
  for (const e of ents) for (const nm of Array.isArray(e?._anno?.scales) ? e._anno.scales : []) {
    if (m.has(nm)) continue;
    const N = nOfName(doc, nm);
    if (okN(N) && !near(plainN(nm), N)) m.set(nm, N);
  }
  return [...m];
}

/** Ölçek adlarını hedef çizimde aynı 1:N değerine çözülen adlara çevirir. names: customScales sonucu (güvenilmez olabilir) */
export function adoptNames(doc, e, names) {
  const a = e?._anno;
  if (!Array.isArray(a?.scales)) return;
  const src = new Map((Array.isArray(names) ? names : []).filter((x) => Array.isArray(x) && okN(+x[1])).map((x) => [String(x[0]), +x[1]]));
  a.scales = [...new Set(a.scales.map((nm) => {
    const N = src.get(nm) ?? plainN(nm);
    return !okN(N) || near(nOfName(doc, nm), N) ? nm : nameOfN(doc, N);
  }))];
}

/** Birim değişimi: k ve ölçek başına konum anahtarları r katına çıkar. keepModel: geometri sayıları aynı kalıyorsa kâğıt boyutu 1/r olur */
export function rescaleK(e, r, keepModel = false) {
  const a = e?._anno;
  if (!a || !okN(r) || near(r, 1)) return;
  if (okN(a.k)) a.k *= r;
  if (Array.isArray(a.off)) a.off = a.off.map(([k, x, y]) => [k * r, x, y]);
  if (keepModel && a.paper) a.paper = scaleSizes(a.paper, 1 / r);
}

/** WBLOCK: yeni çizimin ölçek listesi ve geçerli ölçeği (docExt); ek açıklama kullanılmıyorsa null */
export function annoExt(doc) {
  const out = {};
  if (doc.annoscale) out.annoscale = { ...cfgOf(doc), nFor: cfgOf(doc).cur, n: curN(doc) };
  if (Array.isArray(doc._scaleList) && isCustomList(doc._scaleList)) out.scalelist = { v: 1, list: scaleListOf(doc) };
  return Object.keys(out).length ? out : null;
}
/** Birim oranı: kaynak / hedef birimin mm karşılıkları */
export const unitRatio = (from, to) => unitMmOf({ units: from }) / unitMmOf({ units: to });
