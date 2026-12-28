# Formül motoru (ızgara katmanı) — Dalga 3

VERITABLO ızgarasına (<!-- geliştirici -->Dalga 2e-12, <!-- /geliştirici -->`docs/features/datagrid.md`) Excel benzeri formül katmanı ekler: hücreye `=` ile
başlayan formül yazılır, sonuç sütun türüne göre doğrulanıp **bekleyen düzenleme** olarak tutulur ve "Uygula" ile tek
geri alma adımında belgeye / projeye yazılır. Formüller Türkçe Excel yazımıyla girilir (ondalık virgül, `;` ayırıcı,
Türkçe işlev adları) ama İngilizce adlar da tanınır; XLSX'e Excel / LibreOffice'in yeniden hesaplayabileceği formül
olarak yazılır. `eval` / `Function` kullanılmaz: metin önce belirteçlere, sonra Pratt ayrıştırıcıyla sözdizim ağacına
çevrilir ve yalnız ağaç üzerinde yürünür.

<!-- geliştirici -->Kaynak: `docs/arastirma/2026-12-02-dalga-3-plani.md` §2.3 "formula — Formül motoru (ızgara katmanı)";
`docs/arastirma/2026-12-01-diger-araclar-entegrasyonu.md` §8.2 "Formül motoru (ızgara katmanı)" ve §6.1. HyperFormula
(GPL-3.0) değerlendirildi; paket boyutu ve Türkçe işlev adları nedeniyle kendi motorumuz yazıldı.<!-- /geliştirici --> Excel / LibreOffice
kodu ya da belgesi kopyalanmadı: işlev anlamları kamuya açık davranıştan yeniden türetildi ve 330 test vektörüyle
Excel çıktısına karşı denetlendi (bkz. "Doğrulama").

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/formula/lexer.js` | Sözcük çözümleyici: sayı (ondalık virgül / nokta, üstel), metin, mantıksal, hata değişmezi (İngilizce + Türkçe), A1 / `$A$1` / `A:A` / `Sayfa!A1` / `'Sayfa adı'!A1`, `[özellik]`, işleçler; Türkçe karakter katlama (`EĞER` = `EGER`) |
| `src/formula/parser.js` | Pratt ayrıştırıcı (`parse`), ağaç → metin (`toText`: Türkçe / İngilizce / XLSX dosya dili), göreli başvuru kaydırma (`shiftAst`), `walk` |
| `src/formula/eval.js` | Değerlendirici: örtük kesişim, dizi bağlamı (TOPLA.ÇARPIM), işleç anlamları |
| `src/formula/values.js` | Değer türleri (`FErr`, `Arr`), dönüşümler, 15 basamak kayan nokta kuralları, Türkçe metin karşılaştırma |
| `src/formula/functions.js` | 127 yerleşik işlev (Türkçe + İngilizce ad), `registerFunction`, ölçüt derleyici, METNEÇEVİR biçimleri |
| `src/formula/deps.js` | `FormulaEngine`: bağımlılık grafiği, aralık dizini, kirli küme + Tarjan ile topolojik yeniden hesap, döngü tespiti; `evaluateFormula` |
| `src/formula/gridlayer.js` | `FormulaLayer`: `GridModel` üzerine formül hücreleri, hesap sütunları, özellik başvuruları, geri al / yinele, aşağı doldur, kalıcılık, XLSX formülü |
| `src/ext/formula.js` | `FORMUL` komutu (hesaplayıcı + işlev kataloğu), VoltCAD işlevleri (`VC.PARAM`, `VC.ADET`), eklenti işlevleri |
| `src/ext/datagrid.js` | Katmanın VERITABLO penceresine bağlanması, hesap sütunu düzenleyicisi, proje kalıcılığı, dışa aktarma |
| `src/ui/grid.js` | Küçük kancalar: `onChange(what, info)` ayrıntısı, geri al adımında `undo` / `redo` kancası, `colLabel` / `rowLabel` / `cellInfo` / `editText` / `statusExtra` görünüm seçenekleri, formül hücresi biçemi |
| `src/xlsx.js` | `writeXlsx`: formül hücresi `{f, v}` (önbellek değeriyle), `calcPr fullCalcOnLoad` |
| `src/xlsprofile.js` | `exportSheet` `formula` seçeneği; TXT / CSV'ye formülün değeri yazılır |
| `src/ext-api.js` | `// ---- d3a/formula ----` bloğu: `registerFormulaFunction`, `formulaFunctionDefs` |
| `tests/formula.test.js`, `tests/formula-grid.test.js`, `tests/formula-vectors.js`, `tests/formula-fixture.js` | Testler ve Excel vektörleri |
| `tools/formula-vectors.mjs`, `tools/formula-excel-check.ps1` | Vektörlerin Excel'de yeniden doğrulanması |

