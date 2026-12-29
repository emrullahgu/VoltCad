# Kayıplar, trafo/jeneratör seçimi, TOC/PEI (Dalga 2c-9 ön kısım)

Proje panolarından (pano cetveli) ağ kayıplarını, yıllık enerji kaybını ve maliyetini hesaplar; trafo seçimi,
trafo alternatiflerinin toplam sahip olma maliyeti (TOC) ve PEI karşılaştırması ile temel jeneratör boyutlandırması yapar.
Elektrik hesap raporuna "Kayıplar ve enerji verimliliği" bölümü ekler.

Kaynak: SIMARIS/EPLAN araştırma belgesi §2 S6 ve S17, §5.2 satır 2c-9.

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/losses.js` | Kayıp bağıntılarının tek yeri: R(θ), iletken sıcaklığı, kablo/bara/cihaz/trafo kayıpları, LLF, yük profili, yıllık enerji, ağ kaybı (`networkLosses`), CSV |
| `src/net/sources.js` | Trafo seçimi, PEI, kademe tablosu denetimi, kapitalizasyon ve TOC, alternatif karşılaştırma, jeneratör boyutlandırma |
| `src/ext/losses.js` | KAYIPRAPOR penceresi, Hesap sekmesi, rapor bölümü, `.vcad` durumu |
| `src/thermal.js` | Cihaz/iletken kayıp işlevleri `losses.js`'e taşındı; geriye uyum için aynı adlarla yeniden dışa açılır |
| `src/ext-api.js` | `// ---- d2x/losses ----` bloğu: `registerLossLoadSource` kancası |
| `tests/losses.test.js` | Elle hesaplanmış beklenen değerlerle testler |

## Komutlar

| Komut | Diğer adlar | İşlev |
|---|---|---|
| `KAYIPRAPOR` | `KAYIPLAR`, `KAYIP`, `LOSSREPORT`, `ENERJIKAYIP` | Kayıp ve enerji verimliliği penceresi |
| `TRAFOSEC` | `XFMRSIZE` | Aynı pencere, trafo seçimi bölümünde açılır |
| `TRAFOTOC` | `TOCKARSILASTIR`, `XFMRTOC` | Aynı pencere, TOC karşılaştırması bölümünde |
| `JENSEC` | `JENERATORSEC`, `GENSIZE` | Aynı pencere, jeneratör bölümünde |

**Hesap** menüsünde "Kayıp raporu, trafo/jeneratör seçimi, TOC…" öğesi ve Hesap sekmesinde "Kayıplar, trafo/jeneratör seçimi, TOC" hesap türü vardır.
"Elektrik hesap raporuna ekle" işaretlenirse rapora (3A. Ek hesaplar) bölüm eklenir.

## Nerede saklanır

Durum proje eklenti verisinde (`project.ext.losses`) tutulur; `.vcad` ve tarayıcı proje kaydıyla saklanır. DXF'e yazılmaz
(çizim nesnesi üretmez). Trafo anma verisi (Sr, uk, Pk) mevcut kaynak tanımından (`project.source`) okunur; P0 kaynak
tanımında olmadığı için kayıp durumunda (`P0`, kW) girilir. Kısa devre birimi<!-- geliştirici --> (2c-6)<!-- /geliştirici --> kaynağa P0 alanı eklediğinde
`source.P0` otomatik kullanılır (kayıp durumundaki değer önceliklidir).

## Model ve bağıntılar

Kayıplar **tepe yükte** hesaplanır, yıllık enerjiye kayıp yük faktörüyle çevrilir.

### İletkenler

- Direnç: R(θ) = R20·[1 + α20·(θ − 20)]; ρ20 ve α20 tavlı Cu için IEC 60028, Al için IEC 60889 değerleri
  (Cu 0,017241 Ω·mm²/m, 0,00393 1/K; Al 0,028264 Ω·mm²/m, 0,00403 1/K).
