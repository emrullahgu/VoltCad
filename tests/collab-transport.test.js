// collab-transport-core (Dalga 4B): aktarım soyutlaması, tel protokolü, BroadcastChannel. Kabul (plan §3):
// BroadcastChannel ile iki CadDocument yakınsar; 1 MB'ı aşan güncellemeler parçalanır; anahtar yalnız URL'nin '#' parçasında
// taşınır, sorgu dizesine ve günlüğe yazılmaz; yanlış anahtarlı / yeniden oynatılan / değiştirilmiş çerçeve belgeyi bozmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { crdt as A, createCrdtDoc } from '../src/collab/crdt-adapter.js';
import { vcadToCrdt, crdtToVcad, canonicalVcad } from '../src/collab/model.js';
import { generateRoomSecret, generateRoomId, deriveRoomKeys, PBKDF2_ITERATIONS } from '../src/collab/crypto.js';
import {
  MSG, BROADCAST, MAX_CHUNK, encodeMessage, decodeMessage, splitMessage, createReassembler, writeVarUint, readVarUint, newPeerId, validPeerId,
  buildInviteUrl, parseInvite, stripInvite, redact, safeLogger, ProtocolError, INVITE_PARAM, validLanHost,
} from '../src/collab/protocol.js';
import { createSyncProvider, createMemoryHub, isTransport } from '../src/collab/transport.js';
import { createBroadcastTransport, broadcastAvailable, BC_PREFIX } from '../src/collab/transport-bc.js';

const enc = new TextEncoder();

/** koşul sağlanana dek bekler (zaman aşımında hata) */
async function until(fn, label, ms = 5000) {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('zaman aşımı: ' + label);
    await new Promise((r) => setTimeout(r, 5));
  }
}
const ymap = (doc) => Object.fromEntries(A.keys(A.root(doc, 'entities')).sort().map((k) => [k, A.fields(A.record(A.root(doc, 'entities'), k))]));
const lineDoc = (n, layer = '0', x0 = 0) => {
  const d = new CadDocument();
  d.addEntities('e', Array.from({ length: n }, (_, i) => ({ type: 'LINE', layer, startPoint: { x: x0 + i, y: 0 }, endPoint: { x: x0 + i, y: 1 } })));
  return d;
};
async function room() {
  const secret = generateRoomSecret(), id = generateRoomId();
  return { secret, id, keys: await deriveRoomKeys(secret, id) };
}

// ------------------------------------------------------------------ tel protokolü

test('protokol: varuint ve ileti kodlama', () => {
  for (const n of [0, 1, 127, 128, 300, 2 ** 31, Number.MAX_SAFE_INTEGER]) {
    const out = []; writeVarUint(out, n);
    assert.deepEqual(readVarUint(Uint8Array.from(out), 0), [n, out.length]);
  }
  assert.throws(() => readVarUint(Uint8Array.from([0x80]), 0), ProtocolError);
  assert.throws(() => writeVarUint([], -1), RangeError);
  const from = newPeerId(), to = newPeerId();
  assert.ok(validPeerId(from)); assert.ok(!validPeerId(BROADCAST.slice(1)));
  const m = decodeMessage(encodeMessage({ type: MSG.UPDATE, from, to, payload: Uint8Array.from([1, 2, 3]) }));
  assert.equal(m.type, MSG.UPDATE); assert.equal(m.from, from); assert.equal(m.to, to);
  assert.deepEqual([...m.payload], [1, 2, 3]);
  assert.equal(decodeMessage(encodeMessage({ type: MSG.HELLO, from })).to, BROADCAST);
  assert.throws(() => decodeMessage(Uint8Array.from([99, ...new Uint8Array(16)])), ProtocolError, 'bilinmeyen tür');
  assert.throws(() => decodeMessage(new Uint8Array(17)), ProtocolError, 'gönderen 0 olamaz');
  assert.throws(() => encodeMessage({ type: 42, from }), TypeError);
});

