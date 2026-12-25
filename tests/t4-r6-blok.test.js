// Bloklar dördüncü bağımsız inceleme: boş sayı alanı, aynı etiketli öznitelikler, sessizce atlanan ya da denetlenmeyen nesneler,
// pencereli ve komut satırı eşinin aynı sonucu vermesi (UCS, WBLOCK sürümü, yeniden tanımlama). Belge: docs/features/blocks.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, h, El } from './_dom.js';
installDom();
const { CadDocument } = await import('../src/document.js');
const { Editor } = await import('../src/editor.js');
const { setHost } = await import('../src/ext-api.js');
const { SYSVARS } = await import('../src/sysvars.js');
const { makeAttdef, planInsert, planBlock, syncChanges, updateAttdef, removeAttdef, editAttribs } = await import('../src/block/core.js');
const { planReplace } = await import('../src/block/refops.js');
const { auditReport, auditElsewhere, auditFix } = await import('../src/block/audit.js');
const { recoverLines } = await import('../src/ext/recover.js');
const { curK } = await import('../src/annoscale.js');
const { dxfVersion } = await import('../src/savefmt.js');
await import('../src/ext/filecmds.js');
await import('../src/ext/blockcmds.js');
const B = await import('../src/ext/blocks.js');

const P = (x, y) => ({ x, y, z: 0 });
const line = (a, b, c, d, x = {}) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(a, b), endPoint: P(c, d), ...x });
const blk = (name, entities, x = {}) => ({ name, basePoint: P(0, 0), entities, ...x });
const ins = (name, x = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: P(0, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...x });
const att = (tag, x = {}) => makeAttdef({ tag, value: 'v', pt: [0, 1], ...x });
const wait = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

function rig(blocks = [], ents = []) {
  for (const n of ['ATTREQ', 'ATTDIA']) SYSVARS.set(n, 0);
  const doc = new CadDocument();
  for (const b of blocks) doc.blocks.set(b.name, b);
  doc.addLayer('KIL'); doc.layers.get('KIL').locked = true;
  const ids = ents.length ? doc.addEntities('x', ents) : [];
  const renderer = { canvas: { addEventListener() {}, focus() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1e3, -1e3, 1e3, 1e3], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {} };
  const r = { doc, ids, msgs: [], files: [], form: null, closed: false };
  const say = (m) => r.msgs.push(String(m));
  const app = { renderer, doc, message: say, prompt() {}, onTool() {}, onSelection() {}, showText: () => true };
  const ed = r.ed = new Editor(app);
  setHost({ editor: ed, get doc() { return ed.doc; }, modelDoc: doc, app, h, $: () => null, toast: say, renderer, renderLayers() {}, updateTitle() {}, confirm: async () => true, saveBlob: async (n, d) => { r.files.push([n, d]); return true; },
    openDlg: (fn) => new Promise((res) => { r.form = new El('form'); r.closed = false; fn(r.form, res, () => { r.closed = true; }); }) });
  SYSVARS.ctx = { editor: ed, app, doc };
  r.go = (...s) => { for (const x of s) ed.input(x); return wait(); };
  r.last = (ty) => doc.order.map((id) => doc.items.get(id).e).filter((e) => e.type === ty).at(-1);
  r.btn = (re) => { const b = r.form.querySelectorAll('button').find((x) => re.test(x.textContent)); assert.ok(b, `düğme yok: ${re}`); b.click(); return wait(); };
  r.fields = (re) => r.form.querySelectorAll('label').filter((x) => re.test(x.textContent)).map((x) => x.querySelector('input')).filter(Boolean);
  r.type = (el, ...vals) => { for (const v of vals) { el.value = v; el.fire('input'); } }; // silme de tuş tuş olay üretir
  return r;
}

test('ATTSYNC, BATTMAN ve BLOCKREPLACE: aynı etiketli öznitelikler sırayla eşlenir, değer ve tutamaç yitmez', () => {
  const r = rig([blk('B', [line(0, 0, 1, 0), att('A'), att('A')]), blk('C', [att('A'), att('A')]), blk('T', [att('A')])]), d = r.doc;
  const e = planInsert(d, 'B', { pt: [0, 0] }).insert;
  Object.assign(e.attribs[0], { text: 'bir', handle: 'A1', textHeight: 9 }); Object.assign(e.attribs[1], { text: 'iki', handle: 'A2' });
  d.addEntities('x', [e]);
  const list = (ch) => ch.after.attribs.map((a) => [a.tag, a.text, a.handle]);
  assert.deepEqual(list(syncChanges(d, 'B')[0]), [['A', 'bir', 'A1'], ['A', 'iki', 'A2']]);
  assert.deepEqual(list(planReplace(d, 'B', 'C').per.get(d)[0]), [['A', 'bir', 'A1'], ['A', 'iki', 'A2']]);
  assert.deepEqual(list(syncChanges(d, 'B', { blk: updateAttdef(d.blocks.get('B'), 'A', { tag: 'Z' }), renames: { A: 'Z' } })[0]), [['Z', 'bir', 'A1'], ['A', 'iki', 'A2']]);
  assert.deepEqual(list(syncChanges(d, 'B', { blk: removeAttdef(d.blocks.get('B'), 'A'), renames: { A: null } })[0]), [['A', 'iki', 'A2']]);
  assert.deepEqual(list(syncChanges(d, 'B', { blk: d.blocks.get('T'), keepOrphans: true })[0]), [['A', 'bir', 'A1'], ['A', 'iki', 'A2']], 'AUDIT onarımı fazlasını silmez');
});

