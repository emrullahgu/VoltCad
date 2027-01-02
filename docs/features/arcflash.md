# Ark parlaması (Dalga 2e-1 + 2e-2): IEEE 1584-2018 çekirdeği, çalışma, etiket, DGUV-I 203-077, IEC TR 61641

Bu birim, her bara ve her işletme modu için **IEEE 1584-2018** ampirik modeliyle olay enerjisi (E) ve ark parlaması
sınırı (AFB) hesaplar; ark süresini üst koruma cihazının zaman–akım eğrisinden (TCC / OG koruma) okur; yalnız olay
enerjisi ve sınırları taşıyan uyarı etiketleri üretir; Avrupa yaklaşımı olarak DGUV-I 203-077 kutu testi sınıflarıyla
ayrı bir değerlendirme yapar ve IEC TR 61641 iç ark beyanını kural bulgusu olarak denetler. DC baralar için Doan yöntemi
ayrıca ve açıkça etiketlenerek sunulur.

> VoltCAD bir mühendislik aracıdır; sonuçlar sorumlu mühendis tarafından doğrulanmalıdır. Standart metni kopyalanmaz;
> sayısal model katsayıları kaynağıyla birlikte veri dosyasındadır. Ürün / marka adı, tescilli kütüphane ya da eğri
> verisi kullanılmaz. Örnek veriler kurgusaldır.

## Komutlar

| Komut | Diğer adlar | İşlev |
|---|---|---|
| `ARKPARLAMA` | `ARKANALIZ`, `ARKANALİZ`, `ARCFLASH`, `ARCFLASHSTUDY` | Çalışma penceresi: ayarlar, bara başına donanım / koruma / etiket / iç ark / DC girdileri, sonuç tablosu, bulgular |
| `ARKETIKET` | `ARKETİKET`, `ARCLABEL`, `ARCFLASHLABEL` | Etiketleri çizime yerleştirir (`E-ARK` katmanı; sol alt köşe, genişlik yazılabilir) |
| `ARKETIKETPDF` | `ARKETİKETPDF`, `ARCLABELPDF` | Toplu etiket PDF'i (her etiket bir sayfa, varsayılan A6 yatay 148×105 mm; yer imleri bara adı) |
| `ARKCSV` | `ARCFLASHCSV` | Sonuç tablosu CSV (`;` ayraçlı, UTF-8 BOM); DC baralar da yöntemiyle (Doan) yer alır |

- Sağ panelde **Ark** sekmesi: bara başına en kötü durum (E cal/cm², AFB mm, T ms) ve uyarılar.
- Menü: `Hesap → Koruma ve seçicilik` (ARKPARLAMA). CSV ve etiket PDF'i `Hesap → Sonuç listeleri (CSV / XLSX)` menüsünde ve üst çubuktaki **Dışa aktar ▾** düğmesindedir.
- "Elektrik hesap raporuna ekle" işaretlenirse elektrik hesap raporuna "Ark parlaması (IEEE 1584-2018)" bölümü eklenir. Koruma açmıyorsa ya da ark süresi 2 saniyeyi aşıyorsa bu, raporun "Sonuç" bölümünde kontrol edilemeyen olarak da yazılır.
- Kural paketi **arc** (MESAJLAR / kural denetimi): `ARC.IEEE`, `ARC.THRESH`, `ARC.DGUV`, `ARC.IAC` kuralları.
- LISP: `(vc:arc-e "ADP")` → en kötü durum olay enerjisi [cal/cm²], `(vc:arc-afb "ADP")` → AFB [mm]. Etiketle aynı denetim uygulanır: model aralığı dışı sonuç, açma süresi eksik mod / durum ya da Ibf'si belirsiz (sonsuz kaynak) mod varsa `nil` döner.

## Nerede saklanır

Ark hesabının ayarları ve baraların verileri pano projesiyle `.vcad` dosyasında saklanır; eski kayıtlar etkilenmez. Etiketler çizime `E-ARK`
katmanında düz nesne olarak yazılır ve DXF'e de gider.

<!-- geliştirici -->
- Proje eklenti verisi `project.ext.arcflash` (.vcad içinde saklanır; `extData`).
  Biçim: `{version: 1, settings: {capT, capT_s, thresholdCal, report, dguv, dguvSettings, engineer, useMin, labelLang,
  labelW, labelH}, buses: {<bara kimliği>: {on, typical, config, G, D, H, W, Dp, equipLabel, Un_V, Ibf_kA,
  prot: {src: 'manual'|'tcc'|'mvprot', id, t_s, ratio, tOpen_s}, approach: {limited_mm, restricted_mm},
  dc: {on, V, Ibf_kA, T_s, box, boxFactor}, iac: {Ip_kA, t_s, criteria}, enclosureId, dguv: {kP, kT, tk_s}}}}`.
  Bara kimlikleri ağ modelindekidir (`P:<pano>`, `N:<ek bara>`); elle eklenen baralar `M:<n>`.
