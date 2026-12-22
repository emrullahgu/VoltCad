# Ücretsiz web görüntüleyici (Ü6.6)

Ürünleşme planı (`docs/arastirma/2026-12-21-urunlesme-plani.md` §2, §7, §8.1 Ü6.6, §9 karar 11): DWG / DXF / PDF
açan, katman, ölçüm, pafta ve yazdırma / PDF sunan; **kayıt ve düzenleme içermeyen** ücretsiz web ürünü. Kendi alan
adında barındırılır, analitik içermez, "VoltCAD Pro satın al" bağlantısı taşır. Temeli Dalga 4C salt okunur inceleme
modudur ([review-mode](review-mode.md)).

## Kullanıcı ne alır

- Tarayıcıda DWG (R14 – 2018+), DXF ve vektörel PDF açma. Dosya bilgisayardan çıkmaz.
- Katman görünürlüğü, mesafe ve alan ölçümü, nesne bilgisi (LIST), pafta (layout) seçimi, 3B gezinme.
- **PDF / yazdır**: inceleme çubuğundaki *PDF* ve *Yazdır* düğmeleri ya da komutlar:
  - `REVIEWPDF` / `INCELEPDF`: ekrandaki görünüm PDF olarak iner. Modelde görünüm A3'e sığdırılır; paftadayken pafta
    sınırları kullanılır, pafta kâğıda 1:1 sığıyorsa ölçek 1:1'dir.
  - `REVIEWPRINT` / `INCELEYAZDIR`: görünüm tarayıcının yazdırma penceresine gider.
  - `REVIEWPUBLISH` / `INCELEPAFTALAR`: bütün paftalar tek, çok sayfalı PDF.
  Bu komutlar tam düzenleyicinin inceleme modunda da çalışır (belgeye yazmazlar; `PLOT` ise çizim ayarı yazdığı için
  inceleme modunda yasaktır).
- Üst çubukta *Gizlilik* (KVKK aydınlatma özeti) ve *VoltCAD Pro satın al* bağlantısı.

Görüntüleyicide olmayanlar: kaydetme (DXF / VCAD / DWG), dışa aktarma menüsü, çizim ve değiştirme komutları, geri al /
yinele, yeni pafta, LISP / betik yükleme, yapay zekâ ajanı, elektrik ve aydınlatma hesapları, otomatik kayıt (.sv$).

## Derleme

```
npm run build:viewer        # → dist-viewer/ (index.html, sw.js, assets/, viewer-report.json)
npm run preview:viewer      # yerel önizleme
```

Ortam değişkenleri (derleme anında; gizli bilgi değildir):

| Değişken | Anlamı | Verilmezse |
|---|---|---|
| `VITE_VIEWER_DOMAIN` | özel alan adı (kanonik bağlantı, gizlilik metni) | `goruntuleyici.voltcad.invalid` |
| `VITE_VIEWER_PRO_URL` | "VoltCAD Pro satın al" bağlantısı (yalnız `https://`) | `https://voltcad.invalid/pro` |
| `VITE_VIEWER_CONTACT` | KVKK başvuru adresi (e-posta ya da `https://` sayfa) | `kvkk@voltcad.invalid` |

Yer tutucularla derlenirse derleme bir uyarı yazar. `.invalid` alan adları hiçbir zaman gerçek bir adrese çözümlenmez.

## Nasıl çalışır

| Parça | Dosya |
|---|---|
| Giriş sayfası (kimlikler `index.html` ile aynı; test denetler) | `viewer.html` |
| Giriş betiği: dil kataloğu → görüntüleyici kilidi → uygulama kabuğu | `src/viewer/boot.js` |
| Kalıcı inceleme modu, PDF açma, arayüz sadeleştirme, gizlilik bildirimi, sürükle-bırak süzgeci | `src/viewer/app.js` |
| Pakete girmeyen eklentiler ve glob dönüşümü | `src/viewer/manifest.js` |
| CSP ve güvenlik başlıkları (tek kaynak) | `src/viewer/csp.js` |
| Alan adı / Pro bağlantısı / iletişim ayarı | `src/viewer/config.js` |
| Görünüm PDF / yazdır komutları | `src/ext/reviewprint.js` |
| WASM yapıştırıcılarındaki `new Function` kullanımının kaldırılması | `src/viewer/noeval.js` |
| Vite derleme hedefi | `vite.config.viewer.js` |

