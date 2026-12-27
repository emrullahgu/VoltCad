# PLC kart sayfaları, tablodan geri okuma (reconcile), alarm listesi ve SCADA mimik SVG'si (Dalga 3C — plcpages)

**Dosyalar:** `src/plc/pages.js` (kart / kanal şema sayfaları, kanal makroları), `src/plc/reconcile.js` (XLSX / CSV geri okuma, UID eşleme, fark, işlem listesi), `src/plc/alarms.js` (kural tablosu → alarm listesi), `src/plc/mimic.js` (mimik SVG), `src/ext/plcpages.js` (komutlar, pencereler, kalıcılık). `src/ext/plc.js` bu modülü içe aktarır ve atama listesi XLSX'ine **Kimlik** sütununu ekler. Testler: `tests/plcpages.test.js`, `tests/plcpages-fix.test.js`.

Araştırma dayanağı: `docs/arastirma/2026-12-02-dalga-3-plani.md` §2.3 "plcpages", `docs/arastirma/2026-12-01-diger-araclar-entegrasyonu.md` §8.2 "PLC kart sayfaları + … reconcile + alarm listesi + SCADA mimik SVG", `docs/features/plc.md` (Sınırlamalar). <!-- geliştirici -->Bağımlılık: PLC modeli (`src/plc.js`, Dalga 2e-13), `.vmac` makro motoru (`src/macros.js`, vmac), SEMAURET sayfa altyapısı (`src/schemgen.js` içerik özeti; `src/multicommit.js` tek geri alma adımı).<!-- /geliştirici -->

> **Markalar.** Komut, menü ve şablon adlarında hiçbir PLC / SCADA üreticisinin ya da yazılımının adı kullanılmaz. Kanal makroları, alarm kuralları ve mimik sembolleri VoltCAD'in kendi kurgusal / genel örnekleridir; hiçbir üreticinin makrosu, kütüphanesi, tablosu ya da dosya biçimi değildir. Gerçek proje verisi kullanıcı tarafından içe aktarılır.

## Komutlar
| Komut | İş |
|---|---|
| `PLCPAGES`, `PLCSAYFA`, `PLCKARTSAYFA` | Kart / kanal şema sayfalarını üretir ya da yeniden üretir. Pencerede kartlar, sayfa başına kanal (4–32, varsayılan 16), pafta öneki / ilk sayfa no, açıklama ve G/Ç türü başına kanal makrosu (yerleşik ya da `.vmac` kütüphanesinden) seçilir. "Elle değiştirilmiş (kilitsiz) sayfaları da yenile" isteğe bağlıdır |
| `PLCPAGELOCK`, `PLCSAYFAKILIT` | Etkin PLC sayfasını kilitler / kilidini açar (kilitli sayfa yeniden üretimde, "yenile" seçiliyken de korunur) |
| `PLCRECONCILE`, `PLCGERIOKU`, `PLCGERİOKU` | Düzenlenmiş atama listesini (XLSX ya da CSV) okur, satırları **UID** ile modele eşler, farkları tabloda gösterir (satır, kanal, adres, işlem, alan, modeldeki / tablodaki değer); **Uygula** ile model ve üretilmiş sayfa metinleri tek geri alma adımıyla güncellenir |
| `PLCALARM`, `ALARMLISTE`, `PLCALARMLIST` | Kural tablosundan alarm listesi; öncelik dağılımı, kuralsız etiketler, uyarılar; XLSX / CSV kaydı; kural tablosu (JSON) düzenlenip projeye kaydedilebilir |
| `PLCMIMIC`, `PLCMIMIK`, `SCADAMIMIK` | Etiket adlarıyla sade mimik SVG'si (isteğe bağlı akış JSON'u ile) |

`Elektrik → PLC` menüsünde PLCSAYFA, PLCGERIOKU, PLCALARM ve PLCMIMIK için birer öğe vardır. Bütün değişiklikler tek geri alma adımıdır (journal `cmd`: `PLCSAYFA`, `PLCSAYFAKILIT`, `PLCGERIOKU`, `PLCALARM`).

