// Ü7 düzeltme: güncelleme penceresinin uçtan uca akışı. Gerçek src/ext/appupdate.js + src/ext/privacy.js (çıkış kapısı) +
// electron/ipc/update.cjs + electron/ipc/egress.cjs; sahte yalnız DOM, Electron net ve işletim sistemi pencereleri.
// Ana pencere (#dlg) TEKTİR ve main.js openDlg gibi davranır: güncelleme penceresi onu tutarsa rıza penceresi hiç açılmaz.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const U = require('../electron/updater.cjs');
const egress = require('../electron/ipc/egress.cjs');
const { createUpdateService } = require('../electron/ipc/update.cjs');

// ------------------------------------------------------------------ sahte DOM
class El {
  constructor(tag) { this.tagName = tag; this.kids = []; this.parent = null; this.style = {}; this.dataset = {}; this.ls = {}; this.text = ''; this.open = false; this.className = ''; this.disabled = false; this.attrs = {}; }
  get textContent() { return this.text + this.kids.map((k) => (typeof k === 'string' ? k : k.textContent)).join(' '); }
  set textContent(v) { this.kids = []; this.text = String(v); }
  append(...k) { for (const x of k) { if (x instanceof El) x.parent = this; this.kids.push(x); } }
  replaceChildren(...k) { this.kids = []; this.text = ''; this.append(...k); }
  remove() { if (this.parent) this.parent.kids = this.parent.kids.filter((x) => x !== this); this.parent = null; }
  addEventListener(ev, fn) { (this.ls[ev] ||= []).push(fn); }
  setAttribute(k, v) { this.attrs[k] = v; if (k === 'style') for (const p of String(v).split(';')) { const [a, b] = p.split(':'); if (b) this.style[a.trim()] = b.trim(); } if (k === 'id') this.id = v; }
  fire(ev) { for (const fn of this.ls[ev] || []) fn({ preventDefault() {}, target: this }); if (ev === 'close') this.onclose?.(); }
  showModal() { if (this.open) throw new Error('InvalidStateError'); this.open = true; }
  close() { if (!this.open) return; this.open = false; setTimeout(() => this.fire('close'), 0); }
  querySelector() { return null; }
  all(tag, out = []) { if (this.tagName === tag) out.push(this); for (const k of this.kids) if (k instanceof El) k.all(tag, out); return out; }
}
const h = (tag, attrs = {}, ...kids) => {
  const el = new El(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (k === 'class') el.className = v; else el.setAttribute(k, v); }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c instanceof El ? c : String(c));
  return el;
};
const mainDlg = new El('dialog');
const body = new El('body');
body.append(mainDlg);
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.location = { origin: 'app://voltcad', href: 'app://voltcad/index.html', search: '', hash: '', protocol: 'app:', pathname: '/index.html' };
globalThis.document = { body, head: new El('head'), getElementById: (id) => (id === 'dlg' ? mainDlg : null), createElement: (tag) => new El(tag), addEventListener() {}, querySelector: () => null };

// ------------------------------------------------------------------ sahte Electron net (GET / HEAD, yönlendirme)
const BODY = Buffer.from('VOLTCAD-KURULUM-' + 'y'.repeat(4000));
const SHA = crypto.createHash('sha256').update(BODY).digest('hex');
const FEED = 'https://updates.example.test/desktop';
const FILE = 'https://github.com/ornek/voltcad/releases/download/v0.9.0/VoltCAD-Viewer-Setup-0.9.0-x64.exe';
const ASSET = 'https://release-assets.githubusercontent.com/x/VoltCAD.exe?sig=1';
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const raw = U.rawPublicKey(crypto, publicKey), kid = U.keyIdOf(crypto, raw);
const DAY = 86400000;
const envelope = (channel, version) => JSON.stringify(U.signEnvelope(crypto, {
  schema: U.MANIFEST_SCHEMA, product: U.PRODUCT, channel, version, released: new Date(Date.now() - DAY).toISOString(), expires: new Date(Date.now() + 9 * DAY).toISOString(), notes: { tr: 'Yenilikler' },
  origins: ['https://release-assets.githubusercontent.com'],
  files: [{ platform: 'win32', arch: 'x64', kind: 'nsis', name: 'VoltCAD-Viewer-Setup-0.9.0-x64.exe', url: FILE, size: BODY.length, sha256: SHA }] }, privateKey, kid));
