# VoltCAD bulut proje deposu (server/storage)

Ü6.9 sunucusu: uçtan uca şifreli proje saklama, sürümleme, paylaşım bağlantıları, ekip klasörleri.
Kullanıcı belgesi: `docs/features/cloud.md`. Lisans: GPL-3.0-or-later. Bağımlılık yok (Node 20+).

Sunucu **yalnız şifreli veri** saklar: içerik zarfları, şifreli adlar, sarılmış anahtarlar, paylaşım yetki özetleri.

## Çalıştırma (yerel geliştirme)

```sh
cd server/storage
node bin/dev-token.mjs --sub gelistirici --plan pro      # yerel imza anahtarı + 1 saatlik deneme belirteci yazdırır
STORAGE_TOKEN_ISSUER=voltcad-dev STORAGE_TOKEN_KEYS='{"dev-…":"…"}' node bin/server.mjs   # 127.0.0.1:8788, veri ./data
npm test                                                  # node --test test/*.test.js (dış hizmet yok)
```

VoltCAD'de: `BULUTAYAR` → `http://127.0.0.1:8788`, `BULUTBELIRTEC` → yazdırılan belirteç, `BULUTDEPO`.

`dev-token.mjs` yalnız geliştirme içindir; gerçek belirteci hesap servisi (Ü6.1/Ü6.2) imzalar.

## Ortam değişkenleri

| Değişken | Varsayılan | Açıklama |
|---|---|---|
| `STORAGE_PORT`, `STORAGE_HOST` | 8788, 127.0.0.1 | Dinleme (üretimde TLS sonlandıran ters vekil arkasında) |
| `STORAGE_DATA_DIR` | `./data` | Üst veri `meta.json` ve `fs` nesne deposu |
| `STORAGE_BACKEND` | `fs` | `fs` ya da `s3` |
| `STORAGE_S3_ENDPOINT`, `_REGION`, `_BUCKET`, `_PREFIX` | | S3 uyumlu depo (yol biçimi adresleme) |
| `STORAGE_S3_ACCESS_KEY_ID`, `STORAGE_S3_SECRET_ACCESS_KEY`, `STORAGE_S3_SESSION_TOKEN` | | Gizli: yalnız ortamdan; günlüğe yazılmaz |
| `STORAGE_TOKEN_KEYS` | | Hesap servisinin açık anahtarları: `/.well-known/jwks.json` çıktısı, `[{kid, x}]` ya da `{"kid": "<base64url>"}`. Anahtar döndürmede birden çok kid. Özel anahtar (`d`) içeren girdi reddedilir |
| `STORAGE_TOKEN_ISSUER` | (zorunlu) | Beklenen `iss`: hesap servisinin `VOLTCAD_ISSUER` değeri |
| `STORAGE_TOKEN_AUDIENCE` | `voltcad-storage` | Kabul edilen `aud` listesi (virgülle; biri yeter) |
| `STORAGE_SERVICE_TOKEN` | (kapalı) | Gizli, en az 32 karakter: hesap servisinin silme / ekipten çıkarma çağrıları |
| `STORAGE_CORS_ORIGINS` | | Virgülle ayrılmış web kökenleri |
| `STORAGE_HSTS` | 0 | `1`: HSTS başlığı |
| `STORAGE_TRUST_PROXY` | 0 | Güvenilen ters vekil SAYISI. İstemci adresi `X-Forwarded-For`'un sağdan bu sıradaki girdisidir; soldaki girdileri istemci uydurabilir |
| `STORAGE_MAX_BLOB_MB`, `STORAGE_MAX_VERSIONS`, `STORAGE_MAX_SHARE_DAYS` | 200, 50, 90 | Sınırlar |
| `STORAGE_MAX_INFLIGHT_MB` | 512 | Aynı anda bellekteki yükleme gövdelerinin toplamı (aşılırsa 503) |
| `STORAGE_TOMBSTONE_DAYS` | 90 | Silinen projenin kimlik kaydının saklanma süresi |

## Hizmet belirteci sözleşmesi (hesap servisi ile)

Kompakt JWS: `base64url(başlık).base64url(yük).base64url(imza)`.

Bu, hesap servisinin **depoya özel** verdiği 10 dakikalık belirteçtir (`POST /v1/entitlements/service-token`,
`server/src/entitlements.js serviceToken()`). İstemcinin 24 saatlik genel yetki belirteci (`vc-ent+jwt`), erişim ve yenileme
belirteçleri depoya gönderilmez; gönderilse de kabul edilmez.

- Başlık: `{"alg":"EdDSA","typ":"vc-svc+jwt","kid":"…"}`. `alg` ve `typ` sabittir. `none`, `HS256`, başka `typ` reddedilir;
  hesap servisi aynı anahtarla genel yetki belirtecini ve OIDC `id_token`'ı da imzaladığı için `typ` denetimi zorunludur
  (RFC 8725 §3.11). `jku`, `jwk`, `x5u`, `x5c`, `crit`, `b64` başlıkları reddedilir.
- Ömür: `exp - iat` en çok 1 saat; daha uzunu reddedilir.
- Yük: `iss`, `aud` (`voltcad-storage`), `sub`, `iat`, `nbf`, `exp`, `plan` (`trial|standard|pro|team|edu|free`), `features[]` (`cloud.storage`
  yazma yetkisi verir), `limits.cloudGb` (kota), `dev` (cihaz özeti).
- `seat: {team, role} | null`: **etkin** ekip koltuğu. Ekip klasöründe yazma, paylaşma ve yönetme için gerekir.
- `member: {team, role} | null`: kullanıcı ekibin üyesidir (abonelik etkin olmasa da). Tek başına yalnız okuma ve silme
  hakkı verir. `seat` de `member` de yoksa kullanıcı ekipten çıkarılmış sayılır ve ekip klasörlerine erişemez.
