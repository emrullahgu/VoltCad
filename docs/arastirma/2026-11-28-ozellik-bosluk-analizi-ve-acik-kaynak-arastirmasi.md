# VoltCAD — Özellik Boşluk Analizi ve Açık Kaynak CAD Araştırması

Tarih: 2026-11-28
Kapsam: Sahibin uzun özellik notu (AutoCAD özellik listesi + rakip özellikleri + "AI-native, parametrik, BIM+CAM, bulut iş birlikli" vizyonu) ile VoltCAD'in bugünkü kodunun karşılaştırılması. Ayrıca GitHub'daki benzer açık kaynak CAD projelerinin kaynak kodu, algoritmaları ve gelişim serüveni incelendi.
Yöntem: Yalnız okuma yapıldı; depodaki hiçbir kaynak dosya değiştirilmedi. Bu belge tek yeni dosyadır. Kod kanıtları `src/` ve `README.md` üzerinde grep ile, dış projeler GitHub, raw dosyalar ve npm kayıtları üzerinden kontrol edildi. Doğrulanamayan iddialar **(doğrulanmadı)** diye işaretlendi.

Depo özeti: Düz JavaScript ES modülleri, Vite, Windows için Electron (^39.8.10), three.js (^0.187), DWG/DXF okumak için `@mlightcad/libredwg-web` 0.9.4 (WASM), pdfjs-dist (^6.5). `src/*.js` ve `src/ext/*.js` toplamı 23 322 satır. Eklenti API'si `src/ext-api.js`. Lisans GPL-3.0-or-later.

---

## 1. Özet

### 1.1 Mevcut durum (sayılarla)

Nottaki özellikler 145 maddeye bölündü. 137 madde 10 alan araştırmasından geldi. 8 madde ise hiçbir araştırmada ele alınmadı; bunlar eleştirmenin grep kontrolleriyle eklendi (bkz. 2.8).

| Durum | Adet | Oran |
|---|---|---|
| Tamam (done) | 13 | %9 |
| Kısmi (partial) | 49 | %34 |
| Eksik (missing) | 83 | %57 |
| **Toplam** | **145** | |

Kısmi maddeler yarım puan sayılırsa nottaki listeyi karşılama oranı yaklaşık **%26** olur ((13 + 49/2) / 145).

**Sayım nasıl yapıldı?** Bölüm 2'deki tüm tablolardaki her satır bir madde sayıldı (2.1–2.11). İlk taslakta 121 madde vardı; sentez adımına giden girdi kesildiği için üç alan raporu (AI/otomasyon, görselleştirme/performans, üretim/simülasyon) ile iş birliği raporunun kesilen kısmı dışarıda kalmıştı. Bu raporlar eklenince sayı şöyle değişti:
- 2.8'deki 29 eleştirmen maddesinden 21'i ilgili yeni alt bölümlere (2.7, 2.9, 2.10, 2.11) taşındı; bazıları birden çok satıra bölündü (örneğin "Özelleştirme API'si" → LISP, VLISP/DCL, Script, JS, Python, .NET). 2.8'de 8 madde kaldı.
- 2.1'deki "Çok çekirdekli motor" satırı 2.10'a taşındı (aynı madde iki kez sayılmasın diye).
- 2.7'ye checkout ve bulut depolama eklendi (2.8'den).
- Yeni alt bölümler 44 satır getirdi (2.9: 17, 2.10: 16, 2.11: 11). Bunların bir kısmı nottaki listede zaten vardı ama ilk taslakta tek satırda toplanmıştı; bir kısmı ise raporların ayrıntılandırdığı alt maddelerdir (örneğin çizim hafızası, kalıp tasarımı, CFD).
- Hesap: 121 − 1 (2.1) + 2 (2.7) − 21 (2.8) + 44 = 145.
- Bazı durumlar ayrıntılı araştırmada değişti: AutoLISP ve Script motoru "tamam" çıktı; SECURELOAD, SYSVARMONITOR, Mac ve bulut depolama "eksik"ten "kısmi"ye çıktı. Bu yüzden oranlar ilk taslağa göre biraz iyileşti; bu bir ilerleme değil, daha doğru bir sayımdır.

**Bu sayıyı doğru okumak önemli.** Liste AutoCAD'in, rakiplerin ve gelecek vizyonunun toplamıdır. VoltCAD'in güçlü olduğu elektrik çekirdeği bu listede neredeyse hiç geçmiyor. O çekirdek şunlardan oluşur: 36 sembol, otomatik devre, pano cetveli, IEC 60909 kısa devre, seçicilik, aydınlatma/fotometri, topraklama, rapor. Bu nedenle %26 "VoltCAD zayıf" demek değildir. Anlamı şudur: "Notun tamamı hedefse yolun yaklaşık dörtte biri yürünmüş."

Alanlara göre dağılım:

| Alan | Tamam | Kısmi | Eksik | Toplam |
|---|---|---|---|---|
| 2.1 2B çizim/düzenleme/katman/blok/tarama | 8 | 7 | 6 | 21 |
| 2.2 Parametrik kısıtlar / özellik ağacı | 0 | 5 | 10 | 15 |
| 2.3 3B katı/yüzey/mesh, kesit, görünüş | 0 | 3 | 11 | 14 |
| 2.4 Ölçü, MLeader, pafta, FIELD, XREF, PDF, standartlar | 0 | 7 | 9 | 16 |
| 2.5 Veri alışverişi (DWG yazma, DXF, IFC, STEP, DGN, nokta bulutu, .vcad, CBS) | 0 | 2 | 6 | 8 |
| 2.6 BIM ve mühendislik zekâsı (elektrik) | 0 | 7 | 2 | 9 |
| 2.7 Bulut iş birliği / sürüm / fark / checkout | 0 | 3 | 7 | 10 |
| 2.8 Araştırmalarda kapsanmayan alanlar (eleştirmen) | 0 | 1 | 7 | 8 |
| 2.9 Yapay zekâ, otomasyon, API | 2 | 7 | 8 | 17 |
| 2.10 Görselleştirme, render, performans, platform | 3 | 4 | 9 | 16 |
| 2.11 Üretim ve simülasyon (CAM, sac metal, FEA/CFD, PDM, düğüm tabanlı) | 0 | 3 | 8 | 11 |
| **Toplam** | **13** | **49** | **83** | **145** |

### 1.2 En önemli 10 karar

1. **Lisans GPL-3.0-or-later'da kalsın.** Bu seçim LibreDWG (GPL-3), QCAD (GPL-3+), SolveSpace (GPL-3), QElectroTech (GPL-2+), KiCad (GPL-2+) ve tüm MIT/BSD/Apache/LGPL kodlarını kullanmaya izin verir. LibreCAD (GPL-2.0-only) kodu ise kopyalanamaz, yalnız fikir olarak incelenebilir.
2. **Büyük yeniden yazım yapılmasın.** İlerleme artımlı olsun: her yeni yetenek `src/ext/*` eklentisi ve saf hesap modülü olarak gelsin. LibreCAD 3 ve FreeCAD Draft'ın serüvenleri bu kararı destekliyor.
3. **Kalıcı nesne kimliği (UID) ve `.vcad` v2 göç altyapısı hemen yapılsın.** DWG yazma, IFC, fark/birleştirme, bulut ve yorumların hepsi buna dayanıyor.
4. **Zor 2B geometri kendimiz yazılmasın, olgun kütüphanelerden alınsın.**
   - Yaylı polyline ofseti ve boolean: CavalierContours (MIT, doğrulandı).
   - Sınır ve boşluk toleransı: ezdxf EdgeMiner algoritması (MIT).
   - Yedek seçenek: Clipper2 (BSL-1.0).
5. **Kısıt çözücü değiştirilsin.** Mevcut Gauss–Seidel yerine FreeCAD PlaneGCS'in WASM portu (LGPL) ince bir adaptör arkasına konsun. Mevcut çözücü yedek olarak kalsın. Formül ve parametre katmanını VoltCAD kendisi yazsın.
6. **Elektrik zekâsı tek bir bağlantı grafiği (`src/netgraph.js`) üzerine toplansın.** Algoritmalar QElectroTech, KiCad ve pandapower'dan alınsın. Pano hesabı, metraj, denetim, etki analizi ve IFC hep bu grafiği kullansın.
7. **Kurallar koddan veri dosyasına taşınsın.** Kural biçimi IDS/ifctester modelini örnek alsın. Mevzuat metni kopyalanmasın; kurallarda yalnız madde numarası ve kendi ifademiz bulunsun.
8. **3B'de iki kademe izlensin.**
   - Önce Manifold (Apache-2.0, mesh, sağlam boolean). Gerekirse sonra tembel yüklenen OCCT WASM (LGPL).
   - ACIS yazmak hedeflenmesin. Okuma yalnız düzlemsel ve analitik yüzeylerle sınırlı tutulsun.
9. **DWG yazma deneysel olarak sunulsun.** Yöntem: `libredwg-web`'i, yazma fonksiyonlarını dışa açan özel bir derlemeyle çatallamak. Önce r2000, sonra r2004. Kabul testi ODA File Converter ile yapılsın. "Kusursuz DWG" sözü verilmesin.
10. **AI ve otomasyon tek bir kanonik işlem günlüğü üzerine kurulsun.** Her komut yeniden oynatılabilir bir JSON/SCR işlemi üretsin (FreeCAD makro deseni). Makro kaydedici, AI ajanı, sürüm geçmişi ve fark bu günlüğü paylaşsın. AI ajanı keyfî kod çalıştırmasın; dar araçlar, önizleme, kullanıcı onayı ve tek geri alma adımıyla çalışsın. Eklenti güvenliği (SECURELOAD) ajandan önce gelsin. Gerçek zamanlı bulut iş birliği ve arayüz modları ise hâlâ ürün kararı bekliyor ("Dalga 5").

---

## 2. Özellik Boşluk Tablosu

Sütunlar:
- **Durum:** ✔ tamam, ◐ kısmi, ✘ eksik.
- **Fizibilite:** kolay / orta / zor / ekip-sunucu (needs-backend-or-team) / gerçekçi değil (bu yığında).
- **Efor:** tek geliştirici + AI için kaba gün tahmini. **Uyarı:** Efor sayıları tahmindir, ölçüme dayanmaz. Aynı iş için farklı raporlar farklı sayı verdiyse aşağıda belirtildi.

### 2.1 2B çizim, düzenleme, hassasiyet, katman, blok, tarama

| Özellik | Durum | Kanıt (kısa) | Fizibilite | Efor |
|---|---|---|---|---|
| LINE/PLINE/ARC/CIRCLE/ELLIPSE/SPLINE/POLYGON/RECTANG | ✔ | `src/editor.js` COMMANDS. Yay yalnız 3 nokta yöntemiyle çiziliyor. SPLINE'da CV (kontrol noktası) modu yok. | kolay | 2 |
| REGION + 2B UNION/SUBTRACT/INTERSECT | ✘ | COMMANDS'ta yok. `view3d.js:110` REGION'u yalnız sayıyor. | orta | 8 |
| TRIM/EXTEND | ✔ | `src/modify.js`, `src/trimmodes.js`. Yalnız SPLINE EXTEND eksik. | orta | 3 |
| FILLET/CHAMFER | ◐ | Pah yalnız iki LINE arasında. Spline/elipsle fillet yok. Polyline parçası ile LINE arası yok. | orta | 5 |
| OFFSET | ◐ | `offsetEntity`: yay–doğru birleşimlerinde boşluk kalıyor, kendi kendini kesen ofset temizlenmiyor. Through/Erase/Layer seçenekleri yok. | orta | 8 |
| ARRAY (dikdörtgen/polar/yol/ilişkili) | ✔ | `src/arrays.js`, `tests/arrays.test.js` | – | 0 |
| MIRROR/STRETCH/SCALE/ROTATE/MOVE/COPY | ✔ | COMMANDS | – | 0 |
| Tutamaçlar | ✔ | `src/gripedit.js`, `src/ext/gripsqp.js`. Space ile mod döngüsü yok. | kolay | 2 |
| OSNAP / izleme / dinamik giriş | ◐ (rapor "tamam" demişti, eleştirmen düzeltti) | Uç, orta, merkez, çeyrek, kesişim ve ekleme noktası var. PER, TAN, NEA, APPINT, EXT, PAR, M2P yok. | kolay | 4 |
| WCS/UCS (2B) | ✔ | UCS/KKS komutu | – | 0 |
| Dinamik bloklar | ◐ | Yalnız görünürlük durumları (`src/symbols.js`, `dxfcompat.js buildVisibilityBlock`) | zor | 6–25 (bkz. not) |
| Katmanlar ve özellik paleti | ✔ | `main.js renderLayers`, `qprops.js` | – | 0 |
| LAYER STATES | ✘ | Grep sonucu 0 | kolay | 3 |
| Katman filtreleri | ◐ | Yalnız ad içinde arama (`main.js` layerFilter) | kolay | 3 |
| HATCH temel | ✔ | 6 yerleşik desen. .PAT dosyası, ilişkili tarama ve HATCHEDIT yok. | orta | 5 |
| HATCH boşluk toleransı (HPGAPTOL) | ✘ | README: "boşluk toleransı yok" | orta | 5 |
| Yol boyunca tarama | ✘ | Karşılığı yok | orta | 4 |
| Gradyan dolgu | ✘ | Grep `gradient` = 0 | kolay | 3 |
| OVERKILL / temizleme | ◐ | Yalnız birebir aynı ve sıfır uzunluklu nesneleri siliyor (`modify.js overkillIds`) | orta | 5 |
| Sınırsız geri al | ◐ | `src/document.js:295` → 200 adım sınırı (doğrulandı) | kolay | 2–3 |
| Geçmiş dallanması | ✘ | `commit()` redo yığınını siliyor | orta | 6 |

Not: Dinamik blok parametrelerine 2B raporu 20–25 gün, kısıt raporu 6 gün demiş. Uzlaşma şöyle: elektrik sembolleri için flip, stretch ve lookup alt kümesi ~6 gün; tam BEDIT ortamı ve parametre/eylem modeli ~20 gün.

Not 2: İlk taslaktaki "Çok çekirdekli motor" satırı (◐, 10–15 g) ölçümlü ayrıntısıyla birlikte 2.10'a taşındı ("Çok iş parçacıklı geometri/indeksleme"). Görselleştirme raporu bu işe 8 gün veriyor.

### 2.2 Parametrik kısıtlar, özellik ağacı, hibrit modelleme

| Özellik | Durum | Kanıt | Fizibilite | Efor |
|---|---|---|---|---|
| Temel geometrik kısıtlar | ◐ | `src/constraints.js` (HOR, VER, PAR, PERP, EQ, COIN, FIX, CONC). Yalnız LINE ve CIRCLE/ARC için. | kolay | 3 |
| Teğet kısıtı | ✘ | TAN yok | kolay | 1,5 |
| Simetrik / eşdoğrusal / orta nokta / nokta-eğri üzerinde | ✘ | Yok | kolay | 2 |
| Boyutsal kısıtlar | ◐ | Yalnız LEN ve RAD | kolay | 2 |
| Formül ve parametre tablosu | ✘ | Değer sabit sayı | orta | 4 |
| Çözücü sağlamlığı (DOF, çelişki teşhisi) | ◐ | Gauss–Seidel, 200 iterasyon. Jacobian ve DOF yok. | orta | 6 |
| Düzenlemede ilişkilerin korunması | ◐ | `commit()` → `solveConstraints(locked)` | orta | 2 |
| AUTOCONSTRAIN | ✘ | Yok | kolay | 2 |
| Kısıtların DXF'e yazılması | ✘ | Yalnız `.vcad` | orta | 3 |
| Parametrik dinamik blok | ◐ | Yalnız görünürlük | orta | 6 |
| Etki analizi önizlemesi | ✘ | Arayüz yok | kolay | 2 |
| 3B özellik ağacı | ✘ | EXTRUDE yıkıcı çalışıyor (eski haline dönülemiyor) | zor | 8 |
| Hibrit doğrudan 3B modelleme | ✘ | Katı çekirdek yok | ekip | 40 |
| 3B kısıt / montaj eşleştirmesi (mate) | ✘ | – | zor | 15 |
| Topolojik adlandırma (TNP) | ✘ | Henüz ortaya çıkmıyor | zor | 20 |

### 2.3 3B katı/yüzey/mesh, boolean, NURBS, kesit, görünüş

| Özellik | Durum | Kanıt | Fizibilite | Efor |
|---|---|---|---|---|
| EXTRUDE | ◐ | `src/model3d.js extrudeProfile`. Delikli profilde kapak yok, yalnız Z yönü. | orta | 4 |
| REVOLVE | ✘ | Grep = 0 | kolay | 2 |
| LOFT | ✘ | – | orta | 4 |
| SWEEP | ✘ | Elektrik için çok değerli (kablo, bara, tava) | orta | 4 |
| PRESSPULL | ✘ | Yüz seçimi yok | zor | 6 |
| 3B boolean | ✘ | – | orta | 6 |
| NURBS yüzey | ✘ | Yalnız NURBS eğri var (`curves.js`) | zor | 15 |
| SubD / serbest mesh | ✘ | POLYFACE yalnız 2B'de gösteriliyor | orta | 5 |
| G2/G3 yüzey sürekliliği | ✘ | – | gerçekçi değil | 40 |
| Kesit düzlemi | ◐ | Yalnız yatay Z kesiti, kesit yüzü dolgusu yok | orta | 4 |
| VIEWBASE / FLATSHOT | ✘ | – | orta | 8 |
| Vektörel HLR (gizli çizgi kaldırma) | ◐ | Yalnız raster gizli stil | orta | 5 |
| 3DSOLID (ACIS) okuma | ✘ | `libredwg-web entityConverter.js:204 convert3dSolid` `acis_data` alanını zaten veriyor (doğrulandı). R2013+ SAB verisi test edilmedi. | orta | 7–8 |
| 3DSOLID (ACIS) yazma | ✘ | – | gerçekçi değil | – |

### 2.4 Ölçü, notlar, paftalama, XREF, PDF, standart denetimi

| Özellik | Durum | Kanıt | Fizibilite | Efor |
|---|---|---|---|---|
| Akıllı DIM | ✘ (rapor "kısmi" demişti, eleştirmen düzeltti) | `DIM` yalnız `dimlin` için bir takma ad | kolay | 3 |
| DIMBASELINE/CONTINUE/QDIM/DIMSPACE/DIMBREAK | ✘ | Grep = 0 | kolay | 2,5 |
| İlişkisel ölçü | ✘ | Bağ yok | orta | 6 |
| MLEADER (stil, çoklu kılavuz, blok içerik) | ◐ | Okuma var. Kayıtta LEADER+MTEXT'e çevriliyor. | orta | 5 |
| Annotative ölçek | ✘ | Grep = 0 | zor | 10 |
| Veri bağlantılı tablo | ◐ | Yapıştırma var, bağlantı yok | orta | 5 |
| Sheet Set Manager | ✘ | Yalnız tek dosya içindeki paftalar | orta | 8 |
| FIELD (canlı alanlar) | ◐ | Antet değerleri bir kez dolduruluyor (`titleblock.js`) | orta | 4 |
| PUBLISH / toplu çizim | ◐ | Tek dosya → çok sayfalı PDF | kolay | 3 |
| XREF (DWG/DXF) | ◐ | Gömülü (bind) olarak ekleniyor (`main.js:978`) | orta | 6 |
| XREF DGN | ✘ | – | gerçekçi değil | – |
| PDF / resim altlığı | ◐ | Raster altlık var | orta | 4 |
| Nokta bulutu altlığı | ✘ | – | zor | 10–15 |
| PDFIMPORT | ◐ | `src/pdfimport.js`. OCG katmanları, yay tanıma ve çizgi kalınlığı yok. | orta | 5 |
| STANDARDS / CHECKSTANDARDS / LAYTRANS | ✘ | Grep = 0 | kolay | 4 |
| TrustedDWG benzeri kaynak bilgisi | ✘ | DWG yazılmıyor. Yalnız bilgi gösterilebilir. | zor | 2 |

### 2.5 Veri alışverişi

| Özellik | Durum | Kanıt | Fizibilite | Efor |
|---|---|---|---|---|
| DWG yazma | ✘ | README "DWG olarak kaydetme yok". 0.9.4 `.d.ts` içinde `dwg_write_file` yok (doğrulandı). | zor | 15 |
| Kayıpsız DXF gidiş-dönüş | ◐ | `dxf2004.js:424` VIEWPORT, 3DSOLID, REGION, BODY ve OLE2FRAME'i atlıyor. Yabancı XDATA ve XRECORD taşınmıyor. Handle'lar yeniden üretiliyor. | orta | 10–12 |
| IFC içe/dışa aktarma ve senkron | ✘ | Grep `ifc` = 0 | orta | 25 (toplam) |
| STEP/IGES | ✘ | – | orta | 6 |
| DGN | ✘ | – | gerçekçi değil (V8) | 8 (yalnız V7) |
| Nokta bulutu | ✘ | – | orta | 10 |
| Yerel proje biçimi (.vcad) | ◐ | `version:1` sabit, göç altyapısı yok, kalıcı UID yok | kolay | 6 |
| CBS / altlık harita / EPSG | ✘ | – | orta | 8 |

### 2.6 BIM ve mühendislik zekâsı (elektrik)

| Özellik | Durum | Kanıt | Fizibilite | Efor |
|---|---|---|---|---|
| Akıllı mühendislik nesneleri | ◐ | INSERT+ATTRIB, XDATA. `VC_TRAFO` (`symbols.js:48`) statik bir sembol. Trafo verisi proje düzeyinde tutuluyor. | orta | 10 |
| Bağlantı grafiği ve etki analizi | ◐ | Örtük ağaçlar var (`panel.js`, `sc60909.js`, `electrical.js`). Genel grafik yok. | orta | 12 |
| Otomatik metraj | ◐ | `src/boq.js` (METRAJ/KEŞİF) | kolay | 4 |
| Maliyet | ✘ | Fiyat ve poz yok | kolay | 5 |
| Gömülü karbon | ✘ | Grep = 0 | orta | 5–6 |
| Canlı kural/mevzuat denetimi | ◐ | `panel.js rowIssues` (IEC 60364 maddeleri), TESISATDENETIM. Kurallar koda gömülü, canlı çalışmıyor. | orta | 10–15 |
| 2B → 3B / BIM | ◐ | 3B var, BIM yok | zor | 15–30 |
| MEP araç setleri | ◐ | Elektrik güçlü. HVAC, sıhhi tesisat ve tava doluluğu yok. | orta | 20 |
| COUNT | ◐ | Komut yok. Benzerleri: `boq.js`, LISP `c:BLOKSAY`. | kolay | 2 |

Not: TS 9111 bir erişilebilirlik standardıdır, elektrik standardı değildir. Elektrikle ilgili yalnız birkaç maddesi var (örneğin anahtar ve priz montaj yüksekliği) ve bunlar 3B (Z) verisi gerektirir.

### 2.7 Bulut iş birliği, sürüm, fark, checkout

İlk taslakta bu alanın raporu yarıda kesilmişti. Tablo tam rapora göre tamamlandı. Checkout ve bulut depolama 2.8'den buraya taşındı. Web/mobil erişim 2.10'da.

| Özellik | Durum | Kanıt | Fizibilite | Efor |
|---|---|---|---|---|
| Kalıcı nesne kimliği | ✘ | `document.js:10 nextId` yalnız oturum içinde geçerli; `.vcad` yüklenirken nesneler yeniden numaralanıyor. DWG handle'ı kopyalamada siliniyor (`editor.js:597, 1609, 1842`; `document.js:408 delete e.handle`). `dxf2004.js:48` handle'ları sıfırdan üretiyor. XDATA'ya kimlik yazılmıyor. | kolay | 3 |
| DWG Compare (görsel fark) | ✘ | KARŞILAŞTIR/DIFF komutu yok. Yalnız `autocircuit.js:368 panelDiff/applyPanelDiff` (pano satırları; geometri değil). XATTACH ile elle üst üste konabiliyor ama eklendi/silindi/değişti sınıflandırması yok. | orta | 7 |
| Sürüm geçmişi / anlık görüntü | ◐ | `main.js:1966-2001`: IndexedDB'de tek kurtarma yuvası, yeni dosya yüklenince siliniyor. Geri al yığını bellekte, kalıcı değil, kullanıcı/zaman bilgisi yok. Adlandırılmış sürüm yok. | kolay | 4 |
| Branch / merge | ✘ | Doğrusal undo/redo dışında dal yok; 3 yollu birleştirme yok. Kalıcı kimlik olmadan güvenilir merge yapılamaz. | orta | 12 |
| Gerçek zamanlı çok kullanıcılı düzenleme | ✘ | WebSocket/WebRTC/CRDT bağımlılığı yok; sunucu bilinçli olarak yok (README: "Dosyalar tarayıcıda işlenir"). Elverişli taban: `commit(label, changes[{id,before,after}])` nesne düzeyinde delta üretiyor ve `change` olayı yayıyor. | ekip-sunucu | 25 |
| Aktivite içgörüleri | ✘ | commit etiketleri yalnız bellekteki undo yığınında; kullanıcı kimliği, zaman damgası ve kalıcı işlem günlüğü yok. | orta | 4 |
| Trace / işaretleme katmanı | ◐ | REVCLOUD ve revizyon notu var (`editor.js:22, 824-825, 1104-1141`, REVİZYON katmanı). Ama işaretler çizimin kendi nesneleri olarak DXF'e yazılıyor; ayrı, kişi bazlı, çizimi değiştirmeyen kaplama yok. | kolay | 3 |
| Tarayıcıda yorum → görev | ✘ | Yorum dizisi, durum (açık/çözüldü), atanan kişi, nesneye bağlı pin yok. Saklama kancası hazır: `ext-api.js extData(key)`. | orta | 5 |
| Checkout kilidi (dosya kilidi) | ✘ | Koddaki "kilit" yalnız katman ve pafta penceresi kilidi. `electron/main.cjs` kaydet/aç IPC'lerinde kilit dosyası, `fs.watch` veya mtime çakışma kontrolü yok. | kolay | 2 |
| Bulut depolama (OneDrive/Drive/Dropbox) | ◐ (ilk taslakta ✘) | Masaüstünde doğrudan diske kayıt sayesinde senkron klasörleri dolaylı çalışıyor. Web'de File System Access API kullanılmıyor (grep boş), her kayıt indirme oluyor. Graph/Drive/Dropbox API ve OAuth yok. | orta | 6 |

