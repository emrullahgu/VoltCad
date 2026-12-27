# Sanal kablolama (P4) + imalat tel listesi (P6)

**Ne yapar:** Şema ağındaki (schemnet) her uç → uç bağlantıyı pano yerleşimindeki (PANOYERLESIM) kablo kanallarından geçirir: kanal orta çizgilerinden kurulan 2,5B güzergâh grafiğinde Dijkstra en kısa yolunu bulur, giriş/çıkış, kıvrım, kanal geçişi ve uç paylarını ekler; her tel için boy, kesit, renk, yüksük ve uç tipini hesaplar; sanal tel kaplamasını ön görünüşün üstüne çizer ve imalat tel listesini XLSX ve PDF olarak verir. Kanala ulaşamayan uç `TEL.YOL` uyarısı üretir.

Kaynak plan: `docs/arastirma/2026-12-02-dalga-3-plani.md` §2.3 "vwire"; `docs/arastirma/2026-11-30-simaris-eplan-entegrasyonu.md` §5.3 P4 (sanal kablolama: kanal ağı grafiği, en kısa yol, iletken boyu) ve P6 (imalat tel listesi).

> VoltCAD bir **mühendislik yardımcısıdır.** Tel boyları uç konumu kabullerine ve proje paylarına bağlıdır; imalattan önce örnek tellerle doğrulayın. Standart metni gömülmemiştir; yalnız madde numaraları ve kendi sözlerimizle açıklamalar verilir. Örnek veriler jenerik / kurgusaldır; hiçbir üreticinin uç tablosu, kesit ya da makine biçimi dağıtılmaz (Komax / Rittal vb. makine biçimleri yazılmaz).

## Komutlar
| Komut | Diğer adlar | İşlev |
|---|---|---|
| `SANALKABLO` | `VIRTUALWIRE`, `SKABLO` | Pano seçimi, paylar ve tel nitelikleri ayarları, özet + bulgular + tel tablosu; *Kaplamayı çiz / yenile*, *Kaplamayı sil*, *Tel listesi XLSX / PDF* |
| `TELLISTESI` | `TELLİSTESİ`, `WIRELIST`, `TLISTE` | İmalat tel listesi: tüm panolar ya da seçili pano → XLSX veya PDF |

Menü çubuğunda **Elektrik → Pano imalatı** altında "Sanal kablolama (pano tel güzergâhı)" ve "İmalat tel listesi (XLSX / PDF)" vardır. Bulgular **MESAJLAR** paletinde `vwire` kural paketiyle görünür (yalnız SANALKABLO en az bir kez çalıştırılmış projelerde).

## Gerekenler
1. **Pano yerleşimi** (`PANOYERLESIM`): muhafaza, raylar, kanallar ve yerleşen cihazlar. Şemadaki cihazlar panoda aynı DT ile bulunmalıdır (pano cetvelinden gelen cihazlar ya da *Ek cihazlar*). Klemens ucu önce `-X1:3` biçimli (DT:klemens no) cihaza, yoksa `-X1` cihazına eşlenir.
2. **Şema bağlantıları** (`POTANSIYEL` → tel katmanları): sembol uçları arasındaki teller. Tel verisi (`_wire`: no, renk, kesit, kablo, damar — `TELNUM`, `TELOZELLIK`) varsa tel listesine geçer.
3. **Ön görünüş** (`PANOGORUNUS`, isteğe bağlı): kaplama INSERT'in yerleşim noktasına göre çizilir; yoksa SANALKABLO muhafaza sol alt köşesinin noktasını sorar.

## Model
### Bağlantılar (`connectionsFromSchemNet`)
- İki ucunda da cihaz ucu olan tel doğrudan bir bağlantıdır (tel verisiyle).
- Aynı sinyalde (eşpotansiyel küme) doğrudan tellerle birbirine bağlanmamış uç kümeleri (T bağlantıları, ara noktalar) doğal sıraya göre zincirlenir; bunlar `derived` (tel listesinde "bağlantı sırası otomatik") işaretlidir. Fikir: EPLAN bağlantı sırası; kod alınmadı.
- Kesinti noktası, PE sembolü ve potansiyel tanım noktası fiziksel uç değildir (atlanır).
- Konum süzgeci (ayar *Konum (+)*): boş değilse yalnız konum özelliği bu değer olan (ya da konumsuz) işlevler alınır.

