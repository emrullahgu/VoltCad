# .vcad v2: kalıcı UID, sürüm ve göç altyapısı

Her nesneye, blok tanımındaki nesneye, katmana, bloğa ve belgenin kendisine **kalıcı kimlik (UID)** verilir. UID kayıt ve yükleme boyunca (.vcad ve DXF 2004) korunur. Fark alma, birleştirme, IFC, yorum ve elektrik bağlantı grafiği gibi sonraki işler bu kimliğe dayanır. `.vcad` biçimi `version: 2` olur. Sürümler arası **göç zinciri** kuruldu; v1 dosyaları açılmaya devam eder. Gömülü resim içeren projeler isteğe bağlı olarak **zip kapsayıcıda** saklanır.

**Dosyalar**
- `src/uid.js`: UID üretimi ve belge kuralları.
- `src/vcad-migrate.js`: sürüm ve göç zinciri.
- `src/vcadfile.js`: JSON/zip kapsayıcı.
- `src/uiddxf.js`: DXF XDATA/XRECORD.
- `src/ext/vcad2.js`: komutlar ve DXF kancaları.
- Testler: `tests/vcad2.test.js`.

**Çekirdekteki küçük kancalar**
- `document.js`:
  - `_insert`: eksik UID atar.
  - <!-- geliştirici -->`commit`: UID damgası vurur.<!-- /geliştirici -->
  - `toNative`: `version: 2`, `uid` yazar ve eksikleri tamamlar.
  - `loadNative`: göç zincirini çalıştırır.
- `main.js`: `.vcad` kaydetme ve açma kapsayıcıdan geçer.
- `parser.worker.js`: UID XRECORD'unu okur.
- `ext-api.js`: yeni `registerXdataField` kancası (yalnız ekleme yapıldı).
- `dxfcompat.js`: eklenti XDATA alanlarını yazar ve geri yükler.

## Komutlar
| Komut | İş |
|---|---|
| `UIDLIST`, `KIMLIK`, `KIMLIKLER` | Seçili nesnelerin UID'leri ile katman ve blok UID'lerini, belge UID'sini ve `.vcad` sürümünü gösterir; listeyi panoya kopyalar. Araçlar menüsünde de bulunur. |
| `UIDSELECT`, `KIMLIKBUL`, `UIDSEC` | Girilen UID'ye sahip nesneyi seçer. Nesne başka sekmedeyse (model ya da pafta) o sekmeyi söyler. |
| `DXFUID` | DXF 2004 kaydına UID yazımını açar ve kapatır (varsayılan açık; tercih tarayıcıda saklanır). `.vcad` kaydını etkilemez. |

AutoCAD'de bu komutların karşılığı yoktur; AutoCAD nesne kimliği olarak oturumlar arası değişebilen tanıtıcı (handle) kullanır. Bu yüzden komut adları VoltCAD'e özgüdür: İngilizce ad ve Türkçe takma ad.

## UID
- **Biçim:** 25 haneli, küçük harfli base36 dizgi, ör. `0k3v9x2m…`. Beş adet 5 haneli parçadan oluşur. Her parça `crypto.getRandomValues` ile üretilen 32 bitlik sayıdan **reddetmeli örnekleme** ile alınır: değer `⌊2³²/36⁵⌋·36⁵` sınırının altındaysa `mod 36⁵` alınır. Böylece modülo yanlılığı oluşmaz.
- **Entropi:** 5·log₂(36⁵) ≈ 129,2 bit (≥ 128). n nesnede çakışma olasılığı yaklaşık n²/2¹³⁰; 10⁹ nesnede bile ~10⁻²¹.
- **Dışarıdan gelen kimlik:** harf, rakam, `_` ve `-` içeren 1–64 karakterlik dizgi geçerli sayılır ve korunur (ör. elle düzenlenmiş dosya). Geçersiz olanın yerine yenisi üretilir.
- **Kapsam (benzersizlik):**
  - Model alanı ve tüm paftalar birlikte tek kapsamdır.
  - Her blok tanımının nesneleri kendi içinde benzersizdir.
  - Katmanlar ve bloklar ayrı birer kapsamdır.
  - Yinelenen UID'de ilk geçen korunur, sonrakilere yeni UID verilir.

