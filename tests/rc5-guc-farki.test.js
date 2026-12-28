// rc5: PANO'da yazılan güç çizimdeki sembollerin toplamından farklıyken BOYUTLANDIR çizimin (küçük) gücüyle "UYGUN" diyordu;
// HARMONIK'te hiçbir devreye bağlanamayan satır sessizce yok sayılıyordu; KISADEVRE kaynak verisi yokken üst sınırı söylemiyordu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setup, openDialog, registry } from './_diyalog.js';
import '../src/ext/harmonics.js';
import '../src/ext/sc2.js';
import { scDialog } from '../src/ext/sc2.js';
import { computeLoadFlow } from '../src/ext/loadflow.js';
import { computeGridConn } from '../src/ext/gridconn.js';
import { runDimension } from '../src/ext/dimension.js';
import { applyDimension, dimensionCsv } from '../src/net/dimension.js';
import { DEFAULTS as HARM } from '../src/harmonics.js';
import { newPanel, computeProject } from '../src/panel.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, setAttr } from '../src/electrical.js';
import { buildNetGraph, powerMismatches, withLargerPower } from '../src/netgraph.js';
import { evaluate, getPack, createContext } from '../src/rules.js';
import netPack from '../src/rules/net.js';
import { decodeVcad } from '../src/vcadfile.js';
import { SAMPLE_PATH } from '../src/sampleproject.js';

const PRIZ = 'VC_PRIZ_TOPRAKLI';
/** semboller: [[pano, devre, W]] */
function cizim(syms) {
  const doc = new CadDocument();
  ensureSymbolBlock(doc, PRIZ); ensureAttdefs(doc, PRIZ);
  doc.addEntities('yük', syms.map(([pano, devre, W], i) => {
    const e = { type: 'INSERT', layer: '0', colorIndex: 256, name: PRIZ, insertionPoint: { x: i * 1000, y: 0, z: 0 }, xScale: 100, yScale: 100, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1 };
    for (const [k, v] of Object.entries({ PANO: pano, DEVRE: devre, GUC: String(W) })) setAttr(doc, e, k, v);
    return e;
  }));
  return doc;
}
const devre = (no, o = {}) => ({ no, desc: `Yük ${no}`, kind: 'diger', phase: '3F', P: 20, cos: 0.9, L: 30, cable: 'NYY 5x16', S: 16, curve: 'C', In: 40, rcd: false, ...o });
const pano = (name, circuits, o = {}) => ({ ...newPanel(), name, method: 'C', Ze: 0.05, Ik3: 6, Icn: 10, supply: 'trafo', feeder: { cable: 'NYY 5x120', L: 20, S: 120, mat: 'Cu' }, circuits, ...o });
const ac = (list, syms) => setup(list, cizim(syms));
const satir = (R, k) => R.rows.find((r) => `${r.pano}/${r.no}` === k);

test('ağ grafiği: cetvel ve çizim gücü farklıysa büyüğü hesaba girer, iki değer de yazılır; eşitse değişmez', () => {
  for (const [P, W] of [[20, 2100], [2, 21000]]) {
    const G = buildNetGraph(cizim([['TP-1', '1', W]]), { list: [pano('TP-1', [devre('1', { P })])] });
    const n = G.nodes.get('C:TP-1/1');
    assert.equal(n.kW, Math.max(P, W / 1000));
    const i = G.issues.find((x) => x.kind === 'powerMismatch');
    assert.match(i.text, new RegExp(`TP-1/1.*${P} kW.*${String(W / 1000).replace('.', ',')} kW`));
  }
  const list = [pano('TP-1', [devre('1', { P: 2.1 })])], G = buildNetGraph(cizim([['TP-1', '1', 2100]]), { list });
  assert.ok(!G.issues.some((x) => x.kind === 'powerMismatch'));
  assert.equal(withLargerPower(list, powerMismatches(G)), list, 'fark yoksa liste kendisi');
});

