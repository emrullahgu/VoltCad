// Yazı araçları (TCASE, TXT2MTXT, JUSTIFYTEXT, SCALETEXT, TEXTMASK), MTEXT madde imi / sekme / sütun / zemin, düşey yazı,
// ölçü stili sekmeleri. Kod: src/text/convert.js, textdraw.js, paraprops.js, src/ext/texttools.js, src/ui/dimstyletabs.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { tess, I, textWidth, cleanText } from '../src/geometry.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/dimstyle.js';
import '../src/ext/annot.js';
import { tcaseTool, txt2mtxtTool, justifyTextTool, scaleTextTool, textMaskTool, textUnmaskTool, masksOf } from '../src/ext/texttools.js';
import { caseText, textFrame, frameCorners, textsToMText, justifyText } from '../src/text/convert.js';
import { MTextBuffer } from '../src/text/buffer.js';
import { layoutMText } from '../src/text/mtextlayout.js';
import { paraProps } from '../src/text/paraprops.js';
import { parseMText, serializeMText, mtextPlain } from '../src/text/mtext.js';
import { idle, postInput, previewDims, TABS } from '../src/ui/dimstyletabs.js';
import { DS_VARS, normalizeStyle } from '../src/dimstyle.js';
import { EXT_VARS } from '../src/dim/vars.js';
import { reopen } from './_dimrt.mjs';
import { spellIssues, applySpelling } from '../src/text/spell.js';
import { updateAllFields } from '../src/fields.js';
import { transformEntity } from '../src/document.js';
import { scale } from '../src/geometry.js';

const P = (x, y) => ({ x, y, z: 0 }), TAB = '\t';
const T = (text, x = 0, y = 0, o = {}) => ({ type: 'TEXT', layer: '0', text, startPoint: P(x, y), endPoint: P(0, 0), textHeight: 2.5, rotation: 0, xScale: 1, halign: 0, valign: 0, styleName: 'Standard', ...o });
const M = (text, o = {}) => ({ type: 'MTEXT', layer: '0', text, insertionPoint: P(0, 0), textHeight: 2.5, rectWidth: 0, attachmentPoint: 1, rotation: 0, styleName: 'Standard', lineSpacing: 1, ...o });
const measure = (s, h) => textWidth(cleanText(s), h);
const near = (a, b, tol = 1e-6, m = '') => assert.ok(Math.abs(a - b) < tol, `${m} ${a} ≠ ${b}`);
function editor(doc, sel = []) {
  const log = [];
  return { doc, sel: new Set(sel), log, app: { message: (s) => log.push(s) }, ucs: null, tool: null, cursor: [0, 0], tol: () => 1, selectionChanged() {}, setPrompt() {}, requestOverlay() {},
    toU: (p) => p, rotU: (p) => p, newEntityProps: () => ({ layer: '0', colorIndex: 256 }), finishTool(m) { this.done = true; if (m) log.push(m); }, r: { view: { s: 1 } },
    hitTest: () => null, defaultTextHeight: () => 2.5 };
}
const prims = (e, o = {}) => { const out = []; tess(e, { m: I, layer: null, color: null, blocks: new Map(), depth: 0, ...o }, out); return out; };

test('SPELL: seçim, Türkçe ve İngilizce öneriler, biçim ve alanlar, kilitli katman, tek geri alma', () => {
  const doc = new CadDocument();
  doc.addLayer('K');
  const ids = doc.addEntities('y', [T('%%uELEKTİRİK%%u ADP-1'), M('{\\C1;Yanlız}\\Pherkez \\S1/2; \\Lherkez\\l'),
    T('recieve', 0, 30), T('herkez', 0, 40, { _fld: '%<OZEL:Ad>%' }), T('herkez', 0, 50, { layer: 'K' })]);
  doc.layers.get('K').locked = true;
  const issues = spellIssues(doc);
  assert.deepEqual(issues.map((m) => m.suggestion), ['ELEKTRİK', 'Yalnız', 'herkes', 'herkes', 'receive']);
  assert.equal(spellIssues(doc, [ids[1]]).length, 3);
  const read = (i) => doc.items.get(ids[i]).e.text;
  const before = read(1);
  assert.equal(applySpelling(doc, issues.slice(0, 4).map((m) => ({ ...m, replacement: m.suggestion })), 'SPELL'), 4);
  assert.equal(read(0), '%%uELEKTRİK%%u ADP-1');
  assert.match(read(1), /\\C1;Yalnız/);
  assert.match(read(1), /\\Lherkes/);
  assert.match(read(1), /\\S1\/2;/);
  assert.equal(read(2), 'recieve');
  doc.undo(); assert.equal(read(1), before);
  doc.redo(); assert.equal(spellIssues(doc).length, 1);
});

