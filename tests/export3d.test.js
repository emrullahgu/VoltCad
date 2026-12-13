import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { CadDocument } from '../src/document.js';
import {
  export3D, gather3D, buildMeshes, toGltf, toStlBinary, toStlAscii, toObj, to3mf, base64, num6, unitMeters, FORMATS,
} from '../src/export3d.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

/** Örnek: 1000×500 kalınlığı 3000 olan kapalı duvar (8 üçgen), 3DFACE döşeme (2 üçgen), kalınlıksız kablo çizgisi */
function sample(units = 4) {
  const doc = new CadDocument();
  doc.units = units;
  doc.addLayer('Duvar', '#ff0000');
  doc.addLayer('Döşeme', '#00ff00');
  doc.addLayer('Kablo', '#0000ff');
  const ids = doc.addEntities('t', [
    { type: 'LWPOLYLINE', layer: 'Duvar', flag: 1, thickness: 3000, elevation: 0, vertices: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 500 }, { x: 0, y: 500 }] },
    { type: '3DFACE', layer: 'Döşeme', colorIndex: 3, corner1: { x: 0, y: 0, z: 0 }, corner2: { x: 1000, y: 0, z: 0 }, corner3: { x: 1000, y: 500, z: 0 }, corner4: { x: 0, y: 500, z: 0 } },
    { type: 'LINE', layer: 'Kablo', startPoint: { x: 0, y: 0, z: 2500 }, endPoint: { x: 1000, y: 0, z: 2500 } },
  ]);
  return { doc, ids };
}

function parseGlb(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  assert.equal(dv.getUint32(0, true), 0x46546c67, 'glTF sihirli sayı');
  assert.equal(dv.getUint32(4, true), 2);
  assert.equal(dv.getUint32(8, true), u8.byteLength);
  const jlen = dv.getUint32(12, true);
  assert.equal(dv.getUint32(16, true), 0x4e4f534a);
  assert.equal(jlen % 4, 0);
  const json = JSON.parse(new TextDecoder().decode(u8.subarray(20, 20 + jlen)));
  const o = 20 + jlen;
  const blen = dv.getUint32(o, true);
  assert.equal(dv.getUint32(o + 4, true), 0x004e4942);
  assert.equal(blen % 4, 0);
  return { json, bin: u8.slice(o + 8, o + 8 + blen) };
}

/** accessor verisini oku */
function readAcc(json, bin, i) {
  const a = json.accessors[i], v = json.bufferViews[a.bufferView];
  const n = a.count * (a.type === 'VEC3' ? 3 : 1);
  const C = { 5126: Float32Array, 5123: Uint16Array, 5125: Uint32Array }[a.componentType];
  assert.equal(v.byteOffset % 4, 0, 'bufferView hizası');
  return new C(bin.buffer.slice(bin.byteOffset + v.byteOffset, bin.byteOffset + v.byteOffset + n * C.BYTES_PER_ELEMENT));
}

/** glTF yapısal denetimi: tüm başvurular geçerli, POSITION min/max veriyle tutarlı, indeksler sınır içinde */
function validateGltf(json, bin) {
  assert.equal(json.asset.version, '2.0');
  assert.ok(json.scenes[json.scene].nodes.every((n) => json.nodes[n]));
  let tris = 0, segs = 0;
  for (const m of json.meshes || []) for (const p of m.primitives) {
    assert.ok(json.materials[p.material]);
    const pos = readAcc(json, bin, p.attributes.POSITION), acc = json.accessors[p.attributes.POSITION];
    for (let k = 0; k < 3; k++) {
      let mn = Infinity, mx = -Infinity;
      for (let i = k; i < pos.length; i += 3) { mn = Math.min(mn, pos[i]); mx = Math.max(mx, pos[i]); }
      assert.equal(acc.min[k], mn); assert.equal(acc.max[k], mx);
    }
    const idx = readAcc(json, bin, p.indices);
    for (const i of idx) assert.ok(i < acc.count);
    if (p.mode === 4) { assert.equal(idx.length % 3, 0); tris += idx.length / 3; } else { assert.equal(p.mode, 1); assert.equal(idx.length % 2, 0); segs += idx.length / 2; }
  }
  for (const v of json.bufferViews || []) assert.ok(v.byteOffset + v.byteLength <= json.buffers[0].byteLength);
  return { tris, segs };
}

