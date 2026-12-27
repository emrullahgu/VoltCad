# Otomatik genel ve acil armatür yerleşimi + EN 50172 belgeleri + TR acil aydınlatma profili (Dalga 3A — lightauto)

Bu birim üç iş yapar:

1. **ARMYERLES**: Seçili odalara genel aydınlatma armatürlerini yerleştirir. Sırayla lümen yöntemi, SHR sınırlı ızgara ve çalışma düzleminde doğrudan hesapla doğrulama yapılır; gerekirse bir sıra ya da sütun eklenir veya çıkarılır.
2. **ACILYERLES**: Kaçış yolları, vurgu noktaları, oda kapıları ve anti-panik alanları için acil armatürleri açgözlü yöntemle yerleştirir. Ardından mevcut EN 1838 denetimini bulgu kalmayana kadar tekrarlar.
3. **ACILBELGE**: EN 50172 belge paketini üretir. Paket armatür listesi, özerklik ve test profili ile test kayıt defterinden oluşan bir PDF'tir. TR yangın yönetmeliği profili ve EN 50172 profili kullanıcı doğrulamalıdır.

> **Sorumluluk.** Tasarım yardımıdır. Binaların Yangından Korunması Hakkında Yönetmelik, itfaiye onayı ve mühendis doğrulaması esastır. Acil aydınlatma hesabı yalnız doğrudan bileşenle yapılır (yansıma 0), bu yüzden sonuç gerçek değerin altında kalır. Gömülü profil değerlerinin hiçbiri doğrulanmamıştır (`kullanici_dogruladi: false`).

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/light/autolayout.js` | ARMYERLES çekirdeği: SHR sınırı, yarım aralık kenar payı, doğrulama (doğrudan + düzgün dolaylı), ±1 sıra/sütun. DOM kullanmaz |
| `src/light/emerg-auto.js` | ACILYERLES çekirdeği: merkez hattı geometrisi, yön değişimleri, aralık tablosu (S, Se, Sa), açgözlü yerleştirme, doğrulama döngüsü |
| `src/light/emerg-doc.js` | EN 50172 belgeleri: profil doğrulama, gerekli özerklik süresi, merkezi akü, test çizelgesi, kayıt defteri, rapor kaynakları |
| `data/regs/emergency/en50172.json` | EN 50172 profili: özerklik, periyodik testler, kayıt defteri alanları, akü katsayıları (kullanıcı doğrulamalı) |
| `data/regs/emergency/tr-yangin.json` | TR yangın yönetmeliği acil aydınlatma profili (kullanıcı doğrulamalı) |
| `forms/emergency/*.vform` | Rapor şablonları: `acil-armatur-listesi`, `acil-ozerklik`, `acil-test-defteri` |
| `src/ext/lightauto.js` | Komutlar, diyaloglar, .vcad kalıcılığı, XDATA alanı `_lauto`, rapor kaynakları (`registerReportSource`) |
| `tests/lightauto.test.js`, `tests/lightauto-ext.test.js` | Saf modül testleri ve sahte ana makineyle eklenti akışı testleri |

Hesap çekirdekleri yeniden yazılmadı, mevcut modüller çağrılır:

| İş | Modül |
|---|---|
| Lümen yöntemi | `src/lighting.js` `lumenCalc` (`src/light/room.js` `lumenFromRoom` üzerinden) |
| Izgara | `src/lighting.js` `gridLayout` |
| UF yaklaşığı | `room.js` `utilisationFactor` |
| Doğrudan bileşen | `src/light/illum.js` |
| Çalışma düzlemi ızgarası | `src/light/calcsurf.js` |
| EN 1838 denetimi | `src/light/emergency.js` (`evalRoute`, `antiPanic`, `emphasisCheck`, `toFindings`) |
| Rapor motoru | `src/reports.js` (`composeBook`, `bookPdf`) |

`reports.js`, `emergency.js` ve paylaşılan sıcak dosyalar değiştirilmedi.

## Komutlar

Menü: `ARMYERLES` **Elektrik → Aydınlatma** altında, `ACILYERLES` ve `ACILBELGE` **Elektrik → Aydınlatma → Acil aydınlatma** altındadır. `ACILTESTKAYIT` yazılarak çalıştırılır. ODA tanımlı değilse ARMYERLES oda yüksekliğini, çalışma düzlemini ve sarkmayı [m] sorar.

| Komut (Türkçe / İngilizce) | İşlev |
|---|---|
| `ARMYERLES`, `ARMYERLEŞ`, `ARMATURYERLES`, `ARMATÜRYERLEŞ` / `LIGHTLAYOUT`, `AUTOLUM` | Seçili kapalı polyline'lara (ODA ile tanımlı ya da değil) otomatik genel aydınlatma yerleşimi uygular |
| `ACILYERLES`, `ACİLYERLEŞ`, `ACILYERLESTIR`, `ACİLYERLEŞTİR` / `EMLAYOUT`, `EMAUTO` | Etiketli kaçış yolu, anti-panik alanı ve vurgu noktaları ile ODA kapılarına otomatik acil armatür yerleşimi uygular |
| `ACILBELGE`, `ACİLBELGE` / `EMDOC`, `EMDOCS` | EN 50172 belge paketi (PDF) üretir; bina kullanımı, test başlangıcı, merkezi akü ve profil doğrulaması burada girilir |
| `ACILTESTKAYIT`, `ACİLTESTKAYIT` / `EMTESTLOG` | Test kayıt defterine sonuç ekler: tarih, test türü, sonuç, yapan, not |

Komutların davranışı:

- **Geri alma.** Yerleştirme tek commit'tir, bir `U` hepsini geri alır. ARMYERLES "önceki otomatik yerleşimi değiştir" seçeneğiyle aynı odadaki eski ARMYERLES armatürlerini ve özet yazısını aynı commit'te siler. Silinen nesneler yalnız `_lauto = 'g'` işaretli olanlardır. Odada kalan başka armatürler ve devre ataması silinen eski armatürler sayılarıyla bildirilir.
- **Etiketler.** Kaçış yolları KACISYOLU, anti-panik alanları ANTIPANIK, vurgu noktaları VURGUNOKTA ile etiketlenir (bkz. `docs/features/emergency.md`).
- **Diyalogsuz çekirdekler.** `cmdLayout(ed, ids, o)` ve `cmdEmergency(ed, o)` komutların diyalog dışı çekirdekleridir; testler ve LISP için kullanılır. `place: true` verilirse çizime yazarlar.

## ARMYERLES — model ve formüller

Hesap sırası:

```text
1) Lümen yöntemi (CIE 40 / CIE 52 tanımı; lighting.js):
     N = Ē · A / (Φ · UF · MF)
   UF verilmezse room.js utilisationFactor yaklaşığı kullanılır: akı paylaşımı + eşdeğer kutuda karşılıklı yansıma.
   UF yerleşime bağlı olduğundan hesap yinelenir (en çok 4 kez, ΔUF < 0,001 olunca durur).
2) Izgara (gridLayout) + SHR sınırı:
     aralık s ≤ SHR_max · hm          hm = H − wp − sarkma
     n ≥ ⌈L / (SHR_max · hm)⌉ (her yönde)
     kenar payı yarım aralık: xᵢ = x₀ + (i + ½) · L / n
3) Doğrulama (çalışma düzlemi):
     EN 12464-1 ızgara kuralı ve 0,5 m kenar bandı (calcsurf.js)
     E(p) = E_doğrudan(p) + E_dolaylı
       E_doğrudan: illum.js
       E_dolaylı:  UF yaklaşığının eşdeğer kutu çözümünden, çalışma düzleminde düzgün kabul edilir
     Em = ortalama,  U0 = Emin / Em   (EN 12464-1:2021 madde 4.3 tanımı)
     Ölçüt: Em ≥ Ē_hedef ve U0 ≥ U0_min
4) Düzeltme:
     - Ölçüt sağlanmazsa her adımda "+1 sütun" ve "+1 sıra" adayları denenir. Ölçütü sağlayan en az armatürlü aday
       seçilir; sağlayan aday yoksa ölçüte en çok yaklaşan seçilir. En çok 8 adım atılır.
     - Ölçüt ilk denemede sağlanmışsa bir kez "−1 sütun / −1 sıra" denenir. SHR ve ölçüt korunursa kabul edilir.
```

Çıktı ayrıntıları:

- **Oda yönü.** Döndürülmüş odalarda ızgara en uzun kenara paralel kurulur. Oda bu kenara göre döndürülür, yerleşim yapılır ve noktalar geri döndürülür. Armatür eklemesinin `rotation` değeri bu açıdır.
- **Armatür nesnesi.** Her armatür bir INSERT'tir: `VC_ARMATUR_PANEL` (ya da seçilen sembol), `E-AYDINLATMA` katmanı. Nesne şu alanları taşır:
  - `_illum.z`: montaj kotu, zF + H − sarkma.
  - `_illum.t`: gerçek fotometri tipi seçildiyse tip kodu.
  - `_lauto: 'g'`.
- **Özet yazısı.** Oda ağırlık merkezine `E-HESAP` katmanında MTEXT yazılır: Em, U0, UF, MF, SHR ve W/m².

Kabuller ve sınırlar:

- **SHR_max.** Armatür üreticisinin değeridir. Varsayılan 1,5 proje kabulüdür.
- **Dolaylı bileşen.** Eşdeğer dikdörtgen kutu yaklaşığıdır. Engeller ve oda biçimi yok sayılır ve dolaylı bileşen düzgün kabul edilir. Üretici UF tablosu ya da RADYOZITE sonucu önceliklidir; UF elle girilebilir.
- **Izgara sınırı.** Izgara sınır kutusunda kurulur. Dikdörtgen olmayan odada kutu dışındaki noktalar atılır ve N'nin altına düşülürse sıra eklenir.
- **Örnek tip.** Fotometri yüklenmemişse kurgusal örnek tip `GENEL-ORNEK` kullanılır: Lambert dağılımı, Φ = 4000 lm. Bu tip gerçek ürün verisi değildir ve uyarı verir.

## ACILYERLES — açgözlü yerleştirme

EN 1838 bir yerleşim yöntemi tanımlamaz. Aşağıdaki yordam VoltCAD'in kendisinindir:

```text
1) Zorunlu noktalar (EN 1838:2013 madde 4.1, vurgu noktaları):
     - VURGUNOKTA noktaları: çıkış, merdiven, kot farkı, kesişim, yangın ekipmanı, ilk yardım, alarm butonu …
     - Kaçış yolu iç köşelerinde dönüş açısı ≥ 30° olan yön değişimleri
     - Kaçış yoluna ≤ 3 m uzaklıktaki ODA kapıları (kapı orta noktası; "çıkış")
     - İsteğe bağlı: yol uçları
   Bir noktaya yatayda ≤ 2 m (vurgu.mesafe_max_m) uzaklıkta armatür yoksa yeni armatür konur:
     - nokta merkez hattına ≤ 2 m ise merkez hattındaki izdüşümüne,
     - değilse noktanın kendisine.
2) Aralık tablosu (ikili arama; ölçüt evalRoute'un tüm denetimleri, madde 4.2):
     S   düz yolda armatürler arası en büyük aralık: 0, S, 2S, 3S, 4S dizilimi; tüm yol denetlenir
     Se  yol ucundan ilk armatüre en büyük uzaklık: uç parçası [0, Se]; armatürler Se, Se+S, Se+2S'de
     Sa  anti-panik kare ızgara aralığı (madde 4.3): 3×3 armatürün orta hücresi
   Hesap yol genişliği başına bir kez yapılır; aynı tip, aynı montaj yüksekliği ve MF kullanılır.
3) Doldurma:
     - Yol üzerindeki mevcut ve konmuş armatürlerin merkez hattı izdüşümleri sıralanır.
     - 0,98·S'den büyük boşluklar eşit bölünür.
     - Uçta 0,98·Se aşılıyorsa armatür eklenir; uçtan tam Se'deki en dış armatürün gerekçesi "Yol ucu (Se)",
       ona kadar eşit aralıklı dolgu armatürlerininki "Aralık (S)" olur.
     - Anti-panik alanında 0,98·Sa aralıklı, yarım aralık kenar paylı kare ızgara kurulur.
4) Doğrulama döngüsü (emergency.js):
     - evalRoute, antiPanic ve emphasisCheck çalıştırılır; toFindings'ten hata/uyarı bulgusu kaldıkça devam edilir.
     - Her turda başarısız denetimin en kötü noktasına bir armatür eklenir:
         · dar yolda (≤ 2 m) merkez hattı izdüşümüne,
         · geniş yolda şerit merkezindeki noktaya,
         · alan ve vurgu noktasında noktanın kendisine.
     - Aynı noktaya ikinci armatür konmaz (0,05 m). Nokta doluysa çevresindeki ofsetli konumlar denenir:
         · dar yolda merkez hattı boyunca ±0,5 m ve ±1 m,
         · alan, geniş yol ve vurgu noktasında 0,5 m / 1 m yarıçaplı 8 yön (vurguda ≤ mesafe_max_m, alanda alan içi).
       Böylece tek armatürün yetmediği bir vurgu noktası iki armatürle karşılanabilir. En çok 80 tur.
```

Armatür nesnesi: `VC_ACIL_AYD` INSERT, `E-ACIL` katmanı, döndürme en yakın yol parçasına paralel. Nesne şu alanları taşır:

- `_acil = {k:'lum', ad: gerekçe}`: gerekçe, ör. "K1: yön değişimi 90°" ya da "Aralık (S)".
- `_illum.z`: montaj yüksekliği. Boşsa ACILTIP'teki Hm kullanılır.
- `_illum.t`: gerçek tip seçildiyse tip kodu.
- `_lauto: 'e'`.

Yerleştirmeden sonra `ACILDENETIM` çekirdeği (`ext/emergency.js analyze`) çizimdeki tüm acil armatürlerle yeniden çalıştırılır. Kabul ölçütü olarak hata/uyarı sayısı 0 olmalıdır. Mevcut acil armatürler hesaba katılır ama taşınmaz. Aynı komut ikinci kez çalıştırıldığında yeterli yerleşim varsa armatür eklenmez.

Sınırlar:

- **Zayıf armatür.** En küçük aralıkta (0,5 m) bile ölçütü sağlamıyorsa `weak` işareti konur. Döngü sınırda durur ve kalan bulgular raporlanır.
- **Duvar engeli.** Görüş hattı ve duvar engeli hesaba katılmaz (EN 1838 hesabı gibi). İşaret kapsamı ayrıca ISARETKONTROL ile denetlenir.
- **Kamaşma.** Kamaşma sınırı yerleşimi değiştirmez; ACILDENETIM raporunda görünür.

## ACILBELGE — EN 50172 belgeleri ve TR profili

### Gerekli özerklik süresi

```text
t_gerekli = max( EN 1838 genel.sure_min_dk,
                 EN 50172 profili varsayılan süre,
                 EN 50172 profili kullanım süresi,
                 TR profili sure_min_dk,
                 TR profili kullanım süresi )
```

Değeri `null` olan satırlar atlanır. Hangi kaynağın belirlediği ve doğrulanıp doğrulanmadığı raporda yazılır.

### Merkezi akü

EN 50171 merkezi güç kaynağı için bağıntı VoltCAD'in kendi ifadesidir:

```text
C [Ah] = Σ P · t / (U · η · DoD) · k_yaşlanma
```

- ΣP = armatür sayısı × armatür başına acil güç (diyalogdan girilir).
- η = 0,9, DoD = 0,8 ve k_yaşlanma = 1,25 proje kabulüdür. Akü üreticisinin verisiyle değiştirilmelidir.
- Armatür başına güç, akü gerilimi ya da çizimde acil armatür yoksa kapasite yazılmaz; pencere ve belge eksik girdiyi söyler.

### Test çizelgesi

Testler EN 50172 madde 7'ye göre üretilir; madde numaraları doğrulanmalıdır:

| Test | Kapsam ve sıklık |
|---|---|
| Günlük gösterge denetimi | Yalnız merkezi sistemde; tek satır "her gün" |
| Aylık işlev testi | Kısa süreli |
| Yıllık tam süre testi | Anma süresi boyunca; yıllık testin olduğu ay aylık test ayrıca yazılmaz |

Ay sonu taşmasında ayın son günü kullanılır (31 Ocak + 1 ay = 28 Şubat).

### Kayıt defteri

ACILTESTKAYIT kayıtları, aynı türdeki ve ±15 gün içindeki planlı teste yazılır. Eşleşmeyen kayıt (arıza, devreye alma) ayrı satır olur.

### Profil verisi

Her iki JSON dosyası da `{surum, kaynak_madde, kullanici_dogruladi}` taşır. Her değer satırı da `kaynak_madde` ve `kullanici_dogruladi` taşır.

- **Doğrulama işareti.** Kullanıcı ACILBELGE'de "lisanslı nüshadan doğruladım" işaretini koyabilir; bu işaret profil ile tüm satırlara uygulanır.
- **Kendi profili.** Kullanıcı kendi JSON dosyasını yükleyebilir; dosya şemaya göre doğrulanır. Profil `.vcad`'de saklanır.
- **Rapordaki durum.** Doğrulanmamış satırlar raporda "HAYIR — doğrulanmalı" olarak yazılır.
- **TR profili ve EN 1838.** TR profili EN 1838 tablosunun yerine geçmez; ikisinin büyük (güvenli yöndeki) değeri kullanılır.
- **Madde numaraları.** Binaların Yangından Korunması Hakkında Yönetmelik madde numaraları doğrulanmamıştır; değişikliklerle numaralar kaymış olabilir.

### Rapor kaynakları ve şablonlar

<!-- geliştirici -->Rapor kaynakları `registerReportSource` ile eklenir; `reports.js` düzenlenmedi:<!-- /geliştirici -->

| Kaynak | İçerik | Şablon |
|---|---|---|
| `acil_armaturler` | No, tanım, tip, işletme, besleme, Φ_acil, süre, süre denetimi, x/y/z, gerekçe | `acil-armatur-listesi` |
| `acil_ozerklik` | Özerklik kaynakları, test aralıkları, TR profili değerleri, kayıt defteri alanları, merkezi akü | `acil-ozerklik` |
| `acil_test_defteri` | Planlı test, yapıldığı tarih, sonuç, yapan, not, imza, kaynak madde | `acil-test-defteri` |

- **PDF.** ACILBELGE "PDF oluştur" düğmesi bu üç şablonla gezinmeli bir PDF kitabı üretir (yer imleri; armatür listesi tip başına gruplu).
- **Rapor yöneticisi.** "Rapor yöneticisine ekle" düğmesi şablonları proje şablonu olarak RAPORLAR'a kopyalar. Böylece XLSX/CSV ve pafta çıktıları da alınır. Yerleşik `forms/*.vform` kümesi değişmez; şablonlar alt klasörde (`forms/emergency/`) tutulur.

## Kalıcılık

| Veri | Nerede saklanır |
|---|---|
| Belge ayarları (ARMYERLES / ACILYERLES / ACILBELGE parametreleri), test kayıtları, kullanıcı profilleri | `.vcad` belge verisi (`registerNativeHook('lightauto')`); değişiklik yoksa yazılmaz |
| Nesne alanları `_acil`, `_illum`, `_lauto` | DXF 2004'te VOLTCAD XDATA'sı (`registerXdataField`) |
| Acil tip verisi (Φ_acil, BLF, süre) ve EN 1838 tablosu | `emergency` birimi (ACILTIP, ACILKURAL) |

## Testler (kabul ölçütleri)

`tests/lightauto.test.js` şu kabul ölçütlerini sınar:

- **Ofis yerleşimi.** 10 × 8 m ofiste 500 lx hedefinde (Φ = 3000 / 4000 / 5000 lm) hesaplanan Em ≥ 500 lx ve U0 ≥ 0,6. Lümen N'si `lumenFromRoom` ile aynıdır. Doğrulama değerleri illum.js ile bağımsız olarak yeniden hesaplanır.
- **Düzeltme adımları.** UF fazla verilince yalnız "+1" adımları atılır ve ölçüt sağlanır; az verilince en çok bir "−1" adımı atılır.
- **Aralık tablosu.** S'nin %99'unda evalRoute geçer, %105'inde kalır.
- **Kaçış yolu yerleşimi.** Köşeli kaçış yolu, 3 m geniş yol, yangın ekipmanı, alarm butonu, çıkış ve anti-panik alanında otomatik yerleşimden sonra emergency.js ile bağımsız denetimde **EN 1838 bulgusu 0** çıkar. Mevcut armatürlerle ikinci çalıştırmada ek armatür konmaz.
- **Belge PDF'i.** PDF'te "ACİL ARMATÜR LİSTESİ" ve "ACİL AYDINLATMA TEST KAYIT DEFTERİ" yer imleri bulunur ve sayfa sayısı tutarlıdır.

`tests/lightauto-ext.test.js` eklenti akışını sınar:

- **Geri alma.** Yerleştirme tek geri alma adımıdır.
- **Yeniden yerleşim.** Önceki otomatik armatürler silinir.
- **Döndürülmüş oda.** Izgara oda kenarlarına paralel kurulur.
- **Denetim sonucu.** ACILYERLES sonrası ACILDENETIM hata/uyarı sayısı 0'dır.
- **Oda kapıları.** ODA kapısı çıkış noktası olarak eklenir.
- **Kalıcılık.** `.vcad` gidiş-dönüşü korunur.
- **Belge paketi.** ACILBELGE PDF'i üretilir; merkezi akü ve günlük denetim satırları bulunur.

## Hukuki notlar

- **Standartlar.** EN 1838, EN 50172, EN 50171 ve EN 12464-1 telifli metinlerdir. Bu birim yalnız madde numaralarını, sayısal sınırları ve VoltCAD ekibinin kendi sözleriyle yazılmış notları içerir.
- **Yönetmelik.** Yönetmelik metni aktarılmamıştır.
- **Örnek veriler.** Örnek armatürler (`GENEL-ORNEK`, `ACIL-ORNEK`) kurgusaldır ve böyle işaretlenmiştir. Gerçek fotometri FOTOMETRİ komutuyla kullanıcı tarafından yüklenir.
