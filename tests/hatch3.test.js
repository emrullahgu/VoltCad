// Ü4.7 Tarama 3: desen kütüphanesi (özgün ANSI/ISO/genel), .PAT uyumluluk denetimi, palet küçük resimleri, canlı önizleme,
// çizim sırası (DRAWORDER/TEXTTOFRONT/HATCHTOBACK/HPDRAWORDER), paftada tarama, MATCHPROP tarama özellikleri.
// src/hatchlib.js, src/draworder.js, src/matchprop.js, src/ext/hatch3.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { registry, getSysvar, setSysvar } from '../src/ext-api.js';
import { parsePat, patternToDefLines, patternSegments, BUILTIN_PATTERNS } from '../src/hatchpat.js';
import {
  LIBRARY_PATTERNS, LIBRARY_PAT, patternCategory, paletteEntries, patternMetrics, thumbSegments, previewSegments, lintPat,
  splitLongDashes, hexLines,
} from '../src/hatchlib.js';
import { reorderIds, sameOrder, hatchInsertIndex, idsOfTypes, TEXT_FRONT_TYPES } from '../src/draworder.js';
import { matchProps, matchHatch } from '../src/matchprop.js';
import { lookup, userPatterns, fieldsFor, currentHatchSettings } from '../src/ext/hatch2.js';
import {
  hatchTool, hatchPreview, boundaryPaths, boundaryIdsFor, addHatchesOrdered, applyOrder, drawOrderTool, drawOrderKey, textToFront, hatchToBack,
  applyPatternTo, installHatch3,
} from '../src/ext/hatch3.js';
import { REVIEW_ALLOW, REVIEW_DENY } from '../src/review/mode.js';

const near = (a, b, t = 1e-6) => Math.abs(a - b) <= t;
const rect = (x0, y0, x1, y1, extra = {}) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, vertices: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], ...extra });
const line = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 } });
const text = (x, y, s) => ({ type: 'TEXT', layer: '0', colorIndex: 256, startPoint: { x, y }, text: s, textHeight: 2.5 });
const sq = (x, y, s) => [x, y, x + s, y, x + s, y + s, x, y + s];
const segsOf = (pat, ring, o = {}) => patternSegments([ring], patternToDefLines(pat, o).map((l) => ({ ...l, dashes: l.dashLengths })));
const totalLen = (segs) => segs.reduce((a, s) => a + Math.hypot(s[2] - s[0], s[3] - s[1]), 0);
const VIEW = [-100, -100, 600, 400];

// ---------------------------------------------------------------- kütüphane
test('kütüphane: tüm desenler ayrıştırılır, yerleşik adlarla çakışmaz, kategoriler doğru, .PAT uyarısı yok', () => {
  const r = parsePat(LIBRARY_PAT);
  assert.equal(r.errors.length, 0);
  assert.equal(r.patterns.length, LIBRARY_PATTERNS.size);
  assert.ok(LIBRARY_PATTERNS.size >= 30);
  for (const n of ['ANSI33', 'ANSI34', 'ANSI35', 'ANSI36', 'ANSI38', 'ISO02W100', 'ISO15W100', 'HEX', 'BRICK', 'EARTH', 'TRIANG', 'AR-SAND', 'AR-CONC']) assert.ok(LIBRARY_PATTERNS.has(n), n);
  for (const n of LIBRARY_PATTERNS.keys()) assert.ok(!BUILTIN_PATTERNS.has(n), `çakışma: ${n}`);
  assert.deepEqual(lintPat(LIBRARY_PAT), []);                                        // AutoCAD'in eski sürümleri de okur (≤ 6 kesik öğesi)
  for (const p of LIBRARY_PATTERNS.values()) for (const l of p.lines) assert.ok(l.dashes.length <= 6, p.name);
  assert.match(LIBRARY_PAT, /acad\.pat \/ acadiso\.pat içeriği kullanılmamıştır/);
  assert.equal(patternCategory('ANSI33'), 'ANSI');
  assert.equal(patternCategory('ANSI31'), 'ANSI');                                  // yerleşik
  assert.equal(patternCategory('ISO07W100'), 'ISO');
  assert.equal(patternCategory('HEX'), 'GENEL');
  assert.equal(patternCategory('VC_TUGLA'), 'VOLTCAD');
  assert.equal(patternCategory('SOLID'), 'SOLID');
  assert.equal(patternCategory('BENIM', { user: new Map([['BENIM', {}]]) }), 'USER');
  // hatch2 arama zinciri kütüphaneyi görür; HPNAME kütüphane desenini kabul eder
  assert.equal(lookup('hex').name, 'HEX');
  const old = getSysvar('HPNAME');
  setSysvar('HPNAME', 'iso04w100'); assert.equal(getSysvar('HPNAME'), 'ISO04W100');
  setSysvar('HPNAME', old);
  // kütüphane deseni "öntanımlı" sayılır (DXF 76 = 1), kullanıcı deseni özel (2)
  const f = fieldsFor({ ...currentHatchSettings(), kind: 'pattern', patternName: 'HEX', patternObj: null, originMode: 'current' }, [{ boundaryPathTypeFlag: 3, isClosed: true, vertices: [] }]);
  assert.equal(f.patternName, 'HEX'); assert.equal(f.patternType, 1); assert.equal(f.definitionLines.length, 3);
});

