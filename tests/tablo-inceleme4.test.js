// r5/tablo dördüncü inceleme — gerileme testleri: boş hücre dört işlemde 0 sayılmaz, bloklu hücre kopyala / doldur / CSV, başka çizimden
// yapıştırma, temizlenen ölçü alanı, blok içindeki tablonun stil adı, çevrilemeyen nesnelerin bildirilmesi.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, makeHost, h, El } from './_dom.js';
const { body } = installDom();
El.prototype.setSelectionRange = () => {};
const fire0 = El.prototype.fire; // sahte DOM on… özelliklerini çağırmaz
El.prototype.fire = function (ty, o) { const r = fire0.call(this, ty, o); this['on' + ty]?.(r); return r; };
const { setHost, registry: EXT } = await import('../src/ext-api.js');
const { editTable, exportTable } = await import('../src/ext/table.js');
const { CadDocument } = await import('../src/document.js');
const { createDialogs } = await import('../src/ui/dialogs.js');
const { applyTableStyles } = await import('../src/table/hooks.js');
const { cellAt, cellPlain, nRows, newTable, setText, styleTable, defaultTableStyle, fillRange, recalc } = await import('../src/table/model.js');
const { tableInsert } = await import('../src/table/geom.js');
const { buildClip, encodeClip, decodeClip, planPaste, commitPaste } = await import('../src/clipboard/clip.js');
const { acceptOps } = await import('../src/compare.js');
const { installBlock, serializeBlock } = await import('../src/palettes.js');
const { redactDrawing } = await import('../src/privacy/egress.js');

const dlg = new El('dialog'); body.append(dlg);
dlg.showModal = () => { dlg.open = true; }; dlg.close = () => { dlg.open = false; dlg.onclose?.(); };
const D = createDialogs(h, () => dlg), tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
function env() {
  const doc = new CadDocument(), ed = { doc, sel: new Set(), cursor: [0, 0], tol: () => 1, selectionChanged() {}, newEntityProps: () => ({ layer: '0' }), defaultTextHeight: () => 2.5, finishTool() { ed.tool = null; }, run(n) { ed.tool = EXT.tools[n]?.(ed) || null; } };
  const H = makeHost(doc, ed, {}); ed.app = H.app; H.app.textHeight = 2.5;
  Object.assign(H, { openDlg: D.openDlg, renderer: { request() {}, requestOverlay() {} } }); setHost(H);
  return { doc, ed, H };
}
const add = (doc, T) => doc.addEntities('t', [tableInsert(doc, T, [0, 0])])[0];
const ref = () => dlg.querySelector('.ref').textContent, btn = (s) => [...dlg.querySelectorAll('button')].find((b) => b.textContent === s);
const pick = (title, v) => { const s = [...dlg.querySelectorAll('select')].find((x) => x.title === title); s.value = v; s.fire('change'); };
const num = (title, v) => { const s = [...dlg.querySelectorAll('input')].find((x) => x.title === title); s.value = v; s.fire('change'); };
const head = (s, o) => [...dlg.querySelectorAll('th')].find((x) => x.textContent === s).fire('click', o);
const td = (r, c) => [...dlg.querySelectorAll('td')].find((x) => x.dataset.r === String(r) && x.dataset.c === String(c));
const heights = (doc) => [...doc.items.values()].map((it) => doc.blocks.get(it.e.name).entities.filter((x) => x.type === 'MTEXT').map((x) => x.textHeight));
const plainT = (rows, cols) => newTable({ rows, cols, nt: 1, nh: 1 }), txt = (T, r, c) => cellPlain(cellAt(T, r, c));
const withBlock = (doc) => { doc.blocks.set('ROLE', { name: 'ROLE', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 2, y: 2, z: 0 } }] }); return doc; };
const board = () => { const m = new Map(); return { setData: (k, v) => m.set(k, v), getData: (k) => m.get(k) || '' }; };
const sink = () => dlg.querySelector('.sink'), key = (k, o) => sink().fire('keydown', { key: k, ...o });

test('dört işlemde boş ya da tablo dışı hücre #### verir, 0 sayılmaz; SUM, AVERAGE, COUNT boşu atlar', () => {
  const T = plainT(4, 3); setText(T, 0, 0, '6'); setText(T, 1, 0, '4');
  const f = (s) => { setText(T, 3, 2, s); recalc(T); return txt(T, 3, 2); };
  for (const s of ['=A3', '=A1*A3', '=A1+A3', '=-A3', '=(A3)', '=A1+C99', '=SUM(A1:A2)+B1', '=SUM(A1*A3)']) assert.equal(f(s), '####', s);
  // elle: 6 + 4 = 10; ortalama 5; 2 sayı; 6 × 4 = 24
  assert.equal(f('=SUM(A1:A3)'), '10'); assert.equal(f('=AVERAGE(A1:A3)'), '5'); assert.equal(f('=COUNT(A1:A3)'), '2'); assert.equal(f('=SUM(A3,A1)'), '6'); assert.equal(f('=A1*A2'), '24'); assert.equal(f('=IF(A3="",1,A3*2)'), '1');
});

