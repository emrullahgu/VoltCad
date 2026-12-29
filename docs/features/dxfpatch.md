# DXF kaynak belge + yama (Ü2.3)

VoltCAD'in açtığı bir DXF yine DXF olarak kaydedilince dosya baştan yazılmaz. Kaynak dosya esas alınır ve yalnız değişen kısım yeniden yazılır:

- Kullanıcının dokunmadığı her şey kaynaktan **aynen** yazılır. Bunlar başlık değişkenleri, tablolar (bilinmeyen kayıtlar dahil), tanıtıcılar, kök sözlük ve uzantı sözlükleri, XDATA, proxy ve bilinmeyen varlık/nesneler, ACAD_TABLE ve DATALINK'tir.
- Yalnız değiştirilen, eklenen ya da silinen nesneler yeniden kodlanır.

Plan: `docs/arastirma/2026-12-21-urunlesme-plani.md` §4.2.

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/dxf/sourcedoc.js` | Kaynak DXF'in ham kayıt deposu. Her grup çiftinin özgün satırları saklanır. Bölüm, tablo, blok, pafta ve sözlük dizinleri de burada (saf JS). |
| `src/dxf/patchwriter.js` | Yükleme anı durum görüntüsü, değişiklik algısı ve yama yazıcısı (saf JS). |
| `src/ext/dxfpatch.js` | Yükleme bağlantısı, `DXFPATCH` sistem değişkeni ve kullanıcı iletisi. |
| `src/parsecore.js` | DXF metni `srcDxf` olarak ana tarafa geçer (en fazla 96 M karakter, R2000 ve üstü, ASCII DXF). |
| `src/dxf2004.js` | Her üst düzey varlığın yazdığı kayıtlar işaretlenir. Yazımın sonunda yama denenir; uygun değilse eski çıktı döner. |
| `src/ext/dwgout.js` | DWG yolu yama kullanmaz (`patch: false`; `src/dwg/pipeline.js` `DWG_DXF_OPTS`). |

## Nasıl çalışır

1. **Açılış:** <!-- geliştirici -->Kaynak metin belgeye bağlanır. Tüm yükleme kancalarından sonra her nesnenin içerik özeti alınır (`dxfident.contentHash`).<!-- /geliştirici --> Katman durumları, blok taban noktaları ve pafta adları da saklanır. Yeni tanıtıcılar kaynağın `$HANDSEED` değerinden başlar. Tanıtıcısı (5 grubu) olmayan ya da başka nesnenin tanıtıcısını taşıyan varlık kaydına açılışta yeni tanıtıcı verilir; böyle nesne kayıtta çoğalmaz, silinince geri gelmez (`src/dxf/givehandles.js`).
2. **Kayıt:** `writeDxf2004` önce tam çıktıyı üretir. Ardından kaynak, kayıt sırasıyla yazılır:
   - **Değişmeyen nesne:** kaynak satırları aynen yazılır.
   - **Değişen nesne:** yazıcının kaydı özgün tanıtıcıyla yazılır. Kaynaktaki uzantı sözlüğü ve reaktör grubu kayda taşınır. Başka uygulamaların XDATA'sını zaten `dxfpass` yazar.
   - **Silinen nesne:** kaydı çıkarılır. Sahip olduğu nesneler (uzantı sözlüğü ağacı) de çıkarılır. GROUP üyeliği, reaktör girdileri ve ACDSDATA kaydı temizlenir.
   - **Yeni nesne:** yazıcının kaydı ait olduğu alanın (model, pafta ya da blok) sonuna eklenir. Tanıtıcısı kaynakta varsa `$HANDSEED`'in üstünden yeni tanıtıcı verilir.
3. **Kapanış:** Yeni kayıtların ihtiyaç duyduğu şeyler kaynakta yoksa eklenir. Bunlar katman, çizgi tipi, yazı/ölçü stili, APPID, blok tanımı (`*D` ölçü blokları dahil), nesne ve CLASS kayıtlarıdır. Hem tanıtıcı hem ad başvuruları izlenir. Yazıcının ürettiği anonim blok adı kaynakta varsa yeni bir ad verilir.
4. **Başlık:** Yalnız VoltCAD'in yönettiği değişkenler değişir. <!-- geliştirici -->Bunlar `$INSUNITS`, `$LTSCALE`, `$PSLTSCALE` ve eklenti başlık kancalarıdır.<!-- /geliştirici --> Geçerli ölçü stili, o stilin değerleri ya da geçersiz kılmalar değiştiyse `$DIM…` değişkenleri de yeni stile eşitlenir. Bir değişiklik varsa `$EXTMIN`/`$EXTMAX` da güncellenir; kaynak sınırlarıyla birleştirilir, daraltılmaz. `$HANDSEED` gerekirse yükselir. LIMITS değişince (yeniden adlandırılan paftada da) model için `$LIMMIN`/`$LIMMAX` ve Model LAYOUT kaydı, pafta için o LAYOUT kaydının sınırları (etkin paftada `$PLIMMIN`/`$PLIMMAX` de) yazılır; kaynakta yoksa eklenir. `$TEXTSTYLE` geçerli yazı stilini izler (Standard dahil). Metin ve tanıtıcı değerleri dizgi olarak karşılaştırılır: "01" ve "1" ayrı katmandır.
5. **Tablolar:** Kayıt bazında birleştirilir. Tablo başındaki kayıt sayısı güncellenir.
   - **Katman:** Değişen katmanın kaydı yerinde yamanır: 2, 70, 62, 420, 6, 290 ve 370 grupları ile saydamlık XDATA'sı (`AcCmTransparency`). Diğer grupları aynen kalır. Gerçek siyah (0,0,0) 62 = 7 ve 420 = 0 olarak yazılır. Kaynakta olmayan bir çizgi tipi verilirse LTYPE kaydı da eklenir. Yeniden adlandırılan katman (UID ile tanınır) aynı kayıtta kalır; tanıtıcısı, XDATA'sı ve uzantı sözlüğü korunur. VoltCAD'in yüklemediği nesnelerdeki katman adı da yeni adı izler.
   - **Yazı stili ve çizgi tipi:** Değişen kayıt aynı tanıtıcıyla yenilenir; uzantı sözlüğü ve başka uygulamaların XDATA'sı taşınır. Yeni stil kullanılmasa da eklenir.
   - **Ölçü stili:** Yalnız değişen değişkenlerin grupları değişir; diğer gruplar (ör. DIMBLK) aynen kalır. Yeni stil eklenir, yeniden adlandırılan stil tanıtıcısını korur. `$DIMSTYLE` yalnız geçerli stil değişince yazılır. Yazıcının `VOLTCAD_n` kaydı kaynaktaki aynı adlı farklı kaydı ezmez, yeni ad alır.
   - **Silme:** Silinen katman, stil, çizgi tipi ya da bloğu kaynaktan korunan bir kayıt hâlâ kullanıyorsa tanım silinmez ve kullanıcıya bildirilir. Böylece tanımsız ada başvuru kalmaz.
   - **Blok başlığı:** Taban noktası, açıklama, birim, parçalanabilirlik, eşit ölçek, dış referans yolu ve bayrakları (bağlama dahil) güncellenir.
   - **Ad eşleme:** `\U+XXXX` kaçışı çözülür. Türkçe adlar kaçışlı ya da düz yazılsa da aynı kayıtla eşleşir.
6. **OBJECTS:** Kaynak nesneler aynen kalır. `VOLTCAD_*` kök sözlük girdileri değiştiyse yenilenir. `VOLTCAD_UID` yalnız başka bir değişiklik varsa yenilenir, böylece değişmeyen dosya aynen kalır. Yeni grup ve yeni sözlük girdileri eklenir. İçeriği değişen grubun kaydı aynı tanıtıcıyla yeniden yazılır; VoltCAD'in yüklemediği üyeleri korunur. Çözülen grup çıkarılır. Katman durumları (`ACAD_LAYERSTATES`) durum bazında yenilenir, eklenir ya da çıkarılır. Sayfa ayarı değişince LAYOUT kaydının yalnız değişen AcDbPlotSettings grupları yazılır; adlandırılmış ayarlar (PLOTSETTINGS) eklenir, yamanır ya da çıkarılır. Çizim birimi değişince model ayarlarının ölçek grupları (142/143) da yenilenir; ayarın model/pafta türü (grup 70, bit 1024) korunur. Bir `VOLTCAD_*` verisinin son öğesi silinirse kaynaktaki kaydı da çıkarılır.
7. **UID kalıcılığı:** VoltCAD verisi (ör. kısıt, devre) değişmemiş bir nesnenin UID'sine başvurabilir. Bu durumda o nesnenin kaydının sonuna yalnız `VOLTCAD` XDATA'sı eklenir; kaydın geri kalanı aynen kalır.

R2007 (AC1021) öncesi kaynakta ASCII dışı karakterler `\U+XXXX` olarak yazılır. Böylece çıktı her kayıt kodlamasında aynı baytları taşır; anlamı değişmez.

## Geri dönüş (tam yeniden yazım)

Aşağıdaki durumlarda eski yol kullanılır: çizim şablondan baştan yazılır.

- Kaynak yok. Örnek: yeni çizim, `.vcad` ya da DWG'den açılan çizim.
- Kaynak 96 M karakterden büyük, ikili DXF ya da R12.
- `DXFPATCH = 0` ya da `DXFPASS = 0`.
- Pafta değişikliği kaynağa güvenle işlenemedi. Olağan pafta ekleme, silme ve yeniden adlandırma yamayla yazılır (`src/dxf/patchlayouts.js`). Bütün paftalar silinip yenileri konursa ilk yeni pafta etkin paftanın kaydını devralır.
- Yama sırasında hata oldu.

Bu durumda, kaynak yoksa ileti verilmez. Diğer durumlarda kullanıcıya nedeni bildirilir.

## Yalnız genel özellik değişince

ACAD_TABLE, MULTILEADER ve LIGHT kaydında yalnız katman, renk, çizgi tipi, tip ölçeği, kalınlık ya da saydamlık değiştiyse kaynak kaydın yalnız bu grupları yazılır (`src/dxf/recommon.js`). Gövde aynen kalır; tablo değişikliği kaybolmaz, dosyadan gelen çoklu kılavuz patlatılmaz.

Kaynaktaki geçerli katman silinmişse `$CLAYER` 0 yazılır.

## Kayıp raporu

VoltCAD 3B katısı birden çok POLYFACE MESH kaydı olabilir; kaynak tanıtıcılarından tanınır, değişince ya da silinince bütün parçaları birlikte yenilenir ya da çıkarılır.

`DOSYARAPORU` son yama kaydının özetini gösterir: aynen yazılan, değişen, yeni, silinen ve tanınmayan kayıt sayıları. Değişmeyen nesneler "korunur" sayılır (ör. ACAD_TABLE, MLINE).

Bazı değişiklikler yazılamaz. O zaman nesnenin kaynaktaki özgün hali korunur ve kullanıcıya bildirilir. Sessiz silme olmaz.

- Yazıcının hiç yazmadığı nesne. Örnekler: kullanılmayan bir bloğun içeriği; bloğu çözülemeyen ACAD_TABLE'ın genel özellikler dışındaki değişikliği.
- Pafta penceresi değişiklikleri. Yazıcı pencerenin özgün tanıtıcısını taşımaz.
- Hiçbir nesnenin kullanmadığı yerleşik çizgi tipi. Sizin yüklediğiniz çizgi tipi kullanılmasa da yazılır.

## Sınırlar

- Değişen nesnede yalnız VoltCAD'in modellediği alanlar yazılır. Kaynak kayıttaki bilinmeyen alt sınıf grupları birleştirilmez. Uzantı sözlüğü, reaktörler ve yabancı XDATA ise korunur.
- LibreDWG'nin yanlış okuduğu bir alan, nesne değişince yanlış değerle yazılır. Örnek: bazı AC1032 dosyalarında katman adı. Değişmeyen nesneler bundan etkilenmez.
- Değişen ya da silinen ölçünün eski `*D` bloğu, onu kullanan başka kayıt yoksa dosyadan çıkarılır (`src/dxf/patchdims.js`). Başka bir kayıt kullanıyorsa kalır. Yay uzunluğu ölçüsü de aynı kurala uyar; dosyadaki kaydıyla eşlenir, yeniden kaydedince çoğalmaz.
- Nesne model ile paftalar ya da paftalar arasında taşınırsa kayıt eski bölümde kalabilir.
- Katman yeniden adlandırılınca ağ köşeleri, LAYER tablosunda tanımı olmayan katmanlar ve yüklenmeyen kayıtlar da yeni adı izler. Yeniden adlandırılan bloğun **içindeki** nesneler yeni tanıtıcı alır.
- Yama yalnız DXF içindir. DWG yerinde düzenleme ayrı bir iştir (Ü2.6).

## Sistem değişkeni

| Ad | Değer | İşlev |
|---|---|---|
| `DXFPATCH` | 1 (varsayılan) / 0 | 1: kaynak yaması. 0: her zaman baştan yaz. Tarayıcı deposunda saklanır. |
