// Tam denetim 15'in bağımsız sınaması: hücre içi birimler, kutup metni, sigorta buşonu, ayarlı MCCB, yedek satır, akü ve ark iletileri, eski bloklaştırma.
// Beklenen değerler elle hesaplandı (hesap ilgili satırın yanında).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, registry, openTab, settle } from './_diyalog.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { explodeEntity } from '../src/modify.js';
import { newPanel, computeProject, rowIssues, rowStatus, panelStatus } from '../src/panel.js';
import * as SEL from '../src/selectivity.js';
import * as IMP from '../src/catalog-import.js';
import * as CAT from '../src/catalog.js';
import * as D from '../src/demand.js';
import { defaultState, runBattery, runShortCircuit } from '../src/dc/study.js';
import { symbolPts } from '../src/electrical.js';
import '../src/ext/blockify.js';

const imp = (text) => IMP.mapRows(IMP.readCatalogFile('liste.csv', text).rows, { delimiter: ';' });
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `beklenen ${b}, bulunan ${a}`);
const row = (o) => ({ no: '1', desc: 'D', kind: 'diger', phase: '3F', P: 4, cos: 1, L: 10, cable: 'NYY 5x4', S: 4, curve: 'B', In: 16, ...o });
const pano = (...circuits) => Object.assign(newPanel(), { name: 'TP-1', ks: 1, Ze: 0.1, Ik3: 4, mainIn: 32, circuits, feeder: { cable: 'NYY 5x10', S: 10, L: 5, mat: 'Cu' } });
const rec = (id, kind, electrical, trip) => ({ id, kind, description: id, electrical, ...(trip ? { trip } : {}) });
const withCat = (list, fn) => { const m = new Map(list.map((r) => [r.id, r])), off = SEL.setDeviceCatalog((id) => m.get(id) || null); try { return fn(); } finally { off(); } };
const calc = (pn) => { const res = computeProject([pn]).get(pn.name), r = res.rows[0]; return { res, r, st: rowStatus(pn, r), recs: rowIssues(pn, r).filter((i) => i.kind === 'rec').map((i) => i.text) }; };
const el = (head, cell) => (/^I/.test(head) && !/^In/.test(head)
  ? imp(`Tür;Açıklama;In;${head}\nRCD;X;40;${cell}\n`)
  : imp(`Tür;Açıklama;Eğri;Icn;${head === 'Kutup' ? 'In;Kutup' : `Kutup;${head}`}\nMCB;X;C;6;${head === 'Kutup' ? `16;${cell}` : `3;${cell}`}\n`)).records[0]?.electrical || {};

test('liste hücresinde birim sayının yanındadır: "30 mA Tip A" 30 mA\'dir, 30 A değil', () => {
  for (const c of ['30 mA', '30 mA Tip A', '30 mA, A', '30mA/A', '30 mA G', '30']) assert.deepEqual(el('IΔn (mA)', c).IdN_mA, [30], c);
  assert.deepEqual(el('IΔn (mA)', '0,03 A').IdN_mA, [30]);
  for (const c of ['16 C', '16A C', '16 A Tip C']) assert.deepEqual(el('In (A)', c).In, [16], c);
  assert.deepEqual(el('In (A)', '0,5 kA').In, [500]);
});

test('kutup metni: 1P+N 2, 3P+N 4 kutuptur (içe aktarma ve kayıt düzeltme aynı)', () => {
  for (const [s, n] of [['1P+N', 2], ['3P+N', 4], ['1P', 1], ['3P', 3], ['4', 4]]) {
    assert.equal(el('Kutup', s).poles, n, s);
    assert.equal(CAT.normalizeRecord({ id: 'a', kind: 'MCB', description: 'a', electrical: { In: [16], poles: s } }).electrical.poles, n, s);
  }
});

test('Ağırlık (gr) ve Güç (kVA) sütunları okunur', () => {
  const r = imp('Tür;Açıklama;Güç (kVA);uk;Ağırlık (gr)\nTRANSFORMER;T1;400;4;1500\n');
  const s = JSON.stringify(r.records[0]);
  assert.match(s, /"Sr_kVA":400/); assert.match(s, /1\.5\b/); assert.doesNotMatch(s, /P_W/);
});

test('3 fazlı devrede tek kutuplu sigorta buşonu kutup hatası vermez; tek kutuplu MCB verir', () => withCat([rec('nh', 'FUSE', { In: [16], Icu_kA: 100, poles: 1 }), rec('m1', 'MCB', { In: [16], Icn_kA: 6, poles: 1 }, { kind: 'MCB', params: { curve: 'B' } })], () => {
  assert.deepEqual(calc(pano(row({ catalogId: 'nh' }))).recs, []);
  assert.equal(calc(pano(row({ catalogId: 'm1' }))).st, 'bad');
}));

