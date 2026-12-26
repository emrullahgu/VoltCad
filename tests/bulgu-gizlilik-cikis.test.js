// Bulgu (gizlilik): çıkış kapısı — önizlemede görünmeyen başlıklar ve veri / anahtar taşıyan isteğin yönlendirmeyle başka yere gitmesi.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEgressGate, createConsentStore, previewHeaders } from '../src/privacy/egress.js';
import { createGateTransport, createMemoryKeyStore } from '../src/agent/providers/transport.js';

function gateWith() {
  const seen = { previews: [], sent: [] };
  const gate = createEgressGate({
    consent: createConsentStore(), env: 'desktop',
    ui: { askConsent: async () => true, preview: async (i) => { seen.previews.push(i); return true; } },
    transport: async (r) => { seen.sent.push(r); return { ok: true, status: 200 }; },
  });
  return { gate, seen };
}
const target = (kind) => ({ id: 'plugin:x', label: 'x', origins: ['https://ornek.com'], kind });

test('önizleme: eklentinin başlığa koyduğu veri de gösterilir', async () => {
  const { gate, seen } = gateWith();
  await gate.send({ target: target('plugin'), url: 'https://ornek.com/a', headers: { authorization: 'CIZIM-VERISI', accept: '*/*' } });
  const h = previewHeaders(seen.previews[0]);
  assert.deepEqual(h.find((x) => x.name === 'authorization'), { name: 'authorization', value: 'CIZIM-VERISI' });
  assert.equal(h.length, 2);
});

test('önizleme: uygulamanın kendi anahtarı ekranda açık yazılmaz, varlığı belirtilir', async () => {
  const { gate, seen } = gateWith();
  await gate.send({ target: target('llm'), url: 'https://ornek.com/a', headers: { 'X-Api-Key': 'sk-gizli-123' } });
  const h = previewHeaders(seen.previews[0]);
  assert.equal(h.length, 1);
  assert.ok(!JSON.stringify(h).includes('sk-gizli'));
});

test('gövde ya da kimlik başlığı taşıyan istek yönlendirme izlemez; yalın indirme izler', async () => {
  const { gate, seen } = gateWith();
  const t = target('other'), url = 'https://ornek.com/a';
  await gate.send({ target: t, url });
  await gate.send({ target: t, url, method: 'POST', body: '{}' });
  await gate.send({ target: t, url, method: 'POST', body: '{}', redirect: 'follow' });
  await gate.send({ target: t, url, headers: { Authorization: 'Bearer x' } });
  await gate.send({ target: t, url, headers: { 'x-api-key': 'x' } });
  await gate.send({ target: t, url, redirect: 'manual' });
  assert.deepEqual(seen.sent.map((s) => s.redirect), ['follow', 'error', 'error', 'error', 'error', 'manual']);
});

test('web ajan isteği: anahtar ve istem yönlendirmeyle başka kökene gitmez', async () => {
  const { gate, seen } = gateWith();
  const keys = createMemoryKeyStore(); keys.set('a', 'sk-1');
  const send = createGateTransport({ egressSend: (r) => gate.send(r), keys })({ id: 'a' }, { target: target('llm') });
  await send({ url: 'https://ornek.com/v1', method: 'POST', headers: {}, body: '{}', auth: { scheme: 'x-api-key' } });
  assert.equal(seen.sent[0].headers['x-api-key'], 'sk-1');
  assert.equal(seen.sent[0].redirect, 'error');
});
