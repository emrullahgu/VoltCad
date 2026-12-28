# Geri alma: bellek bütçesi (UNDOMEM) ve UNDO seçenekleri

**Dosyalar:** `src/undomem.js` (saf mantık: bellek kestirimi, bütçe, BEgin/End, Mark/Back, Control, seçenek ayrıştırma), `src/ext/undo.js` (UNDO / UNDOMEM istemleri, LISP `getvar`/`setvar`), `tests/undomem.test.js`. <!-- geliştirici -->Çekirdekte küçük kancalar: `document.js` `commit()` (200 adım sınırı yerine `trimUndo`), `cmdengine.js` (LISP/betik `UNDO` seçenekleri), `editor.js` (yazılan `UNDO` seçenekli isteme gider), `main.js` (Ctrl+Z, araç çubuğu, menü ve dokunmatik düğmeler `undoKey` çağırır: `src/cmdundo.js`).<!-- /geliştirici -->

## Ne değişti
- **200 adım sınırı kalktı.** Geri alma geçmişi artık adım sayısıyla değil, **bellek bütçesiyle** sınırlıdır (varsayılan **256 MB**). Bütçe aşılmadıkça hiçbir adım atılmaz; 650 adımlık bir oturum baştan sona geri alınır ve yinelenir.
- Bütçe aşıldığında yalnız **en eski** adımlar atılır. **En yeni adım her zaman tutulur** — tek başına bütçeden büyük olsa bile (ör. 300 bin nesnelik bir SİL).
- Geri al / yinele anlamı değişmedi: aynı adım nesneleri, aynı sıra; yeni bir işlem yinele yığınını boşaltır.
- **Bir komut = bir adım** (`src/cmdundo.js`): on parçalı ÇİZGİ, yinelenen ÖTELE / KOPYALA / KIRP tek `U` ile geri alınır; betikte ve LISP `command` çağrısında da öyledir. Komut sürerken adımlar ayrıdır: komutun **Geri al** seçeneği ve **Ctrl+Z** yalnız son adımı alır. Esc ile kesilen komut da tek adımdır. Komut sürerken pafta/çizim değişirse yalnız başladığı belgedeki adımlar birleşir.
- **Nesne dışındaki değişiklikler de geri alınır** (`src/sidestate.js`): komutun açtığı katman ve blok, yazı stili, çizgi tipi, çizimle saklanan değişkenler (FILLETRAD, CLAYER, LTSCALE, TEXTSIZE…), çizim sınırları, sayfa ayarı, ağ modeli ve şema ayarları, pano projesi. Değişiklik onu yapan komutun adımındadır; komutsuz yapıldıysa (palet, hesap sekmesi, PANO düğmeleri) kendi adımı olur; yazılan değer tuş tuş değil, alan kapanınca bir adımdır; `+ Devre`den hemen sonra yazılan alan da eklemeden ayrı adımdır. Geri alınırken, sonradan elle değiştirilmiş proje alanına dokunulmaz ve sayısı bildirilir.
- **Model ve paftaların geri alma geçmişi ayrı, tanım tabloları ortaktır** (`src/tablemerge.js`): bir sekmede PURGE, proje temizliği, standart düzeltmesi ya da stil değişikliği geri alınınca yalnız o adımın değiştirdiği tanımlar döner; öteki sekmede sonradan açılan blok, katman ve stiller kalır.
- **Blok, katman, çizgi tipi ve yazı stili adı değişince** bütün sekmelerdeki nesneler ve geri alma adımları birlikte yeni ada geçer; adım yalnız komutun verildiği sekmededir. Pafta sonradan açılsa ya da orada başka iş yapılsa da geri alınca nesneler eski adıyla kalır.
- Bir işlem iki sekmeyi değiştirdiyse ve yalnız bir kısmı geri alınabildiyse Ctrl+Z iletisi bunu söyler.
- **Geri alınmayanlar:** ızgara, yakalama ve dik kipi gibi görünüm anahtarları, uygulama tercihleri, dosyaya yazma, hesap yüzeyi ve ışınım sonuçları (yeniden hesaplanır), karşılaştırma ayarları ve makro listesi. Geri al iletisi her zaman hangi adımın geri alındığını yazar.
- `UNDO` komutu AutoCAD'deki gibi seçenek sorar; `U`, **Ctrl+Z** ve araç çubuğundaki düğme tek adım geri alır (eskisi gibi).
- **Komut sürerken Ctrl+Z ve Geri al düğmeleri** etkin isteme `_U` yazmak gibidir: seçim isteminde son seçimi, komutun Geri al seçeneği varsa son adımı alır. Geri alınacak adım yoksa yalnız ileti verilir; önceki çizime dokunulmaz, komut kesilmez. Şeffaf KAYDIR (`'P`) sürerken basılırsa KAYDIR biter, dış komutun son adımı alınır. <!-- geliştirici -->Seçeneği istem API'siyle vermeyen araç `undoStep()` tanımlar (false: adım yok). `tests/komut-istem-tablosu.test.js` bunu bütün komutlarda sınar.<!-- /geliştirici -->
- **Denetim Bir** sınırı süren komutun parçalarını atmaz; komut bitince uygulanır (son adım bütün komutu kapsar). Açık grup (`BE`…`E`, LISP ifadesi) da tek adımdır: sınır grup kapanınca uygulanır. **Denetim Hiçbiri** iken komut içi Geri al, eklenen nesneleri siler; yapılamıyorsa nedenini söyler (betikte de).
- `UNDO` sayısı 1 ya da daha büyük tam sayıdır; `.2`, `0`, `-1` reddedilir, istem açık kalır.

