// GPT tam denetim 15 (3–9, 12, 13, 15, 20): katalog kaydı – satır bağı, birimli başlıklar, eksik yükle trafo, dizili semboller, talep geri alma.
// Beklenen değerler elle hesaplandı (hesap ilgili satırın yanında).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { newPanel, computeProject, panelCsv, rowIssues, rowStatus, panelStatus } from '../src/panel.js';
import * as SEL from '../src/selectivity.js';
import { dimensionProject } from '../src/net/dimension.js';
import * as IMP from '../src/catalog-import.js';
import * as CAT from '../src/catalog.js';
import * as AC from '../src/autocircuit.js';
import * as D from '../src/demand.js';
import { parseRequirementText, selectDevices } from '../src/devselect.js';
import { S as CS, loadGeneric, applyToProject } from '../src/ext/catalog.js';
import { computeAll } from '../src/ext/losses.js';
import { demandState, sendToTransformerSelection, computeDemand, render as renderDemand } from '../src/ext/demand.js';

const GEN = Object.fromEntries(fs.readdirSync('data/catalog/generic').map((f) => [f, JSON.parse(fs.readFileSync(`data/catalog/generic/${f}`, 'utf8'))]));
const imp = (text) => IMP.mapRows(IMP.readCatalogFile('liste.csv', text).rows, { delimiter: ';' });
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `beklenen ${b}, bulunan ${a}`);
const row = (o) => ({ no: '1', desc: 'D', kind: 'diger', phase: '3F', P: 4, cos: 1, L: 10, cable: 'NYY 5x4', S: 4, curve: 'B', In: 16, ...o });
const pano = (...circuits) => Object.assign(newPanel(), { name: 'TP-1', ks: 1, Ze: 0.1, Ik3: 4, mainIn: 32, circuits, feeder: { cable: 'NYY 5x10', S: 10, L: 5, mat: 'Cu' } });
const L1 = (o) => row({ phase: 'L1', P: 2, cable: 'NYY 3x4', ...o });
const rec = (id, kind, electrical, trip) => ({ id, kind, description: id, electrical, ...(trip ? { trip } : {}) });
const mcb = (id, In, poles, curve = 'B') => rec(id, 'MCB', { In, Icn_kA: 6, ...(poles ? { poles } : {}) }, { kind: 'MCB', params: { curve } });
/** Katalog: üretilen kayıtlar + genel kitaplık */
const withCat = (list, fn) => {
  const all = new Map([...Object.values(GEN).flatMap((p) => p.items || []), ...list].map((r) => [r.id, r]));
  const off = SEL.setDeviceCatalog((id) => all.get(id) || null);
  try { return fn(all); } finally { off(); }
};
const calc = (pn) => { const res = computeProject([pn]).get(pn.name), r = res.rows[0]; return { res, r, st: rowStatus(pn, r), codes: rowIssues(pn, r).filter((i) => i.kind === 'rec').map((i) => (i.unk ? 'unk' : 'bad')) }; };

test('3: 3 fazlı devrede tek kutuplu şalter uygun sayılmaz; faz ya da cihaz değişince yeniden bakılır', () => withCat([mcb('kutupsuz', [16], 0)], () => {
  const pn = pano(row({})), c = pn.circuits[0];
  assert.equal(calc(pn).st, 'ok', 'katalog bağı olmayan devrede yeni ileti yok');
  c.catalogId = 'gen-mcb-1p-b-6ka';
  let q = calc(pn);
  assert.equal(q.st, 'bad'); assert.ok(q.codes.includes('bad')); assert.match(panelCsv(pn, [pn], null), /gen-mcb-1p-b-6ka/);
  c.catalogId = 'gen-mcb-3p-b-6ka'; assert.equal(calc(pn).st, 'ok');
  // aynı kayıt tek fazda uygundur; satır 3 faza çevrilince yeniden kalır
  Object.assign(c, { catalogId: 'gen-mcb-1p-b-6ka', phase: 'L1', P: 2, cable: 'NYY 3x4' }); assert.equal(calc(pn).st, 'ok');
  Object.assign(c, { phase: '3F', cable: 'NYY 5x4' }); assert.equal(calc(pn).st, 'bad');
  c.catalogId = 'kutupsuz'; q = calc(pn);
  assert.equal(q.st, 'unchecked'); assert.ok(q.codes.includes('unk'));
}));

