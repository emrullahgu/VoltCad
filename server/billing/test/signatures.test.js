import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyPaddleSignature, signPaddle, parsePaddleSignature } from '../src/webhooks/paddle.js';
import { verifyIyzicoSignature, signIyzico, iyzicoSignatureMessage } from '../src/webhooks/iyzico.js';
import { iyzicoAuthHeaders } from '../src/providers/iyzico.js';
import { Secret, safeEqualHex, hmacHex } from '../src/util.js';
import { fixture } from './helpers.js';

const code = (c) => (e) => e.code === c;

test('Paddle: kendi ürettiğimiz bilinen-yanıt örneği doğrulanır', () => {
  const k = fixture('paddle/signature.known-answer.json');
  const r = verifyPaddleSignature(Buffer.from(k.rawBody), k.header, [new Secret(k.secret)], { nowMs: k.ts * 1000 + 10_000, toleranceSec: 300 });
  assert.equal(r.ts, k.ts);
});

test('Paddle: gövdede tek bayt değişirse imza tutmaz', () => {
  const k = fixture('paddle/signature.known-answer.json');
  const tampered = k.rawBody.replace('"active"', '"activE"');
  assert.throws(() => verifyPaddleSignature(tampered, k.header, [new Secret(k.secret)], { nowMs: k.ts * 1000, toleranceSec: 300 }), code('E_SIG_INVALID'));
});

test('Paddle: yeniden biçimlendirilmiş (ayrıştırılıp yeniden yazılmış) gövde reddedilir — ham bayt şart', () => {
  const k = fixture('paddle/signature.known-answer.json');
  const reformatted = JSON.stringify(JSON.parse(k.rawBody), null, 2);
  assert.throws(() => verifyPaddleSignature(reformatted, k.header, [new Secret(k.secret)], { nowMs: k.ts * 1000, toleranceSec: 300 }), code('E_SIG_INVALID'));
});

test('Paddle: eski ve gelecekteki zaman damgası (tekrar oynatma) reddedilir', () => {
  const k = fixture('paddle/signature.known-answer.json');
  const s = [new Secret(k.secret)];
  assert.throws(() => verifyPaddleSignature(k.rawBody, k.header, s, { nowMs: (k.ts + 301) * 1000, toleranceSec: 300 }), code('E_SIG_STALE'));
  assert.throws(() => verifyPaddleSignature(k.rawBody, k.header, s, { nowMs: (k.ts - 301) * 1000, toleranceSec: 300 }), code('E_SIG_STALE'));
  assert.doesNotThrow(() => verifyPaddleSignature(k.rawBody, k.header, s, { nowMs: (k.ts + 299) * 1000, toleranceSec: 300 }));
});

test('Paddle: sır döndürme — birden çok h1 ve birden çok sır', () => {
  const body = '{"event_id":"evt_x","event_type":"a","data":{}}';
  const ts = 1_800_000_000;
  const oldH = signPaddle(body, 'eski-sir', ts).split(';')[1];
  const newH = signPaddle(body, 'yeni-sir', ts).split(';')[1];
  const header = `ts=${ts};${oldH};${newH}`;
  assert.doesNotThrow(() => verifyPaddleSignature(body, header, [new Secret('yeni-sir')], { nowMs: ts * 1000, toleranceSec: 5 }));
  assert.doesNotThrow(() => verifyPaddleSignature(body, `ts=${ts};${oldH}`, [new Secret('yeni-sir'), new Secret('eski-sir')], { nowMs: ts * 1000, toleranceSec: 5 }));
  assert.throws(() => verifyPaddleSignature(body, `ts=${ts};${oldH}`, [new Secret('baska')], { nowMs: ts * 1000, toleranceSec: 5 }), code('E_SIG_INVALID'));
});

test('Paddle: eksik/bozuk başlık ve tanımsız sır', () => {
  assert.throws(() => parsePaddleSignature(''), code('E_SIG_MISSING'));
  assert.throws(() => parsePaddleSignature('h1=abc'), code('E_SIG_MALFORMED'));
  assert.throws(() => parsePaddleSignature('ts=abc;h1=00'), code('E_SIG_MALFORMED'));
  assert.throws(() => verifyPaddleSignature('{}', 'ts=1;h1=00', [], { nowMs: 1000, toleranceSec: 5 }), code('E_CONFIG'));
  assert.throws(() => verifyPaddleSignature('{}', 'ts=1;h1=zz', [new Secret('s')], { nowMs: 1000, toleranceSec: 5 }), code('E_SIG_INVALID'));
});

