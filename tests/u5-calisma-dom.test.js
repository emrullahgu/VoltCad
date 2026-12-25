// Ü5.2 inceleme düzeltmeleri — art arda açılan pencereler (tek #dlg). Tarayıcıdaki gibi 'close' olayı eşzamansızdır:
// close() open'ı hemen düşürür, olay sonraki görevde gelir ve o sırada ikinci pencere açık olabilir.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as W from '../src/workspace/store.js';
import * as M from '../src/ui/dock/model.js';
import { createDialogs } from '../src/ui/dialogs.js';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const { registry, setHost } = await import('../src/ext-api.js');
const ext = await import('../src/ext/workspace.js');

class El {
  constructor(tag, attrs = {}, kids = []) { this.tag = tag; this.kids = []; this.ls = {}; this.value = ''; this.textContent = ''; Object.assign(this, attrs); this.append(...kids); }
  append(...k) { for (const c of k.flat()) if (c != null && c !== false) { if (typeof c === 'string') this.textContent += c; else this.kids.push(c); } }
  replaceChildren(...k) { this.kids = []; this.append(...k); }
  addEventListener(t, f) { (this.ls[t] ||= []).push(f); }
  focus() {}
  *walk() { for (const c of this.kids) { yield c; yield* c.walk(); } }
  querySelector(s) { assert.equal(s, '[autofocus]'); return [...this.walk()].find((e) => e.autofocus) ?? null; }
}
const h = (tag, attrs, ...kids) => new El(tag, attrs || {}, kids);
let dlg, live, msgs;
const D = createDialogs(h, () => dlg);
const tick = () => new Promise((r) => setTimeout(r, 2));
const find = (tag, text) => [...dlg.walk()].find((e) => e.tag === tag && (text == null || e.textContent === text));
const title = () => (dlg.open ? find('h2').textContent : null);
const click = async (label) => { find('button', label).onclick(); await tick(); };

beforeEach(() => {
  mem.clear(); msgs = []; live = M.defaultLayout();
  dlg = new El('dialog', { open: false });
  dlg.showModal = () => { dlg.open = true; };
  dlg.close = () => { if (!dlg.open) return; dlg.open = false; setTimeout(() => dlg.onclose?.(), 0); };
  const manager = { on: true, rtl: false, get layout() { return live; }, apply: (L) => { live = M.normalizeLayout(L); } };
  const app = { message: (m) => { if (m) msgs.push(m); }, dock: { manager } };
  setHost({ app, editor: { app }, toast() {}, h, openDlg: D.openDlg, confirm: D.confirmDialog });
});

test('openDlg: önceki pencerenin geciken close olayı sonrakini yanıtlamaz; Esc yine null / false verir', async () => {
  const seen = [];
  const p = D.openDlg((f, resolve, close) => { f.append(h('button', { onclick: () => { resolve(1); close(); } }, 'A')); })
    .then((v) => { seen.push(v); return D.confirmDialog('B', '?', 'Evet'); }).then((v) => { seen.push(v); });
  await click('A');
  assert.equal(title(), 'B'); assert.deepEqual(seen, [1], 'onay yanıt bekliyor');
  await click('Evet'); await p; assert.deepEqual(seen, [1, true]);
  const q = D.confirmDialog('C', '?'); dlg.close(); assert.equal(await q, false);
  const r = D.openDlg(() => {}); dlg.close(); assert.equal(await r, null);
});

const saveAs = async (name) => { registry.actions[registry.commands.WSSAVE](); find('input').value = name; await click('Kaydet'); };
const size = () => W.findWs(W.normalizeStore(JSON.parse(mem.get(W.WS_KEY))), 'Test').data.layout.zones.right.size;

test('WSSAVE: var olan ad iki pencereden geçerek değiştirilir; Vazgeç dokunmaz; dişli menüsü aynı yolu kullanır', async () => {
  live.zones.right.size = 401; await saveAs('Test');
  assert.equal(title(), null, 'yeni ad onay istemez'); assert.equal(size(), 401);
  live.zones.right.size = 402; await saveAs('test');
  assert.match([...dlg.walk()].find((e) => e.tag === 'p').textContent, /"Test".*zaten var/); assert.equal(dlg.open, true);
  await click('Vazgeç'); assert.equal(size(), 401); assert.equal(dlg.open, false);
  await saveAs('Test'); await click('Değiştir');
  assert.equal(size(), 402); assert.equal(dlg.open, false); assert.equal(msgs.at(-1), 'Çalışma alanı kaydedildi: Test');
  live.zones.right.size = 403;
  ext.gearMenu().find((x) => x.id === 'ws-save').run(); assert.equal(find('input').value, 'Test', 'geçerli alanın adı önerilir');
  await click('Kaydet'); await click('Değiştir'); assert.equal(size(), 403);
});

test('depolama doluyken yalnız hata söylenir: "kaydedildi", "silindi", "içe aktarıldı" denmez; değişiklik oturumda kalır', async () => {
  await saveAs('Test'); const text = W.exportProfile(W.normalizeStore(JSON.parse(mem.get(W.WS_KEY))), W.makeData(live, {})).replaceAll('"Test"', '"Yeni"');
  const set = globalThis.localStorage.setItem; msgs = [];
  globalThis.localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
  try {
    await saveAs('Dolu'); assert.equal(msgs.length, 1); assert.match(msgs[0], /kaydedilemedi/);
    assert.ok(ext.gearMenu().some((x) => x.label === 'Dolu'), 'oturum boyunca bellekte');
    ext.gearMenu().find((x) => x.label === 'Test').run(); assert.equal(msgs.length, 2); assert.match(msgs[1], /kaydedilemedi/);
    ext.resetWorkspace(); assert.equal(msgs.length, 3); assert.match(msgs[2], /kaydedilemedi/);
    const p = ext.importProfileText(text); await click('İçe aktar'); await p; assert.equal(msgs.length, 4); assert.match(msgs[3], /kaydedilemedi/);
  } finally { globalThis.localStorage.setItem = set; }
  await saveAs('Sonra'); assert.equal(msgs.at(-1), 'Çalışma alanı kaydedildi: Sonra'); // depo yeniden yazılabilir: bellekteki kopya bırakılır
  assert.ok(JSON.parse(mem.get(W.WS_KEY)).items.some((w) => w.name === 'Dolu'));
});

test('WSSETTINGS: pencere açıkken başka sekmede eklenen alanın adı verilemez; o alanın düzeni kaybolmaz', async () => {
  await saveAs('Bir'); const q = El.prototype.querySelector;
  El.prototype.querySelector = function (sel) { return sel === 'input' ? [...this.walk()].find((e) => e.tag === 'input') ?? null : q.call(this, sel); };
  ext.gearMenu().find((x) => x.id === 'ws-settings').run();
  const S = W.normalizeStore(JSON.parse(mem.get(W.WS_KEY))); W.saveAs(S, 'İki', W.makeData(live, {})); mem.set(W.WS_KEY, JSON.stringify(S)); // ikinci sekme
  const box = [...dlg.walk()].find((e) => e.tag === 'input' && e.type === 'text' && e.value === 'Bir');
  box.oninput({ target: { value: 'iki' } }); await click('Tamam');
  assert.equal(dlg.open, true); assert.ok([...dlg.walk()].some((e) => /zaten var/.test(e.textContent)));
  box.oninput({ target: { value: 'Üç' } }); await click('Tamam');
  assert.deepEqual(W.normalizeStore(JSON.parse(mem.get(W.WS_KEY))).items.map((w) => w.name), ['Varsayılan', 'Üç', 'İki']);
  El.prototype.querySelector = q;
});