test('protokol: 1 MiB eşiğini aşan ileti parçalanır, sıra dışı gelse de birleşir; tutarsız parça reddedilir', () => {
  const from = newPeerId();
  const big = new Uint8Array(3 * MAX_CHUNK + 12345);
  for (let i = 0; i < big.length; i++) big[i] = (i * 31) & 255;
  const encoded = encodeMessage({ type: MSG.UPDATE, from, payload: big });
  const parts = splitMessage(encoded, { from, id: 7 });
  assert.equal(parts.length, 4);
  for (const p of parts) assert.ok(p.length <= MAX_CHUNK, 'parça ≤ 1 MiB: ' + p.length);
  assert.deepEqual(splitMessage(encodeMessage({ type: MSG.UPDATE, from, payload: new Uint8Array(1000) }), { from, id: 1 }).length, 1);
  const r = createReassembler();
  const order = [2, 0, 3, 1];
  let whole = null;
  for (const i of order) { const out = r.push(decodeMessage(parts[i])); if (out) whole = out; else assert.equal(whole, null); }
  assert.deepEqual(decodeMessage(whole).payload, big);
  assert.equal(r.pending(), 0);
  // yinelenen parça sessizce yok sayılır
  const r2 = createReassembler();
  assert.equal(r2.push(decodeMessage(parts[0])), null);
  assert.equal(r2.push(decodeMessage(parts[0])), null);
  // adet değişti → CHUNK
  const other = splitMessage(encodeMessage({ type: MSG.UPDATE, from, payload: new Uint8Array(2 * MAX_CHUNK) }), { from, id: 7 });
  assert.throws(() => r2.push(decodeMessage(other[1])), (e) => e instanceof ProtocolError && e.code === 'CHUNK');
  // zaman aşımı ve eş başına sınır
  let now = 0;
  const r3 = createReassembler({ timeout: 1000, maxPending: 2, now: () => now });
  for (let id = 1; id <= 3; id++) r3.push(decodeMessage(splitMessage(encoded, { from, id })[0]));
  assert.equal(r3.pending(), 2, 'en eski yarım ileti atıldı');
  now = 5000;
  assert.equal(r3.pending(), 0, 'zaman aşımı');
  assert.throws(() => createReassembler({ maxMessage: 1000 }).push(decodeMessage(parts[0])), ProtocolError, 'üst sınır');
});

// ------------------------------------------------------------------ davet bağlantısı ve günlük

test('davet: anahtar yalnız # parçasında; sorgu dizesine yazılmaz; sorguda bulunan anahtar kullanılmaz', () => {
  const secret = generateRoomSecret(), roomId = generateRoomId();
  const url = buildInviteUrl('https://example.test/app/?file=a.vcad&key=ESKI#eski', { room: roomId, secret });
  const u = new URL(url);
  assert.ok(!u.search.includes(secret) && !u.pathname.includes(secret), 'sır sorguda / yolda yok');
  assert.ok(!u.searchParams.has('key'), 'sorgudaki sır benzeri parametre silindi');
  assert.equal(u.searchParams.get('file'), 'a.vcad', 'diğer sorgu korunur');
  assert.ok(u.hash.includes(encodeURIComponent(secret)) || u.hash.includes(secret));
  const inv = parseInvite(url);
  assert.equal(inv.valid, true); assert.equal(inv.secret, secret); assert.equal(inv.room, roomId); assert.equal(inv.transport, 'bc'); assert.equal(inv.keyInQuery, false);
  // sorgu dizesinde sır → okunmaz, uyarı bayrağı
  const leaked = parseInvite('https://example.test/?' + INVITE_PARAM + '=' + secret);
  assert.equal(leaked.valid, false); assert.equal(leaked.secret, null); assert.equal(leaked.keyInQuery, true);
  const both = parseInvite(url.replace('?file=a.vcad', '?file=a.vcad&secret=' + secret));
  assert.equal(both.keyInQuery, true, 'sorguda da varsa arayüz uyarır'); assert.equal(both.secret, secret, '# parçasındaki geçerli davet kullanılır');
  // parola kipi: sır hiç taşınmaz, yalnız tur sayısı
  const pw = parseInvite(buildInviteUrl('app://voltcad/index.html', { room: roomId, iter: PBKDF2_ITERATIONS, transport: 'lan', host: '192.168.1.20:47800' }));
  assert.deepEqual([pw.secret, pw.iter, pw.transport, pw.host], [null, PBKDF2_ITERATIONS, 'lan', '192.168.1.20:47800']);
  assert.equal(parseInvite(buildInviteUrl('x', { room: roomId, secret }).replace('v%3D1', 'v%3D9')).valid, false, 'bilinmeyen sürüm');
  assert.throws(() => buildInviteUrl('x', { room: roomId, iter: 10 }), TypeError, 'düşük tur sayısı');
  assert.throws(() => buildInviteUrl('x', { room: 'oda', secret }), TypeError);
  assert.equal(parseInvite('https://example.test/#baska=1'), null);
  // daveti adres çubuğundan silme
  const stripped = stripInvite(url + '&z=1');
  assert.ok(!stripped.includes(secret) && !stripped.includes(INVITE_PARAM));
  assert.equal(stripInvite('https://a.test/?q=1#x=2'), 'https://a.test/?q=1#x=2');
});