test('ISO desenleri: uzun kesik dizisi aynı doğruda evre kaydırmalı satırlara bölünür, görünüm değişmez', () => {
  const orig = { angle: 0, x: 0, y: 0, dx: 0, dy: 5, dashes: [12, -3, 12, -3, 0.5, -3, 0.5, -3, 0.5, -3] };
  const parts = splitLongDashes(orig);
  assert.equal(parts.length, 2);
  for (const p of parts) assert.ok(p.dashes.length <= 6);
  for (const p of parts) assert.ok(near(p.dashes.reduce((a, v) => a + Math.abs(v), 0), 40.5));  // aynı döngü boyu
  const ring = sq(-3.3, -7.1, 97);
  const a = segsOf({ lines: [orig] }, ring), b = segsOf({ lines: parts }, ring);
  assert.ok(near(totalLen(a), totalLen(b), 1e-6));
  assert.equal(a.length, b.length);
  // açılı satır (45°) da: taban noktası çizgi yönünde kayar
  const o45 = { ...orig, angle: 45, dx: 2 };
  assert.ok(near(totalLen(segsOf({ lines: [o45] }, ring)), totalLen(segsOf({ lines: splitLongDashes(o45) }, ring)), 1e-6));
  // çift olmayan dizi / kısa dizi dokunulmaz
  assert.equal(splitLongDashes({ ...orig, dashes: [1, -1] }).length, 1);
  assert.equal(splitLongDashes({ ...orig, dashes: [1, 2, -1, -1, 1, -1, 1, -1] }).length, 1);
});

test('HEX: kenarlar a boyunda, iç köşelerde tam üç kenar buluşur (düzgün altıgen döşeme)', () => {
  const a = 3;
  const segs = segsOf({ lines: hexLines(a) }, sq(-40, -40, 80));
  const inner = segs.filter((s) => s.every((v) => Math.abs(v) < 30));
  assert.ok(inner.length > 100);
  for (const s of inner) assert.ok(near(Math.hypot(s[2] - s[0], s[3] - s[1]), a, 1e-6), 'kenar boyu');
  const deg = new Map();
  const key = (x, y) => `${Math.round(x * 1e5)},${Math.round(y * 1e5)}`;
  for (const s of segs) for (const [x, y] of [[s[0], s[1]], [s[2], s[3]]]) deg.set(key(x, y), (deg.get(key(x, y)) || 0) + 1);
  let checked = 0;
  for (const [k, n] of deg) { const [x, y] = k.split(',').map((v) => +v / 1e5); if (Math.abs(x) < 25 && Math.abs(y) < 25) { assert.equal(n, 3, `köşe ${k}`); checked++; } }
  assert.ok(checked > 50);
});

