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
  htmlLang, groupSep, langInfo, N_,
} from '../src/i18n.js';
import {
  tokenize, extractCalls, extractDataAttrs, findTurkishLiterals, findTurkishInHtml, looksTurkish, checkCatalog, placeholders,
  collectUsed, loadCatalogs, scanLiterals, groupOf, workerFiles, checkWorkers,
} from '../tools/i18n-extract.mjs';
import { preloadChunksFor } from '../tools/vite-preload-main.mjs';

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
  registerLanguage({ code: 'en', autoDetect: true }); // fan-out sonrası durum; varsayılan aşağıdaki testte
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

test('yarı çevrilmiş dil kendiliğinden seçilmez; <html lang> tr kalır', async () => {
  // Çevirisi tamamlanmamış dil (az: autoDetect:false, complete:false) — sistem dili o olan kullanıcı istemeden
  // yarı çevrilmiş arayüz görmez
  assert.equal(langInfo('az').autoDetect, false);
  assert.equal(langInfo('az').complete, false);
  assert.equal(detectLang('az-Latn-AZ', ['tr', 'az']), 'tr');
  registerCatalogLoader('az', async () => ({ default: { 'Dosya aç': 'Faylı aç' } }));
  const st = fakeStorage();
  assert.equal(await initI18n({ storage: st, navigatorLanguage: 'az-AZ' }), 'tr');
  // kullanıcı açıkça seçerse az kullanılır, ama sayfa dili tr kalır (Türkçe geri dönüş metni büyük harfte 'İ' korur)
  setLang('az', { storage: st });
  assert.equal(await initI18n({ storage: st, navigatorLanguage: 'tr' }), 'az');
  assert.equal(htmlLang(), 'tr');
  assert.equal(htmlLang('tr'), 'tr');
  registerLanguage({ code: 'az', complete: true, autoDetect: true });
  assert.equal(htmlLang(), 'az', 'çevirisi bitince dil tam işaretlenir');
  assert.equal(detectLang('az-AZ', ['tr', 'az']), 'az');
  _resetI18n();
  assert.equal(langInfo('az').complete, false, '_resetI18n LANGS değişikliklerini geri alır');
});

test('tamamlanan diller kendiliğinden seçilir; bölge kodu büyük/küçük harf duyarsız eşlenir', () => {
  for (const c of ['en', 'de', 'fr', 'es', 'it', 'pt-BR', 'pl', 'ru', 'ar', 'zh-CN', 'ja', 'ko']) {
    assert.equal(langInfo(c).complete, true, c);
    assert.equal(langInfo(c).autoDetect, true, c);
  }
  const av = ['tr', 'en', 'de', 'pt-BR', 'zh-CN', 'ja'];
  assert.equal(detectLang('en-US', av), 'en');
  assert.equal(detectLang('de-AT', av), 'de');
  assert.equal(detectLang('pt-BR', av), 'pt-BR');
  assert.equal(detectLang('pt_br', av), 'pt-BR');
  assert.equal(detectLang('pt', av), 'pt-BR', 'yalnız temel kod → aynı tabanlı dil');
  assert.equal(detectLang('zh-CN', av), 'zh-CN');
  assert.equal(detectLang('zh', av), 'zh-CN');
  assert.equal(detectLang('ja-JP', av), 'ja');
  assert.equal(detectLang('ko-KR', av), 'en', 'katalogu olmayan dil → en');
  assert.equal(detectLang('tr-TR', av), 'tr');
});

