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
| `render_view` | okuma | Görünüm görüntüsü (ayrı rıza). **Şimdilik kayıtlı değil**: aşağıdaki "Durum" maddesine bakın. |

<!-- geliştirici -->Araç açıklamaları ve şema metinleri modele gönderilir; arayüz dizgisi değildir, bu yüzden `t()` ile sarılmaz
(`prompt-tr.js` ile aynı ilke).<!-- /geliştirici --> Araç başlıkları ve kullanıcının da gördüğü hata iletileri çevrilir.

## Token bütçesi

Her araç çıktısı `fitRows` ile `TOKEN_BUDGET` (4000 token, ≈ 3,5 karakter/token kestirimi: `estimateTokens`) içine
sığdırılır. Sığmayan satırlar atılır, çıktı `truncated: true` ve (bulma aracında) `next_offset` taşır; model daha dar
süzgeç ya da `offset` ile devam eder. `limitResult` kırpması (24 KB) yalnız son güvenlik ağıdır; testler büyük çizimde
bunun devreye girmediğini denetler. Kestirim kabadır: Türkçe metinde gerçek token sayısı daha yüksek olabilir
(sağlayıcının sayacıyla **doğrulanmalı**).

`find_entities` ve sayımlar görünümün `count({where})` geçişiyle bütün çizimi tek geçişte tarar; görünümün 500 nesnelik
sorgu sınırı sayfalamayı kısıtlamaz.

- `get_entities`: iç içe diziler / nesneler de özyinelemeli kısaltılır; tek başına bütçeyi aşan nesne daha sıkı
  kırpılır, yine sığmazsa `{uid, type, layer, too_large: true}` döner (sessizce atılmaz). Bütçeye sığmayan nesnelerin
  UID'leri `not_returned` listesindedir.
- `find_entities` metin araması Türkçe ve ASCII büyük harfi aynı katlar (I, İ, ı, i → i): `PRIZ` "priz" ile bulunur.
- `find_entities` INSERT özniteliklerini `{tag, value}` çiftleri olarak verir (en çok 24) ve MTEXT satır sonlarını korur: antetteki adlar gizlenebilsin.
- `get_boq` proje notları başlıkta taşındığı için en çok 10 not (her biri 300 karakter) döner; fazlası `notes_total`
  ile bildirilir.

## Kalıp eşleme (wcmatch)

`type`, `layer`, `block` ve `pattern` kalıplarını model yazar. <!-- geliştirici -->`src/ops.js` / `src/lisp.js` wcmatch'i kalıbı geri
izlemeli düzenli ifadeye çevirir; `*A*A*A*A*A*B` gibi bir kalıp uzun bir adda O(nᵏ) sürer ve eşzamanlı olduğu için
araç süre sınırı onu kesemez (arayüz donar). Bu yüzden okuma araçları, `get_boq` ve `render_view` kalıpları
`cad-read.js wcmatchFn` ile eşler: aynı kurallar (`* ? # @ . ~` ve virgülle seçenekler, büyük/küçük harf duyarsız),
düzenli ifade yok, en çok O(|ad|·|kalıp|).<!-- /geliştirici --> `type` / `layer` süzgeçleri bu yüzden görünümün sorgusuna verilmez.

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
  (2·10⁶), iptal sinyali ve en çok 2000 yeni nesne sınırı vardır.
- Denetim değerlendirmeler arasında yapıldığından tek bir yerleşik çağrının da boyu sınırlanır (yoksa `(expt 7 12000000)`
  gibi tek çağrı arayüzü saniyelerce dondururdu): tam sayı en çok 4096 bit (`*`, `EXPT`, `LSH` sonucu hesaplanmadan
  önce kestirilir), dize en çok 1 MB, liste en çok 10⁶ öğe, bir çağrının dize/liste bağımsız değişkenlerinin toplam boyu
  en çok 4·10⁶. Aşılırsa LISP hatası döner. AutoLISP'in kendi INT türü 32 bittir; sınır bunun çok üstündedir.