## Komutlar
| Komut | İş |
|---|---|
| `U`, **Ctrl+Z** | Son işlemi geri alır |
| `REDO`, **Ctrl+Y**, Ctrl+Shift+Z | Son geri alınanı yineler. Komut sürerken çalışmaz: komut kesilmez, önceki çizim değişmez |
| `UNDO`, `GERIAL` | Seçenekli geri alma (aşağıda) |
| `OOPS`, `SILINENIGETIR` | Son SİL'in (betikteki SİL dahil; ya da BLOCK, BLOCKDLG, WBLOCK'un) sildiği nesneleri geri getirir. Aradaki işlemler kalır. Geometrik kısıtları geri getirmez (`src/oops.js`) |
| `UNDOMEM`, `GERIALBELLEK` | Geri alma bellek bütçesini gösterir / ayarlar (**Düzen** menüsünde de var) |

OOPS, UNDO kapalıyken de çalışır. Yeni çizim yüklenince son silme kaydı temizlenir. Arada yeniden adlandırılan katmandaki nesne yeni ada döner; katmanı ya da blok tanımı temizlenen (PURGE) nesne geri gelmez, sayısı bildirilir. Sınırı sonradan silinen tarama biçimini korur ve ilişkisiz döner. UNDO açıkken OOPS tek adımdır. UNDO grubu, LISP ya da çok parçalı komut içindeki SİL de aynı kurala uyar: grup geri alınınca OOPS gruptan önceki silmeye döner. SİL işlemini U ile geri almak geometrik kısıtları da özgün sıralarıyla geri getirir.

### UNDO seçenekleri
İstem: `UNDO — Geri alınacak işlem sayısı veya [Otomatik(A)/Denetim(C)/Başla(BE)/Bitir(E)/İşaret(M)/Geri(B)] <1>:` — istemin sonunda adım sayısı, kestirilen bellek / bütçe ve (varsa) açık grup gösterilir.

| Girdi | AutoCAD | İş |
|---|---|---|
| sayı (Enter = 1) | Number | O kadar adım geri alır |
| `BE`, `BASLA` | BEgin | Geri alma grubu başlatır: `E`'ye kadar yapılan tüm işlemler **tek adımda** geri alınır/yinelenir. Grup açıkken yeniden `BE` verilirse önceki grup kapanır (AutoCAD gibi) |
| `E`, `BITIR`, `SON` | End | Grubu kapatır. Grupta hiç işlem yoksa adım oluşmaz; tek işlem varsa olduğu gibi kalır |
| `M`, `ISARET` | Mark | Geçerli konuma işaret koyar |
| `B`, `GERI` | Back | Son işarete kadar geri alır (işaret tüketilir). İşaret yoksa "HER ŞEY geri alınacak. Tamam mı?" diye sorar (`E`/Enter evet, `H` hayır) |
| `C`, `DENETIM` → `A` / `N` / `O` | Control All / None / One | **Tümü**: normal. **Hiçbiri**: geri alma kapalı, geçmiş silinir. **Bir**: yalnız son adım tutulur. `Combine`/`Layer` karşılığı yoktur (bildirilir) |
| `A`, `OTOMATIK` → `ON`/`OFF` | Auto | Kabul edilir, etkisi yok: her komut zaten tek geri alma adımıdır. Birden çok komutu tek adımda toplamak için `BE` … `E` kullanın |

