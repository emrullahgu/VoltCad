// Yazı stilleri (genişlik/eğiklik/yazı tipi), karmaşık çizgi tipi yerleşimi ve PSLTSCALE — elle doğrulanabilir sayılarla
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { fontFor, parseStyles, textProps, ltypeDef, ltypePlacements, DEFAULT_FONT } from '../src/textltype.js';
import { CadDocument } from '../src/document.js';
import { tess, I, primsBBox } from '../src/geometry.js';
import { primsToEntities, explodeEntity } from '../src/modify.js';
import { normalizeLibredwg } from '../src/normalize.js';
import { exportSvg } from '../src/exporters.js';
import { plotPdf } from '../src/pdf.js';
import { Renderer } from '../src/renderer.js';

const D2R = Math.PI / 180;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);
const STYLES = [
  { name: 'Standard', font: 'txt', widthFactor: 1, obliqueAngle: 0, fixedTextHeight: 0, standardFlag: 0 },
  { name: 'ROMANS', font: 'romans.shx', widthFactor: 0.8, obliqueAngle: 15 * D2R, fixedTextHeight: 0, standardFlag: 0 },
  { name: 'SABIT', font: 'simplex.shx', widthFactor: 1, obliqueAngle: 0, fixedTextHeight: 5, standardFlag: 0 },
  { name: 'SERIF', font: 'romanc.shx', widthFactor: 1, obliqueAngle: 0, fixedTextHeight: 0, standardFlag: 0 },
  { name: 'SEKIL', font: 'ltypeshp.shx', widthFactor: 1, obliqueAngle: 0, fixedTextHeight: 0, standardFlag: 1 },
];
// GAS_LINE (AutoCAD acad.lin): A,.5,-.2,["GAS",STANDARD,S=.1,R=0.0,X=-0.1,Y=-.05],-.25
const GAS = { name: 'GAS_LINE', description: 'Gas line', pattern: [
  { elementLength: 0.5, elementTypeFlag: 0 },
  { elementLength: -0.2, elementTypeFlag: 2, shapeNumber: 0, scale: 0.1, rotation: 0, offsetX: -0.1, offsetY: -0.05, text: 'GAS', styleName: 'Standard' },
  { elementLength: -0.25, elementTypeFlag: 0 },
] };

test('SHX/TTF yazı tipi eşlemesi (aile yaklaşımı)', () => {
  assert.deepEqual([fontFor('txt').family, fontFor('txt').kind], [DEFAULT_FONT, 'shx']);
  assert.equal(fontFor('ROMANS.SHX').family, DEFAULT_FONT);
  assert.equal(fontFor('isocp.shx').kind, 'shx');
  assert.match(fontFor('romanc.shx').family, /serif$/);
  assert.match(fontFor('monotxt.shx').family, /monospace$/);
  assert.equal(fontFor('italic.shx').italic, true);
  assert.match(fontFor('scripts.shx').family, /cursive$/);
  assert.equal(fontFor('bilinmez.shx').kind, 'shx?');
  assert.equal(fontFor('bilinmez.shx').family, DEFAULT_FONT);
  assert.deepEqual([fontFor('arial.ttf').family, fontFor('arial.ttf').kind], [DEFAULT_FONT, 'ttf']);
  assert.match(fontFor('times.ttf').family, /Times New Roman/);
  assert.match(fontFor('C:\\Fonts\\cour.ttf').family, /Courier New/);
  assert.match(fontFor('Bahnschrift.ttf').family, /^"bahnschrift", /);
  assert.equal(fontFor('').kind, 'none');
});

