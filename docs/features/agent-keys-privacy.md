# Ajan anahtar kasası ve KVKK katmanı (agent-keys-privacy, Dalga 4C)

Yapay zekâ ajanının API anahtarlarını güvenle saklar. Bulut sağlayıcıya gidecek veride kişisel verileri gizler. Göndermeden önce
KVKK aydınlatma metnini ve gidecek gövdenin tamamını gösterir.

Komut: `AJANGIZLILIK` (diğer adlar: `AJANGİZLİLİK`, `AIPRIVACY`, `AJANANAHTAR`). Menüde: Araçlar → Yapay zekâ ajanı → "Ajan: anahtarlar ve gizlilik…".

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
- **Telemetri yok.** Birimin hiçbir dosyası ağa çıkmaz. 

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
  `encryptStringAsync`, `decryptStringAsync`. `decryptStringAsync` `shouldReEncrypt` döndürürse kayıt yeniden şifrelenir. <!-- geliştirici -->Bunu bir
  test denetler (kaynakta senkron çağrı olmamalı).<!-- /geliştirici -->
- Dosya: `<userData>/agent-keys.json`. Biçim: `{v:1, entries: {sağlayıcı: {origin, auth, at, blob}}}`. `blob` şifreli içeriktir:
  `{v, provider, key, origin, auth}`. Köken ve şema şifrenin içinde de durur. Dosyadaki dış `origin` elle değiştirilse de anahtar
  başka bir kökene bağlanamaz. Başka sağlayıcı adına kopyalanan kayıt çözülmez. Yazım atomiktir (geçici dosya ve yeniden
  adlandırma), dosya izni 0600'dür. Kasa boşalınca dosya silinir.
- IPC yöntemleri (`secrets` ad alanı): `status`, `list`, `store`, `remove`, `removeAll`. Hiçbiri anahtarı döndürmez. Anahtarı
  döndüren bir yöntem yoktur.
- <!-- geliştirici -->Kullanım: `secrets.cjs` yüklenince `agent.cjs`'in `setKeyResolver` kancasına bağlanır.<!-- /geliştirici --> Ajan isteği anahtarı bellekte bulamazsa
  kasaya sorar. Anahtar yalnız bağlı olduğu kökene eklenir (agent-providers kuralı).
- Sağlayıcı silinirse ya da adresi / kimlik şeması değişirse kalıcı anahtar da silinir. Eski kökene bağlı anahtar kalmaz.
- AJANSAGLAYICI penceresinde girilen anahtar masaüstünde yalnız oturum belleğine gider (anahtar ana süreçte durur, arayüz onu geri
  alamaz). Kalıcı saklamak için anahtarı AJANGIZLILIK penceresinde "Şifreli sakla" ile girin. O sağlayıcı için kayıtlı eski bir
  anahtar varsa silinir ve kullanıcı uyarılır; yoksa yeniden başlatınca eski (belki iptal edilmiş) anahtar geri gelirdi. Yeni anahtar
  kalıcı yazılamazsa (anahtarlık yok) eski kalıcı anahtar yine silinir.
- Kalıcı kayıtların eşitlenmesi tek kuyrukta sırayla çalışır (`createKeySync`, `src/agent/keyvault.js`): eşzamanlı istek düşürülmez
  ve kaydetme sürerken tetiklenen uzlaştırma yeni kaydedilen anahtarı silmez. Uzlaştırma yalnız kalıcı kaydı siler, oturum anahtarına
  dokunmaz.

### Linux

| `getSelectedStorageBackend()` | Davranış |
|---|---|
| `gnome_libsecret`, `kwallet`, `kwallet5`, `kwallet6` | Anahtar şifrelenip saklanır |
| `basic_text`, `unknown` | `store` `NO_KEYRING` ile reddeder. Dosya yazılmaz, şifreleme denenmez. Anahtar yalnız oturum belleğinde durur. Ayar penceresi uyarır. |

`isAsyncEncryptionAvailable()` `false` dönerse (her platformda) aynı oturumluk davranış uygulanır.

Linux'ta sistem anahtarlığını açmak parola penceresi gösterebilir (ilk kullanımda "yeni anahtarlık için parola seçin"). Bu yüzden:

- Kayıtlı anahtar yokken program açılışta ve ayar penceresinde anahtarlığı açmaz. `status` yalnız arka uç adını ve kayıt sayısını verir.
- Anahtarlık "Şifreli sakla" düğmesine basınca açılır. Kayıtlı anahtar varsa program açılışında da açılabilir.
- Sistem penceresinde vazgeçerseniz anahtar saklanmaz; program bunu yazar. Anahtar yalnız o oturumda kullanılır. Saklamak için
  programı yeniden başlatıp anahtarı yeniden girin.
- Anahtarlık açılmadığında Chromium sabit bir anahtarla şifreleyebilir (çıktı `v10` ile başlar). Bu koruma sağlamaz; program böyle bir
  çıktıyı diske yazmaz. Eski sürümün böyle yazdığı kayıt silinmez ve anahtar kullanılmaya devam eder; program kaydın korumasız
  olduğunu yazar. Anahtarlık açıldığında kayıt yeniden şifrelenir ve bu da yazılır. Yeniden şifreleme her oturumda bir kez denenir.

## Web kasası

- Varsayılan: anahtar yalnız sekmenin belleğindedir (`createMemoryKeyStore`).
- "Anahtarları bu tarayıcıda şifreli hatırla" kutusu işaretlenirse anahtar AES-256-GCM ile şifrelenir. <!-- geliştirici -->Şifre anahtarı
  `extractable:false` bir CryptoKey olarak IndexedDB'de durur.<!-- /geliştirici --> Şifreli kayıt `localStorage`'dadır. Sağlayıcı kimliği şifrenin ek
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
| Telefon ve faks | `+90` / `0090` / `0` önekli TR numaraları, `(0312) …`, `+ülke` kodlu numaralar (E.164: toplam 9–15 hane). Öneksiz cep biçimi (`5xx xxx xx xx`) yalnız iletişim etiketli alanda (`Tel:`, `GSM:`, `Cep:` …) | `[TEL_n]` | Düz metinde öneksiz numara aranmaz: boşlukla ayrılmış ölçü listeleri (`550 120 25 35 m`) ve kotlar (`+12 345 678`) telefon sanılmasın |
| E-posta | `ad@alan.uzantı` | `[EPOSTA_n]` | |
| IBAN | ISO 13616 mod-97 doğrulamalı, TR'de 26 karakter | `[IBAN_n]` | Geçersiz sağlama gizlenmez |
| Antet alanları | Etiketli değerler: ÇİZEN, TASARLAYAN, KONTROL EDEN, ONAYLAYAN, MÜELLİF, İŞVEREN, DRAWN BY … (ad); SİCİL, TC, VKN … (numara); TEL, ADRES, E-POSTA … (iletişim). Metin (`ÇİZEN: …`), öznitelik anahtarı (`{CIZEN: …}`) ve öznitelik çifti (`{tag, value}`) biçimleri | `[AD_n]`, `[NO_n]`, `[ILETISIM_n]` | Genel `NAME` / `AD` etiketi yalnız öznitelik çiftinde geçerlidir: katman ve blok adları (`name`) gizlenmez. Zayıf etiketler (TASARIM, KONTROL, ONAY, SORUMLU, ÇİZİM, DESIGNED, CHECKED, APPROVED) teknik anlamda da kullanıldığı için değer yalnız kişi adına benziyorsa gizlenir (`KONTROL: uygun`, `Tasarım: 4x16 mm² NYY`, `Sorumlu: Hat 3` kalır) ve JSON anahtarı olarak sayılmaz |
| Unvanlı adlar | Müh., Elk. Müh., Mimar, Dr., Doç., Prof., Av., Sn., Sayın, Bay, Bayan … + en çok 4 büyük harfli sözcük | `[AD_n]` | Tümü büyük harfle yazılmış unvan da tanınır (`SN. AHMET YILMAZ`) |
| Dosya yolu | `C:\Users\<ad>\`, `/home/<ad>/`, `/Users/<ad>/` | `[KULLANICI_n]` | Windows yolunda harf büyüklüğü fark etmez |
| Kendi listem | Kullanıcının yazdığı terimler (firma, kişi, adres), büyük / küçük harf ayrımı yapılmaz | `[GIZLI_n]` | Terimi bir kez, doğru yazımıyla eklemek yeter. `Işık Elektrik` terimi `IŞIK ELEKTRİK`, `ışık elektrik`, `Işık Elektrik'in`, `ISIK_ELEKTRIK.dwg`, `E-IŞIK-ELEKTRİK` ve `isikelektrik.com` yazımlarını da gizler. Sözcükler ayrı satırlarda ya da biçim kodlarının arasında olsa da bulunur. Uzun metin `…` ile kırpılmışsa terimin kalan başı da gizlenir (en az 3 harf). Beş harften kısa terim aksansız yazılmış biçimde aranmaz: `Şen` terimi `sen` sözcüğünü gizlemez. Yalnız tam sözcük eşleşir: `İzmir` terimi `izmirli` sözcüğünü gizlemez. Çince ve Japoncada sözcükler bitişik yazıldığı için terim metnin içinde de bulunur |

