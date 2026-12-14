# Eklenti mağazası

Dalga 4 teması: imzalı bir katalogdan eklenti bulma, kurma, güncelleme ve geri alma. Plan:
`docs/arastirma/2026-12-13-dalga-4-plani.md` §2 ve §3.6. Mağaza birkaç birimden oluşur. Bu belge birimler geldikçe
büyür. Şimdilik yalnız **katalog biçimi** bölümü var (birim `store-catalog-format`, kademe 4A).

Temel ilkeler (plan §6, kullanıcı kararları ve önerilen seçenekler):

- Katalog yalnız **veridir**. Bu birimdeki kod ağa çıkmaz. Katalog isteği varsayılan olarak kapalıdır, açık rızayla
  ve tek çıkış kapısından (`egress-gate`) geçer (K-S5, K-P1). Otomatik güncelleme yoktur, yalnız bildirim vardır.
- Yayımcılar davetlidir, her gönderim insan incelemesinden geçer (K-S2).
- Yalnız GPL-3 ile uyumlu lisanslar ve herkese açık kaynak deposu kabul edilir (K-S3).
- İmza "bu anahtarın sahibi yayımladı, sonradan değişmedi" der. Eklentinin zararsız olduğunu söylemez (plan §4).

## Katalog biçimi v1 (`voltcad.store-catalog/1`)

| Dosya | Görev |
|---|---|
| `src/store/catalog.js` | Saf mantık (DOM ve ağ yok): katı JSON okuma, şema denetimi, kanonik imza iletisi, uyumlu sürüm seçimi, manifest ↔ katalog karşılaştırması, SPDX ve RFC 3339 denetimi |
| `src/store/semver.js` | SemVer 2.0.0: ayrıştırma, §11 önceliği, npm alt kümesi aralıklar (`^`, `~`, `x`, tire, `\|\|`) |
| `docs/schemas/catalog-v1.schema.json` | JSON Schema 2020-12, yapısal şema (editör ve CI için) |
| `tests/store-catalog.test.js` | Kabul testleri |
| `tests/fixtures/store-catalog/` | Geçerli örnek katalog, altın kanonik ileti, imzalı örnek manifest, geçersiz örnekler (`gecersiz/<HATA_KODU>--<açıklama>.json`) |

Bağlayıcı doğrulayıcı `src/store/catalog.js`'tir. JSON Şeması bazı kuralları ifade edemez: yinelenen anahtar, kayan
noktalı sayı yasağı, sürüm tekilliği, takvim denetimi, önek kapsamı, `keyid` eşleşmesi ve lisans uyumu. Şema ile
koddaki alan listelerinin aynı olduğu testte denetlenir.

### Örnek

Tam örnek: `tests/fixtures/store-catalog/gecerli-katalog.json`. Kısaltılmış hâli:

```json
{
  "schema": "voltcad.store-catalog/1",
  "catalogVersion": 7,
  "generatedAt": "2026-12-14T09:00:00Z",
  "expires": "2027-01-14T09:00:00Z",
  "publishers": [
    { "id": "tr.ornek", "name": "Örnek Yayımcı (kurgusal)", "prefixes": ["tr.ornek"],
      "keys": [ { "keyid": "<sha256(ham genel anahtar), 64 onaltılık>", "publicKey": "<base64, 32 bayt>" } ] }
  ],
  "plugins": [
    { "id": "tr.ornek.sayac", "publisher": "tr.ornek", "name": "Örnek nesne sayacı",
      "license": "GPL-3.0-or-later", "source": "https://kod.ornek.invalid/tr.ornek/sayac",
      "versions": [
        { "version": "1.0.0", "apiVersion": 1, "minAppVersion": "0.8.0",
          "published": "2026-12-01T12:00:00Z", "url": "https://indir.ornek.invalid/tr.ornek.sayac-1.0.0.js",
          "size": 1947, "sha256": "<paket dosyasının SHA-256'sı>", "packageHash": "<plugin-host packageHash>",
          "permissions": ["read-drawing", "commands", "ui-panels"] }
      ] }
  ],
  "revocations": { "versions": ["tr.ornek.sayac@0.8.0"], "keys": [] },
  "signatures": [ { "keyid": "<katalog anahtarının keyid'si>", "sig": "<base64, 64 bayt Ed25519>" } ]
}
```

### Alanlar

**Kök**