test('STYLE ayrıştırma ve yazı özellikleri: TEXT nesne değerleri, MTEXT stil değerleri, sabit yükseklik', () => {
  const S = parseStyles(STYLES);
  assert.equal(S.size, 5);
  assert.equal(S.get('ROMANS').widthFactor, 0.8);
  assert.equal(S.get('SABIT').fixedHeight, 5);
  assert.equal(S.get('SEKIL').shape, true);
  // TEXT: stil ROMANS olsa da nesnenin 41/51 değeri geçerli (AutoCAD stil değerlerini oluştururken kopyalar)
  assert.deepEqual(textProps({ styleName: 'romans', textHeight: 2.5, xScale: 1, obliqueAngle: 0 }, S), { h: 2.5, wf: 1, obl: 0, sx: 'romans', sn: 'ROMANS' }); // u2-9-shx-font: sx = SHX yazı tipi
  assert.deepEqual(textProps({ styleName: 'ROMANS', textHeight: 2.5, xScale: 0.8, obliqueAngle: 15 * D2R }, S), { h: 2.5, wf: 0.8, obl: 15 * D2R, sx: 'romans', sn: 'ROMANS' });
  // TEXT yüksekliği 0 → stilin sabit yüksekliği
  assert.equal(textProps({ styleName: 'SABIT', textHeight: 0 }, S).h, 5);
  // MTEXT: genişlik ve eğiklik stilden
  assert.deepEqual(textProps({ styleName: 'ROMANS', textHeight: 3.5 }, S, true), { h: 3.5, wf: 0.8, obl: 15 * D2R, sx: 'romans', sn: 'ROMANS' });
  assert.equal(textProps({ styleName: 'SABIT', textHeight: 0 }, S, true).h, 5);
  // yazı tipi ailesi: serif stil → ff
  assert.match(textProps({ styleName: 'SERIF', textHeight: 1 }, S).ff, /serif$/);
  // stil tablosu yoksa eski davranış
  assert.deepEqual(textProps({ textHeight: 2, xScale: 1.5 }, null), { h: 2, wf: 1.5, obl: 0 });
});

test('tesselasyon: TEXT/MTEXT/ATTRIB ilkellerinde genişlik, eğiklik ve sınır kutusu', () => {
  const styles = parseStyles(STYLES);
  const ctx = { m: I, layer: null, color: null, blocks: new Map(), depth: 0, styles };
  const run = (e) => { const out = []; tess(e, ctx, out); return out.filter((p) => p.t === 'text'); };
  const [t] = run({ type: 'TEXT', layer: '0', text: 'H', startPoint: { x: 0, y: 0 }, textHeight: 10, rotation: 0, xScale: 0.8, obliqueAngle: 45 * D2R, styleName: 'SERIF' });
  near(t.wf, 0.8); near(t.obl, 45 * D2R); assert.match(t.ff, /serif$/);
  const [m] = run({ type: 'MTEXT', layer: '0', text: 'H', insertionPoint: { x: 0, y: 0, z: 0 }, textHeight: 10, attachmentPoint: 7, styleName: 'ROMANS' });
  near(m.wf, 0.8); near(m.obl, 15 * D2R);
  const [a] = run({ type: 'ATTRIB', layer: '0', tag: 'NO', flags: 0, text: { text: 'P1', startPoint: { x: 0, y: 0 }, textHeight: 3, xScale: 0.8, obliqueAngle: 15 * D2R, styleName: 'ROMANS' } });
  near(a.wf, 0.8); near(a.obl, 15 * D2R);
  // 45° eğiklik: üst kenar h·tan45 = 10 sağa, alt sınır (−0.3h) 3 sola kayar
  const b0 = primsBBox([{ ...t, obl: 0 }]), b1 = primsBBox([t]);
  near(b1[2] - b0[2], 10, 1e-9); near(b1[0] - b0[0], -3, 1e-9);
});

