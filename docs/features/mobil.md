# Mobil bellek bütçesi ve büyük dosya koruması (Dalga 4C — mobil-bellek)

Telefon ve tablette büyük bir DWG/DXF açmak, tarayıcı sekmesinin sistem tarafından kapatılmasıyla sonuçlanabilir.
iOS'ta sekme başına sabit bir bellek sınırı yoktur. Bellek darlığında sistem süreci uyarı vermeden sonlandırır.
Bu birim üç şey yapar:

1. Dosya açılmadan **önce**, dosya boyutu, türü ve cihaz bilgisinden tahmini bellek gereksinimini hesaplar. Sonucu üç
   kademeli uyarıyla bildirir: bilgi, uyarı, kritik. Kritik kademede açılış onay ister.
2. Ayrıştırma bitince ayrıştırıcı işçisini **sonlandırır**. libredwg WASM belleği büyür ama küçülmez. İşçi yaşadıkça
   dosyanın onlarca katı bellek uygulama kapanana dek tutulur. İşçi sonlanınca bu bellek geri verilir.
3. Ayrıştırmadan sonra gerçek nesne sayısıyla kararı yeniler. Gerekirse **düşük bellek profilini** uygular.

Telefon görüntüleme, ölçme ve yorum içindir (plan §4). Büyük dosyada uyarı verilir ve masaüstü önerilir.

| Dosya | Görev |
|---|---|
| `src/mobile/budget.js` | Saf mantık: cihaz bilgisi, bütçe, nesne tahmini, tepe bellek tahmini, karar tablosu, ölçüm satırı |
| `src/mobile/parserguard.js` | Saf mantık: ayrıştırma işçisi vekili (açılış öncesi karar kancası, ayrıştırma sonrası sonlandırma) |
| `src/parser.worker.js` | `reclaim: true` istekte, ayrıştırma ve geometri akışı bitince `{idle: true, id}` bildirir |
| `src/ext/mobilperf.js` | Arayüz: Worker sarmalayıcısı, uyarılar, onay, düşük bellek profili, BELLEKBUTCE, MOBILBELLEK |
| `tools/mobile-measure.mjs` | Masaüstü bellek ölçümü (Node, sentetik DXF) |
| `tests/mobile-budget.test.js` | Karar tablosu, vekil (sahte işçilerle yarış durumları), gerçek işçi kodunun `idle` protokolü |

## Komut ve değişken

| Komut | Ne yapar |
|---|---|
| `BELLEKBUTCE` / `MEMBUDGET` | Cihaz belleğini, bütçeyi ve kaynağını gösterir. Son açılışın kararını, ayrıştırıcı işçisinin durumunu ve kaç kez sonlandırıldığını gösterir. Ölçüm satırını üretir (aşağıda). Menüde "Bellek bütçesi…". |

| Değişken | Değer |
|---|---|
| `MOBILBELLEK` | 0 kapalı (uyarı yok, işçi sonlandırılmaz, eski davranış). 1 otomatik (varsayılan): cihaza ve dosyaya göre. 2 her zaman düşük bellek profili. Kullanıcı tercihidir, tarayıcıda saklanır. |

## Karar tablosu

Girdiler:

- **Dosya boyutu ve türü.** Açılıştan önce nesne sayısı bundan tahmin edilir: DXF için `bayt / 120`, DWG için `bayt / 40`.
  Bölenler bilerek küçük (karamsar) tutulur. Böylece tahmin fazla çıkar ve uyarı erken gelir.
- **Gerçek nesne sayısı.** Ayrıştırmadan sonra elde edilir: model, kâğıt alanı ve blok tanımları toplamı. Varsa tahminin yerine geçer.
- **Cihaz bilgisi.**
  - W3C Device Memory API (`navigator.deviceMemory`, GiB). Değer gizlilik için kabaca yuvarlanır. Chromium bu değeri 0,25–8 aralığına kırpar.
  - Platform (`src/platform.js`; iPadOS masaüstü kimliği dahil).
  - Kaba işaretçi (`pointer: coarse`).
  - Ekran boyutu ve piksel oranı.
  - Varsa Chromium'a özgü `performance.memory.jsHeapSizeLimit`. Bu alan standart dışıdır.
  - Electron her zaman masaüstü sayılır.

Bütçe (MB), uygulamanın çizim için kullanmayı göze aldığı çalışma belleğidir:

| Durum | Bütçe | Kaynak |
|---|---|---|
| Device Memory var, telefon/tablet | `deviceMemory × 1024 × 0,25` | Device Memory API |
| Device Memory var, masaüstü | `deviceMemory × 1024 × 0,5` | Device Memory API |
| iOS / iPadOS (API yok) | 512 MB | varsayılan (**doğrulanmalı**) |
| Android, API yok (Firefox) | 512 MB | varsayılan (**doğrulanmalı**) |
| Masaüstü, API yok (Electron, Firefox, Safari) | 2048 MB | varsayılan |
| `jsHeapSizeLimit` biliniyorsa | en çok sınırın %75'i | JS yığın sınırı |
| Alt sınır | 192 MB | — |

Tahmini tepe bellek (MB) üç bileşenin toplamıdır:

- WASM: `56 MB + 30 × dosya baytı`. Bu pay yalnız ayrıştırma sırasında, işçide tutulur.
- JS: `nesne × 4 KiB`.
- Tuval: `genişlik × yükseklik × dpr² × 4 bayt × 2 tampon`. Tamponlar görüntü tamponu ve önbellek tuvalidir.

Kalıcı (çalışma) bellek, WASM payı düşülmüş tutardır. Ayrıştırma sonrası işçi sonlandırıldığı için bu doğrudur.

Kademe şöyle belirlenir:

| Kademe | Bellek oranı (tepe / bütçe) | Telefon/tablette nesne eşiği | Sonuç |
|---|---|---|---|
| Sorun yok | < 0,5 | < 75 000 | Sessiz açılış |
| Bilgi | ≥ 0,5 | ≥ 75 000 | Bildirim: "açılış biraz sürebilir" |
| Uyarı | ≥ 0,8 | ≥ 150 000 | Uyarı bildirimi, düşük bellek profili, telefonda masaüstü önerisi |
| Kritik | ≥ 1,2 | ≥ 300 000 | Açılmadan önce onay ("Yine de aç" / "Vazgeç"), düşük bellek profili |

İki ölçütün yüksek olanı geçerlidir. Nesne eşikleri yalnız telefon ve tablette uygulanır. 300 000 eşiği planın §4
"300k nesnelik çizim telefonda açılmayabilir" sınırından gelir. Ara eşikler bunun yarısı ve çeyreğidir (**doğrulanmalı**).
Kullanıcı kritik açılışı reddederse ayrıştırıcı hiç yüklenmez. Ekranda "Dosya açılamadı: Açılış iptal edildi …" iletisi görünür.

Ayrıştırmadan sonra gerçek nesne sayısı tahminden üst kademe verirse ikinci bir bildirim gösterilir. Örnek: çok sıkışık
bir DWG. Bu bildirimde düşük bellek profili uygulanır.

### Düşük bellek profili

Uyarı ve kritik kademede ya da `MOBILBELLEK=2` iken uygulanır:

| Önlem | Ayrıntı |
|---|---|
| Ayrıştırıcıyı sonlandırma | Ayrıştırma sonrası işçi kapatılır. Telefonda her kademede, masaüstünde yalnız düşük bellek profilinde uygulanır. |
| Önden yükleme yok | Telefonda ayrıştırıcı uygulama açılırken önden yüklenmez (≈ 56 MB). Kullanıcı hiç dosya açmasa bu bellek boşa tutulurdu. |
| Tuval piksel oranı sınırı | Uyarı kademesinde en çok 2, kritik kademede en çok 1,5. 3× ekranda bu sınır tuval tamponlarını yarıdan fazla küçültür. |
| Öneri | Telefonda düzenleme ve ağır hesaplar (3B, ışık, ağ) için masaüstü sürümü önerilir. |

Daha küçük bir dosya açılınca profil kendiliğinden kalkar.

## Ayrıştırma sonrası işçi sonlandırma

`src/main.js` ayrıştırma işçisini bir kez kurar ve yaşatır. Bu birim `src/main.js`'e dokunmaz. Dalga 4 §2.0 çakışma
kuralı gereği sonlandırma şu yolla yapılır:

1. `src/ext/mobilperf.js` yüklenirken `window.Worker` sarmalanır. ext modülleri `import.meta.glob` ile `main.js`
   gövdesinden önce yüklenir. URL'si `parser.worker` içeren işçi yerine bir vekil (`createParserWorkerProxy`) döner.
   Diğer işçiler olduğu gibi kurulur.
2. Vekil ayrıştırma isteğine `reclaim: true` ekler. İşçi yanıtı ve geometri akışını (GEOMWORKER) gönderir. Boşta
   kalınca `{idle: true, id}` bildirir.