test('BLOCKREPLACE: döngü kuracağı için atlanan iç ekleme bildirilir', async () => {
  const r = rig([blk('A', [line(0, 0, 1, 0)]), blk('B', [line(0, 0, 1, 0), ins('A')])], [ins('A')]);
  assert.equal(planReplace(r.doc, 'A', 'B').loop, 1);
  await r.go('BLOCKREPLACE', 'A', 'B', '');
  assert.equal(r.last('INSERT').name, 'B'); assert.ok(r.msgs.some((m) => /1 iç ekleme değiştirilmedi/.test(m)), r.msgs.join(' | '));
});

test('AUDIT: paftadaki sorun varken modelden "sorun bulunamadı" denmez; KURTAR da bildirir', async () => {
  const r = rig([blk('A', [line(0, 0, 1, 0)])], [line(0, 0, 1, 1)]);
  r.doc.layouts = [{ name: 'P1', viewports: [], entities: [ins('YOK'), line(NaN, 0, 1, 1)] }, { name: 'P2', viewports: [], entities: [line(0, 0, 1, 1)] }];
  await r.go('AUDIT');
  assert.match(r.form.textContent, /Öteki alanlarda da sorun var: P1 \(2\)\./); assert.doesNotMatch(r.form.textContent, /Sorun bulunamadı ✓/);
  const others = 'P1';
  assert.ok(!recoverLines({ loss: [], found: 0, fixed: null, n: 1, layers: 1, others }).some((l) => /sorun bulunmadı/.test(l)));
  assert.ok(recoverLines({ loss: [], found: 0, fixed: null, n: 1, layers: 1 }).some((l) => /sorun bulunmadı/.test(l)));
  const p = r.doc.paperDoc(r.doc.layouts[0]); auditFix(p, { model: r.doc });
  assert.deepEqual(auditElsewhere(r.doc, r.doc, auditReport(r.doc)), []);
  // ortak tanım sorunu iki kez sayılmaz; modelin sorunu paftadan görülür
  r.doc.blocks.get('A').entities.push(ins('YOK2')); r.doc.addEntities('x', [ins('YOK')]);
  assert.deepEqual(auditElsewhere(r.doc, p, auditReport(p)), [{ name: '', total: 1 }]);
});

test('-BLOCK ile yeniden tanımlama bloğun özelliklerini korur; pencere kendi değerlerini yazar', async () => {
  const r = rig([blk('K', [line(0, 0, 1, 0)], { description: 'açıklama', explodable: false, scaleUniform: true, annotative: true })], [line(0, 0, 5, 0)]);
  r.ed.sel.add(r.ids[0]);
  await r.go('-BLOCK', 'k', 'Y', '0,0');
  const b = r.doc.blocks.get('K');
  near(b.entities[0].endPoint.x * curK(r.doc), 5); assert.deepEqual([b.description, b.explodable, b.scaleUniform, b.annotative], ['açıklama', false, true, true]);
  r.doc.undo();
  const q = planBlock(r.doc, { name: 'K', base: [0, 0], ids: r.ids, redefine: true, description: '', explodable: true, scaleUniform: false, annotative: false });
  assert.ok(!['description', 'explodable', 'scaleUniform', 'annotative'].some((k) => k in q.def));
});

test('BLOCKDLG: blok düzenleyicide açık blok yeniden tanımlanmaz (BSAVE ezerdi)', async () => {
  const r = rig([blk('K', [line(0, 0, 1, 0)])], [line(0, 0, 5, 0)]), def = r.doc.blocks.get('K');
  assert.equal(B._startBedit(r.ed, 'K'), true);
  r.ed.sel.clear(); r.ed.sel.add(r.ids[0]);
  await r.go('BLOCKDLG'); r.type(r.fields(/^Ad/)[0], 'k'); await r.btn(/^Tamam$/);
  assert.equal(r.doc.blocks.get('K'), def); assert.match(r.msgs.at(-1), /Blok düzenleyici açık/);
  B._discardBedit(r.ed);
});