### Uç konumu (`src/cabinet.js terminalPosition`)
Öncelik sırası:
1. Yerleşim öğesindeki açık uç tablosu `p.pins[ad] = {x, y, z?, side?}` (plaka koordinatı).
2. Katalog kaydı `mech.terminals: [{name|n, x, y, z?, side?}]` — x, y cihazın sol alt köşesinden (mm), z montaj yüzeyinden (ray cihazında ray üstünden), `side`: `t` (üst) / `b` (alt).
3. Kural (IEC 60947-1 Ek L uç işaretleme fikri): son hanesi tek olan sayısal uç üst yüzde (1, 3, 5, 13, 21, 95 — besleme), çift olan alt yüzde (2, 4, 6, 14, 22, 96 — çıkış); A1 / X1 / L… / N üstte, A2 / X2 / T… / U V W / N' altta. Kutup sırası k = ⌈n / 2⌉ (n ≤ 2·kutup), x = cihaz solu + (k − ½)·G / kutup; diğerleri ortada. y = üst/alt kenardan 6 mm içeride (`PIN_RULE.inset`). z = ray yüksekliği + 0,6 · cihaz derinliği (`PIN_RULE.zRatio`; plaka cihazında ray yok). Bu değerler **tipik kabuldür**.

### Güzergâh grafiği (`buildRouteGraph`)
- Düğümler ve kenarlar: kanal orta çizgileri (`src/cabinet.js ductGeometry`). Yatay ve dikey kanalın dikdörtgenleri değiyor ya da kesişiyorsa orta çizgiler kesişim noktasına uzatılır ve kavşak düğümü oluşur. Aynı eksende uç uca duran (aralık ≤ 1 mm) kanallar birleştirilir.
- **Erişim** (`accessCandidates`): üst yüzdeki uç yukarıdaki en yakın yatay kanala, alt yüzdeki uç aşağıdakine dik iner; yüzü bilinmeyen uç iki yönü de dener. Yatay kanal kapsamı dışında kalan uç yandaki dikey kanala yatay gider. Uç → kanal kenarı mesafesi `maxReach`'i (varsayılan 200 mm) aşarsa erişim yoktur.
- **Ray kenarı köprüsü:** aynı rayda, aynı yüzde duran ve aralığı `jumperMax`'ı (varsayılan 30 mm; 0: kapalı) aşmayan iki uç arasındaki tel kanala girmeden ray kenarı boyunca gider (örn. bitişik sigortalar arası köprü).
- **En kısa yol** (`shortestRoute`): Dijkstra; durum = (düğüm, geliş kenarı). Böylece kıvrım ve kanal geçişi payları yol seçimine girer (eşit uzunlukta yollardan daha az kıvrımlı olan seçilir). Yalnız uçların kendi erişimleri kullanılır; tel başka bir cihazın ucundan geçmez.

### Tel boyu
```
L = Σ plan uzunluğu (erişim bacakları + kanal orta çizgisi)
  + Σ |z_uç − z_kanal|            (2,5B; z_kanal = kanal derinliğinin yarısı; "2B" ayarında 0)
  + n_erişim · entry              (varsayılan 15 mm; kanala giriş / kanaldan çıkış, her uçta bir)
  + n_kıvrım · bend               (varsayılan 5 mm; yolun her yön değişimi)
  + n_geçiş · transition          (varsayılan 2 mm; kanaldan kanala her geçiş)
  + 2 · endReserve                (varsayılan 20 mm; soyma, halka, yeniden bağlama payı)
```
`roundTo` > 0 ise boy bu adıma **yukarı** yuvarlanır. Paylar EPLAN sanal kablolama ayarlarındaki fikirle aynıdır (kanal payı, kesit geçişi payı, kıvrım düzeltmesi); değerler **proje kabulüdür, standart değeri değildir**. Ray kenarı köprüsünde erişim ve geçiş payı yoktur; köprü iki eksende ilerliyorsa bir kıvrım payı eklenir.

