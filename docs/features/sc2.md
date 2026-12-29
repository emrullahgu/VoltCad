# Kısa devre genişletme (Dalga 2c-6): Ik3 / Ik2 / Ik1 max-min, jeneratör, KGK, çok kaynak (Z-bus)

Mevcut tek kaynaklı zincir hesabı (`src/sc60909.js` → `projectShortCircuit`, pano cetvelinde Ik3 ve Ik1min) aynen
korunur. Bu birim, ağ modeli (`src/net/model.js`) ve işletme modları (`src/net/opmodes.js`) üzerinde **her etkin işletme
modu için** IEC 60909-0:2016'ya göre ayrıntılı kısa devre hesabı ekler ve en kötü durum zarfını çıkarır. Zincir hesabında da OG besleyicisinin
empedansı OG şebekesinin katsayısıyla bulunur: ZQ = cQ·Un²/S"kQ, cQ = 1,10.

## Komutlar ve arayüz

| Komut | Diğer adlar | İşlev |
|---|---|---|
| `KISADEVRE` | `KISADEVREHESABI`, `KD60909`, `SHORTCIRCUIT`, `SCCALC`, `SCANALYSIS` | Kısa devre penceresi: baralar (zarf), devreler, mod bazında sonuçlar ve kaynak katkıları, ayarlar, bulgular |
| `KISADEVRECSV` | `SCCSV`, `SCLIST` | Kısa devre listesi CSV (`;` ayraçlı, UTF-8 BOM, Excel) |

- Sağ panelde **Kısa devre** sekmesi: bara başına I"k3 max, ip, I"k1 min, I"k3 min (kA) ve hata / uyarılar.
- Hesap menüsü (şeritte Hesap → Ağ hesapları); liste: Hesap → Sonuç listeleri (CSV / XLSX) menüsü ve üst çubuktaki
  "Dışa aktar ▾" düğmesi → "Kısa devre listesi (CSV)…".
- Ayarlarda "Elektrik raporuna ekle" işaretlenirse elektrik hesap raporuna "Kısa devre akımları" bölümü eklenir
  (varsayılan kapalı: mevcut rapor çıktısı değişmez).
- LISP: `(vc:sc-ik3max "ADP")`, `(vc:sc-ik1min "ADP/3")`, `(vc:sc-ik1max …)`, `(vc:sc-ip …)` → kA.
- <!-- geliştirici -->Eklenti API'si (`src/ext-api.js`, `// ---- d2y/sc2 ----`): `registerShortCircuitSource(fn)`, `getShortCircuit(ctx)` —
  boyutlandırma (2c-8) ve diğer birimler Ikmax / Ikmin değerlerini ve belirleyici modu buradan alır.<!-- /geliştirici -->

Kaynaklar (şebeke, OG+trafo, trafo, jeneratör, KGK, FV, depolama), kuplajlar ve işletme modları `AGMODELI` /
`ISLETMEMODU` ile girilir. Kısa devreye özgü ek veriler (trafo bağlantı grubu, Z0/Z1 oranı, jeneratör x(0), evirici
faz-toprak sınırı) KISADEVRE → "Ayarlar ve kaynaklar" görünümünde girilir.

## Nerede saklanır

- Ayarlar ve girdiler `.vcad` dosyasında saklanır (`registerNativeHook`). Varsayılan ayarlar dosyaya yazılmaz.
- Ayar değişikliği tek geri alma adımıdır (UNDO).
<!-- geliştirici -->- Biçim: `{version: 1, tol: 10|6, thetaE, method: 'C'|'B', Tk, tmin, f: 50|60, motors: 'auto'|'on'|'off', conv, x0ratio,
  report, sources: {<kaynak düğüm kimliği>: {vg, z0, x0, Ilimit1}}}`. Kaynak kimlikleri ağ modelindekidir (`TR`, `S`,
  `SRC:<id>`).<!-- /geliştirici -->
- DXF'e yazılan bir şey yoktur (hesap sonucu türetilir).

## Model

Topraklı yıldız noktasına bağlanmayan baralarda faz-toprak kısa devresi (Ik1) hesaplanmaz.

<!-- geliştirici -->Hesap `src/net/shortcircuit.js` (`solveMode`, `scAnalyze`, `scCsv`) içindedir; temel bağıntılar `src/sc60909.js`
dosyasının sonuna eklenen "2c-6" bölümündedir; karmaşık matris ve birleşim-bul yardımcıları `src/net/sczbus.js`.<!-- /geliştirici -->

Her işletme modu ve her enerjili ada için:

1. Kapalı kuplajlar, kaynak giriş dalları ve kablo verisi olmayan besleme dalları **sıfır empedanslı** bağlantıdır: uçları
   tek düğümde birleşir. Kablolu besleme dalları seri Z(1) / Z(0) elemanıdır. Proje kaynağından kök panoya giriş, kök panonun
   besleme kablosunu içerir (pano cetvelindeki anlamla).
