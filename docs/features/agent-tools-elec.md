# Ajan elektrik araçları (agent-tools-elec, Dalga 4C)

Yapay zekâ ajanının elektrik tasarım araçları: kablo kesiti, pano çizelgesi, otomatik devre, aydınlatma yerleşimi,
tesisat denetimi ve kısa devre. Çekirdek (döngü, araç kaydı, öneri modeli) `agent-core` birimindedir
([agent-core](agent-core.md)); CAD araçları [agent-tools-cad](agent-tools-cad.md) birimindedir. Bu birim yalnız
araçları ekler.

**Sayıları ajan üretmez.** Her araç VoltCAD'in mevcut hesap modülünü çağırır (pano cetveli, IEC 60364-5-52 tabloları,
AUTODEVRE, ARMYERLES / ACILYERLES, IEC 60909 kısa devre). Bu yüzden ajanın verdiği sayı, aynı girdiyle PANO, AUTODEVRE,
ARMYERLES ya da TESISATDENETIM komutunun verdiği sayıyla aynıdır. <!-- geliştirici -->Testler bunu modüllerin altın örnekleriyle denetler.<!-- /geliştirici -->

Ağa çıkmaz. Araçlar çizimi doğrudan değiştirmez. Değişiklik isteyen iki araç (`elec_circuit_propose`,
`elec_light_propose`) **öneri** üretir. Öneri yalnız kullanıcı "Uygula"ya basarsa tek geri alma adımı olarak uygulanır
(işlem günlüğünde `cmd='AGENT'`). Pano cetveli (proje verisi) hiçbir araçla değişmez.

> **Ön tasarım yardımıdır.** Sonuçlar yetkili mühendis tarafından proje kabulleri ve yürürlükteki standart baskısıyla
> doğrulanmalıdır. Bu uyarı her araç çıktısında `not` alanında bulunur.

| Dosya | İçerik |
|---|---|
| `src/agent/tools/elec-size.js` | `elec_cable_size` ve birimin ortak yardımcıları: `elecMeta`, kaynak madde listesi `SRC`, `checkInput`, kum havuzu farkı `sandboxOps`. |
| `src/agent/tools/elec-panel.js` | `elec_panel_schedule`: pano projesinin hesap cetveli, kesme kapasitesi denetimi, kopyada kesit / faz önerileri. |
| `src/agent/tools/elec-autocircuit.js` | `elec_circuit_plan` (okuma) ve `elec_circuit_propose` (öneri): yük sembollerini devrelere ayırma. |
| `src/agent/tools/elec-light.js` | `elec_light_layout` (okuma) ve `elec_light_propose` (öneri): genel (EN 12464-1) ve acil (EN 1838) yerleşim. |
| `src/agent/tools/elec-audit.js` | `elec_audit`: tesisat denetimi (TESISATDENETIM ile aynı). |
| `src/agent/tools/elec-sc.js` | `elec_short_circuit`: IEC 60909-0 kısa devre, ısıl dayanım, kesme kapasitesi. |
| `src/ext/agent-tools-elec.js` | Araçların uygulama geneli kayda eklenmesi, `AJANELEKTRIK` diyaloğu. |
| `tests/agent-tools-elec.test.js` | Kabul testleri (ağsız). |

## Araçlar

