// Otomatik genel / acil armatür yerleşimi ve EN 50172 belgeleri — saf modüller (src/light/autolayout.js, emerg-auto.js,
// emerg-doc.js). Armatürler kurgusal Lambert tipleridir (gerçek ürün verisi değildir).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildRoom, lumenFromRoom, pointInRing, calcSurfaces } from '../src/light/room.js';
import { surfaceGrid } from '../src/light/calcsurf.js';
import { gridLayout } from '../src/lighting.js';
import { luminousFlux } from '../src/photometry.js';
import { prepareScene, illuminanceAt } from '../src/light/illum.js';
import {
  autoLayout, sampleGeneralType, gridPoints, shrGrid, shrMinCounts, verifyLayout, layoutSummary, hmOf, mountZ, bbox, AUTO_DEFAULTS,
} from '../src/light/autolayout.js';
import {
  placeEmergency, spacingTable, areaSpacing, directionChanges, routeFrame, project, pointAt, placementSummary,
} from '../src/light/emerg-auto.js';
import { sampleEmergencyType, emergencyTypes, evalRoute, emphasisCheck, antiPanic, toFindings, DEFAULT_RULES } from '../src/light/emergency.js';
import {
  validateProfile, parseProfileJson, markVerified, requiredDuration, batterySizing, testPlan, testLogRows, luminaireRows, profileRows,
  reportSources, DEFAULT_EN50172, DEFAULT_TR, parseDate, addMonths, isoDate, trDate, usageOptions, trValue,
} from '../src/light/emerg-doc.js';
import { parseVform, composeBook, bookPdf, SOURCES as BUILTIN_SOURCES } from '../src/reports.js';

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `beklenen ${b}, bulunan ${a}`);
const office = (def = {}) => buildRoom({ ring: [0, 0, 10, 0, 10, 8, 0, 8], def: { H: 3, wp: 0.85, ...def } }).room;
const emType = (F = 200) => emergencyTypes([sampleEmergencyType(F)], {})[0];
const errWarn = (fs0) => fs0.filter((f) => f.severity === 'error' || f.severity === 'warning');

// ---------------------------------------------------------------- ARMYERLES

test('örnek genel tip: Lambert, akı integrali Φ, kurgusal olarak işaretli', () => {
  const T = sampleGeneralType(4000);
  near(luminousFlux(T.ph), 4000, 5e-3);
  assert.ok(T.sample);
  assert.match(T.name, /Kurgusal örnek/);
});

test('ızgara: yarım aralık kenar payı, SHR sınırı sıra/sütun ekler, lighting.js gridLayout ile aynı yerleşim', () => {
  const ring = [0, 0, 10, 0, 10, 8, 0, 8];
  const g = gridPoints(ring, bbox(ring), 5, 4);
  assert.equal(g.points.length, 20);
  near(g.points[0][0], 1); near(g.points[0][1], 1); near(g.sx, 2); near(g.sy, 2);
  // gridLayout ile aynı (SHR sınırı bağlayıcı değilse)
  const gl = gridLayout(ring, bbox(ring), 12);
  const sg = shrGrid(ring, 12, { hm: 2.15, shrMax: 1.5 });
  assert.deepEqual(sg.points, gl.points);
  assert.equal(sg.shrLimited, false);
  // uzun dar koridor: N = 2 → aralık 10 m olurdu; SHR 1,5 · 2,15 = 3,225 m → en az 7 sütun
  const corr = [0, 0, 20, 0, 20, 2, 0, 2];
  const c = shrGrid(corr, 2, { hm: 2.15, shrMax: 1.5 });
  assert.ok(c.shrLimited);
  assert.ok(c.sx <= 1.5 * 2.15 + 1e-9 && c.sy <= 1.5 * 2.15 + 1e-9);
  assert.equal(c.nx, shrMinCounts(20, 2, 2.15, 1.5).nx);
  assert.equal(c.nx, 7);
});

