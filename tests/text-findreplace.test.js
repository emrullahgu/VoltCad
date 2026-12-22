// Ü3.7 Yazı: BUL / DEĞİŞTİR (src/text/findreplace.js) ve DTEXT akışı (src/text/dtext.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectEntries, findInDoc, buildReplacePatch, buildEditPatch, buildMatcher, applyTextPatch, foldCase, findInPlain } from '../src/text/findreplace.js';
import { createDtextSession, parseJustify, nextLinePoint, makeTextEntity, JUSTIFY } from '../src/text/dtext.js';
import { CadDocument } from '../src/document.js';
import { tess, I } from '../src/geometry.js';

function fixture() {
  const doc = new CadDocument();
  doc.blocks.set('*T1', { name: '*T1', basePoint: { x: 0, y: 0, z: 0 }, entities: [
    { type: 'MTEXT', layer: '0', insertionPoint: { x: 0, y: 0, z: 0 }, textHeight: 2, text: '{\\C1;NYY} 3x2,5' },
    { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 0 } },
  ] });
  const ids = doc.addEntities('fikstür', [
    { type: 'TEXT', layer: '0', text: '%%uNYY%%u 3x2,5', startPoint: { x: 0, y: 0 }, textHeight: 2.5, rotation: 0 },
    { type: 'MTEXT', layer: '0', insertionPoint: { x: 0, y: 10, z: 0 }, textHeight: 2.5, text: '{\\fArial|b1;Kablo:} NYY\\P{\\C3;nyy 3x4}' },
    { type: 'INSERT', layer: '0', name: 'PRIZ', insertionPoint: { x: 50, y: 0, z: 0 }, attribs: [{ type: 'ATTRIB', tag: 'KABLO', text: 'NYY 3x2,5' }, { type: 'ATTRIB', tag: 'DEVRE', text: { text: 'B16' } }] },
    { type: 'DIMENSION', layer: '0', text: '<> NYY', blockName: '' },
    { type: 'DIMENSION', layer: '0', text: '<>' },
    { type: 'MLEADER', layer: '0', textContent: 'Not: NYY\\Pkablo' },
    { type: 'ACAD_TABLE', layer: '0', cells: [{ text: 'NYY' }, { text: 'İzmir' }] },
    { type: 'INSERT', layer: '0', name: '*T1', insertionPoint: { x: 0, y: 0, z: 0 } },
  ]);
  doc.undoStack.length = 0;
  return { doc, ids };
}

test('collectEntries: yazı, MTEXT, öznitelik, ölçü, not, tablo hücresi ve tablo bloğu', () => {
  const { doc } = fixture();
  const es = collectEntries(doc);
  const kinds = es.map((e) => e.kind);
  assert.deepEqual([...new Set(kinds)].sort(), ['ATTRIB', 'DIM', 'MLEADER', 'MTEXT', 'TABLE', 'TEXT']);
  assert.equal(es.filter((e) => e.kind === 'DIM').length, 1); // yalnız '<>' olan ölçü atlanır
  assert.equal(es.find((e) => e.kind === 'TEXT').plain, 'NYY 3x2,5');
  assert.equal(es.find((e) => e.kind === 'MTEXT').plain, 'Kablo: NYY\nnyy 3x4');
  assert.equal(es.find((e) => e.label === 'PRIZ/DEVRE').plain, 'B16');
  assert.equal(es.filter((e) => e.kind === 'TABLE').length, 3);
  assert.equal(collectEntries(doc, { kinds: ['TEXT'] }).length, 1);
});

test('findInDoc: büyük/küçük harf, Türkçe katlama, tam sözcük, joker, düzenli ifade, seçim', () => {
  const { doc, ids } = fixture();
  assert.equal(findInDoc(doc, 'NYY').length, 8);
  assert.equal(findInDoc(doc, 'NYY', { matchCase: true }).length, 7);
  assert.equal(findInDoc(doc, 'izmir').length, 1); // İ → i (Türkçe)
  assert.equal(foldCase('IİıiŞ'), 'iiiiş'); // I/İ/ı/i eş: Latin marka adları da bulunur
  assert.equal(findInDoc(doc, 'NY', { wholeWord: true }).length, 0);
  assert.equal(findInDoc(doc, '3x*', { wildcards: true }).filter((m) => m.entry.kind === 'TEXT')[0].text, '3x2,5');
  assert.equal(findInDoc(doc, '3x?,5', { wildcards: true }).length, 3);
  assert.equal(findInDoc(doc, '\\d+x\\d', { regex: true }).length, 4);
  assert.equal(findInDoc(doc, '(', { regex: true }).length, 0); // geçersiz ifade: boş
  assert.equal(findInDoc(doc, 'NYY', { ids: [ids[0]] }).length, 1);
  const m = findInDoc(doc, 'kablo')[0];
  assert.ok(m.context.includes('Kablo'));
  assert.deepEqual(findInPlain('aXa', buildMatcher('a')), [{ start: 0, end: 1, text: 'a' }, { start: 2, end: 3, text: 'a' }]);
});

