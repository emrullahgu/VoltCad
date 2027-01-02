# Kaydetme, açma ve dışa aktarma akışı (Ü2.5)

**Dosyalar:** `src/savefmt.js` (biçimler, adlar, sürüm etiketi, kayıp satırları — saf mantık), `src/savedrawing.js` (kayıt akışı, uyarı pencereleri), `src/ext/filecmds.js` (komutlar ve sistem değişkenleri), `src/ui/recentdlg.js` (son dosyalar), `src/ext/cmdwrap.js` (OPEN, NEW, SAVE, SAVEAS, CLOSE), `electron/platform.cjs` ve `electron/main.cjs` (pencere kapatma sorusu). Testler: `tests/u2-5-kayit.test.js`, `tests/electron-platform.test.js`. Yazma güvenliği (.bak, atomik yazma, kilit): [savesafe](savesafe.md).

## Kaydet (Ctrl+S, QSAVE) nereye yazar?

| Çizim | Hedef |
|---|---|
| Yeni çizim | Ad sorulur; biçim `SAVEFORMAT` (varsayılan DXF 2004). Çizimde pano ya da hesap verisi varsa önce VoltCAD projesi (.vcad) önerilir; DXF bu veriyi taşımaz |
| DWG'den açıldı, `DWGCTRLS` = 0 (varsayılan) | Ayrı DXF dosyası (`pano_rev.dxf` önerilir). **Kaynak DWG'ye dokunulmaz.** İlk kayıtta bu açıkça anlatılır |
| DWG'den açıldı, `DWGCTRLS` = 1 | DWG'nin kendisi, özgün sürümüyle ([dwg-yerinde](dwg-yerinde.md)) |
| DXF'ten açıldı | Aynı DXF, kendi sürümüyle. Sürüm değişecekse (ör. R12, R14), nesne kaybı varsa ya da yedek kapalıysa (`ISAVEBAK` = 0) önce sorulur |
| .vcad açıldı | Aynı .vcad (kayıpsız) |
| Daha önce kaydedildi | Son kaydedilen dosya, **aynı biçimde** (R12 kaydedilen çizim R12 kalır) |

Kaydet düğmesinin ipucu hedef dosyayı ve biçimi gösterir. Kayıttan sonra ileti şunları söyler: tam yol, gerçek biçim (sürüm yazılan içerikten okunur), özgün DWG'nin değişmediği ve yazılamayan nesneler. Çizim bundan sonra kaydedilen dosyadır: başlık ve `DWGNAME` ona göre değişir.

Çizim sekmeleri ([dosya-sekmeleri](dosya-sekmeleri.md)) açıkken bağlı dosya, biçim, kabul edilen kayıplar, "yeni çizim" işareti ve diskteki içeriğin özeti her çizim için ayrı tutulur (`createSaver` içindeki `stateOf(doc)`). Kayıt sürerken sekme değişmez.

## Biçimler (Farklı kaydet, Ctrl+Shift+S, SAVE, SAVEAS)

| Seçenek | Not |
|---|---|
| DXF 2018, 2013, 2010, 2007 | Yeni çizimden de yazılır; yazılar UTF-8. AutoCAD'de henüz denetlenmedi: [dxf-surumleri](dxf-surumleri.md) |
| DXF 2004 | Önerilen değişim biçimi ve varsayılan. DXF 2000 ya da 2004'ten açılan çizimde özgün sürüm korunur; daha yenisinden açılan çizim 2004'e çevrilir |
| DXF R12 | Yalnız model uzayı. Güzergâhların devre bilgisi yazılmaz (etiketi olan güzergâh yeniden tanınır), gizli nesneler dondurulmuş `GIZLI-NESNELER` katmanına yazılır; ikisi de kaydetmeden önce söylenir. Çizgi tipleri (nesnenin ölçeği ayrı bir tip olarak), `$LTSCALE`, yazı stilleri, öznitelik hizalaması, kotlar, çokgen ağları ve LIMITS yazılır. XDATA ve uzantı sözlükleri taşınmaz; sayıları sorulurken gösterilir. Yazı, tarama, ölçü, eğri dönüştürülür; XLINE, RAY, katılar ve resimler yazılmaz (yazmadan önce sorulur). Eklemesi olmayan blok tanımları da yazılır. R12'nin taşıyamadığı çizim birimi, yazdırılmayan katman, çizgi kalınlığı, gerçek renk, saydamlık ve gruplar kaydetmeden önce bildirilir; birim dosyanın başında açıklama satırıyla (999) saklanır, yalnız VoltCAD geri okur. |
| VoltCAD projesi (.vcad) | Kayıpsız |
| DWG (özgün sürüm) | Yalnız DWG'den açılan ve yerinde kaydedilebilen çizimde. AutoCAD'de henüz denetlenmedi |
| DWG R2000 (deneysel) | Kopya yazar; çizim kaydedilmiş sayılmaz. AutoCAD'de henüz denetlenmedi |

