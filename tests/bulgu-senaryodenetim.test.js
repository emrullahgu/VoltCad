// Senaryo bulguları 3, 4, 6, 10'un bağımsız denetimi: motor kabulleri, silinen güzergâh ve yerleştirilen METRAJ tablosu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { getHost, setHost, registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { newPanel, computeProject } from '../src/panel.js';
import { evaluate, createContext } from '../src/rules.js';
import { syncPanel, ensureAttdefs, setAttr, LINYE_LAYER } from '../src/electrical.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { scheduleDrift } from '../src/autocircuit.js';
import { applyLengths } from '../src/tray3d.js';
import { projectBoq, boqEntities } from '../src/boq.js';
import { boqMark } from '../src/ext/placed.js';
import { runDimension } from '../src/ext/dimension.js';
import { computeAll, reportSection, genLoadsFromPanels } from '../src/ext/losses.js';
import { sizeGenerator } from '../src/net/sources.js';
import { buildNetModel } from '../src/net/model.js';
import { scAnalyze } from '../src/net/shortcircuit.js';

cizim(); // eklentiler sahte uygulamayla başlar
const SRC = { Sr: 1000, uk: 6, Pk: 10, SkQ: 500, Ur: 400, c: 1.1 };
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const kur = (project, doc) => setHost({ ...getHost(), doc, modelDoc: doc, project: () => project, saveProject() {} });

// ---------------- motor ----------------
const mot = (o = {}) => ({ no: '1', desc: 'Pompa', kind: 'motor', phase: '3F', P: 110, eta: 0.92, cos: 0.85, kst: 7, L: 40, cable: 'NYY 4x95', S: 95, curve: 'D', In: 160, ...o });
const motor = (list) => {
  const p = { ...newPanel(), name: 'ADP', U: 400, U1: 230, ks: 1, supply: 'trafo', Icn: 50, circuits: list }, project = { list: [p], source: SRC, ext: {} };
  kur(project, new CadDocument());
  return { p, project, sc: () => scAnalyze(buildNetModel({ project }), { settings: { motors: 'on' } }) };
};

test('KISADEVRE: cos φ girilmemiş motorun katkısı 0,85 ile bulunur ve kabul adıyla yazılır', () => {
  const Ik = (s) => Math.max(...[...(s.buses.values?.() ?? s.buses)].map((b) => b.Ik3max || 0)), tam = Ik(motor([mot()]).sc());
  for (const cos of ['', undefined, 0, 1.2]) {
    const s = motor([mot({ cos })]).sc();
    near(Ik(s), tam, 1e-6, `cos φ ${cos}:`);
    assert.match(s.issues.filter((i) => i.code === 'motorAssumed').map((i) => i.text).join(), /cos φ = 0,85/);
  }
});

test('PANO: sLR girilmiş, cos φ girilmemiş motorda kalkış akımı sLR·P\'dir; öbür motorların katkısı da kaybolmaz', () => {
  const r = computeProject([motor([mot({ kst: '', slr: 8, cos: '' }), mot({ no: '2' })]).p], SRC).get('ADP');
  near(r.rows[0].motor.Ist, (8 * 110 * 1000) / (Math.sqrt(3) * 400), 0.01); // 1270,2 A
  assert.ok(r.IkMotor > 2.5, `katkı ${r.IkMotor}`);
});

test('JENSEC: olanaksız cos φ sürücünün giriş güç katsayısının arkasında kaybolmaz', () => {
  const { p } = motor([mot({ cos: 1.3, start: 'VFD', pfIn: 0.95 })]), G = sizeGenerator({ loads: genLoadsFromPanels([p]), diversity: 1, maxLoading: 80, xd: 0.25, dip: 15, startCap: 2.5 });
  assert.equal(G.ok, false); assert.match(G.errors.join(), /cos φ.*1[.,]3/);
});

// ---------------- silinen güzergâh ----------------
const sembol = (doc, x, no = '1') => {
  const name = 'VC_PRIZ_TOPRAKLI'; ensureSymbolBlock(doc, name); ensureAttdefs(doc, name);
  const e = { type: 'INSERT', name, layer: 'E-PRIZ', insertionPoint: { x, y: 0, z: 0 }, xScale: 300, yScale: 300, zScale: 1, rotation: 0 };
  for (const [k, v] of [['PANO', 'P1'], ['DEVRE', no], ['GUC', '300']]) setAttr(doc, e, k, v);
  return e;
};
const yol = (x, no = '1') => ({ type: 'LWPOLYLINE', layer: LINYE_LAYER, flag: 0, _circuit: `P1/${no}`, vertices: [{ x: 0, y: 0 }, { x, y: 0 }] });
const ekle = (name, s = 1) => ({ type: 'INSERT', name, layer: '0', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: s, yScale: s, zScale: s, rotation: 0 });
function plan(doc = new CadDocument()) {
  const ids = doc.addEntities('x', [sembol(doc, 13000), yol(13000), sembol(doc, 20000, '2'), yol(20000, '2')]);
  const pn = { ...newPanel(), name: 'P1', Icn: 50, supply: 'trafo', feeder: { cable: 'NYY 4x16', S: 16, L: 10, mat: 'Cu' }, circuits: [] }, project = { list: [pn], cur: 0, source: SRC, ext: {} };
  syncPanel(pn, doc, 0.001); kur(project, doc);
  return { doc, pn, project, ids, lost: () => scheduleDrift(doc, [pn], { unitM: 0.001 }).filter((d) => d.lost).map((d) => d.no) };
}
/** Nesneleri bloğa taşır (BLOCK gibi) */
const blokla = (doc, ids, s = 1) => {
  doc.blocks.set('PLAN', { name: 'PLAN', basePoint: { x: 0, y: 0, z: 0 }, entities: ids.map((id) => { const e = structuredClone(doc.items.get(id).e); for (const v of e.vertices || []) v.x /= s; return e; }) });
  doc.blocks.set('DIS', { name: 'DIS', basePoint: { x: 0, y: 0, z: 0 }, entities: [ekle('PLAN')] });
  doc.addEntities('b', [ekle('DIS', s)], ids.map((id) => ({ id, before: structuredClone(doc.items.get(id).e), after: null })));
};

