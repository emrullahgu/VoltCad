// Güvenlik pencereleri ve kayıtları: boş alan, silinemeyen kayıt, dolu depolama ve gerçek pencere kapanış sırası
// (docs/features/security.md, privacy.md, pluginhost.md, agent-keys-privacy.md)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { tmpDir } from './_env.js';

class El {
  constructor(tag, attrs = {}, kids = []) {
    this.tag = tag; this.kids = []; this.listeners = {}; this.attrs = {}; this.value = '';
    this.classList = { contains: () => false };
    for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k.startsWith('on')) this.addEventListener(k.slice(2), v); else this.attrs[k] = v; }
    this.append(...kids);
  }
  append(...x) { for (const c of x.flat()) if (c != null && c !== false) this.kids.push(c); }
  replaceChildren(...x) { this.kids = []; this.append(...x); }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  fire(t) { return Promise.all((this.listeners[t] || []).map((f) => f({ target: this }))); }
  querySelector() { return null; }
  get text() { return this.kids.map((k) => (k instanceof El ? k.text : String(k))).join(' '); }
  *walk() { yield this; for (const k of this.kids) if (k instanceof El) yield* k.walk(); }
  button(re) { return [...this.walk()].find((e) => e.tag === 'button' && re.test(e.text)); }
  inputs() { return [...this.walk()].filter((e) => e.tag === 'input'); }
}
const ls = new Map();
let full = false;
globalThis.localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => { if (full) throw new Error('QuotaExceededError'); ls.set(k, String(v)); }, removeItem: (k) => ls.delete(k) };
// Tarayıcıdaki gibi: close() olayı eşzamansız gelir
const dlg = new El('dialog');
Object.assign(dlg, { open: false, showModal() { this.open = true; setTimeout(() => script(this.kids[0]), 0); }, close() { this.open = false; setTimeout(() => this.onclose?.(), 0); } });
let script = () => {}, opened = null, saved = null;
const desktop = { call: async () => null, plugins: { list: async () => ({ plugins: [] }) }, openFile: async () => { await new Promise((r) => setTimeout(r, 30)); return opened; } };
globalThis.location = { search: '', origin: 'app://local', pathname: '/', hash: '' };
globalThis.document = { getElementById: (id) => (id === 'dlg' ? dlg : null), createElement: (t) => new El(t) };
globalThis.window = { desktop };
const { setHost } = await import('../src/ext-api.js');
const { createDialogs } = await import('../src/ui/dialogs.js');
const h = (tag, a, ...kids) => new El(tag, a, kids);
const toasts = [];
const { openDlg, confirmDialog } = createDialogs(h, () => dlg);
setHost({ h, openDlg, confirm: confirmDialog, app: {}, toast: (m, e) => toasts.push([m, !!e]), saveBlob: async (n, d) => { await new Promise((r) => setTimeout(r, 30)); return saved && ((saved.d = d), n); } });
const { __test: T } = await import('../src/ext/pluginhost.js');
const P = await import('../src/plugin-host.js');
const secrets = createRequire(import.meta.url)('../electron/ipc/secrets.cjs'), license = createRequire(import.meta.url)('../electron/ipc/license.cjs');

test('Eklenti dosya penceresi: seçilen dosya eklentiye ulaşır; kaydetme sonucu doğru bildirilir', async () => {
  const e = { manifest: { id: 'tr.ornek.dosya', name: 'Dosya' }, log: [] }, H = T.handlersFor(e);
  script = (f) => f.button(/Dosya seç/).fire('click');
  opened = { name: 'a.txt', data: new TextEncoder().encode('şalt').buffer };
  assert.deepEqual(await H['files.open']([{ accept: ['txt'] }]), { name: 'a.txt', text: 'şalt' });
  opened = null;
  assert.equal(await H['files.open']([{}]), null, 'işletim sistemi penceresinde vazgeçildi');
  script = () => dlg.close(); // Esc
  assert.equal(await H['files.open']([{}]), null);
  script = (f) => f.button(/Kaydet/).fire('click');
  saved = {}; e.log.length = 0;
  assert.equal(await H['files.save'](['r.txt', 'veri']), true);
  assert.equal(saved.d, 'veri'); assert.equal(e.log.length, 1);
  saved = null;
  assert.equal(await H['files.save'](['r.txt', 'veri']), false);
  assert.equal(e.log.length, 1, 'vazgeçilen kayıt günlüğe "kaydedildi" yazılmaz');
});

