// Büyük dosya performans ölçümü için karma sentetik DXF üretir — Python/ezdxf GEREKMEZ (Node).
// tools/make_big_dxf.py ile aynı karışım ve yerleşim (oda ızgarası); yazım VoltCAD'in kendi DXF 2004
// yazıcısıyla (src/dxf2004.js) yapılır, dolayısıyla libredwg ile okunabilir.
//
// Kullanım:
//   node tools/make_big_dxf.mjs [çıktı.dxf] [nesne_sayısı] [tohum]
//   node tools/make_big_dxf.mjs /tmp/voltcad-big.dxf 300000
// Varsayılan: <geçici klasör>/voltcad-big.dxf, 300000 nesne, tohum 1. Aynı tohum aynı dosyayı üretir.
// İçerik (yaklaşık): LINE %38, LWPOLYLINE %12 (yaylı/kapalı), CIRCLE %8, ARC %8, TEXT %10, MTEXT %2,
// INSERT %10 (öznitelikli 6 blok), HATCH %2 (dolu + ANSI31), ELLIPSE %1, SPLINE %1, POINT %2, SOLID %1,
// DIMENSION %1 (doğrusal), 24 katman (bazıları kesikli çizgi tipli). Dosya depoya EKLENMEZ.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';

const OUT = process.argv[2] || path.join(os.tmpdir(), 'voltcad-big.dxf');
const N = +(process.argv[3] || 300000);
const SEED = +(process.argv[4] || 1);
const t0 = Date.now();

// mulberry32 — tohumlu, tekrarlanabilir
let st = SEED >>> 0;
const rnd = () => { st = (st + 0x6d2b79f5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const uni = (a, b) => a + (b - a) * rnd();
const pick = (a) => a[Math.floor(rnd() * a.length)];
const D2R = Math.PI / 180;

const doc = new CadDocument();
const LAYERS = [];
const LTS = ['CONTINUOUS', 'DASHED', 'CENTER', 'HIDDEN', 'DASHDOT'];
for (let i = 0; i < 24; i++) {
  const name = i < 16 ? `E-${String(i).padStart(2, '0')}` : `A-${String(i).padStart(2, '0')}`;
  const lt = i % 3 === 0 ? LTS[i % LTS.length] : '';
  doc.addLayer(name, '#ffffff', { lt: lt === 'CONTINUOUS' ? '' : lt });
  LAYERS.push(name);
}

const BLOCKS = [];
for (let b = 0; b < 6; b++) {
  const name = `SYM_${b}`, r = 150 + b * 25;
  const ents = [
    { type: 'CIRCLE', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: r },
    { type: 'LINE', layer: '0', startPoint: { x: -r, y: 0, z: 0 }, endPoint: { x: r, y: 0, z: 0 } },
    { type: 'LINE', layer: '0', startPoint: { x: 0, y: -r, z: 0 }, endPoint: { x: 0, y: r, z: 0 } },
  ];
  if (b % 2) ents.push({ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: -r, y: -r }, { x: r, y: -r }, { x: r, y: r }, { x: -r, y: r }] });
  if (b % 3 === 0) ents.push({ type: 'ARC', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: r * 0.6, startAngle: 0, endAngle: Math.PI });
  ents.push({ type: 'TEXT', layer: '0', text: `S${b}`, textHeight: 60, startPoint: { x: r + 20, y: -30, z: 0 } });
  ents.push({ type: 'ATTDEF', layer: '0', tag: 'ETIKET', text: '', textHeight: 50, startPoint: { x: r + 20, y: -120, z: 0 } });
  doc.blocks.set(name, { name, basePoint: { x: 0, y: 0, z: 0 }, entities: ents });
  BLOCKS.push(name);
}

const CELL = 4000;
const cols = Math.max(10, Math.floor(Math.sqrt(N / 40) * 1.3));
const rows = Math.max(8, Math.floor(N / 40 / cols) + 1);
const W = cols * CELL, H = rows * CELL;
const P = (x, y) => ({ x, y, z: 0 });
const pt = () => P(uni(0, W), uni(0, H));
const near = (p, d) => P(p.x + uni(-d, d), p.y + uni(-d, d));
const WORDS = ['PRİZ', 'AYDINLATMA', 'TALİ PANO', 'NYM 3x2,5', 'NYY 5x16', 'W1', 'L-3', 'C16', 'B25', 'TOPRAKLAMA', 'ZAYIF AKIM', 'DATA', 'ACİL', 'Kat 2', 'Oda 214'];

const ents = [];
const walls = Math.min(Math.floor(N / 20), cols * rows);
for (let i = 0; i < walls; i++) {
  const x0 = (i % cols) * CELL, y0 = Math.floor(i / cols) * CELL;
  ents.push({ type: 'LWPOLYLINE', layer: 'A-16', flag: 1, vertices: [{ x: x0, y: y0 }, { x: x0 + CELL, y: y0 }, { x: x0 + CELL, y: y0 + CELL }, { x: x0, y: y0 + CELL }] });
}
const kinds = [['LINE', 38], ['LWPOLYLINE', 12], ['CIRCLE', 8], ['ARC', 8], ['TEXT', 10], ['MTEXT', 2], ['INSERT', 10], ['HATCH', 2], ['ELLIPSE', 1], ['SPLINE', 1], ['POINT', 2], ['SOLID', 1], ['DIMENSION', 1]];
const tw = kinds.reduce((s, k) => s + k[1], 0);
const plan = [];
const rest = N - ents.length;
for (const [k, w] of kinds) for (let i = 0; i < Math.floor((rest * w) / tw); i++) plan.push(k);
while (plan.length < rest) plan.push('LINE');
for (let i = plan.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [plan[i], plan[j]] = [plan[j], plan[i]]; }

