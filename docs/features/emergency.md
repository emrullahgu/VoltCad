# EN 1838 acil aydınlatma paketi (Dalga 2d — L5)

Kaçış yolu, anti-panik alanı, yüksek riskli görev alanı, vurgu noktaları, güvenlik işaretleri, kamaşma sınırı ve acil armatür verisi (acil akı, BLF, süre) için denetim. Sonuçlar komut satırına, isteğe bağlı olarak çizime (`E-ACIL-HESAP` katmanı) ve kural motoruna (MESAJLAR paleti, `en1838` paketi) gider.

> **Sorumluluk.** Tasarım yardımıdır. Binaların Yangından Korunması Hakkında Yönetmelik, itfaiye onayı ve mühendis doğrulaması esastır. Hesap yalnız doğrudan bileşenle yapılır (yansıma 0), bu yüzden sonuç gerçek değerin altında kalır.

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/light/emergency.js` | Saf hesap (DOM yok): acil veri modeli, kaçış yolu örnekleme ve denetimi, alan ızgarası, anti-panik, yüksek risk, vurgu noktası, kamaşma, işaret kapsamı, bulgu üretimi |
| `src/rules/en1838.json` | Sınır tablosu (sürüm alanlı, `kullanici_dogruladi: false`) |
| `src/ext/emergency.js` | Komutlar, nesne etiketi (`_acil`), .vcad / DXF kalıcılığı, kural paketi `en1838`, rapor bölümü |
| `tests/emergency.test.js`, `tests/emergency-ext.test.js` | Analitik Lambert armatürüyle elle türetilmiş testler, eklenti akışı |

Hesap çekirdeği `src/light/illum.js`'tir (3B armatür konumu ve duruşu, I(C, γ) enterpolasyonu). Armatür tipleri FOTOMETRI komutunun fotometri kütüphanesinden (`extData('photometry')`) okunur.

## Komutlar

Menü: **Elektrik → Aydınlatma → Acil aydınlatma** (kaçış yolu, denetim, tip ve belge komutları); şeritte **Aydınlatma → Acil aydınlatma**. Öteki komutlar yazılarak çalıştırılır. Önce nesneyi seçin, sonra komutu verin: kaçış yolu için çizgi ya da polyline, alanlar için kapalı polyline. Komut kaçış yolunda genişliği w [m], yüksek riskli alanda görev düzlemi yüksekliğini [m], işarette piktogram yüksekliğini h [m] sorar.

| Komut (Türkçe / İngilizce) | İşlev |
|---|---|
| `KACISYOLU`, `KAÇIŞYOLU` / `ESCAPEROUTE` | Seçili polyline ya da çizgiyi kaçış yolu merkez hattı olarak etiketler (genişlik w) ve denetler |
| `ANTIPANIK`, `ANTİPANİK` / `ANTIPANIC` | Seçili kapalı polyline'ı anti-panik (açık) alan olarak etiketler ve denetler |
| `YUKSEKRISK`, `YÜKSEKRİSK` / `HIGHRISK` | Seçili kapalı polyline'ı yüksek riskli görev alanı olarak etiketler (E_görev, görev düzlemi) ve denetler |
| `ISARETKONTROL`, `İŞARETKONTROL` / `SIGNCHECK` | Seçili blokları güvenlik işareti olarak etiketler (h, iç/dış aydınlatma). Her kaçış yolunun işaretlerce görülüp görülmediğini denetler |
| `VURGUNOKTA` / `EMPOINT` | Seçili blokları vurgu noktası olarak etiketler (çıkış, merdiven, yön değişimi, yangın ekipmanı, ilk yardım, alarm butonu…) |
| `ACILTIP`, `ACİLTİP` / `EMTYPE` | Tip başına acil veri (Φ_acil, BLF, süre, işletme, besleme) ve genel ayarlar (MF, Hm, ızgara, örnek akı, gerekli süre) |
| `ACILDENETIM`, `ACİLDENETİM` / `EMCHECK` | Tüm etiketli nesneleri denetler, özet diyaloğunu açar, bulguları kural motoruna verir |
| `ACILKURAL`, `ACİLKURAL` / `EMRULES` | Sınır tablosu işlemleri: kullanıcı JSON'u yükle, varsayılana dön, indir |
| `ACILETIKETSIL` / `EMUNTAG` | Seçili nesnelerin acil etiketini kaldırır |

Etiketleme komutları (KACISYOLU, ANTIPANIK, YUKSEKRISK, VURGUNOKTA, ISARETKONTROL) etiketi ve denetim işaretleyicilerini tek commit'te yazar: komut başına tek geri alma adımı vardır, bir `U` ikisini birlikte geri alır. `ACILDENETIM` yalnız işaretleyiciler değiştiğinde bir adım ekler; sonuç aynıysa geri alma yığınına dokunmaz. Etiket nesnenin `_acil` alanında durur, örneğin `{k:'route', w:1.2, ad:'K1'}`. Bu alan .vcad'de nesneyle birlikte, DXF 2004'te VOLTCAD XDATA'sında (`_acil`) saklanır.

Belge ayarları .vcad belge verisinde (`registerNativeHook('emergency')`) saklanır: parametreler, tip başına acil kayıtları ve kullanıcı sınır tablosu.

Raporlar son denetimi değil çizimin şimdiki durumunu yazar: denetim rapor hazırlanırken yeniden çalıştırılır.

Kural motoru canlıysa (`RULELIVE = 1`), çizim değiştikçe `en1838` paketi denetimi kendiliğinden yeniden çalıştırır. Etiketli nesne yoksa paket hiçbir şey yapmaz.

## Acil armatürler

Aşağıdakilerden birini sağlayan eklemeler acil armatür sayılır:

- `VC_ACIL_AYD` sembolü. Dinamik `VC_DIN_ARMATUR` "Acil" durumundayken de sayılır.
- `ACIL` / `EMERGENCY` özniteliği `1`, `E`, `EVET`, `YES` ya da `X` olan ekleme.
- Etiketi `{k:'lum'}` olan ekleme.
- Adında `ACIL` ya da `EMERG` geçen, işaret olmayan ve `VC_` ile başlamayan blok.

İlişkili diziler (`VC_ARRAY_n`) ve bu tür armatürleri içeren bloklar açılarak taranır. Tip, montaj yüksekliği ve eğim, FOTOMETRI'deki sırayla çözülür (`resolveInstances`): ARMATURTIPI → öznitelik → … → genel değer. Tipi çözülemeyen armatür ACILTIP'te seçilen tipi alır. Hiç tip seçilmemişse kurgusal örnek tip `ACIL-ORNEK` kullanılır (Lambert dağılımı, I(γ) = Φ/π · cos γ). Bu tip gerçek ürün verisi değildir ve kullanıldığında `EM.ORNEK` bilgi bulgusu üretilir.

### Veri modeli

Tip başına kayıt `{emFlux, blf, durationMin, mode, supply, responseS}` alanlarından oluşur. `mode` `maintained` ya da `non-maintained`, `supply` `self` ya da `central` değerini alır.

```text
Φ_anma  = Φ_dağılım · lamba seti ölçeği · kullanıcı akı ölçeği     (Φ_dağılım = ∫∫ I sin γ dγ dC)
k_acil  = Φ_acil / Φ_anma      (Φ_acil verilmişse)
        = BLF                  (yalnız BLF verilmişse)
        = tipin kendi verisi   (LuminaireType.emergency; şimdilik yalnız örnek tipte dolu)
        = 1                    (veri yok → EM.AKI "denetlenmedi" bulgusu)
