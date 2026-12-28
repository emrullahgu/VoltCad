# İlişkisel ölçü (DIMASSOC / DIMREASSOCIATE) ve yerel MLEADER (çoklu kılavuz, MLEADERSTYLE, devre balonu)

Dalga 3 / 3B birimi **annot** (plan: `docs/arastirma/2026-12-02-dalga-3-plani.md` §2.1; genel yol haritası §4 Dalga 3 "İlişkisel ölçü + DIMREASSOCIATE", "MLEADER", §5 annotative/MLEADER satırı).

Kod: `src/dimassoc.js` (saf: ölçü yuvaları, nesne noktaları, başvuru çözümü, geri alma adımı kancası, DIMREASSOCIATE işlemleri, XDATA, `OLCU.KOPUK` kural paketi) · `src/mleader.js` (saf: MLEADER kurma/yerleşim, stiller, devre balonu bloğu, dönüşüm, tutamaçlar, parçalama, DXF 2004 yazımı) · `src/ext/annot.js` (komutlar, sistem değişkenleri, kancalar, iletişim kutusu, turuncu işaretler) · testler `tests/dimassoc.test.js`, `tests/mleader.test.js`, `tests/annot-fix.test.js` (PURGE içerik bloğu, XDATA ASCII/parçalama, STRETCH, kopuk işaret önbelleği).

<!-- geliştirici -->Ortak dosyalara cerrahi eklemeler: `src/ext-api.js` (`// ---- d3b/annot ----` bloğu: `registerNoteBuilder`, `registerMLeaderWriter`), `src/editor.js` (NOT aracı kancası, MLEADER tutamaçları), `src/document.js` (yerel MLEADER dönüşümü `_xf` yerine noktalarla), `src/gripedit.js` (`mleaderGrips`, `stretchGripEntity` içinde `ml*` tutamaçları), `src/dxf2004.js` (MLEADER yazıcı kancası; blok içeriğin bloğunun yazılması), `src/geometry.js` (yerel MLEADER blok içeriğinin çizimi).<!-- /geliştirici -->

