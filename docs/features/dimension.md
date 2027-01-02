# Boyutlandırma motoru — 4 ölçüt, I²t, PE/N, paralel kablo, kilit, kapsam; koruma kural paketi (Dalga 2c-8)

**Ne yapar:** Pano projesindeki<!-- geliştirici --> (ağ modeli: `src/net/model.js`)<!-- /geliştirici --> her devre ve tali pano besleme hattı için kablo kesitini (S), paralel kablo sayısını (n), PE ve N kesitlerini seçer; koruma cihazını Ib'den türetir ya da kullanıcı değerini korur. Seçim dört ölçütle yapılır (aşırı yük, kısa devre ısıl dayanımı, otomatik kesme, gerilim düşümü); her ölçütün bağıntısı sayısal açılımıyla rapora yazılır, seçimi belirleyen ölçüt ("belirleyici ölçüt") gösterilir. Ayrı bir **koruma kural paketi** KAK tipi / seçiciliği, TN-C / TT / IT koşulları ve SPD kurallarını denetler; bulgular kural motoruna (Mesajlar paleti) gider.

<!-- geliştirici -->Hesap DOM'suzdur: `src/net/dimension.js` (motor), `src/net/protection.js` (Tablo 41.1, sistem tipi, KAK, SPD).<!-- /geliştirici --> Arayüz: `src/ext/dimension.js`.

## Komutlar ve kullanım

- **BOYUTLANDIR** (KABLOBOYUTLANDIR, OTOBOYUT, AUTOSIZE, CABLESIZING; **Hesap** ve **Elektrik → Tek hat ve pano** menüsü → "Kablo ve koruma boyutlandırması"): ayar ve sonuç penceresi.
  - **Kapsam:** tüm ağ / seçili pano / pano ve alt ağı.
  - **Sınır profili** (`normProfile`): `TR-ETTY` (pano alanlarındaki devre türü ve kaynaktan Σ%e sınırları — İç Tesisler Yönetmeliği değerleri, varsayılan) ya da `IEC` (IEC 60364-5-52 Ek G toplam sınırları). Fransız (NF C 15-100) tabloları kopyalanmadığından ayrı profil yoktur.
  - **PE:** faz kesitine eşit (çok damarlı kablo, varsayılan) / Tablo 54.2 + adyabatik / mevcut değeri koru. **Ek E:** 2009 tablosu ya da AMD1:2024.
  - En çok paralel kablo (varsayılan 4), paralelde en küçük kesit (50 mm²), tek kabloda en büyük kesit (240 mm²), son devre sınırı (2017 / 2005).
  - Kutular: yalnız büyüt (varsayılan; nötr ve koruma iletkeni de küçültülmez), cihazı da boyutlandır (In < Ib ise In = sonraki anma akımı), indirilmiş N (524.2.3), ayrı PE (k Tablo A.54.2), I²t verisi yoksa Ik²·t kabulü, pano düğmesi bu motoru kullansın, Mesajlar'a bulgu, elektrik raporuna ekle.
  - **Koruma** bölümü (pano başına): sistem tipi (boş: üst pano / ağ / kaynaktan), TT topraklayıcı direnci RA [Ω], IT yalıtım izleme (IMD), ana KAK S tipi, SPD tipi / Up [kV] / Uc [V] / bağlantı iletkeni toplam boyu [m]; proje geneli: yapıda yıldırımlık (YKS), kaynak girişinde SPD zorunlu, Uw kategorisi.
  - **Hesapla** sonucu uygulamadan gösterir: satır başına Ib, In, önce / sonra kesit (`n×S/S_PE`), Ö1…Ö4 durumu (hücrenin üstüne gelince bağıntının sayısal açılımı), belirleyici ölçüt, **kilit** kutusu (kesit kilidi), TCC seçicilik özeti. **Uygula** değişiklikleri pano cetveline yazar (kesit, `n`, `Spe`, `SN`, kablo adı; "cihazı da boyutlandır" seçiliyse devrenin ya da tali pano beslemesinin `In` değeri; kilitli ya da yalnız denetlenen satır ve DENETLE girilen `In` ile yargılanır). **CSV** kablo hesap cetvelini kaydeder. Hesaptan sonra bir ayar değişirse eski sonuç uygulanmaz ve kaydedilmez: düğmeye ilk basışta yeni sonuç gösterilir, ikincisinde işlem yapılır.