test('TCASE: kipler, Türkçe i/ı, biçim ve özel kodlar korunur; tek geri alma adımı', () => {
  assert.equal(caseText('ışık istanbul', 'upper', { locale: 'tr-TR' }), 'IŞIK İSTANBUL');
  assert.equal(caseText('IŞIK İSTANBUL', 'lower', { locale: 'tr-TR' }), 'ışık istanbul');
  assert.equal(caseText('ana PANO besleme', 'title', { locale: 'tr-TR' }), 'Ana Pano Besleme');
  assert.equal(caseText('ANA PANO. İKİNCİ KAT', 'sentence', { locale: 'tr-TR' }), 'Ana pano. İkinci kat');
  assert.equal(caseText('aBc', 'toggle', { locale: 'en-US' }), 'AbC');
  assert.equal(caseText('%%c20 çelik %%ualt%%u y', 'upper', { locale: 'tr-TR' }), '%%c20 ÇELİK %%uALT%%u Y');
  assert.equal(caseText('{\\fArial|b1;kalın} \\S1/2; yazı\\Pikinci', 'upper', { mtext: true, locale: 'tr-TR' }), '{\\fArial|b1;KALIN} \\S1/2; YAZI\\PİKİNCİ');
  const doc = new CadDocument(), ids = doc.addEntities('y', [T('kablo'), M('pano\\Pno'), T('123')]), n = doc.undoStack.length;
  const ed = editor(doc, ids);
  tcaseTool(ed).onValue('U');
  assert.deepEqual(ids.map((id) => doc.items.get(id).e.text), ['KABLO', 'PANO\\PNO', '123']);
  assert.equal(doc.undoStack.length, n + 1); doc.undo();
  assert.equal(doc.items.get(ids[0]).e.text, 'kablo');
});

test('TXT2MTXT: yukarıdan aşağı sıra, aynı satırdakiler yan yana, sarma, döndürülmüş, kodlar', () => {
  const L = [T('alt', 0, 0), T('üst', 0, 10), T('orta', 0, 5), T('sağ', 30, 5)];
  const m = textsToMText(L, { measure });
  assert.equal(mtextPlain(m.text), 'üst\norta sağ\nalt');
  near(m.insertionPoint.y, 12.5); near(m.insertionPoint.x, 0);
  assert.equal(mtextPlain(textsToMText(L, { measure, wrap: true }).text), 'üst orta sağ alt');
  const r = textsToMText([T('a', 0, 0, { rotation: Math.PI / 2 }), T('b', 5, 0, { rotation: Math.PI / 2, textHeight: 5 })], { measure });
  near(r.rotation, Math.PI / 2); assert.match(r.text, /^a\\P\{\\H5;b\}$/);
  const doc = new CadDocument(), ids = doc.addEntities('y', L), ed = editor(doc, ids);
  txt2mtxtTool(ed).onValue('N');
  assert.equal(doc.items.size, 1); doc.undo(); assert.equal(doc.items.size, 4);
});

