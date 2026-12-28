# Gün ışığı faktörü: pencere tümlevi ve BRE bölünmüş akı (Dalga 4, dl-df-splitflux)

<!-- geliştirici -->

**Ne yapar:** Bir noktadaki gün ışığı faktörünü (DF) hesaplar. DF, iç mekândaki aydınlık düzeyinin engelsiz dış yatay aydınlık düzeyine oranıdır (%). Varsayılan gök CIE geleneksel kapalı göktür. Üç bileşen ayrı ayrı verilir:

- **SC (gök bileşeni):** Pencereden doğrudan görülen gökten gelen ışık. Pencere çokgeni üzerinden tümlenir.
- **ERC (dış yansıyan bileşen):** Pencereden görülen dış engellerden yansıyan ışık. Engeller ışın sınamasıyla bulunur.
- **IRC (iç yansıyan bileşen):** Oda yüzeylerinden yansıyan ışık. BRE bölünmüş akı formül yapısıyla, oda boyunca düzgün kabul edilir.

Ayrıca oda geneli için **ortalama DF** (Littlefair formülü), kutu oda yardımcısı, ızgara noktaları ve istatistikler (ortalama, ortanca, en küçük, düzgünlük, eşik payı) vardır.

Bu birimin arayüzü ve komutu yoktur. Saf, DOM'suz modüldür. Izgara hesabı işçide (worker) çalışır, işçi yoksa aynı kod ana iş parçacığında zaman dilimli çalışır. GUNISIGI komutu ve paneli dl-ui'dadır.

> Hesap tamamen yereldir, ağ kullanılmaz. Sonuçlar tasarım aşaması içindir, **sertifikalı değildir**. BRE çizelgeleri (gök bileşeni, C katsayısı) dağıtılmaz. Burada yalnız BRE'nin **formül yapısı** kullanılır, katsayılar tümlevle hesaplanır.

## Dosyalar
| Dosya | İçerik |
|---|---|
| `src/daylight/df.js` | `skyComponent` (SC + ERC), `splitFluxIRC`, `averageDF`, `verticalSkyComponent`, `obstructionC`, `groundG`, `boxRoom`, `roomDF`, `gridSpacing`, `gridPoints`, `dfStats`, `dfGrid`, `rectSkyComponentCIE`, `rectSkyComponentUniform`, `skyFunction`, `prepareObstructions`, `createDfClient`, `createDfHandler`, `DF_DEFAULTS`, `dfError` |
| `src/daylight/df.worker.js` | Izgara işçisi (giriş dosyası) |
| `tests/daylight-df.test.js` | Kabul sınamaları (aşağıda) |
| `src/locales/en/w4b-dl-df-splitflux.json` | İngilizce hata metinleri |

## Kurallar
- Uzunluk m, açı derece, DF % cinsindendir.
- Eksenler x = doğu, y = kuzey, z = yukarı (dl-sky ile aynı).
- Pencere çokgeni düzlemseldir. İçbükey olabilir. Köşe sırası önemli değildir.
- Referans düzlemi normal ile verilir. Çalışma düzleminde `[0, 0, 1]`, düşey gök bileşeni için cephenin dışa bakan normali kullanılır.
- Pencere listesi `null` ise nokta engelsiz göğü görür (dış mekân noktası ya da cephe noktası).
- Oda duvarları ışın sınamasına katılmaz. Engel listesine yalnız dış engeller (karşı bina, saçak, balkon) konur. Pencerenin kendisi engel listesine konmamalıdır.

## Bağıntılar

### Gök bileşeni (SC)
SC = (k / Eh) · ∫_pencere L(ω) · (n·ω) dω · 100

- k = τ · M · çerçeve. τ camın dik geliş geçirgenliği, M bakım katsayısı, çerçeve cam/açıklık alan oranıdır. Varsayılanlar 1'dir (camsız açıklık).
- Pencere çokgeni üçgenlere bölünür. Her üçgen noktaya göre yön vektörlerine çevrilir. Referans düzlemiyle (n·ω ≥ 0) ve ufukla (z ≥ 0) kırpılır. Sonuç küresel üçgenlerdir.
- Her küresel üçgen, düz üçgenden küreye izdüşümle tümlenir: ω = x/|x|, dω = |det(a, b, c)| / |x|³ dλ. Kural 7 noktalı Dunavant (derece 5) kuralıdır. Kenar açısı 0,2 rad'ı aşan üçgen dörde bölünür (`maxAngle`).
- `angular(cos i)` ile geliş açısına bağlı göreli geçirgenlik verilebilir. Varsayılan 1'dir. İşleve işçiye geçirilemez.
- Gök `sky` ile seçilir: `'cie-overcast'` (varsayılan), `'uniform'` ya da dl-sky'nin `skyModel` tanımı. Gök her zaman Eh = 1'e ölçeklenir (`normalizeSky`). Karanlık gökte DF tanımsızdır, hata verilir (`df/dark-sky`).