test('iyzico: abonelik olayı bilinen-yanıt imzası doğrulanır', () => {
  const k = fixture('iyzico/signature.known-answer.json');
  const body = fixture(`iyzico/${k.fixture}`);
  assert.equal(signIyzico(body, k.secretKey, k.merchantId), k.signature);
  assert.equal(verifyIyzicoSignature(body, k.signature.toUpperCase(), { secretKey: new Secret(k.secretKey), merchantId: k.merchantId, nowMs: body.iyziEventTime + 1000, toleranceSec: 86400 }), true);
});

test('iyzico: değiştirilmiş alan, yanlış üye işyeri, eski olay reddedilir', () => {
  const k = fixture('iyzico/signature.known-answer.json');
  const body = fixture(`iyzico/${k.fixture}`);
  const opts = { secretKey: new Secret(k.secretKey), merchantId: k.merchantId, nowMs: body.iyziEventTime + 1000, toleranceSec: 86400 };
  assert.throws(() => verifyIyzicoSignature({ ...body, orderReferenceCode: 'baska' }, k.signature, opts), code('E_SIG_INVALID'));
  assert.throws(() => verifyIyzicoSignature({ ...body, iyziEventType: 'subscription.order.failure' }, k.signature, opts), code('E_SIG_INVALID'));
  assert.throws(() => verifyIyzicoSignature({ ...body, merchantId: '99' }, k.signature, opts), code('E_SIG_INVALID'));
  assert.throws(() => verifyIyzicoSignature(body, k.signature, { ...opts, nowMs: body.iyziEventTime + 86_401_000 }), code('E_SIG_STALE'));
  assert.throws(() => verifyIyzicoSignature(body, k.signature, { ...opts, nowMs: body.iyziEventTime - 600_000 }), code('E_SIG_STALE'));
  assert.throws(() => verifyIyzicoSignature(body, '', opts), code('E_SIG_MISSING'));
  assert.throws(() => verifyIyzicoSignature(body, k.signature, { ...opts, secretKey: new Secret('') }), code('E_CONFIG'));
});

test('iyzico: HPP ve API olaylarının ileti biçimleri', () => {
  const hpp = { iyziEventType: 'CHECKOUT_FORM_AUTH', iyziPaymentId: 1, token: 'tok', paymentConversationId: 'c', status: 'SUCCESS' };
  assert.equal(iyzicoSignatureMessage(hpp, 'SK', 'M'), 'SKCHECKOUT_FORM_AUTH1tokcSUCCESS');
  const api = { iyziEventType: 'REFUND', paymentId: 2, paymentConversationId: 'c', status: 'SUCCESS' };
  assert.equal(iyzicoSignatureMessage(api, 'SK', 'M'), 'SKREFUND2cSUCCESS');
  assert.equal(verifyIyzicoSignature(api, signIyzico(api, 'SK', 'M'), { secretKey: new Secret('SK'), merchantId: 'M', nowMs: 0, toleranceSec: 0 }), true);
});

test('iyzico IYZWSv2 yetki başlığı: biçim ve imza', () => {
  const h = iyzicoAuthHeaders({ apiKey: 'AK', secretKey: 'SK', uriPath: '/v2/subscription/subscriptions/abc?x=1', body: '{"a":1}', randomKey: 'R123' });
  assert.equal(h['x-iyzi-rnd'], 'R123');
  assert.match(h.authorization, /^IYZWSv2 /);
  const decoded = Buffer.from(h.authorization.slice(8), 'base64').toString('utf8');
  assert.equal(decoded, `apiKey:AK&randomKey:R123&signature:${hmacHex('SK', 'R123/v2/subscription/subscriptions/abc{"a":1}')}`);
});

test('safeEqualHex: uzunluk ve biçim denetimi', () => {
  assert.equal(safeEqualHex('ab', 'AB'), true);
  assert.equal(safeEqualHex('ab', 'abc'), false);
  assert.equal(safeEqualHex('zz', 'zz'), false);
  assert.equal(safeEqualHex('', ''), false);
  assert.equal(safeEqualHex(undefined, 'ab'), false);
});
