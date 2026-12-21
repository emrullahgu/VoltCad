# Gün ışığında radyozite: gök kaynaklı radyozite (Dalga 4, dl-skyrad)

**Ne yapar:** Kutu biçimli bir odada pencerelerden giren gök ışığını (ve dış zeminden yansıyan ışığı) iç yüzeyler arasında yansıtarak çözer. Her hesap noktasında gün ışığı faktörünü (DF) iki parça olarak verir:

- **Doğrudan bileşen:** Pencereden doğrudan görülen gökten (ve dış engelden) gelen ışık. dl-df'nin gök bileşeni (SC) ve dış yansıyan bileşeni (ERC) ile aynı yöntemle tümlenir.
- **İç yansıyan bileşen (IRC):** Oda yüzeylerinden yansıyan ışık. dl-df'deki BRE bölünmüş akı formülü IRC'yi oda boyunca **düzgün** kabul eder. Burada ise IRC radyoziteyle **noktadan noktaya** hesaplanır. Pencere yakınında ve arka duvar dibinde fark belirgindir.

Ayrıca gök bölütlü kipte **gün ışığı katsayıları** (nokta × gök parçası matrisi) üretir. dl-dc (4D) bu matrisi yıllık hesapta kullanır ve motoru GUNISIGI paneline bağlar.

Bu birimin arayüzü ve komutu yoktur. Saf, DOM'suz modüldür. Hesap işçide (worker) çalışır, işçi yoksa aynı kod ana iş parçacığında zaman dilimli çalışır.

> Hesap tamamen yereldir, ağ kullanılmaz, çizim verisi makineden çıkmaz. Sonuçlar tasarım aşaması içindir, **sertifikalı değildir**. CIE 171:2006 test verisi dağıtılmaz. Karşılaştırma dl-validation'da kullanıcının kendi nüshasıyla yapılır.

`src/light/radiosity.js` (yapay ışık radyozitesi, Aşama A) **değiştirilmedi**. Yalnız dışa açık analitik biçim çarpanı işlevleri (`ffParallel`, `ffPerpendicular`, `pointPolygonFF`) içe aktarıldı. Bir sınama dosyanın değişmediğini SHA-256 özetiyle denetler.

## Dosyalar
| Dosya | İçerik |
|---|---|
| `src/daylight/skyrad.js` | `skyradSolve`, `skyradCoefficients`, `applyCoefficients`, `skyradGeometry`, `skyradPatches`, `skyradPatchSize`, `skyradFormFactors`, `rectFF`, `patchLocator`, `skyradSkyVector`, `energyBalance`, `breAverageDF`, `createSkyradClient`, `createSkyradHandler`, `skyradTransferables`, `SKYRAD_DEFAULTS`, `SKYRAD_SURFACES`, `skyradError` |
| `src/daylight/skyrad.worker.js` | Hesap işçisi (giriş dosyası) |
| `tests/daylight-skyrad.test.js` | Kabul sınamaları (aşağıda) |
| `src/locales/en/w4c-dl-skyrad.json` | İngilizce hata metinleri |

## Kurallar
- Uzunluk m, DF % cinsindendir. Eksenler x = doğu, y = kuzey, z = yukarı (dl-sky, dl-df ile aynı).
- Oda x ∈ [0, W], y ∈ [0, D], z ∈ [0, H] kutusudur. Döndürülmüş ya da çokgen planlı oda bu birimde yoktur.
- Pencereler dört duvardan herhangi birinde ya da tavanda olabilir. dl-df'nin `boxRoom` işlevi pencereleri tek duvarla sınırlar, bu birim sınırlamaz.
  - Duvarda: `{wall: 'south'|'north'|'west'|'east', u0, u1, z0, z1}`. u duvar boyunca konumdur (güney/kuzeyde x, batı/doğuda y). Bu biçim dl-df `boxRoom` ile aynıdır.
  - Tavanda (çatı penceresi): `{wall: 'ceiling', u0, u1, v0, v1}`. u = x, v = y.
  - Her pencerede `tau`, `maintenance`, `frame` verilebilir. k = τ · M · çerçeve. Varsayılan 1'dir (camsız açıklık).
  - Aynı yüzeydeki pencereler çakışamaz, birbirine değebilir.
