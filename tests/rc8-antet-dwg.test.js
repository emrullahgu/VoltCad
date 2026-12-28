// rc.8 deneme: DWGPROPS değeri yazılıyken kaydedilen dosya başka adla / bilgisayarda açılınca antetin ilk yazısı bilinir; açılış alan kaydını
// değiştirmez, bu yüzden 'DWG (özgün sürüm)' yeni çizgiyi kabul eder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { CadDocument } from '../src/document.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { snapshotDoc, planInplace } from '../src/dwg/inplace/plan.js';
import { updateAllFields, fieldEnv } from '../src/fields.js';
import { world, sleep } from './_sekme-world.js';

const env = await createEnv(); // eklentiler programdaki sırayla yüklenir
const enc = (s) => new TextEncoder().encode(s);
let base = {}; fieldEnv.base = () => base; // yazım da aynı bilgiyi okur
const run = (d, project, event = 'manual') => { base = { file: { name: 'x.dwg' }, project: project ? { project } : {}, custom: {} }; updateAllFields(d, { event }); };
const text = (d) => [...d.items.values()].map((i) => i.e).find((e) => e.type === 'TEXT').text;
const T = (o) => ({ type: 'TEXT', layer: '0', colorIndex: 256, startPoint: { x: 0, y: 0 }, textHeight: 2, rotation: 0, ...o });
const src = (o) => { const d = new CadDocument(); d.addEntities('x', [T({ text: 'ILK AD', _fld: '%<PROJE>%', _fldv: 'ILK AD', ...o })]); return openDocument(env, 'a.dxf', enc(writeDxf2004(d, { version: 'AC1032' }))).doc; };
const dwg = (d) => openDocument(env, 'b.dwg', writeDwgFromDxf(writeDxf2004(d, DWG_DXF_OPTS), { lib: env.lib, backend: 'js', dwgType: 0 }).bytes).doc;
const dxf = (d) => openDocument(env, 'b.dxf', enc(writeDxf2004(d, { version: 'AC1032' }))).doc;

for (const [name, again] of [['DWG R2000', dwg], ['adı değişen DXF', dxf]]) test(`${name}: girilip silinen değerden sonra dosyanın ilk yazısı döner`, () => {
  const a = src(); run(a, '', 'open'); run(a, 'YENI PROJE X'); assert.equal(text(a), 'YENI PROJE X');
  const b = again(a); run(b, 'YENI PROJE X', 'open'); assert.equal(text(b), 'YENI PROJE X'); // proje bilgisi bu bilgisayarda saklı (aşağıdaki test)
  run(b, 'BASKA'); assert.equal(text(b), 'BASKA'); run(b, ''); assert.equal(text(b), 'ILK AD');
});
test('dosyada ilk yazı saklı değilse görünen yazı ilk yazıdır', () => {
  const a = src(); run(a, '', 'open'); run(a, 'Q'); run(a, ''); assert.equal(text(a), 'ILK AD');
});
test('DWGPROPS değeriyle yazılmış DWG: açılış imzayı değiştirmez, yeni çizgi yerinde yazılır', () => {
  const a = src(); run(a, '', 'open'); run(a, 'BASKA AD');
  const d = dwg(a), snap = snapshotDoc(d, { version: 'AC1015', layers: [...d.layers.values()].map((l) => ({ name: l.name, handle: l.handle || '10' })) });
  run(d, '', 'open');
  assert.equal(snapshotDoc(d, { version: 'AC1015' }).rest, snap.rest);
  d.addEntities('çizgi', [{ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 5, y: 5, z: 0 } }]);
  const p = planInplace(d, snap);
  assert.deepEqual(p.reasons || [], []); assert.ok(p.ok);
});
test('kopyanın proje bilgisi de bu bilgisayarda saklanır: DWG R2000 açılınca DWGPROPS doludur, açık çizimin kaydı ve sahibi değişmez', async () => {
  const w = world(); await w.open('a.dxf', 'C:/a.dxf'); await sleep(5);
  w.project.meta = { project: 'YENI PROJE X' }; w.tabs.projectChanged(); w.tabs.keepProject();
  w.tabs.keepCopy('D:\\is\\a_r2000.dwg');
  await w.open('a_r2000.dwg', 'D:/is/a_r2000.dwg'); assert.equal(w.project.meta?.project, 'YENI PROJE X');
  w.tabs.keepCopy('a.dxf'); // tarayıcı: yol yok, ad başka dosyanın olabilir
});
