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

Menü: `Elektrik → Aydınlatma` ve `Hesap → Raporlar` altında *Aydınlatma tasarım raporu (PDF, uygunluk ✓/✗)…*

İletişim kutusu:

- **Proje bilgisi:** proje, yer, yapı sahibi / işveren, hazırlayan, tarih, rapor no, kapak notu.
- **Seçenekler:** armatür veri sayfaları, mahal sayfaları, sahte renk görüntüsü, acil aydınlatma, enerji, elektrik raporuna
  özet, sahte renk paleti (viridis, cividis, inferno, gri, gökkuşağı).
- **Mahaller ve gereksinimler:** her mahal için kural tablosu profili (AYDKURAL) ve isteğe bağlı açık değerler
  (Em ≥, Uo ≥, UGR ≤, Ra ≥). Açık değer profilden önce gelir. "Alma" işareti mahali rapordan çıkarır. Satırın sonunda o
  anki karar (✓ / ✗ / –) görünür.

Ayarlar proje eklenti verisinde `ext.lightreport` (`.vcad`) olarak saklanır: `{meta, rooms: {anahtar: {profile, Em, Uo, UGRL, Ra, skip}}, options}`.
`rooms` anahtarı FOTOMETRİ mahalinde ad, hesap yüzeyinde `uid:` + yüzeyin UID'sidir (adsız yüzeyin adı dile göre değişir; adla saklanmış eski ayar taşınır).
`rooms` bellekte prototipsiz nesnedir (mahal adı serbest metin: `__proto__` gibi adlar Object.prototype'a yazmaz).
Bu birim hesap sonucu yazmaz; yalnız diğer birimlerin sakladığı sonuçları okur.

## Rapor bölümleri

1. **Kapak** — proje bilgisi, hesap motoru, kapsam, uygunluk özeti (n ✓ / n ✗ / n kontrol edilemedi); mahal, UGR, enerji, acil aydınlatma ya da fotometri kontrol edilemediyse, uygun değilse ya da eskiyse adıyla yazılır ve özet yeşil olmaz; kısa sorumluluk notu.
2. **Proje, kullanılan motor ve kabuller** — motor ("yalnız doğrudan bileşen" ya da kayıtlı katkı varsa "doğrudan + dolaylı
   yaklaşım"), dolaylı bileşenin dahil olup olmadığı, mahal sonuçlarındaki MF değerleri, BAKIMFAKTORU açılımı (varsa), ızgara
   kuralı (kural tablosundaki katsayı / taban / üst sınır / madde metni), FOTOMETRİ ızgara aralığı ve çalışma düzlemi, kural
   tablosu etiketi ve doğrulanma durumu, kabuller listesi, profil tablosu, uyarılar.
3. **Armatür listesi ve veri sayfaları** — kod, ad, adet, Φ lamba, Φ armatür, P, η, CCT, Ra; tip başına sayfa: dosya / biçim,
   akılar, LOR, güç / etkinlik, Imax (akı, etkinlik ve Imax seçili lamba setine ve kullanıcı Φ ölçeğine göre), ışık yayan alan ve vektörel **polar LVK** (C0–C180 / C90–C270, cd/klm;
   `src/light/photometry-plot.js` `polarData`).
4. **Mahaller** — özet tablo (alan, Em, Uo, UGR, Ra, LPD, profil, sonuç) ve mahal başına sayfa: kaynak, alan, çalışma
   düzlemi, MF, armatür adedi (tip kırılımı), ızgara, profil; **plan** (mahal sınırı, armatürler ve tip kodları, ölçek
   çubuğu; son ızgara hesabı aynı adlı mahale aitse sahte renkli aydınlık düzeyi raster görüntüsü ve lejant); hesap
   yüzeyleri tablosu (Em / Emin / Emax / Uo / g2, gerekli Em / Uo, ✓ ✗); uygunluk tablosu (ölçüt, hesaplanan, koşul, sonuç);
   UGR noktaları; güç yoğunluğu. Mahale bağlanmayan UGR noktaları ayrı tabloda.
5. **Acil aydınlatma** — EN 1838 denetimi (son denetim sonucu; yoksa etiketli nesne varsa denetim yeniden
   çalıştırılır): kaçış yolu / anti-panik / yüksek risk özet satırları, vurgu noktaları, işaret kapsamı, akü süresi,
   kamaşma tablosu, bulgular ve acil aydınlatma sorumluluk notu.
6. **Enerji** — mahal başına ΣP, LPD, normalize LPD; kayıtlı enerji kaynağı varsa LENI ve sınır sütunları.
7. **Eklenti sayfaları** (`registerLightReportPart` `render`).
8. **Sorumluluk notu.**

PDF'te yer imleri (ana hat) bölüm ve mahal / armatür düzeyindedir.

## Veri kaynakları ve mahal modeli

| Mahal kaynağı | Nereden | Plan |
|---|---|---|
| FOTOMETRİ koşusu | "Çizime yaz ve rapora kaydet" ile saklanan hesap | Son ızgara aynı ad (boş ad = "Alan"), kaynak, Em / Emin / Emax ve MF ise: sınır, alan, armatürler (saklanan ölçekle). Eşleşmezse (yeniden hesaplanmış, kaydedilmemiş) görüntü konmaz ve uyarı yazılır |
| Hesap yüzeyi grubu | YUZEYHESAP sonucu ( görev alanı + yakın çevre + arka plan bir mahal) | Yüzey çizim nesnesinin halkası (UID ile) + sınır içindeki çizim armatürleri |

- **UGR:** UGRNOKTA koşusunun adı mahal adıyla eşleşirse (büyük / küçük harf ve Türkçe i/ı farkı yok sayılır) en büyük UGR
  mahale yazılır; "< 10" sonuçlar 10 kabul edilir.
- **Ra:** mahaldeki tiplerin en küçük Ra değeri (EULUMDAT lamba seti); herhangi bir tipte yoksa "hesaplanmadı".
- **Güncellik:** FOTOMETRİ ve UGRNOKTA koşuları, hesaba giren armatürlerin (konum, duruş, tip, akı), alandaki armatürlerin ve hesap alanının parmak iziyle saklanır. Rapor üretilirken güncel çizimle karşılaştırılır. Fark varsa sonuç "BAYAT" sayılır: FOTOMETRİ'de mahalin bütün ölçütleri, UGRNOKTA'da yalnız UGR ölçütü "kontrol edilemedi" olur ve uyarı yazılır. Parmak izi taşımayan eski kayıtların kararı korunur, güncelliğinin kontrol edilemediği uyarı olarak yazılır. Acil aydınlatma denetimi rapor üretilirken güncel çizimde yeniden çalıştırılır.
- **Eski kayıt:** Eski sürümle kaydedilmiş sonuç, hangi çizimle hesaplandığını taşımaz; program güncel olup olmadığını bilemez. MESAJLAR (`AYDG.BAYAT`, kontrol edilemedi), yazdırma penceresi ve raporlar bunu "güncelliği kontrol edilemedi" diye yazar. Bu FOTOMETRİ, UGRNOKTA, YUZEYHESAP, DISALAN, ISIKKIRLILIGI sonuçları ve ARMYERLES özet yazıları için geçerlidir; ilgili komutla yeniden hesaplayınca uyarı kalkar.
- Bir odanın yüzeylerinden yalnız bir bölümü eskiyse eski yüzeyler adıyla yazılır, yüzey tablosunda BAYAT görünür ve o oda için son karar verilmez; güncel yüzeylerin kendi satırları kalır. Güncel sonuç gerekli değeri sağlamıyorsa oda özet sayımında yine uygun değil (✗) sayılır.
- **Gereksinim:** mahal ayarı (açık değer) → mahal ayarındaki profil → hesap yüzeyi tanımındaki profil (`_calcsurf.p`) ve
  görev gereksinimi (`E`, `U`). Profiller programın kural tablosunun (ya da AYDKURAL ile projeye kaydedilen kullanıcı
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
- Gereksinim tanımları TS EN 12464-1 kavramlarıdır (ortalama bakım aydınlık düzeyi, düzgünlük, UGR sınırı, Ra). Madde
  numaraları aşağıdaki tablodadır; profil satırının kendi `madde` alanı varsa rapor onu da yazar. Standart metni ve çizelge
  değerleri programda yoktur.

### Standart madde atıfları

<!-- geliştirici -->Numaralar standartların içindekiler düzeninden ve araştırma belgesinden (`docs/arastirma/2026-11-30-dialux-relux-entegrasyonu.md`
§2, §3) yeniden çıkarılmıştır; 2011 ve 2021 baskılarında tasarım ölçütleri bölümü bir madde kaydığı için iki baskı da
verilir.<!-- /geliştirici --> **Tümü yürürlükteki TS EN nüshasından doğrulanmalıdır**<!-- geliştirici --> (`src/rules/*.json` `madde` alanlarıyla aynı kabul)<!-- /geliştirici -->.

| Rapor öğesi | Bağıntı / karşılaştırma | EN 12464-1:2021 | EN 12464-1:2011 |
|---|---|---|---|
| Em (ortalama bakım aydınlık düzeyi) | Ē = Σ Ei / n (ızgara noktaları), Em ≥ Em,gerekli | §5.3 (aydınlık düzeyi) | §4.3 |
| Uo (düzgünlük) | Uo = Emin / Ē ≥ Uo,gerekli | §5.3 | §4.3 |
| Yakın çevre / arka plan | görev alanı gereksiniminden türetilir (YUZEYHESAP) | §5.3 | §4.3.2, §4.3.3 |
| Hesap ızgarası | p = 0,2 · 5^log10(d), p ≤ 10 m | §5.4 | §4.4 |
| UGR ≤ UGRL | UGR = 8 · log10[(0,25 / Lb) · Σ L²ω / p²] (CIE 117:1995 §3) | §5.5 (kamaşma) | §4.5.3 |
| Ra ≥ Ra,gerekli | lamba seti renksel geriverim indeksi | §5.7 (renk) | §4.7.3 |
| Ēz (silindirik) | Ez = I · sin ε / (π d²) toplamı | §5.6 | §4.6 |
| Etkinlik profilleri (Em, Uo, UGRL, Ra) | kullanıcı tablosu (`profiller`) | etkinlik çizelgeleri bölümü | §5 çizelgeleri |
| MF | MF = LLMF · LSF · LMF · RSMF (CIE 97:2005) | §5.9 (bakım faktörü) | §4.9 |

| Acil aydınlatma (bölüm 5) | EN 1838:2013 |
|---|---|
| Genel (kamaşma sınırları, Ra ≥ 40, tepki süresi) | §4.1 |
| Kaçış yolu (merkez hattı Emin, orta bant, Emax / Emin) | §4.2 |
| Anti-panik (açık alan) | §4.3 |
| Yüksek riskli görev alanı | §4.4 |
| Güvenlik işaretleri (görüş mesafesi, parıltı) | §5 |

EN 1838:2024 baskısı 2013'ün yerini almıştır; madde düzeni farkları doğrulanmamıştır<!-- geliştirici --> (`src/rules/en1838.json` notu)<!-- /geliştirici -->.
Enerji sayfasındaki LENI bağıntısı (W = W_L + W_P, LENI = W / A) EN 15193-1:2017 kavramıdır; bu birim LENI hesaplamaz.

## Enerji

- LPD = ΣP / A [W/m²]; normalize LPD = LPD / (Em / 100 lx) [W/(m²·100 lx)].
- **ΣP tabanı:** mahal sınırı biliniyorsa (FOTOMETRİ koşusuyla eşleşen son ızgara ya da hesap yüzeyi halkası) yalnız sınır
  içindeki armatürler sayılır. FOTOMETRİ koşusunun sınırı bilinmiyorsa hesaba katılan tüm armatürler kullanılır; bu değer
  sınır dışındaki katkı veren armatürleri de içerebileceği için **üst değerdir** ve tablolarda `*` ile işaretlenir.
- Görev alanı, yakın çevre ve arka plan yüzeyleri mahal değildir: bu gruplar için LPD yazılmaz ve enerji tablosuna alınmaz
  (mahal sayfasında yalnız üstündeki armatürlerin ΣP'si bilgi olarak verilir).
- P, fotometri dosyasındaki seçili lamba setinin gücüdür (EULUMDAT 26f / IES giriş gücü); sürücü kaybı dosyada yoksa dahil
  değildir. Mahaldeki tiplerden birinin gücü yoksa ΣP "güç eksik" yazılır ve LPD hesaplanmaz.
- LENI (TS EN 15193-1: W = W_L + W_P, LENI = W / A) bu birimde **hesaplanmaz**. <!-- geliştirici -->Enerji birimi (L11)
  `registerLightEnergySource` ile `{rows: [{name, area, P, LPD?, LENI?, limit?, limitLabel?, ok?}], label, note}`
  döndürünce enerji sayfası bu satırları kullanır.<!-- /geliştirici -->

## Kullanılan motor ve kabuller satırı

Varsayılan motor "doğrudan bileşen" dir ve rapor her mahal sayfasında şu notu taşır: *Yalnız doğrudan bileşen: tavan, duvar ve
zemin yansımaları dahil değildir — sonuç gerçek aydınlık düzeyinin altında kalır.* Dolaylı bileşen
`RADYOZITE` ile hesaplandıysa motor satırı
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
- Kayıtlı sonuçların tümü rapora girer: mahal, armatür tipi, yüzey, UGR noktası ve acil satırı sayısında sınır yoktur.
- <!-- geliştirici -->Sahne / DALI tabloları, izolüks eğrileri ve değer ızgarası tablosu bu sürümde rapora alınmaz (ilgili birimlerin elektrik
  raporu bölümleri vardır); eklenti sayfası kancasıyla eklenebilir.<!-- /geliştirici -->
- Duvar / tavan aydınlık düzeyi (Em,duvar, Em,tavan) profil alanları okunur ama düşey yüzey sonuçları mahal denetimine henüz
  bağlanmaz (yüzey tablosunda görünür).

## Sorumluluk

Rapor bir tasarım yardımıdır; sonuçlar yürürlükteki TS EN 12464-1, TS EN 1838 ve ilgili yönetmeliklere göre proje müellifi
tarafından doğrulanmalıdır. Gereksinim tablosundaki programla gelen değerler kurgusal örnektir. Acil aydınlatmada Binaların
Yangından Korunması Hakkında Yönetmelik, itfaiye onayı ve mühendis doğrulaması esastır. Rapor düzeni VoltCAD'e özgüdür;
ticari aydınlatma yazılımlarının şablonları, kütüphaneleri ya da biçimleri kullanılmamıştır.