test('3: 1P+N kayıt (2 kutup) tek fazda uygun, 3 fazda değil; ana şalter ve tali pano çıkışı da denetlenir', () => withCat([mcb('b16-1pn', [16], 2), mcb('c32-1p', [32], 1, 'C'), mcb('c32-3p', [32], 3, 'C')], () => {
  const pn = pano(L1({ catalogId: 'b16-1pn' })), c = pn.circuits[0];
  assert.equal(calc(pn).st, 'ok');
  Object.assign(c, { phase: '3F', cable: 'NYY 5x4' }); assert.equal(calc(pn).st, 'bad');
  delete c.catalogId; pn.mainCurve = 'C';
  const lev = () => panelStatus(pn, calc(pn).res).level.map((x) => x.code);
  pn.mainCatalogId = 'c32-1p'; assert.ok(lev().includes('PNL.MAINPOLE'));
  pn.mainCatalogId = 'c32-3p'; assert.ok(!lev().some((x) => /^PNL\.MAIN(POLE|REC)$/.test(x)));
  pn.mainCatalogId = 'c32-3p'; pn.mainIn = 40; assert.ok(lev().includes('PNL.MAINREC'), 'ana şalterin In değeri kayıtta yok');
  pn.mainIn = 32; delete pn.mainCatalogId;
  const tali = Object.assign(pano(row({})), { name: 'TP-2', parent: 'TP-1' });
  Object.assign(tali.feeder, { In: 32, curve: 'C', catalogId: 'c32-1p' });
  const v = computeProject([pn, tali]).get('TP-1').rows.find((r) => r.virtual);
  assert.equal(rowStatus(pn, v), 'bad'); assert.ok(rowIssues(pn, v).some((i) => i.kind === 'rec' && !i.unk));
}));

test('4: kayıtta bulunmayan In ile kaydın eğrisi ve kesme kapasitesi kullanılmaz, cihaz "kontrol edilemedi"', () => {
  const R = imp('kind;description;In;poles;Icn;curve\nMCB;B16;16;1;6;B\n').records[0];
  withCat([R], () => {
    const pn = pano(L1({ catalogId: R.id })), c = pn.circuits[0];
    assert.equal(calc(pn).st, 'ok');
    c.In = 32;
    const q = calc(pn);
    assert.equal(q.st, 'unchecked'); assert.ok(q.codes.includes('unk'));
    assert.equal(q.r.recIssue.state, 'rating'); assert.ok(!(q.r.icnRec > 0), 'B16 kaydının 6 kA değeri B32 için geçerli değil');
    assert.match(rowIssues(pn, q.r).find((i) => i.kind === 'rec' && i.unk).text, /32 A/);
    c.In = 16; assert.equal(calc(pn).st, 'ok');
  });
});

test('5: KAK anma akımı devre korumasından ve yükten küçük olamaz; akımı yazılmamış kayıt kontrol edilemedi', () => {
  const rcd = (In) => imp(`kind;description;In;IdN;poles;rcdType\nRCD;RCCB${In};${In};30;2;A\n`).records[0];
  const A = rcd(10), B = rcd(16), bos = { ...rcd(25), id: 'rcd-bos' }; bos.electrical = { ...bos.electrical }; delete bos.electrical.In;
  const tek = { ...rcd(40), id: 'rcd-tek' }; tek.electrical = { ...tek.electrical, poles: 1 };
  withCat([A, B, bos, tek], () => {
    // Ib = 3000/230 = 13,04 A > 10 A
    const pn = pano(L1({ kind: 'priz', P: 3, rcd: true, rcdIdn: 30, rcdType: 'A' })), c = pn.circuits[0];
    const st = (id) => { c.rcdCatalogId = id; return calc(pn); };
    assert.equal(st(undefined).st, 'ok');
    const q = st(A.id); near(q.r.I, 13.04, 0.01); assert.equal(q.st, 'bad');
    assert.match(rowIssues(pn, q.r).find((i) => i.kind === 'rec' && !i.unk).text, /10 A < 16 A/);
    assert.equal(st(B.id).st, 'ok', '16 A KAK, B16 ve 13,04 A yük');
    assert.equal(st(bos.id).st, 'unchecked'); assert.equal(st(tek.id).st, 'bad');
    // yük KAK'a yetse de önündeki koruma büyükse yetmez: Ib = 1000/230 = 4,3 A, B16 > 10 A; B10 ile uygun
    c.P = 1; assert.equal(st(A.id).st, 'bad'); c.In = 10; assert.equal(st(A.id).st, 'ok');
    c.In = 16; c.rcd = false; assert.deepEqual(calc(pn).codes, [], 'KAK kapalıysa kaydı denetlenmez');
  });
});

