// r6 bozuk-dosya: yarım / bozuk .vcad kurtarma (src/vcadrecover.js) ve KURTAR komutunun saf kısmı (src/ext/recover.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { decodeVcadSafe, readProject, salvageJson } from '../src/vcadrecover.js';
import { CadDocument } from '../src/document.js';
import { sniffDrawing, openName, recoverLines } from '../src/ext/recover.js';
import { damageMessages, openGuardMessages } from '../src/ext/openguard.js';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';

const doc = new CadDocument();
doc.addEntities('ç', Array.from({ length: 50 }, (_, i) => ({ type: 'LWPOLYLINE', layer: 'A"{[', vertices: [{ x: i, y: 0 }, { x: i, y: 1e-3 }, { x: -1, y: 5 }] })));
const obj = doc.toNative(), json = encodeVcad(obj).data;

test('sağlam proje: decodeVcad ile aynı, hasar yok', () => {
  const r = decodeVcadSafe(json);
  assert.deepEqual(r.obj, decodeVcad(json).obj); assert.equal(r.damage, undefined);
});

test('spline ve tarama kenarında dev derece bellek ayırmadan reddedilir', () => {
  const read = (data) => readProject(strToU8(JSON.stringify({ ...obj, ...data })));
  const curve = { type: 'SPLINE', degree: 1e9, controlPoints: [{ x: 0, y: 0 }, { x: 1, y: 1 }] };
  assert.throws(() => read({ entities: [curve] }), /Eğri derecesi/);
  const hatch = { type: 'HATCH', boundaryPaths: [{ edges: [{ ...curve, type: 4 }] }] };
  assert.throws(() => read({ blocks: [{ name: 'B', entities: [hatch] }] }), /Eğri derecesi/);
  assert.throws(() => read({ layouts: [{ name: 'P', entities: [curve] }] }), /Eğri derecesi/);
  assert.equal(read({}).damage, undefined);
});

test('eksik gömülü dosya ve sıkıştırmasız yarım proje özgün dosyayı korur', () => {
  const entries = [{ type: 'IMAGE', _src: 'vcad-media:media/1.png' }, { type: 'VSOLID', mesh: 'vcad-mesh:mesh/1.vcm' }];
  const r = decodeVcadSafe(zipSync({ 'project.json': strToU8(JSON.stringify({ ...obj, entities: entries })) }));
  assert.equal(r.damage.missing, 2);
  assert.match(damageMessages(r.damage).join(' '), /2 gömülü dosya eksik/);
  const z = zipSync({ 'project.json': [strToU8(json), { level: 0 }] });
  const cut = decodeVcadSafe(z.slice(0, z.length / 2));
  assert.equal(cut.damage.truncated, true);
  assert.ok(cut.obj.entities.length > 0 && cut.obj.entities.length < 50);
});

test('yarım JSON: tamamlanmış nesneler kurtarılır, yarım nesne üretilmez', () => {
  const from = json.indexOf('"entities"'), to = json.indexOf('"constraints"');
  for (const f of [0.1, 0.35, 0.5, 0.9]) {
    const r = decodeVcadSafe(json.slice(0, Math.floor(from + (to - from) * f)));
    assert.equal(r.damage.truncated, true); assert.equal(r.damage.kept, r.obj.entities.length);
    assert.ok(Math.abs(r.obj.entities.length - 50 * f) <= 2, `${f}: ${r.obj.entities.length}`);
    assert.deepEqual(r.obj.entities, JSON.parse(json).entities.slice(0, r.obj.entities.length));
    const d2 = new CadDocument(); d2.loadNative(r.obj, 'k.vcad'); assert.equal(d2.items.size, r.damage.kept);
  }
});

test('ortada çöp: çöpten önceki nesneler kurtarılır', () => {
  const p = json.indexOf('"entities"') + 3000, r = decodeVcadSafe(json.slice(0, p) + '\u0001#' + json.slice(p + 2));
  assert.ok(r.obj.entities.length > 5 && r.obj.entities.length < 50); assert.ok(r.damage);
});

test('yarım zip: yerel başlıklardan açılır; sağlaması tutmayan girdi bildirilir', () => {
  const z = encodeVcad(obj, { zip: true }).data;
  const cut = decodeVcadSafe(z.slice(0, Math.floor(z.length * 0.8)));
  assert.equal(cut.damage.truncated, true); assert.equal(cut.obj.format, 'voltcad'); assert.ok(cut.obj.entities.length > 0);
  // merkezi dizindeki CRC'yi boz (içerik açılır ama sağlama tutmaz)
  const b = z.slice(); let p = b.length - 22; const dv = new DataView(b.buffer, b.byteOffset); p = dv.getUint32(p + 16, true); b[p + 16] ^= 1;
  const r = decodeVcadSafe(b);
  assert.deepEqual(r.damage.crc, ['project.json']); assert.equal(r.obj.entities.length, 50);
  assert.throws(() => decodeVcad(b), /bozuk/);
});

