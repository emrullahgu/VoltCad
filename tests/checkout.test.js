// Dosya kilidi / dış değişiklik — oluşturucu tarafı saf mantık (src/checkout.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { docPathOf, samePath, baseName, parsePrefs, fmtBytes, fmtTime, badgeModel, lockPrompt, changePrompt, entitySig, diffEntities, diffSummary } from '../src/checkout.js';
import { budget } from './_env.js';

test('docPathOf: kaydedilen yol açılandan önce gelir; yalnız DWG/DXF/VCAD', () => {
  assert.equal(docPathOf({ filePath: 'C:\\a\\x.dwg', savePath: null }), 'C:\\a\\x.dwg');
  assert.equal(docPathOf({ filePath: 'C:\\a\\x.dwg', savePath: 'C:\\a\\x_rev.dxf' }), 'C:\\a\\x_rev.dxf');
  assert.equal(docPathOf({ filePath: 'C:\\a\\p.vcad' }), 'C:\\a\\p.vcad');
  // Ü2.6: DXF kaydından sonra DWG'ye yerinde kaydedildi → kilit / izleme DWG'de; yeni DXF kaydı ya da başka çizim → eski kural
  const dw = { filePath: 'C:\\a\\x.dwg', savePath: 'C:\\a\\x.dxf', dwgSaved: { path: 'C:\\a\\x.dwg', savePath: 'C:\\a\\x.dxf' } };
  assert.equal(docPathOf(dw), 'C:\\a\\x.dwg');
  assert.equal(docPathOf({ ...dw, savePath: 'C:\\a\\y.dxf' }), 'C:\\a\\y.dxf');
  assert.equal(docPathOf({ ...dw, dwgSaved: null }), 'C:\\a\\x.dxf');
  assert.equal(docPathOf({ ...dw, filePath: 'C:\\a\\z.dwg' }), 'C:\\a\\x.dxf');
  assert.equal(docPathOf({ filePath: null, savePath: null }), null);
  assert.equal(docPathOf({ filePath: 'C:\\a\\resim.png' }), null);
  assert.equal(docPathOf(null), null);
});

test('samePath / baseName', () => {
  assert.ok(samePath('C:\\Proje\\A.DXF', 'c:/proje/a.dxf'));
  assert.ok(!samePath('C:\\a.dxf', 'C:\\b.dxf'));
  assert.ok(samePath(null, undefined));
  assert.ok(!samePath('a.dxf', null));
  assert.equal(baseName('C:\\x\\y\\pano.dxf'), 'pano.dxf');
  assert.equal(baseName('/x/y.dwg'), 'y.dwg');
});

test('parsePrefs: bozuk/eksik → varsayılan (kilit ve izleme açık)', () => {
  assert.deepEqual(parsePrefs(null), { lock: true, watch: true });
  assert.deepEqual(parsePrefs('{bozuk'), { lock: true, watch: true });
  assert.deepEqual(parsePrefs('{"lock":false}'), { lock: false, watch: true });
  assert.deepEqual(parsePrefs('{"lock":"hayır","watch":false}'), { lock: true, watch: false });
});

test('fmtBytes / fmtTime', () => {
  assert.equal(fmtBytes(512), '512 B');
  assert.equal(fmtBytes(1536), '1,50 KB');
  assert.equal(fmtBytes(3.4 * 1048576), '3,40 MB');
  assert.equal(fmtBytes(25 * 1048576), '25,0 MB');
  assert.equal(fmtBytes(-1), '?');
  assert.equal(fmtTime(new Date(2026, 10, 28, 9, 5, 7).getTime()), '28.11.2026 09:05:07');
  assert.equal(fmtTime(NaN), '?');
});

test('badgeModel: kilit sizde / salt okunur / kilitsiz / gizli', () => {
  assert.equal(badgeModel({ path: null, mode: 'held' }), null);
  assert.equal(badgeModel({ path: 'a.dxf', mode: 'none' }), null);
  assert.equal(badgeModel({ path: 'a.dxf', mode: 'held' }).text, 'KİLİT');
  const ro = badgeModel({ path: 'C:\\a.dxf', mode: 'readonly', desc: 'ali (SAHA)' });
  assert.equal(ro.text, 'SALT OKUNUR'); assert.match(ro.title, /ali \(SAHA\)/);
  assert.match(badgeModel({ path: 'a.dxf', mode: 'error', error: 'EACCES' }).title, /EACCES/);
});