test('TCASE ve TXT2MTXT: iç içe alan korunur, boş yazı silinmez, sonuç yeniden hesaplanır', () => {
  const doc = new CadDocument();
  const field = '%<HESAP:%<OZEL:Katsayı>%/2|2>%';
  const ids = doc.addEntities('y', [T('uzunluk ' + field, 0, 20), M('Alt\\P%<PAFTAADI>%'), T(' ', 5, 5)]);
  const ed = editor(doc, ids);
  tcaseTool(ed).onValue('U');
  assert.equal(doc.items.get(ids[0]).e._fld, 'UZUNLUK ' + field);
  assert.equal(parseMText(field).cells.length, 1);
  txt2mtxtTool(ed).onValue('N');
  assert.equal(doc.items.size, 2);
  assert.equal(doc.items.get(ids[2]).e.text, ' ');
  const m = doc.items.get(doc.order.at(-1)).e;
  assert.ok(m._fld.includes(field) && m._fld.includes('%<PAFTAADI>%'));
  updateAllFields(doc, { event: 'manual', base: { custom: { Katsayı: 10 } } });
  assert.match(doc.items.get(doc.order.at(-1)).e.text, /UZUNLUK 5/);
  doc.undo(); assert.equal(doc.items.size, 3);
});

test('MTEXT sütunları: DXF 2004 bütün yükseklikleri taşır, ölçeklemede sütunlar ve aralıklar büyür', async () => {
  const doc = new CadDocument(), heights = Array.from({ length: 20 }, (_, i) => 12.5 + i);
  const e = M('bir\\Piki\\Püç', { columnType: 1, columnCount: 20, columnHeights: heights, columnGutter: 3, columnWidth: 16, rectWidth: 32 });
  doc.addEntities('y', [e]);
  const back = await reopen(doc), x = back.items.get(back.order[0]).e;
  assert.deepEqual(x.columnHeights, heights);
  const frame = textFrame(x, measure);
  transformEntity(x, scale(2, 2));
  assert.equal(x.columnWidth, 32); assert.equal(x.columnGutter, 6);
  assert.deepEqual(x.columnHeights, heights.map((v) => v * 2));
  const larger = textFrame(x, measure);
  larger.box.forEach((v, i) => near(v, frame.box[i] * 2));
});

test('JUSTIFYTEXT: yazı yerinden oynamaz; SCALETEXT: yükseklik / çarpan, yerinde', () => {
  const box = (e) => frameCorners(textFrame(e, measure));
  for (const j of ['L', 'C', 'R', 'M', 'TL', 'TC', 'TR', 'ML', 'MC', 'MR', 'BL', 'BC', 'BR', 'A', 'F']) {
    const e = T('PANO ADP-1', 10, 20, { rotation: 0.3 }), b0 = box(e);
    assert.ok(justifyText(e, j, measure));
    box(e).forEach((p, i) => { near(p[0], b0[i][0], 1e-6, j); near(p[1], b0[i][1], 1e-6, j); });
  }
  for (const j of ['TL', 'MC', 'BR']) {
    const e = M('iki\\Psatır', { insertionPoint: P(5, 5), rotation: 0.5 }), b0 = box(e);
    justifyText(e, j, measure);
    box(e).forEach((p, i) => { near(p[0], b0[i][0], 1e-6, j); near(p[1], b0[i][1], 1e-6, j); });
  }
  const doc = new CadDocument(), ids = doc.addEntities('y', [T('A', 10, 20), M('B', { textHeight: 5, insertionPoint: P(40, 0) })]);
  let tl = scaleTextTool(editor(doc, ids)); tl.onValue('E'); tl.onValue('3');
  assert.deepEqual(ids.map((id) => doc.items.get(id).e.textHeight), [3, 3]);
  near(doc.items.get(ids[0]).e.startPoint.x, 10); near(doc.items.get(ids[1]).e.insertionPoint.x, 40);
  tl = scaleTextTool(editor(doc, ids)); tl.onValue('E'); tl.onValue('S'); tl.onValue('2');
  near(doc.items.get(ids[0]).e.textHeight, 6);
  justifyTextTool(editor(doc, ids)).onValue('MC');
  assert.equal(doc.items.get(ids[0]).e.valign, 2); assert.equal(doc.items.get(ids[1]).e.attachmentPoint, 5);
});

