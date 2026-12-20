# Ajan CAD araçları (agent-tools-cad, Dalga 4B)

Yapay zekâ ajanının çizimle çalışan dar araç takımı. Çekirdek (döngü, araç kaydı, öneri modeli) `agent-core`
birimindedir ([agent-core](agent-core.md)); bu birim yalnız araçları ekler. Ağa çıkmaz. Araçlar çizimi doğrudan
değiştirmez: değişiklik isteyen araçlar **öneri** üretir, öneri yalnız kullanıcı "Uygula"ya basarsa tek geri alma
adımı olarak uygulanır (işlem günlüğünde `cmd='AGENT'`).

| Dosya | İçerik |
|---|---|
| `src/agent/tools/cad-read.js` | Okuma ve bulma araçları, token bütçesi yardımcıları (`fitRows`, `compactEntity`). |
| `src/agent/tools/cad-propose.js` | `check_changes` (dryRun) ve `propose_changes`; atomik UID denetimi (`invalidUidRefs`). |
| `src/agent/tools/cad-lisp.js` | `propose_lisp`: AutoLISP kodunu çizimin kopyasında korumalı çalıştırır, farkı öneriye çevirir. |
| `src/agent/tools/cad-boq.js` | `get_boq`: çizim metrajı (boy, adet) ve pano projesi metrajı (`src/boq.js`). |
| `src/agent/tools/cad-view.js` | `render_view`: görünüm görüntüsü (SVG → PNG), ayrı egress-gate rızası, görüntü ek deposu. |
| `src/ext/agent-tools-cad.js` | Araçların uygulama geneli kayda eklenmesi, `AJANARACLARI` diyaloğu, SVG → PNG çevirici. |
| `tests/agent-tools-cad.test.js` | Kabul testleri (ağsız). |

## Araçlar

| Ad | Tür | Ne yapar |
|---|---|---|
| `get_drawing_summary` | okuma | Birim, nesne sayısı, tip sayımları, katmanlar, kapsam, seçim. |
| `find_entities` | okuma | Süzgeçle nesne bulma: `type`, `layer`, `block` (AutoCAD wcmatch kalıbı), `text` (TEXT/MTEXT/öznitelik alt dizgisi, Türkçe büyük/küçük harf), `color`, `bbox`, `uids`, `selected`; `offset`/`limit` sayfalama, `count_only`. |
| `get_entities` | okuma | UID listesiyle (en çok 50) nesnelerin tüm özellikleri; uzun diziler kısaltılır (`<alan>_total`). |
| `list_layers` | okuma | Katmanlar, durumları ve nesne sayıları. |
| `list_blocks` | okuma | Blok tanımları ve yerleşim (INSERT) sayıları. |
| `check_changes` | okuma | İşlem API v1 listesini çizimi değiştirmeden dener. |
| `propose_changes` | öneri | İşlem listesini öneri olarak sunar. |
| `propose_lisp` | öneri | Korumalı LISP ile öneri. |
| `get_boq` | okuma | Metraj. |
| `render_view` | okuma | Görünüm görüntüsü (ayrı rıza). |

Araç açıklamaları ve şema metinleri modele gönderilir; arayüz dizgisi değildir, bu yüzden `t()` ile sarılmaz
(`prompt-tr.js` ile aynı ilke). Araç başlıkları ve kullanıcının da gördüğü hata iletileri çevrilir.

## Token bütçesi

Her araç çıktısı `fitRows` ile `TOKEN_BUDGET` (4000 token, ≈ 3,5 karakter/token kestirimi: `estimateTokens`) içine
sığdırılır. Sığmayan satırlar atılır, çıktı `truncated: true` ve (bulma aracında) `next_offset` taşır; model daha dar
süzgeç ya da `offset` ile devam eder. `limitResult` kırpması (24 KB) yalnız son güvenlik ağıdır; testler büyük çizimde
bunun devreye girmediğini denetler. Kestirim kabadır: Türkçe metinde gerçek token sayısı daha yüksek olabilir
(sağlayıcının sayacıyla **doğrulanmalı**).

`find_entities` ve sayımlar görünümün `count({where})` geçişiyle bütün çizimi tek geçişte tarar; görünümün 500 nesnelik
sorgu sınırı sayfalamayı kısıtlamaz.

## Öneri ve atomiklik

`propose_changes` önce bütün UID başvurularını denetler: `mod` / `del` işlemlerinin UID'si geçerli biçimde olmalı ve
çizimde (ya da aynı listede daha önce `{op:'add', uid}` ile eklenmiş olarak) bulunmalıdır; listede daha önce silinen
UID'ye sonradan başvurulamaz. Tek hatada liste bütünüyle reddedilir, öneri açılmaz. Ardından görünümün dryRun'ı
(`src/ops.js applyOps`, atomik) çalışır; çekirdek öneriyi açarken bir kez daha doğrular.

## Korumalı LISP (`propose_lisp`)

- Kod çizimin **kopyasında** (`sandboxDoc`: nesneler, katmanlar, bloklar, çizgi tipleri, belge değişkenleri) çalışır.
  Asıl belgeye hiçbir yol yoktur.
