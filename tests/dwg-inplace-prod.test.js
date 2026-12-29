// DWG yerinde kayıt — üretim adımı (Ü2.6): R2010+ ekleme/silme, $HANDSEED, blok sahiplik listesi, iki aşamalı doğrulama,
// kayıt planı (VoltCAD belgesi → DWG işlemleri), özgün baytların saklanması, kayıt işleyicisi. Örnekler: samples/example_2000.dwg,
// samples/example_2018.dwg (AutoCAD üretimi; depoda).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { InplaceR2010 } from '../src/dwg/inplace/r2010edit.js';
import {
  parseClasses2010, locateHandseed2010, spliceHandseed2010, patchAuxHandseed, parseBlockHeader2010, rewriteBlockOwned2010,
  encodeLine2010, readLine2010, entityHandles2010, parseRecord2010, maintOf, sectionLayout,
} from '../src/dwg/inplace/r2010obj.js';
import { saveInplace, buildInplace, inplaceSupport } from '../src/dwg/inplace/save.js';
import { verifyContainer, verifyWithLibredwg, libredwgSnapshot } from '../src/dwg/inplace/verify.js';
import { snapshotDoc, planInplace } from '../src/dwg/inplace/plan.js';
import { dwgSourceOf } from '../src/dwg/inplace/source.js';
import { trInplaceMsg } from '../src/dwg/inplace/messages.js';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';
import { registerSaveHandler, runSaveHandlers } from '../src/ext-api.js';