test('BRICK / EARTH / TRIANG: tuğla derzleri yarım şaşırtmalı, sepet örgüsü dama düzeninde, üçgenler eşkenar', () => {
  const brick = LIBRARY_PATTERNS.get('BRICK');
  const segs = segsOf(brick, sq(0.01, 0.01, 50));
  const vert = segs.filter((s) => near(s[0], s[2]) && !near(s[1], s[3]));
  const rowX = (j) => vert.filter((s) => s[1] >= j * 6.35 - 1e-6 && s[3] <= (j + 1) * 6.35 + 1e-6 && Math.abs(s[3] - s[1]) > 6).map((s) => +s[0].toFixed(4)).sort((p, q) => p - q);
  const r1 = rowX(1), r2 = rowX(2);
  assert.ok(r1.length >= 3 && r2.length >= 3);
  assert.ok(near(r1[1] - r1[0], 12.7, 1e-4));                                         // aynı sırada derz aralığı tuğla boyu
  assert.ok(near(Math.abs(r2[0] - r1[0]) % 12.7, 6.35, 1e-4));                          // komşu sıra yarım kaydırmalı
  // EARTH: hücre (0,0) yatay, (1,0) düşey çizgili
  const earth = segsOf(LIBRARY_PATTERNS.get('EARTH'), sq(0.001, 0.001, 24));
  const inCell = (s, i, j) => Math.min(s[0], s[2]) >= i * 6 - 1e-6 && Math.max(s[0], s[2]) <= i * 6 + 6 + 1e-6 && Math.min(s[1], s[3]) >= j * 6 - 1e-6 && Math.max(s[1], s[3]) <= j * 6 + 6 + 1e-6;
  const kind = (i, j) => { const c = earth.filter((s) => inCell(s, i, j) && Math.hypot(s[2] - s[0], s[3] - s[1]) > 5); return c.length === 3 ? (near(c[0][1], c[0][3]) ? 'H' : 'V') : '?'; };
  assert.equal(kind(1, 1), 'H'); assert.equal(kind(2, 1), 'V'); assert.equal(kind(1, 2), 'V'); assert.equal(kind(2, 2), 'H');
  // TRIANG: 0° ve 60° ailelerinin kesişimlerinden 120° ailesi de geçer
  const tri = LIBRARY_PATTERNS.get('TRIANG');
  const h = 6 * Math.sqrt(3) / 2;
  for (const l of tri.lines) assert.ok(near(l.dy, h, 1e-6));
});

test('palet: liste, kategori, arama, kullanıcı deseni; küçük resim alan içinde ve yeterince seyrek', () => {
  const all = paletteEntries({});
  assert.ok(all.length >= BUILTIN_PATTERNS.size + LIBRARY_PATTERNS.size - 1);
  assert.equal(all[0].cat, 'SOLID');
  assert.ok(paletteEntries({ category: 'ISO' }).every((e) => e.cat === 'ISO'));
  assert.equal(paletteEntries({ category: 'ISO' }).length, 14);
  assert.deepEqual(paletteEntries({ query: 'altıgen' }).map((e) => e.name), ['HEX']);
  assert.deepEqual(paletteEntries({ query: 'iso07' }).map((e) => e.name), ['ISO07W100']);
  const user = new Map([['ZZ', { name: 'ZZ', desc: 'deneme', lines: [{ angle: 0, x: 0, y: 0, dx: 0, dy: 1, dashes: [] }] }]]);
  assert.equal(paletteEntries({ user, category: 'USER' })[0].name, 'ZZ');
  for (const e of all) {
    const r = thumbSegments(e.pattern, 64, 44);
    if (e.name === 'SOLID') { assert.equal(r.solid, true); continue; }
    assert.ok(r.segs.length > 0, `boş küçük resim: ${e.name}`);
    for (const s of r.segs) for (let i = 0; i < 4; i++) assert.ok(s[i] >= -1e-6 && s[i] <= (i % 2 ? 44 : 64) + 1e-6, e.name);
    assert.ok(patternMetrics(e.pattern).minStep * r.scale >= 2.5 - 1e-9, `çok sık: ${e.name}`);
  }
});

test('.PAT uyumluluk denetimi: uzun ad, uzun başlık, 6+ kesik, yinelenen ad, sıfır döngü', () => {
  const w = lintPat(`*${'A'.repeat(32)}\n0,0,0,0,1\n*B, ${'x'.repeat(90)}\n0,0,0,0,1,1,-1,1,-1,1,-1,1,-1\n*B\n0,0,0,0,1,0,0\n`);
  const msgs = w.map((x) => x.msg).join(' | ');
  assert.match(msgs, /31 karakterden uzun/);
  assert.match(msgs, /80 karakterden uzun/);
  assert.match(msgs, /8 kesik öğesi/);
  assert.match(msgs, /birden çok kez tanımlı \(satır 3\)/);
  assert.match(msgs, /sıfır uzunlukta/);
  assert.deepEqual(lintPat('; yorum\n*A, a\n45, 0,0, 0,3.175\n'), []);
});

