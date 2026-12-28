// Rusça katalog: hüküm sözcükleri (geçemedi / denetlenemedi / denetlenmedi), ters anlamlar, ГОСТ 8.417 birimleri ve tek terim.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCatalogs } from '../tools/i18n-extract.mjs';

const { groups, merged: ru } = loadCatalogs(process.cwd()).ru;
/** Bütün Rusça [grup, anahtar, metin] üçlüleri (çoğul biçimler ayrı) */
const all = Object.entries(groups).flatMap(([g, cat]) => Object.entries(cat).filter(([k]) => !k.startsWith('//'))
  .flatMap(([k, v]) => (typeof v === 'string' ? [v] : Object.values(v)).map((s) => [g, k, s])));
const having = (key, bad) => all.filter(([, k, s]) => key.test(k) && bad.test(s)).map(([g, k, s]) => `${g} | ${k} → ${s}`);

test('denetimi geçemeyen bara kanalı "denetim yapılmadı" diye yazılmaz', () => {
  assert.match(ru['Bara kanalı ({label}): denetim başarısız'], /не пройдена/);
  assert.deepEqual(having(/denetim başarısız/, /не выполн/), []);
});

test('denetlenemedi / hesaplanamadı: "denetlenmedi" ya da "sağlanmadı" okunan Rusça yok', () => {
  assert.deepEqual(having(/denetlenemedi$|denetlenemeyen|[Kk]ontrol edilem|denetim(ler)?i yapılamadı/, /[Нн]епровер|не проверя|проверка не выполнен|[Нн]е выполнено проверок|не выполнена проверка|проверки таблицы не выполнен/), []);
  assert.deepEqual(having(/^Hesap yapılamadı|hesaplanamadı/, /[Нн]е рассчитан|[Рр]асчёт не выполнен/), []);
  for (const f of Object.values(ru['{n} kontrol edilemedi'])) assert.match(f, /нельзя проверить: \{n\}/);
});

test('ters ya da yanlış anlam: açık nötr, sürücü çakışması, kaçak akım, davet, 3B tutamaç, katı ağı', () => {
  const is = (k, re) => assert.match(ru[k], re, k), not = (k, re) => assert.doesNotMatch(ru[k], re, k);
  // 4×4 açık (indirgenmemiş) nötr modeli; "обрыв нейтрали" nötr kopması arızasıdır
  assert.deepEqual(having(/[Aa]çık nötr \(4×4\)/, /обрыв|открыт/i), []);
  is('açık nötr (4×4)', /явная нейтраль/);
  assert.deepEqual(having(/sürücü çakışması|sürücü \/ bağlantı/, /драйвер/), [], 'besleyen kaynak çakışması, yazılım/LED sürücüsü değil');
  assert.deepEqual(having(/[Kk]açak akım/, /сверхток[а-я]* утечк/), []);
  is('Davet bekliyor', /принятия/);
  is('3B tutamaçla taşı', /ручк/);
  not('Katının B-rep verisi bulunamadı (ağıyla açıldı): {path}', /по сети/);
  is('Jenerik örnek FV modülü {p} Wp, {n} yarım hücre mono-Si (kurgusal, tipik değerler)', /\{p\} Вт пик/);
  not('DT', /ПО/); not('(DT yok)', /ПО/);
});

