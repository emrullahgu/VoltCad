// Ü1.10 (ürünleşme planı §8.1): komut seçenek eşdeğerliği — her çekirdek komut için yazılmış girdi dizisi → beklenen
// geometri/durum. Girdiler AutoCAD harfleriyle (ve yer yer Türkçe karşılıklarıyla) komut satırından verilir; istem metni
// AutoCAD sırasını, seçenek kümesini ve <varsayılan> değeri gösterir. Tablo: docs/features/komut-esligi.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor, COMMANDS } from '../src/editor.js';
import { KW_SETS } from '../src/commands/kw.js';
import { matchKeyword, keywordConflicts, normKw } from '../src/prompt.js';
import { gv, sv, cmdCtx, trimSettings, offsetSettings } from '../src/cmdvars.js';
import { SYSVARS, dxfHeaderPairs } from '../src/sysvars.js';
import { TRIM_KW_SETS } from '../src/ext/trimmodes.js';
import { setPickWindow } from '../src/selection.js';
import '../src/ext/offset2d.js';
import '../src/ext/arrays.js';
import '../src/ext/geomtools.js';
import { splinePts, tess } from '../src/geometry.js';
import { curveOf, nearestParam } from '../src/curves.js';
import { bulgePolyInfo } from '../src/measuregeom.js';
import { startDir, endDir, normPi } from '../src/cmdgeom.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const nr = (a, b, m = '', eps = 1e-6) => assert.ok(near(a, b, eps), `${m} ${a} ≈ ${b}`);
const np = (p, x, y, m = '', eps = 1e-6) => assert.ok(near(p.x ?? p[0], x, eps) && near(p.y ?? p[1], y, eps), `${m} (${p.x ?? p[0]}, ${p.y ?? p[1]}) ≈ (${x}, ${y})`);
const B = { layer: '0', colorIndex: 256 };
const line = (a, b, c, d) => ({ type: 'LINE', ...B, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 } });
const arc = (x, y, r, a, b) => ({ type: 'ARC', ...B, center: { x, y, z: 0 }, radius: r, startAngle: (a * Math.PI) / 180, endAngle: (b * Math.PI) / 180 });
const circle = (x, y, r) => ({ type: 'CIRCLE', ...B, center: { x, y, z: 0 }, radius: r });
const poly = (pts, closed = false) => ({ type: 'LWPOLYLINE', ...B, flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([x, y, bulge = 0]) => ({ x, y, bulge })) });

/** Gerçek Editor + sahte çizici. go('L', '0,0', …): her öğe komut satırına yazılır; [x,y] tıklama, {p,shift,ctrl} değiştiricili tıklama */
function rig(ents = []) {
  Object.assign(offsetSettings, { through: false, erase: false, layer: 'source', gapType: 0 });
  trimSettings.quick = true; trimSettings.edgeExtend = false;
  for (const [n, v] of [['TRIMMODE', 1], ['ARRAYTYPE', 0], ['ARRAYASSOCIATIVITY', 1], ['PEDITACCEPT', 0], ['PROJMODE', 1]]) SYSVARS.set(n, v);
  const doc = new CadDocument();
  const ids = ents.length ? doc.addEntities('x', ents) : [];
  const renderer = {
    canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600,
    viewRect: () => [-1000, -1000, 1000, 1000], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y],
    request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {},
  };
  const msgs = [], prompts = [], texts = [];
  const app = { renderer, doc, message: (m, e) => msgs.push([m, !!e]), prompt: (p) => prompts.push(p), onTool() {}, showText: (a, b) => { texts.push(b); return true; } };
  const ed = new Editor(app);
  const R = {
    ed, doc, app, ids, msgs, prompts, texts,
    go(...seq) { for (const s of seq) { if (typeof s === 'string') ed.input(s); else if (Array.isArray(s)) ed.tool.onPoint(s); else ed.tool.onPoint(s.p, { shiftKey: !!s.shift, ctrlKey: !!s.ctrl }); } return R; },
    sel(...list) { ed.sel.clear(); for (const i of list) ed.sel.add(i); return R; },
    get prompt() { return prompts.at(-1); },
    get msg() { return msgs.at(-1)[0]; },
    all: (type) => doc.order.map((id) => doc.items.get(id).e).filter((e) => !type || e.type === type),
    last: (type) => R.all(type).at(-1),
    e: (id) => doc.items.get(id)?.e,
    idle: () => assert.equal(ed.tool, null, 'komut bitti: ' + ed.tool?.prompt),
    v: (n) => gv(ed, n),
  };
  return R;
}
const xy = (e) => e.vertices.map((v) => [+v.x.toFixed(6), +v.y.toFixed(6)]);
/** Seçenek listesi: "[A/B/C]" içi */
const opts = (p) => p.match(/\[([^\]]+)\]/)?.[1];

// ---------------------------------------------------------------- seçenek kümeleri
test('seçenek kümeleri: AutoCAD harfi her iki arayüz dilinde kendi seçeneğini seçer; Türkçe kısaltmalar belirsiz değil', () => {
  for (const [cmd, sets] of [...Object.entries(KW_SETS), ['TRIM', TRIM_KW_SETS]]) for (const set of sets) {
    assert.deepEqual(keywordConflicts(set), [], `${cmd}: ${set.map((k) => k.key).join('/')}`);
    for (const k of set) {
      const n = normKw(k);
      for (const lang of ['tr', 'en']) assert.equal(matchKeyword(n.enA, set, { lang })?.id, n.id, `${cmd} ${lang}: ${n.enA} → ${k.key}`);
      assert.equal(matchKeyword(n.trA, set, { lang: 'tr' })?.id, n.id, `${cmd}: ${k.tr} (${n.trA})`);
      assert.equal(matchKeyword('_' + n.key, set, { lang: 'tr' })?.id, n.id, `${cmd}: _${n.key}`);
    }
  }
});

test('hatırlanan değerler: saklama kapsamı AutoCAD ile aynı; çizim değişkenleri .vcad ve DXF başlığına gider', () => {
  const scope = (n) => SYSVARS.entry(n).scope;
  for (const n of ['FILLETRAD', 'CHAMFERA', 'CHAMFERB', 'CHAMFERC', 'CHAMFERD', 'PLINEWID', 'PDMODE', 'PDSIZE', 'MIRRTEXT', 'PELLIPSE', 'SPLINESEGS', 'SPLINETYPE']) assert.equal(scope(n), 'drawing', n);
  for (const n of ['OFFSETGAPTYPE', 'TRIMMODE', 'TRIMEXTENDMODE', 'EDGEMODE', 'PROJMODE', 'ARRAYTYPE', 'ARRAYASSOCIATIVITY', 'PEDITACCEPT']) assert.equal(scope(n), 'registry', n);
  for (const n of ['OFFSETDIST', 'CIRCLERAD', 'POLYSIDES', 'CHAMMODE', 'COPYMODE']) assert.equal(scope(n), 'session', n);
  const r = rig();
  assert.deepEqual(['OFFSETDIST', 'FILLETRAD', 'POLYSIDES', 'CHAMMODE', 'PDMODE', 'TRIMEXTENDMODE', 'COPYMODE'].map(r.v), [-1, 0, 4, 0, 0, 1, 0], 'AutoCAD varsayılanları');
  sv(r.ed, 'FILLETRAD', 7.5); sv(r.ed, 'PDMODE', 34);
  assert.deepEqual(dxfHeaderPairs(SYSVARS, cmdCtx(r.ed)).filter(([n]) => ['$FILLETRAD', '$PDMODE'].includes(n)), [['$FILLETRAD', [[40, '7.5']]], ['$PDMODE', [[70, '34']]]]);
  assert.equal(gv({ doc: new CadDocument(), app: {} }, 'FILLETRAD'), 0, 'başka çizimde kendi değeri');
  assert.throws(() => sv(r.ed, 'PDMODE', 7)); assert.throws(() => sv(r.ed, 'FILLETRAD', -1));
  // kullanıcı kapsamı tarayıcı deposunda kalıcıdır
  const store = new Map(), old = [SYSVARS.storage, SYSVARS.saved];
  try {
    SYSVARS.attachStorage({ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) });
    SYSVARS.set('OFFSETGAPTYPE', 1); SYSVARS.set('TRIMEXTENDMODE', 0);
    const o = JSON.parse(store.get('voltcad.sysvars')); assert.equal(o.OFFSETGAPTYPE, 1); assert.equal(o.TRIMEXTENDMODE, 0);
    assert.equal(offsetSettings.gapType, 1); assert.equal(trimSettings.quick, false);
  } finally { [SYSVARS.storage, SYSVARS.saved] = old; }
  rig();
});

