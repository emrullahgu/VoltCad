# Zaman–akım (TCC) paketi — elektronik açma (LSIG), gG sigorta, kaplamalar, tolerans zarfı, seçicilik (Dalga 2c-7)

**Ne yapar:** Kaynaktan yüke sıralı AG koruma cihazlarının (MCB, kompakt termik-manyetik şalter, elektronik açma birimli kesici, gG/aM sigorta, kullanıcı / sayısallaştırılmış eğri) zaman–akım **tolerans zarflarını** log-log grafikte çizer; ayarları grafikte sürükleyerek değiştirmeye izin verir (kilitli cihazlar hariç); kablo hasar eğrisi, trafo ani akım ve dayanım noktası, motor yol alma eğrisi ve Ik maks / Ik min dikey çizgilerini kaplama olarak ekler; herhangi bir üst/alt cihaz çifti için seçicilik düzeyini (tam / kısmi / yok) ve seçicilik sınır akımını (Is) hesaplar, kilitsiz cihazlar için ayar önerir; kullanıcının içe aktardığı **üretici seçicilik tablosu** varsa onu esas alır. Sonuçlar SVG / PDF olarak dışa aktarılır, çizime yerleştirilir ve elektrik hesap raporuna eklenebilir.

## Komutlar ve kullanım

- **TCC** (ZAMANAKIM, AKIMEGRI, TCCVIEW; menü: Hesap → Koruma ve seçicilik → "Zaman–akım eğrileri ve seçicilik (TCC)…"): çalışma penceresi. `EGRI` adı çekirdekte SPLINE'ın Türkçe kısaltması olduğundan kullanılmaz.
  - Sol sütun: başlık, Un [V], Ik maks / Ik min [kA], Ik1 maks, toprak [kA] (en büyük toprak arızası akımı; boşsa ve Ik değerleri "Ik al" ile panodan alındıysa KISADEVRE sonucu kullanılır, bütün kaynakları biliniyorsa), ek pay Δt [s]; **Pano projesinden**: pano seçilip "Ik al" (Ik maks = I"k3 — IEC 60909 zinciri ya da elle girilen Ik3; Ik min = I"k1min faz-PE), "Ana şalteri ekle", "Devreyi ekle"; cihaz kartları (renk, ad, **kilit**, ↑/↓ sıra, açık JSON dışa aktarma, ✕); + MCB / + Kompakt TM / + ETU (LSIG) / + Sigorta / + Nokta tablosu / JSON içe aktar; **Katalogdan ekle** (KATALOG kütüphanesinde arama + In seçimi; `trip` verisinden model kurulur); kaplamalar (+ Kablo / + Trafo / + Motor, kontrol edilecek cihaz seçilebilir); tablolar (seçicilik CSV içe/dışa aktar, sigorta sınır noktası (gate) tablosu CSV).
  - Panodan alınan cihaz bir kopyadır, buradaki değişiklik panoya yazılmaz. Kopya panodaki ayardan ayrılırsa (burada ya da panoda değişirse) sonuçların üstünde, seçicilik satırında, Hesap sekmesinde, PDF'te ve raporda "panodaki ayardan farklı" yazar; **Panodaki değeri al** düğmesi panodaki ayarı yeniden kopyalar. rc.6'dan önce eklenen cihazlarda bu bağ yoktur: yeniden ekleyin. Devre ya da pano silinince bağ kopar, cihaz çalışmada kalır ve "panodaki karşılığı şimdi bulunamıyor" yazar; aynı numarayla açılan yeni devreye bağlanmaz, silme geri alınınca bağ geri gelir. Devre numarası ya da pano adı değişince programın verdiği ad ("A / 1 B10") da değişir, elle yazılan ad kalır.
  - Ayarlar: sayı alanı + adım sürgüsü (adımlar cihazın katalog listesinden, yoksa ön ayar dosyasından); S, I ve G "açık/kapalı" kutusuyla kapatılabilir. Ii girilmemişse kutu boştur ve kabul silik yazılır; kabul edilen değerle aynı olsa da ayarı yazınca kabul biter.
  - Sağ sütun: **etkileşimli grafik** — ○ sürükleme noktaları: L (6·Ir, tr) iki eksenli, S (Isd, tsd) iki eksenli, I (Ii) yatay, G (Ig, tg) iki eksenli; kompakt TM'de Ir ve Ii yatay. Bırakınca değer en yakın adıma oturur, **Shift** ile serbest değer. Sürükleme sırasında eksenler sabit kalır. Altında seçicilik tablosu (ardışık çiftler + "Çift ekle" ile seçilen herhangi bir üst/alt çift), ayar önerileri (**Uygula**), kablo / trafo / motor / sigorta kontrolleri.
  - Alt düğmeler: Kurgusal örnek (iki tıklamayla onay; gerçek ürün verisi değildir), SVG kaydet, PDF kaydet (A4 yatay: grafik + çift tablosu + kontroller + kabuller), Cihazlar JSON, Çizime yerleştir (sol alt köşe; sayı yazılırsa genişlik; **E-TCC** katmanına LWPOLYLINE/LINE/TEXT, tek geri alma adımı), "Elektrik hesap raporuna ekle".