test('6: kablo tipi değişince elle Iz′ silinir ve söylenir; aynı kablonun kaydı bağlanınca kalır', async () => {
  await loadGeneric(GEN);
  const pn = pano(L1({ cable: 'N2XH 3x4', In: 40, Iz: 45 })), c = pn.circuits[0];
  setHost({ project: () => ({ list: [pn], cur: 0, ext: {} }), saveProject() {}, toast() {}, renderer: { request() {} }, doc: new CadDocument(), get modelDoc() { return this.doc; }, app: { message() {} } });
  const off = SEL.setDeviceCatalog(null);
  try {
    assert.equal(calc(pn).r.Iz, 45);
    const ch = applyToProject('gen-cable-nyy-4', { type: 'circuit', panel: 'TP-1', index: 0 });
    assert.ok(!(+c.Iz > 0)); assert.ok(ch.some((x) => x.field === 'Iz' && x.from === 45 && x.to == null));
    assert.ok(ch.warnings.some((w) => /Elle girilen Iz′ = 45 A/.test(w.msg)));
    // NYY 4 mm², iki yüklü iletken, 30 °C: çizelge değeri 36 A < 40 A
    const q = calc(pn); assert.equal(q.r.Iz, 36); assert.equal(q.st, 'bad');
    // aynı kablo: değer kullanıcının ölçüsüdür, kalır
    const b = { phase: 'L1', cable: 'NYY 3x4', S: 4, Iz: 30 }; CAT.applyCable(b, CS.store.get('gen-cable-nyy-4').rec || CS.store.get('gen-cable-nyy-4')); assert.equal(b.Iz, 30);
  } finally { off?.(); }
});

test('7: başlıktaki birim değere uygulanır (Icn [A] 6000 = 6 kA); çevrilemeyen birimin sütunu alınmaz', () => {
  const kA = (head, v) => imp(`kind;description;In [A];poles;${head};curve\nMCB;MCB B16;16;1;${v};B\n`).records[0]?.electrical.Icn_kA;
  assert.equal(kA('Icn [A]', '6000'), 6); assert.equal(kA('Icn [kA]', '6'), 6); assert.equal(kA('Icn', '6'), 6); assert.equal(kA('Icn (A)', '4500'), 4.5);
  const o = imp('kind;description;In [mm];poles;Icn;curve\nMCB;MCB B16;16;1;6;B\n');
  assert.match([...(o.warnings || [])].map((w) => w.msg || w).join(' '), /birimi çevrilemiyor/);
  const R = imp('kind;description;In [A];poles;Icn [A];curve\nMCB;MCB B16;16;1;6000;B\n').records[0];
  const q = (t) => selectDevices([{ rec: R, layer: 'project' }], parseRequirementText(t)).results.length;
  assert.equal(q('1p B16 10ka'), 0); assert.equal(q('1p B16 6ka'), 1);
});

test('13: gereksinimde ondalık virgül korunur, anlaşılmayan sayı bildirilir', () => {
  const p = (s) => { const u = [], r = parseRequirementText(s, u); return { r, u }; };
  const a = p('1p B16 6,5ka');
  assert.ok(Object.values(a.r).includes(6.5), JSON.stringify(a.r)); assert.deepEqual(a.u, []);
  assert.deepEqual(p('1p B16 6.5ka').r, a.r); assert.deepEqual(p('1p,B16,6ka').r, p('1p B16 6ka').r);
  // 6 kA kayıt 6,5 kA gereksinimini karşılamaz, 10 kA karşılar
  const e = [6, 10].map((k) => ({ rec: { ...mcb(`k${k}`, [16], 1), electrical: { In: [16], poles: 1, Icn_kA: k } }, layer: 'project' }));
  assert.deepEqual(selectDevices(e, a.r).results.map((x) => x.rec.id), ['k10']);
  assert.ok(p('1p B16 6,').u.length || p('1p B16 6,').r.Icn == null);
});

