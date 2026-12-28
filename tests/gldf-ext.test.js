// GLDF eklentisi (src/ext/gldf.js): sahte ana makineyle içe aktarma, tip kitaplığına kayıt, saklama ve 3B yerleşim
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import '../src/ext/photometry.js';
import { importVariants, attachL3d, gldfPlacements, simpleMesh, importBytes, pruneGeoms, MAX_GEO_CHARS } from '../src/ext/gldf.js';
import { readGldf } from '../src/light/gldf.js';
import { typesFromLibrary } from '../src/light/phfile.js';
import { unpackMesh, applyPt } from '../src/light/l3d.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { gldfBytes, l3dBytes } from './gldf-fixtures.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
function el(tag, attrs = {}, ...kids) {
  return { tag, attrs, kids: kids.flat().filter((k) => k != null), checked: !!attrs.checked, disabled: !!attrs.disabled, value: attrs.value ?? '',
    append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); }, replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); } };
}
const text = (n) => (n == null ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : (n.kids || []).map(text).join(''));
function find(n, pred, out = []) { if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids || []) find(k, pred, out); } return out; }

function setup(ext = {}) {
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_ARMATUR_PANEL');
  const project = { ext };
  const msgs = [], dialogs = [];
  const H = {
    app: { inLayout: false, message: (m) => msgs.push(m) }, editor: { doc }, get doc() { return doc; }, get modelDoc() { return doc; },
    h: el, toast: (m, err) => msgs.push((err ? 'HATA ' : '') + m), fmt: (v, d = 2) => (+v).toFixed(d),
    openDlg: (build) => new Promise((resolve) => { const f = el('form'); dialogs.push({ f, resolve }); build(f, resolve, () => {}); }),
    project: () => project, saveProject() {}, unitMm: () => 1,
  };
  setHost(H);
  return { doc, H, project, msgs, dialogs };
}

test('komutlar, menü, dosya içe aktarıcıları ve 3B eklentisi kayıtlı', () => {
  for (const c of ['GLDFIMPORT', 'GLDFAL', 'GLDFICEAKTAR', 'GLDFİÇEAKTAR']) assert.equal(registry.commands[c], 'gldfImport');
  for (const c of ['L3DATTACH', 'L3DEKLE']) assert.equal(registry.commands[c], 'l3dAttach');
  for (const c of ['GLDFINFO', 'GLDFBILGI']) assert.equal(registry.commands[c], 'gldfInfo');
  assert.ok(registry.fileImporters.gldf && registry.fileImporters.l3d);
  assert.ok(registry.menu.some((m) => m.kbd === 'GLDFIMPORT'));
  assert.ok(registry.view3dAddons.length >= 1);
});

