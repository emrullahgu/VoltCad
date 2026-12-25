# Komut takma adları (acad.pgp), önekler ve şeffaf komutlar

Kod: `src/cmdline/pgp.js` (tablo, acad.pgp okuma/yazma, önekler, UNDEFINE) · `src/cmdline/transparent.js` (şeffaf komut yığını) · `src/cmdline/zoom.js` (ZOOM, -PAN) · `src/cmdline/cal.js` (CAL ifade hesaplayıcı) · `src/ext/cmdwrap.js` (sarmalayıcı komutlar) · `src/ext/pgpedit.js` (ALIASEDIT diyaloğu) · `src/editor.js` (`resolveCommand`, `run`, `input`) · `src/cmdengine.js` (betikte takma adlar) · testler `tests/u1-pgp.test.js`. Plan: `docs/arastirma/2026-12-21-urunlesme-plani.md` §3.1 ve §8.1 Ü1.3.

AutoCAD kullanıcısı alıştığı kısaltmaları yazınca aynı komut çalışmalı. VoltCAD, AutoCAD'in varsayılan acad.pgp tablosunu yükler. Türkçe komut adları da çalışmaya devam eder.

## Takma ad tablosu

- AutoCAD'in varsayılan takma adlarının tamamı yüklüdür (≈ 340; R14 URL ve AutoCAD 2000 öncesi `DD…` uyumluluk adları dahil): `L`, `C`, `PL`, `REC`, `TR`, `EX`, `O`, `CO`/`CP`, `M`, `RO`, `SC`, `MI`, `F`, `CHA`, `H`, `DI`, `MA`, `LA`, `ST`, `Z`, `P`, `E`, `X`, `B`, `I`, `W`, `XR`, `PE`, `BR`, `J`, `AR`, `LEN`, `S`, `AL`, `DLI`, `DAL`, `DAN`, `DRA`, `DDI`, `DCO`, `DBA`, `MT`/`T`, `DT`, `LE`, `ME`, `DIV`, `POL`, `EL`, `SPL`, `XL`, `DO`, `RE`, `REA`, `UN`, `PU`, `AA`, `LI`, `QC`, `PR`, `CH`, `MO`, `ADC`, `TP` ve ötekiler.
- Çözüm sırası: **kullanıcı takma adı** → VoltCAD komut tablosu (Türkçe adlar ve VoltCAD kısaltmaları dahil) → **varsayılan acad.pgp**. Varsayılan tablo, VoltCAD'in tanımadığı adları tamamlar. Böylece eski davranış değişmez.
- Hedefi VoltCAD'de olmayan takma ad (ör. `3DW` → 3DWALK) "Bilinmeyen komut" iletisi verir. ALIASEDIT bu satırları "VoltCAD'de yok" diye gösterir.
- VoltCAD kısaltması AutoCAD'den farklıysa VoltCAD'inki geçerlidir: `AP` dairesel dizi (AutoCAD'de APPLOAD), `RC` revizyon bulutu, `T` ve `MT` VoltCAD yazı komutu. İstenirse ALIASEDIT'te kullanıcı takma adıyla değiştirilebilir.

### ALIASEDIT (PGP) ve REINIT

`ALIASEDIT` diyaloğu etkin tabloyu gösterir: takma ad, komut, kaynak (varsayılan ya da kullanıcı) ve durum.

- **Süz**: takma ada ya da komuta göre.
- **Ekle / güncelle**: takma ad ve komut yazılır. Aynı ad varsa değişir.
- **×**: satırı siler. Silinen varsayılan takma ad bir daha çalışmaz.
- **İçe aktar…**: gerçek bir `acad.pgp` dosyası okunur. Dış komut satırları (`CATALOG, DIR /W, 8, …`) ve yorumlar yok sayılır. Okunamayan satır sayısı bildirilir.
- **Dışa aktar…**: tablo `acad.pgp` biçiminde yazılır (`L,       *LINE`). AutoCAD'e kopyalanabilir.
- **Varsayılana dön**: diyalogdaki tablo AutoCAD varsayılanına döner. Değişiklik **Kaydet** ile uygulanır; **İptal** eski tabloyu korur.

Kayıt bu cihazda tutulur (`voltcad.aliases`, `voltcad.pgp.off`). `REINIT` tabloyu kayıttan yeniden yükler. Eski ALIASEDIT takma adları olduğu gibi okunur.

Betiklerde (.scr) ve LISP `(command …)` çağrılarında da takma adlar çalışır.

## Komut önekleri

| Önek | Anlamı | Örnek |
|---|---|---|
| `_` | İngilizce (evrensel) komut adı. Menü ve betik makroları dilden bağımsız çalışır. | `_LINE`, `_ZOOM` |
| `.` | Yerleşik komut. Kullanıcı takma adı ve UNDEFINE atlanır. | `.LINE`, `._LINE` |
| `-` | Komut satırı sürümü (diyalog açmaz). | `-LAYER`, `-UNITS`, `-PAN` |
| `'` | Şeffaf komut (başka bir komutun içinde). | `'Z`, `'CAL` |

Önekler birleşebilir: `._-LAYER`, `_.LINE`, `'_ZOOM`.

### UNDEFINE ve REDEFINE

`UNDEFINE` yerleşik bir komutu gizler. Ad yazılınca aynı adlı LISP komutu (`c:LINE`) varsa o çalışır, yoksa "Bilinmeyen komut" çıkar. Takma adlar da gizlenen komuta gider: `UNDEFINE LINE` ve `(defun c:LINE …)` sonrası `L` yazınca `c:LINE` çalışır. `.LINE` yerleşik komutu yine çalıştırır. `REDEFINE` komutu geri getirir.

- Yalnız komut adı gizlenir. Takma ad (`Z`, `L`, `PR`) verilirse "bir takma ad; komut adı girin" iletisi çıkar (AutoCAD de takma adı kabul etmez).
- Liste yalnız bu oturum için geçerlidir (AutoCAD gibi). Program yeniden açılınca bütün komutlar tanımlıdır. Kalıcı yeniden tanım için UNDEFINE'ı açılışta yüklenen bir LISP dosyasına yazın (AutoCAD'deki acaddoc.lsp gibi).

