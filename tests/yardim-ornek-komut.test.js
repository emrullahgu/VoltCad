// Yardım rehberi ve bilinmeyen AutoCAD komutları, BÜTÜN eklentiler yüklüyken ve gerçek komut satırı akışıyla (yaz → öneri → Enter).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installDom, El } from './_minidom.js';
import { CadDocument } from '../src/document.js';
import { COMMANDS, Editor } from '../src/editor.js';
import { registry, setHost } from '../src/ext-api.js';
import { TRANSPARENT } from '../src/cmdline/transparent.js';

const EXT = new URL('../src/ext/', import.meta.url);
const { body } = installDom(); // cmdline.js belgenin varlığına yüklenirken bakar; öteki eklentiler DOM'suz yüklenir
document.head = new El('head');
const { api } = await import('../src/ext/cmdline.js');
{
  const { document: d, window: w } = globalThis; delete globalThis.document; delete globalThis.window;
  for (const f of fs.readdirSync(EXT).filter((x) => x.endsWith('.js'))) await import(new URL(f, EXT));
  globalThis.document = d; globalThis.window = w;
}
const { acadPage } = await import('../src/help/acad.js');
const known = (c) => !!(COMMANDS[c] || registry.commands[c]);

const form = new El('form'), input = new El('input');
form.id = 'cmdForm'; input.id = 'cmdInput'; form.append(input); body.append(form);
input.setSelectionRange = function sel(a, b) { this.selectionStart = a; this.selectionEnd = b; };
const said = [], say = (m) => said.push(m), doc = new CadDocument();
const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, request() {}, requestOverlay() {} };
const app = { renderer, doc, message: say, prompt() {}, onTool() {} };
const editor = new Editor(app);
const H = { h: (tag) => new El(tag), app, editor, doc, modelDoc: doc, renderer, toast: say, menu: [], openDlg: () => null };
registry.inits = registry.inits.filter((fn) => /wrapRun/.test(String(fn))); // yalnız komut satırı bağlanır
setHost(H);
const ran = []; { const r = editor.run; editor.run = (c) => { ran.push(c); return r(c); }; }
/** Yazar, Enter'a basar; { sent: çalıştırılan metin, msg: son ileti } */
const type = (s) => {
  editor.cancel?.(true); said.length = 0; ran.length = 0;
  input.value = s; input.setSelectionRange(s.length, s.length); input.fire('input', { inputType: 'insertText' });
  if (api.accept()) editor.run(input.value);
  const r = { sent: ran.at(-1), msg: said.at(-1) }; editor.cancel?.(true); return r;
};

test('AutoCAD rehberi: belge ve pencere, var olan komutu "karşılığı yok" ya da "adı farklı" diye göstermez', () => {
  const page = fs.readFileSync(new URL('../docs/features/autocadden-gelenler.md', import.meta.url), 'utf8'), now = acadPage(known);
  const listed = /Karşılığı olmayanlardan sık kullanılanlar: ([^.]+)\./.exec(page)[1].split(', ');
  assert.deepEqual(listed, now.missing);
  const rows = [...page.matchAll(/^\| ([A-Z][A-Z, ]+) \| ([^|]+) \|/gm)].filter((m) => m[1] !== 'AutoCAD');
  assert.deepEqual(rows.map((m) => m[1]), now.rows.map(([a]) => a).filter((a) => !a.includes('(')));
  for (const m of rows) { for (const c of m[1].split(', ')) assert.ok(!known(c), c); for (const c of m[2].split(', ')) assert.ok(known(c), c); }
});
test('komut satırı: VoltCAD\'de olmayan AutoCAD komutu yazılıp Enter\'a basılınca benzer adlı komut çalışmaz, karşılığı söylenir', () => {
  // önceden: MLINE → DIMLINEAR, RENDER → RENDERCAM (sahneye kamera ekler), RR → ARRAY, TOLERANCE → SKTOLERANCE
  for (const s of ['MLINE', 'mline', '_MLINE', 'ML']) { const r = type(s); assert.equal(r.sent, s); assert.match(r.msg, /"MLINE"\. MLINE yerine PLINE, OFFSET kullanın/); }
  for (const s of ['RENDER', 'RR', 'TOLERANCE', 'TOL', 'DL', 'SOLIDEDIT']) { const r = type(s); assert.equal(r.sent, s); assert.match(r.msg, /karşılığı yoktur/); }
});
test('komut satırı: gerçek komut, yazım düzeltmesi ve tamamlama değişmez; liste elle seçilince seçilen çalışır', () => {
  assert.equal(type('L').sent, 'L'); assert.equal(type('CIRLCE').sent, 'CIRCLE'); assert.equal(type('LAYOUTN').sent, 'LAYOUTNEW');
  assert.match(type('QWXZKJ').msg, /"QWXZKJ"\. Yardım için F1'e basın/);
  input.value = 'MLINE'; input.setSelectionRange(5, 5); input.fire('input', { inputType: 'insertText' });
  const pick = api.state().items[0].text; assert.ok(api.keydown({ key: 'Tab', preventDefault() {} })); assert.ok(api.accept()); assert.equal(input.value, pick);
  app.aliases = { ML: 'PLINE' }; assert.equal(type('ML').msg, undefined); app.aliases = {}; // kullanıcının kendi kısaltması
});
test('komut satırı: görüntüleyicide (yardım penceresi yok) ileti eksiz kalır', () => {
  const keep = registry.unknownAdvice; delete registry.unknownAdvice;
  try { assert.equal(type('QWXZKJ').msg, 'Bilinmeyen komut: "QWXZKJ"'); } finally { registry.unknownAdvice = keep; }
});
test("'? süren komutu iptal etmez, yardım penceresini açar", () => {
  let opened = 0; H.openDlg = () => { opened++; return null; };
  editor.run('line'); const tool = editor.tool; assert.ok(tool);
  editor.input("'?"); assert.equal(opened, 1); assert.equal(editor.tool, tool);
  editor.cancel(true); assert.ok(TRANSPARENT.has('help'));
});
