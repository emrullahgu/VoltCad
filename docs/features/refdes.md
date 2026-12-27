# IEC 81346 cihaz kodu (refdes), proje yapı ağacı, sayfa üst verisi / ızgarası ve DT numaralama

**Dosyalar:** `src/refdes.js` (tanımlayıcı sözdizimi: ayrıştırma, biçimlendirme, doğrulama, karşılaştırma, miras), `data/iec81346-2.json` (sınıf harfleri ve kısa Türkçe açıklamalar), `src/projstruct.js` (yapı ağacı, sayfa üst verisi, şema ızgarası, model ↔ kâğıt eşlemesi), `src/devtag.js` (cihaz etiketi öznitelikleri, sınıf bulma, numaralama, teklik denetimi), `src/refdesdxf.js` (DXF `VOLTCAD_REFDES` XRECORD okuma/yazma; işçide de kullanılır, hiçbir modül içe aktarmaz), `src/ext/refdes.js` (komutlar, YAPI paleti, diyaloglar, kalıcılık kayıtları). <!-- geliştirici -->Çekirdekte tek küçük değişiklik: `src/parser.worker.js` XRECORD'u `refdes` alanı olarak iletir.<!-- /geliştirici --> Testler: `tests/refdes.test.js` (saf mantık), `tests/refdes-dxf.test.js` (kayıtlar, `.vcad` ve DXF 2004 gidiş-dönüş).

Araştırma dayanağı: `docs/arastirma/2026-11-30-simaris-eplan-entegrasyonu.md` §3.1 E1–E2, §4.1, §5.2 satır 2c-3.

## Ne yapar
- **Tanımlayıcı (cihaz kodu):** `=AYD+TP1-F3:2` gibi IEC 81346 başvuru tanımlayıcılarını ayrıştırır, doğrular, tek biçimde yeniden yazar ve doğal sırayla karşılaştırır.
- **Proje yapısı:** işlev (`=`), üst işlev (`==`), tesis yeri (`++`), konum (`+`) ve belge türü (`&`) kodlarından oluşan ağaç. Düğümlerin açıklaması vardır; çok düzeyli kodlar (`+B1.K2`) ağaçta iç içe gösterilir. Sayfalarda ya da cihazlarda kullanılıp listede tanımlı olmayan kodlar "tanımsız" diye işaretlenir.
- **Sayfa (pafta) üst verisi:** sayfa no, açıklama, sayfa türü, revizyon ve sayfanın yapısı (`=`, `+` …). Cihazlar boş bıraktıkları yönleri sayfadan devralır.
- **Şema ızgarası:** sayfa başına sütun (1…n) ve satır (A…) bölmesi; çapraz başvuru adresi (`/3.4B`) bu ızgaradan hesaplanır. İstenirse kenar etiketleri paftaya çizilir.
- **Cihaz etiketi (DT):** sembol / blok INSERT'lerine `DT`, `ISLEV`, `KONUM` öznitelikleri; otomatik numaralama, yeniden numaralama ve teklik denetimi.

