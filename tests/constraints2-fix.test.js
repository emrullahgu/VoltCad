// Kısıtlar 2 inceleme düzeltmeleri: AUTOCONSTRAIN gereksiz kısıt üretmez (bütçe yok), büyük ağlarda başarım
// (seyrek rank, seyrek LM adımı, PlaneGCS boyut sınırı / OOM hatırlama, bileşen teşhis önbelleği), yay ANG değeri, INSUNITS tablosu
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { translate } from '../src/geometry.js';
import { loadGcs, setGcsEnabled, solveSketch, gcsSizeLimit } from '../src/gcs-adapter.js';
import {
  autoConstrain, addConstraintsToDoc, diagnoseDoc, diagnose, workCopy, maxResidual, SparseRank, matrixRank, buildSketch,
  solve, lastSolveInfo, gcsParamLimit, validConstraint,
} from '../src/constraints.js';
import { setParam, getParamValue, unitFactorMm, validDimValue } from '../src/params.js';
import { parseValueInput } from '../src/ext/constraints2.js';
import { budget } from './_env.js';

await loadGcs();

const L = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 } });
const withEngine = (eng, fn) => { setGcsEnabled(eng === 'planegcs'); try { return fn(); } finally { setGcsEnabled(true); } };
/** N×N hücreli çizgi ızgarası (inceleme senaryosu); jit: uçlara eklenecek sapma */
function grid(N, jit = () => 0) {
  const out = [];
  const J = (x, y) => [x + jit(), y + jit()];
  for (let r = 0; r <= N; r++) for (let c = 0; c < N; c++) out.push(L(...J(c * 100, r * 100), ...J(c * 100 + 100, r * 100)));
  for (let c = 0; c <= N; c++) for (let r = 0; r < N; r++) out.push(L(...J(c * 100, r * 100), ...J(c * 100, r * 100 + 100)));
  return out;
}
function autoGrid(N, jit, opts = {}) {
  const doc = new CadDocument();
  const ids = doc.addEntities('x', grid(N, jit));
  const list = autoConstrain(new Map(ids.map((id) => [id, doc.items.get(id).e])), ids, [], opts);
  addConstraintsToDoc(doc, list, 'AUTOCONSTRAIN');
  return { doc, ids, list };
}
const count = (list, t) => list.filter((c) => c.type === t).length;
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

for (const eng of ['planegcs', 'yedek']) {
  test(`[${eng}] AUTOCONSTRAIN 3×3 ızgara: gereksiz kısıt yok (ilk sürüm 75 kısıttan 14'ünü gereksiz üretiyordu)`, () => withEngine(eng, () => {
    const { doc, list } = autoGrid(3);
    const d = diagnoseDoc(doc);
    assert.equal(d.redundant.size, 0, 'gereksiz');
    assert.equal(d.conflicting.size, 0, 'çelişkili');
    assert.equal(list.length, 61, 'sınırsız denetimle bulunan sayı');
    assert.equal(count(list, 'HOR'), 1); assert.equal(count(list, 'PERP'), 1);
    assert.equal(d.dof, 3, 'yalnız öteleme (2) + ölçek (1) serbest');
  }));

  test(`[${eng}] AUTOCONSTRAIN: eski 'checks' bütçesi sonuçları etkilemez (bütçe tükenince sınamasız kabul yok)`, () => withEngine(eng, () => {
    const { doc, list } = autoGrid(3, undefined, { checks: 1 });
    assert.equal(list.length, 61);
    assert.equal(diagnoseDoc(doc).redundant.size, 0);
  }));

  test(`[${eng}] AUTOCONSTRAIN sapmalı ızgara (tolerans içinde): gereksiz yok, yatay ve dik bulunur`, () => withEngine(eng, () => {
    seed = 7;
    const { doc, list } = autoGrid(3, () => (rnd() - 0.5) * 0.04);
    const d = diagnoseDoc(doc);
    assert.equal(d.redundant.size + d.conflicting.size, 0);
    assert.equal(count(list, 'HOR'), 1, 'sapmadan doğan sahte yön yatayı gereksiz göstermemeli');
    assert.equal(count(list, 'PERP'), 1);
    assert.equal(d.dof, 3);
    assert.ok(maxResidual(workCopy(doc), doc.constraints) < 1e-6);
  }));
}

test('AUTOCONSTRAIN 5×5 ızgara: gereksiz yok (ilk sürüm 203 kısıttan 50 gereksiz)', () => {
  const { doc, list } = autoGrid(5);
  const d = diagnoseDoc(doc);
  assert.equal(d.redundant.size + d.conflicting.size, 0);
  assert.equal(list.length, 153);
  assert.equal(d.dof, 3);
});

