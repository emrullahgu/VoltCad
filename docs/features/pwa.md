# PWA kabuğu: kurulabilirlik, onaylı güncelleme, katmanlı önbellek (Dalga 4B — pwa-kabuk)

Web sürümü (GitHub Pages) yüklenebilir bir uygulamadır ve ilk açılıştan sonra internetsiz açılır. Bu birim üç şeyi
güçlendirir: ilk ziyarette inen veri miktarı, yeni sürümün nasıl etkinleştiği ve yükleme deneyimi.

<!-- geliştirici -->Masaüstü (Electron) sürümü service worker kullanmaz: kayıt `src/main.js` içinde `!desktop` koşuluyla yapılır, `src/ext/pwa.js`
de Electron'da hiçbir şey yapmaz.<!-- /geliştirici -->

| Dosya | Görev |
|---|---|
| `src/pwa/plan.js` | Saf mantık: varlık sınıflama, önbellek planı, bütçe raporu, güncelleme/kurulum kararları, SW kaynağı |
| `src/ext/pwa.js` | Arayüz: "Yeni sürüm hazır — yenile" şeridi, PWADURUM / UYGULAMAYUKLE / GUNCELLEMEDENETLE komutları |
| `vite.config.js` | `serviceWorker()` eklentisi: derlemede planı çıkarır, `sw.js` ve `pwa-plan.json` üretir |
| `public/manifest.webmanifest` | Kimlik, ikonlar (192/512/maskelenebilir), `.vcad/.dwg/.dxf` dosya işleyicisi |
| `public/icons/*` | `npx electron tools/marka-ikonlar.cjs` ile `build/marka/*.svg` ve `favicon.svg` kaynaklarından üretilir |
| `index.html` | `viewport-fit=cover`, 180 px Apple dokunmatik ikonu, ana ekran meta etiketleri (CSP'ye dokunulmaz) |
| `tests/pwa-plan.test.js` | Plan, bütçe, kararlar ve SW davranışı (sahte Cache Storage ile kurulum/getirme/ileti/etkinleşme) |

## Katmanlar

Uygulama ilk açılışta yalnız gerekeni indirir; öteki parçalar ilk kullanımda iner ve sonra çevrimdışı da çalışır:

| Parça | Ne zaman iner |
|---|---|
| Çekirdek ve seçili dil | İlk açılışta |
| DWG okuyucu ve yazıcı | İlk DWG açma ya da kaydetmede, ya da "Çevrimdışı için indir" ile |
| PDF okuyucu | İlk PDF içe aktarmada |
| Öteki hesap parçaları | İlk kullanımda |
| Başka dil | O dil seçilince |
| B-rep modülü (OCCT) | Yalnız onayınızla; sürüm değişince silinmez |

Yeni sürüme geçerken daha önce kullandığınız parçalar da indirilir: DWG ve seçili dil güncellemeden sonra çevrimdışı çalışır. Çekirdek
parçalardan biri inmezse yeni sürüm kurulmaz ve eskisi çalışmaya devam eder.

<!-- geliştirici -->
| Katman | Ne zaman iner | İçerik |
|---|---|---|
| Çekirdek | SW kurulumunda (atomik `cache.addAll`) | Kabuk (`index.html`, manifest, ikonlar), giriş, statik/dinamik uygulama kodu, DXF ayrıştırıcı işçisi, 3B kod, PlaneGCS (açılışta yüklenir) |
| İsteğe bağlı grup `dwg` | İlk DWG açma/kaydetmede ya da "Çevrimdışı için indir" ile | DWG okuyucu ve yazıcı |
| `pdf` | İlk PDF içe aktarmada | PDF okuyucu |
| `wasm` | İlk kullanımda | Öteki hesap modülleri |
| `locale:<dil>` | O dil seçilince | Arayüz kataloğu parçaları (Türkçe kaynak dildir, katalog indirmez) |
| OCCT | Kullanıcı onayıyla (occt-runtime) | `wasm/occt/**` ön-önbellekte **yoktur**; sürümden bağımsız kalıcı önbellekte durur, sürüm değişince silinmez |

Sınıflama yerelleştirme parçalarını dosya adından değil modül yolundan (`src/locales/<dil>/*.json`) tanır; bu yüzden
`ext-c-<karma>.js` gibi adlar kod parçasıyla karışmaz. Dışarıda kalanlar: kaynak haritaları, `sw.js`, `pwa-plan.json`,
Electron'a özel düz JSON kataloglar (`locales/`), `.md/.txt` belge ve kaynak metinleri.

Kullanılan gruplar `voltcad-pwa-meta` önbelleğinde işaretlenir. Yeni sürüm kurulurken çekirdek ve **daha önce kullanılan
gruplar** indirilir; böylece güncellemeden sonra da DWG ve seçili dil çevrimdışı çalışır. İsteğe bağlı grup indirilemezse
kurulum yine tamamlanır (en iyi çaba); çekirdek dosyalarından biri inmezse kurulum düşer ve eski sürüm çalışmaya devam eder.
Kurulum indirmeleri HTTP önbelleğini atlar (`cache: 'reload'`): `index.html`, manifest ve `public/` dosyaları karmasızdır;
tarayıcı önbelleğindeki eski `index.html` yeni sürümün önbelleğine girseydi eski karmalı dosyalara bağlanır, eski önbellek
etkinleşmede silinince çevrimdışı açılış bozulurdu. Karmalı `assets/ad-XXXXXXXX.uzantı` dosyaları içerikle ad değiştirdiğinden tarayıcı
önbelleğinden alınır: ilk ziyarette sayfanın indirdiği dosyalar ikinci kez inmez.

İlk ziyarette katalog parçaları SW sayfayı denetlemeden önce iner ve yakalanmaz; `src/ext/pwa.js` SW hazır olunca etkin dilin
grubunu önbelleğe ister (`PWA_CACHE`). Dil değişince aynı şey yapılır.

Web görüntüleyicide `dwg` grubu DWG okuyucusudur. İlk açılışta yalnız çekirdek
ve seçili dil gerekir. Çizim açılınca ilgili okuyucu grubu istenir. Güncelleme bildirimi açık çizimi yeniden seçmek gerektiğini belirtir.
<!-- /geliştirici -->

## Güncelleme

Yeni sürüm kendiliğinden devreye girmez: hazır olunca "Yeni sürüm hazır — yenile" şeridi çıkar.
- "Yenile": kaydedilmemiş değişiklik varsa önce sorulur, sonra sayfa yenilenir. "Sonra" şeridi kapatır; bütün sekmeler kapanınca yeni sürüm
  etkinleşir.
- Sayfadan ayrılma sorusunda kalmayı seçerseniz sayfa yenilenmez; "Yeni sürüm etkinleşti; sayfa henüz yenilenmedi" şeridi ve "Yenile" düğmesi
  gösterilir.
- Web görüntüleyicide çizim açıksa ve "Yenile" başka sekmede verildiyse sayfa kendiliğinden yenilenmez. Görüntüleyicide yenilemeden sonra açık
  çizimi yeniden seçmek gerekir.
- GUNCELLEMEDENETLE / PWAUPDATE yeni sürümü elle denetler.

<!-- geliştirici -->
- Yeni sürüm kendiliğinden devreye girmez. Yeni sürüm "waiting" durumunda bekler.
- Sayfa bunu fark edince "Yeni sürüm hazır — yenile" şeridini gösterir. "Yenile" → (kaydedilmemiş değişiklik varsa onay)
  → `SKIP_WAITING` iletisi → denetleyici değişince sayfa bir kez yenilenir. "Sonra" şeridi kapatır; sekmeler kapanınca yeni
  sürüm zaten etkinleşir.
- İlk kurulumda bildirim yoktur (sayfa henüz denetlenmiyordur).
- Yenileme kararı `shouldReloadOnControllerChange` (src/pwa/plan.js): sayfa açılışta denetleniyorduysa ya da bu sekmede
  "Yenile" dendiyse denetleyici değişiminde yenilenir. İlk ziyaretteki ilk `clients.claim()` yenilemez, ama sonrasında sayfa
  denetlenir sayılır; böylece ilk ziyarette açık kalan sekmede sonraki güncelleme de yenilemeyi tetikler (yoksa sayfa eski kodla
  kalır ve silinen eski önbellekteki isteğe bağlı parçaları bulamaz). Web görüntüleyicide çizim açıksa ve "Yenile" başka
  sekmede dendiyse (`keepOpen`) sayfa yenilenmez, yalnız şerit gösterilir.
- Kullanıcı tarayıcının "sayfadan ayrıl?" sorusunda kalmayı seçerse sayfa yenilenmez; birkaç saniye sonra "Yeni sürüm
  etkinleşti; sayfa henüz yenilenmedi" şeridi ve "Yenile" düğmesi gösterilir.
- Uzun açık sekmelerde saatte bir ve sekmeye dönüldüğünde `registration.update()` çağrılır (yalnız kendi kökenimizdeki `sw.js`).
  GUNCELLEMEDENETLE / PWAUPDATE komutu elle denetler.
- Etkinleşmede yalnız eski sürüm önbellekleri silinir; OCCT ve meta önbellekleri kalır.

Eski (bu birimden önceki) SW kendi `skipWaiting`'i ile çalışıyordu; ondan bu sürüme geçiş bir kez sekmeler kapatılıp açılınca
tamamlanır, sonraki güncellemeler bildirimle gelir.

**Kayıt güvencesi.** `src/main.js` SW'yi `load` olayında kaydeder, ama `main.js` `boot.js`'ten dinamik içe aktarıldığı için `load`
çoğu zaman önceden tetiklenmiş olur ve kayıt yapılmaz (vite preview + Playwright ile görüldü: hiç kayıt yoktu). `src/ext/pwa.js`
aynı koşulla (yalnız web, https/localhost, geliştirme sunucusu değil) kaydı garanti eder; `main.js`'e dokunulmadı.
<!-- /geliştirici -->

## Kurulum (yükleme)

- Chrome, Edge ve Android: "Uygulamayı yükle…" menüsü, UYGULAMAYUKLE komutu ya da PWADURUM penceresindeki düğme.
- iPhone / iPad: tarayıcı yükleme penceresi sunmaz; komut "Paylaş → Ana Ekrana Ekle" yönergesini gösterir.
- Yüklü uygulama `.vcad`, `.dwg`, `.dxf` dosyalarını işletim sisteminden açar.

<!-- geliştirici -->
- Chromium: `beforeinstallprompt` saklanır; "Uygulamayı yükle…" menüsü / UYGULAMAYUKLE komutu ya da PWADURUM penceresindeki
  düğme yükleme penceresini açar.
- iPhone/iPad: yükleme isteği yoktur; komut "Paylaş → Ana Ekrana Ekle" yönergesini gösterir (iPadOS masaüstü kimliği de tanınır).
- Yüklü uygulama `.vcad`, `.dwg`, `.dxf` dosyalarını işletim sisteminden açar.
  `.vcad` MIME türü masaüstü paketindekiyle aynıdır: `application/x-voltcad`.
<!-- /geliştirici -->

## PWADURUM penceresi

Sürüm, çekirdek boyutu, grupların boyutu ve durumu (çevrimdışı hazır / kısmen / ilk kullanımda iner), seçilen grupları
"Çevrimdışı için indir" (ilerleme gösterilir), site depolama kullanımı (`navigator.storage.estimate()`), kalıcı depolama durumu
ve isteği. <!-- geliştirici -->Dosyalar yalnız kendi kökenimizden iner; çizim/proje verisi
gönderilmez, bu yüzden çıkış kapısına (egress) hedef kaydı gerekmez ve CSP değişmez.<!-- /geliştirici -->

<!-- geliştirici -->

## Ölçüm

Ölçüm her derlemede otomatik yapılır ve `dist/pwa-plan.json` ile konsola yazılır.

- **Ölçüt (kabul):** ilk ziyarette ağdan inen bayt ≤ 8 MB (8 000 000 B). İlk ziyarette inen = çekirdek + (Türkçe dışındaki
  dillerde) o dilin bütün katalog parçaları (`boot.js` hepsini bekler). Her dosyanın boyutu `zlib.gzipSync` (varsayılan düzey)
  ile ölçülür; GitHub Pages metin varlıklarını sıkıştırarak sunar. En kötü dil raporlanır.
- **Bilgi:** sıkıştırılmamış toplamlar da raporlanır (`raw`). Ham Türkçe çekirdek (9,4 MB) 8 MB'ın üstündedir; ölçüt ham bayt
  değil, ağdan inen gzip bayttır.
- Önceki düz liste "bugün" değeri aynı derlemenin bütün ön-önbellek dosyalarıyla hesaplandı.

| Ölçü | Önceki düz liste (2026-12-20) | Katmanlı plan (2026-12-20) | Katmanlı plan (2026-12-21, dalga-4 + 4B birimleri) |
|---|---|---|---|
| İlk ziyaret, ağdan inen (gzip), Türkçe | ≈ 13,2 MB | ≈ 2,8 MB | ≈ 3,3 MB |
| İlk ziyaret, ağdan inen (gzip), en kötü dil (ru) | ≈ 13,2 MB | ≈ 3,6 MB | ≈ 4,0 MB |
| İlk ziyaret, sıkıştırılmamış, Türkçe | ≈ 40,7 MB | ≈ 8,2 MB | ≈ 9,4 MB |
| İsteğe bağlı gruplar toplamı (sıkıştırılmamış) | — | ≈ 37,1 MB | ≈ 37,1 MB |

Not: planda "bugün ≈ 20 MB" yazıyor; aynı derlemede düz liste 40,7 MB ham / 13,2 MB gzip çıktı. Ham Türkçe çekirdek
(2026-12-21: 9,4 MB) sıkıştırılmamış olarak 8 MB'ı geçer; kabul ölçütü ağdan inen gzip bayttır ve bunun yarısının altındadır; çekirdeğin ≈ 7,3 MB'ı sayfa açılışında zaten indirilen dosyalardır (`main.js` 4,8 MB).
Bütçe aşılırsa derleme uyarı verir.

<!-- /geliştirici -->

<!-- geliştirici -->

## Doğrulama

- `node --test tests/pwa-plan.test.js`: sınıflama, plan, bütçe, güncelleme/kurulum kararları, manifest/ikonlar, `!desktop`
  koşulu ve SW davranışı (sahte Cache Storage).
- Elle (2026-12-20, `vite preview` + Playwright Chromium): ilk ziyaretten sonra SW etkin, çekirdek önbellekte; çevrimdışı
  yeniden yüklemede arayüz açıldı (Türkçe ve İngilizce); yeni derlemede şerit göründü, "Yenile" ile yeni sürüm etkinleşti ve eski
  önbellek silindi; PWADURUM'dan pdf grubu indirildi.
- Playwright'ın CI'ye bağlanması mobil-e2e biriminin işidir.

<!-- /geliştirici -->

<!-- geliştirici -->

## Kaynaklar

W3C Web App Manifest (icons `purpose: maskable`, `id`, `display_override`); WICG Manifest Incubations (`file_handlers`,
`launch_type`; yalnız Chromium); W3C Service Workers (install/waiting/activate yaşam döngüsü, `skipWaiting`, `clients.claim`,
Cache API); WHATWG Storage (`estimate`, `persist`); Apple "Configuring Web Applications" (apple-touch-icon 180 px).

<!-- /geliştirici -->