## Komutlar
| Komut | İş |
|---|---|
| `PROJECTSTRUCTURE`, `YAPI`, `YAPIAGACI` | Sağ paneldeki **Yapı** sekmesini açar: yön ağaçları (ekle / düzenle / yeniden adlandır / sil), sayfa listesi (sekme ya da yapı + sayfa no sırası, çakışan sayfa tanımı ve paftası silinmiş kayıt uyarısı), cihaz özeti, sembol → sınıf eşlemesi, çok düzeyli yazım biçimi |
| `SHEETPROPS`, `SAYFA`, `SAYFAOZELLIK` | Geçerli paftanın (model sekmesinde model alanının) sayfa no, açıklama, tür, revizyon, yapı alanları ve ızgara ayarı. Izgara alanı: pafta sınırı − kenar payı, kayıtlı alan ya da iki köşeyle gösterilen alan. "Kenar etiketlerini paftaya çiz" seçilirse `VC-SAYFA-IZGARA` katmanındaki eski ızgara silinip yenisi çizilir |
| `DEVICETAGNUM`, `DTNUM`, `DTNUMARALA` | Numaralama diyaloğu: kapsam (tüm proje / bu pafta ya da model / seçim), hangi etiketler (yalnız etiketsiz / yalnız çakışan-geçersiz / kilitsiz tümü), biçim şablonu, sayaç kapsamı (proje / yapı / sayfa), başlangıç ve adım, sıra (sütun sütun / satır satır), sınıf kodu düzeyi (tek / iki harf), boşluk doldurma. Uygulamadan önce eski → yeni tablo gösterilir |
| `DEVICETAG`, `DTATA`, `CIHAZKODU` | Seçili sembollere DT, işlev ve konum yazar; sınıf harfini elle belirler; numaralamada kilitler. Tam tanımı, ızgara adresini ve çakışmayı anında gösterir. Çoklu seçimde DT değişmez, farklı değerli alanlar boş bırakılırsa korunur |
| `DEVICETAGCHECK`, `DTDENETIM` | Çakışan tam tanımlar, geçersiz etiketler, sınıf uyuşmazlıkları, etiketsiz cihazlar ve aynı sayfa tanımı. "Seç" düğmeleri geçerli alandaki sembolleri seçer; çakışanlar / etiketsizler doğrudan DTNUM'a aktarılır |

Tüm değişiklikler (yapı verisi, sayfa kaydı, öznitelikler, ızgara çizimi) **tek geri alma adımıdır**. Birden çok alanı (model + paftalar) etkileyen numaralama ve yapı kodu yeniden adlandırmada her alanın değişikliği o alanın kendi geri alma yığınına ve işlem günlüğüne yazılır (`src/multicommit.js`); komutun verildiği alanda Ctrl+Z öteki alanlardaki bağlı adımları da geri alır — ancak yalnız o alanda adım hâlâ en üstteyse. Sonradan o alanda yapılmış bir düzenleme varsa (ör. TAŞI) ona dokunulmaz; o alanın etiketleri kendi sekmesinde ayrıca geri alınabilir. **Elektrik → Şema ve cihaz** menüsünde beş komutun karşılığı vardır.

## Veriler
```text
doc.vcRefdes = {
  v: 1,
  order: ['==','=','++','+','&','-'],       // yön sırası (yazım ve sıralama)
  style: 'dot' | 'prefix',                  // çok düzeyli yazım: =A1.B2 ya da =A1=B2
  nodes:   [{p:'=', code:'AYD', desc:'Aydınlatma'}, {p:'+', code:'B1.K2', desc:'…'}],
  classes: [{kod:'KX', ust:'K', ad:'…'}],    // projeye özel sınıf kodları
  classMap: {BLOK_ADI: 'F' | ''},           // blok → sınıf ('' = cihaz değil)
  sheets: {PAFTA_ADI: {pageNo, desc, type, rev, fg, fn, site, loc, doc, grid:{cols, rows, rect?, margin?}}},
  dt: {...}                                 // son DTNUM ayarları, sayfa sırası tercihi
}
```
- Sayfa anahtarı pafta adıdır; model alanı `*MODEL` anahtarını kullanır. Sayfa türleri: çok hatlı şema, tek hat şeması, genel bakış, pano yerleşimi, tesisat planı, rapor / liste, kapak, diğer.
- **Cihaz** = sınıfı bulunabilen INSERT. Öznitelikler (ATTRIB; blok tanımında ATTDEF gerekmez): `DT` (ürün yönü, önekli: `-F3`; görünür, sembolün sağ üstüne), `ISLEV` (`=AYD` ya da `==P1=AYD`; görünmez), `KONUM` (`+TP1` ya da `++B1+TP1`; görünmez). Nesne alanları: Bir cihazın DT'si kilitlenebilir (numaralamada dokunulmaz) ve sınıfı elle seçilebilir.
- **Sınıf önceliği:** elle seçilen sınıf → proje blok eşlemesi → VoltCAD sembol varsayılanı (`SYMBOL_CLASS`: ör. `VC_MCB` → FC, `VC_KONTAKTOR` → QA, armatürler → EA, prizler → XD) → tanınmayan blokta mevcut geçerli DT'nin harfleri. Dinamik bloklarda etkin durumun bloğu esas alınır. Panolar konum (`+`) sayıldığından cihaz değildir.
- **Tam tanım** = miras(sayfa yapısı, cihazın kendi yapısı) + DT. Miras yön bazında tam geçersiz kılmadır: cihazda `=` varsa sayfanın `=`'si tümüyle yerine geçer.

