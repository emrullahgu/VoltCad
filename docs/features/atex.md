# Tehlikeli bölge sınıflandırması (ATEX) ve Ex ekipman denetimi (Dalga 3B, atex)

**Ne yapar:**

- **EXBOLGE** — salım kaynaklarını (nokta, çizgi, alan) ve her kaynağın bölgelerini (gaz: 0/1/2, toz: 20/21/22) **proje girdisi** olarak tutar; yayılım mesafesini (m) kullanıcı girer. Bölge çokgenleri nokta için daire, çizgi için parça kapsüllerinin birleşimi (`src/region.js`), alan için <!-- geliştirici -->`src/offset2d.js` <!-- /geliştirici -->dışa ötelemesiyle kurulur; "iç noktadan alan" seçeneği BOUNDARY ile kapalı bir alanı doğrudan bölge yapar. Bölgeler **EX-BOLGE-n** katmanlarına kapalı sınır + **kendi tarama desenlerimizle** (`data/atex/patterns.json`) çizilir.
- **İsteğe bağlı tahmin** — basitleştirilmiş serbest jet seyrelme tahmini; sonuç her zaman **"doğrulanmalı"** etiketlidir ve doğrulanana kadar `EX.TAHMIN` uyarısı üretir.
- **EXLISTE** — bölge içindeki ekipmanın Ex listesi: gerekli EPL / grup / sıcaklık, ekipmanın Ex işareti, sertifika, Ex verisinin kaynağı (nesne / öznitelik / katalog), sonuç ve bulgu kodları; CSV ve rapor kaynağı (`exliste`).
  Satır durumu (`status`): `ok` (tam denetlendi, uygun), `partial` (bölgenin madde verisi eksik — `EX.MADDE`, sonuç "Kısmen denetlendi"), `fail` (uygun değil ya da Ex verisi yok). Pencere başlığındaki "uygun değil / kontrol edilemedi" toplamı `ok` dışındaki satırları sayar.
- **EXISARET** — seçili blok eklemelerine Ex işareti atar (ör. `II 2G Ex db eb IIC T4 Gb`).
- **Katalog** — kayıtlara `ex` alanı (EPL, grup, sıcaklık sınıfı / Tmax, Ta, sertifika); Ex işareti dizgisi verilirse otomatik ayrıştırılır.
- **Kural paketi "atex"** — MESAJLAR / KURALDENETIM'de `EX.EPL`, `EX.GRUP`, `EX.TSINIF`, `EX.VERI`, `EX.TA`, `EX.MADDE`, `EX.TAHMIN`, `EX.KAYNAK`.

> **Can güvenliği konusudur; VoltCAD bölge boyutlarını belirlemez.** Bölge türü ve yayılım mesafesi IEC 60079-10-1 (gaz) / IEC 60079-10-2 (toz) değerlendirmesiyle **proje mühendisi** tarafından belirlenir; VoltCAD yalnız bölge içindeki ekipmanın **uygunluğunu** denetler<!-- geliştirici --> (Dalga 3 planı §4-4)<!-- /geliştirici -->. IEC 60079 serisi ücretli standarttır: kurallar yeniden türetilmiş, standart metni ve tabloları kopyalanmamıştır; madde numaraları IEC 60079-14:2013 baskısına göredir ve lisanslı metinden doğrulanmalıdır. Örnek maddeler ve örnek Ex ekipman kayıtları **kurgusaldır**. Ürün / yazılım markaları komut ya da arayüz adı olarak kullanılmaz.

## Komutlar

