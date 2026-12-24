# Tarama 2: .PAT desenleri, gradyan dolgu, ilişkili tarama, HATCHEDIT, yol boyunca tarama

Kod: `src/hatchpat.js` (saf: .PAT ayrıştırma/yazma, yerleşik desenler, desen çizgisi üretimi, adalar, gradyan boyası, PDF gölgeleme, DXF 450–470) · `src/hatchassoc.js` (saf: ilişkili tarama, sınır yolları, yol boyunca şerit, XDATA saklama) · `src/hatchdraw.js` (Canvas 2D çizimi, `renderer.js` çağırır) · `src/ext/hatch2.js` (komutlar, sistem değişkenleri, iletişim kutusu, kancalar) · testler `tests/hatch2.test.js`.

## Komutlar
| Komut (AutoCAD) | Türkçe takma ad | İş |
|---|---|---|
| **H / BH / HATCH** | TARA | İç nokta ya da kapalı nesne seçimi (LWPOLYLINE/POLYLINE kapalı, CIRCLE, tam ELLIPSE, kapalı SPLINE, ucu başına değen polyline), Enter → genişletilmiş tarama iletişim kutusu |
| **GD / GRADIENT** | GRADYAN | Aynı araç; iletişim kutusu gradyan türünde açılır |
| **HE / HATCHEDIT** | TARADUZENLE | Seçili (ya da sonradan seçilen) taramaları düzenler. Taramaya **çift tıklama** da açar |
| **HATCHPATH** | TARAYOL, YOLTARA, YOLBOYUNCATARA | Kapalı sınır olmadan, bir yol nesnesi boyunca verilen genişlikte şerit tarama |
| **PATLOAD** | DESENYUKLE | `.PAT` dosyasını kullanıcı kütüphanesine yükler (tarayıcıda saklanır) |
| **PATSAVE** | DESENKAYDET | Kullanıcı kütüphanesini (boşsa yerleşik desenleri) `.PAT` olarak kaydeder |

### HATCH istem seçenekleri
- **AS** — ilişkili tarama aç/kapa (HPASSOC). **AD** — ada algılama Normal → Dış → Yok say (HPISLANDDETECTION).
- **T** — boşluk toleransı (HPGAPTOL, `docs/features/gaptol.md`) — eskisi gibi.

### HATCHPATH istem seçenekleri
- **G / W** — şerit genişliği (`G 25` doğrudan değer de olur). **H / J** — hizalama döngüsü; doğrudan **O/C** orta, **S/L** sol, **SA/R** sağ (yol yönüne göre).
- Yol nesneleri: LINE, ARC, CIRCLE, LWPOLYLINE, POLYLINE2D (yaylı köşeler dahil), ELLIPSE, SPLINE. İlk yolda desen iletişim kutusu açılır; aynı komuttaki sonraki yollar aynı ayarla taranır.

