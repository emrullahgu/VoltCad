# 3B dışa aktarma: glTF / GLB, STL, OBJ, 3MF

3B görüntüleyicide görünen model (3DFACE, kalınlıklı çizgi/daire/yay/polyline, EXTRUDE yüzleri, SOLID/TRACE, bloklar ve MINSERT dizileri, yükseklikteki 2B/3B eğriler) harici render, web görüntüleyici, BIM paylaşımı ve 3B baskı için dosyaya yazılır. Kod: `src/export3d.js` (saf dönüştürme, DOM'suz; testler `tests/export3d.test.js`), `src/ext/export3d.js` (komutlar, diyalog, menüler). Geometri, 3B görüntüleyiciyle aynı `collect3D` (`src/view3d.js`) fonksiyonundan alınır; ekranda ne görünüyorsa o aktarılır.

## Komutlar
- **3DEXPORT** (`EXPORT3D`, `3BDISAKTAR`, `3BAKTAR`): diyalog açar. `Dosya → Dışa aktar` menüsünde "3B model (glTF, STL, OBJ, 3MF)…", "3B model: OBJ + MTL…" ve "3B baskı: STL / 3MF…" olarak bulunur; son ikisi OBJOUT ve STLOUT komutlarını çalıştırır. Üst çubuktaki **Dışa aktar ▾** düğmesinde "3B model — glTF / GLB…", "3B baskı — STL / 3MF…" ve "3B model — OBJ + MTL…" vardır; üçü de diyaloğu o biçim seçili olarak açar. Seçenekler:
  - **Biçim**: glTF ikili (.glb), glTF (.gltf, tampon dosyaya gömülü tek dosya), STL ikili, STL ASCII, Wavefront OBJ + MTL, 3MF.
  - **Çıktı birimi**: mm, cm, m, inç, ft (STL/OBJ/3MF; varsayılan mm). glTF'de daima metredir (glTF 2.0 kuralı).
  - **Orijin**: *Çizim orijini (WCS 0,0,0)* — konum korunur; *Model merkezi* — XY sınır kutusunun ortası orijine, modelin tabanı Z = 0'a taşınır (dilimleyici tablası, büyük harita koordinatlı çizimler).
  - **Yalnız seçili nesneler**: Model'de seçim varsa yalnız onlar aktarılır (paftada seçim Model'e ait olmadığından tüm Model aktarılır).
  - **Serbest çizgileri dahil et** (glTF/OBJ): kalınlıksız çizgi, yay, polyline, yazı vb. tel geometri (glTF `LINES`, OBJ `l`). STL ve 3MF yalnız yüz taşır.
  - **OBJ: Y ekseni yukarı** (varsayılan açık; Blender, three.js, Unity için) ve **OBJ: .mtl dosyasını da kaydet** (renkler).
  - Ayarlar tarayıcıda hatırlanır.
- **-3DEXPORT**: komut satırı sürümü (script/LISP `(command "-3DEXPORT" "GLB")`): `Biçim [GLB/GLTF/STL/STLA/OBJ/3MF] <son>`; diğer ayarlar diyalogda son kullanılanlardır.
- **STLOUT** (AutoCAD; `STLAKTAR`): `İkili STL dosyası oluşturulsun mu? [Evet/Hayır] <Evet>` (`E`/`H`, `Y`/`N` da olur). Seçim varsa yalnız seçim, yoksa tüm Model. Birim ve orijin diyalogdaki son ayarlardır.
- **OBJOUT** (`OBJVER`): 3DEXPORT diyaloğunu OBJ biçimi seçili olarak açar.

Kayıt, uygulamanın ortak kaydetme yardımcısıyla yapılır (masaüstünde Kaydet penceresi, tarayıcıda indirme). Dosya adı çizim adından türetilir.