### Düzenleme neden yapılamaz (iki katman)

1. **Pakette yok.** `src/main.js` eklentileri `import.meta.glob('./ext/*.js', { eager: true })` ile yükler.
   Görüntüleyici derlemesi bu satırı, dosyayı değiştirmeden, 45 eklentiyi dışlayan olumsuz desenli bir glob'a çevirir
   (yapay zekâ ajanı, elektrik / aydınlatma / güneş hesapları, dizi / ötele / akıllı ölçü gibi çizim araçları, DWG ve
   3B dışa aktarma, otomatik kayıt…). Dışlama ölçütü testlidir (`tests/web-viewer.test.js`):
   - dışlanan modülün kaydettiği her komut inceleme modunda **yasaktır**; izinli (görüntüleme) komut taşıyan modül
     dışlanamaz;
   - dışlanan modül yalnız *düşürülebilir* kanca kaydeder (hesap sekmesi, rapor, dışa aktarma, DXF yazıcı, commit
     kancası…). Çizimin açılmasını ya da görünmesini etkileyen kanca (yükleme, varlık çizimi, tarama kurucu, 3B ekleri,
     dosya içe aktarıcı, katman paneli) taşıyan modül pakette kalır;
   - pakette kalan hiçbir modül dışlanan modülü içe aktarmaz; derleme sonunda paket yeniden taranır ve dışlanan bir
     modül pakete girmişse **derleme durur**.
   Sonuç: ana parça 5,19 MB → yaklaşık 3,9 MB (ham), PWA çekirdeği 10,0 MB → 8,3 MB.
2. **Çalışma anında kilitli.** Pakette kalan çekirdek düzenleyici (`src/editor.js`) ve görüntülemeye gereken
   eklentilerdeki düzenleme komutları kilitli inceleme moduyla engellenir: komut süzgeci (yasak ya da sınıflanmamış
   komut çalışmaz, "Ücretsiz görüntüleyicide bu komut yok" iletisi), belge düzeyinde commit / geri al / yinele
   koruması, kaydetme kısayolları ve düğmeleri, pafta "+" düğmesi. Moddan çıkış (Çık, `INCELE`, `VCREVIEW` → 0)
   reddedilir (`lockReview`, `src/ext/review.js`).

### PDF açma

Tam düzenleyicide PDF *içe aktarma*, içeriği geçerli çizime ekler (commit). Görüntüleyicide PDF *açma*dır: içerik
yeni boş bir çizime yüklenir; yalnız bu tek ekleme belge korumasından geçirilir (`runAsOpen`), çizim "kaydedilmemiş"
sayılmaz ve geri alma adımı oluşmaz. Seçenek penceresi (sayfa, katman kipi, süzgeç) aynıdır.

## Gizlilik ve güvenlik

- Ağ: sayfa yalnız kendi kaynağından dosya yükler. CSP `connect-src 'self' data: blob:`; yapay zekâ sağlayıcıları,
  eklenti depoları, CDN'ler, yerel ağ ve `ws:` yoktur. `eval` yok (`'wasm-unsafe-eval'` yalnız DWG okuyucu
  WebAssembly derlemesi için). Görüntüleyici kodunda `fetch`, `sendBeacon`, analitik kitaplığı yoktur (test denetler).
- Yerel saklama: tarayıcı son açılan dosya adlarını ve görünüm tercihlerini yalnız bu cihazda tutabilir. Otomatik kayıt
  (.sv$) eklentisi görüntüleyici paketinde yoktur. Çizim içeriğinin kopyası yalnız kullanıcı "son dosyalar" kopyasına
  açıkça izin verirse bu cihazda tutulur (varsayılan kapalı; `docs/features/pwa-dosya.md`).
- Gizlilik bildirimi (üst çubuk → *Gizlilik*): KVKK aydınlatma özeti; başvuru adresi `VITE_VIEWER_CONTACT`.
  Bildirim metni hukuki danışmanlık yerine geçmez; yayından önce veri sorumlusu bilgileriyle tamamlanmalıdır
  (plan §2 Türkiye yasal yükümlülükler).

### İşçiler ve `unsafe-eval`

