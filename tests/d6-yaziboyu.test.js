// Yazı boyu, dosya yazısı ve küçük arayüz düzeltmeleri: R2007+ DXF'te MULTILEADER yazısı, TEXTSIZE, plana konan notların boyu…
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { CadDocument } from '../src/document.js';
import { parseDrawing } from '../src/parsecore.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { bindTextSize, adoptCurrent } from '../src/props/current.js';
import { dxfToDwgR2000 } from '../src/dwg/r2000.js';
import { snapshotDoc, planInplace } from '../src/dwg/inplace/plan.js';
import { saveInplace } from '../src/dwg/inplace/save.js';
import { libredwgSnapshot } from '../src/dwg/inplace/verify.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/dxfpatch.js';
import '../src/ext/propspalette.js';
import '../src/ext/vcad2.js';
import '../src/ext/annot.js';
import { buildMLeader, normalizeStyle } from '../src/mleader.js';

let libP; const lib = () => (libP ||= LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url))));
const read = async (bytes, name = 'x.dxf', o = {}) => parseDrawing(await lib(), { Dwg_File_Type, Dwg_Object_Type }, name, new Uint8Array(bytes).slice().buffer, o);
const LINE = (a, b) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: a[0], y: a[1], z: 0 }, endPoint: { x: b[0], y: b[1], z: 0 } });