## 1. Kart / kanal sayfaları (`src/plc/pages.js`)

### Bölme
Atama listesi (`assignmentRows`, `docs/features/plc.md`) kart sırasıyla (istasyon → raf → yuva) okunur; her G/Ç kartının kanalları sayfa başına kanal sayısına göre bölünür. **Sayfa sayısı = ⌈kanal / perPage⌉**: 32 kanallı kart, 16 kanal/sayfa ile 2 sayfadır. Kart dışı (kanal sayısı azaltılmış) noktalar sayfaya çizilmez (kural `PLC.CHANNEL` bildirir). İşlemci, güç kaynağı ve haberleşme kartlarının sayfası yoktur.

### Sayfa düzeni (A3 yatay, mm)
- Izgara dikdörtgeni `[10, 30, 410, 287]`, 6 satır; **sütun sayısı = sayfa başına kanal**: çapraz referans ve sayfa/sütun adresi kanal konumunu gösterir. Sayfa, çok hatlı şema sayfası olarak kaydedilir.
- Antet: açıklama, istasyon, sayfa no. Başlık: kart etiketi (`A1 R0.S2 DI32`), kart DT'si, açıklama; alt satırda kanal aralığı, adres aralığı (sayfadaki ilk…son kanal), sinyal türü, katalog kimliği ve "sayfa k/n".
- Kart kutusu (y 230–260): her kanal sütununda kanal no ve **adres** (atama listesindeki adresin aynısı: elle adres varsa o, yoksa otomatik).
- L+ (y 175) ve M (y 165) potansiyel hatları sayfa boyunca yatay tellerdir; kanal telleriyle birlikte `E-TEL-PLC` katmanındadır, başlarında potansiyel tanımı vardır: şema ağına, tel numaralamaya ve tel listesine girer. Eski sayfalar PLCSAYFA ile yeniden üretilince bağlanır.

### Kanal makroları (`.vmac`)
Her kanal, SEMAURET ile aynı makro motoruyla (`src/macros.js instantiate`) yerleştirilir. Yerleşik makrolar (`builtinMacros()`, `normalizeMacro` ile doğrulanmış `.vmac` nesneleri; `serializeVmac` ile dışa aktarılabilir):

