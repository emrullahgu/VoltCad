// IFC4 dışa aktarma sınamaları için KURGUSAL örnek çizim (birim mm): iki oda, armatürler, priz, anahtar, pano + cetvel,
// linye güzergâhı, tava, VSOLID, tek hat sembolü (atlanmalı), kapalı katmanda armatür (atlanmalı).
import { CadDocument } from '../src/document.js';
import { examplePanel } from '../src/panel.js';
import { makeSolidEntity } from '../src/kernel3d/api.js';
import { box } from '../src/kernel3d/mesh.js';

const att = (tag, text) => ({ type: 'ATTRIB', tag, text, layer: 'E', startPoint: { x: 0, y: 0 }, flags: 0 });
export const ins = (name, x, y, attrs = {}, extra = {}) => ({
  type: 'INSERT', name, layer: 'E-AYDINLATMA', insertionPoint: { x, y, z: 0 }, rotation: 0, xScale: 300, yScale: 300,
  attribs: Object.entries(attrs).map(([k, v]) => att(k, v)), ...extra,
});

export function fixtureDoc() {
  const doc = new CadDocument();
  doc.units = 4;
  doc.uid = 'ornekbelge0000000000000001';
  doc.addLayer?.('KAPALI', '#ffffff');
  doc.layers.get('KAPALI').off = true;
  doc.addEntities('örnek', [
    ins('VC_ARMATUR_PANEL', 1000, 1000, { PANO: 'TP-1', DEVRE: '1', GUC: '36', DT: '-E1' }, { catalogId: 'GEN-LUM-001' }),
    ins('VC_ARMATUR_PANEL', 3000, 1000, { PANO: 'TP-1', DEVRE: '1', GUC: '36', DT: '-E2' }),
    ins('VC_SPOT', 2000, 2000, { PANO: 'TP-1', DEVRE: '1', GUC: '10' }, { _illum: { t: 'SPOT-A', z: 2.6 } }),
    ins('VC_DIN_ARMATUR', 6000, 1000, { PANO: 'TP-1', DEVRE: '1', GUC: '8' }, { _state: 'Acil' }),
    ins('VC_PRIZ_CIFT', 500, 100, { PANO: 'TP-1', DEVRE: '2', GUC: '300' }, { layer: 'E-PRIZ' }),
    ins('VC_DATA', 800, 100, {}, { layer: 'E-ZAYIF-AKIM' }),
    ins('VC_ANAHTAR_VAVIEN', 100, 500, {}, { rotation: Math.PI / 2 }),
    ins('VC_TALI_PANO', 50, 50, { PANO: 'TP-1' }, { layer: 'E-PANO' }),
    ins('VC_MCB', 9000, 9000, {}, { layer: 'E-TEK-HAT' }),
    ins('VC_ARMATUR_PANEL', 1500, 1500, {}, { layer: 'KAPALI' }),
    ins('MOBILYA_MASA', 2500, 2500, {}, { layer: '0' }),
    { type: 'LWPOLYLINE', layer: 'E-LINYE', flag: 0, vertices: [{ x: 50, y: 50 }, { x: 1000, y: 50 }, { x: 1000, y: 1000 }], _circuit: 'TP-1/1' },
    { type: 'LWPOLYLINE', layer: 'E-LINYE', flag: 0, vertices: [{ x: 50, y: 50 }, { x: 500, y: 100 }], _circuit: 'TP-1/2' },
    { type: 'LINE', layer: 'E-TAVA', startPoint: { x: 0, y: 2000, z: 2800 }, endPoint: { x: 5000, y: 2000, z: 2800 }, _tray: { w: 300, h: 60, kind: 'tava', name: 'T1' } },
    { type: 'LWPOLYLINE', layer: 'E-TAVA', flag: 0, vertices: [{ x: 5000, y: 2000 }, { x: 5000, y: 6000 }], _tray: { w: 200, h: 100, kind: 'merdiven', name: 'M1' } },
    { type: 'LWPOLYLINE', layer: 'E-AYD-ODA', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }], _room: { n: 'Ofis A', H: 3 } },
    { type: 'LWPOLYLINE', layer: 'E-AYD-ODA', flag: 1, vertices: [{ x: 4000, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 2000 }, { x: 6000, y: 2000 }, { x: 6000, y: 4000 }, { x: 4000, y: 4000 }], _room: { n: 'Toplantı', H: 2.8, mf: 0.75 } },
    makeSolidEntity(box(10000, 0, 0, 10500, 400, 1200), { layer: 'E-KATI' }, { op: 'import' }),
  ]);
  return doc;
}

export function fixtureProject() {
  const pn = examplePanel();
  pn.name = 'TP-1';
  pn.mainIn = 40;
  pn.circuits[0].catalogId = 'GEN-MCB-B6';
  const child = examplePanel();
  child.name = 'TP-1A';
  child.parent = 'TP-1';
  child.circuits = child.circuits.slice(0, 1);
  return { list: [pn, child] };
}

export const runSteps = (it) => { for (;;) { const r = it.next(); if (r.done) return r.value; } };