- Etiketler çizime düz nesne (LWPOLYLINE + TEXT) olarak `E-ARK` katmanına yazılır; DXF'e normal nesne olarak gider.
- Katalog kaydına isteğe bağlı `internalArc: {Ip_kA, t_s, Ue, criteria, std}` alanı eklendi (IEC TR 61641 beyanı;
  `src/catalog.js` RECORD_SCHEMA). Eski kayıtlar etkilenmez.
<!-- /geliştirici -->

## Model ve dosyalar

| Dosya | İçerik |
|---|---|
| `src/arcflash/ieee1584.js` | Saf fonksiyonlar: `iarcIntermediate`, `iarc`, `varCf`, `enclosureCF`, `intermediateE`, `boundaryFromE`, `arcFlash`, `energyAt`, `checkInputs`, birim dönüşümleri |
| `data/arcflash/ieee1584-2018.json` | Tablo 1, 2, 3–5, 7 katsayıları; eşitlik 11–12 sabitleri; geçerlilik aralığı; Tablo 8/10 tipik değerleri (başlangıç) |
| `src/arcflash/study.js` | Bara × mod × (Ibf max/min) × (tam/azaltılmış Iarc) çalışması, koruma süresi, zarf, IEC TR 61641 denetimi, CSV |
| `src/arcflash/labels.js` | Etiket verisi, çizim nesneleri, toplu PDF |
| `src/arcflash/dguv.js` | DGUV-I 203-077 değerlendirmesi ve DC Doan yöntemi |
| `data/arcflash/dguv-203-077.json` | APC sınıfları ve katsayılar — **doğrulanacak varsayılan** |
| `src/rules/arc.js` | Kural paketi üreticisi (bulgu şeması; `src/ext/arcflash.js` kaydeder) |
| `src/ext/arcflash.js` | Arayüz, komutlar, sekme, rapor, LISP |
| `tests/arcflash.test.js` | Ek D.1 / D.2 sonuçları, birimler, sınır tutarlılığı, Doan, DGUV, çalışma, etiket, kural paketi |

### IEEE 1584-2018 akışı (madde ve eşitlik numaralarıyla)

Birimler standardınkidir: Voc kV, Ibf / Iarc kA, G / D / muhafaza mm, T ms, E J/cm².

1. **Ara ark akımları** (eşitlik 1, Tablo 1): 600 V, 2 700 V ve 14 300 V için
   `Iarc_Voc = 10^(k1 + k2·lg Ibf + k3·lg G) · (k4·Ibf⁶ + k5·Ibf⁵ + … + k9·Ibf + k10)`.
2. **Son ark akımı**: Voc > 0,6 kV ise eşitlik 16–18 ile Voc'a göre ara değerleme
   (0,6 < Voc ≤ 2,7 kV: eşitlik 18; Voc > 2,7 kV: eşitlik 17). Voc ≤ 0,6 kV ise eşitlik 25:
   `Iarc = 1 / √[(0,6/Voc)² · (1/Iarc_600² − (0,6² − Voc²)/(0,6²·Ibf²))]`.
3. **Muhafaza düzeltmesi CF** (Tablo 6, eşitlik 11–15, Tablo 7): eşdeğer genişlik / yükseklik (W1, H1; inç), EES = (W1 + H1)/2,
   tipik muhafazada CF = b1·EES² + b2·EES + b3, sığ muhafazada (Voc < 0,6 kV, H ve W < 508 mm, derinlik ≤ 203,2 mm)
   CF = 1 / (b1·EES² + b2·EES + b3). Açık havada (VOA, HOA) CF = 1. 660,4–1 244,6 mm arasında eşitlik 11/12
   `(660,4 + (d − 660,4)·(Voc + A)/B) / 25,4` (VCB: A = 4, B = 20; VCBB: 10, 24; HCB: 10, 22); 1 244,6 mm üstü sınırlanır
   ve model dışı sayılır. Ek D sonuçlarıyla birebir uyum için standartta basılı 0,03937 mm→inç çarpanı kullanılır.