## Şeffaf komutlar

Bir komut çalışırken `'` önekli komut yazılabilir. Dış komut askıya alınır, şeffaf komut çalışır. O bitince dış komut kaldığı istemden sürer ve "ÇİZGİ komutu sürdürülüyor." iletisi çıkar. Şeffaf komutun istemi `>>` ile başlar (AutoCAD gibi).

Örnek: `L` → ilk nokta → `'Z` → `E` (Kapsam) → ÇİZGİ ikinci nokta istemiyle sürer.

Şeffaf komut "Nesneleri seçin:" isteminde de çalışır: `M` → `'Z` → `E` → TAŞI seçim istemiyle sürer. LISP `ssget` seçimi için de aynısı geçerlidir.

- Şeffaf çalışan komutlar: ZOOM (`'Z`), PAN (`'P`, `'-P`), CAL, QUICKCALC (`'QC`), DIST, ID, LAYER (`'LA`, `'-LA`), OSNAP (`'OS`, `'-OS`), DSETTINGS, ORTHO, SNAP, GRID, UNITS, PROPERTIES, REDRAW, STYLE, LINETYPE, palet komutları (`'HIDEPALETTES`, `'COMMANDLINE`, `'CLEANSCREENON`, `'ADC`, `'TP` …), yardım ve sistem değişkenleri (`'OSMODE`, `'ORTHOMODE`).
- Öteki komutlar "** Bu komut şeffaf olarak kullanılamaz **" iletisi verir. Dış komut etkilenmez.
- **Esc** yalnız şeffaf komutu kapatır. Dış komut sürer. İkinci Esc dış komutu da iptal eder.
- Şeffaf komut içinde başka bir şeffaf komut açılabilir (en çok 4 düzey). Araç çubuğundan yeni bir komut başlatmak bütün yığını iptal eder.
- Şeffaf komut "son komut" olmaz. Boşta Enter dış komutu tekrarlar.
- **'CAL**: ifade isteminde Boşluk ifadenin parçasıdır (`(2 + 3) * 4`); Enter hesaplar. Hesaplanan değer dış komutun istemine yazılmış gibi gider. ÇİZGİ'de `'CAL` → `[10,20]+[5,5]` ikinci noktayı (15,25) verir. Sayı sonucu mesafe olarak gider.

## Sarmalayıcı komutlar