// ---------------------------------------------------------------- canlı önizleme
test('önizleme: desen çizgileri, adalar (Normal / Yok say), dolu, gradyan, aşırı sık desen', () => {
  const S = { ...currentHatchSettings(), kind: 'pattern', patternName: 'ANSI31', patternObj: null, scale: 1, angle: 0, style: 0, originMode: 'current' };
  const outer = { outer: sq(0, 0, 100), islands: [sq(40, 40, 20)] };
  const paths = boundaryPaths(new CadDocument(), [], [outer]);
  assert.equal(paths.length, 2);
  const pv = hatchPreview(paths, S, 4);
  assert.ok(pv.segs.length > 20 && !pv.fill);
  const midIn = (s) => { const x = (s[0] + s[2]) / 2, y = (s[1] + s[3]) / 2; return x > 41 && x < 59 && y > 41 && y < 59; };
  assert.ok(!pv.segs.some(midIn), 'ada boş kalmalı');
  const pvIgnore = hatchPreview(paths, { ...S, style: 2 }, 4);
  assert.ok(pvIgnore.segs.some(midIn), 'Yok say: ada taranır');
  assert.equal(hatchPreview(paths, { ...S, kind: 'solid' }, 4).fill, 'solid');
  assert.equal(hatchPreview(paths, { ...S, kind: 'gradient' }, 4).fill, 'gradient');
  const dense = hatchPreview(paths, S, 0.1);                                               // 3,175 aralık × 0,1 px < 3 px
  assert.equal(dense.dense, true); assert.equal(dense.segs.length, 0);
  assert.deepEqual(previewSegments([], {}).segs, []);
  const capped = previewSegments([sq(0, 0, 100)], { definitionLines: patternToDefLines(BUILTIN_PATTERNS.get('ANSI31'), { scale: 0.05 }) }, { pxPerUnit: 100, maxSegs: 50 });
  assert.equal(capped.segs.length, 50); assert.equal(capped.dense, true);
  const over = previewSegments([sq(0, 0, 1000)], { definitionLines: patternToDefLines(BUILTIN_PATTERNS.get('ANSI31'), { scale: 0.05 }) }, { pxPerUnit: 100 });
  assert.equal(over.segs.length, 0); assert.equal(over.dense, true);                      // çizgi sınırı aşıldı → ton
  const tiny = previewSegments([sq(0.1, 0.1, 0.5)], { definitionLines: patternToDefLines(LIBRARY_PATTERNS.get('ISO03W100'), {}) }, { pxPerUnit: 10 });
  assert.equal(tiny.dense, false);                                                         // alan desen aralığından küçük: boş
});

// ---------------------------------------------------------------- çizim sırası
test('reorderIds / hatchInsertIndex / idsOfTypes', () => {
  const o = [1, 2, 3, 4, 5, 6];
  assert.deepEqual(reorderIds(o, [5, 2], 'back'), [2, 5, 1, 3, 4, 6]);
  assert.deepEqual(reorderIds(o, [2, 5], 'front'), [1, 3, 4, 6, 2, 5]);
  assert.deepEqual(reorderIds(o, [1, 2], 'above', [4]), [3, 4, 1, 2, 5, 6]);
  assert.deepEqual(reorderIds(o, [6], 'under', [3, 5]), [1, 2, 6, 3, 4, 5]);
  assert.deepEqual(reorderIds(o, [6], 'above', [2, 4]), [1, 2, 3, 4, 6, 5]);
  assert.equal(reorderIds(o, [9], 'front'), null);
  assert.equal(reorderIds(o, [1], 'above', [1]), null);                                  // başvuru taşınanların içinde
  assert.ok(sameOrder(o, [1, 2, 3, 4, 5, 6]) && !sameOrder(o, [1, 2]));
  assert.equal(hatchInsertIndex(o, [3, 5], 0), -1);
  assert.equal(hatchInsertIndex(o, [3, 5], 1), 0);
  assert.equal(hatchInsertIndex(o, [3, 5], 2), -1);
  assert.equal(hatchInsertIndex(o, [3, 5], 3), 2);
  assert.equal(hatchInsertIndex(o, [3, 5], 4), 5);
  assert.equal(hatchInsertIndex(o, [], 3), -1);
  const items = new Map(o.map((id) => [id, { e: { type: id % 2 ? 'TEXT' : 'LINE' } }]));
  assert.deepEqual(idsOfTypes(o, items, TEXT_FRONT_TYPES.T), [1, 3, 5]);
  assert.equal(drawOrderKey('ü'), 'above'); assert.equal(drawOrderKey('U'), 'under'); assert.equal(drawOrderKey('ön'), 'front');
  assert.equal(drawOrderKey('ar'), 'back'); assert.equal(drawOrderKey('al'), 'under'); assert.equal(drawOrderKey('a'), 'above'); assert.equal(drawOrderKey('x'), null);
});

