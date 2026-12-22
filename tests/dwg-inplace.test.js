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

test('R2018 düzenleme: tüm LINE uç noktaları değişir + LINE ekle + POINT sil, diğer nesneler bayt bayt korunur, LibreDWG doğru okur', async () => {
  const L = await getLib();
  const r = await quiet(() => runInplaceChecks(R2018, { lib: L }));
  assert.equal(r.error, undefined);
  assert.ok(r.noop.sectionsIdentical); assert.ok(r.noop.reread.sameInventory);
  assert.equal(r.edit.modified, 68); assert.equal(r.edit.refused, 0);
  assert.equal(r.edit.added, 1); assert.equal(r.edit.removed, 1);
  // yeniden yazılan: 68 LINE + model uzayı blok kaydı; 1 silindi
  assert.equal(r.edit.rewritten, 69); assert.equal(r.edit.preserved, 474 - 69 - 1); assert.equal(r.edit.unexpected, 0); assert.equal(r.edit.missing, 0); assert.ok(r.edit.crcOk);
  assert.equal(r.edit.handseed, 0x9BE); assert.equal(r.edit.auxOffset, 85);
  assert.deepEqual(r.reread.delta, { LINE: 1, POINT: -1 }); assert.ok(r.reread.deltaAsExpected); assert.ok(r.reread.addedOk); assert.ok(r.reread.removedOk);
  assert.ok(r.reread.linesOk > 0); assert.equal(r.reread.linesBad, 0); assert.equal(r.reread.othersDiff, 0);
});

test('R2018: LINE olmayan nesne LINE gibi düzenlenmez', () => {
  const s = new InplaceR2010(R2018);
  const h = [...s.loc.keys()].find((k) => s.record(k).type !== 19);
  assert.throws(() => s.modifyLine(h, () => {}), /LINE değil/);
});

test('kapatma anahtarı: varsayılan açık, yalnız \'0\' kapatır; sürüm yetenek tablosu', () => {
  assert.equal(inplaceEnabled({}), true);
  assert.equal(inplaceEnabled({ VOLTCAD_DWG_INPLACE: '1' }), true);
  assert.equal(inplaceEnabled({ VOLTCAD_DWG_INPLACE: '0' }), false);
  const prev = process.env.VOLTCAD_DWG_INPLACE; process.env.VOLTCAD_DWG_INPLACE = '0';
  try { assert.throws(() => openInplace(R2000), /kapatılmış/); } finally { if (prev != null) process.env.VOLTCAD_DWG_INPLACE = prev; else delete process.env.VOLTCAD_DWG_INPLACE; }
  assert.ok(openInplace(R2000, { force: true }) instanceof InplaceR2000);
  assert.ok(openInplace(R2018, { force: true }) instanceof InplaceR2010);
  const r2007 = R2000.slice(0, 64); r2007.set([0x41, 0x43, 0x31, 0x30, 0x32, 0x31]);
  assert.throws(() => openInplace(r2007, { force: true }), /Desteklenmeyen DWG sürümü/);
  assert.equal(CAPABILITIES.AC1015.add, true);
  assert.equal(CAPABILITIES.AC1032.edit, true);
  assert.equal(CAPABILITIES.AC1032.add, true); assert.equal(CAPABILITIES.AC1032.remove, true); assert.equal(CAPABILITIES.AC1032.tested, true);
  assert.equal(CAPABILITIES.AC1024.tested, false);
  assert.equal(CAPABILITIES.AC1021.container, null);
});

// ---- inceleme düzeltmeleri (u2-6-dwgpoc-fix) ----
const chainOf = (s, b) => s.chain(b);
const victimIn = (s, b) => s.chain(b).find((h) => { const i = s.open(h); return i.spec?.kind === 'entity' && !i.o.numReactors && !i.o.xdic && !i.o.nolinks; });

test('R2000 blok çözümü: model/kâğıt uzayı başlıktaki $MODEL_SPACE/$PAPER_SPACE\'ten, doğrulanarak', () => {
  const s = new InplaceR2000(R2000);
  assert.equal(s.doc.headerHandles.MODEL_SPACE, 0x1F);
  assert.equal(s.doc.headerHandles.PAPER_SPACE, 0x55);
  assert.equal(s.modelSpace(), 0x1F);
  assert.equal(s.paperSpace(), 0x55, 'etkin kâğıt uzayı 0x55; 0x50 de "*Paper_Space" adını taşır ama etkin değil');
  // başlık bir blok kaydı olmayan nesneyi gösterirse doğrulanmış yedek yola düşülür
  s.doc.headerHandles.MODEL_SPACE = s.open(s.chain(0x1F)[0]).o.layer;
  assert.equal(s.modelSpace(), 0x1F);
  s.doc.headerHandles.PAPER_SPACE = 0x1F; // blok ama adı *PAPER_SPACE değil
  assert.equal(s.paperSpace(), 0);
  assert.throws(() => s.addLine({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }, { block: 0x55 }), /kâğıt uzayına ekleme reddedildi/);
});

