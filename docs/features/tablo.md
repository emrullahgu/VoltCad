# Tablolar (TABLE, TABLEDIT, TABLESTYLE, TABLEEXPORT)

Kod: `src/table/` (saf model, geometri, DXF, çizgilerden kurma, belge kancaları) · `src/ext/table.js` (komutlar) · `src/ui/tableeditor.js`, `src/ui/tablestyle.js` (pencereler). Testler: `tests/tablo-model.test.js`, `tests/tablo-dxf.test.js`, `tests/tablo-ui.test.js`, `tests/tablo-inceleme.test.js`, `tests/tablo-inceleme2.test.js`, `tests/tablo-inceleme3.test.js`, `tests/tablo-inceleme4.test.js`.

## Komutlar

| Komut | Kısaltma | Ne yapar |
|---|---|---|
| `TABLE` | `TB`, `TABLO` | Tablo ekler: stil, sütun, veri satırı, genişlik, yazı yüksekliği. Pencere geçerli stille ve stilin yazı yüksekliğiyle açılır (değiştirilmemiş `Standard` stilinde çizimin yazı yüksekliği). Boş tablo yerleşince düzenleyici açılır |
| `TABLEDIT` | `TABLODUZENLE` | Tablo düzenleyicisini açar. Tabloya çift tık aynı işi yapar ve tıklanan hücreyi seçer |
| `TABLESTYLE` | `TS`, `TABLOSTILI` | Tablo stilleri: yeni, ad değiştir, sil, geçerli yap; veri, sütun başlığı ve başlık hücrelerinin yazısı, rengi, hizası, kenarlıkları |
| `TABLEEXPORT` | `TABLOAKTAR` | Hücrelerin görünen değerlerini CSV olarak kaydeder (UTF-8; ondalık virgüllü tabloda ayırıcı `;`, yoksa `,`) |
| `TABLOCEVIR` | — | Seçili ızgara bloklarını (eski `TABLO_n`, DWG tabloları) düzenlenebilir tabloya çevirir; kilitli katmanda olduğu ya da tanınmadığı için atlananları bildirir |
| `CTABLESTYLE` | `CT` | Geçerli tablo stili |

## Düzenleyici

