// Yol aydınlatması sınıfları (src/road/classes.js): EN 13201-2 null şablonu, şema doğrulama, '–' denetimi,
// CEN/TR 13201-1 sihirbazı, TEDAŞ profili (Çizelge 2 satırları, kavşak kuralı) ve doğrulanmamış tablo uyarıları.
// Sayısal sınırlar ve ağırlıklar KURGUSAL test değerleridir (standart değerleri değildir; standart metni telifli).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseClass, isValidClass, familyClasses, familyLabel, FAMILIES, DASH,
  validateClassRules, normalizeClassRules, DEFAULT_CLASS_RULES, DEFAULT_CLASS_RULES_JSON, classLimits, checkClass,
  wizardParams, selectClass,
  validateTedasProfile, normalizeTedasProfile, DEFAULT_TEDAS_PROFILE, DEFAULT_TEDAS_PROFILE_JSON, tedasRowClass, junctionClass, classWizard,
} from '../src/road/classes.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const hasWarn = (ws, re) => ws.some((w) => re.test(w));

/** Şablondan, sınırları KURGUSAL sayılarla doldurulmuş ve doğrulanmış kural kopyası */
function filledRules() {
  const j = clone(DEFAULT_CLASS_RULES_JSON);
  j.dogrulandi = true;
  const M = j.baskilar['2015'].aileler.M.siniflar;
  M.M3 = { L_ort: 1.0, Uo: 0.4, Ul: 0.6, fTI: 15, REI: 0.3 };
  const C = j.baskilar['2015'].aileler.C.siniflar;
  C.C2 = { E_ort: 20, Uo: 0.4 };
  j.secim.dogrulandi = true;
  for (const fam of Object.values(j.secim.aileler)) for (const p of fam.parametreler) p.secenekler.forEach((o, i) => { o.vw = i === 0 ? 1 : i === 1 ? 0.5 : 0; });
  return j;
}

// ------------------------------------------------------------------ sınıf adları

test('parseClass: geçerli aileler ve aralıklar', () => {
  assert.deepEqual(parseClass('M1'), { family: 'M', n: 1 });
  assert.deepEqual(parseClass('c0'), { family: 'C', n: 0 });
  assert.deepEqual(parseClass('SC9'), { family: 'SC', n: 9 });
  assert.equal(parseClass('M0'), null);
  assert.equal(parseClass('M7'), null);
  assert.equal(parseClass('C6'), null);
  assert.equal(parseClass('P8'), null);
  assert.equal(parseClass('X1'), null);
  assert.equal(parseClass(null), null);
  assert.ok(isValidClass('HS4') && !isValidClass('HS5'));
  assert.deepEqual(familyClasses('C'), ['C0', 'C1', 'C2', 'C3', 'C4', 'C5']);
  assert.equal(familyClasses('Q').length, 0);
  assert.ok(familyLabel('M').length > 0);
});

// ------------------------------------------------------------------ şablon

test('şablon: geçerli, iki baskı, bütün sınırlar ve ağırlıklar null, doğrulanmamış', () => {
  const v = validateClassRules(DEFAULT_CLASS_RULES_JSON);
  assert.deepEqual(v.errors, []);
  assert.ok(v.ok);
  const R = DEFAULT_CLASS_RULES;
  assert.equal(R.verified, false);
  assert.deepEqual(Object.keys(R.editions).sort(), ['2015', '2026']);
  assert.equal(R.defaultEdition, '2015');
  assert.equal(R.editions['2026'].draft, true);
  for (const e of Object.values(R.editions)) {
    for (const [fam, fd] of Object.entries(e.families)) {
      assert.deepEqual(Object.keys(fd.classes), familyClasses(fam), `${e.key}/${fam} sınıf listesi`);
      for (const lim of Object.values(fd.classes)) for (const v2 of Object.values(lim)) assert.equal(v2, null);
    }
  }
  assert.ok(R.editions['2015'].families.M.criteria.some((c) => c.key === 'fTI' && c.dir === 'max'));
  assert.ok(R.editions['2026'].families.M.criteria.some((c) => c.key === 'fTI' && c.dir === 'max'));
  for (const w of Object.values(R.wizard.families)) for (const p of w.params) for (const o of p.options) assert.equal(o.vw, null);
});

