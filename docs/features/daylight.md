# Gün ışığı faktörü: GUNISIGI komutu, panel, yanlış renk, eş-DF, rapor (Dalga 4, dl-ui)

**Ne yapar:** ODA ile tanımlanmış odalarda gün ışığı faktörünü (DF) hesap ızgarasında hesaplar. Sonucu panelde tablo olarak gösterir. Çizime yanlış renk hücreleri ve eş-DF eğrileri çizer. PDF ve CSV raporu üretir. Ayarlar ve sonuçlar `.vcad` dosyasında saklanır. Başka birimlerin (ör. radyoziteli DF, yıllık DC) kendi hesap motorlarını bağlayabileceği bir kayıt noktası sunar.

> Hesap tamamen yereldir, ağ kullanılmaz; çizim verisi makineden çıkmaz. Sonuçlar tasarım aşaması içindir, **sertifikalı değildir**. EN 17037 değerlendirmesi (hedefler, uygunluk) bu birimde yapılmaz, dl-en17037'dedir.

## Komutlar
| Komut | Ne yapar |
|---|---|
| `GUNISIGI` (`GÜNIŞIĞI`, `GUNISIGIFAKTORU`, `DAYLIGHT`, `DAYLIGHTFACTOR`) | Gün ışığı panelini açar: motor, gök, ızgara, pencere katsayıları, iklim (Ev,d,med), gösterim ayarları, oda seçimi; Hesapla / İptal; yanlış renk ve eş-DF çizimi; PDF ve CSV raporu |
| `GUNISIGIRAPOR` (`GÜNIŞIĞIRAPOR`, `DAYLIGHTREPORT`) | Kayıtlı sonuçlardan gün ışığı raporu PDF'i (sonuç yoksa da geçerli PDF) |

Menü: "Gün ışığı faktörü — DF ızgarası, yanlış renk, eş-DF, rapor…".

## Kullanım
1. `ODA` ile oda sınırını, yüksekliği ve yansıtmaları tanımlayın. `ODAACIKLIK` ile pencereleri ekleyin (denizlik, lento, τ).
2. `GUNISIGI` yazın. Odaları seçip **Hesapla**'ya basın. Hesap arka plan işçisinde çalışır, **İptal** ile durdurulur.
3. **Yanlış renk çiz** `E-GUN-RENK` katmanına renkli hücreler ve lejant çizer. **Eş-DF eğrileri çiz** `E-GUN-IZODF` katmanına etiketli eğriler çizer. Bütün odalar ortak renk ölçeği kullanır.
4. **Rapor (PDF)** ya da **CSV** ile sonuçları dışa aktarın. Proje (elektrik) raporuna da bir gün ışığı bölümü eklenir. AYDRAPOR'un kabuller listesine oda başına bir özet satırı girer.