- Hücre, satır ve sütun seçimi (sürükle, Shift, satır / sütun başlığı, Ctrl+A). Sütun başlığından seçimde bütün sütunları kaplayan birleşik hücreler (tablo başlığı, ara başlık) seçime ve biçime girmez.
- Yazmaya başlamak hücreyi değiştirir, F2 düzenler, Enter alta, Sekme sağa geçer (son hücrede yeni satır), Alt+Enter hücrede satır açar.
- Satır / sütun ekleme ve silme, birleştirme (tümü, satır satır, sütun sütun) ve çözme, hizalama, yazı stili, yükseklik, 90° dönüş, yazı ve zemin rengi, kenarlık (kalınlık, renk), kilit, aşağı / sağa doldurma.
- Excel ile iki yönlü kopyala / yapıştır (sekmeyle ayrılmış; tırnaklı ve çok satırlı hücreler). Gerekirse satır ve sütun eklenir. Birleşik ya da kilitli hücreye düşen değerler yazılmaz ve sayısı bildirilir.
- Düzenleyicide kopyalanan hücreler formül ve biçimiyle yapışır (başvurular kayar, kesilende kaymaz; kenarlık taşınmaz). Dışarıya görünen değerler, bloklu hücrede `[blok adı]` gider. Bloğu hedef çizimde bulunmayan hücre yapıştırılmaz ve sayısı bildirilir.
- Sayılar: ondalık ayırıcı tablodaki kesin yazımlardan bulunur (`2,5`, `1.250,00`); buna göre `1.250` virgüllü tabloda 1250'dir. Tabloda yalnız `1.250` gibi iki anlamlı sayılar varsa ayırıcı ondalık sayılır (1,25).
- Formül: `=SUM(A1:A5)`, `AVERAGE`, `COUNT`, `MAX`, `MIN` (Türkçe `TOPLA`, `ORTALAMA`… da olur), dört işlem, `^`, ayraç. Başvurular (`A1`, `A1:B5`, `B:B`) satır / sütun eklenince ve silinince kayar. Hatalı ya da döngülü formül `####` gösterir. AutoCAD'deki gibi `SUM`, `AVERAGE` ve `COUNT` boş hücreyi atlar; dört işlemde kullanılan boş hücre ve tabloda olmayan başvuru 0 sayılmaz, `####` verir. `=` ile başlayan düz metin `'=` diye yazılır.
- Boşluk yalnız binlik ayırıcı sayılır (`1 250,5`); `3 4` sayı değildir. Kilitli hücre içeren aralık birleştirilmez.
- Seçili aralıkta Σ sonucu seçimin altındaki ilk boş satıra yazar; dolu hücrenin üstüne yazmaz.
- Pencerenin kendi geri al / yinele'si vardır. **Tamam** bütün değişikliği tek geri alma adımı olarak uygular. Kaydedilmemiş değişiklikte ilk Esc uyarır.

Tutamaçlar: sütun çizgisi komşu sütunla paylaşarak, son çizgi bütün sütunları orantılı değiştirir; **Yalnız bu sütun / satır** seçeneği tabloyu genişletir. Satır yazısından küçük olamaz. 120'den çok satırda yalnız son satır tutamacı çıkar.

Çizimde Ctrl+V: panodaki metin sekme içeriyorsa tablo olarak eklenir (ilk satır sütun başlığı); sekmesizse eskisi gibi MTEXT olur. Tablo başka çizime yapıştırılırsa stili de gelir (hedefte aynı adlı stil varsa hedefinki geçerlidir); birim farklıysa ölçüler ve yazılar çevrilir. WBLOCK da stili taşır. `MIRROR` tabloyu yer olarak aynalar, yazılar okunur kalır. `FIND` tablo hücrelerini de arar ve değiştirir; formül sonuçlarına ve kilitli hücrelere dokunmaz.

`TABLESTYLE` penceresinde yazı yüksekliği ya da hücre boşluğu değiştirilirse o stildeki tablolar yeni ölçüyü aynen alır (yerleştirirken seçilen farklı yazı yüksekliği kalkar); hücreye verilen yükseklik korunur.

## Saklama

Tablo, `_tbl` modelini taşıyan bir INSERT'tir; çizimi `*U…` bloğunda tutulur. `RENAME` ile adı değişen blok ve yazı stili hücrelerde ve tablo stillerinde de değişir (`src/table/names.js`); boş hücreye verilen yazı stili de kullanılıyor sayılır (PURGE, pano, WBLOCK). Blok adı içerikten türer, içerik değişince yenisi kurulur ve kullanılmayan silinir. `.vcad` modeli ve stilleri aynen saklar.

## DXF

| Durum | Kayıtta |
|---|---|
| Kaynaktan gelen, dokunulmayan ACAD_TABLE ve TABLESTYLE | Aynen kalır (yama yolu) |
| Kopyalanan ACAD_TABLE | Kopya INSERT + blok olur, asıl tablo kalır |
| Yalnız taşınan, döndürülen, katmanı değişen ACAD_TABLE | ACAD_TABLE kalır, yalnız bu değerler değişir |
| Hücresi düzenlenen ya da yeni eklenen tablo | INSERT + blok. Model VOLTCAD XDATA'sında durur, VoltCAD yine tablo olarak açar. Hücredeki blokların öznitelik değerleri (ör. pano kodu) blokla birlikte korunur. Kayıt raporunda ACAD_TABLE "dönüştürüldü" görünür |
| Bir hücresinin bloğu dosyada bulunamayan tablo | Blok önce tablonun çiziminde aranır. Orada da yoksa tablo hücre hücre düzenlenmez (açık iletiyle reddedilir): çizimi ve ACAD_TABLE kaydı aynen kalır, yalnız yeri ve katmanı değişir. Bul/Değiştir de bu tabloya dokunmaz |
| Yama dışı yazım (yeni dosya, DWG, eski sürüm) | INSERT + blok |
| Yeni ya da değiştirilen tablo stili | Kaynaktaki TABLESTYLE eski haliyle kalır; yeni hali, stili kullanan tabloların XDATA'sında durur ve VoltCAD açınca geçerli olur (raporda "dönüştürüldü"). Hiçbir tablonun kullanmadığı yeni stil DXF'e yazılmaz (raporda "kaybolan"); `.vcad` saklar |

Başka bir program blok yazılarını değiştirirse XDATA'daki eski model kullanılmaz; tablo çizimden yeniden kurulur.

## Sınırlar

- Düzenlenen ve yeni tablolar AutoCAD'de **blok** olarak görünür, AutoCAD tablosu değildir. Geçerliliği burada AutoCAD ile denenemediği için yerel ACAD_TABLE ve yeni / değişen TABLESTYLE nesnesi yazılmaz.
- DXF okuma ve hücre çizimi, depodaki tek AutoCAD tablosuyla (`samples/example_2000.dxf`, 20 × 9) karşılaştırıldı: çizgi toplamı ve yazı yerleri aynı. Birleşim, renk, kenarlık ve formül alanları yalnız elle kurulan örnekle sınandı. Yazılan dosya AutoCAD'de açılıp denenmedi.
- Okunmayanlar: tablo geneline verilen hücre biçimleri (boşluk, yön ve gizli başlıklar okunur), hücrenin gerçek (RGB) rengi, veri bağlantıları. Blok tanımının içindeki ve aynalanmış ACAD_TABLE düzenlenebilir tabloya çevrilmez.
- Başka programın DWG'sinden gelen tablo ilk düzenlemede çizgi ve yazılarından kurulur: yalnız yatay / düşey çizgili ızgaralar; formüller sonuç değeriyle gelir.
- AutoCAD formül alanının sayı biçiminden hane sayısı, ön / son ek, çarpan, ayırıcılar ve sondaki sıfırlar okunur (tablo düzenlenince `12.50 kW` biçimi korunur); bilimsel, mimari ve kesirli gösterim ondalık yazılır.
- Tablo stili değişince başka bir bloğun içindeki tablolar yeniden çizilmez (blok düzenlenince yenilenir).
- Geçerli tablo stili (`CTABLESTYLE`) DXF'te saklanmaz.
- XDATA nesne başına yaklaşık 16 KB'dir; büyük tablonun modeli blok içindeki nesnelere de dağıtılır (400 × 8 formüllü tabloyla DXF ve DWG'de sınandı). Başka bir bloğun içindeki tablonun modeli 12 KB'yi aşarsa DXF'te yalnız çizim kalır; `.vcad` etkilenmez.
- Hücreler doğrudan tuvalde değil pencerede düzenlenir. 1000 satır × 10 sütunluk tabloda bir değişiklik yaklaşık yarım saniye sürer. Tek hücreli tutamaç ve tablo bölme (sayfalara ayırma) yoktur. Sayım tablosu (`COUNTTABLE`) kendiliğinden güncellendiği için düzenlenmez.
