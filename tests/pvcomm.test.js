// FV topraklama (src/pv/earthing.js) ve IEC 62446-1 devreye alma modeli (src/pv/commissioning.js), "pvcomm" kural paketi ve
// forms/pv/*.vform şablonları — saf mantık testleri. Veriler KURGUSALDIR (tests/pvstrings-fixtures.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  commissioningModel, expectedString, enumerateStrings, measurementCellTemp, isoLimit, normalizeComm, normalizeRiso, reportSources,
  CAT1_TESTS, DEFAULT_RISO, K_B, Q_E,
} from '../src/pv/commissioning.js';
import { analyzePvEarthing, bondRequirement, normalizeEarth, earthWorst, BOND_MIN } from '../src/pv/earthing.js';
import { checkDesign, moduleAt, cellTemps } from '../src/pv/strings.js';
import { PVC_CODES, projectCommItems, pvCommCtxFindings, PV_COMM_PACK } from '../src/rules/pvcomm.js';
import { parseVform, buildReport, reportsXlsx } from '../src/reports.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≉ ${b}`);
const mkDesign = (o = {}) => ({ id: 'fv-1', name: 'Çatı A', module: { ...MOD, cellsSeries: 54 * 2 }, inverter: { ...INV }, site: { ...SITE }, config: { ns: 18, np: 2, nInv: 1, mpptsUsed: 1 }, ...o });

test('string listesi: evirici × MPPT × paralel; kimlik E<i>.M<m>.S<k>', () => {
  const d = mkDesign({ config: { mppts: [{ ns: 18, np: 2 }, { ns: 16, np: 1 }], nInv: 2 } });
  const l = enumerateStrings(d);
  assert.equal(l.length, 6);
  assert.deepEqual(l.map((s) => s.id), ['E1.M1.S1', 'E1.M1.S2', 'E1.M2.S1', 'E2.M1.S1', 'E2.M1.S2', 'E2.M2.S1']);
  assert.equal(l[2].ns, 16);
  // boş MPPT girişi atlanır
  assert.equal(enumerateStrings(mkDesign({ config: { mppts: [{ ns: 18, np: 0 }, { ns: 18, np: 1 }], nInv: 1 } })).length, 1);
});

test('beklenen Voc(T): STRING modülüyle aynı (moduleAt, Voc,maks = Ns · Voc(Tmin))', () => {
  const d = mkDesign();
  const chk = checkDesign(d);
  // ölçüm sıcaklığı = STRING en düşük hücre sıcaklığı → STRING Voc,maks ile birebir
  const e = expectedString(d.module, 18, { Tmod: chk.limits.T.Tmin, G: 1000 });
  near(e.voc, 18 * chk.limits.vocTmin);
  const vocCheck = chk.checks.find((c) => c.code === 'PV.VOC.INV');
  near(e.voc, vocCheck.value);
  // herhangi bir sıcaklıkta: Ns · moduleAt(T).Voc (ışınım düzeltmesi kapalı ya da G = 1000)
  for (const T of [-15, 0, 25, 47.5, 70]) {
    near(expectedString(d.module, 18, { Tmod: T, irr: false, G: 800 }).voc, 18 * moduleAt(d.module, T).Voc);
    near(expectedString(d.module, 18, { Tmod: T }).voc, 18 * moduleAt(d.module, T).Voc);
  }
  // el hesabı: 49,5 · [1 − 0,0027 · (−15 − 25)] = 54,846 V/modül
  near(expectedString(d.module, 1, { Tmod: -15 }).voc, 49.5 * (1 + 0.0027 * 40), 1e-12);
});

test('hücre sıcaklığı: ölçülen modül sıcaklığı önce, yoksa STRING NOCT modeli (cellTemps)', () => {
  assert.equal(measurementCellTemp(MOD, { Tmod: 38, Tamb: 20, G: 800 }).T, 38);
  // Tamb + (NOCT − 20)·G/800 = 20 + 25 · 900/800
  near(measurementCellTemp(MOD, { Tamb: 20, G: 900 }).T, 20 + 25 * 900 / 800);
  near(measurementCellTemp(MOD, { Tamb: 20, G: 900 }).T, cellTemps(MOD, { TambMax: 20, G: 900 }).Tmax);
  // NOCT yoksa ortam + dTcellDefault (STRING ile aynı kabul)
  const m2 = { ...MOD, NOCT_C: undefined };
  near(measurementCellTemp(m2, { Tamb: 10, G: 1000 }).T, 40);
  assert.equal(measurementCellTemp(MOD, {}).T, 25);
});