3. Vekil, `idle` iletisindeki kimlikten sonra işçiye yeni iş göndermediyse işçiyi `terminate()` ile sonlandırır.
   Onay bekleyen bir açılış varsa da sonlandırmaz. Sonlandırma ana taraftan yapılır, işçi kendini `self.close()` ile
   kapatmaz. Böylece "kapanmakta olan işçiye giden yeni istek kaybolur" yarışı oluşmaz.
4. Sonraki açılışta yeni işçi kendiliğinden kurulur. `main.js` bunu fark etmez.

Yan işçiler isteklerine `geom` alanını koymaz. Bunlar disk karşılaştırma (`src/ext/checkout.js`) ve standart şablonu
(`src/ext/standards.js`) işçileridir. Bu yüzden onay sorulmaz. Telefonda bunların işçisi de ayrıştırma sonrası sonlandırılır.

## Ölçümler

### Yöntem

**Masaüstü (Node).** Komut: `node --expose-gc tools/mobile-measure.mjs <nesne sayısı>`.

- Girdi sentetik bir DXF'tir: LINE, CIRCLE, TEXT ve LWPOLYLINE eşit oranda.
- Ayrıştırma ve `CadDocument` yükleme öncesi ve sonrası `process.memoryUsage()` farkı alınır.
- "RSS − JS yığını" libredwg WASM belleğini ve modül kodunu gösterir. Node'da WASM yığını ayrıca okunamıyor.

**Cihaz.**

1. Dosyayı açın.
2. `BELLEKBUTCE` komutunu verin.
3. "Cihaz modeli" alanına modeli yazın.
4. "Ölçüm satırını kopyala" düğmesine basın.
5. Satırı aşağıdaki tabloya ekleyin.

Satırın içeriği:

- tarih, platform ve `deviceMemory`;
- dosya adı, boyutu ve gerçek nesne sayısı;
- açılış süresi (açılış isteğinden yükleme kancasına kadar);
- JS yığını. Bu değer yalnız Chromium'da var (`performance.memory.usedJSHeapSize`).

Satır yalnız kullanıcı kopyalarsa panoya yazılır. Hiçbir yere gönderilmez. Paylaşmadan önce dosya adını gizleyebilirsiniz.

### Masaüstü sonuçları (Node 24.18, Windows 11, 2026-12-21)

| Nesne | DXF (MB) | Bayt/nesne | Ayrıştırma RSS (MB) | Ayrıştırma JS yığını (MB) | Yükleme JS yığını (MB) | Toplam JS yığını / nesne |
|---|---|---|---|---|---|---|
| 1 000 | 0,05 | 53 | 55,3 | 1,3 | 2,5 | 3,9 KiB |
| 20 000 | 1,1 | 56 | 116,6 | 14,5 | 28,3 | 2,2 KiB |
| 100 000 | 5,5 | 57 | 276,7 | 68,9 | 136,1 | 2,1 KiB |
| 200 000 | 11,0 | 58 | 431,5 | 137,5 | 270,7 | 2,1 KiB |

Çıkarımlar:

- WASM payı (RSS − JS yığını) ≈ 54 / 102 / 208 / 294 MB. Bu, ≈ 55 MB sabit pay ile dosyanın 22–43 katı arasında bir
  çarpan verir. Katsayı 56 MB + 30 kat alındı; büyük dosyada tahmin biraz fazla çıkar (karamsar).
- JS yükü nesne başına ≈ 2,1–2,2 KiB çıktı. Tuval önbelleği, seçim dizinleri ve geometri önbelleği payı eklenerek 4 KiB alındı.
- Sentetik DXF sıkışıktır (≈ 56 bayt/nesne). Gerçek DXF dosyalarında grup kodları dolgulu ve satır sonları CRLF'dir.
  Tutamaç ve alt sınıf işaretleri de yer kaplar. Bu yüzden gerçek dosyada nesne başına ≈ 150–400 bayt beklenir.
  Tahmin böleni 120 bayttır, yani karamsardır.
- 200 000 nesnelik sentetik DXF'in Node'da ayrıştırılması birkaç dakika sürdü (libredwg DXF okuyucusu büyük dosyada
  yavaşlıyor). Telefonda bu boyut zaten kritik kademededir.

### Tarayıcı emülasyonu denetimi (2026-12-21)

Derlenmiş uygulama (`vite preview`) masaüstü Chromium'da Pixel 8 emülasyonuyla (375 × 812, Android kullanıcı kimliği) denendi. Bu bir gerçek cihaz ölçümü değildir:

- Worker sarmalayıcısı kuruluyor; uygulama açılırken ayrıştırıcı önden yüklenmiyor.
- 2 000 nesnelik DXF açılıyor; her açılıştan sonra işçi sonlandırılıyor (BELLEKBUTCE: "ayrıştırma sonrası sonlandırma" sayacı artıyor). Yeniden kurulan işçiyle açılış ≈ 0,1 s; sonlandırma kapalıyken (`MOBILBELLEK=0`) ≈ 0,2–0,4 s. Fark ölçüm gürültüsü düzeyinde.
- 27 MB DXF açılışta "Uyarı" bildirimi veriyor (≈ 236 000 nesne tahmini).
- 38 MB DXF açılmadan önce "Çok büyük dosya" onayı soruyor; "Vazgeç" denince ayrıştırıcı hiç yüklenmiyor ve "Dosya açılamadı: Açılış iptal edildi …" iletisi çıkıyor.
- 160 000 nesnelik (7,9 MB) DXF'in libredwg ile ayrıştırılması 3,5 dakikada bitmedi; deneme durduruldu. Büyük DXF'te darboğaz bellekten önce ayrıştırma süresidir.

### Gerçek cihaz ölçümleri

**Yapılmadı (doğrulanmalı).** Planın kabul ölçütü gerçek bir iPhone ile orta sınıf bir Android cihazda ölçüm ister.
Bu birim geliştirilirken gerçek cihaza erişim olmadı. Cihaz bulutu ya da kendi telefonla elle test kararı §6 K-M7'dedir.
Ölçüm aracı (BELLEKBUTCE ölçüm satırı) hazırdır. Tablo doldukça yalnız `src/mobile/budget.js` içindeki `COEF`, `BUDGET`
ve `MOBILE_OBJECTS` tabloları güncellenir. Arayüz ve testler bu adlara bağlıdır.

| Tarih | Cihaz | Platform | deviceMemory | Dosya | MB | Nesne | Ayrıştırma (s) | Yükleme (s) | JS yığını (MB) | Kademe |
|---|---|---|---|---|---|---|---|---|---|---|
| — | iPhone (ölçülecek) | ios | — | — | — | — | — | — | — | — |
| — | Orta sınıf Android (ölçülecek) | android | — | — | — | — | — | — | — | — |

## Doğrulanmalı değerler

Bu katsayılar bir standarttan gelmez, ampirik tahmindir:

| Katsayı | Değer | Durum |
|---|---|---|
| `dxfBytesPerEntity` | 120 | karamsar tahmin; gerçek dosyalarla doğrulanmalı |
| `dwgBytesPerEntity` | 40 | doğrulanmalı (DWG ölçümü yok) |
| `jsBytesPerEntity` | 4096 | masaüstü ölçümü 2,2 KiB + pay; tarayıcıda doğrulanmalı |
| `wasmBaseBytes`, `wasmFileFactor` | 56 MB, 30× | Node DXF ölçümü; DWG ve tarayıcı WASM'ı için doğrulanmalı |
| `mobileFraction` | 0,25 | doğrulanmalı |
| `iosDefaultMB`, `androidDefaultMB` | 512 | doğrulanmalı |
| `MOBILE_OBJECTS` | 75k / 150k / 300k | 300k plan §4; ara eşikler doğrulanmalı |

## Gizlilik (KVKK)

Ağ çıkışı yoktur. Çizim ve proje verisi makineden çıkmaz. Device Memory değeri yalnız yerelde kullanılır. Ölçüm satırı
yalnız kullanıcı düğmeye basınca panoya yazılır.

## Sınırlar

- Device Memory API yalnız Chromium tarayıcılarında vardır (güvenli bağlamda). Safari ve Firefox bu değeri bildirmez.
  Bu tarayıcılarda varsayılan bütçe kullanılır.
- Ayrıştırma öncesi tahmin yalnız dosya boyutuna dayanır. Çok sıkışık DWG'lerde gerçek sayı tahmini aşabilir. Bu durumda
  ayrıştırma sonrası ikinci bildirim gelir, ama tepe bellek o anda zaten harcanmıştır.
- Tuval piksel oranı sınırı, `src/renderer.js` örneğinin `resize()` yöntemi sarılarak uygulanır. 3B görünüm (`src/view3d.js`)
  kendi piksel oranını kullanır ve bu sınıra girmez.
- `.vcadview` hafif görüntüleme paketi ve eklentilerin tembel yüklenmesi Dalga 5'tedir (plan §1.4).
