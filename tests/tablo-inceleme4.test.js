// r5/tablo dördüncü inceleme — boş hücrenin 0 sayılması, RENAME / pano / WBLOCK / PURGE'da hücre modelinin adları, atlananların bildirilmesi, bloklu hücre
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, makeHost, h, El } from './_dom.js';
const { body } = installDom();
El.prototype.setSelectionRange = () => {}; El.prototype.setRangeText = () => {};
const fire0 = El.prototype.fire; // sahte DOM on… özelliklerini çağırmaz
El.prototype.fire = function (ty, o) { const r = fire0.call(this, ty, o); this['on' + ty]?.(r); return r; };
document.createElementNS = (_, t) => new El(t);
const { setHost, registry: EXT, getSysvar, setSysvar } = await import('../src/ext-api.js');
await import('../src/ext/table.js');
const { CadDocument } = await import('../src/document.js');
const { createDialogs } = await import('../src/ui/dialogs.js');
const { editTable, pasteTable, buildTable, tableLike } = await import('../src/ext/table.js');
const { cellAt, cellPlain, nRows, nCols, newTable, setText, styleTable } = await import('../src/table/model.js');
const { tableInsert } = await import('../src/table/geom.js');
const { editTextEntity } = await import('../src/ext/textedit.js');

const dlg = new El('dialog'); body.append(dlg);
dlg.showModal = () => { dlg.open = true; }; dlg.close = () => { dlg.open = false; dlg.onclose?.(); };
const D = createDialogs(h, () => dlg);
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
function env() {
  const doc = new CadDocument(), runs = [], saved = [];
  const ed = { doc, sel: new Set(), app: null, cursor: [0, 0], tol: () => 1, selectionChanged() {}, newEntityProps: () => ({ layer: '0' }), defaultTextHeight: () => 2.5, finishTool(m) { ed.tool = null; ed.done = m; },
    hitTest: (x, y, tol, f) => [...doc.items.values()].find((it) => f(it))?.id ?? null, run(n) { runs.push(n); const N = EXT.commands[n] || n; ed.tool = EXT.tools[N]?.(ed) || null; if (!ed.tool) return EXT.actions[N]?.(ed, ed.app); } };
  const H = makeHost(doc, ed, {}); ed.app = H.app;
  Object.assign(H, { openDlg: D.openDlg, saveBlob: (...a) => { saved.push(a); return true; }, renderer: { request() {}, requestOverlay() {} } });
  setHost(H);
  return { doc, ed, H, runs, saved };
}
const add = (doc, T) => doc.addEntities('t', [tableInsert(doc, T, [0, 0])])[0];
const sink = () => dlg.querySelector('.sink'), box = () => dlg.querySelector('.tbl-edit').querySelector('textarea');
const btn = (s) => [...dlg.querySelectorAll('button')].find((b) => b.textContent === s), sel = (title) => [...dlg.querySelectorAll('select')].find((s) => s.title === title);
const key = (k, o) => sink().fire('keydown', { key: k, ...o });
const type = (s) => { sink().value = s; sink().fire('input'); box().value = s; box().fire('keydown', { key: 'Enter' }); };
const choose = (title, v) => { const s = sel(title); assert.ok(s, title); s.value = v; s.fire('change'); };

const { recalc, setFormat, fillRange, sanitizeTable } = await import('../src/table/model.js');
const { renameBatch } = await import('../src/block/rename.js');
const { applyTableStyles } = await import('../src/table/hooks.js');
const { buildClip, encodeClip, decodeClip, planPaste, commitPaste } = await import('../src/clipboard/clip.js');
const { wblockNative } = await import('../src/block/wblock.js');
const { purgePreview } = await import('../src/block/purge.js');
const { contentHash } = await import('../src/dxfident.js');
await import('../src/ext/vcad2.js');

