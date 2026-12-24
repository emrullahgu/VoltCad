// Ölçü / yazı / kılavuz işinin bağımsız incelemesinde bulunan kusurların gerileme testleri
import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/ext/dxfcompat.js';
import '../src/ext/vcad2.js';
import '../src/ext/dxfpass.js';
import '../src/ext/dimstyle.js';
import '../src/ext/annot.js';
import '../src/ext/dimtools.js';
import '../src/ext/texttools.js';
import { CadDocument, transformEntity } from '../src/document.js';
import { tess, I } from '../src/geometry.js';
import { propsFromStyle, normalizeStyle } from '../src/dimstyle.js';
import { moveDimText } from '../src/dim/edit.js';
import { nativizeDim } from '../src/dim/nativize.js';
import { makeWipeout } from '../src/wipeout.js';
import { reopen, openDxf, dims } from './_dimrt.mjs';
import { readFileSync } from 'node:fs';
import { textWidth, cleanText } from '../src/geometry.js';
import { styleTable } from '../src/dimstyle.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { withMirrText } from '../src/text/mirror.js';
import { buildMLeader, normalizeStyle as mlStyle, styleTable as mlStyles } from '../src/mleader.js';
import { drawPreview } from '../src/ui/dimstyletabs.js';
import { fmtAngle, fmtLength } from '../src/dim/format.js';
import { textFrame, frameCorners, justifyText, textsToMText } from '../src/text/convert.js';
import { plainToMText, serializeMText, mtextPlain } from '../src/text/mtext.js';

const P = (x, y) => ({ x, y, z: 0 });
const st = (v) => propsFromStyle(normalizeStyle({ DIMTXT: 2.5, DIMASZ: 2.5, DIMDEC: 2, ...v }, 'S'), {});
const dim = (v, o) => ({ type: 'DIMENSION', _native: true, layer: '0', colorIndex: 256, text: '', ...st(v), ...o });
const lin = (v = {}, o = {}) => dim(v, { dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(40, 0), definitionPoint: P(40, 15), ...o });
const rad = (v = {}, o = {}) => dim(v, { _kind: 'rad', centerPoint: P(0, 0), radius: 10, arcPoint: P(14, 0), ...o });
const prims = (e, doc) => { const out = []; tess(e, { m: I, layer: null, color: null, blocks: doc?.blocks || new Map(), styles: doc?.textStyles, depth: 0 }, out); return out; };
const pts = (l) => l.flatMap((p) => { const a = p.t === 'text' ? [p.x, p.y] : p.pts || p.rings.flat(), r = []; for (let i = 0; i < a.length; i += 2) r.push([a[i], a[i + 1]]); return r; });
const same = (a, b, eps = 1e-6) => { assert.equal(a.length, b.length); a.forEach((p, i) => assert.ok(Math.hypot(p[0] - b[i][0], p[1] - b[i][1]) < eps, `${i}: ${p} / ${b[i]}`)); };
const docOf = (...ents) => { const d = new CadDocument(); d.addEntities('t', ents); return d; };

test('yazısı taşınmış yarıçap ölçüsü taşınınca kılavuz ucu iki kez kaymaz', () => {
  const e = rad({ DIMTMOVE: 0 });
  moveDimText(e, P(20, 12));
  const f = structuredClone(e);
  transformEntity(f, [1, 0, 0, 1, 100, -30]);
  same(pts(prims(e)).map(([x, y]) => [x + 100, y - 30]), pts(prims(f)));
});

test('sabit uzatma çizgisi (DIMFXLON) varsayılan boyda da ölçekle büyür', () => {
  const e = lin({ DIMFXLON: 1 }, { definitionPoint: P(40, 30), text: 'x' }), f = structuredClone(e);
  transformEntity(f, [3, 0, 0, 3, 0, 0]);
  same(pts(prims(e)).map(([x, y]) => [x * 3, y * 3]), pts(prims(f)));
});

