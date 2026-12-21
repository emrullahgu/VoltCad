# Ajan anahtar kasası ve KVKK katmanı (agent-keys-privacy, Dalga 4C)

Yapay zekâ ajanının API anahtarlarını güvenle saklar. Bulut sağlayıcıya gidecek veride kişisel verileri gizler. Göndermeden önce
KVKK aydınlatma metnini ve gidecek gövdenin tamamını gösterir.

Komut: `AJANGIZLILIK` (diğer adlar: `AJANGİZLİLİK`, `AIPRIVACY`, `AJANANAHTAR`). Menüde "Ajan: anahtarlar ve gizlilik…".

Sağlayıcı ekleme ve model seçimi `AJANSAGLAYICI` komutundadır ([agent-providers](agent-providers.md)). Çıkış kapısı, rıza deposu ve
denetim kaydı `GIZLILIK` komutundadır ([privacy](privacy.md)).

## Kullanıcı ne alır

- **Anahtar kasası.** Masaüstünde anahtar işletim sisteminin kasasıyla şifrelenip saklanır. Windows'ta DPAPI, macOS'ta Anahtar
  Zinciri, Linux'ta libsecret ya da KWallet kullanılır. Anahtar düz metin olarak hiçbir yere yazılmaz. Arayüze de geri gönderilmez.
- **Linux uyarısı.** Linux'ta güvenli anahtarlık yoksa (`basic_text`) anahtar diske yazılmaz. Yalnız o oturum boyunca bellekte
  durur. Ayar penceresi bunu kırmızı uyarıyla söyler.
- **Web.** Anahtar varsayılan olarak yalnız sekmenin belleğinde durur. Kullanıcı açıkça isterse tarayıcıda şifreli saklanır.
- **Kişisel veri gizleme.** Ad, telefon, T.C. kimlik numarası, e-posta, IBAN, antet alanları, unvanlı adlar, dosya yolundaki
  kullanıcı adı ve kullanıcının kendi listesi yer tutucuyla (`[AD_1]`, `[TEL_1]` …) değiştirilir. Koordinatlar ve ölçüler değişmez.
- **KVKK rızası.** İlk bulut isteğinde aydınlatma metni çıkar. Onay kutusu işaretlenmeden "İzin ver" düğmesi açılmaz. Rıza
  sağlayıcı ve proje başınadır. Metnin sürümü değişirse rıza yeniden sorulur.
- **Tam önizleme.** Her gönderimden önce ağa gidecek baytların tamamı kırpılmadan gösterilir. Ayrıca iletilere ayrılmış görünüm,
  gizlenen değerler (gerçek değer yalnız bu bilgisayarda görünür) ve gizlemeden kaçmış olabilecek desenler listelenir.
- **Telemetri yok.** Birimin hiçbir dosyası ağa çıkmaz. Bunu bir test denetler.

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/agent/redact.js` | Gizleyici: kurallar, doğrulayıcılar (TCKN sağlaması, IBAN mod-97), yapısal gizleme, geri açma, akış geri açıcı |
| `src/agent/consent.js` | Rıza metni (sürümlü), ajan KVKK kaydı, sürüm denetimi, önizleme modeli, gizleyen sağlayıcı sarmalayıcısı |
| `src/agent/keyvault.js` | Saklama ilkesi kararı ve web kasası (AES-256-GCM, dışa aktarılamaz anahtar) |
| `electron/ipc/secrets.cjs` | Ana süreç kasası (ad alanı `secrets`), safeStorage asenkron API, `agent.cjs` anahtar çözücüsü |
| `src/ext/agent-settings.js` | Arayüz: ayar penceresi, rıza ve önizleme diyalogları, gizleyen sağlayıcı yolu |
| `src/ext-api.js` | `agentPrivacy()` / `setAgentPrivacy()` (ekle-çık bloğu) |
| `tests/agent-redact.test.js`, `tests/agent-consent.test.js` | Kabul testleri |

Denetim kaydı egress-gate birimindeki `src/privacy/auditlog.js`'tir. Bu birim kaydı değiştirmez, aynı kaydı kullanır.

## Veri akışı

```
agent-ui (4D)
  └─ agentPrivacy().provider(id)            gizleyen sağlayıcı (createPrivateProvider)
       ├─ redactor.redactRequest(...)        istem / geçmiş / araç sonuçları gizlenir
       ├─ sağlayıcı gövdesi kurulur          (anthropic / openai / ollama modülleri; değişmedi)
       ├─ withConsentCheck                   KVKK kaydı güncel değilse kapı rızası geri alınır
       ├─ çıkış kapısı (ayrı örnek)          AYNI rıza deposu ve denetim kaydı (src/ext/privacy.js)
       │    ├─ agentAskConsent               KVKK metni + onay kutusu
       │    ├─ agentPreview                  gövdenin tamamı + iletiler + gizlenenler + kalan desenler
       │    └─ denetim kaydı                 boyut = gövde baytları, SHA-256
       ├─ web: fetch (CSP) · masaüstü: ana süreç net.fetch (anahtar orada eklenir)
       └─ yanıt yerel olarak geri açılır     [AD_1] → gerçek ad (yalnız bu bilgisayarda)
