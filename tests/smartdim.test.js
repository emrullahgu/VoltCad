// Akıllı DIM, DIMBASELINE / DIMCONTINUE, QDIM — saf hesaplar, komut durum makineleri (sahte düzenleyici) ve DXF yazımı
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CadDocument } from '../src/document.js';
import { registry } from '../src/ext-api.js';
import { COMMANDS } from '../src/editor.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { dimGeometry } from '../src/geometry.js';
import {
  autoRotation, lineDimMode, linearDim, radialDim, arcAngleDim, angularLinesDim, angular3Dim, ordinateDim, dimInfo, dimValue, analyzePick,
  startChain, chainNext, styleOf, dliOf, qdimCollect, qdimBuild, qdimStations, norm,
} from '../src/smartdim.js';
import { polySegmentAt } from '../src/measuregeom.js';
import { smartDimTool, chainTool, qdimTool, dimDliTool, lastDim, smartDimSettings } from '../src/ext/smartdim.js';

const near = (a, b, t = 1e-9) => Math.abs(a - b) <= t;
const H = Math.PI / 2;
const props = { layer: '0', _dimTxt: 50, _dimAsz: 40, _prec: 0, _dsep: ',', styleName: 'VOLTCAD' };
const line = (x1, y1, x2, y2, extra = {}) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 }, ...extra });
const circle = (x, y, r) => ({ type: 'CIRCLE', layer: '0', colorIndex: 256, center: { x, y }, radius: r });
const arc = (x, y, r, a0, a1) => ({ type: 'ARC', layer: '0', colorIndex: 256, center: { x, y }, radius: r, startAngle: a0, endAngle: a1 });
const ins = (x, y) => ({ type: 'INSERT', layer: 'AYD', name: 'VC_ARMATUR', insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, rotation: 0 });
const dims = (doc) => [...doc.items.values()].filter((it) => it.e.type === 'DIMENSION').map((it) => it.e);

// ------------------------------------------------------------------ saf hesaplar

test('autoRotation: DLI kuralı (yatay / düşey / köşe bölgesi) ve UCS', () => {
  assert.equal(autoRotation([0, 0], [100, 50], [50, 200]), 0);        // üstünde → yatay
  assert.equal(autoRotation([0, 0], [100, 50], [300, 20]), H);        // sağında → düşey
  assert.equal(autoRotation([0, 0], [100, 50], [400, 60]), H);        // köşe: x sapması büyük → düşey
  assert.ok(near(autoRotation([0, 0], [100, 0], [50, 100], Math.PI / 6), Math.PI / 6)); // UCS 30°: yatay = UCS X
});

test('lineDimMode: eğik çizgi — kutu içi/dik şerit hizalı, üst yatay, yan düşey; yatay/düşey çizgi döndürülmüş', () => {
  const a = [0, 0], b = [1000, 1000];
  assert.deepEqual(lineDimMode(a, b, [300, 700]), { aligned: true, rot: 0 });   // kutu içinde (çizginin sol üstü)
  assert.deepEqual(lineDimMode(a, b, [500, 1500]), { aligned: false, rot: 0 }); // yalnız üstünde → yatay
  assert.deepEqual(lineDimMode(a, b, [1500, 500]), { aligned: false, rot: H }); // yalnız sağında → düşey
  assert.deepEqual(lineDimMode(a, b, [-200, 1200]), { aligned: true, rot: 0 }); // köşe, dik şerit içinde → hizalı
  assert.deepEqual(lineDimMode([0, 0], [500, 0], [100, -300]), { aligned: false, rot: 0 });
  assert.deepEqual(lineDimMode([0, 0], [0, 500], [300, 100]), { aligned: false, rot: H });
});

test('linearDim: DXF kabulleri (10 = 2. uzatma çizgisi × ölçü çizgisi), değer, sıfır ölçü reddi', () => {
  const e = linearDim([0, 0], [3000, 500], [1000, -400], { rot: 0, props });
  assert.equal(e.dimensionType, 0); assert.equal(e._native, true); assert.equal(e._dimTxt, 50);
  assert.deepEqual([e.definitionPoint.x, e.definitionPoint.y], [3000, -400]);
  assert.equal(dimGeometry(e).meas, 3000);
  const al = linearDim([0, 0], [3000, 4000], [-800, 600], { aligned: true, props });
  assert.equal(al.dimensionType, 1); assert.ok(near(dimValue(al), 5000));
  const g = dimGeometry(al);
  assert.ok(near(g.off1, 1000, 1e-6) && near(g.off2, 1000, 1e-6)); // ölçü çizgisi 1000 ötede, çizgiye paralel
  assert.equal(linearDim([0, 0], [0, 500], [100, 100], { rot: 0 }), null); // yatay ölçüde x farkı yok
});

