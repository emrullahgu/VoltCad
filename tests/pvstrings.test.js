// Dalga 2e-6: FV katalog türleri (src/pv/schema.js + src/catalog.js), PAN/OND okuyucu (src/pv/import-panond.js),
// string boyutlandırma (src/pv/strings.js, IEC 62548-1:2023) ve "pv" kural paketi (src/rules/pv-strings.js).
// Beklenen değerler elle hesaplanmıştır (açıklamalar satır içinde); örnek veriler kurgusaldır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CatalogStore, validateRecord, normalizeRecord, recordSummary, KIND_KEYS, RECORD_SCHEMA } from '../src/catalog.js';
import { PV_SCHEMA, normalizePv, perMppt, pvSummary } from '../src/pv/schema.js';
import { readPan, readOnd, readPanOnd, parsePvObjects, looksBinary, pvNum, decodePvText } from '../src/pv/import-panond.js';
import {
  atT, cellTemps, tempCoeffs, moduleAt, iscMax, stringLimits, checkDesign, stringOptions, reverseCurrent, etaAt, normalizeDesign, worstStatus, KI_MIN,
} from '../src/pv/strings.js';
import { evaluate, getPack } from '../src/rules.js';
import { registerPvPack, designFindings, PV_CODES, PV_PACK } from '../src/rules/pv-strings.js';
import { MOD, INV, SITE, PAN_TEXT, OND_TEXT } from './pvstrings-fixtures.js';

const close = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);
const design = (over = {}) => ({ id: 'd1', name: 'Deneme', module: { ...MOD }, inverter: { ...INV }, site: { ...SITE }, config: { ns: 20, np: 2 }, ...over });
const byCode = (r, code) => r.checks.filter((c) => c.code === code);

// ---------------------------------------------------------------- katalog türleri

test('katalog: PV_MODULE / PV_INVERTER türleri, "pv" alanı ve data/pv/schema.json eşitliği', () => {
  assert.ok(KIND_KEYS.includes('PV_MODULE') && KIND_KEYS.includes('PV_INVERTER'));
  assert.deepEqual(RECORD_SCHEMA.properties.pv, { type: ['object', 'null'] });
  assert.deepEqual(JSON.parse(fs.readFileSync('data/pv/schema.json', 'utf8')), JSON.parse(JSON.stringify(PV_SCHEMA)));
  const mod = normalizeRecord({ kind: 'pv_module', description: 'Deneme modül', pv: { Pmax_W: '400 W', Voc_V: '49,5', Isc_A: 10.25, Vmp_V: '41.3 V', Imp_A: 9.69, betaVoc_pct: '-0,27', cellsSeries: '54', VsysMax_V: 1500, ImaxOCPR_A: 20, NOCT_C: 45 } });
  assert.equal(mod.kind, 'PV_MODULE');
  assert.deepEqual([mod.pv.Pmax_W, mod.pv.Voc_V, mod.pv.Vmp_V, mod.pv.betaVoc_pct, mod.pv.cellsSeries], [400, 49.5, 41.3, -0.27, 54]);
  const v = validateRecord(mod);
  assert.ok(v.ok, JSON.stringify(v.errors));
  assert.match(recordSummary(mod), /400 Wp, Voc 49,5 V/);
  // pv alanı olmayan kayıtlar değişmez (geriye uyum)
  assert.equal('pv' in normalizeRecord({ kind: 'MCB', description: 'x', electrical: { In: [16] }, trip: { params: { curve: 'C' } } }), false);
});