test('KABUL: 10×8 m ofis, 500 lx hedef → hesaplanan Em ≥ 500 lx ve U0 ≥ 0,6 (lümen + SHR + doğrudan doğrulama)', () => {
  const room = office();
  for (const F of [3000, 4000, 5000]) {
    const r = autoLayout(room, { type: sampleGeneralType(F), E: 500, U0min: 0.6, MF: 0.8 });
    assert.ok(r.ok, layoutSummary(r));
    assert.ok(r.verify.Em >= 500, `Em ${r.verify.Em}`);
    assert.ok(r.verify.U0 >= 0.6, `U0 ${r.verify.U0}`);
    assert.ok(r.shr <= AUTO_DEFAULTS.shrMax + 1e-9);
    assert.ok(r.points.every(([x, y]) => pointInRing(room.ring, x, y)));
    // lümen yöntemi gerçekten lighting.js'ten: N = ⌈E·A/(Φ·UF·MF)⌉
    const lm = lumenFromRoom(room, { E: 500, phi: r.phi, UF: r.UF, MF: 0.8 });
    assert.equal(r.lumen.N, lm.N);
    near(r.phi, F, 5e-3);
    // bağımsız denetim: doğrulama değerleri illum.js ile çalışma düzleminde elle hesaplanan doğrudan bileşen + dolaylı
    const sc = prepareScene(r.points.map(([x, y]) => ({ x, y, z: mountZ(room), type: sampleGeneralType(F) })), [], { MF: 0.8 });
    const G = surfaceGrid(calcSurfaces(room, { ceiling: false, wallSurfaces: false })[0]);
    const vals = G.pts.map((p) => illuminanceAt(sc, [p.x, p.y, p.z]) + r.verify.Eind);
    near(vals.reduce((a, b) => a + b, 0) / vals.length, r.verify.Em, 1e-9);
    near(Math.min(...vals), r.verify.Emin, 1e-9);
    assert.equal(G.band, 0.5, 'EN 12464-1 kenar bandı');
  }
});

test('doğrulama düzeltmesi: UF fazla verilirse (lümen yöntemi az armatür bulur) sıra/sütun eklenir; az verilirse bir sıra eksiltilir', () => {
  const room = office();
  const T = sampleGeneralType(4000);
  const over = autoLayout(room, { type: T, E: 500, UF: 1.6, MF: 0.8 });
  assert.ok(over.steps.length >= 2, JSON.stringify(over.steps));
  assert.equal(over.steps[0].ok, false);
  assert.ok(over.ok);
  assert.ok(over.steps.slice(1).every((s) => /\+1/.test(s.why)));
  const under = autoLayout(room, { type: T, E: 500, UF: 0.45, MF: 0.8 });
  assert.ok(under.ok);
  if (under.steps.length > 1) {
    assert.match(under.steps[1].why, /−1/);
    assert.ok(under.n < under.steps[0].n);
  }
  assert.ok(under.steps.length <= 2, 'yalnız ±1 sıra/sütun');
  // seçilen ızgaranın doğrulaması verifyLayout ile aynı
  const v = verifyLayout(room, T, gridPoints(room.ring, bbox(room.ring), under.nx, under.ny).points, { MF: 0.8 });
  near(v.Em, under.verify.Em, 1e-9);
  assert.ok(under.shr <= 1.5 + 1e-9 && 10 / under.nx <= 1.5 * hmOf(room) + 1e-9);
});

test('L biçimli oda ve dolaylı bileşen kapalı: noktalar oda içinde, Edir = Em', () => {
  const { room } = buildRoom({ ring: [0, 0, 12, 0, 12, 5, 5, 5, 5, 10, 0, 10], def: { H: 2.8, wp: 0.8 } });
  const r = autoLayout(room, { type: sampleGeneralType(3500), E: 300, U0min: 0.4, indirect: false });
  assert.ok(r.points.length > 0 && r.points.every(([x, y]) => pointInRing(room.ring, x, y)));
  near(r.verify.Edir, r.verify.Em, 1e-9);
  assert.equal(r.verify.Eind, 0);
  assert.throws(() => autoLayout(room, { E: 300 }), /tip/);
  assert.throws(() => autoLayout(buildRoom({ ring: [0, 0, 4, 0, 4, 4, 0, 4], def: { H: 3, wp: 0.85, su: 2.5 } }).room, { type: sampleGeneralType() }), /hm/);
});

// ---------------------------------------------------------------- ACILYERLES

test('merkez hattı geometrisi: çerçeve, izdüşüm, yön değişimleri', () => {
  const F = routeFrame([[0, 0], [10, 0], [10, 5], [15, 10]]);
  near(F.L, 15 + Math.hypot(5, 5));
  assert.deepEqual(pointAt(F, 12), [10, 2]);
  const p = project(F, 4, 1);
  near(p.s, 4); near(p.d, 1);
  const dc = directionChanges([[0, 0], [10, 0], [10, 5], [15, 10], [20, 13]], 30);
  assert.deepEqual(dc.map((c) => Math.round(c.angle)), [90, 45]);
});

