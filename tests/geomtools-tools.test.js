// Geometri araçları — komut durum makineleri (sahte düzenleyici) ve WIPEOUT DXF yazımı (ezdxf + LibreDWG geri okuma)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { CadDocument } from '../src/document.js';
import { registry } from '../src/ext-api.js';
import { COMMANDS } from '../src/editor.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { makeWipeout, wipeoutRing } from '../src/wipeout.js';
import { bulgePolyInfo } from '../src/measuregeom.js';
import { boundaryTool, wipeoutTool, measureGeomTool, matchPropTool, setWipeoutFrames, geomSettings } from '../src/ext/geomtools.js';

const near = (a, b, t = 1e-9) => Math.abs(a - b) <= t;
const rect = (x0, y0, x1, y1, extra = {}) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, vertices: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], ...extra });
const circle = (x, y, r, extra = {}) => ({ type: 'CIRCLE', layer: '0', colorIndex: 256, center: { x, y }, radius: r, ...extra });
const line = (x1, y1, x2, y2, extra = {}) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 }, ...extra });

function segDist(x, y, a, b, c, d) {
  const dx = c - a, dy = d - b, l2 = dx * dx + dy * dy;
  const u = l2 ? Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) / l2)) : 0;
  return Math.hypot(a + u * dx - x, b + u * dy - y);
}

/** Editor arayüzünün araçların kullandığı alt kümesi */
function fakeEditor(doc) {
  const ed = {
    doc, sel: new Set(), msgs: [], prompt: '', finished: null, tool: null, measure: null,
    app: { message: (m) => ed.msgs.push(m) },
    tol: () => 0.5,
    unitName: () => 'mm',
    setPrompt(p) { if (ed.tool) ed.tool.prompt = p; ed.prompt = p; },
    selectionChanged() {},
    finishTool(m) { ed.tool = null; ed.finished = m ?? ''; },
    newEntityProps: () => ({ layer: 'YENI', colorIndex: 256, lineType: '', isVisible: true }),
    hitTest(x, y, tol, filter = null) {
      let best = null, bd = tol;
      for (const it of doc.items.values()) {
        if (filter && !filter(it)) continue;
        for (const p of it.prims) {
          if (p.t !== 'pl') continue;
          const n = p.pts.length + (p.closed ? 2 : 0);
          for (let i = 0; i + 3 < n; i += 2) { const d = segDist(x, y, p.pts[i], p.pts[i + 1], p.pts[(i + 2) % p.pts.length], p.pts[(i + 3) % p.pts.length]); if (d < bd) { bd = d; best = it.id; } }
        }
      }
      return best;
    },
    boxSelect([x0, y0, x1, y1], crossing) {
      return [...doc.items.values()].filter((it) => {
        const b = it.bbox; const inside = b[0] >= x0 && b[2] <= x1 && b[1] >= y0 && b[3] <= y1;
        return inside || (crossing && !(b[2] < x0 || b[0] > x1 || b[3] < y0 || b[1] > y1));
      }).map((it) => it.id);
    },
  };
  return ed;
}
const start = (ed, f) => { ed.tool = f(ed); return ed.tool; };
const ents = (doc, type) => [...doc.items.values()].filter((it) => it.e.type === type).map((it) => it.e);

test('komut kayıtları: BO/WIPEOUT/MEA eklentiden; MA yerleşik ad ile eklenti aracına çözülür', () => {
  assert.equal(registry.commands.BO, 'boundary');
  assert.equal(registry.commands.BOUNDARY, 'boundary');
  assert.equal(registry.commands.WIPEOUT, 'wipeout');
  assert.equal(registry.commands.MEA, 'measuregeom');
  assert.equal(registry.commands.MEASUREGEOM, 'measuregeom');
  assert.equal(COMMANDS.MA, 'matchprop');
  assert.equal(typeof registry.tools.matchprop, 'function');
  for (const k of Object.keys(registry.commands)) if (['BO', 'BOUNDARY', 'WIPEOUT', 'MEA', 'MEASUREGEOM', 'MASKE', 'SINIR'].includes(k)) assert.equal(COMMANDS[k], undefined, k);
});