test('günlük: sır, davet ve URL # parçası karartılır', () => {
  const secret = generateRoomSecret(), roomId = generateRoomId();
  const url = buildInviteUrl('https://example.test/', { room: roomId, secret });
  const lines = [];
  const log = safeLogger({ info: (...a) => lines.push(a.join(' ')), warn: (...a) => lines.push(a.join(' ')), log: (...a) => lines.push(a.join(' ')) }, ['parola123']);
  log.info('davet', url);
  log.warn(new Error('bağlanamadı ' + url));
  log.error({ secret, nested: { url } });
  log.info('parola123 ile');
  log.debug('yazılmaz: debug yok');
  const all = lines.join('\n');
  assert.ok(!all.includes(secret), all);
  assert.ok(!all.includes('parola123'));
  assert.ok(all.includes('‹gizli›'));
  assert.equal(lines.length, 4);
  assert.equal(redact('anahtar=' + secret + '.'), 'anahtar=‹gizli›.', 'bilinmeyen 32 baytlık base64url dizgisi de karartılır');
  assert.ok(redact('a'.repeat(50)) === 'a'.repeat(50), '43 karakterden uzun sözcük kısmen karartılmaz');
  assert.equal(redact('oda ' + roomId), 'oda ' + roomId, 'oda kimliği sır değildir');
  assert.doesNotThrow(() => safeLogger({ info() { throw new Error('x'); } }).info('a'));
});

// ------------------------------------------------------------------ eşitleme sağlayıcısı (bellek göbeği)

test('sağlayıcı: iki ve üç eş yakınsar; geç katılan tam durumu alır; yansıma döngüsü yok', async (t) => {
  const { keys } = await room();
  const hub = createMemoryHub();
  const ya = createCrdtDoc({ clientId: 1 }), yb = createCrdtDoc({ clientId: 2 });
  const pa = createSyncProvider({ doc: ya, transport: hub.connect(), keys });
  const pb = createSyncProvider({ doc: yb, transport: hub.connect(), keys });
  t.after(() => Promise.all([pa.destroy(), pb.destroy()]));
  A.transact(ya, () => A.putRecord(A.root(ya, 'entities'), 'u1', { t: 'LINE', g: { a: 1 } }));
  A.transact(yb, () => A.putRecord(A.root(yb, 'entities'), 'u2', { t: 'CIRCLE', g: { r: 2 } }));
  await until(() => A.size(A.root(ya, 'entities')) === 2 && A.size(A.root(yb, 'entities')) === 2, 'iki eş');
  assert.deepEqual(ymap(ya), ymap(yb));
  await until(() => pa.synced && pb.synced, 'synced');
  assert.deepEqual(pa.peers(), [pb.peerId]);
  // geç katılan
  const yc = createCrdtDoc({ clientId: 3 });
  const pc = createSyncProvider({ doc: yc, transport: hub.connect(), keys });
  t.after(() => pc.destroy());
  await until(() => A.size(A.root(yc, 'entities')) === 2, 'geç katılan');
  // eşzamanlı aynı alan: belirlenimci kazanan, hepsi aynı
  A.transact(ya, () => A.setField(A.record(A.root(ya, 'entities'), 'u1'), 'g', { a: 'A' }));
  A.transact(yc, () => A.setField(A.record(A.root(yc, 'entities'), 'u1'), 'g', { a: 'C' }));
  await Promise.all([pa.flush(), pb.flush(), pc.flush()]);
  await until(() => JSON.stringify(ymap(ya)) === JSON.stringify(ymap(yb)) && JSON.stringify(ymap(yb)) === JSON.stringify(ymap(yc)), 'üç eş');
  // yansıma: sessizlikten sonra gönderim durur
  await new Promise((r) => setTimeout(r, 50));
  const sent = pa.stats.framesSent + pb.stats.framesSent + pc.stats.framesSent;
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(pa.stats.framesSent + pb.stats.framesSent + pc.stats.framesSent, sent, 'döngü yok');
  // ayrılma
  const left = [];
  pa.on('peer', (e) => left.push(e));
  await pc.destroy();
  await until(() => left.some((e) => e.kind === 'leave' && e.peer === pc.peerId), 'ayrılma');
});