test('karmaşık çizgi tipi tanımı ve gömülü yazı yerleşimi (GAS_LINE)', () => {
  const def = ltypeDef(GAS);
  assert.deepEqual(def.pattern, [0.5, -0.2, -0.25]);
  near(def.total, 0.95);
  assert.equal(def.elems[1].text, 'GAS'); assert.equal(def.elems[1].style, 'Standard');
  assert.equal(ltypeDef({ name: 'X', pattern: [{ elementLength: 1 }, { elementLength: -1 }] }).elems, undefined);
  // yatay 10 birim, ölçek 1: yazı kökeni = öğe sonu (0.7 + 0.95k) + X(−0.1) ; Y = −0.05 ; h = S = 0.1 ; 0.7+0.95k ≤ 10 → k = 0..9
  const P = ltypePlacements([0, 0, 10, 0], false, def, 1);
  assert.equal(P.length, 10);
  near(P[0].x, 0.6); near(P[0].y, -0.05); near(P[0].h, 0.1); near(P[0].rot, 0); assert.equal(P[0].str, 'GAS');
  near(P[9].x, 0.6 + 9 * 0.95);
  // ölçek 2 (LTSCALE × nesne ölçeği): 1.4 + 1.9k ≤ 10 → 5 yazı; x = 1.2 + 1.9k ; h = 0.2
  const P2 = ltypePlacements([0, 0, 10, 0], false, def, 2);
  assert.equal(P2.length, 5); near(P2[1].x, 3.1); near(P2[1].y, -0.1); near(P2[1].h, 0.2);
  // düşey çizgi: göreli dönüş = çizgi yönü (90°); Y kaydırması sol normale (−1,0) göre → x = +0.05
  const V = ltypePlacements([0, 0, 0, 10], false, def, 1);
  near(V[0].x, 0.05); near(V[0].y, 0.6); near(V[0].rot, Math.PI / 2);
  // köşeli polyline: 2. yazı (1.65) ikinci parçada → (1.05, 0.55), 90°
  const C = ltypePlacements([0, 0, 1, 0, 1, 10], false, def, 1);
  near(C[0].x, 0.6); near(C[1].x, 1.05); near(C[1].y, 0.55); near(C[1].rot, Math.PI / 2);
  // mutlak dönüş (74 bit 1): çizgi yönünden bağımsız
  const abs = ltypeDef({ ...GAS, pattern: GAS.pattern.map((p, i) => (i === 1 ? { ...p, elementTypeFlag: 3, rotation: Math.PI / 4 } : p)) });
  near(ltypePlacements([0, 0, 0, 10], false, abs, 1)[0].rot, Math.PI / 4);
  // stil sabit yüksekliği 2.5 → h = S × 2.5 = 0.25 ; genişlik faktörü stilden
  const st = parseStyles([{ name: 'Standard', font: 'txt', widthFactor: 0.9, fixedTextHeight: 2.5 }]);
  const F = ltypePlacements([0, 0, 10, 0], false, def, 1, st);
  near(F[0].h, 0.25); near(F[0].wf, 0.9);
  // desen boşlukla başlıyorsa ekrandaki kesik çizgiyle aynı evre: ilk çizgi öğesinden başlanır
  const rot = ltypeDef({ name: 'R', pattern: [GAS.pattern[2], GAS.pattern[0], GAS.pattern[1]] });
  near(ltypePlacements([0, 0, 10, 0], false, rot, 1)[0].x, 0.6);
  // çok yoğun desen: null (çizilmez)
  assert.equal(ltypePlacements([0, 0, 1e6, 0], false, def, 1e-3), null);
});

