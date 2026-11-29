// Boşluk toleranslı BO/HATCH (HPGAPTOL): köprü parçaları, bölge arama, ekran dışına taşan bölge, araç seçenekleri, SETVAR/LISP
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { collectSegments, regionAt, ringArea, pointInRing } from '../src/boundtools.js';
import { findBoundary } from '../src/boundary.js';
import { bridgeSegments, regionWithGaps, pickRegion, normalizeGapTol, parseGapTolOption, HPGAPTOL_MAX } from '../src/gaptol.js';
import { registry, getSysvar, setSysvar } from '../src/ext-api.js';
import { boundaryTool, geomSettings } from '../src/ext/geomtools.js';
import { sysvarTool } from '../src/ext/gaptol.js';
import { Lisp } from '../src/lisp.js';
import { Editor } from '../src/editor.js';

const near = (a, b, t = 1e-6) => Math.abs(a - b) <= t;
const line = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 } });
const rect = (x0, y0, x1, y1) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, vertices: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] });
const circle = (x, y, r) => ({ type: 'CIRCLE', layer: '0', colorIndex: 256, center: { x, y }, radius: r });
const arc = (x, y, r, a0, a1) => ({ type: 'ARC', layer: '0', colorIndex: 256, center: { x, y }, radius: r, startAngle: a0, endAngle: a1 });
const mk = (ents) => { const d = new CadDocument(); d.addEntities('x', ents); return d; };
const ALL = [-1000, -1000, 1000, 1000];

/** 100×60 oda, sol alt köşede 0,5 açıklık (sol duvar y = 0,5'te biter) */
const gapRoom = () => mk([line(0, 0, 100, 0), line(100, 0, 100, 60), line(100, 60, 0, 60), line(0, 60, 0, 0.5)]);

test('neredeyse kapalı oda: 0,5 açıklık tol 0 → bulunamaz, tol 1 → bulunur (tam alan)', () => {
  const doc = gapRoom();
  assert.equal(regionAt(doc, 50, 30, ALL), null);                              // eski çözücü
  assert.equal(pickRegion(doc, 50, 30, ALL, { gapTol: 0 }), null);
  assert.equal(pickRegion(doc, 50, 30, ALL, { gapTol: 0.4 }), null);          // tolerans açıklıktan küçük
  const r = pickRegion(doc, 50, 30, ALL, { gapTol: 1 });
  assert.ok(r);
  assert.ok(near(r.area, 6000), String(r.area));
  assert.equal(r.outer.length / 2, 4);                                        // köprü sol duvarla doğrusal: 4 köşe
  assert.equal(r.bridges.length, 1);
  assert.ok(near(Math.hypot(r.bridges[0][2] - r.bridges[0][0], r.bridges[0][3] - r.bridges[0][1]), 0.5));
  // HATCH yolu (halka kipi) de aynı sınırı verir; tol 0'da eski findBoundary ile aynı sonuç (null)
  assert.equal(findBoundary(doc, 50, 30, ALL), null);
  assert.equal(pickRegion(doc, 50, 30, ALL, { gapTol: 0, mode: 'ring' }), null);
  const h = pickRegion(doc, 50, 30, ALL, { gapTol: 1, mode: 'ring' });
  assert.ok(near(ringArea(h.outer), 6000));
});

test('tam tolerans sınırı: açıklık = tol köprülenir, köprüler yalnız serbest uçlardan', () => {
  const doc = gapRoom();
  assert.ok(pickRegion(doc, 50, 30, ALL, { gapTol: 0.5 }));
  const segs = collectSegments(doc, ALL);
  const br = bridgeSegments(segs, 1);
  assert.equal(br.length, 1);                                                // iki serbest uç → tek (tekrarsız) köprü
  assert.deepEqual(bridgeSegments(segs, 0), []);
  // kapalı çizimde serbest uç yok → köprü yok, sonuç tol 0 ile aynı
  const closed = mk([rect(0, 0, 100, 60), circle(70, 30, 10)]);
  assert.deepEqual(bridgeSegments(collectSegments(closed, ALL), 5), []);
  const a = pickRegion(closed, 30, 30, ALL, { gapTol: 0 }), b = pickRegion(closed, 30, 30, ALL, { gapTol: 5 });
  assert.deepEqual(a.outer, b.outer);
  assert.ok(near(a.area, b.area));
  assert.equal(b.bridges.length, 0);
});

