// Çizim şablonları: src/templates.js (saf) ve src/ext/templates.js (NEW / QNEW / SAVETEMPLATE akışı).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fixtureDoc } from './dwgwrite-fixture.js';
import { parse as parseCad } from './raster-fixture.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { templateKind, readTemplate, parseList, addTemplate, removeTemplate, blankTemplate } from '../src/templates.js';
import { registry, setHost, getHost, getSysvar, setSysvar } from '../src/ext-api.js';
import { Editor } from '../src/editor.js';
import '../src/ext/cmdwrap.js';
import '../src/ext/filecmds.js';
import '../src/ext/templates.js';

const enc = (s) => new TextEncoder().encode(s);
const parse = async (name, buf) => ({ db: parseCad(new Uint8Array(buf), name) });
const DWG = new Uint8Array(fs.readFileSync(new URL('../samples/example_2018.dwg', import.meta.url)));
const DXF = enc(writeDxf2004(fixtureDoc(), { version: 'AC1032' }));
const VCAD = encodeVcad(fixtureDoc().toNative({ app: 'VoltCAD' })).data;

test('şablon türü içerikten okunur; DWT (DWG), DXF ve VCAD açılır, listedeki veri tüketilmez', async () => {
  assert.equal(templateKind(DWG), 'dwg'); assert.equal(templateKind(DXF), 'dxf'); assert.equal(templateKind(VCAD), 'vcad'); assert.equal(templateKind('\ufeff {"format":"voltcad"}'), 'vcad');
  const detach = async (name, buf) => { const r = await parse(name, buf.slice(0)); structuredClone(buf, { transfer: [buf] }); return r; }; // işçi tamponu devralır
  for (const d of [DWG, DXF]) { const doc = new CadDocument(); doc.load((await readTemplate(d, detach)).db, 'Yeni çizim.dxf'); assert.ok(doc.items.size > 5); assert.ok(d.byteLength > 100); }
  const n = new CadDocument(); n.loadNative((await readTemplate(VCAD, parse)).native, 'x'); assert.ok(n.layers.has('Ğ-ŞALT'));
  await assert.rejects(readTemplate(new Uint8Array(0), parse), /boş/); await assert.rejects(readTemplate('{"a":1}', parse), /VoltCAD proje/);
  assert.equal(blankTemplate('inch').db.header.INSUNITS, 1); assert.equal(blankTemplate('?').db.header.INSUNITS, 4);
});

test('şablon listesi: aynı dosya bir kez, bozuk kayıt boş liste, silinen varsayılan metrik boş çizime döner', () => {
  const l = parseList('{bozuk'); assert.deepEqual(l, { items: [], def: 'mm' });
  const a = addTemplate(l, { name: 'A.dwt', path: 'C:\\s\\A.dwt' }), b = addTemplate(l, { name: 'B.dxf' });
  assert.equal(addTemplate(l, { name: 'A.dwt', path: 'c:/s/a.dwt' }), a); assert.deepEqual(l.items.map((x) => x.id), [a, b]);
  l.def = a; assert.equal(parseList(JSON.stringify(l)).def, a); removeTemplate(l, a); assert.equal(l.def, 'mm'); assert.equal(parseList('{"items":[],"def":"t9"}').def, 'mm');
});

