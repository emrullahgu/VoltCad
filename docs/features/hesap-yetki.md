# Hesap, abonelik ve yetki belirteci (Ü6.1, Ü6.2, Ü6.5, Ü6.7)

**Dosyalar:** istemci `src/license/plans.js` (kademe tablosu, sunucuyla ortak), `src/license/token.js` (Ed25519 JWS doğrulama),
`src/license/keys.js` (güven çapası, yapılandırma, kip), `src/license/manager.js` (lisans durumu, önbellek), `src/license/api.js`
(hesap sunucusu istemcisi), `src/license/pkce.js` (OAuth 2.1 + PKCE), `src/license/sync.js` (belirteç ve iptal listesi eşitleme), `src/license/features.js` (komut → özellik),
`src/license/notice.js` (Hakkında verisi), `src/ext/license.js` (arayüz, komut kapısı, PRO rozeti); ana süreç
`electron/ipc/license.cjs` (şifreli önbellek, cihaz kimliği, RFC 8252 loopback); sunucu `server/` (ayrı paket, bağımlılık yok,
ayrıntı `server/README.md`); kökte `NOTICE`. Testler: `tests/license-client.test.js`, `tests/license-ipc.test.js`, `tests/license-ui.test.js`,
`tests/license-r5-sunucu.test.js`, `server/tests/*.test.js` (`cd server && node --test tests/*.test.js`). <!-- geliştirici -->Yerel deneme ortamı tek
komuttur: `cd server && npm run dev:all`.<!-- /geliştirici -->

Plan: `docs/arastirma/2026-12-21-urunlesme-plani.md` §2.1–2.2, §6.2 madde 12, §8.1 Ü6.1/Ü6.2/Ü6.5/Ü6.7, §9 karar 1, 2, 12.

## İlke
- VoltCAD GPL-3 kalır. Abonelik; imzalı resmî sürüm, güncelleme, destek ve sunucu hizmetlerinin karşılığıdır.
- "Arayüz koruma" = hesap + sunucunun imzaladığı kısa ömürlü yetki belirteci + özellik bayrakları. Bayraklar dürüstlük
  düzeyindedir: kaynak koddan derleyen biri denetimi kaldırabilir ve bu kabul edilir. Asıl zorlama sunucudadır.
- Gizleme (obfuscation), "tersine mühendislik yasak" EULA maddesi, GPL haklarını geri alma YOKTUR.
- KVKK: hesap sunucusuna çizim verisi gitmez. Her istek çıkış kapısından geçer (rıza varsayılan kapalı, her gönderimde önizleme).

## Kipler
| Kip | Ne zaman | Davranış |
|---|---|---|
| `off` | Hesap sunucusu yapılandırılmamış (topluluk / kaynak koddan derleme) | Bütün özellikler açık, rozet yok |
| `honor` | `VITE_VOLTCAD_LICENSE_MODE=honor` ya da geliştirici sunucusu | Pro özelliğinde bilgi penceresi + "Yine de devam et" |
| `strict` | Resmî derleme (`VITE_VOLTCAD_ACCOUNT_URL` tanımlı, varsayılan) | Yetkisiz Pro özelliği açılmaz; giriş / deneme / uzatma önerilir |

Yapılandırma derleme ortamından gelir: `VITE_VOLTCAD_ACCOUNT_URL` (https kökeni), `VITE_VOLTCAD_ENT_KEYS` (JSON `[{kid, x}]`),
`VITE_VOLTCAD_LICENSE_MODE`. Geliştirici için `HESAPGELISTIRICI` komutu yalnız 127.0.0.1 / localhost sunucusu kaydeder; uzak
adres bu yolla ayarlanamaz. `PINNED_ENTITLEMENT_KEYS` boştur: üretim anahtar töreni yapılmadı.

## Kademeler ve özellikler (§2.2)
| Özellik | Standard | Pro | Team | Deneme | Eğitim |
|---|---|---|---|---|---|
| 2B çizim, DXF/DWG kayıt, PDF/PUBLISH, LISP/SCR, imzalı güncelleme, e-posta desteği, bulut (sınırlı) | ✓ | ✓ | ✓ | ✓ | ✓ |
| Elektrik hesap ve rapor modülleri, TEDAŞ şablonları, katalog/fiyat akışı, yapay zekâ kotası, öncelikli destek | | ✓ | ✓ | ✓ | ✓ |
| Ortak bulut alanı | | | ✓ | | |
| Koltuk yönetimi | | | yönetici | | |
| Koltuk başına cihaz | 2 | 3 | 3 | 2 | 2 |
| Çıktı filigranı | | | | | "Eğitim sürümü" |

