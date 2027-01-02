# Yol yüzeyi parıltısı, EN 13201-3 (road-luminance) — Dalga 4B

<!-- geliştirici -->

Saf modül `src/road/en13201-3.js`. M sınıfları (motorlu taşıt yolları) için yol yüzeyi parıltısını hesaplar. Hesap alanını, hesap noktalarını ve gözlemci konumlarını kurar. Ortalama parıltı L̄, genel düzgünlük Uo ve boyuna düzgünlük Ul değerlerini verir. DOM kullanmaz, `node --test` ile doğrudan sınanır. Test: `tests/road-luminance.test.js`.

Bu birim komut eklemez. YOLHESAP komutu, arayüz ve rapor road-ext (4D) ve road-report (4E) birimlerinde gelir. Eşik artışı fTI ve kenar oranı REI road-ti-rei (4C) birimindedir.

Girdiler 4A birimlerinden gelir:

- yol modeli ve armatür yerleşimi: `src/road/model.js` (road-model);
- r-tablosu: `src/road/rtable.js` (road-rtable);
- ışık şiddeti ve fotometrik açılar: `src/light/illum.js` (`intensityC`, `localAngles`).

## Kaynaklar

- EN 13201-3:2015 §6–§8 (hesap alanı, noktalar, gözlemci, L̄ / Uo / Ul).
- prEN 13201-3:2026 §7.1.2–7.1.6 ve §8.2–8.4. Plan bu maddeleri gösteriyor. Taslağın son hâli ve madde numaraları **doğrulanmalı**.
- CIE 140:2019 (yol aydınlatması hesap yöntemi).

Standart metinleri ve tabloları teliflidir. Bu modülde metin ya da tablo kopyası yoktur. Bağıntılar ilk ilkelerden kurulmuştur.

## Bağıntı

Bir P noktasında parıltı:

L(P) = Σₖ r(βₖ, tanγₖ) · Iₖ(C, γ) · MF / Hₖ²   [cd/m²]

| Simge | Anlamı |
|---|---|
| Iₖ(C, γ) | k. armatürün P'ye doğru ışık şiddeti. Fotometrik C/γ açıları armatür duruşuyla (eğim, dönüş) hesaplanır. |
| Hₖ | Armatürün fotometrik merkezinin yol yüzeyinden yüksekliği |
| tanγₖ | Yatay uzaklık (P ile armatürün yüzeydeki izdüşümü arası) / Hₖ. Işığın geometrik geliş açısıdır, armatür eğiminden bağımsızdır. |
| βₖ | Gözlemci → P yatay doğrultusu ile P → armatür izdüşümü doğrultusu arasındaki açı, 0…180°. β = 0: armatür, bakış çizgisinde noktanın ötesindedir. |
| MF | Bakım katsayısı (0 < MF ≤ 1). Verilmezse 1 alınır ve uyarı çıkar. |

r-tablosu gözlem açısı α ≈ 1° için tanımlıdır. Gözlemcinin yüksekliği ve uzaklığı yalnız β'yı belirler.

Yüzeyin altındaki ya da yüzeyle aynı yükseklikteki armatür katkı vermez. tanγ tablonun son ekseninden büyükse road-rtable kuralı uygulanır: `zero` (varsayılan), `clamp` ya da `error`.

## Hesap alanı ve noktalar

- **Alan:** Boyuna, aynı sıradaki iki ardışık armatür arasıdır (x0 … x0 + S). Enine, her taşıt yolu ayrı bir alandır. Çift taşıt yolunda refüj hesaba girmez. Alanlar road-model `layout.fields` listesinden gelir.
- **Boyuna noktalar:** D = S / N.
  - S ≤ 30 m ise N = 10.
  - S > 30 m ise N, D ≤ 3 m veren en küçük tam sayıdır.
  - İlk nokta alanın başından D/2 uzaktadır.

  Örnek: S = 25 m → N = 10; S = 36 m → N = 12; S = 40 m → N = 14.
- **Enine noktalar:** Her trafik şeridinde 3 nokta. d = şerit genişliği / 3. Dış noktalar şerit kenarından d/2 uzaktadır. Orta nokta şeridin orta çizgisindedir.

Kurallar `GRID_RULE` sabitindedir (EN 13201-3:2015 §6). prEN 13201-3:2026 karşılığı **doğrulanmalı**.

## Gözlemci

- Göz yüksekliği 1,5 m.
- Alanın başından 60 m önce (`OBSERVER`).
- Her trafik şeridinin ortasında bir gözlemci.
- `direction: -1` verilirse gözlemci alanın sonundan 60 m ötededir ve −x yönüne bakar.
- Çift yönlü taşıt yolunda yön şerit başına verilir. Örnek: `direction: [[1, -1]]`, ilk taşıt yolunun 1. şeridi +x, 2. şeridi −x yönündedir.
- `direction` dizisi taşıt yolu sırasına göredir ve öğe sayısı taşıt yolu sayısına eşit olmalıdır; iç dizinin öğe sayısı da o taşıt yolunun şerit sayısına eşit olmalıdır. Tutmazsa hesap hata iletisiyle durur. Tek taşıt yollu yolda düz dizi (ör. `direction: [1, -1]`) `observerPositions` ile aynı biçimde şerit başına okunur.
- Gözlemci yüksekliği ve uzaklığı sıfırdan büyük olmalıdır (r-tablosunun α ≈ 1° varsayımı alanın başında duran gözlemcide geçersizdir).

