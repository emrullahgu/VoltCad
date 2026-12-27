// Ü3.5: masaüstünde pano IPC ile eşzamansız okunur; betik, makro ve LISP belirteçleri okuma bitene kadar beklemelidir
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { CommandEngine, parseScript } from '../src/cmdengine.js';
import { setHost } from '../src/ext-api.js';
import '../src/ext/actrec.js'; // DOM taklidinden önce: tarayıcı zamanlayıcıları kurulmaz
import { buildClip, encodeClip } from '../src/clipboard/clip.js';

let delay = 40, reply = null, reads = 0;
const interval = globalThis.setInterval;
globalThis.setInterval = (...a) => { const h = interval(...a); h.unref(); return h; }; // eklenti yoklamaları süreci açık tutmasın
globalThis.window = globalThis;
globalThis.addEventListener ??= () => {};
globalThis.document = { getElementById: () => null, addEventListener() {} };
globalThis.desktop = { call: (mod, fn) => { assert.deepEqual([mod, fn], ['clipboard', 'read']); reads++; return new Promise((ok, no) => setTimeout(() => (reply instanceof Error ? no(reply) : ok({ text: reply })), delay)); } };
await import('../src/ext/clipboard.js');

const A = new CadDocument();
const src = A.addEntities('x', [{ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: 7, y: 8 }, endPoint: { x: 9, y: 9 } }]);
const TEXT = encodeClip(buildClip(A, src)).text;

function mk() {
  const doc = new CadDocument(), msgs = [];
  const renderer = { canvas: { style: {}, addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [0, 0, 800, 600], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {} };
  const app = { renderer, doc, message: (m, err) => msgs.push([m, !!err]), prompt() {}, onTool() {} };
  const ed = new Editor(app);
  setHost({ app, editor: ed, renderer, doc, modelDoc: doc });
  const eng = new CommandEngine({ doc, editor: ed, app, print() {} });
  return { ed, doc, msgs, script: (s) => eng.run(parseScript(s)) };
}
const ents = (doc) => doc.order.map((id) => doc.items.get(id).e);

test('betik: PASTECLIP / PASTEBLOCK / PASTEORIG ardından gelen belirteçler gecikmeli pano okumasında kaybolmaz', async () => {
  reply = TEXT;
  for (const [cmd, type, at] of [['PASTECLIP 100,100', 'LINE', 100], ['PASTEBLOCK 100,100', 'INSERT', 100], ['PASTEORIG', 'LINE', 7]]) {
    for (delay of [0, 5, 40]) {
      const { ed, doc, msgs, script } = mk();
      await script(`${cmd} CIRCLE 5,5 2\n`);
      const [p, c] = ents(doc);
      assert.equal(doc.items.size, 2, `${cmd} ${delay} ms: ${JSON.stringify(msgs)}`);
      assert.equal(p.type, type); assert.equal((p.startPoint || p.insertionPoint).x, at);
      assert.equal(c.type, 'CIRCLE'); assert.equal(c.radius, 2); assert.equal(c.center.x, 5);
      assert.equal(ed.tool, null); assert.deepEqual(msgs.filter((m) => m[1]), []);
    }
  }
});

test('betik: son belirteç PASTEORIG ise okuma bitmeden dönmez; boş pano ve Esc sıradaki komutu engellemez', async () => {
  delay = 20; reply = TEXT;
  let k = mk(); await k.script('PASTEORIG\n'); assert.equal(k.doc.items.size, 1);
  reply = null;
  k = mk(); await k.script('PASTEORIG CIRCLE 5,5 2\n');
  assert.deepEqual(ents(k.doc).map((e) => e.type), ['CIRCLE']); assert.match(k.msgs.find((m) => m[1])[0], /Kopyalama belleğinde VoltCAD nesnesi yok\. Önce nesne seçip Ctrl\+C ile kopyalayın\./);
  delay = 60; reply = TEXT;
  k = mk(); const run = k.script('PASTEORIG CIRCLE 5,5 2\n');
  setTimeout(() => k.ed.cancel(), 20); await run;
  assert.deepEqual(ents(k.doc).map((e) => e.type), ['CIRCLE'], 'kullanıcı Esc ile okumayı iptal etti');
  await new Promise((r) => setTimeout(r, 60)); assert.equal(k.doc.items.size, 1);
  assert.ok(reads > 0);
});
