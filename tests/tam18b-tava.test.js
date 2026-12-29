// GPT tam denetim 18, bulgu 7: güzergâhı bulunamayan kablo doluluğu yeşil göstermez.
// Elle: Ø40 kablo π·40²/4 = 1256,64 mm²; tava 100×50 = 5000 mm² → tek kablo %25,13, iki kablo %50,27 (sınır %50).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, setAttr } from '../src/electrical.js';
import { examplePanel } from '../src/panel.js';
import { registry, setHost, getHost } from '../src/ext-api.js';
import { normSettings } from '../src/tray3d.js';
import { computeFill, trayView3dProvider } from '../src/ext/sweeptray.js';
import { trayFindings } from '../src/rules/tray3d.js';

function ornek(ucY, capi = 40) {
  const doc = new CadDocument();
  const ins = (name, x, y, attrs) => {
    ensureSymbolBlock(doc, name); ensureAttdefs(doc, name);
    const e = { type: 'INSERT', layer: 'E', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 300, yScale: 300, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1 };
    for (const [k, v] of Object.entries(attrs)) setAttr(doc, e, k, v);
    return e;
  };
  const tava = { _tray: { w: 100, h: 50, kind: 'tava', name: 'T' } };
  const ids = doc.addEntities('x', [
    { type: 'LWPOLYLINE', layer: 'T', elevation: 0, flag: 0, vertices: [{ x: 0, y: 0 }, { x: 5000, y: 0 }, { x: 10000, y: 0 }], ...tava },
    { type: 'LINE', layer: 'T', startPoint: { x: 5000, y: 0, z: 0 }, endPoint: { x: 5000, y: 3000, z: 0 }, ...tava },
    ins('VC_TALI_PANO', 0, 0, { PANO: 'A' }),
    ins('VC_PRIZ_TOPRAKLI', 10000, 0, { PANO: 'A', DEVRE: '1', GUC: '300' }),
    ins('VC_PRIZ_TOPRAKLI', 5000, ucY, { PANO: 'A', DEVRE: '2', GUC: '300' }),
  ]);
  const p = examplePanel();
  const project = { list: [{ ...p, name: 'A', circuits: p.circuits.slice(0, 2).map((r, i) => ({ ...r, no: String(i + 1), n: 1 })) }], cur: 0 };
  doc._tray3d = { settings: normSettings({ maxDrop: 15 }), sel: { 'A/1': { on: true, od: capi }, 'A/2': { on: true, od: capi } }, unitMm: 1 };
  return { doc, ids, project };
}
const renk = (doc, id) => { const c = []; trayView3dProvider.entity(doc.items.get(id).e, { doc, col: 'katman', triArray: (x) => c.push(x), edge() {}, m: null, zOff: 0 }); return c[0]; };
const pencere = async ({ doc, project }) => {
  const eski = getHost();
  const h = (tag, attrs, ...kids) => ({ tag, attrs, kids: kids.flat(Infinity), append(...k) { this.kids.push(...k); }, replaceChildren(...k) { this.kids = k; } });
  const metin = (n) => (n == null || n === '' ? '' : typeof n === 'object' ? n.kids.map(metin).join(' ') : String(n));
  const f = h('form', {});
  setHost({ h, doc, modelDoc: doc, project: () => project, openDlg: (fn) => fn(f, () => {}, () => {}), editor: { doc, sel: new Set() }, toast() {} });
  try { registry.actions.trayFill({ doc, sel: new Set() }); return metin(f); } finally { setHost(eski); }
};

test('iki kablo da tavadan geçer: %50,27 > %50 aşım', () => {
  const R = ornek(3000), A = computeFill(R.doc, R.project, { unitMm: 1 });
  assert.ok(Math.abs(Math.max(...A.fills.map((f) => f.fill)) - 0.50265) < 1e-4);
  assert.equal(A.segFill.get(R.ids[0]).status, 'over');
  assert.ok(!trayFindings(R.doc, R.project).some((f) => f.severity === 'unchecked'));
});

test('A/2 tavaya bağlanamaz: kalan %25,13 alt sınırdır, onaylanmaz; pencere, renk ve bulgu kabloyu adıyla verir', async () => {
  const R = ornek(25000), A = computeFill(R.doc, R.project, { unitMm: 1 });
  assert.ok(A.fills.length && A.fills.every((f) => Math.abs(f.fill - 0.25133) < 1e-4 && f.status === 'unk'));
  assert.equal(renk(R.doc, R.ids[0]), 0x95a5a6);
  assert.equal(renk(R.doc, R.ids[1]), 0x95a5a6, 'üzerinde kablo görünmeyen dal da denetlenmedi');
  const B = trayFindings(R.doc, R.project).filter((f) => f.code === 'TAVA.DOLULUK');
  assert.equal(B.length, 1); assert.equal(B[0].severity, 'unchecked'); assert.match(B[0].message, /A\/2/);
  const m = await pencere(R);
  assert.match(m, /güzergâhı bulunamayan kablo: A\/2/); assert.match(m, /kontrol edilemedi \(≥ %25,1\)/);
});

test('güzergâhsız kablo bilinen aşımı ve uyarıyı gizlemez', () => {
  // Ø60: 2827,4 / 5000 = %56,5 > %50; Ø52: 2123,7 / 5000 = %42,5 > %40 uyarı eşiği
  let R = ornek(25000, 60), A = computeFill(R.doc, R.project, { unitMm: 1 });
  assert.ok(A.fills.every((f) => f.status === 'over'));
  R = ornek(25000, 52);
  assert.ok(trayFindings(R.doc, R.project).some((f) => f.code === 'TAVA.DOLULUK.ESIK' && /42,5/.test(f.message)));
});