test('analyzePick: çizgi, daire, yay (OCS z=−1), polyline düz ve yay parçası', () => {
  assert.deepEqual(analyzePick(line(0, 0, 10, 0), [5, 0]), { kind: 'line', a: [0, 0], b: [10, 0] });
  assert.deepEqual(analyzePick(circle(5, 5, 2), [7, 5]), { kind: 'circle', center: [5, 5], radius: 2 });
  const fa = analyzePick({ ...arc(10, 0, 5, 0, H), extrusionDirection: { x: 0, y: 0, z: -1 } }, null);
  assert.deepEqual(fa.center, [-10, 0]); assert.ok(near(fa.start, H) && near(fa.end, Math.PI));
  const pl = { type: 'LWPOLYLINE', flag: 0, vertices: [{ x: 0, y: 0 }, { x: 100, y: 0, bulge: 1 }, { x: 100, y: 100 }] };
  const s1 = analyzePick(pl, [50, 1], polySegmentAt);
  assert.equal(s1.kind, 'line'); assert.equal(s1.seg, 0);
  const s2 = analyzePick(pl, [150, 50], polySegmentAt); // bulge 1 = yarım daire, CCW, merkez (100,50) r 50
  assert.equal(s2.kind, 'arc'); assert.ok(near(s2.radius, 50) && near(s2.center[0], 100) && near(s2.center[1], 50));
  assert.ok(near(norm(s2.end - s2.start), Math.PI));
});

test('Açısal: iki çizgi, 3 nokta, yay açısı (konum yay dışında → yay ortası)', () => {
  const e = angularLinesDim({ a: [0, 0], b: [100, 0], pick: [80, 0] }, { a: [0, 0], b: [0, 100], pick: [0, 80] }, [40, 40], { props });
  assert.equal(e._kind, 'ang'); assert.ok(near(dimValue(e), 90));
  assert.equal(angularLinesDim({ a: [0, 0], b: [1, 0], pick: [1, 0] }, { a: [0, 1], b: [1, 1], pick: [1, 1] }, [0, 0]), null);
  const v = angular3Dim([0, 0], [10, 0], [0, 10], [-5, -5]); // konum dış tarafta → 270°
  assert.ok(near(dimValue(v), 270));
  const ad = arcAngleDim({ center: [0, 0], radius: 10, start: 0, end: H }, [-20, -20]);
  assert.ok(near(dimValue(ad), 90)); // yayın kendi açısı (bütünleyen değil)
});

test('dimInfo: VoltCAD ve DWG/DXF (ham 70 tipi) ölçüleri; yarıçap zincirlenmez', () => {
  const lin = dimInfo({ type: 'DIMENSION', dimensionType: 32, rotationAngle: 0, subDefinitionPoint1: { x: 0, y: 0 }, subDefinitionPoint2: { x: 10, y: 0 }, definitionPoint: { x: 10, y: 5 } });
  assert.equal(lin.kind, 'linear'); assert.equal(lin.s, 5);
  const ang = dimInfo({ type: 'DIMENSION', dimensionType: 5, centerPoint: { x: 0, y: 0 }, subDefinitionPoint1: { x: 10, y: 0 }, subDefinitionPoint2: { x: 0, y: 10 }, definitionPoint: { x: 5, y: 5 } });
  assert.equal(ang.kind, 'ang'); assert.ok(near(ang.sweep, H));
  const ord = dimInfo({ type: 'DIMENSION', dimensionType: 6 | 64, definitionPoint: { x: 0, y: 0 }, subDefinitionPoint1: { x: 30, y: 40 }, subDefinitionPoint2: { x: 30, y: 90 } });
  assert.equal(ord.axis, 'X');
  assert.equal(dimInfo(radialDim('rad', [0, 0], 5, [10, 0])), null);
  assert.equal(dimInfo({ type: 'DIMENSION', dimensionType: 2 }), null);
});

test('DIMBASELINE (doğrusal): 1. uzatma çizgisinden, her ölçü DIMDLI kadar dışarı; stil tabandan', () => {
  const base = linearDim([0, 0], [1000, 0], [500, -300], { rot: 0, props: { ...props, layer: 'OLCU', colorIndex: 3 } });
  let ch = startChain(base, 'baseline', null, styleOf(base, { layer: 'X', _dimTxt: 9 }));
  const vals = [], offs = [];
  for (const x of [2500, 4000]) {
    const r = chainNext(ch, [x, 0], { dli: 75 });
    ch = r.chain; vals.push(dimValue(r.ent)); offs.push(r.ent.definitionPoint.y);
    assert.equal(r.ent.layer, 'OLCU'); assert.equal(r.ent.colorIndex, 3); assert.equal(r.ent._dimTxt, 50);
    assert.deepEqual(r.ent.subDefinitionPoint1, { x: 0, y: 0, z: 0 });
  }
  assert.deepEqual(vals, [2500, 4000]);
  assert.deepEqual(offs, [-375, -450]); // ölçü çizgisi aşağıda: −300 − 75, −300 − 150
  assert.equal(chainNext(ch, [0, 50], { dli: 75 }), null); // sıfır ölçü
});

