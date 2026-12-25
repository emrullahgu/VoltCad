// Bul ve değiştir penceresi: başlıktan sürükleme bitince / iptal olunca / pencere kapanınca dinleyici kalmaz
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, El } from './_bosdeger.js';
import { openFindDialog } from '../src/text/findui.js';
import { _test as Q } from '../src/ext/gripsqp.js';

test('Bul ve değiştir: sürüklerken kapatılırsa ya da pointercancel gelirse pencere dinleyicisi kalmaz', () => {
  const H = kur(), ls = {}; El.prototype.releasePointerCapture ||= () => {};
  Object.assign(globalThis.window, { addEventListener: (k, f) => { (ls[k] ||= new Set()).add(f); }, removeEventListener: (k, f) => { ls[k]?.delete(f); } });
  const n = () => Object.values(ls).reduce((s, x) => s + x.size, 0);
  const ac = () => { const b = openFindDialog(H); return { b, head: b.children[0], kapat: b.querySelectorAll('button')[0] }; };
  let d = ac(); const bas = n();
  d.head.fire('pointerdown', { clientX: 5, clientY: 5 }); assert.ok(n() > bas); d.kapat.click(); assert.equal(n(), bas, 'kapatınca');
  d = ac(); d.head.fire('pointerdown', { clientX: 5, clientY: 5 }); for (const f of [...(ls.pointercancel || [])]) f({}); assert.equal(n(), bas, 'pointercancel'); d.kapat.click();
  d = ac(); d.head.fire('pointerdown', { clientX: 5, clientY: 5 }); d.head.fire('pointerdown', { clientX: 5, clientY: 5 }); for (const f of [...ls.pointerup]) f({}); assert.equal(n(), bas, 'çift basış'); d.kapat.click();
});

test('Hızlı özellikler: sürükleme pointercancel, odak kaybı ya da panel gizlenince biter; başka parmak paneli taşımaz', () => {
  const H = kur(), ls = {}, wrap = new El('div'); wrap.id = 'canvasWrap'; Object.defineProperties(wrap, { clientWidth: { value: 800 }, clientHeight: { value: 600 } }); document.body.append(wrap);
  Object.assign(globalThis.window, { addEventListener: (k, f) => { (ls[k] ||= new Set()).add(f); }, removeEventListener: (k, f) => { ls[k]?.delete(f); } });
  const n = () => Object.values(ls).reduce((s, x) => s + x.size, 0), yolla = (k, e) => { for (const f of [...(ls[k] || [])]) f(e); };
  const head = new El('div'); Q.qp.el = new El('div'); Object.defineProperties(Q.qp.el, { offsetLeft: { value: 10 }, offsetTop: { value: 10 } }); head.closest = () => null; Q.dragBy(head, H);
  const bas = () => head.fire('pointerdown', { clientX: 0, clientY: 0, pointerId: 1, target: head });
  for (const son of ['pointercancel', 'blur', 'pointerup']) { bas(); assert.ok(n() > 0); yolla(son, { pointerId: 1 }); assert.equal(n(), 0, son); }
  bas(); yolla('pointermove', { pointerId: 2, clientX: 90, clientY: 0 }); assert.notEqual(Q.qp.el.style.left, '100px'); yolla('pointermove', { pointerId: 1, clientX: 50, clientY: 0 }); assert.equal(Q.qp.el.style.left, '60px');
  Q.qpHide(); assert.equal(n(), 0, 'gizlenince');
});
