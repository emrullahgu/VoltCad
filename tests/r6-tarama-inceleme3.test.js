// r6 tarama üçüncü bağımsız inceleme: iş akışları komut katmanından uçtan uca (gerçek Editor)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { setHost, setSysvar } from '../src/ext-api.js';
import { hatchLoops, hatchNetArea } from '../src/hatchgeom.js';
import { loopArea, regionAreaInfo } from '../src/region.js';
import '../src/ext/region.js';
import '../src/ext/gaptol.js';
import '../src/ext/hatch3.js';
import '../src/ext/hatch4.js';
import { explodePlan } from '../src/commands/explode.js';

const PI = Math.PI;
const near = (a, b, rel = 1e-9) => assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const C = (x, y, r) => ({ type: 'CIRCLE', layer: '0', colorIndex: 256, center: { x, y }, radius: r });
const R = (a, b, c, d) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, vertices: [{ x: a, y: b }, { x: c, y: b }, { x: c, y: d }, { x: a, y: d }] });
const all = (d, t) => [...d.items.values()].filter((q) => q.e.type === t);
const flush = () => new Promise((r) => setTimeout(r, 5));

function setup(es) {
  const doc = new CadDocument(); doc.addEntities('x', es);
  const msgs = [], prompts = [];
  const renderer = { canvas: { addEventListener() {}, style: {} }, selection: new Set(), view: { s: 4, cx: 0, cy: 0 }, viewRect: () => [-500, -500, 1500, 1500], toScreen: (x, y) => [x * 4, y * 4], toWorld: (x, y) => [x / 4, y / 4], request() {}, requestOverlay() {} };
  const app = { renderer, doc, aliases: {}, message: (m) => msgs.push(m), prompt: (p) => prompts.push(p), onTool() {} };
  const ed = new Editor(app);
  const sel = async (x, y) => { const id = ed.hitTest(x, y, 1); assert.ok(id != null); ed.sel.add(id); ed.selectionChanged(); await flush(); };
  const enter = async () => { ed.enter(); await flush(); };
  return { doc, app, ed, msgs, prompts, sel, enter };
}

test('REGION → FARK: oluşan bölgelerin tümü çıkarılacağı küme sayılmaz, önce kalacak bölge sorulur; sonuç üstünden KESİŞİM', async () => {
  const { doc, ed, msgs, prompts, sel, enter } = setup([R(0, 0, 100, 100), C(100, 50, 20), C(0, 50, 10)]);
  for (const id of doc.items.keys()) ed.sel.add(id);
  ed.run('REGION'); await flush();
  assert.equal(all(doc, 'REGION').length, 3);
  ed.run('SUBTRACT'); await flush();
  assert.match(prompts.at(-1), /Önce çıkarılacağı/);
  await sel(50, 0); await enter();
  assert.match(prompts.at(-1), /1 bölgeden çıkarılacak/);
  await sel(120, 50); await enter();
  assert.match(msgs.at(-1), /1 bölgeden 1 bölge çıkarıldı/);
  near(regionAreaInfo(doc.items.get([...ed.sel][0]).e).area, 1e4 - 200 * PI);
  ed.run('INTERSECT'); await flush(); // yalnız önceki sonuç seçili: "en az 2 bölge" hatası yerine seçim sorulur
  assert.match(prompts.at(-1), /KESİŞİM/);
  await sel(50, 0); await sel(-10, 50); await enter();
  assert.equal(all(doc, 'REGION').length, 1);
  near(regionAreaInfo(all(doc, 'REGION')[0].e).area, 50 * PI);
});

test('FARK: kullanıcının kendi ön seçimi ilk küme olarak kalır', async () => {
  const { doc, ed, prompts, sel, enter } = setup([R(0, 0, 100, 100), C(50, 50, 20)]);
  for (const id of doc.items.keys()) ed.sel.add(id);
  ed.run('REGION'); await flush();
  ed.sel.clear(); await sel(50, 0);
  ed.run('SUBTRACT'); await flush();
  assert.match(prompts.at(-1), /1 bölgeden çıkarılacak/);
  await sel(70, 50); await enter();
  near(regionAreaInfo(all(doc, 'REGION')[0].e).area, 1e4 - 400 * PI);
});