## Komutlar
| Komut (AutoCAD) | Türkçe takma ad | İş |
|---|---|---|
| **DIMREASSOCIATE / DRE** | OLCUBAGLA, ÖLÇÜBAĞLA, OLCUILISKILENDIR | Seçili ölçülerin her tanım noktası için sırayla nokta ister (nesne yakalama ile). **Enter**: o noktayı atla (eski bağ korunur), **O**: kalan tüm noktaları ölçünün şimdiki noktalarında otomatik bağla. Sonuç **tek geri alma adımıdır**; seçilen nokta ölçünün noktasından farklıysa ölçü oraya taşınır |
| **DIMDISASSOCIATE / DDA** | OLCUCOZ, ÖLÇÜÇÖZ, OLCUILISKIKALDIR | Seçili ölçülerin ilişkisini kaldırır (tek adım) |
| **DIMASSOCLIST** | OLCUILISKI, ÖLÇÜİLİŞKİ | Seçili (yoksa tüm) ölçülerin ilişki özeti: ilişkili / kopuk / ilişkisiz |
| **MLEADER / MLD** | COKLUNOT, ÇOKLUNOT, KILAVUZNOT | Ok ucu → (stilin en çok nokta sayısına göre ara noktalar; 0: sınırsız, Enter bitirir) → iniş noktası → **ek ok uçları** (Enter: içerik) → biçimli yazı düzenleyicisi. İlk istemde: **İ/L** iniş önce, **Y/C** içerik önce, **N** nokta sayısı, **T** kılavuz türü (düz / eğri / yok), **ST** stil. Blok içerikli stilde öznitelikler, DEVREBALON'da devre no / kesit sorulur |
| **DEVREBALON** | BALON, CIRCUITBALLOON | Devre balonu: ok ucunun gösterdiği sembolün `PANO` / `DEVRE` özniteliği ya da güzergâhın devre anahtarı (`_circuit`) okunur; kesit pano cetvelindeki devre satırının kablo adından (`NYM 3x2,5` → `3x2,5`) ya da `S`'ten önerilir. İstemde Enter önerilen değeri kabul eder |
| **MLEADEREDIT / MLE** | NOTDUZENLE, NOTDÜZENLE, AIMLEADEREDITADD | MLEADER'a kılavuz **E**kle (varsayılan) ya da **S**il (uca en yakın kılavuz; en az bir kılavuz kalır). Her ekleme / kaldırma tek adım. Dosyadan okunan MLEADER'da da çalışır |
| **MLEADERSTYLE / MLS** | NOTSTILI, NOTSTİLİ | Stil penceresi: içerik; kılavuz türü, rengi, ok (yerleşik oklar), ok boyu, en çok nokta, kırılma çizgisi ve boyu; yazı stili, yüksekliği, rengi, sol / sağ bağlantı (9 tür), boşluk, çerçeve, zemin maskesi; blok ve ölçeği; kopyala / sil / geçerli yap. Tamam, stili kullanan MLEADER'ları da günceller (nesnede ezilen özellikler korunur; tek geri alma adımı) |
| **MLEADERALIGN / MLA**, **MLEADERCOLLECT / MLC**, **AIMLEADEREDITREMOVE** | NOTHIZALA, NOTTOPLA, KILAVUZKALDIR | Hizala / dağıt / aralık / paralel, topla, kılavuz kaldır — ayrıntı: [dimstyle](dimstyle.md#mleader-araçları) (Ü3.8) |
| **NOT / N / NOTE / LE / QLEADER** | — | Revizyon notu: NOTEMLEADER = 1 iken (varsayılan) işaretleme katmanında yerel MLEADER kurar; 0 ise eski polyline + ok + yazı |

Çift tıklama: yazıyı biçimli yerinde düzenleyicide açar (yazı stili, yükseklik, zemin); blok içerikte öznitelikler sorulur. Özellikler paletinde stil, tür, renk, ok, boylar, bağlantı, çerçeve ve maske düzenlenir (`src/ext/mleaderui.js`). Özellik eşleme (MATCHPROP) aynı görünümü taşır.

**Dosyadan okunan MLEADER** ilk düzenlemede (tutamaç, taşıma, STRETCH, çift tık, palet, MLEADERALIGN …) yerinde VoltCAD MLEADER'ına çevrilir (`nativizeMLeader`); konumu ve görünümü değişmez.

## Sistem değişkenleri
| Ad | Tür | Varsayılan | Kapsam | Anlam |
|---|---|---|---|---|
| DIMASSOC | tam | 2 | çizim | 2: yeni ölçüler geometriye bağlanır; 1: bağlanmaz; 0: ölçü çizgi, ok ve yazı olarak ayrı nesnelerle çizilir (sonradan ölçüye dönmez). DXF başlığına `$DIMASSOC` yazılır |
| MLEADERDXF | tam | 1 | kayıt | 1 (varsayılan<!-- geliştirici -->, Ü2.1'den beri<!-- /geliştirici -->): yerel MULTILEADER + MLEADERSTYLE nesneleri; 0: DXF 2004'te LEADER + MTEXT (blokta LEADER + öznitelikli INSERT). DWGOUT (R2000) her zaman LEADER + MTEXT yazar |
| NOTEMLEADER | tam | 1 | kayıt | NOT aracı yerel MLEADER kursun mu |
| CMLEADERSTYLE | dizgi | Standard | çizim | Geçerli MLEADER stili |

## İlişkisel ölçü: model
Ölçünün tanım noktaları kalıcı UID'lerle (`src/uid.js`) geometriye bağlanır; (`e._dassoc`):

| Ölçü türü | Yuvalar (r sırası) |
|---|---|
| Doğrusal / hizalı (DIMLINEAR, DIMALIGNED) | iki ölçü noktası |
| Yarıçap / çap | merkez → daire / yay nesnesi (merkez + yarıçap) |
| Açı (3 nokta) | köşe ve iki kol noktası |
| Koordinat | `firstPoint` |

Başvuru `ref = {u: uid, s: tür, i?, t?, u2?, k?}`; türler: **end** (çizgi/yay ucu, polyline köşesi `i`), **mid** (orta, polyline parçası `i`; yaylı parçada yay ortası), **cen** (daire/yay/elips merkezi), **qua** (çeyrek), **nod** (nokta), **ins** (ekleme noktası), **int** (iki nesnenin kesişimi; birden çok kökte önceki konuma en yakın), **nea** (nesne üzerinde parametre `t`: çizgide 0–1 oranı, yay/dairede açı, polyline'da parça + oran). `k = 1` → **kopuk**.

Bağlama önceliği (aynı uzaklıkta): end → mid → cen → qua → nod → ins → int → nea. Yeni ölçünün noktası nesne noktasıyla çakışmalıdır (göreli tolerans 10⁻⁶·(1+|x|+|y|); nesne yakalaması tam koordinat verir). DIMREASSOCIATE'te seçilen nokta için tolerans 8 piksel.

### Değişiklik akışı (tek geri alma adımı)
<!-- geliştirici -->`src/hatchassoc.js` deseni: `document.commit` → `registerTxHook.after` → `dimAssocAfterCommit`.<!-- /geliştirici --> Kancanın döndürdüğü değişiklikler aynı geri alma adımına eklenir; geri al / yinele kancayı çalıştırmaz (kayıtlı durum aynen geri gelir).
1. **Eklenen ölçü** (çizim, DIM, cmdengine, API): DIMASSOC = 2 ise noktaları bağlanır (ekleme kaydı yerinde güncellenir). **Kopyalanan ölçü**: eski ilişki kopyanın noktalarıyla tutarlıysa korunur, değilse noktalarında yeniden aranır — böylece çizgiyle birlikte kopyalanan ölçü kopya çizgiye bağlanır, yalnız kopyalanan ölçü ilişkisiz olur.
2. **Bağlı nesne değişti** (taşı, döndür, ölçekle, uzat, tutamaç, STRETCH, kısıt çözümü…): ölçü noktaları başvurulardan yeniden hesaplanır.
   - Doğrusal ölçüde iki nokta aynı vektörle taşındıysa ölçü çizgisi (`definitionPoint`) ve yazı konumu da taşınır. Farklı taşındıysa: **hizalı** ölçüde ölçü çizgisinin ölçülen doğruya dik uzaklığı ve boyuna konumu korunur (`off = (dl − p₂)·n`, `dl' = p₂' + n'·off + u'·along`), **döndürülmüş** (yatay/düşey) ölçüde ölçü çizgisi yerinde kalır (AutoCAD davranışı).
   - Yarıçap/çapta merkez ve yarıçap nesneden; ok noktası aynı doğrultuda, daire dışındaki uzunluk korunarak (`L' = L − r + r'`).
   - Açıda yay konumu köşenin yer değiştirmesiyle taşınır.
3. **Bağlı nesne silindi** ya da nokta çözülemiyor (ör. polyline köşesi silindi, kesişim kalmadı): yuva **kopuk** işaretlenir, ölçü olduğu yerde kalır, değeri güncellenmez. Ekranda tanım noktasında **turuncu daire + çarpı**; MESAJLAR'da `OLCU.KOPUK` bulgusu (şiddet: uyarı, düzeltme komutu DIMREASSOCIATE).
4. **Ölçü tek başına düzenlendi** (taşındı, tutamaçla tanım noktası değişti): konumu değişen yuvaların ilişkisi kalkar (AutoCAD gibi). Yalnız ölçü çizgisi / yazı konumu değişirse ilişki korunur. Aynı adımda ilişki kaydı açıkça değiştiyse (DIMREASSOCIATE) dokunulmaz.
5. **Köşe sırası değişti** (polyline'da YUVARLA, PAH, köşe ekle / sil, ters çevir, KIRP; çizgide TERS ÇEVİR): başvuru ölçülen noktayı yerinden bulur ve yeni sırasına geçer (`src/polyremap.js`). Yuvarlatılan köşe artık polyline'da değilse yuva kopuk işaretlenir, ölçünün değeri değişmez. Kapalı polyline KIRP / KOPAR ile açılınca köşe sayısı aynı kalsa da böyledir. Aynı adımda başka nesne de yer değiştirdiyse (AYNALA, DÖNDÜR) kendi üzerine düşen çizgi ya da dikdörtgen ters çevrilmiş sayılmaz; köşeleri ötekilerle taşınır.
6. **BİRLEŞTİR** (PEDIT Birleştir dâhil): silinen parçalara bağlı ölçü, aynı noktayı taşıyan nesneye geçer; paftadaki ölçü de.
7. **Ölçü nesnesiyle birlikte döner ya da aynalanırsa** çeyrek ve yay ucu başvurusu ölçünün kendi noktasını izler (çeyrekler dünya eksenlerine göredir).

Aynı yerde hem merkez hem orta nokta varsa merkez seçilir: delik ölçüsü eksen çizgisi uzatılınca kaymaz. Polyline'ın yay parçaları da merkez ve yarıçapıyla bağlanır.

### Nerede saklanır

Ölçü ile nesne arasındaki bağ `.vcad` ve DXF'te saklanır. Doğrusal ve hizalı ölçü yeniden açılınca bağlı kalır; öteki ölçü türlerinde bağ
DXF'ten okunur ama ölçü kendiliğinden güncellenmez. Çok uzun ölçü ayarı DXF'e sığmazsa ayar bırakılır, bağ korunur. AutoCAD bu ölçüleri bağsız
görür.

<!-- geliştirici -->
- `.vcad`: `_dassoc` nesneyle saklanır.
- DXF 2004: VOLTCAD XDATA'sında `_dassoc0…3` (JSON en çok 4 × 240 karakter). JSON yalnız ASCII'dir (ASCII dışı karakterler `\uXXXX`): DXF yazıcısı ASCII dışını `\U+XXXX`'e genişletir ve 255'i aşan XDATA dizgisini atar; ancak böylece ölçülen parça uzunluğu yazılan uzunluğa eşit olur. 4 parçaya sığmazsa ölçü özellikleri (`n`) bırakılır, ilişki korunur. MLEADER verisi de aynı kuralla yazılır: kısa kayıt tek `_ml` alanında düz JSON, uzun kayıt (ör. Türkçe uzun balon değerleri) `n|parça` biçiminde `_ml`, `_ml1…3` alanlarına bölünür. Doğrusal/hizalı ölçüde VoltCAD ölçü özellikleri de (`n`: tür, açı, yazı/ok boyu, hane, ayırıcı…) yazılır; geri okumada ölçü **yerel ölçüye** çevrilir (`*D` bloğu yerine kendi özelliklerinden çizilir) ve ilişki etkin olur. Diğer türlerde ilişki XDATA'dan okunur ama ölçü blok tabanlı kaldığı için etkin değildir (sınır, aşağıda). AutoCAD için ölçüler ilişkisizdir (ACAD_DIMASSOC nesnesi yazılmaz).
<!-- /geliştirici -->

## MLEADER: model
<!-- geliştirici -->Veri modeli libredwg-web MULTILEADER nesnesiyle aynıdır (dosyadan okunan MLEADER'ı da `geometry.js` çizer): `leaderSections[{leaderLines[{vertices}], lastLeaderLinePoint, doglegVector, doglegLength}]`, `textContent`, `textAnchor`, `textHeight`, `arrowheadSize`, `doglegEnabled/doglegLength`, `landingGap`, `textDirection`, `contentType` (2 yazı, 1 blok).<!-- /geliştirici --> VoltCAD'in kendi MLEADER'ı ek olarak `e._ml = {v, style, kind:'mtext'|'block', block?, attrs?, bs?, ins?}` taşır (`ins`: blok içeriğinin türetilmiş eklemesi, öznitelikleriyle).

Yapı ezdxf'in `mleader.py` modülünü (MIT lisanslı, © Manfred Moitzi) örnek alır: bağlam verisi (`CONTEXT_DATA{`) → `LEADER{` → `LEADER_LINE{` iç içe bölümleri, MText / blok içerik verisi ve stil özelliklerini ezme bayrakları. Kod alınmadı; grup kodları Autodesk DXF başvurusundaki MULTILEADER / MLEADERSTYLE tanımlarıyla kendi yazımımızdır.

### Yerleşim (layoutMLeader)
- Kırılma yönü `d = ±x`: iniş noktası kılavuzların son köşelerinin sağındaysa +x, solundaysa −x (iniş tutamacı karşı yana geçince yön değişir).
- Kırılma ucu `E = L + d·dl`. <!-- geliştirici -->Yazı (sol üst bağlantı, MTEXT 71 = 1): sağda `A = E + u·gap + v·h/2`, solda `A = E − u·(gap + w) + v·h/2` (`u` yazı yönü, `v` dik, `w` en uzun satırın genişliği — `geometry.js` ölçüsüyle).<!-- /geliştirici --> İlk satırın ortası iniş çizgisi hizasındadır.
- Blok içerik (devre balonu): blok merkezi `C = E + d·R`, ölçek `R` (balon yarıçapı). Öznitelikler blok tanımındaki ATTDEF konumlarından `C + R·(p − taban)` ile yerleşir.

### Stiller (MLEADERSTYLE)
<!-- geliştirici -->Çizim: `src/mleaderdraw.js` (eğri kılavuz doğal kübik eğri; ok blokları, çerçeve, alt çizgili bağlantılar, renk, yazı stili).<!-- /geliştirici --> Dosyadaki MLEADERSTYLE tablosu (DWG ve DXF) stil tablosuna alınır, kayıtta geri yazılır.
Alan (0 → yazı yüksekliğinden): yazı yüksekliği `h` (0: geçerli yazı yüksekliği), ok boyu `asz` (0: h), kırılma boyu (0: 2h), yazı boşluğu (0: h/2), balon yarıçapı / blok ölçeği (0: 1,6h), kırılma çizgisi aç/kapa, blok adı. Yerleşikler: **Standard** (yazı), **DEVREBALON** (blok `VC_DEVREBALON`). `.vcad`'de saklanır (yalnız kullanıcı stilleri ve değişmiş yerleşikler).

### Devre balonu bloğu `VC_DEVREBALON`
Kurgusal VoltCAD tasarımı (birim yarıçap): daire, yatay ayırıcı, üstte `DEVRE` (0,4 yükseklik), altta `KESIT` (0,3) öznitelikleri. Herhangi bir üreticinin sembol kütüphanesinden alınmadı.
İçerik bloğu (`VC_DEVREBALON` ya da stilde seçilen kullanıcı bloğu) MLEADER'ın `_ml.block` / `_ml.ins.name` alanından başvurulur; PURGE (`purgeInfo`, `purgeScan`) ve işlem API'si (`applyOps` blok silme denetimi) bu başvuruyu kullanımda sayar — blok tablosu geri alma dışında olduğundan temizlenmesi geri alınamazdı.

### Düzenleme
- **Tutamaçlar**: her kılavuz köşesi (`mlv:s:l:v`), iniş noktası (`mll:s`), içerik (`mlt`: iniş + içerik birlikte taşınır, uçlar yerinde). <!-- geliştirici -->Mantık `src/mleader.js`, `src/gripedit.js` `stretchGripEntity` üzerinden (çoklu tutamaç QP de aynı yolu kullanır).<!-- /geliştirici -->
- **Dönüşüm** (taşı, döndür, ölçekle, aynala): noktalar dönüşür, boyutlar ölçeklenir, yazı yönü aynada okunur kalır (MIRRTEXT = 0), içerik yeniden yerleşir. `_xf` matrisi kullanılmaz (dosyadan okunan MLEADER'da eskisi gibi kullanılır).
- **STRETCH (UZAT-TAŞI)**: yalnız kesişme penceresindeki kılavuz köşeleri taşınır; iniş noktası ya da içerik noktası penceredeyse iniş noktası (ve onunla içerik) taşınır, uçlar yerinde kalır. Tümü içerdeyse sonuç bütün taşımadır (`stretchMLeader`).
- **X / EXPLODE**: her kılavuz için LWPOLYLINE (eğride SPLINE) + seçilen ok + MTEXT (çerçeve LWPOLYLINE) ya da öznitelikli INSERT.

### DXF 2004 yazımı
- **Patlatılmış (MLEADERDXF = 0)**: her kılavuz bir AutoCAD **LEADER** (ok boyu kendi DIMSTYLE kaydıyla), yazı **MTEXT**; blok içerikte `VC_DEVREBALON` bloğuna **INSERT + ATTRIB** (öznitelikler başka programlarda düzenlenebilir). VoltCAD verisi (`_ml`) ilk LEADER'ın XDATA'sında. Bu kip kayıplıdır: geri okununca MLEADER değil LEADER + MTEXT/INSERT olur (Autodesk dışı eski programlarla uyum için<!-- geliştirici -->; Ü2.1'e kadar varsayılandı — GEN §5<!-- /geliştirici -->).
- **Yerel (MLEADERDXF = 1, varsayılan)**: AutoCAD kullanıcısı nesneyi yine MLEADER olarak düzenler. MULTILEADER varlığı (`270` sürüm, bağlam verisi, `LEADER{`/`LEADER_LINE{`, özellik ezme bayrakları `90`), `CLASSES`'a `MULTILEADER / AcDbMLeader / ACDB_MLEADER_CLASS` kaydı, kullanılan stiller `ACAD_MLEADERSTYLE` sözlüğünde MLEADERSTYLE nesneleri (Standard şablondaki kayıt güncellenir). <!-- geliştirici -->Blok içerik başka programların ATTDEF tanıtıcılarını bilmesi gerekmesin diye değerleri sabitlenmiş anonim `*U` bloğuna yazılır (`341`, `15/16/46`, dönüşüm matrisi `47`×16: satır düzeninde, öteleme 4. sütunda). Kayıt ENTITIES sonuna taşınır (libredwg-web tanımadığı varlıkta okumayı keser). libredwg-web geri okur; VoltCAD verisi XDATA'dan (`_ml`) geri yüklenir ve nesne yine yerel MLEADER olur. libredwg-web 0.9.x R2004 MLEADER yazısını UTF-16 olarak okuduğundan yerel nesnede yazı baytları düzeltilir (`fixReadText`).<!-- /geliştirici -->
- Dosyadan okunan MLEADER da `MLEADERDXF = 1` iken yerel MULTILEADER yazılır (çevrilemeyen döndürülmüş / eşit ölçeksiz blok içerikli olan LEADER + MTEXT / INSERT kalır).
- Okuma düzeltmeleri (`src/dwg/mleaderread.js`): R2004 ve öncesinde bozuk gelen yazı ve bütün sürümlerde Bloktan sanılan kılavuz / yazı / zemin renkleri dosya verisinden okunur.

## Doğrulama
- `tests/dimassoc.test.js`: yeni ölçünün bağlanması; çizgi **taşınınca / uzatılınca / döndürülünce** DIMLINEAR değerinin güncellenmesi; hizalı ölçüde dik uzaklık; STRETCH benzeri birlikte değişim; **silinince kopuk** (işaret, `OLCU.KOPUK` bulgusu); her işlemin **tek geri alma adımı** olması; kopyalama kuralları; orta / merkez / yakın / kesişim / polyline köşesi; yarıçap ve açı ölçüleri; DIMREASSOCIATE / DIMDISASSOCIATE; XDATA ve LibreDWG gidiş-dönüşünde ilişkinin UID ile etkin kalması; ezdxf 0 hata (ezdxf kuruluysa).
- `tests/mleader.test.js`: kurma ve yerleşim, çoklu kılavuz, tanıtıcılar, dönüşümler, NOT kancası, devre balonu (çizim ilkelleri), parçalama, tek adım, stiller, XDATA; DXF **patlatılmış** kipte LEADER + MTEXT + INSERT/ATTRIB yapısı, **yerel** kipte MULTILEADER bölüm dengesi / sınıf / stil / anonim blok / benzersiz tanıtıcılar ve libredwg-web geri okuması (Türkçe yazı dahil); **ezdxf ile her iki kipte 0 hata** (ezdxf kuruluysa; yoksa test atlanır).

## Kabuller ve sınırlar
- İlişki yalnız VoltCAD'in kendi (yerel) ölçülerinde etkindir; DWG/DXF'ten gelen blok tabanlı ölçüler (doğrusal olanlar ve VoltCAD XDATA'lı yarıçap, çap, kırık, açı, koordinat ölçüleri hariç: yerel ölçüye çevrilir) bağlanmaz. 2 doğrulu açı desteklenmez.
- Bağlanabilir hedefler: LINE, ARC, CIRCLE, LWPOLYLINE/POLYLINE (2B, 3B köşe), POINT, INSERT, ELLIPSE (merkez). Yaylı polyline parçasında 'yakın' (nea) desteklenmez (uç/orta kullanılır); spline ve blok içi nesneler bağlanmaz.
- Kopuk ölçü kendiliğinden yeniden bağlanmaz (DIMREASSOCIATE gerekir).
- AutoCAD'e ilişki aktarılmaz (ACAD_DIMASSOC yazılmaz); AutoCAD ölçüleri ilişkisiz görür.
- MLEADER yazı genişliği ekranda Arial ölçüsüyle tahmin edilir; sol yana yazılan notta başka programlar yazıyı kendi yazı tipine göre birkaç birim kaydırabilir. Ek açıklama ölçeği: [annoscale.md](annoscale.md).
- Dosyadan okunan, içerik bloğu döndürülmüş ya da eşit ölçeksiz MLEADER yalnız taşınır / döndürülür. Alan (FIELD) ve DIMBREAK boşluğu MLEADER'da yoktur. Kılavuz çizgi tipi stilde seçilmez (Bloktan).
- MLEADER yazısının renkli zemini DXF'e çizim zemini olarak yazılır. Yazılan MULTILEADER AutoCAD'de açılarak doğrulanmadı; LibreDWG ile geri okunur.
- Devre balonu değerleri yerleştirme anındaki proje verisinden önerilir; devre kesiti sonradan değişirse balon kendiliğinden güncellenmez.
