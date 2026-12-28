# Çapraz kontrol: projenin parçaları birbirini tutuyor mu

Tarih: 2026-12-28. Durum: hesap çekirdeği, penceresi (CAPRAZKONTROL, deneme) ve sınamaları var; gerçek çizimle denenmedi. Kullanım: `docs/features/capraz-kontrol.md`. rc.10 "Canlı Proje" özelliğinin ilk adımıdır.

Bitmiş bir projede aynı bilgi birkaç yerde yazar: planda, pano cetvelinde, tek hat şemasında, kolon şemasında ve PANO verisinde. Bu modül bu yerleri okur, yan yana koyar ve birbirini tutmayanları söyler. Yapay zekâ ve ağ kullanmaz, çizimi değiştirmez. Çizim başka bir programdan geldiyse ve içinde yalnız çizgi, blok ve yazı varsa da çalışır.

## 1. Bugün ne karşılaştırılıyor

| Karşılaştırma | Nerede |
|---|---|
| Sembollerin gücü ve hat uzunluğu ↔ PANO verisi | `syncPanel`, `unsyncedCircuits`, TESISATDENETIM |
| Hat etiketindeki kablo ↔ PANO verisi | `routelabel.js` (`labelDrift`) |
| Yerleştirilmiş tek hat, cetvel ve ön görünüşün eskimesi | `panelmark.js`, `ext/placed.js`: verinin özeti değişince "eski" der, **neyin** değiştiğini söylemez |
| Kablo adı ↔ kablonun hesap alanları | `cableConflicts` |
| Çizimin iki sürümü | KARSILASTIR (`compare.js`) |
| Dosya eksikleri, EDAŞ ön kontrolü | ONKONTROL (`precheck`) |
| Verinin yönetmeliğe uygunluğu (koruma, KAK, gerilim düşümü…) | `src/rules/*` |

Bunların hepsi VoltCAD'in kendi verisine dayanır.

**Karşılaştırılmayanlar:**

- cetvelde ve tek hatta **yazan** değerler; birbiriyle, planla ve PANO verisiyle
- yerleştirildikten sonra elle değiştirilen yazı (özet veriden çıktığı için bunu görmez)
- priz ve armatür adedi
- belgeler arasında koruma, KAK, faz, ana şalter, besleme hattı ve pano adı
- satırların toplamı ile yazılan toplam güç
- başka programdan gelen çizimlerin tamamı

## 2. Kontrol eden mühendis elle neye bakar

Bu liste genel mühendislik uygulamasına göre yazıldı; bir büroyla görüşülerek doğrulanmadı.

1. Cetveldeki her linye tek hatta ve planda var mı; planda olup cetvelde olmayan var mı.
2. Koruma akımı ve eğrisi, kablo tipi ve kesiti, KAK iki belgede aynı mı.
3. Plandaki priz ve armatür adedi cetveldeki adedi tutuyor mu.
4. Satırların gücü toplanınca yazan toplam çıkıyor mu; talep gücü iki belgede aynı mı.
5. Alt panonun gücü ve besleme kablosu, üst panonun çıkışında yazanla aynı mı.
6. Ana şalter, pano adı ve beslendiği pano her yerde aynı mı.
7. Faz dağılımı cetvelde ve tek hatta aynı mı.

Modül bu yedi maddenin hepsine bakar. Değerin **doğru** olup olmadığına bakmaz; o iş `src/rules/*` ve hesap modüllerinindir.

## 3. Arayüz

```js
import { crossCheck, readDocuments } from './src/crosscheck/index.js';
const r = crossCheck(doc, { panels, source }); // panels, source: PANO verisi, isteğe bağlı
```

| Alan | İçerik |
|---|---|
| `text` | sonuç cümlesi |
| `summary` | `{compared, same, conflicts, unknown, reasons, unread}` |
| `conflicts`, `unknown`, `items` | önem sırasında maddeler |
| `documents` | ne okundu: tür, pano adı, yer, satır sayısı, okunamayan satır sayısı, `status` (`ok` / `part`) ve `why` |
| `unread` | başlığı görülüp içi okunamayan belgeler, cümlesiyle |
| `orphans` | linyesi olmayan semboller |

