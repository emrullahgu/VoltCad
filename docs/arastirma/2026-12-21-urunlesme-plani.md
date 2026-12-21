# VoltCAD Ürünleşme Planı: AutoCAD eşliği ve ticari sürüm

*Hazırlanış: 2026-12-21. Kod `dalga-4` çalışma ağacından salt okunur incelendi; satır numaraları bu tarihe göredir ve aynı ağaçta başka bir oturum çalıştığı için kayabilir. Fiyat, mevzuat ve rakip bilgileri 2026-12-21'de web aramasıyla toplandı. Bu belge hukuki ya da mali görüş değildir: **[AVUKAT]** ve **[MALİ MÜŞAVİR]** işaretli maddeler uzmana sorulmalıdır.*

**Efor birimi:** iş günü (g), yapay zekâ destekli tek deneyimli geliştirici için. **Takvim:** işler paralel yapay zekâ ajanlarıyla yürüdüğü için darboğaz bilgisayar süresi değil, haftalık kullanım kotasıdır. Gözlenen hız, bir haftalık kotada ≈ 140–150 plan günü (Dalga 4A + 4B). Dalga 4'ün kalanı ≈ 331 g.

---

## 1. Özet

### 1.1 Sahibin istediği

1. VoltCAD, AutoCAD kullanıcısının alışkanlıklarını bozmadan çalışsın. MVP sırası:
   1. komut satırı ve çizim yardımcıları,
   2. AutoCAD ile kayıpsız gidiş-dönüş (Excel/OLE nesnelerinin "boş gelmesi" sorunu dahil),
   3. seçim, düzenleme ve MA,
   4. plot ve tarama,
   5. arayüz ve paneller,
   6. ticari altyapı (hesap, lisans, ödeme, demo, web görüntüleyici),
   7. güvenlik sertleştirme,
   8. PR özellikleri.
2. Ücretli abonelikle satılsın: ücretsiz web görüntüleyici, demo, premium; fiyat rakiplerin yaklaşık yarısı.
3. Arayüz "korunsun", paletler AutoCAD gibi taşınabilir olsun, sağ panel yeniden tasarlansın, yeni logo kullanılsın.

### 1.2 En önemli 5 sonuç

