// i18n çekirdeği (src/i18n.js), dil eklentisi (src/ext/language.js) ve çıkarıcı (tools/i18n-extract.mjs)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  t, tn, tc, tOut, tnOut, tcOut, interpolate, addCatalog, registerCatalogLoader, ensureLanguage, initI18n, setLang, getLang,
  availableLanguages, detectLang, dir, isRtl, registerLanguage, setOutLang, setOutLangResolver, getOutLang, fmtNum, fmtNumOut,
  parseNum, decimalSep, numLocale, applyDom, onLangChange, pluralCategory, STORAGE_KEY, _resetI18n,
} from '../src/i18n.js';
import {
  tokenize, extractCalls, extractDataAttrs, findTurkishLiterals, findTurkishInHtml, looksTurkish, checkCatalog, placeholders,
  collectUsed, loadCatalogs, scanLiterals, groupOf,
} from '../tools/i18n-extract.mjs';

const EN = {
  'Dosya aç': 'Open file',
  'Kaydedildi: {path}': 'Saved: {path}',
  '{n} nesne': { one: '{n} object', other: '{n} objects' },
  '{n} dosya': '{n} file(s)',
  'menü\u0004Aç': 'Open',
  'durum\u0004Açık': 'On',
  'METRAJ / KEŞİF ÖZETİ': 'BILL OF QUANTITIES / ESTIMATE SUMMARY',
  'Boş': '',
};
const fakeStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m }; };

beforeEach(() => _resetI18n());

test('t: Türkçe kaynak geri dönüşü ve yer tutucular', () => {
  assert.equal(t('Dosya aç'), 'Dosya aç');
  assert.equal(t('Kaydedildi: {path}', { path: 'a.dxf' }), 'Kaydedildi: a.dxf');
  assert.equal(t('{a} ve {b}', { a: 1 }), '1 ve {b}', 'eksik parametre olduğu gibi kalır');
  assert.equal(interpolate('x {y} {y}', { y: 0 }), 'x 0 0');
  assert.equal(interpolate('{ boş }', { boş: 1 }), '{ boş }', 'yalnız {\\w+} biçimi');
});

test('t / tc / tn: İngilizce katalog, bağlam, boş çeviri → Türkçe', () => {
  addCatalog('en', EN);
  setLang('en', { persist: false });
  assert.equal(getLang(), 'en');
  assert.equal(t('Dosya aç'), 'Open file');
  assert.equal(t('Kaydedildi: {path}', { path: 'C:/a.dxf' }), 'Saved: C:/a.dxf');
  assert.equal(t('Çevrilmemiş metin'), 'Çevrilmemiş metin');
  assert.equal(t('Boş'), 'Boş', 'boş dizgi çevrilmemiş sayılır');
  assert.equal(tc('menü', 'Aç'), 'Open');
  assert.equal(tc('başka', 'Aç'), 'Aç', 'bağlam yoksa kaynak');
  assert.equal(tn('{n} nesne', '{n} nesne', 1), '1 object');
  assert.equal(tn('{n} nesne', '{n} nesne', 5), '5 objects');
  assert.equal(tn('{n} nesne', 0), '0 objects', 'kısa imza tn(metin, n)');
  assert.equal(tn('{n} dosya', '{n} dosya', 3), '3 file(s)', 'dizgi çeviri tüm sayılar için');
  assert.equal(t('{n} nesne', { n: 2 }), '2 objects', 't çoğul girdide other biçimini kullanır');
});

test('tn: Türkçe çoğul kuralları (sayıyla tekil) ve Intl.PluralRules', () => {
  assert.equal(pluralCategory(1, 'tr'), 'one');
  assert.equal(pluralCategory(5, 'tr'), 'other');
  assert.equal(pluralCategory(1, 'en'), 'one');
  assert.equal(pluralCategory(2, 'en'), 'other');
  assert.equal(pluralCategory(0, 'en'), 'other');
  assert.equal(tn('{n} nesne', '{n} nesne', 7), '7 nesne');
  assert.equal(tn('{n} katman', 3), '3 katman', 'çoğul verilmezse tekil');
  assert.equal(tn('{n} öğe', '{n} öğeler', 1), '1 öğe');
  assert.equal(tn('{n} öğe', '{n} öğeler', 2), '2 öğeler');
  assert.equal(tn('{n} kablo, {m} m', 2, { m: 15 }), '2 kablo, 15 m');
});