// ------------------------------------------------------------------ şema doğrulama

test('şema doğrulama: geçersiz sınıf reddedilir', () => {
  const j = clone(DEFAULT_CLASS_RULES_JSON);
  j.baskilar['2015'].aileler.M.siniflar.M9 = { L_ort: null, Uo: null, Ul: null, fTI: null, REI: null };
  j.baskilar['2015'].aileler.C.siniflar.M1 = { E_ort: null, Uo: null };
  const v = validateClassRules(j);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => e.includes('M9')));
  assert.ok(v.errors.some((e) => e.includes('M1') && e.includes('aileler.C')));
  // hata varsa programla gelen şablon kullanılır
  assert.equal(v.rules.editions['2015'].families.M.classes.M9, undefined);
});

test('şema doğrulama: eksik alan reddedilir', () => {
  const j = clone(DEFAULT_CLASS_RULES_JSON);
  delete j.baskilar['2015'].aileler.M.siniflar.M2.Uo;
  const v = validateClassRules(j);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => e.includes('M2.Uo')), v.errors.join('\n'));
  const j2 = clone(DEFAULT_CLASS_RULES_JSON);
  delete j2.baskilar;
  assert.ok(validateClassRules(j2).errors.some((e) => e.includes('baskilar')));
  const j3 = clone(DEFAULT_CLASS_RULES_JSON);
  delete j3.surum;
  assert.ok(validateClassRules(j3).errors.some((e) => e.includes('surum')));
});

test('şema doğrulama: sürüm ve şema uyuşmazlığı reddedilir', () => {
  const j = clone(DEFAULT_CLASS_RULES_JSON);
  j.surum = 2;
  const v = validateClassRules(j);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => /Sürüm uyuşmazlığı: 2/.test(e)));
  const j2 = clone(DEFAULT_CLASS_RULES_JSON);
  j2.sema = 'baska-sema';
  assert.ok(validateClassRules(j2).errors.some((e) => /Şema uyuşmazlığı/.test(e)));
});

test('şema doğrulama: değer türleri, yön, aile, varsayılan baskı, sihirbaz', () => {
  const j = clone(DEFAULT_CLASS_RULES_JSON);
  j.baskilar['2015'].aileler.M.siniflar.M1.L_ort = 'iki';
  j.baskilar['2015'].aileler.M.siniflar.M2.Uo = 1.5;
  j.baskilar['2015'].aileler.C.olcutler[0].yon = 'esit';
  j.baskilar['2015'].aileler.Z = { olcutler: [], siniflar: {} };
  j.varsayilan_baski = '1999';
  j.secim.aileler.M.parametreler[0].secenekler[0].vw = 'bir';
  j.secim.aileler.M.yuvarlama = 'rastgele';
  const v = validateClassRules(j);
  for (const re of [/M1\.L_ort/, /M2\.Uo/, /olcutler\[0\]\.yon/, /aileler\.Z/, /1999/, /vw/, /yuvarlama/]) assert.ok(v.errors.some((e) => re.test(e)), `${re} bekleniyordu:\n${v.errors.join('\n')}`);
  assert.equal(validateClassRules(null).ok, false);
  assert.equal(validateClassRules([1]).ok, false);
});

// ------------------------------------------------------------------ denetim

