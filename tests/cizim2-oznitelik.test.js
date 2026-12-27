// BATTMAN / ATTSYNC: başka blok tanımının içindeki eklemeler de eşitlenir, değerler korunur, tek adımda geri alınır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
const store = new Map([['voltcad.blocks.recent', '["ESKI","PRIZ"]']]);
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } });
const { setHost, getHost, registry } = await import('../src/ext-api.js');
const { CadDocument } = await import('../src/document.js');
const { makeAttdef, planInsert } = await import('../src/block/core.js');
const { breakEntity } = await import('../src/modify.js');
const ext = await import('../src/ext/blocks.js');

const line = (x0, y0, x1, y1, layer = '0') => ({ type: 'LINE', layer, startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });
const insertOf = (name) => ({ type: 'INSERT', layer: '0', name, insertionPoint: { x: 0, y: 0 }, xScale: 1, yScale: 1, rotation: 0 });
const native = (over = {}) => ({ format: 'voltcad', version: 2, units: 4, layers: [], blocks: [{ name: 'B', basePoint: { x: 0, y: 0 }, entities: [line(0, 0, 1, 0)] }], entities: [line(0, 0, 1, 0), line(0, 1, 1, 1), line(0, 2, 1, 2), insertOf('B')], layouts: [], ...over });

function el(tag, attrs, ...kids) {
  const n = { tag, attrs: attrs || {}, kids: [], append(...k) { this.kids.push(...k.flat().filter(Boolean)); }, replaceChildren(...k) { this.kids = []; this.append(...k); }, classList: { add() {}, remove() {} } };
  n.append(...kids);
  return n;
}
const walk = (n, f) => { if (!n || typeof n !== 'object') return; f(n); (n.kids || []).forEach((k) => walk(k, f)); };
const find = (n, test) => { const out = []; walk(n, (x) => { if (test(x)) out.push(x); }); return out; };
const text = (n) => (typeof n === 'string' ? n : (n?.kids || []).map(text).join(''));
const button = (root, label) => { const b = find(root, (x) => x.tag === 'button' && text(x).startsWith(label))[0]; assert.ok(b, `düğme yok: ${label}`); return b; };

function host(model, active = model, drive = () => null) {
  const msgs = [];
  const ed = { doc: active, sel: new Set(), currentLayer: '0', newEntityProps: () => ({ layer: '0', colorIndex: 256, lineType: '', isVisible: true }), selectionChanged() {}, run() {}, tol: () => 1 };
  setHost({ editor: ed, get doc() { return ed.doc; }, modelDoc: model, h: el, app: { message: (s) => msgs.push(s) }, toast: (s) => msgs.push(s), renderer: { request() {}, zoomBox() {} }, confirm: async (...a) => { msgs.push(a.join(' | ')); return true; },
    openDlg: (fn) => new Promise((resolve) => { const f = el('form'); fn(f, resolve, () => {}); drive(f); }) });
  return { ed, msgs };
}

/** A (etiket OLD) B'nin içinde; B, C'nin içinde. Çizimde bir A ve bir B */
function drawing() {
  const d = new CadDocument();
  d.blocks.set('A', { name: 'A', basePoint: { x: 0, y: 0 }, entities: [makeAttdef({ tag: 'OLD', value: '?', pt: [0, 0] })] });
  const ins = (n, v) => planInsert(d, n, { pt: [5, 0], values: v }).insert;
  d.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0 }, entities: [line(0, 0, 1, 0), ins('A', { OLD: '1' })] });
  d.blocks.set('C', { name: 'C', basePoint: { x: 0, y: 0 }, entities: [ins('B', {})] });
  d.addEntities('m', [ins('A', { OLD: '7' }), ins('B', {})]);
  return d;
}
const inB = (d) => d.blocks.get('B').entities[1].attribs.map((a) => [a.tag, a.text]);
const inModel = (d) => [...d.items.values()][0].e.attribs.map((a) => [a.tag, a.text]);
const rename = (f) => { find(f, (x) => x.tag === 'input' && x.attrs.type === 'text').find((x) => x.attrs.value === 'OLD').attrs.onchange({ target: { value: 'NEW' } }); };

test('BATTMAN: yeniden adlandırılan etiket iç içe eklemede de değeriyle değişir; geri al / yinele', async () => {
  const d = drawing(), before = d.blocks.get('C');
  const { ed, msgs } = host(d, d, (f) => { rename(f); button(f, 'Tamam').attrs.onclick(); });
  await ext._battmanDialog(ed, 'A');
  assert.deepEqual(inModel(d), [['NEW', '7']]); assert.deepEqual(inB(d), [['NEW', '1']]);
  assert.equal(d.blocks.get('C'), before); assert.match(msgs.at(-1), /2 ekleme/);
  d.undo(); assert.deepEqual(inB(d), [['OLD', '1']]); assert.deepEqual(inModel(d), [['OLD', '7']]);
  d.redo(); assert.deepEqual(inB(d), [['NEW', '1']]);
});

test('BATTMAN: "eklemelere uygula" kapalıyken hiçbir ekleme değişmez; ATTSYNC iç içe olanı da eşitler', async () => {
  const d = drawing();
  const { ed, msgs } = host(d, d, (f) => { const c = find(f, (x) => x.tag === 'input' && x.attrs.type === 'checkbox').at(-1); c.attrs.onchange({ target: { checked: false } }); find(f, (x) => x.tag === 'input' && x.attrs.type === 'text').find((x) => x.attrs.value === '?').attrs.onchange({ target: { value: 'x' } }); button(f, 'Tamam').attrs.onclick(); });
  await ext._battmanDialog(ed, 'A');
  assert.deepEqual(inB(d), [['OLD', '1']]); assert.deepEqual(inModel(d), [['OLD', '7']]);
  // tanıma ikinci etiket girer: ATTSYNC varsayılan değerle ekler, eskiyi korur
  const A = d.blocks.get('A'); d.blocks.set('A', { ...A, entities: [...A.entities, makeAttdef({ tag: 'EK', value: 'v', pt: [0, 2] })] });
  registry.actions.attsync(ed);
  assert.deepEqual(inB(d), [['OLD', '1'], ['EK', 'v']]); assert.deepEqual(inModel(d), [['OLD', '7'], ['EK', 'v']]);
  assert.match(msgs.at(-1), /2 ekleme/);
  registry.actions.attsync(ed); assert.match(msgs.at(-1), /zaten/);
  d.undo(); assert.deepEqual(inB(d), [['OLD', '1']]);
});