test('sağlayıcı: yanlış anahtarlı eş hiçbir şey almaz; yeniden oynatılan ve değiştirilmiş çerçeve belgeyi bozmaz', async (t) => {
  const r = await room();
  const hub = createMemoryHub();
  const wire = [];
  hub.tap((b) => wire.push(b));
  const ya = createCrdtDoc({ clientId: 1 }), yb = createCrdtDoc({ clientId: 2 }), yx = createCrdtDoc({ clientId: 9 });
  const pa = createSyncProvider({ doc: ya, transport: hub.connect(), keys: r.keys });
  const pb = createSyncProvider({ doc: yb, transport: hub.connect(), keys: r.keys });
  const px = createSyncProvider({ doc: yx, transport: hub.connect(), keys: await deriveRoomKeys(generateRoomSecret(), r.id) });
  t.after(() => Promise.all([pa.destroy(), pb.destroy(), px.destroy()]));
  A.transact(ya, () => A.putRecord(A.root(ya, 'layers'), 'L1', { n: 'GİZLİ-KATMAN-ADI', k: 'a0' }));
  await until(() => A.size(A.root(yb, 'layers')) === 1, 'B aldı');
  await pa.flush(); await px.flush();
  assert.equal(A.size(A.root(yx, 'layers')), 0, 'yanlış anahtarlı eş içerik görmez');
  assert.ok(px.stats.rejected.AUTH > 0);
  assert.equal(pa.stats.rejected.AUTH > 0, true, 'A da X\'in çerçevelerini reddeder');
  const needle = Buffer.from('GİZLİ-KATMAN-ADI');
  assert.ok(wire.every((b) => !Buffer.from(b).includes(needle)), 'telde düz metin yok');
  // yeniden oynatma: telde görülen bütün çerçeveler yeniden sokulur
  const before = JSON.stringify(A.fields(A.record(A.root(yb, 'layers'), 'L1')));
  A.transact(ya, () => A.setField(A.record(A.root(ya, 'layers'), 'L1'), 'n', 'YENI'));
  await until(() => A.getField(A.record(A.root(yb, 'layers'), 'L1'), 'n') === 'YENI', 'değişiklik');
  const replayBefore = pb.stats.rejected.REPLAY;
  for (const f of wire.slice()) hub.inject(f);
  await pb.flush();
  await until(() => pb.stats.rejected.REPLAY > replayBefore, 'REPLAY sayıldı');
  assert.equal(A.getField(A.record(A.root(yb, 'layers'), 'L1'), 'n'), 'YENI', 'eski hal geri gelmez');
  assert.notEqual(before, JSON.stringify(A.fields(A.record(A.root(yb, 'layers'), 'L1'))));
  // değiştirilmiş çerçeve
  const authBefore = pb.stats.rejected.AUTH;
  // başka oturum tuzuyla (bayt her zaman değişir; sabit değer 1/256 olasılıkla aynı kalıyordu) ve bozuk etiketle: ön denetimi geçer, kimlik doğrulamada düşer
  const bad = wire[wire.length - 1].slice(); bad[12] ^= 0x55; bad[bad.length - 5] ^= 1;
  hub.inject(bad);
  await until(() => pb.stats.rejected.AUTH > authBefore, 'AUTH sayıldı');
  // çöp veri ve ikili olmayan veri
  hub.inject(new Uint8Array([1, 2, 3]));
  await until(() => pb.stats.rejected.FORMAT > 0, 'FORMAT sayıldı');
  assert.equal(A.getField(A.record(A.root(yb, 'layers'), 'L1'), 'n'), 'YENI');
});