- **Hesap sekmesi** → "Zaman–akım eğrileri ve seçicilik (TCC)": özet grafik, çift sonuçları, düğmeler.
- **Elektrik hesap raporu**: işaretliyse "Ek hesaplar" bölümünde cihaz tablosu (model/ayar/veri kaynağı), vektörel grafik, çift tablosu ve kontroller; "seçici değil" çiftleri ve UYGUN DEĞİL kontrolleri "Sonuç" listesine yazılır.
- **Kalıcılık:** çalışma projede (.vcad) saklanır; cihazlar açık JSON biçimindedir. Çizime yerleştirilen grafik sıradan DXF nesneleridir ve kendiliğinden yenilenmez: cihaz, ayar ya da kısa devre akımı sonradan değişirse MESAJLAR bunu yazar (`TCC.CIZIMESKI`), `SEMAGUNCELLE` grafiği yerinde yeniden çizer. Eski sürümde yerleştirilmiş grafik için "güncelliği kontrol edilemedi" yazılır.

## Veriler

Eğri, cihazın ayarlarından ya da katalogdaki nokta tablosundan (üretici eğrisi) çizilir. Nokta tablosunda bir dalda en az 2 nokta olmalı ve
noktalar anma akımının üstüne çıkmalıdır; yoksa noktalar yok sayılır, ayarlardan çizilir ve uyarı verilir.

Açık eğri biçimi `voltcad.tcc/1` (araştırma belgesi §4.5) — uygulama alanları `app` altında:

```json
{
  "schema": "voltcad.tcc/1",
  "device": {"catalogId": "user-mccb-250", "type": "MCCB", "In": 250,
             "settings": {"Ir": 0.8, "tr": 5, "Isd": 6, "tsd": 0.1, "i2tS": false, "Ii": 10, "Ig": null, "tg": null}},
  "parametric": {"model": "ETU-LSIG", "tol": {"L": [-0.1, 0.1], "S": [-0.1, 0.1], "I": [-0.15, 0.15]}, "tolT": {"S": [-0.1, 0.1]}},
  "curves": {"min": [], "max": [], "unit": "A"},
  "letThrough": {"i2t": [[10000, 1.2e5]], "i2tPre": [], "ipeak": [[10000, 9000]], "U": 400},
  "source": {"type": "user", "ref": "", "date": "", "license": ""},
  "app": {"id": "…", "name": "Q1", "locked": false}
}
```