## Biçimler ve eşleme
| Biçim | Birim | Yukarı | Katman | Renk | Çizgi |
|---|---|---|---|---|---|
| glTF / GLB | m | Y | düğüm (node), kök düğüm altında | PBR malzeme (`baseColorFactor`, çift yüzlü, metallic 0, roughness 0,9) | `mode 1` (LINES) |
| STL ikili / ASCII | mm (seçilebilir) | Z | — | — | — |
| OBJ + MTL | mm (seçilebilir) | Y (seçilebilir) | `o` / `g` | `usemtl renk_rrggbb` + MTL `Kd` | `l` |
| 3MF | mm (seçilebilir) | Z | nesne (`object`, ad = katman) | `basematerials` (`displaycolor`), üçgen başına `pid/p1` | — |

- Renk: nesnenin ACI / gerçek rengi; ByLayer'da katman rengi; blok içi ByBlock'ta INSERT rengi (2B/3B görünümle aynı kural). Kapalı/donuk katmanlar ve görünmez nesneler aktarılmaz.
- Birim: `ölçek = INSUNITS_metre / çıktı_birimi_metre` (INSUNITS tablosu: AutoCAD DXF Reference, `$INSUNITS` 1–21; 0, 22–24 ve tanımsız → mm kabul edilir ve uyarı verilir: böyle çizimde önce UNITS ile birimi düzeltin). Örnek: metre çizim → STL mm: ×1000.
- Eksen: Y-yukarı biçimlerde (x, y, z) → (x, z, −y) (sağ el sistemi korunur).
- glTF konumu: köşeler modelin merkezine göre float32 yazılır, merkez kök düğümün `translation` değerinde (JSON, float64) tutulur → büyük koordinatlı çizimlerde hassasiyet kaybı olmadan WCS konumu korunur. *Model merkezi* seçilirse öteleme yoktur.
- **GLB / glTF:** MALZEME ataması varsa yüzler nesne, blok, katman ve proje önceliğine göre PBR malzemesi alır. Aynı renkte farklı malzemeler ayrı ilkel olarak yazılır. Geçirgenlik, kırılma indisi, vernik ve ışımada gereken `KHR_materials_*` uzantıları bildirilir. Doku başvurusu varsa uyarı verilir. Atamasız yüzler ve çizgiler çizim rengini kullanır.
- Renk uzayı: glTF `baseColorFactor` doğrusal (linear) olduğundan sRGB → doğrusal dönüşüm: c ≤ 0,04045 ise c/12,92, değilse ((c + 0,055)/1,055)^2,4. MTL `Kd` sRGB/255 yazılır.
- Normaller: STL'de her üçgen için n = (B − A) × (C − A) / |…|. glTF'de normal yazılmaz; glTF 2.0 gereği istemci düz (flat) normal hesaplar (CAD yüzleri için doğru görünüm).

## Ağ hazırlığı (algoritma)
1. `collect3D` üçgen ve çizgi parçalarını katman + renk anahtarıyla gruplar (aynı katmanda farklı renkler ayrı gruptur).
2. Köşe kaynaştırma: her grupta dönüştürülmüş köşeler çıktı biriminde 1e-6 ızgarasına yuvarlanan anahtarla birleştirilir (OBJ/3MF/glTF indeksli yazılır; kutu duvarı 8 köşe).
3. Bozuk üçgen ayıklama: iki köşesi aynı olan ya da sıfır alanlı (yükseklik ≤ 1e-9 × en uzun kenar, |AB × AC|² ≤ 1e-18·L⁴) üçgenler atlanır, sayısı uyarıda bildirilir (dilimleyiciler bozuk üçgende hata verir).
4. Aynı çizgi parçası bir kez yazılır; kullanılmayan köşeler atılır.
5. glTF indeksleri 65 535 köşeye kadar `UNSIGNED_SHORT`, üstünde `UNSIGNED_INT`; tüm bufferView'lar 4 bayta hizalı, `POSITION` accessor `min/max` float32 veriden hesaplanır.