test('DIMCONTINUE (doğrusal): önceki 2. uzatma çizgisinden, aynı ölçü çizgisinde; seçimde yakın uzatma çizgisi', () => {
  const base = linearDim([0, 0], [1000, 0], [500, 400], { rot: 0, props });
  let ch = startChain(base, 'continue', null, props);
  const r1 = chainNext(ch, [2200, 0]); ch = r1.chain;
  const r2 = chainNext(ch, [3000, 100]);
  assert.deepEqual([dimValue(r1.ent), dimValue(r2.ent)], [1200, 800]);
  assert.deepEqual(r1.ent.subDefinitionPoint1, { x: 1000, y: 0, z: 0 });
  assert.deepEqual(r2.ent.subDefinitionPoint1, { x: 2200, y: 0, z: 0 });
  assert.equal(r1.ent.definitionPoint.y, 400); assert.equal(r2.ent.definitionPoint.y, 400);
  // tıklama 1. uzatma çizgisine yakın: zincir oradan (sola) devam eder
  const cl = startChain(base, 'continue', [50, 400], props);
  assert.deepEqual(cl.from, [0, 0]);
  // hizalı taban: yeni ölçüler aynı doğrultuda (döndürülmüş, 70 = 0)
  const al = linearDim([0, 0], [300, 400], [-400, 300], { aligned: true, props });
  const ra = chainNext(startChain(al, 'baseline', null, props), [600, 800], { dli: 100 });
  assert.equal(ra.ent.dimensionType, 0); assert.ok(near(ra.ent.rotationAngle, Math.atan2(400, 300)));
  assert.ok(near(dimValue(ra.ent), 1000));
  assert.ok(near(dimGeometry(ra.ent).off1, dimGeometry(al).off1 + 100, 1e-6));
});

test('Açısal ve koordinat zinciri', () => {
  const base = angular3Dim([0, 0], [100, 0], [0, 100], [50, 50], { props }); // 90°, R ≈ 70,7
  let ch = startChain(base, 'baseline', null, props);
  const b1 = chainNext(ch, [-100, 0], { dli: 10 });
  assert.ok(near(dimValue(b1.ent), 180, 1e-6));
  assert.ok(near(dimInfo(b1.ent).R, Math.hypot(50, 50) + 10, 1e-6));
  ch = startChain(base, 'continue', null, props);
  const c1 = chainNext(ch, [-100, 0]); ch = c1.chain;
  assert.ok(near(dimValue(c1.ent), 90, 1e-6));
  const c2 = chainNext(ch, [0, -100]);
  assert.ok(near(dimValue(c2.ent), 90, 1e-6));
  const ob = ordinateDim([100, 50], [100, 300], [0, 0], 'X', { props });
  const o1 = chainNext(startChain(ob, 'continue', null, props), [250, 80]);
  assert.equal(o1.ent._axis, 'X'); assert.equal(dimValue(o1.ent), 250); assert.equal(o1.ent.textPoint.y, 300);
});

test('dliOf: DIMDLI > 0 ise o, değilse 1,5 × yazı yüksekliği', () => {
  assert.equal(dliOf(0, 2.5), 3.75); assert.equal(dliOf(7, 2.5), 7); assert.equal(dliOf(null, 100), 150);
});

