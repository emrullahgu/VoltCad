# Katı modeli (VSOLID) ve katı çekirdeği (kernel3d)

VoltCAD'in kendi katı varlığı **VSOLID**, sıkıştırılmış bir üçgen ağıdır (su geçirmez kabuk). Kapalı 2B profillerden ekstrüzyon ve döndürme ile üretilir; katılar arasında birleşim, fark ve kesişim alınır. Amaç elektrik projelerinde yeterli olan "2½B" katılardır: pano gövdesi, kablo kanalı kesiti, temel, direk, kutu, delik açılmış plaka. ACIS / B-rep çekirdeği **değildir** (bkz. Sınırlamalar).

Kod:

| Dosya | İçerik |
|---|---|
| `src/kernel3d/mesh.js` | Ağ yardımcıları: hacim, alan, su geçirmezlik denetimi, kaynak, yön, sıkıştırılmış saklama (`vcm1`), ekstrüzyon / döndürme ağı, özellik kenarları, POLYFACE parçaları (saf mantık) |
| `src/kernel3d/localcsg.js` | Yerleşik boolean: yalnız kesişen üçgenleri bölen yerel kesim; bir çizgide değen gövdeleri ayırma |
| `src/kernel3d/csg.js` | Boolean girişi, BSP yedeği, T-kavşak onarımı, eş düzlemli yüz birleştirme, tolerans |
| `src/kernel3d/profprops.js` | Yaylı / elips profilin kesin ekstrüzyon ve döndürme kütle özellikleri |
| `src/kernel3d/face.js`, `src/ext/solidface.js` | Yüz bulma, PRESSPULL ve CONVTOSOLID |
| `src/kernel3d/manifold-backend.js` | İşlem katmanı (`runOp`) ve Manifold (manifold-3d) arka ucu bağlayıcısı |
| `src/kernel3d/worker.js` | Modül işçisi: işlemleri ana iş parçacığı dışında çalıştırır |
| `src/kernel3d/api.js` | İstemci (`createKernel`, `sharedKernel`), VSOLID varlık yardımcıları, `extrudeSolid` / `revolveSolid` / `booleanSolids` |
| `src/kernel3d/solids.js` | Hazır katılar, 3B dönüşüm matrisleri, düzlemle dilimleme, loft, koniklik, analitik özellikler (saf mantık) |
| `src/kernel3d/rings.js` | Halka iç içeliği (dış sınır / delik) |
| `src/xform3d.js` | Varlıklara 3B dönüşüm (3DMOVE, 3DROTATE, MOVE Z…) |
| `src/solidjob.js` | Uzun katı işlemini komuta bağlar; Esc ile iptal |
| `src/ext/solid3dcmds.js` | Hazır katı, SLICE, LOFT, INTERFERE, 3B dönüşüm ve 3DPOLY komutları |
| `src/kernel3d/profile.js` | 2B nesneden profil halkaları (polyline, daire, elips, bölge) |
| `src/ext/solid3d.js` | Komutlar, 2B plan çizimi, 3B görüntüleyici sağlayıcısı, parçalama, DXF yazma / geri kurma |
| `tests/kernel3d.test.js`, `tests/uc-boyut-*.test.js` | Testler |

<!-- geliştirici -->Sıcak dosyalardaki küçük eklemeler: `src/document.js` (VSOLID dönüşümü `_xf` ile), `src/view3d.js` (`collect3D` sağlayıcı döngüsü), `src/ext-api.js` (`registerView3dProvider`), `src/dxf2004.js` (POLYFACE MESH yazımı), `src/dxfpass.js` (POLYFACE / çokgen ağı POLYLINE'ları ham saklanır), `src/vcadfile.js` (zip'te ikili ağ girdisi).<!-- /geliştirici -->

## Komutlar