test('açı / yay ölçüsü aynalanınca DIMSE1, DIMSD1 aynı uçta kalır', () => {
  for (const k of ['ang', 'arclen']) {
    const e = dim({ DIMSE1: 1, DIMSD1: 1 }, { _kind: k, text: ' ', centerPoint: P(0, 0), firstPoint: P(20, 0), arcPoint: P(0, 20), textPoint: P(20, 20) }), f = structuredClone(e);
    transformEntity(f, [-1, 0, 0, 1, 0, 0]);
    const bb = (l) => [Math.min(...l.map((p) => p[0])), Math.min(...l.map((p) => p[1])), Math.max(...l.map((p) => p[0])), Math.max(...l.map((p) => p[1]))].map((v) => Math.round(v * 1e6) / 1e6 + 0);
    assert.deepEqual(bb(pts(prims(f))), bb(pts(prims(e)).map(([x, y]) => [-x, y])), k);
  }
});

test('stilsiz ölçü yeniden açılıp düzenlenince boyunu, rengini, ok biçimini ve hanesini korur', async () => {
  for (const name of ['Standard', 'BaskaCizim']) {
    const d = docOf(lin({ DIMTXT: 50, DIMASZ: 40, DIMTSZ: 10, DIMCLRD: 1, DIMDEC: 3 }, { styleName: name, _jog: 0.25 }), lin({ DIMTXT: 50, DIMASZ: 40, DIMTSZ: 10, DIMCLRD: 1, DIMDEC: 3 }, { styleName: name }));
    const d2 = await reopen(d);
    for (const e of dims(d2)) {
      const n = nativizeDim(d2, e);
      assert.equal(n._dimTxt, 50); assert.equal(n._dimAsz, 40); assert.equal(n._prec, 3); assert.equal(n.styleName, name);
      assert.equal(n._dv.DIMTSZ, 10); assert.equal(n._dv.DIMCLRD, 1);
    }
  }
});

test('denetim çerçeveli / kırılmış yarıçap ve kırıklı yarıçap ölçüsü yeniden açılınca aynı çizilir', async () => {
  const insp = { shape: 'round', label: 'A', rate: '100%' };
  const jog = dim({}, { _kind: 'jog', centerPoint: P(0, 0), radius: 30, arcPoint: P(18, 0), _ovr: P(4, 3), _jogPt: P(12, 0), _txtPt: P(25, 14) });
  const ord = dim({ DIMTIH: 1 }, { _kind: 'ord', _axis: 'X', basePoint: P(0, 0), firstPoint: P(10, 5), textPoint: P(30, 20), _txtPt: P(44, 22), _insp: insp });
  const d = docOf(rad({}, { _insp: insp }), rad({}, { arcPoint: P(6, 0), _brk: [{ x: 3, y: 0, r: 1 }] }), jog, ord), d2 = await reopen(d);
  const B = dims(d2);
  d.order.forEach((id, i) => { assert.ok(B[i]._native); same(pts(prims(d.items.get(id).e, d)), pts(prims(B[i], d2)), 1e-4); });
});

test('çok sayıda kırılma dosyada saklanır; sığmayan liste öbür verileri götürmez', async () => {
  const brk = (n) => Array.from({ length: n }, (_, i) => ({ x: 0.123456789 * i, y: 15, r: 0.05 }));
  const [a, b] = dims(await reopen(docOf(lin({}, { _brk: brk(150) }), lin({}, { _brk: brk(3000), _jog: 0.25 }))));
  assert.equal(a._brk.length, 150);
  a._brk.forEach((q, i) => assert.ok(Math.abs(q.x - 0.123456789 * i) < 1e-6 && q.r === 0.05));
  assert.equal(b._jog, 0.25);
});

test('çerçevesiz maske (TEXTMASK) ve ölçü yazısı zemini yeniden açılınca çerçeve kazanmaz', async () => {
  const w = (frame, x) => makeWipeout([[x, 0], [x + 10, 0], [x + 10, 5], [x, 5]], { layer: '0', colorIndex: 256 }, { frame });
  const frames = (d) => d.order.map((id) => d.items.get(id).e).filter((e) => e.type === 'WIPEOUT').map((e) => e._frame !== false);
  assert.deepEqual(frames(await reopen(docOf(w(false, 0)))), [false]);
  const d2 = await reopen(docOf(w(false, 0), w(true, 20), lin({ DIMTFILL: 1 })));
  assert.deepEqual(frames(d2), [false, true]);
  const inDim = [...d2.blocks.values()].filter((b) => /^\*D/.test(b.name)).flatMap((b) => b.entities).filter((e) => e.type === 'WIPEOUT');
  assert.ok(inDim.length && inDim.every((e) => e._frame === false));
});