- İşletme sıcaklığı (varsayılan "yükten tahmin"): θ = θa + (θmax − θa)·(I/Iz′)².
  Iz′ pano cetvelinin düzeltilmiş akım taşıma kapasitesidir (ortam ve gruplama dahil); I = Iz′ iken iletken θmax'a ulaşır.
  θmax yalıtıma göre IEC 60364-5-52 Tablo 52.1: PVC 70 °C, XLPE/EPR 90 °C; 60 °C kauçuk kordonlar (H05RN/H07RN…)
  bu tabloda yoktur, 60 °C IEC 60245 serisi / EN 50525-2-21 kablo standardından alınır (kabul). θa: havada pano ortam
  sıcaklığı, gömülü (D1/D2) döşemede toprak sıcaklığı. Iz′ bilinmiyorsa θmax alınır (güvenli taraf, uyarı verilir).
  İsteğe bağlı sabit θ seçilebilir.
- Kablo kaybı: P = Σ I²·R(θ)·L. Üç fazlı dengeli devrede 3 iletken (nötr akımı 0), tek fazlı devrede faz + nötr = 2 iletken.
  Paralel kablolarda kesit n katı alınır. Kök pano beslemesinde faz akımları ayrı ayrı (dengesizlik) ve nötr akımı
  |I1 + a·I2 + a²·I3| ile hesaplanır.
- Bara: aynı bağıntı, S = genişlik × kalınlık × faz başına bara sayısı, AC direnç katsayısı kac. Bara verisi pano ısıl
  hesabında (PANOISI) "ana bara var" işaretli panolardan alınır (bara sıcaklığı 65 °C kabulü).

### Anahtarlama cihazları

P = Σ Ppol·(I/In)², kutup sayısı: 3F devrede 3, KAK'lı tek fazlı devrede 2, diğerlerinde 1; ana şalter 3 ya da 4 kutup.
Ppol: In ≤ 125 A için IEC 60898-1:2015 kutup başına en büyük kayıp üst sınırları (Tablo 15, güvenli taraf); üstünde tipik
değerler (kabul). Değerler pano ısıl hesabıyla aynı tablodan gelir.

### Trafo

- P = P0 + Pk·(S/Sr)² (IEC 60076-1:2011 md. 3.6 boşta kayıp ve yük kaybı tanımları). β = S/Sr.
- S: kök panoların talep görünür güçleri toplamı (Pt/cosφ) × trafo eşzamanlılık katsayısı. Yük akışı çözülmüşse trafonun oradaki yükü; bu değer 0 ise (ör. yükü jeneratör besliyor) yük kaybı 0'dır, yalnız boşta kayıp kalır.
- Verim: η(β) = β·Sr·cosφ / (β·Sr·cosφ + P0 + β²·Pk). En yüksek verim dη/dβ = 0'dan βopt = √(P0/Pk).
- Boşta kayıp enerjisi trafo enerjili olduğu sürece (varsayılan T) oluşur: E0 = P0·Tenerji.
- Ağ modelinde (AGMODELI) proje trafosundan başka trafo varsa ve akımlar yük akışından alınıyorsa, her trafonun kaybı yük akışındaki kendi yüküyle P0 + Pk·(S/Sr)² olarak hesaplanır, toplama ve CSV'ye ayrı satırla girer. Etiketinde Sr, P0 ya da Pk eksik olan trafonun kaybı hesaplanmaz; eksik alan ve toplamın dışında kaldığı yazılır.

### Yük faktörleri ve yıllık enerji

- Kayıp yük faktörü: **LLF = k·LF + (1 − k)·LF²**. k kullanıcı parametresidir (yaygın aralık 0,15…0,3; varsayılan 0,3,
  LF < 1 iken daha büyük kayıp verir). Bu yaklaşım burada bir yazara atfedilmez; yalnız yöntem olarak kullanılır.
- Yük profili seçeneği: basamaklar {saat, oran}; LF = Σ(h·f)/T, LLF = Σ(h·f²)/T. f tepe yüke oran (0…1) olarak
  girilir ve olduğu gibi kullanılır (en büyük f < 1 ise profil tepe yüke hiç ulaşmaz; LF/LLF buna göre küçüktür). Aralık dışı LF / k ya da satırsız profil uyarıyla bildirilir.
  En büyük f > 1 ise oranlar mutlak değer (ör. kW) sayılır ve en büyüğe bölünerek normalize edilir. Profil saatleri
  T'den azsa kalan saatlerde yük 0 kabul edilir.
- Yıllık enerji kaybı: E = Ptepe·LLF·T + P0·Tenerji [kWh]; maliyet = E × enerji birim fiyatı (kullanıcı verisi).
- Devre başına pv % = devre kaybı / devrenin elektriksel gücü.

