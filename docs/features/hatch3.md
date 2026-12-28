# Tarama 3 (Ü4.7): canlı önizleme, desen kütüphanesi ve paleti, çizim sırası, paftada tarama, MATCHPROP

Kod: `src/hatchlib.js` (saf: kütüphane desenleri, kategori, palet listesi, küçük resim parçaları, canlı önizleme parçaları, `.PAT` uyumluluk denetimi) · `src/draworder.js` (saf: çizim sırası) · `src/hatchpalette.js` (küçük resimli palet öğesi) · `src/ext/hatch3.js` (komutlar, TARA aracı, sistem değişkenleri) · `src/matchprop.js` (tarama özellikleri) · testler `tests/hatch3.test.js`. Önceki adım: [hatch2](hatch2.md).

## Komutlar
| Komut (AutoCAD) | Türkçe takma ad | İş |
|---|---|---|
| H / BH / HATCH | TARA | Sınır seçerken desen **canlı** çizilir. İmleç bir alanın içinde bekleyince o alanın önizlemesi kesikli çizgiyle gösterilir (HPQUICKPREVIEW). Pafta sekmesinde (kâğıt alanı) de çalışır |
| **HPPALETTE** | TARAMAPALETI, DESENPALETI | Küçük resimli desen paleti: kategori (ANSI, ISO, Genel, VoltCAD, Yüklenen), arama. Seçilen desen HPNAME olur; çift tık ya da **Seç ve tara** TARA'yı başlatır. Seçili taramalar varsa **Seçili taramalara uygula** (ölçek, açı, orijin, ilişki korunur) |
| **DRAWORDER / DR** | CIZIMSIRASI | Nesnelerin üstüne (Ü / A), altına (AL / U), en üste (ÖN / F), en alta (AR / B; Enter). Geri alınabilir |
| **TEXTTOFRONT** | METNIONE, YAZIONE | Yazı (M / T), ölçü (OL / D), gösterge (G / L) ya da hepsini (H / A; Enter) öne alır |
| **HATCHTOBACK** | TARAMAARKA | Bütün taramaları en alta gönderir |

### TARA istem seçenekleri (hatch2'ye ek)
- **DE** desen adı (SOLID, _USER, ANSI31 …; `.PAT` adlarındaki Türkçe harfler olduğu gibi aranır) · **PL** palet · **OL** ölçek (_USER deseninde çizgi aralığı, HPSPACE) · **AC** açı · **G** son seçilen sınırı geri al.
- **GRADIENT / GD** ile başlayan araçta istem ve önizleme gradyandır; AC gradyan açısını (GFANG) değiştirir, OL kullanılmaz. DE ya da PL ile desen seçilirse desen taramasına dönülür.
- Saklı ölçek yoksa (ilk kullanım) araç başlarken görünüme göre bir ölçek önerilir; istem, önizleme ve iletişim kutusu aynı değeri kullanır.
- AS (ilişkili), AD (ada algılama) ve T (boşluk toleransı) eskisi gibi. Enter tarama iletişim kutusunu açar; kutu seçeneklerle ayarlanan değerlerle dolu gelir.
- İletişim kutusunda **Palet…** düğmesi desenleri küçük resimlerle kutunun içinde açar (ikinci pencere açılmaz).

### -HATCH (kutusuz)

`-H`: iç nokta ya da [Özellikler/Nesne seç/Gelişmiş/Çizim sırası/Orijin/Katman/geriaL]; Enter taramayı oluşturur. Özellikler desen adı, ölçek ve açıyı (ya da `S` dolu, `U` kullanıcı tanımlı) sorar. Sınır çizme, açıklama ölçekli tarama, renk, saydamlık ve gradyan seçenekleri yoktur; bunlar için TARA kutusu. Kod: `src/ext/hatchcli.js`.

### Canlı önizleme
- Seçilen sınırlar (kapalı nesneler ve iç noktalar, adalarıyla) geçerli ayarlarla (HPNAME, HPSCALE, HPANG, kullanıcı tanımlı aralık, ada algılama, orijin) çizilir. Kesin tarama ile aynı alanlar (`fieldsFor`) ve aynı çizgi üreticisi kullanılır.
- Ekranda 3 pikselden sık aileler atlanır; bütün aileler çok sıksa ya da parça bütçesi (25 000) aşılırsa alan renk tonuyla doldurulur. Dolu ve gradyan taramalar tonla gösterilir.
- Hızlı önizleme imleç 350 ms bekleyince hesaplanır; imleç seçilmiş bir alanda ya da sınır nesnesinin üstündeyse hesaplanmaz. İmleç aynı alanda kaldıkça yeniden aranmaz.
- Hızlı önizleme aramasının bütçesi vardır: bölgenin çevresinde 4000'den çok çizgi parçası varsa yapılmaz; 80 ms'den uzun süren her arama sınırı (komut bitene dek) yarıya indirir. Tıklamada bu sınır yoktur.
- Ada algılama (AD) nokta seçildikten sonra değişirse önizleme de değişir.

