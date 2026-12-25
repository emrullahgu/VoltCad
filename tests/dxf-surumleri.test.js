// DXF 2007–2018 yazımı (src/dxf/upgrade.js, src/dxf/utf8in.js) — bağımsız yapı denetçisi (tests/dxf-structure.js) + LibreDWG ile geri okuma.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fixtureDoc } from './dwgwrite-fixture.js';
import { checkDxf } from './dxf-structure.js';
import { open, rasterDxf, imagesOf } from './raster-fixture.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { decodeU, mtextChunks, DXF_VERSIONS } from '../src/dxf/upgrade.js';
import { utf8ToEscapes, dxfForLibredwg } from '../src/dxf/utf8in.js';
import { lastPatchReport } from '../src/dxf/patchwriter.js';
import { scanTables } from '../src/dxf/tablefill.js';
import '../src/ext/annot.js';
import '../src/ext/xref.js';
import '../src/ext/solid3d.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/vcad2.js';

const VERS = Object.keys(DXF_VERSIONS), NEW = VERS.slice(1);
const enc = (s) => new TextEncoder().encode(s), P = (x, y, z = 0) => ({ x, y, z });
const ok = (text, label) => { const r = checkDxf(enc(text)); assert.deepEqual(r.errors, [], label); return r; };
const ents = (d, type) => [...d.items.values()].map((i) => i.e).filter((e) => !type || e.type === type);
const grp = (r, c) => r.p.filter((q) => q[0] === c).map((q) => q[1]);

function richDoc() {
  const doc = fixtureDoc();
  Object.assign(doc.blocks.get('Ş-Blok'), { units: 4, explodable: false, scaleUniform: true });
  doc.addEntities('ek', [
    { type: 'LINE', layer: '0', startPoint: P(0, 0), endPoint: P(1, 1), color: 0x336699, _hex: '#336699', transparency: 0x02000000 | 127, transparencyType: 3 },
    { type: 'MTEXT', layer: '0', insertionPoint: P(0, 500), textHeight: 2.5, rectWidth: 200, attachmentPoint: 1, rotation: 0, text: 'ğ'.repeat(248) + '😀' + 'Ş'.repeat(300) + ' son' },
    { type: 'MTEXT', layer: '0', insertionPoint: P(0, 540), textHeight: 2.5, rectWidth: 200, attachmentPoint: 1, rotation: 0, text: 'C:\\\\U+00C7klasör' },
    { type: 'TEXT', layer: '0', startPoint: P(0, 520), textHeight: 2.5, text: '日本語 Ω ≤ 😀', rotation: 0 },
  ]);
  return doc;
}

test('her sürüm: yapı denetimi hatasız, $ACADVER doğru, geri okununca nesneler ve Türkçe / Unicode metin aynı', () => {
  const doc = richDoc(), size = open(writeDxf2004(doc)).items.size;
  for (const ver of VERS) {
    const text = writeDxf2004(doc, { version: ver }), r = ok(text, ver);
    assert.equal(r.version, ver);
    assert.equal(r.header.get('$ACADMAINTVER')[0][0], ver === 'AC1032' ? 90 : 70);
    if (ver > 'AC1018') { assert.ok(text.includes('Ğ-ŞALT') && text.includes('日本語 Ω ≤ 😀')); } else assert.match(text, /\\U\+011E-\\U\+015EALT/);
    const back = open(text);
    assert.equal(back.items.size, size, ver); assert.ok(size >= doc.items.size); // dış MLEADER → LEADER + MTEXT
    assert.ok(back.layers.has('Ğ-ŞALT'));
    const texts = ents(back).map((e) => e.text).filter((x) => typeof x === 'string');
    assert.ok(texts.includes('日本語 Ω ≤ 😀'), ver);
    assert.ok(texts.includes('ğ'.repeat(248) + '😀' + 'Ş'.repeat(300) + ' son'), ver + ' uzun MTEXT (vekil çifti)');
    assert.ok(text.includes('C:\\\\U+00C7klas'), ver + ' yazılmış ters eğik çizgi harfe dönüşmez'); // LibreDWG okurken yine de Ç yapar (okuyucu sınırı)
    const c = ents(back, 'LINE').find((e) => e.endPoint.x === 1); assert.equal(c.color, 0x336699, ver + ' gerçek renk'); assert.equal(c.transparency & 0xff, 127, ver + ' saydamlık');
  }
});