test('TRUSTEDKEYS: listede olan anahtar yeniden eklenince başka anahtarın parmak izi "eklendi" diye gösterilmez', async () => {
  const k1 = Buffer.alloc(32, 1).toString('base64'), k2 = Buffer.alloc(32, 2).toString('base64');
  ls.set('voltcad.plugins.keys', JSON.stringify(P.addTrustedKey(P.addTrustedKey([], { name: 'a', publicKey: k1 }), { name: 'b', publicKey: k2 })));
  toasts.length = 0;
  script = async (f) => { f.inputs()[1].value = k1; await f.button(/^Ekle$/).fire('click'); dlg.close(); };
  await T.keysDialog();
  assert.equal(toasts.length, 1); assert.equal(toasts[0][1], true);
  assert.ok(toasts[0][0].includes(P.keyFingerprint(k1)) && !toasts[0][0].includes(P.keyFingerprint(k2)), toasts[0][0]);
  const before = ls.get('voltcad.plugins.keys');
  toasts.length = 0; full = true;
  script = async (f) => { f.inputs()[1].value = Buffer.alloc(32, 3).toString('base64'); await f.button(/^Ekle$/).fire('click'); dlg.close(); };
  try { await T.keysDialog(); } finally { full = false; }
  assert.match(toasts[0][0], /kaydedilemedi/); assert.equal(ls.get('voltcad.plugins.keys'), before);
});

test('Eklenti deposu okunamaz / silinemezse "yok" ya da "kaldırıldı" denmez, çalışan eklenti durdurulmaz', async () => {
  const plugins = window.desktop.plugins; window.desktop.plugins = null; // tarayıcı yolu
  const e = { id: 'tr.ornek.x', manifest: null, source: { kind: 'idb' }, worker: { terminate() { throw new Error('durduruldu'); } }, panels: new Map(), cmdNames: [], log: [], status: 'çalışıyor' };
  T.RT.set(e.id, e);
  const warn = console.warn; console.warn = () => {};
  try {
    T.setDb({ all: async () => { throw new Error('InvalidState'); }, del: async () => { throw new Error('kilitli'); } });
    await assert.rejects(T.refresh(), /okunamadı/);
    assert.ok(e.worker && T.RT.has(e.id));
    let body = '';
    T.RT.delete(e.id);
    script = (f) => { body = f.text; dlg.close(); };
    await T.managerDialog();
    assert.match(body, /okunamadı: InvalidState/); assert.doesNotMatch(body, /Kurulu eklenti yok/);
    T.RT.set(e.id, e);
    toasts.length = 0; script = (f) => f.button(/Kaldır/).fire('click');
    assert.equal(await T.removePlugin(e), false);
    assert.match(toasts[0][0], /Kaldırılamadı: kilitli/); assert.ok(T.RT.has(e.id));
  } finally { console.warn = warn; window.desktop.plugins = plugins; T.RT.clear(); }
});

test('SECURELOAD: boş değer 0 (koruma kapalı) sayılmaz', () => {
  for (const v of ['', '  ', [], null]) assert.throws(() => P.normSecureload(v), /0, 1 veya 2/);
  assert.equal(P.normSecureload('0'), 0); assert.equal(P.normSecureload(2n), 2);
});

test('Denetim kaydı: saklama süresi alanı boş bırakılınca süre 1 güne inip kayıt silinmez', async () => {
  const { createAuditLog } = await import('../src/privacy/auditlog.js');
  const now = Date.now();
  let st = { retentionDays: 60, entries: [{ at: now - 5 * 864e5, target: 'x', result: 'sent' }, { at: now, target: 'y', result: 'sent' }] };
  const log = createAuditLog({ storage: { get: () => st, set: (v) => { st = v; } }, now: () => now });
  for (const v of ['', ' ', null, undefined, 'abc']) assert.equal(log.setRetentionDays(v), 60);
  assert.equal(log.list().length, 2);
  assert.equal(log.setRetentionDays('3'), 3); assert.equal(log.list().length, 1);
});

test('Gönderim önizlemesi: uzun Türkçe / Çince metin kesildiği yerde harf bölünse de metin olarak gösterilir', async () => {
  const { previewText } = await import('../src/privacy/egress.js');
  for (const c of ['ş', '漢', '😀']) for (const pre of ['', 'a', 'ab', 'abc']) assert.ok(previewText(pre + c.repeat(20000)).startsWith(pre + c + c), pre + c);
  assert.match(previewText(new Uint8Array(20000).fill(255)), /^ff ff/, 'ikili veri yine onaltılık');
  assert.match(previewText(new Uint8Array([0x61, 0xc5])), /^61 c5/, 'gerçekten yarım kalan gövde metin sayılmaz');
});

