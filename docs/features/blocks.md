# Bloklar: BLOCK diyaloğu, INSERT, ATTDEF, EATTEDIT, BATTMAN, BEDIT, WBLOCK, PURGE, AUDIT (Ü3.9)

Blok tanımlama ve kullanma işlerinin tamamı tek bir eklentide toplanır: blok tanımlama diyaloğu, önizlemeli ekleme diyaloğu ve "Bloklar" paleti, öznitelik tanımı, öznitelik düzenleme ve yönetimi, blok düzenleyici (yerinde düzenleyip tanıma geri kaydetme), bloğu ya da seçimi yeni dosyaya yazma, kullanılmayanları önizleyerek temizleme ve çizim denetimi. Her belge değişikliği **tek geri alma adımıdır**.

Kod: `src/block/core.js` (BLOCK planı, INSERT, ATTDEF, BATTMAN, ATTSYNC, EATTEDIT), `src/block/bedit.js`, `src/block/wblock.js`, `src/block/purge.js`, `src/block/audit.js` (saf mantık, DOM yok); `src/ext/blocks.js` (komutlar, diyaloglar, palet). Testler: `tests/block-core.test.js`, `tests/block-tools.test.js`, `tests/block-ext.test.js`, `tests/block-ext2.test.js`, `tests/r6-blok.test.js`, `tests/r6-blok-dosya.test.js`, `tests/r6-blok-komut.test.js`, `tests/r6-blok-inceleme.test.js`. <!-- geliştirici -->Yerleştirme aracı `src/block/inserttool.js`, yeniden adlandırma `src/block/rename.js`.<!-- /geliştirici -->

## Dinamik blok komutu

| Komut | İş |
|---|---|
| `DYNBLOCK`, `BVSTATE`, `DINAMIKBLOK` | Dinamik blok: görünürlük durumları |

## Komutlar

| Komut | Türkçe / kısa | İş |
|---|---|---|
| `BLOCK`, `B`, `BLOCKDLG` | `BLOK`, `BLOKDLG`, `BLOKDIYALOG` | Blok tanımla diyaloğu |
| `INSERT`, `I`, `INSERTDLG` | `EKLE`, `BLOKEKLE`, `EKLEDLG` | Önizlemeli blok ekleme diyaloğu |
| `ATTDEF` | `ATT`, `OZNTANIM` | Öznitelik tanımı |
| `-ATTDEF` | `-ATT`, `-OZNTANIM` | Komut satırından öznitelik tanımı: kipler, etiket, istem, değer, [Yasla/Stil] nokta, yükseklik, açı; noktada Enter öncekinin altına hizalar (Annotative ve Multiple lines kipleri yok) |
| `EATTEDIT` | `OZNDUZENLE` | Bir eklemenin özniteliklerini düzenle (değer, yükseklik, açı, katman, renk) |
| `ATTEDIT` | `ATE` | Yalnız öznitelik değerleri |
| `BATTMAN` | `OZNYONETICI` | Öznitelik yöneticisi |
| `ATTSYNC` | `OZNESITLE` | Eklemelerin özniteliklerini tanımla eşitle |
| `BEDIT` | `BE`, `BLOKDUZENLE` | Blok düzenleyici |
| `BSAVE` / `BCLOSE` | `BKAYDET` / `BKAPAT` | Blok düzenleyicide kaydet / kapat |
| `WBLOCK` | `W`, `BLOKYAZ` | Blok, seçim ya da tüm çizim → yeni `.dxf` / `.vcad` |
| `PURGE`, `PU`, `PURGEDLG` | `ARINDIR`, `ARINDIRDLG` | Kullanılmayanları önizleyerek temizle |
| `AUDIT` | `DENETLE` | Denetim raporu ve onarım |
| `BLOCKPROPS` | `BLOKOZELLIK` | Blok tanımı özellikleri |

`B` / `BLOCK`, `I` / `INSERT` ve `PU` / `PURGE` bu diyalogları açar.