test('importVariants: tip kitaplığına kayıt (GLDF meta, ışık yayan alan L3D\'den, geometri sıkıştırılmış), FOTOMETRİ tipleri okur', () => {
  const { project } = setup();
  const M = readGldf(gldfBytes());
  const res = importVariants(M, ['v1', 'v2', 'v3'], { sourceName: 'ornek.gldf', useRatedFlux: true });
  assert.deepEqual(res.added.map((a) => [a.id, a.variant]), [['A', 'v1'], ['B', 'v2']]);
  assert.equal(res.errors.length, 1);
  assert.ok(res.errors[0].includes('v3'));
  const S = project.ext.photometry;
  assert.equal(S.types.length, 2);
  const [a, b] = S.types;
  assert.equal(a.name, 'Panel 600 840 (TR)');
  assert.equal(a.phi, 3600); // GLDF anma akısı
  assert.equal(b.phi, ''); // mutlak IES: kullanıcı Φ yok
  assert.equal(a.emitL, 0.58); assert.equal(a.emitW, 0.56); // L3D LEO
  assert.equal(b.emitL, 0.28); assert.equal(b.emitW, 0.08); // basit geometri yayıcı
  assert.equal(a.gldf.driver.interfaces[0], 'DALI-2');
  assert.equal(a.gldf.sensors.length, 1);
  assert.equal(b.gldf.emergency.behaviour, 'Combined');
  assert.equal(b.gldf.geometry.kind, 'simple');
  const h = a.gldf.geometry.hash;
  assert.ok(h && project.ext.gldf.geoms[h]);
  assert.equal(unpackMesh(project.ext.gldf.geoms[h]).emissive.length, 18);
  // proje verisi düz JSON (.vcad) — gidiş-dönüş sonrası aynı tipler
  const copy = JSON.parse(JSON.stringify(project.ext));
  const { types, errors } = typesFromLibrary(copy.photometry);
  assert.deepEqual(errors, []);
  assert.deepEqual(types.map((t) => t.id), ['A', 'B']);
  assert.equal(types[0].name, 'Panel 600 840 (TR)');
  near(types[0].fluxScale, 3600 / 3000, 1e-9);
  assert.equal(types[0].emitL, 0.58);
  // aynı kap yeniden eklenince fotometri ve geometri tekrar saklanmaz
  importVariants(M, ['v1'], {});
  assert.equal(Object.keys(project.ext.gldf.geoms).length, 1);
  assert.equal(Object.keys(S.files).length, 2);
  assert.equal(S.types[2].id, 'C');
  assert.equal(S.types[2].phi, '');
});

test('geometrisiz içe aktarma ve sınır; L3D bağlama ve kullanılmayan geometri temizliği', () => {
  const { project } = setup();
  const M = readGldf(gldfBytes());
  importVariants(M, ['v1'], { withGeometry: false });
  const S = project.ext.photometry;
  assert.equal(S.types[0].gldf.geometry.hash, null);
  assert.equal(S.types[0].emitL, ''); // L3D yok, basit yayıcı yok → dosyadan
  const g = attachL3d('A', l3dBytes({ joint: true }), 'spot.l3d');
  assert.equal(S.types[0].gldf.geometry.hash, g.hash);
  assert.equal(S.types[0].emitL, 0.58);
  const g2 = attachL3d('A', l3dBytes(), 'panel.l3d');
  assert.notEqual(g2.hash, g.hash);
  assert.equal(Object.keys(project.ext.gldf.geoms).length, 1); // eskisi temizlendi
  assert.throws(() => attachL3d('ZZ', l3dBytes()), /tipi yok/);
  S.types = [];
  assert.equal(pruneGeoms(), 1);
  assert.ok(MAX_GEO_CHARS > 100000);
});