## Komutlar

| Komut | Diğer adlar | İşlev |
|---|---|---|
| `FORMULA` | `FORMUL`, `FORMÜL`, `FORMULHESAP` | Formül hesaplayıcı: tek formülü hesaplar, işlev kataloğunda (Türkçe ↔ İngilizce, VoltCAD ve eklenti işlevleri) arar, tıklanan işlevi formüle ekler |
| `DATAGRID` | `VERITABLO`, `VTABLO` | Veri tablosu: hücre formülleri ve "ƒx Hesap sütunu" satırı (bu birimle eklendi) |

## Sözdizimi

- Formül `=` ile başlar. `'=` ile başlayan girdi düz metindir (Excel kuralı).
- **Türkçe yazım (varsayılan):** ondalık ayırıcı `,` (nokta da kabul edilir: `2.5`), bağımsız değişken ayırıcı `;`
  (`=EĞER(A2>3;"T";"M")`). İngilizce yerel ayar (`locale: 'en'`) `,` ayırıcı ve `.` ondalık kullanır.
- **Arayüz dili:** ondalığı nokta olan dillerde (İngilizce, Çince, Japonca, Korece, Arapça) formül VERITABLO ve FORMUL
  pencerelerinde İngilizce yazımla girilir ve gösterilir (`=ROUND([P],1)`). Projede her zaman Türkçe yazım saklanır ve
  VERITABLO motoru onunla çalışır (`src/formula/notation.js`); `METNEÇEVİR` / `TEXT` sabit biçim metni de çevrilir. Formülün
  ürettiği metindeki sayı (`[P]&""`) arayüz dilinden bağımsız olarak ondalık virgüllüdür: aynı proje her dilde aynı sonucu verir.
- **İşlev adları:** Türkçe Excel adları (`TOPLA`, `EĞER`, `DÜŞEYARA`, `YUVARLA` …), ASCII yazımları (`EGER`, `DUSEYARA`)
  ve İngilizce adlar (`SUM`, `IF`, `VLOOKUP`, `ROUND`); büyük / küçük harf duyarsız (Türkçe kurallı: `i` → `İ`).
- **İşleçler ve öncelik** (yüksekten düşüğe): `:` aralık; tekli `-` `+`; `%` (yüzde); `^`; `*` `/`; `+` `-`; `&`
  metin birleştirme; `=` `<>` `<` `>` `<=` `>=`. Excel ile aynı iki özel durum: tekli eksi üsten önce bağlanır
  (`=-2^2` → 4) ve `^` soldan birleşimlidir (`=2^3^2` → 64).
- **Değişmezler:** `12`, `3,5`, `1E-3`, `"metin"` (`""` → `"`), `DOĞRU` / `YANLIŞ` (`TRUE` / `FALSE`), hata değerleri
  (`#YOK`, `#SAYI/0!`, `#DEĞER!`, `#BAŞV!`, `#AD?`, `#SAYI!`, `#BOŞ!` ya da İngilizce karşılıkları).
- **Hücre başvurusu:** `A2`, `$B$3`, `A2:C20`, `B:B` (tüm sütun). Koordinatlar XLSX dışa aktarmasıyla aynıdır: 1. satır
  sütun başlıklarıdır, **kaynak sırasındaki** i. veri satırı i+1. satırdır (sıralama / süzgeç başvuruları değiştirmez);
  sütun harfi ızgaradaki sütun sırasıdır (hesap sütunları sonda). Izgara başlığında sütun harfi, satır numarası
  sütununda A1 satır numarası gösterilir.