test('3B dışa aktarma: birim tablosu ve sayı biçimi', () => {
  assert.equal(unitMeters(4), 0.001); assert.equal(unitMeters(6), 1); assert.equal(unitMeters(1), 0.0254); assert.equal(unitMeters(14), 0.1);
  assert.equal(unitMeters(0), 0.001); // birimsiz → mm kabulü
  assert.equal(num6(-0), '0'); assert.equal(num6(1e-7), '0'); assert.equal(num6(1.23456789), '1.234568'); assert.equal(num6(-2500), '-2500'); assert.equal(num6(0.000001), '0.000001');
  const u = new Uint8Array(257).map((_, i) => (i * 37) & 255);
  for (const n of [0, 1, 2, 3, 4, 5, 257]) assert.equal(base64(u.subarray(0, n)), Buffer.from(u.subarray(0, n)).toString('base64'));
});

test('3B dışa aktarma: katman + renk grupları (ByLayer / ACI)', () => {
  const { doc } = sample();
  const { groups } = gather3D(doc);
  const byL = Object.fromEntries(groups.map((g) => [g.layer, g]));
  assert.deepEqual(Object.keys(byL).sort(), ['Duvar', 'Döşeme', 'Kablo']);
  assert.equal(byL.Duvar.color, '#ff0000'); // ByLayer
  assert.equal(byL['Döşeme'].color, '#00ff00'); // ACI 3
  assert.equal(byL.Duvar.faces.length / 9, 8);
  assert.equal(byL['Döşeme'].faces.length / 9, 2);
  assert.equal(byL.Kablo.lines.length / 6, 1);
});

test('3B dışa aktarma: STL ikili — üçgen sayısı, başlık, birim (mm)', () => {
  const { doc } = sample();
  const r = export3D(doc, 'stl', { name: 'deneme' });
  assert.ok(!r.error, r.error);
  const u8 = r.files[0].data;
  assert.equal(r.files[0].name, 'deneme.stl');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const n = dv.getUint32(80, true);
  assert.equal(n, 10);
  assert.equal(u8.byteLength, 84 + 50 * n);
  assert.ok(!/^solid/i.test(new TextDecoder().decode(u8.subarray(0, 5))), 'ikili başlık "solid" ile başlamamalı');
  let zmax = -Infinity, xmax = -Infinity;
  for (let i = 0; i < n; i++) {
    const o = 84 + 50 * i;
    const nl = Math.hypot(dv.getFloat32(o, true), dv.getFloat32(o + 4, true), dv.getFloat32(o + 8, true));
    near(nl, 1, 1e-5);
    for (let v = 0; v < 3; v++) { xmax = Math.max(xmax, dv.getFloat32(o + 12 + v * 12, true)); zmax = Math.max(zmax, dv.getFloat32(o + 20 + v * 12, true)); }
  }
  assert.equal(zmax, 3000); assert.equal(xmax, 1000);
  assert.equal(r.stats.tris, 10); assert.equal(r.stats.segs, 0); // STL çizgi taşımaz
  // metre çizim → STL mm (×1000); çıktı birimi m seçilirse ölçek 1
  const m = sample(6).doc;
  const r2 = export3D(m, 'stl');
  const dv2 = new DataView(r2.files[0].data.buffer);
  let z2 = 0; for (let i = 0; i < 10; i++) for (let v = 0; v < 3; v++) z2 = Math.max(z2, dv2.getFloat32(84 + 50 * i + 20 + v * 12, true));
  assert.equal(z2, 3000000);
  assert.equal(export3D(m, 'stl', { unit: 'm' }).stats.box[5], 3000);
});

test('3B dışa aktarma: STL ASCII — facet sayısı ve yapı', () => {
  const { doc } = sample();
  const txt = export3D(doc, 'stla', { name: 'Proje A' }).files[0].data;
  assert.ok(txt.startsWith('solid Proje_A\n'));
  assert.ok(txt.trimEnd().endsWith('endsolid Proje_A'));
  assert.equal((txt.match(/facet normal/g) || []).length, 10);
  assert.equal((txt.match(/^\s+vertex /gm) || []).length, 30);
  assert.equal((txt.match(/outer loop/g) || []).length, (txt.match(/endloop/g) || []).length);
  for (const l of txt.match(/vertex .*/g)) assert.equal(l.split(/\s+/).slice(1).filter((s) => Number.isFinite(+s)).length, 3);
});