Ek kurallar:

- JSON araç sonuçlarında dize değerleri ve anahtar adları taranır (anahtar bir katman adı olabilir). Sayılar ve mantıksal değerler hiç değişmez (geometri
  bozulmaz; testte bütün sayıların birebir aynı kaldığı denetlenir).
- Aynı değer aynı proje içinde hep aynı yer tutucuyu alır. Model `[AD_1]`'e tutarlı biçimde başvurabilir.
- Çok turlu sohbet: model yanıtı yerelde geri açılıp geçmişe öyle girdiği için, bir kez gizlenmiş her değer sonraki gönderimlerde
  etiketsiz geçse de aynı yer tutucuyla değiştirilir (en uzun değer önce, yalnız sözcük / sayı sınırında). Birden çok sözcüklü ad başka harf biçiminde de bulunur (`AHMET YILMAZ`); tek sözcük aynı yazımla aranır. Örnek: 1. turda
  `ÇİZEN: Ahmet Yılmaz` → `[AD_1]`; model "Çizen [AD_1]." der, bu yerelde "Çizen Ahmet Yılmaz." olur; 2. turda gövdeye yine `[AD_1]` gider.
- Model yanıtı ve araç girdileri yerel olarak geri açılır. Akışta iki parçaya bölünmüş yer tutucu da birleştirilerek açılır.
- Yerel sunucuya (Ollama vb.) giden istekte gizleme varsayılan kapalıdır, ayardan açılabilir.

### Bilinen sınırlar

- Gizleme desen tabanlıdır, kaçırma olur. Hiç etiketle ya da unvanla görülmemiş serbest metindeki ad ("Mehmet Kaya kontrol etti")
  yakalanmaz. Bu yüzden önizleme zorunludur ve önizleme kalan şüpheli desenleri (e-posta, IBAN, telefon, TCKN, yol) ayrıca listeler.
- "Kendi listem"deki terim çekim ekiyle bitişik yazılmışsa (`Иванова`, `Kowalskiego`, `YILMAZLAR`) gizlenmez; böyle biçimleri ayrı terim olarak ekleyin.
- Kendi listenizde yalnız ad (`Ahmet`) varsa etiketsiz ve unvansız metindeki soyadı açık kalır. Etiketli alanda ve unvandan sonra adın tamamı gizlenir.
- Etiketli alanda bir kez gizlenen tek sözcüklü ad (`Kaya`) başka yerde büyük harfle (`KAYA`) geçerse gizlenmez; böyle adları "Kendi listem"e ekleyin.
- Öneksiz cep numarası etiketsiz düz metinde ("ara 532 123 45 67") yakalanmaz; ölçü listeleriyle karışmaması için bilinçli seçimdir.
- Yanlış pozitif olabilir: güçlü ad etiketlerinde (ÇİZEN, ONAYLAYAN …) değer ne olursa olsun gizlenir; bir kez gizlenen kısa bir değer
  (ör. 4 haneli sicil numarası) metnin başka yerinde sayı olarak geçerse orada da gizlenir (JSON sayıları etkilenmez).
