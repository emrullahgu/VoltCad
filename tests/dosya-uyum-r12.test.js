// Dosya uyumu: DXF R12 kaydı çizgi tiplerini, $LTSCALE'i ve yazı stillerini taşır (src/dxf/r12tables.js); iki doğrulu açı ölçüsü DWG'den
// DXF'e doğru noktalarla geçer (src/dwg/nativeread.js); denetim MLINE köşelerini silmez (src/hygiene.js); ad değişiklikleri
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { writeDxf } from '../src/dxfwriter.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import * as PW from '../src/dxf/patchwriter.js';
import { CadDocument } from '../src/document.js';
import { auditEntity } from '../src/hygiene.js';
import { renameLayer } from '../src/laytools.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { audit } from './fixtures/uyum3.mjs';

const env = await createEnv();
const open = (t, n = 'k.dxf') => openDocument(env, n, typeof t === 'string' ? new TextEncoder().encode(t) : t).doc;
const file = (f) => fs.readFileSync(new URL('../samples/' + f, import.meta.url));
const SRC = file('example_2000.dxf').toString('utf8').replace(/\uFFFD/g, 'x');
const all = (d) => [...d.items.values()].map((i) => i.e);
const of = (d, h) => all(d).find((e) => String(e.handle).toUpperCase() === h);
const near = (p, q, m) => assert.ok(Math.hypot(p.x - q.x, p.y - q.y) < 1e-6, m + JSON.stringify([p, q]));

test('R12: çizgi tipi (katman + nesne + ölçek), $LTSCALE, yazı stili ve ATTDEF hizalaması yazılır', () => {
  const d = new CadDocument(), add = (e) => d.commit('x', [{ id: d.items.size + 1, before: null, after: e }]);
  const P = (x, y) => ({ x, y, z: 0 });
  d.ltscale = 0.5;
  d.ltypes.set('ÖZEL', { name: 'Özel', pattern: [3, -1, 0, -1], total: 5, desc: 'Özel _ .' });
  d.addLayer('EKSEN', '#ff0000', { lt: 'CENTER' });
  d.textStyles.set('KALIN', { name: 'Kalın', font: 'romans.shx', bigFont: '', widthFactor: 0.8, obliqueAngle: 0, fixedHeight: 0 });
  add({ type: 'LINE', layer: 'EKSEN', startPoint: P(0, 0), endPoint: P(9, 0) });
  add({ type: 'LINE', layer: '0', lineType: 'ÖZEL', startPoint: P(0, 1), endPoint: P(9, 1) });
  add({ type: 'LINE', layer: '0', lineType: 'DASHED', lineTypeScale: 0.5, startPoint: P(0, 2), endPoint: P(9, 2) });
  add({ type: 'LINE', layer: 'EKSEN', lineTypeScale: 2, startPoint: P(0, 3), endPoint: P(9, 3) });
  add({ type: 'LWPOLYLINE', layer: '0', lineType: 'HIDDEN', flag: 128, vertices: [P(0, 4), P(5, 4), P(5, 6)] });
  add({ type: 'ELLIPSE', layer: '0', lineType: 'DASHED', center: P(0, 9), majorAxisEndPoint: P(5, 0), axisRatio: 0.5, startAngle: 0, endAngle: Math.PI * 2 });
  add({ type: 'TEXT', layer: '0', styleName: 'Kalın', text: 'şalt', textHeight: 2, startPoint: P(0, 20) });
  const t = writeDxf(d), n = open(t), E = all(n), pat = (nm) => n.ltypes.get(nm.toUpperCase())?.pattern;
  assert.equal(n.ltscale, 0.5);
  assert.deepEqual(pat('Özel'), [3, -1, 0, -1]);
  assert.equal(n.layers.get('EKSEN').lt, 'CENTER');
  const L = E.filter((e) => e.type === 'LINE');
  assert.equal(String(L[1].lineType).toUpperCase(), 'ÖZEL');
  assert.deepEqual(pat(L[2].lineType), d.ltypes.get('DASHED').pattern.map((v) => v * 0.5));
  assert.deepEqual(pat(L[3].lineType), d.ltypes.get('CENTER').pattern.map((v) => v * 2));
  const pl = E.filter((e) => e.type === 'POLYLINE2D');
  assert.equal(pl[0].flag & 128, 128);
  assert.equal(pl[1].lineType, 'DASHED', 'patlatılan elips çizgi tipini korur');
  assert.equal(E.find((e) => e.type === 'TEXT').styleName, 'Kalın');
  assert.equal(n.textStyles.get('KALIN').font, 'romans.shx');
});