test('3B dışa aktarma: OBJ + MTL — köşe/yüz/çizgi sayıları, katman nesneleri, Y-yukarı', () => {
  const { doc } = sample();
  const r = export3D(doc, 'obj', { name: 'model' });
  assert.equal(r.files.length, 2);
  const obj = r.files[0].data, mtl = r.files[1].data;
  const vs = obj.split('\n').filter((l) => l.startsWith('v '));
  assert.equal(vs.length, 8 + 4 + 2); // kaynaştırılmış köşeler: kutu 8, döşeme 4, çizgi 2
  assert.equal(obj.split('\n').filter((l) => l.startsWith('f ')).length, 10);
  assert.equal(obj.split('\n').filter((l) => l.startsWith('l ')).length, 1);
  assert.deepEqual(obj.split('\n').filter((l) => l.startsWith('o ')).map((l) => l.slice(2)).sort(), ['Duvar', 'Döşeme', 'Kablo']);
  assert.ok(obj.includes('mtllib model.mtl'));
  // tüm indeksler geçerli (1 … köşe sayısı)
  for (const l of obj.split('\n').filter((x) => /^[fl] /.test(x))) for (const k of l.split(' ').slice(1)) assert.ok(+k >= 1 && +k <= vs.length, l);
  // Y-yukarı: duvar yüksekliği (Z 3000) → y
  assert.equal(Math.max(...vs.map((l) => +l.split(' ')[2])), 3000);
  const zUp = export3D(doc, 'obj', { yUp: false }).files[0].data.split('\n').filter((l) => l.startsWith('v '));
  assert.equal(Math.max(...zUp.map((l) => +l.split(' ')[3])), 3000);
  // MTL: her renk bir malzeme, usemtl adları tanımlı
  const mats = mtl.split('\n').filter((l) => l.startsWith('newmtl ')).map((l) => l.slice(7));
  assert.equal(mats.length, 3);
  for (const u of obj.split('\n').filter((l) => l.startsWith('usemtl '))) assert.ok(mats.includes(u.slice(7)));
  assert.ok(mtl.includes('newmtl renk_ff0000\nKa 0 0 0\nKd 1 0 0'));
  assert.equal(export3D(doc, 'obj', { mtl: false }).files.length, 1);
});

test('3B dışa aktarma: OBJ — boşluklu çizim adında mtllib kaydedilen MTL dosyasını gösterir', () => {
  const d = new CadDocument();
  d.units = 4;
  d.addEntities('t', [{ type: '3DFACE', layer: 'A', corner1: { x: 0, y: 0, z: 0 }, corner2: { x: 1, y: 0, z: 0 }, corner3: { x: 1, y: 1, z: 0 } }]);
  const r = export3D(d, 'obj', { name: 'Kat Planı' });
  assert.equal(r.files.length, 2);
  const lib = r.files[0].data.split('\n').find((l) => l.startsWith('mtllib '));
  assert.equal(lib, 'mtllib ' + r.files[1].name);
  assert.equal(r.files[1].name, 'Kat_Planı.mtl');
  assert.equal(r.files[0].name, 'Kat_Planı.obj');
});