### Trafo seçimi

Sgerek = Syük·kd·(1 + yedek). Birim anma gücü Sr ≥ Sgerek / (n′·βmax); n′ = n (paralel eşit trafolar) ya da yedekli
seçimde n − 1. Sr, tercih edilen anma güçleri dizisinden (50…3150 kVA, R10) seçilir. "En düşük TOC" ölçütünde, gereken
birim gücü sağlayan kullanıcı alternatifleri arasından en düşük TOC'li olan seçilir. Yedekli seçimde n < 2 ya da n tam sayı değilse güç önerilmez;
pencere ve rapor nedenini yazar.

### PEI ve verim kademeleri

- PEI = 1 − 2·(P0 + Pc0)/(Sr·√((P0 + Pc0)/Pk)) = 1 − 2·√((P0 + Pc0)·Pk)/Sr; PEI'nin gerçekleştiği yük oranı
  √((P0 + Pc0)/Pk). Tanım IEC TS 60076-20:2017 (Teknik Şartname); AB ekotasarım düzenlemesi Komisyon Tüzüğü (AB) No 548/2014 Ek I,
  (AB) 2019/1783 ile değişik. Pc0 (soğutma boşta gücü) bu sürümde 0 alınır.
- Kademe sınırları (P0max, Pkmax, PEImin) **dağıtılmaz**: kullanıcı EN 50708-1-1 / EN 50708-2-1 ya da 548/2014 Ek I'den
  kendi tablosunu CSV olarak girer (`Sr_kVA;P0max_W;Pkmax_W;PEImin_pct;Kademe`). Tablodaki iki anma gücü arasında doğrusal
  ara değer alınır (kabul; resmî ara değer kuralı için ilgili belgeye bakın). "Kurgusal örnek yükle" düğmesi biçimi gösteren,
  gerçek değer olmayan bir tablo yükler.

### Kapitalizasyon ve TOC

