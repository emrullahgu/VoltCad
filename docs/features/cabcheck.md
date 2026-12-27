# Pano denetimleri: 2,5B çakışma + kanal doluluğu + ısıl entegrasyon

**Ne yapar:** Pano yerleşimini (PANOYERLESIM) derinlik yönüyle birlikte denetler: kapı arkası derinliğini aşan cihazlar, kapıya değen kanallar ve kapıya takılan cihazların (ölçü aleti, buton, sinyal lambası) plakadaki cihazlarla çakışması `PANO.CAKISMA` / `PANO.ACIKLIK` bulgusu üretir. Sanal kablolamanın (SANALKABLO) tel güzergâhlarından her kablo kanalının **en dolu kesitindeki** doluluğu hesaplar ve proje sınırını aşan kanal için `PANO.KANAL.TEL` uyarısı verir. Katalogdaki cihaz güç kayıplarını (Pv) ve yerleşimdeki cihaz yüksekliklerini IEC TR 60890 pano ısıl hesabına (src/thermal.js) **otomatik** besler; her cihazın bulunduğu yükseklikteki iç hava sıcaklığını ve ray başına ısı yoğunluğunu (W/dm²) verir.

Kaynak plan: `docs/arastirma/2026-12-02-dalga-3-plani.md` §2.3 "cabcheck"; `docs/arastirma/2026-11-30-simaris-eplan-entegrasyonu.md` §5.3 P3 (montaj açıklığı ve çakışma), P5 (kanal doluluğu), P11 (ısıl tasarım entegrasyonu) ve §2 S28 (pano ısıl hesabı bağlantısı).

> VoltCAD bir **mühendislik yardımcısıdır.** Standart metni gömülmemiştir; yalnız bağıntılar, madde numaraları ve kendi sözlerimizle açıklamalar verilir. Kanal doluluk sınırı ve boşluk değerleri **proje kabulüdür** ve **doğrulanmalıdır**. Dağıtılan örnek ve test verileri jenerik / kurgusaldır; hiçbir üreticinin katalog verisi, eğrisi ya da biçimi dağıtılmaz — gerçek Pv ve ölçüler kullanıcı tarafından katalog içe aktarmayla girilir.

## Komutlar
| Komut | Diğer adlar | İşlev |
|---|---|---|
| `PANODENETIM` | `PANODENETİM`, `CABINETCHECK`, `PDENETIM` | Pano seçimi; plaka ofseti, kapı boşluğu, kapı cihazı boşluğu, kanal doluluk sınırı; kapı cihazları tablosu (ekle / sil); 2,5B çakışma listesi, kanal doluluğu tablosu (yerleşim tahmini + tel güzergâhı), cihaz yüksekliğine göre ısıl tablo ve ısı yoğunluğu haritası |

`Elektrik → Pano imalatı` menüsünde "Pano denetimi (2,5B çakışma, kanal doluluğu, cihaz ısıl)" vardır; `Elektrik` şeridinin `Pano imalatı` panelinde de bulunur. `PANOISI` (src/ext/thermal.js) da katalog Pv değerlerini artık kendiliğinden kullanır (kayıp tablosunda kaynak "katalog …" görünür; elle girilen değer önceliklidir).

## Bulgular
| Kod | Şiddet | Paket | Ne zaman |
|---|---|---|---|
| `PANO.CAKISMA` (tür `KAPI`) | hata | `cabinet` | Cihaz önü + gereken boşluk > kapı iç yüzü (ya da cihaz önü kapıyı geçiyor — "kapı kapanmaz") |
| `PANO.CAKISMA` (tür `KAPIKANAL`) | hata | `cabinet` | Kanal yüksekliği kapı iç yüzüne sığmıyor |
| `PANO.CAKISMA` (tür `KAPICIHAZ`) | hata | `cabinet` | Kapı cihazı ile plaka cihazı / kanal planda örtüşüyor ve derinlikte iç içe |
| `PANO.CAKISMA` (tür `KAPIDISI`) | hata | `cabinet` | Kapı cihazı muhafaza ön yüzü dışında ya da muhafaza derinliğinden derin |
| `PANO.ACIKLIK` (tür `KAPICIHAZ`) | uyarı | `cabinet` | Kapı cihazının arkası ile plaka cihazının önü arası < kapı cihazı boşluğu |
| `PANO.ISI.CIHAZ` | uyarı | `cabinet` | Cihazın üst kenarı yüksekliğinde iç hava sıcaklığı sınırı aşıyor |
| `PANO.KANAL.TEL` | uyarı | `cabcheck` | Tel güzergâhından hesaplanan kanal doluluğu proje sınırını aşıyor |

