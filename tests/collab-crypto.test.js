// collab-transport-core (Dalga 4B): uçtan uca şifreleme. Kabul (plan §3): gidiş-dönüş çalışır; yanlış anahtar, değiştirilmiş
// şifreli metin ve yeniden oynatılan IV reddedilir. Çerçeve biçimi node:crypto ile bağımsız olarak çapraz doğrulanır
// (HKDF RFC 5869, AES-256-GCM NIST SP 800-38D, PBKDF2 RFC 8018).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import nodeCrypto from 'node:crypto';
import {
  generateRoomSecret, generateRoomId, validRoomSecret, validRoomId, deriveRoomKeys, createSealer, createOpener, secretFromPassword,
  parseFrameHeader, toB64url, fromB64url, CollabCryptoError, HEADER_BYTES, FRAME_OVERHEAD, IV_BYTES, PBKDF2_ITERATIONS,
  SESSION_BYTES, sessionKey,
  PBKDF2_MIN_ITERATIONS, validIterations, MAX_COUNTER,
} from '../src/collab/crypto.js';

const enc = new TextEncoder(), dec = new TextDecoder();
const code = (c) => (err) => err instanceof CollabCryptoError && err.code === c;

test('crypto: base64url gidiş-dönüş ve geçersiz girdi', () => {
  for (let n = 0; n < 70; n++) {
    const b = nodeCrypto.randomBytes(n);
    const s = toB64url(new Uint8Array(b));
    assert.equal(s, b.toString('base64url'), 'RFC 4648 §5 ile aynı');
    assert.deepEqual(Buffer.from(fromB64url(s)), b);
  }
  assert.equal(fromB64url('a'), null);
  assert.equal(fromB64url('ab+/'), null, 'standart base64 karakteri reddedilir');
  assert.equal(fromB64url('AB'), null, 'kanonik olmayan kuyruk reddedilir');
  assert.ok(validRoomSecret(generateRoomSecret()));
  assert.ok(validRoomId(generateRoomId()));
  assert.ok(!validRoomSecret(generateRoomId()), 'oda kimliği sır yerine geçmez');
  assert.ok(!validRoomSecret('x'.repeat(43) + '!'));
  assert.notEqual(generateRoomSecret(), generateRoomSecret());
});

test('crypto: şifreleme gidiş-dönüşü; anahtar dışa aktarılamaz, JSON sırrı içermez', async () => {
  const secret = generateRoomSecret(), room = generateRoomId();
  const keys = await deriveRoomKeys(secret, room);
  assert.equal(keys.base.extractable, false);
  assert.deepEqual(keys.base.usages.slice().sort(), ['deriveBits', 'deriveKey']);
  const sk = await sessionKey(keys, new Uint8Array(SESSION_BYTES));
  assert.equal(sk.extractable, false);
  assert.deepEqual(sk.usages.slice().sort(), ['decrypt', 'encrypt']);
  assert.match(keys.topic, /^[0-9a-f]{32}$/);
  assert.ok(!JSON.stringify(keys).includes(secret));
  const s = createSealer(keys), o = createOpener(keys);
  for (const msg of ['', 'merhaba', 'ç'.repeat(5000)]) {
    const frame = await s.seal(enc.encode(msg));
    assert.equal(frame.length, enc.encode(msg).length + FRAME_OVERHEAD);
    assert.ok(!Buffer.from(frame).includes(Buffer.from('merhaba')), 'düz metin çerçevede görünmez');
    const r = await o.open(frame);
    assert.equal(dec.decode(r.plaintext), msg);
    assert.equal(r.sender, s.sender);
  }
  // aynı sır + oda → aynı anahtar ve konu (iki eş bağımsız türetir)
  const keys2 = await deriveRoomKeys(secret, room);
  assert.equal(keys2.topic, keys.topic);
  const r2 = await createOpener(keys2).open(await s.seal(enc.encode('x')));
  assert.equal(dec.decode(r2.plaintext), 'x');
});

