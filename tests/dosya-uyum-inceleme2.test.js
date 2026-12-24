// Dosya uyumu, ikinci bağımsız inceleme: R2018 gömülü nesneli MTEXT, tutamaçsız R12, DWG R2000 köşe / öznitelik zinciri ve ACIS metni,
// aynalanan elips tarama kenarı, uydurma teğeti, yamada ham kopyanın çizim sırası, köşe sözlüğü kaybının raporu
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEnv, openDocument, SAVERS } from './roundtrip/harness.js';
import { CadDocument, transformEntity } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { freshIdentity } from '../src/dxfident.js';
import { reverseEntity } from '../src/modify2.js';
import { tess, I, apply } from '../src/geometry.js';
import { saveReport } from '../src/lossreport.js';
import { patchUnchanged, lastPatchReport } from '../src/dxf/patchwriter.js';
import { prepareDxfForDwg, fixChains, parseDxfPairs, dxfRecords } from '../src/dwg/forkprep.js';
import { zengin } from './fixtures/dosya-uyum.mjs';
import { recsOf, textOf, typ, g, hOf, ownOf, audit } from './fixtures/uyum3.mjs';

const env = await createEnv();
const quiet = (f) => { const l = console.log, w = console.warn; console.log = console.warn = () => {}; const son = () => { console.log = l; console.warn = w; }; let r; try { r = f(); } catch (e) { son(); throw e; } if (r?.then) return r.finally(son); son(); return r; };
const openB = (b, n) => quiet(() => openDocument(env, n, b)).doc;
const open = (t) => openB(new TextEncoder().encode(t), 'k.dxf');
const save = (d, o) => quiet(() => writeDxf2004(d, o));
const sample = (f) => fs.readFileSync(new URL(`../samples/${f}`, import.meta.url), 'utf8').replace(/�/g, 'x');
const base = () => {
  const d = new CadDocument();
  d.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 0 } }]);
  d.layouts = [{ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [] }]; d.reindex();
  return save(d);
};
const B = base(), Z = zengin(B);
const H = (e) => String(e.handle).toUpperCase();
const byH = (d, h) => [...d.items.values()].map((i) => i.e).find((e) => H(e) === h);
const degis = (d, h, f) => { const ch = []; for (const [id, it] of d.items) if ([h].flat().includes(H(it.e))) { const x = structuredClone(it.e); ch.push({ id, before: it.e, after: f(x) || x }); } d.commit('değiştir', ch); };
const DWG = SAVERS.filter((s) => s.id === 'dwg2000-js' || (s.id === 'dwg2000-wasm' && env.hasFork));
const dwg = async (d, s) => openB(await quiet(async () => s.save({ env, doc: d })), 'k.dwg');

