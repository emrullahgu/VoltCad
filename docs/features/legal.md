# Yasal metinler ve çerez paneli (Ü6.8)

Ticari sürüm için gereken yasal metinlerin teknik altyapısı: ön bilgilendirme formu, mesafeli satış sözleşmesi, abonelik
ve hizmet koşulları, KVKK aydınlatma metni, açık rıza metni, çerez politikası ve künye. Metinler sürümlüdür; uygulama
içinde (masaüstü ve web) ve web görüntüleyicinin statik sayfalarında gösterilir. Kabul, okuma ve rıza kayıtları sürüm,
içerik özeti ve zamanla yalnız bu cihazda tutulur.

**Metinler TASLAKTIR — avukat onayı gerekli.** <!-- geliştirici -->Şablonlar `docs/legal/` klasöründedir; doldurma ve sürüm kuralı için
`docs/legal/README.md`.<!-- /geliştirici -->

## Komutlar

| Komut | Ne yapar |
|---|---|
| `YASAL` (`LEGAL`, `KUNYE`, `KVKK`) | Yasal metinler merkezi: metin listesi (sürüm, taslak / yürürlükte, sizin kaydınız), metni okuma, kopyasını HTML olarak kaydetme, açık rıza maddelerini açıp kapatma, kayıtları JSON olarak dışa aktarma ve silme |
| `CEREZ` (`ÇEREZ`, `COOKIES`) | Çerez paneli: kategori başına izin; zorunlu dışındakiler varsayılan kapalı |

**Yardım** menüsünde "Yasal metinler (KVKK, sözleşmeler, künye)…" ve "Çerez tercihleri…" öğeleri vardır. İki komut inceleme
modunda da çalışır (belgeye dokunmaz, ağa veri göndermez).

## Çerez şeridi

Web sürümünde ve web görüntüleyicide, çerez tercihi verilmemişse ekranın altında engellemeyen bir şerit çıkar. "Yalnız
zorunlu" ve "Tümünü kabul et" düğmeleri eşit görünümdedir; "Tercihler" paneli açar. Seçim çerez politikasının sürümüyle
kaydedilir; politika küçük ya da büyük sürüm değiştirirse yeniden sorulur. Masaüstünde şerit çıkmaz (yalnız zorunlu yerel
kayıt vardır); panel CEREZ komutuyla açılır.

VoltCAD bugün analitik ve pazarlama kaydı tutmaz. Bu kategoriler ileride eklenecek özellikler içindir: o özellikler
`cookieAllowed('analytics')` gibi denetimle izin olmadan çalışmamalıdır.

## Kabul ve rıza kuralları

- **Sözleşme** (ön bilgilendirme, mesafeli satış, abonelik koşulları): "okudum ve kabul ediyorum" kutusu.
- **Aydınlatma** (KVKK): "okudum" kutusu; kabul değil, rızayla birleştirilmez (KVKK md. 10).
- **Açık rıza**: her madde ayrı kutu, varsayılan kapalı, istediğiniz an YASAL komutundan geri alınır; geri alma da
  tarihiyle kaydedilir.
- **Cayma hakkı istisnası** (Mesafeli Sözleşmeler Yön. md. 15): ödeme ekranında ayrı ve zorunlu kutu.
- Hiçbir kutu önceden işaretli gelmez. Ödeme metinleri her siparişte, siparişe özel alanlarla yeniden gösterilir.
- Açık rıza maddesinin kendi metni kutunun hemen yanında gösterilir (hesap açma ve YASAL merkezi).
- Sipariş alanlarından biri (fiyat, KDV, taraf bilgisi …) eksikse onay istenmez; diyalog açılmaz.
- Arayüz Türkçe değilse çeviriyle birlikte bağlayıcı Türkçe aslı da diyalogdadır; kayda Türkçe metnin özeti de girer.
- Metin içindeki başka yasal metin bağlantıları aynı diyalogda açılır.
- Yama sürümü (yazım düzeltmesi) yeniden onay istemez; küçük / büyük sürüm değişince yeniden sorulur.

## Kayıtta ne var

Her kayıt metin kimliği, sürüm, içerik özeti (SHA-256), zaman, akış ve dil taşır. Ek kanıt alanları:

| Alan | Anlamı |
|---|---|
| `order` | Sipariş numarası (yalnız siparişe özel metinler ve cayma onayı) |
| `filledHash` | Gösterilen, sipariş alanları doldurulmuş metnin SHA-256 özeti. Sunucu aynı şablon ve siparişle (`fillOrder`) yeniden hesaplayıp karşılaştırabilir; farklı fiyat farklı özet verir |
| `trHash`, `trFilledHash` | Çeviri gösterildiyse bağlayıcı Türkçe metnin özetleri |