// ---- ikinci inceleme

test('direction taşıyan MTEXT aynalanınca bir kez yansır (dosyadan açılan yazı)', () => {
  const D = Math.PI / 180, ang = (e) => Math.atan2(e.direction.y, e.direction.x) / D;
  const mt = (a) => ({ type: 'MTEXT', layer: '0', text: 'ABC', insertionPoint: P(10, 0), textHeight: 2, rectWidth: 0, attachmentPoint: 1, direction: P(Math.cos(a * D), Math.sin(a * D)) });
  for (const [a, m, want, ap] of [[0, [-1, 0, 0, 1, 0, 0], 0, 3], [30, [-1, 0, 0, 1, 0, 0], -30, 3], [30, [1, 0, 0, -1, 0, 0], -30, 7]]) {
    const e = mt(a), r = { ...mt(a), rotation: a * D }; delete r.direction;
    withMirrText(0, () => { transformEntity(e, m); transformEntity(r, m); });
    assert.ok(Math.abs(ang(e) - want) < 1e-9, `${a}: ${ang(e)}`);
    assert.equal(e.attachmentPoint, ap); assert.equal(r.attachmentPoint, ap); // rotation'lı yazıyla aynı sonuç
    assert.ok(Math.abs(Math.sin(r.rotation - want * D)) < 1e-9 && Math.cos(r.rotation - want * D) > 0);
  }
});

test('R2007+ ölçü değişkenleri: tamsayı kodları tamsayı, DIMJOGANG radyan, ikinci 70 (DIMTFILLCLR) korunur', async () => {
  const d0 = docOf(lin({}, { styleName: 'S1' })); styleTable(d0).S1 = normalizeStyle({ DIMTXT: 3 }, 'S1');
  // R2007+ kodları kaydın XDATA'sından önceki yerine, çift çift eklenir
  const L0 = writeDxf2004(d0).replaceAll('\r', '').split('\n');
  let at = L0.findIndex((v, i) => i % 2 === 0 && +v === 0 && L0[i + 1] === 'DIMSTYLE' && L0.slice(i, i + 12).includes('S1'));
  assert.ok(at > 0);
  do at += 2; while (+L0[at] !== 0 && +L0[at] < 1000);
  L0.splice(at, 0, '69', '2', '70', '3', '49', '4.0', '290', '1', '90', '1', '50', '0.5235987755982988');
  const src = L0.join('\n');
  const rec = (txt) => { const L = txt.replaceAll('\r', '').split('\n'), o = []; let on = false, cur = []; for (let i = 0; i + 1 < L.length; i += 2) { const c = +L[i], v = L[i + 1]; if (c === 0) { if (on && cur.some((p) => p[0] === 2 && p[1] === 'S1')) o.push(cur); on = v === 'DIMSTYLE'; cur = []; } cur.push([c, v]); } return o[0]; };
  const all = (r, c) => r.filter((p) => p[0] === c).map((p) => p[1]);
  const d = await openDxf(src), S = styleTable(d).S1;
  assert.deepEqual([S.DIMTFILL, S.DIMTFILLCLR, S.DIMFXL, S.DIMFXLON, S.DIMARCSYM, Math.round(S.DIMJOGANG)], [2, 3, 4, 1, 1, 30]);
  assert.deepEqual(all(rec(writeDxf2004(d)), 70), ['0', '3']);
  Object.assign(S, { DIMTFILL: 1, DIMTFILLCLR: 5, DIMFXLON: 0, DIMARCSYM: 2, DIMJOGANG: 60 });
  const r = rec(writeDxf2004(d));
  assert.deepEqual([all(r, 69), all(r, 290), all(r, 90), all(r, 70)], [['1'], ['0'], ['2'], ['0', '5']]);
  assert.ok(Math.abs(+all(r, 50)[0] - Math.PI / 3) < 1e-9);
  const S2 = styleTable(await reopen(d)).S1;
  assert.deepEqual([S2.DIMTFILL, S2.DIMTFILLCLR, S2.DIMFXLON, S2.DIMARCSYM, Math.round(S2.DIMJOGANG)], [1, 5, 0, 2, 60]);
});