<!-- geliştirici -->
- Modeller (`parametric.model`): `MCB-60898`, `TM-60947`, `ETU-LSIG`, `FUSE`, `POINTS`. `curves` doluysa parametrik modelin yerine nokta tablosu kullanılır (üretici / sayısallaştırılmış eğri). MCB / TM / ETU cihazında bunun için eğrinin en az bir dalında 2 nokta bulunmalı ve (birim A iken) noktalar In'in üstüne çıkmalıdır; aksi halde (ör. §4.5 örneğindeki `[[1,05, 7200]]` / `[[1,30, 7200]]` gibi tek noktalı, birimsiz geleneksel akım işaretleri) noktalar yok sayılır, parametrik model kullanılır ve uyarı verilir. Katalog ayar adımları ve L bölgesinin alma aralığı (varsayılan 1,05…1,30·Ir) açık JSON'da taşınır. `source.type`: standard, parametric, catalog, user, digitised.
- Programın verdiği cihaz adı ("gG 63 A", "C16") anma akımı ya da eğri değişince kendini yeniler. Sizin yazdığınız ad değişmez.
<!-- /geliştirici -->
- Ayarlar: Ir [×In], tr [s, 6·Ir'de], Isd [×Ir], tsd [s], Ii [×In], Ig [×In], tg [s]; `null` = kapalı. İsteğe bağlı cihaz alanları: `fuseSys` (sigorta gövdesi, `NH` / `D`), `icn3` (enerji sınıfı 3, Icn A); `letThrough.U` I²t değerinin gerilimi (V).
- Ortak bant arayüzü (`src/tcc/devices.js` `tripModel`): `tmin(I)` en erken açma (erime öncesi), `tmax(I)` en geç açma (toplam kesme), açmama = ∞; `pickLo/pickHi` alma akımları, `instI` kısa devre ("hızlı", t ≤ 0,1 s) bölgesinin başı, `breaks` düşey basamaklar, `handles` tutamaklar, `ground` (G). `deviceBand` 200 noktalı log ızgara + basamaklarla lo/hi poligonu üretir.
<!-- geliştirici -->
- Çalışma durumu (`src/tcc/study.js`): `{title, Un, devices[], overlays[{type:'cable'|'trafo'|'motor', dev, …}], Ik:{max, min, from, panel}, table[], gates[], extraPairs[{up, down}], dt, report}`.
<!-- /geliştirici -->
- Seçicilik tablosu satırı: `{up, down, Is_kA | total, backup_kA, source, date}`; kimlik katalog kimliği ya da cihaz adıyla eşleşir (önce birebir ad, sonra yalnız büyük/küçük harfi farklı olan, en son noktalaması farklı olan; en son durumda "yalnız ad benzerliğiyle eşleşti" yazar. Aynı yakınlıkta farklı sonuç veren satırlar varsa tablo kullanılmaz ve bildirilir).
- Toleranslar ve kabuller: `data/tcc/tolerance-presets.json` — **düzenlenebilir varsayılan** (standart noktaları dışındaki değerler proje kabulüdür).

## Bağıntılar ve standart maddeleri

- **Ara değer:** nokta tablolarında log-log uzayında monoton kübik Hermite (PCHIP, Fritsch–Carlson); aynı akımda iki nokta düşey basamaktır (basamakta düşük süre). Sigorta / nokta tablosunda son noktanın ötesi I²t sabit (t = t_son·(I_son/I)²) uzatılır.
- **Akım toleransı:** gerçek eğri anma eğrisinin akım ekseninde k = 1 + δ kaydırılmışıdır: t(I) = f(I/k). Azalan f için en erken eğri k = 1 + δ_alt, en geç eğri k = 1 + δ_üst ile. Bileşik açma: bölgelerin en küçüğü (ilk açan bölge açar), hem tmin hem tmax için ayrı ayrı.
- **MCB — IEC 60898-1 madde 8.6.1 (zaman-akım çalışma karakteristiği tablosu):** 1,13·In'de 1 sa içinde açmaz; 1,45·In'de 1 sa içinde açar; 2,55·In'de 1 s < t < 60 s (In ≤ 32 A) / 120 s (In > 32 A); ani açma B 3…5·In, C 5…10·In, D 10…20·In (alt sınırda t ≥ 0,1 s açmaz, üst sınırda t < 0,1 s açar). K ve Z bu standartta tanımlı değildir: K 8…14,4·In, Z 2…3,6·In, üretici belgelerindeki en düşük alt ve en yüksek üst sınır (uyarılı). Ani bölgede en erken / en geç süreler (0,003 / 0,01 s) çizim için kabuldür.
- **Kompakt TM — IEC 60947-2 madde 7.2.1.2, Tablo 6:** geleneksel açmama 1,05·Ir, açma 1,30·Ir (In ≤ 63 A: 1 sa, > 63 A: 2 sa); ani açma Ii ±%20. Isıl bölgenin ara biçimi üreticiye özgüdür: 6·Ir'deki süre bandı (varsayılan 4…15 s) **proje kabulü**, 6·Ir üzerinde I²t sabit; üretici eğrisi girilince yerine geçer.
- **ETU-LSIG (parametrik):**
  - L: t = tr·(6·Ir/I)² (I²t sabit), alma 1,05…1,30·Ir (IEC 60947-2 geleneksel akımları), akım toleransı ±%10 (varsayılan).
  - S: I > Isd·Ir'de sabit tsd; "I²t açık": t = max(tsd, tsd·(k·Ir/I)²), k = 10 (proje kabulü); akım ±%10, süre ±%10.
  - I: I > Ii·In'de ani açma (0,01…0,05 s kabulü), akım ±%15.
  - G: I > Ig·In'de tg (ya da I²t açık: t = max(tg, tg·(2·Ig/I)²)); ayrı (kesik-noktalı) eğri olarak çizilir ve çiftlerde ayrıca değerlendirilir.
  - ETU ve OG röleleri formülden üretildiğinden veri gerekmez (araştırma belgesi §4.5); toleranslar üretici beyanıdır.
- **Sigorta — IEC 60269-1 Tablo 2 (gG geleneksel süre ve akımlar):** In ≤ 4 A: Inf 1,5 / If 2,1·In (1 sa); 4 < In < 16 A: 1,5 / 1,9 (1 sa); 16 ≤ In ≤ 63 A: 1,25 / 1,6 (1 sa); 63 < In ≤ 160 A: 2 sa; 160 < In ≤ 400 A: 3 sa; > 400 A: 4 sa. Kontrol: Inf'te erime öncesi süre ≥ t_g, If'te kesme ≤ t_g. **Kapı (gate) değerleri** (IEC 60269-2) kullanıcı verisidir: `In;Imin10;Imax5;Imin01;Imax01` — Imin(10 s)'de erime öncesi ≥ 10 s, Imax(5 s)'te kesme ≤ 5 s, Imin(0,1 s)'de erime öncesi ≥ 0,1 s, Imax(0,1 s)'te kesme ≤ 0,1 s. Yalnız bir eğri verilirse diğeri akımda ±%10 kaydırmayla türetilir (proje kabulü, notla belirtilir). aM: yalnız kısa devre koruması.
- **Sigorta seçiciliği:** aşağıdaki "Sigorta seçiciliği (gG)" bölümünde.
- **Kablo — IEC 60364-4-43:2008 madde 434.5.2:** t = (k·S/I)², t ≤ 5 s (en geç açma 5 s'den uzunsa "DOĞRULANMALI": bu akımda kabloyu aşırı yük koruması korumalıdır, In ≤ Iz); k Tablo 43A: Cu PVC 115 (> 300 mm²: 103), Al PVC 76 (68), PVC 90 °C Cu 100 (86) / Al 66 (57), XLPE/EPR Cu 143 / Al 94, kauçuk 60 °C Cu 141 / Al 93, mineral PVC kılıflı 115, çıplak 135. Kontrol: Ik min ve Ik maks'ta koruyucunun en geç açma süresi ≤ (kS/I)²; açma < 0,1 s ise I²t ≤ k²S² (üretici I²t verisi yoksa "DOĞRULANMALI"). Aşırı yük (madde 433.1): I2 ≤ 1,45·Iz ve In/Ir ≤ Iz. I2: gG sigortada geleneksel erime akımı If (IEC 60269-1 Tablo 2, ör. In > 16 A için 1,6·In); MCB'de 1,45·In; TM / ETU'da 1,30·Ir; nokta tablosu cihazında en geç eğrinin ilk noktası (kabul). aM sigorta aşırı yük koruması sağlamadığından I2 kontrolü UYGUN DEĞİL verir.
- **Trafo — IEC 60076-5:2006 madde 4.1.2–4.1.3:** I = U/(√3·(Zt + Zs)), Zt = uk·U²/(100·Sr), Zs = U²/S"kQ (boşsa sonsuz şebeke); süre 2 s. Dayanım noktasından daha uzun sürelere I²t sabit uzatma ve mıknatıslanma ani akımı (12·Ir, 0,1 s) **proje kabulü**. Kontroller: ani akım noktasında tmin > t_ani; dayanım noktasında tmax ≤ tk.
- **Motor:** Ist = kst·In (varsayılan 7), tst (5 s); asimetrik tepe 1,8·Ist / 0,02 s **proje kabulü**. Kontrol: Ist'te ve tepe akımda koruyucunun en erken açma süresi eğrinin üstünde.
- **Ik çizgileri:** Ik maks (I"k3) ve Ik min (I"k1min) dikey kesikli çizgiler; pano projesinden alınır.

## Sigorta seçiciliği (gG)

Üstte ya da altta gG sigorta bulunan çift PANO, BOYUTLANDIR ve TCC'de aynı yöntemle değerlendirilir. Sonuç üçe ayrılır: **uygun** (tam seçici ya da yazılan akıma kadar), **uygun değil**, **kontrol edilemedi** (nedeni ve kanıtlanan sınır akımı yazılır).

**Hangi veri kullanılır (öncelik sırasıyla):** içe aktardığınız üretici seçicilik tablosu; girdiğiniz sigorta eğrisi, I²t ve tepe akımı değerleri; içe aktardığınız sınır noktası (gate) tablosu; hiçbiri yoksa standardın sınır değerleri. Sonuç hangisine dayandığını yazar.

**Standart sınır değerleri** bir ürünün eğrisi değildir: standarda uyan her gG sigortanın uymak zorunda olduğu sınırlardır. Program bunları yalnız en olumsuz yönde kullanır; sigorta en küçük sınırdan erken erimez, en büyük sınırdan geç kesmez. Sınırlar arasında tek ek bağıntı kullanılır: ısınan elemanın I²t değeri akım arttıkça artmaz. Bu zarfla kanıtlanamayan çift "uygun değil" değil, "kontrol edilemedi" sayılır; üreticinin tablosu daha yüksek sınır verebilir.

- **0,1 s ve üstü:** alt cihazın en geç açması üst cihazın en erken çalışmasından önce bitmelidir. Sigortada geleneksel akımlar Inf / If ile sınır noktaları (gate) Imin(10 s), Imax(5 s), Imin(0,1 s), Imax(0,1 s) kullanılır. Kompakt şalterin ısıl eğrisi girilmemişse (6·Ir süre bandı kabuldür) bu bölge kanıt sayılmaz. Otomatik sigortanın standart noktaları (1,13 / 1,45 / 2,55·In ve ani açma sınırları) arasında da eğri biçimi kabul edilmez; sınır noktası (gate) tablosu, ürün eğrisi ve KORUMA için aynıdır. Şalterin üretici eğrisi girilirse o kullanılır.
- **Sigorta üstte, kesici altta, 0,1 s'nin altı:** kesicinin geçirdiği en büyük I²t, sigortanın en küçük erime öncesi I²t'sinden küçük olmalıdır. Kesicinin değeri girilmemişse 0,1 s sınır noktasının üstü "kontrol edilemedi" olur, o akıma kadar seçici olduğu yazılır (ör. 63 A gG / B16: 450 A).
- **Enerji sınıfı 3:** B ve C eğrili, 63 A'e kadar otomatik sigortada TCC kartındaki "Enerji sınıfı 3, Icn" alanı şalterin üzerindeki işarete göre seçilir. EN 60898-1:2019 Ek ZA'nın sınırı Icn'e kadar, geçirilen I²t'nin daha düşük akımda daha büyük olmadığı kabulüyle kullanılır (ör. B16, 6 kA: 35 000 A²s; 160 A NH sigortayla 6 kA'e kadar tam). 2012'den önceki baskıya göre üretilmiş C eğrili şalter daha çok geçirebilir; böyle bir şalterde üreticinin değerini girin.
- **Kesici üstte, sigorta altta:** üst kesicinin en düşük ani açma akımına kadar süreler karşılaştırılır. Üstünde sigortanın geçirdiği tepe akımı, ani açma eşiğinin tepe değerini (√2 katı) aşmamalıdır; tepe akımı girilmemişse "kontrol edilemedi" denir. Ani açması kapalı, gecikmesi 0,1 s'den uzun elektronik birimde bu koşul aranmaz; cihazın kapatılamayan ani açması (dayanım sınırı) varsa o akımı Ii olarak girin. Üst kesicinin ürün eğrisi girilmişse eşik, eğrinin 50 ms'nin altına indiği akımdır.
- **Sigorta – sigorta:** IEC 60269-2 madde 7.8'e göre NH gövdeli, 16 A ve üstü iki gG sigorta 1:1,6 anma akımı oranında (standart dizide iki kademe: 100 / 63 A, 125 / 80 A) madde 8.7.4'teki değerlere kadar seçicidir. Program kuralı alt sigortanın Tablo 113'teki deney akımına kadar kanıt sayar (63 A: 2,3 kA); üstü "kontrol edilemedi" olur. Üreticiler 1:1,6 oranını çoğunlukla bütün kısa devre akımlarında seçici bildirir: bunun için üreticinin seçicilik tablosunu ya da iki sigortanın I²t değerlerini girin. D / D0 gövdede doğrulanmış deney akımı yoktur, kural uygulanmaz. Çalışma gerilimi sigortaların anma gerilimini aşmamalıdır. Eğri, sınır noktası (gate) tablosu ya da I²t girilmişse karar onlarla verilir, oran kuralı kullanılmaz (iki sigortanın da eğrisi girilmişse kural, eğriler örtüşmedikçe ve üst sigortanın eğrisi gG'nin en küçük erime öncesi I²t'sinin altına düşmedikçe geçerlidir; sonuçta dayanak olarak oran yazılır).
- **Ürün eğrisi girilmiş sigorta:** eğriler 50 ms'ye ve son veri noktasına kadar karşılaştırılır; daha kısa sürelerde I²t gerekir. Alttaki otomatik sigortanın ve kompakt şalterin ani açma süresi, üretici eğrisi yoksa 0,1 s sayılır. Yalnız bir uç girilmişse öteki uç akım toleransıyla türetilir ve "doğrulayın" notu eklenir. Tek noktalı eğri yetmez.
- **Gerilim:** geçirilen I²t gerilimle artar. "I²t değerinin gerilimi" çalışma geriliminden düşükse değer kullanılmaz; gerilimlerden biri bilinmiyorsa doğrulanacaklar arasında yazılır.
- **Girişler:** sigorta kartında **Gövde**; her kartta **Geçirilen I²t ve tepe akımı (üretici verisi)**. Her satır "Ik; değer" çiftidir. Kesicinin I²t'si girilen en büyük akımın üstünde, sigortanın birden çok noktalı değerleri girilen aralığın dışında kullanılmaz; sigortada tek değer daha yüksek akımda da geçerli sayılır ve "doğrulayın" notunda yazılır. Enerji sınıfı 3 sınırı 440 V üstünde kullanılmaz.

**Sınırlar:**

- Standart değerler: sınır noktaları (gate) ve 0,01 s I²t'si 16–1250 A (35, 224, 300, 355 ve 425 A yok); 6–12 A sınır noktaları ve prospektif akımdaki I²t sınırları yalnız NH gövde için. Tabloda olmayan anma akımı "kontrol edilemedi" olur.
- aM sigortada standart sınır kullanılmaz; eğrisini girin.
- D eğrili ve 63 A üstü otomatik sigortada, kompakt ve açık tip şalterde enerji sınıfı yoktur; üreticinin I²t eğrisi gerekir.
- Kesici kısa devreyi kestikten sonra üst sigorta kısmen yaşlanmış olabilir; hesap yeni sigorta içindir.
- PANO'da devre ve ana şalter kesicidir; sigorta kaydı devreye katalogdan uygulanmaz.

**Kaynaklar (27.12.2026'da okundu; her sınır değeri en az iki kaynakta aynıdır):** sınır noktaları (gate) ve 0,01 s I²t'si — IS 13703-1:1993 (IEC 269-1:1986), Schneider Electric CA908036E (2018), UTE NO-DIS-MA-6501 (2008), Enel GSCL004 (2016); NH I²t sınırları — IEC 60269-2:2013/AMD2:2024 açık ön izlemesi, GOST IEC 60269-2 taslağı, Enel GSCL004, e-distribución NNL011 (2017); enerji sınıfı 3 — OVE EN 60898-1 ön izlemeleri (2021 ve 2025), BEAMA kesici standartları kılavuzu (2020); yöntem — IEC TR 61912-2 ön izlemesi, BEAMA kılavuzu, ABB ve Siemens seçicilik belgeleri. IEC 60269-1:2024 baskısı görülmedi; kullandığınız baskıyla doğrulayın.

## Seçicilik değerlendirmesi (`src/tcc/coord.js`)

- Ölçüt: alt cihazın alma akımından Ik maks'a kadar her akımda **t_en geç(alt) + Δt < t_en erken(üst)** (bantlar toleransları içerdiğinden Δt varsayılanı 0). Tarama, alma ve ani açma eşiklerinin iki yanını da örnekler (dar örtüşme atlanmaz). Üst cihaz hiç açmıyorsa seçicidir; alt cihaz kesin açmıyorsa ve üst açabiliyorsa değildir. Log ızgarada 400 örnek + ikiye bölme ile ilk ihlal akımı = **Is** (seçicilik sınır akımı, IEC 60947-2 Ek A kavramı).
- Düzey: ihlal yok ya da Is > Ik maks → **tam**; Is ≥ alt cihazın "hızlı" bölgesi başı → **kısmi** (Is'e kadar); ihlal yalnız alt cihazın gecikmeli (ısıl / L) bölgesindeyse ve ani bölgesi ayrıksa → **kısmi** (gecikmeli bölge çakışması); aksi halde **yok**. Ik maks bilinmiyorsa düzey **tam** olmaz (üreticinin "T" satırı dışında): **kısmi**, taranan akıma kadar; eski arayüzde "kısmi?" döner. Ik min > Ik maks ise çift ve kablo değerlendirilmez.
- Ik maks alt cihazın kesin alma akımına ulaşmıyorsa (çoğunlukla A / kA karışıklığı) düzey **bilinmiyor** olur ve nedeni not edilir; toprak arızası (G) seçiciliğinde de aynı koşul geçerlidir. G, en büyük toprak arızası akımına kadar taranır; bu akım bilinmiyorsa bilinen en büyük akıma kadar taranır, örtüşme yine yazılır, örtüşme yoksa sonuç "kontrol edilemedi"dir. Çiftin düzeyi faz ve G sonuçlarının kötüsüdür.
- **Ani açma bölgeleri ayrık olmalı:** standart modelli iki cihazda (MCB, termik-manyetik) alt cihazın ani açma üst sınırı üst cihazın ani açma alt sınırından küçük değilse düzey **yok**tur; Ik maks bu bölgeye ulaşmasa da (ör. B32 / C10, 90 A: 100 A ≥ 96 A). Pano cetveliyle aynı ölçüttür; üretici tablosu varsa o geçerlidir. Is = Ik maks ise sonuç tamdır: alt sınırın kendisinde cihaz açmaz.
- **Girilmemiş Ii:** panodan ya da ağdan gelen kompakt şalterin Ii ayarı yoksa cihaz bir kabul aralığıyla alınır (`parametric.assumedIi`): üst cihaz olarak en küçük, alt cihaz olarak en büyük değer. PANO, BOYUTLANDIR, TCC ve ARIZASIM aynı cihazı kullanır. Ii elle değiştirilince kabul kalkar.
- **"Tam" kabule dayanıyorsa** sonuç metni neyin doğrulanacağını yazar: girilmemiş Ii, kompakt şalterin ısıl eğrisi (6·Ir süre bandı proje kabulüdür; yalnız alt cihaz üst cihazın alma akımının üstünde de gecikmeli açıyorsa), elektronik birimin ön ayar toleransları.
- **80 ms kuralı:** çakışma 0,08 s altındaysa eğri karşılaştırması geçerli sayılmaz (akım sınırlayıcı kesicilerin dinamik davranışı eğride görünmez) — not düşülür; **üretici seçicilik tablosu** satırı varsa sonuç tablodan alınır (T = tam; Is_kA ile Ik maks karşılaştırılır).
- Ik min'de alt cihaz kesin açmıyor ya da 5 s'den uzun sürüyorsa uyarı (ayrıntılı kesme süresi kontrolü `BOYUTLANDIR` komutunun işidir).
- **Ayar önerileri:** kilitsiz cihazların adım listelerinde tek parametre ve çift (Isd+tsd, Ir+tr) değişiklikleri denenir; üst cihazda yalnız artış (Ii için "kapalı" dahil), alt cihazda yalnız azaltma. Sıralama: düzey, Is, değişiklik sayısı ve büyüklüğü. Her öneri koruma koşullarının (kablo I²t, Ik min, Icw, yol alma) yeniden denetlenmesi gerektiğini belirtir; **kilitli** cihaz değiştirilmez.
- **`src/selectivity.js` uyarlaması:** `selectivity(up, down, Ik, opts)` eski MCB/MCCB çağrılarında standart noktalarla çalışır (yedek yol). İki MCB'de sonuç bu sayfadaki taramayla doğrulanır: gecikmeli bölgede bantlar örtüşüyorsa "tam" yerine **kısmi** denir ve Is, Ik'den bağımsız olarak ilk örtüşme akımıdır (ör. D100 / D40, Ik 900 A, 6 kA ya da bilinmiyor: Is = 186 A). MCCB'li çiftlerde bu doğrulama yapılmaz. Cihazlardan biri MCB/MCCB değilse (ETU, FUSE, TCC kaydı) ya da `opts.table` / `opts.tcc` verilirse TCC paketine devreder; sonuç aynı alanlara ek olarak `{tcc: true, text, basis, notes}` taşır ve `levelText` bunu kullanır.

## Tablo içe aktarma (`src/tcc/tables.js`)

- Ayıraç kendiliğinden (`;` `,` sekme), tırnaklı alanlar, BOM; ondalık virgül / nokta; binlik ayıraç. Tek noktalı değer ("1.200", "0.006") her zaman ondalık okunur; nokta yalnız ondalık virgülle birlikte ("1.234,5") ya da birden çok grupta ("1.234.567") binlik sayılır. Penceredeki nokta tablosu alanında her satır "akım; süre" çiftidir (ayıraç `;`, sekme, ", ", boşluk ya da tek virgül: "160,7200"); iki sayı vermeyen satırlar atlanır ve bildirilir.
- **Seçicilik / kaskad:** satır biçimi `up_id;down_id;Is_kA;Icu_backup_kA;kaynak;tarih` (başlık eş anlamlıları: ust/alt, upstream/downstream, sinir_kA, kaskad_kA…) ya da **matris** (ilk sütun alt cihaz, başlık satırı üst cihazlar, hücre Is [kA], `T`/`TAM` = tam). Aynı çift yeniden içe aktarılınca güncellenir. Örnek: `data/tcc/ornek-secicilik-kurgusal.csv` (**kurgusal**).
- **Sayısallaştırılmış eğri** (WebPlotDigitizer vb.): `I;t` satırları ya da `egri;I;t` (egri: min/max, erken/geç); başlıkta "×In" varsa birim In katı. Dosyada yalnız bir eğri varsa cihazın öbür eğrisi ve birimi korunur, gelen noktalar In ile o birime çevrilir; In yoksa içe aktarılmaz. İçe aktarılan eğri "sayısallaştırılmış" etiketlenir. Örnek: `data/tcc/ornek-sigorta-egrisi-kurgusal.csv` (**kurgusal**, gerçek sigorta eğrisi değildir).
- **Sigorta sınır noktası tablosu:** `In;Imin10;Imax5;Imin01;Imax01` (A). Şablon: `data/tcc/sigorta-kapi-sablon.csv` (yalnız başlık). Girilen satır, o anma akımında programın standart sınır değerinin yerine geçer.
- Cihaz kimliği çalışmada tektir: içe aktarılan cihazın kimliği varsa yeni kimlik verilir. Eski dosyada yinelenen kimlik açılışta ayrılır (ilk cihaz kimliğini korur) ve sonuçların üstünde, PDF'te ve raporda yazılır.
- **Açık JSON:** tek nesne, dizi ya da `{devices: [...]}`; şema dışı kayıtlar hata listesine yazılır.

## Kabuller

- Dağıtılan veri yalnız jeneriktir: standart nokta tanımları, Tablo 43A k değerleri, IEC 60269-1 Tablo 2 geleneksel değerleri, gG sigortanın ve enerji sınıfı 3'ün standart sınırları ve proje kabulü olarak etiketlenmiş varsayılanlar. Üretici eğrisi, ürün I²t'si, seçicilik / kaskad tablosu **dağıtılmaz**; kullanıcı içe aktarır ve her kayıtta kaynak/tarih tutulur.
- Kompakt TM ısıl bölge biçimi, ETU tolerans ve I²t referansları, ani bölge süreleri, trafo ani akımı ve motor tepe akımı düzenlenebilir varsayılanlardır (`data/tcc/tolerance-presets.json`).
- Tüm akımlar aynı gerilim seviyesindedir (Un); OG cihazları için KORUMA (src/mvprot.js) kullanılır.

## Sınırlar

- İki kesici arasında akım sınırlama (cut-off), dinamik seçicilik ve enerji seçiciliği hesaplanmaz — < 80 ms bölgesinde üretici tablosu gerekir. Sigortalı çiftte I²t ve tepe akımı karşılaştırılır.
- Bölge seçici kilitleme (ZSI), sıcaklığa bağlı termik kayma, ETU hafıza (thermal memory) ve kesici açma süresinin ayrı modellenmesi yoktur; bunlar toleranslar / tablo içinde kabul edilir.
- Toprak arızası (G) seçiciliği üst cihazda G varsa değerlendirilir. Alt cihazda G yoksa onun faz eğrisi kullanılır (eğrisi girilmemiş gG sigortada standart sınırlar). Ik1 maks, Ik maks değerinden büyükse faz eğrileri de Ik1 maks değerine kadar karşılaştırılır. Üst cihazın faz açması (S / I) bu akıma varmadan karışıyorsa G sonucu "tam seçici" değildir; yalnız G kademesinin ayrık olduğu ve faz açmasının başladığı akım yazılır. PANO cetveli ve BOYUTLANDIR aynı kuralı kullanır, ama Ik1 maks alanı yalnız ZAMANAKIM penceresindedir; ARIZASIM üst cihazın G açmasını toprak arızasında hesaba katmaz. RCD (kaçak akım) koordinasyonu kapsam dışıdır.
- Kaskad (back-up) koruma yalnız tablo verisiyle saklanır; değerlendirmesi boyutlandırma motoruna (2c-8) bırakılmıştır.
- Grafik tek gerilim tabanındadır; trafo üzerinden indirgeme yapılmaz.
- Madde numaraları standartların güncel baskılarına göre verilmiştir (IEC 60898-1:2015, IEC 60947-2:2016, IEC 60269-1:2006+A2, IEC 60364-4-43:2008, IEC 60076-5:2006); kullanılan baskıyla doğrulanmalıdır. Standart metni kopyalanmamıştır.

## Kod / test

- `src/tcc/envelope.js` — PCHIP, log-log eğri, akım kaydırma, örnekleme, seçicilik taraması, adım oturtma.
- `src/tcc/devices.js` — modeller, normalleştirme, doğrulama, açık JSON, katalog / eski biçim dönüşümü, bant.
- `src/tcc/fuse.js` — nokta tablosu modeli, IEC 60269-1 Tablo 2, kapı kontrolü, I²t.
- `src/tcc/gg.js` — gG ve enerji sınıfı 3 sınır tabloları (kaynaklarıyla), zarf, sigortalı çiftin kanıtlanabilen sınırı.
- `src/tcc/overlays.js` — kablo / trafo / motor kaplamaları, Ik çizgileri, kontroller.
- `src/tcc/tables.js` — CSV ayrıştırma, seçicilik tablosu, eğri ve kapı tabloları.
- `src/tcc/coord.js` — çift değerlendirmesi, öneriler, çalışma çiftleri.
- `src/tcc/chart.js` — grafik modeli, SVG (tutamaklı), ters eşleme, PDF, çizim nesneleri (eksenler / PDF / CAD çizimi `src/mvprot.js` ile ortak).
- `src/tcc/study.js` — çalışma durumu, kurgusal örnek, toplu değerlendirme.
- `src/ext/tccview.js` — TCC penceresi, sürükleme, içe/dışa aktarma, yerleştirme aracı, Hesap sekmesi, rapor bölümü.
- `src/selectivity.js` — TCC devri (`tccSelectivity`); eski yolda MCB–MCB sonucu taramayla doğrulanır.
- Testler: `tests/tcc-devices.test.js`, `tests/tcc-coord.test.js`, `tests/tcc-study.test.js`, `tests/rc7-sigorta.test.js` (mevcut `tests/selectivity.test.js` değişmeden geçer).
