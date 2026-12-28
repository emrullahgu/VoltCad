// BOYUTLANDIR otomatik kesmeyi PANO ile aynı kaynak bilgisine dayandırır: girilen Ze kaynaksız kısa devre hesabına ezilmez,
// kaynak bilgisi yoksa "uygun" yazılmaz, ağ hesabı ile girilen Ze uyuşmazsa büyük empedans kazanır ve bu yazılır.
// Yalnız yedek devreli pano, hat boyu girilmiş olsa da "tümü sağlanıyor" cümlesini almaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHost } from '../src/ext-api.js';
import '../src/ext/sc2.js';
import '../src/ext/loadflow.js';
import { runDimension } from '../src/ext/dimension.js';
import { dimensionCsv } from '../src/net/dimension.js';
import { evaluate } from '../src/rules.js';
import { CadDocument } from '../src/document.js';
import { newPanel, exampleCircuits, computeProject, panelStatus, panelCsv, rowStatus } from '../src/panel.js';
import { auditInstallation } from '../src/autocircuit.js';
import { electricalReport } from '../src/elreport.js';
import { buildNetModel } from '../src/net/model.js';
import { scanFaults } from '../src/net/faultsim.js';
import { scAnalyze } from '../src/net/shortcircuit.js';
import { runArcStudy } from '../src/arcflash/study.js';

const TRAFO = { SkQ: 500, Sr: 1000, uk: 6, Pk: 10.5, Ur: 400, c: 1.1 };
/** Deneme panosu: O3 motor devresi D40, KAK yok */
function kur(o = {}, source = null) {
  const pn = Object.assign(newPanel(), { name: 'TP-1', supply: 'sayac' }, o);
  pn.feeder = { cable: 'NYY 5x16', L: 10, S: 16, mat: 'Cu', ...o.feeder };
  pn.circuits = [{ no: 'O3', desc: 'Makine', kind: 'motor', eta: 0.9, kst: 6, phase: '3F', P: 11, cos: 0.85, L: 20, cable: 'NYM 5x10', S: 10, curve: 'D', In: 40, rcd: false, ...o.devre }];
  const project = { list: [pn], cur: 0, source, ext: {} }, doc = new CadDocument();
  setHost({ app: { message() {} }, editor: { run() {} }, renderer: { request() {} }, doc, modelDoc: doc, toast() {}, project: () => project, saveProject() {} });
  const R = runDimension(), P = computeProject([pn], source).get('TP-1');
  return { pn, project, doc, R, r: R.rows[0], c: R.rows[0].criteria, P, p: P.rows[0] };
}

test('kaynak yok, panoda Ze var: PANO uygun değilse BOYUTLANDIR de uygun değil (0,5 ve 0,1 Ω)', () => {
  for (const [Ze, L, V] of [[0.5, 10, 434], [0.1, 52, 257]]) {
    const { pn, r, c, p, R } = kur({ Ze, devre: { L, sizeLock: true } });
    assert.equal(p.loop.ok, false); assert.ok(Math.abs(p.loop.Zs * p.loop.Ia - V) < 8, String(p.loop.Zs * p.loop.Ia));
    assert.equal(rowStatus(pn, p), 'bad');
    assert.equal(c.c3.status, 'bad'); assert.equal(r.status, 'bad');
    assert.ok(Math.abs(c.c3.Zs - p.loop.Zs) < 1e-6);
    assert.equal(R.sc, null, 'kaynaksız kısa devre hesabı "Ik kaynağı" diye gösterilmez');
    assert.ok(!R.issues.some((i) => i.code === 'zeMismatch'));
  }
});

test('kaynak bilgisi hiç yok: otomatik kesme ve ısıl dayanım "kontrol edilemedi", KAK ile de "uygun" değil', () => {
  for (const devre of [{}, { rcd: true, rcdIdn: 30, rcdType: 'A' }]) {
    const { c, r, p } = kur({ Ze: '', devre });
    assert.equal(p.loopMiss, 'Ze');
    assert.equal(c.c3.status, 'unchecked'); assert.match(c.c3.lines.join(' '), /kaynak \/ trafo verisi ya da geçerli pano Ze/);
    assert.equal(c.c2.status, 'unchecked'); assert.equal(r.status, 'unchecked');
  }
});

test('geçersiz Ze (0): kaynak tanımlı olsa da PANO gibi denetlenemedi', () => {
  const { c, p } = kur({ Ze: 0 }, TRAFO);
  assert.equal(p.loopMiss, 'Ze'); assert.equal(c.c3.status, 'unchecked');
});

test('hesaplanan ağ ile girilen Ze: büyük empedans kazanır, uyuşmazlık yazılır', () => {
  const ag = kur({ Ze: '' }, TRAFO), Zag = 0.9 * 230 / ag.r.Ik1minBus;
  assert.ok(ag.R.sc); assert.ok(!ag.R.issues.some((i) => i.code === 'zeMismatch'));
  const b = kur({ Ze: 0.5 }, TRAFO);
  assert.equal(b.c.c3.status, 'bad'); assert.ok(b.c.c3.Zs >= 0.5);
  const m = b.R.issues.find((i) => i.code === 'zeMismatch'); assert.ok(m); assert.match(m.text, /TP-1.*0,5 Ω/);
  assert.ok(b.r.notes.includes(m.text)); assert.match(dimensionCsv(b.R), /uyuşmuyor/);
  const k = kur({ Ze: 0.001 }, TRAFO); // girilen değer hesaptan küçük: ağ değeri
  assert.ok(Math.abs(0.9 * 230 / k.r.Ik1minBus - Zag) < 1e-9); assert.ok(k.R.issues.some((i) => i.code === 'zeMismatch'));
});

