# VoltCAD sunucu tarafı

Ürünleşme planı: `docs/arastirma/2026-12-21-urunlesme-plani.md` (§2 ticari model, §6 güvenlik, §8.1 Ü6). Masaüstü ve web
istemcisi GPL-3.0-or-later olarak açık kalır. Gelir sunucuda çalışan hizmetlerden gelir: imzalı resmî sürüm, güncelleme,
destek, bulut ve veri. Sunucu kodu da GPL-3.0-or-later lisanslıdır. Her alt dizinin kendi `package.json`'u ve testleri
vardır. Testler dış hizmete bağlanmaz. `tests/e2e.test.js` üç hizmeti aynı süreçte, sahte ödeme sağlayıcılarıyla çalıştırır:
kayıt → deneme → şifreli yükleme → abonelik → iptal → hesap silme → veri yok.

**Yerel ortam, tek komut:** `cd server && npm run dev:all` (Node ≥ 22, kurulum gerekmez). Hesap + ödeme sunucusunu (8787) ve
bulut depoyu (8788) yalnız 127.0.0.1'de açar, anahtarları kendisi üretir, uygulamaya girilecek ayarları ekrana yazar. E-postalar
konsola düşer. Veri `server/.data` altında kalır (depoya girmez); Ctrl+C düzgün kapatır. Kademe denemek için
`npm run dev:plan -- <e-posta> pro 30`. Satın alma, sandbox anahtarı tanımlı değilse kapalıdır.

**Bütün testler:** `cd server && node --test --test-concurrency=3 tests/*.test.js billing/test/*.test.js storage/test/*.test.js`

**Yayına alma:** `DAGITIM.md` denetim listesi.

| Dizin | Birim | Ne yapar |
|---|---|---|
| `src/`, `tests/` | Ü6.1 + Ü6.2 + Ü6.5 + Ü6.7 | Hesap ve yetki sunucusu (OAuth 2.1, imzalı yetki belirteci, deneme, Team) |
| `storage/` | Ü6.9 | Uçtan uca şifreli bulut proje deposu (`storage/README.md`) |
| `billing/` | Ü6.3 + Ü6.4 | Ödeme ve abonelik: iyzico (TL) ve Paddle Billing (yurt dışı) **yalnız sandbox**, webhook imza doğrulama, tekrar koruması, abonelik yaşam döngüsü, yıllık planda yenileme onayı, tek adımlı iptal, kısmi iade, e-Arşiv/e-Fatura bağdaştırıcısı |

---

## billing — ödeme ve abonelik (Ü6.3 + Ü6.4)

### Ne yapar

