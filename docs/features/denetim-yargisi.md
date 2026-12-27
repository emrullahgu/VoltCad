# Denetim yargısı: uygun / uygun değil / kontrol edilemedi

Elektrik hesaplarındaki her denetim üç sonuçtan birini verir (`src/verdict.js`):

| Sonuç | Anlamı |
|---|---|
| uygun | Denetim yapıldı ve sağlandı |
| uygun değil | Denetim yapıldı ve sağlanmadı |
| kontrol edilemedi | Girdi eksik, boş ya da olanaksız; eksik girdinin adı yazılır |
| BAYAT | Çizim ya da ayarlar hesaptan sonra değişti; değerler eskidir, uygunluk kararı verilmez. Hesabı yeniden çalıştırın |

- Boş alan 0 sayılmaz. Eksik değer yerine konan sınır değerle bile sağlanmayan koşul kesin "uygun değil"dir (`judge`).
- Genel sonuç yalnız gerekli her denetim yapılıp sağlandıysa "uygun"dur (`overall`). Hiç devresi olmayan panonun sonucu yoktur.
- Kural motorunda bu durum `unchecked` şiddetiyle, satır kurallarında `unk: true` ile taşınır. Pano penceresi, çizimdeki cetvel, CSV ve
  PDF aynı sonucu kullanır. Cetvel çizimle uyumlu değilse PDF ve Word devre satırı da "Uygun" yerine "Kontrol edilemedi" yazar.
- Güvenli tarafta olan varsayılanlar (ör. x′ = 0,08 Ω/km, motor η = 0,85) kullanılır ve kabul olarak yazılır.

## Panoda kontrol edilemeyen durumlar

