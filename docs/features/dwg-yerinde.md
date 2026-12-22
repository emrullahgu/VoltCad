# DWG yerinde kayıt (özgün sürümle geri kaydet)

DWG dosyasından açılan çizim, **açıldığı DWG sürümüyle** geri kaydedilebilir. Değişmeyen her nesne kaydı (OLE/Excel
çerçeveleri, proxy nesneler, XDATA, sözlükler, tablolar, MULTILEADER, ACIS katıları, VoltCAD'in tanımadığı sınıflar) dosyada
**bayt bayt aynı** kalır. Yalnız değişen nesneler yeniden kodlanır. Böylece "DXF'e çevir → yeniden DWG üret" yolundaki kayıplar
oluşmaz.

> **Doğrulama durumu:** Her kayıt LibreDWG ile yeniden okunup karşılaştırılır. **AutoCAD / DWG TrueView / ODA File Converter
> ile açma ve AUDIT denetimi henüz sahip tarafından yapılmadı.** Bu denetim temiz çıkmadan "AutoCAD ile uyumlu" denmez
> (karar 13). Denetim adımları: `docs/arastirma/2026-12-21-dwg-poc.md` §7.

Kaynak: ürünleşme planı `docs/arastirma/2026-12-21-urunlesme-plani.md` §3.6, §4, §8.1 (Ü2.6), §9 karar 9 ve 10;
PoC raporu `docs/arastirma/2026-12-21-dwg-poc.md`.

## Komutlar ve ayarlar

| Komut | Takma adlar | İşlev |
|---|---|---|
| `DWGSAVEBACK` | `DWGYERINDE`, `DWGGERIKAYDET` | Çizimi özgün DWG sürümüyle yerinde kaydeder; yapılamazsa nedenini gösterir ve yedek yazıcıyı önerir |

- Menü: **Dışa aktar ▾ → DWG — özgün sürümle kaydet (yerinde)…**
- `Ctrl+S` / Farklı kaydet: DWG'den açılan çizimde bu yol varsayılandır (bağlantı noktası aşağıda, §Bağlantı).
- Sistem değişkeni `DWGINPLACE` (kullanıcı kapsamı, varsayılan `1`): `0` yerinde kaydı kapatır, her zaman yedek yazıcı kullanılır.
- Kapatma anahtarı (geliştirici): `localStorage['voltcad.dwgInplace'] = '0'` ya da Node'da `VOLTCAD_DWG_INPLACE=0`.
- Masaüstünde dosya özgün yoluna yazılır (`ISAVEBAK` açıksa önce `.bak` yedeği alınır, yazım atomiktir). Web'de kayıt/indirme.
- Proje verisi (`ext.dwginplace.last`): son kaydın tarihi, sürümü, işlem sayıları ya da yerinde kaydın neden yapılmadığı.

## Ne yerinde kaydedilir

| Değişiklik | Yerinde | Not |
|---|---|---|
| Model uzayındaki LINE'ın uç noktaları | evet | Diğer özellikler (katman, renk…) değişmemiş olmalı |
| Model uzayına yeni LINE | evet | Var olan katman; renk ByLayer / ByBlock / ACI; çizgi tipi, kalınlık, ölçek ByLayer; XDATA yok |
| Model uzayındaki basit varlığın silinmesi | evet | LINE, POINT, CIRCLE, ARC, LWPOLYLINE, ELLIPSE, SPLINE, RAY, XLINE, SOLID, TRACE, 3DFACE, TEXT, MTEXT; tepkisi / uzantı sözlüğü olmayan; sahip bloğunda çizim sırası tablosu olmayan |
| Başka her şey | hayır | Diğer türlerde değişiklik, yeni (LINE dışı) varlık, katman/blok/pafta/stil/başlık değişikliği, çizim sırası değişikliği |

"Hayır" durumunda yerinde kayıt **yapılmaz**: kullanıcı verisi sessizce kaybolmasın diye bildirim penceresi nedenleri listeler
ve şu seçenekleri sunar: **Yedek yazıcıyla DWG (R2000) kaydet** (`DWGOUT` akışı, `docs/features/dwgwrite.md`), Ctrl+S'den
gelindiyse **DXF 2004 olarak kaydet**, ya da **Vazgeç**. Özgün dosyaya dokunulmaz.

## Sürümler

| Sürüm | Yerinde kayıt | Sınama |
|---|---|---|
| R2000 (AC1015) | değiştir / ekle / sil | `samples/example_2000.dwg` |
| R2018 (AC1032) | değiştir / ekle / sil | `samples/example_2018.dwg` |
| R2010 (AC1024), R2013 (AC1027) | değiştir / ekle / sil (kod düzeyinde) | **örnek dosya yok, sınanmadı** |
| R13/R14, R2004 (AC1018), R2007 (AC1021) | hayır | Kullanıcıya "bu sürüm desteklenmiyor" bildirimi + yedek yazıcı |

Desteklenmeyen sürümde bildirim dosya sürümünü, nedenini ve desteklenen sürümleri gösterir.

## Doğrulama (her kayıtta)

Yazılan baytlar iki bağımsız denetimden geçer. Biri bile tutmazsa yazım **iptal edilir**, hiçbir bayt yazılmaz ve yedek yola
düşülür (hasarlı DWG yazılmaz):

1. **Kap denetimi (kendi okuyucumuz):** CRC'ler ve sayfa sağlamaları; değişmemesi gereken her nesne kaydı bayt bayt aynı;
   eklenenler var, silinenler yok; `$HANDSEED` beklenen değerde; değişmeyen bölümler (R2004+) bayt bayt aynı.
2. **LibreDWG ile yeniden okuma:** ölümcül hata yok; hata kodu kaynakla aynı; nesne sayısı ve tür envanteri yalnız beklenen
   kadar farklı; kaynaktaki varlık tutamaçları (silinenler hariç) duruyor; düzenlenmeyen varlıkların dökümü aynı; değiştirilen
   ve eklenen LINE uç noktaları doğru.

LibreDWG yüklenemezse yazım yapılmaz.

## Mimari

| Dosya | Görev |
|---|---|
| `src/dwg/inplace/source.js` | Açılışta özgün baytların kopyası (yalnız desteklenen sürümler, ≤ 128 MB) ve sürüm desteği |
| `src/dwg/inplace/plan.js` | Açılış anlık görüntüsü (tutamaç + içerik özeti) ve kayıt planı: VoltCAD değişiklikleri → DWG işlemleri |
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

R2010+ ekleme/silmenin ayrıntıları:

- Tutamaç ayırma: yeni tutamaç `$HANDSEED`'den alınır; `$HANDSEED` (AcDb:Header ana akışı) ve AuxHeader kopyası (R2018'de
  85. bayt; yalnız eski değere eşitse) güncellenir. Değerin bayt sayısı büyürse başlık bölümü bir bayt uzar.
