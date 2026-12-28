// Aynı çıplak Türkçe anahtarın iki anlamda kullanılması: kataloglar tek haritada birleşir, son yüklenen sessizce kazanır.
//  1) kataloglar arası yeni çakışma: tests/fixtures/ceviri-cakisma.json bilinen listedir, yeni giren anahtar testi düşürür
//  2) anlamı ayrılmış çağrı yerleri bağlamlı (tc) kalır ve 12 dilde çevirisi vardır
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadCatalogs, extractCalls } from '../tools/i18n-extract.mjs';
import { addCatalog, setLang, t, tc } from '../src/i18n.js';

const root = new URL('..', import.meta.url), read = (p) => readFileSync(new URL(p, root), 'utf8');
const cats = loadCatalogs(process.cwd());
const LANGS12 = ['ar', 'de', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'pl', 'pt-BR', 'ru', 'zh-CN'];
const CTX = '\u0004';

test('bir dilin katalogları arasında aynı anahtara farklı çeviri: yalnız bilinen liste', () => {
  const known = JSON.parse(read('tests/fixtures/ceviri-cakisma.json')), now = {};
  for (const l of LANGS12) for (const { key } of cats[l].conflicts) (now[key] ||= new Set()).add(l);
  const fresh = Object.entries(now).flatMap(([k, s]) => [...s].filter((l) => !(known[k] || '').split(' ').includes(l)).map((l) => `${l}: ${k}`));
  assert.deepEqual(fresh, [], 'yeni çakışma: anlam farklıysa tc() bağlamı, aynıysa aynı çeviri kullanın');
  const gone = Object.entries(known).flatMap(([k, s]) => s.split(' ').filter((l) => !now[k]?.has(l)).map((l) => `${l}: ${k}`));
  assert.deepEqual(gone, [], 'giderilmiş çakışmayı bilinen listeden silin');
});

/** [dosya, bağlam, metin, Almanca] — çıplak hâli başka anlamda çevrili */
const SPLIT = [
  ['src/ext/layerpalette.js', 'katman', 'Aç', 'Einschalten'], ['src/ext/layerpalette.js', 'katman', 'Kapat', 'Ausschalten'], ['src/ext/layerpalette.js', 'katman', 'Çöz', 'Tauen'],
  ['src/ui/menu/layermenu.js', 'katman', 'Aç', 'Einschalten'], ['src/ui/menu/layermenu.js', 'katman', 'Kapat', 'Ausschalten'], ['src/ui/menu/layermenu.js', 'katman', 'Çöz', 'Tauen'],
  ['src/ext/layerpalette.js', 'katman', 'Boş', 'Leer'], ['src/ext/layerpalette.js', 'katman', 'Kullanılıyor', 'In Verwendung'], ['src/ext/layerstates.js', 'katman', 'Kullanılan', 'Verwendet'],
  ['src/snaps.js', 'yakalama', 'Düğüm', 'Punkt'], ['src/cmdline/ctxmenu.js', 'yakalama', 'Düğüm', 'Punkt'],
  ['src/props/registry.js', 'özellik', 'Konum', 'Position'], ['src/props/annotprops.js', 'özellik', 'Konum', 'Position'],
  ['src/ext/cloud.js', 'paylaşım', 'Bağlantı', 'Link'], ['src/ext/harmflow.js', 'gerilim', 'Seviye', 'Spannungsebene'], ['src/ext/earthlp.js', 'bina', 'Yapı', 'Bauwerk'],
  ['src/ext/linetypes.js', 'çizgi tipi', 'Görünüm', 'Darstellung'], ['src/ext/fields.js', 'ekran', 'Görünüm', 'Anzeige'], ['src/options/schema.js', 'ekran', 'Görünüm', 'Anzeige'],
  ['src/ext/fields.js', 'veri', 'Alan', 'Feld'], ['src/text/editorui.js', 'veri', 'Alan', 'Feld'], ['src/ext/pvstrings.js', 'veri', 'Alan', 'Feld'],
  ['src/pv/commissioning.js', 'veri', 'Alan', 'Feld'], ['src/pv/yieldreport.js', 'veri', 'Alan', 'Feld'], ['src/ext/plcpages.js', 'veri', 'Alan', 'Feld'],
  ['src/ext/compare.js', 'karşılaştırma', 'Bulut', 'Rev.-Wolke'],
  ['src/compare.js', 'doğrultu', 'Yön', 'Richtung'], ['src/comparereport.js', 'doğrultu', 'Yön', 'Richtung'], ['src/ext/compare.js', 'doğrultu', 'Yön', 'Richtung'],
  ['src/revimpactreport.js', 'doğrultu', 'Yön', 'Richtung'], ['src/ext/netmodel.js', 'doğrultu', 'Yön', 'Richtung'], ['src/ext/ugr.js', 'doğrultu', 'Yön', 'Richtung'],
  ['src/ext/license.js', 'kullanıcı', 'Hesap', 'Konto'], ['src/ext/license.js', 'belirteç', 'Geçerli', 'Gültig'],
  ['src/commands/draw.js', 'spline', 'Kiriş', 'Sehne'], ['src/overkill.js', 'özellik', 'Kalınlık', 'Objekthöhe'], ['src/matchprop.js', 'özellik', 'Kalınlık', 'Objekthöhe'],
  ['src/ext/cmdparity.js', 'görüntü', 'Ekran', 'Bildschirm'], ['src/ext/pvelec.js', 'FV', 'Dizi', 'PV-Generator'], ['src/ext/schemnet.js', 'klemens', 'Dizi', 'Klemmleiste'],
  ['src/dim/vars.js', 'ok ucu', 'Kutu', 'Quadrat'], ['src/ext/blocks.js', 'özellik', 'Sabit', 'Konstant'], ['src/ext/blocks.js', 'özellik', 'Doğrula', 'Prüfen'],
  ['src/commands/addselected.js', 'komut', 'çıkış', 'beenden'], ['src/commands/revcloud.js', 'komut', 'çıkış', 'beenden'], ['src/commands/sketch.js', 'komut', 'çıkış', 'beenden'],
  ['src/reactivepenalty.js', 'sınır değer', 'sınır', 'Grenzwert'], ['src/ext/refdes.js', 'sıralama', 'Sıra', 'Reihenfolge'],
  ['src/ext/boqcost.js', 'ölçü birimi', 'birim', 'Einheit'], ['src/ext/datagrid.js', 'ölçü birimi', 'birim', 'Einheit'], ['src/ext/tccview.js', 'ölçü birimi', 'birim', 'Einheit'],
  ['src/ext/lightenergy.js', 'aydınlatma', 'Bölge {n}', 'Zone {n}'],
];
test('iki anlamlı kısa anahtarların çağrı yeri bağlamlı; 12 dilde çevirisi var', () => {
  for (const [file, ctx, msg, de] of SPLIT) {
    const calls = extractCalls(read(file)), key = ctx + CTX + msg;
    assert.ok(calls.some((c) => c.key === key), `${file}: tc('${ctx}', '${msg}') yok`);
    for (const l of LANGS12) assert.ok(cats[l].merged[key], `${l}: ${ctx}|${msg} çevrilmemiş`);
    assert.equal(cats.de.merged[key], de, `${file}: ${ctx}|${msg}`);
  }
});

