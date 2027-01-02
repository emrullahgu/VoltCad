// rc.9 dış inceleme bulguları: paftada PDF / dış referans birimi, yarım PDF, gizli PDF katmanı, BLOKLASTIR yazıları, günlük temizliği,
// aynı adlı dosyanın sürümü, R12'de güzergâh ve gizli nesne, bara kanalı, TCC grafiği, rapor listesi, tali pano Ik3 üst sınırı, DC örnek değerleri.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { kur, bekle, dugme, El } from './_bosdeger.js';
import { cizim } from './_senaryo.js';
import { makePdf } from './pdf-fixture.js';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { getHost, setHost, registry } from '../src/ext-api.js';
import { importPdf2, applyPdfImport } from '../src/pdfimport2.js';
import { attachPdf, importPreset } from '../src/ext/pdfattach.js';
import { runPdfImport } from '../src/ext/pdfimport2.js';
import * as R from '../src/raster/pdfrender.js';
import { _xrefInternals as X } from '../src/ext/xref.js';
import { planConversion, assignTexts } from '../src/blockify.js';
import { Journal } from '../src/journal.js';
import { memoryStore } from '../src/histstore.js';
import { writeDxf } from '../src/dxfwriter.js';
import { r12Report, lossLines } from '../src/savefmt.js';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { LINYE_LAYER, lineShare, syncPanel, setAttr, ensureAttdefs } from '../src/electrical.js';
import { projectBoq } from '../src/boq.js';
import { computeProject, newPanel, panelStatus } from '../src/panel.js';
import { projectBusways } from '../src/net/busway.js';
import { ik3Offer, icnStatus, icnWhy, ik3UpperText } from '../src/rules/panel-level.js';
import { evaluate, createContext } from '../src/rules.js';
import { exampleStudy } from '../src/tcc/study.js';
import '../src/ext/netmodel.js';
import '../src/ext/placed.js';
import '../src/ext/tccview.js';
import '../src/ext/busbar.js';
import { initPanelUI, panelDialog } from '../src/ui/panel-ui.js';
import { t } from '../src/i18n.js';

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
pdfjs.GlobalWorkerOptions.workerSrc = new URL('../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url).href;
Object.assign(R.env, { lib: async () => pdfjs });
const env = await createEnv();
const P = (x, y, z = 0) => ({ x, y, z });
const line = (o = {}) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(0, 0), endPoint: P(100, 0), ...o });
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const pause = (n = 5) => new Promise((r) => setTimeout(r, n));
/** Metre birimli model + mm pafta, etkin belge pafta */
function sheet() {
  const doc = new CadDocument(); doc.units = 6;
  doc.layouts = [{ name: 'A4', entities: [], viewports: [], min: { x: 0, y: 0 }, max: { x: 420, y: 297 } }];
  const pd = doc.paperDoc(doc.layouts[0]), msgs = [];
  assert.equal(pd.paperUnits, 4);
  const app = { doc: pd, onSelection() {}, message: (m) => msgs.push(m), prompt() {}, onTool() {}, aliases: {}, inLayout: true };
  app.renderer = { canvas: { style: {}, addEventListener() {}, setPointerCapture() {}, focus() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, requestOverlay() {}, request() {} };
  const ed = new Editor(app);
  const H = { app, editor: ed, renderer: app.renderer, doc: pd, modelDoc: doc, h: () => ({ append() {} }), toast() {}, openDlg: async () => ({ type: 'none', pages: '1', N: 1, rotation: 0, mono: false, bg: true, fade: 0 }) };
  setHost(H);
  return { doc, pd, ed, H };
}

test('PDFATTACH paftada kâğıt biriminde yerleşir; vektöre çevirme aynı boyu verir', async () => {
  const { pd, ed } = sheet(), bytes = makePdf({ pages: [{ w: 720, h: 360, content: '0 0 m 720 0 l S' }] });
  await attachPdf({ name: 'p.pdf', path: null, bytes: bytes.slice() });
  for (let i = 0; i < 200 && !ed.tool; i++) await pause();
  ed.tool.onPoint([0, 0]);
  const e = pd.items.get(pd.order[0]).e;
  near(Math.hypot(e.uPixel.x, e.uPixel.y) * e.imageSize.x, 254, 1e-3); near(Math.hypot(e.vPixel.x, e.vPixel.y) * e.imageSize.y, 127, 1e-3);
  const pre = importPreset(e, pd.paperUnits); near(pre.scale, 1, 1e-6);
  const src = fs.readFileSync('src/ext/pdfattach.js', 'utf8') + fs.readFileSync('src/ext/pdfimport2.js', 'utf8');
  assert.match(src, /importPreset\(e, spaceUnits\(h\.editor\.doc\)\)/); assert.match(src, /units: spaceUnits\(target\)/);
});

test('XREF "Yeni ekleme" paftada mm dosyayı 1:1 koyar, modelde metreye çevirir', () => {
  const { doc, pd, ed, H } = sheet();
  doc.blocks.set('M', { name: 'M', basePoint: P(0, 0), entities: [line()], _xref: { path: 'm.dxf', file: 'm.dxf', units: 4, status: 'loaded' } });
  ed.run = () => {};
  X.attachExisting('M'); X.S.pendingAttach.commit([0, 0]);
  assert.equal(pd.items.get(pd.order.at(-1)).e.xScale, 1); assert.equal(X.S.pendingAttach.opts.sx, 1);
  setHost({ ...H, doc, editor: { doc, sel: new Set(), run() {}, newEntityProps: () => ({ layer: '0', colorIndex: 256 }) } });
  X.attachExisting('M'); X.S.pendingAttach.commit([0, 0]);
  near(doc.items.get(doc.order.at(-1)).e.xScale, 0.001, 1e-12);
});

const many = (n) => Array.from({ length: n }, (_, i) => `${i % 500} ${i % 700} m ${(i % 500) + 1} ${i % 700} l S`).join(' ');
test('PDF nesne sınırı: yarım ve hiç okunmayan sayfalar ayrı sayılır', async () => {
  const data = makePdf({ pages: [{ content: '0 0 m 5 5 l S' }, { content: many(12) }, { content: '0 0 m 5 5 l S' }] });
  const r = await importPdf2(data.slice(), { units: 4, pages: '*', join: false, maxEntities: 10 }, pdfjs);
  assert.equal(r.stats.truncated, true); assert.deepEqual(r.stats.partial, [2]); assert.deepEqual(r.stats.missed, [3]);
  const full = await importPdf2(data.slice(), { units: 4, pages: '*', join: false }, pdfjs);
  assert.equal(full.stats.truncated, undefined); assert.equal(full.stats.missed, undefined);
});
test('PDFIMPORT eksik sonucu sormadan çizime eklemez', async () => {
  const data = makePdf({ pages: [{ content: many(300002) }, { content: '0 0 m 5 5 l S' }] }), sor = [];
  const H = kur({ extra: {} }); H.confirm = async (...a) => { sor.push(a.join(' ')); return false; };
  H.openDlg = async () => ({ pages: '*', scale: 1, layers: 'single', join: false, text: false, origin: { x: 0, y: 0 } });
  await runPdfImport('b.pdf', data.slice().buffer, {});
  assert.deepEqual(H.toasts, []); assert.equal(sor.length, 1); assert.match(sor[0], /Yarım alınan sayfa: 1\..*Hiç alınmayan sayfa: 2\./); assert.equal(H.modelDoc.items.size, 0);
});

test('gizli PDF katmanı, aynı adlı katman açıkken de gizli gelir', async () => {
  const d = new CadDocument(), al = async (off) => { const r = await importPdf2(makePdf({ pages: [{ content: '/OC /oc1 BDC 0 0 m 50 0 l S EMC' }], ocgs: [{ name: 'Power', off }] }), { units: 4, layers: 'ocg' }, pdfjs); applyPdfImport(d, r); return d.addEntities('p', r.entities).map((id) => d.items.get(id)); };
  const [a] = await al(false); assert.equal(a.e.layer, 'PDF_Power'); assert.equal(d.isVisible(a), true);
  const [b] = await al(true); assert.equal(d.isVisible(b), false, b.e.layer); assert.equal(d.isVisible(a), true);
  const [c] = await al(true); assert.equal(c.e.layer, b.e.layer, 'ikinci gizli dosya aynı kapalı katmana gider');
});

test('BLOKLASTIR: seçim dışındaki yazı ve devre etiketi bloğa alınmaz; kot korunur', () => {
  const d = new CadDocument(), T = (o) => ({ type: 'TEXT', layer: '0', text: 'x', textHeight: 2, startPoint: P(5, 5, 3), endPoint: P(5, 5, 3), ...o });
  const [g, a, b, c] = d.addEntities('x', [line(), T({ text: 'seçili' }), T({ text: 'seçim dışı' }), T({ text: 'AP/1', _circuitLabel: 'AP/1' })]);
  const m = { key: 'k', ids: [g], name: 'B', H: [1, 0, 0, 1, 0, 0], pt: [0, 0], center: [5, 5], radius: 50, T: { attrs: [] } };
  const p = planConversion(d, [m], { attrs: true, newId: () => 999, textIds: [g, a, c] });
  const ins = p.changes.find((x) => x.id === 999).after;
  assert.deepEqual(ins.attribs.map((x) => x.text), ['seçili']); assert.equal(ins.attribs[0].startPoint.z, 3);
  assert.ok(!p.changes.some((x) => x.id === b || x.id === c));
  assert.ok(!assignTexts(d, [m], { attrs: true }).get('k').some((x) => x.id === c), 'bütün çizim aranırken de');
  const src = fs.readFileSync('src/ext/blockify.js', 'utf8'); assert.equal(src.match(/textIds: S\.scopeIds \|\| undefined/g)?.length, 2, 'önizleme ve uygulama');
});

test('günlük temizliği süren yazmayı bekler; sonradan eklenen girdi kalır', async () => {
  const store = memoryStore(), put = store.put.bind(store); store.put = async (...a) => { await pause(10); return put(...a); };
  const j = new Journal({ store, flushCount: 50 });
  for (let i = 0; i < 50; i++) j.add({ docKey: 'D', label: `e${i}` });
  await pause(3); // parça yazılıyor
  const n = j.clearPersisted('D'); j.add({ docKey: 'D', label: 'sonra' });
  assert.equal(await n, 1); assert.deepEqual((await j.history('D')).map((e) => e.label), ['sonra']);
  // yazma hatası: temizlenen girdi yeniden denenmez
  const k = new Journal({ store: { ...memoryStore(), put: async () => { await pause(5); throw new Error('dolu'); } }, flushCount: 1 });
  k.add({ docKey: 'D', label: 'x' }); await k.clearPersisted('D'); await k.writing; assert.deepEqual(k.pending, []);
});

test('-SURUM: aynı adlı başka dosyanın sürümü sorulmadan uygulanmaz ve silinmez; kendi sürümü önce gelir', async () => {
  const { journal } = await import('../src/ext/journal.js'), { saveVersion, listVersions } = await import('../src/versions.js');
  const S = cizim(), { doc } = S, sor = [], H = getHost(); journal.enabled = false;
  setHost({ ...H, confirm: async (...a) => { sor.push(a.join(' ')); return false; } }); getHost().app.fileName = 'Plan.dxf'; getHost().app.filePath = 'C:\\B\\Plan.dxf';
  const A = new CadDocument(); A.addEntities('a', [line({ endPoint: P(7, 0) })]); doc.addEntities('b', [line()]);
  await saveVersion(journal.store, A.toNative(), { name: 'Issued', fileName: 'Plan.dxf', filePath: 'C:\\A\\Plan.dxf' });
  S.go('-SURUM', 'R', 'Issued'); for (let i = 0; i < 100 && !sor.length; i++) await pause();
  assert.match(sor[0], /C:\\A\\Plan\.dxf/); await pause(20); assert.equal(doc.items.get(doc.order[0]).e.endPoint.x, 100);
  S.go('-SURUM', 'D', 'Issued'); for (let i = 0; i < 100 && sor.length < 2; i++) await pause();
  assert.equal(sor.length, 2); assert.equal((await listVersions(journal.store, null)).length, 1);
});

test('PROJEPAKET: yalnız paftası çizili dosyanın DXF seçeneği açıktır; boş çizimde kapalı', async () => {
  const { packParts, packContext } = await import('../src/ext/projpack.js'), { doc, pd, H } = sheet(); setHost({ ...H, project: () => ({ list: [] }) });
  const dxf = () => packParts(packContext()).find((x) => x.part.key === 'dxf').ok;
  assert.notEqual(dxf(), true); pd.addEntities('p', [line()]); assert.equal(dxf(), true); assert.equal(doc.items.size, 0);
});

const lost = (d) => lossLines(r12Report(d)).lost.join('\n');
test('R12: etiketsiz güzergâhın devresi ve gizli nesneler kaydetmeden önce söylenir; gizli nesne gizli kalır', () => {
  const d = new CadDocument(), rota = (k, y) => ({ type: 'LWPOLYLINE', layer: LINYE_LAYER, _circuit: k, flag: 0, vertices: [{ x: 0, y }, { x: 1000, y }] });
  d.addEntities('r', [rota('AP/1', 0), rota('AP/2', 500), { type: 'TEXT', layer: LINYE_LAYER, _circuitLabel: 'AP/2', text: 'AP/2  NYM 3x1,5', textHeight: 50, startPoint: P(300, 510), endPoint: P(300, 510) }]);
  assert.match(lost(d), /etiketi olmayan şu devrelerin boyu sayılmaz: AP\/1\./);
  const de = () => lossLines(r12Report(d)).changed.join('\n'); assert.ok(!/gizli/i.test(lost(d) + de())); assert.ok(!/GIZLI-NESNELER/.test(writeDxf(d)));
  d.blocks.set('U', { name: 'U', basePoint: P(0, 0), entities: [line(), line({ isVisible: false, endPoint: P(77, 0) })] });
  d.addEntities('g', [line({ isVisible: false }), { type: 'INSERT', layer: '0', colorIndex: 256, name: 'U', insertionPoint: P(0, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  assert.match(de(), /gizli nesneler dondurulmuş "GIZLI-NESNELER" katmanına yazılır: 2$/m);
  const n = openDocument(env, 'k.dxf', new TextEncoder().encode(writeDxf(d))).doc, L = n.layers.get('GIZLI-NESNELER'); assert.equal(L.frozen, true);
  const g = [...n.items.values()].filter((it) => it.e.type === 'LINE'); assert.equal(g.length, 1); assert.equal(n.isVisible(g[0]), false);
  assert.deepEqual(n.blocks.get('U').entities.map((e) => e.layer), ['0', 'GIZLI-NESNELER']); // geometri kaybolmaz
});

test('güzergâh seçerek alınan boy "Çizimden güncelle" ile aynıdır (pay + düşey)', () => {
  const pn = { ...newPanel(), name: 'AP', circuits: [{ no: '1', kind: 'priz', phase: 'L1', P: 1, L: 0 }] }, d = new CadDocument(); d.units = 4;
  d.addEntities('r', [{ type: 'LWPOLYLINE', layer: LINYE_LAYER, _circuit: 'AP/1', flag: 0, vertices: [{ x: 0, y: 0 }, { x: 10000, y: 0 }] }]);
  ensureSymbolBlock(d, 'VC_PRIZ_CIFT'); ensureAttdefs(d, 'VC_PRIZ_CIFT'); const s = { type: 'INSERT', layer: 'E-PRIZ', name: 'VC_PRIZ_CIFT', insertionPoint: P(10000, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0 };
  for (const [k, v] of [['PANO', 'AP'], ['DEVRE', '1'], ['GUC', '1000 W']]) setAttr(d, s, k, v); d.addEntities('s', [s]);
  syncPanel(pn, d, 0.001, { extraPct: 10, vertical: 2.5 });
  assert.equal(pn.circuits[0].L, 13.5); assert.equal(lineShare(10, '10', '2.5'), 13.5); assert.equal(lineShare(10, '', undefined), 10);
  assert.match(fs.readFileSync('src/main.js', 'utf8'), /c\.L = lineShare\(r\.m, extra, vert\)/);
});

test('METRAJ: boyu girilmemiş hat 0 m satırı olmaz, notta adıyla durur', () => {
  const c = (no, L, cable) => ({ no, kind: 'priz', phase: 'L1', P: 1, cos: 1, L, S: 2.5, cable, curve: 'B', In: 16 });
  const b = projectBoq([{ ...newPanel(), name: 'AP', circuits: [c('1', 20, 'NYM 3x2,5'), c('2', '', 'NYM 3x4')] }]);
  assert.deepEqual(b.rows.filter((r) => r.unit === 'm').map((r) => r.qty), [20]); assert.match(b.notes.join('\n'), /metraja girmedi: .*AP\/2/);
});

const BW = { id: 'x', name: 'K', In: 1000, R20: 0.05, X20: 0.02, X: 0.02, Icw: 30, tcw: 1, Ipk: 63, L: 5 };
test('kök panonun bara kanalı: barada hesaplanan ağ akımı büyükse o aranır, kaynağı eksik ağda "uygun" verilmez', () => {
  const Q = { ext: {}, source: { Sr: 630, uk: 4, SkQ: 250, Ur: 400, c: 1.1 }, list: [{ ...newPanel(), name: 'ADP', feeder: { busway: BW, L: 5 }, circuits: [] }] };
  const m = computeProject(Q.list, Q.source), r = m.get('ADP'), ck = () => projectBusways(Q, m)[0].check;
  const a = ck(); assert.equal(a.checks.icw, true); 
  r.IkNet = 41; r.ipNet = 90; const b = ck(); near(b.sc.IkStart, 41); near(b.sc.ipStart, 90); assert.equal(b.checks.icw, false); assert.equal(b.checks.ipk, false);
  delete r.IkNet; delete r.ipNet; r.srcMiss = [{ name: 'JEN', why: null }]; r.IkMin = 20000; assert.equal(ck().checks.icw, null);
});

test('TCC grafiği: ayar değişince bildirilir, SEMAGUNCELLE yerinde yeniler; işaretsiz grafik "kontrol edilemedi"', () => {
  const S = cizim(), { doc } = S, project = { cur: 0, list: [], source: null, ext: { tcc: exampleStudy() } };
  setHost({ ...getHost(), project: () => project, saveProject() {} });
  const bul = () => evaluate(createContext({ doc, project }), {}).findings.filter((f) => f.code === 'TCC.CIZIMESKI');
  S.go('tccplace', '300', [500, 500]);
  const g = () => S.all().filter((e) => e.layer === 'E-TCC'), n = g().length; assert.ok(n > 20); assert.deepEqual(bul(), []);
  project.ext.tcc.devices[3].device.In = 63; assert.deepEqual(bul().map((x) => x.severity), ['warning']); assert.match(registry.staleDrawing(), /TCC grafiği eski/);
  const once = g().length; S.go('SEMAGUNCELLE'); assert.deepEqual(bul(), []); assert.ok(g().length > 20);
  doc.undo(); assert.equal(g().length, once); assert.equal(bul().length, 1, 'tek geri alma'); doc.redo(); assert.deepEqual(bul(), []);
  doc.modifyIds('x', doc.order, (e) => { delete e._panoCiz; }); assert.deepEqual(bul().map((x) => x.severity), ['unchecked']);
});

test('KISADEVRE rapor bölümü raporun kendi pano listesiyle hesaplar', async () => {
  const { computeSc } = await import('../src/ext/sc2.js');
  const S = cizim(), L = (name) => ({ cur: 0, ext: {}, source: { Sr: 400, uk: 4, SkQ: 250, Ur: 400, c: 1.1 }, list: [{ ...newPanel(), name, feeder: { cable: 'NYY 4x95', S: 95, L: 10, mat: 'Cu' }, circuits: [] }] }), A = L('A'), B = L('B');
  setHost({ ...getHost(), project: () => A, modelDoc: S.doc, doc: S.doc }); S.doc.sc2 = { report: true };
  assert.ok(computeSc(null, B).R.buses.some((b) => b.name === 'B')); assert.ok(computeSc().R.buses.some((b) => b.name === 'A'));
  const yazi = []; const D = { heading() {}, kv() {}, para() {}, table: (c, rows) => yazi.push(...rows.map((r) => r[0])) };
  for (const fn of registry.reportSections) { try { fn(D, { list: B.list, src: B.source, res: new Map() }); } catch { /* başka bölüm */ } }
  assert.ok(yazi.includes('B'), yazi.join()); 
});

test('GESVERIM: dosya aynı sekmede yeniden açılınca oturumun sonucu bırakılır, sekme geçişinde kalır', async () => {
  let fn = []; const H = kur({ extra: { onActiveDoc: (f) => fn.push(f) } }); void H;
  await import('../src/ext/pvyield.js'); const s = registry.docStates.find((x) => x.key === 'pvyield'), v = { res: 1 };
  for (const f of registry.inits) { try { f(getHost()); } catch { /* başka eklenti */ } }
  s.restore(null, v); for (const f of fn) { try { f('load', { switch: true }); } catch { /* */ } } assert.equal(s.save(), v);
  for (const f of fn) { try { f('load'); } catch { /* */ } } assert.equal(s.save(), null);
});

// ---------------------------------------------------------------- tali pano Ik3
const iki = () => [{ ...newPanel(), name: 'ADP', Ik3: 4, Ze: 0.35, Icn: 6, circuits: [] }, { ...newPanel(), name: 'TP', parent: 'ADP', Icn: 6, feeder: { cable: 'NYY 5x16', S: 16, L: 15, mat: 'Cu' }, circuits: [{ no: '1', kind: 'priz', phase: 'L1', P: 2, cos: 1, L: 10, S: 2.5, cable: 'NYM 3x2,5', curve: 'B', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A' }] }];
test('tali pano Ik3: üst panonun elle girilen değeri önerilir, üst sınır olarak işaretlidir', () => {
  const L = iki(), hes = () => computeProject(L, null), [a, b] = L;
  assert.equal(hes().get('TP').Ik3, null, 'kendiliğinden yazılmaz'); assert.equal(ik3Offer(b, L, hes()), 4); assert.equal(ik3Offer(a, L, hes()), null);
  assert.equal(ik3Offer(b, L, hes(), { sources: [{}] }), null, 'ağda başka kaynak: üst pano sınır değildir'); b.U = 690; assert.equal(ik3Offer(b, L, hes()), null); b.U = a.U;
  b.Ik3 = b.Ik3Up = 4; let r = hes().get('TP'); assert.equal(icnStatus(b, r).ok, true); assert.match(ik3UpperText(r, t), /üst sınır: ADP/); assert.equal(ik3Offer(b, L, hes()), null);
  b.Icn = 3; r = hes().get('TP'); assert.equal(icnStatus(b, r).ok, null, 'üst sınırın aşması kanıt değildir'); assert.match(icnWhy(icnStatus(b, r).why, t, r), /en çok 4/); b.Icn = 6;
  a.Ik3 = 5; r = hes().get('TP'); assert.equal(r.Ik3, null); assert.equal(icnStatus(b, r).ok, null); assert.match(icnWhy('Ik3', t, r), /artık geçerli değil/); assert.equal(ik3Offer(b, L, hes()), 5); assert.notEqual(panelStatus(b, r).status, 'ok');
  a.Ik3 = 3; assert.equal(hes().get('TP').Ik3, 4, 'üst değer küçüldü: sınır geçerli kalır');
  b.Ik3 = 2; r = hes().get('TP'); assert.equal(r.ik3Upper, undefined, 'elle değiştirilince işaret kalkar'); assert.equal(r.Ik3, 2);
});
test('PANO penceresi: "Üst sınır olarak al" tek tıkla yazar', async () => {
  const L = iki(), Q = { cur: 1, source: null, ext: {}, list: L }; let cur = L[1];
  const H = kur({ project: Q }); for (const m of ['showModal', 'close']) El.prototype[m] ||= () => {};
  initPanelUI({ get project() { return Q; }, get current() { return cur; }, set current(p) { cur = p; }, save() {}, setProject() {}, projectResult: (p) => computeProject(L, null).get(p.name), descendants: (n) => new Set([n]), confirm: H.confirm });
  panelDialog(); await bekle(); assert.ok(!(+L[1].Ik3 > 0));
  assert.match(H.form.textContent, /ADP panosunun Ik3 değeri 4 kA/); dugme(H.form, /^Üst sınır olarak al/).click();
  assert.equal(L[1].Ik3, 4); assert.equal(L[1].Ik3Up, 4); assert.match(H.form.textContent, /üst sınır: ADP panosunun değeri/); assert.ok(!/Üst sınır olarak al/.test(H.form.textContent));
});

test('YANGINKURAL: iki kategorili devrenin kategorileri listenin altında tam yazılır', async () => {
  const c = (desc, no) => ({ no, desc, kind: 'diger', phase: '3F', P: 5, cos: 0.9, L: 10, S: 10, cable: 'NYY 5x10' });
  const H = kur({ project: { ext: {}, source: null, cur: 0, list: [{ ...newPanel(), name: 'ADP', circuits: [] }, { ...newPanel(), name: 'YP', parent: 'ADP', feeder: { cable: 'NYY 5x16', S: 16, L: 5 }, circuits: [c('Yangın pompası', '1'), c('Acil aydınlatma', '2')] }] } });
  H.editor.run = (a) => registry.actions[registry.commands[a] || a]?.(H.editor, {}); H.editor.run('YANGINKURAL'); await bekle();
  const k = H.form.querySelectorAll('div').filter((x) => x.attrs?.['data-fr'] === 'kategoriler' || x.getAttribute?.('data-fr') === 'kategoriler');
  assert.equal(k.length, 1); assert.match(k[0].textContent, / \+ /); assert.match(H.form.textContent, /\(otomatik: birden çok kategori\)/);
});

test('DINAMIKKALKIS: ağ eşiği kutusu 0,005 değerini gösterecek genişlikte', () => {
  assert.match(fs.readFileSync('src/ext/motordyn.js', 'utf8'), /'netTol', \{ step: '0\.001', style: 'width:84px' \}/);
});

test('DC verisi girilmemiş projede eğri CSV ve LISP örnek değerlerin sonucunu vermez', async () => {
  const D = await import('../src/ext/dcsys.js'), H = kur({ project: { list: [], ext: {} } }), defs = {};
  for (const inst of registry.lispInstallers) { try { inst({ def: (n, f) => { defs[n] = f; } }); } catch { /* başka eklenti */ } }
  const ad = ['VC:DCSC-IP', 'VC:DCSC-IK', 'VC:DCARK-E', 'VC:AKU-AH', 'VC:AKU-HAVA'];
  assert.deepEqual(ad.map((n) => defs[n]()), [null, null, null, null, null]);
  assert.equal(await D.exportScCsv(), null); assert.equal(H.files.length, 0); assert.match(H.toasts.at(-1)[0], /DC verisi girilmedi/);
  const st = D.dcState(); st.sc.UnDC_V = 110; assert.ok(defs['VC:DCSC-IP']() > 0); assert.equal(defs['VC:AKU-AH'](), null); assert.match(await D.exportScCsv(), /^t_ms/);
});