const routes = {
  [FEED + '/stable.json']: { body: Buffer.from(envelope('stable', '0.9.0')) },
  [FEED + '/beta.json']: { body: Buffer.from(envelope('beta', '0.9.1-beta.1')) },
  [FILE]: { redirect: ASSET },
  [ASSET]: { body: BODY },
};
const netLog = [];
let gate = null; // {method, promise}: gövde bekletme (süren indirme)
const net = {
  request({ url, method }) {
    const req = new EventEmitter();
    let cur = url;
    const step = async () => {
      if (req.aborted) return;
      netLog.push(`${method} ${cur}`);
      const r = routes[cur];
      if (!r) { req.emit('error', new Error('yok')); return; }
      if (r.redirect) { cur = r.redirect; req.emit('redirect', 302, method, cur); return; }
      const res = new EventEmitter(); res.statusCode = 200; res.headers = {};
      req.emit('response', res);
      await new Promise((z) => setImmediate(z));
      if (gate && method === 'GET' && cur === ASSET) await gate;
      if (method !== 'HEAD') res.emit('data', r.body);
      res.emit('end');
    };
    Object.assign(req, { setHeader() {}, write() {}, end: () => setImmediate(step), abort: () => { req.aborted = true; }, followRedirect: () => setImmediate(step) });
    return req;
  },
};

// ------------------------------------------------------------------ masaüstü köprüsü
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-u7a-'));
after(() => fs.rmSync(userData, { recursive: true, force: true }));
const listeners = new Set();
const opened = [], boxes = [];
const svc = createUpdateService({
  crypto, fs, net, dialog: { showMessageBox: async (_w, o) => { boxes.push(o.message); return { response: 0 }; } }, shell: { openPath: async (p) => { opened.push(p); return ''; }, showItemInFolder() {} },
  app: { getVersion: () => '0.8.1', quit() {} }, getWin: () => null, keys: [{ kid, publicKey: raw }], feed: FEED, userData, platform: 'win32', arch: 'x64', env: {},
  allowedUrl: (u) => egress.allowedUrl(u), emit: (ev, data) => { for (const l of listeners) if (l.ev === ev) l.cb(data); },
});
const desktop = {
  isDesktop: true,
  async call(ns, m, p) {
    if (ns === 'update') return svc[m](p || {});
    if (ns === 'egress' && m === 'setAllow') return { patterns: egress.setAllow(p.patterns) };
    if (ns === 'egress' && m === 'fetch') return egress.doRequest(net, p);
    return null;
  },
  on(ns, ev, cb) { if (ns !== 'update') return () => {}; const l = { ev, cb }; listeners.add(l); return () => listeners.delete(l); },
};
globalThis.window = { desktop, addEventListener() {}, removeEventListener() {}, location: globalThis.location };

const { setHost } = await import('../src/ext-api.js');
const toasts = [];
await import('../src/ext/privacy.js');
const { openUpdateDialog } = await import('../src/ext/appupdate.js');
setHost({
  h, toast: (m) => toasts.push(m), app: {}, renderer: {}, editor: {}, $: () => null, confirm: async () => true, project: () => null, saveProject() {},
  modelDoc: { on() {}, items: new Map(), layers: new Map(), blocks: new Map(), layouts: [], order: [] }, doc: { items: new Map() },
  openDlg(build) { // main.js openDlg ile aynı davranış
    mainDlg.replaceChildren();
    return new Promise((resolve) => { const form = h('form'); build(form, resolve, () => mainDlg.close()); mainDlg.append(form); mainDlg.onclose = () => resolve(null); mainDlg.showModal(); });
  },
});

const until = async (fn, what, ms = 4000) => { const t0 = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('beklenen olmadı: ' + what); await new Promise((r) => setTimeout(r, 10)); } };
const button = (root, re) => root.all('button').find((b) => re.test(b.textContent));
const click = (b) => { assert.ok(b && !b.disabled && b.style.display !== 'none', 'düğme etkin ve görünür'); b.fire('click'); };
const gateDlg = (re) => until(() => mainDlg.open && re.test(mainDlg.textContent) && mainDlg, String(re));
const visible = (dlg, re) => button(dlg, re).style.display !== 'none';