test('buildReplacePatch: biçim kodları korunur, giriş belgesi değişmez, blok yaması ayrı', () => {
  const { doc, ids } = fixture();
  const before = JSON.stringify([...doc.items.values()].map((it) => it.e));
  const ms = findInDoc(doc, 'NYY');
  const p = buildReplacePatch(doc, ms, 'NYM', { query: 'NYY' });
  assert.equal(p.count, 8);
  assert.equal(JSON.stringify([...doc.items.values()].map((it) => it.e)), before);
  assert.equal(p.entities.get(ids[0]).text, '%%uNYM%%u 3x2,5');
  assert.equal(p.entities.get(ids[1]).text, '{\\fArial|b1;Kablo:} NYM\\P{\\C3;NYM 3x4}');
  assert.equal(p.entities.get(ids[2]).attribs[0].text, 'NYM 3x2,5');
  assert.equal(p.entities.get(ids[3]).text, '<> NYM');
  assert.equal(p.entities.get(ids[5]).textContent, 'Not: NYM\\Pkablo');
  assert.equal(p.entities.get(ids[6]).cells[0].text, 'NYM');
  assert.equal(p.blocks.get('*T1')[0].text, '{\\C1;NYM} 3x2,5');
  assert.equal(doc.blocks.get('*T1').entities[0].text, '{\\C1;NYY} 3x2,5');
});

test('buildReplacePatch: düzenli ifade grupları ve seçili eşleşmeler', () => {
  const { doc, ids } = fixture();
  const ms = findInDoc(doc, '(\\d)x(\\d)', { regex: true, kinds: ['TEXT', 'MTEXT'] });
  const p = buildReplacePatch(doc, ms, '$1×$2', { query: '(\\d)x(\\d)', regex: true });
  assert.equal(p.entities.get(ids[0]).text, '%%uNYY%%u 3×2,5');
  assert.equal(p.entities.get(ids[1]).text, '{\\fArial|b1;Kablo:} NYY\\P{\\C3;nyy 3×4}');
  // yalnız ilk eşleşme
  const one = buildReplacePatch(doc, findInDoc(doc, 'NYY').slice(0, 1), 'X', { query: 'NYY' });
  assert.equal(one.count, 1);
  assert.equal(one.entities.size, 1);
});

test('buildEditPatch: tek öznitelik / tablo hücresi düzenleme (biçim korunur)', () => {
  const { doc, ids } = fixture();
  const es = collectEntries(doc);
  const att = es.find((e) => e.label === 'PRIZ/DEVRE');
  const p = buildEditPatch(doc, att, 'C20');
  assert.deepEqual(p.entities.get(ids[2]).attribs[1].text, { text: 'C20' });
  const tb = es.find((e) => e.path.block === '*T1');
  const q = buildEditPatch(doc, tb, 'NYY 3x4');
  assert.equal(q.blocks.get('*T1')[0].text, '{\\C1;NYY} 3x4');
  assert.equal(buildEditPatch(doc, tb, tb.plain).count, 0);
});