test('QDIM: aks ızgarası sürekli/taban/kademeli; armatür zinciri; koordinat; çap', () => {
  // 4 düşey aks (x = 0, 5000, 11000, 16000), aynı x'te çift çizgi tekilleşir
  const axes = [0, 5000, 11000, 16000].map((x) => line(x, 0, x, 20000)).concat([line(5000, 0, 5000, 20000)]);
  const sel = qdimCollect(axes);
  const ch = qdimBuild(sel, [8000, 21000], { mode: 'continuous', props });
  assert.deepEqual(ch.map(dimValue), [5000, 6000, 5000]);
  assert.ok(ch.every((e) => e.dimensionType === 0 && e.rotationAngle === 0 && e.subDefinitionPoint1.y === 20000)); // dim çizgisine yakın uçlar
  const bl = qdimBuild(sel, [8000, 21000], { mode: 'baseline', dli: 500, props });
  assert.deepEqual(bl.map(dimValue), [5000, 11000, 16000]);
  assert.deepEqual(bl.map((e) => e.definitionPoint.y), [21000, 21500, 22000]);
  const st = qdimBuild(sel, [8000, 21000], { mode: 'staggered', dli: 500, props });
  assert.deepEqual(st.map(dimValue), [6000, 16000]);
  const bd = qdimBuild(sel, [8000, 21000], { mode: 'baseline', dli: 500, datum: [11000, 0], props });
  assert.deepEqual(bd.map(dimValue), [5000, 6000, 11000]);
  // armatür (blok) sırası düşey: imleç sağda → düşey zincir
  const lum = qdimCollect([ins(100, 0), ins(100, 2400), ins(100, 4800), ins(100, 7200)]);
  const lv = qdimBuild(lum, [900, 3000], { mode: 'continuous', props });
  assert.deepEqual(lv.map(dimValue), [2400, 2400, 2400]);
  assert.ok(lv.every((e) => near(e.rotationAngle, H)));
  const od = qdimBuild(lum, [900, 3000], { mode: 'ordinate', origin: [100, 0], props });
  assert.deepEqual(od.map((e) => e._axis), ['Y', 'Y', 'Y', 'Y']);
  assert.deepEqual(od.map(dimValue), [0, 2400, 4800, 7200]);
  const dd = qdimBuild(qdimCollect([circle(0, 0, 50), circle(500, 0, 80), line(0, 0, 1, 1)]), [100, 100], { mode: 'diameter', props });
  assert.deepEqual(dd.map(dimValue), [100, 160]);
  assert.deepEqual(qdimBuild(qdimCollect([ins(5, 5)]), [10, 10], { mode: 'continuous' }), []);
  assert.equal(qdimStations([[0, 0], [1e-13, 5], [10, 0]], 0).length, 2);
});

test('QDIM: UCS döndürülmüş ızgarada ölçüler UCS ekseninde', () => {
  const a = Math.PI / 6, R = (x, y) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
  const pts = [R(0, 0), R(3000, 0), R(7000, 0)].map(([x, y]) => ({ type: 'POINT', position: { x, y } }));
  const out = qdimBuild(qdimCollect(pts), R(3500, 1000), { mode: 'continuous', ua: a, props });
  assert.deepEqual(out.map((e) => Math.round(dimValue(e))), [3000, 4000]);
  assert.ok(out.every((e) => near(e.rotationAngle, a)));
});

// ------------------------------------------------------------------ komutlar (sahte düzenleyici)

function segDist(x, y, a, b, c, d) {
  const dx = c - a, dy = d - b, l2 = dx * dx + dy * dy;
  const u = l2 ? Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) / l2)) : 0;
  return Math.hypot(a + u * dx - x, b + u * dy - y);
}
function fakeEditor(doc) {
  const ed = {
    doc, sel: new Set(), msgs: [], prompt: '', finished: null, tool: null, snap: null, cursor: [0, 0],
    app: { message: (m) => ed.msgs.push(m), dimStyle: { txt: 50, dli: 100 } },
    tol: () => 2,
    setPrompt(p) { if (ed.tool) ed.tool.prompt = p; ed.prompt = p; },
    selectionChanged() {},
    finishTool(m) { ed.tool = null; ed.finished = m ?? ''; },
    newEntityProps: () => ({ layer: '0', colorIndex: 256, lineType: '', isVisible: true }),
    dimProps: () => ({ ...props }),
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
  };
  return ed;
}
const start = (ed, f) => { ed.tool = f(ed); return ed.tool; };
/** işaretçi tıklaması (imleç = nokta, yakalama yok) */
const click = (ed, p) => { ed.cursor = [...p]; ed.tool.onPoint([...p]); };
const typed = (ed, s) => ed.tool.onValue(s);
const enter = (ed) => (ed.tool.finish ? ed.tool.finish() : ed.finishTool());

test('Kayıtlar: DIM → smartdim (yerleşik DLI ataması kaldırıldı), DBA/DCO/QDIM/DIMDLI', () => {
  assert.equal(COMMANDS.DIM, undefined);
  assert.equal(COMMANDS.DLI, 'dimlin'); assert.equal(COMMANDS.OLCU, 'dimlin');
  assert.equal(registry.commands.DIM, 'smartdim');
  assert.equal(registry.commands.DBA, 'dimbaseline'); assert.equal(registry.commands.DIMBASELINE, 'dimbaseline');
  assert.equal(registry.commands.DCO, 'dimcontinue'); assert.equal(registry.commands.DIMCONTINUE, 'dimcontinue');
  assert.equal(registry.commands.QDIM, 'qdim'); assert.ok(registry.needsSel.has('qdim'));
  for (const k of ['smartdim', 'dimbaseline', 'dimcontinue', 'qdim', 'dimdli']) assert.equal(typeof registry.tools[k], 'function');
});

