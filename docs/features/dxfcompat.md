# DXF uyumluluğu: XDATA, ARC_DIMENSION, tablo

DXF 2004 (AC1018) kaydında VoltCAD'e özgü veriyi taşır ve dosya LibreDWG ile yeniden açılırken geri yükler. <!-- geliştirici -->Mantık `src/dxfcompat.js`, kayıt `src/ext/dxfcompat.js`. Yazım ve okuma için yalnız `registerDxfWriter`, `registerDxfFinalizer` ve `registerLoadHook` kancaları kullanılır.<!-- /geliştirici --> Gidiş-dönüş için çekirdekte iki küçük düzeltme yapıldı: yay uzunluğu ölçüsünün aynalanması (`document.js`) ve LibreDWG'nin yinelenen ATTRIB'lerinin atılması (`normalize.js`).

**Komutlar:** `XDLIST` / `XVERI`: seçili nesnelerin VOLTCAD XDATA'sı, DXF 2004'te nasıl yazılacağı ve kaynak dosyadaki diğer XDATA adları. `DXFUYUM` / `DXFCOMPAT` (**Araçlar → Bakım ve tanılama** menüsünde de var): çizim geneli sayım ve son açılan dosyada geri yüklenenler.

## (a) XDATA (`1001 VOLTCAD`)
- Alanlar: `_circuit` (linye güzergâhı ↔ devre), `_circuitLabel` (devre etiketi), `_autoScale` (antet otomatik ölçeği), `_state` (dinamik blok durumu; INSERT'te dinamik blok adı `block` ile birlikte yazılır).
- Biçim: anahtar ve değer çiftleri; ikisi de `1000` dizgisi. Geri kurma işaretinde ayrıca `1040` gerçel, `1070` mantıksal ve `1010` nokta kullanılır. XDATA varlığın kendi grup kodlarının sonuna eklenir (ATTRIB/SEQEND'den önce).
- APPID kaydı yalnız XDATA yazıldığında eklenir. AutoCAD DXF başvurusuna göre `1000` dizgisi en çok 255 bayttır; daha uzun değer yazılmaz.
- <!-- geliştirici -->Okuma: libredwg-web 0.9.4 `convert()` XDATA'yı veriyor, ancak R2004 dosyalarında uygulama adı UTF-16 olarak bozuk okunuyor ('VOLTCAD' → '佖呌䅃D…').<!-- /geliştirici --> Ad bayt bayt çözülür. Dizgilerdeki `\U+XXXX` kaçışları da çözülür.
- Güvenlik denetimi: etiket yazısı başka CAD'de değişip artık devre anahtarıyla başlamıyorsa `_circuitLabel`, ekleme başka bloğa çevrildiyse (ad `dinamik_durum` statik adıyla eşleşmiyorsa) `_state` uygulanmaz.
- Dinamik bloklar: yerleşik semboller (`VC_DIN_*`) tam tanımıyla, özel dinamik bloklar ise dosyadaki statik durum bloklarından yeniden kurulur.
- <!-- geliştirici -->Öznitelikler: libredwg-web (DWG ve DXF) INSERT'e bağlı ATTRIB'leri hem `INSERT.attribs` içinde hem de aynı tanıtıcıyla üst düzey varlık olarak veriyor.<!-- /geliştirici --> <!-- geliştirici -->Üst düzey kopya `normalize.js`'te atılır; önceden model alanına ayrı yazı olarak düşüyor (paftadaki antet öznitelikleri dahil) ve her DXF gidiş-dönüşünde çoğalıyordu.<!-- /geliştirici -->

## (b) Yay uzunluğu ölçüsü → yerel ARC_DIMENSION
- Ölçü: L = r·θ. r = |firstPoint − centerPoint|; θ, firstPoint'ten arcPoint'e saat yönü tersinde ölçülen radyan cinsinden yay açısıdır (0 < θ ≤ 2π). Grup 42'ye (gerçek ölçü) L yazılır; DIMLFAC uygulanmaz.
- Yazım:
  - `dimtype` 37 (5 | 32): ezdxf 1.4.5 `ArcDimension`'a göre R2013'e kadar 5.
  - Noktalar: 10 ölçü yayı konumu, 11 yazı ortası, 13/14 yay uçları, 15 merkez.
  - *D bloğu ve `CLASS ARC_DIMENSION` (90 = 1025, 281 = 1) eklenir.
  - 40/41'e yay başı/sonu açısı (rad) yazılır, 70 (kısmi) = 0. ezdxf bu alanlara 0 yazar ve anlamlarını belirsiz kabul eder; bu değerler AutoCAD'de doğrulanmadı.
- Doğrulama (testler): ezdxf `recover` ve `audit` 0 hata; ezdxf `ArcLengthDimension` ölçüsü r·θ ile aynı (r = 1000, θ = π/2 → 1570,796; r = 10, θ = 3π/2 → 47,124). ezdxf `get_measurement()` bu tür için açıyı verir (90°).
- Aynalama (MIRROR / ayna matrisi): ölçü firstPoint'ten arcPoint'e saat yönü tersinde tanımlı olduğundan aynada iki uç yer değiştirir (`document.js` `transformEntity`); aksi hâlde tümler yay (2π − θ) ölçülüyordu.
- <!-- geliştirici -->libredwg-web ARC_DIMENSION nesnesini okumuyor (nesne atlanıyor).<!-- /geliştirici --> Bu yüzden *D bloğuna `Defpoints` katmanında bir POINT konur; XDATA'sı ölçü tanımını ve model/pafta bilgisini taşır. Yeniden açılışta ölçü düzenlenebilir VoltCAD ölçüsü olarak geri kurulur ve blok silinir.

## (c) Tablolar → anonim blok + INSERT
- Seçim gerekçesi: ezdxf 1.4.5'te ACAD_TABLE R2007 öncesine dışa aktarılmıyor (`MIN_DXF_VERSION_FOR_EXPORT = R2007`). Hücre okuma/yazma da boş (`load_table` ve `export_table` yalnızca `pass`). Yerel ACAD_TABLE bu yüzden ezdxf ile doğrulanamaz; güvenli seçenek anonim blok + INSERT'tir.
- <!-- geliştirici -->Yükleme: DWG'deki ACAD_TABLE'ın `*T` bloğu libredwg'nin verdiği blok kaydı tanıtıcısından bulunur.<!-- /geliştirici --> Blok tabloya göre yerel koordinatlardadır; ekleme noktası ve yatay yön INSERT'e aktarılır, blok `*U` adıyla taşınır. Tablo artık görünür ve tek nesne olarak seçilir (X ile parçalanabilir).
- Yazım: dönüştürülmemiş ACAD_TABLE (ör. eski .vcad) INSERT + anonim bloğa çevrilir; `_xf` taşıma/döndürmesi INSERT'e katlanır.

## Sınırlamalar
- AutoCAD ölçüyü yeniden oluşturursa (düzenleme) işaret noktası silinir ve ölçü VoltCAD'de açılmaz. Başka programların yay uzunluğu ölçüleri (ARC_DIMENSION) görünmez.
- <!-- geliştirici -->Başka yazıcıların ham 8 bitlik (kod sayfası) XDATA karakterleri libredwg'den U+FFFD olarak gelir.<!-- /geliştirici --> VoltCAD ASCII dışı her karakteri `\U+XXXX` olarak yazar.
- Özel dinamik bloklarda yalnız çizimde kullanılan durumlar geri gelir.
- XDATA yalnız model alanı ve pafta varlıklarından geri yüklenir; blok tanımlarının içindeki nesnelere yazılan XDATA (ör. iç içe dinamik blok eklemesi) okunur ama uygulanmaz.
- Paftadaki yay uzunluğu ölçüsü DXF'te bulunduğu paftayla eşlenir: pafta yeniden adlandırılsa da ölçü paftasında kalır. DWG'de pafta adıyla eşlenir; pafta başka CAD'de yeniden adlandırılırsa ölçü model alanına (pafta koordinatlarıyla) geri kurulur.
- ARC_DIMENSION 40/41 (yay başı/sonu parametresi) değerleri AutoCAD ile doğrulanmadı (bkz. (b)); ezdxf ölçümü 13/14/15 noktalarından hesaplar.
- Diğer uygulamaların XDATA'sı okunur ama yeniden yazılmaz. R12 yazımında (`dxfwriter.js`) XDATA yoktur.
- DXF'ten okunan ACAD_TABLE'da libredwg'nin vermediği konum, yön ve blok adı ham metinden tamamlanır (`src/dxf/tablefill.js`); tablo modelini <!-- geliştirici -->`src/table/dxf.js` <!-- /geliştirici -->kaydın kendisinden çözer ve tablo düzenlenebilir gelir. Kayıt kuralları: [tablo.md](tablo.md).
