// GPT tam denetim 15 (1, 2, 10, 11, 19): eksik DC kaynağı, ark muhafazası, boşalma tablosunun geçerlilik aralığı, katalog kaydı değişimi,
// KGK sabit güç tablosu. Beklenen değerler elle hesaplanmıştır (hesap yanında yazılı).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { defaultState, newSource, runShortCircuit, runBattery, applyCatalogRecord } from '../src/dc/study.js';
import * as study from '../src/dc/study.js';
import { sizeBattery } from '../src/dc/battery.js';
import { upsAutonomy } from '../src/dc/ups.js';
import { stokesArc } from '../src/arcflash/dcarc.js';
import { setup, openDialog, registry, settle } from './_diyalog.js';
import { exportScCsv, reportSection } from '../src/ext/dcsys.js';
import { PdfDoc } from '../src/pdfdoc.js';

const byId = Object.fromEntries(JSON.parse(fs.readFileSync('data/catalog/generic/dc-ornek.json', 'utf8')).items.map((r) => [r.id, r]));
const lookup = (id) => byId[id] || null;
const VRLA = Object.values(byId).find((r) => r.kind === 'BATTERY' && r.dc.chem === 'PbA-VRLA');
const REC = Object.values(byId).find((r) => r.kind === 'RECTIFIER');
const near = (a, b, tol = 1e-3) => assert.ok(a != null && Math.abs(a - b) <= tol * Math.abs(b), `${a} ≉ ${b}`);
const codes = (R, c) => R.issues.filter((i) => i.code === c).map((i) => i.severity);

// Örnek akü: RB = 104 · 0,6 + 2 = 64,4 mΩ; Ik = 0,95 · 1,05 · 220 / (0,0644 + 0,005) = 3162 A
// Örnek doğrultucu: ZT = 0,06 · 400²/25000 = 0,384 Ω, RT = 600 · 400²/25000² = 0,1536 Ω, XT = 0,3520 Ω; ağ 250 MVA: 0,0007 Ω
//   λD = √(1,1899/1,2243) = 0,9859; Ik = λD · 3√2/π · 1,1 · 400 / (√3 · 0,3847) = 879 A
const IK_AKU = 3162, IK_DOGR = 879.2;

test('1: verisi eksik kaynak toplamı "en az" yapar; kesme kapasitesi ve ark kararı verilmez', () => {
  const st = defaultState(); st.sc.Icu_kA = 2; st.arc.box = false;
  let R = runShortCircuit(st);
  near(R.sc.total.Ik, IK_AKU + IK_DOGR); assert.ok(!R.sc.total.incomplete); assert.deepEqual(codes(R, 'DC.SC.ICU'), ['error']);
  st.sc.sources[0].Ri_mOhm = '';
  R = runShortCircuit(st);
  near(R.sc.total.Ik, IK_DOGR);
  assert.equal(R.sc.total.incomplete, true); assert.deepEqual(R.sc.total.missing, [st.sc.sources[0].name]);
  assert.deepEqual(codes(R, 'DC.SC.ICU'), ['unchecked']); assert.deepEqual(codes(R, 'DC.SC.PARTIAL'), ['unchecked']);
  assert.equal(R.arc.incomplete, true); assert.deepEqual(codes(R, 'DC.ARC.PARTIAL'), ['unchecked']);
  st.sc.Icu_kA = 0.5; // bilinen katkı tek başına aşıyor: yetersizlik kesindir
  assert.deepEqual(codes(runShortCircuit(st), 'DC.SC.ICU'), ['error']);
  st.arc.basis = 'manual'; st.arc.Ibf_kA = 4; // elle girilen Ibf toplama bağlı değildir
  assert.equal(runShortCircuit(st).arc.incomplete, false);
});

test('1: geçersiz ortak dal direnci 0 sayılmaz, hiç toplam yokken kapasite denetimi sessiz kalmaz', () => {
  const st = defaultState(); st.sc.Icu_kA = 10; st.sc.Rc_ohm = -1;
  let R = runShortCircuit(st);
  assert.equal(R.sc.total.ok, false); assert.deepEqual(codes(R, 'DC.SC.ICU'), ['unchecked']);
  st.sc.Rc_ohm = 0; for (const s of st.sc.sources) { s.Ri_mOhm = ''; s.UnN_V = ''; }
  R = runShortCircuit(st);
  assert.equal(R.sc.total.ok, false); assert.deepEqual(codes(R, 'DC.SC.ICU'), ['unchecked']);
});