### Tel nitelikleri
- **Kesit:** şemadaki `_wire.cs` → yoksa güç potansiyelinde (L, N, PE, PEN) tel besleme cihazının (besleme iletkeni tanımlı cihaz, ör. ana şalter) bir ucuyla aynı **dağıtım düğümündeyse** (güç telleriyle birbirine bağlı uç kümesi; ör. -Q1:2 → -F1:1 → -F2:1 → -F3:1 zinciri) **besleme kesiti** (cihaz kesitinden büyükse cihaz kesiti) — bu iletkenler birden çok giden devrenin akımını taşır ve yalnız besleme koruma cihazıyla korunur (IEC 60364-4-43 md. 433.1 fikri; kısa ara bağlantı istisnaları md. 433.2 / 434.2 kullanıcı kararıdır, şemada `cs` verilerek uygulanır); tel listesinde not "kesit: besleme kesiti (dağıtım)" → değilse uçlardaki cihazların devre kesiti (en büyüğü; besleme iletkeni sayılmaz) → yoksa `powerCs` (1,5 mm²); kumanda potansiyelinde `controlCs` (0,75 mm²).
- **Renk:** şemadaki renk (IEC 60757 kısaltması) → yoksa potansiyel türüne göre IEC 60204-1:2016 md. 13.2.2 (PE yeşil-sarı), md. 13.2.3 (N açık mavi), md. 13.2.4 önerisi (AC/DC güç siyah, AC kumanda kırmızı — ayardan değiştirilebilir, DC kumanda mavi; dış kaynaklı kilitleme turuncu kullanıcıya bırakılır).
- **Yüksük ve uç tipi** (DIN 46228-1 / -4 fikri): esnek iletkende (sınıf 5/6) yalıtımlı yüksük; kesit tablodaki bir üst değere yuvarlanır; DIN renk kodu ve kovan boyu **tipik** değerlerdir (`FERRULES`). Aynı uca iki tel bağlanıyorsa **ikiz yüksük**; üç ve daha çok tel bağlanıyorsa ikiz yüksük yetmez: uç tipi "uygun değil (n tel)" yazılır ve `TEL.UC` uyarısı üretilir (pabuçlu cıvatalı uçlar hariç). Tek telli iletkende (sınıf 1/2) çıplak uç; `lugFrom` (25 mm²) ve üstünde sıkıştırmalı pabuç. Soyma boyu ≈ kovan boyu (ikizde +1 mm).

## Bulgular
| Kod | Şiddet | Anlamı | Düzeltme |
|---|---|---|---|
| `TEL.YOL` | uyarı | Uç bir kablo kanalına `maxReach` içinde ulaşamıyor ya da kanallar arasında yol yok (kopuk kanal ağı) | Uca yakın kanal ekleyin, maxReach'i büyütün, cihazı kanala yaklaştırın (`SANALKABLO`) |
| `TEL.UC` | uyarı | Bir uca ikiden çok tel bağlanıyor (ikiz yüksük en çok iki tel alır; madde: DIN 46228-4) | Ara klemens, köprü tarağı ya da dağıtım bloğu kullanın; bağlantıyı zincirleyin |
| `TEL.YERSIZ` | bilgi | Bağlantının bir ucu panoda, öteki pano yerleşiminde olmayan bir cihazda | Cihazı yerleşime ekleyin ya da DT'yi eşleyin (`PANOYERLESIM`) |

Klemens ucundan pano dışındaki bir cihaza giden bağlantı saha kablosudur (pano içi tel değildir); bulgu üretilmez, tel listesine girmez. Şemada saha cihazı olan motorların bağlantıları da böyledir. İki ucu da panoda olmayan bağlantılar başka panoya aittir ve yok sayılır.

## Tel listesi (rapor kaynağı `wirelist`)
<!-- geliştirici -->`registerReportSource('wirelist', …)` ile kaydedilir (`src/reports.js` değiştirilmez).<!-- /geliştirici --> Alanlar: pano, tel no, kaynak, hedef, boy (mm), kesit (mm²), renk kodu ve adı, uç tipi / yüksük / soyma (kaynak ve hedef), güzergâh (kanal sırası ya da "ray kenarı"), potansiyel, kıvrım sayısı, not (otomatik bağlantı sırası, varsayılan kesit, kuraldan uç konumu). Klemens uçları yüzüyle yazılır: `-X1:3 (üst)` / `(alt)`.

`TELLISTESI` yerleşik şablonu (`WIRELIST_FORM`, yatay A4) panoya göre gruplar, pano başına boy ara toplamı ve genel toplam verir; çıktı **XLSX** (`reportsXlsx`) ve **PDF** (`reportPdf`) olarak kaydedilir. RAPORLAR penceresinde `"source": "wirelist"` olan kendi `.vform` şablonlarınızla da kullanılabilir (sütun şablonu = kullanıcı şablonu).

