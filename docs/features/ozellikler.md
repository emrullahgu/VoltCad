# Özellikler paleti, QSELECT, SELECTSIMILAR ve özellik eşleme (Ü3.6)

Kod: `src/props/common.js` (renk, kalınlık, saydamlık, geçerli özellikler) · `src/props/registry.js` (türlerin alan tanımları) · `src/props/model.js` (palet modeli) · `src/props/qselect.js` (seçim ölçütleri) · `src/props/picker.js` (komut içi nesne seçme) · `src/props/ui.js` (denetimler) · `src/matchprop.js` · arayüz: `src/ext/propspalette.js`, `src/ext/qselect.js`, `src/ext/geomtools.js` (MA) · testler: `tests/u3-ozellik.test.js`. Katman komutları ayrı belgededir: [katman-araclari](katman-araclari.md).

## Kullanıcı için

### Özellikler paleti

`PROPERTIES` (`PR`, `CH`, `MO`, `PROPS`) ya da **Ctrl+1** ile açılır. Ctrl+1 ikinci kez basılınca kapanır; `PROPERTIESCLOSE` (`PRCLOSE`) da kapatır. Tarayıcıda Ctrl+1 çoğunlukla sekme değiştirir ve uygulamaya ulaşmaz; orada **Alt+1** kullanın.

- **Üstteki liste** seçimdeki türleri ve sayılarını gösterir. Bir tür seçilince palet yalnız o türü gösterir ve değiştirir. Yanında **Hızlı seç** (QSELECT) ve **Benzer** (SELECTSIMILAR) düğmeleri vardır.
- **Kategoriler:** Genel (renk, katman, çizgi tipi, çizgi tipi ölçeği, çizdirme stili, çizgi kalınlığı, saydamlık, kalınlık), 3B görselleştirme (malzeme), Yazı, Desen, Çizgiler-oklar-metin, Geometri, Öznitelikler, Özel (dinamik blok görünürlüğü), Diğer. Başlığa tıklayınca kategori katlanır; bu durum saklanır.
- **\*FARKLI\*:** seçili nesnelerin değeri aynı değilse görünür. Yeni değer yazılınca hepsine uygulanır (tek geri alma adımı).
- Karışık türler seçiliyken yalnız ortak alanlar (Genel, 3B görselleştirme) görünür.
- **Seçim yokken** yeni nesnelerin özellikleri düzenlenir (renk, katman, çizgi tipi, ölçeği, kalınlığı, saydamlık, yazı yüksekliği); görünüm ve çizim bilgisi de burada görünür.

AutoCAD'deki gibi salt okunur olanlar: çizginin boyu, açısı ve Delta değerleri; yayın uçları, toplam açısı, boyu ve alanı; polyline'ın boyu ve alanı; elips ve taramanın alanı; normal ve yön vektörleri. Dairede yarıçap, çap, çevre ve **alan** düzenlenir. Çizginin boyu Hızlı Özellikler panelinden değiştirilebilir (VoltCAD eki).

Polyline, 3B polyline, spline, 2B katı ve 3B yüzde **köşe gezgini** (◀ n ▶) geçerli köşeyi seçer; X/Y/Z alanları o köşeyi düzenler.

Klavye: **Enter** uygular ve alanda kalır, **Tab** uygular ve sıradaki alana geçer, **Esc** yazılanı bırakıp çizime döner. Ondalık ayırıcı virgül ya da nokta olabilir. Konum ve açılar etkin UCS'ye göredir. Kilitli katmandaki nesneler değiştirilmez ve kaç tane atlandığı bildirilir. Özelliği taşımayan nesneler (ör. ölçek yazılırken seçimdeki dolu tarama) atlanır.

Öznitelik tanımında (ATTDEF; ör. BEDIT içinde) etiket, istem, varsayılan değer, yazı alanları, konum ve kipler (görünmez, sabit, doğrula, ön ayarlı) düzenlenir. VoltCAD 3B katısında tek seçimde hacim, yüzey alanı ve X/Y/Z boyutu görünür.

Bloğun X/Y ölçeği değişince öznitelikleri de blok eksenlerinde birlikte ölçeklenir: yazı yüksekliği Y, genişlik faktörü X/Y oranını izler; eksi ölçekte konum aynalanır, yazı okunur kalır.