test('1: pencere, rapor ve CSV eksik toplamı "≥" ile yazar / dışa aktarmaz', async () => {
  const H = setup(); const st = defaultState(); st.usedSc = true; st.sc.sources[0].Ri_mOhm = '';
  H.project().ext = { dcsys: st };
  const f = await openDialog(H, () => registry.actions.dcsc?.(H.editor, H.app) ?? registry.actions[registry.commands.DCKISADEVRE](H.editor, H.app));
  const total = f.querySelectorAll('div').find((d) => d.getAttribute?.('data-dc') === 'total');
  assert.match(total.textContent, /ip ≥ .* kA, Ik ≥ 0[.,]879 kA/); assert.doesNotMatch(total.textContent, /tp =/);
  const said = [], saved = []; H.toast = (m) => said.push(m); H.saveBlob = async (...a) => saved.push(a);
  assert.equal(await exportScCsv(), null); assert.equal(saved.length, 0); assert.equal(said.length, 1);
  const D = new PdfDoc({ title: 'x' }), out = []; const para = D.para.bind(D); D.para = (s, ...a) => { out.push(s); return para(s, ...a); };
  reportSection(D, st);
  assert.ok(out.some((s) => /Ik ≥ 0[.,]879 kA/.test(s)), out.join('\n')); assert.ok(!out.some((s) => /Ik = 0[.,]879 kA/.test(s)));
});

// 220 V, Ibf 4,041 kA, z 25 mm: R = 0,05444 Ω; I = 2477 A için V = (20 + 0,534 · 25) · 2477^0,12 = 85,2 V = 220 − 0,05444 · 2477
// P = 211,0 kW, 0,5 s → 105,5 kJ; E = 0,127 · 105480 / (100² + 455²) = 0,06173 J/mm² = 6,17 J/cm² = 1,475 cal/cm²
// AFB = √(0,127 · 105480 / 0,05 − 100²) = 508 mm
test('2: Stokes muhafaza k = 0 ya da negatif a kabul edilmez; boş alan örnek değerdir ve söylenir', () => {
  const p = { Vsys_V: 220, Ibf_kA: 4.041, T_s: 0.5, D_mm: 455, gap_mm: 25, box: true };
  const ok = stokesArc({ ...p, a_mm: 100, k: 0.127 });
  near(ok.Iarc_kA, 2.477); near(ok.E_cal, 1.475, 2e-3); near(ok.AFB_mm, 508, 2e-3);
  for (const o of [{ k: 0 }, { k: -1 }, { a_mm: -5 }, { a_mm: 0 }]) assert.equal(stokesArc({ ...p, ...o }).ok, false, JSON.stringify(o));
  assert.ok(stokesArc({ ...p, a_mm: 100, k: '' }).warnings.length > ok.warnings.length, 'yalnız k boşsa da varsayılan bildirilir');
  assert.equal(stokesArc({ ...p, box: false, k: 0 }).ok, true, 'muhafaza kapalıyken k kullanılmaz');
});

test('2: k = 0 ile ark sonucu yok; Stokes seçiliyken muhafaza kutusu görünür ve kapatılabilir', async () => {
  const st = defaultState(); Object.assign(st.arc, { method: 'stokes', box: true, k: 0 });
  const R = runShortCircuit(st);
  assert.ok(!R.arc?.ok); assert.deepEqual([...new Set(codes(R, 'DC.ARC.INPUT'))], ['warning']);
  const H = setup(); H.project().ext = { dcsys: { ...st, usedSc: true } };
  const f = await openDialog(H, () => registry.actions[registry.commands.DCKISADEVRE](H.editor, H.app));
  const kutu = f.querySelectorAll('label').find((l) => /Muhafaza içi/.test(l.textContent))?.querySelector('input');
  assert.ok(kutu, 'muhafaza kutusu yok'); assert.ok(kutu.checked);
  kutu.checked = false; kutu.fire('change'); await settle();
  assert.equal(H.project().ext.dcsys.arc.box, false);
});