const P = (x, y) => ({ x, y, z: 0 }), line = (a, b, o = {}) => ({ type: 'LINE', layer: '0', startPoint: a, endPoint: b, ...o });
const block = (doc, name, x) => doc.blocks.set(name, { name, basePoint: P(0, 0), entities: [line(P(0, 0), P(x, 3))] });
const plain = (rows, cols) => newTable({ rows, cols, nt: 1, nh: 1 });
const last = (doc) => [...doc.items.values()].at(-1);
/** Tablonun çizimindeki blok eklemesi */
const drawn = (doc, it) => doc.blocks.get(it.e.name).entities.find((e) => e.type === 'INSERT')?.name;
const txt = (T, r, c) => cellPlain(cellAt(T, r, c));

test('formül: işlemdeki boş ya da tabloda olmayan hücre 0 sayılmaz, #### verir; SUM / AVERAGE / COUNT boşu atlar', () => {
  const val = (f) => { const T = plain(4, 3); setText(T, 0, 0, '5'); setText(T, 3, 2, f); recalc(T); return txt(T, 3, 2); };
  for (const f of ['=A1+B1', '=B1', '=A1*B1', '=-B1', '=B1^2', '=SUM(A1+B1)', '=A1+Z99', '=Z99', '=SUM(Z1:Z5)']) assert.equal(val(f), '####', f);
  for (const [f, v] of [['=SUM(A1:B3)', '5'], ['=AVERAGE(A1:B3)', '5'], ['=COUNT(A1:B3)', '1'], ['=SUM(A1,B1)', '5'], ['=IF(B1="",7,B1*2)', '7'], ['=A1*2', '10']]) assert.equal(val(f), v, f);
});

test('RENAME: hücredeki blok ve yazı stili yeni adı izler; sonraki düzenleme bloğu silmez; geri al / yinele', () => {
  const { doc } = env(); block(doc, 'PANO', 8);
  doc.textStyles.set('YAZI', { name: 'YAZI', font: 'arial.ttf', widthFactor: 1 });
  const s = structuredClone(styleTable(doc)); s.tbl.Standard.header.st = 'YAZI'; doc.tableStyles = s;
  const T = plain(2, 2); T.cells[0][0] = { blk: { name: 'PANO', k: 1, auto: 0 } }; setText(T, 0, 1, 'x'); setFormat(T, { r1: 0, r2: 0, c1: 1, c2: 1 }, { st: 'YAZI' });
  const id = add(doc, T), it = () => doc.items.get(id);
  assert.equal(renameBatch({ model: doc }, 'blocks', [['PANO', 'PANO2']]).error, null);
  assert.equal(it().e._tbl.cells[0][0].blk.name, 'PANO2'); assert.equal(drawn(doc, it()), 'PANO2');
  doc.undo(); assert.equal(it().e._tbl.cells[0][0].blk.name, 'PANO'); assert.equal(drawn(doc, it()), 'PANO');
  doc.redo(); assert.equal(drawn(doc, it()), 'PANO2', 'yinele: çizim de yeni blokla');
  renameBatch({ model: doc }, 'textStyles', [['YAZI', 'METIN']]);
  assert.equal(it().e._tbl.cells[0][1].st, 'METIN'); assert.equal(doc.tableStyles.tbl.Standard.header.st, 'METIN');
  doc.modifyIds('düzenle', [id], (e) => { setText(e._tbl, 1, 1, 'yeni'); });
  assert.equal(drawn(doc, it()), 'PANO2'); assert.equal(doc.blocks.get(it().e.name).entities.find((e) => e.text === 'x').styleName, 'METIN');
});