test('aralık tablosu: S sınırında evalRoute geçer, biraz üstünde kalır; uç payı Se; çok zayıf armatür "weak"', () => {
  const T = emType(200);
  const S = spacingTable(T, { h: 2.8, width: 1.2, MF: 0.8 });
  assert.ok(S.S > 1 && S.Se > 0 && S.Se <= S.S / 2 + 1e-9);
  const run = (s) => {
    const sc = prepareScene([0, s, 2 * s, 3 * s, 4 * s].map((x) => ({ x, y: 0, z: 2.8, type: T })), [], { MF: 0.8 });
    return evalRoute(sc, { pts: [[0, 0], [4 * s, 0]], width: 1.2 }, { step: Math.min(0.5, s / 2) }).ok;
  };
  assert.ok(run(S.S * 0.99));
  assert.ok(!run(S.S * 1.05));
  // daha yüksek akı → daha büyük aralık
  assert.ok(spacingTable(emType(400), { h: 2.8, width: 1.2 }).S > S.S);
  assert.equal(spacingTable(emType(2), { h: 2.8, width: 1.2 }).weak, true);
  const A = areaSpacing(T, { h: 2.8 });
  assert.ok(A.S > 1);
});

test('KABUL: kaçış yolunda otomatik yerleşim sonrası EN 1838 bulgusu 0 (bağımsız denetimle)', () => {
  const T = emType(200);
  const routes = [{ pts: [[0, 0], [24, 0], [24, 18]], width: 1.2, label: 'K1' }, { pts: [[0, 3], [0, 14]], width: 3, label: 'K2 (geniş)' }];
  const points = [{ x: 24.4, y: 18.6, kind: 'cikis', label: 'Çıkış' }, { x: 12, y: 1.3, kind: 'yangin', label: 'YS-1' }, { x: 5, y: -1, kind: 'alarm', label: 'AB-1' }];
  const areas = [{ ring: [30, 0, 46, 0, 46, 12, 30, 12], label: 'Salon' }];
  const res = placeEmergency({ routes, points, areas, type: T, h: 2.8, MF: 0.8 });
  assert.ok(res.ok, `${placementSummary(res, routes)} — ${res.findings.map((f) => f.message).join(' | ')}`);
  assert.equal(res.findings.length, 0);
  // bağımsız denetim: aynı armatürlerle emergency.js
  const sc = prepareScene(res.placed.map((p) => ({ x: p.x, y: p.y, z: p.z, type: T })), [], { MF: 0.8 });
  const results = [
    ...routes.map((r) => evalRoute(sc, r)),
    ...areas.map((a) => antiPanic(sc, a)),
    ...emphasisCheck(sc, [...points, ...res.autoPoints]),
  ];
  assert.deepEqual(errWarn(toFindings(results)).map((f) => f.message), []);
  // zorunlu noktalar: köşe (24, 0) ve vurgu noktalarına ≤ 2 m armatür
  for (const p of [{ x: 24, y: 0 }, ...points]) assert.ok(res.placed.some((q) => Math.hypot(q.x - p.x, q.y - p.y) <= 2 + 1e-9), JSON.stringify(p));
  assert.ok(res.placed.some((p) => p.reason === 'yon'));
  assert.ok(res.placed.some((p) => p.reason === 'aralik' || p.reason === 'uc'));
  assert.ok(res.placed.every((p) => Math.abs(p.z - 2.8) < 1e-9));
  // mevcut armatürler hesaba katılır: aynı yerleşim mevcutken yeni armatür gerekmez
  const again = placeEmergency({ routes, points, areas, type: T, h: 2.8, MF: 0.8, existing: res.placed.map((p) => ({ x: p.x, y: p.y, z: p.z, type: T })) });
  assert.equal(again.placed.length, 0);
  assert.ok(again.ok);
});

test('zayıf armatür: yineleme sınırında durur, bulgular raporlanır (sonsuz döngü yok)', () => {
  const res = placeEmergency({ routes: [{ pts: [[0, 0], [10, 0]], width: 1 }], type: emType(1), h: 4, maxIter: 10 });
  assert.equal(res.ok, false);
  assert.ok(res.weak);
  assert.ok(res.findings.length > 0);
  assert.ok(res.iterations <= 10);
  assert.throws(() => placeEmergency({ routes: [] }), /tip/);
});

// ---------------------------------------------------------------- EN 50172 / TR profili