| Konu | Uygulama |
|---|---|
| Fiyatlar | `billing/config/prices.json` (plan §2.3; sahip kararı 3). Tutarlar kuruş/sent cinsinden tamsayıdır. TL fiyatlarına %20 KDV dahildir. USD fiyatları vergi hariçtir, vergiyi Paddle ekler. Kurucu indirimi %40; tutar tam liraya ya da dolara aşağı yuvarlanır (Pro yıllık 29.399 TL / $629). Ayrıntı "Kurucu indirimi" satırındadır. Deneme 30 gün, bir kez 14 gün uzar, kart istenmez. |
| Kurucu indirimi | Hak sunucuda belirlenir. İndirim `effectiveFrom` tarihinden sonraki `offerMonths` (12) ay boyunca ve yalnız daha önce ücretli aboneliği olmamış kullanıcıya satılır. İstemcinin `founder` alanı yalnız istektir; hak yoksa `E_FOUNDER_INELIGIBLE` döner, sessizce liste fiyatına geçilmez. İndirim müşteride `months` (12) ay sürer (`founderUntil`). Süre dolduktan sonraki ilk tahsilattan önce zamanlanmış iş planı sağlayıcıda liste fiyatına geçirir ve `founder_discount_ending` bildirimi yazar. Geçiş, yenileme onayı isteğinden önce denenir. O ana kadar yapılamadıysa onay metni gerçek (kurucu) tutarı gösterir ve o dönemin fiyatı artık değiştirilmez: onaylanan tutar çekilen tutardır. |
| Sağlayıcı seçimi | TRY → iyzico, USD → Paddle. **Team yalnız USD (Paddle) ile satılır:** iyzico aboneliğinde adet alanı yoktur, plan tek koltuk fiyatından çekilirdi. TRY ile Team isteği `E_PLAN_PROVIDER` (409) alır. Fiyat listesindeki `checkoutCurrencies` hangi para biriminin satıldığını söyler. Stripe ve Lemon Squeezy yok (sahip kararı 5). |
| Kart verisi | Sunucumuza hiç gelmez. Ödeme sağlayıcının barındırdığı sayfada alınır (iyzico abonelik ödeme formu, Paddle checkout). Bu PCI DSS SAQ-A düzeyidir. |
| Webhook doğrulama | **Paddle:** `Paddle-Signature: ts=…;h1=…` başlığı. HMAC-SHA256, ham gövde üzerinde, `ts:gövde` iletisiyle doğrulanır. Gövde önce doğrulanır, sonra ayrıştırılır. Sır döndürülürken birden çok `h1` ve birden çok sır kabul edilir. Zaman farkı en çok 300 sn olabilir. **iyzico:** `X-IYZ-SIGNATURE-V3` başlığı. HMAC-SHA256, alan birleşimi üzerinde hesaplanır (abonelik, HPP ve API biçimleri). Üye işyeri kimliği de denetlenir. |
| Tekrar ve yeniden oynatma koruması | Her olay anahtarı (`paddle:<event_id>`, `iyzico:<iyziReferenceCode>`) işlenmeden önce atomik olarak alınır. Aynı olay ikinci kez gelirse `200 duplicate` döner ve işlenmez. İşleme sırasında hata olursa anahtar bırakılır, böylece sağlayıcının yeniden denemesi işlenir. Ödemeler sağlayıcı ödeme kimliğiyle de tekilleştirilir. Anahtarlar 90 gün saklanır. iyzico imzası `iyziEventTime` ve `iyziReferenceCode` alanlarını kapsamaz. İmzalı bir gövdeyi ele geçiren biri bu iki alanı değiştirip tekrar kaydını ve yaş sınırını aşabilir. Bu yüzden iyzico webhook'u yalnız "yeniden oku" tetikleyicisidir: durum, ödemeler ve olay sırası yalnız iyzico API'sinden alınır. API ödemeyi başarısız göstermiyorsa failure olayı aboneliği geciktirmez, yalnız denetime yazılır. Zamanlanmış iş gecikmiş ve dönemi dolmuş iyzico aboneliklerini API'den yeniden okur. |
| Sıra dışı olaylar | Paddle `occurred_at` değeri son olaydan eskiyse anlık görüntü uygulanmaz. Abonelik henüz bilinmiyorsa API'den okunur. Okunamazsa `503` döner ve sağlayıcı yeniden dener. `BILLING_RESYNC` açıkken (varsayılan) abonelik olaylarında durum Paddle API'sinden de okunur. |
| Yaşam döngüsü | Durumlar: `trialing → active → past_due → canceled`. `canceled` son durumdur. Yeniden abone olmak yeni kayıt açar. Ödeme başarısız olunca abonelik `past_due` olur. Erişim 7 gün sürer. 14 gün içinde ödeme düzelmezse abonelik sağlayıcıda ve yerelde iptal edilir. Kartsız deneme sağlayıcısızdır (`provider: none`). Satın alınca aynı kayıt sağlayıcıya bağlanır. |
| Yenileme onayı (Abonelik Sözleşmeleri Yön. md. 13, sahip kararı 4) | Aylık plan belirsiz sürelidir, yenileme onayı gerekmez. Yıllık planda takvim şöyledir: dönem sonundan 30 gün önce onay isteği gider (yeni dönem fiyatı ve metin sürümüyle). 7 gün önce hatırlatma gider. **2 gün önce son gündür.** Bu tarihe kadar açık onay yoksa, sağlayıcıda dönem sonu iptali istenir. Böylece sağlayıcı yeni dönemi tahsil etmez. Sessizlik onay sayılmaz. Onay kanıtı (zaman, metin sürümü, fiyat, kanal) kayıtta kalır. Süreler ortam değişkeniyle değişir. **[AVUKAT]** |
| İptal (md. 22–24) | `POST /billing/subscriptions/:id/cancel` tek adımdır. Kullanıcıyı elde tutma adımı yoktur. Varsayılan seçenek dönem sonunda iptaldir, erişim ödenmiş dönemin sonuna kadar sürer. `when: "now"` hemen iptal eder ve politika gereği orantılı iade yapar. Teyit iletisi bildirim kutusuna yazılır, kalıcı veri saklayıcıyla (e-posta) gönderilir. Sağlayıcıya o an ulaşılamazsa iptal yine kabul edilir. Zamanlanmış iş sağlayıcı iptalini yeniden dener, böylece iptal kullanıcı için zorlaşmaz. Paddle'da dönem sonu iptali geri alınabilir (`/resume`). Yıllık planda onay penceresi açıksa `/resume` yenileme onayı sayılır: `textVersion` ister, onayı kanıta yazar ve son günden sonra reddedilir. Reddin ardından son günden önce verilen onay da Paddle'daki iptali geri alır; iyzico'da iptal geri alınamadığı için onay reddedilir ve kaydedilmez. iyzico'da iptal anında etkilidir ve geri alınamaz. |
| Kısmi iade | Varsayılan kural `prorata`dır: dönemin kullanılmayan **tam** günleri iade edilir. Başlamış gün kullanılmış sayılır. Kuruş yuvarlaması müşteri lehinedir. Önceki iadeler düşülür. İade yönetici işlemidir. `Idempotency-Key` başlığı zorunludur. Anahtar ve iade satırı sağlayıcı çağrısından **önce** atomik olarak yazılır: eşzamanlı ikinci istek sağlayıcıya gitmez, farklı anahtarlı istekler de ödenen tutarı aşamaz. Aynı abonelikteki işlemler depo kilidiyle sıraya girer; kilit alınamazsa `E_IN_PROGRESS` (409) döner. Sağlayıcı iadeyi kesin reddederse anahtar bırakılır. Zaman aşımı ya da 5xx yanıtında para çıkmış olabilir: iade `unknown` kalır, yeniden denenmez (`E_REFUND_UNKNOWN`), yönetici sağlayıcı paneline bakıp `/billing/refunds/:id/resolve` ile kapatır. `BILLING_FULL_REFUND_DAYS` ile ilk ödemeden sonra tam iade penceresi açılabilir. Varsayılan 0'dır, çünkü dijital hizmette cayma istisnası vardır (md. 15) **[AVUKAT]**. Paddle'da iade bir `adjustment` olarak açılır ve `adjustment.updated` olayıyla tamamlanır. iyzico'da iade `/v2/payment/refund` ile anında yapılır. |
| e-Arşiv / e-Fatura | `billing/src/invoice/adapter.js` entegratörden bağımsız bir arayüzdür: `isEInvoiceTaxpayer`, `issue`, `cancel`, `issueRefund`. Gerçek entegratör kimliği yoktur. Testlerde ve yerelde `MemoryInvoiceProvider` kullanılır. Belgeler yalnız iyzico TL satışlarında düzenlenir. Alıcı GİB e-Fatura kayıtlı kullanıcısıysa e-Fatura, değilse e-Arşiv düzenlenir; e-Arşivde internet satışı bilgisi de yazılır. KDV dahil tutar net + KDV olarak ayrılır. Paddle kayıtlı satıcıdır (MoR): Paddle satışlarında belgeyi Paddle keser **[MALİ MÜŞAVİR]**. Alıcı bilgisini (TCKN/VKN, adres) hesap sunucusu `billingProfile(userId)` ile verir. Ödeme deposunda bu bilgi tutulmaz, yalnız belge kimliği, numarası ve türü tutulur. Belge ödeme anında düzenlenemezse (`pending_profile`, `failed`, `pending_provider`) saatlik iş yeniden dener; bekleyen iade belgeleri de özgün belge çıkınca düzenlenir. Taslak kimliği (`draftId`) ödeme başına sabittir: **entegratör bağdaştırıcısı aynı `draftId` için ikinci belge kesmemelidir.** 7 günlük sürenin bitmesine 2 gün kala denetime `invoice_deadline_near`, profil eksikse kullanıcıya `billing_profile_required` yazılır (`invoiceDeadlineDays`, `invoiceWarnDays`) **[MALİ MÜŞAVİR]**. |
| Yetki özeti | `service.entitlement(userId)` şunları döner: `{ active, plan, sourcePlan, seats, status, validUntil, trial, cancelAtPeriodEnd }`. Team ve Eğitim kademeleri `pro` yetkisi verir. Bu özet her değişiklikte `onEntitlementChange(userId, ent)` ile bildirilir. Hesap/yetki sunucusu (Ü6.2) imzalı belirteci bu özetle yeniler. |
| Gizlilik ve sırlar | Sırlar yalnız ortam değişkenlerinden okunur. `Secret` sarmalayıcısı JSON'a, günlüğe ve `inspect` çıktısına düz metin yazmaz. HTTP hata yanıtında yalnız makine kodu döner; iç ileti ve anahtar dönmez. İstemciye giden abonelik görünümünde sağlayıcı müşteri kimliği ve iç geçmiş yoktur. |
| Yalnız sandbox | `BILLING_MODE` yalnız `sandbox` olabilir (`live` → `E_LIVE_DISABLED`). Sağlayıcı istemcileri yalnız `sandbox-api.paddle.com`, `sandbox-api.iyzipay.com` ve yerel test adreslerine bağlanır. Canlıya geçiş için önce şirket kurulmalı, sözleşmeler imzalanmalı, avukat ve mali müşavir onay vermeli, sonra **ayrı bir kod değişikliği** yapılmalı. |