test('ekran: PSLTSCALE katsayısı ve gömülü yazı kuyruğu (Renderer yöntemleri)', () => {
  const doc = new CadDocument();
  doc.ltscale = 10;
  doc.ltypes.set('DASHED2', { name: 'DASHED2', pattern: [0.5, -0.25], total: 0.75 });
  doc.ltypes.set('GAS_LINE', ltypeDef(GAS));
  const r = { doc };
  const p = { t: 'pl', pts: [0, 0, 100, 0], layer: '0', lt: 'DASHED2', lts: 1 };
  // ekran kesik = desen × LTSCALE × nesne ölçeği × s × ltK : 0.5·10·2 = 10 px
  assert.deepEqual(Renderer.prototype.dashFor.call(r, p, 2), [10, 5]);
  assert.deepEqual(Renderer.prototype.dashFor.call(r, p, 2, 0.5), [5, 2.5]); // pafta penceresi 1:2, PSLTSCALE=1
  assert.deepEqual(Renderer.prototype.dashFor.call(r, { ...p, lts: 2 }, 2), [20, 10]); // nesne çizgi tipi ölçeği (48)
  const texts = [];
  Renderer.prototype.ltypeTexts.call(r, { ...p, lt: 'GAS_LINE' }, 2, 1, '#fff', false, texts);
  // birim 10: 7 + 9.5k ≤ 100 → 10 yazı ; h = 1 → 2 px
  assert.equal(texts.length, 10);
  near(texts[0].p.x, 6); near(texts[0].px, 2); assert.equal(texts[0].p.ha, 'left');
});

/** PDF içerik akışı (çözülmüş) */
async function pdfRaw(doc, o) {
  const { bytes } = await plotPdf(doc, o);
  const s = Buffer.from(bytes).toString('latin1');
  const a = s.indexOf('stream\n') + 7, b = s.indexOf('\nendstream');
  const body = Buffer.from(s.slice(a, b), 'latin1');
  return s.includes('/FlateDecode') ? zlib.inflateSync(body).toString('latin1') : body.toString('latin1');
}

test('PDF: eğiklik Tm matrisinde, PSLTSCALE pafta penceresinde, gömülü GAS yazıları', async () => {
  const doc = new CadDocument(); doc.units = 4;
  doc.addEntities('y', [{ type: 'TEXT', layer: '0', text: 'EGIK', startPoint: { x: 10, y: 10 }, textHeight: 5, rotation: 0, xScale: 0.8, obliqueAngle: 15 * D2R }]);
  const base = { paper: 'A3', landscape: true, scaleN: 1, margin: 0, noFrame: true, mono: true, lineMm: 0.2, useLw: false, title: null };
  const raw = await pdfRaw(doc, { ...base, window: [0, 0, 420, 297] });
  // Tm = [cos·wf, sin·wf, cos·tan(15°) − sin, sin·tan(15°) + cos] = [0.8, 0, 0.26795, 1]
  assert.match(raw, /BT 0\.8 0 0\.26795 1 [\d.]+ [\d.]+ Tm/);

  const md = new CadDocument(); md.units = 4; md.ltscale = 10;
  md.ltypes.set('DASHED2', { name: 'DASHED2', pattern: [0.5, -0.25], total: 0.75 });
  md.ltypes.set('GAS_LINE', ltypeDef(GAS));
  md.addEntities('l', [
    { type: 'LINE', layer: '0', lineType: 'DASHED2', startPoint: { x: 0, y: 0 }, endPoint: { x: 100, y: 0 } },
    { type: 'LINE', layer: '0', lineType: 'GAS_LINE', startPoint: { x: 0, y: 20 }, endPoint: { x: 100, y: 20 } },
  ]);
  // pencere: 200×100 mm kâğıt, görünüm yüksekliği 200 → ölçek 0.5 (1:2)
  md.layouts = [{ name: 'P', tab: 1, entities: [], viewports: [{ viewportCenter: { x: 210, y: 150 }, width: 200, height: 100, displayCenter: { x: 50, y: 10 }, viewHeight: 200 }] }];
  const lay = async (ps) => { md.psltscale = ps; md.layouts[0]._doc = null; return pdfRaw(md.paperDoc(md.layouts[0]), { ...base, window: [0, 0, 420, 297], layout: { viewports: md.layouts[0].viewports, modelDoc: md } }); };
  const on = await lay(1), off = await lay(0);
  // PSLTSCALE=1: kâğıtta 0.5·10 = 5 mm = 14.173 pt ; PSLTSCALE=0: 5·0.5 = 2.5 mm = 7.087 pt
  assert.ok(on.includes('[14.173 7.087] 0 d'), 'PSLTSCALE=1 deseni');
  assert.ok(off.includes('[7.087 3.543] 0 d'), 'PSLTSCALE=0 deseni');
  // GAS: PSLTSCALE=1 → birim 20 model: 14 + 19k ≤ 100 → 5 yazı ; PSLTSCALE=0 → birim 10 → 10 yazı
  assert.equal(on.split('(GAS) Tj').length - 1, 5);
  assert.equal(off.split('(GAS) Tj').length - 1, 10);
});