| Makro | Çizim (taban noktası: kart kutusunun alt kenarı, sütun ortası) |
|---|---|
| `PLC DI kanalı` | kart ucu (`VC_KLEMENS`, DT = kart DT'si, BN = uç) → saha kontağı (`VC_KONTAK_NO`) → L+ |
| `PLC DO kanalı` | kart ucu → yük bobini (`VC_BOBIN`) → M |
| `PLC AI kanalı` | kart ucu → verici kutusu (sinyal türü yazılı) → M |
| `PLC AO kanalı` | kart ucu → eyleyici kutusu → M |

Parametreler: `{$KANAL}`, `{$ADRES}`, `{$SEMBOL}`, `{$ACIKLAMA}`, `{$CIHAZ}`, `{$SAYFA}` (cihazın sayfa/sütunu), `{$UC}`, `{$KARTDT}`, `{$SINYAL}`, `{$YEDEK}`. Yedek kanalda saha sembolü ve potansiyel teli çizilmez, yerine `YEDEK` yazılır (makro koşulları `when: {"!=": [{"var": "YEDEK"}, "1"]}`). Sembol, açıklama ve cihaz dikey metinlerdir (40 / 44 karakterde `…` ile kısaltılır). DIO kartında yön (I / Q) DI ya da DO makrosunu seçer.

Kullanıcı makrosu: `.vmac` kütüphanesindeki (jenerik / proje / kullanıcı) bir makronun adı G/Ç türü için seçilebilir; ad bulunamazsa yerleşik makro kullanılır ve uyarı verilir. Kullanıcı makrosu aynı parametre adlarını kullanmalıdır; tek bir `{$AD}` taşıyan metinler reconcile'da güncellenebilir.

**Kart DT'si ve uç:** kartın DT'si (`-K10`) geçerliyse o, değilse istasyonun DT'si kullanılır. Uç (BN) noktanın klemens alanıdır; boşsa kart DT'sinde kanal no, istasyon DT'sinde `yuva.kanal`; istasyon DT'sini paylaşan G/Ç kartları birden çok raftaysa ilk raftan sonrakilerde `raf.yuva.kanal` (aynı istasyondaki kartların uçları çakışmasın). UCNUM ve KLEMENS kart uçlarını numaralamaz. Saha cihazları (kontak, bobin) DT taşımaz: cihazın tam tanımı (`=AYD+TP1-M1`) metin olarak yazılır — çapraz referans cihazın kendi şema sayfasından yürür.

### Yeniden üretim ve koruma
- <!-- geliştirici -->Sayfa içerik özeti (`src/schemgen.js pageHash`: türetilmiş nesneler ve CREF öznitelikleri hariç, sıradan bağımsız) kayıtta saklanır.<!-- /geliştirici --> Özet değişmişse sayfa **elle değiştirilmiş** sayılır ve korunur; **o kartın bütün sayfaları** yeniden üretilmez (aynı kart iki kez çizilmesin), uyarı verilir. "Yenile" seçeneği elle değişmiş sayfaları da yeniler; **kilitli** sayfa her durumda korunur.
- Kapsam: yalnız seçilen kartların sayfaları yenilenir; modelden silinmiş kartın (kilitsiz) sayfası kaldırılır.
- Sayfa adları ve numaraları kullanıcı paftalarıyla ve korunan sayfalarla çakışmaz (dolu numara atlanır). PLC sayfalarının sekme yuvaları sayfa numarası sırasıyla doldurulur; kullanıcı paftaları yerinde kalır.
- Tek geri alma adımı: paftalar, sayfa kayıtları ve PLCSAYFA durumu birlikte geri alınır.

### Nerede saklanır
- Model belgesinde `doc.vcPlcPages = {v: 1, settings: {perPage, prefix, startPage, desc, macros}, pages: [{pid, name, pageNo, card, from, to, hash, locked}], alarmRules?}` → `.vcad` yerel kanca `plcpages`.
- Paftada `L._vcPlcPg = pid`; üretilen nesnelerde `_plcpg` = `"pid"` (donatı), `"pid!"` (kilitli antet çerçevesi), `"pid:kanal"` (kanal makrosu); tek değer taşıyan metinlerde `_plcf` = parametre adı (`SEMBOL`, `ADRES` …).
- DXF: nesne başına VOLTCAD XDATA alanları `plcpages`, `plcfield` ve `plccard` (donatı nesnelerinde kartın UID'si, `_plccard`). Sayfa kayıtları DXF'e yazılmaz; DXF açılınca kayıtlar silinir ve sayfalar işaretlerden yeniden tanınır: kart `plccard` alanından, kanal aralığı kanal işaretlerinden türetilir (böylece yalnız bazı kartları yenileyen PLCSAYFA eski sayfaları kaldırır, PLCGERIOKU sayfa metinlerini günceller). Kayıtsız sayfada işaretsiz nesne varsa "elle değişmiş" sayılır. Bu alandan önce üretilip DXF'e yazılmış sayfaların kartı bilinmez: PLCSAYFA'yı kart süzgeci olmadan çalıştırın.
- Kilit açma (PLCSAYFAKILIT): sayfa özeti çerçeve işareti `pid!` → `pid` değiştikten sonraki içerikle kaydedilir; kilidi açılan sayfa "elle değişmiş" sayılmaz ve bir sonraki PLCSAYFA'da yenilenir.

## 2. Tablodan geri okuma — reconcile (`src/plc/reconcile.js`)

### Kimlik
PLCDISA → "Atama listesi XLSX" (ve bu birimin önizlemesi) "Atama listesi" sayfasının son sütununa **Kimlik** yazar: kullanılan kanalda noktanın kalıcı UID'si (`src/uid.js`), boş kanalda kartın kimliği ile kanal no. Kullanıcı tabloyu Excel'de düzenler (sembol, açıklama, cihaz, adres, veri tipi, sinyal türü, klemens, damar, yedek); satır silmek ya da sıralamak eşlemeyi bozmaz.

### Eşleme ve fark (`readSheet`, `diffSheet`)
- Sayfa: adı "Atama listesi" olan, yoksa Kimlik ya da Adres sütunu bulunan ilk sayfa (`src/xlsx.js readWorkbook`; CSV için `parseCsv`, ayraç otomatik). Sütunlar başlık adıyla eşlenir (Türkçe / İngilizce: Sembol/Symbol/Tag, Adres/Address, Veri tipi/DataType, Açıklama/Comment, Açıklama (EN), Cihaz (DT)/Device, Klemens/Terminal, Damar/Core, Yedek/Spare, Sinyal/Signal, Kimlik/UID).
- **Sinyal** sütunu kanalın etkin sinyal türünü (noktanınki, yoksa kartınki) taşır. Değişen değer geçerli sinyal türlerinden değilse atlanır ve uyarılır; kartın türüne eşit değer noktayı "kartı izler" (boş) yapar; sayısal / analog sınıfı kartla uyuşmayan değer uygulanır ama uyarılır (PLC denetimi `PLC.SIGNAL` da bildirir). Sinyal türü alarm kurallarını (4-20mA / 0-10V / PT100) belirler.
- Satır önce **UID** ile eşlenir; dışa aktarmadan sonra dolan boş kanal da bulunur. Kimlik sütunu yoksa ya da hücre boşsa adresle eşlenir (sayısı bildirilir); aynı adres birden çok kanaldaysa İstasyon, Kart ve Kanal sütunları ayırır, yine belirsizse satır atlanır ve uyarılır. Geçerli biçimde olup modelde bulunmayan kimlik (kart silinmiş, başka proje) "bilinmeyen" olarak raporlanır; aynı kanal iki kez geçerse ilk satır kullanılır.
- Alan kuralları: metin alanları birebir karşılaştırılır. **Adres** hücresi geçerli adresle aynıysa değişiklik yoktur; otomatik adrese eşitse elle adres silinir; başka bir geçerli adresse (IEC 61131-3 madde 6.5.5 söz dizimi) elle adres olur; geçersizse satır atlanır ve uyarılır. **Veri tipi** gösterilen varsayılanla aynıysa değişmez; bilinmeyen tip atlanır. **Yedek**: `evet / yes / x / 1 / true`. Geçersiz tanımlayıcı (IEC 61131-3 madde 6.1.2) uyarı olarak bildirilir, engellemez.
- Tabloda satırı olmayan kanal değişmez (tablodan satır silmek kanalı boşaltmaz; boşaltmak için hücreleri temizleyin).

### İşlemler ve önizleme (`diffOps`, `applyPlcOps`, `pageTextOps`)
<!-- geliştirici -->
- Farklar UID anahtarlı işlem listesine çevrilir — `src/ops.js` işlem biçiminin PLC modeline uyarlaması: `{op:'mod', uid, patch}`, `{op:'add', card, ch, patch}` (boş kanala yeni nokta), `{op:'del', uid}` (bütün alanları temizlenen kanal).
<!-- /geliştirici -->
- Toplu işlem **bölünmez** (tek hata varsa hiçbiri uygulanmaz; dolu kanala ekleme, kart dışı kanal, bilinmeyen alan / UID, geçersiz tip / adres hata). Dönüş: özet (eklenen, değişen, silinen, alan sayıları), **ters işlemler** (uygulanınca özgün model) ve önizleme modeli; dryRun'da `model` verilmez.
- <!-- geliştirici -->Üretilmiş PLC sayfalarında tek değer taşıyan metinler (`_plcf`), kart ucu adları (BN) ve başlıktaki adres aralığı yeni değerlere göre `src/ops.js` işlemlerine (`{op:'mod', uid, patch: {text | attribs}}`) çevrilir ve her sayfa belgesinde **`applyOps(..., {dryRun: true})`** ile doğrulanır; önizlemede "N metin güncellenecek" gösterilir.<!-- /geliştirici --> Yedek işareti gibi yapısal değişiklikler metinle güncellenemez: bu sayfalar "PLCSAYFA ile yeniden üretin" olarak listelenir.
- **Uygula:** PLC modeli, sayfa metinleri ve sayfa içerik özetleri (güncellenen sayfa "elle değişmiş" sayılmasın; önceden elle değiştirilmiş sayfanın koruması sürer) tek geri alma adımıdır (`commitAcross`).

## 3. Alarm listesi (`src/plc/alarms.js`)

### Kural tablosu
İlk eşleşen kural kazanır. Kural: `{id, label, when: {kind?: [DI|DO|AI|AO], sigType?: [...], match?: düzenli ifade}, alarms: [...]}`. `match` sembol + açıklamaya uygulanır (büyük/küçük harf duyarsız, Türkçe harfler sadeleştirilerek: `ARIZA`, `TERMIK`). Geri başvurulu ya da iç içe niceleyicili (yavaş) desenler reddedilir. Alarm: `{suffix, type, text, priority 1–4, setpoint (% ölçüm aralığı), delay (s), deadband (%), active (STATE), pair (DISCREPANCY)}`.

| Varsayılan kural | Eşleşme | Alarmlar |
|---|---|---|
| `ariza` | DI, `ARIZA|HATA|TERMIK|FAULT|TRIP|ACIL|ESTOP|KACAK|ALARM` | `_AL` durum alarmı, aktif 0 (kopuk tel güvenli), Yüksek |
| `seviye` | DI, `SEVIYE|LEVEL|BASINC|AKIS…` | `_AL` durum, aktif 1, 2 s, Orta |
| `komut` | DO, `KOMUT|CMD|CALISTIR|START…` | `_UYM` komut / geri bildirim uyuşmazlığı (aynı cihazda `CALIS|RUN|GERI|FB|ONAY` desenli DI), 5 s, Yüksek |
| `ai420` | AI, 4–20 mA | HH %95 (Acil), H %85, L %15, LL %5 (Acil), `_F` sinyal hatası |
| `ai010` | AI, 0–10 V | H %90, L %10 |
| `pt100` | AI, PT100 | H %85 (Yüksek), L %10 (Düşük), `_F` sensör kopuk / kısa devre |
| `aigenel` | öteki AI | H %90, L %10 |

Sayı ve öncelikler **proje kabulüdür, standart değeri değildir**; alarm rasyonalizasyonunda gözden geçirilmelidir. Kural tablosu pencerede JSON olarak düzenlenir ve projeye kaydedilir (varsayılana dönüldüğünde kayıt silinir).

### Formüller ve kaynaklar
- Ayar değeri ölçüm aralığının yüzdesidir (mühendislik birimi aralığı modelde yoktur). 4–20 mA kanalda akım karşılığı **I = 4 + 16 · p / 100 mA** (p yüzde; %95 → 19,2 mA); 0–10 V kanalda **U = 10 · p / 100 V**.
- 4–20 mA sinyal hatası sınırları **< 3,6 mA ya da > 21 mA** — NAMUR NE 43 önerisi (kendi ifademizle). 0–10 V kanalda canlı sıfır olmadığından tel kopukluğu bu yolla ayırt edilemez (alarm üretilmez). PT100 (IEC 60751 platin direnç termometresi) kanalında sensör hatası kartın aralık dışı tanı bitiyle tanınır; sayısal sınır verilmez.
- Öncelik (1 Acil, 2 Yüksek, 3 Orta, 4 Düşük), gecikme, ölü bant ve alarm etiketi kavramları **IEC 62682** (proses endüstrisinde alarm yönetimi) ve ANSI/ISA-18.2 alarm yaşam döngüsü fikrine dayanır: öncelik, sonucun ağırlığı ve izin verilen tepki süresiyle belirlenir. Standart metni kopyalanmamıştır.
- Durum alarmında "aktif 0" seçimi, arıza girişlerinin açan kontakla (kopuk telde alarm veren, güvenli yönde) bağlanması alışkanlığını yansıtır.

### Çıktı
Alarm satırı: alarm etiketi (`SEMBOL_EK`, IEC 61131-3 tanımlayıcısına çevrilir; çakışmada `_2` …), kaynak sembol, adres, tür, koşul metni, ayar değeri, gecikme, ölü bant, öncelik, mesaj (`açıklama: alarm metni`), cihaz, istasyon, kural; kimlik `noktaUID:ek` (yeniden üretimde kararlı). Yedek ve sembolsüz kanallar alarm üretmez. XLSX: "Alarm listesi" (süzgeçli, başlık dondurulmuş) + "Kurallar"; CSV `;` ayraçlı, UTF-8 BOM.

## 4. SCADA mimik SVG'si (`src/plc/mimic.js`)
- Düz SVG 1.1 (betik, dış başvuru, gömülü yazı tipi yok). Her etiket **bir kez** `<text class="tag …" id="tag-SEMBOL" data-tag="SEMBOL" data-addr="%I0.0" data-type="BOOL" data-io="DI">` öğesidir (araç ipucu: adres — açıklama); yanında `data-ind` öznitelikli durum kutusu vardır. SCADA / HMI aracında bağlama bu özniteliklerle yapılır; belirli bir ürünün mimik biçimi değildir.
- **Varsayılan düzen:** her istasyon yatay bir proses / bara hattıdır; etiketler cihaz DT'sine göre gruplanır ve gruplar hatta asılır (cihazsızlar "Diğer"). Çift sembol (kural `PLC.DUPSYM`) bir kez çizilir.
- **Akış düzeni:** `[{id, label, kind?, parent?, devices?: [DT…], tags?: [sembol…]}]` düğüm listesi ağaç olarak çizilir (kök üstte, genişlik yaprak sayısına göre); etiketler düğüme sembolle ya da cihaz DT'siyle bağlanır. Bağlanmayan etiketler "Bağlanmamış etiketler" bölümünde listelenir. Döngülü ya da üstü bulunmayan düğümler kök sayılır.
- Sembol türü cihaz DT'sinin son ürün düzeyindeki **IEC 81346-2** sınıf harfi önekinden sezgiyle seçilir (M motor, QM/Y vana, B ölçüm, P/H gösterge, T sürücü, Q/K anahtarlama, W/X/A pano) — proje kabulüdür; akış düğümünde `kind` ile değiştirilebilir.
- Bütün metinler XML kaçışlıdır; kimlikler tekildir. `svgWellFormed` dışa aktarma öncesi iyi biçimlilik denetimi yapar.

## Varsayımlar ve sınırlar
- Kanal makroları genel (sade) gösterimdir: iki telli verici beslemesi, kart besleme ucu (L+/M) ve ortak (common) grupları, sigorta ve ara röle çizilmez; gerekirse kullanıcı `.vmac` makrosuyla değiştirilir.
- Saha cihazı sembolleri DT taşımaz (çapraz referans cihazın kendi sayfasından): cihaz listesinde, malzeme listesinde ve DT denetiminde sayılmaz, tel listesinde ucu `?` görünür. Kart ucu klemens planına girmez; malzeme listesinde kartın kendisi yazılır.
- Reconcile yalnız mevcut kanallara yazar: kart ekleme / silme, kanal taşıma ve istasyon değişikliği tablodan okunmaz (PLCKART). Yalnız "Atama listesi" sayfası okunur; "Kartlar" sayfası bilgi amaçlıdır.
- Alarm ayar değerleri ölçüm aralığı yüzdesidir; mühendislik birimi, histerezis ayrıntısı ve alarm bastırma (shelving, durum tabanlı bastırma) bu birimde yoktur.
- Mimik akışı kullanıcı verir; pano projesinin tek hattından ya da ağ modelinden otomatik akış çıkarımı yapılmaz.
- PLCopen XML / tag XML dışa aktarma PLC birimindedir (`docs/features/plc.md`); AutomationML, OPC UA NodeSet, GSDML/ESI okuma bu birimin kapsamı dışındadır.
