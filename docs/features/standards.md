# CAD standartları denetimi (STANDARDS / CHECKSTANDARDS / LAYTRANS)

**Dosyalar:** `src/standards.js` (saf mantık: dosya biçimi, denetim, düzeltme planı, rapor), `src/ext/standards.js` (komutlar ve diyaloglar), `tests/standards.test.js`. <!-- geliştirici -->Çekirdekte tek küçük değişiklik: `parser.worker.js` DWG/DXF'in `DIMSTYLE` tablosunu da (`db.dimstyles`) aktarır.<!-- /geliştirici -->

<!-- geliştirici -->Kalıp: "denetle → raporla → onar" (ezdxf `src/ezdxf/audit.py`, MIT — yalnız yaklaşım alındı, kod kopyalanmadı).<!-- /geliştirici -->

## Ne yapar
- Çizimdeki **katmanları**, kullanılan **çizgi tiplerini**, **yazı stillerini** ve **ölçü stillerini** bir ya da birden çok standart dosyasıyla karşılaştırır.
- İki tür sorun bulur:
  - **Standart dışı ad:** Tanım standartta yoktur.
  - **Özellik uyumsuz:** Ad standarttadır ama rengi, çizgi tipi, kalınlığı, yazı tipi, ölçü değişkenleri vb. farklıdır.
- Her sorun için şunları yapabilirsiniz:
  - **Düzelt:** Önerilen ya da listeden seçilen standart nesneyle düzeltir.
  - **Yok say:** Sorun çizime göre saklanır; "Geri al" ile yeniden açılır. Özellik sorununda yok sayma, standardın istediği değere bağlıdır: standart başka değer isteyince sorun yeniden açılır.
  - **Seç:** Sorunu taşıyan model nesnelerini seçer.
  - **Önerilenlerin tümünü düzelt:** Önerisi olan bütün sorunları birlikte düzeltir.
- Rapor alınabilir: **CSV** (Excel; UTF-8 BOM, `;` ayraç) ve **HTML** (yazdırılabilir).
- Her düzeltme işlemi, tümünü düzelt dahil, **tek adımda** geri alınır (Ctrl+Z / U) ve yinelenir. Bu adım katman, yazı stili, çizgi tipi ve ölçü stili tablolarını, blok tanımlarındaki ve paftalardaki nesneleri de kapsar.
- **Canlı bildirim (STANDARDSVIOLATION):** Açıkken çizim her değiştiğinde denetim arka planda tekrarlanır. Yeni bir ihlal oluşunca (ör. standart dışı katmana çizgi çizildiğinde) uyarı gösterilir. Dosya açılınca toplam sorun sayısı bildirilir.

## Komutlar
| Komut | İş |
|---|---|
| `STANDARDS`, `STA`, `STANDARTLAR`, `STANDART` | Standart dosyası bağlama, öncelik sırası, yerleşik standart, canlı bildirim, çizimden standart oluşturma, `.vcstd` dışa aktarma |
| `CHECKSTANDARDS`, `CHK`, `STANDARTDENETLE`, `STDENETLE` | Denetim diyaloğu: düzelt, yok say, seç, tümünü düzelt, CSV / HTML rapor |
| `LAYTRANS`, `KATMANCEVIR` | Standart dışı katmanları standart katmanlara eşleyip toplu çevirir |
| `STANDARDSVIOLATION`, `STANDARTBILDIRIM` | Canlı bildirimi aç / kapa |

`STANDARDS` ve `CHECKSTANDARDS` **Biçim**, `LAYTRANS` **Biçim → Katman araçları** menüsünde de bulunur. Canlı bildirim menüde yoktur; komutla ya da `STANDARDS` penceresinden açılır.

## Standart kaynakları
1. **`.vcstd`** (VoltCAD standardı, JSON). Biçimi aşağıdadır.
2. **AutoCAD `.dws`** ya da şablon olarak kullanılan bir **`.dwg` / `.dxf`**.
   <!-- geliştirici -->- Dosya uygulamanın ayrıştırıcısıyla (libredwg) okunur.<!-- /geliştirici --> `.dws` bir DWG dosyasıdır.
   - Alınan bilgiler:
     - Katmanlar: renk (ACI ya da gerçek renk), çizgi tipi, kalınlık.
     - Çizgi tipleri: desen.
     - Yazı stilleri: yazı tipi, genişlik, eğiklik, sabit yükseklik.
     - Ölçü stilleri: `DIMSCALE`, `DIMTXT`, `DIMASZ`, `DIMEXO`, `DIMEXE`, `DIMGAP`, `DIMDEC`, `DIMADEC`, `DIMLFAC`, `DIMTSZ`.
   - Dış referans tanımları (`|` içeren adlar) alınmaz.
