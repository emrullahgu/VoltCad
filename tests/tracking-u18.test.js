// Ü1.8 (ürünleşme planı §8.1): polar izleme + OTRACK AutoCAD eşliği — POLARANG/POLARADDANG/POLARMODE/POLARDIST,
// iz yolları ve iki yolun kesişimi, OTRACK + polar/ortho birleşimi, iz yolunda doğrudan mesafe, PolarSnap, F9 ızgara
// yakalaması (F7 yalnız görüntü), Shift ile geçici Ortho, SNAP / GRID / ORTHO komutları.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  POLAR_INCS, POLARMODE_BITS, MAX_TRACKS, normAng, dir, parseAddAng, formatAddAng, polarAngles, polarTrack, snapDist, gridSnap, gridSpacing,
  orthoActive, trackLines, polarRays, lineX, resolveAlignment, pointOnPath, alongPath, pathAngleDeg, toggleTrack,
  parseOnOff, parseSnapGridOpt, parseSnapType,
} from '../src/tracking.js';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { SYSVARS } from '../src/sysvars.js';
import { registry } from '../src/ext-api.js';
import { __draftaids } from '../src/ext/draftaids.js';
import { classifyCommand } from '../src/review/mode.js';

const D = Math.PI / 180;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
const nearP = (p, q, eps = 1e-9) => { near(p[0], q[0], eps); near(p[1], q[1], eps); };

function mkEditor(doc = new CadDocument()) {
  const renderer = {
    canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, showGrid: false,
    viewRect: () => [-100, -100, 100, 100], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {},
  };
  const msgs = [];
  const app = { renderer, doc, message: (m, err) => msgs.push([m, !!err]), prompt() {}, onTool() {} };
  const ed = new Editor(app);
  ed.otrack = false; ed.polar = false; ed.ortho = false;
  return { ed, app, renderer, msgs };
}
const baseTool = (pts = [[0, 0]], got = []) => ({ name: 'test', prompt: 'Nokta:', pts, base: () => pts.at(-1), onPoint(p) { got.push(p); } });

// ---------------------------------------------------------------- saf matematik
test('polar açıları: POLARANG katları, ek açılar yalnız kendileri (POLARMODE 4), göreli kökende döner', () => {
  assert.deepEqual([...POLAR_INCS], [90, 45, 30, 22.5, 18, 15, 10, 5], 'AutoCAD durum çubuğu listesi');
  const a90 = polarAngles({ inc: 90 });
  assert.equal(a90.length, 4); a90.forEach((a, i) => near(a, i * 90 * D));
  assert.equal(polarAngles({ inc: 22.5 }).length, 16);
  assert.equal(polarAngles({ inc: 18 }).length, 20);
  assert.equal(polarAngles({ inc: 7 }).length, 52, '360/7 tam değil: 0…357');
  const withAdd = polarAngles({ inc: 90, add: [30, 90], useAdd: true });
  assert.equal(withAdd.length, 5, '90 zaten artım katı: yinelenmez; 30 tek başına (60, 120 değil)');
  near(withAdd[1], 30 * D);
  assert.equal(polarAngles({ inc: 90, add: [30], useAdd: false }).length, 4, 'POLARMODE 4 yoksa ek açı izlenmez');
  const rel = polarAngles({ inc: 90, ref: 45 * D });
  near(rel[0], 45 * D); near(rel[3], 315 * D);
  near(normAng(-Math.PI / 2), 1.5 * Math.PI);
  assert.deepEqual(dir(Math.PI / 2), [0, 1], 'eksen yönleri tam');
  assert.deepEqual(dir(Math.PI), [-1, 0]);
});