// ---------------------------------------------------------------- çizim
test('LINE: Kapat/Geri al; ilk istemde Enter son çizginin ucundan, yaydan sonra yaya teğet sürer', () => {
  const r = rig().go('LINE', '');
  assert.match(r.msg, /Devam edilecek çizgi ya da yay yok/);
  r.go('0,0', '10,0', '10,10', '0,10', 'U', '0,20', 'C').idle();
  assert.equal(r.all('LINE').length, 4);
  np(r.last('LINE').endPoint, 0, 0);
  r.go('L', '5,5', '8,9', '').idle();
  r.go('L', '', '@2,0', '').idle();
  np(r.last('LINE').startPoint, 8, 9, 'son uçtan'); np(r.last('LINE').endPoint, 10, 9);
  r.go('A', '10,0', '0,10', '-10,0').go('L', '');
  assert.match(r.prompt, /Çizginin uzunluğunu belirtin/);
  r.go('5', '').idle();
  np(r.last('LINE').startPoint, -10, 0); np(r.last('LINE').endPoint, -10, -5, 'yay ucunda teğet');
});

test('PLINE: istem sırası, genişlik (PLINEWID), Uzunluk teğet yönde, Geri al, Kapat', () => {
  const r = rig().go('PLINE', '0,0');
  assert.match(r.msgs.at(-1)[0], /Geçerli çizgi genişliği 0/);
  assert.equal(opts(r.prompt), 'Yay/YArım genişlik/uZunluk/Geri al/GEnişlik');
  r.go('W', '2', '', '10,0', '10,5');
  assert.equal(opts(r.prompt), 'Yay/Kapat/YArım genişlik/uZunluk/Geri al/GEnişlik');
  r.go('L', '7', 'U', 'L', '3', '').idle();
  assert.deepEqual(xy(r.last()), [[0, 0], [10, 0], [10, 5], [10, 8]]);
  assert.equal(r.last().constantWidth, 2);
  assert.equal(r.v('PLINEWID'), 2);
  // yarım genişlik: değişen genişlik köşelerde saklanır; sonraki parça bitiş genişliğiyle sürer
  r.go('PL', '0,0', 'H', '0', '3', '10,0', '20,0', 'G', '20,0', '');
  const v = r.last().vertices;
  assert.deepEqual([v[0].startWidth, v[0].endWidth, v[1].startWidth, v[1].endWidth], [0, 6, 6, 6]);
  assert.equal(r.last().constantWidth, 0);
  const prims = []; tess(r.last(), { m: [1, 0, 0, 1, 0, 0], blocks: new Map(), depth: 0 }, prims);
  assert.equal(prims.filter((p) => p.t === 'fill').length, 2, 'değişken genişlik dolgu olarak çizilir');
});

test('PLINE Yay: teğet, Açı, Merkez, Yön, Yarıçap, İkinci nokta, Kapat, Çizgi, Ctrl ile yön', () => {
  const r = rig().go('PL', '0,0', '10,0', 'A');
  assert.equal(opts(r.prompt), 'Açı/Merkez/Kapat/YÖn/YArım genişlik/Çizgi/yaRıçap/İkinci nokta/Geri al/GEnişlik');
  r.go('10,10', 'L', '0,10', 'C').idle();
  let v = r.last().vertices;
  nr(v[1].bulge, 1, 'teğet yarım daire'); assert.equal(v.length, 4); assert.equal(r.last().flag & 1, 1);
  const seg = (...s) => { const q = rig().go('PL', '10,0', 'A', ...s, ''); q.idle(); return q.last().vertices; };
  v = seg('A', '90', '0,10'); nr(v[0].bulge, Math.tan(Math.PI / 8), 'Açı');
  v = seg('A', '90', 'CE', '0,0'); np(v[1], 0, 10, 'Açı+Merkez');
  v = seg('A', '90', 'R', '10', '135'); np(v[1], 0, 10, 'Açı+Yarıçap+kiriş yönü');
  v = seg('CE', '0,0', '0,5'); np(v[1], 0, 10, 'Merkez: bitiş yalnız yön'); nr(v[0].bulge, Math.tan(Math.PI / 8));
  v = seg('CE', '0,0', 'A', '-90'); np(v[1], 0, -10); assert.ok(v[0].bulge < 0);
  v = seg('M', '0,0', 'L', '10'); np(v[1], 5, Math.sqrt(75), 'kiriş 10 → 60°');
  v = seg('D', '90', '-10,0'); nr(v[0].bulge, 1, 'Yön 90°');
  v = seg('R', '10', '0,10'); nr(v[0].bulge, Math.tan(Math.PI / 8), 'Yarıçap: küçük yay');
  v = seg('S', '0,10', '-10,0'); nr(v[0].bulge, 1, 'İkinci nokta');
  v = seg({ p: [0, 10], ctrl: true }); const w = seg([0, 10]); nr(v[0].bulge, -1 / w[0].bulge, 'Ctrl: öteki yay');
  const q = rig().go('PL', '10,0', 'A', '0,10', '-10,0', 'CL'); q.idle(); assert.equal(q.last().vertices.length, 3); assert.equal(q.last().flag & 1, 1, 'CLose: yayla kapatır');
});

test('CIRCLE: 3N, 2N, Ttr, yarıçap/çap ve <CIRCLERAD>', () => {
  const r = rig([line(0, 0, 100, 0), line(0, 0, 0, 100), circle(200, 0, 10)]).go('C');
  assert.equal(opts(r.prompt), '3N/2N/Ttr (teğet teğet yarıçap)');
  r.go('T', [30, 0], [0, 30], '8').idle();
  np(r.last('CIRCLE').center, 8, 8); assert.equal(r.v('CIRCLERAD'), 8);
  r.go('C', '50,50');
  assert.match(r.prompt, /<8>:$/);
  r.go('D', '6').idle(); assert.equal(r.last('CIRCLE').radius, 3);
  r.go('C', 'ttr', [100, 0], [200, 10], '').idle(); // varsayılan <3>
  const c = r.last('CIRCLE'); nr(Math.abs(c.center.y), 3, 'çizgiye teğet'); nr(Math.hypot(c.center.x - 200, c.center.y), 13, 'daireye dıştan teğet');
  r.go('C', '2P', '0,0', '4,0').idle(); np(r.last('CIRCLE').center, 2, 0);
});