test('doldurma bloklu hücreyi taşır, hedefi silmez', () => {
  const T = plainT(2, 1); T.cells[0][0] = { blk: { name: 'ROLE', k: 2, auto: 0 } }; setText(T, 1, 0, 'eski');
  fillRange(T, { r1: 0, r2: 1, c1: 0, c2: 0 });
  assert.deepEqual(T.cells[1][0], { blk: { name: 'ROLE', k: 2, auto: 0 } });
});

test('yalnız blok içeren hücre kesilip yapıştırılır; bloğu olmayan çizimde bildirilir', async () => {
  const { doc, H } = env(), T = plainT(2, 2), cb = board(); withBlock(doc); T.cells[0][0] = { blk: { name: 'ROLE', k: 1, auto: 1 } };
  const id = add(doc, T), p = editTable(H, id); await tick();
  sink().fire('cut', { clipboardData: cb }); key('ArrowRight'); sink().fire('paste', { clipboardData: cb });
  btn('Tamam').click(); assert.equal(await p, true);
  const R = doc.items.get(id).e._tbl; assert.equal(cellAt(R, 0, 0), null); assert.equal(cellAt(R, 0, 1).blk.name, 'ROLE');

  const b = env(), U = plainT(2, 2); setText(U, 0, 0, 'x');
  const id2 = add(b.doc, U), q = editTable(b.H, id2); await tick();
  key('ArrowRight'); sink().fire('paste', { clipboardData: cb });
  assert.match(dlg.querySelector('.tbl-msg').textContent, /^1 hücredeki blok bu çizimde yok/);
  sink().fire('paste', { clipboardData: { getData: () => '' } }); // boş pano eski kopyayı yapıştırmaz
  btn('Tamam').click(); await q;
  assert.equal(cellAt(b.doc.items.get(id2).e._tbl, 0, 1), null);
});

test('temizlenen satır / sütun ölçüsü alanı eski değeri gösterir, tablo değişmez', async () => {
  const { doc, H } = env(), id = add(doc, plainT(2, 2)), p = editTable(H, id); await tick();
  for (const n of ['Satır yüksekliği', 'Sütun genişliği']) {
    const v = () => [...dlg.querySelectorAll('input')].find((x) => x.title === n).value, old = v();
    num(n, ''); assert.equal(v(), old, n); num(n, '0'); assert.equal(v(), old, n);
  }
  btn('Tamam').click(); assert.equal(await p, false);
});

test('CSV: yazılamayan bloklu hücre bildirilir; kayıttan vazgeçilirse ileti yok', async () => {
  const { H } = env(), T = plainT(2, 2), said = []; T.cells[0][0] = { blk: { name: 'ROLE', k: 1, auto: 1 } }; H.app.message = (s) => said.push(s);
  H.saveBlob = async () => null; await exportTable(H, T); assert.deepEqual(said, []);
  H.saveBlob = async () => 'a.csv'; await exportTable(H, T); assert.match(said[0], /^1 hücredeki blok CSV'ye yazılamaz/);
});

test('stil adı değişince blok içindeki tablo yeni adı izler; geri al / yinele', () => {
  const { doc } = env(), s = structuredClone(styleTable(doc)); s.tbl.Pano = defaultTableStyle('Pano'); doc.tableStyles = s;
  const e = tableInsert(doc, newTable({ rows: 2, cols: 2, style: 'Pano', st: s.tbl.Pano }), [0, 0]);
  doc.blocks.set('ANTET', { name: 'ANTET', basePoint: { x: 0, y: 0, z: 0 }, entities: [e] });
  const { Pano, ...rest } = s.tbl, st = () => doc.blocks.get('ANTET').entities[0]._tbl.style;
  applyTableStyles(doc, { cur: 'Standard', tbl: { ...rest, Yeni: { ...Pano, name: 'Yeni' } } }, 'stil', new Map([['Pano', 'Yeni']]));
  assert.equal(st(), 'Yeni'); doc.undo(); assert.equal(st(), 'Pano'); doc.redo(); assert.equal(st(), 'Yeni');
});

test('TABLOCEVIR: seçimde çevrilemeyen nesneler bildirilir', () => {
  const { doc, ed, H } = env(), said = []; H.app.message = (s) => said.push(s);
  const L = (a, b, c, d) => ({ type: 'LINE', layer: '0', startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 } });
  doc.blocks.set('IZGARA', { name: 'IZGARA', basePoint: { x: 0, y: 0, z: 0 }, entities: [L(0, 0, 20, 0), L(0, -5, 20, -5), L(0, 0, 0, -5), L(10, 0, 10, -5), L(20, 0, 20, -5)] });
  const ids = doc.addEntities('t', [{ type: 'INSERT', layer: '0', name: 'IZGARA', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }, L(0, 0, 1, 1)]);
  ed.sel = new Set(ids); EXT.actions.tableconvert(ed);
  assert.match(said[0], /^1 blok tabloya çevrildi · 1 nesne çevrilemedi$/); assert.ok(doc.items.get(ids[0]).e._tbl);
});