### 2.8 Araştırmalarda kapsanmayan alanlar

Bu maddelerin durumu eleştirmenin grep kontrolüne dayanıyor. Ayrıntılı açık kaynak araştırması **yapılmadı**.

İlk taslakta bu tabloda 29 madde vardı. Sonradan eklenen üç alan raporu ve tamamlanan iş birliği raporu 21'ini kapsadı; bunlar taşındı:
- 2.7'ye: checkout, bulut depolama.
- 2.9'a: markup içe aktarma/asistanı, Smart Blocks, özelleştirme API'si (LISP/DCL/JS/Python/.NET), ACTION RECORDER, CUI, SYSVARMONITOR, SECURELOAD, eklenti mağazası, AI doğal dil ajanı, eskiz → akıllı CAD.
- 2.10'a: görsel stiller/malzeme/ışık, ışın izleme, VR, WALK/FLY, web/mobil, macOS.
- 2.11'e: CAM, FEA/CFD, görsel programlama.

Kalan maddeler:

| Özellik | Durum | Not |
|---|---|---|
| Tek tıkla temizlik (PURGE+AUDIT+OVERKILL+standart) | ◐ | Parçalar var, birleşik komut yok |
| Mimari araç seti | ✘ | – |
| Mekanik araç seti (standart parça, BOM, balon) | ✘ | BOM/balon kısmı için bkz. 2.11 "Parça numaralandırma ve ERP" |
| Map 3D / CBS araç seti | ✘ | Bkz. 2.5 CBS |
| Plant 3D (P&ID, izometrik boru) | ✘ | DEXPI araçları adayı (doğrulanmadı) |
| Raster Design (raster görüntü düzenleme) | ✘ | Vektörleştirme kısmı 2.9 "Eskiz / tarama → akıllı CAD" satırında |
| Kinematik / hareket / çarpışma | ✘ | Rapier, MuJoCo (Apache-2.0, doğrulanmadı) |
| Arayüz modları (Klasik/Modern/AI/Mühendislik) | ✘ | Yalnız tema kodu var |

### 2.9 Yapay zekâ, otomasyon ve API