### Kurulum (sandbox)

1. Sandbox hesaplarını açın: iyzico (sandbox-merchant.iyzipay.com) ve Paddle (sandbox-vendors.paddle.com). Gerçek kart
   ya da gerçek anahtar kullanmayın.
2. **iyzico:** Bir abonelik ürünü ve fiyatlandırma planları oluşturun. Plan gövdelerini fiyat tablosundan üretmek
   için (ağ çağrısı yapmaz):
   ```
   node -e "import('./src/index.js').then(m=>console.log(JSON.stringify(m.iyzicoPricingPlanPayloads(m.loadPriceTable(),{founderPrice:m.founderPrice}),null,2)))"
   ```
   Paneldeki webhook adresi: `https://<sunucu>/billing/webhooks/iyzico`. Ödeme formu dönüş adresi:
   `https://<sunucu>/billing/iyzico/callback`.
3. **Paddle:** Ürün ve fiyatları (`pri_…`) oluşturun. Kurucu indirimi için ayrı fiyat ya da indirim (`dsc_…`) tanımlayın.
   Varsayılan ödeme bağlantısını ayarlayın. Bildirim hedefi: `https://<sunucu>/billing/webhooks/paddle`. Olaylar:
   `subscription.*`, `transaction.completed`, `transaction.payment_failed`, `adjustment.created`, `adjustment.updated`.
