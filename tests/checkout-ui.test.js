// Dosya kilidi eklentisi (src/ext/checkout.js): durum makinesi — sahte masaüstü köprüsü, sahte DOM ve diyaloglarla
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHost, registry } from '../src/ext-api.js';
import { budget } from './_env.js';

const wait = (ms) => new Promise((r) => setTimeout(r, budget(ms))); // CI yükünde zamanlayıcılara pay (VC_TEST_TIME_FACTOR)

// ---- sahte masaüstü köprüsü (preload API'si) ----
const calls = [];
const locks = new Map(); // yol → 'mine' | {foreign desc} | {stale own}
let fileEventCb = null;
const desktop = {
  isDesktop: true,
  async acquireLock(p, opts) {
    calls.push(['acquire', p, !!opts?.force]);
    const L = locks.get(p);
    if (!L || L === 'mine' || opts?.force) { const prev = L && L !== 'mine' ? L : null; locks.set(p, 'mine'); return { status: 'acquired', info: { user: 'ben' }, desc: 'ben (PC)', tookOver: prev ? {} : null, tookOverDesc: prev ? prev.desc : '' }; }
    if (L === 'error') return { status: 'error', error: 'EACCES' };
    return { status: 'locked', state: L.state, reason: L.reason, own: !!L.own, info: { user: 'ali' }, desc: L.desc };
  },
  async releaseLock(p) { calls.push(['release', p]); if (locks.get(p) === 'mine') { locks.delete(p); return true; } return false; },
  async queryLock(p) { return { status: 'ok', path: p, state: locks.get(p) === 'mine' ? 'mine' : 'none', desc: '' }; },
  async whoHas() { return null; },
  async watchFile(p) { calls.push(['watch', p]); return { ok: true }; },
  async checkFile() { return null; },
  async reloadFile(p) { calls.push(['reload', p]); return true; },
  async openPath() { return null; },
  onExternalChange(cb) { fileEventCb = cb; },
};

// ---- sahte DOM / host ----
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
let badgeEl = null;
const dlgEl = { open: false };
globalThis.window = { desktop };
globalThis.document = {
  getElementById: (id) => ({ stFile: { after: (el) => { badgeEl = el; } }, dlg: dlgEl, busy: { classList: { contains: () => false } } }[id] || null),
  createElement: () => ({}), head: { append() {} },
};
const h = (tag, attrs = {}, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat(), checked: attrs?.checked, className: '', textContent: '' });
const textOf = (n) => (n == null || n === false ? '' : typeof n === 'string' ? n : (n.kids || []).map(textOf).join(' '));
const buttonsOf = (n, out = []) => { if (n && typeof n === 'object') { if (n.tag === 'button') out.push(n); for (const k of n.kids || []) buttonsOf(k, out); } return out; };
const dialogs = [];
let answer = () => null; // (başlık, düğme etiketleri) → tıklanacak etiket
const loadFns = [];
const app = { filePath: null, savePath: null };
const toasts = [];
setHost({
  app, h, toast: (m, e) => toasts.push([m, !!e]),
  modelDoc: { dirty: false, on: (fn) => loadFns.push(fn), items: new Map(), order: [], layers: new Map() },
  editor: { run() {} }, renderer: {},
  confirm: async () => true,
  openDlg: (build) => new Promise((resolve) => {
    const form = { kids: [], append(...k) { this.kids.push(...k); } };
    build(form, resolve, () => {});
    const title = textOf(form.kids[0]);
    const btns = buttonsOf(form);
    dialogs.push({ title, text: textOf(form), buttons: btns.map((b) => textOf(b)) });
    const pick = answer(title, btns.map((b) => textOf(b)));
    const b = btns.find((x) => textOf(x) === pick);
    if (b) b.attrs.onclick(); else resolve(null);
  }),
});
const emitLoad = () => loadFns.forEach((f) => f('load'));
const open = async (p) => { app.filePath = p; app.savePath = null; emitLoad(); await wait(120); };
const since = (n) => calls.slice(n);

await import('../src/ext/checkout.js');
await wait(50);

test('komutlar kayıtlı (AutoCAD adları + Türkçe takma adlar)', () => {
  for (const c of ['DOSYAKILIDI', 'VCKILIT', 'CHECKOUT', 'WHOHAS', 'KIMDE', 'REVERT', 'YENIDENYUKLE', 'DISKFARK', 'VCDIFF']) assert.ok(registry.commands[c], c);
  assert.ok(registry.menu.some((m) => m.kbd === 'DOSYAKILIDI'));
  assert.ok(badgeEl, 'durum çubuğu rozeti eklendi');
});