test('yazılacak ya da ekranda aranacak sözcük doğru: seçenek, sekme, öznitelik, komut', () => {
  assert.match(ru['WIPEOUT çerçeveleri [A=Açık K=Kapalı] <{doc}>'], /\(ON\).*\(OFF\)/); // geomtools.js ON / OFF kabul eder, ВКЛ kabul etmez
  assert.match(ru['-OVERKILL — Nesneleri seçin [Tümü(ALL)/Önceki(P)/Son(L)] (Enter: {v}):'], /Все\(ALL\)\/Предыдущий\(P\)\/Последний\(L\)/);
  assert.match(ru['{cable}: damarlar belirlenemedi — tip ("5G1,5") ya da DAMARLAR girin'], /DAMARLAR/);
  assert.deepEqual(having(/Sembol(ler)? sekmesi/, /Условные обозначения»|«Символ»/), [], `sekmenin adı: ${ru['Sembol']}`);
  assert.deepEqual(having(/SAHNE sekmesi/, /вкладк[аеу] SAHNE/), [], `sekmenin adı: ${ru['Sahneler']}`);
  assert.deepEqual(all.filter(([, , s]) => /<finish>|No trim|one per band|→ sema\)|'örnek'|yuvarla/.test(s)), []);
  assert.deepEqual(having(/DOSYARAPORU/, /DOSYARAPORU/), [], 'Rusça menüde komut FILEREPORT görünür');
});

test('tek terim: УЗО, ПСК, режим просмотра, СЭС, точка особого внимания, FV ekranlarında стринг', () => {
  assert.deepEqual(all.filter(([, , s]) => /УДТ/.test(s)), []);
  assert.deepEqual(having(/UCS/, /(текущей|Значок|относительно|изменении|Совпадает ли) UCS/), []);
  assert.deepEqual(having(/[İi]nceleme mod/, /рецензир/), []);
  assert.deepEqual(having(/(?<!\p{L})GES(?!\p{L})/u, /ФЭС/), []);
  assert.deepEqual(having(/[Vv]urgu nokta/, /акцентн/i), []);
  assert.deepEqual(having(/[Ss]tring/, /цепоч/).filter((s) => /^(pv|dalga4|u-veri-metin) /.test(s)), []);
});

test('pano devresi "группа"dır: aynı PANO ekranında "цепь" ile karışmaz', () => {
  for (const k of ['Örnek devreler', 'Panoda devre yok: denetim yapılmadı', 'Kontrol edilemeyen devreler (eksik veri)', 'Uygun olmayan devreler:', 'Denetim: yapılmadı (yalnız yedek devre)',
    '{no} numaralı devre panoda birden çok', 'Devrelerin güç ve cos φ değerlerini girin']) assert.match(ru[k], /[Гг]рупп/, k);
});

// Kullanıcının Latin birim yazdığı alanlar (GUC yalnız W / kW okur), başlık birimi okuyan içe aktarma ve dış araç dosyasının birimleri
const LATIN_OK = /GUC|başlık|kWh kabul|^Birimler: kV|^\{buses\} bara|Birim sonekleri|UNITS/;
test('birimler ГОСТ 8.417 Rusça gösterimle: Latin ve Kiril birim karışmaz', () => {
  const unit = '(?:[kM]?VA|kV?Ar|kvar|[kM]?Wh|kvarh|kWp|Wp|[kmM]?W|[km]?V|[km]?A|[kmM]?Ω|k?Hz|lx|lm|cd|mm²?|cm²?|km|m²?|ms|s|kJ|MB|KB|GB|KiB|rpm)';
  const after = new RegExp(`\\} ${unit}(?![\\p{L}\\d_=²³·(/′])`, 'u'), brack = new RegExp(`\\[${unit}\\]|\\((?:kA|mA|kW|kVA|MVA|kV|mm²?|m²|kWh|MWh|Hz|ms)\\)`, 'u');
  const bad = all.filter(([, k, s]) => !LATIN_OK.test(k) && (after.test(s) || brack.test(s))).map(([g, k, s]) => `${g} | ${k.slice(0, 80)} → ${s.slice(0, 120)}`);
  assert.deepEqual(bad, []);
  assert.deepEqual(having(/./, /(?<![\p{L}])rpm(?![\p{L}])|h\/year/u), [], 'İngilizce birim');
  // GUC okuyucusu (electrical.js parsePowerW) Kiril birimi okumaz: örnek Latin kalır
  assert.match(ru['GUC özniteliğine gücü W olarak ya da birimiyle yazın (ör. 300 veya 1,2 kW)'], /1,2 kW/);
});
