// Şalt cihazında "açık" = devre kesik, "kapalı" = iletiyor. Çeviri bunu özellik açma / kapama sözcüğüyle (on, enabled, active) yazamaz: okuyan enerjili hattı kesik sanır.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadCatalogs, extractCalls, sourceFiles } from '../tools/i18n-extract.mjs';

const root = new URL('..', import.meta.url), read = (p) => readFileSync(new URL(p, root), 'utf8');
const cats = loadCatalogs(process.cwd()), CTX = '\u0004', S = (m) => `şalter${CTX}${m}`;
const LANGS12 = ['ar', 'de', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'pl', 'pt-BR', 'ru', 'zh-CN'];

/** Özellik açma / kapama sözcükleri (şalt konumu için yasak) */
const ONOFF = {
  ar: /مُ?فعّ?ل|تفعيل|تشغيل|مُ?شغّ?ل|إيقاف|متوقف|مُ?عطّ?ل/, de: /\b(ein|aus|aktiv\w*|deaktiv\w*|(ein|aus)(ge)?schalte\w*)\b/i, en: /\b(on|off|enabled?|disabled?|active|inactive|activated)\b/i,
  es: /(des)?activ[ao]|encendid|apagad/i, fr: /(dés)?activ[ée]|allumé|éteint/i, it: /(dis)?attiv[aoei]|acces[oa]|spent[oa]/i, ja: /オン|オフ|有効|無効/, ko: /켜|켠|끄|꺼|활성/,
  pl: /(?<!\p{L})wy?łącz(on|en|\s|$)|(?<!\p{L})włącz|aktywn/iu, 'pt-BR': /(des)?ativ[ao]|liga[dr]/i, ru: /(?<!\p{L})(вкл|откл|выкл\.)|включ[её]н|отключ|активн/iu, 'zh-CN': /打开|开启|关闭|启用|停用|^[开关]$/,
};
/** Konum sözcükleri: [açık (kesik), kapalı (iletiyor)] */
const POS = {
  ar: [/فتح|مفتوح/, /غلق|إغلاق/], de: [/offen|öffn/i, /schl(ie|o)(ss|ß)/i], en: [/open/i, /clos/i], es: [/abr|abier|apert/i, /cerr|cierr/i], fr: [/ouv/i, /ferm/i], it: [/apert|apr/i, /chiu/i],
  ja: [/開/, /閉|投入/], ko: [/개방|개로/, /투입|폐로/], pl: [/otw/i, /zamk|zamyk/i], 'pt-BR': [/ab(er|r)/i, /fech/i], ru: [/раз[оы]?мы?к/i, /(?<!\p{L})зам[ыо]?к/iu], 'zh-CN': [/断开|常开/, /闭/],
};
/** [dosya, anahtar, geçmesi gereken konum: 'a' açık, 'k' kapalı, 'ak' ikisi] */
const PLACES = [
  ['src/ext/netmodel.js', S('açık'), 'a'], ['src/ext/netmodel.js', S('kapalı'), 'k'], ['src/ext/netmodel.js', S('AÇIK'), 'a'], ['src/ext/netmodel.js', 'normalde açık', 'a'], ['src/ext/netmodel.js', 'normalde kapalı', 'k'],
  ['src/net/opmodes.js', S('açık'), 'a'], ['src/net/opmodes.js', S('kapalı'), 'k'], ['src/net/opmodes.js', S('AÇIK'), 'a'], ['src/net/opmodes.js', S('açılıyor'), 'a'], ['src/net/opmodes.js', S('kapatılıyor'), 'k'],
  ['src/net/opmodes.js', '{v1} devre dışı (kuplaj kapalı)', 'k'],
  ['src/export/net/doccsv.js', S('açık'), 'a'], ['src/export/net/doccsv.js', S('kapalı'), 'k'],
  ['src/net/views.js', S('AÇIK'), 'a'], ['src/net/views.js', 'Açık şalter', 'a'], ['src/net/views.js', 'Kapalı şalter', 'k'], ['src/net/views.js', 'Şalter: {v1} kapalı, {offN} açık · enerjisiz devre: {length}', 'ak'],
  ['src/net/faultsim.js', '{label} açmaz{v1} — kapalı kalır', 'k'], ['src/netgraph.js', 'Açık şalterler', 'a'],
  ['src/ext/impact.js', S('AÇIK'), 'a'], ['src/ext/impact.js', 'AÇIK {circuit}', 'a'], ['src/ext/impact.js', S('Aç'), 'a'], ['src/ext/impact.js', S('Kapat'), 'k'], ['src/ext/impact.js', S('Tümünü kapat'), 'k'],
  ['src/ext/impact.js', S('AÇILDI'), 'a'], ['src/ext/impact.js', S('açıldı'), 'a'], ['src/ext/impact.js', S('kapatıldı'), 'k'], ['src/ext/impact.js', 'kapalı · enerjili', 'k'],
  ['src/ext/impact.js', 'Şalteri aç', 'a'], ['src/ext/impact.js', 'Şalteri kapat', 'k'], ['src/ext/impact.js', 'Açık şalter yok', 'a'], ['src/ext/impact.js', 'Tüm şalterler kapatıldı', 'k'],
  ['src/ext/impact.js', '{n} açık şalter kapatıldı — simülasyon sıfırlandı', 'ak'], ['src/ext/impact.js', '{node} {state} — açık {n} şalter, enerjisiz: {off}', 'a'],
  ['src/ext/impact.js', 'Simülasyonda bu şalteri aç / kapat (yalnız kaplama)', 'ak'], ['src/ext/impact.js', 'Tüm şalterler kapalı. "Aç" ile bir şalteri simülasyonda açın; enerjisiz kalan yükler çizimde kırmızı gösterilir.', 'ak'],
  ['src/ext/impact.js', 'Şalteri aç simülasyonu — SALTERIAC', 'a'], ['src/ext/impact.js', 'Şalteri aç simülasyonu — enerjisiz kalanlar', 'a'],
];

