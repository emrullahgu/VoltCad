// Komut denetimi: REVCLOUD, DONUT, SKETCH, SOLID, BREAKLINE, TCIRCLE, ARCTEXT, TCOUNT, OOPS, nesne yalıtımı, TIME, STATUS, VIEW ve
// sistem değişkenleri. Girdiler komut satırından verilir. Belge: docs/features/komut-denetimi.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CadDocument } from '../src/document.js';
import { Editor, COMMANDS } from '../src/editor.js';
import { matchKeyword, keywordConflicts, normKw } from '../src/prompt.js';
import { SYSVARS } from '../src/sysvars.js';
import { gv, sv } from '../src/cmdvars.js';
import { registry } from '../src/ext-api.js';
import { RC_SETS, cloudFromPath } from '../src/commands/revcloud.js';
import { SK_SETS } from '../src/commands/sketch.js';
import { XP_SETS, breaklinePts, textFrame, arcTextEntities } from '../src/commands/express.js';
import { TC_SETS, TM_SETS, timeOf, timerMs, editMs, julian, pointGlyph, PD_STYLES } from '../src/ext/cmdparity.js';
import { flattenEntity, CP2_SETS } from '../src/ext/cmdparity2.js';
import '../src/ext/klasikcli.js';
import '../src/ext/editcmds.js';
import { VW_SETS } from '../src/ext/views.js';
import { viewFromPairs, viewRecord, isPlanView, viewBox, sanitizeView } from '../src/views.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing as parseCore } from '../src/parsecore.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/dxfpatch.js';

let lib = null;
async function parseDrawing(txt) {
  lib ||= await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = Buffer.from(txt, /[^\x00-\xff]/.test(txt) ? 'utf8' : 'latin1'), doc = new CadDocument();
  doc.load(parseCore(lib, { Dwg_File_Type, Dwg_Object_Type }, 'a.dxf', buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)), 'a.dxf');
  return doc;
}

const B = { layer: '0', colorIndex: 256 };
const line = (a, b, c, d) => ({ type: 'LINE', ...B, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 } });
const text = (s, x, y, h = 2, rotation = 0) => ({ type: 'TEXT', ...B, text: s, startPoint: { x, y }, textHeight: h, rotation, xScale: 1, halign: 0, valign: 0, styleName: 'STANDARD' });
const near = (a, b, eps = 1e-6, m = '') => assert.ok(Math.abs(a - b) <= eps, `${m} ${a} ≈ ${b}`);

function rig(ents = []) {
  const doc = new CadDocument(), ids = ents.length ? doc.addEntities('x', ents) : [], boxes = [];
  const renderer = {
    canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600,
    viewRect: () => [-1000, -1000, 1000, 1000], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox(b, pad) { boxes.push([b, pad]); },
  };
  const msgs = [], prompts = [], texts = [];
  const app = { renderer, doc, message: (m, e) => msgs.push([m, !!e]), prompt: (p) => prompts.push(p), onTool() {}, showText: (a, b) => { texts.push([a, b]); return true; } };
  const ed = new Editor(app);
  const R = {
    ed, doc, ids, msgs, texts, boxes, r: renderer,
    go(...q) { for (const s of q) { if (typeof s === 'string') ed.input(s); else ed.tool.onPoint(s); } return R; },
    sel(...l) { ed.sel.clear(); for (const i of l) ed.sel.add(i); return R; },
    get prompt() { return prompts.at(-1); }, get msg() { return msgs.at(-1)?.[0]; },
    all: (ty) => doc.order.map((id) => doc.items.get(id).e).filter((e) => !ty || e.type === ty), last: (ty) => R.all(ty).at(-1),
    idle: () => assert.equal(ed.tool, null, 'komut bitti: ' + ed.tool?.prompt),
  };
  return R;
}

test('seçenek kümeleri çakışmaz; AutoCAD harfleri her iki dilde seçer', () => {
  for (const [cmd, sets] of Object.entries({ REVCLOUD: RC_SETS, SKETCH: SK_SETS, EXPRESS: XP_SETS, TCOUNT: TC_SETS, TIME: TM_SETS, VIEW: VW_SETS })) for (const set of sets) {
    assert.deepEqual(keywordConflicts(set), [], `${cmd}: ${set.map((k) => k.key).join('/')}`);
    for (const k of set) { const n = normKw(k); for (const lang of ['tr', 'en']) assert.equal(matchKeyword(n.enA, set, { lang })?.id, n.id, `${cmd} ${lang}: ${n.enA}`); assert.equal(matchKeyword(n.trA, set, { lang: 'tr' })?.id, n.id, `${cmd}: ${n.trA}`); }
  }
});

