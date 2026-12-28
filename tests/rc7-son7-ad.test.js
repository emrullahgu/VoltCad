// RENAME: eski ad başka tanıma verildiğinde geri al / yinele tanımın kimliğini izler (src/refsweep.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { renameInDrawing } from '../src/block/rename.js';
import { renameLayer, removeLayers } from '../src/laytools.js';
import { tableTx } from '../src/tabletx.js';
import { undoBegin, undoEnd } from '../src/undomem.js';

const P = (x, y) => ({ x, y, z: 0 });
const LN = (o) => ({ type: 'LINE', layer: '0', colorIndex: 256, vertices: [P(0, 0), P(1, 1)], ...o });
const TUR = {
  blocks: { ent: (n) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name: n, position: P(0, 0), scaleX: 1, scaleY: 1, scaleZ: 1, rotation: 0 }), get: (e) => e.name, put: (e, n) => { e.name = n; }, tip: 'INSERT', def: (n, k) => ({ name: n, basePoint: P(0, 0), origin: P(0, 0), entities: [LN({ iz: k })], iz: k }), key: (n) => n, ren: (m, a, x, y) => renameInDrawing({ model: m, active: a }, 'blocks', x, y) },
  layers: { ent: (n) => LN({ layer: n }), get: (e) => e.layer, put: (e, n) => { e.layer = n; }, tip: 'LINE', def: (n, k) => ({ name: n, color: '#ffffff', iz: k, uid: 'k' + k }), key: (n) => n, ren: (m, a, x, y) => renameLayer({ model: m, active: a, ed: ED }, x, y, 'ad') },
  ltypes: { ent: (n) => LN({ lineType: n }), get: (e) => e.lineType, put: (e, n) => { e.lineType = n; }, tip: 'LINE', def: (n, k) => ({ name: n, elems: [], iz: k }), key: (n) => n, ren: (m, a, x, y) => renameInDrawing({ model: m, active: a }, 'ltypes', x, y) },
  textStyles: { ent: (n) => ({ type: 'TEXT', layer: '0', colorIndex: 256, text: 'a', styleName: n, startPoint: P(0, 0), textHeight: 1 }), get: (e) => e.styleName, put: (e, n) => { e.styleName = n; }, tip: 'TEXT', def: (n, k) => ({ name: n, font: 'txt', iz: k }), key: (n) => n.toUpperCase(), ren: (m, a, x, y) => renameInDrawing({ model: m, active: a }, 'textStyles', x, y) },
};
const ED = { currentLayer: '0' };
const cizim = () => { const m = new CadDocument(); m.layouts = ['A', 'B', 'C'].map((name) => ({ name, entities: [], viewports: [], min: P(0, 0), max: P(420, 297) })); return m; };
/** Çizimin tam durumu: tablolar ve her alandaki nesneler (kimlik, ad, tanım kimliği) */
const hal = (m, kind) => {
  const T = TUR[kind], S = (e) => JSON.stringify(e, (k, v) => (['handle', 'srcNames'].includes(k) ? undefined : v));
  return [[...m[kind]].map(([k, v]) => k + S(v)), [...m.blocks].map(([k, b]) => k + S(b.entities)),
    ...[m, ...m.layouts.map((L) => L._doc)].map((d, i) => (d ? [...d.items.values()].map((it) => S(it.e)).sort() : (m.layouts[i - 1].entities || []).map(S).sort()))].flat(3);
};
const bosta = (m, kind) => { const T = TUR[kind], out = []; for (const d of [m, ...m.layouts.map((L) => L._doc).filter(Boolean)]) for (const { e } of d.items.values()) if (e.type === T.tip && T.get(e) && !m[kind].has(T.key(T.get(e)))) out.push(T.get(e)); return out; };
const rasgele = (s) => () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
let IZ = 0;
const kur = (m, a, kind, n) => tableTx({ doc: m, lead: a }, 'tanım', () => { m[kind].set(TUR[kind].key(n), TUR[kind].def(n, ++IZ)); });
const ciz = (d, kind, n) => d.addEntities('çiz', [TUR[kind].ent(n)]);