## Tanımlayıcı sözdizimi
- **Önekler** (IEC 81346-1:2009 madde 6 — tanımlayıcı biçimi ve önek işaretleri; 2022 baskısında madde numaralandırması doğrulanmalı): `=` işlev yönü, `-` ürün yönü, `+` konum yönü. Proje yapısında yaygın iki ek kabul `==` (üst işlev / işlev grubu) ve `++` (tesis yeri) desteklenir; bunlar standardın ayrı önekleri değil, ECAD araçlarında yerleşmiş yazımlardır. `&` belge türü (IEC 61355-1 belge türü sınıflandırma kodu), `:` bağlantı noktası (IEC 61666 klemens / uç tanımı).
- **Çok düzey:** aynı yönün tek düzeyli tanımlayıcıları art arda yazılır (`=A1=B2`); aynı önek yerine nokta da kabul edilir (`=A1.B2`). İki yazım aynı nesneyi gösterir (`sameRefdes`); çıktı biçimi YAPI → Ayarlar'dan seçilir.
- **Düzey kodu:** büyük harf ve rakam. Küçük harf büyütülür (`ı` → `I`); Türkçe harf ve alt çizgi uyarıdır (katı kipte hata). Boşluklar atılır (uyarı).
- **Ürün yönü denetimi:** harf kodu IEC 81346-2 sınıfı mı — `I` ve `O` hata (1 ve 0 ile karışır; IEC 81346-2 bu iki harfi sınıf kodunda kullanmaz — madde numarası baskıya göre doğrulanmalı), ayrılmış harfler (`D J L N Y Z`) ve bilinmeyen harf uyarı, 3 harften uzun kod uyarı, tabloda olmayan iki harfli alt sınıf uyarı (proje kodu olarak eklenebilir). Yalnız sayı (`-1`) kabul edilir.
- **Karşılaştırma:** yön sırasıyla (`order`), düzeylerde doğal sıra (`F2 < F10`), eksik düzey önce gelir; son olarak bağlantı noktası.
- **Göreli gösterim** (`relativeTo`): bağlamla (ör. sayfa) aynı yönler yazılmaz; sayfadaki etikette yalnız `-F3` görünür.

## IEC 81346-2 sınıf tablosu
`data/iec81346-2.json` yalnız **sınıf harflerini** (IEC 81346-2:2019 Tablo 1 ana sınıflar; harfler 2009 baskısıyla aynıdır) ve **VoltCAD'in kendi sözleriyle** yazılmış kısa Türkçe açıklamaları içerir; standart metni aktarılmamıştır. İki harfli alt sınıflar (Tablo 2'nin) sık kullanılan küçük bir **örnek alt kümedir** (`FC`, `QA`, `QB`, `EA`, `XD` …) ve sözleşme belgesinde kullanılmadan önce kullanıcı tarafından 2019 baskısıyla doğrulanmalıdır. Projeye özel kodlar YAPI'dan eklenir (`classes`).