test('ARC: üç nokta, SCA, SCL, SEA, SED, SER, CSE, son yaydan devam', () => {
  const r = rig().go('ARC', '10,0');
  assert.equal(opts(r.prompt), 'Merkez/Bitiş');
  const A = (...s) => { r.go('A', ...s).idle(); const e = r.last('ARC'); return [+e.center.x.toFixed(6) + 0, +e.center.y.toFixed(6) + 0, +e.radius.toFixed(6), Math.round(((e.endAngle - e.startAngle + Math.PI * 4) % (Math.PI * 2)) * 180 / Math.PI)]; };
  r.ed.cancel();
  assert.deepEqual(A('10,0', '0,10', '-10,0'), [0, 0, 10, 180]);
  assert.deepEqual(A('10,0', 'C', '0,0', 'A', '45'), [0, 0, 10, 45]);
  assert.deepEqual(A('10,0', 'C', '0,0', 'L', '10'), [0, 0, 10, 60]);
  assert.deepEqual(A('10,0', 'C', '0,0', 'L', '-10'), [0, 0, 10, 300], 'eksi kiriş: büyük yay');
  assert.deepEqual(A('10,0', 'E', '0,10', 'A', '90'), [0, 0, 10, 90]);
  assert.deepEqual(A('10,0', 'E', '0,10', 'D', '90'), [0, 0, 10, 90]);
  assert.deepEqual(A('10,0', 'B', '0,10', 'R', '10'), [0, 0, 10, 90]);
  assert.deepEqual(A('10,0', 'E', '0,10', 'R', '-10'), [10, 10, 10, 270], 'eksi yarıçap: büyük yay');
  assert.deepEqual(A('10,0', 'E', '0,5', '0,0'), [0, 0, 10, 90], 'başlangıç, bitiş, merkez');
  assert.deepEqual(A('C', '0,0', '10,0', '0,3'), [0, 0, 10, 90]);
  assert.deepEqual(A('C', '0,0', '10,0', { p: [0, 3], ctrl: true }), [0, 0, 10, 270], 'Ctrl: saat yönünde');
  r.go('L', '0,0', '10,0', '');
  assert.deepEqual(A('', '10,10'), [10, 5, 5, 180], 'Enter: son çizgiye teğet');
});

test('ELLIPSE: eksen uçları, Merkez, Döndürme, elips yayı (açı, parametre, kapsanan açı), PELLIPSE', () => {
  const r = rig().go('EL');
  assert.equal(opts(r.prompt), 'Yay/Merkez');
  r.go('0,0', '20,0');
  assert.match(r.prompt, /Diğer eksene uzaklığı belirtin veya \[Döndürme\]/);
  r.go('5').idle();
  let e = r.last(); np(e.center, 10, 0); nr(Math.hypot(e.majorAxisEndPoint.x, e.majorAxisEndPoint.y), 10); nr(e.axisRatio, 0.5);
  r.go('ELLIPSE', 'C', '0,0', '10,0', 'R', '60').idle(); nr(r.last().axisRatio, 0.5, 'cos 60°');
  r.go('EL', 'M', '0,0', '10,0', '[0]').ed.cancel();
  r.go('EL', 'C', '0,0', '10,0', '20').idle(); e = r.last(); np(e.majorAxisEndPoint, 0, 20, 'ikinci eksen uzunsa büyük eksen odur'); nr(e.axisRatio, 0.5);
  const ends = (x) => { const C = curveOf(x); return [...C.ev(C.t0), ...C.ev(C.t1)].map((q) => +q.toFixed(4) + 0); };
  r.go('EL', 'A', 'C', '0,0', '10,0', '5', '0', '90').idle(); assert.deepEqual(ends(r.last()), [10, 0, 0, 5]);
  r.go('EL', 'A', 'C', '0,0', '10,0', '5', '90', 'I', '90').idle(); assert.deepEqual(ends(r.last()), [0, 5, -10, 0], 'kapsanan açı');
  r.go('EL', 'A', 'C', '0,0', '10,0', '5', 'P', '45', 'A', '180').idle(); assert.deepEqual(ends(r.last()), [7.0711, 3.5355, -10, 0], 'parametre 45°');
  r.go('EL', 'A', 'C', '0,0', '10,0', '5', '45', '180').idle(); { const [x, y] = ends(r.last()); nr(x, y, 'açı 45° doğrultusunda', 1e-3); }
  r.go('PELLIPSE', '1', 'EL', 'C', '0,0', '10,0', '5').idle();
  e = r.last(); assert.equal(e.type, 'LWPOLYLINE'); assert.equal(e.flag, 1); nr(bulgePolyInfo(e.vertices, true).area, Math.PI * 50, 'alan', 0.05);
});

test('RECTANG: Pah/Kot/Yuvarla/Kalınlık/Genişlik, Alan, Boyutlar, Döndürme hatırlanır', () => {
  const r = rig().go('REC');
  assert.equal(opts(r.prompt), 'Pah/Kot/Yuvarla/kaLınlık/Genişlik');
  r.go('E', '3', 'T', '2', '0,0');
  assert.match(r.prompt, /Kot=3, Kalınlık=2/); assert.equal(opts(r.prompt), 'Alan/Boyutlar/döndüRme');
  r.go('A', '50', 'L', '10').idle();
  let e = r.last(); assert.deepEqual(xy(e), [[0, 0], [10, 0], [10, 5], [0, 5]]); assert.equal(e.elevation, 3); assert.equal(e.thickness, 2);
  r.go('REC', 'E', '0', 'T', '0', 'F', '1', '0,0', 'A', '100', '', '20').idle();
  nr(bulgePolyInfo(r.last().vertices, true).area, 100, 'yuvarlatılmış köşeler alana katılır');
  r.go('REC', 'F', '0', '0,0', 'R', '30');
  assert.match(r.prompt, /Döndürme=30°/);
  r.go('D', '10', '4', '5,8').idle(); e = r.last();
  np(e.vertices[1], 10 * Math.cos(Math.PI / 6), 5, 'uzunluk 30°'); np(e.vertices[3], -2, 4 * Math.cos(Math.PI / 6));
  r.go('REC', '0,0'); assert.match(r.prompt, /Döndürme=30°/, 'oturum boyunca hatırlanır');
  r.go('R', 'P', '0,0', '10,0', '6,2').idle(); assert.deepEqual(xy(r.last()), [[0, 0], [6, 0], [6, 2], [0, 2]]);
});

test('POLYGON: <POLYSIDES>, merkez [Kenar], [İçten/Dıştan], yazılan yarıçapta alt kenar yatay', () => {
  const r = rig().go('POL');
  assert.match(r.prompt, /Kenar sayısını girin <4>:$/);
  r.go('', '0,0');
  assert.match(r.prompt, /<İçten/);
  r.go('', '10').idle();
  let e = r.last(); np(e.vertices[0], 10 * Math.SQRT1_2, -10 * Math.SQRT1_2, 'alt kenar yatay'); nr(e.vertices[0].y, e.vertices[3].y);
  r.go('POL', '6', '0,0', 'C', [10, 0]).idle();
  e = r.last(); nr((e.vertices[0].x + e.vertices[5].x) / 2, 10, 'dıştan: kenar ortası noktada'); assert.equal(r.v('POLYSIDES'), 6);
  r.go('POL', '', 'E', '0,0', '5,0').idle(); e = r.last();
  assert.equal(e.vertices.length, 6); np(e.vertices[2], 7.5, 5 * Math.sin(Math.PI / 3), 'kenar: saat yönünün tersine');
  r.go('POL', '2'); assert.match(r.msg, /3 ile 1024/);
});