Türkçe karakterli yazımlar da (`BAŞLA`, `İŞARET`, `GERİ`, `HİÇBİRİ`) ve `_`/`.` önekleri (`_BE`, `_.UNDO`) kabul edilir.

### LISP ve betik (.scr)
- `(command "_.UNDO" "_BE") … (command "_.UNDO" "_E")` — LISP rutinlerinin yaygın deseni artık doğru çalışır: aradaki tüm `command`/`entmod`/`entmake` işlemleri tek adımda geri alınır. (Önceden `"_BE"` sayı sanılıp kullanıcının son işlemi geri alınıyordu.)
- `(command "UNDO" 3)`, `(command "UNDO" "")` (= 1), `(command "UNDO" "_M")`, `(command "UNDO" "_B")`, `(command "UNDO" "_C" "_N")` desteklenir. Bilinmeyen seçenek LISP hatası verir.
- `(getvar "UNDOMEM")` → bütçe (MB, tamsayı); `(setvar "UNDOMEM" 512)` ya da `(setvar "UNDOMEM" "1GB")`.
- `(getvar "UNDOCTL")` → AutoCAD bit kodu: 1 etkin, 2 tek adım (Control One), 4 Auto, 8 açık grup; Control None'da 0. Salt okunurdur.

### UNDOMEM
- Değer MB cinsindendir: `512`, `512MB`, `1,5 GB`, `2G`, `65536K`. Aralık **1 MB – 64 GB**; varsayılan 256 MB.
- Ayar tarayıcıda/masaüstü uygulamasında saklanır ve tüm çizimler (pafta belgeleri dahil) için geçerlidir. Küçültülünce mevcut geçmiş hemen yeni bütçeye kırpılır ve kaç adım atıldığı bildirilir.
- Enter mevcut değeri korur ve durum satırını gösterir: adım sayısı, kullanılan / bütçe, bütçe nedeniyle o ana kadar atılan adım sayısı.

## Bellek kestirimi (algoritma)
Her geri alma adımı `{label, changes: [{id, before, after}], hooks}` biçimindedir; `before`/`after` nesnelerin derin kopyalarıdır. Adımın V8 yığınında kapladığı yer yinelemeli bir gezinmeyle **kestirilir** (`estimateBytes`):

| Değer | Bayt |
|---|---|
| nesne | 24 + özellik başına 8 (yuva) + değerler |
| dizi | 16 + 8·uzunluk + öğeler |
| sayı / boolean / null | 8 |
| dize | 16 + 2·uzunluk (üst sınır) |
| ArrayBuffer / typed dizi | 64 + byteLength |
| Map / Set | 32 + 16 (8) · boyut + öğeler |
<!-- geliştirici -->| işlev (kanca) | 64 (kapanışın tuttuğu veri bilinemez) |<!-- /geliştirici -->

