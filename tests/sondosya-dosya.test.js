// Dosya yazma / okuma denetimi (sondosya): R12'de delikli dolu tarama, yazı stili ve öznitelik normali; .vcad ve R12 kaydında alanlar;
// DXF kaynak yamasında ölçü bloğu; DWG R2000'de Türkçe harfli resim ve dış başvuru yolları
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { CadDocument } from '../src/document.js';
import { writeDxf, earClip } from '../src/dxfwriter.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { lastPatchReport } from '../src/dxf/patchwriter.js';
import { primsToEntities } from '../src/modify.js';
import { createSaver } from '../src/savedrawing.js';
import { encodeVcad } from '../src/vcadfile.js';
import { registry as EXT } from '../src/ext-api.js';
import { fieldEnv } from '../src/fields.js';
import { makeImage } from '../src/raster/image.js';
import { translate } from '../src/geometry.js';

const env = await createEnv();
const open = (t, name = 'a.dxf') => openDocument(env, name, typeof t === 'string' ? new TextEncoder().encode(t) : t).doc;
const all = (d) => [...d.items.values()].map((i) => i.e);
const P = (x, y, z = 0) => ({ x, y, z });
const sq = (x, y, w) => [[x, y], [x + w, y], [x + w, y + w], [x, y + w]];
const hatch = (...paths) => ({ type: 'HATCH', layer: '0', colorIndex: 1, patternName: 'SOLID', solidFill: 1, hatchStyle: 0,
  boundaryPaths: paths.map((v, i) => ({ boundaryPathTypeFlag: i ? 18 : 3, isClosed: true, vertices: v.map(([x, y]) => P(x, y)) })) });
const docOf = (...ents) => { const d = new CadDocument(); d.addEntities('t', ents.flat()); return d; };
/** SOLID nesneleri: köşe halkası ve alan */
const solids = (d) => all(d).filter((e) => e.type === 'SOLID').map((e) => [e.corner1, e.corner2, e.corner4 || e.corner3, e.corner3].map((p) => [p.x, p.y]));
const area = (r) => Math.abs(r.reduce((s, [x, y], i) => { const [u, v] = r[(i + 1) % r.length]; return s + x * v - u * y; }, 0)) / 2;
const sum = (L) => L.reduce((s, r) => s + area(r), 0);
const inside = (r, x, y) => r.reduce((c, [x0, y0], i) => { const [x1, y1] = r[(i + 1) % r.length]; return (y0 > y) !== (y1 > y) && x < x0 + ((x1 - x0) * (y - y0)) / (y1 - y0) ? !c : c; }, false);
const near = (a, b, m) => assert.ok(Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b)), `${m}: ${a} ≠ ${b}`);

test('R12: delikli, adalı ve çok parçalı dolu tarama dolu kalır, delik boş kalır', () => {
  const circle = Array.from({ length: 48 }, (_, i) => [50 + 20 * Math.cos((i * Math.PI) / 24), 50 + 20 * Math.sin((i * Math.PI) / 24)]);
  const cArea = area(circle);
  for (const [name, want, full, empty, ...paths] of [
    ['kare delik', 9600, [20, 20], [50, 50], sq(0, 0, 100), sq(40, 40, 20)],
    ['üçgen delik', 9800, [20, 20], [50, 45], sq(0, 0, 100), [[40, 40], [60, 40], [50, 60]]],
    ['delikte ada', 6800, [50, 50], [25, 50], sq(0, 0, 100), sq(20, 20, 60), sq(40, 40, 20)],
    ['iki ayrı alan', 200, [25, 5], [15, 5], sq(0, 0, 10), sq(20, 0, 10)],
    ['yuvarlak delik', 1e4 - cArea, [10, 90], [50, 50], sq(0, 0, 100), circle],
    ['L biçimli alanda iki delik', 7500 - 200, [10, 90], [25, 25], [[0, 0], [100, 0], [100, 50], [50, 50], [50, 100], [0, 100]], sq(20, 20, 10), sq(20, 70, 10)],
  ]) {
    const S = solids(open(writeDxf(docOf(hatch(...paths)))));
    near(sum(S), want, name);
    assert.equal(S.filter((r) => inside(r, full[0] + 0.01, full[1] + 0.013)).length, 1, name + ': dolu yer bir kez dolar');
    assert.equal(S.filter((r) => inside(r, empty[0] + 0.01, empty[1] + 0.013)).length, 0, name + ': delik boş');
  }
});