test('DIM: çizgi → hizalı/yatay, daire → çap (R: yarıçap), yay → yarıçap / yay boyu, sürekli kip ve U', () => {
  const doc = new CadDocument();
  doc.addEntities('g', [line(0, 0, 1000, 1000), circle(3000, 0, 200), arc(6000, 0, 300, 0, H)]);
  const ed = fakeEditor(doc);
  start(ed, smartDimTool);
  click(ed, [500, 500]);                 // çizgi seçildi
  assert.match(ed.prompt, /2\. çizgi/);
  click(ed, [300, 700]);                 // kutu içi → hizalı
  ed.snap = { x: 3200, y: 0, k: 'quad' };
  click(ed, [3000 + 200, 0]);            // daire (dörtte bir yakalaması daire seçimini engellemez)
  ed.snap = null;
  click(ed, [3500, 300]);                // çap
  click(ed, [3000, 200]);                // daire yeniden
  typed(ed, 'R'); click(ed, [3300, 0]);  // yarıçap
  click(ed, [6000 + 300 * Math.cos(0.7), 300 * Math.sin(0.7)]); // yay → yarıçap varsayılan
  typed(ed, 'L'); click(ed, [6000, 450]);
  const d = dims(doc);
  assert.equal(d.length, 4);
  assert.equal(d[0].dimensionType, 1); assert.ok(near(dimValue(d[0]), Math.SQRT2 * 1000));
  assert.equal(d[1]._kind, 'dia'); assert.equal(dimValue(d[1]), 400);
  assert.equal(d[2]._kind, 'rad'); assert.equal(dimValue(d[2]), 200);
  assert.equal(d[3]._kind, 'arclen'); assert.ok(near(dimValue(d[3]), 300 * H, 1e-6));
  assert.ok(ed.tool, 'DIM sürekli: Enter\'a kadar açık');
  typed(ed, 'U');
  assert.equal(dims(doc).length, 3);
  enter(ed);
  assert.equal(ed.tool, null); assert.match(ed.finished, /3 ölçü/);
});

test('DIM: iki çizgi → açı; iki nokta → doğrusal (H/V kilidi, T yazı); yakalama varken tıklama noktadır', () => {
  const doc = new CadDocument();
  doc.addEntities('g', [line(0, 0, 1000, 0), line(0, 0, 0, 1000)]);
  const ed = fakeEditor(doc);
  start(ed, smartDimTool);
  click(ed, [600, 0]); click(ed, [0, 600]);   // 2. çizgi → açı
  assert.match(ed.prompt, /AÇI/);
  click(ed, [300, 300]);
  assert.ok(near(dimValue(dims(doc)[0]), 90));
  // yakalama etkin: çizginin üstüne tıklama 1. uzatma noktası olur
  ed.snap = { x: 1000, y: 0, k: 'end' };
  click(ed, [1000, 0]); ed.snap = null;
  assert.match(ed.prompt, /2\. uzatma/);
  click(ed, [3000, 2000]);
  typed(ed, 'V'); typed(ed, 'T'); typed(ed, 'KABLO <>'); click(ed, [4000, 1000]);
  const v = dims(doc)[1];
  assert.equal(v.rotationAngle, H); assert.ok(near(dimValue(v), 2000, 1e-9)); assert.equal(v.text, 'KABLO <>');
  // yazılan koordinat nesne seçmez (çizgi üzerindeki nokta bile)
  typed(ed, 'X'); assert.match(ed.msgs.at(-1), /Geçersiz seçenek/);
  ed.tool.onPoint([500, 0]);
  assert.match(ed.prompt, /2\. uzatma/);
  ed.tool.onPoint([500, 0]); assert.match(ed.msgs.at(-1), /aynı/);
  enter(ed); assert.equal(ed.prompt.startsWith('DIM — Nesne'), true);
});

