# Ajan çekirdeği (Dalga 4A, agent-core)

<!-- geliştirici -->

Yapay zekâ ajanının sağlayıcıdan bağımsız çekirdeği. Arayüz, sağlayıcılar ve araçlar sonraki birimlerdedir
(agent-providers, agent-tools-cad, agent-tools-elec, agent-ui). Bu birim ağa çıkmaz ve hiçbir veri göndermez.

## Dosyalar

| Dosya | Görev |
|---|---|
| `src/agent/schema.js` | Mini JSON Schema doğrulayıcı (ajv yok), şema denetimi (`lintSchema`), araç girdisi çözümü (`parseToolInput`). |
| `src/agent/registry.js` | Araç kaydı (`createToolRegistry`, uygulama geneli `agentToolRegistry`). |
| `src/agent/loop.js` | Ajan döngüsü (`runAgent`), tek araç çağrısı (`executeToolCall`), kullanıcı iletisi (`userMessage`). |
| `src/agent/proposals.js` | Öneri deposu (`createProposalStore`), onaylı uygulama (`applyProposal`), geri bildirim (`proposalFeedback`). |
| `src/agent/context.js` | Belge karması (`docHash`), çizim özeti (`summarizeDrawing`), salt okunur görünüm (`makeDocView`), sonuç kırpma. |
| `src/agent/prompt-tr.js` | Türkçe sistem istemi (`buildSystemPrompt`) ve bağlam bloğu (`buildContextText`). |
| `src/ext-api.js` | `registerAgentTool(def)` kancası (ekle-çık blok). |
| `src/plugin-host.js` | `agent-tools` izin adı (yüksek risk). **Ayrılmış** (`reserved: true`): protokol yöntemi gelene dek (4D, K-A9) manifestte reddedilir; böylece anlamı sonradan değişecek bir izne önceden onay verilemez. |
| `tests/agent-core.test.js` | Kabul testleri (sahte sağlayıcı, ağsız). |

Bütün modüller DOM'suzdur ve `node --test` ile doğrudan sınanır.

## Güvenlik ilkeleri

- Ajan çizimi doğrudan değiştiremez. Değişiklik isteyen araç `propose` türündedir ve yalnız **öneri** üretir.
- Öneri yalnız kullanıcı "Uygula"ya basınca, `applyProposal(store, id, doc, {approved: true})` ile uygulanır.
  Uygulama tek geri alma adımıdır. İşlem günlüğüne `cmd='AGENT'` ile düşer.
- Ajanın çağırabileceği bir "uygula" aracı yoktur. Kayıt, `apply` türünü ve adında
  `apply`, `commit`, `execute`, `exec`, `eval`, `uygula` sözcüğü geçen araçları reddeder.
