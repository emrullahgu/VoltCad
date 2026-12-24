// Adlandırılmış görünümler (VIEW) — saf mantık, DOM yok. Belge: docs/features/komut-denetimi.md
// doc.views: Map(AD → {name, paper, cx, cy, w, h, dir:[x,y,z], target:[x,y,z], lens, twist}). cx/cy kaydın kendi (DCS) merkezidir.
const up = (s) => String(s ?? '').trim().toLocaleUpperCase('en-US');
const fin = (v, d = 0) => (Number.isFinite(+v) ? +v : d);
export const viewKey = up;

export const viewsOf = (doc) => (doc.views instanceof Map ? doc.views : (doc.views = new Map()));

/** Ad geçerli mi (AutoCAD simge adı kuralı): boş değil, 255 karakterden kısa, yasak işaret yok */
export const validViewName = (s) => { const n = String(s ?? '').trim(); return !!n && n.length <= 255 && !/[<>/\\":;?*|=`,]/.test(n) ? n : null; };

export function sanitizeView(v) {
  const name = validViewName(v?.name), w = fin(v?.w), h = fin(v?.h);
  if (!name || !(w > 0) || !(h > 0)) return null;
  const v3 = (a, d) => (Array.isArray(a) && a.length === 3 && a.every((x) => Number.isFinite(+x)) ? a.map(Number) : d);
  return { name, paper: !!v.paper, cx: fin(v.cx), cy: fin(v.cy), w, h, dir: v3(v.dir, [0, 0, 1]), target: v3(v.target, [0, 0, 0]), lens: fin(v.lens, 50), twist: fin(v.twist) };
}

/** Plan görünümü mü (üstten bakış, dönüksüz)? Yalnız bunlar 2B tuvalde geri çağrılabilir */
export const isPlanView = (v) => Math.hypot(v.dir[0], v.dir[1]) < 1e-9 * Math.max(1, Math.abs(v.dir[2])) && v.dir[2] > 0 && Math.abs(Math.sin(v.twist / 2)) < 1e-9;

/** Görünümün dünya kutusu [x0, y0, x1, y1] (plan görünümü) */
export function viewBox(v) {
  const x = v.target[0] + v.cx, y = v.target[1] + v.cy;
  return [x - v.w / 2, y - v.h / 2, x + v.w / 2, y + v.h / 2];
}

/** DXF VIEW kaydının gövde çiftleri → görünüm (okunamıyorsa null) */
export function viewFromPairs(pairs, decode = (s) => s) {
  const g = new Map();
  for (const [c, x] of pairs) if (!g.has(c)) g.set(c, x);
  const n = (c, d = 0) => fin(String(g.get(c) ?? '').trim() || d, d);
  return sanitizeView({
    name: decode(g.get(2)), paper: !!(n(70) & 1), h: n(40), w: n(41), cx: n(10), cy: n(20),
    dir: [n(11), n(21), n(31, 1)], target: [n(12), n(22), n(32)], lens: n(42, 50), twist: (n(50) * Math.PI) / 180,
  });
}

/** Görünüm → DXF kaydı (tablo sahibi ve tutamaç yazıcıdan). text: ad kodlayıcı */
export function viewRecord(v, handle, owner, num = String, text = (s) => s) {
  return [[0, 'VIEW'], [5, handle], [330, owner], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbViewTableRecord'], [2, text(v.name)], [70, v.paper ? '1' : '0'],
    [40, num(v.h)], [10, num(v.cx)], [20, num(v.cy)], [41, num(v.w)], ...v.dir.map((x, i) => [11 + 10 * i, num(x)]), ...v.target.map((x, i) => [12 + 10 * i, num(x)]),
    [42, num(v.lens)], [43, '0.0'], [44, '0.0'], [50, num((v.twist * 180) / Math.PI)], [71, '0'], [281, '0'], [72, '0']];
}