const R2000 = new Uint8Array(fs.readFileSync('samples/example_2000.dwg'));
const R2018 = new Uint8Array(fs.readFileSync('samples/example_2018.dwg'));
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
let lib = null;
const getLib = async () => (lib ||= await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/'));
async function quiet(fn) { const l = console.log; console.log = () => {}; try { return await fn(); } finally { console.log = l; } }
const sec = (s, name) => s.doc.section(name).data;

test('R2007+ bölümleri: sınıflar dize akışından, $HANDSEED ana akışta (AC1032), AuxHeader kopyası 85. baytta', () => {
  const s = new InplaceR2010(R2018);
  const m = maintOf(R2018);
  const C = parseClasses2010(sec(s, 'AcDb:Classes'), s.version, m);
  assert.equal(C.max, 534);
  assert.equal(C.byNum[500].dxf, 'ACDBDICTIONARYWDFLT');
  assert.ok(Object.values(C.byNum).every((c) => c.dxf.length > 0));
  const hs = locateHandseed2010(sec(s, 'AcDb:Header'), s.version, m);
  assert.equal(hs.value, 0x9BD);
  assert.ok(hs.value > Math.max(...s.loc.keys()));
  assert.ok(sectionLayout(sec(s, 'AcDb:Header'), s.version, m).crcOk);
  // aynı boy: bölüm boyu değişmez, CRC tutar; uzun: 1 bayt büyür, sonraki bitler kayar ama alan yine okunur
  const a = spliceHandseed2010(sec(s, 'AcDb:Header'), s.version, m, 0x9BE);
  assert.equal(a.length, sec(s, 'AcDb:Header').length); assert.equal(locateHandseed2010(a, s.version, m).value, 0x9BE);
  const b = spliceHandseed2010(sec(s, 'AcDb:Header'), s.version, m, 0x12345);
  assert.equal(b.length, sec(s, 'AcDb:Header').length + 1); assert.equal(locateHandseed2010(b, s.version, m).value, 0x12345);
  assert.ok(sectionLayout(b, s.version, m).crcOk);
  const aux = patchAuxHandseed(sec(s, 'AcDb:AuxHeader'), 0x9BD, 0x9BE);
  assert.equal(aux.offset, 85);
  assert.equal(patchAuxHandseed(sec(s, 'AcDb:AuxHeader'), 0x1234, 0x9BE).offset, -1, 'eşleşmeyen değer yazılmaz');
});

test('R2007+ BLOCK_HEADER: sahiplik listesi BLOCK/ENDBLK ile doğrulanır, değişmeden yeniden yazım bayt bayt aynı', () => {
  const s = new InplaceR2010(R2018);
  const bs = s.blocks();
  assert.equal(bs.length, 16);
  const ms = s.block(s.modelSpace());
  assert.equal(ms.h, 0x1F); assert.equal(ms.name, '*Model_Space'); assert.equal(ms.owned, 68); assert.equal(ms.xdic, 0x38C);
  for (const b of bs) {
    const c = s.cur(b.h);
    assert.ok(same(rewriteBlockOwned2010(c.b, b), c.b.subarray(c.at, c.at + b.p.len)), `blok ${b.h.toString(16)}`);
  }
  // düzen uymazsa (BLOCK yerine başka tür) reddedilir
  const c = s.cur(0x1F);
  assert.throws(() => parseBlockHeader2010(c.b, c.at, s.version, () => 0), /BLOCK\/ENDBLK/);
});

test('R2010+ LINE kodlayıcısı: dosyadaki sade LINE kayıtlarını AutoCAD ile bayt bayt aynı üretir (kodlayıcı kapısı)', () => {
  const s = new InplaceR2010(R2018); const ob = s.objSec.data;
  let n = 0;
  for (const [h, at] of s.loc) {
    const L = readLine2010(ob, at, s.version); if (!L) continue;
    const c = L.c; if (c.eed || c.picture || c.numReactors || !c.noXdic || c.ci > 256) continue;
    const H = entityHandles2010(ob, L.p, c);
    const rec = encodeLine2010({ handle: h, version: s.version, entmode: c.entmode, owner: H.owner, layer: H.layer, color: c.ci, p1: L.p1, p2: L.p2, thickness: L.thickness, extrusion: L.extrusion });
    assert.ok(same(rec, ob.subarray(at, at + L.p.len)), `LINE ${h.toString(16)}`); n++;
  }
  assert.ok(n >= 5);
  assert.doesNotThrow(() => s.encoderGate());
});

test('R2018 yerinde kayıt: LINE değiştir + ekle + POINT sil — kap ve LibreDWG doğrulaması geçer, ikinci kayıt da çalışır', async () => {
  const L = await getLib();
  const ops = [
    { op: 'modify', h: 0x8B, type: 'LINE', p1: { x: 1, y: 2 }, p2: { x: 30, y: 40 } },
    { op: 'add', type: 'LINE', p1: { x: 0, y: 0 }, p2: { x: 100, y: 50 }, layer: 0x10 },
    { op: 'delete', h: 0x177 },
  ];
  const r = await quiet(() => saveInplace(R2018, ops, { lib: L }));
  assert.ok(r.ok, r.reason + ' ' + (r.problems || []).join('; '));
  assert.equal(r.version, 'AC1032'); assert.equal(r.tested, true);
  assert.deepEqual(r.added, [{ index: 1, h: 0x9BD }]);
  assert.deepEqual(r.report.delta, { LINE: 1, POINT: -1 });
  assert.equal(r.report.preserved, 474 - 3, 'yalnız LINE 8B, model uzayı blok kaydı ve silinen POINT dışında hepsi bayt bayt');
  const s2 = new InplaceR2010(r.bytes);
  assert.equal(s2.handseedInfo.value, 0x9BE);
  assert.equal(s2.block(0x1F).owned, 68);
  assert.ok(s2.block(0x1F).entities.some((e) => e.abs === 0x9BD));
  const snap = await quiet(() => libredwgSnapshot(L, r.bytes));
  assert.equal(snap.ents.get('9BD').layer, '0');
  assert.deepEqual(snap.ents.get('9BD').endPoint, { x: 100, y: 50, z: 0 });
  // ikinci tur: çıktı yeniden açılıp kaydedilir (tutamaç ayırma 0x9BE'den sürer)
  const r2 = await quiet(() => saveInplace(r.bytes, [{ op: 'add', type: 'LINE', p1: { x: 5, y: 5 }, p2: { x: 6, y: 7 }, layer: 0x10, color: 1 }, { op: 'delete', h: 0x9BD }], { lib: L }));
  assert.ok(r2.ok, r2.reason + ' ' + (r2.problems || []).join('; '));
  assert.deepEqual(r2.added, [{ index: 0, h: 0x9BE }]);
  const snap2 = await quiet(() => libredwgSnapshot(L, r2.bytes));
  assert.equal(snap2.ents.get('9BE').colorIndex, 1); assert.equal(snap2.ents.has('9BD'), false);
});

test('R2018: $HANDSEED bayt sayısı büyüyünce başlık bölümü bir bayt uzar; dosya yine doğrulanır', async () => {
  const L = await getLib();
  const s = new InplaceR2010(R2018);
  s.handseedInfo; s.handseed = 0x10000; // 2 → 3 bayt
  const h = s.addLine({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }, { layer: 0x10 });
  assert.equal(h, 0x10000);
  const out = s.save().bytes;
  const cont = verifyContainer(R2018, out, s);
  assert.ok(cont.ok, cont.problems.join('; '));
  const s2 = new InplaceR2010(out);
  assert.equal(s2.handseedInfo.value, 0x10001);
  assert.equal(s2.doc.section('AcDb:Header').data.length, s.doc.section('AcDb:Header').data.length + 1);
  const v = await quiet(() => verifyWithLibredwg(L, R2018, out, { added: [{ h, type: 'LINE', p1: { x: 0, y: 0, z: 0 }, p2: { x: 1, y: 1, z: 0 }, layer: 0x10, color: 256 }] }));
  assert.ok(v.ok, v.problems.join('; '));
});

test('R2000 yerinde kayıt: üretim girişi aynı işlemleri doğrulayarak yazar', async () => {
  const L = await getLib();
  const r = await quiet(() => saveInplace(R2000, [
    { op: 'modify', h: 0x8B, type: 'LINE', p1: { x: 1, y: 2 }, p2: { x: 30, y: 40 } },
    { op: 'add', type: 'LINE', p1: { x: 0, y: 0 }, p2: { x: 100, y: 50 }, layer: 0x10 },
    { op: 'delete', h: 0x177 },
  ], { lib: L }));
  assert.ok(r.ok, r.reason + ' ' + (r.problems || []).join('; '));
  assert.equal(r.version, 'AC1015');
  assert.deepEqual(r.report.delta, { LINE: 1, POINT: -1 });
  assert.deepEqual(r.added, [{ index: 1, h: 0xBE7 }]);
});

test('reddetme: desteklenmeyen sürüm, doğrulayıcı yok, desteklenmeyen silme — bayt üretilmez', async () => {
  const L = await getLib();
  const fake = R2018.slice(); fake.set([0x41, 0x43, 0x31, 0x30, 0x31, 0x38]); // AC1018
  const a = saveInplace(fake, [], { lib: L });
  assert.equal(a.ok, false); assert.equal(a.stage, 'version'); assert.equal(a.bytes, undefined);
  assert.equal(inplaceSupport('AC1021').ok, false); assert.equal(inplaceSupport('AC1032').ok, true); assert.equal(inplaceSupport('AC1024').tested, false);
  const b = saveInplace(R2018, [], { lib: null });
  assert.equal(b.ok, false); assert.equal(b.stage, 'verify');
  const s = new InplaceR2010(R2018);
  const ins = s.block(0x1F).entities.map((e) => e.abs).find((h) => s.typeOf(h) === 7); // INSERT
  const c = await quiet(() => saveInplace(R2018, [{ op: 'delete', h: ins }], { lib: L }));
  assert.equal(c.ok, false); assert.equal(c.stage, 'build'); assert.match(c.reason, /desteklenmiyor/);
  // hep-ya-hiç: ikinci işlem başarısızsa ilki de uygulanmaz
  assert.throws(() => buildInplace(R2018, [{ op: 'add', type: 'LINE', p1: { x: 0, y: 0 }, p2: { x: 1, y: 1 }, layer: 0x10 }, { op: 'delete', h: ins }]));
  // kâğıt uzayına ekleme reddedilir ($PAPER_SPACE R2007+'ta çözülmüyor)
  assert.throws(() => s.addLine({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }, { block: 0x55, layer: 0x10 }), /Kâğıt alanına/);
});

test('doğrulama hasarı yakalar: bozuk kayıt kap denetiminden, yanlış beklenti LibreDWG denetiminden geçmez', async () => {
  const L = await getLib();
  const built = buildInplace(R2000, [{ op: 'modify', h: 0x8B, type: 'LINE', p1: { x: 1, y: 2 }, p2: { x: 30, y: 40 } }]);
  assert.ok(verifyContainer(R2000, built.bytes, built.session).ok);
  // dokunulmamış bir nesnenin bir baytını boz
  const bad = built.bytes.slice(); const o = built.session.doc.objects.get(0x177); bad[o.at + 6] ^= 0x10;
  assert.equal(verifyContainer(R2000, bad, built.session).ok, false);
  // LibreDWG: beklenen uç nokta farklıysa ya da beklenmeyen silme varsa
  const v1 = await quiet(() => verifyWithLibredwg(L, R2000, built.bytes, { modified: [{ h: 0x8B, type: 'LINE', p1: { x: 1, y: 2, z: 0 }, p2: { x: 31, y: 40, z: 0 } }] }));
  assert.equal(v1.ok, false); assert.ok(v1.problems.some((p) => /uç noktaları/.test(p)));
  const del = buildInplace(R2018, [{ op: 'delete', h: 0x177 }]);
  const v2 = await quiet(() => verifyWithLibredwg(L, R2018, del.bytes, {}));
  assert.equal(v2.ok, false); assert.ok(v2.problems.some((p) => /envanteri|Nesne sayısı|kayboldu/.test(p)));
  // R2018 kap: bölüm baytı bozulursa
  const b18 = buildInplace(R2018, [{ op: 'modify', h: 0x8B, type: 'LINE', p1: { x: 1, y: 2 }, p2: { x: 3, y: 4 } }]);
  assert.ok(verifyContainer(R2018, b18.bytes, b18.session).ok);
  const x = b18.bytes.slice(); x[0x200] ^= 0xFF;
  assert.equal(verifyContainer(R2018, x, b18.session).ok, false);
});

async function loadDoc(bytes, name = 'ornek.dwg') {
  const L = await getLib();
  const out = await quiet(() => parseDrawing(L, { Dwg_File_Type, Dwg_Object_Type }, name, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)));
  const doc = new CadDocument(); doc.load(out, name);
  return { doc, out, snap: snapshotDoc(doc, { version: out.dwgSource.version, layers: out.layers }) };
}
const itemOf = (doc, pred) => [...doc.items.values()].find((it) => pred(it.e));

