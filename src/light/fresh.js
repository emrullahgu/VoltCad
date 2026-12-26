// Saklanan ışık sonucunun (FOTOMETRİ, YUZEYHESAP, DISALAN, ISIKKIRLILIGI, UGRNOKTA) girdisi değişti mi — saf mantık, DOM yok.
// Kayıtla birlikte girdinin izi saklanır (src). Armatür silinmiş / taşınmış / tipi değişmişse ya da hesap alanı değişmişse rapor kayıttaki
// OLUMLU sonucu yazmaz ("kontrol edilemedi"); olumsuz sonuç kalır. İzde yalnız sonucu etkileyen veri vardır: pano, devre ve etiket
// öznitelikleri yoktur (devre atamak ışık hesabını bozmaz). İzsiz eski kayıt denetlenemez (null). Belge: docs/features/lightreport.md
import { hashStr } from './scenes.js';
import { attrOf, ATTR_TAGS } from './illum.js';
import { worldVerts } from '../geometry.js';
import { tOut } from '../i18n.js';

const r9 = (v) => (Number.isFinite(+v) ? +(+v).toPrecision(9) + 0 : 0);
/** Anahtar sırasından bağımsız düz veri (.vcad / DXF gidiş dönüşünde sıra değişebilir) */
const flat = (o) => (o && typeof o === 'object' ? Object.entries(o).filter(([, v]) => v != null && v !== '').sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, flat(v)]) : o ?? null);
const LIM = 2000; // izdeki en çok armatür: fazlası tek özet olarak saklanır

/** Armatür eklemesinin (blok içeriği ve blok eşlemesi dahil) hesaba giren verisinin özeti */
export function lumFp(e, blocks, blockMap = {}, seen = []) {
  const ip = e.insertionPoint || {}, map = Object.hasOwn(blockMap, e.name) ? blockMap[e.name] : null;
  const o = [e.name, r9(ip.x), r9(ip.y), r9(ip.z), r9(e.rotation), r9(e.xScale ?? 1), r9(e.yScale ?? 1), r9(e.zScale ?? 1), r9(e.extrusionDirection?.z ?? 1),
    e.columnCount || 1, e.rowCount || 1, r9(e.columnSpacing), r9(e.rowSpacing), flat(e._illum), flat(map), Object.values(ATTR_TAGS).map((tg) => attrOf(e, tg) || '')];
  const b = seen.includes(e.name) ? null : blocks?.get?.(e.name);
  const inner = (b?.entities || []).filter((x) => x?.type === 'INSERT').map((x) => lumFp(x, blocks, blockMap, [...seen, e.name]));
  return hashStr(JSON.stringify([o, inner.length ? [r9(b.basePoint?.x), r9(b.basePoint?.y), ...inner] : 0]));
}
const typesFp = (store, ids) => hashStr(JSON.stringify(ids.map((id) => { const x = (store?.types || []).find((q) => q.id === id); return x ? [x.id, x.hash, x.phi ?? '', x.lampSet ?? 0, x.Hm ?? '', x.c0 ?? 0, x.emitL ?? '', x.emitW ?? ''] : id; })));
const isPoly = (e) => e?.type === 'LWPOLYLINE' || e?.type === 'POLYLINE2D';
/** Alan / yüzey polyline'ının özeti */
export const areaSig = (e) => hashStr(JSON.stringify([e.flag & 1, worldVerts(e).map((v) => [r9(v.x), r9(v.y), r9(v.bulge)]), flat(e._calcsurf)]));
const areaSigs = (doc) => { const s = new Set(); for (const it of doc.items.values()) if (isPoly(it.e)) s.add(areaSig(it.e)); return s; };

/**
 * @param {{ents: object[], all?: boolean, types: string[], store: object, areas?: object[]}} o
 *   ents: hesaba giren armatür eklemeleri; all: çizimdeki bütün armatürler hesaplandı (yeni eklenen de sonucu bozar);
 *   types: kullanılan tip kodları; store: FOTOMETRİ verisi; areas: hesap alanı polyline nesneleri
 */
export function lightSource(doc, { ents, all = false, types, store, areas = [] }) {
  const fps = ents.map((e) => lumFp(e, doc.blocks, store?.blockMap)).sort(), ids = [...new Set(types.map(String))].sort();
  return { ...(all || fps.length > LIM ? { set: hashStr(fps.join()) } : { need: fps }), types: ids, tfp: typesFp(store, ids), ...(areas.length ? { areas: areas.map(areaSig) } : {}) };
}

/**
 * Çizimin güncel hâlini bir kez okuyan denetleyici. Dönüş (kayıt izi) → true: değişmiş, false: aynı, null: iz yok.
 * @param {() => object[]} lums çizimdeki bütün armatür eklemeleri (YUZEYHESAP ile aynı sınıflama)
 */
export function lightChecker(doc, store, lums) {
  let set = null, have = null, areas = null;
  const fps = (list) => list.map((e) => lumFp(e, doc.blocks, store?.blockMap));
  return (src) => {
    if (!src || typeof src !== 'object' || !Array.isArray(src.types)) return null;
    if (typesFp(store, src.types) !== src.tfp) return true;
    if (src.areas?.length) { areas ??= areaSigs(doc); if (src.areas.some((a) => !areas.has(a))) return true; }
    if (src.set != null) { set ??= hashStr(fps(lums()).sort().join()); return set !== src.set; }
    if (!Array.isArray(src.need)) return null;
    if (!have) { have = new Map(); for (const f of fps([...doc.items.values()].map((it) => it.e).filter((e) => e?.type === 'INSERT'))) have.set(f, (have.get(f) || 0) + 1); }
    const n = new Map(); for (const f of src.need) n.set(f, (n.get(f) || 0) + 1);
    return [...n].some(([f, k]) => (have.get(f) || 0) < k);
  };
}

/** Çizimi hesaptan sonra değişen kayıtların uyarısı (elektrik raporu ışık bölümleri; D: rapor belgesi) */
export function staleNote(D, names) {
  if (names.length) D.para(tOut('KONTROL EDİLEMEDİ: armatürler, armatür tipleri ya da hesap alanı hesaptan sonra değişti; bu kayıtlar güncel değil: {list}. Hesabı yeniden yapın.', { list: names.join(', ') }), 8.5, { bold: true, color: '0.55 0.4 0.05' });
}
