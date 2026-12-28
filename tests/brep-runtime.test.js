// occt-runtime (Dalga 4A): OCCT WASM çalışma zamanı — onaylı indirme, bütünlük, önbellek, işçi + satır içi yedek, paketleme.
// Gerçek WASM sınamaları, ikili bulunursa çalışır: VOLTCAD_OCCT_WASM=<occt-wasm.wasm yolu> ya da node_modules/occt-wasm (devDependency).
// Belge: docs/features/brep-runtime.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  OCCT_VERSION, OCCT_WASM, OCCT_SOURCES, OCCT_ORIGINS, OCCT_GLUE_FILES, OCCT_LICENSE_FILES, OCCT_GLUE_DIR, OCCT_CACHE_KEY, OCCT_CACHE_NAME,
  OCCT_LICENSE, downloadSummary, glueBaseFor,
} from '../src/brep/manifest.js';
import { detectWasmFeatures, validateBinary, FEATURE_PROBES } from '../src/brep/caps.js';
import { sha256Hex, sriMatches, gunzip, untarFind, downloadBytes, fetchPinnedWasm, wasmFromFile } from '../src/brep/fetcher.js';
import { memoryStore, cacheStore, pruneStore, pickStore } from '../src/brep/store.js';
import { createDispatcher, transferablesOf, toWire, BLOCKED_METHODS } from '../src/brep/host.js';
import { BrepRuntimeError, BREP_ERR, describeError, fromWire, messageKey } from '../src/brep/errors.js';
import { createBrepRuntime } from '../src/brep/runtime.js';
import { createLocalGate, connectEgressGate, mapGateError, OCCT_EGRESS_TARGET } from '../src/brep/egress-link.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const GLUE_DIR = path.join(ROOT, 'public', OCCT_GLUE_DIR);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const sri512 = (b) => 'sha512-' + crypto.createHash('sha512').update(b).digest('base64');

// ------------------------------------------------------------------ yardımcılar

/** Basit ustar arşivi (isteğe bağlı pax 'path' kaydıyla) */
function makeTar(entries) {
  const blocks = [];
  const header = (name, size, type = '0') => {
    const h = Buffer.alloc(512);
    h.write(name.slice(0, 100), 0, 'utf8');
    h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
    h.write(size.toString(8).padStart(11, '0') + '\0', 124);
    h.write('00000000000\0', 136);
    h.write('        ', 148);
    h.write(type, 156);
    h.write('ustar\0', 257); h.write('00', 263);
    let sum = 0; for (const x of h) sum += x;
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    return h;
  };
  const pad = (b) => Buffer.concat([b, Buffer.alloc((512 - (b.length % 512)) % 512)]);
  for (const e of entries) {
    const data = Buffer.from(e.data);
    if (e.pax) {
      const rec = (k, v) => { const body = ` ${k}=${v}\n`; let n = body.length + 1; n = String(n + String(n).length - 1).length + body.length; return `${n}${body}`; };
      const pax = Buffer.from(rec('path', e.name));
      blocks.push(header('PaxHeader/x', pax.length, 'x'), pad(pax));
      blocks.push(header('short-name', data.length), pad(data));
    } else {
      blocks.push(header(e.name, data.length), pad(data));
    }
  }
  blocks.push(Buffer.alloc(1024));
  return new Uint8Array(Buffer.concat(blocks));
}
async function gzip(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
/** Sahte "wasm" (yalnız sihirli başlık + içerik) ve ona göre manifest kopyası */
function fakeWasm(tag = 'x') {
  const b = new Uint8Array(Buffer.concat([Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]), Buffer.from('occt-fake-' + tag)]));
  return { bytes: b, wasm: { file: 'occt-wasm.wasm', size: b.length, sha256: sha(b) } };
}
/** Sahte fetch: url → bayt; çağrıları kaydeder */
function fakeFetch(map) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url, init });
    const v = map[url];
    if (v === undefined) throw new TypeError('ağ yok');
    if (typeof v === 'number') return new Response('x', { status: v });
    return new Response(v, { status: 200, headers: { 'content-length': String(v.length) } });
  };
  f.calls = calls;
  return f;
}
const okCaps = () => ({ ok: true, missing: [] });
/** Sahte çekirdek (makeBox → tutamaç, getVolume → dx*dy*dz, checkpoint/releaseSince) */
function fakeKernel() {
  const shapes = new Map();
  let next = 1;
  return {
    get shapeCount() { return shapes.size; },
    makeBox(a, b, c) { const id = next++; shapes.set(id, a * b * c); return id; },
    getVolume(id) { if (!shapes.has(id)) { const e = new Error('getVolume: shape not found'); e.name = 'OcctError'; e.code = 'INVALID_SHAPE_ID'; e.operation = 'getVolume'; throw e; } return shapes.get(id); },
    release(id) { shapes.delete(id); },
    checkpoint() { return next; },
    releaseSince(m) { for (const k of [...shapes.keys()]) if (k >= m) shapes.delete(k); },
    getRawModule() { return { HEAPU8: { buffer: new ArrayBuffer(8) } }; },
    [Symbol.dispose]() { shapes.clear(); },
  };
}
const fakeKernelFactory = () => { const f = async () => fakeKernel(); f.count = 0; const g = async (a) => { g.count++; g.last = a; return f(a); }; g.count = 0; return g; };

/** Sahte işçi: init → sahte çekirdek; crashOn: bu işlemde 'error' olayı */
function fakeWorkerImpl({ crashOn = null, initFail = false, hangOn = null } = {}) {
  const made = [];
  const Impl = () => {
    let disp = null;
    const w = {
      terminated: false,
      postMessage(msg) {
        if (w.terminated) return;
        setTimeout(async () => {
          if (w.terminated) return;
          const { id, op, payload } = msg;
          if (op === crashOn) { w.onerror?.({ preventDefault() {} }); return; }
          if (op === hangOn) return;
          try {
            let result;
            if (op === 'init') {
              if (initFail) throw new Error('module worker yok');
              assert.ok(payload.wasm instanceof ArrayBuffer);
              disp = createDispatcher(fakeKernel(), { version: payload.version });
              result = { shapeCount: 0 };
            } else result = await disp.run(op, payload);
            w.onmessage?.({ data: { id, ok: true, result } });
          } catch (err) { w.onmessage?.({ data: { id, ok: false, error: toWire(err) } }); }
        }, 1);
      },
      terminate() { w.terminated = true; },
    };
    made.push(w);
    return w;
  };
  Impl.made = made;
  return Impl;
}

async function seededStore(bytes, wasm) {
  const store = memoryStore();
  await store.put(OCCT_CACHE_KEY, bytes, { version: OCCT_VERSION, sha256: wasm.sha256, modified: false, source: 'test' });
  return store;
}

// ------------------------------------------------------------------ manifest ve paketleme