3. **Yerleşik VoltCAD elektrik standardı.** Uygulamanın kendi oluşturduğu katmanları kapsar:
   - Sembol katmanları (`symbols.js` → `SYMBOL_LAYERS`): `E-PRIZ`, `E-AYDINLATMA`, `E-PANO`, `E-ZAYIF-AKIM`, `E-TEK-HAT`, `E-TOPRAKLAMA`.
   - Diğer uygulama katmanları: `E-LINYE`, `E-HESAP`, `E-KABLO-ETIKET`, `E-METRAJ`, `E-CETVEL`, `E-KOLON`, `E-AYD-HESAP`, `PAFTA-CERCEVE`, `REVİZYON`, `ALTLIK`.
   - Renkler kodda kullanılan renklerdir, çizgi tipi `CONTINUOUS`'tur. Yaygın adlar için çeviri kuralları vardır: `PRIZ` → `E-PRIZ`, `*TOPRAKLAMA*` / `GROUND` → `E-TOPRAKLAMA` …
     - Kısa ya da genel sözcükler (`LIGHT`, `GROUND`, `EARTH`, `DATA`, `PANO`, `PRIZ` …) yalnız **ayrı sözcük** olarak eşleşir: adın tamamı ya da harf/rakam dışı bir karakterle ayrılmış parçası (WCMATCH `.`): `E-LIGHT`, `LIGHTING_1`, `EL-GROUND` eşleşir; `SKYLIGHT`, `BACKGROUND`, `EARTHWORK`, `METADATA`, `PANORAMA` eşleşmez.
     - Yalnız elektrikte geçen uzun Türkçe sözcükler (`AYDINLATMA`, `TOPRAKLAMA`, `ZAYIF`, `LINYE`, `REVIZYON`) ad içinde her yerde eşleşir.
   - Yerleşik standart yazı ve ölçü stili tanımlamaz, bu yüzden onları kendi başına denetlemez. Başka bir standart yazı / ölçü stili tanımlıyorsa, yerleşik standart açıkken de o stiller denetlenir.
4. **Bu çizimden standart oluştur:** Geçerli çizimin tanımları standart olarak bağlanır ve `.vcstd` olarak dışa aktarılabilir. AutoCAD'de çizimi `.dws` olarak kaydetmenin karşılığıdır.

Birden çok standart bağlanabilir. Aynı adlı tanımda listede **üstteki** geçerlidir (↑ ↓ ile sıralanır). Çeviri kuralları sırayla birleştirilir.
Bir kategorinin (katman, çizgi tipi, yazı stili, ölçü stili) denetlenip denetlenmeyeceğine, o kategoride söz sahibi olan listedeki ilk standart karar verir. Söz sahibi standart, kategoriyi açıkça açan/kapatan ya da o kategoride tanımı olan standarttır. Tanımı olup seçenek vermeyen standart kategoriyi açar.

Bağlantılar, yerleşik/canlı ayarları ve yok sayılan sorunlar proje verisinde saklanır (`.vcad`). Yok sayılanlar çizim adına göre tutulur.

## `.vcstd` biçimi
```json
{
  "format": "voltcad-standards", "version": 1, "name": "Firma elektrik standardı",
  "layers": [
    { "name": "E-PRIZ", "color": 30, "linetype": "CONTINUOUS", "lineweight": 0.25, "description": "Prizler" },
    { "name": "E-AYDINLATMA", "color": "#ffff00" },
    { "name": "A-*", "wildcard": true, "color": 8 }
  ],
  "linetypes": [{ "name": "CONTINUOUS" }, { "name": "DASHED", "pattern": [12.7, -6.35] }],
  "textStyles": [{ "name": "Standard", "font": "txt.shx", "widthFactor": 1, "obliqueAngle": 0, "height": 0 }],
  "dimStyles": [{ "name": "ISO-25", "default": true, "DIMSCALE": 50, "DIMTXT": 2.5, "DIMASZ": 2.5, "DIMDEC": 2 }],
  "layerMap": [{ "from": "PRIZ*,*SOCKET*", "to": "E-PRIZ" }],
  "options": { "check": { "layers": true, "linetypes": true, "textStyles": true, "dimStyles": true } }
}
```

