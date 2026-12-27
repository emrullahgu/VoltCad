// Uçtan uca kumanda panosu: yıldız / üçgen yol vericili iki pompa, dönüşümlü çalışma rölesi, 32 DI + 16 DO PLC, 24 V DC, klemens,
// kablo, tel numarası, pano yerleşimi ve ısıl hesap; sonra gerçek projelerdeki değişiklikler (araya pafta, röle değişimi, kopyalanan
// pompa devresi, yeniden numaralama, klemens dizisi bölme, pafta silme, DXF / PDF). Beklenen sayılar elle sayılmıştır.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cizim } from './_senaryo.js';
import { INS, LN, POTDEF } from './schemnet-fixture.js';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { setHost, getHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { copyLayout } from '../src/content.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { SCHEM_SYMBOLS, ensureSymbolBlock } from '../src/symbols.js';
import { newPanel, computeProject } from '../src/panel.js';
import { ensurePotBlock } from '../src/schemnet.js';
import { listPages, pageConflicts, ensureData, setSheet } from '../src/projstruct.js';
import { projectModel, setAttr, pinChanges } from '../src/devices.js';
import { collectDevices, checkDevices, planNumbering, assignmentChanges, getTag } from '../src/devtag.js';
import { planCrossref, crossrefFindings } from '../src/crossref.js';
import { schemModel, schemRows, schemFindings } from '../src/schemrules.js';
import { terminalAttrChanges, planTerminalNumbers } from '../src/terminals.js';
import { scanGenerated } from '../src/schemgen.js';
import { buildReport, normalizeForm } from '../src/reports.js';
import { schemForPanel, schemConsistency } from '../src/cabinet/schemdev.js';
import { bomRows as cabBom, summaryLines } from '../src/cabinet.js';
import { thermalAnalysis } from '../src/thermal.js';
import { readWorkbook } from '../src/xlsx.js';
import * as PLC from '../src/plc.js';
import { pageTextOps } from '../src/plc/reconcile.js';
import { findingsFor as plcRules } from '../src/rules/plc.js';
import { runGenerate } from '../src/ext/schemgen.js';
import { runPages, previewReconcile, applyReconcile } from '../src/ext/plcpages.js';
import { listXlsx } from '../src/ext/plc.js';
import { assignCable, runWireNumbering } from '../src/ext/schemnet.js';
import { S as CREF, autoRefresh } from '../src/ext/devices.js';
import { analyzeFor, cabinetOf } from '../src/ext/cabinet.js';
import { reportContext, setBuiltinForms, allForms, makeBook, makeXlsx } from '../src/ext/reports.js';
import { ops } from '../src/ext/layouts.js';

let W, doc, P, sonHost, uyar;
before(() => { try { sonHost = getHost(); } catch { sonHost = null; } uyar = console.warn; console.warn = () => {}; });
after(() => { console.warn = uyar; clearTimeout(CREF.timer); if (sonHost) setHost(sonHost); });

const pompa = (no, desc) => ({ no, desc, kind: 'motor', phase: '3F', P: 7.5, cos: 0.85, eta: 0.88, kst: 6, L: 25, cable: 'NYY-J 4x4', S: 4, curve: 'D', In: 0 });
const proje = () => ({ cur: 0, source: null, ext: {}, list: [{ ...newPanel(), name: 'MCC', parent: '', ks: 1, Ik3: 6, feeder: { cable: 'NYY 5x16', S: 16, L: 20, mat: 'Cu' },
  circuits: [pompa('1', 'Pompa 1'), pompa('2', 'Pompa 2'), { no: '3', desc: '24 V DC besleme', kind: 'diger', phase: 'L1', P: 0.3, cos: 0.95, L: 2, cable: 'NYM 3x1,5', S: 1.5, curve: 'C', In: 0 }] }] });
const pafta = (n) => doc.layouts.find((L) => L.name === n), pd = (n) => doc.paperDoc(pafta(n));
const ents = (d) => d.order.map((id) => ({ id, e: d.items.get(id).e }));
const git = (n) => W.app.setLayout(n ? doc.layouts.indexOf(pafta(n)) : -1);
const sec = (list) => { W.ed.sel.clear(); for (const x of list) W.ed.sel.add(x.id); };
/** Zamanlayıcıyla gelen çapraz referans yenilemesi */
const otur = () => { clearTimeout(CREF.timer); CREF.pending = false; autoRefresh(); };
const sayfalar = (d = doc) => listPages(d, d.vcRefdes).map((p) => `${p.name}:${p.pageNo}`).join(' ');
const uygula = (per, label) => { for (const [d, ch] of per) d.commit(label, ch); otur(); };
const bomForm = normalizeForm({ name: 'bom', source: 'bom', columns: [{ field: 'description' }, { field: 'qty' }, { field: 'tags' }], options: { maxTags: 500, panels: true } }).form;
const bom = (d = doc) => buildReport(bomForm, { ...reportContext(), doc: d, data: d.vcRefdes }).rows;
const adet = (re) => bom().filter((r) => re.test(r.description)).reduce((s, r) => s + r.qty, 0);
const bulgular = () => [...crossrefFindings(doc), ...schemFindings(doc)].filter((f) => f.severity === 'error' || f.severity === 'warning').map((f) => `${f.code} ${f.message}`);
const islev = (ad, dt, bn) => ents(pd('KUMANDA')).find(({ e }) => e.name === ad && getTag(e, 'DT') === dt && (!bn || getTag(e, 'BN') === bn));
/** Kontaklarda bobinin adresi, bobinin altındaki görüntüde kontakların uç adı ve adresi */
const cevap = (dt) => projectModel(doc, doc.vcRefdes).fns.filter((f) => f.dt === dt && f.def.contact).map((f) => `${f.bn} ${f.cref}`).sort();
const goruntu = (dt) => ents(pd('KUMANDA')).filter(({ e }) => e.type === 'TEXT' && e._cref === `img:${islev('VC_BOBIN', dt).e.uid}`).map(({ e }) => e.text).filter((x) => /\d/.test(x)).sort();

/** Elle çizilen 24 V kumanda sayfası: üç kol (klemens → K10 kontağı → klemens → bobin); K10 dönüşüm, K11 / K12 pompa izinleri */
function kumandaCiz() {
  ops.create('KUMANDA'); setSheet(ensureData(doc), 'KUMANDA', { pageNo: '5', grid: { cols: 8, rows: 6 } });
  const kol = (x, a, ad, bn, b, bobin, kap) => [LN(x, 270, x, 240), INS('VC_KLEMENS', x, 235, { DT: '-X2', BN: a }), LN(x, 230, x, 200), INS(ad, x, 195, { DT: '-K10', BN: bn }), LN(x, 190, x, 160),
    INS('VC_KLEMENS', x, 155, { DT: '-X2', BN: b }), LN(x, 150, x, 100), INS('VC_BOBIN', x, 95, { DT: bobin, BN: 'A1-A2', KONTAKLAR: kap }), LN(x, 90, x, 40)];
  pd('KUMANDA').addEntities('kumanda', [POTDEF(20, 270, '24V+'), LN(20, 270, 380, 270), LN(380, 270, 380, 275), POTDEF(380, 275, '24V+'), POTDEF(20, 40, '0V'), LN(20, 40, 380, 40), LN(380, 40, 380, 35), POTDEF(380, 35, '0V'),
    ...kol(60, '1', 'VC_KONTAK_NO', '13-14', '2', '-K10', '2NO+2NC'), ...kol(140, '3', 'VC_KONTAK_NC', '21-22', '4', '-K11', '2NO'), ...kol(260, '5', 'VC_KONTAK_NO', '23-24', '6', '-K12', '2NO')]);
  otur();
}
const kolon = (x) => ents(pd('KUMANDA')).filter(({ e }) => { const q = e.insertionPoint?.x ?? e.startPoint?.x; return Math.abs(q - x) < 25; });
function plcKur() {
  let m = PLC.addStation(PLC.emptyModel(), { name: 'A1', dt: '-A1' });
  for (const [kind, channels] of [['PS'], ['CPU'], ['DI', 32], ['DO', 16]]) m = PLC.addCard(m, m.stations[0].uid, { kind, ...(channels ? { channels } : {}) });
  m = PLC.setPoint(m, { card: m.cards[2].uid, ch: 0 }, { symbol: 'P1_CALIS', device: '-Q1' });
  m = PLC.setPoint(m, { card: m.cards[3].uid, ch: 0 }, { symbol: 'P1_IZIN', device: '-K11' });
  PLC.commitModel(doc, m); runPages();
}
function kur() {
  W = cizim(); doc = W.doc; P = proje(); doc.units = 4;
  setHost({ ...getHost(), get doc() { return W.ed.doc; }, modelDoc: doc, project: () => P, saveProject() {}, unitMm: () => 1, toast() {}, renderLayers() {} });
  for (const s of SCHEM_SYMBOLS) ensureSymbolBlock(doc, s.name); ensurePotBlock(doc);
  runGenerate({}); plcKur(); kumandaCiz(); runPages(); git('KUMANDA');
  sec(ents(pd('KUMANDA')).filter(({ e }) => e.type === 'LINE' && e.startPoint.x === 60 && [230, 190].includes(e.startPoint.y)));
  assignCable({ spec: { dt: '-W1', type: 'LiYCY 4x0,75', length: '12,5' } });
  runWireNumbering({ scheme: 'sequential', place: 'wire' }); otur();
}
/** Aynı cihazı gösteren yerler uyuşur: cihaz listesi, malzeme listesi, klemens planı, pano yerleşimi, çapraz referans */
function tutarli(nerede) {
  const devs = collectDevices(doc, doc.vcRefdes).filter((d) => !d.elementOf), M = schemModel(doc), pn = P.list[0], A = analyzeFor(pn);
  assert.equal(checkDevices(devs).duplicates.length, 0, `${nerede}: çakışan etiket`);
  const B = bom(), klem = B.filter((r) => /^Klemens/.test(r.description)), kablo = B.filter((r) => /LiYCY/.test(r.description)), kart = B.filter((r) => /^PLC/.test(r.description));
  assert.deepEqual(B.filter((r) => ![...klem, ...kablo, ...kart].includes(r)).flatMap((r) => r.tagList).sort(), devs.filter((d) => !/^VC_KABLO/.test(d.e.name)).map((d) => d.full).sort(), `${nerede}: malzeme = cihaz listesi`);
  const nT = M.strips.reduce((s, x) => s + x.terminals.length, 0);
  assert.equal(klem.reduce((s, r) => s + r.qty, 0), nT, `${nerede}: klemens`); assert.equal(schemRows(M).terminals.length, nT);
  assert.equal(schemRows(M).cables.reduce((s, c) => s + (c.length || 0), 0), kablo.reduce((s, r) => s + r.qty, 0), `${nerede}: kablo boyu`);
  const yer = new Set(A.pack.placed.map((p) => p.tag));
  for (const d of devs) if (/^-[FQK]/.test(d.dt)) assert.ok(yer.has(d.dt), `${nerede}: ${d.dt} panoda`);
  for (const s of M.strips) for (const x of s.terminals) assert.ok(yer.has(`${s.dt}:${x.no}`), `${nerede}: ${s.dt}:${x.no} panoda`);
  // cetvelden gelen klemensler: iki pompa × 4 damar; hepsi budur (kart ucu raya dizilmez)
  assert.equal(A.pack.placed.filter((p) => p.role === 'X').length, nT + 8, `${nerede}: raydaki klemens`);
  assert.equal(planCrossref(doc).stale.length, 0, `${nerede}: çapraz referans`);
  assert.deepEqual(pageConflicts(doc, doc.vcRefdes), [], `${nerede}: sayfa no`);
  return A;
}
const gorunum = (d) => { const r = schemRows(schemModel(d)); return { ...r, sayfa: sayfalar(d), cref: projectModel(d, d.vcRefdes).fns.map((f) => `${f.sheet} ${f.full || f.name} ${f.bn} ${f.cref || ''}`), bom: bom(d).map((x) => [x.description, x.qty, x.tags]) }; };

test('kumanda panosu: sayfa, cihaz, klemens, kablo ve akım sayıları elle sayımla aynı; bütün listeler uyuşur', () => {
  kur();
  assert.equal(sayfalar(), 'SEMA-1:1 PLC-2:2 PLC-3:3 PLC-4:4 KUMANDA:5'); // 32 DI: 2 × 16, 16 DO: 1 sayfa
  assert.deepEqual([/^Motor/, /^Kontaktör/, /^Röle/, /^Buton/, /^Devre kesici/, /^Klemens/, /^PLC/, /LiYCY/].map(adet), [2, 2 * 3, 2 + 3, 2 * 2, 3, 3 + 6, 4, 12.5]);
  assert.deepEqual(cevap('-K10'), ['13-14 /5.2', '21-22 /5.2', '23-24 /5.2']); // sütun = ⌊x / 52,5⌋ + 1: bobin x = 60
  assert.deepEqual(goruntu('-K10'), ['/5.2', '/5.3', '/5.5', '13-14', '21-22', '23-24']); // kontaklar x = 60, 140, 260
  const I = 7500 / 0.88 / (Math.sqrt(3) * 400 * 0.85); assert.ok(Math.abs(computeProject(P.list).get('MCC').rows[0].I - I) < 1e-6);
  tutarli('ilk'); assert.deepEqual(bulgular(), []);
});

test('araya pafta: kopyalanan üretilmiş sayfa ve özgünü yeniden üretimde silinmez; sayfa numarası yinelenmez; geri alınır', () => {
  kur(); const once = structuredClone(doc.vcRefdes.sheets);
  const N = ops.create('ARA'); ops.move(N, 1); otur();
  assert.equal(sayfalar(), 'SEMA-1:1 ARA:6 PLC-2:2 PLC-3:3 PLC-4:4 KUMANDA:5'); tutarli('araya pafta');
  ops.remove(N); assert.deepEqual(doc.vcRefdes.sheets, once);
  const K = ops.copy(pafta('SEMA-1')), Q = ops.copy(pafta('PLC-2')); assert.deepEqual(pageConflicts(doc, doc.vcRefdes), []);
  assert.ok(!ents(doc.paperDoc(K)).some(({ e }) => e._wno && !ents(doc.paperDoc(K)).some((x) => x.e.uid === e._wno)), 'numara etiketi kopyadaki tele bağlı');
  runPages(); assert.ok(doc.layouts.includes(Q) && pafta('PLC-2'), 'PLCSAYFA kopyayı silmez');
  runGenerate({}); assert.ok(doc.layouts.includes(K) && pafta('SEMA-1'), 'SEMAURET kopyayı silmez');
  const d = doc.paperDoc(K), y = ents(d).find(({ e }) => e.type === 'TEXT' && !e._wno && !e._cref);
  d.commit('düzen', [{ id: y.id, before: structuredClone(y.e), after: { ...structuredClone(y.e), text: 'YEDEK POMPA' } }]);
  const r = runGenerate({}); assert.equal(r.plan.skipped.length, 0); assert.ok(doc.layouts.includes(K) && pafta('SEMA-1'), 'düzenlenen kopya özgünün yerine geçmez');
  assert.deepEqual(scanGenerated(doc).map((p) => p.L.name), ['SEMA-1']);
});

test('eski dosyada aynı işareti taşıyan kopya: yalnız özgün sayfa üretilmiş sayılır', () => {
  kur(); const K = ops.copy(pafta('SEMA-1')); K._vcSchem = pafta('SEMA-1')._vcSchem;
  for (const { e } of ents(doc.paperDoc(K))) e._sg ??= K._vcSchem;
  assert.deepEqual(scanGenerated(doc).map((p) => p.L.name), ['SEMA-1']);
  const d2 = new CadDocument(); copyLayout(d2, doc, pafta('SEMA-1'), 'X'); // başka projeye alınan sayfa oradaki devrelere bağlanmaz
  assert.deepEqual([scanGenerated(d2).length, ents(d2.paperDoc(d2.layouts[0])).filter(({ e }) => e._sg).length], [0, 0]);
});

test('röle başka kontaklısıyla değişir: kapasite hatası, malzeme adı ve kontak görüntüsü birlikte değişir ve geri alınır', () => {
  kur(); const ilk = gorunum(doc), { id, e } = islev('VC_BOBIN', '-K10'), yeni = structuredClone(e); setAttr(yeni, 'KONTAKLAR', '1NO+1NC');
  pd('KUMANDA').commit('röle', [{ id, before: structuredClone(e), after: yeni }]); otur();
  assert.deepEqual(bulgular(), ['CREF.KAPASITE -K10: NO 2/1 (kapasite 1NO+1NC)']); // 13-14 ve 23-24
  assert.equal(adet(/^Röle 1NO\+1NC/), 3); assert.equal(adet(/^Röle 2NO\+2NC/), 0); tutarli('röle');
  W.go('U'); otur(); assert.deepEqual(gorunum(doc), ilk);
});

test('kopyalanan kumanda kolu: kablo, tel numarası ve kontak doğru devrede kalır', () => {
  kur(); git('KUMANDA'); sec(kolon(60)); W.go('COPY', '0,0', '250,0', ''); otur(); // kopya 310'da; 260'taki 23-24 kontağı kopya bobine daha yakın
  const plan = planNumbering(collectDevices(doc, doc.vcRefdes), { mode: 'dupes', followers: collectDevices(doc, doc.vcRefdes, { subordinates: true }) });
  uygula(assignmentChanges(plan.assign), 'DTNUM');
  assert.deepEqual(cevap('-K10'), ['13-14 /5.2', '21-22 /5.2', '23-24 /5.2'], 'pompa 2 izni özgün rölede kalır');
  assert.deepEqual(cevap('-K3'), ['13-14 /5.6']); // 310 → 6. sütun
  const kablolar = () => schemRows(schemModel(doc)).cables.map((c) => [c.dt, c.from, c.used, c.length]);
  assert.deepEqual(kablolar(), [['-W1', '-K10, -X2', 2, 12.5], ['-W2', '-K3, -X2', 2, 12.5]]);
  const cift = () => bulgular().filter((b) => b.startsWith('TEL.NOCIFT')).length;
  assert.equal(cift(), 3, 'kopya kolun üç teli: X2-K, K-X2, X2-bobin');
  const r = runWireNumbering({ scheme: 'sequential', keep: true }); assert.equal(r.wires, 3); assert.equal(cift(), 0);
  const x2 = schemModel(doc).strips.find((s) => s.dt === '-X2'); uygula(pinChanges(planTerminalNumbers(x2, {})), 'KLEMENS');
  tutarli('kopya kol'); assert.deepEqual(bulgular(), []); assert.equal(adet(/LiYCY/), 25);
});

test('dizi kopyasında her tel kendi kablosuna bağlanır; kablosuz kopyada atama değişmez', () => {
  kur(); git('KUMANDA'); const eski = new Set(pd('KUMANDA').order);
  sec(kolon(60)); W.go('COPY', '0,0', '600,0', '610,0', '620,0', '');
  const yeni = ents(pd('KUMANDA')).filter((x) => !eski.has(x.id)).map((x) => x.e), kablo = yeni.filter((e) => e.name === 'VC_KABLO');
  assert.equal(kablo.length, 3);
  for (const k of kablo) assert.deepEqual(yeni.filter((e) => e._wire?.cable === k.uid).map((e) => e.startPoint.x), [k.insertionPoint.x, k.insertionPoint.x]);
  const tel = ents(pd('KUMANDA')).find(({ e }) => e._wire?.cable), n = pd('KUMANDA').order.length; sec([tel]); W.go('COPY', '0,0', '900,0', '');
  assert.equal(ents(pd('KUMANDA'))[n].e._wire.cable, tel.e._wire.cable);
});

test('pompa 3, güç devresi kopyalanarak eklenir: listeler üç pompa gösterir, cetvelde satırı olmadığı bildirilir', () => {
  kur(); git('SEMA-1'); sec(ents(pd('SEMA-1')).filter(({ e }) => /:MCC\/2$/.test(e._sg || ''))); W.go('COPY', '0,0', '500,0', ''); otur();
  uygula(assignmentChanges(planNumbering(collectDevices(doc, doc.vcRefdes), { mode: 'dupes', followers: collectDevices(doc, doc.vcRefdes, { subordinates: true }) }).assign), 'DTNUM');
  assert.deepEqual([/^Motor/, /^Kontaktör/, /^Devre kesici/].map(adet), [3, 9, 4]); tutarli('pompa 3');
  const s = schemForPanel(doc, P.list[0], P.list), C = schemConsistency({ md: doc, pn: P.list[0], schem: s });
  assert.deepEqual(C.map((f) => [f.code, f.tags]), [['PANO.SEMAESKI', ['-F2', '-F4']]]);
});

test('klemens dizisi bölünür: plan, malzeme, pano ve kablo uçları yeni diziyi gösterir', () => {
  kur(); const x2 = schemModel(doc).strips.find((s) => s.dt === '-X2');
  uygula(terminalAttrChanges(x2.terminals.filter((x) => +x.no > 2).map((x) => x.fn), { dt: '-X3' }), 'KLEMENS');
  uygula(pinChanges(planTerminalNumbers(schemModel(doc).strips.find((s) => s.dt === '-X3'))), 'KLEMENS');
  assert.deepEqual(schemModel(doc).strips.map((s) => [s.dt, s.terminals.map((x) => x.no).join('')]), [['-X1', '123'], ['-X2', '12'], ['-X3', '1234']]);
  tutarli('bölme'); assert.deepEqual(bulgular(), []);
});

test('pafta silinir ve geri gelir: röleler, klemensler ve kablo bütün listelerden düşer, geri alınca döner', () => {
  kur(); const ilk = gorunum(doc); ops.remove(pafta('KUMANDA')); otur();
  assert.deepEqual([/^Röle/, /^Klemens/, /LiYCY/].map(adet), [2, 3, 0]); tutarli('pafta sil');
  assert.ok(plcRules({ doc }).some((f) => f.code === 'PLC.DEVMISSING' && /-K11/.test(f.message)));
  W.go('U'); otur(); assert.deepEqual(gorunum(doc), ilk);
});

test('PLC sayfası: değişen nokta ve sayfa numarası bildirilir; PLCGERIOKU sayfa/sütun başvurusunu silmez', () => {
  kur(); const eski = () => plcRules({ doc }).filter((f) => f.code === 'PLC.SAYFAESKI').map((f) => f.key), yazi = () => doc.layouts.flatMap((L) => (L._vcPlcPg ? ents(doc.paperDoc(L)) : [])).filter(({ e }) => e._plcf === 'SAYFA' && e.text).map(({ e }) => e.text);
  assert.deepEqual(eski(), []); assert.deepEqual(yazi(), ['1/2', '5/3']); // -Q1 bobini 1. sayfa 2. sütun; -K11: x = 140 → 3
  const tablo = listXlsx(doc.vcPlc, PLC.assignmentRows(doc.vcPlc), { all: true }), wb = readWorkbook(tablo).sheets[0].rows.map((r) => r.map((c) => (c === 'P1_CALIS' ? 'POMPA1_CALIS' : c)));
  git(null); applyReconcile(previewReconcile(wb)); assert.deepEqual(yazi(), ['1/2', '5/3']); assert.deepEqual(eski(), []);
  setSheet(doc.vcRefdes, 'KUMANDA', { pageNo: '7' }); assert.deepEqual(eski(), ['PLC-4']);
  runPages(); assert.deepEqual(eski(), []); assert.deepEqual(yazi(), ['1/2', '7/3']); assert.equal(pageTextOps(doc, doc.vcPlc).texts, 0);
});

test('ısıl hesap: kaybı bilinmeyen kontaktör, röle ve PLC varken "uygun" çıkmaz; elle yazılınca toplama girer', () => {
  kur(); const pn = P.list[0], cab = cabinetOf(pn); P.ext.thermal = { panels: { MCC: {} } };
  let A = analyzeFor(pn); const P0 = A.thermal.r.P;
  assert.equal(A.thermal.r.okDev, null); assert.equal(A.thermal.r.missingRows, 6 + 5 + 1); // 6 kontaktör, 5 röle, 1 PLC
  assert.ok(A.findings.some((f) => f.code === 'PANO.ISI' && f.severity === 'unchecked')); assert.match(summaryLines(A).at(-1), /KONTROL EDİLEMEDİ/);
  assert.ok(schemConsistency({ md: doc, pn, schem: A.schem, A }).some((f) => f.code === 'PANO.CIHAZYOK' && f.tags.includes('-A1')));
  P.ext.thermal.panels.MCC.overrides = Object.fromEntries(A.thermal.losses.rows.filter((r) => r.eksik).map((r) => [r.key, { P: 2 }]));
  runGenerate({}); A = analyzeFor(pn); // yeniden üretilen şemada elle yazılan kayıplar kalır
  assert.ok(Math.abs(A.thermal.r.P - (P0 + 12 * 2)) < 1e-9); assert.equal(A.thermal.r.okDev, true);
  cab.extra.push({ name: 'PLC', tag: '-A1', modules: 12, qty: 1 }); A = analyzeFor(pn); // yerleşime giren PLC'nin kaybı yine bilinmiyor
  assert.equal(A.thermal.r.okDev, null); assert.equal(A.thermal.r.missingRows, 1);
  assert.ok(!schemConsistency({ md: doc, pn, schem: A.schem, A }).some((f) => f.code === 'PANO.CIHAZYOK'));
  assert.equal(cabBom(A).filter((r) => /Klemens/.test(r.item)).reduce((s, r) => s + r.qty, 0), 9 + 8);
  // adı ek kayıp satırında geçen cihaz ayrıca sorulmaz; kapatılan satır da
  const st = { W: 600, H: 800, D: 250, custom: [{ name: 'Röle -K9', W: 3, qty: 1 }], overrides: { 's:-K8': { off: true } } }, x = (tag) => ({ key: `s:${tag}`, tag, label: tag, eksik: true });
  assert.equal(thermalAnalysis(pn, computeProject(P.list).get('MCC'), st, { extra: [x('-K9'), x('-K8'), x('-K7')] }).r.missingRows, 1);
});

test('.vcad, DXF, PDF kitabı ve XLSX aynı listeleri verir', async () => {
  kur(); const ilk = gorunum(doc), { obj } = decodeVcad(encodeVcad(doc.toNative({ panels: P })).data), v = new CadDocument(); v.loadNative(obj, 'x.vcad');
  assert.deepEqual(gorunum(v), ilk);
  assert.deepEqual(gorunum(openDocument(await createEnv(), 'x.dxf', new Uint8Array(Buffer.from(writeDxf2004(doc)))).doc), ilk);
  const ad = ['cihaz-listesi', 'malzeme-listesi', 'klemens-plani', 'kablo-listesi', 'tel-listesi', 'sayfa-listesi'];
  setBuiltinForms(Object.fromEntries(ad.map((n) => [n, readFileSync(new URL(`../forms/${n}.vform`, import.meta.url), 'utf8')])));
  const forms = ad.map((n) => allForms().get(n)), { bytes, book } = await makeBook(getHost(), { forms, toc: false, drawings: false });
  assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), '%PDF-'); assert.equal(book.parts.length, ad.length);
  const X = readWorkbook(makeXlsx(getHost(), forms)).sheets, metin = (i) => X[i].rows.flat().join('|');
  for (const r of ilk.terminals) assert.ok(metin(2).includes(r.strip)); assert.ok(metin(3).includes('-W1') && metin(0).includes('-K12') && metin(5).includes('KUMANDA'));
});