test('katalog: FV anlam denetimleri (zorunlu alan, Vmp < Voc, Imp ≤ Isc, MPPT sınırları, dizi uzunluğu)', () => {
  const v0 = validateRecord(normalizeRecord({ kind: 'PV_MODULE', description: 'eksik' }));
  assert.ok(!v0.ok && v0.errors.some((e) => e.path === '/pv'));
  const bad = validateRecord(normalizeRecord({ kind: 'PV_MODULE', description: 'ters', pv: { Pmax_W: 420, Voc_V: 40, Isc_A: 9, Vmp_V: 41, Imp_A: 9.5 } }));
  assert.ok(bad.errors.some((e) => e.path === '/pv/Vmp_V') && bad.errors.some((e) => e.path === '/pv/Imp_A'));
  assert.ok(bad.warnings.some((w) => w.path === '/pv/ImaxOCPR_A'));
  assert.ok(bad.warnings.some((w) => w.path === '/pv/Pmax_W')); // 41 · 9,5 = 389,5 W ≠ 420 W (> %3)
  const inv = normalizeRecord({ kind: 'PV_INVERTER', description: 'evirici', pv: { Vdc_max_V: 1000, Vmppt_min_V: 900, Vmppt_max_V: 1100, nMppt: '3', Imax_mppt_A: '13/13/26', Isc_max_mppt_A: [20, 20], Pac_nom_W: '10 kW' } });
  assert.deepEqual(inv.pv.Imax_mppt_A, [13, 13, 26]); // MPPT sırası korunur (sıralanmaz)
  assert.equal(inv.pv.nMppt, 3);
  const vi = validateRecord(inv);
  assert.ok(vi.errors.some((e) => e.path === '/pv/Vmppt_max_V'));
  assert.ok(vi.warnings.some((w) => w.path === '/pv/Isc_max_mppt_A' && /2 değer/.test(w.msg)));
  assert.equal(perMppt([20, 25], 5), 25);
  assert.equal(perMppt(16, 3), 16);
  assert.equal(normalizePv({ phases: '2', effCurve: [[1000, 96], ['500', '93']] }, 'PV_INVERTER').effCurve[0][0], 500);
});

test('jenerik örnek FV paketi: kurgusal ve tipik olarak işaretli, katalogda geçerli', () => {
  const pkg = JSON.parse(fs.readFileSync('data/catalog/generic/pv-ornek.json', 'utf8'));
  assert.match(pkg.notice, /kurgusal/);
  const st = new CatalogStore();
  const r = st.load('generic', pkg);
  assert.deepEqual(r.errors, []);
  for (const rec of st.all()) {
    assert.ok(['PV_MODULE', 'PV_INVERTER'].includes(rec.kind));
    assert.equal(rec.source.typical, true);
    assert.equal(rec.manufacturer, null);
    assert.deepEqual(validateRecord(rec).warnings, []);
  }
});

// ---------------------------------------------------------------- PAN / OND

test('PAN okuyucu: STC, katsayı birim dönüşümü (mA/K, mV/K → %/K), boyutlar, sigorta', () => {
  const r = readPan(PAN_TEXT, { fileName: 'OG-400M.PAN' });
  assert.deepEqual(r.errors, []);
  const p = r.record.pv;
  assert.equal(r.record.kind, 'PV_MODULE');
  assert.deepEqual([p.Pmax_W, p.Voc_V, p.Isc_A, p.Vmp_V, p.Imp_A], [400, 49.5, 10.25, 41.3, 9.69]);
  close(p.alphaIsc_pct, 0.05, 1e-4); // 5,125 mA/K / (10 · 10,25 A) = 0,05 %/K
  close(p.betaVoc_pct, -0.27, 1e-4); // −133,65 mV/K / (10 · 49,5 V) = −0,27 %/K
  assert.equal(p.gammaPmp_pct, -0.35);
  assert.deepEqual([p.cellsSeries, p.cellsParallel, p.bypassDiodes, p.technology, p.VsysMax_V, p.NOCT_C, p.ImaxOCPR_A], [54, 2, 3, 'mono-Si', 1500, 45, 20]);
  assert.deepEqual(r.record.mech, { W: 1134, H: 1722, D: 30, weight_kg: 21.5 });
  assert.equal(r.record.manufacturer, 'Ornek Gunes');
  assert.equal(r.record.source.type, 'import');
  assert.ok(validateRecord(normalizeRecord(r.record)).ok);
  // eksik sigorta ve gerilim → uyarı; eksik STC → hata
  const r2 = readPan(PAN_TEXT.replace(/\r\n {2}IMaxFuse=20/, '').replace('VMaxIEC=1500', 'VMaxIEC='), { fileName: 'x.pan' });
  assert.ok(r2.warnings.some((w) => /seri sigorta/.test(w)));
  assert.equal(r2.record.pv.VsysMax_V, 1500); // VMaxUL'ye düşer
  const r3 = readPan(PAN_TEXT.replace('Voc=49.50', 'Voc=abc'));
  assert.equal(r3.record, null);
  assert.ok(r3.errors.some((e) => /Voc/.test(e)));
});