test('DTEXT: yaslama ayrıştırma, sonraki satır, oturum', () => {
  assert.equal(parseJustify('mc'), 'MC');
  assert.equal(parseJustify('Orta'), 'C');
  assert.equal(parseJustify('xyz'), null);
  assert.deepEqual(JUSTIFY.TR, [2, 3]);
  const [x, y] = nextLinePoint([0, 0], 3, 0);
  assert.ok(Math.abs(x) < 1e-12 && Math.abs(y + 5) < 1e-12);
  const [x2, y2] = nextLinePoint([0, 0], 3, Math.PI / 2);
  assert.ok(Math.abs(x2 - 5) < 1e-12 && Math.abs(y2) < 1e-12);
  const S = createDtextSession({ height: 3, rotation: 0, just: 'MC', props: { layer: 'YAZI' } }).start([10, 20]);
  const e1 = S.commitLine('Satır 1');
  assert.equal(e1.type, 'TEXT'); assert.equal(e1.layer, 'YAZI');
  assert.equal(e1.halign, 1); assert.equal(e1.valign, 2);
  assert.deepEqual(e1.endPoint, { x: 10, y: 20, z: 0 });
  const e2 = S.commitLine('Satır 2');
  assert.ok(Math.abs(e2.startPoint.y - 15) < 1e-9);
  S.relocate([100, 100]);
  assert.equal(S.commitLine('Satır 3').startPoint.x, 100);
  assert.equal(S.commitLine('   '), null);
  assert.equal(S.lines.length, 3);
  const L = makeTextEntity({ p: [1, 2], text: 'a', height: 2 });
  assert.deepEqual([L.halign, L.valign, L.endPoint.x], [0, 0, 0]);
  const A = createDtextSession({ height: 2, just: 'A' }).start([0, 0]).setSecond([10, 10]);
  const ea = A.commitLine('hizalı');
  assert.ok(Math.abs(ea.rotation - Math.PI / 4) < 1e-12);
  assert.deepEqual(ea.endPoint, { x: 10, y: 10, z: 0 });
});

test('düzenli ifade: kaçış sınıfları harf duyarsız aramada bozulmaz; bakış ifadeli gruplar', () => {
  const doc = new CadDocument();
  const [id] = doc.addEntities('x', [{ type: 'TEXT', layer: '0', text: 'Kablo B16 C20', startPoint: { x: 0, y: 0 }, textHeight: 2.5 }]);
  assert.deepEqual(findInDoc(doc, '\\D\\d+', { regex: true }).map((m) => m.text), ['B16', 'C20']); // \\D → \\d olmamalı
  assert.equal(findInDoc(doc, '\\p{L}+', { regex: true }).length, 3); // \\p{L} geçerli kalır
  const o = { regex: true, query: '(b)(?=16)' };
  const p = buildReplacePatch(doc, findInDoc(doc, o.query, o), '$1-', o);
  assert.equal(p.entities.get(id).text, 'Kablo B-16 C20');
});

test('değiştirme: kilitli katman ve aramadan sonra silinen nesne atlanır; boş yama', () => {
  const doc = new CadDocument();
  doc.layers.set('KILIT', { name: 'KILIT', locked: true });
  const T = (layer, y) => ({ type: 'TEXT', layer, text: 'NYY', startPoint: { x: 0, y }, textHeight: 2.5 });
  const [a, b, c] = doc.addEntities('x', [T('0', 0), T('KILIT', 5), T('0', 10)]);
  const hits = findInDoc(doc, 'NYY');
  assert.equal(hits.length, 3);
  doc.deleteIds('sil', [c]);
  const p = buildReplacePatch(doc, hits, 'NYM', { query: 'NYY' });
  assert.deepEqual([...p.entities.keys()], [a]);
  assert.deepEqual([p.count, p.locked], [1, 1]);
  const q = buildReplacePatch(doc, hits.filter((m) => m.entry.id === b), 'NYM', { query: 'NYY' });
  assert.deepEqual([q.entities.size, q.count, q.locked], [0, 0, 1]);
});

test('harf duyarsız arama: Latin büyük I ile küçük i eşleşir, Türkçe harfler de', () => {
  const doc = new CadDocument();
  const [id] = doc.addEntities('x', [{ type: 'TEXT', layer: '0', text: 'SIEMENS PIPE LIGHT İSTANBUL IŞIK', startPoint: { x: 0, y: 0 }, textHeight: 2.5 }]);
  for (const q of ['siemens', 'light', 'pipe', 'istanbul', 'ışık']) {
    assert.equal(findInDoc(doc, q).length, 1, q);
    assert.equal(findInDoc(doc, q, { regex: true }).length, 1, q);
  }
  assert.equal(findInDoc(doc, 'siemens', { matchCase: true }).length, 0);
  assert.equal(buildReplacePatch(doc, findInDoc(doc, 'light'), 'LAMP', { query: 'light' }).entities.get(id).text, 'SIEMENS PIPE LAMP İSTANBUL IŞIK');
});

