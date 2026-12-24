// Çıkış kapısı (egress-gate): köken eşleme, CSP eşitliği, azaltma dönüşümleri, rıza yokken 0 ağ çağrısı, denetim kaydı.
// Ayrıntı: docs/features/privacy.md
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import {
  CSP_CONNECT, CSP_POLICY, normPattern, originMatches, parseUrl, cspAllows, isLoopbackHost, isPrivateHost,
  createEgressGate, createConsentStore, normTarget, redactDrawing, redactGltf, gltfBounds, sha256Hex, toBytes, previewText, EgressError,
  createAllowSync, createDesktopTransport, fileParamDecision, recCovers,
} from '../src/privacy/egress.js';
import { createAuditLog, normEntry, normRetention, DEFAULT_RETENTION_DAYS } from '../src/privacy/auditlog.js';

const require = createRequire(import.meta.url);
const eg = require('../electron/ipc/egress.cjs');
const DAY = 86400000;

// ---------------------------------------------------------------- izin listesi eşlemesi
// [desen, url, beklenen, seçenekler?] — saf modül ve ana süreç (CJS) aynı tabloyla sınanır
const MATCH = [
  ['https://api.ornek.com', 'https://api.ornek.com/v1/x?y=1', true],
  ['https://api.ornek.com', 'https://API.ORNEK.COM:443/', true],
  ['https://api.ornek.com', 'https://api.ornek.com:8443/', false],          // port farklı
  ['https://api.ornek.com', 'http://api.ornek.com/', false],                // şema farklı
  ['https://api.ornek.com', 'https://kotu.api.ornek.com/', false],          // tam kökende alt alan yok
  ['https://api.ornek.com', 'https://api.ornek.com.kotu.net/', false],      // sonek saldırısı
  ['https://*.ornek.com', 'https://a.ornek.com/', true],                    // alt alan
  ['https://*.ornek.com', 'https://a.b.ornek.com/', true],                  // derin alt alan
  ['https://*.ornek.com', 'https://ornek.com/', false],                     // joker apeksi kapsamaz
  ['https://*.ornek.com', 'https://kotuornek.com/', false],
  ['https://*.ornek.com', 'https://a.ornek.com:444/', false],
  ['https://ornek.com:8443', 'https://ornek.com:8443/a', true],
  ['http://127.0.0.1:11434', 'http://127.0.0.1:11434/api/chat', true],       // loopback istisnası
  ['http://127.0.0.1:11434', 'http://127.0.0.1:11435/', false],
  ['http://127.0.0.1:11434', 'http://localhost:11434/', false],             // farklı köken (RFC 6454)
  ['http://localhost:*', 'http://localhost:1234/v1', true],
  ['http://127.0.0.1:*', 'http://127.0.0.1:80/', true],
  ['wss://collab.ornek.com', 'wss://collab.ornek.com/oda', true],
  ['ws://192.168.1.20:8787', 'ws://192.168.1.20:8787/', true, { lan: true }],
  ['https://api.ornek.com', 'https://kullanici:sifre@api.ornek.com/', false], // kullanıcı bilgisi reddedilir
  ['https://api.ornek.com', 'ftp://api.ornek.com/', false],
];
const BAD = [
  'http://api.ornek.com',           // düz http genel internete yok
  'ws://api.ornek.com',             // düz ws genel internete yok
  'ws://192.168.1.20:8787',         // özel ağ ancak {lan:true} ile
  'https://*.com',                  // tek etiketli joker
  'https://*.127.0.0.1',            // IP jokeri
  'https://ornek.com:*',            // port jokeri yalnız loopback
  'https://ornek.com/yol',          // yol yok
  'https://*ornek.com',
  'https://ornek..com',
  'javascript:alert(1)',
  '',
];

test('izin listesi eşlemesi: alt alan, port, http reddi, 127.0.0.1 istisnası (saf + ana süreç aynı)', () => {
  for (const [p, u, want, o] of MATCH) {
    assert.equal(originMatches(p, u, o || {}), want, `saf: ${p} ~ ${u}`);
    assert.equal(eg.originMatches(p, u, o || {}), want, `cjs: ${p} ~ ${u}`);
  }
  for (const p of BAD) {
    assert.equal(normPattern(p), null, `saf reddetmeli: ${p}`);
    assert.equal(eg.normPattern(p), null, `cjs reddetmeli: ${p}`);
  }
  assert.ok(normPattern('ws://10.0.0.5:9000', { lan: true }));
  assert.ok(normPattern('http://172.20.1.1:80', { lan: true }));
  assert.equal(normPattern('http://172.32.1.1', { lan: true }), null, '172.32 özel ağ değil');
  assert.equal(normPattern('https://api.ornek.com:443').text, 'https://api.ornek.com');
  assert.equal(normPattern('HTTPS://*.Ornek.COM/').text, 'https://*.ornek.com');
  for (const h of ['127.0.0.1', '127.8.9.10', 'localhost', '[::1]', '::1']) { assert.ok(isLoopbackHost(h), h); assert.ok(eg.isLoopbackHost(h), h); }
  for (const h of ['128.0.0.1', '10.0.0.1', 'localhost.ornek.com', '1270.0.0.1']) assert.equal(isLoopbackHost(h), false, h);
  for (const h of ['10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.0.1']) assert.ok(isPrivateHost(h), h);
  for (const h of ['172.15.0.1', '8.8.8.8', '192.169.0.1']) assert.equal(isPrivateHost(h), false, h);
  assert.equal(parseUrl('https://a.com').port, '443');
});