test('manifest: sabit sürüm, https kaynaklar, köken listesi, onay özeti', () => {
  assert.equal(OCCT_VERSION, '5.27.0');
  assert.match(OCCT_WASM.sha256, /^[0-9a-f]{64}$/);
  assert.equal(OCCT_SOURCES[0].kind, 'tgz');
  assert.match(OCCT_SOURCES[0].integrity, /^sha512-/);
  for (const s of OCCT_SOURCES) { assert.ok(s.url.startsWith('https://'), s.url); assert.ok(s.url.includes(OCCT_VERSION), 'sürüm sabit: ' + s.url); }
  assert.deepEqual(OCCT_ORIGINS, ['https://registry.npmjs.org', 'https://cdn.jsdelivr.net', 'https://unpkg.com']);
  const sum = downloadSummary();
  assert.equal(sum.downloadBytes, 7075214);
  assert.equal(sum.maxDownloadBytes, OCCT_WASM.size, 'onay diyaloğu yedek kaynakların en kötü durum boyutunu da gösterir');
  assert.equal(sum.installedBytes, OCCT_WASM.size);
  assert.equal(OCCT_WASM.eh, 'legacy');
  assert.deepEqual(sum.hosts, ['registry.npmjs.org', 'cdn.jsdelivr.net', 'unpkg.com']);
  assert.equal(glueBaseFor('app://-/index.html'), `app://-/wasm/occt/${OCCT_VERSION}/`);
  assert.equal(glueBaseFor('https://x.github.io/VoltCad/'), `https://x.github.io/VoltCad/wasm/occt/${OCCT_VERSION}/`);
});

test('paket: yapıştırıcı dosyaları manifest özetleriyle aynı, WASM public/ ve git dışında, LGPL kaynak dosyaları var', () => {
  for (const [f, want] of Object.entries(OCCT_GLUE_FILES)) assert.equal(sha(fs.readFileSync(path.join(GLUE_DIR, f))), want, f);
  for (const f of OCCT_LICENSE_FILES) assert.ok(fs.existsSync(path.join(GLUE_DIR, f === 'SOURCE.txt' ? 'occt-wasm.SOURCE.txt' : f)), f);
  assert.ok(!fs.existsSync(path.join(GLUE_DIR, 'occt-wasm.wasm')), 'WASM public/ altında olmamalı (K-B2)');
  const src = fs.readFileSync(path.join(GLUE_DIR, 'occt-wasm.SOURCE.txt'), 'utf8');
  assert.match(src, /Release tag: v5\.27\.0/);
  assert.match(src, /OCCT commit: [0-9a-f]{40}/);
  assert.match(fs.readFileSync(path.join(GLUE_DIR, 'OCCT_LGPL_EXCEPTION.txt'), 'utf8'), /Open CASCADE exception/);
  assert.match(fs.readFileSync(path.join(GLUE_DIR, 'LICENSE_LGPL_21.txt'), 'utf8'), /GNU LESSER GENERAL PUBLIC LICENSE/);
  assert.match(fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8'), /public\/wasm\/occt\/\*\*\/\*\.wasm/);
});

test('package.json: occt-wasm tam sürümlü devDependency, asarUnpack dist/wasm/occt/**', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.devDependencies['occt-wasm'], OCCT_VERSION);
  assert.ok(!pkg.dependencies['occt-wasm'], 'çalışma zamanı bağımlılığı değil (WASM indirilir)');
  assert.ok(pkg.build.asarUnpack.includes('dist/wasm/occt/**'));
  assert.ok(pkg.build.files.includes('!node_modules/**/*'));
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  const ent = lock.packages['node_modules/occt-wasm'];
  assert.equal(ent.version, OCCT_VERSION);
  assert.equal(ent.license, OCCT_LICENSE);
  assert.equal(ent.integrity, OCCT_SOURCES[0].integrity, 'npm kilidi ile indirme bütünlüğü aynı tarball');
});

test('service worker: ön-önbellek listesinde wasm/occt yok; kalıcı OCCT önbelleği silinmez', async () => {
  const { swAssetList, swSource, SW_PRECACHE_EXCLUDE } = await import(pathToFileURL(path.join(ROOT, 'vite.config.js')).href);
  const list = swAssetList(['assets/main-abc.js', `wasm/occt/${OCCT_VERSION}/index.js`, `wasm/occt/${OCCT_VERSION}/occt-wasm.wasm`, 'assets/x.js.map']);
  assert.ok(list.includes('assets/main-abc.js'));
  assert.ok(!list.some((f) => SW_PRECACHE_EXCLUDE.test(f)));
  assert.ok(!list.some((f) => f.endsWith('.map')));
  const src = swSource(list, 'v1');
  assert.ok(!src.includes('wasm/occt/' + OCCT_VERSION));
  const assets = JSON.parse(/const ASSETS = (\[.*?\]);/.exec(src)[1]);
  assert.ok(!assets.some((a) => a.includes('wasm/occt')));
  assert.ok(src.includes(JSON.stringify(OCCT_CACHE_NAME)));
  assert.match(src, /k !== CACHE && k !== OCCT_CACHE/);
});

// ------------------------------------------------------------------ yetenek denetimi

test('caps: Node ≥ 22 SIMD + kuyruk çağrısı + istisnaları destekler; eksikler listelenir', () => {
  const c = detectWasmFeatures();
  assert.deepEqual(c.missing, []);
  assert.equal(c.ok, true);
  for (const bytes of Object.values(FEATURE_PROBES)) assert.equal(WebAssembly.validate(new Uint8Array(bytes)), true);
  const none = detectWasmFeatures({ validate: () => false });
  assert.equal(none.ok, false);
  assert.deepEqual(none.missing, ['simd', 'tail-call', 'exceptions']);
  assert.deepEqual(detectWasmFeatures(null).missing, ['webassembly']);
  const noTail = detectWasmFeatures({ validate: (b) => b.length !== FEATURE_PROBES.tailCall.length || b[b.length - 3] !== 18 });
  assert.deepEqual(noTail.missing, ['tail-call']);
  assert.equal(validateBinary(new Uint8Array([1, 2, 3])), false);
});

test('caps: sabit ikili ESKİ (legacy) WASM istisnaları ister; yalnız exnref destekleyen motor onaydan önce elenir', () => {
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  const onlyExnref = { validate: (b) => !same([...b], FEATURE_PROBES.ehLegacy) };
  const c = detectWasmFeatures(onlyExnref);
  assert.equal(c.ehLegacy, false);
  assert.equal(c.ehExnref, true);
  assert.equal(c.ok, false);
  assert.deepEqual(c.missing, ['exceptions']);
  const onlyLegacy = detectWasmFeatures({ validate: (b) => !same([...b], FEATURE_PROBES.ehExnref) });
  assert.equal(onlyLegacy.ok, true, 'exnref yalnız bilgi');
  assert.equal(detectWasmFeatures(onlyExnref, { eh: 'exnref' }).ok, true);
  assert.equal(detectWasmFeatures(onlyExnref, { eh: 'any' }).ok, true);
});

// ------------------------------------------------------------------ indirme ve bütünlük

