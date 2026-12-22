# VoltCAD hesap ve yetki sunucusu (Ü6.1, Ü6.2, Ü6.5, Ü6.7)

Plan: `docs/arastirma/2026-12-21-urunlesme-plani.md` §2, §6.2 madde 12. İstemci: `src/license/*`, `src/ext/license.js`.
Ayrıntılı belge: `docs/features/hesap-yetki.md`.

**Durum:** geliştirme ve test. Üretim dağıtımı, gerçek anahtar, alan adı ve e-posta hizmeti YOK.

## Neler var

| Konu | Uygulama |
|---|---|
| Giriş | OAuth 2.1 yetkilendirme kodu + PKCE (yalnız S256), OpenID Connect (id_token EdDSA). Masaüstü RFC 8252 loopback (`http://127.0.0.1:{port}/callback`), web tam eşleşen yönlendirme. RFC 9207 `iss` yanıt parametresi. |
| Belirteçler | Erişim belirteci opak (15 dk, sunucuda yalnız özeti). Yenileme belirteci her kullanımda döner; eskisi yeniden kullanılırsa aile iptal (RFC 9700). Kod ikinci kez kullanılırsa o koddan çıkan belirteçler iptal. RFC 7009 iptal uç noktası. |
| Parola | Argon2id (Node ≥ 24.7 `crypto.argon2`, m=19 MiB, t=2, p=1), yoksa scrypt (N=2^17, r=8, p=1). Eski parametreli özet girişte yenilenir. |
| MFA | TOTP (RFC 6238), sır depoda AES-256-GCM ile şifreli (`VOLTCAD_DATA_KEY`), tekrar koruması, 10 tek kullanımlık kurtarma kodu (özetle saklanır). Kapatma, kod yenileme ve hesap silmede kurtarma kodu da kabul edilir. |
| Kötüye kullanım | IP (IPv6'da /64) / hesap / istemci başına jeton kovası; 15 dk içinde 10 hatalı girişte 15 dk kilit; hesap var/yok bilgisi sızdırılmaz. |
| E-posta | Doğrulama (24 saat; bağlantı o kaydın parolasıyla birlikte geçer, doğrulanmadan oturum açılmaz, doğrulanmayan hesap 7 günde silinir), parola sıfırlama (1 saat), ekip daveti (7 gün). Belirteçler yalnız özetle saklanır. Gönderici arayüzü: `createOutboxMailer` (yalnız geliştirme; dış hizmete gitmez) ya da `VOLTCAD_MAILER_MODULE`. |
| Denetim kaydı | Yalnız eklenir, karma zinciri; gizli alanlar yazılmaz; IP /24 (IPv6 /48) kısaltılır; hesap silinince takma ad (zincir bozulmaz). |
| KVKK | `GET /v1/account/export` (md. 11 b), `POST /v1/account/delete` (md. 7), ticari ileti onayı ayrı ve varsayılan kapalı. |
| Yetki belirteci | JWS compact, `alg: EdDSA`, `typ: vc-ent+jwt`, `kid`; 24 saat çevrimiçi ömür, 14 gün çevrimdışı tolerans (`grace`), cihaz özeti (`dev`), plan, özellikler, sınırlar. |
| Hizmet belirteci | `POST /v1/entitlements/service-token {audience, device}`: 10 dakika, `typ: vc-svc+jwt`, `aud: voltcad-storage`, talepler `plan, features, limits, team {id, role}, dev`. |
| Cihaz | Koltuk başına etkin cihaz sınırı (Standard 2, Pro 3, Team 3, Deneme 2, Eğitim 2). Cihaz kaldırılınca belirteçleri iptal listesine girer. |
| İptal listesi | `GET /v1/revocations`: imzalı (`typ: vc-revoc+jwt`), yalnız rastgele `jti` değerleri, 24 saat geçerli. |
| Deneme | 30 gün, bir kez 14 gün uzatma, kart yok, doğrulanmış e-posta. Hesap silinince e-postanın HMAC özeti ve kullanım bilgisi 1 yıl kalır; silip yeniden açarak tekrarlanamaz. |
| Abonelik bitişi | `until` milisaniye cinsinden pozitif sayı olmalı; eksik, 0 ya da dizgi `invalid_until` (400). Geçmiş zaman = bitmiş. Kademesi düşen kullanıcı ve ekip üyelerinin belirteçleri iptal edilir. |
| Team | Ekip kurma, koltuk aboneliği (en az 3), davet / kabul / iptal, rol (owner/admin/member), sahip devri, çıkarma (cihaz belirteçleri iptal). |

## Uç noktalar

OIDC: `/.well-known/openid-configuration`, `/.well-known/jwks.json`, `/.well-known/security.txt` (RFC 9116),
`GET /oauth/authorize`, `POST /oauth/login`, `POST /oauth/token`, `POST /oauth/revoke`, `GET /oauth/userinfo`.

Hesap: `POST /v1/accounts`, `/v1/accounts/verify`, `/v1/accounts/verify/resend`, `/v1/accounts/password/forgot`,
`/v1/accounts/password/reset`, `GET /v1/me`, `POST /v1/mfa/totp/{enroll,confirm,disable,recovery}`, `GET /v1/account/export`,
`POST /v1/account/delete`, `POST /v1/account/consents/marketing`.

Tarayıcı sayfaları: `/signup`, `/verify`, `/forgot`, `/reset`, `/invite`, `/account/mfa` (kapatma, yeni kurtarma kodları), `/account/delete`.

Yetki: `POST /v1/entitlements/activate`, `POST /v1/entitlements/refresh`, `POST /v1/entitlements/service-token`, `GET /v1/devices`, `DELETE /v1/devices/:id`,
`GET /v1/revocations`, `POST /v1/trial/start`, `POST /v1/trial/extend`.

Ekip: `POST /v1/teams`, `GET /v1/teams/:id`, `POST /v1/teams/:id/invites`, `DELETE /v1/teams/:id/invites/:inviteId`,
`POST /v1/teams/invites/accept`, `PATCH|DELETE /v1/teams/:id/members/:userId`.

Yönetici (yalnız `VOLTCAD_ADMIN_TOKEN` tanımlıysa): `POST /v1/admin/subscriptions`, `POST /v1/admin/teams/:id/subscription`,
`GET /v1/admin/audit/verify`. Ödeme birimi (Ü6.3) geldiğinde webhook'u `entitlements.applySubscription` ve
`teams.applyTeamSubscription` işlevlerini çağırır.

## Çalıştırma (yalnız geliştirme)

```sh
cd server
VOLTCAD_DEV=1 node src/main.js          # geçici anahtar, yalnız 127.0.0.1:8787; e-postalar bağlantısıyla konsola yazılır
node --test tests/*.test.js             # dış hizmet yok
node tools/genkey.mjs ent-2027-01       # anahtar üretimi (özel anahtarı KMS'e koyun)
```

Ortam değişkenleri: `VOLTCAD_ISSUER`, `VOLTCAD_ENT_KEYS`, `VOLTCAD_WEB_ORIGINS`, `VOLTCAD_WEB_REDIRECTS`, `VOLTCAD_ADMIN_TOKEN`,
`VOLTCAD_DATA_FILE`, `VOLTCAD_DATA_KEY` (base64url 32 bayt; `VOLTCAD_DATA_FILE` varken zorunlu), `VOLTCAD_PORT`, `VOLTCAD_TRUST_PROXY`, `VOLTCAD_SECURITY_CONTACT`. Gizli değerler yalnız ortamdan gelir.

`VOLTCAD_DEV=1` dışında şunlar yoksa sunucu açılmaz (`src/config.js`): `VOLTCAD_ISSUER` (https), `VOLTCAD_ENT_KEYS`,
`VOLTCAD_PRIVACY_URL` (KVKK aydınlatma metni), `VOLTCAD_TERMS_URL` (hizmet koşulları) ve `VOLTCAD_MAILER_MODULE`
(`export function createMailer(env)` → `{ async send({to, kind, subject, text}) }`).

`VOLTCAD_TRUST_PROXY=1` yalnız **tek** ters vekil arkasında açılır: istemci IP'si `X-Forwarded-For`'un son (vekilin eklediği)
adresidir. `VOLTCAD_DATA_KEY` üretimi: `node -e "console.log(crypto.randomBytes(32).toString('base64url'))"`. Anahtar
kaybolursa kullanıcılar iki adımlı doğrulamayı kurtarma koduyla geçemez (sır açılamaz); anahtarı kasada yedekleyin.

## Anahtar döndürme

1. Yeni anahtarı `retiring` olarak ekleyin: JWKS'te yayımlanır, imzalamaz.
2. Genel anahtarı istemciye (`src/license/keys.js` `PINNED_ENTITLEMENT_KEYS`) ekleyen sürümü yayımlayın.
3. Yeni anahtarı `active`, eskisini `retiring` yapın.
4. 14 gün (çevrimdışı tolerans) + 1 gün sonra eskisini `retired` yapın ve istemciden çıkarın.

KMS: `createKmsKey({kid, x, status, sign: async (bytes) => imza})` — özel anahtar süreçte hiç durmaz.

## Bağımlılık

Yok (yalnız Node yerleşik modülleri). Üretimde veritabanı ve e-posta sağlayıcısı aynı arayüzle bağlanır.