test('tOut: çıktı dili arayüz dilinden bağımsız; varsayılan tr', () => {
  addCatalog('en', EN);
  setLang('en', { persist: false });
  assert.equal(getOutLang(), 'tr');
  assert.equal(tOut('METRAJ / KEŞİF ÖZETİ'), 'METRAJ / KEŞİF ÖZETİ', 'eski çizimler Türkçe kalır');
  assert.equal(t('METRAJ / KEŞİF ÖZETİ'), 'BILL OF QUANTITIES / ESTIMATE SUMMARY');
  let docLang = 'en';
  setOutLangResolver(() => docLang);
  assert.equal(tOut('METRAJ / KEŞİF ÖZETİ'), 'BILL OF QUANTITIES / ESTIMATE SUMMARY');
  assert.equal(tnOut('{n} nesne', 2), '2 objects');
  assert.equal(tcOut('durum', 'Açık'), 'On');
  setLang('tr', { persist: false });
  assert.equal(tOut('METRAJ / KEŞİF ÖZETİ'), 'BILL OF QUANTITIES / ESTIMATE SUMMARY', 'arayüz dili değişince çıktı değişmez');
  docLang = null;
  assert.equal(getOutLang(), 'tr');
  setOutLang('en');
  assert.equal(getOutLang(), 'en', 'sabitlenen dil önceliklidir');
  setOutLang(null);
  assert.equal(getOutLang(), 'tr');
});

test('dil kalıcılığı (sahte localStorage), tespit ve tembel yükleme', async () => {
  let calls = 0;
  registerCatalogLoader('en', async () => { calls++; return { default: { 'Dosya aç': 'Open file' } }; });
  const st = fakeStorage();
  // ilk çalıştırma: kayıt yok → navigator.language
  assert.equal(await initI18n({ storage: st, navigatorLanguage: 'en-GB' }), 'en');
  assert.equal(t('Dosya aç'), 'Open file');
  assert.equal(st.getItem(STORAGE_KEY), null, 'tespit edilen dil kaydedilmez');
  assert.equal(await initI18n({ storage: st, navigatorLanguage: 'tr-TR' }), 'tr');
  assert.equal(t('Dosya aç'), 'Dosya aç');
  // kayıtlı tercih navigator'dan önce gelir
  assert.equal(setLang('en', { storage: st }), true);
  assert.equal(st.getItem(STORAGE_KEY), 'en');
  assert.equal(await initI18n({ storage: st, navigatorLanguage: 'tr' }), 'en');
  await ensureLanguage('en');
  assert.equal(calls, 1, 'katalog bir kez yüklenir');
  // bilinmeyen kayıtlı dil → tespit
  st.setItem(STORAGE_KEY, 'xx');
  assert.equal(await initI18n({ storage: st, navigatorLanguage: 'de-DE' }), 'en', 'katalogu olmayan dil → en');
  assert.equal(await initI18n({ storage: null, navigatorLanguage: '' }), 'tr');
});

test('detectLang / availableLanguages / dir / RTL', () => {
  assert.equal(detectLang('tr-TR', ['tr', 'en']), 'tr');
  assert.equal(detectLang('TR', ['tr', 'en']), 'tr');
  assert.equal(detectLang('en-US', ['tr', 'en']), 'en');
  assert.equal(detectLang('fr-FR', ['tr', 'en']), 'en');
  assert.equal(detectLang('fr-FR', ['tr']), 'tr');
  assert.equal(detectLang('ar-EG', ['tr', 'en', 'ar']), 'ar');
  assert.deepEqual(availableLanguages().map((l) => l.code), ['tr']);
  addCatalog('en', { a: 'b' });
  addCatalog('ar', { a: 'ب' });
  const av = availableLanguages();
  assert.deepEqual(av.map((l) => l.code), ['tr', 'en', 'ar']);
  assert.equal(av[0].name, 'Türkçe');
  assert.equal(av[1].name, 'English');
  assert.equal(dir('ar'), 'rtl');
  assert.equal(isRtl('en'), false);
  registerLanguage({ code: 'he', name: 'עברית', dir: 'rtl' });
  assert.equal(dir('he'), 'rtl');
  assert.equal(dir('zz'), 'ltr');
});

