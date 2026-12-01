// İnceleme düzeltmeleri (2d-L4 GLDF + L3D): çoklu ışık yayanda Φ = ana ışık yayan akısı; yoğun ışık yayan yüzeylerin sınırı
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { setHost } from '../src/ext-api.js';
import '../src/ext/photometry.js';
import { importVariants } from '../src/ext/gldf.js';
import { readGldf, resolveVariant, gldfMeta } from '../src/light/gldf.js';
import { typesFromLibrary } from '../src/light/phfile.js';
import { l3dToRecord, unpackMesh, packedChars, MAX_STORED_EMISSIVE_TRIS } from '../src/light/l3d.js';
import { productXml, l3dBytes, isoLdt, spotIes, structureXml } from './gldf-fixtures.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);

/** v1'de sensör yerine Combined acil ışık yayanı (em2, 2000 lm) olan sentetik kap */
function multiEmitterGldf() {
  const xml = productXml().replace('<EmitterReference emitterId="em3"/>', '<EmitterReference emitterId="em2"/>');
  return zipSync({
    'product.xml': strToU8(xml),
    'ldc/panel.ldt': strToU8(isoLdt()),
    'ldc/acil.ies': strToU8(spotIes()),
    'geo/panel.l3d': l3dBytes(),
    'sensor/pir.ldt': strToU8('sentetik sensör verisi'),
  });
}

function setup() {
  const project = { ext: {} };
  setHost({
    app: { inLayout: false, message() {} }, editor: {}, h: () => ({}), toast() {}, fmt: (v, d = 2) => (+v).toFixed(d),
    project: () => project, saveProject() {}, unitMm: () => 1,
  });
  return project;
}

test('çoklu ışık yayan: Φ olarak ana ışık yayanın akısı kullanılır, toplam yalnız bilgi', () => {
  const project = setup();
  const M = readGldf(multiEmitterGldf());
  const r = resolveVariant(M, 'v1');
  assert.deepEqual(r.emitters.map((e) => [e.emitterId, e.flux]), [['em1', 3600], ['em2', 2000]]);
  assert.equal(r.flux, 5600); // toplam (bilgi)
  assert.equal(r.mainFlux, 3600);
  assert.equal(r.mainEmitterId, 'em1');
  assert.equal(r.photometry.name, 'panel.ldt');
  const meta = gldfMeta(M, r);
  assert.equal(meta.flux, 5600);
  assert.equal(meta.mainFlux, 3600);
  const res = importVariants(M, ['v1'], { useRatedFlux: true });
  assert.equal(res.added.length, 1);
  const t = project.ext.photometry.types[0];
  assert.equal(t.phi, 3600);
  const { types, errors } = typesFromLibrary(JSON.parse(JSON.stringify(project.ext.photometry)));
  assert.deepEqual(errors, []);
  near(types[0].fluxScale, 3600 / 3000, 1e-9); // ana LDT akısı 3000 lm → ölçek 1,2 (toplamla 1,867 olurdu)
});

/** n × n dörtgen düz ızgara (m): 2·n² üçgen */
function gridObj(n) {
  const L = ['o izgara'];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) L.push(`v ${(i / n).toFixed(5)} ${(j / n).toFixed(5)} 0`);
  const id = (i, j) => j * (n + 1) + i + 1;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) L.push(`f ${id(i, j)} ${id(i + 1, j)} ${id(i + 1, j + 1)} ${id(i, j + 1)}`);
  return L.join('\n') + '\n';
}

test('yoğun ışık yayan yüzeyler sınırlıdır: tüm yüzleri atanmış 180 000 üçgenli ağ küçük saklanır', () => {
  const n = 300;
  const sx = structureXml({ units: 'm' })
    .replace('<FaceAssignment faceIndex="0"/>', `<FaceRangeAssignment faceIndexBegin="0" faceIndexEnd="${n * n - 1}"/>`);
  const bytes = zipSync({ 'structure.xml': strToU8(sx), 'govde/box.obj': strToU8(gridObj(n)) });
  const r = l3dToRecord(bytes);
  assert.equal(r.mesh.triCount, 2 * n * n);
  assert.equal(r.mesh.emissive.length / 9, 2 * n * n);
  assert.equal(r.rec.simplified, true);
  assert.equal(r.rec.emissiveSimplified, true);
  assert.equal(r.rec.emissiveTriCount, 2 * n * n);
  assert.ok(r.rec.e.length < 5000, `ışık yayan kaydı ${r.rec.e.length} karakter`);
  assert.ok(packedChars(r.rec) < 10000);
  assert.ok(r.warnings.some((w) => w.includes('Işık yayan yüzeyler') && w.includes(String(MAX_STORED_EMISSIVE_TRIS))));
  const back = unpackMesh(JSON.parse(JSON.stringify(r.rec)));
  assert.equal(back.emissive.length, 12 * 9);
  // kutu ışık yayan alanı kapsar (0…1 m, z = 0)
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < back.emissive.length; i += 3) { mn = Math.min(mn, back.emissive[i]); mx = Math.max(mx, back.emissive[i]); }
  near(mn, 0, 1e-4); near(mx, 1, 1e-4);
});

test('küçük ağda ışık yayan yüzeyler tam ayrıntıda kalır', () => {
  const r = l3dToRecord(l3dBytes());
  assert.equal(r.rec.emissiveSimplified, undefined);
  assert.equal(unpackMesh(r.rec).emissive.length, r.mesh.emissive.length);
});