| Ad | Tür | Hesap motoru | Ne yapar |
|---|---|---|---|
| `elec_cable_size` | okuma | `src/panel.js computePanel`<!-- geliştirici --> (→ `ampacity.js`, `calc.js`)<!-- /geliştirici --> | Tek devre: Ib, In önerisi, Iz′ (sıcaklık ve gruplama düzeltmeli), gerilim düşümü, Ze verilirse TN otomatik kesme. Önerilen kesit = Iz′, %e ve otomatik kesme koşullarının en büyüğü. |
| `elec_panel_schedule` | okuma | `src/panel.js computeProject`, `rowIssues` | Pano toplamları (kurulu / talep gücü, akım, ana şalter, faz dengesizliği, besleme %e, Σ%e, Ze, Ik, Icn denetimi) ve devre satırları (uygunsuzluklarla). `suggest`: `size` / `balance` önerileri projenin kopyasında. |
| `elec_circuit_plan` | okuma | `src/autocircuit.js planCircuits` | Priz / aydınlatma sembollerini devrelere ayırır; numaralar, sembol UID'leri, güç ve güzergâh boyu. |
| `elec_circuit_propose` | öneri | `src/autocircuit.js autoCircuitChanges` | Aynı planı öneri olarak sunar: PANO / DEVRE / GUC öznitelikleri, linye güzergâhları ve etiketleri. |
| `elec_light_layout` | okuma | `src/light/autolayout.js autoLayout`, `src/light/emerg-auto.js placeEmergency` | Genel: lümen yöntemi + SHR sınırlı ızgara + doğrudan / dolaylı hesapla doğrulama. Acil: EN 1838 vurgu noktaları, kaçış yolu aralığı, anti-panik ızgarası. |
| `elec_light_propose` | öneri | aynı | Armatür sembolü (INSERT) ekleme önerisi: ARMYERLES / ACILYERLES ile aynı blok, katman ve işaretler. |
| `elec_audit` | okuma | `src/autocircuit.js auditInstallation` | Atanmamış semboller, projede olmayan panolar, güzergâhsız devreler, sembolsüz güzergâhlar, cetvelle eşleşmeyen devreler, bayat satırlar, uygunsuz satırlar; nesneler UID ile. |
| `elec_short_circuit` | okuma | `src/panel.js computeProject`<!-- geliştirici --> (→ `sc60909.js`)<!-- /geliştirici --> | Her düğümde I"k3, ip, κ, R/X, Ze, I"k1min. `mode: "chain"` verilen trafo + kablo zinciri, `"project"` pano projesi. `t_s` ile ısıl dayanım, Icn ile kesme kapasitesi. |

<!-- geliştirici -->Araç açıklamaları ve şema metinleri modele gönderilir; arayüz dizgisi değildir, bu yüzden `t()` ile sarılmaz.<!-- /geliştirici -->
Kullanıcının da gördüğü varsayım, uyarı ve kaynak metinleri çevrilir.

## Ortak çıktı sözleşmesi

Her araç çıktısında şu alanlar bulunur (`elecMeta`):

| Alan | İçerik |
|---|---|
| `varsayimlar` | Aracın kullandığı kabuller: verilmeyen girdinin yerine konan değer (ör. "cos φ = 0,9 alındı", "priz 300 W/adet (proje kabulü)", "Hedef Ēm = 500 lx"). |
| `uyarilar` | Sınır aşımları, uygunsuzluklar, elle girilmesi gereken değerler, doğrulanması gereken bilgiler. |
| `kaynak_madde` | Standart / yönetmelik maddeleri. Madde numarası doğrulanamayanlar "doğrulanmalı" diye işaretlidir. |
| `motor` | Sayıları üreten VoltCAD modülleri (dosya ve işlev). |
| `not` | "Ön tasarım yardımıdır" uyarısı. |

Öneri araçlarında öneri deposu yalnız `ops`, `label` ve `rationale` alanlarını saklar. Bu yüzden aynı bilgi önerinin
gerekçesine (`rationale`, en çok 2000 karakter) de yazılır; kullanıcı önizlemede görür.

Okuma çıktıları `fitRows` ile 4000 token bütçesine sığdırılır. Sığmayan satırlar atılır, `truncated: true` döner;
`elec_panel_schedule` `offset` ile devam eder.

## Birimler ve şema

Birimler alan adındadır: `L_m`, `P_kW`, `I_A`, `S_mm2`, `U_V`, `Ze_ohm`, `ring_m`, `E_lx`, `Sr_kVA`, `t_s` …
Bütün şemalar `additionalProperties: false` ile kapalıdır. Bu yüzden:

- şema dışı birim (`L_ft`, `P_hp`, `E_fc`) bilinmeyen alan olarak reddedilir;
- birimli dizgi (`"30 m"`) tip hatası olarak reddedilir;
- standart dışı kesit (`S_mm2: 7`) ve anma akımı `enum` ile reddedilir.