test('R12: kesişen sınırlar ve harita koordinatı; tek halkalı dolgu eskisi gibi yazılır', () => {
  const two = solids(open(writeDxf(docOf(hatch(sq(0, 0, 10), [[5, -5], [15, 5], [5, 15], [-5, 5]])))));
  // çift-tek kuralı: iki şeklin yalnız birinde kalan yerler
  const mc = (x, y) => (inside(sq(0, 0, 10), x, y) !== inside([[5, -5], [15, 5], [5, 15], [-5, 5]], x, y));
  for (let x = -4.7; x < 15; x += 1.31) for (let y = -4.6; y < 15; y += 1.17) assert.equal(two.filter((r) => inside(r, x, y)).length, mc(x, y) ? 1 : 0, `${x} ${y}`);
  const X = 450000, Y = 4400000;
  near(sum(solids(open(writeDxf(docOf(hatch(sq(X, Y, 100), sq(X + 40, Y + 40, 20))))))), 9600, 'harita koordinatı');
  const one = [[0, 0], [100, 0], [100, 50], [50, 50], [50, 100], [0, 100]];
  assert.equal(solids(open(writeDxf(docOf(hatch(one))))).length, earClip(one.flat()).length);
});

test('çizgi ve dolguya ayırma (eğik bloktaki tarama): kare delik dolmaz', () => {
  const E = primsToEntities([{ t: 'fill', rings: [sq(0, 0, 100).flat(), sq(40, 40, 20).flat()], layer: '0' }]);
  near(sum(solids({ items: new Map(E.map((e, i) => [i, { e }])) })), 9600, 'alan');
  assert.equal(E.filter((e) => e.type === 'LWPOLYLINE').length, 2, 'sınırlar');
  assert.equal(primsToEntities([{ t: 'fill', rings: [sq(0, 0, 100).flat()], layer: '0' }]).length, 1, 'tek kare tek SOLID');
});