test('REVCLOUD: dikdörtgen, çokgen, nesne; yay kirişi verilen uzunlukta; tek geri alma', () => {
  const R = rig();
  R.go('REVCLOUD', 'A', '5', 'R', '0,0', '100,50'); R.idle();
  const c = R.last('LWPOLYLINE');
  assert.equal(c.flag & 1, 1);
  assert.ok(c.vertices.length >= 40 && c.vertices.length <= 80, String(c.vertices.length));
  assert.ok(c.vertices.every((v) => Math.abs(v.bulge) > 0.1));
  const n = R.doc.order.length; R.doc.undo(); assert.equal(R.doc.order.length, n - 1);
  const R2 = rig([{ type: 'CIRCLE', ...B, center: { x: 0, y: 0, z: 0 }, radius: 20 }]);
  R2.go('REVCLOUD', 'A', '4', 'O', [20, 0]);
  assert.match(R2.prompt, /[Tt]ers|[Rr]everse/); R2.go(''); R2.idle();
  assert.equal(R2.all('CIRCLE').length, 0, 'nesne buluta dönüştü'); assert.ok(R2.last('LWPOLYLINE').vertices.length > 15);
  assert.equal(cloudFromPath([[0, 0]], { arc: 1, closed: true }) ?? null, null);
});

test('DONUT: çaplar hatırlanır, art arda merkez, Enter bitirir', () => {
  const R = rig();
  R.go('DONUT', '10', '20', '0,0', '50,0', ''); R.idle();
  const d = R.all('LWPOLYLINE'); assert.equal(d.length, 2);
  near(d[0].constantWidth || d[0].vertices[0].startWidth, 5); near(Math.abs(d[0].vertices[0].x - d[0].vertices[1].x), 15);
  assert.equal(gv(R.ed, 'DONUTID'), 10); assert.equal(gv(R.ed, 'DONUTOD'), 20);
});

test('SKETCH: imleç izinden polyline / çizgi / spline; Enter kaydeder, tek adım', () => {
  for (const [ty, kind] of [['P', 'LWPOLYLINE'], ['L', 'LINE'], ['S', 'SPLINE']]) {
    const R = rig();
    R.go('SKETCH', 'T', ty, 'I', '1', '0,0');
    for (let x = 0.5; x <= 10; x += 0.5) R.ed.tool.onHover([x, Math.sin(x)]);
    R.go([10.4, 0], ''); R.idle();
    const l = R.all(kind); assert.equal(l.length, kind === 'LINE' ? l.length : 1); assert.ok(l.length >= 1, kind);
    if (kind === 'LWPOLYLINE') { assert.ok(l[0].vertices.length >= 8 && l[0].vertices.length <= 14, String(l[0].vertices.length)); near(l[0].vertices.at(-1).x, 10.4); }
    if (kind === 'SPLINE') { assert.ok(l[0].controlPoints.length >= 4 && l[0].controlPoints.every((p) => Number.isFinite(p.x))); }
    R.doc.undo(); assert.equal(R.doc.order.length, 0, 'tek geri alma');
  }
  const R = rig(); R.go('SKETCH', ''); R.idle(); assert.equal(R.doc.order.length, 0);
});

test('SOLID: dört köşe (3-4 çapraz), devam ve üçgen', () => {
  const R = rig();
  R.go('SOLID', '0,0', '10,0', '0,10', '10,10', '0,20', ''); R.idle();
  const s = R.all('SOLID'); assert.equal(s.length, 2);
  assert.deepEqual([s[0].corner3.x, s[0].corner3.y, s[0].corner4.x, s[0].corner4.y], [0, 10, 10, 10]);
  assert.deepEqual([s[1].corner1.x, s[1].corner1.y, s[1].corner2.x], [0, 10, 10]); assert.deepEqual(s[1].corner3, s[1].corner4);
  assert.ok(R.doc.items.get(R.doc.order[0]).prims.some((p) => p.t === 'fill'), 'dolu çizilir');
});