test('fetcher: sha256, SRI, gzip + tar (ustar ve pax) çıkarma, yerel dosya', async () => {
  assert.equal(await sha256Hex(new TextEncoder().encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const data = new TextEncoder().encode('veri');
  assert.equal(await sriMatches(data, sri512(data)), true);
  assert.equal(await sriMatches(data, sri512(new TextEncoder().encode('başka'))), false);
  assert.equal(await sriMatches(data, 'md5-xx'), false);
  const { bytes } = fakeWasm('a');
  const tar = makeTar([{ name: 'package/README.md', data: 'x'.repeat(700) }, { name: 'package/dist/occt-wasm.wasm', data: bytes }]);
  assert.deepEqual(untarFind(tar, 'package/dist/occt-wasm.wasm'), bytes);
  assert.equal(untarFind(tar, 'package/yok'), null);
  const paxTar = makeTar([{ name: 'package/dist/occt-wasm.wasm', data: bytes, pax: true }]);
  assert.deepEqual(untarFind(paxTar, 'package/dist/occt-wasm.wasm'), bytes);
  assert.equal(untarFind(tar.slice(0, 700), 'package/dist/occt-wasm.wasm'), null, 'kesik arşiv');
  const tgz = await gzip(tar);
  assert.deepEqual(await gunzip(tgz), tar);
  assert.deepEqual(await wasmFromFile(tgz, 'occt-wasm-5.27.0.tgz'), bytes);
  assert.deepEqual(await wasmFromFile(bytes, 'occt-wasm.wasm'), bytes);
  await assert.rejects(() => wasmFromFile(new TextEncoder().encode('değil'), 'x.txt'), (e) => e.code === BREP_ERR.BAD_FILE);
});

test('downloadBytes: ilerleme bildirir, çerez/adres göndermez, beklenenden çok büyük yanıtı keser', async () => {
  const body = new Uint8Array(3000).fill(7);
  const f = fakeFetch({ 'https://a.test/x': body });
  const seen = [];
  const got = await downloadBytes('https://a.test/x', { fetchImpl: f, expectedSize: 3000, onProgress: (d, t) => seen.push([d, t]) });
  assert.equal(got.length, 3000);
  assert.equal(seen.at(-1)[0], 3000);
  assert.equal(f.calls[0].init.credentials, 'omit');
  assert.equal(f.calls[0].init.referrerPolicy, 'no-referrer');
  assert.equal(f.calls[0].init.method, 'GET');
  const big = new Uint8Array(3 * 1024 * 1024);
  await assert.rejects(() => downloadBytes('https://a.test/big', { fetchImpl: fakeFetch({ 'https://a.test/big': big }), expectedSize: 10 }), (e) => e.code === BREP_ERR.INTEGRITY);
  await assert.rejects(() => downloadBytes('https://a.test/404', { fetchImpl: fakeFetch({ 'https://a.test/404': 404 }) }), (e) => e.code === BREP_ERR.DOWNLOAD_FAILED);
  await assert.rejects(() => downloadBytes('https://a.test/yok', { fetchImpl: fakeFetch({}) }), (e) => e.code === BREP_ERR.OFFLINE);
});

test('fetchPinnedWasm: npm tarball (sha512 + SHA-256), bozuk kaynakta sıradakine geçer, kapı engeli', async () => {
  const { bytes, wasm } = fakeWasm('pin');
  const tgz = await gzip(makeTar([{ name: 'package/dist/occt-wasm.wasm', data: bytes }]));
  const sources = [
    { id: 'npm', kind: 'tgz', url: 'https://reg.test/p.tgz', size: tgz.length, integrity: sri512(tgz), member: 'package/dist/occt-wasm.wasm' },
    { id: 'cdn', kind: 'raw', url: 'https://cdn.test/occt-wasm.wasm', size: bytes.length },
  ];
  let r = await fetchPinnedWasm({ sources, wasm, fetchImpl: fakeFetch({ [sources[0].url]: tgz }) });
  assert.equal(r.source, 'npm');
  assert.deepEqual(r.bytes, bytes);
  // npm yok → ham CDN
  r = await fetchPinnedWasm({ sources, wasm, fetchImpl: fakeFetch({ [sources[1].url]: bytes }) });
  assert.equal(r.source, 'cdn');
  // tarball kurcalanmış (sha512 tutmaz) → CDN
  const evil = await gzip(makeTar([{ name: 'package/dist/occt-wasm.wasm', data: fakeWasm('kötü').bytes }]));
  r = await fetchPinnedWasm({ sources, wasm, fetchImpl: fakeFetch({ [sources[0].url]: evil, [sources[1].url]: bytes }) });
  assert.equal(r.source, 'cdn');
  // hepsi yanlış içerik → INTEGRITY
  await assert.rejects(() => fetchPinnedWasm({ sources, wasm, fetchImpl: fakeFetch({ [sources[0].url]: evil, [sources[1].url]: fakeWasm('kötü').bytes }) }), (e) => e.code === BREP_ERR.INTEGRITY);
  // ağ yok → OFFLINE
  await assert.rejects(() => fetchPinnedWasm({ sources, wasm, fetchImpl: fakeFetch({}) }), (e) => e.code === BREP_ERR.OFFLINE);
  // çıkış kapısı kapalı → fetch hiç çağrılmaz
  const f = fakeFetch({ [sources[0].url]: tgz });
  await assert.rejects(() => fetchPinnedWasm({ sources, wasm, fetchImpl: f, allowSource: () => false }), (e) => e.code === BREP_ERR.EGRESS_BLOCKED && e.params.host === 'reg.test');
  assert.equal(f.calls.length, 0);
});

// ------------------------------------------------------------------ çıkış kapısı

/**
 * src/ext-api.js "Dalga 4: egress-gate" sözleşmesinin birebir kopyası (registerEgressTarget → kaydı silen İŞLEV,
 * egressSend, setEgressGate/getEgressGate). gate: createEgressGate benzeri {register, send}.
 */
function fakeExtApi(gate = null) {
  const targets = new Map();
  let g = gate;
  return {
    targets,
    registerEgressTarget(spec) {
      const id = String(spec?.id ?? '');
      const off = g ? g.register(spec) : null;
      targets.set(id, spec);
      return () => { if (targets.get(id) === spec) targets.delete(id); try { off ? off() : g?.unregister?.(id); } catch { /* yok say */ } };
    },
    setEgressGate(x) { g = x || null; if (g) for (const sp of targets.values()) g.register(sp); },
    getEgressGate() { return g; },
    egressSend(req) {
      if (!g) return Promise.reject(Object.assign(new Error('egress-gate: no gate'), { code: 'NO_GATE' }));
      return g.send(req);
    },
  };
}
/** En küçük kapı: rıza / önizleme kararları ve aktarım enjekte edilir; her gönderim denetim kaydına düşer */
function fakeGate({ consent = true, preview = true, transport, blockOrigins = [] } = {}) {
  const reg = new Map();
  const audit = [];
  let granted = false;
  return {
    reg, audit,
    register(spec) { reg.set(spec.id, spec); return () => reg.delete(spec.id); },
    unregister(id) { reg.delete(id); },
    async send(req) {
      const tg = reg.get(req.target);
      const origin = new URL(req.url).origin;
      const err = (code) => Object.assign(new Error(code), { code });
      if (!tg) throw err('NO_TARGET');
      if (!tg.origins.includes(origin)) { audit.push({ origin, result: 'blocked', reason: 'origin' }); throw err('ORIGIN'); }
      if (blockOrigins.includes(origin)) { audit.push({ origin, result: 'blocked', reason: 'csp' }); throw err('CSP'); }
      if (!granted) { if (!(typeof consent === 'function' ? await consent() : consent)) { audit.push({ origin, result: 'denied' }); throw err('NO_CONSENT'); } granted = true; }
      if (!(typeof preview === 'function' ? await preview(req) : preview)) { audit.push({ origin, result: 'cancelled' }); throw err('CANCELLED'); }
      audit.push({ origin, method: req.method, result: 'sent' });
      return transport(req);
    },
  };
}
/** egress-gate transport yanıtı (src/ext/privacy.js wrapResponse ile aynı biçim: gövde akışı yok, arrayBuffer var) */
const gateResponse = (bytes, status = 200) => ({ ok: status >= 200 && status < 300, status, url: '', headers: { get: () => null }, arrayBuffer: async () => bytes.slice().buffer });

test('çıkış kapısı: yerel kapı varsayılan kapalı; egress-gate yoksa doğrudan fetch, varsa YALNIZ egressSend', async () => {
  const g = createLocalGate();
  assert.equal(g.allow('https://registry.npmjs.org'), false);
  g.grant();
  assert.equal(g.allow('https://registry.npmjs.org'), true);
  assert.equal(g.allow('https://evil.test'), false);
  g.revoke();
  assert.equal(g.allow('https://registry.npmjs.org'), false);
  assert.equal(OCCT_EGRESS_TARGET.defaultEnabled, false);
  assert.equal(OCCT_EGRESS_TARGET.carriesDrawingData, false);
  assert.equal(OCCT_EGRESS_TARGET.consent, 'required');

  // egress-gate API'si yok → yerel + verilen doğrudan fetch
  const direct = async () => 'direct';
  const loc = connectEgressGate({});
  assert.equal(loc.kind, 'local');
  assert.equal(loc.wrapFetch(direct), direct);

  // egress-gate API'si var, kapı kurulmamış → kapalı başarısız (doğrudan fetch YOK)
  const apiNoGate = fakeExtApi(null);
  const closed = connectEgressGate(apiNoGate);
  assert.equal(closed.kind, 'closed');
  closed.grant();
  assert.equal(await closed.allow('https://registry.npmjs.org'), false);
  assert.notEqual(closed.wrapFetch(direct), direct);
  await assert.rejects(() => closed.wrapFetch(direct)('https://registry.npmjs.org/x'), (e) => e.code === BREP_ERR.EGRESS_BLOCKED);
  closed.revoke();
  // kayıt egress-gate'in kabul ettiği biçimde; dönüş değeri kaydı silen işlev
  const spec = apiNoGate.targets.get('occt-runtime');
  assert.deepEqual(Object.keys(spec).sort(), ['consent', 'id', 'kind', 'label', 'origins', 'purpose', 'scope']);
  assert.equal(spec.consent, 'required');
  assert.deepEqual(spec.origins, [...OCCT_ORIGINS]);
  closed.unregister();
  assert.equal(apiNoGate.targets.has('occt-runtime'), false);

  // kapı sonradan kurulur (setEgressGate) → kayıt kapıya taşınır, indirme egressSend ile
  const api = fakeExtApi(null);
  const c = connectEgressGate(api, { tr: (k) => 'EN:' + k, summary: () => 'occt' });
  const sent = [];
  const gate = fakeGate({ transport: async (req) => { sent.push(req); return gateResponse(new Uint8Array([1, 2, 3])); } });
  api.setEgressGate(gate);
  assert.equal(c.kind, 'gate');
  assert.equal(gate.reg.get('occt-runtime').label, 'EN:' + OCCT_EGRESS_TARGET.label);
  const f = c.wrapFetch(async () => { throw new Error('doğrudan fetch kullanılmamalı'); });
  const res = await f('https://unpkg.com/occt-wasm@5.27.0/dist/occt-wasm.wasm');
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), new Uint8Array([1, 2, 3]));
  assert.deepEqual(sent.map((r) => [r.target, r.method, r.summary]), [['occt-runtime', 'GET', 'occt']]);
  assert.equal(sent[0].body, undefined, 'gövde yok');
  assert.deepEqual(gate.audit.map((a) => a.result), ['sent'], 'denetim kaydı');
});

