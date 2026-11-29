# PDFIMPORT — PDF katmanları, yay/daire tanıma, çizgi kalınlığı ve yazı

Vektörel PDF içeriği CAD nesnelerine çevrilir. Dalga 2 ile içe aktarma AutoCAD `PDFIMPORT` davranışına
yaklaştırıldı: PDF katmanları (OCG) çizim katmanı olur, Bezier eğrilerinden yay/daire/elips tanınır, çizgi kalınlığı,
renk ve kesik çizgi deseni korunur, uç uca değen parçalar polyline olarak birleştirilir, yazılar boyut/açı/renkle
gelir, düz dolgular SOLID tarama olur.

- Motor (saf, DOM'suz): `src/pdfimport2.js` — testler `tests/pdfimport2.test.js`
- Diyalog, komutlar, sistem değişkenleri: `src/ext/pdfimport2.js`
- Eski API: `src/pdfimport.js` `importPdf()` artık yeni motoru çağırır; `{legacy: true}` ile eski motor (yedek) çalışır.
  Eski API'nin varsayılanı korunur: `fills` verilmezse dolgular kapalı çizgi olarak gelir.

## Komutlar

| Komut | Ne yapar |
|---|---|
| `PDFIMPORT` (AutoCAD), `PDFICEAKTAR`, `PDFIÇEAKTAR`, `PDFAL` | PDF dosyası seçtirir, seçenek diyaloğunu açar ve içe aktarır. |
| Dosya bırakma / "İçe aktar ▾ → PDF içe aktar" | Aynı diyalog. |
| `PDFIMPORTLAYERS` | Katman kipi (aşağıda). `SETVAR` ve LISP `(getvar)`/`(setvar)` ile de okunur/yazılır. |
| `PDFIMPORTFILTER` | Neyin alınacağı (bit kodu, aşağıda). |

Değişkenler ve son kullanılan ölçek/katman öneki/dönme/tolerans tarayıcıda saklanır (AutoCAD'de de kullanıcı
ayarıdır, çizime yazılmaz). Diyalogda yapılan seçim değişkenlere geri yazılır.

### Diyalog seçenekleri

| Alan | Açıklama |
|---|---|
| Sayfa(lar) | `1`, `1-3`, `2,5`, `8-` (sona kadar), `*`/`tümü`. Birden çok sayfa soldan sağa, aralarında kâğıtta 10 mm boşlukla yerleştirilir. |
| Ölçek (1:N) | PDF 1:N ölçekli çizilmişse N; kâğıt ölçüsünde almak için 1. |
| Ekleme noktası X, Y | Sayfanın sol alt köşesinin (kırpma kutusu) çizimdeki yeri. |
| Dönme (°) | Ekleme noktası etrafında dönme (CCW). |
| Katmanlar | **PDF katmanları (OCG)** · **Nesne türüne göre** · **Tek katman** · **Renge göre** (`PDFIMPORTLAYERS` = 0/1/2/3). |
| Katman adı / öneki | Nesne türü ve renk kipinde önek (`PDF`, `PDF-DOLGU`, `PDF-YAZI`, `PDF-FF0000`), tek katman kipinde katman adı. |
| Alınacak PDF katmanları | PDF'te OCG varsa listelenir; işareti kaldırılan katmanın içeriği alınmaz. |
| Vektörel geometri, Yazılar, Düz dolgular, Çizgi kalınlıkları, Birleştirme, Yay tanıma, Çizgi tipi | `PDFIMPORTFILTER` bitleri. |
| Yay toleransı | Kâğıt üzerinde mm (varsayılan 0,05 mm). |

### PDFIMPORTLAYERS

| Değer | Kip | Katman |
|---|---|---|
| 0 (varsayılan) | PDF katmanları | Her OCG adı bir katman (AutoCAD'de yasak `< > / \ " : ; ? * \| = `` ` `` ,` karakterleri `_` olur). Gizli (OFF) OCG → **kapalı** katman. OCG dışındaki içerik nesne türü katmanlarına gider (PDF'te OCG yoksa 1 ile aynı). |
| 1 | Nesne türü | Geometri `PDF`, dolgu `PDF-DOLGU`, yazı `PDF-YAZI` (önceki sürümün davranışı). |
| 2 | Tek katman | Her şey `Katman adı` alanındaki katmana. |
| 3 | Renge göre (VoltCAD) | `ÖNEK-RRGGBB`; katman rengi PDF rengidir (siyah → beyaz/ACI 7), nesneler ByLayer. |

### PDFIMPORTFILTER (bit kodu)

AutoCAD ile aynı anlamdaki bitler: 1 vektörel geometri, 2 yazı, 4 raster (desteklenmez, yok sayılır), 8 çizgi
kalınlığı, 16 doğru/yay birleştirme, 32 düz dolgu → tarama. VoltCAD ek bitleri: 64 yay/daire/elips tanıma, 128 kesik
çizgi → çizgi tipi. Varsayılan `251` (= 1+2+8+16+32+64+128).

## Algoritmalar

### Koordinatlar ve ölçek

pdf.js işlem listesi (`page.getOperatorList()`) okunur. Kullanıcı uzayından sayfa uzayına: `D = F · V · CTM`;
V pdf.js görünüm dönüşümü (`page.getViewport({scale: 1}).transform`, `/Rotate` ve kırpma kutusu dahil), F = y
eksenini yukarı çeviren `[1 0 0 −1 0 H]`. Çizime: `P = O + R(θ) · (D + [ofsetₓ, 0]) · k`,
`k = (25,4 / 72) · N / birim_mm` (1 pt = 1/72 inç, PDF 32000-1:2008 §8.3.2.3; birim_mm: INSUNITS). Benzerlik
dönüşümü olduğundan daire daire, yay yay kalır.

### Yay / daire tanıma (Bezier)

Alt yol doğru (`l`) ve kübik Bezier (`c`, PDF §8.5.2.2; ikinci derece eğriler kübiğe yükseltilir) parçalarına
ayrılır. Ardışık Bezier parçaları açgözlü biçimde en uzun "yay koşusu"na genişletilir; her denemede:

1. Her parçadan 8 örnek: `B(t) = (1−t)³P₀ + 3(1−t)²tP₁ + 3(1−t)t²P₂ + t³P₃`.
2. Başlangıç: ilk–orta–son örneğin çevrel çemberi (tam dairede 0, ⅓, ⅔); ardından Gauss–Newton ile geometrik en
   küçük kareler `min Σ(|pᵢ − c| − r)²` (Chernov 2010, *Circular and Linear Regression*, §4; cebirsel başlangıç için
   Kåsa 1976).
3. Kabul: en büyük radyal sapma ≤ `min(tol, max(0,01·r, 0,001 pt))`, açısal ilerleme tek yönlü (S eğrisi reddedilir),
   toplam açıklık ≤ 2π, r ≤ 10⁴ × kiriş (aksi doğrudur).

Standart 4 parçalı daire (κ = 0,5523) yaklaşımının hatası r'nin %0,027'sidir; varsayılan tolerans bunu rahatça
kabul eder. Sonuç:

- Alt yolun tamamı tek yay ve 2π ise **CIRCLE**; açık tek yay **ARC**.
- Karma yolda yay parçası polyline **bulge**'ı olur: `b = tan(φ/4)` (φ işaretli açıklık, CCW > 0; DXF kod 42).
  |φ| > π ise yay ortadan iki köşeye bölünür.
- Yay olmayan Bezier toleransla doğru parçalarına bölünür (parça sayısı `≈ 1,5·√(sapma/tol)`, 2–64).

### Elips

Bütün alt yol tek yay değilse genel konik uydurulur: `Ax² + Bxy + Cy² + Dx + Ey + F = 0`, `A + C = 1` kısıtıyla
normalize koordinatlarda doğrusal en küçük kareler (Bookstein 1979 / Fitzgibbon 1999 ailesi cebirsel uydurma).
`B² − 4AC < 0` olmalı; merkez `[2A B; B 2C]·[x y]ᵀ = −[D E]ᵀ`, yarı eksenler `√(−F₀/λᵢ)` (λᵢ: `[[A, B/2], [B/2, C]]`
özdeğerleri). Kabul: ışın boyunca uzaklık `|1 − 1/ρ|·|p − c|` ≤ tolerans, parametre ilerlemesi tek yönlü. Sonuç
**ELLIPSE** (büyük eksen vektörü, eksen oranı, başlangıç/bitiş parametresi = eksantrik anomali; tam elipste 0…2π).
Tipik kaynak: PDF'te daire çizilip CTM ile tek eksende ölçeklenmesi.

### Çokgenle çizilmiş daire / yay (tesselasyon)

Pek çok CAD çıktısı (VoltCAD'in kendi PDF'i dahil) daireyi kısa doğrularla çizer. Yalnız doğrulardan oluşan alt yol;
köşelerin tamamı uydurulan daireye toleransla oturuyor, açı adımları tek yönlü, en büyük adım ≤ 2,05 × en küçük adım,
kapalıda ≥ 16 kenar ve adım ≤ 25°, açıkta ≥ 8 kenar ve adım ≤ 12° ise CIRCLE / ARC olur. Düzgün altıgen, sekizgen
gibi şekiller bu koşullara uymaz ve polyline kalır.

### Çizgi kalınlığı, renk, çizgi tipi

- Kalınlık: `w_mm = w · √|det(CTM)| · 25,4/72` → en yakın DWG lineweight değeri (0,05 … 2,11 mm). 0 (ince çizgi) →
  ByLayer. Kalınlık kâğıt ölçüsüdür; içe aktarma ölçeğiyle büyümez.
- Renk: siyah → ByLayer (koyu arka planda beyaz görünür, önceki davranış), beyaz → ACI 7, ACI 1–9 ile birebir aynı
  renkler ACI, diğerleri gerçek renk (DXF 420).
- Kesik çizgi (`d`, PDF §8.4.3.6): dizi tekse iki kez tekrarlanır; en çok 12 öğe. Desen çizim birimine çevrilir
  (`öğe · √|det| · k`; + çizgi, − boşluk, 0 nokta) ve `PDF_KESIK1`, `PDF_KESIK2`… çizgi tipi olarak eklenir. Çizimin
  LTSCALE'i 1 değilse nesnenin çizgi tipi ölçeği `1/LTSCALE` olur (kâğıttaki desen boyu korunur). Ad çakışırsa
  `_2`, `_3` eklenir.

### Birleştirme

Aynı katman, renk, kalınlık ve çizgi tipindeki açık parçalar uç uca eklenir (tolerans kâğıtta 0,02 mm). Yalnız tam
iki parça ucunun buluştuğu düğümlerde birleşilir; T ve X kavşaklarında parçalar ayrı kalır (yanlış zincir olmaz). Ters
yönde eklenen parçanın bulge işaretleri çevrilir. Başlangıca dönen zincir kapalı polyline olur; yalnız aynı daireye ait
yaylardan oluşan kapalı zincir CIRCLE olur. Doğrusal ara köşeler kaldırılır; iki köşeli sonuç LINE / ARC olur.

### PDF katmanları (OCG)

`pdf.getOptionalContentConfig()` grupların adını ve görünürlüğünü verir (PDF §8.11). İşlem listesindeki
`beginMarkedContentProps('OC', {type: 'OCG', id})` / `endMarkedContent` yığını izlenir; iç içe durumda en içteki grup,
OCMD'de ilk grup kullanılır (görünürlük ifadesinin mantığı katman atamasında yok sayılır). Form XObject ve açıklama
görünümlerindeki `/OC` de aynı yoldan gelir. Yazılar için ayrıca bkz. aşağı.

### Yazılar

Metin `page.getTextContent()` ile alınır (Unicode, birleşik parçalar). Her parçanın dönüşümünden: konum, yükseklik
`= yazı boyutu × k × 0,716` (Helvetica büyük harf yüksekliği/em; önceki sürümle aynı), dönme açısı ve genişlik oranı
(yatay/dikey ölçek farkı %1'den büyükse `xScale`). Renk, katman ve görünürlük için işlem listesindeki yazı durumu
(Tm, Td, TD, T*, TL, Tc, Tw, Tz, Ts, Tr; PDF §9.3–9.4) izlenip her `Tj/TJ`'nin başlangıç noktası kaydedilir; yazı
parçası en yakın kayda (≤ ½ yazı boyu) eşlenir. Görünmez yazı (Tr 3 / 7, ör. taranmış PDF'lerin OCR katmanı) alınmaz.

### Dolgular

`f`, `f*`, `B`, `b` dolguları HATCH SOLID olur; sınırlar yukarıdaki parçalamayla oluşturulur (yaylar bulge'lı
köşe, tam daire iki yarım daire, elips çokgen). Sayfanın ≥ %90'ını kaplayan tek halkalı beyaz dolgu sayfa arka planı
sayılıp atlanır. "Düz dolgular" kapalıysa dolgu sınırı kapalı çizgi olarak gelir.

## Sınırlar

- Raster resimler, gölgeleme (shading) ve desenli dolgular alınmaz (resim altlık için `IMAGE`).
- Kırpma yolları (`W n`) uygulanmaz: kırpılmış içerik tümüyle gelir.
- Saydamlık, uç/birleşim biçimi, gerçek yazı tipi alınmaz; yazılar varsayılan yazı stiliyle TEXT olur. SHX
  yazıların çizgi olarak çizildiği PDF'lerde yazı geometri olarak gelir (yazıya geri çevirme yok).
- Ölçü, blok, tarama deseni gibi CAD anlamı PDF'te yoktur; yalnız geometri, katman ve görünüm bilgisi gelir.
- Kesik çizgi deseni yalnız PDF `d` operatörüyle verilmişse çizgi tipi olur; ayrı ayrı çizilmiş tire parçaları
  birleştirilmez (AutoCAD'in "collinear dashes" çıkarımı yok).
- 2 parçalı (yarım daire) Bezier yaklaşımları ~%1,8 hata taşıdığından küçük toleranslarda polyline kalabilir;
  toleransı artırarak tanınabilir.
- En çok 300 000 nesne alınır.

## Programlama arayüzü

```js
import { importPdf2, openPdf, inspectPdf, importPdfDoc, applyPdfImport } from './pdfimport2.js';
const r = await importPdf2(arrayBuffer, { pages: '1-2', scale: 100, units: 4, layers: 'ocg' }, pdfjs);
applyPdfImport(doc, r);              // katman (gizli OCG → kapalı) ve çizgi tipi tanımları
doc.addEntities('PDF içe aktar', r.entities);
// r: {entities, pages, page, pageList, texts, stats, layers, linetypes, ocgs}
```

Eklenti API'si: `registerFileImporter(uzantı, (ad, buffer, {path, ensureDrawing, busy}) => …)` (`src/ext-api.js`,
`// ---- d2/pdfimport2 ----` bloğu) — `main.js openAny` kayıtlı içe aktarıcıyı yerleşik olandan önce dener.