test('DWG → DXF: iki doğrulu açı ölçüsünün kol ucu (10) ile yay yeri (16) yer değiştirmez; R2000 DWG yazımı da korur', async (t) => {
  const g = (d) => { const e = of(d, '43B'); return [e.definitionPoint, e.centerPoint, e.arcPoint, e.subDefinitionPoint1, e.subDefinitionPoint2]; };
  const ref = g(open(SRC)), dwg = open(file('example_2000.dwg'), 'k.dwg');
  g(open(writeDxf2004(dwg))).forEach((p, i) => near(p, ref[i], 'DXF '));
  if (!env.hasFork) return t.skip('çatal WASM yok');
  const b = writeDwgFromDxf(writeDxf2004(open(SRC), DWG_DXF_OPTS), { lib: env.lib, fork: await env.newFork(), backend: 'wasm', dwgType: 0 }).bytes, n = open(b, 'k.dwg');
  g(n).forEach((p, i) => near(p, ref[i], 'DWG '));
  assert.equal(of(n, '4F1').text, of(open(SRC), '4F1').text, 'TOLERANCE satır sonu');
});

test('denetim: MLINE köşeleri {vertex} biçiminde, silinmez; gerçekten bozuk köşe silinir', () => {
  const ml = of(open(SRC), '75C'), r = auditEntity(ml);
  assert.equal(r.e, ml); assert.deepEqual(r.fixes, []);
  const bad = { type: 'LWPOLYLINE', layer: '0', vertices: [{ x: 0, y: 0 }, { x: NaN, y: 1 }, { x: 2, y: 2 }] };
  const q = auditEntity(bad); assert.equal(q.e ? q.e.vertices.length : 0, q.e ? 2 : 0);
});

const ctx = (d) => ({ model: d, active: d, ed: { currentLayer: '0', doc: d }, refresh() {}, docs: [] });
for (const [ad, o] of [['yama', {}], ['tam yazım', { patch: false }]]) {
  test(`katman yeniden adlandırma: ham ağın köşeleri ve \\U+ kaçışlı adlar izler (${ad})`, () => {
    const d = open(SRC);
    renameLayer(ctx(d), 'Tavolo 3', 'YENİ İŞ', 'x');
    const t = writeDxf2004(d, o), n = open(t);
    assert.deepEqual(audit(t, audit(SRC)), []);
    assert.ok(!n.layers.has('Tavolo 3'));
    assert.ok(![...n.layers.keys()].some((k) => k.includes('\\U+')));
    for (const h of ['176', '4E4', '399', '640']) assert.equal(of(n, h).layer, of(d, h).layer, h);
  });
}

test('yama: tabloda tanımsız katman yeniden adlandırılınca yüklenmeyen kayıtlar da yeni adı izler', () => {
  const src = file('layout_test.dxf').toString('utf8'), d = open(src);
  renameLayer(ctx(d), 'VIEWPORTS', 'PENCERE', 'x');
  const t = writeDxf2004(d); assert.equal(PW.lastPatchReport.mode, 'patch');
  assert.ok(!/\r?\nVIEWPORTS\r?\n/.test(t));
});

test('yama: yeni adlı blok yalnız ölçü okundan başvurulsa da tanımıyla yazılır; R2007+ dosyada ad tek biçimdedir', () => {
  const src = file('layout_test.dxf').toString('utf8'), d = open(src);
  for (const n of ['_ARCHTICK', '_CLOSEDFILLED', '_CLOSEDBLANK']) { const b = d.blocks.get(n); d.blocks.delete(n); d.blocks.set('OK_Ş' + n, { ...b, name: 'OK_Ş' + n }); }
  const t = writeDxf2004(d), n = open(t);
  assert.deepEqual(audit(t, audit(src)), []);
  for (const [k, b] of d.blocks) if (/^OK_/.test(k)) assert.equal(n.blocks.get(k)?.entities.length, b.entities.length, k);
});

