# AutoLISP ve betikler

Kod: `src/lisp.js` (yorumlayıcı), `src/lispent.js` (nesne, seçim, tablo), `src/lispext.js`, `src/lispmore.js`, `src/lispdict.js` + `src/lispdictdxf.js` (sözlükler), `src/diesel.js`, `src/cmdengine.js` + `src/cmdscript.js` + `src/cmdscript2.js` (komut ve betik motoru). ActiveX: [vlisp](vlisp.md). Testler: `tests/lisp.test.js`, `tests/r5-lisp-*.test.js`; 40 örnek rutin `tests/fixtures/r5-lisp/`.

## Dil
- Dinamik kapsam, `*error*`, `initget` + anahtar sözcükler, `vl-catch-all-apply`, tam sayı / gerçek ayrımı, dosya işlevleri (uygulamanın kendi sanal klasöründe), DCL pencereleri ve belgelenmiş çekirdek işlevler.
- `entmod`, `entmake`, `entdel` geçersiz kayıtta ya da kilitli katmanda hata fırlatmaz: nil döner, ERRNO ayarlanır, neden komut satırına yazılır. Korumalı ajan yorumlayıcısında hata olarak görünür.
- `getvar "DATE"` yerel saattir ve tam sayı gece yarısında değişir.
- `layerstate-getnames / -has / -save / -restore / -delete` katman durumlarını kullanır (maske bağımsız değişkeni yok sayılır, bütün özellikler kaydedilir).

## Sözlükler ve kalıcı veri
- `namedobjdict`, `dictadd / dictsearch / dictnext / dictremove / dictrename`, `(entmakex '((0 . "XRECORD") …))`, `vlax-ldata-*`. Sözlükler .vcad ve DXF ile saklanır; her değişiklik geri alınabilir. Nesneye yazılan ldata XDATA olarak taşınır (en çok 16 KB).
- **Sınır:** DXF'te veri tek bir `VOLTCAD_LISP` kaydındadır; başka CAD programı bu sözlükleri adıyla göremez. Dosyadan gelen yabancı sözlükler korunur ama `dictsearch` ile okunmaz.
- `getcfg / setcfg` ve `vl-registry-*` yalnız VoltCAD'in kendi deposuna yazar (en çok 256 KB); işletim sistemi kayıt defterine dokunulmaz.

## Komut çağrıları ve betik
- `(command …)` artımlıdır: `pause`, parça parça çağrı, `(command)` ile iptal, seçim kümesi, nesne adı ve `(list ename nokta)` kabul edilir.
- İstem sırası AutoCAD'dedir: LINE, PLINE, CIRCLE, ARC, RECTANG, POLYGON, TEXT, MTEXT, INSERT, -LAYER, -BLOCK, MOVE, COPY, ROTATE, SCALE, MIRROR, STRETCH, FILLET, CHAMFER, TRIM, EXTEND, OFFSET, EXPLODE, MATCHPROP, -HATCH, -BOUNDARY, -ARRAY, DIMLINEAR, DIMALIGNED, DIMEDIT, -DIMSTYLE, UCS, -PURGE, -RENAME, -GROUP, DRAWORDER, ATTDEF, ATTSYNC, DONUT, SOLID, 3DPOLY, LEADER, ZOOM ve sistem değişkenleri.
- `DELAY` (ms), `RSCRIPT` (yalnız betik içinde baştan başlatır), `RESUME` (Esc ya da hatadan sonra kaldığı yerden).

## DIESEL
`(menucmd "M=$(…)")` ve makrolarda `$M=` ([palettes](palettes.md)): `+ - * / = < > != <= >= and or xor angtos edtime eq eval fix getenv getvar if index linelen nth rtos strlen substr upper`. Hata, sonucun içinde `$(ad)??`, `$(ad,??)` ya da `$?` olarak görünür. Ay ve gün adları İngilizcedir.

## Güvenlik
`startapp`, ObjectARX, VBA ve dış COM çalışmaz; ortam değişkeni okunmaz. SECURELOAD, TRUSTEDPATHS ve yükleme onayları değişmez. Sözlük ve ayar işlevleri korumalı ajan yorumlayıcısına kurulmaz.

## Sınırlar
- Komut ve LISP koordinatları her zaman dünya koordinatıdır; UCS etkinken de böyledir. LISP pafta sekmesinde de model alanında çalışır.
- `-VIEW` ve `MLINE` yok. `-RENAME` yalnız katman, ölçü stili ve grup; `-BOUNDARY` yalnız çoklu çizgi üretir; `LEADER` çoklu kılavuz (MULTILEADER) oluşturur; `FILL` ve `VIEWRES` kabul edilir ama etkisizdir; `MATCHPROP` ayarları betikten değiştirilemez.
- `entmake`: HATCH, DIMENSION, LEADER ve DIMSTYLE oluşturulmaz (komut ya da ActiveX kullanın). `grread` yalnız bir nokta ya da Enter döndürür; `grdraw`, `grvecs` çizmez.
- Renk pencereleri (`acad_colordlg`, `acad_truecolordlg`) komut satırından renk numarası sorar.
