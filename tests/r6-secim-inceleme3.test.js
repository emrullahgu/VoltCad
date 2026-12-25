// r6 — üçüncü bağımsız inceleme (iş akışları): LASTPOINT ve @, M2P içinde @, uzantı / iz yolu boyunca yazılan mesafe (ilk noktada da),
// kilitli katmandaki son nesne ve Tümü seçimi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { SYSVARS } from '../src/sysvars.js';
import { __osnap } from '../src/ext/osnap.js';
import '../src/ext/selectcmd.js';
import { captureState, EDITOR_FIELDS } from '../src/tabs/state.js';

const P = (x, y) => ({ x, y, z: 0 }), B = { layer: '0', colorIndex: 256, extrusionDirection: { x: 0, y: 0, z: 1 } };
const L = (x1, y1, x2, y2, o) => ({ type: 'LINE', ...B, startPoint: P(x1, y1), endPoint: P(x2, y2), ...o });
const near = (p, q, e = 1e-9) => assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) <= e, `${p} ≠ ${q}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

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
  assert.deepEqual(T.ed.lastPoint, [7, 7, 0]);
  assert.ok('lastPoint' in EDITOR_FIELDS, 'son nokta çizim sekmesine aittir');
  assert.deepEqual(captureState({ app: T.app, editor: T.ed, renderer: T.ed.r }).editor.lastPoint, [7, 7, 0]);
  T.ed.restoreUcs();
  assert.equal(T.ed.lastPoint, null, 'başka alana geçince (model ↔ pafta) eski alanın noktası kullanılmaz');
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
  assert.equal(T.msgs.at(-1), 'En son oluşturulan nesne kilitli katmanda; ondan önceki seçilebilir nesne alındı.');
  T.ed.cancel();
  T.msgs.length = 0;
  T.run('E', 'ALL', '');
  assert.equal(T.doc.items.size, 1);
  assert.ok(T.msgs.includes('2 bulundu') && T.msgs.includes('1 nesne kilitli katmanda'));
  T.msgs.length = 0;
  T.run('E', 'ALL', '');
  assert.deepEqual(T.msgs, ['1 nesne kilitli katmanda'], '"seçilebilecek nesne yok" ayrıca yazılmaz');
});