test('profiller: gömülü EN 50172 ve TR yangın profili geçerli, {surum, kaynak_madde, kullanici_dogruladi} taşır ve doğrulanmamış', () => {
  for (const [p, kind] of [[DEFAULT_EN50172, 'en'], [DEFAULT_TR, 'tr']]) {
    assert.deepEqual(validateProfile(p, kind), []);
    assert.ok(p.surum && p.kaynak_madde);
    assert.equal(p.kullanici_dogruladi, false);
  }
  for (const r of DEFAULT_TR.degerler) { assert.ok(r.kaynak_madde); assert.equal(r.kullanici_dogruladi, false); }
  for (const t of DEFAULT_EN50172.testler) { assert.ok(t.kaynak_madde); assert.equal(t.kullanici_dogruladi, false); }
  // dosya diskte de aynı (JSON içe aktarma)
  assert.deepEqual(JSON.parse(fs.readFileSync(new URL('../data/regs/emergency/tr-yangin.json', import.meta.url), 'utf8')), DEFAULT_TR);
  const v = markVerified(DEFAULT_TR, true);
  assert.equal(v.kullanici_dogruladi, true);
  assert.ok(v.degerler.every((r) => r.kullanici_dogruladi === true));
  assert.equal(DEFAULT_TR.kullanici_dogruladi, false, 'özgün nesne değişmez');
  assert.match(parseProfileJson('{', 'tr').errors[0], /JSON/);
  assert.ok(parseProfileJson(JSON.stringify({ surum: 'x', kaynak_madde: 'y' }), 'tr').errors.some((e) => /kullanici_dogruladi/.test(e)));
  assert.ok(usageOptions().konaklama);
  assert.equal(trValue(DEFAULT_TR, 'sure_min_dk').value, 60);
});

test('gerekli özerklik süresi = kaynakların en büyüğü; merkezi akü C = ΣP·t/(U·η·DoD)·k', () => {
  assert.equal(requiredDuration({ use: 'genel', rules: DEFAULT_RULES }).min, 60);
  const r = requiredDuration({ use: 'konaklama', rules: DEFAULT_RULES });
  assert.equal(r.min, 180);
  assert.match(r.governing.src, /Konaklama/);
  const tr = JSON.parse(JSON.stringify(DEFAULT_TR));
  tr.degerler.find((d) => d.anahtar === 'sure_min_dk').deger = 90;
  assert.equal(requiredDuration({ tr, use: 'genel' }).min, 90);
  tr.degerler.find((d) => d.anahtar === 'sure_min_dk').deger = null;
  assert.equal(requiredDuration({ tr, use: 'genel', en: { ozerklik: { varsayilan_dk: 45, kullanimlar: [] } } }).min, 45);
  const b = batterySizing({ loads: [{ P: 3, n: 30 }, { P: 10 }], tMin: 60, U: 24, eta: 0.9, DoD: 0.8, aging: 1.25 });
  near(b.P, 100); near(b.Wh, 100); near(b.Ah, (100 / (24 * 0.9 * 0.8)) * 1.25);
  const b3 = batterySizing({ P: 100, tMin: 180, U: 24 });
  near(b3.Ah, ((300 / (24 * DEFAULT_EN50172.aku.eta * DEFAULT_EN50172.aku.DoD)) * DEFAULT_EN50172.aku.yaslanma));
  assert.throws(() => batterySizing({ P: 1, tMin: 60, U: 0 }), /gerilim/);
});

test('test çizelgesi: aylık + yıllık (yıllık ayında aylık yok), ay sonu, merkezi sistemde günlük; kayıt eşleme', () => {
  assert.equal(isoDate(addMonths(parseDate('2026-01-31'), 1)), '2026-02-28');
  assert.equal(trDate(parseDate('05.03.2026')), '05.03.2026');
  assert.equal(parseDate('2026-02-30'), null);
  const plan = testPlan({ start: '2026-01-31', years: 1, durationMin: 180 });
  assert.equal(plan.filter((p) => p.kind === 'aylik').length, 11);
  assert.equal(plan.filter((p) => p.kind === 'yillik').length, 1);
  assert.equal(plan.find((p) => p.kind === 'yillik').date, '2027-01-31');
  assert.match(plan.find((p) => p.kind === 'yillik').duration, /180 dk/);
  assert.equal(plan[0].date, '2026-02-28');
  assert.ok(!plan.some((p) => p.kind === 'gunluk'));
  const central = testPlan({ start: '2026-01-01', years: 2, central: true });
  assert.equal(central[0].kind, 'gunluk');
  assert.match(central[0].dateText, /her gün/);
  assert.equal(central.filter((p) => p.kind === 'yillik').length, 2);
  const log = testLogRows(plan, [{ date: '2026-03-02', kind: 'aylik', result: 'uygun', by: 'Teknisyen A' }, { date: '2026-06-10', kind: 'ariza', result: 'duzeltildi', note: 'Armatür A3 aküsü' }, { date: 'yok' }]);
  const m = log.find((r) => r.doneText === '02.03.2026');
  assert.equal(m.kind, 'aylik'); assert.equal(m.result, 'Uygun'); assert.equal(m.date, '2026-02-28'); assert.equal(m.status, 'yapıldı');
  assert.ok(log.some((r) => !r.planned && r.test === 'Arıza / onarım' && r.result === 'Arıza giderildi'));
  assert.equal(log.length, plan.length + 1);
  assert.throws(() => testPlan({ start: 'dün' }), /tarih/);
});

