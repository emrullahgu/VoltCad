# Çapraz kontrol: projenin parçaları birbirini tutuyor mu

Tarih: 2026-12-28. Durum: hesap çekirdeği ve sınamaları hazır; pencere ve komut yok. rc.10 "Canlı Proje" özelliğinin ilk adımıdır.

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
| `summary` | `{compared, same, conflicts, unknown, reasons}` |
| `conflicts`, `unknown`, `items` | önem sırasında maddeler |
| `documents` | ne okundu: tür, pano adı, satır sayısı, okunamayan satır sayısı |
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
| `diagram.js` | tek hat ve kolon şeması |
| `plan.js` | linye başına semboller, priz ve armatür sayısı, hat etiketleri, pano etiketleri |
| `project.js` | PANO verisi aynı biçime getirilir |
| `compare.js` | eşleştirme, kurallar, sıralama |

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
| Linyeler sütunlarda (devrik) | hayalet pano | okunmaz, bildirilir |
| Bütün satır tek yazı | okunamadı | okunmaz, bildirilir |

Gerçek müşteri çizimiyle hiç denenmedi. Alandaki isabet oranı bilinmiyor.

**Dil.** Örnek pano projesi 12 yabancı dilin hepsinde çizdirildi. Çıktı dili çizimin diliyle aynıysa dile göre 138–152 madde karşılaştırıldı, çelişki çıkmadı. Program Türkçeyken İngilizce dışındaki bir dilde yazılmış çizim gelirse neredeyse hiçbir şey karşılaştırılamaz (0 ya da 1 madde), ama çelişki de uydurulmaz.

**Hız.** 40.000 nesne: 4 panolu çizim 68–105 ms, 100 panolu çizim 142–213 ms. Sınır 2 saniyeydi.

## 6. Okuyamadıkları ve sınırlar

- Linyeleri sütunlarda olan (devrik) cetvel; bütün satırı tek yazı olan cetvel.
- Türkçe, İngilizce ve programın çıktı dili dışındaki başlıklar.
- 90°'nin katı olmayan açıyla döndürülmüş pafta.
- Resim, taranmış PDF ve çizgiye dönüştürülmüş yazı.
- Yalnız "Amps" yazan sütun: anma akımı mı yük akımı mı belli değildir, okunmaz.
- "3x40/25 A" gibi iki değerli yazılar ve "…" ile kesilmiş yazılar: okunamadı sayılır.
- Plan tek çizim alanından okunur, en çok linyesi olandan. Öteki paftadaki plan `unread` içinde bildirilir.
- Plandaki hat uzunluğu karşılaştırılmaz; bunu TESISATDENETIM yapar.
- Birbirinin aynı daire panolarının adı bir belgede değişmişse hangisi olduğu bulunamaz.
- PANO verisinde beslendiği pano yazmıyorsa o madde karşılaştırılmaz.
- İki belgede aynı yanlış yazıyorsa çelişki yoktur; modül bunu göremez.

## 7. Pencere ne göstermeli

1. En üstte `text`: çelişki sayısı, karşılaştırılan ve karşılaştırılamayan madde sayısı birlikte. Yeşil işaret tek başına gösterilmemeli.
2. "Okunan belgeler" listesi (`documents`): tür, pano, satır sayısı. Kullanıcı eksik okunan belgeyi buradan görür. Yanında `unread` uyarıları.
3. Çelişkiler, önem sırasıyla; olası olanlar ayrı işaretle. Satır seçilince iki kaynağa yakınlaşılmalı (`values[].ids`) ve çizimdeki özgün yazı gösterilmeli (`values[].text`).
4. "Karşılaştırılamadı" bölümü kapalı gelsin, nedene göre toplansın (`summary.reasons`).
5. Kullanıcı bir çelişkiyi gerekçesiyle "biliniyor" diye işaretleyebilsin. Modülde bunun karşılığı henüz yok.
6. Otomatik düzeltme önerilmemeli: hangi belgenin doğru olduğu bilinmez.

Pencereden önce yapılması önerilen: izinli birkaç gerçek çizimle deneme ve isabetin orada ölçülmesi.

## 8. Sınamalar

| Dosya | İçerik |
|---|---|
| `tests/rc10-capraz-rastgele.test.js` | programın çizdiği rastgele projeler, DXF gidiş dönüşü, tek değişiklik |
| `tests/rc10-capraz-yabanci.test.js` | 7 cetvel × 4 şema düzeni |
| `tests/rc10-capraz-birim.test.js` | eşit yazılışlar, cümleler, tahmin yapmama, okunamayan düzenler, PANO verisi, 12 dil, hız |

Ölçümü yinelemek için: `CAPRAZ_TOHUM` tohum, `CAPRAZ_PROJE` proje ya da tur sayısı, `CAPRAZ_DOKUM=1` sayıları ve kaçanları yazdırır.