test('detectLang / availableLanguages / dir / RTL', () => {
  registerLanguage({ code: 'en', autoDetect: true });
  registerLanguage({ code: 'ar', autoDetect: true });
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
  assert.equal(groupSep('tr'), '.');
  assert.equal(groupSep('en'), ',');
  assert.equal(fmtNum(1.5, 3), '1,5');
  assert.equal(fmtNum(1234.5678, 2), '1234,57', 'varsayılan gruplamasız (girdiye yazılabilir)');
  assert.equal(fmtNum(1234.5678, 2, { lang: 'en' }), '1234.57');
  assert.equal(fmtNum(1234.5678, 2, { group: true }), '1.234,57');
  assert.equal(fmtNum(1234.5678, 2, { lang: 'en', group: true }), '1,234.57');
  assert.equal(fmtNum(2.5e7, 3), '25000000', 'harita koordinatı ve alan üslü yazılmaz');
  // editor.js fmt ile birebir (Türkçe, gruplu görüntü)
  const fmt = (v, d = 3) => (Math.abs(v) >= 1e15 ? v.toExponential(4) : (+v.toFixed(d) + 0).toLocaleString('tr-TR', { maximumFractionDigits: d })); // + 0: "-0" yazılmaz (rc.8 deneme, arazi-8)
  for (const v of [0, -0.0004, 1, 12.3456, 999999.9999, -4321.123, 5e6, 4420020.123, 2e15]) assert.equal(fmtNum(v, 3, { group: true }), fmt(v));
  setOutLang('en');
  assert.equal(fmtNumOut(0.25, 2), '0.25');
});

test('parseNum: iki ondalık ayırıcı, binlik uç durumları', () => {
  const cases = [
    ['1,5', 1.5], ['1.5', 1.5], [' -2,25 ', -2.25], ['+3', 3], [',5', 0.5], ['.5', 0.5], ['10', 10], ['0', 0],
    ['1.234,5', 1234.5], ['1,234.5', 1234.5], ['1.234.567', 1234567], ['1,234,567', 1234567], ['1.234.567,89', 1234567.89],
    ['1,234,567.89', 1234567.89], ['1 234,5', 1234.5], ['1\u00a0234.5', 1234.5], ["1'234.5", 1234.5],
    ['1,234', 1.234], ['1.234', 1.234], ['0,125', 0.125], ['1e3', 1000], ['1,5e3', 1500], ['2.5E-2', 0.025], ['\u22125', -5], [12.5, 12.5],
  ];
  for (const [s, v] of cases) assert.equal(parseNum(s), v, JSON.stringify(s));
  for (const s of ['', '  ', 'abc', '1,2,3', '1.2.3', '1.23,4.5', '12,34.5', '1234,567.8', '1..2', '1,,2', '--1', null, undefined, '1.234,5,6', '5 m'])
    assert.ok(Number.isNaN(parseNum(s)), JSON.stringify(s));
});

test('parseNum: İngilizcede "1,234" binlik; Türkçede "1,5"/"1.5" ondalık korunur', () => {
  const en = { lang: 'en' };
  const cases = [['1,234', 1234], ['12,500', 12500], ['-1,234', -1234], ['999,999', 999999], ['1,234,567', 1234567], ['1,234.5', 1234.5],
    ['1,5', 1.5], ['1,25', 1.25], ['0,125', 0.125], ['1,2345', 1.2345], ['1234,567', 1234.567], ['1.234', 1.234], ['1,234e2', 1.234e2]];
  for (const [s, v] of cases) assert.equal(parseNum(s, en), v, 'en ' + JSON.stringify(s));
  for (const [s, v] of [['1,234', 1.234], ['1.234', 1.234], ['1,5', 1.5], ['12,500', 12.5]]) assert.equal(parseNum(s, { lang: 'tr' }), v, 'tr ' + s);
  // varsayılan: arayüz dili
  addCatalog('en', { a: 'b' });
  setLang('en', { persist: false });
  assert.equal(parseNum('1,234'), 1234);
  setLang('tr', { persist: false });
  assert.equal(parseNum('1,234'), 1.234);
});