- Yansıtmalar: `rho: {floor, wall, ceiling, glass}`. Duvar başına `south`/`north`/`west`/`east` ile ayrı değer verilebilir. Varsayılanlar dl-df `boxRoom` ile aynıdır (0,2 / 0,5 / 0,7 / 0,1). Her değer 0 ≤ ρ < 1 olmalıdır.
- Gök her zaman Eh = 1 lx'e ölçeklenir. Bu yüzden aydınlık düzeyi doğrudan DF/100'dür.
- Hesap noktaları verilmezse çalışma düzleminde (z = 0,85 m) dl-df `gridPoints` ızgarası kurulur. `spacing` ve `border` (duvar şeridi) seçilebilir. Noktalar odanın içinde olmalıdır. Alıcı normali `normal` ile seçilir (varsayılan `[0, 0, 1]`).
- Dış engel listesine (`obstructions`) yalnız dış engeller (karşı bina, saçak) konur. Oda duvarları ışın sınamasına katılmaz.

## Bağıntılar

### Doğrudan bileşen
E_dir(p) = Σ_w k_w · ∫_pencere L(ω) · max(0, n·ω) dω

- Pencere çokgeni noktadan küresel üçgenlere izdüşürülür ve n·ω ≥ 0 ile kırpılır. Sonra ufuk düzleminde ikiye bölünür: z ≥ 0 gök, z < 0 dış zemin.
- Her küresel üçgen 7 noktalı Dunavant (derece 5) kuralıyla tümlenir. Kenar açısı `maxAngle`'ı aşan üçgen dörde bölünür. Bu, dl-df'nin yöntemidir. dl-df'nin iç tümleme işlevi dışa açık olmadığı için burada aynı kural yeniden yazılmıştır.
- **Dış engel:** Gök yönündeki her örnek ışınla sınanır. Engellenen yön, örttüğü gök parıltısının r katıyla sayılır (BRE kabulü, varsayılan r = 0,1, **doğrulanmalı**). Engel kenarındaki üçgenler en çok 4 ek düzey bölünür. Bu yöntem dl-df ERC ile aynıdır.
- **Dış zemin:** Düzgün parıltılı Lambert zemin kabul edilir: L_zemin = ρ_zemin · Eh / π. Varsayılan ρ_zemin = 0,1'dir (BRE kabulü, **doğrulanmalı**). Zemin yalnız gökle aydınlanır, güneş yoktur. Zemin örnekleri engelle sınanmaz. dl-df SC'de zemin yoktur. Bu yüzden yukarı bakan çalışma düzlemi noktaları zemini doğrudan görmez, zemin ışığı odaya yalnız tavan ve duvarlar üzerinden yansıyarak ulaşır.
- Yamalarda doğrudan bileşen, yama üzerindeki k × k alt noktanın ortalamasıdır (`sub`, varsayılan 2).

### İç yansıma (radyozite)
M_i = ρ_i · (E_dir,i + Σ_j F_ij · M_j)

- Yüzeyler pencere kenarlarına hizalı dikdörtgen yamalara bölünür. Yama boyu, yama sayısı `maxPatches`'i (varsayılan 600) aşmayacak biçimde otomatik seçilir. İstenirse `maxSize` ile elle verilir.
- Pencere yamaları ρ_cam ile içeri yansıtır, gerisi dışarı kaçar.
- F_ij eksen hizalı dikdörtgenler arası analitik biçim çarpanıdır: paralel yüzeylerde Howell C-11, dik yüzeylerde C-14 genel (ötelenmiş) biçimi (`radiosity.js` `ffParallel`, `ffPerpendicular`).
- Kapalı kutuda her satır Σ_j F_ij = 1 olmalıdır. Satırlar bu kurala ölçeklenir. Ölçeklemeden önceki en büyük sapma `enclosureError` olarak döner. Sınamalarda bu sapma 10⁻⁹'dan küçüktür.
- (I − diag ρ · F) · M = ρ · E_dir sistemi doğrudan çözülür. ρ < 1 ve Σ F = 1 olduğu için matris satırca kesin köşegen baskındır. Bu yüzden pivotsuz LU ayrışımı kararlıdır. Yinelemeli çözümdeki durma hatası burada yoktur.

### Hesap noktası
E_ind(p) = Σ_j F_{p→j} · M_j

- F_{p→j} nokta–çokgen biçim çarpanıdır (Lambert kontur tümlevi, `radiosity.js` `pointPolygonFF`). Kutu dışbükeydir ve içinde engel yoktur. Bu yüzden görünürlük sınaması gerekmez.
- DF = 100 · (E_dir + E_ind), IRC = 100 · E_ind.