- Kopyadaki fark İşlem API listesine çevrilir: silinen → `del`, değişen → `mod` (UID aynı), yeni → `add`, yeni ya da
  değişen katman → `layer`, LTSCALE / INSUNITS / PSLTSCALE → `setvar`. Çizim sırası ve bloklar öneriye girmez.
- Süre sınırı varsayılan 2 s (`timeout_ms` ile en çok 10 s). LISP değerlendirmesi yalnız mikro görevlerle ilerlediği
  için zamanlayıcıyla kesilemez; denetim yorumlayıcının içinde, her 256 değerlendirmede bir yapılır. Ayrıca adım sınırı
  (2·10⁶), iptal sinyali, en çok 2000 yeni nesne ve 1 MB dize sınırı vardır.
- Kapalı: `COMMAND` / `VL-CMDF` / `COMMAND-S`, etkileşim (`GETPOINT`, `GETSTRING`, `ENTSEL`, seçim isteyen `SSGET`),
  dosya G/Ç, `LOAD`, `STARTAPP`; eklenti LISP kurucuları (`registerLispInstaller`) kopyaya uygulanmaz. `SSGET "I"`
  kullanıcının seçimini görür. Belge dışı `SETVAR` yalnız oturum içi geçici tabloya yazılır.
- Kod değişiklik yapmazsa öneri açılmaz; `PRINC` çıktısı hata iletisinde modele döner (hesap için de kullanılabilir).
- UID'si olmayan kaynak nesneler (eski belgeler) kopyada UID alır ama öneriye girmez: asıl belgede başvurulamazlar.
- **K-A5 kararı verilmedi** (planda kalın öneri yok). Araç varsayılan **açık** tutuldu, çünkü belgeyi değiştirmez ve
  sonucu yalnız öneridir; `AJANARACLARI` diyaloğundan kapatılabilir (`localStorage` `voltcad.agentTools`).

## Metraj (`get_boq`)

- `drawing`: LINE, ARC, CIRCLE, LWPOLYLINE/POLYLINE2D (bulge yayları kesin), diğer eğriler (SPLINE, ELLIPSE,
  POLYLINE3D) ayrıklaştırılmış yolla; katman, tip ya da katman+tip gruplarıyla boy ve adet. Blok adetleri MINSERT için
  sütun × satır (`src/count.js` kuralı); anonim bloklar sayılmaz. Boylar çizim birimindedir; `$INSUNITS` biliniyorsa
  metre karşılığı da verilir (kod tablosu DXF başlık değişkeni tanımından).
- `project`: pano projesinden `src/boq.js projectBoq` çıktısı ve notları (kablo boyları pano cetvelindeki L değerleri,
  paralel hatlarda n·L). Araç yeni mühendislik sayısı üretmez.

## Görünüm görüntüsü (`render_view`) ve gizlilik

- K-A4 ("ayrı rızayla, varsayılan kapalı"): araç, sağlayıcının kendi çıkış izninden **ayrı** bir egress-gate hedefi
  (`agent-render-view`, tür `image`, kapsam proje) için rıza ister. Rıza yoksa hiçbir şey çizilmez, araç hata döner.
  Sağlayıcı hedefine verilen rıza bu hedefi açmaz; rıza proje başınadır (kapsam: belge UID'si, yoksa dosya adı).
- İzin `AJANARACLARI` diyaloğundan verilir / geri alınır; Gizlilik sekmesinde (GIZLILIK) hedef listesinde de görünür.
- Metinler varsayılan olarak çizilmez (`include_text`; KVKK md. 4(2)(ç) ölçülülük / veri en aza indirme).
- Akış: `viewToSvg` (saf; görünür ilkeller, açık renkler beyaz zeminde siyaha) → `rasterize` (arayüz; SVG → PNG,
  CSP `img-src data:`) → ek deposu (`viewAttachments`). Araç sonucu yalnız ek kimliği ve boyutları içerir; base64
  veri token bütçesine girmez.
- **Bütünleştirme noktası:** görüntüyü sağlayıcı isteğine ekleyen taraf (agent-providers / agent-ui)
  `takeViewAttachments(ids)` ile alır ve gönderimi kendi egress-gate hedefinden (önizleme + denetim kaydı) yapar. Bu
  birim gönderim yapmaz; bu yüzden görüntü üretimi denetim kaydına ayrıca yazılmaz.
- Uzun kenar 256–1568 px; üst sınır sağlayıcıların önerdiği görüntü boyutuyla uyumlu seçildi (**doğrulanmalı**:
  sağlayıcı belgesi değişebilir).

## Komut

| Komut | İş |
|---|---|
| `AJANARACLARI`, `AJANARAÇLARI`, `AGENTTOOLS` | Araç listesi, korumalı LISP aç/kapa, render_view görüntü izni (bu proje). |

## Sınırlar

- Araç kodu belgeyi okurken asıl `CadDocument`'a (`getHost().doc`) erişir (LISP kopyası, metraj sembol sayımı, görüntü
  ilkelleri). Yazma yolu yoktur; çekirdeğin eşzamanlı belge koruması (`executeToolCall`) ayrıca devrededir.
- LISP alt kümesi `src/lisp.js`'in yerleşik işlevleridir; VLISP / ActiveX (`vla-*`) kopyada yoktur.
- Token kestirimi ve görüntü boyut sınırı sağlayıcıya göre **doğrulanmalı**.
