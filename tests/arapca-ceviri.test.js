// Arapça katalog: ters anlamlar, yazılınca çalışmayan sözcükler, çevrilmemiş istem seçenekleri ve tek terim
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCatalogs } from '../tools/i18n-extract.mjs';
import { compileFilter } from '../src/ui/grid.js';

const { merged: ar, groups } = loadCatalogs(process.cwd()).ar, CTX = '\u0004';
/** Bütün katalogların [anahtar, metin] çiftleri (ezilen kopyalar ve çoğul biçimler dahil) */
const all = Object.values(groups).flatMap((g) => Object.entries(g)).filter(([k]) => !k.startsWith('//')).flatMap(([k, v]) => (typeof v === 'string' ? [v] : Object.values(v)).map((s) => [k, s]));
const having = (key, bad) => all.filter(([k, s]) => key.test(k) && bad.test(s)).map(([k, s]) => `${k} → ${s}`);

test('denetim sonucu "uygun" مطابق ile yazılır, "elverişli" (مناسب) ile değil', () => {
  assert.deepEqual(having(/UYGUN|^tümü uygun$|uygun değil \/ kontrol edilemedi|^uygun değil \(\{cnt\}/, /مناسب/), []);
});

test('ters ya da kaymış anlam', () => {
  assert.deepEqual(having(/lisanssız|LİSANSSIZ|ELEKTRİK ÜRETİM TESİSİ PROJE/i, /غير (ال)?مرخ|بدون ترخيص/), [], 'lisanssız üretim izinsiz üretim değildir');
  assert.equal(ar["Reaktans x' [Ω/km]"], "المفاعلة x' [Ω/km]");
  assert.deepEqual(having(/./, /ممانعة/), [], 'empedans معاوقة, reaktans مفاعلة: üçüncü sözcük ikisini karıştırır');
  assert.deepEqual(having(/döngü reaktansı 2/, /معاوقة الحلقة 2·x/), []);
  assert.deepEqual(having(/aynı anda anahtar/, /تُفتح|الفتح/), [], 'ani akım devreye almada oluşur, açmada değil');
  assert.deepEqual(having(/en geç (açma|eğri)|^en geç/, /أحدث|آخر (فصل|تشغيل)|الأخير/), [], 'en geç eğri en yavaş eğridir, en yeni ya da sonuncu değil');
  assert.deepEqual(having(/ekran(lı|sız)/i, /مُدر|محجبة/), [], 'ekranlı kablo zırhlı kablo değildir');
  assert.match(ar['Mil (binde bir inç)'], /جزء من ألف/);
  assert.equal(ar[`menü${CTX}Verim`], 'الإنتاج');
  assert.deepEqual(having(/seçilmeyen panoların/, /لم تُترك/), []);
  assert.deepEqual(having(/[13]F/, /(?<![\d×])[13]P(?!\w)/).filter((s) => !/2P|4P/.test(s)), [], 'faz sayısı kutup sayısı değildir');
});

test('yazılacak sözcük programın kabul ettiği sözcüktür', () => {
  const hint = ar['Filtre: metin (içerir), =tam, !içermez, >5, <=3, a*b, (boş), (dolu)'], words = hint.slice(hint.indexOf('a*b')).match(/\([^()]+\)/g);
  assert.deepEqual(words, ['(فارغ)', '(غير فارغ)']);
  assert.deepEqual(words.map((w) => ['', 'x'].map((t) => compileFilter(w)(t, t))), [[true, false], [false, true]]);
  assert.match(ar['{cable}: damarlar belirlenemedi — tip ("5G1,5") ya da DAMARLAR girin'], /DAMARLAR/);
  assert.deepEqual(having(/"cabinet"/, /"الخزانة"/), []);
  assert.deepEqual([ar.DT, ar['(DT yok)']], ['DT', '(لا يوجد DT)']);
  assert.deepEqual(having(/Model sekmesi/, /تبويب النموذج/), [], `sekmenin adı: ${ar[`sekme${CTX}Model`]}`);
});

test('istem seçeneği, birim ve örnek İngilizce ya da Türkçe kalmaz', () => {
  assert.deepEqual(all.filter(([, s]) => /\[Yes|<Yes>|\((exclusive|inclusive|empty|non-empty)\)|h\/yıl|→ sema\)|'örnek'|SAMPLE-A|@L<angle|@width|<percent>|gerekçe|تبويب (Panel|Catalogue)/.test(s)), []);
  assert.deepEqual(having(/m²|\{(max|m)\} (mm|m|MB)|\(sn\)|^W\//, /م²|\} مم|\} م[ .]|ميغابايت|\(ث\)|واط/), []);
});

test('tek terim: المفتاح الرئيسي, قدرة, الردّية, تهشير, نمط, الطاقة الحادثة; nesne kimliği (handle) tutamaç (grip) değildir', () => {
  assert.deepEqual(having(/ana şalter/i, /القاطع الرئيسي/), []);
  assert.deepEqual(having(/./, /استطاع/), []);
  assert.deepEqual(having(/reaktif/i, /غير (ال)?فعال/), []);
  assert.deepEqual(having(/(?<!\p{L})tarama/iu, /تظليل/), []);
  assert.deepEqual(having(/desen/i, /نق(ش|وش)/), []);
  assert.deepEqual(having(/olay enerjisi/i, /الساقطة|طاقة الحدث/), []);
  assert.deepEqual(having(/handle|aynı tutamaç|^Tutamaç( \((5|A|B)\))?$|^tutamaç: |tutamaç \/ UID|şekil kimlikleri/, /م?قابض|مقبض/), []);
  assert.equal(ar['Tutamaç: {label}'], 'مقبض: {label}', 'tutamaçla düzenleme adımı');
});
