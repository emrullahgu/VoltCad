// Açık etüt sekmeleri: ağ, cetvel ya da ayar değişince (geri al / yinele dahil) eski sonuç "eski" yazar; dosya açılınca bırakılır.
// GES yerleşimi: çizim işlemi reddedilirse yerleşim yerleştirilmiş sayılmaz.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, openTab, settle } from './_diyalog.js';
import { newPanel } from '../src/panel.js';
import { setHost, registry } from '../src/ext-api.js';
import { commitNet, netOf } from '../src/ext/netmodel.js';
import '../src/ext/gridconn.js'; import '../src/ext/arcflash.js'; import '../src/ext/loadflow.js'; import '../src/ext/motorstart.js'; import '../src/ext/motordyn.js'; import '../src/ext/harmflow.js'; import '../src/ext/unbal.js';

const TABS = ['loadflow', 'motorstart', 'motordyn', 'flicker', 'harmflow', 'unbal', 'gridconn', 'arc'];
const pano = () => Object.assign(newPanel(), { name: 'ADP', U: 400, U1: 230, circuits: [{ no: '1', desc: 'Pompa', kind: 'motor', phase: '3F', P: 11, cos: 0.85, eta: 0.9, kst: 7, L: 30, S: 6, mat: 'Cu', In: 32, curve: 'D', cable: 'NYY 4x6' }] });
const eski = (el) => el.querySelectorAll('div').filter((d) => d.getAttribute?.('data-stale') === '1' || d.attrs?.['data-stale'] === '1').length;
function kur() {
  const host = setup([pano()]), dinle = [];
  host.project().source = { mode: 'trafo', Sr: 630, uk: 4, Pk: 6, SkQ: 250, Un: 400 };
  host.onActiveDoc = (fn) => { dinle.push(fn); return () => {}; };
  setHost(host);
  host.modelDoc.on((kind) => { for (const f of dinle) f(kind, undefined, host.modelDoc); });
  return { host, doc: host.modelDoc, yukle: () => { for (const f of dinle) f('load', undefined, host.modelDoc); } };
}

for (const key of TABS) test(`${key}: ağ modeli değişince, geri alınca ve cetvel değişince açık sekme eski olduğunu yazar`, async () => {
  const { host, doc } = kur();
  let el = await openTab(key); assert.ok(el.firstChild, 'sekme çizildi'); assert.equal(eski(el), 0);
  doc.commit('çizgi', [{ id: 'c1', before: null, after: { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 1 } } }]); await settle();
  assert.equal(eski(el), 0, 'ilgisiz çizim adımı sonucu eskitmez');
  const N = netOf(); commitNet({ ...N, sources: [...N.sources, { id: 'G1', kind: 'gen', name: 'G1', bus: 'ADP', params: { Sr: 100, Ur: 400, xd2: 12 } }] }); await settle();
  assert.equal(eski(el), 1, 'jeneratör eklendi'); assert.match(el.textContent, /Bu sonuç eski/);
  commitNet(netOf()); await settle(); assert.equal(eski(el), 1, 'uyarı bir kez');
  el = await openTab(key); assert.equal(eski(el), 0, 'yeniden çizilen sekme günceldir');
  doc.undo(); doc.undo(); await settle(); assert.equal(eski(el), 1, 'geri al');
  el = await openTab(key); doc.redo(); await settle(); assert.equal(eski(el), 1, 'yinele');
  el = await openTab(key); host.project().list[0].circuits[0].P = 15; registry.rulesProject(); await settle(); assert.equal(eski(el), 1, 'cetvel');
  el = await openTab(key); doc.commit('sembol', [{ id: 's1', before: null, after: { type: 'INSERT', name: 'X', layer: '0', insertionPoint: { x: 0, y: 0, z: 0 } } }]); await settle(); assert.equal(eski(el), 1, 'yük sembolü');
  // mimari blok (kapı) etüdü eskitmez; içinde elektrik sembolü ya da PANO / DEVRE / GUC özniteliği olan blok eskitir
  const ekle = async (id, name, o = {}) => { el = await openTab(key); doc.commit('blok', [{ id, before: null, after: { type: 'INSERT', name, layer: '0', insertionPoint: { x: 0, y: 0, z: 0 }, ...o } }]); await settle(); return eski(el); };
  doc.blocks.set('KAPI', { name: 'KAPI', basePoint: { x: 0, y: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 0 } }] });
  doc.blocks.set('ODA', { name: 'ODA', basePoint: { x: 0, y: 0 }, entities: [{ type: 'INSERT', layer: '0', name: 'PRIZ', insertionPoint: { x: 0, y: 0 }, attribs: [{ tag: 'GUC', text: '300' }] }] });
  assert.equal(await ekle('k1', 'KAPI'), 0, 'kapı bloğu'); doc.undo(); await settle(); assert.equal(eski(el), 0, 'kapıyı geri al');
  assert.equal(await ekle('k2', 'KAPI', { attribs: [{ tag: 'DEVRE', text: '1' }] }), 1, 'öznitelikli blok'); assert.equal(await ekle('k3', 'ODA'), 1, 'içinde sembol olan blok');
});

