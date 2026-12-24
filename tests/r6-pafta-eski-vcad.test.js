// r6-pafta: önceki sürümün .vcad dosyasında pencere alanları ham durur (statusBitFlags, clippingBoundaryId, 51); açılışta modele çevrilir
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDxf, LN, VP, audit, recsOf, typ, g } from './fixtures/u2-10a.mjs';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { clipRing, vpLocked } from '../src/layout/vp.js';
import '../src/ext/uyum2a.js';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const clip = () => ({ type: 'LWPOLYLINE', layer: '0', uid: 'sinir1', flag: 1, vertices: [[60, 60], [140, 60], [100, 140]].map(([x, y]) => ({ x, y, bulge: 0 })) });
const native = (d) => JSON.parse(JSON.stringify(d.toNative()));
const load = (o) => { const d = new CadDocument(); d.loadNative(structuredClone(o), 'eski.vcad'); return d; };
const vpRecs = (d) => { const txt = writeDxf2004(d); audit(txt); return { txt, V: recsOf(txt).filter((r) => typ(r) === 'VIEWPORT').slice(1) }; };
function source() {
  const d = new CadDocument(); d._insert(LN(1));
  d.layouts = [{ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [LN(5), clip()], viewports: [{ ...VP(100), twistAngle: 30, locked: true }, { ...VP(250), off: true }, { ...VP(100), clipUid: 'sinir1' }] }];
  d.reindex();
  return openDxf(writeDxf2004(d));
}
/** Önceki sürümün yazdığı dosya: yeni alanlar yok, dosyadan okunan ham alanlar var */
function oldFile() {
  const o = native(source());
  for (const L of o.layouts) for (const v of L.viewports) for (const k of ['off', 'twistAngle', 'clipUid', 'uid']) delete v[k];
  return o;
}

test('eski .vcad: kapalı pencere DXF kaydında kapalı kalır (yalnız statusBitFlags varken)', () => {
  const d = new CadDocument(); d._insert(LN(1));
  d.layouts = [{ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [{ ...VP(100), statusBitFlags: 0x28060 }] }];
  const b = load(native(d));
  assert.equal(b.layouts[0].viewports[0].off, true);
  const { V } = vpRecs(b);
  assert.equal(Number(g(V[0], 90)), 0x28060); assert.equal(Number(g(V[0], 68)), 0);
});

test('eski .vcad: dönük, kapalı ve çokgen sınırlı pencereler tanınır; DXF kodları (90, 340, 51) korunur', () => {
  const b = load(oldFile()), L = b.layouts[0], [t, k, c] = L.viewports;
  near(t.twistAngle, 30); assert.ok(vpLocked(t) && !t.off);
  assert.equal(k.off, true); assert.ok(!c.off);
  assert.equal(c.clipUid, L.entities.find((e) => e.type === 'LWPOLYLINE').uid);
  assert.equal(clipRing(b.paperDoc(L), c)[0], 60);
  const { txt, V } = vpRecs(b), pl = recsOf(txt).find((r) => typ(r) === 'LWPOLYLINE');
  near(Number(g(V[0], 51)), 30); assert.ok(Number(g(V[0], 90)) & 0x4000);
  assert.ok(Number(g(V[1], 90)) & 0x20000); assert.equal(Number(g(V[1], 68)), 0);
  assert.ok(Number(g(V[2], 90)) & 0x10000); assert.equal(g(V[2], 340), g(pl, 5));
});

test('eski .vcad, x2 verisi yokken (DWG kaynağı): dönüklük viewTwistAngle (radyan), sınır clippingBoundaryId ile bulunur', () => {
  const o = oldFile(), P = o.layouts[0]; delete o.docExt;
  P.viewports[0].viewTwistAngle = Math.PI / 6;
  P.viewports[2].clippingBoundaryId = P.entities.find((e) => e.type === 'LWPOLYLINE').handle;
  const [t, k, c] = load(o).layouts[0].viewports;
  near(t.twistAngle, 30); assert.equal(k.off, true); assert.equal(c.clipUid, P.entities.find((e) => e.type === 'LWPOLYLINE').uid);
});

test('bu sürümün .vcad dosyası: açılan pencere, sıfırlanan dönüklük ve kaldırılan sınır ham alanlardan geri gelmez', () => {
  const d = source(), [t, k, c] = d.layouts[0].viewports;
  t.twistAngle = 0; k.off = false; c.clipUid = null;
  const b = load(native(d)), V = b.layouts[0].viewports;
  assert.equal(V[0].twistAngle, 0); assert.equal(V[1].off, false); assert.equal(V[2].clipUid, null);
  t.twistAngle = 45; near(load(native(d)).layouts[0].viewports[0].twistAngle, 45);
  const R = vpRecs(b).V;
  near(Number(g(R[0], 51)), 0); assert.ok(!(Number(g(R[1], 90)) & 0x20000)); assert.ok(!(Number(g(R[2], 90)) & 0x10000)); assert.ok(!g(R[2], 340));
});

test('bozuk x2 pencere kaydı .vcad açılışını düşürmez', () => {
  const o = oldFile(); for (const h of Object.keys(o.docExt.x2.vps)) o.docExt.x2.vps[h] = { body: [null, 5, [51]] };
  assert.equal(load(o).layouts[0].viewports.length, 3);
});