const mk = (tag, attrs, kids) => ({ tag, attrs: attrs || {}, kids, addEventListener() {}, replaceChildren(...k) { this.kids = k.flat(); }, append(...k) { this.kids.push(...k.flat()); } });
const textOf = (n) => (n == null ? '' : typeof n !== 'object' ? String(n) : Array.isArray(n) ? n.map(textOf).join('') : (n.kids || []).map(textOf).join(''));
const all = (n, f, out = []) => { if (n && typeof n === 'object') { if (f(n)) out.push(n); for (const k of n.kids || []) all(k, f, out); } return out; };
function host(project) {
  const doc = new CadDocument(), msgs = [], saved = [];
  const h = (tag, attrs, ...kids) => mk(tag, attrs, kids.flat().filter((k) => k != null));
  const H = { app: { message: (m) => msgs.push(m), fileName: 'd.dxf' }, editor: { doc, run() {} }, renderer: { request() {} }, doc, modelDoc: doc, h, $: () => ({ style: {} }), fmt: (v, d = 2) => (+v).toFixed(d),
    toast: (m) => msgs.push(m), project: () => project, saveProject() {}, saveBlob: async (...a) => { saved.push(a); }, dlg: null,
    openDlg(build) { const f = mk('form', {}, []); build(f, () => {}, () => {}); H.dlg = f; return Promise.resolve(null); } };
  setHost(H);
  return { H, doc, msgs, saved };
}
const yuk = (...P) => ({ list: [Object.assign(pano(...P.map((p, i) => row({ no: String(i + 1), P: p, In: 160, S: 95, cable: 'NYY 4x95' }))), { mainIn: 250, mainKind: 'MCCB' })], cur: 0, ext: {}, source: null });

test('8: gücü girilmemiş devre varken TALEP trafo önermez, KAYIPRAPOR\'a yük aktarmaz', () => {
  let project = yuk(50); host(project);
  // 50 kW, cosφ 1, ks 1, %20 yedek: 60 kVA → 63 kVA
  assert.equal(computeDemand().trafo.Sr, 63);
  project = yuk(50, ''); const { msgs } = host(project);
  const d = computeDemand();
  assert.equal(d.trafo.ok, false); assert.equal(d.trafo.Sr, null); near(d.sum.building.Sd, 50, 1e-9);
  assert.deepEqual(d.sum.building.missing, ['TP-1/2']);
  assert.equal(sendToTransformerSelection(), null); assert.match(msgs.join(' '), /TP-1\/2/); assert.notEqual(project.ext.losses?.sel?.load, 'manual');
  assert.match(D.summaryCsv(d.sum), /yalnız alt sınırdır/);
});

test('12: aktarılan talep yuvarlanmaz; TALEP ve KAYIPRAPOR aynı trafoyu seçer', () => {
  // 83,34 kVA · 1,2 = 100,008 kVA > 100 → 125 kVA (83,3 · 1,2 = 99,96 → 100 kVA yanlıştı)
  const project = yuk(83.34); host(project);
  assert.equal(computeDemand().trafo.Sr, 125);
  near(sendToTransformerSelection(), 83.34, 1e-9);
  Object.assign(project.ext.losses.sel, { reserve: 20, maxLoading: 100, n: 1 });
  assert.equal(computeAll().sel.Sr, 125);
});

const PRIZ = 'VC_PRIZ_TOPRAKLI';
const dizi = (o = {}) => ({ type: 'INSERT', layer: 'E-PRIZ', colorIndex: 256, name: PRIZ, insertionPoint: { x: 5000, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, columnCount: 4, rowCount: 1, columnSpacing: 10000, rowSpacing: 0, ...o });

test('9: ARRAYRECT / MINSERT sembolünde AUTODEVRE güzergâhı son öğeye kadar gider, TESISATDENETIM kısa güzergâhı bulur', () => {
  const doc = new CadDocument(); ensureSymbolBlock(doc, PRIZ);
  const ids = doc.addEntities('s', [dizi()]);
  const { items } = AC.loadItems(doc, ids, { [PRIZ]: 1000 });
  const plan = AC.planCircuits(items, [0, 0], { limits: { priz: { maxCount: 4 } } });
  assert.deepEqual(plan.map((c) => [c.n, c.W]), [[4, 4000]]);
  // öğeler x = 5, 15, 25, 35 m: hat panodan son prize 35 m
  const len = (p) => p.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - p[i][0], q[1] - p[i][1]), 0);
  near(len(AC.circuitRoute([0, 0], plan[0].items || items)), 35000);
  plan[0].no = '1'; let nid = 9e8;
  doc.commit('AUTODEVRE', AC.autoCircuitChanges(doc, plan, { pano: 'TP-1', start: [0, 0], newId: () => ++nid, textHeight: 100 }).changes);
  const pn = Object.assign(newPanel(), { name: 'TP-1', circuits: [] }), P = { list: [pn], cur: 0, ext: {} };
  assert.equal(AC.auditInstallation(doc, P).offRoutes.length, 0);
  // güzergâh yalnız ilk öğeye değiyorsa (eski sürümün çizdiği) denetim söyler
  const [rid] = [...doc.items].find(([, it]) => it.e._circuit && it.e.type !== 'TEXT' && it.e.type !== 'INSERT') || [];
  const e = structuredClone(doc.items.get(rid).e); e.vertices = [{ x: 0, y: 0 }, { x: 5000, y: 0 }];
  doc.commit('KISALT', [{ id: rid, before: doc.items.get(rid).e, after: e }]);
  const off = AC.auditInstallation(doc, P).offRoutes;
  assert.deepEqual(off.map((o) => o.key), ['TP-1/1']);
});