test('şalt konumu 12 dilde açık / kapalı devre sözcüğüyle yazılır, özellik açma / kapama sözcüğüyle değil', () => {
  const keys = {}, bad = [];
  for (const [file, key, pos] of PLACES) {
    assert.ok((keys[file] ||= new Set(extractCalls(read(file)).map((c) => c.key))).has(key), `${file}: ${key.replace(CTX, '|')} yok`);
    for (const l of LANGS12) {
      // yer tutucu adı ({off}), Japonca "開閉器" (şalter) ve Almanca "löst aus" (açtırma) konum sözcüğü değildir
      const s = cats[l].merged[key]?.replace(/\{\w+\}|開閉器|löst nicht aus/g, ''), [a, k] = POS[l], at = `${l}: ${key.replace(CTX, '|')} → ${s}`;
      if (!s || ONOFF[l].test(s)) bad.push(at);
      else if ((pos.includes('a') && !a.test(s)) || (pos.includes('k') && !k.test(s)) || (pos === 'a' && k.test(s)) || (pos === 'k' && a.test(s))) bad.push(`konum: ${at}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('yasak sözcük listesi özellik anlamını gerçekten yakalar', () => {
  for (const l of LANGS12) for (const k of ['açık', 'AÇIK', 'kapalı', 'KAPALI']) assert.match(cats[l].merged[k], ONOFF[l], `${l}: ${k}`);
});

test('şalter durumundan (open / closed) seçilen sözcük bağlamsız yazılmaz', () => {
  const bare = /=== '(open|closed)' \? (t|tOut)\('(açık|AÇIK|Açık|kapalı|KAPALI|Kapalı|Aç|Kapat|açıldı|AÇILDI|kapatıldı|açılıyor|kapatılıyor)'/u, hits = [];
  assert.match("s === 'open' ? t('AÇIK') : 0", bare);
  for (const f of sourceFiles(process.cwd()).js) readFileSync(f, 'utf8').split('\n').forEach((x, i) => { if (bare.test(x)) hits.push(`${f}:${i + 1}`); });
  assert.deepEqual(hits, []);
});

test('simülasyon düğmesinin adı, düğmeyi anlatan cümledeki sözcüktür', () => {
  for (const l of LANGS12) {
    const s = cats[l].merged['Tüm şalterler kapalı. "Aç" ile bir şalteri simülasyonda açın; enerjisiz kalan yükler çizimde kırmızı gösterilir.'];
    assert.equal(/["„“«「]\s?([^"”“»」]+?)\s?["”“»」]/.exec(s)[1], cats[l].merged[S('Aç')], l);
  }
});

test('sekme kapatma, katman kapatma ve şalter kapatma ayrı metindir; tel numaralama şeması çizim şeması değildir', () => {
  const m = (l) => cats[l].merged;
  assert.deepEqual(['ru', 'zh-CN', 'ja', 'ko'].map((l) => m(l)['Tümünü kapat']), ['Закрыть все', '全部关闭', 'すべて閉じる', '모두 닫기']);
  for (const l of LANGS12) assert.match(m(l)[`katman${CTX}Tümünü kapat`], ONOFF[l], l);
  assert.equal(m('en')[`numaralama${CTX}Şema`], 'Numbering scheme');
  assert.notEqual(m('zh-CN')['Poz No'], m('zh-CN')['Sıra']);
});

test('Arapça ikil biçim: sayı adın önüne değil ayraç içinde sonuna yazılır', () => {
  const two = Object.values(cats.ar.groups).flatMap((g) => Object.entries(g)).filter(([, v]) => v?.two).map(([k, v]) => [k, v.two]);
  // ölçü / birim sayısı ve "{n} öğeden" oranı ad değildir
  const skip = /çizim birimi|1 m = |\{nx\}×\{n\}|\{n\} bayt|· \{n\} atlandı|\/\{n\}|ilk \{n\}|^\{n\}\. /;
  assert.deepEqual(two.filter(([k, s]) => !skip.test(k) && /(?<![(/])\{n\} [\u0600-\u06ff]/.test(s)), []);
});
