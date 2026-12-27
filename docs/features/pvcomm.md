# FV topraklama / eşpotansiyel bağlama + IEC 62446-1 devreye alma formları (Dalga 3, pvcomm)

**Ne yapar:** STRING (Dalga 2e-6) ve GESDC (Dalga 2e-7) ile kurulan FV dizi tasarımını iki yönden tamamlar:

- **GESTOPRAK** — çerçeve / taşıyıcı yapının koruyucu topraklamasını, dış YKS ile yıldırım eşpotansiyel bağlamasını, bağlama iletkeni kesitini, dizinin işlevsel topraklamasını (galvanik ayırma, FE iletkeninde arıza kesme düzeni), yüzen dizide yalıtım izlemeyi, trafosuz eviricide kaçak akım korumasını, TT sisteminde RA · IΔn koşulunu ve OG bağlantıda toprak potansiyel yükselmesini (UE / UT ≤ UTp) denetler. UTp **tek yerden** — proje topraklama yöntemi (`src/earthing/method.js`, TOPRAKYONTEM<!-- geliştirici -->; Dalga 3A earthlp<!-- /geliştirici -->) — alınır.
- **GESTEST** — IEC 62446-1 Kategori 1 devreye alma test listesini kurar: her string için ölçüm koşuluna (hücre sıcaklığı, ışınım) çevrilmiş **beklenen Voc ve Isc**, ölçülen değerler, sapma yüzdesi, kutup, artı / eksi–toprak yalıtım direnci; elle işaretlenen testler (AC devresi, işlevsel testler…). **Boş form** (sahaya götürülecek; beklenen değerler yazılı, ölçüm sütunları boş) ve **dolu form** PDF ve XLSX olarak `forms/pv/*.vform` şablonlarından üretilir. Ölçülen değer beklenenden **%5'ten** (proje girdisi) fazla saparsa **FV.TEST** uyarısı çıkar.

Bulgular **"pvcomm" kural paketiyle** (`src/rules/pvcomm.js`) BULGULAR / MESAJLAR / KURALDENETIM'de görünür.

> **Ön tasarım ve kayıt aracıdır; resmî test raporu, mevzuat yorumu ya da onaylı hesap değildir.** Dayanaklar: IEC 62446-1:2016+A1:2018 (Kategori 1 test rejimi), IEC 60364-4-41:2005, IEC 60364-7-712:2017, IEC 62548-1:2023, IEC 62109-2:2011, IEC 62305-3:2010, EN 50522:2010 / TR Topraklamalar Yönetmeliği. Standart metni, tabloları ve test formları çoğaltılmaz; test adları ve ölçütler kendi sözlerimizle özetlenmiş, bağıntılar yeniden türetilmiştir. "Doğrulanmalı" diye işaretlenen madde numaraları, en küçük kesitler ve yalıtım direnci sınırları lisanslı metinden doğrulanmalıdır. Ürün / yazılım markaları komut ya da arayüz adı olarak kullanılmaz.

## Komutlar
| Komut | Diğer adlar | İş |
|---|---|---|
| `GESTOPRAK` | `FVTOPRAK`, `PVEARTH` | Topraklama ve eşpotansiyel bağlama penceresi (STRING tasarımı başına ayar + denetim sonucu) |
| `GESTEST` | `FVTEST`, `GESDEVREYEALMA`, `PVCOMM` | Devreye alma penceresi: künye, ölçüm koşulu, tolerans, yalıtım tablosu, string ölçüm tablosu, Kategori 1 listesi; "Boş / Dolu form PDF", "Boş / Dolu form XLSX", "Şablonları RAPORLAR'a ekle" |

`Elektrik → Güneş enerjisi (GES)` menüsü: "FV topraklama ve eşpotansiyel bağlama…", "FV devreye alma testleri (IEC 62446-1)…". **GESDC** penceresinde de "Topraklama (GESTOPRAK)" ve "Devreye alma testleri (GESTEST)" düğmeleri vardır (`src/ext/pvelec.js`). Önce **STRING** ile tasarım kurulmalıdır; dizi topraklaması, AC sistemi (TN / TT / IT) ve AG / OG bağlantı **GESDC**'den okunur.

