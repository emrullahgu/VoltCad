# Yapay zekâ ajanı paneli (agent-ui, Dalga 4D)

Sağ paneldeki **Ajan** sekmesi: yapay zekâ ajanıyla sohbet, yanıtın akarak gelmesi, araç adımlarının izlenmesi,
öneri kartı (fark + çizimde vurgu + Uygula / Reddet / Geri al) ve token / maliyet sayacı.

Komut: `AJAN` (takma adlar `AI`, `ASISTAN`, `ASİSTAN`). `Araçlar → Yapay zekâ ajanı` menüsünde "Yapay zekâ ajanı…" olarak da bulunur.

Bu birim çekirdeğin, sağlayıcıların ve gizlilik katmanının üstündeki arayüzdür:
[agent-core](agent-core.md) (döngü, araç kaydı, öneri modeli), [agent-providers](agent-providers.md) (Claude, OpenAI
uyumlu uç noktalar, yerel Ollama), [agent-keys-privacy](agent-keys-privacy.md) (anahtar kasası, gizleme, KVKK rızası),
[agent-tools-cad](agent-tools-cad.md) ve [agent-tools-elec](agent-tools-elec.md) (araçlar).

| Dosya | Görev |
|---|---|
| `src/ui/agent-panel.js` | Saf mantık (DOM yok): sohbet oturumu (`createAgentSession`), durum makinesi (`nextState`), maliyet sayacı (`createCostMeter`), ücret tablosu doğrulama (`normalizePricing`, `priceFor`, `costOf`), bütçe denetimi (`budgetBlock`). |
| `src/ui/agent-proposal.js` | Saf mantık (DOM yok): öneri kartı modeli (`proposalCard`), fark satırları (`proposalDiff`), işlem benzetimi (`simulateOps`), vurgu nesneleri (`previewEntities`). |
| `src/ext/agent.js` | Arayüz: Ajan sekmesi, öneri kartları, çizim kaplaması (vurgu), ayar penceresi, `AJAN` komutu. |
| `src/review/mode.js` | `agentChat` inceleme modunda yasak komutlar listesinde. |
| `tests/agent-ui-logic.test.js` | Kabul testleri (sahte sağlayıcı, ağsız). |

<!-- geliştirici -->`src/ui/agent-*.js` dosyaları adlarına karşın DOM'a dokunmaz; plan dosya adlarını böyle belirlediği için `src/ui/`
altındadır.<!-- /geliştirici --> <!-- geliştirici -->`node --test` ile doğrudan sınanırlar.<!-- /geliştirici -->

## Kullanım

1. `AJANSAGLAYICI` ile bir sağlayıcı ekleyin (yerel Ollama rızasızdır; bulut sağlayıcı için anahtarı `AJANGIZLILIK`
   penceresinden girin).
2. `AJAN` yazın. Panelin üstünden etkin sağlayıcıyı seçin.
3. İletinizi yazıp Enter'a basın (Shift+Enter yeni satır). Yanıt akarak gelir. Araç adımları (⏳ / ✓ / ✗) sohbette görünür.
4. Ajan bir değişiklik önerirse **öneri kartı** çıkar:
   - Başlık, ajanın gerekçesi ve özet (`+eklenen ~değişen −silinen`).
   - Fark: eklenen / silinen nesneler, değişen nesnelerde alan alan önce → sonra değerleri, katman, blok,
     sistem değişkeni ve çizim sırası değişiklikleri.
   - Çizimde vurgu: eklenecekler yeşil, değişenlerin yeni hâli turuncu (eski hâli soluk kesikli), silinecekler kırmızı
     kesikli. "Çizimde göster" vurguya yakınlaştırır. "Öneriyi çizimde vurgula" kutusu vurguyu kapatır.
   - **Uygula**: öneri tek geri alma adımı olarak uygulanır. İşlem günlüğünde `cmd='AGENT'` olarak görünür.
   - **Reddet**: isteğe bağlı gerekçe yazılabilir. Gerekçe bir sonraki iletinizle ajana iletilir.
   - **Geri al**: uygulanan öneri, adımı geri alma yığınının en üstündeyse buradan geri alınabilir. Sonrasında başka
     değişiklik yaptıysanız Ctrl+Z ile adım adım dönün. Ctrl+Z / Ctrl+Y ile geri alınan ya da yinelenen öneri de
     tanınır: kart "geri alındı" / "uygulandı" gösterir ve durum bir sonraki iletinizle ajana bildirilir (adımın geri
     alma ya da yineleme yığınında olup olmadığına bakılır).
   - Belge değişikliği kabul etmezse (yeni geri alma adımı oluşmazsa) öneri uygulanmış sayılmaz, beklemeye döner.