test('Adresten dosya adı: bozuk % dizisi çizimin açılmasını engellemez', async () => {
  const { urlFileName } = await import('../src/filename.js');
  assert.equal(urlFileName('https://a.b/c/%C5%9Fema%20%251.dxf?x=1#y'), 'şema %1.dxf');
  assert.equal(urlFileName('https://a.b/yuk%80.dxf'), 'yuk%80.dxf');
  assert.equal(urlFileName('https://a.b/100%.dxf'), '100%.dxf');
  assert.equal(urlFileName('https://a.b/'), 'cizim.dxf');
});

test('Web anahtar kasası: depolama yazmazsa "saklandı" denmez ve eski anahtar kalmaz', async () => {
  const { createWebKeyVault } = await import('../src/agent/keyvault.js');
  let mem = null, ck = null, limit = Infinity;
  const storage = { get: () => structuredClone(mem), set: (v) => { if (JSON.stringify(v).length <= limit) mem = structuredClone(v); } };
  const v = createWebKeyVault({ storage, keyStore: { load: async () => ck, save: async (k) => { ck = k; }, clear: async () => { ck = null; } } });
  limit = 0; await assert.rejects(v.enable(), (e) => e.code === 'STORAGE');
  limit = Infinity; await v.enable(); await v.put('openai', 'eski', {});
  limit = JSON.stringify(mem).length;
  await assert.rejects(v.put('openai', 'yeni-ve-cok-daha-uzun-anahtar'.repeat(5), {}), (e) => e.code === 'STORAGE');
  assert.equal(await v.take('openai'), null);
});

test('Masaüstü kasası ve oturum: silinemeyen dosya "silindi" sayılmaz; okunamayan kasanın üzerine yazılmaz', async () => {
  const dir = tmpDir(), file = path.join(dir, 'agent-keys.json');
  const safeStorage = { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async (s) => Buffer.from(s), decryptStringAsync: async (b) => ({ result: Buffer.from(b).toString() }) };
  let failOp = '';
  const busy = (op) => (...a) => { if (failOp === op) throw Object.assign(new Error(op), { code: 'EBUSY' }); return fs[op](...a); };
  const ffs = { ...fs, unlinkSync: busy('unlinkSync'), readFileSync: busy('readFileSync') };
  const v = secrets.createVault({ safeStorage, file, fs: ffs, platform: 'win32' });
  const key = (provider) => ({ provider, key: 'k-' + provider, origin: 'https://api.ornek.test', auth: 'bearer' });
  await v.store(key('a')); await v.store(key('b'));
  failOp = 'readFileSync';
  await assert.rejects(v.store(key('c')), (e) => e.code === 'IO');
  assert.throws(() => v.remove('a'), (e) => e.code === 'IO');
  failOp = '';
  assert.deepEqual(v.list().map((x) => x.provider), ['a', 'b']);
  failOp = 'unlinkSync';
  assert.throws(() => v.removeAll(), (e) => e.code === 'IO' && e.message.includes(file));
  failOp = '';
  assert.deepEqual(v.removeAll(), { removed: 2 }); assert.equal(fs.existsSync(file), false);
  assert.deepEqual(v.removeAll(), { removed: 0 }, 'dosya yoksa hata değil');
  const L = license.createLicenseVault({ safeStorage, dir, fs: ffs, platform: 'win32' });
  await L.save('{"x":1}');
  failOp = 'unlinkSync'; assert.throws(() => L.clear(), (e) => e.code === 'IO');
  failOp = ''; assert.deepEqual(L.clear(), { cleared: true }); assert.deepEqual(L.clear(), { cleared: true });
});

test('Eklenti güncelleme: eski klasör silinemezse kurulum başarılıdır ve eski kopya eklenti olarak listelenmez', () => {
  const plug = createRequire(import.meta.url)('../electron/plugins.cjs');
  const root = tmpDir(), id = 'tr.ornek.kur', req = (v) => ({ id, code: '//' + v, manifest: JSON.stringify({ id, version: v }) });
  plug.installPlugin(fs, root, req('1.0.0'));
  const locked = { ...fs, rmSync: () => { throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); } };
  plug.installPlugin(locked, root, req('2.0.0'));
  const l = plug.listPlugins(fs, root);
  assert.deepEqual(l.map((x) => [x.dir, x.code]), [[id, '//2.0.0']]);
});
