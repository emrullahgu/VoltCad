// DXF 2007–2018 incelemesi: kaynak yamasında sürüm grupları ve UTF-8 adlar, 2004'e indirme, uzun satır, şablon kimliği, WBLOCK sürümü.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fixtureDoc } from './dwgwrite-fixture.js';
import { checkDxf } from './dxf-structure.js';
import { open } from './raster-fixture.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { DXF_VERSIONS, satSolids, sourceDrops } from '../src/dxf/upgrade.js';
import { cube } from './acis3d-fixtures.js';
import { shortenLines } from '../src/dxf/longlines.js';
import { lastPatchReport, patchOptions } from '../src/dxf/patchwriter.js';
import { wblockNative, wblockDxf, wblockAllDxf } from '../src/block/wblock.js';
import { createGroup } from '../src/groups.js';
import { newUid } from '../src/uid.js';
import { lossLines } from '../src/savefmt.js';
import { createSaver } from '../src/savedrawing.js';
import { registry } from '../src/ext-api.js';
import '../src/ext/annot.js';
import '../src/ext/gripsqp.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/vcad2.js';

const VERS = Object.keys(DXF_VERSIONS), NEW = VERS.slice(1), P = (x, y, z = 0) => ({ x, y, z });
const enc = (s) => new TextEncoder().encode(s), ok = (t, label) => { const r = checkDxf(enc(t)); assert.deepEqual(r.errors, [], label); return r; };
const grp = (r, c) => r.p.filter((q) => q[0] === c).map((q) => q[1]);
const line = (x) => ({ type: 'LINE', layer: '0', startPoint: P(x, 0), endPoint: P(x, 9) });
const fresh = (e) => { const c = structuredClone(e); for (const x of [c, ...(c.attribs || [])]) { delete x.handle; delete x.uid; delete x._pass; } return c; };

test('açılan 2007+ DXF\'e eklenen ölçü, öznitelik, tanım ve katman kaynağın sürüm gruplarını taşır', () => {
  for (const ver of NEW) {
    const d = open(writeDxf2004(fixtureDoc(), { version: ver })), E = [...d.items.values()].map((i) => i.e);
    d.addLayer('Yeni-ŞÖ', '#ff0000');
    d.addEntities('x', [fresh(E.find((e) => e.attribs?.length)), fresh(E.find((e) => e.type === 'DIMENSION')), { ...line(3), layer: 'Yeni-ŞÖ' },
      { type: 'ATTDEF', layer: '0', startPoint: P(1, 1), textHeight: 2, text: 'ş', tag: 'YENI', prompt: 'ğ', lockPosition: true }]);
    for (const version of [ver, undefined]) { // sürüm verilmeden (paylaşma, paket) de aynı dosya
      const r = ok(writeDxf2004(d, { version }), ver), all = [...r.handles.values()];
      assert.equal(lastPatchReport.mode, 'patch'); assert.equal(r.version, ver);
      assert.deepEqual(grp(all.find((x) => x.t === 'ATTDEF' && grp(x, 2)[0] === 'YENI'), 280), ver >= 'AC1024' ? ['0', '1'] : ['1'], 'konum kilidi');
      assert.equal(all.filter((x) => x.t === 'DIMENSION').length, 2);
      for (const l of all.filter((x) => x.t === 'LAYER')) assert.equal(r.handles.get(grp(l, 347)[0])?.t, 'MATERIAL', grp(l, 2)[0]);
    }
  }
});

test('kaynak yaması kapalıyken sürümsüz kayıt 2004 düzenindedir (konum kilidi grubu yok)', () => {
  const d = open(writeDxf2004(fixtureDoc(), { version: 'AC1032' }));
  patchOptions.enabled = false;
  try { const r = ok(writeDxf2004(d)); assert.equal(r.version, 'AC1018'); for (const x of r.handles.values()) if (x.t === 'ATTRIB' || x.t === 'ATTDEF') assert.deepEqual(grp(x, 280), []); } finally { patchOptions.enabled = true; }
});

test('2010+ kaynağı 2004 / 2007 olarak yazılınca ölçüde R2010 sürüm numarası kalmaz', () => {
  const src = writeDxf2004(fixtureDoc(), { version: 'AC1032' });
  for (const ver of VERS) {
    const dims = [...ok(writeDxf2004(open(src), { version: ver }), ver).handles.values()].filter((x) => x.t === 'DIMENSION');
    assert.equal(dims.length, 1); assert.equal(grp(dims[0], 280).length, ver >= 'AC1024' ? 1 : 0, ver);
  }
});