test('RENAME: dosyadan gelen değişmemiş ACAD_TABLE tablo olarak kalır (blok adı ve içerik anahtarı)', () => {
  const { doc } = env(); block(doc, 'PANO', 8);
  const T = plain(1, 2); T.cells[0][0] = { blk: { name: 'PANO', k: 1, auto: 0 } };
  doc.blocks.set('*T1', { name: '*T1', basePoint: P(0, 0), entities: [{ type: 'INSERT', layer: '0', name: 'PANO', insertionPoint: P(1, -5), xScale: 1, yScale: 1, zScale: 1, rotation: 0 }] });
  const e = { ...tableInsert(doc, structuredClone(T), [0, 0]), name: '*T1' }; e._tsrc = { rec: [[0, 'ACAD_TABLE'], [7, 'Standard']], h: 'A1', key: contentHash({ t: e._tbl }), name: '*T1', nid: null };
  const [id] = doc.addEntities('t', [e]), it = () => doc.items.get(id);
  assert.equal(it().e.name, '*T1');
  renameBatch({ model: doc }, 'blocks', [['PANO', 'PANO2']]);
  assert.equal(it().e.name, '*T1'); assert.equal(it().e._tbl.cells[0][0].blk.name, 'PANO2'); assert.equal(it().e._tsrc.key, contentHash({ t: it().e._tbl })); assert.equal(drawn(doc, it()), 'PANO2');
});

test('başka çizime yapıştırma: hücredeki adsız blok, hedefteki aynı adlı başka blokla karışmaz', () => {
  const mk = (x) => { const d = new CadDocument(); d.units = 4; block(d, '*U5', x); const T = plain(2, 2); setText(T, 1, 1, String(x)); T.cells[0][0] = { blk: { name: '*U5', k: 1, auto: 0 } }; add(d, T); return d; };
  const A = mk(7), B = mk(99), clip = decodeClip(encodeClip(buildClip(A, [...A.items.keys()])).text);
  commitPaste(B, planPaste(B, clip), [500, 0], 'y');
  const id = last(B).id, width = () => B.blocks.get(drawn(B, B.items.get(id))).entities[0].endPoint.x;
  assert.equal(width(), 7);
  B.modifyIds('düzenle', [id], (e) => { setText(e._tbl, 1, 1, 'yeni'); });
  assert.equal(width(), 7, 'düzenleyince de kendi bloğu');
});

test('boş hücreye verilen yazı stili kullanılıyor sayılır: PURGE silmez; pano ve WBLOCK taşır', () => {
  const d = new CadDocument(); for (const n of ['Kalin', 'Baslik']) d.textStyles.set(n.toUpperCase(), { name: n, font: 'arial.ttf', widthFactor: 1 });
  const s = structuredClone(styleTable(d)); s.tbl.Standard.title.st = 'Baslik'; d.tableStyles = s;
  const T = plain(2, 2); setText(T, 1, 1, 'q'); setFormat(T, { r1: 0, r2: 0, c1: 0, c2: 0 }, { st: 'Kalin' });
  const id = add(d, T);
  assert.deepEqual(purgePreview(d).purgeable.textStyles, []);
  const names = (L) => L.map((x) => x.name).filter((n) => n !== 'Standard').sort();
  assert.deepEqual(names(buildClip(d, [id]).textStyles), ['Baslik', 'Kalin']);
  assert.deepEqual(names(wblockNative(d, { source: 'objects', ids: [id], base: [0, 0] }).native.textStyles), ['Baslik', 'Kalin']);
});