test('ayarlı MCCB: kayıt gövde akımını (160 A), satır ayarı (125 A) yazar; Ir aralığı dışı ayar kullanılmaz', () => withCat([rec('mc', 'MCCB', { In: [160], Icu_kA: 36, poles: 3 }, { kind: 'MCCB', params: { Ir: [0.7, 1], Ii_x: 10 } })], () => {
  const buyuk = { P: 60, cable: 'NYY 4x50', S: 50, catalogId: 'mc' };
  let q = calc(pano(row({ ...buyuk, In: 125 })));
  assert.deepEqual(q.recs, []); assert.equal(q.st, 'ok'); assert.equal(q.r.IrUsed, 125);
  q = calc(pano(row({ ...buyuk, P: 40, In: 100 }))); // 0,7 · 160 = 112 A > 100 A
  assert.equal(q.recs.length, 1); assert.equal(q.st, 'unchecked');
  const pn = pano(row({ In: 16 })); pn.mainKind = 'MCCB'; pn.mainIn = 125; pn.mainCatalogId = 'mc'; pn.feeder = { cable: 'NYY 4x50', S: 50, L: 5, mat: 'Cu' };
  const kod = () => panelStatus(pn, calc(pn).res).level.map((x) => x.code);
  assert.ok(!kod().includes('PNL.MAINREC'), kod().join()); pn.mainIn = 100; assert.ok(kod().includes('PNL.MAINREC'));
}));

test('"Yedek linye", "Rezerv" gibi boş satır trafo önerisini durdurmaz; "Yedek priz" durdurur ve ne yapılacağı yazılır', () => {
  const sum = (desc) => { const l = [pano(row({ P: 50, In: 160, S: 95, cable: 'NYY 4x95' }), row({ no: '2', desc, P: '' }))]; return D.loadSummary(l, computeProject(l), {}); };
  for (const d of ['Yedek', 'Yedek linye', 'Yedek-1', 'Rezerv', 'Boş', 'BOŞ']) assert.equal(D.transformerForDemand(sum(d)).Sr, 63, d); // 50 · 1,2 = 60 → 63 kVA
  const r = D.transformerForDemand(sum('Yedek priz'));
  assert.equal(r.ok, false); assert.match(r.errors[0], /açıklamasına Yedek yazın/);
});

test('akü: tablo sistemin bitiş gerilimine uymuyorsa Umin değeri söylenir, o değerle boyut çıkar', () => {
  const st = defaultState(), b = st.batt;
  b.table = [[1, 200], [60, 60], [120, 35]]; b.tableVend_V = 1.8; b.Cref_Ah = 100; b.sizes = [100, 200, 300];
  let R = runBattery(st); // 242/2,35 → 102 hücre; 187/102 = 1,833 V > 1,80 V
  assert.equal(R.batt.pick, null);
  const ipucu = R.issues.find((i) => /en çok Umin = /.test(i.text)); assert.match(ipucu.text, /102 hücreyle en çok Umin = 183\.6 V/); // 102 · 1,80
  b.Umin_V = 183.6; R = runBattery(st);
  assert.equal(R.batt.sinir, null); assert.ok(R.batt.pick > 0); assert.ok(!R.issues.some((i) => /en çok Umin = /.test(i.text)));
});

test('DC ark: eksik kaynakta alt sınırın yalnız girilen ark süresine ait olduğu yazılır; tam veride yazılmaz', () => {
  const st = defaultState();
  assert.ok(!runShortCircuit(st).issues.some((i) => i.code === 'DC.ARC.TIME'));
  st.sc.sources[0].Ri_mOhm = '';
  assert.equal(runShortCircuit(st).issues.filter((i) => i.code === 'DC.ARC.TIME').length, 1);
});

test('Bloklaştır: aramadan sonra taşınan nesnenin eski yerinde blok çizilmez', async () => {
  const doc = new CadDocument(), H = setup([], doc), said = []; H.app.message = (m) => said.push(String(m)); H.renderer.request = () => {};
  const T = new CadDocument(); ensureSymbolBlock(T, 'VC_PRIZ_TOPRAKLI');
  doc.addEntities('x', explodeEntity(T, { type: 'INSERT', layer: '0', colorIndex: 256, name: 'VC_PRIZ_TOPRAKLI', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0.3 }));
  const n0 = doc.items.size;
  registry.actions.blockifyall(H.editor); await openTab('blockify');
  const kay = (o) => JSON.parse(JSON.stringify(o), (k, v) => (v && !/extrusion|normal/i.test(k) && typeof v === 'object' && Number.isFinite(v.x) ? { ...v, x: v.x + 5000 } : v));
  doc.commit('TAŞI', [...doc.items].map(([id, it]) => ({ id, before: it.e, after: kay(it.e) }))); await settle();
  registry.actions.blockifyapply(H.editor);
  assert.equal(doc.items.size, n0, 'eski yerde blok çizildi');
  registry.actions.blockifyall(H.editor); registry.actions.blockifyapply(H.editor); // yeniden aranınca yeni yerinde
  const ins = [...doc.items.values()].map((i) => i.e).find((e) => e.type === 'INSERT');
  near(ins.insertionPoint.x, 5000, 1);
});

test('MINSERT noktaları: 30° dönük 3 × 2 dizinin köşesi elle hesapla aynı', () => {
  const p = symbolPts({ type: 'INSERT', insertionPoint: { x: 100, y: 200, z: 0 }, rotation: Math.PI / 6, columnCount: 3, rowCount: 2, columnSpacing: 1000, rowSpacing: 500 });
  assert.equal(p.length, 6); // en uzak: x = 100 + 2000·cos30 − 500·sin30, y = 200 + 2000·sin30 + 500·cos30
  assert.ok(p.some(([x, y]) => Math.abs(x - (100 + 1732.0508 - 250)) < 1e-3 && Math.abs(y - (200 + 1000 + 433.0127)) < 1e-3));
});