Çekirdek döngü (`executeToolCall`) girdiyi şemayla doğrular ve hatayı `is_error: true` olarak modele döndürür. Araçlar
doğrudan çağrıldığında da aynı şemayla yeniden doğrular (`checkInput`).

Kök şemada `anyOf` / `oneOf` kullanılmaz (bazı sağlayıcılar kabul etmez). "P_kW ya da I_A" gibi koşullar `run()`
içinde denetlenir.

## Öneri araçları belgeyi nasıl değiştirmez

`sandboxOps` çizimin kopyasını kurar (`cad-lisp.js sandboxDoc`). Değişiklik yalnız kopyada yapılır: AUTODEVRE'nin
`autoCircuitChanges` değişiklik listesi ya da armatür eklemeleri. Kopya ile asıl belge arasındaki fark İşlem API v1
listesine çevrilir (`diffToOps`). Ek olarak blok tanımı farkları da öneriye girer (`{op:'block'}`). Bu iki durumda
gereklidir: sembol bloğu ekleme (`ensureSymbolBlock`) ve PANO / DEVRE / GUC öznitelik tanımları (`ensureAttdefs`).

Sıra şöyledir: katmanlar → bloklar → nesneler → değişkenler. Böylece `applyOps` eklenen nesnenin katmanını ve bloğunu
önce görür. Asıl belgenin karması ve geri al yığını değişmez. Testler bunu hem doğrudan çağrıda hem çekirdek döngüde
(`verifyHash: true`) denetler. Onaylanan öneri tam bir geri alma adımı ekler; geri alınca belge karması başlangıçla
aynıdır.

## Ayrıntılar ve sınırlar

- **Kablo kesiti.** Tek devrelik sanal bir pano kurulur ve `computePanel` çağrılır. Bu aracın eklediği tek adım şudur:
  Iz′ ve %e için bulunan kesit otomatik kesmeyi sağlamıyorsa, `IZ_SECTIONS` içinde otomatik kesmeyi (MCB ya da KAK
  ile) sağlayan ilk kesite çıkılır. Bu durumda uyarı verilir. Alüminyum iletken ve 60 °C kauçuk yalıtımda IEC tablosu
  kullanılmaz; "Iz elle girilmeli" uyarısı döner.
- **Gerilim düşümü sınırları.** Varsayılanlar pano cetvelindekiyle aynıdır (aydınlatma / priz %1,5, motor / diğer %3).
  Proje kabulüdür ve proje şartnamesiyle **doğrulanmalı**.
- **Pano çizelgesi.** Kesme kapasitesi denetimi (IEC 60364-4-43 434.5.1) pano alanındaki Icn [kA] ile baradaki en büyük
  kısa devre akımını karşılaştırır: elle girilen Ik3 ya da kaynak tanımlıysa IEC 60909 zincirinden I"k3. Yalnız Ze
  biliniyorsa U0/Ze en büyük akım sayılmaz, alt sınırdır (`Ik_low_A`): Icn'den büyükse uygun değil, değilse kontrol edilemedi. Bu, kural denetimindeki PNL.ICN ve `elec_short_circuit` ile aynı sonucu verir. Pano gövdesinin anma kısa devre dayanımı (IEC 61439 Icw / Icc) üretici tasarım doğrulamasıdır. VoltCAD
  bunu hesaplamaz, yalnız hatırlatır. IEC 61439-1 madde numaraları (5.3, 10.11) **doğrulanmalı**.
- **Otomatik devre.** Sınırlar ve sembol güçleri proje kabulüdür. Güç önceliği: `power_W` girdisi → sembolün GUC
  özniteliği → proje kabulü (priz 300 W). Sınır verilmeyen kategoride bütün semboller tek devrede toplanır ve uyarı
  verilir. Etkin KKS açısı kullanılmaz: dik açılı güzergâh dünya eksenlerine paraleldir (AUTODEVRE komutu KKS'yi
  izler). Pano cetveli değişmez; öneri uygulandıktan sonra PANO komutunda çizimden aktarılır.
