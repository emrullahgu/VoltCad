// Bağlantı grafiği testleri için ortak çok panolu proje fikstürü (tests/netgraph.test.js, tests/impact-ext.test.js)
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, setAttr, LINYE_LAYER } from '../src/electrical.js';
import { newPanel } from '../src/panel.js';

const PRIZ = 'VC_PRIZ_TOPRAKLI', SPOT = 'VC_SPOT', PANO = 'VC_TALI_PANO';

export function panel(name, parent, circuits) {
  const p = newPanel();
  p.name = name; if (parent) p.parent = parent;
  p.circuits = circuits.map(([no, P, desc = '']) => ({ no, desc, kind: 'priz', phase: 'L1', P, cos: 0.9, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16, rcd: true, rcdIdn: 30 }));
  return p;
}

/**
 * Proje: şebeke + 630 kVA trafo → ADP → TP-1 → TP-2; TP-X (üst pano "YOK" projede yok); LA ↔ LB döngü.
 * Çizim: TP-1/1 üç spot (100 W), TP-1/2 iki priz (300 W) + özniteliksiz priz güzergâh üzerinde (devre çıkarılır),
 * TP-2/1 2'li dizi priz (2 × 200 W) + etiket yazısıyla ilişkilenen güzergâh, TP-2/9 cetvelde olmayan devre (500 W),
 * projede olmayan pano, sahipsiz priz, TP-X/1 priz, sürücü çakışması (TP-1/1 güzergâhına bağlanan TP-2/1 prizi),
 * TP-1 panosundan çıkan etiketsiz güzergâh.
 */
export function fixture() {
  const doc = new CadDocument();
  for (const n of [PRIZ, SPOT, PANO]) { ensureSymbolBlock(doc, n); ensureAttdefs(doc, n); }
  if (!doc.layers.has(LINYE_LAYER)) doc.addLayer(LINYE_LAYER, '#ff5050');
  const ins = (name, x, y, attrs = null, extra = {}) => {
    const e = { type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 100, yScale: 100, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1, ...extra };
    if (attrs) for (const [k, v] of Object.entries(attrs)) setAttr(doc, e, k, v);
    return e;
  };
  const route = (pts, circuit = null) => ({ type: 'LWPOLYLINE', layer: LINYE_LAYER, colorIndex: 256, flag: 0, ...(circuit ? { _circuit: circuit } : {}), vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })) });
  const E = {
    pTP1: ins(PANO, 0, 0, { PANO: 'TP-1' }),
    pTP2: ins(PANO, 0, 5000, { PANO: 'TP-2' }),
    pYok: ins(PANO, 9000, 0, { PANO: 'HAYALET' }),
    s1: ins(SPOT, 1000, 0, { PANO: 'TP-1', DEVRE: '1', GUC: 100 }),
    s2: ins(SPOT, 2000, 0, { PANO: 'TP-1', DEVRE: '1', GUC: 100 }),
    s3: ins(SPOT, 3000, 0, { PANO: 'TP-1', DEVRE: '1', GUC: '100' }),
    r11: route([[0, 0], [1000, 0], [2000, 0], [3000, 0]], 'TP-1/1'),
    q1: ins(PRIZ, 0, -1000, { PANO: 'TP-1', DEVRE: '2', GUC: 300 }),
    q2: ins(PRIZ, 0, -2000, { PANO: 'TP-1', DEVRE: '2', GUC: 300 }),
    q3: ins(PRIZ, 0, -3000), // özniteliksiz, TP-1/2 güzergâhı üzerinde
    r12: route([[0, 0], [0, -1000], [0, -2000], [0, -3000]], 'TP-1/2'),
    t1: ins(PRIZ, 1000, 5000, { PANO: 'TP-2', DEVRE: '1', GUC: '200' }, { columnCount: 2 }),
    r21: route([[0, 5000], [1000, 5000]]), // DXF'ten okunmuş gibi: _circuit yok, etiket yazısıyla
    l21: { type: 'TEXT', layer: LINYE_LAYER, colorIndex: 256, text: 'TP-2/1  NYM 3x2,5', startPoint: { x: 500, y: 5040 }, endPoint: { x: 500, y: 5040 }, textHeight: 50, rotation: 0, halign: 1, valign: 0 },
    t9: ins(PRIZ, 2000, 5000, { PANO: 'TP-2', DEVRE: '9', GUC: 500 }),
    conflictRoute: route([[3000, 0], [4000, 0]]),
    conflictSym: ins(PRIZ, 4000, 0, { PANO: 'TP-2', DEVRE: '1', GUC: 100 }),
    ghost: ins(PRIZ, 8000, 8000, { PANO: 'YOKPANO', DEVRE: '1', GUC: 50 }),
    orphan: ins(PRIZ, 9000, 9000),
    tx: ins(PRIZ, 7000, 7000, { PANO: 'TP-X', DEVRE: '1', GUC: 1000 }),
    bare: route([[0, 0], [-1000, 0]]), // TP-1'den çıkan etiketsiz güzergâh
  };
  const keys = Object.keys(E);
  const ids = doc.addEntities('fikstür', Object.values(E));
  const id = Object.fromEntries(keys.map((k, i) => [k, ids[i]]));
  const ent = (k) => doc.items.get(id[k]).e;
  const list = [
    panel('ADP', null, [['1', 2, 'Kazan dairesi'], ['2', 0]]),
    panel('TP-1', 'ADP', [['1', 0.3], ['2', 0.6]]),
    panel('TP-2', 'TP-1', [['1', 0.4]]),
    panel('TP-X', 'YOK', [['1', 1]]),
    panel('LA', 'LB', [['1', 1]]),
    panel('LB', 'LA', []),
  ];
  const project = { list, source: { SkQ: 500, Sr: 630, uk: 6, Pk: 6.5, Ur: 400, c: 1.1 } };
  return { doc, id, ent, project, list };
}