test('HATCH istemi: T, AS ve AD seçeneklerinden sonra tek ve güncel ipucu kalır', async () => {
  setSysvar('HPGAPTOL', 0); setSysvar('HPASSOC', 1);
  const { ed, app, prompts } = setup([R(0, 0, 100, 100)]);
  setHost({ app, editor: ed, h() {}, openDlg: async () => null });
  try {
    ed.run('HATCH');
    const once = (re) => assert.equal((prompts.at(-1).match(re) || []).length, 1, prompts.at(-1));
    ed.input('T'); ed.input('3');
    once(/T=boşluk toleransı/g); once(/toleransı \(3\)/g); once(/S=Nesne seç/g);
    ed.input('T'); ed.enter(); once(/T=boşluk toleransı/g);
    ed.input('AS'); once(/AS=/g); assert.match(prompts.at(-1), /İlişkili \(Hayır\)/); once(/S=Nesne seç/g);
    ed.input('AD'); once(/AD=/g); once(/T=boşluk/g);
  } finally { setHost(null); setSysvar('HPGAPTOL', 0); setSysvar('HPASSOC', 1); setSysvar('HPISLANDDETECTION', 1); }
});

test('EXPLODE: çok sık desen "parçalanabilir türde değil" değil, nedeniyle bildirilir ve tarama kalır', async () => {
  const hat = (step, path) => ({ type: 'HATCH', layer: '0', patternName: 'X', solidFill: 0, hatchStyle: 0, boundaryPaths: path ? [{ vertices: path }] : [], definitionLines: [{ angle: 0, base: { x: 0, y: 0 }, offset: { x: 0, y: step }, dashLengths: [] }] });
  const { doc, ed, msgs } = setup([hat(1e-6, R(10, 10, 20, 20).vertices), hat(1, null)]);
  const [h, empty] = all(doc, 'HATCH');
  assert.deepEqual(explodePlan(doc, [empty.id]).fail, { type: 1 }, 'sınırsız tarama "sık desen" sayılmaz');
  ed.sel.clear(); ed.sel.add(h.id);
  ed.run('EXPLODE');
  assert.match(msgs.at(-1), /desen çok sık/); assert.ok(doc.items.has(h.id));
});

test('yüzlerce bitişik odalı tek tarama: alan tam ve hızlı; kesişen yolların çift-tek alanı', () => {
  const sq = (x, y, a) => ({ vertices: [{ x, y }, { x: x + a, y }, { x: x + a, y: y + a }, { x, y: y + a }] });
  const ci = (x, y, r) => ({ vertices: [{ x: x + r, y, bulge: 1 }, { x: x - r, y, bulge: 1 }] });
  const mk = (boundaryPaths) => ({ type: 'HATCH', hatchStyle: 0, boundaryPaths });
  const rooms = []; for (let i = 0; i < 600; i++) { const x = (i % 30) * 4000, y = Math.floor(i / 30) * 4000; rooms.push(sq(x, y, 4000), ci(x + 2000, y + 2000, 300)); }
  const t0 = performance.now();
  near(hatchNetArea(mk(rooms)), 600 * (16e6 - PI * 9e4));
  assert.ok(performance.now() - t0 < 3500, `${performance.now() - t0} ms`); // önce ~5–9 sn
  // tek sayıda, zincirleme kesişen daire: |A⊕B⊕C| = ΣA − 2·(ardışık mercekler)
  const r = 5, k = 6, lens = 2 * r * r * Math.acos(k / (2 * r)) - (k / 2) * Math.sqrt(4 * r * r - k * k);
  const L = hatchLoops(mk([0, 1, 2, 3, 4].map((i) => ci(i * k, 0, r))));
  near(L.reduce((s, q) => s + loopArea(q), 0), 125 * PI - 8 * lens);
});