Madde: `{field, board, circuit, outcome, conf, severity, values, message}`. Her değer: `{source, v, text, ids, conf}`; `text` çizimde bulunan yazı, `ids` çizim nesneleridir.

- **Sonuç** (`outcome`): `same` aynı, `conflict` çelişki, `unknown` karşılaştırılamadı.
- **Güven** (`conf`): `certain` kesin, `probable` olası, `unreadable` okunamadı. Okunamayan değer çelişki sayılmaz. Olası değerden çıkan çelişkinin cümlesinde "Olası" yazar.
- **Önem** (`severity`): 1 koruma, kesit, KAK, ana şalter, eksik linye veya pano; 2 güç, faz, eğri, toplam, adlar; 3 kablo tipi, adet, uzunluk.

Örnek cümleler:

> DP-1, linye 4: kablo kesiti birbirini tutmuyor: pano cetvelinde 3x4 mm², tek hat şemasında 3x16 mm².
>
> DP-1, linye 3: şurada var: tek hat şeması; şurada yok: pano cetveli.

"Çelişki yok" yalnız sayılarla söylenir: "Çelişki yok: 152 madde karşılaştırıldı, 9 madde karşılaştırılamadı." Hiç ortak bilgi yoksa "Çelişki yok" denmez.

### Dosyalar

| Dosya | İş |
|---|---|
| `values.js` | yazıdan değer: güç, koruma, KAK, kablo, faz, uzunluk, pano adı, linye numarası |
| `words.js` | başlık ve özet sözcükleri: Türkçe, İngilizce ve çizimin çıktı dili |
| `flatten.js` | bloklar açılır, yazılar ve çizgiler düz listeye gelir |
| `schedule.js` | cetvel: TABLE, çizgili ve çizgisiz yazılar, birleşik hücre, iki satırlı başlık, yan yana cetveller, 90° çevrilmiş cetvel |
| `layouts.js` | alışılmadık cetveller: linyeleri sütunlarda (devrik), bütün satırı tek yazı |
| `evidence.js` | okumanın kanıtı: sütunun birimi, toplam, kesit ile akım; tutmuyorsa değer okunamadı olur, hüküm verilmez |
| `diagram.js` | tek hat ve kolon şeması |
| `plan.js` | linye başına semboller, priz ve armatür sayısı, hat etiketleri, pano etiketleri |
| `project.js` | PANO verisi aynı biçime getirilir |
| `compare.js` | eşleştirme, kurallar, sıralama |
| `read.js` | okuma ve karşılaştırma adımları, elle gösterilen alanlar, belgenin durumu (metin üretmez) |
| `text.js` | sonucun cümleleri, arayüz ve çıktı dilinde |
| `run.js`, `worker.js` | dilimli çalıştırma, işçi, durdurma |
| `report.js` | pencere ve raporun ortak görünümü, PDF, CSV |

## 4. Eşitlik ve yuvarlama kuralları

