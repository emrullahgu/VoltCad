// Şema ağı testleri için küçük çok sayfalı şema (jenerik, kurgusal örnek)
//
// Sayfa P1 (no 3):                                   Sayfa P2 (no 4):
//   POT L1 ─┬─ -X1:1 ── -S1 (NO) ── -K1 A1/A2 ─┐        ↯N ── POT N
//           └──────── -K1 (3-4) ── -H1 X1/X2 ──┤        (boşta tel: iki açık uç)
//                                      ↯N ─────┘
//   PE ── -X1:2 (üst ucu boş)
import { CadDocument } from '../src/document.js';
import { SCHEM_SYMBOLS, ensureSymbolBlock } from '../src/symbols.js';
import { ensureData, setSheet } from '../src/projstruct.js';
import { setAttr } from '../src/devices.js';
import { ensurePotBlock, potDefEntity, POT_LAYER } from '../src/schemnet.js';

export const INS = (name, x, y, attrs = {}, extra = {}) => {
  const e = { type: 'INSERT', layer: 'E-KUMANDA', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 10, yScale: 10, rotation: 0, ...extra };
  for (const [k, v] of Object.entries(attrs)) setAttr(e, k, v);
  return e;
};
export const LN = (x1, y1, x2, y2, extra = {}) => ({ type: 'LINE', layer: 'E-KUMANDA', colorIndex: 256, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 }, ...extra });
export const PL = (pts, extra = {}) => ({ type: 'LWPOLYLINE', layer: 'E-KUMANDA', colorIndex: 256, flag: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })), ...extra });
export const POTDEF = (x, y, name, type = '') => potDefEntity(x, y, name, type, 10, setAttr, POT_LAYER);

/** P1 nesneleri (paftaya doğrudan) */
export function page1() {
  return [
    POTDEF(40, 260, 'L1'),
    LN(40, 260, 40, 240), // W1: L1 tanımı → -X1:1 üst
    INS('VC_KLEMENS', 40, 235, { DT: '-X1', BN: '1' }),
    LN(40, 230, 40, 215), // W2: -X1:1 alt → -S1:3
    INS('VC_BUTON_NO', 40, 210, { DT: '-S1' }),
    LN(40, 205, 40, 190), // W3: -S1:4 → -K1:A1
    INS('VC_BOBIN', 40, 185, { DT: '-K1', KONTAKLAR: '3P+1NO' }),
    LN(40, 180, 40, 165), // W4: -K1:A2 → kesinti N
    INS('VC_KESINTI', 40, 160, { KESINTI: 'N' }),
    PL([[40, 250], [100, 250], [100, 215]]), // W5: T bağlantısı (W1 üzerinde) → -K1:3
    INS('VC_KONTAK_NO', 100, 210, { DT: '-K1' }),
    LN(100, 205, 100, 190), // W6: -K1:4 → -H1:X1
    INS('VC_LAMBA', 100, 185, { DT: '-H1' }),
    PL([[100, 180], [100, 170], [40, 170]]), // W7: -H1:X2 → W4 üzerinde T
    INS('VC_PE', 150, 200),
    LN(150, 205, 150, 230, { _wire: { color: 'BK' } }), // W8: PE → -X1:2 alt (renk hatası: siyah)
    INS('VC_KLEMENS', 150, 235, { DT: '-X1', BN: '2' }),
  ];
}
/** P2 nesneleri */
export function page2() {
  return [
    INS('VC_KESINTI', 40, 260, { KESINTI: 'N' }),
    LN(40, 265, 40, 280), // W9: kesinti → N tanımı
    POTDEF(40, 280, 'N'),
    LN(200, 100, 200, 50), // W10: boşta tel
  ];
}

export function makeProject(p1 = page1(), p2 = page2()) {
  const doc = new CadDocument();
  for (const s of SCHEM_SYMBOLS) ensureSymbolBlock(doc, s.name);
  ensurePotBlock(doc);
  doc.layouts.push({ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [], entities: p1 });
  doc.layouts.push({ name: 'P2', tab: 2, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [], entities: p2 });
  const d = ensureData(doc);
  setSheet(d, 'P1', { pageNo: '3', fn: '=KUM', grid: { cols: 8, rows: 6 } });
  setSheet(d, 'P2', { pageNo: '4', fn: '=KUM', grid: { cols: 8, rows: 6 } });
  return { doc, pd1: doc.paperDoc(doc.layouts[0]), pd2: doc.paperDoc(doc.layouts[1]) };
}
/** Pafta belgesinde başlangıç noktasıyla tel bul */
export const wireAt = (pd, x, y) => [...pd.items.entries()].find(([, it]) => {
  const e = it.e;
  if (e.type === 'LINE') return Math.hypot(e.startPoint.x - x, e.startPoint.y - y) < 1e-6;
  if (e.type === 'LWPOLYLINE') return Math.hypot(e.vertices[0].x - x, e.vertices[0].y - y) < 1e-6;
  return false;
});