test('SPLINE: Uydurma (Düğümler, Teğet, toLerans, Geri al, Kapat), CV (Derece), Nesne', () => {
  const r = rig().go('SPL');
  assert.match(r.msgs.at(-1)[0], /Yöntem=Uydurma/); assert.equal(opts(r.prompt), 'Yöntem/Düğümler/Nesne');
  r.go('0,0'); assert.equal(opts(r.prompt), 'başlangıç Teğeti/toLerans');
  r.go('T', '90', '10,5', '20,0', '99,99', 'U');
  assert.equal(opts(r.prompt), 'bitiş Teğeti/toLerans/Geri al/Kapat');
  r.go('T', '0').idle();
  let e = r.last(), C = curveOf(e);
  for (const p of [[0, 0], [10, 5], [20, 0]]) assert.ok(nearestParam(C, ...p).d < 1e-6, 'uydurma noktasından geçer');
  const f = splinePts(e); nr(Math.atan2(f[3] - f[1], f[2] - f[0]), Math.PI / 2, 'başlangıç teğeti 90°', 0.2);
  assert.equal(e.fitPoints.length, 3); assert.equal(e.controlPoints.length, 5);
  r.go('SPL', 'K', 'S', '0,0', '10,5', '20,0', 'C').idle(); e = r.last(); assert.equal(e.flag & 1, 1); assert.equal(r.v('SPLKNOTS'), 1);
  C = curveOf(e); np(C.ev(C.t0), ...C.ev(C.t1), 'kapalı');
  r.go('SPL', '0,0', 'L', '1', '5,0.5', '10,0', '15,0.4', '20,0', '').idle(); C = curveOf(r.last());
  assert.ok(r.last().controlPoints.length < 7, 'toleransla sadeleşir'); for (const p of [[5, 0.5], [15, 0.4]]) assert.ok(nearestParam(C, ...p).d <= 1 + 1e-9);
  r.go('SPL', 'M', 'CV', 'D', '2', '0,0', '10,10', '20,0', '').idle(); e = r.last();
  assert.equal(e.degree, 2); np(curveOf(e).ev(0.5), 10, 5, 'ikinci derece Bezier ortası');
  r.go('SPL', 'M', 'F').ed.cancel();
  const q = rig([poly([[0, 0], [10, 10], [20, 0]])]).go('PE', [5, 5], 'S', '', 'SPL', 'O', [10, 6.6667]);
  if (q.ed.tool) q.go([20, 0]);
  q.idle(); assert.equal(q.last().type, 'SPLINE', 'Nesne: spline uydurulmuş polyline → SPLINE');
});

test('XLINE: nokta, Yatay, Düşey, Açı (Referans), Bölen, Ötele; RAY', () => {
  const r = rig([line(0, 0, 10, 10)]).go('XL');
  assert.equal(opts(r.prompt), 'Yatay/Düşey/Açı/Bölen (açıortay)/Ötele');
  const D = () => { const d = r.last('XLINE').unitDirection; return Math.round(Math.atan2(d.y, d.x) * 180 / Math.PI); };
  r.go('0,0', '10,0', '0,10', '').idle(); assert.equal(r.all('XLINE').length, 2); assert.equal(D(), 90);
  r.go('XL', 'H', '3,7', '').idle(); assert.equal(D(), 0); np(r.last('XLINE').firstPoint, 3, 7);
  r.go('XL', 'V', '3,7', '').idle(); assert.equal(D(), 90);
  r.go('XL', 'A', '30', '0,0', '').idle(); assert.equal(D(), 30);
  r.go('XL', 'A', 'R', [5, 5], '15', '0,0', '').idle(); assert.equal(D(), 60, 'çizgiye göre 15°');
  r.go('XL', 'B', '0,0', '10,0', '0,10', '').idle(); assert.equal(D(), 45);
  r.go('XL', 'O', String(Math.SQRT2), [5, 5], [0, 5], '').idle(); { const p = r.last('XLINE').firstPoint; nr(p.y - p.x, 2, 'öteleme √2'); }
  r.go('RAY', '1,1', '1,5', '5,1', '').idle(); assert.equal(r.all('RAY').length, 2); np(r.last('RAY').firstPoint, 1, 1); np(r.last('RAY').unitDirection, 1, 0);
});

test('POINT ve PDMODE/PDSIZE; DIVIDE / MEASURE [Blok] ve hizalama', () => {
  const r = rig([line(0, 0, 100, 0)]).go('PDMODE', '3', 'PO');
  assert.match(r.msgs.at(-1)[0], /PDMODE=3/);
  r.go('5,6').idle(); np(r.last('POINT').position, 5, 6); assert.equal(COMMANDS.POINT, 'point');
  r.go('DIV', [50, 0]); assert.match(r.prompt, /Parça sayısını girin veya \[Blok\]:$/);
  r.go('4').idle(); assert.deepEqual(r.all('POINT').slice(1).map((e) => e.position.x), [25, 50, 75]);
  r.go('ME', [90, 0], '30').idle(); assert.deepEqual(r.all('POINT').slice(4).map((e) => +e.position.x.toFixed(6)), [70, 40, 10], 'seçime yakın uçtan');
  r.doc.blocks.set('Lamba', { name: 'Lamba', basePoint: { x: 0, y: 0 }, entities: [circle(0, 0, 1)] });
  r.go('DIV', [50, 0], 'B', 'lamba'); assert.match(r.prompt, /Blok nesneyle hizalansın mı\? \[Evet\/Hayır\] <Evet>:$/);
  r.go('', '2').idle(); assert.equal(r.last('INSERT').name, 'Lamba'); np(r.last('INSERT').insertionPoint, 50, 0);
});

// ---------------------------------------------------------------- düzenleme
test('OFFSET: <Noktadan geçen> varsayılanı, OFFSETDIST hatırlanır, Çoklu, Geri al, OFFSETGAPTYPE', () => {
  const r = rig([line(0, 0, 10, 0)]).go('O');
  assert.match(r.prompt, /\[Noktadan geçen\/Sil\/Katman\] <Noktadan geçen>:$/);
  r.go('2', [5, 0]); assert.match(r.prompt, /\[Bitir\/Çoklu\/Geri al\] <Bitir>:$/);
  r.go('M', [5, 9], [5, 9], 'U', '', '').idle();
  assert.deepEqual(r.all('LINE').map((e) => e.startPoint.y), [0, 2]); assert.equal(r.v('OFFSETDIST'), 2);
  r.go('O'); assert.match(r.prompt, /<2>:$/);
  r.go('T', [5, 0], [5, -3], '').idle(); assert.equal(r.last().startPoint.y, -3); assert.equal(r.v('OFFSETDIST'), -1);
  const g = rig([poly([[0, 0], [10, 0], [10, 10]])]).go('OFFSETGAPTYPE', '1', 'O', '1', [5, 0], [5, -5], ''); g.idle();
  assert.equal(SYSVARS.get('OFFSETGAPTYPE'), 1); assert.ok(g.last().vertices.some((v) => v.bulge), 'köşe boşluğu yayla kapanır'); SYSVARS.set('OFFSETGAPTYPE', 0);
});

test('TRIM: hızlı kip seçenekleri, Kesişen, siL, iki noktalı çit; mOde Standart: önce kenarlar', () => {
  const mk = () => rig([line(0, 0, 100, 0), line(30, -10, 30, 10), line(70, -10, 70, 10)]);
  const spans = (r) => r.all('LINE').filter((e) => e.startPoint.y === 0 && e.endPoint.y === 0).map((e) => [e.startPoint.x, e.endPoint.x].sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]);
  let r = mk().go('TR'); assert.equal(opts(r.prompt), 'Kenarlar/keSişen/Mod/İzdüşüm/siL');
  r.go([50, 0]); assert.deepEqual(spans(r), [[0, 30], [70, 100]]); assert.equal(opts(r.prompt), 'Kenarlar/keSişen/Mod/İzdüşüm/siL/Geri al', 'Geri al ilk işlemden sonra');
  r.go('U'); assert.deepEqual(spans(r), [[0, 100]]);
  r.go('C', '60,5', '40,-5'); assert.deepEqual(spans(r), [[0, 30], [70, 100]], 'Kesişen');
  r.go('U', '50,-5', '50,5'); assert.deepEqual(spans(r), [[0, 30], [70, 100]], 'boş alana iki tık: çit');
  r.go('R', [30, 5], '', '').idle(); assert.equal(r.doc.items.has(r.ids[1]), false, 'eRase');
  r = mk().go('TR', 'O', 'S'); assert.equal(SYSVARS.get('TRIMEXTENDMODE'), 0);
  assert.match(r.prompt, /Kesici kenarlarını seçin.*\[Mod\] <tümünü seç>:$/);
  r.go([30, 5], ''); assert.equal(opts(r.prompt), 'Çit/keSişen/İzdüşüm/kenar uZantısı/siL');
  r.go([50, 0]); assert.deepEqual(spans(r), [[0, 30]], 'yalnız x=30 kenardır');
  r.go('P', ''); r.go('').idle();
  r.go('TR'); assert.match(r.prompt, /Kesici kenarlarını seçin/, 'kip hatırlanır');
  trimSettings.quick = true;
});