test('çıkış kapısı + indirme: rıza/önizleme reddi başka kaynağı denemez; CSP engeli EGRESS_BLOCKED; kapının hatası eşlenir', async () => {
  const { bytes, wasm } = fakeWasm('g');
  const sources = [
    { id: 'npm', kind: 'raw', url: 'https://registry.npmjs.org/w.wasm', size: bytes.length },
    { id: 'jsdelivr', kind: 'raw', url: 'https://cdn.jsdelivr.net/w.wasm', size: bytes.length },
  ];
  const mk = (gopts) => {
    const api = fakeExtApi(null);
    const gate = fakeGate({ transport: async () => gateResponse(bytes), ...gopts });
    api.setEgressGate(gate);
    const egress = connectEgressGate(api);
    const direct = fakeFetch({});
    const rt = createBrepRuntime({ store: memoryStore(), sources, fetchImpl: direct, wasm, caps: okCaps, validate: () => true, worker: false, kernelFactory: fakeKernelFactory(), egress, consent: async () => true });
    return { rt, gate, direct, egress };
  };
  // başarılı: egressSend ile indirildi, doğrudan fetch hiç çağrılmadı, kapı yeniden kapandı
  let m = mk({});
  assert.equal((await m.rt.ensure({ interactive: true })).state, 'ready');
  assert.equal(m.direct.calls.length, 0, 'kapıyı atlayan fetch yok');
  assert.deepEqual(m.gate.audit.map((a) => [a.origin, a.result]), [['https://registry.npmjs.org', 'sent']]);
  assert.equal(m.egress.isOpen(), false);
  // kapının rıza diyaloğunda "İzin verilmesin" → NO_CONSENT, ikinci kaynak denenmez, durum idle
  m = mk({ consent: false });
  await assert.rejects(() => m.rt.ensure({ interactive: true }), (e) => e.code === BREP_ERR.NO_CONSENT);
  assert.deepEqual(m.gate.audit.map((a) => a.result), ['denied']);
  assert.equal(m.rt.status().state, 'idle');
  // önizlemede "Vazgeç" → aynı
  m = mk({ preview: false });
  await assert.rejects(() => m.rt.ensure({ interactive: true }), (e) => e.code === BREP_ERR.NO_CONSENT);
  assert.equal(m.gate.audit.length, 1);
  // web CSP'si ilk kökeni engelliyor → sıradaki kaynak
  m = mk({ blockOrigins: ['https://registry.npmjs.org'] });
  assert.equal((await m.rt.ensure({ interactive: true })).source, 'jsdelivr');
  // bütün kökenler CSP dışında → EGRESS_BLOCKED (ağ isteği yok)
  m = mk({ blockOrigins: sources.map((x) => new URL(x.url).origin) });
  await assert.rejects(() => m.rt.ensure({ interactive: true }), (e) => e.code === BREP_ERR.EGRESS_BLOCKED && e.params.host === 'registry.npmjs.org');
  assert.ok(m.gate.audit.every((a) => a.result === 'blocked'));
  // ağ hatası → OFFLINE
  m = mk({ transport: async () => { throw Object.assign(new Error('NET'), { code: 'NET' }); } });
  await assert.rejects(() => m.rt.ensure({ interactive: true }), (e) => e.code === BREP_ERR.OFFLINE);
  assert.equal(mapGateError({ code: 'NET' }, 'https://x.test/a').code, BREP_ERR.OFFLINE);
  assert.equal(mapGateError({ code: 'CANCELLED' }, 'https://x.test/a').code, BREP_ERR.NO_CONSENT);
  assert.equal(mapGateError({ code: 'CSP' }, 'https://x.test/a').params.host, 'x.test');
  assert.equal(mapGateError({ code: 'NO_GATE' }, 'https://x.test/a').code, BREP_ERR.EGRESS_BLOCKED);
});

// egress-gate birleştiyse (src/privacy/egress.js) gerçek kapıyla sözleşme sınaması; değilse atlanır
const PRIVACY_EGRESS = path.join(ROOT, 'src', 'privacy', 'egress.js');
test('egress-gate (birleşik): gerçek createEgressGate ile indirme; OCCT kökenleri CSP connect-src listesinde', { skip: fs.existsSync(PRIVACY_EGRESS) ? false : 'egress-gate birleşmedi (src/privacy/egress.js yok)' }, async () => {
  const eg = await import(pathToFileURL(PRIVACY_EGRESS).href);
  for (const o of OCCT_ORIGINS) {
    assert.ok(eg.cspAllows(o + '/x'), `CSP_CONNECT ${o} içermeli (src/privacy/egress.js, electron/ipc/egress.cjs ve index.html) — yoksa web'de indirme engellenir`);
  }
  const { bytes } = fakeWasm('real-gate');
  const audit = [];
  const gate = eg.createEgressGate({
    audit: { append: (e) => audit.push(e) },
    transport: async () => gateResponse(bytes),
    ui: { askConsent: async () => true, preview: async () => true },
    env: 'desktop',
  });
  const api = fakeExtApi(null);
  const c = connectEgressGate(api);
  api.setEgressGate(gate);
  assert.equal(c.kind, 'gate');
  const res = await c.wrapFetch(null)(OCCT_SOURCES[1].url);
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), bytes);
  assert.equal(audit.at(-1).result, 'sent');
  assert.equal(audit.at(-1).target, 'occt-runtime');
});