## Numaralama
- **Şablon belirteçleri:** `{L}` sınıf harfi, `{N}` sayaç (`{N:2}` iki haneli), `{S}` sayfa no (yalnız harf/rakam), `{C}` ızgara sütunu (`{C:2}`), `{R}` satır harfi. Hazırlar: `{L}{N}` (F1, F2 …), `{S}{L}{C}` (3F4), `{L}{S}{C:2}` (F304), `{L}{S}{N:2}` (F301 …). Şablonda nokta düzey ayırıcıdır (`3F4.1` → `-3F4` altında `1`).
- **Sayaç grubu:** sınıf harfi + (yapı başına: tam yapı anahtarı | sayfa başına: sayfa sırası) + (`{S}` varsa ve kapsam sayfa değilse sayfa). Proje kapsamında tek sayaç.
- **Sıra:** sayfa (pafta sekme sırası; model alanında hiçbir pencereye düşmeyen cihazlar en sona) → sütun yönünde: sütun, x artan, y azalan; satır yönünde: satır, y azalan, x artan → alan adı → kimlik.
- **Boşluk doldurma açık:** sayaç başlangıçtan başlar ve dolu tam tanımlar atlanır. **Kapalı:** grubun şablonla geri çözülebilen en büyük numarasından (+ adım) devam eder. Sayaçsız şablonda (`{S}{L}{C}`) aynı hücrede ikinci cihaz `.1`, `.2` alt düzeyini alır (taban başına sıradaki ek tutulur; arama doğrusal sürelidir).
- **Kipler:** *yalnız etiketsiz* (DT'si olmayan ya da geçersiz olanlar); *yalnız çakışan / geçersiz* (sırada ilk örnek korunur, sonrakiler yeniden numaralanır); *tümü* (kilitsizler). Kilitli cihazlar her zaman korunur ve atlananlar listesinde nedeniyle gösterilir.
- **Teklik** tam tanım üzerinden denetlenir (numaralamada dolu tanımlar projenin yön sırasından bağımsız, kanonik sırayla karşılaştırılır): aynı `-F1` farklı `=`/`+` yapılarında çakışma değildir. DT harfinin sembol sınıfıyla uyuşmaması (önek ilişkisi yoksa) "sınıf uyuşmazlığı" olarak bildirilir.

- **Çok öğeli cihaz:** uçları çakışmayan aynı DT'li öğeler (NO + NC buton, ışıklı buton, iki bobinli röle, RCBO açtırıcıları) tek cihazdır; çakışma sayılmaz, birlikte numaralanır (öğelerden biri seçiliyse cihaz seçilidir). Uç adı (BN) yazılmamış RCBO açtırıcıları ile buton + lamba yalnız bitişik çizilmişse (en çok 1,5 sembol boyu) ve kutup sayısı / katalog kaydı çelişmiyorsa tek cihaz sayılır; ayrı yerdeki aynı DT çakışma olarak bildirilir. DTATA ile ana işlevin DT'si değişince kontak, klemens ve öteki öğeler bütün sayfalarda aynı geri alma adımında izler.

## Izgara ve adres formülleri
- Izgara dikdörtgeni `[x0, y0, x1, y1]`: kayıtlı `rect`, yoksa pafta sınırı (layout min/max, yoksa görünüm pencerelerinin kapsamı) − kenar payı.
- Hücre: `sütun = ⌊(x − x0)/(x1 − x0) · n⌋ + 1`, `satır = ⌊(y1 − y)/(y1 − y0) · m⌋ + 1` (sütunlar soldan sağa, satırlar yukarıdan aşağı; sağ / alt kenar son hücreye sayılır; dışarıdaki nokta hücresizdir).
- Satır harfleri `A B C D E F G H J K L M N P Q R S T U V W X Y Z`: **I ve O kullanılmaz** (ISO 5457 çizim kâğıdı bölge başvurusu alışkanlığı; IEC 61082-1 belgelerde bölge başvurusunu bu sisteme bağlar). Bu nedenle en çok 24 satır, 99 sütun.
- Adres deseni varsayılanı `/{S}.{C}{R}` → `/3.4B`; `{Y}` sayfa yapısını ekler (`=AYD/3.4`). Biçim proje kabulüdür.
- **Model alanındaki cihazlar:** dönmesiz görünüm penceresiyle kâğıda izdüşürülür: `p = c + (x − dc) · (h / vh)` (c pencere merkezi, dc görüntü merkezi, h pencere yüksekliği, vh görünüm yüksekliği<!-- geliştirici -->; `renderer.js` ile aynı bağıntı<!-- /geliştirici -->). Noktayı gösteren ilk paftanın sayfası ve hücresi kullanılır; hiçbir pencerede değilse ve model alanı için `SAYFA` kaydı varsa onun ızgarası (`rect` zorunlu) kullanılır.
- Kenar etiketleri: dış çerçeve, şerit genişliği kadar içerde ikinci çerçeve (varsayılan kısa kenarın %2,5'i), sütun numaraları üstte ve altta, satır harfleri solda ve sağda; metin yüksekliği şeridin %60'ı.

## Nerede saklanır

Sayfa kayıtları, DT'ler, kilit ve sınıf `.vcad` ve DXF 2004 dosyasıyla taşınır.

- **.vcad:** `docExt.refdes` (`registerNativeHook`); yüklemede `normalizeData` bozuk kayıtları ayıklar. Cihaz öznitelikleri, DT kilidi ve elle seçilen sınıf nesneyle birlikte saklanır. Verisi olmayan dosya açılınca önceki projenin yapısı taşınmaz.
<!-- geliştirici -->
- **DXF 2004:** kök nesne sözlüğünde `VOLTCAD_REFDES` → XRECORD: `90` biçim sürümü (1), ardışık `300` grupları JSON parçaları (parça başına en çok 240 karakter). JSON **yalnız ASCII**'dir (ASCII dışı karakterler `\uXXXX`), böylece DXF kod sayfasından bağımsızdır. Öznitelikler ATTRIB olarak, kilit ve sınıf VOLTCAD XDATA alanları (`dtLock`, `dtClass`) olarak yazılır. DWG/DXF açılışında `parser.worker.js` XRECORD'u okur, yükleme kancası veriyi belgeye koyar.
<!-- /geliştirici -->
- Sayfa kayıtları pafta adıyla eşlenir. `LAYOUT` ile adı değiştirilen paftanın kaydı yeni ada taşınır, silinen paftanın kaydı da onunla gider. Pafta dosyadan başka adla gelirse kayıt "paftası olmayan sayfa kaydı" olarak listelenir ve YAPI'dan temizlenebilir.

## Varsayımlar
- Pano = konum (`+`), devre işlevi = işlev (`=`) eşlemesi önerilir (araştırma §4.1); ETTY pano / devre adları değiştirilmez, otomatik eşleme yapılmaz.
- Varsayılan sembol sınıfları proje kabulüdür; YAPI → "Sembol → sınıf eşlemesi" ile değiştirilir.
- Varsayılan sayfa no pafta sırasıdır (1, 2, …); kayıt yapılmadıkça belgeye yazılmaz.

## Sınırlamalar
- Bu birim sözdizimini ve tekliği denetler; kodların anlamını (hangi cihaza hangi alt sınıf) kullanıcı belirler. İki harfli alt sınıf tablosu eksiktir.
- Dönmüş görünüm pencereleri ve pafta içinde döndürülmüş ızgara desteklenmez. Sayfa içi çapraz başvuru metni (bobin ↔ kontak) `CAPRAZREF` komutunun işidir; burada yalnız adres hesaplanır.
- Sayfa kaydı pafta adıyla izlenir (UID ile değil): pafta başka bir programda yeniden adlandırılırsa kayıt eşleşmez.
- Bağlantı noktası (`:`) ayrıştırılır ve biçimlendirilir ama cihaz özniteliklerinde saklanmaz.
- DXF'teki yapı verisi yalnız VoltCAD tarafından okunur; başka CAD programları öznitelikleri (DT, ISLEV, KONUM) görür, yapı ağacını görmez.
