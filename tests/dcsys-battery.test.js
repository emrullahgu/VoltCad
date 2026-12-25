// Akü boyutlandırma (IEEE 485 / IEEE 1115 görev çevrimi), KGK özerkliği (IEC 62040-3), havalandırma (IEC 62485-2),
// DC katalog alanı (src/dc/schema.js + src/catalog.js) ve çalışma durumu (src/dc/study.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sizeBattery, ktFunction, dutyCycleSections, cellCount, tempFactor, peukertTable, CHEMS } from '../src/dc/battery.js';
import { upsAutonomy, upsRequired } from '../src/dc/ups.js';
import { ventilation, VQS } from '../src/dc/ventilation.js';
import { normalizeDc, checkDc, dcSummary, DC_KINDS } from '../src/dc/schema.js';
import { CatalogStore, validateRecord, normalizeRecord, recordSummary, KINDS, RECORD_SCHEMA } from '../src/catalog.js';
import { normalizeState, defaultState, runShortCircuit, runBattery, resolveBattery, newSource } from '../src/dc/study.js';

const near = (a, b, msg, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg}: ${a} ≉ ${b}`);

// Kendi örneğimiz (kurgusal Kt tablosu, 100 Ah referans hücre). Süreler tablo noktalarına denk gelir.
const TABLE = [[1, 250], [59, 51], [60, 50], [119, 30.2], [120, 30]];
const PERIODS = [{ A: 100, M: 1 }, { A: 40, M: 59 }, { A: 80, M: 60 }];

test('IEEE 485 görev çevrimi: bölümler elle hesaplananla aynı, hücre boyutu aynı kategori', () => {
  const r = sizeBattery({ chem: 'PbA-V', periods: PERIODS, random: { A: 20, M: 1 }, table: TABLE, Cref_Ah: 100, Tt: 1.11, DM: 1.1, AF: 1.25, sizes: [200, 300, 400, 500] });
  assert.ok(r.ok, r.errors?.join());
  const Kt = (I) => 100 / I;
  const S1 = 100 * Kt(250);
  const S2 = 100 * Kt(50) + (40 - 100) * Kt(51);
  const S3 = 100 * Kt(30) + (40 - 100) * Kt(30.2) + (80 - 40) * Kt(50);
  near(r.sections[0].F, S1, 'S1'); near(r.sections[1].F, S2, 'S2'); near(r.sections[2].F, S3, 'S3');
  near(S3, 214.658, 'S3 elle', 1e-5);
  assert.equal(r.sMax, 3);
  near(r.FR, 20 * Kt(250), 'rastgele yük');
  near(r.F, S3 + 8, 'F');
  near(r.C, (S3 + 8) * 1.11 * 1.1 * 1.25, 'C');
  near(r.C, 339.83, 'C elle', 1e-4);
  assert.equal(r.pick, 400);
  assert.equal(r.userTable, true);
  assert.equal(r.std, 'IEEE Std 485');
  // S1 bölümü belirleyici değil (sonraki periyot artmıyor → hesaplanır); S2 sonrası akım artar → işaretli
  assert.equal(r.sections[1].skip, true);
});

test('IEEE 1115 (Ni-Cd): aynı yöntem, profil ve uyarılar; kurgusal eğri etiketi', () => {
  const r = sizeBattery({ chem: 'NiCd', periods: [{ A: 50, M: 60 }] });
  assert.ok(r.ok);
  assert.equal(r.std, 'IEEE Std 1115');
  assert.equal(r.userTable, false);
  assert.ok(r.warnings.some((w) => /kurgusal/.test(w)));
  assert.equal(sizeBattery({ periods: [] }).ok, false);
  assert.equal(sizeBattery({ periods: [{ A: -1, M: 1 }] }).ok, false);
});

test('Kt işlevi: log–log ara değer, tablo dışı uzatma uyarısı', () => {
  const K = ktFunction(TABLE, 100);
  near(K.kt(60), 2, 'Kt(60)');
  const t = Math.sqrt(1 * 59); // log ortası
  near(K.I(t), Math.sqrt(250 * 51), 'log–log', 1e-9);
  K.kt(500);
  assert.ok([...K.warn].some((w) => /uzatıldı/.test(w)));
  assert.throws(() => ktFunction([[1, 2]], 100));
  const d = dutyCycleSections([{ A: 10, M: 60 }], () => 2);
  assert.equal(d.F, 20);
  // kurgusal Peukert tablosu azalan
  const p = peukertTable('PbA-VRLA', 100);
  assert.ok(p.every((x, i) => !i || x[1] < p[i - 1][1]));
  near(p.find((x) => x[0] === 600)[1], 10, 'C10 noktası', 1e-3);
});

test('hücre sayısı ve sıcaklık çarpanı', () => {
  const c = cellCount({ chem: 'PbA-VRLA', Umax_V: 242, Umin_V: 187 });
  assert.equal(c.n, Math.floor(242 / CHEMS['PbA-VRLA'].Vmax));
  near(c.Vend, 187 / c.n, 'Uend');
  assert.deepEqual(c.warnings, []);
  const w = cellCount({ chem: 'PbA-VRLA', Umax_V: 242, Umin_V: 150 });
  assert.ok(w.warnings.some((x) => /bitiş gerilimi/.test(x)));
  assert.equal(cellCount({ Umax_V: 100, Umin_V: 120 }).ok, false);
  assert.equal(tempFactor({ T_C: 30 }).Tt, 1);
  near(tempFactor({ chem: 'PbA-VRLA', T_C: 15 }).Tt, 1 / (1 - 0.011 * 10), 'Tt');
  assert.equal(tempFactor({ Tt: 1.19 }).Tt, 1.19);
});

test('IEC 62485-2 havalandırma: Q = 0,05·n·Igas·Crt·10⁻³ tam eşit; A = 28·Q; d = 28,8·∛Igas·∛Crt', () => {
  const v = ventilation({ n: 104, Crt_Ah: 200, Igas: 1 });
  assert.ok(v.ok);
  assert.equal(v.Q_m3h, 0.05 * 104 * 1 * 200 * 1e-3);
  near(v.Q_m3h, 1.04, 'Q elle', 1e-12);
  near(v.A_cm2, 29.12, 'A', 1e-12);
  near(v.d_mm, 28.8 * Math.cbrt(200), 'd', 1e-12);
  // Igas = Icharge · fg · fs
  const v2 = ventilation({ n: 55, Crt_Ah: 300, Icharge: 1, fg: 1, fs: 5 });
  assert.equal(v2.Igas, 5);
  assert.equal(v2.Q_m3h, 0.05 * 55 * 5 * 300 * 1e-3);
  // tam katsayı v·q·s = 24 · 0,42e-3 · 5
  near(VQS, 0.0504, 'v·q·s', 1e-12);
  assert.equal(ventilation({ n: 10, Crt_Ah: 100, Igas: 1, exact: true }).k, VQS);
  // tipik değer uyarısı
  const t = ventilation({ n: 10, Crt_Ah: 100, chem: 'PbA-V' });
  assert.equal(t.Igas, CHEMS['PbA-V'].IgasFloat);
  assert.ok(t.warnings.length);
  assert.equal(ventilation({ n: 0, Crt_Ah: 1 }).ok, false);
});

test('KGK özerkliği (IEC 62040-3): Peukert ve gerekli kapasite karşılıklı tutarlı; tablo yolu', () => {
  const p = { P_W: 10000, eta: 0.94, chem: 'PbA-VRLA', n: 240, C_Ah: 100, H_h: 10, k: 1.2, Vend: 1.75 };
  const a = upsAutonomy(p);
  assert.ok(a.ok);
  const Idc = 10000 / 0.94 / (240 * 1.875);
  near(a.Idc, Idc, 'Idc');
  near(a.t_min, 60 * 10 * Math.pow(100 / (Idc * 10), 1.2), 'özerklik');
  near(a.t_min, 213.7, 'özerklik elle', 1e-3);
  const q = upsRequired({ ...p, t_min: a.t_min });
  near(q.C_Ah, 100, 'gidiş-dönüş C');
  near(q.E_Wh, (10000 / 0.94) * a.t_min / 60, 'enerji');
  // yaşlanma çarpanı özerkliği azaltır
  assert.ok(upsAutonomy({ ...p, AF: 1.25 }).t_min < a.t_min);
  // sabit güç tablosu: hücre başına güç → süre
  const tab = upsAutonomy({ ...p, P_W: 100000, table: [[5, 900], [15, 570], [30, 385], [60, 240]] });
  const W = 100000 / 0.94 / 240;
  assert.ok(tab.ok && tab.method === 'table');
  near(tab.Wcell, W, 'W/hücre');
  assert.ok(tab.t_min > 15 && tab.t_min < 30);
  near(Math.log(tab.t_min), Math.log(15) + (Math.log(W) - Math.log(570)) * (Math.log(30) - Math.log(15)) / (Math.log(385) - Math.log(570)), 'log–log', 1e-9);
  assert.equal(upsAutonomy({ P_W: 0, n: 1, C_Ah: 1 }).ok, false);
});

test('katalog: BATTERY / RECTIFIER türleri, "dc" alanı normalleştirme ve denetim; jenerik örnek paket kurgusal', () => {
  assert.ok(DC_KINDS.every((k) => KINDS[k]));
  assert.ok(RECORD_SCHEMA.properties.kind.enum.includes('BATTERY'));
  assert.deepEqual(JSON.parse(fs.readFileSync('data/catalog/catalog-record-1.schema.json', 'utf8')), JSON.parse(JSON.stringify(RECORD_SCHEMA)));
  const n = normalizeDc({ chem: 'vrla', Vnom_V: '12', C_Ah: '100 Ah', cells: '6', discharge: [['60', '50'], [10, '80']] }, 'BATTERY');
  assert.equal(n.chem, 'PbA-VRLA'); assert.equal(n.Vnom_V, 12); assert.equal(n.cells, 6); assert.deepEqual(n.discharge, [[10, 80], [60, 50]]);
  const rec = normalizeRecord({ id: 'x-aku', kind: 'battery', description: 'test akü', dc: { chem: 'NiCd', Vnom_V: 1.2, C_Ah: 100 } });
  const v = validateRecord(rec);
  assert.ok(v.ok, JSON.stringify(v.errors));
  assert.ok(v.warnings.some((w) => /iç direnç/.test(w.msg)));
  assert.equal(validateRecord(normalizeRecord({ id: 'y', kind: 'BATTERY', description: 'eksik' })).ok, false);
  assert.equal(validateRecord(normalizeRecord({ id: 'z', kind: 'RECTIFIER', description: 'r', dc: { Udc_V: 110 } })).ok, false);
  assert.equal(checkDc({ kind: 'MCB', dc: {} }, () => []).warnings.length, 1);
  assert.match(dcSummary({ kind: 'RECTIFIER', dc: { Udc_V: 110, Idc_A: 50 } }), /110 V DC/);
  const pkg = JSON.parse(fs.readFileSync('data/catalog/generic/dc-ornek.json', 'utf8'));
  assert.match(pkg.notice, /kurgusal/);
  const st = new CatalogStore();
  const r = st.load('generic', pkg);
  assert.deepEqual(r.errors, []);
  for (const x of st.all()) {
    assert.ok(DC_KINDS.includes(x.kind));
    assert.equal(x.source.typical, true);
    assert.equal(x.manufacturer, null);
    assert.deepEqual(validateRecord(x).warnings, []);
    assert.ok(recordSummary(x).length > 5);
  }
});

test('çalışma durumu: normalleştirme, katalogdan akü direnci, kısa devre + ark, akü + KGK + havalandırma', () => {
  const s0 = normalizeState(null);
  assert.equal(s0.sc.sources.length, 2);
  assert.equal(normalizeState({ arc: { method: 'xx' } }).arc.method, 'doan');
  assert.equal(normalizeState({ batt: { random: null } }).batt.random, null);
  const pkg = JSON.parse(fs.readFileSync('data/catalog/generic/dc-ornek.json', 'utf8'));
  const store = new CatalogStore(); store.load('generic', pkg);
  const lookup = (id) => store.get(id);
  const b = resolveBattery({ ...newSource('battery'), catalogId: 'gen-dc-aku-vrla-2v-200ah-ornek', Ri_mOhm: null, cells: 100, Rconn_mOhm: 5 }, lookup);
  near(b.RB_ohm, (100 * 0.6 + 5) / 1000, 'RB katalogdan');
  const st = defaultState();
  const R = runShortCircuit(st, { lookup });
  assert.ok(R.sc.total.ok);
  assert.ok(R.arc.ok);
  assert.match(R.arc.main.labelText, /Yöntem: Doan/);
  near(R.arc.Ibf_kA, R.sc.total.Ik / 1000, 'Ibf = Ik');
  const R2 = runShortCircuit({ ...st, sc: { ...st.sc, Icu_kA: 1 } }, { lookup });
  assert.ok(R2.issues.some((i) => i.code === 'DC.SC.ICU'));
  const B = runBattery({ ...st, batt: { ...st.batt, catalogId: 'gen-dc-aku-vrla-2v-200ah-ornek' }, ups: { ...st.ups, on: true, catalogId: 'gen-dc-aku-vrla-2v-200ah-ornek' } }, { lookup });
  assert.ok(B.batt.ok && B.batt.userTable);
  assert.equal(B.batt.Cref, 200);
  assert.ok(B.ups.autonomy.ok && B.ups.autonomy.method === 'table');
  assert.ok(B.vent.ok);
  assert.equal(B.vent.n, B.batt.cells.n);
  assert.equal(B.vent.Crt, 200);
});