test('BLOCKDLG: silinen baz noktası kabul edilmez; değerler UCS koordinatıdır', async () => {
  const r = rig([], [line(25, 0, 30, 0)]);
  r.ed.setUcs({ o: [10, 0], a: Math.PI / 2 });
  r.ed.sel.add(r.ids[0]); await r.go('BLOCKDLG');
  const [x] = r.fields(/^X/), [y] = r.fields(/^Y/);
  assert.deepEqual([x.value, y.value], ['0', '-15']); // dünya 25,0
  r.type(y, '-1', '-', ''); await r.btn(/^Tamam$/);
  assert.equal(r.closed, false); assert.equal(r.doc.blocks.size, 0); assert.match(r.msgs.at(-1), /Eksik ya da geçersiz değer: Baz noktası Y/);
  r.type(y, '-20'); await r.btn(/^Tamam$/);
  const e = r.last('INSERT'); near(e.insertionPoint.x, 30); near(e.insertionPoint.y, 0);
});

test('INSERTDLG: boş ya da sıfır ölçek 1 sayılmaz; yazılan nokta UCS koordinatıdır, kullanılmayan alan sorulmaz', async () => {
  const r = rig([blk('A', [line(0, 0, 1, 0)])]);
  r.ed.setUcs({ o: [10, 0], a: Math.PI / 2 });
  await r.go('INSERTDLG');
  const pick = r.fields(/Ekranda belirt/)[0]; pick.checked = false; pick.fire('change');
  const [px, sx] = r.fields(/^X$/), [, sy] = r.fields(/^Y$/);
  r.type(px, '5'); r.type(sy, ''); // eşit ölçek açık: Y kullanılmaz
  for (const v of [['25', '2', ''], ['0']]) { r.type(sx, ...v); await r.btn(/^Ekle$/); assert.equal(r.closed, false); assert.match(r.msgs.at(-1), /geçersiz değer: X ölçeği$/); }
  r.type(sx, '2'); await r.btn(/^Ekle$/);
  const e = r.last('INSERT'); near(e.insertionPoint.x, 10); near(e.insertionPoint.y, 5); near(e.rotation, Math.PI / 2); assert.equal(e.xScale, 2);
});

test('ATTDEF penceresi: boş yükseklik kabul edilmez; açı UCS’ye göredir; alta hizalanan tanım öncekinin açısını alır', async () => {
  const r = rig([]); r.ed.setUcs({ o: [0, 0], a: Math.PI / 6 });
  await r.go('ATTDEF'); r.type(r.fields(/^Etiket/)[0], 'BIR');
  const [hgt] = r.fields(/^Yükseklik/); r.type(hgt, '3', ''); await r.btn(/^Tamam$/);
  assert.equal(r.closed, false); assert.match(r.msgs.at(-1), /Yükseklik/);
  r.type(hgt, '3'); r.type(r.fields(/^Açı/)[0], '30'); await r.btn(/^Tamam$/); await r.go('0,0');
  near(r.last('ATTDEF').rotation, Math.PI / 3); assert.equal(r.last('ATTDEF').textHeight, 3);
  await r.go('ATTDEF'); r.type(r.fields(/^Etiket/)[0], 'IKI'); await r.btn(/^Tamam$/);
  const a = r.last('ATTDEF'); assert.equal(a.tag, 'IKI'); near(a.rotation, Math.PI / 3);
});

test('EATTEDIT: silinen yükseklik / renk kabul edilmez, gerçek renk artığı kalmaz, kilitli katmandaki ekleme düzenlenmez', async () => {
  const r = rig([blk('A', [line(0, 0, 1, 0), att('NO')])]);
  const mk = (x) => ({ ...planInsert(r.doc, 'A', { pt: [0, 0] }).insert, ...x });
  const [id, kil] = r.doc.addEntities('x', [mk(), mk({ layer: 'KIL' })]);
  r.ed.sel.add(id); await r.go('EATTEDIT');
  const [val, hgt, , col] = r.form.querySelectorAll('input');
  r.type(val, 'yeni'); r.type(hgt, '25', '2', ''); r.type(col, ''); await r.btn(/^Uygula$/);
  assert.equal(r.closed, false); assert.match(r.msgs.at(-1), /NO Yükseklik, NO Renk/); assert.equal(r.doc.items.get(id).e.attribs[0].text, 'v');
  r.type(hgt, '4'); r.type(col, '3'); await r.btn(/^Uygula$/);
  const a = r.doc.items.get(id).e.attribs[0]; assert.deepEqual([a.text, a.textHeight, a.colorIndex], ['yeni', 4, 3]);
  r.form = null; r.ed.sel.clear(); r.ed.sel.add(kil); await r.go('EATTEDIT');
  assert.equal(r.form, null); assert.match(r.msgs.at(-1), /kilitli katmanda/);
  const tc = { attribs: [{ tag: 'A', text: 'x', colorIndex: 257, color: 0x102030 }] };
  assert.equal('color' in editAttribs(tc, [{ i: 0, colorIndex: 3 }]).attribs[0], false);
  assert.equal(editAttribs(tc, [{ i: 0, value: 'y', colorIndex: 257 }]).attribs[0].color, 0x102030);
});