### Komut satırı komutları (`src/ext/blockcmds.js`)

| Komut | İş |
|---|---|
| `-INSERT` | Ad (`?` listeler, `*ad` parçalayarak ekler), ekleme noktası; seçenekler Baz noktası / Ölçek / X / Y / Z / Döndür; sonra ölçek (köşe ile de), açı ve öznitelikler |
| `MINSERT` | Aynı sorular, ardından satır / sütun sayısı ve aralığı (birim hücre iki köşeyle verilebilir). Öznitelikler her hücrede görünür; `ad=dosya` burada da çalışır |
| `-BLOCK` | Ad (`?` listeler), var olan ada yeniden tanımlama sorusu, taban noktası, nesneler |
| `BASE` | Çizimin ekleme taban noktası (`INSBASE`); dış referans olarak eklenince kullanılır |
| `ATTDISP` | Öznitelik görünümü: Normal / Açık / Kapalı (`ATTMODE` 1 / 2 / 0); ekran, baskı ve dışa aktarım izler |
| `RENAME`, `-RENAME` | Blok, katman, çizgi tipi, yazı stili, ölçü stili adını değiştirir (diyalog / komut satırı); model, paftalar ve blok içleri tek geri alma adımında izler. Joker olur: `XR$0$*` → `*` (çakışan adlar atlanır ve bildirilir); çizim ad sayısı kadar değil bir kez gezilir. Boşalan ad başka tanıma verilse de geri al / yinele her nesneyi kendi tanımında tutar; ad başka sekmede yeniden kullanıldıysa geri alma nedenini söyleyip durur |
| `-PURGE` | Tür, ad süzgeci ve "her ad doğrulansın mı" sorusuyla temizler |
| `BCOUNT` | Seçimdeki (yoksa bütün alandaki) eklemelerin ada göre sayısı |

### Düzenleme komutları (`src/ext/blockedit.js`, saf mantık `src/block/refops.js`)

| Komut | İş |
|---|---|
| `INSERTFILE` (`DOSYAEKLE`) | DWG / DXF / VCAD dosyasının **tamamını** tek blok olarak ekler. Baz noktası dosyanın `BASE` noktası, birimi dosyanın birimidir; bloğun adı dosya adıdır. Ad çizimde varsa *Yeniden tanımla* / *Çizimdeki tanımı kullan* / *Vazgeç* sorulur. INSERT penceresindeki *Dosyadan ekle…* ve `-INSERT` içindeki `ad=dosya`, `ad=` ya da dosya yolu aynı işi yapar (yol doğrudan okunamazsa dosya penceresi açılır). Tanım ve ekleme tek geri alma adımıdır |
| `BLOCKREPLACE` (`BLOKDEGISTIR`) | Bir bloğun eklemelerini başka blokla değiştirir: konum, ölçek, açı, katman ve aynı etiketli öznitelik değerleri kalır. Tesisat sembolünde güç (GUC) de eski sembolden taşınır ve bu bildirilir: yeni armatürün gücü farklıysa GUC'u güncelleyin. *Tümü* modeli, paftaları ve öteki blokların içini kapsar; döngü kuracak iç ekleme atlanır, kilitli katmandaki eklemeler ve parametresi değişmiş dinamik blok örnekleri değişmez, sayıları bildirilir. Tesisat sembolü başka bir tesisat sembolüne çevrilince PANO / DEVRE / GUC taşınır (güç değişmez; yeni armatürün gücü farklıysa güncelleyin). Yeni blokta karşılığı olmayan dolu öznitelikler bildirilir. Pano cetvelindeki kendiliğinden yazılmış devre açıklaması da aynı adımda yeni sembole göre yenilenir; elle yazılan açıklama ve güç (GUC) değişmez. |
| `XPLODE` | Parçalarken renk, katman, çizgi tipi verir (birlikte ya da nesne nesne) |
| `NCOPY` | Bloktaki ya da dış referanstaki (iç içe dahil) tek nesneleri kopyalar; dış referansın `XR\|KATMAN` adı `KATMAN` olarak bağlanır |
| `-ATTEDIT`, `-WBLOCK` | Komut satırı biçimleri. `-ATTEDIT` tek tek (değer, konum, yükseklik, açı, stil, katman, renk) ya da toplu metin değiştirir; blok, etiket ve değer kalıbı joker alır |
| `GATTE` | Bir bloğun bütün eklemelerinde bir etikete aynı değeri yazar. `GATTE` ve `-ATTEDIT` parametresi değişmiş dinamik blok örneklerini kaynak bloğun adıyla bulur; kilitli katmandakiler atlanır ve sayısı bildirilir |
| `REFEDIT` (`YERINDEBLOK`) / `REFCLOSE` | BEDIT'i seçilen eklemede yerinde açar (dış referansta dosyasını açar) / kaydederek ya da vazgeçerek kapatır |
| `REFSET` | Var olan çizim nesnelerini açık bloğa katar ya da bloktan çıkarır. Vazgeçilirse katılan nesneler çizimde, çıkarılanlar tanımda kalır |

