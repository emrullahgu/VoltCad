# Ölçü stilleri ve MLEADER araçları (Ü3.8)

Kod: `src/dimstyle.js` (saf model) · `src/ext/dimstyle.js` (iletişim kutusu, komutlar, kancalar) · `src/mleadertools.js` (saf hizalama /
toplama) · `src/ext/mleadertools.js` (komutlar). Testler: `tests/dimstyle.test.js`, `tests/mleadertools.test.js`.
İlgili: akıllı ölçü [smartdim](smartdim.md) (DIM nesneye göre doğrusal / hizalı / yarıçap / çap / açı seçer), ilişkisel ölçü ve MLEADER
oluşturma [annot](annot.md).

## Ölçü stili yöneticisi — DIMSTYLE (D, DDIM, OLCUSTILLERI)

Çizimde **adlandırılmış ölçü stilleri** tutulur. Her yeni ölçü (DIM, DLI, DAL, DRA, DDI, DAN, DOR, DBA, DCO, QDIM) geçerli stilin
değerlerini ve adını alır.

İletişim kutusu:

- **Liste**: stiller, her birini kullanan ölçü sayısı, geçerli stil işareti.
- **Yeni**: seçili stilin kopyası (ad kutusuna yazılan adla). **Seçili ölçüden**: seçili bir VoltCAD ölçüsünün özelliklerinden stil.
- **Yeniden adlandır**, **Sil** (Standard, geçerli stil ve çizimde kullanılan stil silinmez), **Geçerli yap**.
- **Seçili stili değiştir**: alanlar seçili stile yazılır.
- **Geçerli stili geçersiz kıl**: alanlar stile değil, geçerli stilin geçersiz kılmalarına yazılır (AutoCAD "stil geçersiz kılmaları").
  Geçersiz kılınan alan turuncu çerçevelidir. **Stile kaydet** onları stile yazar, **Geçersiz kılmaları temizle** atar. Başka stil
  geçerli yapılınca geçersiz kılmalar atılır.
- **Karşılaştır**: iki stilin farklı değişkenleri tabloda.
- **Örnek**: 1234,5678 değerinin stille nasıl yazılacağı.
- **Değişen / yeniden adlandırılan stilleri kullanan ölçüleri güncelle** (varsayılan açık): Tamam'da bu ölçüler yeniden hesaplanır.
  Model, blok tanımları ve bütün paftalardaki (açılmamış olanlar dahil) ölçüler güncellenir; kullanım sayısı da hepsini sayar.
  İşlem, stil tablosuyla birlikte tek geri alma adımıdır. Adım bulunulan alandadır (model ya da pafta). Sonradan başka bir alanda
  düzenleme yapıldıysa geri alma o alandaki ölçülere dokunmaz; orada ayrıca geri alın.
- **Geçerli stili yeni çizimlerin varsayılanı yap** (varsayılan kapalı): geçerli değerleri kullanıcı tercihine yazar. Bu seçilmedikçe
  açılan ya da düzenlenen çizimin stilleri tercihi değiştirmez.

Stil adında `< > / \ " : ; ? * | , =`, ters tırnak ve denetim karakterleri kullanılamaz (AutoCAD kuralı); en çok 255 karakter. Geçersiz ad
değiştirilmez, reddedilir.

Eski tek ölçü stili tercihi (önceki DIMSTYLE iletişim kutusu) stil tablosu ilk kurulduğunda Standard'a taşınır. Eski basit iletişim
kutusu `app.dimStyleDialogLegacy` olarak durur.

### Değişkenler

Pencerede yedi sekme vardır; her değişken bir sekmededir ve etkisiz kalan alan soluk görünür:

| Sekme | Değişkenler |
|---|---|
| Çizgiler | DIMCLRD, DIMLWD, DIMDLE, DIMDLI, DIMSD1/2, DIMCLRE, DIMLWE, DIMSE1/2, DIMEXO, DIMEXE, DIMFXLON, DIMFXL |
| Simgeler ve oklar | DIMBLK, DIMSAH, DIMBLK1/2, DIMLDRBLK, DIMASZ, DIMTSZ, DIMCEN, DIMARCSYM, DIMJOGANG |
| Yazı | DIMTXSTY, DIMTXT, DIMCLRT, DIMTFILL, DIMTFILLCLR, DIMGAP (eksi: çerçeve), DIMTAD, DIMJUST, DIMTVP, DIMTIH, DIMTOH |
| Sığdırma | DIMATFIT, DIMTIX, DIMSOXD, DIMTMOVE, DIMTOFL, DIMUPT, DIMSCALE |
| Birincil birim | DIMLUNIT, DIMFRAC, DIMDEC, DIMDSEP, DIMRND, DIMPOST, DIMLFAC, DIMZIN, DIMAUNIT, DIMADEC, DIMAZIN |
| İkinci birim | DIMALT, DIMALTU, DIMALTD, DIMALTF, DIMALTRND, DIMALTZ, DIMAPOST |
| Toleranslar | DIMTOL, DIMLIM, DIMTP, DIMTM, DIMTDEC, DIMTFAC, DIMTOLJ, DIMTZIN, DIMALTTD, DIMALTTZ |