| Alan | Zorunlu | Anlam |
|---|---|---|
| `schema` | evet | Sabit `voltcad.store-catalog/1`. Başka değer reddedilir. |
| `catalogVersion` | evet | Her yayında artan tam sayı (≥ 1). Geri sarma denetimini store-trust yapar. |
| `generatedAt`, `expires` | evet | RFC 3339 tarih-saat, saat dilimi zorunlu. `expires` > `generatedAt`. Süre denetimini store-trust yapar. |
| `publishers` | evet | Yayımcılar (en çok 500). |
| `plugins` | evet | Eklentiler (en çok 5000). |
| `revocations` | hayır | `versions`: `"kimlik@sürüm"` listesi (yapı üst verisi `+…` yasak; öyle bir kayıt hiçbir sürümle eşleşmez). `keys`: iptal edilen anahtar kimlikleri. Anlamını store-trust uygular. |
| `signatures` | hayır* | `[{keyid, sig}]`. *Yayımlanan katalogda zorunludur (`requireSignatures`). Taslakta olmayabilir. Eşiği store-trust uygular. |

**Yayımcı**: `id` (ters alan adı, ör. `tr.ornek`), `name` (1–64), `prefixes` (1–8 önek; en az iki bölüt),
`keys` (1–8; `publicKey` kanonik dolgulu base64 — URL-güvenli alfabe, dolgusuz ya da boşluklu yazım reddedilir;
`keyid` = ham 32 baytlık Ed25519 genel anahtarının SHA-256'sı, küçük harf onaltılık), `homepage` (HTTPS).

Kimlikler (eklenti, yayımcı, önek) en çok **64 karakterdir** — plugin-host `validateManifest` sınırı. Katalogda geçip
manifestte reddedilecek, yani hiç kurulamayacak girdi olmasın diye. Adres alanları küçük harfle `https://` ile başlamalı
ve yetki bölümünde `@` içermemelidir (şemadaki `httpsUrl` deseniyle aynı). İmza `sig` de kanonik dolgulu base64'tür.

**Eklenti**: `id`, `publisher`, `name` (1–64), `summary` (≤ 140), `description` (≤ 2000), `license` (SPDX ifadesi),
`source` (herkese açık kaynak deposu, HTTPS), `homepage`, `tags` (≤ 8, `[a-z0-9-]`, ≤ 24), `versions` (1–100).

**Sürüm**

| Alan | Zorunlu | Anlam |
|---|---|---|
| `version` | evet | SemVer 2.0.0. Yapı üst verisi (`+…`) kullanılmaz. Ayrıca plugin-host manifest kuralı: çekirdek alanlar en çok 6 hane, ön sürüm en çok 32 karakter, toplam en çok 48. Aynı eklentide öncelikçe eşit iki sürüm olamaz. |
| `apiVersion` | evet | Eklenti API sürümü (tam sayı). Uygulamanın `SUPPORTED_API_VERSIONS` listesinde olmalı. |
| `minAppVersion` | evet | En düşük VoltCAD sürümü, **dahil**. |
| `maxAppVersion` | hayır | Üst sınır, **hariç** (`uygulama < maxAppVersion`). |
| `published` | evet | RFC 3339. |
| `url` | evet | Paket dosyasının HTTPS adresi (kimlik bilgisi olmadan). |
| `size` | evet | Bayt; 1 … 8 MiB (plugin-host paket sınırı). |
| `sha256` | evet | İndirilen paket dosyasının SHA-256'sı (64 küçük harf onaltılık). |
| `packageHash` | hayır | plugin-host `packageHash(manifest, kod)`. Onay kaydıyla bağ kurar. Varsa paketle karşılaştırılır. |
| `permissions` | evet | plugin-host izin adları, tekil. Manifestle **aynı küme** olmalı. |
| `network` | koşullu | Normalleştirilmiş HTTPS kökenleri. Yalnız `network` izniyle ve o izinde zorunlu. |
| `yanked` | hayır | `{reason?}`. Yayımcı sürümü geri çekti. Varsayılan seçimde atlanır. |
| `changelog` | hayır | ≤ 2000 karakter. |

Bilinmeyen alanlar hata değildir. Uyarıyla yok sayılır, ama imza iletisine dahildir. Böylece ileriki biçim
eklemeleri eski istemcilerde imzayı bozmaz.

Metin alanlarında denetim ve yön karakteri (U+202A–202E, U+2066–2069) bulunamaz. Baştaki ve sondaki boşluk reddedilir.

### Katı JSON (I-JSON, RFC 7493)

`parseCatalogJson` / `readCatalog`, `JSON.parse`'ın sessizce kabul ettiği şunları reddeder:

| Durum | Kod |
|---|---|
| Kesirli ya da üslü sayı (`1.0`, `1.5`, `1e3`). **Katalogda kayan noktalı sayı yasaktır.** | `E_FLOAT` |
| `-0` ya da ±2⁵³−1 dışındaki tam sayı | `E_NUMBER` |
| Aynı nesnede yinelenen anahtar | `E_DUPKEY` |
| Eşsiz UTF-16 vekili (`"\ud800"`) | `E_SURROGATE` |
| 12'den derin iç içe yapı | `E_DEPTH` |
| 4 MiB'tan büyük metin (dizgi girdisinde de UTF-8 bayt olarak sayılır) | `E_SIZE` |
| Geçersiz UTF-8, söz dizimi hatası | `E_JSON` |

Bellekte kurulmuş nesneler için de aynı sayı kuralları `validateCatalog` içinde (`checkIJson`) uygulanır. `1.5`,
`NaN` ve `Infinity` değerleri reddedilir.

### Kanonik imza iletisi

```
VOLTCAD-CATALOG-v1\n<kanonik JSON (signatures alanı hariç)>
```

Kanonik JSON, `src/plugin-host.js` `canonicalJson`'dır. Eklenti imzasında da bu kullanılır (`VOLTCAD-PLUGIN-v1`).
Kurallar: nesne anahtarları UTF-16 kod birimi sırasıyla dizilir, boşluk yoktur, dizgiler `JSON.stringify` ile
kaçışlanır. Dizi sırası anlamlıdır. Altın örnek: `tests/fixtures/store-catalog/gecerli-katalog.canonical.txt`.
Fikstürdeki imza bu iletinin üzerindedir ve testte Node crypto ile bağımsız olarak doğrulanır.

**RFC 8785 (JCS) ile fark.** JCS'den farkı sayı serileştirmesindedir. JCS kesirli sayıları ECMAScript `Number`
kurallarıyla yazar. Bu biçimde kesirli sayı yoktur ve tam sayılar güvenli aralıktadır. Bu yüzden iki kural
tamsayılarda aynı çıktıyı verir. Dizgiler I-JSON'a uygundur (eşsiz vekil yok). Anahtar sıralaması JCS §3.2.3 ile
aynıdır (testte RFC örneğinin anahtarlarıyla denetlenir). Bunlara ek olarak:

1. ileti başına alan ayırıcı önek (`VOLTCAD-CATALOG-v1\n`) eklenir, JCS'de yoktur;
2. `signatures` alanı iletiden çıkarılır;
3. JCS'nin izin verdiği kesirli sayılar burada okuma aşamasında reddedilir.

Bu nedenle başka dilde yazılmış bir JCS kütüphanesi, önek eklendiğinde aynı baytları üretir. Katalog CI'ı ya da
başka araçlar bu yolla imzalayabilir.

`catalogDigest(katalog)` iletinin SHA-256'sıdır. Sürüm kaydı ve önbellek anahtarı olarak kullanılabilir.

### Uyumlu sürüm seçimi

`selectCompatibleVersion(eklenti, { appVersion, apiVersions, includePrerelease, includeYanked, revoked, range })`
SemVer §11 önceliğine göre **en yüksek** uygun sürümü döndürür. Elenenleri de gerekçeleriyle döndürür:

| Gerekçe | Koşul |
|---|---|
| `api` | `apiVersion` uygulamanın desteklediği listede değil |
| `min-app` | `appVersion < minAppVersion` |
| `max-app` | `appVersion ≥ maxAppVersion` |
| `yanked` | Geri çekilmiş (`includeYanked` ile seçilebilir) |
| `prerelease` | Ön sürüm (`includePrerelease` ile seçilebilir) |
| `revoked` | `revoked` kümesinde `kimlik@sürüm` var |
| `range` | İstenen aralığın dışında (ör. `^1.2.0`: yalnız aynı ana sürümdeki güncellemeler) |

Uygulama sürümü de SemVer önceliğiyle karşılaştırılır. Örneğin `0.9.0-rc.1`, `minAppVersion: "0.9.0"`
koşulunu karşılamaz.

Geçersiz `appVersion` ya da geçersiz `range` (ör. `>>1`) `TypeError` fırlatır. Çağıranın hatası kullanıcıya
"uyumlu güncelleme yok" diye görünmesin.

### Manifest ↔ katalog girdisi

İndirilen paket kurulmadan önce `checkPackageBytes(baytlar, sürüm)` boyutu ve SHA-256'yı karşılaştırır.
`checkManifestAgainstEntry(manifest, {plugin, version, publisher}, {code})` ise şunları denetler:

- manifest plugin-host `validateManifest` ile geçerli;
- `id`, `version`, `apiVersion` katalogla aynı;
- `id` yayımcının öneklerinden birinin altında;
- **izin kümesi aynı** (fazla ya da eksik izin `E_PERM`), ağ kökenleri aynı (`E_NETWORK`);
- `code` verildiyse ve girdide `packageHash` varsa özet eşleşir;
- paket, yayımcının katalogdaki anahtarlarından biriyle imzalı (`E_SIGNER`). İmzanın kriptografik doğrulaması ayrıca
  plugin-host `checkSignature` ile yapılır.

İzin farkı kullanıcıya gösterilmez, reddedilir. Mağazanın gösterdiği izinlerle kurulan eklentinin izinleri aynı olmalıdır.

### Yayımcı önekleri

Eklenti kimliği, yayımcının öneklerinden birinin **bölüt sınırıyla** altında olmalıdır. Örneğin `tr.ornek` öneki
`tr.ornek.sayac` kimliğini kapsar, `tr.ornekler.sayac` kimliğini kapsamaz. İki yayımcının önekleri çakışamaz. Biri
diğerinin bölüt öneki de olamaz (`tr.ornek` ile `tr.ornek.alt`). Aynı yayımcının iç içe önekleri serbesttir. Tek
bölütlü önek (`tr`) kabul edilmez. Aynı anahtar iki yayımcıda listelenemez.

### Lisans (SPDX)

`license` bir SPDX lisans ifadesidir (SPDX 3.x / 2.3 Ek D): kimlik, `WITH` istisnası, `AND`, `OR`, parantez.
İşleçler BÜYÜK harfle yazılır, kimlikler büyük/küçük harf duyarsızdır. Kabul edilen kimlikler, GPL-3.0 ile birlikte
dağıtılabilen lisanslardır (`GPL_COMPATIBLE_LICENSES`): GPL-3.0-only/-or-later, GPL-2.0-or-later, LGPL-2.1/3.0,
MIT, MIT-0, X11, BSD-2/3-Clause, 0BSD, ISC, Apache-2.0, MPL-2.0, Zlib, BSL-1.0, Artistic-2.0, Unlicense, CC0-1.0.
İstisnalar: Classpath-exception-2.0, GCC-exception-3.1, LLVM-exception.

- `OR` ifadesinde bir dalın uyumlu olması yeter (ör. `AGPL-3.0-only OR MIT`).
- `AND` ifadesinde her parça uyumlu olmalıdır.
- `LicenseRef-*` (kapalı ya da özel lisans) uyumlu sayılmaz.
- AGPL, proje kuralı gereği listede yoktur.
- Kullanımdan kalkmış kimlikler (`GPL-3.0`, `GPL-3.0+`) ve `+` son eki reddedilir, yerine `-only` / `-or-later` istenir.

### Hata kodları

`E_JSON`, `E_SIZE`, `E_DEPTH`, `E_DUPKEY`, `E_FLOAT`, `E_NUMBER`, `E_SURROGATE`, `E_TYPE`, `E_REQUIRED`, `E_SCHEMA`,
`E_TEXT`, `E_LIMIT`, `E_DATE`, `E_ID`, `E_DUP`, `E_PREFIX`, `E_PUBLISHER`, `E_KEY`, `E_LICENSE`, `E_URL`, `E_SEMVER`,
`E_API`, `E_HASH`, `E_PERM`, `E_NETWORK`, `E_FORMAT`, `E_MANIFEST`, `E_MISMATCH`, `E_SIGNER`. Uyarı: `W_UNKNOWN`.
Her sorun `{code, path, message}` biçimindedir. `path` JSONPath benzeridir (`$.plugins[0].versions[1].sha256`).
`message` arayüz dilinde gösterilir.

### Sınırlar ve bilinçli tercihler

- SemVer aralıkları npm'nin yaygın alt kümesidir: `=`, `>`, `>=`, `<`, `<=`, `^`, `~`, `x`/`*`, tire, `||`. Ön sürüm
  kuralı npm ile aynıdır. Bu, node-semver 7.x ile 3441 karşılaştırmada eşleşti (geliştirme sırasında bir kez denetlendi,
  node-semver bağımlılık olarak eklenmedi). npm'nin `loose` kipi yoktur. Sürümlerde baştaki `v` kabul edilmez, aralıklarda
  kabul edilir.
- Takvim denetimi proleptik Gregoryen takvimiyle yapılır. Artık saniye (`23:59:60`, UTC) kabul edilir ve 59. saniyeye
  sabitlenir.
- Kanonik iletideki `canonicalJson` plugin-host'tan okunur, değiştirilmedi. Eklenti imzasıyla aynı kuralın
  kullanılması bilinçli bir tercihtir.