4. Ortam değişkenlerini tanımlayın. Bir `.env` dosyası kullanıyorsanız depoya koymayın.

| Değişken | Açıklama |
|---|---|
| `BILLING_MODE` | `sandbox` (tek geçerli değer) |
| `PADDLE_API_KEY` | Paddle sandbox API anahtarı |
| `PADDLE_WEBHOOK_SECRET` | Bildirim hedefinin sırrı. Döndürme sırasında virgülle birden çok sır verilebilir. |
| `PADDLE_PRICE_<PLAN>_<DÖNEM>[_FOUNDER]` | Örnek: `PADDLE_PRICE_PRO_YEARLY=pri_…`. PLAN: `STANDARD`/`PRO`/`TEAM`, DÖNEM: `MONTHLY`/`YEARLY` |
| `PADDLE_DISCOUNT_FOUNDER` | İsteğe bağlı. Kurucu fiyatı yoksa normal fiyat bu indirimle kullanılır. |
| `IYZICO_API_KEY`, `IYZICO_SECRET_KEY`, `IYZICO_MERCHANT_ID` | iyzico sandbox kimlikleri |
| `IYZICO_CALLBACK_URL` | Ödeme formu dönüş adresi |
| `IYZICO_PLAN_<PLAN>_<DÖNEM>[_FOUNDER]` | iyzico fiyatlandırma planı referans kodu (`STANDARD`/`PRO`). Kurucu ve liste planı aynı üründe ve aynı ödeme aralığında olmalıdır; plan geçişi bunu ister. |
| `BILLING_RETURN_URL` | İsteğe bağlı. iyzico dönüşünden sonra kullanıcının yönlendirileceği hesap sayfası |
| `BILLING_PAST_DUE_GRACE_DAYS` (7), `BILLING_PAST_DUE_CANCEL_DAYS` (14) | Ödeme gecikmesinde erişim süresi ve iptal günü |
| `BILLING_CONSENT_REQUEST_DAYS` (30), `BILLING_CONSENT_DEADLINE_DAYS` (2) | Yenileme onayı isteği ve son gün (dönem sonundan önce) |
| `BILLING_FULL_REFUND_DAYS` (0) | İlk ödemeden sonra tam iade penceresi |
| `BILLING_RESYNC` (1) | Paddle abonelik olaylarında durumu API'den yeniden oku (`0` kapatır; iyzico her zaman API'den okur) |

5. Yerel deneme: `cd server/billing && BILLING_DEV_AUTH=1 node src/serve.js`. Sunucu yalnız `127.0.0.1:8789`'a
   bağlanır. Durum `.data/store.json`'a yazılır (depoya girmez). `BILLING_DEV_AUTH=1` açıkken kimlik `x-dev-user`
   başlığıyla verilir. **Bu yalnız yerel geliştirme içindir.** Sağlayıcı webhook'larını yerel makineye iletmek için bir
   tünel gerekir.
6. Testler: `cd server/billing && npm test` (ya da `node --test test/*.test.js`). Dış ağ kullanılmaz. Sağlayıcı API'leri
   sahte `fetch` ile, webhook'lar `test/fixtures/` altındaki kendi ürettiğimiz örnek yüklerle sınanır.

### HTTP uçları

