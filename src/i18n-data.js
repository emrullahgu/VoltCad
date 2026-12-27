// Veri metinlerinin GÖSTERİMDE çevirisi — VoltCAD ile gelen veri dosyalarındaki (data/**, src/rules/*.json) ve kodda kural
// ile üretilen Türkçe adlar (jenerik katalog açıklamaları, metraj kalemleri). Saf modül, DOM gerektirmez.
//
//   tData('Jenerik MCB 1P B eğrisi 6 kA (IEC 60898-1)')  → arayüz dilinde (şablonla: {p}, {c}, {k})
//   tData('Kullanıcının yazdığı metin')                  → AYNEN döner
//
// Kural: saklanan, karşılaştırılan ve çizime / rapora yazılan değer Türkçe kaynak metin olarak KALIR; yalnız ekrana basılırken
// tData() çağrılır. Yalnız burada kayıtlı (N_) metinler ve şablonlara uyan metinler çevrilir: kullanıcının yazdığı ya da
// dosyasından gelen metin çevrilmez. Yeni jenerik veri eklendiğinde metni de buraya ekleyin (tests/veri-metin.test.js denetler).
import { t, tc, N_, getLang, decimalSep, SOURCE_LANG } from './i18n.js';

/** Birebir metinler */
const EXACT = new Set([
  // data/catalog/generic — açıklama, kaynak, standart
  N_('Jenerik örnek VRLA hücre 2 V 200 Ah (C10, 1,80 V/hücre) — kurgusal, tipik değerler'),
  N_('Jenerik örnek Ni-Cd hücre 1,2 V 100 Ah (C5, 1,10 V/hücre) — kurgusal, tipik değerler'),
  N_('Jenerik örnek akü şarj doğrultucusu 110 V DC 50 A, 3 faz 400 V, 6 darbeli — kurgusal, tipik değerler'),
  N_('Jenerik örnek alev geçirmez LED armatür Ex db eb IIC T4 Gb — kurgusal'),
  N_('Jenerik örnek artırılmış emniyet LED armatür Ex ec IIB T4 Gc (yalnız Bölge 2) — kurgusal'),
  N_('Jenerik örnek artırılmış emniyet buat Ex eb IIC T6 Gb / Ex tb IIIC T85°C Db — kurgusal'),
  N_('Jenerik örnek toz ortamı armatürü Ex tb IIIC T100°C Db — kurgusal'),
  N_('Kurgusal örnek — tipik büyüklükler (üretici verisi değildir)'),
  N_('Kurgusal örnek — tipik Ex işareti (üretici / sertifika verisi değildir)'),
  N_('IEC 60947-4-1 kullanım kategorisi AC-3; değerler tipik çerçeve büyüklükleridir (kurgusal örnek)'),
  N_('IEC 60898-1 (eğri ve kesme kapasitesi noktaları, Ics/Icn oranı); modül genişliği DIN 43880 17,5 mm, ray EN 60715 TH35; gövde yüksekliği/derinliği tipik'),
  N_('IEC 60947-2 tanımlı noktaları; Icu/Ics, ani açma katı (10·In) ve kayıplar tipik'),
  N_('Tipik muhafaza ölçü ızgarası (G × Y × D); montaj plakası her yandan 35 mm içeride (kabul). IP/IK değeri üretici verisidir — kullanıcı girer'),
  N_('Tipik delikli pano kablo kanalı kesiti; et kalınlığı 2 mm kabul (net kesit = (G − 4)·(Y − 4))'),
  N_('IEC 60715 (EN 60715) TH35 montaj rayı: 35 × 7,5 mm ve 35 × 15 mm'),
  N_('Tipik TH35 sıra klemensi genişlikleri; IEC 60715 (EN 60715) TH35 montaj rayı: 35 × 7,5 mm ve 35 × 15 mm'),
  N_('IEC 61009-1 / IEC 60898-1 standart noktaları; ölçüler tipik'),
  N_('Tipik değerler: uk ≤ 630 kVA %4, > 630 kVA %6 (yaygın dağıtım uygulaması; IEC 60076-5 en küçük kısa devre empedansı ile uyumlu); Pk/P0 yaklaşık AB 548/2014 kayıp düzeyleri civarında, yuvarlatılmış'),
  N_('IEC 60228 (iletken)'),
  // data/demand
  N_('Genel sabit katsayılar (IEC tarzı örnek)'),
  N_('VoltCAD örnek değerleri (mühendislik varsayımı). IEC 60364 talep ve eşzamanlılığın belirlenmesini tasarımcıya bırakır; bu değerler hiçbir standart tablosundan alınmamıştır.'),
  N_('Her sınıfa sabit katsayı uygulanır (ks\'nin sınıf bazlı karşılığı).'),
  N_('Değerler örnektir; proje şartnamesine ve kullanım senaryosuna göre kullanıcı tarafından doğrulanmalıdır.'),
  N_('Yedek devreler talebe katılmaz (yedek kapasite ayrıca bırakılır)'),
  N_('Buton / anahtar'), // data/io-typicals.json
  N_('Kullanıcı kümesi şablonu (KURGUSAL örnek)'),
  N_('Kurgusal örnek — yalnız dört yöntemin (sabit, adede göre, yük kademeli, en büyük motor) biçimini gösterir. Gerçek projede kullanmayın; kendi değerlerinizle kopyalayıp düzenleyin.'),
  N_('Telifli talep tabloları VoltCAD ile dağıtılmaz; kullanıcı lisanslı kopyasındaki değerleri kendi kümesine girebilir.'),
  N_('Kurgusal: ilk 5 kVA × 1, kalanı × 0,3'),
  N_('Kurgusal: en büyük motor × 1,25, diğerleri × 1'),
  N_('Kurgusal: tali pano / daire adedine göre'),
  N_('TR iç tesisler — konut (kullanıcı doğrulamalı)'),
  N_('Elektrik İç Tesisleri Yönetmeliği, konutlarda eşzamanlılık (ilk 8 kW %60, kalanı %40). Yürürlükteki metin, değişiklikleri ve ilgili EDAŞ şartları kullanıcı tarafından birincil kaynaktan doğrulanmalıdır.'),
  N_('Yalnız konut (daire) kuralı yönetmelik pratiğinden alınmıştır; diğer sınıflar doğrulanmamıştır ve güvenli taraf olarak 1 kabul edilir.'),
  N_('Konut kuralı daire panosunun kendi devrelerine (pano sınıfı \'Konut\') uygulanır; daireler arası (bina) eşzamanlılık \'Tali pano beslemesi\' kuralına kullanıcı tarafından girilir.'),
  N_('Talep katsayıları mühendislik varsayımıdır; nihai değerleri yetkili mühendis ve EDAŞ belirler.'),
  N_('İlk 8 kW × 0,6, kalanı × 0,4 (doğrulanmalı)'),
  N_('Doğrulanmadı — 1 (güvenli taraf)'),
  N_('Yedek devrelerin gücü girilmişse talebe katılır (güvenli taraf)'),
  N_('Daireler / tali panolar arası eşzamanlılık: yönetmelik veya EDAŞ değerini kullanıcı girer (ör. adede göre)'),
  // data/regs/tr-lisanssiz.json
  N_('TR lisanssız üretim — bağlantı ön değerlendirme eşikleri (kullanıcı doğrulamalı)'),
  N_('Tek fazlı bağlanan evirici başına en büyük kurulu güç'),
  N_('AG seviyesinden bağlanabilecek toplam en büyük kurulu güç (üstü OG bağlantı)'),
  N_('Bağlanılan dağıtım trafosu anma gücüne göre toplam üretim payı'),
  N_('AG bağlantı noktasında üretimden kaynaklanan gerilim yükselmesi'),
  N_('OG bağlantı noktasında üretimden kaynaklanan gerilim yükselmesi (yaklaşık, S"kQ min ile)'),
  N_('En yüksek üretim / en düşük yükte bara gerilimi üst sınırı (anma gerilimine göre)'),
  N_('Depolama şarjı + en yüksek yükte bara gerilimi alt sınırı'),
  N_('Ters güç akışında trafo / kaynak yüklenmesi üst sınırı (Sr\'ye göre)'),
  N_('Bağlantı noktasından şebekeye verilebilecek en büyük güç (bağlantı anlaşması / ihracat sınırı)'),
  N_('Kullanıcı tanımlı bağlanabilirlik oranı: S"k,min (bağlantı noktası) / Σ Sr (üretim) en küçük değeri'),
  N_('Toplam kurulu gücün bağlantı noktası S"k,min değerine oranı üst sınırı (RES uygulaması)'),
  N_('Lisanssız üretim bağlantı usul ve esasları'),
  N_('Lisanssız üretim bağlantı usul ve esasları / EDAŞ bağlantı görüşü'),
  N_('Bağlantı usul ve esasları / EDAŞ bağlantı görüşü'),
  N_('EN 50160 AG besleme gerilimi değişimi'),
  N_('Mühendislik varsayımı (trafo anma gücü)'),
  N_('Bağlantı anlaşması / EDAŞ bağlantı görüşü'),
  N_('Kullanıcı tanımlı (yönetmelik tanımı doğrulanamadı)'),
  N_('EMO ikincil kaynağı (TEİAŞ RES uygulaması bildirimi)'),
  N_('doğrulanmalı'),
  N_('4.2.2 (doğrulanmalı)'),
  N_('Sık kullanılan uygulama değeri; yürürlükteki düzenleme ve EDAŞ şartı ile doğrulanmalı.'),
  N_('Bağlantı gerilim seviyesi eşiği; değer kullanıcı tarafından girilir (koda gömülmedi).'),
  N_('Örnek değer; trafo kapasitesi ve önceki bağlantılar EDAŞ tarafından ayrıca değerlendirilir.'),
  N_('Avrupa AG bağlantı uygulamalarındaki tipik değer; TR karşılığı doğrulanmalı.'),
  N_('Avrupa OG bağlantı uygulamalarındaki tipik değer; TR karşılığı doğrulanmalı.'),
  N_('Tesis içi baralar için mühendislik sınırı.'),
  N_('Yalnız depolama (BESS) varsa değerlendirilir.'),
  N_('Ters akışın kendisi bilgi bulgusudur; yüklenme bu değeri aşarsa bulgu şiddeti uygulanır.'),
  N_('Değer projeye özgüdür; GESBAGLANTI \'İhracat sınırı\' alanı bu değerin önüne geçer.'),
  N_('Alan raporlarındaki Ik3/In tanımı doğrulanamadı; oranı ve eşiği kullanıcı tanımlar.'),
  N_('Yalnız rüzgâr santrali uygulaması olarak bildirilmiştir; GES/BESS için varsayılan kapalı.'),
  // data/regs/harmonic-limits
  N_('IEC TR 61000-3-6 gösterge planlama seviyeleri (OG, YG-ÇYG) ve toplama üsleri'),
  N_('Şönt kondansatör sürekli çalışma sınırları (IEEE 18-2012)'),
  N_('IEEE 519-2022 — PCC gerilim ve akım bozulma sınırları (≤ 69 kV)'),
  N_('Türkiye mevzuatı için BOŞ şablon (kullanıcı doldurur)'),
  // data/regs/earthing
  N_('EN 50522 — izin verilen dokunma gerilimi UTp(tf)'),
  N_('EN 50522:2010 (TS EN 50522 karşılığı) — sürüm kullanıcı tarafından doğrulanmalı'),
  N_('EN 50522:2010 Ek B (izin verilen dokunma gerilimi eğrisi ve hesaplanmış değerler tablosu) — madde/tablo numarası lisanslı metinden doğrulanmalı'),
  N_('Noktalar arıza süresi tf [s] ile izin verilen dokunma gerilimi UTp [V] çiftleridir; aralarda log-log doğrusal enterpolasyon yapılır. Değerler yaygın yayımlanmış sayısal değerlerdir ve VoltCAD ekibince lisanslı metinle karşılaştırılmamıştır: projede kullanmadan önce standardın lisanslı kopyasından doğrulayın ve doğrulama kutusunu (TOPRAKYONTEM penceresinde) işaretleyin. Doğrulanmamış eğri kullanıldığında TOPRAK.VERI bulgusu üretilir.'),
  N_('TR Elektrik Tesislerinde Topraklamalar Yönetmeliği — izin verilen dokunma gerilimi UTp(tf)'),
  N_('Elektrik Tesislerinde Topraklamalar Yönetmeliği (Resmî Gazete 21.08.2001, sayı 24500) ve değişiklikleri — yürürlükteki metin kullanıcı tarafından doğrulanmalı'),
  N_('Yönetmelik eki \'izin verilen dokunma gerilimi – arıza süresi\' eğrisi (HD 637 S1 kökenli; EN 50522 eğrisiyle aynı DEĞİLDİR) — ek/şekil numarası doğrulanmalı'),
  N_('Bu profil BOŞ dağıtılır: yönetmelik eğrisinin sayısal noktaları VoltCAD tarafından birincil kaynaktan doğrulanamadığı için gömülmemiştir. Kullanıcı TOPRAKYONTEM penceresinde yönetmelikten okuduğu (tf [s]; UTp [V]) noktalarını girer, kaynağı yazar ve doğruladığını işaretler. Eğri girilmeden bu profil seçilirse elle girilen UTp kullanılır; o da yoksa TOPRAK.VERI bulgusu üretilir.'),
  // data/regs/emergency, src/rules/en1838.json
  N_('Genel (ofis, işyeri, eğitim)'),
  N_('Konaklama / uyuma amaçlı (otel, yurt, hastane yatakhanesi)'),
  N_('Toplanma amaçlı (sinema, tiyatro, AVM, spor salonu)'),
  N_('Yüksek bina / yer altı katlı otopark'),
  N_('EN 12464-1:2021 §5.4 (ızgara) — madde numarası araştırma belgesine göre, metinden doğrulanmalı; 2011 baskısında §4.4'),
  N_('VoltCAD örnek kural tablosu (doğrulanmamış)'),
  N_('Kullanıcı CSV iklim verisi'),
  N_('EN 50172:2004 madde yapısı; EN 50172:2024 baskısının farkları DOĞRULANMADI'),
  N_('EN 1838:2013 değerleri (2024 farkları doğrulanmalı)'),
  // data/macros/generic
  N_('DOL yol verme (doğrudan)'),
  N_('Doğrudan yol verme: ana kontaktör -Q (3 kutup), motor -M, durdurma -S (açan) / başlatma -S (kapayan) butonları, mühürleme kontağı ve çalışıyor lambası -H. Besleme L1, L2, L3 ve N kesinti noktalarıyla gelir. Koruma (motor koruma şalteri / aşırı yük rölesi) üst devrede varsayılmıştır. Değerler örnektir; kurgusaldır.'),
  N_('Priz devresi (L, N, PE)'),
  N_('Priz devresi: pano klemensleri -X (L, N, PE), zincirleme beslenen 1–3 priz (-XD, uçlar L / N / PE klemens işlevleri). Tek hat görünüşünde otomatik sigorta -F ve isteğe bağlı kaçak akım rölesi. ADET ve RCD değerleri koşullu nesneleri seçer. Değerler örnektir; kurgusaldır.'),
  N_('Yıldız / üçgen yol verme'),
  N_('Yıldız / üçgen yol verme: hat kontaktörü -Q (ana), yıldız kontaktörü -Q:2, üçgen kontaktörü -Q:3, zaman rölesi -K (gecikmeli açan / kapayan), karşılıklı kilitleme. Motorun ikinci sargı uçları (U2, V2, W2) motor DT\'sindeki klemens işlevleriyle gösterilir. Değerler örnektir; kurgusaldır.'),
  N_('VoltCAD jenerik örnek (kurgusal; üretici / standart grafiği ya da verisi içermez)'),
  N_('motor'), N_('priz'),
  N_('Çok hatlı (güç + kumanda)'), N_('Tek hat'), N_('Çok hatlı (klemensli)'), N_('Tek hat / tesisat'),
  N_('Genel priz hattı — 3 priz (örnek)'), N_('Islak hacim — 2 priz, KAK (örnek)'), N_('Tek priz, KAK yok (örnek)'),
  N_('Motor gücü'), N_('Motor anma akımı'), N_('Sigorta anma akımı'), N_('Kablo'), N_('Priz adedi (1–3)'), N_('Kaçak akım rölesi (evet / hayır)'), N_('Yıldız süresi'),
  // data/arcflash
  N_('15 kV metal mahfazalı hücre'), N_('15 kV motor kontrol merkezi'), N_('5 kV hücre (914 mm)'), N_('5 kV hücre (1143 mm)'), N_('5 kV motor kontrol merkezi'),
  N_('AG şalt hücresi (ACB)'), N_('AG MCC (sığ, derinlik ≤ 203 mm)'), N_('AG dağıtım panosu (sığ, derinlik ≤ 203 mm)'), N_('AG MCC'), N_('AG dağıtım panosu'),
  N_('Kablo buat kutusu (sığ)'), N_('Kablo buat kutusu'),
  // data/io-typicals.json
  N_('ÖRNEK / GENEL VERİ: sinyal sayıları yaygın proje alışkanlığından kendi ifademizle derlenmiş başlangıç değerleridir; hiçbir üreticinin ya da standardın tablosu değildir. Projeye göre düzenleyin (IOSAYIM penceresinde adetler ve yedek oranı değiştirilebilir).'),
  N_('Motor yol verici (direkt, tek yön)'), N_('Motor yol verici (çift yön)'), N_('Motor yol verici (yıldız-üçgen)'), N_('Frekans konvertörlü sürücü (kablolu sinyaller)'),
  N_('Kontaktör / röle (komut + geri bildirim)'), N_('Kesici durum izleme'), N_('Aç/kapa vana (iki sınır anahtarı)'), N_('Oransal vana'), N_('Sinyal lambası'),
  N_('Seviye / basınç anahtarı'), N_('Analog ölçüm vericisi (4–20 mA)'), N_('Sıcaklık algılayıcı (PT100)'), N_('Dedektör / alarm girişi'), N_('Sayaç (darbe çıkışı)'), N_('Isıtıcı (komut + termostat)'),
  // data/plc-addr
  N_('Bayt-bit adresleme (%I0.0 · %IW64)'),
  N_('Sayısal kanallar bayt.bit (8 bit), analog kanallar bayt numarasıyla 16 bitlik sözcük (%IW64 = 64. ve 65. baytlar). Analog alan 64. bayttan başlar. Genel şablon; hiçbir üreticinin resmî adres tablosu değildir.'),
  N_('Boyut önekli IEC adresleme (%IX0.0 · %IW0)'),
  N_('Sayısal kanallar X önekiyle bayt.bit; analog kanallar sözcük numarasıyla (%IW3 = 6. ve 7. baytlar). Sayısal ve analog kartlar aynı adres alanını sırayla paylaşır. Genel şablon.'),
  N_('Hiyerarşik raf.yuva.kanal (%IX1.3.0)'),
  N_('Adres kartın fiziksel konumundan türetilir: raf.yuva.kanal (IEC 61131-3\'ün çok alanlı hiyerarşik adresi). Sayaç kullanılmaz; çakışma ancak aynı raf/yuva iki kez kullanılırsa olur. Genel şablon.'),
  N_('Sözcük-kanal adresleme (%I0.00 · %IW1)'),
  N_('Her sözcük 16 kanaldır: sayısal adres sözcük.kanal (00–15, iki haneli); analog kanal bir sözcük kaplar. Kartlar giriş ve çıkış alanında ayrı ayrı sözcük sınırından sıralanır. Genel şablon.'),
  // data/iec81346-2.json
  N_('Birden çok ana amaçlı nesne'), N_('Algılama / ölçme'), N_('Depolama'), N_('Işınım / ısı verme'), N_('Doğrudan koruma'), N_('Akış başlatma / üretme'), N_('Yeni ürün üretme'),
  N_('Sinyal / bilgi işleme'), N_('Mekanik hareket enerjisi'), N_('Bilgi sunma'), N_('Denetimli anahtarlama / değiştirme'), N_('Sınırlama / kararlı tutma'), N_('Elle işlemi sinyale çevirme'),
  N_('Tür korunarak dönüştürme'), N_('Konumda tutma'), N_('Malzeme işleme'), N_('Bir yerden başka yere iletme'), N_('Bağlama'),
  N_('Elektrik enerjisini kapasitif depolama'), N_('Işık üretme (aydınlatma)'), N_('Aşırı gerilime karşı koruma'), N_('Aşırı akıma karşı koruma'), N_('Elektrik enerjisi üretme'),
  N_('Elektrik sinyali işleme'), N_('Elektrik motoruyla hareket'), N_('Görsel gösterge / ölçü değeri sunma'), N_('Elektrik enerjisini anahtarlama / değiştirme'), N_('Elektrik enerjisini ayırma'),
  N_('Devreyi topraklama'), N_('Elle işlemi elektrik sinyaline çevirme'), N_('Elektrik enerjisini dönüştürme (trafo)'), N_('Alçak gerilim enerjisi iletme'), N_('Sinyal iletme'), N_('Elektrik enerjisi bağlantısı'),
  // data/mvcable, data/atex, data/pv
  N_('ÖRNEK XLPE 6/10 kV 3x150/25 Cu, damarlar ayrı ekranlı (kurgusal)'),
  N_('Örnek gaz A (kurgusal, IIA)'), N_('Örnek gaz B (kurgusal, IIB)'), N_('Örnek gaz C (kurgusal, IIC)'), N_('Örnek buhar D (kurgusal, düşük tutuşma sıcaklığı)'),
  N_('Örnek toz E (kurgusal, IIIB)'), N_('Örnek iletken toz F (kurgusal, IIIC)'),
  N_('Havada tek kablo'), N_('Yüzey üzerinde tek kablo'), N_('Yüzey üzerinde bitişik iki kablo (+/− yan yana)'),
  // data/pv/tr-checklist.json (denetim listesi penceresi)
  N_('KULLANICI DOĞRULAMALI. Maddeler VoltCAD ekibinin kendi sözleriyle yazılmış hatırlatmalardır; mevzuat metni değildir ve resmî başvuru formu yerine geçmez. Dayanaklarda yalnız yönetmelik adı, Resmî Gazete tarihi/sayısı ve (biliniyorsa) madde numarası verilir; madde numaraları ve yürürlükteki değişiklikler birincil kaynaktan (mevzuat.gov.tr, EPDK, ilgili EDAŞ) doğrulanmalıdır. 2025–2026 yönetmelik değişiklikleri ve EPDK kararları bu dosyada esas alınmamıştır (doğrulanmadı). Hiçbir eşik değeri bu dosyadan koda gömülmez.'),
  N_('Bağlantı başvurusuna verilen bağlantı görüşü / çağrı yazısının tarih ve sayısı proje kapağında belirtildi; projedeki kurulu güç bu yazıyla uyumlu.'),
  N_('AC kurulu güç (kWe) ve DC kurulu güç (kWp) kapakta, tek hat şemasında ve hesaplarda aynı değerlerle verildi.'),
  N_('Üretim tesisinin ilişkilendirildiği tüketim tesisi (abone / tesisat no.) ve bağlantı noktası tanımlandı.'),
  N_('Proje müellifinin yetki / oda kayıt bilgileri ve imza alanları eklendi.'),
  N_('Proje dosyasında vaziyet planı, çatı / arazi yerleşim planı, tek hat şeması, hesap raporu ve malzeme listesi bulunuyor.'),
  N_('Kablo hesabı akım taşıma, gerilim düşümü, güç kaybı ve kısa devre etkilerini kapsıyor.'),
  N_('Modül ve evirici veri sayfaları ile ürün uygunluk belgeleri (modül: IEC 61215 / 61730; evirici: IEC 62109 ve şebeke bağlantı uyumluluğu) dosyaya eklendi.'),
  N_('En düşük saha sıcaklığında string açık devre gerilimi evirici ve modül sınırlarının altında; MPPT penceresi sağlanıyor.'),
  N_('Paralel string sayısına (Np) göre string aşırı akım koruması gereksinimi değerlendirildi; gerekiyorsa gPV sigorta anma değeri ve gerilimi seçildi.'),
  N_('DC kabloları FV kablosu (EN 50618, H1Z2Z2-K) olarak seçildi; düzeltilmiş akım taşıma kapasitesi gerekli akımın üstünde.'),
  N_('DC gerilim düşümü proje sınırının altında; kablo kayıpları rapora yazıldı.'),
  N_('Evirici DC girişinde (ve birleştirici kutu çıkışında) DC yük ayırıcı var; anma gerilimi ve akımı yeterli.'),
  N_('DC kablo güzergâhları (artı / eksi ayrımı, UV ve mekanik koruma, döngü alanının küçük tutulması) planda gösterildi.'),
  N_('Evirici çıkış kesicisi, AC kablo kesiti ve gerilim düşümü hesaplandı; ana kesici toplam evirici akımına göre seçildi.'),
  N_('Çift yönlü sayaç ve ölçü düzeni (akım trafosu, sayaç panosu) ilgili dağıtım şirketinin şartlarına göre gösterildi.'),
  N_('Şebeke ara yüz koruması (gerilim / frekans koruması, ada çalışma önleme) ve ayarları bağlantı görüşüne uygun.'),
  N_('DC aşırı gerilim koruması (SPD) tipi, Ucpv, Iscpv ve koruma seviyesi seçildi; uzun DC hatlarda modül tarafı SPD değerlendirildi.'),
  N_('AC tarafında bağlantı panosunda (ve gerekiyorsa evirici çıkışında) SPD öngörüldü.'),
  N_('Yangın güvenliği: DC ayırma imkânı, uyarı etiketleri, çatıda erişim / bakım yolları değerlendirildi.'),
  N_('Modül çerçeveleri ve taşıyıcı konstrüksiyon eşpotansiyel / koruma topraklamasına bağlandı; iletken kesitleri verildi.'),
  N_('Yapıda dış yıldırımlık varsa FV dizi ile ayırma mesafesi değerlendirildi; sağlanamıyorsa doğrudan bağlantı ve Tip 1 SPD öngörüldü.'),
  N_('Topraklama direnci ölçüm raporu / hesabı dosyaya eklendi.'),
  N_('Çatı uygulamasında taşıyıcı sistemin ek yükü (modül, konstrüksiyon, rüzgâr, kar) yetkili inşaat mühendisince değerlendirildi.'),
  N_('Devreye alma ölçümleri (string Voc / Isc, polarite, yalıtım direnci, topraklama sürekliliği) ve kabul tutanağı planlandı.'),
  // src/rules/*.json (aydınlatma)
  N_('Örnek görev profili A (kurgusal, doğrulanmamış)'), N_('Örnek görev profili B (kurgusal, doğrulanmamış)'), N_('Örnek görev profili C (kurgusal, doğrulanmamış)'),
  N_('Örnek dış görev profili D1 (kurgusal, doğrulanmamış)'), N_('Örnek dış görev profili D2 (kurgusal, doğrulanmamış)'), N_('Örnek dış görev profili D3 (kurgusal, doğrulanmamış)'),
  N_('Korunan karanlık alan (ör. karanlık gökyüzü parkı)'), N_('Doğal, çok karanlık çevre'), N_('Kırsal, düşük parlaklıklı çevre'), N_('Banliyö, orta parlaklıklı çevre'), N_('Kent merkezi, yüksek parlaklıklı çevre'),
  N_('Büro'), N_('Eğitim'), N_('Spor tesisi'), N_('İmalat'),
  N_('Elle aç / kapa'), N_('Elle aç / kapa + otomatik toplu söndürme'), N_('Otomatik aç / karartarak kapa'), N_('Otomatik aç / otomatik kapa (varlık sensörü)'),
  N_('Elle aç / karartarak kapa'), N_('Elle aç / otomatik kapa (yokluk sensörü)'),
  N_('Gün ışığı kontrolü yok'), N_('Otomatik (aç / kapa)'), N_('Otomatik, gün ışığına bağlı karartma'),
  N_('Sabit aydınlık düzeyi kontrolü yok (FC = 1)'), N_('FC = MF·ln(1/MF)/(1 − MF) (MF doğrusal düşer)'), N_('Elle girilen FC'),
  // metraj / maliyet kalemleri (src/boqcost.js satır anahtarları)
  N_('Dağıtım panosu'), N_('Kablo kanalı / tava'), N_('Boru'),
  // öntanımlı paletteki makro açıklaması (src/palettes.js)
  N_('ISO 216 A3 kâğıt boyutu 420 × 297 mm (1:1), sol alt köşe 0,0 — mm, çizim birimine (INSUNITS) çevrilir'),
  // src/rules/en1838.json MF notu, en50172.json test adları
  N_('En düşük değerler anma süresinin sonunda ve sistem ömrü boyunca (kirlenme, yaşlanma) sağlanmalıdır: hesapta MF uygulanır. 0,8 proje kabulüdür, standart değeri değildir; akü sonu akı düşüşü acil akı faktörüne (BLF) dahildir. Doğrulanmalı.'),
  N_('Günlük gösterge denetimi (merkezi sistem)'),
  N_('Aylık işlev testi (kısa süreli)'),
  N_('Yıllık tam süre testi'),
]);