for (const kind of Object.keys(TUR)) {
  const T = TUR[kind], adlar = (d) => [...d.items.values()].map((i) => T.get(i.e)).join();
  test(`${kind}: eski ad yeni tanıma verilince geri al ve yinele`, () => {
    for (const nerede of [0, 1]) { // ikinci nesne aynı sekmede / paftada
      const m = cizim(), p = m.paperDoc(m.layouts[0]), q = nerede ? p : m;
      kur(m, m, kind, 'PZ'); ciz(m, kind, 'PZ'); ciz(p, kind, 'PZ'); T.ren(m, m, 'PZ', 'PZESKI');
      kur(m, m, kind, 'PZ'); ciz(q, kind, 'PZ'); T.ren(m, m, 'PZESKI', 'E2');
      const son = [adlar(m), adlar(p)];
      m.undo(); q.undo(); for (let i = 0; i < 9; i++) m.undo();
      assert.equal(m.items.size, 0);
      for (let i = 0; i < 4; i++) m.redo(); q.redo(); while (m.redo());
      assert.deepEqual([adlar(m), adlar(p)], son); assert.deepEqual(bosta(m, kind), []);
    }
  });
  test(`${kind}: iki sekmede aynı tanımın adı, sonra yinele (sırasız)`, () => {
    const m = cizim(), p = m.paperDoc(m.layouts[0]);
    kur(m, m, kind, 'S2'); ciz(m, kind, 'S2'); ciz(p, kind, 'S2'); const ilk = hal(m, kind);
    T.ren(m, m, 'S2', 'SA'); m.undo(); T.ren(m, p, 'S2', 'SB'); m.redo();
    assert.deepEqual([adlar(m), adlar(p)], ['SA', 'SA']); assert.equal(m[kind].has('S2') || m[kind].has('SB'), false); assert.equal(m[kind].get('SA').name, 'SA');
    m.undo(); p.undo(); assert.deepEqual(hal(m, kind), ilk);
  });
  test(`${kind}: ad başka sekmede yeniden kullanıldıysa geri alma reddedilir, tanım ezilmez; ikinci kez adım atlanır`, () => {
    const m = cizim(), p = m.paperDoc(m.layouts[0]);
    kur(m, m, kind, 'X'); ciz(m, kind, 'X'); T.ren(m, m, 'X', 'Y'); kur(m, p, kind, 'X'); ciz(p, kind, 'X');
    const h = hal(m, kind); assert.equal(m.undo(), null); assert.match(m.undoBlocked, /"X"/); assert.deepEqual(hal(m, kind), h);
    m.undo(); assert.match(m.stepNote, /"X"/); assert.deepEqual(hal(m, kind), h);
    m.undo(); assert.equal(m.items.size, 0); m.redo(); assert.equal(adlar(m), 'Y'); m.redo(); assert.deepEqual(hal(m, kind), h);
    // yinelemede
    const n = cizim(), r = n.paperDoc(n.layouts[0]);
    kur(n, n, kind, 'X'); ciz(n, kind, 'X'); T.ren(n, n, 'X', 'Y'); ciz(n, kind, 'Y'); n.undo(); n.undo(); kur(n, r, kind, 'Y'); const g = hal(n, kind);
    n.redo(); assert.match(n.stepNote, /"Y"/); assert.deepEqual(hal(n, kind), g); n.redo(); assert.equal(adlar(n), 'X,X');
  });
  test(`${kind}: aynı komutta (birleşik adım) boşalan ad yeniden kullanılınca geri alma reddedilmez`, () => {
    const m = cizim();
    kur(m, m, kind, 'KA'); kur(m, m, kind, 'KKA'); ciz(m, kind, 'KA'); ciz(m, kind, 'KKA'); const ilk = hal(m, kind);
    undoBegin(m, 'g'); T.ren(m, m, 'KA', 'A'); T.ren(m, m, 'KKA', 'KA'); kur(m, m, kind, 'KKA'); undoEnd(m); const son = hal(m, kind);
    assert.equal(m.undo(), 'g', m.undoBlocked); assert.deepEqual(hal(m, kind), ilk); m.redo(); assert.deepEqual(hal(m, kind), son);
  });
  test(`${kind}: rastgele zincirler, her durumun tam kopyasıyla`, () => {
    for (let tohum = 1; tohum <= 60; tohum++) {
      const R = rasgele(tohum * 7919), sec = (l) => l[Math.floor(R() * l.length)], m = cizim(), AD = ['PZ', 'Q1', 'R2', 'S3'];
      m.layouts[1].entities = [{ ...T.ent('PZ'), uid: 'acilmamis' }]; m[kind].set('PZ', T.def('PZ', ++IZ)); m.paperDoc(m.layouts[0]); if (R() < 0.5) m.paperDoc(m.layouts[2]);
      let gec = [], ileri = []; // [belge, önce, sonra]
      ED.currentLayer = '0';
      for (let k = 0; k < 45; k++) {
        const docs = [m, ...m.layouts.map((L) => L._doc).filter(Boolean)], a = sec(docs), x = R(), h = hal(m, kind);
        if (x < 0.3 && gec.length) { for (let i = Math.ceil(R() * gec.length); i--;) { const s = gec.pop(); assert.ok(s[0].undo() != null, s[0].undoBlocked); assert.deepEqual(hal(m, kind), s[1], `tohum ${tohum} geri`); ileri.push(s); } continue; }
        if (x < 0.55 && ileri.length) { for (let i = Math.ceil(R() * ileri.length); i--;) { const s = ileri.pop(); s[0].redo(); assert.deepEqual(hal(m, kind), s[2], `tohum ${tohum} yinele`); gec.push(s); } continue; }
        const var_ = [...m[kind].values()].map((v) => v.name).filter((n) => AD.includes(n)), yok = AD.filter((n) => !var_.includes(n)), y = R(), boy = a.undoStack.length;
        if (y < 0.35 && var_.length && yok.length) T.ren(m, a, sec(var_), sec(yok));
        else if (y < 0.55 && yok.length) kur(m, a, kind, sec(yok));
        else if (y < 0.65 && a.items.size && var_.length) { const n = sec(var_); a.modifyIds('ad', [sec([...a.items.keys()])], (e) => { if (e.type === T.tip) T.put(e, n); }); }
        else if (y < 0.72 && a.items.size) a.removeIds ? a.removeIds([sec([...a.items.keys()])]) : null;
        else if (y < 0.8 && kind === 'layers' && var_.length > 1) { const s = sec(var_), hedef = R() < 0.5 ? null : var_.find((n) => n !== s); removeLayers({ model: m, active: a, ed: ED }, [s], hedef, 'sil'); }
        else if (y < 0.84 && kind !== 'blocks' && var_.length) tableTx({ doc: m, lead: a }, 'blok', () => { m.blocks.set('ICERIK', { name: 'ICERIK', basePoint: P(0, 0), origin: P(0, 0), entities: [T.ent(sec(var_))] }); });
        else if (var_.length) ciz(a, kind, sec(var_));
        if (a.undoStack.length > boy) { gec.push([a, h, hal(m, kind)]); ileri = []; for (const d of docs) if (d !== a) d.redoStack = []; }
      }
    }
  });
  test(`${kind}: sekmelerde sırasız geri al / yinele boşta ad bırakmaz, tanım değişmez (her ad yeni)`, () => {
    for (let tohum = 1; tohum <= 60; tohum++) {
      const R = rasgele(tohum * 104729), sec = (l) => l[Math.floor(R() * l.length)], m = cizim(), docs = [m, m.paperDoc(m.layouts[0]), m.paperDoc(m.layouts[1])]; let no = 0;
      m[kind].set('PZ', T.def('PZ', ++IZ)); m[kind].set('Q1', T.def('Q1', ++IZ));
      const iz = (d) => [...d.items.values()].map((i) => m[kind].get(T.key(T.get(i.e)))?.iz);
      for (let k = 0; k < 60; k++) {
        const a = sec(docs), x = R(), ad = [...m[kind].values()].map((v) => v.name).filter((n) => n !== '0' && n.toUpperCase() !== 'STANDARD');
        const once = docs.map(iz), top = a.undoStack.at(-1);
        if (x < 0.25) { const boy = a.undoStack.length; a.undo(); if (top?.hooks?.names && a.undoStack.length === boy - 1) assert.deepEqual(docs.map(iz), once, `tohum ${tohum} tanım değişti`); } else if (x < 0.5) { const r = a.redoStack.at(-1); a.redo(); if (r?.hooks?.names) assert.deepEqual(docs.map(iz), once); }
        else if (x < 0.75) T.ren(m, a, sec(ad), 'YENI' + ++no);
        else ciz(a, kind, sec(ad));
        assert.deepEqual(bosta(m, kind), [], `tohum ${tohum} adım ${k}`); assert.equal(m[kind].size >= 2, true);
      }
    }
  });
}