| Yöntem ve yol | Kimlik | Açıklama |
|---|---|---|
| `GET /billing/prices` | — | Kamuya açık fiyat listesi (sağlayıcı kimliği içermez) |
| `POST /billing/webhooks/paddle` | imza | Paddle olayları |
| `POST /billing/webhooks/iyzico` | imza | iyzico olayları |
| `POST /billing/iyzico/callback` | — | Ödeme formu dönüşü (`token`). `BILLING_RETURN_URL` varsa 303 ile o adrese yönlendirir. |
| `GET /billing/me` | kullanıcı | Abonelikler, yetki özeti ve kurucu indirimi hakkı (`founderEligible`) |
| `POST /billing/trial`, `/billing/trial/extend` | kullanıcı | Yalnız ödeme birimi tek başına çalışırken. Hesap sunucusuna bağlıyken kapalıdır (404): deneme `/v1/trial/*` uçlarındadır |
| `POST /billing/orders` | kullanıcı | Siparişi hazırlar: `{ plan, interval, currency, seats?, founder?, buyer }`. Fiyatı, KDV'yi ve sipariş numarasını sunucu yazar; dönen `order` yasal metinlere yerleştirilir. 1 saat geçerlidir. |
| `POST /billing/checkout` | kullanıcı | Gövde: `{ orderNo, proof, buyer }`. `proof`: `requireAcceptance('checkout')` kanıtı. Sunucu metin özetlerini (`filledHash`) kendi sipariş kaydından yeniden hesaplar; uyuşmazsa ödeme sayfası açılmaz (`E_LEGAL_REQUIRED`, `E_LEGAL_MISMATCH` + `ids`). Sipariş bir kez kullanılır (`E_ORDER_USED`); alıcı, fiyat ya da süre değiştiyse `E_ORDER_STALE`. `buyer`: ad, soyad, fatura adresi; iyzico için ayrıca e-posta, telefon, TCKN. TCKN ve telefon saklanmaz. |
| `GET /billing/orders/:no/documents` | sahibi | Onaylanan metinler (doldurulmuş Türkçe asıllar) ve onay kaydı |
| `POST /billing/subscriptions/:id/cancel` | sahibi | `{ when: "period_end" \| "now", refund?: "none" }` |
| `POST /billing/subscriptions/:id/resume` | sahibi | Dönem sonu iptalinden vazgeçer (yalnız Paddle). Yıllık planda onay penceresi açıksa `{ textVersion }` gerekir. |
| `POST /billing/subscriptions/:id/renewal-consent` | sahibi | `{ decision: "grant" \| "decline", textVersion }` |
| `POST /billing/subscriptions/:id/refund` | yönetici | `Idempotency-Key` başlığı ve `{ mode: "policy" \| "amount" \| "full", amount?, paymentId?, reason? }` |
| `POST /billing/refunds/:id/resolve` | yönetici | Sonucu belirsiz iadeyi kapatır: `{ outcome: "completed" \| "failed", providerRefundId? }` |
| `POST /billing/jobs/run` | yönetici | Zamanlanmış işleri elle çalıştırır. Bu işler normalde saatte bir çalışır: deneme bitişi, dönem sonu, ödeme gecikmesi, kurucu fiyatının bitişi, yenileme onayı, bekleyen sağlayıcı iptalleri, iyzico durumunun yeniden okunması, bekleyen belgeler, eski olay anahtarlarının budanması. |

Hata yanıtı `{ "error": "E_…" }` biçimindedir. Sağlayıcı hatasında ek olarak `providerCode` döner. İstemci bu kodları
kendi dil dosyasıyla çevirir.

### Hesap sunucusuyla bağlantı (Ü6.1 / Ü6.2)

```js
import { createBilling } from './billing/src/index.js';
import { createBillingBridge } from './src/billing-bridge.js';
const bridge = createBillingBridge(app);                 // app = createApp(...)
const billing = createBilling({
  store,                       // MemoryStore ile aynı arayüzü uygulayan veritabanı bağdaştırıcısı
  invoiceProvider,             // seçilen e-Arşiv entegratörünün bağdaştırıcısı
  billingProfile: async (userId) => ({ type, name, taxId, taxOffice, address, city, country, email }),
  ...bridge.options,           // authenticate, onEntitlementChange, purchaseProblem, trials: false
});
bridge.attach(billing);        // /billing/* hesap sunucusunun kökeninde
setInterval(() => billing.service.runDueJobs().then(bridge.reconcile), 3_600_000);
```

`src/main.js` bunu `VOLTCAD_BILLING=1` ile kurar. Köprünün kuralları:

- Abonelik değişince kullanıcının bütün abonelikleri yeniden okunur ve `applySubscription` / `applyTeamSubscription` çağrılır.
  `until` pozitif milisaniyedir: süren abonelikte dönem sonu + 1 gün (gecikmiş yenileme bildirimi için), dönem sonu iptalinde
  tam dönem sonu, gecikmiş ödemede 7 gün. Biten ekip aboneliğinde geçmiş bir an gönderilir.
- Yöneticinin elle verdiği kademe (`user.grant`) ve ekip ataması (`team.grant`) satın alınandan ayrı saklanır: satın alma, iptal
  ya da iade onları silmez. Kişisel kademede iyi olan, ekipte uzun süre ve büyük koltuk sayısı geçerlidir.
- iyzico aboneliği ilk başarılı siparişe kadar yetki vermez (`pendingPayment`); saatlik iş durumu yeniden okur.
- Kullanıcı ödeyip tarayıcı geri dönmezse saatlik iş, ödeme formunun sonucunu 3 gün boyunca iyzico'ya sorar ve aboneliği bağlar
  (denetimde `checkout_recovered`).
