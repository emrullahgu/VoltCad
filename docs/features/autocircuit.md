# Otomatik devre oluşturma (AUTODEVRE) ve tesisat denetimi (TESISATDENETIM)

**Ne yapar:** Seçili priz ve armatür sembollerini panodan başlayarak otomatik linyelere (devrelere) ayırır. Her sembole PANO / DEVRE / GUC özniteliğini yazar, DEVRE komutuyla aynı biçimde güzergâh ve etiket çizer, sonucu pano cetveline aktarır. TESISATDENETIM, çizim ile cetvel arasındaki tutarsızlıkları ve cetvelde uygun olmayan devreleri listeler.

**Komutlar:** `AUTODEVRE` / `OTODEVRE`, `TESISATDENETIM` / `TESISATDENETIMI` / `TDENETIM`. İkisi de `Elektrik → Tesisat ve linye` menüsünde ve `Elektrik` şeridinin `Tesisat` panelinde de var; pafta (layout) sekmesinde çalışmaz. Kod: `src/autocircuit.js` (saf mantık), `src/ext/autocircuit.js` (arayüz), testler `tests/autocircuit*.test.js`.

## AUTODEVRE
- **Diyalog:** pano (proje panoları), başlangıç devre no, kategori başına "en fazla sembol / devre" ve "en fazla güç / devre [W]", sembol türü başına güç [W/adet], numaralama sırası, faz dağıtımı, dik açılı güzergâh, etiket. Pano yeri biliniyorsa canlı önizleme gösterilir.
- **Kategoriler:** aydınlatma, priz ve trifaze priz (VC_PRIZ_TRIFAZE, dinamik priz "Trifaze") hiçbir zaman aynı devreye konmaz. Trifaze priz devresi cetvele 3F ve 5 damarlı kablo adıyla eklenir. Cetvelde dolu bir numara güncellenirse satırın faz türü devreye uydurulur (trifaze priz → 3F, tek fazlı → 3F'ten L1) ve sonuç diyaloğunda bildirilir.
- **Gruplama (açgözlü en yakın komşu):** Her devre pano noktasından başlar; kalan semboller arasından güzergâh uzaklığına göre en yakını zincire eklenir. Dik açılı seçenekte uzaklık |Δx|+|Δy|, diğerinde √(Δx²+Δy²) alınır<!-- geliştirici --> (`electrical.js routePoints` ile aynı ölçü)<!-- /geliştirici -->. Döndürülmüş KKS (UCS) etkinse |Δx|+|Δy| KKS eksenlerinde ölçülür ve dik açılı parçalar KKS eksenlerine paralel çizilir. Sıradaki sembol sembol sayısı ya da güç sınırını aşacaksa devre kapanır, yeni devre yine panodan başlar. Eşit uzaklıkta x, y, kimlik sırasına bakılır: sonuç belirlenimlidir, seçim sırasına bağlı değildir. Sınırı tek başına aşan sembol (ör. dizi ekleme) kendi devresine konur ve işaretlenir.
- **Adet ve güç:** adet = sütun × satır (dizi ekleme); devre gücü Σ(GUC × adet). Cetvelde P = ΣW/1000 kW, L = güzergâh × m/birim × (1 + güzergâh payı/100) + düşey pay (`syncPanel`).
- **Numaralama:** Başlangıç numarasının son rakam grubu artırılır (5, 6…; L08, L09, L10; en büyük 10⁹). Çizimde dağıtılmayan sembolü ya da yalnız güzergâhı / etiketi olan devre numaraları (üzerinden geçilmiş mevcut linye) hiç kullanılmaz; cetvelde dolu numaralar seçeneğe göre atlanır ya da o satır güncellenir.
- **Güzergâh / etiket:** E-LINYE katmanı; etiket metni "PANO/DEVRE  kablo". Etiket en uzun parçanın ortasına, yazının üst yönünde 0,4·h kaydırılarak konur; başka linye etiketine binecekse sıradaki parçalar ve ¼, ¾ konumları denenir (sıfır boylu parçalar atlanır).
- **Yeniden dağıtma (isteğe bağlı):** Atanmış semboller de dağıtılabilir. Eski devrede sembol kalırsa güzergâhı eski başlangıç noktasından kalanlarla yeniden çizilir; boşalan devrenin güzergâhı silinir, cetvel satırı bildirilir.
- **Faz dağıtımı:** dağıtma; yalnız yeni devreler (mevcut faz yükleri sabit, büyükten küçüğe en az yüklü faza, eşitlikte L1 < L2 < L3); panodaki tüm tek fazlı devreler (`panel.js balancePhases`).
- **Geri alma:** Semboller, güzergâhlar ve cetvel değişikliği tek geri alma adımıdır; cetvelde yalnız AUTODEVRE'nin bıraktığı değerde duran alanlar geri alınır, aradaki elle düzenlemeler korunur. Sonradan değiştirilmiş yeni satır geri almada silinir, yinelemede son hâliyle geri gelir; aynı numarayla elle eklenen satıra dokunulmaz.

## TESISATDENETIM
Ayrı ayrı listelenir (her satırda ilgili nesneleri seçen "Seç" düğmesi): atanmamış yük sembolleri; projede olmayan PANO adları; güzergâhı olmayan devreler; sembolü olmayan güzergâh / etiketler; güzergâhın uğramadığı semboller (sembol ya da pano sonradan taşınmış, L gerçek boy değil); cetvele aktarılmamış veya P / L değeri çizimden farklı devreler ("Cetvelleri çizimden güncelle" düğmesi, geri alınabilir); çizimden aktarılmış ama sembolü kalmamış satırlar; cetvelde uygunsuz devreler. Cetvel ölçütleri pano cetveliyle aynıdır (`computeProject`) ve cetveldeki değerlerle hesaplanır:
- Ib ≤ In ≤ Iz′ — IEC 60364-4-43, 433.1 (In < Ib ise "In ≥ Ib sağlanmıyor").
- Iz′ = Iz · kθ · kg — Iz: IEC 60364-5-52 Tablo B.52.2–B.52.5 (PVC/XLPE; yüklü iletken 1F: 2, 3F: 3), kθ: Tablo B.52.14, kg: Tablo B.52.17.
- %e ≤ pano %e sınırı; kaynaktan Σ%e ≤ proje Σ sınırı (girilmişse).
- Otomatik kesme Zs·Ia ≤ U0 — IEC 60364-4-41, 411.4.4; Ze girilmiş ya da türetilmişse. Zs = Ze + √(R² + X²), R = c·L/(k·S) + c·L/(k·Spe), c = 1,2 (PVC, ~70 °C) / 1,28 (XLPE/EPR, 90 °C), X = 2·x′·L, Spe = S; Ia = 5/10/20·In (B/C/D, IEC 60898-1 ani açma üst sınırı), 125 A üstünde kompakt şalter: Ia = 1,2·Ii (IEC 60947-2; Ii girilmemişse 10·In kabul). Besleme döngüsü hatası da raporlanır.
- Güzergâhı silinmiş devrenin çizimden ölçülmüş L değeri geçerli sayılmaz (`pano-tutarlilik.md`): güzergâhı yeniden çizin ya da L'yi elle girin.
- Güzergâhın uğramadığı sembol ya da pano varsa L geçersiz sayılır ve panonun sonucu "uygun" olamaz (sınır ve kapsam: `pano-tutarlilik.md`); "Çizimden güncelle" bunu gidermez, güzergâh DEVRE ile yeniden çizilir.

## Kabuller
- Birimsiz çizimde (INSUNITS = 0) güzergâh boyu bilinmez: L cetvele aktarılmaz ve bildirilir, elle yazılmış L'ye dokunulmaz. UNITS ile birim seçilince boylar aktarılır.
- Devre sınırları ve sembol güçleri kullanıcı girdisidir (proje kabulü); program yönetmelik sınırı uygulamaz. Boş sınır uygulanmaz, ancak her kategori için en az bir sınır zorunludur.
- Güç sırası: sembolün GUC özniteliği → DEVRE ile ortak güç tablosu (`voltcad.symPower`) → tek fazlı priz için 300 W ("proje kabulü" etiketli). Trifaze priz ve armatür için öneri yoktur.
- Yeni devre kesit/RCD varsayılanları proje kabulüdür: aydınlatma 1,5 mm², priz 2,5 mm² + 30 mA (`newCircuitDefaults`). Zs hesabındaki c sıcaklık katsayısı (PVC 1,2; XLPE/EPR 1,28), k = 56 (Cu) / 35 (Al) m/(Ω·mm²) ve Spe = S <!-- geliştirici -->`ampacity.js` <!-- /geliştirici -->kabulleridir; %e sınırları, Ze ve döşeme koşulları panoda girilir.

## Sınırlamalar
- Açgözlü yöntem en kısa toplam kablo boyunu garanti etmez; duvar ve engeller dikkate alınmaz, güzergâh şematiktir (ortak gövde parçalarında güzergâhlar üst üste çizilir).
- Dizi eklemede (MINSERT, dikdörtgen dizi) güzergâh dizinin her elemanına uğrar. Yol ya da kutupsal dizi blok içinde kalır; TESISATDENETIM bu sembolleri "blok ya da dizi içinde" diye listeler, EXPLODE ile açılmalıdır.
- Pano yeri tek noktadır; PANO özniteliği yoksa sorulur ve tıklanan etiketsiz pano sembolü etiketlenir. Yeniden çizilen eski güzergâh o anki dik açılı / KKS seçeneğini kullanır.
- Etiket genişliği yaklaşık 0,8·h·karakter; etiketler yalnız diğer linye etiketlerinden kaçınır, sembollerin üstüne gelebilir.
- DEVRE komutu güç tablosunu oturum başında okur: aynı oturumda AUTODEVRE'de girilen güçleri görmez ve kaydederken ezebilir.
