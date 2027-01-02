# CAPRAZKONTROL / CROSSCHECK: çapraz kontrol (deneme)

Planı, pano cetvelini, tek hat ve kolon şemasını ve PANO verisini okur, yan yana koyar, birbirini tutmayan değerleri gösterir. Başka programda çizilmiş, içinde yalnız çizgi, blok ve yazı bulunan çizimlerde de çalışır.

> Bu bir denemedir: sonuç elle denetimin yerine geçmez. Okuyucu tanımadığı bir çizim biçimini yanlış okuyabilir. Önce "Okunan ve okunamayan belgeler" listesine bakın.

Komut çizimi değiştirmez, ağ kullanmaz ve inceleme modunda da çalışır.

Okunan cetveli ya da tek hattı PANO'ya almak için: [Çizimden pano](cizimden-pano.md).

## Komutlar
| Komut | Takma adlar | İş |
|---|---|---|
| `CAPRAZKONTROL` | `ÇAPRAZKONTROL`, `CROSSCHECK` | "Çapraz kontrol" sekmesini açar. |

## Çalıştırma
1. Birden çok çizim açıksa listeden çizimi seçin.
2. Bakılacak yerleri işaretleyin: model alanı, paftalar, PANO verisi.
3. **Başlat**'a basın. Uzun süren denetimi **Durdur** keser; önceki sonuç kalır.

Kapalı ya da dondurulmuş katmandaki nesneler okunmaz.

## Sonuç
1. **Belgeler.** Her belgenin türü, pano adı, yeri ve satır sayısı yazar. Durumu "okundu", "kısmen" ya da "okunamadı"dır; nedeni altındadır. Hiç bulunmayan belge türleri de söylenir. "Okundu", değerlerin doğru okunduğunu kanıtlamaz.
2. **Özet.** Çelişki sayısı, karşılaştırılan ve karşılaştırılamayan madde sayısı, okunamayan belge sayısı birlikte yazar. "Çelişki yok" yalnız karşılaştırılan maddeler içindir.
3. **Çelişkiler.** Önem sırasındadır. Her taraf için çizimde bulunan yazı ve okumanın güveni gösterilir. **Çizimde göster** nesneleri seçer ve yakınlaşır, gerekirse paftaya geçer. PANO verisinin çizimde nesnesi yoktur.
4. **Karşılaştırılamayanlar.** Nedene göre katlanmıştır.

Hangi tarafın doğru olduğunu program bilmez.

## Alanı elle gösterme
Bir cetvel ya da şema bulunamadıysa veya yanlış okunduysa **Alanı elle göster** bölümünü açın. Alanda ne olduğunu seçin (pano cetveli, tek hat şeması, okunmayacak alan), isterseniz pano adını yazın, **Pencere çiz…** ile iki köşe gösterin. Denetim yeniden çalışır. Alanın içi yalnız seçtiğiniz türde okunur; okunamazsa bu da listede yazar.

Alanı göstermek, okuyucunun tanımadığı bir biçimi okunur yapmaz. Yanlış okunan belgeyi "okunmayacak alan" olarak gösterip denetim dışında bırakabilirsiniz.

## "Biliniyor" işareti
İncelenmiş bir çelişkiyi **Biliniyor** ile katlanmış listeye taşırsınız. Sayıdan düşmez; özet kaç çelişkinin işaretli olduğunu söyler. Değerlerden biri değişince çelişki geri gelir.

İşaretler ve elle gösterilen alanlar projeyle saklanır (`project.ext.crosscheck`) ve geri alınabilir. İnceleme modunda kaydedilmez.

## Eski sonuç
Çizim, pano verisi, katman görünürlüğü ya da elle gösterilen alan değişince sonucun üstünde "Eski sonuç" yazar. Yenilemek için **Yeniden başlat**'a basın. Başka bir çizim açılınca ya da çizim sekmesi değişince sonuç silinir.