// Tablo (C = 100 Ah): 30 dk 100 A, 60 dk 60 A, 120 dk 35 A; tek periyot 30 A; Tt = DM = AF = 1; 100 hücre
const T = { chem: 'PbA-VRLA', table: [[30, 100], [60, 60], [120, 35]], Cref_Ah: 100, Tt: 1, DM: 1, AF: 1, Umax_V: 240, n: 100, sizes: [25, 50, 100, 200] };
const boy = (M, Umin_V, tableVend_V) => sizeBattery({ ...T, periods: [{ A: 30, M }], Umin_V, tableVend_V });
test('10: boşalma tablosu yalnız bitiş geriliminde ve süre aralığında geçerlidir; dışında sınır verilir, uzatılmaz', () => {
  let r = boy(60, 180, 1.8); // Kt = 100/60 → 50 Ah
  near(r.C, 50); assert.equal(r.sinir, null); assert.equal(r.pick, 50); assert.deepEqual(r.unverified, []);
  r = boy(60, 200, 1.8); // 2,00 V/hücre gerekir: tablodaki 1,80 V sonucundan büyük
  near(r.C, 50); assert.equal(r.sinir, '≥'); assert.equal(r.pick, null); assert.equal(r.Cmax, null); assert.equal(r.unverified.length, 1);
  r = boy(60, 170, 1.8); // 1,70 V/hücre yeterli: en çok 50 Ah
  near(r.C, 50); assert.equal(r.sinir, '≤'); assert.equal(r.pick, 50); assert.equal(r.unverified.length, 0);
  r = boy(60, 180, null); assert.equal(r.unverified.length, 1); // bitiş gerilimi bilinmiyor
  r = boy(180, 180, 1.8); // Kt(180) ≥ Kt(120) = 100/35 → en az 85,7 Ah
  near(r.C, 3000 / 35); assert.equal(r.sinir, '≥'); assert.equal(r.pick, null);
  r = boy(10, 180, 1.8); // Kt(10) ≤ Kt(30) = 1 → en çok 30 Ah
  near(r.C, 30); assert.equal(r.sinir, '≤'); assert.equal(r.pick, 50);
});

test('10: katalog aküsü 1,80 V tablosuyla 2,00 V/hücre isteyen sistemde yeterli sayılmaz', () => {
  const st = defaultState(); st.batt.Umin_V = 204; st.batt.catalogId = VRLA.id; // 242/2,37 → 102 hücre, 204/102 = 2,00 V
  applyCatalogRecord(st.batt, VRLA, 'batt');
  const R = runBattery(st, { lookup });
  near(R.batt.cells.Vend, 2); assert.equal(R.batt.sinir, '≥'); assert.equal(R.batt.pick, null);
  assert.deepEqual(codes(R, 'DC.BAT.TABLE'), ['unchecked']); assert.deepEqual(codes(R, 'DC.BAT.SIZE'), ['unchecked']);
  st.batt.Umin_V = 183.6; // 1,80 V/hücre: tablo tam uyar
  assert.deepEqual(codes(runBattery(st, { lookup }), 'DC.BAT.TABLE'), []);
});