test('crypto: çerçeve node:crypto ile bağımsız çözülür (HKDF-SHA-256 oturum anahtarı + AES-256-GCM, AAD = başlık + konu)', async () => {
  const secretBytes = nodeCrypto.randomBytes(32), room = generateRoomId();
  const keys = await deriveRoomKeys(new Uint8Array(secretBytes), room);
  const salt = Buffer.from('voltcad-collab/v1|' + room);
  const topic = Buffer.from(nodeCrypto.hkdfSync('sha256', secretBytes, salt, Buffer.from('voltcad-collab/v1/topic'), 16)).toString('hex');
  assert.equal(keys.topic, topic);
  assert.equal(HEADER_BYTES, 4 + SESSION_BYTES + 4);
  const frame = Buffer.from(await createSealer(keys, { counter: 0x01020304 }).seal(enc.encode('bağımsız doğrulama')));
  const session = frame.subarray(4, 4 + SESSION_BYTES);
  // oturum anahtarı: info = "voltcad-collab/v1/enc|" + oturum tuzu (RFC 5869 §3.2)
  const k = Buffer.from(nodeCrypto.hkdfSync('sha256', secretBytes, salt, Buffer.concat([Buffer.from('voltcad-collab/v1/enc|'), session]), 32));
  const iv = Buffer.concat([Buffer.alloc(8), frame.subarray(4 + SESSION_BYTES, HEADER_BYTES)]);
  assert.equal(iv.length, IV_BYTES);
  assert.deepEqual([...iv.subarray(8)], [1, 2, 3, 4], 'IV = 8 sıfır bayt + sayaç (BE)');
  const ct = frame.subarray(HEADER_BYTES, frame.length - 16), tag = frame.subarray(frame.length - 16);
  const d = nodeCrypto.createDecipheriv('aes-256-gcm', k, iv);
  d.setAAD(Buffer.concat([frame.subarray(0, HEADER_BYTES), Buffer.from(topic)]));
  d.setAuthTag(tag);
  assert.equal(Buffer.concat([d.update(ct), d.final()]).toString('utf8'), 'bağımsız doğrulama');
});

test('crypto: yanlış anahtar, başka oda ve değiştirilmiş şifreli metin reddedilir (AUTH / FORMAT)', async () => {
  const secret = generateRoomSecret(), room = generateRoomId();
  const keys = await deriveRoomKeys(secret, room);
  const frame = await createSealer(keys).seal(enc.encode('gizli çizim'));
  await assert.rejects(createOpener(await deriveRoomKeys(generateRoomSecret(), room)).open(frame), code('AUTH'), 'yanlış anahtar');
  await assert.rejects(createOpener(await deriveRoomKeys(secret, generateRoomId())).open(frame), code('AUTH'), 'aynı sır, başka oda');
  // her bayt konumunda tek bit çevirme: hepsi reddedilir, hiçbiri yanlış düz metin vermez
  for (let i = 0; i < frame.length; i++) {
    const bad = frame.slice(); bad[i] ^= 0x01;
    await assert.rejects(createOpener(keys).open(bad), (err) => err instanceof CollabCryptoError && (err.code === 'AUTH' || err.code === 'FORMAT'), 'bayt ' + i);
  }
  await assert.rejects(createOpener(keys).open(frame.subarray(0, frame.length - 1)), code('AUTH'), 'kesik çerçeve');
  await assert.rejects(createOpener(keys).open(frame.subarray(0, 20)), code('FORMAT'), 'etiketten kısa');
  await assert.rejects(createOpener(keys).open('çerçeve'), code('FORMAT'));
  // değiştirilmiş çerçeve pencereyi bozmaz: asıl çerçeve hâlâ açılır
  const o = createOpener(keys);
  const bad = frame.slice(); bad[bad.length - 1] ^= 0x80;
  await assert.rejects(o.open(bad), code('AUTH'));
  assert.equal(dec.decode((await o.open(frame)).plaintext), 'gizli çizim');
});

