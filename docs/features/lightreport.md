# Aydınlatma tasarım raporu ve uygunluk tabloları (AYDRAPOR)

Dalga 2d, iş birimi L12 (`docs/arastirma/2026-11-30-dialux-relux-entegrasyonu.md` §7.1). Aydınlatma birimlerinin
(FOTOMETRİ, YUZEYHESAP, SAHTERENK, UGRNOKTA, BAKIMFAKTORU, acil aydınlatma) projede sakladığı sonuçları tek bir PDF raporda
toplar ve her mahali gereksinim tablosuyla karşılaştırır (✓ / ✗ / –).

| Dosya | İçerik |
|---|---|
| `src/light/lightreport.js` | Saf mantık: rapor modeli (`assembleModel`), uygunluk (`checkRoom`, `verdict`), LPD, PDF düzeni (`buildLightReport`), polar LVK ve plan çizimi |
| `src/ext/lightreport.js` | AYDRAPOR komutu ve iletişim kutusu, elektrik raporu bölümü, rapor motoru kaynakları |
| `src/pdfdoc.js`, `src/pdf.js` | Raster görüntü gömme (görüntü XObject, Flate / DCT, SMask), vektörel yol / daire, ZapfDingbats ✓ ✗ işaretleri |
| `src/ext-api.js` (`// ---- d2z/lightreport ----`) | `registerLightReportPart`, `registerLightEnergySource`, `lightEnergy` |
| `tests/lightreport.test.js`, `tests/lightreport-ext.test.js` | Testler (PDF sayfa / tablo / görüntü içeriği dahil) |

## Komut

| Komut | Takma adlar | İş |
|---|---|---|
| `AYDRAPOR` | `AYDINLATMARAPORU`, `AYDINLATMARAPOR`, `ISIKRAPOR`, `IŞIKRAPOR`, `LIGHTREPORT`, `LIGHTINGREPORT` | Rapor iletişim kutusu: proje bilgisi, seçenekler, mahal → profil / gereksinim ataması, "PDF oluştur" |

Menü: *Araçlar ▾ → Aydınlatma tasarım raporu (PDF, uygunluk ✓/✗)…*

İletişim kutusu:

- **Proje bilgisi:** proje, yer, yapı sahibi / işveren, hazırlayan, tarih, rapor no, kapak notu.
- **Seçenekler:** armatür veri sayfaları, mahal sayfaları, sahte renk görüntüsü, acil aydınlatma, enerji, elektrik raporuna
  özet, sahte renk paleti (viridis, cividis, inferno, gri, gökkuşağı).
- **Mahaller ve gereksinimler:** her mahal için kural tablosu profili (AYDKURAL) ve isteğe bağlı açık değerler
  (Em ≥, Uo ≥, UGR ≤, Ra ≥). Açık değer profilden önce gelir. "Alma" işareti mahali rapordan çıkarır. Satırın sonunda o
  anki karar (✓ / ✗ / –) görünür.

Ayarlar proje eklenti verisinde `ext.lightreport` (`.vcad`) olarak saklanır: `{meta, rooms: {ad: {profile, Em, Uo, UGRL, Ra, skip}}, options}`.
Bu birim hesap sonucu yazmaz; yalnız diğer birimlerin sakladığı sonuçları okur.

## Rapor bölümleri