test('POLARADDANG çözümü: ";" ayırıcı, ondalık virgül, yinelenen atılır, en çok 10, geçersizde hata', () => {
  assert.deepEqual(parseAddAng('7;33,5;7;-10'), [7, 33.5, 350]);
  assert.deepEqual(parseAddAng(''), []);
  assert.deepEqual(parseAddAng([12, '13.5']), [12, 13.5]);
  assert.equal(formatAddAng([7, 33.5]), '7;33.5');
  assert.throws(() => parseAddAng('a;5'));
  assert.throws(() => parseAddAng(Array.from({ length: 11 }, (_, i) => i + 1)));
});

test('polar ışını ve PolarSnap/ızgara yuvarlaması; uyarlamalı ızgara aralığı', () => {
  const h = polarTrack([0, 0], [10, 9], polarAngles({ inc: 45 }), 2);
  near(h.a, 45 * D); nearP([h.x, h.y], [19 * Math.SQRT1_2 * Math.SQRT1_2, 19 * Math.SQRT1_2 * Math.SQRT1_2]);
  assert.equal(polarTrack([0, 0], [10, 5], polarAngles({ inc: 90 }), 2), null, 'tolerans dışı');
  assert.equal(snapDist(12.4, 5), 10); assert.equal(snapDist(13, 5), 15); assert.equal(snapDist(1, 5), 5, 'en az bir adım');
  assert.equal(snapDist(-12, 5), -10); assert.equal(snapDist(12.4, 0), 12.4);
  assert.deepEqual(gridSnap([13, 17], [10, 10]), [10, 20]);
  assert.deepEqual(gridSnap([13, 17], [5, 20]), [15, 20]);
  assert.deepEqual(gridSnap([13, 17], [10, 10], [1, 1]), [11, 21], 'SNAPBASE');
  assert.equal(gridSpacing(10, 1), 10);
  assert.equal(gridSpacing(10, 0.1), 250, '1 px/birim aralık: 10 → 50 → 250 (≥ 6 px)');
  assert.equal(gridSpacing(10, 0.1, { minPx: 12 }), 250);
  assert.equal(gridSpacing(0, 1), null);
  assert.equal(orthoActive(false, true), true); assert.equal(orthoActive(true, true), false); assert.equal(orthoActive(true, false), true);
});

test('iz yolları: dik iki doğru ya da polar açıların tümü (π modülünde tekil); doğru kesişimi tam', () => {
  const tl = trackLines([{ x: 1, y: 2 }], [0, Math.PI / 2, Math.PI, 1.5 * Math.PI]);
  assert.equal(tl.length, 2, '0/180 ve 90/270 aynı doğru');
  assert.equal(trackLines([{ x: 0, y: 0 }, { x: 5, y: 5 }], polarAngles({ inc: 45 })).length, 8);
  const X = lineX({ o: [0.1, 0], a: 0 }, { o: [0.3, 7], a: Math.PI / 2 });
  assert.equal(X.x, 0.3); assert.equal(X.y, 0, 'eksen doğrultulu: kayan nokta artığı yok');
  assert.equal(lineX({ o: [0, 0], a: 0 }, { o: [0, 1], a: Math.PI }), null, 'paralel');
  assert.equal(polarRays(null, [0]).length, 0);
});

test('hizalama çözümü: iki iz yolunun kesişimi öncelikli; tek yol izdüşümü; ışın arkası sayılmaz', () => {
  const lines = [...trackLines([{ x: 0, y: 0 }, { x: 10, y: 5 }], [0, Math.PI / 2])];
  const h = resolveAlignment([10.3, 0.4], lines, 1);
  assert.equal(h.kind, 'int'); assert.deepEqual([h.x, h.y], [10, 0]);
  assert.deepEqual(h.paths.map((l) => l.pt.x).sort(), [0, 10], 'iki ayrı noktanın yolları');
  const one = resolveAlignment([30, 0.4], lines, 1);
  assert.equal(one.kind, 'path'); assert.deepEqual([one.x, one.y], [30, 0]); near(one.t[0], 30);
  assert.equal(resolveAlignment([30, 3], lines, 1), null);
  const rays = polarRays([0, 0], [0]);
  assert.equal(resolveAlignment([-5, 0.1], rays, 1), null, 'polar ışını tabanın arkasında yok');
  // aynı noktadan geçen iki yol kökende "kesişmez": tek yol seçilir
  const same = resolveAlignment([0.2, 0.3], trackLines([{ x: 0, y: 0 }], [0, Math.PI / 2]), 1);
  assert.equal(same.kind, 'path');
  // polar ışını + iz yolu kesişimi
  const mix = resolveAlignment([10.2, 0.3], [...polarRays([0, 0], [0, Math.PI / 2]), ...trackLines([{ x: 10, y: 20 }], [0, Math.PI / 2])], 1);
  assert.equal(mix.kind, 'int'); assert.deepEqual([mix.x, mix.y], [10, 0]);
  assert.deepEqual(mix.paths.map((l) => l.src).sort(), ['polar', 'track']);
});