| Komut | Takma ad | Ne yapar |
|---|---|---|
| LAYER, KATMAN | `LA` | Katman panelini açar. |
| -LAYER, -KATMAN | `-LA` | Komut satırı: `[?/Yap/Geçerli/yeNi/Ad değiştir/aÇ/Kapat/rEnk/çİzgi tipi/Hat kalınlığı/Şeffaflık/Baskı/Dondur/çÖz/KİLitle/Kilidi Kaldır/MALzeme/DURum/AÇIKlama/UZlaştır]`. AutoCAD harfleri (M, S, N, R, ON, OFF, C, L, LW, TR, P, F, T, LO, U) de çalışır. Katman adlarında `*` ve `?` jokeri, virgülle birden çok ad. Ad istemlerinde Boşluk adın parçasıdır (Enter gönderir). Enter komutu bitirir. |
| PROPERTIES | `PR`, `CH`, `MO`, `PROPS` | Özellikler paletini açar (Ctrl+1; ayrıntı [ozellikler](ozellikler.md)). |
| ADCENTER | `ADC`, `DC` | Tasarım Merkezi'ni açar. |
| ZOOM | `Z` | Seçenekli istem, Önceki yığını, gerçek zamanlı (bkz. [komut satırı](komutsatiri.md)). |
| -PAN | `-P` | Baz noktası ya da yer değiştirme, ikinci nokta. Enter: ilk nokta yer değiştirmedir. |
| OPEN, NEW, CLOSE | — | Dosya aç, yeni çizim, çizimi kapat. Kaydedilmemiş değişiklik varsa bir kez Kaydet / Kaydetme / Vazgeç sorulur (OPEN'da dosya seçildikten sonra). |
| QSAVE, SAVE, SAVEAS | — | QSAVE kayıtlı yola yazar (Ctrl+S). SAVE ve SAVEAS AutoCAD'deki gibi farklı kaydet sorar. Ayrıntı ve biçimler: [kayıt akışı](kayit-akisi.md). |
| UNITS, BİRİMLER | `UN` | Çizim birimleri: uzunluk ve açı biçimi, duyarlık, 0 yönü, ekleme birimi. Bkz. [birimler.md](birimler.md). |
| -UNITS | `-UN` | Komut satırı sürümü (AutoCAD istem sırası); ilk istemde `[Birimsiz/İnç/Fit/Milimetre/Santimetre/meTre/Kilometre]` ekleme birimini seçip bitirir. |
| CAL, HESAPLA | — | Komut satırı hesaplayıcısı. |
| QUICKCALC | `QC` | Hesap penceresi. Şeffaf açılınca "Komuta uygula" sonucu dış komuta verir. |
| REDRAW, REDRAWALL | `R`, `RA` | Ekranı yeniden çizer. |
| REGENALL | `REA` | REGEN ile aynı (bütün paftalar). |

### CAL ifadeleri

Sayılar (`1.5`), `+ - * / ^`, parantez, noktalar `[x,y]` ya da `[x,y,z]`. Nokta toplanır, çıkarılır, sayıyla çarpılır ve bölünür. İşlevler: `sqrt`, `abs`, `round`, `trunc`, `sin`, `cos`, `tan`, `asin`, `acos`, `atan` (derece), `ln`, `log`, `exp`, `r2d`, `d2r`, `min`, `max`, `dist(p1,p2)`, `ang(p1,p2)`, `mid(p1,p2)`, `pi`. İfade `eval` ile çalıştırılmaz; yalnız bu dilbilgisi kabul edilir.

## İnceleme modu

İzinli: LAYER (panel), PROPERTIES, -PAN, REDRAW, CAL, QUICKCALC, OPEN, -OPEN, QUIT. Yasak: EXPORT, SAVEALL, -SAVEAS, -LAYER, UNITS, -UNITS, NEW, QSAVE, SAVE, SAVEAS, CLOSE, ADCENTER, UNDEFINE, REDEFINE, REINIT. Önekli yazım (`_PR`, `.LA`) aynı sınıfa düşer.

## Geliştirici için

- `parseCommandWord(raw)` → `{word, up, global, builtin, transparent, dash}`.
- `lookupDefault(up)` varsayılan tablodan AutoCAD komut adını verir (silinenler hariç). `resolveCommand` bunu en son dener.
- `Editor.run` önce önekleri ayırır, sonra kullanıcı takma adına (`.` önekinde atlanır), komut tablosuna ve varsayılan tabloya bakar. `ed.cmdFlags` son çalıştırılan komutun önek bilgisidir.
- Şeffaf yığın `ed.transStack` dizisidir. `finishTool()` ve `cancel()` yığın doluyken dış komutu geri getirir. Bir araç `ed.tool._transparent` ile şeffaf çalıştığını anlar (CAL sonucu bu yolla dış komuta gider).
- Yeni bir komut şeffaf çalışabilecekse iç adını `src/cmdline/transparent.js` `TRANSPARENT` kümesine ekleyin.

## Sınırlar

- acad.pgp dış komut satırları (işletim sistemi programı çalıştırma) desteklenmez; yalnız okunup yok sayılır.
- NEW şablon seçmez; boş bir mm çizimi açar. CLOSE etkin sekmedeki çizimi kapatır ([dosya-sekmeleri.md](dosya-sekmeleri.md)).
- Şeffaf komut sırasında PAN ve ZOOM dışındaki fare sürükleme işlemleri dış komutun önizlemesini göstermez.
- -LAYER ile yapılan her katman değişikliği U ile geri alınır. Geçerli katmanı kapatmak onay ister (varsayılan Hayır).
- -LAYER seçeneklerinde Türkçe kısaltma önce gelir: Türkçe arayüzde `D` Dondur, `A` Ad değiştir, `E` rEnk demektir. AutoCAD'in Description, stAte ve rEconcile harfleri için `_D`, `_A`, `_E` yazın.
- `MATerial` VoltCAD render malzemesini katman kuralı olarak atar (MALZEME); DXF'teki AutoCAD malzeme nesnesine yazılmaz.
- `Description` .vcad'e ve DXF'e (AutoCAD'in kullandığı `AcAecLayerStandard` verisi) yazılır, katman paletinde sütun olarak görünür. DWG'den okunmaz; DWG kaynağındaki veri kaydederken korunur.
- `rEconcile` LAYEREVAL 1 ya da 2 iken çalışır. Taban, LAYEREVAL açıldığı andaki katmanlardır ve yalnız .vcad'de saklanır; yeni katman bildirimi (LAYERNOTIFY) yok.
- `stAte` alt seçenekleri: `?`, Save, Restore, Name, Delete. Edit, Import ve EXport için LAYERSTATE kutusunu kullanın.
