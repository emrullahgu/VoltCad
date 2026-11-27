# Otomatik devre oluşturma (AUTODEVRE) ve tesisat denetimi (TESISATDENETIM)

**Ne yapar:** Seçili priz ve armatür sembollerini panodan başlayarak otomatik linyelere (devrelere) ayırır. Her sembole PANO / DEVRE / GUC özniteliğini yazar, DEVRE komutuyla aynı biçimde güzergâh ve etiket çizer, sonucu pano cetveline aktarır. TESISATDENETIM, çizim ile cetvel arasındaki tutarsızlıkları ve cetvelde uygun olmayan devreleri listeler.

**Komutlar:** `AUTODEVRE` / `OTODEVRE`, `TESISATDENETIM` / `TESISATDENETIMI` / `TDENETIM`. İkisi de "Araçlar ▾" menüsünde de var. Kod: `src/autocircuit.js` (saf mantık), `src/ext/autocircuit.js` (arayüz), testler `tests/autocircuit.test.js`.

## AUTODEVRE
- **Diyalog:** pano (proje panoları), başlangıç devre no, kategori başına "en fazla sembol / devre" ve "en fazla güç / devre [W]", sembol türü başına güç [W/adet], numaralama sırası, faz dağıtımı, dik açılı güzergâh, etiket. Pano yeri biliniyorsa canlı önizleme gösterilir.
- **Kategoriler:** aydınlatma, priz ve trifaze priz (VC_PRIZ_TRIFAZE, dinamik priz "Trifaze") hiçbir zaman aynı devreye konmaz. Trifaze priz devresi cetvele 3F ve 5 damarlı kablo adıyla eklenir.
- **Gruplama (açgözlü en yakın komşu):** Her devre pano noktasından başlar. Kalan semboller arasından güzergâh uzaklığına göre en yakını zincire eklenir. Dik açılı seçenekte uzaklık |Δx|+|Δy|, diğerinde √(Δx²+Δy²) alınır; bu, `electrical.js routePoints` ile aynı ölçüdür. Sıradaki sembol sembol sayısı ya da güç sınırını aşacaksa devre kapanır ve yeni devre yine panodan başlar. Eşit uzaklıkta önce x, sonra y, sonra kimlik sırasına bakılır. Böylece sonuç belirlenimlidir ve seçim sırasına bağlı değildir. Sınırı tek başına aşan sembol (ör. dizi ekleme) kendi devresine konur ve işaretlenir.
- **Adet ve güç:** adet = sütun × satır (dizi ekleme). Devre gücü ΣGUC × adet olarak hesaplanır. Cetvelde P = ΣW/1000 kW, L = güzergâh × m/birim × (1 + güzergâh payı) + düşey paydır (`syncPanel`).
- **Numaralama:** Başlangıç numarasının son rakam grubu artırılır (5, 6…; L08, L09, L10). Çizimde dağıtılmayan sembolü olan devre numaraları hiçbir zaman kullanılmaz. Cetvelde dolu olan numaralar ise seçeneğe göre atlanır; seçenek kapalıysa o cetvel satırı güncellenir.
- **Güzergâh / etiket:** Her ikisi de E-LINYE katmanına çizilir. Güzergâh `_circuit`, etiket `_circuitLabel` alanını taşır; etiket metni "PANO/DEVRE  kablo" biçimindedir. Etiket en uzun parçanın ortasına, yazının üst yönünde 0,4·h kaydırılarak konur. Aynı panodan çıkan güzergâhlarda etiketler üst üste binecekse sıradaki parçalar ya da ¼ ve ¾ konumları denenir.
- **Yeniden dağıtma (isteğe bağlı):** Önceden atanmış semboller de yeniden dağıtılabilir. Devrede sembol kalırsa güzergâhı, eski başlangıç noktasından kalan sembollerle yeniden çizilir. Devre boşalırsa güzergâhı silinir; cetvel satırı ise silinmez, bildirilir.
- **Faz dağıtımı:** Üç seçenek vardır: dağıtma; yalnız yeni devreleri dağıtma (mevcut faz yükleri sabit tutulur, büyükten küçüğe en az yüklü faza, eşitlikte L1 < L2 < L3); panodaki tüm tek fazlı devreleri dengeleme (`panel.js balancePhases`).
- **Geri alma:** Semboller, güzergâhlar ve cetvel değişikliği tek bir geri alma adımıdır. Cetvelde yalnız AUTODEVRE'nin bıraktığı değerde duran alanlar geri alınır; aradaki elle düzenlemeler korunur.

## TESISATDENETIM
Denetim şu durumları ayrı ayrı listeler: devreye atanmamış yük sembolleri, projede tanımlı olmayan PANO adları, güzergâhı olmayan devreler, sembolü olmayan güzergâh ve etiketler, cetvele çizimden aktarılmış ama sembolü kalmamış satırlar ve cetvelde uygunsuz devreler. Her satırdaki "Seç" düğmesi ilgili nesneleri seçer ve görünüme getirir. Cetvel ölçütleri pano cetveliyle aynıdır (`computeProject`):
- In ≥ Ib
- In ≤ Iz′: IEC 60364-5-52 Tablo B.52.4 / B.52.5, kθ için B.52.14, kg için B.52.17
- %e ≤ pano %e sınırı; kaynaktan Σ%e ≤ proje Σ sınırı (girilmişse)
- Otomatik kesme Zs·Ia ≤ U0 (IEC 60364-4-41; Ze girilmiş ya da türetilmişse). Burada Zs = Ze + 1,2·2L/(k·S), Ia = 5/10/20·In (B/C/D).

Besleme döngüsü hatası da ayrıca raporlanır.

## Kabuller
- Devre sınırları ve sembol güçleri kullanıcı girdisidir (proje kabulü). Program hiçbir yönetmelik sınırı uygulamaz. Boş bırakılan sınır uygulanmaz, ancak her kategori için en az bir sınır girilmesi zorunludur.
- Güçler önce sembolün GUC özniteliğinden, yoksa DEVRE ile ortak `voltcad.symPower` tablosundan alınır. İkisi de yoksa tek fazlı priz için 300 W önerilir; bu değer "proje kabulü" olarak etiketlenir. Trifaze priz ve armatür için öneri yoktur.
- Yeni devrelerin kesit ve RCD varsayılanları `newCircuitDefaults`'tan gelir: aydınlatma 1,5 mm², priz 2,5 mm² + 30 mA. Bunlar da proje kabulüdür ve cetvelde değiştirilebilir.

## Sınırlamalar
- Açgözlü yöntem en kısa toplam kablo boyunu garanti etmez. Duvarlar ve engeller dikkate alınmaz; güzergâh şematiktir.
- Pano yeri tek noktadır. Panonun çizimde bulunması için PANO özniteliği olmalıdır; yoksa yer sorulur. O sırada tıklanan pano sembolü etiketsizse etiketlenir.
- Yeniden çizilen eski güzergâh, o anki dik açılı / doğrudan seçeneğini kullanır.
- Etiket genişliği yaklaşık olarak 0,8·h·karakter alınır.
- Aynı oturumda daha sonra DEVRE komutu kullanılırsa, AUTODEVRE'de girilen güçlerin hatırlanan kopyası DEVRE'nin bellekteki tablosuyla ezilebilir.