test('yol boyunca: PolarSnap adımı, doğrudan mesafe imleç yönünde ve edinilen noktadan; ipucu açısı', () => {
  const v = { o: [10, 20], a: Math.PI / 2, src: 'track' };
  assert.deepEqual(alongPath(v, [10, 50], 7), [10, 27]);
  assert.deepEqual(alongPath(v, [10, 0], 7), [10, 13], 'imleç aşağıda: ters yön');
  assert.deepEqual(alongPath({ o: [0, 0], a: 0, src: 'polar', ray: true }, [-3, 0], 4), [4, 0], 'ışın: hep ileri');
  assert.deepEqual(pointOnPath({ o: [0, 0], a: 0 }, 12.4, 5), [10, 0]);
  assert.equal(pathAngleDeg(v, 5), 90); assert.equal(pathAngleDeg(v, -5), 270);
});

test('iz noktası edinimi: yeniden bekleme bırakır, en çok yedi kalıcı nokta, TT korunur', () => {
  let tr = toggleTrack([], { k: 'a', x: 0, y: 0 });
  assert.equal(tr.length, 1);
  tr = toggleTrack(tr, { k: 'a', x: 0, y: 0 });
  assert.equal(tr.length, 0, 'aynı noktada yeniden: bırakılır');
  tr = [{ k: 'tt', x: 9, y: 9, tmp: true }];
  for (let i = 0; i < 9; i++) tr = toggleTrack(tr, { k: `p${i}`, x: i, y: 0 });
  assert.equal(MAX_TRACKS, 7);
  assert.equal(tr.filter((q) => !q.tmp).length, 7);
  assert.ok(tr.some((q) => q.tmp)); assert.equal(tr.some((q) => q.k === 'p0' || q.k === 'p1'), false, 'en eskiler düşer');
});

test('komut seçenekleri: AÇ/KAPAT, aralık, nX, En-boy, Tür, Yakalama; Türkçe karşılıklar', () => {
  assert.equal(parseOnOff('on'), true); assert.equal(parseOnOff('aç'), true); assert.equal(parseOnOff('AÇIK'), true);
  assert.equal(parseOnOff('kapat'), false); assert.equal(parseOnOff('_OFF'), false); assert.equal(parseOnOff('x'), null);
  assert.deepEqual(parseSnapGridOpt('2,5'), { kind: 'spacing', value: 2.5 });
  assert.deepEqual(parseSnapGridOpt('1'), { kind: 'spacing', value: 1 }, 'SNAP 1: aralık, AÇ değil');
  assert.deepEqual(parseSnapGridOpt('0'), { kind: 'bad' }, 'yakalama aralığı sıfır olamaz');
  assert.deepEqual(parseSnapGridOpt('0', 'GRID'), { kind: 'spacing', value: 0 }, 'GRID 0: yakalamayı izler');
  assert.deepEqual(parseSnapGridOpt('2x', 'GRID'), { kind: 'spacing', times: 2 });
  assert.equal(parseSnapGridOpt('ENBOY').kind, 'aspect'); assert.equal(parseSnapGridOpt('a').kind, 'aspect');
  assert.equal(parseSnapGridOpt('tür').kind, 'type'); assert.equal(parseSnapGridOpt('t', 'GRID').kind, 'bad');
  assert.equal(parseSnapGridOpt('s', 'GRID').kind, 'snap'); assert.equal(parseSnapGridOpt('yakalama', 'GRID').kind, 'snap');
  assert.equal(parseSnapGridOpt('d', 'GRID').kind, 'unsupported'); assert.equal(parseSnapGridOpt('style').kind, 'unsupported');
  assert.equal(parseSnapType('p'), 1); assert.equal(parseSnapType('KUTUPSAL'), 1); assert.equal(parseSnapType('ızgara'), 0); assert.equal(parseSnapType('g'), 0); assert.equal(parseSnapType('q'), null);
});