test('kurtarılamayan içerik özgün hatayı verir; derin iç içelik ve çöp hızlı biter', () => {
  for (const s of ['', '{', '<html>', '[1,2', '{"format":"baska","a":[1,2', '['.repeat(1e5), '"'.repeat(1e5), '\\"'.repeat(1e5)]) assert.throws(() => decodeVcadSafe(s), Error);
  assert.equal(salvageJson('{"a":[1,2,'), '{"a":[1,2]}');
  assert.equal(salvageJson('{"a":"x\\\\","b":[{"c":1},{"c":'), '{"a":"x\\\\","b":[{"c":1}]}');
});

test('KURTAR: tür içerikten anlaşılır, yedek kendi adıyla ve yeni belge olarak açılır', () => {
  const b = (s) => new TextEncoder().encode(s);
  assert.equal(sniffDrawing(b('AC1032\0\0')), 'dwg'); assert.equal(sniffDrawing(b(json)), 'vcad'); assert.equal(sniffDrawing(encodeVcad(obj, { zip: true }).data), 'vcad');
  assert.equal(sniffDrawing(b('  0\r\nSECTION\r\n')), 'dxf'); assert.equal(sniffDrawing(b('999\nyorum\n0\nSECTION')), 'dxf'); assert.equal(sniffDrawing(b('AutoCAD Binary DXF\r\n')), 'dxf');
  assert.equal(sniffDrawing(b('<html>')), null); assert.equal(sniffDrawing(new Uint8Array(0)), null);
  assert.equal(openName('pano.bak', 'dwg'), 'pano_yedek.dwg'); assert.equal(openName('plan.dxf.bak', 'dxf'), 'plan_yedek.dxf');
  assert.equal(openName('pano.dwg', 'dwg'), 'pano.dwg'); assert.equal(openName('pano.dwg', 'dxf'), 'pano.dxf'); assert.equal(openName('pano_ab12cd.sv$', 'vcad'), 'pano_ab12cd_yedek.vcad');
});

test('iletiler: her hasar türü söylenir, sağlam dosyada boş', () => {
  assert.deepEqual(openGuardMessages({ warnings: [] }), []);
  const m = openGuardMessages({ damage: { kind: 'dwg', truncated: true, dropped: 3, headerLost: true, orphans: 2 } }).join('\n');
  assert.match(m, /sonu eksik/); assert.match(m, /3 kayıt/); assert.match(m, /ayarları/); assert.match(m, /2 nesne/); assert.match(m, /Özgün dosya korunuyor/);
  assert.match(damageMessages({ kind: 'vcad', truncated: true, kept: 12 })[0], /12 nesne/);
  assert.match(recoverLines({ loss: [], found: 0, fixed: null, n: 5, layers: 2 }).join(' '), /sağlam.*bulunmadı.*5 nesne/);
});

test('blok yazma (WBLOCK) çıktısı hasarlı sayılmaz; kimliği eşlenmeyen grup sayılır', () => {
  const w = { ...obj, idMap: [], constraints: [], layouts: [] }; delete w.groups;
  assert.equal(readProject(strToU8(JSON.stringify(w))).damage, undefined);
  assert.equal(readProject(strToU8(JSON.stringify({ ...w, groups: [{ name: 'G', ids: [3] }] }))).damage.mapping, true);
});

test('UTF-8 projede tek bozuk bayt öteki Türkçe harfleri bozmaz ve bildirilir; ANSI kaydedilmiş dosya okunur', () => {
  const u = strToU8(JSON.stringify({ ...obj, layers: [{ name: 'ŞALT' }, { name: 'aydınlatma' }, { name: 'xyz' }] })), b = u.slice();
  const at = new TextDecoder('latin1').decode(b).indexOf('xyz'); b[at + 1] = 0xF9;
  const r = readProject(b);
  assert.deepEqual(r.obj.layers.map((l) => l.name), ['ŞALT', 'aydınlatma', 'x\uFFFDz']); assert.equal(r.damage.chars, true);
  assert.match(damageMessages(r.damage).join(' '), /çözülemeyen karakter/);
  const ansi = Uint8Array.from(JSON.stringify({ format: 'voltcad', version: 2, layers: [{ name: 'x\xDEx' }], entities: [] }), (c) => c.charCodeAt(0));
  assert.equal(readProject(ansi).obj.layers[0].name, 'xŞx');
});

test('listede tek bozuk kayıt projeyi açılamaz yapmaz: atlanır, sayılır, kimlikler kaymaz', () => {
  const o = JSON.parse(json);
  o.entities[3] = null; o.entities[7] = { layer: '0' }; o.layers.push({ color: '#fff' }); o.blocks = [{ name: 'B', entities: [null, { type: 'LINE' }] }, null]; o.layouts = [{ entities: [], viewports: [null] }];
  o.groups = [{ name: 'G', ids: [o.idMap[10]] }];
  const r = readProject(strToU8(JSON.stringify(o)));
  assert.equal(r.obj.entities.length, 48); assert.equal(r.damage.broken, 7); assert.equal(r.damage.mapping, undefined);
  assert.match(damageMessages(r.damage).join(' '), /7 kayıt okunamadı/);
  const d = new CadDocument(); d.loadNative(r.obj, 'k.vcad', { migrated: true });
  assert.equal(d.items.size, 48); assert.equal(d.items.get([...d.groups.values()][0].ids[0]).e.vertices[0].x, 10);
  assert.throws(() => readProject(strToU8(JSON.stringify({ ...o, entities: {} }))), /Proje yapısı bozuk/);
});