test("ölçü metnindeki '<>' aranmaz ve bozulmaz", () => {
  const doc = new CadDocument();
  const [id] = doc.addEntities('x', [{ type: 'DIMENSION', _native: true, layer: '0', text: '<> mm' }]);
  assert.equal(findInDoc(doc, '>').length, 0);
  assert.equal(findInDoc(doc, '<>').length, 0);
  assert.equal(findInDoc(doc, '<> mm').length, 0);
  const o = { regex: true, query: '.+' };
  assert.equal(buildReplacePatch(doc, findInDoc(doc, '.+', o), ' cm', o).entities.get(id).text, '<> cm');
});

const dimDoc = (text, blockText) => {
  const doc = new CadDocument();
  doc.blocks.set('*D1', { name: '*D1', handle: 'AB', basePoint: { x: 0, y: 0, z: 0 }, entities: [
    { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 0 } },
    { type: 'MTEXT', layer: '0', insertionPoint: { x: 5, y: 1, z: 0 }, textHeight: 2, text: blockText }] });
  const D = { type: 'DIMENSION', layer: '0', name: '*D1', text };
  return { doc, ids: doc.addEntities('x', [D, D]) };
};
const drawn = (doc, id) => { const out = []; tess(doc.items.get(id).e, { m: I, blocks: doc.blocks, depth: 0, styles: new Map() }, out); return out.filter((p) => p.t === 'text').map((p) => p.str).join(''); };

test('bloktan çizilen ölçü: çizimdeki yazı da değişir, bloğu paylaşan öteki ölçü değişmez, geri alınır', () => {
  const { doc, ids: [a, b] } = dimDoc('<> ESKI', '\\A1;1250 ESKI');
  const p = buildReplacePatch(doc, findInDoc(doc, 'ESKI', { ids: [a] }), 'YENI', { query: 'ESKI' });
  assert.deepEqual([p.count, p.skipped], [1, 0]);
  applyTextPatch(doc, p, 'değiştir');
  assert.equal(doc.items.get(a).e.text, '<> YENI');
  assert.equal(drawn(doc, a).trim(), '1250 YENI');
  assert.equal(drawn(doc, b).trim(), '1250 ESKI');
  const name = doc.items.get(a).e.name;
  assert.equal(doc.blocks.get(name).handle, undefined);
  doc.undo();
  assert.equal(drawn(doc, a).trim(), '1250 ESKI');
  assert.equal(doc.blocks.has(name), false);
  doc.redo();
  assert.equal(drawn(doc, a).trim(), '1250 YENI');
  assert.equal(doc.items.get(a).e.name, name);
});

test('bloktan çizilen ölçü: bloktaki yazı eşleşmezse değiştirilmez ve sayılır', () => {
  const { doc } = dimDoc('ESKI', 'başka');
  const p = buildReplacePatch(doc, findInDoc(doc, 'ESKI'), 'YENI', { query: 'ESKI' });
  assert.deepEqual([p.count, p.skipped, p.entities.size, p.addBlocks.size], [0, 2, 0, 0]);
});

test('DTEXT oturumu: A yüksekliği, F genişlik çarpanını hesaplar; stil genişlik / eğikliği kopyalanır', () => {
  const measure = (s, h) => s.length * h;
  const a = createDtextSession({ height: 2, just: 'A', measure }).start([10, 10]).setSecond([110, 10]);
  const e1 = a.commitLine('12345');
  assert.equal(e1.textHeight, 20);
  assert.ok(Math.abs(a.point[1] - (10 - 20 * 5 / 3)) < 1e-9); // satır aralığı hesaplanan yükseklikten
  a.relocate([0, 0]);
  assert.deepEqual([a.p2[0], a.p2[1]], [100, 0]);
  const e2 = createDtextSession({ height: 2, just: 'F', measure }).start([10, 10]).setSecond([0, 0]).commitLine('12345');
  assert.equal(e2.textHeight, 2);
  assert.ok(Math.abs(e2.xScale - Math.hypot(10, 10) / 10) < 1e-9);
  assert.ok(e2.endPoint.x !== 0); // (0,0) "nokta yok" sayılmasın
  const e3 = createDtextSession({ xScale: 0.7, obliqueAngle: 0.2 }).start([0, 0]).commitLine('x');
  assert.deepEqual([e3.xScale, e3.obliqueAngle], [0.7, 0.2]);
});
