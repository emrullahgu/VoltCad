# CIZIMDENPANO / READPANELS: çizimden pano (deneme)

Bitmiş bir çizimdeki pano cetvelini ve tek hat şemasını okur, PANO'ya öneri olarak getirir. Çizim başka programda yapılmış olabilir; içinde VoltCAD verisi bulunması gerekmez. Yapay zekâ ve ağ kullanılmaz, çizim değişmez.

> Bu bir denemedir. Okuyucu tanımadığı bir düzeni yanlış okuyabilir: daha önce görmediği 18 yapay düzenin 3'ünü ilk denemede yanlış okudu, 3'ünü hiç okuyamadı; sonraki 10 düzende de 3'ünü yanlış okudu, 2'sini okuyamadı. Ayrıntı: [Çapraz kontrol](capraz-kontrol.md). Gerçek müşteri çizimiyle denenmedi. "Kesin" değerleri de çizimle karşılaştırın.

## Komutlar
| Komut | Takma adlar | İş |
|---|---|---|
| `CIZIMDENPANO` | `ÇİZİMDENPANO`, `READPANELS` | "Çizimden pano (Deneme)" sekmesini açar. |

## Çalıştırma
1. **Çizimi oku**'ya basın. Model alanı ve paftalar birlikte okunur. Kapalı ya da dondurulmuş katman okunmaz.
2. Cetvel bulunamadıysa ya da yanlış okunduysa **Alanı elle göster** bölümünü açın, alanda ne olduğunu seçin, **Pencere çiz…** ile iki köşe gösterin. Alanlar [Çapraz kontrol](capraz-kontrol.md) ile ortaktır. Alanı göstermek, okuyucunun tanımadığı bir düzeni okunur yapmaz.
3. Her panoda **Değerler**'i açıp tabloyu denetleyin.
4. **PANO'ya al**'a basın. O ana kadar proje değişmez.

## Tablo
| Durum | Anlamı | Alınır mı |
|---|---|---|
| kesin | Yazı ve yeri açık | Evet |
| olası | Yorum gerektirdi ya da cetvel ile tek hat birbirini tutmuyor | Yalnız onaylarsanız |
| okunamadı | Çizimde yok ya da anlaşılmadı | Boş kalır |

- **Çizimde göster** değerin yazısını seçer ve yakınlaşır, gerekirse paftaya geçer.
- **✓** tek değeri, sütun başlığındaki **✓ sayı** o sütundaki bütün olası değerleri onaylar. **↺** onayı ya da düzeltmeyi geri alır.
- Her hücre elle düzeltilebilir. Anlaşılmayan yazı kabul edilmez, eski değer kalır.
- Satırların toplamı çizimde yazan güçle tutmazsa uyarı çıkar: satır eksik ya da yanlış okunmuş olabilir.
- Anlaşılamayan satırlar listede yoktur, yalnız sayısı yazar. Onları PANO'da siz eklersiniz.

## Projede olan pano
Aynı adlı pano varsa devreler numarasıyla eşlenir ve "Yeni", "Aynı" ya da "Farklı" yazar. PANO'da boş olan alan çizimden dolar. Farklı değerde siz seçmedikçe **PANO'daki kalır**; seçimi hücrede ya da pano için topluca yapabilirsiniz. Yalnız PANO'da olan devreler değişmez.

Karşılaştırmadan sonra PANO verisi değiştiyse alma durur ve karşılaştırma yenilenir.

## Alındıktan sonra
- Bütün panolar tek adımda yazılır; `U` hepsini geri alır.
- Çizim hangi panonun hangisini beslediğini gösteriyorsa besleme ağacı kurulur.
- Numarası okunamayan ya da çift olan devre boş bir numara alır; kaç tane olduğu yazar.
- PANO penceresindeki **Çizimden okunan değerler** bölümü her değerin çizimdeki yazısını, yerini, dosyayı ve tarihi gösterir. Sonradan değiştirdiğiniz değer listeden düşer.
- Tek hat şemasını ve cetveli [PANO](pano.md) ile her zamanki gibi çizersiniz.

## Eksik değer: "kontrol edilemedi"
Hesabın gerek duyduğu ama çizimin vermediği değer boş kalır ve işaretlenir. Hesap onun yerine varsayılan kullanmaz, "kontrol edilemedi" der: anma akımı, eğri, iletken cinsi, KAK ve tipi, faz, ks, ana şalter, döşeme şekli, açıklamadan anlaşılmayan devre türü, motorda η ve Ist/In. Değeri girince işaret kalkar. Bu yalnız çizimden alınan pano ve devreler içindir; öteki projelerde hesap değişmedi.

Ağ hesabı (yük akışı, kısa devre) iletken cinsi bilinmeyen kabloda bakır, η ya da Ist/In bilinmeyen motorda genel değerlerle çalışır; bunu uyarı olarak yazar ve sonuç yalnız yaklaşıktır. Kayıp raporu da iletken cinsi bilinmeyen hattı bakır sayar ve adını yazar. Metraj, fazı ya da KAK'ı bilinmeyen devreleri ayrıca listeler.

## Çizimin veremediği değerler
Döşeme şekli, ortam ve toprak sıcaklığı, gruplama, kesme kapasitesi (Icn), kaynak / trafo verisi, motorda η ve Ist/In okunmaz. Bunları PANO'da siz girersiniz; girmeden birçok denetim sonuç vermez.

## Sınırlar
- Motorda çizimdeki güç mil gücü sayılır. Çizim elektrik gücünü yazıyorsa düzeltin.
- Birimsiz güç kW sayılır.
- "3. Ofis prizleri" gibi yazılan ad, çıkışların çoğunda sırayla artıyorsa numara ve ad olarak ayrılır; "3. kat prizleri" ayrılmaz.
- Eşzamanlılık katsayısı okunamadıysa çizilen şemada talep gücü "≥" ile yazılır: yalnız alt sınırdır.
- KAK yazısı bulunmayan devre "KAK yok" sayılmaz, "okunamadı" kalır.
- Başlıkları Türkçe, İngilizce ya da çıktı dilinde olmayan belge, resim, taranmış PDF ve çizgiye dönüştürülmüş yazı okunmaz.
- 90°'nin katı olmayan açıyla döndürülmüş pafta okunmaz.
- Plan okunmaz; yalnız pano cetveli ve tek hat şeması kullanılır.
- İnceleme modunda ve web görüntüleyicide çalışmaz.