- Team aboneliği yalnız ekip sahibine satılır (`E_TEAM_REQUIRED`) ve ilk uygulamada o ekibe bağlanır; sahiplik devri bağı bozmaz.
  Sağlayıcıda koltuk üye sayısının altına indirilirse üye atılmaz, koltuk üye sayısında kalır (yeni davet açılmaz),
  denetime `billing.seats_below_members` yazılır.
- Kaçırılan değişikliği `bridge.reconcile()` açılışta ve saatte bir yakalar.
- Hesap silinince süren aboneliğin yenilenmesi durdurulur (dönem sonu iptali). Kendiliğinden iade yapılmaz. Silmeden sonra
  tamamlanan bir ödeme görülürse o aboneliğin yenilenmesi de durdurulur.

Bildirimler (`payment_receipt`, `payment_failed`, `cancel_confirmation`, `renewal_consent_request`,
`renewal_consent_reminder`, `renewal_not_consented`, `renewal_consent_granted`/`declined`, `refund_issued`,
`trial_expired`, `subscription_ended_unpaid`, `contract_documents` (metinler: `service.orderDocuments`), `founder_discount_ending`, `invoice_issued`, `billing_profile_required`) `store.listOutbox()` kutusuna yazılır. E-posta gönderimi ve ticari ileti
onayı (İYS) hesap sunucusunun işidir. Bu iletilerin hepsi işlem iletisidir, ticari ileti değildir. Hesap sunucusu kutuyu 30
saniyede bir boşaltır (`src/billing-notices.js`): gönderilemeyen ileti artan aralıkla yinelenir, hesabı silinen kullanıcınınki
atılır. Teslim "en az bir kez"dir; süreç tam gönderim anında ölürse aynı ileti ikinci kez gidebilir.

Bildirim (webhook) güvenilirliği:

- Olay anahtarı 10 dakikalık kiradır. Süreç işleme ortasında ölürse sağlayıcının yeniden denemesi işlenir; olay o sırada
  işleniyorsa `503 E_RETRY` döner (200 dönülseydi olay kaybolurdu).
- Geç gelen eski "ödeme başarısız" bildirimi sonradan alınmış ödemeyi bozmaz. İptalden sonra gelen ödeme kaydedilir ve denetime
  `payment_after_cancel` yazılır; abonelik canlanmaz. Sağlayıcı dönem sonu iptalini kabul etmeden yeni dönemi çekerse aynı kayıt yazılır:
  erişim ödenen dönem boyunca sürer, iptal yinelenir, iadeye yönetici karar verir.
- Paddle ters ibrazı (`chargeback`) ve sağlayıcı panelinden yapılan iade de iade kaydına işlenir. Reddedilen ya da geri çevrilen
  ters ibraz iade sayılmaz ve aboneliği bitirmez; daha önce bitmiş aboneliği kendiliğinden açmaz (denetimde `chargeback_rejected`).
  Ait olduğu ödemenin bildiriminden önce gelen abonelik iadesi ya da ters ibraz `503 E_RETRY` alır; Paddle yineleyince işlenir.
- Paddle'da her başarısız işlem yenileme değildir. API okuması açıkken (`BILLING_RESYNC`) sağlayıcı aboneliği etkin gösteriyorsa
  gecikme başlamaz (denetimde `payment_failed_unconfirmed`). Gecikme iptalinden önce abonelik Paddle'dan yeniden okunur; ulaşılamazsa
  iptal sonraki tura kalır. Kart değiştirmenin tutarsız işlemi ne ödeme ne hata sayılır.
- Sağlayıcı bekleyen iadeyi reddederse denetime `refund_rejected` yazılır; müşteriye bildirimi yönetici yapar.
- Aynı kullanıcıda ikinci süren abonelik görülürse kullanıcıya bildirilir, denetime `duplicate_subscription` yazılır.

Veritabanı bağdaştırıcısında `claimEvent`, `claimIdempotent` ve `acquireLock` atomik olmalıdır (tek deyimle
"yoksa ekle" ya da koşullu güncelleme). `findSubscriptionByProviderId` `supersededProviderIds` listesini de arar. `claimEvent(key, at, leaseMs)` kirası
dolmuş `processing` satırını yeniden alabilmelidir; `updateOutbox` ve `removeOutbox` da gereklidir.

### Doğrulanmadı (sandbox'ta denenmeli)

- Kurucu fiyatından liste fiyatına geçiş: iyzico `/upgrade` ucunun `NEXT_PERIOD` değeri, dönen yeni abonelik referansı
  ve Paddle `PATCH /subscriptions/{id}` gövdesi (`do_not_bill`, `discount: null`) belgeye bakılmadan yazıldı; sağlayıcı belgesiyle ve sandbox çağrısıyla doğrulanmalı.
