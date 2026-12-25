# Komut satırı, klavye ve çizim yardımcıları (AutoCAD davranışı)

Kod: `src/cmdkeys.js` (saf kararlar: Boşluk, F tuşları, Ortho/Polar, sağ tık) · `src/editor.js` (`resolveCommand`, son komutu tekrarlama, `sysvarPrompt`, sağ tık) · `src/main.js` (komut satırı ve klavye) · `src/sysvars.js` (çizim yardımcısı değişkenleri) · `src/cmdengine.js` (betik kesme) · `src/geometry.js` (`polySnapPts`) · `src/cmdline/zoom.js` (ZOOM, -PAN) · testler `tests/u1-hizli.test.js`. Plan: `docs/arastirma/2026-12-21-urunlesme-plani.md` §8.1 Ü1.1 ve Ü1.6.

AutoCAD kullanıcısı aynı tuşlara basınca aynı sonucu almalı. Bu sayfa, komut satırı ve klavyede AutoCAD ile aynı çalışan davranışları anlatır.

## Boşluk = Enter
- Komut satırına **L** yazıp **Boşluk**'a basmak ÇİZGİ'yi başlatır (Enter ile aynı). Değer ve nokta girişleri de (`100,50`, `@50<30`, seçenek harfi) Boşlukla gönderilir.
- Komut satırı boşken Boşluk: etkin komutta istemi bitirir (Enter), boşta **son komutu tekrarlar**.
- Boşluk şu durumlarda metne girer: LISP ifadesi (`(command "LINE" …)`), boşluk kabul eden metin istemi (`(getstring T …)`), kapanmamış çift tırnak (`"C:\Program Files\plan.dxf"`, AutoCAD gibi) ve ad/yol adımları: -KARSILASTIR dosya yolu ve sürüm adı, -SURUM sürüm adı, -LAYERSTATE durum adı (ör. `Revizyon A`). Bu adımlarda girdiyi Enter gönderir.
- Tuvalde Boşluk basılı tutup sürüklemek kaydırır; kaydırmadan bırakılırsa Enter sayılır.

## Son komutu tekrarlama
- Boşta **Enter**, **Boşluk** ya da **sağ tık** son komutu yeniden başlatır. **U**, **ERASE** ve **ZOOM** da tekrarlanır (AutoCAD gibi). U (ya da Ctrl+Z) sonrası Enter bir adım daha geri alır; UNDO seçenek istemini yalnız UNDO tekrarı açar.
- **ESC** yazmak ya da bilinmeyen bir ad yazmak son komutu değiştirmez.
- "Nesneleri seçin" isteminde seçim boşken Enter komutu bitirir.

## Büyük/küçük harf ve takma adlar
- Komut adları büyük/küçük harf duyarsızdır: `PAN`, `pan`, `Line` aynı çalışır.
- **P / PAN / KAYDIR**: kaydırma. **ZE**: doğrudan tüm çizimi göster.