test('BREAKLINE: simge ortada, uçlar taşar; kısa çizgide simge sığmazsa sorulur', () => {
  const p = breaklinePts([0, 0], [10, 0], [5, 3], 2, 1);
  assert.deepEqual(p.map((q) => q.map((v) => +v.toFixed(9) + 0)), [[-1, 0], [4, 0], [4.5, 2], [5.5, -2], [6, 0], [11, 0]]);
  assert.equal(breaklinePts([0, 0], [1, 0], [0.5, 0], 2, 1), null);
  const R = rig(); R.go('BREAKLINE', 'S', '2', 'E', '0', '0,0', '0,20', ''); R.idle();
  assert.equal(R.last('LWPOLYLINE').vertices.length, 6); near(R.last('LWPOLYLINE').vertices[2].y, 9.5);
});

test('TCIRCLE: daire / yuva / dikdörtgen yazıyı içerir; döndürülmüş yazıda çerçeve döner', () => {
  const R = rig([text('ABC', 10, 10, 2, Math.PI / 6), text('ABCDEFGH', 50, 10)]);
  R.sel(...R.ids).go('TCIRCLE', '0.5', 'R', 'V'); R.idle();
  const f = R.all('LWPOLYLINE'); assert.equal(f.length, 2);
  const v = f[0].vertices, a = Math.atan2(v[1].y - v[0].y, v[1].x - v[0].x); near(a, Math.PI / 6, 1e-6, 'açı');
  assert.ok(Math.hypot(f[1].vertices[1].x - f[1].vertices[0].x) > Math.hypot(v[1].x - v[0].x, v[1].y - v[0].y), 'değişken boy');
  assert.equal(textFrame({ c: [0, 0], w: 6, h: 8, a: 0 }, 'circles', 0, B).radius, 5);
});

test('ARCTEXT: harfler yayda, dışta saat yönünde ve ortalı; içte ters', () => {
  const arc = { center: { x: 0, y: 0 }, radius: 50, startAngle: 0, endAngle: Math.PI }, w = () => 2;
  const o = arcTextEntities(arc, 'A BC', 2, { width: w, gap: 0 });
  assert.equal(o.length, 3, 'boşluk nesne olmaz');
  for (const e of o) near(Math.hypot(e.endPoint.x, e.endPoint.y), 50);
  assert.ok(o[0].endPoint.x < o[1].endPoint.x && o[1].endPoint.x < o[2].endPoint.x, 'soldan sağa');
  const i = arcTextEntities(arc, 'AB', 2, { width: w, gap: 0, inside: true }); near(i[0].rotation, Math.PI, 0.1);
  const R = rig([{ type: 'ARC', ...B, center: { x: 0, y: 0, z: 0 }, radius: 50, startAngle: 0, endAngle: Math.PI }]);
  R.go('ARCTEXT', [0, 50], 'VOLT CAD', '3', ''); R.idle();
  assert.equal(R.all('TEXT').length, 7); R.doc.undo(); assert.equal(R.all('TEXT').length, 0);
});

test('TCOUNT: sıra, başlangıç ve artım; ön ek / üzerine yazma', () => {
  const R = rig([text('C', 30, 0), text('A', 0, 0), text('B', 10, 0)]);
  R.sel(...R.ids).go('TCOUNT', 'X', '10,5', 'P'); R.idle();
  assert.deepEqual(R.all('TEXT').map((e) => e.text), ['20 C', '10 A', '15 B']);
  R.sel(...R.ids).go('TCOUNT', 'S', '', ''); assert.deepEqual(R.all('TEXT').map((e) => e.text), ['1', '2', '3']);
});

test('OOPS: silmeden sonra çizilenler korunur, silinen geri gelir', () => {
  const R = rig([line(0, 0, 1, 1), line(5, 5, 6, 6)]);
  R.sel(R.ids[0]).go('ERASE'); R.go('LINE', '10,10', '20,20', ''); assert.equal(R.doc.order.length, 2);
  R.go('OOPS'); assert.equal(R.doc.order.length, 3); assert.ok(R.doc.items.has(R.ids[0]));
  R.go('OOPS'); assert.equal(R.doc.order.length, 3, 'ikinci kez: yok');
});

test('HIDEOBJECTS / ISOLATEOBJECTS / UNISOLATEOBJECTS: görünürlük, seçim, geri alma', () => {
  const R = rig([line(0, 0, 1, 1), line(5, 5, 6, 6), line(8, 8, 9, 9)]), vis = () => R.ids.map((id) => R.doc.isVisible(R.doc.items.get(id)));
  R.sel(R.ids[0]).go('HIDEOBJECTS'); assert.deepEqual(vis(), [false, true, true]); assert.equal(R.ed.sel.size, 0);
  R.ed.selectAll(); assert.equal(R.ed.sel.size, 2, 'gizli nesne seçilmez');
  R.sel(R.ids[1]).go('ISOLATEOBJECTS'); assert.deepEqual(vis(), [false, true, false], 'önceden gizli kalır');
  R.doc.undo(); assert.deepEqual(vis(), [false, true, true]); R.doc.redo(); assert.deepEqual(vis(), [false, true, false]);
  R.go('UNISOLATEOBJECTS'); assert.deepEqual(vis(), [true, true, true]);
   assert.equal(R.doc.order.length, 3, 'nesneler silinmez');
  assert.match(writeDxf2004(R.doc), /LINE/);
});