// ---------------------------------------------------------------- akış
const walk = (e) => (typeof e === 'string' ? [] : [e, ...e.kids.flatMap(walk)]);
const textOf = (e) => (typeof e === 'string' ? e : (e.textContent || '') + e.kids.map(textOf).join(' '));
function h(tag, attrs = {}, ...kids) {
  const e = { tag, on: {}, kids: kids.flat().filter((k) => k != null), ...attrs };
  e.addEventListener = (n, f) => { e.on[n] = f; }; e.append = (...a) => e.kids.push(...a.flat().filter((x) => x != null)); e.replaceChildren = (...a) => { e.kids = a; }; e.focus = () => {};
  if (tag === 'select') e.value = (e.kids.find((k) => k.selected) || e.kids[0])?.value;
  return e;
}
const btn = (f, label) => walk(f).find((x) => x.tag === 'button' && textOf(x) === label);
const wait = () => new Promise((r) => setTimeout(r, 40));
function world(files = {}) {
  const A = { made: [], said: [], dialogs: [], act: [], files, picks: [] };
  const doc = new CadDocument();
  globalThis.window = { desktop: { openPath: async (p) => (files[p] ? { name: p.split('/').pop(), data: files[p], path: p } : null), openFile: async () => A.picks.shift() || null } };
  const app = { fileName: 'proje.dxf', doc, aliases: {}, message: (m, e) => A.said.push([m, !!e]), prompt: (p) => A.said.push([p]), onTool() {}, parseCad: parse, fileOps: { new: (tpl) => { A.made.push(tpl); return true; } } };
  app.renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [0, 0, 1, 1], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {} };
  const openDlg = (build) => new Promise((resolve) => { const f = h('form'); build(f, resolve, () => {}); A.dialogs.push(textOf(f)); const a = A.act.shift(); if (a) a(f); else resolve(null); });
  setHost({ app, doc, modelDoc: doc, h, openDlg, toast: app.message, tabCore: { idb: () => ({ put: async () => {}, get: async () => null, del: async () => {} }) } });
  A.app = app; A.doc = doc; A.ed = new Editor(app);
  A.run = async (c) => { A.ed.run(c); await wait(); };
  return A;
}
beforeEach(() => { setSysvar('FILEDIA', 1); registry.templates.reset(); });

test('NEW şablon sorar; dosyadan eklenen şablon seçilir ve varsayılan yapılır; QNEW sormadan onu kullanır', async () => {
  const A = world({ 'C:/s/antet.dwt': DWG });
  A.picks.push({ name: 'antet.dwt', data: DWG, path: 'C:/s/antet.dwt' });
  A.act.push(async (f) => { await btn(f, 'Dosyadan ekle…').onclick(); btn(f, 'Varsayılan yap').onclick(); btn(f, 'Oluştur').onclick(); });
  await A.run('NEW'); await wait(); await wait();
  assert.match(A.dialogs[0], /Yeni çizim — şablon seç/); assert.equal(A.made.length, 1); assert.ok(A.made[0].db.entities.length); assert.equal(getSysvar('QNEWTEMPLATE'), 'antet.dwt');
  await A.run('QNEW'); await wait(); assert.equal(A.made.length, 2); assert.equal(A.dialogs.length, 1, 'QNEW pencere açmaz');
  // dosya silindi: sessizce boş çizim açılmaz
  delete A.files['C:/s/antet.dwt']; await A.run('QNEW');
  assert.equal(A.made.length, 2); assert.equal(A.dialogs.length, 2); assert.ok(A.said.some(([m, e]) => e && /antet\.dwt şablonu açılamadı/.test(m)));
});

test('NEW: Vazgeç çizim açmaz; varsayılan yoksa QNEW boş metrik çizim; bozuk şablon listeye girmez', async () => {
  const A = world(); await A.run('NEW'); assert.equal(A.made.length, 0);
  await A.run('QNEW'); assert.equal(A.made[0].db.header.INSUNITS, 4);
  A.picks.push({ name: 'x.vcad', data: enc('{"a":1}'), path: 'C:/x.vcad' });
  A.act.push(async (f) => { await btn(f, 'Dosyadan ekle…').onclick(); btn(f, 'Vazgeç').onclick(); });
  await A.run('NEW'); assert.equal(registry.templates.list.items.length, 0); assert.match(A.said.at(-1)[0], /Şablon okunamadı/);
});

test('FILEDIA = 0: NEW dosyayı komut satırından sorar; "." boş çizim', async () => {
  const A = world({ 'C:/s/a.dxf': DXF }); setSysvar('FILEDIA', 0);
  await A.run('NEW'); assert.match(A.said.at(-1)[0], /Şablon dosyasını girin/); A.ed.input('.'); await wait(); assert.equal(A.made[0].db.entities.length, 0);
  await A.run('NEW'); A.ed.input('C:/s/a.dxf'); await wait(); await wait(); assert.ok(A.made[1].db.entities.length > 5); assert.equal(A.dialogs.length, 0);
});