5. **Durdur** ajanı keser. Yarım kalan tur ve o turun önerileri atılır. Bekleyen yarım öneri kalmaz.
6. **Yeni sohbet** geçmişi, sayacı ve bekleyen önerileri temizler. Başka bir çizim açılınca sohbet kendiliğinden sıfırlanır.

"Yalnız okuma" kutusu işaretliyken ajana yalnız okuma araçları verilir. Ajan öneri üretemez.

## Durum makinesi

| Durum | Anlamı |
|---|---|
| `idle` | Hazır. |
| `streaming` | Model yanıtı bekleniyor ya da akıyor. |
| `tool` | Bir araç çalışıyor. |
| `proposal` | Ajan bitti; karar bekleyen öneri var. |
| `error` | Sağlayıcı hatası. Yeni ileti ya da "Kapat" ile çıkılır. |

Geçişler `nextState(durum, olay)` tablosundadır: `send` → `streaming`; `tool` ↔ `tool_done`; bitişte bekleyen öneri
varsa `proposal`, yoksa `idle`; son öneri karara bağlanınca (`decide`) `idle`; `undo` durumu değiştirmez; `cancel`
→ `idle`; `error` → `error`.

Kurallar:

- Ajan çalışırken (`streaming` / `tool`) öneri uygulanamaz, reddedilemez, geri alınamaz. Sonraki araçlar eski belgeyle
  çalışmasın diye bu kısıt vardır.
- Kararlar (uygulandı, gerekçeli ret, geri alındı, çizim değiştiği için bayatladı) bir sonraki kullanıcı iletisinin
  başında modele bildirilir. Gönderilemeyen ileti (önizlemede vazgeçme, sağlayıcı hatası) bu geri bildirimi kaybetmez.
- Kullanıcının önizlemede "Vazgeç" demesi ya da rıza vermemesi hata sayılmaz. Panel "sağlayıcıya veri gönderilmedi"
  der ve ileti yazı kutusuna geri gelir.
- Çizim özeti (`summarizeDrawing`: sayımlar, katman adları, kapsam, seçim özeti; geometri yok) yalnız değiştiğinde
  yeniden gönderilir.
- Belge değişince bekleyen öneriler taranır (`store.refresh`). Dokunduğu hedef değişen öneri `stale` olur ve uygulanmaz.

## Gizlilik (KVKK)

- Panel sağlayıcıyı **yalnız** `agentPrivacy().provider(id)` ile alır. Bu gizleyen sağlayıcıdır:
  - istem, geçmiş ve araç sonuçları gönderilmeden önce gizlenir (ad, telefon, TCKN, e-posta, IBAN, dosya yolu, kendi listeniz);
  - bulut sağlayıcıda ilk kullanımda KVKK aydınlatma metniyle rıza istenir (sağlayıcı + proje başına, varsayılan kapalı);
  - her gönderimde gidecek gövdenin tamamı gösterilir ve onayınız istenir;
  - gönderim yerel denetim kaydına yazılır (`GIZLILIK`).
- Gizlilik katmanı yüklenmemişse panel ham sağlayıcıya (`agentProviders().provider`) **düşmez**; "sağlayıcı yok" der.
- Bu birim kendisi ağa çıkmaz, yeni çıkış hedefi kaydetmez, Electron IPC modülü eklemez.
- `AJAN` inceleme modunda (`VCREVIEW`) yasaktır: sohbet çizim özetini dışarı gönderebilir ve öneri uygular. Sekme
  inceleme modunda açık kalabildiği için oturum da `VCREVIEW=1` iken gönderimi, Uygula'yı ve Geri al'ı reddeder
  (`createAgentSession({blocked})`); geçmiş okunabilir, Reddet serbesttir (belgeyi değiştirmez, dışarı veri göndermez).
- Telemetri yoktur.

## Maliyet sayacı ve bütçe