| Komut (takma adlar) | İşlev |
|---|---|
| **EXTRUDE** (`EXT`, `KATIEXTRUDE`, `KATIEXT`, `KEXT`, `EXTRUDESOLID`, `KATIYUKSELT`) | Seçili kapalı profilleri Z yönünde yükselterek katı yapar. Yükseklik yazılır (eksi: aşağı) ya da iki nokta gösterilir (yükseklik = iki nokta arası mesafe; yön Z farkının işaretinden, Z farkı yoksa — plan görünüşü — ikinci nokta birincinin altındaysa (Y azalıyorsa) aşağı, değilse yukarı). `kOniklik` (T): açı pozitifse uç daralır. `Kalınlık` (H) ve `yüz Ağı` (M) katı yerine DXF kalınlığı / 3DFACE üretir (EXTRUDEAG, bkz. model3d.md). |
| **DONDUR3B** (`REVOLVE`, `REV`) | Seçili profilleri XY düzlemindeki bir eksen etrafında döndürür. Eksen iki noktayla ya da `X` / `Y` (dünya ekseni) ile verilir; açı derece, Enter = 360. Pozitif açı eksen yönüne göre sağ el kuralıyla döner. |
| **BIRLESIM** (`UNION`, `UNI`) | Seçili katıların birleşimi. |
| **CIKAR** (`SUBTRACT`, `SU`) | Önce çıkarılacağı katılar seçilir (birden çoksa önce birleştirilir), komut ardından çıkarılacak katıları sorar. |
| **BOX** (`KUTU`), **WEDGE** (`WE`, `KAMA`) | İki köşe + yükseklik (UCS eksenlerine göre). Köşe başka kotta yazılırsa (`x,y,z`) yükseklik sorulmaz. BOX: `Merkez`, `Küp`. |
| **CYLINDER** (`CYL`, `SILINDIR`), **CONE** (`KONI`), **PYRAMID** (`PYR`, `PIRAMIT`) | Taban merkezi, yarıçap (`Çap`), yükseklik; koni ve piramitte `üst Yarıçap` (kesik). Piramitte `Kenar sayısı` ve `köşeden Geçen`. |
| **SPHERE** (`KURE`), **TORUS** (`TOR`, `SIMIT`) | Merkez ve yarıçap(lar). |
| **SLICE** (`SL`, `DILIMLE`) | Seçili katıları düzlemle böler: iki nokta (düşey düzlem), `XY` / `YZ` / `ZX` + nokta ya da `3 nokta`; kalacak taraf gösterilir ya da `İki taraf`. |
| **LOFT** (`KESITARASI`) | Farklı kotlardaki seçili kapalı kesitler arasında düz yüzeyli katı; ilk ya da son kesit nokta olabilir. Kesitler kota göre sıralanır, DELOBJ geçerlidir. |
| **INTERFERE** (`INF`, `GIRISIM`) | Seçili katıları ikişer ikişer denetler, çakışma hacmini bildirir, istenirse katı olarak oluşturur. Yalnız değen yüzler çakışma sayılmaz. |
| **PRESSPULL** (`YUZCEK`) | Katının düz bir yüzünü dışa çeker (+) ya da içe iter (−). Yüz 3B görünümde tıklanır; planda tıklanan nokta en üstteki yüzü bulur; `x,y,z` yazılabilir. Yüzdeki delikler korunur, nesnenin kimliği değişmez. Kapalı 2B sınır için EXTRUDE kullanılır. |
| **CONVTOSOLID** (`KATIYACEVIR`) | Seçili 3DFACE'leri birlikte, her POLYFACE ağını ve kalınlıklı her kapalı nesneyi ayrı ayrı katıya çevirir. Kapalı hacim oluşturmayan yüzler çevrilmez (açık kenar sayısı bildirilir). Birbirini kesen kapalı yüzeyler de çevrilmez; iç içe olan boşluk sayılır. DELOBJ geçerlidir. |
| **3DMOVE**, **3DROTATE** (`ROTATE3D`), **3DSCALE**, **3DALIGN**, **MIRROR3D** (`3DMIRROR`) | 3B dönüşümler. 3DROTATE ekseni iki nokta ya da `X` / `Y` / `Z` (UCS). 3DALIGN 1–3 nokta çiftiyle çalışır, ölçeklemez. Noktalar `x,y,z` yazılabilir; **MOVE / COPY** da yazılan Z'yi uygular. |
| **3DARRAY** (`3A`, `3BDIZI`) | 3B dizi: dikdörtgen (satır = UCS Y, sütun = UCS X, kat = Z) ya da dairesel (eleman sayısı kaynak dahil, dolgu açısı, herhangi yönde eksen, nesneler dönerek ya da dönmeden). Tek geri alma adımı; en çok 20 000 kopya |
| **POLYSOLID** (`PSOLID`, `COKLUKATI`) | Yatay yol boyunca duvar: `Genişlik`, `Yükseklik`, `Hizalama` (yol duvarın solunda / ortasında / sağında), noktalarla ya da `Nesne` (çizgi, polyline, yay, daire); `Kapat` (başlangıç noktasına dönen yol da kapalı sayılır). Köşeler gönyelidir. Kendini kesen ya da genişliğe dar gelen yol reddedilir. Çizerken yay parçası yoktur (yaylı polyline çizip `Nesne` kullanın) |
| **KESISIM** (`INTERSECT`, `IN`) | Seçili katıların ortak hacmi. |
| **KATIBIRLESIM**, **KATICIKAR**, **KATIKESISIM** (`SOLIDUNION`, `SOLIDSUBTRACT`, `SOLIDINTERSECT`) | Yalnız katılar için aynı işlemler (bölge işlemine düşmez). |
| **MASSPROP** (`KUTLEOZ`) | Seçimde katı varsa: hacim, yüzey alanı, sınır kutusu, kütle merkezi (birim yoğunluk), üçgen / köşe sayısı, su geçirmezlik. |
| **X / EXPLODE** | VSOLID → 3DFACE'ler (eş düzlemli iç kenarlar görünmez işaretlenir). Blok parçalanırsa içindeki katı VSOLID kalır (bkz. model3d.md). |

