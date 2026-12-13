// GESYERLES inceleme düzeltmeleri (2e-8): (1) yerleşim kimliği hiçbir zaman yeniden kullanılmaz — silinen kaydın çizimde kalan
// çıktısı yeni kaydın placeLayout() çağrısıyla silinmez; (2) güney yarıkürede varsayılan azimut ekvatora (kuzeye) bakar ve güneş
// tüm ölçüt saatlerinde dizinin arkasındaysa uyarı notu üretilir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { layoutArray, LAYOUT_DEFAULTS } from '../src/pv/layout.js';
import { shadingPitch } from '../src/pv/rowshade.js';

const ext = await import('../src/ext/pvlayout.js');

function setup({ unitMm = 1000 } = {}) {
  const doc = new CadDocument();
  const project = { list: [], ext: {} };
  const H = { get doc() { return doc; }, get modelDoc() { return doc; }, project: () => project, saveProject() {}, unitMm: () => unitMm, toast() {} };
  setHost(H);
  return { doc, project };
}
const rect = (x, y, w, d) => ({ boundary: [[x, y], [x + w, y], [x + w, y + d], [x, y + d]], obstacles: [], paths: [] });
const tagged = (doc, id) => doc.order.filter((k) => doc.items.get(k)?.e?.pvLayout === id);

test('silinen kaydın kimliği yeniden kullanılmaz; başka yerleşimin çizim çıktısı silinmez', () => {
  const { doc, project } = setup();
  const A = ext.newLayout(rect(0, 0, 30, 20));
  const B = ext.newLayout(rect(100, 0, 30, 20));
  assert.notEqual(A.id, B.id);
  ext.placeLayout(doc, A, 1);
  ext.placeLayout(doc, B, 1);
  const nB = tagged(doc, B.id).length;
  assert.ok(nB > 0);
  // 'Kaydı sil' davranışı: kayıt silinir, çizim çıktısı kalır
  const s = project.ext.pvlayout;
  s.layouts.splice(s.layouts.indexOf(B), 1);
  const C = ext.newLayout(rect(0, 100, 10, 10));
  assert.notEqual(C.id, B.id, 'yeni kayıt silinen kaydın kimliğini almamalı');
  assert.notEqual(C.id, A.id);
  const r = ext.placeLayout(doc, C, 1);
  assert.equal(r.removed, 0);
  assert.equal(tagged(doc, B.id).length, nB, 'B çıktısı yerinde kalmalı');
});

test('sayaç kalıcı: çizimde artık olmasa da kayıt silindikten sonra numara geri gitmez', () => {
  const { project } = setup();
  const A = ext.newLayout(rect(0, 0, 30, 20));
  const B = ext.newLayout(rect(100, 0, 30, 20));
  const s = project.ext.pvlayout;
  s.layouts.splice(s.layouts.indexOf(B), 1);
  const C = ext.newLayout(rect(0, 100, 10, 10));
  assert.ok(![A.id, B.id].includes(C.id));
  // eski (sayaçsız) proje: en büyük mevcut numaranın üstünden devam eder
  delete s.seq;
  const D = ext.newLayout(rect(0, 200, 10, 10));
  assert.ok(![A.id, B.id, C.id].includes(D.id));
});

test('güney yarıküre: yeni kayıtta azimut 0° (kuzeye), kuzeyde 180°', () => {
  assert.equal(ext.defaultAzimuth(-33), 0);
  assert.equal(ext.defaultAzimuth(39), 180);
  const { project } = setup();
  project.ext.pvlayout = { v: 1, layouts: [], cur: null, site: { lat: -33, lon: null, tz: 10 } };
  const L = ext.newLayout(rect(0, 0, 30, 20));
  assert.equal(L.prm.azimuth, 0);
  const r = ext.computeLayout(L, 1);
  assert.ok(r.layout.ok);
  assert.ok(r.layout.pitch.pitch > 5, `gölge ölçütü uygulanmalı (adım ${r.layout.pitch.pitch})`);
  assert.ok(!r.layout.pitch.shade.sunBehind);
});

test('güneş tüm ölçüt saatlerinde dizinin arkasında: uyarı notu (güney yarıküre, azimut 180)', () => {
  const prm = { ...LAYOUT_DEFAULTS, lat: -33, azimuth: 180, boundary: [[0, 0], [30, 0], [30, 20], [0, 20]], obstacles: [], paths: [], module: ext.SAMPLE_MODULE };
  const r = layoutArray(prm);
  assert.ok(r.ok);
  assert.ok(r.pitch.shade.sunBehind);
  assert.ok(r.notes.some((n) => /güneş dizinin arkasında/.test(n) && /azimut 0°/.test(n)), r.notes.join(' | '));
  // ekvatora bakan dizi uyarı vermez
  const ok = layoutArray({ ...prm, azimuth: 0 });
  assert.ok(!ok.pitch.shade.sunBehind);
  assert.ok(!ok.notes.some((n) => /güneş dizinin arkasında/.test(n)));
  assert.ok(ok.pitch.pitch > r.pitch.pitch);
  // kuzey yarıküre, güneye bakan dizi: uyarı yok
  const n = shadingPitch({ L: 3.46, tilt: 25, azimuth: 180, lat: 39 });
  assert.equal(n.sunBehind, false);
  assert.ok(!n.notes.some((x) => /arkasında/.test(x)));
  // azimut verilmezse yarıküreye göre varsayılır
  const d = shadingPitch({ L: 3.46, tilt: 25, lat: -33 });
  assert.equal(d.sunBehind, false);
});