test('sağlayıcı: 1 MB\'ı aşan güncelleme parçalanır; hiçbir çerçeve 1 MiB\'ı aşmaz; eşler yakınsar', async (t) => {
  const { keys } = await room();
  const hub = createMemoryHub();
  let maxFrame = 0;
  hub.tap((b) => { maxFrame = Math.max(maxFrame, b.length); });
  const ya = createCrdtDoc({ clientId: 1 }), yb = createCrdtDoc({ clientId: 2 });
  const pa = createSyncProvider({ doc: ya, transport: hub.connect(), keys });
  const pb = createSyncProvider({ doc: yb, transport: hub.connect(), keys });
  t.after(() => Promise.all([pa.destroy(), pb.destroy()]));
  await until(() => pa.synced && pb.synced, 'synced');
  // ~2.5 MB tek işlem: 20 000 nesne
  A.transact(ya, () => { const c = A.root(ya, 'entities'); for (let i = 0; i < 20000; i++) A.putRecord(c, 'u' + i, { t: 'LINE', g: { s: [i, i * 0.5, 0], e: [i + 1, i * 0.25, 0], txt: 'kablo-' + i.toString(36).repeat(6) } }); });
  assert.ok(A.encodeState(ya).length > 1024 * 1024, 'güncelleme 1 MB üstü');
  await until(() => A.size(A.root(yb, 'entities')) === 20000, 'büyük güncelleme', 20000);
  assert.ok(pa.stats.chunked >= 1, 'parçalandı');
  assert.ok(maxFrame <= MAX_CHUNK, 'en büyük çerçeve ' + maxFrame);
  assert.deepEqual(A.fields(A.record(A.root(yb, 'entities'), 'u19999')), A.fields(A.record(A.root(ya, 'entities'), 'u19999')));
  // geç katılan aynı büyük durumu STEP2 ile parça parça alır
  const yc = createCrdtDoc({ clientId: 3 });
  const pc = createSyncProvider({ doc: yc, transport: hub.connect(), keys });
  t.after(() => pc.destroy());
  await until(() => A.size(A.root(yc, 'entities')) === 20000, 'geç katılan büyük durum', 20000);
  assert.ok(maxFrame <= MAX_CHUNK);
});

test('sağlayıcı: günlükçüye sır yazılmaz; varlık baytları taşınır; hatalı girdiler', async (t) => {
  const r = await room();
  const hub = createMemoryHub();
  const lines = [];
  const logger = { debug: (...a) => lines.push(a.join(' ')), info: (...a) => lines.push(a.join(' ')), warn: (...a) => lines.push(a.join(' ')), error: (...a) => lines.push(a.join(' ')) };
  const ya = createCrdtDoc(), yb = createCrdtDoc();
  const pa = createSyncProvider({ doc: ya, transport: hub.connect(), keys: r.keys, logger, secrets: [r.secret] });
  const pb = createSyncProvider({ doc: yb, transport: hub.connect(), keys: r.keys, logger, secrets: [r.secret] });
  t.after(() => Promise.all([pa.destroy(), pb.destroy()]));
  const got = [];
  pb.on('awareness', (bytes, peer) => got.push([new TextDecoder().decode(bytes), peer]));
  pa.on('update', () => { throw new Error('işleyici hatası ' + r.secret); });
  await pa.sendAwareness(enc.encode('{"cursor":[1,2]}'));
  await until(() => got.length === 1, 'awareness');
  assert.deepEqual(got[0], ['{"cursor":[1,2]}', pa.peerId]);
  A.transact(yb, () => A.putRecord(A.root(yb, 'entities'), 'u', { t: 'LINE' }));
  await until(() => A.size(A.root(ya, 'entities')) === 1, 'güncelleme');
  hub.inject(new Uint8Array(40)); // FORMAT → debug günlüğü
  await until(() => pa.stats.rejected.FORMAT > 0, 'format');
  assert.ok(lines.length > 0, 'günlük yazıldı');
  assert.ok(lines.every((l) => !l.includes(r.secret)), lines.join('\n'));
  assert.throws(() => pa.sendAwareness('x'), TypeError);
  assert.throws(() => createSyncProvider({ doc: ya, transport: {}, keys: r.keys }), TypeError);
  assert.throws(() => createSyncProvider({ transport: hub.connect(), keys: r.keys }), TypeError);
  assert.ok(isTransport(hub.connect()));
});