### Dış yansıyan bileşen (ERC)
ERC = (k / Eh) · ∫_engellenen r · L(ω) · (n·ω) dω · 100

- Engel kümesi `src/geom/bvh.js` ile kurulur. `{positions, index?, ids?}` ya da hazır BVH verilebilir.
- Engelin parıltısı, örttüğü gök parıltısının r katı alınır. Bu BRE kabulüdür. Varsayılan r = 0,1'dir ve **doğrulanmalıdır**. `obstructionRatio` sayı ya da engel kimliğinden oran veren işlev olabilir (işçide yalnız sayı).
- Görünürlüğü karışık (engel kenarına düşen) üçgenler en çok 4 ek düzey bölünür (`obstructionDepth`).
- Sonuçta görülen ve engellenen katı açılar da döner (`skyAngle`, `obstructedAngle`, sr).

### İç yansıyan bileşen (IRC, BRE bölünmüş akı)
IRC = k · W · (C · R_fw + G · R_cw) / (A · (1 − R))

- W pencere (açıklık) alanı, A tavan + taban + duvarlar (pencereler dahil) toplam alanı, R alan ağırlıklı ortalama yansıtmadır.
- R_fw: pencere orta yüksekliği düzleminin altındaki taban ve duvarların (pencere duvarı hariç) ortalama yansıtması. R_cw: üstündeki tavan ve duvarların ortalaması.
- **C** pencereye gökten ve engelden gelen düşey aydınlık düzeyidir (Eh'nin %'si): C = VSC(α) + r · (VSC(0) − VSC(α)). α, pencere normali düzleminde ölçülen engel açısıdır. Engel pencereye paralel, sonsuz uzun kabul edilir. Görünür yüksekliği e(φ) = atan(tan α · cos φ)'dir. Engelsiz kapalı gökte C = 39,6 olur. C kapalı gök tümleviyle **hesaplanır**. BRE'nin çizelgelediği C değerlerinden farklı olabilir. Çizelgeyle çalışmak isteyen kullanıcı `splitFluxIRC({C})` ile değeri elle verir (çizelge **doğrulanmalı**).
- **G** zeminden yansıyıp pencereye gelen düşey aydınlık düzeyidir: G = 50 · ρ_zemin. Düzgün parıltılı yatay zeminden düşey yüzeye gelen aydınlık düzeyi ρ·Eh/2'dir. Varsayılan ρ_zemin = 0,1 (G = 5) BRE kabulüdür ve **doğrulanmalıdır**.

### Ortalama DF (Littlefair)
DF̄ = k · W · θ / (A · (1 − R²))

- θ, pencere merkezinden pencere normali düzleminde görülen gök açısıdır (derece). Engelsiz düşey pencerede 90°'dir. Verilmezse 90 − α alınır.
- Formül yapısı Littlefair 1988'den, BRE BR 209 ve BS 8206-2 anlatımından alınmıştır. Baskı ve madde numaraları **doğrulanmalıdır**.

### Düşey gök bileşeni (VSC)
VSC(α) = (100 / (7π/9)) · (1/3) · ∫ cos φ · [F(π/2) − F(e(φ))] dφ, F(h) = h/2 + sin 2h / 4 − (2/3) cos³ h

- `profile: 'parallel'` (varsayılan) pencereye paralel sonsuz engeldir. φ tümlevi Simpson kuralıyla (256 aralık) alınır.
- `profile: 'constant'` her azimutta aynı yükseklikli engeldir (ufuk profili gibi). Kapalı biçimdedir.

### Kapalı biçim denetim bağıntıları
Sınamada ve elle denetimde kullanılır:

- `rectSkyComponentCIE(W, H, D)`: Düşey dikdörtgen pencerenin CIE kapalı gökte yatay düzlemdeki gök bileşeni. Nokta pencere düzleminden D uzakta, denizlik kotunda, pencerenin bir alt köşesinin karşısındadır. Pencere W geniş, H yüksektir. c = √(D² + H²), s = √(W² + D² + H²) olmak üzere:
  SC = (900/(7π)) · { (D/6) · [atan(W/D)/D − atan(W/c)/c] + (2/9) · [atan(W·H/(D·s)) − D·H·W/(c²·s)] }.
  Bu bağıntı E = ∫∫ L · cos θ_n · cos θ_p / r² dA'dan, L = Lz(1 + 2 sin h)/3 ile türetilmiştir. W, H → ∞ iken %25 (çeyrek gök) olur. Genel konumlar köşe kurallarıyla (toplama/çıkarma) bulunur.
- `rectSkyComponentUniform(W, H, D, 'vertical' | 'horizontal')`: Düzgün gökte nokta-dikdörtgen biçim çarpanı (Howell ışınım biçim çarpanı kataloğu, dik ve paralel dikdörtgen durumları).

### Izgara
- `gridSpacing(d)` = 0,2 · 5^log10(d), en çok 10 m. d alanın uzun kenarıdır. Bağıntı EN 12464-1 ızgara kuralıdır. Madde numarası ve EN 17037'deki karşılığı **doğrulanmalıdır**.
- `gridPoints` hücre merkezli noktalar üretir. Varsayılan çalışma düzlemi 0,85 m'dir (EN 17037 referans düzlemi, **doğrulanmalı**). `border` ile duvardan şerit bırakılır.

## Kutu oda (`boxRoom`, `roomDF`)
- Oda x ∈ [0, genişlik], y ∈ [0, derinlik], z ∈ [0, yükseklik] aralığındadır. Pencereler `south` (y = 0), `north`, `west` (x = 0), `east` duvarlarından birinde, `u0…u1` (duvar boyunca) ve `z0…z1` ile verilir.
- Bütün pencereler aynı duvarda olmalıdır. R_fw/R_cw tanımı tek pencere duvarı varsayar. Çok duvarlı odalarda `splitFluxIRC` değerleri elle verilir.
- Varsayılan yansıtmalar: taban 0,2, duvar 0,5, tavan 0,7, cam 0,1. Bunlar örnek değerlerdir, projeye göre girilmelidir.
- `roomDF` ızgarada SC + ERC hesaplar, oda geneli IRC ekler ve Littlefair ortalamasını verir. `obstructionAngle` yalnız IRC'deki C'yi ve θ'yı etkiler. Engelin SC/ERC'ye etkisi için engel geometrisi `obstructions` ile verilmelidir.
- `roomDF`'de `obstructionRatio` işlev olarak verilirse SC/ERC'de engel kimliğine göre uygulanır. IRC'deki C katsayısı tek sayı ister: bu durumda `ircObstructionRatio` (yoksa varsayılan 0,1) kullanılır.

## İşçi protokolü
- Gelen: `{id, cmd: 'grid', points: Float64Array(3k), normal?, windows, irc?, obstructions?: {positions, ids?} | BVH, opts?: {sky, obstructionRatio (sayı), maxAngle, obstructionDepth, thresholds}}` ya da `{id, cmd: 'cancel'}`.
- Giden: `{id, type: 'progress', done, total}` … `{id, type: 'done', result}` ya da `{id, type: 'error', error: {name, message, code, i18nKey, i18nParams}}`. Sonuçtaki `sc`, `erc`, `df` tipli dizileri aktarılır.
- `createDfClient()` işçiyi kurar. İşçi kurulamazsa ya da çökerse işler ana iş parçacığında zaman dilimli çalışır. Her iş `cancel()` ile iptal edilir. `terminate()` işçideki ve ana iş parçacığındaki bekleyen bütün işleri durdurur ve `df/closed` koduyla reddeder.
- Hata iletileri işçide Türkçe kalır. Çevrilmemiş anahtar `i18nKey` ile döner, istemci `t(i18nKey, i18nParams)` ile gösterir.