test('özgün baytlar: DWG açılışında saklanır (yalnız desteklenen sürümler), DXF\'te yok', async () => {
  const { out } = await loadDoc(R2018);
  assert.equal(out.dwgSource.version, 'AC1032'); assert.ok(same(out.dwgSource.bytes, R2018));
  assert.equal(dwgSourceOf(new TextEncoder().encode('0\nSECTION\n'.repeat(40))), null);
  const r2004 = R2018.slice(); r2004.set([0x41, 0x43, 0x31, 0x30, 0x31, 0x38]);
  assert.deepEqual(dwgSourceOf(r2004), { version: 'AC1018', size: R2018.length });
});

test('kayıt planı: değişmeyen belge boş plan; LINE uç noktası → modify, sade yeni LINE → add, silinen POINT → delete', async () => {
  for (const bytes of [R2018, R2000]) {
    const { doc, out, snap } = await loadDoc(bytes);
    const p0 = planInplace(doc, snap);
    assert.ok(p0.ok, p0.reasons.join('; ')); assert.equal(p0.ops.length, 0);
    const line = itemOf(doc, (e) => e.type === 'LINE' && e.handle === '8B');
    const pt = itemOf(doc, (e) => e.type === 'POINT');
    doc.items.get(line.id).e = { ...structuredClone(line.e), endPoint: { x: 9, y: 9, z: 0 } };
    doc.items.delete(pt.id); doc.order = doc.order.filter((i) => i !== pt.id);
    doc.addEntities('x', [{ type: 'LINE', layer: '0', colorIndex: 256, lineType: '', isVisible: true, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 50, y: 50, z: 0 } }]);
    const p = planInplace(doc, snap);
    assert.ok(p.ok, p.reasons.join('; '));
    assert.deepEqual(p.counts, { modify: 1, add: 1, delete: 1 });
    assert.equal(p.ops.find((o) => o.op === 'add').layer, 0x10);
    assert.equal(p.newItems.length, 1);
    const L = await getLib();
    const r = await quiet(() => saveInplace(out.dwgSource.bytes, p.ops, { lib: L }));
    assert.ok(r.ok, r.reason + ' ' + (r.problems || []).join('; '));
  }
});