test('11: kayıtta olmayan değer önceki cihazdan kalmaz; "— elle —" kayıttan gelen akım sınırını siler', () => {
  const s = newSource('rectifier'); s.catalogId = REC.id;
  applyCatalogRecord(s, REC, 'rectifier'); assert.equal(s.Ilim_A, 55);
  const diger = { id: 'x', kind: 'RECTIFIER', dc: { Uac_V: 400, Sr_kVA: 10, uk_pct: 6 } };
  applyCatalogRecord(s, diger, 'rectifier');
  assert.equal(s.Ilim_A, null); assert.equal(s.RDBr_ohm, null); assert.equal(s.LDBr_H, null); assert.equal(s.Pk_W, 0);
  const b = newSource('battery'); b.Ri_mOhm = 0.2;
  applyCatalogRecord(b, { id: 'y', kind: 'BATTERY', dc: { Vnom_V: 2, C_Ah: 50 } }, 'battery');
  assert.equal(b.Ri_mOhm, null, 'iç direnci olmayan kayıt eski direnci göstermez');
  const u = { ...defaultState().ups, C_Ah: 200, H_h: 5 };
  applyCatalogRecord(u, { id: 'z', kind: 'BATTERY', dc: { chem: 'NiCd', Vnom_V: 1.2 } }, 'ups');
  assert.equal(u.C_Ah, null); assert.equal(u.H_h, null);
  const a = { ...defaultState().batt, table: [[1, 10], [60, 5]], tableVend_V: 1.75 };
  applyCatalogRecord(a, VRLA, 'batt');
  assert.equal(a.table, null, 'elle tablo kaydın tablosunu örtmez'); assert.equal(a.Cref_Ah, 200);
  const e = newSource('rectifier'); applyCatalogRecord(e, REC, 'rectifier');
  study.releaseCatalogRecord(e, REC, 'rectifier'); assert.equal(e.Ilim_A, null); assert.equal(e.Sr_kVA, 10);
  e.Ilim_A = 70; study.releaseCatalogRecord(e, REC, 'rectifier'); assert.equal(e.Ilim_A, 70, 'elle yazılmış sınır korunur');
  // sınır silinince: 10 kVA, %6 → Z = 0,9607 Ω; Ik = 3√2/π · 440 / (√3 · 0,9607) = 357 A
  e.Ilim_A = null; const st = defaultState(); st.sc.sources = [e]; near(runShortCircuit(st).sc.total.Ik, 357.1);
});

// Wh = 5000/0,94 · 1,25 / 240 = 27,7 W/hücre; tablonun son satırı 600 dk 39 W → süre en az 600 dk
test('19: sabit güç tablosunun dışı: "en az 600 dk" 720 dk için başarısızlık değil, kontrol edilemedi', () => {
  const st = defaultState(); applyCatalogRecord(st.ups, VRLA, 'ups');
  Object.assign(st.ups, { on: true, P_W: 5000, eta: 0.94, n: 240, strings: 1, AF: 1.25, Tt: 1, catalogId: VRLA.id, t_min: 720 });
  let R = runBattery(st, { lookup });
  near(R.ups.autonomy.Wcell, 27.7); assert.equal(R.ups.autonomy.t_min, 600); assert.equal(R.ups.autonomy.sinir, '≥');
  assert.deepEqual(codes(R, 'DC.UPS.TIME'), ['unchecked']);
  st.ups.t_min = 600; assert.deepEqual(codes(runBattery(st, { lookup }), 'DC.UPS.TIME'), []);
  // 250 kW: 250000/0,94 · 1,25/240 = 1385 W/hücre > 1150 W (1 dk) → süre 1 dk'dan kısa: istenen 15 dk kesin yetersiz
  st.ups.P_W = 250000; st.ups.t_min = 15; R = runBattery(st, { lookup });
  assert.equal(R.ups.autonomy.ok, false); assert.equal(R.ups.autonomy.t_max, 1); assert.deepEqual(codes(R, 'DC.UPS.TIME'), ['error']);
  assert.equal(upsAutonomy({ P_W: 5000, eta: 1, chem: 'PbA-VRLA', n: 100, strings: 1, AF: 1, Tt: 1, table: [[10, 80], [60, 40]] }).sinir, null); // 50 W tablonun içinde
});

test('19: pencere "≥ 600" yazar, "≈" yazmaz', async () => {
  const H = setup(); const st = defaultState(); st.usedBatt = true;
  Object.assign(st.ups, { on: true, P_W: 5000, eta: 0.94, n: 240, strings: 1, AF: 1.25, Tt: 1, t_min: 720, catalogId: VRLA.id });
  H.project().ext = { dcsys: st, catalog: undefined };
  const { S: CAT } = await import('../src/ext/catalog.js');
  const eski = CAT.store.get; CAT.store.get = (id) => byId[id] || eski.call(CAT.store, id);
  try {
    const f = await openDialog(H, () => registry.actions[registry.commands.AKUBOYUT](H.editor, H.app));
    const d = f.querySelectorAll('div').find((x) => x.getAttribute?.('data-dc') === 'ups');
    assert.match(d.textContent, /≥ 600 dk/); assert.doesNotMatch(d.textContent, /≈\s*≥/);
  } finally { CAT.store.get = eski; }
});
