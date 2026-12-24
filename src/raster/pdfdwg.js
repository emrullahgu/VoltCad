// PDF altlığının DWG R2000 kaydı (r6): o biçimde PDFUNDERLAY yoktur, yerine görünen çerçevesi kapalı LWPOLYLINE olarak yazılır ve altlığın
// verisi (yol, sayfa, yer, kırpma, ayarlar) çerçevenin XDATA'sına konur. AutoCAD yalnız çerçeveyi gösterir; VoltCAD açarken altlığı geri kurar.
// Çerçeve başka programda taşınmış, döndürülmüş ya da ölçeklenmişse altlık çerçevenin yeni yerine oturur; köşe sayısı değişmişse çizgi olarak kalır.
// Saf modül. Kayıt: src/raster/register.js (yazma), src/dxfpass.js (okuma). Belge: docs/features/pdf-altlik.md
import { isPdfUnderlay, imgOrigin, imgU, imgV, clipOn, clipInverted, clipPixels, validImage } from './image.js';
import { APP, layOf } from './pdfunder.js';

const MARK = 'UNDERLAY1', CHUNK = 240;
const up = (s) => String(s ?? '').trim().toUpperCase();
/** Çerçeve köşeleri, sayfa puntosu (sol alttan) */
function localRing(e) {
  const { x: W, y: H } = e.imageSize, r = clipOn(e) && !clipInverted(e) ? clipPixels(e) : null;
  return r ? r.map(([x, y]) => [x + 0.5, H - y - 0.5]) : [[0, 0], [W, 0], [W, H], [0, H]];
}
const world = (o, u, v, [a, b]) => [o.x + u.x * a + v.x * b, o.y + u.y * a + v.y * b];

/** registerDxfWriter: yalnız DWG hattında (w.opts.dwg) */
export function underlayFrameWriter(e, owner, w) {
  if (!w.opts?.dwg || !isPdfUnderlay(e) || !e._idef || !validImage(e)) return false;
  const o = imgOrigin(e), u = imgU(e), v = imgV(e), ring = localRing(e), a = w.out.a, U = e._und || {};
  const data = { d: { key: e._idef.key || '', path: e._idef.path || '', page: String(e._idef.page || '1') }, s: [e.imageSize.x, e.imageSize.y], m: [o.x, o.y, u.x, u.y, v.x, v.y], r: ring,
    g: [e.flags ?? 3, e.clipping ? 1 : 0, e.clipMode ? 1 : 0, e.clippingBoundaryType || 1, e.contrast ?? 100, e.fade ?? 0], c: (e.clippingBoundaryPath || []).map((p) => [p.x, p.y]), u: { mono: U.mono ? 1 : 0, bg: U.bg ? 1 : 0, sz: U.sz ? 1 : 0, lay: layOf(e) } };
  w.common('LWPOLYLINE', e, owner, 'AcDbPolyline');
  a.push([90, String(ring.length)], [70, '1'], [43, w.num(0)]);
  if (o.z) a.push([38, w.num(o.z)]);
  for (const p of ring) { const q = world(o, u, v, p); a.push([10, w.num(q[0])], [20, w.num(q[1])]); }
  w.ensureApp(APP);
  const s = encodeURIComponent(JSON.stringify(data)).replace(/~/g, '%7E').replace(/%/g, '~'); // yalnız ASCII: kod sayfası ve kaçış farkından etkilenmez
  a.push([1001, APP], [1000, MARK]);
  for (let i = 0; i < s.length; i += CHUNK) a.push([1000, s.slice(i, i + CHUNK)]);
  return true;
}

/** XDATA → veri | null */
export function frameData(xd) {
  let on = false, mark = false, s = '';
  for (const [c, v] of xd || []) {
    if (c === 1001) { on = up(v) === APP; continue; }
    if (!on || c !== 1000) continue;
    if (!mark) { if (String(v) !== MARK) return null; mark = true; } else s += v;
  }
  if (!s) return null;
  try { const d = JSON.parse(decodeURIComponent(s.replace(/~/g, '%'))); return d && typeof d === 'object' ? d : null; } catch { return null; }
}
const nums = (a, n) => Array.isArray(a) && a.length === n && a.every(Number.isFinite), pts = (a) => Array.isArray(a) && a.length < 1e5 && a.every((p) => nums(p, 2));