test('BO aracı: iç nokta → dış sınır + ada polyline; A ada algılamayı kapatır; G geri alır', () => {
  geomSettings.islands = true;
  const doc = new CadDocument();
  doc.addEntities('x', [rect(0, 0, 100, 60), circle(70, 30, 10)]);
  const ed = fakeEditor(doc);
  const t = start(ed, boundaryTool);
  assert.match(t.prompt, /^SINIR \(BO\) \[ada algılama: AÇIK\]/);
  t.onPoint([50, 30]);
  t.onPoint([50, 31]); // aynı bölge ikinci kez eklenmez
  assert.ok(ed.msgs.at(-1).includes('zaten'));
  t.finish();
  const pls = ents(doc, 'LWPOLYLINE').filter((e) => e.layer === 'YENI');
  assert.equal(pls.length, 2);
  assert.ok(pls.some((e) => e.vertices.length === 2 && e.vertices.every((v) => near(v.bulge, 1, 1e-9))));
  assert.ok(pls.every((e) => e.flag === 1));
  assert.match(ed.finished, /1 sınır \+ 1 ada/);
  // ada algılama kapalı
  const t2 = start(ed, boundaryTool);
  assert.equal(t2.onValue('a'), true);
  assert.equal(geomSettings.islands, false);
  t2.onPoint([20, 30]);
  assert.equal(t2.onValue('g'), true);   // seçimi geri al
  t2.onPoint([20, 30]);
  t2.finish();
  assert.equal(ents(doc, 'LWPOLYLINE').filter((e) => e.layer === 'YENI').length, 3);
  // boş alan: sınır yok
  const t3 = start(ed, boundaryTool);
  t3.onPoint([500, 500]);
  assert.match(ed.msgs.at(-1), /bulunamadı/);
  geomSettings.islands = true;
});

test('WIPEOUT aracı: noktalar, polyline (sil: Evet) ve çerçeveler AÇIK/KAPALI — geri alınabilir', () => {
  const doc = new CadDocument();
  const [plId] = doc.addEntities('x', [rect(100, 0, 120, 10)]);
  const ed = fakeEditor(doc);
  let t = start(ed, wipeoutTool);
  assert.match(t.prompt, /İlk nokta veya \[P=Polyline Ç=Çerçeveler\]/);
  t.onPoint([0, 0]); t.onPoint([10, 0]); t.onPoint([10, 5]); t.onPoint([0, 5]);
  t.onValue('g'); t.onPoint([0, 5]);
  t.finish();
  const w = ents(doc, 'WIPEOUT')[0];
  assert.ok(w);
  assert.deepEqual(wipeoutRing(w), [0, 0, 10, 0, 10, 5, 0, 5]);
  assert.equal(w.layer, 'YENI');
  // polyline'dan, polyline silinir — tek geri alma adımı
  t = start(ed, wipeoutTool);
  t.finish();                       // Enter: polyline seçimi
  assert.match(t.prompt, /Kapalı polyline seçin/);
  t.onPoint([110, 0]);
  assert.match(t.prompt, /silinsin mi/);
  assert.equal(t.onValue('evet'), true);
  assert.equal(doc.items.has(plId), false);
  assert.equal(ents(doc, 'WIPEOUT').length, 2);
  doc.undo();
  assert.equal(doc.items.has(plId), true);
  assert.equal(ents(doc, 'WIPEOUT').length, 1);
  doc.redo();
  // çerçeveler kapalı: blok içindeki maske de güncellenir
  doc.blocks.set('S', { name: 'S', basePoint: { x: 0, y: 0 }, entities: [makeWipeout([[-1, -1], [1, -1], [1, 1]])] });
  doc.addEntities('i', [{ type: 'INSERT', layer: '0', name: 'S', insertionPoint: { x: 50, y: 50 }, xScale: 1, yScale: 1, rotation: 0 }]);
  t = start(ed, wipeoutTool);
  t.onValue('ç');
  assert.match(t.prompt, /çerçeveleri \[A=Açık K=Kapalı\]/);
  t.onValue('k');
  assert.ok(ents(doc, 'WIPEOUT').every((e) => e._frame === false));
  assert.equal(doc.blocks.get('S').entities[0]._frame, false);
  const ins = [...doc.items.values()].find((it) => it.e.type === 'INSERT');
  assert.deepEqual(ins.prims.map((p) => p.t), ['wipe']);     // çerçeve çizilmez
  doc.undo();
  assert.ok(ents(doc, 'WIPEOUT').every((e) => e._frame !== false));
  assert.deepEqual([...doc.items.values()].find((it) => it.e.type === 'INSERT').prims.map((p) => p.t), ['wipe', 'pl']);
  // yeni maske mevcut çerçeve ayarını izler
  doc.redo();
  t = start(ed, wipeoutTool);
  t.onPoint([0, 20]); t.onPoint([5, 20]); t.onPoint([5, 25]); t.finish();
  assert.equal(ents(doc, 'WIPEOUT').at(-1)._frame, false);
  assert.equal(setWipeoutFrames(doc, true) > 0, true);
});