test('kayıt planı: desteklenmeyen her değişiklik planı reddeder (kullanıcı verisi kaybolmaz)', async () => {
  const fresh = async () => loadDoc(R2018);
  { const { doc, snap } = await fresh(); const it = itemOf(doc, (e) => e.type === 'LINE'); doc.items.get(it.id).e = { ...it.e, colorIndex: 3 };
    const p = planInplace(doc, snap); assert.equal(p.ok, false); assert.match(p.reasons.join(), /LINE .* değişti/); }
  { const { doc, snap } = await fresh(); doc.addEntities('x', [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 5 }]);
    const p = planInplace(doc, snap); assert.equal(p.ok, false); assert.match(p.reasons.join(), /yeni CIRCLE/); }
  { const { doc, snap } = await fresh(); doc.addEntities('x', [{ type: 'LINE', layer: '0', lineType: 'DASHED', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } }]);
    const p = planInplace(doc, snap); assert.equal(p.ok, false); assert.match(p.reasons.join(), /çizgi tipi/); }
  { const { doc, snap } = await fresh(); const ins = itemOf(doc, (e) => e.type === 'INSERT'); doc.items.delete(ins.id); doc.order = doc.order.filter((i) => i !== ins.id);
    const p = planInplace(doc, snap); assert.equal(p.ok, false); assert.match(p.reasons.join(), /INSERT .* silindi/); }
  { const { doc, snap } = await fresh(); doc.layers.get('0').color = '#ff0000';
    const p = planInplace(doc, snap); assert.equal(p.ok, false); assert.match(p.reasons.join(), /katman, blok/); }
  { const { doc, snap } = await fresh(); doc.order = [...doc.order].reverse();
    const p = planInplace(doc, snap); assert.equal(p.ok, false); assert.match(p.reasons.join(), /çizim sırası/); }
  { const { doc } = await fresh(); const p = planInplace(doc, null); assert.equal(p.ok, false); }
});