test('Denetle → rıza → önizleme → İndir (yönlendirmeli) → Kur: pencere kapı pencerelerini kilitlemez', async () => {
  const dlg = await openUpdateDialog();
  assert.ok(dlg.open);
  assert.equal(mainDlg.open, false, 'güncelleme penceresi ana #dlg\'yi tutmaz');
  click(button(dlg, /denetle/));
  const c = await gateDlg(/Veri gönderme izni/);
  assert.ok(dlg.open, 'güncelleme penceresi açıkken rıza sorulur');
  assert.equal(netLog.length, 0, 'rızadan önce ağ yok');
  click(button(c, /^İzin ver$/));
  click(button(await gateDlg(/Gönderim önizlemesi/), /Gönder/));
  await until(() => visible(dlg, /^İndir$/), 'İndir düğmesi');
  assert.match(dlg.textContent, /Yeni sürüm: 0\.9\.0/);
  assert.match(dlg.textContent, /Yenilikler/);
  assert.equal(netLog.filter((x) => x.includes('github')).length, 0, 'denetim indirme başlatmaz');

  click(button(dlg, /^İndir$/));
  const c2 = await gateDlg(/Veri gönderme izni/); // yeni kökenler: rıza yeniden
  assert.match(c2.textContent, /https:\/\/github\.com/);
  assert.match(c2.textContent, /https:\/\/release-assets\.githubusercontent\.com/, 'yönlendirme kökeni rıza penceresinde');
  click(button(c2, /^İzin ver$/));
  click(button(await gateDlg(/Gönderim önizlemesi/), /Gönder/));
  await until(() => visible(dlg, /^Kur/), 'Kur düğmesi');
  assert.match(dlg.textContent, /0\.9\.0 indirildi/);
  assert.ok(netLog.includes('GET ' + ASSET), 'GitHub biçimi yönlendirme izlenir');

  // pencere kapatılıp açılınca durum korunur
  click(button(dlg, /^Kapat$/));
  assert.equal(body.all('dialog').length, 1);
  assert.equal(listeners.size, 0, 'abonelikler bırakılır');
  const d2 = await openUpdateDialog();
  assert.ok(visible(d2, /^Kur/));
  click(button(d2, /^Kur/));
  await until(() => opened.length === 1, 'kurulum');
  assert.deepEqual(boxes, ['VoltCAD 0.9.0 kurulsun mu?']);
  click(button(d2, /^Kapat$/));
});

test('rıza verilmezse hiçbir istek gitmez; süren indirmede kanal kilitli; kapatılan pencere süren indirmeyi izler', async () => {
  const { consent } = await import('../src/ext/privacy.js');
  consent.revoke('app-update'); svc.discard();
  const n0 = netLog.length;
  const dlg = await openUpdateDialog();
  click(button(dlg, /denetle/));
  click(button(await gateDlg(/Veri gönderme izni/), /^İzin verilmesin$/));
  await until(() => /izin verilmedi/.test(dlg.textContent), 'ret iletisi');
  assert.equal(netLog.length, n0);
  assert.equal(button(dlg, /denetle/).disabled, false);

  const pass = async (n) => { for (let i = 0; i < n; i++) click(button(await gateDlg(i % 2 ? /Gönderim önizlemesi/ : /Veri gönderme izni/), i % 2 ? /Gönder/ : /^İzin ver$/)); };
  click(button(dlg, /denetle/));
  await pass(2);
  await until(() => visible(dlg, /^İndir$/), 'İndir');
  let release; gate = new Promise((r) => { release = r; });
  click(button(dlg, /^İndir$/));
  await pass(2);
  await until(() => svc.status().downloading, 'indirme');
  const sel = dlg.all('select')[0];
  assert.equal(sel.disabled, true);
  assert.throws(() => svc.setChannel({ channel: 'beta' }), (e) => e.code === 'BUSY');
  click(button(dlg, /^Kapat$/));
  const d2 = await openUpdateDialog();
  assert.equal(button(d2, /denetle/).disabled, true, 'yeniden açılan pencere süren indirmeyi gösterir');
  release(); gate = null;
  await until(() => visible(d2, /^Kur/), 'Kur (yeniden açılan pencerede)');
  // kanal değişince eski kanalın dosyası sunulmaz
  const s2 = d2.all('select')[0];
  s2.value = 'beta'; s2.fire('change');
  await until(() => !visible(d2, /^Kur/), 'Kur gizlendi');
  assert.equal(svc.status().downloaded, null);
  assert.equal(fs.existsSync(path.join(userData, 'updates', 'VoltCAD-Viewer-Setup-0.9.0-x64.exe')), false);
  click(button(d2, /^Kapat$/));
});
