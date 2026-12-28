# Ölçü düzenleme komutları

Bu sayfa çizilmiş ölçülerin düzenlenmesini anlatır. Ölçü çizme komutları (DIMLINEAR, DIMALIGNED, DIMRADIUS …): [olcu-komutlari.md](olcu-komutlari.md).

**Kod:** `src/commands/dims.js` (çizim istemleri), `src/dim/create.js` (ekleme: DIMASSOC, DIMUPT), `src/ext/dimtools.js` (düzenleme komutları), `src/dim/draw.js` (çizim motoru),
`src/dim/edit.js` (saf işlemler), `src/dim/nativize.js` (dosyadan gelen ölçüyü çevirme), `src/dim/persist.js` (ek veri).
**Testler:** `tests/dimtools.test.js`. İlgili: [ölçü stilleri](dimstyle.md), [akıllı ölçü](smartdim.md), [ilişkisel ölçü](annot.md).

## Düzenleme

| Komut | İş |
|---|---|
| `DIMEDIT` (DED) | Varsayılan yer, yeni metin (`<>` ölçülen değer), yazıyı döndür, eğik uzatma çizgileri |
| `DIMTEDIT` (DIMTED) | Yazıyı taşı; sol / sağ / orta / varsayılan / açı |
| `DIMSPACE` | Paralel ölçüleri tabandan eşit aralıklar; 0 = aynı hiza, Otomatik = yazının iki katı |
| `DIMBREAK` | Kesişen nesnelerde (otomatik), seçilen nesnede ya da iki nokta arasında kırar; Kaldır |
| `DIMINSPECT` | Denetim çerçevesi (yuvarlak, açılı, çerçevesiz), etiket ve oran; Kaldır |
| `DIMJOGLINE` (DJL) | Doğrusal / hizalı ölçü çizgisine kırık; Kaldır |
| `DIMJOGGED` (DJO) | Kırıklı yarıçap ölçüsü |
| `DIMCENTER` (DCE) | DIMCEN'e göre merkez işareti ya da eksen çizgileri |

Her işlem tek geri alma adımıdır. Dosyadan gelen (blok grafikli) ölçü ilk düzenlemede VoltCAD ölçüsüne çevrilir; çevrilemeyen
atlanır ve sayısı bildirilir. Tutamaçlar: uzatma başları, ölçü çizgisi, yazı.

Koordinat ölçüsü çizildiği KKS'nin eksenlerinde ölçer; nesne sonradan döndürülür ya da aynalanırsa ölçülen eksen de onunla
döner, değer değişmez (DXF 51).

## Sınırlar

- DIMBREAK kırılmaları, kıran nesne sonradan taşınınca kendiliğinden güncellenmez; komut yeniden verilir. MLEADER kırılmaz.
- Ölçü metninde canlı alan (FIELD) kullanılamaz.
- Denetim, kırılma ve kırık verisi VOLTCAD XDATA'sında saklanır; başka programlar bunları blok çizgisi olarak görür.
