# Katman durumları (LAYERSTATE), katman filtreleri ve hazır elektrik durumları

**Dosyalar:** `src/layerstates.js` (saf mantık: durum deposu, geri yükleme, WCMATCH joker eşleme, filtreler, hazır durumlar, `.las`, DXF XRECORD okuma/yazma), `src/ext/layerstates.js` (arayüz, komutlar, kayıtlar). <!-- geliştirici -->Çekirdekte küçük kancalar: `ext-api.js` (sona eklenen `registerNativeHook`, `registerLayerPanel`, `registerLayerRename`), `document.js` (`.vcad` için `docExt`), `main.js renderLayers` (eklenti araç satırı + liste süzgeci; `layerDialog` katman adı kancası), `parser.worker.js` (DWG/DXF'ten `ACAD_LAYERSTATES` okur).<!-- /geliştirici --> Testler: `tests/layerstates.test.js`, `tests/layerstates-cmd.test.js`.

## Ne yapar
- **Katman durumu:** Tüm katmanların açık/kapalı, donuk, kilitli, renk, çizgi tipi, çizgi kalınlığı, saydamlık ve çizdir ayarlarını ve geçerli katmanı adlandırılmış bir durum olarak saklar. Geri yüklerken hangi özelliklerin uygulanacağı seçilir (AutoCAD "Layer properties to restore"). Geri yükleme **tek adımda Ctrl+Z ile geri alınır** (geçerli katman dahil); gizlenen ya da kilitlenen katmanlardaki seçili nesneler seçimden düşer.
- **Katman filtreleri** (Katmanlar sekmesindeki liste için; katmanları kapatmaz):
  - *Özellik filtresi:* ad deseni, renk, çizgi tipi deseni, kalınlık, saydamlık karşılaştırması, açıklama deseni, açık / donuk / kilitli / çizdir / kullanılan (Evet/Hayır/Önemsiz). Dolu koşulların hepsi sağlanmalıdır (VE). "Ters çevir" sonucu tersler.
  - *Grup filtresi:* elle seçilen katman listesi ("Seçimden ekle" seçili nesnelerin katmanlarını işaretler).
  - *Hazır filtreler:* Kullanılan katmanlar, Kullanılmayan katmanlar, Elektrik katmanları (`E-*`), Altlık katmanları (`E-*` dışı), Kapalı veya donuk.
- **Hazır elektrik durumları** (<!-- geliştirici -->`src/symbols.js` ve diğer modüllerin <!-- /geliştirici -->`E-…` katman adlarına göre; kurallar sırayla denenir, ilk eşleşen uygulanır, hiçbirine uymayan katmana dokunulmaz):

| Durum | Kural |
|---|---|
| Kuvvetli akım | Zayıf akım desenleri → kapalı; diğer `E-*` → açık, çözük. Altlığa dokunulmaz |
| Zayıf akım | Zayıf akım desenleri → açık, çözük; diğer `E-*` → kapalı |
| Aydınlatma | `E-AYD*, E-ARMATUR*, E-ACIL*, E-LINYE*, E-PANO*, E-KABLO-ETIKET*, E-TEK-HAT*` → açık; diğer `E-*` → kapalı |
| Altlık soluk | `E-*` → saydamlık 0, kilitsiz; diğer tüm katmanlar → %70 saydam, kilitli |
| Altlık normal | Tüm katmanlar → açık, çözük, kilitsiz, opak |

  Zayıf akım desenleri: `E-ZAYIF*, E-ZA-*, E-DATA*, E-TEL*, E-TV*, E-UYDU*, E-CCTV*, E-KAMERA*, E-YANGIN*, E-ALARM*, E-GUVENLIK*, E-INTERKOM*, E-DIAFON*, E-SES*, E-ANONS*, E-BMS*, E-KARTLI*, E-NETWORK*, E-FIBER*`.

## Komutlar
| Komut | İş |
|---|---|
| `LAYERSTATE`, `LAS`, `KATMANDURUM`, `KATMANDURUMU`, `KDURUM` | Katman durumları yöneticisi: Yeni, Güncelle, Düzenle (açıklama + maske), Ad, Sil, Geri yükle, İçe/Dışa aktar (`.las`), hazır durumlar |
| `-LAYERSTATE`, `-LAS`, `-KATMANDURUM` | Komut satırı / betik: `[?/Kaydet(S)/Geri yükle(R)/Sil(D)/Ad(N)/Hazır(H)]` ardından ad. Türkçe harfler de geçer: `K`, `G`, `SI`, `A` |
| `LAYERFILTER`, `LFILTER`, `KATMANFILTRE` | Özellik / grup filtresi yöneticisi |
| `KUVVETLI`, `ZAYIF`, `AYDINLATMADURUM`, `ALTLIKSOLUK`, `ALTLIKNORMAL` | Hazır durumu doğrudan uygular |
| LISP | `(vc:layerstate-save "ad")`, `(vc:layerstate-restore "ad")`, `(vc:layerstate-preset "kuvvetli")` → `T`/`nil`; `(vc:layerstate-list)` |

Katmanlar sekmesinde arama kutusunun altında iki seçici vardır: **filtre** (hazır + kullanıcı filtreleri, "Filtreleri düzenle…") ve **Durum uygula…** (hazır elektrik durumları + kayıtlı durumlar + yönetici). Filtre etkinken "Filtre: n/m katman" gösterilir. **Biçim** menüsünde "Katman durumları…" ve "Katman filtreleri…" vardır.

## Algoritmalar ve kodlar
- **Geri yükleme:** durumdaki katmanlar ada göre (harf duyarsız, Türkçe `İ/ı` katlanır) eşlenir; maskedeki her özellik kopyalanır. "Durumda bulunmayan katmanları kapat" seçiliyse durumda olmayan katmanlar kapatılır. Geçerli katman dondurulmaz (AutoCAD kuralı; bildirilir). Çizimde artık olmayan durum katmanları sayılır ve bildirilir.
- **Maske bitleri** (AutoCAD `LayerStateMasks`): Açık 1, Donuk 2, Kilitli 4, Çizdir 8, Renk 32, Çizgi tipi 64, Kalınlık 128, Çizim stili 256, Saydamlık 1024; AutoCAD 512 bitini her zaman yazar. Çizim stilinin VoltCAD'de karşılığı yoktur. Maskesinde 8 olmayan eski durumlar çizdir ayarına dokunmaz. Pencereye özel katman ayarları ve "yeni pencerelerde donuk" durumda saklanmaz.
- **WCMATCH:** `*` her şey, `?` tek karakter, `#` rakam, `@` harf, `.` harf/rakam dışı, `[ABC]`, `[~ABC]`, `` ` `` kaçış, desen başında `~` DEĞİL, `,` VEYA (örn. `E-PANO*,E-PRIZ*`). Not: `E-*,~E-ZAYIF*` VEYA olduğu için her şeyi eşler — "E-* olup zayıf olmayan" için ters çevrilmiş ayrı filtre kullanın. Geçersiz desen (ör. ters aralık `[Z-A]`) AutoCAD'deki gibi hiçbir şeyle eşleşmez; filtre kaydedilirken reddedilir.
- **Renk:** ACI (62) + gerçek renk 92 = `0xC2RRGGBB` (işaretli 32 bit; ör. RGB 10,20,30 → −1039526882). **Saydamlık:** 440 = 0 (opak) ya da `0x02000000 | α`, `α = ⌊255·(100 − t)/100⌋` (ör. %50 → 33554559); okurken `t = round((1 − α/255)·100)`. **Kalınlık:** 370 = mm×100, −3 = varsayılan.
- **DXF 2004 yazımı** (`registerDxfFinalizer`): LAYER tablo başlığına `{ACAD_XDICTIONARY 360}`; uzantı sözlüğünde `ACAD_LAYERSTATES` → durum başına `XRECORD`: `280 1, 91 maske|512, 301 açıklama, 290 0, 302 geçerli katman`, katman başına `330 katman tanıtıcısı, 90 bayrak (1 kapalı, 2 donuk, 4 kilitli, 8 çizdir), 62 ACI, [92 gerçek renk], 370 kalınlık, 331 çizgi tipi tanıtıcısı, 1 Color_N, 440 saydamlık`. Ayrıca adlandırılmış nesne sözlüğüne `VOLTCAD_LAYERSTATES` dizini yazılır (durum başına `1 ad`, katman başına `3 katman adı, 6 çizgi tipi`, aynı sırada).
- **DWG/DXF okuma:** <!-- geliştirici -->`parser.worker.js` libredwg <!-- /geliştirici -->`DICTIONARY` + `XRECORD` nesnelerinden durumları çıkarır. Katman girdisi `330` (tanıtıcı → LAYER tablosu) ya da `8` (ad) ile tanınır. libredwg DXF okuyucusu XRECORD içindeki `8` ve `330–369` kodlarını düşürdüğü için tanıtıcısız girdiler `90` koduyla ayrılır ve `VOLTCAD_LAYERSTATES` dizinindeki adlarla **yalnız girdi sayısı tutuyorsa** sırayla eşlenir. Çizgi tipi okunamayan durumda çizgi tipi maskeden çıkarılır (yanlışlıkla Continuous yapılmaz).
- **.las:** `0 LAYERSTATEDICTIONARY`, durum başına `0 LAYERSTATE, 1 ad, 91, 301, 290, 302`, katman başına `8 ad, 90, 62, [92], 370, 6 çizgi tipi adı, 2 Color_N, 440`. ASCII dışı karakterler `\U+XXXX` yazılır/okunur; `LAYERSTATEPROPERTIES` gibi ek bölümler ve bilinmeyen kodlar atlanır. İçe aktarmada aynı adlı durum varsa "(2)" eki verilir ya da (seçilirse) üzerine yazılır.
- <!-- geliştirici -->**.vcad:** `docExt.layerstates = {states, filters}` (genel `registerNativeHook` kancası).<!-- /geliştirici --> DWG/DXF açılınca dosyadaki durumlar yüklenir, filtreler sıfırlanır; yeni çizim her ikisini de sıfırlar.

## Kaynak notu
Durum modeli QCAD `RLayerState` (GPL-3.0-or-later, `src/core/RLayerState.h`) fikrinden yola çıkılarak bu proje için JavaScript'te yeniden yazıldı; kod kopyalanmadı. `ACAD_LAYERSTATES` XRECORD ve `.las` grup kodları Autodesk tarafından ayrıntılı belgelenmediğinden topluluk gözlemlerine (AutoCAD 2024 çıktısı, Autodesk forumu) dayanır.

## Sınırlamalar
- AutoCAD'in DXF'teki durumları açıp açmadığı gerçek AutoCAD ile doğrulanmadı (yalnız libredwg ile geri okuma test edilir). AutoCAD'in kaydettiği bir DXF'te libredwg katman tanıtıcılarını düşürdüğünden ve VoltCAD dizini olmadığından, **AutoCAD'de oluşturulmuş durumlar DXF'ten okunamayabilir** (konsola uyarı yazılır, durum atlanır); bu durumda AutoCAD'den `.las` dışa aktarıp VoltCAD'de içe aktarın.
- Görünüm penceresi (VP) geçersiz kılmaları, "yeni pencerelerde dondur" ve çizim stili geri yüklenmez.
- Katmanlar sekmesindeki katman diyaloğuyla yeniden adlandırılan katmanı kayıtlı durumlar ve grup filtreleri izler (`registerLayerRename` kancası). Başka yollarla (ör. `.las` içe aktarma, dış dosyada değişiklik) eşleşme yine ada göredir; AutoCAD ise tanıtıcıyla izler.
- Katman filtreleri DXF'e (`ACAD_LAYERFILTERS`) yazılmaz; yalnız `.vcad`'de saklanır. Etkin filtre seçimi oturumluktur.
- Hazır durumlar `E-` önekli adlandırmaya dayanır; farklı adlandırmada kullanıcı durumu kaydedilmelidir. "Altlık soluk" katman 0'ı da altlık sayar.
- Durum oluşturma, silme ve yeniden adlandırma geri alınamaz (yalnız geri yükleme ve hazır durum uygulama Ctrl+Z ile geri alınır).
