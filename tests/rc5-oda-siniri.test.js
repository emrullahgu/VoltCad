// Oda içine tıklama: linye, sembol, kumanda hattı ve kapı kanadı oda sınırı sayılmaz (rc.5'te örnek projede salon 24,1 yerine 17,84 m² çıkıyordu).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { decodeVcad } from '../src/vcadfile.js';
import { CadDocument } from '../src/document.js';
import { registry } from '../src/ext-api.js';
import { bulgePolyInfo } from '../src/measuregeom.js';
import { ROOMS } from '../tools/ornek-proje.mjs';
import { Editor } from '../src/editor.js';
import '../src/ext/gaptol.js';

const sample = () => { const doc = new CadDocument(); doc.loadNative(decodeVcad(new Uint8Array(fs.readFileSync(new URL('../public/ornekler/ornek-proje.vcad', import.meta.url)))).obj, 'x.vcad'); return doc; };
const pick = (doc, p, kind = 'light', view = null) => {
  const msgs = [], ring = registry.ringFinder({ doc, app: { message: (m) => msgs.push(m) }, r: { viewRect: () => view || doc.extents(false) } }, p, kind);
  return { ring, msgs, A: ring ? bulgePolyInfo(ring.bv, true).area / 1e6 : null };
};
const mk = (entities, blocks = []) => { const d = new CadDocument(); d.load({ layers: [], blocks, entities, header: { INSUNITS: 4 } }, 't'); return d; };
const L = (a, b, c, d, layer = '0', x = {}) => ({ type: 'LINE', layer, colorIndex: 256, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 }, ...x });
const box = (a, b, c, d, layer = '0') => [L(a, b, c, b, layer), L(c, b, c, d, layer), L(c, d, a, d, layer), L(a, d, a, b, layer)];
const areaOf = ([a, b, c, d]) => (c - a) * (d - b) / 1e6;
const grid = ([a, b, c, d], n = 7, m = 6) => Array.from({ length: n * m }, (_, i) => [a + (c - a) * ((i % n) + 0.37) / n, b + (d - b) * (Math.floor(i / n) + 0.41) / m]);

test('örnek proje: her odada her tıklama noktası etiketteki alanı verir, uyarı yok', () => {
  const doc = sample();
  for (const r of ROOMS) for (const p of [...grid(r.box), [r.box[0] + 15, r.box[1] + 15]]) for (const kind of ['light', 'area']) {
    const { A, msgs } = pick(doc, p, kind);
    assert.ok(A != null && Math.abs(A - areaOf(r.box)) < 0.005, `${r.n} ${p}: ${A} ≠ ${areaOf(r.box)}`);
    assert.deepEqual(msgs, [], `${r.n} ${p}`);
  }
});

test('oda modeli (ODA) silinmiş örnek projede de duvar ve kapı eşiğinden aynı oda bulunur', () => {
  const doc = sample();
  for (const it of [...doc.items.values()]) if (it.e._room) doc.removeIds ? doc.removeIds('x', [it.id]) : doc.commit('x', [{ id: it.id, before: it.e, after: null }]);
  assert.ok(![...doc.items.values()].some((it) => it.e._room));
  for (const r of ROOMS) for (const p of grid(r.box, 6, 4)) {
    const { A, ring } = pick(doc, p), d = A - areaOf(r.box);
    assert.ok(d > -0.005 && d < 0.46, `${r.n} ${p}: ${A} ≠ ${areaOf(r.box)}`); // öbür yandan açılan kapıların duvar içi payı (0,1 m × kapı genişliği)
    assert.equal(ring.warn, undefined);
  }
});

test('0 katmanında çizgiyle çizilmiş sade oda aynen bulunur; ortasından geçen linye alanı bölmez', () => {
  const room = box(0, 0, 5000, 4000);
  assert.equal(pick(mk(room), [1000, 1000]).A, 20);
  const wired = mk([...room, L(2500, 0, 2500, 4000, 'E-LINYE'), L(0, 2000, 5000, 2000, '0', { _circuit: 'DP-1/1' }), L(0, 0, 5000, 4000, 'plan|E-AYD-KUMANDA')]);
  for (const p of grid([0, 0, 5000, 4000])) { const { A, msgs } = pick(wired, p); assert.equal(A, 20, String(p)); assert.deepEqual(msgs, []); }
});