test('DIM A: yay açısı ve köşe (Enter) ile açısal; O: koordinat; L: katman', () => {
  const doc = new CadDocument();
  doc.addEntities('g', [arc(0, 0, 100, 0, Math.PI / 3)]);
  const ed = fakeEditor(doc);
  start(ed, smartDimTool);
  typed(ed, 'A'); click(ed, [100 * Math.cos(0.5), 100 * Math.sin(0.5)]); click(ed, [-300, -300]);
  assert.ok(near(dimValue(dims(doc)[0]), 60, 1e-6));
  typed(ed, 'A'); enter(ed); ed.tool.onPoint([1000, 1000]); ed.tool.onPoint([2000, 1000]); ed.tool.onPoint([1000, 2000]); ed.tool.onPoint([1300, 1300]);
  assert.ok(near(dimValue(dims(doc)[1]), 90, 1e-6));
  typed(ed, 'L'); typed(ed, 'OLCU-E');
  typed(ed, 'O'); ed.tool.onPoint([700, 300]); ed.tool.onPoint([700, 900]);
  const o = dims(doc)[2];
  assert.equal(o._kind, 'ord'); assert.equal(o._axis, 'X'); assert.equal(dimValue(o), 700); assert.equal(o.layer, 'OLCU-E');
  assert.ok(doc.layers.has('OLCU-E'));
  smartDimSettings.layer = null;
});

test('DBA / DCO komutları: son ölçüden zincir, U geri al, Enter → seç, tıklayarak taban ölçüsü', () => {
  const doc = new CadDocument();
  const ed = fakeEditor(doc);
  // son ölçü yok → seçim istenir
  start(ed, (e) => chainTool(e, 'baseline'));
  assert.match(ed.prompt || ed.tool.prompt, /Taban ölçüsünü seçin/);
  enter(ed); assert.equal(ed.tool, null);
  doc.addEntities('d', [linearDim([0, 0], [1000, 0], [500, -300], { rot: 0, props })]);
  assert.ok(lastDim(ed));
  start(ed, (e) => chainTool(e, 'baseline'));
  assert.match(ed.tool.prompt, /2\. uzatma/);
  ed.tool.onPoint([2000, 0]); ed.tool.onPoint([3500, 0]);
  let d = dims(doc);
  assert.deepEqual(d.slice(1).map(dimValue), [2000, 3500]);
  assert.deepEqual(d.slice(1).map((e) => e.definitionPoint.y), [-400, -500]); // DIMDLI 100
  typed(ed, 'U'); assert.equal(dims(doc).length, 2);
  ed.tool.onPoint([5000, 0]);
  assert.equal(dims(doc).at(-1).definitionPoint.y, -500); // geri alınan adım boşluk bırakmaz
  enter(ed); assert.match(ed.tool.prompt, /seçin/);
  enter(ed); assert.equal(ed.tool, null); assert.match(ed.finished, /2 ölçü/);
  // DCO: son ölçü (5000'e taban) → 5000'den devam
  start(ed, (e) => chainTool(e, 'continue'));
  ed.tool.onPoint([6200, 0]);
  const c = dims(doc).at(-1);
  assert.deepEqual([c.subDefinitionPoint1.x, dimValue(c), c.definitionPoint.y], [5000, 1200, -500]);
  // S → ilk ölçüyü 1. uzatma çizgisine yakın tıklayarak seç: sürekli ölçü 0'dan sola
  typed(ed, 'S'); click(ed, [20, -300]);
  ed.tool.onPoint([-800, 0]);
  const l = dims(doc).at(-1);
  assert.equal(l.subDefinitionPoint1.x, 0); assert.equal(dimValue(l), 800); assert.equal(l.definitionPoint.y, -300);
  // desteklenmeyen ölçü
  doc.addEntities('r', [radialDim('rad', [9000, 0], 100, [9100, 0], { props })]);
  typed(ed, 'S'); click(ed, [9050, 0]);
  assert.match(ed.msgs.at(-1), /zincirlenemez/);
});

test('DIM B / C: DIM içinden zincir, Enter ile DIM ana istemine dönüş', () => {
  const doc = new CadDocument();
  doc.addEntities('g', [line(0, 0, 1000, 0)]);
  const ed = fakeEditor(doc);
  const dim = start(ed, smartDimTool);
  click(ed, [500, 0]); click(ed, [500, -300]); // yatay doğrusal
  typed(ed, 'C');
  assert.notEqual(ed.tool, dim);
  ed.tool.onPoint([1800, 0]);
  enter(ed); enter(ed);
  assert.equal(ed.tool, dim); assert.match(ed.prompt, /^DIM — Nesne/);
  assert.deepEqual(dims(doc).map(dimValue), [1000, 800]);
  typed(ed, 'U'); assert.equal(dims(doc).length, 1); // DIM U zincirde eklenen ölçüyü de geri alır
  enter(ed); assert.equal(ed.tool, null);
});

