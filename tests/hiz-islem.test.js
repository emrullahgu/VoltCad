// Büyük işte yinelenen iş: süre değil işlem sayısı sınanır (docs/features/perf.md "Büyük proje"). Her sınama düzeltmeden önce başarısızdı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localeNum, fmtNum } from '../src/i18n.js';
import { circuitOfRoute, routeLengths, syncPanel, drawingSnap, ensureAttdefs, setAttr, LINYE_LAYER } from '../src/electrical.js';
import { dimensionProject, dimensionCsv } from '../src/net/dimension.js';
import { auditInstallation } from '../src/autocircuit.js';
import { newPanel } from '../src/panel.js';
import { sampleDoc, symbol, put } from '../src/samples/common.js';

function rng(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
/** f() sürerken seçenekli toLocaleString çağrısı ve kurulan Intl.NumberFormat sayısı */
function formatters(f) {
  const old = Number.prototype.toLocaleString, NF = Intl.NumberFormat; let n = 0;
  Number.prototype.toLocaleString = function toLocaleString(...a) { if (a[1]) n++; return old.apply(this, a); }; // eslint-disable-line no-extend-native
  Intl.NumberFormat = new Proxy(NF, { construct(T, a) { n++; return new T(...a); } });
  try { f(); } finally { Number.prototype.toLocaleString = old; Intl.NumberFormat = NF; } // eslint-disable-line no-extend-native
  return n;
}
const circuit = (i) => ({ no: String(i), desc: 'Priz ' + i, kind: 'priz', phase: 'L' + (1 + (i % 3)), P: 1.2, cos: 0.95, L: 20 + (i % 9), cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A' });
const panels = (np, nc) => Array.from({ length: np }, (_, p) => ({ ...newPanel(), name: 'TP-' + p, supply: 'trafo', method: 'C', Icn: 10, mainRcd: null, Ze: '', feeder: { cable: 'NYY 5x25', L: 25, S: 25, mat: 'Cu' }, circuits: Array.from({ length: nc }, (_, i) => circuit(i + 1)) }));

test('localeNum: seçenekli toLocaleString ile aynı yazı (bütün diller, gruplama kipleri)', () => {
  const r = rng(5), vals = [0, -0, 1, -1.005, 0.0004, 999.9995, 1234, 1234.5, 12345.678, 999999, 1e21, 1e-9];
  for (let i = 0; i < 60; i++) vals.push((r() - 0.5) * 10 ** (r() * 9 - 2));
  for (const loc of ['tr-TR', 'en-US', 'de-DE', 'fr-FR', 'es-ES', 'pl-PL', 'pt-PT', 'ru-RU', 'ar-EG', 'it-IT', 'nl-NL', 'de-CH']) for (const d of [0, 1, 2, 3, 4]) for (const g of [undefined, true, false]) for (const v of vals) {
    const w = Math.abs(v) < 0.5 / 10 ** d ? 0 : v; // sıfıra yuvarlanan eksi değer "-0" yazılmaz (rc.8 deneme, arazi-8)
    assert.equal(localeNum(v, loc, d, g), w.toLocaleString(loc, { maximumFractionDigits: d, useGrouping: g }), `${loc} ${d} ${g} ${v}`);
    if (g === undefined) assert.equal(localeNum(v, loc, d), w.toLocaleString(loc, { minimumFractionDigits: 0, maximumFractionDigits: d }));
  }
});

test('sayı yazımı: biçimleyici sayısı devre sayısıyla büyümez', () => {
  assert.ok(formatters(() => { for (let i = 0; i < 500; i++) fmtNum(i / 7, 2, { group: true }); }) <= 1, 'fmtNum');
  const src = { SkQ: 250, Sr: 1000, uk: 6, Pk: 10, Ur: 400, c: 1.1 };
  const run = (np) => formatters(() => { const R = dimensionProject({ list: panels(np, 10), source: src }); assert.equal(R.rows.length >= np * 10, true); dimensionCsv(R); });
  run(1);
  const small = run(1), big = run(4);
  assert.ok(big <= small + 5 && big < 40, `1 pano ${small}, 4 pano ${big}`);
});

/** Eski arama: bütün etiketler × bütün parçalar */
function nearest(labels, v) {
  let best = null, bd = Infinity;
  for (const p of labels) for (let i = 1; i < v.length; i++) {
    const ax = v[i - 1].x, ay = v[i - 1].y, dx = v[i].x - ax, dy = v[i].y - ay, L = dx * dx + dy * dy;
    const u = L ? Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / L)) : 0, d = Math.hypot(ax + dx * u - p.x, ay + dy * u - p.y);
    if (d < bd) { bd = d; best = p; }
  }
  return best && bd <= best.h * 1.5 ? best.key : null;
}
test('circuitOfRoute: DXF / DWG çiziminde uzak etiketler için parçalara bakılmaz, sonuç aynıdır', () => {
  const r = rng(11);
  for (const [size, base] of [[1000, 0], [40, 4.5e6]]) { // ikincisi harita koordinatı, birbirine yakın etiketler
    const labels = Array.from({ length: 400 }, (_, i) => ({ key: 'P/' + i, x: base + r() * size, y: base + r() * size, h: 0.2 + r() * 6 }));
    let reads = 0, found = 0;
    for (let k = 0; k < 200; k++) {
      const pts = [[base + r() * size, base + r() * size]]; for (let i = 0; i < 8; i++) { const p = pts.at(-1); pts.push(i & 1 ? [p[0], p[1] + (r() - 0.5) * size / 20] : [p[0] + (r() - 0.5) * size / 20, p[1]]); }
      const v = pts.map(([x, y]) => ({ get x() { reads++; return x; }, y }));
      const e = { type: 'LWPOLYLINE', layer: LINYE_LAYER, vertices: v }, got = circuitOfRoute(null, e, labels);
      assert.equal(got, nearest(labels, pts.map(([x, y]) => ({ x, y })))); if (got) found++;
    }
    assert.ok(found > 20 && found <= 200, `eşleşen ${found}`);
    if (size === 1000) assert.ok(reads < (200 * 400 * 8 * 2) / 5, `köşe okuma ${reads}`);
  }
  assert.equal(circuitOfRoute(null, { layer: LINYE_LAYER, vertices: [] }, [{ key: 'a/1', x: 0, y: 0, h: 1 }]), null);
});

/** np panolu plan: her devrede iki priz ve etiketli güzergâh; _circuit yok (DXF'ten okunmuş gibi) */
function plan(np, nc) {
  const doc = sampleDoc('p.vcad', 4, [[LINYE_LAYER, '#f00'], ['E-PRIZ', '#fff']]);
  for (let p = 0; p < np; p++) for (let c = 1; c <= nc; c++) {
    const x = p * 20000 + c * 900, y = c * 700;
    for (const k of [0, 1]) { const e = symbol(doc, 'VC_PRIZ_TOPRAKLI', 'E-PRIZ', x + k * 400, y, 200); ensureAttdefs(doc, e.name); for (const [t, v] of [['PANO', 'TP-' + p], ['DEVRE', String(c)], ['GUC', '300']]) setAttr(doc, e, t, v); put(doc, [e]); }
    put(doc, [{ type: 'LWPOLYLINE', layer: LINYE_LAYER, colorIndex: 256, flag: 0, vertices: [{ x, y: 0, bulge: 0 }, { x, y, bulge: 0 }, { x: x + 400, y, bulge: 0 }] },
      { type: 'TEXT', layer: LINYE_LAYER, colorIndex: 256, text: `TP-${p}/${c}`, startPoint: { x: x + 50, y: y + 40 }, textHeight: 60, rotation: 0, xScale: 1, halign: 0, valign: 0 }]);
  }
  return doc;
}
test('syncPanel: çok panoda çizim bir kez taranır; cetvel tek tek güncellemeyle aynıdır', () => {
  const doc = plan(5, 6), names = panels(5, 0).map((p) => p.name), a = panels(5, 0), b = panels(5, 0);
  const one = a.map((p) => syncPanel(p, doc, 0.001, { autoPhase: true, panels: names }));
  const snap = drawingSnap(doc, names), get = doc.items.get; let reads = 0;
  doc.items.get = function (id) { reads++; return get.call(this, id); };
  const many = b.map((p) => syncPanel(p, doc, 0.001, { autoPhase: true, snap }));
  delete doc.items.get;
  assert.equal(reads, 0);
  assert.deepEqual(many, one); assert.deepEqual(b, a);
  assert.equal(b[2].circuits.length, 6); assert.equal(b[2].circuits[0].P, 0.6);
  assert.equal(b[2].circuits[2].L, 2.5, '3. devre: 2100 + 400 mm = 2,5 m'); // elle: 3·700 + 400 = 2500 mm
  assert.equal(routeLengths(doc, names).get('TP-1/2'), 1800); // 2·700 + 400
  assert.equal(auditInstallation(doc, { list: b }, { unitM: 0.001 }).unsynced.length, 0);
});
