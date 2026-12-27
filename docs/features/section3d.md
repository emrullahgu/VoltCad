# Keyfi kesit düzlemi, kesit dolgusu, 2B kesit ve FLATSHOT (section3d, Dalga 3B)

<!-- geliştirici -->Kaynak: `docs/arastirma/2026-12-02-dalga-3-plani.md` §2.1 "section3d"; genel yol haritası §4 Dalga 3 "Keyfi kesit
düzlemi" ve "FLATSHOT / VIEWBASE-lite".<!-- /geliştirici -->

| Dosya | İçerik |
|---|---|
| `src/section3d.js` | Saf mantık: düzlem modeli, düzlem tanımları, ağ kesiti (ortak BVH), su geçirmezlik maskesi, bölgeler (iç içe halkalar), kapak üçgenlemesi, Manifold `slice` yolu, belge kesiti, KESIT2B varlıkları (LWPOLYLINE + ANSI31 HATCH) |
| `src/hlr.js` | Saf mantık: ağ tabanlı gizli çizgi kaldırma (HLR), doğrudaş birleştirme, zincirleme, FLATSHOT varlıkları, işçi istemcisi |
| `src/hlrworker.js` | HLR modül işçisi |
| `src/view3d.js` | Mevcut yatay Z kesiti keyfi düzleme genelleştirildi (ikinci bir kesit sistemi yok): `setSectionPlane`, `sectionPlane`, kapaklı kesit yüzü |
| `src/view3d-tools.js` | 3B araç çubuğu: kesit türü (Z / 3 nokta / görünüşe dik / yüzeye), "Ters" düğmesi, düzlem ötelemesi kaydırıcısı |
| `src/ext/section3d.js` | Komutlar, sistem değişkenleri, `.vcad` kalıcılığı, görüntüleyici eklentisi |
| `tests/section3d.test.js`, `tests/hlr.test.js` | Testler |

## 1. Komutlar

| Komut (takma adlar) | İş |
|---|---|
| `KESITDUZLEM` (`SECTIONPLANE`, `KESİTDÜZLEM`, `KDUZLEM`) | Kesit düzlemi. Varsayılan: plan görünüşünde iki nokta → bu çizgiyi içeren **düşey** düzlem (çizgi yönünün sağı gizlenir). Seçenekler: `Z` (yatay kesit, yükseklik), `3Nokta` (üç 3B nokta; `x,y,z` yazılabilir), `Gorunum` (3B görünümü açar, düzlem görünüşe dik kurulur), `Yuzey` (3B görünümde bir yüze tıklanır), `Ters` (gizlenen tarafı değiştirir), `Kapat`. |
| `KESIT2B` (`SECTIONPLANETOBLOCK`, `SECTION2D`, `KESİT2B`) | Etkin kesit düzlemindeki (yoksa sorulur: iki nokta ya da `Z`) kesiti 2B'ye çıkarır: her kesit çizgisi bir `LWPOLYLINE`, her dolu bölge bir `ANSI31` `HATCH`; katman `VC-KESIT`. Yerleştirme noktası sonucun sol alt köşesidir (Enter: çizimin sağına). `Duzlem` seçeneği yeni düzlem sorar. |
| `FLATSHOT` (`DUZGORUNUS`, `DÜZGÖRÜNÜŞ`, `FSHOT`) | Görünüşün gizli çizgili düz izdüşümü. Görünüş: `Geçerli(G)` (3B görünüm açıksa kameranın yönü), `On`, `Arka`, `Sol`, `Sag`, `Ust`, `Alt`, `Izo`. Görünür kenarlar `VC-FLATSHOT`, gizli kenarlar `VC-GIZLI` katmanına (katman çizgi tipi `HIDDEN`; nesnede de `HIDDEN` ve sonuç boyutuna göre çizgi tipi ölçeği). |

3B araç çubuğu (alt): "Z kesit" onay kutusu açık/kapalı; yanındaki seçici kesit türünü değiştirir:
**Z (yatay)** eski davranıştır; **3 nokta** modelde üç köşe yakalanır (12 piksel); **Görünüşe dik** kameranın baktığı
yöne dik, hedef noktasından geçen düzlem; **Yüzeye** tıklanan yüzün düzlemi. Keyfi düzlemde kaydırıcı düzlemi normali
boyunca öteler (aralık: model kutusunun normal üzerindeki izdüşümü). "Ters" kesit yönünü çevirir.

Her komut **tek geri alma adımıdır**. Hesap sürerken Esc FLATSHOT'ı durdurur, çizime bir şey yazılmaz. Katmanlar yoksa oluşturulur (`VC-KESIT` kırmızımsı, `VC-FLATSHOT` beyaz,
`VC-GIZLI` gri + `HIDDEN`).