test('T-boşluğu: duvara 0,5 varmayan bölme çizgisi tol 1 ile odayı ikiye ayırır', () => {
  const doc = mk([rect(0, 0, 100, 60), line(50, 0, 50, 59.5)]);
  const r0 = pickRegion(doc, 25, 30, ALL, { gapTol: 0 });
  assert.ok(near(r0.area, 6000));                                             // açıklıktan sızar: tüm oda
  const r1 = pickRegion(doc, 25, 30, ALL, { gapTol: 1 });
  assert.ok(near(r1.area, 3000), String(r1.area));
  const r2 = pickRegion(doc, 75, 30, ALL, { gapTol: 1 });
  assert.ok(near(r2.area, 3000));
  assert.equal(r1.bridges.length, 1);
  assert.ok(near(r1.bridges[0][0], 50) && near(r1.bridges[0][3], 60));       // dik köprü (50, 59,5) → (50, 60)
});

test('yaylı duvar: yay ucu ile duvar arasında 0,5 açıklık', () => {
  const da = 0.5 / 30;                                                       // yay ucunun kayması (rad) ≈ 0,5 birim
  const doc = mk([line(0, 0, 100, 0), line(0, 0, 0, 60), line(0, 60, 100, 60), arc(100, 30, 30, -Math.PI / 2, Math.PI / 2 - da)]);
  assert.equal(pickRegion(doc, 50, 30, ALL, { gapTol: 0 }), null);
  const r = pickRegion(doc, 50, 30, ALL, { gapTol: 1 });
  assert.ok(r);
  const exact = 6000 + (Math.PI * 900) / 2;                                   // dikdörtgen + yarım daire
  assert.ok(Math.abs(r.area - exact) / exact < 2e-3, String(r.area));
  assert.ok(r.bridges.length >= 1);
});

test('adalar etkilenmez: açıklıklı odada kolonlar ada olarak kalır', () => {
  const doc = mk([line(0, 0, 100, 0), line(100, 0, 100, 60), line(100, 60, 0, 60), line(0, 60, 0, 0.5), circle(70, 30, 10), rect(10, 10, 30, 20)]);
  const r = pickRegion(doc, 50, 45, ALL, { gapTol: 1, islands: true });
  assert.equal(r.islands.length, 2);
  assert.ok(near(r.area, 6000 - 200 - ringArea(r.islands.find((x) => x.length > 8)), 1e-6));
  const off = pickRegion(doc, 50, 45, ALL, { gapTol: 1, islands: false });
  assert.equal(off.islands.length, 0);
  assert.ok(near(off.area, 6000));
  // ada içinden tıklama adayı verir
  const c = pickRegion(doc, 70, 30, ALL, { gapTol: 1 });
  assert.ok(Math.abs(c.area - Math.PI * 100) / (Math.PI * 100) < 2e-3);
});

test('çift çizgili duvar: kapı açıklığı (0,9) tol 1 ile kapanır, iç oda bulunur', () => {
  // dış 0..100×0..60, iç (duvar kalınlığı 0,2) 0,2..99,8×0,2..59,8; alt duvarda 40–40,9 arası kapı, uç kapakları yok
  const ents = [
    line(0, 0, 40, 0), line(40.9, 0, 100, 0), line(100, 0, 100, 60), line(100, 60, 0, 60), line(0, 60, 0, 0),
    line(0.2, 0.2, 40, 0.2), line(40.9, 0.2, 99.8, 0.2), line(99.8, 0.2, 99.8, 59.8), line(99.8, 59.8, 0.2, 59.8), line(0.2, 59.8, 0.2, 0.2),
  ];
  const doc = mk(ents);
  assert.equal(pickRegion(doc, 50, 30, ALL, { gapTol: 0 }), null);           // içerisi dışarıya açık
  const r = pickRegion(doc, 50, 30, ALL, { gapTol: 1 });
  assert.ok(near(r.area, 99.6 * 59.6, 1e-6), String(r.area));
});