- Bugünkü değer çarpanı PVF = ((1 + i)^n − 1)/(i·(1 + i)^n) (i = 0'da n).
- A = ce·Tenerji·PVF (para/kW boşta kayıp), B = ce·T·LLF·β²·PVF (para/kW yük kaybı); ce enerji birim fiyatı, β tepe yük/Sr.
- **TOC = fiyat + A·P0 + B·Pk** (IEC TS 60076-20'deki kayıp kapitalizasyonu yaklaşımı). Her alternatif kendi Sr'si ile
  yükten β alır (ya da elle β). %100 üzeri yüklenen ya da P0, Pk, fiyat alanlarından biri boş olan alternatif
  sıralamaya girmez (elde bulunan trafo için fiyata 0 yazın).

### Jeneratör (temel)

"Panolardan doldur" gücü girilmemiş devreyi 0 kW saymaz. Yedek devre dışında gücü boş, 0 ya da çizimden eksik okunmuş bir devre varsa pano toplamının yanında
"⚠ eksik" yazar, devrelerin adı listelenir ve jeneratör gücü **kontrol edilemedi** olur. Güçleri PANO cetvelinde girip listeyi yenileyin ya da toplam kW değerini elle yazın.
Aynı durumda panolardan alınan trafo yükü de kontrol edilemez; kayıp ve TOC değerleri yalnız alt sınır olarak bildirilir.

"Panolardan doldur" listeyi bir kez yazar. Pano yükleri sonradan değişirse pencere ve rapor sonucun eski yüke ait olduğunu yazar; gücü değişen, silinen ve listede satırı olmayan (sonradan eklenen ya da listeden çıkarılan) yükleri adıyla verir.

- Yük kVA: motorlarda Pel = Pmil/η, S = Pel/cosφ. Ssürekli = Σ S·kd / βmax.
- Kalkış basamağı (en büyük motor, diğer yükler çalışırken son yol alır): Skalkış = S·(Ist/In)·kyöntem;
  kyöntem kabulleri doğrudan 1, yıldız-üçgen 1/3, oto-trafo 0,65² (üretici verisiyle değiştirin). Yumuşak yol verici ve frekans çevirici
  akımı sınırlar: Skalkış = S·k, k = 3 ve 1 (× anma akımı; yumuşak yol verici kilitli rotor akımını aşmaz). Satırda ya da `MOTORKALKIS`
  ayarında girilen değer listeye alınır; frekans çeviricide sonuç Ist/In değerine bağlı değildir.
- Girilmeyen motor verisi `PANO` ve `MOTORKALKIS` ile aynı kabul edilir (η = 0,85, cos φ = 0,85, Ist/In = 7) ve sonucun altında yük adıyla yazılır.
  Motor türünde olmayan frekans çeviricili devre de ayrı kalkış yüküdür (P şebekeden çekilen güçtür).
- Geçici gerilim çökmesi basitleştirilmiş eşdeğer devreyle d ≈ x′d·s/(1 + x′d·s), s = Skalkış/Sgen; izin verilen d için
  Sgen ≥ Skalkış·x′d·(1 − d)/d. İzin verilen çökme proje şartnamesinden seçilir (ISO 8528-5 geçici başarım sınıfları);
  x′d üretici verisidir (0,25 kabul).
- Kalkış kVA kapasitesi: (Ssürekli,çalışan − Smotor + Skalkış) ≤ kkalkış·Sgen (kkalkış üretici verisi, 2,5 kabul). Toplam her motor için
  ayrı hesaplanır, en büyüğü alınır; bu motor en büyük kalkış basamağını veren motordan farklıysa adı yazılır.
- Sgen = üç ölçütün en büyüğünü karşılayan ilk liste değeri; belirleyici ölçüt raporlanır.
- "Panolardan doldur" devrenin kalkış yöntemini ve MOTORKALKIS'ta girilen a / k değerini de alır; diğer yüklerin cos φ'si ΣkW / ΣkVA'dır. Alınan yük sonradan panoda değişirse pencere ve rapor bunu yazar; liste kendiliğinden değişmez.

## Yük akışından akım

Varsayılan akımlar pano cetvelindeki devre Ib değerleridir (× RDF), pano girişinde faz yükleri × ks. `YUKAKISI` sekmesinde
"KAYIPRAPOR akımlarını yük akışından al" açıksa akımlar yük akışından gelir ([loadflow.md](loadflow.md)). Kullanılan kanca:

```js
import { registerLossLoadSource } from '../ext-api.js';
registerLossLoadSource(({ list, res, source }) => ({
  label: 'Yük akışı (normal işletme)',
  currentOf: (kind, pn, row) => kind === 'circuit' ? lf.branchCurrent(pn, row) /* A ya da [I1,I2,I3(,IN)] */
                                                   : lf.panelInput(pn) /* [I1,I2,I3(,IN)] */,
  transformerKVA: lf.trafoS,
}));
```

Yük akışında akımı bulunamayan eleman için Ib kullanılır. Kayıp raporu kaynağın etiketini yazar.

## Varsayımlar ve sınırlar

- Harmonik ek kayıpları (THDi), kablolarda deri/yakınlık etkisi ve dielektrik kayıplar ihmal edilir (bara için kac girilebilir).
- İletken sıcaklığı tepe akımdan tahmin edilir; daha düşük yüklerde gerçek sıcaklık ve direnç daha küçüktür (güvenli taraf).
- Devre Ib'leri eşzamanlı değildir: ara pano ve trafo için ks uygulanır, devre kabloları için RDF parametresi vardır. RDF tali pano besleme
  (sanal) satırlarına uygulanmaz: bunlar alt panonun talep gücünü (Pk·ks) taşır, kök besleme ile aynı tabandadır.
- Tali pano besleme kablosu üst panonun sanal çıkış satırında sayılır; kök panonun kaynak beslemesi ayrı satırdır.
- Kompanzasyon, KGK ve kondansatör kayıpları bu sürümde yoktur (ek kayıp için pano ısıl hesabındaki ek satırlar kullanılabilir).
- Alternatifler yalnız trafo TOC tablosunda karşılaştırılır; bütün proje için görsel "alternatif dene" akışı yoktur.
- Kademe tabloları, trafo/jeneratör anma ve fiyat verileri kullanıcı verisidir; VoltCAD üretici verisi, eğri ya da fiyat dağıtmaz.
- Standart ve tüzük madde numaraları baskıya göre doğrulanmalıdır; metin gömülmemiştir.