test('R2018 DXF: MTEXT ve özniteliğin gömülü nesnesi (101) yazının konumunu, boyunu, genişliğini bozmaz; yitecek sütun raporda', () => {
  const z = zengin(B, { ver: 'AC1032' }), R = recsOf(z.txt), of = (h) => R.find((r) => hOf(r) === h);
  // AutoCAD 2018: 10 yazı yönü, 11 ekleme noktası, 40 genişlik, 41 yükseklik, 42/43 kapladığı alan, 71 sütun türü…
  of(z.H.mt).push([101, 'Embedded Object'], [70, '1'], [10, '0.8'], [20, '0.6'], [30, '0.0'], [11, '100.0'], [21, '20.0'], [31, '1.0'], [40, '50.0'], [41, '20.0'], [42, '110.0'], [43, '20.0'], [71, '1'], [72, '2'], [44, '50.0'], [45, '10.0'], [73, '0'], [74, '0'], [46, '20.0'], [1001, 'YABANCI'], [1000, 'x']);
  of(z.H.mtE).push([101, 'Embedded Object'], [70, '1'], [10, '1.0'], [20, '0.0'], [30, '0.0'], [11, '100.0'], [21, '40.0'], [31, '1.0'], [40, '50.0'], [41, '0.0'], [42, '9.0'], [43, '3.0'], [71, '0'], [72, '1'], [44, '0.0'], [45, '0.0'], [73, '0'], [74, '0']);
  of(z.H.atr).push([101, 'Embedded Object'], [10, '777.0'], [20, '888.0'], [30, '0.0'], [40, '33.0'], [1, 'BIR\\PIKI']);
  const src = textOf(R.flat()), d = open(src), m = byH(d, z.H.mt), n = byH(d, z.H.mtE), a = byH(d, z.H.insA).attribs[0];
  assert.deepEqual([m.insertionPoint, m.textHeight, m.rectWidth, m.attachmentPoint], [{ x: 100, y: 20, z: 1 }, 2.5, 50, 5]);
  assert.deepEqual(m._pass.xd, [[1001, 'YABANCI'], [1000, 'x']]);
  assert.deepEqual([n.insertionPoint, n.textHeight, n.rectWidth, n.columnType || 0], [{ x: 100, y: 40, z: 1 }, 2.5, 50, 0]);
  assert.deepEqual([a.text.startPoint.x, a.text.textHeight, a.text.text], [200, 2.5, 'K-1']);
  assert.equal(save(d), src, 'dokunulmayan dosyada gömülü nesne kalır');
  const rap = () => saveReport(d, { patch: true, keep: patchUnchanged(d) }).converted;
  assert.deepEqual(rap(), {});
  assert.deepEqual(saveReport(d, { patch: false }).converted, { MTEXT: 1, ATTRIB: 1 });
  degis(d, [z.H.mt, z.H.mtE, z.H.insA], (x) => { transformEntity(x, [1, 0, 0, 1, 7, 0]); });
  assert.deepEqual(rap(), { MTEXT: 1, ATTRIB: 1 });
  assert.equal(byH(open(save(d)), z.H.mt).insertionPoint.x, 107);
});

test('tutamaçsız R12 DXF: kalınlık, SOLID kotu ve ATTDEF öntanımlı değeri türün sırasından eşlenir', () => {
  const L = (y, th, ps) => ['0', 'LINE', ...(ps ? ['67', '1'] : []), '8', '0', ...(th ? ['39', th] : []), '10', '0', '20', y, '30', '0', '11', '5', '21', y, '31', '0'];
  const S = (z, th) => ['0', 'SOLID', '8', '0', '39', th, ...[[0, 0], [5, 0], [0, 5], [5, 5]].flatMap(([x, y], k) => [`1${k}`, x, `2${k}`, y, `3${k}`, z])];
  const A = (t, v) => ['0', 'ATTDEF', '8', '0', '10', '0', '20', '0', '30', '0', '40', '2', '1', v, '3', 'soru', '2', t, '70', '0'];
  const t = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '0', 'ENDSEC', '0', 'SECTION', '2', 'BLOCKS', '0', 'BLOCK', '8', '0', '2', 'B1', '70', '2', '10', '0', '20', '0', '30', '0', '3', 'B1',
    '0', 'CIRCLE', '8', '0', '39', '7', '10', '1', '20', '1', '30', '2', '40', '3', ...A('E1', 'BIR'), ...A('E2', 'IKI'), '0', 'ENDBLK', '8', '0', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES', ...L('0', '4'), ...L('1'), ...S('9', '2'), ...L('3', '8', true), ...S('6', '3'), ...L('2', '5'), '0', 'ENDSEC', '0', 'EOF'].join('\r\n') + '\r\n';
  const d = open(t), e = [...d.items.values()].map((i) => i.e), b = d.blocks.get('B1').entities;
  assert.deepEqual(e.filter((x) => x.type === 'LINE').map((x) => [x.startPoint.y, x.thickness]).filter(([y]) => y !== 3), [[0, 4], [1, undefined], [2, 5]]);
  assert.deepEqual(e.filter((x) => x.type === 'SOLID').map((x) => [x.corner1.z, x.corner4.z, x.thickness]), [[9, 9, 2], [6, 6, 3]]);
  assert.equal(b.find((x) => x.type === 'CIRCLE').thickness, 7);
  assert.deepEqual(b.filter((x) => x.type === 'ATTDEF').map((x) => x.text.text), ['BIR', 'IKI']);
});