test('boyutlandırma: cetvelde 20 kW, çizimde 2,1 kW → 20 kW ile; kesit ve şalter küçük güce göre küçülmez', () => {
  const H = ac([pano('TP-1', [devre('1')])], [['TP-1', '1', 2100]]);
  const R = runDimension({ onlyIncrease: false, sizeDevice: true }), r = satir(R, 'TP-1/1');
  assert.ok(r.Ib > 31.5 && r.Ib < 34, `Ib = ${r.Ib}`);
  assert.equal(r.In, 40);
  assert.ok(r.to.S >= 6, `S = ${r.to.S}`);
  const i = R.issues.find((x) => x.code === 'powerMismatch');
  assert.match(i.text, /TP-1\/1/); assert.match(i.text, /20 kW/); assert.match(i.text, /2,1 kW/);
  assert.ok(r.notes.some((n) => /20 kW/.test(n) && /2,1 kW/.test(n)));
  assert.match(dimensionCsv(R), /2,1 kW/);
  applyDimension(H.project(), R);
  assert.ok(H.project().list[0].circuits[0].S >= 6);
  assert.equal(H.project().list[0].circuits[0].P, 20);
});

test('boyutlandırma: çizimdeki güç büyükse sonuç, cetvelde o güç yazılıymış gibi (devre, besleme, üst pano, Σ%e)', () => {
  const kur = (P) => [pano('ADP', [devre('1', { P: 5 })]), pano('TP-1', [devre('1', { P, In: '' })], { parent: 'ADP', Ze: '', Ik3: '' })];
  const syms = [['ADP', '1', 5000], ['TP-1', '1', 20000]];
  const al = (P) => { const H = ac(kur(P), syms); const R = runDimension(); assert.equal(H.project().list[1].circuits[0].P, P); return R; };
  const az = al(2), tam = al(20);
  assert.ok(!tam.issues.some((x) => x.code === 'powerMismatch'));
  for (const k of ['TP-1/1', 'ADP/→TP-1']) {
    const a = satir(az, k), b = satir(tam, k);
    assert.ok(a.Ib >= b.Ib - 1e-6, `${k} Ib ${a.Ib} ≥ ${b.Ib}`);
    assert.ok(a.criteria.c4.cum >= b.criteria.c4.cum - 1e-6, k);
    assert.equal(a.In, b.In, k);
    assert.ok(a.notes.some((n) => /TP-1\/1/.test(n)), `${k} notu`);
  }
  assert.ok(!satir(az, 'ADP/1').notes.some((n) => /TP-1\/1/.test(n)), 'ilgisiz devrede not yok');
  // cetvelde büyük, çizimde küçük: üst pano beslemesi de büyük güçle
  ac(kur(20), [['ADP', '1', 5000], ['TP-1', '1', 2000]]);
  const ust = satir(runDimension(), 'ADP/→TP-1'), dog = satir(tam, 'ADP/→TP-1');
  assert.ok(Math.abs(ust.Ib - dog.Ib) < 1e-6 && Math.abs(ust.criteria.c4.pct - dog.criteria.c4.pct) < 1e-9);
});

test('boyutlandırma: cos φ girilmemişse yük akışının varsayılanıyla "uygun" denmez', () => {
  ac([pano('TP-1', [devre('1', { cos: '' })])], [['TP-1', '1', 20000]]);
  const c = satir(runDimension(), 'TP-1/1').criteria;
  assert.equal(c.c1.status, 'unchecked'); assert.equal(c.c4.status, 'unchecked');
});

test('örnek proje: fırın 2,5 → 6 kW yazılınca BOYUTLANDIR da PANO gibi uygun değil der', () => {
  const o = decodeVcad(new Uint8Array(fs.readFileSync(new URL('../public/' + SAMPLE_PATH, import.meta.url)))).obj, doc = new CadDocument();
  doc.loadNative(o, 'x.vcad');
  const H = setup(o.panels.list, doc), P = H.project(); P.source = o.panels.source;
  assert.ok(!runDimension().issues.some((i) => i.code === 'powerMismatch'));
  const pn = P.list[0], c = pn.circuits.find((x) => /fırın/i.test(x.desc)); assert.equal(+c.P, 2.5);
  c.P = 6;
  const pan = computeProject(P.list, P.source).get(pn.name).rows.find((r) => r.no === c.no); assert.equal(pan.warnIn, true);
  const R = runDimension(), r = satir(R, `${pn.name}/${c.no}`);
  assert.ok(r.Ib >= pan.I * 0.97, `${r.Ib} / ${pan.I}`); assert.equal(r.criteria.c1.status, 'bad');
  assert.ok(R.issues.some((i) => /6 kW/.test(i.text) && /2,5 kW/.test(i.text)));
  const f = evaluate({ project: P, doc }, { packList: [netPack, getPack('dimension')] }).findings;
  assert.ok(f.some((x) => x.code === 'NET.POWERMISMATCH')); assert.ok(f.some((x) => x.code === 'DIM.C1' && x.refs.circuit === c.no));
});