test('KABUL: belge PDF\'inde acil armatür listesi ve test kayıt defteri (forms/emergency/*.vform, rapor kaynakları)', async () => {
  const T = emType(200);
  const res = placeEmergency({ routes: [{ pts: [[0, 0], [20, 0]], width: 1.2 }], points: [{ x: 20, y: 0.5, kind: 'cikis' }], type: T, h: 2.8 });
  const instances = res.placed.map((p, i) => ({ x: p.x, y: p.y, z: p.z, type: T, uid: `u${i}`, reason: p.label }));
  const plan = testPlan({ start: '2026-01-15', years: 1, durationMin: 60 });
  const data = { instances, plan, records: [{ date: '2026-02-16', kind: 'aylik', result: 'uygun', by: 'A' }], en: DEFAULT_EN50172, tr: DEFAULT_TR, use: 'genel', rules: DEFAULT_RULES, requiredMin: 60 };
  const sources = reportSources(() => data);
  const dir = new URL('../forms/emergency/', import.meta.url);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.vform'));
  assert.deepEqual(files.sort(), ['acil-armatur-listesi.vform', 'acil-ozerklik.vform', 'acil-test-defteri.vform']);
  const forms = files.map((f) => {
    const r = parseVform(fs.readFileSync(new URL(f, dir), 'utf8'), { sources: { ...BUILTIN_SOURCES, ...sources } });
    assert.deepEqual(r.errors, [], f); assert.deepEqual(r.warnings, [], f);
    assert.equal(`${r.form.id}.vform`, f);
    assert.match(r.form.description, /[Jj]enerik/);
    return r.form;
  });
  const book = composeBook(forms, { doc: null, data: {}, project: { list: [] }, revisions: [] }, { sources });
  const part = (id) => book.parts.find((p) => p.rep?.form.id === id);
  const lum = part('acil-armatur-listesi'), logp = part('acil-test-defteri'), prof = part('acil-ozerklik');
  assert.equal(lum.rep.rows.length, res.placed.length);
  assert.ok(lum.rep.rows.every((r) => r.durationOk === 'uygun' && r.type === T.id));
  assert.equal(logp.rep.rows.length, plan.length);
  assert.ok(logp.rep.rows.some((r) => r.result === 'Uygun'));
  assert.ok(prof.rep.rows.some((r) => /GEREKLİ/.test(r.param) && r.value === '60 dk'));
  assert.ok(prof.rep.rows.some((r) => /doğrulanmalı/.test(r.verified)));
  const bytes = await bookPdf(book, { title: 'Acil belgeler' });
  const s = Buffer.from(bytes).toString('latin1');
  assert.ok(s.startsWith('%PDF'));
  const pages = (s.match(/\/Type \/Page /g) || []).length;
  assert.equal(pages, book.pageCount);
  assert.ok(pages >= 3);
  const titles = [...s.matchAll(/\/Title <FEFF([0-9A-Fa-f]+)>/g)].map((m) => String.fromCharCode(...m[1].match(/.{4}/g).map((x) => parseInt(x, 16))));
  assert.ok(titles.includes('ACİL ARMATÜR LİSTESİ'), titles.join(' | '));
  assert.ok(titles.includes('ACİL AYDINLATMA TEST KAYIT DEFTERİ'), titles.join(' | '));
  // luminaireRows / profileRows doğrudan
  assert.equal(luminaireRows([]).length, 0);
  assert.ok(profileRows({ battery: batterySizing({ P: 30, tMin: 60, U: 24 }), central: true }).some((r) => /Ah/.test(r.value)));
});