4. **Ara olay enerjisi** (eşitlik 3–5; AG için eşitlik 6, Tablo 3–5):
   `E = (12,552/50)·T·10^(k1 + k2·lg G + k3·Iarc_x/(k4·Ibf⁷ + … + k10·Ibf) + k11·lg Ibf + k13·lg Iarc + lg(1/CF) + k12·lg D)`;
   OG'de ara enerjiler eşitlik 19–21 ile ara değerlenir. AG'de paydaki akım Iarc_600'dür (azaltılmış senaryoda da tam
   Iarc_600; IEEE hesaplayıcısıyla aynı yorum).
5. **Ark parlaması sınırı** (eşitlik 7–10; OG ara değerleme 22–24): E(D) = F·D^k12 olduğundan
   `AFB = (Eb / F)^(1/k12)`, Eb = 1,2 cal/cm² = 5,0208 J/cm². Eşitliklerdeki 20 sabiti `(50/12,552)·5,0208 = 20`'dir.
6. **Azaltılmış ark akımı** (eşitlik 2): `Iarc_min = Iarc·(1 − 0,5·VarCf)`, VarCf Tablo 2 polinomu (Voc kV). OG'de ara
   akımlar azaltılıp yeniden ara değerlenir (Ek D.1 adım 9–10).
7. **Ark süresi**: her senaryoda ayrı ayrı, koruma cihazının o akımdaki açma süresi okunur (madde 6.9). Sonuç iki
   senaryonun **büyük** olay enerjisidir.

**Geçerlilik (madde 4.2):** 208 V–15 kV, 50/60 Hz; AG Ibf 0,5–106 kA, G 6,35–76,2 mm; OG Ibf 0,2–65 kA, G 19,05–254 mm;
D ≥ 305 mm; muhafaza genişliği ≥ 4·G; muhafaza açıklığı ≤ 1 244,6 mm. Aralık dışında sonuç bilgi amaçlı hesaplanır,
**etiket üretilmez** ve `ARC.RANGE` bulgusu verilir.

<!-- geliştirici -->**Doğrulama:** `tests/arcflash.test.js`, IEEE 1584-2018 Ek D.1 (4,16 kV VCB, 15 kA, T 197 / 223 ms) ve Ek D.2 (480 V VCB,
45 kA, T 61,3 / 319 ms) ara ve son değerlerini (Iarc, W1/H1/EES/CF, E_600/E_2700/E_14300, E, AFB, VarCf, azaltılmış
senaryo) ±0,0005 (enerji / akım) ve ±0,5 mm (AFB) toleransla doğrular.<!-- /geliştirici --> Bu yalnız **VCB** satırlarını sınar; VCBB, HCB,
VOA, HOA katsayıları örnekle sınanmamıştır — `verified` alanı bunu belirtir ve bu düzenler için `ARC.COEF` bilgi
bulgusu üretilir. Kaynak: katsayı tabloları, MIT lisanslı `arcflash` Python paketinin (Li-aung Yip, 2022) IEEE
1584-2018 aktarımıyla aynıdır; JavaScript uygulaması atıfla yeniden yazılmıştır.

### Çalışma (bara × işletme modu)