test('WIPEOUT çerçeveleri paftada kapatılınca paylaşılan blok tanımı model alanında da yeniden kurulur (geri al dahil)', async () => {
  const { setHost } = await import('../src/ext-api.js');
  const md = new CadDocument();
  md.blocks.set('S', { name: 'S', basePoint: { x: 0, y: 0 }, entities: [makeWipeout([[-1, -1], [1, -1], [1, 1]]), circle(0, 0, 0.5, { colorIndex: 0 })] });
  const ins = { type: 'INSERT', layer: '0', name: 'S', insertionPoint: { x: 50, y: 50 }, xScale: 1, yScale: 1, rotation: 0 };
  md.addEntities('i', [ins]);
  md.layouts = [{ name: 'P1', entities: [{ ...ins, insertionPoint: { x: 10, y: 10 } }], viewports: [] }];
  const pd = md.paperDoc(md.layouts[0]);
  const types = (d) => [...d.items.values()].find((it) => it.e.type === 'INSERT').prims.map((p) => p.t);
  setHost({ modelDoc: md });
  try {
    assert.equal(setWipeoutFrames(pd, false), 1);        // paftadan: blok tanımındaki maske
    assert.deepEqual(types(pd), ['wipe', 'pl']);          // yalnız daire kalır
    assert.deepEqual(types(md), ['wipe', 'pl']);          // model alanındaki aynı blok da güncel
    assert.equal(md.blocks.get('S').entities[0]._frame, false);
    pd.undo();
    assert.deepEqual(types(md), ['wipe', 'pl', 'pl']);    // çerçeve + daire geri geldi
  } finally { setHost(null); geomSettings.wipeFrame = true; }
});

test('MEA aracı: mesafe, çoklu nokta, yarıçap, açı (yay / iki çizgi / köşe) ve alan ekle-çıkar', () => {
  const doc = new CadDocument();
  const [cId] = doc.addEntities('x', [circle(100, 100, 10), line(0, 200, 100, 200), line(0, 200, 100, 300),
    { type: 'ARC', layer: '0', center: { x: 300, y: 0 }, radius: 20, startAngle: 0, endAngle: Math.PI / 3 }, rect(400, 0, 410, 10)]);
  const ed = fakeEditor(doc);
  const t = start(ed, measureGeomTool);
  assert.match(t.prompt, /Mesafe — Birinci nokta \[M=Mesafe Y=Yarıçap A=Açı L=Alan X=Çık\]/);
  t.onPoint([0, 0]); t.onPoint([3, 4]);
  assert.match(ed.msgs.at(-1), /^Mesafe: 5 mm/);
  assert.deepEqual(ed.measure.pts, [[0, 0], [3, 4]]);
  // çoklu nokta
  t.onPoint([0, 0]); t.onValue('ç'); t.onPoint([3, 4]); t.onPoint([3, 10]);
  assert.match(ed.msgs.at(-1), /^Toplam uzunluk: 11 mm \(2 parça\)/);
  t.finish();                        // çoklu modu bitir
  // yarıçap
  t.onValue('y'); t.onPoint([110, 100]);
  assert.match(ed.msgs.at(-1), /^Yarıçap: 10 mm {2}\| {2}Çap: 20 mm/);
  // açı: yay
  t.onValue('a'); t.onPoint([300 + 20 * Math.cos(0.5), 20 * Math.sin(0.5)]);
  assert.match(ed.msgs.at(-1), /^Yay açısı: 60°/);
  // açı: iki çizgi (45°)
  t.onPoint([80, 200]); t.onPoint([50, 250]);
  assert.match(ed.msgs.at(-1), /^Açı: 45° {2}\| {2}Bütünler açı: 135°/); // 180° − α: bütünler (tümler = 90° − α)
  // açı: köşe yöntemi (Enter)
  t.finish(); t.onPoint([0, 0]); t.onPoint([10, 0]); t.onPoint([0, 10]);
  assert.match(ed.msgs.at(-1), /^Açı: 90°/);
  // alan: ekle (çokgen 20×20 = 400) + ekle (10×10 polyline nesne = 100) − çıkar (daire r = 10: 100π)
  t.onValue('l');
  t.onValue('e');
  t.onPoint([0, 0]); t.onPoint([20, 0]); t.onPoint([20, 20]); t.onPoint([0, 20]); t.finish();
  assert.equal(t.total.total, 400);
  t.onValue('n'); t.onPoint([405, 0]);
  assert.equal(t.total.total, 500);
  t.onValue('ç'); t.onValue('n'); t.onPoint([110, 100]);
  assert.ok(near(t.total.total, 500 - Math.PI * 100, 1e-9)); // 185,841 mm²
  assert.match(ed.msgs.at(-1), /Çıkarıldı → Toplam alan: 185,841 mm²/);
  t.onValue('g');                    // son ölçümü geri al (başlangıç adımında)
  assert.equal(t.total.total, 500);
  assert.equal(doc.items.has(cId), true);
  // açık nesne (yay): alan kirişle kapalı, boy "Uzunluk (kiriş hariç)"; blok/yazı gibi alan taşımayan nesne reddedilir
  t.finish(); t.finish();            // ekle modundan çık
  t.onValue('n'); t.onPoint([300 + 20 * Math.cos(0.5), 20 * Math.sin(0.5)]);
  assert.match(ed.msgs.at(-1), /^Yay \(kirişle kapalı\) {2}\| {2}Alan: .* {2}\| {2}Uzunluk \(kiriş hariç\): 20,944 mm/);
  t.onValue('x');
  assert.equal(ed.tool, null);
});