// ------------------------------------------------------------------ BroadcastChannel

test('BroadcastChannel: kanal adı konudan türer, sır içermez; yalnız ikili veri taşınır', { skip: !broadcastAvailable() && 'BroadcastChannel yok' }, async () => {
  const r = await room();
  const a = createBroadcastTransport(r.keys), b = createBroadcastTransport(r.keys.topic);
  try {
    assert.equal(a.channel, BC_PREFIX + r.keys.topic);
    assert.ok(!a.channel.includes(r.secret));
    const got = [];
    b.onMessage((x) => got.push([...x]));
    a.send(Uint8Array.from([1, 2, 3]));
    new BroadcastChannel(a.channel).close();
    const raw = new BroadcastChannel(a.channel); raw.postMessage('metin'); raw.postMessage({ x: 1 }); raw.close();
    await until(() => got.length >= 1, 'bc teslim');
    await new Promise((res) => setTimeout(res, 30));
    assert.deepEqual(got, [[1, 2, 3]], 'metin ve nesne atıldı; gönderen kendi iletisini almaz');
    assert.throws(() => a.send('x'), TypeError);
    assert.throws(() => createBroadcastTransport('sır'), TypeError);
    assert.throws(() => createBroadcastTransport(r.keys, { Impl: null }), Error);
  } finally { a.close(); b.close(); }
  const st = [];
  const c = createBroadcastTransport(r.keys); c.onStatus((s) => st.push(s)); c.close(); c.close();
  assert.deepEqual(st, ['closed']);
  assert.doesNotThrow(() => c.send(new Uint8Array(1)));
});

test('BroadcastChannel: iki CadDocument şifreli kanal üzerinden yakınsar (ilk eşitleme + artımlı değişiklik)', { skip: !broadcastAvailable() && 'BroadcastChannel yok' }, async (t) => {
  const r = await room();
  // A: dolu belge; B: boş belge, aynı daveti açar
  const docA = lineDoc(50, '0');
  docA.uid = 'collabtransport0000000001';
  const ya = createCrdtDoc({ clientId: 101 }), yb = createCrdtDoc({ clientId: 202 });
  vcadToCrdt(A, ya, docA.toNative());
  const inv = parseInvite(buildInviteUrl('https://example.test/', { room: r.id, secret: r.secret }));
  const keysB = await deriveRoomKeys(inv.secret, inv.room);
  const pa = createSyncProvider({ doc: ya, transport: createBroadcastTransport(r.keys), keys: r.keys });
  const pb = createSyncProvider({ doc: yb, transport: createBroadcastTransport(keysB), keys: keysB });
  t.after(() => Promise.all([pa.destroy(), pb.destroy()]));
  assert.equal(pa.kind, 'bc');
  await until(() => pb.synced && A.size(A.root(yb, 'entities')) === 50, 'ilk eşitleme');
  const toDoc = (y) => { const d = new CadDocument(); d.loadNative(JSON.parse(JSON.stringify(crdtToVcad(A, y).vcad)), 'collab'); return d; };
  let docB = toDoc(yb);
  assert.deepEqual(canonicalVcad(docB.toNative()), canonicalVcad(docA.toNative()), 'B, A ile aynı');
  // A'da artımlı değişiklik: nesne ekle; B'de başka nesne ekle → iki yön
  docA.addEntities('e', [{ type: 'CIRCLE', layer: '0', center: { x: 5, y: 5 }, radius: 2 }]);
  vcadToCrdt(A, ya, docA.toNative());
  docB.addEntities('e', [{ type: 'LINE', layer: '0', startPoint: { x: -1, y: -1 }, endPoint: { x: -2, y: -2 } }]);
  vcadToCrdt(A, yb, docB.toNative());
  await until(() => A.size(A.root(ya, 'entities')) === 52 && A.size(A.root(yb, 'entities')) === 52, 'artımlı');
  const fa = toDoc(ya), fb = toDoc(yb);
  assert.deepEqual(canonicalVcad(fa.toNative()), canonicalVcad(fb.toNative()), 'iki CadDocument yakınsadı');
  assert.equal(fa.order.length, 52);
  assert.ok(pa.stats.rejected.AUTH === 0 && pb.stats.rejected.AUTH === 0);
});