test('EXTEND: sınır, Shift ile kırpma, Kenar uzantısı [Uzat/uzatMa] (EDGEMODE)', () => {
  const r = rig([line(0, 0, 10, 0), line(50, 5, 50, 20)]).go('EX');
  assert.equal(opts(r.prompt), 'Kenarlar/keSişen/Mod/İzdüşüm');
  r.go([9, 0]); np(r.e(r.ids[0]).endPoint, 10, 0);
  r.go('E'); assert.match(r.prompt, /\[Uzat\/uzatMa\] <uzatMa>:$/);
  r.go('E', [9, 0]); np(r.e(r.ids[0]).endPoint, 50, 0); assert.equal(SYSVARS.get('EDGEMODE'), 1);
  r.go('U', ''); np(r.e(r.ids[0]).endPoint, 10, 0);
});

test('FILLET: Yarıçap (FILLETRAD), Kırp/kırpMa (TRIMMODE), Çoklu, Geri al, Polyline, Shift, paralel çizgiler', () => {
  const L = () => [line(0, 0, 10, 0), line(10, 0, 10, 10)];
  let r = rig(L()).go('F');
  assert.match(r.msgs.at(-1)[0], /Mod = KIRP, Yarıçap = 0/); assert.equal(opts(r.prompt), 'Geri al/Polyline/Yarıçap/Kırp/Çoklu');
  r.go('R', '2', [5, 0]); assert.match(r.prompt, /İkinci nesneyi seçin.*Shift.*\[Yarıçap\]:$/);
  r.go([10, 5]).idle(); np(r.last('ARC').center, 8, 2); assert.equal(r.v('FILLETRAD'), 2); assert.ok(r.all('LINE').some((e) => near(Math.max(e.startPoint.x, e.endPoint.x), 8)));
  r = rig(L()); sv(r.ed, 'FILLETRAD', 2);
  r.go('F', 'T', 'N', [5, 0], [10, 5]).idle(); assert.equal(r.v('TRIMMODE'), 0); np(r.e(r.ids[0]).endPoint, 10, 0, 'kırpılmaz'); assert.equal(r.all('ARC').length, 1);
  SYSVARS.set('TRIMMODE', 1);
  r = rig([line(0, 0, 8, 0), line(10, 3, 10, 10)]); sv(r.ed, 'FILLETRAD', 2);
  r.go('F', [5, 0], { p: [10, 5], shift: true }).idle(); assert.equal(r.all('ARC').length, 0); np(r.e(r.ids[0]).endPoint, 10, 0, 'Shift: keskin köşe'); np(r.e(r.ids[1]).startPoint, 10, 0, 'Shift: keskin köşe'); np(r.e(r.ids[0]).startPoint, 0, 0, 'çizginin yönü korunur');
  r = rig([poly([[0, 0], [10, 0], [10, 10], [0, 10]], true)]);
  r.go('F', 'R', '1', 'P', [5, 0]).idle(); assert.equal(r.last().vertices.length, 8);
  r = rig([poly([[0, 0], [10, 0], [10, 10], [0, 10]], true)]); sv(r.ed, 'FILLETRAD', 1);
  r.go('F', 'M', [5, 0], [10, 5]); assert.equal(r.last().vertices.length, 5, 'polylinein komşu iki parçası');
  r.go('U'); assert.equal(r.last().vertices.length, 4); r.go('').idle();
});

test('FILLET: paralel çizgilerde yarım daire (yarıçaptan bağımsız)', () => {
  const r = rig([line(0, 0, 10, 0), line(0, 4, 15, 4)]).go('F', [9, 0], [9, 4]); r.idle();
  const a = r.last('ARC'); np(a.center, 10, 2); nr(a.radius, 2); assert.ok(near(Math.cos((a.startAngle + a.endAngle + (a.endAngle < a.startAngle ? Math.PI * 2 : 0)) / 2), 1), 'dışa bakar');
  nr(Math.max(r.e(r.ids[1]).startPoint.x, r.e(r.ids[1]).endPoint.x), 10, 'ikinci çizgi hizalandı');
});

test('CHAMFER: Mesafe (CHAMFERA/B; ikinci varsayılan = ilk), Açı (C/D, CHAMMODE), Yöntem, Polyline, Shift, eski U5/3', () => {
  const L = () => [line(0, 0, 10, 0), line(10, 0, 10, 10)];
  let r = rig(L()).go('CHA');
  assert.equal(opts(r.prompt), 'Geri al/Polyline/meSafe/Açı/Kırp/Yöntem/Çoklu');
  r.go('D', '3'); assert.match(r.prompt, /İkinci pah mesafesini belirtin <3>:$/);
  r.go('1', [5, 0], [10, 5]).idle();
  let b = r.last(); np(b.startPoint, 7, 0); np(b.endPoint, 10, 1); assert.deepEqual([r.v('CHAMFERA'), r.v('CHAMFERB')], [3, 1]);
  r = rig(L()).go('CHA', 'A', '2', '45'); assert.match(r.prompt, /Uzunluk = 2, Açı = 45°/);
  r.go([5, 0], [10, 5]).idle(); b = r.last(); np(b.startPoint, 8, 0); np(b.endPoint, 10, 2); assert.deepEqual([r.v('CHAMFERC'), r.v('CHAMFERD'), r.v('CHAMMODE')], [2, 45, 1]);
  r.go('CHA', 'E'); assert.match(r.prompt, /\[meSafe\/Açı\] <Açı>:$/); r.go('D').ed.cancel(); assert.equal(r.v('CHAMMODE'), 0);
  r = rig([poly([[0, 0], [10, 0], [10, 10], [0, 10]], true)]).go('CHA', 'U2/1', 'P', [5, 0]); r.idle(); assert.equal(r.last().vertices.length, 8);
  r = rig([poly([[0, 0], [10, 0], [10, 10], [0, 10]], true)]).go('CHA', 'A', '1', '60', 'P', [5, 0]); r.idle(); nr(r.last().vertices[1].x, Math.tan(Math.PI / 3), 'açı yöntemi her köşede');
  r = rig([line(0, 0, 8, 0), line(10, 3, 10, 10)]).go('CHA', 'D', '1', '1', [5, 0], { p: [10, 5], shift: true }); r.idle(); assert.equal(r.all('LINE').length, 2);
});

test('MOVE / COPY: yer değiştirme, COPYMODE, Dizi ve Sığdır, Geri al', () => {
  const r = rig([line(0, 0, 1, 0)]), id = r.ids[0], x = () => r.all('LINE').map((e) => +e.startPoint.x.toFixed(6));
  r.sel(id).go('M', '0,0', '5,0').idle(); assert.deepEqual(x(), [5]);
  r.sel(id).go('CO', '0,0'); assert.match(r.prompt, /\[Dizi\] <ilk noktayı yer değiştirme olarak kullan>:$/);
  r.go('A', '4', '10,0'); assert.deepEqual(x(), [5, 15, 25, 35]); assert.equal(opts(r.prompt), 'Dizi/Bitir/Geri al');
  r.go('U'); assert.deepEqual(x(), [5], 'dizi tek adımda geri alınır');
  r.go('A', '3', 'F', '10,0', '').idle(); assert.deepEqual(x(), [5, 10, 15], 'Sığdır: son kopya noktada');
  r.sel(id).go('CO', 'D', '0,7').idle(); assert.equal(r.all('LINE').length, 4, 'Yer değiştirme: tek kopya, biter');
  r.sel(id).go('CO', 'O', 'S', '0,0', '1,1').idle(); assert.equal(r.v('COPYMODE'), 1);
});

