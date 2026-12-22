# Yasal metinler ve çerez paneli (Ü6.8)

Ticari sürüm için gereken yasal metinlerin teknik altyapısı: ön bilgilendirme formu, mesafeli satış sözleşmesi, abonelik
ve hizmet koşulları, KVKK aydınlatma metni, açık rıza metni, çerez politikası ve künye. Metinler sürümlüdür; uygulama
içinde (masaüstü ve web) ve web görüntüleyicinin statik sayfalarında gösterilir. Kabul, okuma ve rıza kayıtları sürüm,
içerik özeti ve zamanla yalnız bu cihazda tutulur.

**Metinler TASLAKTIR — avukat onayı gerekli.** Şablonlar `docs/legal/` klasöründedir; doldurma ve sürüm kuralı için
`docs/legal/README.md`.

## Komutlar

| Komut | Ne yapar |
|---|---|
| `YASAL` (`LEGAL`, `KUNYE`, `KVKK`) | Yasal metinler merkezi: metin listesi (sürüm, taslak / yürürlükte, sizin kaydınız), metni okuma, kopyasını HTML olarak kaydetme, açık rıza maddelerini açıp kapatma, kayıtları JSON olarak dışa aktarma ve silme |
| `CEREZ` (`ÇEREZ`, `COOKIES`) | Çerez paneli: kategori başına izin; zorunlu dışındakiler varsayılan kapalı |

Araçlar menüsünde "Yasal metinler (KVKK, sözleşmeler, künye)…" ve "Çerez tercihleri…" öğeleri vardır. İki komut inceleme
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
- Yama sürümü (yazım düzeltmesi) yeniden onay istemez; küçük / büyük sürüm değişince yeniden sorulur.

## Diğer birimler için arayüz

`src/ext/legal.js` dışa açar:

| İşlev | Kullanan | Açıklama |
|---|---|---|
| `requireAcceptance('signup')` | Ü6.1 hesap açma | Abonelik koşulları + KVKK aydınlatma; isteğe bağlı rıza maddeleri. Dönüş `{ok, proof}` |
| `requireAcceptance('checkout', {order, live})` | Ü6.3 ödeme | Ödeme metinleri sipariş alanlarıyla, cayma istisnası kutusu. `live:true` iken taslak metinle reddeder. Dönüş `{ok, waiver, proof}` |
| `legalProof(ids)` | Ü6.1 / Ü6.3 | Sunucuya gidecek kanıt: kimlik, sürüm, özet, zaman, bağlam. Metin ve kişisel veri içermez; çıkış kapısından (`egressSend`) gönderilir |
| `cookieAllowed(kategori)` | Ü6.6 web sitesi, gelecekteki analitik | `necessary` her zaman true; diğerleri yalnız güncel izinle |
| `openLegalDoc(id)`, `openLegalCenter()`, `openCookiePanel()` | Hakkında penceresi, hesap sayfası | Diyaloglar |

Saf mantık `src/legal/model.js` içindedir (`checkoutGate`, `readiness`, `acceptanceProof`, `createAcceptanceStore`,
`createCookieStore`); sunucu tarafı da aynı kuralları kullanabilir.

## Web görüntüleyici sayfaları

`node tools/build-legal.mjs` her metin için `public/legal/<kimlik>.html` (Türkçe) ve `public/legal/en/<kimlik>.html`
(İngilizce) üretir. Sayfalar betiksizdir, sıkı CSP taşır (`default-src 'none'`), taslakken `noindex` ve sarı TASLAK şeridi
gösterir. Derlemede `dist/legal/` altına kopyalanır; web görüntüleyici ve web sitesi altbilgisi bu adreslere bağlanır.

## Üretici

| Komut | Ne yapar |
|---|---|
| `node tools/build-legal.mjs` | `src/legal/texts.generated.js` ve `public/legal/**` üretir |
| `node tools/build-legal.mjs --check` | Üretilen dosyalar güncel değilse çıkış 1 |
| `node tools/build-legal.mjs --release` | Taslak durum ya da doldurulmamış şirket bilgisi varsa çıkış 1 (canlı ödeme kapısı) |

## Güvenlik

Markdown dönüştürücü (`src/legal/markdown.js`) ham HTML'i kaçışlar; bağlantı yalnız `https:`, `mailto:` ve
`legal:<kimlik>` olabilir. Uygulama içinde dış bağlantılar gezinmez, metin ve adres olarak gösterilir (Electron pencere
kilidi). Sipariş alanları metne gömülmeden önce Markdown'a kaçışlanır.

## Sınırlar

- Metinlerin hukuki doğruluğu avukat onayına bağlıdır; `[AVUKAT: …]` işaretli yerler karar bekler.
- Kayıtlar yalnız cihazdadır. Sunucuda saklama ve e-posta ile PDF teslimi (kalıcı veri saklayıcısı) ödeme ve hesap
  birimlerinin işidir.
- İngilizce dışındaki arayüz dillerinde İngilizce çeviri gösterilir; bağlayıcı metin Türkçedir.