- iyzico başarısız siparişte abonelik durumunun `UNPAID` mi `ACTIVE` + `FAILED` sipariş mi olduğu. İkisi de gecikmiş sayılır.
- iyzico `X-IYZ-SIGNATURE-V3` alan sırası ve IYZWSv2 `uriPath` biçimi (sorgu dizgisi hariç) iyzico belgelerine göre
  yazıldı. Gerçek sandbox çağrısıyla denenmedi.
- iyzico abonelik siparişinin iadesi için `/v2/payment/refund` ucunun abonelik ödeme kimliğini kabul ettiği ve
  `REFUND` webhook türü doğrulanmalı.
- Paddle `adjustments` kısmi iade gövdesi (`type: "partial"`, satır kalemi kimliği) ve `transaction.completed`
  toplamlarının alan adları sandbox'ta doğrulanmalı.
- Paddle kart değiştirme işleminin `origin: "subscription_payment_method_change"` değeri ve sıfır tutarı sandbox'ta doğrulanmalı.
- Yenileme onayı süreleri, metin sürümü ve "belirli süreli yıllık plan" kurgusu **[AVUKAT]** onayına bağlı.
- e-Arşiv iade/iptal kurgusu ve Paddle satışlarının muhasebeleştirilmesi **[MALİ MÜŞAVİR]**.

---

## VoltCAD hesap ve yetki sunucusu (Ü6.1, Ü6.2, Ü6.5, Ü6.7)

Plan: `docs/arastirma/2026-12-21-urunlesme-plani.md` §2, §6.2 madde 12. İstemci: `src/license/*`, `src/ext/license.js`.
Ayrıntılı belge: `docs/features/hesap-yetki.md`.

**Durum:** geliştirme ve test. Üretim dağıtımı, gerçek anahtar, alan adı ve e-posta hizmeti YOK.

## Neler var