test('fmtNum → parseNum gidiş-dönüş (tr / en; gruplamasız varsayılan, en gruplu da)', () => {
  const vals = [0, 1, -1, 0.5, 1.5, 12.345, 999, 1000, 1234, 1234.5, 12500, -4321.125, 99999.999, 123456, 999999, 0.001, -0.25];
  for (const l of ['tr', 'en']) {
    for (const v of vals) for (const d of [0, 2, 3]) {
      const exp = +v.toFixed(d);
      const s = fmtNum(v, d, { lang: l });
      assert.equal(parseNum(s, { lang: l }) + 0, exp + 0, `${l} ${v} d=${d} "${s}"`); // +0: -0 → 0
    }
  }
  for (const v of vals) assert.equal(parseNum(fmtNum(v, 3, { lang: 'en', group: true }), { lang: 'en' }), +v.toFixed(3), `en gruplu ${v}`);
  // Bilinen sınır (belgelenmiş): tr gruplu görüntü "1.234" girdiye yazılmamalı — ondalık okunur
  assert.equal(parseNum(fmtNum(1234, 3, { lang: 'tr', group: true }), { lang: 'tr' }), 1.234);
  assert.equal(parseNum(fmtNum(1234.5, 3, { lang: 'tr', group: true }), { lang: 'tr' }), 1234.5, 'iki ayırıcılı gruplu tr güvenli');
});

/** Sahte DOM: querySelectorAll / getAttribute / setAttribute / textContent */
function fakeEl(attrs = {}, text = '') {
  const a = new Map(Object.entries(attrs));
  return { textContent: text, getAttribute: (k) => (a.has(k) ? a.get(k) : null), setAttribute: (k, v) => a.set(k, String(v)), _a: a };
}

test('applyDom: data-i18n, -title, -placeholder, -aria-label; tekrar uygulanabilir', () => {
  // yarı çevrilmiş dil davranışı sınanır (en tamamlandı; burada geçici olarak tamamlanmamış işaretlenir)
  registerLanguage({ code: 'en', complete: false, autoDetect: false });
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
  // yarı çevrilmiş dilde sayfa lang=tr; çevrilen yaprak öğe kendi lang'ini taşır (CSS uppercase doğru dilde)
  assert.equal(a.getAttribute('lang'), 'en');
  assert.equal(b.getAttribute('lang'), null, 'yalnız metni çevrilen öğe');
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
  // core grubu fan-out ile büyür (editor/main/calc-panel/grid/panel-ui iletileri); alt sınır seed kapsamını korur
  assert.ok(keys.length >= 150 && keys.length <= 5000, `core katalog boyutu ${keys.length}`);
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
  // diyalog sonucu: çıktı dili seçimi temiz çizimi "kaydedilmemiş iş" saymaz
  const P = (res, wasDirty, extra = {}) => L.languageChangePlan({ res, cur: 'tr', curOut: 'tr', wasDirty, ...extra });
  assert.deepEqual(P({ ui: 'en', out: 'tr' }, false), { outChanged: false, uiChanged: true, reload: 'offer' });
  assert.deepEqual(P({ ui: 'en', out: 'en' }, false), { outChanged: true, uiChanged: true, reload: 'saveOut' });
  assert.deepEqual(P({ ui: 'en', out: 'en' }, true), { outChanged: true, uiChanged: true, reload: 'unsaved' });
  assert.deepEqual(P({ ui: 'tr', out: 'en' }, false), { outChanged: true, uiChanged: false, reload: null });
  assert.deepEqual(P({ ui: 'en', out: 'en' }, false, { hasDoc: false }), { outChanged: false, uiChanged: true, reload: 'offer' });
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

test('çıkarıcı: web worker — girişte t() hata (--check 1), içe aktarılan modülde uyarı, N_ serbest ve anahtar sayılır', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-i18n-w-'));
  try {
    const w = (f, src) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), src); };
    w('src/main.js', "const wk = new Worker(new URL('./net/solver.worker.js', import.meta.url), { type: 'module' });\nnew Worker(new URL('./geo/bvh.js', import.meta.url));\n");
    w('src/net/solver.worker.js', "import { t, N_ } from '../i18n.js';\nimport { calc } from './calc.js';\nthrow new Error(N_('Dosya okunamadı'));\npostMessage(t('Hesap bitti'));\n");
    w('src/net/calc.js', "import { t } from '../i18n.js';\nexport const calc = () => t('Ortak ileti');\n");
    w('src/geo/bvh.js', "postMessage(1);\n");
    w('src/parser.worker.js', "import { N_ } from './i18n.js';\npostMessage({ error: N_('Bozuk dosya') });\n");
    w('src/i18n.js', 'export const t = (s) => s;\n');
    const wf = new Map([...workerFiles(root)].map(([f, k]) => [path.relative(root, f).split(path.sep).join('/'), k]));
    assert.equal(wf.get('src/net/solver.worker.js'), 'entry');
    assert.equal(wf.get('src/geo/bvh.js'), 'entry', 'new Worker(new URL(...)) hedefi');
    assert.equal(wf.get('src/parser.worker.js'), 'entry', '*.worker.js adı');
    assert.equal(wf.get('src/net/calc.js'), 'dep');
    assert.equal(wf.has('src/main.js'), false);
    const r = checkWorkers(root);
    assert.deepEqual(r.errors.map((e) => [e.file, e.line, e.fn]), [['src/net/solver.worker.js', 4, 't']]);
    assert.deepEqual(r.warnings.map((e) => [e.file, e.fn]), [['src/net/calc.js', 't']]);
    const { used } = collectUsed(root);
    assert.ok(used.has('Dosya okunamadı') && used.has('Bozuk dosya'), 'N_ anahtarları katalog için toplanır');
    assert.deepEqual(findTurkishLiterals("import { N_ } from './i18n.js';\nconst m = N_('İşaretli ileti');\n"), [], 'N_ argümanı sarılmış sayılır');
    const tool = fileURLToPathSafe(new URL('../tools/i18n-extract.mjs', import.meta.url));
    let code = 0;
    try { execFileSync(process.execPath, [tool, '--check', `--root=${root}`], { stdio: 'pipe' }); } catch (e) { code = e.status; }
    assert.equal(code, 1, "worker girişinde t() → çıkış 1");
    w('src/net/solver.worker.js', "import { N_ } from '../i18n.js';\nimport { calc } from './calc.js';\npostMessage(N_('Hesap bitti'));\n");
    execFileSync(process.execPath, [tool, '--check', `--root=${root}`], { stdio: 'pipe' }); // yalnız uyarı → geçer
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
  assert.equal(N_('Dosya okunamadı'), 'Dosya okunamadı');
});