test('blok içine alınan güzergâh silinmiş sayılmaz; bloktakinin boyu tutmuyorsa sayılır', () => {
  for (const k of [[0, 1, 2, 3], [1, 3]]) for (const s of [1, 1000]) { const { doc, ids, lost } = plan(); blokla(doc, k.map((i) => ids[i]), s); assert.deepEqual(lost(), [], `${k} ölçek ${s}`); }
  const { doc, ids, lost } = plan(); doc.deleteIds('sil', [ids[1]]); assert.deepEqual(lost(), ['1']);
  doc.blocks.set('ESKI', { name: 'ESKI', basePoint: { x: 0, y: 0, z: 0 }, entities: [yol(5000)] }); doc.addEntities('b', [ekle('ESKI')]);
  assert.deepEqual(lost(), ['1'], 'başka bir planın aynı adlı kısa hattı');
});

test('TAVA3B aynı boyu bulursa boy doğrulanmıştır', () => {
  const { doc, project, ids, lost } = plan(); doc.deleteIds('sil', [ids[1]]); assert.deepEqual(lost(), ['1']);
  applyLengths(project, [{ ok: true, panel: 'P1', no: '1', Lm: 13 }]); assert.deepEqual(lost(), []);
});

test('BOYUTLANDIR ve kayıp hesabı silinen güzergâhın boyuyla hesapladığını söyler', () => {
  const { doc, project, ids } = plan(), L = () => runDimension().issues.filter((i) => i.code === 'lostRoute');
  const rapor = () => { const s = []; reportSection({ heading() {}, kv() {}, table() {}, para: (x) => s.push(x) }, { list: project.list, src: SRC }); return s.join('\n'); };
  project.ext.losses = { report: true };
  const lostText = (A) => A.net.lostL((s, p) => s.replace(/\{(\w+)\}/g, (_, k) => p?.[k] ?? ''));
  assert.deepEqual(L(), []); assert.equal(lostText(computeAll()), ''); assert.doesNotMatch(rapor(), /güzergâhı yok/);
  doc.deleteIds('sil', [ids[1]]);
  assert.match(L()[0]?.text, /P1: 1 \(çizimde güzergâhı yok, L = 13(,0)? m/); assert.match(lostText(computeAll()), /P1: 1 \(çizimde güzergâhı yok/); assert.match(rapor(), /Uyarı: P1: 1 \(çizimde güzergâhı yok/);
});

// ---------------- METRAJ tablosu ----------------
function metraj() {
  const S = cizim(), o = plan(S.doc), { doc, project } = o;
  const nesne = () => boqEntities(doc, projectBoq(project.list, doc, SRC), [50000, 700], 250, boqMark(project.list, doc, SRC)), tablo = doc.addEntities('metraj', nesne());
  const bulgu = (p = project) => evaluate(createContext({ doc, project: p }), {}).findings.filter((f) => f.code === 'METRAJ.CIZIMESKI').map((f) => f.message);
  return { S, ...o, nesne, tablo, bulgu };
}

test('pano projesi olmadan açılan çizimde SEMAGUNCELLE METRAJ tablosunun kablo ve pano kalemlerini silmez', () => {
  const { S, doc, project, bulgu } = metraj(), bos = { list: [], source: null, ext: {} }, n = doc.order.length;
  assert.deepEqual(bulgu(), []); assert.match(bulgu(bos).join(), /METRAJ tablosu: kaynağı projede yok/);
  kur(bos, doc); S.go('SEMAGUNCELLE'); assert.match(S.msg, /Yenilenemedi: METRAJ tablosu \(kaynağı projede yok\)/); assert.equal(doc.order.length, n);
  kur(project, doc); assert.deepEqual(bulgu(), []);
});

test('pano projesi hiç olmayan çizimin METRAJ tablosu yenilenir', () => {
  const { S, doc, project, ids, tablo, nesne, bulgu } = metraj(); doc.deleteIds('sil', tablo); project.list = []; doc.addEntities('m', nesne()); assert.deepEqual(bulgu(), []);
  doc.deleteIds('sil', [ids[0]]); assert.equal(bulgu().length, 1); S.go('SEMAGUNCELLE'); assert.deepEqual(bulgu(), []);
});

test('sonradan bağlanan dış referans ve paftadaki kopya da METRAJ tablosunu eskitir', () => {
  const { doc, ids, nesne, bulgu, S } = metraj();
  doc.blocks.set('MIMARI', { name: 'MIMARI', _xref: { status: 'loaded' }, basePoint: { x: 0, y: 0, z: 0 }, entities: [] }); const [x] = doc.addEntities('x', [ekle('MIMARI')]); assert.equal(bulgu().length, 1, 'tabloda dış referans notu yok'); doc.deleteIds('sil', [x]);
  doc.layouts.push({ name: 'A1', tab: 1, min: { x: 0, y: 0 }, max: { x: 841, y: 594 }, entities: nesne(), viewports: [] }); assert.deepEqual(bulgu(), []);
  doc.deleteIds('sil', [ids[0]]); assert.equal(bulgu().length, 2); S.go('SEMAGUNCELLE'); assert.match(bulgu().join(), /^A1 paftasındaki METRAJ tablosu eski/); assert.match(registry.staleDrawing(), /A1 paftasındaki/);
});
