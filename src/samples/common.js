// Örnek çizimlerin ortak yardımcıları (saf mantık, DOM yok). Örnekler VoltCAD'in kendi sembolleri ve hesaplarıyla
// üretilir; hazır dosya taşınmaz. Ayrıntı: docs/features/ornek-cizimler.md
import { CadDocument } from '../document.js';
import { ensureSymbolBlock } from '../symbols.js';
import { frameEntities, scaleText, TB_LAYER } from '../titleblock.js';
import { unitToMeter } from '../calc.js';

export const VP_LAYER = 'PAFTA-PENCERE';

/** Yeni belge: units = INSUNITS kodu, layers = [[ad, renk, {lineweight…}]] */
export function sampleDoc(name, units, layers) {
  const doc = new CadDocument();
  doc.name = name; doc.units = units; doc.header = { INSUNITS: units };
  for (const [n, c, p] of layers) doc.addLayer(n, c, p || {});
  return doc;
}

const base = (layer) => ({ layer, colorIndex: 256 });
export const line = (layer, x1, y1, x2, y2, x = {}) => ({ type: 'LINE', ...base(layer), startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 }, ...x });
export const poly = (layer, pts, closed = false, x = {}) => ({ type: 'LWPOLYLINE', ...base(layer), flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([px, py]) => ({ x: px, y: py, bulge: 0 })), ...x });
export const arc = (layer, cx, cy, r, a0, a1) => ({ type: 'ARC', ...base(layer), center: { x: cx, y: cy, z: 0 }, radius: r, startAngle: a0, endAngle: a1, extrusionDirection: { x: 0, y: 0, z: 1 } });
/** Yazı: ha 0 sol, 1 orta, 2 sağ */
export const text = (layer, s, x, y, h, ha = 0, x2 = {}) => ({ type: 'TEXT', ...base(layer), text: String(s), startPoint: { x, y }, endPoint: { x, y }, textHeight: h, rotation: 0, xScale: 1, halign: ha, valign: 0, ...x2 });
export const rect = (layer, x0, y0, x1, y1, x = {}) => poly(layer, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true, x);

/** Dolu tarama (halkalar: [[x,y]…]) */
export const fill = (layer, loops, x = {}) => ({
  type: 'HATCH', ...base(layer), patternName: 'SOLID', solidFill: 1, associativity: 0, hatchStyle: 0, patternType: 1, patternAngle: 0, patternScale: 1,
  numberOfBoundaryPaths: loops.length,
  boundaryPaths: loops.map((v) => ({ boundaryPathTypeFlag: 2, hasBulge: false, isClosed: true, numberOfVertices: v.length, vertices: v.map(([px, py]) => ({ x: px, y: py, bulge: 0 })) })),
  numberOfDefinitionLines: 0, definitionLines: [], extrusionDirection: { x: 0, y: 0, z: 1 }, ...x,
});

/** Sembol ekleme (blok tanımı gerekirse oluşturulur) */
export function symbol(doc, name, layer, x, y, size, rot = 0) {
  if (!ensureSymbolBlock(doc, name)) throw new Error(`Sembol yok: ${name}`);
  return { type: 'INSERT', ...base(layer), name, insertionPoint: { x, y, z: 0 }, xScale: size, yScale: size, zScale: size, rotation: rot, columnCount: 1, rowCount: 1 };
}

/**
 * Eksenlere paralel dikdörtgenlerin birleşiminin sınır halkaları (dış sınır ve delikler). Duvar parçaları tek parça görünsün diye:
 * bitişik dikdörtgenlerin ortak kenarları çizilmez.
 * @param {number[][]} rects [x0, y0, x1, y1]
 * @returns {number[][][]} kapalı halkalar
 */
