# DWG yerinde kayıt (özgün sürümle geri kaydet)

DWG dosyasından açılan çizim, **açıldığı DWG sürümüyle** geri kaydedilebilir. Değişmeyen her nesne kaydı (OLE/Excel
çerçeveleri, proxy nesneler, XDATA, sözlükler, tablolar, MULTILEADER, ACIS katıları, VoltCAD'in tanımadığı sınıflar) dosyada
**bayt bayt aynı** kalır. Yalnız değişen nesneler yeniden kodlanır. Böylece "DXF'e çevir → yeniden DWG üret" yolundaki kayıplar
oluşmaz.

> **Doğrulama durumu:** Her kayıt LibreDWG ile yeniden okunup karşılaştırılır. **AutoCAD / DWG TrueView / ODA File Converter
> ile açma ve AUDIT denetimi henüz sahip tarafından yapılmadı.** Bu denetim temiz çıkmadan "AutoCAD ile uyumlu" denmez
> <!-- geliştirici -->(karar 13).<!-- /geliştirici --> <!-- geliştirici -->Denetim adımları: `docs/arastirma/2026-12-21-dwg-poc.md` §7.<!-- /geliştirici -->

<!-- geliştirici -->Kaynak: ürünleşme planı `docs/arastirma/2026-12-21-urunlesme-plani.md` §3.6, §4, §8.1 (Ü2.6), §9 karar 9 ve 10;
PoC raporu `docs/arastirma/2026-12-21-dwg-poc.md`.<!-- /geliştirici -->

## Komutlar ve ayarlar

| Komut | Takma adlar | İşlev |
|---|---|---|
| `DWGSAVEBACK` | `DWGYERINDE`, `DWGGERIKAYDET` | Çizimi özgün DWG sürümüyle yerinde kaydeder; yapılamazsa nedenini gösterir ve yedek kayıt yolunu önerir |

- Menü: **Dosya → Dışa aktar → DWG: özgün sürümle kaydet (yerinde)…** (üst çubuktaki **Dışa aktar ▾** listesinde de vardır)
- `Ctrl+S`: yalnız `DWGCTRLS = 1` iken bu yolu kullanır (kullanıcı kapsamı, varsayılan `0`; ayrıntı aşağıda, §Kaydet bağlantısı).
  **Farklı kaydet** listesindeki "DWG (özgün sürüm)" bu ayardan bağımsızdır; çizim yerinde kaydedilebilen bir DWG'den açıldıysa sunulur.
  Varsayılan, çıktılar AutoCAD / ODA'da denetlenene kadar kapalı kalır. `0` iken pencere açılmaz, mevcut DXF kaydı sürer.
- Sistem değişkeni `DWGINPLACE` (kullanıcı kapsamı, varsayılan `1`): `0` yerinde kaydı kapatır, her zaman yedek kayıt yolu kullanılır
  (`DWGSAVEBACK` yedek seçenekler penceresini açar).
- Kapatma anahtarı (geliştirici): `localStorage['voltcad.dwgInplace'] = '0'` ya da Node'da `VOLTCAD_DWG_INPLACE=0`.
- Masaüstünde dosya, kullanıcının açtığı `.dwg` yoluna pencere açılmadan yazılır (`ISAVEBAK` açıksa önce `.bak` yedeği alınır,
  yazım atomiktir). Sürükle-bırakla açılan çizimde yol bilinmez, dosya adı sorulur. Farklı kaydet belgeyi yeni dosyaya taşır:
  sonraki kayıt yeni dosyaya gider, özgün dosyaya dokunulmaz. Web'de kayıt/indirme.
- DWG ve DXF yolları ayrıdır: DWG kaydı yalnız açılan `.dwg` dosyasının yolunu kullanır ve
  değiştirmez. Ana süreç de içeriği denetler: DWG baytları yalnız `.dwg` adıyla, diğer veriler yalnız başka uzantıyla yazılır.
- Masaüstünde pencere açılmadan yazmadan hemen önce diskteki dosya denetlenir (boy + SHA-256). Çizimin dayandığı sürümle aynı değilse
  (başka kullanıcı ya da program kaydetmiş) **üzerine yazılmaz**; yalnız "Farklı adla kaydet" sunulur. İçerik zaten aynıysa (değişiklik
  yok) dosyaya ve `.bak`'a dokunulmaz.
- DXF kaydından sonra DWG'ye yerinde kaydedilirse dosya kilidi ve dış değişiklik izleme DWG'ye döner (sonraki DXF kaydında DXF'e).
- Kayıt sürerken çizim düzenlenebilir. Yazılan içerik kaydın başladığı andaki çizimdir; sonraki düzenlemeler "kaydedilmemiş" kalır,
  kullanıcı uyarılır ve bir sonraki kayıtta yazılır. Aynı anda tek kayıt çalışır; yazma 2 dk + MB başına 6 sn içinde yanıt vermezse
  kayıt iptal edilir.
- Projede saklananlar (`ext.dwginplace.last`): son kaydın tarihi, sürümü, işlem sayıları ya da yerinde kaydın neden yapılmadığı.

## Ne yerinde kaydedilir

| Değişiklik | Yerinde | Not |
|---|---|---|
| Model uzayındaki LINE'ın uç noktaları | evet | Diğer özellikler (katman, renk…) değişmemiş olmalı |
| Model uzayına yeni LINE | evet | Var olan katman; renk ByLayer / ByBlock / ACI; çizgi tipi, kalınlık, ölçek ByLayer; XDATA ve VoltCAD verisi (tel no, kablo, oda…) yok; var olan varlıkların üstünde |
| Model uzayındaki basit varlığın silinmesi | evet | LINE, POINT, CIRCLE, ARC, LWPOLYLINE, ELLIPSE, SPLINE, RAY, XLINE, SOLID, TRACE, 3DFACE, TEXT, MTEXT; tepkisi / uzantı sözlüğü olmayan; sahip bloğunda çizim sırası tablosu olmayan |
| `TEXTSIZE` (varsayılan yazı yüksekliği) | evet | Başlıktaki alan değiştirilir, öteki başlık değişkenleri aynen kalır; yazılan değer LibreDWG ile geri okunup denetlenir |
| Yalnız açılışta yenilenen antet kaydı | evet | DWGPROPS değeriyle yazılmış DWG açılınca antetin görünen yazısı değişmez; bu yüzden yeni çizgi eklenebilir. |
| Başka her şey | hayır | Diğer türlerde değişiklik, yeni (LINE dışı) varlık, XDATA ya da VoltCAD verisi (tel no, kesit, kablo, oda, çapraz başvuru…) değişikliği, katman/blok/pafta/stil/başlık değişikliği, çizim sırası değişikliği |

DWG'den gelen bir çizginin kopyası (COPY, OFFSET, TRIM, EXPLODE…) ya da kayıttan sonra geri alınan silinmiş çizgi **yeni LINE** sayılır.
Özgün kayıtta gerçek renk, kalınlık (thickness), ByBlock/Continuous çizgi tipi, çizim stili, malzeme, gölge, görsel stil, XDATA, tepki ya da
uzantı sözlüğü varsa eklenmez, kayıt reddedilir. Bu özelliklerin çoğunu DWG okuyucusu bildirmediği için kayıtlar açılışta ayrıca okunur ve
sade olmayan varlıklar `_dwgRaw` alanıyla damgalanır (`src/dwg/inplace/audit.js`). Damga, özelliği sonradan değiştirseniz de kalır (güvenli taraf).

"Hayır" durumunda yerinde kayıt **yapılmaz**: kullanıcı verisi sessizce kaybolmasın diye bildirim penceresi nedenleri listeler
ve şu seçenekleri sunar: **DWG R2000 kopyası olarak kaydet** (`DWGOUT` akışı, `docs/features/dwgwrite.md`), Ctrl+S'den
gelindiyse **DXF 2004 olarak kaydet**, ya da **Vazgeç**. Özgün dosyaya dokunulmaz.

## Sürümler

| Sürüm | Yerinde kayıt | Sınama |
|---|---|---|
| R2000 (AC1015) | değiştir / ekle / sil | `samples/example_2000.dwg` |
| R2018 (AC1032) | değiştir / ekle / sil | `samples/example_2018.dwg` |
| R2010 (AC1024), R2013 (AC1027) | değiştir / ekle / sil (kod düzeyinde, açık onayla) | **örnek dosya yok, sınanmadı** |
| R13/R14, R2004 (AC1018), R2007 (AC1021) | hayır | Kullanıcıya "bu sürüm desteklenmiyor" bildirimi + yedek kayıt yolu |

R2010 ve R2013'te varsayılan seçenek yedek kayıt yoludur. Kullanıcı uyarı penceresinde "Yine de yerinde kaydet (farklı adla)" seçerse
yerinde kayıt yapılır ve dosya adı her seferinde sorulur; özgün dosyanın üzerine sessizce yazılmaz.

Desteklenmeyen sürümde bildirim dosya sürümünü, nedenini ve desteklenen sürümleri gösterir.

## Doğrulama (her kayıtta)

Yazılan baytlar iki bağımsız denetimden geçer. Biri bile tutmazsa yazım **iptal edilir**, hiçbir bayt yazılmaz ve yedek yola
düşülür (hasarlı DWG yazılmaz):

1. **Kap denetimi (kendi okuyucumuz):** CRC'ler ve sayfa sağlamaları; değişmemesi gereken her nesne kaydı bayt bayt aynı;
   eklenenler var, silinenler yok; `$HANDSEED` beklenen değerde; değişmeyen bölümler (R2004+) bayt bayt aynı.
2. **LibreDWG ile yeniden okuma:** ölümcül hata yok; hata kodu kaynakla aynı; nesne sayısı ve tür envanteri yalnız beklenen
   kadar farklı; kaynaktaki varlık tanıtıcıları (silinenler hariç) duruyor; düzenlenmeyen varlıkların dökümü aynı; değiştirilen
   ve eklenen LINE uç noktaları doğru.

LibreDWG, R2000'de XDATA uygulama adının sonuna değişken bellek kalıntısı ekler. Dökümü farklı çıkan varlığın kaydı kendi okuyucumuzla
karşılaştırılır: kayıt aynıysa (ya da yalnız zincir bağı değişmiş ve fark yalnız bu addaysa) ret nedeni sayılmaz (`report.unstable`). Resim ve WIPEOUT kırpma köşelerinde de aynı kural geçerlidir: sarmalayıcı iki sayılık
köşeyi üçer sayı okuyup dizinin sonundan taşar; taşan sayılar karşılaştırılmaz, köşelerin tamamını kendi okuyucumuz doğrular.

Eklenen LINE'ın katmanı ve rengi (gerçek renk dahil), değiştirilen LINE'ın uç nokta dışındaki alanları da karşılaştırılır. LibreDWG yüklenemezse ya da
varlık dökümünü çıkaramazsa yazım yapılmaz. Eklemede AuxHeader'daki `$HANDSEED` kopyası bulunamazsa yazım yapılmaz. VoltCAD'in kendi yazdığı DWG R2000 dosyasında bu bölüm dosyanın sonundadır ve kopya başlıktaki değerin bir fazlasıdır; bu düzen de tanınır.

## Mimari

| Dosya | Görev |
|---|---|
| `src/dwg/inplace/source.js` | Açılışta özgün baytların kopyası (yalnız desteklenen sürümler, ≤ 128 MB) ve sürüm desteği |
| `src/dwg/inplace/audit.js` | Açılış denetimi: okuyucunun bildirmediği özellikleri taşıyan varlıkları damgalar (ayrıştırma işçisinde) |
| `src/dwg/inplace/plan.js` | Açılış anlık görüntüsü (tanıtıcı + kayıpsız içerik imzası) ve kayıt planı: VoltCAD değişiklikleri → DWG işlemleri |
| `src/dwg/inplace/save.js` | Üretim girişi `saveInplace(src, ops, {lib})`: hep-ya-hiç uygula → yaz → iki aşamalı doğrulama |
| `src/dwg/inplace/verify.js` | Kap denetimi ve LibreDWG denetimi |
| `src/dwg/inplace/r2000file.js`, `edit.js` | R2000 kabı ve nesne düzenleme (PoC'den) |
| `src/dwg/inplace/r2004file.js` | R2004+ sayfalı kap (LZ77, sağlamalar, şifreli başlık) |
| `src/dwg/inplace/r2010obj.js` | R2007+ dize akışı, bölüm düzeni, sınıflar, `$HANDSEED` (AcDb:Header) ve AuxHeader kopyası, BLOCK_HEADER sahiplik listesi, LINE kodlayıcısı |
| `src/dwg/inplace/r2010edit.js` | R2010+ oturumu: LINE değiştir, LINE ekle, basit varlık sil, bölümleri yeniden kur |
| `src/dwg/inplace/messages.js` | İşçiden gelen iletilerin arayüz diline çevrilmesi |
| `src/ext/dwginplace.js` | Arayüz: yükleme kancası, komut, menü, `DWGINPLACE`, kayıt işleyicisi, bildirimler |
| `src/dwgwriter.worker.js` | `inplace` iletisi: yerinde yazım + doğrulama işçide (arayüz kilitlenmez) |
| `src/parsecore.js` | DWG açılışında `db.dwgSource` (özgün baytlar) |

İçerik imzası tam duyarlıklı sayıları, `xdata`, `_pass` ve `_` önekli bütün alanları (`_wire`, `_wno`, `_room`…) ve eklentilerin
`registerXdataField` ile bildirdiği alanları kapsar. Yalnız `plan.js` `TRANSIENT` listesindeki geçici alanlar atlanır. Nesneye yeni bir
önbellek alanı ekleyen kod bu listeyi güncellemezse sonuç gereksiz bir ret olur, veri kaybı olmaz.

R2010+ ekleme/silmenin ayrıntıları:

- Tanıtıcı ayırma: yeni tanıtıcı `$HANDSEED`'den alınır; `$HANDSEED` (AcDb:Header ana akışı) ve AuxHeader kopyası (R2018'de
  85. bayt; yalnız eski değere eşitse) güncellenir. Değerin bayt sayısı büyürse başlık bölümü bir bayt uzar.
- R2004+'ta varlık zinciri yoktur: blok kaydı sahip olduğu varlıkları BL sayı + tanıtıcı listesiyle tutar. Liste öncesi BLOCK,
  sonrası ENDBLK nesnesi olmalıdır; değilse düzen tanınmamış sayılır ve işlem reddedilir.
- Yeni LINE kaydı AutoCAD'in varsayılanlarıyla kodlanır. Kodlayıcı kapısı: dosyadaki sade bir LINE önce aynı kodlayıcıyla bayt
  bayt yeniden üretilmelidir (örnek dosyadaki 5 sade LINE'ın 5'i birebir).
- Blok dizini dosya başına bir kez kurulur; sahiplik listesi değişiklikleri toplanıp blok başına tek yazımda uygulanır (süre işlem
  sayısı × nesne sayısı ile büyümez).
- Nesne haritası (AcDb:Handles) yeniden üretilir; eklenen kayıtlar nesne bölümünün sonuna yazılır.

## Kaydet bağlantısı

`Ctrl+S` önce kayıt işleyicilerini çağırır (`src/savedrawing.js` → `runSaveHandlers`, `src/ext-api.js`). Bu birimin işleyicisi yalnız
`DWGCTRLS = 1` iken, DWG'den açılmış ve adı `.dwg` olan çizimde devreye girer; kullanıcı yedek seçeneklerde "DXF 2004" seçerse `false`
döner ve DXF kaydı sürer. Farklı kaydet'te "DWG (özgün sürüm)" seçilince aynı yerinde kayıt doğrudan çalışır; `DWGCTRLS = 1` ise
listede bu biçim seçili gelir.

## Sınırlar

- Diskte değişiklik denetimi yalnız masaüstündedir; web kaydetme penceresi / indirme kullanır.
- Kâğıt uzayına ve bloklara ekleme yok (R2007+ `$PAPER_SPACE` tanıtıcısı çözülmüyor; R2000'de motor destekli, plan kapsamı dışı).
- Silinen varlığı tepkisiz gösteren başvurular (XRECORD, IDBUFFER, dizinler) aranmaz; AutoCAD AUDIT bunları raporlayabilir.
- `TDUPDATE` ve AcDb:ObjFreeSpace güncellenmez.
- R2004+ sayfa düzeni AutoCAD'inkiyle aynı değildir (yeniden numaralama, boşluk sayfası yok); bölüm içerikleri aynıdır.
- Paftayı görüntülemek (kâğıt uzayı belgesinin kurulması) belge özetini değiştirebilir; o durumda yerinde kayıt yerine yedek
  kayıt yolu önerilir (güvenli taraf).