test('applyOrder / TEXTTOFRONT / HATCHTOBACK: tek geri alma adımı, yinele, değişiklik yoksa adım yok', () => {
  const doc = new CadDocument();
  const [t1, l1, h1, l2] = doc.addEntities('x', [text(0, 0, 'A'), line(0, 0, 1, 1), { ...rect(0, 0, 1, 1), type: 'HATCH', boundaryPaths: [], patternName: 'SOLID', solidFill: 1 }, line(2, 2, 3, 3)]);
  const n0 = doc.undoStack.length;
  assert.equal(textToFront(doc, 'A'), 1);
  assert.deepEqual(doc.order, [l1, h1, l2, t1]);
  assert.equal(doc.undoStack.length, n0 + 1);
  assert.equal(textToFront(doc, 'A'), 0);                                                // zaten önde
  assert.equal(doc.undoStack.length, n0 + 1);
  assert.equal(hatchToBack(doc), 1);
  assert.deepEqual(doc.order, [h1, l1, l2, t1]);
  doc.undo(); assert.deepEqual(doc.order, [l1, h1, l2, t1]);
  doc.undo(); assert.deepEqual(doc.order, [t1, l1, h1, l2]);
  doc.redo(); assert.deepEqual(doc.order, [l1, h1, l2, t1]);
  assert.equal(textToFront(doc, 'D'), 0);
  assert.equal(applyOrder(doc, null, 'x'), false);
});

// ---------------------------------------------------------------- sahte editör
function fakeEditor(doc, { inLayout = false } = {}) {
  const msgs = [];
  const ed = {
    doc, sel: new Set(), tool: null, msgs, lastCommand: null,
    selectionChanged() {}, setPrompt(p) { if (this.tool) this.tool.prompt = p; },
    tol: (px) => px / 2, hitHook: null,
    hitTest(x, y, tol, filter) { const id = this.hitHook?.(x, y); if (id == null) return null; return !filter || filter(doc.items.get(id)) ? id : null; },
    newEntityProps: () => ({ layer: '0', colorIndex: 256 }),
    r: { view: { s: 2, cx: 0, cy: 0 }, viewRect: () => VIEW, request() {}, toScreen: (x, y) => [x * 2, -y * 2] },
    app: { inLayout, message: (s, e) => msgs.push([s, !!e]), prompt() {}, onTool() {}, askHatch: async () => ({ kind: 'pattern', patternName: 'HEX', pattern: 'HEX', scale: 1, angle: 0, assoc: true, style: 0, originMode: 'current', separate: false, gradient: {} }) },
    finishTool(m) { if (m) msgs.push([m, false]); this.tool = null; },
    cancel() { this.tool?.cancel?.(); this.tool = null; },
    run: null,
  };
  return ed;
}
const fakeCtx = () => { const calls = { moveTo: 0, lineTo: 0, fill: 0, stroke: 0 }; return { calls, save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() { calls.moveTo++; }, lineTo() { calls.lineTo++; }, fill() { calls.fill++; }, stroke() { calls.stroke++; }, setLineDash() {} }; };

