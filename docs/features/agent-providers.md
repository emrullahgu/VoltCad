# Yapay zekâ ajanı sağlayıcıları (agent-providers, Dalga 4B)

Ajan çekirdeğinin (agent-core) kullandığı model bağlantıları. Üç sağlayıcı türü vardır:

| Tür | Uç nokta | Veri nereye gider |
|---|---|---|
| Anthropic Claude | Messages API (`/v1/messages`, `/v1/models`) | Buluta. Varsayılan kapalı, rıza gerekir. |
| OpenAI uyumlu | Chat Completions (`/chat/completions`, `/models`). Taban adres ayarlanır: OpenAI, Azure OpenAI, LM Studio, llama.cpp, vLLM … | Adres bu bilgisayarsa makineden çıkmaz. Değilse rıza gerekir. |
| Ollama | `/api/chat`, `/api/tags` (varsayılan `http://127.0.0.1:11434`) | Bu bilgisayar. Rıza sorulmaz. |

Komut: `AJANSAGLAYICI` (diğer adlar: `AJANSAĞLAYICI`, `AIPROVIDER`, `LLMPROVIDER`). Menüde "Yapay zekâ sağlayıcıları…".
Buradan sağlayıcı eklenir, anahtar girilir, model listesi getirilir ve bağlantı denenir. Sohbet paneli `AJAN` komutuyla açılır ([agent](agent.md)).

## Kullanıcı kararları (plan §6, K-A1 / K-A2)