test('3B dışa aktarma: 3MF — ZIP içeriği, model XML, üçgen ve malzeme sayıları', () => {
  const { doc } = sample();
  const r = export3D(doc, '3mf', { name: 'baskı', date: '2026-11-28' });
  const z = unzipSync(r.files[0].data);
  assert.deepEqual(Object.keys(z).sort(), ['3D/3dmodel.model', '[Content_Types].xml', '_rels/.rels']);
  const xml = strFromU8(z['3D/3dmodel.model']);
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(xml.includes('unit="millimeter"'));
  assert.ok(xml.includes('xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"'));
  assert.equal((xml.match(/<triangle /g) || []).length, 10);
  assert.equal((xml.match(/<object /g) || []).length, 2); // kablo (yalnız çizgi) nesne olmaz
  assert.equal((xml.match(/<item objectid=/g) || []).length, 2);
  assert.equal((xml.match(/<base /g) || []).length, 2);
  assert.ok(xml.includes('displaycolor="#FF0000FF"'));
  assert.ok(xml.includes('name="Döşeme"'));
  assert.ok(xml.includes('<metadata name="CreationDate">2026-11-28</metadata>'));
  // her nesnede üçgen köşe indeksleri köşe sayısından küçük ve farklı
  for (const ob of xml.split('<object ').slice(1)) {
    const nv = (ob.match(/<vertex /g) || []).length;
    for (const m of ob.matchAll(/v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)) {
      const v = m.slice(1).map(Number);
      assert.ok(v.every((k) => k < nv) && new Set(v).size === 3);
    }
  }
  assert.ok(strFromU8(z['_rels/.rels']).includes('Target="/3D/3dmodel.model"'));
  assert.ok(strFromU8(z['[Content_Types].xml']).includes('application/vnd.ms-package.3dmanufacturing-3dmodel+xml'));
  // XML özel karakterleri kaçırılır
  const d2 = sample().doc; d2.addLayer('A&B <x>', '#123456');
  d2.addEntities('t', [{ type: '3DFACE', layer: 'A&B <x>', corner1: { x: 0, y: 0, z: 0 }, corner2: { x: 1, y: 0, z: 0 }, corner3: { x: 1, y: 1, z: 0 } }]);
  assert.ok(strFromU8(unzipSync(export3D(d2, '3mf').files[0].data)['3D/3dmodel.model']).includes('name="A&amp;B &lt;x&gt;"'));
});

test('3B dışa aktarma: glTF (.gltf) — geçerli JSON, metre, Y-yukarı, katman düğümleri, kök öteleme', () => {
  const { doc } = sample();
  const r = export3D(doc, 'gltf', { name: 'sahne' });
  const json = JSON.parse(r.files[0].data);
  const uri = json.buffers[0].uri;
  assert.ok(uri.startsWith('data:application/octet-stream;base64,'));
  const bin = new Uint8Array(Buffer.from(uri.split(',')[1], 'base64'));
  assert.equal(bin.byteLength, json.buffers[0].byteLength);
  const { tris, segs } = validateGltf(json, bin);
  assert.equal(tris, 10); assert.equal(segs, 1);
  const root = json.nodes[json.scenes[0].nodes[0]];
  assert.equal(root.name, 'sahne');
  assert.deepEqual(root.children.map((i) => json.nodes[i].name).sort(), ['Duvar', 'Döşeme', 'Kablo']);
  // kök öteleme = model merkezi (m, Y-yukarı): x 0.5, y = zmin 0, z = −0.25
  near(root.translation[0], 0.5); near(root.translation[1], 0); near(root.translation[2], -0.25);
  // Duvar düğümü: yükseklik Y ekseninde 3 m
  const wall = json.meshes[json.nodes[root.children.find((i) => json.nodes[i].name === 'Duvar')].mesh];
  const acc = json.accessors[wall.primitives[0].attributes.POSITION];
  near(acc.max[1] + root.translation[1], 3); near(acc.min[1] + root.translation[1], 0);
  near(acc.max[0] + root.translation[0], 1); near(acc.min[2] + root.translation[2], -0.5);
  // malzeme: çift yüzlü, doğrusal renk
  const red = json.materials.find((m) => m.name === 'renk_ff0000');
  assert.deepEqual(red.pbrMetallicRoughness.baseColorFactor, [1, 0, 0, 1]);
  assert.equal(red.doubleSided, true);
  const grey = toGltf([{ layer: 'x', color: '#808080', pos: new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), tris: new Uint32Array([0, 1, 2]), segs: new Uint32Array(0) }], { binary: false });
  near(JSON.parse(grey).materials[0].pbrMetallicRoughness.baseColorFactor[0], 0.2158605, 1e-5); // sRGB 128 → doğrusal
  // çizgisiz
  const nl = JSON.parse(export3D(doc, 'gltf', { lines: false }).files[0].data);
  assert.ok(nl.meshes.every((m) => m.primitives.every((p) => p.mode === 4)));
  assert.equal(nl.meshes.length, 2);
});

