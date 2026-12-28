// Karar sözcükleri 12 dilde: uygun / uygun değil / kontrol edilemedi birbirine karışmaz, "yapılamadı" "yapılmadı" olmaz,
// denetimden geçmeyen öğe "denetlenmedi" görünmez, açık şalter fiil değildir, seçicilik tek terimdir
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCatalogs } from '../tools/i18n-extract.mjs';
import { addCatalog, setLang } from '../src/i18n.js';
import { kararMetni } from '../src/karar.js';

const cats = loadCatalogs(process.cwd()), CTX = '\u0004';
const LANGS12 = ['ar', 'de', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'pl', 'pt-BR', 'ru', 'zh-CN'];
const forms = (v) => (typeof v === 'string' ? [v] : Object.values(v));
const get = (l, k) => { const v = cats[l].merged[k]; assert.ok(v, `${l}: ${k} çevrilmemiş`); return forms(v); };

/** Elle yazılmış sözlük: [olumlu, olumsuz, karar verilemedi] */
const W = {
  ar: [/مطابق|كافٍ|كافية|متحقق|مستوف|محقق|انتقائي/, /غير|لا |لم /, /تعذّ?ر/],
  de: [/konform|OK|bestanden|geeignet|ausreichend|erfüllt|eingehalten|selektiv|erreicht|gegeben/i, /nicht|unzureichend|\bun/i, /nicht (prüfbar|bewertbar|möglich)|konnten? nicht/i],
  en: [/compliant|conform|OK|adequate|satisfied|sufficient|selectiv|\bmet\b/i, /\bnot?\b|\bin(adequate|sufficient)|\bnon/i, /could not|cannot|unable/i],
  es: [/conforme|cumple|correcto|adecuad|suficiente|selectiv|respeta/i, /\bno\b|insuficiente|inadecuad|incumpl/i, /no se (pud|pued|ha pod)|imposible|no (verificable|comprobable)/i],
  fr: [/conforme|OK|suffisant|satisfait|respecté|sélecti/i, /\bnon\b|insuffisant|\bpas\b/i, /impossible|non (vérifiable|évaluable|contrôlable)|n[’'].*pu/i],
  it: [/conform[ei]|OK|adeguat|soddisfatt|rispettat|selettiv/i, /\bnon\b|inadeguat|insufficient/i, /non verificabil|impossibil/i],
  ja: [/適合|満たし|確保|充足|選択性あり|完全選択性/, /不|なし|ません|ない/, /不可|できませんでした|できな/],
  ko: [/적합|충족|정상|선택차단됨|완전 선택차단/, /부적합|미충족|부족|안 됨/, /불가|수 없|못한/],
  pl: [/zgodn|OK|pozytywn|wystarczając|spełnion|zachowan|selektywn/i, /niezgodn|\bnie|brak/i, /nie (można|udało)|niemożliw|niesprawdzaln/i],
  'pt-BR': [/conforme|OK|adequad|suficiente|atendid|seletiv/i, /\bnão\b|insuficiente|inadequad/i, /não verificáve|não (foi|foram|puderam) possível|não foi possível|impossíve|que não puderam/i],
  ru: [/соответств|ОК|достаточ|выполн|соблюд|выдержан|обеспеч|селектив/i, /(^|[^а-я])не([^а-я]|соотв|достат|селект)/i, /нельзя|невозможно|не удалось/i],
  'zh-CN': [/合格|满足|有选择性|完全选择性|符合/, /不|未满足|无选择性/, /无法/],
};
const OK = ['uygun', 'Uygun', 'UYGUN', 'UYGUN ✓', '✓ uygun', '{level} uygun', 'yeterli', 'sağlanıyor', 'sağlandı', 'seçici', 'tam seçici', ', tümü uygun', 'Tasarım uygun', 'Denetim: UYGUN', 'UYGUN — {summary}'];
const BAD = ['uygun değil', 'Uygun değil', 'UYGUN DEĞİL', 'UYGUN DEĞİL ✗', '✖ uygun değil', '✗ uygun değil', 'yetersiz', 'sağlanmıyor', 'sağlanmadı', 'SEÇİCİ DEĞİL', ', uygun olmayan: {list}', 'Tasarım UYGUN DEĞİL', 'UYGUN DEĞİL — {summary}'];
const UNK = ['kontrol edilemedi', 'Kontrol edilemedi', ' · kontrol edilemedi', 'değerlendirilemedi', 'seçicilik kontrol edilemedi', 'KONTROL EDİLEMEDİ –', ', kontrol edilemeyen: {list}', 'Kontrol edilemeyen devreler (eksik veri)',
  'Kontrol edilemeyen ya da sağlanmayan koşullar:', '{n} kontrol edilemedi', '{n} satır kontrol edilemedi', ' · {n} denetim kontrol edilemedi', 'ACILDENETIM: {n} denetim kontrol edilemedi', '{n} madde çalıştırılamadı: kontrol edilemedi.', 'Bara kontrolü yapılamadı: {v}'];

test('karar sözcükleri: uygun, uygun değil, kontrol edilemedi her dilde ayrı ve doğru yönde', () => {
  const bad = [];
  for (const l of LANGS12) {
    const [ok, no, unk] = W[l];
    const check = (keys, f) => { for (const k of keys) for (const s of get(l, k)) if (!f(s.replace(/\{\w+\}/g, ''))) bad.push(`${l} | ${k} → ${s}`); };
    check(OK, (s) => ok.test(s) && !no.test(s) && !unk.test(s));
    check(BAD, (s) => no.test(s) && !unk.test(s));
    check(UNK, (s) => unk.test(s));
  }
  assert.deepEqual(bad, []);
});

test('kararMetni üç sonucu 12 dilde birbirinden farklı yazar', () => {
  for (const l of LANGS12) {
    for (const g of Object.values(cats[l].groups)) addCatalog(l, g);
    setLang(l, { persist: false });
    const [a, b, c] = [true, false, null].map((x) => kararMetni(x)), [ok, no, unk] = W[l];
    assert.equal(new Set([a, b, c]).size, 3, l);
    assert.ok(ok.test(a) && !no.test(a) && no.test(b) && !unk.test(b) && unk.test(c), `${l}: ${a} / ${b} / ${c}`);
  }
  setLang('tr', { persist: false });
});

/** Yapılmamış denetimi anlatan söz; "yapılamadı" kaydında yalnız "konnte / could not" gibi bir sözle birlikte olur */
const NOTDONE = {
  ar: /غير مفحوص|لم (يُ|تُ)(فحص|تحقق|قيَّ?م)/, de: /(nicht|un)\s?(geprüft|bewertet)/i, en: /not (been )?(checked|verified|assessed|evaluated)|unchecked/i, es: /no (comprobad|verificad|evaluad)|sin (comprobar|verificar|evaluar|decisión)|pendiente/i,
  fr: /non (vérifié|contrôlé|évalué|effectué)/i, it: /non (è stat[oa] |sono stat[ie] )?(verificat|controllat|valutat|eseguit)/i, ja: /未(確認|検証|検査|評価|チェック|実施)/, ko: /미(확인|검사|검증|평가|점검)|(확인|검사|평가|검증)(되지|하지) 않/,
  pl: /(?<!\p{L})nie ?(sprawdzon|zweryfikowan|ocenion|wykonan)/iu, 'pt-BR': /não (verificad|avaliad|realizad)|sem (verif|decis)/i, ru: /не ?(провер(ен|ял)|оценен|выполнен)|непровер/i, 'zh-CN': /未(检查|校核|校验|验证|评估|执行)/,
};
test('kontrol edilemeyen / denetlenemeyen "kontrol edilmedi" diye çevrilmez (ortaç ve çoğul biçimler dahil)', () => {
  const bad = [];
  for (const l of LANGS12) for (const [k0, v] of Object.entries(cats[l].merged)) {
    const k = k0.slice(k0.indexOf(CTX) + 1);
    // cümlede ayrıca yapılmamış denetim ya da başka bir "olmadı" anlatılıyorsa karışır; onlar elle okundu
    if (!/(denetlen|kontrol edil|değerlendiril)eme(di|yen|z)|karar verilemedi/i.test(k) || /denetlenm[ei](yen|miş|di)|çalıştırılamadı|sağlanmayan/.test(k)) continue;
    for (const s of forms(v)) if (NOTDONE[l].test(s) && !(l === 'de' && /konnte|kann/.test(s)) && !(l === 'en' && /could not|cannot/.test(s))) bad.push(`${l} | ${k} → ${s}`);
  }
  assert.deepEqual(bad, []);
});

test('bara kanalı denetimden geçmediyse "denetlenmedi / denetim yapılamadı" okunmaz', () => {
  const fail = { ar: /لم يجتز/, de: /nicht bestanden/, en: /does not pass/, es: /no supera/, fr: /non satisfaite/, it: /non superata/, ja: /不適合/, ko: /부적합/, pl: /negatywny/, 'pt-BR': /reprovado/, ru: /не пройдена/, 'zh-CN': /不合格/ };
  for (const l of LANGS12) for (const s of get(l, 'Bara kanalı ({label}): denetim başarısız')) {
    assert.match(s, fail[l], l); assert.doesNotMatch(s, NOTDONE[l], l); assert.doesNotMatch(s, W[l][2], l);
  }
});

test('açık şalter "açılmış"tır, "aç" komutu değildir; açık nötr (4×4) kopuk nötr değildir', () => {
  for (const [l, v] of Object.entries({ es: 'ABIERTO', it: 'APERTO', 'pt-BR': 'ABERTO', pl: 'OTWARTY', en: 'OPEN', de: 'OFFEN', fr: 'OUVERT', ar: 'مفتوح' })) assert.deepEqual(get(l, 'AÇIK {circuit}'), [`${v} {circuit}`]);
  const broken = /open|offen|ouvert|abiert|abert|interrott|isolat|przerw|обрыв|открыт|مفتوح|断开|开路|断線|開放|단선|개방/i;
  for (const l of LANGS12) for (const k of ['açık nötr (4×4)', 'Açık nötr (4×4) yalnız tek nötr iletkenli havai hat geometrisinde kurulur', '{v1}: açık nötr (4×4) yalnız tek nötr iletkenli havai hat geometrisinde kurulabilir — {type} modelinde topraklı nötr (3×3) kullanıldı']) for (const s of get(l, k)) assert.doesNotMatch(s, broken, l);
});

test('seçicilik tek terim, koruma koordinasyonundan ayrı; Arapçada devre tek sözcük', () => {
  const all = (l, re) => Object.entries(cats[l].merged).filter(([k]) => re.test(k)).flatMap(([k, v]) => forms(v).map((s) => [k, s]));
  const sel = /seçici(?! ?ile açma)/i, not = (l, re, w) => assert.deepEqual(all(l, re).filter(([, s]) => w.test(s)), [], l);
  not('ja', sel, /保護協調|選択遮断|選択協調|協調(あり|なし)/); not('ko', sel, /선택 ?협조|선택성/); not('ar', /devre/i, /دائر(ة|ت)|دوائر/);
  for (const l of LANGS12) assert.notDeepEqual(get(l, 'Seçicilik'), get(l, 'OG/AG koruma koordinasyonu'));
  assert.match(get('ja', 'OG/AG koruma koordinasyonu')[0], /保護協調/);
});

test('Çince: "125 A üstü" 125 A\'in kendisini içermez; Japonca "güç eksik" elektrik kesintisi değildir', () => {
  assert.deepEqual(Object.entries(cats['zh-CN'].merged).filter(([k, v]) => /125 A (üstü|{ref})|≤ 125 A/.test(k) && forms(v).some((s) => /125 A 以上/.test(s))), []);
  assert.doesNotMatch(get('ja', 'güç eksik')[0], /電力不足/);
});