Yalnız yazıcısı olan biçimler listelenir. .dwg adına DXF içeriği yazılmaz. Kayıt penceresinde DXF yerine .vcad adı (ya da .vcad yerine .dxf adı) seçilirse dosyaya o uzantının içeriği yazılır; DXF'in taşıyamadığı veriler önce sorulur. Seçilen ad başka bir uzantı taşıyorsa çizim kaydedilmiş sayılmaz ve uyarı verilir.

## DXF'in taşımadığı VoltCAD verisi
Pano cetvelleri ve devreleri, ağ modeli, revizyon kayıtları, aydınlatma sonuçları ve sahneleri, acil aydınlatma kayıtları, şema makroları gibi çizimle saklanan veriler yalnız `.vcad` dosyasındadır. DXF'e (her sürüm) ya da DWG'ye kaydederken bunlar varsa yazmadan önce adlarıyla sorulur; aynı çizim aynı biçimde yeniden kaydedilince bir daha sorulmaz. Pano verisi varsa soruda `.vcad` önerilir; yeni çizimde de önce `.vcad` gelir. Yalnız ayar olanlar (kısa devre ayarları, çapraz referans ayarları, özel ölçek listesi gibi) kayıt iletisinde söylenir. Kullanılmayan blok görünürlük durumları da DXF'e yazılmaz ve adıyla bildirilir.

<!-- geliştirici -->Sınıflama `src/docdata.js` içindedir. `registerNativeHook` ile yeni bir veri eklenince orada ve `tests/bulgu-kayit-alan.test.js` tablolarında yeri belirtilmelidir; belirtilmezse sınama düşer.<!-- /geliştirici --> <!-- geliştirici -->Aynı sınama belgeye yazılan her yeni alanı (`doc._x`, `doc.vcX`) kaynak koddan bulur ve `.vcad` ile saklandığını denetler.<!-- /geliştirici -->

## Kaydedilmemiş değişiklikler
CLOSE, CLOSEALL, QUIT ve pencere kapatma üç seçenek sunar: **Kaydet**, **Hayır, kaydetme**, **Vazgeç**. NEW, OPEN ve son dosyalar yeni sekme açtığı için sormaz; sekmesiz sürümde (web görüntüleyici) onlar da sorar. Kaydetmekten vazgeçilir ya da kayıt başarısız olursa çizim açık kalır. Diskte değişen dosya yeniden açılıyorsa üzerine yazma yerine "Farklı kaydet" sunulur. Tarayıcı sekmesi kapanırken yalnız tarayıcının kendi uyarısı gösterilebilir.

Çizimle birlikte saklanan bir ayar değişince de sorulur: LTSCALE, PSLTSCALE, CELTYPE, CELTSCALE, CELWEIGHT, CETRANSPARENCY, CLAYER, CECOLOR, TEXTSIZE, USERI1–5, USERR1–5, INSBASE, DIMASSOC, CMLEADERSTYLE, ACISTESS ve INSUNITS gibi. `.vcad` çiziminde model alanının UCS'si de saklanır ve UCS komutuyla değişince sorulur; DXF ve DWG çizimde saklanmadığı için sorulmaz. İnceleme modunda geçerli katman seçimi sorulmaz. Aynı değeri yeniden vermek soru açmaz. Dosyadaki TEXTSIZE açılışta geçerli olur; dokunulmamış varsayılan (2,5 ya da 0,2) sayılmaz, yazı yüksekliği o zaman görünüme göre seçilir (`.vcad`'de verilmiş her değer korunur). Çizime yazılmayan ayarlar (ORTHOMODE, GRIDMODE, SNAPMODE, SNAPSTYL, SNAPANG…) sorulmaz.