/** Yer tutuculu şablonlar: {ad} yerleri sayı / kod taşır, ondalık virgül gösterim diline çevrilir */
const TEMPLATES = [
  N_('Jenerik MCB {p} {c} eğrisi {k} kA (IEC 60898-1)'),
  N_('Jenerik kaçak akım korumalı MCB (RCBO) {p} {c} eğrisi tip {x} {i} mA {k} kA'),
  N_('Jenerik kaçak akım rölesi (RCCB) {p} tip {x}'),
  N_('Jenerik kompakt şalter {a} A çerçeve {p} termik-manyetik (IEC 60947-2), tipik {k} kA'),
  N_('Jenerik kontaktör {p} AC-3 {a} A, bobin {u}, {n} (IEC 60947-4-1), tipik'),
  N_('Jenerik sıra klemensi {s} mm² (genişlik {w} mm, tipik)'),
  N_('Jenerik yağlı dağıtım trafosu {s} kVA {g}, AG {u} V (tipik değerler)'),
  N_('Jenerik duvar tipi pano {s} mm (tipik ölçü ızgarası)'),
  N_('Jenerik dikili tip pano {s} mm (tipik ölçü ızgarası)'),
  N_('Jenerik TH35 montaj rayı {s} mm'),
  N_('Jenerik delikli kablo kanalı {s} mm (genişlik × yükseklik, tipik)'),
  N_('Jenerik örnek FV modülü {p} Wp, {n} yarım hücre mono-Si (kurgusal, tipik değerler)'),
  N_('Jenerik örnek üç fazlı FV eviricisi {p} kW, {n} MPPT (kurgusal, tipik değerler)'),
  N_('{k} {s} mm² — PVC yalıtımlı, PVC kılıflı bakır güç kablosu (jenerik)'),
  N_('{k} {s} mm² — PVC yalıtımlı, PVC kılıflı bakır tesisat kablosu (jenerik)'),
  N_('{k} {s} mm² — XLPE yalıtımlı, halojensiz kılıflı bakır güç kablosu (jenerik)'),
  N_('{k} {s} mm² — PVC yalıtımlı, PVC kılıflı alüminyum güç kablosu (jenerik)'),
  N_('R20: IEC 60228 en büyük DC direnç ({m}, sınıf 1/2 aynı değer); X: tipik {x} Ω/km; θmax: IEC 60364-5-52 Tablo 52.1 ({i})'),
  N_('R20: IEC 60228 en büyük DC direnç ({m}, sınıf 2); X: tipik {x} Ω/km; θmax: IEC 60364-5-52 Tablo 52.1 ({i})'),
  N_('{s} (tip {x} tanımı); In ve IΔn yaygın anma değerleri; ölçüler DIN 43880 modülü, tipik'),
  N_('ÖRNEK XLPE {u} kV {s} (kurgusal)'),
  N_('{p} kW (örnek)'),
  N_('Otomatik sigorta (MCB) {c} A {p}'),
  N_('Kaçak akım rölesi (KAK) {i} mA {x} tipi {p}'),
  N_('Kaçak akım korumalı otomatik sigorta (RCBO) {c} A {i} mA {x} tipi {p}'),
  N_('Kaçak akım rölesi (KAK) {i} mA {x} tipi 4P (pano girişi)'), N_('Aşırı gerilim koruma cihazı (SPD) Tip {type}'),
  N_('Pano ana şalteri {a} A'), N_('Transformatör {S} kVA'), N_('Jeneratör {S} kVA'), N_('Kesintisiz güç kaynağı (KGK) {S} kVA'), N_('FV evirici {S} kVA'), N_('Depolama eviricisi {S} kVA'),
  N_('{l} katmanı yoksa oluştur (ACI 1), geçerli yap, polyline çiz'),
].map((src) => ({ src, ...compile(src) }));