test('BroadcastChannel: başka odanın sekmesi aynı kanala bile katılmaz', { skip: !broadcastAvailable() && 'BroadcastChannel yok' }, async () => {
  const r1 = await room(), r2 = await room();
  const a = createBroadcastTransport(r1.keys), b = createBroadcastTransport(r2.keys);
  try {
    assert.notEqual(a.channel, b.channel);
    const got = [];
    b.onMessage((x) => got.push(x));
    a.send(new Uint8Array(4));
    await new Promise((res) => setTimeout(res, 30));
    assert.equal(got.length, 0);
  } finally { a.close(); b.close(); }
});

// ------------------------------------------------------------------ inceleme bulguları (düzeltme turu)

test('günlük: yüzde kodlu davet değeri (önekli / öneksiz, iki kez kodlanmış) sırrı sızdırmaz', () => {
  const secret = generateRoomSecret(), roomId = generateRoomId();
  const u = buildInviteUrl('https://x.test/?a=1#old', { room: roomId, secret });
  const inner = u.split('#' + INVITE_PARAM + '=')[1];
  assert.ok(inner.includes('%3D' + secret), 'sınama girdisi gerçekten kodlu biçimde');
  for (const v of [inner, encodeURIComponent(inner), decodeURIComponent(inner), '#' + INVITE_PARAM + '=' + inner, 'hash=' + inner]) {
    const r = redact(v);
    assert.ok(!r.includes(secret), r);
    assert.ok(r.includes('‹gizli›'));
  }
  assert.ok(redact(inner).includes(roomId), 'oda kimliği (sır değil) korunur');
  assert.equal(redact('%41' + 'b'.repeat(10)), '%41' + 'b'.repeat(10), 'kısa değer karartılmaz');
});

test('davet: h (LAN adresi) yalnız yerel ağ olabilir; güvenilmeyen davet başka hedefe yönlendiremez', () => {
  const roomId = generateRoomId(), secret = generateRoomSecret();
  for (const h of ['192.168.1.20:47800', '10.0.0.1', '172.16.5.4:80', '172.31.255.255', '169.254.1.1', '[fe80::1]:9000', '[fd12:3456::1]', 'ofis-pc.local', 'ofis-pc.local:47800']) {
    assert.ok(validLanHost(h), h);
    assert.equal(parseInvite(buildInviteUrl('x', { room: roomId, secret, transport: 'lan', host: h })).host, h);
  }
  for (const h of ['javascript:alert(1)', '8.8.8.8', '127.0.0.1', '172.32.0.1', '192.169.0.1', '[::1]', '[2001:db8::1]', 'evil.com', 'local', 'a.local/x', 'user@10.0.0.1',
    '192.168.001.1', '192.168.1.1:0', '192.168.1.1:65536', '192.168.1.1:080', 'http://10.0.0.1', '10.0.0.1/yol', '']) {
    assert.ok(!validLanHost(h), h);
    assert.throws(() => buildInviteUrl('x', { room: roomId, secret, transport: 'lan', host: h || ' ' }), TypeError, h);
    // elle yazılmış kötü davet: parseInvite geçersiz der
    const p = new URLSearchParams({ v: '1', r: roomId, k: secret, t: 'lan', h });
    const inv = parseInvite('app://voltcad/#' + INVITE_PARAM + '=' + encodeURIComponent(p.toString()));
    if (h) { assert.equal(inv.valid, false, h); assert.equal(inv.host, null); }
  }
});