Sistem değişkenleri: `VCFLATHIDDEN` (0/1, gizli kenarlar yazılsın mı; varsayılan 1), `VCHLRANGLE` (özellik kenarı
eşiği, derece; varsayılan 30), `VCSECTIONHATCH` (0/1, KESIT2B taraması; varsayılan 1).

## 2. Düzlem modeli

Düzlem `{n, c}`: `n` birim normal, düzlem `n·x = c`. **Korunan taraf `n·x ≤ c`**, gizlenen taraf `n·x > c`.

* Eski yatay Z kesiti özel durumdur: `n = (0, 0, 1)`, `c = z` → three.js kırpma düzlemi normal `(0, 0, −1)`, sabit `z`
  (`clipPlaneParams`). Bu, değişiklik öncesindeki `setClip` ile **bire bir aynıdır** (test: "Z kesiti davranışı
  değişmez"); Z kaydırıcısı aynen çalışır.
* Üç nokta: `n = (B − A) × (C − A) / |…|`, `c = n·A`; doğrusal / çakışık noktalar reddedilir (|n| ≤ 1e-9·ölçek²).
  3B görünümde normal kameraya doğru çevrilir (göze yakın yarı atılır).
* Görünüşe dik: `n = −d` (d: gözden hedefe bakış yönü), düzlem hedef noktasından geçer.
* Yüzeye: tıklanan üçgenin normali, kameraya doğru yönlendirilir; düzlem yüzle çakışıktır (kaydırıcıyla öteleyin).
* Plan çizgisi (iki nokta): `n = (dy, −dx, 0)/L` (çizgi yönünün sağı), düşey düzlem.

2B taban (KESIT2B ve kesit dikdörtgeni): `w = n` (atılan taraftan korunan tarafa bakılır), `v` yukarı (düşey düzlemde
`+Z`; yatay düzlemde `+Y`), `u = v × w`. Böylece yatay kesit plan yönünde, önden düşey kesit (n = −Y) ön görünüş
yönünde (u = +X, v = +Z) çıkar.

## 3. Kesit ve kapak (dolgu)

* **Ağ yüzleri** (3DFACE, kalınlıklı nesneler, blok içi katılar, sağlayıcı geometrisi): `collect3D` üçgenleri ortak BVH'ye
  (`src/geom/bvh.js`) konur; `intersectPlane` düzlemi kesen yaprakları dolaşır ve simgesel pertürbasyonla
  (düzleme |s| ≤ ε uzaklıktaki köşe "pozitif" sayılır) kesişim parçalarını kenar kimliğiyle adlandırır; kapalı
  2-manifold ağda sonuç daima kapalı çoklu çizgidir (bkz. `docs/features/bvhcommon.md`).
* **Yüzle çakışan düzlem**: pertürbasyon düzlemdeki köşeleri atılan tarafa saydığından, düzlem bir gövdenin normale ters
  bakan (alt) yüzündeyse gövde bütünüyle atılan tarafta kalır. Simetri için düzleme değen köşe varsa ters çevrilmiş
  düzlemle de kesilir; birinci geçişte hiç halkası olmayan bileşenlerin halkaları eklenir (aynı bileşen iki kez
  sayılmaz). Böylece Z kaydırıcısının alt ucu ve "Yüzeye" modu üst uçtaki gibi tam kesit verir.
* **VSOLID'ler**: Manifold (manifold-3d, Apache-2.0) yüklüyse `Manifold.slice(0)` — ağ önce düzlem tabanına
  dönüştürülür (`x' = p·u − cx`, `y' = p·v − cy`, `z' = p·n − c`; ortak merkeze öteleme Float32 hassasiyeti içindir),
  `CrossSection.toPolygons()` çokgenleri tabana geri taşınır. Manifold yoksa (bu dalda bağımlılık değildir; kernel3d ile
  aynı durum) aynı BVH yolu kullanılır — VSOLID ağları su geçirmez olduğundan sonuç aynıdır.
* **Dolgu kuralı**: kapak yalnız *su geçirmez bileşenlerden* gelen kapalı halkalara uygulanır. Bileşen = kaynaklı
  köşelerle bağlı üçgen kümesi; her kenarı **çift sayıda** üçgende kullanılıyorsa su geçirmezdir (mod 2 kapalı yüzey;
  `triangleComponents` / `closedTriangleMask`). Tek gövdede her kenar 2 üçgendedir; ortak yüzlü / ortak kenarlı üst üste
  ya da yan yana gövdelerde (pano, duvar, kabin) ortak kenar 4 üçgendedir ve bunlar da dolar. Ölçüt sarım yönünden
  bağımsızdır (tutarsız sarımlı 3DFACE kutuları). Açık yüzeyin sınır kenarı tek sayıdadır.
  Kalınlıklı daire / polyline gibi kapaksız yüzeylerin kesiti yalnız çizgidir (AutoCAD'de de bunlar yüzeydir, katı değil).
* **Bölgeler**: dolu halkalar **gövde başına** çift-tek iç içelikle ayrılır (derinliği çift: dış sınır, tek: delik; delik
  onu içeren en küçük bir üst halkaya bağlanır; `buildRegionsByBody`). Gövde = ağ bileşeni (VSOLID'de varlığın kendisi).
  Tek katının (VSOLID, ACIS) bütün kabukları bir gövdedir: kapalı iç boşluk doldurulmaz. Ayrı bir gövdenin içindeki gövde (ör. yalıtım içinde iletken) delik sayılmaz, kendi kapağını alır. Alan = gövdeler
  üzerinden Σ (Σ dış − Σ delik) (shoelace). Kapak üçgenlemesi Earcut (three.js ile gelir,
  ISC/MIT).
* Görüntüleyicide kapaklar nesne renginin kırmızıya çekilmiş tonuyla, kesit çizgileri koyu renkle çizilir; kesit grubu
  korunan tarafa `1e-6 · model köşegeni` kadar ötelenir (kendi düzlemiyle kırpılmasın). Kaydırıcı her `oninput`'ta
  kırpmayı ve düzlem dikdörtgenini hemen günceller; kapak 20 000 üçgene kadar eşzamanlı, daha büyük modelde kaydırma
  durunca (150 ms sessizlik; her yeni adım bekleyen işi iptal eder) kurulur. 400 000 üçgenden büyük modellerde kapak
  atlanır (yalnız kırpma).
* KESIT2B çıktısında doğrudaş ara köşeler atılır (BVH kesişimi üçgen köşegenlerinde ara nokta üretir); tarama aralığı
  sonuç köşegeninin 1/40'ıdır (ANSI31: 45°, ölçek = aralık / 3,175).

## 4. FLATSHOT — gizli çizgi kaldırma (HLR)

Dik izdüşüm; görünüş tabanı `w = −d` (göze doğru), `v` yukarı, `u = v × w`. Görünüş koordinatları `x = p·u`, `y = p·v`,
derinlik `z = p·w` (büyük z göze yakın).

1. **Kenar adayları** (üçgenlerden, sarım yönünden bağımsız):
   sınır / manifold olmayan kenar (1 ya da ≥ 3 üçgen); özellik kenarı (komşu normaller arası açı > `VCHLRANGLE`,
   |cos| ile — tutarsız sarımda da doğru, eş düzlemli köşegenler atılır); **siluet**: izdüşümde komşu iki üçgenin üçüncü
   köşeleri kenarın *aynı* yanındaysa yüzey izdüşümde katlanıyordur (yüz normali gerektirmez). Bağımsız tel parçaları
   (LINE, kalınlıksız polyline) da adaydır; bunlar örtülür ama örtmez.
2. **Örtme**: aday kenarın 2B kutusuyla çakışan ve en arka ucundan önde olabilecek üçgenler, görünüş koordinatlarında
   kurulan ortak BVH üzerinde kutu sorgusuyla bulunur. Her üçgen için kenarın, 2B'de üçgenin **ε₂ kadar dışa
   genişletilmiş** hâlinde kalan parametre aralığı `[t₀, t₁]` kenar–yarım düzlem testleriyle bulunur. Genişletme,
   izdüşümü öndeki eş düzlemli iki üçgenin ortak köşegeni üzerine düşen arka kenarın da örtülmesini sağlar (ör. küpün
   izometrik görünüşünde gizli kenarlar); kenarın kendi üçgeni ya da önünde kaldığı üçgen derinlik testiyle elenir. Üçgen düzlemi derinliği `z = z₀ + α(x − x₀) + β(y − y₀)` ile kenar derinliği arasındaki fark kenar
   boyunca doğrusal olduğundan `g(t) > ε_z` aralığı kapalı biçimde çözülür (kesişen yüzlerde parça bölünür).
   İzdüşümü çizgiye inen (görüşe paralel) üçgenler örtmez.
3. Gizli aralıklar birleştirilir; `4ε₂` altındaki boşluklar kapatılır (aynı yüzün iki üçgeni arasındaki köşegende yalancı
   görünür parça kalmaz). Tümleyen görünürdür.
4. **Son işlem**: doğrudaş çakışan / bitişen parçalar birleştirilir (doğrultu açısı `(−π/2, π/2]`'ye indirgenir, parça
   aralığı uç sırasından bağımsız sıralanır: düşey parçalar dx ≈ −0 gürültüsünde kaybolmaz); görünür parçayla çakışan gizli kısım atılır (ör.
   küpün arka kenarı ön kenarın üstüne düşer); uçları ortak parçalar `LWPOLYLINE` zincirlerine dönüştürülür.

Hesap modelin ilk köşesine göre yerel koordinatta yapılır, sonuç geri ötelenir: UTM koordinatı görünür / gizli ayrımını değiştirmez.
Toleranslar (model köşegeni `s` ile): `ε₂ = 1e-7 s`, `ε_z = 1e-6 s`, en kısa parça `1e-6 s`.

<!-- geliştirici -->Hesap modül işçisinde (`src/hlrworker.js`) çalışır; işçi kurulamazsa ya da çökerse aynı kod satır içinde çalışır.<!-- /geliştirici -->

Kabul testi (`tests/hlr.test.js`): küp [0,10]³ ve arkasında silindir (merkez (5, 20), r = 3, z 2…15, 48 kenar) ön
görünüşünde **7 görünür** (küp karesi 4, silindir üst çemberi 1, siluetlerin küp üstünde kalan 2 parçası) ve **3 gizli**
(alt çember 1, siluetlerin küp arkasında kalan 2 parçası) kenar; zincirler 2 görünür (biri kapalı kare) + 1 gizli.

## 5. Kalıcılık

* <!-- geliştirici -->`.vcad`: `registerNativeHook('section3d')` → `docExt.section3d = {on, plane: {n, c} | null, z}`; yüklemede
  doğrulanır. 3B görünüm kurulurken (görüntüleyici eklentisi `onBuild`) belgedeki keyfi düzlem uygulanır; görüntüleyicide
  yapılan değişiklik (`onSection`) belgeye yazılır.<!-- /geliştirici --> Kayıtsız belgede önceki belgeden kalan keyfi düzlem kaldırılır; Z kesiti
  davranışı değişmez.
* DXF: kesit düzlemi nesnesi (AutoCAD SECTIONOBJECT) yazılmaz; KESIT2B / FLATSHOT çıktıları standart `LWPOLYLINE` /
  `HATCH` olduğundan DXF'e olduğu gibi gider.

## 6. Kabuller ve sınırlar

* Kesit ve HLR **ağ tabanlıdır**: eğri yüzeyler tesselasyon (VSOLID: `VCSOLIDSEG`, daire/yay: 12–64 bölüm) hassasiyetinde
  yaklaşık çıkar (64 kenarlı silindirde alan hatası %0,16; kabul ±%0,5). Kesin B-rep HLR (OCCT) kapsam dışıdır (plan §1).
* FLATSHOT yalnız **dik izdüşüm** üretir (perspektif yok); sonuç blok değil, çizgilerdir (AutoCAD FLATSHOT blok ekler).
* Siluet kenarları tesselasyon köşelerinden geçer (düzgün çokgen silindirde gerçek teğet çizgisinden en çok
  `r(1 − cos(π/n))` sapar).
* Örtüşen **ayrı** gövdelerin (birleştirilmemiş iki katı) ortak kesit alanı her gövdede ayrı sayılır ve taramalar üst
  üste biner; birleşik alan için gövdeler önce BOOLE ile birleştirilmelidir.
* Görüntüleyicide 3B ölçüm köşe yakalaması keyfi düzlemde gizlenen köşeleri dışlamaz (Z modunda dışlar).
* Plan belgesi `three-edge-projection` (MIT) `PlanarIntersectionGenerator` / `ProjectionGenerator` ve Manifold
  bağımlılığını öngörür; paralel dal kuralı gereği `package.json` değişmedi: aynı yöntemler ortak BVH üzerinde bağımsız
  yazıldı, Manifold ise kuruluysa (kernel3d'deki gibi) kullanılır. Bağımlılık eklendiğinde `sliceWithManifold` doğrudan
  çalışır; three-edge-projection arka ucu `computeHLR` ile aynı giriş/çıkışla takılabilir.
* Kaynaklar: Möller–Trumbore ve SAH BVH (bkz. bvhcommon), Earcut (Mapbox, ISC; three.js içinde), Appel (1967) kenar
  tabanlı görünürlük fikri; standart metni ya da tescilli veri kullanılmadı.