// ------------------------------------------------------------------ çalışma zamanı (sahte çekirdek / işçi)

test('runtime: onay yokken indirme yok (KVKK, varsayılan kapalı); reddedilen onayda da fetch çağrılmaz', async () => {
  const { wasm } = fakeWasm('n');
  const f = fakeFetch({});
  const rt = createBrepRuntime({ store: memoryStore(), fetchImpl: f, wasm, caps: okCaps, validate: () => true, worker: false, kernelFactory: fakeKernelFactory() });
  await assert.rejects(() => rt.ensure(), (e) => e.code === BREP_ERR.NO_CONSENT);
  await assert.rejects(() => rt.ensure({ interactive: true }), (e) => e.code === BREP_ERR.NO_CONSENT, 'consent işlevi yoksa indirme yok');
  let asked = 0;
  rt.configure({ consent: async () => { asked++; return false; } });
  await assert.rejects(() => rt.ensure({ interactive: true }), (e) => e.code === BREP_ERR.NO_CONSENT);
  assert.equal(asked, 1);
  const r = await rt.tryEnsure();
  assert.equal(r.ok, false);
  assert.equal(asked, 1, 'etkileşimsiz ensure onay sormaz');
  assert.equal(f.calls.length, 0);
  assert.equal(rt.status().state, 'idle');
});

test('runtime: onayla indir → doğrula → önbelleğe yaz → hazır; ikinci açılışta ağsız (çevrimdışı) yüklenir', async () => {
  const { bytes, wasm } = fakeWasm('ok');
  const sources = [{ id: 'cdn', kind: 'raw', url: 'https://cdn.test/w.wasm', size: bytes.length }];
  const store = memoryStore();
  const f = fakeFetch({ [sources[0].url]: bytes });
  const summaries = [];
  const events = [];
  const egress = connectEgressGate(null, { target: { ...OCCT_EGRESS_TARGET, origins: ['https://cdn.test'] } });
  const kf = fakeKernelFactory();
  const rt = createBrepRuntime({ store, sources, fetchImpl: f, wasm, caps: okCaps, validate: () => true, worker: false, kernelFactory: kf, glueBase: 'file:///glue/', egress, consent: async (s) => { summaries.push(s); return true; }, onEvent: (t, d) => events.push([t, d]) });
  const st = await rt.ensure({ interactive: true });
  assert.equal(st.state, 'ready');
  assert.equal(st.mode, 'inline');
  assert.equal(typeof st.loadMs, 'number');
  assert.equal(summaries[0].downloadBytes, bytes.length);
  assert.deepEqual(summaries[0].hosts, ['cdn.test']);
  assert.equal(f.calls.length, 1);
  assert.equal(egress.isOpen(), false, 'indirme sonrası kapı yeniden kapandı');
  assert.ok(events.some(([t]) => t === 'progress'));
  assert.deepEqual(kf.last.wasm, bytes);
  assert.equal(kf.last.glueBase, 'file:///glue/');
  assert.equal(await rt.withScope(async () => rt.call('getVolume', await rt.call('makeBox', 20, 20, 20))), 8000);
  const ci = await rt.cacheInfo();
  assert.equal(ci.cached, true);
  assert.equal(ci.meta.sha256, wasm.sha256);
  assert.equal(ci.meta.source, 'cdn');
  // ikinci açılış: aynı depo, ağ yok, onay sorulmaz
  const f2 = fakeFetch({});
  const rt2 = createBrepRuntime({ store, sources, fetchImpl: f2, wasm, caps: okCaps, validate: () => true, worker: false, kernelFactory: fakeKernelFactory(), consent: async () => { throw new Error('sorulmamalı'); } });
  assert.equal((await rt2.ensure()).state, 'ready');
  assert.equal(f2.calls.length, 0);
});

test('runtime: bozulmuş önbellek kullanılmaz ve silinir; doğrulama başarısızsa durum "failed"', async () => {
  const { bytes, wasm } = fakeWasm('c');
  const store = memoryStore();
  await store.put(OCCT_CACHE_KEY, new Uint8Array([0, 0x61, 0x73, 0x6d, 9, 9]), { sha256: wasm.sha256 });
  const rt = createBrepRuntime({ store, wasm, caps: okCaps, validate: () => true, worker: false, kernelFactory: fakeKernelFactory(), fetchImpl: fakeFetch({}) });
  await assert.rejects(() => rt.ensure(), (e) => e.code === BREP_ERR.NO_CONSENT);
  assert.equal((await rt.cacheInfo()).cached, false);
  assert.deepEqual(await store.keys(), []);
  const s2 = await seededStore(bytes, wasm);
  const rt2 = createBrepRuntime({ store: s2, wasm, caps: okCaps, validate: () => false, worker: false, kernelFactory: fakeKernelFactory() });
  await assert.rejects(() => rt2.ensure(), (e) => e.code === BREP_ERR.UNSUPPORTED);
});

test('runtime: yetenek denetimi başarısız → UNSUPPORTED, ağ yoluna düşme olayı ve Türkçe ileti', async () => {
  const { bytes, wasm } = fakeWasm('u');
  const store = await seededStore(bytes, wasm);
  const ev = [];
  const kf = fakeKernelFactory();
  const rt = createBrepRuntime({ store, wasm, caps: () => detectWasmFeatures({ validate: () => false }), worker: false, kernelFactory: kf, onEvent: (t, d) => ev.push([t, d]) });
  const r = await rt.tryEnsure();
  assert.equal(r.ok, false);
  assert.equal(r.error.code, BREP_ERR.UNSUPPORTED);
  assert.equal(rt.status().state, 'unsupported');
  assert.equal(kf.count, 0, 'çekirdek yüklenmedi');
  const fb = ev.find(([t]) => t === 'fallback');
  assert.ok(fb && fb[1].reason === BREP_ERR.UNSUPPORTED);
  const msg = describeError(r.error);
  assert.match(msg, /ağ \(mesh\) çekirdeğiyle/);
  assert.match(msg, /simd, tail-call, exceptions/);
  assert.equal(describeError(r.error, (k, p) => `EN:${k.length}:${p.missing}`), `EN:${messageKey(BREP_ERR.UNSUPPORTED).length}:simd, tail-call, exceptions`);
});