test('SAVETEMPLATE: çizimin adı değişmeden kopya yazılır, listeye eklenir, istenirse varsayılan olur', async () => {
  const A = world(), calls = [];
  A.app.fileOps.saver = { exportCopy: async (id, o) => { calls.push([id, o.name, o.empty]); o.done({ name: o.name, path: 'C:/s/' + o.name }, { data: DXF }); return true; } };
  A.act.push((f) => { walk(f).find((x) => x.type === 'checkbox').checked = true; btn(f, 'Kaydet').onclick(); });
  await A.run('SAVETEMPLATE');
  assert.deepEqual(calls, [['dxf2004', 'proje_sablon.dxf', true]]); assert.equal(A.app.fileName, 'proje.dxf'); assert.equal(getSysvar('QNEWTEMPLATE'), 'proje_sablon.dxf');
});

test('VCAD şablonunun bulut bağı yeni çizime geçmez (yoksa kayıt, şablonun buluttaki projesinin üzerine yazılırdı)', async () => {
  const o = fixtureDoc().toNative({ app: 'VoltCAD' }); o.docExt = { ...o.docExt, cloud: { server: 'https://ornek.test', projectId: 'p1', folderId: 'f1', baseRev: 3, name: 'Antet' }, sakla: 1 };
  const r = (await readTemplate(encodeVcad(o).data, parse)).native; assert.equal(r.docExt.cloud, undefined); assert.equal(r.docExt.sakla, 1);
});

test('FILEDIA = 0: aynı adlı iki şablonda biri sessizce seçilmez; tam yollar gösterilir, yol yazılınca o açılır', async () => {
  const A = world({ 'C:/bati/Ofis.dxf': DXF, 'C:/dogu/Ofis.dxf': DXF }); setSysvar('FILEDIA', 0);
  for (const y of ['bati', 'dogu']) await registry.templates.remember({ name: 'Ofis.dxf', path: `C:/${y}/Ofis.dxf`, data: DXF });
  await A.run('NEW'); A.ed.input('Ofis'); await wait();
  assert.equal(A.made.length, 0); assert.match(A.said.at(-1)[0], /C:\/dogu\/Ofis\.dxf · C:\/bati\/Ofis\.dxf/);
  await A.run('NEW'); A.ed.input('C:/bati/Ofis.dxf'); await wait(); await wait(); assert.equal(A.made.length, 1);
});

test('SAVETEMPLATE: VCAD şablon fiyat listesi ve hak edişi taşımaz; pencere söyler, istenirse bırakılır', async () => {
  for (const keep of [false, true]) {
    const A = world(), out = [], proj = { list: [{ name: 'TP-1', circuits: [] }], cur: 0, ext: { boqcost: { lists: [{ id: 'L', name: 'Tedarikçi', items: [{ poz: 'W', price: 987.65 }] }] } } };
    Object.assign(getHost(), { project: () => proj, vcadData: () => A.doc.toNative({ panels: proj }) });
    A.app.fileOps.saver = { exportCopy: async (id, o) => { out.push([id, o.vcad?.()]); o.done({ name: o.name }, { data: VCAD }); return true; } };
    A.act.push((f) => { walk(f).filter((x) => x.tag === 'select')[0].value = 'vcad'; const box = walk(f).find((x) => x.tag === 'label' && /Ticari verileri/.test(textOf(x))).kids.find((x) => x.tag === 'input'); box.checked = keep; btn(f, 'Kaydet').onclick(); });
    await A.run('SAVETEMPLATE');
    assert.match(A.dialogs[0], /fiyat listeleri/);
    if (keep) assert.equal(out[0][1], undefined); else { const n = decodeVcad(out[0][1]).obj; assert.equal(n.panels.list[0].name, 'TP-1'); assert.ok(!JSON.stringify(n).includes('987.65')); }
  }
});
