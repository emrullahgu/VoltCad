// Birimler: LUNITS, LUPREC, AUNITS, AUPREC, ANGBASE, ANGDIR (gösterim, girdi, UNITS / -UNITS, DXF / DWG / .vcad), DIMLUNIT / DIMAUNIT,
// INSUNITS ölçeği, LISP dönüşümleri, alan biçimleri; -LAYER Malzeme / Durum / Açıklama / Uzlaştır
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { gv, sv } from '../src/cmdvars.js';
import { SYSVARS } from '../src/sysvars.js';
import { setHost, getHost } from '../src/ext-api.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import * as PW from '../src/dxf/patchwriter.js';
import { formatLength, parseLength, formatDirection, formatAngle, parseAngle, convertInput, unitsOf, UNIT_METERS } from '../src/units.js';
import { dimString as dimText } from '../src/dim/format.js';
import { retextDim } from '../src/dimblock.js';
import { dsState, createStyle, propsFromStyle } from '../src/dimstyle.js';
import { planInsert } from '../src/block/core.js';
import { unitFactor } from '../src/xref.js';
import { parseNumberFormat, formatNumber } from '../src/fields.js';
import { keywordConflicts } from '../src/prompt.js';
import { Lisp, show } from '../src/lisp.js';
import { DynFields, pointInputText } from '../src/cmdline/dyn.js';
import { CommandEngine } from '../src/cmdengine.js';
import { wblockNative } from '../src/block/wblock.js';

const EXT = new URL('../src/ext/', import.meta.url);
for (const f of fs.readdirSync(EXT).filter((x) => x.endsWith('.js')).sort()) await import(new URL(f, EXT));
const { LAYER_KW } = await import('../src/ext/cmdwrap.js');
const { isUnreconciled } = await import('../src/ext/layeropts.js');
const { materialsStateOf } = await import('../src/ext/materials.js');
const { sampleText } = await import('../src/ext/dimstyle.js');

const env = await createEnv();
const open = (data, name = 'k.dxf') => openDocument(env, name, typeof data === 'string' ? new TextEncoder().encode(data) : data).doc;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
const line = (x = 10) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x, y: 0, z: 0 } });
const dim = (o = {}) => ({ type: 'DIMENSION', _native: true, layer: '0', dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: { x: 0, y: 0, z: 0 }, subDefinitionPoint2: { x: 18.5, y: 0, z: 0 }, definitionPoint: { x: 18.5, y: 5, z: 0 }, textPoint: { x: 9, y: 5, z: 0 }, ...o });

function rig(vars = {}, ents = []) {
  const doc = new CadDocument(), ids = ents.length ? doc.addEntities('x', ents) : [];
  const renderer = {
    canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1000, -1000, 1000, 1000],
    toScreen: (x, y) => [x, -y], toWorld: (x, y) => [x, -y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {},
  };
  const msgs = [], texts = [];
  const app = { renderer, doc, message: (m) => msgs.push(m), prompt: (p) => { app.last = p; }, onTool() {}, showText: (a, b) => texts.push(b) };
  const ed = new Editor(app);
  app.editor = ed;
  setHost({ app, editor: ed, doc, modelDoc: doc, renderer });
  for (const [k, v] of Object.entries(vars)) sv({ doc, app, editor: ed }, k, v);
  const last = () => doc.items.get(doc.order.at(-1))?.e;
  return { doc, ids, ed, app, msgs, texts, last, go(...s) { for (const x of s) ed.input(x); return this; } };
}
const ARCH = { LUNITS: 4, LUPREC: 4 };
const U = (o = {}) => ({ lunits: 2, luprec: 4, aunits: 0, auprec: 2, angbase: 0, angdir: 0, ...o });

// ---------------------------------------------------------------- biçim / çözüm
test('uzunluk biçimleri: bilimsel, ondalık, mühendislik, mimari, kesirli', () => {
  const f = (v, l, p) => formatLength(v, U({ lunits: l, luprec: p }));
  assert.equal(f(15.5, 1, 4), '1.5500E+01'); assert.equal(f(15.5, 2, 4), '15,5'); assert.equal(f(15.5, 3, 4), '1\'-3.5000"');
  assert.equal(f(15.5, 4, 4), '1\'-3 1/2"'); assert.equal(f(15.5, 5, 4), '15 1/2'); assert.equal(f(-0.5, 4, 1), '-1/2"');
  assert.equal(f(11.9999, 4, 4), '1\'-0"', 'inçte yuvarlama fite taşar'); assert.equal(f(11.99999, 3, 2), '1\'-0.00"');
  assert.equal(f(0, 4, 4), '0"'); assert.equal(f(-0.0001, 4, 4), '0"', 'eksi sıfır yok');
});
test('uzunluk girdisi: AutoCAD yazımları; ondalıkta yerel sayı kuralı değişmez', () => {
  const a = U({ lunits: 4 });
  for (const [s, v] of [['1\'6"', 18], ["1'", 12], ['1\'-6 1/2"', 18.5], ["1'6-1/2", 18.5], ['6-1/2', 6.5], ['1/2', 0.5], ['-1\'-3"', -15], ["2.5'", 30], ['7', 7]]) near(parseLength(s, a), v);
  for (const s of ['1/0', "'", 'abc', '1\'x"']) assert.ok(Number.isNaN(parseLength(s, a)), s);
  assert.ok(Number.isNaN(parseLength("1'", U({ lunits: 5 }))), 'kesirlide fit yok');
  for (const s of ['12,5', '10,20', '@5<30', '3.25', '#1,2', '<45']) assert.equal(convertInput(s, U()), s);
  for (const v of [0, 0.5, 3.0625, 18.5, 1234.9375, -77.25]) for (const l of [3, 4, 5]) near(parseLength(formatLength(v, U({ lunits: l, luprec: 4 })), U({ lunits: l })), v);
});
test('açılar: derece/dakika/saniye, grad, radyan, kerteriz; 0 yönü ve saat yönü', () => {
  assert.equal(formatDirection(30.5, U({ aunits: 1, auprec: 4 })), '30d30\'0"'); assert.equal(formatDirection(45, U({ aunits: 2, auprec: 1 })), '50g');
  assert.equal(formatDirection(180, U({ aunits: 3, auprec: 4 })), '3.1416r');
  const s = U({ aunits: 4, auprec: 4 });
  assert.equal(formatDirection(45, s), 'N 45d0\'0" E'); assert.equal(formatDirection(200, s), 'S 70d0\'0" W'); assert.equal(formatDirection(90, s), 'N'); assert.equal(formatDirection(0, s), 'E');
  const c = U({ angbase: Math.PI / 2, angdir: 1 });
  assert.equal(formatDirection(90, c), '0°'); assert.equal(formatDirection(0, c), '90°'); near(parseAngle('90', c), 0); near(parseAngle('90', c, 'rot'), -90); near(parseAngle('90', c, 'size'), 90);
  assert.equal(formatDirection(359.999, U()), '0°', '360 yazılmaz');
  near(parseAngle('N45d30\'E', s), 44.5); near(parseAngle('S 70 W', s), 200); near(parseAngle('50g', U()), 45); near(parseAngle('45d30\'36"', U()), 45.51);
  assert.ok(Number.isNaN(parseAngle('45d75\'', U()))); assert.equal(formatAngle(-90, U({ aunits: 1, auprec: 0 })), '-90d');
  for (const au of [0, 1, 2, 3, 4]) for (const d of [0, 12.5, 90, 133.25, 270, 301]) for (const ad of [0, 1]) { const u = U({ aunits: au, auprec: 8, angdir: ad, angbase: 0.5 }); near(((parseAngle(formatDirection(d, u), u) - d + 540) % 360) - 180, 0, 1e-5); }
});