test('TABLOCEVIR: atlanan nesneler bildirilir; yalnız kilitli katmandakiler seçiliyse nedeni söylenir', () => {
  const { doc, ed, H } = env(), said = []; H.app.message = (s, bad) => said.push([s, !!bad]);
  const grid = (name) => doc.blocks.set(name, { name, basePoint: P(0, 0), entities: [line(P(0, 0), P(20, 0)), line(P(0, -5), P(20, -5)), line(P(0, 0), P(0, -5)), line(P(10, 0), P(10, -5)), line(P(20, 0), P(20, -5))] });
  grid('IZG'); block(doc, 'EGIK', 9); doc.addLayer('KILIT', '#ff0000'); doc.layers.get('KILIT').locked = true;
  const ins = (name, layer = '0') => ({ type: 'INSERT', layer, name, insertionPoint: P(0, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
  const [a, b, c] = doc.addEntities('t', [ins('IZG'), ins('EGIK'), ins('IZG', 'KILIT')]);
  ed.sel = new Set([a, b, c]); ed.run('TABLOCEVIR');
  assert.deepEqual(said.at(-1), ['1 blok tabloya çevrildi · 1 nesne kilitli katmanda, atlandı · 1 nesne tabloya çevrilemedi', true]);
  ed.sel = new Set([c]); ed.run('TABLOCEVIR'); assert.deepEqual(said.at(-1), ['1 nesne kilitli katmanda, atlandı', true]);
  ed.sel = new Set(); ed.run('TABLOCEVIR'); assert.match(said.at(-1)[0], /çevrilebilecek blok yok/);
});

test('TABLESTYLE ad değişikliği blok içindeki tabloyu da izler; geri al / yinele', () => {
  const { doc } = env(), s = structuredClone(styleTable(doc)); s.tbl.Pano = structuredClone(s.tbl.Standard); s.tbl.Pano.name = 'Pano'; doc.tableStyles = s;
  const T = plain(2, 2); T.style = 'Pano'; doc.blocks.set('B', { name: 'B', basePoint: P(0, 0), entities: [tableInsert(doc, T, [0, 0])] });
  const next = structuredClone(s); next.tbl.Yeni = { ...next.tbl.Pano, name: 'Yeni' }; delete next.tbl.Pano;
  applyTableStyles(doc, next, 'x', new Map([['Pano', 'Yeni']]));
  const st = () => doc.blocks.get('B').entities[0]._tbl.style;
  assert.equal(st(), 'Yeni'); doc.undo(); assert.equal(st(), 'Pano'); doc.redo(); assert.equal(st(), 'Yeni');
});

const clipEvent = () => { let s = ''; return { clipboardData: { setData: (_, v) => { s = v; }, getData: () => s }, text: () => s }; };
test('düzenleyici: bloklu hücre kesilip yapıştırılır, doldurulur; bloğu olmayan çizime yapışmaz ve bildirilir', async () => {
  const { doc, H } = env(); block(doc, 'PANO', 8);
  const T = plain(3, 2); T.cells[0][0] = { blk: { name: 'PANO', k: 1, auto: 0 } }; setText(T, 1, 0, 'eski');
  const F = structuredClone(T); fillRange(F, { r1: 0, r2: 2, c1: 0, c2: 0 }); assert.deepEqual(F.cells.map((r) => r[0]?.blk?.name), ['PANO', 'PANO', 'PANO']);
  assert.ok(sanitizeTable(F)); assert.equal(cellAt(F, 1, 0).t, undefined);
  const id = add(doc, T), p = editTable(H, id); await tick();
  const ev = clipEvent(); sink().fire('cut', ev); assert.equal(ev.text(), '[PANO]');
  key('ArrowRight'); sink().fire('paste', ev); btn('Tamam').fire('click'); await p;
  assert.deepEqual(doc.items.get(id).e._tbl.cells[0].map((x) => x?.blk?.name), [undefined, 'PANO']);
  const o = env(), T2 = plain(3, 2); setText(T2, 0, 0, 'kalır'); const id2 = add(o.doc, T2), q = editTable(o.H, id2); await tick();
  sink().fire('paste', ev);
  assert.match(dlg.querySelector('.tbl-msg').textContent, /1 bloklu hücre yapıştırılmadı/);
  key('ArrowDown'); btn('Tamam').fire('click'); await q;
  assert.equal(txt(o.doc.items.get(id2).e._tbl, 0, 0), 'kalır');
});

test('düzenleyici: silinen ya da aşırı büyük satır yüksekliği kutusu eski değerine döner', async () => {
  const { doc, H } = env(), id = add(doc, plain(2, 2)), h0 = doc.items.get(id).e._tbl.rows[0], p = editTable(H, id); await tick();
  const num = () => [...dlg.querySelectorAll('input')].find((i) => i.title === 'Satır yüksekliği');
  for (const v of ['', '0', '1e13']) { const i = num(), was = i.getAttribute?.('value') ?? i.value; i.value = v; i.fire('change'); assert.notEqual(num(), i); assert.equal(num().getAttribute?.('value') ?? num().value, was); }
  btn('Tamam').fire('click'); await p; assert.equal(doc.items.get(id).e._tbl.rows[0], h0);
});