| Alan | Kural |
|---|---|
| Güç, toplam, talep | Fark, daha kaba yazılan sayının son basamağının yarısını aşmazsa aynı. Tam sayılarda pay değerin %3'ünü de aşamaz: 2 kW ile 1,8 kW çelişkidir. W, kW ve MW okunur. VA ve kVA görünür güçtür, kW ile karşılaştırılmaz: okunamadı sayılır |
| Satırların toplamı | Pay, satırların yuvarlama paylarının toplamıdır (satır başına en çok 0,05 kW). Motor verimi yüzünden akım ve cos φ'den bulunan güç de kabul edilir |
| Uzunluk | Son basamağın yarısı, en çok 0,5 m |
| Koruma, ana şalter, adet | Tam eşit. C16, 1x16A C ve C 16A aynıdır |
| Kesit | Kesit ve iki tarafta da yazıyorsa damar sayısı eşit. 3x2,5 ile 3G2.5 aynıdır |
| Kablo tipi | Kod aynıysa aynı. NYY ile YVV gibi standart karşılıklara ne aynı ne çelişki denir: karşılaştırılamadı |
| KAK | Kaçak akım ve iki tarafta da yazıyorsa tip. Şemada hiç KAK yazmıyorsa "KAK yok" sonucu çıkarılmaz |
| Faz | R/S/T ile L1/L2/L3 aynı. "1F" ile "L2" karşılaştırılamaz |
| Pano adı, linye | DP-1 = DP1, L-01 = L1. DP-11 ile DP-1-1 farklıdır |
| İki değerli koruma | "3x40/25 A": 40 gövde, 25 ayardır. Karşıda yalnız 3x40 yazıyorsa karşılaştırılamadı |
| Harf ve sayı | "C16" şalterdir. "K-105" gibi standart olmayan, birimsiz sayı koddur: okunamadı |
| Kaymış numara | En az 3 linyede ve %75'inde değerler komşu linyeninkiyse çelişki değil, "numaralar kaymış olabilir" |
| Bütün sütunda aynı tür fark, aynı numaranın iki kez yazılması, yarısı okunan belge | Çelişki değil, nedeniyle karşılaştırılamadı |
| Devam parçası, numara boşluğu | Başlığında DEVAMI, CONT. gibi bir söz olan ya da numaralarında boşluk bulunan cetvelin toplamı satırlarıyla karşılaştırılmaz |

Bir çelişkiden doğan ikinci fark ayrıca sayılmaz: bir satırın gücü çelişkiliyse, satırların toplamı "çelişki giderilince yeniden bakılmalı" olarak kalır.

## 5. Ölçüm

Yöntem: proje kurulur, değişmemiş halinde çelişki çıkmamalıdır. Sonra tek yerde tek değer değiştirilir; **yalnız** o çelişki bulunmalıdır. "Yanlış alarm", değişmemiş projede çıkan veya değişiklikle ilgisi olmayan çelişkidir. Sayılar kodun son halinde ölçüldü.

| Ölçüm | Proje | Değişiklik | Bulunan | Yanlış alarm |
|---|---|---|---|---|
| Programın kendi çizimleri, DXF'e yazılıp VoltCAD verisi olmadan geri okundu (7 tohum) | 112 | 6158 | 6143 (%99,8) | 0 |
| Elle kurulan yabancı biçimler: 7 cetvel × 4 şema düzeni (5 tohum) | 840 | 5900 | 5900 | 0 |

Kaçan 15 değişikliğin tamamı yuvarlama payı içindeki güç değişikliğidir (0,09 → 0,1 kW; 0,2 → 0,22 kW). Bunlar bilerek aynı sayılır.

**%100, bilinmeyen çizimler için kanıt değildir.** Okuyucular bu yedi düzene bakılarak düzeltildi. Daha gerçekçi ölçü şudur: önceden hiç denenmemiş altı düzen verildi ve **ilk denemede yalnız ikisi doğru okundu**.

| Yeni düzen | İlk deneme | Düzeltmeden sonra |
|---|---|---|
| Numara "DP-1/1", MTEXT | doğru | doğru |
| İki satırlı açıklama | doğru | doğru |
| Numara "L-1", güç W | 7 yanlış çelişki | doğru |
| Kutup, akım, eğri ve damar ayrı sütunlarda | okunamadı | doğru, ayrı yazılan koruma akımı dışında |
| Linyeler sütunlarda (devrik) | hayalet pano | okunur (kör ölçümden sonra) |
| Bütün satır tek yazı | okunamadı | okunur (kör ölçümden sonra) |

Gerçek müşteri çizimiyle hiç denenmedi. Alandaki isabet oranı bilinmiyor.

### Kör ölçüm (bağımsız denetim, 2026-12-28)

Düzenler okuyucuların kodu görülmeden, uygulama bilgisiyle yazıldı: `tests/rc10-capraz-kor1.test.js` (26 cetvel, 14 tek hat). Ölçü aleti (`tests/rc10-capraz-ortak.test.js`) okunan her değeri düzenin çizdiği değerle karşılaştırır; ayrıca aynı değerli bir karşı belgeyle yanlış çelişki, bütün değerleri değiştirilmiş bir karşı belgeyle yanlış "aynı" sayar.