test('.vcad ve parçalama: stil tablosu, PSLTSCALE, öğeli çizgi tipi, 48 ve eğiklik korunur', () => {
  const doc = new CadDocument();
  doc.load({ header: { INSUNITS: 4, PSLTSCALE: 0 }, styles: STYLES, ltypes: [GAS], layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [
    { type: 'MTEXT', layer: '0', text: 'M', insertionPoint: { x: 0, y: 0, z: 0 }, textHeight: 2, attachmentPoint: 1, styleName: 'ROMANS' },
  ] }, 'a.dxf');
  assert.equal(doc.psltscale, 0);
  const o = JSON.parse(JSON.stringify(doc.toNative()));
  const d2 = new CadDocument();
  d2.loadNative(o, 'a.vcad');
  assert.equal(d2.psltscale, 0);
  assert.equal(d2.textStyles.get('ROMANS').widthFactor, 0.8);
  assert.equal(d2.ltypes.get('GAS_LINE').elems[1].text, 'GAS');
  const pm = [...d2.items.values()][0].prims[0];
  near(pm.wf, 0.8); near(pm.obl, 15 * D2R);
  // ilkelden nesneye (EXPLODE / DXF patlatma): çizgi tipi, ölçek (48) ve eğiklik
  const ents = primsToEntities([{ t: 'pl', pts: [0, 0, 5, 0], layer: '0', lt: 'GAS_LINE', lts: 2 }, { ...pm }]);
  assert.equal(ents[0].lineType, 'GAS_LINE'); assert.equal(ents[0].lineTypeScale, 2);
  near(ents[1].obliqueAngle, 15 * D2R); near(ents[1].xScale, 0.8);
});

test('patlatma (EXPLODE): MTEXT stil genişliği/eğikliği/stil adı TEXT\'e geçer; öznitelik ve blok yazısında 51 ve 7 korunur', () => {
  const doc = new CadDocument();
  doc.load({ header: { INSUNITS: 4 }, styles: STYLES, ltypes: [], layers: [{ name: '0', colorIndex: 7 }], entities: [],
    blocks: [{ name: 'B', basePoint: { x: 0, y: 0 }, entities: [{ type: 'TEXT', layer: '0', text: 'T', startPoint: { x: 0, y: 0 }, textHeight: 1, xScale: 0.8, obliqueAngle: 15 * D2R, styleName: 'SERIF' }] }] }, 'a.dxf');
  // MTEXT'in kendi genişlik/eğiklik alanı yok: patlatınca stilin değerleri TEXT'in 41/51'ine yazılır, stil adı korunur
  const [t] = explodeEntity(doc, { type: 'MTEXT', layer: '0', text: 'M', insertionPoint: { x: 0, y: 0, z: 0 }, textHeight: 2, attachmentPoint: 1, styleName: 'ROMANS' });
  assert.equal(t.type, 'TEXT'); assert.equal(t.styleName, 'ROMANS'); near(t.xScale, 0.8); near(t.obliqueAngle, 15 * D2R);
  // eşit olmayan ölçekli blok (ilkel yolu) ve öznitelik
  const parts = explodeEntity(doc, { type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 10, y: 0 }, xScale: 2, yScale: 1, rotation: 0,
    attribs: [{ type: 'ATTRIB', tag: 'NO', flags: 0, text: { text: 'P1', startPoint: { x: 10, y: 0 }, textHeight: 3, xScale: 0.8, obliqueAngle: 15 * D2R, styleName: 'ROMANS' } }] });
  const bt = parts.find((x) => x.text === 'T'), at = parts.find((x) => x.text === 'P1');
  assert.equal(bt.styleName, 'SERIF'); near(bt.obliqueAngle, 15 * D2R);
  assert.equal(at.styleName, 'ROMANS'); near(at.obliqueAngle, 15 * D2R); near(at.xScale, 0.8);
});