test('setLang: olay ve dinleyici', async () => {
  addCatalog('en', EN);
  const seen = [];
  const off = onLangChange((l, prev) => seen.push(`${prev}>${l}`));
  assert.equal(setLang('en', { persist: false }), true);
  assert.equal(setLang('en', { persist: false }), false, 'aynı dil');
  await new Promise((r) => setTimeout(r, 5));
  off();
  setLang('tr', { persist: false });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(seen, ['tr>en']);
});

test('fmtNum: dil bazlı ondalık ayırıcı, editor fmt ile aynı kurallar', () => {
  assert.equal(decimalSep('tr'), ',');
  assert.equal(decimalSep('en'), '.');
  assert.equal(numLocale('tr'), 'tr-TR');
  assert.equal(fmtNum(1.5, 3), '1,5');
  assert.equal(fmtNum(1234.5678, 2), '1.234,57');
  assert.equal(fmtNum(1234.5678, 2, { lang: 'en' }), '1,234.57');
  assert.equal(fmtNum(1234.5, 1, { lang: 'en', group: false }), '1234.5');
  assert.equal(fmtNum(2.5e7, 3), (2.5e7).toExponential(4));
  // editor.js fmt ile birebir (Türkçe)
  const fmt = (v, d = 3) => (Math.abs(v) >= 1e6 ? v.toExponential(4) : (+v.toFixed(d)).toLocaleString('tr-TR', { maximumFractionDigits: d }));
  for (const v of [0, -0.0004, 1, 12.3456, 999999.9999, -4321.123, 5e6]) assert.equal(fmtNum(v), fmt(v));
  setOutLang('en');
  assert.equal(fmtNumOut(0.25, 2), '0.25');
});

test('parseNum: iki ondalık ayırıcı, binlik uç durumları', () => {
  const cases = [
    ['1,5', 1.5], ['1.5', 1.5], [' -2,25 ', -2.25], ['+3', 3], [',5', 0.5], ['.5', 0.5], ['10', 10], ['0', 0],
    ['1.234,5', 1234.5], ['1,234.5', 1234.5], ['1.234.567', 1234567], ['1,234,567', 1234567], ['1.234.567,89', 1234567.89],
    ['1,234,567.89', 1234567.89], ['1 234,5', 1234.5], ['1\u00a0234.5', 1234.5], ["1'234.5", 1234.5],
    ['1,234', 1.234], ['1.234', 1.234], ['1e3', 1000], ['1,5e3', 1500], ['2.5E-2', 0.025], ['\u22125', -5], [12.5, 12.5],
  ];
  for (const [s, v] of cases) assert.equal(parseNum(s), v, JSON.stringify(s));
  for (const s of ['', '  ', 'abc', '1,2,3', '1.2.3', '1.23,4.5', '12,34.5', '1234,567.8', '1..2', '1,,2', '--1', null, undefined, '1.234,5,6', '5 m'])
    assert.ok(Number.isNaN(parseNum(s)), JSON.stringify(s));
});

/** Sahte DOM: querySelectorAll / getAttribute / setAttribute / textContent */
function fakeEl(attrs = {}, text = '') {
  const a = new Map(Object.entries(attrs));
  return { textContent: text, getAttribute: (k) => (a.has(k) ? a.get(k) : null), setAttribute: (k, v) => a.set(k, String(v)), _a: a };
}

test('applyDom: data-i18n, -title, -placeholder, -aria-label; tekrar uygulanabilir', () => {
  addCatalog('en', { 'Dosya aç': 'Open file', 'Kısayollar ve yardım': 'Shortcuts and help', 'Komut': 'Command', Araçlar: 'Tools', 'Boş çizim': 'Blank drawing' });
  setLang('en', { persist: false });
  const a = fakeEl({ 'data-i18n': 'Dosya aç' }, 'Dosya aç');
  const b = fakeEl({ 'data-i18n-title': 'Kısayollar ve yardım' }, '?');
  const c = fakeEl({ 'data-i18n-placeholder': 'Komut', 'data-i18n-aria-label': 'Araçlar' });
  const d = fakeEl({ 'data-i18n': '' }, '  Boş çizim ');
  const plain = fakeEl({}, 'Dokunma');
  const all = [a, b, c, d, plain];
  const root = { querySelectorAll: (sel) => { assert.match(sel, /data-i18n/); return all.filter((e) => [...e._a.keys()].some((k) => k.startsWith('data-i18n'))); } };
  assert.equal(applyDom(root), 5);
  assert.equal(a.textContent, 'Open file');
  assert.equal(b.getAttribute('title'), 'Shortcuts and help');
  assert.equal(b.textContent, '?');
  assert.equal(c.getAttribute('placeholder'), 'Command');
  assert.equal(c.getAttribute('aria-label'), 'Tools');
  assert.equal(d.textContent, 'Blank drawing');
  assert.equal(d.getAttribute('data-i18n'), 'Boş çizim', 'kaynak saklanır');
  assert.equal(plain.textContent, 'Dokunma');
  // dil değişince yeniden uygulanabilir (kaynak data-i18n'de)
  setLang('tr', { persist: false });
  applyDom(root);
  assert.equal(a.textContent, 'Dosya aç');
  assert.equal(d.textContent, 'Boş çizim');
  assert.equal(applyDom(null), 0);
});