test('yük akışı farkı yazar; en düşük yük durumunda küçük güç kullanılır', () => {
  const H = ac([pano('TP-1', [devre('1')])], [['TP-1', '1', 2000]]);
  const r = computeLoadFlow();
  assert.ok(r.L.issues.some((i) => i.code === 'powerMismatch'));
  assert.ok(Math.abs(r.L.net.loads[0].P - 20) < 1e-9);
  H.modelDoc.net = { sources: [{ id: 'pv1', kind: 'pv', name: 'GES', bus: 'P:TP-1', params: { Sr: 30, Ur: 400 } }] };
  const { A } = computeGridConn({ settings: { minLoad: 100, maxLoad: 100 } });
  const yuk = (k) => A.cases[k].net.loads.find((l) => !l.meta.gen).P;
  assert.ok(Math.abs(yuk('maxgen') - 2) < 1e-9); assert.ok(Math.abs(yuk('normal') - 20) < 1e-9);
  assert.ok(A.issues.some((i) => /TP-1\/1/.test(i.text) && /20 kW/.test(i.text)));
});

test('cihazı da boyutlandır: tabloda "uygun" gösterilen yeni In Uygula ile devreye ve tali pano beslemesine yazılır', () => {
  const H = ac([pano('ADP', [devre('1', { P: 5 })]), pano('TP-1', [devre('1', { In: 16 })], { parent: 'ADP', ks: 1, Ze: '', Ik3: '', feeder: { cable: 'NYY 5x16', L: 20, S: 16, mat: 'Cu', In: 20 } })], [['ADP', '1', 5000], ['TP-1', '1', 2000]]);
  const R = runDimension({ sizeDevice: true });
  for (const k of ['TP-1/1', 'ADP/→TP-1']) { assert.equal(satir(R, k).In, 40); assert.equal(satir(R, k).criteria.c1.status, 'ok', k); }
  applyDimension(H.project(), R);
  const [, tp] = H.project().list;
  assert.equal(+tp.circuits[0].In, 40); assert.equal(+tp.feeder.In, 40);
  assert.ok(!computeProject(H.project().list).get('TP-1').rows[0].warnIn);
});

test('cihazı da boyutlandır: kilitli satırda ve DENETLE\'de girilen In ile yargılanır', () => {
  const H = ac([pano('TP-1', [devre('1', { In: 16, sizeLock: true })])], [['TP-1', '1', 2000]]);
  const r = satir(runDimension({ sizeDevice: true }), 'TP-1/1');
  assert.equal(r.In, 16); assert.equal(r.criteria.c1.status, 'bad');
  delete H.project().list[0].circuits[0].sizeLock;
  H.project().ext = { dimension: { dim: { sizeDevice: true } } };
  const f = evaluate({ project: H.project(), doc: H.modelDoc }, { packList: [getPack('dimension')] }).findings;
  assert.ok(f.some((x) => x.code === 'DIM.C1' && x.refs.circuit === '1'));
});

test('güç farkı varken şalter küçük kalıyorsa kesit o şaltere göre küçültülmez', () => {
  ac([pano('TP-1', [devre('1', { In: 16 })])], [['TP-1', '1', 2000]]);
  const r = satir(runDimension({ onlyIncrease: false }), 'TP-1/1');
  assert.equal(r.criteria.c1.status, 'bad'); assert.equal(r.to.S, 16); assert.equal(r.changed, false);
});

test('DENETLE ağ hesaplarında pano sonuçları pencerelerdeki gibi büyük güçle; fark yoksa aynı nesne', () => {
  const list = [pano('TP-1', [devre('1', { P: 2 })])];
  const c = createContext({ project: { list }, doc: cizim([['TP-1', '1', 20000]]) });
  assert.equal(c.panels().get('TP-1').Pk, 2); assert.equal(c.netPanels().get('TP-1').Pk, 20);
  const e = createContext({ project: { list }, doc: cizim([['TP-1', '1', 2000]]) });
  assert.equal(e.netPanels(), e.panels());
});