## Hesap
- Yerleşik motor **Hızlı DF** (`df-fast`): gök bileşeni (SC) pencere çokgeni üzerinden tümlenir, iç yansıyan bileşen (IRC) BRE bölünmüş akı ile oda boyunca düzgün alınır. Bağıntılar, varsayılanlar ve sınırlar [daylight-df](daylight-df.md)'dedir.
- Oda geometrisi ODA modelinden gelir (`getRooms`). Yalnız **pencere** türündeki ve τ > 0 olan açıklıklar alınır. Kapı ve açık geçiş alınmaz (komşu hacme açılır).
- Pencere katsayısı k = τ · M · çerçeve. τ açıklık tanımından, M (bakım) ve çerçeve katsayısı panelden gelir. Varsayılanları 1'dir. Projeye göre girilmelidir.
- Genel çokgen oda için BRE değerleri şöyle kurulur: A = 2 · taban alanı + çevre · H. R alan ağırlıklıdır (pencere alanı camın ρ'su ile). R_fw ve R_cw pencere duvarları dışarıda bırakılarak hesaplanır. Pencere orta yüksekliği pencere alanlarıyla ağırlıklıdır. Kutu odada sonuç `roomDF` ile birebir aynıdır (sınanır).
- Pencereler birden çok duvardaysa bütün pencere duvarları dışarıda bırakılır ve uyarı verilir. BRE tanımı tek pencere duvarı varsayar, sonuç yaklaşıktır.
- İçbükey odada oda duvarlarının gölgesi gök bileşenine katılmaz, uyarı verilir. Oda içi engeller (mobilya, kolon) hesaba katılmaz.
- Dış engel açısı α yalnız IRC'deki C katsayısını ve Littlefair ortalamasındaki θ'yı etkiler. Gök bileşenine etkisi için engel geometrisi gerekir. Bu dl-shading ile gelecektir.
- Gök: CIE kapalı gök (varsayılan) ya da düzgün gök. Her ikisi de düşey eksene göre simetriktir, bu yüzden kuzey yönü DF'yi etkilemez.

### Izgara
- Aralık verilmezse p = 0,2 · 5^log10(d) kullanılır, d oda sınır kutusunun uzun kenarıdır. Bağıntı EN 12464-1 ızgara kuralıdır, madde numarası **doğrulanmalı**.
- Noktalar hücre merkezlidir ve oda çokgeninin içindedir. Duvardan **kenar şeridi** (varsayılan 0,5 m) içindeki noktalar alınmaz. Şerit bütün noktaları dışarıda bırakırsa açık hata verilir.
- Çalışma düzlemi ODA tanımındaki `wp`'dir. Panelde 0'dan büyük değer girilirse o kullanılır. En çok 40 000 nokta hesaplanır.

### Sonuç
- Oda başına: nokta sayısı, ortalama, ortanca, en küçük, en büyük, düzgünlük (min/ortalama), Littlefair ortalama DF ve kullanıcı eşiklerinin sağlandığı alan payları.
- Eşikler (varsayılan %1, %2, %3) kullanıcı seçimidir, bir standarttan alınmamıştır.
- Nokta ortalaması ile Littlefair ortalaması farklı yöntemlerdir ve birbirinin yerine kullanılmamalıdır. Rapor ikisini ayrı sütunda verir.

## İklim verisi ve lx gösterimi
- Gösterim birimi **DF [%]** (varsayılan) ya da **lx**'tir. lx gösterimi E = DF · Ev,d,med / 100'dür (EN 17037:2018+A1:2021 Ek A, D = E / Ev,d,med).
- Ev,d,med kaynağı: **iklim verisi** (IKLIMVERISI ile yüklenen EPW / TMY; değer dl-climate'in `medianDiffuseIlluminance` işleviyle "gün ışığı saatlerinin yarısı" tabanında hesaplanır, bu yorum **doğrulanmalı**) ya da **elle girilen değer**. Elle girilen değerin dayanağı kullanıcının sorumluluğundadır.
- İklim verisi yokken lx gösterimi ve iklim isteyen motorlar **açık hata** verir: "İklim verisi yok: IKLIMVERISI ile bir EPW / TMY dosyası yükleyin ya da GUNISIGI panelinde Ev,d,med değerini elle girin". Motor bu durumda hiç çalıştırılmaz. Panelde iklim durumu sürekli gösterilir.

## Gösterim
- Yanlış renk: `src/light/falsecolor.js` (SOLID hücreleri, gerçek renk, lejant). Palet, ölçek üst sınırı (0: otomatik, yuvarlak adım) ve kademe sayısı (0: sürekli) panelden seçilir.
- Eş-DF: `src/photometry.js` `isolines` (marching squares) ve `src/light/isolux.js` `contourEntities` (yumuşatma, eğri üstü etiket). Düzeyler elle girilir (ör. `1; 2; 5`). Boşsa DF'de 0,5 / 1 / 2 / 3 / 5 / 10, lx'te otomatik 1–2–5 düzeyleri kullanılır. Bu düzeyler gösterim seçimidir, standart eşiği değildir.
- Çizime yazılan nesneler DXF'e gider. Yeniden çizimden önce eski nesneleri katmanından silebilirsiniz.

## Kalıcılık
- **Ayarlar** proje eklenti verisinde (`extData('daylight')`) tutulur ve `.vcad` ile saklanır. Yüklemede temizlenir: bilinmeyen alan atılır, aralık dışı değer varsayılana döner, oda kimlikleri prototipsiz nesnede tutulur.
- **Sonuçlar** `.vcad` `docExt.daylight` alanındadır (`registerNativeHook`). Alan Float32 + deflate ile sıkıştırılır (`packField`). Yalnız beyaz listedeki alanlar yazılır: oda, motor, ayar imzası, alan, istatistik için eşikler, IRC / C / G, Littlefair, geometri özeti, uyarılar. **Motorun döndürdüğü başka veriler (ör. DC matrisi, güneş katsayıları) saklanmaz.** Gerekirse yeniden hesaplanır.
- **Bayatlama:** sonuç oda parmak izini (geometri, ρ, açıklıklar, engeller) ve hesap ayarları imzasını taşır. Oda silinmiş ya da değişmişse veya hesap ayarı (motor, gök, ızgara, katsayılar) değişmişse sonuç "bayat" olarak işaretlenir: panelde kırmızı, raporda "(bayat)". Gösterim ayarları (birim, palet, düzeyler) sonucu bayatlatmaz.

## Motor kayıt noktası
Başka birimler kendi motorlarını `src/ext-api.js` üzerinden bağlar. Panelin motor listesi bu kayıttan dolar.

```js
import { registerDaylightEngine } from '../ext-api.js';
const off = registerDaylightEngine({
  id: 'df-radiosity', label: N_('Radyoziteli DF'), order: 10, needsClimate: false,
  async run(job, ctx) {
    // job.points: Float64Array(3k) yerel metre, job.windows, job.irc, job.geometry, job.settings, job.climate
    ctx.onProgress?.(done, total); ctx.onCancel?.(() => iptal());
    return { values /* k adet DF % */, note: 'isteğe bağlı açıklama' };
  },
});
```

- `id` kararlı ve benzersizdir; aynı id ikinci kez kaydedilemez. `label` Türkçe kaynak metindir, arayüz `t(label)` ile çevirir.
- `job` alanları: `room {id, name}`, `points` (yerel çerçeve: oda sınırının sol alt köşesi başlangıç, z döşemeden), `normal` ([0, 0, 1]), `windows` ([{polygon, tau, maintenance, frame}]), `irc` (BRE), `geometry` (alanlar, R, R_fw, R_cw, k, pencere orta yüksekliği), `settings` (temizlenmiş ayarlar), `climate` ({Evdmed, source, name} ya da null), `north` (şimdilik 0).
- Sonuç `values` dizisi tam olarak nokta sayısı kadar olmalıdır; değilse açık hata verilir (`dl/engine-result`).
- `needsClimate: true` olan motor iklim verisi yokken çalıştırılmaz, `dl/no-climate` hatası verilir.
- Kayıt bir çıkış işlevi döndürür. Motorlar `order`'a göre (küçük önce), eşitse kayıt sırasıyla listelenir. Yerleşik `df-fast` 0'dır.

## Hata kodları
| Kod | Durum |
|---|---|
| `dl/no-climate` | İklim verisi yok (lx gösterimi ya da iklim isteyen motor) |
| `dl/manual` | Elle girilen Ev,d,med pozitif sayı değil |
| `dl/climate` | İklim serisinden Ev,d,med hesaplanamadı |
| `dl/room` | Oda sınırı ya da yüksekliği geçersiz |
| `dl/wp` | Çalışma düzlemi oda yüksekliğinde ya da üstünde |
| `dl/grid-empty` | Kenar şeridi dışında hesap noktası kalmadı |
| `dl/engine` | Seçili motor kayıtlı değil |
| `dl/engine-result` | Motor yanlış sayıda değer döndürdü |

## Rapor
- `src/ext/daylightreport.js` DOM'suz ve kayıtsızdır: `buildDaylightModel`, `writeDaylightSection` (PdfDoc), `buildDaylightPdf`, `daylightCsv`.
- PDF: sonuç tablosu, iklim satırı, ayarlar, oda başına yanlış renk görüntüsü ve lejant (ortak ölçek), uyarılar, kabuller, kaynaklar. Rapor dili çıktı dilidir (`tOut`).
- CSV: noktalı virgül ayraçlı, UTF-8 BOM'lu (Excel uyumlu).
- Boş veriyle (hesap yapılmamış) model, PDF ve CSV çökmez. PDF'te bilgi satırı, CSV'de yalnız başlık satırı yer alır. Proje raporuna sonuç yokken bölüm eklenmez.
- **Kaynaklara yalnız atıf yapılır:** EN 17037:2018+A1:2021 (DF tanımı, Ek A), ISO 15469:2004 / CIE S 011/E:2003 (kapalı gök), BRE BR 209 ve BRE Digest 309/310 (formül yapısı, baskı **doğrulanmalı**), Littlefair BRE IP 15/88 (künye **doğrulanmalı**), EN 12464-1:2021 (ızgara bağıntısı, madde **doğrulanmalı**). Standart tabloları ve metinleri kopyalanmaz.

## Dosyalar
| Dosya | İçerik |
|---|---|
| `src/ext/daylight.js` | GUNISIGI / GUNISIGIRAPOR komutları, panel, `sanitizeSettings`, `settingsSig`, `resolveClimate`, `roomDaylightGeometry`, `computeRoom`, `serializeResult` / `restoreResult`, `staleReason`, `displayField`, `scaleFor`, `isoLevels`, `drawingEntities`, `currentReportModel`, yerleşik `df-fast` motoru, `.vcad` kancası, rapor kayıtları |
| `src/ext/daylightreport.js` | Rapor modeli, PDF bölümü, bağımsız PDF, CSV, kaynak ve kabul listeleri |
| `src/ext-api.js` | `registerDaylightEngine`, `daylightEngines` (blok "Dalga 4: dl-ui") |
| `src/locales/en/w4c-dl-ui.json` | İngilizce metinler |
| `tests/daylight-ext.test.js` | Kabul sınamaları (aşağıda) |

## Kabul sınamaları (`tests/daylight-ext.test.js`)
| Ölçüt | Sınama |
|---|---|
| GUNISIGI / DAYLIGHT kayıtlı ve panel oluşur | Komut ve takma adlar, menü, `.vcad` kancası, rapor bölümü, AYDRAPOR katkısı; oda yokken açık ileti; sahte ana makinede panel, motor listesi, iklim durumu ve düğmeler; Hesapla → tablo; yanlış renk ve eş-DF çizimi (katman, kenar şeridi, % etiketi) |
| Motor kayıt noktası çalışır | Sahte motor kaydedilir, panelden seçilir, işi (noktalar, pencere, IRC, geometri) alır, sonucu kullanılır; geçersiz kayıt ve yinelenen id reddedilir; yanlış sayıda değer ve kayıtsız motor açık hata; çıkış işlevi kaydı siler |
| `.vcad` gidiş-dönüşünde ayarlar korunur (DC matrisi saklanmaz) | `toNative` → JSON → `loadNative` ve proje verisi JSON'u: bütün ayarlar, eşikler, iklim kaynağı aynı; sonuç geri yüklenir; motorun `dc` / `sunCoeff` verisi kayıtta yok; ayar değişince bayat |
| İklim verisi yokken açık hata | `resolveClimate` `dl/no-climate`; iklim isteyen motor çalıştırılmadan reddedilir; lx gösterimi ve çizimi hata verir; elle değer geçersizse `dl/manual`; kurgusal EPW ile Ev,d,med dl-climate ile aynı, lx = DF · Ev,d,med / 100 |
| Boş veriyle rapor çökmez | Boş model, PDF (`%PDF-`), yalnız başlıklı CSV, bozuk sonuçlar atlanır, GUNISIGIRAPOR sonuçsuz çalışır, proje raporuna bölüm eklenmez |
| Web yapısında işçi yüklenir | `vite build` (es işçi biçimi) `df.worker-*.js` yığınını ayrı üretir, ana yığın onu gösterir; yığın sahte `self` ile yüklenip ızgara iletisine `done` döner |
| Hesap doğruluğu | Kutu odada `computeRoom` ile `roomDF`: IRC, Littlefair ve bütün nokta değerleri 10⁻⁹ içinde aynı |

## Sınırlar
- Oda duvarı gölgesi (içbükey oda), oda içi engeller ve dış engel geometrisi gök bileşenine katılmaz. Dış engeller ve gölgeleme elemanları dl-shading ile, ayrıntılı iç yansıma dl-skyrad (radyozite) motoruyla gelir.
- Yalnız yatay çalışma düzlemi hesaplanır. Düşey yüzey (cephe) DF'si ve 3B görünüm yoktur.
- Çizime yazılan yanlış renk ve eğriler sonuçla bağlı değildir; yeniden hesaptan sonra yeniden çizilmelidir.
- Kalıcı sonuç tek ızgaradır (oda başına). Motorun ek verileri saklanmadığından yıllık metrikler yüklemeden sonra yeniden hesaplanmalıdır.