| Komut | Diğer adlar | İş |
|---|---|---|
| `EXBOLGE` | `EXBÖLGE`, `EXZONE`, `TEHLIKELIBOLGE`, `ATEXBOLGE` | Salım kaynakları, madde verisi, bölgeler, yayılım, proje ortam sıcaklığı, tarama aralığı; "Bölgeleri çiz / güncelle" |
| `EXLISTE` | `EXLIST`, `EXEKIPMAN`, `ATEXLISTE` | Ex ekipman listesi + CSV; satırdan "Git" ile nesneye yakınlaşma |
| `EXISARET` | `EXİŞARET`, `EXMARK` | Seçili INSERT'lere Ex işareti (boş: kaldır); canlı ayrıştırma önizlemesi |
| `EXTAHMIN` | `EXTAHMİN`, `EXESTIMATE` | Basitleştirilmiş serbest jet yayılım tahmini (bağımsız; EXBOLGE'de bölge satırındaki "Tahmin…" düğmesi sonucu satıra uygular) |

Menüde Elektrik → Tehlikeli bölgeler (ATEX), şeritte Hesap → ATEX: "Tehlikeli bölgeler (ATEX) — salım kaynakları ve bölge çizimi…", "Ex ekipman listesi ve uygunluk denetimi…", "Seçili bloklara Ex işareti ata…".

EXBOLGE'de kaynak ekleme yolları: **+ Nokta kaynak** (nokta seç), **+ Seçili nesnelerden** (daire → nokta, açık polyline / çizgi → çizgi, kapalı polyline → alan), **+ İç noktadan alan** (HPGAPTOL'lu halka bulucu<!-- geliştirici --> ya da `boundary.js`<!-- /geliştirici -->; yayılım 0 → bölge sınırın kendisi).

## Veriler ve saklama

- **Proje verisi** (`.vcad`): `project.ext.atex`
  `{v: 1, sources: [{id: 'S1', name, kind: 'point'|'line'|'area', sheet, pts: [[x, y, bulge?]] (çizim birimi), grade: 'continuous'|'primary'|'secondary', substance: {name, group, ait_C, tclass, tcl_C, t5_C, layer_mm, lfl_pct, rd}, zones: [{zone: '1', r_m: 1.5, est?: {method, x_m, r_m, inputs, dogrulanmali: true, verified, at}}], note}], ambient: {min, max}, defaults: {substance}, hatch: {spacing_m}}`.
  Pencereyi açıp kapatmak projeyi değiştirmez; `ext.atex` ilk kullanıcı değişikliğinde oluşur. Bozuk / elle düzenlenmiş veri onarılır (yinelenen kimlik, geçersiz bölge, sayı olmayan sıcaklık).
- **Çizim nesneleri** (TEK geri alma adımında eklenir; yeniden çizim aynı kaynağın eski nesnelerini aynı adımda siler, elle çizilen EX-BOLGE sınırlarına dokunmaz):
<!-- geliştirici -->
  - `EX-BOLGE-<bölge>` katmanında kapalı **LWPOLYLINE** (sınır; delikler `hole`) ve **HATCH** (desen `VC_EX_<bölge>`, ölçek = tarama aralığı / desen taban aralığı; aynı kaynağın bir sonraki daha ağır bölgesinin halkaları taramada **ada** olur; tarama tek-çift kuralıyla dolduğu için 0/1/2 iç içe olsa da her bölge yalnız kendi deseniyle taranır).
<!-- /geliştirici -->
<!-- geliştirici -->
  - `exzone` XDATA'sı olmayan (üçüncü taraf DXF, XDATA'sız kopya) sınırlarda ters yönlü ve aynı pafta / bölge türündeki başka bir sınırın içinde kalan halka o bölgenin **deliği** sayılır (delikteki ekipman bölge dışıdır); aynı yönlü iç içe sınırlar ayrı bölge kalır.
<!-- /geliştirici -->
  - `EX-KAYNAK` katmanında kaynak işareti (nokta: küçük daire; çizgi / alan: kaynak çizgisi) ve MTEXT etiketi (kaynak, bölgeler, yayılımlar, madde; tahminler "doğrulanmalı" yazılır).
<!-- geliştirici -->
  - Her nesnede `e._exz = {s: kaynak, z: bölge, role: 'b'|'h'|'m'|'t', g, a, tc, c, t5, l, h2, hole}` — madde verisinin anlık kopyası. DXF'te VOLTCAD XDATA **`exzone`** (JSON, ≤ 255 bayt) olarak yazılır ve geri okunur.
