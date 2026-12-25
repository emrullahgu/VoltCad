// Dördüncü inceleme: köşeden geçen kesişme, Z'siz noktayla ALIGN, sessizce atlanan ya da okunamayan nesneler.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { setHost, registry } from '../src/ext-api.js';
import { solidWorldMesh } from '../src/kernel3d/api.js';
import { meshBBox } from '../src/kernel3d/mesh.js';
import { selfCrosses } from '../src/kernel3d/rings.js';
import { extrudeCommand, revolveCommand, solidMassProps } from '../src/ext/solid3d.js';
import '../src/ext/solid3dcmds.js';
import { section2dCommand, flatshotCommand } from '../src/ext/section3d.js';
import '../src/ext/sweeptray.js';
import { currentElevation } from '../src/ext/model3d.js';
import { export3D } from '../src/export3d.js';

const B = { layer: '0', colorIndex: 256 };
const poly = (v, z = 0) => ({ type: 'LWPOLYLINE', ...B, flag: 1, constantWidth: 0, elevation: z, vertices: v.map(([x, y]) => ({ x, y, bulge: 0 })) });
const rect = (x, y, w, h, z) => poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], z);
const line = (a, b) => ({ type: 'LINE', ...B, startPoint: { x: a[0], y: a[1], z: 0 }, endPoint: { x: b[0], y: b[1], z: 0 } });
const tilted = () => ({ type: 'CIRCLE', ...B, center: { x: 5, y: 5, z: 8 }, radius: 1, extrusionDirection: { x: 1, y: 0, z: 0 } });
const nv = (a, b, m) => b.forEach((v, i) => assert.ok(Math.abs(a[i] - v) < 1e-9, `${m}: ${a} ≈ ${b}`));

function rig(ents = []) {
  const doc = new CadDocument(), ids = ents.length ? doc.addEntities('x', ents) : [], msgs = [];
  const renderer = {
    canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1e3, -1e3, 1e3, 1e3],
    toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {},
  };
  const ed = new Editor({ renderer, doc, message: (m, e) => msgs.push([m, !!e]), prompt() {}, onTool() {}, showText() { return true; } });
  const R = {
    ed, doc, ids, msgs,
    go(...seq) { for (const s of seq) ed.input(s); return R; },
    sel(...l) { ed.sel.clear(); for (const i of l) ed.sel.add(i); return R; },
    box: () => meshBBox(solidWorldMesh(doc.items.get(doc.order[0]).e)),
    async idle() { for (let i = 0; i < 600 && ed.tool; i++) await new Promise((r) => setTimeout(r, 5)); assert.equal(ed.tool, null, 'komut bitti'); return R; },
  };
  return R;
}

test('köşeden geçerek kendini kesen profil reddedilir (REVOLVE lobların farkını hacim diye veriyordu)', async () => {
  const bad = [
    [[1, 0], [3, 2], [8, 7], [8, 0], [3, 2], [1, 5]], // iki yol ortak (3, 2) köşesinde kesişir
    [[1, 0], [5, 4], [5, 0], [3, 2], [1, 3]], // köşe karşı kenarın üzerinde
    [[1, 0], [5, 0], [5, 3], [3, 0], [3, -3], [1, -3]],
  ];
  for (const v of bad) for (const run of [(d, i) => extrudeCommand(d, i, 5), (d, i) => revolveCommand(d, i, [0, 0], [0, 1])]) {
    assert.equal(selfCrosses(v), true); assert.equal(selfCrosses([...v].reverse()), true);
    const d = new CadDocument(), ids = d.addEntities('x', [poly(v)]), r = await run(d, ids);
    assert.equal(r.ok, false); assert.match(r.msg, /kendini kesiyor/); assert.ok(d.items.has(ids[0]));
  }
  // değme ve geri dönen kenar kesişme değildir
  for (const v of [[[0, 0], [1, 0], [1, 1], [2, 1], [2, 2], [1, 2], [1, 1], [0, 1]], [[0, 0], [4, 0], [2, 2], [4, 4], [0, 4], [2, 2]].slice(0, 5), [[0, 0], [6, 0], [6, 4], [3, 0], [0, 4]], [[0, 0], [10, 0], [5, 0], [5, 5], [0, 5]], [[0, 0], [0, 0], [4, 0], [4, 4], [4, 4], [0, 4]]]) assert.equal(selfCrosses(v), false, JSON.stringify(v));
});

test('ALIGN: Z yazılmayan nokta kendi ilk noktasının kotundadır; hiçbir nesne değişmediyse başarı denmez', () => {
  const R = rig(); R.go('BOX', '0,0', '2,2', '2'); const id = R.doc.order[0];
  R.sel(id).go('ALIGN', '0,0,0', '5,5,5', '1,0', '5,6', '', 'N'); nv(R.box(), [3, 5, 5, 5, 7, 7], 'eğilmez'); R.doc.undo();
  R.sel(id).go('ALIGN', '0,0,3', '5,5', ''); nv(R.box(), [5, 5, 0, 7, 7, 2], 'hedefin Z\'si yok: kot değişmez (TAŞI gibi)'); R.doc.undo();
  R.sel(id).go('ALIGN', '0,0,1', '5,5,1', '0,0'); R.go('5,6'); assert.ok(R.msgs.at(-1)[1], 'aynı kotta çakışık nokta yeniden sorulur'); R.ed.cancel();
  const F = rig([rect(0, 0, 1, 1)]), n = F.doc.undoStack.length;
  F.sel(F.ids[0]).go('ALIGN', '0,0,0', '0,0,0', '1,0,0', '0,0,5', '', 'N');
  assert.equal(F.doc.undoStack.length, n); assert.equal(F.ed.tool, null);
  assert.ok(F.msgs.at(-1)[1]); assert.match(F.msgs.at(-1)[0], /değişiklik yok.*atlandı/); assert.ok(!F.msgs.some((m) => /hizalandı/.test(m[0])));
});