- Araçlar belgeye değil, salt okunur görünüme (`ctx.view`) erişir. Ek olarak bir **hata yakalayıcı** vardır
  (kum havuzu değildir; eklenti araçlarının yalıtımı plugin-host Worker'ındadır):
  - `tool.run` çağrısının **eşzamanlı** bölümünde yapılan commit'ler kesinlikle araca aittir: geri alınır,
    aracın geri aldığı kullanıcı adımları yinelenir, kullanıcının yineleme yığını eski hâline döner. Modele
    "geri alındı" hatası döner. Tam geri dönülemezse "geri alınamadı" denir.
  - **Eşzamansız** bölümde (araç `await` ederken) belgeye gelen commit'ler kullanıcının çizimi de olabilir; araca
    atfedilemez. Hiçbir şey geri alınmaz, yineleme yığınına dokunulmaz; yalnız `concurrentChange` bildirilir
    (döngüde `doc_changed` olayı). `await` sonrasında belgeyi değiştiren hatalı bir araç bu yüzden yakalanmaz.
  - Commit'siz yerinde değişiklik (`doc.layers.get(x).color = …`) geçmişte görünmez; yalnız `verifyHash: true`
    (hata ayıklama / test, O(N)) açıkken `docHash` ile yakalanır ve "geri alınamadı" bildirilir.
- Çizim içeriği ve araç çıktıları veridir, talimat değildir. Sistem istemi bunu modele açıkça söyler.

## Araç tanımı

```js
import { registerAgentTool } from '../ext-api.js';

registerAgentTool({
  name: 'find_entities',          // ^[a-zA-Z][a-zA-Z0-9_-]{0,63}$
  kind: 'read',                   // 'read' | 'propose'
  description: 'Katmana göre nesne bulur.',
  input_schema: { type: 'object', properties: { layer: { type: 'string' } }, required: ['layer'], additionalProperties: false },
  run: async (input, ctx) => ctx.view.query({ layer: input.layer }).map((e) => ({ uid: e.uid, type: e.type })),
  // isteğe bağlı: title, source, maxResultBytes (32 KB), timeoutMs (30 s)
});
```

`propose` aracı `{ops, label?, rationale?}` döndürür. `ops`, İşlem API v1 biçimindedir (`src/ops.js`).
Çekirdek listeyi `dryRun` ile doğrular. Geçersizse modele `is_error: true` döner. Geçerliyse bir öneri açılır ve
modele `{proposal_id, status: 'pending_user_approval', summary, …}` döner.

`ctx.view` yöntemleri: `query(filter)`, `count(filter)`, `entity(uid)`, `layers()`, `blockNames()`, `getvar(name)`,
`selection()`, `summary()`, `dryRun(ops)`, `hash()`.

Desteklenen şema sözcükleri: `type`, `enum`, `const`, `properties`, `required`, `additionalProperties`,
`min/maxProperties`, `items`, `min/maxItems`, `uniqueItems`, `min/maxLength`, `pattern`, `minimum`, `maximum`,
`exclusiveMinimum`, `exclusiveMaximum`, `multipleOf`, `anyOf`, `oneOf`, `allOf`, `not` ve açıklama sözcükleri.
Bilinmeyen sözcük (ör. `$ref`) kayıtta hatadır. Böylece modelin varsaydığı ama bizim denetlemediğimiz kısıt kalmaz.

## Döngü

```js
const r = await runAgent({
  provider, tools: agentToolRegistry, proposals: store, doc,
  system: buildSystemPrompt({ tools: agentToolRegistry.list(), replyLanguage: 'Türkçe' }),
  messages: [userMessage('Kablo katmanındaki nesneleri say', { context: buildContextText(summarizeDrawing(doc)) })],
  maxTurns: 8, signal, onEvent, budget: { maxTokens: 200000 },
});
// r.status: 'done' | 'max_turns' | 'cancelled' | 'refusal' | 'max_tokens' | 'budget' | 'error'
```

- Sağlayıcı sözleşmesi ve nötr ileti biçimi `src/agent/loop.js` başındaki açıklamadadır.
- Geçersiz JSON, şema dışı girdi, bilinmeyen araç, araç istisnası ve zaman aşımı modele `is_error: true` ile döner.
  Döngü sürer.
- Tur sınırında (`maxTurns`) döngü `max_turns` ile durur.
- İptalde (`AbortSignal`) yarım tur geçmişten atılır. O turda açılan öneriler `cancelled` olur. Bekleyen yarım öneri kalmaz.
- `max_tokens` ya da `refusal` yanıtındaki yarım araç çağrıları geçmişe girmez.
- Geçmiş her durumda geçerlidir: her `tool_use` bloğunun bir `tool_result` karşılığı vardır.
- Bütçe isteğe bağlıdır (`budget.maxTokens`). Ücret tablosu çekirdekte yoktur (K-A10 açık).

## Öneri yaşam döngüsü

`pending` → `applied` | `rejected` | `stale` | `cancelled`.

- `stale`: önerinin dokunduğu bir hedef öneriden sonra değişti. Uygulanmaz. `store.refresh(doc, {vars?})` bekleyen
  önerileri tarar. Parmak izleri (`p.fingerprints`) her hedefi kapsar: `entities` (mod/del UID'leri), `layers`
  (katman tanımı ya da `'yok'`), `blocks` (blok tanımı ya da `'yok'`), `vars` (setvar değeri), `order` (çizim
  sırası UID listesi; herhangi bir nesne eklenip silinince de bayatlar). Eklenecek UID'ler başka yoldan eklenmişse
  de bayatlar. Uygulama değişken bağdaştırıcısının tanımadığı bir değişkeni denetleyemez.
- Ret gerekçesi `proposalFeedback(p)` ile modele döner. `userMessage(text, {decided: [p]})` bunu iletinin başına ekler.
- Eklenecek nesnelere UID öneri anında verilir. Önizleme vurgusu ve uygulama aynı UID'leri kullanır.

## Gizlilik

Bu birim ağ çağrısı yapmaz. `summarizeDrawing` geometri göndermez; yalnız sayım, katman adı, kapsam ve seçim
özeti üretir. Katman adları da kişisel veri içerebilir. Gizleme `opts.redact` kancasıyla agent-keys-privacy
biriminde yapılır. Bulut sağlayıcılar varsayılan kapalıdır ve sağlayıcı + proje başına rıza ister (K-A1).

## Bilinen sınırlar

- Karma (`cyrb53`) kriptografik değildir. Yalnız değişiklik tespiti içindir.
- Geçmiş (`messages`) boş metin bloğu içermez: boş model yanıtı geçmişe yazılmaz, boş `userMessage` yer tutucu
  metin alır. Bu yüzden art arda iki `user` iletisi olabilir; desteklemeyen sağlayıcı birleştirir.
- Sistem istemi Türkçedir ve çevrilmez (modele gider). Yanıt dili `replyLanguage` ile bildirilir.