test('3B yerleşim: armatür ARMATURTIPI ataması, montaj yüksekliği, dönüş; basit geometri ağı', () => {
  const { doc, project } = setup();
  importVariants(readGldf(gldfBytes()), ['v1', 'v2'], {});
  project.ext.photometry.params.Hm = 2.8;
  doc.addEntities('armatür', [
    { type: 'INSERT', layer: '0', name: 'VC_ARMATUR_PANEL', insertionPoint: { x: 1000, y: 2000, z: 0 }, xScale: 600, yScale: 600, zScale: 600, rotation: Math.PI / 2, _illum: { t: 'A' } },
    { type: 'INSERT', layer: '0', name: 'VC_ARMATUR_PANEL', insertionPoint: { x: 4000, y: 0, z: 0 }, xScale: 600, yScale: 600, zScale: 600, rotation: 0, _illum: { t: 'B', z: 3 } },
    { type: 'INSERT', layer: '0', name: 'VC_ARMATUR_PANEL', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 600, yScale: 600, zScale: 600, rotation: 0 }, // tipsiz: varsayılan yok (2 tip)
    { type: 'INSERT', layer: '0', name: 'BASKA_BLOK', insertionPoint: { x: 0, y: 0, z: 0 } }, // armatür değil
  ]);
  const pl = gldfPlacements(doc, 0.001);
  assert.equal(pl.length, 2);
  const A = pl.find((p) => p.typeId === 'A'), B = pl.find((p) => p.typeId === 'B');
  assert.ok(A.geoHash && !A.simple);
  // armatür +X (C0) 1 m → dünya +Y 1000 mm; montaj noktası 2,8 m
  const o = applyPt(A.M, 0, 0, 0); near(o[0], 1000, 1e-6); near(o[1], 2000, 1e-6); near(o[2], 2800, 1e-6);
  const x = applyPt(A.M, 1, 0, 0); near(x[0], 1000, 1e-6); near(x[1], 3000, 1e-6);
  assert.equal(B.geoHash, null);
  assert.equal(B.simple.shape.type, 'cuboid');
  near(applyPt(B.M, 0, 0, 0)[2], 3000, 1e-6);
  const sm = simpleMesh(B.simple);
  assert.equal(sm.parts[0].tris.length, 12 * 9);
  assert.equal(sm.emissive.length, 18);
  near(sm.emissive[2], -0.0405, 1e-9);
  assert.equal(simpleMesh(null), null);
  const cyl = simpleMesh({ shape: { type: 'cylinder', diameter: 100, height: 50 }, emitter: { type: 'circle', diameter: 80 } });
  assert.equal(cyl.emissive.length, 24 * 9);
  // gösterim kapalı olsa da yerleşim hesaplanır (eklenti show3d'yi denetler); boş belge
  assert.deepEqual(gldfPlacements(new CadDocument(), 0.001), []);
  assert.deepEqual(gldfPlacements(doc, 0), []);
});

test('3B eklentisi: sahneye grup ekler, gösterim kapalıyken eklemez, dispose temizler', async () => {
  const { doc, project } = setup();
  importVariants(readGldf(gldfBytes()), ['v1'], {});
  doc.addEntities('armatür', [{ type: 'INSERT', layer: '0', name: 'VC_ARMATUR_PANEL', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  const THREE = await import('three');
  const viewer = { doc, scene: new THREE.Scene(), render() {} };
  const addon = registry.view3dAddons.map((fn) => fn(viewer)).find((a) => a && a.onBuild && a.dispose);
  await addon.onBuild();
  const g = viewer.scene.children.find((c) => c.name === 'gldf-armatur');
  assert.ok(g);
  assert.equal(g.children.length, 2); // gövde + ışık yayan
  project.ext.gldf.show3d = false;
  await addon.onBuild();
  assert.equal(viewer.scene.children.find((c) => c.name === 'gldf-armatur'), undefined);
  project.ext.gldf.show3d = true;
  await addon.onBuild();
  addon.dispose();
  assert.equal(viewer.scene.children.length, 0);
});

test('importBytes: varyant diyaloğu, seçim ve ekleme; ZIP olmayan dosya hatası', async () => {
  const { dialogs, project, msgs } = setup();
  await assert.rejects(importBytes('x.gldf', new Uint8Array([1, 2, 3, 4])), /GLDF dosyası değil/);
  const p = importBytes('ornek.gldf', gldfBytes());
  await new Promise((r) => setTimeout(r, 0));
  const { f } = dialogs.at(-1);
  assert.ok(text(f).includes('3 varyant'));
  const cbs = find(f, (n) => n.tag === 'input' && n.attrs.type === 'checkbox');
  // 3 varyant kutusu (v3 devre dışı) + 2 seçenek
  assert.equal(cbs.length, 5);
  assert.equal(cbs[2].disabled, true);
  cbs[1].checked = true; // v2
  find(f, (n) => n.tag === 'button' && text(n).includes('Tip olarak ekle'))[0].attrs.onclick();
  const res = await p;
  assert.equal(res.added.length, 1);
  assert.equal(project.ext.photometry.types[0].gldf.variantId, 'v2');
  assert.ok(msgs.some((m) => m.includes('1 armatür tipi eklendi')));
});