2. Gerilim kaynakları (şebeke, OG+trafo, trafo, jeneratör) toprağa şönt empedanstır — eşdeğer gerilim kaynağı yöntemi
   (5.3.1): iç gerilimler sıfır, arıza yerinde c·Un/√3.
3. Asenkron motorlar (en büyük akımda) devre kablosuyla seri şönttür. Evirici kaynaklar (KGK, FV, depolama) akım sınırlı
   enjeksiyondur.
<!-- geliştirici -->
4. Düğüm admitans matrisi (Y-bus) seyrek kurulur; tam tersi alınmaz, karmaşık LDLᵀ ile (en küçük derece sıralaması,
   pivotsuz) çarpanlarına ayrılır ve yalnız gereken Z-bus elemanları okunur (`zSolve`, `src/net/sczbus.js`): köşegen
   Zii yok-ağacı yolu boyunca, kaynak / motor düğümlerinin sütunları ileri-geri yerine koymayla. Radyal ağda dolgu
   oluşmaz, iş doğrusal kalır (1000 panoluk ağaç birkaç on ms; yoğun O(n³) tersle saniyeler sürüyordu). Pivotsuz
   ayrıştırma güvenlidir: dal / şönt admitansları dördüncü çeyrekte olduğundan e^(jπ/4)·Y'nin gerçel kısmı simetrik
   pozitif tanımlıdır. Zii arıza yerindeki Thevenin empedansı, Zij transfer empedansıdır. Sıfır bileşen ağı ayrı kurulur; topraklı yıldız noktasına bağlanmayan
   düğümlerde Ik1 hesaplanmaz.
<!-- /geliştirici -->
5. Devre uçları yapraktır: Zuç = Zbara + Zkablo; motorlu yaprakta motor ayrıca paralel (bu motor çıkarılmış bara
   empedansı üzerinden).

Sonuçlar bara ve devre (cihaz yeri) başınadır:

- **Şalterde** (devre başı = bara): I"k3 max, ip, I"k1 max — kesme kapasitesi (Icn / Icu) denetimi için.
- **Kablo sonunda**: I"k3 min, I"k2 min (3 fazlı devrede), I"k1 min, Zloop — otomatik kesme ve kablo koruması için.
- Zarf: en büyük akımlar etkin modların en büyüğü, en küçük akımlar en küçüğü; **belirleyici mod** saklanır
  (`envelope`, `src/net/opmodes.js`). Bir modda kaynak sonsuzsa (S"kQ yok, trafosuz şebeke) o yerde en büyük akımlar
  **kaynak verisi yok** yazılır ve denetim yapılmaz (değer null, belirleyici mod o mod); başka modların sonlu değeri en kötü durumu temsil etmez.
  Kablo sonundaki baralarda kaynak empedansı olmadan bulunan akımlar tablolarda `≤` ile ve **üst sınır (kaynak verisi yok)** notuyla yazılır.
  Kablo uzunluğu / kesiti girilmemiş devre ve baralarda da akımlar `≤`, Zloop `≥` ile ve **üst sınır (kablo uzunluğu / kesiti yok: …)** notuyla yazılır (sekme, rapor, CSV).
- Mod bazında kaynak katkıları: Ij = |Zki·I"k / Zkaynak| (motorlar toplu; evirici sınır akımıyla).

## Bağıntılar (IEC 60909-0:2016 madde numaralarıyla)

| Büyüklük | Bağıntı | Madde |
|---|---|---|
| Gerilim katsayısı | AG: +%10 tolerans cmax 1,10 / cmin 0,90; +%6 tolerans 1,05 / 0,95 (2001 baskısında cmin iki durumda da 0,95'ti); 1 kV üstü 1,10 / 1,00 | Tablo 1 |
| Üç faz | I"k3 = c·Un / (√3·\|Z(1)\|) | 7.2 |
| Faz-faz | I"k2 = c·Un / \|Z(1) + Z(2)\|, Z(2) = Z(1) → (√3/2)·I"k3 | 7.3 |
| Faz-toprak | I"k1 = √3·c·Un / \|Z(1) + Z(2) + Z(0)\|; Zloop = \|2Z(1) + Z(0)\|/3 | 7.5 |
| Şebeke | ZQ = c·Un²/S"kQ, XQ = ZQ/√(1 + (RQ/XQ)²) (AG'ye indirgenmiş); OG + trafoda c = cQ, OG şebekesinin katsayısı (1,10 / 1,00) | 6.2, Tablo 1 |
| Trafo | ZT = uk·Ur²/Sr, RT = Pk·Ur²/Sr², KT = 0,95·cmax/(1 + 0,6·xT) (Z(0)'a da uygulanır) | 6.3 |
| Jeneratör | X"d = x"d·UrG²/SrG, RGf = 0,15·X"d (UrG ≤ 1 kV), KG = (Un/UrG)·cmax/(1 + x"d·sin φrG) | 6.6 |
| Asenkron motor | ZM = (1/(ILR/IrM))·UrM²/SrM, SrM = PrM/(η·cos φ), RM/XM = 0,42 (AG motor grubu); ihmal: ΣIrM ≤ %1·I"k | 6.10 (2001: 3.8 — baskıya göre doğrulanmalı) |
| Kablo | R = L/(k·S·n)·[1 + 0,004·(θ − 20)], Z(0) = R + 3·R_PE + jX0 | 6.4, en küçük akım sıcaklığı |
| Darbe akımı | ip = κ·√2·I"k, κ = 1,02 + 0,98·e^(−3R/X); gözlü / çok kaynaklı: yöntem B (1,15·κ, AG ≤ 1,8) ya da C (fc = 20 Hz, R/X = (Rc/Xc)·fc/f) | 8.1 (8.2, 8.4 aynı κ) |
| Kesme akımı | Ib = I"k − Σ(1 − μ)·I"kG − Σ(1 − μ·q)·I"kM; μ(I"kG/IrG, tmin), q(m, tmin) | 10 |
| Isıl eşdeğer | Ith = I"k·√(m + n), m = [e^(4fTk·ln(κ−1)) − 1] / (2fTk·ln(κ−1)), n = 1 | 14 |
| Evirici | Ik3 = (E + Σ\|Z(1)ij\|·Ij)/\|Z(1)\|, Ik2 = √3·(E + Σ…)/\|2Z(1)\|, Ik1 = 3·(E + Σ\|Z(1)ij\|·Ij1)/\|2Z(1)+Z(0)\|; her katkı ≤ Ij | süperpozisyon (tam dönüştürücülü birim yapısı, yeniden türetildi) |

Standart metni kopyalanmamıştır; bağıntılar kendi ifademizle yeniden yazılmıştır.

### En büyük / en küçük durum

| | En büyük (max) | En küçük (min) |
|---|---|---|
| c | cmax | cmin |
| İletken | 20 °C | θe (varsayılan 80 °C; XLPE/EPR kabloda 90 °C, başka değer girilirse o değer) |
| Şebeke | S"kQ max | S"kQ min (yoksa S"kQ max; bilgi bulgusu) |
| OG şebeke (OG + trafo) | cQmax 1,10 | cQmin 1,00 (AG cmin 0,90 DEĞİL) |
| Trafo | KT ile | KT yok — pano cetvelindeki döngü hesabıyla tutarlılık için (aşağıdaki nota bakın) |
| Jeneratör | KG ile | KG ile |
| Motor | ayara göre (otomatik: %1 ölçütü) | yok |
| Evirici | sınır akımı (ayarla kapatılabilir) | yalnız gerilim kaynağı olmayan adada |

Trafo verisi: Pk'nın verdiği RT ≥ ZT ise (çoğunlukla Pk kW yerine W yazılmıştır) ya da uk ≥ %100 ise trafo hesaba alınmaz,
gerekçe yazılır (eskiden XT sessizce 0 alınıyordu).

Not (KT, en küçük akım): KT = 0,95·cmax/(1 + 0,6·xT) tipik dağıtım trafolarında 1'den BÜYÜKTÜR (ör. 1000 kVA, uk %6:
KT = 1,0092). KT'nin en küçük akımda uygulanmaması empedansı küçültür, Ik3min / Ik1min'i ~%1 BÜYÜK verir — yani
güvenli taraf DEĞİLDİR. Fark küçüktür ve PANO hesabıyla birebir tutarlılık için böyle
bırakılmıştır; sınırda kalan otomatik kesme denetimlerinde ~%1 pay bırakılmalıdır.

## Varsayımlar ve tipik değerler (standart değeri DEĞİL — kullanıcı değiştirir)

- Trafo Z(0)/Z(1): Dyn 1 (0,8…1; 1 en küçük akım için güvenli), Yzn 0,1, Yyn 7 (üç bacaklı çekirdek), Dd / Yd nötrsüz →
  sıfır bileşen yolu yok. OG şebeke sıfır bileşene geçmez.
- AG şebeke bağlantısı (trafosuz) Z(0) = Z(1) (oran ayarlanabilir).
- Jeneratör X(0) girilmezse 0,5·X"d; R0 = (RGf/X"d)·X0; KG sıfır bileşene de uygulanır.
- Kablo X(0) = 4·X(1) (değiştirilebilir): (2Z(1)+Z(0))/3 = R + R_PE + j2X döngüsünü verir ve pano döngü hesabıyla tutarlıdır; θe = 70 °C ile en küçük Ik1, PANO döngü hesabıyla birebir aynıdır.
- Devre kablosunda PE kesiti faz kesitine eşit alınır; besleme kablosunda `Spe` girilmişse o kullanılır. x′ pano `x`
  değeridir (varsayılan 0,08 Ω/km).