## PDF ve CSV
Pencerede görünen sonucu yazar, denetimi yinelemez: tarih, çizim, bakılan yerler, okunan ve okunamayan belgeler, özet, çelişkiler, işaretlenenler ve karşılaştırılamayanlar. Sonuç eskiyse raporda da yazar.

## Ölçülen isabet
Gerçek müşteri çizimiyle hiç denenmedi. Aşağıdaki sayılar, okuyucunun daha önce görmediği yapay düzenlerde **ilk denemede** ölçüldü:

| Takım | Doğru | Kısmen | Okunamadı | Yanlış okundu |
|---|---|---|---|---|
| 40 düzen | 14 | 1 | 16 | 9 |
| 18 düzen (birinci takıma göre düzeltmeden sonra) | 8 | 4 | 3 | 3 |
| 10 düzen (büro çizimi alışkanlıkları, ikinci takımdan sonra) | 5 | 0 | 2 | 3 |

18 düzende 448 değer doğru, 280 değer okunamadı, 1 değer yanlış okundu; çizimde olmayan 19 satır ve 2 yanlış çelişki çıktı. Okunamayan 3 belgenin 2'si haber verilmedi. Bu yüzden listede olmayan belgeyi de siz aramalısınız.

Son 10 düzen: dikey ve yatay tek hat, birleşik hücreli cetvel, blok içindeki yazı, iki yanlı cetvel; "3x25A", "25A C", "C25/3", "NHXMH 3x2.5", "NYM-J 3G2,5" yazılışları. Düzeltmeden sonra onu da doğru okundu, ama aynı düzenlerde ölçülen bu sonuç yeni bir düzen için bir şey söylemez. Yazıların %10'u silinip yerleri oynatılınca "kesin" denen yanlış değer çıkmadı; %25'i silinince her 200 değerden yaklaşık 1'i yanlış ve "kesin" çıktı.

## Sınırlar
- Başlıkları Türkçe, İngilizce ya da çıktı dilinde olmayan belgeler okunmaz.
- 90°'nin katı olmayan açıyla döndürülmüş pafta, resim, taranmış PDF ve çizgiye dönüştürülmüş yazı okunmaz.
- Bir harf ile standart bir akım değerinden oluşan kablo kodu ("K" ve 100 gibi) şalter akımı sanılabilir.
- Çizgisiz, iki yanlı cetvelde boş ya da silinmiş hücre varsa satırların bir bölümü okunmaz.
- Silinmiş ya da okunamamış KAK yazısı "KAK yok" çelişkisi doğurabilir.
- Plan, en çok linyesi olan tek çizim alanından okunur; öteki paftadaki plan "karşılaştırılmadı" diye yazar.
- İki belgede aynı yanlış yazıyorsa çelişki çıkmaz.
- Değerlerin yönetmeliğe uygunluğuna bakılmaz; bunun için `KURALDENETIM` ve `ONKONTROL` vardır.
- 40.000 nesneli olağan çizim 0,2–0,5 saniye sürer. Yoğun yazıda 1–2 saniye, binlerce belge başlığı olan yapay bir çizimde 7,5 saniye ölçüldü. Okuma ayrı iş parçacığındadır: sınamada ekran en çok 23 milisaniye bekledi. Ayrı iş parçacığı açılamazsa denetim yine çalışır, ama ekran birkaç saniye takılabilir.

<!-- geliştirici -->
## Dosyalar
- `src/ext/crosscheckui.js`: komut, sekme, elle alan, işaretler, eskime.
- `src/crosscheck/run.js`, `worker.js`: dilimli çalıştırma, işçi, durdurma.
- `src/crosscheck/report.js`: pencere ve raporun ortak görünümü (`buildView`), PDF, CSV.
- `src/crosscheck/read.js`, `text.js`: okuma adımları ve cümleler. Çekirdek ve ölçümler: `docs/arastirma/2026-12-28-capraz-kontrol.md`.
- Test: `tests/rc10-capraz-pencere.test.js`.
<!-- /geliştirici -->
