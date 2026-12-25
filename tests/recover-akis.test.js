// r6 bozuk-dosya: KURTAR (RECOVER) baştan sona (src/ext/recover.js) — gerçek belge, gerçek okuyucu, sahte pencere
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, setSysvar } from '../src/ext-api.js';
import '../src/ext/filecmds.js';
import { run, kindByName } from '../src/ext/recover.js';
import { auditReport, auditFix } from '../src/block/audit.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { parseDrawing } from '../src/parsecore.js';
import { fuzzLibreDwg } from './fuzz/targets.mjs';

const { lib, consts } = await fuzzLibreDwg();
const open = (u8, name) => { const { log, warn, error } = console; console.log = console.warn = console.error = () => {}; try { return parseDrawing(lib, consts, name, u8.slice().buffer); } finally { Object.assign(console, { log, warn, error }); } };
const src = new CadDocument();
src.addEntities('ç', Array.from({ length: 12 }, (_, i) => ({ type: 'LINE', layer: 'Işık', startPoint: { x: i, y: 0, z: 0 }, endPoint: { x: i, y: 5, z: 0 } })));
const FULL = new TextEncoder().encode(writeDxf2004(src));

function host() {
  const doc = new CadDocument(), toasts = [], opened = [];
  const H = { app: { filePath: 'C:/is/acik.dxf' }, doc, modelDoc: doc, toast: (m) => toasts.push(m), h: () => ({}), openDlg: async () => true,
    tabCore: { async openAny(name, data, path) { opened.push([name, path]); try { doc.load(open(new Uint8Array(data), name), name); } catch (err) { toasts.push(err.message); } } } };
  setHost(H);
  return { doc, toasts, opened };
}

test('başı bozulup içerikten tanınmayan çizim: uzantısına göre onarılır (Aç ile aynı)', async () => {
  const b = FULL.slice(); b.set([1, 2, 0, 3], 0);
  for (const [name, as, path] of [['plan.dxf', 'plan.dxf', 'C:/is/plan.dxf'], ['plan.dxf.bak', 'plan_yedek.dxf', null]]) {
    const A = host(), r = await run({ name, data: b, path: 'C:/is/' + name });
    assert.deepEqual(A.opened, [[as, path]]); assert.equal(A.doc.items.size, 12); assert.ok(A.doc._damaged);
    assert.match(r.lines.join(' '), /atlandı/);
  }
  assert.equal(kindByName('pano.bak'), null); assert.equal(kindByName('pano.DWG'), 'dwg');
});

test('boş, sıfır dolu ve çizim olmayan dosyada neden söylenir; tanınmayan yedek açılmaz', async () => {
  for (const [name, data, re] of [['a.bak', new Uint8Array(0), /0 bayt/], ['a.dwg', new Uint8Array(900), /yalnız sıfırlardan/], ['a.dwg', new TextEncoder().encode('%PDF-1.4'), /tanınan bir çizim değil/], ['a.bak', new TextEncoder().encode('selam'), /tanınan bir çizim değil/]]) {
    const A = host(); assert.equal(await run({ name, data, path: null }), null);
    assert.equal(A.opened.length, 0); assert.match(A.toasts.join(), re);
  }
});

test('FILEDIA = 0: KURTAR yolu komut satırından sorar; göreli yol açık çizimin klasöründen', async () => {
  const asked = [], paths = [], old = globalThis.window;
  globalThis.window = { desktop: { openFile: async () => { paths.push('pencere'); return null; }, openPath: async (p) => { paths.push(p); return { name: 'plan.dxf', data: FULL, path: p }; } } };
  const type = (v) => ({ ask: async (_k, text) => { asked.push(text); if (v == null) throw new Error('Esc'); return v; } });
  const go = async (v) => { registry.actions.recover(type(v)); await new Promise((r) => setTimeout(r, 200)); };
  try {
    setSysvar('FILEDIA', 0);
    const A = host();
    await go('"plan.dxf"'); assert.equal(paths[0], 'C:/is/plan.dxf'); assert.equal(A.doc.items.size, 12); assert.match(asked[0], /yolu/);
    await go('D:/x/plan.dxf'); assert.equal(paths[1], 'D:/x/plan.dxf');
    await go(null); assert.equal(paths.length, 2); // Esc
    await go('~'); assert.equal(paths[2], 'pencere');
    setSysvar('FILEDIA', 1); await go('x'); assert.equal(asked.length, 4); assert.equal(paths[3], 'pencere');
  } finally { setSysvar('FILEDIA', 1); globalThis.window = old; }
});

test('binlerce düzey iç içe blok denetimi düşürmez; sondaki döngü bulunur ve onarılır', () => {
  const d = new CadDocument(), N = 5000, ins = (name) => ({ type: 'INSERT', name, layer: '0', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
  for (let i = 0; i < N; i++) d.blocks.set('B' + i, { name: 'B' + i, basePoint: { x: 0, y: 0, z: 0 }, entities: [ins('B' + (i + 1) % N)] });
  const r = auditReport(d);
  assert.deepEqual(r.blocks.map((x) => [x.code, x.block, x.index]), [['cycle', 'B' + (N - 1), 0]]);
  assert.ok(auditFix(d)); assert.equal(auditReport(d).blocks.filter((x) => x.code === 'cycle').length, 0);
});