test('ATTSYNC: öznitelikli blok yoksa "zaten aynı" denmez; eşitlenmeyen dinamik örnek bildirilir', async () => {
  const r = rig([blk('A', [line(0, 0, 1, 0)])], [ins('A')]);
  await r.go('ATTSYNC'); assert.match(r.msgs.at(-1), /öznitelik tanımı olan blok yok/);
  r.doc.blocks.set('D', blk('D', [att('NO')])); r.doc.blocks.set('*U5', blk('*U5', [att('NO')])); r.doc._x2 = { eff: { '*U5': 'D' } };
  r.doc.addEntities('x', [{ ...planInsert(r.doc, '*U5', { pt: [0, 0] }).insert }]);
  await r.go('ATTSYNC'); assert.match(r.msgs.at(-1), /zaten tanımlarla aynı · 1 dinamik blok/);
  // dinamik örnek seçiliyken yönetici ve özellikler kaynak bloğu açar (listede olmayan *U5'i değil)
  r.ed.sel.clear(); r.ed.sel.add(r.doc.order.at(-1));
  await r.go('BLOCKPROPS'); r.type(r.fields(/^Açıklama/)[0], 'yeni'); await r.btn(/^Tamam$/);
  assert.equal(r.doc.blocks.get('D').description, 'yeni'); assert.equal(r.doc.blocks.get('*U5').description, undefined);
});

test('XPLODE: kilitli katmanda kalan nesne sayısı bildirilir', async () => {
  const r = rig([blk('A', [line(0, 0, 1, 0)])], [ins('A'), ins('A', { layer: 'KIL' })]);
  for (const id of r.ids) r.ed.sel.add(id);
  await r.go('XPLODE', 'E'); assert.match(r.msgs.at(-1), /1 nesne parçalandı.*1 nesne kilitli katmanda/);
});

test('-WBLOCK, WBLOCK gibi SAVEFORMAT sürümünde yazar ve sürümü bildirir', async () => {
  const r = rig([blk('A', [line(0, 0, 1, 0)])], [ins('A')]), was = SYSVARS.get('SAVEFORMAT');
  try {
    SYSVARS.set('SAVEFORMAT', 'DXF2018');
    for (const src of ['A', '*']) { await r.go('-WBLOCK', 'cikti', src); assert.equal(dxfVersion(r.files.at(-1)[1]), 'AC1032', src); assert.match(r.msgs.at(-1), /2018/); }
    await r.go('WBLOCK'); await r.btn(/^Kaydet/); assert.equal(dxfVersion(r.files.at(-1)[1]), 'AC1032');
  } finally { SYSVARS.set('SAVEFORMAT', was); }
});

test('-INSERT ve INSERTDLG: aynı etiketli özniteliklere girilen değerler birbirini ezmez', async () => {
  const r = rig([blk('A', [att('NO'), att('S', { modes: { constant: true } }), att('NO', { modes: { verify: true } }), att('GUC')])]);
  const vals = () => r.last('INSERT').attribs.map((a) => a.text);
  SYSVARS.set('ATTREQ', 1);
  await r.go('-INSERT', 'A', '0,0', '1', '1', '0', 'bir', 'iki', 'uc', ''); assert.deepEqual(vals(), ['bir', 'iki', 'uc']);
  SYSVARS.set('ATTREQ', 0);
  await r.go('INSERTDLG'); const f = r.fields(/^NO/); r.type(f[0], 'x'); r.type(f[1], 'y'); await r.btn(/^Ekle$/); await r.go('5,5');
  assert.deepEqual(vals(), ['x', 'y', 'v']);
  assert.deepEqual(planInsert(r.doc, 'A', { pt: [0, 0], values: { NO: 'tek' } }).insert.attribs.map((a) => a.text), ['tek', 'tek', 'v'], 'yalnız etiketle verilen değer');
});
