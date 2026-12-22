# Bulut proje deposu ve paylaşım (Ü6.9)

Ürünleşme planı Ü6.9: "Bulut proje deposu ve paylaşım (premium çekirdek değer)"
(bkz. `docs/arastirma/2026-12-21-urunlesme-plani.md` §2.2, §6.2 madde 12, §8.1).

**Ne verir.** Projelerinizi buluta kaydedersiniz, başka bilgisayardan açarsınız, eski sürümlere dönersiniz, ekibinizle
ortak klasörde çalışırsınız ve işverene süreli, isterseniz parolalı bir bağlantı gönderirsiniz.

**Gizlilik.** Çizim, proje adı ve klasör adı bilgisayarınızda şifrelenir. Sunucu yalnız şifreli veriyi görür; içeriği,
adları ve anahtarları göremez. Her istek gizlilik çıkış kapısından geçer: veri gönderme izni varsayılan olarak kapalıdır,
her gönderimden önce önizleme gösterilir ve yerel denetim kaydına yazılır (bkz. [privacy](privacy.md)).

## Komutlar

| Komut | Görev |
|---|---|
| `BULUTDEPO` (`CLOUDSTORE`, `BULUTAC`, `CLOUDOPEN`) | Bulut depo penceresi: klasörler, projeler, aç, sürümler, paylaş, yeniden adlandır, sil, ekip klasörü üyeleri |
| `BULUTKAYDET` (`CLOUDSAVE`) | Açık çizimi buluta kaydet. Çizim buluttan açıldıysa yeni sürüm olur; değilse klasör ve ad sorulur |
| `BULUTFARKLIKAYDET` (`CLOUDSAVEAS`) | Açık çizimi yeni bir bulut projesi olarak kaydet |
| `BULUTESITLE` (`CLOUDSYNC`) | Bağlı çizimi bulutla karşılaştır: yalnız yerelde değişiklik varsa gönder, yalnız bulutta yeni sürüm varsa al, ikisinde de varsa çakışma |
| `BULUTSURUM` (`CLOUDVERSIONS`) | Bağlı projenin sürüm geçmişi: sürümü kopya olarak aç ya da yeni son sürüm olarak geri yükle |
| `BULUTPAYLAS` (`CLOUDSHARE`) | Bağlı projeye paylaşım bağlantısı: süre (1–90 gün), parola, yalnız şu anki sürüm, en çok indirme |
| `BULUTBAGLANTI` (`CLOUDLINK`) | Paylaşım bağlantısını aç. Hesap gerekmez |
| `BULUTAYAR` (`CLOUDCONFIG`) | Depo sunucusu adresi ve paylaşım bağlantısı tabanı (web görüntüleyici adresi) |
| `BULUTKILITLE` (`CLOUDLOCK`) | Kasayı kilitle: anahtarlar bellekten silinir |
| `BULUTPAROLA` (`CLOUDPASSWORD`) | Kasa parolasını değiştir |
| `BULUTBELIRTEC` (`CLOUDTOKEN`) | Hesap girişi olmayan geliştirme sürümünde yetki belirtecini bu oturum için gir (yalnız bellekte) |

`BULUT` ve `REVCLOUD` revizyon bulutu komutu olarak kalır. "Araçlar ▾" menüsünde "Bulut depo…", "Dışa aktar ▾"
menüsünde "Buluta kaydet (şifreli)…" vardır.

## Kullanım

1. `BULUTAYAR` ile depo adresini girin (ör. `https://depo.ornek.com.tr`; yerel geliştirme için `http://127.0.0.1:8787`).
2. `BULUTDEPO`: ilk açılışta **bulut kasası** oluşturulur. Kasa parolası hesap parolanızdan ayrıdır ve sunucuya gitmez.
   **Parolayı unutursanız projeleriniz kurtarılamaz.** Kişisel "Projelerim" klasörü kendiliğinden açılır.
3. `BULUTKAYDET`: çizim şifrelenip gönderilir. Pencerede proje, sürüm numarası, boyut ve son kaydeden görünür.
4. Başka bilgisayarda aynı hesapla `BULUTDEPO` → kasa parolası → projeyi seçip "Aç".