## Model ve kalıcılık
- **Girdi:** STRING tasarımı (`project.ext.pvstrings.designs[i]`), GESDC ayarı (`project.ext.pvelec.items[tasarım]`; salt okunur), proje topraklama yöntemi (`project.ext.earthing`, TOPRAKYONTEM), YKS durumu (GESDC / BOYUTLANDIR / YILDIRIM — `lpsFromProject`).
- **Kayıt:** `project.ext.pvcomm = {v, items: {[tasarım kimliği]: {earth?, comm?}}}` — `.vcad` "panels" verisiyle ve tarayıcı deposunda saklanır. `earth`: topraklama ayarı (`normalizeEarth`), `comm`: ölçüm verisi (`normalizeComm`: `cond {G, Tamb, Tmod, n, irr}`, `tol`, `tolSpread`, `usysBasis`, `riso {verified, source, rows [{uMax, testV, min, strict?}]}`, `meta`, `rows {[string]: {voc, isc, pol, risoP, risoN, testV, G?, Tmod?, note}}`, `items {[test]: {result, note}}`). Kural paketi yalnız kaydı olan tasarımları denetler; pencere açılınca ilgili kayıt oluşur. Çizim nesnesi üretilmez (DXF'e bir şey yazılmaz).
- **AC sistemi:** GESDC'de "projeden" seçiliyse (varsayılan) kök panoların topraklama sistemi kullanılır; TT'de boş RA alanı yerine kök panonun RA değeri alınır. GESDC'de elle seçilen sistem projedekinden farklıysa TT denetimi "kontrol edilemedi" olur (`FV.TOPRAK.TT`).
- **String kimliği:** `E<evirici>.M<MPPT>.S<sıra>` (1'den; STRING `config.mppts` ve `nInv` ile; boş MPPT girişleri atlanır). Her string formda bir satırdır.
- **Saf modüller:** `src/pv/earthing.js` (`analyzePvEarthing`, `bondRequirement`, `normalizeEarth`, `earthWorst`), `src/pv/commissioning.js` (`commissioningModel`, `expectedString`, `measurementCellTemp`, `enumerateStrings`, `isoLimit`, `normalizeComm`, `reportSources`, `CAT1_TESTS`, `DEFAULT_RISO`).

## Bağıntılar — devreye alma (GESTEST)
- **Hücre sıcaklığı (ölçüm anı):** modül arka yüz sıcaklığı girilmişse o; yoksa STRING sıcaklık modeli **T = T_ortam + (NOCT − 20 °C) · G / 800 W/m²**<!-- geliştirici --> (`src/pv/strings.js cellTemps` aynen çağrılır)<!-- /geliştirici -->. NOCT / NMOT yoksa STRING'in tasarım kabulü (ortam + ΔT, ΔT = `dTcellDefault`, 30 K) ölçüm anının ışınımıyla ölçeklenir: **T = T_ortam + ΔT · G / 1000 W/m²** ve "modül sıcaklığını girin" notu yazılır (en kötü durum kabulü düşük ışınımda hücre sıcaklığını abartıp beklenen Voc'u düşürürdü); sıcaklık hiç yoksa 25 °C (STC) ve not.
- **Beklenen modül Voc(T) = Voc,STC · [1 + βVoc/100 · (T − 25)]** — `moduleAt` (STRING ile aynı işlev; βVoc yoksa STRING varsayılanı). T = STRING en düşük hücre sıcaklığı verildiğinde beklenen string Voc, STRING'in **Voc,maks = Ns · Voc(Tmin)** değerine birebir eşittir (testle doğrulanır).
- **Işınım düzeltmesi (isteğe bağlı):** tek diyot modelinin açık devre bağıntısından **ΔVoc(G) = Nc · n · (k·T/q) · ln(G / 1000)** (Nc: modülün seri hücre sayısı — PAN içe aktarmada `cellsSeries`; n: ideallik çarpanı, proje girdisi, varsayılan 1,2; T kelvin). Nc yoksa düzeltme yapılmaz ve not yazılır; "ışınım düzeltmesi" kutusu kapatılabilir.
- **Beklenen string Voc = Ns · [Voc,mod(T) + ΔVoc(G)]**; **beklenen Isc = Isc,STC · (G / 1000) · [1 + αIsc/100 · (T − 25)]** (seri stringde akım modül akımıdır). Işınım girilmezse Voc için G = 1000 W/m² alınır; **Isc değerlendirilmez** (sapma boş, durum "denetlenmedi", not yazılır). String satırındaki G yalnız > 0 ise kullanılır.
- **Sapma = (ölçülen − beklenen) / beklenen · 100 %**; |sapma| > tolerans (varsayılan **%5**, proje girdisi; 0 ya da negatif girilirse varsayılan kullanılır ve not yazılır) → **FV.TEST** (uyarı). Tam sınırda bulgu yok.
- **Aynı MPPT tutarlılığı:** ölçülen / beklenen oranlarının yayılımı (max − min) / ortalama > `tolSpread` (varsayılan %5) → **FV.TEST.FARK** (eksik / ters modül, gölge, bağlantı hatası işareti).
- **Yalıtım direnci:** sistem gerilimi dayanağı proje girdisidir (`usysBasis`): **`max` (varsayılan) = max(Ns · Voc,STC · 1,25; Ns · Voc(Tmin))**, `stc125` = Ns · Voc,STC · 1,25, `tmin` = STRING **Voc,maks = Ns · Voc(Tmin)**; stringlerin en büyüğü alınır. Dayanak lisanslı metinden doğrulanmalıdır (varsayılan, ikisinden yüksek test gerilimini seçen ihtiyatlı tercihtir). Tablo satırı (sistem gerilimi üst sınırı → test gerilimi, en küçük direnç) **proje girdisidir**. Dağıtılan başlangıç değerleri (< 120 V: 250 V / 0,5 MΩ — `strict` satır, tam 120 V bir üst satıra düşer; ≤ 500 V: 500 V / 1 MΩ; üstü: 1000 V / 1 MΩ) yaygın yayımlanmış sınıflardır, lisanslı metinle karşılaştırılmamıştır (`verified: false` → modelde not; kullanıcı doğrulayıp işaretler). Ölçüt: **min(R+, R−) ≥ R_min** ve girilmişse test gerilimi ≥ tablo test gerilimi → aksi **FV.TEST.RISO** (hata).
- **Kutup:** "TERS" → **FV.TEST.POL** (hata).
- **String sonucu:** ölçüm yok → boş; ölçülenlerin hepsi uygun ve dört ölçüm (Voc, Isc, R, kutup) tam → "uygun"; uygun ama eksik → "eksik"; herhangi biri uygun değil → "uygun değil".

### Kategori 1 test listesi (özet; standart metni değildir)
| No | Test | Durum kaynağı |
|---|---|---|
| K1.AC | AC devre testleri (IEC 60364-6 doğrulaması) | elle |
| K1.PE | Koruyucu topraklama / eşpotansiyel iletken sürekliliği | GESTOPRAK: bağlama yoksa ve gerekmiyorsa "uygulanmaz" |
| K1.POL | Kutup testi | string tablosu |
| K1.BOX | Birleştirici kutu testi | GESDC: kutu yoksa "uygulanmaz" |
| K1.VOC | String açık devre gerilimi | string tablosu |
| K1.ISC | String akımı (kısa devre) | string tablosu |
| K1.FUNC | İşlevsel testler (ayırıcılar, evirici, şebeke kesilmesinde durma) | elle |
| K1.RISO | DC devre yalıtım direnci | string tablosu |

Elle seçilen sonuç otomatik sonucun önüne geçer. Madde numaraları lisanslı metinden doğrulanmalıdır.

## Bağıntılar — topraklama (GESTOPRAK)
| Kod | Denetim | Ölçüt / dayanak |
|---|---|---|
| `FV.TOPRAK.KORUMA` | Modül sınıf II değilse çerçeve / taşıyıcı koruma iletkenine bağlı | IEC 60364-4-41 411.3.1.1; IEC 61730-1 koruma sınıfı |
| `FV.TOPRAK.YKS` | Dış YKS var ve ayırma mesafesi **sağlanmıyorsa** dizi metal yapısı YKS'ye / eşpotansiyel baraya bağlı | IEC 62305-3 6.2, 6.3 (ayırma<!-- geliştirici -->: `src/pv/spd.js lpsSituation`<!-- /geliştirici -->) |
| `FV.TOPRAK.KESIT` | Bağlama iletkeni ≥ en küçük kesit: yıldırım akımı taşıyan Cu 16 / Al 25 / Fe 50 mm², öteki eşpotansiyel Cu 6 / Al 10 / Fe 16 mm² | IEC 62305-3 Tablo 8 / 9 sınıfı değerler; IEC 62548-1 (doğrulanmalı) |
| `FV.TOPRAK.FE` | Kutup işlevsel topraklıysa galvanik ayırma (yalıtım trafolu evirici) ya da üretici izni | IEC 62548-1; IEC 62109-2 (doğrulanmalı) |
| `FV.TOPRAK.FECIHAZ` | FE iletkeninde toprak arızasını kesen düzen (sigorta / kesici / direnç) | IEC 62548-1 (doğrulanmalı) |
| `FV.TOPRAK.IZOLE` | Yüzen dizide yalıtım direnci ölçümü / toprak arızası uyarısı | IEC 62548-1 / IEC 62109-2 (doğrulanmalı) |
| `FV.TOPRAK.KAK` | Trafosuz eviricide B tipi KAK ya da evirici içi RCMU / üretici beyanı | IEC 60364-7-712 712.531.3.101 (doğrulanmalı) |
| `FV.TOPRAK.TT` | **RA · IΔn ≤ UL** (UL = 50 V AC, proje girdisi) | IEC 60364-4-41 411.5.3 |
| `FV.TOPRAK.UTP` | OG bağlantı, çerçeveler ortak topraklamada: **UE = r · IE · ZE ≤ UTp** ya da hesaplanan dokunma gerilimi **UT ≤ UTp** | EN 50522 6.2 akışı; `evaluateEarthing` (earthlp) |
| `FV.TOPRAK.VERI` | UTp eğrisi kullanıcı tarafından doğrulanmadı / tanımsız | `verifyFinding` (earthlp) |

- **UTp(tf)** yalnız proje topraklama yönteminden: elle UTp girilmişse önce o (resolveUTp kuralı); yoksa proje yöntemi (EN 50522 / TR eğrisi, log-log enterpolasyon). Projede yöntem hiç seçilmemişse bu yeni denetimde varsayılan profil (EN 50522) kullanılır ve iletide "varsayılan" yazılır; dağıtılan eğri doğrulanmamış olduğundan `FV.TOPRAK.VERI` uyarısı da çıkar.
- Bağlama gereksinimi `bondRequirement`: sınıf I ya da sınıfı bilinmeyen modül → koruyucu bağlama; YKS + ayırma sağlanmıyor → yıldırım bağlaması (kesit yıldırım değerine çıkar). Ayırma bilinmiyorsa denetlenmedi.
- Bilgi düzeyindeki ve geçen denetimler bulgu üretmez; "denetlenmedi" durumları `unchecked` bulgudur.

## Formlar (forms/pv/*.vform)
| Şablon | Kaynak<!-- geliştirici --> (`registerReportSource`)<!-- /geliştirici --> | İçerik |
|---|---|---|
| `fv-kunye` | `fv_kunye` | künye (tesis, test eden, ölçü aletleri ve kalibrasyon…), tasarım özeti, ölçüm koşulu, kabul ölçütleri |
| `fv-test-listesi` | `fv_test_listesi` | Kategori 1 listesi: kapsam / durum, sonuç, not |
| `fv-string-olcum` | `fv_string_olcum` | MPPT'ye göre gruplu string tablosu: T, G, beklenen / ölçülen Voc ve Isc, sapma, kutup, R+, R−, R_min, test gerilimi, sonuç |
| `fv-topraklama` | `fv_topraklama` | GESTOPRAK denetimleri + boş "saha kontrolü" sütunu (topraklama ayarı yoksa "kayıt yok") |

Boş formda ölçülen değerler, sapma, sonuç ve künye alanları boş bırakılır; beklenen değerler girilen (planlanan) ölçüm koşuluna, koşul yoksa STC'ye göre yazılır. PDF rapor motoruyla (<!-- geliştirici -->`src/reports.js composeBook / bookPdf`: <!-- /geliştirici -->yer imleri, sayfa numarası), XLSX şablon başına bir sayfa olarak (`reportsXlsx`) üretilir. "Şablonları RAPORLAR'a ekle" şablonları proje rapor yöneticisine kopyalar; kaynaklar seçili STRING tasarımına göre dolar.

## Kabuller ve sınırlar
- Eviriciler özdeş kabul edilir (STRING modeli); string başına farklı ışınım / modül sıcaklığı satırda (`G`, `Tmod`) verilebilir (arayüzde ortak koşul girilir).
- Işınım düzeltmesi basit tek diyot yaklaşımıdır (seri / paralel direnç, spektrum ve açı etkileri yok); düşük ışınımda (< 400 W/m²) ölçüm belirsizliği büyür — test koşulu üretici / standart önerisine göre seçilmelidir.
- Isc'de ışınım doğrusal kabul edilir; ölçüm anındaki ışınımın kararlı olduğu varsayılır.
- Kategori 2 ve ek testler (I-V eğrisi, termografi vb.) bu birimde yoktur.
- Topraklama denetimi tasarım verisine dayanır; saha sürekliliği / topraklama direnci ölçümleri formdaki "saha kontrolü" sütununa elle yazılır.
- Yalıtım direnci tablosu, tolerans ve UL proje girdisidir; dağıtılan değerler örnek başlangıç değeridir.
- Yalıtım sınır tablosunda boş ya da geçersiz hücre varsa başka satırın değeri kullanılmaz: sınır "—" yazılır, yalıtım ölçümleri değerlendirilmez.
- TT denetiminde RA ve IΔn sıfırdan büyük, UL 0–50 V arasında olmalıdır; değilse sonuç "kontrol edilemedi" olur.

## Testler
`tests/pvcomm.test.js` (saf mantık: beklenen Voc(T) STRING ile aynı, hücre sıcaklığı, ışınım düzeltmesi, yalıtım tablosu, sapma > %5 → FV.TEST, topraklama denetimleri, OG UTp, kural paketi, şablonların geçerliliği, her string için bir form satırı, boş / dolu form, XLSX) ve `tests/pvcomm-ext.test.js` (komutlar, GESDC düğmeleri, kalıcılık, ölçüm girişi, PDF / XLSX, RAPORLAR kurulumu).

- Düzen değişince karşılığı kalmayan string ölçümleri formlara girmez; `FV.TEST` bulgusu bunları adlarıyla bildirir.