test('R12: çok satırlı yazının stili ve aynalı özniteliğin normali korunur', () => {
  const d = new CadDocument(), down = P(0, 0, -1);
  d.textStyles.set('KALIN', { name: 'Kalın', font: 'romans.shx', bigFont: '', widthFactor: 0.8, obliqueAngle: 0, fixedHeight: 0 });
  const txt = (n) => ({ text: 'Şalt', startPoint: P(1, 2), textHeight: 2, ...(n ? { extrusionDirection: n } : {}) });
  d.blocks.set('ANTET', { name: 'ANTET', basePoint: P(0, 0), entities: [{ type: 'LINE', layer: '0', startPoint: P(0, 0), endPoint: P(5, 0) },
    { type: 'ATTDEF', layer: '0', tag: 'AD', prompt: 'Ad', text: txt(down) }, { type: 'ATTDEF', layer: '0', tag: 'NO', prompt: 'No', text: txt() }] });
  d.addEntities('t', [{ type: 'MTEXT', layer: '0', colorIndex: 256, text: 'Işık Şalteri', styleName: 'Kalın', insertionPoint: P(0, 0), textHeight: 2, attachmentPoint: 1 },
    { type: 'INSERT', layer: '0', colorIndex: 256, name: 'ANTET', insertionPoint: P(0, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0,
      attribs: [{ type: 'ATTRIB', layer: '0', tag: 'AD', text: txt(down) }, { type: 'ATTRIB', layer: '0', tag: 'NO', text: txt() }] }]);
  const q = open(writeDxf(d)), z = (e) => e.text.extrusionDirection?.z ?? 1;
  const T = all(q).filter((e) => e.type === 'TEXT');
  assert.ok(T.length && T.every((e) => e.styleName === 'Kalın'), JSON.stringify(T.map((e) => e.styleName)));
  near(T[0].xScale, 0.8, 'stilin genişliği');
  assert.deepEqual(all(q).find((e) => e.type === 'INSERT').attribs.map(z), [-1, 1]);
  assert.deepEqual(q.blocks.get('ANTET').entities.filter((e) => e.type === 'ATTDEF').map(z), [-1, 1]);
});

/** Kayıt akışı: gerçek createSaver, bellekte disk */
async function saver(pick, sys) {
  await import('../src/ext/fields.js');
  const doc = docOf({ type: 'TEXT', layer: '0', text: 'eski', _fld: '%<DOSYA>%', _fldv: 'eski', startPoint: P(0, 0), textHeight: 2.5 }), disk = {};
  const app = { fileName: 'Yeni çizim.dxf', filePath: null, savePath: null, version: '' };
  const h = (tag, a = {}, ...k) => ({ tag, ...a, kids: k.flat().filter(Boolean), append() {} });
  const s = createSaver({ doc, app, EXT, h, toast() {}, writeDxf2004, writeDxf, vcadPack: () => encodeVcad(doc.toNative({ app: 'VoltCAD' })), platformSave() {}, download() {},
    desktop: { async saveFile(o) { const p = o.path || pick; disk[p] = o.data; return p; } }, getSysvar: (k, d) => sys[k] ?? d, setSysvar() {},
    runSaveHandlers: async () => false, savePathNeedsRewrite: (p) => p !== app._was && ((app._was = p), true), updateTitle() {}, hasProject: () => false,
    openDlg: (b) => new Promise((res) => { b(h('form'), res, () => {}); res('go'); }) });
  s.markNew();
  return { doc, app, disk, s };
}

for (const [fmt, pick] of [['VCAD', 'C:/is/Şantiye.vcad'], ['DXFR12', 'C:/is/Şantiye.dxf'], ['DXF2004', 'C:/is/Şantiye.dxf']]) test(`alanlar kayıtta güncellenir: ${fmt}`, async () => {
  const { mask, base } = fieldEnv, A = await saver(pick, { SAVEFORMAT: fmt });
  fieldEnv.base = () => ({ file: { name: String(A.app.savePath || A.app.fileName).split('/').pop(), path: A.app.savePath } });
  try {
    const undo = A.doc.undoStack.length;
    assert.equal(await A.s.save(), true);
    assert.match(all(A.doc)[0].text, /Şantiye/);
    const out = A.disk[pick], text = fmt === 'VCAD' ? JSON.parse(out).entities[0].text : all(open(out)).find((e) => e.type === 'TEXT').text;
    assert.match(text, /Şantiye/, 'dosyadaki yazı');
    assert.equal(A.doc.dirty, false); assert.equal(A.doc.undoStack.length, undo, 'kayıt geri alma adımı eklemez');
    // FIELDEVAL'de kayıt kapalıysa yazı olduğu gibi kalır
    fieldEnv.mask = 0;
    const B = await saver(pick, { SAVEFORMAT: fmt });
    assert.equal(await B.s.save(), true); assert.equal(all(B.doc)[0].text, 'eski');
  } finally { Object.assign(fieldEnv, { mask, base }); }
});

test('DXF kaynak yaması: değişmeyen ölçü "tanımı silinmedi" uyarısı vermez; taşınan ölçünün eski bloğu kalkar', () => {
  const props = { _dimTxt: 50, _dimAsz: 40, _prec: 0, _dsep: ',', styleName: 'VOLTCAD' };
  const jog = { type: 'DIMENSION', _native: true, _kind: 'jog', layer: '0', colorIndex: 256, centerPoint: P(6000, 0), arcPoint: P(7000, 0), radius: 800, text: '', ...props };
  for (const version of ['AC1018', 'AC1032']) {
    const src = writeDxf2004(docOf(structuredClone(jog)), { version });
    const q = open(src);
    q.addEntities('L', [{ type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(0, 0), endPoint: P(5, 5) }]);
    writeDxf2004(q, { version });
    assert.equal(lastPatchReport.mode, 'patch'); assert.deepEqual(lastPatchReport.keptSymbols, [], version);
    const m = open(src);
    m.transformIds('t', [[...m.items.values()].find((i) => i.e.type === 'DIMENSION').id], translate(0, 5));
    writeDxf2004(m, { version });
    assert.equal(lastPatchReport.blocksDropped, 1); assert.deepEqual(lastPatchReport.keptSymbols, []);
  }
});

// Bekçi: bu davranış onarımdan önce de doğruydu (iddia: \U+XXXX olduğu gibi kalıyor)
test('DWG R2000 ve DXF: Türkçe harfli resim yolu, dış başvuru yolu ve blok adı okununca aynıdır', async () => {
  const img = 'D:\\Şantiye\\ışık İğne.png', xr = '.\\Şantiye\\Kat_Planı ğİ.dwg', name = 'KAT_ŞĞİı';
  const d = docOf(makeImage({ path: img, key: 'ışık İğne', w: 64, h: 48, x: 0, y: 0, width: 64, rotation: 0, props: { layer: '0', colorIndex: 256 } }));
  d.blocks.set(name, { name, basePoint: P(0, 0), entities: [], _xref: { path: xr, file: 'Kat_Planı ğİ.dwg', overlay: false, status: 'unresolved' } });
  d.addEntities('x', [{ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: P(0, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  const dwg = writeDwgFromDxf(writeDxf2004(d, DWG_DXF_OPTS), { lib: env.lib, backend: 'js' }).bytes;
  for (const [n, q] of [['DWG R2000', open(dwg, 'a.dwg')], ['DXF 2004', open(writeDxf2004(d))]]) {
    assert.ok(all(q).some((e) => JSON.stringify(e).includes(JSON.stringify(img).slice(1, -1))), n + ': resim yolu');
    assert.equal(q.blocks.get(name)?._xref?.path, xr, n + ': dış başvuru yolu');
    assert.equal(all(q).find((e) => e.type === 'INSERT').name, name, n);
  }
});

const yay = (x = 0) => ({ type: 'DIMENSION', _native: true, _kind: 'arclen', layer: '0', colorIndex: 256, text: '', centerPoint: P(x, 0), firstPoint: P(x + 1000, 0), arcPoint: P(x, 1000), textPoint: P(x + 900, 900), radius: 1000, _dimTxt: 50, _dimAsz: 40 });
const arcs = (L) => L.filter((e) => e.type === 'DIMENSION' && e._kind === 'arclen');
const recs = (t) => t.split('\r\n').reduce((n, x, i, L) => n + (x === 'ARC_DIMENSION' && L[i - 1].trim() === '0'), 0);

test('DXF kaynak yaması: yay uzunluğu ölçüsü her kayıtta çoğalmaz; silinen geri gelmez, taşınan tek kalır', () => {
  for (const version of ['AC1018', 'AC1032']) {
    const src = docOf(yay(), yay(5000));
    src.layouts = [{ name: 'Pafta-Ğ', tab: 1, min: P(0, 0), max: P(420, 297), entities: [yay(9000)], viewports: [] }];
    const first = writeDxf2004(src, { version });
    let t = first;
    for (let i = 0; i < 3; i++) {
      const d = open(t);
      assert.equal(arcs(all(d)).length, 2, version); assert.equal(arcs(d.layouts.find((L) => L.name === 'Pafta-Ğ').entities).length, 1, version);
      t = writeDxf2004(d, { version });
      assert.equal(lastPatchReport.mode, 'patch'); assert.equal(recs(t), 3, `${version} tur ${i}`);
    }
    const s = open(first);
    s.deleteIds('sil', [[...s.items.values()].find((i) => i.e._kind === 'arclen').id]);
    t = writeDxf2004(s, { version });
    assert.equal(recs(t), 2, 'silinen'); assert.equal(arcs(all(open(t))).length, 1); assert.equal(lastPatchReport.blocksDropped, 1);
    const m = open(first), it = [...m.items.values()].find((i) => i.e._kind === 'arclen'), x = it.e.centerPoint.x;
    m.transformIds('taşı', [it.id], translate(0, 77));
    t = writeDxf2004(m, { version });
    assert.equal(recs(t), 3, 'taşınan');
    assert.deepEqual(arcs(all(open(t))).map((e) => [e.centerPoint.x, e.centerPoint.y]).sort((a, b) => a[0] - b[0]), [[0, x === 0 ? 77 : 0], [5000, x === 0 ? 0 : 77]]);
  }
});

test('DWG R2000 (LibreDWG yazıcısı): Türkçe harfli, boşluklu ve küçük harfli öznitelik etiketi kaybolmaz', async () => {
  const tags = ['AÇIKLAMA', 'GÜÇ', 'ŞĞİı', 'A B', 'küçük', 'NO.1', 'DUZ_1'];
  const how = [{}, { rotation: 0.7 }, { halign: 1, valign: 2, endPoint: P(3, 3) }, { obliqueAngle: 0.2, xScale: 0.8 }, { textHeight: 2.5, startPoint: P(-1234.5678, 1e6 / 3) }, { extrusionDirection: P(0, 0, -1) }, {}];
  const txt = (i) => ({ text: 'değer ' + i, startPoint: P(0, i), textHeight: 1, ...how[i] });
  const d = new CadDocument();
  d.blocks.set('PRİZ', { name: 'PRİZ', basePoint: P(0, 0), entities: tags.map((tag, i) => ({ type: 'ATTDEF', layer: '0', colorIndex: i ? 256 : 10, tag, prompt: 'Soru ş' + i, flags: i % 2, text: txt(i) })) });
  d.addEntities('x', [{ type: 'INSERT', layer: '0', colorIndex: 256, name: 'PRİZ', insertionPoint: P(0, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0,
    attribs: tags.map((tag, i) => ({ type: 'ATTRIB', layer: '0', colorIndex: i ? 256 : 10, tag, flags: i % 2, text: txt(i) })) }]);
  const r = writeDwgFromDxf(writeDxf2004(d, DWG_DXF_OPTS), { lib: env.lib, fork: await env.newFork(), backend: 'wasm' });
  assert.equal(r.writer, 'libredwg-wasm'); assert.ok(r.check.ok); assert.deepEqual(r.notes.filter((n) => /etiket/.test(n)), []);
  const q = open(r.bytes, 'a.dwg'), at = all(q).find((e) => e.type === 'INSERT').attribs, df = q.blocks.get('PRİZ').entities;
  assert.deepEqual(at.map((a) => a.tag), tags); assert.deepEqual(df.map((a) => a.tag), tags);
  assert.deepEqual(at.map((a) => a.text.text), tags.map((_, i) => 'değer ' + i)); assert.deepEqual(df.map((a) => a.prompt), tags.map((_, i) => 'Soru ş' + i));
  near(at[4].text.startPoint.x, -1234.5678, 'yer'); near(at[1].text.rotation, 0.7, 'açı');
});

test('R12: dolu dörtgenin ve noktanın kalınlığı yazılır; kalınlıksız nesnede kod yoktur', () => {
  const s = (o) => ({ type: 'SOLID', layer: '0', colorIndex: 256, corner1: P(0, 0), corner2: P(10, 0), corner3: P(0, 10), corner4: P(10, 10), ...o });
  const p = (o) => ({ type: 'POINT', layer: '0', colorIndex: 256, position: P(3, 4), ...o });
  const q = all(open(writeDxf(docOf(s({ thickness: 30 }), p({ thickness: 7 })))));
  assert.deepEqual(q.map((e) => [e.type, e.thickness]), [['SOLID', 30], ['POINT', 7]]);
  assert.ok(!writeDxf(docOf(s(), p())).split('\r\n').some((x, i) => !(i % 2) && x.trim() === '39'));
});