test('Son ölçü: DIM → DLI (yerleşik) → DCO, en yeni ölçüden (DLI) devam eder', () => {
  const doc = new CadDocument();
  doc.addEntities('g', [line(0, 0, 1000, 0)]);
  const ed = fakeEditor(doc);
  start(ed, smartDimTool);
  click(ed, [500, 0]); click(ed, [500, -300]); enter(ed);
  const [dimId] = [...doc.items].filter(([, it]) => it.e.type === 'DIMENSION').map(([k]) => k);
  assert.equal(lastDim(ed).id, dimId);
  // DLI benzeri yerleşik ölçü (düşey, 5000,0 → 5000,2000) DIM'den sonra
  const [dliId] = doc.addEntities('DLI', [linearDim([5000, 0], [5000, 2000], [5500, 1000], { rot: H, props })]);
  assert.equal(lastDim(ed).id, dliId);
  start(ed, (e) => chainTool(e, 'continue'));
  ed.tool.onPoint([5000, 3500]);
  const c = dims(doc).at(-1);
  assert.deepEqual([c.subDefinitionPoint1.x, c.subDefinitionPoint1.y, dimValue(c), c.rotationAngle], [5000, 2000, 1500, H]);
  // geri alınan en yeni ölçü atlanır
  doc.undo(); doc.undo();
  assert.equal(lastDim(ed).id, dimId);
});

test('DIM: paralel 2. çizgiye tıklama ölçü çizgisi konumudur (reddedilmez)', () => {
  const doc = new CadDocument();
  doc.addEntities('g', [line(0, 0, 1000, 0), line(0, 200, 1000, 200)]);
  const ed = fakeEditor(doc);
  start(ed, smartDimTool);
  click(ed, [500, 0]); click(ed, [500, 200]);
  assert.equal(ed.msgs.some((m) => /paralel/.test(m)), false);
  const d = dims(doc);
  assert.equal(d.length, 1); assert.ok(near(dimValue(d[0]), 1000)); assert.equal(d[0].definitionPoint.y, 200);
  assert.match(ed.prompt, /^DIM — Nesne/);
});

test('DIM A: 2. çizgi yakalama işareti (orta/uç) varken de seçilir', () => {
  const doc = new CadDocument();
  doc.addEntities('g', [line(0, 0, 1000, 0), line(0, 0, 0, 1000)]);
  const ed = fakeEditor(doc);
  start(ed, smartDimTool);
  typed(ed, 'A'); click(ed, [600, 0]);
  assert.match(ed.prompt, /2\. çizgiyi/);
  ed.snap = { x: 0, y: 500, k: 'mid' };
  click(ed, [0, 500]); ed.snap = null;
  assert.equal(ed.msgs.some((m) => /İkinci bir çizgi/.test(m)), false);
  assert.match(ed.prompt, /AÇI — Ölçü yayının/);
  click(ed, [300, 300]);
  assert.ok(near(dimValue(dims(doc)[0]), 90));
});

test('QDIM komutu: seçimden tek geri alma adımında ölçüler, kip seçenekleri, P referans', () => {
  const doc = new CadDocument();
  const ids = doc.addEntities('g', [ins(0, 0), ins(3000, 0), ins(6000, 0), ins(9600, 0)]);
  const ed = fakeEditor(doc);
  ids.forEach((id) => ed.sel.add(id));
  start(ed, qdimTool);
  assert.match(ed.tool.prompt, /Sürekli/);
  const n0 = doc.undoStack.length;
  ed.tool.onPoint([4000, 1500]);
  assert.deepEqual(dims(doc).map(dimValue), [3000, 3000, 3600]);
  assert.equal(doc.undoStack.length, n0 + 1); assert.equal(ed.sel.size, 0); assert.match(ed.finished, /3 ölçü/);
  doc.undo();
  ids.forEach((id) => ed.sel.add(id));
  start(ed, qdimTool);
  typed(ed, 'B'); typed(ed, 'P'); ed.tool.onPoint([6000, 0]);
  ed.tool.onPoint([4000, 1500]);
  assert.deepEqual(dims(doc).map(dimValue), [3000, 3600, 6000]);
  assert.deepEqual(dims(doc).map((e) => e.definitionPoint.y), [1500, 1600, 1700]);
  assert.equal(smartDimSettings.qdimMode, 'baseline'); smartDimSettings.qdimMode = 'continuous';
  // boş seçim / geometri yok
  ed.sel.clear(); const r = doc.addEntities('t', [{ type: 'TEXT', layer: '0', startPoint: { x: 0, y: 0 }, text: 'A', textHeight: 10 }]); ed.sel.add(r[0]);
  start(ed, qdimTool); ed.tool.onPoint([0, 0]); assert.equal(ed.tool, null);
});

