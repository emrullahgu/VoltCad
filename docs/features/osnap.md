# Nesne yakalama (OSNAP) türleri ve tutamaç mod döngüsü

**Dosyalar:** `src/snaps.js` (saf geometri: dik, teğet, en yakın, görünür kesişim, uzantı, paralel, ortak teğet, ertelenmiş çözüm, işaret çizimi), `src/gripedit.js` (tutamaç mod matrisleri, sona eklendi), `src/ext/osnap.js` (arayüz ve kayıtlar), `tests/snaps.test.js`. Çekirdekte küçük kancalar: `editor.js` (`snapFilter`, `snapExtra`, `snapOverride`, `drawSnapGlyph`, `inputHook`, `onGripClick`), `lisp.js` (`OSMODE` sistem değişkeni gerçek maskeyi okur/yazar), `cmdengine.js` (betikte `OSNAP END,MID,PER`).

## Ne yapar
Önceden yalnız uç, orta, merkez, çeyrek, kesişim, ekleme ve düğüm yakalaması vardı. Şimdi AutoCAD'deki eksik türler de var:

| Tür | Kısaltma | Türkçe sözcük | İşaret | Davranış |
|---|---|---|---|---|
| Dik | `PER` | `DIK` | ⊥ köşe | Son noktadan doğruya/yaya/daireye/elipse dik ayak. Doğruda ayak uzantıda da olabilir. |
| Teğet | `TAN` | `TEGET` | çember + üst çizgi | Son noktadan daire/yay/elipse teğet temas noktası (imlece yakın olan). |
| En yakın | `NEA` | `YAKIN` | kum saati | İmlecin altındaki nesnede en yakın nokta. En düşük önceliklidir. |
| Görünür kesişim | `APP`, `APPINT` | `GKES` | kare içinde X | Doğrular sonsuz, yaylar tam daire sayılarak kesişim (uzatılmış kesişim). |
| Uzantı | `EXT` | `UZANTI` | artı + halka | Uç noktada kısa süre (≈0,3 sn) bekleyin, sonra uzantı doğrultusunda ilerleyin. İki edinilmiş uzantının kesişimi de yakalanır. |
| Paralel | `PAR` | `PARALEL` | // | Bir doğrunun üzerinde kısa süre bekleyin, son noktadan ona paralel ilerleyin. |
| İki nokta ortası | `M2P`, `MTP` | `IKIORTA` | — | Tek seferlik: iki nokta sorar, ortasını verir. |
| Bazdan | `FROM` | `BAZDAN` | — | Tek seferlik: baz noktası sorar, sonra `@dx,dy` / `@L<açı` ötelemesiyle noktayı verir. |

Var olan türler de AutoCAD benzeri işaret ve küçük bir ipucu etiketiyle (sol altta) gösterilir. Durum çubuğu yeni türlerin adını da yazar.

### Sürekli yakalama ve ayarlar
- **F3** ve üst çubuktaki **OSNAP** düğmesi eskisi gibi yakalamayı açıp kapatır.
- **OSNAP** düğmesine sağ tık, `OSNAP` / `OS` / `DSETTINGS` / `DS` / `SE` / `DDOSNAP` / `NESNEYAKALAMA` / `YAKALAMA` komutu veya **Araçlar ▾ → Nesne yakalama ayarları** pencereyi açar. Pencerede her tür için onay kutusu (işaretiyle birlikte), "Tümünü seç / Tümünü temizle / Varsayılan" düğmeleri ve OSNAP aç/kapa kutusu vardır.
- `-OSNAP` (`-OS`, `-YAKALAMA`): komut satırından tür listesi, örneğin `END,MID,INT,PER` ya da `NONE` (kapatır).
- Varsayılan sürekli türler AutoCAD ile aynıdır: uç, merkez, kesişim, uzantı (OSMODE 4133). Seçim tarayıcıda (`voltcad.osnap`) saklanır; kayıtlı seçimi olan kullanıcının seçimi korunur.
- LISP `(getvar "OSMODE")` gerçek maskeyi döndürür, F3 kapalıyken 16384 biti eklenir; `(setvar "OSMODE" n)` maskeyi ve aç/kapa durumunu ayarlar. Betikte `OSNAP END,MID,PER` sürekli türleri ayarlar.