Komut kapısı (`src/license/features.js`): yalnız ileri hesap komutları (ark parlaması, harmonik, yük akışı, motor kalkışı,
arıza simülasyonu, OG koruma, TCC, topraklama ağı, pano ısıl, bara kuvveti, aydınlatma hesap yüzeyi / UGR / rapor, GES verim ve
elektrik tasarımı, rapor kitabı) `elec.calc`; keşif maliyeti ve fiyat listesi `data.catalog`. Temel çizim, sembol, pano cetveli,
gerilim düşümü ve kablo kesiti kilitlenmez. Açma, kaydetme, dışa aktarma ve yazdırma hiçbir zaman kademe istemez (test:
`tests/license-r5-sunucu.test.js`). Kapı `editor.run`'ı sarar (inceleme modu ile aynı düzen); araç çubuğundaki eşleşen
`[data-cmd]` düğmelerine CSS ile "PRO" rozeti eklenir.

## Giriş (OAuth 2.1 + PKCE)
- **Masaüstü (RFC 8252):** ana süreç 127.0.0.1 üzerinde rastgele portta geçici dinleyici açar (yalnız `GET /callback`), sistem
  tarayıcısında hesap sunucusunun `/oauth/authorize` sayfası açılır. Açılacak adresin kökeni, yolu, `redirect_uri` ve
  `code_challenge_method=S256` denetlenir; başka adres açılmaz. Parola uygulamaya hiç girilmez: parola isteyen
  işlemler (hesap silme, e-posta değiştirme, MFA kapatma, yeni kurtarma kodları) sunucunun `/account/delete`, `/account/email` ve
  `/account/mfa` sayfalarındadır.
  Çıkış izni tarayıcı açılmadan sorulur; yetkilendirme kodu 5 dakika geçerlidir. Bekleme penceresi kapatılırsa (Esc) giriş iptal olur.
- **Web:** aynı sekmede yönlendirme; PKCE doğrulayıcısı `sessionStorage`'da, dönüşte kod adres çubuğundan hemen silinir.
- Tarayıcıda açık oturum varsa masaüstüne kod sessizce verilmez: kullanıcı "Bu hesapla devam et" ya da "Başka hesapla giriş"
  seçer (RFC 8252 §8.6). Loopback dinleyicisi yalnız beklenen `state` değerini kabul eder.
- `state` (CSRF) ve RFC 9207 `iss` denetlenir. Kod tek kullanımlık; yenileme belirteci her kullanımda döner, eskisi yeniden
  kullanılırsa sunucu bütün oturum ailesini kapatır. Yanıt ağda kaybolduysa aynı belirteç 2 dakika içinde bir kez yinelenebilir;
  böylece bağlantı kopması kullanıcıyı oturumdan atmaz.
- E-posta adresi `HESAP` → "Verilerim (KVKK)" → "E-posta adresini değiştir" ile değişir: yeni adrese giden bağlantı ve hesap
  parolası birlikte istenir, eski adres uyarılır, bütün oturumlar kapanır. Eski adresle yeni deneme açılamaz.
- Parola değişince, iki adımlı doğrulama kapatılınca ve hesap silinince sahibine e-posta gider. Parola sıfırlama giriş kilidini
  açar (iki adımlı doğrulama açıksa açmaz). Parola isteyen işlemlerdeki yanlış denemeler de kilide sayılır.

<!-- geliştirici -->

## Yetki belirteci
JWS compact, `alg: EdDSA` (RFC 8037), `typ: vc-ent+jwt`, `kid`. Talepler: `iss`, `aud` (`voltcad-desktop` | `voltcad-web`),
`sub`, `jti`, `iat`, `nbf`, `exp` (24 saat), `grace` (14 gün), `plan`, `features`, `limits`, `seat`, `trial`, `dev` (cihaz özeti).

İstemci doğrulaması (`verifyEntitlement`): imza `src/store/trust.js` doğrulayıcılarıyla (WebCrypto → @noble/ed25519 katı kip;
hiçbiri çalışmazsa ret), `alg` sabit, `typ` zorunlu, `jku/jwk/x5u/x5c/crit` varsa ret, anahtar yalnız sabitlenmiş kümeden,
küçük mertebeli anahtar kabul edilmez, `iss` / `aud` / cihaz eşleşmesi, iptal listesi, saat geri alma koruması (son görülen
zamandan 6 saatten fazla geri). Sonuç: `valid` → `offline` (exp geçti, grace sürüyor) → `expired`; ayrıca `revoked`, `device`,
`clock`, `invalid`.