```

Gizleme sağlayıcı gövdesi kurulmadan önce yapılır. Bu yüzden önizlenen, denetim kaydına yazılan ve ağa giden baytlar aynı,
gizlenmiş gövdedir.

`agentProviders().provider(id)` ham sağlayıcıdır. AJANSAGLAYICI'daki "Bağlantıyı dene" bunu kullanır ve genel önizlemeyi gösterir.
Sohbet paneli (agent-ui, 4D) `agentPrivacy().provider(id)` kullanmalıdır.

Ham yoldan verilmiş kapı rızası KVKK kaydı içermez. Gizleyen yol ilk kullanımda o rızayı geri alır ve aydınlatma metnini gösterir.

## Anahtar kasası (masaüstü)

- Electron 45.7'de safeStorage'ın senkron yöntemleri (`encryptString`, `decryptString`, `isEncryptionAvailable`) kullanımdan kalkmış
  durumda. Electron 46'da kaldırılıyorlar. Kasa yalnız asenkron yöntemleri kullanır: `isAsyncEncryptionAvailable`,
  `encryptStringAsync`, `decryptStringAsync`. `decryptStringAsync` `shouldReEncrypt` döndürürse kayıt yeniden şifrelenir. Bunu bir
  test denetler (kaynakta senkron çağrı olmamalı).
- Dosya: `<userData>/agent-keys.json`. Biçim: `{v:1, entries: {sağlayıcı: {origin, auth, at, blob}}}`. `blob` şifreli içeriktir:
  `{v, provider, key, origin, auth}`. Köken ve şema şifrenin içinde de durur. Dosyadaki dış `origin` elle değiştirilse de anahtar
  başka bir kökene bağlanamaz. Başka sağlayıcı adına kopyalanan kayıt çözülmez. Yazım atomiktir (geçici dosya ve yeniden
  adlandırma), dosya izni 0600'dür. Kasa boşalınca dosya silinir.
- IPC yöntemleri (`secrets` ad alanı): `status`, `list`, `store`, `remove`, `removeAll`. Hiçbiri anahtarı döndürmez. Anahtarı
  döndüren bir yöntem yoktur.
- Kullanım: `secrets.cjs` yüklenince `agent.cjs`'in `setKeyResolver` kancasına bağlanır. Ajan isteği anahtarı bellekte bulamazsa
  kasaya sorar. Anahtar yalnız bağlı olduğu kökene eklenir (agent-providers kuralı).
- Sağlayıcı silinirse ya da adresi / kimlik şeması değişirse kalıcı anahtar da silinir. Eski kökene bağlı anahtar kalmaz.
- AJANSAGLAYICI penceresinde girilen anahtar masaüstünde yalnız oturum belleğine gider (anahtar ana süreçte durur, arayüz onu geri
  alamaz). Kalıcı saklamak için anahtarı AJANGIZLILIK penceresinde "Şifreli sakla" ile girin.

### Linux

| `getSelectedStorageBackend()` | Davranış |
|---|---|
| `gnome_libsecret`, `kwallet`, `kwallet5`, `kwallet6` | Anahtar şifrelenip saklanır |
| `basic_text`, `unknown` | `store` `NO_KEYRING` ile reddeder. Dosya yazılmaz, şifreleme denenmez. Anahtar yalnız oturum belleğinde durur. Ayar penceresi uyarır. |

`isAsyncEncryptionAvailable()` `false` dönerse (her platformda) aynı oturumluk davranış uygulanır.

## Web kasası

- Varsayılan: anahtar yalnız sekmenin belleğindedir (`createMemoryKeyStore`, agent-providers).
- "Anahtarları bu tarayıcıda şifreli hatırla" kutusu işaretlenirse anahtar AES-256-GCM ile şifrelenir. Şifre anahtarı
  `extractable:false` bir CryptoKey olarak IndexedDB'de durur. Şifreli kayıt `localStorage`'dadır. Sağlayıcı kimliği şifrenin ek
  verisidir (AAD), kayıt başka kimliğe taşınamaz.
- Kutu kaldırılınca bütün şifreli kayıtlar ve şifre anahtarı silinir.
- Sınır: aynı kökende çalışan bir betik (XSS) ya da tarayıcı profiline erişen biri anahtarı çözebilir. Bu yüzden önerilmez ve
  varsayılan kapalıdır (plan §4).

## Gizleme kuralları (K-A8)

Plan §6 K-A8'de kalın (önerilen) seçenek yoktur. Aşağıdaki varsayılan liste geliştirici önerisidir. **Kullanıcı ve hukukçu onayı
bekler.** Hepsi varsayılan açıktır, ayar penceresinden tek tek kapatılabilir.

| Kural | Ne yakalar | Yer tutucu | Not |
|---|---|---|---|
| T.C. kimlik numarası | 11 hane, ilk hane 0 değil, NVİ sağlama algoritması | `[TCKN_n]` | Sayı sınırı korumalı: `10000000146.25` sayıdır, gizlenmez |
| Telefon ve faks | `+90` / `0090` / `0` önekli TR numaraları, `(0312) …`, gruplanmış `5xx xxx xx xx`, `+ülke` kodlu numaralar | `[TEL_n]` | Öneksiz düz 10 hane yakalanmaz (ölçü / kimlik sayılarıyla karışmasın) |
| E-posta | `ad@alan.uzantı` | `[EPOSTA_n]` | |
| IBAN | ISO 13616 mod-97 doğrulamalı, TR'de 26 karakter | `[IBAN_n]` | Geçersiz sağlama gizlenmez |
| Antet alanları | Etiketli değerler: ÇİZEN, KONTROL, ONAY, TASARLAYAN, MÜELLİF, İŞVEREN, DRAWN BY … (ad); SİCİL, TC, VKN … (numara); TEL, ADRES, E-POSTA … (iletişim). Metin (`ÇİZEN: …`), öznitelik anahtarı (`{CIZEN: …}`) ve öznitelik çifti (`{tag, value}`) biçimleri | `[AD_n]`, `[NO_n]`, `[ILETISIM_n]` | Genel `NAME` / `AD` etiketi yalnız öznitelik çiftinde geçerlidir: katman ve blok adları (`name`) gizlenmez |
| Unvanlı adlar | Müh., Elk. Müh., Mimar, Dr., Doç., Prof., Av., Sn., Sayın, Bay, Bayan … + en çok 4 büyük harfli sözcük | `[AD_n]` | |
| Dosya yolu | `C:\Users\<ad>\`, `/home/<ad>/`, `/Users/<ad>/` | `[KULLANICI_n]` | |
| Kendi listem | Kullanıcının yazdığı terimler (firma, kişi, adres), büyük / küçük harf duyarsız | `[GIZLI_n]` | Büyük-küçük harf eşlemesi Türkçe İ/ı için duyarlı değildir |

Ek kurallar:

- JSON araç sonuçlarında yalnız dize değerleri taranır. Sayılar, mantıksal değerler ve anahtar adları hiç değişmez (geometri
  bozulmaz; testte bütün sayıların birebir aynı kaldığı denetlenir).
- Aynı değer aynı proje içinde hep aynı yer tutucuyu alır. Model `[AD_1]`'e tutarlı biçimde başvurabilir.
- Model yanıtı ve araç girdileri yerel olarak geri açılır. Akışta iki parçaya bölünmüş yer tutucu da birleştirilerek açılır.
- Yerel sunucuya (Ollama vb.) giden istekte gizleme varsayılan kapalıdır, ayardan açılabilir.

### Bilinen sınırlar

- Gizleme desen tabanlıdır, kaçırma olur. Etiketsiz serbest metindeki ad ("Ahmet Yılmaz kontrol etti") yakalanmaz. Bu yüzden
  önizleme zorunludur ve önizleme kalan şüpheli desenleri (e-posta, IBAN, telefon, TCKN, yol) ayrıca listeler.
- Yanlış pozitif olabilir: "ONAY: Evet" gibi bir değer ad sanılıp gizlenebilir.
- Görüntü blokları (agent-tools-cad `render_view`) gizlenmez. Onlar için ayrı rıza vardır (K-A4).

## KVKK metni

Metin `src/agent/consent.js` → `consentText()` içindedir, sürümü `CONSENT_TEXT_VERSION`'dır (`2026-12-21.1`). İçerik: ne gönderilir,
kime ve nereye (yurt dışına aktarım, KVKK md. 9), amaç, kişisel veriler (gizleme durumu, md. 6 uyarısı), saklama, haklar (md. 11),
kapsam.

Dayanaklar: KVKK 6698 md. 5, 6, 9, 10, 11. Md. 9 için 12.03.2024 tarihli 7499 sayılı Kanun değişikliği (yürürlük 01.06.2024; tarih ve sayı
doğrulanmalı) dikkate alınmalıdır. GDPR md. 44 ve devamı.

**Hukuki gözden geçirme bekliyor (doğrulanmalı).** Plan K-P3 kararı gereği metni geliştirici yazmıştır, hukukçu onaylamalıdır.
Md. 9 değişikliğinin ayrıntıları (standart sözleşme, bildirim yükümlülüğü) ve "açık rıza"nın yurt dışı aktarımda tek dayanak olarak
yeterliliği hukukçuyla doğrulanmalıdır. Metin değişince `CONSENT_TEXT_VERSION` artırılır, kayıtlı rızalar yeniden sorulur.

## Uzantılar için

```js
import { agentPrivacy } from '../ext-api.js';
const p = agentPrivacy()?.provider();          // etkin sağlayıcının gizleyen sürümü
const r = await p.complete({ system, messages, tools }, { signal, onEvent });
agentPrivacy()?.redactor().redactText('...');   // proje kapsamındaki gizleyici
```

## Testler

- `tests/agent-redact.test.js`: örnek antette ad / telefon / TCKN maskelenir, geometri değişmez; TCKN sağlaması ve sayı sınırları;
  telefon biçimleri ve yanlış pozitifler; etiketler; unvan, e-posta, IBAN, yol, kendi listem; tutarlılık ve geri açma; istek gizleme.
- `tests/agent-consent.test.js`: rıza yokken 0 ağ çağrısı (web ve masaüstü taşıması); metin sürümü değişince yeniden sorma; denetim
  kaydı boyutu = gövde baytları, önizleme = ağa giden baytlar; önizleme modeli (Anthropic, OpenAI, Ollama); gizleyen sağlayıcı akış
  geri açması; Linux `basic_text`'te dosya yazılmaması; yalnız asenkron safeStorage; IPC'de anahtarın hiç dönmemesi; telemetri yok.

## Doğrulanmamış olanlar

- Windows'ta gerçek Electron 45.7 ile kasa denendi (geçici profil): `isAsyncEncryptionAvailable` true, şifreli yazım, diskte düz
  metin yok, yeni örnekte çözme ve silme çalıştı. Arayüz (AJANGIZLILIK penceresi, rıza ve önizleme diyalogları) elle denenmedi. Ayrıca derlenmiş
  uygulamada (`dist-electron/main.cjs`) `hub.loadDir(path.join(__dirname, 'ipc'))` çağrısı `dist-electron/ipc/` dizinini arar; bu
  dizin derlemede oluşmaz. Ü2.8 yalnız `savesafe.cjs` için `electron/main.cjs`'e statik `require` ekledi. `agent`, `occt` ve bu
  birimin `secrets` modülü için aynı düzeltme gerekir. `electron/main.cjs` bu birimin dosyası olmadığı için (§2.0) dokunulmadı.
  Düzeltilene dek paketlenmiş uygulamada `secrets` çağrısı başarısız olur. Arayüz bunu "şifreleme kullanılamıyor" sayar, anahtar
  diske yazılmaz, yalnız oturum belleğinde durur (güvenli yöne düşer).
- macOS ve Linux'ta deneme yapılmadı.
- KVKK metni ve K-A8 varsayılan listesi onay bekliyor.
- Diğer 10 arayüz dilinin çevirileri sonra yapılacak (yalnız İngilizce eklendi).