test('başarım: 10×10 ızgara (220 çizgi) AUTOCONSTRAIN + teşhis + bir çizgiyi taşıma saniyeler sürmez; gereksiz yok', () => {
  const t0 = performance.now();
  const { doc, ids, list } = autoGrid(10);
  const t1 = performance.now();
  const d = diagnoseDoc(doc);
  const t2 = performance.now();
  assert.equal(d.redundant.size + d.conflicting.size, 0, 'ilk sürüm 758 kısıttan 200 gereksiz');
  assert.ok(list.length > 500);
  doc.transformIds('Taşı', [ids[0]], translate(3, 7));
  const t3 = performance.now();
  assert.ok(doc.lastSolveError < 1e-6, `kalan hata ${doc.lastSolveError}`);
  assert.equal(lastSolveInfo.comps[0].used, 'yedek', 'büyük bileşen seyrek yedek çözücüyle');
  const d2 = diagnoseDoc(doc);
  const t4 = performance.now();
  assert.equal(d2.redundant.size + d2.conflicting.size, 0);
  // ilk sürüm: teşhis ~1 s, taşıma ~5 s (4× Aborted(OOM)); geniş sınırlar (yavaş CI)
  assert.ok(t1 - t0 < budget(8000), `AUTOCONSTRAIN ${t1 - t0} ms`);
  assert.ok(t2 - t1 < budget(1500), `teşhis ${t2 - t1} ms`);
  assert.ok(t3 - t2 < budget(4000), `taşıma ${t3 - t2} ms`);
  assert.ok(t4 - t3 < budget(1500), `teşhis ${t4 - t3} ms`);
});

test('başarım: AUTOCONSTRAIN ile 500 paralel çizgi; teşhis hızlı, ilgisiz çizgi taşınınca bileşen önbelleği kullanılır', () => {
  const doc = new CadDocument();
  const ids = doc.addEntities('x', Array.from({ length: 500 }, (_, i) => L(0, i * 10, 100, i * 10 + 50)));
  const [free] = doc.addEntities('y', [L(-50, -50, -40, -80)]);
  const list = autoConstrain(new Map(ids.map((id) => [id, doc.items.get(id).e])), ids, []);
  assert.equal(count(list, 'PAR'), 499);
  addConstraintsToDoc(doc, list);
  let sets = 0;
  const cache = new (class extends Map { set(k, v) { sets++; return super.set(k, v); } })();
  let t = performance.now();
  const d1 = diagnoseDoc(doc, [], { cache });
  assert.ok(performance.now() - t < budget(1500), `teşhis ${performance.now() - t} ms`);
  assert.equal(sets, 1);
  doc.transformIds('Taşı', [free], translate(3, 7));
  t = performance.now();
  const d2 = diagnoseDoc(doc, [], { cache });
  assert.ok(performance.now() - t < budget(500), `önbellekli teşhis ${performance.now() - t} ms`);
  assert.equal(sets, 1, 'değişmeyen bileşen yeniden teşhis edilmez');
  assert.equal(d2.dof, d1.dof);
  assert.equal(d2.status.size, d1.status.size);
  // kısıtlı çizgi değişince yeniden hesaplanır
  doc.transformIds('Taşı', [ids[3]], translate(0, 1));
  diagnoseDoc(doc, [], { cache });
  assert.equal(sets, 2);
});

test('teşhis önbelleği: sonuç kısıt nesnelerine doğru eşlenir (gereksiz kısıt)', () => {
  const ents = new Map([[1, L(0, 0, 10, 0)], [2, L(0, 5, 10, 5)], [3, L(0, 9, 10, 9)]]);
  const cons = [{ id: 1, type: 'PAR', a: { id: 1 }, b: { id: 2 } }, { id: 2, type: 'PAR', a: { id: 2 }, b: { id: 3 } }, { id: 3, type: 'PAR', a: { id: 1 }, b: { id: 3 } }];
  const cache = new Map();
  const d1 = diagnose(ents, cons, { cache });
  const cons2 = structuredClone(cons); // aynı imza, farklı nesneler
  const d2 = diagnose(ents, cons2, { cache });
  assert.ok(d1.redundant.has(cons[2]));
  assert.ok(d2.redundant.has(cons2[2]), 'önbellekten gelen sonuç yeni nesnelere eşlenir');
  assert.equal(d2.status.get(cons2[2]), 'redundant');
});

test('SparseRank: yoğun rank ile aynı sonucu verir; bağımlı satır reddedilir; belirsiz bölge tabana katılmaz', () => {
  let s = 3;
  const r = () => { s = (s * 48271) % 2147483647; return s / 2147483647; };
  for (let t = 0; t < 20; t++) {
    const m = 25, n = 18;
    const rows = Array.from({ length: m }, () => Array.from({ length: n }, () => (r() < 0.35 ? r() - 0.5 : 0)));
    rows.push(rows[0].map((v, j) => 2 * v - rows[1][j]));
    const sr = new SparseRank();
    for (const row of rows) sr.add(row.map((v, j) => [j, v]));
    assert.equal(sr.rank, matrixRank(rows));
  }
  const sr = new SparseRank();
  assert.equal(sr.add([[0, 1], [1, 1]]).independent, true);
  assert.equal(sr.add([[0, 2], [1, 2]]).independent, false);
  const amb = sr.add([[0, 1], [1, 1.001]], true, 0.1);
  assert.equal(amb.independent, true); assert.equal(amb.committed, false);
  assert.equal(sr.rank, 1);
});