- Saat kayması toleransı 60 sn.

Hesap servisi başka bir biçim kullanırsa, `createFromConfig(cfg, {verifier})` ile kendi doğrulayıcısını verir:
`{ async verify(token) → normalizeClaims(yük) biçiminde kimlik }`.

Yazma (kaydetme, klasör, paylaşım) `trial|standard|pro|electrical|team|edu` planlarında ya da `cloud` özelliğinde açıktır.
Okuma, indirme ve silme her geçerli belirteçle yapılır (abonelik bitse de veri sahibinde kalır).

Kota: kişisel alan `limits.cloudGb`; Team koltuğunda `limits.cloudGb` ortak alanın toplamıdır (koltukla çarpılmaz) ve kişisel
alan Pro kotasıdır. Alan yoksa `src/service.js DEFAULT_QUOTAS` (hesap servisinin `src/license/plans.js` tablosuyla aynı).

### Hesap servisinin çağıracağı uçlar

`Authorization: Bearer <STORAGE_SERVICE_TOKEN>`. Hesap servisi bunları iş kutusundan çağırır (`server/src/outbox.js`): depo
kapalıysa istek kaybolmaz, yinelenir. İkisi de yinelenebilir (idempotent). Çağrıdan sonra o kullanıcının daha önce
verilmiş belirteçleri reddedilir (`TOKEN_STALE`); istemci belirteci yeniler.

| Yöntem ve yol | Ne zaman |
|---|---|
| `DELETE /v1/service/teams/:ekip/members/:kullanici` | Üye ekipten çıkarıldı ya da ayrıldı: ekip klasörü üyelikleri ve oluşturduğu bağlantılar silinir |
| `DELETE /v1/service/users/:kullanici` | Hesap silindi: kişisel veri silinir, ekip kayıtlarında kimlik takma ad olur |

## API

Hepsi `Authorization: Bearer <belirteç>` ister (sağlık ve paylaşım açma hariç). Gövde JSON; sürüm yükleme çerçeve biçimi
(`'VCF1' | u32 BE JSON uzunluğu | JSON | şifreli zarf`).

| Yöntem ve yol | Görev |
|---|---|
| `GET /v1/health` | Sağlık |
| `GET /v1/bootstrap` | Kullanıcı, kota, anahtar demeti, klasörler (benim sarılı anahtarım, onu saran kişi), projeler, ekip üyelerinin açık anahtarları |
| `PUT /v1/keys[?replace=1]` | Anahtar demeti (parola değişiminde açık anahtar aynı kalmalı) |
| `POST /v1/folders` · `PATCH`/`DELETE /v1/folders/:id` | Klasör (`DELETE …?projects=1`: içindeki projelerle; yoksa dolu klasör 409) |
| `PUT`/`DELETE /v1/folders/:id/members/:uid` | Ekip klasörü üyeliği (aynı ekip, rol). Çıkarma, üyenin klasördeki paylaşım bağlantılarını da siler (`sharesRemoved`) |
| `PUT /v1/projects/:id` | Yeni sürüm (çerçeve; `baseRev`; proje yoksa `baseRev: 0` ile oluşturur). Eski temel → **409** `{head}` |
| `PATCH`/`DELETE /v1/projects/:id` | Şifreli adı değiştir / sil (mezar taşı kalır, kimlik yeniden kullanılmaz) |
| `GET /v1/projects/:id/versions` · `GET /v1/projects/:id/blob?rev=` | Sürüm listesi / çerçeve `{rev, sha256, encMeta}` + şifreli zarf. `&max=N`: dosya N bayttan büyükse 413 `{size, limit}` |
| `POST`/`GET /v1/projects/:id/shares` · `DELETE /v1/shares/:sid` | Paylaşım bağlantıları |
| `POST /v1/s/:sid/open` (`x-share-auth`) | Hesapsız açma → çerçeve `{projectId, rev, sha256, encMeta, wrappedDek}` + zarf (`?max=N` geçerli). Bağlantı başına yanlış deneme sınırı: 20, sonra 30 sn'de bir |
| `DELETE /v1/account` `{confirm: <kullanıcı kimliği>}` | Depodaki bütün verimi sil |

Hata yanıtı: `{error, message}`; durumlar 400, 401, 402 (plan), 403, 404, 409 (çakışma), 410, 413, 429, 503 (meşgul), 507 (kota).

## Üretim notları

- TLS sonlandırıcı (ters vekil) arkasında çalıştırın; `STORAGE_HSTS=1` ve `STORAGE_TRUST_PROXY=<vekil sayısı>` verin
  (tek vekil için 1).
- Yol, belirteç ve hız sınırı gövde okunmadan denetlenir; JSON uçları 256 KB, yükleme kullanıcı başına 2 eşzamanlı.
- `meta.json` her işlemde bölünmez yazılır (yazılamazsa işlem geri alınır). Başlangıçtan sonraki ilk yazmadan önce
  `meta.json.bak` alınır. Dosyanın sürümü tanınmazsa sunucu başlamaz ve dosyaya dokunmaz.
- Temizlik açılışta ve günde bir çalışır: süresi geçen kayıtlar ve silinememiş nesneler.
- Denetim günlüğü (stdout) kullanıcı kimliği içerir; saklama süresini günlük altyapınızda sınırlayın.
- Tek süreçlidir (üst veri JSON dosyası, bellek içi hız sınırı). Çok örnek için `meta.js` arayüzüne (`read`, `tx`)
  veritabanı bağdaştırıcısı ve paylaşılan hız sınırlayıcı gerekir.
- S3 kovası herkese kapalı olmalı; nesneler zaten şifrelidir, sunucu tarafı şifreleme (SSE) ek katmandır.