Özniteliksiz bloğa **çift tık** BEDIT blok listesini o blok seçili açar; onaylanınca blok yerinde açılır. Öznitelikli blokta öznitelik penceresi açılır.

Değişkenler: `ATTREQ` 0 ise eklemede değer sorulmaz (varsayılanlar yazılır); `ATTDIA` 1 ise palet ve Tasarım Merkezi değerleri pencerede, 0 ise komut satırında sorar. `-INSERT` ve `MINSERT` her zaman komut satırında sorar. Betikteki (`SCRIPT`) `INSERT` / `-INSERT` satırları öznitelik değerlerini sıradaki girdilerden alır; tanımsız blok adı betiği hatayla durdurur.

## Kalıtım (ByBlock ve katman 0)

Blok içindeki **ByBlock** renk, çizgi tipi ve kalınlık eklemeninkini alır; ekleme ByLayer ise eklemenin **katmanındaki** değer kullanılır. Katman 0'daki nesneler eklemenin katmanına geçer. İç içe bloklarda da böyledir. Sabit öznitelik tanımı ekleme ile birlikte çizilir; X ve BURST'te metni kaybolmaz.

Sağ panelde **Bloklar** sekmesi: tüm komutların düğmeleri ve çizimdeki blokların önizlemeli listesi. Son kullanılanlar ★ ile başta durur (yalnız bu cihazda). Bir bloğa tıklayınca son ölçek ve açıyla, yerleştirme başlar, öznitelik değerleri `ATTREQ` / `ATTDIA`'ya göre sorulur (pencerede *Vazgeç* eklemeyi iptal eder); çift tıklayınca INSERT diyaloğu açılır. ✎ BEDIT'i, ⚙ blok özelliklerini açar.

## BLOCK diyaloğu (BLOCKDLG)