test('TEXTMASK: TEXT altına maske, MTEXT zemini; yeniden maskeleme çoğaltmaz; TEXTUNMASK; geri al / yinele sırası', () => {
  const doc = new CadDocument(), ids = doc.addEntities('y', [{ type: 'LINE', layer: '0', startPoint: P(-5, 1), endPoint: P(50, 1) }, T('KABLO'), M('NOT', { insertionPoint: P(0, 30) })]);
  const run = (v) => { const tl = textMaskTool(editor(doc, ids.slice(1))); tl.onValue(v); };
  run('0.5');
  let w = [...doc.items.values()].filter((it) => it.e.type === 'WIPEOUT');
  assert.equal(w.length, 1); assert.equal(doc.items.get(ids[2]).e.backgroundFill, 2); near(doc.items.get(ids[2]).e.fillBoxScale, 1.5);
  const wid = masksOf(doc, ids[1])[0];
  assert.ok(doc.order.indexOf(ids[0]) < doc.order.indexOf(wid) && doc.order.indexOf(wid) < doc.order.indexOf(ids[1]), 'maske çizginin üstünde, yazının altında');
  doc.undo(); assert.equal(doc.items.size, 3); doc.redo();
  assert.ok(doc.order.indexOf(wid) < doc.order.indexOf(ids[1]));
  run('1');
  w = [...doc.items.values()].filter((it) => it.e.type === 'WIPEOUT'); assert.equal(w.length, 1);
  assert.ok(prims(doc.items.get(ids[2]).e).some((p) => p.t === 'wipe'));
  textUnmaskTool(editor(doc, ids.slice(1)));
  assert.equal(doc.items.size, 3); assert.equal(doc.items.get(ids[2]).e.backgroundFill, undefined);
});

test('madde imi / numara: aç, Enter sıradaki, boş maddede biter, kapat; sekme ^I olarak yazılır ve geri okunur', () => {
  const b = new MTextBuffer('bir\\Piki\\Püç');
  b.toggleList(0, 7, '1.');
  assert.equal(b.plain(), `1.${TAB}bir\n2.${TAB}iki\nüç`);
  const s = b.toMText();
  assert.match(s, /\\p[^;]*i-1\.5/); assert.ok(s.includes('^I') && !s.includes(TAB));
  assert.equal(mtextPlain(s), b.plain());
  const at = b.plain().indexOf('iki') + 3;
  const q = b.listEnter(at);
  assert.equal(b.plain(), `1.${TAB}bir\n2.${TAB}iki\n3.${TAB}\nüç`);
  assert.equal(b.listEnter(q), q - 3); assert.equal(b.plain(), `1.${TAB}bir\n2.${TAB}iki\n\nüç`);
  b.toggleList(0, 3, '1.'); assert.ok(b.plain().startsWith('bir\n'));
  const { cells, pp0 } = parseMText(s); assert.equal(serializeMText(cells, pp0), s);
});

test('MTEXT yerleşimi: asılı girinti, sekme durağı, iki yana yaslama, sütun akışı, \\A hizası', () => {
  const o = { measure: (s, h) => s.length * h * 0.6, baseH: 2 };
  const L = layoutMText(M('\\pxi-1.5,l1.5,t1.5;•^Iaaa bbb ccc ddd eee'), { ...o, width: 14 });
  const txt = L.glyphs.filter((g) => g.str !== '•');
  near(L.glyphs[0].x, 0); assert.ok(txt.length > 1); for (const g of txt) near(g.x, 3, 1e-9, g.str);
  const pr = paraProps(null, '\\pi1,l2,r3,qc,t5,c8,r12;'); assert.deepEqual([pr.i, pr.l, pr.r, pr.t.length], [1, 2, 3, 3]);
  const J = layoutMText(M('\\pxqj;aa bb cc dd ee ff'), { ...o, width: 12 });
  const rows = new Map(); for (const g of J.glyphs) { const k = g.y.toFixed(3); rows.set(k, Math.max(rows.get(k) || 0, g.x + g.str.length * 1.2)); }
  near([...rows.values()][0], 12, 1e-6, 'ilk satır sağ kenara dayanır');
  const C = layoutMText(M('a\\Pb\\Pc\\Pd', { columnType: 2, columnHeights: [6], columnWidth: 10, columnGutter: 2 }), { ...o, width: 10 });
  assert.equal(new Set(C.glyphs.map((g) => g.x)).size, 2); near(Math.max(...C.glyphs.map((g) => g.x)), 12);
});