test('CSP: index.html <meta>, saf modül ve Electron başlığı aynı; https: joker kaynağı yok', () => {
  assert.equal(CSP_POLICY, eg.CSP_POLICY);
  assert.deepEqual([...CSP_CONNECT], [...eg.CSP_CONNECT]);
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const m = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html);
  assert.ok(m, 'CSP meta yok');
  assert.equal(m[1], CSP_POLICY);
  const connect = /connect-src ([^;]*)/.exec(m[1])[1].split(' ');
  assert.ok(!connect.includes('https:'), 'connect-src https: (her köken) daraltılmış olmalı');
  assert.ok(!connect.includes('http:'));
  // Electron main.cjs başlığı aynı sabiti kullanır
  const main = fs.readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8');
  assert.match(main, /'content-security-policy': egressIpc\.CSP_POLICY/);
  // CSP eşlemesi
  assert.ok(cspAllows('https://api.anthropic.com/v1/messages'));
  assert.ok(cspAllows('https://x.openai.azure.com/openai'));
  assert.ok(cspAllows('http://127.0.0.1:11434/api/tags'));
  assert.ok(cspAllows('ws://192.168.1.5:8787/'));
  assert.ok(!cspAllows('https://evil.example/'));
  assert.ok(!cspAllows('https://openai.azure.com/'));
  assert.ok(cspAllows('https://app.ornek.com/x.dxf', { selfOrigin: 'https://app.ornek.com' }), "'self'");
  assert.ok(!cspAllows('https://baska.com/x.dxf', { selfOrigin: 'https://app.ornek.com' }), '?file= başka köken');
});

test('hedef tanımı: geçersiz köken reddi, rızasız yalnız loopback', () => {
  assert.throws(() => normTarget({ id: 'x', origins: ['http://api.ornek.com'] }), EgressError);
  assert.throws(() => normTarget({ id: 'x', origins: [] }), EgressError);
  assert.throws(() => normTarget({ id: 'bad id!', origins: ['https://a.com'] }), EgressError);
  assert.equal(normTarget({ id: 'x', origins: ['https://a.com'], consent: 'none' }).consent, 'required', 'bulut hedefi rızasız olamaz');
  assert.equal(normTarget({ id: 'ollama', origins: ['http://127.0.0.1:11434'], consent: 'none' }).consent, 'none');
  assert.equal(normTarget({ id: 'k', origins: ['http://127.0.0.1:1', 'https://a.com'], consent: 'none' }).consent, 'required');
});

// ---------------------------------------------------------------- sahte ağ
function fakeNet() {
  const calls = [];
  const transport = async (req) => { calls.push(req); return { ok: true, status: 200, headers: { get: () => null } }; };
  return { calls, transport };
}
const memStore = () => { let v = null; return { get: () => v, set: (x) => { v = JSON.parse(JSON.stringify(x)); } }; };

test('rıza yokken sahte ağ katmanında 0 çağrı; rıza + önizleme sonrası tek çağrı; her gönderimde önizleme', async () => {
  const net = fakeNet();
  const audit = createAuditLog();
  const asked = [], previews = [];
  let answer = false, previewOk = true;
  const gate = createEgressGate({
    transport: net.transport, audit, env: 'desktop',
    ui: { askConsent: async (tg) => { asked.push(tg.id); return answer; }, preview: async (info) => { previews.push(info); return previewOk; } },
  });
  gate.register({ id: 'llm', label: 'Bulut LLM', origins: ['https://api.ornek.com'], purpose: 'test' });
  const body = JSON.stringify({ katman: 'GIZLI-PANO', x: 1 });

  // 1) rıza reddedilir → 0 ağ çağrısı, önizleme de yok
  await assert.rejects(gate.send({ target: 'llm', url: 'https://api.ornek.com/v1', method: 'POST', body }), (e) => e.code === 'NO_CONSENT');
  assert.equal(net.calls.length, 0);
  assert.equal(previews.length, 0);
  // 2) UI hiç yoksa (kapalı başarısız) → 0 çağrı
  const gate2 = createEgressGate({ transport: net.transport, env: 'desktop' });
  gate2.register({ id: 'llm', origins: ['https://api.ornek.com'] });
  await assert.rejects(gate2.send({ target: 'llm', url: 'https://api.ornek.com/v1', body }), (e) => e.code === 'NO_CONSENT');
  assert.equal(net.calls.length, 0);
  // 3) izinli olmayan köken → rıza sorulmadan engellenir
  await assert.rejects(gate.send({ target: 'llm', url: 'https://kotu.example/v1', body }), (e) => e.code === 'ORIGIN');
  await assert.rejects(gate.send({ target: 'yok', url: 'https://api.ornek.com/v1', body }), (e) => e.code === 'NO_TARGET');
  assert.equal(net.calls.length, 0);
  assert.equal(asked.length, 1);
  // 4) rıza verilir, önizleme iptal edilir → 0 çağrı
  answer = true; previewOk = false;
  await assert.rejects(gate.send({ target: 'llm', url: 'https://api.ornek.com/v1', method: 'POST', body }), (e) => e.code === 'CANCELLED');
  assert.equal(net.calls.length, 0);
  assert.ok(gate.hasConsent('llm'));
  // 5) önizleme onaylanır → tek çağrı; önizleme hedef, adres, boyut ve SHA-256'yı içerir
  previewOk = true;
  await gate.send({ target: 'llm', url: 'https://api.ornek.com/v1', method: 'POST', body });
  assert.equal(net.calls.length, 1);
  const pv = previews.at(-1);
  assert.equal(pv.target.id, 'llm');
  assert.equal(pv.url, 'https://api.ornek.com/v1');
  assert.equal(pv.size, toBytes(body).length);
  assert.equal(pv.sha256, await sha256Hex(body));
  assert.match(previewText(pv.bytes), /GIZLI-PANO/);
  // 6) ikinci gönderim: rıza tekrar sorulmaz ama önizleme yine gösterilir
  await gate.send({ target: 'llm', url: 'https://api.ornek.com/v2', method: 'POST', body: 'x' });
  assert.equal(asked.length, 2, 'rıza yalnız ilk seferde');
  assert.equal(previews.length, 3, 'her gönderimde önizleme');
  // 7) rıza geri alınınca tekrar 0 çağrı
  gate.consent.revoke('llm'); answer = false;
  await assert.rejects(gate.send({ target: 'llm', url: 'https://api.ornek.com/v1', body }), (e) => e.code === 'NO_CONSENT');
  assert.equal(net.calls.length, 2);
  // denetim kaydı: içerik yok
  const log = audit.list();
  assert.deepEqual(log.map((e) => e.result), ['denied', 'blocked', 'cancelled', 'sent', 'sent', 'denied']);
  assert.ok(!JSON.stringify(log).includes('GIZLI-PANO'), 'kayıtta içerik olmamalı');
  assert.ok(!JSON.stringify(log).includes('/v1'), 'kayıtta yol olmamalı (yalnız köken)');
  assert.equal(log[3].sha256, await sha256Hex(body));
  assert.equal(log[3].status, 200);
});