| Eksik girdi | Kontrol edilemeyen |
|---|---|
| Hat boyu L | gerilim düşümü, otomatik kesme (yalnız TN / IT ve KAK'sız TT) |
| Güç P, cos φ | akım, koruma seçimi, gerilim düşümü, talep gücü, ana şalter |
| Ze (TT'de KAK ile RA) | otomatik kesme; Ze = 0 da girilmemiş sayılır |
| Ik3, Icn | kesme kapasitesi; 200 kA üstü değer A / kA karışıklığı sayılır |
| Gömülü kg (B.52.18/19), demette > 20 devre | In ≤ Iz′ |

Otomatik kesme koşulu topraklama sistemine göre değişir: TN `Zs·Ia ≤ U0`; TT'de KAK ile `RA·IΔn ≤ 50 V` (411.5.3); IT'de ikinci
arızada `2·Ia·Zs ≤ U` (411.6.4). Sistem pano alanından, yoksa üst panodan ya da ağ ayarından okunur; hiçbiri yoksa TN-S kabul edilir ve yazılır.

## Ağ hesaplarında eksik dal verisi

Boyu ya da kesiti girilmemiş kablo ile X′ değeri olmayan bara kanalı (yazılmış 0 bilinen değerdir) çözümde sıfır empedans sayılır.
Kısa devre akımı bu yüzden yalnız üst sınır, gerilim düşümü yalnız alt sınırdır; etkilenen sonuç eksik dalın adıyla bildirilir.

| Çalışma | Eksik veride |
|---|---|
| Arıza simülasyonu | seçicilik ve temizleme kontrol edilemedi (ARIZA.VERI); üst sınır akımda bile açan yoksa bu kesindir |
| Ark parlaması | etiket üretilmez, DGUV sınıfı ve iç ark akımı kontrol edilemedi (ARC.DGUV, ARC.IAC.VERI) |
| Harmonik akış | "uygun" yerine kontrol edilemedi (HFLOW.VERI); kondansatör, sönüm ya da ikinci kaynak varsa bütün ağda |
| Dengesiz akış | VUF ve gerilim bandı kontrol edilemedi (UB.EKSIK); empedansı hat tanımından gelen dal eksik sayılmaz |

Motor kst girilmemişse 7 alınır; cetvelde (PNL.KST), kısa devre katkısında ve jeneratör hesabında kabul olarak yazılır.

## Yeni pano

Yeni pano boş açılır ve besleme türü "Sayaçtan"dır (kaynaktan Σ%e sınırı aydınlatma ve prizde %1,5). Örnek devreler pano penceresindeki
**Örnek devreler** düğmesiyle eklenir. Kayıtlı projelerin besleme türü değişmez.

Dinamik motor kalkışı ve flicker de aynı kurala uyar: besleme yolunda eksik veri varsa "tamamlandı" / "uygun" yerine
"kontrol edilemedi" yazılır (MD.EKSIK, FLK.EKSIK); durma ve hesaplanan aşım olduğu gibi bildirilir. Hiç kaynak yoksa, bir
motorun kalkışı hesaplanamadıysa ya da emisyon payı için Si / St girilmediyse flicker sonucu da kontrol edilemedidir.

Gücü ya da cos φ değeri girilmemiş yük (yedek devre hariç) yük akışında aynı adadaki bütün gerilim düşümü, harmonik, dengesizlik
ve motor kalkışı yargılarını belirsiz yapar (`loadData`); gücü girilmemiş motorun kısa devre katkısı ayrıca bildirilir.
İç ark beyanında yalnız süre ya da ölçüt yazılmışsa (Ip boş) ARC.IAC.VERI verilir.

## Kaynak verisi eksikse

Trafonun Sr ya da uk değeri (AG bağlantısında S"kQ) girilmemişse kaynağın iç empedansı bilinmez ve gerilim çökmesi neredeyse sıfır çıkar.
Motor kalkışı, dinamik kalkış, dengesiz akış, harmonik akış ve GES bağlantısındaki bara gerilimi denetimleri bu durumda kontrol edilemedi
yazar; hesaplanan aşım kesin kalır. Harmonik akışta hiçbir yüke kaynak atanmamışsa ya da atanan spektrum silinmişse sonuç yine kontrol
edilemedidir; harmonik üretmeyen yük "(harmonik yok)" seçilerek bildirilir.

OG/AG koordinasyonda üst rölenin açık bir kademesi okunamıyorsa ya da nokta tablosunda gereken uç eğri (altta toplam açma, üstte en erken)
girilmemişse süre farkı yalnız üst sınırdır: yetmiyorsa uygun değil, yetiyorsa değerlendirilemedi yazar.

## Çizim hesaptan sonra değişirse

Yıldırım analizi (plan, kesit, ağ, iniş) ve ışık hesabı kayıtları (FOTOMETRİ, YUZEYHESAP, DISALAN, ISIKKIRLILIGI, UGRNOKTA) girdilerinin
izini saklar. Rapor hazırlanırken iz çizimle karşılaştırılır. Yıldırımda çubuk, iletken ya da çatı değişmişse veya LPS sınıfı ağırlaşmışsa
kayıttaki olumlu sonuç yerine kontrol edilemedi yazılır; olumsuz sonuç bildirilmeye devam eder. Işık kaydında armatür, armatür tipi, hesap
alanı, bakım faktörü ya da gereksinim değişmişse sonuç BAYAT yazılır ve karar verilmez. Geri alma (U) kaydı yeniden geçerli yapar. Pano, devre ve etiket bilgisi ışık sonucunu etkilemez. Acil aydınlatma raporu her seferinde çizimin güncel hâlinden ve
bütün ölçütlerle hesaplanır. İz saklamayan eski yıldırım kayıtlarında olumlu sonuç yazılmaz; eski ışık kayıtlarında karar kalır,
güncelliğinin kontrol edilemediği ayrıca yazılır.

Devre numarası pano penceresinde ya da veri tablosunda değiştirilince numaraya bağlı ayarlar (harmonik spektrum, motor kalkış verisi, elle
girilen kayıp) yeni numaraya taşınır; silinen devrenin ayarları da silinir.
