# Hak ediş: miktar / dönem motoru, revizyon metraj farkı, formüllü XLSX (2e-14)

Birim fiyatlı işte hak ediş miktarları çizime ve keşfe bağlıdır. Bu birim, keşif/maliyet modülünün (MALIYET) fiyatlandırılmış kalemlerini **sözleşme keşfi** olarak dondurur. Ardından hak ediş dönemlerini (no, tarih), dönemde yapılan miktarları (elle, ifadeyle ya da çizimden ölçerek) ve kümülatif / önceki / bu dönem ayrımını yönetir. Sözleşme birim fiyatıyla tutarları, kullanıcı şablonundaki fiyat farkını, KDV'yi ve kesintileri hesaplar ve icmali üretir. İki çizim sürümü arasındaki metraj farkını tablolar. Sonuçları **formül koruyan XLSX**, PDF ve CSV olarak verir.

- Kod (saf mantık, DOM yok): `src/progress/contract.js` (sözleşme keşfi), `src/progress/periods.js` (dönem, ataşman, ölçüm, kümülatif motor), `src/progress/icmal.js` (fiyat farkı, KDV, kesinti, icmal), `src/progress/revdiff.js` (metraj farkı), `src/progress/xlsxf.js` (formüllü XLSX yazıcı + formül denetleyicisi), `src/progress/workbook.js` (çalışma kitabı), `src/progress/report.js` (PDF), `src/progress/model.js` (proje durumu, CSV).
- Arayüz: `src/ext/progress.js` ("Hak ediş" sekmesi, komutlar, rapor bölümü, `.vform` veri kaynağı).
- Testler: `tests/rc8-hakedis-onay.test.js` (onaylı dönem belgesi, birim çevrimi, endeks kimliği, fiyat yuvarlaması), `tests/progress.test.js`, `tests/progress-fix.test.js` (inceleme düzeltmeleri: düzeltme kimliği, onay anlık görüntüsü, km ölçümü, ifade yazımı, metraj farkı tabanı).

> **Kapsam ve sorumluluk.** Bu modül bir mühendislik yardımcısıdır. Resmî hak ediş formu, kesin hesap ya da mevzuat yorumu değildir. Kesinti türleri ve oranları (teminat, vergi, sigorta vb.), KDV oranı, fiyat farkı katsayıları ve B katsayısı **tamamen kullanıcı şablonudur**. Kodda hiçbir yasal oran yoktur. Örnek şablon **KURGUSAL** etiketlidir ve gerçek değer içermez. Geçici hak ediş ilgili genel şartnamenin yürürlükteki metnine göre düzenlenir. Madde numarası baskıya göre değişir (ör. m.39 / m.33). Bu yüzden arayüzde sabitlenmez; güncel Resmî Gazete metninden doğrulanmalıdır. Kesin hesapta ara hak ediş rakamlarına itibar edilmez.

## Komutlar

AutoCAD'de hak ediş komutu yoktur. İngilizce adlar kavramsaldır; Türkçe karşılıkları yanlarındadır.

| Komut | Türkçe | İş |
|---|---|---|
| `PROGRESS` | `HAKEDIS`, `HAKEDİŞ` | Hak ediş sekmesini açar |
| `PROGRESSCONTRACT` | `HAKEDISKESIF` | Sözleşme keşfini MALIYET sonucundan dondurur (yeniden dondurmada onay ister) |
| `PROGRESSPERIOD` | `HAKEDISDONEM` | Yeni hak ediş dönemi açar |
| `PROGRESSMEASURE` | `HAKEDISOLC` | Seçili nesnelerden ölçüm satırı ekler (uzunluk / adet / alan) |
| `PROGRESSXLSX` | `HAKEDISXLSX` | Formüllü XLSX çalışma kitabı |
| `PROGRESSPDF` | `HAKEDISPDF` | PDF |
| `PROGRESSWORD` | `HAKEDISWORD` | Word (düzenlenebilir; [reports.md](reports.md)) |
| `PROGRESSCSV` | `HAKEDISCSV` | Seçili dönemin tablosu ve icmali (CSV, Excel Türkçe) |
| `QTYDIFF` | `METRAJFARKI`, `METRAJFARK` | Metraj farkı görünümü |

