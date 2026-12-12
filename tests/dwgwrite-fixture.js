// DWG yazma testleri için ortak fikstür çizimi (kurgusal, genel örnek veri — gerçek proje değildir).
// Kapsam: çizgi, yay, daire, polyline (LW + 3B), blok + ATTDEF/ATTRIB, katmanlar, MTEXT/TEXT (Türkçe karakter),
// patlatılmış ölçü (DIMENSION bloğu), HATCH (desen + dolu), patlatılmış MLEADER (LEADER + MTEXT), VSOLID çokyüzlü ağı,
// nokta, elips, eğri (SPLINE), SOLID, 3DFACE, XLINE.
import { CadDocument } from '../src/document.js';
import { box } from '../src/kernel3d/mesh.js';
import { makeSolidEntity } from '../src/kernel3d/api.js';

const P = (x, y, z = 0) => ({ x, y, z });

export function fixtureDoc() {
  const doc = new CadDocument();
  for (const [name, color] of [['E-AYDINLATMA', '#ffff00'], ['E-PRIZ', '#ff0000'], ['E-OLCU', '#00ff00'], ['E-TARAMA', '#808080'], ['E-KATI', '#0000ff'], ['Ğ-ŞALT', '#ff00ff']]) doc.addLayer(name, color);
  doc.blocks.set('VC_PRIZ_ORNEK', {
    name: 'VC_PRIZ_ORNEK', basePoint: P(0, 0),
    entities: [
      { type: 'CIRCLE', layer: '0', center: P(0, 0), radius: 2 },
      { type: 'LINE', layer: '0', startPoint: P(-2, 0), endPoint: P(2, 0) },
      { type: 'ATTDEF', layer: '0', tag: 'DEVRE', prompt: 'Devre no', text: 'S1', startPoint: P(3, 0), endPoint: P(3, 0), textHeight: 1 },
    ],
  });
  // Türkçe (ASCII dışı) katman/blok adları: DXF'te \U+XXXX kaçışıyla yazılır, öz denetim çözülmüş adla karşılaştırmalı
  doc.blocks.set('Ş-Blok', { name: 'Ş-Blok', basePoint: P(0, 0), entities: [{ type: 'CIRCLE', layer: '0', center: P(0, 0), radius: 1 }] });
  doc.addEntities('fikstür', [
    { type: 'LINE', layer: 'Ğ-ŞALT', startPoint: P(600, 0), endPoint: P(610, 10) },
    { type: 'INSERT', layer: 'Ğ-ŞALT', name: 'Ş-Blok', insertionPoint: P(620, 5), xScale: 1, yScale: 1, zScale: 1, rotation: 0 },
    { type: 'LINE', layer: 'E-AYDINLATMA', colorIndex: 1, startPoint: P(0, 0), endPoint: P(100, 50) },
    { type: 'LINE', layer: 'E-AYDINLATMA', startPoint: P(0, 10, 5), endPoint: P(50, 10, 7) },
    { type: 'ARC', layer: 'E-AYDINLATMA', center: P(10, 10), radius: 8, startAngle: 0, endAngle: Math.PI / 2 },
    { type: 'CIRCLE', layer: '0', center: P(30, 30), radius: 5 },
    { type: 'LWPOLYLINE', layer: 'E-PRIZ', flag: 1, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 20, y: 0, bulge: 0.5 }, { x: 20, y: 20, bulge: 0 }, { x: 0, y: 20, bulge: 0 }] },
    { type: 'POLYLINE3D', layer: 'E-PRIZ', flag: 0, vertices: [P(0, 0, 0), P(10, 0, 5), P(10, 10, 10)] },
    { type: 'INSERT', layer: 'E-PRIZ', name: 'VC_PRIZ_ORNEK', insertionPoint: P(50, 50), xScale: 1, yScale: 1, zScale: 1, rotation: Math.PI / 6,
      attribs: [{ type: 'ATTRIB', layer: 'E-PRIZ', tag: 'DEVRE', text: 'S-12 ğüşİ', startPoint: P(53, 50), textHeight: 1 }] },
    { type: 'INSERT', layer: 'E-PRIZ', name: 'VC_PRIZ_ORNEK', insertionPoint: P(70, 50), xScale: 2, yScale: 2, zScale: 2, rotation: 0 },
    { type: 'MTEXT', layer: 'E-AYDINLATMA', insertionPoint: P(0, 80), textHeight: 2.5, rectWidth: 40, attachmentPoint: 1, text: 'ŞALT PANOSU\\PNYY 4x16 — ğüşıöç İ', rotation: 0 },
    { type: 'TEXT', layer: 'E-AYDINLATMA', startPoint: P(0, 90), textHeight: 2.5, text: 'Aydınlatma devresi Ç-3', rotation: 0 },
    { type: 'DIMENSION', _native: true, layer: 'E-OLCU', dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: P(0, -20), subDefinitionPoint2: P(100, -20), definitionPoint: P(50, -30), text: '', _dimTxt: 2.5, _prec: 2 },
    { type: 'HATCH', layer: 'E-TARAMA', patternName: 'ANSI31', solidFill: 0, patternScale: 10, boundaryPaths: [{ boundaryPathTypeFlag: 3, vertices: [{ x: 200, y: 0, bulge: 0 }, { x: 300, y: 0, bulge: 0.5 }, { x: 300, y: 100, bulge: 0 }] }] },
    { type: 'HATCH', layer: 'E-TARAMA', patternName: 'SOLID', solidFill: 1, boundaryPaths: [{ boundaryPathTypeFlag: 3, vertices: [{ x: 400, y: 0 }, { x: 450, y: 0 }, { x: 450, y: 50 }, { x: 400, y: 50 }] }] },
    { type: 'MULTILEADER', layer: 'E-OLCU', textHeight: 2.5, arrowheadSize: 2, textContent: 'KABLO TAVASI\\P300x60', textAnchor: { x: 120, y: 90 },
      leaderSections: [{ leaderLines: [{ vertices: [{ x: 100, y: 70 }] }], lastLeaderLinePoint: { x: 115, y: 88 }, doglegVector: { x: 1, y: 0 }, doglegLength: 3 }] },
    makeSolidEntity(box(500, 0, 0, 520, 10, 5), { layer: 'E-KATI', colorIndex: 5 }),
    { type: 'POINT', layer: '0', position: P(5, 5) },
    { type: 'ELLIPSE', layer: '0', center: P(150, 150), majorAxisEndPoint: P(20, 0), axisRatio: 0.5, startAngle: 0, endAngle: Math.PI * 2 },
    { type: 'SPLINE', layer: '0', degree: 3, controlPoints: [P(0, 200), P(10, 210), P(20, 190), P(30, 200)], flag: 8 },
    { type: 'SOLID', layer: '0', corner1: P(0, 300), corner2: P(10, 300), corner3: P(0, 310), corner4: P(10, 310) },
    { type: '3DFACE', layer: '0', corner1: P(0, 400, 0), corner2: P(10, 400, 1), corner3: P(10, 410, 2), corner4: P(0, 410, 3) },
    { type: 'XLINE', layer: '0', basePoint: P(0, 0), direction: P(1, 1) },
  ]);
  return doc;
}