- **BOYUTLANDIRCSV** (KABLOCETVELI, SIZINGCSV; **Hesap → Sonuç listeleri (CSV / XLSX)** menüsü): kablo hesap cetveli — Ib, Ib kaynağı, In, cihaz, kesit önce/sonra, PE, N, Iz, kθ, kg, %e, Σ%e, Ik maks, Ik1 min, I²t, k²S², kesme süresi ve izin verilen süre, dört ölçüt durumu, belirleyici ölçüt, notlar (`;` ayraçlı, UTF-8 BOM).
- **VCBOYUTMOTOR** (sistem değişkeni, 0/1): 1 iken pano düzenleyicisindeki "Kesitleri boyutlandır" düğmesi (`panel.js sizeCircuits`) bu motoru kullanır (seçili pano kapsamı, kayıtlı ayarlar); 0 iken eski yol (Iz + %e) aynen çalışır. Motor hata verirse eski yola düşülür.
- **Elektrik hesap raporu:** "Elektrik raporuna ekle" işaretliyse "Ek hesaplar" bölümünde kabuller ve bağıntılar, cetvel (Ib, In, Iz, kθ·kg, kesit, %e, Ik1 min, Ö1…Ö4, belirleyici), değişen ya da yetersiz satırların bağıntı açılımları ve seçicilik özeti; yetersiz satırlar "Sonuç" listesine yazılır. Cetvelde önerilen kesit projeye uygulanmamışsa bu yazılır; girilen kesitle sağlanmayan ölçüt, öneri uygulanana kadar "Sonuç" listesinde kalır.
- **Kural paketleri:** `protection` (PROT.*) her zaman; `dimension` (DIM.C1…C4, mevcut kesitlerle denetim) "Mesajlar'a bulgu" açıkken. Bulgular pano / devre başvurusu taşır, Mesajlar paletinde tıklanınca ilgili devreye gidilir.
- **LISP:** `(vc:boyut-ozet)` → özet dizgisi; `(vc:boyut-uygula)` → uygulanan değişiklik sayısı.

## Veri ve kalıcılık

- Ayarlar: proje verisindedir (.vcad). Varsayılanla aynı ayarlar yazılmaz.
- Devre / besleme için ek alanlar: kesit kilidi, paralel kablo sayısı n, S_PE, S_N, THDi3 (%, elle), koruyucunun Ik maks'taki I²t değeri (A²s, elle), TCC eğrisi, yük türü (genel, elektronik, VFD, EV, PV, KGK), KAK S tipi, kompakt şalter seçimi ve Ii (A).
- Pano için ek alanlar: sistem tipi (TN-S, TN-C, TN-C-S, TT, IT), Ra, yalıtım izleme (IMD), IT'de N dağıtımı ve ayrı topraklama, ana KAK S tipi, SPD (tip 1, 1+2, 2, 3; Up, Uc, bağlantı boyu, Uw ve kategori).
- Bu alanlar pano projesiyle birlikte saklanır; ayrıca DXF'e yazılan bir şey yoktur (pano projesi DXF'te taşınmaz).
- `panel.js` artık `n` > 1 olan satırda paralel kabloyu hesaba katar (Iz′ = n·Iz·kθ·kg, gruplamada her kablo ayrı devre; %e ve Zs n·S ile). `n` yoksa sonuçlar önceki sürümle aynıdır.

## Hesap akışı