test('ROTATE / SCALE / MIRROR: Kopya, Referans, <son değer>, kaynak silme', () => {
  const r = rig([line(1, 0, 2, 0)]), id = r.ids[0];
  r.sel(id).go('RO', '0,0'); assert.match(r.prompt, /\[Kopya\/Referans\] <0>:$/);
  r.go('C', '90').idle(); assert.equal(r.all().length, 2); np(r.last().startPoint, 0, 1);
  r.sel(id).go('RO', '0,0', 'R', [0, 0], [1, 1], '90').idle(); np(r.e(id).startPoint, Math.SQRT1_2, Math.SQRT1_2, 'referans iki nokta');
  r.sel(id).go('SC', '0,0', 'R', '1', '3').idle(); nr(Math.hypot(r.e(id).startPoint.x, r.e(id).startPoint.y), 3);
  r.sel(id).go('MI', '0,0', '10,0'); assert.match(r.prompt, /\[Evet\/Hayır\] <Hayır>:$/);
  r.go('Y').idle(); assert.equal(r.all().length, 2); assert.ok(r.e(id).startPoint.y < 0, 'kaynak silindi');
  sv(r.ed, 'MIRRTEXT', 1); r.sel(r.doc.order[0]).go('MI'); assert.doesNotMatch(r.msg, /MIRRTEXT/, 'MIRRTEXT 1 desteklenir'); r.ed.cancel();
});

test('STRETCH: kesişen pencere → Enter → baz/ikinci nokta; tek tek seçilen bütün taşınır; Yer değiştirme; ön seçim', () => {
  const E = () => [poly([[0, 0], [10, 0], [10, 5], [0, 5]], true), line(20, 0, 30, 0)];
  let r = rig(E()).go('S', 'C', '12,6', '8,-1', '25,0', '');
  assert.match(r.prompt, /Baz noktasını belirtin veya \[Yer değiştirme\] <Yer değiştirme>:$/);
  r.go('0,0', '3,0').idle();
  assert.deepEqual(xy(r.e(r.ids[0])), [[0, 0], [13, 0], [13, 5], [0, 5]]); np(r.e(r.ids[1]).startPoint, 23, 0); np(r.e(r.ids[1]).endPoint, 33, 0);
  r.ed.doc.undo(); assert.deepEqual(xy(r.e(r.ids[0]))[1], [10, 0], 'tek geri alma adımı');
  r = rig(E()); r.sel(r.ids[0]); setPickWindow(r.ed, new Map([[r.ids[0], [8, -1, 12, 6]]]));
  r.go('S', '', '0,2').idle(); assert.deepEqual(xy(r.e(r.ids[0])), [[0, 0], [10, 2], [10, 7], [0, 5]], 'ön seçimdeki kesişen pencere');
});

test('ARRAY dikdörtgen: ARRAYTYPE, Sayı, Aralık, sütun/satır Toplam, Birim hücre, İlişkili', () => {
  const r = rig([line(0, 0, 2, 0), line(0, 0, 0, 2)]);
  r.sel(...r.ids).go('AR'); assert.match(r.prompt, /\[Dikdörtgen\/Yol\/Polar\] <Dikdörtgen>:$/);
  r.go(''); assert.match(r.msgs.at(-1)[0], /Tür = Dikdörtgen {2}İlişkili = Evet/); assert.equal(opts(r.prompt), 'ilişKili/Baz noktası/saYı/Aralık/SÜtunlar/SAtırlar/Çıkış');
  r.go('AS', 'N', 'COU', '3', '2', 'S', '10', '20', '').idle();
  assert.equal(r.all().length, 12); assert.equal(SYSVARS.get('ARRAYASSOCIATIVITY'), 0);
  assert.ok(r.all().some((e) => near(e.startPoint.x, 20) && near(e.startPoint.y, 20)));
  const q = rig([line(0, 0, 2, 0)]); q.sel(q.ids[0]).go('ARRAYRECT', 'COL', '5', 'T', '40', 'R', '1', '', 'X').idle();
  const m = q.last('INSERT'); assert.deepEqual([m.columnCount, m.rowCount, m.columnSpacing], [5, 1, 10]); q.idle();
  q.sel(q.doc.order[0]).go('ARRAYRECT'); assert.match(q.prompt, /<Çıkış>:$/); q.go('COU', ''); assert.match(q.prompt, /Satır sayısını girin <1>:$/, 'son satır sayısı hatırlanır'); q.ed.cancel();
  const u = rig([line(0, 0, 2, 0)]); u.sel(u.ids[0]).go('ARRAYRECT', 'AS', 'N', 'COU', '2', '2', 'S', 'U', '0,0', '7,9', '').idle(); assert.ok(u.all().some((e) => near(e.startPoint.x, 7) && near(e.startPoint.y, 9)));
});

test('ARRAY yol: Yöntem Böl/Ölç, Öğeler (Doldur), Hizala, Satırlar; seçime yakın uçtan', () => {
  const mk = () => { const r = rig([line(0, 0, 0, 1), line(0, 0, 100, 0)]); r.sel(r.ids[0]); return r; };
  let r = mk().go('ARRAYPATH', [10, 0]); assert.equal(opts(r.prompt), 'ilişKili/Yöntem/Baz noktası/Teğet yönü/Öğeler/SAtırlar/Hizala/Çıkış');
  const xs = () => r.all('LINE').filter((e) => near(e.startPoint.x, e.endPoint.x)).map((e) => +e.startPoint.x.toFixed(6)).sort((a, b) => a - b);
  r.go('I', '5', '').idle(); assert.deepEqual(xs(), [0, 25, 50, 75, 100]);
  r = mk().go('ARRAYPATH', [10, 0], 'M', 'M', 'I', '30'); assert.match(r.prompt, /Öğe sayısını belirtin veya \[Doldur\] <4>:$/);
  r.go('F', 'R', '2', '5', '').idle(); assert.equal(r.all('LINE').length - 1, 8); assert.ok(r.all('LINE').some((e) => near(e.startPoint.x, 90) && near(e.startPoint.y, 5)), 'ikinci satır yola dik');
  r = rig([line(100, 0, 100, 1), line(0, 0, 100, 0)]); r.sel(r.ids[0]).go('ARRAYPATH', [90, 0], 'M', 'D', 'I', '3', 'A', 'N', '').idle();
  assert.deepEqual(xs(), [0, 50, 100]); np(r.e(r.ids[0]).startPoint, 100, 0, 'dizi yolun seçilen ucundan başlar');
});

test('ARRAY polar: Öğeler, Ara açı, Doldurma açısı, öğeleri Yönlendir, satırlar', () => {
  const mk = () => { const r = rig([line(10, 0, 12, 0)]); r.sel(r.ids[0]); return r; };
  let r = mk().go('ARRAYPOLAR'); assert.match(r.prompt, /Dizinin merkez noktasını belirtin veya \[Baz noktası\]:$/);
  r.go('0,0'); assert.equal(opts(r.prompt), 'ilişKili/Baz noktası/Öğeler/Ara açı/Doldurma açısı/SAtırlar/öğeleri Yönlendir/Çıkış');
  r.go('I', '4', '').idle(); assert.equal(r.all().length, 4); np(r.all()[1].startPoint, 0, 10);
  r = mk().go('ARRAYPOLAR', '0,0', 'I', '3', 'F', '180', ''); r.idle(); np(r.last().startPoint, -10, 0, 'doldurma 180°');
  r = mk().go('ARRAYPOLAR', '0,0', 'I', '3', 'A', '-90', ''); r.idle(); np(r.all()[1].startPoint, 0, -10, 'ara açı −90°');
  r = mk().go('ARRAYPOLAR', '0,0', 'I', '2', 'F', '360', 'ROT', 'N', ''); r.idle(); np(r.last().startPoint, -12, 0, 'döndürülmez: baz (merkez) taşınır'); np(r.last().endPoint, -10, 0);
  r = mk().go('ARRAYPOLAR', '0,0', 'I', '1', 'ROW', '3', '5', ''); r.idle(); assert.deepEqual(r.all().map((e) => e.startPoint.x), [10, 15, 20]);
});