- Sayaç her çalıştırmanın `usage` değerini (girdi / çıktı token) toplar.
- **Ücret tablosu koda gömülmez**<!-- geliştirici --> (K-A10 açık)<!-- /geliştirici -->. VoltCAD sağlayıcı fiyatlarını içermez ve tahmin etmez. Kullanıcı
  "Ayarlar…" penceresine kendi tablosunu girer:

  ```json
  [{"provider": "*", "model": "model-adi*", "input": 0, "output": 0, "currency": "USD"}]
  ```

  `input` / `output` 1 milyon token fiyatıdır. `model` tam ad ya da `*` ile biten önektir. `provider` sağlayıcı kimliği
  ya da `*` olabilir. Sağlayıcıya özgü satır `*` satırından, tam ad önekten önce gelir. Tablo yoksa yalnız token sayılır
  ve tutar "ücret tablosu girilmedi" diye gösterilir. Fiyatsız kalan tokenler ayrıca belirtilir.
- Sınırlar (bu cihazda saklanır):
  - **İstek başına token bütçesi**: varsayılan 200 000 (agent-core belgesindeki örnek değer). agent-core döngüsü tur
    aralarında denetler; aşılınca ajan `budget` ile durur. 0 sınırsızdır.
  - **Oturum token sınırı** ve **oturum harcama sınırı**: varsayılan kapalı. Sınıra ulaşılınca yeni ileti gönderilmez.
    Harcama sınırı yalnız ücret tablosu girildiyse ve sınırın para birimi tabloda varsa işler (yoksa kayıtta uyarı
    verilir). Para birimi üç harfli ISO kodudur; `₺ $ € £` simgeleri `TRY USD EUR GBP` koduna çevrilir.
  - Oturum sınırları **sohbet başınadır**: "Yeni sohbet" (ya da başka çizim açılması) sayacı sıfırlar. Yeni sohbetten
    önce başlamış bir çalıştırmanın kullanımı, çalıştırma bitince yine sayılır (sağlayıcı faturalamıştır) ve yeni
    sohbetin sayacına eklenir.
  - **Tur sınırı**: varsayılan 8.
- Token sayıları sağlayıcının bildirdiği `usage` değerleridir. Önbellek okuma / yazma tokenleri gibi ek kalemler
  ayrıca sayılmaz; gerçek fatura sağlayıcının hesabındadır (**doğrulanmalı**: sağlayıcı faturasıyla karşılaştırın).

## Duman testi (elle)

2026-12-21'de yapıldı:

- **Web** (`npx vite`): `AJAN` / `AI` sekmeyi açar. Sağlayıcısız iletide "Etkin yapay zekâ sağlayıcısı yok" uyarısı
  çıkar ve ileti kutuya geri gelir. `agentPrivacy` geliştirici konsolundan betikli bir sağlayıcıyla değiştirildi:
  akan yanıt, `propose_changes` araç satırı, öneri kartı (iki LINE + katman farkı), çizimde yeşil vurgu ("0 nesne":
  belge değişmedi), "Çizimde göster", Uygula (2 nesne, tek geri alma adımı), kartta Geri al (0 nesne), gerekçeli
  Reddet ve bir sonraki istekte geri bildirim metni, Durdur (yarım akış soluk, "Durduruldu" bildirimi, ileti kutuya
  geri gelir), Ayarlar penceresi ve ücret tablosu kaydı denendi.
- **Electron** (`npx electron . --user-data-dir=<çalışma kopyası içinde geçici klasör> --remote-debugging-port=…`,
  gerçek profil kullanılmadı): sekme açılır; sağlayıcısız uyarı; yerel Ollama yapılandırmasıyla (sunucu çalışmıyor)
  istek gizleyen sağlayıcı → çıkış kapısı → ana süreç yolundan gider, panel "Sağlayıcı hatası: Ollama: bağlantı
  kurulamadı — net::ERR_CONNECTION_REFUSED" gösterir ve hata durumunda "Kapat" düğmesi çıkar.
- **Denenmedi:** gerçek bir bulut sağlayıcıyla (anahtar gerekir) KVKK rıza diyaloğu ve gönderim önizlemesinin panelden
  açılması; canlı Ollama modeliyle uçtan uca araç çağrısı.

## Bilinen sınırlar

- `render_view` görüntü eki taşınmıyor (agent-tools-cad `RENDER_VIEW_AVAILABLE = false`). Panel görüntü göndermez.
- Uzun sohbetlerde geçmiş kısaltılmaz; tur sınırı ve token bütçesi koruma sağlar. "Yeni sohbet" geçmişi temizler.
- Sohbet geçmişi kalıcı saklanmaz (uygulama kapanınca silinir).
- Vurgu yalnız model alanında çizilir; pafta görünümünde gösterilmez.
- Ajan metin yanıtı düz metin olarak gösterilir (Markdown işlenmez; HTML enjeksiyonu yoktur).