test('beklenen Isc ve Voc ışınım düzeltmesi (tek diyot)', () => {
  const e = expectedString(MOD, 18, { Tmod: 45, G: 800, n: 1.2 }, {});
  near(e.isc, 10.25 * 0.8 * (1 + 0.0005 * 20));
  assert.equal(e.dVocG, 0, 'hücre sayısı yok → düzeltme yok');
  assert.ok(e.notes.some((n) => /hücre sayısı/.test(n)));
  const m = { ...MOD, cellsSeries: 54 };
  const e2 = expectedString(m, 18, { Tmod: 45, G: 800, n: 1.2 });
  const dv = 54 * 1.2 * (K_B * (45 + 273.15) / Q_E) * Math.log(0.8);
  near(e2.dVocG, dv);
  near(e2.voc, 18 * (moduleAt(m, 45).Voc + dv));
  assert.ok(e2.dVocG < 0, 'düşük ışınımda Voc düşer');
});

test('yalıtım sınırı: proje girdisi tablosu, sistem gerilimine göre satır', () => {
  assert.equal(isoLimit(DEFAULT_RISO, 100).testV, 250);
  assert.equal(isoLimit(DEFAULT_RISO, 500).testV, 500);
  assert.equal(isoLimit(DEFAULT_RISO, 987).testV, 1000);
  const user = { verified: true, source: 'proje', rows: [{ uMax: null, testV: 1500, min: 2 }, { uMax: 600, testV: 500, min: 1 }] };
  const n = normalizeRiso(user);
  assert.equal(n.verified, true);
  assert.equal(n.rows[0].uMax, 600, 'sıralanır');
  assert.equal(isoLimit(user, 900).min, 2);
  // bozuk tablo → varsayılan
  assert.equal(normalizeRiso({ rows: [{ testV: -1 }] }).rows.length, DEFAULT_RISO.rows.length);
});

test('devreye alma modeli: her string satırı, sapma > %5 → FV.TEST, yalıtım / kutup bulguları', () => {
  const d = mkDesign();
  const base = commissioningModel({ design: d, comm: { cond: { G: 900, Tamb: 22 } } });
  assert.equal(base.errors.length, 0);
  assert.equal(base.strings.length, 2);
  assert.equal(base.findings.length, 0);
  assert.ok(base.strings.every((r) => r.result === ''));
  const [r1, r2] = base.strings;
  const comm = { cond: { G: 900, Tamb: 22 }, rows: {
    'E1.M1.S1': { voc: r1.vocExp * 1.04, isc: r1.iscExp * 0.97, pol: 'ok', risoP: 40, risoN: 35, testV: 1000 },
    'E1.M1.S2': { voc: r2.vocExp * 0.93, isc: r2.iscExp * 1.061, pol: 'rev', risoP: 0.6, risoN: 50 },
  } };
  const m = commissioningModel({ design: d, comm });
  const [a, b] = m.strings;
  near(a.vocDev, 4, 1e-6);
  assert.equal(a.status.voc, true);
  assert.equal(a.result, 'uygun');
  assert.equal(b.status.voc, false);
  assert.equal(b.status.isc, false);
  assert.equal(b.result, 'uygun değil');
  const codes = m.findings.map((x) => x.code).sort();
  assert.deepEqual(codes, ['FV.TEST', 'FV.TEST', 'FV.TEST.FARK', 'FV.TEST.POL', 'FV.TEST.RISO']);
  assert.ok(m.findings.filter((x) => x.code === 'FV.TEST').every((x) => x.severity === 'warning' && x.data.string === 'E1.M1.S2'));
  assert.equal(m.ok, false);
  // tam %5 sınırda bulgu yok
  const edge = commissioningModel({ design: d, comm: { cond: { G: 900, Tamb: 22 }, rows: { 'E1.M1.S1': { voc: r1.vocExp * 1.05 } } } });
  assert.equal(edge.findings.length, 0);
  // tolerans proje girdisi
  const t3 = commissioningModel({ design: d, comm: { tol: 3, cond: { G: 900, Tamb: 22 }, rows: { 'E1.M1.S1': { voc: r1.vocExp * 1.04 } } } });
  assert.equal(t3.findings[0].code, 'FV.TEST');
  // test listesi
  assert.equal(m.tests.length, CAT1_TESTS.length);
  const t = Object.fromEntries(m.tests.map((x) => [x.id, x]));
  assert.equal(t['K1.VOC'].auto, 'fail');
  assert.equal(t['K1.RISO'].result, 'fail');
  assert.match(t['K1.VOC'].detail, /2 \/ 2 string, 1 uygun değil/);
  // eksik tasarım
  const bad = commissioningModel({ design: { id: 'x', module: {}, inverter: {} } });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.length);
});

