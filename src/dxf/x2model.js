// Ü2.10a: x2 verisi (src/dxf/x2scan.js) → belge modeli, çizim sırası ve değişiklik algısı — saf mantık, DOM yok.
import { rawToColor, upName } from '../vplayers.js';
import { codeToTr } from '../layerstates.js';
import { contentHash, normHandle } from '../dxfident.js';
import { pagePlotPairs } from './tableprops.js';
import { norm360 } from '../layout/vp.js';

const up = upName, nH = (h) => normHandle(h);
const hv = (h) => parseInt(h, 16);

/** db.x2 → pencerelerin frozenLayers / layerOvr alanları, katmanların vpFrozenNew bayrağı, çizim sırası ve doc._x2 (yükleme kancası) */
export function applyX2(db, doc) {
  const x = db?.x2;
  doc._x2 = null;
  if (!x) return null;
  for (const l of db.layers || []) if (l?.frozenInNew) { const L = doc.layers.get(l.name); if (L) L.vpFrozenNew = true; }
  const names = new Map([...doc.layers.keys()].map((n) => [up(n), n]));
  const byH = new Map();
  for (const L of doc.layouts || []) for (const vp of L.viewports || []) {
    const h = nH(vp.handle); if (h) byH.set(h, vp);
    const raw = h && x.vps[h];
    const fr = raw ? raw.body.filter((p) => p[0] === 331 || p[0] === 341).map((p) => nH(p[1])) : (vp.frozenLayerIds || []).map(nH);
    const l = [...new Set(fr.map((q) => names.get(up(x.lh[q]))).filter(Boolean))];
    if (l.length) vp.frozenLayers = l;
    delete vp.frozenLayerIds;
  }
  for (const o of x.ovr) {
    const vp = byH.get(o.vp);
    if (!vp || !names.has(o.layer)) continue;
    let v = null;
    if (o.kind === 'color') v = rawToColor(o.value);
    else if (o.kind === 'lt') v = x.lt[o.value] ? { lt: up(x.lt[o.value]) } : null;
    else if (o.kind === 'lw') v = Number.isFinite(o.value) ? { lw: o.value } : null;
    else if (Number.isFinite(o.value)) v = { tr: codeToTr(o.value) };
    if (v) Object.assign(((vp.layerOvr ||= {})[o.layer] ||= {}), v);
  }
  applySort(doc, x.sort);
  for (const L of doc.layouts || []) L.srcName = up(L.name); // pafta yeniden adlandırılsa da kaynağındaki veri bulunur
  const { plots, plotX, pages, vps, sort, ...keep } = x;
  const live = {};
  for (const h of byH.keys()) if (vps[h]) live[h] = vps[h];
  // sayfa ayarlarının ham grupları: VoltCAD'in modellemediği yazıcı / kâğıt / bayrak tam yazımda da korunur
  const pg = { cur: {}, named: {} };
  for (const l of db.layouts || []) if (l?.name && l.plotSettings) pg.cur[up(l.name)] = l.plotSettings;
  for (const p of db.pageSetups || []) if (p?.name) pg.named[up(p.name)] = p.pairs;
  doc._x2 = { ...keep, vps: live, hadSort: Object.keys(sort), pages: pg };
  return doc._x2;
}