test('crypto: yeniden oynatılan çerçeve ve yeniden kullanılan IV reddedilir (REPLAY); pencere içi sıra dışı kabul', async () => {
  const keys = await deriveRoomKeys(generateRoomSecret(), generateRoomId());
  const s = createSealer(keys), o = createOpener(keys, { window: 64 });
  const f = [];
  for (let i = 0; i < 100; i++) f.push(await s.seal(enc.encode('m' + i)));
  await o.open(f[0]);
  await assert.rejects(o.open(f[0]), code('REPLAY'), 'aynı çerçeve ikinci kez');
  // sıra dışı ama pencere içinde: kabul
  await o.open(f[50]); await o.open(f[20]); await o.open(f[49]);
  await assert.rejects(o.open(f[20]), code('REPLAY'));
  await o.open(f[99]);
  await assert.rejects(o.open(f[30]), code('REPLAY'), 'pencerenin altında kalan eski çerçeve (99 − 64 ≥ 30)');
  await o.open(f[40]); // 40 + 64 > 99: pencerede, ilk kez → kabul
  // aynı gönderen alanı + sayaçla (IV) FARKLI içerik: anahtarı bilen ama IV'yi yeniden kullanan istemci de reddedilir
  const fixed = new Uint8Array(SESSION_BYTES).fill(7);
  const a = createSealer(keys, { session: fixed }), b = createSealer(keys, { session: fixed });
  const o2 = createOpener(keys);
  const fa = await a.seal(enc.encode('birinci')), fb = await b.seal(enc.encode('ikinci'));
  assert.deepEqual(fa.subarray(4, HEADER_BYTES), fb.subarray(4, HEADER_BYTES), 'aynı IV');
  await o2.open(fa);
  await assert.rejects(o2.open(fb), code('REPLAY'), 'yeniden kullanılan IV');
  // eşzamanlı iki kopya: biri kabul, biri REPLAY
  const g = await a.seal(enc.encode('eşzamanlı'));
  const res = await Promise.allSettled([o2.open(g), o2.open(g)]);
  assert.equal(res.filter((r) => r.status === 'fulfilled').length, 1);
  assert.ok(code('REPLAY')(res.find((r) => r.status === 'rejected').reason));
});

test('crypto: sahte yüksek sayaçlı çerçeve pencereyi kaydıramaz', async () => {
  const keys = await deriveRoomKeys(generateRoomSecret(), generateRoomId());
  const s = createSealer(keys), o = createOpener(keys, { window: 16 });
  const f0 = await s.seal(enc.encode('0'));
  const forged = f0.slice();
  forged[4 + SESSION_BYTES] = 0x7f; // sayacın en anlamlı baytı → çok ileri bir sayaç; etiket tutmaz
  await assert.rejects(o.open(forged), code('AUTH'));
  assert.equal(dec.decode((await o.open(f0)).plaintext), '0', 'pencere ilerlemedi');
});

test('crypto: IV her çağrıda benzersiz; sayaç taşınca gönderen alanı yenilenir', async () => {
  const keys = await deriveRoomKeys(generateRoomSecret(), generateRoomId());
  const s = createSealer(keys);
  const ivs = new Set();
  const frames = await Promise.all(Array.from({ length: 500 }, (_, i) => s.seal(enc.encode(String(i)))));
  for (const f of frames) ivs.add(Buffer.from(f.subarray(4, HEADER_BYTES)).toString('hex'));
  assert.equal(ivs.size, 500, 'eşzamanlı çağrılarda bile IV yinelenmez');
  const h = parseFrameHeader(frames[499]);
  assert.equal(h.counter, 499); assert.equal(h.sender, s.sender);
  const near = createSealer(keys, { counter: MAX_COUNTER });
  const before = near.sender;
  const last = parseFrameHeader(await near.seal(enc.encode('son')));
  assert.equal(last.counter, MAX_COUNTER);
  const next = parseFrameHeader(await near.seal(enc.encode('taşma')));
  assert.equal(next.counter, 0);
  assert.notEqual(next.sender, before, 'taşmada yeni gönderen alanı (aynı IV asla tekrar etmez)');
  // iki sekme: rastgele gönderen alanları farklı
  assert.notEqual(createSealer(keys).sender, createSealer(keys).sender);
  assert.match(s.sender, /^[0-9a-f]{32}$/, 'oturum tuzu 128 bit');
});

