# SWEEP (süpürme), 3B kablo tavası ağı, tava doluluğu ve 3B boy ile gerilim düşümü

Dalga 3C birimi **sweeptray**. <!-- geliştirici -->Kaynak: `docs/arastirma/2026-12-02-dalga-3-plani.md` "sweeptray" ve §2.1; genel yol haritası
(2026-11-28) §4 Dalga 3 "SWEEP"; diğer araçlar araştırması (2026-12-01) §8.2 "3B tava ağı"; SIMARIS/EPLAN araştırması
(2026-11-30) §5.3 P5 (doluluk kuralı — pano kanalı doluluğuyla ortak yöntem).<!-- /geliştirici -->

| Dosya | İçerik |
|---|---|
| `src/model3d.js` | `sweepProfile` (süpürme ağı), `rmfFrames` (döndürmesiz çerçeve, çift yansıma), `cleanPath`, `pathOfEntity`, `isSweepPath`, `ringsCentroid` — saf mantık, three.js'siz |
| `src/tray3d.js` | Tava etiketi, ağ (`buildTrayNetwork`: kaynak, T bağlantı, dirsek / T / haç sınıflandırması), güzergâh (`routeBetween`: Dijkstra), kablo çapı tahmini, doluluk (`trayFill`), tam çözümleme (`analyzeTrays`), cetvele yazma (`applyLengths`, `replayLengths`) — saf mantık |
| `src/rules/tray3d.js` | Kural paketi `tray3d`: TAVA.DOLULUK, TAVA.DOLULUK.ESIK, TAVA.GUZERGAH, TAVA.BOY, TAVA.CAP |
| `src/ext/sweeptray.js` | Arayüz: SUPUR, TAVATANIM, TAVA3B, TAVADOLULUK; VSOLID üretimi (kernel3d), 3B görüntü sağlayıcısı, .vcad / DXF kalıcılığı |
| `tests/sweeptray.test.js`, `tests/sweeptray-tray.test.js` | Testler |

<!-- geliştirici -->`src/view3d.js`, `src/ext-api.js` ve diğer sıcak dosyalara dokunulmadı: 3B görüntü `registerView3dProvider` ile, kalıcılık
`registerNativeHook` ve `registerXdataField` ile, kurallar `registerPack` ile bağlanır.<!-- /geliştirici -->

## Komutlar

| Komut | Diğer adlar | İşlev |
|---|---|---|
| `SUPUR` | `SÜPÜR`, `SWEEP` | Kapalı profil(ler) (polyline, daire, elips, bölge) bir yol boyunca süpürülür → VSOLID katı. Yol: çizgi, polyline (yaylı), 3B polyline, yay, daire (kapalı), spline. Seçenekler: profil oturma noktası (ağırlık merkezi / alt orta), burulma (°), son ölçek. Tek geri alma adımı; `DELOBJ` ≠ 0 ise profil silinir, yol korunur. |
| `TAVATANIM` | `TRAYDEF`, `TAVATANIMLA` | Seçili çizgi / polyline / 3B polyline / yaylara tava etiketi: iç genişlik w ve faydalı yükseklik h (mm), tür (delikli, merdiven, tel, kapalı kanal), ad, isteğe bağlı tavaya özel doluluk sınırı, isteğe bağlı taban kotu. "Etiketi kaldır" ile silinir. Tek geri alma adımı. |
| `TAVA3B` | `TRAY3D`, `TRAYROUTE`, `TAVAGUZERGAH` | Ağ özeti (parça, kenar, toplam boy, dirsek / T / uç sayısı, bağlantısız grup, boyut değişen düğüm). Tüm devreler ve tali pano beslemeleri listelenir; işaretlenenler tava ağı üzerinden güzergâhlanır. Kablo dış çapı girilebilir (boşsa tahmin). "Devrelere yaz" 3B boyu pano cetveline yazar (devre ve besleme L değeri); "Güzergâhları çiz" güzergâhları `VC-KABLO3B` katmanına 3B polyline olarak çizer. |
| `TAVADOLULUK` | `TRAYFILL` | Kablo geçen her ağ kenarı için doluluk tablosu (tava, w×h, kablo sayısı, Σ alan, faydalı alan, doluluk, sınır, "Seç"); uyarı eşiği, proje sınırı ve faydalı oran düzenlenir. Sonuç 3B görünümde renklenir (sınır aşıldı kırmızı, uyarı sarı). |