test('OND okuyucu: kW → W, MPPT başına akım (eşit dağılım), verim eğrileri (3 gerilim)', () => {
  const r = readOnd(OND_TEXT, { fileName: 'OE-20K.OND' });
  assert.deepEqual(r.errors, []);
  const p = r.record.pv;
  assert.equal(r.record.kind, 'PV_INVERTER');
  assert.deepEqual([p.Vdc_max_V, p.Vmppt_min_V, p.Vmppt_max_V, p.Vstart_V, p.nMppt, p.inputsPerMppt], [1100, 200, 1000, 250, 2, 2]);
  assert.deepEqual([p.Pac_nom_W, p.Pac_max_W, p.Pdc_max_W, p.Vac_V, p.phases, p.Iac_max_A, p.transformer], [20000, 22000, 30000, 400, 3, 32, false]);
  assert.equal(p.Imax_mppt_A, 26); // 52 A / 2 MPPT
  assert.ok(r.warnings.some((w) => /eşit dağılım/.test(w)));
  assert.ok(r.warnings.some((w) => /kısa devre akımı/.test(w)));
  assert.deepEqual([p.eta_max_pct, p.eta_euro_pct], [98.6, 98.2]);
  // orta gerilim eğrisi (V2 = 620 V): Pout/Pin; 0 noktası atlanır
  assert.deepEqual(p.effCurve, [[1000, 96], [10000, 98.6], [20000, 98.5]]);
  assert.deepEqual(p.effCurves.map((c) => c.V), [450, 620, 800]);
  close(etaAt(p, 5500), 97.3, 1e-9); // 96 + 2,6 · 4500/9000
  assert.ok(validateRecord(normalizeRecord(r.record)).ok);
});

test('PAN/OND: savunmacı ayrıştırma (eksik End, büyük/küçük harf, ikili dosya, içerikten tür, Windows-1252)', () => {
  const t = 'pvobject_=pvModule\nPNOM=300\nvoc=40\nisc=9.5\nvmp=33\nimp=9.1\nPVObject_Commercial=pvCommercial\nModel=X\n'; // End satırları yok
  const { root, warnings } = parsePvObjects(t);
  assert.equal(root.type, 'pvModule');
  assert.equal(root.children[0].props.model, 'X');
  assert.ok(warnings.length);
  const r = readPanOnd(t, { fileName: 'adsiz.txt' });
  assert.equal(r.type, 'module');
  assert.equal(r.record.pv.Pmax_W, 300);
  assert.equal(readPanOnd(OND_TEXT, { fileName: 'a.bin' }).type, 'inverter');
  assert.ok(looksBinary('\u0000\u0001abc'));
  const rb = readPan(new Uint8Array([0, 1, 2, 3, 0, 5, 6]));
  assert.equal(rb.record, null);
  assert.match(rb.errors[0], /ikili/);
  assert.equal(readPanOnd('merhaba', { fileName: 'x.dat' }).type, null);
  assert.equal(pvNum('1,5'), 1.5);
  assert.equal(pvNum('$0041'), null);
  // Windows-1252 kodlu üretici adı (ü = 0xFC)
  const bytes = Uint8Array.from([...'PVObject_Commercial=pvCommercial\nManufacturer=G'].map((c) => c.charCodeAt(0)).concat([0xfc], [...'n\n'].map((c) => c.charCodeAt(0))));
  assert.match(decodePvText(bytes), /Gün/);
});

// ---------------------------------------------------------------- string boyutlandırma (elle hesaplanmış)