Masaüstünde aynı dosyaya yazmadan önce diskteki içerik denetlenir: dosya açıldıktan ya da son kaydedildikten sonra başkası tarafından değiştirildiyse Vazgeç / Üzerine yaz / Farklı kaydet sorulur. Kayıt sürerken başka bir çizim açılırsa yazılan dosya önceki çizimindir; yeni çizim o dosyaya bağlanmaz. `doc.dirty` izlenir (`watchDirty`): eklenti yalnız `doc.dirty = true` yazsa da başlık işareti ve kapanış sorusu güncellenir.

## Komutlar
| Komut | Takma ad | Ne yapar |
|---|---|---|
| EXPORT | `EXP`, `DIŞAAKTAR` | Kopya yazar (DXF, .vcad, DWG R2000, PDF, SVG, PNG ve eklenti biçimleri). Açık çizimin adı ve kayıt durumu değişmez |
| SAVEALL | `TÜMÜNÜKAYDET` | Bütün sekmelerdeki değişen çizimleri sırayla kaydeder; birinde vazgeçilirse o çizimde durur |
| NEW, QNEW | `YENİ`, `HIZLIYENİ` | NEW şablon sorar, QNEW varsayılan şablonu sormadan kullanır: [sablonlar](sablonlar.md) |
| SAVETEMPLATE | `ŞABLONKAYDET` | Çizimi şablon olarak kaydeder |
| QUIT, EXIT | `ÇIKIŞ` | Pencereyi kapatır (kaydedilmemiş her çizim için sorar) |
| -SAVEAS, -OPEN | `-FARKLIKAYDET`, `-DOSYAAÇ` | Komut satırı biçimi; `FILEDIA` = 0 iken SAVEAS ve OPEN bunları çalıştırır. `~` pencereyi açar. DWG R2000 seçeneği `DWG2000` adıyla listelenir (`2000` ve `DWG` de geçerlidir); DXF 2000 yazılmaz |
| RECENTFILES | `SONDOSYALAR` | Son dosyalar; listeden çıkarma ve temizleme |

LISP / betik: `(command "SAVEAS" "2004" "C:/is/pano.dxf")`. Biçim `2018`, `2013`, `2010`, `2007`, `2004`, `R12` ya da `VCAD`; yazma izni sorulur. Betikten QSAVE bilgi pencerelerini atlar, ama açılan DXF'in sürümü ya da içeriği değişecekse yine sorar.

## Sistem değişkenleri
| Ad | Varsayılan | Anlamı |
|---|---|---|
| `FILEDIA` | 1 | 0: dosya adı ve biçim komut satırından sorulur |
| `SAVEFORMAT` | DXF2004 | Yeni çizimlerin biçimi: DXF2018, DXF2013, DXF2010, DXF2007, DXF2004, DXFR12, VCAD (DWG seçilemez). Seçenekler > Aç ve kaydet'te de vardır |
| `DWGSAVENOTICE` | 1 | DWG çizimin ilk kaydındaki açıklama |
| `DBMOD` | salt okunur | 0: kaydedilmemiş değişiklik yok; 1: var (AutoCAD'in bit ayrımı yok) |
| `DWGTITLED`, `DWGPREFIX`, `SAVENAME` | salt okunur | Adlandırılmış mı, klasör, son kaydedilen dosya |

## Sınırlar
- Masaüstünde komut satırından yazılan yol, daha önce pencereden seçilmemişse kayıt penceresi yine açılır (ana süreç yalnız güvenilir yollara doğrudan yazar). -OPEN da yalnız bilinen dosyaları yoldan açar.
- DXF 2007–2018 yazımının sınırları: [dxf-surumleri](dxf-surumleri.md). Şablonların sınırları: [sablonlar](sablonlar.md).
- SAVEFORMAT DWG olamaz: saklanan DWG'ler AutoCAD'de henüz doğrulanmadı.