Cayma hakkı istisnası onayı `waiver` eylemiyle ayrıca kaydedilir: gösterilen ifade, ifadenin özeti (`textHash`), sözleşme
sürümü, sipariş numarası ve zaman. Dışa aktarılan JSON'da ve kanıtta (`withdrawalWaiver`) yer alır.

Yerel depolama kapalı ya da doluysa kayıt oturum boyunca bellekte tutulur, uyarı gösterilir ve sonuç `stored: false` döner;
kanıt yine tamdır. Zorunlu bir metin kanıta girmemişse sonuç `ok: false` olur.

## Diğer birimler için arayüz

`src/ext/legal.js` dışa açar:

| İşlev | Kullanan | Açıklama |
|---|---|---|
| `requireAcceptance('signup')` | Ü6.1 hesap açma | Abonelik koşulları + KVKK aydınlatma; isteğe bağlı rıza maddeleri. Dönüş `{ok, proof}` |
| `requireAcceptance('checkout', {order, live})` | Ü6.3 ödeme | Ödeme metinleri sipariş alanlarıyla, cayma istisnası kutusu. Eksik sipariş alanında `{ok:false, missingOrder}`; `live:true` iken hazır olmayan metinle (Türkçe asıl dahil) `{ok:false, notReady}`. `ids` zorunlu metinleri azaltamaz. Dönüş `{ok, waiver, proof, stored}` |
| `legalProof(ids)` | Ü6.1 / Ü6.3 | Sunucuya gidecek kanıt: kimlik, sürüm, özet, zaman, bağlam, sipariş no. Metin, ad ve adres içermez; çıkış kapısından (`egressSend`) gönderilir |
| `cookieAllowed(kategori)` | Ü6.6 web sitesi, gelecekteki analitik | `necessary` her zaman true; diğerleri yalnız güncel izinle. Eşzamanlıdır ve açılıştan itibaren doğrudur. `onCookieChange(fn)` değişikliği bildirir |
| `openLegalDoc(id)`, `openLegalCenter()`, `openCookiePanel()` | Hakkında penceresi, hesap sayfası | Diyaloglar |

Saf mantık `src/legal/model.js` içindedir (`checkoutGate`, `missingOrder`, `readiness`, `liveReadiness`, `acceptanceProof`, `createAcceptanceStore`,
`createCookieStore`); sunucu tarafı da aynı kuralları kullanabilir.

## Web görüntüleyici sayfaları

<!-- geliştirici -->`node tools/build-legal.mjs` her metin için `public/legal/<kimlik>.html` (Türkçe) ve `public/legal/en/<kimlik>.html`
(İngilizce) üretir.<!-- /geliştirici --> Sayfalar betiksizdir, sıkı CSP taşır (`default-src 'none'`), taslakken `noindex` ve sarı TASLAK şeridi
gösterir. Derlemede `dist/legal/` altına kopyalanır; web sitesi altbilgisi bu adreslere bağlanır. Ücretsiz web
görüntüleyicinin çıktısına (`dist-viewer/`) girmez: onun gizlilik ve Hakkında metinleri kendisinindir.

<!-- geliştirici -->

## Üretici

| Komut | Ne yapar |
|---|---|
| `node tools/build-legal.mjs` | `src/legal/texts.generated.js`, `src/legal/cookie-policy.generated.js` ve `public/legal/**` üretir |
| `node tools/build-legal.mjs --check` | Üretilen dosyalar güncel değilse çıkış 1 |
| `node tools/build-legal.mjs --release` | Taslak durum, doldurulmamış şirket bilgisi, açık `[AVUKAT: …]` kararı, kalmış TASLAK uyarısı ya da YYYY-AA-GG olmayan yürürlük tarihi varsa çıkış 1 (canlı ödeme kapısı) |

<!-- /geliştirici -->

## Güvenlik

Markdown dönüştürücü (`src/legal/markdown.js`) ham HTML'i kaçışlar; bağlantı yalnız `https:`, `mailto:` ve
`legal:<kimlik>` olabilir. Uygulama içinde dış bağlantılar gezinmez, metin ve adres olarak gösterilir (Electron pencere
kilidi). Sipariş alanları metne gömülmeden önce Markdown'a kaçışlanır.

## Sınırlar

- Metinlerin hukuki doğruluğu avukat onayına bağlıdır; `[AVUKAT: …]` işaretli yerler karar bekler.
- Hesap açma ve ödeme onayları sunucuda doğrulanıp saklanır (`server/src/legal.js`; çeviri dilinde gösterilen cayma ifadesi için
  `trTextHash`). İsteğe bağlı rızalar sunucuya gönderilmez.
- Diğer kayıtlar yalnız cihazdadır. Doldurulmuş metinler `GET /billing/orders/:no/documents` ile alınır; e-postayla
  teslim (kalıcı veri saklayıcısı) henüz yok.
- İngilizce dışındaki arayüz dillerinde İngilizce çeviri gösterilir; bağlayıcı metin Türkçedir.