test('web: CSP dışı köken açık hatayla reddedilir (ağ çağrılmaz); loopback hedef rızasız ve önizlemesiz', async () => {
  const net = fakeNet();
  const gate = createEgressGate({ transport: net.transport, env: 'web', ui: { askConsent: async () => true, preview: async () => true } });
  gate.register({ id: 'plugin:tr.ornek.x', origins: ['https://servis.ornek.com'] });
  await assert.rejects(gate.send({ target: 'plugin:tr.ornek.x', url: 'https://servis.ornek.com/a' }), (e) => e.code === 'CSP');
  assert.equal(net.calls.length, 0);
  let ui = 0;
  const g2 = createEgressGate({ transport: net.transport, env: 'web', ui: { askConsent: async () => { ui++; return false; }, preview: async () => { ui++; return false; } } });
  g2.register({ id: 'ollama', origins: ['http://127.0.0.1:11434'], consent: 'none' });
  await g2.send({ target: 'ollama', url: 'http://127.0.0.1:11434/api/chat', method: 'POST', body: '{}' });
  assert.equal(net.calls.length, 1);
  assert.equal(ui, 0);
  assert.deepEqual(g2.allowPatterns(), ['http://127.0.0.1:11434']);
});

test('rıza deposu: varsayılan kapalı, proje kapsamı, kalıcılık, izin listesi', async () => {
  const st = memStore();
  const c = createConsentStore(st);
  assert.equal(c.has('a'), false);
  c.grant('a', '', 5, ['https://a.com']);
  c.grant('b', 'proje-1', 6, ['https://*.b.com']);
  assert.ok(createConsentStore(st).has('a'), 'kalıcı');
  assert.ok(c.has('b', 'proje-1'));
  assert.equal(c.has('b', 'proje-2'), false);
  assert.equal(c.has('b'), false);
  const net = fakeNet();
  const gate = createEgressGate({ consent: c, transport: net.transport, env: 'desktop', ui: { askConsent: async () => false, preview: async () => true } });
  gate.register({ id: 'a', origins: ['https://a.com'] });
  gate.register({ id: 'b', origins: ['https://*.b.com'], scope: 'project' });
  gate.register({ id: 'c', origins: ['https://c.com'] });
  gate.register({ id: 'lan', origins: ['ws://192.168.1.2:8787'], lan: true });
  c.grant('lan', '', 7, ['ws://192.168.1.2:8787']);
  c.grant('c', '', 8); // kökensiz kayıt hiçbir kökeni kapsamaz
  assert.deepEqual(gate.allowPatterns(), ['https://*.b.com', 'https://a.com', { pattern: 'ws://192.168.1.2:8787', lan: true }]);
  await gate.send({ target: 'b', scope: 'proje-1', url: 'https://x.b.com/' });
  await assert.rejects(gate.send({ target: 'b', scope: 'proje-2', url: 'https://x.b.com/' }), (e) => e.code === 'NO_CONSENT');
  assert.equal(net.calls.length, 1);
  c.revoke('b');
  assert.equal(c.has('b', 'proje-1'), false);
  c.revokeAll();
  assert.deepEqual(c.list(), []);
});

// ---------------------------------------------------------------- azaltma
const DRAWING = {
  format: 'voltcad', version: 3, uid: 'belge-uid-123', units: 4,
  header: { INSUNITS: 4, $LASTSAVEDBY: 'Ahmet Yılmaz', $EXTMIN: { x: 500000, y: 4200000, z: 0 }, $AUTHOR: 'Ahmet Yılmaz', $DIMSCALE: 1 },
  layers: [{ name: '0' }, { name: 'MÜŞTERİ-ACME-PANO', description: 'gizli' }, { name: 'AYDINLATMA' }],
  blocks: [{ name: 'ACME_LOGO', basePoint: { x: 0, y: 0 }, entities: [{ type: 'TEXT', layer: 'MÜŞTERİ-ACME-PANO', text: 'ACME A.Ş.', startPoint: { x: 1, y: 1 } }, { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 5, y: 0 } }] }],
  entities: [
    { uid: 'e1', type: 'LINE', layer: 'MÜŞTERİ-ACME-PANO', startPoint: { x: 500010, y: 4200020, z: 3 }, endPoint: { x: 500110, y: 4200020, z: 3 }, author: 'Ahmet Yılmaz' },
    { uid: 'e2', type: 'TEXT', layer: 'AYDINLATMA', text: 'Ahmet Yılmaz — 0532 000 00 00', startPoint: { x: 500050, y: 4200050 } },
    { uid: 'e3', type: 'INSERT', layer: 'AYDINLATMA', name: 'ACME_LOGO', insertionPoint: { x: 500200, y: 4200100, z: 0 }, attribs: [{ tag: 'SAHIP', value: 'Ahmet Yılmaz' }] },
    { uid: 'e4', type: 'ELLIPSE', layer: 'AYDINLATMA', center: { x: 500300, y: 4200200, z: 0 }, majorAxisEndPoint: { x: 10, y: 0, z: 0 }, extrusionDirection: { x: 0, y: 0, z: 1 } },
    { uid: 'e5', type: 'MTEXT', layer: 'AYDINLATMA', text: 'Proje: ACME Fabrikası', insertionPoint: { x: 500400, y: 4200300 } },
    { uid: 'e6', type: 'LWPOLYLINE', layer: 'AYDINLATMA', vertices: [{ x: 500005, y: 4200010 }, { x: 500500, y: 4200400 }] },
  ],
  docExt: { review: { authors: ['Ahmet Yılmaz'] } },
  layouts: [{ name: 'Pafta1', entities: [{ type: 'TEXT', text: 'Çizen: Ahmet Yılmaz', startPoint: { x: 10, y: 10 } }] }],
  groups: [], constraints: [],
};