test('lockPrompt: geçerli kilitte varsayılan salt okunur, bayatta devral', () => {
  const f = lockPrompt({ state: 'foreign', desc: 'ali (SAHA-PC)' }, 'pano.dxf');
  assert.equal(f.title, 'Dosya kullanımda');
  assert.match(f.text[0], /pano\.dxf şu anda düzenleniyor: ali \(SAHA-PC\)/);
  assert.equal(f.choices.find((c) => c.primary).key, 'readonly');
  const s = lockPrompt({ state: 'stale', reason: 'süreç kapalı', desc: 'emre (OFIS)' }, 'pano.dxf');
  assert.equal(s.choices.find((c) => c.primary).key, 'takeover');
  assert.match(s.text[1], /artık çalışmıyor/);
  assert.deepEqual(s.choices.map((c) => c.key).sort(), ['readonly', 'takeover']);
  // zaman aşımı kesin değil (makinelerin saati farklı olabilir): varsayılan salt okunur; kendi kilidinde devral
  const z = lockPrompt({ state: 'stale', reason: 'zaman aşımı', desc: 'ali (SAHA)' }, 'pano.dxf');
  assert.equal(z.choices.find((c) => c.primary).key, 'readonly');
  assert.match(z.text[1], /saatleri farklıysa/);
  assert.equal(lockPrompt({ state: 'stale', reason: 'zaman aşımı', own: true }, 'pano.dxf').choices.find((c) => c.primary).key, 'takeover');
  assert.equal(lockPrompt({ state: 'stale', reason: 'bozuk' }, 'pano.dxf').choices.find((c) => c.primary).key, 'takeover');
});

test('changePrompt: değişti / silindi; kaydedilmemiş değişiklik uyarısı', () => {
  const ev = { kind: 'changed', stat: { mtimeMs: new Date(2026, 10, 28, 10, 0, 0).getTime(), size: 2048 }, known: { mtimeMs: new Date(2026, 10, 28, 9, 0, 0).getTime(), size: 1024 } };
  const p = changePrompt(ev, { name: 'kat1.dxf', dirty: true });
  assert.equal(p.title, 'Dosya dışarıda değiştirildi');
  assert.match(p.text[1], /Diskte: 28\.11\.2026 10:00:00, 2,00 KB — sizin bildiğiniz: 28\.11\.2026 09:00:00, 1,00 KB/);
  assert.match(p.text.at(-1), /kaydedilmemiş değişiklikler var/);
  assert.deepEqual(p.choices.map((c) => c.key), ['keep', 'compare', 'reload']);
  assert.equal(p.choices.find((c) => c.primary).key, 'reload');
  const ro = changePrompt(ev, { name: 'kat1.dxf', readonly: true, desc: 'ali (SAHA)' });
  assert.ok(ro.text.some((t) => /ali \(SAHA\) tarafından düzenleniyor/.test(t)));
  assert.doesNotMatch(ro.text.at(-1), /kaydedilmemiş/);
  const d = changePrompt({ kind: 'deleted', stat: null, known: ev.known }, { name: 'kat1.dxf' });
  assert.equal(d.title, 'Dosya diskte bulunamıyor');
  assert.deepEqual(d.choices.map((c) => c.key), ['keep']);
});

test('entitySig: tutamaç, sahiplik ve iç alanlar yok sayılır; yuvarlama; anahtar sırası önemsiz', () => {
  const a = { type: 'LINE', layer: 'E', handle: '1A', ownerBlockRecordSoftId: '1F', _cache: [1, 2], startPoint: { x: 0.1 + 0.2, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 0 } };
  const b = { endPoint: { z: 0, y: -0, x: 10 }, startPoint: { x: 0.3, z: 0, y: 0 }, layer: 'E', type: 'LINE', handle: '99', colorIndex: undefined };
  assert.equal(entitySig(a), entitySig(b));
  assert.notEqual(entitySig(a), entitySig({ ...b, layer: 'F' }));
  assert.notEqual(entitySig(a), entitySig({ ...b, endPoint: { x: 10.001, y: 0, z: 0 } }));
  // derin/döngüsel olmayan büyük nesnede patlamaz
  let deep = { v: 1 }; for (let i = 0; i < 40; i++) deep = { n: deep };
  assert.equal(typeof entitySig({ type: 'X', deep }), 'string');
});