Menüde SUPUR `Çiz → 3B modelleme`, tava komutları `Elektrik → Tesisat ve linye` altındadır. Bulgular KURALDENETIM / MESAJLAR paletinde `tray3d` paketiyle görünür.

## SWEEP — döndürmesiz çerçeve (RMF)

**Çerçeve.** T teğet, U yukarı (profilin +v ekseni), B = T × U sağ (profilin +u ekseni). Yolun başında duran ve ileri bakan
gözlemci profili çizildiği gibi görür: +X sağda, +Y yukarıda.

**Başlangıç.** U, dünya +Z vektörünün +Z'ye paralel olmayan ilk yol parçasına dik izdüşümüdür; yol düşey başlıyorsa (ör. pano
çıkışı) bu vektör önceki düşey parçalara geriye taşınır. Böylece yatay kısımlarda profilin "yukarısı" gerçekten yukarı bakar.
Bütün yol düşeyse +Y, o da olmazsa +X kullanılır.

**Taşıma (Wang, Jüttler, Zheng, Liu 2008, "Computation of rotation minimizing frames", ACM TOG 27(1), çift yansıma yöntemi).**
Yol bir çokgen zincir olarak ele alınır; yay, daire ve spline `VCSOLIDSEG` bölümle örneklenir. Düz parça boyunca RMF dönmez,
bu yüzden her parçanın çerçevesi sabittir. Köşede çerçeve iki yansımayla taşınır:

1. açıortay yönüne b = d₁ + d₂ dik düzleme göre yansıma (d₁ gelen, d₂ giden birim doğrultu),
2. d₂'ye dik düzleme göre yansıma.

İki yansımanın bileşkesi d₁ × d₂ ekseni etrafında dönüş açısı θ kadar dönmedir. Bu, çift yansıma adımının sıfır boylu kiriş
limitidir (kiriş yönü = açıortay). Düzlemsel yolda büküm ekseni yola diktir, yukarı vektör hiç değişmez: 90° dirsekte çerçeve
dönmesi makine duyarlığındadır (test: < 1e-6 rad; yatay, düşey ve eğik düzlem).