/** Çerçeve LWPOLYLINE'ını altlığa çevirir (yerinde); uygun değilse false */
export function restoreFrame(e) {
  const d = e?.type === 'LWPOLYLINE' ? frameData(e._pass?.xd) : null, vs = e?.vertices;
  if (!d || typeof d.d?.path !== 'string' || !d.d.path || !nums(d.s, 2) || !(d.s[0] > 0 && d.s[1] > 0) || !nums(d.m, 6) || !nums(d.g, 6) || !pts(d.r) || !pts(d.c)) return false;
  if (d.r.length < 3 || vs?.length !== d.r.length || !vs.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) return false;
  let [x, y, ux, uy, vx, vy] = d.m;
  const big = Math.max(1, ...vs.map((p) => Math.abs(p.x) + Math.abs(p.y))), fits = (M) => d.r.every((p, i) => { const q = world({ x: M[0], y: M[1] }, { x: M[2], y: M[3] }, { x: M[4], y: M[5] }, p); return Math.hypot(q[0] - vs[i].x, q[1] - vs[i].y) <= 1e-9 * big; });
  if (e.extrusionDirection?.z < 0) return false;
  if (!fits(d.m)) { // çerçeve taşınmış / döndürülmüş / ölçeklenmiş: üç köşeden yeniden kurulur, öbür köşeler de uymalı
    let k = -1, best = 0;
    const [p, q] = d.r;
    for (let i = 2; i < d.r.length; i++) { const D = Math.abs((q[0] - p[0]) * (d.r[i][1] - p[1]) - (q[1] - p[1]) * (d.r[i][0] - p[0])); if (D > best) { best = D; k = i; } }
    if (k < 0) return false;
    const a1 = q[0] - p[0], b1 = q[1] - p[1], a2 = d.r[k][0] - p[0], b2 = d.r[k][1] - p[1], D = a1 * b2 - a2 * b1;
    const s = (f) => { const h1 = vs[1][f] - vs[0][f], h2 = vs[k][f] - vs[0][f]; return [(h1 * b2 - h2 * b1) / D, (a1 * h2 - a2 * h1) / D]; };
    [ux, vx] = s('x'); [uy, vy] = s('y'); x = vs[0].x - ux * p[0] - vx * p[1]; y = vs[0].y - uy * p[0] - vy * p[1];
    const M = [x, y, ux, uy, vx, vy], tol = 1e-6 * Math.max(Math.hypot(ux, uy) * d.s[0], Math.hypot(vx, vy) * d.s[1]);
    if (!M.every(Number.isFinite) || !(Math.abs(ux * vy - uy * vx) > 0)) return false;
    if (Math.abs(ux * vx + uy * vy) > 1e-6 * Math.hypot(ux, uy) * Math.hypot(vx, vy)) return false; // eğilmiş: altlık olarak gösterilemez
    if (!d.r.every((r, i) => { const w = world({ x, y }, { x: ux, y: uy }, { x: vx, y: vy }, r); return Math.hypot(w[0] - vs[i].x, w[1] - vs[i].y) <= tol; })) return false;
  }
  const z = Number(e.elevation) || 0, lay = Array.isArray(d.u?.lay) ? d.u.lay.map(String).filter((n) => /^[-+]./.test(n)) : [], [flags, clipping, clipMode, type, contrast, fade] = d.g;
  for (const k of ['vertices', 'flag', 'constantWidth', 'elevation', 'thickness', 'numberOfVertices', 'extrusionDirection']) delete e[k];
  Object.assign(e, { type: 'PDFUNDERLAY', position: { x, y, z }, uPixel: { x: ux, y: uy, z: 0 }, vPixel: { x: vx, y: vy, z: 0 }, imageSize: { x: d.s[0], y: d.s[1] },
    flags, clipping, clipMode, contrast, fade, clippingBoundaryType: type, countBoundaryPoints: d.c.length, clippingBoundaryPath: d.c.map(([a, b]) => ({ x: a, y: b })),
    _idef: { key: String(d.d.key || ''), path: d.d.path, page: String(d.d.page || '1') }, _und: { mono: d.u?.mono ? 1 : 0, bg: d.u?.bg ? 1 : 0, lay, sz: d.u?.sz ? 1 : 0 } });
  let on = false;
  const xd = e._pass.xd.filter((p) => { if (p[0] === 1001) on = up(p[1]) === APP; return !on; });
  if (xd.length) e._pass.xd = xd; else delete e._pass.xd;
  return true;
}
/** Açılışta dokunulan nesneler (src/dxfpass.js). Dönüş: geri kurulan sayısı */
export function restorePdfFrames(ents) { let n = 0; for (const e of ents) if (restoreFrame(e)) n++; return n; }
