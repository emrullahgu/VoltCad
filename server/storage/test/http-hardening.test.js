// HTTP katmanı dayanıklılığı: gerçek (yerel döngü) soketlerle bozuk hedef, gövdesiz ret, bellek sınırları.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createNodeServer, splitTarget, clientIp } from '../src/http.js';
import { readConfig } from '../src/config.js';
import { encodeFrame } from '../src/util.js';
import { makeApp, newId } from './helpers.js';

const listen = async (server) => { await new Promise((r) => server.listen(0, '127.0.0.1', r)); return server.address().port; };
const stop = (server) => new Promise((r) => { server.close(r); server.closeAllConnections(); });
/** Ham soket: metni gönder, gelen her şeyi (bağlantı kapanana ya da ms dolana kadar) döndür */
const rawSend = (port, text, ms = 1500) => new Promise((resolve) => {
  let out = '';
  const s = net.connect(port, '127.0.0.1', () => s.write(text));
  const done = () => { clearTimeout(tm); s.destroy(); resolve(out); };
  const tm = setTimeout(done, ms);
  s.on('data', (c) => { out += c.toString('latin1'); });
  s.on('close', done); s.on('error', done);
});

test('bozuk istek hedefleri süreci düşürmez (ham soket)', async () => {
  const A = await makeApp();
  const server = createNodeServer(A.app);
  const port = await listen(server);
  try {
    for (const target of ['//', 'http://', 'http://[::bozuk/x', 'http://a:b:c/x', '*', '/%zz', '/v1/projects/%E0%A4%A/blob', '///?x=%']) {
      const r = await rawSend(port, `GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
      assert.match(r, /^HTTP\/1\.1 4\d\d /, `${target} → ${r.slice(0, 40)}`);
    }
    // yarıda kesilen gövde
    await rawSend(port, 'POST /v1/s/AAAAAAAAAAAAAAAAAAAAAA/open HTTP/1.1\r\nHost: x\r\nContent-Length: 100\r\n\r\nabc', 100);
    assert.equal((await fetch(`http://127.0.0.1:${port}/v1/health`)).status, 200, 'sunucu ayakta');
    // mutlak biçimli hedef (vekil) çalışır
    assert.match(await rawSend(port, 'GET http://depo.example/v1/health HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'), /^HTTP\/1\.1 200 /);
  } finally { await stop(server); }
  assert.deepEqual(splitTarget('/a?b=1?c'), { path: '/a', query: 'b=1?c' });
  assert.deepEqual(splitTarget('https://h:1/a'), { path: '/a', query: '' });
});

test('beklenmeyen hata 500 döner, süreç yaşar', async () => {
  let fail = true;
  const server = createNodeServer({ begin: async () => { if (fail) throw new Error('beklenmeyen'); return { response: { status: 204, headers: {}, body: '' } }; } });
  const port = await listen(server);
  const err = console.error; console.error = () => {};
  try {
    assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 500);
    fail = false;
    assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 204);
  } finally { console.error = err; await stop(server); }
});

test('kimliksiz ya da yanlış yol: gövde beklenmeden yanıt; JSON sınırı akışta; yükleme sınırları', async () => {
  const A = await makeApp({ limits: { maxBlobBytes: 5 * 1024 * 1024 } });
  const server = createNodeServer(A.app, { maxUploadsPerUser: 1, maxInflightBytes: 6 * 1024 * 1024 });
  const port = await listen(server);
  const tok = A.signer.token({ sub: 'u1' }), tok2 = A.signer.token({ sub: 'u2' });
  const head = (method, p, len, t) => `${method} ${p} HTTP/1.1\r\nHost: x\r\nContent-Length: ${len}\r\n${t ? `Authorization: Bearer ${t}\r\n` : ''}\r\n`;
  try {
    // yalnız başlık gönderilir, gövde HİÇ gönderilmez: yanıt yine gelir
    assert.match(await rawSend(port, head('PUT', `/v1/projects/${newId()}`, 200e6), 1000), /^HTTP\/1\.1 401 /);
    assert.match(await rawSend(port, head('POST', '/olmayan', 200e6), 1000), /^HTTP\/1\.1 404 /);
    assert.match(await rawSend(port, head('PUT', '/v1/keys', 300 * 1024, tok), 1000), /^HTTP\/1\.1 413 /, 'JSON uçları 256 KB');
    assert.match(await rawSend(port, head('PUT', `/v1/projects/${newId()}`, 200e6, tok), 1000), /^HTTP\/1\.1 413 /);
    // boyu bildirilmeyen (chunked) JSON gövdesi de akışta sınırlanır
    const big = await fetch(`http://127.0.0.1:${port}/v1/keys`, { method: 'PUT', duplex: 'half', headers: { authorization: `Bearer ${tok}` },
      body: new ReadableStream({ start(c) { for (let i = 0; i < 5; i++) c.enqueue(new Uint8Array(100 * 1024)); c.close(); } }) }).then((r) => r.status, () => 'kesildi');
    assert.ok(big === 413 || big === 'kesildi', String(big));
    // u1 bir yüklemeyi açık tutuyor: ikincisi 429; başka kullanıcınınki toplam sınırı aşınca 503
    const hold = net.connect(port, '127.0.0.1');
    hold.on('error', () => {});
    hold.write(head('PUT', `/v1/projects/${newId()}`, 4e6, tok));
    await new Promise((r) => setTimeout(r, 200));
    assert.match(await rawSend(port, head('PUT', `/v1/projects/${newId()}`, 1000, tok), 500), /^HTTP\/1\.1 429 /);
    assert.match(await rawSend(port, head('PUT', `/v1/projects/${newId()}`, 4e6, tok2), 500), /^HTTP\/1\.1 503 /);
    hold.destroy();
    await new Promise((r) => setTimeout(r, 200));
    const again = await fetch(`http://127.0.0.1:${port}/v1/projects/${newId()}`, { method: 'PUT', headers: { authorization: `Bearer ${tok}` }, body: encodeFrame({ baseRev: 1 }, new Uint8Array(10)) });
    assert.equal(again.status, 404, 'bağlantı kopunca hak geri verilir');
  } finally { await stop(server); }
});

test('istemci adresi: X-Forwarded-For sağdan okunur, istemcinin uydurduğu girdi kullanılmaz', () => {
  const rq = (xff) => ({ headers: xff ? { 'x-forwarded-for': xff } : {}, socket: { remoteAddress: '10.0.0.1' } });
  assert.equal(clientIp(rq('6.6.6.6'), 0), '10.0.0.1', 'vekil tanımlı değilse başlık yok sayılır');
  assert.equal(clientIp(rq('6.6.6.6, 203.0.113.9'), 1), '203.0.113.9');
  assert.equal(clientIp(rq('6.6.6.6, 203.0.113.9, 10.1.1.1'), 2), '203.0.113.9');
  assert.equal(clientIp(rq('6.6.6.6'), 2), '10.0.0.1', 'beklenenden az girdi: doğrudan adres');
  assert.equal(readConfig({ STORAGE_TRUST_PROXY: '1' }).trustProxy, 1);
});
