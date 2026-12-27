// Tel, kablo ve bara bulguları (gpt-semalar): TELNUM alt sayacı ve seçimi, damar yeniden kullanımı, uç yönü, korunan sayfanın baraları
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { registry, setHost } from '../src/ext-api.js';
import { generatePages } from '../src/plc/pages.js';
import { generate, setPageLock } from '../src/schemgen.js';
import { buildSchemNet } from '../src/schemnet.js';
import { planWireNumbers, wireNumberChanges, wireFindings } from '../src/wirenum.js';
import { schemModel, schemRows } from '../src/schemrules.js';
import { commitAcross } from '../src/multicommit.js';
import { newId } from '../src/editor.js';
import * as P from '../src/plc.js';
import { runWireNumbering, assignCable } from '../src/ext/schemnet.js';
import { SCHEM_SYMBOLS, ensureSymbolBlock } from '../src/symbols.js';
import { INS, LN } from './schemnet-fixture.js';

const TEL = { layer: 'E-TEL' };
const h = (tag, attrs, ...kids) => ({ tag, value: attrs?.value ?? kids.flat().find((k) => k?.attrs?.selected)?.value ?? '', checked: !!attrs?.checked, attrs: attrs || {}, style: {}, kids: kids.flat(), append(...k) { this.kids.push(...k.flat()); }, replaceChildren(...k) { this.kids = k.flat(); } });
const metin = (n) => (n == null ? '' : typeof n === 'object' ? (n.kids || []).map(metin).join('') : String(n));
const hepsi = (n, f, out = []) => { if (n && typeof n === 'object') { if (f(n)) out.push(n); for (const k of n.kids || []) hepsi(k, f, out); } return out; };
function cizim(list) {
  const doc = new CadDocument(); for (const s of SCHEM_SYMBOLS) ensureSymbolBlock(doc, s.name);
  const ids = doc.addEntities('ekle', list);
  const H = { modelDoc: doc, doc, h, renderer: { request() {} }, toast() {}, editor: { sel: new Set(), run() {} }, app: {} }; setHost(H);
  return { doc, ids, H };
}
const nolar = (doc) => [...doc.items.values()].filter((i) => i.e.type === 'LINE').map((i) => i.e._wire?.no);
const etiket = (doc) => [...doc.items.values()].filter((i) => i.e._wno != null).map((i) => i.e.text).sort();
const ucTel = () => cizim([100, 50, 0].map((y) => LN(0, y, 100, y, TEL)));

test('TELNUM alt sayacı aynı adlı ayrı potansiyellerde ortaktır', () => {
  let m = P.addStation(P.emptyModel(), { name: 'A1', dt: '-A1' }); for (let i = 0; i < 2; i++) m = P.addCard(m, m.stations[0].uid, { kind: 'DI', channels: 4 });
  const md = new CadDocument(); md.vcPlc = m; generatePages(md);
  const opt = { scheme: 'potential', format: '{POT}.{n}' };
  const sn = buildSchemNet(md), plan = planWireNumbers(sn, opt), no = [...plan.numbers.values()];
  assert.equal(new Set(no).size, no.length, no.join()); assert.ok(no.includes('L+.1') && no.includes('M.2'));
  commitAcross(md, wireNumberChanges(sn, plan, { newId }).per, 'TELNUM');
  assert.deepEqual(wireFindings(buildSchemNet(md)).filter((f) => f.code === 'TEL.NOCIFT'), []);
});

test('TELNUM yalnız seçili: öteki tellerin numarası ve etiketi değişmez', () => {
  const { doc, ids, H } = ucTel();
  runWireNumbering({ scheme: 'sequential' }); assert.deepEqual(etiket(doc), ['1', '2', '3']);
  H.editor.sel = new Set([ids[1]]);
  const r = runWireNumbering({ scheme: 'sequential', start: 10, selection: true, place: 'none' });
  assert.deepEqual(nolar(doc), ['1', '10', '3']); assert.deepEqual(etiket(doc), ['1', '3']); assert.equal(r.labelsRemoved, 1);
  runWireNumbering({ scheme: 'sequential', start: 20, selection: true, place: 'wire' });
  assert.deepEqual(etiket(doc), ['1', '20', '3']);
});