test('3B dışa aktarma: GLB — başlık, parçalar, accessor tutarlılığı, orijin = model merkezi', () => {
  const { doc } = sample();
  const r = export3D(doc, 'glb', { origin: 'center' });
  assert.equal(r.files[0].mime, 'model/gltf-binary');
  const { json, bin } = parseGlb(r.files[0].data);
  assert.equal(json.buffers[0].uri, undefined);
  assert.equal(bin.byteLength, json.buffers[0].byteLength);
  const { tris, segs } = validateGltf(json, bin);
  assert.equal(tris, 10); assert.equal(segs, 1);
  const root = json.nodes[0];
  assert.equal(root.translation, undefined); // merkez: öteleme yok
  let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const a of json.accessors.filter((x) => x.type === 'VEC3')) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], a.min[k]); mx[k] = Math.max(mx[k], a.max[k]); }
  near(mn[0], -0.5); near(mx[0], 0.5); near(mn[1], 0); near(mx[1], 3); near(mn[2], -0.25); near(mx[2], 0.25);
  assert.equal(json.asset.extras.voltcad.upAxis, 'Y');
  // Türkçe katman adları UTF-8 ile korunur
  assert.ok(json.nodes.some((n) => n.name === 'Döşeme'));
});

test('3B dışa aktarma: glTF 65535 üzeri köşede 32 bit indeks', () => {
  const N = 70000, pos = new Float64Array(N * 3), tris = [];
  for (let i = 0; i < N; i++) { pos[i * 3] = i % 300; pos[i * 3 + 1] = Math.floor(i / 300); pos[i * 3 + 2] = (i * 7) % 5; }
  for (let i = 0; i + 2 < N; i += 3) tris.push(i, i + 1, i + 2);
  const { json, bin } = parseGlb(toGltf([{ layer: 'L', color: '#ffffff', pos, tris: Uint32Array.from(tris), segs: new Uint32Array(0) }]));
  assert.equal(json.accessors[1].componentType, 5125);
  const idx = readAcc(json, bin, 1);
  assert.equal(idx[idx.length - 1], tris[tris.length - 1]);
});

test('3B dışa aktarma: yalnız seçim, kapalı katman, hata durumları', () => {
  const { doc, ids } = sample();
  // yalnız 3DFACE
  const r = export3D(doc, 'stl', { ids: [ids[1]] });
  assert.equal(new DataView(r.files[0].data.buffer).getUint32(80, true), 2);
  assert.equal(r.stats.layers, 1);
  // yalnız çizgi: STL/3MF hata, glTF/OBJ çalışır
  assert.match(export3D(doc, 'stl', { ids: [ids[2]] }).error, /yüz/);
  assert.match(export3D(doc, '3mf', { ids: [ids[2]] }).error, /yüz/);
  const g = export3D(doc, 'glb', { ids: [ids[2]] });
  assert.ok(!g.error); assert.equal(g.stats.segs, 1); assert.equal(g.stats.tris, 0);
  assert.equal(export3D(doc, 'obj', { ids: [ids[2]], lines: false }).error, 'Seçimde dışa aktarılabilir 3B geometri yok');
  // boş seçim / boş çizim
  assert.ok(export3D(doc, 'glb', { ids: [] }).error);
  assert.ok(export3D(new CadDocument(), 'obj').error);
  assert.match(export3D(doc, 'fbx').error, /Bilinmeyen/);
  // kapalı katman atlanır
  doc.layers.get('Duvar').off = true;
  assert.equal(export3D(doc, 'stl').stats.tris, 2);
  // birimsiz çizim uyarısı
  const u0 = sample(0).doc;
  assert.ok(export3D(u0, 'stl').warnings.some((w) => /INSUNITS/.test(w)));
});

