// DXF yaması: korunan kayıtların, silinen ya da yeniden yazılan nesnelere verdiği özel başvurular (Ü2.10b) — saf mantık.
//  - DIMASSOC (ilişkili ölçü): bağlı olduğu geometri silindiyse, alt kaydı (köşe) yeniden numaralandıysa ya da ölçü tek başına taşındıysa
//    ilişki geçersizdir. AutoCAD'deki gibi kaldırılır: ölçü ilişkisiz kalır, boşta işaretçi yazılmaz.
//  - LEADER: bağlı yazısı (340) silinen değişmemiş kılavuz yazısız olur (73 = 3).
// Tam yazımdaki karşılıkları: src/dxfpass.js passFinalize, src/dxf/nativerec.js leaderSubs.
import { normH } from './sourcedoc.js';

/**
 * Uzantı sözlüğü ağacından geçersiz DIMASSOC kayıtlarını çıkarır (tam yazım). objs: {tutamaç: çiftler}, alive(h) → bağlı nesne yazılıyor mu.
 * Değişiklik yoksa objs'nin kendisi döner.
 */
export function dropStaleAssoc(objs, alive) {
  const bad = new Set();
  for (const [h, r] of Object.entries(objs || {})) if (r?.[0]?.[1] === 'DIMASSOC' && r.some(([c, v]) => c === 331 && normH(v) && !alive(normH(v)))) bad.add(h);
  if (!bad.size) return objs;
  const out = {};
  for (const [h, r] of Object.entries(objs)) {
    if (bad.has(h)) continue;
    out[h] = r.filter((p, i) => !((p[0] === 350 || p[0] === 360) && bad.has(normH(p[1]))) && !(p[0] === 3 && (r[i + 1]?.[0] === 350 || r[i + 1]?.[0] === 360) && bad.has(normH(r[i + 1][1]))));
  }
  return out;
}

/**
 * @param {object} x S (kaynak belge), sObj (OBJECTS bölümü), drop, repl, M (taze → kaynak tutamaç), pe (çift düzenlemeleri),
 *   deleted, isGone(h), dropRec(i), moved: Set (kendisi dönüştürülen ölçülerin kaynak tutamaçları)
 */
export function prunePatchLinks({ S, sObj, drop, repl, M, pe, deleted, isGone, dropRec, moved }) {
  if (!deleted.size && !repl.size) return;
  const kept = new Set(M.values()), lost = new Set(), changed = new Set();
  for (const { g } of repl.values()) g.forEach((i, n) => { const h = S.recs[i].h; if (!h) return; changed.add(h); if (n && !kept.has(h)) lost.add(h); });
  const dead = (h) => h && (isGone(h) || lost.has(h));
  for (let i = sObj.a + 1; i < sObj.b; i++) {
    const r = S.recs[i];
    if (r.type !== 'DIMASSOC' || drop.has(i)) continue;
    let dim = null, sub = false, bad = false, still = false;
    for (let k = r.s + 1; k < r.e; k++) {
      const c = S.code[k];
      if (c === 100) sub = true;
      else if (sub && c === 330 && !dim) dim = normH(S.vl[k]);
      else if (sub && c === 331) { const h = normH(S.vl[k]); if (dead(h)) bad = true; else if (h && !changed.has(h)) still = true; }
    }
    if (bad || (still && moved?.has(dim))) dropRec(i);
  }
  if (!deleted.size) return;
  for (let i = 0; i < S.recs.length; i++) {
    const r = S.recs[i];
    if (r.type !== 'LEADER' || drop.has(i) || repl.has(i)) continue;
    let k340 = -1, k73 = -1;
    for (let k = r.s + 1; k < r.e && S.code[k] < 1000; k++) { if (S.code[k] === 340) k340 = k; else if (S.code[k] === 73) k73 = k; }
    if (k340 < 0 || !isGone(normH(S.vl[k340]))) continue;
    pe.set(k340, { to: k340 + 1, pairs: [] });
    if (k73 >= 0) pe.set(k73, { to: k73 + 1, pairs: [[S.cl[k73], '3']] });
  }
}