test('MTEXT zemin, sütun, satır aralığı türü DXF gidiş-dönüşünde korunur', async () => {
  const doc = new CadDocument();
  doc.addEntities('y', [
    M('zemin', { backgroundFill: 2, fillBoxScale: 1.75 }), M('renk', { backgroundFill: 1, backgroundFillColor: 3, fillBoxScale: 1.5, insertionPoint: P(0, 20) }),
    M('a\\Nb', { columnType: 1, columnCount: 2, columnGutter: 4, columnWidth: 30, rectWidth: 30, insertionPoint: P(0, 40) }),
    M('1.^Isekme', { lineSpacingStyle: 2, lineSpacing: 1.2, insertionPoint: P(0, 60) }),
  ]);
  const back = await reopen(doc), E = back.order.map((id) => back.items.get(id).e);
  assert.equal(E[0].backgroundFill, 2); near(E[0].fillBoxScale, 1.75);
  assert.equal(E[1].backgroundFill, 1); assert.equal(E[1].backgroundFillColor, 3);
  assert.deepEqual([E[2].columnType, E[2].columnCount, E[2].columnGutter, E[2].columnWidth], [1, 2, 4, 30]);
  assert.equal(E[3].lineSpacingStyle, 2); assert.equal(mtextPlain(E[3].text), `1.${TAB}sekme`);
});

test('TEXT %%u / %%o çizgileri; düşey SHX stili harfleri üst üste yazar', () => {
  assert.equal(prims(T('%%uALT%%u')).filter((p) => p.t === 'pl').length, 1);
  assert.equal(prims(T('%%oÜST%%o %%uALT%%u')).filter((p) => p.t === 'pl').length, 2);
  const styles = new Map([['D', { name: 'D', font: 'romans.shx', vertical: true, widthFactor: 1, obliqueAngle: 0, fixedHeight: 0 }]]);
  const g = prims(T('ABC', 5, 5, { styleName: 'D' }), { styles }).filter((p) => p.t === 'text');
  assert.equal(g.length, 3); near(g[0].x, g[2].x); assert.ok(g[0].y > g[1].y && g[1].y > g[2].y);
});

test('ölçü stili sekmeleri: her değişken bir sekmede; etkisiz alanlar; önizleme ölçüleri çizilir', () => {
  const vars = TABS().flatMap((x) => x[2]).filter((k) => k !== '-');
  assert.equal(new Set(vars).size, vars.length, 'yinelenen alan yok');
  assert.deepEqual([...Object.keys(EXT_VARS), ...Object.keys(DS_VARS)].filter((k) => !vars.includes(k)), []);
  const s = normalizeStyle({}, 'S');
  assert.ok(idle('DIMTP', s) && !idle('DIMTP', { ...s, DIMTOL: 1 }) && idle('DIMALTF', s));
  assert.equal(postInput(' mm'), '<> mm'); assert.equal(postInput('R<>'), 'R<>');
  for (const v of [{}, { DIMALT: 1, DIMTOL: 1, DIMTP: 0.1, DIMTM: 0.2 }, { DIMTIH: 1, DIMTOH: 1, DIMTAD: 0 }, { DIMBLK: '_ARCHTICK', DIMTXT: 5 }])
    for (const e of previewDims(normalizeStyle(v, 'S'))) assert.ok(prims(e).length > 2);
});
