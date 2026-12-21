// DWG yerinde düzenleme PoC (Ü2.6): R2000 kabı + nesne düzenleme, R2004+ sayfalı kap + LZ77, R2010+ LINE düzenleme,
// LibreDWG (libredwg-web) ile yeniden okuma ve değişmeyen nesnelerin bayt bayt korunması. Örnekler: samples/example_2000.dwg, example_2018.dwg
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LibreDwg } from '@mlightcad/libredwg-web';
import { parseR2000, writeR2000, encodeObjectMap, readObjectMap } from '../src/dwg/inplace/r2000file.js';
import { InplaceR2000, comparePreservation, dataRoundTrips } from '../src/dwg/inplace/edit.js';
import { parseR2004, writeR2004, compress2004, decompress2004, pageChecksum } from '../src/dwg/inplace/r2004file.js';
import { InplaceR2010 } from '../src/dwg/inplace/r2010edit.js';
import { runInplaceChecks } from '../src/dwg/inplace/harness.js';
import { openInplace, inplaceEnabled, CAPABILITIES } from '../src/dwg/inplace/index.js';

const R2000 = new Uint8Array(fs.readFileSync('samples/example_2000.dwg'));
const R2018 = new Uint8Array(fs.readFileSync('samples/example_2018.dwg'));
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
let lib = null;
const getLib = async () => {
  if (lib) return lib;
  lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  return lib;
};
/** LibreDWG okuma uyarılarını sustur */
async function quiet(fn) { const l = console.log; console.log = () => {}; try { return await fn(); } finally { console.log = l; } }

test('R2000 kabı: CRC\'ler tutar, değişiklik yapmadan yazım bayt bayt aynı', () => {
  const d = parseR2000(R2000);
  assert.equal(d.version, 'AC1015');
  assert.ok(d.fileHeaderCrcOk && d.classesCrcOk && d.objectMapCrcOk && d.second.crcOk);
  assert.equal(d.objectCrcBad, 0);
  assert.equal(d.objects.size, 750);
  assert.equal(d.handseed.value, 0xBE7);
  assert.equal(d.second.handles[0].value, 0xBE7, 'ikinci başlık HANDSEED');
  assert.ok(same(writeR2000(d).bytes, R2000));
});

test('R2000 kabı: nesne haritası AutoCAD bölümlemesiyle yeniden üretilir; HANDSEED değişince başlık ve ikinci başlık güncellenir', () => {
  const d = parseR2000(R2000);
  const locs = [...d.objects.values()].map((o) => [o.h, o.at]).sort((a, b) => a[0] - b[0]);
  const enc = encodeObjectMap(locs);
  assert.ok(same(enc, R2000.subarray(d.regions.mapAt, d.regions.mapEnd)));
  assert.equal(readObjectMap(enc, 0).map.size, 750);
  const big = writeR2000(d, { handseed: 0x1234567 }).bytes;
  const d2 = parseR2000(big);
  assert.equal(d2.handseed.value, 0x1234567);
  assert.equal(d2.second.handles[0].value, 0x1234567);
  const aux = d2.locators.find((l) => l.nr === 5);
  assert.equal(new DataView(big.buffer).getUint32(aux.at + 79, true), 0x1234567, 'AuxHeader HANDSEED kopyası');
  assert.ok(d2.fileHeaderCrcOk && d2.second.crcOk && d2.objectMapCrcOk);
  assert.equal(d2.objectCrcBad, 0);
  // başlık bölümü 2 bayt büyüdü; sınıflar ve nesneler kaydı, hepsi aynı
  assert.equal(d2.locators.find((l) => l.nr === 1).at, d.locators.find((l) => l.nr === 1).at + 2);
  for (const [h, o] of d.objects) assert.ok(same(o.rec, d2.objects.get(h).rec));
});

test('R2000 düzenleme: LINE değiştir + LINE ekle + POINT sil — değişmeyenler bayt bayt, LibreDWG beklenen farkı okur', async () => {
  const L = await getLib();
  const r = await quiet(() => runInplaceChecks(R2000, { lib: L }));
  assert.equal(r.error, undefined);
  assert.ok(r.noop.identical);
  assert.equal(r.edit.refused, 0);
  assert.equal(r.edit.unexpected, 0); assert.equal(r.edit.missing, 0); assert.ok(r.edit.crcOk);
  assert.ok(r.edit.preserved >= r.edit.total - r.edit.modified - 6, `korunan ${r.edit.preserved}/${r.edit.total}`);
  assert.ok(!r.reread.fatal);
  assert.ok(r.reread.sameErrorAsSource);
  assert.deepEqual(r.reread.delta, { LINE: 1, POINT: -1 });
  assert.equal(r.reread.linesBad, 0); assert.ok(r.reread.linesOk > 0);
  assert.equal(r.reread.othersDiff, 0);
  assert.ok(r.reread.addedOk); assert.ok(r.reread.removedOk);
});

