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
| ETRANSMIT, ARCHIVE | PROJEPAKET | Çizim, PDF ve raporlar tek pakette |
| SHEETSET, BATCHPLOT | PUBLISH | Birden çok pafta ve çizim, tek PDF |
| MLINE | PLINE, OFFSET | İki yana ötele |
| LAYOUTWIZARD | LAYOUTNEW | Antetli yeni pafta |

Bu adlardan biri ya da kısaltması (ör. `ML`) komut satırına yazılırsa benzer adlı bir komut çalıştırılmaz; ileti VoltCAD karşılığını söyler.

Karşılığı olmayanlardan sık kullanılanlar: TOLERANCE, DATALINK, RENDER, SOLIDEDIT, HYPERLINK, HELIX.