test('R2000 kâğıt uzayı: etkin kâğıt uzayına eklenen LINE entmode 1 ve sahip tutamaçsız; blok verilmeden silinince doğru blok güncellenir', async () => {
  const s = new InplaceR2000(R2000);
  const ps = s.paperSpace();
  const before = chainOf(s, ps);
  const nh = s.addLine({ x: 1, y: 1, z: 0 }, { x: 2, y: 2, z: 0 }, { block: ps });
  const out1 = s.save().bytes;
  const s1 = new InplaceR2000(out1);
  const li = s1.open(nh);
  assert.equal(li.o.entmode, 1); assert.equal(li.o.owner, undefined);
  assert.deepEqual(chainOf(s1, ps), [...before, nh]);
  assert.equal(s1.ownerBlock(li), ps);
  // yanlış blokla silme reddedilir, oturum değişmez
  assert.throws(() => s1.deleteEntity(nh, { block: s1.modelSpace() }), /ait değil/);
  assert.equal(s1.replace.size + s1.remove.size, 0);
  s1.deleteEntity(nh);
  const out2 = s1.save().bytes;
  const s2 = new InplaceR2000(out2);
  assert.ok(!s2.doc.objects.has(nh));
  assert.equal(s2.open(ps).o.lastEnt, before.at(-1), '*PAPER_SPACE.lastEnt silinen tutamacı göstermiyor');
  assert.deepEqual(chainOf(s2, ps), before);
  const L = await getLib();
  const r = await quiet(() => runInplaceChecks(out1, { lib: L, maxEdits: 0 }));
  assert.ok(!r.source.fatal);
});

test('R2000 diğer düzen bloğu (0x50): entmode 0 + sahip; blok verilmeden silmede sahip bloğun firstEnt/lastEnt\'i düzelir (sarkan başvuru yok)', () => {
  const s = new InplaceR2000(R2000);
  const blk = 0x50; const before = chainOf(s, blk);
  const nh = s.addLine({ x: 0, y: 0, z: 0 }, { x: 5, y: 5, z: 0 }, { block: blk });
  const s1 = new InplaceR2000(s.save().bytes);
  assert.equal(s1.open(nh).o.entmode, 0); assert.equal(s1.open(nh).o.owner, blk);
  s1.deleteEntity(nh);
  const s2 = new InplaceR2000(s1.save().bytes);
  const bh = s2.open(blk).o;
  assert.ok(s2.doc.objects.has(bh.lastEnt) && s2.doc.objects.has(bh.firstEnt));
  assert.deepEqual(chainOf(s2, blk), before);
});

test('R2000 hep-ya-hiç: ekleme/silme yarıda hata verirse oturum değişmez (yetim kayıt, artmış HANDSEED yok)', () => {
  const s = new InplaceR2000(R2000);
  const layer = s.open(s.chain(s.modelSpace())[0]).o.layer;
  assert.throws(() => s.addLine({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }, { block: layer, layer }), /blok kaydı/);
  assert.equal(s.add.length, 0); assert.equal(s.handseed, 0xBE7);
  // bloğun güncellenmesi (ikinci setRefs) başarısız olsun
  const orig = s.setRefs.bind(s); let n = 0;
  s.setRefs = (h, c) => { if (++n === 2) throw new Error('yapay hata'); return orig(h, c); };
  assert.throws(() => s.addLine({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }), /yapay hata/);
  assert.equal(s.add.length, 0); assert.equal(s.replace.size, 0); assert.equal(s.handseed, 0xBE7); assert.equal(s.log.length, 0);
  n = 0;
  const v = victimIn(s, s.modelSpace());
  assert.throws(() => s.deleteEntity(v), /yapay hata/);
  assert.equal(s.replace.size, 0); assert.equal(s.remove.size, 0); assert.equal(s.log.length, 0);
  s.setRefs = orig;
  s.deleteEntity(v); assert.ok(s.remove.has(v));
  assert.ok(comparePreservation(R2000, s.save().bytes, { expectChanged: new Set(s.replace.keys()), expectRemoved: s.remove }).ok);
});

test('R2000 çizim sırası: sahip bloğunda ACAD_SORTENTS varsa silme reddedilir', () => {
  const s = new InplaceR2000(R2000);
  const ms = s.modelSpace(); const xd = s.open(ms).o.xdic;
  assert.ok(xd);
  const v = victimIn(s, ms);
  assert.equal(s.hasSortents(ms), false);
  s.modify(xd, (o) => { o.items[0].name = 'ACAD_SORTENTS'; });
  assert.equal(s.hasSortents(ms), true);
  assert.throws(() => s.deleteEntity(v), /ACAD_SORTENTS/);
  assert.ok(!s.remove.has(v));
});

test('R2004 yazımı: sayfası olmayan bölümün düz başlık adresi 0 yazılır; bölüm haritası sayfalamadaki boyu yazar', () => {
  const d = parseR2004(R2018);
  const out = writeR2004(d, { 'AcDb:Preview': new Uint8Array(0) }).bytes;
  const dv = new DataView(out.buffer, out.byteOffset);
  assert.equal(dv.getUint32(0x0D, true), 0, 'önizleme adresi');
  assert.notEqual(dv.getUint32(0x20, true), 0, 'özet bilgisi adresi korunur');
  const d2 = parseR2004(out);
  assert.equal(d2.section('AcDb:Preview').data.length, 0);
  const sec = d.sections.find((x) => x.name === 'AcDb:Template'); sec.maxSize = 0;
  const d3 = parseR2004(writeR2004(d).bytes);
  assert.equal(d3.sections.find((x) => x.name === 'AcDb:Template').maxSize, 0x7400);
  assert.ok(same(d3.section('AcDb:Template').data, sec.data));
});