test('azaltma: katman adı, metin ve yazar adı kalmaz; koordinatlar orijine taşınır; girdi değişmez', () => {
  const before = JSON.stringify(DRAWING);
  const { data, report } = redactDrawing(DRAWING, { stripLayerNames: true, stripText: true, stripMeta: true, toOrigin: true });
  assert.equal(JSON.stringify(DRAWING), before, 'girdi değişmemeli');
  const s = JSON.stringify(data);
  for (const bad of ['MÜŞTERİ-ACME-PANO', 'AYDINLATMA', 'ACME', 'Ahmet', '0532', 'belge-uid-123', 'gizli', 'Fabrikası', 'LASTSAVEDBY', 'AUTHOR', 'EXTMIN']) assert.ok(!s.includes(bad), `kalmamalı: ${bad}`);
  assert.deepEqual(data.layers.map((l) => l.name), ['0', 'L1', 'L2']);
  assert.deepEqual(data.entities.map((e) => e.type), ['LINE', 'INSERT', 'ELLIPSE', 'LWPOLYLINE']);
  assert.equal(report.removedText, 3);
  assert.equal(data.entities[1].name, 'B1');
  assert.equal(data.blocks[0].name, 'B1');
  assert.equal(data.blocks[0].entities.length, 1, 'blok içi metin de silinir');
  assert.deepEqual(data.blocks[0].entities[0].endPoint, { x: 5, y: 0 }, 'blok içeriği bloğa göreli: kaydırılmaz');
  assert.deepEqual(data.header, { INSUNITS: 4, $DIMSCALE: 1 });
  // orijine taşıma: sınır kutusunun min köşesi (0,0), göreli vektörler değişmez
  let minx = Infinity, miny = Infinity;
  for (const e of data.entities) for (const p of [e.startPoint, e.endPoint, e.insertionPoint, e.center, ...(e.vertices || [])]) if (p) { minx = Math.min(minx, p.x); miny = Math.min(miny, p.y); }
  assert.equal(minx, 0); assert.equal(miny, 0);
  assert.deepEqual(data.entities[0].startPoint, { x: 5, y: 10, z: 3 });
  assert.deepEqual(data.entities[2].majorAxisEndPoint, { x: 10, y: 0, z: 0 });
  assert.deepEqual(data.entities[2].extrusionDirection, { x: 0, y: 0, z: 1 });
  assert.deepEqual(report.shift, { x: -500005, y: -4200010, z: 0 });
  assert.ok(!('layouts' in data) && !('docExt' in data) && !('uid' in data));
});

test('azaltma: yalnız seçim (kullanılan bloklar dahil) ve seçeneksiz kopya', () => {
  const { data } = redactDrawing(DRAWING, { selection: ['e3', 'e6'] });
  assert.deepEqual(data.entities.map((e) => e.uid), ['e3', 'e6']);
  assert.deepEqual(data.blocks.map((b) => b.name), ['ACME_LOGO']);
  const { data: d2 } = redactDrawing(DRAWING, { selection: new Set(['e1']) });
  assert.deepEqual(d2.blocks, []);
  assert.ok(!('layouts' in d2));
  const { data: d3 } = redactDrawing(DRAWING, {});
  assert.deepEqual(d3, JSON.parse(JSON.stringify(DRAWING)));
});