- UNION / SUBTRACT / INTERSECT / MASSPROP adları bölge (REGION) komutlarıyla ortaktır: **seçimde en az bir VSOLID varsa katı işlemi, yoksa eskisi gibi bölge işlemi çalışır**<!-- geliştirici --> (`src/ext/region.js` davranışı değişmez)<!-- /geliştirici -->.
- Her komut **tek geri alma adımıdır**: yeni katının eklenmesi ve işlenenlerin / profilin silinmesi birlikte yapılır. Hesap sürerken **Esc** (ya da yeni bir komut) hesabı durdurur ve çizime hiçbir şey yazılmaz. Hesap sürerken çizim değişirse (işlenen silinir ya da düzenlenirse) sonuç uygulanmaz ve "çizim değişti" bildirilir.
- Boolean sonucu ilk işlenenin katman, renk, çizgi tipi ve çizgi kalınlığını alır; işlenenler silinir. Sonuç boşsa (katılar örtüşmüyor) çizim değiştirilmez.
- Açık veya geçersiz hacimli sonuçta kaynak nesneler korunur. Birden çok profil seçildiğinde yalnız başarılı profillere DELOBJ uygulanır. İptalden sonra sıradaki profil ya da farkın ikinci işlemi başlatılmaz.
- MASSPROP açık ağda yüzey alanını gösterir. Hacim, merkez ve atalet hesabı kapalı katılara uygulanır. Karma seçimde hacmi hesaplanan katı sayısı yazılır.
- Menü: katı oluşturma komutları ile KATIBIRLESIM, KATICIKAR ve KATIKESISIM `Çiz → 3B modelleme` altındadır. 3B taşıma, döndürme, ölçek, hizalama, aynalama ve dizi ile SLICE, PRESSPULL, INTERFERE ve CONVTOSOLID `Değiştir → 3B işlemler` altındadır.

Sistem değişkenleri:

| Ad | Varsayılan | Anlam |
|---|---|---|
| `DELOBJ` | 3 | 0: profil korunur; ≠ 0: KATIEXTRUDE / DONDUR3B profili siler (bölge komutlarıyla ortak değişken) |
| `VCSOLIDSEG` | 64 | Daire / yay / elips profillerinin ve döndürmenin tam tur bölüm sayısı (8–512) |
| `VCSOLIDKERNEL` | `auto` | Boolean çekirdeği: `auto` (Manifold yüklüyse o, değilse `js`), `manifold`, `js` |