test('TELNUM penceresi: "yalnız seçili" önizlemesi yapılacak numarayı gösterir', async () => {
  const { ids, H } = ucTel(); runWireNumbering({ scheme: 'sequential' });
  H.editor.sel = new Set([ids[1]]);
  const f = h('div', {}); H.openDlg = (build) => { build(f, () => {}, () => {}); return Promise.resolve(null); };
  registry.actions.schemWireNum(); await new Promise((r) => setTimeout(r, 0));
  const start = hepsi(f, (n) => n.tag === 'input' && n.attrs.type === 'number' && n.attrs.min === '0' && !n.attrs.step)[0];
  const secili = hepsi(f, (n) => n.tag === 'input' && n.attrs.type === 'checkbox')[1];
  const onizleme = () => hepsi(f, (n) => /max-height:24vh/.test(n.attrs?.style || ''))[0].kids.map(metin);
  start.value = '10'; start.oninput(); assert.equal(onizleme().length, 3);
  secili.checked = true; secili.onchange();
  assert.deepEqual(onizleme().map((s) => s.split(' ')[0]), ['10']);
});

const ikiParca = () => cizim([
  INS('VC_KLEMENS', 0, 0, { DT: '-X1', BN: '1' }), INS('VC_KLEMENS', 100, 0, { DT: '-X2', BN: '2' }), LN(0, 5, 50, 5, TEL), LN(50, 5, 100, 5, TEL)]);
test('kabloya iki adımda atanan aynı sinyal tek damar kullanır', () => {
  const { doc, ids, H } = ikiParca();
  H.editor.sel = new Set([ids[2]]); assignCable({ spec: { dt: '-W1', cores: '1 2 3' } });
  H.editor.sel = new Set([ids[3]]); assignCable({ cable: schemModel(doc).cables[0] });
  const R = schemRows(schemModel(doc));
  assert.equal(R.cables[0].used, 1);
  assert.deepEqual(R.cablecores.filter((r) => r.used).map((r) => [r.core, r.from, r.to]), [['1', '-X1:1', '-X2:2']]);
});

test('kablo listesi, damar planı ve tel listesi aynı kaynak / hedefi yazar (çizim yönü ne olursa olsun)', () => {
  for (const ters of [false, true]) {
    const { doc, ids, H } = cizim([INS('VC_KLEMENS', 0, 0, { DT: '-X1', BN: '1' }), INS('VC_KLEMENS', 100, 0, { DT: '-X2', BN: '2' }), ters ? LN(100, 5, 0, 5, TEL) : LN(0, 5, 100, 5, TEL)]);
    H.editor.sel = new Set([ids[2]]); assignCable({ spec: { dt: '-W1', cores: '1 2 3' } });
    const R = schemRows(schemModel(doc)), uc = (r) => [r.from, r.to];
    assert.deepEqual(uc(R.cables[0]), ['-X1', '-X2']); assert.deepEqual(uc(R.cablecores[0]), ['-X1:1', '-X2:2']); assert.deepEqual(uc(R.wires[0]), ['-X1:1', '-X2:2']);
  }
});

const motor = (panel, no) => ({ panel, no: String(no), name: `M${no}`, load: 'motor', pKw: 3 });
const bara = (md) => { // sayfa → baraların sinyal anahtarları
  const sn = buildSchemNet(md), o = {};
  for (const n of sn.pins) if (n.fn.kind === 'interrupt') (o[n.fn.sheet] ||= {})[n.fn.name.replace(/-.*/, '')] = sn.signalOf(n).key;
  return o;
};
test('kilitli sayfanın baraları panonun yeni sayfasında sürer, öteki panoya karışmaz', () => {
  const md = new CadDocument(); generate(md, { circuits: [motor('TP-1', 1)], panels: '*' });
  setPageLock(md, md.layouts[0], true);
  generate(md, { circuits: [motor('TP-1', 1), motor('TP-1', 2), motor('TP-2', 1)], panels: '*' });
  const b = Object.values(bara(md)); assert.equal(b.length, 3);
  assert.deepEqual(b[0], b[1]); assert.equal(new Set([...Object.values(b[0]), ...Object.values(b[2])]).size, 10);
});
test('öteki pano silinince kilitli sayfanın ekli bara adı ("L1-TP1") sürer', () => {
  const md = new CadDocument(); generate(md, { circuits: [motor('TP-1', 1), motor('TP-2', 1)], panels: '*' });
  setPageLock(md, md.layouts[0], true);
  generate(md, { circuits: [motor('TP-1', 1), motor('TP-1', 2)], panels: '*' });
  const b = Object.values(bara(md)); assert.equal(b.length, 2); assert.deepEqual(b[0], b[1]);
});
