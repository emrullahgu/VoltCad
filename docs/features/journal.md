# İşlem günlüğü, İşlem API'si v1 ve yerel adlandırılmış sürümler

**Dosyalar:**
- `src/ops.js`: İşlem API'si v1. Saf mantık: `applyOps`, sorgu, değişken bağdaştırıcısı, `wcmatch`.
- `src/journal.js`: işlem günlüğü. Halka arabellek, kalıcılık ve dışa aktarma.
- `src/versions.js`: adlandırılmış sürümler. Kaydet, listele, yükle, sil ve geri yükleme farkı.
- `src/versionrest.js`: geri yüklemenin nesne dışındaki bölümü (paftalar, saklanan veriler, pano projesi).
- `src/histstore.js`: depo soyutlaması (IndexedDB ya da bellek), gzip ve güvenli JSON.
- `src/ext/journal.js`: komutlar, "Geçmiş" sekmesi ve önizleme kaplaması.
- Testler: `tests/ops.test.js`, `tests/journal.test.js`, `tests/versions.test.js`.

**Çekirdekteki küçük kancalar:**
- `document.js`: `commit()`, `undo()` ve `redo()` sonunda `notifyCommit` çağrılır (birer satır).
- `ext-api.js`: dosyanın sonundaki `// ---- d2/journal ----` bloğu (`registerCommitHook`, `getApi()`).
- `uid.js`: `stampChanges` içinde `keepUid` satırı. İşlem API'si, benzersizliği kendisi doğruladığı UID'yi koruyabilir.

## Komutlar
| Komut | Takma adlar | İş |
|---|---|---|
| `SURUM` | `SÜRÜM`, `SNAPSHOT`, `VERSIONSAVE` | Adlandırılmış sürüm kaydeder. Diyalogda ad ve açıklama sorulur; varsayılan ad "Sürüm N". Çizimin onaylı bir sürümünün adı yeni sürüme verilemez. |
| `-SURUM` | `-SÜRÜM`, `-SNAPSHOT` | Komut satırı ve betik sürümü: `[?/Kaydet(S)/Geri yükle(R)/Sil(D)] <Kaydet>`, ardından sürüm adı. Türkçe karşılıklar: `LISTE`, `KAYDET`, `GERIYUKLE`, `SIL`. Betikten çalışan geri yükleme onay sormaz. |
| `GECMIS` | `GEÇMİŞ`, `HISTORY`, `VERSIONS`, `SURUMLER` | "Geçmiş" paletini açar (sürümler ve günlük). |
| `GUNLUK` | `GÜNLÜK`, `JOURNAL`, `OPLOG` | Paleti günlük bölümünde açar. |
| `-GUNLUK` | `-GÜNLÜK`, `-JOURNAL` | `[Aç(ON)/Kapat(OFF)/Kullanıcı(U)/Dışa aktar(E)/Temizle(C)]` |

**Araçlar → Karşılaştır ve sürümler** ve **Dosya → Çizim yardımcıları** menülerinde de iki öğe var: "Sürüm kaydet…" ve "Geçmiş: sürümler ve işlem günlüğü".

**Sistem değişkenleri** (`SETVAR`, LISP `getvar`/`setvar`):
- `VCJOURNAL`: 1 açık (varsayılan), 0 kapalı. Tarayıcıda saklanır.
- `LOGINNAME`: salt okunur kullanıcı adı. Günlükte ve sürümlerde kullanılır. `-GUNLUK → U` ile değiştirilir.

## Geçmiş paleti
**Sürümler.** Ad, tarih, kullanıcı, nesne ve katman sayısı, sıkıştırılmış boyut görünür. Her sürümde şu düğmeler var:
- **Önizle**: sürümü salt okunur kaplama olarak çizer; çizim değişmez.
  - Camgöbeği: sürümdeki hâl.
  - Camgöbeği kesikli: sürümden sonra silinmiş nesne.
  - Kırmızı kesikli çerçeve: sürümden sonra eklenmiş ya da değişmiş nesne.
  - "Tümünü göster" sürümün tamamını soluk çizer.