test('aç → kilit al ve izle; Farklı kaydet → eski kilit bırakılır, yenisi alınır; yeni çizim → bırakılır', async () => {
  let n = calls.length;
  await open('C:\\p\\a.dxf');
  assert.deepEqual(since(n), [['watch', 'C:\\p\\a.dxf'], ['acquire', 'C:\\p\\a.dxf', false]]);
  assert.equal(badgeEl.textContent, 'KİLİT');
  n = calls.length;
  app.savePath = 'C:\\p\\a_rev.dxf';
  await wait(1200); // periyodik denetim
  assert.deepEqual(since(n), [['release', 'C:\\p\\a.dxf'], ['watch', 'C:\\p\\a_rev.dxf'], ['acquire', 'C:\\p\\a_rev.dxf', false]]);
  n = calls.length;
  app.filePath = null; app.savePath = null; emitLoad(); await wait(120);
  assert.deepEqual(since(n), [['release', 'C:\\p\\a_rev.dxf'], ['watch', null]]);
  assert.equal(badgeEl.textContent, '');
});

test('başkasının kilidi: soru → salt okunur; dış değişiklik → yeniden yükle (kilit sorusu tekrarlanmaz)', async () => {
  locks.set('C:\\p\\ortak.dxf', { state: 'foreign', desc: 'ali (SAHA-PC)' });
  answer = (title) => (title === 'Dosya kullanımda' ? 'Salt okunur aç' : title === 'Dosya dışarıda değiştirildi' ? 'Yeniden yükle' : null);
  const d0 = dialogs.length;
  await open('C:\\p\\ortak.dxf');
  await wait(50);
  assert.equal(dialogs[d0].title, 'Dosya kullanımda');
  assert.match(dialogs[d0].text, /ali \(SAHA-PC\)/);
  assert.equal(badgeEl.textContent, 'SALT OKUNUR');
  assert.equal(locks.get('C:\\p\\ortak.dxf').desc, 'ali (SAHA-PC)'); // kilide dokunulmadı
  // dosya dışarıda değişti
  let n = calls.length;
  fileEventCb({ kind: 'changed', path: 'c:/P/ortak.dxf', stat: { mtimeMs: 2, size: 9 }, known: { mtimeMs: 1, size: 5 } });
  await wait(50);
  assert.equal(dialogs.at(-1).title, 'Dosya dışarıda değiştirildi');
  assert.deepEqual(dialogs.at(-1).buttons, ['Benimkini koru', 'Karşılaştır…', 'Yeniden yükle']);
  assert.deepEqual(since(n), [['reload', 'C:\\p\\ortak.dxf']]);
  // ana süreç dosyayı gönderir → main.js açar → yükleme olayı; soru tekrar sorulmaz, izleme onaylanır
  const d1 = dialogs.length;
  n = calls.length;
  emitLoad(); await wait(120);
  assert.deepEqual(since(n), [['watch', 'C:\\p\\ortak.dxf'], ['acquire', 'C:\\p\\ortak.dxf', false]]);
  assert.equal(dialogs.length, d1);
  // aynı dosyayı kullanıcı yeniden açarsa yine sorulur
  await open('C:\\p\\ortak.dxf'); await wait(50);
  assert.equal(dialogs.at(-1).title, 'Dosya kullanımda');
  // başka dosyanın olayı yok sayılır
  const d2 = dialogs.length;
  fileEventCb({ kind: 'changed', path: 'C:\\p\\baska.dxf', stat: null, known: null });
  await wait(50);
  assert.equal(dialogs.length, d2);
});

test('dış değişiklik → benimkini koru: izleme onaylanır; diyalog açıkken soru bekletilir', async () => {
  locks.clear();
  await open('C:\\p\\k.dxf');
  answer = () => 'Benimkini koru';
  dlgEl.open = true; // başka bir pencere açık
  const d0 = dialogs.length, n = calls.length;
  fileEventCb({ kind: 'changed', path: 'C:\\p\\k.dxf', stat: { mtimeMs: 5, size: 1 }, known: { mtimeMs: 1, size: 1 } });
  await wait(100);
  assert.equal(dialogs.length, d0);
  dlgEl.open = false;
  await wait(500);
  assert.equal(dialogs.length, d0 + 1);
  assert.deepEqual(since(n), [['watch', 'C:\\p\\k.dxf']]);
  assert.match(toasts.at(-1)[0], /REVERT/);
});