### Çizim sırası
- Belgenin çizim sırası `doc.order` dizisidir. Sıra değişiklikleri tek geri alma adımıdır ; değişiklik yoksa adım açılmaz. Geri al / yinele kayıtlı sırayı şimdiki sırayla birleştirir (`mergeOrder`): arada uzak eşten gelen nesneler sıradan düşmez.
- Araç çubuğundaki **Alta / Üste** düğmeleri de artık geri alınabilir.
- **İç nokta önceliklidir:** tık tam sınır çizgisinin üstünde değilse (2 piksel) iç nokta sayılır; ince duvar bandı küçük ölçekte de adasıyla taranır. Bölge bulunamazsa 5 piksel içindeki kapalı nesne seçilir.
- **HPDRAWORDER** (yeni tarama): 0 Yok, 1 En alta, 2 En üste, 3 Sınırın arkasına (varsayılan, AutoCAD gibi), 4 Sınırın önüne. Sınır nesneleri: seçilen kapalı nesneler, ilişki kaydındaki nesneler ve iç nokta bölgesinin kenarına oturan nesneler. Tarama tek geri alma adımında doğru konuma eklenir; yinelemede de aynı konuma döner.

### Paftada tarama
Çekirdek, pafta sekmesinde TARA'yı reddediyordu. `hatch3` komut yönlendirmesi paftada bu aracı başlatır; tarama kâğıt alanı belgesine (`paperDoc`) yazılır. Yönlendirme `HATCHPAPER` iç adıyla önceki `run` zincirinden geçer; eylem kaydedici komutu bu adla kaydeder. GRADIENT aracı doğrudan başlatır.

### MATCHPROP (ÖZELLİK EŞLE) tarama ayarı
- Aktarılanlar: desen adı, tür, ölçek, açı, desen çizgileri, çift tarama, gradyan alanları (ad, açı, kayma, renkler, ton).
- **HPINHERIT** = 0 (varsayılan): hedefin desen orijini korunur; kaynağın desen çizgileri hedef orijinine göre yeniden kurulur. 1: kaynağın orijini de aktarılır.

## Desen kütüphanesi
- Yerleşik VoltCAD desenlerine (hatch2) ek 31 desen: **ANSI33–ANSI36, ANSI38**, **ISO02W100–ISO15W100**, **BRICK, CROSS, DASH, DOTS, EARTH, HEX, INSUL, NET3, SQUARE, TRIANG, AR-SAND, AR-CONC**.
<!-- geliştirici -->- Autodesk `acad.pat` / `acadiso.pat` içeriği kullanılmadı.<!-- /geliştirici --> Desenler geometrik tanımlardan üretilir: ISO 128-20 çizgi tiplerinin öğe dizileri (24 / 12 / 6 çizgi, 3 boşluk, 0,5 nokta; satır aralığı 5 mm), düzgün altıgen ve eşkenar üçgen döşeme, koşu bağı tuğla, sepet örgüsü, ANSI malzeme taramalarının sözlü tarifleri. Ad uyumluluğu için yaygın adlar kullanıldı; aralık ve kesik uzunlukları VoltCAD'e özgüdür. AR-SAND / AR-CONC sabit tohumlu sözde rastgele üretimdir.
- 6'dan fazla kesik öğeli ISO satırları aynı doğruda evre kaydırmalı satırlara bölünür; dışa aktarılan `.PAT` eski AutoCAD sürümlerinde de okunur, görünüm değişmez.
- Kütüphane desenleri DXF'te öntanımlı (76 = 1) yazılır; yüklenen `.PAT` desenleri özel (76 = 2).
- PATSAVE, kullanıcı kütüphanesi boşken yerleşik + kütüphane desenlerini yazar.

- Yerleşik ve kütüphane desenlerinin açıklamaları arayüz dilinde gösterilir (`patternDesc`); palet araması hem Türkçe hem çevrilmiş metinde yapılır, arama kutusunda Enter ilk (ya da adı tam eşleşen) deseni seçer. `.PAT` çıktısındaki açıklamalar Türkçe kalır.

### `.PAT` uyumluluk denetimi (PATLOAD)
Ayrıştırma hataları eskisi gibi. Ek uyarılar: desen adı 31 karakteri, başlık satırı 80 karakteri aşıyor; bir satırda 6'dan fazla kesik öğesi; aynı ad birden çok kez (son tanım geçerli); kesik döngüsü sıfır uzunlukta.

## Sistem değişkenleri
| Ad | Değer | Varsayılan |
|---|---|---|
| HPDRAWORDER | 0–4 (yukarıda) | 3 |
| HPQUICKPREVIEW | 0 kapalı, 1 açık | 1 |
| HPINHERIT | 0 hedef orijini, 1 kaynak orijini | 0 |

## Bütünleştirme notları
- `src/editor.js` dokunulmadı. TARA, `registerAction('hatch')` ile canlı önizlemeli araca geçer. Paftada TARA ve DRAWORDER yönlendirmesi `editor.run` sarmalayıcısıyla yapılır. Çekirdekte iki değişiklikten sonra sarmalayıcı kaldırılabilir: `'hatch'` pafta yasak listesinden, `'draworder'` `BUILTIN_RUN` ve `switch`'ten çıkarılmalı.
- `src/main.js` içindeki `app.drawOrder` başlangıçta geri alınabilir sürümle değiştirilir.

## Sınamalar
`tests/hatch3.test.js`: kütüphanenin ayrıştırılması ve uyarısızlığı, HEX geometrisi (kenar boyu, köşede üç kenar), tuğla ve sepet örgüsü düzeni, ISO bölme denkliği, palet listesi ve küçük resim sınırları, önizleme (adalar, dolu, gradyan, aşırı sık), çizim sırası, TARA aracı akışı (seçenekler, HPDRAWORDER, tek geri alma), hızlı önizleme, DRAWORDER aracı, komut yönlendirmesi, desen uygulama, MATCHPROP orijin davranışı, inceleme modu sınıfları.