- **Geri yükle**: sürüme döner (aşağıya bakın).
- **.vcad**: sürümü ayrı bir proje dosyası olarak kaydeder. Bu dosya ayrı görünümde açılabilir ve tam bağlamı içerir.
  Dosya sürümün adını ve onayını taşır; açılınca iletide ve Geçmiş paletinin başında yazılır. Yeniden kaydedilen dosya "onaylı sürümden türetildi" diye gösterilir, onaylı sürümün kendisi sayılmaz; palet bunu kayıttan hemen sonra, dosya kapatılmadan da gösterir. Kaydedilmemiş değişiklik varsa ayrıca yazılır.
- **Sürümü onayla**: onaylayanın adı sorulur. Onaylı sürüm silinemez ve adı, açıklaması değiştirilemez (`-SURUM` ile de). `REVIZYON` penceresinde "Onay" alanı doluysa kaydedilen sürüm onaylıdır.
- **Onayı kaldır**: korumayı açan tek yol budur; ayrıca onay sorulur ve günlüğe yazılır.
- **Ad**: ad ve açıklamayı değiştirir.
- **Sil**: onay ister ve geri alınamaz.

"Tüm çizimlerin sürümleri" seçilince başka çizimlerin sürümleri de listelenir. Başka bir çizime uygulamadan önce ayrıca uyarı verilir.

**İşlem günlüğü.** En yeni girdi üstte; tıklanan girdinin işlem listesi açılır. Diğer araçlar:
- Metin süzgeci.
- "Önceki oturumlar": kalıcı günlüğü de yükler.
- JSON dışa aktarma.
- Temizle (onay ister).