## Yöntem farkları ve sınırlar
- **Nokta ortalaması ile Littlefair ortalaması aynı şey değildir.** Littlefair formülü deneysel bir bağıntıdır. Pencere yakınındaki yüksek nokta değerlerini düzleştirir. Sınanan kutu odalarda (0,5 m kenar şeridi dışarıda) ızgara ortalaması Littlefair değerinin 1,1–1,5 katı çıktı. Kabul sınaması üç örnek oda için oranı ölçülen değerin ±%10'una sabitler (1,29 / 1,09 / 1,49) ve 4×5×3 m odada (2×1,2 m güney penceresi) IRC = 0,817 ile Littlefair ortalaması = 2,944 değerlerini elle hesaplanan formülle karşılaştırır. İki değer birbirinin yerine kullanılmamalıdır. Raporda hangisinin verildiği yazılmalıdır.
- Littlefair'in θ terimi pencereye gelen düşey aydınlık düzeyine karşılık gelir: θ/2 ≈ C + G. θ = 90°'de nokta tümleviyle hesaplanan C + G = 44,6, θ/2 = 45'tir (%1 içinde, sınanır).
- IRC oda boyunca düzgündür. Gerçekte pencereden uzaklaştıkça azalır. Ayrıntılı iç yansıma için dl-skyrad (radyozite) kullanılır.
- Camın açıya bağlı geçirgenliği varsayılan olarak yoktur (`angular` ile verilir).
- Jaluzi, perde ve gölgeleme elemanları dl-shading'dedir. EN 17037 değerlendirmesi dl-en17037'dedir.
- BRE gök bileşeni çizelgesiyle karşılaştırma kullanıcının kendi nüshasıyla yapılmalıdır. Çizelge değerleri **doğrulanmalı** sayılır ve dağıtılmaz. SC bunun yerine bağımsız kapalı biçim türetmeyle sınanır.

## Kabul sınamaları (`tests/daylight-df.test.js`)
| Ölçüt | Sınama |
|---|---|
| Engelsiz yatay sonsuz açıklıkta DF = %100 | Kapalı, düzgün ve CIE tip 12 gök; büyük yatay çokgen ve açık hava noktası |
| Sonsuz düşey cephede denizlik kotunda DF ≈ %39,6 | Açık cephe noktası, sonsuz pencere ve kapalı biçim VSC(0) = 39,62 |
| Dikdörtgen pencerede SC ±%0,2 DF | Altı boyut çiftinde tümlev, `rectSkyComponentCIE` ve `rectSkyComponentUniform` kapalı biçimleriyle ±0,002 DF içinde (gerçekleşen fark < 10⁻⁷). Yatay tavan açıklığı Howell biçim çarpanıyla. Köşe kuralları |
| τ = 0 iken DF = 0 | SC, ERC, IRC, ortalama DF ve bütün ızgara 0 |
| Ortalama DF formülü nokta ortalamasıyla uyumlu | θ/2 ≈ C + G (%1); nokta yönteminde akı korunumu (%1); kutu odalarda oran 0,8–1,6 |
| Simetri korunur | Ortalanmış pencerede aynalı ızgara (±10⁻⁶ DF); güney/kuzey/batı pencere döndürmeleri tutarlı |
| ERC | Paralel sonsuz engelde SC = VSC(α), SC + ERC = C(α) (BVH ışın sınaması, ±0,02 DF) |
| İşçi | İlerleme, aktarılan diziler, hata kodu, iptal; sahte işçi, çöken işçide satır içine düşme |

## Kaynaklar
- CIE geleneksel kapalı gök: Moon & Spencer 1942; CIE 1955. Gök modelleri dl-sky'dedir.
- BRE Digest 309/310, BRE BR 209 "Site layout planning for daylight and sunlight": bölünmüş akı ve ortalama DF formül **yapısı**. Çizelgeler kopyalanmadı.
- Littlefair P. J., "Average daylight factor: a simple basis for daylight design", BRE IP 15/88 (künye **doğrulanmalı**).
- Hopkinson R. G., Petherbridge P., Longmore J., *Daylighting*, 1966: bölünmüş akı yöntemi.
- Dunavant D. A., "High degree efficient symmetrical Gaussian quadrature rules for the triangle", 1985.
- Howell J. R., ışınım biçim çarpanı kataloğu (nokta-dikdörtgen durumları).
- EN 17037:2018+A1:2021 Ek A/B: DF hedefleri ve ızgara (madde numaraları **doğrulanmalı**). Değerlendirme dl-en17037'dedir.