export function rectUnion(rects) {
  const xs = [...new Set(rects.flatMap((r) => [r[0], r[2]]))].sort((a, b) => a - b);
  const ys = [...new Set(rects.flatMap((r) => [r[1], r[3]]))].sort((a, b) => a - b);
  const inside = (i, j) => {
    if (i < 0 || j < 0 || i >= xs.length - 1 || j >= ys.length - 1) return false;
    const x = (xs[i] + xs[i + 1]) / 2, y = (ys[j] + ys[j + 1]) / 2;
    return rects.some((r) => x > r[0] && x < r[2] && y > r[1] && y < r[3]);
  };
  // dolu taraf solda kalacak yönde birim kenarlar
  const next = new Map();
  const add = (a, b) => { const k = a.join(); if (!next.has(k)) next.set(k, []); next.get(k).push(b); };
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < ys.length - 1; j++) {
      if (!inside(i, j)) continue;
      if (!inside(i, j - 1)) add([i, j], [i + 1, j]);
      if (!inside(i + 1, j)) add([i + 1, j], [i + 1, j + 1]);
      if (!inside(i, j + 1)) add([i + 1, j + 1], [i, j + 1]);
      if (!inside(i - 1, j)) add([i, j + 1], [i, j]);
    }
  }
  const loops = [];
  for (const [k0, outs] of next) {
    while (outs.length) {
      const start = k0.split(',').map(Number), loop = [start];
      let prev = start, cur = outs.shift();
      while (cur.join() !== k0) {
        loop.push(cur);
        const o = next.get(cur.join());
        // köşede iki çıkış varsa (yalnız köşeden değen parçalar) sola dönülür: halkalar kendini kesmez
        const d = [cur[0] - prev[0], cur[1] - prev[1]];
        let bi = 0;
        if (o.length > 1) bi = o.findIndex((q) => d[0] * (q[1] - cur[1]) - d[1] * (q[0] - cur[0]) > 0);
        prev = cur; cur = o.splice(Math.max(0, bi), 1)[0];
      }
      const pts = loop.map(([i, j]) => [xs[i], ys[j]]);
      loops.push(pts.filter((p, i) => { // eşdoğrusal ara noktalar atılır
        const a = pts[(i + pts.length - 1) % pts.length], b = pts[(i + 1) % pts.length];
        return (p[0] - a[0]) * (b[1] - p[1]) !== (p[1] - a[1]) * (b[0] - p[0]);
      }));
    }
  }
  return loops;
}

/**
 * Pafta: çerçeve + antet + ölçekli pencereler.
 * @param {{name, W, H, paper, meta, title, no, date, windows: {at: number[], size: number[], center: number[], scale: number}[], extra?: object[]}} o
 *   at: pencerenin sol alt köşesi, size: genişlik × yükseklik (kâğıt mm); center: model noktası; scale: 1:N
 */
export function addSheet(doc, o) {
  const unitMm = unitToMeter(doc.units) * 1000;
  if (!doc.layers.has(VP_LAYER)) doc.addLayer(VP_LAYER, '#808080', { plot: false }); // pencere çerçevesi çıktıya girmez
  const viewports = o.windows.map((w) => ({
    type: 'VIEWPORT', ...base(VP_LAYER), viewportCenter: { x: w.at[0] + w.size[0] / 2, y: w.at[1] + w.size[1] / 2, z: 0 }, width: w.size[0], height: w.size[1],
    displayCenter: { x: w.center[0], y: w.center[1] }, viewHeight: (w.size[1] * w.scale) / unitMm, targetPoint: { x: 0, y: 0, z: 0 },
  }));
  const m = o.meta || {};
  const entities = frameEntities(doc, o.W, o.H, {
    PROJE: m.project || '', YER: m.location || '', YAPI_SAHIBI: m.owner || '', MUELLIF: m.author || '', PAFTA_ADI: o.title || o.name, PAFTA_NO: o.no,
    OLCEK: scaleText(viewports, unitMm), TARIH: o.date || '', KAGIT: o.paper || '', REV: '0',
  });
  doc.layouts.push({ name: o.name, tab: doc.layouts.length + 1, min: { x: 0, y: 0 }, max: { x: o.W, y: o.H }, entities: [...entities, ...(o.extra || [])], viewports });
}
export { TB_LAYER };

/** Nesneleri geri alma adımı bırakmadan ekler; kimlikler döner */
export const put = (doc, ents) => ents.map((e) => doc._insert(e).id);

/** Kapsayan kutu (çizim birimi) */
export const boundsOf = (doc) => doc.extents(false);

/** .vcad içeriği (main.js vcadData ile aynı alanlar; görünüm verilmez: açılışta tümü gösterilir) */
export function nativeOf(doc, panels) {
  doc.reindex();
  return doc.toNative({ panel: panels.list[panels.cur || 0], panels, ucs: null, app: 'VoltCAD', sample: true });
}