- **Özellik başvurusu** (VoltCAD'e özgü; köşeli parantez):
  - `[alan]` ya da `[Devre.alan]`, `[Satır.alan]`, `[Blok.alan]`, `[Nesne.alan]`, `[Kayıt.alan]` — aynı satırın alanı.
    Alan adı sütun anahtarı, etiketi ya da "etiket [birim]" olabilir (`[Ib]`, `[calc:I]`, `[P]`, `[L [m]]`). Başvuru
    içindeki köşeli parantezler dengeli olmalıdır (`[L [m]]` geçerli, `[L [m]` kapanmamış başvuru hatası).
  - `[ad.alan]` — adı verilen satırın alanı. Satır adları kaynağa göre: devrelerde `TP-1/3` (pano/devre no) ve devre no;
    nesne / öznitelik satırlarında UID ve DXF tanıtıcısı; katalogda kayıt kimliği. `[#5.alan]`: A1'de 5. satır.
  - Örnek: `=[Devre.Ib]*1,25`, `=YUVARLA([TP-1/3.Ib];1)`, `=EĞER([P]>3;"3F";"1F")`.

## Model

- **Değer türleri:** sayı (IEEE 754 çift duyarlık), metin, mantıksal, boş, hata, dizi / başvuru (`Arr`). Boş hücre
  bağlamın türünde boş değerdir (sayıda 0, metinde `""`); `=A1` boş hücreyi 0 verir.
- **Örtük kesişim:** işleç işlenenindeki çok hücreli aralık, formül satırı / sütunuyla kesişen hücreye iner (Excel 2019
  öncesi ve LibreOffice ile aynı); kesişim yoksa `#DEĞER!`. Dinamik dizi taşması yoktur. `TOPLA.ÇARPIM` bağımsız
  değişkenleri dizi bağlamında değerlendirilir (`=TOPLA.ÇARPIM((A2:A9>20)*C2:C9)`).
- **Kayan nokta:** karşılaştırma ve gösterim 15 anlamlı basamakladır; toplama / çıkarmada işlenenlere göre 1e-15'ten
  küçük artık 0'a çekilir (`=0,1+0,2-0,3` → 0, Excel ile aynı); `YUVARLA` ailesi önce 15 basamağa yuvarlar
  (`=YUVARLA(2,675;2)` → 2,68), sonra yarımı sıfırdan uzağa yuvarlar.
- **Metin dönüşümü:** sayı → metin Türkçe yazımla (`=1,5&""` → `"1,5"`); metin → sayı örtük dönüşümü `12,5`, `12.5`,
  `1.234,5`, `1,234.5`, `50%`, `1e3` biçimlerini tanır. Metin karşılaştırması büyük / küçük harf duyarsızdır (Türkçe:
  `ı`↔`I`, `i`↔`İ`).
- **Hata yayılımı:** hata işlenene / bağımsız değişkene yayılır; `EĞERHATA`, `EĞERYOKSA`, `E…SA` bilgi işlevleri yakalar.

## Bağımlılık grafiği ve yeniden hesap (src/formula/deps.js)

1. Formül kurulunca ağaçtaki tek hücre başvuruları öncül → bağımlı kümesine, aralıklar sayfa + sütun kovalarına yazılır;
   özellik başvuruları kurulurken hücreye çözülüp aynı biçimde bağlanır.
2. Bir girdi değişince **kirli küme** = değişen hücrelerin geçişli bağımlıları (genişlik öncelikli arama).
3. Kirli alt grafikte Tarjan güçlü bağlı bileşenleri (yinelemeli, yığın taşmasız) öncüller önce gelecek sırayla
   çıkar. Tek düğümlü ve kendine başvurmayan bileşen değerlendirilir; döngü bileşenindeki her hücre `#DÖNGÜ!` olur ve
   hata döngüye bağlı hücrelere yayılır. Döngü yapısaldır (Excel gibi: `EĞER` dalı seçilmese de başvuru döngü sayılır).
   Döngü kırılınca (formül değişince / silinince) hücreler normal hesaplanır.
4. Yalnız değeri **değişen** formüller güncellenir (`onValue`); ızgara katmanı sonucu bekleyen düzenleme olarak yazar.
5. `batch()` içindeki kurma / silmeler tek yeniden hesapla sonuçlanır (yükleme, yapıştırma, aşağı doldurma).
6. **Büyüyen aralıklar** (aşağı doldurulmuş birikimli toplam `=TOPLA($B$2:B2)`, `…B3`, …): aralık öncülleri kirli
   hücrelerin (sayfa, sütun) kovalarındaki sıralı satır listesinden ikili aramayla bulunur (maliyet aralık alanıyla
   değil, içindeki kirli formül sayısıyla orantılı). Değerlendirmede 16 satırdan uzun tek sütun aralıkları hesap içi
   **sütun önbelleğinden** kopyasız okunur; önbellek her yeniden hesapta sıfırdan kurulur ve hesaplanan formül
   değeri değiştikçe güncellenir. Tek aralıklı `TOPLA` aynı başlangıçlı bir önceki toplamı kaldığı yerden sürdürür
   (soldan katlama aynı sırayla yapıldığından sonuç birebir aynıdır; değeri değişen satırı kapsayan kayıt silinir).

<!-- geliştirici -->Başarım (Node 24, geliştirme makinesi): 10 000 hücrelik zincirde (`A2=A1+1` …) tek girdi değişikliği ≈ 4–13 ms
(test sınırı < 50 ms); zincirin toplu kurulması ≈ 20–40 ms; 10 000 hücrenin tek aralığa bağlı olduğu yelpaze < 200 ms.<!-- /geliştirici -->
10 000 satırlık birikimli toplamda (`=TOPLA($B$2:Bn)`, ızgara üzerinden) doldurma ≈ 0,4–0,6 s (önce ≈ 12 s), tek
girdi değişikliği (10 000 formülün tümü değişir) ≈ 0,1–0,2 s (önce ≈ 8–26 s)<!-- geliştirici --> — `tests/formula-fix.test.js`<!-- /geliştirici -->.

## Izgara katmanı (src/formula/gridlayer.js)

- **Hücre formülü:** düzenlenebilir hücreye `=` ile başlayan girdi. Sonuç sütun türüne göre ayrıştırılır
  (`parseCell`: sayı sütununda metin → hata, mantıksal → 1/0; metin sütununda sayı Türkçe yazılır; enum'da seçenek
  denetimi). Geçerli sonuç bekleyen düzenlemedir; geçersizse özgün değer kalır ve hücre kırmızı işaretlenir
  (ipucu: formül → hata). Formül hücresinin solunda mavi şerit, ipucunda formül metni vardır.
- **Düzenleyici:** formül hücresinde Enter / F2 formül metnini açar; enum / mantıksal sütunda `=` yazılınca metin
  düzenleyici açılır. Durum çubuğu: etkin hücrenin A1 adı ve formülü, formül sayısı, son yeniden hesap süresi.
- **Salt okunur hücreler** formül almaz; sözdizimi hatası uygulanmaz ve `Formül: …` hatası olarak bildirilir.
- **Geri al / yinele:** formül metni değişikliği ızgara adımına bağlanır (değerlerle aynı adım).
- **Yapıştırma:** Excel'den gelen `=…` hücreleri formül olarak kurulur. **Aşağı doldur (Ctrl+D):** formüllü kaynak
  hücre göreli başvurular kaydırılarak kopyalanır (`=B2*$B$2` → `=B3*$B$2`); özellik başvuruları satıra göre
  olduğundan değişmez.
- **Hesap sütunu ("ƒx Hesap sütunu" satırı):** ad, formül, birim. Salt okunur sütun; formül her satıra göreli
  kaydırılarak kurulur (`=[Ib]*1,25`, `=B2/TOPLA($B$2:$B$50)`). Sözdizimi hatalı tanım `#AD?` gösterir. Hücre
  formülleri hesap sütunlarına başvurabilir.
- **Kalıcılık (.vcad):** proje eklenti verisi `extData('datagrid')`: `formulas[kaynak anahtarı][satır anahtarı][sütun
  anahtarı] = "=…"` ve `calc[kaynak anahtarı] = [{key, label, formula, unit}]`. Formüller "Uygula" ile kaydedilir
  (yalnız formül değiştiyse düğme "Uygula (formüller)" olur); "Değişiklikleri at" kaydedilmemiş formülleri de atar.
  Pencere açılınca kayıtlı formüller belgenin güncel değerleriyle yeniden hesaplanır; sonuç belgeden farklıysa
  bekleyen değişiklik olarak görünür. Satırı artık olmayan formüller sessizce düşer; okunamayanlar bilgi satırında sayılır.
- DXF'e formül yazılmaz (formül ızgara katmanına aittir; belgeye yalnız sonuç değerleri uygulanır).

## XLSX'e formül yazma

- `writeXlsx` hücresi `{f: 'A2*2', v: 4}`: ECMA-376 Bölüm 1 §18.3.1.40 `<f>` (formül) öğesi ve önbellek değeri `<v>`;
  metin sonucu `t="str"`, mantıksal `t="b"`, hata `t="e"`. Formül içeren kitapta `workbook.xml` §18.2.2 `<calcPr
  fullCalcOnLoad="1"/>` yazılır (açılışta tam yeniden hesap). Formülsüz kitaplar önceki çıktıyla aynıdır.
- Dosya formül dili (§18.17): İngilizce işlev adları, `,` ayırıcı, `.` ondalık, `TRUE` / `FALSE`; Excel 2010 sonrası
  işlevler `_xlfn.` önekiyle (`_xlfn.XLOOKUP`, `_xlfn.IFNA`, `_xlfn.IFS`, `_xlfn.TEXTJOIN` …).
- VERITABLO dışa aktarmasında başvurular dışa aktarılan sütun sırasına yeniden eşlenir; özellik başvuruları A1'e
  çevrilir (`[TP-1/3.Ib]` → `T4`). Formül **yalnız değer** olarak yazılır (formülsüz) eğer: başvurduğu sütun profilde
  yoksa, tüm sütun başvurusu içeriyorsa (başlık satırını da kapsayacağından), VoltCAD / eklenti işlevi ya da bilinmeyen
  ad içeriyorsa. TXT ve CSV'ye her zaman değer yazılır. Döngü hatası dosyaya `#REF!` önbelleğiyle yazılır.
- İçe aktarma (ATTIN / VERITABLO "İçe aktar") formül hücrelerinin önbellek değerini okur.

## İşlevler (127 yerleşik)

`*`: XLSX'te `_xlfn.` önekiyle yazılır.

| Grup | Türkçe / İngilizce |
|---|---|
| Matematik | TOPLA/SUM, ÇARPIM/PRODUCT, TOPKARE/SUMSQ, YUVARLA/ROUND, YUKARIYUVARLA/ROUNDUP, AŞAĞIYUVARLA/ROUNDDOWN, NSAT/TRUNC, TAMSAYI/INT, MUTLAK/ABS, KAREKÖK/SQRT, ÜS/EXP, LN, LOG10, LOG, Pİ/PI, KUVVET/POWER, MOD, BÖLÜM/QUOTIENT, İŞARET/SIGN, ÇİFT/EVEN, TEK/ODD, ÇARPINIM/FACT, TAVANAYUVARLA/CEILING, TABANAYUVARLA/FLOOR, TAVANAYUVARLA.MATEMATİK/CEILING.MATH*, TABANAYUVARLA.MATEMATİK/FLOOR.MATH*, KYUVARLA/MROUND, TOPLA.ÇARPIM/SUMPRODUCT |
| Trigonometri | SİN, COS, TAN, ASİN, ACOS, ATAN, ATAN2, SİNH, COSH, TANH, DERECE/DEGREES, RADYAN/RADIANS |
| İstatistik | ORTALAMA/AVERAGE, MİN, MAK/MAX, BAĞ_DEĞ_SAY/COUNT, BAĞ_DEĞ_DOLU_SAY/COUNTA, BOŞLUKSAY/COUNTBLANK, ORTANCA/MEDIAN, STDSAPMA/STDEV, STDSAPMA.S*, STDSAPMAS/STDEVP, STDSAPMA.P*, VAR, VAR.S*, VARS/VARP, VAR.P*, BÜYÜK/LARGE, KÜÇÜK/SMALL, RANK, RANK.EŞİT/RANK.EQ* |
| Koşullu | EĞERSAY/COUNTIF, ETOPLA/SUMIF, EĞERORTALAMA/AVERAGEIF, ÇOKETOPLA/SUMIFS, ÇOKEĞERORTALAMA/AVERAGEIFS, ÇOKEĞERSAY/COUNTIFS, ÇOKEĞERMAK/MAXIFS*, ÇOKEĞERMİN/MINIFS* (ölçüt: `">=5"`, `"<>a"`, joker `*` `?` `~`, `""` boş) |
| Mantıksal | EĞER/IF, ÇOKEĞER/IFS*, EĞERHATA/IFERROR, EĞERYOKSA/IFNA*, VE/AND, YADA/OR, ÖZELVEYA/XOR*, DEĞİL/NOT, DOĞRU/TRUE, YANLIŞ/FALSE, ELEMAN/CHOOSE, İLKEŞLEŞEN/SWITCH* |
| Arama | DÜŞEYARA/VLOOKUP, YATAYARA/HLOOKUP, KAÇINCI/MATCH, İNDİS/INDEX, ÇAPRAZARA/XLOOKUP*, SATIRSAY/ROWS, SÜTUNSAY/COLUMNS, SATIR/ROW, SÜTUN/COLUMN |
| Metin | BİRLEŞTİR/CONCATENATE, ARALIKBİRLEŞTİR/CONCAT*, METİNBİRLEŞTİR/TEXTJOIN*, SOLDAN/LEFT, SAĞDAN/RIGHT, PARÇAAL/MID, UZUNLUK/LEN, BÜYÜKHARF/UPPER, KÜÇÜKHARF/LOWER, YAZIM.DÜZENİ/PROPER, KIRP/TRIM, YERİNEKOY/SUBSTITUTE, DEĞİŞTİR/REPLACE, BUL/FIND, MBUL/SEARCH, YİNELE/REPT, ÖZDEŞ/EXACT, SAYIYAÇEVİR/VALUE, METNEÇEVİR/TEXT, SAYIDÜZENLE/FIXED, DAMGA/CHAR, KOD/CODE, UNİKARAKTER/UNICHAR*, UNİKOD/UNICODE*, M/T, S/N |
| Bilgi | EBOŞSA/ISBLANK, ESAYIYSA/ISNUMBER, EMETİNSE/ISTEXT, EMETİNDEĞİLSE/ISNONTEXT, EMANTIKSALSA/ISLOGICAL, EHATALIYSA/ISERROR, EHATA/ISERR, EYOKSA/ISNA, EREFSE/ISREF, ÇİFTMİ/ISEVEN, TEKMİ/ISODD, YOKSAY/NA, HATA.TİPİ/ERROR.TYPE |
| VoltCAD | `VC.PARAM(ad)` / `VC.PARAMETRE` — belge parametresi ya da boyutsal kısıt değeri (PARAMETRELER); `VC.QTY(blok; [katman])` / `VC.ADET` — blok yerleşimi sayısı (joker). Yalnız VoltCAD içinde; XLSX'e değer yazılır |

`METNEÇEVİR` biçim alt kümesi: `0`, `0,00`, `#.##0,00`, `0%`, `0,00E+00`, `"metin"`, `Genel` (Türkçe yerel ayarda `,`
ondalık, `.` binlik; İngilizcede tersi). Tarih / saat biçimleri desteklenmez.

<!-- geliştirici -->

## Eklenti işlevleri (ext-api)

```js
import { registerFormulaFunction } from '../ext-api.js';
const kaldir = registerFormulaFunction({
  en: 'VC.KESIT', tr: 'VC.KESİT', min: 2, max: 2, help: 'Akım ve boydan kesit önerisi',
  fn: ([I, L], ctx) => { const i = ctx.scalar(I); /* … */ return 2.5; }, // hata: src/formula/values.js ERR.*
});
```

İşlev ızgara formüllerinde ve FORMUL'de kullanılır, katalogda "VoltCAD" olarak görünür, XLSX'e değer olarak yazılır.
Yerleşik Excel adlarını gölgelememek için `VC.` ya da eklenti önekiyle adlandırın. `formulaFunctionDefs()` kayıtlı
tanımları verir.

<!-- /geliştirici -->

## Doğrulama

- `tests/formula-vectors.js`: 330 formül (127 yerleşik işlevin tümü, işleçler, tür dönüşümleri, sınır durumları, hata
  yayılımı), `tests/formula-fixture.js` sayfasında (A1:E8) hesaplanır. Beklenen değerler **Microsoft Excel 16.0
  (Microsoft 365, tr-TR)** çıktısıdır: `tools/formula-vectors.mjs yaz` vektörleri `writeXlsx` ile **önbelleksiz** formül
  olarak yazar (Excel hesaplamak zorundadır; aynı zamanda XLSX formül dilini sınar), `tools/formula-excel-check.ps1`
  Excel'i COM ile açıp `CalculateFull` sonrası değerleri okur ve motorla karşılaştırır. Son çalıştırma (2026-12-05):
  330 vektör, 0 uyuşmazlık (yaklaşık sayılarda göreli 1e-12).
- <!-- geliştirici -->LibreOffice: `tests/formula-grid.test.js` son testi `soffice` bulunursa (`SOFFICE` ortam değişkeni ya da varsayılan
  kurulum yolları) aynı vektörleri önbelleksiz XLSX'e yazıp CSV'ye dönüştürür ve sonuçları karşılaştırır (yerel ayara
  bağlı metin biçimleri ve hata kodları hariç); kurulu değilse atlanır. Son çalıştırma:
  2026-12-28, Linux, LibreOffice 26.2.6; Excel'den bilinen 9 ayrılık testte tek tek yazılıdır (`LO_FARKI`).<!-- /geliştirici -->
  LibreOffice hücredeki DOĞRU / YANLIŞ değerini 1 / 0 sayar: `=TOPLA(A1:A8)` orada Excel'dekinden büyük çıkabilir.
- <!-- geliştirici -->`npm test`: ayrıştırıcı / yazıcı gidiş-dönüşü, döngü, 10⁴ zincir başarımı, ızgara katmanı (geri al, yapıştır,
  aşağı doldur, sıralama, hesap sütunu, kalıcılık), XLSX çıktısı, VERITABLO devre kaynağı, FORMUL ve eklenti işlevleri.<!-- /geliştirici -->

## Varsayımlar ve sınırlar

- Izgarada tek sayfa vardır; `Sayfa!A1` sözdizimi ayrıştırılır ama ızgarada yalnız adsız sayfa çözülür (diğerleri
  `#BAŞV!`).
- Yok: dizi sabitleri `{1;2}`, dinamik dizi taşması, tanımlı adlar, `DOLAYLI` / `KAYDIR` (geçici işlevler), tarih / saat
  işlevleri ve seri tarihleri, yinelemeli hesap (döngü her zaman `#DÖNGÜ!`; Excel uyarı verip 0 gösterir), `@`
  kesişim işleci, R1C1 yazımı.
- Satır ekleme / silme formül başvurularını kaydırmaz (satırlar belgeden gelir); satırı kalkan formül düşer.
- Özellik başvurusunun bağımlılığı formül kurulurken çözülür; satır adları değişirse pencere yeniden açılınca güncellenir.
- Excel'in 15 basamak "son işlem" yuvarlaması yalnız toplama / çıkarma ve karşılaştırmada uygulanır; zincirleme çok
  adımlı işlemlerde son basamakta küçük farklar olabilir (vektörlerde görülmedi).
- Formül sonuçları **bekleyen düzenlemedir**; belgeye ancak "Uygula" ile (tek geri alma adımı) yazılır. Hesap sütunları
  belgeye yazılmaz.