/** Yer tutucu değerinde izin verilen en uzun metin (rastgele kullanıcı cümlesi şablona uymasın) */
function compile(src) {
  const names = [];
  const re = src.split(/(\{\w+\})/).map((s) => {
    const m = /^\{(\w+)\}$/.exec(s);
    if (!m) return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    names.push(m[1]);
    return '([^;—()]{1,24}?)';
  }).join('');
  // en uzun sabit parça: düzenli ifadeyi boşuna denememek için ön eleme
  const probe = src.split(/\{\w+\}/).sort((a, b) => b.length - a.length)[0];
  return { names, re: new RegExp(`^${re}$`), probe };
}

const localNumber = (v) => { const sep = decimalSep(); return sep === ',' ? v : v.replace(/(\d),(\d)/g, `$1${sep}$2`); };
const cache = new Map();   // kaynak metin → {src, params} | null (dil bağımsız eşleme)

function lookup(s) {
  if (EXACT.has(s)) return { src: s, params: null };
  if (cache.has(s)) return cache.get(s);
  let hit = null;
  if (s.length < 400) {
    // daha özgül şablon (daha çok sabit metin) kazanır: "… tipi 4P (pano girişi)" ile "… tipi {p}" karışmasın
    for (const T of TEMPLATES) {
      if (!s.includes(T.probe) || (hit && hit.src.length >= T.src.length)) continue;
      const m = T.re.exec(s);
      if (m) hit = { src: T.src, params: Object.fromEntries(T.names.map((n, i) => [n, m[i + 1]])) };
    }
  }
  if (cache.size > 5000) cache.clear();
  cache.set(s, hit);
  return hit;
}