- **Ad**: var olan bir ad yazılırsa yeniden tanımlama onayı istenir. Onaylanırsa bütün eklemeler (model ve paftalar) yeni tanımla yeniden çizilir. Ad büyük/küçük harf duyarsızdır (AutoCAD gibi): `KAPI` varken `kapi` yazmak onu yeniden tanımlar; Türkçe `ı` ayrı harftir. Görünürlük durumlu (dinamik) blok yeniden tanımlanınca durumları kalkar, onay iletisi bunu söyler. Dış başvuru bloğu yeniden tanımlanamaz. Yasak karakterler: `< > / \ " : ; ? * | = ,` ve ters tırnak. `*` ile başlayan adlar sistem bloklarına ayrılmıştır.
- **Baz noktası**: X/Y girilir ya da ekranda seçilir. Varsayılan, seçimin sınır kutusunun sol alt köşesidir. Tanımın nesneleri baz noktası 0,0 olacak biçimde taşınır (çekirdek BLOCK aracıyla aynı kabul).
- **Nesneler**: *Koru* (çizimde kalır), *Bloğa dönüştür* (silinir, yerine tek ekleme gelir; ATTDEF varsa ekleme varsayılan değerli özniteliklerle gelir), *Sil*. Seçimde bu bloğa (dolaylı da olsa) başvuran bir ekleme varsa tanım reddedilir, çünkü döngüsel başvuru oluşurdu.
- **Davranış**: *Açıklayıcı* (tanım kâğıt boyutunda tutulur, ekleme ek açıklama ölçeğini izler; [annoscale](annoscale.md)), *Eşit ölçekle* (eklemede X = Y = Z), *Parçalanmaya izin ver*. Kapalıysa X / EXPLODE bu bloğun eklemelerini parçalamaz. <!-- geliştirici -->Bunu `registerExploder('INSERT')` kancası boş liste döndürerek yapar, <!-- /geliştirici -->INSERT diyaloğundaki "Parçala" da reddedilir.
- **Ayarlar**: *Blok birimi* (INSUNITS kodu; eklemede çizim birimine çevrilir) ve *Açıklama*.

