// PANO penceresi, nesne dışı durumun geri alınmasıyla (src/sidestate.js) birlikte: her kullanıcı işi tam bir geri alma adımıdır.
// Pencerenin kendi adımı olmayan düğmeler ("+ Devre", "Fazları dengele"…) de geri alınır; yazarken tuş başına adım açılmaz; başlangıç ekranı boş kalır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, yaz, dugme, bekle, El } from './_bosdeger.js';
import { CadDocument } from '../src/document.js';
import { registry, extData } from '../src/ext-api.js';
import '../src/ext/netmodel.js';
import '../src/ext/sweeptray.js';
import '../src/ext/undo.js';
import { newPanel, computeProject } from '../src/panel.js';
import { normalizeNet } from '../src/net/model.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { setAttr, ensureAttdefs, LINYE_LAYER } from '../src/electrical.js';
import { initPanelUI, panelDialog } from '../src/ui/panel-ui.js';
import { settleSide } from '../src/sidestate.js';
import { projectSig, projectKeys, storeProject } from '../src/tabs/projects.js';
import { world, sleep, memStore } from './_sekme-world.js';

const row = (no, o = {}) => ({ no, desc: `Priz ${no}`, kind: 'priz', phase: 'L1', P: 2, cos: 0.9, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A', ...o });
const proje = () => ({ cur: 0, source: { Sr: 400, uk: 4, SkQ: 250, Ur: 400, c: 1.1 }, ext: { faultsim: { open: { 'B:AP/1': true } } }, list: [{ ...newPanel(), name: 'AP', circuits: [row('1'), row('2'), row('3')] }, { ...newPanel(), name: 'TP', parent: 'AP', circuits: [row('1')] }] });
const dur = () => new Promise((r) => setTimeout(r, 3));

/** main.js bağlamının karşılığı: her kayıt sideState'e bildirilir */
async function pencere(P = proje(), doc = new CadDocument(), extra = {}) {
  doc.net = extra.net === null ? null : normalizeNet({ switches: { 'B:AP/1': { poles: 4 } } });
  let cur = P.list[0]; const save = () => { P.cur = Math.max(0, P.list.indexOf(cur)); registry.sideState.project(() => doc); };
  const H = kur({ project: P, doc, extra: { project: () => P, setProject: (p) => { P = p; cur = p.list[p.cur || 0]; save(); }, saveProject: save } });
  for (const m of ['showModal', 'close']) El.prototype[m] ||= () => {};
  initPanelUI({ get project() { return P; }, get current() { return cur; }, set current(p) { cur = p; }, save, setProject: H.setProject, projectResult: (p) => computeProject(P.list, P.source).get(p.name), descendants: (n) => new Set([n]), confirm: H.confirm });
  settleSide(doc); panelDialog(); await bekle(); await dur();
  const hal = () => JSON.parse(JSON.stringify([projectSig(P), doc.net]));
  return { H, doc, hal, get P() { return P; }, get cur() { return cur; }, td: (i, k) => H.form.querySelector('tbody').querySelectorAll('tr')[i].querySelectorAll('td')[k].querySelector('input') };
}
/** İş tam bir adımdır; geri al ve yinele durumu aynen getirir */
async function tek(W, ad, is) {
  const n = W.doc.undoStack.length, once = W.hal(); await is(W); await bekle(); await dur();
  assert.equal(W.doc.undoStack.length, n + 1, `${ad}: ${W.doc.undoStack.slice(n).map((o) => o.label).join(' | ')}`);
  const sonra = W.hal(); assert.notDeepEqual(sonra, once, ad);
  W.doc.undo(); await dur(); assert.deepEqual(W.hal(), once, `${ad}: geri al`); assert.equal(W.doc.undoStack.length, n, ad);
  W.doc.redo(); await dur(); assert.deepEqual(W.hal(), sonra, `${ad}: yinele`); assert.equal(W.doc.undoStack.length, n + 1, ad);
}
/** Tarayıcıdaki gibi: her tuşta input ve arada olay döngüsü, sonda change */
const tusla = async (el, ...v) => { for (const x of v) { el.value = x; olay(el, 'input'); await dur(); } olay(el, 'change'); await dur(); };
/** Sahte DOM'da yakalama aşaması yok: sidestate.js dinleyicileri belgeye bağlıdır, olay önce oraya gider */
const olay = (el, type) => { for (const f of YAZIM[type] || []) f({ type, target: el }); el.fire(type); };
const YAZIM = {};
const { watchTyping } = await import('../src/sidestate.js');
watchTyping({ addEventListener: (k, f) => { (YAZIM[k] ||= []).push(f); } });

test('PANO penceresinde her iş tek adım: alan (tuş tuş), liste, numara, ad, silme, ekleme, faz dengeleme', async () => {
  const W = await pencere();
  await tek(W, 'güç tuş tuş', () => tusla(W.td(0, 4), '1', '12', '12.5'));
  assert.equal(W.P.list[0].circuits[0].P, 12.5);
  await tek(W, 'numara', () => tusla(W.td(0, 0), '1', '15')); assert.ok(W.P.ext.faultsim.open['B:AP/15'] && W.doc.net.switches['B:AP/15']);
  await tek(W, 'açıklama', () => tusla(W.td(1, 1), 'M', 'Mu', 'Mutfak'));
  await tek(W, '+ Devre', () => dugme(W.H.form, /^\+ Devre$/).click());
  await tek(W, 'örnek devreler', () => dugme(W.H.form, /^Örnek devreler$/).click());
  await tek(W, 'fazları dengele', () => dugme(W.H.form, /^Fazları dengele$/).click());
  await tek(W, 'devre silme', () => W.H.form.querySelectorAll('button').filter((b) => b.textContent === '×')[0].click());
  await tek(W, 'pano adı', () => { const el = W.H.form.querySelectorAll('input').find((x) => x.value === 'AP'); return tusla(el, 'ANA'); });
  assert.equal(W.P.list[1].parent, 'ANA');
  const son = W.hal(), k = W.doc.undoStack.length;
  assert.equal(k, 8); while (W.doc.undoStack.length) W.doc.undo();
  assert.deepEqual(W.hal()[0], projectSig(proje())); for (let i = 0; i < k; i++) W.doc.redo(); assert.deepEqual(W.hal(), son);
});

test('Sıfırla ve pano silme de birer adımdır; yalnız bakılan pencere adım açmaz', async () => {
  let W = await pencere(); assert.equal(W.doc.undoStack.length, 0); W.H.form.fire('change'); await dur(); assert.equal(W.doc.undoStack.length, 0);
  await tek(W, 'pano sil', () => dugme(W.H.form, /^Panoyu sil$/).click());
  W = await pencere(); await tek(W, 'sıfırla', () => dugme(W.H.form, /^Sıfırla$/).click()); assert.equal(W.P.list.length, 1);
});

test('başlangıç ekranı: kendi adımı olmayan pano değişikliği de geri alınır, belge boş kalır', async () => {
  const P = { list: [{ ...newPanel(), name: 'DP-7', circuits: [row('1'), row('2')] }], cur: 0 }, s = memStore(); storeProject(s, projectKeys({ filePath: 'C:/villa.dxf' }), P);
  const w = world({ over: { store: s } }); w.setProject(P); await sleep(2);
  const H = kur({ project: P, doc: w.doc }); H.project = () => w.project; H.setProject = (p) => w.setProject(p);
  settleSide(w.doc); assert.equal(w.tabs.isBlank(), true);
  w.project.list[0].circuits.push(row('3')); settleSide(w.doc);
  assert.equal(w.doc.undoStack.length, 1); assert.equal(w.doc.dirty, false); assert.equal(w.tabs.isBlank(), true);
  w.doc.undo(); assert.equal(w.project.list[0].circuits.length, 2); assert.equal(w.tabs.isBlank(), true); assert.equal(w.doc.dirty, false);
  w.doc.redo(); assert.equal(w.project.list[0].circuits.length, 3); assert.equal(w.tabs.isBlank(), true);
});

test('hesabın kendiliğinden oluşturduğu ayar geri almayı oyalamaz: tek Ctrl+Z ile gerçek iş de geri alınır; kullanıcının değeri yine ayrı adımdır', async () => {
  const W = await pencere(); await tek(W, 'güç', () => tusla(W.td(0, 4), '5'));
  extData('deneme', { mod: 'k' }).saat = 8760; // rapor / hesap: varsayılanlar aynı işte doldurulur
  const geri = () => { W.doc.undo(); assert.equal(W.P.list[0].circuits[0].P, 2); assert.equal(W.doc.undoStack.length, 0); W.doc.redo(); assert.equal(W.P.list[0].circuits[0].P, 5); };
  geri(); W.P.ext.deneme ||= extData('deneme', { mod: 'k' }); await bekle(); geri();
  extData('deneme2', { mod: 'k' }).saat = 8760; await new Promise((r) => setTimeout(r, 1100)); // kayıt gelmedi: içerik başlangıç sayılır (src/ext-api.js)
  await tek(W, 'kullanıcı değeri', () => { W.P.ext.deneme2.saat = 4000; registry.sideState.project(() => W.doc); });
});

test('kaynak / trafo penceresi: her alan bir adımdır; boş kaynak nesnesinin açılışta oluşması adım açmaz', async () => {
  const P = proje(); delete P.source; const W = await pencere(P);
  const ac = async () => { panelDialog(); await bekle(); dugme(W.H.form, /^Kaynak \/ trafo/).click(); await bekle(); await dur(); await bekle(); }; // pencere kapalıyken geri alınır
  await ac();
  const alan = (re) => { const L = W.H.form.querySelectorAll('label'), i = L.findIndex((l) => re.test(l.textContent)); return W.H.form.querySelectorAll('input,select')[i]; };
  assert.match(W.H.form.textContent, /IEC 60909 kısa devre zinciri/); assert.equal(W.doc.undoStack.length, 0);
  await tek(W, 'trafo gücü', () => tusla(alan(/SrT/), '6', '63', '630')); assert.equal(W.P.source.Sr, 630); await ac();
  await tek(W, 'uk', () => tusla(alan(/ukr/), '4')); await ac();
  await tek(W, 'cmax', () => { const s = W.H.form.querySelector('select'); s.value = '1.05'; olay(s, 'input'); olay(s, 'change'); }); assert.equal(W.P.source.c, 1.05);
  W.doc.undo(); W.doc.undo(); W.doc.undo(); assert.equal(W.P.source?.Sr || '', '');
});

test('"Çizimden güncelle": cetvel ve linye etiketi tek adımda döner', async () => {
  const doc = new CadDocument(); ensureSymbolBlock(doc, 'VC_PRIZ_CIFT');
  const ins = (no, x) => { const e = { type: 'INSERT', layer: 'E-PRIZ', name: 'VC_PRIZ_CIFT', insertionPoint: { x, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }; ensureAttdefs(doc, e.name); for (const [k, v] of [['PANO', 'AP'], ['DEVRE', no], ['GUC', '3500 W']]) setAttr(doc, e, k, v); return e; };
  doc.addEntities('semboller', [ins('1', 0), ins('9', 5000), ...['1', '9'].map((no) => ({ type: 'LWPOLYLINE', layer: LINYE_LAYER, _circuit: `AP/${no}`, flag: 0, vertices: [{ x: 0, y: 0 }, { x: 9000, y: 0 }] })),
    { type: 'TEXT', layer: LINYE_LAYER, _circuitLabel: 'AP/1', _autoCable: 'NYM 3x1,5', text: 'AP/1  NYM 3x1,5', startPoint: { x: 0, y: 0 }, endPoint: { x: 0, y: 0 }, textHeight: 100, rotation: 0 }]);
  const W = await pencere(proje(), doc), etiket = () => [...doc.items.values()].find(({ e }) => e._circuitLabel)?.e.text, once = etiket();
  const n = doc.undoStack.length;
  await tek(W, 'çizimden güncelle', () => dugme(W.H.form, /^Çizimden güncelle$/).click());
  assert.ok(W.P.list[0].circuits.some((c) => String(c.no) === '9')); assert.notEqual(etiket(), once, 'etiket de güncellendi');
  W.doc.undo(); assert.equal(etiket(), once); assert.equal(doc.undoStack.length, n);
});

test('"Çizimden güncelle" elle yazılanı sorduğunda da tek adımdır: sonraki alan düzenlemesi aynı değişikliği ikinci kez yazmaz', async () => {
  const doc = new CadDocument(); ensureSymbolBlock(doc, 'VC_PRIZ_CIFT'); ensureAttdefs(doc, 'VC_PRIZ_CIFT');
  const e = { type: 'INSERT', layer: 'E-PRIZ', name: 'VC_PRIZ_CIFT', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 };
  for (const [k, v] of [['PANO', 'AP'], ['DEVRE', '1'], ['GUC', '3500 W']]) setAttr(doc, e, k, v);
  doc.addEntities('sembol', [e]);
  const W = await pencere(proje(), doc), P = () => W.P.list[0].circuits[0].P; await tusla(W.td(0, 4), '3'); assert.equal(P(), 3);
  const n = doc.undoStack.length; W.H.onay = 'alt'; // Çizimdekini al
  dugme(W.H.form, /^Çizimden güncelle$/).click(); await bekle(); await dur(); assert.equal(W.H.sorular.length, 1); assert.equal(P(), 3.5); assert.equal(doc.undoStack.length, n + 1);
  const L = () => W.P.list[0].circuits[1].L, eski = L(); await tusla(W.td(1, 7), '33'); assert.equal(L(), 33); assert.equal(doc.undoStack.length, n + 2);
  doc.undo(); await dur(); assert.equal(L(), eski); assert.equal(P(), 3.5, 'yalnız son alan döner'); doc.undo(); await dur(); assert.equal(P(), 3); doc.undo(); await dur(); assert.equal(P(), 2);
});

test('"+ Tali pano" sonra pano yerleşimi açılsa ya da başka panoya bakılsa da tek Ctrl+Z ile gider', async () => {
  const { cabinetOf } = await import('../src/ext/cabinet.js');
  const P = proje(); for (const k of ['limitLight', 'limitSocket', 'limitMotor', 'limit', 'mainRcdType']) delete P.list[1][k];
  const W = await pencere(P), ap = W.P.list[0]; W.H.toasts.length = 0;
  dugme(W.H.form, /^\+ Tali pano$/).click(); await bekle(); await dur();
  assert.equal(W.P.list.length, 3); assert.equal(W.doc.undoStack.length, 1);
  for (const p of W.P.list) cabinetOf(p);
  assert.ok(W.P.list[0].uid);
  W.doc.undo(); await dur(); assert.deepEqual(W.P.list.map((p) => p.name), ['AP', 'TP']); assert.equal(W.P.list[0], ap); assert.deepEqual(W.H.toasts, []);
  W.doc.redo(); await dur(); assert.equal(W.P.list.length, 3);
});