test('TARA aracı: nesne + iç nokta seçimi, canlı önizleme, DE/OL/AC/G seçenekleri, HPDRAWORDER=3 → sınırın arkasında, tek geri alma', async () => {
  const doc = new CadDocument();
  const [bg, r1] = doc.addEntities('x', [line(-50, -50, -40, -40), rect(0, 0, 50, 30)]);
  doc.addEntities('y', [line(100, 0, 160, 0), line(160, 0, 160, 40), line(160, 40, 100, 40), line(100, 40, 100, 0)]);
  const ed = fakeEditor(doc);
  const old = { n: getSysvar('HPNAME'), s: getSysvar('HPSCALE'), a: getSysvar('HPANG'), d: getSysvar('HPDRAWORDER'), q: getSysvar('HPQUICKPREVIEW') };
  try {
    setSysvar('HPDRAWORDER', 3);
    const tool = ed.tool = hatchTool(ed); tool.name = 'hatch';
    assert.match(tool.prompt, /0 sınır/);
    ed.hitHook = (x, y) => (x === 1 && y === 1 ? r1 : null);
    tool.onPoint([1, 1]);                                                                  // kapalı nesne
    assert.ok(ed.sel.has(r1));
    tool.onPoint([130, 20]);                                                               // dört çizginin kapattığı alan (iç nokta)
    assert.match(tool.prompt, /2 sınır/);
    // seçenekler: desen adı, ölçek, açı
    assert.equal(tool.onValue('DE'), true); assert.match(tool.prompt, /Desen adı/);
    assert.equal(tool.onValue('ansi33'), true); assert.equal(getSysvar('HPNAME'), 'ANSI33');
    assert.equal(tool.onValue('OL'), true); tool.onValue('2'); assert.equal(getSysvar('HPSCALE'), 2);
    assert.equal(tool.onValue('AÇ'), true); tool.onValue('15'); assert.equal(getSysvar('HPANG'), 15);
    assert.equal(tool.onValue('DE'), true); assert.equal(tool.onValue('YOKBOYLE'), true); assert.ok(ed.msgs.some(([m, e]) => e && /Desen bulunamadı/.test(m)));
    assert.equal(tool.onValue('XYZ'), false);                                              // bilinmeyen: diğer seçenek işleyicilerine kalır
    assert.match(tool.prompt, /ANSI33 2/);
    // canlı önizleme çizilir (iki sınırın desen çizgileri)
    const ctx = fakeCtx();
    setSysvar('HPQUICKPREVIEW', 0);
    tool.preview(ctx, ed.r, [0, 0]);
    assert.ok(ctx.calls.moveTo > 20 && ctx.calls.stroke >= 2);
    // G: son sınırı geri al, sonra yeniden seç
    tool.onValue('G'); assert.match(tool.prompt, /1 sınır/);
    tool.onPoint([130, 20]);
    const n0 = doc.undoStack.length;
    await tool.finish();
    assert.equal(doc.undoStack.length, n0 + 1);                                            // tek geri alma adımı
    const hs = doc.order.map((id) => doc.items.get(id).e).filter((e) => e.type === 'HATCH');
    assert.equal(hs.length, 1);
    assert.equal(hs[0].patternName, 'HEX');                                                // iletişim kutusu sonucu
    const hi = doc.order.findIndex((id) => doc.items.get(id).e.type === 'HATCH');
    assert.ok(hi < doc.order.indexOf(r1), 'tarama sınırın arkasında');
    assert.ok(hi > doc.order.indexOf(bg), 'ilgisiz nesnenin altına inmez');
    assert.equal(ed.tool, null);
    assert.ok(ed.msgs.some(([m]) => /Tarama eklendi: HEX/.test(m)));
    doc.undo();
    assert.equal(doc.order.map((id) => doc.items.get(id).e).filter((e) => e.type === 'HATCH').length, 0);
  } finally {
    setSysvar('HPNAME', old.n); setSysvar('HPSCALE', old.s); setSysvar('HPANG', old.a); setSysvar('HPDRAWORDER', old.d); setSysvar('HPQUICKPREVIEW', old.q);
  }
});

test('TARA aracı: hızlı önizleme (imleç bekleyince alanın önizlemesi), boş Enter aracı bitirir', async () => {
  const doc = new CadDocument();
  doc.addEntities('x', [rect(0, 0, 40, 40)]);
  const ed = fakeEditor(doc);
  const q = getSysvar('HPQUICKPREVIEW');
  try {
    setSysvar('HPQUICKPREVIEW', 1);
    const tool = ed.tool = hatchTool(ed); tool.name = 'hatch';
    const c1 = fakeCtx();
    tool.preview(c1, ed.r, [20, 20]);
    assert.equal(c1.calls.moveTo, 0);
    await new Promise((res) => setTimeout(res, 420));
    const c2 = fakeCtx();
    tool.preview(c2, ed.r, [20, 20]);
    assert.ok(c2.calls.moveTo > 5, 'bekleyen imlecin alanı önizlenir');
    const c3 = fakeCtx();
    tool.preview(c3, ed.r, [200, 200]);                                                    // imleç kaydı: önizleme silinir
    assert.equal(c3.calls.moveTo, 0);
    tool.cancel();
    await tool.finish();
    assert.equal(ed.tool, null);
  } finally { setSysvar('HPQUICKPREVIEW', q); }
});

test('addHatchesOrdered / boundaryIdsFor: HPDRAWORDER 1/2/4, tohum bölgesinin sınır çizgileri', () => {
  const doc = new CadDocument();
  const ids = doc.addEntities('x', [line(0, 0, 10, 0), line(10, 0, 10, 10), line(10, 10, 0, 10), line(0, 10, 0, 0), line(50, 50, 60, 60)]);
  const h = { type: 'HATCH', layer: '0', patternName: 'SOLID', solidFill: 1, boundaryPaths: boundaryPaths(doc, [], [{ outer: sq(0, 0, 10) }]), numberOfBoundaryPaths: 1 };
  const b = boundaryIdsFor(doc, [h]);
  assert.deepEqual(b.sort((p, q) => p - q), ids.slice(0, 4));
  const [a1] = addHatchesOrdered(doc, 'h', [structuredClone(h)], b, 4);
  assert.equal(doc.order.indexOf(a1), 4);
  const [a2] = addHatchesOrdered(doc, 'h', [structuredClone(h)], b, 1);
  assert.equal(doc.order.indexOf(a2), 0);
  const [a3] = addHatchesOrdered(doc, 'h', [structuredClone(h)], b, 2);
  assert.equal(doc.order.at(-1), a3);
  doc.undo(); doc.undo();
  doc.redo();
  assert.equal(doc.order.indexOf(a2), 0);                                                  // yinelemede aynı konum
});