test('null sınırda denetim “–” ve uyarı verir, sonuç belirsiz', () => {
  const r = checkClass(DEFAULT_CLASS_RULES, 'M3', { L_ort: 1.2, Uo: 0.5, Ul: 0.7, fTI: 10, REI: 0.4 });
  assert.equal(r.ok, null);
  assert.equal(r.rows.length, 5);
  for (const row of r.rows) { assert.equal(row.limitText, DASH); assert.equal(row.ok, null); }
  assert.ok(hasWarn(r.warnings, /sınır değeri girilmemiş/));
  assert.ok(hasWarn(r.warnings, /doğrulanmamış/));
});

test('dolu sınırla denetim: min/max yönü, geçer/kalır, eksik hesap değeri', () => {
  const v = validateClassRules(filledRules());
  assert.deepEqual(v.errors, []);
  const R = v.rules;
  const pass = checkClass(R, 'M3', { L_ort: 1.0, Uo: 0.45, Ul: 0.6, fTI: 15, REI: 0.35 });
  assert.equal(pass.ok, true);
  assert.equal(pass.warnings.length, 0);
  const failTi = checkClass(R, 'M3', { L_ort: 1.1, Uo: 0.45, Ul: 0.6, fTI: 15.5, REI: 0.35 });
  assert.equal(failTi.ok, false);
  assert.equal(failTi.rows.find((x) => x.key === 'fTI').ok, false);
  const failL = checkClass(R, 'M3', { L_ort: 0.99, Uo: 0.45, Ul: 0.6, fTI: 10, REI: 0.35 });
  assert.equal(failL.rows.find((x) => x.key === 'L_ort').ok, false);
  const partial = checkClass(R, 'M3', { L_ort: 1.1, Uo: 0.45 });
  assert.equal(partial.ok, null);
  assert.ok(hasWarn(partial.warnings, /hesap değeri yok/));
  const c2 = checkClass(R, 'C2', { E_ort: 25, Uo: 0.5 });
  assert.equal(c2.ok, true);
  // aynı sınıf 2026 baskısında hâlâ null → “–” ve taslak uyarısı
  const d = checkClass(R, 'M3', { L_ort: 1.1 }, { edition: '2026' });
  assert.equal(d.ok, null);
  assert.ok(hasWarn(d.warnings, /taslak/));
  assert.equal(classLimits(R, 'M3').criteria.find((c) => c.key === 'fTI').limit, 15);
  assert.equal(classLimits(R, 'M3', '1999'), null);
  const unk = checkClass(R, 'M9', {});
  assert.equal(unk.ok, null);
  assert.ok(hasWarn(unk.warnings, /tanımlı değil/));
});

test('dogrulandi:false olduğunda sonuçta uyarı çıkar (dolu sınırlarla bile)', () => {
  const j = filledRules();
  j.dogrulandi = false;
  const R = normalizeClassRules(j);
  const r = checkClass(R, 'M3', { L_ort: 1.0, Uo: 0.45, Ul: 0.6, fTI: 15, REI: 0.35 });
  assert.equal(r.ok, true);
  assert.ok(hasWarn(r.warnings, /Kural tablosu doğrulanmamış/));
});

// ------------------------------------------------------------------ CEN/TR 13201-1 sihirbazı

test('sihirbaz: şablonda ağırlıklar null → sınıf yok, uyarı', () => {
  const params = wizardParams(DEFAULT_CLASS_RULES, 'M');
  assert.ok(params.length >= 6);
  assert.ok(params.every((p) => p.label && p.options.every((o) => o.label)));
  const choices = Object.fromEntries(params.map((p) => [p.key, p.options[0].key]));
  const r = selectClass(DEFAULT_CLASS_RULES, 'M', choices);
  assert.equal(r.cls, null);
  assert.ok(hasWarn(r.warnings, /vw/));
  assert.ok(hasWarn(r.warnings, /doğrulanmamış/));
  assert.ok(hasWarn(selectClass(DEFAULT_CLASS_RULES, 'HS', {}).warnings, /seçim tablosu yok/));
});

