# Güvenlik acil düzeltmeleri (Ü0)

<!-- geliştirici -->Ürünleşme planındaki (`docs/arastirma/2026-12-21-urunlesme-plani.md` §6) ilk haftaya çekilen dört bulgu: Y-1, Y-2, Y-3 ve O-3.
Kalan sertleştirme işleri (O-1, O-2, Y-4, O-4…O-7, D maddeleri) Ü7'dedir: [guvenlik-sertlestirme](guvenlik-sertlestirme.md), [guncelleme](guncelleme.md).<!-- /geliştirici -->
Ayrıştırıcı fuzzing aşağıda, "Bozuk ve kötü niyetli dosyalar (Ü7)" bölümündedir.

| Bulgu | Sorun | Düzeltme | Kod |
|---|---|---|---|
| Y-1 | Ana pencere başka adreslere gezinebiliyordu; `window.open` serbestti ve preload'u devralıyordu | Gezinme / pencere kilidi, belge düzeyinde bırakma engeli | `electron/security.cjs`, `src/dropguard.js` |
| Y-2 | Eski IPC kanallarında gönderen denetimi yoktu | Tüm düz kanallar gönderen denetiminden geçer; `print-image` ve `set-state` yükü sınırlı | `electron/security.cjs`, `electron/main.cjs` |
| Y-3 | `.lsp` / `.scr` açılınca onaysız çalışıyor, LISP otomatik yüklemeye ekleniyordu | AutoCAD tarzı güvenlik sorusu, `.scr` önizlemesi, betikten kayıtta onay, `autoload:false` | `src/lispguard.js`, `src/ext/pluginhost.js`, `src/main.js` |
| O-3 | Electron izin istekleri varsayılan kabul | Varsayılan ret | `electron/security.cjs` |

## Gezinme ve pencere kilidi (Y-1)

* Ana pencere ve sonradan oluşan her `webContents` (yazdırma penceresi dahil) yalnız `app://local/` içinde gezinebilir.
  `will-navigate` / `will-redirect` başka adrese gidişi durdurur. `http` / `https` adresi varsayılan tarayıcıda açılır.
  `file:`, `javascript:`, `data:` ve özel şemalar hiç açılmaz.
* `window.open` her zaman reddedilir, `http` / `https` ise varsayılan tarayıcıda açılır. Böylece preload köprüsünü
  devralan çocuk pencere oluşmaz. `<webview>` eklenemez.
* <!-- geliştirici -->Tuval ya da palet dışına bırakılan dosya sayfayı o dosyaya götürmez (`src/dropguard.js`, `src/boot.js` kurar).<!-- /geliştirici -->
  Uygulamanın kendi bırakma alanları (çizim açma, palet) ve metin kutusuna düz metin sürükleme eskisi gibi çalışır.

<!-- geliştirici -->

## IPC gönderen denetimi (Y-2)

* `electron/main.cjs` içindeki tüm düz kanallar (`open-file`, `open-path`, `save-file`, `print-image`, `lock-*`, `watch-file`,
  `reload-file`, `plugins-*`, `set-state`, `i18n:set`, `renderer-ready`) `sec.guardIpc` sarmalayıcısından kaydedilir.
  Kabul edilen gönderen, ana pencerenin `app://local/` adresli **üst** çerçevesidir. iframe, başka pencere ya da başka köken
  reddedilir: `handle` kanalları hata döndürür, `on` kanalları olayı yok sayar.
* Ad alanlı köprü (`vc:call`, `electron/ipc/_hub.cjs`) aynı denetimi kullanır. Reddedilen çağrı `SENDER` koduyla döner.
* `print-image` yalnız `data:image/(png|jpeg|webp);base64,…` adresini kabul eder (en çok 64 MB). Yazdırma penceresinde
  JavaScript kapalıdır, sayfanın CSP'si yalnız `data:` resme izin verir ve başlıktaki HTML karakterleri atılır.
* `set-state` yalnız `dirty` (mantıksal) ve `title` (metin, en çok 300 karakter) alanlarını alır.

<!-- /geliştirici -->

## LISP ve betik onayı (Y-3)

AutoCAD'in "Security - Unsigned Executable File" sorusunun karşılığıdır ve `SECURELOAD` değerine uyar:

| Durum | `.lsp` (Aç, sürükle-bırak, komut satırı, APPLOAD / LISP sekmesi) | `.scr` (SCRIPT) |
|---|---|---|
| `SECURELOAD` = 0 | Sormadan yüklenir | Sormadan çalışır |
| Dosyanın klasörü `TRUSTEDPATHS` içinde (masaüstü, SECURELOAD 1 ve 2) | Sormadan yüklenir | Sormadan çalışır |
| İçeriğin SHA-256 özeti güvenilir listede (`LISPTRUST`) | Sormadan yüklenir | Sormadan çalışır |
| `SECURELOAD` = 1 (varsayılan) | Soru: **Her zaman yükle** / **Bir kez yükle** / **Yükleme** | Önizleme: **Her zaman çalıştır** / **Bir kez çalıştır** / **İptal** |
| `SECURELOAD` = 2 | Yüklenmez (uyarı) | Çalışmaz (uyarı) |

* AutoCAD gibi `TRUSTEDPATHS` klasöründen açılan dosya sorulmaz; `SECURELOAD` = 2'de de yüklenir. Denetlenen, dosyanın
  **klasörüdür** (sonda `\...` olan girdi alt klasörleri de kapsar). Yalnız gerçek disk yolu olan açılışlarda geçerlidir
  (masaüstü Aç / komut satırı); tarayıcıda ve yolsuz sürükle-bırakta konum güveni yoktur.
* "Her zaman …" seçimi dosyanın içerik özetini güvenilir listeye ekler. Dosya değişirse yeniden sorulur. Liste `LISPTRUST`
  komutuyla görülür ve temizlenir;
  her kaydın türü (otomatik yükleme / LISP / betik) gösterilir. Listeden çıkarılan dosya bir sonraki açılışta yine sorulur.
* Betik önizlemesi ilk 60 satırı gösterir. Kaydetme komutu (QSAVE, SAVE, SAVEAS, SAVEALL, KAYDET …) ya da LISP ifadesi varsa ayrıca uyarır.
* Açılan LISP dosyası kütüphaneye eklenir ama **otomatik yüklemeye eklenmez**. Açılışta yüklenmesi için LISP sekmesindeki
  kutu işaretlenmelidir. Otomatik yüklemenin kendi sorusu (SECURELOAD, `pluginhost.md`) değişmedi.
* Betik ya da LISP (`(command "QSAVE")`) çizimi kaydetmek isterse önce sorulur: **Kaydet** / **Bu oturumda hep izin ver** /
  **Kaydetme**. Oturum izni yalnız bellekte tutulur. `SECURELOAD` = 0 iken sorulmaz.
* Tarayıcıda soru gösterilemiyorsa (DOM yok) güvenilmeyen dosya reddedilir. Koruyucu hiç kayıtlı değilse de ret
  (`src/ext-api.js` `lispOpenAllowed`).

## İzin işleyicisi (O-3)

`session.defaultSession` için izin isteği ve izin denetimi varsayılan olarak reddedilir: kamera, mikrofon, ekran paylaşımı,
konum, bildirim, MIDI, işaretçi kilidi, kopyalama panosunu okuma, HID / seri / USB aygıtları. Yalnız uygulamanın kendi sayfasına
(`app://local/`) kopyalama panosuna yazma (`clipboard-sanitized-write`: "Kopyala" düğmeleri) ve tam ekran verilir.

## Bozuk ve kötü niyetli dosyalar (Ü7)

Dosya okuyucular belirlenimci fuzzing ile sınanır: örnek dosyalar ve üretilmiş yapılar sabit tohumla bozulur, her durum
ayrı bir işçide bellek, yığın ve askı sınırıyla çalışır. Kullanıcının görebileceği sonuçlar:

| Durum | Davranış |
|---|---|
| Dosya LibreDWG'yi sonsuz döngüye sokuyor | Ayrıştırma işçisi 180 sn + MB başına 20 sn sonra durdurulur ve "Dosya bozuk olabilir" iletisi çıkar. Beklemek istemeyen 3 sn sonra çıkan **Vazgeç** düğmesini (Esc) kullanır. Açık çizim etkilenmez. |
| Yarım kopyalanmış ya da bozulmuş DWG / DXF / .vcad | Okunabilen her şey açılır, eksikler bildirilir, özgün dosyanın üzerine yazılamaz: [bozuk-dosya](bozuk-dosya.md). |
| Dosyadaki birkaç nesne okunamıyor | En çok 24 bozuk nesne atlanır, çizim açılır ve atlanan sayı kapatılana kadar duran bir pencerede bildirilir. Özgün dosyanın üzerine kaydetmeyin, farklı adla kaydedin. |
| Bir nesnenin köşe, denetim noktası ya da hücre dizisi okunamıyor | Nesne boş ya da eksik geometriyle açılır; sayısı aynı pencerede ayrı satırla bildirilir. |
| Blok eklemeleri çok fazla çizim öğesi üretiyor (iç içe bloklar, dev MINSERT, boş yapraklı bloklar dahil) | Yalnız görünüm ve çıktı kısalır, tek kalıcı uyarı verilir. Nesne belgede ve DXF kaydında tamdır. PARÇALA (EXPLODE) böyle bir nesneyi değiştirmez. Sınırlar ve ayrıntı: [guvenlik-sertlestirme](guvenlik-sertlestirme.md), "Hizmet dışı bırakma (O-2)". |
| Aynı bloklar 3B görünümde, 3B dışa aktarmada, KESIT2B ve FLATSHOT'ta | Aynı pay kuralıyla durur; eksik nesne sayısı bildirilir. |
| IFC'de üstel açılan eşlenmiş öğe, UNION, bileşik profil ya da eğri | Eleman ve model başına iş bütçesi vardır. Aşan elemanın geometrisi kısalır, sayısı IFC özetinde yazar; öteki elemanlar tam okunur (`GEOM_LIMITS`, `src/ifc/geom.js`). |
| IDS dosyasında üstel geri izlemeli desen (`(a+)+b`) | Desen geri izlemesiz eşlenir (`src/ifc/xsdpattern.js`). Desteklenmeyen desen ya da aşılan süre bütçesi belirtimi ATLANDI yapar; "geçti" ya da "kaldı" denmez. |
| XLSX sayfası çok seyrek ya da çok büyük | Excel sınırı (1 048 576 satır, 16 384 sütun) dışındaki hücre yok sayılır. 20 milyondan çok boş dolgu hücresi gerekiyorsa dosya hata iletisiyle reddedilir. |
| Bozuk SHX ya da TrueType yazı tipi | Tek yazıda en çok 1 000 000 çizgi noktası çizilir; aşan karakterler çizilmez ama yazı genişliği korunur. Glif dizini tutarsız bir TTF, PDF'e gömülürken hata verir; çakışan karakter eşlemesi sınırlı sürede kesilir. |
| Zip / .vcad / GLDF / L3D içinde bomba ya da özel ad | Girdi sayısı, girdi boyu ve toplam boy sınırlıdır. `__proto__` adlı girdi açılmaz. Bu arşivlerin girdileri diske yazılmadığından `../` yolları etkisizdir; eklenti kurulumu hedef klasörü ayrıca denetler. |

<!-- geliştirici -->Elle uzun koşu: `npm run fuzz -- --iters 20000 --seed 7` (seçenekler `tools/fuzz.mjs` başındadır). Bulgu çıkarsa ileti
`hedef:tohum:sıra` üçlüsünü verir; `npm run fuzz -- --repro <üçlü>` aynı durumu yeniden çalıştırır.<!-- /geliştirici --> LibreDWG'nin (WASM) kendi
içindeki askılar `wasm-hang` olarak ayrı yazılır: kaynağı kitaplıktır, uygulamada işçi bekçisi keser.

Yay özellikleri (Özellikler paleti, `src/qprops.js` `arcSweep`) dev açılı bozuk yayda da `tameAngle` ile korunur.

## Sınamalar

* `tests/fuzz.test.js`: 20 hedef (`tests/fuzz/targets.mjs`, `tests/fuzz/targets2.mjs`), sabit tohum (her `npm test` koşusunda). `tests/fuzz-regress.test.js`: bulunan her hata için en
  küçük yeniden üretici.
* `tests/security-electron.test.js`: sahte electron modülüyle gezinme kilidi, `window.open`, gönderen denetimi, yük sınırları,
  izin işleyicisi ve `main.cjs` bütünleşmesi.
* `tests/lispguard.test.js`: karar tablosu, betik önizlemesi, `autoload:false`, koruyucu varsayılanı, komut motorunun kayıt
  sorusunu beklemesi ve bırakma engeli.
* Eski Electron sınamalarının sahte `ipcMain`'i olayları uygulama çerçevesiyle doldurur (`tests/_ipc-event.js`).