**Kapalı yol.** Tur sonunda çerçeve başlangıca φ açısıyla döner (holonomi). φ, parça orta noktalarının yay boyuyla doğrusal
dağıtılır: θⱼ = −φ·(sⱼ + ℓⱼ/2)/L. Dikiş kapanır ve ağ su geçirmez olur. Düzlemsel kapalı yolda φ = 0'dır.
Son noktası ilkine eşit açık yol, son nokta atıldığında en az 3 nokta kalıyorsa kapalı sayılır; A→B→A gibi gidiş-dönüş yol
açık kalır ve "geri dönüyor (180° köşe)" hatası verir (sessizce A→B'ye kısalmaz).

**Gönye kesiti.** İç köşede kesit, gelen parçanın çerçevesinde kurulur ve gelen doğrultuda açıortay düzlemine izdüşürülür:
w′ = w − d₁·(w·t)/(d₁·t). Burada t açıortay teğetidir. Büküm yönünde uzama 1/cos(θ/2)'dir. Kesitin ağırlık merkezi yoldaysa
hacim = A × yol boyu olur (Pappus benzeri; gönyeli prizma için kesin).

**Burulma ve ölçek.** Açık yolda kesit yay boyu oranı s/L ile doğrusal döndürülür ve ölçeklenir. Burulmada yol, kesit başına
en çok 2° olacak biçimde bölünür. Aralık sayısı çifttir ve dörtgen köşegeni her aralıkta değişir: burulmuş (düzlemsel olmayan)
dörtgenlerdeki katlanma hacim hatası birinci mertebede birbirini götürür (90° burulmada hata < %0,1). Kapalı yolda burulma ve
ölçek uygulanmaz (uyarı verilir).

**Kapaklar.** Tek halkalı profilde yerleşik kulak kırpma kullanılır. Delikli profil (bölge) için three.js `ShapeUtils`
(earcut) kullanılır (`earcutCaps`). Yan yüzler dışa dönüktür: CCW profilde B × U = −T.

**VSOLID.** Ağ `kernel3d` çekirdeğinin `heal` işleminden geçer (kaynak + dışa dönük yön; işçide ya da satır içi) ve
`makeSolidEntity` ile VSOLID olur. Geçmiş kaydı `{op: 'sweep', operands: [profil uid, yol uid], params: {align, twist?,
scale?}}` biçimindedir. Bu yalnız kayıttır, parametrik yeniden hesap yapılmaz. DXF'te diğer katılar gibi POLYFACE + `_vsolid`
işaretiyle yazılır (`src/ext/solid3d.js`).

**Uyarılar ve hatalar.** Yol geri dönüyorsa (180° köşe) ya da tek köşede dönüş 150°'yi aşıyorsa hata verilir.
Dar büküm (bir profil köşesinin parça doğrultusundaki izdüşümü baştan sona azalıyorsa) "katı kendini kesebilir" uyarısı
verir. Geçersiz profil (alan sıfır) de hatadır. Yol kendini kesiyorsa ya da komşu olmayan iki parça ortak hacim paylaşacak
kadar yakınsa SWEEP katı oluşturmaz, profil çizimde kalır.

## 3B kablo tavası ağı

**Tava parçası.** TAVATANIM ile etiketlenen LINE, LWPOLYLINE, 2B POLYLINE, POLYLINE3D ya da ARC nesnesidir. Çizgi tava **tabanının
eksenidir**, yükseklik taban kotudur (LWPOLYLINE `elevation`, LINE / 3B polyline nokta Z'si). Etiket:
`{w, h (mm), kind: tava|merdiven|tel|kanal, name, fill (kesir; boş: proje sınırı)}`.

**Ağ (`buildTrayNetwork`).**
- Uç ve köşe noktaları `tol` içinde kaynaklanır (ızgara karması). Varsayılan tolerans 1 mm'dir (`tolMm`).
- Bir parçanın ucu (ya da köşesi) başka bir parçanın iç kısmına `tol` içinde düşerse o parça bölünür: **T bağlantı**.
- Uç noktası olmadan kesişen parçalar bağlanmaz. Gerçek tavalar farklı kotlarda kesişebilir; bağlantı için uç / köşe gerekir.
- Düğüm türü kenar derecesinden ve açıdan çıkar: 1 uç; 2 düz ek (< 1°) ya da yatay / düşey dirsek (açı kaydedilir); 3 T;
  4 haç; ≥ 5 çoklu düğüm. Farklı w×h tavaların buluştuğu düğüm "boyut değişen" (redüksiyon) olarak sayılır.
- Yay (ARC) ve yaylı polyline parçaları örneklenerek kenarlara bölünür; örneklemenin iç noktaları gerçek köşe değildir,
  dirsek sayılmaz (düğüm türü `egri`). Her kesintisiz yay aralığı bir **kavisli parça** (`kavis`) olarak sayılır; yayın
  uçlarında düz tavaya teğet olmayan geçiş yine dirsektir.
- Bağlantısız grup sayısı birleşim-bul (union-find) ile bulunur.

**Güzergâh (`routeBetween`, Dijkstra).**
- Başlangıç ve bitiş noktası **en yakın** tava kenarına iner. Uzaklık 3B en yakın noktadır; tol içinde eşit olanlar da adaydır
  (ör. T düğümünün altı). Daha uzak bir tavaya inip ağ dışından kestirme yapılmaz.
- İniş boyu `ortho` |Δz| + yatay uzaklıktır (varsayılan; düşey iniş + duvarda yatay). `direct` seçilirse 3B doğrusal uzaklık
  kullanılır.
- Kenar maliyeti 3B uzunluktur. Kaynak ve hedef, aday kenarın iki ucuna t·ℓ ve (1−t)·ℓ ile bağlanır. Aynı kenardaysalar
  doğrudan |t₁ − t₂|·ℓ alınır. İkili yığınlı Dijkstra kullanılır; eşitlikte küçük düğüm numarası seçilir (belirlenimli).
- Boy = iniş + tava güzergâhı + iniş. "En çok iniş" (m) aşılırsa ya da uçlar bağlantısız gruplardaysa güzergâh bulunamaz
  (TAVA.GUZERGAH).
- Çok yüklü devrede panodan **bir kez** tek kaynaklı Dijkstra çalışır (`distancesFrom`); her yükün boyu aynı toplama
  sırasıyla bulunur, tam güzergâh yalnız en uzak yük için çıkarılır. TAVA3B tablosu listeyi güzergâh hesaplamadan
  (`listRuns`) kurar; yalnız işaretli kablolar güzergâhlanır.

**Kablolar (`cableRuns`).**
- *Devre*: pano sembolü (`PANO` özniteliği eşleşen pano kategorisindeki ekleme) → devrenin yük sembolleri. Boy **en uzak
  yüke** göre alınır; yük devrenin sonunda toplu kabul edilir, gerilim düşümü açısından muhafazakârdır.
- *Besleme*: üst pano → tali pano.
- Pano / yük noktası ekleme noktasıdır; "Pano kotu +" ve "Yük kotu +" (m) Z'ye eklenir.

**Cetvel boyu (ΔU girdisi).** L = boy × (mm/birim) / 1000 × (1 + rezerv/100) + ek boy, 0,1 m'ye yuvarlanır . "Devrelere yaz" devre satırının `L` alanını ve tali panonun besleme boyunu değiştirir. Mevcut gerilim düşümü hesabı
(`panel.js computeProject` → `calc.js voltageDrop`; IEC 60364-5-52 madde 525) bu boyu kullanır. Panonun "güzergâh payı / düşey
pay" alanları bu boya **eklenmez**: 3B boy düşey inişleri zaten içerir. Yazma tek geri alma adımıdır; geri almada yalnız hâlâ
yazılan değerde duran alanlar eski değerine döner (aradaki elle düzenleme korunur). Bir yükü tava ağına bağlanamayan devrenin
boyu yazılmaz (eksik kalırdı); ileti kaç kablonun atlandığını söyler.

## Doluluk

Kablo geçen her ağ kenarı için:

  doluluk = Σ nᵢ · π · dᵢ² / 4 ÷ (w · h · faydalı oran)

- dᵢ kablo dış çapı (mm), nᵢ paralel kablo sayısıdır (`n` alanı × "4x(1x240)" biçimindeki paralel tek damar sayısı).
- Kısmen geçilen kenar da sayılır (muhafazakâr).
- Kesiti de dış çapı da bilinmeyen kablo geçen kenar "kontrol edilemedi" olur (bilinen kablolar sınırı zaten aşıyorsa aşım yazılır).
- Tava parçası (nesne) için en kötü kenar değeri alınır (`segmentFill`).
- **Sınır proje girdisidir.** Varsayılan uyarı eşiği %40, sınır %50'dir — "yaygın uygulama %40–50, **doğrulanmalı**".
  Pano kanalı doluluğu (`cabinet.js ductFill`) ile aynı varsayılanlar kullanılır (SE §5.3 P5).
- IEC 61537 tava sistemlerinin ürün / deney standardıdır, doluluk sınırı vermez. Ulusal kurallar ve şartnameler farklı yöntem
  ve sınır kullanabilir. Tavaya özel sınır TAVATANIM ile verilir. Boş alan proje
  sınırıdır; okunamayan ya da %0-100 dışındaki değer (`30%` gibi) reddedilir ve eski değer kalır.

**Kablo dış çapı.** Üretici verisi kullanıcıdan gelir (TAVA3B "Çap" alanı). Boşsa kablo adından ("NYY 4x16", "NYM 3x2,5",
"3x95+50", "4x(1x240)") **tahmin** edilir ( TAVA.CAP bilgisi):

- iletken d_c = 1,08·√(4S/π) (örgü boşluk payı, kabul);
- yalıtım tᵢ ≈ 0,7 + 0,1·√S mm (0,6/1 kV PVC/XLPE için kendi yaklaşımımız; IEC 60502-1 yalıtım kalınlıklarıyla doğrulanmalı);
- damar demeti: eş çemberlerin en sıkı çevre çemberi katsayısı k_n (1: 1; 2: 2; 3: 2,155; 4: 2,414; 5: 2,701; 6–7: 3).
  7'den çok damarda D = d·√(m/0,75) kullanılır. Ek damarda ortalama damar çapı alınır;
- ara dolgu 1,6 mm (çok damarlı);
- dış kılıf t_s = max(1,8; 0,035·D + 1,0) mm (IEC 60502-1'deki kılıf kalınlığı yaklaşımına benzer; doğrulanmalı).

Tahmin gerçek çapı genellikle biraz büyük verir (doluluk için güvenli yanda kalır). Örneğin NYY 4x16 için ≈ 22 mm.

## Kural paketi `tray3d` (src/rules/tray3d.js)

| Kod | Şiddet | Koşul |
|---|---|---|
| `TAVA.DOLULUK` | error | Kenar doluluğu > sınır (tava sınırı, yoksa proje sınırı) |
| `TAVA.DOLULUK` | kontrol edilemedi | Kenardan boyutu bilinmeyen kablo geçiyor ya da bir kablonun güzergâhı bulunamadı (kablonun adı yazılır; pencerede kenar `kontrol edilemedi (≥ %…)`, 3B görünümde gri). Bilinen kablolarla sınırı aşan kenar hata kalır |
| `TAVA.DOLULUK.ESIK` | warning | uyarı eşiği < doluluk ≤ sınır |
| `TAVA.GUZERGAH` | warning | Seçili kablo güzergâhlanamadı ya da bazı yükler bağlanamadı |
| `TAVA.BOY` | warning | Cetvel L ile 3B boy farkı > max(0,5 m; %5) — "Devrelere yaz" yapılmamış |
| `TAVA.CAP` | info | Kablo dış çapı tahmini |

Paket çizimden (tava parçaları) ve belge durumundan okur; proje değişmez. Seçili kablo yoksa bulgu üretilmez.
Doluluk bulgusu tava nesnesine (UID) bağlıdır, devre bulguları pano / devreye.

## Nerede saklanır

Ayarlar ve kablo seçimi `.vcad` dosyasında saklanır.

<!-- geliştirici -->
- **Tava etiketi** nesneyle saklanır. `.vcad`'de nesneyle saklanır. DXF 2004'te VOLTCAD XDATA'sına
  `"w=300;h=60;k=tava;n=T1;f=0.5"` biçiminde yazılır ve okunur (`registerXdataField`).
<!-- /geliştirici -->
<!-- geliştirici -->
- **Ayarlar ve kablo seçimi** `.vcad` belge verisi `tray3d`'dedir: `{v: 1, settings, sel: {anahtar: {on, od?}}, unitMm}`
  (`registerNativeHook`). Varsayılan ayar ve boş seçim yazılmaz.
<!-- /geliştirici -->
- Kablo anahtarı devre için `PANO/DEVRE`, besleme için `besleme:PANO` biçimindedir.
- Son doluluk sonucu (3B renk) yalnız oturumda tutulur.

## 3B görüntü

Her tava parçası, w×h U kesitli bir SWEEP ağı olarak çizilir. Taban yoldadır, sac kalınlığı ≈ 2 mm'dir (görsel). Dirsekler
gönyelidir. Kenar çizgileri kesit uçlarından ve dış köşeler boyunca geçer. Blok içi (INSERT) dönüşüm ve Z ötelemesi uygulanır.
Ağ önbelleklidir (son 256 parça). <!-- geliştirici -->Kesit düzlemi, 3B ölçüm ve 3B dışa aktarma sağlayıcı geometrisini görür (`registerView3dProvider`
sözleşmesi).<!-- /geliştirici -->

## Kabuller ve sınırlar

- SWEEP yaklaşık bir çokgen-zincir süpürmesidir; B-rep değildir, kesin SWEEP OCCT'ye bırakılmıştır (Dalga 4+). Yay ve spline
  örneklenir. Spline yolunda Z de örneklenir. Açık sonuçta ilgili profil korunur.
- Dar bükümde katı kendini kesebilir; yalnız uyarı verilir, onarılmaz.
- Tava ağı yalnız model alanındaki etiketli nesnelerden kurulur. Blok içindeki tava parçaları ağa girmez (3B'de çizilir).
- Kablo doğrudan en yakın tavaya iner. Engel, duvar ve geçit modellenmez. Tava kapasitesi güzergâh seçimini etkilemez
  (doluluğa göre yük dengeleme yoktur).
- Çok yüklü devrede boy en uzak yüke göre alınır. Yükler arası zincir boyu ayrıca eklenmez.
- Tava başına devre sayısı ve grup azaltma katsayısı (IEC 60364-5-52 Tablo B.52.20 / B.52.21) otomatik olarak cetvele
  aktarılmaz. Doluluk tablosundaki kablo sayısı bilgi içindir.
- Kablo dış çapı tahmini kabuldür. Kesin doluluk için üretici çapı girilmelidir. Proje sınırı şartnameye göre doğrulanmalıdır.
- Örnek veri yoktur. Tava ölçüleri, kablo çapları ve sınırlar kullanıcı girdisidir.