Önbellek: masaüstünde belirteç + oturum tek JSON olarak Electron `safeStorage` (asenkron API) ile şifrelenir
(`<userData>/license-cache.json`); Linux'ta anahtarlık yoksa (`basic_text`) diske yazılmaz, yalnız oturumda tutulur. Linux'ta
kayıt yokken anahtarlık açılmaz. Eski sürümün korumasız yazdığı (`v10`) kayıt anahtarlık açılınca yeniden şifrelenir; açılmazsa
kayıt korunur ve pencerede korumasız olduğu yazılır. Web'de
yalnız sayfa belleği (sekme kapanınca yeniden giriş). Cihaz kimliği rastgele 32 bayttır; sunucuya yalnız SHA-256 özeti gider,
donanım bilgisi okunmaz.

Yenileme: belirteç kendiliğinden yenilenmez (her gönderimde çıkış kapısı önizlemesi açılacağı için). `HESAP → Yenile` ya da
`LICAUTOREFRESH=1` (açılışta, yalnız süresi dolmuşsa). Çevrimdışı sınırına 3 gün kala uyarı verilir.

Her yenilemede önce iptal listesi, sonra yeni belirteç istenir (iki önizleme). Sunucu cihazı tanımıyorsa (`device_inactive`)
eldeki belirteç hemen düşer; çevrimdışı cihaz iptali en geç 14 gün içinde görür.

Sınırların davranışı:
- Deneme belirteci denemenin bittiği anı aşmaz; ücretli abonelikte 14 günlük tolerans abonelik bitişinden sonra da sürer.
- İade ya da kademe düşüşünde sunucu eldeki belirteçleri iptal listesine ekler. İptal istemcide kalıcıdır (liste eskise de).
- Cihaz sınırı her belirteçte denetlenir. Fazla cihaz varsa en önce etkinleştirilenler belirteç alır.
- Sunucu başka VoltCAD hizmetleri için 10 dakikalık ayrı belirteç verir: `POST /v1/entitlements/service-token`
  (`{audience: 'voltcad-storage', device}`, `typ: vc-svc+jwt`). İstemcide `src/license/servicetoken.js` alır, imzasını, `typ`, `aud`,
  `iss` ve cihazını denetler, yalnız bellekte tutar ve süresi dolmadan yeniler. Bulut depoya yalnız bu belirteç gider.

<!-- /geliştirici -->

## Deneme
30 gün, kart istenmez, doğrulanmış e-posta, hesap başına bir kez; bir kez 14 gün uzatılır (deneme sürerken ya da bittikten
sonraki 30 gün içinde). Hesap silinip aynı e-postayla yeniden açılınca deneme tekrarlanamaz (aşağıda KVKK). Deneme bitince sunucu hizmetleri ve Pro rozetli özellikler kapanır; GPL istemci çalışmaya devam eder.

## Team
Ekip kurma (`EKIP`), Team aboneliğiyle en az 3 koltuk, davet (e-posta, 7 gün, rol üye/yönetici), kabul (`EKIPKATIL`, davet
edilen doğrulanmış e-postayla), davet iptali, rol değiştirme, çıkarma ve ayrılma (üyenin cihaz belirteçleri iptal listesine
girer), onaylı sahip devri. Ekip aboneliği erken biterse bütün üyelerin belirteçleri iptal edilir. Bekleyen
davetler koltuk sayar. Toplu fatura ödeme birimindedir (Ü6.3).

## KVKK
`HESAP → Verilerim (KVKK)`: kişisel veri dökümü (md. 11 b, JSON) ve hesap silme (md. 7; tarayıcıda parola + MFA ya da kurtarma kodu + onay). Silmede
hesap, cihazlar, oturumlar ve davetler silinir; denetim kaydında kimlik takma adla değişir (karma zinciri bozulmaz). Ticari ileti
onayı kayıtta ayrı ve varsayılan kapalıdır (6563 / İYS); aynı pencereden geri alınır ya da verilir. Kayıt sayfası aydınlatma
metni ve hizmet koşullarına bağlanır.