test('BREAK: ikinci nokta ya da [İlk nokta]; @ tek noktadan; daire saat yönünün tersine; elips yayı', () => {
  let r = rig([line(0, 0, 10, 0)]).go('BR', [3, 0]); assert.match(r.prompt, /İkinci kopma noktasını belirtin veya \[İlk nokta\]:$/);
  r.go('6,0').idle(); assert.deepEqual(r.all().map((e) => [e.startPoint.x, e.endPoint.x]), [[0, 3], [6, 10]]);
  r = rig([line(0, 0, 1000000, 0)]).go('BR', [5, 0], 'F', '2,0', '@'); r.idle(); assert.equal(r.all().length, 2, 'uzun çizgide de tek noktadan');
  r = rig([line(0, 0, 10, 0)]).go('BR', [5, 0], 'F', '2,0', '@'); assert.deepEqual(r.all().map((e) => [e.startPoint.x, e.endPoint.x]), [[0, 2], [2, 10]]);
  r = rig([circle(0, 0, 10)]).go('BR', [10, 0], '0,10'); const a = r.last('ARC'); nr(a.startAngle, Math.PI / 2); nr(Math.sin(a.endAngle), 0);
  r = rig([circle(0, 0, 10)]).go('BR', [10, 0], '@'); assert.equal(r.last().type, 'CIRCLE'); assert.match(r.msg, /Daire tek noktadan/);
  r = rig([{ type: 'ELLIPSE', ...B, center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 10, y: 0, z: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: Math.PI * 2 }]).go('BR', [10, 0], '0,5');
  nr(r.last('ELLIPSE').startAngle, Math.PI / 2, '', 1e-4);
});

test('JOIN: eşdoğrusal çizgiler LINE, eşmerkezli yaylar ARC, uç uca POLYLINE; tek kaynak → nesne sorar; Kapat → daire', () => {
  let r = rig([line(0, 0, 3, 0), line(5, 0, 9, 0)]); r.sel(...r.ids).go('J').idle(); assert.equal(r.all().length, 1); np(r.last().endPoint, 9, 0); assert.equal(r.last().type, 'LINE');
  r = rig([arc(0, 0, 5, 0, 60), arc(0, 0, 5, 90, 180)]); r.sel(...r.ids).go('J').idle(); assert.equal(r.last().type, 'ARC'); nr(r.last().endAngle, Math.PI);
  r = rig([line(0, 0, 10, 0), line(10, 0, 10, 5)]); r.sel(r.ids[0]).go('J'); assert.match(r.prompt, /Birleştirilecek nesneleri seçin/);
  r.go([10, 3], '').idle(); assert.equal(r.last().type, 'LWPOLYLINE'); assert.equal(r.all().length, 1);
  r = rig([arc(0, 0, 5, 0, 60)]); r.sel(r.ids[0]).go('J', 'L').idle(); assert.equal(r.last().type, 'CIRCLE');
  r = rig().go('J'); assert.equal(r.ed.pendingCommand, 'join'); assert.match(r.prompt, /Kaynak nesneyi/);
});

test('EXPLODE ve ERASE: Nesneleri seçin → Enter; LIST ve boşta Enter ile yineleme', () => {
  const r = rig([poly([[0, 0], [10, 0], [10, 10]]), circle(50, 50, 5)]).go('X'); assert.match(r.prompt, /Nesneleri seçin/);
  r.sel(r.ids[0]).go(''); assert.equal(r.all('LINE').length, 2);
  r.go('E'); assert.equal(r.ed.pendingCommand, 'erase'); r.sel(r.ids[1]).go(''); assert.equal(r.all('CIRCLE').length, 0);
  r.sel(r.doc.order[0]).go('LI'); assert.match(r.texts.at(-1), /LINE[^]*uzunluk 10/);
});

