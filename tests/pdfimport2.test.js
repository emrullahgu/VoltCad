import { test } from 'node:test';
import assert from 'node:assert';
import { importPdf } from '../src/pdfimport.js';
import {
  importPdf2, openPdf, closePdf, inspectPdf, parsePageRange, dashToPattern, lwIndexFromMm, colorProps, fitCircle, fitEllipse, fitArcRun,
  joinPieces, simplifyCollinear, segmentSubpath, bulgeArc, filterToOptions, optionsToFilter, DEFAULT_FILTER, sanitizeLayerName, applyPdfImport,
} from '../src/pdfimport2.js';
import { CadDocument } from '../src/document.js';
import { LW_TABLE } from '../src/geometry.js';
import { plotPdf } from '../src/pdf.js';

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
pdfjs.GlobalWorkerOptions.workerSrc = new URL('../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url).href;

const PT = 25.4 / 72; // mm / punto
const KAPPA = 0.5522847498;

/**
 * Test için en küçük PDF yazıcı: sıkıştırmasız içerik, Helvetica (/F1), isteğe bağlı OCG'ler (/OCProperties) ve
 * sayfa /Properties eşlemesi (/oc1, /oc2 … → OCG sırası). pages: [{content, w, h, rotate}], ocgs: [{name, off}]
 */
function makePdf({ pages, ocgs = [] }) {
  const objs = [];
  const nPages = pages.length, firstOcg = 4, firstPage = firstOcg + ocgs.length;
  const ocgRefs = ocgs.map((_, i) => `${firstOcg + i} 0 R`).join(' ');
  const off = ocgs.map((g, i) => (g.off ? `${firstOcg + i} 0 R` : '')).filter(Boolean).join(' ');
  objs[1] = `<< /Type /Catalog /Pages 2 0 R${ocgs.length ? ` /OCProperties << /OCGs [${ocgRefs}] /D << /Order [${ocgRefs}] /ON [] /OFF [${off}] >> >>` : ''} >>`;
  objs[2] = `<< /Type /Pages /Kids [${pages.map((_, i) => `${firstPage + i * 2} 0 R`).join(' ')}] /Count ${nPages} >>`;
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  ocgs.forEach((g, i) => { objs[firstOcg + i] = `<< /Type /OCG /Name (${g.name}) >>`; });
  const props = ocgs.map((_, i) => `/oc${i + 1} ${firstOcg + i} 0 R`).join(' ');
  pages.forEach((p, i) => {
    const pn = firstPage + i * 2;
    let annots = '';
    for (const an of p.annots || []) { // kare açıklama + görünüm akışı (Form XObject)
      const ai = objs.length < firstPage + nPages * 2 ? firstPage + nPages * 2 : objs.length;
      objs[ai] = `<< /Type /Annot /Subtype /Square /Rect [${an.rect.join(' ')}] /AP << /N ${ai + 1} 0 R >> >>`;
      objs[ai + 1] = `<< /Type /XObject /Subtype /Form /BBox [${an.bbox.join(' ')}] /Length ${an.ap.length} >>
stream
${an.ap}
endstream`;
      annots += `${ai} 0 R `;
    }
    objs[pn] = `<< /Type /Page /Parent 2 0 R${annots ? ` /Annots [${annots}]` : ''} /MediaBox [0 0 ${p.w || 595} ${p.h || 842}]${p.rotate ? ` /Rotate ${p.rotate}` : ''} /Resources << /Font << /F1 3 0 R >>${props ? ` /Properties << ${props} >>` : ''} >> /Contents ${pn + 1} 0 R >>`;
    objs[pn + 1] = `<< /Length ${Buffer.byteLength(p.content, 'latin1')} >>\nstream\n${p.content}\nendstream`;
  });
  let out = '%PDF-1.5\n%\xe2\xe3\xcf\xd3\n';
  const offs = [];
  for (let i = 1; i < objs.length; i++) { offs[i] = Buffer.byteLength(out, 'latin1'); out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + offs.slice(1).map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const b = Buffer.from(out, 'latin1');
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}
const f3 = (v) => (+v.toFixed(4)).toString();
/** (cx, cy, r) tam daire: 4 kübik Bezier (kappa) */
function circlePath(cx, cy, r) {
  const k = r * KAPPA;
  return [`${f3(cx + r)} ${f3(cy)} m`,
    `${f3(cx + r)} ${f3(cy + k)} ${f3(cx + k)} ${f3(cy + r)} ${f3(cx)} ${f3(cy + r)} c`,
    `${f3(cx - k)} ${f3(cy + r)} ${f3(cx - r)} ${f3(cy + k)} ${f3(cx - r)} ${f3(cy)} c`,
    `${f3(cx - r)} ${f3(cy - k)} ${f3(cx - k)} ${f3(cy - r)} ${f3(cx)} ${f3(cy - r)} c`,
    `${f3(cx + k)} ${f3(cy - r)} ${f3(cx + r)} ${f3(cy - k)} ${f3(cx + r)} ${f3(cy)} c`].join(' ');
}
const byType = (ents, t) => ents.filter((e) => e.type === t);
const nearAng = (a, b, eps) => near(Math.atan2(Math.sin(a - b), Math.cos(a - b)), 0, eps, `açı ${a} ~ ${b}`);
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} ${a} ≠ ${b} (±${eps})`);

// ---------------------------------------------------------------- saf işlevler
test('PDFIMPORT2: sayfa aralığı, süzgeç bitleri, katman adı, renk, kalınlık, desen', () => {
  assert.deepStrictEqual(parsePageRange('1-3, 5', 10), [1, 2, 3, 5]);
  assert.deepStrictEqual(parsePageRange('8-', 10), [8, 9, 10]);
  assert.deepStrictEqual(parsePageRange('*', 3), [1, 2, 3]);
  assert.deepStrictEqual(parsePageRange('tümü', 2), [1, 2]);
  assert.deepStrictEqual(parsePageRange('4-2', 5), [2, 3, 4]);
  assert.deepStrictEqual(parsePageRange('99', 3), [1]);
  assert.deepStrictEqual(parsePageRange(7, 3), [3]);
  assert.deepStrictEqual(parsePageRange([3, 1, 3, 9], 4), [1, 3]);
  // PDFIMPORTFILTER: AutoCAD ile aynı dışlama anlamı (ilk değer 8 = raster hariç her şey; 0 = her şey)
  assert.equal(DEFAULT_FILTER, 8);
  for (const f of [0, 8]) {
    const o = filterToOptions(f);
    assert.ok(o.vectors && o.text && o.solidFills && o.fills && o.lineweights && o.join && o.arcs && o.linetypes && o.tessArcs, `f=${f}`);
  }
  assert.equal(optionsToFilter(filterToOptions(DEFAULT_FILTER)), DEFAULT_FILTER);
  const o1 = filterToOptions(1); assert.ok(!o1.vectors && o1.text && o1.solidFills); // 1: geometri hariç
  const o2 = filterToOptions(2); assert.ok(o2.vectors && !o2.text); // 2: yazı hariç
  const o4 = filterToOptions(4); assert.ok(o4.vectors && o4.text && !o4.solidFills); // 4: düz dolgu hariç
  const o9 = filterToOptions(8 | 64 | 512); assert.ok(o9.solidFills && !o9.fills && o9.arcs && !o9.tessArcs);
  assert.equal(optionsToFilter({ text: false, solidFills: false }), 8 | 2 | 4);
  assert.equal(optionsToFilter({ lineweights: false, join: false, fills: false, arcs: false, linetypes: false, tessArcs: false }), 8 | 16 | 32 | 64 | 128 | 256 | 512);
  assert.equal(sanitizeLayerName('E-Pano: "Aydınlatma"/Priz'), 'E-Pano_ _Aydınlatma__Priz');
  assert.equal(sanitizeLayerName('   '), 'PDF-KATMAN');
  assert.deepStrictEqual(colorProps(0), { colorIndex: 256 });
  assert.deepStrictEqual(colorProps(0xff0000), { colorIndex: 1 });
  assert.deepStrictEqual(colorProps(0xffffff), { colorIndex: 7 });
  assert.deepStrictEqual(colorProps(0x123456), { colorIndex: 257, color: 0x123456 });
  assert.equal(LW_TABLE[lwIndexFromMm(0.25)], 25);
  assert.equal(LW_TABLE[lwIndexFromMm(0.27)], 25);
  assert.equal(LW_TABLE[lwIndexFromMm(1.0)], 100);
  assert.equal(lwIndexFromMm(0), null);
  assert.deepStrictEqual(dashToPattern([6, 3], 2), [12, -6]);
  assert.deepStrictEqual(dashToPattern([4], 1), [4, -4]); // tek öğe tekrarlanır
  assert.equal(dashToPattern([], 1), null);
  assert.equal(dashToPattern([0, 0], 1), null);
  assert.deepStrictEqual(dashToPattern([0, 2], 1), [0, -2]); // nokta
});

test('PDFIMPORT2: daire / elips uydurma ve Bezier yay tanıma', () => {
  const pts = [];
  for (let i = 0; i <= 20; i++) { const a = 0.3 + i * 0.05; pts.push([5 + 3 * Math.cos(a), -2 + 3 * Math.sin(a)]); }
  const c = fitCircle(pts);
  near(c.cx, 5, 1e-9); near(c.cy, -2, 1e-9); near(c.r, 3, 1e-9);
  const ep = [];
  for (let i = 0; i < 40; i++) { const t = i / 40 * Math.PI * 2, u = 10 * Math.cos(t), v = 4 * Math.sin(t), r = 0.5; ep.push([1 + u * Math.cos(r) - v * Math.sin(r), 2 + u * Math.sin(r) + v * Math.cos(r)]); }
  const e = fitEllipse(ep);
  near(e.cx, 1, 1e-7); near(e.cy, 2, 1e-7); near(e.a, 10, 1e-7); near(e.b, 4, 1e-7); near(Math.cos(2 * (e.rot - 0.5)), 1, 1e-9);
  // çeyrek yay tek Bezier: r = 100, kappa yaklaşıklığı (hata ≈ %0,027)
  const R = 100, K = R * KAPPA;
  const arc = fitArcRun([{ t: 'C', p0: [R, 0], c1: [R, K], c2: [K, R], p3: [0, R] }], 0.15);
  near(arc.cx, 0, 0.05); near(arc.cy, 0, 0.05); near(arc.r, 100, 0.05); near(arc.sweep, Math.PI / 2, 1e-3);
  // S eğrisi yay değildir
  assert.equal(fitArcRun([{ t: 'C', p0: [0, 0], c1: [50, 100], c2: [50, -100], p3: [100, 0] }], 0.15), null);
  // bulge → yay
  const a = bulgeArc({ x: 1, y: 0 }, { x: 0, y: 1 }, Math.tan(Math.PI / 8));
  near(a.cx, 0, 1e-12); near(a.cy, 0, 1e-12); near(a.r, 1, 1e-12); near(a.a0, 0, 1e-12); near(a.a1, Math.PI / 2, 1e-12);
  const b = bulgeArc({ x: 0, y: 1 }, { x: 1, y: 0 }, -Math.tan(Math.PI / 8)); // CW: aynı yay
  near(b.a0, 0, 1e-12); near(b.a1, Math.PI / 2, 1e-12);
  // tesselasyonlu daire (36 kenar, r = 10: kiriş sehimi 0,038 ≤ 0,1) → circle; düzgün olmayan çokgen → path
  const segs = [];
  for (let i = 0; i < 36; i++) { const a0 = i * 10 * Math.PI / 180, a1 = (i + 1) * 10 * Math.PI / 180; segs.push({ t: 'L', p0: [10 * Math.cos(a0), 10 * Math.sin(a0)], p3: [10 * Math.cos(a1), 10 * Math.sin(a1)] }); }
  assert.equal(segmentSubpath({ segs, closed: true }).kind, 'circle');
  assert.equal(segmentSubpath({ segs, closed: true }, { tessArcs: false }).kind, 'path');
  assert.equal(segmentSubpath({ segs: segs.slice(0, 6), closed: false }).kind, 'path');
  const hex = segs.filter((_, i) => i % 6 === 0).map((s, i, arr) => ({ t: 'L', p0: s.p0, p3: arr[(i + 1) % arr.length].p0 }));
  const hp = segmentSubpath({ segs: hex, closed: true });
  assert.equal(hp.kind, 'path'); assert.equal(hp.verts.length, 6);
});

test('PDFIMPORT2: uç uca birleştirme (yalnız iki uçlu düğümler), doğrusal köşe sadeleştirme', () => {
  const L = (a, b) => ({ key: 'k', piece: { kind: 'path', closed: false, verts: [{ x: a[0], y: a[1], b: 0 }, { x: b[0], y: b[1], b: 0 }] } });
  // zincir: ters yönlü parça dahil
  let out = joinPieces([L([0, 0], [10, 0]), L([10, 10], [10, 0]), L([10, 10], [0, 10])], 1e-3);
  assert.equal(out.length, 1);
  assert.deepStrictEqual(out[0].piece.verts.map((v) => [v.x, v.y]), [[0, 0], [10, 0], [10, 10], [0, 10]]);
  // kapalı döngü
  out = joinPieces([L([0, 0], [10, 0]), L([10, 0], [10, 10]), L([10, 10], [0, 0])], 1e-3);
  assert.equal(out.length, 1); assert.equal(out[0].piece.closed, true); assert.equal(out[0].piece.verts.length, 3);
  // T kavşağı birleşmez
  out = joinPieces([L([0, 0], [5, 0]), L([5, 0], [10, 0]), L([5, 0], [5, 5])], 1e-3);
  assert.equal(out.length, 3);
  // farklı anahtar birleşmez
  out = joinPieces([L([0, 0], [5, 0]), { ...L([5, 0], [10, 0]), key: 'z' }], 1e-3);
  assert.equal(out.length, 2);
  // yay (bulge) yönü ters çevrilince işaret değişir
  const arcP = { key: 'k', piece: { kind: 'path', closed: false, verts: [{ x: 0, y: 1, b: -0.4142 }, { x: 1, y: 0, b: 0 }] } };
  out = joinPieces([L([-5, 1], [0, 1]), L([1, 0], [1, -5]), arcP], 1e-3);
  assert.equal(out.length, 1);
  const v = out[0].piece.verts;
  const bs = v.map((q) => q.b);
  assert.equal(v.length, 4);
  assert.ok(bs.some((b) => Math.abs(Math.abs(b) - 0.4142) < 1e-9));
  // sadeleştirme
  const s = simplifyCollinear({ kind: 'path', closed: false, verts: [{ x: 0, y: 0, b: 0 }, { x: 5, y: 0, b: 0 }, { x: 10, y: 0, b: 0 }, { x: 10, y: 5, b: 0 }] }, 1e-6);
  assert.deepStrictEqual(s.verts.map((q) => [q.x, q.y]), [[0, 0], [10, 0], [10, 5]]);
});

// ---------------------------------------------------------------- PDF'ten içe aktarma
const shapes = [
  '1 0 0 RG 2.834646 w', circlePath(200, 400, 50), 'S', // kırmızı, 1 mm daire
  '0 0 0 RG 0.7087 w 440 400 m 440 422.0914 422.0914 440 400 440 c S', // çeyrek yay (0,25 mm)
  `q 2 0 0 1 0 0 cm 0.3543 w ${circlePath(100, 600, 30)} S Q`, // CTM ile elips (60 × 30)
  // köşeleri yuvarlatılmış dikdörtgen (r = 10)
  '110 100 m 190 100 l 195.5228 100 200 104.4772 200 110 c 200 150 l 200 155.5228 195.5228 160 190 160 c 110 160 l',
  '104.4772 160 100 155.5228 100 150 c 100 110 l 100 104.4772 104.4772 100 110 100 c h S',
  '300 100 m 350 200 350 0 400 100 c S', // S eğrisi → polyline
  // ayrı çizilmiş, uç uca değen doğrular → tek polyline
  '50 50 m 100 50 l S 100 80 m 100 50 l S 100 80 m 50 80 l S',
  // T kavşağı → 3 LINE
  '300 50 m 350 50 l S 350 50 m 400 50 l S 350 50 m 350 90 l S',
  // kesik çizgi
  '[6 3] 0 d 50 700 m 250 700 l S [] 0 d',
  // mavi dolu dikdörtgen + dolu daire
  '0 0 1 rg 450 600 50 30 re f', `0 1 0 rg ${circlePath(500, 500, 20)} f`,
  // sayfa arka planı (beyaz, tüm sayfa) atlanır
  '1 1 1 rg 0 0 595 842 re f',
  // yazılar: düz, 90° döndürülmüş, kırmızı
  '0 g BT /F1 12 Tf 60 760 Td (PANO A1) Tj ET',
  'BT /F1 10 Tf 0 1 -1 0 300 300 Tm (DIK YAZI) Tj ET',
  '1 0 0 rg BT /F1 8 Tf 60 740 Td (KIRMIZI) Tj ET 0 g',
  '3 Tr BT /F1 8 Tf 60 720 Td (GORUNMEZ) Tj ET 0 Tr',
].join('\n');

test('PDFIMPORT2: yay/daire/elips, kalınlık, renk, çizgi tipi, birleştirme, dolgu, yazı', async () => {
  const data = makePdf({ pages: [{ content: shapes }] });
  const r = await importPdf2(data, { units: 4, scale: 1 }, pdfjs);
  const E = r.entities;
  const k = PT; // mm / pt (ölçek 1, birim mm)
  // daire
  const circles = byType(E, 'CIRCLE');
  const c = circles.find((q) => Math.abs(q.radius - 50 * k) < 0.01);
  assert.ok(c, 'daire: ' + JSON.stringify(circles.map((q) => q.radius)));
  near(c.center.x, 200 * k, 0.01); near(c.center.y, 400 * k, 0.01);
  assert.equal(c.colorIndex, 1);
  assert.equal(LW_TABLE[c.lineweight], 100);
  // çeyrek yay
  const arc = byType(E, 'ARC').find((a) => Math.abs(a.radius - 40 * k) < 0.01);
  assert.ok(arc, 'yay');
  near(arc.center.x, 400 * k, 0.01); near(arc.center.y, 400 * k, 0.01);
  nearAng(arc.startAngle, 0, 1e-3); nearAng(arc.endAngle, Math.PI / 2, 1e-3);
  assert.equal(LW_TABLE[arc.lineweight], 25);
  // elips
  const el = byType(E, 'ELLIPSE')[0];
  assert.ok(el, 'elips');
  near(el.center.x, 200 * k, 0.01); near(el.center.y, 600 * k, 0.01);
  near(Math.hypot(el.majorAxisEndPoint.x, el.majorAxisEndPoint.y), 60 * k, 0.01);
  near(Math.abs(el.majorAxisEndPoint.y), 0, 1e-3);
  near(el.axisRatio, 0.5, 1e-3); near(el.startAngle, 0, 1e-9); near(el.endAngle, Math.PI * 2, 1e-9);
  // yuvarlatılmış dikdörtgen: 8 köşe, 4 bulge ≈ tan(22,5°)
  const rr = byType(E, 'LWPOLYLINE').find((p) => p.flag === 1 && p.vertices.length === 8);
  assert.ok(rr, 'yuvarlak köşeli dikdörtgen: ' + JSON.stringify(byType(E, 'LWPOLYLINE').map((p) => [p.flag, p.vertices.length])));
  const bul = rr.vertices.map((v) => v.bulge).filter((b) => b);
  assert.equal(bul.length, 4);
  for (const b of bul) near(b, Math.tan(Math.PI / 8), 1e-3);
  // S eğrisi: açık, çok noktalı polyline, bulge yok
  const sc = byType(E, 'LWPOLYLINE').find((p) => p.flag === 0 && p.vertices.length > 4 && p.vertices.every((v) => !v.bulge));
  assert.ok(sc, 'S eğrisi polyline');
  // birleştirilmiş üç doğru
  const key = (p) => p.vertices.map((v) => `${Math.round(v.x / k)},${Math.round(v.y / k)}`).join(' ');
  const j = byType(E, 'LWPOLYLINE').find((p) => p.flag === 0 && ['50,50 100,50 100,80 50,80', '50,80 100,80 100,50 50,50'].includes(key(p)));
  assert.ok(j, 'birleştirme');
  // T kavşağı: 3 ayrı LINE (350,50 düğümü)
  const tl = byType(E, 'LINE').filter((l) => [l.startPoint, l.endPoint].some((p) => Math.abs(p.x - 350 * k) < 0.01 && Math.abs(p.y - 50 * k) < 0.01));
  assert.equal(tl.length, 3);
  // kesik çizgi → çizgi tipi
  const dl = byType(E, 'LINE').find((l) => l.lineType);
  assert.ok(dl, 'kesik çizgi');
  const lt = r.linetypes.find((q) => q.name === dl.lineType);
  near(lt.pattern[0], 6 * k, 1e-4); near(lt.pattern[1], -3 * k, 1e-4);
  // dolgular: mavi dikdörtgen, yeşil daire (bulge'lı sınır), beyaz sayfa arka planı yok
  const H = byType(E, 'HATCH');
  assert.equal(H.length, 2, JSON.stringify(H.map((q) => q.colorIndex)));
  const blue = H.find((q) => q.colorIndex === 5);
  assert.ok(blue && blue.solidFill === 1 && blue.patternName === 'SOLID' && blue.layer === 'PDF-DOLGU');
  const green = H.find((q) => q.colorIndex === 3);
  assert.equal(green.boundaryPaths[0].vertices.length, 2);
  assert.ok(green.boundaryPaths[0].vertices.every((v) => Math.abs(v.bulge - 1) < 1e-6));
  assert.equal(r.stats.skipped, 1);
  // yazılar
  const T = byType(E, 'TEXT');
  const pano = T.find((t) => t.text === 'PANO A1');
  assert.ok(pano); near(pano.textHeight, 12 * k * 0.716, 1e-3); near(pano.rotation, 0, 1e-9); assert.equal(pano.layer, 'PDF-YAZI');
  near(pano.startPoint.x, 60 * k, 0.01); near(pano.startPoint.y, 760 * k, 0.01);
  const dik = T.find((t) => t.text === 'DIK YAZI');
  near(dik.rotation, Math.PI / 2, 1e-6);
  assert.equal(T.find((t) => t.text === 'KIRMIZI').colorIndex, 1);
  assert.equal(pano.colorIndex, 256);
  assert.ok(!T.some((t) => t.text === 'GORUNMEZ'), 'görünmez (Tr 3) yazı alınmaz');
  // katmanlar (OCG yok → nesne türü katmanları)
  assert.deepStrictEqual(r.layers.map((l) => l.name).sort(), ['PDF', 'PDF-DOLGU', 'PDF-YAZI']);
});

test('PDFIMPORT2: seçenekler kapalıyken eski davranış (yay yok, birleştirme yok, kalınlık yok, dolgu → kapalı çizgi)', async () => {
  const data = makePdf({ pages: [{ content: shapes }] });
  const r = await importPdf2(data, { units: 4, arcs: false, join: false, lineweights: false, linetypes: false, fills: false, text: false }, pdfjs);
  const E = r.entities;
  assert.equal(byType(E, 'CIRCLE').length + byType(E, 'ARC').length + byType(E, 'ELLIPSE').length + byType(E, 'HATCH').length + byType(E, 'TEXT').length, 0);
  assert.ok(E.every((e) => e.lineweight == null && !e.lineType));
  assert.ok(byType(E, 'LINE').length >= 6);
  assert.ok(E.every((e) => !(e.vertices || []).some((v) => v.bulge)));
});

test('PDFIMPORT2: OCG katmanları (gizli grup → kapalı katman), yazı katmanı, grup atlama, renge göre / tek katman', async () => {
  const content = [
    '/OC /oc1 BDC 0 0 1 RG 100 100 m 200 100 l S BT /F1 10 Tf 100 120 Td (KABLO) Tj ET EMC',
    '/OC /oc2 BDC 1 0 0 RG 100 200 m 200 200 l S 0 1 0 rg 300 300 40 40 re f EMC',
    '0 0 0 RG 100 300 m 200 300 l S',
    'q /OC /oc1 BDC 0.5 w 400 400 m 450 450 l S EMC Q',
  ].join('\n');
  const data = makePdf({ pages: [{ content }], ocgs: [{ name: 'E-KABLO' }, { name: 'MIMARI:DUVAR', off: true }] });
  const pdf = await openPdf(data, pdfjs);
  const info = await inspectPdf(pdf);
  await closePdf(pdf);
  assert.equal(info.pages, 1);
  near(info.width, 595 * PT, 1e-6);
  assert.deepStrictEqual(info.ocgs.map((g) => [g.name, g.visible]), [['E-KABLO', true], ['MIMARI:DUVAR', false]]);

  // AutoCAD gibi OCG katmanları "PDF_" önekiyle gelir
  const r = await importPdf2(data, { units: 4 }, pdfjs);
  const L = Object.fromEntries(r.layers.map((l) => [l.name, l]));
  assert.ok(L['PDF_E-KABLO'] && !L['PDF_E-KABLO'].off);
  assert.ok(L['PDF_MIMARI_DUVAR'] && L['PDF_MIMARI_DUVAR'].off, 'gizli OCG katmanı kapalı');
  const lines = byType(r.entities, 'LINE');
  const at = (y) => lines.find((l) => Math.abs(l.startPoint.y - y * PT) < 0.01);
  assert.equal(at(100).layer, 'PDF_E-KABLO'); assert.equal(at(100).colorIndex, 5);
  assert.equal(at(200).layer, 'PDF_MIMARI_DUVAR');
  assert.equal(at(300).layer, 'PDF');
  assert.equal(lines.find((l) => Math.abs(l.startPoint.y - 400 * PT) < 0.01).layer, 'PDF_E-KABLO');
  assert.equal(byType(r.entities, 'HATCH')[0].layer, 'PDF_MIMARI_DUVAR');
  assert.equal(byType(r.entities, 'TEXT').find((t) => t.text === 'KABLO').layer, 'PDF_E-KABLO');
  // önek değiştirilebilir / kaldırılabilir
  const r0 = await importPdf2(data, { units: 4, ocgPrefix: '' }, pdfjs);
  assert.ok(r0.layers.some((l) => l.name === 'E-KABLO') && r0.layers.some((l) => l.name === 'MIMARI_DUVAR'));

  // grup atlama
  const idOff = info.ocgs[1].id;
  const r2 = await importPdf2(data, { units: 4, ocgSkip: [idOff] }, pdfjs);
  assert.ok(!r2.entities.some((e) => e.layer === 'PDF_MIMARI_DUVAR'));
  assert.equal(byType(r2.entities, 'HATCH').length, 0);

  // renge göre
  const r3 = await importPdf2(data, { units: 4, layers: 'color', layer: 'P' }, pdfjs);
  const names = new Set(r3.entities.map((e) => e.layer));
  assert.ok(names.has('P-0000FF') && names.has('P-FF0000') && names.has('P-000000') && names.has('P-00FF00'), [...names].join(','));
  assert.ok(r3.entities.every((e) => e.colorIndex === 256));
  assert.equal(r3.layers.find((l) => l.name === 'P-FF0000').color, '#ff0000');
  assert.equal(r3.layers.find((l) => l.name === 'P-000000').color, '#ffffff');

  // adı verilen tek katman (VoltCAD, PDFIMPORTLAYERS 4)
  const r4 = await importPdf2(data, { units: 4, layers: 'single', layer: 'ALTLIK' }, pdfjs);
  assert.ok(r4.entities.every((e) => e.layer === 'ALTLIK'));
  // geçerli katman (AutoCAD PDFIMPORTLAYERS 2): önek değil, geçerli katman kullanılır
  const r6 = await importPdf2(data, { units: 4, layers: 'current', layer: 'PDF', currentLayer: 'E-KABLO' }, pdfjs);
  assert.ok(r6.entities.length && r6.entities.every((e) => e.layer === 'E-KABLO'));
  assert.deepStrictEqual(r6.layers.map((l) => l.name), ['E-KABLO']);
  // nesne türü (OCG yok sayılır)
  const r5 = await importPdf2(data, { units: 4, layers: 'type' }, pdfjs);
  assert.deepStrictEqual([...new Set(r5.entities.map((e) => e.layer))].sort(), ['PDF', 'PDF-DOLGU', 'PDF-YAZI']);
});

test('PDFIMPORT2: ölçek 1:N, birim, ekleme noktası, dönme, sayfa aralığı (yan yana), /Rotate', async () => {
  const p1 = '0 0 0 RG 72 72 m 144 72 l S';
  const p2 = '0 0 0 RG 0 0 m 72 0 l S';
  const data = makePdf({ pages: [{ content: p1, w: 300, h: 200 }, { content: p2, w: 300, h: 200 }, { content: p2, w: 300, h: 200 }] });
  // 1 inç = 25,4 mm; 1:100 → 2540 mm; çizim birimi m (INSUNITS 6) → 2,54
  let r = await importPdf2(data, { units: 6, scale: 100 }, pdfjs);
  const l = byType(r.entities, 'LINE')[0];
  near(Math.hypot(l.endPoint.x - l.startPoint.x, l.endPoint.y - l.startPoint.y), 2.54, 1e-6);
  near(l.startPoint.x, 2.54, 1e-6);
  // ekleme noktası ve 90° dönme
  r = await importPdf2(data, { units: 4, origin: { x: 1000, y: 500 }, rotation: 90 }, pdfjs);
  const q = byType(r.entities, 'LINE')[0];
  near(q.startPoint.x, 1000 - 25.4, 1e-6); near(q.startPoint.y, 500 + 25.4, 1e-6);
  near(q.endPoint.x, 1000 - 25.4, 1e-6); near(q.endPoint.y, 500 + 50.8, 1e-6);
  // sayfa aralığı: 2. ve 3. sayfa yan yana (sayfa genişliği + 10 mm)
  r = await importPdf2(data, { units: 4, pages: '2-3' }, pdfjs);
  assert.deepStrictEqual(r.pageList, [2, 3]);
  const xs = byType(r.entities, 'LINE').map((e) => e.startPoint.x).sort((a, b) => a - b);
  assert.equal(xs.length, 2);
  near(xs[0], 0, 1e-6); near(xs[1], 300 * PT + 10, 1e-6);
  // /Rotate 90: görünür sayfa dik döner (x yatay → dikey)
  const rot = makePdf({ pages: [{ content: '0 0 0 RG 10 10 m 110 10 l S', w: 300, h: 200, rotate: 90 }] });
  r = await importPdf2(rot, { units: 4 }, pdfjs);
  const z = byType(r.entities, 'LINE')[0];
  near(Math.abs(z.endPoint.x - z.startPoint.x), 0, 1e-6);
  near(Math.abs(z.endPoint.y - z.startPoint.y), 100 * PT, 1e-6);
});

test('PDFIMPORT2: importPdf (eski API) yeni motoru kullanır, legacy seçeneği eski motoru korur; belgeye uygulama', async () => {
  const data = makePdf({ pages: [{ content: '[5 5] 0 d 0 0 0 RG ' + circlePath(100, 100, 40) + ' S 10 10 m 60 10 l S' }] });
  const r = await importPdf(data, { units: 4, text: true });
  assert.equal(byType(r.entities, 'CIRCLE').length, 1);
  const old = await importPdf(data, { units: 4, legacy: true }, pdfjs);
  assert.equal(byType(old.entities, 'CIRCLE').length, 0);
  assert.ok(byType(old.entities, 'LWPOLYLINE').length >= 1);
  // belgeye uygulama: çizgi tipi tanımı, ad çakışmasında yeniden adlandırma
  const doc = new CadDocument();
  doc.ltypes.set('PDF_KESIK1', { name: 'PDF_KESIK1', pattern: [1, -1], total: 2 });
  applyPdfImport(doc, r);
  const e = byType(r.entities, 'CIRCLE')[0];
  assert.equal(e.lineType, 'PDF_KESIK1_2');
  assert.ok(doc.ltypes.get('PDF_KESIK1_2').pattern[0] > 1.7);
  assert.ok(doc.layers.has('PDF'));
  doc.addEntities('PDF', r.entities);
  assert.equal(doc.items.size, r.entities.length);
});

test('PDFIMPORT2: kendi çizim çıktımızın gidiş-dönüşü (çokgen daire → CIRCLE, yay → ARC, 1:50)', async () => {
  const doc = new CadDocument(); doc.units = 4;
  doc.addEntities('x', [
    { type: 'CIRCLE', layer: '0', center: { x: 2000, y: 2000 }, radius: 750 },
    { type: 'ARC', layer: '0', center: { x: 5000, y: 2000 }, radius: 1000, startAngle: 0.2, endAngle: 2.0 },
    { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 8000, y: 0 } },
  ]);
  const { bytes } = await plotPdf(doc, { window: [0, 0, 8000, 4000], paper: 'A3', landscape: true, scaleN: 50, mono: true, lineMm: 0.25, useLw: false });
  const r = await importPdf2(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), { units: 4, scale: 50 }, pdfjs);
  const c = byType(r.entities, 'CIRCLE');
  assert.equal(c.length, 1, JSON.stringify(r.stats));
  near(c[0].radius, 750, 2);
  const a = byType(r.entities, 'ARC');
  assert.equal(a.length, 1, JSON.stringify(r.stats));
  near(a[0].radius, 1000, 2); near(a[0].endAngle - a[0].startAngle, 1.8, 0.01);
  assert.ok(byType(r.entities, 'LINE').some((l) => Math.abs(Math.hypot(l.endPoint.x - l.startPoint.x, l.endPoint.y - l.startPoint.y) - 8000) < 3));
  assert.ok(r.entities.every((e) => e.lineweight == null || LW_TABLE[e.lineweight] === 25 || LW_TABLE[e.lineweight] === 50 || LW_TABLE[e.lineweight] === 35));
});

test('PDFIMPORT2: açıklama (annotation) görünüm akışı sayfa konumuna yerleşir; annotations:false atlar', async () => {
  const data = makePdf({ pages: [{ content: '0 0 0 RG 10 10 m 20 10 l S', annots: [{ rect: [100, 100, 200, 150], bbox: [0, 0, 100, 50], ap: '1 0 0 RG 0 0 m 100 0 l S' }] }] });
  let r = await importPdf2(data, { units: 4 }, pdfjs);
  const red = byType(r.entities, 'LINE').find((l) => l.colorIndex === 1);
  assert.ok(red, JSON.stringify(r.entities.map((e) => e.type)));
  near(Math.min(red.startPoint.x, red.endPoint.x), 100 * PT, 1e-3); near(red.startPoint.y, 100 * PT, 1e-3);
  near(Math.abs(red.endPoint.x - red.startPoint.x), 100 * PT, 1e-3);
  r = await importPdf2(data, { units: 4, annotations: false }, pdfjs);
  assert.ok(!r.entities.some((e) => e.colorIndex === 1));
  assert.equal(byType(r.entities, 'LINE').length, 1);
});

// ---------------------------------------------------------------- inceleme düzeltmeleri (regresyon)
const polyPts = (cx, cy, r, n, a0 = 0, step = (2 * Math.PI) / n, count = n) =>
  Array.from({ length: count }, (_, i) => [cx + r * Math.cos(a0 + i * step), cy + r * Math.sin(a0 + i * step)]);
const pathOf = (pts, close) => pts.map((p, i) => `${f3(p[0])} ${f3(p[1])} ${i ? 'l' : 'm'}`).join(' ') + (close ? ' h' : '');

test('PDFIMPORT2: çokgen daire tanıma kiriş sehimini (sagitta) denetler', async () => {
  // (1) r = 200 pt düzgün 16-gen: sehim 200·(1 − cos 11,25°) pt ≈ 1,36 mm ≫ 0,05 mm → daire DEĞİL
  const g16 = pathOf(polyPts(300, 400, 200, 16), true);
  let r = await importPdf2(makePdf({ pages: [{ content: `0 0 0 RG ${g16} S` }] }), { units: 4 }, pdfjs);
  assert.equal(byType(r.entities, 'CIRCLE').length, 0, JSON.stringify(r.stats));
  const pl = byType(r.entities, 'LWPOLYLINE');
  assert.equal(pl.length, 1); assert.equal(pl[0].vertices.length, 16); assert.ok(pl[0].vertices.every((v) => !v.bulge));
  // dolu 16-gen: tarama sınırı da dairesel (bulge) olmamalı
  r = await importPdf2(makePdf({ pages: [{ content: `0 1 0 rg ${g16} f` }] }), { units: 4 }, pdfjs);
  const h = byType(r.entities, 'HATCH');
  assert.equal(h.length, 1); assert.equal(h[0].boundaryPaths[0].vertices.length, 16);
  assert.ok(h[0].boundaryPaths[0].vertices.every((v) => !v.bulge));
  // (2) R = 500 pt üzerinde 11° adımlı 9 nokta (açık): sehim ≈ 0,81 mm → ARC DEĞİL
  const open9 = pathOf(polyPts(300, 0, 500, 0, 0.5, 11 * Math.PI / 180, 9), false);
  r = await importPdf2(makePdf({ pages: [{ content: `0 0 0 RG ${open9} S` }] }), { units: 4 }, pdfjs);
  assert.equal(byType(r.entities, 'ARC').length, 0, JSON.stringify(r.stats));
  assert.ok(byType(r.entities, 'LWPOLYLINE').every((p) => p.vertices.every((v) => !v.bulge)));
  // sık bölünmüş daire (64 kenar, r = 50 pt: sehim ≈ 0,021 mm) hâlâ CIRCLE
  const g64 = pathOf(polyPts(300, 400, 50, 64), true);
  r = await importPdf2(makePdf({ pages: [{ content: `0 0 0 RG ${g64} S` }] }), { units: 4 }, pdfjs);
  assert.equal(byType(r.entities, 'CIRCLE').length, 1, JSON.stringify(r.stats));
  near(byType(r.entities, 'CIRCLE')[0].radius, 50 * PT, 0.01);
  // tessArcs:false (PDFIMPORTFILTER 512) çokgen tanımayı kapatır, Bezier tanıma açık kalır
  r = await importPdf2(makePdf({ pages: [{ content: `0 0 0 RG ${g64} S ${circlePath(100, 100, 30)} S` }] }), { units: 4, tessArcs: false }, pdfjs);
  assert.equal(byType(r.entities, 'CIRCLE').length, 1);
  near(byType(r.entities, 'CIRCLE')[0].radius, 30 * PT, 0.01);
});

test('PDFIMPORT2: solidFills:false (PDFIMPORTFILTER 4) düz dolguları hiç almaz', async () => {
  const data = makePdf({ pages: [{ content: '0 0 1 rg 450 600 50 30 re f 0 0 0 RG 10 10 m 60 10 l S 1 0 0 rg 0 0 0 RG 100 100 40 40 re B' }] });
  const r = await importPdf2(data, { units: 4, ...filterToOptions(8 | 4) }, pdfjs);
  assert.equal(byType(r.entities, 'HATCH').length, 0);
  assert.equal(byType(r.entities, 'LINE').length, 1); // yalnız çizgi
  assert.equal(byType(r.entities, 'LWPOLYLINE').length, 1); // B: kontur kalır, dolgu yok
  // AutoCAD ilk değeri (8) her şeyi alır
  const r8 = await importPdf2(data, { units: 4, ...filterToOptions(DEFAULT_FILTER) }, pdfjs);
  assert.equal(byType(r8.entities, 'HATCH').length, 2);
  assert.equal(byType(r8.entities, 'LINE').length, 1);
});

test('PDFIMPORT2: eşleşmeyen görünür yazı, önceki görünmez (Tr 3) yazı yüzünden düşürülmez', async () => {
  // TJ başındaki −5000 kaydırma: pdf.js yazı konumunu ilk glifte (60 pt sağda) verir, Tj/TJ kaydı başlangıçta kalır
  const content = [
    'BT /F1 12 Tf 3 Tr 60 500 Td (OCR METNI) Tj ET',
    '0 Tr 1 0 0 rg BT /F1 12 Tf 60 300 Td [-5000 (GORUNUR)] TJ ET',
  ].join('\n');
  const r = await importPdf2(makePdf({ pages: [{ content }] }), { units: 4 }, pdfjs);
  const T = byType(r.entities, 'TEXT');
  assert.ok(!T.some((t) => t.text === 'OCR METNI'), 'görünmez yazı alınmaz');
  assert.ok(T.some((t) => t.text === 'GORUNUR'), JSON.stringify(T.map((t) => t.text)));
});