test('DIMDLI: değer ayarı ve otomatik', () => {
  const ed = fakeEditor(new CadDocument());
  ed.app.dimStyle = { txt: 50 };
  start(ed, dimDliTool);
  assert.match(ed.tool.prompt, /otomatik = 75/);
  assert.equal(typed(ed, 'abc'), false);
  typed(ed, '120,5');
  assert.equal(ed.app.dimStyle.dli, 120.5); assert.equal(ed.app.dimStyle.txt, 50);
});

// ------------------------------------------------------------------ DXF

function sampleDoc() {
  const doc = new CadDocument();
  const base = linearDim([0, 0], [3000, 0], [1500, -500], { rot: 0, props });
  let ch = startChain(base, 'baseline', null, props);
  const out = [base];
  for (const x of [5000, 8000]) { const r = chainNext(ch, [x, 0], { dli: 300 }); ch = r.chain; out.push(r.ent); }
  out.push(...qdimBuild(qdimCollect([ins(0, 4000), ins(2500, 4000), ins(5000, 4000)]), [2000, 5000], { mode: 'continuous', props }));
  out.push(angularLinesDim({ a: [0, 9000], b: [2000, 9000], pick: [1000, 9000] }, { a: [0, 9000], b: [1000, 10000], pick: [500, 9500] }, [900, 9300], { props }));
  out.push(radialDim('dia', [9000, 9000], 400, [9600, 9000], { props }));
  doc.addEntities('d', out);
  return doc;
}

test('DXF: akıllı ölçüler gerçek DIMENSION olarak yazılır ve LibreDWG ile ölçü yazılarıyla geri okunur', async () => {
  const { LibreDwg, Dwg_File_Type } = await import('@mlightcad/libredwg-web');
  const { normalizeLibredwg } = await import('../src/normalize.js');
  // fileURLToPath: Windows'ta ve ASCII dışı (ör. "Masaüstü") yollarda da geçerli dosya yolu
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)));
  const doc = sampleDoc();
  const txt = writeDxf2004(doc);
  assert.equal((txt.match(/\n\s*0\r?\nDIMENSION\r?\n/g) || []).length, 7); // 3 taban + 2 QDIM + açı + çap
  const buf = Buffer.from(txt);
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const back = new CadDocument();
  back.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, blocks: db.tables.BLOCK_RECORD.entries, entities: db.entities }, 'y');
  const ds = [...back.items.values()].filter((i) => i.e.type === 'DIMENSION');
  assert.equal(ds.length, 7);
  const texts = ds.map((d) => d.prims.filter((p) => p.t === 'text').map((p) => p.str || p.text || '').join(' '));
  for (const v of ['3000', '5000', '8000', '2500', 'Ø800']) assert.ok(texts.some((s) => s.includes(v)), `${v} yok: ${texts.join(' | ')}`);
  // geri okunan taban ölçüsünden zincir sürdürülebilir (DWG/DXF ölçüsü)
  const lin = ds.map((d) => d.e).find((e) => dimInfo(e)?.kind === 'linear' && near(dimValue(e), 8000, 1e-6));
  assert.ok(lin, 'doğrusal ölçü geri okunmalı');
  const r = chainNext(startChain(lin, 'baseline', null, styleOf(lin, props)), [10000, 0], { dli: 300 });
  assert.ok(near(dimValue(r.ent), 10000, 1e-6));
  assert.ok(near(r.ent.definitionPoint.y, -500 - 900, 1e-6));
});

let ez = true; try { execFileSync('python3', ['-c', 'import ezdxf']); } catch { ez = false; }
test('DXF: ezdxf denetimi — tür ve ölçü değerleri', { skip: !ez && 'ezdxf yok' }, () => {
  const f = path.join(os.tmpdir(), 'vc_smartdim.dxf');
  fs.writeFileSync(f, writeDxf2004(sampleDoc()));
  const py = `import ezdxf,json,sys
from ezdxf import recover
d,a=recover.readfile(sys.argv[1])
out=[]
for e in d.modelspace().query('DIMENSION'):
  m=e.get_measurement()
  out.append([e.dxf.dimtype & 15, round(m,3) if isinstance(m,float) else None])
print(json.dumps({"err":[x.message for x in a.errors],"d":out}))`;
  const r = JSON.parse(execFileSync('python3', ['-c', py, f]).toString());
  assert.deepEqual(r.err, []);
  const lin = r.d.filter((x) => x[0] === 0).map((x) => x[1]);
  assert.deepEqual(lin, [3000, 5000, 8000, 2500, 2500]);
  assert.ok(r.d.some((x) => x[0] === 5 && near(x[1], 45, 1e-3)));
  assert.ok(r.d.some((x) => x[0] === 3 && x[1] === 800));
});