<!-- /geliştirici -->
- **Ekipman Ex verisi** önceliği: `e.exMark` (EXISARET; DXF XDATA **`exmark`**) > blok özniteliği (`EX`, `EX_ISARET`, `EXISARET`, `EX-ISARET`, `EXMARK`, `ATEX`) > katalog kaydı (`e.catalogId` → `rec.ex`).
- <!-- geliştirici -->**Katalog** `rec.ex` (`src/catalog.js` RECORD_SCHEMA `ex: object|null`, ayrıntılı şema `src/atex.js EX_SCHEMA`):
  `{marking, cert, gas: {epl, group, tclass, tmax_C, protection: [], eplFrom}, dust: {…}, ta: [min, max], Pmax_W, note}`.<!-- /geliştirici --> `ex` dizgi ya da yalnız `marking` verilirse işaret ayrıştırılır. Doğrulama: EPL harfi bölümle uyumlu (gaz G, toz D), grup bölümle uyumlu (II*/III*), toz bölümünde Tmax zorunlu, gazda T sınıfı yoksa uyarı, sertifika yoksa uyarı, EPL kategori / koruma tipinden çıkarıldıysa uyarı. Kurgusal örnekler: `data/catalog/generic/ex-ornek.json`.
<!-- geliştirici -->
- **Saf modüller:** `src/atex.js` (işaret ayrıştırma, katalog alanı, bölge gereksinimi, ekipman denetimi, tahmin, durum), `src/atex-zones.js` (bölge geometrisi, çizim nesneleri, çizimden bölgeler, çizim denetimi), `src/rules/atex.js` (kural paketi). Arayüz: `src/ext/atex.js`. Veri: `data/atex/patterns.json` (özgün desenler, katman renkleri), `data/atex/ornek-maddeler.json` (kurgusal maddeler).
<!-- /geliştirici -->

## Bölgeden gereksinim

Ekipmanın **ekleme noktası** bir bölge sınırının içindeyse (yaylı halka sarım sayısı ≠ 0<!-- geliştirici -->, `region.js regionWinding`<!-- /geliştirici -->; aynı pafta) o bölge uygulanır. Birden çok bölge örtüşürse (aynı atmosfer türünde):

- **bölge** = en ağır (0 > 1 > 2; 20 > 21 > 22) → gerekli EPL,
- **grup** = en zorlu (IIC > IIB > IIA; IIIC > IIIB > IIIA); hidrojen işaretli madde `h2`,
- **gaz tutuşma sıcaklığı** = en düşük AIT (yoksa gazın T sınıfı sınırı); **toz** = en düşük TCL ve T5mm, en kalın tabaka.

Gaz ve toz bölgesi birlikte varsa (hibrit) ekipmanın gaz ve toz bölümü ayrı ayrı denetlenir.