```

Acil hesapta tipin akı çarpanı k_acil ile çarpılır. Özgün tip nesnesi değişmez.

GLDF'den gelen acil akı ve BLF tip kaydında saklanır, ama bu denetime henüz aktarılmaz. Bu değerleri `ACILTIP` ile girin.

## Hesap ve formüller

Doğrudan bileşen (illum.js):

```text
E = MF · Σ k_i · I_i(C, γ) · cos ε_i / d_i²
```

Yansıma 0 alınır, engel ve gölge hesaba katılmaz. MF ACILTIP'te girilir; varsayılan 0,8 proje kabulüdür (bkz. "Doğrulanmamış değerler"). Kamaşma denetiminde MF uygulanmaz, gerçek akı kullanılır.

| Denetim | EN 1838:2013 madde | Yöntem |
|---|---|---|
| Kaçış yolu | 4.2 | Merkez hattı adım aralıklı kesitlere bölünür (varsayılan 0,5 m, köşeler dahil). Her kesitte merkez noktası ve orta bant üzerinde 5 nokta alınır; orta bant genişliğin %50'sidir (yarı genişlik w/4). Zeminde Eh hesaplanır. Koşullar: merkez Emin ≥ 1 lx, bant Emin ≥ 0,5 lx, merkez hattında Emax/Emin ≤ 40. w > 2 m ise yol n = ⌈w/2⌉ eşit şeride bölünür ve her şerit kendi merkez hattı ve bandıyla denetlenir. |
| Anti-panik | 4.3 | Hücre merkezli ızgara kurulur, kenara 0,5 m'den yakın noktalar atılır. Çekirdek alanda Emin ≥ 0,5 lx ve Emax/Emin ≤ 40 aranır. Alan ≤ 60 m² ise bilgi notu üretilir (risk değerlendirmesine bağlıdır). Çekirdek nokta kalmazsa sonuç "denetlenmedi" olur. |
| Yüksek risk | 4.4 | Gerekli değer E_req = max(0,1 · E_görev, 15 lx), görev düzleminde hesaplanır. Varsayılan ölçüt Emin ≥ E_req'tir (güvenli yönde yorum); tablodaki `olcut: 'ort'` ile Ē seçilebilir. Ayrıca düzgünlük ≥ 0,1 aranır. Düzgünlüğün tanımı doğrulanmadı: varsayılan `uo_tanim: 'max'` ile Emin/Emax kullanılır (en büyük:en küçük ≤ 10:1 okuması, güvenli yönde); `uo_tanim: 'ort'` ile EN 12665'in genel tanımı U0 = Emin/Ē (daha gevşek) seçilebilir. Sonuçta ikisi de (U0, Umax) raporlanır. |
| Vurgu noktası | 4.1 | En yakın acil armatüre yatay uzaklık ≤ 2 m olmalıdır. Ekipman noktalarında (yangın, ilk yardım, alarm) E ≥ 5 lx aranır. Ölçü türü `Eh` (zeminde; tablonun taşıdığı 2013 değerleriyle tutarlı varsayılan) ya da `Ev` (ekipman yüzünde, 1,2 m'de, bakış yönü az; 2024 okuması, doğrulanmadı) olabilir. az verilmezse yüz yönü işaretlerle aynı kabulle ekleme dönüşü − 90°'dir (dönüş 0'da planda −Y). |
| Kamaşma | 4.2 / 4.3 | Dünya çerçevesinde düşeyden 60°–90° bölgesi aranır. Her yön yerel (C, γ) açısına çevrilir, böylece eğimli armatür de doğru değerlendirilir. I(C, γ) ölçüm hücrelerinde çift doğrusal olduğundan en büyük değer ya bölgedeki bir ölçüm düğümünde ya da bölge sınırındadır: simetriyle açılmış tüm C düzlemlerinin ölçülmüş γ düğümleri (dünya γ'sı bölgedeyse) ve sınır değerlendirilir. Eğimsiz armatürde sınır köşeleri (C düzlemi, 60° / 90°) kesindir; eğimli armatürde sınır eğrisi 0,1° azimut adımla taranır (tek yaklaşım budur). Ek olarak azimut 5° × γ 1° kaba ızgara da taranır. Böylece armatür döndürülmüş olsa da ızgara arasına düşen dar tepe kaçırılmaz. Bulunan Imax, montaj yüksekliği kademesinin sınırıyla karşılaştırılır. Tip × yükseklik × duruş başına bir kez hesaplanır. |
| Güvenlik işareti | 5 | Görüş mesafesi d = Z · h (Z = 100 dıştan, 200 içten aydınlatmalı). Kaçış yolu merkez hattının her noktası (≥ 1 m aralık) şu koşulları sağlayan bir işaretten görülmelidir: uzaklık ≤ d, işaret yüzünün dikiyle açı ≤ 80° (VoltCAD kabulü), duvar katmanlarıyla (`DUVAR`, `WALL`, `A-WALL`) kesişme yok. İşaret yüzü, dönüş 0'da planda −Y yönüne bakar (yön = dönüş − 90°). |
| Süre | 4.2 / 4.3 | Anma süresi ≥ gerekli süre (varsayılan 60 dk). Kayıt yoksa "denetlenmedi" bulgusu üretilir. |
| Ra | 4.2 / 4.3 | EULUMDAT lamba setinde CRI varsa Ra ≥ 40 aranır. |

Anti-panik ve yüksek risk ızgarası: EN 1838 hesap ızgarası tanımlamaz. Bu yüzden EN 12464-1 kuralı ödünç alınır: p = 0,2 · 5^log10(d), d uzun kenardır, p en çok 10 m'dir. Arayüz bunu belirtir. Düğüm sayısı 40 000'i aşarsa aralık büyütülür.

## Bulgular (kural motoru)

`en1838` paketi proje kapsamında 7 kural tanımlar: `EM.KACIS`, `EM.ANTIPANIK`, `EM.YR`, `EM.VURGU`, `EM.ISARET`, `EM.KAMASMA`, `EM.ARMATUR`. Bu kurallar şu alt kodlarla bulgu üretir:

| Kural | Alt kodlar |
|---|---|
| `EM.KACIS` | `EM.KACIS.MERKEZ`, `.BANT`, `.ORAN` |
| `EM.ANTIPANIK` | `EM.ANTIPANIK.MIN`, `.ORAN`, `.CEKIRDEK`, `.ALAN` |
| `EM.YR` | `EM.YR.E`, `.UO` |
| `EM.VURGU` | `EM.VURGU.MESAFE`, `.E` |
| `EM.ISARET` | `EM.ISARET.KAPSAM` |
| `EM.KAMASMA` | `EM.KAMASMA` |
| `EM.ARMATUR` | `EM.SURE`, `EM.RA`, `EM.AKI`, `EM.ORNEK` |

Bulgu başvurusu etiketli nesnenin UID'sidir, kamaşma bulgularında armatürlerin UID'leridir. Bu sayede MESAJLAR paletinden nesneye yakınlaşılabilir. Bulgu kimliği kararlıdır: yok sayma listesiyle uyumludur. `ACILDENETIM` başarısız noktaları `E-ACIL-HESAP` katmanında daire ve değer yazısıyla işaretler; yeniden çalıştırılınca eski işaretler silinir. Yalnız VoltCAD'in yazdığı işaretleyiciler (`_acilIsaret` bayrağı; DXF'te VOLTCAD XDATA'sında) silinir; kullanıcının bu katmana çizdiği nesneler korunur.

## Sınır tablosu ve sürümler

Kural dosyası yalnız madde numaralarını, sayıları ve VoltCAD'in kendi notlarını içerir; standart metni aktarılmamıştır.

Değerler EN 1838:2013'ün yaygın olarak yayımlanmış sınırlarıdır. EN 1838:2024 yayımlanmış ve 2013 baskısının yerini almıştır. Kamuya açık özetlere göre 2024 baskısındaki değişiklikler şunlardır:

- Kaçış yolu gereksinimi yolun genişliğini kapsayacak biçimde değiştirildi.
- Vurgu noktaları ve özel tehlike alanları ayrıntılandırıldı.
- EN 50172 ile uyum sağlandı.
- Ömür boyu ölçüm eklendi (Ek B).

2024 baskısının sayısal farkları **doğrulanmadı**. Kullanıcı lisanslı TS EN 1838 nüshasından doğruladığı tabloyu `ACILKURAL` ile yükler. Yüklenen tablo kısmi olabilir: eksik alanlar varsayılandan alınır. Tablo doğrulanır ve .vcad'de saklanır.

### Doğrulanmamış değerler

- EN 1838:2024 farkları: kaçış yolunun tüm genişliği ve ekipman noktasında düşey Ev. Tablo 2013 değerlerini taşıdığından varsayılan ölçü `Eh`'dir (zemin); ACILTIP ya da tablo (`vurgu.ekipman_olcu`) ile `Ev` seçilebilir.
- İşaret görüş katsayısı Z = 200 (içten aydınlatmalı).
- Kamaşma tablosu: 500 / 900 / 1600 / 2500 / 3500 / 5000 cd ve yüksek risk sütunu bunların iki katı. Kademeler h < 2,5 / 3 / 3,5 / 4 / 4,5 / ≥ 4,5 m'dir.
- Bakım faktörü kuralı. Tabloya göre en düşük değerler anma süresi sonunda ve ömür boyunca sağlanmalıdır, bu yüzden hesapta MF uygulanır. 0,8 proje kabulüdür. Akü sonundaki akı düşüşü BLF'ye dahil sayılır.
- Yüksek riskte denetlenen değer (Emin mi Ē mi) ve düzgünlük tanımı (Emin/Emax mı Emin/Ē mi; `uo_tanim`).
- Yansımanın 0 alınması (yaygın uygulama).
- Türk mevzuatındaki süre ve madde numaraları.

## Kabuller ve sınırlar

- Yalnız doğrudan bileşen hesaplanır. Engel, gölge ve görüş hattı aydınlık düzeyi hesabına katılmaz; görüş hattı yalnız işaret kapsamında kullanılır.
- Ölçümler zeminde (kat kotu 0) yapılır. Merdiven ve rampa gibi eğimli yollar desteklenmez.
- Kamaşma sınırı yalnız düz yollar için tanımlıdır.
- Tepki süreleri (5 s / 60 s, yüksek riskte 0,5 s) armatür verisi olarak saklanır, hesapla denetlenmez.
- İşaretlerde renk luminansı (≥ 2 cd/m²), Lmax/Lmin ≤ 10 ve kontrast 5:1–15:1 tabloda bulunur. Fotometrik işaret verisi olmadığı için hesaplanmaz.
- Otomatik yerleşim (`ACILYERLES`), merkezi akü boyutlandırma (EN 50171) ve EN 50172 test çizelgesi (`ACILBELGE`) ayrı komutlardadır: [lightauto](lightauto.md).
- Örnek tip kurgusaldır. Üretici verisi (LDT/IES/GLDF) kullanıcı tarafından içe aktarılır; VoltCAD dağıtmaz.