/** SORTENTSTABLE: çizim sırası = sıra tutamacına göre artan (tabloda olmayan nesnede kendi tutamacı) */
export function sortByTable(list, handleOf, pairs) {
  const m = new Map(pairs), key = new Map();
  list.forEach((e, i) => { const h = nH(handleOf(e)); key.set(e, [h ? hv(m.get(h) || h) : Infinity, i]); });
  return [...list].sort((a, b) => { const p = key.get(a), q = key.get(b); return p[0] === q[0] ? p[1] - q[1] : p[0] < q[0] ? -1 : 1; });
}
/** Blok tanımlarının SORTENTSTABLE sırası (ayrıştırma sonunda; blok geometrisi bu sırayla açılır). Sıra tablosu yoksa dokunulmaz */
export function sortBlocks(blocks, sort) {
  const by = new Map(Object.entries(sort || {}).filter(([k]) => !/^\*(MODEL|PAPER)_SPACE/.test(k)));
  if (by.size) for (const b of blocks || []) { const pairs = by.get(up(b.name)); if (pairs && b.entities?.length) b.entities = sortByTable(b.entities, (e) => e.handle, pairs); }
}
/**
 * LibreDWG DXF'te pencere numarasını (69) tutamaç sırasına göre yeniden verir: kullanıcının penceresi 1 numarayı (paftanın genel
 * penceresi) alıp açılışta atlanabiliyordu. Numara dosyadaki kayıttan düzeltilir.
 */
export function fixViewportIds(lists, vps) {
  for (const l of lists) for (const e of l || []) {
    if (e?.type !== 'VIEWPORT') continue;
    const id = parseInt(vps?.[nH(e.handle)]?.body.find((p) => p[0] === 69)?.[1], 10);
    if (id > 0) e.viewportId = id;
  }
}
/** r5-plot: burulma açısı (derece, DXF 51). libredwg-web dönüştürücüsü yanlış alan adı okuduğundan vermez: DXF'te ham kayıttan, DWG'de x2.vpTwist'ten (VIEWTWIST) */
export function fixViewportTwist(lists, x2) {
  for (const l of lists) for (const e of l || []) {
    if (e?.type !== 'VIEWPORT') continue;
    const h = nH(e.handle), a = x2?.vpTwist?.[h] ?? parseFloat(x2?.vps?.[h]?.body.find((p) => p[0] === 51)?.[1]);
    if (Number.isFinite(a) && a) e.twistAngle = norm360(a);
  }
  if (x2) delete x2.vpTwist;
}
function applySort(doc, sort) {
  for (const [k, pairs] of Object.entries(sort || {})) {
    if (k === '*MODEL_SPACE') { doc.order = sortByTable(doc.order, (id) => doc.items.get(id)?.e?.handle, pairs); continue; }
    if (/^\*PAPER_SPACE/.test(k)) {
      const set = new Set(pairs.map((p) => p[0]));
      for (const L of doc.layouts || []) if (L.entities?.some((e) => set.has(nH(e.handle)))) L.entities = sortByTable(L.entities, (e) => e.handle, pairs);
      continue;
    }
    // blok içi sıra: ayrıştırma sonunda uygulandı (sortBlocks, src/parsecore.js)
  }
}

// ---------------------------------------------------------------- durum (değişiklik algısı)