## Dosya yapıları
- **GLB**: 12 bayt başlık (`glTF`, sürüm 2, toplam uzunluk) + JSON parçası (boşlukla 4'e tamamlanır) + BIN parçası (sıfırla tamamlanır). **.gltf**: tampon `data:application/octet-stream;base64,…` olarak gömülü tek dosya. `asset.extras.voltcad` içinde INSUNITS, birim ve yukarı ekseni yazılır.
- **STL ikili**: 80 bayt başlık (`solid` ile başlamaz; ASCII sanılmasın) + uint32 üçgen sayısı + üçgen başına 50 bayt (normal, 3 köşe float32 LE, uint16 öznitelik 0). **ASCII**: `solid ad` / `facet normal` / `outer loop` / `vertex` (üstel gösterim) / `endsolid ad`.
- **OBJ**: `mtllib ad.mtl`, katman başına `o`, ardından `v`, `g`, `usemtl`, `f a b c`, `l a b` (1 tabanlı genel indeks); sayılar 6 ondalık, üstel gösterim yok.
- **3MF** (3MF Core Specification): ZIP içinde `[Content_Types].xml`, `_rels/.rels` (hedef `/3D/3dmodel.model`) ve `3D/3dmodel.model` (`unit="millimeter"` vb., `Title`/`Application`/`CreationDate` üst verisi, `basematerials id=1`, katman başına `object type="model"`, `build/item`). ZIP: three.js ile gelen fflate (MIT).

## Testler
`tests/export3d.test.js` çıktıları geri okur: STL ikili üçgen sayısı ve dosya boyu (84 + 50n), birim normaller, metre → mm ölçeği; STL ASCII facet/vertex sayısı; OBJ köşe/yüz/çizgi sayısı, indeks sınırları, MTL malzemeleri, Y/Z-yukarı; 3MF ZIP içeriği (`3D/3dmodel.model`), üçgen/nesne/malzeme sayısı, XML kaçışları; glTF JSON geçerliliği (başvurular, accessor min/max, indeks sınırları, hizalama), kök öteleme, metre ve Y-yukarı, doğrusal renk; GLB başlık/parça yapısı, 32 bit indeks; yalnız seçim, kapalı katman, ByBlock rengi, bozuk üçgen, 3DSOLID uyarısı; ayrıca three.js `GLTFLoader`, `STLLoader`, `OBJLoader` ile geri yükleme.

## Sınırlamalar
- 3DSOLID/REGION/BODY (ACIS) yüzleri 3B görünümdeki ağıyla aktarılır ([acis3d.md](acis3d.md)). ACIS verisi hiç okunamayan nesne ve çözülemeyen (spline / NURBS) yüz sayısı uyarıda bildirilir; eksik yüzün yeri dosyada açık kalır. Yüzler arasında tam su geçirmez ağ gerekiyorsa (3B baskı) önce CONVTOSOLID.
- Yüz yönü (normal yönü) çizimdeki köşe sırasına bağlıdır, tutarlı dışa bakan yön ve su geçirmezlik (manifold) garanti edilmez: 3DFACE/kalınlık ağları açık kabuk olabilir. glTF malzemeleri bu nedenle çift yüzlüdür; dilimleyiciler (PrusaSlicer, Cura, Bambu Studio) genellikle onarır. Su geçirmezlik onarımı (manifold) ileriki dalgada.
- Kalınlıksız 2B nesneler (yazı, tarama sınırı, ölçü) yalnız çizgi olarak (glTF/OBJ) aktarılır; dolu tarama ve yazı yüzeyi üretilmez. Daire/yay 3B görünümdeki gibi çokgenle yaklaşık alınır.
- STL ve 3MF'e renk/katman bilgisi STL'de hiç, 3MF'te yalnız temel malzeme olarak gider; dokular, ışıklar ve kameralar aktarılmaz.
- STL float32'dir: çizim orijininden çok uzak (> 10⁶ çıktı birimi) koordinatlarda hassasiyet düşer, uyarı verilir — *Model merkezi* seçin.
- Paftadan (kâğıt alanı) çalıştırıldığında her zaman Model aktarılır.
