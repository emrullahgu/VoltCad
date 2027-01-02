# AutoLISP ve betikler

Kod: `src/lisp.js` (yorumlayıcı), `src/lispent.js` (nesne, seçim, tablo), `src/lispext.js`, `src/lispmore.js`, `src/lispdict.js` + `src/lispdictdxf.js` (sözlükler), `src/diesel.js`, `src/cmdengine.js` + `src/cmdscript.js` + `src/cmdscript2.js` + `src/cmdscript3.js` (komut ve betik motoru). ActiveX: [vlisp](vlisp.md). Testler: `tests/lisp.test.js`, `tests/r5-lisp-*.test.js`; 40 örnek rutin `tests/fixtures/r5-lisp/`.

## Komutlar

| Komut | İş |
|---|---|
| `APPLOAD` | LISP / DCL dosyası yükler |
| `SCRIPT` | Betik dosyasını çalıştırır |
| `RSCRIPT` | Betiğin içinde: betiği baştan başlatır |
| `RESUME` | Duran betiği sürdürür |

## Dosya yükleme ve çalıştırma

1. `.lsp` dosyası için `APPLOAD` yazın (ya da **LISP / DCL yükle…** menü öğesini seçin) ve dosyayı seçin.
2. Güvenlik sorusunda **Bir kez yükle** ya da **Her zaman yükle** düğmesine basın. Kaynağını bilmediğiniz dosyayı yüklemeyin.
3. Dosyanın tanımladığı komutu yazın: `(defun c:ADIM …)` varsa komut `ADIM`'dır.

`.scr` betiği için `SCRIPT` yazıp dosyayı seçin; önizleme penceresinde çalıştırmayı onaylayın. İki dosya türü de çizim alanına sürüklenip bırakılarak açılabilir. Tek satır LISP ifadesi doğrudan komut satırına yazılır: `(+ 1 2)`. Güvenlik ayarları: [security.md](security.md).

## Dil
- Dinamik kapsam, `*error*`, `initget` + anahtar sözcükler, `vl-catch-all-apply`, tam sayı / gerçek ayrımı, dosya işlevleri (uygulamanın kendi sanal klasöründe), DCL pencereleri ve belgelenmiş çekirdek işlevler.
- `entmod`, `entmake`, `entdel` geçersiz kayıtta ya da kilitli katmanda hata fırlatmaz: nil döner, ERRNO ayarlanır, neden komut satırına yazılır. Korumalı ajan yorumlayıcısında hata olarak görünür.
- 32 bit dışına taşan tam sayı sonucu gerçek sayıya döner. Özyineleme 20.000 düzeyde kesilir ("özyineleme çok derin").
- `entmake`, `entmod` ve ActiveX sonlu olmayan sayıyı, sıfır yarıçapı, sıfır ölçeği, bozuk elips oranını, yüklü olmayan çizgi tipini ve olmayan yazı stilini reddeder. `entmod` taramada ölçek (41) ve açıyı (52) desen çizgileriyle değiştirir; desen adı gibi değiştirilemeyen grupta nil döner ve nedeni yazar. Yalnız model uzayına yazılır (67 = 1 ya da başka pafta adı reddedilir).
- **UCS:** `getpoint` ailesi, `entsel` seçim noktası, `ssget` ve `osnap` noktaları, `LASTPOINT`, `(command …)` ve .scr içindeki liste ya da yazılan noktalar geçerli UCS'dedir; `entget`, `entmake`, `vla-*` ve `vlax-curve-*` dünya koordinatı kullanır. Aradaki dönüşüm `(trans nokta 1 0)` ve `(trans nokta 0 1)` iledir. `"*x,y"` dünya noktasıdır. Açılar UCS X ekseninden ölçülür.
- `SNAPANG`, `POLARANG`, `HPANG`, `GFANG` ve `ANGBASE` AutoLISP'te radyandır (`setvar` ve `getvar`); komut satırında derece yazılır.
- Esc uzun döngüyü keser. `vl-catch-all-apply` ilk Esc'i yakalar; 5 saniye içinde üçüncü Esc (ya da `alert` ve DCL penceresinde üçüncü Vazgeç) hataları yutan döngüyü de durdurur.
- Hata olunca yarım kalan `(command …)` önce iptal edilir, sonra `*error*` çağrılır. Tamamlanmamış `entmake` BLOCK / POLYLINE kaydı atılır.
- `getvar "DATE"` yerel saattir ve tam sayı gece yarısında değişir.
- `DIMSCALE`, `DIMTXT` ve `DIMASZ`: çizimde ölçü stili tablosu varsa `setvar` geçerli stilin geçersiz kılmasını yazar ve yeni ölçülere uygulanır; stildeki değer geri yazılınca geçersiz kılma kalkar. Yazı ya da ok boyu otomatikse `getvar` 2,5 döndürür, bunun geri yazılması boyu otomatik bırakır. Tablo yoksa değer yalnız oturumda saklanır.
- `layerstate-getnames / -has / -save / -restore / -delete` katman durumlarını kullanır (maske bağımsız değişkeni yok sayılır, bütün özellikler kaydedilir).