**Silmeden sonra kalan veri:** deneme kullanılmışsa e-posta adresinin anahtarlı özeti (HMAC-SHA-256; anahtar veri dosyasında
değildir) ve denemenin uzatılıp uzatılmadığı bilgisi 1 yıl saklanır, sonra kendiliğinden silinir. Amaç denemenin tekrarını
önlemek, dayanak KVKK md. 5/2-f (meşru menfaat). Aydınlatma metninde (0.2.0) yazılıdır; hukukçu onayı alınmadı.

Silme, bulut depodaki kişisel projeleri de siler (depo kapalıysa ulaşana kadar yinelenir) ve süren aboneliğin yenilenmesini
durdurur; iade kendiliğinden yapılmaz. Fatura, ödeme ve onaylı sipariş kayıtları yasal süre boyunca kalır.

**Yasal onay:** kayıt sayfasında hizmet koşulları ve KVKK aydınlatması ayrı kutulardır; sunucu sürüm ve özeti doğrulayıp kaydeder.
Metin değişince ya da kayıtta alınamadıysa uygulama girişten sonra ve deneme başlatırken sorar (`POST /v1/account/legal`).

## Hakkında (GPL)
`HAKKINDA`: sürüm, GPL-3.0-or-later bildirimi, sürüm etiketli kaynak bağlantısı (`…/tree/v<sürüm>`), marka notu ve üçüncü
taraf listesi. Kökteki `NOTICE` ve `LICENSE` masaüstü paketine `extraResources` olarak girer. <!-- geliştirici -->Liste ile `package.json`
bağımlılıkları test ile eşleştirilir.<!-- /geliştirici -->

## Komutlar
| Komut | Takma adlar | İnceleme modu |
|---|---|---|
| `HESAP` | `ACCOUNT`, `OTURUMAC`, `SIGNIN` | yasak (ağ) |
| `LISANS` | `LİSANS`, `LICENSE`, `ABONELIK`, `SUBSCRIPTION` | izinli |
| `HAKKINDA` | `ABOUT` | izinli |
| `EKIP` | `EKİP`, `TEAM`, `KOLTUK`, `SEATS` | yasak (ağ) |
| `EKIPKATIL` | `TEAMJOIN` | yasak (ağ) |
| `HESAPGELISTIRICI` | `ACCOUNTDEV` | yasak (ayar yazar) |

<!-- geliştirici -->

## Diğer birimler için
`src/ext-api.js` "Ü6: hesap-yetki" bloğu: `hasFeature(f)`, `requireFeature(f, {label})`, `proBadge(f)`, `licenseState()`,
`onLicenseChange(fn)`, `registerFeatureCommand(f, names)`. Ödeme birimi (Ü6.3) sunucuda `server/src/billing-bridge.js`
ile `applySubscription` ve `applyTeamSubscription` çağırır. Satın alma mantığı `src/license/purchase.js` içindedir; penceresi yoktur. `HESAP` penceresindeki "Aboneliği yönet" sunucunun
`/account/subscription` sayfasını açar. Eğitim filigranı için `licenseState().watermark === 'edu'` okunur (PDF tarafı bağlanmadı).

<!-- /geliştirici -->

## Sınırlar ve açık kararlar
- Üretim dağıtımı, alan adı, KMS, gerçek anahtar ve e-posta sağlayıcısı yok (plan §8.3). <!-- geliştirici -->Yapılacaklar: `server/DAGITIM.md`.<!-- /geliştirici -->
- Hız sınırı ve giriş kilidi sunucu belleğindedir, veri JSON dosyasındadır: her hizmetten tek süreç çalışır. Kilit, bir hesabın
  e-postasını bilen birinin o hesabı 15 dakikalığına giriş yapamaz duruma getirmesine izin verir (sıfırlama ile açılır).
- <!-- geliştirici -->Web sürümünde hesap sunucusu kökeni CSP `connect-src` listesinde olmadığı için çıkış kapısı isteği reddeder; web görüntüleyici
  ürünü (Ü6.6) dar CSP'ye bu kökeni eklemeli.<!-- /geliştirici -->
- Çıkış kapısı önizlemesi istek gövdesini gösterir: yenileme belirteci kullanıcının kendi ekranında görünür.
- Komut → özellik listesinin kesin hâli ürün kararıdır.
- Ed25519 plan gereği seçildi (mağaza güven zinciriyle aynı doğrulayıcı). Kuantum sonrası imzaya (ML-DSA) geçiş `kid` / `typ`
  ile yeni anahtar türü eklenerek yapılabilir; bugün uygulanmadı.
- E-posta değişikliği ödeme kuruluşundaki müşteri kaydını değiştirmez; eski siparişler ve faturalar eski adresle kalır.