test('var olan sözlüğe eklenen grup adı 2018 dosyasında UTF-8 yazılır', () => {
  let d = open(writeDxf2004(fixtureDoc(), { version: 'AC1032' }));
  const add = (name) => { createGroup(d, { name, ids: [...d.items.keys()].slice(0, 2) }); d.addEntities('x', [line(1)]); const t = writeDxf2004(d, { version: 'AC1032' }); assert.equal(lastPatchReport.mode, 'patch'); ok(t); return t; };
  d = open(add('Ilk'));
  const t = add('Şalt-Grup'); assert.ok(t.includes('Şalt-Grup')); assert.doesNotMatch(t, /\\U\+015Ealt/i);
  assert.deepEqual([...open(t).groups.values()].map((g) => g.name).sort(), ['Ilk', 'Şalt-Grup']);
});

test('4096 bayttan uzun satır: yazı tam okunur, sonraki nesneler kaybolmaz (her sürüm)', () => {
  for (const s of ['Ş'.repeat(586), 'A'.repeat(5000), 'ğ日😀'.repeat(900)]) for (const version of VERS) {
    const d = new CadDocument();
    d.addEntities('x', [line(0), { type: 'TEXT', layer: '0', startPoint: P(0, 0), textHeight: 1, text: s }, line(1), { type: 'TEXT', layer: '0', startPoint: P(9, 0), textHeight: 1, text: s + 'son' }, line(2), line(3)]);
    const b = open(writeDxf2004(d, { version })); assert.equal(b.items.size, 6, version);
    assert.deepEqual([...b.items.values()].filter((i) => i.e.type === 'TEXT').map((i) => i.e.text === s || i.e.text === s + 'son'), [true, true]);
  }
  const u = enc('  1\r\nkısa\r\n'.repeat(3000)); assert.equal(shortenLines(u).buffer, u, 'uzun satır yoksa kopya yok');
  const last = shortenLines(enc('  1\n' + 'x'.repeat(5000))); assert.equal(last.long[0].length, 5000); assert.equal(new TextDecoder().decode(last.buffer), '  1\n~VCUZUN0~');
});

test('şablondan yeni çizim: hiç değişmese de kendi belge kimliğiyle yazılır', () => {
  const tpl = writeDxf2004(fixtureDoc(), { version: 'AC1032' }), d = open(tpl), old = d.uid;
  assert.equal(writeDxf2004(d, { version: 'AC1032' }), tpl, 'kimlik aynıysa dosya aynen kalır');
  d.uid = newUid(); const t = writeDxf2004(d, { version: 'AC1032' });
  assert.ok(!t.includes(old)); assert.equal(open(t).uid, d.uid); ok(t);
  assert.match(fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), /doc\.uid = newUid\(\);[^\n]*_srcDxf\?\.acadver < 'AC1018'\) doc\._srcDxf = doc\._srcSnap = null/, 'DXF 2000 şablonu sürümünü dayatmaz');
});

test('sıfır dolgulu tutamaçlı tablo da görünür', () => {
  const s = fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url), 'latin1').replace(/(ACAD_TABLE\r?\n\s*5\r?\n)4F2/, '$1004F2');
  assert.ok([...open(new Uint8Array(Buffer.from(s, 'latin1'))).items.values()].some((i) => i.e._table && i.e.type === 'INSERT'));
});

test('WBLOCK istenen sürümde yazar; DXF\'ten açılan çizimin tamamı kendi sürümünü korur', () => {
  const d = fixtureDoc(), n = wblockNative(d, { source: 'block', name: 'VC_PRIZ_ORNEK' }).native;
  for (const v of VERS) { assert.equal(ok(wblockDxf(n, 'a.dxf', v), v).version, v); assert.equal(ok(wblockAllDxf(d, v), v).version, v); }
  assert.equal(checkDxf(enc(wblockDxf(n))).version, 'AC1018');
  assert.equal(checkDxf(enc(wblockAllDxf(open(writeDxf2004(d, { version: 'AC1024' })), 'AC1032'))).version, 'AC1024');
});

