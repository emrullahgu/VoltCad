// VPORT tablosu: model alanının son görünümü, bölmeleri ve adlı bölme düzenleri DXF/DWG'ye yazılır ve dosyadan okunur. DOM yok.
// Yazılmazsa dosya başka programda (0,0) çevresinde, çoğu kez boş ekranla açılır. Belge: docs/features/pafta.md
import { peekModelView, savedModelView } from './spaceview.js';
import { packTiles } from './tiles.js';

const fin = Number.isFinite, clean = (v) => (Math.abs(v) < 1e-9 ? 0 : v);
const one = { box: [0, 0, 1, 1] };
/** {ad: [{box, cx, cy, h, a}]}: '*Active' ve adlı düzenler; h: görünen dünya yüksekliği, a: en/boy. Bilinen görünüm yoksa çizim sınırları */
export function vportRecords(doc, r = null) {
  const live = r?.doc === doc && r.W > 0 && r.H > 0 ? r : null, out = new Map();
  const conf = (T, W, H) => T.list.map((q) => { const w = (q.box[2] - q.box[0]) * W, h = (q.box[3] - q.box[1]) * H; return { box: q.box, cx: q.cx, cy: q.cy, ...(q.vh > 0 ? { h: q.vh, a: (q.vw || q.vh) / q.vh } : { h: h / q.s, a: w / h }) }; }); // vh: dosyadan geldi, henüz ekrana uygulanmadı
  const P = packTiles(doc, live), sized = (T) => (T.W > 0 && T.H > 0) || T.list.every((q) => q.vh > 0);
  const v = live ? peekModelView(live) : savedModelView(doc);
  if (P?.cur && sized(P.cur)) { const L = conf(P.cur, P.cur.W, P.cur.H); L.unshift(...L.splice(P.cur.act, 1)); out.set('*Active', L); } // etkin bölme ilk kayıttır
  else if (live && v?.s > 0) out.set('*Active', [{ ...one, cx: v.cx, cy: v.cy, h: live.H / v.s, a: live.W / live.H }]);
  else {
    const e = doc.extents?.(false), a = 1.6;
    if (e) out.set('*Active', [{ ...one, cx: (e[0] + e[2]) / 2, cy: (e[1] + e[3]) / 2, h: Math.max(e[3] - e[1], (e[2] - e[0]) / a) * 1.05, a }]);
  }
  for (const [k, T] of Object.entries(P?.saved || {})) if (sized(T)) { const L = conf(T, T.W, T.H); L.unshift(...L.splice(T.act, 1)); out.set(k, L); }
  for (const [k, L] of out) if (!L.every((q) => fin(q.cx) && fin(q.cy) && fin(q.h) && q.h > 0 && fin(q.a) && q.a > 0)) out.delete(k);
  return out;
}

/**
 * DXF kaynak yaması (src/dxf/patchwriter.js): AD → düzenin özeti. '*ACTIVE' yalnız bölme kutularıyla karşılaştırılır (kaydırma ve
 * yakınlaştırma çizim değişikliği değildir: değişmeyen dosya aynen yazılır); adlı düzen görünümleriyle.
 */
export function vportSig(doc) {
  const P = packTiles(doc), out = new Map();
  if (P?.cur) out.set('*ACTIVE', JSON.stringify(P.cur.list.map((q) => q.box.map((v) => +v.toFixed(6))).sort()));
  for (const [k, T] of Object.entries(P?.saved || {})) out.set(k.trim().toUpperCase(), JSON.stringify(T));
  return out;
}

/** registerDxfFinalizer: şablondaki VPORT kaydı görünümlerle değiştirilir */
export function writeVports(w, r = null) {
  if (!w?.P || !w.tableRange || !w.doc) return 0;
  const recs = vportRecords(w.doc, r);
  if (!recs.size) return 0;
  const P = w.P, { s, e } = w.tableRange('VPORT');
  let i = -1;
  for (let k = s + 1; k < e && i < 0; k++) if (P[k][0] === 0 && P[k][1] === 'VPORT') i = k;
  if (i < 0) return 0;
  const tpl = P.slice(i, e), n = tpl.findIndex((p, k) => k && p[0] === 0), base = n < 0 ? tpl : tpl.slice(0, n), adds = [];
  let first = true;
  const make = (name, q) => {
    const rec = base.map((p) => [...p]), set = (c, v) => { const p = rec.find((x) => x[0] === c); if (p) p[1] = v; };
    if (!first) set(5, w.H());
    first = false;
    set(2, name === '*Active' ? name : w.enc(name));
    for (const [c, v] of [[10, q.box[0]], [20, q.box[1]], [11, q.box[2]], [21, q.box[3]], [12, q.cx], [22, q.cy], [40, q.h], [41, q.a]]) set(c, w.num(clean(v)));
    return rec;
  };
  const act = recs.get('*Active') || [];
  recs.delete('*Active');
  for (const q of act) adds.push(make('*Active', q));
  if (!act.length) first = false; // şablon kaydı kalır
  for (const [name, L] of recs) for (const q of L) adds.push(make(name, q));
  if (act.length) P.splice(i, base.length, ...adds.shift());
  w.addRecords('VPORT', adds);
  return adds.length + (act.length ? 1 : 0);
}

/** Dosyadaki bölmeler → doc.vtiles / doc.vtileSaved. Tek görünümlü dosyada bir şey yapmaz (çizim sığdırılarak açılır) */
export function readVports(db, doc) {
  const by = new Map(), pt = (p) => (p && fin(p.x) && fin(p.y) ? p : null);
  for (const v of db?.vports || []) {
    const name = String(v?.name ?? ''), a = pt(v?.lowerLeftCorner), b = pt(v?.upperRightCorner), c = pt(v?.center), h = v?.viewHeight, d = v?.viewDirectionFromTarget, T = v?.viewTarget;
    const k = name.toLowerCase() === '*active' ? '*Active' : name;
    if (!k || k === '__proto__' || !a || !b || !c || !(h > 0) || !(b.x - a.x > 0.01) || !(b.y - a.y > 0.01) || a.x < -1e-6 || a.y < -1e-6 || b.x > 1 + 1e-6 || b.y > 1 + 1e-6) continue;
    if (d && (Math.abs(d.x) > 1e-9 || Math.abs(d.y) > 1e-9) || v.viewTwistAngle) { by.set(k, null); continue; } // 3B ya da dönük görünüm: düzen alınmaz
    if (by.get(k) === null) continue;
    const q = { box: [a.x, a.y, b.x, b.y], cx: c.x + (T?.x || 0), cy: c.y + (T?.y || 0), s: 600 / h, vh: h, vw: h * (v.aspectRatio > 0 ? v.aspectRatio : 1) };
    if (by.has(k)) by.get(k).push(q); else by.set(k, [q]);
  }
  for (const [k, L] of by) {
    if (!L || L.length > 64) continue;
    if (k !== '*Active') (doc.vtileSaved ||= {})[k] = { list: L, act: 0, W: 0, H: 0 };
    else if (L.length > 1) doc.vtiles = { list: L, act: 0, W: 0, H: 0 };
  }
}
