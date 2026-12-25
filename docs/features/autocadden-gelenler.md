# AutoCAD'den gelenler

Programda: `AUTOCADREHBERI` ya da F1 → "AutoCAD'den gelenler".

## Aynı çalışanlar

- Komut adları ve kısaltmalar (L, PL, TR, EX, O, MA…). Kendi `acad.pgp` dosyanız `ALIASEDIT` penceresinden içe aktarılır.
- Enter ya da Boşluk son komutu yineler. Soldan sağa pencere içeridekileri, sağdan sola pencere kesişenleri seçer.
- Koordinat girişi `x,y`, `@dx,dy`, `@uzunluk<açı`; yalnız sayı imleç yönünde mesafedir.
- F2 komut geçmişi, F3 yakalama, F7 ızgara, F8 ORTHO, F9 SNAP, F10 POLAR, F11 izleme, F12 dinamik giriş.
- Pafta, görünüm penceresi, XREF, CTB/STB, alan, kısıtlama, AutoLISP.

## Farklı olanlar

- Kayıt varsayılan olarak DXF 2004'tür. DWG yazma (`DWGOUT`, `DWGSAVEBACK`) deneyseldir; teslimden önce AutoCAD'de denetleyin.
- Pano, hesap ve proje verisi yalnız `.vcad` dosyasında bütünüyle saklanır.
- Tarayıcı sürümünde Ctrl+rakam tarayıcınındır: paletler Alt+1, Alt+2, Alt+3 ile açılır.

| AutoCAD | VoltCAD | Not |
|---|---|---|
| ISOLATEOBJECTS, HIDEOBJECTS, UNISOLATEOBJECTS | LAYISO, LAYOFF, LAYUNISO | Nesne değil katman düzeyinde |
| ETRANSMIT, ARCHIVE | PROJEPAKET | Çizim, PDF ve raporlar tek pakette |
| SHEETSET, BATCHPLOT | PUBLISH | Birden çok pafta ve çizim, tek PDF |
| DATAEXTRACTION | METRAJ | Blok, kablo ve malzeme listesi |
| PRESSPULL | KATIEXTRUDE | Kapalı sınırdan katı (`EXTRUDE` kalınlık ya da yüzey ağı verir) |
| MLINE | PLINE, OFFSET | İki yana ötele |
| LAYERP | U, LAYERSTATE | Kayıtlı katman durumu |
| REFEDIT | BEDIT | Blok düzenleyici |
| OOPS | U | Geri al |
| MREDO | REDO | Her çalıştırmada bir adım |
| DXFOUT | SAVEAS | DXF 2004 olarak kaydet |
| DXFIN | OPEN | DXF dosyasını aç |
| PDFATTACH | PDFIMPORT, IMAGEATTACH | Çizgiye çevir ya da resim altlık olarak ekle |
| FILTER | QSELECT | Özelliğe göre seç |
| LAYOUTWIZARD | LAYOUTNEW | Antetli yeni pafta |

Bu adlardan biri komut satırına yazılırsa "Bilinmeyen komut" iletisi VoltCAD karşılığını da söyler.

Karşılığı olmayanlardan sık kullanılanlar: TOLERANCE, DATALINK, VPCLIP, RENDER, SOLIDEDIT, ADDSELECTED, SPLINEDIT, SPELL, RENAME, VIEW, VPORTS, TABLESTYLE, DIMBREAK, DIMSPACE, DIMEDIT, CHSPACE, NCOPY, COPYTOLAYER, TCOUNT, HYPERLINK, SKETCH, SETBYLAYER, TXT2MTEXT, SCALETEXT, CENTERMARK, CENTERLINE, DIMCENTER, DIMJOGGED, DIMTEDIT, MSPACE, VPMAX, PLAN, 3DPOLY, MIRROR3D, ROTATE3D, BOX, CYLINDER, SPHERE, LOFT, SLICE, HELIX.