test('seed İngilizce katalog: geçerli JSON, yer tutucular uyumlu, dil diyaloğu dizgileri var', () => {
  const core = JSON.parse(fs.readFileSync(new URL('../src/locales/en/core.json', import.meta.url), 'utf8'));
  const keys = Object.keys(core).filter((k) => !k.startsWith('//'));
  assert.ok(keys.length >= 150 && keys.length <= 400, `seed boyutu ${keys.length}`);
  const r = checkCatalog(new Map(), core);
  assert.deepEqual(r.mismatch, []);
  assert.deepEqual(r.empty, []);
  const src = fs.readFileSync(new URL('../src/ext/language.js', import.meta.url), 'utf8');
  for (const c of extractCalls(src)) assert.ok(c.key in core, `language.js anahtarı katalogda yok: ${c.key}`);
  // index.html'deki görünür metinlerin hepsi katalogda (fan-out data-i18n eklediğinde hemen çevrilir)
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const it of findTurkishInHtml(html)) if (it.text.length > 2) assert.ok(it.text in core, `index.html: ${it.text}`);
});

test('ext/language.js: komutlar, menü, .vcad kancası (tr yazılmaz), çıktı dili çözümleyicisi', async () => {
  const EXT = await import('../src/ext-api.js');
  const L = await import('../src/ext/language.js');
  for (const c of ['DIL', 'LANGUAGE', 'LANG', 'OUTPUTLANG']) assert.equal(EXT.registry.commands[c], 'language');
  assert.equal(typeof EXT.registry.actions.language, 'function');
  assert.ok(EXT.registry.menu.some((m) => m.label === 'Dil / Language'));
  const hook = EXT.registry.nativeHooks.find((h) => h.key === 'i18n');
  assert.ok(hook);
  const doc = {};
  hook.load(doc, undefined);
  assert.equal(doc.i18nOut, 'tr', 'eski çizim → tr');
  assert.equal(hook.save(doc), undefined, 'tr kaydedilmez (mevcut .vcad çıktısı değişmez)');
  doc.i18nOut = 'en';
  assert.deepEqual(hook.save(doc), { out: 'en' });
  const d2 = {}; hook.load(d2, { out: 'en' }); assert.equal(d2.i18nOut, 'en');
  for (const fn of EXT.registry.loadHooks) { try { fn({}, d2); } catch { /* başka eklentiler */ } }
  assert.equal(d2.i18nOut, undefined, 'DWG/DXF/yeni çizim yüklemesi ayarı sıfırlar');
  assert.ok(L.languageChoices().some((l) => l.code === 'tr' && l.label === 'Türkçe (Turkish)'));
  assert.equal(L.docOutLang({ i18nOut: 'en' }), 'en');
});

// ------------------------------------------------------------------ çıkarıcı

test('çıkarıcı: sözcükleyici yorum / regex / şablon ayrımı', () => {
  const toks = tokenize("const a = 'x'; // 'yorum'\n/* 'blok' */ const r = /a'b/g; const s = `ön ${t('İç')} son`; x = y / 2 / 3;");
  const strs = toks.filter((k) => k.t === 'str').map((k) => k.v);
  assert.deepEqual(strs, ['x', 'İç']);
  assert.equal(toks.filter((k) => k.t === 're').length, 1);
  const tpl = toks.find((k) => k.t === 'tpl');
  assert.deepEqual(tpl.quasis, ['ön ', ' son']);
  assert.equal(tpl.exprs, 1);
});