// Aynı sözcük başka yerde başka anlamda anahtar (lisans türü "Eğitim" → "Учебный"): bina kullanımı bağlamlı çevrilir
const CONTEXT = { Eğitim: () => tc('bina', 'Eğitim') };

/** Metin VoltCAD'in kendi verisinden mi (kayıtlı metin ya da şablon) */
export const isDataText = (s) => typeof s === 'string' && !!lookup(s);

/** Veri metnini arayüz dilinde gösterir; kayıtlı olmayan (kullanıcı) metin aynen döner */
export function tData(s) {
  if (typeof s !== 'string' || !s || getLang() === SOURCE_LANG) return s;
  if (Object.prototype.hasOwnProperty.call(CONTEXT, s)) return CONTEXT[s]();
  const hit = lookup(s);
  if (!hit) return s;
  return hit.params ? t(hit.src, Object.fromEntries(Object.entries(hit.params).map(([k, v]) => [k, localNumber(v)]))) : t(hit.src);
}

/** Kullanıcının da yazabileceği kısa, genel sözcük mü ("Büro", "motor", "Boru"): sayı / ayraç taşımayan kısa kayıtlı metin */
const isPlainWord = (s) => EXACT.has(s) && s.length <= 34 && !/[\d()—]/.test(s);
/**
 * Kaynağı belli olmayan AD (VoltCAD'in verisi de kullanıcının yazdığı da olabilir: talep profili, kural kümesi, yüklenen tablo).
 * tData gibi çevirir, ama genel sözcükleri çevirmez: kullanıcının "Büro" adlı profili "Office" görünmesin.
 */
export const tName = (s) => (typeof s === 'string' && isPlainWord(s) ? s : tData(s));
/** Metin bu şablon / kayıtlı metinlerden birinden mi geliyor (kaynak anahtarla karşılaştırır) */
export const dataSource = (s) => (typeof s === 'string' ? lookup(s)?.src ?? null : null);

/** Arama: aranan metin, Türkçe kaynakta ya da gösterilen çeviride geçiyor mu (küçük harfe Türkçe ve kök kuralla) */
export function matchesShown(query, ...texts) {
  const q = String(query ?? '').trim();
  if (!q) return true;
  const a = q.toLocaleLowerCase('tr'), b = q.toLowerCase();
  return texts.some((x) => { const s = String(x ?? ''); return s.toLocaleLowerCase('tr').includes(a) || s.toLowerCase().includes(b); });
}

/** Kayıtlı bütün kaynak metinler (sınama ve denetim için) */
export const dataTexts = () => ({ exact: [...EXACT], templates: TEMPLATES.map((x) => x.src) });