Kasa açık kaldığı sürece anahtarlar yalnız bellekte durur. `BULUTKILITLE` ya da uygulamayı kapatmak onları siler.

### Çakışma: ikisini de sakla

Çizimi buluttan açtınız, siz çalışırken başkası (ya da siz başka bilgisayardan) yeni sürüm kaydetti. Kaydetmek
istediğinizde VoltCAD bunu fark eder ve hiçbir kopyayı ezmez:

- Sizin çiziminiz aynı klasöre "<ad> (çakışan kopya 2026-12-22 14.05)" adıyla yeni proje olarak kaydedilir.
- Bulut sürümü olduğu gibi kalır. İsterseniz hemen açılır.

Sunucu da aynı kuralı uygular: eski sürüm üzerine kayıt 409 yanıtıyla reddedilir (iki cihaz aynı anda kaydetse bile).

### Sürümler

Her kayıt yeni sürümdür. Son 50 sürüm saklanır (sunucu ayarı). Paylaşım bağlantısına sabitlenmiş sürümler silinmez.
"Geri yükle" eski sürümü yeni son sürüm olarak kaydeder; geçmiş silinmez.

### Paylaşım bağlantısı

Bağlantı `https://<görüntüleyici>/s/<kimlik>#v1.<anahtar>` biçimindedir. `#` sonrasındaki anahtar sunucuya hiç gönderilmez;
bağlantıyı alan kişi projeyi kendi cihazında çözer. Seçenekler:

- **Süre:** 1, 7, 30 ya da 90 gün. Süre dolunca sunucu içeriği vermez.
- **Parola:** anahtar paroladan da türetilir. Parolayı ayrı bir kanaldan (telefon, SMS) iletin.
- **Yalnız şu anki sürüm:** işaretlenmezse bağlantı her açılışta son sürümü gösterir.
- **En çok indirme:** sınır dolunca bağlantı kapanır.

Bağlantılar `BULUTDEPO` → "Paylaş" → "Mevcut bağlantılar…" penceresinden kaldırılır. Bağlantının kendisi yeniden
gösterilemez (anahtarı yalnız oluşturulurken sizdedir).

### Ekip klasörleri

Team aboneliğinde (belirteçte `team`) "Yeni ekip klasörü…" açılır. "Üyeler…" penceresinden aynı ekipteki kullanıcılar
eklenir (üyenin kasasını bir kez açmış olması gerekir). Roller: Sahip, Yönetici, Düzenleyici, İzleyici.
İzleyici okur ve indirir; kaydedemez ve paylaşamaz. Çıkarılan üye klasörü artık göremez. Çıkarılmadan önce indirdiği
kopyaları saklayabilir. Gizli bir proje için yeni klasör açıp projeyi oraya kaydedin.

### Abonelik bitince

Buluta kaydetmek abonelik ya da deneme ister (Standard, Pro, Team, Eğitim, deneme). Abonelik bitse de projelerinizi
okumaya, indirmeye ve silmeye devam edebilirsiniz (veri taşınabilirliği).

## Şifreleme

| Katman | Yöntem |
|---|---|
| Kasa parolası → anahtar | PBKDF2-HMAC-SHA512, 210 000 tur, 16 bayt rastgele tuz |
| Kullanıcı anahtar çifti | ECDH P-384; gizli anahtar kasa anahtarıyla AES-256-GCM şifreli (`encPriv`), açık anahtar sunucuda |
| Klasör anahtarı | 32 bayt rastgele; her üyeye geçici ECDH anahtarı + HKDF-SHA256 + AES-256-GCM ile sarılı |
| Proje anahtarı | 32 bayt rastgele; klasör anahtarıyla sarılı (AAD `dek:<proje>`) |
| İçerik | `.vcad` (gerekirse gzip) → AES-256-GCM zarfı `VCE1`; AAD zarf başlığı + `p:<proje>` (zarf başka projeye taşınırsa açılmaz) |
| Ad, not | Proje anahtarıyla AES-256-GCM (AAD `meta:<proje>`); klasör adı klasör anahtarıyla |
| Paylaşım | Bağlantıdaki 32 bayt gizli değer [+ PBKDF2(parola)] → HKDF → sarma anahtarı ve yetki dizgisi; sunucu yalnız SHA-256(yetki) saklar |

