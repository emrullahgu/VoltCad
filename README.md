# VoltCad 2026

Tarayıcıda, Windows'ta, macOS'ta ve Linux'ta çalışan, elektrik projelerine odaklı **DWG / DXF çizim, revizyon ve hesap aracı**.

- **Web:** GitHub Pages üzerinde yayınlanır, kurulum gerekmez. Dosyalar tarayıcıda işlenir, sunucuya yüklenmez. PWA olarak yüklenebilir; bir kez açıldıktan sonra **internetsiz** de çalışır.
- **Masaüstü:** Aynı kod tabanından Electron ile derlenen uygulama — Windows (kurulum `.exe` + taşınabilir `.exe` + `.zip`), macOS (Apple Silicon ve Intel için `.dmg` / `.zip`), Linux (`.AppImage` + `.deb`). `.vcad` / `.dwg` / `.dxf` dosya ilişkilendirmesi, son dosyalar, doğrudan diske kaydetme. Ayrıntılar: [Platformlar ve kurulum](docs/features/platforms.md).
- Web ve masaüstü **aynı özelliklere** sahiptir; fark yalnızca dosya erişimi (masaüstünde doğrudan kaydetme) ve kurulumdur.

## Özellikler

| Alan | Kapsam |
|---|---|
| Okuma | DWG (R14 – 2018+, LibreDWG/WASM), DXF (ASCII/binary) |
| Görüntüleme | LINE, ARC, CIRCLE, ELLIPSE, LWPOLYLINE/POLYLINE (bulge), SPLINE (NURBS), TEXT, MTEXT (satır kaydırma), INSERT (iç içe blok, dizi, öznitelik), DIMENSION, HATCH (desen çizgileri / dolgu), SOLID, LEADER, MLEADER, POINT, WIPEOUT, 3DFACE |
| Gezinme | Teker yakınlaştırma, orta tuş / Boşluk+sürükle kaydırma, dokunmatik iki parmak, tümünü göster |
| Seçim | Tık, pencere (sol→sağ), kesişen (sağ→sol), Shift ile ekle/çıkar, **seçim döngüsü** (üst üste nesnelerde aynı yere tekrar tık), **QSELECT**, [tutamaçlar](docs/features/tutamac.md) (ESNET/TAŞI/DÖNDÜR/ÖLÇEKLE/AYNALA kipleri, Kopya, Referans) |
| Çizim | Çizgi, polyline, dikdörtgen, çokgen (iç/dış), daire, yay (3 nokta), elips, spline (uydurma noktaları), yazı, tablo (Excel'den yapıştır) |
| Ölçülendirme | Doğrusal, hizalı, yarıçap, çap, açısal (iç/dış açı), **yay uzunluğu (DAR)**, **koordinat (DOR, X/Y)**; DIMSTYLE: yazı/ok boyu, hane, ondalık ayırıcı, eğik çizgi, ölçek katsayısı (DIMLFAC), sonek; mevcut ölçülere toplu uygulama |
| Dış referans | XREF / XATTACH: DWG/DXF dosyasını `dosya|katman` önekli katmanlarla bağlı referans olarak ekleme, yenileme, kırpma (XCLIP), gömme (XBIND) — [ayrıntı](docs/features/xref.md) |
| Revizyon | Revizyon bulutu, oklu revizyon notu (otomatik `REVİZYON` katmanı, kırmızı) |
| Düzenleme | **ROTATE / SCALE: Kopya ve Referans seçenekleri**, **AutoCAD istem sırası ve seçenekleri** ([tablo](docs/features/komut-esligi.md)), **LENGTHEN** (Fark/Yüzde/Toplam/Dinamik), **DIVIDE / MEASURE** (nokta veya blok/sembol, yola hizalı — örn. hat boyunca armatür dizme), **ALIGN** (1 veya 2 nokta çifti, isteğe bağlı ölçek), **PEDIT** (kapat/aç/birleştir/genişlik/köşe düzenle/yay uydur/spline/ters; çizgi-yay → polyline), **REVERSE**, **XLINE / RAY**, **DONUT**, **ID**, **LIST**, **QSELECT** (tür/katman/renk/blok/içerik ölçütleri), **LAYMRG**; CHAMFER (pah) ve FILLET (yuvarla) — **P: polyline'ın tüm köşeleri**, STRETCH, BREAK, JOIN, OVERKILL (çift/sıfır nesneler), PURGE (kullanılmayan katman/blok); taşı, kopyala, döndür, ölçekle, aynala, ötele (offset), kırp (trim), uzat (extend) — **elips ve spline dahil; kırpılan spline düğüm ekleme ile kesin NURBS olarak kalır**, yuvarla/köşe (fillet), parçala (explode), dizi (array), **polar dizi (AP)**, özellik eşle; özellik paneli (katman, renk, çizgi tipi/kalınlığı, koordinat, yarıçap, yazı, blok öznitelikleri), benzerlerini seç, metin bul/değiştir, geri al/yinele (bellek bütçeli, UNDOMEM) |
| **AutoLISP** | Korumalı alanda çalışan, AutoLISP gibi **dinamik kapsamlı** yorumlayıcı: `defun c:` komutları komut satırından çağrılır; `command`, `entget/entmod/entmake/entdel/entlast/entnext`, `ssget` ("X", "W", "C", "I", "L", "P" + grup kodu filtreleri), `getpoint/getreal/getint/getstring/getkword/getdist/getangle/entsel` + `initget`, `getvar/setvar`, `tblsearch`, `wcmatch`, liste/dize/matematik fonksiyonları, `vl-sort`, `vl-remove-if`, `vl-string-*`, `vl-catch-all-apply`. Komut satırında `(ifade)` ve `!değişken`. LISP kütüphanesi (açılışta otomatik yükleme), konsol, örnek elektrik araçları (KABLOBOY, NUMARALA, BLOKSAY, GUCTOPLA, KATMANA). **DCL diyalogları** (dialog, row/column/boxed, edit_box, button, toggle, radio, popup_list, list_box, text, slider, ok_cancel; load_dialog/new_dialog/action_tile/set_tile/get_tile/start_list/add_list/start_dialog/done_dialog). Dosya G/Ç (`open`, `read-line`, `write-line`, `getfiled`…) yalnız korumalı sanal klasörde; gerçek disk/ağ/sistem erişimi yoktur → `acad.lsp` türü LISP virüsleri çalışamaz |
| Script (.scr) | AutoCAD betik sözdizimi (boşluk/satır sonu = Enter, satır içi LISP): LINE, PLINE, RECTANG, POLYGON, CIRCLE, ARC, POINT, TEXT (J/yaslama), ERASE, MOVE, COPY, ROTATE, SCALE, MIRROR, EXPLODE, CHPROP, -LAYER (M/S/N/C/LT/ON/OFF/F/T/LO/U), -INSERT, DIMLINEAR/DIMALIGNED, ZOOM, UNDO/U/REDO, OSNAP, ORTHO, QSAVE ve LISP `c:` komutları |
| İçe aktarma | DWG, DXF, **PDF (vektörel → LINE/LWPOLYLINE/SOLID tarama/TEXT; sayfa ve 1:N ölçek)**, **CSV/TXT koordinat** (No;X;Y;Z;Açıklama, ondalık virgül, jeodezik Y-X sırası), LSP, SCR — sürükle-bırak dahil |
| Elektrik hesapları | Gerilim düşümü, kompanzasyon (Qc = P·(tanφ₁ − tanφ₂), kademe planı ve çözünürlük, her kademe seviyesinde paralel rezonans h_r = √(Sk/Qc) ve 5/7/11/13. harmonik uyarısı, filtreli kademe p = %5,67/7/14: fr, Uc = Un/(1−p), etiket gücü), trafo AG barası ve kablo sonunda üç faz kısa devre akımı (IEC 60909-0, κ ve ip), topraklama direnci (çubuk — Dwight, paralel çubuk, ağ — Laurent–Niemann), kısa devre ısıl dayanımı S ≥ I·√t/k (IEC 60364-4-43 k değerleri) |
| PUBLISH | Tüm paftalar tek, çok sayfalı vektörel PDF (her pafta uygun ISO kâğıtta) |
| Elektrik | 36 tesisat / tek hat sembolü (priz, anahtar, armatür, pano, zayıf akım, topraklama, MCB, KAK, kontaktör, trafo, AT, kondansatör, SPD) — kategoriye göre otomatik `E-…` katmanı; blok metrajı (CSV/Excel); gerilim düşümü (1F/3F, R+X, paralel kablo, seçili güzergâhtan uzunluk, en küçük uygun kesit, sonucu çizime not) |
| Akıcılık | Uzamsal indeks, statik katman önbelleği, kaydırma/yakınlaştırmada bitmap dönüşümü, küçük nesnelerde ayrıntı seviyesi (100.000 nesne tam çizim ≈ 50 ms) |
| Güvence | Otomatik kurtarma kaydı (IndexedDB): değişiklikten yaklaşık 3 sn sonra, çalışma sürerken 15 sn'de bir (yazması 0,5 sn'yi aşan çok büyük çizimlerde en çok 60 sn'de bir); açılışta kurtarma önerisi |
| Ölçüm | Mesafe (ΔX, ΔY, açı), alan/çevre (nokta ile veya seçili kapalı polyline/daire), m² dönüşümü |
| Yakalama | Uç, orta, merkez, çeyrek, kesişim, ekleme noktası; OSNAP (F3), ızgara (F7), ORTHO (F8), **POLAR izleme (F10, artım 5–90°)**, **dinamik giriş (F12)**, **OTRACK nesne izleme (F11)**; **UCS** (orijin + X yönü, Z<açı>, nesneye hizala, önceki, dünya; `*x,y` ile dünya koordinatı; ORTHO/POLAR/ızgara/dikdörtgen UCS'ye hizalı, .vcad'de saklanır) |
| Görüntü | Çizgi tipleri (DASHED, HIDDEN, CENTER… dosyadaki tanımlar + LTSCALE), çizgi kalınlıkları (LWT), blok tanımı olmayan ölçülerin doğrudan çizimi |
| Komut satırı | Kullanıcı takma adları (acad.pgp biçimi, PGP komutu), ↑/↓ kalıcı komut geçmişi, yazarken öneri listesi (Tab/Enter); AutoCAD kısaltmaları (L, PL, REC, C, A, T, DLI, DAL, RC, N, M, CO, RO, SC, MI, O, TR, EX, F, X, AR, MA, E, DI, AA, Z), `x,y`, `@dx,dy`, `@L<açı`, doğrudan mesafe girişi |
| Katmanlar | Aç/kapa, kilitle, renk, geçerli katman, izole et, arama, **katman diyaloğu (ad, çizgi tipi/kalınlığı, saydamlık %0–90)** |
| Paftalar (Layout) | DWG/DXF paftaları sekmelerle gösterilir: kâğıt alanı nesneleri (antet, çerçeve) + ölçekli ve kırpılmış model pencereleri; paftadan 1:1 vektörel PDF (antetin kendisiyle). **Paftada kâğıt alanı düzenleme**, MV ile yeni pencere (otomatik ölçek), VPS/pencere diyaloğu ile ölçek ve kilit, LAYOUTNEW (A4–A0) |
| Altlık | PNG/JPG/WEBP ve taranmış PDF sayfası altlık resmi (1:N ile gerçek ölçek veya iki nokta), saydamlık, çerçeve, çizim sırası |
| Proje biçimi | **.vcad**: resimler, VoltCAD ölçüleri, paftalar ve pano verisi dahil kayıpsız; otomatik kurtarma bu biçimle |
| Aydınlatma | AYD: odaya tıkla → lümen yöntemi (N = E·A/(Φ·UF·MF)), oda indeksi, Ē, W/m², W/m²/100 lx, en az armatürlü ızgara yerleşimi (aralık oranı ≤ 1,67), sonuç notu |
| Kayıt | **DXF 2004 (AC1018, varsayılan)**: LWPOLYLINE, MTEXT, HATCH, SPLINE, ELLIPSE, bloklar ve öznitelikler, çizgi tipi/kalınlığı, gerçek renk, **paftalar (kâğıt alanı nesneleri, görünüm pencereleri, ölçek, kilit)** korunur; bağımsız denetleyiciyle (ezdxf audit) 0 hata. **Ölçüler gerçek DIMENSION nesnesi** olarak yazılır (doğrusal, hizalı, yarıçap, çap, 3 noktalı açı, koordinat; anonim *D blokları ve yazı/ok/hane/ayırıcı/ölçek/sonek değerlerini taşıyan DIMSTYLE kayıtları; ezdxf ölçüm değerleriyle doğrulandı). **MLEADER → düzenlenebilir LEADER + MTEXT** (ok boyu DIMSTYLE ile). Yay uzunluğu ölçüsü ve TABLE çizgi+yazıya dönüştürülür. İsteğe bağlı DXF R12 |
| **Kısa devre (IEC 60909-0)** | Şebeke S"kQ → trafo (ZT, RT, XT, KT düzeltmesi) → besleme kabloları → her pano barası: I"k3, R/X, κ, ip; cmax 1,05/1,10 (Tablo 1); panoda Ik3 girilmemişse zincir değeri kesme kapasitesi ve seçicilikte kullanılır; raporda ayrı bölüm; Hesap sekmesinde tekil hesap |
| **Seçicilik** | Ana şalter (MCB eğri/In veya MCCB In/Ii) ↔ devre kesicileri ve üst pano çıkışı ↔ tali pano ana şalteri: IEC 60898-1 / 60947-2 standart açma noktalarıyla aşırı yük bant ayrıklığı ve akım seçiciliği (Is = üst cihazın en düşük ani açma akımı, pano Ik'sı ile karşılaştırma: tam / kısmi / yok); zaman–akım (TCC) grafiği, SVG çıktı; raporda seçicilik sütunu |
| **Hesap raporu (PDF)** | `RAPOR`: kapak (proje, yer, yapı sahibi, hazırlayan), genel kabuller ve bağıntılar (standart tablo kaynaklarıyla), proje özeti, her pano için cetvel ve her devre için Ib, In, Iz′ = Iz·kθ·kg, R, X, %e, Σ%e, Zs·Ia ≤ U0 bağıntılarının sayısal açılımı, uygunsuzluk listesi; sayfa üst/alt bilgisi ve numarası |
| **Tesisat → devre → pano** | `DEVRE`: seçili priz/armatür sembollerine PANO / DEVRE / GUC öznitelikleri (DWG/DXF ile taşınır; devre no sembol yanında görünür), panodan en yakın komşu sırasıyla dik açılı **linye güzergâhı** ve etiketi, sonuçların pano cetveline otomatik aktarımı (P = ΣGUC, L = güzergâh × (1+pay) + düşey pay, içerik özeti); cetvelde "Çizimden güncelle"; DXF'ten açılan çizimde güzergâh–devre ilişkisi etiketten yeniden kurulur |
| Pano / tek hat | **Çok panolu proje** (ana pano → tali panolar; tali talep üst panoya çıkış devresi olarak yansır, kaynaktan devre sonuna **Σ%e** ve Σ sınırı denetimi, tali panoda **Ze'nin üst panodan türetilmesi**, **kolon şeması** çizimi); **METRAJ**: tüm panolardan tip bazında kablo boyları, MCB/RCD/ana şalter adetleri ve çizimdeki sembol adetleri (CSV + çizime tablo); devre tablosu (faz, güç, cos φ, uzunluk, kesit, kablo, eğri, In, RCD) → devre akımı, otomatik koruma önerisi (In ≥ Ib), %e, faz yükleri ve dengesizlik, eşzamanlılıkla talep gücü/akımı, ana şalter önerisi, besleme %e; **faz dengeleme**; **akım taşıma kapasitesi Ib ≤ In ≤ Iz′** (IEC 60364-5-52 B.52.2–B.52.5, B.52.10, B.52.12; döşeme A1/B1/B2/C/E/F/D1/D2, hava B.52.14 ve toprak B.52.15 sıcaklığı, gruplama B.52.17 — demet, tek sıra, delikli tava, merdiven tava; gömülüde kg ve kρ elle; Al ve 60 °C kauçuk kablolarda Iz elle zorunlu); **devre türüne göre %e sınırı** (aydınlatma, priz, motor, diğer) ve **besleme şekline göre Σ%e** (sayaçtan / kendi trafosundan); **motor devreleri** (Pel = P/η, kalkış akımına göre eğri kontrolü); **KAK** anma kaçak akımı ve tipi (AC/A/F/B), ana / yangın KAK, priz ek koruma denetimi; **TN otomatik kesme** Zs·Ia ≤ U0 (Ze girişi; kök panoda IEC 60909 faz-PE döngüsünden türetme, I"k1min, KAK ile kesme, en büyük hat boyu); **kesitleri otomatik boyutlandır** (Iz + %e); **kesme kapasitesi** Ik3 ≤ Icn; tek hat şeması + hesap cetvelinin çizime yerleştirilmesi; CSV |
| Diğer çıktılar | İsteğe bağlı DXF R12 (taramalar çizgi/SOLID olur), SVG, PNG, **ölçekli vektörel PDF** (A4–A0, 1:1–1:2000 veya sığdır, tüm çizim / görünüm / pencere, siyah-beyaz, çizgi kalınlıkları ve tipleri, Türkçe karakterli antet) |
| Parametrik | Geometrik kısıtlamalar (yatay, düşey, paralel, dik, eşit, çakışık, sabit, eşmerkezli) ve boyutsal (uzunluk, yarıçap); tutamaçla düzenlemede ilişkiler korunur; CSHOW/DELCON |
| Dinamik blok | Görünürlük durumlu bloklar (DYNBLOCK); hazır dinamik elektrik sembolleri (priz: normal/etanj/topraklı/çift, anahtar, armatür, koruma) — durum özellik panelinden değişir, DXF'e o durumun bloğu yazılır |
| **3B görünüm** | `3B` / `3DORBIT`: three.js ile döndür/kaydır/yakınlaştır, izometrik ve ana görünümler; 3DFACE, POLYLINE3D, kalınlık (thickness) ile yükseltilmiş polyline/daire/SOLID, yükseklik (elevation), bloklarda Z |
| Tarama ve blok | **İç noktaya tıklayarak otomatik sınır** (kesişen ayrı çizgilerden oda bulma) veya kapalı polyline / daire sınırlarından tarama; iç noktadan oda alanı (AN) (SOLID, ANSI31, ANSI32, ANSI37, NET, LINE; ölçek ve açı), seçimden blok oluşturma (B), çizimdeki blokları ekleme (I) |

### Bilinen sınırlamalar

- **DWG yazma deneyseldir.** Çizim varsayılan olarak DXF 2004 biçiminde kaydedilir. `DWGSAVEBACK` DWG'yi kendi sürümünde, `DWGOUT` R2000 biçiminde yazar; çıktı AutoCAD'de denetlenmemiştir ([yerinde kayıt](docs/features/dwg-yerinde.md), [R2000 yazıcı](docs/features/dwgwrite.md)).
- **Yalnız R12 DXF kaydında** karşılığı olmayan nesneler (MTEXT, DIMENSION, HATCH, SPLINE, ELLIPSE, MLEADER, TABLE) **çizgi + yazıya dönüştürülür** (tarama desenleri LINE, dolu taramalar SOLID üçgenleri). Varsayılan DXF 2004 kaydı bunları kendi türünde yazar; TABLE çizgi ve yazıya dönüşür.
- İç noktadan sınır bulma (`BO`) ekranda görünen kapalı bölgeyle çalışır; küçük boşluklar `HPGAPTOL` ile köprülenir ([ayrıntı](docs/features/gaptol.md)). Adalar `A` seçeneğiyle ayrı polyline olarak çıkarılır.
- Pano modülü Iz'yi IEC 60364-5-52 tablolarından yalnız bakır için hesaplar (döşeme A1, B1, B2, C, E, F, D1, D2); alüminyum veya üretici tablosu için Iz elle girilir. Seçicilik, IEC 60898-1 (MCB) ve IEC 60947-2 (MCCB, Ii ±%20) standart noktalarından türetilen zaman–akım bantlarıyla kontrol edilir; kesin değerlendirme için üretici eğrisi/seçicilik tablosu gerekir.
- PDF'te Latin ve Türkçe yazılar Helvetica ile basılır; Helvetica'da olmayan karakterler için TrueType yazı tipi gömülür ([ayrıntı](docs/features/publish.md)). SHX yazı tipleri PDF'e gömülmez; genişlik faktörü ve eğiklik uygulanır.
- Karmaşık çizgi tiplerinin yazı öğeleri (`GAS_LINE` vb.) ekranda ve PDF'te çizilir; şekil (SHX shape) öğeleri çizilmez, boşluk kalır.
- SPLINE uzatma desteklenmez; ELLIPSE/SPLINE ötelemesi uydurma noktalı SPLINE olarak üretilir (AutoCAD de ötelenmiş elipsi spline yapar). Yuvarla: doğru–doğru, doğru–yay/daire, yay–yay (daireler kırpılmaz); pah: iki LINE; ikisi de polyline'ın tüm doğru–doğru köşelerine (P seçeneği) uygulanabilir.
- SHX stilleri ekranda tek çizgili gliflerle çizilir. Autodesk SHX dosyaları programla gelmez: kendi dosyanızı yüklemezseniz yerleşik yazı tipi kullanılır ve genişlikler birebir aynı olmayabilir ([ayrıntı](docs/features/shx-fonts.md)).
- AutoCAD 3B katıları (3DSOLID/REGION/BODY): düzlem, silindir, koni, küre ve tor yüzleri gösterilir; spline yüzeyleri gösterilmez, yalnız sayıları bildirilir. ACIS yazılmaz, veri DXF'e olduğu gibi taşınır ([ayrıntı](docs/features/acis3d.md)). LibreDWG, DXF'ten okunan LINE/CIRCLE kalınlığını aktarmaz (LWPOLYLINE kalınlığı gelir).
- Kısıtlamalar çizgi, daire, yay, polyline köşe ve düz kenarları, nokta ve bloklarla çalışır ([ayrıntı](docs/features/constraints2.md)); spline ve elips kısıtlanmaz.
- TOLERANCE nesneleri okunur ve korunur, ama oluşturma komutu yoktur. Blok karşılığı olmayan ACAD_TABLE (DXF) gösterilmez.

## Gelişmiş modüller (eklentiler)

<!-- geliştirici -->Aşağıdaki modüller `src/ext/*.js` eklentileri olarak otomatik yüklenir (kayıt API'si: `src/ext-api.js`). Her birinin bağıntıları, kabulleri ve sınırlamaları `docs/features/` altındaki belgede yazılıdır.<!-- /geliştirici -->

| Modül | Komutlar | Belge |
|---|---|---|
| Tablolar: hücre düzenleme, formül, stil, Excel yapıştırma, CSV | `TABLE`, `TABLEDIT`, `TABLESTYLE`, `TABLEEXPORT` | [tablo](docs/features/tablo.md) |
| Otomatik devre oluşturma ve tesisat denetimi | `AUTODEVRE`, `TESISATDENETIM` | [autocircuit](docs/features/autocircuit.md) |
| Fotometri (EULUMDAT .ldt / IES LM-63) ve noktasal aydınlık düzeyi | `FOTOMETRI`, Hesap → fotometri | [photometry](docs/features/photometry.md) |
| Topraklama ağı — IEEE Std 80-2013 adım/dokunma gerilimleri | `TOPRAKAG`, Hesap → IEEE 80 | [earthgrid](docs/features/earthgrid.md) |
| KIRP/UZAT seçenekleri (kenarlar, çit, kenar modu, geri al, Shift) | `TR`, `EX` | [trimmodes](docs/features/trimmodes.md) |
| Diziler (ilişkili dikdörtgen, yol boyunca) | `ARRAYRECT`, `ARRAYPATH`, `ARRAYEDIT` | [arrays](docs/features/arrays.md) |
| Özellikler paleti, hızlı seçim, benzerini seç | `PROPERTIES` / `PR` / Ctrl+1, `QSELECT`, `SELECTSIMILAR`, `MATCHPROP` | [ozellikler](docs/features/ozellikler.md) |
| Katman araçları: yalıt, kapat, dondur, birleştir, sil, gezgin | `LAYISO`, `LAYUNISO`, `LAYOFF`, `LAYFRZ`, `LAYMCH`, `LAYMRG`, `LAYDEL`, `LAYWALK` | [katman-araclari](docs/features/katman-araclari.md) |
| Çok işlevli tutamaçlar, Hızlı Özellikler, gruplar | `QPROPS`, `GROUP`, `UNGROUP`, `PICKSTYLE` | [gripsqp](docs/features/gripsqp.md) |
| Sınır, maske, geometri ölçümü, gelişmiş özellik eşleme | `BO`, `WIPEOUT`, `MEA`, `MA` → `A` | [geomtools](docs/features/geomtools.md) |
| 3B: yükseklik/kalınlık, EXTRUDE, 3DFACE, görsel stiller, Z kesit, 3B ölçüm | `ELEV`, `EXTRUDE`, `3DFACE`, `VS` | [model3d](docs/features/model3d.md) |
| Yazı stilleri (genişlik/eğiklik) ve karmaşık çizgi tipleri, PSLTSCALE | `STYLE`, `LINETYPE`, `PSLTSCALE` | [textltype](docs/features/textltype.md) |
| SHX yazı tipleri (shapes/unifont/bigfont ayrıştırıcı, tek çizgili çizim, yerleşik çizgi yazı tipi), FONTALT, eksik yazı tipi eşlemesi, TrueType aile adı | `EKSIKFONT`, `SHXYUKLE`, `FONTALT`, `VCSHXDRAW` | [shx-fonts](docs/features/shx-fonts.md) |
| DXF uyumluluğu: VOLTCAD XDATA, yerel ARC_DIMENSION, tablo | `XDLIST`, `DXFUYUM` | [dxfcompat](docs/features/dxfcompat.md) |
| Visual LISP: `vlax-curve-*`, `vla-get/put-*`, `vlax-*` yardımcıları | LISP | [vlisp](docs/features/vlisp.md) |
| Araç paletleri, CUI makroları, klavye kısayolları | `PALET`, `KISAYOL` | [palettes](docs/features/palettes.md) |
| Büyük dosya performansı (≈300 bin nesne) ve ölçüm araçları | `tools/perf-*` | [perf](docs/features/perf.md) |
| Yayları koruyan, kendini kesmeyen öteleme (CavalierContours yöntemi) | `O` / `OFFSET` (T, E, L, M), `OFFSETGAPTYPE` | [offset2d](docs/features/offset2d.md) |
| Boşluk toleranslı sınır ve tarama | `BO`, `H` → `T`, `HPGAPTOL` | [gaptol](docs/features/gaptol.md) |
| Katman durumları, katman filtreleri, hazır elektrik durumları | `LAYERSTATE` | [layerstates](docs/features/layerstates.md) |
| Bellek bütçeli sınırsız geri alma, UNDO seçenekleri | `UNDO`, `UNDOMEM` | [undo](docs/features/undo.md) |
| Ek nesne yakalama (PER, TAN, NEA, APP, EXT, PAR, M2P, FROM) | OSNAP diyaloğu, istemde yazılı geçersiz kılma | [osnap](docs/features/osnap.md) |
| Tutamaçlar: bütün nesne türleri, sıcak tutamaç kipleri, çok işlevli seçenekler | `GRIPS`, `GRIPSIZE`, `GRIPOBJLIMIT`, `GRIPMULTIFUNCTIONAL` | [tutamac](docs/features/tutamac.md) |
| Tuvalde sağ tık menüleri (AutoCAD SHORTCUTMENU), durum çubuğu ve özelleştirmesi | sağ tık, `OPTIONS` / `OP`, durum çubuğunda ☰ | [context-menus](docs/features/context-menus.md) |
| Paletleri taşıma, yapıştırma, yüzdürme, sekmeyle yığma, otomatik gizleme; Modüller listesi; temiz ekran | palet başlığını sürükleyin, Ctrl+0/1/2/3/8/9, `MODULLER`, `PALETDUZENI` | [dock](docs/features/dock.md) |
| Adlandırılmış çalışma alanları (palet düzeni ve durum çubuğu), varsayılana dönüş, profil dosyası | durum çubuğunda dişli, `WORKSPACE`, `WSSAVE`, `WSCURRENT`, `WSRESET` | [workspaces](docs/features/workspaces.md) |
| Seçenekler penceresi: imleç ve seçim kutusu boyu, renkler, seçim, tutamaç, çizim yardımı, profiller | `OPTIONS` / `OP`, `CURSORSIZE`, `PICKBOX` | [options](docs/features/options.md) |
| Klavye, fare, çift tık, sağ tık menüsü ve araç çubuğu özelleştirme; güvenli içe aktarma | `CUI`, `KISAYOL`, `CUIEXPORT`, `CUIIMPORT` | [cui](docs/features/cui.md) |
| Akıllı ölçü, taban/sürekli ölçü, hızlı ölçü | `DIM`, `DIMBASELINE`, `DIMCONTINUE`, `QDIM` | [smartdim](docs/features/smartdim.md) |
| Canlı alanlar (tarih, dosya, pafta no, ölçek, proje, nesne özelliği) | `FIELD`, `UPDATEFIELD` | [fields](docs/features/fields.md) |
| CAD standartları denetimi | `STANDARDS`, `CHECKSTANDARDS`, `LAYTRANS` | [standards](docs/features/standards.md) |
| Blok sayımı ve canlı sayım tablosu | `COUNT` / `SAY`, `COUNTTABLE` | [count](docs/features/count.md) |
| .vcad v2: kalıcı nesne kimliği (UID), sürüm göçü, zip kapsayıcı | otomatik | [vcad2](docs/features/vcad2.md) |
| Görünüm küpü (3B) | `3B` görünümünde | [viewcube](docs/features/viewcube.md) |
| 3B dışa aktarma: glTF/GLB, STL, OBJ, 3MF | `3DEXPORT` | [export3d](docs/features/export3d.md) |
| Dosya kilidi ve dış değişiklik algılama (masaüstü) | otomatik | [checkout](docs/features/checkout.md) |
| Nesne seçimi (AutoCAD modeli): tıklar birikir, Shift çıkarır; tık-tık ya da sürükleme penceresi, önizleme, seçim döngüsü (Ü3.1) | `PICKADD`, `PICKFIRST`, `PICKAUTO`, `PICKDRAG`, `SELECTIONPREVIEW`, `SELECTIONCYCLING`, Ctrl+A, Ctrl+W, Shift+Boşluk | [secim](docs/features/secim.md) |
| `Nesneleri seçin` istemi: kement (Boşluk: Pencere/Kesişen/Çit), W/C/BOX/F/WP/CP/G/ALL/L/P/A/R/M/U/SI seçenekleri ve Türkçe karşılıkları, "n bulundu" (Ü3.2) | `W`, `C`, `F`, `WP`, `CP`, `P`, `L`, `ALL`, `R`, `U`, `?` | [secim](docs/features/secim.md) |
| Polar izleme ve nesne yakalama izleme (OTRACK), PolarSnap, F9 yakalama / F7 ızgara (Ü1.8) | F10, F11, F9, F7, F8, `SNAP`, `GRID`, `ORTHO`, `POLARANG`, `POLARMODE` | [polar-otrack](docs/features/polar-otrack.md) |
| AutoCAD tipi yazdırma: NoPlot/Defpoints katmanları basılmaz; cihaz (PDF, SVG, sistem yazıcıları, OS diyaloğu), ISO/ANSI/ARCH + özel kâğıt, Display/Extents/Limits/Window/Layout, ölçek listesi, ofset/ortala, ters çevirme, çizgi kalınlığı ölçekleme, stil tablosu seçici, kısmi ve tam önizleme, çizimde saklanan sayfa ayarları (Ü4.1–Ü4.3, Ü4.5) | `PLOT` / Ctrl+P, `-PLOT`, `PAGESETUP`, `PREVIEW`, `LIMITS` | [plot](docs/features/plot.md) |
| Komut satırı otomatik tamamlama (komut, LISP, değişken, blok, katman; orta-dize), AutoCorrect, Yukarı/Aşağı geçmişi, F2 geçmiş penceresi, komut günlüğü (Ü1.4) | F2, `INPUTSEARCHOPTIONS`, `COPYHIST`, `LOGFILEON`, `AUTOCOMPLETEMODE` | [komutsatiri-tamamlama](docs/features/komutsatiri-tamamlama.md) |
| Dinamik giriş: imleç yanında istem, X/Y ve uzunluk/açı alanları, Tab kilidi, göreli ikinci nokta (`#` mutlak), `<45` açı geçersiz kılma, ↓ seçenek listesi (Ü1.5) | F12, `DYNMODE`, `DYNPROMPT`, `DYNPICOORDS`, `DYNPIFORMAT` | [dynamic-input](docs/features/dynamic-input.md) |
| acad.pgp takma ad tablosu (≈ 340 AutoCAD varsayılanı), ALIASEDIT, önekler (`_` `.` `-`), şeffaf komutlar (`'Z`, `'CAL`, `'LA`), ZOOM seçenekleri, -LAYER, UNITS, dosya komutları (Ü1.3) | `ALIASEDIT`, `REINIT`, `LA`, `-LA`, `PR`, `Z`, `-P`, `CAL`, `QC`, `UN`, `OPEN`, `QSAVE`, `SAVEAS`, `CLOSE`, `UNDEFINE` | [pgp](docs/features/pgp.md) |
| Çizim stili tabloları: CTB/STB okuma-yazma, PDF çıktısında uygulama, tablo editörü, varsayılan tablolar (Ü4.4) | `STYLESMANAGER` / `CTB` | [plotstyles](docs/features/plotstyles.md) |
| Yayınlama (PUBLISH, Ü4.6): sayfa listesi (paftalar, Model, eklenen DWG/DXF çizimleri), sayfa başına kâğıt / yön / ölçek, sıra, tek PDF ya da ayrı PDF'ler (ZIP), PDF katmanları (OCG), saydamlık, IMAGE çıktısı, Unicode yazı tipi gömme (TTF alt küme), yer imleri, PDF üst bilgisi, DSD listesi | `PUBLISH` / `YAYINLA` | [publish](docs/features/publish.md) |
| Yazı: yerinde MTEXT düzenleyicisi (biçim kaybı düzeltildi; kalın/italik, renk, yükseklik, yığın, paragraf hizası, sütun), çizimde biçimli MTEXT, DTEXT satır akışı, çift tıkla düzenleme (yazı, öznitelik, tablo, ölçü), bul / değiştir (Ü3.7) | `DTEXT`, `MTEXT`, `TEXTEDIT` (`ED`), `EATTEDIT`, `FIND` (`BUL`) | [text-editor](docs/features/text-editor.md) |
| Ölçü stili yöneticisi (oluştur / değiştir / geçersiz kıl / karşılaştır, çizimde ve DXF DIMSTYLE tablosunda saklanır), MLEADER hizala / topla (Ü3.8) | `DIMSTYLE`, `-DIMSTYLE`, `DIMOVERRIDE`, `MLEADERALIGN`, `MLEADERCOLLECT` | [dimstyle](docs/features/dimstyle.md) |
| Hesap ve abonelik (Ü6): sistem tarayıcısında giriş (OAuth 2.1 + PKCE), Ed25519 imzalı yetki belirteci (14 gün çevrimdışı), Standard/Pro/Team bayrakları ve PRO rozeti, 30+14 gün kartsız deneme, cihaz sınırı, Team koltuk ve davet, KVKK döküm/silme, Hakkında + kaynak bağlantısı + NOTICE; hesap sunucusu `server/` (dağıtım yok) | `HESAP`, `LISANS`, `HAKKINDA`, `EKIP`, `EKIPKATIL` | [hesap-yetki](docs/features/hesap-yetki.md) |
| Yasal metinler (TASLAK, avukat onayı gerekli): ön bilgilendirme, mesafeli satış, abonelik koşulları, KVKK aydınlatma ve madde madde açık rıza, künye; sürümlü, kabul kaydı cihazda; çerez paneli (zorunlu dışı varsayılan kapalı), web görüntüleyici için statik sayfalar (Ü6.8) | `YASAL`, `CEREZ` | [legal](docs/features/legal.md) |
| Bulut proje deposu ve paylaşım (Ü6.9): uçtan uca şifreli kayıt (içerik ve adlar sunucuya düz metin gitmez), sürüm geçmişi ve geri yükleme, çakışmada "ikisini de sakla", süreli / parolalı paylaşım bağlantısı, ekip klasörleri (anahtar parmak izi doğrulama), bütün verimi sil<!-- geliştirici -->; sunucu `server/storage` (S3 uyumlu ya da yerel depo)<!-- /geliştirici --> | `BULUTDEPO`, `BULUTKAYDET`, `BULUTESITLE`, `BULUTSURUM`, `BULUTPAYLAS`, `BULUTBAGLANTI`, `BULUTAYAR`, `BULUTVERISIL` | [cloud](docs/features/cloud.md) |
| Revizyon etki raporu (iki revizyon arasında pano, kablo, yük, metraj farkı ve yeniden yapılacak hesaplar) ve onaya göndermeden ön kontrol (EDAŞ / belediye profili; antet, devre, hesap, katman, ölçek maddeleri; PDF) (Ü8A) | `REVETKI` / `REVIMPACT`, `ONKONTROL` / `PRECHECK`, `ONKONTROLAYAR` | [revimpact](docs/features/revimpact.md), [precheck](docs/features/precheck.md) |
| Çapraz kontrol (deneme): plan, pano cetveli, tek hat şeması ve PANO verisi birbirini tutuyor mu; ne okundu, ne okunamadı; elle alan gösterme, "biliniyor" işareti, PDF ve CSV | `CAPRAZKONTROL` / `CROSSCHECK` | [capraz-kontrol](docs/features/capraz-kontrol.md) |
| Tek tık proje dosyası (çizim + paftalar + hesaplar + metraj + revizyon listesi; dizinli ZIP / birleşik PDF) ve faturadan reaktif ceza hesabı, kompanzasyon önerisi (Ü8A) | `PROJEPAKET`, `REAKTIFCEZA`, `REAKTIFCEZAPDF` | [projpack](docs/features/projpack.md), [reactivepenalty](docs/features/reactivepenalty.md) |

## Elektrik, aydınlatma, GES, PLC ve hakediş modülleri (Dalga 2)

Aşağıdaki modüller şunlardır (elektrik zekâsı, SIMARIS/EPLAN mantığı, DIALux/Relux mantığı, GES, PLC, hak ediş). Her belgede komutlar, bağıntılar, standart maddeleri, kabuller ve sınırlamalar yazılıdır. "Doğrulanmalı" diye işaretli değerler kullanıcının kendi standart nüshasıyla kontrol etmesi gereken değerlerdir. Hesaplar mühendis kontrolünün yerini tutmaz.

| Modül | Belge |
|---|---|
| Eylem kaydedici (ACTRECORD) ve merkezî sistem değişkenleri (SETVAR, SYSVARMONITOR) | [actrec](docs/features/actrec.md) |
| Ark parlaması (Dalga 2e-1 + 2e-2): IEEE 1584-2018 çekirdeği, çalışma, etiket, DGUV-I 203-077, IEC TR 61641 | [arcflash](docs/features/arcflash.md) |
| Canlı metraj + maliyet — inceleme düzeltmeleri | [boqcost-fix](docs/features/boqcost-fix.md) |
| Canlı metraj + maliyet (keşif): poz, birim fiyat, fire payı, fiyat listesi | [boqcost](docs/features/boqcost.md) |
| Pano yerleşimi v1 — muhafaza, montaj plakası, DIN ray, kablo kanalı, IEC 61439 kontrolleri | [cabinet](docs/features/cabinet.md) |
| Hesap yüzeyleri, EN 12464-1 ızgarası, görev alanı / yakın çevre / arka plan | [calcsurf](docs/features/calcsurf.md) |
| Cihaz ve ürün kataloğu (tip kataloğu) v1 | [catalog](docs/features/catalog.md) |
| KARŞILAŞTIR / DWGCOMPARE: çizim ve sürüm karşılaştırma | [compare](docs/features/compare.md) |
| Kısıtlar 2 — inceleme düzeltmeleri | [constraints2-fix](docs/features/constraints2-fix.md) |
| Kısıtlar 2 — PlaneGCS çözücüsü, yeni kısıt türleri, DOF/çelişki teşhisi, AUTOCONSTRAIN, parametre tablosu | [constraints2](docs/features/constraints2.md) |
| Veri tablosu (VERITABLO) ve XLSX profilleri (Dalga 2e-12) | [datagrid](docs/features/datagrid.md) |
| Talep katsayısı kural motoru ve yük özeti (Dalga 2e-11) | [demand](docs/features/demand.md) |
| Cihaz / işlev modeli, elektriksel çapraz referans, kontak görüntüsü, kesinti noktaları ve IEC 60617 şema sembolleri | [devices](docs/features/devices.md) |
| Boyutlandırma motoru — 4 ölçüt, I²t, PE/N, paralel kablo, kilit, kapsam; koruma kural paketi (Dalga 2c-8) | [dimension](docs/features/dimension.md) |
| DXF kayıpsızlığı — inceleme düzeltmeleri (d2/dxfpass-fix) | [dxfpass-fix](docs/features/dxfpass-fix.md) |
| DXF 2007, 2010, 2013 ve 2018 yazımı (SAVEAS, SAVEFORMAT) | [dxf-surumleri](docs/features/dxf-surumleri.md) |
| Çizim şablonları: NEW, QNEW, SAVETEMPLATE, TEMPLATES (.dwt / .dxf / .vcad) | [sablonlar](docs/features/sablonlar.md) |
| Örnek proje (ORNEKPROJE): 3+1 daire elektrik planı, kopya olarak açılır | [ornek-proje](docs/features/ornek-proje.md) |
| DXF kayıpsızlığı (passthrough) ve DXF'te kimlik kalıcılığı (tanıtıcı + UID) | [dxfpass](docs/features/dxfpass.md) |
| EN 1838 acil aydınlatma paketi (Dalga 2d — L5) | [emergency](docs/features/emergency.md) |
| Bulguların kural motoruna taşınması (Dalga 2c-14b) | [findings](docs/features/findings.md) |
| GLDF ve L3D armatür verisi içe aktarma (Dalga 2d — L4) | [gldf](docs/features/gldf.md) |
| GES / BESS bağlantı ön değerlendirmesi: gerilim yükselmesi, Ik katkısı, ters güç (Dalga 2e-10) | [gridconn](docs/features/gridconn.md) |
| Ağ çapında harmonik yük akışı, frekans taraması, filtre tasarımı ve emisyon tahsisi (Dalga 2e-4) | [harmflow](docs/features/harmflow.md) |
| Harmonik analizi (HARMONİK) | [harmonics](docs/features/harmonics.md) |
| Tarama 2 — inceleme düzeltmeleri | [hatch2-fix](docs/features/hatch2-fix.md) |
| Tarama 2: .PAT desenleri, gradyan dolgu, ilişkili tarama, HATCHEDIT, yol boyunca tarama | [hatch2](docs/features/hatch2.md) |
| BÖLGE (REGION), 2B boolean ve kütle özellikleri (MASSPROP) | [hatchless](docs/features/hatchless.md) |
| OVERKILL / HIJYEN — inceleme düzeltmeleri (Dalga 2) | [hygiene-fix](docs/features/hygiene-fix.md) |
| OVERKILL ve proje temizliği (OVERKILL / -OVERKILL / HIJYEN / CLEANUP) | [hygiene](docs/features/hygiene.md) |
| 3B armatür çekirdeği ve çoklu armatür tipi (Dalga 2d — L1) | [illum](docs/features/illum.md) |
| İşlem günlüğü, İşlem API'si v1 ve yerel adlandırılmış sürümler | [journal](docs/features/journal.md) |
| Eski dalların birleştirilmesi (Dalga 2c-14a) | [legacy](docs/features/legacy.md) |
| Aydınlatma enerjisi: LPD, LENI (EN 15193-1 basit yöntem) ve elektrik bağı | [lightenergy](docs/features/lightenergy.md) |
| Yıldırımdan korunma — IEC 62305-3 dış YKS (yuvarlanan küre, ağ, iniş, ayırma mesafesi) | [lightning](docs/features/lightning.md) |
| Aydınlatma tasarım raporu ve uygunluk tabloları (AYDRAPOR) | [lightreport](docs/features/lightreport.md) |
| Aydınlatma görselleştirme: LVK, sahte renk, fotometrik katı, iyileştirilmiş izolüks (Dalga 2d-L6) | [lightviz](docs/features/lightviz.md) |
| Yük akışı: faz bazında, karmaşık; fazörsel ΔU, R(θ), kompanzasyon (Dalga 2c-5) | [loadflow](docs/features/loadflow.md) |
| Kayıplar, trafo/jeneratör seçimi, TOC/PEI (Dalga 2c-9) | [losses](docs/features/losses.md) |
| Bakım faktörü (CIE 97 yöntemi) ve sabit aydınlık düzeyi kontrol faktörü FC | [maint](docs/features/maint.md) |
| Statik motor kalkışı ve sıralı kalkış (Dalga 2e-5) | [motorstart](docs/features/motorstart.md) |
| OG/AG koruma rölesi koordinasyonu — IEC 60255-151 / IEEE C37.112 | [mvprot](docs/features/mvprot.md) |
| Bağlantı grafiği (netgraph) — inceleme düzeltmeleri | [netgraph-fix](docs/features/netgraph-fix.md) |
| Elektrik bağlantı grafiği (netgraph), etki analizi (ETKI) ve "şalteri aç" simülasyonu | [netgraph](docs/features/netgraph.md) |
| Ağ modeli, işletme modları ve sistem topraklama tipi (Dalga 2c-4) | [netmodel](docs/features/netmodel.md) |
| Seyrek karmaşık çözücü, çözücü işçisi, ağ dışa aktarımı ve doğrulama koşumu (Dalga 2e-3) | [netsolver](docs/features/netsolver.md) |
| PDF altlığı (PDFUNDERLAY: çok sayfa, kırpma, karşıtlık / soldurma / tek renk, PDF katmanları), iki noktayla ölçekleme, resimden çizgi (r6) | [pdf-altlik](docs/features/pdf-altlik.md) |
| PDFIMPORT iyileştirmeleri — inceleme düzeltmeleri | [pdfimport2-fix](docs/features/pdfimport2-fix.md) |
| PDFIMPORT — PDF katmanları, yay/daire tanıma, çizgi kalınlığı ve yazı | [pdfimport2](docs/features/pdfimport2.md) |
| İşçide geometri (GEOMWORKER) — inceleme düzeltmeleri | [perfworker-fix](docs/features/perfworker-fix.md) |
| İşçide geometri (GEOMWORKER) — büyük dosya açılışında tesselasyonun ayrıştırma işçisine taşınması | [perfworker](docs/features/perfworker.md) |
| PLC atama listesi, adres şablonları, PLC kuralları ve G/Ç sayımı (Dalga 2e-13) | [plc](docs/features/plc.md) |
| Çalışma anında eklenti yükleme, manifest ve SECURELOAD | [pluginhost](docs/features/pluginhost.md) |
| Hak ediş: miktar / dönem motoru, revizyon metraj farkı, formüllü XLSX (2e-14) | [progress](docs/features/progress.md) |
| FV DC kablo, DC koruma, DC/AC SPD, FV tek hat şeması ve lisanssız GES proje dosyası (Dalga 2e-7 + 2e-9) | [pvelec](docs/features/pvelec.md) |
| GES yerleşimi — modül masaları, sıra aralığı / GCR, string kablolama ve metraj, güneş konumu (Dalga 2e-8) | [pvlayout](docs/features/pvlayout.md) |
| Eğimli arazide GES — arazi yüzeyi (nokta, eşyükselti eğrisi, NCN / XYZ / LandXML), masaların araziye oturması, ayak boyu, kazı-dolgu, masa masa gölge ve verim (GESARAZI, ARAZIOKU, ARAZIBOY) | [pvterrain](docs/features/pvterrain.md) |
| FV string boyutlandırma — katalog türleri, PAN/OND okuyucu, IEC 62548-1 denetimi (Dalga 2e-6) | [pvstrings](docs/features/pvstrings.md) |
| Radyozite — dolaylı bileşen (RADYOZITE) | [radiosity](docs/features/radiosity.md) |
| IEC 81346 cihaz kodu (refdes), proje yapı ağacı, sayfa üst verisi / ızgarası ve DT numaralama | [refdes](docs/features/refdes.md) |
| Rapor motoru, `.vform` şablonları, gezinmeli PDF ve XLSX (Dalga 2c-12) | [reports](docs/features/reports.md) |
| Oda modeli (ODA) | [room](docs/features/room.md) |
| Bildirime dayalı kural motoru ve MESAJLAR paleti (Dalga 2c-1) | [rules](docs/features/rules.md) |
| Kısa devre genişletme (Dalga 2c-6): Ik3 / Ik2 / Ik1 max-min, jeneratör, KGK, çok kaynak (Z-bus) | [sc2](docs/features/sc2.md) |
| Işık sahneleri, kontrol grupları, sonuç bayatlama ve DALI denetimi | [scenes](docs/features/scenes.md) |
| Şema ağı: pin düzeyi potansiyel, klemens / fiş, kablo damarları, tel numaralama (Dalga 2c-11) | [schemnet](docs/features/schemnet.md) |
| Zaman–akım (TCC) paketi — elektronik açma (LSIG), gG sigorta, kaplamalar, tolerans zarfı, seçicilik (Dalga 2c-7) | [tcc](docs/features/tcc.md) |
| Pano ısıl hesabı — IEC TR 60890 + bara sıcaklık artışı (DIN 43671) | [thermal](docs/features/thermal.md) |
| UGR noktası, CIE 190 tablo yöntemi ve armatür parıltı tablosu (Dalga 2d — L7) | [ugr](docs/features/ugr.md) |
| Dış referanslar: XREF paleti, XATTACH, XRELOAD / UNLOAD / DETACH / BIND, XCLIP | [xref](docs/features/xref.md) |

Araştırma ve yol haritası: [docs/arastirma/](docs/arastirma/).

## 3B, IFC, GES verimi ve pano imalatı modülleri (Dalga 3)

Bu modüller: 3B katı çekirdeği, kesitler ve IFC alışverişi, dengesiz yük akışı ve ısıl hesaplar, GES verim zinciri, pano imalatı ve EPLAN tarzı kurallar. "Doğrulanmalı" işaretli değerler kullanıcının kendi standart nüshasıyla kontrol edilmelidir. DWG yazma deneyseldir.

| Modül | Belge |
|---|---|
| ACIS SAT okuma ve POLYFACE / çokgen ağı görüntüleme | [acis3d](docs/features/acis3d.md) |
| Arıza simülasyonu ve seçicilik canlandırması (S10) | [faultsim](docs/features/faultsim.md) |
| Ağ görünümleri, mod paftaları, belge CSV ve AGTASARIM sihirbazı | [agtasarim](docs/features/agtasarim.md) |
| Bara kuvvetleri (IEC 60865-1), bara kanalı (S12) ve yangın dayanımı (S13) | [busbar](docs/features/busbar.md) |
| Bara kuvvetleri / bara kanalı — inceleme düzeltmeleri | [busbar-fix](docs/features/busbar-fix.md) |
| Bloklaştır: BLOKLASTIR / BLOCKIFY — patlatılmış sembolleri INSERT'e çevirme | [blockify](docs/features/blockify.md) |
| Cihaz seçimi (CIHAZSEC), şema kuralları / ERC (SEMADENETIM) ve revizyon yönetimi (REVIZYON) | [eplanrules](docs/features/eplanrules.md) |
| DC sistem hesapları: IEC 61660-1 DC kısa devre, DC ark, akü / KGK boyutlandırma, akü odası havalandırması | [dcsys](docs/features/dcsys.md) |
| Deneysel DWG yazma (R2000 / AC1015) | [dwgwrite](docs/features/dwgwrite.md) |
| Dengesiz 3 faz yük akışı, aşama 1 — radyal, abc | [unbal1](docs/features/unbal1.md) |
| Dinamik motor hızlanması ve gerilim dalgalanması / flicker | [motordyn](docs/features/motordyn.md) |
| Dış alan aydınlatması (EN 12464-2), kamaşma değerlendirmesi GR ve ışık kirliliği (CIE 150) | [outdoor](docs/features/outdoor.md) |
| Ek açıklama ölçeği (CANNOSCALE): ek açıklamalı yazı, ölçü ve MLEADER; pafta penceresinde pencere ölçeği | [annoscale](docs/features/annoscale.md) |
| Formül motoru (ızgara katmanı) | [formula](docs/features/formula.md) |
| FV topraklama / eşpotansiyel bağlama + IEC 62446-1 devreye alma formları | [pvcomm](docs/features/pvcomm.md) |
| GES yıllık verim motoru, kayıp zinciri ve öz tüketim | [pvyield](docs/features/pvyield.md) |
| IFC içe aktarma: mimari altlık, kat kesiti, IfcSpace → oda | [ifcin](docs/features/ifcin.md) |
| IFC4 dışa aktarma (elektrik nesneleri + mahaller) ve IDS doğrulama | [ifcout](docs/features/ifcout.md) |
| İklim verisi, ayrıştırma, transpozisyon, ufuk ve IAM | [pvweather](docs/features/pvweather.md) |
| İlişkisel ölçü (DIMASSOC / DIMREASSOCIATE) ve yerel MLEADER (çoklu kılavuz, MLEADERSTYLE, devre balonu) | [annot](docs/features/annot.md) |
| Katı modeli (VSOLID) ve katı çekirdeği | [kernel3d](docs/features/kernel3d.md) |
| Keyfi kesit düzlemi, kesit dolgusu, 2B kesit ve FLATSHOT | [section3d](docs/features/section3d.md) |
| OG kablo ampasitesi (IEC 60287) ve trafo ısıl yaşlanma (IEC 60076-7) | [thermeq](docs/features/thermeq.md) |
| Ortak BVH ve ışın sorgu işçisi | [bvhcommon](docs/features/bvhcommon.md) |
| Otomatik genel ve acil armatür yerleşimi + EN 50172 belgeleri + TR acil aydınlatma profili | [lightauto](docs/features/lightauto.md) |
| Pano denetimleri: 2,5B çakışma + kanal doluluğu + ısıl entegrasyon | [cabcheck](docs/features/cabcheck.md) |
| Pano görünüşleri (P9), 3B pano (P10) ve NC delik / kesim DXF'i (P8) | [cabviews](docs/features/cabviews.md) |
| PLC kart sayfaları, tablodan geri okuma (reconcile), alarm listesi ve SCADA mimik SVG'si | [plcpages](docs/features/plcpages.md) |
| Sanal kablolama (P4) + imalat tel listesi (P6) | [vwire](docs/features/vwire.md) |
| SEMAURET — devre / motor listesinden şema sayfası üretimi (E20) | [schemgen](docs/features/schemgen.md) |
| SWEEP (süpürme), 3B kablo tavası ağı, tava doluluğu ve 3B boy ile gerilim düşümü | [sweeptray](docs/features/sweeptray.md) |
| Sürücülü motor (VFD) yük tipi | [vfdload](docs/features/vfdload.md) |
| Tehlikeli bölge sınıflandırması (ATEX) ve Ex ekipman denetimi | [atex](docs/features/atex.md) |
| Teknik şartname ve fiyat listesi içe aktarma (XLSX / PDF) | [budget](docs/features/budget.md) |
| Topraklama yöntem profili (EN 50522 / TR) ve IEC 62305-2 yıldırım risk analizi | [earthlp](docs/features/earthlp.md) |
| Şema makroları ve şablon kütüphanesi (`.vmac`) | [vmac](docs/features/vmac.md) |
| Özel ölçek listesi (SCALELISTEDIT): yazdırma ve pafta penceresinde kullanıcı tanımlı ölçekler | [scalelist](docs/features/scalelist.md) |

## Ajan, web, mobil ve bulut modülleri (Dalga 4)

Plan: `docs/arastirma/2026-12-13-dalga-4-plani.md`. Çizim verisi ve kişisel veri makineden yalnız açık rızayla çıkar: rıza hedef başına verilir, varsayılanı kapalıdır, her gönderimde önizleme gösterilir ve bütün çıkışlar tek kapıdan geçer. "Doğrulanmalı" işaretli değerler kullanıcının kendi standart nüshasıyla kontrol edilmelidir. Telifli tablolar (CIE r-tabloları vb.) dağıtılmaz, kullanıcı içe aktarır.

| Modül | Belge |
|---|---|
| Çizim verisi çıkış kapısı (GIZLILIK): açık rıza, gönderim önizlemesi, azaltma (katman adı / metin / yazar silme, orijine taşıma), yerel denetim kaydı, daraltılmış CSP, Electron ad alanlı IPC düzeni | [privacy](docs/features/privacy.md) |
| Yol yüzeyi r-tablosu: veri modeli, CSV/JSON içe aktarma, enterpolasyon, q0 / S1 / S2 (4A) | [road-rtable](docs/features/road-rtable.md) |
| Yol yüzeyi parıltısı EN 13201-3: hesap alanı, noktalar, gözlemciler, L̄ / Uo / Ul (4B) | [road-luminance](docs/features/road-luminance.md) |
| Yol aydınlatması aydınlık düzeyi sınıfları C, P, HS, SC, EV: EN 13201-3 ızgarası, Eh / Ehs / Esc / Ev, sınıf denetimi, aşırı aydınlatma bayrağı (4B) | [road-illum](docs/features/road-illum.md) |
| Gün ışığı gök modelleri (CIE 15 genel gök, kapalı/açık gök, Perez tüm-hava) ve Tregenza/Reinhart gök bölütlemesi | [daylight-sky](docs/features/daylight-sky.md) |
| İklim verisinden gün ışığı: EPW aydınlık alanları, Perez 1990 ışık etkinliği, kullanım takvimi, kullanıcının EPW'sinden Ev,d,med (4B) | [daylight-climate](docs/features/daylight-climate.md) |
| Gün ışığı faktörü: pencere tümleviyle gök bileşeni (SC), dış yansıyan bileşen (ERC), BRE bölünmüş akı iç yansıyan bileşen (IRC), Littlefair ortalama DF, ızgara işçisi | [daylight-df](docs/features/daylight-df.md) |
| Render sahnesi `vcrender/1`: kameralar (glTF 2.0 kamera modeli), EV pozlama, ışık sahnesi bağı (RSAHNE, RKAMERA) | [renderscene](docs/features/renderscene.md) |
| Render malzemeleri `vcmat/1`: elektrik tesisine özgü PBR kütüphanesi (glTF 2.0 + KHR_materials_*), nesne > blok > katman atama, ρ ↔ baseColor, CCT ışık renkleri, EN 12464-1 yansıtma uyarıları (MALZEME, RMAT) | [materials](docs/features/materials.md) |
| Fotometrik render ışıkları: armatür (EULUMDAT / IES, L3D) → nokta / spot ışık, ışın / alan açısı, IES profil üst verisi; EULUMDAT → IES LM-63-2019 yazıcı (4B) | [photolights](docs/features/photolights.md) |
| B-rep modülü (OCCT WASM) çalışma zamanı: onaylı tek seferlik indirme, SHA-256 doğrulama, yerel önbellek, işçi + satır içi yedek (OCCT komutu) | [brep-runtime](docs/features/brep-runtime.md) |
| Ortak çalışma belge bağlama: çizim ↔ CRDT çift yönlü, uzak adımlar geri al yığınına girmez, işlem günlüğünde "Uzak" (4B) | [collab-binding](docs/features/collab-binding.md) |
| Katıya (VSOLID) kesin B-rep alanı: `.vcad` brep girdisi, modülsüz ağla açılış, MASSPROP kesin değerler ve atalet, ağ boolean'ında B-rep düşürme bildirimi (KATIBREP) | [brep-model](docs/features/brep-model.md) |
| Dokunmatik kabuk: telefonda 3 noktalı alt sayfa, tablette çekmece örtüsü, güvenli alan, klavye payı, ≥ 44 px hedefler (DOKUNMATIK, DOKUNHEDEF) | [touch-shell](docs/features/touch-shell.md) |
| PWA kabuğu: katmanlı çevrimdışı önbellek (ilk ziyarette ağdan inen en çok ≈ 4 MB gzip, en kötü dil; ham Türkçe çekirdek 9,4 MB), "Yeni sürüm hazır — yenile" bildirimi, yükleme, `.vcad` dosya işleyicisi (PWADURUM, UYGULAMAYUKLE, GUNCELLEMEDENETLE) | [pwa](docs/features/pwa.md) |
| Platform dosya katmanı (web): Chrome/Edge'de File System Access ile aç ve aynı dosyaya "Kaydet", iPhone/iPad'de Paylaş sayfası, yüklü uygulamaya paylaşım hedefi (DWG/DXF/VCAD), son dosyaların yerel kopyası yalnız açık rızayla; masaüstü yolu değişmez (DOSYAPLATFORM, SONDOSYALAR, PAYLAS; 4C) | [pwa-dosya](docs/features/pwa-dosya.md) |
| Yapay zekâ ajanının CAD araçları (AJANARACLARI): nesne bulma ve okuma, öneri (dryRun, atomik UID denetimi), korumalı LISP (çizim kopyasında, süre sınırlı), metraj, ayrı rızalı görünüm görüntüsü; çıktılar token bütçesine sığar (4B) | [agent-tools-cad](docs/features/agent-tools-cad.md) |
| Yapay zekâ ajanının elektrik araçları (AJANELEKTRIK): kablo kesiti, pano çizelgesi, otomatik devre, genel / acil aydınlatma yerleşimi, tesisat denetimi, IEC 60909 kısa devre; sayılar PANO / AUTODEVRE / ARMYERLES modüllerinden, her çıktıda varsayımlar, uyarılar, kaynak madde ve motor; öneriler çizimin kopyasında (4C) | [agent-tools-elec](docs/features/agent-tools-elec.md) |
| Yapay zekâ ajanı sağlayıcıları (AJANSAGLAYICI): Anthropic Claude, OpenAI uyumlu uç noktalar (Azure, yerel sunucular), yerel Ollama; kendi anahtarınız, modeller listeden, bulut varsayılan kapalı (sağlayıcı + proje başına rıza), akış ve araç kullanımı | [agent-providers](docs/features/agent-providers.md) |
| Eklenti korumalı alanı sertleştirmesi: nabız bekçisi (yanıt vermeyen eklenti uyarıyla durur), ağ günlüğü (PLUGINNETLOG; gövde ve sorgu saklanmaz), eklenti başına ağ kapatma, çizim değişikliğinde "her seferinde sor", manifest v2 (izin gerekçesi, köken amacı, KVKK md. 10 aydınlatma); apiVersion 1 uyumlu (4D) | [plugin-sandbox-hardening](docs/features/plugin-sandbox-hardening.md) |
| Ajan anahtar kasası ve KVKK katmanı (AJANGIZLILIK): işletim sistemi kasasında şifreli API anahtarı (safeStorage asenkron; Linux'ta anahtarlık yoksa diske yazılmaz), web'de yalnız bellek ya da açık rızayla şifreli; ad / telefon / TCKN / e-posta / IBAN / antet gizleme (geometri değişmez), sürümlü KVKK açık rıza metni, gönderilecek gövdenin tamamını gösteren önizleme; telemetri yok (4C) | [agent-keys-privacy](docs/features/agent-keys-privacy.md) |
| Yapay zekâ ajanı paneli (AJAN / AI / ASISTAN): sohbet, akan yanıt, araç adımları, öneri kartı (alan alan fark, çizimde renkli vurgu, Uygula = tek geri alma adımı ve günlükte cmd AGENT, gerekçeli Reddet, Geri al), Durdur (yarım öneri kalmaz), token / maliyet sayacı (ücret tablosunu kullanıcı girer, koda gömülü fiyat yok), oturum sınırları; sağlayıcı yalnız gizleyen + KVKK önizlemeli yoldan (4D) | [agent](docs/features/agent.md) |
| Yerel yardım araması: ajan aracı `search_help` ve YARDIMARA komutu; README ve özellik belgelerinde ağsız BM25 araması<!-- geliştirici -->, belirlenimci dizin (`node tools/build-help-index.mjs`)<!-- /geliştirici --> | [agent-docs-help](docs/features/agent-docs-help.md) |
| Ortak çalışma aktarımı: uçtan uca şifreleme (AES-256-GCM, HKDF, isteğe bağlı PBKDF2 parola), yeniden oynatma koruması, 1 MiB parçalama, anahtarı yalnız `#` parçasında taşıyan davet bağlantısı, aynı makinede BroadcastChannel (4B) | [collab-transport](docs/features/collab-transport.md) |
| Eklenti mağazası güven zinciri (TUF-lite): kök anahtarlar ve eşik, kök döndürme, timestamp, süre ve geri sarma denetimi, sürüm / anahtar iptali (4B) | [eklenti-magazasi](docs/features/eklenti-magazasi.md#güven-zinciri-tuf-lite) |
| Dokunmatik jestler: çift dokunma, uzun bas, büyüteç (parmak kalkınca yakalanan nokta), iki/üç parmakla geri al/yinele, kalem-parmak ayrımı ve avuç reddi, tek işaretçili düğmeler (DOKUNJEST, BUYUTEC) | [touch-gestures](docs/features/touch-gestures.md) |
| Dokunmatik komut paleti (Türkçe duyarlı arama, tutarlı sıralama, inceleme modu süzgeci) ve komut seçenek çipleri (KOMUTARA) | [touch-palette](docs/features/touch-palette.md) |
| Mobil bellek bütçesi ve büyük dosya koruması: açılıştan önce dosya boyutu + Device Memory ile üç kademeli uyarı (kritikte onay), ayrıştırma sonrası işçi sonlandırma (WASM belleği geri verilir), düşük bellek profili, ölçüm satırı (BELLEKBUTCE, MOBILBELLEK) (4C) | [mobil](docs/features/mobil.md) |
| Salt okunur inceleme modu: katman görünürlüğü (çıkışta eski hâline döner), ölçüm, pafta seçimi, 3B gezinme; her komut izinli/yasak sınıflı, belge düzeyinde commit koruması, telefonda dosya açılınca kendiliğinden (INCELE, 4C) | [review-mode](docs/features/review-mode.md) |
| Tarama 3 (Ü4.7): sınır seçerken canlı önizleme, küçük resimli desen paleti, özgün ANSI / ISO / genel desen kütüphanesi (acad.pat kullanılmadı), `.PAT` uyumluluk denetimi, çizim sırası ve HPDRAWORDER, paftada tarama, ÖZELLİK EŞLE tarama orijini (HPPALETTE, CIZIMSIRASI, TEXTTOFRONT, HATCHTOBACK) | [hatch3](docs/features/hatch3.md) |
| Bloklar (Ü3.9): blok tanımla diyaloğu (baz noktası, koru / dönüştür / sil, açıklayıcı, birim, parçalanabilir), önizlemeli ekleme diyaloğu ve Bloklar paleti (ölçek / dönme, parçala, yinele), öznitelik tanımı ve düzenleme, öznitelik yöneticisi ve eşitleme, yerinde blok düzenleyici, bloğu / seçimi dosyaya yazma, önizlemeli temizleme, denetim ve onarım (BLOCKDLG, INSERTDLG, ATTDEF, EATTEDIT, BATTMAN, ATTSYNC, BEDIT, WBLOCK, PURGEDLG, AUDIT) | [blocks](docs/features/blocks.md) |
| Abonelik ve ödeme sunucusu (`server/billing`, Ü6.3 + Ü6.4): iyzico (TL) + Paddle (yurt dışı) yalnız sandbox, HMAC webhook doğrulama + tekrar koruması, deneme → etkin → gecikmiş → iptal, yıllık planda yenileme onayı (Abonelik Yön. md. 13), tek adımlı iptal, orantılı kısmi iade, e-Arşiv/e-Fatura bağdaştırıcısı, fiyat tablosu yapılandırmada | [abonelik-odeme](docs/features/abonelik-odeme.md) |
| Ücretsiz web görüntüleyici (Ü6.6):<!-- geliştirici --> ayrı derleme (`npm run build:viewer` → `dist-viewer/`),<!-- /geliştirici --> kalıcı inceleme modu, DWG / DXF / PDF açma, katman, ölçüm, pafta, görünümü PDF / yazıcıya (REVIEWPDF, REVIEWPRINT, REVIEWPUBLISH); düzenleme ve kaydetme yok, 68 düzenleme / hesap / bulut / lisans eklentisi pakete girmez; dar CSP ve HSTS (Caddy / nginx örnekleri), analitik yok, gizlilik bildirimi, özel alan adı ve "VoltCAD Pro satın al" bağlantısı yer tutucusu | [web-goruntuleyici](docs/features/web-goruntuleyici.md) |
| Güvenlik sertleştirme (Ü7): Electron fuse'ları (RunAsNode / NODE_OPTIONS / --inspect kapalı, asar bütünlüğü), sürüm dosyaları için SHA256SUMS + Ed25519 imzası, imzalı güncelleme kanalı (yalnız düğmeyle denetle / indir / kur; GUNCELLEME)<!-- geliştirici -->, prototip kirliliği ve blok açılımı bütçesi, CI en az yetki, SECURITY.md + security.txt<!-- /geliştirici --> | [guvenlik-sertlestirme](docs/features/guvenlik-sertlestirme.md), [guncelleme](docs/features/guncelleme.md) |

## Kurulum

| Platform | Dosya | Not |
|---|---|---|
| Windows 10/11 (x64) | `VoltCad-2026-Setup-<sürüm>-x64.exe` veya `…-Portable-…` | İmzasız: SmartScreen'de *Ek bilgi → Yine de çalıştır* |
| macOS 13+ Apple Silicon | `VoltCad-2026-<sürüm>-arm64-mac.dmg` | İmzasız: ilk açılışta sağ tık → *Aç* (macOS 15+: *Sistem Ayarları → Gizlilik ve Güvenlik → Yine de Aç*) |
| macOS 13+ Intel | `VoltCad-2026-<sürüm>-x64-mac.dmg` | Aynı Gatekeeper adımı; gerekirse `xattr -dr com.apple.quarantine "/Applications/VoltCad 2026.app"` |
| Linux (x64) | `VoltCad-2026-<sürüm>-x86_64-linux.AppImage` | `chmod +x` ile çalıştırılabilir yapıp açın |
| Debian / Ubuntu (x64) | `VoltCad-2026-<sürüm>-amd64-linux.deb` | `sudo apt install ./VoltCad-2026-*-amd64-linux.deb` |

Tüm dosyalar GitHub *Releases* sayfasındadır. Ayrıntılı adımlar, dosya ilişkilendirmeleri ve bilinen platform farkları: [docs/features/platforms.md](docs/features/platforms.md).

## Geliştirme

```bash
npm install          # Electron ikilisini indirmez (Electron 42+); ~100 MB ikili ilk `npm run electron`da ya da `npx install-electron` ile iner
npm run dev          # http://localhost:5173
npm test             # DWG/DXF okuma, düzenleme ve DXF gidiş-dönüş testleri
npm run build        # dist/ (statik web sitesi)
npm run electron     # masaüstü uygulamasını yerelde çalıştır
npm run dist:win     # Windows kurulum dosyaları (Windows'ta çalıştırın) -> release/
npm run dist:mac     # macOS dmg + zip, x64 + arm64 (yalnız macOS'ta) -> release/
npm run dist:linux   # Linux AppImage + deb (Linux'ta) -> release/
```

## Yayınlama (GitHub)

1. **Web sitesi:** Depo ayarlarında *Settings → Pages → Build and deployment → Source: GitHub Actions* seçin. `main` dalına her gönderimde `Web sürümü (GitHub Pages)` iş akışı siteyi `https://<kullanıcı>.github.io/<depo>/` adresine yayınlar.
2. **Masaüstü uygulamaları:** Sürüm etiketi gönderin:
   ```bash
   git tag v0.1.0 && git push origin v0.1.0
   ```
   `Sürüm paketleri` iş akışı (`release.yml`) Windows, macOS ve Linux paketlerini paralel derler; üçü de başarılı olursa hepsini tek bir *Releases* girdisine ekler. `CI` iş akışı (`ci.yml`) testleri her gönderimde üç işletim sisteminde çalıştırır. Web sitesindeki **“Windows uygulamasını indir”** düğmesi otomatik olarak `releases/latest` sayfasına gider.

> Paketler kod imzalı değildir (macOS paketleri yalnız ad-hoc imzalıdır); Windows SmartScreen ilk çalıştırmada uyarı verebilir (*Ek bilgi → Yine de çalıştır*). Kurumsal dağıtım için bir kod imzalama sertifikası (`CSC_LINK`, `CSC_KEY_PASSWORD` gizli değişkenleri) eklenebilir.

## 0.8.1 — mühendislik incelemesi düzeltmeleri

- H05RN-F / H07RN-F (60 °C kauçuk) artık XLPE sayılmıyor; IEC tablosu olmadığı için Iz elle girilmesi isteniyor.
- Gerilim düşümü sınırı devre türüne göre (aydınlatma/priz %1,5, motor/diğer %3 varsayılan; değiştirilebilir); kaynaktan Σ%e besleme şekline göre (sayaçtan 1,5/3, trafodan 6,5/8) veya elle.
- Motor devrelerinde P mil gücü: Pel = P/η (η boşsa 0,85 kabul + uyarı); kalkış akımına göre MCB eğrisi kontrolü.
- Kök panoda Ze girilmemişse kaynak/trafo verisinden IEC 60909 faz-PE döngüsü (Dyn, Z(0)T = Z(1)T) ile türetiliyor; I"k1min = cmin·U0/Ze raporlanıyor.
- KAK anma kaçak akımı ve tipi (AC/A/F/B), pano ana/yangın KAK'ı; priz devrelerinde ≤ 30 mA denetimi; MCB yetmeyen devrede KAK ile otomatik kesme (TN-S) değerlendirmesi; aydınlatma devreleri varsayılan KAK'lı.
- Döşeme yöntemleri E, F, D1, D2; toprak sıcaklığı, delikli tava / merdiven tava gruplama katsayıları.
- Seçicilik: aşırı yük bantları örtüşürse sonuç en fazla "kısmi".
- Topraklama: basitleştirilmiş çubuk bağıntısı doğru adlandırıldı, Dwight bağıntısı eklendi; IEEE 80 ağ hesabına ETTY izin verilen dokunma gerilimi (UTp, kullanıcı girdisi) kontrolü.
- Kompanzasyon: reaktif enerji oranı (endüktif / kapasitif) kontrolü.
- Electron: renderer diske yalnız kullanıcının seçtiği / açtığı yollara sessizce yazabilir; diğer istekler kaydetme penceresi açar.
- main.js'ten pano ve hesap arayüzleri `src/ui/` altına ayrıldı.

## Mimari

```
src/parser.worker.js   DWG/DXF ayrıştırma (LibreDWG WASM, Web Worker)
src/geometry.js        Varlık → çizim ilkelleri (tesselasyon, blok dönüşümleri, OCS)
src/document.js        Doküman modeli, katmanlar, geri al/yinele, rijit dönüşümler
src/renderer.js        Canvas 2D çizim motoru (renk gruplu toplu çizim, görünür alan kırpma)
src/editor.js          Seçim, yakalama, komutlar ve araçlar
src/modify.js          Kırp, uzat, ötele, yuvarla, parçala geometrisi
src/symbols.js         Elektrik sembol kütüphanesi ve blok metrajı
src/calc.js            Gerilim düşümü, topraklama direnci (basitleştirilmiş ve Dwight), ısıl dayanım
src/ampacity.js        Iz tabloları (IEC 60364-5-52), düzeltme katsayıları, otomatik kesme (Zs)
src/sc60909.js         IEC 60909 kısa devre zinciri ve faz-PE döngüsü (Ik1min)
src/compensation.js    Kompanzasyon, rezonans, filtreli kademe, reaktif oran kontrolü
src/pdf.js             Ölçekli vektörel PDF yazıcı (harici kütüphane yok)
src/dxf2004.js         DXF 2004 yazıcı (src/dxf-template.js iskeleti tools/make_dxf_template.py ile ezdxf'ten üretilir)
src/boundary.js        İç noktadan kapalı sınır bulma (düzlemsel graf, yüz izleme)
src/panel.js           Pano hesap cetveli, devre türü / %e sınırları, motor ve KAK kontrolleri, faz dengeleme, tek hat şeması
src/ui/panel-ui.js     Pano cetveli, kaynak/trafo, zaman–akım ve metraj diyalogları
src/ui/calc-panel.js   Hesap sekmesi (gerilim düşümü, kompanzasyon, kısa devre, topraklama, Iz, ısıl dayanım)
src/lisp.js            AutoLISP yorumlayıcısı (okuyucu, değerlendirici, yerleşik fonksiyonlar, entget/ssget)
src/cmdengine.js       (command ...) ve .scr için komut motoru
src/pdfimport.js       PDF ve koordinat içe aktarma (pdf.js)
src/lisp-samples.js    Örnek elektrik LISP araçları
src/lighting.js        Aydınlatma (lümen yöntemi) ve ızgara yerleşimi
src/dcl.js             DCL ayrıştırıcı ve AutoLISP diyalog fonksiyonları
src/dxfwriter.js       AutoCAD R12 DXF yazıcı (Türkçe karakterler \U+ kaçışı ile korunur)
src/exporters.js       SVG / PNG / yazdırma
electron/              Masaüstü kabuğu (Windows, macOS, Linux) (app:// protokolü, dosya ilişkilendirme, IPC; diske yazma yalnız kullanıcının seçtiği / açtığı yollara)
```

## Lisans

GPL-3.0-or-later. DWG okuma için kullanılan [LibreDWG](https://www.gnu.org/software/libredwg/) ve [@mlightcad/libredwg-web](https://github.com/mlightcad/libredwg-web) GPLv3 lisanslıdır. `samples/` altındaki örnek çizimler LibreDWG test verisidir. İsteğe bağlı B-rep modülü [occt-wasm](https://github.com/andymai/occt-wasm) (OCCT: LGPL-2.1-only WITH OCCT-exception-1.0; sarmalayıcı MIT OR Apache-2.0) kuruluma dahil değildir, ilk kullanımda onayla indirilir; bu yazılım Open CASCADE Technology yazılımının olanaklarını kullanır (ayrıntı: [brep-runtime](docs/features/brep-runtime.md)). Mağaza imzalarında WebCrypto Ed25519 yoksa yedek doğrulayıcı olarak [@noble/ed25519](https://github.com/paulmillr/noble-ed25519) (MIT) kullanılır.

## AutoCAD ile kapsam karşılaştırması

| AutoCAD özelliği | VoltCAD | Not |
|---|---|---|
| 2B çizim (LINE, PLINE, CIRCLE, ARC, POLYGON, RECTANG, ELLIPSE, SPLINE, HATCH) | ✔ | |
| OSNAP, POLAR, OTRACK, DYN, ORTHO, UCS | ✔ | UCS yalnız 2B (düzlemde döndürme/öteleme); yazı açısı ve doğrusal ölçü yönü UCS'ye hizalanır; koordinat ölçüsü dünya eksenlerinde kalır |
| COPY, MOVE, ROTATE, SCALE, MIRROR, TRIM, EXTEND, CHAMFER, FILLET, ARRAY, OFFSET, STRETCH, BREAK, JOIN | ✔ | TRIM ELLIPSE/SPLINE'da kesin (elips yayı / NURBS alt eğrisi); SPLINE EXTEND yok |
| Katman, çizgi tipi/kalınlığı, MATCHPROP, özellikler paleti | ✔ | |
| Ölçüler (doğrusal, hizalı, açısal, yarıçap, çap, yay, koordinat) + DIMSTYLE | ✔ | |
| TEXT, MTEXT, MLEADER (not), REVCLOUD, TABLE | ✔ | Tablo veri bağlantısı yok (Excel'den yapıştırma var) |
| Layout + VIEWPORT, PDF çıktı, PUBLISH | ✔ | Çokgen pencere ve `VPCLIP` vardır ([ayrıntı](docs/features/pafta.md)); DWF yok |
| BLOCK, INSERT, öznitelikler | ✔ | Dinamik blok: yalnız görünürlük durumları (esnetme/dizi parametresi yok); kısıtlamalar çizgi, daire, yay, polyline, nokta ve blokta |
| XREF, IMAGEATTACH, PDF altlık | ✔ | DGN ve nokta bulutu yok; XREF bağlı kalır, XCLIP ve XBIND vardır ([ayrıntı](docs/features/xref.md)) |
| 3B görüntüleme | ✔ | 3DFACE, 3B polyline, kalınlık/yükseklik (ELEV), EXTRUDE (kalınlık + kapaklı 3DFACE ağı), görsel stiller, Z kesit, 3B ölçüm; ACIS katıların düzlem, silindir, koni, küre ve tor yüzleri gösterilir, spline yüzeyleri gösterilmez; ACIS yazılmaz, RENDER yok |
| Script (.scr), AutoLISP, DCL, Visual LISP | ✔ | `vlax-curve-*`, `vla-get/put-*` ve `vlax-*` yardımcıları var; tam ActiveX nesne modeli, VBA, .NET, ObjectARX yok |
| PGP takma adları, araç paletleri, CUI makroları, kısayollar | ✔ | Palet sekmesi (komut dizisi / sembol / blok / katman ön ayarı), CUI makro sözdizimi, klavye, fare ve sağ tık özelleştirme (`CUI`); şerit düzenleyici yok |
| DWG okuma / DXF yazma | ✔ | DWG yazma deneysel (`DWGSAVEBACK`, `DWGOUT`); varsayılan kayıt DXF 2004 |
| Elektrik (pano cetveli, tek hat, gerilim düşümü, aydınlatma, topraklama, kompanzasyon, kısa devre) | ✔ yerleşik | AutoCAD'de yalnız Electrical araç setiyle |