const GLTF = {
  asset: { version: '2.0', generator: 'VoltCAD export3d (Ahmet Yılmaz)', copyright: '© ACME A.Ş.', extras: { author: 'Ahmet Yılmaz' } },
  scene: 0,
  scenes: [{ name: 'ACME Fabrikası', nodes: [0] }],
  nodes: [
    { name: 'MÜŞTERİ-ACME-PANO', translation: [500000, 4200000, 10], children: [1], extras: { katman: 'MÜŞTERİ-ACME-PANO' } },
    { name: 'Metin: Ahmet Yılmaz', mesh: 0, translation: [5, 0, 0], scale: [2, 2, 2] },
  ],
  meshes: [{ name: 'AYDINLATMA', primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
  materials: [{ name: 'RAL ACME', extras: { by: 'Ahmet' } }],
  accessors: [{ name: 'pos', bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-1, 0, 0], max: [1, 3, 2] }],
  bufferViews: [{ buffer: 0, byteLength: 36 }],
  buffers: [{ byteLength: 36, uri: 'data:application/octet-stream;base64,AAAA' }],
};

test('glTF azaltma: adlar / extras / telif yok, sahne orijine taşınır', () => {
  const b0 = gltfBounds(GLTF);
  assert.deepEqual(b0.min, [500000 + 5 - 2, 4200000, 10]);
  assert.deepEqual(b0.max, [500000 + 5 + 2, 4200000 + 6, 14]);
  const before = JSON.stringify(GLTF);
  const { gltf, report } = redactGltf(GLTF, { stripLayerNames: true, stripText: true, stripMeta: true, toOrigin: true });
  assert.equal(JSON.stringify(GLTF), before);
  const s = JSON.stringify(gltf);
  for (const bad of ['ACME', 'Ahmet', 'AYDINLATMA', 'MÜŞTERİ', 'RAL', 'extras', 'copyright']) assert.ok(!s.includes(bad), `kalmamalı: ${bad}`);
  assert.equal(gltf.asset.version, '2.0');
  const b = gltfBounds(gltf);
  assert.deepEqual(b.min.map((v) => Math.abs(v) < 1e-9 ? 0 : v), [0, 0, 0]);
  assert.deepEqual(b.max.map((v) => Math.round(v * 1e9) / 1e9), [4, 6, 4]);
  assert.deepEqual(report.shift, [-(500003), -4200000, -10]);
  assert.equal(gltf.scenes[0].nodes.length, 1);
});

// ---------------------------------------------------------------- denetim kaydı
test('denetim kaydı: içerik yok, saklama süresi (varsayılan 90 gün), budama, tek çağrıyla silme', () => {
  let now = 1000 * DAY;
  const st = memStore();
  const log = createAuditLog({ storage: st, now: () => now });
  assert.equal(log.retentionDays(), DEFAULT_RETENTION_DAYS);
  assert.equal(DEFAULT_RETENTION_DAYS, 90);
  const e = log.append({ target: 'llm', origin: 'https://api.ornek.com/v1/gizli?q=ACME', method: 'post', size: 12.4, sha256: 'a'.repeat(64), result: 'sent', status: 200, body: 'ACME', url: 'https://api.ornek.com/v1/gizli' });
  assert.deepEqual(e, { at: now, target: 'llm', origin: 'https://api.ornek.com', method: 'POST', size: 12, sha256: 'a'.repeat(64), result: 'sent', status: 200 });
  assert.ok(!JSON.stringify(st.get()).includes('ACME'));
  now += 10 * DAY; log.append({ target: 'b', origin: 'https://b.com', result: 'denied' });
  now += 85 * DAY; // ilk satır 95 gün, ikinci 85 gün yaşında
  assert.deepEqual(log.list().map((x) => x.target), ['b']);
  assert.equal(st.get().entries.length, 1, 'okumada da budanır');
  log.setRetentionDays(30);
  assert.equal(log.list().length, 0, 'kısaltınca eski satırlar hemen silinir');
  assert.equal(log.setRetentionDays(0), 1);
  assert.equal(log.setRetentionDays(99999), 3650);
  assert.equal(normRetention('x'), 90);
  log.setRetentionDays(90);
  log.append({ target: 'c', origin: 'https://c.com', result: 'sent', sha256: 'zz' });
  assert.equal(log.list()[0].sha256, '', 'geçersiz özet saklanmaz');
  log.clear();
  assert.deepEqual(log.list(), []);
  assert.equal(log.retentionDays(), 90, 'silme ayarı korur');
  assert.equal(normEntry({ result: 'garip' }).result, 'error');
  log.append({ target: 't,1', origin: 'https://c.com', result: 'sent', at: now });
  assert.match(log.toCsv(), /^at,target,origin,method,size,sha256,result,status\n.*"t,1",https:\/\/c\.com/);
});

test('kapı + denetim kaydı: her gönderim kayda düşer (zaman, hedef, SHA-256, boyut)', async () => {
  const net = fakeNet();
  let now = 5;
  const audit = createAuditLog({ now: () => now });
  const gate = createEgressGate({ transport: net.transport, audit, env: 'desktop', now: () => now, ui: { askConsent: async () => true, preview: async () => true } });
  gate.register({ id: 'x', origins: ['https://x.com'] });
  const bytes = new Uint8Array([1, 2, 3, 255]);
  await gate.send({ target: 'x', url: 'https://x.com/a', method: 'PUT', body: bytes });
  const [row] = audit.list();
  assert.equal(row.at, 5); assert.equal(row.target, 'x'); assert.equal(row.size, 4); assert.equal(row.sha256, await sha256Hex(bytes)); assert.equal(row.method, 'PUT');
  assert.equal(net.calls[0].body.length, 4);
  assert.match(previewText(bytes), /^01 02 03 ff/);
  // ağ hatası da kayda düşer
  const g2 = createEgressGate({ transport: async () => { throw new Error('kopuk'); }, audit, env: 'desktop', ui: { askConsent: async () => true, preview: async () => true } });
  g2.register({ id: 'y', origins: ['https://y.com'] });
  await assert.rejects(g2.send({ target: 'y', url: 'https://y.com/' }), (e) => e.code === 'NET');
  assert.equal(audit.list().at(-1).result, 'error');
});

// ---------------------------------------------------------------- ana süreç: izin listesi, webRequest kararı, istek
test('ana süreç: webRequest kararı yalnız izin listesindeki kökene izin verir; yerel şemalar serbest', () => {
  eg._reset();
  assert.equal(eg.allowRequest('https://api.anthropic.com/v1'), false, 'varsayılan kapalı');
  assert.equal(eg.allowRequest('app://local/index.html'), true);
  assert.equal(eg.allowRequest('devtools://devtools/x'), true);
  assert.equal(eg.allowRequest('file:///C:/x.wasm'), true);
  assert.equal(eg.allowRequest('data:text/plain,1'), true);
  assert.equal(eg.allowRequest('ws://192.168.1.2:8787/'), false);
  assert.deepEqual(eg.setAllow(['https://api.anthropic.com', 'http://evil.com', { pattern: 'ws://192.168.1.2:8787', lan: true }, 'ws://192.168.1.3:1']), ['https://api.anthropic.com', 'ws://192.168.1.2:8787']);
  assert.equal(eg.allowRequest('https://api.anthropic.com/v1'), true);
  assert.equal(eg.allowRequest('https://x.anthropic.com/v1'), false);
  assert.equal(eg.allowRequest('ws://192.168.1.2:8787/'), true);
  assert.equal(eg.allowRequest('ws://192.168.1.3:1/'), false);
  // süzgeç: sahte session
  let listener = null;
  const events = [];
  eg.register({ handle() {}, emit: (ev, d) => events.push([ev, d]) }, {});
  eg.installFilter({ webRequest: { onBeforeRequest: (fn) => { listener = fn; } } }, () => 1000);
  const res = [];
  listener({ url: 'https://evil.example/collect' }, (r) => res.push(r));
  listener({ url: 'https://evil.example/collect2' }, (r) => res.push(r));
  listener({ url: 'https://api.anthropic.com/v1' }, (r) => res.push(r));
  assert.deepEqual(res, [{ cancel: true }, { cancel: true }, { cancel: false }]);
  assert.deepEqual(events, [['blocked', { origin: 'https://evil.example', at: 1000 }]], 'aynı köken için tek olay');
  eg._reset();
});

test('ana süreç fetch: izin listesi dışı ve izin dışı yönlendirme reddedilir', async () => {
  eg._reset();
  eg.setAllow(['https://a.com']);
  const calls = [];
  const mk = (status, headers = {}, body = 'ok') => ({ status, headers: { get: (k) => headers[k] ?? null }, arrayBuffer: async () => new TextEncoder().encode(body).buffer });
  const routes = { 'https://a.com/1': mk(200, { 'content-type': 'text/plain' }), 'https://a.com/r': mk(302, { location: '/1' }), 'https://a.com/x': mk(302, { location: 'https://evil.com/' }) };
  const net = { fetch: async (u, o) => { calls.push([u, o.redirect, o.credentials]); return routes[u]; } };
  await assert.rejects(eg.doFetch(net, { url: 'https://b.com/' }), (e) => e.code === 'NOT_ALLOWED');
  assert.equal(calls.length, 0);
  const r = await eg.doFetch(net, { url: 'https://a.com/r' });
  assert.equal(r.status, 200); assert.equal(r.url, 'https://a.com/1'); assert.equal(new TextDecoder().decode(r.body), 'ok'); assert.equal(r.headers['content-type'], 'text/plain');
  assert.deepEqual(calls[0], ['https://a.com/r', 'manual', 'omit']);
  await assert.rejects(eg.doFetch(net, { url: 'https://a.com/x' }), (e) => e.code === 'NOT_ALLOWED');
  await assert.rejects(eg.doFetch(net, { url: 'https://a.com/r', redirect: 'error' }), (e) => e.code === 'REDIRECT');
  eg._reset();
});

test('ana süreç net.request: her yönlendirme ayrı denetlenir, çerez yok, gövde iletilir', async () => {
  const { EventEmitter } = await import('node:events');
  eg._reset();
  eg.setAllow(['https://a.com']);
  const made = [];
  // sahte Electron net.request: rota tablosuna göre 'redirect' / 'response' olayları
  const routes = { 'https://a.com/r': [302, 'https://a.com/ok'], 'https://a.com/x': [307, 'https://evil.com/'], 'https://a.com/ok': [200, 'tamam'] };
  const net = {
    request(opts) {
      const r = new EventEmitter();
      const rec = { opts, headers: {}, body: [], aborted: false, url: opts.url };
      made.push(rec);
      r.setHeader = (k, v) => { rec.headers[k] = v; };
      r.write = (b) => rec.body.push(Buffer.from(b));
      r.abort = () => { rec.aborted = true; };
      const step = () => {
        if (rec.aborted) return;
        const [st, v] = routes[rec.url];
        if (st >= 300) { r.emit('redirect', st, 'GET', v, {}); return; }
        const res = new EventEmitter();
        res.statusCode = st; res.headers = { 'content-type': ['text/plain'] };
        r.emit('response', res);
        res.emit('data', Buffer.from(v)); res.emit('end');
      };
      r.followRedirect = () => { rec.url = routes[rec.url][1]; setImmediate(step); };
      r.end = () => setImmediate(step);
      return r;
    },
  };
  const ok = await eg.doRequest(net, { url: 'https://a.com/r', method: 'POST', body: Buffer.from('gövde'), headers: { 'content-type': 'text/plain' } });
  assert.equal(ok.status, 200); assert.equal(ok.url, 'https://a.com/ok'); assert.equal(Buffer.from(ok.body).toString(), 'tamam'); assert.equal(ok.headers['content-type'], 'text/plain');
  assert.equal(made[0].opts.redirect, 'manual'); assert.equal(made[0].opts.useSessionCookies, false); assert.equal(made[0].opts.credentials, 'omit');
  assert.equal(Buffer.concat(made[0].body).toString(), 'gövde'); assert.equal(made[0].headers['content-type'], 'text/plain');
  await assert.rejects(eg.doRequest(net, { url: 'https://a.com/x', method: 'POST', body: Buffer.from('gizli') }), (e) => e.code === 'NOT_ALLOWED');
  assert.equal(made[1].aborted, true, 'izin dışı yönlendirme izlenmez');
  await assert.rejects(eg.doRequest(net, { url: 'https://a.com/r', redirect: 'error' }), (e) => e.code === 'REDIRECT');
  const man = await eg.doRequest(net, { url: 'https://a.com/r', redirect: 'manual' });
  assert.deepEqual([man.status, man.headers.location], [302, 'https://a.com/ok']);
  await assert.rejects(eg.doRequest(net, { url: 'https://b.com/' }), (e) => e.code === 'NOT_ALLOWED');
  assert.equal(made.length, 4, 'izin dışı adrese istek açılmaz');
  eg._reset();
});

test('eklenti ağ vekili kapıdan geçer (src/ext/pluginhost.js tek çağrı)', () => {
  const src = fs.readFileSync(new URL('../src/ext/pluginhost.js', import.meta.url), 'utf8');
  assert.match(src, /'net\.fetch': async \(\[req\]\) => \{[\s\S]*?await egressSend\(\{ target: \{ id: `plugin:\$\{m\.id\}`/);
  assert.ok(!/[^.\w]fetch\(req\.url/.test(src), 'doğrudan fetch kalmamalı');
});

// ---------------------------------------------------------------- inceleme düzeltmeleri
test('masaüstü: aynı tikte kayıt + gönderim (consent:none) ana süreç izin listesi güncellenmeden ağa çıkmaz', async () => {
  // sahte ana süreç: setAllow eşzamansız (IPC gecikmesi), fetch izin listesini denetler (electron/ipc/egress.cjs doRequest gibi)
  let allow = [];
  const mainCalls = [];
  const call = async (ns, method, p) => {
    mainCalls.push(method);
    await new Promise((r) => setImmediate(r));
    if (method === 'setAllow') { allow = p.patterns.map((x) => (typeof x === 'string' ? x : x.pattern)); return { patterns: allow }; }
    if (method === 'fetch') {
      if (!allow.some((o) => originMatches(o, p.url))) throw Object.assign(new Error('NOT_ALLOWED'), { code: 'NOT_ALLOWED' });
      return { ok: true, status: 200, url: p.url, headers: {}, body: new Uint8Array(0) };
    }
    throw new Error('bilinmeyen ' + method);
  };
  let gate = null;
  const sync = createAllowSync({ call: (patterns) => call('egress', 'setAllow', { patterns }), patterns: () => gate.allowPatterns(), delay: 50 });
  const audit = createAuditLog();
  gate = createEgressGate({ transport: createDesktopTransport({ call, flush: () => sync.flush() }), audit, env: 'desktop', ui: null });
  gate.onChange(() => sync.schedule());
  gate.register({ id: 'ollama', origins: ['http://127.0.0.1:11434'], consent: 'none' });
  const r = await gate.send({ target: 'ollama', url: 'http://127.0.0.1:11434/api/tags' });
  assert.equal(r.status, 200);
  assert.deepEqual(mainCalls, ['setAllow', 'fetch'], 'fetch öncesi izin listesi itilir');
  assert.equal(sync.pending(), false, 'bekleyen zamanlayıcı kalmaz');
  // satır içi tanım (egressSend({target: {...}})) da aynı tikte çalışır
  const r2 = await gate.send({ target: { id: 'yerel2', origins: ['http://localhost:8080'], consent: 'none' }, url: 'http://localhost:8080/x' });
  assert.equal(r2.status, 200);
  assert.deepEqual(audit.list().map((e) => e.result), ['sent', 'sent']);
  // flush bekleyen yokken süren itmeyi bekler, yeni itme yapmaz
  await sync.flush();
  assert.equal(mainCalls.filter((m) => m === 'setAllow').length, 2);
});

test('rıza köken kümesine bağlı: hedefin kökenleri genişleyince yeniden sorulur, izin listesine eklenmez', async () => {
  const net = fakeNet();
  let asks = 0, answer = true;
  const gate = createEgressGate({ transport: net.transport, env: 'desktop', ui: { askConsent: async () => { asks++; return answer; }, preview: async () => true } });
  const v1 = { id: 'plugin:x', origins: ['https://a.example'] };
  await gate.send({ target: v1, url: 'https://a.example/1' });
  assert.equal(asks, 1);
  assert.deepEqual(gate.consent.list()[0].origins, ['https://a.example']);
  assert.deepEqual(gate.allowPatterns(), ['https://a.example']);
  // eklenti güncellemesi manifest.network'e b.example ekler
  const v2 = { id: 'plugin:x', origins: ['https://a.example', 'https://b.example'] };
  answer = false;
  await assert.rejects(gate.send({ target: v2, url: 'https://b.example/1' }), (e) => e.code === 'NO_CONSENT');
  assert.equal(asks, 2, 'yeni köken için rıza yeniden sorulur');
  assert.equal(net.calls.length, 1);
  assert.deepEqual(gate.allowPatterns(), [], 'eski rıza genişleyen kümeyi izin listesine sokmaz');
  assert.equal(gate.hasConsent('plugin:x'), false);
  answer = true;
  await gate.send({ target: v2, url: 'https://b.example/1' });
  assert.equal(asks, 3);
  assert.deepEqual(gate.allowPatterns(), ['https://a.example', 'https://b.example']);
  // köken kümesi daralırsa (alt küme) rıza geçerli kalır
  await gate.send({ target: v1, url: 'https://a.example/2' });
  assert.equal(asks, 3);
  assert.equal(recCovers({ origins: ['https://a.example'] }, ['https://a.example']), true);
  assert.equal(recCovers({ at: 1 }, ['https://a.example']), false, 'kökensiz eski kayıt kapsamaz');
});

test('azaltma: toNative biçimli belge (ucs, view, docExt, panels, constraints) — özgün koordinat ve metin kalmaz', () => {
  const doc = {
    format: 'voltcad', version: 3, uid: 'u-1', units: 4, ltscale: 1,
    header: { INSUNITS: 4, $PROJECTNAME: 'ACME Fabrikası', $UCSORG: { x: 512345, y: 4212345, z: 0 }, $SOMEPT: [512345.5, 4212345.5] },
    layers: [{ name: '0' }, { name: 'PANO', description: 'ACME müşteri katmanı' }],
    entities: [
      { uid: 'e1', type: 'LINE', layer: 'PANO', startPoint: { x: 512000, y: 4212000 }, endPoint: { x: 512100, y: 4212050 } },
      { uid: 'e2', type: 'TEXT', layer: 'PANO', text: 'Devre ACME-K1', startPoint: { x: 512010, y: 4212010 } },
    ],
    blocks: [],
    constraints: [{ type: 'fix', point: { x: 512000.25, y: 4212000.25 } }],
    idMap: [1, 2], groups: [{ name: 'ACME-GRUP' }],
    layouts: [{ name: 'Pafta ACME', entities: [] }],
    ucs: { origin: { x: 512111, y: 4212111 }, xAxis: { x: 1, y: 0 } },
    view: { cx: 512222.5, cy: 4212222.5, s: 0.1 },
    panels: [{ name: 'ACME Ana Pano', location: { x: 512333, y: 4212333 } }],
    panel: { name: 'ACME Tali Pano' },
    docExt: { circuits: { 'K1': { label: 'ACME aydınlatma', at: [512444, 4212444] } } },
    saved: { by: 'Ahmet' }, app: { recent: 'C:/Musteri/ACME' },
  };
  const coords = ['512000', '512010', '512100', '512111', '512222', '512333', '512444', '512345', '4212'];
  const words = ['ACME', 'Ahmet', 'Musteri', 'Devre'];
  for (const opts of [{ toOrigin: true, stripText: true }, { toOrigin: true }, { stripText: true }]) {
    const { data } = redactDrawing(doc, opts);
    const s = JSON.stringify(data);
    for (const k of ['ucs', 'view', 'panels', 'panel', 'docExt', 'constraints', 'saved', 'app', 'layouts', 'groups', 'idMap', 'uid']) assert.ok(!(k in data), `${JSON.stringify(opts)}: ${k} kalmamalı`);
    if (opts.toOrigin) for (const c of coords) assert.ok(!s.includes(c), `${JSON.stringify(opts)}: koordinat kalmamalı ${c}`);
    if (opts.stripText) for (const w of ['Devre', 'Fabrikası']) assert.ok(!s.includes(w), `${JSON.stringify(opts)}: metin kalmamalı ${w}`);
    if (opts.stripText) assert.ok(!s.includes('müşteri katmanı'), 'katman açıklaması kalmamalı');
  }
  const { data: both } = redactDrawing(doc, { toOrigin: true, stripText: true, stripLayerNames: true });
  const s = JSON.stringify(both);
  for (const x of [...coords, ...words]) assert.ok(!s.includes(x), `kalmamalı: ${x}`);
  assert.deepEqual(both.header, { INSUNITS: 4 });
  assert.deepEqual(both.entities[0].startPoint, { x: 0, y: 0 });
});

test('?file= kararı (K-P2): aynı köken olağan yol; başka köken (mağaza kökenleri dahil) kullanıcıya sorulur', () => {
  const self = 'https://voltcad.github.io';
  assert.deepEqual(fileParamDecision('', self), { action: 'none' });
  assert.deepEqual(fileParamDecision('?x=1', self), { action: 'none' });
  assert.deepEqual(fileParamDecision('?file=http://a.com/a.dxf', self), { action: 'none' }, 'https dışı main.js de açmaz');
  assert.deepEqual(fileParamDecision('?file=https://voltcad.github.io/ornek/a.dxf', self), { action: 'none' }, 'aynı köken');
  for (const u of ['https://raw.githubusercontent.com/u/r/main/a.dxf', 'https://baskasi.github.io/a.dxf', 'https://api.openai.com/a.dxf', 'https://evil.example/a.dxf']) {
    const d = fileParamDecision('?file=' + encodeURIComponent(u), self);
    assert.equal(d.action, 'ask', u);
    assert.equal(d.url, u);
    assert.equal(d.origin, new URL(u).origin);
  }
  assert.equal(fileParamDecision('?file=https://user:pw@a.com/a.dxf', self).action, 'none', 'kullanıcı bilgili adres geçersiz');
  // privacy.js parametreyi main.js okumadan kaldırır (ext modülleri main.js gövdesinden önce değerlendirilir)
  const src = fs.readFileSync(new URL('../src/ext/privacy.js', import.meta.url), 'utf8');
  assert.match(src, /fileParamDecision\(location\.search, location\.origin\)[\s\S]*?sp\.delete\('file'\)[\s\S]*?history\.replaceState/);
  const main = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(main.indexOf("import.meta.glob('./ext/*.js', { eager: true })") < main.indexOf("get('file')"), 'ext modülleri ?file= okumasından önce yüklenir');
});

test('ana süreç yanıt gövdesi sıkı kopya (paylaşılan Buffer havuzu işleyiciye sızmaz)', async () => {
  const { EventEmitter } = await import('node:events');
  eg._reset();
  eg.setAllow(['https://a.com']);
  const net = {
    request() {
      const r = new EventEmitter();
      r.setHeader = () => {}; r.write = () => {}; r.abort = () => {};
      r.end = () => setImmediate(() => {
        const res = new EventEmitter();
        res.statusCode = 200; res.headers = {};
        r.emit('response', res);
        res.emit('data', Buffer.from('kısa')); res.emit('data', Buffer.from(' yanıt')); res.emit('end');
      });
      return r;
    },
  };
  const out = await eg.doRequest(net, { url: 'https://a.com/k' });
  assert.equal(Buffer.from(out.body).toString(), 'kısa yanıt');
  assert.equal(out.body.byteOffset, 0);
  assert.equal(out.body.buffer.byteLength, out.body.byteLength, 'arka ArrayBuffer yalnız gövde kadar');
  eg._reset();
});

test('requestConsent: gönderimden önce rıza; ağ çağrılmaz, ret kaydedilir, önizleme yine gösterilir', async () => {
  let answer = false, asks = 0, previews = 0, sent = 0; const log = [];
  const gate = createEgressGate({ env: 'desktop', audit: { append: (e) => log.push(e) }, transport: async () => { sent++; return { ok: true, status: 200 }; }, ui: { askConsent: async () => { asks++; return answer; }, preview: async () => { previews++; return true; } } });
  gate.register({ id: 'h', label: 'H', origins: ['https://h.test'] });
  assert.equal(await gate.requestConsent('h'), false);
  assert.equal(log[0].result, 'denied');
  assert.equal(gate.hasConsent('h'), false);
  answer = true;
  assert.equal(await gate.requestConsent('h'), true);
  assert.equal(await gate.requestConsent('h'), true);
  assert.equal(asks, 2, 'verilmiş rıza yeniden sorulmaz');
  assert.equal(sent, 0);
  await gate.send({ target: 'h', url: 'https://h.test/x' });
  assert.deepEqual([asks, previews, sent], [2, 1, 1]);
});
