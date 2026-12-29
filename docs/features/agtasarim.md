# Ağ görünümleri, mod paftaları, belge CSV ve AGTASARIM sihirbazı (Dalga 3D agtasarim — S21, S22 kalanı, S23)

<!-- geliştirici -->Bu birim Dalga 3'ün bütünleştirme kademesidir.<!-- /geliştirici --> Yeni bir hesap yapmaz; ağ modelini (<!-- geliştirici -->`src/net/model.js`, <!-- /geliştirici -->**salt okunur**), işletme modlarını (`src/net/opmodes.js`) ve <!-- geliştirici -->Dalga 2 / 3 <!-- /geliştirici -->hesaplarını (kısa devre, BOYUTLANDIR, arıza
simülasyonu, VFD yükü, bara kanalı, dengesiz akış) üç kullanıcı işine bağlar:

1. **Ağ görünümleri ve işletme modu paftaları (S21)** — her işletme modu için bir tek hat paftası; şalter durumları ve
   renkler moddan; cihaz / yük akışı / kısa devre / enerji etiketleri ayrı katmanlarda.
2. **Belge CSV listeleri <!-- geliştirici -->(S22'nin kalanı)<!-- /geliştirici -->** — kategorize cihaz listesi, koruma ayar listesi, düz kısa devre listesi,
   bara / kablo listesi, seçicilik dokümanı ve değerlendirilmeyen cihazlar; sütunlar sabit, belgelenmiş şemada.
3. **AGTASARIM sihirbazı (S23)** — kaynak → ana pano → beslemeler → BOYUTLANDIR → rapor; her adımda çizim değişikliği uygulanmadan önizlenir.

<!-- geliştirici -->Kaynak: Dalga 3 planı §2.3 "agtasarim" (3D kademesi), SIMARIS/EPLAN araştırma belgesi §5.3 S21, S22, S23 (ve §2 tablosu).
S22'nin çekirdeği (vcnet ara modeli; OpenDSS / pandapower / MATPOWER dışa aktarıcıları) Dalga 2e-3'te `src/export/net/`
altında yapılmıştı; işletme modları raporu `modesCsv` (opmodes) ve ayrıntılı kısa devre raporu `scCsv` (shortcircuit)
zaten vardı.<!-- /geliştirici --> Burada yalnız kalan düz listeler eklendi. Ticari araçların dosya biçimleri okunmaz / yazılmaz; komut ve
arayüz adlarında ticari marka kullanılmaz.

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/net/views.js` | Saf mantık: moddan bağımsız katmanlı ağaç yerleşimi (`layoutNet`), mod paftası (`modePage`), tüm modlar (`modePages`), görünüm etiket sağlayıcıları (`labelProviders`), kâğıt seçimi, renk kuralları |
| `src/export/net/doccsv.js` | Saf mantık: belge listeleri, sütun şeması `DOC_CSV_SCHEMA`, satır üreticiler, `docBundle` |
| `src/net/agwizard.js` | Saf mantık: sihirbaz girdisi (`normalizeWizard`), kurulum (`buildWizardProject`), BOYUTLANDIR (`wizardDimension`), rapor (`wizardReport`, `reportLines`, `reportCsv`), pafta işlemleri (`viewOps`), projeye birleştirme (`mergeBuild`), örnek şablon ve favoriler |
| `src/ext/agtasarim.js` | Arayüz: AGTASARIM, AGGORUNUM, AGBELGE komutları; iletişim kutuları; XDATA alanı `agview`; LISP |
| `src/main.js` | Tek satır: uygulama nesnesine `setProject` (sihirbaz pano projesini değiştirince geçerli pano eşlemesi yenilenir) |
| `tests/agtasarim.test.js` | Paftalar, yerleşim, renkler, etiketler, kâğıt; CSV şeması ve satırlar; sihirbaz ↔ elle kurulum eşdeğerliği; rapor; dry-run; birleştirme |
| `tests/agtasarim-ext.test.js` | Komutlar, AGGORUNUM uygula / yeniden üret / geri al, AGTASARIM uygula + geri al, AGBELGE, iletişim kutuları |

## Komutlar

| Komut | Diğer adlar | İşlev |
|---|---|---|
| `AGTASARIM` | `AĞTASARIM`, `AGSIHIRBAZ`, `AĞSİHİRBAZ`, `NETWIZARD`, `NETDESIGN` | Ağ tasarım sihirbazı (5 adım); "Uygula" projeyi / ağ verisini yazar ve isteğe bağlı mod paftalarını çizer |
| `AGGORUNUM` | `AĞGÖRÜNÜM`, `MODPAFTA`, `NETVIEWS`, `NETVIEW` | Geçerli ağın işletme modu başına tek hat paftaları; mod ve görünüm seçimi; dry-run önizleme; aynı modun eski paftası yenilenir |
| `AGBELGE` | `AĞBELGE`, `AGBELGECSV`, `AĞBELGECSV`, `NETDOCCSV` | Belge listeleri: her liste ayrı CSV ya da tümü tek ZIP |

Menü çubuğunda **Elektrik → Tek hat ve pano** altında "Ağ tasarım sihirbazı" ve "İşletme modu tek hat paftaları", **Hesap → Sonuç
listeleri (CSV / XLSX)** altında "Ağ belge listeleri (CSV / ZIP)…" vardır. Belge listeleri üst çubuktaki **Dışa aktar ▾** listesinde de bulunur.
LISP: `(vc:netview-pages)` çizimdeki pafta anahtarlarını, `(vc:netview "MOD")` o modun paftasını üretip eklenen nesne
sayısını döndürür (`(vc:netview nil)` tüm etkin modlar). Pencerede hiçbir mod seçili değilse pafta üretilmez.

## 1. Ağ görünümleri ve mod paftaları (S21)

### Yerleşim (moddan bağımsız)

Aynı ağın her mod paftasında aynı yerde durması için yerleşim anahtar durumlarına bakmaz:

- **Katmanlar:** katman 0 kaynaklar, katman 1 kök baralar, sonraki katmanlar tali baralar ve devreler.
- **Ağaç:** yönlü dallar (giriş, besleme, devre; `a → b`) ağacı kurar. Her düğümün birincil ebeveyni, kaynaklardan
  (`M.sources` sırası) genişlik öncelikli aramada ilk ulaşan düğümdür. Hiçbir kaynaktan ulaşılamayan baralar (yalnız
  kuplajla beslenen ek bara, döngüdeki pano) kök sayılır.
- **Sıralama (Sugiyama benzeri, basit):** kök baralar birincil kaynak sırasıyla dizilir; kuplajla bağlı kök baralar
  bileşen bileşen komşu yerleştirilir (kuplaj kısa ve kesişmesiz). Çocuklar doğal sırada: önce devreler, sonra tali panolar.
- **Genişlik:** alt ağaç genişliği yaprak (devre) sayısıyla orantılıdır (`riserEntities` ile aynı ilke); bara en az ad
  uzunluğu ve bağlı kaynak sayısı kadar geniştir. Aynı baraya bağlı birden çok kaynak (ör. trafo + jeneratör) yan yana durur.
- **Kuplaj:** ağaç kenarı değildir; baraların üstündeki bir şeritte yatay çizilir, şalter simgesi yatay parçadadır.
- **Eskiyen pafta:** çizimdeki paftanın güç, kablo ya da kısa devre yazıları projeyle uyuşmazsa MESAJLAR `NET.PAFTA` uyarısı verir; paftayı AGGORUNUM ile yenileyin. Yalnız sayılar karşılaştırılır, ad değişikliği bulunmaz. Her değer ait olduğu devrenin yerinde aranır: iki devrenin değerleri yer değiştirdiyse pafta eski sayılır. Paftayı taşımak, döndürmek, ölçeklemek ya da bir yazıyı kaydırmak uyarı doğurmaz.
- **Ağaç dışı yönlü dallar:** bir bara iki yönden beslenirse (ör. yedek kaynak tali panoya bağlı: tali pano BFS'te önce
  jeneratörden ulaşılır ve kök bara olur; ana panodan gelen besleme ağaç kenarı değildir) ya da ağ gözlüyse, birincil
  ebeveyn dalı olmayan besleme / devre dalları ayrı bir şeritte çizilir (`layout.extra`): hedef daha derindeyse hedef
  baranın hemen üstünde, değilse iki baranın üstünde (kuplaj şeridinin altında). Böylece her şalter her paftadadır.

Ölçüler (ölçek 1, mm): sütun 22, kaynak satırı 0, kuplaj şeridi −32, kök bara −48, katman aralığı 62, devre uzunluğu 34.

### Mod paftası

Her mod için `topology(M, mod)` (opmodes, salt okunur) kullanılır: şalter durumu `switchState`, enerjili düğümler ve
düğümü besleyen kaynak (ada). Renk kuralları **VoltCAD kabulüdür** (SCADA tek hat geleneği; standart hükmü değildir):

| Öğe | Renk (ACI) |
|---|---|
| Kapalı şalter | kırmızı (1) |
| Açık şalter | yeşil (3), açık (eğik) bıçak çizimi ve "AÇIK" yazısı |
| Enerjili hat / bara | besleyen kaynağın paleti: mavi 5, turuncu 30, magenta 6, camgöbeği 4, … (kaynak sırasıyla) |
| Enerjisiz hat / bara | gri (8) |

Bir dalda birden çok şalter varsa (besleme şalteri + tali ana şalter) hat parçalı renklenir: ilk açık şaltere kadar üst
tarafın, son açık şalterden sonra alt tarafın rengi, aradaki parça gri.

Semboller VoltCAD'in kendi basit çizimleridir ve IEC 60617 gösterim geleneğini izler: iki daireli trafo (OG + trafo
kaynağında üstte OG çizgisi), daire içinde **G** jeneratör, kare + köşegen evirici (KGK "=/~", FV, depolama), taralı
kutu şebeke, çarpılı kontak kesici, üçgen yük, daire içinde **M** motor, VFD'de motorun üstünde kare + köşegen sürücü.
Sembol kütüphanesi verisi kopyalanmadı; IEC 60617 sembol numaraları yalnız biçim yönlendirmesidir.

### Görünümler ve katmanlar

| Görünüm | Katman | Etiketler | Veri |
|---|---|---|---|
| (temel) | `E-NET` | baralar, hatlar, şalterler, semboller, ad ve bağlı güç | ağ modeli |
| (antet) | `E-NET-ANTET` | çerçeve, antet, renk açıklaması | — |
| Cihaz | `E-NET-CIHAZ` | şalter kısa adı + kutup + kilit, kablo / bara kanalı, bara Un + sistem tipi, kaynak türü + Sr | ağ modeli |
| Yük akışı | `E-NET-YUK` | bara / yük U % ve ΔU %, dal I ve P, kaynak P / Q / yüklenme % | YUKAKISI |
| Kısa devre | `E-NET-KD` | bara I"k3, ip, I"k1 min; devre ucu I"k1 min | KISADEVRE |
| Enerji | `E-NET-ENR` | bara aşağısındaki enerjili ΣP, yük P / "enerjisiz", kaynağın beslediği kW | mod topolojisi |

Görünüm seçimi katman açma / kapamayla ya da LAYERSTATE ile yapılır. Sonuç yoksa (ör. kısa devre hesaplanmamış) o
görünümün etiketi yazılmaz.

### Kâğıt, antet, yerleşim

Kâğıt A3 → A2 → A1 → A0 (yatay) içinde ölçek 1'de sığan en küçüğüdür; A0'a sığmazsa küçültülür (antette "ölçek" yazar).
Antet: başlık "TEK HAT ŞEMASI — <mod>", mod türü, görünümler, kapalı / açık şalter ve enerjisiz devre sayısı, pafta no.
Paftalar model alanına, çizimin sağındaki boş alana yan yana konur (20 mm aralık; yalnız bazı modlar yeniden
üretilirse yerinde kalan diğer mod paftaları dolu alan sayılır, yeni paftalar onların sağına konur); ölçüler mm'dir ve çizim birimine
çevrilir (`unitMm`). PDF / DXF: paftalar çizim nesnesidir — DXF / DWG ile kaydedilir, PLOT / PUBLISH ile pencereden basılır.

### Kalıcılık ve yeniden üretim

<!-- geliştirici -->
Pafta nesneleri `_vcnet = "pg:<mod anahtarı>"` işaretini taşır (DXF'te VOLTCAD XDATA alanı `agview`). Mod anahtarı:
kimlik yalnız `A-Z a-z 0-9 _ . -` karakterlerinden oluşuyor ve ≤ 40 karakterse kimliğin kendisi; değilse (Türkçe
karakter, boşluk, uzun ad) 31 karakterlik kısaltma + `.` + kimliğin 8 haneli FNV-1a özeti (`EM-GÜÇ` ile `EM-GÖÇ` farklı
anahtar alır). Eski sürümün anahtarıyla (ASCII dışı → `_`) çizilmiş pafta, o anahtar başka bir modla paylaşılmıyorsa
yeniden üretimde silinir. AGGORUNUM aynı
modun paftasını yeniden ürettiğinde eski nesneler aynı adımda silinir (tek geri alma adımı).
Pafta ayarları (görünümler, seçili modlar) `project.ext.agtasarim.views`'tadır.
<!-- /geliştirici -->

## 2. Belge CSV şeması (S22 kalanı)

Biçim: UTF-8 BOM, `;` ayraç, her hücre çift tırnaklı (`""` kaçış), CRLF. Sayılar tr-TR (ondalık virgül, binlik ayraçsız).
Boş hücre = değer yok / uygulanamaz. Başlık satırı aşağıdaki etiketlerin **aynı sırasıdır**; şema sürümü
`DOC_CSV_VERSION = 1`. Sütun eklemek sürümü artırır; mevcut sütunun adı ve sırası değişmez.

**devices — Türe göre cihaz listesi** (kaynaklar + tüm şalterler; kategori sırası: kaynak, giriş, kuplaj, besleme, ana, devre)

| # | Sütun | Açıklama |
|---|---|---|
| 1 | Kategori | Kaynak / Kaynak giriş şalteri / Kuplaj şalteri / Tali pano besleme şalteri / Pano ana şalteri / Devre koruma cihazı |
| 2 | Kimlik | ağ modeli kimliği (`M:ADP`, `B:ADP/→TP-1`, `B:ADP/3`, `Q:K1`, `SRC:G1` …) |
| 3 | Cihaz | okunur ad |
| 4 | Bara | şalterin bağlı olduğu bara (kaynakta bağlandığı baralar) |
| 5 | Beslediği | alt uç (tali pano, devre, kuplajın öteki barası) |
| 6 | Rol | giriş / kuplaj / besleme / ana / devre; kaynakta asıl / yedek |
| 7 | Kutup | 3 / 4 / boş (girilmemiş) |
| 8 | Normal durum | açık / kapalı |
| 9 | Kilit | evet / boş |
| 10 | Cihaz tipi | TCC modeli (MCB IEC 60898-1, kompakt TM / ETU IEC 60947-2, sigorta …); kaynakta kaynak türü |
| 11 | In (A) | anma akımı; kaynakta Ir = Sr / (√3·U) |
| 12 | Cihaz verisi kaynağı | kullanıcı ataması / satır TCC kaydı / katalog / standart model / yok |
| 13 | Not | çözümleme notu; kaynakta sistem tipi ve Sr |

**settings — Koruma ayar listesi** (cihaz çözümleme sırası `faultsim.deviceResolver` ile aynı)

Kimlik · Cihaz · Bara · Model · In (A) · Ir (×In) · tr (s) · Isd (×Ir) · tsd (s) · S I²t · Ii (×In) · Ig (×In) · tg (s) ·
Eğri / sınıf · Cihaz verisi kaynağı · Ayar özeti. L / S / I / G ayarları yalnız ilgili modelde doludur (TM: Ir, Ii; ETU:
hepsi; MCB: eğri; sigorta: sınıf). Ayar anlamları <!-- geliştirici -->`src/tcc/devices.js` <!-- /geliştirici -->(IEC 60947-2 L / S / I / G bölgeleri).

**shortcircuit — Kısa devre listesi (zarf)** — `scAnalyze` sonucu, tüm etkin modların zarfı

Düğüm · Tür (bara / devre ucu) · Pano / bara · I"k3 max (kA) · ip (kA) · I"k2 max (kA) · I"k1 max (kA) · I"k3 min (kA) ·
I"k1 min (kA) · Belirleyici mod (max) · Belirleyici mod (min) · Not. Sonsuz şebekede en büyük akımlar `∞`.
Bağıntılar IEC 60909-0:2016 (src/net/shortcircuit.js); ayrıntılı rapor KISADEVRE CSV'sidir.

**cables — Bara / kablo listesi** (ağ modeli dalları: giriş, kuplaj, besleme, devre)

Dal · Tür · Başlangıç · Bitiş · Ortam (kablo / bara kanalı / kuplaj) · Kablo / tip · Paralel · S (mm²) · PE (mm²) ·
İletken · L (m) · Ib (A) · In (A) · Şalterler · Not. Ib ve In pano hesabından (`computeProject`: devre I, pano It, ana
şalter), yoksa cihaz çözümlemesinden.

**selectivity — Seçicilik dokümanı** — `dimension.selectivitySummary` çiftleri (ana şalter ↔ devre, üst çıkış ↔ tali ana şalter).
AGBELGE çiftleri projenin **olduğu gibi** hâlinden kurar (pano cetvelindeki In); BOYUTLANDIR'ın
yeniden boyutlandırılmış çalışma kopyası kullanılmaz.

Pano · Üst cihaz · Alt cihaz · Seçicilik (tam / kısmi / yok / bilinmiyor) · Is (kA) · Ik maks (kA) · Açıklama.
Ölçüt <!-- geliştirici -->`src/tcc/coord.js` <!-- /geliştirici -->(alt cihazın en geç açma süresi + Δt < üst cihazın en erken açma süresi; üretici tablosu varsa tablo).

**unevaluated — Değerlendirilmeyen cihazlar**

Kimlik · Cihaz · Rol · Neden. Seçicilik çiftlerinde yer almayan şalterler: kaynak giriş şalteri (üst koruma ağ modelinde
yok), kuplaj şalteri (çift tanımlı değil), cihaz verisi olmayan şalter. Arıza simülasyonu (ARIZASIM) bu cihazları da
yol üzerinde değerlendirebilir.

## 3. AGTASARIM sihirbazı (S23)

Sihirbaz ayrı bir ağ editörü **değildir**: girdiyi mevcut veri yapılarına çevirir; ağ modeli her zamanki gibi bu
yapılardan türetilir. Bu nedenle sihirbazla kurulan ağın BOYUTLANDIR sonucu, aynı alanlarla elle kurulan ağınkiyle
**aynıdır** (test: `tests/agtasarim.test.js`).

### Adımlar

1. **Kaynak** — tür (OG şebeke + trafo / trafo, OG sonsuz / AG şebeke bağlantısı), S"kQ max / min [MVA], RQ/XQ, trafo
   Sr / uk / Pk, Ur, sistem tipi (IEC 60364-1 312.2), ΔU referansı (YUKAKISI: kaynak AG uçları / OG boşta / Un),
   norm profili (TR-ETTY: İç Tesisler Yönetmeliği pano sınırları; IEC: IEC 60364-5-52 Ek G), isteğe bağlı yedek kaynak (`TR` ve `SRC` adları ayrılmıştır, verilemez)
   (jeneratör: Sr, x"d, cos φr; KGK: Sr, kısa devre akım sınırı ×Ir) ve bağlandığı bara.
   Kaynak türü OG trafo / trafo ↔ AG bağlantı noktası arasında değişince S"kQ max / min boşaltılır (OG şebekesi için
   girilen 500 MVA AG bağlantı noktasına taşınmaz); AG bağlantı noktasında S"kQ boşsa uyarı verilir (hesap sonsuz güçlü
   şebeke kabul eder — I"k üst sınırı).
2. **Ana pano** — ad, Un, ks, kaynak → ana pano hattı (kablo, L, S, n), devreler. Devre numarası pano içinde benzersiz
   olmalıdır (ağ modeli kimliği `C:<pano>/<no>`); yinelenen numara hatadır ve Uygula'yı engeller. "+ <tür>" düğmesi
   kullanılmayan numarayı (en büyük sayısal numara + 1) verir.
3. **Beslemeler** — tali panolar (üst pano, ks, besleme hattı) ve devreleri.
4. **BOYUTLANDIR** — dört ölçüt ( IEC 60364-4-43 433.1 aşırı yük, 434.5.2 I²t; IEC 60364-4-41 411
   otomatik kesme; IEC 60364-5-52 525 / Ek G gerilim düşümü), kısa devre akımları işletme modlarının zarfıyla (BOYUTLANDIR penceresiyle aynı hesap). Sonuç sihirbaz kopyasına uygulanır (yalnız artırma).
5. **Rapor** — ağ özeti, işletme modları, kısa devre (en büyük I"k3, en küçük I"k1), BOYUTLANDIR özeti ve seçicilik
   dağılımı, **arıza simülasyonu** taraması (ilk etkin mod: seçici olmayan / açmayan / veri eksik
   düğüm sayısı), **VFD yükleri** (`vfdload.vfdRows`), **bara kanalı** denetimi (anma, ΔU, Icw,
   Ipk) ve **dengesiz akış** (yakınsama, en büyük VUF, bulgu sayısı). Rapor CSV olarak kaydedilir.

Her adımın altında **önizleme** vardır: o adıma kadar kurulan proje (pano / devre / kaynak / işletme modu sayısı, bulgular)
ve tek hat paftalarının özeti ("+N nesne, katmanlar"). Belge değişmez.

### Alan eşlemesi (elle kurulan proje ile birebir)

| Sihirbaz | Pano projesi / ağ verisi |
|---|---|
| kaynak S"kQ max, Sr, uk, Pk, Ur | `project.source = {SkQ, Sr, uk, Pk, Ur, c: 1.1}` (AG şebekesinde Sr / uk / Pk boş → netgraph trafo düğümü yok) |
| S"kQ min, RQ/XQ, sistem tipi | `doc.net.grid.params.{SkQmin, RX}`, `doc.net.system`, `doc.net.grid.earthing` |
| pano | `newPanel()` + `name`, `parent` (ana panoda yok), `U`, `U1` (400 V → 230 V), `ks`, `supply` (trafo / sayac), `feeder {cable, L, S, mat, n}` |
| devre | `{no, desc, kind, phase, P, cos, L, S, cable, curve, rcd, In: 0}` (+ `rcdIdn: 30`, `rcdType: 'A'` KAK'lıysa; motor `eta`, `kst`; isteğe bağlı `start` (VFD), `loadType`, `pfIn`, `vfdSpec`, `busway`, `catalogId` …) |
| devre faz "otomatik" | pano başına L1 → L2 → L3 sırasıyla |
| kablo etiketi boş | 3F: `NYY 5x S` (motor `4x S`), 1F: `NYM 3x S` |
| yedek kaynak | `doc.net.sources[] = {id, kind, bus, role: 'backup', params, sw: {poles}}`; TN-S / TN-C-S'de CEP ana panoda, kaynak `nEarth: 'cep'`, ana pano giriş şalteri 4 kutup (IEC 60364-4-44 444.4.6 / 444.4.7 — opmodes kuralları); işletme modları `suggestModes` (normal + yedekle acil besleme) |
| ΔU referansı, norm profili | `project.ext.loadflow.vdRef`, `project.ext.dimension.dim.normProfile` |

Devre türü başlangıç değerleri (ürün kabulü): aydınlatma cos φ 0,95, 1,5 mm², B, KAK; priz 0,9, 2,5 mm², B, KAK; diğer
0,9, 2,5 mm², C, KAK; motor 3F, 0,85, 4 mm², D, η 0,89, kst 7, KAK yok.

### Uygula

- **Projeyi değiştir:** pano projesi ve ağ verisi (`doc.net`) sihirbazdakiyle değiştirilir. **Mevcut projeye ekle:** panolar eklenir
  (ad çakışması hata), ek kaynaklar eklenir (kimlik çakışırsa `G1-2` gibi yeniden adlandırılır, uyarı), işletme modları eklenir (mevcut modların sonucu değişmez; eklenen modda mevcut şebeke normal işletmesindedir), CEP / sistem
  tipi boşsa doldurulur, proje kaynağı yalnız tanımsızsa yazılır. Şebeke `SkQmin` / `RX` hedefte boşsa sihirbazdan
  alınır. Mevcut kaynak / şebeke değerleri ve proje geneli ayarlar (ΔU referansı, norm profili — mevcut panoları da etkiler)
  **korunur**; sihirbazdakinden farklıysa rapor adımında ve Uygula sonrasında uyarılır (rapor sihirbazın kaynak verisiyle
  hesaplandığından sonuçlar farklı olabilir).
- Proje + ağ verisi + ayarlar **tek geri alma adımıdır** (etkin belgenin yığınında); mod paftaları ayrı bir
  adımıdır. Son sihirbaz girdisi projede saklanır (bir sonraki açılışta geri gelir).
- **Şablonlar:** örnek şablon (KURGUSAL bina: 630 kVA trafo, ana pano, iki kat panosu, VFD'li hidrofor, 200 kVA
  jeneratör) ve kullanıcının favori şablonları (bu cihazda, en çok 50).

## Varsayımlar ve sınırlar

- Yerleşim radyal / az gözlü ağlar içindir; ağaç dışı dallar ayrı şeritte çizilir ama çok gözlü ağlarda şeritler
  başka hatlarla kesişebilir. Yoğun panolarda etiketler çakışabilir; kâğıt büyür, gerekirse küçültülür.
- Renkler VoltCAD kabulüdür; kurum standardı farklıysa katman / nesne renkleri değiştirilebilir.
- Rapordaki arıza simülasyonu yalnız ilk etkin modu tarar; ayrıntı ve diğer modlar ARIZASIM'dadır. Bara kanalı denetimi
  yalnız `busway` atanmış satırları kapsar; pano barası kuvvet hesabı BARAKUVVET'tedir. Dengesiz akış yük akışı ayarlarının
  varsayılanlarıyla (sihirbazın ΔU referansı) çalışır.
- Sihirbaz kaynak türü "trafo (OG sonsuz)" modelde "OG şebeke + trafo, S"kQ girilmemiş" olarak görünür (aynı empedans).
- Varsayılan değerler (S"kQ 500 / 250 MVA, 630 kVA, uk %6, kablo kesitleri, ks) ürün kabulüdür; standart değeri değildir.
  Örnek şablon ve testlerdeki tüm veriler KURGUSALDIR; gerçek veri kullanıcıdan gelir.
- Standart metni kopyalanmadı; madde numaraları yalnız başvuru içindir. Ticari araçların kütüphane, eğri, makro ve dosya
  biçimleri kullanılmadı.