### Hızlı Özellikler

Ayrıntı: [gripsqp](gripsqp.md). `QPMODE` (0/1) paneli açar kapatır; `QPLOCATION` 0 iken panel imlecin yanında, 1 iken son yerinde açılır.

### QSELECT

1. **Uygulanacak yer:** bütün çizim ya da geçerli seçim (seçim varsa varsayılan). **Nesne seç…** pencereyi geçici kapatıp seçim ister.
2. **Nesne türü:** Çoklu ya da çizimdeki türlerden biri. Çokluda yalnız genel özellikler listelenir.
3. **Özellik, işleç, değer:** `=`, `<>`; sayılarda `>` ve `<`; metin, katman ve stilde `*` joker eşleştirme (`E-*`, `?`, `#`, `~`); **Tümünü seç** değer istemez.
4. **Dahil et / hariç tut:** hariç tut, kapsamda ölçüte uymayan **bütün** nesneleri seçer.
5. **Geçerli seçim kümesine ekle:** sonuç seçime eklenir; kapsam bütün çizim olur.

Kapalı, donuk ve kilitli katmandaki nesneler seçilmez (VoltCAD'de kilitli katman hiçbir yolla seçilemez; AutoCAD kilitlileri seçer). Çok satırlı yazıda biçim kodları karşılaştırmaya girmez.

### SELECTSIMILAR

Önceden seçim varsa hemen çalışır; yoksa **Nesneleri seçin veya [Ayarlar]:** sorar. Aynı türden, `SELECTSIMILARMODE` bitleri de eşleşen nesneleri seçer: 1 renk, 2 katman, 4 çizgi tipi, 8 çizgi tipi ölçeği, 16 çizgi kalınlığı, 32 çizdirme stili, 64 nesne stili (yazı, ölçü, çoklu kılavuz), 128 ad (blok, dış referans, resim). 0 yalnız türe bakar. Varsayılan 130'dur (katman + ad).

### MATCHPROP (MA)

Kaynak nesne (önceden tek nesne seçiliyse o), sonra hedefler: tık ya da boş alandan iki tıkla pencere. **Ayarlar** penceresi (doğrudan: `MATCHPROPAYAR`) iki grup gösterir; temel özelliklerin yanında kaynağın değeri yazar.

- **Temel:** renk, katman, çizgi tipi, çizgi tipi ölçeği, çizgi kalınlığı, saydamlık, kalınlık, çizdirme stili.
- **Özel:** ölçü, yazı (çok satırlıda arka plan maskesi de), tarama (gradyan dahil), polyline (genel genişlik ve çizgi tipi üretimi; değişken genişlik aktarılmaz), görünüm penceresi, tablo, malzeme, çoklu kılavuz.

### COLOR, LWEIGHT, CHPROP, SETBYLAYER

- `COLOR` (`COL`) ve `LWEIGHT` (`LW`) yeni nesnelerin rengini ve kalınlığını seçer; `-COLOR`, `-LWEIGHT` komut satırından sorar. Renk: ByLayer, ByBlock, 1–255, renk adı ya da `r,g,b`. `CECOLOR` değişkeni aynı değeri okur ve yazar; geçerli katman gibi çizimle saklanır.
- `CHPROP` / `CHANGE`: renk, katman, çizgi tipi, tip ölçeği, çizgi kalınlığı, yükselme, saydamlık. Seçenekler toplanır, Enter hepsini **tek geri alma adımıyla** uygular. Olmayan katman ve yüklü olmayan çizgi tipi reddedilir. CHANGE'in değişim noktası seçeneği yoktur. Betikte olmayan katman oluşturulur (eski davranış).
- `SETBYLAYER`: seçilen nesnelerin renk, çizgi tipi, kalınlık ve saydamlığını ByLayer yapar; istenirse ByBlock değerleri ve blok tanımlarını da. `SETBYLAYERMODE` bitleri: 1, 2, 4, 32, 64, 128. Dış referans tanımlarına dokunmaz.

### FILTER (FI)

Ölçüt listesiyle seçim: tür ve özellik ölçütleri **VE**, **VEYA**, **DEĞİL** gruplarında birleşir (iç içe olabilir). Süzgeçler adla bu bilgisayarda saklanır. Bütün çizime ya da geçerli seçime uygulanır; seçilebilirlik kuralları QSELECT ile aynıdır. ÖZEL VEYA (XOR) ve listeyi nesneden doldurma yoktur.

### LIST (LI), DBLIST

`LIST` seçilen nesnelerin, `DBLIST` bütün çizimin tür, katman, alan, tanıtıcı, genel ve türe özgü değerlerini yazar; polyline köşeleri ve yay katsayıları da listelenir. En çok 2000 nesne ve nesne başına 2000 köşe yazılır; kalan sayı bildirilir.

### Yeni nesnelerin özellikleri

| Değişken | Anlamı | Varsayılan |
|---|---|---|
| `CELTYPE` | Çizgi tipi (yüklü olmalı) | ByLayer |
| `CELTSCALE` | Çizgi tipi ölçeği | 1 |
| `CELWEIGHT` | Çizgi kalınlığı: −1 ByLayer, −2 ByBlock, −3 varsayılan, 0–211 (mm/100) | −1 |
| `CETRANSPARENCY` | Saydamlık: ByLayer, ByBlock, 0–90 | ByLayer |

Bunlar, geçerli katman (`CLAYER`) ve geçerli renk (`CECOLOR`) çizimle birlikte `.vcad`'de saklanır (değişince kapanışta kaydetme sorulur); çizim açılınca geri gelir. Kayıtlı geçerli katman donuksa `0` seçilir. DXF başlığında `$CLAYER`, `$CECOLOR`, `$CELTYPE`, `$CELTSCALE` ve `$CELWEIGHT` olarak yazılır ve okunur (`src/props/dxfcel.js`, `src/props/current.js`); gerçek renk DXF başlığına en yakın ACI olarak yazılır, `CETRANSPARENCY` yazılmaz. DWG'den katman, renk, çizgi tipi ve ölçeği okunur; `CELWEIGHT` okunamaz. Var olan DWG'nin üzerine kayıtta bu değerler başlığa yazılmaz; dosyadaki eski değerler kalır (yeni DWG R2000 kaydı yazar). `TEXTSIZE` ise var olan DWG'ye de yazılır. Başlıktaki `$TEXTSIZE` tam 2,5 ya da 0,2 ise CAD şablonlarının dokunulmamış varsayılanı sayılır; bu değeri siz verdiyseniz VoltCAD bunu dosyada ayrıca saklar (`VOLTCAD_UID` kaydı) ve açılışta geri getirir. Bu ek bilgi `DXFUID` kapalıyken ve var olan DWG'nin üzerine kayıtta yazılmaz. Başka programla yazılmış dosyada da bulunmaz: orada bilerek seçilmiş 2,5 ya da 0,2 şablon varsayılanından ayırt edilemez ve verilmemiş sayılır; bu yüksekliği istiyorsanız çizimi açtıktan sonra `TEXTSIZE` ile yeniden girin. Gömülü yazı ya da şekil içeren bir çizgi tipi çizimde hiç kullanılmıyorsa `$CELTYPE` ByLayer yazılır. Geçerli renk gerçek renk de olabilir (**Renk seç…**). `SELECTSIMILARMODE`, `QPMODE`, `QPLOCATION`, `LAYLOCKFADECTL` kullanıcı tercihidir. `OPMSTATE` paletin açık olup olmadığını verir (salt okunur).

PANO penceresinden plana yerleştirilen tek hat şeması, kolon şeması ve metraj tablosunun yazı yüksekliği `TEXTSIZE` verilmişse odur. Verilmemişse yakınlaştırmaya bakılmaz: kâğıtta 2,5 mm olacak boy, seçilmiş ek açıklama ölçeğinden (CANNOSCALE) ya da planı A1 kâğıda sığdıran standart ölçekten bulunur (4 m'den büyük çizimde en çok 1:50; 100 mm'den küçük çizimde, örneğin metreyle çizilip birimi mm kalmışsa, seçilmiş ölçeğe bakılmaz). Paftada yükseklik kâğıtta 2,5 mm'dir. Kullanılan yükseklik iletide yazar. Boş çizimde görünüme göre seçilir (`src/schemsize.js`).

Aynı kural gerilim düşümü hesap notunda, kablo güzergâhı ve linye etiketlerinde (DEVRE, AUTODEVRE), yakalama çubuğu ve iniş iletkeni simgelerinde (YKCUBUK, YKINIS: yazı yüksekliğinin 2 katı), FV tek hat şemasında (GESSLD: sembol boyu yazı yüksekliğinin 1/0,16'sı, komutta sayı yazarak değiştirilir), harmonik sonuç tablosunda ve blok sayım tablosunda geçerlidir. Önceden çizilmiş nesneler değişmez. Yeniden çizilen linyenin etiketi, `TEXTSIZE` verilmemişse eski boyunda kalır; AUTODEVRE'nin yeniden dağıtılmayan semboller için tazelediği etiketlerde de bu geçerlidir.

## Geliştirici için

Başka birimler kendi türlerinin alanlarını palet ve QSELECT'e, uygulayıcılarını MATCHPROP'a ekler:

```js
import { registerEntityProps } from '../props/registry.js';
import { registerMatchHandler } from '../matchprop.js';

registerEntityProps('ACAD_TABLE', [
  { key: 'tablestyle', cat: 'misc', label: t('Tablo stili'), kind: 'enum', get: (e) => e.styleName, set: (e, v) => { e.styleName = v; }, opts: (c) => [[…]] },
]);
registerMatchHandler('table', (src, dst) => { if (src.type !== 'ACAD_TABLE' || dst.type !== 'ACAD_TABLE') return false; /* dst'yi değiştir */ return true; });
```

- Aynı `key` yerleşik alanın yerine geçer; `set` yoksa alan salt okunurdur; `get` NaN dönerse o nesnede özellik yoktur (—).
- `registerMatchHandler` anahtarları: `MATCH_PROPS` içindeki `key` değerleri. `true` dönen uygulayıcı yerleşik kuralı atlar. `table` için yerleşik kural yoktur: tablo grafiği yeniden üretilmelidir.
- Saydamlık LibreDWG alanlarıyla tutulur (`transparencyType` 3, `transparency` alfa 0–255) ve nesnede katmanınkini ezer. DXF'e 440 koduyla ve ayrıca VoltCAD XDATA'sıyla (`transp`) yazılır.

- Gerçek renk (DXF 62 + 420, DWG RGB) nesnede `colorIndex` 257 ve `color` olarak tutulur. Dosyadaki en yakın ACI değeri kullanılmaz (`src/normalize.js`). Bloğu parçalamak ByBlock nesneye ekin gerçek rengini verir.
- Betikte `CHPROP … C T r,g,b` gerçek renk verir. Zaten aynı olan değer değişiklik sayılmaz.

## Sınırlamalar

- Parça başlangıç/bitiş genişlikleri burada gösterilir ama düzenlenmez; `PEDIT` ile değiştirilir.
- Çizdirme stili ve malzeme salt okunurdur. Köprü (hyperlink) alanı yoktur. Geçerli köşe çizimde X ile işaretlenmez.
- Çoklu kılavuzda yazı, yükseklik ve ok boyu yalnız VoltCAD'de çizilende düzenlenir. Kılavuz, çoklu çizgi, maske ve tolerans alanları salt okunurdur. Tabloda ve dosyadan gelen ACIS katısında (3DSOLID) yalnız genel alanlar görünür.
- Renk kitabı adı DXF'te korunur (430); kitaptan renk seçilemez. Renk değişince ad silinir.
- Dosyadan gelen (blok tabanlı) ölçülerde yalnız stil adı ve ölçülen değer görünür; VoltCAD ölçülerinde ok boyu, yazı yüksekliği, duyarlık, ölçek, son ek ve metin düzenlenir.
- Desen adı yerleşik ve kütüphane desenleri arasında değişir; yüklenen .PAT ve gradyan için `HATCHEDIT`.
- Görünüm penceresinde merkez, genişlik, yükseklik, açık / kapalı, kilit, ölçek ve dönüş düzenlenir. Kırpılmış pencerenin merkezi ve boyutu, kilitli pencerenin ölçeği ve dönüşü değiştirilemez.
- Saydamlık PDF'e **Saydamlığı çizdir** işaretliyken geçer: `PUBLISH` penceresinde başta açık, `PLOT` (Ctrl+P) penceresinde kapalıdır.
