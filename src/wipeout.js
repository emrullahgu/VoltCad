// WIPEOUT (maske) — DOM yok.
// Varlık alanları libredwg ile aynıdır (DWG/DXF'ten okunanlar ve VoltCAD'de çizilenler tek biçimde):
//   position (görüntünün sol alt köşesi), uPixel / vPixel (bir pikselin dünya vektörleri), imageSize (piksel),
//   clippingBoundaryType (1 = dikdörtgen [2 köşe], 2 = çokgen), clippingBoundaryPath (piksel koordinatı),
//   clipping (0/1), flags (DXF 70), _frame (VoltCAD: çerçeve çizilsin mi; tanımsız = açık).
// Kırpma sınırı piksel koordinatındadır: orijin görüntünün SOL ÜST pikselinin merkezi, y aşağı doğru.
// Dünya dönüşümü (ezdxf Image/Wipeout.boundary_path_wcs ile aynı):  W = position + u·(px + 0,5) + v·(H − py − 0,5)
// VoltCAD'de oluşturulan maskeler AutoCAD/ezdxf gibi 1×1 piksellik görüntüdür: u = (genişlik, 0), v = (0, yükseklik),
// sınır noktaları −0,5…+0,5 aralığına normalleştirilir ve çokgen ilk noktası tekrarlanarak kapatılır.

/** Maskenin dünya koordinatlı kapalı halkası [x0,y0,x1,y1,...] (kapanış noktası tekrarlanmaz) veya null */
export function wipeoutRing(e) {
  const o = e.position || e.insertionPoint, u = e.uPixel || e.uVector, v = e.vPixel || e.vVector;
  if (!o || !u || !v) return null;
  const W = e.imageSize?.x || 1, H = e.imageSize?.y || 1;
  let path = (e.clippingBoundaryPath || []).filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y)).map((p) => [p.x, p.y]);
  if (e.clipping === 0 || e.clipping === false || path.length < 2) path = [[-0.5, -0.5], [W - 0.5, H - 0.5]];
  if (path.length === 2 || e.clippingBoundaryType === 1) {
    const [a, b] = path;
    path = [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]];
  }
  const last = path[path.length - 1];
  if (path.length > 3 && last[0] === path[0][0] && last[1] === path[0][1]) path = path.slice(0, -1);
  if (path.length < 3) return null;
  const out = [];
  for (const [px, py] of path) {
    const a = px + 0.5, b = H - py - 0.5;
    out.push(o.x + u.x * a + v.x * b, o.y + u.y * a + v.y * b);
  }
  return out;
}

/**
 * Nokta listesinden (dünya, [[x,y],...]) WIPEOUT varlığı. Ardışık yinelenen noktalar atılır.
 * @returns {object|null} en az 3 farklı nokta ve sıfırdan büyük alan yoksa null
 */
export function makeWipeout(points, props = {}, { frame = true } = {}) {
  const pts = [];
  for (const p of points || []) {
    const q = pts[pts.length - 1];
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    if (!q || q[0] !== p[0] || q[1] !== p[1]) pts.push([p[0], p[1]]);
  }
  while (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
  if (pts.length < 3) return null;
  let area = 0;
  for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; area += a[0] * b[1] - b[0] * a[1]; }
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
  if (!(w > 0 && h > 0) || Math.abs(area / 2) <= 1e-12 * w * h) return null;
  const path = pts.map(([x, y]) => ({ x: (x - x0) / w - 0.5, y: 0.5 - (y - y0) / h }));
  path.push({ ...path[0] });
  return {
    type: 'WIPEOUT', ...props,
    version: 0, position: { x: x0, y: y0, z: 0 }, uPixel: { x: w, y: 0, z: 0 }, vPixel: { x: 0, y: h, z: 0 }, imageSize: { x: 1, y: 1 },
    flags: 7, clipping: 1, brightness: 50, contrast: 50, fade: 0, clipMode: 0,
    clippingBoundaryType: 2, countBoundaryPoints: path.length, clippingBoundaryPath: path,
    _frame: !!frame,
  };
}