1. **GPL-3 lisansı "arayüz koruma"yı istemcide imkânsız kılar; bunu baştan kabul etmek gerekir.** VoltCAD `GPL-3.0-or-later` ve DWG okuma/yazma GPL-3 lisanslı LibreDWG'ye dayanıyor. Satış serbest, ama her alıcı kaynak koda erişir, yazılımı değiştirip yeniden dağıtabilir ve istemcideki lisans denetimini yasal olarak silebilir (GPL-3 §3 gereği bu denetim "etkili teknolojik önlem" sayılmaz). Gizleme (obfuscation) de çözüm değil, çünkü kaynak "değiştirme için tercih edilen biçim" olmak zorunda. Sonuç: **gerçek koruma yalnız sunucuda zorlanan hizmetlerde, resmî imzalı yapılarda ve "VoltCAD" markasında olabilir.** İstemcideki "Pro" kilidi dürüst kullanıcıya hatırlatma düzeyinde kalır. Tam tescilliye geçiş (LibreDWG'nin ODA ile değiştirilmesi) mümkün ama pahalı ve eski GPL sürümler sonsuza dek çatallanabilir kalır; şimdilik önerilmez.
2. **AutoCAD eşliğindeki asıl açık, "küçük ama her dakika hissedilen" farklar.** Komut kapsamı geniş (≈ 416 eklenti komutu), ama: komut satırına "L" yazıp Space'e basınca komut çalışmıyor; komut satırı odaktayken F3/F8/F10/F12 ölü; `LA`, `PAN`, `PROPERTIES`, `SAVEAS` etkileşimli komut olarak yok; düz tıklama seçimi siliyor (PICKADD=0 gibi); `Z ↵ E ↵` yazan kullanıcının ikinci "E"si ERASE olup seçili nesneleri siliyor. Bunlar 1–2 haftalık iş ve en görünür farkları kaldırıyor.
3. **"Excel boş geliyor" sorununun kök nedeni kesin olarak bulundu.** OLE2FRAME hiçbir yolda çizilmiyor (`src/geometry.js`'te karşılığı yok) ve DWG'den açılan dosyada kayıtta **sessizce siliniyor** (`src/dxf2004.js:438` `return`). libredwg-web verinin kendisini zaten veriyor. Hızlı düzeltme ≈ 1 hafta; kalıcı çözüm "kaynak belge + yama" kayıt mimarisi (DXF ≈ 18 g, DWG yerinde düzenleme ≈ 35 g).
4. **Toplam efor ve takvim.** Ticari 1.0 sürümü için önerilen kapsam ≈ **690 g**: 8 yeni ürünleşme aşaması (Ü1–Ü8A, ≈ 626 g) ve Dalga 4'ün ürüne doğrudan yarayan ≈ 61 g'lik çekirdeği. Kota hızıyla ≈ 6 hafta kod, 1 hafta tampon: **kod tamamlanma ≈ 2027-02-07, kapalı beta ≈ 2027-02-08, ticari 1.0 gerçekçi hedef 2027-03-01 – 2027-03-15.** Dalga 4'ün ≈ 270 g'lik kısmı (yol aydınlatması devamı, gün ışığı, ortak çalışma, mağaza, render, kesin B-rep) satış sonrasına ertelenmeli.
5. **Kod dışı işler takvimi belirleyebilir, bugün başlamalı.** Şirket/vergi kaydı, kod imzalama sertifikası (Windows ve Apple), iyzico/Paddle başvuruları, TÜRKPATENT marka başvurusu, KVKK ve mesafeli satış metinleri için avukat. Bunlar paralel yürür ama bitmeden para alınamaz. Ayrıca güvenlikte 3 yüksek bulgu (Y-1, Y-2, Y-3) yalnız ≈ 3,5 g; sahibin sırasında 7. aşamada olsa da **ilk haftaya çekilmesi** önerilir.

---

## 2. Ticari model

### 2.1 Önerilen lisans modeli: GPL'de kal + sunucu tarafı premium (Ardour/Krita + SaaS)

| Seçenek | Ne demek | Koruma gücü | Maliyet ve risk | Öneri |
|---|---|---|---|---|
| (a) GPL'de kal; imzalı resmî yapı, güncelleme, destek sat | İstemci açık kalır; abonelik hizmet karşılığıdır | Zayıf (istemci); marka ve güven güçlü | Düşük | **Evet** |
| (d) Sunucu tarafı premium | Bulut depo, paylaşım, sunucuda dönüştürme, yapay zekâ kotası, katalog/fiyat/TEDAŞ veri akışı, ekip yönetimi | **Güçlü**: yetki sunucuda zorlanır, istemci yamalanarak aşılamaz | Orta (arka uç gerekir) | **Evet, (a) ile birlikte** |
| (b) Açık çekirdek + tescilli modül | Çekirdeğe kendi kodunuz için §7 eklenti istisnası (QCAD modeli) | Orta | LibreDWG bugün aynı paket içinde, Worker + `postMessage` ile sıkı veri alışverişi yapıyor: gri alan. Önce LibreDWG ayrı süreçli GPL dönüştürücüye taşınmalı **[AVUKAT]** | Hazırlık yap, sonra karar ver |
| (c) Tam tescilli | LibreDWG, yazma çatalı (`public/wasm/libredwg-write.*`, `tools/libredwg-web-build/`) ve `samples/` kaldırılır; ODA Drawings SDK lisanslanır | Güçlü | ODA üyelik ücreti, DWG katmanının yeniden yazımı; eski GPL sürümler çatallanabilir kalır (Aseprite/LibreSprite örneği) | Şimdilik hayır |

İnsan telif sahibi tek kişi (747 commit), geri kalanlar yapay zekâ destekli commit'ler. Bu, ileride yeniden lisanslamayı mümkün kılar; ancak yapay zekâ çıktısının FSEK açısından korunup korunmadığı belirsiz **[AVUKAT]**.

**Düzeltilmesi gereken iç ifade:** Dalga 4 planı §5'teki "Lisans anahtarı ya da DRM GPL-3 §3 ruhuna ters düşer, eklenmez" ifadesi yanlış. GPL lisans denetimini yasaklamaz; yalnız denetimin atlatılması yasal yoldan engellenemez.

### 2.2 Kademeler

| Kademe | Ne verilir | Nasıl zorlanır |
|---|---|---|
| **Ücretsiz web görüntüleyici** | DWG/DXF/PDF açma, katman, ölçüm, pafta, yazdırma/PDF; kayıt ve düzenleme yok | Ayrı derleme (Dalga 4C `inceleme-modu` birimi temel alınır), ayrı alan adında barındırılır |
| **Deneme (demo)** | Pro'nun tamamı, 30 gün, kart istenmez, bir kez 14 gün uzatılır | Hesapla bağlı sunucu yetki belirteci; sunucu hizmetleri süre sonunda kapanır. Masaüstü istemci GPL olduğu için deneme sonrası da çalışır; bu kabul edilir. |
| **Standard** (LT dengi) | 2B çizim, DXF/DWG kayıt, PDF/PUBLISH, LISP/SCR, imzalı resmî yapı, otomatik güncelleme, e-posta desteği, bulut depo (sınırlı) | Güncelleme kanalı ve bulut sunucuda; özellik bayrakları arayüzde |
| **Pro / Electrical** | Standard + elektrik hesap ve rapor modülleri, TEDAŞ/standart şablon paketleri, katalog ve fiyat veri akışı, yapay zekâ kotası, öncelikli destek | Veri paketleri ve kota sunucuda; hesap modülleri istemcide "Pro" rozetli (dürüstlük düzeyi) |
| **Team** (≥ 3 koltuk) | Koltuk başına Pro, merkezi koltuk yönetimi, toplu fatura, ortak bulut alanı | Sunucuda |
| **Eğitim** | Pro, 1 yıl, yenilenebilir, çıktıda "Eğitim sürümü" filigranı, `.edu.tr` doğrulaması | Sunucuda |

**"Koruma" ne olacak, ne olmayacak:**

| Olacak | Olmayacak |
|---|---|
| Hesap girişi (OIDC/OAuth, PKCE, sistem tarayıcısı; MFA) | İstemci kodunu gizleme (obfuscation) |
| Sunucunun Ed25519 ile imzaladığı kısa ömürlü yetki belirteci: kullanıcı, plan, özellikler, cihaz özeti, `exp`, `kid`. İstemcide mevcut `src/store/trust.js` ile doğrulanır. Masaüstünde 7–30 gün çevrimdışı tolerans | "Kopyalanamaz", "tersine mühendislik yasak" türü EULA maddeleri (GPL §10/§12 ihlali, dağıtım hakkı düşer) |
| Özellik bayrakları ve "Pro" rozetleri | Ücreti "yazılımı kullanma hakkı bedeli" olarak tanımlama |
| Resmî imzalı yapılar: Windows Authenticode (Azure Trusted Signing), macOS Developer ID + noter onayı | "Lisans dosyasını kaldırmak yasa dışıdır" türü ifadeler |
| Marka tescili (TÜRKPATENT sınıf 9 ve 42) ve GPL §7(e)/(c) dayanaklı marka politikası: çatallar "VoltCAD" adını ve logosunu kullanamaz, "değiştirildi" diye işaretlenir | Abonelik bitince eski kopyaların GPL haklarını geri alma |
| Hakkında penceresinde sürüm etiketli kaynak kodu bağlantısı; kökte NOTICE/THIRD_PARTY dosyası (web sürümü de "conveying" sayılır) | |

### 2.3 Fiyat tablosu (rakiplerin yaklaşık yarısı)

Rakip referansları (erişim 2026-12-21; Autodesk TR sayfaları HTTP 403 verdiği için TL rakamları arama özetinden, **sepette teyit edilmeli**; kur 1 USD ≈ 51,2 TL, 14.12.2026):

| Ürün | Türkiye (KDV dahil) | Uluslararası | Model | Kaynak |
|---|---|---|---|---|
| AutoCAD (Electrical araç seti dahil) | 12.768 TL/ay, 97.710 TL/yıl | $2.095/yıl | Abonelik | autodesk.com/tr/compare/autocad-vs-autocad-lt |
| AutoCAD LT | 3.342 TL/ay, 26.754 TL/yıl | $70/ay, $540/yıl | Abonelik | aynı; autodesk.com/small-business/plans-pricing |
| BricsCAD | — | Lite $314, Pro $711, BIM $1.060 (/yıl veya kalıcı; sürüm belirsiz) | Abonelik / kalıcı | bricsys.com |
| ZWCAD 2026 | — | Std $899, Pro $1.399 (kalıcı) | Kalıcı | zwsoft.com/tr/product/zwcad/pricing |
| DraftSight | — | Pro $299/yıl, Premium $599/yıl | Abonelik | draftsight.com |
| nanoCAD 26 | — | Platform $289/yıl, Pro $459/yıl | Abonelik | nanocad.com |
| DIALux evo | — | Pro €329,99/yıl; ücretsizde yalnız üye üretici armatürü | Freemium | dialux.com/en-GB/pricing |
| EPLAN P8 | — | Herkese açık fiyat yok | Abonelik | eplan.com |

Önerilen VoltCAD fiyatları (TL'ler %20 KDV dahil, USD'ler vergi hariç; yıllık ≈ 7,7–8 aylık, Autodesk'in %33 yıllık indirimiyle aynı oran):

| Kademe | TL/ay | TL/yıl | USD/ay | USD/yıl | Referans |
|---|---|---|---|---|---|
| Ücretsiz web görüntüleyici | 0 | 0 | 0 | 0 | Autodesk Viewer, DWG TrueView |
| Standard | **1.649** | **12.999** | $34,99 | $269 | AutoCAD LT'nin yarısı |
| Pro / Electrical | **6.399** | **48.999** | $129 | $1.049 | AutoCAD + Electrical'ın yarısı |
| Team (koltuk başına, en az 3) | **5.499** | **41.999** | $109 | $899 | Pro'dan %15 düşük |
| Eğitim | 0 | 0 (1 yıl) | 0 | 0 | Autodesk ve DIALux öğrenci lisansı |
| Deneme | 30 gün + 14 gün | | | | Autodesk 15 gün |

Uyarılar:
- Pro'nun $1.049/yıl fiyatı BricsCAD Pro'nun ($711) üstünde. Yeni bir ürün için yüksek kalabilir. Öneri: ilk 12 ay **%40 kurucu müşteri indirimi** (≈ 29.399 TL/yıl, ≈ $629/yıl).
- Rakiplerin çoğu kalıcı lisans satıyor. Talep görülürse nanoCAD gibi "3 yıl ödeyene kalıcı" eklenebilir.
- TL listesi her çeyrekte ya da USD/TRY %10'dan fazla oynadığında gözden geçirilmeli.
- GPL nedeniyle fiyat, yazılımın kendisinin değil hizmetin (imzalı yapı, güncelleme, bulut, veri, destek, fatura) karşılığıdır. Satış metinleri buna göre yazılmalı.

### 2.4 Ödeme altyapısı

| Sağlayıcı | Kullanım | Ücret | Not |
|---|---|---|---|
| **iyzico** (öneri, TR) | TL, yerli kart, 3D Secure | %4,29 + 0,25 TL | MoR değil: KDV ve e-Arşiv/e-Fatura VoltCAD'in şirketinde. Abonelik ürünü ücreti doğrulanmalı |
| PayTR (yedek, TR) | TL | ≈ %2,19'dan (üçüncü taraf bilgisi) | Yazılı teklif alınmalı |
| **Paddle** (öneri, yurt dışı) | USD/EUR | %5 + 50¢ | Kayıtlı satıcı (MoR): AB KDV'si ve ABD satış vergisi Paddle'da. Türkiye'ye ödeme aktarımı doğrulanmalı |
| Stripe | Hayır | — | Türkiye listede yok; yalnız yurt dışı şirketle |
| Lemon Squeezy | Hayır | — | Yeni kayıt almıyor, 31.03.2027'de kapanıyor |

Teknik gereksinimler: barındırılan ödeme sayfası (kart verisi sunucumuza gelmez, PCI DSS SAQ-A), webhook'larda ham gövde üzerinden HMAC imza doğrulaması, olay kimliğiyle tekrar koruması, durumu sağlayıcı API'sinden yeniden okuma.

### 2.5 Türkiye'de yasal yükümlülükler

| Konu | Yükümlülük | Uygulama |
|---|---|---|
| Mesafeli Sözleşmeler Yönetmeliği (RG 29188) | Ön bilgilendirme formu, mesafeli satış sözleşmesi, kalıcı veri saklayıcısıyla teslim | Ödeme akışında iki metin ve e-posta ile PDF |
| Cayma hakkı (md. 15) | Anında ifa edilen dijital hizmette istisna | Ödeme ekranında açık onay kutusu. 2022 değişikliğinin güncel metni **[AVUKAT]**. Şirket alıcı tüketici sayılmayabilir (B2B) |
| Abonelik Sözleşmeleri Yönetmeliği | md. 13: belirli süreli aboneliğe otomatik uzatma konamaz; md. 22: her an cezasız fesih; md. 23: fesih kuruluş yolundan zor olamaz; md. 24: 7 gün | Yıllık plan ya yenilemeden önce onay alır ya da "belirsiz süreli, yıllık faturalanan" kurgulanır **[AVUKAT]**; hesap sayfasında "Aboneliği iptal et" düğmesi; kısmi iade politikası |
| 6563 Elektronik Ticaret Kanunu | ETBİS kaydı, künye, ticari ileti onayı ve İYS | Site altbilgisi, kayıt formunda ayrı onay |
| e-Fatura / e-Arşiv (VUK 509) | İnternet satışında eşik ve 2026 durumu çelişkili **[MALİ MÜŞAVİR]** | Baştan e-Arşiv entegratörü (iyzico ile uyumlu) |
| KDV | %20; yurt dışına hizmet ihracatı istisnası (KDVK 11/1-a) **[MALİ MÜŞAVİR]** | Şahıs mı şirket mi kararı |
| Ödeme | 6493 sayılı kanuna göre lisanslı ödeme kuruluşu | iyzico/PayTR |
| KVKK (6698) | Aydınlatma metni, açık rıza ayrımı, çerez paneli, yurt dışına aktarım (md. 9, 2024 değişikliği: bulut, ödeme, yapay zekâ sağlayıcısı) | Standart sözleşme ve Kurul bildirimi **[AVUKAT]**; saklama-imha politikası; vclock dosyasının kullanıcı/makine adı yazdığı belirtilmeli |
| VERBİS | 50 çalışan ve 100 milyon TL bilanço altında büyük olasılıkla muaf | Yıllık izlenir |
| Marka | TÜRKPATENT sınıf 9, 42 (gerekirse 41) | Benzer marka araştırması **[AVUKAT]** |
| Hizmet koşulları | GPL ile çelişmemeli: koşullar hizmeti, GPL yazılımı düzenler | **[AVUKAT]** |

---

## 3. Boşluk analizi

Durum: **var** / **kısmi** / **yok**. Öncelik: MVP / yüksek / orta / düşük. Kanıt kısaltılmıştır. Tablolarda yalnız eksiği olan ya da plan için önemli maddeler var; ayrıntılı kanıtlar inceleme notlarındadır.

### 3.1 Komut satırı ve klavye (≈ 62 g; 20 g'si komut seçenek eşdeğerliği)

| Gereksinim | Durum | Eksik | Efor | Öncelik |
|---|---|---|---|---|
| Space = Enter (yazılan komutu çalıştırır) | kısmi | Kutu doluyken Space boşluk ekliyor (`main.js:363`); yalnız metin istemlerinde boşluğa izin verilmeli | 1 | MVP |
| Boşta Space/Enter son komutu tekrarlar | kısmi | ERASE/U tekrarlanmıyor, ESC `lastCommand`'ı bozuyor, betik komutları kaydedilmiyor (`editor.js:780`) | 0,5 | MVP |
| Seçim boşken Enter komutu bitirir | var | Küçük davranış farkı | 0,25 | orta |
| Sağ tık özelleştirme (SHORTCUTMENU) ve bağlam menüleri | yok | Sysvar, Seçenekler bölümü, boşta/seçimde/komutta menüler (`editor.js:138`) | 3 | MVP |
| `LA`, `PAN` (büyük harf), `PR`, `OP`, `ZOOM` seçenekleri, `NEW/OPEN/SAVE/SAVEAS/QSAVE/CLOSE`, acad.pgp tam tablo (~250) | kısmi | `LA` "Bilinmeyen komut" (`editor.js:710`); `PAN` büyük harfle çalışmıyor (`editor.js:565`); `Z` seçeneksiz kapsam yapıyor | 4 | MVP |
| ALIASEDIT / acad.pgp içe-dışa aktarma, REINIT | kısmi | Yerleşik tablo görünmüyor, takma adlar otomatik tamamlamada yok | 1,5 | MVP |
| Otomatik tamamlama | kısmi | ≈ 416 eklenti komutu, sysvar ve takma ad listede yok; orta-dize araması yok (`main.js:324-358`); dokunmatik paletteki puanlayıcı bağlanmalı | 2 | MVP |
| AutoCorrect (yazım hatası önerisi) | yok | Damerau-Levenshtein, "Bunu mu demek istediniz" | 1,5 | yüksek |
| Komut geçmişi (oklar) | kısmi | Tuval odağında yok; araç çubuğu komutları kaydedilmiyor | 1 | MVP |
| F2 metin penceresi ve son 3 satır günlüğü | yok | İletiler toast olarak kayboluyor (`main.js:150-151`); LIST/DIST sonucu kalmıyor | 3 | MVP |
| Tıklanabilir seçenekler `[Close/Undo]` | kısmi | Yalnız dokunmatikte çip; masaüstünde düz metin, AutoCAD biçiminden farklı (`editor.js:1035`) | 6 | MVP |
| F tuşları komut satırı odaktayken | kısmi | `typing()` erken dönüyor (`main.js:387-389`) | 0,5 | MVP |
| DYN: düzenlenebilir uzunluk/açı alanları, Tab | kısmi/yok | Yalnız ipucu kutusu (`editor.js:941-953`) | 7,5 | MVP |
| `#x,y` ve DYN'de göreli `x,y`, açı kilidi `<45` | yok | AutoCAD alışkanlığıyla yazılan koordinat yanlış yere gidiyor | 1,5 | MVP |
| Esc her durumda temiz duruma döner | kısmi | Panel odağında çalışmıyor; PLINE'da Esc çizileni siliyor; betik kesilemiyor | 1,5 | MVP |
| Önekler ve şeffaf komutlar (`_LINE`, `'Z`, `'CAL`) | yok | Komut içinde komut adı yazmak etkin komutu iptal ediyor (`editor.js:792`) | 2,5 (+ 3 komut yığını) | MVP |
| Sysvar adını doğrudan yazma | kısmi | Genel yedek yol yok; DYNMODE, POLARANG… yok | 1,5 | yüksek |
| Seçim istemi anahtar sözcükleri (W/C/F/ALL/P/L/R/A/U) | yok | Yalnız betik motorunda (`cmdengine.js:109-131`) | 2 | MVP |
| Komut seçenek eşdeğerliği (en sık ~40 komut) | kısmi | LINE'da Undo yok, PLINE'da Arc/Width yok, CIRCLE'da 3P/2P/TTR yok, MT tek satır, FILLET `R5` tek satır | 20 | MVP |

### 3.2 Çizim yardımcıları ve durum çubuğu (≈ 33 g)

| Gereksinim | Durum | Eksik | Efor | Öncelik |
|---|---|---|---|---|
| F8 Ortho, geçici Shift | kısmi | Ortho+Polar birlikte açık kalabiliyor | 0,75 | MVP |
| F10 Polar, POLARANG/MODE/ADDANG/DIST, açılır liste | kısmi | Sysvar yok, açı listesi körlemesine döngü (`main.js:265-274`) | 3 | MVP |
| PolarSnap | yok | | 0,75 | orta |
| DSETTINGS sekmeleri, AutoSnap ayarları, GCEN, OSMODE 4133 | kısmi | Yalnız OSNAP sekmesi (`osnap.js:399-431`) | 3 | MVP |
| **END/MID yaylı polylinede** | kısmi (hata) | Tek yay parçası olan polylinede ara köşeler END vermiyor (`geometry.js:322`, `editor.js:378-381`) | 1,5 | MVP |
| CEN/QUA/TAN blok içi geometri | kısmi | Elektrik sembolleri blok olduğu için kritik | 2 | MVP |
| INT kesin (yay/daire) | kısmi | Kirişlerden yaklaşık; `snaps.js`'teki kesin cebir kullanılmalı | 1,5 | MVP |
| INS, NOD, Tab ile aday döngüsü | kısmi | | 1,75 | MVP |
| OTRACK + Polar birleşimi, iz yolunda mesafe | yok/kısmi | `editor.js:307` polar atlanıyor; mesafe yanlış noktadan | 2,5 | MVP |
| TT, nokta süzgeçleri `.X .Y` | kısmi | | 1,5 | MVP |
| F7 yalnız görüntü, F9 ayrı Snap | kısmi/yok | F7 ızgara snap'i de açıyor (`main.js:253`), F9 yok | 3 | yüksek |
| Durum düğmeleri altta, simgeli, sağ tık menülü, özelleştirilebilir | kısmi/yok | Üst başlıkta, Türkçe sabit etiket (`index.html:48`) | 3 | yüksek |
| LWT, saydamlık, seçim döngüsü listesi, VP ölçeği | kısmi/yok | | 5 | orta/yüksek |
| AutoCAD varsayılanları (POLAR/OTRACK açık, OSMODE 4133) | kısmi | | 0,25 | MVP |

### 3.3 Seçim ve düzenleme (≈ 87 g; MVP ≈ 27,5 g)

| Gereksinim | Durum | Eksik | Efor | Öncelik |
|---|---|---|---|---|
| **Seçim modeli (PICKADD=2)** | kısmi | Düz tık seçimi siliyor; Shift+pencere ekliyor (`editor.js:222-233`) | 1,5 | MVP |
| Tık-tık örtük pencere, önizleme vurgusu | kısmi | | 1,5 | MVP |
| Kement | yok | | 2,5 | MVP |
| "Select objects:" motoru (P/L/F/WP/CP/ALL/R/A/U, "n bulundu") | yok | | 6 | MVP |
| PICKFIRST ve verb-noun bütünleşmesi | kısmi | STRETCH ön seçimi yok sayıyor | 2 | MVP |
| Komut içinde hover vurgusu, TRIM önizlemesi | kısmi | | 2 | yüksek |
| Tutamaçlar (ARC/CIRCLE/ELLIPSE/SPLINE/DIM/TEXT), sıcak tutamaç R/U, çok işlevli menü | kısmi | 30 nesne sınırı | 8,5 | MVP/yüksek |
| FILLET (polyline, `R ↵ 5 ↵`, T/M/U, Shift = R0) | kısmi | | 3,5 | MVP |
| CHAMFER, LENGTHEN, PEDIT (C/O/W/J/R, Fit/Spline) | kısmi | Seçenek ve değer tek satırda; PEDIT yalnız Türkçe harf | 7 | yüksek |
| TRIM/EXTEND hızlı modda sürükleme, eRase, Mod | kısmi | | 3 | MVP |
| MOVE/COPY/STRETCH/BREAK/JOIN/EXPLODE seçenekleri | kısmi | | 8 | yüksek/orta |
| OFFSETDIST, FILLETRAD, MIRRTEXT… kalıcı sysvar | kısmi | Oturumluk değerler | 1 | MVP |
| ARRAY komut satırı seçenekleri, ilişkili polar/yol | kısmi | | 5,5 | orta |
| İlişkili dizinin AutoCAD ile karşılıklı çalışması | kısmi | ACAD_EVALUATION_GRAPH okunmuyor/yazılmıyor | 8 | yüksek (sonraya) |
| Properties paleti (Ctrl+1, PR), QSELECT, SELECTSIMILAR | kısmi | | 6 | yüksek |
| **Pano: Ctrl+C/V/X, COPYBASE, PASTEORIG, PASTEBLOCK** | yok | Hiç bağlı değil | 4,5 | yüksek |
| Çizimler arası kopyala ve sürükle-bırak | yok | Tek belgeli uygulama | 6 | yüksek/orta |
| MATCHPROP | var | Polyline genişliği, saydamlık, gradyan aktarılmıyor | 1 | MVP |

### 3.4 Tarama, ölçü, yazı, katman, blok, görünüm, ölçme (≈ 170 g; MVP ≈ 25 g)

| Gereksinim | Durum | Eksik | Efor | Öncelik |
|---|---|---|---|---|
| HATCH iç nokta, ilişkili, ada, HPGAPTOL, gradyan, HATCHEDIT | var | Paftada engelli (`editor.js:568`) | 1 | MVP |
| HATCH canlı hover önizleme | kısmi | | 3 | MVP |
| Desen kütüphanesi (AutoCAD adlarıyla özgün ~70 desen) + görsel palet | kısmi | Yalnız 6 ANSI adı yerleşik | 4 | MVP |
| DRAWORDER seçenekleri, HPDRAWORDER, SORTENTSTABLE | kısmi | Geri alınamıyor; AutoCAD sırası okunmuyor | 3 | MVP |
| MA'da gradyan/orijin | kısmi | | 0,5 | MVP |
| Annotative ölçü/yazı gidiş-dönüşü | kısmi | AcDbContextDataManager yazılmıyor | 5 | MVP |
| VP katman dondurma (VPLAYER) | yok | AutoCAD paftaları yanlış katmanlarla çiziliyor | 5 | MVP |
| Resim altlık IMAGE/IMAGEDEF | kısmi | DXF/DWG'ye yazılmıyor | 3 | MVP |
| `LA`, Zoom Window/Previous, ZOOM seçenekleri | yok/kısmi | `Z ↵ E ↵` seçili nesneleri siliyor | 2 | MVP |
| DLI/DAL/DAN/DRA/DDI'yi smartdim'e yönlendirme | kısmi | | 3 | yüksek |
| DIMSTYLE adlandırılmış stil yöneticisi | kısmi | Stil localStorage'da, çizimde değil | 8 | yüksek |
| **MTEXT editörü** | yok | Biçimli MTEXT çift tıkla düzenlenince biçim siliniyor (veri kaybı, `main.js:1857-1866`) | 8 | yüksek |
| TEXT/DTEXT akışı, çift tık, MLEADER yerel yazımı | kısmi | | 7 | yüksek |
| Katman yöneticisi sütunları (dondur ayrı, Plot, VP dondur), katman açılır listesi, LAYMCUR/LAYISO/LAYUNISO/LAYOFF/LAYFRZ/LAYMCH | kısmi/yok | | 10,7 | yüksek |
| BLOCK diyaloğu, INSERT (son kullanılanlar, önizleme), ATTDEF/EATTEDIT/BATTMAN, BEDIT, WBLOCK | kısmi/yok | | 17,5 | yüksek |
| Dinamik blok çalıştırma | kısmi | AutoCAD parametre/eylemleri okunmuyor | 15 | orta |
| TABLE (ACAD_TABLE düzenleme) | kısmi | Statik çizgi + yazı | 10 | orta |
| FIELD gidiş-dönüşü, FIND, PURGE, AUDIT, RECOVER, VIEW | kısmi/yok | | 14 | orta |
| Çoklu çizim sekmesi + Ctrl+Tab | yok | Mimari değişiklik | 15,5 | yüksek |
| Model/Layout sekme menüsü, MSPACE/PSPACE | kısmi | Pencere içinde çizim yapılamıyor | 4 | yüksek |
| MEASUREGEOM Quick, QuickCalc, şeffaf `'CAL` | kısmi/yok | | 9 | yüksek/orta |

### 3.5 Plot ve PUBLISH (≈ 63 g; MVP ≈ 40 g; Dalga 4 planında karşılığı yok)

| Gereksinim | Durum | Eksik | Efor | Öncelik |
|---|---|---|---|---|
| **NoPlot katmanlar ve Defpoints basılıyor** | yok (hata) | Katman plot bayrağı okunmuyor (`document.js:112`) | 1 | MVP, ilk iş |
| Model çıktısında zorunlu 10 mm çerçeve, 18 mm antet, fit'te %4 pay | — | Seçeneğe bağlanmalı (`pdf.js:69-79`) | 1 | MVP |
| AutoCAD tipi Plot diyaloğu, `-PLOT`, PREVIEW, PAGESETUP komutları | kısmi | | 2 | MVP |
| Cihaz listesi (sistem yazıcıları + PDF/PNG/SVG) ve vektörel gerçek yazdırma | yok | "Hızlı yazdır" ekran görüntüsü, A3 sabit (`electron/main.cjs:315`) | 7 | MVP |
| Kâğıt kataloğu (ANSI, ARCH, özel), Limits, offset, center, upside-down, scale lineweights | kısmi/yok | Yalnız A0–A4 | 6,5 | MVP |
| CTB/STB okuma ve uygulama (monochrome, grayscale, kullanıcı tabloları) | yok | Yalnız "her şey siyah" bayrağı | 8,5 | MVP |
| Tam ve kısmi önizleme | yok | | 4,5 | MVP |
| Sayfa ayarı modeli (PLOTSETTINGS) ve DXF/DWG gidiş-dönüşü, ayarın çizimde saklanması | yok | DXF yazarı her paftaya A3 şablon yazıyor (`dxf2004.js:535-556`) | 7 | MVP |
| PUBLISH diyaloğu, ayrı dosyalar, PDF yer imleri, DSD | kısmi | | 4,5 | yüksek |
| PDF katmanları (OCG), saydamlık, IMAGE çıktısı, Unicode font gömme | yok/kısmi | Kiril/Arapça/Çince "?" oluyor | 10,5 | yüksek |
| Plot style tablo editörü, gizli çizgi (HLR) | yok | | 9 | yüksek/düşük |

### 3.6 Dosya uyumluluğu (≈ 130–145 g; ayrıntı §4)

| Gereksinim | Durum | Efor | Öncelik |
|---|---|---|---|
| OLE2FRAME görüntüleme (önizleme) | yok | 8 | MVP |
| OLE2FRAME DWG kaynağından koruma | yok (sessiz silme) | 3 | MVP |
| OLE2FRAME DXF kaynağından koruma (taşınınca blok olmadan) | kısmi | 2 | MVP |
| ACAD_TABLE ham koruma, DATALINK | kısmi/yok | 6 | MVP |
| Proxy varlıklar (DXF grafikleri, DWG koruma) | kısmi/yok | 11 | MVP |
| NOD, başlık, sembol tabloları, tutamaçlar, uzantı sözlükleri | kısmi/yok | 15 | MVP |
| IMAGE/IMAGEDEF + eksik resim listesi | yok | 7 | MVP |
| MLEADER, DIMENSION, LEADER/MLINE/TOLERANCE/SHAPE/UNDERLAY | kısmi | 9 | MVP |
| Kayıp raporu ve açılış "görüntülenemeyen nesne" özeti | kısmi | 2 | MVP |
| SAVE/QSAVE/SAVEAS + sürüm listesi (DXF/DWG 2000–2018) | kısmi | 8 | MVP |
| DWG yerinde düzenleme (değişmeyen nesneler kayıpsız) | yok | 25 | MVP |
| DWG 2018 (AC1032) birincil kayıt biçimi | kısmi (yalnız R2000, deneysel) | 20 (yerinde düzenlemeyle örtüşür) | MVP |
| ACIS R2013+, dinamik blok koruma, paftalar/PLOTSETTINGS | kısmi | 14 | yüksek |
| SHX ayrıştırıcı, FONTALT/eksik font diyaloğu, TTF aile adı | kısmi/yok | 10 | yüksek |
| .bak, atomik yazma, SAVETIME/.sv$, kurtarma paneli, .dwl uyumu | yok/kısmi | 7,5 | yüksek |
| RECOVER/AUDIT | yok | 4 | orta |
| AutoCAD üretimi gidiş-dönüş test kümesi + ODA doğrulama | kısmi | 5 | MVP (satış öncesi zorunlu) |

### 3.7 Arayüz, web/masaüstü eşliği, çok dil, otomasyon (≈ 125 g, 12 g lisans katmanı dahil)

| Gereksinim | Durum | Eksik | Efor | Öncelik |
|---|---|---|---|---|
| Palet barındırıcı (dock/float, splitter, yığma) | yok | Tek sabit 310 px sütun (`style.css:61`) | 9 | yüksek |
| Yeniden boyutlandırma, kapatma (masaüstünde kapanmıyor), auto-hide, çoklu palet | yok/kısmi | | 5,5 | yüksek |
| Workspaces (WSSAVE/WSCURRENT, varsayılana dön), pencere durumu | yok | | 3,5 | yüksek |
| Taşınabilir/modsuz diyaloglar | kısmi | Tek modal `<dialog>` | 2 | orta |
| Properties ve Layer paletleri (komut, Ctrl+1, kategoriler, sütunlar) | kısmi | | 8 | yüksek |
| Tool Palettes (Ctrl+3), Ctrl+9/0/1/2/8 | kısmi/yok | Web'de Ctrl+1…9 tarayıcıya ayrılmış | 5,5 | MVP/orta |
| Bağlamsal şerit (Tarama, Metin, Ölçü, Blok…) | yok | | 4 | yüksek |
| Panel sağ tık menüleri, genişletilmiş ipuçları | yok/kısmi | | 3,5 | orta |
| OPTIONS diyaloğu + CURSORSIZE, PICKBOX, APERTURE, renkler, profiller | yok | Ayarlar dağınık localStorage anahtarlarında | 10 | yüksek |
| CUI (kısayol, araç çubuğu, menü), DIESEL | kısmi/yok | | 7 | orta |
| **Sağ panel yeniden tasarımı** | kısmi | 34 sekme yatay kayan şeritte; 250 öğelik düz "Araçlar" menüsü | 10 | yüksek |
| Logo ve marka (simge, favicon, PWA, splash, kurulum, renkler) | yok | Eski mavi şimşek | 3,75 | yüksek |
| Web'de yerinde kaydetme (File System Access) | yok | Her Ctrl+S'de yeni `_rev.dxf` indiriliyor | 3 | yüksek |
| Web/masaüstü eşliği (kilit, xref yolu, yazdırma) | kısmi | | 5 | yüksek |
| Lisans/abonelik/hesap katmanı | yok | | 12 | yüksek |
| 12 dil kataloğu | var | 18.340 anahtar, eksik 0 | 0 | — |
| Sarılmamış Türkçe metinler | kısmi | 691 dizgi / 141 dosya; CI eşiği | 3 | yüksek |
| AutoLISP (GRREAD, VLR-*, sözlükler, ActiveX), .scr (RSCRIPT, DELAY) | kısmi | | 14 | yüksek/orta |

---

## 4. Dosya uyumluluğu derin dalış

### 4.1 "Excel/OLE boş geliyor" sorununun kök nedeni

AutoCAD'de Excel tablosu çoğunlukla **OLE2FRAME** nesnesi olarak gömülür: nesne, Excel'in Compound File (CFB) biçimindeki verisini ve bir önizleme resmini (WMF/EMF/DIB) taşır. Bazen de **ACAD_TABLE** ve bir **DATALINK** ile Excel'e bağlı tablo olur. VoltCAD'de dört ayrı kusur birleşiyor:

| # | Kusur | Kanıt | Sonuç |
|---|---|---|---|
| 1 | OLE2FRAME hiçbir yolda çizilmiyor | `src/geometry.js:290-525` tesselasyonda OLE2FRAME dalı yok, `default`'a düşüyor | Ekranda, PDF'te ve baskıda **boşluk** |
| 2 | DWG'den açılan OLE kayıtta siliniyor | `src/dxf2004.js:438` `case 'OLE2FRAME': return`; `src/dxfpass.js:500-520` DWG yolunda yalnız XDATA ve ACIS SAT saklanıyor; `src/dwg/r2000.js:104` desteklenen türlerde yok | AutoCAD'e geri gönderilen dosyada Excel **kalıcı olarak kaybolur**, uyarı da verilmez |
| 3 | DXF'ten açılan OLE ham saklanıyor ama görünmüyor; taşınınca anonim `*U` bloğa sarılıyor | `src/dxfpass.js:27` RAW_ALWAYS, `:615-684` | Kullanıcı nesneyi göremediği için fark etmeden siler; taşınan OLE AutoCAD'de artık doğrudan OLE değil |
| 4 | ACAD_TABLE yüklemede düz bloğa çevriliyor, DATALINK hiç taşınmıyor | `src/dxfcompat.js:213-229`; `src/dxf2004.js:50` OBJECTS şablondan kuruluyor | Görünüm korunur, ama AutoCAD'de tablo düzenlenemez ve Excel bağlantısı kopar |

Önemli olan: libredwg-web 0.9.4 OLE verisini (`binaryData`, köşe noktaları) zaten veriyor (`convertOle2Frame`); VoltCAD bu veriyi kullanmıyor.

**Çözüm adımları:**
1. **Hızlı kazanç (≈ 1 hafta, Ü2.1):** OLE2FRAME için her durumda çerçeve ve "OLE nesnesi (Excel)" etiketli yer tutucu çizmek; DWG kaynaklı OLE'yi libredwg verisinden DXF OLE2FRAME kaydı olarak yazmak (100 AcDbOle2Frame, 70, 3, 10/11, 71, 72, 73, 90, 310 × 127 bayt, 1 "OLE"); taşınan OLE'yi bloğa sarmadan 10/11 dönüştürerek yazmak; kayıt öncesi kayıp raporu.
2. **OLE önizleme (≈ 8 g, Ü2.2):** OLE başlığı atlanıp CFB ayrıştırılır; `\x02OlePres000` akışından (WMF/EMF/DIB), yoksa `\x01Ole10Native` içinden önizleme alınır; küçük bir JS WMF/EMF yorumlayıcısı canvas'a rasterleştirir; sonuç `img` primitifi olarak önbelleğe alınır ve PDF/baskı aynı primitifi kullanır. Windows'ta isteğe bağlı OleDraw yerel modülü sonraya bırakılır (çapraz platform JS yolu öncelikli).
3. **ACAD_TABLE ve DATALINK (≈ 6 g):** Değişmeyen tablo, `*T` bloğu, TABLESTYLE ve DATALINK ham olarak geri yazılır. Tablo düzenleme (TABLEDIT, ≈ 10–15 g) ayrı iş, 1.0 sonrası.

### 4.2 Gidiş-dönüş mimarisi

Bugünkü kayıt "ezdxf şablonundan sıfırdan yaz + bazı ham parçaları ekle" yöntemiyle çalışıyor. DXF passthrough (`src/dxfpass.js`) sağlam bir temel, ama dört açığı var: (1) HANDLED kümesi fazla geniş, TOLERANCE/SHAPE/UNDERLAY/SECTION yazılamadığı halde ham tutulmuyor ve siliniyor; (2) OBJECTS ve kök sözlük (NOD) şablondan kuruluyor, kaynaktaki stiller, PLOTSETTINGS, DATALINK, proxy nesneleri düşüyor; (3) başlık değişkenleri ve sembol tablosu kayıtları şablondan geliyor; (4) DWG kaynağı için hiçbir ham depo yok. DWG yazma da yalnız R2000 ve "DXF → LibreDWG `dxf_read` → `dwg_write`" yeniden üretimi; doğası gereği kayıplı.

**Hedef mimari: "kaynak belge + yama".**

```
Açılış:  dosya ──► ham kayıt deposu (tutamaç → grup kodu dizisi / Dwg_Data nesnesi)
                └─► görüntüleme modeli (VoltCAD varlıkları; her biri kaynak tutamacı + içerik özeti taşır)

Kayıt:   kaynak kayıt sırası esas alınır
         ├─ değişmeyen nesne  → ham kayıttan AYNEN kopyalanır
         ├─ değişen nesne     → VoltCAD yazıcısı + bilinmeyen alt sınıf kodları, XDATA, xdict ham kayıttan birleştirilir
         ├─ silinen nesne     → çıkarılır; sahip sözlük ve reactor girdileri temizlenir
         └─ yeni nesne        → VoltCAD yazıcısı; tutamaç $HANDSEED'den
         HEADER: yalnız VoltCAD'in yönettiği değişkenler değişir; TABLES: kayıt bazında birleştirme, tutamaçlar korunur
         Sürüm: açılan sürüm korunur (AC1032 açılan AC1032 yazılır)
```

| Katman | Yöntem | Efor | Risk |
|---|---|---|---|
| DXF | `scanDxfPass` tüm bölümleri (HEADER, CLASSES, TABLES, BLOCKS, ENTITIES, OBJECTS, ACDSDATA) kapsayacak şekilde genişletilir; "değişti" algısı içerik özetine (`dxfident` contentHash) bağlanır | ≈ 12 g + ≈ 6 g kalıntı | Düşük-orta |
| DWG | Çatal LibreDWG WASM'ında (`tools/libredwg-web-build`) `Dwg_Data` belge açık kaldıkça bellekte tutulur; değişiklikler dynapi ile uygulanır (`dwg_add_*`, `dwg_dynapi_entity_set_value`, silme); `dwg_write` kaynak sürümle çağrılır. Bilinmeyen sınıflar UNKNOWN_OBJ/UNKNOWN_ENT olarak ham bit akışıyla korunur (proxy, OLE, ACIS) | PoC 5 g + üretim ≈ 30 g | **Yüksek**: LibreDWG R2004+ yazımı deneysel, AutoCAD "kurtarma gerekli" diyebilir |
| Doğrulama | AutoCAD üretimi dosyalardan (OLE/Excel, ACAD_TABLE, Civil/MEP proxy, dinamik blok, MLEADER, IMAGE, R2013+ ACIS) test kümesi; "aç → kaydet → AutoCAD/ODA FileConverter ile aç → nesne ve sözlük farkı" | 5 g | Öz denetim bugün aynı okuyucuya dayanıyor, okuyucunun göremediği kayıp görünmüyor |

**DWG PoC karar noktası (Ü2'nin ilk haftası):** 2018 dosyası aç-kaydet-aç AutoCAD ve ODA ile temizse yol devam eder. Değilse güvenli geri dönüş **R2000 (AC1015) yerinde düzenleme** (R2000'de karşılığı olmayan SAB, MLEADER, TABLE nesneleri UNKNOWN olarak kalır) ya da ticari ODA SDK; ODA GPL-3 ile uyumsuzdur ve lisans kararı gerektirir (§2.1 (b)/(c)).

Ek: kayıt güvenliği (.bak, geçici dosya + fsync + yeniden adlandırma, SAVETIME, .dwl/.dwl2 okuma-yazma), SHX ayrıştırıcı ve FONTALT aynı aşamada.

---

## 5. Arayüz yeniden tasarımı

### 5.1 Palet barındırıcı ve çalışma alanları

1. **Dock manager (≈ 9 g):** sol, sağ ve alt kenar bölgeleri; sürükle-bırak; yüzen pencere; splitter ile boyutlandırma; aynı bölgede sekmeli yığma. Her paletin başlık çubuğu: başlık, raptiye (auto-hide), yüzdür, menü (Taşı/Boyut/Küçült/Yapıştırmaya izin ver/Otomatik gizle/Kapat), kapat. Kenarda dikey simge rayı (AutoCAD auto-hide şeridi gibi). Hazır bir GPL uyumlu kütüphane değerlendirilebilir.
2. **Kalıcı düzen ve Workspaces (≈ 3,5 g):** hangi palet nerede, boyut, görünürlük, auto-hide; adlandırılmış çalışma alanları (WSSAVE, WSCURRENT); durum çubuğunda seçici ve **"Varsayılan düzene dön"**; Electron pencere boyutu/konumu/ekranı hatırlanır.
3. **Diyaloglar:** başlıktan sürüklenebilir, konum hatırlanır; FIND ve QuickCalc modsuz.
4. **Komut satırı paleti:** son N satır geçmişi, F2 penceresi, yüzdürülebilir, Ctrl+9 (masaüstünde; web'de belgelenmiş alternatif tuş).

### 5.2 Sağ panel için öneri

Bugün: 6 çekirdek sekme + eklentilerden 28 sekme = 34 sekme, 310 px yatay kayan şerit; masaüstünde panel kapatılamıyor; bazı sekme etiketleri çevrilmemiş.

Önerilen düzen:

| Bölge | İçerik |
|---|---|
| **Simge rayı (sağ)** | Yalnız 6 çekirdek palet: Özellikler (Ctrl+1/PR), Katmanlar (LA, LPM sütunlarıyla), Araç Paletleri (Ctrl+3; Sembol + Palet birleşir, bloklar dahil), Bloklar/Tasarım Merkezi (Ctrl+2), Dış Referanslar (XREF), Komut Geçmişi (F2) |
| **"Modüller" başlatıcısı** (aramalı, kategorili; istenen modül yüzen/dock'lu palet açılır) | Elektrik hesapları: Gerilim düşümü, Kısa devre, Yük akışı, Dengesiz akış, Harmonik, Motor kalkışı, Dinamik kalkış, Flicker, VFD, Ark, Talep · GES: Şebeke bağlantısı · Proje/metraj: Maliyet, Hak ediş, Katalog, Cihazlar, Yapı, Sayım, Oda, Bloklaştır · Belge: Karşılaştır, Geçmiş, Mesajlar, Sahneler · Sistem: Eklentiler, Gizlilik, Makrolar, LISP konsolu |
| **Bağlamsal şerit** (Özelliklerin üstünde, seçime göre) | Tarama: desen/ölçek/açı/ilişkili/ada · Metin: stil/yükseklik/hizalama · Ölçü: stil/üst yazı · Blok: düzenle/öznitelik · Polyline: köşe ekle/kaldır · Görünüm penceresi: ölçek/kilit · Resim: kırp/saydamlık |
| **Menü çubuğu** | 250 öğelik düz "Araçlar ▾" yerine: Dosya, Düzen, Görünüm, Ekle, Biçim, Araçlar, Çiz, Ölçü, Değiştir, Elektrik, Hesap, Pencere, Yardım. KOMUTARA komut paleti üst çubukta arama kutusu olur |
| **Durum çubuğu (sağ alt)** | ORTHO/POLAR/OSNAP/OTRACK/DYN/SNAP/LWT, model/kâğıt, ek açıklama ölçeği, izolasyon, temiz ekran, çalışma alanı; sağ tık menüleri; ≡ özelleştirme |

"Bul" sekmesi FIND diyaloğuna dönüşür. Seçim yapılınca Özellikler kendiliğinden öne gelir. Uygulama sırası: dock manager → 6 çekirdek palet → Modüller başlatıcısı → workspace → bağlamsal şerit → menü çubuğu.

### 5.3 Logo kullanımı

Kaynak klasör: `C:/Users/emrul/OneDrive/Masaüstü/VoltCad/voltguard-logo` (aynı dosyalar `VoltGuard-Logo-Paketi` alt klasöründe de var). Arayüz koyu olduğu için koyu-zemin sürümleri kullanılır; çerçeveli logo en az 96 px, yazı logosu en az 140 px genişlik.

| Yer | Dosya | Hedef / değişecek yer |
|---|---|---|
| Uygulama simgesi (macOS/Linux) | `png/voltguard-logo-koyu-1024.png` | `build/icon.png` (1024 px); `package.json:55,122,154,204`; `electron/platform.cjs:75-82` |
| Windows simgesi ve kurulum | Aynı PNG'den 16–256 boyutlu `build/icon.ico` üretilir (paketteki `favicon.ico` yalnız 16/32/48) | `win.icon`, NSIS `installerIcon`/`uninstallerIcon`/`installerHeaderIcon` |
| Kurulum kenar görseli | `svg/voltguard-logo-koyu.svg`'den 164×314 BMP üretilir (pakette hazır yok) | NSIS `installerSidebar` |
| Web favicon | `favicon/favicon.ico`, `favicon-16/32/48.png` (SVG'ler 86–175 KB, ağır) | `index.html:10` |
| PWA | `favicon-192.png`, `favicon-512.png` (any), `maskable-512.png` (maskable), `apple-touch-icon-180.png` | `public/manifest.webmanifest`, `index.html:12`, `vite.config.js:11` |
| Üst çubuk marka alanı | `favicon-32/48.png` ya da `svg/voltguard-logo-seffaf-koyu-zemin.svg` | `index.html:45` |
| Açılış ekranı (splash) | `png/voltguard-logo-seffaf-koyu-zemin-1024.png` (1024×615), `#0B1627` zemin | Electron `show:false` + açılış penceresi; web'de `boot.js` yükleme katmanı |
| Marka renkleri | Gece laciverti `#0B1627`, Guard mavisi `#2EBCEB`, Derin mavi `#038FC3`, Volt kırmızısı `#EB0101` (yalnız uyarı/vurgu) | `src/style.css:2-11`, `index.html:8` theme-color, manifest |
| Kullanılmayacaklar | eps, pdf, jpg ve sosyal medya klasörleri | — |

Ürün adı da karar ister: bugün `productName` "VoltCAD Viewer", pencere başlığı "VoltCAD Viewer" (`package.json:43`, `electron/main.cjs:179`, `src/config.js:2`). Logo paketinin adı "VoltGuard". Ticari ad tek olmalı ve marka başvurusu o adla yapılmalı (§9).

---

## 6. Güvenlik

### 6.1 Bulgular (öncelik sırasıyla)

Kritik (uzaktan kod çalıştırma, Node'a kaçış) bulgu yok: `contextIsolation`, `sandbox`, dar preload, `vc:call` şema doğrulaması, egress süzgeci, Ed25519 eklenti imzası ve sıkı CSP doğru kurulmuş.

| No | Önem | Bulgu | Senaryo | Düzeltme | Efor |
|---|---|---|---|---|---|
| Y-1 | Yüksek | Ana pencere başka adreslere gezinebiliyor; `window.open` serbest ve preload'u devralıyor (`electron/main.cjs:189-192`) | Kenar çubuğuna bırakılan HTML/SVG `file://` kökeninde preload'a erişir | `will-navigate`/`will-redirect` kilidi, `setWindowOpenHandler` varsayılan `deny`, belge düzeyinde drop engeli | 0,5 |
| Y-2 | Yüksek | Eski IPC kanallarında gönderen denetimi yok (`main.cjs:270-406`) | Y-1 ile birlikte: son açılan dosyaların üzerine sessizce yazma/okuma | Tüm kanallar `guard(e)` sarmalayıcısından; `print-image` veri biçimi sınırı | 1 |
| Y-3 | Yüksek | `.lsp`/`.scr` açılınca onaysız çalışıyor ve otomatik yüklemeye ekleniyor (`src/main.js:479, 481, 2235-2246`) | E-postadaki `hesap.lsp` çizimi bozar, QSAVE ile diske yazar (klasik AutoCAD zararlı yolu) | İlk yüklemede `lispGuard` sorusu, `autoload:false`, `.scr` önizleme, betikle kayıtta onay | 1 |
| Y-4 | Yüksek | İmza, Electron fuse, güncelleme, SHA256SUMS yok (macOS `identity:"-"`, `hardenedRuntime:false`) | `ELECTRON_RUN_AS_NODE` ile LOLBin; sahte `app.asar`; SmartScreen/Gatekeeper uyarıları | Fuse ayarları, Authenticode + Developer ID + noter, imzalı güncelleme kanalı | 3–5 + 3 |
| O-1 | Orta | Pano adı `__proto__` olursa `Object.prototype` kirleniyor (`src/ext/cabinet.js:46,53`, `cabviews.js`, `thermal.js`) | Hazırlanmış `.vcad` uygulama mantığını bozar | `Map`/`Object.create(null)`, `Object.hasOwn`, vcad anahtar süzgeci, ESLint kuralı | 1 |
| O-2 | Orta | DoS: sınırsız INSERT dallanması ve MINSERT, boyut sınırsız dosya okuma, ana iş parçacığında dosya kaynaklı regex | Kötü niyetli çizim arayüzü dondurur | İlkel bütçesi, MINSERT sınırı, boyut sorusu, regex işçide zaman aşımıyla | 2 |
| O-3 | Orta | Electron izin istekleri varsayılan kabul | Kamera/mikrofon sessizce açılabilir | Varsayılan reddeden işleyici | 0,5 |
| O-4 | Orta | CSP `connect-src` web için geniş (`ws:` her ana makine, CDN'ler) | Web derlemesinde veri sızdırma | Dar, web'e özel CSP | 0,5 |
| O-5 | Orta | Web sürümü ortak `*.github.io` kökeninde | Aynı hesabın başka sayfası localStorage/IndexedDB'yi okur (SECURELOAD, güvenilir anahtarlar) | Ticari web özel alan adında, HSTS, COOP/COEP | 0,5 |
| O-6 | Orta | CI: iş akışı genelinde `contents: write`, etiketle sabitlenmiş action'lar, sürümsüz `pip install` | Tedarik zinciri saldırısı | En az yetki, SHA sabitleme, `--ignore-scripts`, provenance, audit kapısı, Renovate | 1 |
| O-7 | Orta | Eklenti korumalı alanı yasak listesine dayanıyor, aynı kökende (`src/plugin-host.js:769-845`) | Yeni bir Chromium API'si deliği açar | Opak köken, izin listesi, CPU bekçisi (Dalga 4D `plugin-sandbox-hardening` ile birleştir) | 2–3 |
| D-1…D-7 | Düşük | occt IPC modülü bozuk; `save-file` sessiz yazma; güvenlik tercihleri localStorage'da; zip `hasOwn`; Linux `safeStorage` düz metin; vclock kişisel veri; LibreDWG bellek güvenliği | | Şema, uzantı eşleme, ana süreçte saklama, uyarılar, işçi bellek/süre sınırı | ≈ 3 |

Bağımlılıklar: bilinen eski CVE'ler (pdf.js CVE-2024-4367 vb.) bu sürümlerde kapalı; önceki 12 audit bulgusu `npm audit --omit=dev` ile dağıtılan kod ve derleme zinciri olarak ayrılmalı. SheetJS `xlsx` kullanılmıyor (kendi modülü var), bu iyi.

### 6.2 Sertleştirme yol haritası

| Sıra | İş | Bulgular | Efor | Yer |
|---|---|---|---|---|
| 1 | Gezinme/pencere kilidi, drop engeli, izin işleyicisi | Y-1, O-3 | 1 | **Ü0 (1. hafta)** |
| 2 | IPC gönderen denetimi ve şema, `print-image`, occt | Y-2, D-1, D-2 | 1,5 | **Ü0** |
| 3 | LISP/SCR ilk yükleme onayı | Y-3 | 1 | **Ü0** |
| 4 | Prototip kirliliği temizliği | O-1 | 1 | Ü7 |
| 5 | DoS bütçeleri | O-2 | 2 | Ü7 (Dalga 4C `mobil-bellek` ile birleşir) |
| 6 | CSP daraltma, özel alan adı | O-4, O-5 | 1 | Ü6 (web görüntüleyici yayını) |
| 7 | Fuse, imza, noter, SHA256SUMS | Y-4 | 3–5 + sertifika süreci | Ü7 |
| 8 | CI sertleştirme | O-6 | 1 | Ü7 |
| 9 | İmzalı güncelleme kanalı | Y-4 | 3 | Ü6/Ü7 (aboneliğin değeri) |
| 10 | Eklenti Worker'ı opak kökene | O-7 | 2–3 | Dalga 4D çekirdeği |
| 11 | `safeStorage` kasası, güvenlik tercihleri ana süreçte | D-3, D-5 | 1,5 | Dalga 4C `agent-keys-privacy` ile |
| 12 | Lisans/abonelik arka ucu güvenliği: OIDC + PKCE (RFC 8252), Argon2id, Ed25519 belirteç (`alg` sabit, RFC 8725), refresh döndürme, hız sınırı, webhook HMAC + idempotency, OWASP API Top 10, security.txt | — | Ü6 içinde | Ü6 |
| 13 | Ayrıştırıcı fuzzing (DXF/vcad/IFC/zip) ve dış sızma testi | — | 5 g + dış hizmet | Ü7, beta öncesi |

1–8 arası ticari sürüm öncesi asgari çizgi (≈ 12–14 g).

---

## 7. PR farkları

### 7.1 Bugün var olan farklar

| Yetenek | Neden fark | PR'da nasıl söylenir |
|---|---|---|
| Pano cetveli, AUTODEVRE, tek hat/kolon şeması, gerilim düşümü, Iz, KAK/Zs, İç Tesisat Hesap Raporu | AutoCAD Electrical kumanda şeması odaklı; LT/BricsCAD/ZWCAD'de yok | **En güçlü iddia**: "Çizim, hesap ve rapor aynı dosyada" |
| IEC 60909 kısa devre, seçicilik/TCC, arıza simülasyonu, OG röle | SIMARIS/DOCweb ücretsiz ama üreticiye bağlı ve çizimden kopuk | "Üreticiden bağımsız ve çizimin içinde" ("ücretsiz tek araç" denmez) |
| IEEE 1584-2018 ark parlaması | ETAP/SKM ayrı ve pahalı | Evet |
| Harmonik, yük akışı, kompanzasyon (EPDK), motor kalkışı/flicker | Yalnız ETAP/SKM/DIgSILENT sınıfında | Evet |
| Aydınlatma (IES/LDT, UGR, EN 12464, EN 1838, EN 13201 + TEDAŞ 2022) | DIALux ücretsizde yalnız üye üretici armatürü (1 Mart 2024'ten beri) | "Tüm üreticilerin LDT/IES dosyası, ek ücret yok" |
| GES (string, yerleşim, TR lisanssız bağlantı ön değerlendirmesi) | PVsyst ayrı | Evet |
| Metraj, keşif, poz, şartname, hak ediş | Hiçbir CAD'de yok | **Türkiye'ye özgü güçlü iddia** (resmî fiyat dağıtılmadığı belirtilerek) |
| Gizlilik: dosya cihazda işlenir, tek çıkış kapısı, yapay zekâ varsayılan kapalı ve yerel Ollama | Autodesk Assistant, EPLAN Copilot bulutta | "KVKK öncelikli tasarım" ("KVKK uyumlu/sertifikalı" hukuk onayı olmadan denmez) |
| Web (PWA) + Windows/macOS/Linux | Linux'u yalnız BricsCAD veriyor | macOS/Linux paketleri denendikten sonra |

**Kullanılmayacak ifadeler:** "TEDAŞ/EDAŞ onaylı", "kabul garantili", "standartlara uygunluğu sertifikalı", "KVKK sertifikalı", "Türkiye'nin ilk yapay zekâlı CAD'i", "AutoCAD'in yerini tamamen alır" (DWG yazma bugün deneysel), "yapay zekâ tesisat çiziyor" (ajanın CAD/elektrik araçları bitene kadar). Türkiye'deki en yakın rakip Fine ELEC (4M, Türkçe); fark iddiaları onun ve ElecDes gibi yerel araçların güncel sayfalarıyla tek tek doğrulanmalı.

### 7.2 Önerilen yeni farklar

| Öncelik | Özellik | Kurulduğu yer | Efor | PR cümlesi |
|---|---|---|---|---|
| 1 | Revizyon etki raporu | KARŞILAŞTIR + pano farkı + METRAJFARKI + MALIYET | 5–8 | "Her revizyonda neyin değiştiğini ve maliyete etkisini tek sayfada görün." |
| 2 | Onaya göndermeden ön kontrol (EDAŞ kontrol listesi profili) | Kural motoru, TESISATDENETIM, STANDARDS | 8–12 | "Projeniz kontrol masasına gitmeden önce VoltCAD'in kontrolünden geçsin; hatalar çizimde tek tek gösterilsin." |
| 3 | Tek tık proje dosyası (PROJEPAKET, PDF/A + ZIP) | RAPOR, PUBLISH, `.vform`, `pvelec`, `lightreport` | 12–18 | "Hesap raporu, cetveller, tek hat şeması ve paftalar tek tıkla, onaya hazır tek dosyada." |
| 4 | Reaktif ceza ve enerji tasarrufu hesaplayıcısı | `compensation.js`, LENI | 5–8 | "Fabrikanızın reaktif cezasını ve aydınlatma tasarrufunu 5 dakikada yönetici raporuna dökün." |
| 5 | Plandan projeye sihirbazı (kural tabanlı) | IFC/DWG mahal okuma, ARMYERLES, AUTODEVRE | 20–30 | "Mimari planı açın; aydınlatma, priz, linye, pano ve tek hat şeması taslak olarak hazır." (süre ölçülmeden rakam verilmez) |
| 6 | Yapay zekâ ajanının çizim/elektrik araçları, öneri + onay | Dalga 4B/4C `agent-tools-*`, 4D `agent-ui` | Dalga 4 çekirdeğinde | "Yapay zekâ asistanı önerir, siz onaylarsınız; isterseniz çiziminiz bilgisayarınızdan hiç çıkmadan." |
| 7 | Saha modu: fotoğraflı iğneler, çevrimdışı keşif | PWA, dokunmatik kabuk, gizlilik kapısı | 12–18 | "Sahada çekin, çizimde yerine iğneleyin, internet olmasa da." |
| 8 | Periyodik kontrol ve ölçüm raporları | `earthing`, Zs, KAK, `.vform` | 10–15 | "Periyodik kontrol ve topraklama ölçüm raporunuz projenizden üretilsin, ölçüm yine sizin." |
| 9 | İşverene şifreli sunum bağlantısı | `collab-transport`, inceleme modu | 8–12 | "Projenizi işverene kurulum gerektirmeyen, uçtan uca şifreli bir bağlantıyla gösterin." |
| 10 | Tedarikçi fiyat kanalları (imzalı fiyat paketleri) | Mağaza güven zinciri, FIYATAL | 10–15 + iş ortaklığı | "Keşfiniz anlaşmalı tedarikçilerin güncel fiyat listesiyle tek tıkta yeniden fiyatlanır." |

1–4 birlikte ≈ 38 g ve en güçlü gösterimi verir ("plan → hesap → ön kontrol → onay dosyası → revizyon farkı"); 1.0'a girer (Ü8A). 7–10 numaralar sunucu ve iş ortaklığı istediği için premium hizmet adayıdır (aboneliğin değerini artırır).

---

## 8. Yol haritası

### 8.1 Aşamalar (sahibin MVP sırasıyla)

Birim efor tahminleri; "B" sütunu bağımlılık.

**Ü0 — Güvenlik acil düzeltmeleri (3,5 g; 1. haftaya çekilmesi önerilir).** Y-1, Y-2, Y-3, O-3.

**Ü1 — Komut satırı ve çizim yardımcıları (≈ 86 g)**

| Birim | İçerik | Efor | B |
|---|---|---|---|
| Ü1.1 | Hızlı düzeltmeler: Space=Enter, F tuşları odak, büyük/küçük harf duyarsız komut, `Z ↵ E ↵` tehlikesi, AutoCAD varsayılanları, polyline END/MID hatası | 4 | — |
| Ü1.2 | Yapılandırılmış istem API'si (`prompt + keywords + default + inputKind`), tıklanabilir seçenekler, ortak seçenek ayrıştırıcı (AutoCAD anahtar sözcüğü + Türkçe eşdeğer + ayrı değer istemi) | 8 | Ü1.1 |
| Ü1.3 | acad.pgp tablosu (~250), sarmalayıcı komutlar (LA/-LAYER, ZOOM seçenekleri + Window/Previous, PAN, PR, OPEN/SAVE/SAVEAS/NEW/CLOSE, UNITS), `_`/`.`/`-` önekleri, şeffaf komut yığını (`'Z`, `'CAL`) | 10 | Ü1.2 |
| Ü1.4 | Otomatik tamamlama (tüm kaynaklar, orta-dize), AutoCorrect, geçmiş, F2 penceresi, komut satırı günlüğü | 7,5 | Ü1.2 |
| Ü1.5 | DYN alanları, Tab, `#`/göreli `x,y`, açı kilidi, Esc temiz durum | 11 | Ü1.2 |
| Ü1.6 | Sysvar adını doğrudan yazma + komut satırı/yardımcı sysvar'ları | 1,5 | — |
| Ü1.7 | OSNAP: blok içi CEN/QUA/TAN, kesin INT, INS/NOD, Tab döngüsü, DSETTINGS sekmeleri, AutoSnap, TT, nokta süzgeçleri | 10 | Ü1.1 |
| Ü1.8 | Polar/OTRACK birleşimi, POLAR sysvar ve açılır liste, PolarSnap, F7 görüntü / F9 Snap | 8 | Ü1.7 |
| Ü1.9 | Tuval bağlam menüleri (SHORTCUTMENU), durum çubuğu taşıma + sağ tık + özelleştirme | 6 | Ü1.2 |
| Ü1.10 | Komut seçenek eşdeğerliği: ~40 komut, AutoCAD istem sırası, `<varsayılan>`, U ile adım geri, otomatik testler | 20 | Ü1.2 |

**Ü2 — AutoCAD gidiş-dönüşü (≈ 140 g)**

| Birim | İçerik | Efor | B |
|---|---|---|---|
| Ü2.1 | Hızlı kazanç: kayıp raporu, HANDLED daraltma, DWG OLE2FRAME → DXF, OLE yer tutucu, MLEADERDXF=1 | 6 | — |
| Ü2.2 | OLE önizleme (CFB + WMF/EMF/DIB) | 8 | Ü2.1 |
| Ü2.3 | DXF "kaynak belge + yama": NOD, başlık, tablolar, tutamaçlar, uzantı sözlükleri, ACAD_TABLE/DATALINK ham | 18 | Ü2.1 |
| Ü2.4 | IMAGE/IMAGEDEF, eksik resim listesi | 7 | Ü2.3 |
| Ü2.5 | SAVE/QSAVE/SAVEAS komutları, sürüm listesi, varsayılan kayıt biçimi | 8 | Ü1.3 |
| Ü2.6 | DWG yerinde düzenleme: **PoC (5 g, karar noktası)** → üretim; DWG 2018 birincil biçim | 35 | Ü2.3 |
| Ü2.7 | Proxy grafik çözücü + DWG proxy koruma | 11 | Ü2.6 |
| Ü2.8 | Kayıt güvenliği: .bak, atomik yazma, SAVETIME/.sv$, kurtarma paneli, .dwl uyumu | 7,5 | — |
| Ü2.9 | SHX ayrıştırıcı, FONTALT/eksik font diyaloğu, TTF aile adı | 10 | — |
| Ü2.10 | İkinci tur: VP dondurma, SORTENTSTABLE, annotative bağlam, DIMENSION/LEADER/MLINE, ACIS R2013+, dinamik blok koruma, PLOTSETTINGS | 24,5 | Ü2.3, Ü2.6 |
| Ü2.11 | AutoCAD üretimi test kümesi + ODA doğrulama kapısı (her birim bununla kapanır) | 5 | — |

**Ü3 — Seçim, düzenleme, MA; yazı/ölçü/blok (≈ 119 g)**

| Birim | İçerik | Efor | B |
|---|---|---|---|
| Ü3.1 | Seçim modeli (PICKADD=2, tık-tık pencere, Shift+pencere çıkarma, önizleme), PICKFIRST | 5 | Ü1.2 |
| Ü3.2 | "Select objects:" motoru (P/L/F/WP/CP/ALL/R/A/U), kement, komut içi hover | 10,5 | Ü3.1 |
| Ü3.3 | Tutamaç kapsamı, sıcak tutamaç R/U, çok işlevli tutamaç menüleri | 8,5 | Ü3.1 |
| Ü3.4 | FILLET/CHAMFER/LENGTHEN/PEDIT/TRIM/STRETCH/MOVE/COPY/JOIN/BREAK/EXPLODE seçenekleri | 21 | Ü1.10 |
| Ü3.5 | Pano (Ctrl+C/V/X, COPYBASE, PASTEORIG, PASTEBLOCK), sürükle-bırak | 7,5 | Ü3.1 |
| Ü3.6 | Properties/QSELECT/SELECTSIMILAR, MA genişletme, kalıcı sysvar'lar, ARRAY seçenekleri, katman komutları (LAYMCUR/LAYISO/…) | 16 | Ü3.1 |
| Ü3.7 | Yazı: MTEXT editörü (biçim kaybı hatası dahil), DTEXT akışı, çift tık, FIND | 14 | Ü1.2 |
| Ü3.8 | Ölçü: smartdim yönlendirme, DIMSTYLE yöneticisi (çizimde saklanır), MLEADER | 13 | Ü2.3 |
| Ü3.9 | Blok: BLOCK diyaloğu, INSERT, ATTDEF/EATTEDIT/BATTMAN, BEDIT, WBLOCK, PURGE/AUDIT | 23,5 | Ü3.1 |

**Ü4 — Plot ve tarama (≈ 66 g)**

| Birim | İçerik | Efor | B |
|---|---|---|---|
| Ü4.1 | NoPlot/Defpoints hatası, çerçeve/antet/%4 pay seçeneği, offset/center | 3,5 | — |
| Ü4.2 | Sayfa ayarı modeli + PAGESETUP + DXF/DWG gidiş-dönüşü | 8 | Ü2.3 |
| Ü4.3 | AutoCAD tipi diyalog, `-PLOT`, cihaz listesi, kâğıt kataloğu, vektörel gerçek yazdırma | 13 | Ü4.2 |
| Ü4.4 | CTB/STB okuma ve uygulama | 8,5 | Ü4.3 |
| Ü4.5 | Kısmi ve tam önizleme, Limits, upside-down, scale lineweights | 7 | Ü4.3 |
| Ü4.6 | PUBLISH diyaloğu, PDF katmanları, saydamlık, IMAGE/OLE çıktısı, Unicode font gömme | 14 | Ü2.2 |
| Ü4.7 | Tarama: canlı önizleme, desen kütüphanesi + palet, DRAWORDER/HPDRAWORDER, paftada tarama, MA | 12 | Ü1.2 |

**Ü5 — Arayüz ve paneller (≈ 95 g)**

| Birim | İçerik | Efor | B |
|---|---|---|---|
| Ü5.1 | Dock manager, boyutlandırma, kapatma, auto-hide, çoklu palet, diyaloglar | 15,5 | — |
| Ü5.2 | Workspaces, pencere durumu, profil dışa/içe aktarma | 5 | Ü5.1 |
| Ü5.3 | 6 çekirdek palet (Properties, LPM, Tool Palettes, Bloklar, XREF, Geçmiş), Ctrl+1/2/3/8/9/0 | 15,5 | Ü5.1 |
| Ü5.4 | Modüller başlatıcısı, menü çubuğu, bağlamsal şerit, panel sağ tık, ipuçları | 14 | Ü5.3 |
| Ü5.5 | OPTIONS diyaloğu + imleç/pickbox/aperture/renkler, CUI | 13,5 | Ü5.1 |
| Ü5.6 | Logo, marka renkleri, ürün adı, splash, kurulum görselleri | 3,75 | Karar 9.6 |
| Ü5.7 | Web eşliği: File System Access ile yerinde kayıt (Dalga 4C `pwa-dosya` ile), kısayol alternatifleri, file handlers | 4,5 | — |
| Ü5.8 | Çevrilmemiş 691 dizgi + CI eşiği, görünür dil seçici | 4 | — |
| Ü5.9 | Çoklu çizim sekmesi + Ctrl+Tab + çizimler arası pano | 15,5 | Ü3.5 |

**Ü6 — Ticari altyapı (≈ 60 g)**

| Birim | İçerik | Efor | B |
|---|---|---|---|
| Ü6.1 | Hesap sunucusu: OIDC/OAuth 2.1 + PKCE, e-posta doğrulama, MFA, hız sınırı | 8 | Karar 9.1 |
| Ü6.2 | Yetki belirteci: Ed25519 imzalama servisi (KMS), istemcide `trust.js` doğrulaması, çevrimdışı tolerans, cihaz etkinleştirme | 6 | Ü6.1 |
| Ü6.3 | Ödeme: iyzico (TL) + Paddle (yurt dışı), webhook HMAC + idempotency | 8 | Şirket, sözleşmeler |
| Ü6.4 | Abonelik yönetimi: yenileme onayı, kolay iptal, kısmi iade, e-Arşiv/e-Fatura entegrasyonu | 6 | Ü6.3 |
| Ü6.5 | Deneme ve özellik bayrakları, "Pro" rozetleri, Hakkında + kaynak bağlantısı + NOTICE | 4 | Ü6.2 |
| Ü6.6 | Web görüntüleyici ürünü: Dalga 4C `inceleme-modu` üzerine, özel alan adı, dar CSP, HSTS | 6 | Dalga 4C |
| Ü6.7 | Team: koltuk yönetimi, toplu fatura | 5 | Ü6.2 |
| Ü6.8 | Yasal sayfalar (ön bilgilendirme, mesafeli satış, KVKK, çerez paneli, künye) teknik uygulaması | 2 | Avukat metinleri |
| Ü6.9 | Bulut proje deposu ve paylaşım (premium çekirdek değer) | 15 | Ü6.1 |

**Ü7 — Güvenlik sertleştirme (≈ 22 g; Ü0 ve Dalga 4 çekirdeğindekiler hariç)**: O-1, O-2, Y-4 (fuse, imza, noter, SHA256SUMS), O-6, imzalı güncelleme kanalı, D maddeleri, ayrıştırıcı fuzzing; beta öncesi dış sızma testi (dış hizmet).

**Ü8A — PR özellikleri, 1.0 için (≈ 38 g):** Revizyon etki raporu, ön kontrol, tek tık proje dosyası, reaktif ceza hesaplayıcısı. **Ü8B (1.0 sonrası, ≈ 85–110 g):** plandan projeye sihirbazı, saha modu, periyodik kontrol, şifreli sunum bağlantısı, tedarikçi fiyat kanalları.

### 8.2 Dalga 4 ile birleşme: ne sürsün, ne dursun

Gerekçe: AutoCAD eşliği olmadan ürün satılamaz; yol aydınlatmasının devamı, gün ışığı, ortak çalışma, render ve kesin B-rep ise niş ve satın alma kararını değiştirmez. Bunlar ticari geri bildirimle yeniden önceliklendirilmeli.

| Karar | Birimler | Efor | Gerekçe |
|---|---|---|---|
| **Sürdür (Dalga 4 çekirdeği)** | 4B kalanı (ortak çalışma çizim bağı, AI CAD araçları, PWA, 487 metin çevirisi) | 18 | Yarım duran birimler; yarım bırakmak risk. AI CAD araçları PR iddiasını dürüst kılar |
| | 4C: `agent-keys-privacy` (5), `agent-tools-elec` (8), `pwa-dosya` (6), `mobil-bellek` (6), `inceleme-modu` (7) | 32 | Güvenlik (safeStorage), PR #6, web'de yerinde kayıt, DoS koruması, **ücretsiz web görüntüleyicinin temeli** |
| | 4D: `agent-ui` (6), `plugin-sandbox-hardening` (5) | 11 | Yapay zekâ önerisi + onay arayüzü; güvenlik O-7 |
| **Toplam sürdürülen** | | **61** | |
| **Ertele (1.0 sonrası, ticari geri bildirimle)** | Yol aydınlatması devamı: TI/REI, enerji, kavşak, arayüz, optimizasyon, doğrulama, rapor, besleme | 38 | Mevcut EN 13201 + TEDAŞ profili PR için zaten yeterli |
| | Gün ışığı: gölgeleme, radyozite, arayüz, DC matrisi, EN 17037, doğrulama, yıllık metrikler, LENI | 56 | Elektrik projecisinin satın alma kararında ikincil |
| | Ortak çalışma: varlık, geri alma, tutarlılık, oturum arayüzü, çevrimdışı birleştirme, benzetici, LAN | 49 | Ekip özelliği; Team kademesiyle birlikte ve sunucu tasarımıyla ele alınmalı |
| | Mağaza: yayımcı araçları, istemci, Electron köprüsü, katalog CI, arayüz, web | 33 | Tedarikçi fiyat kanalı (PR #10) gelince yeniden açılır |
| | Render: gerçekçi raster, Blender paketi, yerel Blender, kendi render düğümü | 30 | Gösterim değeri var, satış değeri düşük |
| | Kesin B-rep: OCCT arka ucu, seçim, STEP, teknik resim görünüşleri, modelleme işlemleri | 40 | Mekanik/pano 3B için; 2B AutoCAD eşliğinden sonra |
| | `mcp-server` (6), `agent-eval` (6), `inceleme-yorum` (8), `mobil-e2e` (4) | 24 | `inceleme-yorum` saha modu (Ü8B) ile birlikte döner |
| **Toplam ertelenen** | | **270** | 61 + 270 = 331 g |

### 8.3 Toplam efor ve takvim

| Kapsam | Efor |
|---|---|
| Ü0 + Ü1 + Ü2 + Ü3 + Ü4 + Ü5 + Ü6 + Ü7 + Ü8A | ≈ 3,5 + 86 + 140 + 119 + 66 + 95 + 60 + 22 + 38 = **≈ 630 g** |
| Dalga 4 çekirdeği | **61 g** |
| **Ticari 1.0 toplamı** | **≈ 690 g** |
| 1.0 sonrası: Ü8B + ertelenen Dalga 4 + düşük/orta kalanlar (dinamik blok çalıştırma, TABLE düzenleme, ilişkili dizi, HLR, plot style editörü, LISP/ActiveX) | ≈ 85–110 + 270 + ≈ 70 = **≈ 425–450 g** |

**Takvim varsayımları:** haftalık kota ≈ 140–150 plan günü. Hafta başına **≈ 120 g** planlanıyor; kalan pay inceleme-düzeltme turları, 12 dil çevirisi ve AutoCAD/ODA ile elle doğrulama için. AutoCAD eşliği işleri hesap modüllerinden daha çok arayüz ve elle deneme gerektirdiği için Dalga 4A/4B hızına göre daha yavaş olabilir. 690 / 120 ≈ 5,8 hafta + 1 hafta tampon.

| Hafta | Tarih | İş | Plan eforu |
|---|---|---|---|
| H1 | 2026-12-21 → 12-27 | Ü0, 4B kalanı, Ü1 (tamamı), Ü2.1, **DWG PoC** | ≈ 118 g |
| H2 | 12-28 → 2027-01-03 | Ü2.2–Ü2.9 (PoC sonucuna göre Ü2.6 yolu) | ≈ 100 g |
| H3 | 01-04 → 01-10 | Ü2.10–Ü2.11, Ü3.1–Ü3.6 | ≈ 98 g |
| H4 | 01-11 → 01-17 | Ü3.7–Ü3.9, Ü4 | ≈ 117 g |
| H5 | 01-18 → 01-24 | Dalga 4C/4D çekirdeği (43 g), Ü5.1–Ü5.4 | ≈ 93 g |
| H6 | 01-25 → 01-31 | Ü5.5–Ü5.9, Ü6.1–Ü6.5 | ≈ 73 g |
| H7 | 02-01 → 02-07 | Ü6.6–Ü6.9, Ü7, Ü8A | ≈ 88 g |
| Tampon | 02-08 → 02-14 | Gidiş-dönüş test kümesiyle tam tur, düzeltmeler, çeviri, sürüm adayı | — |

| Kilometre taşı | Tarih |
|---|---|
| "AutoCAD kullanıcısı rahat eder" ara sürümü (Ü0 + Ü1 + OLE hızlı düzeltmesi) | ≈ 2026-12-28 |
| Gidiş-dönüş ara sürümü (Ü2) | ≈ 2027-01-07 |
| Kod tamamlanma | ≈ **2027-02-07** |
| Kapalı beta (10–20 mühendislik bürosu) | ≈ **2027-02-15** |
| Ticari 1.0 | iyimser 2027-02-22 · **gerçekçi 2027-03-01 – 03-15** · kötümser 2027-04 (DWG PoC başarısız ve ODA/R2000 kararı, ya da sertifika/ödeme başvurularında gecikme) |

Takvimi kod dışı işler de belirler; bunlar **bugün** başlamalı: şirket/vergi kaydı ve mali müşavir, iyzico ve Paddle başvuruları (2–4 hafta), Windows imza (Azure Trusted Signing) ve Apple Developer hesabı (1–3 hafta), TÜRKPATENT başvurusu, avukatla yasal metinler, alan adı.

---

## 9. Sahibin vermesi gereken kararlar

1. **Lisans modeli.** (a) GPL + imzalı yapı/güncelleme/destek, (b) açık çekirdek, (c) tam tescilli, (d) sunucu tarafı premium. **Öneri: (a) + (d); (b) için LibreDWG'yi ayrı süreçli dönüştürücüye taşıma hazırlığı, avukat onayından sonra.**
2. **"Arayüz koruma"nın tanımı.** İstemcide gerçek kilit GPL altında mümkün değil. **Öneri: hesap + sunucu imzalı yetki belirteci + özellik bayrakları + resmî imza + marka; gizleme ve GPL'e aykırı EULA yok.**
3. **Fiyatlar.** **Öneri: Standard 1.649 TL/ay – 12.999 TL/yıl, Pro 6.399 TL/ay – 48.999 TL/yıl, Team 41.999 TL/koltuk/yıl; ilk 12 ay %40 kurucu müşteri indirimi.** Autodesk TL fiyatları sepette teyit edilmeli.
4. **Yıllık plan kurgusu (Abonelik Yön. md. 13).** **Öneri: yenileme öncesi açık onay alan yıllık plan; aylık plan belirsiz süreli. Avukat onayıyla.**
5. **Ödeme sağlayıcıları.** **Öneri: Türkiye için iyzico (yedek PayTR), yurt dışı için Paddle; Stripe ve Lemon Squeezy yok.**
6. **Ticari ürün adı ve logo.** Bugün "VoltCAD Viewer", logo paketi "VoltGuard". **Öneri: tek ad "VoltCAD" (alt ürünler: VoltCAD Viewer, VoltCAD Pro); VoltGuard logosu VoltCAD markasıyla kullanılacaksa marka başvurusu bu birleşimle.**
7. **Dalga 4 kapsamı.** **Öneri: §8.2'deki 61 g'lik çekirdek sürsün, 270 g ertelensin.**
8. **Güvenlik sırası.** Sahibin sırasında güvenlik 7. **Öneri: Y-1, Y-2, Y-3 (3,5 g) ilk haftaya alınsın; geri kalanı Ü7'de.**
9. **DWG stratejisi.** **Öneri: ilk hafta 5 g'lik LibreDWG yerinde düzenleme PoC'si; başarısızsa R2000 yerinde düzenleme ile 1.0, ODA SDK kararı 1.0 sonrasına.**
10. **Birincil kayıt biçimi.** **Öneri: açılan sürümü koru; yeni çizimde DWG 2018 (PoC başarılıysa), değilse DXF 2018 + DWG 2000 dışa aktarım.**
11. **Ücretsiz web görüntüleyicinin sınırı.** **Öneri: görüntüleme, ölçüm, katman, pafta, yazdırma/PDF; kayıt ve düzenleme yok; özel alan adında.**
12. **Deneme süresi.** **Öneri: 30 gün + bir kez 14 gün, kartsız.**
13. **Satış öncesi doğrulama kapısı.** **Öneri: gidiş-dönüş test kümesi (AutoCAD üretimi gerçek dosyalar) ve ODA FileConverter denetimi yeşil olmadan "AutoCAD ile uyumlu" denmesin.**
14. **Şirket yapısı ve vergi.** **Öneri: satıştan önce şirketleşme (mali müşavirle), e-Arşiv entegratörü baştan.**
15. **İç belge düzeltmesi.** **Öneri: Dalga 4 planı §5'teki "lisans anahtarı GPL'e aykırı" ifadesi düzeltilsin** (GPL denetimi yasaklamaz; yalnız atlatma yasağı uygulanamaz).

---

### Kaynaklar (erişim 2026-12-21)

- GPLv3: https://www.gnu.org/licenses/gpl-3.0.html · GPL SSS: https://www.gnu.org/licenses/gpl-faq.html · Selling Free Software: https://www.gnu.org/philosophy/selling.html · JavaScript Trap: https://www.gnu.org/philosophy/javascript-trap.html · QCAD lisansı: https://qcad.org/en/license
- Autodesk: https://www.autodesk.com/tr/compare/autocad-vs-autocad-lt · https://www.autodesk.com/small-business/plans-pricing · BricsCAD: https://www.bricsys.com/bricscad-pro · ZWCAD: https://www.zwsoft.com/tr/product/zwcad/pricing · DraftSight: https://draftsight.com · nanoCAD: https://nanocad.com/buy/nanocad-pro · DIALux: https://www.dialux.com/en-GB/pricing
- Ödeme: https://www.iyzico.com/fiyatlandirma · https://www.paddle.com/pricing · https://stripe.com/global · https://www.lemonsqueezy.com/blog/2026-update
- Mevzuat: Mesafeli Sözleşmeler Yön. https://resmigazete.gov.tr/eskiler/2014/11/20141127-6.htm · Abonelik Sözleşmeleri Yön. https://www.mevzuat.gov.tr/MevzuatMetin/yonetmelik/7.5.20480.htm · KVKK: https://www.kvkk.gov.tr · ETBİS: https://www.eticaret.gov.tr · İYS: https://iys.org.tr · TÜRKPATENT: https://www.turkpatent.gov.tr
- Güvenlik: Electron Security Checklist https://www.electronjs.org/docs/latest/tutorial/security · Fuses https://www.electronjs.org/docs/latest/tutorial/fuses · OWASP API Top 10 2023 · RFC 8252, 8725, 9116
- Depo: `docs/arastirma/2026-12-13-dalga-4-plani.md`, `docs/PROJE-DURUMU.md`, `package.json`, `src/main.js`, `src/editor.js`, `src/dxfpass.js`, `src/dxf2004.js`, `src/geometry.js`, `src/pdf.js`, `electron/main.cjs`

### Sahibin verdiği kararlar (2026-12-21)

- **Lisans (1, 2):** GPL-3 korunur. Gelir modeli imzalı resmî sürüm, güncelleme/destek, marka ve sunucu tarafında çalışan premium özelliklerdir. "Arayüz koruma" hesap + sunucunun imzaladığı yetki belirteci + özellik bayraklarıdır.
- **Dalga 4 (7):** Yalnız §8.2'deki 61 g'lik çekirdek sürer. 270 g'lik kısım (yol devamı, gün ışığı, ortak çalışma, mağaza, render, kesin B-rep) 1.0 sonrasına ertelendi.
- **DWG (9):** İlk hafta 5 g'lik LibreDWG yerinde düzenleme PoC'si yapılır, sonuca göre yol seçilir. Excel/OLE hızlı düzeltmesi (Ü2.1) hemen yapılır.
- **Diğer kararlar (3, 4, 5, 6, 8, 10–15):** Önerilen (kalın) seçenekler kabul edildi.