test('DRAWORDER aracı: üstüne / altına / en üste / en alta (Enter), geri alınır', () => {
  const doc = new CadDocument();
  const [a, b, c, d] = doc.addEntities('x', [line(0, 0, 1, 0), line(0, 1, 1, 1), line(0, 2, 1, 2), line(0, 3, 1, 3)]);
  const ed = fakeEditor(doc);
  ed.sel = new Set([a]);
  let tool = ed.tool = drawOrderTool(ed);
  assert.match(tool.prompt, /Nesnelerin üstüne/);
  tool.onValue('Ü');
  ed.hitHook = () => c;
  tool.onPoint([0, 2]);
  tool.finish();
  assert.deepEqual(doc.order, [b, c, a, d]);
  ed.sel = new Set([d]);
  tool = ed.tool = drawOrderTool(ed);
  tool.finish();                                                                           // Enter = en alta
  assert.deepEqual(doc.order, [d, b, c, a]);
  ed.sel = new Set([d]);
  tool = ed.tool = drawOrderTool(ed); tool.onValue('ÖN');
  assert.deepEqual(doc.order, [b, c, a, d]);
  ed.sel = new Set([d]);
  tool = ed.tool = drawOrderTool(ed); tool.onValue('AL'); ed.hitHook = () => b; tool.onPoint([0, 1]); tool.finish();
  assert.deepEqual(doc.order, [d, b, c, a]);
  ed.sel = new Set([a]);
  tool = ed.tool = drawOrderTool(ed); tool.onValue('qq');
  assert.ok(ed.msgs.some(([m, e]) => e && /Geçersiz seçenek/.test(m)));
  doc.undo(); doc.undo(); doc.undo(); doc.undo();
  assert.deepEqual(doc.order, [a, b, c, d]);
});

test('kurulum: DRAWORDER yönlendirilir, paftada TARA başlar, Alta/Üste düğmeleri geri alınabilir', () => {
  const doc = new CadDocument();
  const [a, b] = doc.addEntities('x', [line(0, 0, 1, 0), line(0, 1, 1, 1)]);
  const ed = fakeEditor(doc, { inLayout: true });
  const ran = [];
  ed.run = (c) => { ran.push(c); };
  const toasts = [];
  installHatch3({ app: ed.app, editor: ed, toast: (m) => toasts.push(m) });
  ed.run('DRAWORDER'); ed.run('dr');
  assert.deepEqual(ran, ['CIZIMSIRASI', 'CIZIMSIRASI']);
  ed.run('HATCH');                                                                         // paftada çekirdek yerine bu araç
  assert.equal(ed.tool?.name, 'hatch'); assert.equal(ed.lastCommand, 'hatch');
  ed.cancel();
  ed.app.inLayout = false;
  ed.run('HATCH'); assert.deepEqual(ran.at(-1), 'HATCH');                                  // modelde olağan yol (eylem)
  ed.run('LINE'); assert.equal(ran.at(-1), 'LINE');
  ed.sel = new Set([a]);
  ed.app.drawOrder('front');
  assert.deepEqual(doc.order, [b, a]);
  doc.undo(); assert.deepEqual(doc.order, [a, b]);
  ed.sel = new Set();
  ed.app.drawOrder('back'); assert.ok(toasts.some((m) => /Önce nesne seçin/.test(m)));
  // TARA eylemi kayıtlı (çekirdek aracın yerine canlı önizlemeli araç)
  assert.equal(typeof registry.actions.hatch, 'function');
});