- Hesap → Keşif, maliyet ve hak ediş menüsü: **Hak ediş (dönem / miktar / icmal)** (`HAKEDIS`; şeritte Hesap → Keşif ve rapor).
- Hesap → Sonuç listeleri (CSV / XLSX) menüsü ve üst çubuktaki "Dışa aktar ▾" düğmesi: **Hak ediş (formüllü XLSX)…**, **Hak ediş (PDF)…**, **Hak ediş (Word)…**.
- Elektrik hesap raporu (RAPOR): sekmede *Rapora ekle* işaretliyse seçili dönemin icmali bölüm olarak eklenir.
- Rapor motoru (`.vform`): `progress` veri kaynağı, seçili dönemin kalem satırlarını verir (poz, tanım, sözleşme miktarı, önceki, bu dönem, kümülatif, tutarlar).

## Veriler (`project.ext.progress`)

Veri proje kapsamlıdır. `.vcad` dosyasında ve tarayıcı deposunda pano projesiyle birlikte saklanır. DXF'e yazılmaz; hak ediş çizim nesnesi değildir.

```
{ v: 1,
  contract: { name, currency, frozenAt, source, includeWaste, keepApproved,
              items: [{ id, key, no, poz, desc, item, cat, unit, qtyUnit, factor, qty, price, waste, src: 'boq'|'manual', note }],
              baseline: [{ key, cat, item, unit, qty }] },          // dondurmada sözleşmeye girmeyen (fiyatsız / hariç) metraj
  periods:  [{ id, no, date, start, title, locked,
               cum:   { kalemId: kümülatif miktar },        // doğrudan girilen kümülatif (öncelikli)
               lines: [{ id, itemId, desc, expr, value, src: 'manual'|'sel'|'layer'|'boq', uids?, layers?, measure? }],
               esc:   { pn?, idx: { terimKimliği: In }, amount? },
               ded:   { kesintiId: tutar },                   // elle kesinti / düzeltme
               vatPct?,
               snap? }],                                     // yalnız onaylı dönemde: onay anındaki satırlar ve icmal
  template: { vatPct, fictional, esc: { on, B, terms: [{ id, key, label, weight, base }] },
              deductions: [{ id, label, kind: 'pct'|'manual', base: 'work'|'total'|'vat'|'gross', rate }] },
  cur: seçili dönem kimliği, report, lastDiff: { label, t, d }, meta: { project, contractNo, employer, contractor } }
```