test('libredwg ATTRIB kopyası: INSERT.attribs içindeki öznitelik ayrı nesne olarak tekrar yüklenmez', () => {
  const att = { type: 'ATTRIB', handle: 'A2', ownerBlockRecordSoftId: 'A0', tag: 'NO', text: { text: 'P-12' } };
  const db = { entities: [{ type: 'INSERT', handle: 'A0', name: 'B', attribs: [att] }, { ...att }, { type: 'ATTRIB', handle: 'B7', tag: 'SAHIPSIZ', text: { text: 'x' } }],
    tables: { BLOCK_RECORD: { entries: [{ name: 'B', entities: [{ type: 'INSERT', handle: 'C1', attribs: [{ type: 'ATTRIB', handle: 'C2' }] }, { type: 'ATTRIB', handle: 'C2' }] }] } } };
  normalizeLibredwg(db);
  assert.deepEqual(db.entities.map((e) => `${e.type}:${e.handle}`), ['INSERT:A0', 'ATTRIB:B7']); // sahipsiz ATTRIB korunur
  assert.equal(db.entities[0].attribs.length, 1);
  assert.deepEqual(db.tables.BLOCK_RECORD.entries[0].entities.map((e) => e.type), ['INSERT']);
});

test('ekran/PDF deseni: boşlukla başlayan desen ilk çizgi öğesinden başlar (boşluklar birleşir); görünüm dışı gömülü yazılar atlanır', () => {
  const doc = new CadDocument();
  doc.ltypes.set('GAPFIRST', { name: 'GAPFIRST', pattern: [-0.25, 0.5, -0.2], total: 0.95 });
  doc.ltypes.set('GAS_LINE', ltypeDef(GAS));
  const r = { doc };
  // [-0.25, 0.5, -0.2] → çizgi 0.5, boşluk 0.2 + 0.25 = 0.45 (eski: [0.5, 0.2, 0.25, 0] → 0.25'lik sahte çizgi)
  assert.deepEqual(Renderer.prototype.dashFor.call(r, { t: 'pl', pts: [0, 0, 100, 0], layer: '0', lt: 'GAPFIRST', lts: 1 }, 20), [10, 9]);
  // görünüm sınırı: 0..20 birim → 0.6 + 0.95k yerleşimlerinden yalnız görünür olanlar (ve yazı payı) kuyruğa girer
  const all = [], vis = [];
  const p = { t: 'pl', pts: [0, 0, 1000, 0], layer: '0', lt: 'GAS_LINE', lts: 1 };
  Renderer.prototype.ltypeTexts.call(r, p, 20, 1, '#fff', false, all);
  Renderer.prototype.ltypeTexts.call(r, p, 20, 1, '#fff', false, vis, [0, -5, 20, 5]);
  assert.equal(all.length, 1052);
  assert.ok(vis.length >= 21 && vis.length <= 23, String(vis.length));
});

test('SVG: eğiklik, genişlik ve stil yazı tipi ailesi', () => {
  const doc = new CadDocument();
  doc.load({ header: { INSUNITS: 4 }, styles: STYLES, ltypes: [], layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [
    { type: 'TEXT', layer: '0', text: 'S', startPoint: { x: 0, y: 0 }, textHeight: 2, xScale: 0.8, obliqueAngle: 15 * D2R, styleName: 'SERIF' }] }, 'a.dxf');
  const svg = exportSvg(doc);
  assert.match(svg, /skewX\(-15\) scale\(0\.8 1\)/);
  assert.match(svg, /font-family="&quot;Times New Roman&quot;, Times, serif"/);
});
