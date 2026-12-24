// Düzenleme senaryoları — geometri değişmezleri: her varlık türü × her dönüşüm / PARÇALA / KOPAR / TERS / ÖTELE, küçük ve büyük koordinatta.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ENT, TYPES, addBlocks, shape, segments, shapeDiff, badNumber } from './senaryo/nesneler.mjs';
import { CadDocument, transformEntity } from '../src/document.js';
import { mul, rotate, scale, translate, tess, I, newTessPass } from '../src/geometry.js';
import { explodeEntity, breakEntity } from '../src/modify.js';
import { stretchEntity } from '../src/stretch.js';
import { reverseEntity } from '../src/modify2.js';

const doc = addBlocks(new CadDocument());
const prims = (e) => { const out = []; tess(e, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0, styles: doc.textStyles, pass: newTessPass() }, out); return out; };
const AT = [[0, 0], [-3e6, 7e6]];
const about = (x, y, m) => mul(translate(x, y), mul(m, translate(-x, -y)));
const mir = (a) => [Math.cos(2 * a), Math.sin(2 * a), Math.sin(2 * a), -Math.cos(2 * a), 0, 0];
const MATS = { tasi: () => translate(13.5, -8.25), dondur: (x, y) => about(x + 5, y - 3, rotate(0.7)), don180: (x, y) => about(x, y, rotate(Math.PI)), olcek: (x, y) => about(x, y, scale(2.5, 2.5)), kucult: (x, y) => about(x + 4, y, scale(0.1, 0.1)), aynaX: (x, y) => about(x, y, mir(0)), aynaY: (x, y) => about(x + 3, y, mir(Math.PI / 2)), aynaEgik: (x, y) => about(x, y + 2, mir(0.6)), bilesik: (x, y) => mul(about(x, y, mir(-1.1)), about(x, y, mul(rotate(2), scale(0.6, 0.6)))) };
/** Eğri örneklemesi dönüşümden sonra değişebilir: kiriş hatası kadar pay */
const tolOf = (x, sc) => (0.12 * sc) + Math.abs(x) * 1e-9;

for (const [mn, mf] of Object.entries(MATS)) test(`dönüşüm ${mn}: bütün türlerde çizim matrisle taşınır`, () => {
  const bad = [];
  for (const [x, y] of AT) for (const k of TYPES) for (const opt of /^ayna|bilesik/.test(mn) ? [undefined, { mirrText: true }] : [undefined]) {
    const e = ENT[k](x, y), m = mf(x, y), sc = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])), dim = /^dim|^leader/.test(k);
    const a = segments(prims(e), m, { text: !dim }), t = structuredClone(e); transformEntity(t, m, opt);
    const b = segments(prims(t), I, { text: !dim }), h = shapeDiff(a, b), nan = badNumber(t);
    if (nan) bad.push(`${k} @${x}: ${nan}`);
    // MTEXT'te satırların yaslaması değişir: kutu aynı, kısa satır öteki kenarda
    const isText = /text/i.test(k) || k === 'insertAtt';
    if (h > tolOf(x + y, Math.max(sc, 0.2)) * (/^mtext/.test(k) ? 36 : isText ? 3 : dim ? 8 : 1)) bad.push(`${k} @${x} ${opt ? 'mt' : ''} h=${h.toPrecision(4)}`);
  }
  assert.deepEqual(bad, []);
});

test('PARÇALA: bütün bloklar ve türler görünüşünü korur (eşit olmayan, aynalı, −Z, MINSERT, iç içe)', () => {
  const bad = [];
  for (const [x, y] of AT) for (const k of TYPES) {
    const e = ENT[k](x, y), parts = explodeEntity(doc, e); if (!parts) continue;
    const a = segments(prims(e)), b = segments(parts.flatMap(prims)), h = shapeDiff(a, b);
    for (const p of parts) { const n = badNumber(p); if (n) bad.push(`${k}: ${n}`); }
    if (h > tolOf(x + y, 1) * 2 && !/plineWide|plineTaper/.test(k)) bad.push(`${k} @${x} h=${h.toPrecision(4)}`);
  }
  assert.deepEqual(bad, []);
});

test('KOPAR: parçalar özgün eğrinin üstündedir; silinen aralık tıklanan iki nokta arasıdır', () => {
  const bad = [];
  for (const [x, y] of AT) for (const k of TYPES) {
    const e = ENT[k](x, y), P = shape(prims(e)); if (P.length < 6 || !/^(line|arc|circle|pline|poly2d)/.test(k)) continue;
    const p1 = P[Math.floor(P.length * 0.25)], p2 = P[Math.floor(P.length * 0.6)], r = breakEntity(e, p1, p2); if (!r) continue;
    for (const q of r) { const pts = shape(prims(q)); for (const [u, v] of pts) { let d = Infinity; for (let i = 0; i + 1 < P.length; i++) { const [a, b] = P[i], [c, f] = P[i + 1], L = (c - a) ** 2 + (f - b) ** 2, t = L ? Math.max(0, Math.min(1, ((u - a) * (c - a) + (v - b) * (f - b)) / L)) : 0; d = Math.min(d, Math.hypot(a + (c - a) * t - u, b + (f - b) * t - v)); } if (d > tolOf(x + y, 1)) { bad.push(`${k} @${x} d=${d.toPrecision(3)}`); break; } } }
  }
  assert.deepEqual(bad, []);
});

test('ESNET: pencere nesnenin tümünü kapsarsa TAŞI ile aynıdır; TERS ÇEVİR şekli değiştirmez', () => {
  const bad = [];
  for (const [x, y] of AT) for (const k of TYPES) {
    if (/ray/.test(k)) continue;
    const e = ENT[k](x, y), a = structuredClone(e), b = structuredClone(e), P = shape(prims(e));
    const w = [x - 200, y - 200, x + 200, y + 200], bb = P.length ? [Math.min(...P.map((p) => p[0])), Math.min(...P.map((p) => p[1])), Math.max(...P.map((p) => p[0])), Math.max(...P.map((p) => p[1]))] : null;
    stretchEntity(a, w, 5, -3, bb); transformEntity(b, translate(5, -3));
    const h = shapeDiff(segments(prims(a)), segments(prims(b))); if (h > tolOf(x + y, 0.1)) bad.push(`esnet ${k} @${x} h=${h}`);
    const r = reverseEntity(e); if (r) { const g = shapeDiff(segments(prims(e)), segments(prims(r))); if (g > tolOf(x + y, 1)) bad.push(`ters ${k} @${x} h=${g}`); }
  }
  assert.deepEqual(bad, []);
});
