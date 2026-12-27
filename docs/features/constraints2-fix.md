# Kısıtlar 2 — inceleme düzeltmeleri

<!-- geliştirici -->

Kod: `src/constraints.js` (SparseRank, seyrek Jacobian, seyrek LM adımı, AUTOCONSTRAIN denetimi, teşhis önbelleği, PlaneGCS boyut sınırı) · `src/gcs-adapter.js` (bellek taşması hatırlama) · `src/params.js` (yay açısı doğrulaması, INSUNITS tablosu) · `src/ext/constraints2.js` (teşhis önbelleği kullanımı, değer girişi doğrulaması) · test `tests/constraints2-fix.test.js`.

Komutlar ve seçenekler değişmedi (AUTOCONSTRAIN / `AUTOCON` / `OTOKISIT`, PARAMETERS, `(setparam)`, GCSOLVER, GCDISTTOL, GCANGTOL). Değişen davranışlar aşağıdadır.

## 1. AUTOCONSTRAIN artık gereksiz kısıt eklemez
**Sorun:** her aday tam teşhisle sınanıyordu ama en çok 200 aday; bütçe bitince kalan adaylar **sınanmadan kabul** ediliyordu. Yapısal birleşim kümeleri bağlı ağlardaki dolaylı ilişkileri (ızgarada karşı kenar eşitliği) yakalamadığından 3×3 ızgarada 75 kısıttan 14'ü, 10×10'da 758'den 200'ü gereksizdi. Bütçeyi büyütmek çözüm değildi (84 çizgide 173 s).

**Çözüm (bütçe yok, her aday sınanır):**
1. **Seyrek artımlı rank (SparseRank).** Seçimdeki nesnelerin parametreleri tek sütun uzayına dizilir (çizgi 4, daire 3, yay 5, polyline 2·köşe, nokta/blok 2). Mevcut kısıtların Jacobian satırları tabana eklenir; her adayın satırları (merkezi fark, yalnız adayın nesneleri) tabana göre indirgenir.
   - İndirgeme: pivot satırları oluşturma sırasıyla tutulur; satır *k* kendinden önceki pivot sütunlarında sıfırdır, bu yüzden yeni satır artan pivot sırasıyla (ikili yığın) tek geçişte indirgenir. Satır en büyük öğesine göre 1'e ölçeklenir; pivot, indirgenmiş satırın en büyük öğesidir (kısmi pivotlama).
   - `rho` = indirgenmiş satırın en büyük öğesi. `rho ≤ 10⁻⁷` → satır bağımlı.
2. Adayın **bütün** satırları bağımlıysa ilişki zaten gerekiyordur: aday eklenmez ama yapısal kümelere (çakışık noktalar, yön sınıfı, eşitlik sınıfı, diklik) işlenir. Böylece aynı sınıftaki sonraki adaylar hiç sınanmaz.
3. **Belirsiz bölge.** Geometri yalnız tolerans içinde sağlandığından doğrusallaştırma çözüm noktasında yapılmaz. Gerçekte bağımlı bir satır sapma düzeyinde küçük bir `rho` gösterebilir. Bu bölgedeki satır (`10⁻⁷ < rho ≤ 0,1`) bağımsız sayılır ama **tabana katılmaz**. Katılsaydı sapmadan doğan sahte yönler, sonraki gerçekten bağımsız adayları (yatay, dik) "gereksiz" gösterirdi. Bu durum sapmalı ızgara testinde gözlendi ve düzeltildi.
4. **Son denetim.** Kabul edilen kümenin bileşenleri tam teşhisle (`diagnose` → gerekirse önce çözüm noktasına gidilir) sınanır. Gereksiz ya da çelişkili çıkan adaylar listeden çıkarılır (en çok 3 geçiş). Sayısal teşhis kısıtları sırayla tabana eklediğinden, gereksiz işaretlenenleri çıkarmak kalanların bağımsızlığını korur.

Sonuçlar (incelemedeki senaryo; satır: `L(c·100, r·100, c·100+100, r·100)`, sütun: `L(c·100, r·100, c·100, r·100+100)`):