## Sözlükler ve kalıcı veri
- `namedobjdict`, `dictadd / dictsearch / dictnext / dictremove / dictrename`, `(entmakex '((0 . "XRECORD") …))`, `vlax-ldata-*`. Sözlükler .vcad ve DXF ile saklanır; her değişiklik geri alınabilir. Nesneye yazılan ldata XDATA olarak taşınır (en çok 16 KB).
- **Sınır:** DXF'te veri tek bir `VOLTCAD_LISP` kaydındadır; başka CAD programı bu sözlükleri adıyla göremez. Dosyadan gelen yabancı sözlükler korunur ama `dictsearch` ile okunmaz.
- `getcfg / setcfg` ve `vl-registry-*` yalnız VoltCAD'in kendi deposuna yazar (en çok 256 KB); işletim sistemi kayıt defterine dokunulmaz.

## Komut çağrıları ve betik
- `(command …)` artımlıdır: `pause`, parça parça çağrı, `(command)` ile iptal, seçim kümesi, nesne adı ve `(list ename nokta)` kabul edilir.
- İstem sırası AutoCAD'dedir: LINE, PLINE, CIRCLE, ARC, RECTANG, POLYGON, TEXT, MTEXT, INSERT, -LAYER, -BLOCK, MOVE, COPY, ROTATE, SCALE, MIRROR, STRETCH, FILLET, CHAMFER, TRIM, EXTEND, OFFSET, EXPLODE, MATCHPROP, -HATCH, -BOUNDARY, -ARRAY, DIMLINEAR, DIMALIGNED, DIMEDIT, -DIMSTYLE, UCS, -PURGE, -RENAME, -GROUP, DRAWORDER, ATTDEF, ATTSYNC, DONUT, SOLID, 3DPOLY, LEADER, ZOOM ve sistem değişkenleri.
- Kilitli katmandaki nesne komutlarla değiştirilmez; kaç nesnenin atlandığı yazılır. COPY ve kaynağı koruyan MIRROR serbesttir.
- Bir komut tek geri alma adımıdır; yeni katman da geri alınır (üstünde nesne kaldıysa katman durur). BREAK ve TRIM'de ilk parça eski nesne adını ve tanıtıcısını korur (geometrik kısıtlı nesnede yeni nesne oluşur).
- RECTANG: Chamfer, Elevation, Fillet, Thickness, Width, Area, Dimensions, Rotation. CIRCLE: 3P, 2P, Ttr. OVERKILL yalnız seçimi temizler (Tolerance, Done).
- .scr içinde yazı isteminde (TEXT, DTEXT, MTEXT, INSERT öznitelik değeri, ATTDEF istemi ve varsayılanı, ölçü metni, LEADER açıklaması) satırın kalanı boşluklarıyla tek yanıttır: her öznitelik değerini ayrı satıra yazın. `(…)` ve çift tırnaklı değer eskisi gibi çalışır; `!ad` LISP değişkeninin değeridir (yazı isteminde düz metin).
- Nokta isteminde `MTP` / `M2P`, `FROM`, `.x` `.y` `.xy` … süzgeçleri ve şeffaf komutlar (`'_ZOOM _E`, `'SETVAR …`, `'_OSNAP …`) betikte ve `(command …)` içinde de çalışır.
- Bir betiğin bütün değişiklikleri tek geri alma adımıdır (`UNDO Mark` ve açık `UNDO Begin` grubu korunur). Betikten çağrılan LISP komutu hata verirse betik durur; `RESUME` sürdürür.
- COPY, `COPYMODE` 1 iken tek kopyada biter (`Multiple` sürdürür).
- `DELAY` (ms), `RSCRIPT` (yalnız betik içinde baştan başlatır), `RESUME` (Esc ya da hatadan sonra kaldığı yerden). Betik yalnız askıya alındığı çizimde sürer: başka sekmede `RESUME` hiçbir şey yapmaz, hangi çizime geçileceğini yazar. O çizim kapatıldıysa ya da yeniden açıldıysa betik baştan çalıştırılır.

## DIESEL
`(menucmd "M=$(…)")` ve makrolarda `$M=` ([palettes](palettes.md)): `+ - * / = < > != <= >= and or xor angtos edtime eq eval fix getenv getvar if index linelen nth rtos strlen substr upper`. Hata, sonucun içinde `$(ad)??`, `$(ad,??)` ya da `$?` olarak görünür. Ay ve gün adları İngilizcedir.

## Güvenlik
`startapp`, ObjectARX, VBA ve dış COM çalışmaz; ortam değişkeni okunmaz. SECURELOAD, TRUSTEDPATHS ve yükleme onayları değişmez. Sözlük ve ayar işlevleri korumalı ajan yorumlayıcısına kurulmaz.

## Sınırlar
- LISP pafta sekmesinde de model alanında çalışır.
- `MLINE` yok. `MINSERT`, `-VIEW`, `-WBLOCK`, `-ATTEDIT` ve `-PLOT` düzenleyicideki istemleri sırayla yanıtlar; istem sırası için bkz. [blocks.md](blocks.md), [plot.md](plot.md) ve [komut-denetimi.md](komut-denetimi.md). `-RENAME` yalnız katman, ölçü stili ve grup; `-BOUNDARY` yalnız çoklu çizgi üretir; `LEADER` çoklu kılavuz (MULTILEADER) oluşturur; `VIEWRES` kabul edilir ama etkisizdir; `MATCHPROP` ayarları betikten değiştirilemez.
- `entmake`: HATCH, DIMENSION, LEADER ve DIMSTYLE oluşturulmaz (komut ya da ActiveX kullanın). `grread` yalnız bir nokta ya da Enter döndürür; `grdraw`, `grvecs` çizmez.
- Renk pencereleri (`acad_colordlg`, `acad_truecolordlg`) komut satırından renk numarası sorar.
