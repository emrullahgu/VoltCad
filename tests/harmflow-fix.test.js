// Dalga 2e-4 inceleme düzeltmeleri (HARMONIKAG): AG PCC'de emisyon tahsisi reddi, kural paketi ↔ sekme tutarlılığı (ortak
// çalıştırıcı + önbellek), IEC TR 61000-3-6:2008 h = 2 OG planlama seviyesi, filtre türü değişiminde reaktör oranı, aynı düğümdeki
// kaynakların tek çözümde birleştirilmesi, TDD yükleme temeli (eşzamanlılık) uyumu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildNetModel } from '../src/net/model.js';
import { runHarmonicStudy } from '../src/net/harmflow.js';
import { alphaOf, emissionAllocation, planningLevel, getLimits } from '../src/net/harmlimits.js';
import { setFilterType, designFilter } from '../src/net/filters.js';
import { registerHarmonicSource, setHost } from '../src/ext-api.js';
import { computeHarmFlow } from '../src/ext/harmflow.js';
import { harmflowCtxStudy, harmflowFindings, HFLOW_CODES } from '../src/rules/harmflow.js';
import { createContext, evaluate } from '../src/rules.js';
import { CadDocument } from '../src/document.js';
import { buildingProject, buildingNet } from './netmodel-fixtures.js';

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≉ ${b}`);
const model = () => buildNetModel({ project: buildingProject(), net: buildingNet() });
const EXT = { byKind: { priz: '6p' }, filters: [{ bus: 'ADP-A', type: 'cap', Qeff: 50 }] };

function setup(ext = null) {
  const doc = new CadDocument();
  doc.net = buildingNet();
  const project = buildingProject();
  if (ext) project.ext = { harmflow: ext };
  const h = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null) });
  setHost({
    app: { message() {}, fileName: 'deneme.dxf' }, editor: { run() {} }, renderer: { request() {} },
    get doc() { return doc; }, get modelDoc() { return doc; }, h, $: () => ({ style: {} }), toast() {}, fmt: (v, d = 2) => (+v).toFixed(d),
    project: () => project, saveProject() {}, saveBlob: async () => {},
  });
  return { doc, project };
}

// ---------------------------------------------------------------- 1) AG PCC'de emisyon tahsisi
test('emisyon tahsisi: AG PCC (Un ≤ 1 kV) reddedilir, OG varsayılanına düşülmez', () => {
  const t = emissionAllocation({ orders: [5, 7, 11], Un: 400, Si: 0.5, St: 20 });
  assert.equal(t.lv, true);
  assert.equal(t.level, null);
  assert.equal(t.rows.length, 0);
  assert.match(t.errors[0], /OG\/YG PCC gerektirir/);
  // açıkça seviye verilse de AG'de uygulanmaz
  assert.equal(emissionAllocation({ orders: [5], Un: 400, Si: 0.5, St: 20, level: 'MV' }).lv, true);
  // OG PCC değişmez
  const mv = emissionAllocation({ orders: [5], Un: 34500, Si: 5, St: 50 });
  assert.equal(mv.level, 'MV');
  assert.ok(!mv.lv && mv.rows.length === 1);
});

test('emisyon tahsisi: bina örneğinde (AG PCC) HFLOW.EMIS hatası yerine "denetlenmedi" bilgisi', () => {
  const S = runHarmonicStudy({ M: model(), settings: { ...EXT, emission: { on: true, Si: 0.5, St: 20 } } });
  assert.equal(S.pcc.Un, 400);
  assert.equal(S.emission.lv, true);
  assert.equal(S.emission.rows.length, 0);
  assert.ok(!S.issues.some((i) => i.code === 'emission'), 'AG PCC\'de aşım bulgusu üretilmemeli');
  const lv = S.issues.find((i) => i.code === 'emisLv');
  assert.ok(lv && lv.severity === 'warn');
  const F = harmflowFindings(S);
  assert.ok(F.some((f) => f.code === 'HFLOW.EMISLV' && f.severity === 'unchecked'));
  assert.ok(!F.some((f) => f.code === 'HFLOW.EMIS'));
  assert.ok(HFLOW_CODES['HFLOW.EMIS'].clause.includes('8.2'), 'aşama 2 madde numarası');
});

// ---------------------------------------------------------------- 3) planlama seviyesi h = 2 (2008 baskısı)
test('IEC TR 61000-3-6:2008 gösterge planlama seviyesi h = 2: OG %1,8, YG %1,4', () => {
  const iec = getLimits('iec61000-3-6-planlama', { kind: 'iec61000-3-6' });
  assert.equal(planningLevel(iec, 'MV', 2), 1.8);
  assert.equal(planningLevel(iec, 'HV', 2), 1.4);
});

// ---------------------------------------------------------------- 4) filtre türü değişimi
test('filtre türü değişimi: reaktörlü kademeye geçişte p tamamlanır, tasarım geçerli olur', () => {
  const x = { bus: 'ADP-A', type: 'cap', Qeff: 50 };
  assert.ok(!designFilter({ ...x, type: 'detuned', U: 400, f1: 50 }).ok, 'p yokken tasarım hatası (eski durum)');
  setFilterType(x, 'detuned');
  assert.equal(x.type, 'detuned');
  assert.equal(x.p, 7);
  assert.ok(designFilter({ ...x, U: 400, f1: 50 }).ok);
  // var olan p korunur; tek ayarlıya geçişte hn ve q tamamlanır
  const y = { type: 'cap', p: 14 };
  setFilterType(y, 'detuned');
  assert.equal(y.p, 14);
  setFilterType(y, 'tuned');
  assert.equal(y.hn, 4.7);
  assert.equal(y.q, 40);
  assert.equal(setFilterType({}, 'bilinmeyen').type, 'detuned');
  // çalışmada filtre düşmez
  const f = { bus: 'ADP-A', type: 'cap', Qeff: 50 };
  setFilterType(f, 'detuned');
  const S = runHarmonicStudy({ M: model(), settings: { byKind: { priz: '6p' }, filters: [f] }, scan: false });
  assert.equal(S.caps.length, 1);
  assert.equal(S.caps[0].F.type, 'detuned');
});

// ---------------------------------------------------------------- 5) aynı düğümdeki kaynaklar: tek çözüm, özdeş sonuç
test('aynı düğümdeki enjeksiyonlar tek çözümde birleştirilir (aritmetik ve IEC yasası özdeş)', () => {
  const M = model();
  const run = (law, inj) => runHarmonicStudy({ M, settings: { law, byKind: {}, inj, useLf: false }, lf: false, scan: false });
  const one = run('arith', [{ bus: 'ADP-B', I1: 15, spec: '6p' }]);
  const two = run('arith', [{ bus: 'ADP-B', I1: 10, spec: '6p' }, { bus: 'ADP-B', I1: 5, spec: '6p' }]);
  assert.equal(two.R.solves, one.R.solves, 'düğüm başına tek çözüm');
  for (const b of one.buses) for (const h of one.orders) near(two.buses.find((x) => x.id === b.id).pct[h], b.pct[h]);
  // IEC: (Σ|katkı|^α)^(1/α) — tek kaynağın V'si doğrusal ölçeklenir: V(10, 5) = V(5)·(2^α + 1)^(1/α)
  const five = run('iec', [{ bus: 'ADP-B', I1: 5, spec: '6p' }]);
  const mix = run('iec', [{ bus: 'ADP-B', I1: 10, spec: '6p' }, { bus: 'ADP-B', I1: 5, spec: '6p' }]);
  for (const b of five.buses) for (const h of five.orders) {
    const a = alphaOf(h);
    near(mix.buses.find((x) => x.id === b.id).pct[h], b.pct[h] * (2 ** a + 1) ** (1 / a), 1e-7);
  }
});

// ---------------------------------------------------------------- 6) TDD yükleme temeli
test('TDD: IL yük akışından (ks) geldiğinde harmonik akımları aynı temele indirgenir; kullanıcı IL ölçeklenmez', () => {
  const S = runHarmonicStudy({ M: model(), settings: EXT, scan: false });
  const p = S.pcc;
  assert.equal(p.ILsrc, 'lf');
  assert.ok(p.IL < p.I1, 'eşzamanlılık: IL < bağlı yük temel akımı');
  near(p.kd, p.IL / p.I1);
  near(p.TDD, (p.kd * p.Ihrms / p.IL) * 100);
  near(p.TDD, p.THDi, 1e-9); // kd = IL/I1 → TDD = Ih/I1bağlı
  for (const r of p.rows) near(r.pctIL ?? 0, ((p.kd * r.I) / p.IL) * 100);
  const U = runHarmonicStudy({ M: model(), settings: { ...EXT, IL: 20 }, scan: false });
  assert.equal(U.pcc.ILsrc, 'user');
  assert.equal(U.pcc.kd, 1);
  near(U.pcc.TDD, (U.pcc.Ihrms / 20) * 100);
});

// ---------------------------------------------------------------- 2) kural paketi ↔ sekme tutarlılığı + bağlamlar arası önbellek
test('kural paketi sekmeyle aynı çalıştırıcıyı kullanır: HARMONIK "ext" spektrumu bulgulara girer, bağlamlar tek hesabı paylaşır', () => {
  const off = registerHarmonicSource(() => [{ key: 'C:ADP-A/1', label: 'Ölçüm (örnek)', THDi: 100, spectrum: { 5: 80, 7: 60, 11: 30, 13: 20 } }], 'zz-olcum');
  try {
    const { doc, project } = setup({ loads: { 'C:ADP-A/1': { spec: 'ext' } }, IL: 2 });
    const tab = computeHarmFlow().S;
    assert.ok(tab.hnet.injections.length >= 1, 'sekme: ext spektrumu enjeksiyon üretir');
    const c1 = createContext({ doc, project }), c2 = createContext({ doc, project });
    const S1 = harmflowCtxStudy(c1), S2 = harmflowCtxStudy(c2);
    assert.equal(S1, tab, 'kural çalışması sekmeyle aynı (önbellek)');
    assert.equal(S2, S1, 'bağlamlar arası tek hesap');
    assert.ok(!S1.issues.some((i) => i.code === 'noInjection'));
    const res = evaluate(createContext({ doc, project }), { packs: ['harmflow'] });
    const codes = new Set(res.findings.map((f) => f.code));
    assert.ok(codes.has('HFLOW.TDD'), [...codes].join(','));
  } finally { off(); }
});