| Izgara | İlk sürüm (varsayılan) | Düzeltme |
|---|---|---|
| 3×3 (24 çizgi) | 75 kısıt, 14 gereksiz | 61 kısıt, 0 gereksiz, SD 3 (öteleme 2 + ölçek 1) |
| 5×5 (60 çizgi) | 203 kısıt, 50 gereksiz | 153 kısıt, 0 gereksiz |
| 10×10 (220 çizgi) | 758 kısıt, 200 gereksiz | 558 kısıt, 0 gereksiz, ~0,1–0,2 s |

`opts.checks` artık kullanılmaz (verilirse yok sayılır). `opts.accept` (dışarıdan kabul işlevi) eskisi gibi çalışır; verildiğinde rank denetimi ve son denetim yapılmaz.

## 2. Büyük kısıt ağlarında başarım
**Sorun:** birkaç yüz çizgilik bileşende PlaneGCS `Aborted(OOM)` ile düşüyordu ve 4 çözüm denemesinin hepsi aynı hatayı veriyordu. Ardından yoğun m×m Levenberg–Marquardt adımı çalışıyordu. Teşhis yoğun Gram–Schmidt ile ~O(m²n) sürüyordu ve her belge değişikliğinde, ilgisiz düzenlemede bile yeniden yapılıyordu. Sonuç: her düzenlemede saniyelerce donma.

**Çözüm:**
- **Seyrek teşhis.** `numericDiag` Jacobian'ı seyrek kurar (her parametre için yalnız o nesneye başvuran kısıtlar). Rank SparseRank ile bulunur. Bağlı ağlarda (zincir, ızgara) doldurma sınırlı kaldığından maliyet pratikte ~O(m · doldurma) olur. Sınıflandırma (bağımlı → çözülebiliyorsa gereksiz, değilse çelişkili; DOF = parametre − rank) değişmedi.
- **PlaneGCS boyut sınırı.** 200 parametreden büyük bileşen PlaneGCS'e verilmez (`gcsParamLimit()`; ≈ 50 çizgi). Ölçüm: PlaneGCS DogLeg süresi kabaca kübik büyüyor (sapmalı ızgarada deneme başına 40 çizgi 70 ms, 60 çizgi 230 ms, 84 çizgi 600 ms). Seyrek yedek çözücü aynı ağı 12–40 ms'de çözüyor. Sınırın altında davranış aynıdır (dayanak/kilit denemeleri, DogLeg → LM).
- **Bellek taşması hatırlama.** `solveSketch` bir taslakta OOM görürse o ilkel sayısını hatırlar (`gcsSizeLimit()`). O boyut ve üstü bir daha denenmez, `{ok:false, oom:true}` hemen döner. `solve` OOM'da kalan denemeleri atlayıp doğrudan yedek çözücüye geçer.
- **Seyrek Levenberg–Marquardt adımı** (`refineNumeric`): Δ = Jᵀ(J·Jᵀ + λD)⁻¹(−r), D = 1 + diag(J·Jᵀ). Bu, en az normlu Newton adımıdır; SolveSpace `src/system.cpp` fikrinden yararlanıldı (GPL-3.0-or-later, kod alınmadı).
  - m ≤ 200 satırda eskisi gibi yoğun Gauss eleme kullanılır.
  - Daha büyük sistemde J·Jᵀ hiç kurulmaz: Jacobi ön koşullu eşlenik gradyan, `J·(Jᵀ·y)` çarpımlarıyla çalışır.
  - Önce SparseRank (tolerans 10⁻³) ile doğrusal bağımlı ve neredeyse bağımlı satırlar atılır (kısmen gereksiz kısıtlar). Tekil ya da kötü koşullu J·Jᵀ eşlenik gradyanı çok yavaşlatıyordu. Atılan satırlar kalanlarca (yaklaşık) gerektirilir. Dış döngü her adımı tam artıkla sınadığından yakınsama güvencesi korunur.
- **Bileşen teşhis önbelleği.** `diagnose(ents, cons, {cache})` ve `diagnoseDoc(doc, extra, {cache})` sonucu bileşen başına saklar.
  - Anahtar: motor + kilitli nesneler + kısıtlar (sırasıyla) + nesne geometrisi (JSON imzası).
  - Sonuç kısıt **sırası** olarak saklanır ve yeni kısıt nesnelerine eşlenir.
  - Kısıt durumu gösterimi (`diagFor`) önbelleği belge başına tutar: ilgisiz bir düzenleme yalnız imza karşılaştırması kadar sürer.
  - PlaneGCS teşhisi yalnız sayısal teşhis yapılamadığında ya da sistem çözülemediğinde çağrılır; başka durumda sonucu zaten kullanılmıyordu.