test('MEA aracı: UCS etkinken mesafe ΔX/ΔY/açı ve merkez UCS eksenlerinde', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [circle(100, 0, 10)]);
  const ed = fakeEditor(doc);
  const a = Math.PI / 2;             // UCS: orijin (100, 0), X ekseni dünya +Y
  ed.ucs = { o: [100, 0], a };
  ed.toU = (w) => { const dx = w[0] - 100, dy = w[1]; return [dx * Math.cos(a) + dy * Math.sin(a), -dx * Math.sin(a) + dy * Math.cos(a)]; };
  const t = start(ed, measureGeomTool);
  t.onPoint([0, 0]); t.onPoint([0, 10]);  // dünya +Y yönünde 10 → UCS +X
  assert.match(ed.msgs.at(-1), /^Mesafe: 10 mm {2}\| {2}XY düzlemindeki açı \(UCS\): 0° {2}\| {2}ΔX: 10 {2}ΔY: 0/);
  t.onValue('y'); t.onPoint([110, 0]);
  assert.match(ed.msgs.at(-1), /Merkez \(UCS\): 0; 0$/);
});

test('MA aracı: kaynak → tıklama ve pencere hedefleri; ayar kapalı özellik korunur; tek geri alma adımı', () => {
  const doc = new CadDocument();
  const [src, a, b, c] = doc.addEntities('x', [
    line(0, 0, 10, 0, { layer: 'E-KUVVET', colorIndex: 1, lineType: 'DASHED', lineTypeScale: 3 }),
    line(0, 10, 10, 10), circle(50, 50, 2), circle(60, 50, 2),
  ]);
  const ed = fakeEditor(doc);
  geomSettings.matchprop.layer = true; geomSettings.matchprop.color = false;
  const t = start(ed, matchPropTool);
  assert.match(t.prompt, /Kaynak nesneyi seçin \[A=Ayarlar\]/);
  t.onPoint([5, 0]);
  assert.match(t.prompt, /Hedef nesneleri seçin/);
  t.onPoint([5, 10]);
  assert.equal(doc.items.get(a).e.layer, 'E-KUVVET');
  assert.equal(doc.items.get(a).e.lineType, 'DASHED');
  assert.equal(doc.items.get(a).e.colorIndex, 256); // renk ayarı kapalı
  // pencere (soldan sağa): iki daire
  t.onPoint([40, 40]);
  assert.match(t.prompt, /karşı köşesi/);
  t.onPoint([70, 60]);
  assert.equal(doc.items.get(b).e.layer, 'E-KUVVET');
  assert.equal(doc.items.get(c).e.lineTypeScale, 3);
  doc.undo();                        // pencere uygulaması tek adım
  assert.equal(doc.items.get(b).e.layer, '0');
  assert.equal(doc.items.get(c).e.layer, '0');
  assert.equal(doc.items.get(src).e.layer, 'E-KUVVET');
  // özellikleri zaten aynı olan hedef: boş geri alma adımı oluşmaz
  const nUndo = doc.undoStack.length;
  t.onPoint([5, 10]);
  assert.equal(doc.undoStack.length, nUndo);
  assert.match(ed.msgs.at(-1), /Değişen özellik yok/);
  t.finish();
  assert.match(ed.finished, /Özellik eşle: 3 nesne güncellendi/);
  // önceden seçili tek nesne kaynak olur
  ed.sel = new Set([src]);
  const t2 = start(ed, matchPropTool);
  assert.match(t2.prompt, /Hedef nesneleri seçin/);
  geomSettings.matchprop.color = true;
});