test('sihirbaz: sınıf no = taban − ΣVW, yuvarlama ve kırpma', () => {
  const j = filledRules();
  const R = normalizeClassRules(j);
  const params = wizardParams(R, 'M');
  // her parametrede vw=0 seçeneği (yoksa ilk seçenek)
  const zeroChoices = Object.fromEntries(params.map((p) => [p.key, p.options.find((o) => o.vw === 0)?.key ?? p.options[0].key]));
  const vw0 = params.reduce((s, p) => s + (p.options.find((o) => o.key === zeroChoices[p.key]).vw), 0);
  const r0 = selectClass(R, 'M', zeroChoices);
  assert.equal(r0.vws, vw0);
  assert.equal(r0.cls, 'M' + Math.floor(6 - vw0));
  // ilk parametrede vw=1 seçeneği
  const c1 = { ...zeroChoices, [params[0].key]: params[0].options[0].key };
  const r1 = selectClass(R, 'M', c1);
  assert.equal(r1.vws, vw0 + 1);
  assert.equal(r1.raw, 6 - vw0 - 1);
  // 0,5'lik ağırlık: 'asagi' daha sıkı (küçük numara), 'yukari' bir üst numara
  const half = { ...zeroChoices, [params[0].key]: params[0].options[1].key };
  const rh = selectClass(R, 'M', half);
  assert.equal(rh.raw, 6 - vw0 - 0.5);
  assert.equal(rh.cls, 'M' + Math.floor(rh.raw));
  j.secim.aileler.M.yuvarlama = 'yukari';
  assert.equal(selectClass(normalizeClassRules(j), 'M', half).cls, 'M' + Math.ceil(rh.raw));
  // hepsi vw=1 → aralık dışı, M1'e kırpılır
  const all1 = Object.fromEntries(params.map((p) => [p.key, p.options[0].key]));
  const rmax = selectClass(R, 'M', all1);
  assert.equal(rmax.cls, 'M1');
  assert.ok(hasWarn(rmax.warnings, /kırpıldı/));
  // eksik seçim
  const miss = selectClass(R, 'M', { [params[0].key]: params[0].options[0].key });
  assert.equal(miss.cls, null);
  assert.ok(miss.missing.length === params.length - 1);
  // C ailesi C0'a kadar inebilir
  const cAll = Object.fromEntries(wizardParams(R, 'C').map((p) => [p.key, p.options[0].key]));
  assert.equal(selectClass(R, 'C', cAll).cls, 'C0');
});

// ------------------------------------------------------------------ TEDAŞ profili

/** Kullanıcının kendi nüshasından doldurduğunu varsayan KURGUSAL Çizelge 2 profili */
function filledProfile() {
  const j = clone(DEFAULT_TEDAS_PROFILE_JSON);
  j.dogrulandi = true;
  j.kavsak.dogrulandi = true;
  j.cizelge2.satirlar = [
    { id: 'r1', ad: 'Örnek yol türü 1', sinif: 'M2' },
    { id: 'r2', ad: 'Örnek yol türü 2', sinif: 'M3' },
    { id: 'r3', ad: 'Örnek yol türü 3', sinif: 'M5' },
    { id: 'r4', ad: 'Örnek kavşak', sinif: 'C1' },
    { id: 'r5', ad: 'Örnek yaya yolu', sinif: 'P3' },
    { id: 'r6', ad: 'Sınıfı girilmemiş satır', sinif: null },
  ];
  return j;
}

test('TEDAŞ şablonu: geçerli, satırlar boş, Ek-1 null, doğrulanmamış', () => {
  const v = validateTedasProfile(DEFAULT_TEDAS_PROFILE_JSON);
  assert.deepEqual(v.errors, []);
  const P = DEFAULT_TEDAS_PROFILE;
  assert.equal(P.verified, false);
  assert.equal(P.rows.length, 0);
  assert.equal(P.junction.verified, false);
  assert.ok(Object.values(P.ek1).every((x) => x === null));
  assert.equal(P.energy.w_km_ust_sinir, null);
  assert.match(P.source, /TEDAŞ/);
});