test('sıcaklık düzeltmesi ve sınırlar: Voc(−15 °C) = 54,846 V → N_maks = 20 (araştırma belgesi §4.2.5 örneği)', () => {
  close(atT(49.5, -0.27, -15), 54.846, 1e-9); // 49,5 · [1 + (−0,0027)·(−40)] = 49,5 · 1,108
  const T = cellTemps(MOD, SITE);
  assert.deepEqual([T.Tmin, T.Tmax, T.basis], [-15, 71.25, 'NOCT']); // 40 + (45 − 20)·1000/800
  const c = tempCoeffs(MOD);
  close(c.bVmp, -0.4); // γPmp − αIsc = −0,35 − 0,05
  const L = stringLimits(MOD, INV, SITE);
  close(L.vocTmin, 54.846);
  assert.equal(L.nMaxV, 20); // floor(1100 / 54,846) = floor(20,056)
  close(L.vmpTmax, 33.6595); // 41,3 · (1 − 0,004 · 46,25)
  assert.equal(L.nMinMppt, 6); // ceil(200 / 33,66) = ceil(5,94)
  close(L.vmpTmin, 47.908); // 41,3 · 1,16
  assert.equal(L.nMaxMppt, 20); // floor(1000 / 47,908) = floor(20,87)
  assert.deepEqual([L.nMin, L.nMax, L.vLimBy], [6, 20, 'evirici']);
  close(L.iscMax, 12.8125); // 1,25 · 10,25
  assert.deepEqual(L.npMax, [2, 2]); // min(floor(32 / 12,8125) = 2, 2 giriş)
  // modül sistem gerilimi daha düşükse sınır modülden gelir
  const L2 = stringLimits({ ...MOD, VsysMax_V: 1000 }, INV, SITE);
  assert.deepEqual([L2.nMaxV, L2.vLimBy], [18, 'modül']); // floor(1000 / 54,846) = 18
  // NOCT yoksa ortam + 30 K
  assert.equal(cellTemps({ ...MOD, NOCT_C: undefined }, SITE).Tmax, 70);
  assert.equal(cellTemps({ ...MOD, NOCT_C: undefined, NMOT_C: 43 }, { TambMax: 40, G: 800 }).Tmax, 63); // 40 + 23
  close(moduleAt(MOD, 25).Voc, 49.5);
});

test('checkDesign: 20 × 2 × 2 MPPT — gerilim/akım uygun, DC/AC 1,6 ve DC gücü uyarı', () => {
  const r = checkDesign(design());
  assert.equal(r.ok, true);
  close(byCode(r, 'PV.VOC.INV')[0].value, 1096.92); // 20 · 54,846
  assert.ok(byCode(r, 'PV.VOC.INV').every((c) => c.ok === true));
  assert.ok(byCode(r, 'PV.ISC').every((c) => c.ok === true)); // 2 · 12,8125 = 25,625 ≤ 32
  close(byCode(r, 'PV.IMP')[0].value, 19.38); // 2 · 9,69 ≤ 26
  assert.ok(byCode(r, 'PV.REV').every((c) => c.ok === true)); // (2 − 1) · 12,8125 = 12,81 ≤ 20
  const dcac = byCode(r, 'PV.DCAC')[0];
  assert.deepEqual([dcac.ok, dcac.severity], [false, 'warning']);
  close(dcac.value, 1.6); // 80 · 400 / 20000
  assert.equal(byCode(r, 'PV.PDC')[0].ok, false); // 32 kWp > 30 kW
  assert.deepEqual([r.totals.modules, r.totals.strings, r.totals.Pdc_W], [80, 4, 32000]);
  assert.equal(worstStatus(r), 'warning');
});

