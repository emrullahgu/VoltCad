// OSNAP eklentisi + LISP OSMODE sistem değişkeni (inceleme düzeltmeleri için gerileme testleri)
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { Lisp, show } from '../src/lisp.js';
import { CadDocument } from '../src/document.js';

// OSNAP eklentisi gibi `osmode` özelliği tanımlı düzenleyici
function makeHost(mask = 127) {
  const doc = new CadDocument();
  const editor = { currentLayer: '0', currentColor: 256, osnap: true, ortho: false, sel: new Set(), osmode: mask, defaultTextHeight: () => 2.5 };
  const host = { doc, editor, print() {} };
  return { lisp: new Lisp(host), editor };
}
const ev = async (lisp, s) => show(await lisp.evalString(s));

test('OSMODE: (setvar "OSMODE" 0) sonrası (getvar "OSMODE") 0 döner (AutoCAD)', async () => {
  const { lisp, editor } = makeHost(127);
  assert.equal(await ev(lisp, '(getvar "OSMODE")'), '127');
  await ev(lisp, '(setvar "OSMODE" 0)');
  assert.equal(await ev(lisp, '(getvar "OSMODE")'), '0');
  assert.equal(await ev(lisp, '(= (getvar "OSMODE") 0)'), 'T');
  assert.equal(editor.osnap, false);
  assert.equal(editor.osmode, 0);
});

test('OSMODE: kaydet / 0 / geri yükle kalıbı maskeyi korur', async () => {
  const { lisp, editor } = makeHost(127);
  await ev(lisp, '(setq eski (getvar "OSMODE")) (setvar "OSMODE" 0) (setvar "OSMODE" eski)');
  assert.equal(editor.osmode, 127);
  assert.equal(editor.osnap, true);
  assert.equal(await ev(lisp, '(getvar "OSMODE")'), '127');
});

test('OSMODE: 16384 biti yalnızca F3\'ü kapatır, maske korunur', async () => {
  const { lisp, editor } = makeHost(127);
  await ev(lisp, '(setvar "OSMODE" (+ 16384 127))');
  assert.equal(editor.osnap, false);
  assert.equal(editor.osmode, 127);
  assert.equal(await ev(lisp, '(getvar "OSMODE")'), String(127 | 16384));
  await ev(lisp, '(setvar "OSMODE" 16384)');
  assert.equal(editor.osmode, 127);
  await ev(lisp, '(setvar "OSMODE" 131)');
  assert.equal(editor.osnap, true);
  assert.equal(editor.osmode, 131);
});

test('editor.js findSnap: mevcut satırın biçimi korunur (gereksiz diff yok)', () => {
  const src = readFileSync(new URL('../src/editor.js', import.meta.url), 'utf8');
  assert.ok(src.includes('const d = Math.hypot(s.x - x, s.y - y) * (s.k === \'mid\' ? 1.15 : 1);'));
  assert.ok(!src.includes('const d =Math.hypot'));
});