test('Standard MLEADERSTYLE ok bloğu (341) DXF\'e yazılır', () => {
  const d = new CadDocument(); mlStyles(d).Standard = mlStyle({ arrow: '_DOT', h: 10 }, 'Standard'); mlStyles(d).B = mlStyle({ arrow: '_OPEN', h: 10 }, 'B');
  const mk = (n) => buildMLeader({ leaders: [[[0, 0], [40, 10]]], landing: [100, 80], text: 'A', style: mlStyles(d)[n], props: { layer: '0', colorIndex: 256 } });
  d.addEntities('t', [mk('Standard'), mk('B')]);
  const L = writeDxf2004(d).replaceAll('\r', '').split('\n'), P2 = [];
  for (let i = 0; i + 1 < L.length; i += 2) P2.push([+L[i], L[i + 1]]);
  const recs = []; for (const p of P2) { if (p[0] === 0) recs.push([]); recs.at(-1)?.push(p); }
  const name = new Map(recs.filter((r) => r[0][1] === 'BLOCK_RECORD').map((r) => [r.find((p) => p[0] === 5)[1], r.find((p) => p[0] === 2)[1]]));
  const st = recs.filter((r) => r[0][1] === 'MLEADERSTYLE').map((r) => r.filter((p) => p[0] === 341).map((p) => name.get(p[1])));
  assert.deepEqual(st, [['_DOT'], ['_OPEN']]);
  const hs = recs.flatMap((r) => r.filter((p) => p[0] === 5 && r[0][1] !== 'DIMSTYLE').map((p) => p[1]));
  assert.equal(new Set(hs).size, hs.length);
});

test('ölçü stili önizlemesi yazıyı kendi hizasında ve stilin yazı tipiyle çizer', () => {
  const el = () => ({ a: {}, kids: [], setAttribute(k, v) { this.a[k] = v; }, append(x) { this.kids.push(x); }, replaceChildren() { this.kids = []; } });
  const old = globalThis.document; globalThis.document = { createElementNS: (_, n) => Object.assign(el(), { n }) };
  try {
    const svg = el(), styles = new Map([['TEKNIK', { name: 'TEKNIK', font: 'arial.ttf', widthFactor: 0.8 }]]);
    drawPreview(svg, normalizeStyle({ DIMTXSTY: 'TEKNIK', DIMDEC: 2 }, 'S'), { styles });
    const tx = svg.kids.filter((x) => x.n === 'text');
    assert.ok(tx.length >= 4);
    for (const x of tx) { assert.equal(x.a['text-anchor'], 'middle'); assert.ok(x.a.dy > 0); assert.match(x.a.transform, /scale\(0\.8 1\)/); }
  } finally { globalThis.document = old; }
  const src = readFileSync(new URL('../src/ext/dimstyle.js', import.meta.url), 'utf8');
  assert.ok(!/doc\.styles\b/.test(src), 'belgenin yazı stilleri doc.textStyles\'tadır');
});

test('eksi açı ve sıfıra yuvarlanan eksi uzunluk doğru yazılır', () => {
  const D = Math.PI / 180, f = (d, o) => fmtAngle(d * D, o);
  assert.equal(f(-0.5, { unit: 1, dec: 2 }), "-0°30'"); assert.equal(f(-0.5, { unit: 1, dec: 4 }), "-0°30'0\"");
  assert.equal(f(-1.5, { unit: 1, dec: 4 }), "-1°30'0\""); assert.equal(f(1.5, { unit: 1, dec: 4 }), "1°30'0\"");
  assert.equal(f(-0.01, { dec: 0 }), '0°'); assert.equal(f(-0.5, { dec: 1, zin: 1 }), '-,5°');
  assert.equal(fmtLength(-0.001, { unit: 5, dec: 4 }), '0'); assert.equal(fmtLength(-0.001, { unit: 4, dec: 4 }), '0"'); assert.equal(fmtLength(-1.5, { unit: 5, dec: 4, frac: 2 }), '-1 1/2');
});