test('runtime: işçi kipinde çalışır; işçi çökerse bekleyen istek satır içi yedekte tamamlanır', async () => {
  const { bytes, wasm } = fakeWasm('w');
  const store = await seededStore(bytes, wasm);
  const Impl = fakeWorkerImpl({ crashOn: 'call' });
  const ev = [];
  const kf = fakeKernelFactory();
  const rt = createBrepRuntime({ store, wasm, caps: okCaps, validate: () => true, WorkerImpl: Impl, glueBase: 'file:///g/', kernelFactory: kf, onEvent: (t, d) => ev.push([t, d]) });
  const st = await rt.ensure();
  assert.equal(st.mode, 'worker');
  assert.equal(kf.count, 0);
  const g0 = rt.generation;
  assert.equal((await rt.info()).shapeCount, 0);
  // işçi çöker: bekleyen 'call' yeni çekirdekte YENİDEN ÇALIŞTIRILMAZ (eski tutamaçlar başka şekli gösterebilir)
  await assert.rejects(() => rt.call('makeBox', 2, 3, 4), (e) => e.code === BREP_ERR.STALE_HANDLE && e.params.from === g0);
  assert.equal(rt.mode, 'inline');
  assert.equal(kf.count, 1);
  assert.ok(rt.generation > g0, 'tutamaç kuşağı değişti');
  const box = await rt.call('makeBox', 2, 3, 4); // sonraki istekler satır içi yedekte
  assert.equal(await rt.call('getVolume', box), 24);
  await assert.rejects(() => rt.callIn(g0, 'getVolume', box), (e) => e.code === BREP_ERR.STALE_HANDLE, 'eski kuşak tutamacı reddedilir');
  assert.equal(await rt.callIn(rt.generation, 'getVolume', box), 24);
  assert.ok(Impl.made[0].terminated);
  assert.ok(ev.some(([t, d]) => t === 'fallback' && d.reason === BREP_ERR.WORKER_CRASH));
});