test('DWG R2000: çoklu çizginin köşe genişlikleri ve SOLID kotu korunur; R2000\'de olmayan özellikler raporda', async (t) => {
  if (!env.hasFork) return t.skip('çatal WASM yok');
  const d = new CadDocument(), P = (x, y, o) => ({ x, y, ...o }), z = 4;
  const add = (e) => d.commit('x', [{ id: d.items.size + 1, before: null, after: { layer: '0', ...e } }]);
  add({ type: 'LWPOLYLINE', flag: 1, vertices: [P(0, 0, { startWidth: 1, endWidth: 2 }), P(5, 0, { startWidth: 2, endWidth: 0 }), P(5, 5)] });
  add({ type: 'LWPOLYLINE', flag: 0, constantWidth: 2, vertices: [P(0, 0), P(5, 0), P(5, 5)] });
  add({ type: 'SOLID', corner1: { x: 0, y: 0, z }, corner2: { x: 1, y: 0, z }, corner3: { x: 0, y: 1, z }, corner4: { x: 1, y: 1, z } });
  add({ type: 'LINE', _hex: '#123456', colorIndex: 256, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 9, y: 0, z: 0 } });
  const w = writeDwgFromDxf(writeDxf2004(d, DWG_DXF_OPTS), { lib: env.lib, fork: await env.newFork(), backend: 'wasm', dwgType: 0 });
  const E = all(open(w.bytes, 'k.dwg')), L = E.filter((e) => e.type === 'LWPOLYLINE');
  assert.deepEqual(L[0].vertices.map((v) => [v.startWidth, v.endWidth]), [[1, 2], [2, 0], [0, 0]]);
  assert.equal(L[1].constantWidth, 2);
  assert.equal(E.find((e) => e.type === 'SOLID').corner1.z, z);
  assert.ok(w.notes.some((n) => /gerçek rengi/.test(n)), JSON.stringify(w.notes));
  assert.ok(!w.notes.some((n) => /arka planı|gizli kenar/.test(n)));
});

test('Yalnız ENTITIES bölümü olan DXF: "0" katmanındaki nesneler her sürümde açılır, *Model_Space eklenince blok tanımları bozulmaz', () => {
  const L = (y, l = '0', h = null) => ['0', 'LINE', ...(h ? ['5', h, '100', 'AcDbEntity'] : []), '8', l, ...(h ? ['100', 'AcDbLine'] : []), '10', '0', '20', y, '30', '0', '11', '10', '21', y, '31', '0'];
  const sec = (n, ...b) => ['0', 'SECTION', '2', n, ...b.flat(), '0', 'ENDSEC'], ac = (...b) => openDocument(env, 'k.dxf', new TextEncoder().encode([...b.flat(), '0', 'EOF', ''].join('\n'))).doc;
  const blok = sec('BLOCKS', ['0', 'BLOCK', '8', '0', '2', 'K', '70', '0', '10', '0', '20', '0', '30', '0', '3', 'K'], L('1'), ['0', 'ENDBLK']);
  for (const ver of [null, 'AC1009', 'AC1015', 'AC1018', 'AC1021', 'AC1027', 'AC1032']) for (const h of [false, true]) for (const kat of ['0', 'DUVAR']) {
    const H = ver ? sec('HEADER', '9', '$ACADVER', '1', ver) : [], d = ac(H, sec('ENTITIES', L('0', kat, h && 'A1'), L('5', '0', h && 'A2')));
    assert.deepEqual([...d.items.values()].map((i) => [i.e.layer, i.e.startPoint.y]), [[kat, 0], ['0', 5]], `${ver} ${h} ${kat}`);
    assert.equal(ac(H, sec('BLOCKS'), sec('ENTITIES', L('0'))).items.size, 1, `${ver}: boş BLOCKS`);
  }
  const r12 = ac(blok, sec('ENTITIES', L('0'), L('5')));
  assert.equal(r12.items.size, 2); assert.equal(r12.blocks.get('K').entities.length, 1);
});