test('Almanca: ağ düğümü Knoten, yakalama Punkt; katman menüsünde Çöz = Tauen', async () => {
  for (const g of Object.values(cats.de.groups)) addCatalog('de', g);
  setLang('de', { persist: false });
  assert.equal(t('Düğüm'), 'Knoten'); assert.equal(t('Tipik'), 'Typical'); assert.equal(t('Ölçü türü'), 'Messgröße'); assert.equal(t('Nötr'), 'Neutralleiter');
  const { SNAP_NAMES } = await import('../src/snaps.js');
  assert.equal(SNAP_NAMES.node, 'Punkt');
  const { ARROWS } = await import('../src/dim/vars.js').then((m) => ({ ARROWS: Object.values(m).find((x) => x?._BOXBLANK) }));
  assert.equal(ARROWS._BOXBLANK.label, 'Quadrat');
  assert.equal(tc('katman', 'Çöz'), 'Tauen'); assert.equal(t('Çöz'), 'Gruppierung aufheben');
  setLang('tr', { persist: false });
  assert.equal(tc('katman', 'Çöz'), 'Çöz');
});

/** 12 dilin bütün [dil, anahtar, metin] üçlüleri (çoğul biçimler ayrı) */
function* every(langs = LANGS12) {
  for (const l of langs) for (const [k, v] of Object.entries(cats[l].merged)) for (const s of typeof v === 'string' ? [v] : Object.values(v)) yield [l, k.slice(k.indexOf(CTX) + 1), s];
}