### Katman alanları
| Alan | DXF grup kodu | Değer |
|---|---|---|
| `color` | 62 / 420 | ACI numarası (1–255) ya da `#rrggbb` gerçek renk |
| `linetype` | 6 | Çizgi tipi adı |
| `lineweight` | 370 | mm cinsinden (`0.25`). `"default"` varsayılan kalınlıktır. 2,11'den büyük değer yüzde-mm sayılır (`25` = 0,25 mm). Yalnız standart kalınlıklar kabul edilir. |
| `transparency` | 440 | % (0–90). Yalnız katmanda değeri bilinen saydamlık denetlenir (bkz. Sınırlamalar). |

Verilmeyen özellik denetlenmez.

### Joker ve çeviri kuralları
- Adında `*`, `?` ya da `[` geçen tanım, veya `"wildcard": true` işaretli tanım jokerdir. Eşleşen her ad standart sayılır. Jokerde özellik verilmişse o özellikler de denetlenir.
- Joker sözdizimi AutoCAD `WCMATCH` ile aynıdır: `*`, `?`, `#`, `@`, `.`, `[..]`, `[~..]`, `~` ve kaçış için ters tırnak; seçenekler virgülle ayrılır.
- Eşleşmede büyük/küçük harf ve Türkçe harf farkı gözetilmez.
- Katman, çizgi tipi, yazı stili ve ölçü stili eşlemeleri (`layerMap`, `linetypeMap`, `textStyleMap`, `dimStyleMap`) LAYTRANS benzeri çeviri kurallarıdır: `from` jokerine uyan standart dışı ad için `to` **önerilen** hedef olur.

### Yazı stili ve ölçü stili alanları
- Yazı stili: eğiklik açısı derecedir (`obliqueAngle`). `height` sabit yüksekliktir (40), 0 sabit değil demektir.
- Yazı tipi karşılaştırmasında klasör yolu atılır. Uzantısız ad `.shx` sayılır.
- Ölçü stili değişkenleri AutoCAD sistem değişkeni adlarıyla yazılır. `"default": true` olan ölçü stili VoltCAD ölçülerinin denetiminde kullanılır; işaretli yoksa `Standard`, o da yoksa ilk tanım kullanılır.
- Bir kategori açıkça açılabilir ya da kapatılabilir (`options.check`). Belirtilmezse yalnız tanımı olan kategoriler denetlenir.

## Denetim kuralları
- **Ad eşleşmesi:** Önce tam ad aranır (büyük/küçük harf duyarsız, AutoCAD gibi), sonra sıradaki ilk joker.
- **Her zaman var olan adlar:** `0` ve `Defpoints` katmanları, `ByLayer` / `ByBlock` / `Continuous` çizgi tipleri, `Standard` yazı ve ölçü stilleri ad denetiminden muaftır. Standartta tanımlıysa özellikleri denetlenir.
- **Dış referans (XREF):** Adında `|` geçen tanımlar atlanır (AutoCAD de denetlemez). Sayıları raporda "atlanan" olarak verilir.
- **Çizgi tipleri:** Yalnız **kullanılan** çizgi tipleri denetlenir (katmanlarda ya da nesnelerde). VoltCAD'in hazır çizgi tipleri belgede her zaman tanımlı olduğundan tüm tablo denetlenmez.
- **Kullanım sayısı:** Model nesneleri, blok tanımlarının içi, öznitelikler (ATTRIB) ve pafta nesneleri sayılır.
- **Renk eşitliği:** Kanal başına ±2 fark yuvarlama sayılır. Örneğin VoltCAD'in `#ff7f00` rengi ile ACI 30 (`#ff8000`) aynı kabul edilir. `#000000` ile ACI 7 de aynıdır.
- **Desen ve sayılar:** Göreli 10⁻⁶ toleransla karşılaştırılır.
- **Ölçü stilleri:**
  - DWG/DXF'ten gelen `DIMSTYLE` tablosu ve VoltCAD dışı ölçülerin stil adları ad ve değişken bakımından denetlenir.
  - VoltCAD'in kendi ölçüleri (`_native`) varsayılan ölçü stiline göre tek tek denetlenir. Karşılaştırmalar: `_dimTxt = DIMTXT·DIMSCALE`, `_dimAsz = DIMASZ·DIMSCALE`, `_dimExo = DIMEXO·DIMSCALE`, `_dimExe = DIMEXE·DIMSCALE`, `_prec = DIMDEC`, `_aprec = DIMADEC`, `_lfac = DIMLFAC`. Aynı farkları taşıyan ölçüler tek sorun satırında toplanır.