| Özellik | Durum | Kanıt | Fizibilite | Efor |
|---|---|---|---|---|
| AutoLISP yorumlayıcısı | ✔ | `src/lisp.js` (566 satır, kendi değerlendiricisi, JS `eval` yok; `defun c:`, `command`, entget/entmod/entmake, ssget filtreleri, get* + initget, getvar/setvar). `src/lisp-samples.js` (KABLOBOY, NUMARALA, BLOKSAY, GUCTOPLA, KATMANA). Otomatik yükleme `main.js:2208`, `tests/lisp.test.js`. AutoLISP'in bir alt kümesidir, tam uyumlu değildir. | – | 0 |
| Visual LISP (vlax/vla) ve DCL | ◐ | `src/vlisp.js` (752 satır, vlax-curve-*, vla-get/put-*), `src/dcl.js` (117 satır), `docs/features/vlisp.md`, testler. README:170: tam ActiveX nesne modeli yok. | orta | 8 |
| Script (.scr) motoru | ✔ | `src/cmdengine.js` (parseScript, CommandEngine: LINE, PLINE, -LAYER, -INSERT, CHPROP, ZOOM, UNDO…) | – | 0 |
| JS eklenti API'si | ◐ | `src/ext-api.js` (47 satır, registerCommand/Tool/Action/…, `getHost()`). Eklentiler derleme anında gömülüyor (`main.js:32 import.meta.glob('./ext/*.js', {eager:true})`); çalışma anında yükleme yok. API sürümü, manifest, izin modeli ve kararlı nesne modeli yok; `getHost()` iç nesneleri doğrudan açıyor. | orta | 6 |
| Python API | ✘ | Python veya Pyodide yok | orta | 8 |
| .NET / ObjectARX API | ✘ | README:170. Bu yığında CLR yok. | gerçekçi değil | – |
| Makro kaydedici (Action Recorder) | ✘ | Kayıt/oynatma kodu yok. Komut geçmişi (`main.js:316`, localStorage `voltcad.history`, 100 satır) yalnız komut adlarını tutuyor, nokta girdilerini tutmuyor. Palet makroları elle yazılıyor (`src/palettes.js`). | orta | 5 |
| CUI (arayüz özelleştirme) | ◐ | `src/ext/palettes.js:716-718` (PALET, KISAYOL/CUI), `src/palettes.js`: araç paletleri, makro sözdizimi, kısayollar, JSON dışa/içe aktarma. Yinelenen makro (`*^C^C`), DIESEL, ribbon ve menü düzenleyici yok. | orta | 6 |
| Sistem değişkenleri ve SYSVARMONITOR | ◐ (ilk taslakta ✘) | Yalnız LISP içinden: `lisp.js:543-559` ~15 eşlenmiş değişken; gerisi sahte bir Map'e yazılıyor. Merkezî kayıt, komut satırında SETVAR, SYSVARMONITOR ve değişiklik olayı yok. | kolay | 3 |
| Güvenli yükleme (SECURELOAD / güvenilir yollar) | ◐ (ilk taslakta ✘) | LISP korumalı alanda: sanal klasör (IndexedDB), disk/ağ/JS erişimi yok (`lisp.js:1, 324`, README:22). Electron: `main.cjs:63` contextIsolation, nodeIntegration:false, sandbox:true. Dışarıdan kod yüklenmediği için imza, güvenilir klasör ve izin onayı yok; eklenti yükleme gelince gerekecek. | orta | 4 |
| Eklenti pazarı | ✘ | Katalog, indirme, sürüm ve imza altyapısı yok | ekip-sunucu | 20 |
| Smart Blocks: yerleştirme önerisi | ✘ | Sembol yerleştirme elle. Yakın altyapı: `autocircuit.js` (503 satır), DIVIDE/MEASURE. | orta | 6 |
| Smart Blocks: benzer geometriyi bulup bloğa dönüştürme | ◐ | `main.js:1799-1804 selectSimilar()` yalnız tür ve katmana göre seçiyor; geometrik benzerlik yok. Seçimden blok oluşturma (B) var. Patlatılmış sembolleri şekil imzasıyla bulan BLOCKIFY yok. | orta | 5 |
| Markup içe aktarma ve asistanı | ◐ (ilk taslakta ✘) | `src/pdfimport.js` (vektörel PDF), resim/PDF altlık, REVCLOUD ve REVİZYON katmanı. PDF açıklama (annotation) nesnelerini okuma, revizyonla çizim karşılaştırması ve işareti komut önerisine çevirme yok. | orta | 8 |
| Doğal dil ajanı ("120 mm boruları 150 mm yap, metrajı güncelle") | ✘ | LLM veya ağ istemcisi yok (tek `fetch` `main.js:549`, dosya yükleme). Taban hazır: `cmdengine.js`, LISP ssget/entmod, `boq.js`, `autocircuit.js`, adlandırılmış geri alma adımları. | orta | 10 |
| Eskiz / tarama → katmanlı akıllı CAD | ✘ | Taramalar yalnız altlık resmi. Vektörleştirme veya OpenCV yok. | zor | 20 |
| Çizim hafızası (proje ve kullanıcı alışkanlıkları) | ✘ | Yalnız komut geçmişi ve LISP kütüphanesi | orta | 5 |

### 2.10 Görselleştirme, render, performans, platform

| Özellik | Durum | Kanıt | Fizibilite | Efor |
|---|---|---|---|---|
| Görsel stiller: tel kafes / gölgeli / gizli çizgi | ✔ | `src/model3d.js:7 VISUAL_STYLES`, `view3d.js setStyle()`, VSCURRENT/VS (`src/ext/model3d.js:22`). Gizli çizgi yaklaşıktır: 2B nesneler örtmez. | – | 0 |
| Görsel stiller: Realistic / Conceptual / X-ray / Shades of gray | ✘ | Yalnız MeshLambertMaterial + MeshBasicMaterial (`view3d.js` ~206). PBR, Gooch, saydam X-ray, gölge yok. | kolay | 3 |
| Malzeme kütüphanesi | ✘ | Renk başına otomatik Lambert; katman/nesne malzeme ataması, MATBROWSER, doku yok | orta | 5 |
| Işık kütüphanesi / 3B sahne ışıkları (IES dahil) | ✘ | `view3d.js` ~151-153 sabit ambient + 2 yönlü ışık. `lighting.js` ve `photometry.js` hesap modülüdür, render ışığı değil; IES verisi 3B ışığa bağlanmıyor. | orta | 5 |
| Yerel render (RENDER) | ✘ | RENDER komutu yok; yalnız ekran görüntüsü (`preserveDrawingBuffer:true`). README:169. | orta | 7 |
| Bulut render | ✘ | Sunucu yok; glTF dışa aktarma da yok | ekip-sunucu | 15 |
| Gerçek zamanlı ışın izleme | ✘ | three-gpu-pathtracer / WebGPU kullanılmıyor | zor | 8 |
| VR (WebXR) | ✘ | Grep `xr.enabled|WebXR` = 0 | orta | 4 |
| Orbit / ön tanımlı görünümler | ✔ | `view3d.js` OrbitControls, iso/üst/ön/… görünümler (~293), dik/perspektif, 3DORBIT | – | 0 |
| ViewCube / gezinme gizmosu | ✘ | Yalnız araç çubuğu düğmeleri (`view3d-tools.js`) | kolay | 1 |
| Walk / Fly (3DWALK/3DFLY), SHOWMOTION | ✘ | PointerLockControls/FlyControls yok | kolay | 3 |
| Milyonlarca nesne için GPU hızlandırmalı 2B çizim | ◐ | `renderer.js` Canvas 2D: renk anahtarlı Path2D gruplama (~4000 segment/parça), görünür alan kırpma, önbellek tuvali; `perf.js` uzamsal ızgara. Ölçüm (`docs/features/perf.md`): 315 bin öğe "tümünü göster" ≈556–573 ms, açılış 21,4 sn. WebGL/WebGPU 2B yolu yok. | zor | 25 |
| Çok iş parçacıklı geometri/indeksleme (2.1'den taşındı) | ◐ | Yalnız ayrıştırma worker'da (`parser.worker.js`, `main.js:401`). `doc.load`, tesselasyon, ızgara, extents, `collect3D` ana iş parçacığında. postMessage yapılandırılmış kopyası ≈2,5 sn; Transferable tipli dizi yok. | orta | 8 |
| Web / PWA (çevrimdışı) | ✔ | `public/manifest.webmanifest` (file_handlers .dwg/.dxf), service worker (`vite.config.js`, `main.js:2022`), GitHub Pages | – | 0 |
| Mobil (dokunmatik, küçük ekran) | ◐ | `editor.js` pointer olayları + iki parmak pinch (126-171). Duyarlı yerleşim, dokunmatik komut girişi, iOS test kanıtı ve paylaşılabilir bağlantı yok. | orta | 8 |
| macOS | ◐ (ilk taslakta ✘) | Web/PWA Safari/Chrome'da çalışabiliyor. Electron paketi yalnız Windows (`dist:win`); macOS hedefi, imzalama ve notarization yok. | orta | 3 |

Not: AutoCAD 3DSOLID (ACIS) katıları DWG'den çözülemediği için render kalitesi ne olursa olsun görünmez (bkz. 2.3).

### 2.11 Üretim ve simülasyon (CAM, sac metal, 3B baskı, FEA/CFD, PDM/PLM, düğüm tabanlı tasarım)

| Özellik | Durum | Kanıt | Fizibilite | Efor |
|---|---|---|---|---|
| CNC 2.5B takım yolu (profil, cep, delik, tab, G-code) | ✘ | Grep `gcode|toolpath|cnc` yalnız alakasız eşleşme. Altyapının bir kısmı var: `modify.js offsetEntity()` (tek nesne), `boundary.js findBoundary()`, `model3d.js signedArea/selfIntersects/triangulate`. Çokgen boolean/çoklu öteleme kütüphanesi yok. | orta | 12 |
| CNC 3–5 eksen (yüzey bitirme, waterline, çarpışma) | ✘ | Mesh/BVH/katı çekirdek yok; drop-cutter yok | zor | 45 |
| Sac metal açınım (K-faktörü, bükme payı) — pano gövdesi, bara | ✘ | Grep = 0. 3B katı olmadığından 3B'den açınım imkânsız; 2B profil + büküm tablosundan açınım mevcut LWPOLYLINE/bulge altyapısıyla yapılabilir. | orta | 6 |
| Kalıp tasarımı (ayırma yüzeyi, maça/boşluk, çekme açısı) | ✘ | B-rep, yüzey normali analizi ve boolean yok | gerçekçi değil | 120 |
| 3B baskı (STL/3MF dışa aktarma, dilimleme) | ✘ | `exporters.js` yalnız SVG/PNG/yazdırma. three'nin `STLExporter.js` ve `OBJExporter.js` dosyaları `node_modules`'te hazır ama kullanılmıyor. Dilimleyici yok. | kolay | 2 |
| FEA (yapısal) / topoloji optimizasyonu | ✘ | Çözücü ve ağ üretici yok. Analitik hesaplar var ama FEA değil (`earthgrid.js`, `sc60909.js`, `ampacity.js`, `photometry.js`). | zor | 40 |
| Isıl analiz (pano ısınması, bara sıcaklık artışı) | ✘ | `ampacity.js` IEC 60364-5-52 tablo tabanlı Iz ve sıcaklık düzeltmesi yapıyor. IEC TR 60890 pano iç sıcaklığı ve bara ısınması (DIN 43671 / IEC 61439) yok. | kolay | 4 |
| CFD (akış / hava dolaşımı) | ✘ | Akış çözücüsü ve ağ altyapısı yok | gerçekçi değil | 90 |
| PDM/PLM revizyon iş akışı (taslak → onay → yayın → revize) | ◐ | Yalnız çizim düzeyi işaret: REVCLOUD/not → REVİZYON katmanı; antette REV özniteliği (`main.js:1097, 1110`). Durum makinesi, revizyon tablosu, onay kaydı ve dosya kilidi yok (kilit için bkz. 2.7). | orta | 8 |
| Parça numaralandırma ve ERP (BOM, malzeme kodu) | ◐ | `boq.js` (METRAJ/BOQ/KESIF, `boqCsv()`), sembol sayımı, metraj CSV (`main.js:1956`). Malzeme kodu alanı, kalem no (balon) ve ERP şeması yok. | kolay | 4 |
| Düğüm tabanlı görsel programlama (Grasshopper/Dynamo benzeri) | ◐ (ilk taslakta ✘) | Görsel düğüm editörü yok. Algoritmik tasarım metin olarak var: LISP/VLISP, .scr, `ext-api.js`, `constraints.js`. Bunlar bir düğüm grafının motoru için kullanılabilir. | orta | 15 |

---

## 3. Açık Kaynak CAD Projeleri (alanlara göre)

Her proje için şunlar verildi: **Lisans** (doğrulama durumu), **Kullanım şekli** (bağımlılık / atıfla taşı / yalnız incele), **Mimari**, **Alınacak algoritmalar** (dosya yollarıyla), **Serüven** ve **VoltCAD için ders**.

### 3.1 Genel 2B CAD ve DXF

#### QCAD (Community Edition, QCAD 3) — https://github.com/qcad/qcad
- **Lisans:** GPL-3.0-or-later. Dosya başlıklarından doğrulandı (`src/core/RDocument.h`, `scripts/ShapeAlgorithms.js`, `src/entity/RDimensionData.cpp`).
  - İkonlar CC-BY-3.0, gömülü dxflib GPL-2.0+.
  - **Pro eklentisi kapalı kaynak.** Gelişmiş polyline ofseti (`OffsetPro.js`) ve DWG desteği Pro'dadır; depoda yoktur ve incelenemez.
- **Kullanım:** Atıfla taşınabilir. Telif başlıkları korunmalı.
- **Mimari:** C++/Qt çekirdek ve ECMAScript betik katmanı.
  - Nesne zinciri: RDocument → RStorage → REntity, RLayer, RBlock, RLayerState.
  - Geometri sınıfları: RShape ailesi (`src/core/math/*`).
  - Her değişiklik ROperation → RTransaction üzerinden geçer. Geri alma: `src/core/RTransactionStack.cpp`.
  - Uzamsal indeks: R*-ağacı (`src/spatialindex/RSpatialIndexNavel.cpp`).
  - Komutların neredeyse tamamı JS dosyası: `scripts/Modify/{Offset,Trim,Round,Bevel,Stretch,...}`.
- **Alınacak algoritmalar:**
  - `scripts/ShapeAlgorithms.js`:
    - `autoSplit`: TRIM, BREAK ve EXTEND'i tek fonksiyonla çözer.
    - `getIntersectingShapes`.
    - `getOffsetShapes`.
    - `getTangents` / `getOrthogonalTangents`: TAN ve PER yakalama noktaları için.
  - `src/core/math/RShape.cpp`: Tür çifti başına analitik kesişim tablosu (doğru, yay, daire, elips, spline). `src/curves.js intersectCurveSegs` ile karşılaştırılmalı.
  - `src/core/math/RPolyline.cpp`:
    - Kendi kesişimini bulma (`getSelfIntersectionPoints`).
    - Sadeleştirme (`simplify(tolerance)`).
    - Yayı koruyan esnetme (`stretch(area, offset)`).
    - Bulge'lı alan hesabı (`getArea`).
  - `src/core/RLayerState.h/.cpp`: LAYER STATES için doğrudan model.
  - `src/core/RPattern.cpp` ve `src/entity/RHatchData.cpp`: .PAT ayrıştırma.
  - `src/entity/RDimensionData.cpp`:
    - `getMeasurement`, `formatLabel`.
    - `hasSpaceForArrows`: Okların ölçü çizgisi içine sığıp sığmadığını belirler.
    - Ok çevirme.
- **Serüven:**
  - 1999'da başladı.
  - QCAD 2 CE 2.0.5 GPLv2 olarak yayımlandı; LibreCAD bu sürümden çatallandı.
  - 2011'de QCAD 3 tam yeniden yazım oldu: çekirdek C++'ta kaldı, araçlar JS'e taşındı.
  - Sonra "açık çekirdek" modeline geçti: en zor özellikler (DWG, gelişmiş ofset) ücretli Pro'ya ayrıldı.
- **Ders:**
  - VoltCAD zaten JS ile yazıldığı için QCAD'in betik katmanındaki araç mantığı neredeyse birebir taşınabilir.
  - Tüm değişikliklerin tek bir transaction katmanından geçmesi doğru yol; `document.commit()` modeli korunmalı.
  - Yaylı ofsetin ticari olarak ayrılacak kadar zor olması, işin açık bir kütüphaneyle (CavalierContours) çözülmesi gerektiğini gösteriyor.

#### LibreCAD 2.x — https://github.com/LibreCAD/LibreCAD
- **Lisans:** **GPL-2.0-only**. `rs_modification.cpp` ve `rs_dimension.cpp` başlıklarında "or later" ifadesi yok (doğrulandı). **Kod kopyalanamaz.**
- **Kullanım:** Yalnız incelenebilir (temiz oda yeniden yazımı).
- **Mimari:** QCAD 2 kökenli RS_* sınıf hiyerarşisi.
  - Değişiklikler: `librecad/src/lib/modification/rs_modification.cpp`.
  - Geri alma: `librecad/src/lib/engine/undo/rs_undo.cpp`.
  - Konik kesişimleri: `librecad/src/lib/math/lc_quadratic.cpp`.
- **Fikir olarak alınacak:** `lc_quadratic.cpp` her eğriyi genel ikinci derece denklem olarak temsil eder. İki koniğin kesişimini dördüncü derece polinom çözümüne indirger. Bu yöntem elips–elips ve elips–yay kesişimlerinde sağlamdır.
- **Serüven:**
  - 2010'da "CADuntu" adıyla çatallandı.
  - LibreDWG GPLv3'e geçince GPLv2-only olan LibreCAD onu kullanamadı. FSF yeniden lisanslamayı reddetti. Ekip kendi `libdxfrw` kütüphanesini (GPL-2.0+) yazmak zorunda kaldı.
  - LibreCAD 3 sıfırdan yeniden yazımı (GSoC 2014–2023) donduruldu.
- **Ders:** Lisans proje başında doğru seçilmeli; VoltCAD'in GPL-3+ seçimi doğru. Gönüllü ve küçük ekiplerde büyük yeniden yazımlar bitmiyor.

#### libdxfrw — https://github.com/LibreCAD/libdxfrw
- **Lisans:** GPL-2.0-or-later (`src/libdxfrw.cpp` başlığından doğrulandı). GPL-3 ile uyumlu.
- **Kullanım:** Yalnız çapraz doğrulama kaynağı. `src/drw_objects.cpp` (DIMSTYLE grup kodları) ve `drw_entities.cpp` (DIMENSION) ile `dxf2004.js` ölçü yazımı karşılaştırılabilir.
- **Ders:** DWG okuyucuyu sıfırdan yazmak yıllar sürüyor ve yarım kalıyor. LibreDWG'de kalınmalı.

#### ezdxf — https://github.com/mozman/ezdxf
- **Lisans:** MIT (LICENSE dosyasından doğrulandı: "Copyright (c) 2020 Manfred Moitzi").
- **Kullanım:** Algoritmalar JS'e atıfla taşınabilir. Testlerde doğrulayıcı olarak zaten kullanılıyor.
- **Alınacak algoritmalar:**
  - `src/ezdxf/edgeminer.py` ve `edgesmith.py`:
    - Gevşek kenarları tolerans içinde uç noktalarından eşler.
    - Sarkan uçları (leaf) ve kavşakları (junction) belirler.
    - Kapalı halkaları bulur.
    - **HPGAPTOL ve boşluk toleranslı BO için birebir uygun.**
  - `src/ezdxf/render/hatching.py`: .PAT desen çizgilerini sınırla kırpar. Aşırı yoğun desene karşı koruma içerir.
  - `src/ezdxf/entities/gradient.py`: Gradyan adları ve DXF grup kodları 450–470.
  - `src/ezdxf/render/dim_base.py`, `dim_linear.py`, `mleader.py`: Ölçü sığdırma, `<>` yer tutucusu, toleranslar, MultiLeaderBuilder.
  - `ezdxf.xref`: XREF ad çakışma politikası ConflictPolicy (KEEP / XREF_PREFIX / NUM_PREFIX).
  - `src/ezdxf/audit.py`: "denetle → raporla → onar" kalıbı.
  - DXFTagStorage: Tanınmayan nesneleri ham tag olarak saklayıp aynen geri yazar. **Kayıpsız DXF için temel fikir.**
  - `src/ezdxf/tools/crypt.py`: ACIS SAT "şifresini" çözer.
  - `src/ezdxf/acis/{sat.py,sab.py,entities.py,mesh.py}`: ACIS'ten düzlemsel yüz mesh'i üretir.
- **Serüven:**
  - Tek geliştiricinin 2011'den beri sürdürdüğü bir proje.
  - "Importer" eklentisi yetersiz kalınca v1.1'de yerine `ezdxf.xref` yazıldı.
  - Belgelerinde MLEADER'ın Autodesk dışı uygulamalarda sorunlu olduğu açıkça yazıyor.
  - DIMATFIT desteklenmiyor.
- **Ders:**
  - Kayıpsızlık "her türü modellemek" ile değil, "anlamadığını aynen sakla" ile sağlanır.
  - Mükemmel AutoCAD sığdırma kuralları hedeflenmemeli; sapmalar belgelenmeli.

#### maker.js (Microsoft) — https://github.com/microsoft/maker.js
- **Lisans:** Apache-2.0 (GitHub API ile doğrulandı). GPL-3 ile tek yönlü uyumlu; NOTICE dosyası korunmalı.
- **Kullanım:** Atıfla taşınabilir.
- **Alınacak algoritmalar:**
  - `packages/maker.js/src/core/simplify.ts`: Eş doğrultulu ve eş merkezli parçaları birleştirir. OVERKILL'in eksik kısmı için.
  - `combine.ts`: Düzleştirmeden yay seviyesinde boolean.
  - `chain.ts`: Zincir ve halka bulma.
  - `deadend.ts`: Sarkan uçları budar.
  - `expand.ts`: Yolun etrafında koridor (kablo kanalı konturu) üretir.
- **Ders:** Düzleştirmesiz boolean, yakın teğet durumlarda kırılgan. Kritik yolda CavalierContours veya Clipper2 kullanılmalı.
- "Depo 2026'da hâlâ güncelleniyor" iddiası **(doğrulanmadı)**.

#### FreeCAD Draft Workbench — https://github.com/FreeCAD/FreeCAD/tree/main/src/Mod/Draft
- **Lisans:** LGPL-2.1-or-later (`draftgeoutils/offsets.py` SPDX başlığından doğrulandı).
- **Kullanım:** Algoritma taşınabilir. Kod Python + OpenCASCADE'e bağımlı olduğundan birebir kopyalamak pratik değil.
- **Alınacak algoritmalar:**
  - `draftgeoutils/offsets.py`: `offsetWire` ve "bind".
  - `draftgeoutils/fillets.py`.
  - `draftobjects/patharray.py`: Frenet/Tangent hizalama.
  - `draftobjects/hatch.py`.
  - `draftguitools/gui_snapper.py`: extension ve parallel izleme.
- **Serüven:** Tek dev `Draft.py` monolitiydi. 0.19'da `draftgeoutils`, `draftobjects`, `draftmake` ve `draftguitools` paketlerine bölündü; test edilebilirlik bundan sonra arttı. 3B OCC çekirdeği 2B kenar durumlarında sürtüşme yarattı.
- **Ders:** VoltCAD'in "saf hesap modülü + ext komut modülü" ayrımı doğru, korunmalı. 2B iş için 3B B-rep çekirdeği kullanılmamalı.

#### dxf-viewer (vagran) — https://github.com/vagran/dxf-viewer
- **Lisans:** MPL-2.0 (GitHub API ile doğrulandı). MPL-2.0 Bölüm 3.3 ("Secondary License" maddesi) sayesinde GPL-3 ile birleştirilebilir. **Düzeltme:** Rapor "yalnız incele" demişti. Aslında bağımlılık olarak da kullanılabilir; ancak şu an buna gerek yok.
- **Alınacak:**
  - `src/HatchCalculator.js`: Çift-tek kuralıyla desen kırpma.
  - `src/DxfWorker.js`: Sahneyi worker'da hazırlama.
  - `src/BatchingKey.js`: three.js toplu çizim (batching).
- **Ders:** Kapsamını bilinçli dar tuttu (çizgi tipi ve gradyan yok). VoltCAD'in Canvas2D renderer'ı daha fazla DXF özelliğini doğru çiziyor; WebGL'e geçişin özellik kaybı riski yüksek.

#### mlightcad cad-viewer / data-model — https://github.com/mlightcad/cad-viewer
- **Lisans:** MIT (GitHub API ile doğrulandı). `@mlightcad/libredwg-converter` ve `libredwg-web` ise GPL-3.0.
- **Kullanım:** İncelenmeli. ACAD_TABLE çizimi gibi parçalar dosya düzeyinde incelenip atıfla taşınabilir.
- **Mimari kararlar:**
  - Model → render → view → UI katmanları.
  - DWG desteği isteğe bağlı GPL paketinde.
  - `cad-mcp-server`: `cad.*` betik API'sini MCP ile yapay zekâya açıyor. **VoltCAD'in "AI-native" yolu için en yakın örnek.**
  - `cad-diff-viewer`: Revizyon karşılaştırma (analiz edilmedi).
- **Ders:** `ext-api.js` için benzer bir `cad.*` yüzeyi tasarlanırsa AI araç ekosistemi paylaşılabilir.

### 3.2 Yaylı 2B geometri kütüphaneleri

#### CavalierContours — https://github.com/jbuckmccready/CavalierContours
- **Lisans:** **MIT** (LICENSE dosyasından bu oturumda doğrulandı). Rust sürümü `cavalier_contours` için "MIT OR Apache-2.0" **(doğrulanmadı)**.
- **Kullanım:** Algoritma JS'e atıfla taşınabilir veya Rust sürümü WASM'a derlenip bağımlılık yapılabilir.
- **Veri modeli:** `(x, y, bulge)`. DXF LWPOLYLINE ile birebir aynı.
- **Algoritma (paralel ofset):**
  1. Ham ofset segmentlerini üret.
  2. Birleşim noktalarına yay/doğru köprüleri ekle.
  3. Ham ofsetin kendi kesişimlerini bul. Bu adımda statik Hilbert R-ağacı kullanılır.
  4. Orijinal polyline'a uzaklığı d'den küçük kalan dilimleri at.
  5. Kalan dilimleri birleştir.
- Ayrıca yaylı boolean (OR/AND/NOT/XOR) içerir.
- **Serüven:** C++ sürümü arşivde. Yazar kütüphaneyi Rust'a yeniden yazdı (bellek güvenliği, WASM, testler).
- **Ders:** CAD'e özgü bulge veri modeliyle çalışan algoritma, genel poligon kütüphanesinden daha doğru sonuç verir.

#### Clipper2 — https://github.com/AngusJohnson/Clipper2
- **Lisans:** BSL-1.0 (GitHub API ile doğrulandı). `clipper2-wasm` de BSL-1.0. GPL-3 ile uyumlu.
- **Kullanım:** Bağımlılık olarak.
- **Alınacak:**
  - `CPP/Clipper2Lib/src/clipper.offset.cpp`: Ofset ve ardından Union ile kendi kesişimini temizleme.
  - PolyTree: Ada ve delik hiyerarşisi.
  - RectClip: Pafta ve viewport kırpma.
  - USINGZ derleme seçeneği ve ZCallback: Yay kimliğini noktaya iliştirip sonuçta yayı geri kazanmak için.
- **Ders:** Yalnız doğrularla çalışır, yaylar düzleşir. Yedek motor olarak uygun.

### 3.3 Parametrik kısıtlar ve özellik ağacı

#### FreeCAD Sketcher PlaneGCS — https://github.com/FreeCAD/FreeCAD/tree/main/src/Mod/Sketcher/App/planegcs
- **Lisans:** LGPL-2.1-or-later (`GCS.cpp` SPDX başlığından doğrulandı).
- **Algoritmalar:**
  - `System::solve_DL` (Dog-Leg), LM, BFGS.
  - `System::diagnose`: Rank gösteren QR ile DOF ve çelişen/gereksiz kısıt teşhisi.
  - `initSolution`: Sistemi bağımsız alt sistemlere böler.
  - Eşitlik kısıtlarını parametre birleştirerek eler.
  - `Sketch.cpp`: `getConflicting` / `getRedundant`.
- **Serüven:**
  - 2011'de K. Poulios yazdı; DogLeg varsayılan oldu.
  - Teşhis ve "Block" kısıtı sonradan eklendi.
  - Tracker #3791: Bazı gereksiz kısıtlar kaçırılıyor.
- **Ders:** Çözücü ve teşhis ayrı katmanlar olmalı. Kullanıcıya "çelişen kısıtlar: #3, #7" diye açıkça söylemek şart.

#### planegcs (WASM portu) — https://github.com/Salusoft89/planegcs
- **Lisans:** package.json'da LGPL-2.0-or-later, README'de LGPL-2.1 yazıyor. Kaynak FreeCAD LGPL-2.1+. **Tutarsız.** Kullanmadan önce kontrol edilmeli. Deponun tektyra-labs'a taşındığı iddiası **(doğrulanmadı)**.
- **Kullanım:** npm bağımlılığı (`@salusoft89/planegcs`, sürüm **doğrulanmadı**, sabitlenmeli). WASM ayrı dosya olarak yüklenmeli; Vite'ta `?url` ve `locateFile` ile.
- **Akış:** `GcsWrapper.push_primitives_and_params` → `solve(DogLeg)` → `apply_solution`. Sürükleme için geçici kısıtlar SQP ile çözülür.
- **Sınırlar (README'den):** Kısıtlar birbirine referans veremez. Bazı kısıtlar non-driving modda hatalı. Yeni FreeCAD sürümünde bağlama betikleri kırılabilir.
- **Ders:** Olgun çözücü ince bir adaptörün arkasına konmalı. Formül katmanını VoltCAD kendisi yazmalı.

#### SolveSpace / libslvs — https://github.com/solvespace/solvespace
- **Lisans:** GPL-3.0-or-later. Port edilebilir.
- **Algoritmalar:**
  - `src/expr.cpp`: Sembolik türevle Jacobian.
  - `src/system.cpp`:
    - `SolveBySubstitution`: Eşitlikleri yerine koyarak eler.
    - En az normlu Newton: Eksik kısıtlı sistemde "en az hareket" çözümü.
    - `FindWhichToRemoveToFixJacobian`: Çelişkiyi bulmak için kısıtları tek tek çıkarıp yeniden dener.
  - `src/generate.cpp`: Grup sırasıyla yeniden üretim. Özellik ağacının en basit hali.
  - `js/`: JS bağlaması.
- **Serüven:**
  - SketchFlat'ten doğdu. 2008'de ticari ürün, 2013'te GPLv3 oldu.
  - whitequark 2020'de bakımı bıraktı.
  - NURBS boolean çekirdeği yıllarca en zayıf nokta kaldı. Web portu hâlâ "deneysel".
- **Ders:** Küçük bir sembolik çekirdek çok sağlam bir kısıt çözücü verir. Kendi B-rep çekirdeğini yazmak ise tuzaktır.

#### JSketcher — https://github.com/xibyte/jsketcher
- **Lisans:** **Düz MIT değil** (LICENSE bu oturumda doğrulandı). MIT benzeri metne, değişikliklerin telifinin Autodrop3d LLC'ye devredilmesi şartı eklenmiş. GPL-3 ile uyumsuz kabul edilmeli. **Yalnız incelenir.**
- **Fikirler:**
  - `web/app/sketcher/constr/AlgNumSystem.ts`: Basit polinom kısıtları önce cebirsel olarak indirger, kalanı sayısal çözer.
  - Adlandırılmış ölçü deposu.
- **Ders:** Fikirler kendi kodumuzla yeniden yazılmalı.

#### FreeCAD topolojik adlandırma (realthunder) ve Onshape FeatureScript
- **FreeCAD:** LGPL-2.1+. C++/OCCT'ye sıkı bağlı olduğundan yalnız incelenir.
  - Kaynaklar: `TopoShapeExpansion.cpp`, `App/ElementMap.cpp`.
  - Yöntem: Eleman adı = kaynak ad + işlem etiketi. OCCT Modified/Generated geçmişinden türetilir.
  - FreeCAD 1.0 sürüm notları fillet/pah özelliklerinde sorunun sürdüğünü kabul ediyor.
- **Onshape:** Tescilli. Yalnız kavram alınır: referans "kayıtlı kimlik" olarak değil "sorgu" olarak tutulur; özellikler saf fonksiyondur.
- **Ders:** TNP'ye karşı önlem özellik ağacının **ilk gününde** tasarlanmalı. Referanslar önce 2B nesne kimlikleri ve datum düzlemleriyle sınırlanmalı.

#### CadQuery / build123d — https://github.com/gumyr/build123d
- **Lisans:** Apache-2.0 (doğrulandı).
- **Kullanım:** Yalnız fikir. Python/OCCT olduğu için Electron'a gömülmez.
- **Fikir:** Seçici tabanlı referans (`>Z`, `filter_by`, `sort_by`). AI'ın üretebileceği "kod-CAD" API'si için model.

### 3.4 3B çekirdek, boolean, NURBS, HLR

#### Manifold (`manifold-3d`) — https://github.com/elalish/manifold
- **Lisans:** Apache-2.0 (GitHub API ile doğrulandı). Sürüm (3.5.5) **doğrulanmadı**.
- **Kullanım:** Bağımlılık olarak, worker içinde ve tembel yüklemeyle.
- **Algoritmalar:**
  - `src/boolean3.cpp`: Sembolik pertürbasyonla tutarlı kesişim kararları verir; çıktı her zaman manifold olur.
  - `src/collider.h`: Morton kodlu BVH.
  - `src/polygon.cpp`: Sağlam üçgenleme. Delikli profil sorununu çözer.
  - `src/cross_section.cpp`: Clipper2 tabanlı 2B kesit.
  - `Slice` / `Project`: Kesit çıkarma.
  - `subdivision.cpp`: SubD benzeri inceltme.
- **Serüven:**
  - Google'da "%20 projesi" olarak başladı.
  - OpenSCAD'in CGAL'den Manifold'a geçişi büyük hız kazandırdı. "Ağustos 2025'te varsayılan oldu" iddiası **(doğrulanmadı)**.
  - Blender 4.5 Manifold çözücüsü ekledi (rapor iddiası).
- **Ders:** Girdi kalitesi her şeydir. DWG'den gelen 3DFACE "çorbası" manifold değildir. Boolean yalnız VoltCAD'in kendi ürettiği kapalı katılara uygulanmalı.

#### OpenCascade.js / occt-wasm / replicad / occt-import-js
- **OCCT:** LGPL-2.1 + OCCT istisnası. Repo dosyası rate-limit nedeniyle görülemedi; npm türev paketleri ve bilinen resmî lisansla teyit edildi.
- **opencascade.js:** LGPL-2.1. npm `latest` 1.1.1. Beta sürüm 2023'ten beri ilerlemiyor (rapor).
- **occt-wasm** (andymai): Sarmalayıcı MIT/Apache, WASM LGPL. Yaklaşık 4,5 MB brotli. Sürüm **doğrulanmadı**.
- **replicad:** MIT.
  - `projection/makeProjectedEdges.ts`: HLRBRep_Algo ile görünür ve gizli kenarları ayırır.
  - `register.ts`: FinalizationRegistry ile WASM nesnelerinin bellek yönetimi.
  - `finders/`: Sorgu tabanlı yüz ve kenar seçimi.
- **occt-import-js:** LGPL-2.1. STEP/IGES/BREP → mesh JSON. Yalnız içe aktarma.
- **Ders:**
  - Tek kişilik WASM portuna bağımlılık risklidir. VoltCAD kendi ince `kernel3d` arayüzünü tanımlamalı ve alttaki derlemeyi değiştirilebilir tutmalı.
  - WASM tembel yüklenmeli; 2B kullanıcıları onlarca MB indirmemeli.
  - LGPL için WASM ayrı ve değiştirilebilir dosya olmalı.

#### CascadeStudio — https://github.com/zalo/CascadeStudio
- **Lisans:** MIT (doğrulandı).
- **Alınacak:**
  - `packages/cascade-core/src/worker/CascadeWorker.js` ve `MessageBus.js`: Motoru worker'da çalıştırma deseni.
  - `StandardLibrary.js`: Parametre hash'ine göre işlem önbelleği.
  - `ShapeToMesh.js`: Yüz indeksiyle mesh çıkarımı.
- **Ders:** Çekirdek mutlaka worker'da ve arayüzden ayrık olmalı.

#### Chili3D — https://github.com/xiangechen/chili3d
- **Lisans:** Ana proje **AGPL-3.0** (doğrulandı). **Kod kopyalanamaz.** README `cpp/` katmanının LGPL-3.0 olduğunu söylüyor; dizin düzeyinde LICENSE **doğrulanmadı**.
- **Kullanım:** Yalnız mimari incelenir.
- **Ders:** Embind'i tüm OCCT'ye değil, kendi küçük C++ katmanına uygulamak WASM'ı küçültür. Önce doğrudan modelleme, sonra parametrik ağaç.

#### three-edge-projection ve three-bvh-csg (gkjohnson)
- **three-edge-projection:** MIT (LICENSE okundu).
  - `src/EdgeGenerator.js`, `src/ProjectionGenerator.js`: Mesh tabanlı vektörel HLR.
  - `src/PlanarIntersectionGenerator.js`: Kesit konturu.
  - **FLATSHOT ve VIEWBASE-lite için atıfla taşınabilir.**
- **three-bvh-csg:** MIT. README'nin kendisi CAD için yetersiz olduğunu söylüyor. **Kullanılmamalı.**

#### FreeCAD TechDraw — `src/Mod/TechDraw/App/GeometryObject.cpp`
- **Lisans:** LGPL-2.1+.
- **İncelenecek:**
  - `projectShape` (HLRBRep_Algo, kesin) ve `projectShapeWithPolygonAlgo` ("CoarseView", hızlı).
  - SVG antette `freecad:editable` ve `freecad:autofill` alanları. **FIELD sistemi için örnek.**
  - Ölçü referansları ve `TechDraw_DimensionRepair`.
- **Ders:**
  - HLR iki kademeli olmalı (hızlı mesh + isteğe bağlı kesin). Worker'da, iptal edilebilir çalışmalı.
  - Kopan ölçü referansı sessizce yanlış güncellenmemeli; "kopuk" diye işaretlenmeli.

#### verb (verb-nurbs) — https://github.com/pboyer/verb
- **Lisans:** MIT (doğrulandı). 2017'den beri fiilen bakımsız.
- **Kullanım:** Bağımlılık olarak değil, algoritma kaynağı olarak.
  - `src/verb/eval/Make.hx`: loft, revolve, sweep.
  - `Tess.hx`: Adaptif tessellation.
  - `Eval.hx`: de Boor.
  - JS'e atıfla taşınabilir. NURBS yüzey–yüzey boolean işi ise OCCT'ye bırakılmalı.

### 3.5 Veri alışverişi

#### GNU LibreDWG — https://github.com/LibreDWG/libredwg
- **Lisans:** GPL-3.0-or-later. VoltCAD ile uyumlu.
- **Mimari:**
  - `src/dwg.spec` tek bir DSL'dir. Decoder, encoder, DXF ve JSON çıkışları bu tanımdan makrolarla üretilir.
  - Dosyalar: `src/decode_r2004.c`, `src/encode.c`, `src/in_dxf.c`, `src/dwg_api.c`.
- **NEWS (master dalında bu oturumda doğrulandı):**
  - **0.14 — 2026-06-27 (beta):** "Write support for r2004 (AC1018) DWG files."
  - **0.15 — 2026-11-28 (beta):** Yeni r2007 yazıcı (`src/encode_r2007.c`).
  - Eleştirmen 0.15 tarihinin bugünün tarihi olmasından şüphelenmişti. NEWS dosyasında gerçekten bu tarih yazıyor. Yine de **sürüm çok yeni ve beta**; r2007 yazımı hemen kullanılmamalı.
  - "Büyük DWG'ler ODA ile kurtarma ister" ifadesi rapordan geliyor; NEWS'ta bu oturumda ayrıca aranmadı.
- **Serüven:**
  - LibDWG'den çatallandı. GPLv3'e geçiş LibreCAD ve FreeCAD'i dışarıda bıraktı.
  - 2012–2018 arası neredeyse durdu, 2018'de Reini Urban ile canlandı.
  - Değişikliklerin büyük kısmı fuzz ve bellek güvenliği düzeltmeleri.
- **Ders:**
  - VoltCAD, LibreDWG'yi doğrudan kullanabilen az sayıdaki uygulamadan biri.
  - Güvenilmeyen DWG'ler worker içinde ayrıştırılmalı; sürüm sık güncellenmeli.
  - DWG yazma hedefi önce r2000, sonra r2004 olmalı.

#### @mlightcad/libredwg-web — https://github.com/mlightcad/libredwg-web
- **Lisans:** GPL-3.0.
- **Mevcut durum:** 0.9.4 kullanılıyor. `wasm/libredwg-web.d.ts` içinde `dwg_write_file` yok (doğrulandı). Sarmalayıcıda `dwg_add_object` ve `dwg_dynapi_*_set_value` var. npm'de 0.9.5 olduğu iddiası **(doğrulanmadı)**.
- **DWG yazma için yol:**
  - Paketi çatalla veya upstream'e PR aç.
  - Emscripten EXPORTED_FUNCTIONS listesine `dxf_read_file` ve `dwg_write_file` ekle.
  - Akış MEMFS üzerinden: `tmp.dxf` → okuma → `tmp.dwg`.

#### web-ifc (That Open Engine) — https://github.com/ThatOpen/engine_web-ifc
- **Lisans:** MPL-2.0 (package.json'dan doğrulandı). Değiştirilmeden bağımlılık olarak kullanmak en temiz yol. Sürüm (0.0.81) **doğrulanmadı**.
- **API:** `OpenModel`, `CreateModel`, `WriteLine`, `StreamAllMeshes`, `SaveModel`.
- **Serüven:** IFC.js olarak başladı, That Open'a dönüştü. Büyük modeller için kendi ikili biçimleri Fragments'ı (FlatBuffers, MIT) çıkardılar. API sürekli kırılıyor (0.0.x).
- **Ders:**
  - IFC çalışma biçimi değil, değişim biçimidir.
  - VoltCAD kendi modelinde kalmalı; IFC'yi ince bir adaptör (`src/ifc-export.js`) ile dışa aktarmalı.
  - İki yönlü senkron için GlobalId ↔ UID eşlemesi şart.

#### IfcOpenShell (ifctester, Bonsai) — https://github.com/IfcOpenShell/IfcOpenShell
- **Lisans:** Çekirdek LGPL-3.0-or-later (`src/ifctester/ifctester/facet.py` başlığından doğrulandı). Bonsai GPL-3.0+.
- **Alınacak:** `facet.py` yapısı:
  - applicability / requirements ayrımı.
  - Restriction türleri: enumeration, pattern, min/max.
  - Kardinalite: required / optional / prohibited.
  - **Kural motoru şablonu.**
  - `ifc5d`: maliyet = miktar × birim fiyat.
- **Serüven:** BlenderBIM 2024'te Bonsai adını aldı. Topluluğun felsefesi "native IFC".
- **Ders:** VoltCAD için gerçekçi hedef: dışa aktarım + doğrulama. Testlerde IfcOpenShell doğrulayıcı olarak kullanılabilir (ezdxf'in kullanıldığı gibi).

#### buildingSMART IDS — https://github.com/buildingSMART/IDS
- **Lisans:** CC BY-ND 4.0 (doğrulandı). **Şema değiştirilemez.**
- **Kullanım:** Yalnız biçim olarak incelenir. `ids.xsd` değiştirilmeden okunur.
- **Ders:** Şartname bilgisi koda değil veri dosyasına konmalı. IDS yalnız "bilgi var mı" denetler; mekânsal kurallar için yetersizdir.

#### Speckle — https://github.com/specklesystems/speckle-server
- **Lisans:** Apache-2.0 (npm).
- **Kullanım:** Yalnız fikir.
  - İçerik özetiyle (hash) adreslenen nesne kimliği.
  - Ayrıştırma (decomposition).
  - `__closure` tablosu.
- **Serüven:** 1.0'dan 2.0'a tam yeniden yazım. 2024–25'te dönüştürücüler sadeleştirildi.
- **Ders:** `.vcad` v2'de nesne başına UID + içerik özeti olmalı. Uygulamaya özgü dönüştürücü sayısı az tutulmalı.

#### Nokta bulutu: Potree / potree-core, laz-perf, copc.js, loaders.gl
- **Potree:** BSD-2-Clause (doğrulandı).
- **potree-core:** MIT (rapor, sürüm **doğrulanmadı**).
- **copc.js:** MIT (rapor).
- **loaders.gl:** MIT (rapor).
- **laz-perf:** Apache-2.0 (rapor). **Kullanmadan önce yeniden doğrulanmalı**, çünkü eski LASzip soyunda LGPL vardı.
- **Ders:** Nokta bulutu tek dosyalık COPC (LAZ 1.4) biçiminde saklanmalı. Görüntüleme point budget'lı LOD ile yapılmalı. E57 için tarayıcıda olgun kütüphane yok.

#### GDAL DGN / ODA
- **GDAL** (MIT/X): Yalnız DGN V7 okur.
- **gdal3.js:** LGPL-2.1+. Çok büyük.
- **ODA:** Tescilli. Kod kullanılamaz; yalnız ODA File Converter harici doğrulayıcı olarak kullanılabilir.
- **Ders:** DGN V8 sözü verilmemeli.

#### SheetJS CE
- **Lisans:** Apache-2.0.
- npm'deki eski `xlsx` paketi bayat. Resmî CDN tarball'ı ve sabit sürüm kullanılmalı.
- Kullanım alanı: veri bağlantılı tablo.

#### pdf.js
- **Lisans:** Apache-2.0. Zaten bağımlılık.
- **Eklenebilecekler:**
  - `getOptionalContentConfig()` ve `beginMarkedContentProps('OC')` ile PDF katmanlarını CAD katmanlarına eşleme.
  - Bezier eğrilerinden yay/daire tanıma.
- **Ders:** İç operatör listesi biçimi kararlı bir API değil. Sürüm sabitlenmeli; gerçek PDF fikstürleriyle regresyon testi yapılmalı.

### 3.6 Elektrik / BIM zekâsı

#### QElectroTech — https://github.com/qelectrotech/qelectrotech-source-mirror
- **Lisans:** GPL-2.0-or-later (`conductor.cpp` başlığından doğrulandı). GPL-3 ile uyumlu, atıfla taşınabilir.
- **Alınacak:**
  - `sources/qetgraphicsitem/conductor.cpp`:
    - `relatedPotentialConductors`: Terminal → iletken → terminal DFS ile eşpotansiyel bulma.
    - `setPropertyToPotential`: Bir özelliği tüm eşpotansiyele yayar.
    - `longestConductorInPotential`: Etiketi yalnız en uzun iletkende gösterir.
  - `sources/autoNum/`: Numaralama formülleri (`formulaToLabel`).
  - `sources/TerminalStrip/`: Klemens planı.
  - `sources/dataBase/projectdatabase.*`: Raporlar tek bir SQLite proje modeli üzerinden sorgulanır.
- **Serüven:**
  - 2007'de başladı. Kurucular ayrıldı, topluluk sürdürüyor.
  - Ayrı ayrı rapor kodları tek sorgulanabilir veritabanında birleştirildi.
  - Qt6 dalı ana daldan ayrıştı.
  - "0.100 kararlı sürüm 2026-01-25" iddiası **(doğrulanmadı)**.
- **Ders:**
  - VoltCAD'de `boq.js`, `elreport.js` ve `autocircuit.js` belgeyi ayrı ayrı tarıyor. Tek bir model kurulmalı.
  - Eşpotansiyel saklanmamalı, türetilmeli.

#### KiCad eeschema CONNECTION_GRAPH + ERC — https://gitlab.com/kicad/code/kicad
- **Lisans:** GPL-2.0-or-later (`connection_graph.h` başlığından doğrulandı).
- **Kullanım:** C++ olduğu için kod değil, algoritma taşınır.
- **Algoritmalar:**
  - `eeschema/connection_graph.cpp`: `buildItemSubGraphs` → `resolveAllDrivers` → `processSubGraphs`.
  - `GetDriverPriority`: Net adını sürücü önceliğine göre belirler. Eşit öncelikte iki sürücü çakışma hatasıdır. **VoltCAD karşılığı:** Aynı linyeye iki farklı PANO/DEVRE etiketi bağlanırsa hata.
  - ERC: Pin tipi çatışma matrisi, şiddet ayarı (hata/uyarı/yok say) ve istisna listesi.
- **Ders:** Artımlı güncellemeyi KiCad bile tamamlayamadı. Yalnız elektrik nesneleri indekslenmeli ve 300 bin nesnelik dosyada performans testi yapılmalı.

#### pandapower — https://github.com/e2nIEE/pandapower
- **Lisans:** BSD-3-Clause (LICENSE dosyasından doğrulandı).
- **Kullanım:** Küçük graf fonksiyonları JS'e atıfla taşınabilir.
- **Alınacak:**
  - `pandapower/topology/create_graph.py`: `create_nxgraph`, açık anahtar kenarı keser.
  - `pandapower/topology/graph_searches.py`:
    - `unsupplied_buses`: Enerjisiz kalan baralar. **Etki analizinin özü.**
    - `elements_on_path`: Kaynaktan devreye yol.
    - `calc_distance_to_bus`.
  - `std_types`: Tip kataloğu modeli.
  - `shortcircuit/`: Gözlü ağ için IEC 60909.
- **Ders:** Pano/devre JSON'u bara-dal-anahtar-kaynak tablolarına genelleştirilmeli; tek topoloji katmanı kurulmalı.

#### FreeCAD BIM (Arch + BIM + NativeIFC)
- **Lisans:** FreeCAD ana lisansı LGPL. Dosya başlığı bu çalışmada **doğrulanmadı**.
- **Kullanım:** Yalnız fikir. ArchSchedule'ın sorgu → tablo modeli (COUNT ve METRAJ için), ArchSpace.
- **Serüven:** Paralel iki modül (Arch ve BIM) yıllarca kullanıcının kafasını karıştırdı. 1.0'da birleştirildi, NativeIFC hâlâ eksik.
- **Ders:** Aynı iş için iki paralel modül tutulmamalı. VoltCAD'deki küçük örnek: DEVRE ve AUTODEVRE'nin güç tablosunu farklı zamanlarda ezebilmesi.

### 3.7 Kapsanmayan alanlar için aday projeler

Bu projeler eleştirmen tarafından önerildi; aşağıdaki tablodaki lisansların hiçbiri bu çalışmada **doğrulanmadı**.

İlk taslaktaki listeden şu projeler sonradan alan raporlarında incelendi ve ilgili bölüme taşındı (lisansları orada, doğrulama durumuyla birlikte):
- 3.8'e: Potrace, OpenCV.js, CADmium (lisansı belirsiz çıktı).
- 3.9'a: three-gpu-pathtracer, three.js WebXR.
- 3.10'a: Rete.js, LiteGraph.js, Sverchok, Kiri:Moto, OpenCAMLib, FreeCAD CAM, CalculiX.
- 3.11'e: Yjs, Automerge, Excalidraw, tldraw, Kart, IfcDiff.

İki düzeltme: CalculiX ilk taslakta "GPL-2+" yazıyordu; dosya başlığına göre **GPL-2.0-only**. Kart "GPL" yazıyordu; doğrusu **GPL-2.0 + linking exception** ("or later" yok). İkisinden de kod kopyalanamaz.

| Alan | Proje | Beyan edilen lisans |
|---|---|---|
| AI / kod-CAD | Zoo (KittyCAD) Design Studio + KCL | MIT; motor sunucu tarafında |
| Görsel programlama | Dynamo | Apache-2.0 |
| CAM | CNCjs (gcode-parser dahil) | MIT |
| Nesting | Deepnest / SVGnest | Doğrulanmalı |
| FEA / CFD | Elmer | GPL/LGPL |
| FEA / CFD | OpenFOAM | GPL-3 |
| FEA / CFD | Gmsh | GPL-2+ istisnalı; WASM derlemesi var |
| Montaj / kinematik | OndselSolver | LGPL-2.1 |
| Montaj / kinematik | Rapier, MuJoCo | Apache-2.0 |
| Render | Blender Cycles | Apache-2.0; yalnız incelenir |
| Yorum → görev | BCF araçları (buildingSMART BCF 3.0 açık standart) | – |
| Çekirdek serüvenleri | BRL-CAD | LGPL/BSD |
| Çekirdek serüvenleri | OpenSCAD | GPL-2+ |
| Çekirdek serüvenleri | Truck | Apache/MIT |
| Çekirdek serüvenleri | Fornjot | 0BSD |
| PDM / sürüm | DocDoku | AGPL; yalnız incelenir |
| Nokta bulutu algoritmaları | CloudCompare | GPL-2+ |
| Hafif DXF ayrıştırıcı | dxf-parser | MIT |

### 3.8 Yapay zekâ, otomasyon ve API

#### FreeCAD Python konsolu ve makro kaydedici — https://github.com/FreeCAD/FreeCAD
- **Lisans:** LGPL-2.1-or-later. GitHub API "LGPL-2.1" diyor; "or later" ibaresi dosya başlıklarından. Rapor bu ibarenin ayrıca kontrol edilmesini önerdi.
- **Kullanım:** Yalnız incelenir (C++/Qt; fikir alınır).
- **Mimari:** C++ çekirdek (App: belge, özellik nesneleri, bağımlılık grafiği, recompute) + Qt Gui + ikisinin Python bağlamaları. GUI komutları belgeyi doğrudan C++ ile değiştirmez; Python metni üretip `Command::doCommand` ile çalıştırır.
- **Alınacak algoritmalar:**
  - `src/Gui/Command.cpp` `_doCommand` / `_runCommand` (~789–860): Metin önce `macroManager()->addLine(...)` ile kaydedilir, sonra çalıştırılır. Yani makro, kullanıcının yaptığı işin birebir betiğidir.
  - `src/Gui/Macro.h`: MacroFile (append, commit), MacroOutputOption (recordGui, guiAsComment), LineType {App, Gui, Cmt}. Görüntüyle ilgili satırlar yorum olarak yazılır; makro başsız (headless) da çalışır.
  - Python konsolunda aynı satırlar görünür; kullanıcı API'yi kayıttan öğrenir.
- **Serüven:**
  - 2002'den beri "Python first" ilerledi. Komutların metin olarak yürütülmesi kaydediciyi neredeyse bedavaya getirdi.
  - Addon Manager uzun süre ana ağaçtaydı, sonra ayrı depoya (FreeCAD/AddonManager) taşındı. `.gitmodules` kataloğundan JSON kataloğa geçiş planlandı. Önbellek 6 saatte bir yenileniyor; "resmî değildir" uyarısı ve kendi kendini güncelleme eklendi.
- **Ders:** Her komut kanonik ve yeniden oynatılabilir bir metin veya JSON işlem üretmeli. Bu tek yatırım makro kaydediciyi, ajan araçlarını, denetim izini ve çizim hafızasını birlikte besler. Eklenti kataloğu baştan JSON manifest olarak kurulmalı.

#### LibreCAD 2 eklenti arayüzü ve LibreCAD 3 — https://github.com/LibreCAD/LibreCAD
- **Lisans:** LibreCAD 2 deposu GPL-2.0 ilan ediyor (`document_interface.h` başlığı GPL-2.0-or-later). LibreCAD 3 modül bazlı karma lisans. 3.1'deki karar geçerli: **kod kopyalanmaz.**
- **Kullanım:** Yalnız incelenir.
- **Mimari:** Qt eklentisi (`qc_plugininterface.h`) + dar `Document_Interface` / `Plug_Entity` soyutlaması. Eklentiler iç RS_* sınıflarına değil bu arayüze bağlanır (addLine, addCircle, getSelect, getPoint, getData/updateData). LibreCAD 3: değişmez (immutable) varlıklar, Lua ve isteğe bağlı Python.
- **Fikir olarak alınacak:** `librecad/src/plugins/document_interface.h`: Varlık verisi `QHash<int,QVariant>` anahtar-değer sözlüğü olarak alınıp verilir. DXF grup kodlarına benzer, kararlı bir sözleşmedir; LISP'teki entget/entmod ile aynı fikir. Eklenti iç sınıflara dokunmadığı için API değişikliklerine dayanıklıdır.
- **Serüven:** LibreCAD 3 yeniden yazımı 2014'ten beri sürüyor ve LibreCAD 2'nin yerini hâlâ alamadı. Dar Document_Interface az özellikliydi ama kararlıydı.
- **Ders:** `ext-api.js`'teki `getHost()` iç nesneleri açıyor. Bunun yerine sürümlü ve dar bir "VoltCAD API v1" (entget/entmod benzeri saf veri) yayımlanmalı ve kademeli büyütülmeli.

#### blender-mcp — https://github.com/ahujasid/blender-mcp
- **Lisans:** MIT (LICENSE).
- **Kullanım:** Yalnız incelenir (desenler alınır).
- **Mimari:** İki süreç. Blender içinde `addon.py`, localhost:9876'da JSON/TCP soket sunucusu çalıştırır. `src/blender_mcp/server.py` MCP sunucusudur (stdio); Claude Desktop veya Cursor buna bağlanır. Araçlar: execute_blender_code, look (görüntü), get_scene_info (sıkıştırılmış sahne özeti), varlık arama ve içe aktarma.
- **Alınacak desenler:**
  - Kapsamlı ama sıkıştırılmış durum özeti aracı (get_scene_info): Model bağlam penceresini doldurmadan sahneyi anlar.
  - Görsel geri bildirim döngüsü (look).
  - Genel kod çalıştırma kaçış kapısı (execute_blender_code). **VoltCAD'de verilmemeli.**
- **Serüven:** README'nin kendi uyarısı: soket sunucusunda kimlik doğrulama yok ve execute_blender_code keyfî Python çalıştırıyor. SAFE_MODE sonradan eklendi ve varsayılanda kapalı. PyPI paket adı değişti. İndirmeler ana iş parçacığını donduruyor.
- **Ders:** Ajana keyfî kod çalıştırma verilmemeli; tipli ve dar araçlar (seç, değiştir, önizle) verilmeli. Kod gerekirse yalnız korumalı LISP'e gitmeli. Uzun işler arayüzü bloklamamalı; yerel sunucu belirteçle (token) korunmalı.

#### freecad-mcp (neka-nat) — https://github.com/neka-nat/freecad-mcp
- **Lisans:** MIT (LICENSE).
- **Kullanım:** Yalnız incelenir.
- **Mimari:** FreeCAD içinde araç çubuğundan başlatılan bir RPC sunucusu (`addon/FreeCADMCP`) + MCP sunucusu (`src/freecad_mcp`). `docs/tools.md` araçları: create_document, create/edit/delete_object, get_objects, get_view, execute_code (+ async/headless), insert_part_from_library, get_parts_list, run_fem_analysis.
- **Alınacak desenler:**
  - Her değiştirici aracın isteğe bağlı `include_screenshot` döndürmesi (varsayılan açık). Eylem ve görsel doğrulama aynı turda gelir.
  - `--only-text-feedback` bayrağı: jeton tasarrufu.
  - Ağır hesaplar için ayrı başsız süreç ve iş kimliğiyle asenkron çalışma.
- **Serüven:** Asenkron, başsız ve durum araçları sonradan eklendi; başlangıçtaki eşzamanlı execute_code uzun işlerde arayüzü kilitliyordu.
- **Ders:** Ajan araçları baştan "nesne CRUD + görüntü + uzun iş için iş kimliği" biçiminde tasarlanmalı. Tesisat denetimi ve rapor gibi işler web worker'a alınmalı (`parser.worker.js` deseni zaten var).

#### Anthropic TypeScript SDK ve MCP TypeScript SDK — https://github.com/anthropics/anthropic-sdk-typescript
- **Lisans:** Anthropic SDK Apache-2.0 (LICENSE doğrulandı). modelcontextprotocol/typescript-sdk MIT'ten Apache-2.0'a geçiş sürecinde (yeni katkılar Apache-2.0, eskiler MIT). İkisi de GPL-3 ile uyumlu.
- **Kullanım:** Bağımlılık olarak.
- **Mimari:** Messages API'ye `tools` dizisi verilir (name, description, input_schema/JSON Schema). Model `tool_use` blokları döndürür; uygulama aracı çalıştırıp `tool_result` ile sürdürür (ajan döngüsü). MCP aynı araçları dış istemcilere (Claude Desktop, Claude Code) stdio veya HTTP üzerinden açan protokoldür.
- **Alınacak akış:**
  1. Kullanıcı isteği → model araç çağrısı (ör. `find_entities{filter}`) → sonuç.
  2. Model plan yapar → `apply_changes{dry_run:true}` → farkın önizlemesi.
  3. Kullanıcı onayı → tek geri alma adımıyla uygulama.
  - Sabit sistem istemi ve araç tanımları için istem önbelleği (prompt caching). Çıktılar JSON Schema ile doğrulanır.
- **Ders:** Dar ve doğrulanabilir araçlar; değişiklikler önce önizlenmeli. API anahtarı renderer'da tutulmamalı: Electron ana sürecinde `safeStorage` ile saklanmalı, preload üzerinden dar bir IPC açılmalı. Web sürümünde kullanıcı kendi anahtarını girmeli ya da bir arka uç vekili kullanılmalı.

#### Potrace ve JS portu (kilobtye/potrace) — https://github.com/kilobtye/potrace
- **Lisans:** Orijinal Potrace (Peter Selinger) GPL-2.0-or-later. JS portu: GitHub spdx GPL-2.0, dosya başlığında sürümsüz "Licensed under the GPL". Kaynağı "or later" olduğundan GPL-3 ile birleştirme genelde mümkün; ancak port yazarından teyit alınmalı **(doğrulanmadı)**.
- **Kullanım:** Teyitten sonra atıfla taşınabilir.
- **Mimari:** İkili bitmap → yol çıkarma (bm_to_pathlist) → optimal çokgen (calc_lon, bestpolygon) → köşe/eğri kararı (adjust_vertices, smooth: alphamax) → Bézier birleştirme (opticurve). Çıktı SVG yolu.
- **Alınacak algoritmalar (`potrace.js`):**
  - `bmToPathlist`: Sınırları "turn policy" ile izleme.
  - `processPath` → `calcSums` / `calcLon` / `bestPolygon`: Dinamik programlamayla en az kenarlı çokgen.
  - `adjustVertices`, `smooth(alphamax)`, `optiCurve(opttolerance)`.
  - Sonuç VoltCAD'de LWPOLYLINE (bulge) veya SPLINE olarak yazılabilir.
- **Serüven:** Logo ve el yazısı gibi kalın siyah-beyaz şekiller için tasarlandı. CAD taramalarında ince çizginin iki kenarını ayrı izler, yani çizgi değil dış hat üretir. Merkez çizgi için inceltme gerekir; AutoTrace'in (GPL-2.0) centerline modu bu yüzden var.
- **Ders:** Potrace yalnız sembol ve dolgu için kullanılmalı; çizgiler için ayrı bir merkez çizgi hattı kurulmalı.

#### VTracer (visioncortex) — https://github.com/visioncortex/vtracer
- **Lisans:** MIT (LICENSE, 2024).
- **Kullanım:** Bağımlılık olarak (WASM paketi `@visioncortex/vtracer`).
- **Mimari:** Rust çekirdek. Renk kümeleme (hiyerarşik, cutout veya stacked), ardından yol izleme ve uydurma: pixel, polygon veya spline modu; corner_threshold, length_threshold, splice_threshold ayarları.
- **Alınacak:** README'ye göre Potrace'in pahalı optimal çokgen aramasını atlayan doğrusal bir boru hattı kullanıyor ve renkli görüntüleri işleyebiliyor. `polygon` modu doğrudan LWPOLYLINE üretmeye uygun.
- **Serüven:** Potrace'e hız ve renk desteği için alternatif olarak yazıldı.
- **Ders:** MIT lisansı ve WASM teslimatı Electron ve web için ideal. Potrace'ten kod taşımak yerine bağımlılık eklemek bakım yükünü azaltır.

#### OpenCV.js — https://github.com/opencv/opencv
- **Lisans:** Apache-2.0 (OpenCV 4.5+).
- **Kullanım:** Bağımlılık olarak (yaklaşık 8–10 MB WASM). ximgproc `thinning` contrib modülündedir ve özel derleme ister.
- **Alınacak boru hattı (tarama → CAD):**
  1. `adaptiveThreshold` + eğiklik düzeltme (minAreaRect veya Hough açı histogramı).
  2. Morfolojik açma ile yatay/dikey çizgi ayrıştırma.
  3. Zhang-Suen inceltme + `HoughLinesP` / LSD ile segmentler; ardından birleştirme ve snap (VoltCAD'in OVERKILL ve JOIN mantığı yeniden kullanılır).
  4. `findContours` ile kapalı bölgeler (odalar).
  5. `matchTemplate` veya ORB ile sembol tanıma (36 elektrik sembolü için şablon kütüphanesi).
  6. Metin için Tesseract.js (Apache-2.0).
- **Serüven:** Klasik görüntü işleme temiz ve ölçekli taramalarda iyi çalışıyor; el eskizinde ve gürültülü fotoğrafta kırılgan. Akademik kat planı tanıma projelerinin hepsi sonunda derin öğrenmeye geçti.
- **Ders:** Önce kullanıcı onaylı, yarı otomatik bir "izleme asistanı" sunulmalı; tam otomatik dönüşüm vaat edilmemeli.

#### CubiCasa5K ve FloorplanTransformation — https://github.com/CubiCasa/CubiCasa5k
- **Lisans:** CubiCasa5K **CC BY-NC 4.0** (LICENSE doğrulandı; ticari kullanım yasak). art-programmer/FloorplanTransformation MIT (GitHub API).
- **Kullanım:** Yalnız incelenir.
- **Mimari:**
  - CubiCasa5K: PyTorch çok görevli CNN (hourglass tabanlı); oda/ikon segmentasyonu ve köşe (junction) ısı haritaları. Veri seti 5000 SVG etiketli kat planı.
  - FloorplanTransformation (Liu vd., ICCV 2017 "Raster-to-Vector"): CNN ile junction tespiti, ardından tamsayı programlama ile tutarlı duvar grafiği.
- **Fikir:** Piksel tahmini + geometrik kısıtlarla global optimizasyon (duvarlar Manhattan, kapılar duvar üstünde, odalar kapalı). VoltCAD uyarlaması: küçük bir ONNX sembol modeli (onnxruntime-web, MIT) + kısıt tabanlı temizlik (prizin duvara yapışması, armatürün tavan ızgarasına oturması).
- **Serüven:** Akademik modeller eğitildikleri plan stiline (Fin emlak planları) genelleniyor; farklı çizim standartlarında başarı keskin düşüyor.
- **Ders:** Veri seti ve model lisansı koddan daha kritik. VoltCAD kendi etiketli elektrik sembolü veri setini kendi DXF'lerinden sentetik olarak üretmeli.

#### CAD-Recode, Text2CAD, CADmium — https://github.com/filaPro/cad-recode
- **Lisans:** CAD-Recode **CC BY-NC 4.0** (doğrulandı). Text2CAD **CC BY-NC-SA 4.0** "Community License" (doğrulandı). CADmium (chandar-lab/cadmium): depoda LICENSE dosyası bulunamadı, **lisans belirsiz**.
- **Kullanım:** Yalnız incelenir.
- **Mimari (rapora göre):**
  - CAD-Recode: Qwen2-1.5B + nokta bulutu projeksiyon katmanı; çıktı CadQuery Python kodu. 1M sentetik veriyle eğitilmiş (ICCV 2025).
  - Text2CAD: metin → DeepCAD komut dizisi (transformer).
  - CADmium: Qwen2.5-Coder-14B ince ayarı, JSON tabanlı CAD dizisi, 170 bin model (TMLR 2026).
- **Fikir:** CAD'i dil modelinin iyi bildiği bir kod/JSON temsiline çevirmek; geometrik doğrulamayı (yürütülebilirlik, IoU, Chamfer mesafesi) filtre olarak kullanmak. VoltCAD karşılığı: Ajanın çıktısı serbest metin değil, şemaya uyan JSON işlem listesi (veya korumalı LISP) olmalı ve uygulamadan önce doğrulanmalı.
- **Serüven:** Araştırma DeepCAD komut dizilerinden (2021) genel amaçlı kod üreten LLM'lere kaydı. Tamamı 3B mekanik parça içindir; elektrik tesisatı için veri seti yok.
- **Ders:** Model eğitmek yerine genel LLM + iyi tanımlanmış araç şeması + doğrulayıcı en gerçekçi yol.

### 3.9 Görselleştirme, render, performans, platform

#### three.js examples/jsm — https://github.com/mrdoob/three.js
- **Lisans:** MIT. VoltCAD zaten bağımlılık olarak kullanıyor.
- **Kullanım:** Bağımlılık olarak.
- **Mimari:** Sahne grafiği (Object3D) + BufferGeometry/Material + Renderer. İki renderer var: WebGLRenderer ve `three/webgpu` WebGPURenderer (TSL düğüm tabanlı shader dili; WebGL2'ye düşebilir). Eklentiler `examples/jsm` altında ES modülleri; `view3d.js` OrbitControls'ü zaten buradan alıyor.
- **Alınacak dosyalar:**
  - `examples/jsm/helpers/ViewHelper.js`: Köşede eksen gizmosu, tıklamada slerp ile kamera animasyonu. ViewCube'un hazır temeli.
  - `controls/PointerLockControls.js` (walk), `controls/FlyControls.js`.
  - `exporters/GLTFExporter.js`, `STLExporter.js`, `OBJExporter.js`: Harici render, 3B baskı ve BIM paylaşımına köprü.
  - `loaders/IESLoader.js` + IESSpotLight (WebGPU tarafı): Fotometrik spot.
  - `environments/RoomEnvironment.js` + PMREMGenerator: PBR "Realistic" stil için ışık ortamı.
  - `webxr/VRButton.js` + `renderer.xr.enabled`.
  - `lines/LineSegments2.js`: Ekran uzayında kalın çizgi.
  - InstancedMesh / BatchedMesh: Çok sayıda blok kopyası tek draw call.
- **Serüven:** Aylık sürüm verir ve API'yi geriye dönük kırar: Geometry sınıfı r125'te kaldırıldı; r155'te fiziksel ışık birimleri geldi; şimdi WebGLRenderer → WebGPURenderer + TSL geçişi sürüyor.
- **Ders:** VoltCAD three'yi `^0.187.0` açık aralığında tutuyor. Sürüm tam sabitlenmeli ve three kullanımı tek adaptör katmanında (`view3d.js`, gelecekteki `renderer-gl.js`) toplanmalı.

#### dxf-viewer (vagran) — GPU 2B çizim ayrıntıları (genel bilgi 3.1'de)
- **Lisans:** MPL-2.0. Görselleştirme raporu dosya düzeyinde atıfla taşımayı öneriyor (MPL başlığı korunarak; bkz. Bölüm 6 madde 7).
- **Mimari:** `DxfFetcher.js` → `parser/` (dxf-parser çatalı) → `DxfWorker.js` (ayrıştırma ve sahne hazırlığı worker'da) → `DxfScene.js` → `DxfViewer.js`. Yardımcılar: `DynamicBuffer.js`, `RBTree.js`, `BatchingKey.js`, `MaterialKey.js`, `TextRenderer.js` (TTF glifleri üçgen mesh olarak).
- **Alınacak algoritmalar (`src/DxfScene.js`):**
  - BatchingKey(layer, blockName, geometryType, color, lineType) → RBTree'de toplu iş. Her anahtar bir draw call. Katman anahtarda olduğu için katman bazında gizle/göster ucuz.
  - Blok örnekleme: Batch'e yalnız dönüşüm matrisi itilir (GPU instancing). 1024 köşenin altındaki bloklar düzleştirilir (`BLOCK_FLATTENING_VERTICES_THRESHOLD`). İç içe INSERT her zaman düzleştirilir.
  - "origin" noktası: Koordinatlar sahne merkezine göre yerelleştirilir; büyük UTM koordinatlarında float32 titremesi önlenir.
  - `INDEXED_CHUNK_SIZE = 0x10000`: 16 bit indeksli parçalar.
  - Worker'da üretilen tamponlar Transferable olarak aktarılır.
- **Serüven:** Tek kişilik proje. README'deki eksikler: çizgi tipi yok, kalın/değişken genişlikli çizgi yok, paper space yok, dolu/gradyan tarama eksik, 1 GB üstü dosya yok.
- **Ders:** GPU yolu hızı aldı ama CAD sadakatinden vazgeçti. VoltCAD'in Canvas2D renderer'ı referans olarak kalmalı; GPU yolu onun yanında "hız modu" olmalı. Piksel karşılaştırma testleri (`tools/perf-pixdiff.py`) referansa göre yapılmalı.

#### mlightcad cad-viewer — render ayrıntıları (genel bilgi 3.1'de)
- **Lisans:** Çekirdek MIT; `@mlightcad/libredwg-converter` GPL-3.0 (opsiyonel). README, `PROPRIETARY-PARSER.md` ile kapalı kaynak bir DWG ayrıştırıcıdan söz ediyor.
- **Alınacak (README'ye göre):** Aynı malzemeli öğeleri birleştirme, tekrar eden geometri için instancing, malzeme önbelleği, **çizgi tipi ve tarama desenleri için GPU shader malzemeleri** (dxf-viewer'ın yapmadığı kısım), sunucuda bir kez ayrıştırıp hazır sahne gönderme. `packages/` altındaki three-renderer ve linetype shader dosyaları **(dosya düzeyinde doğrulanmadı)**.
- **Serüven:** GPL'li dönüştürücüyü MIT çekirdeğe bulaşmasın diye opsiyonel pakete ayırdılar. LibreDWG yolunun çok büyük dosyalarda bellek yetmezliğine düşebileceğini belgeleyip ticari ayrıştırıcıya yöneldiler.
- **Ders:** VoltCAD'de açılışın ≈18 sn'si ayrıştırmada (`perf.md`: `dwg_read_data` ≈8 sn + convert ≈10 sn). En büyük kazanç: libredwg "convert" JSON nesne ağacından kaçınıp doğrudan tipli dizilere dönüştürmek ve bunu worker'da tutmak.

#### three-gpu-pathtracer + three-mesh-bvh — https://github.com/gkjohnson/three-gpu-pathtracer
- **Lisans:** MIT (README rozeti). three-mesh-bvh MIT olarak biliniyor; LICENSE dosyası bu çalışmada açılmadı **(doğrulanmadı)**.
- **Kullanım:** Bağımlılık olarak; tembel yüklenen, sürümü tam sabitlenmiş eklenti içinde.
- **Mimari:** three-mesh-bvh ile sahne BVH'si GPU'ya doku/tampon olarak yüklenir; ilerlemeli yol izleme her karede bir örnek ekler. Güncel API `WebGPUPathTracer(WebGPURenderer).setScene(scene, camera)` + `renderSample()`. Yalnız MeshStandardMaterial ve MeshPhysicalMaterial desteklenir.
- **Alınacak:**
  - `src/webgpu/API.md`; BlurredEnvMapGenerator (yakınsamayı hızlandırır); MIS ile nokta/spot/yönlü ışık.
  - three-mesh-bvh: MeshBVH, acceleratedRaycast, shapecast. `model3d.js pickVertex` şu an tüm köşeleri tarıyor; BVH ile yakalama O(log n)'e iner ve eksik kenar ortası/kesişim yakalaması eklenebilir.
- **Serüven (CHANGELOG'a göre):**
  - 0.0.1 (2022-04) ilk sürüm.
  - 0.0.21 (2024-04-29) WebGLPathTracer eklendi; eski PathTracingRenderer kaldırıldı.
  - 0.0.25 (2026-09-28) WebGPUPathTracer eklendi; WebGLPathTracer kullanımdan kaldırıldı.
  - Yayımlanmamış sürümde tüm WebGL sınıfları kaldırılıyor. README: WebGPU yolu henüz kararlı değil, three-mesh-bvh sürümü kilitlenmeli.
- **Ders:** Dört yılda üç API kuşağı. Render, opsiyonel ve tembel yüklenen bir eklenti (`src/ext/render.js`) olmalı; çekirdek 3B görüntüleyici ona bağlanmamalı.

#### xeokit-sdk — https://github.com/xeokit/xeokit-sdk
- **Lisans:** **AGPL-3.0** (Creoox AG'den ticari lisans alternatifi). **Kod kopyalanamaz; yalnız incelenir.**
- **Mimari:** Kendi WebGL motoru (three.js değil). SceneModel (`src/viewer/scene/model/SceneModel.js`) geometriyi iki temsilde tutar: VBO toplu katmanlar (batching/instancing) veya DTX (Data Textures: geometri ve öznitelikler GPU dokularında). XKT ön dönüştürülmüş sıkıştırılmış ikili biçim.
- **Fikir olarak alınacak:**
  - RTC (relative-to-center): Büyük koordinatları çift hassasiyetli merkez + float32 ofset olarak tutmak. dxf-viewer'ın origin fikrinin döşeme bazlı genelleştirilmiş hali.
  - DTX: Nesne renk/görünürlük/seçim bayraklarını dokuda tutmak; milyonlarca nesnede tek tek VBO güncellemesi yerine tek doku yazımı.
  - GPU tabanlı köşe/kenar yakalama (v2.4).
  - Kaynak: xeokit.io blog yazıları (veri dokularıyla kompakt model; performans ve bellek ödünleşimleri).
- **Serüven:** DTX v2.4'te opsiyonel geldi; varsayılan hâlâ VBO. Blog ölçümlerinde DTX yalnız GPU belleğinde üstün. Issue #1304: DTX çizgi ilkellerini desteklemiyordu (çizgi ağırlıklı CAD için kritik). ES5/UMD derlemeleri bakım yükü nedeniyle kaldırıldı.
- **Ders:** "Tek sihirli temsil" yok. VoltCAD 2B çizimleri çizgi ağırlıklı olduğundan önce basit VBO batching + instancing yapılmalı; DTX benzeri "nesne durum dokusu" yalnız seçim/vurgu için eklenmeli.

#### That Open Engine — Fragments — https://github.com/ThatOpen/engine_fragment
- **Lisans:** MIT (LICENSE.md).
- **Kullanım:** Yalnız incelenir (BIM odaklı; doğrudan bağımlılık önerilmez).
- **Mimari:** BIM odaklı açık `.frag` biçimi; FlatBuffers şeması `packages/fragments/flatbuffers/index.fbs`; milyonlarca öğe hedefli three.js görüntüleyici; IfcImporter hem ön hem arka uçta çalışır.
- **Fikir:** Sıfır kopya okunabilen ikili biçim (ayrıştırma maliyeti yok). `.vcad` için JSON yerine ikili önbellek fikri. Fragments 2'nin worker tabanlı yükleme ve döşeme LOD ayrıntıları kaynaktan **doğrulanamadı**.
- **Serüven:** Fragments 1 InstancedMesh tabanlıydı; 2.x ile FlatBuffers tabanlı yeni biçim ve motor geldi (CHANGELOG; ayrıntı **doğrulanmadı**).
- **Ders:** "Model biçimi = render biçimi" kararı erken verilmeli. VoltCAD'de `doc.items` (JS nesneleri, 443 MB yığın) render için ayrı, düz tipli dizi önbelleğine dönüştürülmeli.

#### LibreCAD ve FreeCAD (masaüstü görselleştirme referansları)
- **Lisans:** LibreCAD GPL-2.0 (dosya bazında "or later" değişken; bkz. 3.1), FreeCAD LGPL-2.1+. Yalnız incelenir.
- **Mimari:** LibreCAD: Qt QPainter tabanlı RS_GraphicView/RS_Painter, nesne başına sanal `draw()`; VoltCAD `renderer.js`'in CPU yaklaşımına benzer. FreeCAD: Coin3D (Open Inventor) sahne grafiği + OCCT; görselleştirme ViewProvider sınıflarında.
- **Fikir:** Görünür alan dışındaki nesneleri sınır kutusuyla eleme; sürüklemede ayrı önizleme katmanı (VoltCAD'in önbellek tuvaline benzer); ViewProvider ile model/görünüm ayrımı.
- **Serüven:** LibreCAD yıllarca QPainter'da kaldı; büyük DWG'lerde yavaşlık ve OpenGL'e geçiş tartışmaları sonuçsuz kaldı. FreeCAD'de Coin3D'nin eski OpenGL 1.x sabit boru hattına bağlılığı uzun süreli teknik borç oldu.
- **Ders:** Renderer bir arayüz arkasına (`draw(prims, view)`) konmalı ve arka uçlar değiştirilebilir olmalı. Bu, sonradan büyük yeniden yazımı önler.

### 3.10 Üretim ve simülasyon

#### Kiri:Moto (GridSpace grid-apps) — https://github.com/GridSpace/grid-apps
- **Lisans:** Kök `license.md` MIT (Copyright 2014-2018 Stewart Allen); GitHub API de MIT. **Çelişki:** Kaynak dosya başlıkları "Copyright Stewart Allen -- All Rights Reserved" diyor (ör. `src/kiri/mode/cam/work/op-pocket.js`, `src/ext/clip2.esm.js`). Depo düzeyinde MIT geçerli sayılabilir, ama kod taşımadan önce yazardan teyit alınmalı.
- **Kullanım:** Teyit gelene kadar yalnız incelenir.
- **Mimari:** Saf tarayıcı JS + Electron, yani VoltCAD ile aynı yığın.
  - Modlar: `src/kiri/mode/{fdm,sla,cam,laser}`.
  - CAM üç katmanlı: `app/` (arayüz; cl-tab, cl-hole, cl-stock araçları), `core/` (`op.js` temel CamOp sınıfı, `tool.js` takım geometrisi), `work/` (Web Worker'da çalışan işlemler: op-area, op-contour, op-drill, op-helical, op-outline, op-pocket, op-rough, op-trace, op-lathe, op-gcode, export.js).
  - Geometri: `src/geo/{polygon,polygons,slicer,paths}.js`; Clipper JS `src/ext/clip2.js`; WASM `src/wasm/kiri-geo.cpp` (Clipper C++), `manifold.wasm` (boolean).
  - Her işlem iki aşamalı: `slice()` (yol üret) → `prepare()` (sırala, bağla, G-code).
- **Alınacak (fikir):**
  - `work/op-area.js`: Ardışık içe öteleme; stok "shadow" ile çıkarma; tab kesme (`cutTabs`); `setWinding` ile tırmanma/konvansiyonel yön. `op-pocket.js` yalnız OpArea sarmalayıcısı.
  - `src/geo/polygons.js`: nest, fromClipperTree, toClipper, offset.
  - `work/topo3.js`, `topo4.js`, `slicer-topo.js`: 3B yüzey ve 4. eksen.
  - `work/op-gcode.js`, `export.js`: G2/G3 yay çıktısı.
  - Ağır işi Worker + WASM'e itme deseni (`src/geo/wasm.js`).
- **Serüven (GitHub releases, rapora göre):**
  - ~2014'te tek kişilik proje olarak başladı.
  - 4.2.2 (2025-07): Topluluk katkısıyla G2/G3 yay çıktısı.
  - 4.5.0 (2025-12): Çarpışma denetimi için CNC yol yönlendirme motoru tamamen yeniden yazıldı; roughing/outline/trace tek "Area" işleminde birleşti.
  - 4.6–4.7 (2026): Döngü işlemleri, SLA, DXF içe aktarma.
- **Ders:**
  - Ayrı işlem türleri zamanla tek parametrik "alan" işlemine birleşti. VoltCAD baştan tek "profil işlemi + seçenekler" modeli kurmalı.
  - Yol planlama ve çarpışma asıl zor kısım ve yeniden yazıma yol açtı. Baştan "güvenli hareket sınırı" kavramı konmalı.
  - Tek geliştirici ve belge eksikliği (bus faktörü).
  - Clipper1 JS'ten WASM'e taşındı; performans için baştan WASM seçilmeli.

#### jscut — https://github.com/tbfleming/jscut
- **Lisans:** GPL-3.0-or-later (dosya başlıkları, ör. `js/Cam.js`, `cpp/hspocket.cpp`). VoltCAD ile tam uyumlu.
- **Kullanım:** Atıfla taşınabilir.
- **Mimari:** SVG girdili, tarayıcıda 2.5B CAM. `js/Cam.js` (işlemler), `js/path.js` (Clipper sarmalayıcı), knockout.js ViewModel'leri, `cpp/` (Emscripten: `hspocket.cpp` yüksek hızlı cep, `vEngrave.cpp` V-oyma, `separateTabs.cpp`; boost::polygon).
- **Alınacak algoritmalar (`js/Cam.js`, ~500 satır):**
  - `pocket()`: −D/2 ile ilk öteleme, sonra −D·(1−overlap) adımlarla boşalana kadar içe öteleme.
  - `mergePaths(bounds, paths)`: En yakın komşu ile yolları birleştirir; birleştirme segmenti sınırı kesmiyorsa (`crosses()`) takımı kaldırmadan devam eder. Geri çekilme (retract) sayısı azalır.
  - `outline()`: İç/dış genişlikli profil. `vPocket()`: V uç açısına göre derinlik.
  - `separateTabs()`: Tab bölgelerinde Z yükseltme.
  - `getGcode()`: Z kademeli derinlik geçişleri, ölçek ve birim dönüşümü.
- **Serüven:** 2014'te Todd Fleming yazdı. Son push 2023; fiilen terk edilmiş. Yazar sonra LaserWeb/CNCWeb topluluğuna katıldı (LaserWeb4 AGPL ile yeniden yazıldı, o da yavaşladı).
- **Ders:** Küçük ve odaklı bir SVG/DXF → G-code akışı 10 yıl çalışır kaldı; asıl bakım yükü UI çatısı (knockout) eskiyince geldi. Algoritma UI'dan bağımsız saf modül (`src/cam/*.js`) olarak tutulmalı ve `node --test` ile test edilmeli.

#### OpenCAMLib (ocl) — https://github.com/aewallin/opencamlib
- **Lisans:** LGPL-2.1 (COPYING). README'ye göre Ağustos 2018'den beri LGPL, öncesi GPL. GPL-3 projeye dahil edilebilir.
- **Kullanım:** Bağımlılık olarak (Emscripten paketi, worker'da).
- **Mimari:** C++ çekirdek; Python, Node.js ve tarayıcı (Emscripten) bağlamaları. Modüller: `src/cutters` (CylCutter, BallCutter, BullCutter, ConeCutter, CompositeCutter), `src/dropcutter`, `src/algo` (waterline, adaptivewaterline, fiberpushcutter, batchpushcutter, weave/smart_weave, zigzag, tsp). Girdi STL üçgen kümesi + KD-ağacı.
- **Algoritmalar:**
  - Drop-cutter: Takım (x, y)'de modele değene kadar indirilir. Her takım şekli için üçgenin köşe/kenar/yüz temas testleri (`src/cutters/*.cpp`).
  - Push-cutter + Weave: Sabit Z'de x ve y "fiber"leri boyunca takım itilip kesişim aralıkları bulunur (`src/algo/fiber.cpp`, `interval.cpp`). Fiber ağı düzlemsel grafa çevrilip waterline konturları çıkarılır (`waterline.cpp`, `smart_weave.cpp`).
  - Adaptive waterline / pathdropcutter: Eğriliği yüksek yerde örneklemeyi sıklaştırma.
- **Serüven:** 2010–2011'de Anders Wallin'in blog tabanlı araştırma projesi. Python bağlamaları uzun süre derleme sorunu yaşattı. 2018'deki GPL → LGPL değişikliği FreeCAD gibi LGPL projeler kullanabilsin diye yapıldı. Son yıllarda npm/Emscripten paketleri eklendi.
- **Ders:** 3B CAM çekirdeği küçük ama sayısal olarak hassas; yeniden yazılmamalı, WASM paketi kullanılmalı. Lisansı erken netleştirmek benimsenmeyi belirliyor.

#### FreeCAD CAM (eski adı Path) ve libarea/Adaptive — https://github.com/FreeCAD/FreeCAD/tree/main/src/Mod/CAM
- **Lisans:** LGPL-2.1-or-later. `src/Mod/CAM/libarea/Adaptive.cpp` SPDX başlığı LGPL-2.1-or-later (Copyright 2018 Kresimir Tusek). GPL-3 ile uyumlu, atıfla taşınabilir.
- **Mimari:** Python işlem nesneleri (`Path/Op/Pocket.py`, `Profile.py`, `Adaptive.py`, `Drilling.py`, `Helix.py`, `Surface.py`, `Waterline.py`) + Dressup'lar (`Path/Dressup/Tags.py` tablar, `DogboneII.py` iç köşe dogbone, `Boundary.py`) + post-processor betikleri (`Path/Post/scripts/grbl_post.py`, `linuxcnc_post.py`). Zincir: Job → Tool Controller → Operations → Dressups → Postprocessor. C++ libarea (Clipper tabanlı); 3B işlemler için OpenCAMLib.
- **Alınacak algoritmalar:**
  - Adaptive (trochoidal, sabit kesme yükü) temizleme: `Adaptive2d::Execute`; `CalcCutArea` (her adımda takımın kestiği alanı hesaplayıp yönü ikiye bölmeyle ayarlama); `FindEntryPoint` + `checkHelixFit` (ikili aramayla en büyük helis yarıçapı); `ApplyStockToLeave`; ClearedArea takibi.
  - Dressup kavramı: İşlemi bozmadan sonradan tab/dogbone/sınır ekleme.
  - Post-processor deseni: Makineden bağımsız ara komut listesi → makineye özgü G-code lehçesi.
- **Serüven:**
  - Path workbench 2014'ten beri (Yorik, sliptonic ve topluluk).
  - 2018'de Adaptive eklendi; 2020 civarı Surface/Waterline OCL ile geldi; 0.21'de modül düzeni yenilendi.
  - 2024-02-28 "move Path to CAM" commit'i ile yeniden adlandırıldı (1.0, Kasım 2024).
  - 2026-08'de libarea Clipper1 → Clipper2 göçü (rapor).
- **Ders:**
  - Post-processor'ı çekirdekten ayırmak çok makine desteğini mümkün kıldı. VoltCAD'de G-code lehçesi eklenti olmalı.
  - Eski Clipper1'e bağlılık 8 yıl sonra büyük göç gerektirdi. Baştan Clipper2 seçilmeli.
  - Dressup modeli sonradan özellik eklemeyi kolaylaştırdı.

#### FreeCAD SheetMetal — https://github.com/shaise/FreeCAD_SheetMetal
- **Lisans:** LGPL-2.1 (GitHub spdx); `SheetMetalNewUnfolder.py` başlığı "LGPL version 2 or later". GPL-3 ile uyumlu, atıfla taşınabilir.
- **Mimari:** Python + OCCT B-rep. Eski açınım `SheetMetalUnfolder.py` (yüz ağacı yürüyüşü). Yeni açınım `SheetMetalNewUnfolder.py` (2025-01-05, NetworkX ile teğet yüz grafı). K-faktör tablosu `SheetMetalKfactor.py`; testler `SMTests/testKfactor.py`.
- **Alınacak algoritmalar (`SheetMetalNewUnfolder.py`):**
  - `build_graph_of_tangent_faces()`: Kök yüzden yayılan ağaç; her silindirik yüz için `unroll_cylinder()`.
  - `BendAllowanceCalculator.get_bend_allowance` = (r + K·t)·θ.
  - `get_k_factor`: r/t oranına göre K tablosunda doğrusal interpolasyon. `_convert_to_ansi_kfactor`: DIN K = ANSI K / 2.
  - `EstimateThickness.from_normal_edges`: Kalınlığı en sık kenar uzunluğundan kestirme.
  - Açıkça adlandırılmış toleranslar (eps, eps_angular, fuzz=1e-3, spline2arc_tol=0.1) ve Edge2DCleanup.
- **Serüven:** 2015'ten beri Shai Seger. Eski açınım karmaşık parçalarda başarısız olduğu için 2025'te graf tabanlı yeni backend yazıldı; eskisi korunuyor.
- **Ders:** Açınım "yüz/bükme grafı + bükme payı formülü" olarak modellenmeli; toleranslar adlandırılmalı. VoltCAD'de 3B katı olmadığından aynı formül 2B bükme profiline (bara, pano kapağı) uygulanmalı.

#### FreeCAD FEM + CalculiX — https://github.com/Dhondtguido/CalculiX
- **Lisans:** CalculiX **GPL-2.0-only** (`src/CalculiX.c`: "version 2", "or later" yok). FreeCAD FEM LGPL-2.1+.
- **Kullanım:** Yalnız incelenir. CalculiX GPL-3 VoltCAD'e WASM olarak gömülemez veya bağlanamaz; yalnız ayrı program olarak (Electron'da `child_process`) çağrılabilir.
- **Mimari:** Analiz nesnesi → ağ (Gmsh/Netgen) → `femsolver/calculix/writer.py` ile Abaqus benzeri `.inp` → `ccx` harici süreç → `feminout/importCcxFrdResults.py` ile `.frd` okuma → sonuç görselleştirme. Süreç yönetimi `femtools/ccxtools.py`.
- **Alınacak (biçim bilgisi):** `*NODE`, `*ELEMENT`, `*MATERIAL`, `*STATIC` / `*HEAT TRANSFER`, `*BOUNDARY`, `*CLOAD` / `*DFLUX`; C3D10 tetrahedronlarla ısıl + yapısal analiz; `.frd` sonuç ayrıştırma.
- **Serüven:** FreeCAD FEM ~2013'te başladı; çözücü çerçevesi sonradan yeniden yazıldı. Çözücü hep harici ikili (ccx, Elmer, Z88) olarak çağrıldı. Bakımlı, kamuya açık bir CalculiX WASM portu bulunamadı.
- **Ders:** FEA, kullanıcının kurduğu çözücüyü çağıran bir köprüyle yapılmalı; web sürümünde devre dışı kalmalı.

#### FEAScript (feascript-core) — https://github.com/feascript/feascript-core
- **Lisans:** MIT (GitHub spdx).
- **Kullanım:** Bağımlılık olarak.
- **Mimari:** Saf JavaScript sonlu eleman kütüphanesi (tarayıcı + Node). 1B/2B ısı iletimi ve basit akış problemleri; kendi ağ üreticisi ve Gmsh `.msh` okuyucusu.
- **Algoritmalar:** Galerkin FEM, eleman matrisi montajı, Dirichlet/Neumann/konveksiyon sınır koşulları, doğrudan/yinelemeli çözücü. VoltCAD için: 2B bara kesiti veya pano duvarı ısı iletimi.
- **Serüven:** Genç ve küçük bir proje (73 yıldız). Yazar, genel FEA kütüphanelerinin WASM'a tam derlenmesinin henüz başarılmadığını belirtmiş.
- **Ders:** Tarayıcıda "gerçek" genel FEA yerine probleme özgü küçük çözücüler gerçekçi.

#### Rete.js (v2) + engine — https://github.com/retejs/rete
- **Lisans:** MIT (rete, area-plugin, connection-plugin, engine; GitHub spdx).
- **Kullanım:** Bağımlılık olarak (çekirdek + engine).
- **Mimari:** v2 (2023-07): Çerçeveden bağımsız çekirdek (`src/editor.ts` NodeEditor, `src/scope.ts` Scope/Signal ara katman zinciri) + eklentiler (area-plugin, connection-plugin, React/Vue/Angular/Svelte/Lit render eklentileri). Ayrı engine paketi: `dataflow-engine.ts`, `control-flow-engine.ts`.
- **Algoritmalar:** Scope/Signal "pipe" deseni (her olay zinciri değiştirebilir veya durdurabilir). DataflowEngine: düğüm başına `data(inputs)`; NodeId bazlı iptal edilebilir önbellek, yalnız değişen alt grafı yeniden hesaplar.
- **Serüven:** 2017'de v0.x. v1 (2018–2022) monolitik ve Vue'ya bağlıydı. v2 TypeScript ile tamamen yeniden yazıldı; render katmanı eklentiye taşındı ve eski eklentilerle uyumsuz oldu.
- **Ders:** Veri grafı/motor görüntülemeden ayrılmalı. VoltCAD çerçevesiz düz JS olduğundan Rete v2 çekirdeği + engine kullanılabilir; render eklentileri UI çerçevesi istediği için kendi Canvas2D çizicisini yazmak bir alternatif.

#### litegraph.js (jagenjo) ve ComfyUI çatalı — https://github.com/jagenjo/litegraph.js
- **Lisans:** MIT (jagenjo ve Comfy-Org/litegraph.js). Çatalın şimdiki evi ComfyUI_frontend GPL-3.0.
- **Kullanım:** Bağımlılık veya fikir kaynağı.
- **Mimari:** Tek dosya JS: LGraph (graf + yürütme), LGraphNode, LGraphCanvas (Canvas2D editör), JSON serileştirme. Düğümler `onExecute` ile sırayla çalışır.
- **Algoritmalar:** `computeExecutionOrder` (topolojik sıralı yürütme); binlerce düğüm için hızlı Canvas2D çizim; alt grafik (subgraph) ve widget'lar.
- **Serüven:**
  - 2013'te Javi Agenjo yazdı; orijinal depo 2024'te bakımsız kaldı.
  - ComfyUI 2024-07'de çatalladı; ADR DEPS-LITEGRAPH-0001 (2025-08-05) ile ana depoya birleştirdi. Gerekçe: "distributed monolith"; hem frontend hem litegraph aynı veri yapılarını değiştiriyordu; CRDT çok kullanıcılı düzenleme, alternatif render ve iyi undo bu yüzden bloklanıyordu.
  - ADR ECS-0008 (2026) ile veri modeli düz veri mağazalarına (linkStore, widgetValueStore, layoutStore) ayrılıyor.
- **Ders:** Düğüm grafının veri modeli render sınıflarından **ayrı**, düz JSON olmalı (VoltCAD'in `document.js` varlıkları gibi). İleride bulut/CRDT ortak düzenleme için kritik.

#### Sverchok (Blender) — https://github.com/nortikin/sverchok
- **Lisans:** GPL-3.0 (GitHub spdx). Kavram ve kod taşınabilir; "or later" durumu dosya başlığından teyit edilmeli.
- **Kullanım:** Atıfla taşınabilir.
- **Mimari:** Blender NodeTree üzerinde parametrik düğümler. `core/update_system.py` (SearchTree/UpdateTree), `core/sockets.py`, `core/socket_conversions.py` (örtük tür dönüşümü), `data_structure.py` (iç içe liste eşleştirme), `utils/vectorize.py`.
- **Alınacak algoritmalar:**
  - `core/update_system.py`: `graphlib.TopologicalSorter` ile sıralama; yalnız "outdated" düğümler ve akış aşağısı güncellenir (nodes_to/nodes_from BFS); reroute/wifi/mute düğümleri derlemeden önce grafikten silinir.
  - `data_structure.py`: `match_long_repeat`, `repeat_last`, `ensure_nesting_level`. Farklı uzunluktaki listeler son eleman tekrarlanarak eşlenir (Grasshopper "longest list" ile aynı fikir).
- **Serüven:** 2013'ten beri. Güncelleme sistemi büyük grafiklerde yavaş olduğu için birkaç kez yeniden yazıldı; şimdiki hali TopologicalSorter + artımlı güncelleme.
- **Ders:** Veri eşleştirme kuralı (longest list / nesting level) baştan tanımlanmalı; artımlı yeniden hesap şart.

#### Nodi (v1) — https://github.com/Nodi3d/nodi
- **Lisans:** Apache-2.0 (GitHub spdx). Depo arşivlenmiş; v2 kapalı ve ayrı.
- **Kullanım:** Atıfla taşınabilir; bakımı VoltCAD üstlenir.
- **Mimari:** TypeScript, three.js + verb (NURBS). `core/src/Graph.ts`, `DirectedAcyclicGraph.ts`, `data/DataTree.ts` (Grasshopper DataTree karşılığı), `nodes/NodeBase.ts`, `AsyncNodeBase.ts`, `VariableInputNodeBase.ts`, içe/dışa aktarma düğümleri.
- **Algoritmalar:** DataTree (yol {0;1;2} → liste); DAG üzerinde yürütme; async düğümler; F-rep düğümleri.
- **Serüven:** 2021'de açık kaynak beta; 2024'te v1 arşivlendi, geliştirme kapalı v2'ye taşındı.
- **Ders:** Tek bir "Grasshopper klonu"na bağımlı olunmamalı. DataTree ve DAG kodu alınabilir ama bakım VoltCAD'de kalır.

#### OdooPLM (OmniaGit) — https://github.com/OmniaGit/odooplm
- **Lisans:** **Çelişkili.** GitHub LICENSE spdx AGPL-3.0; `plm/__manifest__.py` "LGPL-3"; `__init__.py` "All Rights Reserved". Belirsiz olduğu için **yalnız incelenir**.
- **Mimari:** Odoo modülü. `plm/models/plm_mixin.py` (yaşam döngüsü), `product_product.py` (engineering_code + engineering_revision), `mrp_bom.py` (mühendislik BOM revizyonu), `plm_checkout.py` (check-out kilidi), `ir_attachment.py` (CAD dosyası belgeleri), `plm_backup_document.py`.
- **Fikir olarak alınacak:**
  - Durum makinesi: draft → confirmed → released → undermodify → obsoleted (USED_STATES).
  - PLM_NO_WRITE_STATE: Onaylı/yayınlanmış kayıtlar düzenlemeye kapanır.
  - Parça kimliği = (engineering_code, engineering_revision) çifti; revizyon harfe dönüştürme (`convert_to_letter`); check-out kullanıcısı denetimi.
- **Serüven:** 2010'dan beri OmniaSolutions. Her Odoo ana sürümünde (şimdi 19.0) taşıma gerekiyor; ERP'ye sıkı bağlı PLM'in bakım maliyeti yüksek.
- **Ders:** VoltCAD'de PLM, ERP'den bağımsız olarak dosya içi meta veri + basit durum makinesi şeklinde tasarlanmalı. ERP'ye yalnız CSV/JSON dışa aktarımla bağlanılmalı.

#### Manifold ve Clipper2 — üretim açısından ek not (genel bilgi 3.2 ve 3.4'te)
- **Lisans:** Manifold Apache-2.0, Clipper2 BSL-1.0, Clipper1 JS (clipper-lib) BSL. Rapor npm sürümlerini veriyor: manifold-3d 3.5.5, clipper2-js 1.2.4 (saf JS), clipper2-wasm 0.4.0. Bu sürümler bu belgede **doğrulanmadı**.
- **Kullanım:** Bağımlılık olarak.
- **Algoritmalar:** Clipper2: Vatti tarama çizgisi boolean, yuvarlak/kare/miter öteleme (ClipperOffset), Minkowski, PolyTree. CAM ötelemesi, sınır bulma ve tarama için temel. Manifold: sağlam mesh boolean; 3B baskı ve STL onarımı için ön koşul. Kiri:Moto da Manifold kullanıyor (`src/wasm/manifold.wasm`).
- **Serüven:** Clipper1 (2010–2014) → Clipper2 (2022) yeniden yazımı. FreeCAD ve Kiri:Moto bu göçü sonradan yapmak zorunda kaldı.
- **Ders:** VoltCAD doğrudan Clipper2 ile başlamalı. Üretim raporu Clipper2'yi CAM ve tarama için "ortak temel" olarak öneriyor; bu belge ise yaylı ofset ve boolean için CavalierContours'u birincil tutuyor (karar 4). Uzlaşma: ikisi aynı adaptör arkasında; yaylı işler CavalierContours, düz çokgen CAM işlemleri Clipper2.

### 3.11 Bulut iş birliği, sürüm ve fark

İlk taslakta bu alan yalnız 3.7'de aday listesi olarak vardı. Speckle ve IfcOpenShell 3.5'te veri alışverişi açısından anlatıldı; burada yalnız fark ve iş birliği yönleri var.

#### Yjs (+ y-websocket, y-indexeddb, y-protocols) — https://github.com/yjs/yjs
- **Lisans:** MIT. LICENSE dosyası doğrulandı (Kevin Jahns / RWTH Aachen); GitHub API "NOASSERTION" gösteriyor ama metin MIT. y-websocket MIT (API), y-indexeddb MIT (LICENSE doğrulandı).
- **Kullanım:** Bağımlılık olarak.
- **Mimari:** Y.Doc içinde paylaşılan türler (Y.Map, Y.Array, Y.Text, Y.XmlFragment). Her ekleme bir Item (clientID, clock) kimliği taşır; silme tombstone + DeleteSet ile yapılır; güncellemeler ikili (lib0) delta olarak taşınır. Ağ ve kalıcılık ayrı "provider" paketlerindedir: y-websocket (sunucu yalnız aktarıcı + isteğe bağlı kalıcılık), y-webrtc, y-indexeddb. İmleç/seçim gibi geçici durum için ayrı Awareness kanalı vardır.
- **Alınacak algoritmalar:**
  - `src/structs/Item.js` `integrate()`: YATA sıralama/çakışma çözümü.
  - `src/utils/updates.js`: mergeUpdates, diffUpdate, encodeStateVectorFromUpdate.
  - `src/utils/Snapshot.js`: snapshot(), createDocFromSnapshot (gc:false gerekir).
  - `src/utils/UndoManager.js`: trackedOrigins ile yalnız kendi işlemlerini geri alma. Çok kullanıcılı CAD için kritik.
  - y-websocket `src/y-websocket.js`: sync step1/step2 + awareness.
  - Y.Map'te aynı anahtara eşzamanlı yazımda clientID'ye göre deterministik LWW.
- **Serüven:** 2014'te başladı, 2016'da YATA makalesi. v13 (2019) tam yeniden yazım: OT tarzı tasarımdan yapısal CRDT'ye geçildi; ikili kodlama ve güçlü GC ile bellek sorunları çözüldü.
- **Ders:**
  - Ağ ve kalıcılık bağımsız sağlayıcılardır. VoltCAD önce yerel tek kullanıcı + IndexedDB ile bağlanabilir, sunucuyu sonra ekler.
  - Yjs metin için optimize. CAD nesneleri `Y.Map<id, JSON>` olarak, geometri atomik değer olarak yazılmalı; aksi halde bir polyline'ın köşe dizisi iki kullanıcıda karışıp geçersiz geometri üretebilir.
  - Snapshot için gc:false bellek maliyeti getirir; sürüm geçmişini ayrı anlık görüntülerle tutmak daha ucuz olabilir.

#### Automerge (automerge, automerge-repo) — https://github.com/automerge/automerge
- **Lisans:** MIT (GitHub API spdx).
- **Kullanım:** Bağımlılık olarak (alternatif).
- **Mimari:** JSON benzeri belge CRDT'si. Çekirdek Rust (`rust/automerge`), JS'e WASM ile bağlanır. Her değişiklik bir "change" (aktör, seq, bağımlılık hash'leri); değişiklikler Git benzeri bir DAG oluşturur. "heads" ile herhangi bir tarihî duruma bakılabilir; fork/merge yerleşiktir. automerge-repo: DocHandle + StorageAdapter (IndexedDB, NodeFS) + NetworkAdapter (BroadcastChannel, WebSocket).
- **Alınacak:** `rust/automerge/src/automerge.rs` (OpSet, change uygulama, merge). API: `Automerge.fork / merge / getHeads / diff(doc, beforeHeads, afterHeads) / view(doc, heads)`; tam Git benzeri dal ve iki sürüm arası yama. Sync protokolü Bloom filtreli.
- **Serüven:** 0.14'e kadar saf JS; çok yavaş ve ağırdı. 1.0'da mimari düzenlendi. 2.0 (Ocak 2023) Rust'ta sıfırdan yazıldı + WASM; resmî blog "yüzlerce kat hızlı" diyor. Ink & Switch devlog'una göre bir testte WASM yolu ≈8,5 sn, JS yolu ≈76 sn.
- **Ders:** CRDT çekirdeğini JS'te optimize etmeye çalışmak yerine kanıtlanmış WASM çekirdeği kullanılmalı. Automerge'nin değişiklik DAG'ı branch/merge/geçmiş istekleriyle Yjs'ten daha doğal örtüşüyor. Dezavantajı WASM boyutu (~1 MB+) ve 100 bin nesnelik çizimlerde yükleme süresi; nesne başına değil, katman/blok başına parçalı belgeler denenmeli.

#### Loro — https://github.com/loro-dev/loro
- **Lisans:** MIT (GitHub API spdx).
- **Kullanım:** Bağımlılık olarak (alternatif; npm `loro-crdt`).
- **Mimari:** Rust + WASM CRDT kütüphanesi. Map/List/MovableList/Text/Tree konteynerleri; sürüm DAG'ı (Frontiers); `checkout(frontiers)` ile tarihte gezme, fork, shallow snapshot.
- **Alınacak:** MovableTree CRDT (blok/grup hiyerarşisi için); Fugue tabanlı metin; Event Graph Walker; `doc.checkout()` / `fork()` / `export({mode:'update', from: vv})` ile Git benzeri iş akışı.
- **Serüven:** 2023–2024'te Yjs/Automerge'nin performans ve geçmiş sınırlarına yanıt olarak çıktı; 1.0 (2024) ile kodlama biçimi donduruldu.
- **Ders:** Genç proje, biçim kararlılığı yeni. VoltCAD için ana seçenek olgun Yjs; Loro/Automerge "geçmiş + checkout" ön plandaysa alternatif. Karar küçük bir adaptörün (`src/collab/crdt-adapter.js`) arkasına saklanmalı.

#### Excalidraw (çok oyunculu iş birliği) — https://github.com/excalidraw/excalidraw
- **Lisans:** MIT (GitHub API spdx); excalidraw-room aktarıcı sunucusu da MIT.
- **Kullanım:** Atıfla taşınabilir.
- **Mimari:** CRDT kütüphanesi **yok**. Her elemanda id, version (her değişiklikte +1), versionNonce (rastgele), isDeleted (tombstone) ve index (kesirli sıra anahtarı) var. İstemciler tam veya kısmi sahne yayınlar; sunucu (excalidraw-room, socket.io) yalnız şifreli mesajları odaya aktarır, koordinasyon yapmaz. Oda kimliği ve AES-GCM anahtarı URL'nin `#` kısmında durur; sunucu içeriği göremez (uçtan uca şifreleme).
- **Alınacak algoritmalar:**
  - `packages/excalidraw/data/reconcile.ts` `shouldDiscardRemoteElement`: Yerelde düzenlenen eleman kazanır; değilse yüksek version kazanır; eşitse düşük versionNonce kazanır (deterministik). Sonra `reconcileElements` → `orderByFractionalIndex`.
  - `packages/element/src/fractionalIndex.ts`: Çizim sırası için kesirli indeks; iki kullanıcı aynı anda "öne getir" yaptığında çakışmasız z-sırası.
  - `excalidraw-app/collab/Collab.tsx`, `Portal.tsx`: Oda, yayın kısıtlama (throttle), imleç mesajları.
  - `packages/element/src/store.ts`: Delta tabanlı geri al.
- **Serüven:** Mart 2020 P2P iş birliği blogu: Önce basit tam sahne yayını yapıldı; sonra çakışmalar için version + versionNonce eklendi. Silinen elemanlar geri döndüğü için tombstone zorunlu oldu. 2024'te z-sırası çakışmaları için kesirli indekse geçildi. Uçtan uca şifreleme ayrı bir blog yazısında anlatıldı.
- **Ders:** CAD'de nesne bütünlüğü önemli olduğundan Excalidraw'ın "nesne başına LWW" modeli VoltCAD için en uygun ve en ucuz başlangıç. `document.js`'teki `{id, before, after}` deltaları bu modele birebir uyar. "Aktarıcı sunucu + E2E" modeli README'deki "dosyalar sunucuya yüklenmez" ilkesini korur.

#### tldraw sync (sync-core, store) — https://github.com/tldraw/tldraw
- **Lisans:** Özel "tldraw license" (LICENSE.md doğrulandı). Geliştirmede serbest, üretimde lisans anahtarı gerekir. **Açık kaynak/GPL uyumlu değil; yalnız incelenir.**
- **Mimari:** Sunucu otoriter senkron. `packages/sync-core/src/lib/TLSyncRoom.ts` tek doğruluk kaynağı. İstemci yerel değişikliği hemen uygular (iyimser), sunucuya gönderir; sunucu sıralayıp geri yayınlar; istemci spekülatif değişikliklerini geri alıp sunucu olaylarını uygular, sonra bekleyenleri yeniden uygular (rebase). Cloudflare Durable Objects ile oda başına bir süreç.
- **Fikir olarak alınacak:** `packages/store/src/lib/RecordsDiff.ts` (added / updated[from,to] / removed, squash); `packages/sync-core/src/lib/diff.ts` (alan düzeyinde ObjectDiff/ValueOp: put, patch, append, delete); push sonucu commit / discard / rebaseWithDiff.
- **Serüven:** tldraw önce Yjs ile denedi, sonra kendi sunucu otoriter motoruna geçti; gerekçe genel CRDT'lerin tuval verisine uymaması (tldraw.dev blog, 2024). Lisans 2023–2024'te MIT'ten ticari lisansa değişti.
- **Ders:** Bağımlı olunan iş birliği kütüphanesinin lisansı değişebilir; protokol VoltCAD'in kendi (GPL) kodunda olmalı. CAD'de geçersiz ara durumları (örneğin kısıt çözümü sonrası tutarsızlık) önlemek için sunucu otoriter "rebase" modeli CRDT'den daha güvenli. `solveConstraints` her istemcide yeniden çalışmalı.

#### Speckle — fark ve kimlik açısından (genel bilgi 3.5'te)
- **Lisans:** speckle-server Apache-2.0, **ancak** `packages/server/modules/workspaces/` ve `modules/gatekeeper/` "Speckle Enterprise Edition" lisanslı (LICENSE doğrulandı). speckle-sharp Apache-2.0.
- **Kullanım:** Enterprise dizinleri hariç atıfla taşınabilir.
- **Mimari:** "Base" nesne modeli: içerik hash'i olan `id` (içerik değişince değişir) + kaynak uygulamadaki kalıcı `applicationId`. Büyük nesneler ayrıştırılır (decomposition); commit = kök nesne id'si; aynı alt nesneler tekrar yüklenmez (içerik adresli depolama).
- **Alınacak algoritma:** `packages/viewer/src/modules/extensions/DiffExtension.ts` `diffIterative()`:
  1. İçerik hash'i eşleşirse → değişmedi.
  2. Değilse applicationId (veya atasınınki) A'da varsa → değişti [eski, yeni].
  3. Yoksa → eklendi. Ters taramada kalanlar → silindi.
  - Görsel: eklenen yeşil, silinen kırmızı, değişen sarı + saydamlık; `undiff()` ile temizlik. VoltCAD'in 2B farkı için birebir uygun iki anahtarlı eşleme.
- **Serüven:** 1.x'ten 2.0'a (2020–2021) tam yeniden yazım ("Making Speckle 2.0" RFC serisi). Forumdaki "Persistent id of objects across commits" başlığı applicationId olmadan sürümler arası eşlemenin bozulduğunu gösteriyor.
- **Ders:** Fark ve birleştirme için (1) kalıcı uygulama kimliği (DWG handle veya UUID) ve (2) içerik hash'i birlikte gerekir. VoltCAD'de şu an ikisi de yok.

#### Kart (eski adı Sno) — https://github.com/koordinates/kart
- **Lisans:** **GPL-2.0 + linking exception** (COPYING ve README doğrulandı; "or later" yok). GPL-3 projeye **kod kopyalanamaz; yalnız incelenir.**
- **Mimari:** Gerçek Git deposu üzerinde çalışır (Python + pygit2). Her tablo kaydı ayrı bir Git blob'udur: birincil anahtar MessagePack ile kodlanır, SHA256 ile iki seviyeli dizine dağıtılır, Base64 dosya adı alır (ör. `3c/57/kU0=`). Şema ve meta ayrı öğelerdir. Çalışma kopyası GeoPackage/PostGIS/SQL Server olabilir.
- **Fikir olarak alınacak:** `kart/merge_util.py` (özellik düzeyinde 3 yollu birleştirme; ancestor/ours/theirs çakışma nesnesi), `kart/conflicts_writer.py` (çakışmaları okunabilir/JSON/GeoJSON yazma), `kart/diff_estimation.py` (büyük farklarda hızlı tahmin). Git'in ağaç farkı "hangi nesneler değişti" sorusunu değişen sayısıyla orantılı sürede yanıtlar.
- **Serüven:** 2019'da Sno olarak başladı, 2021'de Kart oldu. Tablo biçimi V1 → V2 → V3 evrildi; her biçim değişikliği bir yükseltme komutu gerektirdi.
- **Ders:** "Bir nesne = bir dosya" tasarımı Git'in diff/merge/sıkıştırma altyapısını bedavaya verir. VoltCAD `.vcad`'i nesne başına parçalara bölerse isomorphic-git ile dal ve birleştirme mümkün olur. Depolama biçimi ilk günden sürümlenmeli ve göç kodu planlanmalı.

#### IfcOpenShell — IfcDiff — https://github.com/IfcOpenShell/IfcOpenShell
- **Lisans:** LGPL-3.0 (GitHub API spdx). GPL-3 ile uyumlu, atıfla taşınabilir.
- **Mimari:** `src/ifcdiff/ifcdiff.py`: İki IFC modelini GlobalId ile eşler; eklenen/silinen/değişen elemanları bulur. Değişenlerde neyin değiştiğini (öznitelik, özellik seti, konum, geometri, ilişki) filtrelerle ayırır. Bonsai içinde renkli gösterim.
- **Alınacak algoritma:** GUID küme farkı → eklendi/silindi. Ortak GUID'lerde seçilebilir karşılaştırıcılar (attributes, geometry, properties, type, container) ve sayısal tolerans (precision) ile "gerçekten değişti mi" kararı. Geometri karşılaştırmasında konum ve şekil temsilinin hash'i.
- **Serüven:** Önce basit GUID karşılaştırmasıydı. Kullanıcılar "her şey değişmiş görünüyor" sorunu yaşayınca (yazılımlar dışa aktarımda koordinat ve sırayı yeniden yazıyor) tolerans ve değişiklik türü filtreleri eklendi.
- **Ders:** VoltCAD farkında kayan nokta toleransı (ör. 1e-6 × çizim ölçeği), özellik bazlı ayrıştırma (yalnız katman/renk mi, geometri mi) ve gürültü normalizasyonu (handle yeniden numaralama, nokta sırası, kapalı polyline başlangıç noktası) şart.

#### isomorphic-git — https://github.com/isomorphic-git/isomorphic-git
- **Lisans:** MIT (LICENSE.md doğrulandı).
- **Kullanım:** Bağımlılık olarak.
- **Mimari:** Saf JS Git uygulaması. Tarayıcıda LightningFS/IndexedDB, Node/Electron'da fs ile çalışır. clone/commit/branch/merge/push (GitHub, Gitea, Azure DevOps HTTP).
- **Alınacak:** `merge()` satır bazlıdır ve VoltCAD için yetersizdir; özel mergeDriver ile nesne bazlı birleştirme takılabilir. `walk()` ile iki ağacın farkı; readBlob/writeBlob.
- **Serüven:** 2017'den beri; tarayıcıda Git'in mümkün olduğunu gösterdi. Büyük depolarda paketleme ve performans sınırları sık konuşulan konu.
- **Ders:** Kart modelini JS'te kurmak için hazır taban. Ama çizim binlerce nesne dosyasına bölünürse tarayıcı FS performansı ölçülmeli; katman/blok bazında gruplama bir orta yol.

#### Onshape (kapalı kaynak — kavram incelemesi)
- **Lisans:** Tescilli. Kod yok; yalnız yayımlanmış kavramlar (onshape.com blog "Under the hood: how collaboration works").
- **Mimari:** Belge durumu değişmez "microversion" zinciridir: her değişiklik ebeveyn microversion'a referans verir ve yalnız tanım farkını saklar. Geri al, geri sarma değil, tersine değişiklik içeren yeni bir microversion üretir. Workspace = dal; Version = adlandırılmış, değişmez anlık görüntü. Merge kaynak dalın sekme (Part Studio/Assembly) içeriğini hedefe getirir ve çakışmaları önceden kırmızıyla gösterir.
- **Fikir:** Kalıcı kimlikli özellik ağacı + değişmez delta zinciri + sunucuda yeniden üretim. Birleştirme sekme/özellik düzeyinde, nokta düzeyinde değil.
- **Serüven:** 2015'te "dosya yok, kilit yok, PDM yok" vaadiyle çıktı; branch/merge sonradan geliştirildi. Forumlarda farklı Part Studio veya FeatureScript sürümlerindeki dalların birleştirilemediği raporlanıyor.
- **Ders:** (1) `document.js commit()` zaten bir delta zinciri üretiyor; bunu kalıcı yapmak Onshape modelinin hafif karşılığıdır. (2) Merge baştan kaba taneli (nesne düzeyi) ve önizlemeli olmalı. (3) Şema/eklenti sürümleri farklı dallar birleşirken engel olur; `.vcad`'de eklenti veri sürümü tutulmalı.

---

## 4. Yol Haritası (Dalgalar)

Önceliklendirme ilkesi: Önce elektrik odaklı CAD kullanıcısına en yüksek değeri veren ve en düşük riskli işler. Sonra başka işlerin ön koşulu olan altyapı. En son büyük ve riskli alanlar.

**Efor sayıları tek geliştirici + AI için kaba tahmindir.** Test ve belge yazımı dahildir. Her maddede istenenler:
- `tests/*.test.js` ile `node --test` testleri.
- `docs/features/*.md` belgesi.
- Gerekiyorsa README "Bilinen sınırlamalar" bölümünün güncellenmesi.

### Dalga 1 — Hemen (yaklaşık 54 iş günü)

| # | İş | Dosyalar | Kütüphane / kaynak (lisans) | Efor | Bağımlılık |
|---|---|---|---|---|---|
| 1 | **Yaylı, kendini kesmeyen LWPOLYLINE OFFSET** + Through/Erase/Layer/Multiple seçenekleri | Yeni `src/offset2d.js`; `src/modify.js` offsetEntity; `tests/modify.test.js` | CavalierContours algoritması (MIT, doğrulandı). Uzamsal sorgu için `src/perf.js`. | 8 g | – |
| 2 | **Boşluk toleranslı BO/HATCH (HPGAPTOL)** | `src/boundary.js`, `src/boundtools.js`, `src/ext/geomtools.js`, `main.js` askHatch | ezdxf `edgeminer.py` (MIT) | 5 g | – |
| 3 | **LAYER STATES + özellik/grup katman filtreleri** + hazır elektrik durumları (Kuvvetli, Zayıf, Aydınlatma, Altlık soluk) | `src/document.js`, yeni `src/ext/layerstates.js`, `main.js renderLayers`, `dxf2004.js` (ACAD_LAYERSTATES) | QCAD `RLayerState` modeli (GPL-3+) | 5 g | – |
| 4 | **Geri al sınırını kaldır**: 200 adım yerine bellek bütçesi; büyük adımlar IndexedDB'ye | `src/document.js:295`, `tests/integration-undo.test.js` | – | 3 g | – |
| 5 | **Eksik OSNAP türleri** (PER, TAN, NEA, APPINT, EXT, PAR, M2P) + tutamaç mod döngüsü | `src/editor.js`, `src/gripedit.js`, `src/ext/gripsqp.js` | QCAD `ShapeAlgorithms.js getTangents` (GPL-3+), FreeCAD `gui_snapper.py` (LGPL) | 5 g | – |
| 6 | **Akıllı DIM + DIMBASELINE/DIMCONTINUE/QDIM** (aks ve armatür zincir ölçüsü) | `src/editor.js`, `tests/dimdxf.test.js` | ezdxf `dim_linear.py` (MIT), QCAD `RDimensionData.cpp` (GPL-3+) | 5 g | – |
| 7 | **Antette FIELD (canlı alanlar)**: tarih, ölçek, pafta no/sayısı, dosya, proje | `src/titleblock.js`, `src/pdf.js`, `main.js publishLayouts`, `dxfcompat.js` XDATA | FreeCAD TechDraw autofill anahtar listesi (fikir) | 4 g | – |
| 8 | **CAD standartları denetimi** (STANDARDS/CHECKSTANDARDS, `.dws` okuma ve `.vcstd` JSON) | Yeni `src/ext/standards.js`, `docs/features/standards.md` | ezdxf `audit.py` kalıbı | 4 g | – |
| 9 | **COUNT / SAY** komutu + canlı sayım tablosu | Yeni `src/ext/count.js`; `src/boq.js` MINSERT mantığı ortak fonksiyona çıkarılır | FreeCAD ArchSchedule (fikir) | 2 g | – |
| 10 | **`.vcad` v2**: kalıcı UID, `version:2` + göç fonksiyonları, isteğe bağlı zip kapsayıcı | `src/document.js` toNative/loadNative, yeni `src/vcad-migrate.js`, `main.js:714` vcadJson | fflate (MIT, sürüm doğrulanmalı); Speckle içerik özeti fikri | 6 g | Sonraki dalgaların çoğu buna bağlı |
| 11 | **ViewCube / eksen gizmosu** (Türkçe yüz etiketleri ÜST/ÖN/SAĞ, "Ana görünüm" düğmesi) | `src/view3d.js` (ikinci render geçişi), `src/view3d-tools.js`, kamera yönü birim testi | three.js `examples/jsm/helpers/ViewHelper.js` (MIT, mevcut bağımlılık) | 1 g | – |
| 12 | **glTF/GLB + STL/OBJ/3MF dışa aktarma** (harici/bulut render, BIM paylaşımı, 3B baskı; katman → node, renk → malzeme) | `src/exporters.js` (exportGlb, exportStl), `src/view3d.js collect3D` | three.js `GLTFExporter.js`, `STLExporter.js`, `OBJExporter.js` (MIT; `node_modules`'te kurulu ama kullanılmıyor); 3MF için basit ZIP+XML yazıcı | 4 g | Su geçirmezlik onarımı (manifold-3d) Dalga 3 kernel3d'den sonra |
| 13 | **Checkout kilidi + dış değişiklik algılama** (`<dosya>.vclock`, "salt okunur aç / kilidi devral", bayat kilit zaman aşımı, `fs.watch` + mtime; OneDrive/Dropbox senkronu dosyayı değiştirirse uyarı) | `electron/main.cjs`, `preload.cjs` (acquireLock/releaseLock/onExternalChange), `tests/electron-ipc.test.js` | AutoCAD `.dwl` mantığı (fikir) | 2 g | – |

Not: 11–13 sonradan eklendi. Üçü de ilgili raporlarda P0 (12'nin STL kısmı P1), 1–4 günlük ve bağımlılıksız işler. 1–10 sırası değişmedi.

İş birliği raporu D1-10'a ek olarak DXF tarafında kimlik kalıcılığını (handle koruma, XDATA'da uid, içerik özeti) öneriyor; bu iş Dalga 2'de ayrı satır olarak duruyor.

### Dalga 2 — Elektrik zekâsı, kısıt çözücü, kayıpsızlık, otomasyon altyapısı (yaklaşık 135–145 gün)

İlk 15 satır ilk taslaktan (≈89 g). Son 8 satır (≈46 g) AI/otomasyon, görselleştirme/performans, üretim ve iş birliği raporlarından eklendi.

| İş | Dosyalar | Kaynak (lisans) | Efor | Bağımlılık |
|---|---|---|---|---|
| Elektrik bağlantı grafiği `src/netgraph.js` (eşpotansiyel, sürücü önceliği, enerjisiz yükler) | Yeni `src/netgraph.js`. `panel.js computeProject`, `sc60909.js`, `electrical.js` ve `autocircuit.js` bu grafiği kullanacak şekilde yeniden düzenlenir. | QElectroTech (GPL-2+), KiCad (GPL-2+, algoritma), pandapower `graph_searches.py` (BSD-3); isteğe bağlı graphology (MIT, doğrulanmadı) | 8 g | D1-10 (UID) |
| Bildirime dayalı kural motoru + canlı denetim paneli | Yeni `src/rules.js`, `src/rules/*.json`, `src/ext/rulecheck.js`. `panel.js rowIssues` kuralları JSON'a taşınır. Çalışma: `document.on('change')` + debounce. | IfcOpenShell `facet.py` modeli (LGPL-3+), KiCad ERC şiddet modeli | 10 g | netgraph |
| Etki analizi (ETKI) + "şalteri aç" simülasyonu | Yeni `src/ext/impact.js` | pandapower `unsupplied_buses` | 4 g | netgraph |
| Kısıt çözücüyü planegcs'e geçir (adaptör + mevcut çözücü yedek olarak) | Yeni `src/gcs-adapter.js`, `src/constraints.js` | planegcs (LGPL, lisans tutarsızlığı kontrol edilmeli) | 6 g | – |
| Eksik kısıt türleri (TAN, SYM, COL, MID, PON, ANG, DX, DY, DIA, polyline köşeleri) | `src/constraints.js`, `editor.js:55-57`, `main.js:223` | – | 4 g | planegcs |
| DOF ve çelişen/gereksiz kısıt teşhisi + renkli geri bildirim | `document.js`, `editor.js:877` | PlaneGCS `diagnose`, SolveSpace | 3 g | planegcs |
| Parametre tablosu + formüllü ölçüler (güvenli ifade ayrıştırıcı, `eval` yok) | Yeni `src/params.js`, LISP `(getparam)`/`(setparam)` | JSketcher fikri (kod alınmaz) | 4 g | – |
| AUTOCONSTRAIN | `src/constraints.js` | – | 2 g | – |
| DXF passthrough (ham tag saklama, yabancı XDATA, XRECORD, ACIS korunumu) | `src/parser.worker.js`, `src/dxf2004.js:424`, `src/dxfcompat.js` | ezdxf DXFTagStorage fikri (MIT) | 10 g | UID |
| OVERKILL'i gerçek temizleme aracına dönüştür + tek tık "hijyen" komutu | `src/modify.js overkillIds` | maker.js `simplify.ts` (Apache-2.0), QCAD `RPolyline::simplify` | 5 g | – |
| Tarama: .PAT, gradyan, ilişkili tarama, HATCHEDIT | Yeni `src/hatchpat.js`, `renderer.js`, `pdf.js` (shading), `dxf2004.js` 450–470 | ezdxf `hatching.py`, `gradient.py`; QCAD `RPattern.cpp` | 7 g | D1-2 |
| PDFIMPORT: OCG katmanları, yay tanıma, çizgi kalınlığı | `src/pdfimport.js`, `tests/import.test.js` | pdf.js API | 5 g | – |
| Gerçek XREF (yol, XRELOAD/UNLOAD/DETACH/BIND, DXF xref bloğu) | Yeni `src/xref.js`, `src/palettes.js` | ezdxf.xref ConflictPolicy | 6 g | – |
| Tip kataloğu + akıllı trafo/pano/kablo nesneleri, sembol terminalleri | Yeni `src/catalog.js`, `data/catalog/*.json`, `symbols.js:48` | pandapower std_types, QElectroTech ElementInformation | 10 g | netgraph |
| Canlı metraj + maliyet (poz, birim fiyat, fire payı) | `src/boq.js`, `data/prices/*.csv` (kullanıcı yükler) | IfcOpenShell ifc5d modeli | 5 g | – |
| **İşlem günlüğü (journal/oplog) + İşlem API v1 + yerel adlandırılmış sürümler** (SURUM/GECMIS: listele, önizle, geri yükle — geri yükleme yeni commit olarak) | Yeni `src/ops.js` (`applyOps(doc, ops, {dryRun})`, tek geri alma adımı), `src/journal.js`; `document.js` commit/addEntities; `cmdengine.js`, `editor.js finishTool`; `ext-api.js getApi()` (sürümlü, dar: query, entget, entmod, applyOps, sysvar, onChange; `getHost()` "iç kullanım"); `main.js` IndexedDB `versions` + `oplog` depoları (CompressionStream gzip); `tests/ops.test.js` | FreeCAD doCommand → MacroManager deseni (fikir); Onshape microversion kavramı | 10 g (AI raporu 6 + iş birliği raporu 4; aynı altyapı olduğu için birleştirildi) | D1-10 (UID) |
| DXF'te kimlik kalıcılığı: handle koruma, XDATA'da uid (1001 VOLTCAD), normalize edilmiş içerik özeti | `src/dxf2004.js:48` (seed en büyük handle'dan), `editor.js:597, 1609, 1842` ve `document.js:408` (`delete e.handle` yerine yeni uid), okuma kancası; DXF gidiş-dönüş testi | Speckle id + applicationId modeli (Apache-2.0, fikir) | 3 g | D1-10 |
| **KARŞILAŞTIR / DWGCOMPARE** (Dalga 4'ten öne alındı): eklendi/silindi/değişti/taşındı, renkli kaplama, otomatik revizyon bulutu, "bu değişikliği al", pano cetveli ve blok özniteliği farkı aynı raporda | Yeni `src/compare.js`, `src/ext/compare.js`, `renderer.js` kaplama modu, `docs/features/compare.md`, `tests/compare.test.js` | Speckle `DiffExtension.ts` (Apache-2.0), IfcDiff tolerans/filtre fikri (LGPL-3), `autocircuit.js panelDiff` | 7 g | UID, DXF kimliği |
| Makro kaydedici (ACTRECORD/ACTSTOP/ACTPLAY, MAKROKAYDET): seçimler ssget ölçütü olarak, ZOOM/PAN yorum satırı | Yeni `src/ext/actrec.js`; `src/palettes.js`; .scr/.lsp dışa aktarma | FreeCAD `guiAsComment` fikri | 4 g | İşlem günlüğü |
| Sistem değişkeni kaydı + SETVAR + SYSVARMONITOR | Yeni `src/sysvars.js`; `lisp.js:543-559` tablosu buraya taşınır; değişiklik olayı journal'a | – | 3 g | İşlem günlüğü |
| **Çalışma anında eklenti yükleme + manifest + SECURELOAD** (izinler, ed25519 imza, güvenilir klasör, ilk yüklemede onay; eklenti sandbox iframe/worker'da, yalnız postMessage ile `getApi()` alt kümesi; otomatik yüklenen LISP için de güven onayı) | Yeni `src/plugin-host.js`; `electron/main.cjs` (imza doğrulama, `userData/plugins`); `ext-api.js` apiVersion | FreeCAD Addon Manager dersleri (fikir) | 7 g | İşlem API v1 |
| Pano ısıl hesabı (IEC TR 60890) + bara sıcaklık artışı (DIN 43671 / IEC 61439-1) — FEA değil, standart analitik yöntem | Yeni `src/thermal.js`; registerCalc, registerReportSection; kayıp güçleri `panel.js`'ten | Standart yöntemler (metin gömülmez, yalnız madde no) | 4 g | – |
| Geometri/tesselasyon + uzamsal indeksi worker'a taşıma; tek büyük paylaşımlı tampon + ofset tablosu, Transferable aktarım. Hedef: açılış 21,4 sn → <14 sn, 0 piksel fark | `src/parser.worker.js`, `geometry.js` (DOM'suz; yazı ölçümü OffscreenCanvas), `src/perf.js`; ölçüm `tools/perf-browser.cjs`, `tools/perf-pixdiff.py` | dxf-viewer `DxfWorker.js` / `DynamicBuffer.js` deseni (MPL-2.0) | 8 g | – |

### Dalga 3 — 3B, ölçü ilişkiselliği, DWG yazma, IFC, AI ajanı, elektrik üretim çıktıları (yaklaşık 140–160 gün)

İlk 14 satır ilk taslaktan. Son 6 satır (≈42 g) yeni raporlardan eklendi.

| İş | Dosyalar | Kaynak (lisans) | Efor | Bağımlılık |
|---|---|---|---|---|
| Katı veri modeli `VSOLID` + Manifold çekirdeği (worker): EXTRUDE-S, REVOLVE, UNION/SUBTRACT/INTERSECT | Yeni `src/kernel3d/{api,manifold-backend,worker}.js`, `document.js`, `view3d.js`, `src/ext/model3d.js`. DXF'e POLYFACE olarak yazılır. | manifold-3d (Apache-2.0), CascadeStudio worker deseni (MIT) | 10 g | UID |
| Keyfi kesit düzlemi + kesit yüzü dolgusu + kesitten 2B çıkarma | `src/view3d.js`, `src/view3d-tools.js` | Manifold `Slice`, three-edge-projection `PlanarIntersectionGenerator.js` (MIT) | 5 g | kernel3d |
| SWEEP (kablo, bara, tava, boru) | `src/model3d.js` sweepProfile (RMF çerçeve) | – | 4 g | kernel3d |
| POLYFACE/POLYLINE MESH'i 3B'de gösterme | `src/view3d.js collect3D` | – | 2 g | – |
| ACIS SAT okuma (düzlemsel + analitik yüzeyler) | Yeni `src/acis.js`, `view3d.js:110` | ezdxf `crypt.py`, `acis/*.py` (MIT) | 8 g | – |
| FLATSHOT / VIEWBASE-lite (mesh tabanlı HLR) | Yeni `src/hlr.js` (worker) | three-edge-projection (MIT), three-mesh-bvh (MIT) | 7 g | – |
| 2B REGION + yaylı boolean | Yeni `src/region.js`, `src/ext/region.js`, `measuregeom.js` MASSPROP | CavalierContours; yedek Clipper2 | 8 g | D1-1 |
| İlişkisel ölçü + DIMREASSOCIATE ("kopuk" işaretleme) | Yeni `src/dimassoc.js`; modify ve grip yolları | FreeCAD TechDraw dersi | 6 g | UID |
| MLEADER: stil, çoklu kılavuz, devre balonu | `src/editor.js` note aracı | ezdxf `mleader.py` (MIT) | 5 g | – |
| Dinamik blok parametreleri (önce flip, stretch, lookup) | `src/symbols.js`, yeni `src/ext/dynblock.js` | – | 6 g (tam BEDIT ~20 g) | kısıt katmanı |
| **DWG yazma (deneysel, r2000)** | Çatallanmış libredwg-web derlemesi, yeni `src/dwgwriter.worker.js`; kayıttan sonra yeniden okuyarak kendi kendini doğrulama | LibreDWG (GPL-3+) | 15 g | DXF passthrough |
| IFC4 dışa aktarma (elektrik nesneleri + mahaller) + IDS doğrulama | Yeni `src/ifc-export.js`, `src/ext/ifc.js` | web-ifc (MPL-2.0); testlerde IfcOpenShell | 9–15 g | UID, netgraph, catalog |
| IFC içe aktarma (mimari altlık, IfcSpace → aydınlatma girdisi) | `src/ext/ifc.js`, `view3d.js` | web-ifc | 8 g | – |
| STEP/IGES içe aktarma (üretici pano ve cihaz modelleri, mesh olarak) | `src/ext/model3d.js` STEPIN | occt-import-js (LGPL-2.1) | 6 g | kernel3d |
| **Uygulama içi doğal dil ajanı** (önce elektrik görevleri; ör. "120 mm boruları 150 mm yap ve metrajı güncelle"). Her değişiklik: önizleme → kullanıcı onayı → tek geri alma. Keyfî JS yok; kod yalnız korumalı LISP'e. | `electron/main.cjs` (SDK, anahtar `safeStorage`'da), `preload.cjs` (agent:send, agent:cancel), yeni `src/ext/agent.js` (registerTab). Araçlar: summarize_drawing, find_entities, get_entities, propose_changes (dry-run + tuvalde vurgu), apply_changes, run_lisp, recompute_boq, run_installation_audit, render_view. Web'de kullanıcı kendi anahtarını girer. | @anthropic-ai/sdk (Apache-2.0); blender-mcp ve freecad-mcp desenleri (MIT, fikir) | 10 g | İşlem API v1, SECURELOAD (D2) |
| BLOCKIFY / BLOKLAŞTIR: patlatılmış sembol gruplarını dönüşümden bağımsız imza + 2B Procrustes/Kabsch ile bulup INSERT'e çevirme (tek geri alma; yakındaki TEXT → ATTRIB) | Yeni `src/blockify.js`, `src/ext/smartblocks.js` | – | 5 g | – |
| Clipper2 çokgen çekirdeği (CAM ve düz çokgen öteleme/boolean; yaylı işler CavalierContours'ta kalır, ikisi aynı adaptör arkasında) | Yeni `src/polyops.js` (bulge ↔ Paths64), `tests/polyops.test.js` | clipper2-js veya clipper2-wasm (BSL-1.0, sürüm doğrulanmadı) | 4 g | D1-1 |
| **Pano/ön panel 2.5B CAM**: profil (iç/dış), cep, delik, gravür, tab/dogbone → G-code (GRBL/LinuxCNC) + DXF/SVG lazer/plazma çıktısı; takım yolu önizleme katmanı; worker'da | Yeni `src/cam/{ops,link,gcode}.js`, `src/ext/cam.js` (CAMPROFIL, CAMCEP, CAMDELIK, GCODE), lehçe eklentileri `gcode-grbl.js`, `gcode-linuxcnc.js` | jscut `js/Cam.js` (GPL-3+, atıfla port); FreeCAD `Tags.py`, `DogboneII.py`, post-processor deseni (LGPL-2.1+); önizleme için cncjs/gcode-parser (MIT, doğrulanmadı) | 12 g | polyops |
| Bara ve pano sacı bükme açınımı: L = Σdüz + Σ(r + K·t)·θ, K tablosu, düz desen + BEND katmanı + bükme tablosu, delik konumlarının açınıma taşınması | Yeni `src/sheetmetal.js`, `src/ext/sheetmetal.js`, `tests/sheetmetal.test.js` (SMTests/testKfactor.py vakaları referans), `docs/features/sheetmetal.md` | FreeCAD SheetMetal `BendAllowanceCalculator` (LGPL-2+, atıfla) | 6 g | – |
| Fotometrik 3B ışık önizleme + sahte renkli lüks haritası (çalışma düzleminde vertex-color mesh + lejant; armatüre IES bağlanırsa spot ışık). Hesap doğruluğu hesap modülünde kalır. | `src/photometry.js`, `src/ext/photometry.js`, `src/view3d.js` | three.js `IESLoader.js` (MIT) | 5 g | – |

### Dalga 4 — Uzun kuyruk (yaklaşık 385 gün; sıra esnek)

İlk taslaktaki maddeler (≈175 g; adlandırılmış sürümler ve DWG Compare Dalga 2'ye taşındı):

- **OCCT B-rep çekirdeği** (tembel yükleme): LOFT, kesin SWEEP, fillet, STEP dışa aktarma, kesin HLR. Kaynak: occt-wasm veya replicad (MIT + LGPL WASM). **20 g.**
- **Hafif 3B özellik ağacı** (SolveSpace "grup" modeli, ilişkili EXTRUDE) **8 g**; **PRESSPULL** **6 g**.
- **Nokta bulutu** (LAS/LAZ/PLY → COPC, LOD). Kaynaklar: copc.js, laz-perf (lisans doğrulanmalı), potree-core. **10 g.**
- **Koordinat sistemi ve altlık harita.** Kaynaklar: proj4 (MIT), MapLibre (BSD-3) veya OpenLayers (BSD-2); TM27–45 EPSG tanımları; GeoJSON. **8 g.**
- **Worker havuzu** (BO, tarama, OVERKILL, ofset, PDF): yeni `src/workers/geom.worker.js`. Dalga 2'deki geometri worker'ı üzerine kurulur. **10 g.**
- **Geçmiş dallanması (undo tree) + geçmiş paneli** **6 g**. (Adlandırılmış sürümler Dalga 2'de, işlem günlüğüyle birlikte.)
- **İnceleme katmanı (Trace) + yorum dizileri → görevler + BCF 3.0 dışa/içe aktarma.** Yorum: uid'ye veya koordinata bağlı pin, yazar, durum (açık/çözüldü/reddedildi), atanan kişi, son tarih. Çizimden bağımsız, DXF'e yazılmaz; "çizime işle" ile REVİZYON katmanına aktarılır. Yeni `src/ext/review.js`, `extData('review')`. **5 g** (ilk taslak yalnız trace için 3 g demişti).
- **Gömülü karbon** sütunu (veri kullanıcıdan gelir; her satırda kaynak ve belirsizlik gösterilir) **5 g**.
- **2B → 3B/BIM sihirbazı** (kullanıcı onaylı) **15 g**.
- **Annotative ölçek** (sadeleştirilmiş) **10 g**.
- **Hafif pafta seti** (`.vcset`) + toplu PUBLISH **8 g**.
- **Excel bağlantılı tablo** (SheetJS CE) **5 g**.
- **Vektörel PDF altlık** **4 g**.
- **Klemens planı, kablo listesi, iletken numaralama** (QElectroTech autoNum, GPL-2+) **10 g**.
- **Gözlü ağ / yük akışı** (pandapower BSD-3 portu) **15 g**.
- **NURBS yüzey** (verb algoritmaları, MIT) **15 g**.
- **3B montaj eşleştirmeleri** (SolveSpace GPL-3) **15 g**.

Yeni raporlardan eklenenler (≈211 g):

*Otomasyon ve AI*
- **Smart Blocks yerleştirme önerileri** (kural tabanlı, açıklanabilir): prizi duvara dik hizalama, anahtarı kapının kilit tarafına önerme, armatürü oda sınırında `photometry.js` hedef lüksüne göre ızgara. Hayalet önizleme, Tab ile kabul. Ölçüler JSON'da, "standart değil kabul" olarak belgelenir. `src/ext/smartblocks.js`. **6 g.**
- **Markup içe aktarma ve asistanı**: pdf.js `page.getAnnotations()` ile FreeText/Ink/Square/Circle/Polygon/Cloud/StrikeOut → MARKUP katmanı (yazar, tarih, metin XDATA'da); durum paneli; "Asist" düğmesi ajandan `propose_changes` alır; taranmış revizyonda kırmızı/mavi kalem HSV filtresi. `src/pdfimport.js`. **8 g.** Ajan (D3) gerekir.
- **Çizim hafızası**: proje bazlı yerel depo (IndexedDB `voltcad-memory`): journal özetleri, kabul/ret edilen öneriler, katman/sembol/kesit tercihleri, proje kabulleri. Önce anahtar kelime ve sayım; gömme/vektör arama sonra. **5 g.**
- **Tarama/eskizden CAD: yarı otomatik izleme asistanı**: `src/vectorize.worker.js`; opencv.js (Apache-2.0) eşikleme, eğiklik, inceltme + HoughLinesP/LSD; VTracer (MIT) polygon modu; Tesseract.js (Apache-2.0); 36 sembolden render edilen şablonlarla eşleme → BLOCKIFY. Her katman kullanıcı onaylı. **15 g.**
- **CUI genişletme**: `*^C^C` yineleme, küçük DIESEL alt kümesi, menü/araç çubuğu JSON (`voltcad.cui`), çalışma alanı kaydı. Ribbon ancak UI mimarisi izin verirse. **6 g.**
- **Python betikleri (Pyodide)**: worker'da tembel yükleme (~10 MB), `getApi()` → `voltcad` modülü, ağ ve dosya erişimi kapalı. **8 g.**
- **MCP sunucusu** (dış Claude/Claude Code VoltCAD'i sürebilsin): ajan araç şemaları yeniden kullanılır; yalnız 127.0.0.1, oturum başına rastgele belirteç, keyfî JS aracı yok, varsayılan kapalı. **4 g.**

*Görselleştirme ve performans*
- **Realistic / Conceptual / X-ray / gri görsel stiller**: MeshStandardMaterial + RoomEnvironment/PMREMGenerator, Gooch tonlama, saydam X-ray, isteğe bağlı gölge; malzeme önbelleği. `src/model3d.js`, `view3d.js`. **3 g.**
- **3B yakalama/ölçümü three-mesh-bvh ile hızlandırma** (kenar ortası, kesişim yakalama). **3 g.**
- **Walk / Fly** (PointerLockControls, FlyControls; göz yüksekliği 1,6 m birim duyarlı; çarpışma three-mesh-bvh capsule). **3 g.**
- **Malzeme ve ışık kütüphanesi** (`src/materials.js`, JSON; `.vcad` ve DXF2004 XDATA'da saklanır). **5 g.**
- **Yerel ilerlemeli render eklentisi** (`src/ext/render.js`, tembel import, three-gpu-pathtracer WebGPUPathTracer, sürümler tam sabit; WebGPU yoksa düğme gizli). **7 g.**
- **WebGL 2B hız modu** (`src/renderer-gl.js`, `renderer.js` ile aynı arayüz). dxf-viewer `DxfScene.js` tasarımı (MPL-2.0, atıfla): BatchingKey, blok instancing (≤1024 köşe düzleştir), origin ofseti. Çizgi tipi shader'da (mlightcad fikri), lineweight `LineSegments2.js`. Yazı, seçim, tutamaç ve PDF Canvas2D'de kalır. ≥200 bin nesnede veya kullanıcı ayarıyla açılır. **25 g.**
- **OffscreenCanvas ile 2B çizimi worker'da** (Dalga 2 worker taşımasından sonra; `document.js` değişiklik olayları postMessage ile). **10 g.**
- **WebXR VR görüntüleme** (yalnız tarayıcı/PWA sürümünde; Electron'da güvenilir değil). **4 g.**

*Platform ve iş birliği*
- **Mobil/dokunmatik PWA düzeni** (paneller çekmece, dokunmatik komut paleti, uzun bas = sağ tık; iOS bellek sınırı uyarısı) **8 g** + **mobil inceleme modu** (salt okuma, katman aç/kapa, ölçüm, yorum; paylaşım bağlantısı) **8 g**. İki rapor ayrı tahmin verdi; ortak düzen işi paylaşılırsa toplam azalabilir.
- **Web'de gerçek dosya erişimi + bulut depolama**: File System Access API (handle IndexedDB'de), sonra isteğe bağlı OneDrive (Graph + msal-browser, MIT), Google Drive (Picker + Drive v3, `drive.file`), Dropbox (Chooser/SDK, MIT); hepsi PKCE ile istemci tarafı OAuth. `src/cloud/*.js`. **6 g.**
- **macOS Electron paketi** (`dist:mac`, arm64 + x64, Cmd kısayolları; imza/notarization Apple hesabı + Mac CI ister). **3 g.**
- **Branch / merge**: `src/merge.js`, uid bazlı 3 yollu, alan düzeyinde birleştirme, çakışma listesi (Kart `merge_util.py` modeli, yalnız fikir); KARŞILAŞTIR arayüzü yeniden kullanılır. İleri aşama: nesne başına JSON klasörü + isomorphic-git (MIT). **12 g.**
- **Aktivite içgörüleri**: oplog'dan zaman çizelgesi, katman/pano bazında değişiklik ısı haritası, antet revizyon satırlarına otomatik yazma. **4 g.**

*Üretim (elektrik dışı ağırlıklılar en sonda)*
- **PDM-hafif**: antette revizyon geçmişi tablosu, `doc.meta.revisions[]`, durum makinesi draft → confirmed → released → undermodify → obsoleted (OdooPLM kavramı, kod değil), yayınlanmış revizyonda düzenleme kilidi; sembollere MALZEME_KODU/URETICI/SIPARIS_NO; `boq.js`'e kalem no + balon; ERP için sabit şemalı CSV/JSON. **8 g.**
- **Düğüm tabanlı görsel programlama (VoltCAD Grafik)**: önce veri modeli (`src/graph/model.js`, düz JSON), motor (`src/graph/engine.js`: Sverchok artımlı güncelleme, Rete NodeId önbelleği, longest-list/DataTree kuralları), elektrik düğümleri (armatür ızgarası → devre gruplama → gerilim düşümü). Editör kendi Canvas2D veya Rete v2 çekirdek. **15 g.**
- **FEAScript ile 2B bara kesiti ısıl doğrulaması** (Dalga 2 ısıl hesabının ikinci adımı). Efor raporda ayrıca verilmedi.
- **3B CAM (yüzey/waterline)**: OpenCAMLib Emscripten (LGPL-2.1) worker'da; ancak 3B mesh kaynağı oluştuktan sonra. Elektrik CAD için düşük öncelik. **15 g.**
- **Harici FEA köprüsü** (yalnız Electron): kullanıcının kurduğu ccx/ElmerSolver'ı `child_process` ile çağırma, `.inp` yazıcı (FreeCAD `writer.py` yapısı incelenerek, kod kopyalanmadan), `.frd` okuyucu, three.js renk haritası. **20 g.**

### Dalga 5 — Ürün kararı, sunucu veya ek araştırma gerekenler

İlk taslakta bu dalgada duran AI, SECURELOAD, ACTION RECORDER, SYSVARMONITOR, macOS, mobil, bulut depolama ve CAM/FEA/görsel programlama/render maddeleri sonradan araştırıldı ve Dalga 2–4'e yerleştirildi. Kalanlar:

1. **AI'da kalan araştırma.** Zoo/KCL incelemesi. Çevrimdışı/yerel model seçeneği (aynı kalitede yerel model Electron'da gerçekçi görünmüyor; bkz. Bölüm 5). Sembol tanıma için VoltCAD'in kendi etiketli veri seti (kendi DXF'lerinden sentetik render).
2. **Gerçek zamanlı iş birliği (ürün kararı).** Plan hazır: `src/collab/` (crdt-adapter.js + binding.js); Y.Doc içinde `entities` (uid → JSON, nesne başına LWW, Excalidraw modeli), kesirli indeksli sıra, awareness (imleç, seçim, aktif komut); kısıtlar uzak değişiklikten sonra yerelde yeniden çözülür; önce y-webrtc/BroadcastChannel (sunucusuz), sonra y-websocket aktarıcı; URL `#` kısmında anahtarla uçtan uca şifreleme; yumuşak nesne kilidi. **25 g.** VoltCAD şu an bilinçli olarak sunucusuz; bu karar ürün sahibinde.
3. **Sunucu otoriter senkron ve kurumsal bulut (uzak gelecek).** Kendi GPL sunucusu: oda başına süreç, push/rebase (tldraw modeli, yalnız fikir), kalıcı oplog, hesaplar, izinler, denetim günlüğü, sunucuda DWG önizleme; Speckle bağlayıcısı. **40 g.**
4. **Eklenti pazarı.** JSON katalog (GitHub'da `catalog.json` + imzalı sürüm varlıkları), CI doğrulaması, "resmî değildir" uyarısı, uygulama içi "Eklentiler" sekmesi. **15 g.** Ödeme ve kullanıcı yorumları arka uç ister.
5. **Bulut render / sunucuda ön ayrıştırma.** GLB üzerine Blender headless Cycles kuyruğu veya mlightcad tarzı sunucu ön ayrıştırma. **15 g.** "Dosya sunucuya gitmez" ilkesini bozar; ancak opsiyonel olabilir.
6. **Arayüz modları** (Klasik/Modern/AI/Mühendislik) ve ribbon.
7. **Endüstri araç setleri** (Mimari, Mekanik, Map, Plant, raster düzenleme), **kinematik**, **kablo kesim listesi**. Kalıp tasarımı, CFD ve 5 eksen CNC kapsam dışı (bkz. Bölüm 5). Elektrik odaklı ürün için bunların çoğu entegrasyon yoluyla çözülmeli.

---

## 5. Dürüst Sınırlar

Nottaki şu maddeler bu yığın (JS + WASM + Electron) ve bu ekiple (tek geliştirici + AI) **"kusursuz"** yapılamaz.

| Madde | Neden | Bunun yerine öneri |
|---|---|---|
| DWG yazma (AutoCAD kalitesinde) | Biçim kapalı ve belgesiz. LibreDWG yazma desteği beta: r2004 2026-06'da, r2007 2026-11'de eklendi. Dinamik blok, ACAD_TABLE, MLEADER, ilişkisellik ve ACIS korunamaz. | r2000 (sonra r2004) "deneysel" etiketiyle sunulsun. Kabul testi ODA File Converter ile yapılsın. Varsayılan değişim biçimi DXF 2004 kalsın. ODA kalitesi yalnız ticari ODA SDK ile elde edilebilir. |
| ACIS/3DSOLID/REGION yazma, tam ACIS okuma | ACIS tescilli bir çekirdek. Açık kaynak ACIS yazıcı yok. | Okuma: düzlemsel ve analitik yüzeyler; desteklenmeyenler sayılıp bildirilsin. Yazma: POLYFACE/3DFACE veya HATCH/polyline. |
| AutoCAD dinamik bloklarının birebir uyumu | AcDbDynamicBlock* belgesiz. | VoltCAD kendi parametrik bloklarını kullansın; DXF'e çözülmüş anonim blok + XDATA yazılsın. |
| AutoCAD parametrik verisi (ACDBASSOCNETWORK) | Belgesiz; libredwg-web desteklemiyor. | Kısıtlar `.vcad` ve özel XRECORD'da saklansın. AutoCAD'de görünmeyecekleri belgelensin. |
| Kısıt çözücünün her zaman "doğru" dalı seçmesi | Doğrusal olmayan sistemlerin birden çok çözümü var. Ticari D-Cubed bile sezgisel yöntem kullanıyor. | İyi başlangıç tahmini, sürükleme ağırlıkları, net çelişki teşhisi ve geri alma. |
| Topolojik adlandırma | FreeCAD 1.0 ve Onshape'te bile tam çözülmedi. | Referanslar datum ve 2B kimliklerle sınırlansın; sorgu + eleman haritası kullanılsın; kopan referans işaretlensin. |
| Tam B-rep + hibrit doğrudan modelleme (SolidWorks/Fusion düzeyi), G2/G3 yüzeyler | OCCT WASM ağır. Fillet/offset hataları OCCT'nin kendi sınırları. Yıllar süren ekip işi. | Manifold ile 2½B ilişkili katılar. İhtiyaç olursa OCCT eklentisi. Sınıf-A yüzey kapsam dışı. |
| Yaylı boolean/ofsetin her kenar durumunda %100 sağlamlığı | Kayan nokta. Teğet temas, sıfır genişlik, büyük UTM koordinatları sorun çıkarır. | Test edilmiş tolerans politikası + geri alınabilir işlem + yedek motor (Clipper2). |
| Gerçek çok iş parçacıklı düzenleme çekirdeği | JS'te paylaşımlı bellekli düzenleme pratik değil. SharedArrayBuffer COOP/COEP gerektiriyor. | Hesaplar worker'a; belge durumu tek yazarda (ana iş parçacığında) kalsın. |
| Mevzuat uyumunun "garanti" edilmesi | Yönetmelikler makinece okunur değil ve sık değişiyor. TS/IEC metinleri telifli. Mekânsal yangın kuralları mimari model istiyor. | "Kural setine göre denetim + madde referansı". Sorumluluk proje müellifinde. Kural setleri kullanıcı tarafından güncellenebilir olsun. |
| Kesin karbon ve maliyet | Türkiye'ye özgü, lisansı uygun EPD ve fiyat verisi az. | Veriyi kullanıcı içe aktarsın; her satırda kaynak ve belirsizlik gösterilsin. |
| Tam BIM (native IFC, Revit/ArchiCAD düzeyi), iki yönlü tam senkron | FreeCAD'in yıllarca süren birleşme serüveni bunun ölçeğini gösteriyor. Parametrik mimari aileler geri dönmüyor. | Elektrik nesnelerinin IFC4 dışa aktarımı + mimari IFC'nin salt okunur altlık olarak alınması + "fark + onay" senkronu. |
| DGN V8, RCP/RCS, E57 | Kapalı biçimler veya olgun JS kütüphanesi yok. | V7 için GDAL. Diğerlerinde kullanıcıya dönüştürme önerilsin (MicroStation → DWG, PDAL ile E57 → LAZ). |
| Sheet Set (.dst), TrustedDWG, .dws yazma | Kapalı biçim veya DWG yazma gerekiyor. | VoltCAD'e özgü `.vcset`. DWG'nin son kaydeden bilgisi yalnız gösterilsin; Autodesk markası kullanılmasın. |
| Annotative nesnelerin ve native MLEADER'ın DXF'e yazılması | Autodesk dışı uygulamalarda uyumsuzluk yaygın (ezdxf belgesi de söylüyor). | Kayıtta LEADER+MTEXT ve sabit boyut varsayılan olsun. Native yazım isteğe bağlı. |
| PDFIMPORT'ta anlam kurtarma, SHX yazı tanıma | PDF'te ölçü ve blok anlamı yok. | Yalnız "aptal" geometri + OCG katmanları. SHX → metin dönüşümü yalnız sezgisel. |
| Kinematik, Plant 3D | Her biri ayrı bir ürün alanı; bu çalışmada araştırılmadı. | Entegrasyon ve dışa aktarma. Ayrıntılı üretim/simülasyon sınırları aşağıdaki satırlarda. |
| 5 eksen eşzamanlı CNC ve çarpışma denetimli takım yolu | Ticari CAM'lerin onlarca adam-yılı; Kiri:Moto bile 4.5.0'da yol planlamayı baştan yazdı. Makine kinematiği, tutucu çarpışması ve post-processor doğrulaması gerçek makinede test ister. **Hatalı G-code makine ve insan güvenliği riskidir.** | Yalnız 2.5B pano/ön panel CAM (Dalga 3); G-code "önizle ve makinede kuru çalıştır" uyarısıyla. 3B CAM yalnız OpenCAMLib ile ve düşük öncelikte. |
| Kalıp tasarımı, 3B katıdan sac metal açınımı | B-rep/katı çekirdek yok; opencascade.js (LGPL-2.1, WASM ~30–60 MB, 2023'ten beri güncellenmemiş) eklense de büyük mimari değişiklik. | Kalıp kapsam dışı. Sac metal yalnız 2B bükme profilinden (bara, pano kapağı). |
| Genel FEA / CFD / topoloji optimizasyonu | Bakımlı bir CalculiX/Elmer WASM portu bulunamadı. CalculiX GPL-2.0-only olduğundan GPL-3 koda gömülemez. Ağ üretimi ve doğrulanmış çözücü olmadan sonuç mühendislik sorumluluğu taşıyamaz. | Standart tabanlı analitik hesaplar (IEC TR 60890 pano ısınması, bara sıcaklık artışı); küçük 2B iletim modelleri (FEAScript); Electron'da kullanıcının kurduğu ccx/Elmer'i çağıran köprü. |
| Tam PLM/ERP (çok kullanıcılı onay, yetki, check-in/out, ERP senkronu) | Sunucu ve veritabanı ister; mevcut "dosyalar tarayıcıda işlenir" mimarisiyle çelişir. | Dosya içi revizyon meta verisi + basit durum makinesi + CSV/JSON dışa aktarım + dosya kilidi. |
| 3B baskı dilimleyici | PrusaSlicer ve CuraEngine AGPL-3.0 (VoltCAD AGPL'ye geçmedikçe kod alınamaz). Kiri:Moto'nun MIT lisansı dosya başlıklarıyla çelişiyor. | STL/OBJ/3MF dışa aktarma + harici dilimleyici (PrusaSlicer, Cura, Kiri:Moto). |
| Grasshopper düzeyinde düğüm ekosistemi | Yüzlerce düğüm, NURBS çekirdeği ve topluluk eklentileri ister. | Elektrik odaklı 30–50 düğümlük sınırlı set. |
| Gerçek zamanlı bulut iş birliği ("kilitsiz ve kusursuz") | CRDT/LWW, iki kişi aynı polyline'ı veya aynı kısıt zincirini aynı anda düzenlerse birinin değişikliğini sessizce ezer ya da geçerli ama anlamsız geometri üretir. Kısıt çözücü ve pano hesapları dağıtık ortamda deterministik yeniden çözüm ister. Sunucu, kimlik, işletme (uptime, yedek, KVKK/GDPR) gerektirir; "dosya tarayıcıda kalır" ilkesiyle çelişir. | Önce yerel sürümler, fark, dosya kilidi ve yorum dosyası (BCF). Sonra isteğe bağlı, uçtan uca şifreli aktarıcıyla Yjs; yumuşak nesne kilidi. Ürün kararı gerekir. |
| DWG üzerinde Git benzeri merge | VoltCAD DWG yazamıyor; DXF yazıcı handle'ları yeniden numaralıyor. AutoCAD'de WBLOCK, kopyala-yapıştır, EXPLODE handle'ı değiştirir; bu durumda eşleme sezgisel (geometri yakınlığı) olur ve %100 doğru olamaz. | Kalıcı uid (XDATA) + içerik özeti + toleranslı geometri eşleme; belirsiz eşleşmeler kullanıcıya gösterilsin. |
| Görsel fark (DWG Compare) | ACIS katıları, proxy nesneler ve SHX şekilleri okunamadığı için bunlarda fark yalnız "var/yok" düzeyinde kalır. | Bu sınır fark raporunda açıkça yazılsın. |
| Bulut depolama ve yorum → görev akışı | Graph/Drive/Dropbox uygulama kaydı, OAuth onay ekranı doğrulaması (Google'da hassas kapsam incelemesi) ve API bakımı ister; kurumsal kiracılarda yönetici onayı gerekebilir. Bildirim, e-posta ve Jira/Linear entegrasyonu arka uç ister. | Önce File System Access API (senkron klasörlerle çalışır). Yorumlar `.vcad` içinde ve BCF olarak; gerçek görev takibi sonraya. |
| .NET, ARX, VBA, ActiveX/COM | Bu yığında olamaz. AutoCAD için yazılmış .NET eklentileri hiçbir zaman çalışmaz. | LISP/DCL + JS eklenti API'si + (Pyodide ile) Python + MCP. |
| AutoLISP uyumu | VoltCAD'in LISP'i bir alt kümedir; vlax-invoke ile COM, reactor'lar ve ObjectDBX kullanan karmaşık kütüphaneler çalışmaz. | Desteklenen fonksiyon listesi belgelensin; desteklenmeyen çağrıda açık hata verilsin. |
| Doğal dil ajanının "doğru" çalışması | Olasılıklıdır; yanlış nesne seçebilir. Bulut LLM'e bağımlıdır (ağ, ücret, gizlilik: çizim verisi sağlayıcıya gider). Aynı kalitede çevrimdışı ve ücretsiz yerel model Electron içinde gerçekçi değil. | "Otomatik uygula" yok: her zaman önizleme + onay + tek geri alma. Gönderilen veri kullanıcıya gösterilsin; anahtar kullanıcının. |
| Eskiz/taramadan "katmanlı akıllı CAD"e tam otomatik dönüşüm | Hiçbir açık kaynak projede güvenilir değil. Klasik CV gürültüde kırılıyor; derin öğrenme modelleri (CubiCasa5K, CAD-Recode, Text2CAD) eğitildikleri stile bağlı ve ticari olmayan lisanslı. Kendi model ve veri olmadan sembol tanıma doğruluğu sınırlı. | Kullanıcı onaylı, yarı otomatik izleme asistanı. |
| Smart Blocks benzerlik tespiti | Tolerans tabanlı; farklı detay seviyesindeki veya kısmen silinmiş semboller kaçabilir, yanlış eşleşme olabilir. | Önizlemede eşleşenler renkli gösterilsin; toplu dönüşüm tek geri alma. |
| Eklenti pazarı ve üçüncü taraf eklenti güvenliği | Ödeme, hesap, kötü amaçlı kod incelemesi ve barındırma ister. Tarayıcıda çalışan üçüncü taraf JS, iframe/worker yalıtımına rağmen tam güvenli sayılamaz. | GitHub tabanlı ücretsiz katalog + imza + izin manifesti + CI taraması. |
| GPU 2B renderer'ın Canvas2D ile birebir aynı görünmesi | Çizgi tipleri, lineweight uç/birleşim şekilleri, SHX/TTF yazı ve tarama desenleri GPU'da yaklaşık olur (dxf-viewer bu yüzden linetype ve paper space'i hiç yapmadı). "Milyonlarca nesne + tam sadakat" aynı anda garanti edilemez. | Canvas2D referans ve çıktı yolu olarak kalsın; GPU yalnız "hız modu". |
| DWG açılışının hızlanması | Darboğaz (≈18 sn) libredwg WASM ayrıştırmasında. Worker/GPU çalışması bunu kısaltmaz, yalnız arayüzü bloklamaz. Gerçek hızlanma libredwg dönüştürmesini değiştirmeyi veya ticari/sunucu ayrıştırıcıyı gerektirir. | "convert" JSON ağacı yerine doğrudan tipli dizi; ilerleme göstergesi. |
| Gerçek zamanlı ışın izleme, VR, Mac, mobil | Işın izleme tarayıcıda yalnız WebGPU ile ve ilerlemeli; three-gpu-pathtracer'ın WebGPU yolu kendi README'sine göre kararlı değil, API 4 yılda 3 kez değişti. Electron'da WebXR güvenilir değil. İmzalı/notarize Mac paketi Apple hesabı ve Mac donanımı/CI ister. iOS Safari bellek sınırı (~1–2 GB) nedeniyle 300 bin nesnelik çizimler (443 MB JS yığını) telefonda açılamayabilir. | Render opsiyonel eklenti; VR yalnız tarayıcıda; Mac önce imzasız/PWA; mobilde büyük dosya uyarısı ve inceleme modu. |
| Bulut render | Sunucu, hesap, maliyet ve gizlilik politikası değişikliği ister. | GLB dışa aktarma + kullanıcının kendi Blender/Cycles'ı. |

Ek doğruluk notu: Aşağıdakiler bu çalışmada **doğrulanmadı**; kullanmadan önce npm veya depo üzerinden kontrol edilip `package.json`'a tam sürümle sabitlenmeli.
- Paket sürümleri: manifold-3d 3.5.5, occt-wasm 5.18.6, web-ifc 0.0.81, @thatopen 3.6.x, loaders.gl 4.5.5/5.0.2, copc 0.0.9, libredwg-web 0.9.5.
- Proje iddiaları: OpenSCAD'in Ağustos 2025'te Manifold'u varsayılan yapması, QElectroTech 0.100 tarihi, maker.js'in 2026 etkinliği.
- Yeni raporlardaki sürümler: clipper2-js 1.2.4, clipper2-wasm 0.4.0 (üretim raporu npm'den aldığını söylüyor; bu belgede ayrıca kontrol edilmedi).
- Yeni raporlardaki lisans belirsizlikleri:
  - Kiri:Moto: kök MIT, dosya başlıkları "All Rights Reserved". Yazardan teyit gerekiyor.
  - OdooPLM: AGPL-3.0 / LGPL-3 / "All Rights Reserved" çelişkisi.
  - CADmium: LICENSE dosyası yok.
  - Potrace JS portu (kilobtye): sürümsüz "GPL"; "or later" teyit edilmeli.
  - three-mesh-bvh: MIT biliniyor, LICENSE açılmadı.
  - Sverchok ve FreeCAD: "or later" ibaresi dosya başlığından ayrıca kontrol edilmeli.
  - LibreCAD: dosya bazında "or later" değişken.
- Yeni raporlardaki tarih ve iç mimari iddiaları (rapor kaynağına dayanıyor, bu belgede yeniden kontrol edilmedi): Kiri:Moto 4.5.0 (2025-12) ve 4.6–4.7 (2026) sürüm içerikleri; FreeCAD libarea Clipper2 göçü (2026-08); three-gpu-pathtracer 0.0.25 (2026-09-28); CADmium "TMLR 2026" ve CAD-Recode "ICCV 2025"; ComfyUI ADR ECS-0008 (2026). Fragments 2.x worker/döşeme LOD ayrıntıları ve mlightcad linetype shader dosyaları **doğrulanmadı**.
- Bu araştırmada GitHub API hız sınırına takılındığı için bazı lisanslar API yerine ham LICENSE dosyalarından okundu.

---

## 6. Lisans Uyarıları

1. **VoltCAD lisansı GPL-3.0-or-later.** Bu lisans korunmalı. Aşağıdaki koşullar bu temele göre yazıldı.
2. **Kopyalanabilir (atıfla, telif başlıkları korunarak):**
   - GPL-3.0+: QCAD CE, SolveSpace, jscut. Sverchok (GPL-3.0; "or later" dosya başlığından teyit edilmeli). ComfyUI_frontend (GPL-3.0).
   - GPL-2.0-or-later: QElectroTech, KiCad, libdxfrw, Potrace (orijinal). Potrace JS portu (kilobtye) yalnız "GPL" diyor; port yazarından teyit alınmadan kopyalanmamalı.
   - LGPL-2.1+/3.0+: FreeCAD (CAM/libarea Adaptive, SheetMetal dahil), PlaneGCS, IfcOpenShell çekirdeği ve IfcDiff (LGPL-3.0), OCCT, OpenCAMLib (LGPL-2.1).
   - MIT: ezdxf, CavalierContours, replicad, CascadeStudio, three-edge-projection, verb, three.js, three-gpu-pathtracer, three-mesh-bvh (LICENSE açılmadı), Fragments, VTracer, Yjs (+ y-websocket, y-indexeddb), Automerge, Loro, Excalidraw (+ excalidraw-room), isomorphic-git, Rete.js, litegraph.js, FEAScript, blender-mcp, freecad-mcp.
   - Apache-2.0: maker.js, Manifold, build123d, Anthropic TypeScript SDK, OpenCV.js, Tesseract.js, Nodi v1 (arşiv), Speckle (Enterprise dizinleri hariç). MCP TypeScript SDK MIT'ten Apache-2.0'a geçiş sürecinde; ikisi de uyumlu. NOTICE dosyası korunmalı; uyum tek yönlü (Apache → GPL-3).
   - BSD-2/3: Potree, pandapower.
   - BSL-1.0: Clipper2 (clipper2-js, clipper2-wasm).
3. **Kopyalanamaz, yalnız incelenir (temiz oda yeniden yazımı):**
   - **LibreCAD (GPL-2.0-only).**
   - **JSketcher** (telif devri şartlı değiştirilmiş MIT).
   - **Chili3D ana proje (AGPL-3.0).** AGPL kod alınırsa VoltCAD'in AGPL'ye geçmesi gerekir. `cpp/` katmanının LGPL-3 olduğu yalnız README'de yazıyor; dizin LICENSE'ı kontrol edilmeden kullanılmamalı.
   - DocDoku (AGPL).
   - **xeokit-sdk (AGPL-3.0).** Yalnız mimari fikirler (RTC, DTX); tek satır kod alınmamalı. Ticari lisansı VoltCAD'in GPL dağıtımına uymaz.
   - PrusaSlicer, CuraEngine, LaserWeb4 (AGPL-3.0).
   - **CalculiX (GPL-2.0-only).** GPL-3 VoltCAD'e gömülemez, WASM olarak bağlanamaz. Yalnız kullanıcının kurduğu ayrı program olarak çağrılabilir ("aggregate").
   - **Kart (GPL-2.0 + linking exception, "or later" yok).**
   - Kiri:Moto: kök MIT, ama dosya başlıkları "All Rights Reserved". Yazar teyidi gelene kadar yalnız incelenir.
   - OdooPLM: lisans beyanları çelişkili (AGPL-3.0 / LGPL-3 / "All Rights Reserved").
   - CADmium: lisans dosyası yok; kullanılamaz.
   - Speckle'ın `workspaces/` ve `gatekeeper/` dizinleri (Speckle Enterprise Edition).
   - Onshape (tescilli).
   - tldraw (özel lisans; 2023–2024'te MIT'ten değişti).
   - QCAD Pro eklentileri (kapalı).
   - LibreCAD 2 eklenti arayüzü (`document_interface.h`): depo GPL-2.0 ilan ettiği için fikir alınır, kod alınmaz.
4. **LibreDWG / libredwg-web (GPL-3):** Uyumlu. Çatallanmış derleme yapılırsa (DWG yazma) kaynak kodu ve derleme betikleri yayımlanmalı. FSF telifine ait kodda değişiklikler upstream'e gönderilmeli.
5. **ODA (Open Design Alliance):** Ticari ve tescilli. Kodu hiçbir biçimde kullanılmamalı. Yalnız kullanıcının makinesindeki ücretsiz ODA File Converter harici test aracı olarak anılabilir; VoltCAD ile dağıtılmamalı.
6. **LGPL WASM (OCCT, opencascade.js, occt-wasm, occt-import-js, planegcs, gdal3.js, OpenCAMLib):**
   - GPL-3 projede kullanılabilir.
   - Electron paketinde WASM ayrı ve değiştirilebilir dosya olarak durmalı.
   - LGPL bildirimi ve kaynak bağlantısı README/NOTICE'a eklenmeli.
   - planegcs'te LGPL-2.0+ ve 2.1 beyanları tutarsız; kontrol edilmeli.
7. **MPL-2.0 (web-ifc, dxf-viewer, Pyodide):**
   - Pyodide ayrı dosya olarak tembel yüklenirse GPL ile birleştirilebilir.
   - dxf-viewer'dan (`DxfScene.js` vb.) taşınan dosyalar MPL başlığı ve atıfla ayrı dosya olarak kalmalı.
   - Dosya düzeyinde copyleft. Bölüm 3.3 sayesinde GPL ile birleştirilebilir.
   - Değiştirilen MPL dosyaları MPL olarak kalmalı.
   - En temiz yol: değiştirmeden bağımlılık olarak kullanmak.
8. **CC BY-ND (buildingSMART IDS şeması):** Değiştirilip yeniden dağıtılamaz. Yalnız okunur ve atıfla dahil edilir.
9. **Veri lisansları:**
   - AutoCAD `acad.pat` desenleri Autodesk telifli olabilir; kopyalanmamalı. QCAD (GPL-3) veya bağımsız tanımlanmış desenler kullanılmalı.
   - TS/IEC standart metinleri ve yönetmelik metinleri programa gömülmemeli; yalnız madde numarası ve kendi ifademiz.
   - Birim fiyat listeleri ve EPD/karbon veritabanlarının (ÖKOBAUDAT, EC3 vb.) lisansları doğrulanmadı. Veri kullanıcı tarafından içe aktarılmalı.
   - Esri/ArcGIS karo servisleri kullanım şartı ve API anahtarı gerektirir.
   - **Model ve veri seti lisansları koddan daha kritik.** CubiCasa5K ve CAD-Recode CC BY-NC 4.0, Text2CAD CC BY-NC-SA 4.0: ticari olmayan lisanslar; ne model ağırlıkları ne veri seti VoltCAD'e alınabilir. Sembol tanıma için VoltCAD kendi verisini üretmeli. FloorplanTransformation (MIT) yalnız yöntem olarak incelenebilir.
   - **Bulut LLM ve bulut depolama:** API anahtarları ve OAuth istemci kimlikleri koda gömülmemeli; anahtar Electron `safeStorage`'da, kullanıcıya ait olmalı. Çizim verisinin LLM sağlayıcısına gittiği kullanıcıya açıkça söylenmeli (KVKK/GDPR).
10. **Her yeni bağımlılık için kontrol listesi:**
    - SPDX lisansını LICENSE dosyasından doğrula.
    - Sürümü `package.json`'da tam sabitle.
    - `NOTICE` / `THIRD_PARTY_LICENSES` dosyasına ekle.
    - Kod taşıyorsan dosya başına telif ve kaynak URL'si yaz.
