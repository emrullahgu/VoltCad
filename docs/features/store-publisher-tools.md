# Eklenti mağazası yayımcı araçları

Dalga 4, 4C birimi `store-publisher-tools` (bkz. `docs/arastirma/2026-12-13-dalga-4-plani.md` §2.3, §3.6).
Eklenti yazarı ve katalog sahibi için üç komut satırı aracı. Hepsi Node 22+ ile depo kökünden çalışır, **ağa çıkmaz**
ve çizim ya da proje verisine dokunmaz. Biçimler 4A/4B birimlerinindir:

- katalog `voltcad.store-catalog/1`: `src/store/catalog.js`, [eklenti-magazasi](eklenti-magazasi.md);
- kök ve timestamp: `src/store/trust.js`, [Güven zinciri](eklenti-magazasi.md#güven-zinciri-tuf-lite).

| Dosya | Görev |
|---|---|
| `tools/eklenti-paketle.mjs` | Klasörden deterministik `.vcplugin` (zip) paketi; isteğe bağlı Ed25519 imzası |
| `tools/eklenti-imzala.mjs` | Var olan imzalama aracı + **`yayinla-taslak`** eki: paketten katalog sürüm girdisi taslağı |
| `tools/katalog.mjs` | Kök oluşturma, imzalama ve döndürme; katalog düzenleme ve imzalama; timestamp; uçtan uca doğrulama |
| `tests/store-tools.test.js` | Kabul testleri |

Yeni bağımlılık yok. Zip yazımı three ile gelen fflate'tir (`three/examples/jsm/libs/fflate.module.js`, MIT). İmza Node
`crypto` Ed25519'dur (RFC 8032).

## Akış (özet)

```
yazar                                  katalog sahibi (kök anahtar sahipleri + çevrimiçi katalog/timestamp anahtarı)
─────                                  ─────────────────────────────────────────────────────────────────────────────
katalog.mjs anahtar yayinci            katalog.mjs anahtar k1 / k2 / k3 (kök, çevrimdışı) · kat · zam
eklenti-paketle.mjs <klasör> \         katalog.mjs kok-olustur … → kok-imzala (k1, k2)          [bir kez]
   --anahtar yayinci.key.pem           katalog.mjs katalog-olustur · yayimci-ekle --anahtar <yayıncı genel anahtarı>
eklenti-imzala.mjs yayinla-taslak \    katalog.mjs taslak-ekle catalog.json taslak.json …
   <paket> --url https://… ──────────► katalog.mjs katalog-yenile → katalog-imzala (kat) → timestamp (zam)
                                       katalog.mjs dogrula --kok root.json --timestamp … --katalog …
```

Paket ve katalog dosyaları (`*.vcplugin`, `catalog.json`, `timestamp.json`, `root*.json`) katalog deposunda yayımlanır.
Gönderim politikası "davetli yayımcı + her zaman insan incelemesi" (K-S2), lisans politikası "yalnız GPL uyumlu ve
kaynak deposu açık" (K-S3) önerilen seçeneklerdir. Katalog deposu şablonu ve CI denetimi `store-catalog-ci` (4D) birimindedir.

## 1. Deterministik paketleme (`eklenti-paketle.mjs`)

```
node tools/eklenti-paketle.mjs <klasör> [--anahtar yayinci.key.pem] [--cikti dosya.vcplugin] [--sikistirma 0-9]
```

Aynı klasör içeriği her makinede bayt bayt aynı paketi verir (Reproducible Builds ilkesi). Bunu sağlayan kurallar:

| Kural | Neden |
|---|---|
| Metin dosyalarında baştaki UTF-8 BOM atılır, CRLF → LF | Windows'ta `core.autocrlf` ile çekilen klasör de aynı paketi versin |
| `manifest.json` yeniden yazılır (2 boşluk girinti, `signature` alanı çıkarılır) | Girinti ve satır sonu farkı paketi değiştirmesin |
| Girdiler kod birimi sırasıyla, yalnız kök dizinde, `/` ayırıcılı; klasör girdisi yok | Dosya sistemi sırası ve yol ayırıcısı etkisiz kalsın |
| Her girdinin tarihi `SOURCE_DATE_EPOCH`, yoksa 1980-01-01 00:00:00 | Dosya tarihi paketi değiştirmesin. DOS tarihi alanı, PKWARE APPNOTE 6.3.x §4.4.6 |
| Tarih saat diliminden bağımsız yazılır | fflate DOS tarihini yerel saatten yazar. Araç UTC bileşenleriyle yerel tarih kurar |
| İşletim sistemi alanı 0, dış öznitelik 0, yorum ve ek alan yok | APPNOTE §4.4.2, §4.4.15: makineye özgü bilgi girmesin |
| İmza Ed25519 | RFC 8032 imzası deterministiktir: aynı anahtar ve içerik aynı `signature.json`'u verir |

Pakete yalnız şu dosyalar girer: `manifest.json`, `manifest.main` (varsayılan `main.js`), `signature.json` ve kök
dizindeki `LICENSE*`, `COPYING*`, `NOTICE*`, `README*`, `CHANGELOG*` (uzantısız, `.md` ya da `.txt`). Gizli anahtar,
not ve derleme artığı gibi başka dosyalar pakete hiç girmez. Sembolik bağ ve klasör dışını gösteren yol izlenmez.

İmza kuralı:

- `--anahtar` verilirse paket, normalleştirilmiş içerik üzerinden yeniden imzalanır.
- Verilmezse klasördeki imza (manifest içinde ya da `signature.json`) normalleştirilmiş içerikle doğrulanır.
  Tutmuyorsa paketleme durur. Bu genelde CRLF dönüşümü ya da imzadan sonra değişen bir dosya demektir.

Çıktı JSON özetidir: `file`, `id`, `version`, `size`, `sha256`, `packageHash`, `signed`, `entries`.

**Sınır:** DEFLATE çıktısı fflate sürümüne bağlıdır. Bağımsız yeniden üretimde aynı three/fflate sürümü kullanılmalıdır.
`--sikistirma 0` (saklama) sürümden bağımsızdır ama paketi büyütür. Paket içeriğinin sürümden bağımsız özeti
`packageHash`'tir (manifest + kod).

## 2. Yayın taslağı (`eklenti-imzala.mjs yayinla-taslak`)

```
node tools/eklenti-imzala.mjs yayinla-taslak <paket.vcplugin> --url https://… [--min-app 0.9.0] [--max-app 2.0.0]
     [--yayin-tarihi 2026-12-21T10:00:00Z] [--degisiklik "…"] [--cikti taslak.json]
```

Paket baytlarından katalog sürüm girdisi çıkarır: boyut, SHA-256, `packageHash`, izinler, ağ kökenleri, API sürümü ve
imzalayan anahtar. Biçim `voltcad.store-draft/1`:

```json
{ "schema": "voltcad.store-draft/1",
  "plugin": { "id": "tr.ornek.sayac", "name": "Örnek sayaç", "summary": "…", "license": "GPL-3.0-or-later" },
  "signer": { "keyid": "<sha256(genel anahtar)>", "publicKey": "<base64>" },
  "version": { "version": "1.2.0", "apiVersion": 1, "minAppVersion": "0.9.0", "published": "…", "url": "https://…",
               "size": 1234, "sha256": "…", "packageHash": "…", "permissions": ["read-drawing"] } }
```

Denetimler:

- Paket imzalı ve imza geçerli olmalı.
- Girdi `validateCatalog` ve `checkManifestAgainstEntry` kurallarına uymalı. Bu sayede katalogda reddedilecek taslak hiç üretilmez.
- Manifestteki lisans GPL-3.0 uyumlu SPDX ifadesi değilse uyarı verilir. Kataloga eklerken `--lisans` gerekir.
- Adres paket dosya adıyla bitmiyorsa uyarı verilir.

`--min-app` verilmezse uygulamanın `package.json` sürümü kullanılır.

## 3. Katalog ve kök (`katalog.mjs`)

| Komut | Ne yapar |
|---|---|
| `anahtar <ad>` | `<ad>.key.pem` (0600, üzerine yazmaz) + genel anahtar + keyid. **.gitignore denetimi** (aşağıda) |
| `kok-olustur --cikti root.json --kok <pub,…> --kok-esik 2 --katalog <pub> --timestamp <pub> [--sure 365]` | İmzasız kök sürüm 1 |
| `kok-imzala <root.json> <a.key.pem>… [--onceki eski.json]` | İmza ekler (aynı anahtarın eski imzası değişir, imzalar keyid sırasında). Eşik durumunu yazar |
| `kok-dogrula <root.json> [--onceki eski.json]` | Eşik tutmuyorsa çıkış kodu 1 |
| `kok-dondur <eski.json> --cikti yeni.json [--kok …] [--katalog …] [--timestamp …] [--sure]` | Sürüm + 1 aday. Verilmeyen roller kopyalanır |
| `katalog-olustur --cikti catalog.json [--sure 30]` | Boş katalog |
| `yayimci-ekle <catalog.json> --id --ad --onek --anahtar [--anasayfa]` | Yayımcı (önekler ve anahtarlar) |
| `taslak-ekle <catalog.json> <taslak.json> --yayimci --kaynak [--lisans] [--ozet] [--etiket a,b]` | Taslağı ekler |
| `geri-cek <catalog.json> <kimlik@sürüm> --neden "…"` | `yanked`: kurulu kalır, yeni kurulumda seçilmez |
| `iptal <catalog.json> --surum kimlik@sürüm \| --anahtar-kimligi <keyid>` | İptal listesi (yüklemeyi de engeller) |
| `katalog-yenile <catalog.json> [--sure 30]` | `catalogVersion + 1`, `generatedAt`, `expires` |
| `katalog-imzala <catalog.json> <a.key.pem>…` | Katalog rolü imzası |
| `timestamp <catalog.json> <a.key.pem>… --cikti ts.json [--onceki ts.json] [--sure 7]` | Timestamp. Sürüm bir öncekinden bir fazladır |
| `dogrula --kok root.json [--zincir r2.json,r3.json] --timestamp ts.json --katalog catalog.json` | İstemcinin yaptığı doğrulamanın aynısı (`verifyRepository`) |

Kurallar:

- **Değişiklik imzayı siler.** Katalogu değiştiren her komut eski imzaları çıkarır, çünkü imza artık tutmaz.
  Sonuç `validateCatalog` ile denetlenir. Kayan noktalı sayı ve yinelenen anahtar içeren dosya okunmaz (I-JSON).
- **Taslak ekleme denetimleri.**
  - Taslağı imzalayan anahtar yayımcının katalogdaki anahtarlarından biri olmalı ve iptal edilmemiş olmalı.
  - Başka yayımcının eklentisine sürüm eklenemez.
  - Yayımlanmış sürüm değiştirilemez. Değişiklik için yeni sürüm numarası gerekir.
  - İptal edilen sürüm yeniden yayımlanamaz.
- **Geri sarma yayımlanmaz.** Katalog sürümü önceki timestamp'takinden küçükse `timestamp` durur.
- **Politika uyarıları** `root-keys.js` `ROOT_POLICY`'den gelir. Önerilenler: kök eşiği 2/3, kök anahtarı çevrimiçi
  rollerde kullanılmaz, kök en çok 400, katalog 90, timestamp 14 gün geçerli. TUF bu sayıları vermez. Bunlar proje
  önerisidir ve K-S6 kararıyla birlikte **doğrulanmalı**.

### Kök döndürme

TUF 1.0.x §5.3'e göre yeni kök (N+1) hem **eski** kökün root eşiğiyle hem **kendi** root eşiğiyle imzalı olmalıdır.
Sürümler ardışık olmalıdır. Örnek: kök anahtarı k3 sızdı, k4 ile değiştirilecek, katalog anahtarı da yenilenecek.

```
node tools/katalog.mjs kok-dondur root.json --cikti root-2.json --kok <k1>,<k2>,<k4> --kok-esik 2 --katalog <kat2>
node tools/katalog.mjs kok-imzala root-2.json k1.key.pem k2.key.pem --onceki root.json   # eski 2/3, yeni 2/3
node tools/katalog.mjs kok-dogrula root-2.json --onceki root.json
```

İstemciler `root-2.json`'u kök zinciriyle alır (`updateRootChain`). Katalog ya da timestamp anahtarı değiştiyse bu
rollerin geri sarma durumunu sıfırlar (TUF §5.3.11). `dogrula` çıktısı bunu "rol anahtarları döndürülmüş" diye bildirir.

### Gizli anahtar ve .gitignore

`anahtar` komutları (`katalog.mjs` ve `eklenti-imzala.mjs`) gizli anahtarı bir git deposunun içine yazacaksa önce
`git check-ignore` ile dosyanın yok sayıldığını, `git ls-files` ile izlenmediğini denetler. Git yoksa depo kökündeki
`.gitignore` basitçe okunur. Kapsam dışındaysa anahtar yazılmaz ve `*.key.pem` satırını eklemek önerilir. İmzalama
komutları depoda izlenen ya da yok sayılmayan anahtar için uyarı verir. Kök anahtarları çevrimdışı ve tercihen donanım
anahtarında tutulmalıdır. Donanım anahtarı desteği bu araçta yoktur (K-S6 kararı bekleniyor).

## Sabitlenmiş kök (güven çapası)

`src/store/root-keys.js` `PINNED_ROOTS` bilinçli olarak boştur. Kök anahtar töreni (K-S6: donanım anahtarı, eşik,
yedeği kim tutacak) yapılmadan uygulamaya anahtar gömülmez. Tören sonrası adımlar:

1. `kok-olustur` → `kok-imzala` ile `root.json` (sürüm 1) üretilir.
2. Bu dosya ayrı bir kod değişikliğiyle `PINNED_ROOTS`'a eklenir.

Bu birim yalnız aracı sağlar.

## Testler

`node --test tests/store-tools.test.js`:

- LF ve CRLF+BOM klasörleri, farklı dosya tarihleri ve yazma sırası bayt bayt aynı paketi verir (imzalı, imzasız, saklama).
- Paket dört saat diliminde aynı SHA-256'yı verir.
- Zip başlıkları sınanır: tarih, işletim sistemi ve öznitelik alanları.
- İmzala → doğrula → kurcala → reddet zinciri:
  - paket kodu değişince imza `invalid` olur ve taslak reddedilir;
  - katalogdaki boyut ve SHA tutmaz;
  - katalog değişince `E_DIGEST` ya da `E_THRESHOLD` döner;
  - yetkisiz anahtarla imzalanmış katalog ya da timestamp reddedilir;
  - süresi geçmiş timestamp reddedilir.
- Kök döndürme store-trust doğrulayıcısıyla sınanır:
  - yalnız yeni anahtarlar ya da yalnız eski anahtarlar yetmez;
  - eski ve yeni eşik birlikte tutunca zincir geçer, `rotated.catalog` bildirilir;
  - sürüm atlama, geri sarma ve zincir sonunda süre dolması reddedilir.
- `.gitignore` denetimi geçici bir git deposunda sınanır: yok sayılmayan anahtar reddedilir, izlenen anahtar uyarı verir.
- CLI uçtan uca alt süreçlerle çalıştırılır: anahtar → paketle → taslak → kök → katalog → timestamp → doğrula → döndür.

## Sınırlar

- Donanım anahtarı (PKCS#11, FIDO) ve eşikli tören otomasyonu yok. Her imzacı kendi makinesinde `kok-imzala` çalıştırır.
- Katalog deposuna yükleme, GitHub sürümü ya da CDN yok. Bu araç ağa çıkmaz.
- Çok dosyalı eklenti yok. Pakete yalnız manifest, tek JS dosyası, imza ve lisans/belge dosyaları girer (plugin-host modeli).
- Komut satırı iletileri `t()` ile sarılıdır. İngilizce karşılıkları `src/locales/en/w4c-store-publisher-tools.json`
  dosyasındadır. Node'da dil seçimi olmadığı için araçlar bugün Türkçe yazar.
