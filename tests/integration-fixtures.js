// Entegrasyon testleri için ortak "her şey" çizimi (tests/integration*.test.js ve tarayıcı uçtan uca denetimi).
// Tüm yeni nesne türleri: ilişkili dizi (dinamik blok içeren dahil), WIPEOUT, GROUP, 3DFACE/kalınlık, XDATA'lı güzergâh,
// yay uzunluğu ölçüsü (ARC_DIMENSION), tablo (TABLO bloğu + ACAD_TABLE), yazı stili, karmaşık çizgi tipi, dinamik blok,
// öznitelikli sembol, antet (pafta), DIMENSION, topraklama ağı (IEEE 80).
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock, ensureDynamicSymbol } from '../src/symbols.js';
import { ensureAttdefs, setAttr } from '../src/electrical.js';
import { ensureTitleBlock, TB_NAME } from '../src/titleblock.js';
import { createRectArray } from '../src/arrays.js';
import { makeWipeout } from '../src/wipeout.js';
import { make3dFace } from '../src/model3d.js';
import { gridEntities, ieee80, rectFrame } from '../src/earthgrid.js';
import { createGroup } from '../src/groups.js';

const D2R = Math.PI / 180;
const must = (ok, msg) => { if (!ok) throw new Error(msg); };

/** Tüm yeni nesne türlerini içeren tek çizim */
export function kitchenSink() {
  const doc = new CadDocument();
  doc.units = 4;
  // yazı stilleri ve karmaşık çizgi tipi (parser.worker.js'teki STYLE/LTYPE girdileri biçiminde)
  doc.load({ header: { INSUNITS: 4, LTSCALE: 1, PSLTSCALE: 1 }, layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [],
    styles: [
      { name: 'Standard', font: 'txt.shx', widthFactor: 1, obliqueAngle: 0, fixedTextHeight: 0 },
      { name: 'ROMANS', font: 'romans.shx', widthFactor: 0.8, obliqueAngle: 15 * D2R, fixedTextHeight: 0 },
    ],
    ltypes: [{ name: 'GAS_LINE', description: 'Gas ----GAS----', pattern: [{ elementLength: 50 }, { elementLength: -20, elementTypeFlag: 2, scale: 10, rotation: 0, offsetX: -10, offsetY: -5, text: 'GAS', styleName: 'ROMANS' }, { elementLength: -25 }] }],
  }, 'her-sey.dxf');

  for (const n of ['VC_PRIZ_TOPRAKLI', 'VC_ARMATUR_PANEL']) { ensureSymbolBlock(doc, n); ensureAttdefs(doc, n); }
  ensureDynamicSymbol(doc, 'VC_DIN_PRIZ'); ensureAttdefs(doc, 'VC_DIN_PRIZ');
  // tablo (VoltCAD TABLO bloğu) + eski .vcad'den ACAD_TABLE (*T bloğu)
  doc.blocks.set('TABLO_1', { name: 'TABLO_1', basePoint: { x: 0, y: 0, z: 0 }, entities: [
    { type: 'LINE', layer: '0', colorIndex: 0, startPoint: { x: 0, y: 0 }, endPoint: { x: 600, y: 0 } },
    { type: 'TEXT', layer: '0', colorIndex: 0, text: 'Pano', startPoint: { x: 10, y: -50 }, endPoint: { x: 10, y: -50 }, textHeight: 50, rotation: 0, xScale: 1, halign: 0, valign: 2 }] });
  doc.blocks.set('*T1', { name: '*T1', basePoint: { x: 0, y: 0, z: 0 }, entities: [
    { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 500, y: 0 } },
    { type: 'TEXT', layer: '0', text: 'Kablo', startPoint: { x: 10, y: -40 }, textHeight: 40, rotation: 0 }] });

  const ins = (name, x, y, extra = {}) => ({ type: 'INSERT', layer: 'E-PRIZ', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 200, yScale: 200, zScale: 200, rotation: 0, ...extra });
  const ids = doc.addEntities('her şey', [
    /* 0 */ ins('VC_PRIZ_TOPRAKLI', 1000, 1000),
    /* 1 */ ins('VC_DIN_PRIZ', 2000, 1000, { _state: 'Çift' }),
    /* 2 */ ins('VC_ARMATUR_PANEL', 0, 3000, { layer: 'E-AYDINLATMA' }),
    /* 3 */ { type: 'LWPOLYLINE', layer: 'E-LINYE', colorIndex: 256, flag: 0, _circuit: 'TP-1/3', vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 4000, y: 0, bulge: 0 }, { x: 4000, y: 3000, bulge: 0 }] },
    /* 4 */ { type: 'TEXT', layer: 'E-LINYE', colorIndex: 256, _circuitLabel: 'TP-1/3', text: 'TP-1/3  NYM 3x2,5', startPoint: { x: 2000, y: 60 }, endPoint: { x: 2000, y: 60 }, textHeight: 100, rotation: 0, xScale: 1, halign: 1, valign: 0 },
    /* 5 */ { type: 'ARC', layer: '0', center: { x: 10000, y: 0, z: 0 }, radius: 1000, startAngle: 0, endAngle: Math.PI / 2 },
    /* 6 */ { type: 'DIMENSION', _native: true, _kind: 'arclen', layer: 'OLCU', colorIndex: 3, text: '', centerPoint: { x: 10000, y: 0, z: 0 }, firstPoint: { x: 11000, y: 0, z: 0 }, arcPoint: { x: 10000, y: 1000, z: 0 }, textPoint: { x: 10000 + 1300 * Math.SQRT1_2, y: 1300 * Math.SQRT1_2, z: 0 }, _dimTxt: 50, _dimAsz: 40, _prec: 2, _dsep: ',' },
    /* 7 */ { type: 'DIMENSION', _native: true, layer: 'OLCU', colorIndex: 256, subDefinitionPoint1: { x: 0, y: -500 }, subDefinitionPoint2: { x: 4000, y: -500 }, definitionPoint: { x: 4000, y: -900 }, rotationAngle: 0, dimensionType: 0, text: '<>', _dimTxt: 100, _dimAsz: 80, _prec: 0, _dsep: ',' },
    /* 8 */ { type: 'DIMENSION', _native: true, _kind: 'rad', layer: 'OLCU', colorIndex: 256, centerPoint: { x: 10000, y: 0 }, arcPoint: { x: 10000 + 707, y: 707 }, radius: 1000, text: '', _dimTxt: 100, _dimAsz: 80 },
    /* 9 */ makeWipeout([[5000, 5000], [6000, 5000], [6000, 5600], [5000, 5600]], { layer: 'MASKE', colorIndex: 256 }),
    /* 10 */ make3dFace([{ x: 7000, y: 5000, z: 0 }, { x: 8000, y: 5000, z: 0 }, { x: 8000, y: 6000, z: 500 }, { x: 7000, y: 6000, z: 500 }], { layer: '3B', colorIndex: 256 }),
    /* 11 */ { type: 'LINE', layer: '3B', colorIndex: 256, thickness: 2800, startPoint: { x: 7000, y: 7000, z: 0 }, endPoint: { x: 9000, y: 7000, z: 0 } },
    /* 12 */ { type: 'CIRCLE', layer: '3B', colorIndex: 256, thickness: 1200, center: { x: 9500, y: 7500, z: 0 }, radius: 300 },
    /* 13 */ { type: 'LINE', layer: 'GAZ', colorIndex: 256, lineType: 'GAS_LINE', lineTypeScale: 2, startPoint: { x: 0, y: 8000 }, endPoint: { x: 6000, y: 8000 } },
    /* 14 */ { type: 'TEXT', layer: 'YAZI', colorIndex: 256, styleName: 'ROMANS', text: 'Şalter odası', startPoint: { x: 0, y: 9000 }, textHeight: 150, rotation: 0, xScale: 0.8, obliqueAngle: 15 * D2R },
    /* 15 */ { type: 'MTEXT', layer: 'YAZI', colorIndex: 256, styleName: 'ROMANS', insertionPoint: { x: 0, y: 9500 }, textHeight: 120, rectWidth: 0, attachmentPoint: 1, text: 'ÇOK SATIRLI\\PNOT', rotation: 0 },
    /* 16 */ { type: 'INSERT', layer: '0', colorIndex: 256, name: 'TABLO_1', insertionPoint: { x: 12000, y: 3000, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1 },
    /* 17 */ { type: 'ACAD_TABLE', layer: '0', colorIndex: 256, name: '*T1', startPoint: { x: 12000, y: 5000, z: 0 }, directionVector: { x: 1, y: 0, z: 0 } },
    /* 18 */ { type: 'HATCH', layer: 'TARAMA', colorIndex: 256, solidFill: 1, patternName: 'SOLID', boundaryPaths: [{ boundaryPathTypeFlag: 2, vertices: [{ x: 5000, y: 3000 }, { x: 5500, y: 3000 }, { x: 5500, y: 3500 }, { x: 5000, y: 3500 }] }] },
    /* 19 */ { type: 'LWPOLYLINE', layer: '3B', colorIndex: 256, flag: 1, thickness: 3000, elevation: 150, vertices: [{ x: 7000, y: 8000, bulge: 0 }, { x: 8000, y: 8000, bulge: 0 }, { x: 8000, y: 8500, bulge: 0 }, { x: 7000, y: 8500, bulge: 0 }] },
  ]);
  // öznitelikler (PANO / DEVRE / GUC)
  for (const k of [0, 1]) {
    const e = doc.items.get(ids[k]).e;
    setAttr(doc, e, 'PANO', 'TP-1'); setAttr(doc, e, 'DEVRE', '3'); setAttr(doc, e, 'GUC', '300');
    doc.items.get(ids[k]).e = e; doc._build(doc.items.get(ids[k]));
  }
  // ilişkili dizi (ARRAYRECT varsayılanı): armatür 2 × 3 (tek sembol: VC_ARRAY bloğu ya da doğrudan MINSERT) ve
  // dinamik priz + etiketi 1 × 2 (iki kaynak: her zaman VC_ARRAY_n bloğu → blok içinde dinamik blok eklemesi)
  const arr = createRectArray(doc, [ids[2]], { rows: 2, cols: 3, rowSpacing: 1500, colSpacing: 2000, angle: 0 }, { assoc: true, layer: 'E-AYDINLATMA' });
  must(!arr.error, arr.error);
  const dynSrc = doc.addEntities('dinamik kaynak', [ins('VC_DIN_PRIZ', 0, 12000, { _state: 'Etanj' }),
    { type: 'TEXT', layer: 'E-PRIZ', colorIndex: 256, text: 'ETANJ', startPoint: { x: 0, y: 12300 }, textHeight: 80, rotation: 0 }]);
  const arr2 = createRectArray(doc, dynSrc, { rows: 1, cols: 2, rowSpacing: 0, colSpacing: 1000, angle: 0 }, { assoc: true });
  must(!arr2.error, arr2.error);
  // topraklama ağı (IEEE 80) — çizim birimi mm, 20 × 10 m dikdörtgen
  const frame = rectFrame([{ x: 20000, y: 0 }, { x: 40000, y: 0 }, { x: 40000, y: 10000 }, { x: 20000, y: 10000 }]);
  const r = ieee80({ rho: 100, Lx: 20, Ly: 10, D: 5, h: 0.5, d: 0.01, nR: 4, Lr: 3, IG: 1000, ts: 0.5, weight: 70 });
  must(r.ok, (r.errors || []).join('; '));
  ensureSymbolBlock(doc, 'VC_TOPRAKLAMA_ELEKTROT');
  const eg = doc.addEntities('Topraklama ağı', gridEntities(frame, r, { toM: 0.001 }).ents);
  // gruplar: güzergâh + etiket (seçilebilir), wipeout + 3DFACE (seçilemez)
  createGroup(doc, { name: 'LINYE-TP1-3', desc: 'Priz linyesi', ids: [ids[3], ids[4]] });
  createGroup(doc, { name: 'MASKE-3B', selectable: false, ids: [ids[9], ids[10]] });
  // pafta + antet
  ensureTitleBlock(doc);
  doc.layouts.push({ name: 'PAFTA-01', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 },
    viewports: [{ type: 'VIEWPORT', layer: '0', viewportCenter: { x: 210, y: 160 }, width: 380, height: 220, displayCenter: { x: 10000, y: 5000 }, viewHeight: 22000, status: 1, viewportId: 2 }],
    entities: [{ type: 'INSERT', layer: 'PAFTA-CERCEVE', colorIndex: 256, name: TB_NAME, _autoScale: '1:100', insertionPoint: { x: 410, y: 10, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: [] }] });
  return { doc, ids, arr, arr2, eg };
}