// ---------------------------------------------------------------- düzenleyici bütünleşmesi
test('polar izleme: 45° artımda ışına oturur; PolarSnap POLARDIST adımı; POLARMODE 1 son parçaya göre', () => {
  const { ed } = mkEditor();
  ed.tool = baseTool();
  ed.polar = true; ed.polarInc = 45;
  ed.updateCursor(10, 9);
  near(ed.polarHit.a, 45 * D); nearP(ed.cursor, [9.5, 9.5]);
  ed.snapMode = true; ed.snapType = 1; ed.polarDist = 5;
  ed.updateCursor(12.3, 0.4);
  assert.deepEqual(ed.cursor, [10, 0], 'PolarSnap: 5 birim adım');
  ed.polarDist = 0; ed.snapUnit = [4, 4];
  ed.updateCursor(12.3, 0.4);
  assert.deepEqual(ed.cursor, [12, 0], 'POLARDIST 0 → SNAPUNIT X');
  ed.snapMode = false;
  // göreli: son parça 45°; 90° artım → 45°, 135°, 225°, 315°
  ed.tool = baseTool([[0, 0], [10, 10]]);
  ed.polarInc = 90; ed.polarMode = POLARMODE_BITS.RELATIVE;
  ed.updateCursor(20, 20.5);
  near(ed.polarHit.a, 45 * D); nearP(ed.cursor, [20.25, 20.25]);
  ed.polarMode = 0;
  ed.updateCursor(20, 20.5);
  assert.equal(ed.polarHit, null, 'mutlak: 45° izlenmez');
});

test('ek açılar POLARMODE 4 ile; OTRACK POLARMODE 2 ile polar açılarda izler', () => {
  const { ed } = mkEditor();
  ed.tool = baseTool(); ed.polar = true; ed.polarInc = 90; ed.polarAdd = [30];
  ed.updateCursor(17, 10);
  assert.equal(ed.polarHit, null);
  ed.polarMode = POLARMODE_BITS.ADDANG;
  ed.updateCursor(17, 10);
  near(ed.polarHit.a, 30 * D);
  // OTRACK: iz noktası (40,40), taban yok
  const { ed: e2 } = mkEditor();
  e2.tool = { name: 'test', prompt: '', pts: [], base: () => null, onPoint() {} };
  e2.otrack = true; e2.polarInc = 45; e2.tracks = [{ k: 'p', x: 40, y: 40, kind: 'end' }];
  e2.updateCursor(60, 60.6);
  assert.deepEqual(e2.cursor, [60, 60.6], 'yalnız dik izleme: 45° yolu yok');
  e2.polarMode = POLARMODE_BITS.OTRACK_POLAR;
  e2.updateCursor(60, 60.6);
  nearP(e2.cursor, [60.3, 60.3]); assert.ok(e2.trackHit?.paths?.length);
});

