# Hak ediş: miktar / dönem motoru, revizyon metraj farkı, formüllü XLSX (2e-14)

Birim fiyatlı işte hak ediş miktarları çizime ve keşfe bağlıdır. Bu birim, keşif/maliyet modülünün (MALIYET) fiyatlandırılmış kalemlerini **sözleşme keşfi** olarak dondurur. Ardından hak ediş dönemlerini (no, tarih), dönemde yapılan miktarları (elle, ifadeyle ya da çizimden ölçerek) ve kümülatif / önceki / bu dönem ayrımını yönetir. Sözleşme birim fiyatıyla tutarları, kullanıcı şablonundaki fiyat farkını, KDV'yi ve kesintileri hesaplar ve icmali üretir. İki çizim sürümü arasındaki metraj farkını tablolar. Sonuçları **formül koruyan XLSX**, PDF ve CSV olarak verir.

- Kod (saf mantık, DOM yok): `src/progress/contract.js` (sözleşme keşfi), `src/progress/periods.js` (dönem, ataşman, ölçüm, kümülatif motor), `src/progress/icmal.js` (fiyat farkı, KDV, kesinti, icmal), `src/progress/revdiff.js` (metraj farkı), `src/progress/xlsxf.js` (formüllü XLSX yazıcı + formül denetleyicisi), `src/progress/workbook.js` (çalışma kitabı), `src/progress/report.js` (PDF), `src/progress/model.js` (proje durumu, CSV).
- Arayüz: `src/ext/progress.js` ("Hak ediş" sekmesi, komutlar, rapor bölümü, `.vform` veri kaynağı).
- Testler: `tests/progress.test.js`.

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
| `PROGRESSCSV` | `HAKEDISCSV` | Seçili dönemin tablosu ve icmali (CSV, Excel Türkçe) |
| `QTYDIFF` | `METRAJFARKI`, `METRAJFARK` | Metraj farkı görünümü |

- "Araçlar ▾": **Hak ediş (dönem / miktar / icmal) — HAKEDIS**.
- "Dışa aktar ▾": **Hak ediş (formüllü XLSX)…**, **Hak ediş (PDF)…**.
- Elektrik hesap raporu (RAPOR): sekmede *Rapora ekle* işaretliyse seçili dönemin icmali bölüm olarak eklenir.
- Rapor motoru (`.vform`): `progress` veri kaynağı, seçili dönemin kalem satırlarını verir (poz, tanım, sözleşme miktarı, önceki, bu dönem, kümülatif, tutarlar).

## Veri modeli (project.ext.progress)

Veri proje kapsamlıdır. `.vcad` dosyasında ve tarayıcı deposunda pano projesiyle birlikte saklanır. DXF'e yazılmaz; hak ediş çizim nesnesi değildir.

```
{ v: 1,
  contract: { name, currency, frozenAt, source, includeWaste,
              items: [{ id, key, no, poz, desc, item, cat, unit, qtyUnit, factor, qty, price, waste, src: 'boq'|'manual', note }] },
  periods:  [{ id, no, date, start, title, locked,
               cum:   { kalemId: kümülatif miktar },        // doğrudan girilen kümülatif (öncelikli)
               lines: [{ id, itemId, desc, expr, value, src: 'manual'|'sel'|'layer'|'boq', uids?, layers?, measure? }],
               esc:   { pn?, idx: { terimKodu: In }, amount? },
               ded:   { kesintiId: tutar },                   // elle kesinti / düzeltme
               vatPct? }],
  template: { vatPct, fictional, esc: { on, B, terms: [{ key, label, weight, base }] },
              deductions: [{ id, label, kind: 'pct'|'manual', base: 'work'|'total'|'vat'|'gross', rate }] },
  cur: seçili dönem kimliği, report, lastDiff: { label, t, d }, meta: { project, contractNo, employer, contractor } }
```

### Sözleşme keşfi
- Yalnız fiyatı çözülmüş MALIYET satırları alınır (durum *tamam* ya da *birim uyumsuz*). Eşlenmemiş, fiyatsız, kuru girilmemiş ve hariç tutulan satırlar alınmaz; sayıları bildirilir.
- Sözleşme birim fiyatı = poz fiyatı × kur (sözleşme para birimine), 4 ondalık. **Fiyat listesi sonradan değişse ya da kaldırılsa da sözleşme fiyatı değişmez.**
- Miktar **poz biriminde** tutulur: `q_poz = q_metraj × k`. Burada `k`, `prices.js unitFactor` ile m ↔ km ↔ 100 m dönüşümüdür. Varsayılan olarak fire dahil miktar alınır; böylece sözleşme bedeli MALIYET ara toplamına eşit olur. "Keşif miktarına fire payı dahil" seçeneği kapatılırsa net metraj alınır. Dondurulan fire yüzdesi kalemde saklanır (`waste`).
- **Yeniden dondurma**: yeni keşifteki kalemler eskileriyle önce kalem anahtarı (`kategori|kalem`), sonra poz üzerinden eşlenir ve eski kimliği alır. Böylece dönem ölçümleri korunur. Elle eklenen kalemler kalır. Ölçümü olup yeni keşifte bulunmayan kalemler miktar 0 ile tutulur, geçmiş hak edişler bozulmaz.
- **Elle kalem**: ek keşif ya da yeni birim fiyat için poz, tanım, birim, miktar ve fiyat girilir.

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