Profil olabilen nesneler: kapalı LWPOLYLINE / 2B POLYLINE (yaylar dahil), CIRCLE, tam ELLIPSE, yerel REGION (delikli ve çok parçalı; iç içelik derinliği çift olan halka dış sınır, tek olan deliktir). Döndürmede bölgenin tüm parçaları ve delikleri kullanılır.

## Veriler

Katı üçgen ağıyla saklanır; taşıma, döndürme ve kaydetme hacmi değiştirmez. Katının nasıl oluşturulduğu (yükseltme, döndürme, birleşim …)
bilgi olarak kaydedilir ama sonradan değiştirilemez: profili değiştirmek katıyı güncellemez.

<!-- geliştirici -->
```
{ type: 'VSOLID', layer, colorIndex, … (ortak özellikler), uid,
  mesh: 'vcm1:<base64>',                                  // sıkıştırılmış ağ (yerel koordinat)
  history: { op, operands: [uid…], params? },             // YALNIZ KAYIT
  _xf: [a, b, c, d, e, f] }                               // isteğe bağlı: biriken 2B afin dönüşüm
```

- **Ağ** `{pos: Float64Array, tri: Uint32Array}`: üçgenler dışarıdan bakıldığında saat yönünün tersinedir (normal dışa). Saklama biçimi `vcm1`: 16 bayt başlık (`'VCM1'`, köşe sayısı, üçgen sayısı, ayrılmış) + Float64 köşeler + Uint32 üçgenler, küçük uçlu, DEFLATE ile sıkıştırılıp base64'e çevrilir. Köşeler Float64 olduğundan gidiş-dönüş **kayıpsızdır** (hacim bit düzeyinde aynı kalır).
- **UID**: diğer tüm varlıklar gibi `document.js` tarafından damgalanır; kopya yeni UID alır, geri al / yinele UID'yi korur.
- **Geçmiş** (`history`): `op` ∈ `extrude`, `revolve`, `sweep`, `loft`, `slice`, `presspull`, `box`, `wedge`, `cylinder`, `cone`, `sphere`, `torus`, `pyramid`, `union`, `subtract`, `intersect`, `import`; `operands` işlenenlerin UID'leri (profil ya da katılar); `params` ekstrüzyon yüksekliği ya da dönme ekseni / açısı. **Parametrik yeniden hesap yoktur**: kayıt yalnız izlenebilirlik içindir, işlenen sonradan silinse de kayıt kalır ve sonuç ağı değişmez.
- **Dönüşüm** (`_xf`):  Dünya ağı hesaplanırken Z, düzlemsel benzerlik ölçeği s = √|a·d − b·c| ile çarpılır; determinant negatifse (ayna) üçgen yönü çevrilir, böylece hacim pozitif ve normaller dışa dönük kalır. Boolean ve DXF yazımı dünya ağıyla çalışır; boolean sonucunda `_xf` yoktur.
<!-- /geliştirici -->

## Bağıntılar

