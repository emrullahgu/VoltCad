# Akıllı ölçü: DIM, DIMBASELINE, DIMCONTINUE, QDIM

Kod: `src/smartdim.js` (saf hesap) · `src/ext/smartdim.js` (komutlar, önizleme) · test `tests/smartdim.test.js`. Menü: **Araçlar ▾**.
Üretilen ölçüler VoltCAD'in mevcut ölçüleriyle (DLI, DAL, DRA, DDI, DAN, DAR, DOR) aynı nesnelerdir: geçerli ölçü stili ve geçersiz kılmaları ([DIMSTYLE yöneticisi](dimstyle.md), Ü3.8) uygulanır, ölçü stil adını taşır, DXF 2004'e gerçek `DIMENSION` + anonim `*D` bloğu olarak yazılır, özellik paletinde ve DIMSTYLE yöneticisinde stil değişince (ya da `-DIMSTYLE` Uygula, `DIMOVERRIDE` ile) güncellenir.

Tek tek ölçü komutlarının istem sırası: [olcu-komutlari](olcu-komutlari.md).

## Komutlar

### DIM (AKILLIOLCU) — nesneye göre ölçü türü
Komut **Enter'a kadar açık kalır** (sürekli kip); her ölçüden sonra yeniden "Nesne seçin veya 1. uzatma çizgisi başlangıcı" istenir. İmleç bir nesnenin üstündeyken nesne kesikli mavi vurgulanır ve oluşacak ölçü türü etiketle gösterilir.

| Seçim | Sonuç | Konum istemindeki seçenekler |
|---|---|---|
| Çizgi (LINE) veya polyline düz parçası | İmlece göre **hizalı** ya da **yatay/düşey doğrusal** | `H` yatay · `V` düşey · `R` açı ile döndür · `A` hizalı · `T` yazı · `U` geri |
| Konum yerine **ikinci bir çizgiye** tıklama | **Açısal** ölçü (iki çizgi arası; kollar tıklanan taraflardan). İkinci çizgi **paralelse** (duvarın öbür yüzü, kablo kanalı kenarı, aks) açı yoktur: tıklama ölçü çizgisi konumu sayılır ve ölçü oraya konur | `T` · `U` |
| Daire | **Çap** | `R` yarıçap · `D` çap · `T` · `U` |
| Yay veya polyline yay parçası | **Yarıçap** | `R` · `D` · `L` yay boyu · `A` yayın açısı · `T` · `U` |
| Boş alana / yakalama noktasına tıklama, yazılan koordinat | 2. nokta istenir → **doğrusal** (DLI kuralı) | `H` · `V` · `R` · `A` · `T` · `U` |