**Ataşman (ölçüm) satırları.** Satırın açıklaması, ölçü ifadesi ve kaynağı vardır:
- **İfade**: `2 x 4,20 x 3`, `(10+2,5)*2`. Rakamlar arasındaki virgül ondalık sayılır. `x` / `×` çarpmadır. İşlev bağımsız değişkenleri `;` ile ayrılır (`max(1;2)`). Değerlendirmeyi `params.js` güvenli ayrıştırıcısı yapar; `eval` kullanılmaz.
- **Seçimden** (`HAKEDISOLC`): seçili nesnelerin uzunluğu (LINE, ARC, (LW)POLYLINE), adedi (MINSERT sütun × satır) ya da kapalı alanı ölçülür. Ölçü INSUNITS ile metreye çevrilir. Nesnelerin UID'leri satırda saklanır ve **↻** ile yeniden ölçülebilir. Silinmiş nesneler bildirilir.
- **Katmandan**: katman adı (joker `*`, `?`; virgülle birden çok) eşleşen model uzayı nesneleri ölçülür. Sonuç **kümülatif** olarak girilir. Örnek: "yapılan kablo" `E-YAPILDI-*` katmanlarında çiziliyorsa.
- **Metrajdan**: kalemin güncel MALIYET metraj miktarı kümülatif olarak alınır. Bu, çizimin "yapıldığı gibi" (as-built) tutulduğu varsayımıdır.

**Uyarılar.** Negatif bu dönem miktarı (önceki kümülatiften az ölçüm), negatif kümülatif, sözleşme miktarı aşımı (yüzdesiyle; iş artışı onayı gerekir), sözleşme miktarı 0 iken ölçüm, tarih sırası hatası, ifade hatası, sözleşmede olmayan kaleme bağlı satır. Kümülatif girilen kalemde satırlar varsa yok sayıldıkları da bildirilir.

**Onaylı dönem.** "Onaylı" işaretli dönemde ölçüm ve girdiler kilitlenir.

### Fiyat farkı, KDV, kesintiler ve icmal (kullanıcı şablonu)

```
Pn   = Σ_k a_k · I_n,k / I_0,k     (Σ a_k = 1 beklenir; değilse uyarı) — ya da dönemde Pn doğrudan
F_n  = round₂(A_n · B · (Pn − 1))  — ya da dönemde F tutarı elle
T_n  = A_n + F_n
V_n  = round₂(T_n · v / 100)       (v: şablonda ya da dönemde KDV %)
G_n  = T_n + V_n                   (tahakkuk)
D_nj = round₂(taban_j · r_j / 100) (taban: A, A + F, KDV ya da tahakkuk) — ya da dönemde elle tutar
Ö_n  = G_n − Σ_j D_nj              (ödenecek)
```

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
- **Sözleşme ↔ güncel**: dondurulmuş keşif net metraja geri çevrilir (`q_poz / k / (1 + fire/100)`) ve güncel çizimle karşılaştırılır.
- **Sürüm ↔ güncel**: adlandırılmış sürüm (sürüm deposu; KARSILASTIR ile aynı) okunur. Pano projesi ve çizim `compare.js docFromNative / panelsOfNative` ile kurulur.
- **.vcad ↔ güncel**: eski revizyonun VoltCAD proje dosyası.

Son fark projede (`lastDiff`) saklanır. XLSX ve PDF çıktısına "Metraj farkı" olarak eklenir; ayrıca CSV olarak kaydedilebilir.

## Formüllü XLSX

`src/xlsx.js` yalnız değer yazar. `src/progress/xlsxf.js` aynı SpreadsheetML paketini (ECMA-376) yazar, ama hücreye **formülü (`<f>`) ve hesaplanmış değeri (`<v>`) birlikte** koyar. Çalışma kitabı "açılışta yeniden hesapla" (`calcPr fullCalcOnLoad`) işaretlidir. Formülleri yorumlamayan okuyucular (ör. VoltCAD'in kendi `readXlsx`'i) önbellek değerini görür. Formüller dosya içi dilde yazılır (İngilizce işlev adı, `,` ayırıcı); Excel Türkçe arayüzde `TOPLA` / `YUVARLA` diye gösterir.

Sayfalar ve formül zinciri:

| Sayfa | İçerik | Formüller |
|---|---|---|
| Sözleşme | poz, tanım, birim, miktar, birim fiyat | `Tutar = ROUND(miktar*fiyat,2)`, `SUM` |
| Hak ediş n (her dönem) | sözleşme miktarı, önceki / bu dönem / kümülatif miktar ve tutarlar, gerçekleşme % | önceki = `'Hak ediş n−1'!I…`, bu dönem = `I−G`, `ROUND(G*F,2)`, `ROUND(I*F,2)`, `K−J`, `I/E`, `SUM` |
| Ataşman n (seçili dönem) | ölçüm satırları, doğrudan kümülatifler | sayısal ifade formül olarak (`=2*12.5`) |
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