## Sanal tel kaplaması
Her tel `E-PANO-TEL` katmanında bir LWPOLYLINE'dır (renk: telin rengi; siyah koyu zeminde görünsün diye gri). Koordinat: yerel nokta (plaka ötelemesi + plaka koordinatı) · (1 / çizim birimi mm), ön görünüş INSERT'inin tam dönüşümüyle (yerleşim noktası, döndürme, x/y ölçeği ve aynalama, blok taban noktası — `src/devices.js` `insertMatrix`) dünyaya taşınır; INSERT döndürülse ya da aynalansa da kaplama panoya oturur. INSERT yoksa gösterilen nokta + yerel nokta kullanılır. Yeniden çizim eski kaplamayı aynı geri alma adımında siler. Nesneler `e._vwire = {panel, key, no, len}` taşır.

## Kalıcılık
- Ayarlar ve etkin panolar: proje eklenti verisi `extData('vwire')` → `{schema: 'voltcad.vwire/1', panels: {<pano>: {enabled, settings}}}` (.vcad'e yazılır).
- Kaplama: .vcad'de nesnenin `_vwire` alanı; DXF 2004'te VOLTCAD XDATA `vwire` alanı (JSON), yüklemede geri okunur.
- <!-- geliştirici -->Uç / kanal API'si `src/cabinet.js` sonuna eklendi (`ductGeometry`, `pinSide`, `poleCount`, `terminalPosition`, `plateOrigin`, `PIN_RULE`); mevcut yerleşim davranışı değişmedi.<!-- /geliştirici -->

## Ayarlar (SANALKABLO penceresi)
| Ayar | Varsayılan | Açıklama |
|---|---|---|
| Giriş/çıkış payı | 15 mm | Her erişimde |
| Kıvrım payı | 5 mm | Her yön değişiminde |
| Kanal geçişi payı | 2 mm | Kanaldan kanala |
| Uç bağlantı payı | 20 mm | Her uçta |
| En büyük erişim | 200 mm | Aşılırsa TEL.YOL |
| Ray kenarı köprüsü ≤ | 30 mm | 0: kapalı |
| Boy yuvarlama | 0 | Yukarı yuvarlama adımı |
| Derinlik | 2,5B | 2B: yalnız plan |
| Güç / kumanda kesiti | 1,5 / 0,75 mm² | Şemada kesit yoksa |
| AC kumanda rengi | RD | IEC 60204-1 md. 13.2.4 |
| İletken | esnek | tek telli → yüksüksüz |
| Pabuç kesitinden | 25 mm² | |
| Konum (+) | boş | Şema işlevi süzgeci |

## Doğrulama
<!-- geliştirici -->`tests/vwire.test.js`: 40 telli jenerik örnek panoda (600×800×250, 3 ray, 22 cihaz/klemens) her telin boyu, uç koordinatlarından ve kanal eksenlerinden bağımsız kapalı biçimle hesaplanan "elle ölçülen" yolla ±1 mm karşılaştırılır (kabul ölçütü); dört tel adım adım elle hesaplanmıştır (ör. -Q1:2 → -F1:1 = 412 plan + 39 derinlik + 30 giriş + 20 kıvrım + 4 geçiş + 40 uç = 545 mm).<!-- /geliştirici --> Ayrıca grafik kavşakları, erişim kuralları, pay ağırlıklı yol seçimi, TEL.YOL / TEL.YERSIZ, nitelikler, şema fikstüründen bağlantılar, tel listesi raporu (XLSX + PDF) ve kaplama sınanır. <!-- geliştirici -->`tests/vwire-ext.test.js`: kayıtlar, kural paketi, kaplamanın geri alınması ve DXF XDATA gidiş-dönüşü, pencere ve çıktılar.<!-- /geliştirici -->

## Sınırlar
- Kanal doluluğu bu birimde hesaplanmaz (pano doluluk tahmini <!-- geliştirici -->`src/cabinet.js ductFill`; <!-- /geliştirici -->güzergâhlardan doluluğu `PANODENETIM` hesaplar, [cabcheck.md](cabcheck.md) — `routeAll` sonucu `ducts` listesi bunun girdisidir).
- Kanal içinde tellerin yan yana dizilişi ve demet kalınlığı modellenmez; tel kanal orta çizgisinden gider (fark kanal genişliğinin yarısını aşmaz, "giriş/çıkış payı" ile karşılanır).
- Erişim bacağı diktir; cihaz gövdesi, kapak ya da başka cihaz engel sayılmaz (2,5B çakışma denetimi cabcheck birimindedir).
- Uç konumu kuralı tipik modüler cihaz içindir; PLC, güç kaynağı, ölçü aleti gibi cihazlarda katalog uç tablosu (`mech.terminals`) girilmelidir.
- Tel listesi makine biçimleri (kesme / soyma / baskı makineleri) yazılmaz; XLSX sütunları kullanıcı şablonuyla eşlenir.