test('kavşak kuralı: M1…M5 girişleri C0…C4 sonucunu verir', () => {
  const P = DEFAULT_TEDAS_PROFILE;
  for (let i = 1; i <= 5; i++) {
    const r = junctionClass(P, ['M' + i]);
    assert.equal(r.cls, 'C' + (i - 1), `M${i}`);
    assert.equal(r.from, 'M' + i);
  }
  // birden çok giriş: en yüksek sınıf belirler (M2 + M3 → C1)
  assert.equal(junctionClass(P, ['M3', 'M2']).cls, 'C1');
  // C girişi doğrudan, geçersiz girişler yok sayılır
  assert.equal(junctionClass(P, ['M4', 'C1']).cls, 'C1');
  const bad = junctionClass(P, ['X9', 'P2']);
  assert.equal(bad.cls, null);
  assert.ok(bad.warnings.length >= 2);
  // kademe farkı: bir üst sınıf, C0'da durur
  const j = clone(DEFAULT_TEDAS_PROFILE_JSON);
  j.kavsak.kademe_farki = 1;
  const P1 = normalizeTedasProfile(j);
  assert.equal(junctionClass(P1, ['M3']).cls, 'C1');
  assert.equal(junctionClass(P1, ['M1']).cls, 'C0');
  assert.ok(!hasWarn(junctionClass(P1, ['M3']).warnings, /kırpıldı/));
  // C0'ın altına inen kademe farkı sessizce kırpılmaz
  const j2 = clone(DEFAULT_TEDAS_PROFILE_JSON);
  j2.kavsak.kademe_farki = 2;
  const r2 = junctionClass(normalizeTedasProfile(j2), ['M1']);
  assert.equal(r2.cls, 'C0');
  assert.ok(hasWarn(r2.warnings, /-2 aralık dışı; 0…5 aralığına kırpıldı/), r2.warnings.join('\n'));
});

test('kavşak kuralı: doğrulanmamış profilde uyarı, doğrulanmışta yok', () => {
  const r = junctionClass(DEFAULT_TEDAS_PROFILE, ['M2']);
  assert.ok(hasWarn(r.warnings, /Kavşak kuralı doğrulanmamış/));
  assert.ok(hasWarn(r.warnings, /TEDAŞ profili doğrulanmamış/));
  const ok = junctionClass(normalizeTedasProfile(filledProfile()), ['M2']);
  assert.deepEqual(ok.warnings, []);
});

test('sihirbaz: TEDAŞ Çizelge 2 satırları doğru sınıfa eşlenir', () => {
  const v = validateTedasProfile(filledProfile());
  assert.deepEqual(v.errors, []);
  const P = v.profile;
  const expect = { r1: 'M2', r2: 'M3', r3: 'M5', r4: 'C1', r5: 'P3' };
  for (const [id, cls] of Object.entries(expect)) {
    const r = classWizard(DEFAULT_CLASS_RULES, P, { yontem: 'tedas', satir: id });
    assert.equal(r.cls, cls, id);
    assert.deepEqual(r.warnings, []);
  }
  const empty = classWizard(DEFAULT_CLASS_RULES, P, { yontem: 'tedas', satir: 'r6' });
  assert.equal(empty.cls, null);
  assert.ok(hasWarn(empty.warnings, /girilmemiş/));
  const none = tedasRowClass(P, 'yok');
  assert.equal(none.cls, null);
  assert.ok(hasWarn(none.warnings, /bulunamadı/));
  // şablon profilinde (satır yok, doğrulanmamış) uyarı çıkar
  assert.ok(hasWarn(tedasRowClass(DEFAULT_TEDAS_PROFILE, 'r1').warnings, /doğrulanmamış/));
  // birleşik sihirbazın kavşak ve cen yolları
  assert.equal(classWizard(DEFAULT_CLASS_RULES, P, { yontem: 'kavsak', girisler: ['M2', 'M3'] }).cls, 'C1');
  assert.equal(classWizard(DEFAULT_CLASS_RULES, P, { yontem: 'cen', aile: 'M', secimler: {} }).cls, null);
  assert.ok(hasWarn(classWizard(DEFAULT_CLASS_RULES, P, { yontem: '?' }).warnings, /Bilinmeyen/));
});