Her şifrelemede yeni 12 baytlık rastgele IV kullanılır. İndirilen şifreli verinin SHA-256 özeti sunucunun kayıtlı özetiyle
karşılaştırılır.

## Sunucu (server/storage)

Ayrı paket: `server/storage/` (kendi `package.json`, bağımlılık yok, `node --test test/*.test.js`). Ayrıntı:
`server/storage/README.md`.

- Nesne deposu: S3 uyumlu (AWS S3, MinIO, Cloudflare R2; AWS SigV4 imzası bağımlılıksız) ya da geliştirme için yerel dosya sistemi.
- Üst veri: tek süreç için JSON dosyası (atomik yazma); çok örnekli kurulumda veritabanı bağdaştırıcısı gerekir.
- Yetki: hesap servisinin Ed25519 ile imzaladığı yetki belirteci (Ü6.2). `alg` sabit `EdDSA`, `kid` ile anahtar döndürme,
  `aud` = `voltcad-storage`. Hesap servisi kendi doğrulayıcısını `{verify(token)}` arayüzüyle verebilir.
- Hız sınırı, CORS izin listesi, güvenlik başlıkları, kota (plan başına), sürüm budama, denetim kaydı (içerik yok).
- Gizli değerler (S3 anahtarı) yalnız ortam değişkenlerinden okunur.

## Dosyalar

| Dosya | Görev |
|---|---|
| `src/cloud/format.js` | base64url, kimlik, çerçeve (`VCF1`), paylaşım bağlantısı biçimi |
| `src/cloud/crypto.js` | WebCrypto ile anahtar hiyerarşisi, zarf, paylaşım anahtarları |
| `src/cloud/client.js` | HTTP API istemcisi; ağa yalnız enjekte edilen `send` (uygulamada `egressSend`) ile çıkar |
| `src/cloud/session.js` | Kasa, klasör / proje anahtarları, kaydet / aç / sürüm / paylaş; `openShareLink` |
| `src/cloud/sync.js` | Kaydetme ve eşitleme kararları, çakışan kopya adı, bağ doğrulama |
| `src/ext/cloud.js` | Arayüz: komutlar, diyaloglar, çıkış kapısı hedefi, `.vcad` bağ kancası |
| `src/ext-api.js` (`Ü6.9: bulut-depo` bloğu) | `setCloudTokenProvider`, `cloudToken` |
| `server/storage/src/*` | Depo sunucusu: `auth.js`, `service.js`, `http.js`, `blobstore.js`, `s3.js`, `meta.js`, `config.js` |
| `tests/cloud-*.test.js`, `server/storage/test/*` | Testler (istemci ↔ sunucu uçtan uca, ağ açmadan) |

## Bağlantı noktaları

- **Hesap / yetki modülü (Ü6.1/Ü6.2):** `setCloudTokenProvider(async () => belirteç)` çağırır. Sağlayıcı yoksa kullanıcıdan
  giriş istenir (geliştirmede `BULUTBELIRTEC`).
- **Web görüntüleyici (Ü6.6):** `/s/<kimlik>#…` yolunu karşılayıp `openShareLink(client, location.href)` ile açabilir. Web
  derlemesinde depo kökeni CSP `connect-src` listesine eklenmelidir.
- **Kayıt komutları (Ü1.3 / Ü2.5):** `SAVE` / `SAVEAS` akışına "Buluta kaydet" seçeneği `BULUTKAYDET` komutuyla bağlanabilir.

## Sınırlar

- Ekip üyesi çıkarılınca klasör ve proje anahtarları yenilenmez; çıkarılan üye önceden indirdiği kopyaları saklayabilir.
- Kasa parolası kurtarma (kurtarma anahtarı) yoktur.
- Her istek çıkış kapısı önizlemesinden geçtiği için otomatik arka plan eşitlemesi yoktur; eşitleme `BULUTESITLE` ile elle yapılır.
- Çok örnekli sunucu için üst veri veritabanı bağdaştırıcısı ve paylaşılan hız sınırlayıcı yazılmadı.
- Kuantum sonrası (ML-KEM) anahtar değişimi yok: WebCrypto'da henüz yaygın değil; ECDH P-384 kullanılıyor.