test('OTRACK + polar: iz yolu ile polar ışınının kesişimi; iz yolunda doğrudan mesafe edinilen noktadan', () => {
  const { ed } = mkEditor();
  const got = [];
  ed.tool = baseTool([[0, 0]], got); ed.polar = true; ed.polarInc = 90; ed.otrack = true;
  ed.tracks = [{ k: '10,20', x: 10, y: 20, kind: 'end' }];
  ed.updateCursor(10.3, 0.4);
  assert.deepEqual(ed.cursor, [10, 0]);
  assert.equal(ed.alignHit.kind, 'int'); assert.ok(ed.polarHit); assert.equal(ed.trackHit.bx.x, 10);
  // iz yolu (x = 10) üzerinde 5 yaz → (10, 25): AutoCAD mesafeyi edinilen noktadan ölçer
  ed.updateCursor(10.2, 40);
  assert.equal(ed.alignHit.kind, 'path'); assert.equal(ed.cursor[0], 10);
  ed.input('5');
  assert.deepEqual(got.at(-1).slice(0, 2), [10, 25]);
  // polar ışınında mesafe tabandan
  ed.updateCursor(30, 0.3);
  ed.input('12');
  assert.deepEqual(got.at(-1).slice(0, 2), [12, 0]);
  ed.finishTool();
  assert.equal(ed.alignHit, null); assert.deepEqual(ed.tracks, []);
});

test('Ortho ve Polar birbirini kapatır; Shift geçici Ortho; Ortho doğrusu iz yolunu keser', () => {
  const { ed } = mkEditor();
  ed.tool = baseTool(); ed.polar = true; ed.polarInc = 45;
  ed.shiftHeld = true;
  ed.updateCursor(10, 8);
  assert.deepEqual(ed.cursor, [10, 0], 'Shift: geçici Ortho, Polar devre dışı');
  assert.equal(ed.polarHit, null);
  ed.ortho = true;
  ed.updateCursor(10, 8);
  nearP(ed.cursor, [9, 9], 1e-9); assert.ok(ed.polarHit, 'Ortho açıkken Shift onu tersine çevirir → Polar çalışır');
  ed.shiftHeld = false; ed.polar = false;
  ed.otrack = true; ed.tracks = [{ k: 't', x: 10, y: 20, kind: 'mid' }];
  ed.updateCursor(10.3, 2);
  assert.deepEqual(ed.cursor, [10, 0], 'Ortho yatayı ile x = 10 iz yolunun kesişimi');
  ed.updateCursor(30, 2);
  assert.deepEqual(ed.cursor, [30, 0]);
});

test('F9 ızgara yakalaması SNAPUNIT adımında; F7 (ızgara görüntüsü) yakalamaz; yakalama açıkken yollar imleci ızgaradan koparmaz', () => {
  const { ed, renderer } = mkEditor();
  ed.tool = { name: 'test', prompt: '', pts: [], base: () => null, onPoint() {} };
  renderer.showGrid = true;
  ed.updateCursor(13, 17);
  assert.deepEqual(ed.cursor, [13, 17], 'F7 yalnız görüntü');
  ed.snapMode = true; ed.snapUnit = [10, 10];
  ed.updateCursor(13, 17);
  assert.deepEqual(ed.cursor, [10, 20]);
  ed.snapUnit = [5, 2];
  ed.updateCursor(13, 17);
  assert.deepEqual(ed.cursor, [15, 18]);
  ed.tool = baseTool([[1, 0]]); ed.polar = true; ed.polarInc = 90; ed.snapUnit = [10, 10];
  ed.updateCursor(18, 3);
  assert.deepEqual(ed.cursor, [20, 0], 'ızgara noktası polar ışınında: yol görünür');
  assert.ok(ed.polarHit);
  ed.updateCursor(18, 6);
  assert.deepEqual(ed.cursor, [20, 10], 'ızgara önceliklidir'); assert.equal(ed.polarHit, null);
  ed.tool = null;
  ed.updateCursor(13, 17);
  assert.deepEqual(ed.cursor, [13, 17], 'komut yokken imleç serbest (seçim için)');
});

