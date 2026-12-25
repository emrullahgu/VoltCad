# Dağıtım denetim listesi

Üretim dağıtımı henüz yapılmadı ve canlı ödeme kodda kapalıdır (`BILLING_MODE` yalnız `sandbox`). Bu liste sırayla
işaretlenir; "Engel" bölümü bitmeden müşteri kabul edilmez. Değişkenlerin tam listesi: `README.md`, `storage/README.md`.

## 1. Engel: karar ve kod işi

- [ ] Şirket, alan adları (hesap, depo, paylaşım) ve satıcı sözleşmeleri var.
- [ ] Yasal metinler avukat onaylı; `[AVUKAT]` ve `[MALİ MÜŞAVİR]` işareti kalmadı. Sunucu `VOLTCAD_LEGAL_DRAFT` olmadan açılıyor.
- [ ] iyzico ve Paddle akışları gerçek sandbox hesabıyla denendi (README "Doğrulanmadı" listesi). Bu yapılmadan imza ve istek
      biçimleri yalnız belgeye göre yazılmış sayılır.
- [ ] Canlı ödeme için ayrı kod değişikliği yazıldı ve incelendi.
- [ ] `src/main.js` içine e-Arşiv entegratörü (`invoiceProvider`) ve `billingProfile` bağlandı. Bugün bağlı değil: TL satışının
      belgesi `pending_provider` durumunda bekler.
- [ ] E-posta gönderici modülü yazıldı (`VOLTCAD_MAILER_MODULE`). SPF, DKIM ve DMARC kayıtları doğrulandı.
- [ ] İmza anahtarı KMS'te üretildi; genel anahtar istemcide `PINNED_ENTITLEMENT_KEYS` içinde ve o sürüm yayımlandı.

## 2. Sunucu

- [ ] Node ≥ 24.7 (Argon2id; daha eskide scrypt kullanılır). Hizmetler ayrı, yetkisiz kullanıcılarla çalışıyor.
- [ ] Her hizmetten **tek süreç**. JSON depo, hız sınırı ve giriş kilidi süreç belleğindedir; ikinci örnek veri kaybettirir. Çok
      örnek için önce veritabanı bağdaştırıcısı ve ortak sınırlayıcı yazılmalı.
- [ ] Veri dizini yerel diskte (ağ paylaşımı ya da eşitlenen klasör değil), 0700, şifreli birimde.
- [ ] Servis yöneticisi durdururken SIGTERM gönderiyor ve en az 15 saniye bekliyor; düşerse yeniden başlatıyor.
- [ ] Sunucu saati NTP ile eşitleniyor (belirteç, TOTP ve bildirim yaşı buna bağlıdır).

## 3. Ağ

- [ ] TLS'i ters vekil sonlandırıyor (TLS 1.2+); hizmetler 127.0.0.1'i dinliyor, portları dışarı kapalı.
- [ ] `VOLTCAD_TRUST_PROXY=1` yalnız tam **bir** vekil varsa; `STORAGE_TRUST_PROXY` vekil sayısı. Yanlış değer hız sınırını deler.
- [ ] Vekil `/billing/webhooks/*` gövdesini değiştirmiyor (imza ham gövdeyle doğrulanır) ve `X-Forwarded-For` ekliyor.
- [ ] Vekil günlüğü sorgu dizgisini yazmıyor: `/verify`, `/reset` ve `/account/email/confirm` bağlantıları tek kullanımlık belirteç taşır.
- [ ] Depoda `STORAGE_HSTS=1`; CORS kökenleri yalnız kendi web adresleri.

## 4. Gizli değerler

- [ ] Hepsi sır kasasından ortama veriliyor; depoda, imajda ve birim dosyasında düz metin yok:
      `VOLTCAD_ENT_KEYS`, `VOLTCAD_DATA_KEY`, `VOLTCAD_ADMIN_TOKEN`, `VOLTCAD_STORAGE_SERVICE_TOKEN` (= `STORAGE_SERVICE_TOKEN`),
      `PADDLE_*`, `IYZICO_*`, S3 anahtarları.
- [ ] Depo hizmetine yalnız **genel** anahtar verildi (`/.well-known/jwks.json`).
- [ ] `VOLTCAD_DATA_KEY` ayrıca yedekli. Kaybolursa kullanıcıların iki adımlı doğrulaması açılamaz.
- [ ] `VOLTCAD_DEV`, `BILLING_DEV_AUTH`, `VOLTCAD_LEGAL_DRAFT` üretimde tanımlı değil.
- [ ] Yönetici uçları (`/v1/admin/*`, iade) yalnız iç ağdan ya da VPN'den; vekilde dışarıya kapalı.

## 5. İlk açılış denemesi

- [ ] `GET /healthz` → `{"ok":true}` ve depoda `GET /v1/health` → 200.
- [ ] Kayıt → doğrulama e-postası → masaüstünden giriş → deneme → `HESAP` penceresinde kademe.
- [ ] Buluta kaydet → başka bilgisayarda aç → paylaşım bağlantısı → bağlantıyı kaldır.
- [ ] Sandbox satın alma → sözleşme ve makbuz e-postası → `/account/subscription` sayfasında iptal → iptal teyidi.
- [ ] Verilerimi indir → hesabı sil → depoda proje kalmadı.
- [ ] Hizmeti durdur ve başlat: oturum ve kayıtlar yerinde, `GET /v1/admin/audit/verify` başarılı.

## 6. İzleme ve yedek

- [ ] `/healthz` ve `/v1/health` dışarıdan izleniyor; 5xx oranı ve disk doluluğu için uyarı var.
- [ ] Hesap denetim kaydında `billing.notice_stuck` (e-posta gitmiyor) ve `oauth.refresh_reuse`; ödeme deposunun kendi denetim
      kaydında `duplicate_subscription`, `payment_after_cancel`, `chargeback`, `chargeback_rejected`, `provider_cancel_failed`, `cancel_refund_failed`,
      `refund_rejected`, `invoice_deadline_near` ve sonucu `unknown` kalan iade için uyarı. Hazır uyarı aracı yok; kayıtlar veri dosyalarından okunur.
- [ ] Günlükte `[depo] yazılamadı` uyarısı: sunucu çalışmayı sürdürür ama değişiklik henüz diskte değildir.
- [ ] Hesap, ödeme ve depo verisi birlikte, şifreli ve günlük yedekleniyor; geri yükleme en az bir kez denendi.
- [ ] Yedek saklama süresi aydınlatma metnindekiyle aynı (silinen hesap yedekten de o sürede düşer).

## 7. Güncelleme ve geri dönüş

- [ ] Önce yedek, sonra durdur, yeni sürümü koy, başlat, bölüm 5'in ilk satırı.
- [ ] Önceki sürüm geri konabilir durumda; veri biçimi değiştiyse yedek de geri yüklenir.
- [ ] Anahtar döndürme sırası biliniyor (README "Anahtar döndürme"). Sızan anahtar: yeni anahtar `active`, eskisi hemen `retired`;
      çevrimdışı kullanıcılar yeniden giriş ister.
