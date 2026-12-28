// rc.7 paket denemesi, hesap pencereleri: binlik noktalı sayı, pencerenin arkasında kalan bildirim, kuplajlı besleme, sigorta adı, hakediş, metraj
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installNumberInput } from '../src/ui/numinput.js';
import { raiseToast, watchToast } from '../src/ui/toasttop.js';
import { setLang } from '../src/i18n.js';

/** Chromium sayı kutusunun davranışı: tek ayraç kabul eder, value her zaman noktalıdır */
function kutu(o = {}) {
  let fn; const say = [], L = {}, olay = [];
  const root = { addEventListener: (k, f) => { fn = f; }, execCommand: (_c, _u, s) => { if (el.sec) { el.ham = ''; el.sec = false; } ekle(s); } };
  const el = { type: 'number', max: '', ham: '', sec: false, ...o, get value() { return this.ham.replace(',', '.').replace(/\.$/, ''); }, set value(v) { this.ham = String(v); }, select() { this.sec = true; },
    addEventListener: (k, f) => { L[k] = f; }, dispatchEvent: (e) => { olay.push(e.type); return true; } };
  const ekle = (s) => { for (const c of s) if (/\d|-/.test(c) || (/[.,]/.test(c) && !/[.,]/.test(el.ham))) el.ham += c; };
  const girdi = (data) => { let iptal = false; fn({ target: el, data, preventDefault: () => { iptal = true; } }); if (!iptal) ekle(data); };
  installNumberInput(root, {}, (m) => say.push(m));
  return { el, say, olay, yaz: (s) => { for (const c of s) girdi(c); }, yapistir: girdi, cik: () => { const f = L.change; delete L.change; f?.({ target: el }); return +el.value; } };
}
const oku = (s, o, tek) => { const k = kutu(o); if (tek) k.yapistir(s); else k.yaz(s); return [k.cik(), k.say.length]; };

test('sayı kutusu: binlik noktayla yazılan sayı 1000 kat küçülmez; yorum söylenir', () => {
  for (const tek of [false, true]) {
    assert.deepEqual(oku('1.600', {}, tek), [1600, 1]); assert.deepEqual(oku('1.250,5', {}, tek), [1250.5, 0]); assert.deepEqual(oku('1.250.000', {}, tek), [1250000, 0]);
    assert.deepEqual(oku('1,75', {}, tek), [1.75, 0]); assert.deepEqual(oku('1.75', {}, tek), [1.75, 0]); assert.deepEqual(oku('0.125', {}, tek), [0.125, 0]);
    assert.deepEqual(oku('1,600', {}, tek), [1.6, 0], 'virgül her zaman ondalık'); assert.deepEqual(oku('1.6005', {}, tek), [1.6005, 0]); assert.deepEqual(oku('0', {}, tek), [0, 0]);
    assert.deepEqual(oku('1.000', { max: '1' }, tek), [1, 0], 'üst sınır binliği dışlar (cos φ)');
  }
  assert.deepEqual(oku('1,250.5', {}, true), [1250.5, 0]);
  const k = kutu(); k.yaz('1.600'); k.cik(); assert.deepEqual(k.olay, ['input'], 'yazarken yapılan hesap yenilenir'); assert.match(k.say[0], /1\.600.*1600.*1,6/);
  try {
    setLang('en', { persist: false }); assert.deepEqual(oku('1,600'), [1600, 1]); assert.deepEqual(oku('1,250.5'), [1250.5, 0]); assert.deepEqual(oku('1.600'), [1.6, 0]);
    setLang('fr', { persist: false }); assert.deepEqual(oku('1.600'), [1.6, 0], 'Fransızcada nokta binlik değildir');
  } finally { setLang('tr', { persist: false }); }
});

test('bildirim açık pencerenin üstünde: üst katmana alınır, pencere yokken yerinde kalır', () => {
  const log = []; let acik = false, dinle;
  const doc = { querySelector: () => (acik ? {} : null), addEventListener: (k, f, c) => { assert.deepEqual([k, c], ['toggle', true]); dinle = f; } };
  const el = { a: {}, on: false, hasAttribute(k) { return k in this.a; }, removeAttribute(k) { delete this.a[k]; log.push('-'); }, setAttribute(k, v) { this.a[k] = v; }, showPopover() { assert.equal(this.a.popover, 'manual'); log.push('+'); }, classList: { contains: () => el.on } };
  raiseToast(el, doc); assert.deepEqual(log, []);
  acik = true; raiseToast(el, doc); raiseToast(el, doc); assert.deepEqual(log, ['+', '-', '+'], 'her ileti en üste');
  watchToast(el, doc); dinle({ newState: 'open', target: { tagName: 'DIALOG' } }); assert.equal(log.length, 3, 'ekranda ileti yok');
  el.on = true; dinle({ newState: 'open', target: { tagName: 'DIALOG' } }); assert.equal(log.length, 5);
  acik = false; raiseToast(el, doc); assert.equal('popover' in el.a, false);
});