test('HATCH AutoCAD gibi kalır: linye tarama sınırıdır', () => {
  const doc = mk([...box(0, 0, 5000, 4000), L(2500, 0, 2500, 4000, 'E-LINYE')]);
  assert.equal(pick(doc, [1000, 1000], 'hatch').A, 10);
});

test('duvarı elektrik katmanında çizilmiş oda bulunur ama uyarıyla', () => {
  const r = pick(mk(box(0, 0, 5000, 4000, 'E-PRIZ')), [1000, 1000]);
  assert.equal(r.A, 20);
  assert.match(r.ring.warn, /E-PRIZ/);
  assert.match(r.msgs.at(-1), /duvar olmayabilir/);
});

test('kuşkulu sınır sessiz geçmez: tanınmayan elektrik katmanı ve bitişik mobilya bloğu söylenir', () => {
  const a = pick(mk([...box(0, 0, 5000, 4000), L(2500, 0, 2500, 4000, 'EL-CABLE')]), [1000, 1000]);
  assert.equal(a.A, 10);
  assert.match(a.ring.warn, /EL-CABLE/);
  const ins = { type: 'INSERT', layer: '0', colorIndex: 256, name: 'DOLAP', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 };
  const b = pick(mk([...box(0, 0, 5000, 4000), ins], [{ name: 'DOLAP', basePoint: { x: 0, y: 0, z: 0 }, entities: box(0, 0, 600, 2000) }]), [3000, 1000]);
  assert.match(b.ring.warn, /DOLAP/);
});

