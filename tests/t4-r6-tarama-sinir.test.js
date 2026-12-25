// r6 tarama dördüncü bağımsız inceleme: HATCH / -HATCH / betik aynı sonucu verir, atlanan iş bildirilir, boş değer 0 olmaz
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, yaz, alan, dugme } from './_bosdeger.js';
import { world, line, circ, pl } from './r5-lisp-host.mjs';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { setHost, getSysvar, setSysvar } from '../src/ext-api.js';
import { hatchNetArea } from '../src/hatchgeom.js';
import { hatchDialog } from '../src/ext/hatch2.js';
import { applyPatternTo } from '../src/ext/hatch3.js';
import '../src/ext/region.js';
import '../src/ext/gaptol.js';
import '../src/ext/hatch4.js';
import '../src/ext/hatchcli.js';
import { boundaryTool } from '../src/ext/geomtools.js';

const PI = Math.PI;
const near = (a, b) => assert.ok(Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const room = (a, b, c, d) => [line(a, b, c, b), line(c, b, c, d), line(c, d, a, d), line(a, d, a, b)];
const rect = (a, b, c, d) => pl([[a, b], [c, b], [c, d], [a, d]], true);
const flush = () => new Promise((r) => setTimeout(r, 5));
const VARS = { HPNAME: 'SOLID', HPSCALE: 1, HPANG: 0, HPSPACE: 1, HPDOUBLE: 0, HPASSOC: 1, HPSEPARATE: 0, HPISLANDDETECTION: 1, HPGAPTOL: 0, HPDRAWORDER: 3 };
const reset = (o = {}) => { for (const [k, v] of Object.entries({ ...VARS, ...o })) setSysvar(k, v); };
const hatches = (d) => [...d.items.values()].filter((q) => q.e.type === 'HATCH');

function setup(es, openDlg = async () => null) {
  const doc = new CadDocument(); doc.addEntities('x', es.map((e) => ({ layer: '0', colorIndex: 256, ...e })));
  const msgs = [], prompts = [];
  const renderer = { canvas: { addEventListener() {}, style: {} }, selection: new Set(), view: { s: 4, cx: 0, cy: 0 }, viewRect: () => [-500, -500, 1500, 1500], toScreen: (x, y) => [x * 4, y * 4], toWorld: (x, y) => [x / 4, y / 4], request() {}, requestOverlay() {} };
  const app = { renderer, doc, aliases: {}, message: (m) => msgs.push(m), prompt: (p) => prompts.push(p), onTool() {} };
  const ed = new Editor(app); setHost({ app, editor: ed, h() {}, openDlg });
  app.askHatch = async () => ({ pattern: 'SOLID' }); // setHost kendi iletişim kutusunu bağlar
  const selAll = (f = () => true) => { ed.sel.clear(); for (const it of doc.items.values()) if (f(it.e)) ed.sel.add(it.id); };
  return { doc, ed, msgs, prompts, selAll, enter: async () => { ed.enter(); await flush(); } };
}
/** Taramaları kurar: [desen] başına bir oda; ilki '0', ikincisi 'KILIT' katmanında */
async function two(kinds = ['ANSI31', 'ANSI31'], openDlg) {
  reset();
  const s = setup([rect(0, 0, 10, 10), rect(20, 0, 30, 10)], openDlg);
  for (const [i, k] of kinds.entries()) { setSysvar('HPNAME', k); s.ed.run('-HATCH'); s.ed.tool.onPoint([5 + 20 * i, 5]); await s.enter(); }
  const hs = hatches(s.doc).sort((a, b) => a.bbox[0] - b.bbox[0]); assert.equal(hs.length, 2);
  s.doc.addLayer('KILIT'); s.msgs.length = 0;
  return { ...s, ids: hs.map((h) => h.id), E: (i) => s.doc.items.get(hs[i].id).e };
}
const lock = (s, i) => { s.doc.items.get(s.ids[i]).e.layer = 'KILIT'; s.doc.layers.get('KILIT').locked = true; };

test('HATCH ve -HATCH aynı seçimde aynı alanı tarar: çizgilerle çevrili oda, kolon ada kalır', async () => {
  for (const sep of [0, 1]) for (const cmd of ['HATCH', '-HATCH']) {
    reset({ HPSEPARATE: sep });
    const s = setup([...room(0, 0, 10, 10), circ(5, 5, 2)]); s.selAll();
    s.ed.run(cmd); await flush(); await s.enter();
    near(hatches(s.doc).reduce((a, h) => a + hatchNetArea(h.e), 0), 100 - 4 * PI);
  }
});

test('-HATCH Nesne seç: dört çizgi odayı verir, geriaL kaldırır; kapanmayan çizgiler bildirilir', async () => {
  reset();
  const s = setup(room(0, 0, 10, 10));
  const pickAll = async (pts) => { s.ed.input('S'); await flush(); for (const p of pts) { s.ed.tool.onPoint(p); await flush(); } await s.enter(); };
  s.ed.run('-HATCH'); await pickAll([[5, 0], [10, 5], [5, 10], [0, 5]]);
  assert.match(s.prompts.at(-1)?.text ?? String(s.prompts.at(-1)), /1 sınır/);
  s.ed.input('U'); assert.match(String(s.prompts.at(-1)), /0 sınır/);
  await pickAll([[5, 0], [10, 5]]); assert.ok(s.msgs.some((m) => /kapalı bir alan oluşturmuyor/.test(m)));
  await pickAll([[5, 0], [10, 5], [5, 10], [0, 5]]); await s.enter();
  near(hatchNetArea(hatches(s.doc)[0].e), 100);
});

test('betikte -HATCH: çizgilerle seçim, geçerli ada/ilişki/açı ayarları; kullanıcının ayarlarını bozmaz', async () => {
  reset({ HPNAME: 'ANSI31', HPANG: 45, HPASSOC: 0, HPISLANDDETECTION: 1, HPSEPARATE: 1 });
  const w = world(); w.add(...room(0, 0, 10, 10), circ(5, 5, 2));
  await w.ev('(command "_.-HATCH" "_S" (ssget "X") "" "")');
  const [h] = w.ents('HATCH'); assert.equal(w.ents('HATCH').length, 1);
  near(hatchNetArea(h), 100 - 4 * PI); near(h.patternAngle, PI / 4); assert.equal(h.hatchStyle, 1); assert.equal(h.associativity, 0);
  assert.deepEqual(['HPANG', 'HPASSOC', 'HPISLANDDETECTION', 'HPSEPARATE'].map((k) => getSysvar(k)), [45, 0, 1, 1]);
  reset();
});

test('HATCHEDIT ön seçimle: Uygula\'dan sonra komut açık kalmaz; kilitli tarama atlandığı söylenir', async () => {
  const s = await two(undefined, async () => ({ kind: 'solid', pattern: 'SOLID', style: 1, assoc: true, originMode: 'current' }));
  lock(s, 1); s.selAll((e) => e.type === 'HATCH');
  s.ed.run('HATCHEDIT'); await flush();
  assert.equal(s.ed.tool, null);
  assert.equal(s.E(0).solidFill, 1); assert.equal(s.E(1).patternName, 'ANSI31');
  assert.match(s.msgs.at(-1), /1 tarama düzenlendi.*1 nesne kilitli katmanda/);
  s.ed.sel.clear(); s.ed.sel.add(s.ids[1]); s.ed.run('HATCHEDIT'); await flush();
  assert.equal(s.ed.tool, null); assert.equal(s.msgs.at(-1), '1 nesne kilitli katmanda');
});

test('orijin, sınır değiştirme ve palet komutları kilitli taramayı değiştirmez, atlananı söyler', async () => {
  const s = await two(); lock(s, 1); const b = JSON.stringify(s.E(1));
  s.selAll((e) => e.type === 'HATCH'); s.ed.run('HATCHSETORIGIN'); s.ed.tool.onPoint([3, 4]);
  assert.deepEqual(s.E(0)._hatchOrigin, { x: 3, y: 4 });
  assert.match(s.msgs.at(-1), /1 taramanın orijini değişti · 1 nesne kilitli katmanda/);
  assert.equal(applyPatternTo(s.ed, s.ids, 'ANSI37'), 1); assert.match(s.msgs.at(-1), /1 nesne kilitli katmanda/);
  assert.equal(applyPatternTo(s.ed, [s.ids[1]], 'ANSI37'), 0); assert.equal(s.msgs.at(-1), '1 nesne kilitli katmanda');
  s.ed.sel.clear(); s.ed.sel.add(s.ids[1]); s.ed.run('HATCHSETBOUNDARY'); assert.equal(s.ed.tool.ids, undefined); s.ed.cancel(true);
  assert.equal(JSON.stringify(s.E(1)), b);
});

test('HATCHSETORIGIN: dolu tarama atlanınca söylenir; HATCHSETBOUNDARY çoklu ön seçimde hangisi olduğunu sorar', async () => {
  const s = await two(['ANSI31', 'SOLID']);
  s.selAll((e) => e.type === 'HATCH'); s.ed.run('HATCHSETORIGIN'); s.ed.tool.onPoint([3, 4]);
  assert.match(s.msgs.at(-1), /1 taramanın orijini değişti · Dolu ve gradyan taramada/);
  s.selAll((e) => e.type === 'HATCH'); s.ed.run('HATCHSETBOUNDARY');
  assert.equal(s.ed.tool.ids, undefined); assert.match(String(s.prompts.at(-1)), /Tarama nesnesini seçin/); s.ed.cancel(true);
});

test('tarama iletişim kutusu: 0 ve eksi ölçek sessizce 1 olmaz', () => {
  const H = kur(); hatchDialog({ kind: 'pattern', patternName: 'ANSI31', angle: 30, scale: 2 });
  for (const v of ['0', '-3']) { yaz(alan(H.form, /^Ölçek/), v, 'input'); dugme(H.form, /^Tamam$/).click(); assert.equal(H.kapandi, false); assert.match(H.toasts.at(-1)[0], /Ölçek: Sıfırdan büyük/); }
  yaz(alan(H.form, /^Ölçek/), '0.5', 'input'); dugme(H.form, /^Tamam$/).click(); assert.equal(H.sonuc.scale, 0.5);
});

test('HPORIGIN, DELOBJ, VCREGIONTOL: boş bileşen 0 sayılmaz; gösterilen biçim geri yazılabilir', () => {
  for (const v of ['', ' ', ',', '5,', ',5', '12,5 3,4']) assert.throws(() => setSysvar('HPORIGIN', v), /iki sayı/, v);
  assert.deepEqual(setSysvar('HPORIGIN', '12,5; 3'), [12.5, 3]); assert.deepEqual(setSysvar('HPORIGIN', '1.5,-2'), [1.5, -2]); assert.deepEqual(setSysvar('HPORIGIN', [0, 0]), [0, 0]);
  for (const k of ['DELOBJ', 'VCREGIONTOL']) { const old = getSysvar(k); assert.throws(() => setSysvar(k, ' '), Error, k); assert.equal(getSysvar(k), old); }
  assert.equal(setSysvar('VCREGIONTOL', '0,01'), 0.01); setSysvar('VCREGIONTOL', 0);
});

test('BOUNDARY: ada ayarı değişince çözülemeyecek kadar kalabalıklaşan bölge eskisi gibi kalır, komut çökmez', () => {
  reset();
  const s = setup([rect(0, 0, 10, 10)]), tool = boundaryTool(s.ed);
  tool.onPoint([5, 5]);
  const id = s.doc.addEntities('y', [{ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: 1, y: 1 }, endPoint: { x: 2, y: 1 } }])[0];
  const it = s.doc.items.get(id) || [...s.doc.items.values()].at(-1), pts = [];
  for (let i = 0; i < 130000; i++) pts.push(1 + (i % 2), 1 + i * 1e-5);
  it.prims = [{ ...it.prims[0], t: 'pl', pts, closed: false }]; it.bbox = [1, 1, 2, 2.3];
  tool.onValue('A'); tool.finish(); tool.onValue('A');
  assert.equal([...s.doc.items.values()].filter((q) => q.e.type === 'LWPOLYLINE').length, 2);
});

test('AREA ön seçimle: alanı olmayan nesneler sessizce atlanmaz', () => {
  const s = setup([rect(0, 0, 10, 10), line(0, 0, 5, 5), line(1, 0, 5, 5)]); s.selAll(); s.ed.run('AREA');
  assert.match(s.msgs.at(-1), /^1 nesne — Alan: 100.*, 2 atlandı$/);
  s.selAll((e) => e.type === 'LWPOLYLINE'); s.ed.run('AREA'); assert.doesNotMatch(s.msgs.at(-1), /atlandı/);
});