### Düzenleme kuralları (`uid.js` `stampChanges`, her `commit` başında)
| İşlem | UID |
|---|---|
| Değişiklik (taşı, döndür, ölçekle, özellik, tutamaç…) | Değişmez. Eklentinin verdiği `after`'da UID eksik ya da farklıysa canlı nesnenin UID'siyle düzeltilir. |
| Geri al / yinele | Değişmez; silme geri alınınca nesne aynı UID ile döner. |
| Yeni nesne (çizim, COPY, ARRAY, OFFSET, MIRROR kopyası, yapıştırma, EXPLODE parçaları) | Her zaman yeni UID. Kaynaktan kopyalanmış `uid` alanı yok sayılır. |
| Yer değiştirme: aynı adımda silinen bir nesnenin UID'sini taşıyan ekleme | **İlk** ekleme UID'yi devralır, diğerleri yeni UID alır. Bu, işlem yeni nesneyi kaynak nesneyi kopyalayarak ürettiğinde geçerlidir; örneğin TRIM daireyi kopyalayıp yaya çevirdiğinde. Nesneye bağlı ilişkiler (devre, yorum, fark) bu sayede kopmaz. Sonucu sıfırdan kuran işlemlerin (ör. JOIN) sonucu yeni UID alır. |

Aynı nesne iki eklemede kullanılırsa ikincisi kopyalanır; böylece iki nesne aynı UID'yi almaz.

## .vcad sürümleri ve göç
| Sürüm | İçerik |
|---|---|
| 1 | 0.8 ve öncesi. Kalıcı kimlik yok; nesneler oturum kimliği (`idMap`) ile eşlenir. `version` alanı yoksa 1 sayılır. |
| 2 | Belge `uid`'si ile katman, blok, blok içi nesne, model ve pafta nesnelerinde `uid`. v1 alanları (`idMap`, `constraints`, `groups`, `layouts`, `ext`…) aynen korunur. |

- **Zincir** (`vcad-migrate.js`): `MIGRATIONS[n](o, rapor)` sürüm n'deki nesneyi n+1'e taşır. `migrateVcad` eski sürümden güncele adım adım ilerler (v1 → v2 → v3 …) ve sürüm numarasını kendisi yazar.
- **Yeni sürüm eklemek:** `VCAD_VERSION`'ı bir artırın ve `MIGRATIONS[eski]` fonksiyonunu ekleyin.
- **Güncel sürümde onarım:** dosya güncel sürümde olsa da UID değişmezi denetlenir; eksik ya da yinelenen UID onarılır (`repairUids`).
- **v1 açıldığında:** UID'ler atanır ve bildirimde "v1 → v2 yükseltildi" yazar. Dosya kaydedilince v2 olarak yazılır.
- **Daha yeni sürümlü dosya** (ör. v3) **açılmaz.** Açıklayıcı hata verilir ("daha yeni bir VoltCAD sürümüyle kaydedilmiş"); AutoCAD'in yeni DWG sürümünü reddetmesi gibidir. Böylece anlaşılmayan alanlar sessizce kaybolmaz.