test('TEDAŞ profil doğrulama: geçersiz sınıf, yinelenen kimlik, sürüm, eşdeğerlik, Ek-1', () => {
  const j = filledProfile();
  j.cizelge2.satirlar.push({ id: 'r1', sinif: 'M2' }, { id: 'r7', sinif: 'M8' }, { id: 'r8' });
  j.kavsak.esdeger.M1 = 'M2';
  j.kavsak.esdeger.C1 = 'C0';
  j.kavsak.kademe_farki = -1;
  j.ek1.en_kucuk_aciklik_m = 'otuz';
  j.surum = 3;
  const v = validateTedasProfile(j);
  assert.equal(v.ok, false);
  for (const re of [/Yinelenen.*r1/, /M8/, /satirlar\[8\]\.sinif/, /esdeger\.M1/, /C1.*kavsak\.esdeger/, /kademe_farki/, /en_kucuk_aciklik_m/, /Sürüm uyuşmazlığı: 3/]) {
    assert.ok(v.errors.some((e) => re.test(e)), `${re} bekleniyordu:\n${v.errors.join('\n')}`);
  }
  assert.equal(v.profile.rows.length, 0); // hata → şablon
  assert.equal(validateTedasProfile('x').ok, false);
  const s = clone(DEFAULT_TEDAS_PROFILE_JSON);
  s.sema = 'baska';
  assert.ok(validateTedasProfile(s).errors.some((e) => /Şema uyuşmazlığı/.test(e)));
});

test('aile aralıkları sabit tabloyla tutarlı', () => {
  assert.deepEqual(Object.keys(FAMILIES), ['M', 'C', 'P', 'HS', 'SC', 'EV']);
  assert.equal(familyClasses('P').length, 7);
  assert.equal(familyClasses('SC').length, 9);
});

// ------------------------------------------------------------------ inceleme düzeltmeleri

test('M ölçütü iki baskıda da fTI: aynı değer nesnesi her iki baskıda karar verir', () => {
  const j = filledRules();
  j.baskilar['2026'].aileler.M.siniflar.M3 = { L_ort: 1.0, Uo: 0.4, Ul: 0.6, fTI: 15, REI: 0.3 };
  const v = validateClassRules(j);
  assert.deepEqual(v.errors, []);
  const vals = { L_ort: 1.2, Uo: 0.5, Ul: 0.7, fTI: 10, REI: 0.4 };
  for (const ed of ['2015', '2026']) {
    const r = checkClass(v.rules, 'M3', vals, { edition: ed });
    assert.equal(r.ok, true, ed);
    assert.ok(!hasWarn(r.warnings, /hesap değeri yok/), ed);
    assert.equal(checkClass(v.rules, 'M3', { ...vals, fTI: 16 }, { edition: ed }).ok, false, ed);
  }
  for (const e of Object.values(DEFAULT_CLASS_RULES.editions)) assert.ok(!e.families.M.criteria.some((c) => c.key === 'TI'), e.key);
});