- Aynı nesneye birden çok başvuru bir kez sayılır; döngüler güvenlidir.
- <!-- geliştirici -->Kestirim adım nesnesinde simge (Symbol) özelliğiyle önbelleğe alınır (JSON'a/serileştirmeye girmez); her commit'te yalnız yeni adım ölçülür.<!-- /geliştirici -->
- <!-- geliştirici -->Yığın toplamı da belge başına önbelleklidir (yığın + uzunluk + en üst adımla doğrulanır): commit/yinele yeni adımın boyunu ekler, atma düşer; bu yüzden bütçe denetimi commit başına **O(1)**'dir (adım sınırı olmadığından her commit'te yığını baştan toplamak N commit'te O(N²) ederdi — ör.<!-- /geliştirici --> LISP `entmake` döngüsü, `.scr` betikleri; 50 bin commit ≈ 0,4 s). Geri al + yeni commit ya da yığının dışarıdan değiştirilmesi bir kez baştan toplamaya yol açar.
- <!-- geliştirici -->Çok büyük adımlarda (> 4096 değişiklik) eşit aralıklı 4096 değişiklik örneklenir ve orana göre ölçeklenir; böylece 100 bin nesnelik SİL'in kestirimi birkaç milisaniyedir (karma boyutlu nesnelerde tam ölçüme göre sapma < %10, test edildi).<!-- /geliştirici -->
- Doğrulama (Node `--expose-gc`, 20 bin nesnelik 20 TAŞI): gerçek yığın artışı 240 MB, kestirim 250 MB — 256 MB bütçede 14 adım tutuldu. Kabaca: 20 bin nesnenin bir kez taşınması ≈ 18 MB geri alma belleği.
- Eklentiler, kancalarında büyük veri tutan adımlar için `hooks.bytes` (sayı) ipucu verebilir; kestirime eklenir. `ARRAYEDIT` (eski/yeni dizi bloğu tanımları) ve pafta görünüm penceresi değişiklikleri (`structuredClone` anlık görüntüleri) bu ipucunu verir.

**Atma kuralı:** Yeni adım eklendikten sonra toplam bütçeyi aştığı sürece en eski adım atılır; yığında en az bir (en yeni) adım kalır. Control One'da yalnız son adım, Control None'da hiç adım tutulmaz. Yinele yığını bütçeye sayılmaz (yalnız geri alınmış adımları içerir ve bir sonraki işlemde boşalır).

**Gruplar:** `BE`…`E` arasındaki adımlar tek bir birleşik adıma çevrilir (geri alırken sondan başa: değişiklikler ters sırada, yinelerken baştan sona). <!-- geliştirici -->Böylece `document.js` `undo()`/`redo()` değişmeden çalışır ve kısıtlama/stil/grup tablosu gibi kancalı adımların sırası korunur.<!-- /geliştirici --> Grup açıkken yapılan `U` grup öncesine inerse, sonraki işlemler yalnız o noktadan itibaren gruplanır. Çizim yeniden yüklenirse açık grup ve işaretler geçersizleşir. Grup içinde bütçe aşılırsa atılan en eski adımlar gruptan da düşer; grup sınırı kayar ama bozulmaz. Grup içinde `M` (Mark) kullanıldıysa grup `E`'de işaretten bölünür: işarete kadarki işlemler bir adım (işaretli), sonrakiler bir başka adım olur; böylece `B` (Back) işaretten sonraki grup işlemlerini geri alıp işarette durur.

## Sınırlamalar
- Kestirim yaklaşık bir değerdir (V8'in gerçek nesne düzeni, gizli sınıflar ve dize kodlaması değişebilir); kancaların kapanışlarında tuttuğu veriler (ör. yazı stili tablosunun eski kopyası) `hooks.bytes` verilmedikçe 64 bayt sayılır (büyük veri tutan ARRAYEDIT ve görünüm penceresi adımları ipucu verir). Toplam bellek kullanımı bu nedenle bütçeyi birkaç yüzde aşabilir.
- <!-- geliştirici -->**IndexedDB'ye taşıma yapılmadı.** Çok büyük adımları diske yazmak geri almayı eşzamansız yapar; `doc.undo()` ve onu çağıran tüm komutlar (U, LISP, KIRP içi geri al…) eşzamanlıdır ve sonucu hemen bekler.<!-- /geliştirici --> Diskten okuma bitmeden Ctrl+Z'ye basılırsa adım uygulanamazdı; "kusursuz" davranışı riske atmamak için bütçe yalnız bellek içidir. Geçmiş oturumlar arasında kalıcı değildir (eskisi gibi).
- `UNDO` Control **Combine** (yakınlaştırma birleştirme) ve **Layer** (katman işlemlerini birleştirme) karşılıksızdır; görünüm değişiklikleri zaten geri alma geçmişine girmez. **Auto** yalnız kabul edilir.
- Control ayarı oturumluktur (AutoCAD'de de çizimle kaydedilmez); UNDOMEM ise saklanır.
- Birden çok adım `MREDO` ile yinelenir ([komut-denetimi.md](komut-denetimi.md)); geri alma geçmişi listesi yoktur.