Ölçümler (Node 24, aynı makine; ilk sürüm → düzeltme):

| Senaryo | İlk sürüm | Düzeltme |
|---|---|---|
| 10×10 ızgara: diagnoseDoc | ~1,0 s + Aborted(OOM) | ~10 ms |
| 10×10 ızgara: bir çizgiyi taşı (PlaneGCS açık) | 5,0 s (4× OOM) | ~0,45 s (OOM bir kez) |
| 10×10 ızgara: bir çizgiyi taşı (GCSOLVER=0) | 5,1 s | ~0,45 s |
| 500 paralel çizgi (PAR zinciri): teşhis | ~2 s | ~15 ms; ilgisiz değişiklikte önbellek |
| 84 çizgilik ızgara AUTOCONSTRAIN (sınırsız denetim) | 173 s | ~0,16 s |

**Sınırlar.** Yedek çözücünün en az hareket davranışı PlaneGCS'in dayanak/kilit denemelerinden farklı olabilir. Büyük bileşende taşınan nesnenin dışındaki nesneler de az miktarda kayabilir. Bileşen 10⁸ (kısıt × parametre) boyutunu aşarsa sayısal teşhis yapılmaz.

## 3. Yay açısı (ANG) değeri doğrulaması
`validDimValue(type, v, c)` kısıtın biçimini de gözetir.
- **Tek nesneli ANG (yayın içerdiği açı):** `0 < v < 360` olmalıdır (`validConstraint` ile aynı aralık).
- **İki çizgi arası ANG:** `−360 < v < 360` olmalıdır.
- **Biçim bilinmiyorsa:** eski aralık geçerlidir.

PARAMETERS diyaloğu, LISP `(setparam)` ve etkileşimli değer girişi (`parseValueInput`) bu aralığın dışındaki değeri "yay açısı 0 ile 360 arasında olmalı" iletisiyle reddeder. Önceden değer kabul ediliyor, kısıt sessizce geçersiz (gri, "broken") kalıyordu.

## 4. INSUNITS → mm tablosu (birim sonekli formüller)
AutoCAD DXF başvurusundaki HEADER `$INSUNITS` kodlarının tamamı tanımlıdır:

| Kodlar | Birimler |
|---|---|
| 0–10 | birimsiz (mm kabul edilir), inç, fit, mil, mm, cm, m, km, mikroinç, mil (thou), yarda |
| 11–14 | ångström (1e-7 mm), nanometre (1e-6), mikron, desimetre |
| 15–17 | dekametre (1e4), hektometre (1e5), gigametre (1e12) |
| 18–20 | astronomi birimi, ışık yılı, parsek |
| 21–24 | ABD ölçme fiti / inçi / yardası / mili |

Kaynaklar ve varsayımlar:
- AU = 149 597 870 700 m (IAU 2012 Karar B2).
- Işık yılı = 9 460 730 472 580 800 m (Jülyen yılı × c).
- Parsek = 648000/π AU (IAU 2015 Karar B2).
- ABD ölçme fiti = 1200/3937 m.
- Bilinmeyen kod mm kabul edilir.

Örnek: INSUNITS = 15 (dekametre) çiziminde `w = 10mm` artık 0,001 olur; önceki sürümde 10 oluyordu.

## Testler
`tests/constraints2-fix.test.js` şunları sınar:
- 3×3 ızgara (her iki motor; 61 kısıt, 0 gereksiz, SD 3).
- Eski `checks` bütçesinin etkisizliği.
- Sapmalı ızgara (yatay ve dik bulunur).
- 5×5 ızgara.
- 10×10 ızgara (süre sınırları ve yedek çözücü kullanımı).
- 500 paralel çizgi (önbellek isabeti).
- Önbellekten gelen sonucun yeni kısıt nesnelerine eşlenmesi.
- SparseRank ile yoğun rankın eşitliği ve belirsiz bölge.
- OOM hatırlama ve parametre sınırı.
- Yay ANG doğrulaması.
- INSUNITS 11–24.