test('iz noktası edinimi: beklemeyle; POLARMODE 8 → yalnız Shift ile; yeniden edinim bırakır', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [{ type: 'POINT', layer: '0', position: { x: 50, y: 50 } }]);
  const { ed } = mkEditor(doc);
  ed.tool = { name: 'test', prompt: '', pts: [], base: () => null, onPoint() {} };
  ed.otrack = true; ed.snapFilter = (k) => k === 'node';
  ed._hoverSnap = { k: '50,50', t: -1e9 };
  ed.updateCursor(50.2, 50.1);
  assert.equal(ed.tracks.length, 1); assert.equal(ed.tracks[0].kind, 'node');
  ed.updateCursor(50.3, 50.1);
  assert.equal(ed.tracks.length, 1, 'aynı bekleyişte ikinci kez değişmez');
  ed.updateCursor(70, 80); // ayrıl
  ed.updateCursor(50.2, 50.1); ed._hoverSnap.t = -1e9; ed.updateCursor(50.2, 50.1);
  assert.equal(ed.tracks.length, 0, 'yeniden bekleme: bırakılır');
  ed.polarMode = POLARMODE_BITS.SHIFT_ACQUIRE;
  ed.updateCursor(70, 80); ed.updateCursor(50.2, 50.1); ed._hoverSnap.t = -1e9; ed.updateCursor(50.2, 50.1);
  assert.equal(ed.tracks.length, 0, 'Shift olmadan beklemek yetmez');
  ed.shiftHeld = true; ed.updateCursor(50.2, 50.1);
  assert.equal(ed.tracks.length, 1, 'Shift ile hemen edinilir');
});

test('sistem değişkenleri: SNAPMODE/SNAPTYPE/SNAPUNIT/GRIDUNIT/POLARADDANG/POLARMODE/POLARDIST; GRIDMODE yakalamaya dokunmaz', () => {
  const { ed, app, renderer } = mkEditor();
  let changed = 0;
  app.onDraftingChange = () => { changed++; };
  SYSVARS.bindContext({ editor: ed, app, doc: app.doc });
  try {
    assert.equal(SYSVARS.get('SNAPMODE'), 0); assert.equal(SYSVARS.get('SNAPTYPE'), 0);
    assert.deepEqual(SYSVARS.get('SNAPUNIT'), [10, 10, 0]); assert.equal(SYSVARS.get('POLARANG'), 90);
    assert.equal(SYSVARS.get('POLARMODE'), 0); assert.equal(SYSVARS.get('POLARDIST'), 0); assert.equal(SYSVARS.get('POLARADDANG'), '');
    SYSVARS.set('GRIDMODE', 1);
    assert.equal(renderer.showGrid, true); assert.equal(ed.snapMode, false);
    SYSVARS.set('SNAPMODE', 1); assert.equal(ed.snapMode, true);
    SYSVARS.set('SNAPTYPE', 1); assert.equal(ed.snapType, 1);
    SYSVARS.set('SNAPUNIT', '2,5'); assert.deepEqual(ed.snapUnit, [2, 5]);
    assert.throws(() => SYSVARS.set('SNAPUNIT', '0,5'));
    SYSVARS.set('GRIDUNIT', '0,0'); assert.deepEqual(renderer.gridUnit, [0, 0]);
    assert.throws(() => SYSVARS.set('GRIDUNIT', '-1,1'));
    SYSVARS.set('POLARADDANG', '7;33,5'); assert.deepEqual(ed.polarAdd, [7, 33.5]); assert.equal(SYSVARS.get('POLARADDANG'), '7;33.5');
    assert.throws(() => SYSVARS.set('POLARADDANG', 'x'));
    SYSVARS.set('POLARMODE', 6); assert.equal(ed.polarMode, 6);
    assert.throws(() => SYSVARS.set('POLARMODE', 16));
    SYSVARS.set('POLARDIST', 2.5); assert.equal(ed.polarDist, 2.5);
    assert.throws(() => SYSVARS.set('POLARDIST', -1));
    // sysvar adı yazılarak (Ü1.6 genel yol)
    ed.input('POLARMODE'); ed.input('2');
    assert.equal(ed.polarMode, 2);
    assert.ok(changed >= 9, `durum düğmeleri yenilendi (${changed})`);
  } finally {
    SYSVARS.bindContext(null);
  }
});