- **doğru:** satırların en az %90'ı ve değerlerin en az %80'i okundu, hiçbir şey yanlış okunmadı
- **YANLIŞ:** tek bir yanlış değer, çizimde olmayan satır veya pano, yanlış çelişki ya da yanlış "aynı" yeter

**İlk çalıştırma, onarımdan önce (91383499):** 40 düzenden 14 doğru, 1 kısmen, 16 okunamadı (10'u haber verilmeden), **9 yanlış**; 35 yanlış çelişki, 0 yanlış "aynı".

| Tür | Düzen | Sonuç | Satır | Doğru | Okunmadı | Yanlış + hayalet | Yanlış çelişki |
|---|---|---|---|---|---|---|---|
| cetvel | edas-iki-satir-RST | doğru | 10/10 | 51 | 1 | 0 + 0 | 0 |
| cetvel | cizgisiz-kayik-birim-ayri | doğru | 9/9 | 54 | 0 | 0 + 0 | 0 |
| cetvel | satir-tek-yazi | okunamadı | 0/8 | 0 | 40 | 0 + 0 | 0 |
| cetvel | tek-mtext-sekmeli | okunamadı | 0/8 | 0 | 40 | 0 + 0 | 0 |
| cetvel | mtext-bicim-kodlu | YANLIŞ | 0/9 | 0 | 63 | 0 + 9 | 1 |
| cetvel | devrik-cizgili | okunamadı | 0/9 | 0 | 54 | 0 + 0 | 0 |
| cetvel | devrik-cizgisiz | okunamadı | 0/8 | 0 | 48 | 0 + 0 | 0 |
| cetvel | sanayi-govde-ayar | YANLIŞ | 0/7 | 0 | 35 | 0 + 7 | 1 |
| cetvel | kesme-gucu-birlesik | doğru | 9/9 | 54 | 0 | 0 + 0 | 0 |
| cetvel | kva-yedek-toplam | doğru | 10/10 | 37 | 0 | 0 + 0 | 0 |
| cetvel | almanca-stromkreisliste | okunamadı | 0/9 | 0 | 63 | 0 + 0 | 0 |
| cetvel | fransizca-tableau | okunamadı | 0/8 | 0 | 48 | 0 + 0 | 0 |
| cetvel | abd-panelboard | YANLIŞ | 12/12 | 0 | 13 | 0 + 0 | 12 |
| cetvel | ingiliz-yol-faz | okunamadı | 0/9 | 0 | 46 | 0 + 0 | 0 |
| cetvel | dort-pano-bir-pafta | doğru | 26/26 | 119 | 11 | 0 + 0 | 0 |
| cetvel | donuk-90-mm | doğru | 9/9 | 45 | 0 | 0 + 0 | 0 |
| cetvel | donuk-270-metre | okunamadı | 0/8 | 0 | 32 | 0 + 0 | 0 |
| cetvel | oznitelikli-blok | doğru | 9/9 | 45 | 0 | 0 + 0 | 0 |
| cetvel | iki-sutuna-bolunmus | YANLIŞ | 8/16 | 40 | 40 | 0 + 0 | 8 |
| cetvel | lejant-antet-yaninda | doğru | 9/9 | 45 | 0 | 0 + 0 | 0 |
| cetvel | baslik-altta | okunamadı | 0/7 | 0 | 35 | 0 + 0 | 0 |
| cetvel | hucrede-iki-satir | doğru | 7/7 | 35 | 0 | 0 + 0 | 0 |
| cetvel | tek-damar-yazilisi | okunamadı | 0/9 | 0 | 36 | 0 + 0 | 0 |
| cetvel | gruplu-ara-toplam | YANLIŞ | 9/9 | 45 | 0 | 1 + 0 | 1 |
| cetvel | hesap-cetveli-akimli | doğru | 9/9 | 45 | 0 | 0 + 0 | 0 |
| cetvel | iec-faz-akimi | okunamadı | 0/9 | 0 | 45 | 0 + 0 | 0 |
| şema | altinda-serit | okunamadı | 0/8 | 0 | 49 | 0 + 0 | 0 |
| şema | cikis-basina-mtext | YANLIŞ | 0/7 | 0 | 36 | 0 + 7 | 0 |
| şema | kak-gruplu | YANLIŞ | 9/9 | 49 | 0 | 6 + 0 | 6 |
| şema | saga-lejant-antet | doğru | 8/8 | 49 | 0 | 0 + 0 | 0 |
| şema | iki-yana | YANLIŞ | 5/10 | 25 | 25 | 1 + 0 | 6 |
| şema | donuk-90 | okunamadı | 0/8 | 0 | 41 | 0 + 0 | 0 |
| şema | almanca-verteilerplan | YANLIŞ | 0/8 | 0 | 41 | 0 + 8 | 0 |
| şema | metre-salter-blok | okunamadı | 0/7 | 1 | 35 | 0 + 0 | 0 |
| şema | cikis-blok | doğru | 8/8 | 41 | 0 | 0 + 0 | 0 |
| şema | iki-pano-cerceve | okunamadı | 0/13 | 0 | 67 | 0 + 0 | 0 |
| şema | basliksiz-ad-kutuda | doğru | 7/7 | 36 | 0 | 0 + 0 | 0 |
| şema | daire-no-govde-ayar | okunamadı | 0/6 | 0 | 24 | 0 + 0 | 0 |
| şema | birim-ayri | kısmen | 7/7 | 28 | 8 | 0 + 0 | 0 |
| şema | ana-ve-ups-bara | doğru | 10/10 | 52 | 0 | 0 + 0 | 0 |

**İkinci kör takım, ilk çalıştırma.** Okuyucular birinci takıma göre onarıldıktan sonra başka türden 18 düzen yazıldı (`tests/rc10-capraz-kor2.test.js`: 10 cetvel, 8 tek hat) ve bir kez çalıştırıldı. **Bilinmeyen çizimde beklenecek nitelik budur:** 18 düzenden 8 doğru, 4 kısmen, 3 okunamadı (2'si haber verilmeden), **3 yanlış**. Değerler: 448 doğru, 280 okunmadı, 1 yanlış; 19 hayalet satır (ikisi de pano adı yanlış okunan cetvel), 2 yanlış çelişki, 0 yanlış "aynı". Bu takımı okuyucuları onaran kişi yazdı; bağımsız bir göz daha düşük bir sayı bulabilir.

| Tür | Düzen | Sonuç | Satır | Doğru | Okunmadı | Yanlış + hayalet | Yanlış çelişki |
|---|---|---|---|---|---|---|---|
| cetvel | sutun-basina-mtext | doğru | 9/9 | 45 | 0 | 0 + 0 | 0 |
| cetvel | kisaltma-binlik-nokta | YANLIŞ | 0/11 | 0 | 51 | 0 + 11 | 1 |
| cetvel | devami-parcasi | doğru | 14/14 | 71 | 0 | 0 + 0 | 0 |
| cetvel | ispanyolca-cuadro | okunamadı | 0/8 | 0 | 32 | 0 + 0 | 0 |
| cetvel | uzun-sartname-yazisi | doğru | 8/8 | 48 | 0 | 0 + 0 | 0 |
| cetvel | bas-asagi | doğru | 7/7 | 35 | 0 | 0 + 0 | 0 |
| cetvel | kablo-listesi | YANLIŞ | 0/8 | 0 | 32 | 0 + 8 | 0 |
| cetvel | aciklama-iki-satir-cizgisiz | kısmen | 2/8 | 10 | 30 | 0 + 0 | 0 |
| cetvel | kesit-uc-sutun | kısmen | 8/8 | 16 | 8 | 0 + 0 | 0 |
| cetvel | aralikli-kutular | doğru | 8/8 | 40 | 0 | 0 + 0 | 0 |
| şema | tek-satir-ozet | okunamadı | 0/8 | 1 | 40 | 0 + 0 | 0 |
| şema | sasirtmali-yazi | kısmen | 5/10 | 26 | 25 | 0 + 0 | 0 |
| şema | ingilizce-sld | kısmen | 8/8 | 25 | 16 | 0 + 0 | 0 |
| şema | cift-bara-n-pe | doğru | 7/7 | 36 | 0 | 0 + 0 | 0 |
| şema | motor-termik | YANLIŞ | 6/6 | 19 | 5 | 1 + 0 | 1 |
| şema | kesik-kol-kutup-ayri | doğru | 7/7 | 43 | 0 | 0 + 0 | 0 |
| şema | donuk-270-cm | doğru | 8/8 | 33 | 0 | 0 + 0 | 0 |
| şema | sagda-deger-tablosu | okunamadı | 0/8 | 0 | 41 | 0 + 0 | 0 |

**Onarımdan sonra.** Artık kör değildir, yalnız gerilemeyi yakalar.

| Takım | Çalıştırma | Doğru düzen | Değer: doğru / okunmadı / yanlış | Hayalet satır | Yanlış çelişki |
|---|---|---|---|---|---|
| 1 (40 düzen) | ilk | 14 | 896 / 976 / 8 | 31 | 35 |
| 1 | son | 40 | 1865 / 15 / 0 | 0 | 0 |
| 2 (18 düzen) | ilk | 8 | 448 / 280 / 1 | 19 | 2 |
| 2 | son | 18 | 729 / 0 / 0 | 0 | 0 |

### Hasar ve aşırı ölçüler

**Silinen yazı.** 58 düzenin her birinde 1 ve 5 yazı silindi. Silmek bir değeri başka değere çeviremez; bu yüzden çıkan her "iki değer" çelişkisi yanlıştır. Silinen KAK yazısının "KAK yok" diye okunması bu ölçünün dışındadır. Her tohum aralığı önce hiç görülmeden denendi, bulunan nedenler sonra onarıldı:

| Tohumlar (her biri 6120 deneme) | Karşılaştırılan | Yanlış çelişki, ilk görüşte |
|---|---|---|
| 1001–1060 | 239.351 | 14 (3 çizim) |
| 2001–2060 | 237.692 | 7 (1 çizim) |
| 3001–3060 | 231.963 | 18 (3 çizim) |
| 4001–4060 | 234.604 | 4 (1 çizim) |
| 5001–5060 | 238.264 | 0 |
| 6001–6060 | 237.500 | 1 |

Bu 58 düzen onarımda kullanıldı; sayılar yalnız hasarın yeni olduğunu gösterir, düzenin değil.

**Silme, titretme, kaydırma, üst üste ve yan yana çoğaltma** (tür başına 450 deneme): dokunulmayan linyede çelişki yok, ayrı değerlere "aynı" denmedi. Silme ve kaydırmada dokunulan linyenin kendisinde çelişki çıkabilir.

**Kalabalık çizim, 40.000 nesne** (en iyi ölçüm, yaklaşık 2 kat yavaşlamış makinede): yazı yığını 1,6 s, başlık yığını 1,6 s, aynı yerde yazılar 0,08 s, çizgi ızgarası 0,04 s. Tek tek çalıştırmalarda 1,7–2,3 s görüldü: yüklü makinede 2 saniye aşılabilir. Sınama sınırı makinenin ölçülen yavaşlığıyla çarpar.

**Dil.** Örnek pano projesi 12 yabancı dilin hepsinde çizdirildi. Çıktı dili çizimin diliyle aynıysa dile göre 138–152 madde karşılaştırıldı, çelişki çıkmadı. Program Türkçeyken İngilizce dışındaki bir dilde yazılmış çizim gelirse neredeyse hiçbir şey karşılaştırılamaz (0 ya da 1 madde), ama çelişki de uydurulmaz.

**Hız, olağan çizim.** 40.000 nesne: ilk sürümde 4 pano 68–105 ms, 100 pano 142–213 ms; onarımdan sonra, yüklü makinede 192–212 ms ve 504–527 ms. Sınır 2 saniyeydi.

## 6. Okuyamadıkları ve sınırlar

- Hiç denenmemiş bir düzen: ikinci takımın ilk çalıştırmasında 18 düzenin 10'u tam okunamadı, 3'ü yanlış okundu.
- Başlık sözlüğünde olmayan sözcükler ve kısaltmalar.
- `dort-pano-bir-pafta` düzeninde 11 değer hâlâ okunmuyor; nedeni araştırılmadı.
- Standart akımla aynı sayıyı taşıyan kablo kodu ("K-100") şalter sanılabilir.
- 90°'nin katı olmayan açıyla döndürülmüş pafta.
- Resim, taranmış PDF ve çizgiye dönüştürülmüş yazı.
- Yalnız "Amps" yazan sütun: anma akımı mı yük akımı mı belli değildir, okunmaz.
- Ayar aralığı ("5-7 A"), "…" ile kesilmiş yazılar ve 4800 karakterden uzun yazılar: okunamadı sayılır ya da atlanır.
- Plan tek çizim alanından okunur, en çok linyesi olandan. Öteki paftadaki plan `unread` içinde bildirilir.
- Plandaki hat uzunluğu karşılaştırılmaz; bunu TESISATDENETIM yapar.
- Birbirinin aynı daire panolarının adı bir belgede değişmişse hangisi olduğu bulunamaz.
- Sonuç cümlesi, başlığı görülüp içi okunamayan belgelerin sayısını söyler; başlığı da tanınmayan belge hiç haber verilmez.
- PANO verisinde beslendiği pano yazmıyorsa o madde karşılaştırılmaz.
- İki belgede aynı yanlış yazıyorsa çelişki yoktur; modül bunu göremez.

## 7. Pencere ne göstermeli

Altı madde de pencerede karşılandı (`src/ext/crosscheckui.js`); "biliniyor" işareti gerekçe metni sormaz.

1. En üstte `text`: çelişki sayısı, karşılaştırılan ve karşılaştırılamayan madde sayısı birlikte. Yeşil işaret tek başına gösterilmemeli.
2. "Okunan belgeler" listesi (`documents`): tür, pano, satır sayısı. Kullanıcı eksik okunan belgeyi buradan görür. Yanında `unread` uyarıları.
3. Çelişkiler, önem sırasıyla; olası olanlar ayrı işaretle. Satır seçilince iki kaynağa yakınlaşılmalı (`values[].ids`) ve çizimdeki özgün yazı gösterilmeli (`values[].text`).
4. "Karşılaştırılamadı" bölümü kapalı gelsin, nedene göre toplansın (`summary.reasons`).
5. Kullanıcı bir çelişkiyi gerekçesiyle "biliniyor" diye işaretleyebilsin.
6. Otomatik düzeltme önerilmemeli: hangi belgenin doğru olduğu bilinmez.

Hâlâ yapılması önerilen: izinli birkaç gerçek çizimle deneme ve isabetin orada ölçülmesi.

## 8. Sınamalar

| Dosya | İçerik |
|---|---|
| `tests/rc10-capraz-rastgele.test.js` | programın çizdiği rastgele projeler, DXF gidiş dönüşü, tek değişiklik |
| `tests/rc10-capraz-yabanci.test.js` | 7 cetvel × 4 şema düzeni |
| `tests/rc10-capraz-birim.test.js` | eşit yazılışlar, cümleler, tahmin yapmama, okunamayan düzenler, PANO verisi, 12 dil, hız |
| `tests/rc10-capraz-ortak.test.js` | kör takımların ölçü aleti |
| `tests/rc10-capraz-kor1.test.js`, `kor2` | 40 ve 18 kör düzen |
| `tests/rc10-capraz-kural.test.js` | karşılaştırma kuralları |
| `tests/rc10-capraz-pencere.test.js` | pencere: çalıştırma, işçi, sonuç, elle alan, işaret, eskime, PDF, CSV |
| `tests/rc10-capraz-hasar.test.js` | rastgele hasar, bozuk sayılar, aşırı uzun yazılar, 40.000 nesne |

Ölçümü yinelemek için: `CAPRAZ_TOHUM` tohum, `CAPRAZ_PROJE` proje ya da tur sayısı, `CAPRAZ_DOKUM=1` sayıları ve kaçanları yazdırır.