test('R2007+ DXF: MULTILEADER yazısı doğru ve her okumada aynı', async () => {
  const doc = new CadDocument(), T = ['xx\\P\\pxt1;xx', 'ŞALT ığ', 'ABC', 'uzun açıklama '.repeat(40).trim()];
  doc.addEntities('m', T.map((text, i) => buildMLeader({ leaders: [[[0, i * 100], [40, i * 100 + 10]]], landing: [100, i * 100 + 80], text, style: normalizeStyle({ h: 10 }), props: { layer: '0', colorIndex: 256 } })));
  const s0 = writeDxf2004(doc), s = s0.replace(/\\U\+([0-9A-F]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
  for (const v of ['AC1018', 'AC1021', 'AC1032']) {
    const b = new TextEncoder().encode(v === 'AC1018' ? s0 : s.replace('AC1018', v).replace(/ANSI_125\d/, 'ANSI_1254')); // kendi XDATA'mız değil, okuyucunun verdiği yazı sınanır
    for (let i = 0; i < 3; i++) {
      const db = await read(b);
      assert.deepEqual(db.entities.filter((e) => /^MULTILEADER$/.test(e.type)).map((e) => e.textContent), T, `${v} okuma ${i + 1}`);
    }
  }
});

const sizeApp = (doc) => { const app = bindTextSize({ doc, textHeight: null }), ed = { app, doc, currentLayer: '0', currentColor: 256 }; return { app, ed }; };
const openAs = async (bytes, name) => { const db = await read(bytes, name), doc = new CadDocument(); const a = sizeApp(doc); doc.load(db, name); adoptCurrent(a.ed, doc, doc.header); return { doc, ...a }; };

test('TEXTSIZE tam 2,5 / 0,2: kullanıcı verdiyse DXF ve DWG açılışında korunur, dokunulmamış varsayılan verilmiş sayılmaz', async () => {
  for (const v of [2.5, 0.2]) {
    const doc = new CadDocument(), { app } = sizeApp(doc); doc.addEntities('ç', [LINE([0, 0], [9, 0])]);
    const bare = writeDxf2004(doc); assert.equal((await openAs(new TextEncoder().encode(bare), 'a.dxf')).app.textHeight, null, 'verilmedi');
    app.textHeight = v;
    const s = writeDxf2004(doc);
    assert.equal((await openAs(new TextEncoder().encode(s), 'a.dxf')).app.textHeight, v, 'DXF');
    assert.equal((await openAs(dxfToDwgR2000(s).bytes, 'a.dwg')).app.textHeight, v, 'DWG');
    // kaynak yaması: başlıktaki değer aynı kalsa da verilmiş olduğu yazılır
    const b = await openAs(new TextEncoder().encode(bare.replace(/(\$TEXTSIZE\r?\n\s*40\r?\n)[^\r\n]*/, `$1${v}`)), 'b.dxf');
    assert.equal(b.app.textHeight, null); b.app.textHeight = v;
    assert.equal((await openAs(new TextEncoder().encode(writeDxf2004(b.doc)), 'b.dxf')).app.textHeight, v, 'yama');
  }
});

test('TEXTSIZE var olan DWG üzerine yerinde yazılır (R2000, R2018); öteki başlık alanları ve nesneler aynı', async () => {
  const L = await lib();
  for (const f of ['example_2000.dwg', 'example_2018.dwg']) {
    const src = new Uint8Array(readFileSync(new URL('../samples/' + f, import.meta.url))), { doc, app } = await openAs(src, f);
    const file = libredwgSnapshot(L, src).textSize, snap = snapshotDoc(doc, { version: '', layers: [], textSize: file });
    assert.deepEqual(planInplace(doc, snap).ops, [], 'verilmemiş ya da dosyadaki değer: yazılmaz');
    for (const v of [180, 1, 2.5]) {
      app.textHeight = v;
      const p = planInplace(doc, snap); assert.ok(p.ok); assert.deepEqual(p.ops, v === file ? [] : [{ op: 'header', name: 'TEXTSIZE', value: v }]);
      const add = { op: 'add', type: 'LINE', p1: { x: 0, y: 0 }, p2: { x: 1, y: 5 }, layer: 0x10 };
      for (const ops of [[{ op: 'header', name: 'TEXTSIZE', value: v }], [add, { op: 'header', name: 'TEXTSIZE', value: v }]]) {
        const r = saveInplace(src, ops, { lib: L });
        assert.ok(r.ok, `${f} ${v}: ${r.reason} ${(r.problems || []).join('; ')}`);
        const plain = (h) => Object.fromEntries(Object.entries(h).filter(([k, x]) => !['TEXTSIZE', 'HANDSEED'].includes(k) && !(Number.isInteger(x) && x > 1e6))); // büyük tam sayı: tutamaç yerine WASM adresi
        const hdr = (b) => { const ptr = L.dwg_read_data(b.slice().buffer, Dwg_File_Type.DWG), h = L.convert(ptr).header; L.dwg_free(ptr); return h; };
        const a = hdr(src), b = hdr(r.bytes);
        assert.equal(b.TEXTSIZE, v); assert.deepEqual(plain(b), plain(a));
        assert.equal((await openAs(r.bytes, f)).doc.items.size, doc.items.size + ops.length - 1);
      }
    }
  }
});

// ---- Yakınlaştırmadan bağımsız boy ----
const { registry: REG, setHost: SETH } = await import('../src/ext-api.js');
await import('../src/ext/lightning.js'); await import('../src/ext/pvelec.js');
const HARM = await import('../src/ext/harmonics.js');
const { readFileSync: RFS } = await import('node:fs');
const planDoc = () => { const d = new CadDocument(); d.units = 4; d.addLayer('DUVAR', '#ffffff'); d.addEntities('plan', [[0, 0, 12000, 0], [12000, 0, 12000, 10000]].map(([a, b, c, e]) => ({ type: 'LINE', layer: 'DUVAR', colorIndex: 256, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: e, z: 0 } }))); return d; };
// 12 × 10 m plan 1:50 → 2,5 mm × 50 = 125 mm
const edOf = (doc, zoom, textHeight) => { const app = { textHeight, message() {} }; const ed = { app, doc, defaultTextHeight: () => textHeight || 16 / zoom, tol: (px) => px / zoom, setPrompt() {}, finishTool(m) { ed.msg = m; } };
  SETH({ app, editor: ed, doc, modelDoc: doc, project: () => ed.P ??= { list: [], ext: {} }, saveProject() {}, renderLayers() {}, toast() {} }); return ed; };

test('yakalama çubuğu ve FV tek hat simgesi iki ayrı yakınlaştırmada aynı boyda; TEXTSIZE verilmişse o', () => {
  const rod = (zoom, th) => { const d = planDoc(), ed = edOf(d, zoom, th), tool = REG.tools.lps_rodplace(ed); tool.onValue('3'); tool.onPoint([1000, 1000]); return [...d.items.values()].find((i) => i.e.type === 'INSERT').e.xScale; };
  assert.deepEqual([rod(0.05), rod(5)], [250, 250]); assert.equal(rod(5, 40), 80);
  const pv = (zoom, th) => REG.tools.pvsldplace(edOf(planDoc(), zoom, th)).s;
  assert.deepEqual([pv(0.05), pv(5)], [781.25, 781.25]); assert.equal(pv(5, 16), 100); // 125 / 0,16; 16 / 0,16
  assert.equal(REG.tools.pvsldplace(edOf(new CadDocument(), 4)).s, 10, 'boş çizimde görünüm: 40 px');
});

test('hesap notu, güzergâh etiketi, harmonik ve sayım tablosu: aynı kural (kaynakta zoom boyu kalmadı)', async () => {
  const { noteHeight } = await import('../src/schemsize.js');
  assert.deepEqual([noteHeight(edOf(planDoc(), 0.05)), noteHeight(edOf(planDoc(), 5)), noteHeight(edOf(planDoc(), 5, 40)), noteHeight(edOf(new CadDocument(), 4))], [125, 125, 40, 4]);
  const d = planDoc(); d.addLayer('E-HARMONIK', '#ffffff'); d.addEntities('h', [{ type: 'LINE', layer: 'E-HARMONIK', colorIndex: 256, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 9e5, y: 0, z: 0 } }]);
  assert.equal(noteHeight(edOf(d, 5)), 125, 'önceki tablo plan boyutunu büyütmez');
  for (const f of ['ui/calc-panel.js', 'ext/harmonics.js', 'ext/count.js', 'ext/autocircuit.js', 'ext/lightning.js']) {
    const s = RFS(new URL('../src/' + f, import.meta.url), 'utf8'); assert.match(s, /noteHeight\(/, f); assert.doesNotMatch(s, /defaultTextHeight/, f);
  }
  const m = RFS(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(m, /textHeight: app\.textHeight \|\| oldH \|\| noteHeight\(editor, doc\)/); assert.match(m, /const th = noteHeight\(editor, doc\);/);
});

test('gerilim düşümü notu: son satır çizimin üst kenarındaki ölçü yazısının üstünde kalır', async () => {
  const { calcNoteTop } = await import('../src/ui/calc-panel.js');
  // 3 satır, 100 boy: taban = üst − 100 − 2·(5/3·100) = üst − 433,3; üst kenar 1000 → 1200 (eskiden 966,7: kenarın altında)
  assert.ok(Math.abs(calcNoteTop(1000, 3, 100) - 433.3333 - 1200) < 0.01);
  assert.equal(calcNoteTop(0, 1, 100), 300);
});

test('yıldırım plan notu öteki notlarla aynı boyda; koruma dairesi sonraki notların boyunu büyütmez', async () => {
  const { planTextHeight } = await import('../src/schemsize.js');
  const d = planDoc(), ed = edOf(d, 5);
  const [ring] = d.addEntities('çatı', [{ type: 'LWPOLYLINE', layer: 'DUVAR', colorIndex: 256, flag: 1, vertices: [[0, 0], [12000, 0], [12000, 10000], [0, 10000]].map(([x, y]) => ({ x, y, bulge: 0 })) }]);
  const rod = REG.tools.lps_rodplace(ed); rod.onValue('3'); rod.onPoint([6000, 5000]);
  ed.sel = new Set([ring, ...[...d.items.values()].filter((i) => i.e.type === 'INSERT').map((i) => i.id)]);
  let place = null;
  const h = (tag, a, ...k) => { const el = { tag, a: a || {}, k: k.flat(), style: {}, classList: { add() {}, remove() {}, toggle() {} }, append() {}, replaceChildren() {}, querySelectorAll: () => [], setAttribute() {} }; if (tag === 'button' && /Çizime işle/.test(el.k.join(''))) place = el.a.onclick; return el; };
  SETH({ app: ed.app, editor: ed, doc: d, modelDoc: d, h, $: () => null, fmt: String, unitMm: () => 1, project: () => ed.P, saveProject() {}, renderLayers() {}, toast() {}, openDlg: (b) => new Promise((ok) => b(h('form'), ok, () => {})) });
  const bitti = REG.actions.lps_plan(ed, ed.app);
  assert.ok(place, 'pencere açıldı'); place(); await bitti;
  const not = [...d.items.values()].map((i) => i.e).find((e) => e.layer === 'YK-NOT');
  assert.equal(not.textHeight, 125); // 1:50 → 2,5 mm × 50 (eskiden köşegen / 60 = 260)
  assert.ok([...d.items.values()].some((i) => i.e.layer === 'YK-KORUMA'), 'koruma dairesi çizildi');
  assert.equal(planTextHeight(d), 125, 'daire (yarıçap 16 m) planı 32 m gibi göstermez');
});