// ---------------------------------------------------------------- komut satırı
test('mimari birimde çizgi: fit-inç koordinat, göreli kutupsal, kerteriz; doğrudan mesafe', () => {
  const r = rig({ ...ARCH, AUNITS: 4, AUPREC: 4 });
  r.ed.run('LINE'); r.go('1\'6",2\'', '@10\'<N45d0\'0"E', '');
  const e = r.last();
  assert.deepEqual([e.startPoint.x, e.startPoint.y], [18, 24]); near(e.endPoint.x, 18 + 120 * Math.SQRT1_2, 1e-6); near(e.endPoint.y, 24 + 120 * Math.SQRT1_2, 1e-6);
});
test('ANGBASE / ANGDIR kutupsal girdiye bir kez uygulanır', () => {
  const r = rig({ ANGBASE: Math.PI / 2, ANGDIR: 1 });
  r.ed.run('LINE'); r.go('0,0', '@10<90', '');
  near(r.last().endPoint.x, 10, 1e-9); near(r.last().endPoint.y, 0, 1e-9);
});
test('çember yarıçapı ve döndürme: fit-inç ve grad', () => {
  const r = rig({ ...ARCH });
  r.ed.run('CIRCLE'); r.go('0,0', "1'6-1/2");
  near(r.last().radius, 18.5);
  const q = rig({ AUNITS: 2 }, [line()]); q.ed.sel.add(q.ids[0]);
  q.ed.run('ROTATE'); q.go('0,0', '100');
  near(q.doc.items.get(q.ids[0]).e.endPoint.y, 10, 1e-6);
});
test('DIST ve LIST çizim birimiyle yazar', () => {
  const r = rig({ ...ARCH, AUNITS: 1, AUPREC: 0 }, [line(18.5)]);
  r.ed.run('DIST'); r.go('0,0', '18.5,0');
  assert.match(r.msgs.join('\n'), /1'-6 1\/2"/);
  r.ed.sel.add(r.ids[0]); r.ed.run('LIST');
  assert.match([...r.texts, ...r.msgs].join('\n'), /1'-6 1\/2"/);
});

// ---------------------------------------------------------------- UNITS
test('-UNITS: AutoCAD istem sırası; Esc hiçbir değeri değiştirmez; ekleme birimi kısayolu', () => {
  const r = rig(), v = (k) => gv({ doc: r.doc, app: r.app }, k);
  r.ed.run('-UNITS'); r.go('4', '16', '2', '4', '90', 'Y');
  assert.equal(r.ed.tool, null);
  assert.deepEqual(['LUNITS', 'LUPREC', 'AUNITS', 'AUPREC', 'ANGDIR'].map(v), [4, 4, 1, 4, 1]); near(v('ANGBASE'), Math.PI / 2, 1e-12);
  r.ed.run('-UNITS'); r.go('', '', '', '', '', '');
  assert.equal(r.ed.tool, null, 'Enter değerleri korur'); assert.equal(v('LUPREC'), 4); near(v('ANGBASE'), Math.PI / 2, 1e-12);
  r.ed.run('-UNITS'); r.go('2', '3'); r.ed.cancel?.(); assert.equal(v('LUNITS'), 4);
  const q = rig(); q.ed.run('-UNITS'); q.go('9'); assert.ok(q.ed.tool, 'aralık dışı: istem sürer'); q.go('_Millimeters'); assert.equal(q.doc.units, 4); assert.equal(q.ed.tool, null);
});

/** Diyalog için küçük DOM */
function h(tag, attrs = {}, ...kids) {
  const el = { tag, attrs, kids: [], on: {}, style: {}, disabled: !!attrs.disabled, checked: !!attrs.checked, value: attrs.value ?? '', textContent: '',
    addEventListener(n, f) { (el.on[n] ||= []).push(f); }, append(...c) { el.kids.push(...c.flat()); }, replaceChildren(...c) { el.kids = c.flat(); },
    fire(n) { for (const f of el.on[n] || []) f({}); } };
  el.append(...kids);
  if (tag === 'select') el.value = (el.kids.find((k) => k.attrs?.selected) || el.kids[0])?.attrs.value ?? '';
  return el;
}
const byU = (root, k) => { for (const c of root.kids || []) { if (c?.attrs?.['data-u'] === k) return c; const q = c?.kids && byU(c, k); if (q) return q; } return null; };
test('UNITS iletişim kutusu: seçimler, örnek çıktı, geçersiz açı uygulanmaz', () => {
  const r = rig(); let form = null, closed = 0;
  const host = getHost(); host.h = h; host.openDlg = (fn) => { form = h('form'); fn(form, () => {}, () => { closed++; }); };
  r.ed.run('UNITS');
  const g = (k) => byU(form, k), set = (k, v, ev = 'change') => { g(k).value = v; g(k).fire(ev); };
  assert.equal(g('lunits').kids.length, 5); assert.equal(g('luprec').kids.length, 9); assert.equal(g('insunits').kids.length, 21);
  set('lunits', '4'); set('luprec', '3'); assert.match(g('sample').textContent, /^1 1\/2", 2", 0"/); set('aunits', '1'); set('auprec', '0');
  g('angdir').checked = true; g('angdir').fire('change'); set('insunits', '1');
  set('base', 'x'); assert.equal(g('baseval').disabled, false); set('baseval', 'abc', 'input'); g('ok').attrs.onclick();
  assert.equal(closed, 0); assert.equal(gv({ doc: r.doc, app: r.app }, 'LUNITS'), 2, 'geçersiz açı: uygulanmadı');
  set('baseval', "30d30'", 'input'); g('ok').attrs.onclick();
  assert.equal(closed, 1);
  const v = (k) => gv({ doc: r.doc, app: r.app }, k);
  assert.deepEqual(['LUNITS', 'LUPREC', 'AUNITS', 'AUPREC', 'ANGDIR'].map(v), [4, 3, 1, 0, 1]); near(v('ANGBASE'), (30.5 * Math.PI) / 180, 1e-12); assert.equal(r.doc.units, 1);
});

// ---------------------------------------------------------------- dosya
const VARS = { LUNITS: 3, LUPREC: 0, AUNITS: 4, AUPREC: 0, ANGDIR: 1, ANGBASE: Math.PI / 6 };
const check = (d, what) => { for (const [k, v] of Object.entries(VARS)) near(gv({ doc: d, app: {} }, k), v, 1e-9, what + k); };
test('birimler DXF, DWG, .vcad ve kaynak yamasında korunur', () => {
  const { doc } = rig(VARS, [line()]);
  const txt = writeDxf2004(doc), d2 = open(txt); check(d2, 'dxf ');
  const w = writeDwgFromDxf(writeDxf2004(doc, DWG_DXF_OPTS), { lib: env.lib, backend: 'js', dwgType: 0 });
  check(open(w.data ?? w.bytes ?? w, 'a.dwg'), 'dwg ');
  const d3 = new CadDocument(); d3.loadNative(JSON.parse(JSON.stringify(doc.toNative())), 'a.vcad'); check(d3, 'vcad ');
  sv({ doc: d2, app: {} }, 'LUNITS', 5); d2.dirty = true;
  const t2 = writeDxf2004(d2);
  assert.equal(PW.lastPatchReport.mode, 'patch'); const d4 = open(t2);
  assert.equal(gv({ doc: d4, app: {} }, 'LUNITS'), 5); near(gv({ doc: d4, app: {} }, 'ANGBASE'), Math.PI / 6);
});

// ---------------------------------------------------------------- ölçüler
test('ölçü yazısı DIMLUNIT / DIMAUNIT ile yazılır; stil DXF turunda korunur', () => {
  assert.equal(dimText({ _dv: { DIMLUNIT: 4, DIMFRAC: 2 }, _prec: 4 }, 18.5), '1\'-6 1/2"'); assert.equal(dimText({ _dv: { DIMLUNIT: 4, DIMFRAC: 2 }, _prec: 4 }, 24), "2'"); assert.equal(dimText({ _dv: { DIMLUNIT: 5, DIMFRAC: 2 }, _prec: 2, text: '<> typ' }, 2.25), '2 1/4 typ');
  assert.equal(dimText({ _prec: 2 }, 18.5), '18,5', 'ondalık değişmedi');
  const doc = new CadDocument(), s = dsState(doc);
  createStyle(s.tbl, 'MIM'); Object.assign(s.tbl.MIM, { DIMLUNIT: 4, DIMAUNIT: 1, DIMFRAC: 2, DIMDEC: 3, DIMTXT: 2.5, DIMASZ: 2.5 });
  doc.addEntities('ö', [dim({ styleName: 'MIM', ...propsFromStyle(s.tbl.MIM, {}) }), dim({ _dv: { DIMLUNIT: 5, DIMFRAC: 2 }, _prec: 3 })]);
  assert.match(sampleText(s.tbl.MIM), /^102'-10 5\/8"$/);
  const d2 = open(writeDxf2004(doc)), D = [...d2.items.values()].map((i) => i.e);
  assert.equal(d2._dimStyles.tbl.MIM.DIMLUNIT, 4); assert.equal(d2._dimStyles.tbl.MIM.DIMAUNIT, 1); assert.equal(D.length, 2);
  const texts = [...d2.blocks.values()].flatMap((b) => b.entities || []).map((e) => e.text?.text ?? e.text).filter((x) => typeof x === 'string');
  assert.ok(texts.some((x) => x.includes('1\'-6 1/2"')), texts.join('|')); assert.ok(texts.some((x) => x.includes('18 1/2')));
});
test('stil ve ölçü birimi tek modelde: DIMSTYLE kaydında 277 ve 275 birer kez', () => {
  const doc = new CadDocument(), s = dsState(doc);
  createStyle(s.tbl, 'TEK'); Object.assign(s.tbl.TEK, { DIMLUNIT: 4, DIMAUNIT: 1 });
  doc.addEntities('ö', [dim({ styleName: 'TEK', ...propsFromStyle(s.tbl.TEK, {}) })]);
  const L = writeDxf2004(doc).replaceAll('\r', '').split('\n').map((x) => x.trim()), P = [];
  for (let i = 0; i + 1 < L.length; i += 2) P.push([L[i], L[i + 1]]);
  const a = P.findIndex(([c, v], i) => c === '2' && v === 'TEK' && P.slice(Math.max(0, i - 6), i).some((q) => q[0] === '100' && q[1] === 'AcDbDimStyleTableRecord'));
  assert.ok(a > 0); const end = P.findIndex((q, i) => i > a && q[0] === '0'), R = P.slice(a, end);
  assert.deepEqual(R.filter((q) => q[0] === '277').map((q) => q[1]), ['4']); assert.deepEqual(R.filter((q) => q[0] === '275').map((q) => q[1]), ['1']);
  const e = [...doc.items.values()][0].e; assert.equal(e._dv.DIMLUNIT, 4); assert.ok(!('_lunit' in e) && !('_aunit' in e));
});
test('dosyadan gelen mimari ölçünün yazısı ölçeklenince mimari kalır (yığılmış kesir dahil)', () => {
  const dd = { lunit: 4, dec: 4, lfac: 1 };
  for (const t of ['1\'-6 1/2"', '\\A1;1\'-6{\\H0.7x;\\S1/2;}"']) {
    const e = [{ type: 'MTEXT', text: t }];
    assert.ok(retextDim(e, { text: '', m: 18.5 }, { text: '', m: 37 }, dd), t);
    assert.match(e[0].text, /3'-1"$/, t);
  }
  const x = [{ type: 'MTEXT', text: '5"' }]; assert.equal(retextDim(x, { text: '', m: 18.5 }, { text: '', m: 37 }, dd), false); assert.equal(x[0].text, '5"');
});

// ---------------------------------------------------------------- INSUNITS
test('ekleme birimi ölçeği: bütün INSUNITS kodları blok ve dış referansta', () => {
  assert.equal(Object.keys(UNIT_METERS).length, 24);
  const doc = new CadDocument(); doc.units = 4;
  for (const [u, k] of [[1, 25.4], [2, 304.8], [6, 1000], [10, 914.4], [14, 100], [21, 1200000 / 3937], [0, 1]]) {
    doc.blocks.set('B', { name: 'B', units: u, basePoint: { x: 0, y: 0 }, entities: [line()] });
    near(planInsert(doc, 'B', { pt: [0, 0] }).insert.xScale, k, 1e-6);
    near(unitFactor(u, 4), k, 1e-6);
  }
});

// ---------------------------------------------------------------- LISP ve alanlar
test('LISP rtos / angtos / distof / angtof kipleri ve çizim varsayılanları', async () => {
  const { doc } = rig(), lisp = new Lisp({ doc, print() {} }), ev = async (s) => show(await lisp.evalString(s));
  assert.equal(await ev('(rtos 18.5 4 4)'), '"1\'-6 1/2\\""'); assert.equal(await ev('(rtos 1.5 2 3)'), '"1.500"'); assert.equal(await ev('(rtos 1.5)'), '"1.5000"');
  assert.equal(await ev('(angtos 0.785398163397448 1 4)'), '"45d0\'0\\""'); assert.equal(await ev('(angtos 0.785398163397448)'), '"45"');
  assert.equal(await ev('(distof "1\'6" 4)'), '18.0'); assert.equal(await ev('(distof "2,5")'), '2.5');
  sv({ doc, app: {} }, 'LUNITS', 5); sv({ doc, app: {} }, 'LUPREC', 2); assert.equal(await ev('(rtos 2.25)'), '"2 1/4"');
});
test('alan biçimi: %lu3–6 ve %au', () => {
  const f = (v, s, c = {}) => formatNumber(v, parseNumberFormat(s, c, { syntax: 'acad' }));
  assert.equal(f(18.5, '%lu4%pr4'), '1\'-6 1/2"'); assert.equal(f(2.25, '%lu5%pr2'), '2 1/4'); assert.equal(f(2.25, '%lu2%pr2'), '2.25');
  assert.equal(f(2.25, '%lu6%pr2', { unitCfg: { lunits: 5 } }), '2 1/4'); assert.equal(f(45.5, '%au1%pr4'), '45d30\'0"'); assert.equal(f(45, '%au0%pr1'), '45.0');
});

// ---------------------------------------------------------------- -LAYER
test('-LAYER Açıklama, Malzeme, Durum, Uzlaştır', () => {
  assert.deepEqual(keywordConflicts(LAYER_KW), []);
  const r = rig(), { doc } = r; doc.addLayer('A1'); doc.addLayer('A2');
  r.ed.run('-LAYER');
  r.go('_D', 'Şalt odası', 'A*'); assert.equal(doc.layers.get('A1').desc, 'Şalt odası'); assert.equal(doc.layers.get('A2').desc, 'Şalt odası'); assert.equal(doc.layers.get('0').desc, undefined);
  r.go('_Description', '.', 'A2'); assert.equal(doc.layers.get('A2').desc, undefined);
  r.go('_MAT', '?'); const name = r.msgs.at(-1).split(', ')[1]; r.go(name, 'A1'); assert.equal(materialsStateOf(doc).assign.layers[0].pattern, 'A1');
  r.go('MAL', '.', 'A1'); assert.equal(materialsStateOf(doc).assign.layers.length, 0);
  r.go('DUR', 'S', 'İLK', '', 'Kapat', 'A1'); assert.equal(doc.layers.get('A1').off, true);
  r.go('_A', '_R', 'İLK', ''); assert.equal(!!doc.layers.get('A1').off, false, 'durum geri yüklendi');
  r.go('UZ'); assert.match(r.msgs.at(-1), /LAYEREVAL/);
  SYSVARS.set('LAYEREVAL', 2, { ctx: { doc, app: r.app } }); doc.addLayer('YENİ');
  assert.ok(isUnreconciled(doc, 'YENİ') && !isUnreconciled(doc, 'A1'));
  r.go('_E', '*'); assert.equal(isUnreconciled(doc, 'YENİ'), false); r.go(''); assert.equal(r.ed.tool, null);
  const d = new CadDocument(); d.loadNative(JSON.parse(JSON.stringify(doc.toNative())), 'a.vcad'); d.addLayer('Z'); assert.ok(isUnreconciled(d, 'Z') && !isUnreconciled(d, 'YENİ'));
});
test('katman açıklaması DXF turunda ve kaynak yamasında korunur', () => {
  const { doc } = rig({}, [line()]); doc.addLayer('PANO', '#ff0000', { desc: 'Dağıtım panosu ğşİ', transparency: 30 });
  const d2 = open(writeDxf2004(doc)); assert.equal(d2.layers.get('PANO').desc, 'Dağıtım panosu ğşİ'); assert.equal(d2.layers.get('PANO').transparency, 30);
  d2.layers.get('PANO').desc = 'Yeni'; d2.layers.get('0').desc = 'Sıfır'; d2.dirty = true;
  const t = writeDxf2004(d2); assert.equal(PW.lastPatchReport.mode, 'patch');
  const d3 = open(t); assert.equal(d3.layers.get('PANO').desc, 'Yeni'); assert.equal(d3.layers.get('0').desc, 'Sıfır'); assert.equal(d3.layers.get('PANO').transparency, 30);
});

// ---------------------------------------------------------------- inceleme düzeltmeleri
test('uzunluk girdisi: bozuk fit-inç yazımı sessizce başka sayı olmaz', () => {
  const a = U({ lunits: 4 });
  for (const s of ["1'1'", '--6"', '+-6"', '1,234"', '6"-1/2']) assert.ok(Number.isNaN(parseLength(s, a)), s);
  assert.equal(formatLength(-0.00001, U()), '0');
  const r = rig({ LUNITS: 5 }); r.ed.run('CIRCLE'); r.go('0,0', "1'6"); assert.equal(r.last(), undefined, "kesirlide 1'6 → 16 değil");
});
test('LIST: ölçek katsayısı ve alan fit-inç uzunluğu gibi yazılmaz', () => {
  const r = rig(ARCH, [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 10 }, { type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 2, yScale: 1, rotation: 0 },
    { type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 24, y: 0 }, { x: 24, y: 12 }, { x: 0, y: 12 }] }]);
  for (const i of r.ids) r.ed.sel.add(i);
  r.ed.run('LIST'); const s = r.texts.join('\n');
  assert.match(s, /alan 314,1593 in² \(2,1817 ft²\)/); assert.match(s, /ölçek 2 × 1 /); assert.match(s, /çevre 6'-0"/); assert.match(s, /alan 288 in² \(2 ft²\)/);
});
test('ÖTELE ve DTEXT fit-inç mesafe / yükseklik okur; DTEXT açısı çizimin açı birimindedir', () => {
  const r = rig(ARCH, [line()]); r.ed.run('OFFSET'); r.go("1'6"); assert.match(r.ed.tool.prompt, /1'-6"/);
  const q = rig({ ...ARCH, AUNITS: 1, ANGBASE: Math.PI / 2 }); q.ed.run('TEXT'); q.go('0,0', "1'6"); assert.match(q.ed.tool.prompt, /270d0'/);
});
test('dinamik giriş: yön metni yeniden yazılınca aynı noktayı verir; boşluklu kesir bozulmaz', () => {
  for (const [v, typed] of [[{ ANGBASE: Math.PI / 2 }, '30'], [{ ANGDIR: 1 }, '30'], [{ AUNITS: 2 }, '50'], [{ AUNITS: 4 }, 'N45E']]) {
    const r = rig(v), F = new DynFields('polar', unitsOf(r.doc)), c = { base: [0, 0], cursor: [5, 5], hasBase: true, relative: true };
    F.tab('10', c); const { text } = F.compose(typed, c), p = r.ed.parsePoint(text), a = parseAngle(typed, unitsOf(r.doc)) * Math.PI / 180;
    near(p[0], 10 * Math.cos(a), 1e-6); near(p[1], 10 * Math.sin(a), 1e-6);
  }
  assert.equal(pointInputText('1\'-6 1/2",2\'', { hasBase: true, relative: true, units: U({ lunits: 4 }) }), '@1\'-6-1/2",2\'');
});
test('getangle ANGBASE yönünden, getorient doğudan ölçer', async () => {
  const run = async (vars, answer, f) => { const { doc } = rig(vars); return Number(show(await new Lisp({ doc, print() {}, getPoint: async () => answer }).evalString(`(${f} "x")`))); };
  const B = { ANGBASE: Math.PI / 2 };
  near(await run(B, '30', 'getangle'), Math.PI / 6, 1e-4); near(await run(B, '30', 'getorient'), (2 * Math.PI) / 3, 1e-4);
  near(await run({ ANGDIR: 1 }, '90', 'getangle'), 1.5 * Math.PI, 1e-3); near(await run({}, '-30', 'getangle'), -Math.PI / 6, 1e-4);
});
test('UCS Z dönüşü açı birimini ve yönünü okur', () => {
  const r = rig({ ANGDIR: 1 }); r.ed.run('UCS'); r.go("Z45d30'"); near(r.ed.ucs.a, (-45.5 * Math.PI) / 180, 1e-12);
  const q = rig(); q.ed.run('UCS'); q.go('Z30'); near(q.ed.ucs.a, Math.PI / 6, 1e-12); assert.match(q.msgs.at(-1), /Z 30°/);
});
test('katman açıklaması: tek XDATA grubu, DWG turu, silme, 255 bayt sınırı', () => {
  const { doc } = rig({}, [line()]); doc.addLayer('P', '#ff0000', { desc: 'Şalt ğ' }); doc.addLayer('Q', '#ff0000', { desc: 'ş'.repeat(200) });
  const n = (s) => s.split(/\r?\n/).filter((x, i, a) => x === 'AcAecLayerStandard' && a[i - 1].trim() === '1001').length;
  const d = open(writeDxf2004(doc)); d.layers.get('P').desc = 'Yeni ı';
  const s = writeDxf2004(d, DWG_DXF_OPTS); assert.equal(n(s), 2, 'uygulama grubu yinelenmez');
  assert.ok(s.split(/\r?\n/).every((x) => x.length <= 255)); assert.equal(d.layers.get('Q').desc, 'ş'.repeat(36));
  const w = writeDwgFromDxf(s, { lib: env.lib, backend: 'js', dwgType: 0 }), g = open(w.data ?? w.bytes ?? w, 'a.dwg');
  assert.equal(g.layers.get('P').desc, 'Yeni ı'); delete g.layers.get('P').desc;
  const e = open(writeDxf2004(g)); assert.equal(e.layers.get('P').desc, undefined, 'silinen açıklama geri gelmez'); assert.equal(n(writeDxf2004(g)), 1);
});
test('dosyadan gelen mimari ölçüde DIMZIN uygulanır', () => {
  for (const [zin, want] of [[0, "3'"], [1, '3\'-0"'], [2, "3'"], [3, '3\'-0"']]) { const e = [{ type: 'MTEXT', text: '1\'-6"' }]; assert.ok(retextDim(e, { text: '', m: 18 }, { text: '', m: 36 }, { lunit: 4, dec: 4, lfac: 1, zin })); assert.equal(e[0].text, want); }
});
test('birim değişikliği çizimi kaydedilmemiş yapar; paftadan değişen ekleme birimi modele yazılır', () => {
  const r = rig(); r.doc.dirty = false;
  SYSVARS.set('LUNITS', 2, { ctx: { doc: r.doc, app: r.app } }); assert.equal(r.doc.dirty, false, 'aynı değer');
  r.ed.run('-UNITS'); r.go('4', '', '', '', '', ''); assert.equal(r.doc.dirty, true);
  const lay = { name: 'P1', entities: [], viewports: [] }; r.doc.layouts = [lay]; const pd = r.doc.paperDoc(lay); r.doc.dirty = false;
  SYSVARS.set('INSUNITS', 6, { ctx: { doc: pd, app: r.app } });
  assert.equal(r.doc.units, 6); assert.equal(pd.units, 6); assert.equal(r.doc.dirty, true);
  r.doc.dirty = false; SYSVARS.set('LAYEREVAL', 2, { ctx: { doc: pd, app: r.app } });
  assert.equal(r.doc._layerEval.mode, 2, 'paftadan verilen LAYEREVAL modele yazılır'); assert.equal(r.doc.dirty, true);
  SYSVARS.set('INSUNITS', 4, { ctx: { doc: r.doc, app: r.app } }); assert.equal(pd.units, 4);
  const v = JSON.parse(JSON.stringify(r.doc.toNative())), n = new CadDocument(); n.loadNative(v, 'a.vcad'); assert.equal(n.dirty, false, 'açılış kirli saymaz'); assert.equal(gv({ doc: n, app: {} }, 'LUNITS'), 4);
});
test('ABD ölçme birimli blok (INSUNITS 21) DXF turunda birimini korur ve ölçeklenir', () => {
  const { doc } = rig({}, [line()]); doc.blocks.set('S', { name: 'S', units: 21, basePoint: { x: 0, y: 0 }, entities: [line()] });
  doc.addEntities('x', [{ type: 'INSERT', layer: '0', name: 'S', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  const d = open(writeDxf2004(doc)); assert.equal(d.blocks.get('S').units, 21); near(planInsert(d, 'S', { pt: [0, 0] }).insert.xScale, 1200000 / 3937, 1e-6);
});

// ---------------------------------------------------------------- ikinci inceleme düzeltmeleri
async function script(vars, toks, ents = []) {
  const r = rig(vars, ents);
  await new CommandEngine({ doc: r.doc, editor: r.ed, app: r.app, evalLisp: async () => null, runLispCommand: async () => false }).run(toks);
  return r;
}
test('komut motoru (LISP command, .scr): nokta, uzunluk ve açı çizimin birimiyle okunur', async () => {
  let e = (await script(ARCH, ['LINE', "1'6,2'", "@1'<45", ''])).last();
  assert.deepEqual([e.startPoint.x, e.startPoint.y], [18, 24]); near(e.endPoint.x, 18 + 12 * Math.SQRT1_2); near(e.endPoint.y, 24 + 12 * Math.SQRT1_2);
  e = (await script({ ANGBASE: Math.PI / 2, ANGDIR: 1 }, ['LINE', '0,0', '@10<90', ''])).last(); near(e.endPoint.x, 10); near(e.endPoint.y, 0);
  assert.equal((await script(ARCH, ['CIRCLE', '0,0', "1'6-1/2"])).last().radius, 18.5);
  for (const a of ['100', 100]) near((await script({ AUNITS: 2 }, ['ROTATE', 'ALL', '', '0,0', a], [line()])).last().endPoint.y, 10);
  near((await script({ ANGDIR: 1 }, ['ROTATE', 'ALL', '', '0,0', 90], [line()])).last().endPoint.y, -10);
  e = (await script({}, ['TEXT', '0,0', '2.5', '30', 'x'])).last(); near(e.rotation, Math.PI / 6); assert.equal(e.textHeight, 2.5);
  await assert.rejects(script(ARCH, ['CIRCLE', '0,0', "1'1'"]));
  assert.equal((await script({}, ['LAYER', 'N', 'A1', 'D', 'Şalt odası', 'A1', ''])).doc.layers.get('A1').desc, 'Şalt odası');
});
test('açı isteminde ondalık virgül AUNITS birimini ve yönü atlamaz', () => {
  near(Number(convertInput('50,5', U({ aunits: 2 }), { kind: 'angle', angle: 'rot' })), 45.45); near(Number(convertInput('30,5', U({ angbase: Math.PI / 2 }), { kind: 'angle' })), 120.5);
  assert.equal(convertInput('45,5', U(), { kind: 'angle' }), '45,5', 'ondalık derecede girdi değişmez');
  const r = rig({ AUNITS: 2 }, [line()]); r.ed.sel.add(r.ids[0]); r.ed.run('ROTATE'); r.go('0,0', '50,0');
  near(r.doc.items.get(r.ids[0]).e.endPoint.y, 10 * Math.SQRT1_2);
  near(parseAngle("45d30'36''", U()), 45.51);
});
test('getdist geçersiz fit-inç yazımında çökmez, yeniden sorar (AutoCAD); angtof kip verilmeden derece/dakika okur', async () => {
  const { doc } = rig(ARCH), ev = async (s, ans) => show(await new Lisp({ doc, print() {}, getPoint: async () => ans.shift() }).evalString(s));
  const ans = ["1'1'", "1'6"]; assert.equal(await ev('(getdist "x")', ans), '18.0'); assert.equal(ans.length, 0);
  near(Number(await ev('(angtof "45d30\'")')), (45.5 * Math.PI) / 180, 1e-4); near(Number(await ev('(angtof "45")')), Math.PI / 4, 1e-4);
});
test('dinamik giriş: X kilitliyken Y alanına yazılan "Y,Z" fit-inçte X değerini atmaz', () => {
  const r = rig(ARCH), c = { base: [0, 0], cursor: [5, 5], hasBase: true, relative: true, units: unitsOf(r.doc) }, F = new DynFields('rxy', unitsOf(r.doc));
  F.tab("1'", c); r.ed.tool = { base: () => [0, 0], onPoint() {} };
  assert.deepEqual(r.ed.parsePoint(F.compose("2',3'", c).text), [12, 24, 36]);
});
test('arka plandaki sekmenin kurtarma kaydı ve WBLOCK çizim birimlerini taşır', () => {
  const bg = rig({ ...VARS, LUPREC: 0 }, [line()]).doc; rig(); // ikinci belge etkin
  assert.notEqual(getHost().modelDoc, bg);
  const d = new CadDocument(); d.loadNative(JSON.parse(JSON.stringify(bg.toNative())), 'a.vcad'); check(d, 'sekme ');
  const w = new CadDocument(); w.loadNative(JSON.parse(JSON.stringify(wblockNative(bg, { source: 'objects', ids: [...bg.items.keys()] }).native)), 'w.vcad'); check(w, 'wblock ');
  check(open(writeDxf2004(w)), 'wblock dxf ');
});

// ---------------------------------------------------------------- üçüncü inceleme düzeltmeleri
test("ELEV, DIMDLI ve ZOOM yüksekliği fit-inç okur; 1' sessizce 1 olmaz", () => {
  const r = rig(ARCH);
  r.ed.run('ELEV'); r.go("1'1'"); assert.match(r.msgs.at(-1), /Geçersiz giriş/); r.go("1'", '1/2'); assert.match(r.msgs.at(-1), /1'-0".*1\/2"/);
  r.ed.run('ELEV'); assert.match(r.ed.tool.prompt, /<1'-0">/); r.go('0', '0');
  r.ed.run('DIMDLI'); r.go("1'"); assert.match(r.msgs.at(-1), /DIMDLI = 1'-0"/); r.ed.run('DIMDLI'); r.go('0');
  r.ed.run('ZOOM'); r.go('C', '0,0'); assert.match(r.ed.tool.prompt, /5'-0"/); r.go("10'"); assert.equal(r.ed.tool, null); near(r.ed.r.view.s, 600 / 120);
  const q = rig(); q.ed.run('ZOOM'); q.go('C', '0,0', '2,5'); near(q.ed.r.view.s, 240, 1e-9);
});
test('mimari birimde ölçü yazısı ve devre no metindir, sayıya çevrilmez', () => {
  const r = rig(ARCH); r.ed.run('DIM'); r.go('0,0', "5',0", 'T', '3/4"', "0,1'"); assert.equal(r.last().text, '3/4"');
  const q = rig(ARCH); q.ed.run('DEVREBALON'); q.go('0,0', "1',1'", '', '1/2', '3/4'); assert.deepEqual(q.last()._ml.attrs, { DEVRE: '1/2', KESIT: '3/4' });
});
test("ölçek 1' → 1 sayılmaz; YUVARLA, ÖTELE ve ANGBASE değeri çizimin birimiyle yazar", () => {
  const r = rig(ARCH, [line()]); r.ed.sel.add(r.ids[0]); r.ed.run('SCALE'); r.go('0,0', "1'"); assert.ok(r.ed.tool, 'istem sürer'); r.go('1/2'); near(r.doc.items.get(r.ids[0]).e.endPoint.x, 5);
  r.ed.run('FILLET'); r.go('R', '1/2"'); assert.match(r.ed.tool.prompt, /R=1\/2"/);
  const q = rig(); q.ed.run('ANGBASE'); q.go('45'); assert.equal(q.msgs.at(-1), 'ANGBASE = 45');
  q.ed.run('SETVAR'); q.go('ANGBASE'); assert.match(q.ed.tool.prompt, /<45>/, 'gösterilen değer yazılınca aynı kalır'); q.go('45'); near(gv({ doc: q.doc, app: q.app }, 'ANGBASE'), Math.PI / 4, 1e-12);
});
test('0 haneli radyanda 320° sıfır yazılmaz; ondalık kipte distof kesri okur', async () => {
  assert.equal(formatDirection(320, U({ aunits: 3, auprec: 0 })), '6r'); assert.equal(formatDirection(359.9999, U({ aunits: 3, auprec: 2 })), '0r');
  const ev = async (s) => show(await new Lisp({ doc: rig().doc, print() {} }).evalString(s));
  assert.equal(await ev('(distof "1/2")'), '0.5'); assert.equal(await ev('(distof "6-1/2")'), '6.5'); assert.equal(await ev('(distof "2.5")'), '2.5');
});

// ---------------------------------------------------------------- dördüncü inceleme düzeltmeleri
test('mimari birimde ad ve öznitelik değeri sayıya çevrilmez, harfli girdiyi araç çözer', async () => {
  const r = rig(ARCH); r.ed.run('ARIZASIM'); assert.ok(r.ed.tool, 'araç açık');
  for (const s of ['1/3', 'P1/3']) { r.go(s); assert.match(r.msgs.at(-1), new RegExp(`"${s}" bulunamadı`)); }
  getHost().project = () => null; r.ed.cancel?.(); r.ed.run('IMPACT'); r.go('1/3'); assert.match(r.msgs.at(-1), /1\/3/);
  const q = rig(ARCH); q.ed.run('-DIMSTYLE'); q.go('S', '3/4'); assert.ok(!Object.keys(q.doc._dimStyles?.tbl || {}).includes('0.75')); assert.doesNotMatch(q.msgs.join('|'), /0[.,]75/);
  const { registry } = await import('../src/ext-api.js');
  const m = rig(ARCH); // metre isteyen çubuk yüksekliği: 1' 12 m olmaz
  const tool = registry.tools.lps_rodplace(m.ed); m.ed.tool = tool; const p0 = tool.prompt; m.go("1'"); assert.match(m.msgs.at(-1), /Geçersiz giriş/); assert.equal(tool.prompt, p0);
});
test('kılavuz blok özniteliği 1/2 metindir', async () => {
  const { setSysvar } = await import('../src/ext-api.js'), { styleTable, normalizeStyle } = await import('../src/mleader.js');
  const r = rig(ARCH);
  r.doc.blocks.set('ETK', { name: 'ETK', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'ATTDEF', layer: '0', tag: 'KOD', prompt: 'KOD', text: '', startPoint: { x: 0, y: 0, z: 0 }, textHeight: 1 }] });
  styleTable(r.doc).ETKS = normalizeStyle({ kind: 'block', block: 'ETK', h: 5 }, 'ETKS');
  setSysvar('CMLEADERSTYLE', 'ETKS');
  try { r.ed.run('MLEADER'); r.go('0,0', "1',1'", ''); assert.equal(r.ed.tool.phase, 'att'); r.go('1/2'); assert.equal(r.last()._ml.attrs.KOD, '1/2'); } finally { setSysvar('CMLEADERSTYLE', 'Standard'); }
});
test("uzunluk isteyen istemler fit-inç okur: COPYM dizi aralığı, -ARRAY açısı, -HATCH çizgi aralığı", () => {
  const r = rig(ARCH, [line()]); r.ed.sel.add(r.ids[0]); r.ed.run('COPYM'); r.go('0,0', 'A', '1', '2', "1'6"); near(r.last().startPoint.x, 18);
  const q = rig({ AUNITS: 2 }, [line()]); q.ed.sel.add(q.ids[0]); q.ed.run('-ARRAY'); q.go('P', '0,0', '2', '100', 'Y'); // 100 grad = 90°
  near(q.last().endPoint.x, 0, 1e-9); near(q.last().endPoint.y, 10, 1e-9);
  const w = rig(ARCH); w.ed.run('-HATCH'); w.go('P', 'U', '0', "1'"); assert.match(w.ed.tool.prompt, /çift yönlü/); w.go('N'); w.go('P', 'U', ''); assert.match(w.ed.tool.prompt, /<1'-0">/);
});
test('betikte kesir ondalık birimde de okunur (komut satırı gibi)', async () => {
  near((await script({}, ['CIRCLE', '0,0', '1/2'])).last().radius, 0.5); near((await script({}, ['CIRCLE', '0,0', '1-3/4'])).last().radius, 1.75);
  await assert.rejects(script(ARCH, ['ZOOM', 'C', '0,0', "1'1'"]), /geçersiz ölçek/); // eskiden sessizce geçerli yükseklik kalırdı
});
test('UNITS iletişim kutusu: yazılmayan 0 yönü gösterim duyarlığına yuvarlanmaz', () => {
  const A = (45.4321 * Math.PI) / 180, r = rig({ ANGBASE: A, AUPREC: 0 }); let form = null;
  const host = getHost(); host.h = h; host.openDlg = (fn) => { form = h('form'); fn(form, () => {}, () => {}); };
  const g = (k) => byU(form, k), base = () => gv({ doc: r.doc, app: r.app }, 'ANGBASE');
  r.ed.run('UNITS'); assert.equal(g('baseval').value, '45°'); g('ok').attrs.onclick(); assert.equal(base(), A);
  r.ed.run('UNITS'); g('aunits').value = '3'; g('aunits').fire('change'); g('ok').attrs.onclick(); near(base(), A, 1e-9);
  r.ed.run('UNITS'); g('base').value = '90'; g('base').fire('change'); g('base').value = 'x'; g('base').fire('change'); g('ok').attrs.onclick(); near(base(), Math.PI / 2, 1e-12);
  r.ed.run('UNITS'); g('base').value = 'x'; g('base').fire('change'); g('baseval').value = ''; g('baseval').fire('input'); g('ok').attrs.onclick(); near(base(), Math.PI / 2, 1e-12); assert.match(g('err').textContent, /Geçersiz açı/);
});
test('359,5° tam sayıya yuvarlanınca 360 değil 0 yazılır; 320° 0 haneli radyanda 6r kalır', () => {
  assert.equal(formatDirection(359.5, U({ auprec: 0 })), '0°'); assert.equal(formatDirection(359.5, U({ aunits: 1, auprec: 0 })), '0d');
  assert.equal(formatDirection(359.4, U({ auprec: 0 })), '359°'); assert.equal(formatDirection(320, U({ aunits: 3, auprec: 0 })), '6r');
});
test("kesirli ve bilimsel birimde de ölçek 1' → 1 sayılmaz", () => {
  for (const LUNITS of [1, 5]) { const r = rig({ LUNITS }, [line()]); r.ed.sel.add(r.ids[0]); r.ed.run('SCALE'); r.go('0,0', "2'"); assert.ok(r.ed.tool, 'istem sürer'); near(r.doc.items.get(r.ids[0]).e.endPoint.x, 10); r.go('2'); near(r.last().endPoint.x, 20); }
});
test('ondalık birimde kesir ÖTELE, ELEV ve DIMDLI isteminde de okunur (DAİRE gibi)', () => {
  const r = rig({}, [line()]); r.ed.run('OFFSET'); r.go('1-1/8'); near(gv({ doc: r.doc, app: r.app }, 'OFFSETDIST'), 1.125); r.ed.cancel();
  r.ed.run('DIMDLI'); r.go('1/2'); assert.match(r.msgs.at(-1), /DIMDLI = 0,5/); r.ed.run('DIMDLI'); r.go('0');
  r.ed.run('ELEV'); r.go('1/2', '0'); assert.match(r.msgs.at(-1), /yükseklik 0,5/); r.ed.run('ELEV'); r.go('0', '0');
  const q = rig(); q.ed.run('DIM'); q.go('0,0', '5,0', 'T', '3/4', '0,1'); assert.equal(q.last().text, '3/4', 'metin istemi çevrilmez');
});
test('mimari birimde kullanıcı adı ve DTEXT stil adı metindir', () => {
  const r = rig(ARCH); r.ed.run('-GUNLUK'); r.go('U', '1/2'); assert.equal(r.msgs.at(-1), 'Kullanıcı: 1/2');
  r.ed.run('TEXT'); r.go('S', '1/2'); assert.equal(r.msgs.at(-1), 'Yazı stili yok: 1/2');
});
test('-LAYER: Uzlaştır <*> Enter, eşleşmeyen adlar, uzun açıklama, durum güncelleme iletisi', () => {
  const r = rig(), { doc } = r; doc.addLayer('A1'); SYSVARS.set('LAYEREVAL', 2, { ctx: { doc, app: r.app } }); doc.addLayer('Y1'); doc.addLayer('Y2');
  r.ed.run('-LAYER'); r.go('_E', ''); assert.equal(r.msgs.at(-1), '2 katman uzlaştırıldı'); assert.ok(!isUnreconciled(doc, 'Y1') && !isUnreconciled(doc, 'Y2'));
  r.msgs.length = 0; r.go('_OFF', 'A1,YOK'); assert.equal(doc.layers.get('A1').off, true); assert.deepEqual(r.msgs, ['Eşleşen katman yok: YOK']);
  r.go('_D', 'x'.repeat(256)); assert.match(r.msgs.at(-1), /255/); r.go('kısa', 'A1'); assert.equal(doc.layers.get('A1').desc, 'kısa');
  r.go('_A', '_S', 'D1'); assert.match(r.msgs.at(-1), /kaydedildi/); r.go('_S', 'D1'); assert.match(r.msgs.at(-1), /güncellendi/);
});
test('-LAYER değişiklikleri geri alınır; ikiz renk indeksi (10) korunur', () => {
  const r = rig({}, [line()]), { doc } = r; doc.addLayer('A1', '#00ff00'); const L = doc.layers.get('A1'), n = doc.undoStack.length;
  r.ed.run('-LAYER'); r.go('_C', '10', 'A1', '_D', 'not', 'A1', '_LO', 'A1', '');
  assert.equal(L.aci, 10); assert.equal(L.color, '#ff0000'); assert.equal(doc.undoStack.length, n + 1, 'komut tek adımdır');
  assert.equal(open(writeDxf2004(doc)).layers.get('A1').aci, 10, 'kaydedip açınca 1 olmaz');
  doc.undo(); assert.ok(!L.locked); assert.equal(L.desc, undefined); assert.equal(L.color, '#00ff00'); assert.equal(L.aci, undefined);
  assert.equal(doc.items.size, 1, 'çizgi yerinde'); doc.redo(); assert.equal(L.aci, 10);
  r.ed.run('-LAYER'); r.go('_LO', 'A1', '_LO', 'A1', ''); assert.equal(doc.undoStack.length, n + 1, 'değişiklik yoksa adım yok');
});