- R2004+'ta varlık zinciri yoktur: blok kaydı sahip olduğu varlıkları BL sayı + tutamaç listesiyle tutar. Liste öncesi BLOCK,
  sonrası ENDBLK nesnesi olmalıdır; değilse düzen tanınmamış sayılır ve işlem reddedilir.
- Yeni LINE kaydı AutoCAD'in varsayılanlarıyla kodlanır. Kodlayıcı kapısı: dosyadaki sade bir LINE önce aynı kodlayıcıyla bayt
  bayt yeniden üretilmelidir (örnek dosyadaki 5 sade LINE'ın 5'i birebir).
- Nesne haritası (AcDb:Handles) yeniden üretilir; eklenen kayıtlar nesne bölümünün sonuna yazılır.

## Bağlantı (komut satırı oturumu için)

`main.js` bu birimde değiştirilmedi (paralel oturum kuralı). `Ctrl+S` / Farklı kaydet'in DWG'den açılan çizimde yerinde
kayda gitmesi için `src/main.js` `saveDxf()` başına tek satır eklenmelidir:

```js
if (format !== 'r12' && await runSaveHandlers({ saveAs, format })) return; // Ü2.6: DWG yerinde kayıt (src/ext/dwginplace.js)
```

(`runSaveHandlers` `src/ext-api.js`'ten içe aktarılır.) İşleyici yalnız DWG'den açılmış ve adı `.dwg` olan çizimde devreye
girer; kullanıcı yedek seçeneklerde "DXF 2004" seçerse `false` döner ve mevcut DXF kaydı sürer. Bu satır eklenene kadar yol
`DWGSAVEBACK` komutu ve Dışa aktar menüsüyle kullanılır.

## Sınırlar

- Kâğıt uzayına ve bloklara ekleme yok (R2007+ `$PAPER_SPACE` tutamacı çözülmüyor; R2000'de motor destekli, plan kapsamı dışı).
- Silinen varlığı tepkisiz gösteren başvurular (XRECORD, IDBUFFER, dizinler) aranmaz; AutoCAD AUDIT bunları raporlayabilir.
- `TDUPDATE` ve AcDb:ObjFreeSpace güncellenmez.
- R2004+ sayfa düzeni AutoCAD'inkiyle aynı değildir (yeniden numaralama, boşluk sayfası yok); bölüm içerikleri aynıdır.
- Paftayı görüntülemek (kâğıt uzayı belgesinin kurulması) belge özetini değiştirebilir; o durumda yerinde kayıt yerine yedek
  yazıcı önerilir (güvenli taraf).