let hasEzdxf = true;
try { execFileSync('python3', ['-c', 'import ezdxf']); } catch { hasEzdxf = false; }

function wipeoutDoc() {
  const doc = new CadDocument();
  doc.addEntities('x', [line(-10, 5, 60, 5)]);
  doc.addEntities('w', [makeWipeout([[0, 0], [40, 0], [40, 20], [10, 30]], { layer: 'MASKE', colorIndex: 256 }), makeWipeout([[100, 0], [120, 0], [110, 15]], { layer: '0', colorIndex: 256 }, { frame: false })]);
  doc.blocks.set('SEMBOL', { name: 'SEMBOL', basePoint: { x: 0, y: 0, z: 0 }, entities: [makeWipeout([[-5, -5], [5, -5], [5, 5], [-5, 5]], { layer: '0', colorIndex: 0 }), circle(0, 0, 4, { colorIndex: 0 })] });
  doc.addEntities('i', [{ type: 'INSERT', layer: '0', colorIndex: 256, name: 'SEMBOL', insertionPoint: { x: 200, y: 0, z: 0 }, xScale: 2, yScale: 2, rotation: 0 }]);
  return doc;
}

test('DXF 2004: WIPEOUT gerçek AcDbWipeout olarak yazılır (ezdxf recover 0 hata, sınır noktaları aynı)', { skip: !hasEzdxf && 'ezdxf yok' }, () => {
  const txt = writeDxf2004(wipeoutDoc());
  assert.match(txt, /AcDbWipeout/);
  assert.match(txt, /ACAD_WIPEOUT_VARS/);
  const file = path.join(os.tmpdir(), `voltcad-wipeout-${process.pid}.dxf`);
  fs.writeFileSync(file, txt);
  const py = `import ezdxf,sys,json
from ezdxf import recover
doc, auditor = recover.readfile(sys.argv[1])
w = [[[round(v.x, 6), round(v.y, 6)] for v in e.boundary_path_wcs()] for e in doc.modelspace().query('WIPEOUT')]
b = [[[round(v.x, 6), round(v.y, 6)] for v in e.boundary_path_wcs()] for e in doc.blocks.get('SEMBOL').query('WIPEOUT')]
vars = doc.objects.query('WIPEOUTVARIABLES')
print(json.dumps({"errors": [str(x.message) for x in auditor.errors], "fixes": [str(x.message) for x in auditor.fixes], "w": w, "b": b, "frame": vars[0].dxf.frame if len(vars) else None}))`;
  const r = JSON.parse(execFileSync('python3', ['-c', py, file]).toString());
  fs.unlinkSync(file);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.fixes, []);
  assert.deepEqual(r.w[0], [[0, 0], [40, 0], [40, 20], [10, 30], [0, 0]]);
  assert.deepEqual(r.w[1], [[100, 0], [120, 0], [110, 15], [100, 0]]);
  assert.deepEqual(r.b[0], [[-5, -5], [5, -5], [5, 5], [-5, 5], [-5, -5]]);
  assert.equal(r.frame, 1);
});

test('DXF 2004: WIPEOUT LibreDWG ile geri okunur, maske ve çerçeve ilkelleri oluşur', async () => {
  const { LibreDwg, Dwg_File_Type } = await import('@mlightcad/libredwg-web');
  const { normalizeLibredwg } = await import('../src/normalize.js');
  const lib = await LibreDwg.create((await import('node:url')).fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = Buffer.from(writeDxf2004(wipeoutDoc()));
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const back = new CadDocument();
  back.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, blocks: db.tables.BLOCK_RECORD.entries, entities: db.entities }, 'y');
  const ws = [...back.items.values()].filter((it) => it.e.type === 'WIPEOUT');
  assert.equal(ws.length, 2);
  assert.deepEqual(wipeoutRing(ws[0].e).map((v) => +v.toFixed(6)), [0, 0, 40, 0, 40, 20, 10, 30]);
  assert.deepEqual(ws[0].prims.map((p) => p.t), ['wipe', 'pl']);
  assert.equal(ws[0].e.layer, 'MASKE');
  const ins = [...back.items.values()].find((it) => it.e.type === 'INSERT');
  assert.equal(ins.prims[0].t, 'wipe');           // blok içi maske önce (sembol çizgileri üstte)
  assert.deepEqual(ins.prims[0].rings[0].map((v) => +v.toFixed(6)), [190, -10, 210, -10, 210, 10, 190, 10]);
  assert.ok(near(bulgePolyInfo([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], true).area, 0.5));
});