- **Hacim** (diverjans teoremi, kapalı ve dışa dönük ağ): V = (1/6) Σ a · (b × c); toplam, tüm üçgenlerin (a, b, c) köşeleri üzerindendir. **Kütle merkezi**: C = (1/V) Σ (a + b + c)/4 · [a · (b × c)]/6. **Alan**: Σ ½ |(b − a) × (c − a)|. Hacim, merkez ve atalet yerel orijine göre toplanır (UTM ölçeğindeki koordinatlarda basamak kaybı olmaz).
- **Analitik değerler**: silindir, koni, küre, simit; daireden (konik dahil) ve yaylı polyline, elips, bölgeden dik ekstrüzyon; her profilden döndürme (kısmi açı dahil) için MASSPROP hacim, alan, merkez ve ataleti gerçek eğri üzerinden verir ("Kesin (analitik)"). Profil integralleri Green bağıntısıyla ve kenar başına Gauss–Legendre ile alınır (göreli hata ~1e-12). Değer ağla birlikte saklanır (`history.params.exact`); taşıma, döndürme, düzgün ölçekte dönüştürülür, boolean / dilimleme / PRESSPULL sonrasında düşer. `.vcad`'de korunur, DXF'te korunmaz.
- **Su geçirmezlik** (`checkClosed`): her yönlü kenar (a→b) tam bir kez bulunmalı ve ters eşi (b→a) tam bir kez bulunmalıdır; sıfır alanlı üçgen olmamalıdır. Bu, yönlendirilebilir sınırsız 2-manifold koşuludur (Manifold kütüphanesinin "NoError" durumuna karşılık gelir). Sonuç `{closed, boundary, nonManifold, degenerate}` olarak döner; Açık sonuç kaynak nesnelerin yerine geçmez.
- **Ekstrüzyon**: taban ve tavan kapakları kulak kırpma (three.js `ShapeUtils`, earcut) ile üçgenlenir; dış halka saat yönünün tersine, delikler saat yönüne normalleştirilir. V = (A_dış − Σ A_delik) · |h|, A Gauss (ayakkabı bağı) alanıdır.
- **Döndürme**: profil (u, r) düzlemine alınır (u eksen boyunca, r eksene dik uzaklık); P(θ) = p₀ + u·â + r·(cos θ · n̂ + sin θ · ẑ), n̂ = profilin bulunduğu taraftaki eksene dik birim vektör. Eksen üzerindeki köşeler tek köşeye indirgenir (koni tepesi). Kısmi açıda iki uç kapak eklenir. Pappus teoremi: V = θ · r̄ · A; n kenarlı çokgen yaklaşımında tam tur hacmi gerçek değerin (n/2π)·sin(2π/n) katıdır (n = 64 için 0,9984).
- **Boolean**: sonuç hacimleri kapsama-dışlama bağıntısını sağlar: V(A ∪ B) + V(A ∩ B) = V(A) + V(B), V(A − B) + V(A ∩ B) = V(A) (testlerde doğrulanır).
- **Plan çizimi** ve **POLYFACE görünmez kenarları**: komşu iki üçgenin normalleri arasındaki açı eşiğin altındaysa (plan 1°, POLYFACE 0,5°, 3B kenar çizgileri 20°) ortak kenar "iç kenar" sayılır.

## Çekirdek ve işçi

Birleşim, fark ve kesişim ayrı bir işlemde hesaplanır; Esc hesabı keser ve çizime hiçbir şey yazılmaz. Sonuç kapalı ve geçerli bir katı
değilse kaynak katılar korunur. Örnek süreler (64 bölüm): iki küre yaklaşık 0,7 saniye, plakada art arda 64 delik 15–20 saniye. Çok küçük
ayrıntı büyük harita koordinatlarında yuvarlanabilir.

<!-- geliştirici -->
`createKernel()` tarayıcıda / Electron'da bir modül işçisi (`worker.js`) kurar; işçi kurulamazsa ya da çökerse bekleyen istekler aynı kodla ana iş parçacığında yeniden çalıştırılır (Node testleri her zaman satır içidir). Protokol: `{id, op, payload}` → `{id, ok, result | error}`; sonuç ağının tamponları aktarılabilir (kopyasız) gönderilir. İşlemler: `boolean`, `extrude`, `revolve`, `slice`, `loft`, `primitive`, `heal`, `info`.

Boolean için iki arka uç vardır:

1. **Manifold** (manifold-3d, Apache-2.0, WASM): `import('manifold-3d')` başarılıysa ya da bir eklenti `setManifoldModule(modül)` ile modülü verirse kullanılır. Manifold ağı Float32 tuttuğundan girdi ortak sınır kutusu merkezine ötelenir, sonuç geri ötelenir. Sonuç su geçirmez değilse ya da hata olursa işlem yerleşik çekirdekle yinelenir (`fallback`).
2. **js** (yerleşik): önce **yerel kesim** (`localcsg.js`): kutu ağacıyla bulunan kesişen üçgen çiftleri kesişim doğru parçalarıyla bölünür, kesişmeyen üçgenler olduğu gibi kalır; parçalar içeride / dışarıda / eş yüzde diye ışınla (kararsızsa sarım sayısıyla) sınıflanır. Girdi kapalı değilse ya da sonuç kapalı çıkmazsa **BSP** yedeği çalışır: düzlem bölmeli ikili ağaç (BSP) ile çokgen kırpma (Naylor–Thibault yöntemi; işlem sırası csg.js (MIT) düzenindedir, kod yeniden yazılmıştır ve özyinelemesizdir). BSP çıktısındaki T-kavşakları onarılır: köşeler toleransla kaynaklanır, bir kenarın iç bölgesine düşen köşeler kenara eklenir, çokgenler kulak kırpma ile yeniden üçgenlenir, yön BFS ile tutarlı hale getirilip dışa çevrilir. Son olarak **eş düzlemli bölgeler birleştirilir** (`mergeCoplanar`): kenar komşuluğuyla bağlı ve aynı düzlemde kalan üçgenlerin sınır halkaları (dış + delikler) çıkarılır, bölge içi köşeler ve yalnız iki yüze değen doğrusal sınır köşeleri atılır, bölge earcut ile delikli çokgen olarak yeniden üçgenlenir ve sonuç yeniden T-kavşak onarımından geçer. Bölge alanı, ağın kapalılığı ve hacmi denetlenir; tutmazsa özgün üçgenler korunur. Böylece BSP'nin bir yüzü her kesicinin düzlemleriyle yeniden bölmesinden doğan parçalar işlemler arasında birikmez: plakaya tek tek delik açmada üçgen sayısı delik başına sabit artar (32 kenarlı silindir deliği başına 132 üçgen; ölçüm: 20 delikte 2 652 üçgen, birleştirme olmadan 8 delikte 54 000'i aşıyordu). Tolerans görelidir: 1e-9 × sınır kutusu köşegeni (ağlar önce ortak merkeze ötelenir; büyük harita koordinatlarında hassasiyet korunur). Tolerans kutu köşegeninin 1e-9'udur, UTM metre çizimlerinde koordinat yuvarlamasından küçük alınmaz. İki yol da kapalı sonuç vermezse (art arda işlemlerin biriken yuvarlaması) yerel kesim, köşegenin 4e-6'sını aşmayan daha geniş toleransla yinelenir; yalnız kapalı ve hacmi koruyan sonuç alınır. Profil halkalarının alanı ve yönü ilk köşeye göre hesaplanır: UTM metre çiziminde milimetrelik profil de katı olur. Ölçülen süreler (64 bölüm, geliştirme bilgisayarı, üç işlem birlikte): küre–küre ~0,7 s, simit–simit ~0,4 s; plakada art arda 64 delik ~15–20 s.

**Önemli:** bu dalda `package.json` değiştirilmediği için manifold-3d bağımlılık olarak **eklenmemiştir**; kurulu değilken tüm boolean işlemleri yerleşik `js` çekirdeğiyle yapılır ve testler bunu doğrular. Manifold bağlayıcısı sahte modülle (API biçimi) sınanmıştır, gerçek WASM ile sınanmamıştır. Paket eklendiğinde (`npm i manifold-3d`) ek kod gerekmeden `auto` kipte devreye girer; sürüm ve lisans dosyası eklenmeden önce doğrulanmalıdır.
<!-- /geliştirici -->

## Görüntüleme

- **2B (plan)**: <!-- geliştirici -->`registerEntityTess('VSOLID', …)` ile <!-- /geliştirici -->özellik kenarlarının XY izdüşümü çizilir<!-- geliştirici --> (`geometry.js` değiştirilmedi)<!-- /geliştirici -->. Düşey kenarlar noktaya indiği için, üst üste düşen kenarlar bir kez çizilir. Seçim, sınır kutusu, yakalama, yazdırma ve PDF bu çizgileri kullanır.
<!-- geliştirici -->
- **3B**: yeni `registerView3dProvider({entity?, scene?})` uzantı noktası `collect3D` içindedir. `entity(e, api)` model ve blok içindeki her nesne için çağrılır; `true` dönerse yerleşik çizim atlanır. `scene(api)` model gezildikten sonra bir kez çağrılır (nesneye bağlı olmayan geometri). `api`: `tri`, `quad`, `edge`, `seg`, `triArray` (toplu üçgen; üçüncü değişken `true` ise dizi tek katının tamamıdır ve kesitte iç kabukları boşluk sayılır), `m` (blok dönüşümü), `zOff`, `col`, `layer`, `depth`, `doc`, `colorOf`, `stats`. Görsel stiller (tel kafes, gölgeli, gizli çizgi), Z kesit düzlemi, 3B ölçüm (köşe yakalama) ve 3B dışa aktarma (glTF / STL / OBJ / 3MF) katıları kendiliğinden görür. Mevcut `registerView3DAddon` sahneye three.js nesnesi ekler ve `collect3D`'ye girmez; ikisi ayrı kayıtlardır. Hata veren sağlayıcı yok sayılır.
<!-- /geliştirici -->
- Kapalı / dondurulmuş katmandaki katı çizilmez; blok içindeki katı INSERT dönüşümü, Z'si ve Z ölçeğiyle çizilir ve dışa aktarılır (iç içe bloklarda birikmiş ölçek).