test('SAT katı sayımı: açılan 2013 / 2018 çizime sonradan eklenen katı da sayılır (kaynak yaması); eski sürümde uyarı yok', () => {
  const dwg = open(new Uint8Array(fs.readFileSync(new URL('../samples/example_2018.dwg', import.meta.url))), 'example_2018.dwg');
  const solid = fresh([...dwg.items.values()].find((i) => i.e.type === '3DSOLID').e); solid._pass = { sat: cube().B.sat(400) };
  for (const ver of VERS) {
    assert.equal(satSolids(writeDxf2004(dwg, { version: ver })), ver >= 'AC1027' ? 3 : 0, ver + ' tam yazım: 3DSOLID + 2 REGION');
    const d = open(writeDxf2004(fixtureDoc(), { version: ver })); assert.equal(satSolids(writeDxf2004(d, { version: ver })), 0);
    d.addEntities('yapıştır', [solid]); const t = writeDxf2004(d, { version: ver });
    assert.equal(lastPatchReport.mode, 'patch'); assert.match(t, /\n3DSOLID\r/); assert.equal(satSolids(t), ver >= 'AC1027' ? 1 : 0, ver + ' yama');
  }
  const head = '  0\nSECTION\n  9\n$ACADVER\n  1\nAC1032\n';
  assert.equal(satSolids(head + '  0\n3DSOLID\n  5\nA\n290\n1\n  0\nTEXT\n  1\n3DSOLID\n  0\nEOF\n'), 0, 'SAB verili katı ve sonraki yazı sayılmaz');
  assert.equal(satSolids(head + '  0\nREGION\n  1\nx\n  1\ny\n  0\nBODY\n  1'), 2); assert.equal(satSolids(''), 0);
});

test('eklemesi olmayan bloklar ve kullanılmayan çizgi tipleri de yazılır (şablon içeriği): tam yazım, kaynak yaması, silme', () => {
  for (const ver of VERS) {
    const d = fixtureDoc();
    d.blocks.set('ANTET-Ş', { name: 'ANTET-Ş', basePoint: P(0, 0), entities: [line(1), { type: 'INSERT', layer: '0', name: 'IC', insertionPoint: P(0, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0 }] });
    d.blocks.set('IC', { name: 'IC', basePoint: P(1, 0), entities: [line(2)] }); d.blocks.set('*U77', { name: '*U77', basePoint: P(0, 0), entities: [line(2)] });
    d.ltypes.set('KABLO', { name: 'KABLO', pattern: [5, -2], total: 7, desc: 'kablo' }); d.ltypes.set('BAGLI', { name: 'BAGLI', pattern: [1, -2], total: 3, _xdep: 'X' });
    const t = writeDxf2004(d, { version: ver }); ok(t, ver);
    const a = open(t); assert.equal(a.blocks.get('ANTET-Ş').entities.length, 2); assert.equal(a.blocks.get('IC').basePoint.x, 1); assert.ok(!a.blocks.has('*U77'), 'kullanılmayan anonim blok yazılmaz');
    assert.deepEqual(a.ltypes.get('KABLO').pattern.map(Number), [5, -2]); assert.ok(!a.ltypes.has('BAGLI'), 'dış referansın kullanılmayan çizgi tipi yazılmaz');
    // kaynak yaması: yeni tanım, var olan kullanılmayan tanımın düzenlenmesi, yerleşik tipin değişmesi
    a.blocks.set('YENI', { name: 'YENI', basePoint: P(0, 0), entities: [line(5)] }); a.blocks.get('IC').entities.push(line(6)); a.ltypes.set('DOT', { name: 'DOT', pattern: [0, -9], total: 9 });
    const t2 = writeDxf2004(a, { version: ver }); assert.equal(lastPatchReport.mode, 'patch'); ok(t2, ver);
    const b = open(t2); assert.equal(b.blocks.get('YENI').entities.length, 1); assert.equal(b.blocks.get('IC').entities.length, 2); assert.deepEqual(b.ltypes.get('DOT').pattern.map(Number), [0, -9]);
    for (const n of ['ANTET-Ş', 'IC', 'YENI']) b.blocks.delete(n); // PURGE
    const t3 = writeDxf2004(b, { version: ver }); ok(t3, ver); for (const n of ['ANTET-Ş', 'IC', 'YENI']) assert.ok(!open(t3).blocks.has(n));
  }
});

test('belge yeniden yüklenince önceki dosyanın çizgi tipleri yeni çizime geçmez', () => {
  const d = new CadDocument(); d.ltypes.set('ESKI', { name: 'ESKI', pattern: [1, -1], total: 2 });
  d.load({ layers: [], blocks: [], entities: [], header: {} }, 'a.dxf'); assert.ok(!d.ltypes.has('ESKI') && d.ltypes.has('DASHED'));
  d.ltypes.set('ESKI', { name: 'ESKI', pattern: [1, -1], total: 2 }); d.loadNative(new CadDocument().toNative(), 'a.vcad'); assert.ok(!d.ltypes.has('ESKI') && d.ltypes.has('DASHED'));
});

test('sürüm değişince yazılmayan kaynak kayıtları raporlanır (boş pafta, veri tablosu); adlı görünüm ve tablo stili korunur', async () => {
  const d = open(new Uint8Array(fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url)))), src = d._srcDxf.text;
  const r = sourceDrops(src, writeDxf2004(d, { version: 'AC1032' }));
  assert.equal(r.VIEW, undefined); assert.equal(r.TABLESTYLE, undefined); assert.equal(r.LAYOUT, 1); assert.equal(r.ACDBDATATABLE, 1); assert.ok(Object.keys(r).every((k) => /^[A-Z_]/.test(k)) && !r.DICTIONARY);
  assert.deepEqual(sourceDrops(src, writeDxf2004(d, { version: 'AC1018' })), {}, 'yama: kayıp yok'); assert.deepEqual(sourceDrops('', ''), {});
  assert.match(lossLines({ src: r }).lost.join(), /LAYOUT×1/);
  const said = [], app = { fileName: 'a.dxf' };
  const sv = createSaver({ doc: d, app, desktop: { saveFile: async () => 'C:/is/b.dxf' }, EXT: registry, h() {}, toast: (m) => said.push(m), getSysvar: (k, x) => x, setSysvar() {}, updateTitle() {}, writeDxf2004 });
  await sv.exportCopy('dxf2018'); assert.match(said.at(-1), /yazılmayan kaynak kayıtları: .*LAYOUT×1/);
  await sv.exportCopy('dxf2004'); assert.doesNotMatch(said.at(-1), /kaynak kayıtları/);
  // DXF 2000 şablonundan yeni çizim: yama kapalıdır (her sürümde baştan yazılır), kayıp yine bildirilir
  d._tplDxf = d._srcDxf.text; d._srcDxf = d._srcSnap = null;
  for (const f of ['dxf2004', 'dxf2018']) { await sv.exportCopy(f); assert.match(said.at(-1), /yazılmayan kaynak kayıtları: .*LAYOUT×1/, f); }
  d.loadNative(new CadDocument().toNative(), 'b'); assert.equal(d._tplDxf, null, 'sonraki çizime taşınmaz');
  assert.match(fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), /doc\._tplDxf = doc\._srcDxf\?\.text \|\| null;[^\n]*doc\._srcDxf = doc\._srcSnap = null/);
});