for (const s of DWG) test(`DWG R2000 (${s.id}): köşe sözlüğü, eklenen ya da ters çevrilen köşe ve öznitelik yitmez`, async () => {
  const xyz = (e) => e.vertices.map((v) => [v.x, v.y, v.z]), bekle = [[0, 0, 1], [10, 0, 2], [10, 10, 3]], kose = async (f) => { const d = open(Z.txt); degis(d, Z.H.pl3, f); return xyz(byH(await dwg(d, s), Z.H.pl3)); };
  assert.deepEqual(xyz(byH(await dwg(open(Z.txt), s), Z.H.pl3)), bekle, 'köşenin uzantı sözlüğü arada');
  assert.deepEqual(await kose((e) => { e.vertices.splice(1, 0, { x: 5, y: 5, z: 5, flag: 32 }); }), [bekle[0], [5, 5, 5], bekle[1], bekle[2]]);
  assert.deepEqual(await kose((e) => reverseEntity(e)), [...bekle].reverse());
  const d = open(Z.txt);
  degis(d, Z.H.insA, (e) => { for (const [t, h] of [['B2', 'F01'], ['C3', 'E01']]) { const a = structuredClone(e.attribs[0]); a.tag = t; a.handle = h; delete a._pass; e.attribs.push(a); } });
  assert.deepEqual(byH(await dwg(d, s), Z.H.insA).attribs.map((a) => a.tag), ['KOD', 'B2', 'C3']);
});

test('fixChains: ardışık zincire dokunmaz, bozuk zinciri başvurularıyla birlikte numaralar', () => {
  const V = (h) => [[0, 'VERTEX'], [5, h], [330, '40']], P = (hs, own) => [[9, '$HANDSEED'], [5, '60'], [0, 'POLYLINE'], [5, '40'], ...hs.flatMap(V), [0, 'SEQEND'], [5, '45'], [330, '40'], [0, 'DICTIONARY'], [5, '50'], [330, own]];
  const a = P(['41', '42'], '42'), a0 = structuredClone(a);
  assert.equal(fixChains(a), 0); assert.deepEqual(a, a0);
  const b = P(['41', '58'], '58');
  assert.equal(fixChains(b), 1);
  const R = dxfRecords(b); assert.deepEqual(R.map((r) => r.handle), ['40', '100', '101', '102', '50']);
  assert.equal(b.at(-1)[1], '101', 'sözlüğün sahibi yeni tutamacı izler');
  assert.equal(b[1][1], '103');
});

test('DWG R2000: ACIS metni kaynakla aynı yazılır ("A" harfinden sonra boşluk girmez, sonu kesilmez)', async () => {
  const src = openB(new Uint8Array(fs.readFileSync(new URL('../samples/example_2000.dwg', import.meta.url))), 'k.dwg');
  const P = parseDxfPairs(prepareDxfForDwg(save(src, { mleaderNative: false, patch: false, dwg: true, proxyBlock: true })).text);
  for (const r of dxfRecords(P)) if (r.type === '3DSOLID' || r.type === 'REGION') assert.ok(!P.slice(r.s, r.e).some((p) => (p[0] === 1 || p[0] === 3) && p[1].includes('^ ')));
  const s = DWG.find((x) => x.id === 'dwg2000-wasm');
  if (!s) return;
  const out = await dwg(src, s);
  for (const h of ['2E1', '176', '37D']) assert.equal(byH(out, h)._pass.sat, byH(src, h)._pass.sat, h);
});

