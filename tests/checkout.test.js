// Dosya kilidi / dış değişiklik — oluşturucu tarafı saf mantık (src/checkout.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { docPathOf, samePath, baseName, parsePrefs, fmtBytes, fmtTime, badgeModel, lockPrompt, changePrompt, entitySig, diffEntities, diffSummary } from '../src/checkout.js';

test('docPathOf: kaydedilen yol açılandan önce gelir; yalnız DWG/DXF/VCAD', () => {
  assert.equal(docPathOf({ filePath: 'C:\\a\\x.dwg', savePath: null }), 'C:\\a\\x.dwg');
  assert.equal(docPathOf({ filePath: 'C:\\a\\x.dwg', savePath: 'C:\\a\\x_rev.dxf' }), 'C:\\a\\x_rev.dxf');
  assert.equal(docPathOf({ filePath: 'C:\\a\\p.vcad' }), 'C:\\a\\p.vcad');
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
  assert.match(s[1], /Yalnız sizde: 2 · Yalnız diskte: 1 · Değişmiş \(aynı tutamaç\): 1/);
  assert.match(diffSummary(diffEntities([L('A', 0)], [L('Z', 0)]), {})[1], /fark bulunmadı/);
});

test('diffEntities: 20 000 nesnede hızlı (imza eşleştirmesi O(n))', () => {
  const mk = (i) => ({ type: 'LINE', handle: String(i), layer: 'L' + (i % 7), startPoint: { x: i, y: i * 2 }, endPoint: { x: i + 3, y: i } });
  const mine = Array.from({ length: 20000 }, (_, i) => mk(i));
  const disk = mine.map((e, i) => (i % 1000 === 0 ? { ...e, layer: 'DEGISTI' } : e)).reverse();
  const t0 = performance.now();
  const d = diffEntities(mine, disk);
  assert.equal(d.changed.length, 20); assert.equal(d.same, 19980);
  assert.ok(performance.now() - t0 < 3000);
});
