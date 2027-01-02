# Çekirdek paletler: Katmanlar, Bloklar, Tasarım Merkezi, Araç paletleri, Dış referanslar

| Palet | Kısayol | Komut |
|---|---|---|
| Özellikler | Ctrl+1 | `PROPERTIES` |
| Tasarım Merkezi | Ctrl+2 | `ADCENTER` (`ADC`, `DC`, `TASARIMMERKEZI`), `ADCCLOSE` |
| Araç paletleri | Ctrl+3 | `TOOLPALETTES`, `TOOLPALETTESCLOSE` |
| Hızlı hesap | Ctrl+8 | `QUICKCALC` |
| Komut satırı | Ctrl+9 | `COMMANDLINE` |
| Temiz ekran | Ctrl+0 | `CLEANSCREENON` |
| Katmanlar | – | `LAYER` |
| Elektrik sembolleri | – | `SEMBOLLER` (`SYMBOLS`) |
| Bloklar | – | `BLOCKSPALETTE` (`BLOKPALETI`), `BLOCKSPALETTECLOSE` |
| Dış referanslar | – | `XREF` |

Tarayıcıda Ctrl yerine Alt kullanılır. Ctrl+4 (Pafta seti) yoktur.

## Katmanlar
Sütunlu, sıralanabilir ve süzülebilir tablo; ada çift tık ya da F2 yeniden adlandırır, Alt+N yeni, Alt+D sil, Alt+C geçerli yapar. Çoklu seçimde bir hücreyi değiştirmek seçili bütün katmanları tek geri alma adımında değiştirir. Filtre ağacına sürüklenen katmanlar gruba eklenir. Liste sanaldır: 5.000 katmanda yalnız görünen satırlar çizilir.

**Açıklama** sütunu tabloda düzenlenir ve DXF'te AutoCAD'in kullandığı `AcAecLayerStandard` XDATA'sıyla gidip gelir (DWG'de okunmaz ve yazılmaz). **Yeni pencerelerde dondur** sütunu katmanın sonradan açılan pafta pencerelerinde donuk başlamasını sağlar. "Geçerli pencerede dondur" sütunu yoktur; pencereye özgü dondurma, renk, çizgi tipi, kalınlık ve saydamlık **Pencere katmanları** bölümünden ya da `VPLAYER` komutuyla ayarlanır (içine girilmiş pencere için **Etkin** seçeneği).

## Bloklar
Dört sekme: **Geçerli çizim**, **Son kullanılan**, **Sık kullanılan**, **Kitaplıklar** (blokları açılmadan kullanılan başka çizimler). Bloğa tıklamak ya da Enter yerleştirmeyi başlatır; çizime sürükleyip bırakmak doğrudan ekler. Ekleme seçenekleri: nokta, ölçek ve açı ekranda ya da değerle, eşit ölçek, yinele, parçala. Birimler (INSUNITS) farklıysa ölçek otomatik çevrilir.

Başka çizimin bloğu yerleştirilirken tanım, bağlı bloklar, katmanlar ve ilk ekleme **tek geri alma adımıdır**; komut iptal edilirse çizimde iz kalmaz. Çizimde aynı adlı blok varsa çizimdeki tanım kullanılır; değiştirmek için sağ tık › *Çizimdeki tanımı bununla değiştir*.

## Tasarım Merkezi
Başka bir çizimin bloklarını, katmanlarını, paftalarını, çizgi tiplerini, yazı ve ölçü stillerini gösterir. Kaynak: *Çizim aç…*, *Klasör…*, geçmiş ya da palete bırakılan DWG/DXF/VCAD dosyası. Ctrl/Shift ile çoklu seçim; *Çizime ekle*, çift tık veya çizime sürükleme seçilenleri tek adımda kopyalar. Aynı adlı tanımlar korunur. Dosyalar yalnız bu bilgisayarda okunur.

Tarayıcıda dosya yolu olmadığından geçmişteki dosya kendiliğinden yeniden açılamaz.

## Araç paletleri
Ayrıntı: [palettes.md](palettes.md). Bu birimde eklenenler: tarama araçları, komut araçlarına katman/renk, *+ Seçimden*, blokları öteki paletlerden sürükleme, sürükleyerek sıralama, sağ tık menüsü, palet grupları.

## Dış referanslar: başka türler eklemek
<!-- geliştirici -->`registerXrefSource({ key, rows: (doc) => satır[] })` (src/ext-api.js) listeye yeni tür ekler (görüntü, PDF…).<!-- /geliştirici --> Satır: `{id, name, status, type, count, bad, title, details: [[etiket, değer]], actions: [{label, title, danger, run}], select}`.

## Kod
`src/content.js` (tanım kopyalama), `src/ext/contentsrc.js` (kaynaklar, yerleştirme), `src/tabletx.js` (tek adımlı tablo işlemi), `src/ui/virtlist.js` ve `src/ui/content-grid.js` (sanal liste/ızgara), `src/ext/layerpalette.js`, `src/ext/blockspalette.js`, `src/ext/designcenter.js`, `src/ext/palhatch.js`.

## Sınırlamalar
- Tasarım Merkezi dış referansları ve çoklu kılavuz / tablo stillerini listelemez.
- İçe aktarılan paftanın görünüm pencereleri kaynak çizimin model koordinatlarını gösterir.
- İnceleme modunda bu paletlerden çizime ekleme yapılamaz.