test('checkDesign: Ns = 21 → Voc,maks 1151,8 V > 1100 V (hata); Np = 3 → Isc 38,44 A > 32 A (hata), Imp uyarısı', () => {
  const r = checkDesign(design({ config: { ns: 21, np: 2 } }));
  assert.equal(r.ok, false);
  const v = byCode(r, 'PV.VOC.INV')[0];
  assert.deepEqual([v.ok, v.severity], [false, 'error']);
  close(v.value, 1151.766);
  const r2 = checkDesign(design({ inverter: { ...INV, inputsPerMppt: 4 }, config: { ns: 16, np: 3 } }));
  const isc = byCode(r2, 'PV.ISC')[0];
  assert.deepEqual([isc.ok, isc.severity], [false, 'error']);
  close(isc.value, 38.4375); // 3 · 12,8125
  assert.equal(byCode(r2, 'PV.IMP')[0].ok, false); // 3 · 9,69 = 29,07 > 26
  // giriş sayısı aşımı
  const r3 = checkDesign(design({ config: { ns: 16, np: 3 } }));
  assert.equal(byCode(r3, 'PV.INPUTS')[0].ok, false);
  // MPPT penceresi: Ns = 5 → Vmp(71,25 °C) = 168,3 V < 200 V
  const r4 = checkDesign(design({ config: { ns: 5, np: 1 } }));
  assert.equal(byCode(r4, 'PV.VMP.MIN')[0].ok, false);
});

test('ters akım: (Np − 1)·ISC MAX ile (Ns DEĞİL); k = 1 ve 1,35 ölçütleri; gPV gösterge aralığı', () => {
  // Ns büyük, tek string: ters akım yok (Ns kullanılsaydı yanlış "gerekli" kararı çıkardı)
  const one = checkDesign(design({ config: { ns: 20, np: 1 } }));
  assert.ok(byCode(one, 'PV.REV').every((c) => c.ok === true));
  // ortak bara, 3 paralel string: (3 − 1) · 12,8125 = 25,625 A > 20 A → gerekli
  const r = checkDesign(design({ parallelGroup: 3 }));
  const rev = byCode(r, 'PV.REV')[0];
  assert.deepEqual([rev.ok, rev.severity], [false, 'error']);
  close(rev.value, 25.625);
  assert.equal(r.ok, false); // gerekli koruma tasarımda yok: "uygun (uyarılarla)" denmez
  const rc = reverseCurrent(MOD, 3, 12.8125, 1);
  assert.equal(rc.required, true);
  close(rc.fuseLo, 15.375); // 1,5 · 10,25
  assert.equal(rc.fuseHi, 20); // min(2,4 · 10,25 = 24,6; 20)
  assert.deepEqual(rc.fuseOptions, [16, 20]);
  // sigorta öngörülmüşse denetim geçer
  assert.equal(byCode(checkDesign(design({ parallelGroup: 3, stringFuse: true })), 'PV.REV')[0].ok, true);
  // 1,35 çarpanı: sınır 27 A → gerekmez
  assert.equal(reverseCurrent(MOD, 3, 12.8125, 1.35).required, false);
  assert.equal(byCode(checkDesign(design({ parallelGroup: 3, opts: { revFactor: 1.35 } })), 'PV.REV')[0].ok, true);
  // seri sigorta değeri yoksa: denetlenemedi
  const u = checkDesign(design({ module: { ...MOD, ImaxOCPR_A: undefined } }));
  assert.equal(byCode(u, 'PV.REV')[0].ok, null);
  assert.equal(byCode(u, 'PV.REV')[0].severity, 'unchecked');
});

test('K_I: en az 1,25; büyük K_I Np sınırını düşürür; eksik Isc sınırında giriş akımıyla yaklaşık denetim', () => {
  assert.equal(KI_MIN, 1.25);
  const lo = iscMax(MOD, { kI: 1.1 });
  assert.deepEqual([lo.kI, lo.raised], [1.25, true]);
  const r = checkDesign(design({ opts: { kI: 1.1 } }));
  assert.equal(byCode(r, 'PV.KI')[0].ok, false);
  const L = stringLimits(MOD, INV, SITE, { kI: 1.5 });
  close(L.iscMax, 15.375);
  assert.deepEqual(L.npMax, [2, 2]); // floor(32 / 15,375) = 2
  const r2 = checkDesign(design({ inverter: { ...INV, Isc_max_mppt_A: undefined } }));
  const c = byCode(r2, 'PV.ISC')[0];
  assert.deepEqual([c.ok, c.severity, c.limit], [true, 'ok', 26]);
  const r3 = checkDesign(design({ inverter: { ...INV, Isc_max_mppt_A: undefined, Imax_mppt_A: undefined } }));
  assert.equal(byCode(r3, 'PV.ISC')[0].ok, null);
});