- Kullanıcı kendi API anahtarını getirir.
- Bulut kullanımı varsayılan kapalıdır. Rıza sağlayıcı ve proje başına verilir. Proje anahtarı kayıtlı çizimde tam dosya yoludur (aynı adlı iki klasördeki projeler ayrıdır). Kaydedilmemiş çizimde oturuma özgü rastgele kimlik ve çizim sayacıdır: bir yeni çizime verilen rıza sonraki yeni çizimleri kapsamaz (`createProjectScope`).
- Model kimlikleri koda gömülmez. Liste sağlayıcının model uç noktasından okunur, kullanıcı seçer. <!-- geliştirici -->Kaynaklarda model adı geçmediğini bir test denetler.<!-- /geliştirici -->
- SDK kullanılmaz. Üç sağlayıcı da aynı `fetch` yolunu kullanır. Yeni bağımlılık yoktur.

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/agent/providers/common.js` | Hata sınıfı ve eşleme, SSE / NDJSON ayrıştırıcıları, akış okuyucu |
| `src/agent/providers/anthropic.js` | Messages API: istek gövdesi, SSE birleştirici, model listesi (sayfalı) |
| `src/agent/providers/openai-compat.js` | Chat Completions: `tool_calls` birleştirme, `finish_reason` eşleme |
| `src/agent/providers/ollama.js` | `/api/chat` NDJSON, `/api/tags` |
| `src/agent/providers/mock.js` | Sahte sağlayıcı, sahte yanıt ve sahte `send()` (testler, agent-eval) |
| `src/agent/providers/transport.js` | Anahtar deposu arayüzü, web ve masaüstü taşıma katmanı |
| `src/agent/providers/index.js` | Yapılandırma, çıkış hedefi tanımı, sağlayıcı yöneticisi |
| `electron/ipc/agent.cjs` | Ana süreç: anahtar (bellekte), `net.fetch` ile istek, akış olayları |
| `src/ext/agent-providers.js` | Arayüz ve uygulama kurulumu |
| `src/ext-api.js` | `agentProviders()` / `setAgentProviders()` (ekle-çık bloğu) |

## Veri akışı ve çıkış kapısı

Sağlayıcı modülleri ağa doğrudan çıkmaz. <!-- geliştirici -->Kendilerine verilen `send()` işlevini çağırırlar.<!-- /geliştirici --> Anahtarı da görmezler: istekte yalnız
kimlik şeması (`x-api-key`, `bearer`, `api-key`, `none`) bulunur.

**Web.** Anahtar sayfa belleğindedir. İstek `egressSend` ile gider: köken denetimi, CSP, rıza, önizleme, `fetch`, denetim kaydı.
Yanıt gövdesi akış olarak okunur. CSP'de olmayan bir adres (ör. kurum içi OpenAI uyumlu sunucu) web sürümünde açık bir hata
iletisiyle reddedilir; masaüstünde kullanılabilir.

**Masaüstü.** Anahtar ana süreçte durur, oluşturucu tutmaz. Kapı mantığı aynı `createEgressGate` ile taşıma başına bir kez kurulan
bir kapı örneğinde çalışır (istek başına kurulmaz: kapı paylaşılan rıza deposuna kalıcı abone olur; her istekte kurulsaydı her
istek bir dinleyici ve onunla isteğin gövdesini bellekte bırakırdı). Kapının tek taşıma işlevi isteği iç başlıktaki
(`x-voltcad-agent-call`) kimlikle o çağrının teline eşler; başlık ağa gitmez, kayıt istek bitince silinir. Bu örnek GIZLILIK ekranının kullandığı rıza deposunu, denetim kaydını ve diyalogları paylaşır; rıza, önizleme ve
kayıt aynıdır. Yalnız tel farklıdır: onaydan sonra ana süreç izin listesi güncellenir ve istek `agent.request` ile ana süreçte
yapılır. Ana süreç:

- `electron/ipc/egress.cjs` izin listesini yeniden denetler (rızasız kökene istek atılmaz);
- oluşturucunun gönderdiği kimlik başlıklarını siler, anahtarı kendisi ekler;
- anahtarı YALNIZ bağlı olduğu kökene ekler: `setKey` anahtarı sağlayıcının kökenine ve şemasına bağlar. İzin listesinde olsa da
  başka bir kökene (ör. rıza verilmiş katalog / GitHub adresleri, loopback) o sağlayıcı adına istek `NOT_ALLOWED` ile reddedilir ve
  ağ çağrılmaz. Şema hep saklanan şemadır; `request.auth` yalnız "anahtar bekliyorum" ipucudur. Var olan anahtarı başka kökene
  yeniden bağlayan çağrı yoktur: sağlayıcının adresi ya da şeması değişince yönetici anahtarı siler, yeniden girilmesi gerekir;
- yönlendirmeye izin vermez (`redirect: 'error'`), çerez göndermez;
- yanıtı `head` ve `chunk` olaylarıyla akıtır; yanıtta anahtar geçerse (parça sınırına bölünmüş olsa da) `t('[gizli]')` yazar.

Her gönderimden önce önizleme gösterilir (egress-gate kuralı). Önizlemede istek gövdesi (sistem istemi, geçmiş, araç sonuçları)
görünür. Anahtar gövdede değildir.

<!-- geliştirici -->

### Electron IPC (`agent` ad alanı)

| Yöntem | Yük | Dönüş |
|---|---|---|
| `setKey` | `{provider, key, origin, auth: x-api-key/bearer/api-key}` | `{set: true}` |
| `clearKey` | `{provider}` | `{set: false}` |
| `hasKey` | `{provider}` | `{set}` |
| `request` | `{id, provider, url, method: GET/POST, headers, body, auth, stream}` | `{ok, status, headers, chunks}` |
| `abort` | `{id}` | `{aborted}` |
| `status` | `null` | `{providers, inflight}` |

Olaylar: `head {id, status, headers}`, `chunk {id, seq, text}`. Anahtar hiçbir dönüşte ve olayda yoktur (test: "IPC: anahtar ana
süreçte kalır").

<!-- /geliştirici -->

<!-- geliştirici -->

### Anahtar deposu arayüzü (4C agent-keys-privacy için)

```
{ get(id) → dize | null | Promise, set(id, key, {origin, auth}), has(id) → bool | Promise, clear(id), clearAll?(), inMain?: bool }
```

`AJANSAGLAYICI` penceresinde girilen anahtar yalnız bellekte tutulur. Uygulama kapanınca silinir. Yapılandırma `voltcad.agent.providers`
anahtarıyla localStorage'a anahtarsız yazılır. Kalıcı ve şifreli saklama `AJANGIZLILIK` penceresindedir
([agent-keys-privacy](agent-keys-privacy.md)). Masaüstü kasası (`electron/ipc/secrets.cjs`) ana süreçte
`setKeyResolver(async (provider) => ({key, origin, auth}) | null)` ile bağlanır (bağsız düz dize kabul edilmez); arayüz anahtarı
`manager.setKey(id, key)` ile girer, bağ yapılandırmadan üretilir.

<!-- /geliştirici -->

<!-- geliştirici -->

## Sağlayıcı sözleşmesi

agent-core sözleşmesini uygular (`src/agent/loop.js` başlığı):

```
provider.complete({system, messages, tools, maxTokens}, {signal, onEvent}) → {stop, content, usage, model, refusal?}
provider.listModels({signal}) → [{id, label, created?, maxInputTokens?, maxOutputTokens?}]
```

Akış olayları: `text_delta`, `tool_use_start`, `tool_input_delta`, `thinking_delta` (yalnız Anthropic), `refusal`.

### Durdurma nedenleri

| Nötr | Anthropic `stop_reason` | OpenAI `finish_reason` | Ollama `done_reason` |
|---|---|---|---|
| `end_turn` | `end_turn` | `stop` | `stop` |
| `tool_use` | `tool_use` | `tool_calls`, `function_call` (ya da araç çağrısı varken herhangi biri) | araç çağrısı varsa |
| `max_tokens` | `max_tokens`, `model_context_window_exceeded` | `length` | `length` |
| `refusal` | `refusal` (+ `stop_details` → `refusal: {category, explanation}`) | `content_filter`, ya da yalnız `delta.refusal` metni | — |
| `stop_sequence`, `pause_turn` | aynı adlarla | — | — |

Akış `message_stop` / `[DONE]` / `done:true` gelmeden biterse `stream` hatası verilir. Yarım araç girdisi döngüye gitmez.

<!-- geliştirici -->

### Hata kodları (`err.code`)

`auth` (401), `permission` (403), `not_found` (404), `too_large` (413), `rate_limit` (429; `err.retryAfter` saniye),
`quota` (429 `insufficient_quota`, 402), `overloaded` (529 / 503), `timeout` (408 / 504), `bad_request` (400 / 422),
`server` (5xx), `network`, `stream`, `protocol`, `no_key`, `no_model`, `no_consent`, `cancelled` (iptal ya da önizlemede
"Vazgeç"), `csp`, `origin`, `no_gate`. Otomatik yeniden deneme yoktur: her deneme yeni bir önizleme açardı.

<!-- /geliştirici -->

<!-- /geliştirici -->

## Sağlayıcıya özgü notlar

**Anthropic.** `anthropic-version` varsayılanı `2023-06-01` (ayarlanabilir). Web'de `anthropic-dangerous-direct-browser-access`
başlığı eklenir (tarayıcıdan doğrudan erişim için CORS). `tool_choice` varsayılan olarak gönderilmez (auto). Zorlanmış `any` /
`tool` güncel bazı modellerde 400 döndürür ve düşünme açıkken desteklenmez; bu yüzden kullanılmaz. Hangi modellerin reddettiği
**doğrulanmalı**. `strict: true` araç tanımının üst düzey alanıdır ve şemada `additionalProperties: false` + `required` ister;
varsayılan kapalıdır. Güncel modellerde düşünme açıktır. Yanıttaki `thinking` / `redacted_thinking` blokları (imzalarıyla) sınırlı bir
önbellekte tutulur ve aynı asistan iletisi geri geldiğinde değiştirilmeden gönderilir. agent-core nötr biçimi bu blokları
taşımadığı için gerekir. Model listesi `limit` / `after_id` / `has_more` ile sayfalanır; `max_input_tokens` ve `max_tokens`
alanları varsa gösterilir.

**OpenAI uyumlu.** Bölünmüş `arguments` parçaları `index`'e göre birleşir. Aynı `index`'te yeni bir `id` yeni çağrı sayılır (bazı yerel
sunucular `index`'i hep 0 gönderir). Token sınırı alanı `api.openai.com` için `max_completion_tokens`, diğer sunucularda
`max_tokens`; `maxTokensParam` ile değiştirilir. `stream_options.include_usage` varsayılan açıktır; desteklemeyen sunucu için
`streamUsage: false`. Azure için `auth: 'api-key'` ve gerekirse `apiVersion` (sorgu parametresi). OpenAI'da `is_error` alanı yoktur;
hatalı araç sonucu `ERROR: ` önekiyle gider.

**Ollama.** Araç çağrıları kimliksiz gelirse oturum boyunca benzersiz `ollama_…` kimliği üretilir (OpenAI uyumlu
yolda `call_…`; sohbet ortasında Anthropic'e geçilince geçmişte yinelenen kimlik olmaz). Araç sonucu `tool_name` alanıyla döner. Uzak bir Ollama
ters vekil arkasındaysa `auth: 'bearer'` seçilebilir. Bu durumda adres loopback olmadığı için rıza sorulur.

## Testler

`tests/agent-providers.test.js` ağsız çalışır. Kayıtlı SSE / JSON / NDJSON akışları belirlenimci olarak rastgele parçalara bölünür.
Satır sınırları parça sınırına denk gelmez. Kapsam:

- akış normalleştirme, bölünmüş ve paralel araç girdisi, kullanım toplama;
- `refusal`, `max_tokens`, `model_context_window_exceeded`, akış içi hata, yarıda kesilen akış;
- 401 / 403 / 404 / 413 / 429 (Retry-After) / kota / 529 / 500 eşlemesi;
- model listesi (Anthropic sayfalı, OpenAI / Azure, Ollama);
- rıza yokken, önizleme iptal edilince ve anahtar eksikken sahte ağda 0 çağrı; rıza başka projeye taşmaz; Ollama rızasız;
- web CSP dışı köken ağsız reddedilir;
- Electron IPC: anahtar olaylarda ve yanıtlarda yok, istek başlığında var, yönlendirme kapalı, izin listesi dışı istek yok;
- masaüstü uçtan uca: agent-core `runAgent` iki tur (araç çağrısı → sonuç → metin), rıza bir kez, her gönderim denetim kaydında;
- iptal (web akışı ve ana süreç isteği).

### Canlı deneme (elle)

Canlı testler otomatik çalışmaz. Elle denemek için:

1. Uygulamayı geçici bir profille açın: `npx electron . --user-data-dir=<çalışma klasörü içinde geçici klasör>`.
2. `AJANSAGLAYICI` → sağlayıcı ekleyin, anahtarı girin, "Modelleri getir", bir model seçin, "Bağlantıyı dene".
3. İlk istekte rıza diyaloğu, her istekte önizleme gelmeli. GIZLILIK → denetim kaydında `agent:<kimlik>` satırları görünmeli.

## Sınırlar

- `AJANSAGLAYICI` penceresinde girilen anahtar oturumluktur. Kalıcı ve şifreli saklamak için anahtarı `AJANGIZLILIK` penceresinde girin.
- Web'de kapı `fetch`'e iptal sinyali geçirmez. İptal yanıt okuyucusunu kapatır, bağlantı böyle kesilir.
- Her istekte önizleme gösterilir. Uzun ajan oturumlarında bu çok sayıda onay demektir. Önizleme politikası egress-gate ve
  agent-keys-privacy birimlerinindir.
- Programla hazır fiyat gelmez. Token ve harcama sınırı ile kendi ücret tablonuz `AJAN` → Ayarlar penceresinde girilir ([agent.md](agent.md)).
- Düşünme bloğu önbelleği sağlayıcı nesnesi başınadır (64 ileti). Uygulama yeniden açılınca eski geçmişin düşünme blokları
  gönderilmez; API'nin bu durumda nasıl davrandığı modele göre değişir: **doğrulanmalı**.