test('ölçüm verisi kanonikleşir (virgüllü sayı, bilinmeyen alan, geçersiz kutup)', () => {
  const c = normalizeComm({ tol: '4,5', cond: { G: '850', Tamb: 'x' }, rows: { a: { voc: '701,2', pol: 'zzz', hack: 1 } }, meta: { tesis: ' GES ', bilinmeyen: 'x' } });
  assert.equal(c.tol, 4.5);
  assert.equal(c.cond.G, 850);
  assert.equal(c.cond.Tamb, null);
  assert.equal(c.rows.a.voc, 701.2);
  assert.equal(c.rows.a.pol, '');
  assert.equal(c.rows.a.hack, undefined);
  assert.deepEqual(c.meta, { tesis: 'GES' });
});

test('topraklama: sınıf I çerçeve bağlaması, YKS, kesit, FE, KAK, TT', () => {
  const d = mkDesign();
  const code = (r, k) => r.checks.find((x) => x.code === k);
  // sınıf I, bağlama yok → hata
  let r = analyzePvEarthing(d, {}, { moduleClass: 'I' }, { sit: { lps: false } });
  assert.equal(code(r, 'FV.TOPRAK.KORUMA').ok, false);
  assert.equal(r.ok, false);
  assert.equal(r.bond.required, true);
  // bağlı, 4 mm² Cu < 6 → kesit hatası; 6 mm² uygun
  r = analyzePvEarthing(d, {}, { moduleClass: 'I', frameBond: 'yes', bondS: 4 }, { sit: { lps: false } });
  assert.equal(code(r, 'FV.TOPRAK.KESIT').ok, false);
  r = analyzePvEarthing(d, {}, { moduleClass: 'I', frameBond: 'yes', bondS: 6 }, { sit: { lps: false } });
  assert.equal(code(r, 'FV.TOPRAK.KESIT').ok, true);
  // YKS var, ayırma sağlanmıyor → YKS bağlantısı gerekli, kesit yıldırım değeri (Cu 16)
  r = analyzePvEarthing(d, {}, { moduleClass: 'II', frameBond: 'yes', bondS: 10, bondLps: 'yes' }, { sit: { lps: true, sepOk: false } });
  assert.equal(code(r, 'FV.TOPRAK.YKS').ok, true);
  assert.equal(code(r, 'FV.TOPRAK.KESIT').ok, false);
  assert.match(code(r, 'FV.TOPRAK.KESIT').message, /16 mm²/);
  r = analyzePvEarthing(d, {}, { moduleClass: 'II' }, { sit: { lps: true, sepOk: false } });
  assert.equal(code(r, 'FV.TOPRAK.YKS').ok, false);
  assert.deepEqual(bondRequirement({ moduleClass: 'II', sit: { lps: true, sepOk: false } }, 'al'), { required: true, lightning: true, reasons: [bondRequirement({ moduleClass: 'II', sit: { lps: true, sepOk: false } }).reasons[0]], minS: BOND_MIN.al.lightning });
  // eksi kutup işlevsel topraklı, trafosuz evirici → FE hatası; yalıtım trafolu + sigorta → uygun
  r = analyzePvEarthing(d, { earthing: 'neg' }, { inverter: 'tl' }, { sit: { lps: false } });
  assert.equal(code(r, 'FV.TOPRAK.FE').ok, false);
  assert.equal(code(r, 'FV.TOPRAK.FECIHAZ').ok, false);
  r = analyzePvEarthing(d, { earthing: 'neg' }, { inverter: 'iso', feDevice: 'fuse' }, { sit: { lps: false } });
  assert.equal(code(r, 'FV.TOPRAK.FE').ok, true);
  assert.equal(code(r, 'FV.TOPRAK.FECIHAZ').ok, true);
  assert.equal(code(r, 'FV.TOPRAK.KAK'), undefined, 'yalıtım trafolu eviricide KAK denetimi yok');
  // yüzen dizi: yalıtım izleme bilinmiyor → denetlenmedi
  r = analyzePvEarthing(d, {}, {}, { sit: { lps: false } });
  assert.equal(code(r, 'FV.TOPRAK.IZOLE').ok, null);
  // trafosuz + A tipi KAK → uyarı
  r = analyzePvEarthing(d, {}, { rcd: 'A', isoMonitor: 'yes' }, { sit: { lps: false } });
  assert.equal(code(r, 'FV.TOPRAK.KAK').ok, false);
  assert.equal(earthWorst(r), 'warning');
  // TT: RA · IΔn ≤ 50 V
  r = analyzePvEarthing(d, { ac: { sys: 'TT' } }, { tt: { RA: 200, IdN: 0.3 } }, { sit: { lps: false } });
  assert.equal(code(r, 'FV.TOPRAK.TT').ok, false);
  r = analyzePvEarthing(d, { ac: { sys: 'TT' } }, { tt: { RA: 100, IdN: 0.3 } }, { sit: { lps: false } });
  assert.equal(code(r, 'FV.TOPRAK.TT').ok, true);
});