const layoutEnts = (L) => (L._doc ? L._doc.order.map((id) => L._doc.items.get(id)?.e).filter(Boolean) : L.entities || []);
/** Kapsayıcılar: ['m' | 'l|PAFTA' | 'b|BLOK', çizim sırasındaki nesneler] */
export function* containersOf(doc) {
  yield ['m', doc.order.map((id) => doc.items.get(id)?.e).filter(Boolean)];
  for (const L of doc.layouts || []) yield ['l|' + up(L.name), layoutEnts(L)];
  for (const [n, b] of doc.blocks) if (!/^\*(model|paper)_space/i.test(n)) yield ['b|' + up(n), b?.entities || []];
}
export const entKey = (e) => nH(e.handle) || e.uid || e;
function ovrState(doc) {
  const m = new Map();
  for (const L of doc.layouts || []) for (const vp of L.viewports || []) for (const [n, o] of Object.entries(vp.layerOvr || {})) m.set(n, (m.get(n) || '') + '|' + (nH(vp.handle) || '?') + JSON.stringify(Object.entries(o).sort()));
  return m;
}
/** Yükleme anı durumu (patchwriter.takeSnapshot; tam yazımda sıra değişikliği algısı) */
export function x2State(doc) {
  if (!doc?.order || !doc?.items) return null;
  const order = new Map(), vps = new Map();
  for (const [k, l] of containersOf(doc)) if (l.length) order.set(k, l.map(entKey));
  for (const L of doc.layouts || []) for (const vp of L.viewports || []) { const h = nH(vp.handle); if (h) vps.set(h, contentHash(vp)); }
  return { order, vps, ovr: ovrState(doc) };
}
/** Sıra yüklemedekiyle birebir aynı mı */
function sameOrder(a, l) {
  if (l.length !== a.length) return false;
  for (let i = 0; i < a.length; i++) if (entKey(l[i]) !== a[i]) return false;
  return true;
}
/** Yüklemeden beri değişenler ({order: kapsayıcı, vps, newVps: [[pafta, pencere]], ovr: KATMAN}); hiçbiri değişmediyse null */
export function x2Diff(doc, was) {
  if (!was) return null;
  const d = { order: [], vps: [], newVps: [], ovr: [] };
  for (const [k, l] of containersOf(doc)) {
    const a = was.order.get(k);
    if (!a) continue;
    if (sameOrder(a, l)) continue; // olağan durum: sıra yüklemedeki gibi (kümeler kurulmaz)
    const inA = new Set(a), now = l.map(entKey), inB = new Set(now);
    const oldNow = now.filter((x) => inA.has(x)), oldWas = a.filter((x) => inB.has(x));
    let last = -1; now.forEach((x, i) => { if (inA.has(x)) last = i; });
    if (now.slice(0, last + 1).some((x) => !inA.has(x)) || oldNow.some((x, i) => x !== oldWas[i])) d.order.push(k); // araya giren yeni nesne de sıra değişikliğidir
  }
  for (const L of doc.layouts || []) for (const vp of L.viewports || []) {
    const h = nH(vp.handle);
    if (!h || !was.vps.has(h)) d.newVps.push([L, vp]); else if (was.vps.get(h) !== contentHash(vp)) d.vps.push(vp);
  }
  const now = ovrState(doc);
  for (const k of new Set([...was.ovr.keys(), ...now.keys()])) if (was.ovr.get(k) !== now.get(k)) d.ovr.push(k);
  return d.order.length || d.vps.length || d.newVps.length || d.ovr.length ? d : null;
}

/**
 * Sayfa ayarı: kaynaktaki ham gruplar + yalnız değişen alanlar. raw: ham çiftler, was: yükleme anındaki ayar, now: bugünkü ayar
 * (now yoksa ham hâli). VoltCAD'in modellemediği yazıcı, kâğıt adı, bayrak ve kâğıt görüntüsü kökeni korunur.
 */
export function mergePagePairs(raw, was, now, { unitMm = 1, unitMm0 = unitMm, isModel = false, enc = (s) => s } = {}) {
  const src = raw.map(([c, v]) => [c, [1, 2, 4, 6, 7].includes(c) ? enc(String(v ?? '')) : Number.isFinite(Number(v)) ? String(v) : '0']); // bozuk sayı (1e999, NaN) yazılmaz
  if (!now) return src;
  if (!was) return pagePlotPairs(now, { unitMm, isModel, enc });
  const a = new Map(pagePlotPairs(was, { unitMm: unitMm0, isModel, enc })), b = pagePlotPairs(now, { unitMm, isModel, enc });
  const scaled = b.some(([c, v]) => c === 143 && a.get(c) !== v);
  for (const [c, v] of b) {
    if (a.get(c) === v && !(scaled && [70, 75, 142, 143, 147].includes(c))) continue;
    const at = src.findIndex((p) => p[0] === c);
    let val = v;
    if (c === 70 && at >= 0) { const bits = (Number(a.get(70)) ^ Number(v)) | (scaled ? 16 : 0); val = String(((parseInt(src[at][1], 10) || 0) & ~bits) | (Number(v) & bits)); }
    if (at >= 0) src[at] = [c, val]; else src.push([c, val]);
  }
  return src;
}

export { currentBlockName, effectiveBlockName, dynamicBlockKind } from './effname.js';
