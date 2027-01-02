# Bildirime dayalı kural motoru ve MESAJLAR paleti (Dalga 2c-1)

Proje ve çizim denetimleri tek bir **kural motorunda** toplanır. Her denetim ortak **bulgu şemasında** bir kayıt üretir. Bulgular sağ paneldeki **Mesajlar** sekmesinde listelenir. Bir bulguya tıklanınca ilgili nesneler seçilir ve görünüm onlara yakınlaşır.

Kurallar veri olarak yazılır (paket = JSON ya da JS nesnesi). Mevzuat metni kopyalanmaz: kuralda yalnız madde numarası ve kendi ifademiz bulunur.

Kod:
- `src/rules.js`: motor, bulgu şeması, facet/kısıt değerlendirmesi, paket doğrulama, yok sayma deposu, CSV. Saf mantıktır, DOM kullanmaz.
- `src/rules/index.js`: yerleşik paket listesi.
- `src/rules/panel-rows.js`: pano cetveli satır kuralları. `panel.js rowIssues` ile kural motoru bu tek tanımı ortak kullanır.
- `src/rules/panel.js`: "panel" paketi (satır kuralları + pano düzeyi kurallar).
- `src/rules/net.js`: "net" paketi (bağlantı grafiği / NETDENETIM bulguları).
- `src/rules/drawing.js`: "drawing" paketi. Yalnız veri içerir; kullanıcı JSON paketleri için örnektir.
- `src/ext/rules.js`: komutlar, canlı denetim, kalıcılık (.vcad, proje, DXF XDATA).
- `src/ext/messages.js`: MESAJLAR paleti.

Testler: `tests/rules.test.js`, `tests/rules-ext.test.js`.

## Komutlar