test('ekrana sığmayan bölge: arama büyütülür; ekran dışındaki bölme duvarı hesaba katılır', () => {
  // ayrı çizgilerden oda: sağ duvar görünür alanın tamamen dışında. Belge ızgarası kaba hücreli olduğundan sorgu,
  // ekranı uzak (büyük) çizimdeki gibi kesin kutu kesişimine indirgenir.
  const exact = (d) => { d.query = (x0, y0, x1, y1) => new Set([...d.items.values()].filter((it) => it.bbox && !(it.bbox[2] < x0 || it.bbox[0] > x1 || it.bbox[3] < y0 || it.bbox[1] > y1)).map((it) => it.id)); return d; };
  const doc = exact(mk([line(0, 0, 100, 0), line(100, 0, 100, 60), line(100, 60, 0, 60), line(0, 60, 0, 0)]));
  const view = [-10, -10, 40, 70];
  assert.equal(regionAt(doc, 20, 30, view), null);                            // eski: yalnız ekran → bulunamaz
  const r = pickRegion(doc, 20, 30, view);
  assert.ok(near(r.area, 6000));
  assert.equal(r.expanded, true);
  // kapalı dış sınır ekranda kesişiyor ama bölme duvarı (x = 50) ekran dışında: eski sonuç yanlış (6000), yeni doğru (3000)
  const doc2 = exact(mk([rect(0, 0, 100, 60), line(50, 0, 50, 60)]));
  assert.ok(near(regionAt(doc2, 20, 30, view).area, 6000));
  assert.ok(near(pickRegion(doc2, 20, 30, view).area, 3000));
  // HATCH halka kipi de
  assert.ok(near(ringArea(pickRegion(doc2, 20, 30, view, { mode: 'ring' }).outer), 3000));
  // ekrandaki bölge tam görünüyorsa sonuç ve dikdörtgen değişmez
  const r3 = pickRegion(doc2, 20, 30, [-10, -10, 200, 200]);
  assert.equal(r3.expanded, false);
  // boşlukta tıklama: bulunamaz
  assert.equal(pickRegion(doc2, 500, 500, [450, 450, 550, 550]), null);
});

test('HATCH halka kipi: sağında ada bulunan iç nokta (eski çözücünün kaçırdığı) bulunur', () => {
  const doc = mk([rect(0, 0, 100, 60), circle(70, 30, 10)]);
  assert.equal(findBoundary(doc, 40, 30, ALL), null);                         // ışın önce adaya çarpar
  const r = pickRegion(doc, 40, 30, ALL, { mode: 'ring' });
  assert.ok(near(ringArea(r.outer), 6000));
  assert.equal(r.islands.length, 0);
  // eski çözücünün bulduğu bölge aynen korunur
  const doc2 = mk([rect(0, 0, 100, 60)]);
  assert.deepEqual(pickRegion(doc2, 40, 30, ALL, { mode: 'ring' }).outer, findBoundary(doc2, 40, 30, ALL));
});

test('çok fazla parça: ilk aramada tooMany', () => {
  const ents = []; for (let i = 0; i < 300; i++) ents.push(line(i, 0, i, 10));
  const doc = mk(ents);
  assert.deepEqual(pickRegion(doc, 5, 5, ALL, { maxSegs: 100 }), { tooMany: true });
});

test('büyük mutlak koordinat (UTM): açıklık köprülenir', () => {
  const X = 500000, Y = 4500000;
  const doc = mk([line(X, Y, X + 100, Y), line(X + 100, Y, X + 100, Y + 60), line(X + 100, Y + 60, X, Y + 60), line(X, Y + 60, X, Y + 0.5)]);
  const r = pickRegion(doc, X + 50, Y + 30, [X - 1000, Y - 1000, X + 1000, Y + 1000], { gapTol: 1 });
  assert.ok(r && near(r.area, 6000, 1e-4), String(r?.area));
});

test('HPGAPTOL doğrulama ve seçenek ayrıştırma', () => {
  assert.equal(normalizeGapTol('0,5'), 0.5);
  assert.equal(normalizeGapTol(2n), 2);
  assert.equal(normalizeGapTol(HPGAPTOL_MAX), HPGAPTOL_MAX);
  assert.throws(() => normalizeGapTol(-1), /0 ile 5000/);
  assert.throws(() => normalizeGapTol(5001), /0 ile 5000/);
  assert.throws(() => normalizeGapTol('abc'), /sayı/);
  assert.throws(() => normalizeGapTol(' '), /sayı/);
  assert.deepEqual(parseGapTolOption('t'), { ask: true });
  assert.deepEqual(parseGapTolOption('boşluk'), { ask: true });
  assert.deepEqual(parseGapTolOption('HPGAPTOL'), { ask: true });
  assert.deepEqual(parseGapTolOption('T0,5'), { value: 0.5 });
  assert.deepEqual(parseGapTolOption('t 2'), { value: 2 });
  assert.ok(parseGapTolOption('T-1').error);
  assert.equal(parseGapTolOption('A'), null);
  assert.equal(parseGapTolOption('10,20'), null);
});

