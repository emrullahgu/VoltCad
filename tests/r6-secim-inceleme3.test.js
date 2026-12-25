// r6 — üçüncü ve dördüncü bağımsız inceleme (iş akışları): @ ve M2P/FROM zinciri, uzantı / iz yolu boyunca yazılan mesafe (ilk noktada da),
// kilitli katmandaki son nesne, Tümü/Önceki/Grup bildirimi, makroda Tümü, çok köşeli kement.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { SYSVARS } from '../src/sysvars.js';
import { __osnap } from '../src/ext/osnap.js';
import '../src/ext/selectcmd.js';
import { polySelect } from '../src/selectgeom.js';
import { driveCommand, instrument, state } from '../src/ext/actrec.js';
import { Recorder } from '../src/actrec.js';
import { CommandEngine } from '../src/cmdengine.js';
import { registry, registerTool, registerCommand } from '../src/ext-api.js';
import { prompt, promptTool } from '../src/prompt.js';
import '../src/ext/klasikcli.js';

const P = (x, y) => ({ x, y, z: 0 }), B = { layer: '0', colorIndex: 256, extrusionDirection: { x: 0, y: 0, z: 1 } };
const L = (x1, y1, x2, y2, o) => ({ type: 'LINE', ...B, startPoint: P(x1, y1), endPoint: P(x2, y2), ...o });
const near = (p, q, e = 1e-9) => assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) <= e, `${p} ≠ ${q}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const NOTE = 'En son oluşturulan nesne kilitli katmanda; ondan önceki seçilebilir nesne alındı.';

function mk(ents = []) {
  const doc = new CadDocument(), msgs = [];
  const r = {
    canvas: { addEventListener() {}, focus() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600,
    viewRect: () => [-400, -300, 400, 300], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {},
  };
  const app = { renderer: r, doc, message: (m) => msgs.push(m), selectionMessage: (m) => msgs.push(m), prompt() {}, onTool() {}, inLayout: false };
  const ed = new Editor(app);
  ed.polar = false; ed.otrack = false; ed.osnap = false;
  ed.inputHook = (s) => __osnap.inputHook(ed, s);
  SYSVARS.ctx = { editor: ed, app, doc, get lastPoint() { return ed.lastPoint; }, set lastPoint(v) { ed.lastPoint = v; } };
  const ids = ents.length ? doc.addEntities('t', ents) : [];
  const lines = () => [...doc.items.values()].filter((i) => i.e.type === 'LINE').slice(ents.length).map(({ e }) => [e.startPoint.x, e.startPoint.y, e.endPoint.x, e.endPoint.y]);
  return { ed, doc, app, msgs, ids, lines, run: (...a) => { for (const s of a) ed.input(s); } };
}

test('LASTPOINT: ID’den sonra @dx,dy o noktaya göredir; yalnız @ son noktadır; komutlar arasında sürer', () => {
  const T = mk();
  T.run('ID', '500,500', 'L', '@10,0', '@0,20', '');
  assert.deepEqual(T.lines(), [[510, 500, 510, 520]]);
  T.run('CIRCLE', '@', '5');
  const c = [...T.doc.items.values()].at(-1).e;
  assert.deepEqual([c.center.x, c.center.y], [510, 520]);
  T.run('L', '@10<90', '@5,0', '');
  near(T.lines().at(-1), [510, 530]);
  assert.deepEqual(SYSVARS.get('LASTPOINT').slice(0, 2).map(Math.round), [515, 530]);
  T.run('L', '7,7'); T.ed.cancel();
  T.ed.toolClick({}); // araç yokken tıklama son noktayı değiştirmez
  assert.deepEqual(T.ed.lastPoint, [7, 7]);
});

test('LASTPOINT: M2P sonucu; M2P’nin ikinci noktasında @ ilk noktaya göredir; UCS’de döner', () => {
  const T = mk();
  T.run('L', 'M2P', '10,10', '@20,0', '@0,5', '');
  assert.deepEqual(T.lines(), [[20, 10, 20, 15]]);
  T.run('ID', 'M2P', '0,0', '100,0'); T.run('L', '@', '@1,0', '');
  assert.deepEqual(T.lines().at(-1), [50, 0, 51, 0]);
  T.run('ID', '100,100'); T.ed.setUcs({ o: [3, 4], a: Math.PI / 2 });
  T.run('L', '@10,0', '@5,0', '');
  near(T.lines().at(-1), [100, 110]); near(T.lines().at(-1).slice(2), [100, 115]);
});

test('iz yolunda yazılan mesafe ilk noktada da edinilen noktadan ölçülür (OTRACK, TT)', () => {
  const T = mk(), { ed } = T;
  T.run('L'); ed.otrack = true;
  ed.tracks = [{ k: '50,0', x: 50, y: 0, kind: 'end' }];
  ed.updateCursor(90, 1); T.run('35', '@0,10', '');
  assert.deepEqual(T.lines(), [[85, 0, 85, 10]]);
  ed.otrack = false;
  T.run('L', 'TT', '5,5'); ed.updateCursor(40, 6); T.run('12', '@0,1', '');
  assert.deepEqual(T.lines().at(-1), [17, 5, 17, 6]);
  T.run('L'); ed.updateCursor(90, 1); T.run('35');
  assert.deepEqual(ed.tool.pts ?? [], [], 'yol yoksa çıplak sayı ilk nokta olamaz');
  ed.cancel();
});

test('uzantıda yazılan mesafe edinilen uçtan ölçülür; taban uzantının üzerindeyse tabandan', async () => {
  const T = mk([L(0, 0, 50, 0)]), { ed } = T;
  ed.osnap = true; ed.snapExtra = (...a) => __osnap.snapExtra(ed, ...a);
  const ext = async () => { __osnap.reset(ed); ed.updateCursor(50, 0); await wait(400); ed.updateCursor(50, 0); T.run('EXT'); ed.updateCursor(90, 2); assert.equal(ed.snap?.k, 'ext'); };
  ed.snapFilter = (k) => (__osnap.st.ov ? __osnap.st.ov === k : ['end', 'ext'].includes(k));
  T.run('L'); await ext(); T.run('20', '0,30'); await ext(); T.run('60', '');
  near(T.lines()[0], [70, 0]); near(T.lines()[1].slice(2), [110, 0]);
  T.run('L', '0,0'); await ext(); T.run('60', '');
  near(T.lines().at(-1).slice(2), [60, 0]);
});

test('Son (L): en yeni nesne kilitli katmandaysa başka nesnenin alındığı söylenir; Tümü kilitlileri sayıyla bildirir', () => {
  const T = mk([L(0, 0, 100, 0), L(0, 50, 100, 50)]);
  T.run('SELECT', 'L');
  assert.ok(!T.msgs.some((m) => /kilitli/.test(m)));
  T.ed.cancel();
  T.doc.addLayer('K'); T.doc.layers.get('K').locked = true;
  T.doc.addEntities('t', [L(0, 100, 100, 100, { layer: 'K' })]);
  T.run('E', 'L');
  assert.deepEqual([...T.ed.sel], [T.ids[1]]);
  assert.equal(T.msgs.at(-1), NOTE);
  T.ed.cancel();
  T.msgs.length = 0;
  T.run('E', 'ALL', '');
  assert.equal(T.doc.items.size, 1);
  assert.ok(T.msgs.includes('2 bulundu') && T.msgs.includes('1 nesne kilitli katmanda'));
  T.msgs.length = 0;
  T.run('E', 'ALL', '');
  assert.deepEqual(T.msgs, ['1 nesne kilitli katmanda'], '"seçilebilecek nesne yok" ayrıca yazılmaz');
});

test('Yalnız kilitli nesne varsa Son; Önceki ve Grup da kilitli nesneyi söyler; gizlenen nesne sayılmaz', () => {
  const T = mk([L(0, 0, 100, 0), L(0, 50, 100, 50, { layer: 'K' })]);
  T.run('SELECT', 'L', ''); T.ed.cancel(); // K kilitlenmeden önce: Önceki küme
  T.doc.layers.get('K') || T.doc.addLayer('K');
  T.doc.layers.get('K').locked = true;
  T.msgs.length = 0;
  T.run('SELECT', 'P');
  assert.deepEqual(T.msgs, ['1 nesne kilitli katmanda']); T.ed.cancel();
  T.doc._isoHidden = new Set([T.ids[1]]); T.msgs.length = 0;
  T.run('SELECT', 'ALL');
  assert.ok(!T.msgs.some((m) => /kilitli/.test(m)), T.msgs.join('|')); T.ed.cancel();
  T.doc._isoHidden = null; T.doc.layers.get('0').locked = true; T.msgs.length = 0;
  T.run('SELECT', 'L');
  assert.deepEqual(T.msgs, ['1 nesne kilitli katmanda']); assert.equal(T.ed.sel.size, 0);
  T.ed.cancel();
  const E = mk(); // boş çizim
  E.run('SELECT', 'L'); assert.equal(E.msgs.at(-1), 'Çizimde seçilebilecek nesne yok.');
  E.run('ALL'); assert.equal(E.msgs.at(-1), 'Çizimde seçilebilecek nesne yok.');
  E.run('P'); assert.equal(E.msgs.at(-1), 'Önceki seçim kümesi yok.');
});

test('önceki komuttan kalan uzantı ya da iz yolu yeni komutun ilk noktasını belirlemez', () => {
  const T = mk(), { ed } = T;
  ed.otrack = true;
  T.run('L'); ed.tracks = [{ k: '50,0', x: 50, y: 0, kind: 'end' }]; ed.updateCursor(90, 1);
  assert.ok(ed.alignHit); ed.cancel();
  assert.deepEqual(ed.tracks, [], 'Esc edinilen noktaları da bırakır');
  T.run('L', '35', '0,30', '');
  assert.deepEqual(T.lines(), []); ed.cancel();
  T.run('L'); ed.updateCursor(1, 1);
  ed.snap = { k: 'ext', x: 90, y: 0, from: [50, 0], acq: { t: 'line', p: [50, 0], d: [1, 0] } };
  assert.deepEqual(ed.parsePoint('20'), [70, 0]);
  const s = ed.snap; ed.cancel(); T.run('L'); ed.snap = s;
  assert.equal(ed.parsePoint('20'), null);
  ed.cancel();
});

test('uzantıda mesafe: büyük koordinat, kesir, eksi; Ortho açıkken ve açı kilidinde tabandan', () => {
  const T = mk(), { ed } = T, a = Math.PI / 7, o = [487654.321, 4512345.678], d = [Math.cos(a), Math.sin(a)];
  const aim = () => { ed.snap = { k: 'ext', x: o[0] + 90 * d[0], y: o[1] + 90 * d[1], from: o, acq: { t: 'line', p: o, d } }; ed.alignHit = null; };
  T.run('L'); ed.updateCursor(1, 1); aim();
  near(ed.parsePoint('1000'), [o[0] + 1000 * d[0], o[1] + 1000 * d[1]]);
  near(ed.parsePoint('1-1/2'), [o[0] + 1.5 * d[0], o[1] + 1.5 * d[1]]);
  near(ed.parsePoint('-10'), [o[0] - 10 * d[0], o[1] - 10 * d[1]]);
  assert.equal(ed.parsePoint('1.5.2'), null);
  T.run('0,0'); ed.updateCursor(80, 0); aim();
  near(ed.parsePoint('20'), [o[0] + 20 * d[0], o[1] + 20 * d[1]]);
  ed.ortho = true; ed.updateCursor(80, 3); aim(); near(ed.parsePoint('20'), [20, 0]); ed.ortho = false;
  T.run('<90'); aim(); near(ed.parsePoint('20'), [0, 20]);
  ed.cancel();
});

test('M2P ve FROM yazılan Z’yi yitirmez; iç içe zincirde @ en içteki noktaya göredir', () => {
  const T = mk();
  T.run('ID', 'M2P', '0,0,10', '10,0,30'); assert.deepEqual(T.ed.lastPoint, [5, 0, 20]);
  T.run('ID', 'FROM', '0,0,7', '@1,2'); assert.deepEqual(T.ed.lastPoint, [1, 2, 7]);
  T.run('ID', 'M2P', '0,0', '10,0'); assert.deepEqual(T.ed.lastPoint, [5, 0, 0]);
  T.run('L', '100,100', 'M2P', '0,0', '@20,0', ''); near(T.lines().at(-1).slice(2), [10, 0]);
  T.run('L', 'M2P', '0,0', 'FROM', '50,0', '@10,0', '@0,5', ''); assert.deepEqual(T.lines().at(-1), [30, 0, 30, 5]);
});

test('makro kaydı: ilk noktada iz yolu boyunca yazılan mesafe nokta olarak kaydedilir', () => {
  const T = mk(), { ed } = T; instrument(ed);
  state.rec = new Recorder();
  try {
    T.run('L'); ed.otrack = true; ed.tracks = [{ k: '50,0', x: 50, y: 0, kind: 'end' }];
    ed.updateCursor(90, 1); T.run('35', '@0,10', '');
    assert.deepEqual(T.lines(), [[85, 0, 85, 10]]);
    assert.deepEqual(state.rec.finish().filter((e) => e.k === 'pt')[0]?.p?.slice(0, 2), [85, 0]);
  } finally { state.rec = null; }
});

test('makro ve betikte Tümü / Son: kilitli katmandaki nesne alınmaz, son nesnenin yerine öncekinin alındığı söylenir', async () => {
  const mkL = () => { const T = mk([L(0, 0, 100, 0), L(0, 50, 100, 50)]); T.doc.addLayer('K'); T.doc.layers.get('K').locked = true; T.doc.addEntities('t', [L(0, 100, 100, 100, { layer: 'K' })]); return T; };
  // istem API'siyle seçim isteyen araç: belirteçler feed() ile düzenleyiciye gider
  for (const [word, ids] of [['ALL', [0, 1]], ['L', [1]]]) {
    const T = mkL(), q = [word, ''];
    const eng = { ed: T.ed, q, next: async () => q.shift(), more: async () => false };
    let got = null;
    registerTool('r6sectest', (ed) => promptTool(ed, { name: 'r6sectest', start: (tl) => prompt(ed, tl, 'Seç', { inputKind: 'selection', onSelection: (l) => { got = l; ed.finishTool(); } }) }));
    registerCommand(['R6SECTEST'], 'r6sectest');
    await driveCommand('R6SECTEST', eng);
    assert.deepEqual(got, ids.map((i) => T.ids[i]), word);
    assert.equal(T.msgs.includes(NOTE), word === 'L');
  }
  const T = mkL(), out = [];
  const eng = new CommandEngine({ doc: T.doc, editor: T.ed, app: T.app, print: (s) => out.push(s.trim()), getSelection: async () => [] });
  await eng.run(['_.ERASE', 'L', '']);
  assert.ok(!T.doc.items.has(T.ids[1]) && T.doc.items.size === 2);
  assert.ok(out.includes(NOTE), out.join('|'));
});

test('tek nesne isteminde (entsel) L: kilitli katman notu verilir', () => {
  const T = mk([L(0, 0, 100, 0)]);
  T.doc.addLayer('K'); T.doc.layers.get('K').locked = true;
  T.doc.addEntities('t', [L(0, 100, 100, 100, { layer: 'K' })]);
  for (const f of registry.inits || []) if (/pickLast/.test(String(f))) f({ editor: T.ed, app: T.app });
  assert.equal(typeof T.ed.pickLast, 'function');
  let p = null; T.ed.pickLast((q) => { p = q; });
  assert.deepEqual(p, [50, 0]); assert.equal(T.msgs.at(-1), NOTE);
});

test('çok köşeli kement: kenar elemesi sonucu değiştirmez', () => {
  let n = 7; const rnd = () => (n = (n * 16807) % 2147483647) / 2147483647;
  const T = mk(Array.from({ length: 400 }, () => { const x = rnd() * 1000, y = rnd() * 1000; return L(x, y, x + (rnd() - 0.5) * 300, rnd() < 0.2 ? y : y + (rnd() - 0.5) * 300); }));
  const quad = [[200, 200], [800, 256], [712, 800], [128, 712]];
  const dense = quad.flatMap((a, i) => { const b = quad[(i + 1) % 4]; return Array.from({ length: 8 }, (_, k) => [a[0] + ((b[0] - a[0]) * k) / 8, a[1] + ((b[1] - a[1]) * k) / 8]); });
  for (const mode of ['crossing', 'window', 'fence']) {
    const a = polySelect(T.doc, mode === 'fence' ? [...quad, quad[0]] : quad, mode), b = polySelect(T.doc, mode === 'fence' ? [...dense, dense[0]] : dense, mode);
    assert.ok(a.length > 20); assert.deepEqual(b, a, mode);
  }
});