test('SNAP / GRID / ORTHO komutları: AutoCAD istemleri, Türkçe seçenekler, değişkenlere yazar; inceleme modunda izinli', async () => {
  for (const [a, n] of [['SNAP', 'snapcmd'], ['SN', 'snapcmd'], ['GRID', 'gridcmd'], ['IZGARA', 'gridcmd'], ['ORTHO', 'orthocmd'], ['DIKMOD', 'orthocmd']]) {
    assert.equal(registry.commands[a], n, a);
    assert.equal(classifyCommand(n), 'allow');
  }
  const { ed, app, renderer, msgs } = mkEditor();
  app.onDraftingChange = () => {};
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const run = async (fn, ...inputs) => { const p = fn(ed); for (const s of inputs) { await tick(); assert.equal(ed.tool?.name, 'lispask', `istem bekleniyor: ${s}`); ed.input(s); } await p; assert.equal(ed.tool, null); };
  await run(__draftaids.snapCmd, '5');
  assert.deepEqual(ed.snapUnit, [5, 5]); assert.equal(ed.snapMode, true, 'aralık girilince yakalama açılır');
  await run(__draftaids.snapCmd, 'KAPAT');
  assert.equal(ed.snapMode, false);
  await run(__draftaids.snapCmd, 'E', '2', '3');
  assert.deepEqual(ed.snapUnit, [2, 3]);
  await run(__draftaids.snapCmd, 'TÜR', 'P');
  assert.equal(ed.snapType, 1);
  await run(__draftaids.snapCmd, 'T', 'G');
  assert.equal(ed.snapType, 0);
  await run(__draftaids.snapCmd, 'zz');
  assert.equal(msgs.at(-1)[1], true, 'geçersiz seçenek hatası');
  await run(__draftaids.gridCmd, '20');
  assert.deepEqual(renderer.gridUnit, [20, 20]); assert.equal(renderer.showGrid, true);
  await run(__draftaids.gridCmd, '2X');
  assert.deepEqual(renderer.gridUnit, [4, 6], 'yakalama aralığının iki katı');
  await run(__draftaids.gridCmd, 'S');
  assert.deepEqual(renderer.gridUnit, [0, 0]);
  const snapWas = ed.snapMode;
  await run(__draftaids.gridCmd, 'OFF');
  assert.equal(renderer.showGrid, false); assert.equal(ed.snapMode, snapWas, 'ızgara kapanması yakalamayı etkilemez');
  ed.polar = true;
  await run(__draftaids.orthoCmd, 'AÇ');
  assert.equal(ed.ortho, true); assert.equal(ed.polar, false, 'Ortho açılınca Polar kapanır');
  await run(__draftaids.orthoCmd, 'off');
  assert.equal(ed.ortho, false);
});

// ---------------------------------------------------------------- inceleme düzeltmeleri
test('doğrudan mesafe: nokta kabulünden sonra (fare kıpırdamadan) yeni tabandan ölçülür', () => {
  const { ed } = mkEditor();
  const got = [];
  const pts = [[0, 0]];
  ed.tool = { name: 'test', prompt: 'Nokta:', pts, base: () => pts.at(-1), onPoint(p) { pts.push(p); got.push(p); } };
  ed.polar = true; ed.polarInc = 90;
  ed.updateCursor(50, 0.3); // 0° polar ışınında
  assert.equal(ed.polarHit?.a, 0);
  ed.input('@0,20');
  ed.input('10');
  nearP(got[0], [0, 20]);
  near(Math.hypot(got[1][0] - 0, got[1][1] - 20), 10, 1e-9);
  // eski hizalama (başka tabanda çözülmüş) parsePoint'te yok sayılır
  ed.alignHit = { kind: 'path', paths: [{ o: [0, 0], a: 0, ray: true, src: 'polar' }], t: [50], x: 50, y: 0, base: [0, 0] };
  const q = ed.parsePoint('5');
  near(Math.hypot(q[0] - got[1][0], q[1] - got[1][1]), 5, 1e-9);
});