test('vite-preload-main: main parçası ve statik bağımlılıkları sırayla, döngü güvenli', () => {
  const bundle = {
    'assets/index-a.js': { type: 'chunk', fileName: 'assets/index-a.js', facadeModuleId: '/r/src/boot.js', imports: ['assets/i18n-b.js'] },
    'assets/main-c.js': { type: 'chunk', fileName: 'assets/main-c.js', facadeModuleId: 'C:\\r\\src\\main.js', imports: ['assets/ext-d.js', 'assets/i18n-b.js'] },
    'assets/ext-d.js': { type: 'chunk', fileName: 'assets/ext-d.js', imports: ['assets/main-c.js'] },
    'assets/i18n-b.js': { type: 'chunk', fileName: 'assets/i18n-b.js', imports: [] },
    'assets/style.css': { type: 'asset', fileName: 'assets/style.css' },
  };
  assert.deepEqual(preloadChunksFor(bundle, 'src/main.js'), ['assets/main-c.js', 'assets/ext-d.js', 'assets/i18n-b.js']);
  assert.deepEqual(preloadChunksFor(bundle, 'src/yok.js'), []);
  assert.deepEqual(preloadChunksFor(undefined, 'src/main.js'), []);
});

test('depo: --check geçer (gerçek kataloglar)', () => {
  const tool = fileURLToPathSafe(new URL('../tools/i18n-extract.mjs', import.meta.url));
  execFileSync(process.execPath, [tool, '--check'], { stdio: 'pipe', cwd: fileURLToPathSafe(new URL('..', import.meta.url)) });
});

import { fileURLToPath as fileURLToPathSafe } from 'node:url';