## Sürümler
- **Anlık görüntü:** `document.toNative()` (.vcad v2: kalıcı UID'ler, katmanlar, bloklar, paftalar, gruplar, kısıtlamalar), pano projesi, UCS ve görünüm. Önce JSON'a, sonra `CompressionStream('gzip')` ile sıkıştırılır.
- <!-- geliştirici -->**Depo:** IndexedDB'de `voltcad-history` veritabanının `versions` deposu.<!-- /geliştirici -->
  - Üst veri `m/<id>`, veri `d/<id>` anahtarında durur; liste büyük veriyi açmaz.
  - Otomatik kurtarmanın kullandığı `voltcad` veritabanına dokunulmaz.
  - Masaüstünde (Electron) de aynı depo kullanılır. Kalıcı ve taşınabilir kopya için `.vcad` düğmesi kullanılır.
- **Geri yükleme yıkıcı değildir.** Sürüm, geçerli çizimle **UID'lere göre** karşılaştırılır (`diffToOps`):
  - Sürümde olmayan nesne silinir; eksik olan eklenir (UID'si korunur); farklı olan sürümdeki hâliyle değiştirilir.
  - Katmanlar sürümdeki hâline döner. Sonradan eklenmiş boş katmanlar silinir; kullanımdaki katmanlar atlanır.
  - Eksik ya da farklı bloklar geri yazılır. LTSCALE, INSUNITS ve PSLTSCALE geri döner; çizim sırası düzeltilir.
  - Hepsi **tek geri alma adımı** ("Sürüme dön: ad") olarak uygulanır. `U` veya Ctrl+Z ile geri dönülür.
  - Geri yükleme günlüğe de yazılır. Onshape "microversion" fikrinin yerel, tek kullanıcılı karşılığıdır.
- **Çizimle birlikte her şey döner:** pano projesi (cetveller, devreler, hesap ayarları, hak ediş ölçümleri), paftalar, ağ modeli ve işletme modları, revizyon kayıtları, gruplar, kısıtlamalar, çizgi tipi, yazı ve ölçü stilleri, çizim değişkenleri, geçerli katman, renk ve yazı yüksekliği, UCS, aydınlatma sonuçları ve çizimle saklanan öteki veriler. Hepsi aynı geri alma adımındadır.
  - Onay penceresi, sürümden farklı olup değişecek bölümleri adıyla sayar: bunlarda sürümden sonra yaptığınız değişiklikler kaldırılır. Hayır derseniz hiçbir şey değişmez. `-SURUM` sormaz, değişen bölümleri iletide yazar.
  - Geçerli katman, renk ve yazı yüksekliğini saklamayan eski bir sürümde (önceki programda `REVIZYON` ile kaydedilen) bu ayarlar olduğu gibi kalır.
  - Değişmemiş pafta kendi geri alma geçmişiyle kalır. Sonradan eklenmiş, kullanılmayan blok, yazı stili ve çizgi tipi tanımları silinmez.
  - **Geri yüklenmeyen:** bulut proje bağı ve kaynak DWG / DXF dosyasından aynen taşınan veriler yerinde kalır; sürümle farklıysa ya da bir bölüm yüklenemezse onay penceresinde ve sonuç iletisinde adıyla yazılır. Tam dönüş için sürümü `.vcad` olarak dışa aktarıp açın.
- Geri yükleme yalnız Model sekmesinde yapılır.

## İşlem günlüğü
Kalıcı her belge değişikliği bir girdi olarak kaydedilir: bütün komutlar, LISP, geri al ve yinele. Ayrıca dosya açma (`load`) ve sürüm kaydı (`version`) da girdi olur. Ortak çalışmada başka eşten gelen değişiklik `remote` girdisi olur.

```
{id, seq, session, t, kind, label, cmd, user, space ('model' | 'pafta: A1'), docKey (belge UID'si), docName,
 counts: {add, mod, del, other}, ops: [İşlem API v1 işlemleri], truncated}
```
- **Komut adı:** İşlem API çağrısının `cmd` değeri; yoksa etkin aracın adı; o da yoksa son komut.
- **Uzak adım (`remote`):** `user` ve `peer` alanlarına eşin oturum etiketi değil, günlük örneği başına bellekte üretilen takma ad (`peer-1`, `peer-2` …) yazılır. Etiket görünen ad olabilir; günlük kalıcıdır ve dışa aktarılabilir. Bu yüzden ad hiçbir zaman olduğu gibi saklanmaz (KVKK md. 4<!-- geliştirici -->, plan §6 K-C9<!-- /geliştirici -->). Etiket ile takma ad arasındaki eşleme kaydedilmez.
- **Yeniden oynatılabilir:** `ops` İşlem API'si biçimindedir.
  - Eklemede ve değişiklikte nesnenin tamamı, silmede UID yazılır.
  - Geri alma girdisi ters işlemleri ters sırada içerir.
  - UNDO BEgin/End birleşik adımları düzleştirilir.
  - Girdiler sırayla `applyOps` ile boş belgeye uygulanınca aynı çizim (UID'ler dahil) elde edilir (test edildi).
  - Makro kaydedici, AI ajanı ve sürüm farkı aynı biçimi paylaşır. Bu, FreeCAD `doCommand` → MacroManager deseninin fikridir; kod alınmadı.
- **Bellek:** halka arabellek, en çok 1000 girdi ve 32 MB. Bütçe aşılınca en eski girdiler atılır, en yeni girdi her zaman kalır. Tek girdide en çok 2000 işlem tutulur; fazlası kırpılır (`truncated`), sayımlar tam kalır.
  - Girdinin işlemleri canlı nesne başvurusu olarak değil, kırpılmış JSON metni olarak saklanır; `en.ops` her okunuşta bu metinden çözülür (yeni bir kopya). Böylece günlük, UNDOMEM ile geri alma yığınından atılan nesneleri bellekte tutmaz. 64 KB üstü dizeler bellekte de `{$kirpildi: uzunluk}` olur.
- <!-- geliştirici -->**Kalıcılık:** IndexedDB `oplog` deposu, anahtar `<docKey>/<zaman>-<oturum>-<sıra>`.<!-- /geliştirici -->
  - Girdiler 1,5 saniye gecikmeyle ya da 50 girdide bir, belge başına tek parça olarak yazılır. Sayfa kapanırken veya arka plana geçerken de yazılır.
  - Belge başına en çok 400 parça, tüm belgeler için en çok 4000 parça (`maxTotalChunks`) tutulur; eskiler (anahtardaki zamana göre) silinir.
  - 64 KB'tan uzun dizeler günlükte `{$kirpildi: uzunluk}` olur (ör. gömülü resim). Sürümlerde kırpma yapılmaz.
  - Yazma hatasında (ör. kota dolu) girdiler kaybolmaz; sonraki yazımda yeniden denenir.
- Pafta değişiklikleri model belgesinin anahtarıyla, alan adı belirtilerek kaydedilir. Geçici belgeler (önizleme, hesap) kaydedilmez.

## İşlem API'si v1 (`getApi()`)
`getHost()` **iç kullanımdır**: uygulama nesnelerini doğrudan açar ve kararlılık güvencesi yoktur. Eklentiler, betikler ve ileride AI ajanı ile sandbox eklentileri dar ve sürümlü `getApi()` nesnesini kullanmalı:

```js
import { getApi } from '../ext-api.js';
const api = getApi();                // dondurulmuş nesne, api.apiVersion === 1
api.query({ type: 'LINE,ARC', layer: 'E-*', bbox: [0, 0, 1000, 1000], limit: 100 }); // düz kopyalar
api.entget(uid);                     // tek nesne (kopya) ya da null
api.entmod(uid, { colorIndex: 1 });  // = applyOps([{op:'mod', uid, patch}])
api.applyOps(ops, { dryRun: true, label: 'Önizleme', cmd: 'AJAN' });
api.getvar('LTSCALE'); api.setvar('HPGAPTOL', 0.5);
const off = api.onChange((ev) => { /* {kind, label, space, added, modified, deleted, cmd} UID listeleri */ });
```

**`query` süzgeci:**
- `type` ve `layer`: AutoCAD `wcmatch` alt kümesi (`*`, `?`, `#`, `@`, `.`, `~` değil; virgülle seçenekler; büyük/küçük harf duyarsız).
- `uids`, `bbox` (kesişim), `visible`, `where(e)`, `limit`.
- Sonuç çizim sırasıyla döner.

**`applyOps` işlemleri** (düz JSON; nesneler kalıcı UID ile anılır):

| İşlem | Anlam |
|---|---|
| `{op:'add', entity, uid?}` | Ekler. UID verilmezse yenisi atanır; verilirse korunur. Aynı UID varsa hata. |
| `{op:'mod', uid, patch}` | Sığ birleştirme; `null` değerli anahtar silinir; UID değiştirilemez. |
| `{op:'mod', uid, entity}` | Nesnenin tamamını değiştirir; UID aynı kalır. |
| `{op:'del', uid}` | Siler. |
| `{op:'setvar', name, value}` | LTSCALE, INSUNITS, PSLTSCALE ve öteki sistem değişkenleri. Her değişkenin kendi doğrulaması uygulanır; salt okunurlar reddedilir. |
| `{op:'layer', name, props?, replace?}` | Katman oluşturur ya da özelliklerini değiştirir. Ad: AutoCAD yasak karakterleri yok, 1–255 karakter; dış başvuruya bağımlı ad (`XR\|DUVAR`) da kabul edilir. `color` `#rrggbb` olmalı; `off`, `frozen`, `locked`, `plot` boolean. |
| `{op:'layer', name, delete:true, soft?}` | Boş katmanı siler. `0` ve geçerli katman silinemez. |
| `{op:'block', name, def}` / `{…, delete:true}` | Blok tanımını oluşturur, değiştirir ya da (başvurusu yoksa) siler. Anonim bloklar (`*D1`, `*U12`, `*X3`, `*T5`) ve dış başvuru adları kabul edilir. Başvuru sayılanlar: INSERT/MINSERT `name`/`blockName`, DIMENSION, ARC_DIMENSION, LARGE_RADIAL_DIMENSION ve ACAD_TABLE `name` (ölçü/tablo bloğu). Bu nesneler yeniden kurulur. |
| `{op:'order', uids, soft?}` | Çizim sırası: listedekiler bu sırayla başa, kalanlar eski sıralarıyla sonra gelir. |

**Anlam:**
1. **Atomik.** Tüm işlemler önce sanal durum üzerinde sırayla doğrulanır. Tek hata varsa hiçbir şey uygulanmaz ve sonuç `{ok:false, errors:[{index, op, message}]}` olur.
2. **Birleştirme.** Aynı UID'ye ardışık işlemler birleşir: add+mod → add, add+del → yok, del+add → mod (iç kimlik korunur). Gerçek değişiklik yoksa `noop:true` döner ve adım açılmaz.
3. **Tek geri alma adımı.** Nesne değişiklikleri `document.commit` ile, katman, değişken, blok ve sıra değişiklikleri aynı adımın kancalarıyla uygulanır. Nesnelerin istediği ama olmayan katmanlar aynı adımda oluşturulur ve geri alınınca kalkar.
4. **`dryRun`.** Belge değişmez; `summary` (added, modified, deleted, vars, layers, blocks, order) ve `inverse` yine üretilir. Önizleme ve onay akışları için kullanılır.
5. **`inverse`.** Uygulanınca belgeyi önceki duruma döndüren işlem listesidir: UID'ler, sıra, katmanlar ve değişkenler (test edildi). Geri al ile aynı sonucu verir ama yeni bir adım olarak yapılır.

**Kancalar:**
- `registerCommitHook(({doc, kind, op}) => …)`: her commit, geri al ve yinele sonrası çağrılır. Kaldırma işlevi döner.
- **`kind: 'remote'`** (ortak çalışma, Dalga 4B): değişiklik başka bir eşten geldi (`document.commit(…, {remote:true})`, `src/collab/binding.js`). Hem commit kancaları hem `api.onChange` olayları bu türü görür.
  - Yerel kullanıcının düzenlemesi değildir. "`undo` dışındaki her tür yerel düzenlemedir" varsayımı yanlıştır.
  - Dinleyiciler bu türe tepki olarak türetilmiş veri **commit etmemelidir**: yazan eş bunu zaten yaptı ve sonucu değişikliğin içindedir. Her eş yeniden türetirse çakışan yazımlar oluşur. Bu onarımı yalnız collab-invariants birimindeki tek onarım kiracısı yapabilir.
  - Önbellek temizleme, yeniden çizim gibi yan etkisiz tepkiler serbesttir.
- `opUidSummary(op, kind)`: adımı UID listelerine çevirir.

## Sınırlar ve notlar
- **Tek kullanıcı, yerel.** Sürümler ve kalıcı günlük bu cihazda saklanır. <!-- geliştirici -->Çok kullanıcılı birleştirmenin altyapısı `src/collab/` içindedir ([collab-model](collab-model.md), [collab-binding](collab-binding.md), [collab-transport](collab-transport.md)). <!-- /geliştirici -->Programda ortak oturum açan bir komut ya da pencere henüz yoktur.
- **Tarayıcı deposu temizlenince** sürümler ve kalıcı günlük silinir. Depo kullanılamazsa (ör. gizli pencere) palet uyarır ve her şey yalnız oturum boyunca tutulur.
- **Doğrulama yüzeyseldir.** `type` alanı için yalnız biçim denetlenir. Nesne alanlarının anlamı (ör. geçerli geometri) çağıranın sorumluluğundadır. Kilitli katmanlar API'yi engellemez.
- **Komut adı yaklaşıktır.** Tutamaç düzenlemesi gibi komutsuz değişikliklerde son komut görünebilir.
- **`api.setvar` geri alınamaz** (SETVAR gibi). Geri alınabilir değişken değişikliği için `applyOps([{op:'setvar', …}])` kullanılır.
- **DWG ve UID kaydı olmayan DXF her açılışta yeni kimlik alır** (<!-- geliştirici -->`uiddxf.js` `applyDxfUids`: <!-- /geliştirici -->belge ve nesne UID'leri yalnız VoltCAD'in yazdığı DXF XRECORD/XDATA'sından geri okunur). Sonuçları:
  - Geçmiş paleti, belge anahtarı tutmasa da **aynı dosya adlı** sürümleri listeler (`listVersionsFor`). Böyle bir sürüm geri yüklenirken "Aynı adlı dosyanın sürümü" onayı sorulur (komut satırındaki -SURUM da sorar): ad aynı olsa da sürüm başka klasördeki başka bir çizime ait olabilir, dosyanın yeri biliniyorsa onayda yazar. UID'ler eşleşmediği için geri yükleme tüm nesneleri silip sürümdekileri yeniden ekler (sonuç sürümle aynıdır, tek adımda geri alınır).
  - Kalıcı günlük belge anahtarına bağlıdır: "Önceki oturumlar" yalnız aynı anahtarla yazılmış girdileri gösterir. Bir DWG'nin önceki açılışlarının günlüğü ayrı anahtarlar altında kalır ve genel 4000 parça sınırıyla zamanla silinir. Kalıcı kimlik için çizimi VoltCAD DXF ya da .vcad olarak kaydedin.
- **gzip yoksa** (`CompressionStream` bulunmayan ortam) kayıtlar düz metin olarak yazılır (`enc:'none'`). Okuma iki biçimi de destekler.