test('denetlenemedi / kontrol edilemedi / değerlendirilemedi "denetlenmedi" diye çevrilmez', () => {
  const notDone = {
    de: /(nicht|un)\s?(geprüft|bewertet)/i, en: /not (been )?(checked|verified|assessed|evaluated)|unchecked/i, es: /no (comprobad|verificad|evaluad)|sin (comprobar|verificar)/i,
    fr: /non (vérifié|contrôlé|évalué)/i, it: /non (è stat[oa] )?(verificat|controllat|valutat)/i, 'pt-BR': /não (verificad|avaliad)/i, pl: /nie ?(sprawdzon|zweryfikowan|oceniono)/i,
    ru: /не (провер(ен|ял)|оценен)/i, 'zh-CN': /未(检查|校核|验证|评估)/, ja: /未(確認|検証|検査|評価)/, ko: /미(확인|검사|검증|평가)|(확인|검사|평가)(되지|하지) 않/, ar: /غير مفحوص|لم يُفحص/,
  };
  const cannot = /konnte|möglich|bar\b|could|cannot|pud|vérifiable|évaluable|impossib|verificabil|valutabil|pôde|puderam|possível|można|niemożliw|удалось|невозможн|无法|できません|수 없|불가|تعذ/i;
  const bad = [...every()].filter(([l, k, s]) => /denetlenemedi|kontrol edilemedi|değerlendirilemedi/i.test(k) && notDone[l].test(s) && !cannot.test(s));
  assert.deepEqual(bad, []);
  assert.match(cats.de.merged['Kesme kapasitesi kontrol edilemedi: Icn girilmedi'], /nicht prüfbar/);
});

test('etiketin sonundaki / başındaki boşluk çeviride kaybolmaz (değer etikete bitişmez)', () => {
  const wide = (l) => l === 'zh-CN' || l === 'ja'; // tam genişlikte noktalama boşluk içerir
  const bad = [...every()].filter(([l, k, s]) => (/\s$/.test(k) && !/\s$/.test(s) && !(wide(l) && /[：，；。、]$/.test(s))) || (/^\s/.test(k) && !/^\s/.test(s) && !(wide(l) && /^[（，；、：。·]/.test(s))));
  assert.deepEqual(bad, []);
});

test('çeviride yazılması istenen sözcük gerçekten çalışır: komut adı, istem harfi, anahtar sözcük', () => {
  for (const [l, k, s] of every()) {
    if (/FOTOMETRİ(?! çekirdeği)/.test(k)) assert.match(s, /FOTOMETR[Iİ](?!\p{L})|PHOTOMETRY/u, `${l}: ${s}`);
    if (/^YILDIRIM verisinden/.test(k)) assert.match(s, /YILDIRIM/, `${l}: ${s}`);
    if (l !== 'en' && /^(EKAÇIKLAMALI|STLOUT) — .*\[Evet\/Hayır\]/.test(k)) assert.match(s, /\(Y(es)?\).*\(No?\)|Y=.* N=/, `${l}: ${s}`);
    if (/2:1 ya da Sığdır\)/.test(k)) assert.match(s, /\bFit\b/, `${l}: ${s}`);
    if (/\(mm\) ya da Ortala\.$/.test(k)) assert.match(s, /Center/, `${l}: ${s}`);
  }
});

test('Almanca: anlamı ters ya da yanlış çeviriler', () => {
  const de = cats.de.merged;
  assert.match(de['{I} — ilk açan: {v}, temizleme en geç {v2}; {v3}'], /spätestens nach \{v2\}/, 'v2 süredir, cihaz değil');
  for (const l of LANGS12) assert.doesNotMatch(cats[l].merged['{I} — ilk açan: {v}, temizleme en geç {v2}; {v3}'], /durch \{v2\}|by \{v2\}|por \{v2\}|par \{v2\}|da \{v2\}|przez \{v2\}|بواسطة \{v2\}|\{v2\}에 의해/, l);
  assert.equal(de[' · ayak {supports}'], ' · Stützen {supports}'); assert.equal(de['Düşür'], 'Herabsetzen');
  assert.equal(de['bara kanalı'], 'Stromschienensystem'); assert.equal(de['Pano cetveli'], de['pano cetveli']);
  const all = [...every(['de'])];
  for (const re of [/Wurzelverteiler/, /VOLLFÄCHE/, /Kollaboration/, /Notbeleuchtung/, /Kabelwanne/]) assert.deepEqual(all.filter(([, , s]) => re.test(s)), [], String(re));
  // k = 56 m/(Ω·mm²): birim iletkenliktir (ρ = 1/56 ≈ 0,0179 Ω·mm²/m), direnç değil
  const res = /direnci|widerstand|resistance|Resistencia|Résistance|Resistenza|Resistência|مقاومة|抵抗|저항/i;
  assert.deepEqual([...every()].filter(([, k, s]) => /^İletkenlik k = 56/.test(k) && res.test(s.split(';')[0])), []);
  assert.match(read('src/agent/tools/elec-size.js'), /'İletkenlik k = 56/);
});