Madde verisi önceliği: projedeki kaynak (`_exz.s`) > nesnedeki etiket (DXF'ten gelen çizim) > projenin varsayılan maddesi. Yalnız EX-BOLGE-n katmanında elle çizilmiş sınırlar da bölgedir (madde verisi yoksa `EX.MADDE`).

## Kurallar ve bağıntılar

| Kod | Şiddet | Kural | Dayanak |
|---|---|---|---|
| `EX.EPL` | hata | Bölge 0/1/2 → en az Ga/Gb/Gc; Bölge 20/21/22 → en az Da/Db/Dc. EPL sırası a > b > c; gaz EPL'si toz bölgesini karşılamaz (ve tersi). 2014/34/AB kategorisi 1G/2G/3G/1D/2D/3D → Ga/Gb/Gc/Da/Db/Dc | IEC 60079-14:2013 Md. 5.3–5.4; 1999/92/AT Ek II-B (TR: Çalışanların Patlayıcı Ortamların Tehlikelerinden Korunması Hakkında Yönetmelik) |
| `EX.GRUP` | hata | Gaz: ekipman grubu ≥ madde grubu (IIC ⊇ IIB ⊇ IIA); alt bölümsüz **II** tüm gaz gruplarına (alev geçirmez `d*` ve kendinden güvenli `i*` korumada alt grup zorunludur; `Ex d II …` geçersiz sayılıp `EX.GRUP` verir; koruma tipi yazılmamışsa ya da `nC` / `nL` ise alt grup belirsizdir, "kontrol edilemedi" yazılır); **IIB+H2** IIB ve hidrojen — IIC gereksinimini ancak o noktadaki **tüm** IIC maddeleri hidrojense karşılar (hidrojen + asetilen → IIC ekipman). Toz: IIIC ⊇ IIIB ⊇ IIIA | IEC 60079-14:2013 Md. 5.5; IEC 60079-0 (grup alt bölümleri) |
| `EX.TSINIF` | hata | Gaz: **Tmax < AIT** (Tmax = açık °C değeri, yoksa T sınıfı: T1 450, T2 300, T3 200, T4 135, T5 100, T6 85 °C). AIT yoksa gazın T sınıfı sınırı (Tmax ≤ sınıf değeri). Toz: **Tmax ≤ min(⅔·TCL, T5mm − 75 K)**; tabaka > 5 mm → kontrol edilemedi (basit kural yetmez) | IEC 60079-14:2013 Md. 5.6 (toz: 5.6.3); IEC 60079-0 sıcaklık sınıfları |
| `EX.VERI` | uyarı | Bölgedeki ekipmanın Ex işareti / katalog Ex verisi yok — kontrol edilemedi | IEC 60079-14 Md. 4 (belgeler) |
| `EX.TA` | hata | Proje ortam sıcaklığı aralığı ekipmanın Ta aralığı dışında (işaretsizse −20 … +40 °C). Yalnız en düşük ya da yalnız en yüksek sıcaklık girildiyse o değer aralığın iki ucuyla da karşılaştırılır | IEC 60079-0 |
| `EX.TAVERI` | kontrol edilemedi / uyarı | Proje ortam sıcaklığı girilmedi. Ta aralığı −20 … +40 °C'den dar ekipman "kontrol edilemedi" olur. Aralığı bunu kapsayan ekipman −20 … +40 °C kabulüyle uygun yazılır; kabul listede ve MESAJLAR'da proje başına bir satırda söylenir | IEC 60079-0 |
| `EX.MADDE` | kontrol edilemedi | Bölgenin madde grubu / tutuşma sıcaklığı yok (bölge başına bir bulgu) | IEC 60079-10-1 / -10-2 (proje girdisi) |
| `EX.TAHMIN` | uyarı | Yayılım basitleştirilmiş tahminden alındı, "doğruladım" işaretlenmedi | — |
| `EX.KAYNAK` | uyarı | Kaynak tutarsız: dış bölge yarıçapı iç bölgeden küçük, aynı bölge iki kez, grup girilmemiş, gaz + toz aynı kaynakta, nokta kaynakta r = 0 | — |

Sınır eşitliği ihtiyatlı okunur: T sınıfı / tutuşma sıcaklığı eşlemesinde T4 ancak tutuşma sıcaklığı 135 °C'nin **üzerindeki** gazlar için uygundur; bu yüzden AIT = 135 °C ve T4 cihaz `EX.TSINIF` verir (Tmax < AIT). Gazın kendi T sınıfı verilmişse (AIT yok) aynı sınıf uygundur (T4 gaz → T4 cihaz). **İlişkili cihaz** (`[Ex ia Ga] IIC`, tüm işaret köşeli parantezde) bölge içinde bulunursa `EX.EPL` hatası verir (bölge dışına kurulmalı; IEC 60079-14 Md. 16). Saha cihazındaki ilişkili devre parantezi (`Ex db [ia Ga] IIC T4 Gb`) cihazın EPL'si sayılmaz. Eski işaretlerde (EPL yok) EPL önce 2014/34/AB kategorisinden, o da yoksa koruma tipinden (ia → Ga, db/eb/ib/mb/pxb/q/ob → Gb, ec/ic/nA/nR/nC → Gc; toz ta/tb/tc …) **çıkarılır** ve bulguda "kategori / koruma tipi üzerinden" yazılır.

**Kontrol edilemeyen koşullar "uygun" sayılmaz.** 5 mm'den kalın toz tabakasında ⅔·TCL / T5mm − 75 K kuralı yetmez; TCL ya da T5mm'den biri girilmemişse (tabaka kalınlığı 0 yazılmadıkça) toz sıcaklığı denetimi eksiktir. İşaretteki kategori ile yazılı EPL aynı düzeyi göstermiyorsa (ör. `II 3G … Gb`) düşük olanı geçerlidir: bölgeye yetmiyorsa uygun değil, yetiyorsa kontrol edilemedi. Koruma tipinin verebileceği düzey yazılı EPL'den düşükse (ör. `Ex nA … Gb`, `Ex tc … Db`) aynı kural uygulanır. Birden çok koruma tipi yazılıysa ve hiçbiri tek başına yazılı EPL'yi sağlamıyorsa (ör. `Ex db eb IIC T4 Ga`) EPL "kontrol edilemedi" olur, sertifikadan doğrulayın; açıkça birleşik yazım (`db+eb`) bunun dışındadır. Birden çok T sınıfı yazılıysa en sıcağı alınır; düzeyi belirsiz eski tipler (`d`, `e`, `tD` …) karşılaştırılmaz. Bu satırlar EXLISTE'de "Kontrol edilemedi" yazılır ve uygun sayısına girmez.

Kaynağın maddesi ya da bölge türü değişirse yayılım tahminindeki "doğrulandı" işareti kalkar (tek geri alma ikisini de getirir).

**Ex işareti ayrıştırma** (`parseExMarking`): `Ex`/`EEx` bölümleri, koruma tipleri (harf duyarlı: `db` koruma tipi, `Db` EPL; `de` → d + e), grup (I, II, IIA…IIC, IIB+H2, IIIA…IIIC), T sınıfı ya da `T85°C`, EPL, `II 2G` / `II 2GD` / `II 2G 2D` kategorisi, `-40°C ≤ Ta ≤ +60°C` / `Ta = -20 °C to +55 °C`, IECEx / ATEX sertifika numarası, ayrık yazılmış `T 135 °C`, elektrik dışı ekipman koruma tipi `h`, ilişkili cihaz `[Ex …]`. Birleşik işarette (`… Gb / Ex tb IIIC T85°C Db`) gaz ve toz bölümleri ayrı tutulur.

## Basitleştirilmiş tahmin (doğrulanmalı)

**Serbest jet seyrelme** — değişken yoğunluklu yuvarlak jetin eksen derişimi için literatür korelasyonu (Chen & Rodi, 1980):

C(x)/C0 ≈ K · (d_eff / x) · √(ρg/ρa),  K ≈ 5,4

Yayılım, eksen derişiminin k·LFL'ye düştüğü uzaklıktır: **x = K · d_eff · √rd · C0 / (k · LFL)** (rd = gaz/hava bağıl yoğunluğu, k güvenlik çarpanı, varsayılan 0,5). Kısılmış akışta (p_mutlak/p_atm ≥ ((γ+1)/2)^(γ/(γ−1)) ≈ 1,89, γ = 1,4) sözde kaynak eşdeğer çapı **d_eff ≈ d·√(p_mutlak/p_atm)**. Önerilen r, x'in 0,1 m'ye yukarı yuvarlanmışıdır.

Bu bir **IEC 60079-10-1 hesap yöntemi değildir**: havalandırma derecesi ve kullanılabilirliği, engeller, sıvı salımı / havuz buharlaşması, düşük hızlı salım ve ağır gaz yayılımı yoktur (rd > 1,2 ve kısılmamış akışta ayrıca uyarı). Salım derecesi → bölge önerisi (sürekli → 0/20, birincil → 1/21, ikincil → 2/22) yalnız başlangıç önerisidir (orta seyrelme / iyi kullanılabilirlik varsayımı). Uygulanan tahmin "doğrulanmalı" olarak saklanır; kullanıcı "tahmin doğrulandı" işaretleyene kadar `EX.TAHMIN` üretilir.

## Bölge geometrisi

- **Nokta:** r yarıçaplı daire (iki yarım daire, bulge = 1).
- **Çizgi:** her parçanın r yarıçaplı kapsülü (iki yarım daire uç) → <!-- geliştirici -->`region.js unionAll` <!-- /geliştirici -->birleşimi (yaylar korunur). Bulge'lı kaynak çizgisi önce çokgenleştirilir.
- **Alan:** kapalı polyline CCW'ye çevrilir, <!-- geliştirici -->`offset2d.js offsetPline(…, −r, {gapType: 1})` ile <!-- /geliştirici -->**yay köşeli** dışa öteleme (gerçek uzaklık bölgesi; alan = A + çevre·r + πr² dikdörtgende). Öteleme başarısız olursa yedek: alan ∪ kenar kapsülleri (aynı Minkowski bölgesi). r = 0 → alanın kendisi.
  Sınırdaki yay parçaları (iki yaydan çizilmiş daire dahil) bölgede ve projede korunur. Eski sürümde eklenmiş alan kaynaklarında yaylar kirişe indirilmişti ve geri getirilemez: yaylı sınırı olan kaynağı silip çizimdeki sınırdan yeniden ekleyin.
- Tarama aralığı varsayılan 0,25 m (EXBOLGE'de değiştirilebilir); desen taban aralığı 6 desen birimi.

## Tarama desenleri ve katmanlar (özgün)

| Bölge | Katman | Renk | Desen |
|---|---|---|---|
| 0 | `EX-BOLGE-0` | kırmızı | `VC_EX_0` sık 45°/135° çapraz |
| 1 | `EX-BOLGE-1` | turuncu | `VC_EX_1` 45° çizgi |
| 2 | `EX-BOLGE-2` | sarı | `VC_EX_2` kesikli 45° |
| 20 | `EX-BOLGE-20` | koyu kahve | `VC_EX_20` çapraz + nokta |
| 21 | `EX-BOLGE-21` | kahve | `VC_EX_21` 135° çizgi + nokta |
| 22 | `EX-BOLGE-22` | açık kahve | `VC_EX_22` seyrek kaydırmalı nokta |

Desenler VoltCAD için özgündür (PAT biçimi `data/atex/patterns.json` içinde; acad.pat ya da başka bir yazılımın desenleri kullanılmamıştır). Kurumsal gösterim standardınız varsa katman renklerini / desenlerini değiştirebilirsiniz; denetim katman adına ve nesnenin bölge etiketine bakar.

## Varsayımlar ve sınırlar

- Ekipman konumu **ekleme noktasıdır**; bölge sınırını kesen büyük ekipman (kısmen içeride) yakalanmaz. Yükseklik (3B bölge hacmi, ör. havadan ağır gazda zemin seviyesi) yoktur — bölgeler 2B plan izdüşümüdür.
- Denetlenen ekipman: katalog bağlantılı, Ex işaretli / öznitelikli bloklar, VoltCAD sembolleri (`VC_*`) ve cihaz işlevli bloklar; EX- katmanındaki bloklar ve işaretsiz yabancı bloklar (mobilya vb.) denetlenmez. İç içe blok içindeki ekipman ayrıca aranmaz.
- Bölge sınıflandırmasının kendisi (salım derecesi, havalandırma, kullanılabilirlik, IEC 60079-10-1 Ek hesapları), kablo ve tesisat kuralları (IEC 60079-14 Md. 9 ve sonrası), kendinden güvenli devre parametre doğrulaması (Uo/Io/Co/Lo), koruma tiplerine özgü montaj kuralları ve muayene (IEC 60079-17) bu birimin kapsamı dışındadır.
- Madde verisi (grup, AIT, TCL, T5mm, LFL) kullanıcı girdisidir; dağıtılan örnek maddeler kurgusaldır.
- Bulgular yalnız denetim içindir; ATEX / IECEx sertifikası, yetkin kişi değerlendirmesi ve patlamadan korunma dokümanının yerini tutmaz.

## Testler

`tests/atex.test.js`: Ex işareti ayrıştırma; EPL (Bölge 1'de Gc armatür → `EX.EPL`), grup (IIC gazında IIB cihaz → `EX.GRUP`; II, IIB+H2), sıcaklık (T4 cihaz, AIT 130 °C → `EX.TSINIF`; toz ⅔·TCL / T5mm − 75 K), Ta; tahmin (elle hesapla aynı, doğrulanmalı); geometri alanları (daire, kapsül, A + Pr + πr²); çizim nesneleri ve ada; kural paketi (çizim + proje, katalog / öznitelik / nesne Ex verisi, EX.TAHMIN, EX.MADDE); katalog `ex` alanı ve kurgusal örnekler; DXF 2004 → LibreDWG gidiş-dönüş (EX-BOLGE-1 katmanında HATCH `VC_EX_1`, `exzone` / `exmark` XDATA, geri okunan çizimde `EX.EPL`); EXBOLGE / EXLISTE / EXISARET / EXTAHMIN pencereleri (sahte DOM).