test('sürüm grupları: blok birimi, öznitelik ve ölçü sürüm numarası, katman malzemesi', () => {
  const doc = richDoc();
  for (const ver of NEW) {
    const r = ok(writeDxf2004(doc, { version: ver }), ver), all = [...r.handles.values()], of = (t) => all.filter((x) => x.t === t);
    const b = of('BLOCK_RECORD').find((x) => grp(x, 2)[0] === 'Ş-Blok');
    assert.deepEqual([70, 280, 281].map((c) => grp(b, c)[0]), ['4', '0', '1']); assert.ok(!grp(b, 1000).includes('_block'));
    assert.equal(grp(of('ATTRIB')[0], 280).length, ver >= 'AC1024' ? 2 : 1); assert.equal(grp(of('DIMENSION')[0], 280).length, ver >= 'AC1024' ? 1 : 0);
    for (const l of of('LAYER')) assert.equal(r.handles.get(grp(l, 347)[0])?.t, 'MATERIAL');
    const back = open(writeDxf2004(doc, { version: ver })).blocks.get('Ş-Blok'); assert.equal(back.units, 4); assert.equal(back.explodable, false); assert.equal(back.scaleUniform, true);
  }
});

test('özniteliğin konum kilidi R2007+ sürümlerde yazılır', () => {
  const doc = fixtureDoc(); doc.blocks.get('VC_PRIZ_ORNEK').entities[2].lockPosition = true;
  const def = (ver) => grp([...ok(writeDxf2004(doc, { version: ver }), ver).handles.values()].find((x) => x.t === 'ATTDEF'), 280);
  assert.deepEqual(def('AC1018'), []); assert.deepEqual(def('AC1021'), ['1']); assert.deepEqual(def('AC1032'), ['0', '1']);
});

test('resimler: tanım, ters kırpma (290) ve Türkçe yol; pafta içeriği', () => {
  const src = open(rasterDxf());
  for (const ver of VERS) {
    const text = writeDxf2004(src, { version: ver, patch: false }), r = ok(text, ver);
    const im = [...r.handles.values()].filter((x) => x.t === 'IMAGE');
    assert.equal(im.some((x) => grp(x, 290)[0] === '1'), ver >= 'AC1024', ver);
    assert.equal(text.includes('kat planı.png'), ver > 'AC1018');
    assert.equal(imagesOf(open(text)).length, imagesOf(src).length);
  }
});

test('açılan dosya: aynı sürüm kaynak yamasıyla, başka sürüm baştan yazılır; DXF 2000 kaynağı 2004 istenince korunur', () => {
  const a = open(writeDxf2004(richDoc(), { version: 'AC1032' }));
  a.addEntities('x', [{ type: 'LINE', layer: 'Ğ-ŞALT', startPoint: P(7, 7), endPoint: P(8, 8) }, { type: 'TEXT', layer: '0', startPoint: P(0, 1), textHeight: 1, text: 'İkinci kayıt ğ' }]);
  const same = writeDxf2004(a, { version: 'AC1032' }); assert.equal(lastPatchReport.mode, 'patch'); ok(same, 'yama 2018');
  assert.equal(open(same).items.size, a.items.size); assert.ok(ents(open(same)).some((e) => e.text === 'İkinci kayıt ğ'));
  for (const v of ['AC1018', 'AC1024']) { const t = writeDxf2004(a, { version: v }); assert.equal(ok(t, v).version, v); assert.equal(open(t).items.size, a.items.size); }
  assert.equal(checkDxf(enc(writeDxf2004(a))).version, 'AC1032', 'sürüm verilmezse eski davranış');
  const old = open(new Uint8Array(fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url))));
  assert.match(writeDxf2004(old, { version: 'AC1018' }).slice(0, 200), /AC1015/); assert.match(writeDxf2004(old, { version: 'AC1032' }).slice(0, 200), /AC1032/);
});

test('depo örnekleri: bütün sürümlerde yapı hatasız', () => {
  for (const f of ['example_2000.dwg', 'example_2000.dxf', 'example_2018.dwg', 'layout_test.dxf', 'test3d.dxf']) {
    const d = open(new Uint8Array(fs.readFileSync(new URL('../samples/' + f, import.meta.url))), f);
    for (const ver of VERS) ok(writeDxf2004(d, { version: ver, patch: false }), `${f} ${ver}`);
  }
});