test('diffEntities: aynı / yalnız sizde / yalnız diskte / değişmiş (aynı tutamaç)', () => {
  const L = (h, x, layer = '0') => ({ type: 'LINE', handle: h, layer, startPoint: { x, y: 0 }, endPoint: { x: x + 1, y: 0 } });
  const C = (h, r) => ({ type: 'CIRCLE', handle: h, layer: '0', center: { x: 0, y: 0 }, radius: r });
  const mine = [L('A', 0), L('B', 5), C('C', 2), L('D', 9), L('E', 20), L('E2', 20)];
  const disk = [L('B', 5), L('A2', 0), C('C', 3), L('X', 50, 'YENI'), L('E', 20)];
  // A↔A2: içerik aynı, tutamaç farklı → aynı; C: aynı tutamaç, farklı yarıçap → değişmiş; D, E2: yalnız sizde; X: yalnız diskte
  const d = diffEntities(mine, disk);
  assert.equal(d.same, 3);
  assert.deepEqual(d.changed, [{ mine: 2, disk: 2 }]);
  assert.deepEqual(d.onlyMine.sort(), [3, 5].sort());
  assert.deepEqual(d.onlyDisk, [3]);
  assert.deepEqual(d.byType, { LINE: { mine: 2, disk: 1, changed: 0 }, CIRCLE: { mine: 0, disk: 0, changed: 1 } });
  // tür değişmişse aynı tutamaç "değişmiş" sayılmaz
  const t = diffEntities([L('Q', 0)], [C('Q', 1)]);
  assert.deepEqual([t.changed.length, t.onlyMine.length, t.onlyDisk.length], [0, 1, 1]);
  // boş listeler
  assert.deepEqual(diffEntities([], []), { same: 0, onlyMine: [], onlyDisk: [], changed: [], byType: {} });
  const s = diffSummary(d, { mineCount: 6, diskCount: 5 });
  assert.equal(s[0], 'Bellekte 6 nesne, diskte 5 nesne; 3 nesne aynı.');
  assert.match(s[1], /Yalnız sizde: 2 · Yalnız diskte: 1 · Değişmiş \(aynı tanıtıcı\): 1/);
  assert.match(diffSummary(diffEntities([L('A', 0)], [L('Z', 0)]), {})[1], /fark bulunmadı/);
});

test('diffEntities: 20 000 nesnede hızlı (imza eşleştirmesi O(n))', () => {
  const mk = (i) => ({ type: 'LINE', handle: String(i), layer: 'L' + (i % 7), startPoint: { x: i, y: i * 2 }, endPoint: { x: i + 3, y: i } });
  const mine = Array.from({ length: 20000 }, (_, i) => mk(i));
  const disk = mine.map((e, i) => (i % 1000 === 0 ? { ...e, layer: 'DEGISTI' } : e)).reverse();
  const t0 = performance.now();
  const d = diffEntities(mine, disk);
  assert.equal(d.changed.length, 20); assert.equal(d.same, 19980);
  assert.ok(performance.now() - t0 < budget(3000));
});

test('entitySig: varsayılan değerli alanlar (DXF geri okumasının eklediği) yok sayılır; gerçek farklar korunur', () => {
  const mem = { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 10, y: 10 } };
  const disk = { ...mem, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 10, z: 0 }, colorIndex: 256, colorName: '', lineType: 'ByLayer', lineweight: 29, lineTypeScale: 1, isVisible: true, transparency: 0, transparencyType: 0, xdata: [], extrusionDirection: { x: 0, y: 0, z: 1 }, thickness: 0 };
  assert.equal(entitySig(mem), entitySig(disk));
  // varsayılandan farklı değerler fark sayılır
  for (const [k, v] of [['colorIndex', 0], ['colorIndex', 1], ['lineweight', 0], ['lineweight', 30], ['isVisible', false], ['lineTypeScale', 2], ['lineType', 'DASHED'], ['extrusionDirection', { x: 0, y: 0, z: -1 }], ['thickness', 5]]) {
    assert.notEqual(entitySig(mem), entitySig({ ...disk, [k]: v }), `${k}=${JSON.stringify(v)}`);
  }
  // çizgi kalınlığı: dizin (11) ile 1/100 mm değeri (50) aynı kalınlıktır; BLOKA DAYALI (30/-2) eşdeğer
  assert.equal(entitySig({ ...mem, lineweight: 50 }), entitySig({ ...mem, lineweight: 11 }));
  assert.equal(entitySig({ ...mem, lineweight: 30 }), entitySig({ ...mem, lineweight: -2 }));
  assert.equal(entitySig({ ...mem, lineType: 'dashed' }), entitySig({ ...mem, lineType: 'DASHED' }));
  // MTEXT: dönme açısı ya yön vektöründen ya rotation alanından gelir
  const mt = { type: 'MTEXT', layer: '0', insertionPoint: { x: 1, y: 2 }, textHeight: 2, text: 'A', rotation: 0.5 };
  assert.equal(entitySig(mt), entitySig({ ...mt, rotation: 0, direction: { x: Math.cos(0.5), y: Math.sin(0.5), z: 0 }, attachmentPoint: 1, lineSpacing: 1, drawingDirection: 1, styleName: 'Standard' }));
  assert.notEqual(entitySig(mt), entitySig({ ...mt, rotation: 0.6 }));
  assert.equal(entitySig({ ...mt, rotation: -Math.PI / 2 }), entitySig({ ...mt, rotation: 1.5 * Math.PI }));
});