### Enerji dengesi
- Φ_giren = Σ_i A_i · E_dir,i. Toplam pencereler dahil bütün yamalar üzerindendir.
- Φ_yutulan = Σ_opak A_i · (1 − ρ_i) · E_i.
- Φ_kaçan = Σ_pencere A_i · (1 − ρ_cam) · E_i. Camdan dışarı geçen ve camda yutulan ışığın toplamıdır.
- Satırlar Σ F = 1'e ölçeklendiği için Φ_giren = Φ_yutulan + Φ_kaçan yuvarlama düzeyinde tutar (`balance.rel` ≈ 10⁻¹⁵).
- **Bağımsız denetim:** Pencereden giren akı Φ_pencere = Σ_w k_w · A_w · E_dış,w olarak ayrıca hesaplanır. E_dış, pencerenin dış yüzüne gök ve zeminden gelen aydınlık düzeyidir. Karşılıklılık gereği Φ_pencere = Φ_giren olmalıdır. Aradaki fark yama örneklemesinin ayrıklaştırma hatasıdır (`windowFluxError`, sınamalarda %2'nin altında). Engel varken bu denetim anlamlı değildir, çünkü E_dış engelsiz hesaplanır.

### Gök kipleri ve gün ışığı katsayıları
- `mode: 'continuous'` (varsayılan): Gök işlevi her örnek yönünde doğrudan değerlendirilir. Gök `sky` ile seçilir: `'cie-overcast'` (varsayılan), `'uniform'` ya da dl-sky'nin `skyModel` tanımı (ör. `{model: 'cie', type: 12, sunAlt, sunAz}`).
- `mode: 'patches'`: Gök Reinhart MF n parçalarına bölünür (`mf`, varsayılan 1; dl-sky `reinhartPatches`), sona bir zemin parçası eklenir. Her örnek düştüğü parçaya biriktirilir. Gök vektörü dl-sky `skyVector` ile kurulur (Eh = 1, `normalize: 'continuous'`). İstenirse `skyVector` ile doğrudan verilir (parça sayısı zemin dahil 144·n² + 2).
- Bölütlü kipte sonuç gök vektörüne **doğrusaldır**: E(S) = C · S.
- `skyradCoefficients(room, {mf})` C matrisini verir. C[g·K + k], g noktasında k parçasının birim parıltısından gelen aydınlık düzeyidir [lx/(cd/m²)]. Son parça (`groundIndex`) dış zemindir. `direct` alanı yalnız doğrudan katsayıları içerir.
- `applyCoefficients(C, S)` E = C · S ve DF = 100 · E / Eh döndürür. Sonuç `skyradSolve(…, {mode: 'patches', skyVector: S})` ile makine hassasiyetinde aynıdır (sınamada göreli fark < 10⁻¹²). dl-dc'nin kabul ölçütü ("DC·S, dl-skyrad doğrudan sonucuna makine hassasiyetinde eşit") bu eşitliğe dayanır.
- Parça bulucu (`patchLocator`) dl-sky `patchIndex` ile aynı kuralı birim yön vektöründen uygular. Bu eşlik sınamada denetlenir.

## Kullanım

```js
import { skyradSolve, skyradCoefficients, applyCoefficients, skyradSkyVector, createSkyradClient } from './src/daylight/skyrad.js';
import { reinhartPatches } from './src/daylight/skypatches.js';

const room = { width: 6, depth: 8, height: 3, rho: { floor: 0.3, wall: 0.6, ceiling: 0.8, glass: 0.1 },
  windows: [{ wall: 'south', u0: 0.5, u1: 5.5, z0: 0.9, z1: 2.7, tau: 0.7 }] };
const r = skyradSolve(room, { spacing: 0.5, border: 0.5 });
// r.df, r.direct, r.irc (Float64Array, %), r.stats (ortalama, ortanca, en küçük, düzgünlük), r.balance, r.breAverageDF

const C = skyradCoefficients(room, { mf: 1, spacing: 0.5 });
const S = skyradSkyVector(reinhartPatches(1, { ground: true }), { sky: { model: 'cie', type: 12, sunAlt: 40, sunAz: 180 } });
const { df } = applyCoefficients(C, S);

const client = createSkyradClient(); // işçi
const job = client.solve(room, { spacing: 0.5 }, { onProgress: (p) => console.log(p.stage, p.done, p.total) });
const res = await job.promise;
```

Sonuç alanları (`skyradSolve`): `df`, `direct`, `irc`, `points`, `count`, `normal`, `stats`, `patches` (`count`, `size`, `surface`, `win`, `area`, `rho`, `center`, `normal`, `rect`, `Edir`, `E`, `M`), `balance` (`in`, `absorbed`, `escaped`, `error`, `rel`), `windowFlux`, `windowFluxError`, `enclosureError`, `breAverageDF`, `meanReflectance`, `totalArea`, `windowArea`, `mode`, `mf`.

### İşçi protokolü
- Gelen: `{id, cmd: 'solve'|'coefficients', room, opts}` ya da `{id, cmd: 'cancel'}`. `opts` içinde işlev olmaz: gök bir model tanımı ya da `skyVector` dizisidir, engel `{positions, ids?}` biçimindedir.
- Giden: `{id, type: 'progress', stage, done, total}` iletileri, sonra `{id, type: 'done', result}` ya da `{id, type: 'error', error: {name, message, code, i18nKey, i18nParams}}`.
- Aşamalar (`stage`): `direct`, `formfactors`, `solve`, `gather`, `coefficients`.
- Sonuçtaki tipli diziler aktarılır (kopyalanmaz).
- Hata iletisi işçide Türkçe kalır. Arayüz `t(err.i18nKey, err.i18nParams)` ile çevirir. İstemci bunu kendisi yapar.

## Doğrulama (tests/daylight-skyrad.test.js)
| Kabul ölçütü (plan §3.3) | Sınama | Sonuç |
|---|---|---|
| ρ = 0 kutuda skyrad DF, dl-df SC ile ±%1 içinde | 4 × 6 × 3 m oda, 2 × 1,2 m pencere, 0,5 m ızgara; sürekli gökte her nokta | Fark ≈ 10⁻¹³ (aynı tümleme kuralı) |
| (aynı) | Gök bölütlü MF4 kipte her nokta | ±%1 içinde (en büyük ≈ %0,25) |
| (aynı) | 8 m uzakta 5 m yüksek engel duvarıyla SC + ERC | ±%1 içinde |
| Düzgün ρ'lu kutuda BRE ortalama DF ile ±%15 | 6×8×3 (ρ 0,5 ve 0,7) ile 5×10×3 (ρ 0,5), geniş pencere, 0,5 m şerit dışarıda | Oranlar 1,07–1,11 |
| Enerji dengesi | Tek pencere, duvar başına ρ, üç pencere (biri çatıda) + engel, bölütlü güneşli gök | Göreli hata < 10⁻¹²; pencere akısı denetimi < %2 |
| Bölüt doğrusallığı | E(2·S1 + 0,5·S2) = 2·E(S1) + 0,5·E(S2); C·S = doğrudan çözüm; birim parça sütunu | Göreli fark < 10⁻¹² |
| `radiosity.js` değişmez | SHA-256 özeti (satır sonu LF'ye çevrilerek) | dalga-4 ile aynı |

Ek sınamalar:
- Integral küre denetimi: Düzgün ρ'da yüzey ortalaması Φ_giren / (A · (1 − ρ))'dur (ρ = 0,3 / 0,6 / 0,85).
- Biçim çarpanları: Howell C-11 / C-14 kapalı biçimleri, karşılıklılık A_i·F_ij = A_j·F_ji, kapalılık.
- Sürekli ve MF4 gökte ortalama DF ±%1 içinde aynıdır.
- τ çarpanı DF'yi doğrusal ölçekler.
- Ortalanmış pencerede DF simetriktir ve derinlikle azalır. Arka duvar dibinde IRC yeniden artar, çünkü doğrudan aydınlanan arka duvar oraya yansır.
- Düşey alıcı normalinde sonuç, zeminsiz durumda dl-df `skyComponent` ile aynıdır. Dış zemin ek ışık verir.
- Kararlı kodlu doğrulama hataları, işçi işleyicisi, istemci (sahte işçi, çöken işçi, iptal, kapatma).

### Yöntem farkı: skyrad ile BRE ortalama DF
BRE (Littlefair) ortalama DF formülü DF̄ = k · W · θ / (A · (1 − R²)) görgül bir bağıntıdır. Paydadaki (1 − R²) terimi ve pay θ (derece) birlikte, çalışma düzlemine düşen doğrudan ışığın oda ortalamasından yüksek olmasını kabaca hesaba katar. skyrad ise doğrudan bileşeni noktadan noktaya tümler. Bu yüzden pencereye yakın noktalar ortalamayı yukarı çeker.

Aşağıdaki oranlar düzgün ρ'lu kutularda, pencere duvarı boyunca kenarlardan 0,5 m içeride ve 0,9 m – (H − 0,3) m yükseklikte bir pencereyle hesaplandı. Değerler skyrad çalışma düzlemi ortalamasının BRE formülüne oranıdır:

| ρ | Oda (G × D × Y, m) | 0,5 m şerit dışarıda | Şeritsiz |
|---|---|---|---|
| 0,3 | 6 × 8 × 3 | 1,13 | 1,37 |
| 0,3 | 5 × 10 × 3 | 1,10 | 1,36 |
| 0,3 | 3 × 6 × 2,7 | 1,27 | 1,57 |
| 0,5 | 6 × 8 × 3 | 1,11 | 1,31 |
| 0,5 | 4 × 8 × 3 | 1,16 | 1,38 |
| 0,5 | 6 × 6 × 3 | 1,19 | 1,37 |
| 0,7 | 6 × 8 × 3 | 1,07 | 1,21 |
| 0,7 | 5 × 10 × 3 | 1,05 | 1,20 |

Gözlem: skyrad, BRE formülünden **sistematik olarak yüksek** sonuç verir. Fark geniş pencereli derin odalarda ve açık renkli yüzeylerde küçülür (%5–15). Dar ya da sığ odalarda ve şerit dışarıda bırakılmadığında büyür (%20–57). Kabul ölçütü (±%15) bu yüzden geniş pencereli derin ofis odalarında ve 0,5 m şerit dışarıda bırakılarak sınanır. 0,5 m şerit EN 17037 referans düzlemi kavramıdır (madde numarası **doğrulanmalı**). Hangi yöntemin gerçeğe daha yakın olduğu dl-validation'da (CIE 171 durumları, isteğe bağlı Radiance karşılaştırması) belirlenecektir.

## Başarım
Ölçüm geliştirici makinesinde Node 24 ile yapıldı, işçisiz:
- 4 × 6 × 3 m oda, 599 yama, 96 nokta, sürekli gök: ≈ 0,7 s.
- Aynı oda, MF4 bölütlü gök: ≈ 10 s. Yama başına örnek sayısı gök parçası boyuyla birlikte artar (`maxAngle` = parça bandının yarısı).
- MF1 katsayı matrisi (≈ 150 yama, 48 nokta, 146 parça): ≈ 0,2 s.

Yoğun matrisler: biçim çarpanı N × N, katsayı G × K Float64. Örneğin 600 yamada F ≈ 2,9 MB; 2000 nokta × 2306 parçada C ≈ 37 MB eder. dl-dc'nin 18 MB sınırı Float32 saklamayı gerektirecektir. Bu, 4D'nin kararıdır.

## Sınırlar
- Yalnız kutu oda vardır. Çokgen planlı, eğik tavanlı ya da iç engelli (bölme, mobilya) odalar yoktur. Bunlar görünürlük sınaması ister. `radiosity.js`'teki genel yol (BVH + ışın görünürlüğü) 4D/5'te bağlanabilir.
- Güneş (doğrudan güneş ışığı) yoktur. Yalnız gök ve dış zemin vardır. Güneş katsayıları dl-dc'dedir.
- Cam geçirgenliği geliş açısından bağımsızdır (dik geliş τ). Açıya bağlı geçirgenlik dl-df'de `angular` seçeneğiyle vardır, burada yoktur.
- Gölgeleme elemanları ve jaluzi durumları (dl-shading) bu birime bağlanmadı. Bağlama 4D'de dl-dc ile yapılır.
- Dış engelin parıltısı sabit oranla (r) alınır. Engel yüzeyinin gerçek aydınlanması hesaplanmaz.
- Duvar kalınlığı (pencere girintisi) yoktur. Pencere duvar yüzeyindeki bir dikdörtgendir.

## Kaynaklar
Yalnız yöntem kullanıldı, veri ve kod kopyalanmadı.
- Cohen, M. F., Wallace, J. R. (1993) *Radiosity and Realistic Image Synthesis*.
- Howell, J. R., *A Catalog of Radiation Heat Transfer Configuration Factors*, C-11 ve C-14.
- Tregenza, P. R. (1987) Lighting Research & Technology 19(1); Reinhart, C. F., Walkenhorst, O. (2001) Energy and Buildings 33(7).
- CIE 171:2006 *Test Cases to Assess the Accuracy of Lighting Computer Programs* (yalnız kavram; veri dağıtılmaz).
- CIE 15 / ISO 15469:2004 gök tipleri (dl-sky üzerinden).
- Littlefair, P. J. (1988); BRE BR 209 (ortalama DF formül yapısı, dl-df üzerinden).