test('çıkarıcı: t/tn/tc/tOut çağrıları (yalnız i18n içe aktaran dosyada)', () => {
  const src = `import { t, tn, tc, tOut } from '../i18n.js';
    h('b', {}, t('Dosya aç'));
    toast(t("Kaydedildi: {path}", { path }));
    tn('{n} nesne', '{n} nesne', n);
    tc('menü', 'Aç');
    D.text(tOut(\`METRAJ\`));
    t(dinamik);
    obj.t('değil');
    const t2 = (x) => x; t2('yok');`;
  const calls = extractCalls(src);
  assert.deepEqual(calls.filter((c) => !c.dynamic).map((c) => [c.fn, c.key]), [
    ['t', 'Dosya aç'], ['t', 'Kaydedildi: {path}'], ['tn', '{n} nesne'], ['tc', 'menü\u0004Aç'], ['tOut', 'METRAJ'],
  ]);
  assert.equal(calls.find((c) => c.fn === 'tn').plural, '{n} nesne');
  assert.equal(calls.filter((c) => c.dynamic).length, 1);
  assert.deepEqual(extractCalls("const t = (a, b) => a; t('Yerel');"), [], 'i18n içe aktarılmadıysa yerel t yok sayılır');
});

test('çıkarıcı: data-i18n öznitelikleri', () => {
  const html = `<button data-i18n="Dosya aç">Dosya aç</button>\n<b data-i18n-title="Yardım &amp; ipucu" title="x">?</b><span data-i18n>Boş çizim</span>`;
  assert.deepEqual(extractDataAttrs(html).map((a) => [a.attr, a.key, a.line]), [
    ['data-i18n', 'Dosya aç', 1], ['data-i18n-title', 'Yardım & ipucu', 2], ['data-i18n', 'Boş çizim', 2],
  ]);
});

test('çıkarıcı: sarılmamış Türkçe dizgi sezgisi ve istisnalar', () => {
  assert.equal(looksTurkish('Dosya aç'), true);
  assert.equal(looksTurkish('Tamam'), true);
  assert.equal(looksTurkish('Kaydet ve kapat'), true);
  assert.equal(looksTurkish('hello world'), false);
  assert.equal(looksTurkish('ÇİZGİ'), false, 'tek büyük harfli belirteç (komut/katman)');
  assert.equal(looksTurkish('VC_ARMATÜR'), false);
  assert.equal(looksTurkish('METRAJ / KEŞİF ÖZETİ'), true, 'boşluklu büyük harf çıktı metni sayılır');
  assert.equal(looksTurkish('./ölçü.js'), false);
  const src = `import { t } from './i18n.js';
registerCommand(['ÇİZ', 'çizgi çiz'], 'line');
console.warn('Eklenti hatası', err);
const M = { 'Ağırlık': 1, b: 'Görünür değer' };
if (x === 'Şema') y();
switch (k) { case 'Döşeme': break; }
const re = /ç+ğ/;
// 'yorumda çğ'
toast(t('Çevrildi'));
toast('Sarılmamış ileti');
const s = \`\${n} nesne seçildi\`;
const v = obj['Özel anahtar'];
if (name.startsWith('Şablon')) z();
throw new Error('Geçersiz veri');
const ok = a ? 'Evet' : 'Hayır';`;
  const got = findTurkishLiterals(src);
  assert.deepEqual(got.map((x) => x.text), ['Görünür değer', 'Sarılmamış ileti', '${…} nesne seçildi', 'Geçersiz veri', 'Evet', 'Hayır']);
  assert.equal(got.find((x) => x.text === 'Geçersiz veri').kind, 'error');
  assert.equal(got.find((x) => x.text === 'Sarılmamış ileti').line, 10);
  const html = '<title>Başlık</title><p data-i18n="Çevrildi">Çevrildi</p><button title="Yardım göster">?</button><button data-i18n-title="Aç" title="Aç">x</button><script>var a="çğ"</script>';
  assert.deepEqual(findTurkishInHtml(html).map((x) => x.text), ['Başlık', 'Yardım göster']);
});

