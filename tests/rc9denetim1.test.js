// rc.9 birleştirme denetimi: zincirle alınan Ik3 üst sınırı, nokta dosyasında belirsiz ilk sütun, başka sekmedeki sayfa kilidi ve pafta,
// kayıt penceresinde vazgeçilen IFC
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CadDocument } from '../src/document.js';
import { setHost } from '../src/ext-api.js';
import { computeProject, newPanel, panelStatus } from '../src/panel.js';
import { icnStatus, ik3Offer } from '../src/rules/panel-level.js';
import { dimensionProject } from '../src/net/dimension.js';
import { panelTotals } from '../src/agent/tools/elec-panel.js';
import { shortCircuitCalc } from '../src/agent/tools/elec-sc.js';
import { ratingCheck } from '../src/cabinet.js';
import { importPoints } from '../src/pdfimport.js';
import { decimalJudge } from '../src/pv/numgroup.js';
import * as P from '../src/plc.js';
import * as G from '../src/plc/pages.js';
import * as S from '../src/schemgen.js';
import { saveAlarmRules } from '../src/ext/plcpages.js';
import '../src/ext/refdes.js';
import { runExport } from '../src/ext/ifcout.js';
import { fixtureDoc, fixtureProject } from './ifcout-fixture.js';

// ---------------------------------------------------------------- Ik3 üst sınırı
const row = () => ({ no: '1', kind: 'priz', phase: 'L1', P: 2, cos: 1, L: 10, S: 2.5, cable: 'NYM 3x2,5', curve: 'B', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A' });
const pano = (name, parent, o = {}) => ({ ...newPanel(), name, parent, Ze: 0.35, Icn: 6, feeder: { cable: 'NYY 5x16', S: 16, L: 15, mat: 'Cu' }, circuits: [row()], ...o });
const zincir = () => [pano('A', '', { Ik3: 4 }), pano('B', 'A', { Ik3: 4, Ik3Up: 4 }), pano('C', 'B', { Ik3: 4, Ik3Up: 4 })];

test('üst sınır iki kademe alınmışsa en üstteki pano büyüyünce alttaki de "uygun" kalmaz', () => {
  const L = zincir(), [a, b, c] = L, ok = () => { const m = computeProject(L, null); return L.map((p) => icnStatus(p, m.get(p.name)).ok); };
  assert.deepEqual(ok(), [true, true, true]);
  a.Ik3 = 10;
  assert.deepEqual(ok(), [false, null, null]);
  const m = computeProject(L, null), r = m.get('C');
  assert.equal(r.Ik3, null); assert.notEqual(panelStatus(c, r).status, 'ok'); assert.equal(ik3Offer(b, L, m), 10); assert.equal(ik3Offer(c, L, m), null, 'önce B yenilenir');
  b.parent = 'yok'; a.Ik3 = 4; assert.deepEqual(ok(), [true, null, null], 'zincir kopunca da');
});

test('eskiyen üst sınır seçicilik, boyutlandırma ve asistanda da kullanılmaz', () => {
  const L = zincir(), c = L[2]; L[0].Ik3 = 10;
  const m = computeProject(L, null), r = m.get('C');
  assert.notEqual(r.mainSel?.level, 'tam'); assert.ok(!(r.mainSel?.Ik > 0) || r.mainSel.ikLow, 'eski değer kesin akım sayılmaz');
  const q = panelTotals(c, r); assert.equal(q.Ik3_kA, null); assert.equal(q.icn_ok, null);
  const sc = shortCircuitCalc({ list: L, source: null, ext: {} }, {}), n = (sc.rows || sc.nodes || []).find((x) => x.node === 'C');
  assert.ok(n); assert.ok(n.icn_ok !== true);
  const D = dimensionProject({ list: L, source: null, ext: {} }, { settings: { scope: 'all' } });
  assert.ok(!JSON.stringify(D.rows.filter((x) => x.panel === 'C')).includes('"IkmaxStart":4000'));
});

test('üst sınır pano dayanımını (Icw) aşıyorsa kesin uygunsuzluk yazılmaz', () => {
  const pn = pano('TP', 'A'), rt = { Icw: 3 };
  assert.equal(ratingCheck(pn, { Ik3: 4, rows: [], main: 40 }, rt).okIcw, false);
  const R = ratingCheck(pn, { Ik3: 4, ik3Upper: 'P', ik3UpFrom: 'A', rows: [], main: 40 }, rt);
  assert.equal(R.okIcw, null); assert.equal(R.okIpk, null); assert.ok(R.ikTop);
  assert.equal(ratingCheck(pn, { Ik3: 4, ik3Upper: 'P', rows: [], main: 40 }, { Icw: 6 }).okIcw, true);
});

// ---------------------------------------------------------------- nokta dosyası
const xyz = (r) => r.entities.filter((e) => e.type === 'POINT').map((e) => [e.position.x, e.position.y, e.position.z]);
test('COORDIN: numarasız tam sayılı "sağa;yukarı;kot" satırının ilk sayısı sessizce nokta numarası olmaz', () => {
  for (const s of ['612\t1382\t2500,4\n551\t1482\t2515,2\n369\t1432\t2528,4', '1274;900;2506.079\n1199;845;2511.890\n1235;607;2524.539', '449;528;28;bina\n581;254;26;agac\n463;328;23;yol']) {
    const r = importPoints(s); assert.equal(r.count, 0, s); assert.equal(r.bad, 3); assert.match(r.badRows[0].why, /nokta numarası mı koordinat mı/);
  }
  // kotu yazılmamış satır, ilk sütunun koordinat olduğunu gösterir
  assert.deepEqual(xyz(importPoints('678;657;1104\n875;794\n734;717;1121')), [[875, 794, 0]]);
  // belirsiz olmayan dosyalar eskisi gibi
  assert.deepEqual(xyz(importPoints('1;100;200\n2;150;260\n3;180;300')), [[100, 200, 0], [150, 260, 0], [180, 300, 0]]);
  assert.equal(importPoints('105;123,456;234,567\n101;125,401;236,100\n230;127,000;238,250').count, 3);
  assert.equal(importPoints('105;482000;4420000\n101;482010;4420010\n230;482020;4420020').count, 3);
  assert.deepEqual(xyz(importPoints('612;1382;2500;1\n551;1482;2515;2'))[0], [1382, 2500, 1]);
});

test('binlik virgüllü tam sayı ("1,413" yanında "978") ondalık okunmaz; yalnız virgüllü dosya okunur ve söylenir', () => {
  const r = importPoints('1\t1,413\t978\t127\n2\t1,297\t1,063\t127\n3\t1,319\t847\t117');
  assert.ok(!xyz(r).some(([x]) => x < 2)); assert.ok(r.bad >= 2);
  const q = importPoints('1;123,456;234,567\n2;125,401;236,100');
  assert.equal(q.count, 2); assert.match(q.note, /123,456/);
  assert.equal(decimalJudge([['482000,92', '4420000,10', '951,2']]).note, '');
});

// ---------------------------------------------------------------- başka sekmede yapılan iş
const plc = () => { let m = P.addStation(P.emptyModel?.() ?? P.normalizeModel(null), { name: 'S7' }); const s = m.stations[0].uid; for (const k of ['DI', 'DO', 'AI']) m = P.addCard(m, s, { kind: k, channels: 16 }); return m; };
const pafta = (name) => ({ name, tab: 99, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [] });

test('alarm kurallarını Model sekmesinde geri almak paftada sonradan konan kilidi kaldırmaz', () => {
  const md = new CadDocument(); md.vcPlc = plc(); G.generatePages(md, {});
  const A = md.layouts[0], kilit = () => md.vcPlcPages.pages.find((p) => p.name === A.name).locked;
  assert.ok(saveAlarmRules(md, [{ id: 'k1', match: 'TERMIK', text: 'x', cls: 'A', prio: 1 }]) !== undefined);
  const had = !!md.vcPlcPages.alarmRules; assert.ok(had);
  G.setPageLock(md, A, true); md.undo();
  assert.equal(md.vcPlcPages.alarmRules, undefined); assert.equal(kilit(), true);
  md.redo(); assert.ok(md.vcPlcPages.alarmRules); assert.equal(kilit(), true);
});

for (const [ad, uret, kur, durum] of [
  ['PLCSAYFA', (md, lead) => G.applyPages(md, G.planPages(md, {}), { lead }), (md) => { md.vcPlc = plc(); }, 'vcPlcPages'],
  ['SEMAURET', (md, lead) => S.generate(md, { circuits: [1, 2, 3, 4].map((n) => ({ panel: 'M', no: String(n), name: 'P' + n, load: 'motor', pKw: 4 })) }, { lead }), () => {}, 'vcSchemgen'],
]) test(`${ad}: üretim paftadan geri alınınca arada eklenen pafta ve sayfa özellikleri kalır`, () => {
  const md = new CadDocument(); md.layouts = [pafta('BENIM')]; kur(md);
  const pd = md.paperDoc(md.layouts[0]);
  const r = uret(md, pd); assert.equal(r.lead, pd); const n = md.layouts.length; assert.ok(n > 1 && md[durum]);
  const yeni = pafta('SONRADAN'); md.layouts.push(yeni); md.vcRefdes.sheets.SONRADAN = { pageNo: '77' };
  pd.undo();
  assert.deepEqual(md.layouts.map((L) => L.name), ['BENIM', 'SONRADAN']); assert.equal(md.vcRefdes.sheets.SONRADAN.pageNo, '77');
  pd.redo();
  assert.equal(md.layouts.length, n + 1); assert.ok(md.layouts.includes(yeni)); assert.ok(md.vcRefdes.sheets[md.layouts.find((L) => L !== yeni && L.name !== 'BENIM').name]);
  pd.undo(); md.layouts = md.layouts.filter((L) => L !== yeni); delete md.vcRefdes.sheets.SONRADAN; pd.redo();
  assert.equal(md.layouts.length, n);
});

test('yeniden üretimi geri almak yerinde kalan sayfanın sonradan konan kilidini kaldırmaz', () => {
  const md = new CadDocument(); let m = plc(); md.vcPlc = m; G.generatePages(md, {});
  const A = md.layouts[0]; G.setPageLock(md, A, true); md.vcPlc = P.removeCard(m, m.cards.at(-1).uid);
  const plan = G.planPages(md, { force: true }); assert.ok(plan.kept.length); G.applyPages(md, plan);
  const K = plan.kept[0].L, kilit = () => md.vcPlcPages.pages.find((p) => p.name === K.name).locked;
  G.setPageLock(md, K, false); assert.equal(kilit(), false);
  md.undo(); assert.equal(kilit(), false, 'kilit açma adımı paftanın yığınında duruyor');
});

// ---------------------------------------------------------------- kayıtta vazgeçme
test('IFCVER: kayıt penceresinde vazgeçilince başarı iletisi çıkmaz', async () => {
  for (const [ret, n] of [[null, 0], ['x.ifc', 1]]) {
    const doc = fixtureDoc(), msgs = [], H = { doc, modelDoc: doc, app: { fileName: 'a.vcad', message: (s) => msgs.push(s) }, project: () => fixtureProject(), unitMm: () => 1, toast: (s) => msgs.push(s), saveBlob: async () => ret, editor: { doc } };
    setHost(H); const b = await runExport({ H, ask: false }); assert.ok(b.check); assert.equal(msgs.length, n, msgs.join());
  }
  assert.match(readFileSync('src/ext/pvyield.js', 'utf8'), /if \(await H\.saveBlob\(`\$\{safeName\(last\.info\.systemName\)\}_saatlik\.csv`[^\n]+=== null\) return;/);
});

test('PLCGERIOKU adımının durumu: sonradan girilen alarm kuralı ve sayfa kilidi korunur, adımın kendi özetleri döner', () => {
  const s = (o) => ({ ...G.normalizeState(null), ...o }), p = (pid, hash, locked = false) => ({ pid, name: pid, pageNo: '', card: 'k', from: 0, to: 7, hash, locked });
  const out = G.keepLater(s({ pages: [p('a', 'h1'), p('b', 'h1')] }), s({ pages: [p('a', 'h2', true), p('b', 'h2')], alarmRules: [{ code: 'K' }] }), new Set(['a', 'b']));
  assert.deepEqual(out.pages.map((q) => [q.hash, q.locked]), [['h2', true], ['h1', false]]); assert.deepEqual(out.alarmRules, [{ code: 'K' }]);
  assert.equal(G.keepLater(undefined, undefined, new Set()), null);
});