Tanım alanları (`doc.blocks` değerine eklenir, `.vcad`'e olduğu gibi yazılır): `description`, `units`, `explodable` (yalnız `false` yazılır), `scaleUniform`, `annotative`.

## INSERT diyaloğu (INSERTDLG) ve palet

- Aramalı ve önizlemeli blok ızgarası. <!-- geliştirici -->Önizleme `src/palettes.js blockPreviewSvg` ile çizilir; metinler kaçışlıdır.<!-- /geliştirici -->
- Yan bölümde büyük önizleme, nesne ve ekleme sayısı, birim, "parçalanamaz" işareti ve açıklama gösterilir.
- **Ekleme noktası**: ekranda (canlı önizlemeli yerleştirme aracı) ya da X/Y.
- **Ölçek ve dönme**: X/Y/Z ölçeği, *Eşit ölçek*, açı (°), *Blok birimini çizim birimine çevir* (ör. m tanımlı blok, mm çizimde ×1000). Birimlerden biri tanımsızsa (AU, ışık yılı, parsek) ölçek ×1 uygulanır ve uyarı verilir.
- **Parçala**: blok tek tek nesneler olarak eklenir. Görünür öznitelik değerleri yazı (TEXT) olarak kalır.
- **Yinele**: Enter / Esc basılana kadar aynı blok tekrar tekrar yerleştirilir. Her yerleştirme ayrı geri alma adımıdır.
- **Öznitelik değerleri**: sabit olmayan her ATTDEF için istem ve değer alanı (varsayılan değerle dolu).
- Son ayarlar oturum boyunca hatırlanır (palet tıklaması ölçek ve açıyı kullanır). Öznitelik değerleri yalnız aynı blok için hatırlanır, başka bloğa geçmez.

## -BLOCK ve -INSERT (kutusuz)

`-BLOCK` (`-B`): ad ya da `?` → (varsa) yeniden tanımlansın mı `<Hayır>` → taban noktası (Z'si de alınır) → nesneler. Nesneler AutoCAD'deki gibi çizimden kalkar. Kendini içeren tanım reddedilir.
`-INSERT` (`-I`): ad `<son>` → nokta (`x,y,z` yazılabilir) ya da [Baz noktası/Ölçek/X/Y/Z/Döndürme] → X ölçeği ya da karşı köşe → Y ölçeği → açı → öznitelikler. `*ad` patlatılmış ekler. Kod: `src/ext/blockcmds.js`.

## ATTDEF

Diyalogda şunlar girilir: kip (Görünmez, Sabit, Doğrula, Ön ayarlı, Konumu kilitle), etiket, istem, varsayılan değer, hizalama (Sol / Orta / Sağ / Ortala), yazı stili, yükseklik ve açı. *Önceki özniteliğin altına hizala* açıksa nokta istenmez, önceki tanımın yüksekliğinin 1,5 katı aşağıya konur. Etiket büyük harfe çevrilir. Boşluk, `!`, `<`, `>` ve `"` içeremez. Tanım geçerli katmana eklenir; ardından BLOCKDLG ya da BEDIT ile bloğa katılır. DXF 70 bayrakları: 1 görünmez, 2 sabit, 4 doğrula, 8 ön ayarlı. 

## EATTEDIT

Eklemeyi seçin (önceden seçiliyse doğrudan açılır). Tabloda her öznitelik için etiket, istem, değer, yükseklik, açı, katman, renk (0–256) ve görünmezlik bulunur. Yalnız değiştirilen satırlar uygulanır. "Doğrula" kipli öznitelikler ✓ ile işaretlidir.

## BATTMAN ve ATTSYNC

- Blok seçilir; öznitelik tanımları sırasıyla listelenir (etiket, istem, varsayılan, kip: G görünmez, S sabit, D doğrula, Ö ön ayarlı).
- **Yukarı / Aşağı**: tanımların sırası değişir. Diğer nesnelerin tanımdaki yeri korunur. Bu sıra eklemedeki öznitelik sırası ve INSERT diyaloğundaki istem sırasıdır.
- **Seçili öznitelik**: etiket (yeniden adlandırma; aynı etiket iki kez olamaz), istem, varsayılan, yükseklik, kipler. **Kaldır** tanımı siler.
- **Değişiklikleri mevcut eklemelere uygula** (varsayılan açık): Tamam'da tanım değişikliği ve bütün eklemelerin eşitlenmesi tek geri alma adımıdır.
- **Eşitle**: değişiklik yapmadan bu bloğun eklemelerini eşitler.
- Eşitleme (ATTSYNC) şöyle çalışır: değerler korunur, yeniden adlandırılan etiketin değeri yeni etikete taşınır (aynı adlı eski etiket kaldırılmışsa onun değeri kullanılmaz). Konum, yükseklik, açı, katman ve kip tanımdan gelir. Tanımı olmayan öznitelik kaldırılır, eksik olan varsayılan değerle eklenir. Sabit öznitelikler eklemeye girmez.
- Eşitleme modeldeki ve **bütün paftalardaki** eklemeleri kapsar, hangi sekmeden çalıştırılırsa çalıştırılsın (antet blokları çoğunlukla paftadadır). Geri alma etkin sekmede tek adımdır; başka bir sekmede sonradan yapılmış düzenleme varsa o sekmedeki eşitleme orada ayrıca geri alınır.
- `ATTSYNC` komutu seçili eklemelerin bloklarını eşitler. Seçim yoksa öznitelikli bütün blokları eşitler.

## BEDIT (blok düzenleyici)

1. Bir blok eklemesi seçiliyken `BEDIT` yazarsanız blok **yerinde**, yani eklemenin konumunda, açısında ve ölçeğinde açılır. Seçim yoksa önizlemeli listeden blok seçilir ve blok kendi koordinatlarında açılır. Eşit olmayan ölçekli ya da aynalı eklemede yalnız öteleme uygulanır, böylece geometri bozulmaz.
2. Tanımın nesneleri çizime kopyalanır ve seçilir (tek geri alma adımı). Aynı bloğun eklemeleri oturum boyunca **gizlenir**. Bu yalnız çizim ilkelleri süzgecidir (`registerPrimFilter`), veri değişmez. Bloklar sekmesinde "Düzenleniyor" şeridi görünür.
3. Olağan araçlarla düzenleyin. Oturumda çizilen yeni nesneler ve kopyalanan nesneler de bloğa katılır (AutoCAD REFEDIT çalışma kümesi gibi). Bloğun dışındaki bir nesneyi bölen, parçalayan ya da birleştiren işlemin (KOPAR, X…) sonuçları **çizimde kalır**, bloğa girmez. Seçimde hem blok hem çizim nesnesi varken tek adımda parçalanırsa, yeni parçalar çizimde kalır. Ortak çalışmada eşlerin çizdikleri bloğa girmez. ATTDEF'ler de düzenlenebilir.
4. `BSAVE`: kopyalar ters dönüşümle blok çerçevesine alınır, tanım değiştirilir, kopyalar silinir; hepsi tek geri alma adımıdır. Öznitelik tanımları değiştiyse ATTSYNC önerilir. Blok kendisini içeremez: döngüsel başvuru reddedilir.
5. `BCLOSE`: *Kaydet* / *Hayır, kaydetme* / *Vazgeç*. Kaydetmeden kapatınca kopyalar ve oturumda çizilenler silinir, tanım değişmez.
6. Dokunulmayan nesneler tanımda aynen (tanıtıcı ve ek veriyle) kalır, değişenler tanıtıcısını korur; DXF yaması yalnız değişeni yazar.
7. Geri alma tutarlıdır: BSAVE geri alınınca oturum yeniden açılır; oturum başlangıcı geri alınınca oturum kapanır.

Sınırlar: dinamik parametreler (esnetme, dizi, eylem) yoktur. Görünürlük durumlu bloklar BEDIT'te açılmaz (DYNBLOCK kullanın). Anonim (`*U`, `*D`…) ve dış başvuru blokları düzenlenmez. Oturum açıkken kaydedilen (ya da çökmeden sonra kurtarılan) `.vcad` açılınca oturum kaldığı yerden sürer (tanımdan gelen kopyalar tanınır; REFSET ile çıkarılanlar vazgeçince çizimde kalmaz). DXF ve DWG'de oturum bilgisi yoktur: açıkken yapılan kayda blok tanımı o anki (BSAVE edilmiş gibi) hâliyle yazılır, çalışma kopyaları çizime karışmaz; oturum ekranda sürer. Başka bir çizim açılınca oturum sona erer. BSAVE / BCLOSE oturumun açıldığı sekmede çalışır.

## WBLOCK

- **Kaynak**: *Blok* (nesneleri blok çerçevesinde, taban noktası 0,0; ATTDEF'ler korunur, böylece dosya başka çizime blok olarak eklenince öznitelikler gelir), *Nesneler* (seçim; seçilen baz noktası 0,0 olur; *Çizimde koru* ya da *Çizimden sil*; pafta penceresi dosyaya yazılmaz ve paftada kalır), *Tüm çizim*.
- *Tüm çizim* modeli ve bütün paftaları (pencereleriyle) yazar; gruplar, kısıtlar ve eklenti verisi (ör. MLEADER stilleri) de taşınır, yalnız kullanılmayan tanımlar yazılmaz. Pafta sekmesinden de aynı sonucu verir. BEDIT oturumu açıkken çalışmaz.
- *Blok* ve *Nesneler*: yeni dosya yalnız gereken tanımları taşır: iç içe bloklar, kullanılan katmanlar (katmanın çizgi tipi dahil), çizgi tipleri ve yazı stilleri. UID ve tanıtıcılar atılır, yeni dosyada yeniden verilir.
- Görünürlük durumlu blok nesnelerine ayrılmaz: dosyaya durumlarıyla tanım ve 0,0 noktasında tek ekleme yazılır.
- **Biçim**: DXF (`SAVEFORMAT`'taki sürüm, 2004–2018; R12 ya da VCAD seçiliyse 2004; DXF'ten açılan çizimin *Tüm çizim* kaydı kendi sürümünü korur) ya da `.vcad`. Birim, bloğun birimi varsa odur, yoksa çizimin birimi (birimsiz çizim birimsiz kalır).
- Dosya yalnız bu cihaza kaydedilir, hiçbir veri ağa gönderilmez.

## PURGE diyaloğu (PURGEDLG)

- Kullanılmayan bloklar, katmanlar, çizgi tipleri, yazı stilleri ve ölçü stilleri ağaç olarak, kutucuklarla listelenir. Tarama HIJYEN ile aynı kurallarla yapılır. Kullanım erişilebilirlikle bulunur: model, paftalar ve kullanılan blokların içi taranır. Bu yüzden yalnız kullanılmayan bir bloğun içinde kullanılan iç içe bloklar da ilk taramada listelenir.
- *Sıfır uzunluklu geometri ve boş yazılar* seçeneği sayısıyla gösterilir.
- *Temizlenemeyenleri göster*: bloklar için model / pafta / iç içe başvuru sayıları, katmanlar için neden (0 katmanı, DEFPOINTS, geçerli katman, dış başvuru, nesne sayısı) gösterilir.
- Tarama hangi sekmede olursanız olun modeli ve bütün paftaları kapsar. BEDIT'te açık olan blok ve içindekiler temizlenmez.
- *Seçileni temizle* / *Tümünü temizle*: tek geri alma adımıdır. Uygulamadan önce seçim yeniden doğrulanır, önizlemeden sonra kullanılmaya başlanan tanım silinmez.

## AUDIT

- Nesne düzeyindeki denetim HIJYEN'in AUDIT adımıdır (`src/hygiene.js`): NaN / sonsuz koordinat, geçersiz ölçek / yükseklik / renk, katmansız nesne, eksik katman tanımı, tanımsız bloğa başvuru, boş blok eklemesi. Blok tanımlarının içi dahildir.
- Blok yapısı denetimleri (`src/block/audit.js`):
  - **Döngüsel blok başvurusu** (A → B → A): döngüyü kapatan iç ekleme tanımdan kaldırılır.
  - **Geçersiz taban noktası**: 0,0 yapılır.
  - **Eklemede eksik öznitelik**: varsayılan değerle eklenir, mevcut değerler korunur.
  - **Tanımı olmayan öznitelik**: yalnız raporlanır, veri silinmez.
  - **Yinelenen etiket**: yalnız raporlanır.
  - **Geçersiz blok adı**: yalnız raporlanır.
- Nesne ve öznitelik denetimi etkin alandadır (model ya da açık pafta); blok tanımları her alanda ortaktır.
- Rapor tablosu gösterilir; **Onar** tek geri alma adımıdır.

## İnceleme modu ve gizlilik

`BCOUNT` yalnız sayar, inceleme modunda da çalışır. Öteki komutlar inceleme modunda **yasaktır** (`src/review/mode.js REVIEW_DENY`), çünkü belgeyi değiştirirler; WBLOCK ise dış dosya yazar. Hiçbir komut ağa veri göndermez. Son kullanılan blok adları yalnız bu cihazda tutulur.

## Entegrasyon (başka oturumların dosyaları)

- `src/editor.js`: `B` / `BLOCK` → `blockdlg`, `I` / `INSERT` → `insertdlg`, `PU` / `PURGE` → `purgedlg`.
- Blok alanları dosyaya bağlandı (`src/dxf/tableprops.js`): `description` → BLOCK 4; `units`, `explodable`, `scaleUniform` → R2007+ kaynakta BLOCK_RECORD 70 / 280 / 281. Bu gruplar DXF 2004'te yoktur: birim AutoCAD'in `ACAD` "DesignCenter Data" XDATA'sına, diğer ikisi `VOLTCAD` XDATA'sına yazılır. DWG'den birim ve parçalanabilirlik yalnız R2007+ dosyada okunur. Açıklayıcı işaret `VOLTCAD` XDATA'sında (`_blockanno`) gidip gelir; AutoCAD'in `AcadAnnotative` işareti okunur, doğrulanamadığı için yazılmaz.
- Çekirdek `PURGE` taraması (`src/modify.js purgeInfo`) model + bütün paftalara bakar; yalnız eklenti yüklenmemişse kullanılan yedektir ve geri alınamaz.
- Çekirdek `PURGE`, BEDIT gizleme süzgecinden etkilenmez.

## Sınırlar

- **Dosya:** hiç eklemesi olmayan blok tanımı da DXF'e yazılır (önceden sessizce düşüyordu); yalnız PURGE siler. Anonim, dış referansa bağlı ve sayım tablosu blokları hariçtir. Görünürlük durumlu bloğun bütün durumları, eklemesi olmasa da, ayrı blok olarak yazılır ve VoltCAD açınca tek bloğa döner; durum bloğunun adı çizimdeki başka bir blokla çakışırsa sonuna sayı eklenir. Etkin olmayan durumların öznitelik değerleri eklemenin VOLTCAD XDATA'sında<!-- geliştirici --> (`_attv`)<!-- /geliştirici --> saklanır. DXF'ten açılan çizimde adı değişen çizgi tipi ve yazı stili kaynak kaydında, tanıtıcısı değişmeden yeni adı alır<!-- geliştirici --> (`src/dxf/patchwriter.js`)<!-- /geliştirici -->.
- Betikte ve LISP `command` içinde `-INSERT ad=dosya` kullanılamaz: dosya eşzamansız okunduğundan sıradaki girdiler araca ulaşmaz. Dosyayı önce `INSERTFILE` ile ekleyin.
- Dosyadan eklemede dosyanın yalnız model alanı alınır (paftalar ve OLE nesneleri alınmaz); WBLOCK DWG yazmaz (`.dxf` / `.vcad`). `BASE` yalnız model alanı içindir.
- `RENAME`: görünüm, UCS, pencere, malzeme, çoklu kılavuz ve tablo stilleri yok. PURGE: grup, malzeme, tablo / kılavuz stili yok; sıfır uzunluklu geometri ile boş yazı birlikte temizlenir.
- `ATTIPEDIT` yerinde değil, öznitelik değeri penceresinde düzenler. EATTEDIT penceresinde yazı stili ve genişlik yok (`-ATTEDIT` stil değiştirir). ATTSYNC, blok tanımlarının içindeki eklemeleri ve anonim dinamik blok kopyalarını eşitlemez.
- Aynalı blokta yazı, aynalı harfle değil döndürülmüş olarak çizilir.
- ByLayer eklemenin ByBlock nesnesi parçalanınca ByLayer olur. Blok dışındaki ByBlock nesne katman rengiyle görünür (AutoCAD: beyaz). DXF'e parçalanarak yazılan nesnelerde başka katmandan gelen ByBlock rengi ByLayer'a düşer.
- Dinamik blok parametreleri düzenlenemez.

## Testler

- `tests/block-core.test.js`: BLOCK kipleri, ad / döngü denetimi, yeniden tanımlama, INSERT ölçek / dönme / birim / eşit ölçek / öznitelik değeri, parçalama ve parçalanamaz blok, ATTDEF bayrakları, BATTMAN sıra / yeniden adlandırma / kaldırma ve ATTSYNC, EATTEDIT, kullanım sayımı.
- `tests/block-tools.test.js`: BEDIT yerinde kaydetme (dönme + ölçek), eşit olmayan ölçek, kapatma, döngü; WBLOCK bağımlılıkları ve DXF; PURGE ağacı, seçerek temizleme, geri alma; AUDIT bulguları ve tek adım onarım.
- `tests/block-ext2.test.js`: BEDIT sırasında başka çizim açma, oturumun `.vcad` ile sürmesi, BCLOSE, pafta sekmesinden PURGE ve BATTMAN diyalogları, BLOCK / INSERT diyalogları (sahte DOM).
- `tests/block-ext.test.js`: komut kayıtları ve inceleme sınıfı, X kancası, BEDIT oturumu (gizleme, BSAVE, geri alma zinciri), yerleştirme.