// ---------------- araçlar ----------------
function fakeEditor(doc) {
  const ed = {
    doc, sel: new Set(), msgs: [], prompt: '', finished: null, tool: null,
    app: { message: (m, err) => ed.msgs.push(m) },
    tol: () => 0.5, unitName: () => 'mm',
    setPrompt(p) { if (ed.tool) ed.tool.prompt = p; ed.prompt = p; },
    selectionChanged() {},
    finishTool(m) { ed.tool = null; ed.finished = m ?? ''; },
    newEntityProps: () => ({ layer: 'YENI', colorIndex: 256, lineType: '', isVisible: true }),
    hitTest: () => null,
    r: { viewRect: () => [-10, -10, 110, 70] },
  };
  return ed;
}
const start = (ed, f) => { ed.tool = f(ed); return ed.tool; };

test('sistem değişkeni HPGAPTOL: kayıt, varsayılan 0, doğrulama; SETVAR ve HPGAPTOL komutları', () => {
  assert.equal(registry.commands.HPGAPTOL, 'hpgaptol');
  assert.equal(registry.commands.SETVAR, 'setvar');
  assert.equal(typeof registry.tools.setvar, 'function');
  assert.equal(typeof registry.ringFinder, 'function');
  assert.equal(getSysvar('HPGAPTOL'), 0);
  assert.throws(() => setSysvar('HPGAPTOL', -2), /0 ile 5000/);
  assert.equal(getSysvar('HPGAPTOL'), 0);
  const ed = fakeEditor(mk([]));
  let t = start(ed, (e) => sysvarTool(e, null));
  assert.match(t.prompt, /SETVAR/);
  t.onValue('hpgaptol');
  assert.match(t.prompt, /HPGAPTOL için yeni değer girin <0>/);
  t.onValue('9999');
  assert.match(ed.msgs.at(-1), /0 ile 5000/);
  t.onValue('1,5');
  assert.equal(getSysvar('HPGAPTOL'), 1.5);
  assert.match(ed.finished, /HPGAPTOL = 1,5/);
  t = start(ed, (e) => sysvarTool(e, null));
  t.onValue('YOKBOYLE');
  assert.match(ed.msgs.at(-1), /Bilinmeyen/);
  t = start(ed, registry.tools.hpgaptol);
  t.onValue('0');
  assert.equal(getSysvar('HPGAPTOL'), 0);
});

test('LISP: (getvar "HPGAPTOL") / (setvar "HPGAPTOL" 0.5); aralık dışı hata; diğer değişkenler eskisi gibi', async () => {
  const lisp = new Lisp({ editor: {}, app: {}, doc: () => mk([]) });
  for (const fn of registry.lispInstallers) { try { fn(lisp, {}); } catch { /* DOM gerektiren eklentiler */ } }
  assert.equal(await lisp.evalString('(getvar "HPGAPTOL")'), 0);
  assert.equal(await lisp.evalString('(setvar "HPGAPTOL" 0.5)'), 0.5);
  assert.equal(getSysvar('HPGAPTOL'), 0.5);
  assert.equal(await lisp.evalString('(getvar "hpgaptol")'), 0.5);
  await assert.rejects(() => lisp.evalString('(setvar "HPGAPTOL" -1)'), /0 ile 5000/);
  assert.equal(await lisp.evalString('(setvar "USERR1" 3.0)'), 3);
  assert.equal(await lisp.evalString('(getvar "USERR1")'), 3);
  setSysvar('HPGAPTOL', 0);
});

test('BO aracı: T seçeneği ile tolerans verilir; seçili bölge yeniden hesaplanır; köprü mesajı', () => {
  geomSettings.islands = true;
  setSysvar('HPGAPTOL', 0);
  const doc = gapRoom();
  const ed = fakeEditor(doc);
  const t = start(ed, boundaryTool);
  assert.match(t.prompt, /T=Boşluk toleransı \(0\)/);
  t.onPoint([50, 30]);
  assert.match(ed.msgs.at(-1), /bulunamadı.*T ile boşluk toleransı/);
  assert.equal(t.onValue('t'), true);
  assert.match(ed.prompt, /Boşluk toleransı \(HPGAPTOL\) girin <0>/);
  assert.equal(t.onValue('-3'), true);                                       // geçersiz: istem sürer
  assert.match(ed.msgs.at(-1), /0 ile 5000/);
  assert.equal(t.onValue('1'), true);
  assert.equal(getSysvar('HPGAPTOL'), 1);
  assert.match(t.prompt, /T=Boşluk toleransı \(1\)/);
  t.onPoint([50, 30]);
  assert.match(ed.msgs.at(-1), /net alan 6\.000 mm².*1 boşluk köprülendi/);
  // A/G seçenekleri etkilenmez
  assert.equal(t.onValue('a'), true);
  assert.equal(geomSettings.islands, false);
  t.onValue('a');
  t.finish();
  const pl = [...doc.items.values()].filter((it) => it.e.type === 'LWPOLYLINE' && it.e.layer === 'YENI');
  assert.equal(pl.length, 1);
  assert.equal(pl[0].e.flag, 1);
  assert.equal(pl[0].e.vertices.length, 4);
  // T0 doğrudan değer
  const t2 = start(ed, boundaryTool);
  assert.equal(t2.onValue('T0'), true);
  assert.equal(getSysvar('HPGAPTOL'), 0);
});