// ---------------- DXF 2004 yazımı (eklenti kancaları: registerDxfWriter / registerDxfFinalizer) ----------------
const dxfState = new WeakMap(); // yazım bağlamı (w) → {count, frame}

/** WIPEOUT → DXF AcDbWipeout (ezdxf 1.x çıktısıyla aynı grup kodları) */
export function wipeoutDxfWriter(e, owner, w) {
  if (e.type !== 'WIPEOUT') return false;
  const o = e.position || e.insertionPoint, u = e.uPixel || e.uVector, v = e.vPixel || e.vVector;
  if (!o || !u || !v || !wipeoutRing(e)) return false;
  let path = (e.clippingBoundaryPath || []).map((p) => ({ x: p.x, y: p.y }));
  let type = e.clippingBoundaryType === 1 || path.length === 2 ? 1 : 2;
  if (e.clipping === 0 || e.clipping === false || path.length < 2) { const W = e.imageSize?.x || 1, H = e.imageSize?.y || 1; path = [{ x: -0.5, y: -0.5 }, { x: W - 0.5, y: H - 0.5 }]; type = 1; }
  if (type === 2) { const a = path[0], b = path[path.length - 1]; if (a.x !== b.x || a.y !== b.y) path.push({ ...a }); }
  const out = w.out;
  w.common('WIPEOUT', e, owner, 'AcDbWipeout');
  out.i(90, 0);
  out.pt(10, o); out.pt(11, u); out.pt(12, v);
  out.f(13, e.imageSize?.x || 1); out.f(23, e.imageSize?.y || 1);
  out.raw(340, '0'); out.i(70, 7); out.i(280, 1); out.i(281, 50); out.i(282, 50); out.i(283, 0); out.raw(360, '0');
  out.i(71, type); out.i(91, path.length);
  for (const p of path) { out.f(14, p.x); out.f(24, p.y); }
  const st = dxfState.get(w) || { count: 0, frame: false };
  st.count++; if (e._frame !== false) st.frame = true;
  dxfState.set(w, st);
  return true;
}

/** WIPEOUT yazıldıysa: CLASSES kayıtları ve ACAD_WIPEOUT_VARS sözlüğü (WIPEOUTVARIABLES: 70 = çerçeve 0/1) */
export function wipeoutDxfFinalizer(w) {
  const st = dxfState.get(w);
  if (!st?.count) return;
  const P = w.P;
  const cs = w.find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'CLASSES');
  if (cs >= 0 && w.find((p, i) => p[0] === 1 && p[1] === 'WIPEOUT' && P[i - 1]?.[1] === 'CLASS', cs) < 0) {
    const ce = w.find((p) => p[0] === 0 && p[1] === 'ENDSEC', cs);
    P.splice(ce, 0,
      [0, 'CLASS'], [1, 'WIPEOUT'], [2, 'AcDbWipeout'], [3, 'WipeOut'], [90, '127'], [91, String(st.count)], [280, '0'], [281, '1'],
      [0, 'CLASS'], [1, 'WIPEOUTVARIABLES'], [2, 'AcDbWipeoutVariables'], [3, 'WipeOut'], [90, '0'], [91, '0'], [280, '0'], [281, '0']);
  }
  const os = w.find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'OBJECTS');
  if (os < 0) return;
  const root = w.find((p) => p[0] === 0 && p[1] === 'DICTIONARY', os);
  if (root < 0 || P[root + 1][0] !== 5) return;
  const rootH = P[root + 1][1];
  let k = root + 1;
  while (P[k][0] !== 0) { if (P[k][0] === 3 && P[k][1] === 'ACAD_WIPEOUT_VARS') return; k++; }
  const h = w.H();
  P.splice(k, 0, [3, 'ACAD_WIPEOUT_VARS'], [350, h]);
  const oe = w.find((p) => p[0] === 0 && p[1] === 'ENDSEC', k);
  P.splice(oe, 0, [0, 'WIPEOUTVARIABLES'], [5, h], [102, '{ACAD_REACTORS'], [330, rootH], [102, '}'], [330, rootH], [100, 'AcDbWipeoutVariables'], [70, st.frame ? '1' : '0']);
}
