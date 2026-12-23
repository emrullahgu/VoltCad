// DXF yaması: korunan kayıtların, silinen ya da yeniden yazılan nesnelere verdiği özel başvurular (Ü2.10b) — saf mantık.
//  - DIMASSOC (ilişkili ölçü): bağlı olduğu geometri silindiyse, alt kaydı (köşe) yeniden numaralandıysa ya da ölçü tek başına taşındıysa
//    ilişki geçersizdir. AutoCAD'deki gibi kaldırılır: ölçü ilişkisiz kalır, boşta işaretçi yazılmaz.
//  - LEADER: bağlı yazısı (340) silinen değişmemiş kılavuz yazısız olur (73 = 3).
// Tam yazımdaki karşılıkları: src/dxfpass.js passFinalize, src/dxf/nativerec.js leaderSubs.
import { normH, isPointerCode } from './sourcedoc.js';
import { isDynParam } from './x2prune.js';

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

/** Başvuruları başka yerde ayıklanan türler: sözlük, grup, DIMASSOC, LEADER (yukarıda, patchwriter.js); sıra tablosu (x2write.js x2Patch) */
const OWN_RULE = new Set(['DICTIONARY', 'ACDBDICTIONARYWDFLT', 'GROUP', 'DIMASSOC', 'LEADER', 'SORTENTSTABLE', 'ACDSRECORD', 'SECTION']);
/** Dikdörtgen olmayan pencere kırpması (VIEWPORT 90) */
const NONRECT = 65536;
/**
 * Korunan kaynak kayıtlarından, dosyada artık bulunmayan nesneye giden öteki işaretçiler (proxy, XRECORD, ACDBASSOC…, XDATA 1005) boş tutamaç
 * olur: sıra ve sayaç bozulmaz. İstisna: {BLKREFS ve {ACAD_REACTORS girdisi çıkar; sınırı silinen tarama ilişkisiz olur (71 = 0, 97 = 0);
 * kırpma sınırı silinen pencere dikdörtgene döner. dead(h) → nesne çıktıda yok mu
 */
export function nullDeadPointers({ S, drop, repl, objRepl, pe, dead }) {
  for (let i = 0; i < S.recs.length; i++) {
    const r = S.recs[i];
    if (drop.has(i) || repl.has(i) || objRepl.has(i) || OWN_RULE.has(r.type) || isDynParam(r.type)) continue;
    let grp = '', sub = false, assoc = false, unclip = false;
    for (let k = r.s + 1; k < r.e; k++) {
      const c = S.code[k], ed = pe.get(k);
      if (ed) { k = Math.max(k, ed.to - 1); continue; }
      if (c === 100) { sub = true; continue; }
      if (c === 102) { const v = S.vl[k].trim(); grp = v.startsWith('{') ? v : ''; continue; }
      if (!isPointerCode(c)) continue;
      const h = normH(S.vl[k]);
      if (!h || !dead(h)) continue;
      if (grp === '{BLKREFS' || grp === '{ACAD_REACTORS') { pe.set(k, { to: k + 1, pairs: [] }); continue; }
      if (!sub) continue; // sahip ve uzantı sözlüğü
      if (r.type === 'HATCH' && c === 330) { assoc = true; continue; }
      if (r.type === 'VIEWPORT' && c < 1000) { if (c !== 340) continue; unclip = true; }
      pe.set(k, { to: k + 1, pairs: [[S.cl[k], '0']] });
    }
    if (assoc) unassocHatch(S, r, pe);
    if (unclip) for (let k = r.s + 1; k < r.e; k++) if (S.code[k] === 90 && !pe.has(k)) { pe.set(k, { to: k + 1, pairs: [[S.cl[k], String((parseInt(S.vl[k], 10) || 0) & ~NONRECT)]] }); break; }
  }
}
function unassocHatch(S, r, pe) {
  const set = (k, pairs) => { if (!pe.has(k)) pe.set(k, { to: k + 1, pairs }); };
  let sub = false, flag = false, list = false;
  for (let k = r.s + 1; k < r.e && S.code[k] < 1000; k++) {
    const c = S.code[k];
    if (c === 100) { sub = S.vl[k].trim() === 'AcDbHatch'; continue; }
    if (!sub) continue;
    if (c === 71 && !flag) { flag = true; set(k, [[S.cl[k], '0']]); }
    if (c === 97) { list = true; set(k, [[S.cl[k], '0']]); } else if (c === 330 && list) set(k, []); else list = false;
  }
}