/** Gerçek Editor: tuval/çizici yalnız olay bağlama ve istek için taklit edilir */
function realEditor(doc) {
  const msgs = [], prompts = [];
  const renderer = {
    canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 50, cy: 30 },
    viewRect: () => [-10, -10, 110, 70], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y],
    request() {}, requestOverlay() {},
  };
  const app = { renderer, doc, message: (m) => msgs.push(m), prompt: (p) => prompts.push(p), onTool() {}, askHatch: async () => ({ pattern: 'ANSI31', scale: 1, angle: 0 }) };
  const ed = new Editor(app);
  return { ed, msgs, prompts };
}

test('HATCH aracı: komut satırında T seçeneği ve boşluk toleranslı iç nokta (gerçek Editor)', async () => {
  setSysvar('HPGAPTOL', 0);
  const doc = gapRoom();
  const { ed, msgs, prompts } = realEditor(doc);
  ed.run('H');
  assert.equal(ed.tool.name, 'hatch');
  assert.match(prompts.at(-1), /T=boşluk toleransı \(0\)$/);
  ed.tool.onPoint([50, 30]);
  assert.match(msgs.at(-1), /bulunamadı.*HPGAPTOL/);
  ed.input('T');                                                             // TEXT komutuna gitmez: seçenek
  assert.equal(ed.tool.name, 'hatch');
  assert.match(prompts.at(-1), /Boşluk toleransı \(HPGAPTOL\) girin <0>/);
  ed.input('1');
  assert.equal(getSysvar('HPGAPTOL'), 1);
  assert.match(prompts.at(-1), /^TARAMA — 0 sınır.*T=boşluk toleransı \(1\)$/);
  ed.tool.onPoint([50, 30]);
  assert.match(msgs.at(-1), /1 boşluk köprülendi/);
  assert.match(prompts.at(-1), /^TARAMA — 1 sınır/);
  await ed.tool.finish();
  const h = [...doc.items.values()].find((it) => it.e.type === 'HATCH');
  assert.ok(h);
  const ring = h.e.boundaryPaths[0].vertices.flatMap((q) => [q.x, q.y]);
  assert.ok(near(Math.abs(ringArea(ring)), 6000));
  assert.ok(pointInRing(50, 30, ring));
  // doğrudan değer: T0
  ed.run('HATCH');
  ed.input('T0');
  assert.equal(getSysvar('HPGAPTOL'), 0);
  assert.equal(ed.tool.name, 'hatch');
  ed.cancel(true);
});

test('alan (iç nokta) ve ışık araçları da halka bulucuyu kullanır', () => {
  setSysvar('HPGAPTOL', 1);
  const doc = gapRoom();
  const { ed, msgs } = realEditor(doc);
  ed.run('areapick');
  ed.tool.onPoint([50, 30]);
  assert.match(msgs.at(-1), /Alan: 6\.000/);
  setSysvar('HPGAPTOL', 0);
  ed.tool.onPoint([50, 30]);
  assert.match(msgs.at(-1), /bulunamadı/);
  ed.cancel(true);
});

// ---------------- inceleme düzeltmeleri (regresyon) ----------------
/** Pafta çerçevesi + kapalı bir oda + LINE'lardan 0,5 açıklıklı oda (1000..1100 × 1000..1060) */
const framedGapRoom = () => mk([
  rect(0, 0, 10000, 7000), rect(3000, 3000, 4000, 4000),
  line(1000, 1000, 1100, 1000), line(1100, 1000, 1100, 1060), line(1100, 1060, 1000, 1060), line(1000, 1060, 1000, 1000.5),
]);
const VIEW = [990, 990, 1110, 1070];