### Tek seferlik geçersiz kılma
Bir komut nokta isterken:
- komut satırına `PER`, `TAN`, `NEA`, `APP`, `EXT`, `PAR`, `END`, `MID`, `CEN`, `NOD`, `QUA`, `INT`, `INS`, `M2P`/`MTP`, `FROM` ya da `NON`/`NONE` yazın (başa `_` konabilir; Türkçe sözcükler de geçer), veya
- **Shift + sağ tık** (ya da **Ctrl + sağ tık**) ile açılan yakalama menüsünden seçin.

Geçersiz kılma yalnız bir sonraki nokta için geçerlidir ve F3 kapalıyken de çalışır. Seçilen türde nokta bulunamazsa nokta reddedilir ("… noktası bulunamadı") ve geçersiz kılma düşer. Yazılan koordinatlar her zaman olduğu gibi kabul edilir. `NONE` bir sonraki noktada yakalamayı kapatır.

### Ertelenmiş dik / teğet (AutoCAD "deferred")
Henüz son nokta yokken (`ÇİZGİ`'nin ilk noktası gibi) `TAN` veya `PER` ile bir nesne seçilirse nokta ertelenir: ikinci nokta belirlenince ilk nokta yeniden hesaplanır ve önizleme canlı güncellenir.
- `TAN` + `TAN`: iki daire/yay arasındaki ortak teğet (dış veya iç; seçtiğiniz taraflara en yakın olan).
- `TAN` + `PER`: daireye teğet, doğruya dik çizgi. `PER` + `TAN`: doğruya dik, daireye teğet.
- `TAN`/`PER` + herhangi bir nokta: o noktadan teğet / dik.

### Tutamaç mod döngüsü
Seçili bir nesnenin tutamacına sürüklemeden **tıklayın**: tutamaç "sıcak" olur (kırmızı) ve komut satırı `** ESNET **` der. **Boşluk / Enter / sağ tık** sırayla **ESNET → TAŞI → DÖNDÜR → ÖLÇEKLE → AYNALA → ESNET** modlarına geçer. Modlar seçimdeki tüm (kilitsiz) nesnelere uygulanır; ESNET yalnız sıcak tutamağa.
- Seçenekler: `B` baz noktası (varsayılan sıcak tutamaç), `C`/`K` çoklu kopya (her tıklama bir kopya; Enter bitirir), `X` çıkış. Modu yazarak da seçebilirsiniz: `ST`, `MO`, `RO`, `SC`, `MI` (Türkçe `ESNET`, `TASI`, `DONDUR`, `OLCEKLE`, `AYNALA`).
- DÖNDÜR'de açı (derece), ÖLÇEKLE'de çarpan yazılabilir. Tıklayınca: döndürme açısı = baz→imleç doğrultusunun açısı; ölçek çarpanı = baz–imleç uzaklığı (AutoCAD tutamaç davranışı).
- Tutamacı sürüklemek eskisi gibi doğrudan esnetir; hepsi Ctrl+Z ile geri alınır.

## Algoritmalar ve bağıntılar
- **Dik ayak (doğru):** `F = A + ((Q−A)·d)·d`, `d = (B−A)/|B−A|`. **Daire/yay:** `F = C ± r·(Q−C)/|Q−C|` (yayda kapsam içindekiler).
- **Elipse dik / en yakın:** `P(t) = C + m·cos t + n·sin t`, `n = (−mᵧ, mₓ)·oran`; `f(t) = (P(t)−Q)·P'(t) = 0` kökleri 144 aralıkta işaret değişimi + ikiye bölme (60 adım) ile bulunur.
- **Teğet (daire):** `t = φ ± arccos(r/|Q−C|)`, `φ = atan2(Q−C)`; Q daire içindeyse teğet yoktur.
- **Teğet (elips):** `Q−C = u·m + v·n` ile birim çembere afin indirgeme (teğetlik afin dönüşümde korunur): `t = atan2(v,u) ± arccos(1/√(u²+v²))`.
- **Ortak teğet:** `n·(C₂−C₁) = r₁ − s·r₂` (`s = +1` dış, `−1` iç), `c = (r₁ − s·r₂)/d`, `n = (vₓc − k·h·vᵧ, vᵧc + k·h·vₓ)`, `h = √(1−c²)`, `k = ±1`; temas noktaları `C₁ + r₁n`, `C₂ + s·r₂n`. Yöntem QCAD `scripts/ShapeAlgorithms.js` `getTangents` (GPL-3.0-or-later) yaklaşımı izlenerek JavaScript'te baştan yazıldı; kod kopyalanmadı.
- **Görünür kesişim:** doğru–doğru (sonsuz), doğru–çember (ikinci derece denklem), çember–çember (`a = (r₁²−r₂²+d²)/2d`). İmlece tolerans içindeki kesişimler; `APP` geçersiz kılmasında ayrıca önce üzerinden geçilen nesneyle uzak kesişim (AutoCAD "uzatılmış görünür kesişim").
- **Uzantı:** doğru ucunda dış yönlü ışın `p + s·d` (`s > 0`), yayda yayın devamı olan çember parçası. İki doğrusal uzantının kesişimi `s = ((P₂−P₁)×d₂)/(d₁×d₂)`.
- **Öncelik:** imlece 0,6·tolerans içindeki nokta yakalamaları (uç, orta, kesişim…) dik/teğetten önce gelir; dik/teğet en yakından (0,92·tol), uzantıdan (0,8·tol) ve paralelden (0,85·tol) önce gelir. Tolerans 10 piksel.
- **Tutamaç matrisleri:** döndürme `T(b)·R(θ)·T(−b)`, ölçek `T(b)·S(f)·T(−b)`, ayna `R = [cos2a, sin2a; sin2a, −cos2a]` (eksen açısı `a`).

## Sınırlamalar
- Teğet ve tam dik hesabı LINE, XLINE, RAY, CIRCLE, ARC, ELLIPSE ve bulge'lı 2B polyline için kesindir. Blok (INSERT) içi geometri, spline, ölçü vb. için çizim parçaları (tessellate edilmiş doğrular) kullanılır: bunlarda NEA/PER/APP yaklaşık çalışır, TAN çalışmaz.
- Görünür kesişim elipsi kapsamaz; uzantı elips ve spline için yoktur. 3B (Z) görünür kesişim yoktur — tüm hesaplar XY düzlemindedir.
- Ertelenmiş dik/teğet yalnız tek seferlik geçersiz kılmayla başlar (sürekli modda son nokta yoksa PER/TAN önerilmez). Çözüm, noktayı aracın sakladığı diziyi yerinde güncelleyerek uygular; noktayı kopyalayan araçlarda ilk nokta seçilen yerde kalır. PER + PER çifti desteklenmez.
- Uzantı/paralel edinimi imleç uç noktada / doğru üzerinde ≈0,3 sn bekleyince olur; aynı uca yeniden beklemek edinimi kaldırır. Edinimler araç bitince silinir. AutoCAD'deki "Tab ile yakalama adayları arasında geçiş" yoktur.
- Tutamaç modlarında birden çok sıcak tutamaç (Shift+tıklama) ve "Referans (R)" / "Geri al (U)" seçenekleri yoktur; çoklu kopyada ESNET yalnız sıcak tutamağın nesnesini kopyalar. Sıcak tutamaçtan çıkmak için Esc seçimi de temizler.
- Ayarlar penceresindeki sıralama AutoCAD'deki kutu yerleşimiyle birebir aynı değildir; OSMODE bit değerleri aynıdır (END 1, MID 2, CEN 4, NOD 8, QUA 16, INT 32, INS 64, PER 128, TAN 256, NEA 512, APP 2048, EXT 4096, PAR 8192, kapalı 16384).