| Konu | Uygulama |
|---|---|
| Giriş | OAuth 2.1 yetkilendirme kodu + PKCE (yalnız S256), OpenID Connect (id_token EdDSA). Masaüstü RFC 8252 loopback (`http://127.0.0.1:{port}/callback`), web tam eşleşen yönlendirme. RFC 9207 `iss` yanıt parametresi. |
| Belirteçler | Erişim belirteci opak (15 dk, sunucuda yalnız özeti). Yenileme belirteci her kullanımda döner; eskisi yeniden kullanılırsa aile iptal (RFC 9700). Tek istisna: yanıt ağda kaybolduysa (yeni belirteçlerin hiçbiri kullanılmadıysa) aynı belirteç 2 dakika içinde bir kez yinelenebilir. Kod ikinci kez kullanılırsa o koddan çıkan belirteçler iptal. RFC 7009 iptal uç noktası. |
| Parola | Argon2id (Node ≥ 24.7 `crypto.argon2`, m=19 MiB, t=2, p=1), yoksa scrypt (N=2^17, r=8, p=1). Eski parametreli özet girişte yenilenir. |
| MFA | TOTP (RFC 6238), sır depoda AES-256-GCM ile şifreli (`VOLTCAD_DATA_KEY`), tekrar koruması, 10 tek kullanımlık kurtarma kodu (özetle saklanır). Kapatma, kod yenileme ve hesap silmede kurtarma kodu da kabul edilir. Açma, kapatma ve parola değişimi hesap sahibine e-postayla bildirilir. |
| Kötüye kullanım | IP (IPv6'da /64) / hesap / istemci başına jeton kovası; 15 dk içinde 10 hatalı girişte 15 dk kilit; hesap var/yok bilgisi sızdırılmaz. |
| E-posta | Doğrulama (24 saat; bağlantı o kaydın parolasıyla birlikte geçer, doğrulanmadan oturum açılmaz, doğrulanmayan hesap 7 günde silinir), parola sıfırlama (1 saat), ekip daveti (7 gün). Belirteçler yalnız özetle saklanır. Gönderici arayüzü: `createOutboxMailer` (yalnız geliştirme; dış hizmete gitmez) ya da `VOLTCAD_MAILER_MODULE`. |
| Yasal onay | Kayıtta hizmet koşulları ve KVKK aydınlatması ayrı kutularla onaylanır; sunucu sürüm ve özeti kendi metinleriyle karşılaştırır (`src/legal.js`), kaydı hesapta tutar. Metnin büyük / küçük sürümü değişince `GET /v1/me` → `legal_pending`; deneme onaysız başlamaz (`legal_required`). |
| Diğer hizmetler | Hesap silme ve ekipten çıkarma depoya, hesap silme ödeme birimine iş kutusuyla bildirilir (`src/outbox.js`): hizmet kapalıysa 1 dakikadan 6 saate artan aralıkla, ulaşana kadar yinelenir. |
| Denetim kaydı | Yalnız eklenir, karma zinciri; gizli alanlar yazılmaz; IP /24 (IPv6 /48) kısaltılır; hesap silinince takma ad (zincir bozulmaz). |
| KVKK | `GET /v1/account/export` (md. 11 b), `POST /v1/account/delete` (md. 7), `/account/email` (md. 11 d, düzeltme), ticari ileti onayı ayrı ve varsayılan kapalı. |
| Yetki belirteci | JWS compact, `alg: EdDSA`, `typ: vc-ent+jwt`, `kid`; 24 saat çevrimiçi ömür, 14 gün çevrimdışı tolerans (`grace`), cihaz özeti (`dev`), plan, özellikler, sınırlar. |
| Hizmet belirteci | `POST /v1/entitlements/service-token {audience, device}`: 10 dakika, `typ: vc-svc+jwt`, `aud: voltcad-storage`, talepler `plan, features, limits, seat {team, role} (etkin koltuk), member {team, role} (üyelik), dev`. Sözleşme: `storage/README.md`. |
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

`POST /v1/accounts` gövdesinde `legal` (onay kanıtı) zorunludur. `POST /v1/account/legal {proof}`: eksik onayı sonradan tamamlar.

Tarayıcı sayfaları: `/legal/<kimlik>.html`, `/signup`, `/verify`, `/forgot`, `/reset`, `/invite`, `/account/mfa` (kapatma, yeni kurtarma kodları), `/account/delete`, `/account/email` (adres değiştirme; `/account/email/confirm`),
`/account/subscription` (abonelik, iptal, yenileme onayı; ödeme birimi bağlıysa). Sağlık denetimi: `GET /healthz`.

Yetki: `POST /v1/entitlements/activate`, `POST /v1/entitlements/refresh`, `POST /v1/entitlements/service-token`, `GET /v1/devices`, `DELETE /v1/devices/:id`,
`GET /v1/revocations`, `POST /v1/trial/start`, `POST /v1/trial/extend`.

Ekip: `POST /v1/teams`, `GET /v1/teams/:id`, `POST /v1/teams/:id/invites`, `DELETE /v1/teams/:id/invites/:inviteId`,
`POST /v1/teams/invites/accept`, `PATCH|DELETE /v1/teams/:id/members/:userId`.

Yönetici (yalnız `VOLTCAD_ADMIN_TOKEN` tanımlıysa): `POST /v1/admin/subscriptions`, `POST /v1/admin/teams/:id/subscription`,
`GET /v1/admin/audit/verify`. Ödeme birimi bağlıysa abonelikler `src/billing-bridge.js` ile kendiliğinden işlenir.

## Çalıştırma (yalnız geliştirme)

```sh
cd server
VOLTCAD_DEV=1 node src/main.js          # geçici anahtar, yalnız 127.0.0.1:8787; e-postalar bağlantısıyla konsola yazılır
npm run dev:all                         # hesap + ödeme + depo birlikte, kalıcı veriyle (yukarıda)
node --test tests/*.test.js             # dış hizmet yok
node tools/genkey.mjs ent-2027-01       # anahtar üretimi (özel anahtarı KMS'e koyun)
```

Ortam değişkenleri: `VOLTCAD_STORAGE_URL` + `VOLTCAD_STORAGE_SERVICE_TOKEN` (depodaki `STORAGE_SERVICE_TOKEN` ile aynı),
`VOLTCAD_BILLING=1` + `VOLTCAD_BILLING_DATA_FILE`, `VOLTCAD_LEGAL_DRAFT` (yalnız kapalı sınama), `VOLTCAD_ISSUER`, `VOLTCAD_ENT_KEYS`, `VOLTCAD_WEB_ORIGINS`, `VOLTCAD_WEB_REDIRECTS`, `VOLTCAD_ADMIN_TOKEN`,
`VOLTCAD_DATA_FILE`, `VOLTCAD_DATA_KEY` (base64url 32 bayt; `VOLTCAD_DATA_FILE` varken zorunlu), `VOLTCAD_PORT`, `VOLTCAD_TRUST_PROXY`, `VOLTCAD_SECURITY_CONTACT`. Gizli değerler yalnız ortamdan gelir.

SIGINT / SIGTERM ile düzgün kapanır: yeni bağlantı almaz, süren istekleri bitirir, bekleyen kaydı diske yazar. Disk yazılamazsa
sunucu düşmez, artan aralıkla yeniden dener ve günlüğe yazar.

`VOLTCAD_DEV=1` dışında yasal metinler taslak ya da eksikse sunucu açılmaz (`VOLTCAD_LEGAL_DRAFT=1` kapalı sınama ortamında izin
verir). Ayrıca şunlar yoksa açılmaz (`src/config.js`): `VOLTCAD_ISSUER` (https), `VOLTCAD_ENT_KEYS`,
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