test('aynalanan taramanın elips yayı kenarı doğru yarıda kalır (saat yönü ve tersi)', () => {
  const pts = (e) => { const o = []; tess(e, { m: I, layer: null, color: null, blocks: new Map(), depth: 0 }, o); const r = o.find((p) => p.t === 'fill').rings[0], q = []; for (let i = 0; i < r.length; i += 2) q.push([r[i], r[i + 1]]); return q; };
  const far = (A, C) => Math.max(...A.map((a) => Math.min(...C.map((c) => Math.hypot(a[0] - c[0], a[1] - c[1])))));
  for (const ccw of [true, false]) for (const m of [[-1, 0, 0, 1, 30, 0], [Math.cos(1), Math.sin(1), Math.sin(1), -Math.cos(1), 5, 5]]) {
    const k = ccw ? 1 : -1, e = { type: 'HATCH', layer: '0', solidFill: 1, patternName: 'SOLID', hatchStyle: 0, boundaryPaths: [{ boundaryPathTypeFlag: 1, edges: [{ type: 3, center: { x: 20, y: 0 }, end: { x: 8, y: 3 }, lengthOfMinorAxis: 3.4, startAngle: k * 0.4, endAngle: k * 2.4, isCCW: ccw }] }] };
    const A = pts(e).map((p) => apply(m, ...p)), x = structuredClone(e); transformEntity(x, m);
    const C = pts(x); assert.ok(far(A, C) < 1e-6 && far(C, A) < 1e-6, `${ccw} ${m}: ${far(A, C)}`);
  }
});

test('eğri uydurmalı 2B çizgi: köşenin teğet yönü (50) döndürme, ayna ve ters çevirmeyi izler', () => {
  const R = recsOf(Z.txt), v = R.find((r) => hOf(r) === Z.H.pl2V0), pl = R.find((r) => hOf(r) === ownOf(v)), k = v.findIndex((p) => p[0] === 70);
  pl.find((p) => p[0] === 70)[1] = '2'; v[k][1] = '2'; v.splice(k + 1, 0, [50, '30.0']);
  const d = open(textOf(R.flat())), aci = () => +(((+g(recsOf(save(d, { patch: false })).find((r) => hOf(r) === hOf(v)), 50)) % 360 + 360) % 360).toFixed(6);
  assert.equal(aci(), 30);
  const c = Math.SQRT1_2; degis(d, Z.H.pl2, (x) => { transformEntity(x, [c, c, -c, c, 0, 0]); }); assert.equal(aci(), 75);
  degis(d, Z.H.pl2, (x) => { transformEntity(x, [-1, 0, 0, 1, 0, 0]); }); assert.equal(aci(), 105);
  degis(d, Z.H.pl2, (x) => reverseEntity(x)); assert.equal(aci(), 285);
  d.undo(); d.undo(); d.undo(); assert.equal(aci(), 30);
});

test('yama: ham türdeki kopya (tolerans, ışık, ağ) çizim sırasındaki yerinde kalır', () => {
  const src = sample('example_2000.dxf'), d = open(src), es = [];
  for (const id of d.order) { const e = d.items.get(id).e; if (!/^(TOLERANCE|LIGHT|POLYLINE|ATTDEF|LINE|LWPOLYLINE)$/.test(e.type)) continue; const x = structuredClone(e); transformEntity(x, [1, 0, 0, 1, 900, 7]); freshIdentity(d, x); es.push(x); }
  es.sort((a, b) => (a.type === 'LWPOLYLINE') - (b.type === 'LWPOLYLINE')); // düz çizgiler hamların üstünde
  d.addEntities('kopya', es);
  const t = save(d), sira = (x) => x.order.map((i) => x.items.get(i).e).filter((e) => e.type !== 'ATTDEF' && e.type !== 'ACAD_TABLE').map(H);
  assert.equal(lastPatchReport.mode, 'patch');
  assert.deepEqual(sira(open(t)), sira(d));
  assert.deepEqual(audit(t, audit(src)), audit(src, audit(src)));
});

test('kayıp raporu: tam yazımda değişen çizginin köşe sözlüğü sayılır', () => {
  const d = open(Z.txt);
  assert.equal(saveReport(d, { patch: false }).xdict, 0);
  assert.match(save(d, { patch: false }), /kose sozlugu/);
  degis(d, Z.H.pl3, (x) => { transformEntity(x, [1, 0, 0, 1, 5, 0]); });
  assert.equal(saveReport(d, { patch: false }).xdict, 1);
  assert.doesNotMatch(save(d, { patch: false }), /kose sozlugu/);
  assert.match(save(d), /kose sozlugu/, 'yamada kaynaktaki sözlük kalır');
});