test('PlaneGCS: belleği aşan taslak boyutu hatırlanır, yeniden denenmez; büyük bileşen yedek çözücüyle çözülür', () => {
  const ents = new Map(grid(2).map((e, i) => [i + 1, e]));
  const cons = autoConstrain(ents, [...ents.keys()], []);
  const sk = buildSketch(ents, cons);
  const before = gcsSizeLimit();
  try {
    gcsSizeLimit(10);
    const t = performance.now();
    const r = solveSketch(sk.prims, { apply: false });
    assert.equal(r.oom, true); assert.equal(r.ok, false);
    assert.ok(performance.now() - t < budget(50));
    // çözüm yine yapılır (yedek)
    ents.get(1).startPoint.x += 2;
    assert.ok(solve(ents, cons) < 1e-6);
    assert.equal(lastSolveInfo.comps[0].used, 'yedek');
  } finally { gcsSizeLimit(before === Infinity ? 0 : before); }
  const lim = gcsParamLimit();
  try {
    gcsParamLimit(8);
    ents.get(2).endPoint.y += 1;
    assert.ok(solve(ents, cons) < 1e-6);
    assert.equal(lastSolveInfo.comps[0].used, 'yedek', 'parametre sınırı üstü PlaneGCS denenmez');
  } finally { gcsParamLimit(lim); }
  ents.get(2).endPoint.y += 1;
  assert.ok(solve(ents, cons) < 1e-6);
  assert.notEqual(lastSolveInfo.comps[0].used, 'yedek', 'küçük bileşen PlaneGCS ile');
});

test('parametre: yay ANG değeri 0 < v < 360 olmalı (PARAMETERS / setparam reddeder, kısıt sessizce bozulmaz)', () => {
  const doc = new CadDocument();
  const [arc] = doc.addEntities('x', [{ type: 'ARC', layer: '0', center: { x: 0, y: 0 }, radius: 10, startAngle: 0, endAngle: 1 }]);
  const c = doc.addConstraint({ type: 'ANG', a: { id: arc }, value: 57, name: 'ang1' }) || doc.constraints.at(-1);
  assert.throws(() => setParam(doc, 'ang1', '-10'), /yay açısı/);
  assert.throws(() => setParam(doc, 'ang1', '0'), /geçersiz değer/);
  assert.throws(() => setParam(doc, 'ang1', '360'), /geçersiz değer/);
  assert.equal(doc.constraints[0].value, 57, 'değer değişmedi');
  assert.ok(validConstraint(new Map([[arc, doc.items.get(arc).e]]), doc.constraints[0]));
  setParam(doc, 'ang1', '90');
  assert.equal(doc.constraints[0].value, 90);
  assert.equal(diagnoseDoc(doc).status.get(doc.constraints[0]) !== 'broken', true);
  // çizgi–çizgi açısı negatif olabilir; yay açısı olamaz
  assert.equal(validDimValue('ANG', -10, { type: 'ANG', a: { id: 1 }, b: { id: 2 } }), true);
  assert.equal(validDimValue('ANG', -10, { type: 'ANG', a: { id: 1 } }), false);
  assert.equal(validDimValue('ANG', -10), true, 'biçim bilinmiyorsa eski aralık');
  assert.throws(() => parseValueInput(doc, 'ANG', '-10', { type: 'ANG', a: { id: arc } }), /Geçersiz/);
  assert.deepEqual(parseValueInput(doc, 'ANG', '-10', { type: 'ANG', a: { id: 1 }, b: { id: 2 } }), { value: -10 });
  void c;
});

test('INSUNITS → mm: 11–24 kodları (ångström … ABD ölçme mili)', () => {
  const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.abs(b);
  assert.equal(unitFactorMm(11), 1e-7);
  assert.equal(unitFactorMm(12), 1e-6);
  assert.equal(unitFactorMm(15), 1e4);
  assert.equal(unitFactorMm(16), 1e5);
  assert.equal(unitFactorMm(17), 1e12);
  assert.ok(near(unitFactorMm(18), 1.495978707e14));
  assert.ok(near(unitFactorMm(19), 9.4607304725808e18));
  assert.ok(near(unitFactorMm(20), 3.0856775814913673e19));
  assert.ok(near(unitFactorMm(21), 304.8006096012192));
  assert.ok(near(unitFactorMm(22), 25.4000508001016));
  assert.ok(near(unitFactorMm(23), 914.4018288036576));
  assert.ok(near(unitFactorMm(24), 1609347.2186944373));
  assert.equal(unitFactorMm(99), 1, 'bilinmeyen kod: mm');
  const doc = new CadDocument();
  doc.units = 15; // dekametre
  setParam(doc, 'w', '10mm');
  assert.ok(Math.abs(getParamValue(doc, 'w') - 0.001) < 1e-15, String(getParamValue(doc, 'w')));
  doc.units = 12; // nanometre
  setParam(doc, 'w', '1mm');
  assert.ok(Math.abs(getParamValue(doc, 'w') - 1e6) < 1e-6);
});