test('kaçış çözme ve UTF-8 okuma: satır yapısı bozulmaz, geçersiz bayt korunur', () => {
  assert.equal(decodeU('a\\U+000Ab\\U+2028\\U+0130'), 'a\\U+000Ab\\U+2028İ'); assert.equal(decodeU('\\U+D83D\\U+DE00 \\U+D83D'), '😀 \\U+D83D');
  assert.equal(decodeU('C:\\U+00C7'), 'C:Ç'); assert.equal(decodeU('\\\\U+00C7', true), '\\\\U+00C7');
  for (const c of mtextChunks('x'.repeat(249) + '😀' + 'y'.repeat(600))) { assert.ok(c[1].length <= 250); assert.doesNotMatch(c[1], /[\ud800-\udbff]$/); }
  const dec = (u) => new TextDecoder('latin1').decode(u);
  assert.equal(dec(utf8ToEscapes(enc('Ğ😀a'))), '\\U+011E\\U+D83D\\U+DE00a');
  assert.deepEqual([...utf8ToEscapes(Uint8Array.of(0xc3, 0x28, 0xff))], [0xc3, 0x28, 0xff]);
  const legacy = enc('  9\r\n$ACADVER\r\n  1\r\nAC1018\r\nĞ'); assert.equal(dxfForLibredwg(legacy), legacy, '2004 ve öncesi dokunulmaz');
});

test('tablo (ACAD_TABLE): DXF\'ten açılınca görünür; değişmezse kaynaktaki kaydı kalır, taşınınca ve sürüm değişince blok olarak yazılır', () => {
  const load = () => open(new Uint8Array(fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url))));
  const table = (d) => [...d.items.values()].find((i) => i.e._table), n = (r, t) => [...r.handles.values()].filter((x) => x.t === t).length;
  const d = load(), it = table(d);
  assert.equal(it.e.type, 'INSERT'); assert.ok(Math.abs(it.e.insertionPoint.x - 3298.794776911746) < 1e-9 && Math.abs(it.e.insertionPoint.y - 839.6133480853896) < 1e-9);
  const cells = d.blocks.get(it.e.name).entities.length; assert.ok(cells > 30);
  const same = checkDxf(enc(writeDxf2004(d))); assert.equal(n(same, 'ACAD_TABLE'), 1); assert.equal(n(same, 'BLOCK'), n(same, 'BLOCK_RECORD'));
  const ln = [...d.items.values()].find((i) => i.e.type === 'LINE'), a = structuredClone(ln.e); a.startPoint.x += 5;
  d.commit('taşı', [{ id: ln.id, before: structuredClone(ln.e), after: a }]);
  const other = checkDxf(enc(writeDxf2004(d))); assert.equal(n(other, 'ACAD_TABLE'), 1); assert.equal(n(other, 'BLOCK_RECORD'), n(same, 'BLOCK_RECORD'), 'başka nesne değişince öksüz tablo bloğu yazılmaz');
  const b = structuredClone(it.e); b.insertionPoint.x += 100; d.commit('taşı', [{ id: it.id, before: structuredClone(it.e), after: b }]);
  const moved = writeDxf2004(d), mr = checkDxf(enc(moved)); assert.equal(n(mr, 'ACAD_TABLE'), 0); assert.equal(n(mr, 'BLOCK'), n(mr, 'BLOCK_RECORD'));
  assert.ok(Math.abs(table(open(moved)).e.insertionPoint.x - 3398.794776911746) < 1e-9);
  for (const v of NEW) { const text = writeDxf2004(load(), { version: v }); ok(text, v); const e = table(open(text)); assert.ok(e, v); assert.equal(open(text).blocks.get(e.e.name).entities.length, cells); }
});

test('scanTables: birden çok tablo, bozuk kayıt ve aynı satır düzeni', () => {
  const tb = (h, name, x) => `  0\r\nACAD_TABLE\r\n  5\r\n${h}\r\n100\r\nAcDbEntity\r\n 92\r\n4\r\n310\r\nFFFF\r\n100\r\nAcDbBlockReference\r\n  2\r\n${name}\r\n 10\r\n${x}\r\n 20\r\n2\r\n100\r\nAcDbTable\r\n 11\r\n0\r\n 21\r\n1\r\n 31\r\n0\r\n171\r\n1\r\n  2\r\nX\r\n`;
  const T = scanTables('  0\r\nSECTION\r\n  2\r\nENTITIES\r\n' + tb('a1', '*T1', 5) + tb('A2', '*T2', 7) + '  0\r\nACAD_TABLE\r\n  5');
  assert.deepEqual([...T], [['A1', { name: '*T1', p: [5, 2, 0], d: [0, 1, 0] }], ['A2', { name: '*T2', p: [7, 2, 0], d: [0, 1, 0] }]]);
  assert.equal(scanTables('').size, 0);
});