test('halka kipi HPGAPTOL=0: açıklıklı oda dıştaki çerçeveyi döndürmez (eski findBoundary gibi null)', () => {
  const doc = framedGapRoom();
  assert.equal(findBoundary(doc, 1050, 1030, VIEW), null);
  assert.equal(pickRegion(doc, 1050, 1030, VIEW, { gapTol: 0, mode: 'ring' }), null);
  // tolerans açıklıktan küçükse de çerçeve döndürülmez; yeterli toleransla oda bulunur
  assert.equal(pickRegion(doc, 1050, 1030, VIEW, { gapTol: 0.4, mode: 'ring' }), null);
  const r = pickRegion(doc, 1050, 1030, VIEW, { gapTol: 1, mode: 'ring' });
  assert.ok(r && near(ringArea(r.outer), 6000), String(r && ringArea(r.outer)));
  // odanın dışında, çerçevenin içinde tıklama: çerçeve (sağdaki kapalı oda ada olarak doğrulanır) bulunur
  const f = pickRegion(doc, 2000, 3500, [1500, 3000, 2500, 4000], { gapTol: 0, mode: 'ring' });
  assert.ok(f && near(ringArea(f.outer), 70e6));
  assert.equal(f.islands.length, 0);
});

test('HATCH (gerçek Editor) HPGAPTOL=0: açıklıklı odada tarama oluşmaz', async () => {
  setSysvar('HPGAPTOL', 0);
  const doc = framedGapRoom();
  const { ed, msgs } = realEditor(doc);
  ed.r.viewRect = () => VIEW;
  ed.run('H');
  ed.tool.onPoint([1050, 1030]);
  assert.match(msgs.at(-1), /Kapalı sınır bulunamadı/);
  await ed.tool.finish();
  assert.equal([...doc.items.values()].filter((it) => it.e.type === 'HATCH').length, 0);
  ed.cancel(true);
});

test('T alt isteminde Enter: değer korunur, HATCH/BO bitmez', async () => {
  setSysvar('HPGAPTOL', 1);
  // HATCH (gerçek Editor)
  const doc = gapRoom();
  const { ed, prompts } = realEditor(doc);
  let asked = 0;
  ed.app.askHatch = async () => { asked++; return { pattern: 'ANSI31', scale: 1, angle: 0 }; };
  ed.run('H');
  ed.tool.onPoint([50, 30]);
  ed.input('T');
  assert.match(prompts.at(-1), /Boşluk toleransı \(HPGAPTOL\) girin <1>/);
  ed.input('');
  assert.equal(ed.tool?.name, 'hatch');
  assert.equal(asked, 0);
  assert.equal(getSysvar('HPGAPTOL'), 1);
  assert.match(prompts.at(-1), /^TARAMA — 1 sınır.*T=boşluk toleransı \(1\)$/);
  assert.equal([...doc.items.values()].filter((it) => it.e.type === 'HATCH').length, 0);
  ed.input('');                                                              // ikinci Enter: normal bitiş (desen)
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(asked, 1);
  // BO
  const doc2 = gapRoom();
  const fe = fakeEditor(doc2);
  const t = start(fe, boundaryTool);
  t.onPoint([50, 30]);
  t.onValue('T');
  assert.match(fe.prompt, /girin <1>/);
  t.finish();                                                                // Enter
  assert.equal(fe.tool, t);
  assert.equal(fe.finished, null);
  assert.match(fe.prompt, /^SINIR \(BO\).*1 bölge/);
  assert.equal([...doc2.items.values()].filter((it) => it.e.layer === 'YENI').length, 0);
  t.finish();
  assert.match(fe.finished, /BOUNDARY: 1 sınır/);
  setSysvar('HPGAPTOL', 0);
});

test('ışık ve alan araçlarının hata iletisi HPGAPTOL önerir (ekran şartı yok)', () => {
  setSysvar('HPGAPTOL', 0);
  const { ed, msgs } = realEditor(gapRoom());
  ed.run('areapick');
  ed.tool.onPoint([50, 30]);
  assert.match(msgs.at(-1), /bulunamadı.*HPGAPTOL/);
  assert.doesNotMatch(msgs.at(-1), /ekranda/);
  ed.cancel(true);
  ed.run('light');
  ed.tool.onPoint([50, 30]);
  assert.match(msgs.at(-1), /oda sınırı bulunamadı.*HPGAPTOL/);
  assert.doesNotMatch(msgs.at(-1), /ekranda/);
  ed.cancel(true);
});