test('PEDIT: dönüştürme <Evet>, seçenek sırası, Kapat/Aç, Birleştir, Genişlik, Ters çevir, Geri al', () => {
  const r = rig([line(0, 0, 10, 0), line(10, 0, 10, 10), line(10, 10, 0, 10)]).go('PE'); assert.equal(opts(r.prompt), 'Çoklu');
  r.go([5, 0]); assert.match(r.prompt, /dönüştürülsün mü\? \[Evet\/Hayır\] <Evet>:$/);
  r.go(''); assert.equal(opts(r.prompt), 'Kapat/Birleştir/GEnişlik/KÖşe düzenle/Yay uydur/Spline/Düzleştir/çizgi Tipi üretimi/teRs çevir/Geri al');
  r.go('J', [10, 5], [5, 10], ''); assert.deepEqual(xy(r.last()), [[0, 0], [10, 0], [10, 10], [0, 10]]);
  r.go('C'); assert.equal(r.last().flag & 1, 1); assert.match(opts(r.prompt), /^Aç\//);
  r.go('O', 'W', '2', 'R'); assert.equal(r.last().constantWidth, 2); assert.deepEqual(xy(r.last())[0], [0, 10]); assert.equal(r.last().flag & 1, 0);
  r.go('U', 'U'); assert.equal(r.last().constantWidth, 0); assert.deepEqual(xy(r.last())[0], [0, 0]);
  r.go('L', 'ON'); assert.equal(r.last().flag & 128, 128); r.go('').idle();
  const m = rig([line(0, 0, 1, 0), line(0, 5, 1, 5)]); SYSVARS.set('PEDITACCEPT', 1); m.go('PE', 'M', [0.5, 0], [0.5, 5], '', 'W', '1', '').idle(); assert.deepEqual(m.all('LWPOLYLINE').map((e) => e.constantWidth), [1, 1]);
  SYSVARS.set('PEDITACCEPT', 0);
});

test('PEDIT Yay uydur / Spline / Düzleştir: köşelerden geçen teğet yaylar, SPLINESEGS, çerçeve taşımayla korunur', () => {
  const P = [[0, 0], [10, 8], [20, 0], [30, 8]];
  const r = rig([poly(P)]).go('PE', [5, 4], 'F');
  let v = r.last().vertices; assert.equal(v.length, 7); P.forEach((p, i) => np(v[2 * i], ...p));
  for (let i = 0; i + 2 < v.length; i++) { const [a, b, c] = [v[i], v[i + 1], v[i + 2]].map((q) => [q.x, q.y]); nr(normPi(endDir(a, b, v[i].bulge) - startDir(b, c, v[i + 1].bulge)), 0, 'teğet süreklilik', 1e-9); }
  r.go('S'); v = r.last().vertices; assert.equal(v.filter((q) => q.flag & 8).length, 8 * 3 + 1); assert.equal(v.filter((q) => q.flag & 16).length, 4);
  r.go(''); r.sel(r.ids[0]).go('M', '0,0', '100,0'); r.go('PE'); if (/Polyline seçin/.test(r.prompt)) r.go([100, 0]);
  r.go('D', ''); assert.deepEqual(xy(r.last()), P.map(([x, y]) => [x + 100, y]), 'Düzleştir özgün köşelere döner');
});

test('PEDIT Köşe düzenle: Sonraki/Önceki, Ekle, Taşı, Düzleştir, Kopar, Genişlik, Çıkış', () => {
  const r = rig([poly([[0, 0], [10, 0], [20, 0], [30, 0]])]).go('PE', [5, 0], 'E');
  assert.equal(opts(r.prompt), 'soNraki/Önceki/Kopar/Ekle/taŞı/Yenile/Düzleştir/Teğet/GEnişlik/Çıkış'); assert.match(r.prompt, /<soNraki>:$/);
  r.go('', 'M', '10,5', 'I', '15,9'); assert.deepEqual(xy(r.last()), [[0, 0], [10, 5], [15, 9], [20, 0], [30, 0]]);
  r.go('S', 'N', 'N', 'G'); assert.deepEqual(xy(r.last()), [[0, 0], [10, 5], [30, 0]].slice(0, 2).concat([[20, 0], [30, 0]]), 'arası düzleşir (10,5 → 20,0)');
  r.go('W', '1', '2'); assert.deepEqual([r.last().vertices[1].startWidth, r.last().vertices[1].endWidth], [1, 2]);
  r.go('B', 'G', 'X', '').idle(); assert.equal(r.all().length, 2, 'geçerli köşeden ikiye bölündü'); assert.deepEqual(xy(r.all()[0]), [[0, 0], [10, 5]]);
});

test('LENGTHEN: ölçüm, Fark (Açı), Yüzde, Toplam, Dinamik, Geri al; eski DE5', () => {
  const r = rig([line(0, 0, 10, 0), arc(0, 50, 10, 0, 90)]).go('LEN');
  assert.match(r.prompt, /\[Fark\/Yüzde\/Toplam\/DİNamik\] <Toplam>:$/);
  r.go([5, 0]); assert.match(r.msg, /Geçerli uzunluk: 10/);
  r.go('DE', '5', [9, 0]); np(r.e(r.ids[0]).endPoint, 15, 0); assert.equal(opts(r.prompt), 'Geri al'); r.go('U'); np(r.e(r.ids[0]).endPoint, 10, 0); r.go('').idle();
  r.go('LEN', 'P', '150', [1, 0], '').idle(); np(r.e(r.ids[0]).startPoint, -5, 0, 'yakın uç');
  r.go('LEN', 'T', '20', [9, 0], '').idle(); np(r.e(r.ids[0]).endPoint, 15, 0);
  r.go('LEN', 'T', 'A', '180', [0, 60], '').idle(); nr(r.e(r.ids[1]).endAngle, Math.PI);
  r.go('LEN', 'DY', [14, 0], '40,7', '').idle(); np(r.e(r.ids[0]).endPoint, 40, 0, 'dinamik: izdüşüm');
  r.go('LEN', 'DE-5', [39, 0], '').idle(); np(r.e(r.ids[0]).endPoint, 35, 0);
});

test('ALIGN: iki nokta çifti, <devam>, ölçek [Evet/Hayır] <Hayır>; ikinci kaynakta Enter yalnız taşır', () => {
  const r = rig([line(0, 0, 10, 0)]), id = r.ids[0];
  r.sel(id).go('AL', '0,0', '5,5', '10,0', '5,25'); assert.match(r.prompt, /Üçüncü kaynak noktayı belirtin <devam>:$/);
  r.go(''); assert.match(r.prompt, /\[Evet\/Hayır\] <Hayır>:$/); r.go('').idle(); np(r.e(id).endPoint, 5, 15);
  r.sel(id).go('AL', '5,5', '0,0', '5,15', '20,0', '', 'Y').idle(); np(r.e(id).endPoint, 20, 0, 'ölçekli');
  r.sel(id).go('AL', '0,0', '1,1', '').idle(); np(r.e(id).startPoint, 1, 1);
});

test('MATCHPROP: kaynak → [Ayarlar] → hedefler', () => {
  const r = rig([{ ...line(0, 0, 10, 0), colorIndex: 3 }, line(0, 5, 10, 5)]).go('MA'); assert.match(r.prompt, /Kaynak nesneyi seçin:$/);
  r.go([5, 0]); assert.match(r.prompt, /Hedef nesneleri seçin veya \[Ayarlar\]:$/); r.go([5, 5], '').idle(); assert.equal(r.e(r.ids[1]).colorIndex, 3);
});

// ---------------------------------------------------------------- sorgu
test('DIST: iki nokta, Çoklu nokta [Yay/…/Toplam] <Toplam>; DISTANCE', () => {
  const r = rig().go('DI', '0,0'); assert.equal(opts(r.prompt), 'Çoklu nokta');
  r.go('3,4').idle(); assert.match(r.msg, /Mesafe: 5/); assert.equal(r.v('DISTANCE'), 5);
  r.go('DI', '0,0', 'M', '3,4'); assert.match(r.prompt, /\[Yay\/uZunluk\/Geri al\/Toplam\] <Toplam>:$/);
  r.go('3,10', '9,9', 'U', '').idle(); assert.equal(r.v('DISTANCE'), 11);
});

test('AREA: <Nesne> varsayılanı, köşeler (yaylı), Ekle/Çıkar toplamı; AREA ve PERIMETER', () => {
  const r = rig([circle(5, 5, 1), poly([[0, 0], [10, 0], [10, 10], [0, 10]], true)]).go('AA');
  assert.match(r.prompt, /\[Nesne\/Ekle\/Çıkar\] <Nesne>:$/);
  r.go('', [6, 5]).idle(); nr(r.v('AREA'), Math.PI); nr(r.v('PERIMETER'), 2 * Math.PI);
  r.go('AA', '0,0', '10,0'); assert.equal(opts(r.prompt), 'Yay/uZunluk/Geri al'); r.go('10,10'); assert.match(r.prompt, /<Toplam>:$/);
  r.go('').idle(); nr(r.v('AREA'), 50);
  r.go('AA', '0,0', '10,0', 'A', '10,10', 'L', '0,10', 'T').idle(); nr(r.v('AREA'), 100 + (Math.PI * 25) / 2, 'yay dahil');
  r.go('AA', 'A', 'O', [5, 0], '', 'S', 'O', [6, 5], '', '').idle(); nr(r.v('AREA'), 100 - Math.PI, 'Ekle − Çıkar');
});

test('ID: UCS koordinatları ve LASTPOINT', () => {
  const r = rig().go('ID', '3,4'); r.idle(); assert.match(r.msg, /X = 3 {3}Y = 4 {3}Z = 0/);
});

test('tüm çekirdek komutlar yapılandırılmış istemle başlar (tıklanabilir seçenek) ve Esc temiz durum bırakır', () => {
  const r = rig([line(0, 0, 10, 0), line(0, 5, 10, 5)]);
  for (const c of ['LINE', 'PLINE', 'CIRCLE', 'ARC', 'ELLIPSE', 'RECTANG', 'POLYGON', 'SPLINE', 'XLINE', 'RAY', 'POINT', 'DIVIDE', 'MEASURE', 'OFFSET', 'TRIM', 'EXTEND', 'FILLET', 'CHAMFER',
    'MOVE', 'COPY', 'ROTATE', 'SCALE', 'MIRROR', 'STRETCH', 'ARRAY', 'ARRAYRECT', 'ARRAYPATH', 'ARRAYPOLAR', 'BREAK', 'PEDIT', 'LENGTHEN', 'ALIGN', 'MATCHPROP', 'DIST', 'ID']) {
    r.sel(...(['PEDIT', 'MATCHPROP', 'TRIM', 'EXTEND'].includes(c) ? [] : r.ids)).go(c);
    assert.ok(r.ed.tool?.spec, `${c}: spec`); assert.equal(r.ed.tool.spec.text, r.ed.tool.prompt, c);
    r.ed.cancel(); assert.equal(r.ed.tool, null, c);
  }
  assert.equal(r.all().length, 2, 'çizim değişmedi');
});