0 değeri DIMTXT, DIMASZ, DIMEXO, DIMEXE, DIMGAP ve DIMDLI'de otomatik demektir. DIMUPT 1: ölçü çizgisi için
gösterilen nokta yazının yerini de belirler.

Sığdırma: DIMATFIT 3 (en iyi) önce yazıyı içeride tutar, yazı sığmazsa okları içeride bırakır. DIMSOXD yalnız DIMTIX açıkken
etkilidir. Ölçü metninde MTEXT kodları (`\P`, `\S…;`, `\C…;`, `\X`) ve `%%c`, `%%d`, `%%p` çizilir.

## -DIMSTYLE (komut satırı)

`[Kaydet(S)/Geri yükle(R)/Durum(ST)/Uygula(A)/Liste(?)] <Geri yükle>`

- `S` Kaydet: geçerli stil + geçersiz kılmalar yeni (ya da var olan) stil adıyla kaydedilir ve geçerli olur. Var olan
  stil yeniden tanımlanırsa onu kullanan ölçüler güncellenir. Kaydet ve Geri yükle tek adımda geri alınır.
- `R` Geri yükle: stil adı yazın ya da bir ölçü seçin (o ölçünün stili geçerli olur; stili tabloda yoksa özelliklerinden yeni stil
  kurulur). `~ad` geçerli stille o stili karşılaştırır.
- `ST` Durum: geçerli değerler, geçersiz kılınanlar `*` ile.
- `A` Uygula: seçili (ya da tıklanan) ölçülere geçerli stil + geçersiz kılmalar.
- `?` Liste: stiller ve kullanım sayıları.

## DIMOVERRIDE (DOV)

Seçili ölçülerde değişken geçersiz kılar: değişken adı → değer (tekrarlanabilir) → Enter. Seçim yoksa ölçüleri tıklayın, Enter ile
uygulanır. `C` (Temizle) seçili ölçülerin geçersiz kılmalarını kaldırır. Ölçüye özgü geçersiz kılma (`_dovr`) stil güncellenince
korunur.

Ek açıklamalı ölçüde yazı, ok ve öteki boylar **kâğıt boyudur**, DIMSCALE uygulanmaz: `DIMTXT` 5 kâğıtta 5 mm'dir. Boyla ilgisi
olmayan bir değişken (ör. `DIMDEC`) kâğıt boylarını değiştirmez.

## Saklama ve dosya uyumluluğu

- **.vcad**: tablo, geçerli stil ve geçersiz kılmalar çizimle saklanır. Yalnız varsayılan Standard varsa hiçbir şey yazılmaz.
<!-- geliştirici -->
- **DXF 2004 yazımı**: her stil `DIMSTYLE` tablo kaydı olur. Aynı adlı kayıt (Standard)
  yerinde düzeltilir (DIMSCALE dahil). Yazıcının içerik anahtarlı `VOLTCAD_n` kayıtları Standard'ı şablon alır, DIMSCALE = 1 yazar. Otomatik (0) değerler somut değere çevrilerek yazılır. Başlıkta `$DIMSTYLE` geçerli stilin adıdır.
- Ölçünün stil adı ve geçersiz kılmaları VOLTCAD XDATA'sında `_dimstyle` alanında (ASCII JSON) saklanır; geri okumada `styleName` ve
  `_dovr` geri gelir. Ölçünün DXF 3 grubu gerçek stil adıdır; stilden farkları (ek açıklama ölçeği dahil) `ACAD` `DSTYLE`
  XDATA'sıdır. Tabloda olmayan ya da kaydı yazılmayan (otomatik Standard) stilde yazıcının `VOLTCAD_n` kaydı kullanılır.