- **Aydınlatma.** Oda `ring_m` (metre) ya da kapalı polyline UID'si ile verilir. Polyline INSUNITS ile metreye çevrilir;
  yay parçaları köşe noktalarına indirgenir. Fotometri yüklü değilse kurgusal Lambert örnek tip kullanılır (gerçek ürün
  değildir, çıktıda uyarılır). Izgara dünya eksenlerine paraleldir; ARMYERLES komutu odayı ana eksenine döndürür.
  Hedef Ēm ve U0 mekân türüne göre kullanıcıdan alınmalıdır (EN 12464-1 tablosu dağıtılmaz). Verilmezse 500 lx / 0,6
  varsayılır ve varsayım olarak bildirilir.
- **Acil aydınlatma.** Yansıma 0 alınır (yalnız doğrudan bileşen). Özerklik, test ve kayıt EN 50172 ve Türkiye yangın
  yönetmeliği profiline göre ACILBELGE ile belgelenmelidir.
- **Kısa devre.** Uzak-jeneratör kısa devresidir; motor katkısı ve evirici kaynaklar dahil değildir (bunlar için SC2).
  Dyn trafoda Z(0)T = Z(1)T alınır. Isıl denetimde kablonun başındaki (üst bara) I"k3 kullanılır: kablo boyunca en büyük
  akım oradadır (güvenli taraf). IEC 60909-0 madde numaraları baskıya göre **doğrulanmalı**.

## Kaynak maddeler

| Konu | Kaynak |
|---|---|
| Akım taşıma kapasitesi | IEC 60364-5-52 Ek B, Tablo B.52.2–B.52.5, B.52.10 / B.52.12; düzeltme B.52.14, B.52.15, B.52.17 |
| Aşırı yük koruması | IEC 60364-4-43 madde 433.1 |
| Gerilim düşümü | Elektrik İç Tesisleri Yönetmeliği (proje kabulü, **doğrulanmalı**); IEC 60364-5-52 madde 525, Ek G |
| Otomatik kesme | IEC 60364-4-41 madde 411.4.4 (TN), 411.4.5 (KAK); IEC 60898-1 ani açma bölgeleri; 125 A üstünde IEC 60947-2 kompakt şalter (`device`, `Ii_A`; Ia = 1,2·Ii) |
| Kısa devre | IEC 60909-0:2016 madde 7.2, 8.1, Tablo 1 (madde numaraları **doğrulanmalı**) |
| Isıl dayanım | IEC 60364-4-43 madde 434.5.2, Tablo 43A (k = 115 / 143 / 76 / 94; PVC > 300 mm²: 103 / 68). t < 0,1 s: `ok: null` (kontrol edilemedi; üreticinin I²t verisi gerekir); t en çok 5 s |
| Kesme kapasitesi, pano | IEC 60898-1 Icn, IEC 60947-2 Icu; IEC 61439-1 madde 5.3, 10.11 (**doğrulanmalı**); IEC 61439-2 |
| Genel aydınlatma | EN 12464-1:2021 madde 4.3 ve madde 5 / Ek; CIE 40 / CIE 52 lümen yöntemi |
| Acil aydınlatma | EN 1838:2013 madde 4.1–4.3; EN 50172 |

Standart metni ve tabloları kopyalanmamıştır. Tablo değerleri mevcut VoltCAD modüllerindedir (`src/ampacity.js` vb.)
ve oradaki notlar geçerlidir.

## Komut

`AJANELEKTRIK` (`AJANELEKTRİK`, `AGENTELEC`): araç listesi, kaynak maddeler ve "ön tasarım" uyarısı. Ayar yoktur.

## Gizlilik

Araçlar yerelde çalışır ve ağa çıkmaz. Sonuçlar ajan sağlayıcısına araç sonucu olarak gider. Bulut sağlayıcıya gönderim
agent-core / agent-providers biriminin egress-gate rızasına bağlıdır (varsayılan kapalı, sağlayıcı + proje başına).
Çıktılarda belge iç kimlikleri yerine kalıcı UID'ler kullanılır.