1. **Kapak** — proje bilgisi, hesap motoru, kapsam, uygunluk özeti (n ✓ / n ✗ / n denetlenmedi), kısa sorumluluk notu.
2. **Proje, kullanılan motor ve kabuller** — motor ("yalnız doğrudan bileşen" ya da kayıtlı katkı varsa "doğrudan + dolaylı
   yaklaşım"), dolaylı bileşenin dahil olup olmadığı, mahal sonuçlarındaki MF değerleri, BAKIMFAKTORU açılımı (varsa), ızgara
   kuralı (kural tablosundaki katsayı / taban / üst sınır / madde metni), FOTOMETRİ ızgara aralığı ve çalışma düzlemi, kural
   tablosu etiketi ve doğrulanma durumu, kabuller listesi, profil tablosu, uyarılar.
3. **Armatür listesi ve veri sayfaları** — kod, ad, adet, Φ lamba, Φ armatür, P, η, CCT, Ra; tip başına sayfa: dosya / biçim,
   akılar, LOR, güç / etkinlik, Imax, ışık yayan alan ve vektörel **polar LVK** (C0–C180 / C90–C270, cd/klm;
   `src/light/photometry-plot.js` `polarData`).
4. **Mahaller** — özet tablo (alan, Em, Uo, UGR, Ra, LPD, profil, sonuç) ve mahal başına sayfa: kaynak, alan, çalışma
   düzlemi, MF, armatür adedi (tip kırılımı), ızgara, profil; **plan** (mahal sınırı, armatürler ve tip kodları, ölçek
   çubuğu; son ızgara hesabı aynı adlı mahale aitse sahte renkli aydınlık düzeyi raster görüntüsü ve lejant); hesap
   yüzeyleri tablosu (Em / Emin / Emax / Uo / g2, gerekli Em / Uo, ✓ ✗); uygunluk tablosu (ölçüt, hesaplanan, koşul, sonuç);
   UGR noktaları; güç yoğunluğu. Mahale bağlanmayan UGR noktaları ayrı tabloda.
5. **Acil aydınlatma** — EN 1838 denetimi (`src/ext/emergency.js` son sonucu; yoksa etiketli nesne varsa denetim yeniden
   çalıştırılır): kaçış yolu / anti-panik / yüksek risk özet satırları, vurgu noktaları, işaret kapsamı, akü süresi,
   kamaşma tablosu, bulgular ve acil aydınlatma sorumluluk notu.
6. **Enerji** — mahal başına ΣP, LPD, normalize LPD; kayıtlı enerji kaynağı varsa LENI ve sınır sütunları.
7. **Eklenti sayfaları** (`registerLightReportPart` `render`).
8. **Sorumluluk notu.**

PDF'te yer imleri (ana hat) bölüm ve mahal / armatür düzeyindedir.

## Veri kaynakları ve mahal modeli

| Mahal kaynağı | Nereden | Plan |
|---|---|---|
| FOTOMETRİ koşusu | `ext.photometry.runs` ("Çizime yaz ve rapora kaydet") | Son ızgara (`ext.lightviz.last`) aynı ad ve kaynak ise: sınır, alan, armatürler |
| Hesap yüzeyi grubu | `doc._lightcalc.results` (YUZEYHESAP; görev alanı + yakın çevre + arka plan bir mahal) | Yüzey çizim nesnesinin halkası (UID ile) + sınır içindeki çizim armatürleri |

- **UGR:** UGRNOKTA koşusunun adı mahal adıyla eşleşirse (büyük / küçük harf ve Türkçe i/ı farkı yok sayılır) en büyük UGR
  mahale yazılır; "< 10" sonuçlar 10 kabul edilir.
- **Ra:** mahaldeki tiplerin en küçük Ra değeri (EULUMDAT lamba seti); herhangi bir tipte yoksa "hesaplanmadı".
- **Gereksinim:** mahal ayarı (açık değer) → mahal ayarındaki profil → hesap yüzeyi tanımındaki profil (`_calcsurf.p`) ve
  görev gereksinimi (`E`, `U`). Profiller `src/rules/en12464-1.json` (ya da AYDKURAL ile projeye kaydedilen kullanıcı
  tablosu) `profiller` dizisinden okunur. Calcsurf yalnız `Em` / `Uo`'yu kullanır; rapor ek olarak şu isteğe bağlı alanları
  okur: `UGRL` (eşanlamlı `UGR_L`), `Ra`, `Ez`, `Em_duvar`, `Em_tavan`, `madde`. Programla gelen üç profil **kurgusaldır**
  ve UGRL / Ra içermez; gerçek değerler kullanıcı tarafından yürürlükteki TS EN 12464-1'den girilir.

## Uygunluk kuralları

| Ölçüt | Koşul | Tanım |
|---|---|---|
| Em | Em ≥ Em,gerekli | ızgara noktalarının aritmetik ortalaması |
| Uo | Uo ≥ Uo,gerekli | Uo = Emin / Em |
| UGR | UGR ≤ UGRL | CIE 117 bağıntısı, UGRNOKTA en büyük değeri |
| Ra | Ra ≥ Ra,gerekli | lamba seti renksel geriverim indeksi |
| Ez | Ez,ort ≥ Ez,gerekli | yalnız değer sağlanırsa (ileride silindirik yüzey sonuçları) |

- Gereksinimi tanımlı olmayan ölçüt yazılmaz; gereksinim var ama değer hesaplanmamışsa sonuç "–" (karar yok).
- Eşitlik uygundur (göreli 1e-9 tolerans).
- **Mahal kararı:** en az bir denetim var ve hepsi ✓ ise ✓; herhangi biri ✗ ise ✗ (yakın çevre / arka plan yüzeylerinin
  YUZEYHESAP kararları da dahil); aksi hâlde –.
- Gereksinim tanımları TS EN 12464-1 kavramlarıdır (ortalama bakım aydınlık düzeyi, düzgünlük, UGR sınırı, Ra). Madde ve
  çizelge numaraları bu belgede verilmez: kural tablosundaki `madde` alanlarında tutulur ve kullanıcı tarafından yürürlükteki
  baskıdan doğrulanır (2011 ve 2021 baskılarında numaralar farklıdır). Standart metni ve çizelge değerleri programda yoktur.

## Enerji

- LPD = ΣP / A [W/m²]; normalize LPD = LPD / (Em / 100 lx) [W/(m²·100 lx)].
- P, fotometri dosyasındaki seçili lamba setinin gücüdür (EULUMDAT 26f / IES giriş gücü); sürücü kaybı dosyada yoksa dahil
  değildir. Mahaldeki tiplerden birinin gücü yoksa ΣP "güç eksik" yazılır ve LPD hesaplanmaz.
- LENI (TS EN 15193-1: W = W_L + W_P, LENI = W / A) bu birimde **hesaplanmaz**. Enerji birimi (L11)
  `registerLightEnergySource` ile `{rows: [{name, area, P, LPD?, LENI?, limit?, limitLabel?, ok?}], label, note}`
  döndürünce enerji sayfası bu satırları kullanır.

## Kullanılan motor ve kabuller satırı

Varsayılan motor "doğrudan bileşen" dir ve rapor her mahal sayfasında şu notu taşır: *Yalnız doğrudan bileşen: tavan, duvar ve
zemin yansımaları dahil değildir — sonuç gerçek aydınlık düzeyinin altında kalır.* Dolaylı bileşen hesaplayan bir birim
(radyozite) `registerLightReportPart({key, label, engine: 'indirect', assume: (ctx) => [...]})` kaydederse motor satırı
"doğrudan + dolaylı yaklaşımı" olur, not kalkar ve birimin kabul satırları listeye eklenir.

## Eklenti API'si (`src/ext-api.js`, `// ---- d2z/lightreport ----`)

```js
registerLightReportPart({ key, label, engine?: 'indirect', assume?: (ctx) => string[], render?: (D, ctx) => void }) // → kaydı kaldıran işlev
registerLightEnergySource((ctx) => ({ rows, label?, note? }) | null)                                               // → kaydı kaldıran işlev
lightEnergy(ctx)  // ilk dolu yanıt
```

`render` için `D` bir `PdfDoc`, `ctx = {model, fmt, mark}`. Hatalı katkı raporu durdurmaz; sayfaya hata satırı yazılır.

## Elektrik raporu ve rapor motoru

- **Elektrik hesap raporu** ("3A. Ek hesaplar"): mahallerden en az birine gereksinim atanmışsa "Aydınlatma — mahal uygunluk
  özeti" tablosu (Em / gerekli, Uo / gerekli, UGR / UGRL, LPD, sonuç). Ayrıntılı tablolar FOTOMETRİ, YUZEYHESAP, UGR ve acil
  birimlerinin kendi bölümlerindedir. Seçenek "Elektrik raporuna özet" ile kapatılabilir.
- **Rapor motoru** (`src/reports.js`, `.vform`): `aydinlatma_uygunluk` (mahal başına değerler, denetim metinleri, sonuç) ve
  `armatur_tipleri` (tip tablosu) kaynakları.

## PDF eklentileri (`src/pdfdoc.js`, `src/pdf.js`)

- `PdfDoc.image(x, y, w, h, {w, h, rgb | rgba | jpeg})`: görüntü XObject'i (ISO 32000-1 §8.9). RGB / RGBA Flate ile
  sıkıştırılır, saydamlık DeviceGray yumuşak maske (SMask) olur; JPEG `DCTDecode` ile olduğu gibi gömülür.
- `PdfDoc.path(pts, {w, stroke, fill, close, dash})`, `PdfDoc.circle(cx, cy, r, o)`: vektörel çizim.
- ✓ ✔ ✗ ✘ işaretleri yalnız `PdfDoc.text` içinde ZapfDingbats (`/F4`) ile yazılır; `/F4` kaynağı yalnız kullanılan sayfaya
  eklenir. `textOps` varsayılan davranışı değişmez (çizim çıktısı etkilenmez). Symbol yazı tipine η eklendi.
- Görüntü ve `/F4` kullanılmayan belgelerde `buildPdf` çıktısı eskisiyle aynıdır.

## Sınırlar

- Sahte renk görüntüsü yalnız **son** ızgara hesabından (SAHTERENK / lightviz son sonucu) ve adı eşleşen mahal için gömülür;
  her mahal için ayrı alan saklanmaz. Görüntü en uzun kenarda ≤ 640 piksel.
- Plan hesap çerçevesindedir (UCS döndürülmüşse yerel eksenlerde).
- Rapor sınırları: 200 mahal, 100 armatür tipi, mahal başına 40 yüzey, 400 acil satırı.
- Sahne / DALI tabloları, izolüks eğrileri ve değer ızgarası tablosu bu sürümde rapora alınmaz (ilgili birimlerin elektrik
  raporu bölümleri vardır); eklenti sayfası kancasıyla eklenebilir.
- Duvar / tavan aydınlık düzeyi (Em,duvar, Em,tavan) profil alanları okunur ama düşey yüzey sonuçları mahal denetimine henüz
  bağlanmaz (yüzey tablosunda görünür).

## Sorumluluk

Rapor bir tasarım yardımıdır; sonuçlar yürürlükteki TS EN 12464-1, TS EN 1838 ve ilgili yönetmeliklere göre proje müellifi
tarafından doğrulanmalıdır. Gereksinim tablosundaki programla gelen değerler kurgusal örnektir. Acil aydınlatmada Binaların
Yangından Korunması Hakkında Yönetmelik, itfaiye onayı ve mühendis doğrulaması esastır. Rapor düzeni VoltCAD'e özgüdür;
ticari aydınlatma yazılımlarının şablonları, kütüphaneleri ya da biçimleri kullanılmamıştır.