test('desen uygulama (palet → seçili taramalar): ölçek/açı korunur, tek adım', () => {
  const doc = new CadDocument();
  const S = { ...currentHatchSettings(), kind: 'pattern', patternName: 'ANSI31', patternObj: null, scale: 2, angle: 30, style: 0, assoc: false, originMode: 'current' };
  const [hid] = doc.addEntities('h', [{ layer: '0', colorIndex: 256, ...fieldsFor(S, boundaryPaths(doc, [], [{ outer: sq(0, 0, 20) }])) }]);
  const ed = fakeEditor(doc);
  assert.equal(applyPatternTo(ed, [hid], 'hex'), 1);
  const e = doc.items.get(hid).e;
  assert.equal(e.patternName, 'HEX'); assert.equal(e.patternScale, 2); assert.ok(near(e.patternAngle, 30 * Math.PI / 180));
  assert.equal(e.definitionLines.length, 3);
  assert.equal(applyPatternTo(ed, [hid], 'SOLID'), 1);
  assert.equal(doc.items.get(hid).e.solidFill, 1);
  doc.undo(); doc.undo();
  assert.equal(doc.items.get(hid).e.patternName, 'ANSI31');
});

// ---------------------------------------------------------------- MATCHPROP
test('MATCHPROP tarama: gradyan ve çift tarama aktarılır; orijin HPINHERIT 0 korunur, 1 aktarılır', () => {
  const base = { ...currentHatchSettings(), kind: 'pattern', patternObj: null, style: 0, originMode: 'xy' };
  const paths = boundaryPaths(new CadDocument(), [], [{ outer: sq(0, 0, 50) }]);
  const src = { layer: 'A', colorIndex: 1, ...fieldsFor({ ...base, patternName: 'ANSI31', scale: 2, angle: 30, origin: { x: 5, y: 7 } }, paths) };
  const dst = { layer: 'B', colorIndex: 3, ...fieldsFor({ ...base, patternName: 'HEX', scale: 1, angle: 0, origin: { x: -3, y: 1 } }, paths) };
  const { e, changed } = matchProps(src, dst);
  assert.ok(changed.includes('hatch'));
  assert.equal(e.patternName, 'ANSI31'); assert.equal(e.patternScale, 2);
  assert.deepEqual(e._hatchOrigin, { x: -3, y: 1 });                                        // hedef orijini korunur
  // desen çizgileri hedef orijininden geçer: aynı aile, kaynak tabanından farklı
  const L0 = e.definitionLines[0], S0 = src.definitionLines[0];
  assert.ok(near(L0.angle, S0.angle) && near(L0.offset.x, S0.offset.x) && near(L0.offset.y, S0.offset.y));
  assert.ok(near(L0.base.x, -3) && near(L0.base.y, 1));
  const inh = matchProps(src, dst, { hpInherit: 1 }).e;
  assert.deepEqual(inh._hatchOrigin, { x: 5, y: 7 }); assert.deepEqual(inh.definitionLines, src.definitionLines);
  // gradyan → desenli hedef; desen alanları temizlenir/gradyan alanları gelir
  const g = { layer: '0', ...fieldsFor({ ...base, kind: 'gradient', gradient: { name: 'SPHERICAL', angle: 0, centered: true, one: false, tint: 1, color1: '#ff0000', color2: '#00ff00' } }, paths) };
  const eg = matchProps(g, dst).e;
  assert.equal(eg.gradientFlag, 1); assert.equal(eg.gradientName, 'SPHERICAL'); assert.equal(eg.solidFill, 1); assert.equal(eg.definitionLines.length, 0);
  const back = matchHatch(structuredClone(eg), dst);
  assert.equal(back.gradientFlag, undefined); assert.equal(back.patternName, 'HEX');
  // çift (_USER)
  const u = { ...fieldsFor({ ...base, kind: 'user', scale: 3, angle: 0, double: true, origin: { x: 0, y: 0 } }, paths) };
  assert.equal(matchProps(u, dst).e.patternDouble, true);
});

test('inceleme modu: yeni komutlar sınıflandırılmış; kullanıcı kütüphanesi değişmedi', () => {
  for (const n of ['sv_hpdraworder', 'sv_hpquickpreview', 'sv_hpinherit', 'hppalette', 'draworder2', 'texttofront', 'hatchtoback']) {
    assert.ok(REVIEW_DENY.includes(n) && !REVIEW_ALLOW.includes(n), n);
    assert.ok(registry.tools[n] || registry.actions[n], `kayıtlı değil: ${n}`);
  }
  for (const c of ['HPPALETTE', 'TARAMAPALETI', 'CIZIMSIRASI', 'TEXTTOFRONT', 'HATCHTOBACK', 'HPDRAWORDER', 'HPINHERIT', 'HPQUICKPREVIEW']) assert.ok(registry.commands[c], c);
  assert.equal(userPatterns.size, 0);
});