for (const k of plan) {
  const lay = pick(LAYERS);
  const a = { layer: lay };
  if (rnd() < 0.15) a.colorIndex = 1 + Math.floor(rnd() * 254);
  const p = pt();
  switch (k) {
    case 'LINE': ents.push({ type: 'LINE', ...a, startPoint: p, endPoint: near(p, 1500) }); break;
    case 'LWPOLYLINE': {
      const n = 3 + Math.floor(rnd() * 9), bul = rnd() < 0.3;
      const vs = [{ x: p.x, y: p.y }];
      for (let i = 1; i < n; i++) { const q = near(vs[i - 1], 800); vs.push({ x: q.x, y: q.y }); }
      for (const v of vs) if (bul && rnd() < 0.4) v.bulge = uni(-0.8, 0.8);
      ents.push({ type: 'LWPOLYLINE', ...a, flag: rnd() < 0.3 ? 1 : 0, vertices: vs });
      break;
    }
    case 'CIRCLE': ents.push({ type: 'CIRCLE', ...a, center: p, radius: uni(20, 600) }); break;
    case 'ARC': { const s = uni(0, 360); ents.push({ type: 'ARC', ...a, center: p, radius: uni(30, 800), startAngle: s * D2R, endAngle: (s + uni(20, 300)) * D2R }); break; }
    case 'TEXT': {
      const t = { type: 'TEXT', ...a, text: `${pick(WORDS)} ${Math.floor(rnd() * 1000)}`, textHeight: pick([50, 100, 150, 250]), rotation: pick([0, 0, 0, 90, 30]) * D2R, startPoint: p };
      if (rnd() < 0.3) { t.halign = 1; t.valign = 2; t.endPoint = p; }
      ents.push(t);
      break;
    }
    case 'MTEXT': {
      const n = 3 + Math.floor(rnd() * 11), w = [];
      for (let i = 0; i < n; i++) w.push(pick(WORDS));
      ents.push({ type: 'MTEXT', ...a, text: w.join(' ').replace('ACİL', 'ACİL\\P'), textHeight: pick([80, 120]), rectWidth: pick([0, 1500, 2500]), insertionPoint: p, attachmentPoint: 1 });
      break;
    }
    case 'INSERT': {
      const s = pick([0.5, 1, 1, 2]), name = pick(BLOCKS);
      const e = { type: 'INSERT', ...a, name, insertionPoint: p, xScale: s, yScale: s, zScale: s, rotation: pick([0, 90, 180, 45]) * D2R };
      if (rnd() < 0.5) {
        const r = 150 + +name.slice(4) * 25;
        const c = Math.cos(e.rotation), sn = Math.sin(e.rotation), lx = (r + 20) * s, ly = -120 * s;
        e.attribs = [{ type: 'ATTRIB', layer: lay, tag: 'ETIKET', text: `D${Math.floor(rnd() * 100)}`, textHeight: 50 * s, rotation: e.rotation, startPoint: P(p.x + lx * c - ly * sn, p.y + lx * sn + ly * c) }];
      }
      ents.push(e);
      break;
    }
    case 'HATCH': {
      const w = uni(200, 1500), h = uni(200, 1500), solid = rnd() >= 0.5, sc = pick([10, 20, 50]);
      const e = { type: 'HATCH', layer: lay, colorIndex: 1 + Math.floor(rnd() * 254), solidFill: solid ? 1 : 0, patternName: solid ? 'SOLID' : 'ANSI31',
        boundaryPaths: [{ boundaryPathTypeFlag: 2, vertices: [{ x: p.x, y: p.y }, { x: p.x + w, y: p.y }, { x: p.x + w, y: p.y + h }, { x: p.x, y: p.y + h }] }] };
      if (!solid) { e.patternScale = sc; e.definitionLines = [{ angle: Math.PI / 4, base: { x: 0, y: 0 }, offset: { x: -2.2450640303 * sc, y: 2.2450640303 * sc }, dashLengths: [] }]; }
      ents.push(e);
      break;
    }
    case 'ELLIPSE': ents.push({ type: 'ELLIPSE', ...a, center: p, majorAxisEndPoint: P(uni(100, 800), uni(-200, 200)), axisRatio: uni(0.2, 0.9), startAngle: 0, endAngle: 2 * Math.PI }); break;
    case 'SPLINE': {
      const n = 4 + Math.floor(rnd() * 5), fp = [p];
      for (let i = 0; i < n; i++) fp.push(near(fp[fp.length - 1], 600));
      ents.push({ type: 'SPLINE', ...a, degree: 3, flag: 0, fitPoints: fp });
      break;
    }
    case 'POINT': ents.push({ type: 'POINT', ...a, position: p }); break;
    case 'SOLID': ents.push({ type: 'SOLID', ...a, corner1: p, corner2: near(p, 300), corner3: near(p, 300), corner4: near(p, 300) }); break;
    case 'DIMENSION': {
      const q = P(p.x + uni(500, 3000), p.y);
      ents.push({ type: 'DIMENSION', layer: lay, dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: p, subDefinitionPoint2: q, definitionPoint: P(q.x, p.y + 400), _dimTxt: 100, _dimAsz: 80, text: '<>' });
      break;
    }
  }
}
for (const e of ents) doc._insert(e);
fs.writeFileSync(OUT, writeDxf2004(doc));
console.log(`${OUT}: ${ents.length} model alanı nesnesi, ${cols}x${rows} hücre (${W / 1000} x ${H / 1000} m), ${((Date.now() - t0) / 1000).toFixed(1)} sn`);