- Motor η ve kst girilmezse 0,85 ve 7 (PANO kabulleri); kutup çifti p = 1 (q büyük → Ib büyük, güvenli taraf).
- KGK / FV / depolama akım sınırı k·Ir ürün / kullanıcı verisidir (ağ modeli varsayılanları 1,5 / 1,2).
- Kesme akımında μ, q için tmin listelenen değerlerin (0,02 / 0,05 / 0,1 / 0,25 s) arasındaysa küçük olanın bağıntısı.
  Ith'de n = 1 (jeneratör yakınında güvenli taraf).
- OG + trafo kaynağında OG şebeke anma gerilimi (UnQ) girilmemişse 1 kV üstü kabul edilir (cQ 1,10 / 1,00).
- Tek gerilim seviyesi: bir ada içinde tüm baralar aynı anma geriliminde kabul edilir (farklıysa uyarı).

## Sınırlar

- OG tarafı arızaları, OG/AG çok gerilim seviyeli ağ (trafo dalı Y-bus elemanı olarak) ve OG yıldız noktası
  topraklaması modellenmez; OG şebekesi kaynak empedansına indirgenir.
- TT ve IT sistemlerde faz-toprak akımı (toprak elektrot dirençleri, ilk / ikinci arıza) hesaplanmaz — bulgu verilir.
- Sürekli kısa devre akımı Ik (Bölüm 11) ve jeneratör uyartım tavanı (λ) hesaplanmaz; jeneratörlü acil modda uzun süreli
  koruma için üretici Ik eğrisi ayrıca denetlenmelidir.
- Motor katkısında ip için ayrı κM kullanılmaz; ağ yöntemiyle (B / C) birlikte hesaplanır. Frekans çeviricili motor (6.11), çevirici
  geri besleyebilir kabulüyle ILR/IrM = 3 ve RM/XM = 0,10 ile katılır (güvenli taraf); kondansatörler katkı vermez.
- Evirici katkısı genlik olarak toplanır (en kötü durum); faz açısı ve gerilim desteği (FRT) modellenmez.
- Bara kanalı dalı hesaba girer ([busbar.md](busbar.md)); ayrık empedans (reaktör) dalı ağ modelinde yoktur.
- Sonuçlar mühendis denetimi gerektirir; yazılım uygunluk beyanı değildir.

## Doğrulama

- `tests/sc60909-multi.test.js`: elle türetilmiş sayılar (trafo uçları 26,221 kA; 50 m 95/50 kablo sonunda I"k3max
  14,547 kA, ip 22,745 kA, I"k1max 7,519 kA, I"k1min 5,558 kA; jeneratör 250 kVA 3,188 kA ve μ ile Ib; paralel besleme
  Thevenin = ZT ∥ (Zc + ZG); iki özdeş trafo 2× akım; KGK 1,5·Ir; motor ZS ∥ (Zc + ZM); yöntem B / C; m, μ, q),
  mevcut `projectShortCircuit` ve panel.js Ik1min ile tutarlılık, fikstür bina (dört işletme modu) zarfı ve CSV.
- `tools/validate/sc_pandapower.py` (İSTEĞE BAĞLI, pandapower kuruluysa): aynı radyal ağı pandapower IEC 60909 modülüyle
  hesaplar, en büyük akımları %1 toleransla karşılaştırır. pandapower VoltCAD bağımlılığı değildir.

Tüm örnek veriler kurgusaldır; üretici verisi (trafo Z0, jeneratör x(0), evirici sınırı) kullanıcı tarafından girilir.

## Pano cetveline etkisi

- Ağ modelinde proje trafosundan başka kaynak ya da kuplaj varsa pano cetveli tek trafolu zincirle yetinmez: kesme kapasitesi, seçicilik ve bara kanalı dayanımı bütün etkin modların en büyük Ik3 değeriyle; otomatik kesme en küçük Ik1 değerine karşılık gelen döngü empedansıyla denetlenir (`panelNetSc`, `setPanelSc`).
- Kaynaklardan birinin verisi eksikse Ik3 bilinmez sayılır; kesme kapasitesi "kontrol edilemedi" olur. Zincirdeki akım bile Icn değerini aşıyorsa sonuç yine "uygun değil"dir.
- Yedek kaynak yalnız kapalı olduğu bir işletme modu tanımlıysa hesaba girer (ISLETMEMODU).