- Görüntü blokları (agent-tools-cad `render_view`) gizlenmez. Onlar için ayrı rıza vardır (K-A4).

## KVKK metni

<!-- geliştirici -->Metin `src/agent/consent.js` → `consentText()` içindedir, sürümü `CONSENT_TEXT_VERSION`'dır (`2026-12-21.1`).<!-- /geliştirici --> İçerik: ne gönderilir,
kime ve nereye (yurt dışına aktarım, KVKK md. 9), amaç, kişisel veriler (gizleme durumu, md. 6 uyarısı), saklama, haklar (md. 11),
kapsam.

Dayanaklar: KVKK 6698 md. 5, 6, 9, 10, 11. Md. 9 için 12.03.2024 tarihli 7499 sayılı Kanun değişikliği (yürürlük 01.06.2024; tarih ve sayı
doğrulanmalı) dikkate alınmalıdır. GDPR md. 44 ve devamı.

**Hukuki gözden geçirme bekliyor (doğrulanmalı).** Plan K-P3 kararı gereği metni geliştirici yazmıştır, hukukçu onaylamalıdır.
Md. 9 değişikliğinin ayrıntıları (standart sözleşme, bildirim yükümlülüğü) ve "açık rıza"nın yurt dışı aktarımda tek dayanak olarak
yeterliliği hukukçuyla doğrulanmalıdır. Metin değişince `CONSENT_TEXT_VERSION` artırılır, kayıtlı rızalar yeniden sorulur.

<!-- geliştirici -->

## Uzantılar için

```js
import { agentPrivacy } from '../ext-api.js';
const p = agentPrivacy()?.provider();          // etkin sağlayıcının gizleyen sürümü
const r = await p.complete({ system, messages, tools }, { signal, onEvent });
agentPrivacy()?.redactor().redactText('...');   // proje kapsamındaki gizleyici
```

<!-- /geliştirici -->

## Testler

- `tests/agent-redact.test.js`: örnek antette ad / telefon / TCKN maskelenir, geometri değişmez; TCKN sağlaması ve sayı sınırları;
  telefon biçimleri ve yanlış pozitifler (ölçü listeleri, kotlar); etiketler ve zayıf etiketler; unvan, e-posta, IBAN, yol, kendi
  listem; tutarlılık ve geri açma; istek gizleme; çok turlu sohbette geri açılmış adın 2. turda yine gizlenmesi.
- `tests/agent-consent.test.js`: rıza yokken 0 ağ çağrısı (web ve masaüstü taşıması); metin sürümü değişince yeniden sorma; denetim
  kaydı boyutu = gövde baytları, önizleme = ağa giden baytlar; önizleme modeli (Anthropic, OpenAI, Ollama); gizleyen sağlayıcı akış
  geri açması; Linux `basic_text`'te dosya yazılmaması; yalnız asenkron safeStorage; IPC'de anahtarın hiç dönmemesi; telemetri yok;
  anahtar eşitleyici (kasa dışından değiştirilen anahtar, kaydetme / uzlaştırma yarışı, düşürülmeyen istekler).

## Doğrulanmamış olanlar

- Windows'ta gerçek Electron 45.7 ile kasa denendi (geçici profil): `isAsyncEncryptionAvailable` true, şifreli yazım, diskte düz
  metin yok, yeni örnekte çözme ve silme çalıştı. Arayüz (AJANGIZLILIK penceresi, rıza ve önizleme diyalogları) elle denenmedi.
- <!-- geliştirici -->Paketlenmiş uygulamada `ipc/` klasörü yoktur; `secrets`, `agent` ve öteki masaüstü modülleri `electron/main.cjs` içindeki
  `STATIC_IPC` listesiyle pakete girer (`tests/electron-ipc-bundle.test.js` denetler).<!-- /geliştirici --> Modül yine de yüklenemezse arayüz
  "anahtar kasası bu derlemede yüklenmedi" uyarısını gösterir; anahtar diske yazılmaz, yalnız oturum belleğinde durur.
- macOS ve Linux'ta deneme yapılmadı.
- KVKK metni ve varsayılan gizleme listesi onay bekliyor.
