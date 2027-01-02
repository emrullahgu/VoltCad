// Gemini görev 20: dosya kaydında kayıplar (yay ölçüsü DWG R2000, orijine hizalı yazı, kırıklı yarıçap, çift yönlü tarama)
import test from 'node:test';
import assert from 'node:assert/strict';
import './_diyalog.js';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDxf } from '../src/dxfwriter.js';
import { writeDwgFromDxf } from '../src/dwg/pipeline.js';

const env = await createEnv(), P = (x, y) => ({ x, y, z: 0 });
const ac = (b, ad = 'a.dxf') => openDocument(env, ad, typeof b === 'string' ? new TextEncoder().encode(b) : b).doc;
const cizim = (...e) => { const d = new CadDocument(); d.addEntities('t', e); return d; };
const nesneler = (d) => [...d.items.values()].map((i) => i.e);
const dwg = (d) => writeDwgFromDxf(writeDxf2004(d, { dwg: true }), { lib: env.lib, dwgType: 0, backend: 'js' });
const yay = () => ({ type: 'DIMENSION', _native: true, _kind: 'arclen', layer: '0', colorIndex: 256, text: '', centerPoint: P(50, 0), firstPoint: P(150, 0), arcPoint: P(50, 100), textPoint: P(140, 90), radius: 100, _dimTxt: 2.5, _prec: 2 });

test('DWG R2000: yay uzunluğu ölçüsü kendi çizgi ve yazısıyla yazılır, özdenetim sayar, VoltCAD yeniden açınca tek ölçüdür', () => {
  const r = dwg(cizim(yay())); assert.equal(r.report.skipped.ARC_DIMENSION, undefined); assert.equal(r.report.dimAsInsert, 1); assert.equal(r.check.ok, true, r.check.errors.join());
  const s = r.check.rows.find((x) => x.type === 'INSERT'); assert.deepEqual([s.source, s.actual], [1, 1]);
  const e = nesneler(ac(r.bytes, 'a.dwg')); assert.equal(e.length, 1, e.map((x) => x.type).join()); assert.equal(e[0]._kind, 'arclen');
});

const yazi = (x) => ({ type: 'TEXT', layer: '0', colorIndex: 256, text: 'Pano odası', startPoint: P(-9, -1.25), endPoint: P(x, 0), textHeight: 2.5, rotation: 0, xScale: 1, halign: 1, valign: 2 });
test('orijine hizalı yazı: dosyadaki 11 = (0,0) açılışta korunur, DXF R12 / 2004 / 2018 yazımında yerinde kalır', () => {
  const b = ac(writeDxf2004(cizim(yazi(1e-9))).replace(/\r?\n 11\r?\n1e-9\r?\n|\r?\n11\r?\n0\.000000001\r?\n/, (m) => m.replace(/1e-9|0\.000000001/, '0.0')));
  const e = nesneler(b)[0]; assert.ok(Math.abs(e.endPoint.x) < 1e-6 && e.endPoint.x !== 0, JSON.stringify(e.endPoint));
  for (const y of [writeDxf(b), writeDxf2004(b), writeDxf2004(b, { version: 'AC1032' }), writeDxf2004(b, { patch: false })]) { const k = nesneler(ac(y))[0]; assert.ok(Math.hypot(k.endPoint.x, k.endPoint.y) < 1e-6, JSON.stringify(k.endPoint)); }
});
test('hizalama noktası olmayan (0,0) yer tutucusu değişmez', () => {
  const e = { ...yazi(0), startPoint: P(500, 500), halign: 0, valign: 0 }; assert.deepEqual([0, 0], [nesneler(ac(writeDxf2004(cizim(e))))[0].endPoint?.x || 0, 0]);
});

test('kırıklı yarıçap: DXF 2004 / 2018 kaydı yeniden açılınca kırıklı kalır, sahte merkez ve kırık yeri korunur', () => {
  const j = { type: 'DIMENSION', _native: true, _kind: 'jog', layer: '0', colorIndex: 256, text: 'KIRIKLI <>', centerPoint: P(200, 0), arcPoint: P(300, 80), radius: Math.hypot(100, 80), _ovr: P(260, 65), _jogPt: P(270, 57), _dimTxt: 2.5, _prec: 2 };
  for (const version of ['AC1018', 'AC1032']) { const e = nesneler(ac(writeDxf2004(cizim(j), { version })))[0]; assert.equal(e._kind, 'jog'); assert.deepEqual([e._ovr.x, e._ovr.y, e._jogPt.x, e._jogPt.y], [260, 65, 270, 57]); assert.equal(e.text, 'KIRIKLI <>'); }
});

test('çift yönlü tarama (77): VoltCAD verisi olmayan dosyadan da okunur ve ikinci kayıtta kalır', () => {
  const h = { type: 'HATCH', layer: '0', colorIndex: 256, patternName: '_USER', patternType: 0, solidFill: 0, patternScale: 10, patternAngle: 0.5, patternDouble: true, definitionLines: [{ angle: 0.5, base: P(0, 0), offset: P(-4.8, 8.8), dashes: [] }, { angle: 0.5 + Math.PI / 2, base: P(0, 0), offset: P(-8.8, -4.8), dashes: [] }],
    boundaryPaths: [{ boundaryPathTypeFlag: 3, vertices: [P(0, 0), P(100, 0), P(100, 100), P(0, 100)] }] };
  const s = writeDxf2004(cizim(h)).replaceAll('_hatchOpt', '_baska'), b = ac(s), e = nesneler(b)[0];
  assert.equal(e.patternDouble, true); assert.match(writeDxf2004(b, { patch: false }), /\n *77\r?\n *1\r?\n/);
  assert.equal(nesneler(ac(writeDxf2004(cizim({ ...h, patternDouble: false })).replaceAll('_hatchOpt', '_baska')))[0].patternDouble, undefined);
  assert.equal(nesneler(ac(dwg(b).bytes, 'a.dwg'))[0].patternDouble, true);
});