test('çıkarıcı: katalog denetimi — eksik, bayat, boş, yer tutucu uyuşmazlığı', () => {
  assert.deepEqual(placeholders('a {n} b {name} {n}'), ['{name}', '{n}']);
  const used = new Map([['Dosya aç', {}], ['{n} nesne', { plural: true }], ['Kaydedildi: {path}', {}], ['Yeni', {}]]);
  const cat = {
    'Dosya aç': 'Open file',
    '{n} nesne': { one: 'one object', other: '{n} objects' },
    'Kaydedildi: {path}': 'Saved: {yol}',
    'Eski': 'Old',
    'Boş': '',
    '{n} çift': { one: '{n} pair', other: 'pairs' },
  };
  const r = checkCatalog(used, cat);
  assert.deepEqual(r.missing, ['Yeni']);
  assert.deepEqual(r.stale.sort(), ['Boş', 'Eski', '{n} çift'].sort());
  assert.deepEqual(r.empty, ['Boş']);
  assert.deepEqual(r.mismatch.map((m) => m.key + (m.form ? ':' + m.form : '')), ['Kaydedildi: {path}', '{n} çift:other']);
});

test('çıkarıcı: fikstür proje üzerinde CLI — --check yer tutucu hatasında 1, --write _missing.json', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-i18n-'));
  try {
    fs.mkdirSync(path.join(root, 'src', 'ext'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src', 'locales', 'en'), { recursive: true });
    fs.writeFileSync(path.join(root, 'index.html'), '<button data-i18n="Dosya aç">Dosya aç</button><p>Çevrilmemiş paragraf</p>');
    fs.writeFileSync(path.join(root, 'src', 'a.js'), "import { t, tn } from './i18n.js';\nt('Kaydedildi: {path}', { path });\ntn('{n} nesne', n);\ntoast('Ham iletiyi göster');\n");
    fs.writeFileSync(path.join(root, 'src', 'ext', 'b.js'), "h('p', {}, 'Bir uyarı göster');\nh('p', {}, 'İkinci ileti');\n");
    fs.writeFileSync(path.join(root, 'src', 'locales', 'en', 'core.json'), JSON.stringify({ 'Dosya aç': 'Open file', 'Kaydedildi: {path}': 'Saved: {file}', 'Eski': 'Old' }));
    const { used } = collectUsed(root);
    assert.deepEqual([...used.keys()].sort(), ['Dosya aç', 'Kaydedildi: {path}', '{n} nesne'].sort());
    assert.equal(used.get('{n} nesne').plural, true);
    assert.equal(Object.keys(loadCatalogs(root).en.merged).length, 3);
    const lits = scanLiterals(root);
    assert.deepEqual(lits.map((r) => [r.file, r.count]), [['src/ext/b.js', 2], ['index.html', 1], ['src/a.js', 1]]);
    assert.equal(groupOf('src/ext/b.js'), 'src/ext');
    assert.equal(groupOf('src/a.js'), 'src (kök)');
    const tool = fileURLToPathSafe(new URL('../tools/i18n-extract.mjs', import.meta.url));
    let code = 0;
    try { execFileSync(process.execPath, [tool, '--check', `--root=${root}`], { stdio: 'pipe' }); } catch (e) { code = e.status; }
    assert.equal(code, 1, 'yer tutucu uyuşmazlığı → çıkış 1');
    execFileSync(process.execPath, [tool, '--write', `--root=${root}`], { stdio: 'pipe' });
    const miss = JSON.parse(fs.readFileSync(path.join(root, 'src', 'locales', 'en', '_missing.json'), 'utf8'));
    assert.deepEqual(miss, { '{n} nesne': { one: '', other: '' } });
    // düzeltilince --check geçer; _missing.json katalog sayılmaz
    fs.writeFileSync(path.join(root, 'src', 'locales', 'en', 'core.json'), JSON.stringify({ 'Kaydedildi: {path}': 'Saved: {path}' }));
    execFileSync(process.execPath, [tool, '--check', `--root=${root}`], { stdio: 'pipe' });
    const out = execFileSync(process.execPath, [tool, '--literals', '--json', `--root=${root}`], { encoding: 'utf8' });
    assert.equal(JSON.parse(out).total, 4);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('depo: --check geçer (gerçek kataloglar)', () => {
  const tool = fileURLToPathSafe(new URL('../tools/i18n-extract.mjs', import.meta.url));
  execFileSync(process.execPath, [tool, '--check'], { stdio: 'pipe', cwd: fileURLToPathSafe(new URL('..', import.meta.url)) });
});

import { fileURLToPath as fileURLToPathSafe } from 'node:url';