- **Öneri sırası:**
  1. Çeviri kuralı.
  2. Yalnız Türkçe harf ya da büyük/küçük harf farkı (ör. `REVIZYON` → `REVİZYON`).
  3. Benzerlik. Levenshtein ile `1 − d / max(uzunluk)` ≥ 0,5 olan adaylar sıralanır.
  - Adı `*` ile başlayan katmanlar (AutoCAD'in gizli sistem katmanları, ör. `*ADSK_SYSTEM_LIGHTS`) için öneri (★) yapılmaz; hedef elle seçilir.
  - Hız: uzunluk oranı 0,5'in altındaki çiftler hesaplanmaz, Levenshtein eşik aşılınca erken durur. Sonuçlar standardın ad ve kural imzasına göre önbelleğe alınır; Düzelt / Yok say sonrası yeniden denetim ve canlı bildirim önbellekten yararlanır.
  - Açılır listede en çok 60 aday gösterilir: önce öneri, sonra benzerler, kalan yer standart adlarıyla dolar.
  - "Tümünü düzelt" yalnız ilk iki türü (★) ve özellik sorunlarını uygular. Benzerlik adayları elle seçilir.

## Düzeltme
- **Ad sorunu:** Hedef çizimde varsa nesneler ona taşınır ve standart dışı tanım silinir (birleştirme). Hedef yoksa tanım yeniden adlandırılır; sırası korunur ve standart özellikleri uygulanır.
  - Katman düzeltmesi model nesnelerini, blok içlerini, öznitelikleri ve paftaları kapsar.
  - Çizgi tipi düzeltmesi hem katmanları hem nesneleri kapsar.
  - Yazı stili düzeltmesi TEXT, MTEXT, ATTDEF ve ATTRIB nesnelerini kapsar.
  - Geçerli katman yeniden adlandırılırsa yeni ada geçer, silinirse `0` olur.
- **Özellik sorunu:** Standart değerler yazılır. Yazı stili ya da çizgi tipi değişince nesneler yeniden çizilir.
- **Geri alma:** Tablo görüntüleri önce/sonra olarak saklanır. Blok ve pafta nesnelerindeki alan değişiklikleri kaydedilir. Model nesneleri `doc.commit` ile tek adımda işlenir. Geri al / yinele sonrasında katman paneli yenilenir.

## Sınırlamalar
- Çizimin ölçü stilleri `.vcad` ve DXF'te kendi adlarıyla saklanır ([dimstyle.md](dimstyle.md)). Standart denetimi ise ayrı bir tabloya bakar: yalnız DWG/DXF açılırken okunan stil değerlerini denetler.
  - `.vcad` açılınca stil değerleri denetlenmez; yalnız ölçülerin stil adları denetlenir.
  - VoltCAD ölçülerinin özellik düzeltmesi (yazı yüksekliği, ok, hane) dosyaya yansır.
  - Stil değerlerinde yapılan düzeltme çizimin stil tablosuna geçmez. Stili `DIMSTYLE` ile de düzeltin.
- Katman saydamlığı DXF'ten okunur ve DXF 2004'e yazılır; DWG'den okunamaz. Dosyada değeri olmayan katmanın saydamlığı "bilinmiyor" sayılır ve denetlenmez.
- Katmanların çizdirme (plot), dondurma ve açık/kapalı durumları ile çizdirme stilleri denetlenmez. Çok satırlı ölçü stili ayarları (birim biçimi, ok bloğu vb.) de denetlenmez.
- Canlı bildirim yalnız model alanındaki değişikliklerde çalışır. Katman diyaloğundaki renk değişikliği bir çizim değişikliği olayı üretmediği için bir sonraki değişiklikte fark edilir.
- Standart bağlantısı AutoCAD'deki gibi DWG/DXF dosyasının içine yazılmaz. Proje verisinde saklanır.
- Benzerlik önerisi yalnız yazım yakınlığına dayanır, anlam bilmez. Bu yüzden toplu düzeltmeye dahil edilmez.