const line = (k) => ({ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: k, y: k, z: 0 } });
const def = (name, k) => ({ name, basePoint: { x: 0, y: 0, z: 0 }, entities: [line(k)] });
/** Hücresinde *U1 bloğu olan tablo */
const anonCell = () => { const doc = new CadDocument(); doc.blocks.set('*U1', def('*U1', 2)); const T = plainT(2, 2); T.cells[0][0] = { blk: { name: '*U1', k: 1, auto: 1 } }; return { doc, id: add(doc, T) }; };
const nested = (doc, e) => doc.blocks.get(e.name).entities.find((x) => x.type === 'INSERT').name;

test('başka çizime yapıştırılan tabloda hücredeki anonim blok yeni adını izler (hedefin aynı adlı bloğu gelmez)', () => {
  const { doc, id } = anonCell(), q = new CadDocument(); q.blocks.set('*U1', def('*U1', 77)); // hedefte aynı adlı başka blok
  commitPaste(q, planPaste(q, decodeClip(encodeClip(buildClip(doc, [id])).text)), [0, 0], 'y');
  const e = [...q.items.values()][0].e, n = e._tbl.cells[0][0].blk.name;
  assert.notEqual(n, '*U1'); assert.equal(n, nested(q, e)); assert.equal(q.blocks.get(n).entities[0].endPoint.x, 2);
});

test('karşılaştırmadan alınan ve paletten eklenen tabloda da hücre bloğu yeni adını izler', () => {
  const { doc, id } = anonCell(), a = new CadDocument(); a.blocks.set('*U1', def('*U1', 77));
  const e = doc.items.get(id).e, ops = JSON.stringify(acceptOps([{ kind: 'removed', status: 'removed', b: { e }, eB: e }], a, doc));
  assert.ok(!ops.includes('"blk":{"name":"*U1"'), ops.slice(0, 300));

  doc.blocks.set('ANTET', { name: 'ANTET', basePoint: { x: 0, y: 0, z: 0 }, entities: [structuredClone(e)] });
  const p = new CadDocument(); p.blocks.set('*U1', def('*U1', 77)); installBlock(p, serializeBlock(doc, 'ANTET'));
  const x = p.blocks.get('ANTET').entities[0]; assert.notEqual(x._tbl.cells[0][0].blk.name, '*U1'); assert.equal(x._tbl.cells[0][0].blk.name, nested(p, x));
});

test('dışarı gönderilen çizimde "metinleri çıkar" tablo hücrelerini ve kaynak kaydını da çıkarır', () => {
  const T = { v: 1, style: 'S', rows: [1], cols: [1], cells: [[{ t: 'GIZLI', blk: { name: 'MUSTERI' } }]] }, e = { type: 'INSERT', layer: 'KAT', name: '*U9', insertionPoint: { x: 1, y: 1, z: 0 }, _tbl: T, _tsrc: { rec: [[8, 'KAT'], [1, 'GIZLI']] } };
  const data = { format: 'voltcad', layers: [{ name: 'KAT' }], entities: [e], blocks: [{ name: 'MUSTERI', entities: [] }, { name: 'B', entities: [structuredClone(e)] }] };
  assert.ok(!JSON.stringify(redactDrawing(data, { stripText: true }).data).includes('GIZLI'));
  const s = JSON.stringify(redactDrawing(data, { stripLayerNames: true }).data); assert.ok(!/KAT|MUSTERI/.test(s), s);
  assert.equal(data.entities[0]._tbl.cells[0][0].t, 'GIZLI', 'girdi değişmez');
});