- `WCMATCH` ve süzgeçli `SSGET` çağrısından önce kalıp maliyeti kestirilir (k yıldızlı seçenek n karakterde ≈ nᵏ,
  yıldızı 0–1 olan seçenek n; yorumlayıcı virgüllü kalıbın her seçeneğini ayrı denediği için seçenekler üzerinden
  toplam; SSGET'te ayrıca bütün nesnelerin ilgili alanları üzerinden toplam). Kestirim 2·10⁷'yi aşarsa LISP hatası döner; `*PRIZ*`
  gibi olağan kalıplar etkilenmez.
- Kopya (`sandboxDoc`) da süre sınırı ve iptal sinyali içinde alınır; büyük çizimde kopya döngüsü her 256 nesnede
  denetlenir.
- Kapalı: `COMMAND` / `VL-CMDF` / `COMMAND-S`, etkileşim (`GETPOINT`, `GETSTRING`, `ENTSEL`, seçim isteyen `SSGET`),
  dosya G/Ç, `LOAD`, `STARTAPP`; eklenti LISP kurucuları (`registerLispInstaller`) kopyaya uygulanmaz. `SSGET "I"`
  kullanıcının seçimini görür. Belge dışı `SETVAR` yalnız oturum içi geçici tabloya yazılır.
- Kod değişiklik yapmazsa öneri açılmaz; `PRINC` çıktısı hata iletisinde modele döner (hesap için de kullanılabilir).
- UID'si olmayan kaynak nesneler (eski belgeler) kopyada UID alır ama öneriye girmez: asıl belgede başvurulamazlar.
- **K-A5 kararı kullanıcıda** (planda kalın öneri yok). Karar verilene kadar araç varsayılan **kapalı**: yalnız tipli
  İşlem API araçları açıktır. Kullanıcı `AJANARACLARI` diyaloğundan açabilir (`localStorage` `voltcad.agentTools`).

## Metraj (`get_boq`)

- `drawing`: LINE, ARC, CIRCLE, LWPOLYLINE/POLYLINE2D (bulge yayları kesin), diğer eğriler (SPLINE, ELLIPSE,
  POLYLINE3D) ayrıklaştırılmış yolla; katman, tip ya da katman+tip gruplarıyla boy ve adet. Spline / eğri uydurmalı
  çoklu çizgide çerçeve köşeleri (köşe bayrağı 16) boya katılmaz <!-- geliştirici -->(`geometry.js` çizimiyle aynı)<!-- /geliştirici -->. Blok adetleri
  `COUNT` komutuyla aynı yürüyüşle (`src/count.js collectInstances`): MINSERT sütun × satır, blokların içindeki iç
  içe bloklar varsayılan olarak sayılır (`nested: false` ile yalnız üst düzey; satırda `top` / `nested` ayrımı),
  katman süzgeci üst düzey eklemeye uygulanır; anonim bloklar sayılmaz. Boylar çizim birimindedir; `$INSUNITS` biliniyorsa
  metre karşılığı da verilir (kod tablosu DXF başlık değişkeni tanımından).
- `project`: pano projesinden metraj çıktısı ve notları (kablo boyları pano cetvelindeki L değerleri,
  paralel hatlarda n·L). Araç yeni mühendislik sayısı üretmez.

## Görünüm görüntüsü (`render_view`) ve gizlilik

- **Durum (bağımlılık): henüz kullanılamıyor.** <!-- geliştirici -->Sağlayıcı bağdaştırıcıları (`src/agent/providers/*`) ve `loop.js`
  görüntü içeriği taşımıyor; ek deposunu (`takeViewAttachments`) okuyan bir çağıran yok.<!-- /geliştirici --> Araç bu hâliyle modele
  `attachment_id` döndürüp görmediği bir görüntüyü gördüğünü sandırır, rıza diyaloğu da var olmayan bir gönderimi
  vaat ederdi. Bu yüzden `RENDER_VIEW_AVAILABLE = false` (`cad-view.js`): araç uygulama kaydına eklenmez, egress-gate
  hedefi kaydedilmez, `AJANARACLARI` izin düğmesi göstermez. `createRenderViewTool` de `imagesSupported()` true
  dönmedikçe rıza sormadan ve görüntü üretmeden hata verir. Açmak için gereken iş (sonraki birim, agent-providers /
  agent-ui): isteği kurarken `takeViewAttachments({scope: projectScope()})` ile ekleri almak, sağlayıcının görüntü
  bloğuna çevirmek, gönderimi `RENDER_VIEW_TARGET_ID` hedefinden `egressSend` ile (önizleme + denetim kaydı) yapmak,
  "render_view sonucu bir sonraki sağlayıcı isteğinde görüntü bloğu olur" testini eklemek ve bayrağı açmak.
  Aşağıdaki maddeler o yol açıldığındaki davranışı anlatır.

- K-A4 ("ayrı rızayla, varsayılan kapalı"): araç, sağlayıcının kendi çıkış izninden **ayrı** bir egress-gate hedefi
  (`agent-render-view`, tür `image`, kapsam proje) için rıza ister. Rıza yoksa hiçbir şey çizilmez, araç hata döner.
  Sağlayıcı hedefine verilen rıza bu hedefi açmaz; rıza proje başınadır. Kapsam (`viewScope`): `.vcad` projesinde
  kalıcı belge UID'si; içe alınmış, yeni ya da kaydedilmemiş çizimde yalnız o yükleme için üretilen oturum belirteci
  (her belge yüklemesinde yenilenir, önceki belirtecin rızası geri alınır). Dosya adına düşülmez (aynı adlı iki proje
  rızayı paylaşmasın); kapsam boşsa rıza ne sorulur ne sayılır.
- İzin `AJANARACLARI` diyaloğundan verilir / geri alınır; Gizlilik sekmesinde (GIZLILIK) hedef listesinde de görünür.
- Metinler varsayılan olarak çizilmez (`include_text`; KVKK md. 4(2)(ç) ölçülülük / veri en aza indirme).
- Akış: `viewToSvg` (saf; görünür ilkeller, açık renkler beyaz zeminde siyaha) → `rasterize` (arayüz; SVG → PNG,
  CSP `img-src data:`) → ek deposu (`viewAttachments`). Araç sonucu yalnız ek kimliği ve boyutları içerir; base64
  veri token bütçesine girmez.
- **Bütünleştirme noktası:** görüntüyü sağlayıcı isteğine ekleyen taraf (agent-providers / agent-ui)
  `takeViewAttachments({ids, scope})` ile alır: yalnız isteği yapan oturumun kapsamında üretilmiş ekler döner (kapsamsız
  çağrı boş döner); belge yüklenince depo boşaltılır. Gönderimi kendi egress-gate hedefinden (önizleme + denetim kaydı)
  yapar. Bu
  birim gönderim yapmaz; bu yüzden görüntü üretimi denetim kaydına ayrıca yazılmaz.
- Uzun kenar 256–1568 px; üst sınır sağlayıcıların önerdiği görüntü boyutuyla uyumlu seçildi (**doğrulanmalı**:
  sağlayıcı belgesi değişebilir).

## Komut

| Komut | İş |
|---|---|
| `AJANARACLARI`, `AJANARAÇLARI`, `AGENTTOOLS` | Araç listesi, korumalı LISP aç/kapa, render_view görüntü izni (bu proje; görüntü eki yolu açılana kadar yalnız "henüz kullanılamıyor" notu). |

## Sınırlar

- Araç kodu belgeyi okurken asıl `CadDocument`'a (`getHost().doc`) erişir (LISP kopyası, metraj sembol sayımı, görüntü
  ilkelleri). Yazma yolu yoktur; çekirdeğin eşzamanlı belge koruması (`executeToolCall`) ayrıca devrededir.
- LISP alt kümesi VoltCAD'in yerleşik LISP işlevleridir; VLISP / ActiveX (`vla-*`) kopyada yoktur.
- Token kestirimi ve görüntü boyut sınırı sağlayıcıya göre **doğrulanmalı**.
- `src/ops.js wcmatch` (agent-core görünümü, LISP dışı diğer çağıranlar) hâlâ düzenli ifadeyle çalışır; bu birimin
  araçları onu kullanmaz.