Ana istemdeki seçenekler (AutoCAD harfleri):
- `A` **Açısal**: yay (yayın açısı), daire (tıklanan nokta + ikinci uç), çizgi (+ ikinci çizgi) seçin; boş alana tıklama veya Enter → köşe + iki kol noktası (3 noktalı açı).
- `B` **Taban** / `C` **Sürekli**: DIMBASELINE / DIMCONTINUE kipine geçer (aşağıda); Enter ile DIM ana istemine dönülür.
- `O` **Koordinat**: özellik noktası + kılavuz ucu (DOR ile aynı; orijin DOR'da `O` ile ayarlanan nokta, yoksa 0,0).
- `L` **Katman**: yeni ölçülerin katmanı (DIMLAYER karşılığı, oturum boyunca); `.` ya da boş → geçerli katman. Katman yoksa oluşturulur.
- `U` **Geri al**: bu DIM oturumunda oluşturulan son ölçüyü (B/C kipinde eklenenler dahil) kaldırır.
- `T` **Yazı** (konum isteminde): ölçü yazısını geçersiz kılar; `<>` ölçülen değerin yerini tutar (ör. `KABLO TAVASI <>`); boş Enter → otomatik.

**Nesne mi nokta mı?** Yakalama (OSNAP) işareti görünürken yapılan tıklama **noktadır** (AutoCAD DIM gibi; ör. çizginin ucundan/ortasından ölçü başlatılır). İşaret yokken imleç altındaki nesne seçilir. Daire dörtte bir (quad) noktası istisnadır: küçük armatür dairelerinin çevresi büyük ölçüde quad toleransında kaldığından quad işareti varken de daire seçilir. Komut satırından yazılan koordinat her zaman noktadır. Yalnız nesne beklenen adımlarda (DIM `A` → 2. çizgiyi seçin) yakalama işareti seçimi engellemez; açının iki çizgisi köşeye yakın, uç/kesişim yakalamasının çıktığı yerden seçilebilir.

**Çizgide tür kuralı** (UCS eksenlerine göre; UCS yoksa dünya):
- çizgi yatay/düşeyse → döndürülmüş doğrusal (0° / 90°, DXF 70 = 0);
- imleç çizginin sınır kutusunun içindeyse → hizalı (70 = 1);
- imleç kutunun yalnız üstünde/altında → yatay; yalnız solunda/sağında → düşey;
- köşe bölgelerinde: imleç çizgiye dik şeridin (izdüşüm parametresi 0 ≤ t ≤ 1) içindeyse hizalı, değilse sapması büyük eksen (DLI kuralı).

### DIMBASELINE (DBA, TABANOLCU) ve DIMCONTINUE (DCO, SUREKLIOLCU)
Taban ölçüsü (AutoCAD gibi): çizimde **en son oluşturulan** zincirlenebilir VoltCAD ölçüsü — DIM/DBA/DCO/QDIM ile DLI/DAL/DAN/DOR arasında ayrım yapılmaz (ör. DIM → DLI → DCO, DLI ölçüsünden devam eder); yoksa seçim istenir.
- İstem: "2. uzatma çizgisi başlangıcı [Seç(S)/Geri al(U)] <Seç>" — her tıklama bir ölçü ekler.
- `S` veya Enter → **taban ölçüsünü seç**: tıklamaya en yakın uzatma çizgisi (açısalda en yakın kol) başlangıç alınır. Seçim isteminde Enter komutu bitirir.
- `U` son ölçüyü geri alır; zincir durumu da bir adım geri gider (taban kipinde geri alınan ölçünün aralığı boş kalmaz).
- Desteklenen taban ölçüleri: doğrusal/döndürülmüş, hizalı, açısal (3 noktalı ve 2 çizgili VoltCAD ölçüsü), koordinat; DWG/DXF'ten gelen 70 = 0/1 (doğrusal), 5 (3 noktalı açı) ve 6 (koordinat) ölçüleri de. Yarıçap, çap, yay boyu ve DWG'deki 2 doğrulu açı (70 = 2) zincirlenmez.
- Yeni ölçüler taban ölçüsünün **katmanını, rengini ve stilini** alır (AutoCAD DIMCONTINUEMODE = 1 davranışı); DWG'den gelen tabanda geçerli VoltCAD stili + taban katmanı/rengi.

Bağıntılar (doğrusal; θ döndürme açısı, hizalı tabanda θ = atan2(Δy, Δx)):
- u = (cos θ, sin θ), n = (−sin θ, cos θ), ölçü = |(p₂ − p₁)·u|; ölçü çizgisinin yeri yalnız normal koordinatıyla s = L·n belirlenir.
- **Taban**: p₁ sabit (taban ölçüsünün 1. uzatma çizgisi), k. yeni ölçü sₖ = s₀ + k·σ·DIMDLI; σ ölçülen noktalardan ölçü çizgisine doğru yön işaretidir (ölçüler hep dışarı doğru dizilir). Hizalı tabandan türeyen ölçüler aynı doğrultuda döndürülmüş ölçüdür (70 = 0, 50 = θ).
- **Sürekli**: s sabit; yeni ölçünün 1. uzatma çizgisi öncekinin 2. uzatma çizgisi.
- DXF 10 (definitionPoint) AutoCAD kabulüyle 2. uzatma çizgisinin ölçü çizgisini kestiği noktadır: d = p₂ + n·(s − p₂·n).
- **Açısal**: merkez c, ok yayı yarıçapı R; taban kipinde Rₖ = R₀ + k·DIMDLI, başlangıç kolundan ölçülen yönde (CCW/CW, taban ölçüsünün ölçtüğü yaydan) yeni kola kadar; yazı yay ortasında. Sürekli kipte R sabit, her ölçü bir öncekinin bitiş kolundan başlar.
- **Koordinat**: aynı orijin ve eksen (X/Y); kılavuz uçları taban ölçüsünün kılavuz ucuyla hizalı (X ölçüsünde aynı y, Y ölçüsünde aynı x).

### QDIM (HIZLIOLCU) — aks ızgarası ve armatür zinciri
Önce geometriyi seçin (veya komuttan sonra seçip Enter), ardından ölçü çizgisi konumunu tıklayın. Tüm ölçüler **tek geri alma adımında** eklenir.

"Ölçü çizgisi konumu [Sürekli(C)/Kademeli(S)/Taban(B)/Koordinat(O)/Yarıçap(R)/Çap(D)/Referans noktası(P)]" — son kip oturum boyunca hatırlanır.
- Ölçü noktaları: çizgi uçları, polyline köşeleri, daire merkezi, yay merkezi ve uçları, **blok (armatür, priz, sembol) yerleştirme noktası**, nokta (POINT), elips merkezi, spline uçları. Yazı, tarama ve ölçüler yok sayılır.
- Yön: imleç noktaların (UCS) sınır kutusunun üstünde/altında → yatay ölçüler, yanında → düşey (DLI kuralı). UCS döndürülmüşse ölçüler UCS ekseninde.
- Aynı aks üzerindeki noktalar tek istasyon sayılır (ör. 20 m'lik aks çizgisinin iki ucu; tolerans 10⁻⁹ × açıklık); her istasyonda **ölçü çizgisine en yakın nokta** uzatma çizgisi başlangıcı olur (uzatma çizgileri kısa kalır).
- `C` **Sürekli**: ardışık istasyonlar arası zincir (aks aralıkları, armatür aralıkları).
- `B` **Taban**: ilk (en küçük) istasyondan — veya `P` referans noktasından — her istasyona; k. ölçü s + k·σ·DIMDLI'de (yakından uzağa).
- `S` **Kademeli**: simetrik çiftler (i, n−1−i), en içteki çift tıklanan konumda, dışa doğru DIMDLI aralıkla (tek sayıda istasyonda orta istasyon kullanılmaz; AutoCAD ile aynı).
- `O` **Koordinat**: her istasyon için koordinat ölçüsü; orijin `P` referans noktası, yoksa DOR orijini (varsayılan 0,0). Dünya eksenlerinde (DOR gibi).
- `R` / `D` **Yarıçap / Çap**: seçimdeki tüm daire ve yaylara, aynı açıda (ilk dairenin merkezinden imlece) yarıçap/çap ölçüsü.
- `P` **Referans noktası** (datumPoint): taban ve koordinat ölçülerinin başlangıcı.

Örnek (aks ızgarası): düşey aks çizgilerini pencereyle seçin, `QDIM`, aksların üstüne tıklayın → aks aralıkları; `B` ile toplam mesafeler. Armatür sırası: armatür bloklarını seçin, `QDIM`, sıranın yanına tıklayın → armatür aralıkları.

### DIMDLI (OLCUARALIK)
Taban çizgisi aralığı (DBA, DIM `B`, QDIM taban/kademeli). `0` → otomatik: 1,5 × ölçü yazı yüksekliği (AutoCAD varsayılanı DIMDLI 3,75 / DIMTXT 2,5 oranı). Değer ölçü stili tercihleriyle birlikte saklanır.

## Komut adları
| AutoCAD | Kısa | Türkçe |
|---|---|---|
| DIM | — | AKILLIOLCU, OLCUAKILLI |
| DIMBASELINE | DBA | TABANOLCU |
| DIMCONTINUE | DCO | SUREKLIOLCU |
| QDIM | — | HIZLIOLCU |
| DIMDLI | — | OLCUARALIK |

`DIM` önceden DLI'nin (doğrusal ölçü) takma adıydı; artık akıllı ölçüdür. İki noktayla doğrusal ölçü aynı biçimde çalışır; yalnız doğrusal ölçü için `DLI` / `DIMLINEAR` / `OLCU` kullanılmaya devam eder.

## DXF karşılıkları
| VoltCAD ölçüsü | DXF 70 | Alt sınıf / noktalar |
|---|---|---|
| doğrusal / taban / sürekli / QDIM C-B-S | 0 (+32) | AcDbAlignedDimension 13, 14, 50 (θ) + AcDbRotatedDimension; 10 ölçü çizgisi üzerinde |
| hizalı | 1 | AcDbAlignedDimension 13, 14 |
| çap / yarıçap | 3 / 4 | AcDbDiametricDimension / AcDbRadialDimension 15, 40 |
| açısal (iki çizgi, yay, 3 nokta, zincir) | 5 | AcDb3PointAngularDimension 13, 14, 15; 10 yay konumu |
| koordinat | 6 (+64: X) | AcDbOrdinateDimension 13, 14 |
| yay boyu | — | VoltCAD'in DAR ölçüsü gibi blok geometrisi olarak patlatılır |

## Kabuller ve sınırlamalar
- Ölçüler ilişkisel değildir (geometri değişince güncellenmez; AutoCAD DIMASSOC = 0 gibi). DIMREASSOCIATE yoktur.
- DIM'de AutoCAD'deki `aLign` (G), `Distribute` (D) ve var olan ölçüyü seçip taşıma/üst üste binen ölçüyü bölme/değiştirme seçenekleri yoktur; DIMSPACE ve DIMBREAK ayrı komut olarak yoktur.
- QDIM'de AutoCAD'deki `Edit` (nokta ekle/çıkar) ve `seTtings` (uç nokta / kesişim önceliği) seçenekleri yoktur; kesişim noktaları ölçü noktası olarak alınmaz (yalnız nesnelerin kendi uç, köşe, merkez ve yerleştirme noktaları).
- DIMDLI çizime (DIMSTYLE tablosuna, grup 43) yazılmaz; yalnız VoltCAD tercihlerinde saklanır. Ölçüler DXF'te doğru konumlarıyla yazıldığından bu yalnız sonraki komutların aralığını etkiler.
- Yay boyu ölçüsü (DAR'daki gibi) DXF'e gerçek ARC_DIMENSION değil, blok geometrisi olarak yazılır.
- Koordinat ölçüleri (DOR gibi) dünya eksenlerindedir; UCS döndürmesi uygulanmaz.
- Yeni komut adları komut satırının otomatik tamamlama listesinde görünmez (liste `src/main.js`'te yerleşik komutlardan kurulur); yazılınca ve **Araçlar ▾** menüsünden çalışır.