// ---------------------------------------------------------------- HARMONIK adı devreyle eşleşmiyor
const yuk = (o) => ({ name: 'Yük', n: 1, mode: 'I', I1: 32, P: '', cos: 1, spec: 'table', pct: { 3: 60, 5: 10 }, ...o });
function boyut(loads, circuits) {
  const H = setup([pano('TP-1', circuits)]); H.project().ext = { harmonics: { ...structuredClone(HARM), loads } };
  return runDimension();
}
const dar = (no, o = {}) => devre(no, { S: 10, cable: 'NYY 5x10', ...o });

test('harmonik: devreye bağlanamayan tam satır adıyla yazılır, etkileyeceği devrede Ö1 "uygun" olmaz', () => {
  assert.equal(satir(boyut([], [dar('1')]), 'TP-1/1').criteria.c1.status, 'ok');
  const R = boyut([yuk({ name: 'Priz X' })], [dar('1'), devre('2', { S: 95, cable: 'NYY 5x95' }), dar('3', { thd3: 5 })]);
  const i = R.issues.find((x) => x.code === 'harmUnassigned');
  assert.match(i.text, /Priz X/); assert.match(i.text, /pano\/devre no/); assert.match(i.text, /TP-1\/1/);
  const c1 = satir(R, 'TP-1/1').criteria.c1;
  assert.equal(c1.status, 'unchecked'); assert.match(c1.lines.join('\n'), /Priz X/);
  assert.equal(satir(R, 'TP-1/2').criteria.c1.status, 'ok', 'bu harmonikle de sağlanan devre');
  assert.equal(satir(R, 'TP-1/3').criteria.c1.status, 'ok', 'elle girilen THDi3');
});

test('harmonik: pencerenin açılışta koyduğu örnek yük bulgu üretmez; değiştirilince üretir', () => {
  const ornek = structuredClone(HARM.loads), var_ = (loads) => boyut(loads, [dar('1', { desc: 'Pompa' })]).issues.some((x) => x.code === 'harmUnassigned');
  assert.equal(var_(ornek), false); assert.equal(var_([{ ...ornek[0], I1: 90 }]), true); assert.equal(var_([{ ...ornek[0], name: 'Sürücü' }]), true);
});

test('harmonik: tek devrenin açıklamasıyla aynı ad o devreye bağlanır; iki devrede geçen ad bağlanmaz; doğrusal satır etkisiz', () => {
  const R = boyut([yuk({ name: 'Priz X' })], [dar('1', { desc: 'Priz X' }), dar('2')]);
  assert.ok(!R.issues.some((x) => x.code === 'harmUnassigned'));
  assert.ok(satir(R, 'TP-1/1').thd3 > 50); assert.ok(satir(R, 'TP-1/1').to.S > 10, 'kesit harmoniğe göre büyür');
  assert.equal(satir(R, 'TP-1/2').criteria.c1.status, 'ok');
  const Q = boyut([yuk({ name: 'Priz X' })], [dar('1', { desc: 'Priz X' }), dar('2', { desc: 'Priz X' })]);
  assert.ok(Q.issues.some((x) => x.code === 'harmUnassigned'));
  for (const k of ['TP-1/1', 'TP-1/2']) assert.equal(satir(Q, k).criteria.c1.status, 'unchecked');
  const D = boyut([yuk({ name: 'Priz X', pct: { 3: 0, 5: 0 } })], [dar('1')]);
  assert.ok(!D.issues.some((x) => x.code === 'harmUnassigned')); assert.equal(satir(D, 'TP-1/1').criteria.c1.status, 'ok');
});

test('HARMONIK penceresi beklenen ad biçimini söyler', async () => {
  const H = setup([pano('TP-1', [devre('1')])]);
  const f = await openDialog(H, () => registry.actions.harmonics());
  assert.match(f.querySelector('[data-hm="namehint"]').textContent, /pano\/devre no/);
});

// ---------------------------------------------------------------- KISADEVRE
test('kısa devre: kaynak verisi yokken ilk sekmedeki değer üst sınır olarak yazılır, veri varken yazılmaz', async () => {
  const H = setup([pano('ADP', [devre('1')])]);
  const f = await openDialog(H, () => scDialog('buses'));
  assert.match(f.querySelector('tbody').textContent, /≤ [\d.,]+.*üst sınır \(kaynak verisi yok\)/);
  H.project().source = { SkQ: 250, Sr: 630, uk: 4, Pk: 6.5 };
  const g = await openDialog(H, () => scDialog('buses'));
  assert.doesNotMatch(g.querySelector('tbody').textContent, /≤|üst sınır/);
});