1. Pano cetvelleri — Ib, In önerisi, %e, Σ%e, Ze, Ik3.
2. Kısa devre: KISADEVRE hesabı varsa her yinelemede çalışma kopyasıyla yeniden yapılır (ağ modeli + tüm etkin **işletme modlarının zarfı**: Ik3 maks'ın en büyüğü, Ik1 min'in en küçüğü). Yoksa pano Ze / Ik3 değerleri. **Kaynak bilgisi:** projede kaynak / trafo verisi yoksa kısa devre hesabı kaynak empedansını 0 alır; bu sonuç kullanılmaz, panoya girilen Ze / Ik3 esas alınır. Trafo girilmeden yazılan S"kQ OG değeridir, kaynak verisi sayılmaz (AG bağlantı noktası ağ modelinde tanımlanır). Ze de girilmemişse (ya da panoda / üst panosunda 0 / eksi ise) otomatik kesme ve kısa devre ısıl dayanımı **KONTROL EDİLEMEDİ** yazılır, "UYGUN" yazılmaz. Hem ağ hesabı hem pano Ze'si varsa **büyük empedans kazanır**; elle girilen Ze ile ağ hesabı arasındaki fark %5'i aşarsa bu, pencerenin sonuç satırında, satır notunda (CSV Notlar) ve raporda yazılır. En büyük akımda (ölçüt 2, seçicilik özeti) ağ hesabı ile pano Ik değerinin büyüğü alınır.
3. Yük akımı: BOYUTLANDIR ve PANO aynı akımı kullanır. Ib, IEC 60364-4-43 433.1'deki tasarım akımıdır ve talep gücünden **anma gerilimiyle** bulunur: Ib = P / (√3·U·cos φ) (üç fazlı) ya da P / (U0·cos φ) (tek fazlı); tali pano beslemesinde en yüklü faz alınır. Tali pano bir işletme modunda başka panonun yükünü de taşıyorsa o modun giriş akımı (YUKAKISI) kullanılır ve modun adı yazılır. YUKAKISI aynı yükü hat sonundaki düşen gerilimle hesapladığından akımı birkaç yüzde büyük bulur (ör. 39,7 A yerine 41,4 A). Bu değer ölçüt 1'in ayrıntısında yazılır, Ib yerine geçmez. Yük akışı 1,05·In değerini, yani en düşük geleneksel açmama akımını (IEC 60947-2; IEC 60898-1'de 1,13·In) aşıyorsa ölçüt 1 "uygun" değil "kontrol edilemedi" olur. Kilitli şalteri çeviren (olamaz) işletme modunun akımı bu denetime katılmaz. PANO aynı akımla aynı sonucu verir (devre ve tali pano beslemesinde `PNL.INLF`, ana şalterde `PNL.MAINLF`). Yük akışının küçük sonucu Ib'yi küçültmez. Ölçüt 4'teki gerilim düşümü de Ib ile hesaplanır; fazörsel düşümü YUKAKISI verir. Sürücülü (VFD) motorda girilen giriş güç katsayısı motorun cos φ değerinden küçükse PANO ve BOYUTLANDIR akımı bu katsayıyla bulur. **Cetveldeki P çizimdeki sembollerin toplamından (ΣGUC) farklıysa** devre, besleme hattı, ana şalter, gerilim düşümü ve üst panolar büyük olan güçle hesaplanır; kesit ve şalter küçük güce göre küçültülmez. Bu devrelerde şalter yetersizse (Ib > In) mevcut kesit de o şaltere göre küçültülmez. Fark, iki değeriyle birlikte pencerenin sonuç satırında, ilgili devrenin ve besleme hatlarının notunda, CSV'de ve raporda yazılır; cetveldeki P değiştirilmez. cos φ girilmemişse yük akışı sonucu olsa da satır "kontrol edilemedi" kalır; yalnız sürücülü motorda yük akışının giriş güç katsayısıyla bulduğu akım kullanılır.
4. Harmonik: HARMONIK penceresinde etiketi `<pano>/<devre>` olan profilin THDi3n'i (aynı devrenin birden çok satırında en büyüğü); devreye elle girilen THDi3 önceliklidir. HARMONIK penceresinde eksik satır varsa geçerli satırlar yine kullanılır; adı başka bir devreyi göstermeyen eksik satır üç fazlı devrelerde ölçüt 1'i "kontrol edilemedi" yapar, kesit ve nötr küçültülmez.
   - Aşırı yük denetimi bütün spektrumun etkin akımıyla yapılır: **Irms = Ib·√(1 + THDi²)** (Ib temel bileşen kabul edilir). Irms > In (ya da Ir) ise satır "yetersiz" olur; "cihazı da boyutlandır" cihazı Irms'e göre seçer. PANO yalnız temel bileşeni denetler; iki değer ayrıntıda ve notta (CSV, rapor) birlikte yazılır. cos φ temel bileşenin değeri sayılır: toplam güç katsayısı girildiyse harmonik iki kez sayılır, sonuç güvenli taraftadır ve notta yazılır. Tali pano beslemesine kendi HARMONIK satırını girin; girilmemişse ve alt devrelerin harmoniği toplandığında ölçüt 1 sağlanmıyorsa besleme "kontrol edilemedi" olur. Gerilim düşümü temel bileşenle hesaplanır.
   - Satırın adı, açıklaması birebir aynı olan **tek** bir devre varsa o devreye bağlanır.
   - Hiçbir devreye bağlanamayan harmonikli satır sonuçta adıyla ve beklenen biçimle (`pano/devre no`, ör. `TP-1/3`) yazılır. Bu satırın harmonikleri bir devrede ölçüt 1'i bozacaksa o devre "uygun" değil "kontrol edilemedi" olur. Tek fazlı devreler de buna dahildir. `thd3` girilmiş devre etkilenmez; tüm harmonikleri 0 olan satır dikkate alınmaz.
5. Her satır için adaylar değerlendirilir, seçim çalışma kopyasına yazılır; besleme kesitleri değişince alt panoların Ze / Ik / Σ%e değerleri değiştiğinden **değişiklik kalmayana dek yinelenir** (en çok 8 kez). Sonuç özgün projeye yalnız **Uygula** ile yazılır.

## Bağıntılar ve standart maddeleri

**Ölçüt 1 — aşırı yük (IEC 60364-4-43 433.1):** Ib ≤ In ≤ Iz ve I2 ≤ 1,45·Iz.
- Iz = n·Iz0·kθ·kg (·kρ gömülüde): Iz0 IEC 60364-5-52 Tablo B.52.2–B.52.5, B.52.10, B.52.12; kθ B.52.14 / B.52.15; kg B.52.17 (paralel kablolar gruplamada ayrı devre: grup = g + n − 1). Eşit paylaşım için paralel kablolar aynı tip, kesit ve boyda olmalıdır (523.7, kabul).
- Tali pano beslemesinde Iz iki panonun ortam koşullarının (sıcaklık, gruplama, döşeme) küçük sonucudur; PANO ile aynı değerdir.
- Kesiti girilmemiş devrede kesit seçilir ve değişiklik olarak yazılır ("önce" sütunu —). Kesit seçilemiyorsa ölçütler "kontrol edilemedi" olur.
- Aşırı yük ayarı olan şalterde (TCC kaydında Ir ≠ In) Ib ≤ In ≤ Iz koşulunda In yerine Ir kullanılır (433.1); yük akışı karşılaştırması da 1,05·Ir iledir. Gövde anma akımı ayrıca yazılır. PANO aynı kuralı uygular; katalog kaydında Ir ≠ In olan ana şalterde de (talep akımı ≤ Ir ≤ besleme Iz′).
- Kesit değişince yük akışı yeni kesitlerle yeniden çözülür. Küçültülen kabloda akım 1,05·In'i aşarsa daha büyük kesit denenir. Mevcut kabloyla da aşılıyorsa kesit bunu çözmez: aranmaz, sonuç "kontrol edilemedi" kalır.
- I2: MCB 1,45·In (IEC 60898-1 8.6.1), kompakt / ETU 1,30·Ir (IEC 60947-2 Tablo 6), gG sigorta If (IEC 60269-1 Tablo 2; In > 16 A için 1,6·In); aM sigorta aşırı yük koruması sağlamaz.
- Harmonik, 3F4T (IEC 60364-5-52 Ek E): 2009 tablosu — I3/Ifaz ≤ %15: faz, k = 1; %15–33: faz, k = 0,86; %33–45: nötr (IN = 3·I3), k = 0,86; > %45: nötr, k = 1. Koşul: Iesas / k ≤ Iz. Aynı düzeltilmiş kapasite Iz,h = k·Iz (nötr esaslıysa nötr akımına göre faz eşdeğeri) In ≤ Iz ve I2 ≤ 1,45·Iz denetimlerinde de kullanılır; harmonik yoksa Iz,h = Iz. AMD1:2024 seçeneğinde Tablo E.52.1 (`harmonics.js annexE2024`). Yüzdenin paydası: 2009'da faz akımının etkin değeri (I3n/Irms), 2024'te temel bileşen (I3n/I1). 2024'te 3'ün katı olmayan harmonikler bir kez eklenir: √((Ib/k)² + I²). Elle girilen THDi3 tablonun kendi yüzdesi sayılır.
- Ib > In ise kablo bunu çözemez: satır "yetersiz" kalır ve not yazılır (ya da "cihazı da boyutlandır").

**Ölçüt 2 — kısa devre ısıl dayanımı (IEC 60364-4-43 434.5.2):** I²t ≤ k²·(n·S)², S_min = √(I²t)/k.
- k: Tablo 43A (Cu PVC 115, XLPE 143; > 300 mm² PVC 103 …; `tcc/overlays.js kValue`). PE: çok damarlı kablo damarı IEC 60364-5-54 Tablo A.54.4 (= faz değerleri), ayrı yalıtılmış PE Tablo A.54.2 (PVC Cu 143 / Al 95, XLPE Cu 176 / Al 116).
- Geçirilen enerji: koruyucunun en geç açma süresi t = tmax(Ik) (TCC modeli, `src/tcc/devices.js`); t ≥ 0,1 s ise I²t = Ik²·t (adyabatik bağıntı t ≤ 5 s'de geçerli; daha uzun sürelerde ölçüt 1 kapsar). t < 0,1 s ise cihazın I²t verisi (log-log ara değer) ya da PANO'da devreye / beslemeye girilen I²t (PANO'daki enerji sınıfı 3 kanıtlı üst sınır verir); veri yoksa kanıtlı üst sınıra bakılır (aşağıda); o da k²S²'yi aşıyorsa **KONTROL EDİLEMEDİ** — kesiti büyütmez. İsteğe bağlı "Ik²·t kabulü" açılırsa kesit bu tahminle büyütülür, ama tahmin gerçek enerjinin ne üst ne alt sınırıdır: sonuç yine **KONTROL EDİLEMEDİ** kalır.
- I²t verisi olmayan cihazda üst sınır (akım sınırlama sayılmaz): I²t = (m + n)·Ik²·tb ≤ 2·Ik²·tb. κ ≤ 1,8 iken m + n < 2 (IEC 60909-0); daha büyük κ (büyük trafonun hemen yanı) bu sınırın dışındadır. tb: otomatik sigortada 0,1 s (IEC 60898-1 Tablo 7) → 0,2·Ik²; standart modelli kompakt şalterde 0,2 s (IEC 60947-2) → 0,4·Ik². Örnek: 2,5 mm² Cu PVC (k²S² = 82 656 A²s) otomatik sigortayla Ik ≈ 640 A'e kadar kanıtlıdır.
- Üst sınır yalnız cihazın kesin olarak ani açtığı ve Ik'yi kesebildiği yerde geçerlidir. Şu durumlarda sonuç "yeterli" olmaz, **KONTROL EDİLEMEDİ** yazılır: kesme kapasitesi (Icn) boş ya da Ik'den küçük (art koruma programda denetlenmez); kompakt şalterde Ii girilmemiş; Ik ani açma sınırının altında ve süre standart noktalar arasındaki ara değer; paralel kablolardan yalnız birindeki arızada tek kablonun dayanımı yetmiyor (434.4); küçük kesitli nötr yetmiyor; hat sonundaki faz–nötr kısa devresinde ani açma kanıtlanamıyor (özellikle TT); eğri tanınmıyor; K ya da Z eğrisinde üretici eğrisi (ya da ilgili akımları kapsayan I²t verisi) yok, çünkü ani açma eşiği standartta tanımlı değildir.
- **Bütün akım aralığı:** arıza hattın her yerinde olabilir. "Yeterli" yalnız iki uçtaki akımla verilmez; hat sonundaki en küçük faz–nötr ve toprak arızası akımından devre başındaki en büyük Ik'ye kadar her akımda kanıt aranır ve kanıtlanan aralık satırda yazılır. Cihazın I²t verisi arada tepe yapıyorsa o akım gösterilir. TT'de toprak arızası akımı ayrı aralıktır; faz–nötr kısa devresi Ze ile değil Ik'den bulunur.
  - Kanıtlar: I²t ≤ 2·Ik²·tb aralığın en büyük akımında, girilen I²t noktaları kendi aralıklarında, enerji sınıfı 3 ve 2,55·In noktası sabit üst sınır olarak, t ≥ 0,1 s eğrisi iki komşu noktanın büyük akımı ve uzun süresiyle. İlk I²t noktasının altında yalnız süre sınırı geçerlidir.
  - Üç fazlı devrede hat sonundaki iki faz kısa devresi de aranır: √3/2·0,9·U0/Zfaz. Trafonun yanında, kısa kabloda faz–nötr akımından küçüktür.
  - Faz–nötr kaynak döngüsü TN'de Ze'den büyük alınmaz (üst beslemede nötr PE'den küçükse Ze, faz + nötr direncinin faz + PE direncine oranıyla büyütülür). TT'de 2·1,28·1,1·U0/Ik (iletken sıcak), küçük nötrde bu da (1 + S/SN)/2 ile çarpılır. Akımı hesaplanmamış ikinci kaynak (jeneratör, KGK) varsa sonuç **KONTROL EDİLEMEDİ** olur; TT'de hesaplanmış ikinci kaynakta da faz–nötr akımı Ik'den bulunamaz.
  - Tek bir I²t değeri yalnız ani açtığı bilinen cihazda geçerlidir: Ii girilmemiş kompakt şalterde ve ürün eğrisi olmayan K / Z'de kanıt sayılmaz. Yok sayılan eğri noktaları (tek nokta) da ürün eğrisi yerine geçmez. Değer tek bir şalterindir: "In A" otomatikken ya da kesme kapasitesi (Icn) bilinmezken de kanıt sayılmaz.
- PE yalnız Ik3 için yetersizse hata verilmez: Ik3 PE'den geçmez. Toprak arızası akımıyla da yetersizse uygunsuzluktur.
- Motor devresinde aM sigorta varsa ölçüt 1 "kontrol edilemedi" olur (aşırı yükü termik röle keser); başka devrede uygunsuzluktur.
- Cihaz kaydında enerji sınıfı 3 girilmişse (B / C, In ≤ 63 A) EN 60898-1 Ek ZA sınırı da kullanılır; D eğrisinde sınır yoktur. Sınırın k²S²'yi aşması uygunsuzluk değildir. Sigortanın standart kapı ve erime öncesi I²t değerleri alt sınırdır, kullanılmaz.
- Denetim noktaları: devre başı Ik maks (bara Ik3 / Ik2 / Ik1 maks'ın en büyüğü ya da pano Ik), daha küçükse ve yalnız orada yetersizse motorsuz Ik, ve devre sonu Ik1 min.
- PANO aynı yargıyı aynı işlevle verir (`PNL.WST`, `PNL.WSTUNK`; ayrıntı: [pano-tutarlilik](pano-tutarlilik.md)).

**Ölçüt 3 — otomatik kesme (IEC 60364-4-41 411):**
- İzin verilen süre: Tablo 41.1 (AC) — 50 < U0 ≤ 120 V: TN 0,8 s / TT 0,3 s; 120 < U0 ≤ 230 V: 0,4 / 0,2 s; 230 < U0 ≤ 400 V: 0,2 / 0,07 s; U0 > 400 V: 0,1 / 0,04 s. Kapsam (411.3.2.2, AMD1:2017): prizli son devrede In ≤ 63 A, diğer son devrede In ≤ 32 A (2005 baskısı: ≤ 32 A). Dağıtım devresi ve sınır üstü son devre: TN 5 s (411.3.2.3), TT 1 s (411.3.2.4). IT ikinci arıza: açık iletken bölümler birlikte topraklıysa TN, ayrı ise TT sütunu.
- Koşul (TN 411.4.4; KAK'sız TT 411.5.4): Ik1 min ≥ Ia(t) — eşdeğeri Zs·Ia ≤ U0 (burada cmin ile: Zs·Ia ≤ cmin·U0). Ia(t): TCC modelinde en geç açma süresi ≤ t olan en küçük akım; **MCB'de ani açma üst sınırı** (B 5, C 10, D 20·In — IEC 60898-1; K 14,4, Z 3,6·In — üretici belgelerindeki en yüksek değer; ısıl bölgenin ara biçimi standartla tanımlı olmadığından güvenli taraf); **kompakt şalterde (125 A üstü) 1,2·Ii** (IEC 60947-2, tolerans %20; Ii girilmemişse 10·In kabul edilir ve satırda yazılır).
- Ik1 min (aday kesitle): Ik1 = cmin·U0 / (Zb + Zkablo), Zb = cmin·U0 / Ik1min,bara (kısa devre hesabı) ile pano Ze'sinin büyüğü; Zkablo = √(Rk² + Xk²), Rk = c·L/(k·n·S) + c·L/(k·n·S_PE), c = 1,2 (PVC, ~70 °C) / 1,28 (XLPE/EPR, 90 °C)<!-- geliştirici --> (`ampacity.js hotFactor`, `panel.js loopCheck` ile aynı)<!-- /geliştirici -->, k = 56 (Cu) / 35 (Al); Xk = 2·x·L/(1000·n) (faz + PE döngüsü, L metre, x pano alanı Ω/km, varsayılan 0,08). Zb ile Zkablo'nun açıları bilinmediğinden büyüklükleri aritmetik toplanır: |Zb| + |Zkablo| ≥ |Zb + Zkablo| → Ik1 min düşük, otomatik kesme denetimi güvenli tarafta. IT ikinci arıza döngüsü de aynı Zkablo ile hesaplanır. cmin = 0,90 (IEC 60909-0:2016 Tablo 1, +%10 gerilim toleranslı AG; `ampacity.js CMIN`).
- KAK seçeneği: TN-S / TN-C-S'de Zs·IΔn ≤ U0 (411.4.5); TN-C'de KAK kullanılamaz; TT'de RA·IΔn ≤ 50 V (411.5.3; RA pano alanı); TT'de KAK yoksa aşırı akım cihazı ancak Zs·Ia ≤ U0 sağlanırsa (411.5.4) — motor bunu "yetersiz" sayar.
- IT ikinci arıza (411.6.4): 2·Ia·Zs ≤ U (N dağıtılmamış) ya da ≤ U0 (N dağıtılmış); Zs pano Ze alanından (girilmemişse kontrol edilemedi).

**Ölçüt 4 — gerilim düşümü:** %e = 100·c·I·(R cosφ + X sinφ)/U, c = √3 (3F) / 2 (1F), R = L/(k·n·S), X = x′·L/(1000·n) (`calc.js`). Koşullar: devre %e ≤ devre türü sınırı ve kaynaktan Σ%e = pano girişi Σ%e + devre %e ≤ toplam sınır. `IEC` profili (IEC 60364-5-52 Ek G, bilgi amaçlı): kamu AG beslemesi aydınlatma %3 / diğer %5, özel trafo %6 / %8 (toplam; devre sınırı uygulanmaz).

**PE (IEC 60364-5-54):** Tablo 54.2 (aynı malzeme): S ≤ 16 → S; 16 < S ≤ 35 → 16; S > 35 → S/2 (standart kesite yukarı yuvarlanır). Adyabatik (543.1.2): S_PE ≥ √(I²t)/k_PE. "Tablo" kipinde S_PE = max(Tablo 54.2, adyabatik), en çok S.

**N (IEC 60364-5-52 524.2):** tek fazda N = faz. Çok fazda N, faz kesiti Cu > 16 / Al > 25 mm², I3 ≤ %15 ve "indirilmiş N" seçiliyse max(16 | 25, S/2) olabilir (524.2.3; nötrün aşırı akım koruması ayrıca değerlendirilmelidir). Aksi halde N = S.

Kablodaki nötr, BOYUTLANDIR'ın yazdığı değerden ya da kablo adından okunur: "NYY 3x25+16+25" adında N = 16 mm². PANO, BOYUTLANDIR, yük akışı ve kayıp hesabı aynı değeri kullanır; tali pano beslemesinde de böyledir. Yalnız nötr değişse de satır değişmiş sayılır, kablo adı yenilenir; pencerede kesitin yanında "N 16" yazar.

**Arama ve belirleyici ölçüt:**
- Adaylar n = 1…nmax ve S artan sırada; n = 1'de S ≤ "tek kablo en büyük S", n > 1'de S ≥ "paralel en küçük S".
- "Yalnız büyüt": mevcut yapılandırma tüm ölçütleri sağlıyorsa korunur; aday toplam kesiti (n·S) mevcuttan küçük olamaz. Nötr de küçültülmez: "İndirilmiş N" açık olsa bile yeni kablonun toplam nötr kesiti kablodakinden küçükse nötr tam alınır.
- Hiçbir adayla sağlanamayan ölçüt varsa (ör. besleme empedansı çok yüksek: otomatik kesme), o ölçüt yok sayılarak diğerlerini sağlayan ilk aday seçilir ve not yazılır ("koruma cihazını, eğriyi, KAK'ı ya da besleme empedansını gözden geçirin").
- Belirleyici ölçüt: her ölçütün tek başına sağlandığı ilk aday sırası; en geç sağlanan ölçüt seçimi belirler ("en küçük kesit": ilk aday tümünü sağlıyor).
- Kilitli (`sizeLock`) ya da Iz tablosu olmayan (Al iletken, 60 °C kauçuk, elle Iz) satırlar yalnız denetlenir.
- Standart dizide olmayan mevcut kesit (ör. elle yazılmış 1 ya da 0,75 mm²) boyutlandırılır: tüm ölçütleri sağlasa bile standart dizideki bir kesite (yalnız büyüt kipinde mevcuttan küçük olmayan) getirilir.
- Performans: gerilim düşümü (Σ%e — üst panoda sınır zaten aşılmışsa) ve otomatik kesme kesit büyüdükçe iyileşir; en büyük adayla (en çok paralel × en büyük kesit) sağlanmıyorsa bu ölçütler baştan "sağlanamaz" sayılır ve arama diğer ölçütler sağlanınca durur. Yalnız denetim çalışmasında (kural paketi) seçicilik özeti hesaplanmaz.

**Seçicilik özeti (TCC, `src/tcc/coord.js evaluatePair`):** pano ana şalteri ↔ her devre cihazı ve üst panodaki çıkış ↔ tali pano ana şalteri; Ik maks = bara Ik3 maks (ya da pano Ik). Barayı besleyen ek kaynağın verisi eksikse bu akım yalnız alt sınırdır: "tam seçici" yazılmaz, eksik kaynak ve alanı söylenir. Tam / kısmi / yok; 80 ms altı çakışmalarda üretici seçicilik tablosu gerekir (bkz. [tcc](tcc.md)). PANO, hesap raporu ve BOYUTLANDIR aynı çifte aynı yargıyı verir: gecikmeli bölgede bantlar örtüşüyorsa o akımdan sonra seçicilik güvencesi yoktur; iki hesap ayrılırsa temkinli olan yazılır. Özetin altında seçici olmayan, kısmen seçici, değerlendirilemeyen ve kabulle tam çiftler adıyla yazılır (pencere, rapor, AG tasarım özeti).

## Koruma kural paketi (`src/net/protection.js`)

| Kod | Şiddet | Kural |
|---|---|---|
| PROT.RCDTYPE | hata | Devre KAK tipi yük türünün gerektirdiğinden düşük (AC < A < F < B). VFD 3F → B, 1F → F; EV şarjı → B ya da A + 6 mA DC algılama (IEC 60364-7-722, IEC 62955); FV evirici → B (evirici beyanıyla A); elektronik / genel → A (IEC 60364-5-53 531.3.3, doğrulanmalı). Yük türü yalnız açıklamadan tahmin edilmişse ("inverter klima", "şarj ünitesi", "sürücü"), FV eviricide ve açıklamasında RDC-DD / 6 mA yazan araç şarjında A ya da F tipi için sonuç hata değil "kontrol edilemedi"dir |
| PROT.RCDAC | uyarı | AC tipi KAK (yalnız sinüs kaçak akım) |
| PROT.RCDSEL | uyarı | Ardışık KAK: üst KAK S tipi değil ya da IΔn üst / IΔn alt < 3 (ana KAK ↔ devre KAK'ı; tali pano ana KAK'ı ↔ üst pano ana KAK'ı) |
| PROT.RCDUPTYPE | hata | Ana KAK tipi, alt devrelerin (tali panolardakiler dahil; ayırma trafosunun arkasındaki IT bölümü hariç) gerektirdiği F / B tipinden düşük (DC kaçak akımı üst KAK'ı körleştirir); alt devrenin gereği tahminse "kontrol edilemedi" |
| PROT.TNC_RCD | hata | TN-C bölümünde KAK (411.4.5) |
| PROT.TNC_PEN | hata / kontrol edilemedi | PEN kesiti Cu < 10 / Al < 16 mm² (IEC 60364-5-54 543.4.1): TN-C devreleri ile PEN taşıyan pano beslemesi (TN-C pano; PEN'in ayrıldığı TN-C-S pano; TN-C panodan beslenen TN-S pano). Kesit S_PE alanından, boşsa kablo adından okunur (3x50+25 → 25); ikisi de yoksa ya da hat bara kanalıysa "kontrol edilemedi". Beş damarlı kabloda ve TN-C-S panonun üç damarlı tek fazlı beslemesinde (L + N + PE) N ve PE ayrı sayılır. BOYUTLANDIR bu hatlarda PEN'i en küçük kesitin altında seçmez |
| PROT.TT_RA | hata / kontrol edilemedi | TT: RA·IΔn > 50 V (411.5.3); RA girilmemiş |
| PROT.TT_NORCD | uyarı | TT'de devrede ve panoda KAK yok (411.5.4) |
| PROT.IT_IMD | hata | IT bölümünün başladığı panoda (kök ya da TN / TT panodan beslenen) yalıtım izleme yok (411.6.3.1) |
| PROT.SPD_MISSING | uyarı | Kaynak girişinde SPD yok (YKS varsa ya da "SPD zorunlu") (IEC 60364-4-44 443.4, doğrulanmalı) |
| PROT.SPD_TYPE | hata | YKS var, kaynak girişinde Tip 1 / 1+2 değil (IEC 60364-5-53 534.4, doğrulanmalı) |
| PROT.SPD_UP | hata / kontrol edilemedi | Up + ΔU(bağlantı) > Uw; ΔU ≈ 1 kV/m (kabul); Uw: IEC 60364-4-44 Tablo 443.2 (230/400 V: I 1,5, II 2,5, III 4, IV 6 kV) |
| PROT.SPD_LEAD | uyarı | Bağlantı iletkenleri toplam boyu a + b > 0,5 m (534.4.8, doğrulanmalı) |
| PROT.SPD_UC | hata | Uc < 1,1·U0 (TN / TT) ya da < √3·U0 (IT) |

Sistem tipi çözümü: panoda girilen > ağ modelindeki bara > üst pano > kaynak / proje sistemi > TN-S (kabul; raporda "kabul" yazılır).

`dimension` paketi (DIM.C1 dimfail, DIM.C2 dimfail, DIM.C3 hata, DIM.C4 dimfail) mevcut kesitlerle dört ölçütü denetler; yalnız "yetersiz" durumlar bulgu olur (kontrol edilemeyenler yazılmaz).

Yük türü kestirimi (yük türü seçilmemişse açıklamadan): "frekans", "inverter", "VFD", "hız kontrol", "soft start" → frekans çevirici; "sürücü" yalnız aydınlatma / LED / armatür bağlamında değilse frekans çevirici sayılır ("LED sürücü" elektronik yüktür). Elektrikli araç: "şarj", "elektrikli araç", "wallbox" ya da büyük harfle ayrı sözcük "EV" (Türkçe "ev" = konut; tümü büyük harfli açıklamada tek başına "EV" tanınmaz). Belirsiz durumda devrenin yük türü seçilmelidir.

**Paralel kablo metrajı:** `n` > 1 olan devre ve besleme hatlarında METRAJ (`src/boq.js`) ve maliyet (`src/boqcost.js`) kablo boyunu n·L olarak toplar; ağ modeli (`src/net/model.js`) devre dallarına `n`'i taşır (yük akışı ve kısa devre paralel kabloyu görür).

## Kabuller ve sınırlar

- Standart metni kopyalanmamıştır; tablolar sayı olarak yeniden yazılmış, madde numaraları kaynak olarak verilmiştir. "(doğrulanmalı)" işaretli maddeler baskıya göre değişebilir.
- Üretici verisi (eğri, I²t, seçicilik tablosu) içermez; MCB / kompakt / ETU modelleri standart noktalarından türetilir (`data/tcc/tolerance-presets.json`). t < 0,1 s bölgesinde I²t için üretici verisi gerekir.
- Kablo döngü empedansında reaktans x (Ω/km, pano alanı) ile hesaba katılır; besleme ve kablo empedanslarının büyüklükleri toplanır (güvenli taraf); c sıcaklık kabulü (PVC 1,2; XLPE/EPR 1,28) PANO hesabıyla aynıdır. Kısa devre hesabının (KISADEVRE) θe = 80 °C (XLPE/EPR 90 °C) kabulüyle küçük farklar olabilir.
- Iz yalnız bakır ve IEC tablolarındaki döşeme yöntemleri için hesaplanır; Al ve kauçuk kablolarda kesit seçilmez, yalnız denetlenir.
- Ekonomik kesit (IEC 60287-3-2) ve yangında fonksiyon dayanımı bu birimde yoktur.
- TN-S çok kaynaklı sistemde 4 kutuplu şalter / CEP kuralı ve motor yol verme koordinasyonu (IEC 60947-4-1) bu pakette değildir.
- DC (FV dizi) SPD ve kablo seçimi `GESDC` komutundadır; bu paket yalnız AC SPD kurallarını içerir.
- Seçicilik özeti eğri karşılaştırmasıdır; kesin değerlendirme üretici seçicilik tablosuyla yapılmalıdır.

## Bara kanalı satırları

- Bara kanalı olan satır yalnız denetlenir, kesit önerilmez. Akım taşıma In, gerilim düşümü ve döngü R′ / X′, kısa devre dayanımı Icw²·tcw değerinden bulunur; satırda kalmış eski kablo kesiti kullanılmaz.
