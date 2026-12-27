# Radyozite — dolaylı bileşen (RADYOZITE) — Dalga 2d-L9, Aşama A

Oda modellerinde (`ODA`, `src/light/room.js`) yansımalardan gelen **dolaylı aydınlık düzeyini** hesaplar: yüzeyler yamalara
bölünür, yamalardaki doğrudan aydınlık düzeyi armatürlerden (`src/light/illum.js`) bulunur, ışık Lambert yüzeyler arasında
**ilerlemeli iyileştirme** (progressive refinement) radyozitesiyle dağıtılır ve hesap noktalarında **final gather** ile
toplanır. Sonuç hesap yüzeylerinde `Etoplam = Edir + Eind` olarak kullanılır; tavan / duvar aydınlık düzeyleri, kullanım
faktörü (UF) ve UGR arka plan parıltısı bu çözümün yan ürünüdür.

- <!-- geliştirici -->Saf hesap: `src/light/radiosity.js` (DOM, three.js ve dış bağımlılık yok; kendi BVH'si)<!-- /geliştirici -->
- <!-- geliştirici -->İşçi: `src/light/radiosity.worker.js` (Web Worker; yoksa aynı kod ana iş parçacığında zaman dilimli çalışır)<!-- /geliştirici -->
- Arayüz: `src/ext/radiosity.js` (komut, kancalar, rapor, `.vcad` saklama)
- Testler: `tests/radiosity.test.js` (analitik), `tests/radiosity-room.test.js` (oda, UF, hesap yüzeyleri, gruplar),
  `tests/radiosity-worker.test.js` (işçi protokolü, iptal, yedek), `tests/radiosity-ext.test.js` (komut, kancalar, saklama)

## Komutlar

| Komut (takma adlar) | İşlev |
|---|---|
| `RADYOZITE` (`RADYOZİTE`, `RADIOSITY`, `DOLAYLI`, `DOLAYLIBILESEN`) | Seçili (yoksa tüm) odaları çözer. Diyalog: yama kenarı (0 = otomatik), durma ölçütü ε, final gather ışın sayısı, kontrol grupları ayrı çözülsün mü, oda listesi; ilerleme çubuğu ve **İptal**. Sonuç tablosu: oda başına yama sayısı, grup sayısı, atış sayısı, tavan / duvar / döşeme için `Edir + Eind = E`, radyozite UF'si (MF = 1) ve karşılaştırma için `ODAUF` yaklaşığı, bayatlık durumu. **Çizime yaz**: oda başına özet MTEXT (E-AYD-HESAP). **Hesap yüzeylerine uygula**: `YUZEYHESAP`'ı "Dolaylı bileşen" seçeneği açık olarak çalıştırır. |
| `YUZEYHESAP` — "Dolaylı bileşen" seçeneği | Seçiliyse her hesap yüzeyi noktasında geçerli radyozite çözümünden final gather yapılır ve doğrudan değere eklenir; istatistikler (Em, Emin, Uo, g2, L) toplam üzerinden, sonuç kaydında `engine: 'radiosity'`. Geçerli çözüm yoksa uyarı verilir ve yalnız doğrudan bileşen hesaplanır (seçenek kapalıyken davranış eskisiyle aynıdır). |

Menü: "Radyozite — dolaylı bileşen (oda yüzeyleri, UF, hesap yüzeyleri)…".

Bakım faktörü `YUZEYHESAP` (yoksa `FOTOMETRİ`) ayarından alınır. Çözüm, armatürlerin akı çarpanları aynı oranda
değişirse (ör. MF değişikliği) doğrusal olarak ölçeklenir; armatür taşınır / eklenir / silinir / tipi değişir ya da oda
(geometri, ρ, açıklık, engel) değişirse **bayat** sayılır ve kullanılmaz (yeniden `RADYOZITE`).

Odaya ait armatürler: plan halkasının içinde **ya da kenar çizgisi üzerinde** olanlar (`inRoomPlan`; duvar çizgisine konan
duvar armatürü çözüme girer). Çözüm ve bayatlık imzası aynı ölçütü kullanır. `.vcad`'den yüklenen çözüm, oda o an farklıysa
(ör. düzenlenip geri alınacaksa) silinmez: bekletilir, oda eski hâline dönünce bağlanır ve kaydedilirken korunur.

## Model

<!-- geliştirici -->Birimler metre; yamalar `room.js toPatches(room, maxSize)` çıktısıdır: döşeme (yukarı), tavan (aşağı), duvar parçaları
(içe), açıklıklar (içe; kendi ρ'sı, geçen ışık kaybolur), engel yüzeyleri (üst, yanlar, havadakinin altı).<!-- /geliştirici --> Yama kenarı
otomatikte `min(0,25 m, d/20)` (d: odanın en büyük boyutu), toplam yama sayısı ~2500'ü aşmayacak biçimde büyütülür.

Yama *i*: alan `A_i`, yansıtma `ρ_i`, doğrudan aydınlık düzeyi `E_dir,i`, çıkış yoğunluğu (exitance) `M_i` [lm/m²],
parıltı `L_i = M_i / π` [cd/m²]:

```text
M_i = ρ_i · (E_dir,i + E_ind,i)          E_ind,i = Σ_j F_ij · M_j · A_j / A_i  (= Σ_j F_ji · M_j)
A_i · F_ij = A_j · F_ji                   (karşılıklılık)       Σ_j F_ij = 1  (kapalı odada kapalılık kuralı)
```

`F_ij`: *i*'den çıkan akının *j*'ye ulaşan kesri (biçim çarpanı). Bağıntılar ilk ilkelerden (Lambert yayıcı, enerji
korunumu) türetilmiştir; standart metni kopyalanmamıştır.

### Doğrudan bileşen (yamalarda)

<!-- geliştirici -->`illum.js` 3B nokta kaynak çekirdeği: `E = k · I(C, γ) · max(0, ŵ·n̂) / d²` (alan kaynak alt bölümlemesi dahil).<!-- /geliştirici --> Nokta yama
merkezinden 1 mm içeride, normal yama normalidir; armatüre `3 · √A` yakınındaki yamalarda 3×3 alt noktanın ortalaması alınır
(karar armatür başına verilir, böylece grup ayrıştırması tam doğrusal kalır). <!-- geliştirici -->Görünürlük `room.js occluder(room)` ile
(engel prizmaları, içbükey odada duvarlar).<!-- /geliştirici -->

### Biçim çarpanları

1. **Analitik (Aşama A, kutu oda).** İki dikdörtgen yama paralel ve karşılıklı ya da dik ve kenarları ortak eksenlere
   hizalıysa köşe toplamı bağıntısı kullanılır (Howell katalogu C-11 / C-14'ün ötelenmiş genel biçimi; Gross ve diğ. 1981,
   Ehlert ve Smith 1993):

   ```text
   F_12 = 1/A_1 · Σ_{i,j,k,l ∈ {1,2}} (−1)^(i+j+k+l) · G
   paralel (aralık z):  G(x, y) = 1/(2π)·[ x·√(y²+z²)·atan(x/√(y²+z²)) + y·√(x²+z²)·atan(y/√(x²+z²)) − z²/2·ln(x²+y²+z²) ]
                         x = ξ_k − x_i,  y = η_l − y_j
   dik (ortak eksen y): G = 1/(2π)·[ (y−η)·r·atan((y−η)/r) − ¼·(r² − (y−η)²)·ln(r² + (y−η)²) ],  r² = x² + ξ²
                         x: 1. yamanın kesişim doğrusuna uzaklığı, ξ: 2. yamanınki, η: 2. yamanın doğru boyunca konumu
   ```

   Eksen hizalı dikdörtgen odada tüm çiftler bu yoldan çözülür (testte satır toplamları 1 ± 1e-6).
2. **Genel (döndürülmüş / çokgen oda, eğik kesimler).** Alıcı noktadan çokgene nokta–çokgen biçim çarpanı (Lambert kontur
   integrali): `F_dA→A = 1/(2π) · Σ_k θ_k · n̂·(R_k × R_k+1)/|R_k × R_k+1|`; çokgen önce alıcının ön yarım uzayına kırpılır.
   Yakın yamalarda alıcının 3×3 (çokgende merkez + yarım köşe) alt noktalarında ortalanır.
3. **Görünürlük.** Engel ya da içbükey oda varsa iki yamanın alt noktaları arasındaki 4 ışının engellenmeyen kesri (engel
   prizmaları ve içbükey odada duvarlar üçgenlenir; kendi BVH'miz — en uzun eksende ortanca bölmeli AABB ağacı — ve
   Möller–Trumbore ışın–üçgen testi).
4. **Kapalılık ölçeklemesi.** Oda kapalı bir kabuk olduğundan her satır `Σ_j F_ij = 1` olacak biçimde ölçeklenir (seçenek
   `enclosure`); enerji korunumu yuvarlama düzeyinde sağlanır. Ölçeklemeden önceki satır toplamları kalite göstergesi olarak
   `stats.closure` (en küçük / en büyük / ortalama) içinde raporlanır (genel yöntemde tipik 0,97–1,03).
   Satırlar karşılıklılıkla birbirinden tamamlanır ve bellek sınırı içinde (8 milyon Float32) önbelleğe alınır.

### İlerlemeli iyileştirme (Cohen, Chen, Wallace, Greenberg 1988)

```text
başlangıç: ΔM_i = M_i = ρ_i · E_dir,i
döngü: i = argmax A_i · Σ_g ΔM_ig   (en çok ateşlenmemiş akı)
       her j:  ΔE_j = ΔM_i · A_i · F_ij / A_j,  E_ind,j += ΔE_j,  M_j += ρ_j·ΔE_j,  ΔM_j += ρ_j·ΔE_j
       ΔM_i = 0
dur:   Σ A·ΔM < ε · Σ A·ρ·E_dir   (varsayılan ε = 0,001 → %0,1)   ya da 40·N + 100 atış
```

Kalan ateşlenmemiş akı **ortam terimiyle** dağıtılır: `E_amb = Σ A·ΔM / (A_top · (1 − ρ̄))`, `ρ̄` alan ağırlıklı ortalama
yansıtma. Kontrol grupları aynı biçim çarpanı satırlarıyla birlikte (vektör olarak) çözülür; sahne sonucu doğrusal
toplamdır `E = Σ_g k_g · E_g` (`patchValues(sol, {grup: k})`, `evalSurfaceRadiosity(..., {levels})`). Varsayılan grup
armatürün `_lgrp` grubu (SAHNEGRUP), yoksa PANO / DEVRE öznitelikleri, yoksa "Devresiz"dir (bağlantı grafiğinden çıkarılan
devreler Aşama A'da kullanılmaz).

### Final gather (hesap noktalarında)

Nokta *p*, yüzey normali *n*: kosinüs ağırlıklı, katmanlı (stratified) yarım küre örneklemesi; her ışın BVH'de (yama
üçgenleri) en yakın yamaya çarpar, arka yüz çarpması 0 sayılır:

```text
E_ind(p) = π · ortalama(L) = ortalama(M_çarpılan)
```

<!-- geliştirici -->Diğer ölçü türlerinde (Ez, Esz, Ehs, E_göz) tüm küre düzgün örneklenir: `E = 4π · ortalama(L · f(ω))`; `f` illum.js nokta
kaynak çarpanıyla aynıdır (Ez: `sin ε / π`, Esz: `sin ε · (1 + cos α) / π`, Ehs: `(1 + cos ε) / 4`).<!-- /geliştirici --> Düzgün alanda tüm ölçü
türleri `π·L` verir (testte doğrulanır). Örnekleme tohumludur (aynı nokta → aynı sonuç). `method: 'exact'` normal türü
ölçülerde `Σ_j M_j · F_p→j` (nokta–çokgen, görünürlükle) toplamını kullanır.

### UF (kullanım faktörü) — yan ürün

`utilisationFromRadiosity(room, sol, sahne, {lampFlux})`: çalışma düzleminin tamamında (kenar bandı yok, 0,25 m ızgara)
`UF = Ē_wp · A / Φ_lamba`. `RADYOZITE` tablosu MF = 1'e indirgenmiş değeri ve `ODAUF` yaklaşığını yan yana verir.

<!-- geliştirici -->

## Kancalar (ext-api)

| Kanca | Yön | Açıklama |
|---|---|---|
| `registerIndirectSource(fn)` / `indirectFor(ctx)` | **yeni** (`// ---- d2v/radiosity ----`) | `YUZEYHESAP` dolaylı bileşen kaynağı: `ctx = {doc, surface, grid, measure, scene}` → `{values: Float64Array, engine}` |
| `registerUgrBackground` | mevcut | `UGRNOKTA` arka planı: gözde dört yatay bakış yönünde düşey düzlem dolaylı aydınlık düzeyinin ortalaması, `Lb = E_ind / π` |
| `registerLightReportPart` | mevcut | `AYDRAPOR`: motor yalnız rapordaki tüm `YUZEYHESAP` sonuçları `engine: 'radiosity'` ise "dolaylı bileşen dahil" (çözümün varlığı yetmez); karışık durumda doğrudan motor notu kalır ve dolaylı bileşenli yüzeyler kabullerde sayılır; oda başına özet satırı |
| `registerReportSection` | mevcut | Proje raporu: oda yüzeyi tablosu (A, ρ, Edir, Eind, E, L) |
| `registerNativeHook('radiosity')` | mevcut | `.vcad` saklama |
| `getRooms` | mevcut | Oda modelleri (ODA) |

<!-- /geliştirici -->

## Saklama

- `.vcad` `docExt.radiosity.list[]`: oda başına `{v, roomId, patchSize, N, G, groups, Edir, Eind, M, stats, opts, roomFp,
  sig, at, MF}`; diziler Float32 + deflate + base64 (`scenes.js encodeF32`). Yama geometrisi saklanmaz: yüklemede odadan
  (aynı yama boyutuyla) yeniden üretilir; oda parmak izi ya da yama sayısı tutmazsa çözüm yüklenmez.
- Ayarlar `extData('radiosity').params`: `maxSize`, `eps`, `rays`, `groups`, `textH`.
- DXF: "Çizime yaz" özet MTEXT'leri ve `YUZEYHESAP` sonuç yazıları normal çizim nesneleri olarak DXF'e gider; çözümün kendisi
  DXF'e yazılmaz.

## İşçi protokolü

```text
istemci → işçi  {id, cmd:'solve', room, groups:[{id, name, scene (serializeScene)}], opts}  |  {id, cmd:'cancel'}
işçi → istemci  {id, type:'progress', phase:'direct'|'shoot', shots, unshot, rows, group, groups}
                {id, type:'done', result}   (tipli diziler aktarılır)  |  {id, type:'error', error:{name, message}}
```

`createRadiositySolver({worker, WorkerImpl})` → `solve(room, groups, opts, {onProgress})` → `{promise, cancel()}`. İşçi
kurulamazsa ya da çökerse iş ana iş parçacığında zaman dilimli (40 ms) yedekle yeniden çalışır; iptal `AbortError` verir.

## Doğrulama

| Test | Referans | Sonuç / tolerans |
|---|---|---|
| Eşit paralel dikdörtgenler, birim küp karşı yüzler | Howell C-11 kapalı biçimi, <!-- geliştirici -->`glare.js boxFormFactors`<!-- /geliştirici --> | 1e-9 bağıl; küp 0,1998 |
| Ortak kenarlı dik dikdörtgenler, birim küp komşu yüzler | Howell C-14 kapalı biçimi | 1e-9 bağıl; küp 0,2000; 1 + 4 yüz toplamı 1 |
| Ötelenmiş paralel / dik dikdörtgenler | nokta–çokgen sayısal integrali (120×120) | %1 (ölçülen < %0,01); toplamsallık, karşılıklılık |
| Nokta–çokgen biçim çarpanı | köşe dikdörtgen kapalı biçimi, sonsuz düzlem → 1 | 1e-9 / 1e-3 |
| BVH | kaba kuvvet ışın–üçgen | aynı çarpma |
| Kutu odada satır toplamları | kapalılık kuralı | 1 ± 1e-6 |
| İlerlemeli çözüm | doğrusal sistemin Jacobi çözümü (ε = 1e-7) | 1e-4 |
| Kapalı boşluk, düzgün `E_dir` | integral küre: `E_ind = ρ·E/(1 − ρ)` her yamada (ρ = 0,2 / 0,5 / 0,8) | %0,2 |
| Kapalı boşluk, düzgün olmayan `E_dir` | alan ortalaması `E_ind = Φ·ρ/(A·(1 − ρ))`, emilen = gelen | 1e-6 |
| Armatürlü kapalı kutu (izotrop 1000 cd) | `Σ A·E_dir ≈ 4π·I`; ortalama `E_ind` integral küre bağıntısı | %1,5 (yama merkezi örneklemesi) / 1e-5 |
| Final gather | düzgün alanda E = M (Eh, Eh↓, Ez); kesin toplamla karşılaştırma | 1e-3 / %3 (Ez, 1024 ışın) / %2 |
| Kutu oda UF | `ODAUF` yaklaşığı (`room.js utilisationFactor`, üç yüzeyli karşılıklı yansıma) ve lümen yöntemi (`lighting.js lumenCalc`) | **%3** (ölçülen %0,3 içinde); lümen Ē = radyozite Ē_wp |
| Döndürülmüş oda | aynı odanın eksen hizalı çözümü | %3 |
| İçbükey (L) oda, masa engeli | enerji korunumu; masa altı `E_dir = 0`, `E_ind > 0` | 1e-6 |
| Kontrol grupları | tek grup çözümü = grupların toplamı; sahne düzeyleri | 5e-4 / 1e-9 |

Hız (Node, tek iş parçacığı, tipik dizüstü): 6 × 4 × 3 m kutu oda, 0,25 m yama (1728 yama) ≈ 0,7–0,8 s; 0,5 m yamalı
döndürülmüş / engelli odalar 0,05–0,2 s.

<!-- geliştirici -->

### CIE 171:2006 test durumları (plan)

CIE 171:2006 ("Test cases to assess the accuracy of lighting computer programs") nokta kaynak, alan kaynak ve karşılıklı
yansıma için analitik çözümlü sahneler tanımlar. **CIE metni, tabloları ve sayısal sonuçları bu depoya kopyalanmaz**;
kullanıcı lisanslı nüshasından aşağıdaki türde sahneleri kendi kurduğumuz geometrilerle tekrar eder ve sonuçları
`docs/features/lightcalc-validation.md`'ye (ileride) yazar. Durum numaraları ve tanımları belgeden doğrulanmalıdır; Ashdown'un
yayımladığı errata listesi dikkate alınmalıdır.

1. Nokta kaynaktan yatay / düşey / eğik düzlemlerde doğrudan aydınlık düzeyi (illum.js; mevcut testler).
2. Dikdörtgen alan kaynaktan (Lambert) paralel ve dik düzlemlerde aydınlık düzeyi — `ffParallel` / `ffPerpendicular` ve
   nokta–çokgen biçim çarpanıyla analitik karşılaştırma.
3. Kapalı, boş, düzgün yansıtmalı kutuda karşılıklı yansıma — integral küre bağıntısı (bu birimde %0,2 içinde).
4. Yansıtmaları farklı yüzeyli kutuda karşılıklı yansıma — ilerlemeli çözüm ↔ doğrusal sistem çözümü (bu birimde 1e-4).
5. Engel / gölge içeren sahneler — Aşama B (BVH ile genel ışın atışı) kapsamında genişletilecek.

Bağımsız karşılaştırma için Radiance `rtrace -I` yalnız geliştirici ortamında kullanılabilir (ürüne girmez).

<!-- /geliştirici -->

## Kabuller ve sınırlar

- Yüzeyler tam yayıcıdır (Lambert); aynasal yansıma, saydam / yarı saydam malzeme, renk ve gün ışığı yoktur. Açıklıklardan
  geçen ışık (τ) kaybolur; açıklığın kendi ρ'su yansır.
- Yama içinde E sabit kabul edilir (sabit elemanlı radyozite); yama kenarı küçüldükçe çözüm yakınsar. Uyarlamalı bölme
  (gradyana göre) ve hiyerarşik radyozite (Hanrahan 1991) Aşama B'dedir.
- Yamalardaki doğrudan aydınlık düzeyi merkezde (yakın armatürde 3×3 alt noktada) örneklenir; armatürlü kutu testinde toplam
  doğrudan akı hatası < %1,5'tir.
- Final gather Monte Carlo'dur: 256 ışında tipik ±%2 gürültü; `rays` artırılabilir ya da `method: 'exact'` kullanılabilir.
- Analitik biçim çarpanları yalnız eksen hizalı dikdörtgen çiftlerinde; diğer durumlar nokta–çokgen ve ışın örneklemeli
  görünürlükle (yaklaşık) çözülür, kapalılık ölçeklemesi enerjiyi korur.
- Oda modeli tek katlı prizmadır (eğik tavan yok); engeller yükseltilmiş plan çokgenleridir (`room.js`).
- Kontrol grubu çözümlemesi Aşama A'da armatür eklemesinin `_lgrp` grubu ve PANO / DEVRE özniteliklerinden yapılır.
- UGR (CIE 117) doğrusal değildir; sahne başına `UGRNOKTA` ile yeniden hesaplanmalıdır.
- EN 12464-1 duvar / tavan aydınlık düzeyi gereksinimleri (2011 baskısı §4.3'te duvar Em ≥ 50 lx, tavan Em ≥ 30 lx; 2021
  baskısında etkinlik tablolarında) kullanıcının lisanslı nüshasıyla doğrulanmalıdır; bu birim yalnız değerleri hesaplar.

## Kaynaklar

- M. F. Cohen, S. E. Chen, J. R. Wallace, D. P. Greenberg, "A progressive refinement approach to fast radiosity image
  generation", SIGGRAPH 1988 (ilerlemeli iyileştirme, ortam terimi).
- J. R. Howell, *A Catalog of Radiation Heat Transfer Configuration Factors* (C-11 paralel, C-14 dik dikdörtgenler).
- J. R. Ehlert, T. F. Smith, "View factors for perpendicular and parallel rectangular plates", J. Thermophysics and Heat
  Transfer 7(1), 1993; U. Gross ve diğ., 1981 (köşe toplamı bağıntıları).
- D. R. Baum, H. E. Rushmeier, J. M. Winget, "Improving radiosity solutions through the use of analytically determined
  form-factors", SIGGRAPH 1989 (nokta–çokgen biçim çarpanı).
- T. Möller, B. Trumbore, "Fast, minimum storage ray/triangle intersection", 1997.
- CIE 171:2006 (test durumları — yalnız atıf; içerik kopyalanmadı). Araştırma belgesi:
  `docs/arastirma/2026-11-30-dialux-relux-entegrasyonu.md` §2, §6.3, §6.4, §7.1 (L9).
