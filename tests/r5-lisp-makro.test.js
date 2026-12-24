// Makro çalıştırıcısı (src/ext/palettes.js): *^C^C yineleme, Esc, sonsuz döngü koruması, DIESEL adımı
import test from 'node:test';
import assert from 'node:assert/strict';

const listeners = {};
globalThis.window = globalThis; globalThis.addEventListener = (n, f) => { (listeners[n] ||= []).push(f); }; globalThis.removeEventListener = () => {};
globalThis.document ||= { getElementById: () => null, activeElement: null, addEventListener() {}, createElement: () => ({ style: {}, append() {}, setAttribute() {}, classList: { add() {} } }), head: { append() {} }, body: { append() {} } };
const { world } = await import('./r5-lisp-host.mjs');
const { shortcutApi } = await import('../src/ext/palettes.js');
const { getHost, setHost } = await import('../src/ext-api.js');

function setup() {
  const w = world(), toasts = []; w.renderer.canvas.parentElement = { addEventListener() {} }; w.renderer.request ||= () => {};
  setHost({ ...getHost(), app: w.app, editor: w.editor, renderer: w.renderer, doc: w.doc, modelDoc: w.doc, toast: (m) => toasts.push(m), renderLayers() {} });
  return { ...w, toasts };
}
const tick = (ms) => new Promise((r) => setTimeout(r, ms));

test('*^C^C: komut bitince yeniden başlar, Esc bitirir', async () => {
  const w = setup(); let starts = 0;
  const run = w.editor.run.bind(w.editor); w.editor.run = (c) => { starts++; return run(c); };
  const p = shortcutApi.run('*^C^C_LINE', 'x');
  await tick(120); assert.ok(w.editor.tool, 'LINE etkin'); assert.equal(starts, 1);
  w.editor.cancel(true); await tick(250); assert.equal(starts, 2); assert.ok(w.editor.tool);
  for (const f of listeners.keydown) f({ key: 'Escape' }); w.editor.cancel(true);
  assert.equal(await p, true); await tick(200); assert.equal(starts, 2); assert.equal(w.editor.tool, null);
});

test('girdi istemeyen makro sonsuz yinelenmez; DIESEL sonucu çalışır', async () => {
  const w = setup();
  assert.equal(await shortcutApi.run('*^C^C_ORTHOMODE;0', 'x'), true); assert.match(w.toasts.at(-1), /yinelenmez/);
  assert.equal(await shortcutApi.run("^C^C$M=$(if,$(getvar,orthomode),'_orthomode;0,'_orthomode;1)", 'x'), true, w.toasts.join('|'));
  assert.equal(await w.ev('(getvar "ORTHOMODE")'), '1');
  await shortcutApi.run("^C^C$M=$(if,$(getvar,orthomode),'_orthomode;0,'_orthomode;1)", 'x');
  assert.equal(await w.ev('(getvar "ORTHOMODE")'), '0');
});