test('GESBAGLANTI ve ARKPARLAMA: kendi ayarı ve kısa devre ayarı değişince eski yazar; uyarı sekmenin kendi düğmesini söyler', async () => {
  for (const [key, ayar, dugme] of [['gridconn', 'gridconn', 'Yeniden hesapla'], ['arc', 'arcflash', 'Yenile']]) {
    const { host, doc } = kur(); let el = await openTab(key); assert.equal(eski(el), 0);
    doc.sc2 = { Tk: 3 }; registry.rulesProject(); await settle(); assert.equal(eski(el), 1, `${key}: kısa devre ayarı`);
    el = await openTab(key); (host.project().ext ||= {}).tcc = { devices: [{ id: 'x' }] }; registry.rulesProject(); await settle(); assert.equal(eski(el), key === 'arc' ? 1 : 0, 'TCC cihazı yalnız ark hesabının girdisidir');
    el = await openTab(key); (host.project().ext[ayar] ||= {})[key === 'arc' ? 'settings' : 'minLoad'] = key === 'arc' ? { thresholdCal: 3 } : 7; registry.rulesProject(); await settle();
    assert.equal(eski(el), 1, `${key}: kendi ayarı`); assert.ok(el.textContent.includes(`"${dugme}" düğmesine`));
    assert.ok(el.querySelectorAll('button').some((b) => b.textContent === dugme), 'düğme sekmede var');
  }
});

test('başka etüt sekmesinin ilk açılışı ve "rapora ekle" seçimi sonucu eskitmez; o sekmedeki ayar değişikliği eskitir', async () => {
  for (const key of TABS.filter((k) => k !== 'loadflow')) {
    const { host } = kur(), el = await openTab(key), P = host.project();
    await openTab('loadflow'); registry.rulesProject(); await settle();
    assert.ok(P.ext.loadflow, 'öbür sekme varsayılanlarını yazdı'); assert.equal(eski(el), 0, key);
    P.ext.loadflow.report = !P.ext.loadflow.report; registry.rulesProject(); await settle(); assert.equal(eski(el), 0, `${key}: report`);
    P.ext.loadflow.Uop = 105; registry.rulesProject(); await settle(); assert.equal(eski(el), 1, `${key}: kaynak gerilimi`);
  }
});

test('dosya açılınca motor kalkışı, dinamik kalkış ve flicker sekmesi önceki projeye bağlı kalmaz', async () => {
  for (const key of ['motorstart', 'motordyn', 'flicker', 'gridconn', 'arc']) {
    const { host, yukle } = kur(), el = await openTab(key), once = el.firstChild;
    host.setProject({ list: [Object.assign(pano(), { name: 'YENI' })], cur: 0, source: null, ext: {} });
    yukle(); await new Promise((r) => setTimeout(r, 80));
    assert.notEqual(el.firstChild, once, key); assert.doesNotMatch(el.textContent, /ADP/); assert.ok(!(key in host.project().ext), 'etüt yeni projeye eklenmez');
  }
});

// ---- GES yerleşimi: reddedilen çizim işlemi
const PVL = await import('../src/ext/pvlayout.js');
const { kur: kurGes } = await import('./_bosdeger.js');
const { CadDocument } = await import('../src/document.js');
test('GESYERLES: çizim reddedilirse (veto) yerleşim yerleştirilmiş sayılmaz; önceki yerleşim ve özeti kalır', () => {
  const doc = new CadDocument(), project = { list: [], cur: 0, source: null, ext: {} }; kurGes({ doc, project, extra: { unitMm: () => 1000 } });
  const L = PVL.newLayout({ boundary: [[0, 0], [40, 0], [40, 25], [0, 25]], obstacles: [], paths: [] }); PVL.pvlStore().layouts.push(L);
  const izle = () => [doc.items.size, doc.undoStack.length, doc.blocks.size, doc.layers.size, !!L.placed, L.last?.modules ?? null, PVL.pvBoq(doc).rows.length];
  const once = izle(), veto = { before: () => 'veto' };
  registry.txHooks.push(veto);
  try {
    const r = PVL.placeLayout(doc, L, 1); assert.equal(r.ok, false); assert.match(r.errors.join(), /yerleşim çizime işlenmedi/); assert.deepEqual(izle(), once);
  } finally { registry.txHooks.splice(registry.txHooks.indexOf(veto), 1); }
  assert.equal(PVL.placeLayout(doc, L, 1).ok, true); const n = L.last.modules; assert.ok(L.placed && n > 0);
  // ikinci yerleştirme reddedilir: çizimdeki n modül ve özet aynı kalır
  L.prm.pitchMode = 'manual'; L.prm.pitch = 12; const dolu = izle(); registry.txHooks.push(veto);
  try { assert.equal(PVL.placeLayout(doc, L, 1).ok, false); assert.deepEqual(izle(), dolu); assert.equal(L.last.modules, n); } finally { registry.txHooks.splice(registry.txHooks.indexOf(veto), 1); }
});

test('kablo adı: köşeli parantezli ve paralel önekli yazımda yalıtım ve malzeme okunur', async () => {
  const { insulationOf } = await import('../src/ampacity.js'), { materialOf } = await import('../src/cabletext.js'), { insulationOfRow } = await import('../src/losses.js');
  for (const [ad, ins, mat] of [['2x[N2XH 5x120]', 'XLPE', 'Cu'], ['[NAYY 4x150]', 'PVC', 'Al'], ['2x(N2XH 5x120)', 'XLPE', 'Cu'], ['2x(H07RN-F 4x16)', 'R60', 'Cu'], ['3x120 N2XH', 'XLPE', 'Cu']]) {
    assert.equal(insulationOf(ad), ins, ad); assert.equal(insulationOfRow({ cable: ad }), ins, ad); assert.equal(materialOf(ad), mat, ad);
  }
});