test('crypto: her oturum kendi AES anahtarını kullanır; aynı sayaçlı iki oturum IV + anahtar paylaşmaz (inceleme bulgusu)', async () => {
  const keys = await deriveRoomKeys(generateRoomSecret(), generateRoomId());
  // iki oturum, ikisi de sayaç 0'dan başlar: IV'leri aynıdır (8 sıfır + 0) ama anahtarları farklıdır
  const a = createSealer(keys), b = createSealer(keys);
  const fa = await a.seal(enc.encode('aynı düz metin')), fb = await b.seal(enc.encode('aynı düz metin'));
  assert.notDeepEqual(fa.subarray(HEADER_BYTES), fb.subarray(HEADER_BYTES), 'aynı IV + aynı düz metin farklı şifreli metin verir → farklı anahtar');
  // A'nın şifreli metnini B'nin oturum tuzuyla göndermek: başka anahtar → AUTH
  const swapped = fa.slice(); swapped.set(fb.subarray(4, 4 + SESSION_BYTES), 4);
  await assert.rejects(createOpener(keys).open(swapped), code('AUTH'));
  // sahte oturum tuzlu çerçeveler anahtar önbelleğine girmez; doğrulanan oturum girer
  const o = createOpener(keys, { maxSenders: 4 });
  await o.open(fa);
  for (let i = 0; i < 20; i++) {
    const f = fa.slice(); f.set(nodeCrypto.randomBytes(SESSION_BYTES), 4);
    await assert.rejects(o.open(f), code('AUTH'));
  }
  assert.equal(o.cachedKeys(), 1, 'yalnız doğrulanmış oturum önbellekte');
  assert.equal(dec.decode((await o.open(await a.seal(enc.encode('sonra')))).plaintext), 'sonra');
});

test('crypto: parola kipi (PBKDF2-HMAC-SHA-256) node:crypto ile aynı; tur sınırı ve NFC', async () => {
  const room = generateRoomId();
  const it = PBKDF2_MIN_ITERATIONS;
  const s1 = await secretFromPassword('Şantiye-2026', room, it);
  const ref = nodeCrypto.pbkdf2Sync(Buffer.from('Şantiye-2026'.normalize('NFC')), Buffer.from('voltcad-collab/v1/pbkdf2|' + room), it, 32, 'sha256');
  assert.equal(s1, ref.toString('base64url'));
  assert.ok(validRoomSecret(s1));
  assert.equal(await secretFromPassword('S\u0327antiye-2026', room, it), s1, 'NFD girdi NFC ile aynı sırrı verir');
  assert.notEqual(await secretFromPassword('Şantiye-2026', generateRoomId(), it), s1, 'tuz oda kimliğini içerir');
  await assert.rejects(secretFromPassword('', room, it), code('BAD_PASSWORD'));
  await assert.rejects(secretFromPassword('x', room, 1000), code('BAD_PASSWORD'), 'düşük tur sayısı (düşürme saldırısı)');
  assert.ok(validIterations(PBKDF2_ITERATIONS));
  assert.ok(!validIterations(1.5));
  await assert.rejects(deriveRoomKeys('kısa', room), code('BAD_KEY'));
  await assert.rejects(deriveRoomKeys(generateRoomSecret(), 'oda'), code('BAD_KEY'));
  assert.throws(() => createSealer({}), code('BAD_KEY'));
});