test('3B dışa aktarma: bozuk üçgen ayıklama, köşe kaynaştırma, ByBlock rengi, 3DSOLID uyarısı', () => {
  const doc = new CadDocument();
  doc.addLayer('0', '#ffffff');
  doc.blocks.set('K', { name: 'K', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: '3DFACE', layer: '0', colorIndex: 0, corner1: { x: 0, y: 0, z: 0 }, corner2: { x: 10, y: 0, z: 0 }, corner3: { x: 10, y: 10, z: 5 } }] });
  doc.addEntities('t', [
    { type: '3DFACE', layer: '0', corner1: { x: 0, y: 0, z: 0 }, corner2: { x: 5, y: 0, z: 0 }, corner3: { x: 10, y: 0, z: 0 } }, // doğrusal → atlanır
    { type: 'INSERT', layer: 'E', colorIndex: 1, name: 'K', insertionPoint: { x: 100, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 },
    { type: '3DSOLID', layer: '0' },
  ]);
  const { groups } = gather3D(doc);
  const ins = groups.find((g) => g.layer === 'E');
  assert.equal(ins.color, '#ff0000'); // blok içi ByBlock → INSERT rengi
  const r = export3D(doc, 'stl');
  assert.equal(r.stats.tris, 1);
  assert.equal(r.stats.dropped, 1);
  assert.ok(r.warnings.some((w) => /bozuk/.test(w)));
  assert.ok(r.warnings.some((w) => /3DSOLID/.test(w)));
  // kaynaştırma: iki üçgenin ortak köşeleri tek köşe olur
  const b = buildMeshes([{ layer: 'L', color: '#ffffff', faces: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0], lines: [] }]);
  assert.equal(b.meshes[0].pos.length / 3, 4);
  assert.deepEqual([...b.meshes[0].tris], [0, 1, 2, 0, 2, 3]);
});

test('3B dışa aktarma: yazıcılar doğrudan (biçim tablosu ve boş girdi)', () => {
  assert.deepEqual(Object.keys(FORMATS), ['glb', 'gltf', 'stl', 'stla', 'obj', '3mf']);
  const m = [{ layer: 'L', color: '#00ff00', pos: new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), tris: new Uint32Array([0, 1, 2]), segs: new Uint32Array([0, 1]) }];
  assert.equal(toStlBinary(m).byteLength, 134);
  assert.equal(toStlBinary([], { header: 'solid x' }).byteLength, 84);
  assert.ok(!/^solid/.test(new TextDecoder().decode(toStlBinary([], { header: 'solid x' }).subarray(0, 5))));
  assert.equal((toStlAscii(m).match(/facet/g) || []).length, 2);
  const o = toObj(m);
  assert.equal(o.obj.split('\n').filter((l) => l.startsWith('v ')).length, 3);
  assert.ok(o.obj.includes('\nl 1 2'));
  assert.ok(unzipSync(to3mf(m))['3D/3dmodel.model']);
  const empty = JSON.parse(toGltf([], { binary: false }));
  assert.equal(empty.asset.version, '2.0'); assert.equal(empty.meshes, undefined);
  const eg = parseGlbNoBin(toGltf([]));
  assert.equal(eg.asset.version, '2.0');
});

test('3B dışa aktarma: three.js yükleyicileriyle geri okuma (GLB, STL, OBJ)', async () => {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
  const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
  const { doc } = sample();
  const d = export3D(doc, 'glb', { name: 'sahne' }).files[0].data;
  const g = await new Promise((res, rej) => new GLTFLoader().parse(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength), '', res, rej));
  const seen = {};
  g.scene.traverse((o) => { if (o.isMesh || o.isLineSegments) seen[o.name + (o.isMesh ? ':mesh' : ':line')] = o.geometry.index.count; });
  assert.deepEqual(seen, { 'Duvar:mesh': 24, 'Döşeme:mesh': 6, 'Kablo:line': 2 });
  const s = export3D(doc, 'stl').files[0].data;
  assert.equal(new STLLoader().parse(s.buffer).attributes.position.count, 30);
  assert.equal(new STLLoader().parse(export3D(doc, 'stla').files[0].data).attributes.position.count, 30);
  const o = new OBJLoader().parse(export3D(doc, 'obj').files[0].data);
  assert.deepEqual(o.children.map((c) => `${c.name}:${c.type}:${c.geometry.attributes.position.count}`).sort(), ['Duvar:Mesh:24', 'Döşeme:Mesh:6', 'Kablo:LineSegments:2']);
});

function parseGlbNoBin(u8) {
  const dv = new DataView(u8.buffer);
  assert.equal(dv.getUint32(8, true), u8.byteLength);
  return JSON.parse(new TextDecoder().decode(u8.subarray(20, 20 + dv.getUint32(12, true))));
}
