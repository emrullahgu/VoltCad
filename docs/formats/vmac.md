# VoltCAD şema makrosu biçimi `.vmac` (`voltcad-vmac`, sürüm 1)

Şema parçalarının (kumanda / güç devresi, priz devresi, yol verme düzeni …) yeniden kullanılabilir şablon biçimi. Kod: `src/macros.js` (biçim, doğrulama, göç, yer tutucular, varyantlar, değer setleri, yerleştirme, schemnet imzası). Arayüz ve kullanım: `docs/features/vmac.md`. Örnek dosyalar: `data/macros/generic/*.vmac` (VoltCAD'in kendi kurgusal çizimleri; `node tools/macros-generic.mjs` ile üretilir).

Dayanak: `docs/arastirma/2026-11-30-simaris-eplan-entegrasyonu.md` §5.3 E11 (makro, yer tutucu nesne, değer kümeleri) ve `docs/arastirma/2026-12-02-dalga-3-plani.md` §2.3 "vmac". Biçim VoltCAD'in kendi JSON tanımıdır; başka programların makro dosyaları (ör. `.ema`, `.ems`, `.emp`, `.emv`) okunmaz, yazılmaz, onlara dönüştürülmez (araştırma belgesi §7).

## Dosya

- Kodlama UTF-8, içerik tek JSON nesnesi (BOM kabul edilir). Uzantı `.vmac`, MIME `application/json`.
- Okuyucu üst sınırları: 8 MB, 5000 nesne, 200 blok tanımı (toplam 20 000 blok nesnesi), 16 varyant, 50 parametre, 100 değer seti.
- Okurken: JSON → **göç** (`migrateMacro`) → **doğrulama** (`normalizeMacro`). Tanınmayan alanlar atılır; `__proto__`, `constructor`, `prototype` anahtarları her düzeyde silinir; sonsuz / NaN sayılar 0 olur.
- Yazarken (`serializeVmac`) alan sırası sabittir (aşağıdaki sıra), girinti 1 boşluk, sonda satır sonu. Aynı makro her zaman aynı baytları üretir (sürüm denetimi ve fark için).

```json
{
  "format": "voltcad-vmac",
  "version": 1,
  "name": "DOL yol verme (doğrudan)",
  "desc": "…",
  "category": "motor",
  "source": "VoltCAD jenerik örnek (kurgusal; …)",
  "created": "2026-12-05T00:00:00.000Z",
  "units": "mm",
  "base": { "x": 0, "y": 0 },
  "bbox": [0, -55, 70, 0],
  "variants": [ { "key": "A", "label": "Çok hatlı (güç + kumanda)" }, { "key": "B", "label": "Tek hat" } ],
  "defaultVariant": "A",
  "params": [ { "key": "P", "label": "Motor gücü", "unit": "", "default": "4 kW" } ],
  "valueSets": [ { "key": "4k0", "label": "4 kW (örnek)", "values": { "P": "4 kW", "IN": "8,5 A" } } ],
  "defaultValueSet": "4k0",
  "potentials": ["L1", "L2", "L3", "N"],
  "devices": [ { "ph": "{=-Q?}", "letters": "Q", "kind": "coil", "label": "Bobin", "functions": ["r4", "r17"], "cap": "3P+2NO" } ],
  "connections": [ { "key": "C1", "x": 110, "y": -20, "kind": "pin", "ref": "r17", "pin": "1", "pot": "PE" } ],
  "net": { "A": [ { "name": "N", "type": "N", "pins": ["{=-H?}:X2", "{=-Q?}:A2", "↯N"] } ], "B": [] },
  "blocks": { "KULLANICI_BLOK": { "name": "KULLANICI_BLOK", "basePoint": { "x": 0, "y": 0, "z": 0 }, "entities": [ ] } },
  "entities": [ { "ref": "r1", "e": { "type": "LINE", "...": "…" }, "variants": ["A"], "when": { ">=": [ { "var": "ADET" }, 2 ] } } ]
}
```

## Alanlar

| Alan | Tür | Açıklama |
|---|---|---|
| `format` | dize | Her zaman `voltcad-vmac`. Başka değer → dosya reddedilir |
| `version` | tamsayı | Biçim sürümü. Okuyucunun bildiğinden büyükse dosya reddedilir ("programı güncelleyin"); küçükse göç uygulanır |
| `name` | dize ≤ 80 | Kütüphanede görünen ad (zorunlu değil; boşsa "Adsız makro"). Proje / kullanıcı kütüphanesinde ad tekildir (Türkçe büyük/küçük harf duyarsız) |
| `desc`, `category`, `source`, `created`, `units` | dize | Bilgi alanları. `source`: verinin kaynağı (kullanıcı çizimi, jenerik örnek …). `units`: kaynak çizimin birimi (bilgi; yerleştirmede ölçek seçeneği kullanılır) |
| `base` | nokta | Her zaman (0, 0): tüm koordinatlar kayıttaki taban noktasına göre göreli saklanır. Yerleştirme noktası tabana gelir |
| `bbox` | [x0, y0, x1, y1] | Yaklaşık sınır kutusu (önizleme) — okuyucu yeniden hesaplayabilir |
| `variants` | dizi | Görünüş setleri `{key, label, desc?}`. `key`: A–Z, 0–9, `_`, en çok 8 karakter, büyük harf. En az bir varyant vardır (yoksa `A`) |
| `defaultVariant` | dize | Varsayılan varyant |
| `params` | dizi | Şablon değişkenleri `{key, label, unit, default}`. `key`: harf / `_` ile başlar, en çok 32 karakter |
| `valueSets` | dizi | Değer kümeleri `{key, label, values: {param: değer}}`. Değerler dize / sayı / mantıksal |
| `defaultValueSet` | dize | Varsayılan değer seti (boş: yalnız parametre varsayılanları) |
| `potentials` | dize[] | Makronun adlı dış potansiyelleri (kesinti noktası `KESINTI` ve potansiyel tanımı `POT` adları) — yerleştirmede ad eşlemesi listesi |
| `devices` | dizi | Cihaz kayıtları (bilgi; kayıtta türetilir): `{ph | dt, letters, kind, label, functions: [ref], cap, part?}`. `ph` yer tutucu, `dt` sabit etiket; `kind` ana işlev türü (`src/devices.js FN_KINDS`); `cap` `KONTAKLAR` kapasitesi |
| `connections` | dizi | Bağlantı noktaları `{key, x, y, kind: pin|wire, ref, pin, pot, outside?, variants?}` (aşağıda) |
| `net` | nesne | Varyant başına başvuru ağı: schemnet potansiyelleri, yer tutuculu uç anahtarlarıyla (aşağıda) |
| `blocks` | nesne | VoltCAD sembolleri dışındaki blok tanımları (iç içe olanlar dahil), ad → `{name, basePoint, entities}`. VoltCAD sembolleri (`VC_*`, `VC_POTANSIYEL`) gömülmez; yerleştirmede `src/symbols.js` tanımlarından üretilir |
| `entities` | dizi | Nesneler `{ref, e, variants?, when?}` (aşağıda) |

### Nesne kaydı

- `ref`: makro içi göreli kimlik `r1`, `r2` … (tekil). UID **saklanmaz**; yerleştirmede her nesne yeni UID alır (`src/uid.js`).
- `e`: VoltCAD nesnesi (`.vcad` içindeki biçimle aynı JSON: `type`, `layer`, `startPoint`, `vertices`, `insertionPoint`, `attribs` …). Atılan alanlar: `uid`, `handle`, `ownerHandle`, `_pass` (yabancı DXF verisi), `_dtLock`, `_vmac`. Korunan VoltCAD alanları: `_wire` (tel rengi / kesit / kablo — tel numarası `no` atılır), `_fnKind`, `_dtClass`, `_state` …
- Nesneler arası UID başvurusu (bir alanın değeri seçimdeki başka nesnenin UID'si ise) `"{@r12}"` olarak yazılır; yerleştirmede yeni UID'ye çevrilir.
- `variants`: nesnenin göründüğü varyantlar. Yoksa her varyantta görünür.
- `when`: koşul (aşağıda). Sağlanmazsa nesne yerleşmez.

### Yer tutucular

| Yazım | Anlamı |
|---|---|
| `{=-K?}` | DT yer tutucusu: sınıf harfi `K`, numara yerleştirmede verilir. Harfler Latin A–Z, 1–3 harf (`{=-QA?}`) |
| `{=-K?:2}` | Aynı sınıftan ikinci cihaz (yuva `2`; yuva adı harf / rakam / `_`, en çok 12). Aynı yer tutucuyu taşıyan tüm nesneler (bobin + kontakları) aynı DT'yi alır |
| `{$P}` | Değer alanı: metinlerde (TEXT, MTEXT, öznitelik değerleri) parametre değeriyle değiştirilir; bilinmeyen anahtar olduğu gibi kalır |
| `{@r12}` | Göreli UID başvurusu (yukarıda) |

DT yer tutucuları yalnız metin alanlarında (öznitelik değerleri, TEXT / MTEXT) değiştirilir; bu yüzden `DT` dışında bir öznitelikte ya da yazıda geçen `{=-K?}` de aynı numarayı alır (ör. "−K? bobini" notu).

**Numaralama:** her yer tutucu, yerleştirme noktasının bulunduğu sayfanın yapısında (`=`, `+` … — `src/projstruct.js`) dolu olmayan ilk numarayı alır; sıra: harf → yuva (boş yuva önce). Dolu numaralar projedeki tüm işlevlerden (bobin, kontak, klemens …) ve DT taşıyan öteki INSERT'lerden toplanır. Bu yüzden aynı makro iki kez yerleştirildiğinde `-K1`, `-K2` olur; iki yerleştirme aynı DT'yi taşımaz. Kullanıcı yer tutucu başına DT'yi elle verebilir (doluysa uyarı).

### Koşullar (`when`)

JSON mantığı; `eval` / işlev çağrısı yoktur, bilinmeyen işlem hata sayılır (koşul "sağlanmadı" olur). İşlemler:

| İşlem | Örnek |
|---|---|
| `var` | `{"var": "ADET"}` · varsayılanlı `{"var": ["ADET", 1]}` |
| `==`, `!=` | sayıysa sayısal (virgüllü ondalık kabul: `"7,5"`), değilse büyük/küçük harf duyarsız metin |
| `>`, `>=`, `<`, `<=` | sayısal |
| `and`, `or`, `!` | mantıksal; "hayır", "yok", "0", "false", boş → yanlış |
| `in` | `{"in": [{"var": "RCD"}, ["evet", "var"]]}` |
| `if` | `{"if": [koşul, a, b]}` |

En çok 24 iç içe düzey. Örnek: `{">=": [{"var": "ADET"}, 2]}` ikinci prizi yalnız `ADET ≥ 2` iken yerleştirir.

### Bağlantı noktaları

Kayıtta seçimin sınırındaki noktalar: seçili tellerin uçları ve işlev uçları; (a) kaynak çizimde seçim dışındaki bir tel / uç ile çakışıyorsa (`outside: true`) ya da (b) makro içinde hiçbir şeye bağlı değilse. Ara köşeler, kesinti noktaları ve potansiyel tanımları bağlantı noktası sayılmaz (adlarıyla birleşirler). `pot`: kaynak çizimde bu noktanın potansiyel adı (bilgi). Bağlantı toleransı schemnet'teki gibidir: ayarlardaki `tol` ya da medyan sembol boyunun %5'i.

Yerleştirmede bağlantı noktası hedefteki bir tel köşesine / ucuna / parçasına ya da işlev ucuna değerse schemnet onu o potansiyele katar (ayrı bir "bağlama" verisi tutulmaz; bağlantı geometriktir, IEC 61082-1'deki bağlantı gösterimiyle aynı kural: yalnız kesişen teller bağlantı değildir).

### Başvuru ağı (`net`) ve eş yapı

Kayıtta makronun kendi çizimi (yer tutuculu DT'lerle) schemnet'ten geçirilir (`src/schemnet.js buildSchemNet`): her potansiyel için `{name, type, pins}`; `pins` düğüm anahtarlarıdır:

| Düğüm | Anahtar |
|---|---|
| Cihaz ucu | `{=-K?}:A1`, `{=-Q?}:13` (uç adı `BN` özniteliğinden ya da sembol varsayılanı) |
| Klemens ucu | `{=-X?}:3/1` (klemens no / sembol ucu 1–2) |
| Kesinti noktası | `↯L1` |
| PE sembolü | `PE` |
| Potansiyel tanımı | `POT:L1` |

Liste ve potansiyeller doğal sıralıdır. Yerleştirmeden sonra aynı imza proje schemnet'inde yalnız örneğin düğümleri üzerinden, yeni DT'ler yer tutuculara geri çevrilerek hesaplanır (`instanceSignature`); iki imza eşitse yerleşen devre makroyla **eş yapıdadır** (aynı potansiyel bölüntüsü, aynı adlar). Dış bağlantılar iki makro potansiyelini birleştirirse imza farklılaşır; arayüz bunu bilgi olarak bildirir.

Not: schemnet kontakların ve klemenslerin iki ucunu aynı potansiyelde sayar (potansiyel aktarımı; `docs/features/schemnet.md`). Bu yüzden yıldız / üçgen gibi kontaklarla fazları birbirine bağlayabilen devrelerde başvuru ağı tek büyük potansiyel olabilir; eş yapı denetimi yine geçerlidir.

## Sürümler ve göç

`MIGRATIONS[v]` sürüm `v` → `v + 1` dönüşümüdür; `migrateMacro` zinciri sırayla uygular, girdiyi değiştirmez.

| Sürüm | Durum | Göç |
|---|---|---|
| 0 | `version` alanı olmayan taslak biçim (Dalga 3 tasarım taslağı): `items: [{entity, views?}]`, `base: [x, y]`, köşeli parantezsiz DT yer tutucuları `-K?` / `-K?2` | Koordinatlar tabana göre ötelenir; `items` → `entities` (`ref` r1…); `views` → `variants`; `-K?2` → `{=-K?:2}` |
| 1 | Bu belge | — |

Yeni bir sürüm eklenirken: `VMAC_VERSION` artırılır, `MIGRATIONS[eski]` yazılır, bu tabloya satır eklenir, `tests/vmac.test.js`'e göç testi eklenir.

## Proje ve kullanıcı depoları

- `.vcad`: `docExt.vmac = {lib: [makro…], inst: [örnek…]}`. `lib` proje kütüphanesidir (makrolar bu biçimde). `inst` yerleştirme kaydıdır: `{id, name, variant, valueSet, dts: {yer tutucu: DT}, space, at: [x, y], n}` (en çok son 2000).
- DXF: her yerleşen nesnenin VOLTCAD XDATA'sında `vmac` alanı = örnek kimliği (`vm` + 10 karakter). Proje kütüphanesi DXF'e yazılmaz; makrolar `.vmac` olarak dışa aktarılır.
- Kullanıcı kütüphanesi: tarayıcı / masaüstü `localStorage` anahtarı `voltcad.vmac.user` (makro dizisi, bu biçimde).