test('ileti çevirisi: statik ve şablonlu iletiler arayüz diline çevrilir', () => {
  const tr = (s, p) => (s === '{h} nesnesinin sahibi olan blok kaydı bulunamadı' ? `no owner ${p.h}` : s === 'çizim sırası değişti' ? 'draw order changed' : s);
  assert.equal(trInplaceMsg('çizim sırası değişti', tr), 'draw order changed');
  assert.equal(trInplaceMsg('1F nesnesinin sahibi olan blok kaydı bulunamadı', tr), 'no owner 1F');
  assert.equal(trInplaceMsg('bilinmeyen ileti', tr), 'bilinmeyen ileti');
});

test('kayıt işleyicisi: ilk true dönen işleyicide durur, hatalı işleyici yok sayılır', async () => {
  const calls = [];
  const off1 = registerSaveHandler(async () => { calls.push(1); throw new Error('x'); });
  const off2 = registerSaveHandler(async (ctx) => { calls.push(2); return ctx.format === 'dwg'; });
  const off3 = registerSaveHandler(async () => { calls.push(3); return true; });
  const warn = console.warn; console.warn = () => {};
  try {
    assert.equal(await runSaveHandlers({ format: 'dwg' }), true); assert.deepEqual(calls, [1, 2]);
    calls.length = 0; assert.equal(await runSaveHandlers({ format: 'dxf' }), true); assert.deepEqual(calls, [1, 2, 3]);
  } finally { off1(); off2(); off3(); console.warn = warn; }
  assert.equal(await runSaveHandlers({}), false);
});

test('arayüz modülü: komut, inceleme modu sınıfı ve doğrulama notu kaynakta', () => {
  const src = fs.readFileSync(new URL('../src/ext/dwginplace.js', import.meta.url), 'utf8');
  assert.match(src, /registerCommand\(\['DWGSAVEBACK'/);
  assert.match(src, /registerSaveHandler\(/);
  assert.match(src, /Dosya AutoCAD\\'de denenmedi, yalnız program içinde yeniden okunarak doğrulandı\. Teslimden önce AutoCAD\\'de açıp AUDIT çalıştırın/);
  const mode = fs.readFileSync(new URL('../src/review/mode.js', import.meta.url), 'utf8');
  assert.match(mode, /'dwgsaveback'/);
});