2,5B çakışma ve cihaz ısıl bulguları `analyzeCabinet` sonucuna eklenir ve mevcut `cabinet` paketinin kurallarıyla raporlanır (aynı kod iki pakette tanımlanmaz). `PANO.KANAL.TEL` şema bağlantılarının sanal kablolamasını gerektirdiği için proje kapsamlı `cabcheck` paketindedir; SANALKABLO hiç çalıştırılmamış projede sessizdir. <!-- geliştirici -->Kod tanımları `src/rules/cabinet.js`'tedir.<!-- /geliştirici --> Plaka düzlemindeki cihaz–cihaz / cihaz–kanal örtüşmesi (`PANO.CAKISMA` türleri `CAKISMA`, `KANAL`, `RAYDISI`, `PLAKADISI`) ve muhafaza düzeyindeki derinlik (`PANO.DERINLIK`) PANOYERLESIM denetimindedir.

## Model ve bağıntılar

### 2,5B kutu modeli (`src/cabinet/checks.js modelFromAnalysis`, `collisions25d`)
- Plan (x, y): plaka koordinatları (mm; plaka sol alt köşesi 0,0). Derinlik z: montaj plakası yüzeyinden kapıya doğru.
- Plaka, muhafaza arka iç yüzünden **plaka ofseti** kadar öndedir (varsayılan 20 mm). Kapı iç yüzü: `z_kapı = D − plaka ofseti` (D: muhafaza iç derinliği).
- Ray cihazı: `z ∈ [h_ray, h_ray + d]` (TH35 ray yüksekliği 7,5 ya da 15 mm, IEC 60715); plaka cihazı: `z ∈ [0, d]`. Kanal: `z ∈ [0, kanal yüksekliği]`.
- Kapı cihazı (durumda `door: [{tag, name, x, y, W, H, D}]`, x, y muhafaza ön görünüş koordinatı — sol alt köşe 0,0): `z ∈ [z_kapı − D, z_kapı]`; plaka koordinatına `x − x0_plaka`, `y − y0_plaka` ile geçilir.
- Kapı denetimi: `z_ön + max(kapı boşluğu, clearance.f) > z_kapı` → `PANO.CAKISMA`. Kapı boşluğu varsayılan 25 mm (proje kabulü; `PANOYERLESIM` ile ortak `doorGap`), cihazın katalogdaki ön montaj açıklığı (`mech.clearance.f`) büyükse o alınır. Muhafaza derinlik denetimi (`depthCheck`, `PANO.DERINLIK`) ve otomatik muhafaza seçimi aynı ölçütü kullanır: gerekli derinlik = plaka ofseti + max_cihaz[ray + cihaz derinliği + max(kapı boşluğu, clearance.f)]; böylece otomatik seçim kendi kapı çakışmasını üreten muhafazayı seçmez. Derinlik yetersizse cihaz başına `KAPI` çakışmaları ayrı `PANO.CAKISMA` bulgusu olarak yinelenmez; aşan cihazlar tek `PANO.DERINLIK` bulgusunda listelenir (`data.keys`). Ham 2,5B sonuçları `analyzeCabinet().clashes25` içinde kalır.
- Kapı cihazı ↔ plaka nesnesi: plan AABB örtüşmesi (x'e göre sıralı tarama) ve `z_kapı − D_kapı − z_ön` boşluğu: < 0 → `PANO.CAKISMA`; < kapı cihazı boşluğu (varsayılan 10 mm) → `PANO.ACIKLIK`.
- Dayanak: üreticinin montaj talimatı (cihaz çevresi ve önü açıklıkları); IEC 61439-1:2011 md. 8.5.4 (cihazların üretici talimatına uygun yerleştirilmesi — madde numarası güncel baskıyla doğrulanmalı).

### Kanal doluluğu (`routeDuctFill`)
- Girdi: SANALKABLO telleri (<!-- geliştirici -->`src/cabinet/vwire.js routeAll` → <!-- /geliştirici -->her telin `path` çoklu çizgisi, `ducts` listesi ve kesiti `cs`).
- Her kanal için telin kanal ekseni üstündeki parçaları kanal boyuna kırpılır ve birleştirilir; kanal boyunca süpürme ile her kesitteki toplam alan bulunur:

  `doluluk = max_s Σ_{tel ∋ s} π·d_tel²/4 ÷ A_iç`

  d_tel: tel dış çapı (<!-- geliştirici -->`src/cabinet.js WIRE_OD` <!-- /geliştirici -->tipik tablosu ya da pano ayarı `wireOd`); A_iç: kanal net iç kesiti (katalog `mech.cabinet.netArea`, yoksa (G − 2t)·(Y − 2t)).
- Uç uca değen iki tel aynı kesitte sayılmaz. Kanalı kullandığı bilinen (`ducts`) ama yolu eksen üstünde bulunamayan tel kanalın tüm boyunca sayılır (güvenli taraf). Ray kenarı köprüleri kanala girmez.
- **Sınır:** pano ayarı `fillMax` (varsayılan 0,5 = %50) — yaygın uygulama %40–50, **doğrulanmalı**; standart sınırı değildir. Sınırı aşan kanal `PANO.KANAL.TEL` (uyarı); `fillWarn` (varsayılan %40) üstü tabloda "yüksek" gösterilir.
- Tel güzergâhı yoksa pencere yalnız PANOYERLESIM'in yerleşim kabulüne dayalı tahminini (`ductFill`) gösterir.

### Isıl entegrasyon (`src/thermal.js`)
- **Katalog Pv:** `panelLosses(pn, res, st, θ, {lookup, extra})` — devre cihazı (`catalogId`), ana şalter (`pn.mainCatalogId`) ve katalog kaydı olan KAK (`rcdCatalogId`, ayrı satır; bu durumda devre cihazı tek kutuplu sayılır) için kutup başına kayıp kataloğun `losses.table` (In → W) ya da `losses.Pv_W_per_pole_at_In` alanından alınır. Öncelik: elle değer > katalog > IEC 60898-1:2015 Tablo 15 üst sınırı / tipik değer. Cihaz kaybı:

  `P = Σ_kutup Pv·(I_kutup / In)²`

- **Ek cihazlar:** pano yerleşimindeki elle eklenen cihazların (`cab.extra`) sabit kaybı katalogdan (`losses.P_W`, yoksa n·Pv — In'de, güvenli taraf) ya da öğedeki `Pv` alanından satır olarak eklenir; bu satırlar ters çözümde sabit kayıp sayılır.
- **Cihaz yüksekliği:** her yerleşen cihazın üst kenarının muhafaza tabanından yüksekliği `h` (plaka y0 + cihaz y + cihaz Y). IEC TR 60890:2014 sıcaklık profili:
  - Ae > 1,25 m²: `Δt(h) = Δt0,5 + (Δt1,0 − Δt0,5)·(h/H − 0,5)/0,5` (0,5H…1,0H);
  - Ae ≤ 1,25 m²: 0,5H'de Δt0,5, 0,75H'de Δt1,0, üstü sabit;
  - h < 0,5H: yöntem ayrı değer vermez — **Δt0,5 alınır** (güvenli taraf; kabul, doğrulanmalı).
  
  Cihaz çevre sıcaklığı `T = Ta + Δt(h)`; sınır pano sınırı `Tlim` (PANOISI, varsayılan 55 °C — üretici verisiyle değiştirin). Aşan cihaz `PANO.ISI.CIHAZ`. h = H'de sonuç PANOISI'nın 1,0 seviyesi sonucuyla aynıdır. Hesapla doğrulamanın dayanağı IEC 61439-1:2011 md. 10.10.4.2 / 10.10.4.3.
- **Isı yoğunluğu haritası** (`heatDensity`): ray / plaka sırası başına Σ P ÷ (ray boyu × sıra yüksekliği) [W/dm²]. Cihazlara bağlanamayan kayıplar (pano içi iletken, bara, elle ek kayıp) "dağıtılmamış" diye ayrıca verilir.

## Kalıcılık
- Kapı cihazları ve denetim ayarları (`plateOffset`, `doorGap`, `doorDevGap`, `fillMax`, `fillWarn`) pano yerleşim durumunda: `extData('cabinet').panels[pano]` → `.vcad`. Eski projeler etkilenmez (`door` yoksa boş dizi eklenir).
- DXF'e ayrıca bir şey yazılmaz (ön görünüş bloğu PANOGORUNUS ile önceki gibi).

## API (saf, DOM'suz)
- `src/cabinet/checks.js`: `CHECK_DEFAULTS`, `REFS`, `modelFromAnalysis(A, o)`, `zSpan`, `collisions25d(M)`, `wireIntervals`, `mergeIntervals`, `odFallback`, `routeDuctFill(ducts, wires, {limit, warn, odOf})`, `deviceHeights(A)`, `recordFixedLoss(rec, n)`, `extraLossRows(extra, lookup)`, `heatDensity(A, rows)`.
- `src/rules/cabinet.js`: `CABCHECK_CODES`, `routeFillFindings(panel, rows)`, `cabcheckRulePack(getResults)`.
- `src/thermal.js`: `panelLosses(…, opts)`, `thermalAnalysis(pn, res, st, {lookup, extra, devices})` → sonuçta `devices`; `airRiseAt(r, z)`, `deviceAmbient(r, devices, {H, Tlim})`.
- `src/cabinet.js`: `analyzeCabinet` sonucunda `clashes25`, `model25`, `heat`; `cabinetThermal(pn, res, enc, st, opts)`.
- Arayüz: `src/ext/cabcheck.js` (`routeFillFor(pn)`), testler `tests/cabcheck.test.js`, `tests/cabcheck-ext.test.js`.

## Varsayımlar ve sınırlar
- 2,5B model: cihazlar eksenlere paralel kutulardır; menteşe tarafı kapı açılma süpürmesi, kapı üstü sac takviyeleri, kablo demeti eğilme yarıçapı ve kanal kapağının kalınlığı denetlenmez.
- Muhafaza D iç derinlik kabul edilir; kapı iç yüzü düzlemdir.
- Kanal doluluğu tel dış çapının tipik değerine bağlıdır; çok damarlı kablolar için `wireOd` ayarına gerçek dış çap girilmelidir. Kanal kapak altındaki boşluk ve demet düzensizliği hesaba katılmaz — sınır bunun için temkinli seçilmelidir.
- Isıl profilde alt yarı için Δt0,5 kabulü güvenli taraftadır ama standarttaki eğriyle karşılaştırılarak doğrulanmalıdır. Cihaza özgü sıcaklık sınırı katalogda tanımlı değildir; pano sınırı kullanılır.
- Yalnız katalog kaydında kayıp verisi olan KAK ayrı satır olur; kaydı olmayan KAK önceki gibi devre cihazının iki kutbunda sayılır. Devre cihazının katalog kaydı RCBO ise (pano yerleşimi ayrı KAK koymaz) ayrı KAK satırı açılmaz; RCBO önceki gibi iki kutupla sayılır.