test('MPPT başına ayrı düzen ve normalleştirme', () => {
  const d = normalizeDesign(design({ config: { mppts: [{ ns: 18, np: 2 }, { ns: 12, np: 1 }], nInv: 2 } }));
  assert.deepEqual(d.config, { mppts: [{ ns: 18, np: 2 }, { ns: 12, np: 1 }], nInv: 2 });
  const r = checkDesign(design({ config: { mppts: [{ ns: 18, np: 2 }, { ns: 12, np: 1 }], nInv: 2 } }));
  assert.deepEqual([r.totals.modules, r.totals.strings], [96, 6]); // (36 + 12) · 2
  close(r.totals.ratio, 0.96); // 96 · 400 / 40000
  assert.equal(byCode(r, 'PV.DCAC')[0].ok, true);
  // üç MPPT kullanılmaya çalışılırsa hata
  const r2 = checkDesign(design({ config: { mppts: [{ ns: 10, np: 1 }, { ns: 10, np: 1 }, { ns: 10, np: 1 }] } }));
  assert.equal(byCode(r2, 'PV.MPPT')[0].ok, false);
  assert.equal(normalizeDesign({ inverter: INV, config: { ns: '15', np: [2, 1] } }).config.mppts[1].np, 1);
  assert.deepEqual(checkDesign({ module: {}, inverter: INV }).errors.length > 0, true);
});

test('stringOptions: Ns 6…20, Np 1…2, 1–2 MPPT (60 seçenek); hedef DC/AC 1,15 → 14 × 2 × 2', () => {
  const o = stringOptions(MOD, INV, SITE, {}, { max: 5 });
  assert.equal(o.total, 60); // 15 Ns · 2 MPPT seçeneği · 2 Np
  assert.deepEqual([o.options[0].ns, o.options[0].np, o.options[0].mpptsUsed], [14, 2, 2]);
  close(o.options[0].ratio, 1.12); // 56 · 400 / 20000
  assert.ok(o.options.every((x) => x.ns >= 6 && x.ns <= 20));
  // uyumsuz eşleşme: MPPT penceresi dar → seçenek yok
  const none = stringOptions(MOD, { ...INV, Vmppt_min_V: 990, Vmppt_max_V: 1000 }, SITE);
  assert.equal(none.options.length, 0);
});

// ---------------------------------------------------------------- kural paketi

test('"pv" kural paketi: proje tasarımlarından bulgu, kararlı kimlik, geçen denetim bulgu üretmez', () => {
  registerPvPack();
  assert.ok(getPack('pv')?.builtin);
  assert.equal(PV_PACK.rules.length, Object.keys(PV_CODES).length);
  const bad = design({ id: 'b1', name: 'Kötü', config: { ns: 21, np: 2 } });
  const project = { list: [], ext: { pvstrings: { designs: [design(), bad] } } };
  const res = evaluate({ project }, { packs: ['pv'] });
  const codes = res.findings.map((f) => f.code);
  assert.ok(codes.includes('PV.VOC.INV') && codes.includes('PV.DCAC'));
  const voc = res.findings.filter((f) => f.code === 'PV.VOC.INV');
  assert.equal(voc.length, 2); // yalnız "Kötü" tasarımın 2 MPPT'si
  assert.ok(voc.every((f) => f.severity === 'error' && /Kötü/.test(f.message) && f.pack === 'pv'));
  const again = evaluate({ project }, { packs: ['pv'] });
  assert.deepEqual(again.findings.map((f) => f.id).sort(), res.findings.map((f) => f.id).sort());
  assert.deepEqual(designFindings({ id: 'x', module: {}, inverter: {} })[0].code, 'PV.INPUT');
  assert.equal(evaluate({ project: { list: [] } }, { packs: ['pv'] }).findings.length, 0);
});

test('pvSummary ve özet metinleri', () => {
  assert.match(pvSummary({ kind: 'PV_INVERTER', pv: INV }), /20 kW AC, 2 MPPT, MPPT 200–1.000 V/);
  assert.equal(pvSummary({ kind: 'MCB', pv: {} }), '');
});
