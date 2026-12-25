// Bul ve değiştir penceresi: başlıktan sürükleme bitince / iptal olunca / pencere kapanınca dinleyici kalmaz
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, El } from './_bosdeger.js';
import { openFindDialog } from '../src/text/findui.js';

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