test('girilen Ik3 ağ hesabından büyükse ısıl denetim onu kullanır; kaynaksız ağ değeri Ik3 yerine geçmez', () => {
  assert.equal(kur({ Ik3: 60 }, TRAFO).r.IkmaxStart, 60000);
  assert.equal(kur({ Ik3: 3, Ze: 0.5 }).r.IkmaxStart, 3000);
});

test('ONKONTROL kural paketi ve ARIZASIM PANO ile çelişmez', () => {
  const { project, doc } = kur({ Ze: 0.5 });
  const F = evaluate({ doc, project }).findings || evaluate({ doc, project });
  assert.ok(F.some((f) => f.code === 'DIM.C3' && /O3/.test(f.message)));
  const S = scanFaults(buildNetModel({ project }), { project });
  assert.ok(S.rows.length);
  // Ik1 min girilen Ze'den bulunur (kontrol edilir); en büyük akım kaynak verisi olmadan bilinmez: satır hiçbir zaman "seçici" sayılmaz
  for (const x of S.rows) { const m = x.cases.find((k) => k.kase === 'Ik3max'); assert.notEqual(m.selective, true); assert.notEqual(m.cleared, true); }
  assert.equal(S.rows.find((x) => x.name === 'TP-1/O3' || /O3/.test(x.node || x.label || '')).cases.find((k) => k.kase === 'Ik1min').selective, false);
});

test('yalnız yedek devreli pano: hat boyu 20 m iken de tümü sağlanıyor denmez', async () => {
  for (const L of [20, '']) {
    const pn = Object.assign(newPanel(), { name: 'P1', supply: 'sayac', Ze: 0.2, Ik3: 3, Icn: 6 });
    pn.feeder = { cable: 'NYY 5x16', L: 10, S: 16, mat: 'Cu' };
    pn.circuits = [{ ...exampleCircuits()[0], no: '1', desc: 'Yedek', P: 0, L }];
    assert.equal(panelStatus(pn, computeProject([pn]).get('P1')).status, 'spare', `L = ${L}`);
    assert.doesNotMatch(panelCsv(pn, [pn]), /Denetim: UYGUN/);
    assert.equal(auditInstallation(new CadDocument(), { list: [pn] }).scope.rows, 0);
    const s = [];
    class Belge { build() { return new Uint8Array(); } space() {} newPage() {} heading() {} para(x) { s.push(x); } kv() {} table() {} }
    await electricalReport([pn], {}, null, { Doc: Belge });
    assert.doesNotMatch(s.join('\n'), /sağlanmaktadır/); assert.match(s.join('\n'), /yapılmayan panolar: P1/);
  }
});

test('trafo girilmeden yazılan OG S"kQ kaynak verisi sayılmaz; ağ modelinde tanımlı AG bağlantısı sayılır', () => {
  for (const src of [{ SkQ: 500, Sr: '', uk: 6, Pk: 10.5, Ur: 400, c: 1.1 }, { SkQ: 500, Sr: '', uk: '', Pk: '', Ur: 400, c: 1.1 }]) {
    const { p, c, R } = kur({ Ze: '' }, src);
    assert.equal(p.loopMiss, 'Ze'); assert.equal(c.c3.status, 'unchecked'); assert.equal(R.sc, null);
  }
  const M = (net) => buildNetModel({ project: { list: [], source: { SkQ: 20, Sr: '', uk: '', Pk: '' } }, net }).nodes.get('SRC').mvOnly;
  assert.equal(M(null), true); assert.equal(M({ grid: { earthing: 'TN-S' } }), false);
});

test('üst panonun Ze değeri geçersizse tali pano da PANO gibi denetlenemez', () => {
  const { project } = kur({ Ze: 0 }, TRAFO);
  const b = { ...structuredClone(project.list[0]), name: 'TP-2', parent: 'TP-1', Ze: '' };
  project.list.push(b);
  assert.equal(computeProject(project.list, TRAFO).get('TP-2').rows[0].loopMiss, 'Ze');
  assert.equal(runDimension().rows.find((r) => r.pano === 'TP-2' && r.no === 'O3').criteria.c3.status, 'unchecked');
});

test('kaynaksız projede besleme hattı girilen Ze değerinden büyükse uyuşmazlık yazılır', () => {
  const { R, c } = kur({ Ze: 0.005, feeder: { L: 200 } });
  assert.equal(c.c3.status, 'bad'); assert.ok(R.issues.some((i) => i.code === 'zeMismatch'));
});

test('ark parlaması: kaynak verisi yoksa kablo sonundaki akımla sonuç üretilmez', () => {
  const { project } = kur({ Ze: 0.5 });
  const A = runArcStudy({ sc: scAnalyze(buildNetModel({ project })) });
  assert.ok(A.buses.length); assert.equal(A.rows.length, 0); assert.ok(A.issues.some((i) => i.code === 'ARC.INF'));
});