## ZOOM (Z) ve "Z ↵ E ↵"
`Z` AutoCAD istemini açar (Ü1.3'ten beri seçenekler tıklanabilir):

`YAKINLAŞTIR — Pencere köşesini belirtin, ölçek çarpanı girin (nX veya nXP) veya [Tümü/Merkez/Dinamik/Kapsam/Önceki/öLçek/penceRe/Nesne] <gerçek zamanlı>:`

- **Z ↵ E ↵** **Kapsam** yapar. Eskiden ikinci E, ERASE olup seçili nesneleri siliyordu.
- AutoCAD harfleri her dilde çalışır: `A`, `C`, `D`, `E`, `P`, `S`, `W`, `O`. Türkçe kısaltmalar bunlarla çakışmaz: Tümü `T`, Merkez `M`, Kapsam `K`, Önceki `Ö`, öLçek `L`, penceRe `R`, Nesne `N`. Tam sözcükler de olur (`KAPSAM`, `ONCEKI`).
- Tıklanan iki köşe pencere yakınlaştırmasıdır. `2X` geçerli görünüme göre büyütür. `2` tam görünüme göre büyütür. Virgüllü ondalık yalnız X ile yazılır (`0,5X`); `1,5` tek başına nokta (x,y) sayılır.
- **Önceki** son 10 görünümü geri alır. Tekerlekle yakınlaştırma ve sürükleyerek kaydırma da kaydedilir. Model ve her pafta kendi listesini tutar.
- **Nesne** seçili nesnelere yakınlaştırır. Seçim yoksa nesneler tıklanarak seçilir, Enter ile yakınlaşılır.
- **Dinamik** geçerli görünüm büyüklüğünde bir kutu gösterir. Tıklanan nokta yeni görünümün merkezi olur.
- **Merkez** yükseklik isteminde virgüllü ondalık (`2,5`) kabul edilir.
- **Enter** gerçek zamanlı yakınlaştırmayı açar: yukarı sürükleyince yakınlaşır, aşağı sürükleyince uzaklaşır. Esc ya da Enter çıkar.

## İstem içinde komut adı
Bir komut nokta beklerken komut adı yazmak (ör. ÇİZGİ'de `E`) etkin komutu iptal etmez ve başka komut çalıştırmaz. AutoCAD gibi "Nokta ya da seçenek anahtar sözcüğü gerekli." iletisi çıkar. Komut değiştirmek için önce **Esc**.

## Esc
Esc her durumda temiz duruma döner:
- çalışan **betik (.scr)** kesilir,
- etkin komut ve istem iptal edilir,
- seçim temizlenir,
- komut satırı ve açık menüler kapanır.

Panel alanı odaktayken de bir komut çalışıyorsa Esc onu iptal eder. **PLINE**'da Esc, o ana kadar çizilen parçaları silmez; polyline oluşur (AutoCAD gibi). Çizim sırasında pafta sekmesi değişse de polyline başladığı alana (Model ya da pafta) yazılır; sekme değişimi etkin komutu önce bitirir.

## F tuşları
**F3** OSNAP, **F7** ızgara (yalnız görüntü), **F8** ORTHO, **F9** yakalama (SNAP, Ü1.8), **F10** POLAR, **F11** OTRACK, **F12** DYN. Bu tuşlar komut satırı ya da panel alanı odaktayken de çalışır. Ortho ve Polar birlikte açık kalamaz: biri açılınca diğeri kapanır.

## Varsayılanlar (yeni kurulum)
POLAR ve OTRACK açık, ORTHO kapalı, polar artım açısı (POLARANG) 90°, sürekli nesne yakalama OSMODE = 4133 (uç, merkez, kesişim, uzantı). Kayıtlı tercihi olan kullanıcıda kendi ayarı korunur. Eski bir hatayla hem Ortho hem Polar açık kaydedildiyse Ortho öncelikli olur.

## Sağ tık
Sağ tık **SHORTCUTMENU** değişkenine göre Enter ya da bağlam menüsüdür. Varsayılan AutoCAD'deki gibi `11`'dir:
- `0`: her yerde Enter. Boşta son komutu tekrarlar, komutta istemi bitirir.
- `1`, `2`, `4`, `8`: boşta, seçimde, komutta ve seçenekli komutta bağlam menüsü (AutoCAD bitleri). `11` = 1 + 2 + 8: boşta ve seçimde menü, komutta yalnız istemde `[seçenek]` varsa menü, yoksa Enter.
- `16`: süreye bağlı. Hızlı tık Enter, **SHORTCUTMENUDURATION** (ms, varsayılan 250) kadar basılı tutmak menü.

Menüler ve **Seçenekler › Sağ tık özelleştirme** penceresi için bkz. [context-menus](context-menus.md). Menü gösterilemezse sağ tık Enter olarak çalışır.

## Sistem değişkeni adını yazma
Komut satırına değişken adı yazmak (`OSMODE`, `POLARANG`, `SHORTCUTMENU` …) `… için yeni değer girin <geçerli>:` istemini açar. Enter değeri korur. Geçersiz değer reddedilir ve istem açık kalır. Salt okunur değişkenlerde (`DWGNAME`) yalnız değer gösterilir. Aynı adlı komut ya da LISP komutu varsa o önceliklidir.

Yeni değişkenler:

| Değişken | Anlamı | Varsayılan |
|---|---|---|
| POLARANG | Polar artım açısı (°, 0–180) | 90 |
| AUTOSNAP | 8: polar izleme, 16: nesne izleme (OTRACK) | 63 |
| DYNMODE | Dinamik giriş: ≤ 0 kapalı, 1–3 açık | 3 |
| GRIDMODE | Izgara görüntüsü (F7; Ü1.8'den beri yakalamaz) | 0 |
| SHORTCUTMENU | Sağ tık davranışı (yukarı bakın) | 11 |
| SHORTCUTMENUDURATION | Süreye bağlı sağ tık süresi (ms) | 250 |

`ORTHOMODE = 1` Polar'ı kapatır. `AUTOSNAP`'ta 8 biti açılınca Ortho kapanır. Bu değişkenler durum düğmelerini hemen günceller. Ü1.8 ile eklenen `SNAPMODE`, `SNAPTYPE`, `SNAPUNIT`, `GRIDUNIT`, `POLARADDANG`, `POLARMODE`, `POLARDIST` ve F9 / SNAP / GRID / ORTHO için bkz. [polar-otrack](polar-otrack.md).

## Yaylı polylinede END/MID
Tek bir yay parçası olan polylinede ara köşeler artık **END** verir. **MID**, düz parçada parçanın ortasını, yay parçasında yayın orta noktasını verir. Blok içindeki polylinede de aynı kural geçerlidir.

## Sınırlar
- Bağlam menüleri: [Sağ tık menüleri](context-menus.md). Takma ad tablosu, önekler (`_LINE`, `.LINE`, `-LAYER`) ve şeffaf komutlar (`'Z`): [Komut takma adları ve şeffaf komutlar](pgp.md).
- Tıklanabilir seçenekler ve AutoCAD biçimli istemler (Ü1.2): [Komut istemleri ve seçenekler](prompt-api.md).
- Otomatik tamamlama, AutoCorrect, geçmiş, F2 penceresi ve komut günlüğü (Ü1.4): [Komut satırı: otomatik tamamlama](komutsatiri-tamamlama.md).
- ZOOM Dinamik ayrı bir görünüm kutusu açmaz.
- ZOOM Önceki yalnız ZOOM ve ZE ile değişen görünümleri hatırlar; tekerlekle yakınlaştırma kaydedilmez.
- ZOOM Dinamik'te kutu büyüklüğü değiştirilemez (AutoCAD'de tıklama kutuyu büyütme kipine geçirir).