<!-- /geliştirici -->
- **DXF / DWG okuması**: `DIMSTYLE` tablosu stillere çevrilir. `VOLTCAD_n` ve dış başvuru (`|`) kayıtları atlanır. Adı geçersiz ya da
  yinelenen kayıt alınmaz ve bildirilir. AutoCAD şablon
  değerlerindeki Standard, VoltCAD otomatik Standard'ı sayılır. Dosyada yalnız böyle bir Standard varsa tablo kurulmamış kalır.
- Bilinen sınır: otomatik değerler dosyaya somut yazıldığından DXF'ten geri okunan stilde "otomatik" bilgisi kalmaz (.vcad'de kalır).
  Geçerli stil `$DIMSTYLE` başlığından okunur (Türkçe adlar `\U+XXXX` kaçışıyla yazılır).

### Bütünleştirme (dosya uyumluluğu çalışması için)

<!-- geliştirici -->`src/dimstyle.js` dışa açık arayüzü:<!-- /geliştirici -->

- `dimStyleRecords(doc, {h0})` → çözülmüş değerli DIMSTYLE kayıtları `[{name, DIMSCALE, DIMTXT, …}]`.
- `dimStylePairs(rec, tpl, {handle, num, enc})` → şablon DIMSTYLE kaydından DXF çiftleri (`DXF_CODES` grup kodları).
- `importDimStyles(doc, entries, {current})` ← `db.dimstyles` (libredwg alan adları).
- `dimXdata(e)` / `setDimXdata(e, v)` → `_dimstyle` XDATA alanı.

Bağlantılar:

1. `src/dxf2004.js` `dimStyleFor(e)` adı `registerDimStyleRef` kancasından (`src/ext/dimstyle.js`) alır; `dimOverridePairs` farkları verir.
2. `src/parsecore.js` başlığı `DIMSTYLE` adını taşır.
3. DWG R2000: iki yazıcı da DXF'teki DIMSTYLE kayıtlarını DWG nesnesine çevirir. JS yazıcıda ölçünün kendisi hâlâ blok eklemesidir.
4. Kaynak yaması yalnız değişen değişkenleri değiştirir; VoltCAD'in modellemediği DIMSTYLE grupları aynen kalır.

## MLEADER araçları

Oluşturma (`MLEADER`), kılavuz ekle / kaldır (`MLEADEREDIT`) ve stiller (`MLEADERSTYLE`) [annot](annot.md) belgesinde.

### MLEADERALIGN (MLA, NOTHIZALA)

MLEADER'ları seçin → başvuru MLEADER'ını seçin → yön noktası. İçerik noktaları (yazının sol üst köşesi, bloğun ekleme noktası)
başvurudan geçen doğruya hizalanır. Ok uçları yerinde kalır, iniş noktası ve içerik birlikte taşınır. `O` seçenekleri:

- `D` **Dağıt**: iki nokta arasında eşit aralıkla.
- `P` **Paralel**: ilk kılavuzların son parçaları başvurununkine paralel olur (uzunluk korunur).
- `S` **Aralık**: başvurudan başlayarak verilen aralıkla.
- `U` **Hizala** (varsayılan).

Tek geri alma adımıdır.

### MLEADERCOLLECT (MLC, NOTTOPLA)

Aynı tür içerikli MLEADER'ları tek MLEADER'da toplar. İlk seçilenin kılavuzu kalır, diğerleri silinir. Seçenekler: `V` düşey,
`H` yatay (varsayılan), `W` sarmalı (sarma genişliği; 0 → üç öğe), `L` bütün kılavuzları toplanan MLEADER'a taşı. Tıklanan nokta
içerik konumudur.

- **Blok içerikli** (devre balonu vb.): bloklar yan yana / alt alta dizilir. İçerik, öznitelikli eklemelerden oluşan `VC_MLCOLLECT_n`
  bloğudur. DXF'e yazılır ve geri okunur. Blok tablosu geri alma dışıdır; kullanılmayan blok PURGE ile temizlenir.
- **Yazı içerikli**: yazılar birleşir (düşey: satır satır, yatay: boşlukla, sarmalı: yazı genişliğiyle).

### AIMLEADEREDITREMOVE (KILAVUZKALDIR)

Seçili MLEADER'dan tıklanan uca en yakın kılavuzu kaldırır (`MLEADEREDIT` `S` seçeneğinin kısayolu). Son kılavuz kaldırılamaz.

## İnceleme modu

`dimstylemgr`, `dimstylecl`, `dimoverride`, `mleaderalign`, `mleadercollect`, `mleaderremove` yasaktır (çizimi değiştirir).
Çekirdek `DIMSTYLE` (`dimstyle`) sınıfı değişmedi.