test('runtime: işçi başlatılamazsa satır içi; terminate sonrası yeni istek kabul edilir; zaman aşımı', async () => {
  const { bytes, wasm } = fakeWasm('t');
  const store = await seededStore(bytes, wasm);
  const rtA = createBrepRuntime({ store, wasm, caps: okCaps, validate: () => true, WorkerImpl: fakeWorkerImpl({ initFail: true }), glueBase: 'file:///g/', kernelFactory: fakeKernelFactory() });
  assert.equal((await rtA.ensure()).mode, 'inline');

  const Impl = fakeWorkerImpl({ hangOn: 'checkpoint' });
  const rt = createBrepRuntime({ store, wasm, caps: okCaps, validate: () => true, WorkerImpl: Impl, glueBase: 'file:///g/', kernelFactory: fakeKernelFactory() });
  await rt.ensure();
  const pending = rt.run('checkpoint', {}); // asılı kalır
  rt.terminate();
  await assert.rejects(pending, (e) => e.code === BREP_ERR.TERMINATED);
  assert.equal(rt.status().state, 'idle');
  const id = await rt.call('makeBox', 1, 1, 1); // yeniden yüklenir (önbellekten, onaysız)
  assert.equal(typeof id, 'number');
  assert.equal(Impl.made.length, 2);
  assert.equal(rt.mode, 'worker');

  const rtT = createBrepRuntime({ store, wasm, caps: okCaps, validate: () => true, WorkerImpl: fakeWorkerImpl({ hangOn: 'info' }), glueBase: 'file:///g/', kernelFactory: fakeKernelFactory(), timeout: 30 });
  await rtT.ensure();
  await assert.rejects(rtT.info(), (e) => e.code === BREP_ERR.TIMEOUT);
  assert.equal(await rtT.call('getVolume', await rtT.call('makeBox', 1, 2, 3)), 6, 'zaman aşımından sonra satır içi sürer');
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('runtime: eşzamanlı withScope kapsamları birbirinin tutamaçlarını bırakmaz (satır içi ve işçi)', async () => {
  const { bytes, wasm } = fakeWasm('sc');
  for (const mode of ['inline', 'worker']) {
    const store = await seededStore(bytes, wasm);
    const rt = createBrepRuntime({ store, wasm, caps: okCaps, validate: () => true, glueBase: 'file:///g/', kernelFactory: fakeKernelFactory(), ...(mode === 'worker' ? { WorkerImpl: fakeWorkerImpl() } : { worker: false }) });
    await rt.ensure();
    assert.equal(rt.mode, mode);
    const keep = await rt.call('makeBox', 1, 1, 1); // kapsam dışı (kalıcı) şekil
    const A = rt.withScope(async (s) => { await s.call('makeBox', 1, 1, 1); await sleep(20); return 'A'; });
    const B = rt.withScope(async (s) => {
      const y = await s.call('makeBox', 3, 3, 3);
      await sleep(40); // A bu arada kapanır
      const inner = await rt.withScope(async (s2) => s2.call('getVolume', await s2.call('makeBox', 2, 2, 2))); // iç içe
      return [await s.call('getVolume', y), inner];
    });
    const other = rt.call('makeBox', 5, 5, 5); // başka çağıranın kapsam dışı şekli (A kapanırken canlı kalmalı)
    assert.equal(await A, 'A');
    assert.deepEqual(await B, [27, 8], mode + ': A kapanınca B\'nin şekli yaşıyor');
    const o = await other;
    assert.equal(await rt.call('getVolume', o), 125);
    assert.equal(await rt.call('getVolume', keep), 1);
    assert.equal(await rt.shapeCount(), 2, 'yalnız kapsam dışı iki şekil kaldı');
    rt.terminate();
  }
});

test('runtime: terminate() süren yüklemeyi durdurur — satır içine düşmez, geri düşme iletisi yok, durum idle', async () => {
  const { bytes, wasm } = fakeWasm('tm');
  // işçi init'i asılı: terminate → ensure TERMINATED, satır içi çekirdek KURULMAZ
  let store = await seededStore(bytes, wasm);
  let ev = [];
  let kf = fakeKernelFactory();
  const rt = createBrepRuntime({ store, wasm, caps: okCaps, validate: () => true, WorkerImpl: fakeWorkerImpl({ hangOn: 'init' }), glueBase: 'file:///g/', kernelFactory: kf, onEvent: (t, d) => ev.push([t, d]) });
  const p = rt.ensure();
  await sleep(5);
  rt.terminate();
  await assert.rejects(p, (e) => e.code === BREP_ERR.TERMINATED);
  assert.equal(kf.count, 0, 'satır içi yedek başlatılmadı');
  assert.equal(rt.status().state, 'idle');
  assert.equal(rt.mode, null);
  assert.ok(!ev.some(([t]) => t === 'fallback'), 'yanıltıcı "başlatılamadı" iletisi yok');
  // satır içi yükleme sürerken terminate: çekirdek atılır, 'ready' olmaz
  store = await seededStore(bytes, wasm);
  ev = [];
  let release;
  const gateP = new Promise((r) => { release = r; });
  let disposed = 0;
  let started;
  const startedP = new Promise((r) => { started = r; }); // sabit bekleme yerine: yoğun makinede yükleme 5 ms'de başlamayabilir
  kf = async () => { started(); await gateP; const k = fakeKernel(); k[Symbol.dispose] = () => { disposed++; }; return k; };
  const rt2 = createBrepRuntime({ store, wasm, caps: okCaps, validate: () => true, worker: false, kernelFactory: kf, onEvent: (t, d) => ev.push([t, d]) });
  const p2 = rt2.ensure();
  await startedP;
  rt2.terminate();
  release();
  await assert.rejects(p2, (e) => e.code === BREP_ERR.TERMINATED);
  assert.equal(disposed, 1);
  assert.equal(rt2.status().state, 'idle');
  assert.ok(!ev.some(([t]) => t === 'fallback'));
  // sonraki istek yeniden yükler
  rt2.configure({ kernelFactory: fakeKernelFactory() });
  assert.equal(await rt2.call('getVolume', await rt2.call('makeBox', 1, 2, 2)), 4);
});

test('runtime: çekirdek değişince kapsam ve eski tutamaçlar STALE_HANDLE verir; eski kapsam yeni çekirdekte bırakma yapmaz', async () => {
  const { bytes, wasm } = fakeWasm('gen');
  const store = await seededStore(bytes, wasm);
  const rt = createBrepRuntime({ store, wasm, caps: okCaps, validate: () => true, worker: false, kernelFactory: fakeKernelFactory() });
  await rt.ensure();
  const g = rt.generation;
  const a = await rt.call('makeBox', 10, 10, 10);
  let scopeErr = null;
  await rt.withScope(async (s) => {
    assert.equal(s.generation, g);
    await s.call('makeBox', 1, 1, 1);
    rt.terminate(); // ör. kullanıcı modülü kaldırdı / yeniden kurdu
    try { await s.call('makeBox', 1, 1, 1); } catch (e) { scopeErr = e; }
  });
  assert.equal(scopeErr?.code, BREP_ERR.STALE_HANDLE);
  const b = await rt.call('makeBox', 2, 2, 2); // yeni çekirdek, tutamaçlar yine 1'den
  assert.equal(b, a, 'aynı sayı başka şekli gösteriyor');
  await assert.rejects(() => rt.callIn(g, 'getVolume', a), (e) => e.code === BREP_ERR.STALE_HANDLE);
  assert.equal(await rt.callIn(rt.generation, 'getVolume', b), 8);
  assert.equal(await rt.shapeCount(), 1, 'eski kapsamın kapanışı yeni çekirdekte şekil silmedi');
});

test('runtime: dosyadan kurma — sabit özet doğrulanır; değiştirilmiş modül yalnız açık izinle (LGPL §6)', async () => {
  const { bytes, wasm } = fakeWasm('f');
  const store = memoryStore();
  const rt = createBrepRuntime({ store, wasm, caps: okCaps, validate: () => true, worker: false, kernelFactory: fakeKernelFactory(), fetchImpl: fakeFetch({}) });
  const tgz = await gzip(makeTar([{ name: 'package/dist/occt-wasm.wasm', data: bytes }]));
  assert.deepEqual(await rt.installFromFile(tgz, 'occt-wasm-5.27.0.tgz'), { modified: false, sha256: wasm.sha256 });
  assert.equal((await rt.ensure()).modified, false);
  const other = fakeWasm('kendi-derlemem').bytes;
  await assert.rejects(() => rt.installFromFile(other, 'occt-wasm.wasm'), (e) => e.code === BREP_ERR.INTEGRITY);
  const r = await rt.installFromFile(other, 'occt-wasm.wasm', { allowModified: true });
  assert.equal(r.modified, true);
  assert.equal(rt.status().state, 'idle', 'kurulum çekirdeği yeniden yükletir');
  assert.equal((await rt.ensure()).modified, true);
  assert.equal((await rt.cacheInfo()).meta.sha256, sha(other));
  await rt.remove();
  assert.equal((await rt.cacheInfo()).cached, false);
});

test('host: yasak yöntemler reddedilir, WASM belleği aktarılmaz, OcctError taşınır', async () => {
  const k = fakeKernel();
  const d = createDispatcher(k, { version: OCCT_VERSION });
  for (const m of ['getRawModule', 'getRawKernel', 'constructor', 'releaseAll', '_x', 'yok']) {
    await assert.rejects(() => d.run('call', { method: m, args: [] }), (e) => fromWire(toWire(e)).code === BREP_ERR.BAD_METHOD, m);
  }
  assert.ok(BLOCKED_METHODS.has('getRawKernel'));
  await assert.rejects(() => d.run('yok', {}), (e) => e.code === 'BAD_METHOD');
  const heap = new ArrayBuffer(16);
  const pos = new Float32Array(3), idx = new Uint32Array(heap, 0, 2);
  const tr = transferablesOf({ positions: pos, nested: { indices: idx }, n: 1 }, heap);
  assert.deepEqual(tr, [pos.buffer]);
  try { k.getVolume(999); } catch (err) {
    const back = fromWire(toWire(err));
    assert.equal(back.code, BREP_ERR.OCCT);
    assert.equal(back.occtCode, 'INVALID_SHAPE_ID');
    assert.equal(back.operation, 'getVolume');
  }
  assert.equal(new BrepRuntimeError(BREP_ERR.TIMEOUT, { ms: 5 }).message, 'B-rep işlemi zaman aşımına uğradı (5 ms).');
});

test('store: bellek ve Cache Storage arka uçları, eski sürüm budama, seçim sırası', async () => {
  const m = memoryStore();
  await m.put('occt-wasm-5.26.0', new Uint8Array([1]), {});
  await m.put(OCCT_CACHE_KEY, new Uint8Array([2]), { sha256: 'x' });
  assert.deepEqual(await pruneStore(m, OCCT_CACHE_KEY), ['occt-wasm-5.26.0']);
  assert.deepEqual(await m.keys(), [OCCT_CACHE_KEY]);
  // en küçük Cache Storage taklidi
  const caches = { stores: new Map(), async open(n) { if (!this.stores.has(n)) { const mp = new Map(); this.stores.set(n, { async match(u) { const r = mp.get(String(u)); return r ? r.clone() : undefined; }, async put(u, r) { mp.set(String(u), r); }, async delete(u) { return mp.delete(String(u)); }, async keys() { return [...mp.keys()].map((url) => ({ url })); } }); } return this.stores.get(n); } };
  const c = cacheStore(caches);
  assert.equal(c.kind, 'cache');
  assert.equal(await c.get(OCCT_CACHE_KEY), null);
  await c.put(OCCT_CACHE_KEY, new Uint8Array([5, 6, 7]), { sha256: 'abc' });
  const got = await c.get(OCCT_CACHE_KEY);
  assert.deepEqual(got.bytes, new Uint8Array([5, 6, 7]));
  assert.equal(got.meta.sha256, 'abc');
  assert.deepEqual(await c.keys(), [OCCT_CACHE_KEY]);
  assert.ok(caches.stores.has(OCCT_CACHE_NAME));
  await c.remove(OCCT_CACHE_KEY);
  assert.equal(await c.get(OCCT_CACHE_KEY), null);
  assert.equal((await pickStore({ desktop: { call: async () => [] } })).kind, 'desktop');
  assert.equal((await pickStore({ desktop: null, storage: null, caches })).kind, 'cache');
  assert.equal((await pickStore({ desktop: null, storage: null, caches: null })).kind, 'memory');
  // API var ama çalışmıyor (Firefox gizli pencere: getDirectory reddeder; masaüstünde 'occt' ad alanı yok) → sıradaki
  const deniedOpfs = { getDirectory: async () => { throw new DOMException('Security error', 'SecurityError'); } };
  assert.equal((await pickStore({ desktop: null, storage: deniedOpfs, caches })).kind, 'cache');
  assert.equal((await pickStore({ desktop: { call: async () => { throw new Error('no handler for occt:keys'); } }, storage: deniedOpfs, caches: null })).kind, 'memory');
  const brokenCaches = { open: async () => { throw new DOMException('denied', 'SecurityError'); } };
  assert.equal((await pickStore({ desktop: null, storage: deniedOpfs, caches: brokenCaches })).kind, 'memory');
  // çalışma zamanı: onay diyaloğuna gerçekten kullanılan depo bildirilir
  const rtS = createBrepRuntime({ store: null, wasm: fakeWasm('s').wasm, caps: okCaps, validate: () => true, worker: false });
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    Object.defineProperty(globalThis, 'navigator', { value: { storage: deniedOpfs }, configurable: true });
    assert.equal((await rtS.cacheInfo()).storeKind, globalThis.caches ? 'cache' : 'memory');
  } finally { if (prev) Object.defineProperty(globalThis, 'navigator', prev); else delete globalThis.navigator; }
});

test('electron/ipc/occt.cjs: userData deposu — atomik yazım, SHA-256 denetimi, anahtar doğrulama', () => {
  const mod = require('../electron/ipc/occt.cjs');
  assert.equal(mod.ns, 'occt');
  assert.deepEqual(Object.keys(mod.methods).sort(), ['get', 'keys', 'put', 'remove']);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'voltcad-occt-'));
  try {
    const st = mod.createOcctFileStore({ fs, path, crypto, root: path.join(root, 'occt') });
    const bytes = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 2, 3]);
    assert.equal(st.get({ key: OCCT_CACHE_KEY }), null);
    assert.throws(() => st.put({ key: OCCT_CACHE_KEY, bytes, meta: { sha256: 'f'.repeat(64) } }), /SHA-256/);
    assert.equal(st.put({ key: OCCT_CACHE_KEY, bytes, meta: { source: 'npm' } }), true);
    const got = st.get({ key: OCCT_CACHE_KEY });
    assert.deepEqual(new Uint8Array(got.bytes), bytes);
    assert.equal(got.meta.sha256, sha(bytes));
    assert.deepEqual(st.keys(), [OCCT_CACHE_KEY]);
    for (const bad of ['../x', 'occt-wasm-1.2', 'a/b', '']) assert.throws(() => st.get({ key: bad }), /geçersiz anahtar/, bad);
    fs.writeFileSync(path.join(root, 'occt', OCCT_CACHE_KEY + '.wasm'), Buffer.from([9, 9]));
    assert.equal(st.get({ key: OCCT_CACHE_KEY }), null, 'kurcalanmış dosya');
    st.remove({ key: OCCT_CACHE_KEY });
    assert.deepEqual(st.keys(), []);
    // register: ctx.handle varsa onu kullanır
    const seen = [];
    mod.register({ handle: () => { throw new Error('kullanılmamalı'); } }, { app: { getPath: () => root }, handle: (m) => seen.push(m) });
    assert.deepEqual(seen.sort(), ['get', 'keys', 'put', 'remove']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ------------------------------------------------------------------ gerçek OCCT WASM (ikili varsa)

function findRealWasm() {
  const cands = [process.env.VOLTCAD_OCCT_WASM, path.join(ROOT, 'node_modules', 'occt-wasm', 'dist', 'occt-wasm.wasm')].filter(Boolean);
  for (const p of cands) if (fs.existsSync(p)) return p;
  return null;
}
const REAL = findRealWasm();
const realOpts = { skip: REAL ? false : 'occt-wasm.wasm yok (npm install ya da VOLTCAD_OCCT_WASM=<yol>)' };

test('gerçek WASM: sabit özetle doğrulanır, indirme hattı (sahte ağ) + satır içi çekirdek: kutu hacmi 8000, STEP gidiş-dönüş, 1000 işlemde tutamaç sayısı sabit', realOpts, async (t) => {
  const bytes = new Uint8Array(fs.readFileSync(REAL));
  assert.equal(bytes.length, OCCT_WASM.size);
  assert.equal(await sha256Hex(bytes), OCCT_WASM.sha256);
  assert.equal(validateBinary(bytes), true, 'Node bu ikiliyi derleyebilir');
  // indirme hattı: npm erişilemiyor (çevrimdışı), ham CDN kaynağı sahte fetch'ten gerçek baytları verir
  const f = fakeFetch({ [OCCT_SOURCES[1].url]: bytes });
  const store = memoryStore();
  const rt = createBrepRuntime({ store, fetchImpl: f, worker: false, glueBase: pathToFileURL(GLUE_DIR + path.sep).href, consent: async () => true });
  const t0 = performance.now();
  const st = await rt.ensure({ interactive: true });
  t.diagnostic(`OCCT yükleme süresi (doğrulama + derleme + örnekleme): ${st.loadMs} ms; toplam ${Math.round(performance.now() - t0)} ms; ${process.platform} ${process.arch} Node ${process.version}`);
  assert.equal(st.mode, 'inline');
  assert.equal(st.source, 'jsdelivr');
  assert.deepEqual(f.calls.map((c) => c.url), [OCCT_SOURCES[0].url, OCCT_SOURCES[1].url]);
  const box = await rt.call('makeBox', 20, 20, 20);
  const v = await rt.call('getVolume', box);
  assert.ok(Math.abs(v - 8000) <= 8000 * 1e-12, `hacim ${v}`);
  const step = await rt.call('exportStep', box);
  assert.match(step, /ISO-10303-21/);
  const back = await rt.call('importStep', step);
  const v2 = await rt.call('getVolume', back);
  assert.ok(Math.abs(v2 - v) / v <= 1e-9, `STEP gidiş-dönüş ${v2}`);
  const before = await rt.shapeCount();
  for (let i = 0; i < 10; i++) {
    await rt.withScope(async (s) => {
      for (let j = 0; j < 100; j++) {
        const a = await s.call('makeBox', 1 + j, 2, 3);
        const b = await s.call('makeCylinder', 0.5, 4);
        const u = await s.call('fuse', a, b);
        await s.call('getVolume', u);
      }
    });
  }
  assert.equal(await rt.shapeCount(), before, '1000 işlem sonunda tutamaç sayısı sabit');
  // OcctError → BrepRuntimeError(OCCT)
  await assert.rejects(() => rt.call('getVolume', 987654), (e) => e.code === BREP_ERR.OCCT && !!e.occtCode);
  await assert.rejects(() => rt.call('getRawKernel'), (e) => e.code === BREP_ERR.BAD_METHOD);
  // önbellekten ikinci açılış: ağ yok
  const rt2 = createBrepRuntime({ store, fetchImpl: fakeFetch({}), worker: false, glueBase: pathToFileURL(GLUE_DIR + path.sep).href });
  assert.equal((await rt2.ensure()).state, 'ready');
  const v3 = await rt2.call('getVolume', await rt2.call('makeBox', 1, 2, 3));
  assert.ok(Math.abs(v3 - 6) < 1e-9, `hacim ${v3}`);
  // eşzamanlı kapsamlar (gerçek çekirdek): A kapanırken B'nin şekli yaşar
  const A = rt.withScope(async (s) => { await s.call('makeBox', 1, 1, 1); await new Promise((r) => setTimeout(r, 30)); });
  const B = rt.withScope(async (s) => { const y = await s.call('makeBox', 3, 3, 3); await new Promise((r) => setTimeout(r, 60)); return s.call('getVolume', y); });
  await A;
  assert.ok(Math.abs((await B) - 27) < 1e-9, 'B kapsamının şekli A kapanınca silinmedi');
  assert.equal(await rt.shapeCount(), before);
  // tutamaçlar bırakıldıktan sonra yeniden kullanılmaz (sahiplik izleme checkpoint aralığına dayanır)
  const r1 = await rt.call('makeBox', 1, 1, 1);
  await rt.call('release', r1);
  const r2 = await rt.call('makeBox', 1, 1, 1);
  assert.ok(r2 > r1, `kimlik artan: ${r1} → ${r2}`);
  await rt.call('release', r2);
  // kuşak: terminate sonrası yeni çekirdek tutamaçları yine 1'den sayar; eski kuşak tutamacı reddedilir
  const g = rt.generation;
  rt.terminate();
  await rt.ensure();
  await assert.rejects(() => rt.callIn(g, 'getVolume', box), (e) => e.code === BREP_ERR.STALE_HANDLE);
  rt.terminate(); rt2.terminate();
});