## Kapsayıcı: JSON ya da zip (`vcadfile.js`)
- **Gömülü resim yoksa** (altlık IMAGE `_src` data URL'i): dosya v1'deki gibi düz UTF-8 JSON'dur.
- **Gömülü resim varsa** dosya zip olur:
  - `project.json` (deflate, düzey 6) arşivin ilk girdisidir.
  - Resimler `media/<n>.<uzantı>` olarak ikili ve sıkıştırmasız (düzey 0) saklanır; PNG/JPEG zaten sıkıştırılmıştır.
  - JSON'daki `_src` değeri `vcad-media:media/1.png#image/png` başvurusuna dönüşür.
  - Aynı resim bir kez saklanır.
  - base64'ün %33'lük şişmesi ortadan kalkar.
- **Açılışta biçim ilk baytlardan anlaşılır.** `PK\x03\x04` (ya da boş arşiv için `PK\x05\x06`) zip demektir; değilse dosya JSON sayılır (UTF-8 BOM atlanır). Uzantı her iki durumda da `.vcad`'dir.
- **Eksik resim:** zip'te bulunmayan resim için uyarı verilir ve nesne resimsiz açılır. Bozuk zip ya da JSON açıklayıcı hata verir.
- **Açma sınırları (zip bombasına karşı, `zipsafe.js`):** girdiler açılmadan merkezi dizindeki bildirilen boyutla denetlenir: girdi başına 512 MB, toplam 1 GB, en çok 20 000 girdi. Tek ayrıcalık: çok büyük çizimin `project.json` girdisi, sıkıştırma oranı 100'ü geçmiyorsa 1,5 GB'a kadar açılır. Aşılırsa dosya açılmaz ve açıklayıcı hata verilir.
- <!-- geliştirici -->**Kütüphane:** zip okuma/yazma fflate 0.8.3 (MIT) ile yapılır. three.js ile gelen `three/examples/jsm/libs/fflate.module.js` kullanılır; yeni bağımlılık eklenmedi.<!-- /geliştirici -->
- <!-- geliştirici -->**Çökme kurtarma:** otomatik kayıt (IndexedDB) JSON metni olarak kalır.<!-- /geliştirici -->

## DXF 2004'te UID (`uiddxf.js`, `src/ext/vcad2.js`)
- **Nesneler:** model, pafta ve blok tanımı içindeki nesnelerin `1001 VOLTCAD` XDATA'sına `1000 "_uid"` + `1000 <uid>` çifti eklenir. Altyapı dxfcompat'ınkidir (bkz. `dxfcompat.md`): aynı APPID kaydı kullanılır ve diğer VoltCAD alanlarıyla tek XDATA grubunda yazılır.
- <!-- geliştirici -->**Yeni kanca:** `registerXdataField({key, label, inBlocks, get(e, doc, w), set(e, değer, doc)})`.<!-- /geliştirici --> Herhangi bir eklenti XDATA'ya dizgi alanı ekleyebilir. Model ve pafta nesnelerinde geri yükleme dxfcompat'ın yükleme kancasında yapılır.
- **Katman, blok ve belge:** OBJECTS bölümünde kök sözlüğe (named object dictionary) `3 VOLTCAD_UID` / `350 <tanıtıcı>` girdisi ve bir `XRECORD` (`AcDbXrecord`, 280 = 1) eklenir.
  - Her kayıt şu kodlardan oluşur: `70` tür (0 katman, 1 blok, 2 belge), `2` ad, `320` sembol tablosu kaydının tanıtıcısı (varsa), `1` UID.
  - Geri okumada eşleme önce tanıtıcıyla, sonra adla (büyük/küçük harf duyarsız) yapılır. Böylece AutoCAD'de yeniden adlandırılan katman ya da blok da UID'sini korur.
- <!-- geliştirici -->**Okuma:** `parser.worker.js`, libredwg-web'in `DICTIONARY` ve `XRECORD` nesnelerinden tabloyu `db.uids` olarak verir.<!-- /geliştirici --> Yükleme kancası dxfcompat'tan sonra çalışır (eklentiler alfabetik yüklenir).
  - Katman, blok ve belge UID'lerini XRECORD'dan, blok içi nesne UID'lerini XDATA'dan geri koyar.
  - Ardından eksik UID'leri atar ve yinelenenleri yeniler. Örneğin AutoCAD'de COPY ile kopyalanan nesnenin XDATA'sı da kopyalanır; yüklemede ilk geçen korunur, kopya yeni UID alır.
- **Belge UID'si:** aynı belge nesnesine UID'siz bir çizim (başka CAD'den DXF ya da "Yeni çizim") yüklenirse yeni belge UID'si üretilir.
- **Doğrulama (testler):** DXF 2004 → LibreDWG ile geri okuma. Model, pafta ve blok içi nesnelerin; katman, blok, yeniden kurulan dinamik blok ve belgenin UID'leri korunur. Yay uzunluğu ölçüsü de UID'sini korur: libredwg ARC_DIMENSION'ı okumadığı için ölçü, *D bloğundaki işaretin tanım alanlarından (`uid` dahil) geri kurulur. İkinci kuşak (DXF → DXF) ve .vcad → DXF aynı UID'leri verir.

## Sınırlamalar
- **DXF R12:** çıktıya UID yazılmaz (R12'de OBJECTS bölümü yoktur ve XDATA yazımı desteklenmez). Deneysel DWG kaydı için: [dwgwrite.md](dwgwrite.md).
- **DWG:** AutoCAD'de DWG olarak kaydedilen dosyada XDATA ve XRECORD korunduğu sürece UID'ler geri okunur. Bu yol DWG dosyasıyla denenmedi.
- **UID taşımayan alt nesneler:** pafta pencereleri (VIEWPORT), INSERT öznitelikleri (ATTRIB), tarama sınırları gibi alt nesneler ayrı UID taşımaz; ait oldukları nesnenin parçasıdır. Paftaların (layout) da ayrı UID'si yoktur.
- **Katman ve blok UID'sinin atanma zamanı:** çalışma sırasında oluşturulan katman ve bloklara UID ilk kayıtta (.vcad ya da DXF) ya da UID gösterildiğinde (`KIMLIK`) atanır. Nesnelere ise oluştukları anda atanır.
- **`DXFUID=0` istisnası:** UID'ler XDATA ve XRECORD'a yazılmaz. Ancak yay uzunluğu ölçüsünün geri kurma işareti ölçünün tüm tanım alanlarını taşıdığından o ölçünün UID'si yine yazılır. Geri okunan diğer nesneler yeni UID alır.
- **Dosya boyutu:** UID'li DXF'te nesne başına yaklaşık 60 bayt XDATA eklenir; 100 000 nesnede yaklaşık 6 MB eder. İstenmezse `DXFUID` ile kapatılabilir.
- **Eski sürümlerle uyum:** 0.8 ve öncesi zip kapsayıcılı (resimli) .vcad'i açamaz. Düz JSON v2'yi açabilir; `uid` alanları orada yok sayılır.
- **Tanıtıcılar:** DXF tanıtıcıları (handle) yazımda sıfırdan üretilir. Kalıcı kimlik UID'dir; tanıtıcı değildir.