test('15: AUTODEVRE geri alınınca sonradan girilen talep verisi yinelemede geri gelir; aynı numaralı başka satır silinmez', () => {
  const pn = Object.assign(newPanel(), { name: 'TP-1', circuits: [] });
  const before = structuredClone(pn);
  pn.circuits.push(row({ no: '5', _ciz: { P: 4 } }));
  const d = AC.panelDiff(before, pn);
  Object.assign(pn.circuits[0], { loadClass: 'isitma', units: 7 });
  AC.applyPanelDiff(pn, d, 'undo'); assert.equal(pn.circuits.length, 0);
  AC.applyPanelDiff(pn, d, 'redo');
  assert.deepEqual(pn.circuits.map((c) => [c.no, c.loadClass, c.units]), [['5', 'isitma', 7]]);
  // satır elle silinip aynı numara başka devreye verildi: geri alma onu silmez
  pn.circuits = [row({ no: '5', desc: 'Elle' })];
  AC.applyPanelDiff(pn, d, 'undo'); assert.deepEqual(pn.circuits.map((c) => c.desc), ['Elle']);
});

test('15: TALEP düzeltmesi geri alma geçmişine girer', () => {
  const project = yuk(50), { H, doc } = host(project); demandState().profile = 'genel-sabit';
  const el = mk('div', {}, []); renderDemand(el);
  const n0 = doc.undoStack.length;
  const sel = all(el, (n) => n.attrs['data-k'] === 'ccls')[0]; assert.ok(sel, 'devre sınıfı seçimi yok');
  sel.attrs.onchange({ target: { value: 'isitma' } });
  assert.equal(project.list[0].circuits[0].loadClass, 'isitma');
  assert.equal(doc.undoStack.length, n0 + 1); assert.equal(H.modelDoc, doc);
  doc.undo(); assert.equal(project.list[0].circuits[0].loadClass, undefined);
  doc.redo(); assert.equal(project.list[0].circuits[0].loadClass, 'isitma');
});

test('20: CSV\'nin taşıyamadığı bilgi dışa aktarmadan önce söylenir; taşıdığı kayıtta uyarı yok', async () => {
  await loadGeneric(GEN);
  const { H, saved, msgs } = host({ list: [], cur: 0, ext: {} });
  const ak = GEN['dc-ornek.json'].items.filter((r) => r.dc);
  CS.store.load('project', { schema: 'voltcad.catalog/1', items: structuredClone(ak) });
  const real = H.project; H.project = () => null; // proje katmanı elle dolduruldu
  registry.actions.catexport(H.editor, {});
  H.project = real;
  const sels = all(H.dlg, (n) => n.tag === 'select'), save = all(H.dlg, (n) => n.tag === 'button').at(-1);
  sels[0].attrs.onchange({ target: { value: 'project' } }); sels[1].attrs.onchange({ target: { value: 'csv' } });
  save.attrs.onclick(); assert.equal(saved.length, 0, msgs.join(' ')); assert.match(textOf(H.dlg), /dc \(\d+\).*JSON/);
  save.attrs.onclick(); assert.equal(saved.length, 1, 'ikinci basışta yine de yazılır');
  assert.deepEqual(IMP.csvLoss([mcb('b16', [16], 1)]), {});
});

test('3, 4: BOYUTLANDIR devreye uymayan ya da akımı kayıtta olmayan cihazda satıra "uygun" demez', () => withCat([mcb('b16-3p', [16], 3)], () => {
  const pn = pano(row({})), c = pn.circuits[0], satir = () => dimensionProject({ list: [structuredClone(pn)] }, {}).rows[0];
  const temiz = satir(); // bağsız devrenin sonucu değişmez
  c.catalogId = 'gen-mcb-3p-b-6ka'; assert.equal(satir().status, temiz.status);
  c.catalogId = 'gen-mcb-1p-b-6ka'; let r = satir();
  assert.notEqual(r.status, 'ok'); assert.ok(r.notes.some((n) => /gen-mcb-1p-b-6ka/.test(n)), r.notes.join('|'));
  c.catalogId = 'b16-3p'; c.In = 32; c.S = 10; c.cable = 'NYY 5x10'; r = satir();
  assert.notEqual(r.status, 'ok'); assert.ok(r.notes.some((n) => /b16-3p/.test(n)));
}));