Gözlemci uzaklığı ve yüksekliği `observer: {height, distance}` ile değiştirilebilir. prEN 13201-3:2026'daki gözlemci kuralı **doğrulanmalı**.

## Değerlendirme

- Her gözlemci için bütün alan noktalarında L hesaplanır.
  - L̄: aritmetik ortalama.
  - Uo = Lmin / L̄.
- Ul = Lmin / Lmax. Gözlemcinin bulunduğu şeridin orta çizgisi boyunca hesaplanır.
- Taşıt yolu için karşılaştırılan değerler gözlemciler arasındaki en düşük L̄, Uo ve Ul'dir.
- Birden çok taşıt yolu varsa sonucun üst düzeyindeki L̄ / Uo / Ul en elverişsiz taşıt yolundan alınır. Her taşıt yolu `fields[i]` içinde ayrıca durur ve kendi sınıfıyla denetlenebilir.

## Sonuç nesnesi (`vcroad-lum/1`)

| Alan | İçerik |
|---|---|
| `edition` | `'2015'` ya da `'prEN2026'` (§6 K-Y3: ikisi birden, sürüm alanıyla). Yol modelinden ya da `opts.edition` seçeneğinden gelir. |
| `standard` | `EN 13201-3:2015` ya da `prEN 13201-3:2026` |
| `MF`, `outOfRange`, `observer` | Kullanılan hesap seçenekleri |
| `table` | `{ad, dogrulandi, q0}` |
| `fields[]` | Taşıt yolu başına: alan sınırları, `N`, `D`, `xs`, `ys`, şeritler, gözlemciler (her birinin L ızgarası `L[j][i]` ve L̄ / Lmin / Lmax / Uo / Ul değerleri), en kötü L̄ / Uo / Ul |
| `Lavg`, `Uo`, `Ul` | En elverişsiz taşıt yolunun değerleri |
| `warnings[]` | `{msgId, params, message}`. Çeviri çağıran tarafta `t()` / `tOut()` ile yapılır. |

Uyarılar:

- r-tablosu kullanıcı tarafından doğrulanmadıysa uyarı çıkar.
- prEN 2026 baskısı seçildiyse taslak uyarısı çıkar.
- MF verilmediyse uyarı çıkar.
- Her sonuçta şu not bulunur: "Kuru yol, yalnız doğrudan bileşen. Sonuç tasarım yardımıdır; TEDAŞ onayı ya da kabul ölçümü yerine geçmez."

Diğer işlevler:

- `luminanceSummary(res)`: rapor ve arayüz için düz özet.
- `classValues(res, [taşıtYolu])`: road-rules `checkClass` anahtarlarını (`L_ort`, `Uo`, `Ul`) verir. fTI ve REI road-ti-rei birimi gelene kadar denetimde '–' görünür.

## Sınırlar ve doğrulanmalı maddeler

- **Enterpolasyon:** r değeri rtable.js `rAt` ile ikili doğrusal enterpole edilir. CIE tanγ ızgarasında Lambert yüzeyi için düğümler arasındaki sapma en çok ≈ %5'tir (tanγ 2–2,5 aralığında, ızgara adımının 0,5'e çıktığı yerde; 0–2 arasında, adım 0,25, en çok ≈ %2; 2,5–3 arasında ≈ %4, daha ötede azalır). Standardın öngördüğü enterpolasyon biçimi **doğrulanmalı**. Lambert değişmezi bu yüzden ince ızgaralı (adım 0,02) tabloyla sınanır.
- **Hesaba katılan armatürler:** road-model çoğaltmasından gelir: alanın her noktasından 5·H uzaklığa kadar olanlar; gözlemcinin baktığı yönde 12·H'ye kadar (r-tablosunun son satırı tanγ = 12). `replicate.count` verilirse ya da hazır yerleşim geçirilirse verilen sayı kullanılır. Standardın kuralı **doğrulanmalı**.
- **Kapsam:** Islak yol, tünel, viraj ve kavşakta parıltı kapsam dışıdır (§6 K-Y6). Dolaylı (yansıyan) bileşen de hesaba girmez.
- **r-tabloları dağıtılmaz** (§6 K-Y1). Tablo yoksa M sınıfı hesaplanamaz.
- **Kıyas verisi:** Kamuya açık, ücretsiz çözülmüş bir örnek bulunamadı. CIE 140:2019 test verisiyle karşılaştırma road-validation biriminde (4D) yapılacak, veri kullanıcıdan gelir (§6 K-Y4).

## Testler (plan §3.2 kabul ölçütleri)

1. Lambert değişmezi: her noktada L = ρ·Eh/π (%0,5). İki düzende sınanır, biri eğimli ve kaydırılmıştır.
2. I = 1000 cd, H = 10 m, sabit r = 0,1 iken nadirde L = 1,0 cd/m².
3. β'ya bağlı yapay tabloda gözlemci önden, yandan ve arkadan bakınca L beklenen sırayla azalır. Yakın gözlemci yol ortalamasını değiştirir, Lambert tablosunda ortalama değişmez.
4. Izgara: S = 25 / 36 / 40 m → N = 10 / 12 / 14. Şerit başına 3 nokta d/2 konumundadır.
5. Uo ve Ul küçük el ızgarasıyla ve yol hesabındaki gözlemci ızgaralarından yeniden türetilerek sınanır.

Ayrıca sonuç nesnesindeki baskı alanı, uyarılar, tablo dışı kuralı, çift taşıt yolu, şerit başına yön ve hata iletileri sınanır.