### İletişim kutusu (HATCH, GRADIENT, HATCHEDIT ortak)
Tür (Desen / Kullanıcı tanımlı / Dolu / Gradyan), desen listesi (yerleşik, yüklenen `.PAT`, HATCHEDIT'te "çizimdeki tanım"), `.PAT yükle…`, ölçek (kullanıcı tanımlıda çizgi aralığı), açı, **Çift** (kullanıcı tanımlı: +90° ikinci aile), gradyan adı/açısı/1.–2. renk/**Tek renk** + ton kaydırıcısı/**Ortalanmış**, **desen orijini** (geçerli 0,0 · sınır sol alt/sağ alt/sol üst/sağ üst/merkez · belirtilen X,Y), ada algılama, **İlişkili**, **Ayrı taramalar**, canlı önizleme.

HATCHEDIT ayrıca:
- Birden çok tarama seçiliyse ilk düzenlenebilir taramanın ayarlarıyla açılır. Uygulama anında görünür ve kilitsiz olan taramalar düzenlenir.
- Kütüphanede olmayan (ör. DWG'den gelen) desen "çizimdeki tanım" olarak listelenir; ölçek/açı değişimi bu tanımın birim desenine ters dönüşümle (aşağıda) uygulanır; **Kütüphaneye ekle** ile kalıcılaşır.
- **Ayrı taramalar**: her dış halka kendi doğrudan adalarıyla ayrı HATCH olur. İlişki kaydı bölünür, parçalar aynı gruplarda kalır. İlk parça özgün tutamacı ve çizim sırasındaki yeri korur.
- İlişkisiz taramada **İlişkili** işaretlenirse sınır yolu başına aynı biçimli (kutu ve alan eşleşen) kapalı nesne aranır; hepsi bulunursa yeniden ilişkilendirilir.

## Sistem değişkenleri (SETVAR, `(getvar)`/`(setvar)`, komut satırında adı)
| Ad | Tür | Varsayılan | Anlam |
|---|---|---|---|
| HPNAME | dizgi | ANSI31 | Varsayılan desen (`SOLID`, `_USER` dahil) |
| HPSCALE / HPANG | gerçek | 1 / 0 | Desen ölçeği / açısı (derece) |
| HPSPACE / HPDOUBLE | gerçek / tam | 1 / 0 | Kullanıcı tanımlı aralık / çift |
| HPASSOC | tam | 1 | İlişkili tarama |
| HPISLANDDETECTION | tam | 1 | 0 Normal, 1 Dış, 2 Yok say |
| HPSEPARATE | tam | 0 | Birden çok sınırda ayrı taramalar |
| GFNAME | tam | 1 | 1 LINEAR, 2 CYLINDER, 3 INVCYLINDER, 4 SPHERICAL, 5 INVSPHERICAL, 6 HEMISPHERICAL, 7 INVHEMISPHERICAL, 8 CURVED, 9 INVCURVED |
| GFANG / GFSHIFT | gerçek / tam | 0 / 0 | Gradyan açısı / 0 ortalanmış, 1 kaydırılmış |
| GFCLRSTATE | tam | 0 | 0 iki renk, 1 tek renk |
| GFCLR1 / GFCLR2 | dizgi | RGB 047,111,191 / RGB 255,255,255 | `RGB rrr,ggg,bbb` (ya da `#rrggbb`) |
| GFCLRLUM | gerçek | 1 | Tek renk tonu: 0 koyu (siyah) … 1 açık (beyaz) |

Değerler tarayıcıda saklanır (AutoCAD'de de kullanıcı profiline yazılır); iletişim kutusunda son kullanılan ayarlar varsayılan olur.

## .PAT biçimi ve desen kütüphanesi
```
*AD[, açıklama]
açı, x-orijin, y-orijin, delta-x, delta-y [, kesik1, kesik2, …]
```
- `delta-x`: komşu çizginin kendi doğrultusundaki kayması (kesik evresi), `delta-y`: çizgiler arası dik uzaklık; kesik: **+ çizgi, − boşluk, 0 nokta**. `;` yorum (satır sonunda da), `;%TYPE=MODEL` yönergesi okunur. Satır başına öğe sınırı uygulanmaz (AutoCAD 6 öğe ister). Hatalı satır/desen atlanır ve raporlanır; `dy = 0` desen reddedilir.
- Yüklemede **İnç → mm** (PATLOAD komutunda soru, iletişim kutusunda `.PAT yükle…` yanındaki onay kutusu): `acad.pat` türü inç desenlerde tüm uzunluklar 25,4 ile çarpılır (açılar değil).
- **Yerleşik desenler VoltCAD için özgün olarak yazıldı**; Autodesk `acad.pat`/`acadiso.pat` içeriği kullanılmadı. `ANSI31`, `ANSI32`, `ANSI37`, `NET`, `LINE` adları eski VoltCAD sürümüyle uyum için korunan yalın geometrik tanımlardır (45° çizgi 3,175 aralık vb.). Ek desenler: `VC_YATAY`, `VC_DIKEY`, `VC_ISO_45`, `VC_ISO_CAPRAZ`, `VC_ISO_KESIK`, `VC_ISO_NOKTALI`, `VC_KARE10`, `VC_KARO45`, `VC_NOKTA`, `VC_KUM`, `VC_BETON`, `VC_TUGLA`, `VC_ZIKZAK`, `VC_TOPRAK`, `VC_KABLO`, `VC_TOPRAKLAMA`, `VC_PANO`. Birim mm; "ISO tarzı" yalnız ISO 128-50'deki ince 45° kesit taraması alışkanlığını anlatır, standart metni/tablosu kopyalanmadı.
- Arama sırası: kullanıcı kütüphanesi → yerleşik (aynı adlı yüklenen desen yerleşiği örter).

## Algoritmalar
### Desen → HATCH tanım çizgileri (QCAD `RPattern`/`RPatternLine`, GPL-3.0-or-later — fikir, kod kopyalanmadı)
Ölçek s, açı α, orijin O için her desen satırı:
- çizgi açısı a = a_pat + α; taban = O + R(α)·s·(x, y);
- kayma = s·(dx·d + dy·n), d = (cos a, sin a), n = (−sin a, cos a); kesikler × s.

DXF 53/43/44/45/46/49 bu dönüşmüş değerlerle yazılır (AutoCAD ile aynı gösterim: 45/46 dünya eksenlerinde kayma vektörü). HATCHEDIT için ters dönüşüm: a_pat = a − α; (x, y) = R(−α)·(taban − O)/s; dx = kayma·d/s; dy = kayma·n/s.

### Çizgi üretimi ve kırpma (ezdxf `render/hatching.py`, MIT — fikir, yeniden yazıldı)
Aile için d(p) = (p − taban)·n̂; k. çizgi d = k·adım (adım = |kayma·n̂|) üzerindedir.
1. Her halka köşesinin d değeri bir kez hesaplanır; her kenar yalnız **[min, max)** yarı açık aralığına düşen k sıralarını keser. Böylece tepe noktasından geçen çizgi yerel uçta 0 ya da 2, geçişte 1 kesişim alır — çift-tek sayım bozulmaz (eşkenar dörtgen testi).
2. Sıra başına kesişim parametreleri t sıralanır, (t₀,t₁), (t₂,t₃)… iç parçalardır (**çift-tek kural**: adalar kendiliğinden boş kalır).
3. Kesik: evre her çizginin kendi orijininden (taban + k·kayma) başlar; parçalar [t₀,t₁] aralığına kırpılır, 0 uzunluk nokta olur.
4. Yoğunluk koruması: aile başına > 20 000 çizgi ya da > 500 000 parça üretilmez (ekran/PDF: atlanır).

Ekranda: aralık < 2,5 piksel olan aile çizilmez; kesik periyodu < 3 piksel ise sürekli çizilir; parçalar ilkel başına önbelleklenir ve görünüm dışındakiler atlanır. Hiçbir aile çizilemiyorsa eskisi gibi saydam dolguya düşülür. PDF'te k·adım < 0,05 mm aileler atlanır.

### Ada algılama (DXF 75)
Halkaların iç içelik derinliği (köşe çoğunluk oylamasıyla nokta-içinde testi) hesaplanır: **0 Normal** tüm halkalar (çift-tek), **1 Dış** derinlik ≤ 1, **2 Yok say** yalnız derinlik 0. Ekran, PDF ve DXF aynı kuralı kullanır. İç nokta ile taramada adalar `gaptol.pickRegion` bölge kipinden alınır (dış sınır halka kipiyle aynıysa).

### Gradyan (ezdxf `entities/gradient.py`, MIT — ad listesi ve grup kodları; boya modeli VoltCAD)
Gradyan çerçevesi u = (cos θ, sin θ), v = (−sin θ, cos θ); sınırın u/v kutusu [u₀,u₁]×[v₀,v₁]. Kaydırılmış (DXF 461 = 1) odak u yönünde −¼, v yönünde +¼ genişlik kayar.
- LINEAR: u₀ → u₁, c1 → c2 (orta ton m = ½ − ¼·kayma noktasında)
- CYLINDER: c1 → c2 (m) → c1 · SPHERICAL: odaktan en uzak köşeye c2 → c1 · HEMISPHERICAL: odak alt kenarda
- CURVED: v₀ → v₁, f(x) = 1 − (1 − x)² eğrisi (9 durak) · INV*: renkler yer değiştirir.
- Tek renk: ikinci renk = ton(c1, GFCLRLUM): t < ½ siyahla, t > ½ beyazla doğrusal karışım. **Varsayım:** AutoCAD "Shade ↔ Tint" kaydırıcısının doğrusal karışım olduğu kabul edildi; görünüm AutoCAD'e yakındır, piksel piksel aynı değildir.

Çıktılar:
- **Ekran**: Canvas `createLinearGradient` / `createRadialGradient`, halkalar çift-tek doldurulur.
- **PDF**: ShadingType 2 (eksenel) / 3 (dairesel), renk durakları FunctionType 3 içinde FunctionType 2 parçaları (PDF 1.4 Başvuru, §4.6.3 "Shading Types", §3.9 "Functions"); sınır `W* n` ile kırpılır, `/Shading` sayfa kaynağına eklenir. Tek renk baskıda renkler BT.601 parlaklık katsayılarıyla (0,299 R + 0,587 G + 0,114 B) griye çevrilir.
- **DXF 2004** (HATCH, tohum noktalarından sonra): 450 = 1, 451 = 0, 460 açı (rad), 461 kayma, 452 tek renk, 462 ton, 453 = 2, her renk 463 + 421 (0x00RRGGBB), 470 ad. libredwg ile gidiş-dönüş testlidir; DWG/DXF'ten okunan gradyanlar (libredwg `gradientFlag`, `gradientColors` …) aynı yolla çizilir.

### İlişkili tarama
Kayıt `e._hassoc` (kalıcı UID'lerle, `src/uid.js`):
- `{v:1, o:[uid…]}` — nesne sınırları (yol sırası = o sırası);
- `s:[[x,y]…], n:[yol sayısı…], b:[uid…], g:HPGAPTOL, i:adalar` — iç nokta bölgeleri ve sınırı oluşturan nesneler;
- `{v:1, p:uid, w:genişlik, j:'C'|'L'|'R'}` — yol boyunca şerit.

`document.commit` kancası (`registerTxHook`):
- **Sonra**: değişen/silinen nesneye bağlı taramalar sınır nesnelerinin şimdiki geometrisinden kurulur; değişiklik **aynı geri alma adımına** eklenir (taşı, uzat/STRETCH, tutamaç, döndür, ölçekle, PEDIT… hepsi commit'ten geçer). İç nokta bölgesinde aday noktalar: (tüm sınır aynı vektörle taşındıysa) kaydırılmış tohum → eski tohum → eski bölgenin iç noktası; bulunan sınır eski sınır nesnelerinden en az birine dayanmalıdır (başka odaya atlamaz).
- Sınır nesnesi silinir, sınır açılır ya da bölge bulunamazsa **ilişki kaldırılır, tarama yerinde kalır** (AutoCAD gibi); mesajla bildirilir.
- Tarama, sınır nesneleri olmadan tek başına taşınır/biçimlenirse ilişki kalkar (AutoCAD gibi).
- **Önce**: tarama sınırlarıyla birlikte kopyalanırsa kopya, sınırların kopyalarına bağlanır (kesin UID'ler damgadan sonra çözülür); yalnız tarama kopyalanırsa kopya ilişkisizdir.

Saklama: `.vcad`'de varlıkla birlikte; DXF 2004'te VOLTCAD XDATA'sında (JSON ≤ 8 × 240 karakter parça; `_hatchOpt` alanında desen orijini ve çift bayrağı). AutoCAD için DXF 71 = 0 yazılır (330 sınır başvuruları yazılmaz), yani AutoCAD'de tarama ilişkisiz görünür; VoltCAD'e geri açılınca ilişki geri gelir.

### Yol boyunca tarama
Yolun iki yanına `src/offset2d.js` (CavalierContours yöntemi) ile ötelenmiş eğriler kurulur, açık yolda uçlardan kapatılır (yaylar bulge olarak korunur); kapalı yolda iki halka (çift-tek: şerit) olur. Hizalama: O ±w/2, S 0…+w, SA −w…0. Öteleme başarısız olursa (kendini kesen dar köşe) yay çokgenleştirilip köşe başına açıortay (gönye ≤ 4w) ötelemesine düşülür. HPASSOC açıksa şerit yola ilişkilidir: yol düzenlenince yeniden kurulur.

## Eklenti API'si (src/ext-api.js, `// ---- d2/hatch2 ----` bloğu)
- `registerCommitHook({before?(doc, changes), after?(doc, changes) → change[]})` — `document.commit` öncesi (UID damgasından önce) / sonrası; `after`'ın döndürdüğü değişiklikler aynı geri alma adımına eklenir. Hatalı kanca yok sayılır.
- `registerHatchBuilder((ed, {paths, ids, rings, res}) → entity[] | null)` — HATCH aracının varlık kurucusu (null: yerleşik `makeHatch`). `rings[i].seed` tıklanan iç nokta.
- `registerHatchBoundaryFilter((e) → boolean)` — HATCH "nesne seç" için ek kapalı nesne türleri.

Paylaşılan dosyalardaki dokunuşlar: `document.js` (iki kanca döngüsü), `editor.js` (sınır süzgeci, tohum, kurucu çağrısı), `geometry.js` (tanım çizgilerinin dünya dönüşümü, ada biçimi, gradyan), `renderer.js` (gradyan + parça çizimi), `pdf.js` (gölgeleme, ortak kırpıcı), `dxf2004.js` (76/77, tanım çizgisi yedeği, 450–470).

## Sınırlamalar
- AutoCAD ilişkisi (DXF 330 sınır başvuruları, 97 sayısı) yazılmaz/okunmaz: AutoCAD'den gelen ilişkili taramalar VoltCAD'de ilişkisizdir; gerekirse HATCHEDIT → İlişkili ile (aynı biçimli kapalı nesneler varsa) yeniden ilişkilendirilebilir.
- İç nokta ilişkisinde bölge yeniden **aranır**: sınır, iç noktayı başka bir odaya düşürecek kadar değişirse ilişki kalkar.
- Gradyan renkleri AutoCAD'e yakındır, birebir değildir (ton ve kaydırma modeli varsayımlıdır). PDF'te gölgeleme desteklemeyen görüntüleyiciler düz renk gösterebilir; R12 DXF (eski yazıcı) gradyanı düz dolgu olarak yazar.
- Ölçek < ~1/1000 gibi aşırı sık desenler yoğunluk korumasıyla çizilmez (ekranda saydam dolgu).
- `.PAT` kütüphanesi tarayıcıda (localStorage) saklanır; çizime gömülmez — çizimdeki desen tanımı HATCH varlığında (DXF 53…49) zaten taşınır.
- Yol boyunca taramada kendini kesen yol/çok dar yaylar için şerit sınırı kendini kesebilir (çift-tek kural yine uygulanır).