test('DXFPATCH = 0 ya da kullanılamayan yama: aynı sürümde baştan yazılırken düşen kaynak kayıtları sessiz kalmaz', async () => {
  const d = open(new Uint8Array(fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url)))), said = [];
  const same = open(writeDxf2004(d, { version: 'AC1018' }).replace('AC1015', 'AC1018')); // aynı kaynak, 2004 başlığıyla
  const mk = (doc) => createSaver({ doc, app: { fileName: 'a.dxf' }, desktop: { saveFile: async () => 'C:/is/b.dxf' }, EXT: registry, h() {}, toast: (m) => said.push(m), getSysvar: (k, x) => x, setSysvar() {}, updateTitle() {}, writeDxf2004 });
  const a = mk(d), b = mk(same);
  try {
    patchOptions.enabled = false;
    await a.exportCopy('dxf2004'); assert.match(said.at(-1), /Sürüm değiştiği için yazılmayan kaynak kayıtları: .*LAYOUT×1/);
    await b.exportCopy('dxf2004'); assert.match(said.at(-1), /Dosya baştan yazıldığı için yazılmayan kaynak kayıtları: .*LAYOUT×1/);
  } finally { patchOptions.enabled = true; }
  await b.exportCopy('dxf2004'); assert.doesNotMatch(said.at(-1), /kaynak kayıtları/, 'yama: kayıp yok');
  same._srcDxf.text = same._srcDxf.text.replace(/^BLOCKS$/m, 'BOZUK'); // yama yapılamaz, baştan yazılır
  await b.exportCopy('dxf2004'); assert.match(said.at(-1), /Dosya baştan yazıldığı için yazılmayan kaynak kayıtları: .*LAYOUT×1/);
});