test('topraklama OG bağlantı: UTp proje topraklama yönteminden (earthlp); elle UTp önce gelir', () => {
  const d = mkDesign();
  const code = (r, k) => r.checks.find((x) => x.code === k);
  // yöntem seçilmemiş → varsayılan EN 50522 profili (doğrulanmamış eğri → FV.TOPRAK.VERI)
  const P = { ext: {} };
  let r = analyzePvEarthing(d, { ac: { connection: 'OG' } }, { mv: { IE: 50, ZE: 1, tf: 0.5 } }, { project: P, sit: { lps: false } });
  const u = code(r, 'FV.TOPRAK.UTP');
  assert.ok(r.utp, 'UTp çözüldü');
  if (r.utp.UTp != null) {
    assert.equal(u.ok, 50 <= r.utp.UTp ? null : false, 'doğrulanmamış eğriyle uygun denmez');
    assert.ok(code(r, 'FV.TOPRAK.VERI'), 'doğrulanmamış eğri uyarısı');
  } else assert.equal(u.ok, null);
  // elle UTp
  r = analyzePvEarthing(d, { ac: { connection: 'OG' } }, { mv: { IE: 100, ZE: 2, tf: 0.5, UTp: 150 } }, { project: { ext: { earthing: { method: 'manual' } } }, sit: { lps: false } });
  assert.equal(r.utp.source, 'manual');
  assert.equal(code(r, 'FV.TOPRAK.UTP').ok, false, 'UE = 200 V > 150 V, UT yok');
  r = analyzePvEarthing(d, { ac: { connection: 'OG' } }, { mv: { IE: 100, ZE: 2, tf: 0.5, UTp: 150, UT: 120 } }, { project: { ext: { earthing: { method: 'manual' } } }, sit: { lps: false } });
  assert.equal(code(r, 'FV.TOPRAK.UTP').ok, true, 'UT ≤ UTp');
});

test('ayar kanonikleşir; bilinmeyen değerler varsayılana döner', () => {
  const c = normalizeEarth({ moduleClass: 'X', frameBond: true, bondS: '-2', bondMat: 'au', tt: { RA: '12,5' } });
  assert.equal(c.moduleClass, 'II');
  assert.equal(c.frameBond, 'yes');
  assert.equal(c.bondS, null);
  assert.equal(c.bondMat, 'cu');
  assert.equal(c.tt.RA, 12.5);
  assert.equal(c.tt.UL, 50);
});