### Sözleşme keşfi
- Yalnız fiyatı çözülmüş MALIYET satırları alınır (durum *tamam* ya da *birim uyumsuz*). Eşlenmemiş, fiyatsız, kuru girilmemiş ve hariç tutulan satırlar alınmaz; sayıları bildirilir.
- Sözleşme birim fiyatı = poz fiyatı × kur (sözleşme para birimine), 4 ondalık. Belgelerde de bu haneyle yazılır; tutar, yazılan fiyattan bulunur. Yuvarlama bir kalemin tutarını değiştiriyorsa dondurmadan önce keşif tutarı, sözleşme bedeli ve kalemler gösterilip onay istenir (ör. 100.000 m × 0,123456 = 12.345,60 TL; 0,1235 ile 12.350,00 TL). Fark Sözleşme görünümünde ve Excel'in Sözleşme sayfasında da yazar. Elle eklenen kalemin fiyatı 4 ondalıktan ince olamaz. **Fiyat listesi sonradan değişse ya da kaldırılsa da sözleşme fiyatı değişmez.**
- Miktar **poz biriminde** tutulur: `q_poz = q_metraj × k`. Burada `k`, <!-- geliştirici -->`prices.js unitFactor` ile <!-- /geliştirici -->aynı ölçünün birimleri arasındaki dönüşümdür (m / km / 100 m / cm / mm, kg / t / g, m² / cm², m³ / lt). Varsayılan olarak fire dahil miktar alınır; böylece sözleşme bedeli MALIYET ara toplamına eşit olur (miktar 6 ondalıkla saklanır; dövizli kalemde birim fiyat 4 ondalığa yuvarlandığı için kuruş farkı kalabilir). "Keşif miktarına fire payı dahil" seçeneği kapatılırsa net metraj alınır. Dondurulan fire yüzdesi kalemde saklanır (`waste`).
- **0.9.0-rc.5 ve öncesinde kaydedilen, onaylanmamış dönem**: eski sürüm miktarı hesapta 3 ondalığa yuvarlıyordu, şimdi 6 ondalık kullanılır. Üçten çok ondalıklı ölçümde tutar kuruş düzeyinde değişebilir (ör. 15,2399025 m × 1.250 TL: 19.050,00 → 19.049,88 TL). Müşteriye gönderilmiş bir taslak varsa yeniden karşılaştırın. Onaylı dönemlerin tutarı değişmez.
- **Yeniden dondurma**: yeni keşifteki kalemler eskileriyle önce kalem anahtarı (`kategori|kalem`), sonra poz üzerinden eşlenir ve eski kimliği alır. Anahtarı duran kalemin ölçümleri aynı pozlu başka kaleme geçmez. Böylece dönem ölçümleri korunur. Poz birimi değişmişse (m → 100 m) ölçülen miktarlar yeni birime çevrilir (hane sayısı da artar: 1234,567891 m = 1,234567891 km), onaylı tutarlar aynı kalır; çevrilemeyen birimde ölçüm eski kalemde kalır. Keşfin para birimi değişmişse ve onaylı dönem ya da elle girilmiş tutar varsa yeniden dondurulmaz. Hiçbir kalem fiyatlanamıyorsa (ör. kur silinmiş) sözleşme değiştirilmez; fiyatsız kaldığı için sözleşmeye girmeyecek kalemler onay sorusunda adlarıyla yazılır. Elle eklenen kalemler kalır. Ölçümü olup yeni keşifte bulunmayan kalemler miktar 0 ile tutulur, geçmiş hak edişler bozulmaz.
- **Elle kalem**: ek keşif ya da yeni birim fiyat için poz, tanım, birim, miktar ve fiyat girilir. Poz birimi km ya da 100 m ise metraj birimi m, çarpan poz birimine göredir (km: 0,001).
- **Düzeltme kimliği korur.** Bozuk kayıt açılışta onarılır (`normalizeProgress`): dönem, ölçüm satırı, sözleşme kalemi, şablon ve künye nesnelerini **yerinde** düzeltir (`keepIdentity`). Sekmedeki düğmelerin tuttuğu nesneler, araya giren başka bir okuma (XLSX/PDF/CSV, RAPOR, `.vform`, seçimsiz HAKEDISOLC) sonrasında da projeye yazar.

### Dönem ve miktar bağıntıları
Kalem *i*, dönem *n* için:

```
Q_kum(n) = kum_n[i]                       (dönemde doğrudan girildiyse)
         = Q_kum(n−1) + Σ satır_n[i]        (aksi halde; satırlar o dönemde yapılan ARTIŞTIR)
Q_bu(n)  = Q_kum(n) − Q_kum(n−1),  Q_kum(0) = 0
T_kum(n) = round₂(Q_kum(n) × P_i),  T_önc(n) = T_kum(n−1),  T_bu(n) = T_kum(n) − T_önc(n)
A_n      = Σ_i T_bu(n)                    (sözleşme fiyatlarıyla bu dönem yapılan iş)
```

Birim fiyatlı işte hak ediş tutarı Σ(poz miktarı × sözleşme birim fiyatı) bağıntısıyla bulunur. Bu dönem = kümülatif(n) − kümülatif(n−1) yazımı, iş tamamlandığında bu dönem toplamlarının dönemler boyunca sözleşme bedeline kuruşu kuruşuna eşit olmasını sağlar. Yuvarlama kuruşa yapılır; yarım değer sıfırdan uzağa yuvarlanır (Excel `ROUND` ile aynı).

