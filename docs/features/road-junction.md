# Yol aydınlatması: kavşak, meydan ve viraj (`KAVSAKHESAP`)

Dalga 4 / 4C birimi **road-junction**. Kavşak, meydan (dönel kavşak) ve viraj gibi çatışma alanlarını çizimdeki
direklerle değerlendirir. Ölçüt EN 13201-2'nin C (çatışma alanı) ve P (yaya / düşük hız) aydınlık düzeyi
sınıflarıdır. Parıltı hesaplanmaz.

- Saf mantık: `src/road/junction.js` (DOM yok, `node --test tests/road-junction.test.js`).
- Arayüz: `src/ext/road-junction.js`.
- Hesap motoru: road-illum birimi (`src/road/en13201-3-illum.js` `evaluateIllum`, düzensiz alan ızgarası).
- Sınıf kuralı: road-rules birimi (`src/road/classes.js` `junctionClass`).

## Kullanım

1. Alanın sınırını kapalı polyline olarak çizin. Yay parçaları (bulge) desteklenir. Birden çok polyline seçerseniz her
   biri ayrı alan olarak hesaplanır.
2. Direkler çizimde YUZEYHESAP ile aynı kuralla bulunur: VoltCAD aydınlatma sembolleri, FOTOMETRİ blok eşlemesindeki
   bloklar ve ARMATURTIPI / tip özniteliği taşıyan eklemeler. Fotometri FOTOMETRİ komutundan gelir.
3. Polyline'ı seçip `KAVSAKHESAP` yazın. Takma adlar: `KAVŞAKHESAP`, `KAVSAK`, `KAVŞAK`, `MEYDANHESAP`, `VIRAJHESAP`,
   `VİRAJHESAP`, `ROADJUNCTION`, `JUNCTIONLIGHT`.
4. Diyalogda alan türünü (kavşak / meydan / viraj) ve sınıf seçimini yapın:
   - **Gelen yollardan kavşak kuralı:** gelen yolların sınıflarını yazın (ör. `M2, M3`).
   - **Elle:** C0…C5 ya da P1…P7 sınıfını seçin.
5. "Hesapla" sonucu gösterir. "Çizime yaz ve rapora kaydet" etiketleri `E-AYD-KAVSAK` katmanına yazar. Bu işlem tek
   geri alma adımıdır. Sonuç proje verisine kaydedilir.

## Yöntem

| Adım | Ayrıntı | Kaynak |
|---|---|---|
| Alan | Kapalı polyline; çift-tek kuralıyla delikler; yaylar ≤ 10° parçalara bölünür | — |
| Izgara | Sınır kutusunda aralığı en çok `spacing` (varsayılan 1,5 m) olan hücre merkezleri; eksen başına en az 3 hücre; alan dışındaki noktalar atılır | prEN 13201-3:2026 §7.2.9 (düzensiz alan; aralık değeri **doğrulanmalı**) |
| Katkı | Çizimdeki bütün direkler her noktaya katkı verir, alan dışındakiler de | — |
| Ölçü | C: Eh → Ē, Emin, Uo = Emin/Ē. P: Eh → Ē, Emin; yüz tanıma açıksa Ev ve Esc (1,5 m) | road-illum |
| Denetim | `checkClass` ile EN 13201-2 sınırları; aşırı aydınlatma bayrağı (Ē > 1,5 × sınıf değeri) | EN 13201-2:2015; road-illum |
| Kavşak sınıfı | Gelen yollardan en yüksek (numarası en küçük) M sınıfının eşdeğer C sınıfı; C girişleri doğrudan | TEDAŞ Yol Aydınlatması Usul ve Esaslar 2022 md. 7(3) / Çizelge 2 (**doğrulanmalı**) |

Örnek: gelen yollar M2 ve M3 ise kavşak sınıfı C1 olur (şablondaki eşdeğerlik M2 → C1).

Elle seçilen sınıf kavşak kuralının verdiği sınıftan farklıysa uyarı çıkar. M, HS, SC ve EV sınıfları bu komutta
kabul edilmez.

### Parıltı hesaplanmaz

EN 13201-3 düzensiz geometride (kavşak, meydan, viraj) parıltı yöntemi tanımlamaz. Bu yüzden L̄, Uo ve Ul
hesaplanmaz. Not diyalogda, çizime yazılan etikette ve raporda görünür. Eşik artışı fTI (prEN 13201-3:2026 §8.5.3) de
bu komutta hesaplanmaz. fTI road-ti-rei birimindedir.

## Veriler ve kalıcılık

- **Sınıf sınırları:** road-ext biriminin proje verisindeki `extData('road').rules` geçerliyse o kullanılır. Yoksa
  programla gelen şablon `src/rules/en13201-2.json` kullanılır. Şablonda bütün sınırlar boştur ve denetim "–" gösterir.
  Telifli standart tabloları dağıtılmaz.
- **TEDAŞ profili:** `extData('road').tedas` geçerliyse o, yoksa `src/rules/tedas-yol-2022.json` şablonu. Şablonda
  kavşak kuralı `dogrulandi: false` gelir ve sonuca uyarı ekler.
- **Sonuçlar:** `extData('roadjunction')` içinde `params` ve `runs`. Kayıtlar `.vcad` ile gidip gelir. Yüklenen kayıtlar
  `sanitizeRecord` ile doğrulanır.
- **Rapor:** elektrik hesap raporunda "Ek hesaplar" bölümü ve AYDRAPOR'da ayrı sayfa (`roadjunction` katkısı).

Hiçbir veri makineden çıkmaz. Birimin ağ erişimi yoktur.

## Sınırlar

- Yalnız doğrudan bileşen hesaplanır. Yansıma, engel ve gölge yoktur.
- Yol yüzeyi düz kabul edilir (z = 0).
- Bakım faktörü FOTOMETRİ'den alınır. Kapatılırsa MF = 1 ile yeni tesis değeri hesaplanır.
- Bir alanda en fazla 64 halka ve 20 000 köşe; nokta sayısı road-illum sınırına (200 000) tabidir.

## Test

`tests/road-junction.test.js`:

- Kare alan ortasındaki tek izotrop armatürde Ē ve Emin, `illum.js evalGrid` ile bağımsız hesapla eşleşir.
- Gelen yollar M2 + M3 ise kavşak sınıfı C1 olur.
- Alan dışı armatürlerin katkısı hesaba girer, alan dışı noktalar girmez (L biçimli alan).
- Arayüzde "parıltı hesaplanmaz" notu görünür.
- Çizime yazma tek geri alma adımıdır; sonuç proje verisinde saklanır ve JSON gidiş-dönüşünde aynı kalır.