test('diffEntities: oturumda çizilip DXF olarak kaydedilen ve geri okunan nesneler aynı sayılır (libredwg)', async () => {
  const { LibreDwg, Dwg_File_Type } = await import('@mlightcad/libredwg-web');
  const { normalizeLibredwg } = await import('../src/normalize.js');
  const { CadDocument } = await import('../src/document.js');
  const { writeDxf2004 } = await import('../src/dxf2004.js');
  const { ensureSymbolBlock } = await import('../src/symbols.js');
  const lib = await LibreDwg.create((await import('node:url')).fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const N = new CadDocument();
  ensureSymbolBlock(N, 'VC_PRIZ_TOPRAKLI');
  N.addEntities('ekle', [
    { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 10, y: 10 } },
    { type: 'CIRCLE', layer: '0', center: { x: 5, y: 5 }, radius: 3 },
    { type: 'TEXT', layer: '0', startPoint: { x: 1, y: 1 }, textHeight: 2.5, text: 'ABC', rotation: 0 },
    { type: 'TEXT', layer: '0', startPoint: { x: 1, y: 7 }, textHeight: 2.5, text: 'XY', rotation: 0.7 },
    { type: 'ARC', layer: '0', center: { x: 5, y: 5 }, radius: 3, startAngle: 0, endAngle: 1.5 },
    { type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 4, y: 0, bulge: 1 }, { x: 4, y: 4, bulge: 0 }] },
    { type: 'LINE', layer: '0', colorIndex: 1, lineType: 'DASHED', lineweight: 50, startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 5 } },
    { type: 'LINE', layer: '0', colorIndex: 0, startPoint: { x: 0, y: 0 }, endPoint: { x: 2, y: 5 } },
    { type: 'MTEXT', layer: '0', insertionPoint: { x: 0, y: -2 }, textHeight: 2, rectWidth: 0, attachmentPoint: 1, text: 'PRİZ', rotation: 0 },
    { type: 'MTEXT', layer: '0', insertionPoint: { x: 0, y: -9 }, textHeight: 2, rectWidth: 0, attachmentPoint: 5, text: 'Döndü', rotation: 0.5 },
    { type: 'INSERT', layer: '0', name: 'VC_PRIZ_TOPRAKLI', insertionPoint: { x: 200, y: 200 }, xScale: 100, yScale: 100, zScale: 100, rotation: 0.3 },
    { type: 'INSERT', layer: '0', name: 'VC_PRIZ_TOPRAKLI', insertionPoint: { x: 20, y: 200 } },
    { type: 'ELLIPSE', layer: '0', center: { x: 0, y: 0 }, majorAxisEndPoint: { x: 10, y: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: 2 * Math.PI },
    { type: 'POINT', layer: '0', position: { x: 3, y: 3 } },
  ]);
  const ptr = lib.dwg_read_data(new TextEncoder().encode(writeDxf2004(N)), Dwg_File_Type.DXF);
  const M = new CadDocument(); M.load(normalizeLibredwg(lib.convert(ptr)), 'x.dxf'); lib.dwg_free(ptr);
  const E = (d) => d.order.filter((id) => d.items.has(id)).map((id) => d.items.get(id).e);
  const a = E(N), b = E(M);
  assert.equal(b.length, a.length);
  const d = diffEntities(a, b);
  assert.deepEqual([d.same, d.onlyMine.length, d.onlyDisk.length, d.changed.length], [a.length, 0, 0, 0], diffSummary(d, {}).join(' '));
  assert.match(diffSummary(d, {})[1], /fark bulunmadı/);
  // diskte gerçekten değişen nesne yine bulunur: başka program bir çizgiyi taşıdı, bir daire ekledi
  const L = b.findIndex((e) => e.type === 'LINE' && e.endPoint.x === 10);
  b[L] = { ...b[L], endPoint: { ...b[L].endPoint, x: 12 } };
  b.push({ ...b.find((e) => e.type === 'CIRCLE'), radius: 9, handle: 'FFFF' });
  const d2 = diffEntities(a, b);
  assert.equal(d2.same, a.length - 1);
  // Dalga 2 (dxfpass): oturumda çizilen nesne commit'te kalıcı tutamaç alır ve DXF'e aynı tutamaçla yazılır →
  // taşınan çizgi 'yalnız sizde + yalnız diskte' yerine 'değişmiş (aynı tutamaç)' olarak eşlenir
  assert.deepEqual([d2.onlyMine.length, d2.onlyDisk.length, d2.changed.length], [0, 1, 1]);
});
