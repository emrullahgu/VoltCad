// Lehçe katalog: dondurulmuş / kilitli katman ayrımı, ters anlamlar, yazılınca çalışmayan sözcükler ve tek terim
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCatalogs } from '../tools/i18n-extract.mjs';
import { compileFilter } from '../src/ui/grid.js';
import { parseSelectivityTable } from '../src/tcc/tables.js';

const { merged: pl, groups } = loadCatalogs(process.cwd()).pl, CTX = '\u0004';
/** Bütün katalogların [anahtar, metin] çiftleri (ezilen kopyalar ve çoğul biçimler dahil) */
const all = Object.values(groups).flatMap((g) => Object.entries(g)).filter(([k]) => !k.startsWith('//')).flatMap(([k, v]) => (typeof v === 'string' ? [v] : Object.values(v)).map((s) => [k, s]));
const having = (key, bad) => all.filter(([k, s]) => key.test(k) && bad.test(s)).map(([k, s]) => `${k} → ${s}`);

test('dondurulmuş katman "zamrożona", kilitli katman "zablokowana": iki durum aynı sözcükle yazılmaz', () => {
  const only = /^(?!.*[Kk]ili[td]).*([Dd]onu[kğ]|[Dd]ondur|[Dd]onmuş|[Çç]özü?[kl]|katmanları çöz|Pencerede çöz)/s;
  assert.deepEqual(having(only, /(warstw|rzutni|^).*(zablok|odblok)/is), []);
  assert.deepEqual(having(/[Kk]ili[td].*katman|katman.*[Kk]ili[td]/s, /zamkni|otwart|otwarci|do edycji/i), []);
  for (const [k, v] of Object.entries({ Dondur: 'Zamroź', Dondurulmuş: 'Zamrożona', dondurulmuş: 'zamrożona', Kilitli: 'Zablokowana', kilitli: 'zablokowana', 'Dondurulmuş: çöz': 'Zamrożona: odmroź', 'Kilitli: kilidi aç': 'Zablokowana: odblokuj', [`katman${CTX}Çöz`]: 'Odmroź', [`menü${CTX}Kilitle`]: 'Zablokuj' })) assert.equal(pl[k], v, k);
  assert.match(pl['Tüm katmanlar açık, çözük, kilitsiz ve opak'], /odmrożone, odblokowane/);
});

test('anlamı kaymış çeviriler', () => {
  assert.deepEqual(having(/alma akım/, /rozruchow/), [], 'alma akımı kalkış akımı değildir');
  assert.deepEqual(having(/kullanıcı doğrulamalı TR/, /zweryfikowane przez/), [], 'doğrulanacak değer doğrulanmış gösterilmez');
  assert.equal(pl['Tuşlar'], 'Klawisze'); assert.equal(pl['Eğri'], 'Krzywa');
  assert.deepEqual(having(/Işık dağılım eğrisi/, /Bryła/), [], 'eğri, üç boyutlu fotometrik katı değildir');
  assert.deepEqual(having(/^(?!.*[Mm]otor).*(LED sürücü|sürücü ani|ani akım)/s, /rozruchow/), [], 'LED sürücünün ani akımı motor kalkış akımı değildir');
  assert.deepEqual(having(/Tenerji/, /Tnapięcie/), [], 'süre, gerilim değildir');
  assert.deepEqual(having(/DALI ark/, /łuk/i), []);
  assert.deepEqual(having(/\(hariç\)/, /wyłącznie/), [], '"wyłącznie" yalnız demektir, sınır dışı değil');
  assert.deepEqual(having(/— korunur|\(korunur\)/, /zachowano/), [], 'henüz yapılmamış iş yapılmış görünmez');
});

test('yazılacak sözcük programın kabul ettiği sözcüktür', () => {
  const hint = pl['Filtre: metin (içerir), =tam, !içermez, >5, <=3, a*b, (boş), (dolu)'], words = hint.slice(hint.indexOf('a*b')).match(/\([^()]+\)/g);
  assert.equal(words.length, 2);
  assert.deepEqual(words.map((w) => ['', 'x'].map((t) => compileFilter(w)(t, t))), [[true, false], [false, true]]);
  for (const [, s] of all.filter(([k]) => /Filtre: metin, =tam/.test(k))) assert.match(s, /\(bos\)/);
  const [, head] = all.find(([k]) => k.startsWith('up_id;down_id'));
  const { rows } = parseSelectivityTable(`${head.split(' ')[0]}\nQ1;Q2;5;;Katalog 7;2026-01-02`);
  assert.deepEqual([rows[0].source, rows[0].date], ['Katalog 7', '2026-01-02']);
  assert.match(pl['{cable}: damarlar belirlenemedi — tip ("5G1,5") ya da DAMARLAR girin'], /DAMARLAR/);
  assert.match(pl['DC verisi yalnız BATTERY / RECTIFIER türünde kullanılır (korunur)'], /BATTERY \/ RECTIFIER/);
  assert.deepEqual(having(/"cabinet"/, /szafa/), []);
  assert.deepEqual(having(/PARÇALA( \(X\))?[.)]/, /ROZBIJ/), []);
  assert.deepEqual(having(/-LAYOUT Sil/, /-LAYOUT Usuń/), []);
  assert.deepEqual([pl.KAYDIR, pl.DT, pl['(DT yok)']], ['PAN', 'DT', '(brak DT)']);
  assert.deepEqual(all.filter(([, s]) => /<accept>|No trim|h\/year|→ sema\)|'örnek'|SAMPLE-A|facetu/.test(s)), []);
});

test('tek terim: wyłącznik główny, rozdzielnica podrzędna, zestawienie obwodów, odstęp separacyjny, łańcuch, LUW', () => {
  assert.deepEqual(having(/ana şalter|ANA ŞALTER/i, /rozłącznik główn/i), []);
  assert.deepEqual(having(/./, /podrozdzielnic|oddziałow[aey]\b/), []);
  assert.deepEqual(having(/[Pp]ano cetvel/, /zestawieni\p{L}* rozdzielnic/iu), []);
  assert.deepEqual(having(/cetvel/, /tabel\p{L}* (obwodów )?rozdzielnicy/u), []);
  assert.deepEqual(having(/./, /odstęp\p{L}* (izolacyjn|separując)/iu), []);
  assert.deepEqual(having(/[Ss]tring/, /(?<!\p{L})string(u|ów|i|iem)(?!\p{L})/u), []);
  assert.deepEqual(having(/UCS/, /(bieżącego|Ikona|względem|zmianie|Czy) UCS/), []);
  assert.deepEqual(having(/lisanssız/i, /licencj/), []);
});