test('sihirbaz doğrulama: en_kucuk/en_buyuk/taban tamsayı ve aralıkta olmalı', () => {
  const bad = (mut) => { const j = filledRules(); mut(j.secim.aileler); return validateClassRules(j); };
  let v = bad((a) => { a.M.en_kucuk = 2.5; });
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => /M\.en_kucuk/.test(e) && /1…6/.test(e)), v.errors.join('\n'));
  v = bad((a) => { a.M.en_buyuk = 7; });
  assert.ok(v.errors.some((e) => /M\.en_buyuk/.test(e)), v.errors.join('\n'));
  v = bad((a) => { a.C.en_kucuk = -1; });
  assert.ok(v.errors.some((e) => /C\.en_kucuk/.test(e) && /0…5/.test(e)), v.errors.join('\n'));
  v = bad((a) => { a.M.en_kucuk = 5; a.M.en_buyuk = 3; });
  assert.ok(v.errors.some((e) => /M\.en_kucuk.*M\.en_buyuk/.test(e)), v.errors.join('\n'));
  v = bad((a) => { a.P.taban = 6.5; });
  assert.ok(v.errors.some((e) => /P\.taban/.test(e) && /tam sayı/.test(e)), v.errors.join('\n'));
  assert.deepEqual(validateClassRules(filledRules()).errors, []);
});

test('selectClass: doğrulanmadan gelen bozuk aralık var olmayan sınıf üretmez', () => {
  const j = filledRules();
  j.secim.aileler.M.en_kucuk = 2.5;
  const R = normalizeClassRules(j); // doğrulamasız yol: tamsayı olmayan değer ailenin aralığına düşer
  const params = wizardParams(R, 'M');
  const all2 = Object.fromEntries(params.map((p) => [p.key, p.options[0].key]));
  const r = selectClass(R, 'M', all2);
  assert.ok(r.cls === null || isValidClass(r.cls), String(r.cls));
  assert.notEqual(r.cls, 'M2.5');
  const j2 = filledRules();
  j2.secim.aileler.M.en_kucuk = 5;
  j2.secim.aileler.M.en_buyuk = 3;
  const r2 = selectClass(normalizeClassRules(j2), 'M', all2);
  assert.equal(r2.cls, null);
  assert.ok(hasWarn(r2.warnings, /büyük olamaz/));
});

test('P sınıfı: yüz tanıma ölçütleri (Ev_min, Esc_min) yalnız istenirse denetlenir', () => {
  const tmpl = DEFAULT_CLASS_RULES.editions['2015'].families.P.criteria;
  assert.deepEqual(tmpl.filter((c) => c.cond === 'yuz_tanima').map((c) => c.key), ['Ev_min', 'Esc_min']);
  const j = filledRules();
  for (const ed of ['2015', '2026']) j.baskilar[ed].aileler.P.siniflar.P3 = { E_ort: 7.5, E_min: 1.5, Ev_min: 2.5, Esc_min: 1.5 };
  const v = validateClassRules(j);
  assert.deepEqual(v.errors, []);
  const R = v.rules;
  const base = { E_ort: 8, E_min: 2 };
  const plain = checkClass(R, 'P3', base);
  assert.equal(plain.ok, true);
  assert.equal(plain.rows.length, 2);
  const fr = checkClass(R, 'P3', base, { yuzTanima: true });
  assert.equal(fr.rows.length, 4);
  assert.equal(fr.ok, null);
  assert.ok(hasWarn(fr.warnings, /Ev_min için hesap değeri yok/));
  assert.equal(checkClass(R, 'P3', { ...base, Ev_min: 3, Esc_min: 2 }, { yuzTanima: true }).ok, true);
  const fail = checkClass(R, 'P3', { ...base, Ev_min: 2, Esc_min: 2 }, { kosullar: { yuz_tanima: true }, edition: '2026' });
  assert.equal(fail.ok, false);
  assert.equal(fail.rows.find((x) => x.key === 'Ev_min').ok, false);
  // geçersiz koşul alanı reddedilir
  const j2 = clone(DEFAULT_CLASS_RULES_JSON);
  j2.baskilar['2015'].aileler.P.olcutler[2].kosul = 5;
  assert.ok(validateClassRules(j2).errors.some((e) => /olcutler\[2\]\.kosul/.test(e)));
});