test('TIME: süre, kronometre; DATE Jülyen; STATUS metni', () => {
  const R = rig([line(0, 0, 1, 1)]), q = timeOf(R.doc);
  q.since = Date.now() - 3600_000; near(editMs(q), 3600_000, 50); near(gv(R.ed, 'TDINDWG'), 1 / 24, 1e-5);
  R.go('TIME'); assert.match(R.texts[0][1], /01:00:0/); R.go('OFF'); const a = timerMs(q); assert.equal(timerMs(q, Date.now() + 5000), a, 'durdu'); R.go('R', ''); R.idle(); assert.equal(timerMs(q), 0);
  near(julian(new Date(2000, 0, 1, 12, 0, 0).getTime()), 2451545.5, 1e-9);
  R.go('STATUS'); assert.match(R.texts.at(-1)[1], /: 1\n/); near(gv(R.ed, 'VIEWSIZE'), 60);
});

test('PTYPE simgeleri ve uyumluluk değişkenleri', () => {
  assert.equal(PD_STYLES.length, 20); for (const m of PD_STYLES) assert.equal(typeof pointGlyph(m), 'string');
  const R = rig();
  for (const n of ['CMDECHO', 'CMDDIA', 'EXPERT', 'ATTREQ', 'HIGHLIGHT', 'REGENMODE']) { const v = gv(R.ed, n); sv(R.ed, n, 0); assert.equal(gv(R.ed, n), 0, n); sv(R.ed, n, v); }
  assert.throws(() => sv(R.ed, 'CMDECHO', 7)); assert.throws(() => sv(R.ed, 'DATE', 1));
});

test('VIEW: kaydet, pencere, listele, geri çağır, sil; geri alma', () => {
  const R = rig();
  R.go('-VIEW', 'S', 'Plan A'); R.idle();
  const v = R.doc.views.get('PLAN A'); assert.deepEqual([v.w, v.h, v.cx, v.cy], [80, 60, 0, 0]);
  R.go('-VIEW', 'W', 'Detay', '10,10', '30,20'); assert.equal(R.doc.views.size, 2);
  R.go('-VIEW', 'R', 'detay'); assert.deepEqual(R.boxes.at(-1), [[10, 10, 30, 20], 0]);
  R.go('-VIEW', '?'); assert.match(R.texts.at(-1)[1], /Detay/);
  R.go('-VIEW', 'S', 'Detay'); assert.match(R.prompt, /Detay/); R.go('N'); assert.equal(R.doc.views.get('DETAY').w, 20, 'Hayır: değişmez');
  R.go('-VIEW', 'D', 'Detay,Plan A'); assert.equal(R.doc.views.size, 0); R.doc.undo(); assert.equal(R.doc.views.size, 2, 'komut tek adımda geri alınır');
  R.go('-VIEW', 'S', 'a*b'); assert.equal(R.doc.views.size, 2, 'yasak ad');
  R.go('-VIEW', 'R', 'yok'); assert.ok(R.msgs.at(-1)[1]);
});

test('VIEW DXF gidiş-dönüş: yeni yazımda ve kaynak yamada; kaynağın görünümü korunur', async () => {
  const R = rig([line(0, 0, 100, 50)]);
  R.go('-VIEW', 'W', 'Pano Çıkışı', '10,10', '30,20');
  const back = await parseDrawing(writeDxf2004(R.doc));
  const v = back.views.get('PANO ÇIKIŞI'.toLocaleUpperCase('en-US')); assert.ok(v, [...back.views.keys()].join()); assert.deepEqual(viewBox(v), [10, 10, 30, 20]); assert.ok(isPlanView(v));
  const src = fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url), 'latin1');
  const d = await parseDrawing(src); assert.ok(d.views.has('TEST'), 'kaynak görünümü okundu');
  const cnt = (s) => (s.match(/\r?\nVIEW\r?\n/g) || []).length, n0 = cnt(src);
  d.views.set('YENI', sanitizeView({ name: 'Yeni', cx: 5, cy: 5, w: 10, h: 10 })); d.dirty = true;
  const again = await parseDrawing(writeDxf2004(d)); assert.deepEqual([...again.views.keys()].sort(), ['TEST', 'YENI']);
  assert.deepEqual(again.views.get('TEST'), d.views.get('TEST')); assert.equal(n0 > 0, true);
  again.views.delete('TEST'); const l = await parseDrawing(writeDxf2004(again)); assert.deepEqual([...l.views.keys()], ['YENI']);
  const r = viewRecord(v, 'FF', '7'); assert.deepEqual(viewFromPairs(r.slice(3)), v);
});