- Kısa devre: `getShortCircuit()` (KISADEVRE, IEC 60909-0) → her etkin işletme modunda bara başına I"k3 max ve min
  (Ibf olarak simetrik üç faz akım). "Ibf min durumu da" kapalıysa yalnız max. Sonsuz kaynakta (S"kQ yok; besleme kablosunun sonundaki baralar dahil) hesap yapılmaz
  (`ARC.INF`); bara o modda enerjili ama Ibf belirsiz olduğundan en kötü durum bilinemez — diğer modlar hesaplansa da
  etiket üretilmez ve LISP değeri `nil` olur. Bara bir modda hiç beslenmiyorsa (I"k3 = 0) bu belirsizlik sayılmaz. Kısa devre sonucu yoksa baraya elle Ibf ve Un girilebilir (ya da "Elle bara ekle").
- Bara gerilimi: ağ modelindeki Un (elle değiştirilebilir); Voc = Un.
- Koruma (ark süresi):
  - **TCC cihazı** (`src/tcc/*`): `tripModel(dev).tmax(I)` — bandın **en geç** (toplam açma) kenarı. İsteğe bağlı kesici
    açma süresi eklenir.
  - **OG koruma** (`src/mvprot.js`): `deviceTime(dev, I, 0, 'down')`; rölede kesici açma süresi ayrıca eklenmelidir
    (girilmezse ark süresi belirsizdir: o bara için hesap ve etiket üretilmez). Akım oranı boşsa Ubara / Ucihaz alınır.
  - **Elle**: sabit süre.
  - Cihaz başka bir gerilim tarafındaysa "akım oranı" ile I_cihaz = I_bara · oran.
- **Süresi bilinmeyen koruma**: sigortanın toplam açma eğrisi girilmemişse, OG koruma sigortasının eğrisi bu akımı kapsamıyorsa, rölenin bir
  kademesi eksik ya da ayar aralığı dışındaysa, cihazın gerilimi boşsa ya da süre üretici eğrisi girilmemiş MCB / termik-manyetik şalterin
  ısıl bölgesine düşüyorsa hesap yapılmaz, etiket üretilmez ve eksik olan yazılır. Bu durumda 2 s sınırı da uygulanmaz. TCC sigortasında
  eğrinin son noktasından büyük akımda son noktanın süresi alınır (olay enerjisi olduğundan küçük çıkmaz).
- **2 s sınırı**: yalnız kullanıcı seçerse uygulanır. IEEE 1584 Ek B'de bir **mühendislik kararı** olarak tartışılır,
  zorunlu hüküm değildir. Süre 2 s'yi aşarsa her durumda `ARC.T2S` uyarısı verilir.
- **Açmayan senaryo**: tam ya da azaltılmış ark akımı senaryolarından birinde koruma açmıyorsa (TCC eğri dışında, OG
  rölede kademe eşiği altında) sonuç geçersizdir (`ARC.NOTIME`): diğer senaryonun enerjisi en kötü durum sayılmaz ve
  etiket üretilmez. Kullanıcı 2 s sınırını seçtiyse açmayan senaryoya sınır süresi uygulanır, `ARC.NOTRIP` uyarısı
  verilir ve etikette süre kaynağı "açma yok; IEEE 1584 Ek B süre sınırı" olarak yazılır. Cihaz hiç seçilmemişse sınır
  uygulanmaz. Baranın herhangi bir işletme modu / Ibf durumunda süre eksikse o bara için etiket üretilmez.
- Zarf: bara başına en büyük olay enerjili satır (belirleyici mod, Ibf durumu ve senaryo saklanır).
- **Kullanıcı eşiği** (varsayılan 40 cal/cm²): aşılırsa `ARC.THRESH` uyarısı. Bu bir **yaygın uygulama / kullanıcı
  eşiğidir; standart hükmü değildir** ve standart atfı verilmez. Eşiğe karşılık gelen mesafe de hesaplanır.

### Etiket (2e-2)

- NFPA 70E 130.5(H): etiket **ya** çalışma mesafesindeki olay enerjisini **ya** KKD kategorisini taşır; olay enerjisi
  analizi ile kategori (tablo, 130.7(C)(15)) yöntemi aynı ekipmanda karıştırılamaz. Bu yüzden VoltCAD **E'den KKD
  kategorisi türetmez**; etikette yalnız: nominal gerilim, olay enerjisi (cal/cm² ve J/cm²) + çalışma mesafesi, ark
  parlaması sınırı ve kullanıcının girdiği sınırlı / kısıtlı yaklaşma sınırları yazılır.
- Düzen ANSI Z535.4 benzeri: sinyal sözcüğü şeridi (kullanıcı eşiği aşılırsa "TEHLİKE / DANGER", aksi "UYARI /
  WARNING"), gövde, alt bilgi. TR/EN ya da yalnız TR.
- Zorunlu alanlar: hesap tarihi, VoltCAD sürümü, işletme modu (+ Ibf durumu), açma süresi kaynağı, sorumlu mühendis.
  Sorumlu mühendis girilmeden etiket üretilmez. Model aralığı dışındaki baralara etiket üretilmez.
- Yerleştirilmiş etiket denetlenir (`ARC.LABEL`): gerilim, olay enerjisi, çalışma mesafesi, ark parlaması sınırı, yaklaşma mesafeleri, açma
  süresi ve TEHLİKE / UYARI sözcüğü bugünkü sonuçla basıldıkları basamakta karşılaştırılır. Tehlike olduğundan az gösteriliyorsa hata, öteki
  farklarda uyarı verilir. rc.7 ve öncesinin etiketleri yalnız olay enerjisini taşır; onlarda yalnız enerji karşılaştırılır.
- DC etiketi yöntemi açıkça yazar: "Doan (NFPA 70E Ek D) — IEEE 1584'te DC yöntemi yoktur".

### DC ark (Doan)

`Iarc = 0,5·Ibf` (en büyük güç aktarımı varsayımı), `E [cal/cm²] = 0,01·Vsys [V]·Iarc [A]·Tarc [s] / D² [cm]`
(NFPA 70E Ek D, D.5.1 — madde numarası baskıya göre doğrulanmalı). AFB: E = 1,2 cal/cm² mesafesi. Muhafaza içi ark için
Ek D yaklaşık **3 kat** çarpan önerir; "Muhafaza içi" seçeneğiyle uygulanır (çarpan değiştirilebilir) ve etikette
belirtilir. DC kısa devre akımı (IEC 61660-1) bu birimde hesaplanmaz; Ibf ve süre elle girilir.

### DGUV-I 203-077 (Avrupa yaklaşımı; ayrı yöntem)

- Beklenen ark enerjisi: `W_LB = kP · √3·Un·I"k3 · tk` (kP: normalleştirilmiş ark gücü; varsayılan üst sınır yaklaşımı
  `kP ≈ a / (R/X)^b`, R/X kısa devre sonucundan, ya da kP elle). kP fiziksel üst sınır olan 0,5'i aşamaz: hesaplanan değer 0,5'te kesilir ve uyarı verilir; elle 0,5'ten büyük kP yazılırsa da uyarılır.
- Kutu testi sınıfı (APC 1 / APC 2, IEC 61482-1-2) eşdeğer dayanımı: `W_LBäq = W_LP · (a / a_test)^k · kT` (a ≥ 300 mm)
  (k = 2; kT: iletim katsayısı — 1,0 küçük kapalı hacim, varsayılan ve en olumsuz; 1,5–1,9 daha büyük hacim ya da yalnız arka duvar;
  2,4 açık ark).
- tk boşsa korumanın gerçek açma süresi alınır; IEEE 1584 Ek B sınırı (2 s) burada kullanılmaz. Koruma açmıyorsa tk elle girilmelidir.
  Küçük ark akımında koruma geç açabildiği için her işletme modunda en büyük / en küçük Ibf ve tam / azaltılmış Iarc sürelerinin en uzunu alınır;
  en büyük enerjiyi veren mod yazılır. Akımı bilinmeyen bir mod varken sınıf "yeterli" sayılmaz.
- `W_LB ≤ W_LBäq` olan ilk sınıf yeterlidir; hiçbiri yetmiyorsa `ARC.DGUV` uyarısı.
- **Tüm sınıf değerleri ve katsayılar `data/arcflash/dguv-203-077.json` içinde "DOĞRULANACAK VARSAYILAN"** olarak
  işaretlidir; sonuçlarda bu uyarı her zaman görünür. DGUV Excel aracı kopyalanmamıştır. Yöntem yalnız AG içindir ve
  IEEE 1584 sonucu ile karıştırılmaz (ayrı tablo, etikete yazılmaz).

### IEC TR 61641 iç ark kuralı

Hesap değil, **ürün beyanı denetimi** (AG pano): beyan (Ip [kA], t [s], ölçütler) bara ayarından ya da katalog
kaydının `internalArc` alanından (bara ayarında `enclosureId`) okunur.

- `ARC.IAC.IP` (hata): I"k3 max > Ip.
- `ARC.IAC.T` (uyarı): ark süresi (en kötü senaryo) > beyan edilen t.
- `ARC.IAC.NODATA` (bilgi): beyan yok.

## Kabuller ve sınırlamalar

- Yalnız 3 faz AC IEEE 1584-2018 modeli; tek faz, 15 kV üstü, 208 V altı ve DC (Doan dışında) kapsam dışıdır.
- Kısa devre akımı IEC 60909-0'dan (c katsayısı dahil) alınır; IEEE 1584 Ibf'si olarak kullanılması bir kabuldür.
- Motor katkısının zamanla azalması ve çok basamaklı (zamanla değişen akım) hesap yapılmaz; açma süresi tek değer.
- Ark süresi TCC bandının en geç kenarından alınır (güvenli taraf); üretici eğrisi girilmemiş parametrik modellerde
  TCC biriminin kabulleri geçerlidir.
- Tablo 8/10 tipik değerleri yalnız başlangıç değeridir; gerçek ekipman ölçüleri girilmelidir.
- Yaklaşma sınırları (NFPA 70E tabloları) telifli olduğu için dağıtılmaz; kullanıcı girer.

## Eskiyen etiketler

- ARKETIKET ile yerleştirilen etiket, barasını ve enerjisini taşır (.vcad ve DXF). Sonuç değişince MESAJLAR, Ark sekmesi ve rapor bunu `ARC.LABEL` ile bildirir: enerji arttıysa hata, azaldıysa uyarı, geçerli sonuç yoksa kontrol edilemedi.
- Bu işaret olmadan önce yerleştirilmiş etiketler kontrol edilemez; yeniden yerleştirilmelidir.