**Onaydan sonra değişen birim fiyat.** Birim fiyat bir onaydan sonra değişirse (yeniden dondurma, yeni fiyat) önceden onaylanan işin farkı `R = round₂(Q_kum(n−1) × P_yeni) − T_kum(n−1)` sonraki hak edişe girer.
R, A tutarının içindedir; sekmede, PDF, Word, XLSX ve CSV'deki icmalde A'nın altında ayrı satırda gösterilir ("bunun birim fiyat değişikliğinden gelen kısmı") ve toplama ikinci kez eklenmez.
Sözleşmeniz eski miktarın onay fiyatında kalmasını istiyorsa Sözleşme görünümünde **Birim fiyat değişirse onaylı işler onay fiyatında kalsın** kutusunu işaretleyin. O zaman
`T_kum(n) = T_kum(n−1) + round₂(Q_bu(n) × P_yeni)` olur (eksilen miktar onaylı tutarıyla orantılı düşülür), hak edişe yazılmayan fark uyarıda tutarıyla belirtilir. Seçim yalnız onaylanmamış dönemleri etkiler.
Hangi yöntemin geçerli olduğu sözleşmeye bağlıdır; program varsayılan olarak farkı sonraki hak edişe alır.

**Ataşman (ölçüm) satırları.** Satırın açıklaması, ölçü ifadesi ve kaynağı vardır:
- **İfade**: `2 x 4,20 x 3`, `(10+2,5)*2`, `1.250,50`, `1 250,50` (Excel'in boşluklu binliği; `1 2` hatadır), `3 x -2`. Rakamlar arasındaki virgül ondalık sayılır. Nokta, ardından ondalık virgül geliyorsa (`1.250,50`) ya da iki ve daha çok üçlü grupta (`1.250.000`) binlik ayracıdır; tek grup (`1.250`) belirsizdir ve ondalık nokta sayılır. `x` / `×` çarpmadır; ardından eksi işaretli sayı gelebilir. İşlev bağımsız değişkenleri `;` ile ayrılır (`max(1;2)`). <!-- geliştirici -->Değerlendirmeyi `params.js` güvenli ayrıştırıcısı yapar; `eval` kullanılmaz.<!-- /geliştirici -->
- **Seçimden** (`HAKEDISOLC`): seçili nesnelerin uzunluğu (LINE, ARC, (LW)POLYLINE), adedi (MINSERT sütun × satır) ya da kapalı alanı ölçülür. Ölçü INSUNITS ile metreye çevrilir. Nesnelerin UID'leri satırda saklanır ve **↻** ile yeniden ölçülebilir. Silinmiş nesneler bildirilir.
- **Katmandan**: katman adı (joker `*`, `?`; virgülle birden çok) eşleşen model uzayı nesneleri ölçülür. Sonuç **kümülatif** olarak girilir. Örnek: "yapılan kablo" `E-YAPILDI-*` katmanlarında çiziliyorsa.
- **Metrajdan**: kalemin güncel MALIYET metraj miktarı, güncel satırın kendi birimi sözleşme birimine çevrilerek kümülatif olarak alınır (metrajda 1 km, sözleşmede m: 1000 m). Çevrilemeyen birimde (adet ↔ m) miktar yazılmaz, neden bildirilir. Bu, çizimin "yapıldığı gibi" (as-built) tutulduğu varsayımıdır.

**Uyarılar.** Negatif bu dönem miktarı (önceki kümülatiften az ölçüm), negatif kümülatif, sözleşme miktarı aşımı (yüzdesiyle; iş artışı onayı gerekir), sözleşme miktarı 0 iken ölçüm, tarih sırası hatası, ifade hatası, sözleşmede olmayan kaleme bağlı satır, onaydan sonra değişen birim fiyat (önceki işin fiyat farkı bu döneme girer; tutarı yazılır). Kümülatif girilen kalemde satırlar varsa yok sayıldıkları da bildirilir.

**Eksik girdi.** Fiyat farkı açıkken dönem endeksi, B katsayısı, KDV oranı ya da kesinti oranı girilmemişse ödenecek tutarın yanında "KESİN DEĞİL, eksik girdi var" yazar; hesaplanamayan fiyat farkı 0,00 değil "—" görünür. Pencere, PDF, Word, Excel ve CSV aynı notu taşır, onaylanan dönemde de kalır.

**Seçimden / katmandan ölçümün birimi.** Ölçülen değer (uzunluk m, alan m², adet) poz birimine şöyle çevrilir: ölçüm birimi kalemin metraj birimiyse `q × k`; değilse ve birimler dönüşebiliyorsa `q × unitFactor(ölçüm birimi, poz birimi)` (ör. 100 m → 0,1 km). Birimi tanınmayan kalemde (nokta, set) adet olduğu gibi yazılır. Uymayan ölçüde (kg kaleme uzunluk) ölçüm eklenmez, neden yazılır (`periods.js measureFits`, `measureToPoz`).

**Onaylı dönem bir belgedir.** Onaylı dönemin penceresinde, PDF, Word, Excel ve CSV çıktısında yazılan her bilgi onay kaydından gelir: tutarların yanında sözleşme sayfası (kalemler, miktar, fiyat, bedel, ad), proje ve taraflar, uyarılar, B katsayısı ve fiyat farkı yöntemi, kesinti oranı ve tabanı, kurgusal şablon uyarısı, onay tarihi ve metraj karşılaştırması. Onaydan sonra yapılan değişiklik bunları etkilemez. Onaydan sonra eklenen bir kalem daha önceki açık bir dönemde ölçülürse onaylı kümülatife girmez, sonraki dönemde ödenir. 0.9.0-rc.8 öncesinde onaylanmış dönemde saklanmamış bilginin yerine güncel değer yazılmaz; "eski bir sürümde onaylanmış" uyarısı verilir, tutarlar aynı kalır. Bu bilgileri belgeye almak için onayı kaldırıp yeniden onaylamak gerekir; o zaman tutarlar güncel girdilerle yeniden hesaplanır, önce karşılaştırın.

**Onaylı dönem.** "Onaylı" işaretlenince dönemin girdileri kilitlenir ve o anki hesap **anlık görüntü** olarak saklanır (`snap`: kalem başına önceki/kümülatif miktar ve tutar ile onay anındaki poz, tanım, birim, sözleşme miktarı ve birim fiyat; sözleşme bedeli ve para birimi; icmalin Kümülatif / Önceki / Bu dönem satırları, kesintiler, Pn, KDV %). Bundan sonra şablondaki KDV %, kesinti oranı, B, endeks terimleri değişse, keşif yeniden dondurulsa (yeni fiyat) ya da önceki taslak bir dönem düzenlense bile onaylı dönemin tutarları değişmez; sonraki dönemin "Önceki" miktar ve tutarları onaylı kümülatiften başlar:

```
onaylı n:  Q, T, icmal(n) = anlık görüntü
n+1:       Q_önc(n+1) = Q_kum,onaylı(n),  T_önc(n+1) = T_kum,onaylı(n),  icmal_önc(n+1) = icmal_kum,onaylı(n)
```

Böylece dönem ortasında değişen bir oran (ör. KDV) yalnız onaylanmamış dönemlere uygulanır. Onaydan sonra önceki dönemler değişmişse onaylı dönemde uyarı verilir. Şablondan silinen kesinti önceki dönemlerde kesilmişse sonraki icmalde "bu dönem 0" satırıyla kalır. Onayı kaldırmak anlık görüntüyü siler; dönem yeniden güncel girdilerle hesaplanır. Anlık görüntüsü olmayan eski kilitli dönemler ilk hesapta dondurulur. XLSX'te onaylı dönemin tutarları güncel fiyat/oranla formülden üretilemiyorsa hücreye değer yazılır (Dönemler sayfasında onaylı kümülatif, dönem sayfasının toplamına bağlanır); birim fiyatı saklanmamış eski onaylarda güncel fiyat onaylı tutarı vermiyorsa fiyat "—" yazılır; para birimi sonradan değişmişse sonraki dönemde uyarı verilir; kesinti ve fiyat farkı satırları "onaylı" değer olarak gösterilir.

### Fiyat farkı, KDV, kesintiler ve icmal (kullanıcı şablonu)

```
Pn   = Σ_k a_k · I_n,k / I_0,k     (Σ a_k = 1 beklenir; değilse uyarı ve "KESİN DEĞİL") — ya da dönemde Pn doğrudan
F_n  = round₂(A_n · B · (Pn − 1))  — ya da dönemde F tutarı elle
T_n  = A_n + F_n
V_n  = round₂(T_n · v / 100)       (v: şablonda ya da dönemde KDV %)
G_n  = T_n + V_n                   (tahakkuk)
D_nj = round₂(taban_j · r_j / 100) (taban: A, A + F, KDV ya da tahakkuk) — ya da dönemde elle tutar
Ö_n  = G_n − Σ_j D_nj              (ödenecek)
```

Fiyat farkı ya da orana bağlı bir kesinti dönemde elle girildiyse satır adında "elle girildi" / "elle (dönem)" yazar; bu durumda Pn gösterilmez. Dönem endeksi terimin kendisine bağlıdır: terimin kodu değişse de değer kalır, silinen terimin değeri aynı kodla eklenen yeni terime ya da yüklenen başka bir şablona geçmez.

Fiyat farkı bağıntısı ve B katsayısı şablon motorudur. Formül ve katsayılar güncel "Fiyat Farkı Esasları" metninden kullanıcı tarafından doğrulanmalıdır. Testler mevzuat örneğini değil, yalnız şablon motorunun aritmetiğini kullanıcı katsayılarıyla doğrular. İcmalde her satırın üç sütunu vardır: **Kümülatif = Σ_{k≤n} bu dönem_k**, **Önceki = Kümülatif(n−1)** ve **Bu dönem**.

Şablon JSON olarak kaydedilip yüklenebilir. *Kurgusal örnek şablon* biçimi denemek içindir. Adları "Örnek kesinti … — KURGUSAL", endeksleri "Örnek endeks L/M (kurgusal)" şeklindedir. Etkinken sekmede, XLSX'te ve PDF'te uyarı gösterilir.

## Revizyon metraj farkı

İki taraf da aynı metraj kurallarıyla (`boqcost.js costQuantities`, güncel MALIYET ayarları) üretilir ve kalem anahtarıyla eşlenir:

```
Δq = q_yeni − q_eski,   Δ% = Δq / q_eski · 100
p  = sözleşme kalemi P × k × (1 + fire/100)  >  güncel maliyet satırının etkin fiyatı (T / q)   (metraj birimi başına)
T  = round₂(q · p),     ΔT = T_yeni − T_eski
keşif artışı % = ΣΔT / ΣT_eski · 100   (değişmeyen kalemler de tabana girer; fiyatsız kalemler sayılır, tutara girmez)
```

Kaynaklar:
- **Sözleşme ↔ güncel**: dondurulmuş keşif net metraja geri çevrilir (`q_poz / k / (1 + fire/100)`) ve güncel çizimle karşılaştırılır. Dondurmada fiyatsız / hariç olduğu için sözleşmeye girmeyen satırlar o anki net metrajlarıyla (`contract.baseline`) tabana eklenir; değişmemişlerse "Aynı" görünür, sonradan fiyatlansalar da keşif artışını şişirmez. (Bu kayıt olmadan dondurulmuş eski sözleşmelerde bu satırlar "Eklendi" görünür; keşif yeniden dondurulunca düzelir.) Sözleşmede olmayan kalemin MALIYET fiyatı sözleşmenin para birimine MALIYET kurlarıyla çevrilir; kur yoksa kalem fiyatsız sayılır ve bildirilir.
- **Sürüm ↔ güncel**: adlandırılmış sürüm (sürüm deposu; KARSILASTIR ile aynı) okunur. <!-- geliştirici -->Pano projesi ve çizim `compare.js docFromNative / panelsOfNative` ile kurulur.<!-- /geliştirici --> Keşif kuralları güncel ayarlardan, elle eklenen kalemler (miktar oldukları için) eski revizyondan okunur.
- **.vcad ↔ güncel**: eski revizyonun VoltCAD proje dosyası.

Son fark projede (`lastDiff`) saklanır. Taslak dönemin XLSX, PDF ve Word çıktısına karşılaştırma tarihiyle "Metraj farkı" olarak eklenir; metraj o tarihten sonra değiştiyse güncel olmadığı yazılır. Onaylı dönemin çıktısına yalnız onay anında saklanan karşılaştırma girer. Ayrıca CSV olarak kaydedilebilir.

## Belge çıktıları

CSV, PDF, Word ve XLSX'te proje, sözleşme no, taraflar ve dönemin durumu (taslak / onaylı, onay tarihi) yazar. PDF, Word ve XLSX'te birim fiyatlar dört ondalığa kadar, tutarlar iki ondalıkla gösterilir. PDF ve Word'de tüm farklı uyarılar listelenir. Dönem özeti Excel'de gerçek tarih hücreleri kullanır. Gün, ay ve yılın sırası belge diline bağlıdır.

## Formüllü XLSX

<!-- geliştirici -->`src/xlsx.js` yalnız değer yazar. `src/progress/xlsxf.js` aynı SpreadsheetML paketini (ECMA-376) yazar, ama hücreye **formülü (`<f>`) ve hesaplanmış değeri (`<v>`) birlikte** koyar.<!-- /geliştirici --> Çalışma kitabı "açılışta yeniden hesapla" işaretlidir. Formülleri yorumlamayan okuyucular (ör. VoltCAD'in kendi `readXlsx`'i) önbellek değerini görür. Formüller dosya içi dilde yazılır (İngilizce işlev adı, `,` ayırıcı); Excel Türkçe arayüzde `TOPLA` / `YUVARLA` diye gösterir.

Sayfalar ve formül zinciri:

| Sayfa | İçerik | Formüller |
|---|---|---|
| Sözleşme | poz, tanım, birim, miktar, birim fiyat | `Tutar = ROUND(miktar*fiyat,2)`, `SUM` |
| Hak ediş n (her dönem) | sözleşme miktarı, önceki / bu dönem / kümülatif miktar ve tutarlar, gerçekleşme % | önceki = `'Hak ediş n−1'!I…`, bu dönem = `I−G`, önceki tutar = `'Hak ediş n−1'!K…` (ilk dönemde `ROUND(G*F,2)`), `ROUND(I*F,2)`, `K−J`, `I/E`, `SUM` |
| Ataşman n (seçili dönem) | ölçüm satırları, doğrudan kümülatifler; miktara girmeyen satırın Durum hücresinde nedeni | sayısal ifade formül olarak (`=2*12.5`) |
| Fiyat farkı n | A, B, terimler (a, I0, In) | `a*In/I0`, `Pn = ROUND(SUM(…),6)`, `F = ROUND(A*B*(Pn-1),2)` |
| İcmal n | Kümülatif / Önceki / Bu dönem | A ← hak ediş toplamları; `KDV = ROUND(T*v/100,2)`; kesinti `ROUND(taban*r/100,2)`; ödenecek = tahakkuk − kesintiler |
| Dönemler | dönem başına iş, fiyat farkı, KDV, tahakkuk, kesinti, ödenecek | kümülatif iş zinciri, gerçekleşme %, `SUM` |
| Metraj farkı | son metraj farkı (varsa) | `Δ = yeni − eski`, `ROUND(q*p,2)`, artış % |
| Notlar | kabuller ve sınırlar | — |

`checkFormulas()` yazılan formüllerin kullanılan alt kümesini (+ − × ÷, hücre / aralık / başka sayfa başvurusu, `SUM`, `ROUND`, `SUMPRODUCT`, `ABS`, `MIN`, `MAX`) yeniden hesaplar ve önbellek değerleriyle karşılaştırır. Testler her çalışma kitabında bu denetimi uygular.

## Kabuller ve sınırlar
- Çizimden ölçüm yalnız model uzayının üst düzey nesnelerini ve seçili nesneleri kapsar. Blok içi çizgilerin uzunluğu ölçülmez; blok sayımı için "adet" ölçümü ya da "Metrajdan" kullanılır.
- Sürüm farkı DWG/DXF dosyasıyla değil, adlandırılmış sürüm ya da `.vcad` dosyasıyla alınır. DWG/DXF revizyonu önce VoltCAD'de açılıp `.vcad` olarak kaydedilmelidir.
- Fiyat farkı tek B katsayısı ve tek ağırlık kümesiyle hesaplanır. Kalem grubuna göre farklı katsayı gerekiyorsa F dönemde elle girilir.
- Para birimi sözleşme para birimidir. Dondurmadan sonraki kur değişimi hesaba katılmaz (sözleşme fiyatı sabittir).
- Kesin hesap, iş artışı onayı ve mevzuat yorumu modülün dışındadır.
- VoltCAD birim fiyat dağıtmaz (MALIYET politikası korunur). Örnek fiyat listesi ve örnek şablon kurgusaldır (`ORN-` pozları, `XTS` para birimi, "KURGUSAL" etiketi).