test('R2000 düzenleme: bağsız (nolinks) komşu açık bağa çevrilir, zincir tutarlı kalır; ekleme/silme sonrası yeniden açılabilir', () => {
  const s = new InplaceR2000(R2000);
  const ms = s.modelSpace(); const chain = s.chain(ms);
  const nl = chain.findIndex((h, i) => i > 0 && i < chain.length - 1 && s.open(chain[i - 1]).o.nolinks && !s.open(h).o.numReactors && !s.open(h).o.xdic && s.open(h).spec?.kind === 'entity');
  assert.ok(nl > 0, 'önceki komşusu bağsız silinebilir varlık bulundu');
  const victim = chain[nl];
  s.deleteEntity(victim);
  const nh = s.addLine({ x: 1, y: 2, z: 0 }, { x: 3, y: 4, z: 0 });
  const out = s.save().bytes;
  const s2 = new InplaceR2000(out);
  const ch2 = s2.chain(s2.modelSpace());
  assert.equal(ch2.length, chain.length);
  assert.ok(!ch2.includes(victim));
  assert.equal(ch2.at(-1), nh);
  assert.equal(s2.open(chain[nl - 1]).o.nolinks, 0, 'komşunun nolinks biti sıfırlandı');
  assert.equal(s2.open(chain[nl - 1]).o.next, chain[nl + 1]);
  assert.deepEqual(s2.open(nh).o.p2, { x: 3, y: 4, z: 0 });
  const pres = comparePreservation(R2000, out, { expectChanged: new Set(s.replace.keys()), expectRemoved: s.remove });
  assert.ok(pres.ok);
  assert.equal(s2.doc.handseed.value, 0xBE8);
});

test('R2000 güvenlik kapısı: tanımın birebir üretemediği nesne düzenlenmez (sessiz kayıp yok)', () => {
  const s = new InplaceR2000(R2000);
  const bad = [...s.doc.objects.keys()].find((h) => { const i = s.open(h); return i.spec && i.complete && !dataRoundTrips(i); });
  assert.ok(bad, 'birebir yeniden kodlanamayan bir nesne var (MTEXT/BLOCK_HEADER)');
  assert.throws(() => s.modify(bad, () => {}), /güvenle yeniden kodlanamıyor/);
  assert.equal(s.replace.size, 0);
});

test('R2004 LZ77: AutoCAD sıkıştırması açılır; kendi sıkıştırmamız (literal ve açgözlü) geri açılır', () => {
  const d = parseR2004(R2018);
  assert.ok(d.header.crcOk); assert.ok(d.pageMap.sumOk); assert.ok(d.sectionMap.sumOk); assert.equal(d.pageSumBad, 0);
  assert.equal(d.sections.length, 14);
  assert.equal(d.section('AcDb:AcDbObjects').data.length, 238919);
  for (const s of d.sections) {
    if (s.data.length < 4) continue;
    for (const lv of [0, 1]) assert.ok(same(decompress2004(compress2004(s.data, lv), s.data.length), s.data), `${s.name} düzey ${lv}`);
  }
  let x = 12345; const rnd = new Uint8Array(70000).map(() => { x = (x * 1103515245 + 12345) >>> 0; return (x >>> 24) & 0x0F; });
  assert.ok(same(decompress2004(compress2004(rnd, 1), rnd.length), rnd));
  assert.equal(pageChecksum(0, new Uint8Array([1, 2, 3])), ((1 + 3 + 6) << 16 | 6) >>> 0);
});

test('R2018 kabı: yeniden sayfalama + sıkıştırma; bölümler aynı, LibreDWG aynı envanteri okur', async () => {
  const L = await getLib();
  const d = parseR2004(R2018);
  for (const level of [0, 1]) {
    const out = writeR2004(d, {}, { level }).bytes;
    const d2 = parseR2004(out);
    assert.ok(d2.header.crcOk && d2.pageMap.sumOk && d2.sectionMap.sumOk && !d2.pageSumBad);
    for (const s of d.sections) assert.ok(same(d2.section(s.name).data, s.data), s.name);
    const r = await quiet(() => runInplaceChecks(out, { lib: L, maxEdits: 0 }));
    assert.equal(r.source.objects, 474, `düzey ${level}`);
  }
});

test('R2018 düzenleme: tüm LINE uç noktaları değişir, diğer nesneler bayt bayt korunur, LibreDWG doğru okur', async () => {
  const L = await getLib();
  const r = await quiet(() => runInplaceChecks(R2018, { lib: L }));
  assert.equal(r.error, undefined);
  assert.ok(r.noop.sectionsIdentical); assert.ok(r.noop.reread.sameInventory);
  assert.equal(r.edit.modified, 68); assert.equal(r.edit.refused, 0);
  assert.equal(r.edit.preserved, 474 - 68); assert.equal(r.edit.unexpected, 0); assert.ok(r.edit.crcOk);
  assert.deepEqual(r.reread.delta, {});
  assert.ok(r.reread.linesOk > 0); assert.equal(r.reread.linesBad, 0); assert.equal(r.reread.othersDiff, 0);
});

test('R2018: LINE olmayan nesne LINE gibi düzenlenmez', () => {
  const s = new InplaceR2010(R2018);
  const h = [...s.loc.keys()].find((k) => s.record(k).type !== 19);
  assert.throws(() => s.modifyLine(h, () => {}), /LINE değil/);
});

test('özellik bayrağı: kapalıyken openInplace reddeder; sürüm yetenek tablosu', () => {
  assert.equal(inplaceEnabled({}), false);
  assert.equal(inplaceEnabled({ VOLTCAD_DWG_INPLACE: '1' }), true);
  const prev = process.env.VOLTCAD_DWG_INPLACE; delete process.env.VOLTCAD_DWG_INPLACE;
  try { assert.throws(() => openInplace(R2000), /kapalıdır/); } finally { if (prev != null) process.env.VOLTCAD_DWG_INPLACE = prev; }
  assert.ok(openInplace(R2000, { force: true }) instanceof InplaceR2000);
  assert.ok(openInplace(R2018, { force: true }) instanceof InplaceR2010);
  const r2007 = R2000.slice(0, 64); r2007.set([0x41, 0x43, 0x31, 0x30, 0x32, 0x31]);
  assert.throws(() => openInplace(r2007, { force: true }), /Desteklenmeyen DWG sürümü/);
  assert.equal(CAPABILITIES.AC1015.add, true);
  assert.equal(CAPABILITIES.AC1032.edit, true);
  assert.equal(CAPABILITIES.AC1021.container, null);
});