| Komut (AutoCAD tarzı / Türkçe) | İşlev |
|---|---|
| `KURALDENETIM`, `KURALDENETİM`, `RULECHECK`, `CHECKRULES` | Etkin paketlerin hepsini çalıştırır, Mesajlar sekmesini açar ve komut satırına özet yazar. |
| `MESAJLAR`, `MESSAGES`, `MESAJ` | Mesajlar sekmesini açar. Denetim hiç çalışmadıysa önce çalıştırır. |
| `KURALCANLI`, `RULESLIVE` | Canlı denetimi açar ya da kapatır (sistem değişkeni `RULELIVE`). |
| `KURALLAR`, `RULES`, `RULEPACKS`, `KURALPAKET` | Paket ve kural listesini açar. Burada paket ya da kural etkinleştirilir, kullanıcı JSON paketi yüklenir ya da kaldırılır, paket JSON olarak indirilir. |
| `KURALYUKLE`, `KURALYÜKLE`, `RULELOAD` | Kullanıcı JSON kural paketi yükler. |
| `MESAJCSV`, `MESSAGESCSV` | Bulguları CSV olarak kaydeder (`;` ayraçlı, UTF-8 BOM; Excel'in Türkçe ayarıyla açılır). |
| `YOKSAYSIFIRLA`, `RULEIGNORERESET` | Yok sayma listesini temizler. |

Menü: **Elektrik → Kural ve denetim** altında Kural denetimi, Mesajlar paleti ve Kural paketleri vardır.

Sistem değişkeni:
- `RULELIVE` (0/1, varsayılan 1). Değer 1 iken her değişiklikten (geri al ve yinele dahil) 600 ms sonra yeniden denetim yapılır (son denetim 0,3 sn'den uzun sürdüyse daha geç, en çok 15 sn). Bunun için denetimin o oturumda en az bir kez çalışmış olması gerekir. Değer tarayıcıda saklanır.
- Çizim ya da proje girdisi son denetimden sonra değiştiyse palette "bulgular eski" uyarısı ve sekme adında "…" görünür; "tüm kurallar sağlanıyor" yazılmaz. `RULELIVE` 0 iken uyarı siz yeniden denetleyene dek kalır. CSV, eskiyse yeniden denetlenen bulgularla yazılır. Yeni açılan çizim denetlenene dek "Henüz denetlenmedi" yazar.
- Pano penceresindeki gibi çizimi değiştirmeyen proje düzenlemeleri de bulguları eski yapar ve canlı kipte yeniden denetim başlatır. Etkin panonun değişmesi ve yok sayma listesi bunu yapmaz.
- `SETVAR` ve LISP `(getvar "RULELIVE")` / `(setvar "RULELIVE" 0)` ile de okunur ve yazılır.

## Mesajlar paleti

- **Üst satır:** Denetle düğmesi, Canlı kutusu, CSV (yalnız görünen bulgular), Paketler. Altında özet yer alır: şiddete göre açık bulgu sayısı, yok sayılan, düzelen ve son denetim saati.
- **Şiddet süzgeci:** Hata ●, Boyut yetersiz ◆, Uyarı ▲, Bilgi ℹ, Kontrol edilemedi ?. Her birinin yanında sayısı yazar. Seçim tarayıcıda saklanır.
- **Paket ve durum süzgeci:** Açık, Yok sayıldı, Düzeldi ya da Tümü.
- **Arama:** kod, ileti, pano, devre, madde ve öneri alanlarında aranır. Büyük/küçük harf ayrımı yapılmaz.
- **Satıra tıklama:** bulgunun nesneleri seçilir ve görünüm yakınlaşır.
  - Nesne kimliği geçersiz olduysa nesne UID ile bulunur.
  - Pano/devre bulgularında nesneler bağlantı grafiğinden çözülür: devrenin yük sembolleri ve güzergâhları ya da pano sembolü.
  - Nesneler başka paftadaysa pafta adı bildirilir. Çizimde karşılığı yoksa pano/devre adı bildirilir.
  - Seçili satırda düzeltme önerisi gösterilir. Satırın ipucunda kod, madde, öneri ve bulgu kimliği yer alır.
- **Yok say / Geri al:** yok sayma kalıcıdır (bkz. Kalıcılık).
- **Sekme etiketi:** açık hata + boyut yetersiz + uyarı sayısını gösterir, ör. `Mesajlar (7)`.
- **Sınır:** ilk 400 satır çizilir. Kalanlar için süzgeç ya da CSV kullanılır.

## Bulgu şeması

<!-- geliştirici -->Bulgular tek şemada tutulur:<!-- /geliştirici -->

```text
{
  id:       'PNL.IZ@0abc123',     // kod + başvuruların kararlı özeti (FNV-1a 32 bit, base36)
  code:     'PNL.IZ',
  severity: 'error' | 'dimfail' | 'warning' | 'info' | 'unchecked',
  message:  'In 25 A > Iz′ 18,5 A …',   text: (message ile aynı; §4.3 adı)
  pack:     'panel',  source: 'dim' | 'net' | 'schem' | 'tcc' | 'cabinet' | 'user',  rule: 'PNL.IZ',
  clause:   'IEC 60364-4-43 433.1 (In ≤ Iz)',
  fix:      'Kesiti büyütün …',  fixCmd: null,
  state:    'open' | 'ignored' | 'fixed',   // §4.3 'new' = 'open'
  mode:     null,                           // işletme modu (2c-4 sonrası)
  refs:     { uids: [UID…], panel: 'TP-1', circuit: '3', ents: [{sheet, id, uid}] },
  uid:      [UID…],                         // refs.uids ile aynı (§4.3 adı)
  data:     { … }                           // kurala özel ek veri (ör. {kind: 'Iz'})
}
```

**Şiddetler.** Sıra: error > dimfail > warning > info > unchecked.
- `dimfail`: boyutlandırma yetersizliği. `dimension` paketi (BOYUTLANDIR) kullanır ([dimension.md](dimension.md)).
- `unchecked`: kontrol edilemeyen durum, ör. Iz′ tablosu olmayan kablo.
- Eski adlar kabul edilir: `warn` → `warning`, `hata` → `error`, `new` → `open`.

**Kimlik.** Bulgu kimliği şunlardan türetilir:
- kod,
- sıralı UID listesi,
- pano ve devre,
- UID yoksa nesne kimlikleri,
- kuralın verdiği ek anahtar.

Pano adıyla tanınır; panonun iç kimliği (`pn.uid`, PANOYERLESIM açılınca verilir) bulgu kimliğine girmez. rc.7 ve öncesinde giriyordu: o sürümde yok sayılan bulgu eski kimliğiyle de tanınır (`oldId`).

Devre satırlarının UID'si yoktur. Aynı panoda devre numarası yinelenen ya da boş olan satırlarda ikinci ve sonraki satırlar sıra anahtarı alır (`#2`, `#3`…). Böylece her satırın bulgusu ayrı listelenir; ilk satırın kimliği değişmez.

Aynı sorun yeniden denetlendiğinde aynı kimliği alır. Yok sayma listesi bu kimlikle tutulur.

**Durumlar.**
- `open`: açık bulgu.
- `ignored`: kimliği yok sayma listesinde olan bulgu.
- `fixed`: önceki denetimde açık olup artık üretilmeyen bulgu. Yalnız bir tur listede kalır.
- Kapatılan kuralın, kapatılan paketin ve hata veren kuralın eski bulguları `fixed` sayılmaz.

## Kural paketleri ve facet modeli

<!-- geliştirici -->Paket yapısı:<!-- /geliştirici -->

```text
{id, name, version?, desc?, source?, enabled?, rules: [Kural]}
```

<!-- geliştirici -->Kural yapısı:<!-- /geliştirici -->

```text
{code, scope, severity, title?, clause?, fix?, fixCmd?, enabled?,
 applicability?: [Facet], requirements?: [Facet], message?: 'şablon' ,
 check?: (hedef, ctx) => null | {message, …} | [{…}]}      // yalnız JS paketlerinde
```

Kapsam (`scope`) değerleri ve hedefleri:
- `entity`: model ve pafta nesneleri.
  - Alanlar: `type`, `layer`, `block`, `uid`, `sheet`, `color`, `linetype`, ayrıca nesnenin kendi alanları (nokta yolu ile, ör. `insertionPoint.x`).
  - Öznitelikler `attr` facet'i ile okunur.
- `load`: bağlantı grafiğinin yük sembolü düğümleri: `label`, `cat`, `n`, `W`, `gucMissing`, `pano`, `devre`, `inferred`.
- `panel`: pano projesi + `computeProject` sonucu. Alanlar: `name`, `main`, `It`, `Imax`, `warnMain`, `feedAmp.okIz`, `Ik3`, `Ze` … (pano alanları ve sonuç alanları birlikte).
- `circuit`: pano cetveli satırları (hesaplanmış). Alanlar: `no`, `kind`, `I`, `InUsed`, `IzC`, `okIz`, `pct`, `cum`, `loop.ok` … Tali pano çıkışları da `→TP-2` numarasıyla bu kapsamdadır.
- `project`: tek hedef (pano projesi). Çoğunlukla `check` ile kullanılır.

Facet modeli buildingSMART IDS / IfcOpenShell ifctester `facet.py` yapısından **fikir olarak** alınmıştır; kod alınmamıştır. IDS şeması da kopyalanmamıştır.

**Uygulanabilirlik ve gereksinim.** `applicability` facet'lerinin hepsi tutan hedeflere `requirements` uygulanır. Sağlanmayan gereksinim varsa bulgu üretilir. İleti şablonu yoksa ileti, sağlanmayan facet'lerin Türkçe açıklamasından kurulur.

**Facet türleri.**
- `entity`: tür.
- `prop`: alan (`name`, nokta yolu).
- `attr`: blok özniteliği (`name` = etiket).
- `layer`: katman.
- `block`: blok adı.

**Kardinalite** (`attr` / `prop`):
- `required` (varsayılan): değer bulunmalı ve kısıtı sağlamalı.
- `optional`: değer varsa kısıtı sağlamalı.
- `prohibited`:
  - kısıt verilmemişse değer hiç bulunmamalı,
  - kısıt verilmişse kısıtı sağlayan bir değer bulunmamalı. Ör. `warnMain` = true olmamalı.
- Uygulanabilirlikte eksik değer hiçbir zaman eşleşmez.

**Kısıt** (birden çok alan verilirse hepsi sağlanmalı):
- Düz değer: eşitlik. Sayılar sayısal karşılaştırılır (`'1,5'` = 1.5). Mantıksal ve dizgi değerler birebir karşılaştırılır.
- `{enumeration: [...]}`: değer listedekilerden biri olmalı.
- `{pattern: 'E-.*'}`: düzenli ifade **baştan sona** eşleşmelidir (XSD kalıbı gibi; en çok 200 karakter). Felaket geri izleme riski taşıyan kalıplar reddedilir: yinelenen bir grubun içinde yine sınırsız niceleyici ya da seçenek bulunması (ör. `(a+)+`, `(a|aa)*`, `(.*x){2,}`) ve geri başvurular (`\1`, `\k<ad>`). Paket doğrulaması bunları hata olarak bildirir; doğrulanmadan kaydedilmiş bir pakette de bu kalıp "sağlanmadı" sayılır ve derlenmez. Böylece .vcad ile gelen bir kullanıcı paketi arayüzü donduramaz.
- `{min, max, minExclusive, maxExclusive}`: sayısal sınırlar. Sayı olmayan değer başarısız olur.
- `{minLength, maxLength}`: uzunluk sınırları.
- `{not: kısıt}`: VoltCAD eki; IDS'te yoktur.

**İleti şablonu.**
- `{ad}`: hedef alanı.
- `{ad:1}`: 1 ondalıkla Türkçe sayı.
- `{attr:GUC}`: öznitelik.
- `{label}`: hedefin adı.
- Değer yoksa `—` yazılır.

**JSON paketleri** (kullanıcı).
- İşlev içeremez: `check` ve işlev `message` reddedilir.
- Kimlik bir yerleşik paketle çakışamaz.
- Doğrulama denetler: kod biçimi ve tekrarı, kapsam, şiddet, facet türü, kardinalite, kalıbın derlenmesi ve sayısal sınırlar.
- <!-- geliştirici -->Örnek: `src/rules/drawing.js`, ya da KURALLAR → "JSON" ile indirilen paket.<!-- /geliştirici -->

```json
{
  "id": "ofis", "name": "Ofis standardı", "version": "1",
  "rules": [{
    "code": "OFS.PRIZ", "scope": "entity", "severity": "warning",
    "applicability": [{"facet": "entity", "value": "INSERT"}, {"facet": "block", "value": {"pattern": "VC_PRIZ.*"}}],
    "requirements": [{"facet": "layer", "value": "E-PRIZ"}, {"facet": "attr", "name": "GUC", "value": {"min": 0}}],
    "message": "{block}: katman {layer}, GUC {attr:GUC}",
    "fix": "E-PRIZ katmanına taşıyın, GUC yazın"
  }]
}
```

**Yalıtım.** Bir kural hata verirse yalnız o kural atlanır ve palette "N kural çalıştırılamadı" olarak listelenir. Diğer kurallar çalışmaya devam eder.

## Yerleşik paketler

### `panel`: pano cetveli (source `dim`)

<!-- geliştirici -->Satır kuralları `src/rules/panel-rows.js` içindedir.<!-- /geliştirici -->

<!-- geliştirici -->`panel.js rowIssues` artık bu listeyi kullanan bir bağdaştırıcıdır.<!-- /geliştirici --> <!-- geliştirici -->Çıktısı öncekiyle birebir aynıdır: aynı `{kind, text, warn?}` dizisi, aynı sıra.<!-- /geliştirici --> <!-- geliştirici -->Bu durum `tests/rules.test.js` içinde eski işlevin kopyasıyla karşılaştırılarak doğrulanır (rastgele 240 satır + fikstür projesi).<!-- /geliştirici --> Pano cetveli, rapor (`elreport.js`) ve tesisat denetimi (`autocircuit.js`) değişmeden aynı denetimleri kullanır.

| Kod | Şiddet | Koşul | Madde |
|---|---|---|---|
| `PNL.IN` | error | In < Ib | IEC 60364-4-43 433.1 |
| `PNL.INLF` | unchecked | Yük akışında (düşen gerilimle) akım > 1,05·In (bütün cihazlarda kullanılan alt sınır: IEC 60947-2; IEC 60898-1'de 1,13·In); Ib ≤ In sağlansa da "uygun" denmez | IEC 60364-4-43 433.1 |
| `PNL.MAINLF` | unchecked | Aynı denetim ana şalterde | IEC 60364-4-43 433.1 |
| `PNL.IZ` | error | In > Iz′ (düzeltilmiş); elle THDi3 girilmişse In > Iz,h (Ek E) | IEC 60364-4-43 433.1 |
| `PNL.THD3` | unchecked | elle girilen THDi3 ile etkin akım In değerini aşabilir ya da THDi3 Ek E tablosunun dışında | IEC 60364-5-52 Ek E |
| `PNL.IZEL` | unchecked | Iz′ tablodan bulunamıyor (Al, 60 °C kauçuk, tablo dışı; besleme hattında uçlardan biri de olsa) | IEC 60364-5-52 523 |
| `PNL.VD` | error | %e > devre türü sınırı; tali pano beslemesinde en yüklü fazdaki değer de | IEC 60364-5-52 525; İç Tesisler Yönetmeliği sınırları |
| `PNL.VDSUM` | error | kaynaktan Σ%e > sınır | IEC 60364-5-52 525 |
| `PNL.LOOP` | error | Zs·Ia > U0 (MCB ile otomatik kesme yok, KAK da yok) | IEC 60364-4-41 411.4.4 |
| `PNL.LOOPRCD` | warning | MCB ile sağlanmıyor, KAK ile sağlanıyor (yalnız TN-S) | IEC 60364-4-41 411.4.5 |
| `PNL.LOOPCMIN` | warning | Zs·Ia ≤ U0, ama cmin·U0'dan büyük: BOYUTLANDIR farklı sonuç verebilir | IEC 60364-4-41 411.4.4 |
| `PNL.CURVETYP` | warning | K / Z eğrisi: ani açma sınırı üretici belgelerindeki en yüksek değer | IEC 60898-1 |
| `PNL.RCD` / `PNL.RCD30` | error | priz devresinde KAK yok / IΔn > 30 mA | IEC 60364-4-41 411.3.3 |
| `PNL.MOTOR` | error | ani açmama sınırı < 1,2·Ist | IEC 60898-1 ani açma bantları (B 3–5·In, C 5–10·In, D 10–20·In); 125 A üstünde kompakt şalter: 0,8·Ii (IEC 60947-2) |
| `PNL.MOTORUNK` | unchecked | motor kalkışı kontrol edilemedi: cihaz kaydında geçerli açma eğrisi yok | IEC 60898-1 ani açma bantları |
| `PNL.ETA` | warning | motor verimi girilmedi (η kabul) | — |
| `PNL.KG` | warning | gömülü döşemede kg girilmedi | IEC 60364-5-52 Tablo B.52.18 / B.52.19 |
| `PNL.MAIN` | error | ana şalter In < talep akımı ya da en büyük tek devre akımı | IEC 60364-4-43 433.1 |
| `PNL.MAINCB` | warning | ana şalter In < en büyük çıkış korumasının In değeri | IEC 60364-4-43 433.1 |
| `PNL.FEEDIZ` | error | besleme kablosu Iz′ < ana şalter In (bildirime dayalı) | IEC 60364-4-43 433.1 |
| `PNL.ICN` | error | Ik3 > Icn; yalnız Ze biliniyorsa U0/Ze > Icn (Ik için alt sınırdır: uygunsuzluğu gösterir, uygunluğu göstermez → kontrol edilemedi). Besleme boyu eksikse Ik3 üst sınırdır, aşım `PNL.ICNUNK` olur | IEC 60364-4-43 434.5.1 |
| `PNL.MAINSEL`, `PNL.SEL` | info | üst cihazla seçicilik yok (ani açma bantları örtüşüyor) | IEC 60364-5-53 seçicilik; IEC 60898-1 / 60947-2 bantları |
| `PNL.RECORD` | warning | katalog kaydı kullanılmadı: tür ya da eğri kayıtla uyuşmuyor ya da kayıt bu katalogda yok | — |
| `PNL.DEVFIT` | error | satıra bağlı katalog kaydı devreye uymuyor: 3 fazda 3 kutuptan az, tek fazda tek kutuplu KAK ya da anma akımı devre korumasından / yük akımından küçük KAK | IEC 60364-4-43 431.1 |
| `PNL.DEVREC` | unchecked | satırın anma akımı bağlı kayıtta yok ya da kayıtta kutup sayısı / KAK anma akımı yazılmamış | IEC 60364-4-43 431.1 |
| `PNL.MAINPOLE` | error | ana şalterin katalog kaydı 3 kutuptan az | IEC 60364-4-43 431.1 |
| `PNL.MAINREC` | unchecked | ana şalterin anma akımı bağlı kayıtta yok ya da kayıtta kutup sayısı yazılmamış | — |
| `PNL.PDATA` | unchecked | hesabın olduğu gibi kullanamadığı pano değeri: ks, ana şalter In, %e sınırları (eksi ya da sayı değil), kök beslemenin paralel kablo sayısı (tam sayı değil) | IEC 60364-4-43 433.1 |
| `PNL.DATA` | unchecked | eksik ya da geçersiz girdi (sayı olmayan P/L, cos φ aralık dışı, faz ya da kesit yok, eksi değer, tam sayı olmayan paralel kablo sayısı): sonuç verilmez | IEC 60364-4-43 433.1 |
| `PNL.CABLE` / `PNL.FEEDCABLE` | error | kablo adındaki kesit, PE, paralel sayısı, damar sayısı ya da malzeme hesaptakinden farklı | IEC 60364-5-52 523 |
| `PNL.NONO` | warning | cetvel satırında devre numarası yok; satır hesaplarda `?n` adıyla (n: satır sırası) yer alır | IEC 60364-5-51 514.1 |
| `PNL.DUPNO` | error | aynı devre numarası panoda birden çok | IEC 60364-5-51 514.1 |
| `PNL.VDUNB` | error | dengeli yükte uygun olan Σ%e, en yüklü fazda sınırı aşıyor | IEC 60364-5-52 525 |
| `PNL.MED` | unchecked | tıbbi mekân devresi: 710 kuralları programda yok | IEC 60364-7-710 |
| `PNL.WST` | error | kablonun kısa devre dayanımı yetersiz: I²t > k²S² (bara kanalında Icw²·tcw) | IEC 60364-4-43 434.5.2 |
| `PNL.WSTUNK` | warning | kısa devre dayanımı kontrol edilemeyen devreler; pano başına tek bulgu, nedenleriyle | IEC 60364-4-43 434.5.2 |
| `PNL.LFUNK` | warning | `PNL.INLF` / `PNL.MAINLF` denetimi yapılamadı: yük akışı yakınsamadı, enerjili kaynak yok ya da hesap hata verdi; pano başına tek not, sonuç değişmez | IEC 60364-4-43 433.1 |
| `PNL.I2` | error | I2 > 1,45·Iz′ (gG sigorta) ya da motor dışı devrede aM sigorta: aşırı yük koruması yok | IEC 60364-4-43 433.1 |
| `PNL.I2AM` | unchecked | motor devresinde aM sigorta: aşırı yük korumasını veren termik röle programda tanımlı değil | IEC 60364-4-43 433.1 |
| `PNL.LEN` | warning | hat boyu girilmedi: %e ve Zs kontrol edilemedi | IEC 60364-5-52 525 |
| `PNL.NOMAIN` | error | talep akımı için uygun ana şalter anma akımı yok | IEC 60364-4-43 433.1 |
| `PNL.FEEDUNK` | unchecked | kök panonun besleme kablosunda Iz′ bilinmiyor | IEC 60364-5-52 523 |
| `PNL.FEEDVD` | error | besleme %e değeri sınırı aşıyor: kök panoda dengeli yükte ya da en yüklü fazda; tali pano beslemesini üst panonun satırında `PNL.VD` denetler | IEC 60364-5-52 525 |
| `PNL.TRAFO` / `PNL.TRAFOQ` | error / unchecked | proje trafosunun beslediği panoların talebi Sr değerini aşıyor: aktif güçle kesin / yalnız görünür güçle (kompanzasyona bağlı) ya da paralel kaynaklardan birinin gücü bilinmiyor. Ağ modelinde ek kaynak ya da kuplaj varsa hesaba katılan her işletme modunda da bakılır, ağır olan mod adıyla yazılır | IEC 60364-1 311 |
| `PNL.CALC` | error | pano hesabı yapılamadı (ör. besleme döngüsü) | — |

Kullanılan formüller (ayrıntı `src/panel.js`, `src/ampacity.js`):
- **Ib ≤ In ≤ Iz′:** Iz′ = Iz · kθ · kg (· kρ gömülüde). MCB ve kompakt şalterde I2 ≤ 1,45·In olduğundan I2 ≤ 1,45·Iz koşulu da sağlanmış olur.
- **Otomatik kesme (TN):**
  - Zs = Ze + √(R² + X²); R = c·L/(k·n·S) + c·L/(k·n·S_PE), X = 2·x′·L/(1000·n), L metre, x′ Ω/km; c = 1,2 (PVC, ~70 °C) / 1,28 (XLPE/EPR, 90 °C).
  - Ia = 5/10/20·In (B/C/D eğrisi, IEC 60898-1); K ve Z eğrisinde üretici belgelerindeki en yüksek üst sınır 14,4/3,6·In. 125 A üstünde ve tipi MCCB seçilen besleme satırında cihaz kompakt şalterdir (IEC 60947-2): Ia = 1,2·Ii; Ii girilmemişse 10·In kabul edilir ve satırda belirtilir.
  - Koşul: Zs·Ia ≤ U0.
- **Seçicilik:** alt cihazın ani açma üst sınırı, üst cihazın ani açma alt sınırından küçük olmalıdır. Kesin karar için üretici seçicilik tablosu gerekir; bulgu bu nedenle `info` düzeyindedir.

**Besleme döngüsü.** Döngü varsa pano hesabı hata verir. Bu durumda motor döngüdeki panoları ve doğrudan alt panolarını dışarıda bırakıp kalan panoları yine denetler. `PNL.CALC` bulgusu hangi panoların atlandığını söyler.

### `net`: bağlantı grafiği (source `net`)

`buildNetGraph` bulguları (`G.issues`) ortak şemaya taşınır:
- Kod: `NET.<TÜR>`, ör. `NET.DRIVERCONFLICT`, `NET.UNSUPPLIED`, `NET.LOOP`, `NET.ORPHAN`, `NET.NOTINPANEL`.
- Şiddet ve ileti netgraph'takiyle aynıdır.
- Başvurular: düğümlerin UID'leri ve çizim nesneleri. Tek pano ya da tek devre varsa `panel` / `circuit` alanları doldurulur.
- Her türe bir düzeltme önerisi eklenir.

NETDENETIM diyaloğu (`src/ext/impact.js`) değişmedi. <!-- geliştirici -->Bu diyaloğun bulgu şemasına tamamen geçirilmesi 2c-14'ün işidir.<!-- /geliştirici -->

### `drawing`: çizim nesneleri (source `schem`, yalnız veri)

| Kod | Şiddet | Kural |
|---|---|---|
| `DRW.GUC` | info | Yük sembolünde GUC özniteliği boş. O sembolün gücü bilinmediğinden bağlı güç eksik kalır; cetvele aktarılan devre "kontrol edilemedi" olur ([pano-tutarlilik.md](pano-tutarlilik.md)). |
| `DRW.GUCNUM` | warning | GUC dolu ama okunamıyor (ör. "3x100", "bilinmiyor"). `300`, `1,2 kW`, `100W`, `1.200` okunur (`electrical.js` `parsePowerW`); okunamayan güç hesaba katılmaz. |
| `DRW.LAYER` | info | PANO öznitelikli sembol `E-…` katmanında değil. |

## Nerede saklanır

Yok sayılan bulgular, kapatılan paket ve kurallar ile kullanıcı paketleri çizimle `.vcad` dosyasında saklanır.
- Bir nesneye bağlı "yok say" DXF 2004'e de yazılır; DXFUID = 0 iken yazılmaz, çünkü nesne yeniden açılışta tanınamaz. Nesne
  başına en çok 250 karakterlik bulgu kimliği taşınır; fazlası yalnız `.vcad`'de kalır.
- Nesneye bağlı olmayan yok saymalar pano projesiyle de taşınır.
- Paket ve kural seçimleri DXF'e yazılmaz.
- Paletin şiddet süzgeci ve RULELIVE bu cihazda saklanır.

<!-- geliştirici -->
- **.vcad:** `registerNativeHook('rules')` → `docExt.rules = {v: 1, ignored, disabledPacks, disabledRules, userPacks}`.**.vcad:** yok sayılan bulgular, kapatılan paket ve kurallar ile kullanıcı paketleri çizimle saklanır. Boşsa yazılmaz.
- **Pano projesi:** nesneye bağlı olmayan (UID'siz) yok saymalar pano projesinin eklenti verisine de yazılır (`project.ext.rules.ignored`). Böylece tarayıcıda saklanan proje ve proje dosyası bu yok saymaları taşır. Değerlendirmede iki depo birleştirilir.
- **DXF:** nesneye bağlı yok saymalar, nesnenin VOLTCAD XDATA'sına `_ruleIgn` alanı olarak yazılır (`registerXdataField`).
  - Değer: `;` ile ayrılmış bulgu kimlikleri, en çok 250 karakter.
  - Yükleme sırasında bu kimlikler nesnenin UID'siyle depoya geri eklenir. UID tembel okunur: alan değeri nesneyle birlikte bekletilir ve durum ilk okunduğunda (yükleme olayı ya da denetim) nesnenin o anki UID'siyle eklenir. Böylece `_uid` alanı (`src/ext/vcad2.js`) `_ruleIgn`'den sonra geri yüklense de kalıcı UID kaydedilir ve yok sayma ikinci DXF gidiş-dönüşünde de korunur.
  - `DXFUID 0` iken yok sayma bilgisi yazılmaz: UID yazılmadığı için yeniden açılışta nesne yeni UID alır ve kayıtlı kimlik hiçbir bulguyla eşleşemez.
  - Paket ve kural seçimleri ile kullanıcı paketleri DXF'e yazılmaz; yalnız .vcad'de saklanır. Pano projesi de zaten DXF'te taşınmaz.
- Paletin şiddet süzgeci ve `RULELIVE` tarayıcıda (`localStorage`) saklanır.
<!-- /geliştirici -->

## Uzantı (geliştirici)

```js
import { registerPack, evaluate, createContext } from '../rules.js';
registerPack({ id: 'benim', name: 'Benim kurallarım', rules: [
  { code: 'BNM.1', scope: 'circuit', severity: 'warning', clause: '…',
    check: (t) => (t.row.L > 100 ? { message: `${t.row.no}: hat ${t.row.L} m` } : null) },
] });
const res = evaluate({ doc, project }, { disabledPacks: new Set(['drawing']) });
```

- `ctx` (bağlam) tembel önbellek tutar:
  - `ctx.panels()`: `computeProject` sonucu.
  - `ctx.net()`: bağlantı grafiği.
  - `ctx.entities()`: model ve pafta nesneleri.
  - `ctx.circuitRefs(pano, devre)`, `ctx.panelRefs(pano)`: devre ve pano nesneleri.
- Hazır bir grafik ya da hesap sonucu `createContext({net, panels})` ile verilebilir; o zaman yeniden hesaplanmaz.
- `check` birden çok bulgu döndürebilir. Her bulgu kendi `code`, `severity`, `refs` ve `key` değerini taşıyabilir.

## Kabuller ve sınırlar

- Canlı denetim her seferinde bütün projeyi yeniden hesaplar: pano hesabı + bağlantı grafiği + nesne taraması. Artımlı değerlendirme yoktur; değişiklikler gecikmeli olarak toplanır (600 ms). Çok büyük çizimlerde `RULELIVE 0` önerilir.
- Pano projesindeki değişiklikler çizim değişikliği sayılmaz. Pano düzenleyicisinden sonra Denetle düğmesi ya da KURALDENETIM kullanılmalıdır.
- `entity` kapsamı blok tanımlarının içine inmez. Kurallar yalnız model ve pafta nesnelerine uygulanır.
- Madde numaraları IEC 60364 serisinin yaygın baskılarına göre yazılmıştır. Özellikle IEC 60364-5-53 seçicilik bölümünün numarası baskıya göre değiştiği için madde numarası verilmemiştir. Ulusal ek ve yönetmelik değerleri proje şartnamesine göre doğrulanmalıdır.
- Gerilim düşümü sınırları İç Tesisler Yönetmeliği değerlerinden gelir (`panel.js` `VD_DEFAULTS` ve `SUPPLY`) ve pano alanlarından değiştirilebilir.
- Bulgu kimliği UID'ye dayanır. UID'siz nesnelerde (çok eski DXF, UID yazımı kapalı) kimlik nesne sırasına bağlıdır, bu yüzden yeniden açılışta yok sayma tutmayabilir.
- `fixCmd` alanı şemada vardır ama yerleşik kurallarda henüz kullanılmıyor. Tek tıkla düzeltme sonraki işlerde gelecek.
- Dağıtılan paketlerde üretici verisi, eğri ya da tablo yoktur. Örnek paket (`drawing`) jeneriktir.