## Dosya biçimleri

`.vcad` katıyı kayıpsız saklar. Dosyadaki ağ verisi eksikse açılışta uyarı verilir.

DXF 2004'te katı çok yüzlü ağ (POLYFACE) olarak yazılır; VoltCAD dosyayı yeniden açınca katıyı geri kurar.

<!-- geliştirici -->
- **.vcad**: varlık olduğu gibi saklanır (`mesh` dizgisi). Toplam ağ verisi 256 KiB'ı aşarsa dosya zip kapsayıcısına geçer ve her ağ `mesh/<n>.vcm` girdisinde ikili olarak (yeniden sıkıştırılmadan) durur; JSON'da `vcad-mesh:mesh/<n>.vcm` başvurusu kalır (base64'ün %33 şişmesi olmaz). Açılışta eksik girdi uyarı olarak bildirilir. Gidiş-dönüşte üçgen sayısı, hacim, UID, geçmiş ve `_xf` aynı kalır.
<!-- /geliştirici -->
<!-- geliştirici -->
- **DXF 2004**: VSOLID, **POLYFACE MESH** olarak yazılır (AutoCAD DXF Reference, ENTITIES → POLYLINE / VERTEX): `POLYLINE` (alt sınıf `AcDbPolyFaceMesh`, 70 = 64, 71 = köşe sayısı, 72 = yüz sayısı), ardından köşe `VERTEX`'leri (`AcDbPolyFaceMeshVertex`, 70 = 192) ve yüz kayıtları (`AcDbFaceRecord`, 70 = 128, 71–73 = 1 tabanlı köşe numaraları; negatif numara o köşeden başlayan kenarın görünmez olduğunu gösterir), en sonda `SEQEND`. Köşeler dünya koordinatındadır (`_xf` ağa işlenir). 71 / 72 alanları 16 bitlik olduğundan 32 000 köşeyi / yüzü aşan ağ birden çok POLYFACE'e bölünür.
<!-- /geliştirici -->
- **XDATA işareti**: her parçada `VOLTCAD` uygulama adıyla `_vsolid = S<n>|<parça>|<parça sayısı>`; ilk parçada ayrıca UID ve geçmiş (`_vsop`, `_vsopr`; UID listesi 240 karakteri aşarsa DXF'te kısaltılır, .vcad'de tam kalır). Yeniden açılışta işaretli parçalar tek VSOLID olarak geri kurulur (parça sınırındaki yinelenen köşeler kaynaklanır). Parçası eksik grup ya da işaretsiz (yabancı) POLYFACE katıya çevrilmez; ham kayıt olarak saklanır ve kaydederken aynen yazılır. Başka bir CAD'de çoğaltılmış işaretli POLYFACE'lerin her kopyası ayrı katı olur, UID yalnız ilkinde kalır.
- **DXF R12**: POLYFACE yazılmaz; katı plan görünüşündeki çizgileriyle (patlatılmış) yazılır.
- Diğer CAD programları POLYFACE'i katı olarak değil ağ olarak görür; orada düzenlenirse VoltCAD'e dönüşte işaret korunduğu sürece yeni köşe konumlarıyla katı kurulur (su geçirmezlik MASSPROP ile denetlenebilir).

## Kabuller

- Eğriler çokgenle yaklaşıklanır (`VCSOLIDSEG`); ağ hacmi gerçek değerden biraz küçüktür (bkz. Pappus çarpanı).
- Birim yoktur: hacim çizim birimi küptür (mm çizimde mm³). Kütle merkezi birim yoğunluk içindir.
- Ekstrüzyon yalnız dünya Z yönündedir (koniklik açısıyla); dönme ekseni XY düzlemindedir ve profil eksenin tek tarafında olmalıdır (ekseni kesen profil reddedilir).
- Profilin Z'si (LWPOLYLINE yüksekliği, daire merkezi Z'si) katının taban yüksekliği olur.