test('kilit kaybı (devralındı) → salt okunur + "geri al"; bayat kendi kilidi sormadan devralınır; yazılamayan klasör', async () => {
  answer = (title) => (title === 'Dosya kilidi kaybedildi' ? 'Kilidi geri al' : null);
  let n = calls.length;
  locks.set('C:\\p\\k.dxf', { state: 'foreign', desc: 'veli (X)' });
  fileEventCb({ kind: 'lock-lost', path: 'C:\\p\\k.dxf', info: { user: 'veli' }, desc: 'veli (X)' });
  assert.equal(badgeEl.textContent, 'SALT OKUNUR');
  await wait(60);
  assert.equal(dialogs.at(-1).title, 'Dosya kilidi kaybedildi');
  assert.deepEqual(since(n), [['acquire', 'C:\\p\\k.dxf', true]]);
  assert.equal(badgeEl.textContent, 'KİLİT');

  locks.set('C:\\p\\cokmus.dxf', { state: 'stale', reason: 'süreç kapalı', own: true, desc: 'ben (PC)' });
  const d0 = dialogs.length;
  n = calls.length;
  await open('C:\\p\\cokmus.dxf');
  assert.deepEqual(since(n).filter((c) => c[0] === 'acquire'), [['acquire', 'C:\\p\\cokmus.dxf', false], ['acquire', 'C:\\p\\cokmus.dxf', true]]);
  assert.equal(dialogs.length, d0);
  assert.match(toasts.at(-1)[0], /bayat kilit kaldırıldı/);

  locks.set('C:\\p\\salt.dxf', 'error');
  await open('C:\\p\\salt.dxf');
  assert.equal(badgeEl.textContent, 'KİLİTSİZ');
  assert.match(toasts.at(-1)[0], /EACCES/);
});

test('art arda açılan dosyalar: kilidi alınmadan arka plana geçen sekme kilitlenir ve izlenir; diskte değişince haber verilir, dönüşte sorulur', async () => {
  const D = globalThis.window.desktop, st = registry.docStates.find((x) => x.key === 'checkout'), old = D.watchFile; let back = [];
  D.watchFile = async (p, o) => { if (o?.background) { back = o.background; return { ok: true }; } return { ok: true, stat: { mtimeMs: 9, size: 9 } }; };
  try {
    app.filePath = 'C:\\p\\hizli.dxf'; app.savePath = null; emitLoad(); // sync daha çalışmadı
    const a = st.save({});
    app.filePath = 'C:\\p\\son.dxf'; st.restore({}, undefined); emitLoad(); await wait(250);
    assert.equal(locks.get('C:\\p\\hizli.dxf'), 'mine'); assert.equal(a.mode, 'held'); assert.deepEqual(back, ['C:\\p\\hizli.dxf']);
    const n = toasts.length, d = dialogs.length;
    fileEventCb({ kind: 'changed', path: 'C:\\p\\hizli.dxf', stat: { mtimeMs: 9, size: 9 }, known: { mtimeMs: 1, size: 1 } }); await wait(60);
    assert.match(toasts.at(-1)[0], /hizli\.dxf diskte değişti/); assert.equal(toasts.length, n + 1); assert.equal(dialogs.length, d);
    assert.equal(registry.changedOnDisk('c:/p/HIZLI.dxf'), true);
    const b = st.save({}); app.filePath = 'C:\\p\\hizli.dxf'; st.restore({}, a); await wait(300);
    assert.equal(dialogs.length, d + 1); assert.match(dialogs.at(-1).title, /diskte değiş|değişti/);
    assert.equal(registry.changedOnDisk('C:\\p\\hizli.dxf'), false);
    st.forget(b); await wait(20); assert.equal(locks.has('C:\\p\\son.dxf'), false, 'kapanan sekmenin kilidi bırakılır'); assert.deepEqual(back, []);
  } finally { D.watchFile = old; }
});

test('tercih: kilit kapalıyken kilit alınmaz, izleme sürer; PNG gibi türler hiç izlenmez', async () => {
  // tercih DOSYAKILIDI penceresinden değişir: "Açtığım çizimleri kilitle" kutusu kaldırılıp "Kapat"
  await open('C:\\p\\t.dxf');
  // pencereyi aç ve kilit kutusunu kaldır
  const H = (await import('../src/ext-api.js')).getHost();
  const realDlg = H.openDlg;
  H.openDlg = (build) => new Promise((resolve) => {
    const form = { kids: [], append(...k) { this.kids.push(...k); } };
    build(form, resolve, () => {});
    const inputs = []; const walk = (x) => { if (x && typeof x === 'object') { if (x.tag === 'input') inputs.push(x); (x.kids || []).forEach(walk); } }; walk(form);
    inputs[0].checked = false; // "Açtığım çizimleri kilitle"
    buttonsOf(form).find((b) => textOf(b) === 'Kapat').attrs.onclick();
  });
  const n = calls.length;
  registry.actions.checkoutdlg();
  await wait(60);
  H.openDlg = realDlg;
  assert.deepEqual(since(n), [['release', 'C:\\p\\t.dxf']]);
  assert.equal(JSON.parse(store.get('voltcad.checkout')).lock, false);
  const m = calls.length;
  await open('C:\\p\\u.dxf');
  assert.deepEqual(since(m), [['watch', 'C:\\p\\u.dxf']]);
  const k = calls.length;
  await open('C:\\p\\resim.png');
  assert.deepEqual(since(k), [['watch', null]]);
});