test('PDF: WIPEOUT kâğıt rengiyle (beyaz) ve çizim sırasında doldurulur', async () => {
  const { plotPdf } = await import('../src/pdf.js');
  const zlib = await import('node:zlib');
  const doc = new CadDocument();
  doc.addEntities('x', [line(0, 50, 1000, 50)]);
  doc.addEntities('w', [makeWipeout([[400, 0], [600, 0], [600, 100], [400, 100]], { layer: '0', colorIndex: 256 }, { frame: false })]);
  const { bytes } = await plotPdf(doc, { window: [0, 0, 1000, 100], paper: 'A4', landscape: true, scaleN: 10, mono: true, lineMm: 0.18, useLw: false, title: null, noFrame: true });
  const s = Buffer.from(bytes).toString('latin1');
  const a = s.indexOf('stream\n') + 7, b = s.indexOf('\nendstream');
  const raw = Buffer.from(s.slice(a, b), 'latin1');
  const body = /FlateDecode/.test(s) ? zlib.inflateSync(raw).toString('latin1') : raw.toString('latin1');
  const iLine = body.indexOf(' S');
  const iWipe = body.indexOf('1 1 1 rg');
  assert.ok(iLine >= 0 && iWipe > iLine, 'maske, altındaki çizgiden sonra beyaz dolgu olarak yazılır');
  assert.match(body.slice(iWipe), /^1 1 1 rg\s+[\d. ml]+h f/);
});

test('DXF 2004: MATCHPROP ile aktarılan kalınlık (39) ve yazı stili (7) yazılır (ezdxf recover 0 hata)', { skip: !hasEzdxf && 'ezdxf yok' }, async () => {
  const { matchProps } = await import('../src/matchprop.js');
  const src = { type: 'TEXT', layer: 'YAZI', colorIndex: 3, thickness: 7, startPoint: { x: 0, y: 0 }, textHeight: 350, text: 'K', styleName: 'ROMANS' };
  const P = { layer: '0', colorIndex: 256 };
  const targets = [
    { type: 'TEXT', ...P, startPoint: { x: 0, y: 1000 }, textHeight: 100, text: 'H' },
    line(0, 3000, 100, 3000), circle(0, 4000, 50), rect(0, 5000, 100, 5100),
    { type: 'POINT', ...P, position: { x: 0, y: 6000, z: 0 } },
    { type: 'SOLID', ...P, corner1: { x: 0, y: 7000, z: 0 }, corner2: { x: 100, y: 7000, z: 0 }, corner3: { x: 0, y: 7100, z: 0 }, corner4: { x: 100, y: 7100, z: 0 } },
  ];
  const doc = new CadDocument();
  doc.textStyles.set('ROMANS', { name: 'ROMANS', font: 'romans.shx', height: 0, widthFactor: 1 }); // tanımsız stil adı Standard'a düşer
  doc.addEntities('x', targets.map((t) => matchProps(src, t).e));
  const file = path.join(os.tmpdir(), `voltcad-matchprop-${process.pid}.dxf`);
  fs.writeFileSync(file, writeDxf2004(doc));
  const py = `import ezdxf,sys,json
from ezdxf import recover
doc, aud = recover.readfile(sys.argv[1])
r = [[e.dxftype(), e.dxf.layer, e.dxf.thickness, e.dxf.style if e.dxftype() == 'TEXT' else None] for e in doc.modelspace()]
print(json.dumps({"errors": [str(x.message) for x in aud.errors], "fixes": [str(x.message) for x in aud.fixes], "r": r}))`;
  const r = JSON.parse(execFileSync('python3', ['-c', py, file]).toString());
  fs.unlinkSync(file);
  assert.deepEqual(r.errors, []); assert.deepEqual(r.fixes, []);
  assert.deepEqual(r.r, [['TEXT', 'YAZI', 7, 'ROMANS'], ['LINE', 'YAZI', 7, null], ['CIRCLE', 'YAZI', 7, null], ['LWPOLYLINE', 'YAZI', 7, null], ['POINT', 'YAZI', 7, null], ['SOLID', 'YAZI', 7, null]]);
});