## Sınırlamalar (2½B)

- **B-rep değildir**: yüzeyler düzlem üçgenleridir. Katı kenarında pah / yuvarlatma (fillet, chamfer), kabuk (shell), kesin eğri yüzey ve STEP okuma ve ACIS (3DSOLID) yazma yoktur. AutoCAD'in 3DSOLID / BODY nesneleri dosyada ham saklanır; birleşim / fark / kesişim, SLICE, INTERFERE, PRESSPULL ve CONVTOSOLID bunları kendiliğinden üçgen ağına çevirerek alır (eğri yüzeyler `VCSOLIDSEG` inceliğinde çokgenleşir, iletide bildirilir; geri al özgün ACIS verisini getirir). Spline / NURBS yüzlü katı çevrilmez, komut nedenini yazar. Bkz. acis3d.md.
- **3B dönüşüm**: katı, LINE, POINT, 3DFACE, 3B polyline ve spline her yöne döner. Diğer 2B nesneler yalnız Z ekseni korunuyorsa dönüştürülür (eğik düzleme yatırılamaz, atlanan sayısı bildirilir); yükseklik saklamayan türlerde (tarama, ölçü…) yalnız XY uygulanır; ACIS katısı ve ham ağ (POLYFACE, MESH) Z'de ya da eğik dönüştürülmez, atlanır (önce CONVTOSOLID). Z değişikliği ve eğik dönüşüm ağa işlenir, kesin B-rep verisi düşer (bildirilir). Eğik yönlü ekstrüzyon, 3B UCS (eğik çalışma düzlemi) yoktur; noktalar 2B görünümde gösterilir, 3B görünümde köşelerden alınır ya da yazılır. Düzgün olmayan ölçekte (x ≠ y) Z, √|det| ile ölçeklenir.
- **LOFT** kesitleri yatay düzlemlerdedir ve düz yüzeylerle bağlanır; delikli kesit, kılavuz eğri ve yumuşak geçiş yoktur.
- **SLICE** açık katıyı atlar. Boolean ve INTERFERE açık katı içeren seçimi reddeder.
- **Geçmiş parametrik değildir**: profil ya da işlenen değişince katı güncellenmez; tutamaçla yüz / köşe düzenleme yoktur (düz yüz için PRESSPULL).
<!-- geliştirici -->
- **Yerleşik çekirdek**: eş düzlemli bölge birleştirme yalnız sonuç kapalıysa uygulanır; birleştirilen yüzler uzun ince üçgenler içerebilir (earcut). Eğri yüzler (silindir yan yüzleri) tek tek düzlemsel kalır. Yalnız bir çizgide değen gövdeler tek nesnede ayrı kapalı kabuklar olur; uçları başka yerden bağlı kısa değme çizgisi orta noktasından ayrılır. Dilim yüzünde delik köprüsüne denk gelen köşeler üçgenlere eklenir. Neredeyse çakışık (tolerans sınırındaki) yüzlerde sonuç bozulabilir; açık sonuç reddedilir. Çok ince bölümlü (256) kürelerde işlem saniyeler sürer; Esc keser. Kendini kesen ağlarda sonuç tanımsızdır.
<!-- /geliştirici -->
- **Plan görünüşü** gizli çizgi ayıklamaz: tüm özellik kenarlarının izdüşümü çizilir (alt ve üst yüz kenarları üst üste). Kesit / FLATSHOT: bkz. section3d.md.
- **Yabancı POLYFACE** (işaretsiz) dosyada korunur ve 3B görünümde çizilir (acis3d.js); katı komutlarında kullanmak için CONVTOSOLID.
- 3B görünüm yalnız Model'i gösterir; paftadaki katı plan çizgileriyle görünür.
- <!-- geliştirici -->DXF çıktısının ezdxf `recover` + `audit` denetimi testlerde vardır; ezdxf kurulu olmayan ortamda bu test atlanır.<!-- /geliştirici -->