/** 5×4 m oda; alt duvarda 1000–1900 açıklığı, ardında 5×2 m ikinci oda */
const twoRooms = (door) => mk([L(0, 0, 1000, 0), L(1900, 0, 5000, 0), L(5000, 0, 5000, 4000), L(5000, 4000, 0, 4000), L(0, 4000, 0, 0), L(0, 0, 0, -2000), L(0, -2000, 5000, -2000), L(5000, -2000, 5000, 0), ...door.ents], door.blocks || []);
const doorBlock = (ents) => ({ ents: [{ type: 'INSERT', layer: '0', colorIndex: 256, name: 'KAPI_90', insertionPoint: { x: 1000, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }], blocks: [{ name: 'KAPI_90', basePoint: { x: 0, y: 0, z: 0 }, entities: ents }] });
const ARC = { type: 'ARC', layer: '0', colorIndex: 256, center: { x: 0, y: 0, z: 0 }, radius: 900, startAngle: 0, endAngle: Math.PI / 2 };

test('açık kapı bloğu: kanadın süpürdüğü alan odada kalır, iki oda birleşmez', () => {
  const doc = twoRooms(doorBlock([ARC, L(0, 0, 0, 900)]));
  for (const p of [[3000, 2000], [1200, 200], [1700, 800]]) assert.equal(pick(doc, p).A, 20, String(p));
  assert.equal(pick(doc, [3000, -1000]).A, 10);
});

test('kanadı anlaşılmayan kapı eski gibi sınırdır ve söylenir', () => {
  const r = pick(twoRooms(doorBlock([ARC, L(0, 0, 0, 900), L(0, 0, 900, 0)])), [3000, 2000]);
  assert.ok(Math.abs(r.A - (20 - Math.PI * 0.81 / 4)) < 1e-3, String(r.A));
  assert.match(r.ring.warn, /KAPI_90/);
  const open = pick(twoRooms(doorBlock([ARC])), [3000, 2000]); // kanat çizilmemiş: açıklık kapanmaz, iki oda birleşir
  assert.equal(open.A, 30);
  assert.match(open.ring.warn, /KAPI_90/);
});

test('kapısız açıklık: eskisi gibi iki oda tek alan olur (HPGAPTOL verilmedikçe)', () => {
  assert.equal(pick(twoRooms({ ents: [] }), [3000, 2000]).A, 30);
});

test('yıldırım koruma katmanı ve kablo tavası oda sınırı değildir', () => {
  const doc = mk([...box(0, 0, 5000, 4000), L(2500, 0, 2500, 4000, 'YK-KORUNMAYAN'), L(0, 2000, 5000, 2000, 'TAVA', { _tray: { w: 200, h: 60 } })]);
  for (const p of grid([0, 0, 5000, 4000])) { const { A, msgs } = pick(doc, p); assert.equal(A, 20, String(p)); assert.deepEqual(msgs, []); }
});

test('odası elektrik katmanında çizilmiş, dışında çerçeve olan çizimde çerçevenin alanı sessiz dönmez', () => {
  const frame = box(-20000, -20000, 30000, 20000);
  assert.match(pick(mk([...frame, ...box(0, 0, 5000, 4000, 'E-PRIZ')]), [1000, 1000]).ring.warn, /E-PRIZ/);
  assert.match(pick(mk([...frame, ...box(0, 0, 5000, 4000).slice(1), L(0, 0, 5000, 0, 'E-PRIZ')]), [1000, 1000]).ring.warn, /E-PRIZ/);
  assert.equal(pick(mk([...frame, ...box(0, 0, 5000, 4000), L(2500, 0, 2500, 4000, 'E-LINYE')]), [1000, 1000]).ring.warn, undefined); // odayı bölen linye: uyarı yok
});

test('blok olmayan ya da plan bloğunun içindeki kapı kanadı sınırsa söylenir; yuvarlak duvar söylenmez', () => {
  const at = (e) => ({ ...e, center: { x: 1000, y: 0, z: 0 } });
  const loose = [at(ARC), L(1000, 0, 1000, 900)], plan = twoRooms({ ents: loose });
  const xref = mk([{ type: 'INSERT', layer: '0', colorIndex: 256, name: 'PLAN', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }], [{ name: 'PLAN', basePoint: { x: 0, y: 0, z: 0 }, entities: [...plan.items.values()].map((it) => it.e) }]);
  for (const d of [plan, xref]) { const r = pick(d, [3000, 2000]); assert.ok(r.A < 20 && r.A > 19); assert.match(r.ring.warn, /kapı kanadı/); }
  const apse = mk([...box(0, 0, 5000, 4000).filter((_, i) => i !== 2), { type: 'ARC', layer: '0', colorIndex: 256, center: { x: 2500, y: 4000, z: 0 }, radius: 2500, startAngle: 0, endAngle: Math.PI }]);
  const r = pick(apse, [1000, 1000]);
  assert.ok(Math.abs(r.A - (20 + Math.PI * 6.25 / 2)) < 1e-3, String(r.A));
  assert.equal(r.ring.warn, undefined);
});

test('AYDINLATMA aracı: orta noktada da duvar dibinde de penceresine odanın alanı gider; uyarı pencereye taşınır', () => {
  const run = (doc, p) => {
    let ring = null;
    const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 0.08, cx: 0, cy: 0 }, viewRect: () => doc.extents(false), toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {} };
    const ed = new Editor({ renderer, doc, message() {}, prompt() {}, onTool() {}, lightDialog: (r) => { ring = r; } });
    ed.run('light');
    ed.tool.onPoint(p);
    let A = 0; for (let i = 0; i < ring.length; i += 2) { const j = (i + 2) % ring.length; A += ring[i] * ring[j + 1] - ring[j] * ring[i + 1]; }
    return { A: Math.abs(A) / 2e6, ring };
  };
  const doc = sample();
  for (const r of ROOMS) for (const p of [[(r.box[0] + r.box[2]) / 2 + 37, (r.box[1] + r.box[3]) / 2 + 23], [r.box[0] + 30, r.box[1] + 700], [r.box[2] - 20, r.box[3] - 600]]) assert.ok(Math.abs(run(doc, p).A - areaOf(r.box)) < 0.005, `${r.n} ${p}`);
  assert.match(run(mk(box(0, 0, 5000, 4000, 'E-PRIZ')), [1000, 1000]).ring.warn, /E-PRIZ/);
  // hesap yüzeyinin kapalı çizgisinin dibine tıklamak onu oda saydırmaz
  const surf = { type: 'LWPOLYLINE', layer: 'E-AYD-HESAP', colorIndex: 256, flag: 1, constantWidth: 0, _calcsurf: {}, vertices: [[500, 500], [4500, 500], [4500, 3500], [500, 3500]].map(([x, y]) => ({ x, y, bulge: 0 })) };
  for (const p of [[510, 2000], [490, 2000]]) assert.equal(run(mk([...box(0, 0, 5000, 4000), surf]), p).A, 20, String(p));
  assert.equal(run(mk([surf]), [490, 2000]).A, 12); // tek başınaysa seçilen çizgi yine kullanılır
});