test('iz noktası edinimi: fare durunca zamanlayıcıyla (ikinci updateCursor olmadan); Esc/bitiş zamanlayıcıyı temizler', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const doc = new CadDocument();
  doc.addEntities('x', [{ type: 'POINT', layer: '0', position: { x: 50, y: 50 } }]);
  const { ed, app } = mkEditor(doc);
  let cursorCalls = 0; app.onCursor = () => cursorCalls++;
  ed.tool = { name: 'test', prompt: '', pts: [], base: () => null, onPoint() {} };
  ed.otrack = true; ed.snapFilter = (k) => k === 'node';
  ed.updateCursor(50.2, 50.1);
  assert.equal((ed.tracks?.length ?? 0), 0, 'hemen edinilmez');
  t.mock.timers.tick(349);
  assert.equal((ed.tracks?.length ?? 0), 0);
  t.mock.timers.tick(2);
  assert.equal((ed.tracks?.length ?? 0), 1, 'kıpırdamadan bekleme yeter');
  assert.ok(cursorCalls >= 1);
  t.mock.timers.tick(1000);
  assert.equal((ed.tracks?.length ?? 0), 1, 'tek kez');
  // ayrılıp geri gel: yeniden bekleme bırakır
  ed.updateCursor(70, 80); ed.updateCursor(50.2, 50.1);
  t.mock.timers.tick(400);
  assert.equal((ed.tracks?.length ?? 0), 0, 'yeniden bekleme bırakır');
  // ayrılınca zamanlayıcı iptal
  ed.updateCursor(70, 80); ed.updateCursor(50.2, 50.1); ed.updateCursor(70, 80);
  t.mock.timers.tick(400);
  assert.equal((ed.tracks?.length ?? 0), 0, 'nokta bırakıldıysa edinilmez');
  ed.updateCursor(50.2, 50.1);
  ed.finishTool();
  assert.equal(ed._hoverTimer, null);
  t.mock.timers.tick(400);
  assert.equal((ed.tracks?.length ?? 0), 0, 'bitişten sonra edinim yok');
});

test('POLARMODE 8: aynı noktada Shift bırakılıp yeniden basılınca iz noktası bırakılır', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [{ type: 'POINT', layer: '0', position: { x: 50, y: 50 } }]);
  const { ed } = mkEditor(doc);
  ed.tool = { name: 'test', prompt: '', pts: [], base: () => null, onPoint() {} };
  ed.otrack = true; ed.snapFilter = (k) => k === 'node'; ed.polarMode = POLARMODE_BITS.SHIFT_ACQUIRE;
  ed.shiftHeld = true; ed.updateCursor(50.2, 50.1);
  assert.equal((ed.tracks?.length ?? 0), 1);
  ed.updateCursor(50.3, 50.1);
  assert.equal((ed.tracks?.length ?? 0), 1, 'basılı tutmak yeniden değiştirmez');
  ed.shiftHeld = false; ed.updateCursor(50.3, 50.1);
  assert.equal((ed.tracks?.length ?? 0), 1);
  ed.shiftHeld = true; ed.updateCursor(50.3, 50.1);
  assert.equal((ed.tracks?.length ?? 0), 0, 'ikinci basış bırakır');
  assert.equal(ed._hoverTimer ?? null, null, 'Shift kipinde zamanlayıcı yok');
});