test('kural paketi: yalnız pvcomm kaydı olan tasarımlar; FV.TEST ve FV.TOPRAK bulguları', () => {
  const d = mkDesign();
  const r1 = commissioningModel({ design: d, comm: { cond: { G: 900, Tamb: 22 } } }).strings[0];
  const project = { ext: { pvstrings: { designs: [d, mkDesign({ id: 'fv-2' })] }, pvcomm: { items: {
    'fv-1': { comm: { cond: { G: 900, Tamb: 22 }, rows: { 'E1.M1.S1': { voc: r1.vocExp * 1.1 } } }, earth: { moduleClass: 'I' } },
  } } } };
  assert.equal(projectCommItems(project).length, 1);
  const out = pvCommCtxFindings({ project });
  const codes = new Set(out.map((x) => x.code));
  assert.ok(codes.has('FV.TEST'));
  assert.ok(codes.has('FV.TOPRAK.KORUMA'));
  assert.ok(out.every((x) => x.id && x.refs));
  for (const rule of PV_COMM_PACK.rules) assert.ok(PVC_CODES[rule.code]);
  const rule = PV_COMM_PACK.rules.find((x) => x.code === 'FV.TEST');
  assert.equal(rule.check(null, { project }).length, 1);
  assert.deepEqual(pvCommCtxFindings({ project: { ext: {} } }), []);
});

// ---------------- şablonlar ----------------
const FORM_DIR = new URL('../forms/pv/', import.meta.url);
const forms = () => fs.readdirSync(FORM_DIR).filter((n) => n.endsWith('.vform')).map((n) => [n, fs.readFileSync(new URL(n, FORM_DIR), 'utf8')]);

test('forms/pv/*.vform: geçerli şablonlar, kaynakları kayıtlı, sütun alanları satırlarda var', () => {
  const d = mkDesign();
  const earth = analyzePvEarthing(d, {}, { moduleClass: 'I', frameBond: 'yes', bondS: 6 }, { sit: { lps: false } });
  const model = commissioningModel({ design: d, comm: { cond: { G: 900, Tamb: 22 }, meta: { tesis: 'Deneme GES' } }, earth });
  const S = reportSources(() => ({ model, earth, design: d }));
  const list = forms();
  assert.equal(list.length, 4);
  for (const [n, text] of list) {
    const r = parseVform(text, { sources: S });
    assert.deepEqual(r.errors, [], n);
    assert.deepEqual(r.warnings, [], n);
    const rows = S[r.form.source].rows({});
    assert.ok(rows.length > 0, `${n}: satır yok`);
    for (const c of r.form.columns) assert.ok(rows.some((x) => Object.prototype.hasOwnProperty.call(x, c.field)), `${n}: ${c.field}`);
  }
});

test('form: her string bir satır; boş formda ölçüm sütunları boş, beklenen değer yazılı; XLSX', () => {
  const d = mkDesign({ config: { mppts: [{ ns: 18, np: 2 }, { ns: 17, np: 2 }], nInv: 2 } });
  const pre = commissioningModel({ design: d, comm: { cond: { G: 900, Tamb: 22 } } });
  const comm = { cond: { G: 900, Tamb: 22 }, rows: Object.fromEntries(pre.strings.map((r) => [r.id, { voc: r.vocExp * 0.99, isc: r.iscExp, pol: 'ok', risoP: 20, risoN: 20, testV: 1000 }])) };
  const model = commissioningModel({ design: d, comm });
  assert.equal(model.strings.length, 8);
  const [, text] = forms().find(([n]) => n === 'fv-string-olcum.vform');
  for (const blank of [false, true]) {
    const S = reportSources(() => ({ model, design: d, blank }));
    const form = parseVform(text, { sources: S }).form;
    const rep = buildReport(form, {}, { sources: S });
    const rows = rep.items.filter((x) => x.type === 'row');
    assert.equal(rows.length, model.strings.length, 'her string bir satır');
    assert.deepEqual(new Set(rows.map((x) => x.row.label)), new Set(model.strings.map((r) => r.id)));
    for (const it of rows) {
      assert.ok(it.row.vocExp > 0);
      if (blank) { assert.equal(it.row.vocMeas, ''); assert.equal(it.row.result, ''); } else { assert.ok(it.row.vocMeas > 0); assert.equal(it.row.result, 'uygun'); }
    }
    assert.equal(rep.items.filter((x) => x.type === 'group').length, 4, 'MPPT grupları');
  }
  // tüm şablonlar → XLSX (ZIP imzası)
  const S = reportSources(() => ({ model, design: d }));
  const reps = forms().map(([, t]) => buildReport(parseVform(t, { sources: S }).form, {}, { sources: S }));
  const bytes = reportsXlsx(reps, { title: 'FV' });
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
});
