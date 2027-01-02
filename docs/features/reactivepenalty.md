# REAKTIFCEZA / REACTIVEPENALTY: reaktif enerji ceza hesaplayıcısı

Elektrik faturasındaki aktif, endüktif ve kapasitif enerjiden reaktif oranları, sınır aşımını ve tahmini reaktif bedeli
hesaplar; kompanzasyon gücü ve kademe planı önerir, yönetici raporu (PDF) yazar (ürünleşme planı §7.2 madde 4, Ü8A).

> **Doğrulanmalı.** Sınırlar ve bedellendirme kuralı yaygın olarak uygulanan değerlerdir, yürürlükteki resmî metinden
> denetlenmemiştir. EPDK düzenlemesi, tarife tablosu ve dağıtım şirketinin uygulamasıyla karşılaştırın. Sonuç tahmindir.

**Dosyalar:**
- `src/reactivepenalty.js`: saf mantık (DOM yok). Tablo, fatura okuma, analiz, CSV, PDF.
- `src/ext/reactivepenalty.js`: komutlar, pencere, Hesap sekmesi girişi, PROJEPAKET bölümü.
- Testler: `tests/reactivepenalty.test.js`.

## Komutlar
| Komut | Takma adlar | İş |
|---|---|---|
| `REACTIVEPENALTY` | `REAKTIFCEZA`, `REAKTIFBEDEL` | Pencereyi açar. |
| `REACTIVEPENALTYPDF` | `REAKTIFCEZAPDF` | Açık projede kayıtlı fatura verisinden PDF yazar (projeyi değiştirmez; önceki projenin analizi kullanılmaz). |

Hesap sekmesindeki "Reaktif ceza (fatura verisiyle)" girişi aynı pencereyi açar. Fatura verisi projeye (`project.ext.reactive`)
kaydedilir, cihazdan çıkmaz. PROJEPAKET ve TICARISIZKOPYA bu veriyi yazmaz; analiz pakete yalnız
"FATURA VERİSİ ve TUTARLARLA" bölümü seçilirse girer. `REAKTIFCEZA` proje verisine yazdığı için inceleme modunda yasaktır; `REAKTIFCEZAPDF` çalışır.

## Tablo (değiştirilebilir)
| Abone grubu | Endüktif sınır | Kapasitif sınır | Birim fiyat |
|---|---|---|---|
| AG, kurulu güç 50 kVA ve üstü | %20 | %15 | boş |
| AG, kurulu güç 50 kVA altı | %33 | %20 | boş |
| OG | %20 | %15 | boş |

- **Fiyat verilmez.** Birim fiyat (TL/kvarh) faturadan ya da tarife tablosundan girilir. Fiyat yoksa tutar hesaplanmaz, yalnız
  bedellenecek kvarh gösterilir. Fatura satırındaki fiyat, grup fiyatının yerine geçer.
- **Bedellendirme:** sınır aşılınca dönemin tüm reaktif enerjisi (varsayılan) ya da yalnız aşan kısım.
- Tablo JSON olarak yüklenir ve kaydedilir (`voltcad.reaktifceza/1`). Grubun `limits` alanı `null` ise tablonun genel sınırı geçerlidir.
- "Doğruladım" kutusu işaretlenene kadar pencere ve rapor "DOĞRULANMALI" yazar. Sınır, bedellendirme ya da tablo fiyatı değişince, başka sınırlı / fiyatlı grup
  seçilince ve fiyat varken para birimi değişince onay kalkar; geri al ikisini birlikte getirir. Faturaya yazılan birim fiyat onayı etkilemez.

## Fatura verisi
Sütunlar: dönem; aktif kWh; endüktif kvarh; kapasitif kvarh; [end. fiyat; kap. fiyat; saat; demant kW]. Elle girilir ya da
Excel / CSV'den yapıştırılır. Tırnaklı hücre, sekme, noktalı virgül ve virgül ayracı okunur. Başlık atlanır; sütunu kaymış ya da değeri okunamayan satır alınmaz, satır numarası yazılır; dönem hücresi boşsa satır "#n" adını alır.

CSV çıktısında bedeli hesaplanamayan dönem varsa toplam bedel `?` yazılır. Pencere ve PDF, yazılan toplamın yalnız hesaplanabilen dönemleri kapsadığını bildirir.

Girilmemiş sayaç okuması 0 sayılmaz: o dönemin oranı boş kalır, bilinen aşım yoksa "sınır aşılmadı" yerine "kontrol edilemedi" yazılır. Okuma gerçekten 0 ise 0 girin. Eksi ya da olanaksız değer taşıyan dönem hiç değerlendirilmez, alan adıyla bildirilir.
- Tek virgül her zaman ondalıktır: `845,250` = 845,25; `0,850` = 0,85. Virgül yalnız birden çok grupta (`1,234,567`) ya da ondalık
  noktadan önce (`1,234.5`) binliktir.
- Tek noktalı üç hane enerji, saat ve demant sütunlarında binlik (`1.234` = 1234), fiyat sütunlarında ondalık (`2.145` = 2,145) okunur.
  `0.850` her sütunda 0,85'tir. Enerji sütunlarında iki anlamlı değer varsa pencere kontrol etmenizi ister.

## Hesap
- Oran = 100 · reaktif / aktif. Tam sınır değerinde aşım sayılmaz.
- Yıllık karşılık = toplam bedel · 12 / dönem sayısı (dönem bir ay kabul edilir).
- Güç P = demant; demant yoksa aktif enerji / saat × pay (varsayılan 720 saat, ×1,25).
- Qc = P · (tanφ₁ − tanφ₂), hedef cos φ₂ = 0,99. En büyük Qc isteyen dönem belirleyicidir. Girilen hedef, uygulanan endüktif sınırın %90'ını
  sağlamıyorsa hesap bunu sağlayan daha yüksek hedefle yapılır ve öneride yazılır. <!-- geliştirici -->Kademe planı `src/compensation.js` ile aynıdır.<!-- /geliştirici -->
- Kapasitif aşımda fazla güç = (kapasitif − sınır · aktif) / saat; reaktör ya da kademe azaltma önerilir.
- Yatırım birim maliyeti girilirse geri ödeme süresi yazılır; bir dönemin okuması ya da fiyatı eksikse yazılmaz.

"Kompanzasyon hesabında aç" düğmesi Hesap sekmesindeki kompanzasyon hesabını bu değerlerle doldurur; rezonans ve reaktörlü kademe
kontrolü orada yapılır.

## Sınırlar
- Ortalama güçle hesap, yükün gün içindeki değişimini görmez. Pano boyutlandırması ölçümle doğrulanmalıdır.
- KDV, fon ve vergi eklenmez. Reaktif bedelden muaf abone (küçük güç, tek faz) denetlenmez.
- Fatura PDF'i ya da sayaç verisi otomatik okunmaz. Aydınlatma tasarrufu (LENI) bu hesapta yoktur.