test('hizalı / sığdırılmış ve ters yazının çerçevesi çizimle örtüşür; yaslama ve birleştirme yerini bozmaz', () => {
  const m = (s, h) => textWidth(cleanText(s), h);
  const T = (o) => ({ type: 'TEXT', layer: '0', text: 'ABC', startPoint: P(5, 1), endPoint: P(0, 0), textHeight: 2, rotation: 0, xScale: 1, halign: 0, valign: 0, styleName: 'Standard', ...o });
  // çizilen yazının taban çizgisi uçları ve boyu
  const drawn = (e) => { const p = prims(e).find((q) => q.t === 'text'), w = m(p.str, p.h) * (p.wf || 1), u = [w * Math.cos(p.rot), w * Math.sin(p.rot)], k = p.ha === 'right' ? 1 : 0, a = [p.x - k * u[0], p.y - k * u[1]], b = [a[0] + u[0], a[1] + u[1]]; return { h: p.h, ends: [a, b].sort((x, y) => x[0] - y[0] || x[1] - y[1]) }; };
  const frame = (e) => { const F = textFrame(e, m), C = frameCorners(F); return { h: F.h, ends: [C[0], C[1]].sort((x, y) => x[0] - y[0] || x[1] - y[1]) }; };
  const eq = (a, b) => { assert.ok(Math.abs(a.h - b.h) < 1e-6, `${a.h} ${b.h}`); same(a.ends, b.ends); };
  const list = [];
  for (const ha of [3, 5]) { const f = T({ halign: ha, endPoint: P(15, 1) }); list.push(T({ halign: ha, endPoint: P(15, 11) })); withMirrText(0, () => transformEntity(f, [-1, 0, 0, 1, 0, 0])); list.push(f); }
  for (const g of [2, 4, 6]) list.push(T({ generationFlag: g }), T({ generationFlag: g, halign: 5, endPoint: P(15, 1) }));
  for (const e of list) {
    eq(frame(e), drawn(e));
    const j = structuredClone(e); assert.ok(justifyText(j, 'R', m)); eq(drawn(j), drawn(e));
  }
  const up = frameCorners(textFrame(T({ generationFlag: 4 }), m)); assert.ok(Math.min(...up.map((p) => p[1])) < 0); // baş aşağı yazı çizginin altında
  const mt = textsToMText([list[0]], { measure: m }); assert.ok(Math.abs(mt.textHeight - drawn(list[0]).h) < 1e-6);
});

test('MTEXT: yazılan ^ denetim karakterine dönüşmez, dosyadaki ^J satır sonudur', () => {
  for (const s of ['a^Ib', 'x^', '^\\b', '^{b}', '^ ^', 'x^2', '^\u00a0', 'A^J\nB^', '^\tb']) {
    assert.equal(mtextPlain(plainToMText(s)), s); assert.equal(mtextPlain(serializeMText([...s].map((ch) => (ch === '\n' ? { ch, para: true } : { ch, f: {} })))), s);
    assert.ok(!/\^[@-HJ-_]/.test(plainToMText(s)), plainToMText(s));
  }
  assert.equal(mtextPlain('a^Jb^M^Jc'), 'a\nb\nc');
  const q = prims({ type: 'MTEXT', layer: '0', text: 'a^Jb', insertionPoint: P(0, 0), textHeight: 2, rectWidth: 0, attachmentPoint: 1 }).filter((p) => p.t === 'text').map((p) => p.str);
  assert.deepEqual(q, ['a', 'b']);
});

test('dairesine sığmayıp dışarı çıkan yarıçap / çap yazısı yeniden açılıp çevrilince kaymaz', async () => {
  const o = { arcPoint: P(2, 3), text: 'UZUN YAZI <>' }, d = docOf(rad({}, o), rad({}, { ...o, _kind: 'dia' }), rad({ DIMASZ: 4 }, { arcPoint: P(3, 3) })), d2 = await reopen(d), B = dims(d2);
  d.order.forEach((id, i) => same(pts(prims(d.items.get(id).e, d)), pts(prims(nativizeDim(d2, B[i]), d2)), 1e-4));
});