test('3DMOVE: Z\'siz nokta ve Enter, geçerli yüksekliği (ELEV) yer değiştirmeye katmaz', () => {
  const R = rig(); R.go('BOX', '0,0', '2,2', '2');
  R.go('ELEV', '7', '0'); assert.equal(currentElevation(), 7);
  try { R.sel(R.doc.order[0]).go('3DMOVE', '1,2', ''); nv(R.box(), [1, 2, 0, 3, 4, 2], '3DMOVE'); } finally { R.go('ELEV', '0', '0'); }
});

test('LOFT, REVOLVE, EXTRUDEAG: atlanan nesne sayısı yazılır; hiçbir şey üretilmediyse hata iletisi', async () => {
  for (const extra of [tilted(), line([0, 0], [1, 1])]) {
    const R = rig([rect(0, 0, 1, 1), rect(0, 0, 2, 2, 3), extra]); R.sel(...R.ids).go('LOFT'); await R.idle();
    assert.match(R.msgs.at(-1)[0], /LOFT: 2 kesitten.*1 uygun olmayan atlandı/); assert.ok(R.doc.items.has(R.ids[2]));
  }
  const V = rig([rect(1, 0, 1, 1), line([0, 0], [1, 1])]); V.sel(...V.ids).go('REVOLVE');
  assert.match(V.ed.tool.prompt, /1 profil, 1 uygun olmayan atlandı/); V.ed.cancel();
  let R = rig([tilted()]); R.sel(...R.ids).go('EXTRUDEAG', 'A', '5');
  assert.ok(R.msgs.at(-1)[1], 'yüz üretilmedi: hata'); assert.match(R.msgs.at(-1)[0], /^EXTRUDE: 0 profil → 0 3DFACE/);
  R = rig([tilted(), rect(0, 0, 1, 1)]); R.sel(...R.ids).go('EXTRUDEAG', 'A', '5');
  assert.match(R.msgs.at(-1)[0], /^EXTRUDE: 1 profil → 4 3DFACE.*Uyarı/);
});

test('okunamayan katı: MASSPROP öteki katıları ölçer; dışa aktarma, KESIT2B ve FLATSHOT eksiği bildirir', async () => {
  const doc = new CadDocument(), r = await extrudeCommand(doc, doc.addEntities('x', [rect(0, 0, 2, 2)]), 3);
  doc.addEntities('x', [{ ...structuredClone(doc.items.get(r.ids[0]).e), mesh: 'vcm1:AAAA' }]);
  const text = solidMassProps(doc, doc.order);
  assert.match(text, /Hacim: 12/); assert.match(text, /1\/2/); assert.match(text, /özellikler hesaplanamadı/);
  for (const f of ['stl', 'glb']) { const x = export3D(doc, f, { unit: 'mm', origin: 'wcs' }); assert.ok(!x.error); assert.match(x.warnings.join(), /1 katı atlandı/, f); }
  const S = await section2dCommand(doc, { n: [0, 0, 1], c: 1 }, { manifold: null });
  assert.ok(S.ok); assert.match(S.msg, /1 katı atlandı/);
  const solid3 = { type: '3DSOLID', ...B };
  const d2 = new CadDocument(); d2.addEntities('x', [solid3]);
  const E = await section2dCommand(d2, { n: [0, 0, 1], c: 1 }, { manifold: null }), F = await flatshotCommand(d2, { dir: [0, 1, 0] });
  for (const x of [E, F]) { assert.equal(x.ok, false); assert.match(x.msg, /1 3DSOLID\/REGION\/BODY atlandı/); }
});

test('SUPUR iletişim kutusu: silinen ya da geçersiz alan sessizce 0 / 1 sayılmaz', async () => {
  const el = (tag, a = {}, ...kids) => ({ tag, ...a, value: a.value ?? '', kids: kids.flat().filter(Boolean), append(...k) { this.kids.push(...k); }, focus() {} });
  const all = (n, f, out = []) => { if (f(n)) out.push(n); for (const k of n.kids || []) if (typeof k === 'object') all(k, f, out); return out; };
  const msgs = [];
  let seen = 0;
  setHost({ h: el, app: { message: (m, e) => msgs.push([m, !!e]) }, openDlg: (build) => new Promise((resolve) => {
    const root = el('form'); build(root, resolve, () => resolve(null));
    const [tw, sc] = all(root, (n) => n.tag === 'input'), ok = all(root, (n) => /primary/.test(n.class || ''))[0];
    for (const [a, b] of [['', '1'], ['abc', '1'], ['0', ''], ['0', '0'], ['0', '-2']]) { tw.value = a; sc.value = b; const n = msgs.length; ok.onclick(); assert.equal(msgs.length, n + 1, `${a}|${b}`); assert.ok(msgs.at(-1)[1]); seen++; }
    tw.value = '0'; sc.value = '1'; ok.onclick();
  }) });
  try {
    const R = rig([rect(0, 0, 1, 1), line([0, 0], [10, 0])]);
    R.ed.askSelection = async () => new Set([R.ids[1]]);
    R.sel(R.ids[0]); await registry.actions.sweep3d(R.ed);
    assert.equal(seen, 5); assert.match(msgs.at(-1)[0], /SUPUR: 1 katı/); assert.equal(msgs.at(-1)[1], false);
  } finally { setHost(null); }
});