test('birleştirici: eş kimliği değiştirerek bellek şişirilemez (genel bayt ve eş sınırı)', () => {
  const big = new Uint8Array(3 * 4096).fill(1);
  const partsOf = (from, id) => splitMessage(encodeMessage({ type: MSG.UPDATE, from, payload: big }), { from, id, max: 4096 });
  // eş sınırı: 3 eş izin, 4. yeni eş en eski eşi düşürür ve reddedilir
  const r = createReassembler({ maxPeers: 3 });
  const peers = Array.from({ length: 4 }, () => newPeerId());
  for (const pr of peers.slice(0, 3)) assert.equal(r.push(decodeMessage(partsOf(pr, 1)[0])), null);
  assert.equal(r.pending(), 3);
  assert.throws(() => r.push(decodeMessage(partsOf(peers[3], 1)[0])), (e) => e instanceof ProtocolError && e.code === 'CHUNK');
  assert.equal(r.pending(), 2, 'en eski eşin yarım iletisi atıldı');
  assert.equal(r.push(decodeMessage(partsOf(peers[3], 1)[0])), null, 'yer açıldı: yeni eş artık kabul');
  // genel bayt sınırı: tamponlanan toplam maxBuffered'ı aşamaz
  const lim = 10000;
  const r2 = createReassembler({ maxBuffered: lim, maxPeers: 100 });
  let rejected = 0;
  for (let i = 0; i < 20; i++) {
    try { r2.push(decodeMessage(partsOf(newPeerId(), 1)[0])); } catch (e) { assert.equal(e.code, 'CHUNK'); rejected++; }
    assert.ok(r2.buffered() <= lim, 'tampon ' + r2.buffered());
  }
  assert.ok(rejected > 0);
  // sınır altındaki meşru ileti hâlâ birleşir
  const r3 = createReassembler({ maxBuffered: big.length + 100 });
  const from = newPeerId();
  let whole = null;
  for (const part of partsOf(from, 9)) whole = r3.push(decodeMessage(part)) || whole;
  assert.deepEqual(decodeMessage(whole).payload, big);
  assert.equal(r3.buffered(), 0);
});

test('sağlayıcı: BYE göndermeden kapanan eş zaman aşımıyla düşer; canlılık iletisi (PING) eşi listede tutar', async (t) => {
  const { keys } = await room();
  const hub = createMemoryHub();
  let clock = 1000;
  const intervals = [];
  const timers = { setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; }, clearInterval: () => {} };
  const opts = { keys, now: () => clock, heartbeat: 1000, timers };
  const pa = createSyncProvider({ doc: createCrdtDoc({ clientId: 1 }), transport: hub.connect(), ...opts });
  const trB = hub.connect();
  const pb = createSyncProvider({ doc: createCrdtDoc({ clientId: 2 }), transport: trB, ...opts });
  const trC = hub.connect();
  const pc = createSyncProvider({ doc: createCrdtDoc({ clientId: 3 }), transport: trC, ...opts });
  t.after(() => Promise.all([pa.destroy(), pb.destroy()]));
  await until(() => pa.peers().length === 2, 'iki eş görüldü');
  // ilk eşitleme trafiği bitsin (yoldaki çerçeve saat ilerledikten sonra gelirse eşi haklı olarak "yeni görülmüş" yapar)
  await Promise.all([pa.flush(), pb.flush(), pc.flush()]);
  await new Promise((r) => setTimeout(r, 50));
  await Promise.all([pa.flush(), pb.flush(), pc.flush()]);
  const events = [];
  pa.on('peer', (e) => events.push(e));
  // C sekmesi çöker / kapanır: BYE yok, yalnız aktarım kapanır
  trC.close();
  // B canlılık iletisi gönderir, C gönderemez; süre peerTimeout'u (6 × 1000 ms) aşar
  for (let i = 0; i < 5; i++) {
    clock += 1000;
    intervals[1].fn(); // B'nin zamanlayıcısı
    await pb.flush(); await pa.flush();
  }
  assert.equal(pa.peers().length, 2, 'zaman aşımından önce C henüz düşmez');
  for (let i = 0; i < 2; i++) {
    clock += 1000;
    intervals[1].fn(); // B'nin zamanlayıcısı
    await pb.flush(); await pa.flush();
  }
  assert.deepEqual(pa.peers(), [pb.peerId], 'C düştü, B (PING ile) kaldı');
  assert.ok(events.some((e) => e.kind === 'leave' && e.peer === pc.peerId));
  assert.ok(!events.some((e) => e.kind === 'leave' && e.peer === pb.peerId));
  assert.equal(intervals[0].ms, 1000);
  // heartbeat 0: zamanlayıcı kurulmaz
  const n = intervals.length;
  const pd = createSyncProvider({ doc: createCrdtDoc({ clientId: 4 }), transport: hub.connect(), keys, heartbeat: 0, timers });
  assert.equal(intervals.length, n);
  await pd.destroy();
});