Web işçileri CSP'yi sayfanın `<meta>` etiketinden değil, kendi HTTP yanıtlarının başlığından alır. DWG okuyucunun
(libredwg) ve kısıt çözücünün (planegcs) emscripten yapıştırıcısı `new Function` kullanır; başlıkla sunulan sıkı CSP'de
bu, hiçbir DWG / DXF'in açılmamasına yol açar. `'unsafe-eval'` eklemek yerine derleme bu üreteçleri aynı davranışlı
kapanışlara çevirir (`src/viewer/noeval.js`) ve çıktıda kod üretimi kalmışsa durur. Kütüphane sürümü yükseltilince
desenler tutmazsa test ve derleme hata verir. Bu yüzden siteyi yayına alırken başlıklarla birlikte deneyin:
yalnız `<meta>` ile (ör. `npm run preview:viewer`) yapılan deneme bu tür sorunları göstermez.

## Barındırma

Örnekler: [`docs/hosting/viewer/Caddyfile`](../hosting/viewer/Caddyfile),
[`docs/hosting/viewer/nginx.conf`](../hosting/viewer/nginx.conf). İkisi de `src/viewer/csp.js` ile birebir aynı
başlıkları gönderir (test sapmayı yakalar):

| Başlık | Değer / amaç |
|---|---|
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains` (2 yıl). HSTS preload listesine başvuru alan adı sahibinin kararıdır: bir kez listeye girince bütün alt alan adları yalnız HTTPS ile açılabilir |
| `Content-Security-Policy` | `<meta>` sürümüne ek olarak `frame-ancestors 'none'` (yalnız başlıkta geçerli; başka sitenin çerçevesine gömülmeyi engeller) |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `no-referrer` |
| `X-Frame-Options` | `DENY` (eski tarayıcılar için) |
| `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy` | `same-origin` |
| `Permissions-Policy` | kamera, mikrofon, konum, ödeme, USB, seri, HID, Bluetooth, konu reklamcılığı kapalı |

Önbellek: `assets/` altındaki adları hash'li dosyalar bir yıl ve `immutable`; `index.html`, `sw.js` ve
`manifest.webmanifest` her istekte yeniden doğrulanır (`no-cache`). Çevrimdışı önbellek (service worker) tam
düzenleyiciyle aynı katmanlı plandır (`docs/features/pwa.md`).

Özel alan adı: `goruntuleyici.voltcad.invalid` yer tutucusunu (derleme: `VITE_VIEWER_DOMAIN`; sunucu yapılandırması)
kendi alan adınızla değiştirin. Erişim günlüğünün saklama süresini yasal yükümlülüğünüze göre ayarlayın; günlükleri
analitik aracına aktarmayın.

## Bilinen sınırlamalar

- Çekirdek düzenleyici kodu (`src/editor.js`) uygulama kabuğunun parçası olduğu için pakettedir; çizim komutları
  çalışma anında reddedilir. Kabuğun ayrı bir salt görüntüleme sürümü bu birimin kapsamı dışındadır.
- Özellikler sekmesi değerleri gösterir; alanlar tıklanamaz (değişiklik zaten belge korumasına takılır).
- Görüntüleyicide yalnız DWG, DXF ve PDF açılır; `.vcad`, resim, CSV, LISP ve betik dosyaları reddedilir (dosya
  seçicide "Tüm dosyalar" seçilse, dosya paylaşılsa ya da son dosyalardan gelse de). Yüklenen uygulamanın (PWA) dosya
  ilişkilendirmesi de bu üç türdür; işletim sistemi paylaşım hedefi yalnız DWG / DXF alır.
- PNG / SVG dışa aktarma menüsü gizlidir (yalnız PDF ve yazdırma).

## Testler

`tests/web-viewer.test.js`: dışlama ölçütü (komut sınıfı, kanca türü, sistem değişkeni kullanımı), içe aktarma
grafiği, glob dönüşümü, derleme eklentisi (CSP, alan adı, paket ihlali, `index.html`), CSP darlığı, barındırma
örnekleriyle eşleşme, `viewer.html` kimlikleri ve dış kaynak / analitik yokluğu, yapılandırma doğrulaması, kilitli
inceleme modu, PDF açma geçişi, REVIEWPDF işi, dosya türü süzgeci, PWA bildirimi, kod üretimi yasakken gerçek
libredwg ile DWG açma. Komut sınıflandırması: `tests/review-mode.test.js`.