test('soru açıkken başka pencere (#dlg) yerini alırsa kuyruk kilitlenmez: soru sonra yeniden sorulur', async () => {
  await open('C:\\p\\r.dxf');
  const H = (await import('../src/ext-api.js')).getHost();
  const realDlg = H.openDlg;
  // main.js openDlg gibi: form #dlg'ye eklenir; başka openDlg (ör. confirmDiscard) içeriği ve onclose'u değiştirir →
  // önceki söz hiç çözülmez, formu belgeden ayrılır
  let replacedForm = null;
  H.openDlg = (build) => new Promise((resolve) => {
    const form = { kids: [], isConnected: true, append(...k) { this.kids.push(...k); } };
    build(form, resolve, () => {});
    replacedForm = form; dialogs.push({ title: textOf(form.kids[0]), text: textOf(form), buttons: [] });
  });
  const d0 = dialogs.length, n = calls.length;
  const ev = { kind: 'changed', path: 'C:\\p\\r.dxf', stat: { mtimeMs: 5, size: 1 }, known: { mtimeMs: 1, size: 1 } };
  fileEventCb(ev);
  await wait(50);
  assert.equal(dialogs.length, d0 + 1);
  assert.equal(dialogs.at(-1).title, 'Dosya dışarıda değiştirildi');
  H.openDlg = realDlg;
  replacedForm.isConnected = false; // başka pencere açıldı ve kapandı
  answer = (title) => (title === 'Dosya dışarıda değiştirildi' ? 'Benimkini koru' : null);
  await wait(900);
  // yarıda kalan soru yanıt sayılmadı (izleme onaylanmadı), yeniden soruldu ve bu kez yanıtlandı
  assert.equal(dialogs.length, d0 + 2);
  assert.equal(dialogs.at(-1).title, 'Dosya dışarıda değiştirildi');
  assert.deepEqual(since(n), [['watch', 'C:\\p\\r.dxf']]);
  // sonraki dış değişiklikler de sorulur (prompting takılı kalmadı)
  fileEventCb({ ...ev, stat: { mtimeMs: 9, size: 2 } });
  await wait(100);
  assert.equal(dialogs.length, d0 + 3);
});

test('Ü5.9 sekmeye dönüş: arka plandayken değişen dosyada fileReady soru yanıtlanana kadar kaydetmeye izin vermez', async () => {
  const st = registry.docStates.find((x) => x.key === 'checkout'), stat0 = { mtimeMs: 1, size: 1 }, D = globalThis.window.desktop;
  const old = [D.checkFile, D.watchFile]; let release;
  answer = () => null;
  await open('C:/is/donus.dxf');
  D.checkFile = async () => ({ path: 'C:/is/donus.dxf', known: stat0 });
  D.watchFile = (p) => new Promise((r) => { release = () => r({ ok: true, path: p, stat: { mtimeMs: 99, size: 5 } }); });
  try {
    const saved = st.save({}); await wait(5);
    st.restore({}, saved); await wait(5);
    dlgEl.open = true; // başka pencere açıkken soru kuyrukta bekler
    const p = registry.fileReady(); release(); assert.equal(await p, false);
    [D.checkFile, D.watchFile] = old; dlgEl.open = false; await wait(700);
    assert.equal(await registry.fileReady(), true, 'yanıtlandı');
  } finally { [D.checkFile, D.watchFile] = old; dlgEl.open = false; }
});

test('DISKFARK: gömülü resimli (.zip) .vcad de karşılaştırılır; dosyadaki eklenti verisi etkin çizime uygulanmaz', async () => {
  const { encodeVcad } = await import('../src/vcadfile.js'), { CadDocument } = await import('../src/document.js');
  const D = globalThis.window.desktop, old = D.openPath, o = new CadDocument().toNative(); let kanca = 0;
  o.entities = [{ type: 'IMAGE', layer: '0', _src: 'data:image/png;base64,iVBORw0KGgo=', insertionPoint: { x: 0, y: 0 } }];
  const data = encodeVcad(o).data; assert.equal(String.fromCharCode(data[0], data[1]), 'PK');
  const hook = { key: 'deneme', save: () => undefined, load: () => { kanca++; } }; registry.nativeHooks.push(hook);
  answer = () => null; await open('C:\\p\\resimli.vcad');
  D.openPath = async (p) => ({ name: 'resimli.vcad', path: p, data: data.slice().buffer });
  const n = dialogs.length;
  try { registry.actions.checkoutdiff(); await wait(400); } finally { D.openPath = old; registry.nativeHooks.splice(registry.nativeHooks.indexOf(hook), 1); }
  assert.match(dialogs[n]?.title || toasts.at(-1)[0], /karşılaştırma/); assert.equal(kanca, 0);
});