test('eklenen komutlar kayıtlı; AutoCAD kısa adları', () => {
  for (const c of ['SKETCH', 'SOLID', 'SO', 'BREAKLINE', 'TCIRCLE', 'ARCTEXT', 'TCOUNT', 'OOPS', 'TIME', 'STATUS', 'REGENAUTO', 'PTYPE', 'DDPTYPE', 'VIEW', 'V', '-VIEW', 'VIEWGO', 'ISOLATEOBJECTS']) assert.ok(registry.commands[c], c);
  assert.ok(COMMANDS.REVCLOUD && SYSVARS.entry('OBJECTISOLATIONMODE'));
});

test('FLATTEN: Z ve kot sıfırlanır; eğik düzlem ve 3B tür atlanır; düz çizim değişmez', () => {
  const l = line(0, 0, 10, 10); l.endPoint.z = 5;
  const R = rig([l, line(0, 0, 1, 1), { type: 'LWPOLYLINE', ...B, flag: 0, elevation: 3, constantWidth: 0, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 5, y: 0, bulge: 0 }] }, { type: 'CIRCLE', ...B, center: { x: 0, y: 0, z: 4 }, radius: 2, extrusionDirection: { x: 1, y: 0, z: 0 } }]);
  R.sel(...R.ids).go('FLATTEN'); R.idle();
  assert.equal(R.all('LINE')[0].endPoint.z, 0); assert.equal(R.all('LINE')[0].endPoint.x, 10); assert.equal(R.all('LWPOLYLINE')[0].elevation, 0); assert.equal(R.all('CIRCLE')[0].center.z, 4, 'eğik daire dokunulmaz');
  assert.ok(R.msgs.at(-1)[1]); R.doc.undo(); assert.equal(R.all('LINE')[0].endPoint.z, 5);
  assert.equal(flattenEntity(line(0, 0, 1, 1)), null);
});

test('MREDO, GEOMCONSTRAINT / DIMCONSTRAINT ve LISP değişkenleri', () => {
  for (const set of CP2_SETS) { assert.deepEqual(keywordConflicts(set), []); for (const k of set) { const n = normKw(k); assert.equal(matchKeyword(n.enA, set, { lang: 'tr' })?.id, n.id, n.enA); } }
  const R = rig(); R.go('LINE', '0,0', '1,1', ''); R.go('LINE', '2,0', '3,1', ''); R.doc.undo(); R.doc.undo(); assert.equal(R.doc.order.length, 0);
  R.go('MREDO', 'A'); assert.equal(R.doc.order.length, 2); R.idle();
  R.go('GEOMCONSTRAINT', 'H'); assert.equal(R.ed.tool?.name, 'gc:HOR'); R.ed.cancel();
  assert.equal(gv(R.ed, 'WORLDUCS'), 1); R.ed.setUcs({ o: [5, 6], a: Math.PI / 2 }); assert.equal(gv(R.ed, 'WORLDUCS'), 0); assert.deepEqual(gv(R.ed, 'UCSORG'), [5, 6, 0]); near(gv(R.ed, 'UCSXDIR')[1], 1);
});

test('denetim aracı: belgedeki tablo üretilebilir ve temel komutlar motorda çalışır', async () => {
  const { loadAll, runOne } = await import('../tools/komut-denetimi.mjs');
  const M = await loadAll();
  for (const c of ['LINE', 'COPY', 'DIVIDE', 'SKETCH', 'VIEWGO', 'TCIRCLE']) assert.equal((await runOne(M, c)).kind, 'istem', c);
  assert.equal((await runOne(M, 'YOKBOYLEKOMUT')).kind, 'yok');
  const md = fs.readFileSync(new URL('../docs/arastirma/2026-12-24-komut-denetimi.md', import.meta.url), 'utf8'); assert.match(md, /\| SKETCH \| kısmi \|/);
});
