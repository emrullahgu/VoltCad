# Pano hesabında tutarlılık ve denetimler

Pano cetveli, boyutlandırma, kısa devre, kayıp, metraj, maliyet ve hesap raporu aynı proje verisini kullanır. Bu belge, modüller arasındaki ortak kuralları ve hesabın hangi durumda sonuç vermediğini açıklar.

Kod: `src/panel.js`, `src/cabletext.js` (kablo adı), `src/feedvd.js` (dengesiz besleme düşümü), `src/rules/panel-rows.js` ve `src/rules/panel-level.js` (denetimler), `src/electrical.js` (çizimden aktarım). Testler: `tests/senaryo-elektrik.test.js` (6 daireli konut ve küçük sanayi tesisi; beklenen değerler testin içindeki el bağıntılarıyla hesaplanır).

## Komutlar

| Komut | İş |
|---|---|
| `PANO`, `PANEL`, `TEKHAT` | Pano cetveli penceresini açar: devreler, besleme, ana şalter, denetim sonucu, tek hat şeması ve cetveli çizime yerleştirme |
| `DEVRE`, `CIRCUIT`, `LINYE`, `DEVREATA` | Seçilen priz ve armatür sembollerini bir panonun devresine bağlar: pano, devre no ve sembol başına güç sorulur; güzergâh ve etiket çizilir, güç ve boy cetvele aktarılır |
| `SEMAGUNCELLE`, `SEMAYENILE`, `UPDATEDIAGRAMS` | Çizimdeki eskimiş tek hat, cetvel, kolon şeması, KORUMA grafiği, FV tek hat şeması ve pano ön görünüşünü yerinde yeniden çizer |
| `METRAJ`, `BOQ`, `KESIF` | Kablo boyları, şalt malzemesi ve sembol adetlerini listeler |

## Tek fazlı yükler ve üst pano

- Tali panonun faz payları üst panoya taşınır. Altı dairenin tümü L1'e bağlıysa ana şalter L1'de toplanan akımla seçilir.
- En yüklü faz akımı, fazın kendi görünür gücünden (Σ P/cosφ) bulunur; panonun ortalama cosφ değeri kullanılmaz. Fazdaki akımlar aritmetik toplanır (güvenli taraf).
- Besleme satırındaki **%e** dengeli yük içindir. Σ%e sınırı ayrıca **en yüklü fazda**, nötr akımının düşümüyle birlikte denetlenir (`PNL.VDUNB`). Her fazın düşümü o fazdaki devrelerin kendi P ve Q toplamından hesaplanır (farklı cos φ'ler tek cos φ'ye indirgenmez). Nötr kesiti faz kesitine eşit alınır.
- CSV, hesap raporu ve pencerede Σ%e sütunu sınırla karşılaştırılan (en yüklü faz) değerdir; raporda faz adı ve dengeli yükteki değer ayrıca yazılır.
- Tali panonun yükü eksikken şalteri kendiliğinden seçiliyorsa besleme satırında otomatik kesme ve kısa devre dayanımı "kontrol edilemedi" olur: seçilen anma akımı yalnız alt sınırdır.
- Üst panodaki "→" satırı ile tali panonun beslemesi aynı kablodur; iki yerde aynı %e ve düşük olan Iz′ kullanılır. Kayıp, pano ısıl hesabı, pano yerleşimi ve kablo listesi de en yüklü faz akımını kullanır.

## Ana şalter önerisi

- Öneri üç akımın en büyüğünden bir üst standart anma akımıdır: üç fazlı talep akımı, en yüklü faz akımı (ikisi de ks uygulanmış) ve **en büyük tek devre akımı** (ks uygulanmamış). ks devreler arasındaki eşzamanlılıktır, tek devrenin kendi akımını azaltmaz.
- Örnek: L1'de tek devre 2,1 kW, cos φ 0,9 → Ib = 10,1 A. ks = 0,7 ile faz talebi 7,1 A'dır; öneri 10 A değil 13 A'dır.
- Elle girilen ana şalter devre akımından küçükse hata (`PNL.MAIN`), en büyük çıkış korumasından küçükse uyarı (`PNL.MAINCB`) verilir. İkinci durumda öneri değişmez: o devre tam yüklenince önce ana şalter açabilir.
- Besleme kablosunun akım taşıma denetimi (In ≤ Iz′) önerilen ya da girilen ana şalter değeriyle yapılır.
- Açma eğrisi seçilmemişse ana şalter ve besleme koruması pencerede, hesapta ve raporda **C**, son devre **B** alınır.
- Pano gerilimi boşsa talep akımı, ana şalter ve gerilim düşümü hesaplanmaz; "kontrol edilemedi" yazılır.

## Boş alanlar ve pencere yenileme

- Açık çizim yokken PANO önceki oturumun panolarını gösterirse pencerenin başında hangi çizime ait oldukları yazar.
- Sayı kutuları masaüstünde arayüz dilinin ondalık ayracını gösterir; nokta da virgül de yazılabilir (`3,75` ve `3.75` aynı değerdir). Ayracı nokta olan dillerde bütün olarak yapıştırılan `12,500` metin kutularındaki gibi 12500 okunur; elle yazılan virgül hemen noktaya döner.
- Boş bırakılan sayı alanı 0 sayılmaz ve boş kalır; hesaplanamayan değer "—" gösterilir.
- Hesap yenilenirken hata oluşursa eski sonuç ekranda kalmaz: sonuç kutusunun yerine hata yazılır.
- Hesap ayarı olan alanlar (ör. yük akışı sınırları) boşaltılınca varsayılan değer alana geri yazılır; ekrandaki değer hesabın kullandığı değerdir.
- **Fazları dengele** dengesizliği azaltamıyorsa hiçbir devreyi değiştirmez ve bunu bildirir.

## Kablo adı ve hesap kesiti

- Kablo adı yazılınca kesit, koruma iletkeni, paralel sayısı ve malzeme hesaba alınır: `NYY 3x95+50`, `2x(5x120)`, `NAYY 4x150`.
- Tek damarlı takımın yanındaki küçük iletken de okunur: `3x(1x240)+1x120` ve `NYY 4x95 + H07V-K 1x50` adlarında koruma iletkeni 120 ve 50 mm²'dir. `4C x 95`, `NYCWY 3x95 SM/50` ve Kiril harfli `5х16` yazımları da tanınır.
- Anlaşılmayan ad tahmin edilmez (`3,5x95`, `3x12 AWG`, `NYY 4x16 + NYM 3x2,5`, iki kabloya tek koruma iletkeni yazan `2x(4x120)+1x120`): PANO penceresi bunu söyler, hesap S alanındaki kesitle sürer.
- Ad paralel sayısını artık taşımıyorsa (`2x(5x120)` → `5x120`) n de 1 olur. `(2 damar)` gibi başka parantezler paralel sayısı değildir. Tek damarlı kablo adı (`NYY 1x240`) çok damarlıya çevrilmez; `4x1x240` ve `3x NYA 1x240` tek devrenin takımıdır, paralel sayılmaz. Tip kodu başta olmasa da malzeme okunur (`2x NAYY 4x150` → Al).
- Kesit seçilince ad da değişir (`NYY 3x95+50` → `NYY 3x120+70`); azaltılmış koruma iletkeni hesapta da IEC 60364-5-54 Tablo 54.2'ye göre yenilenir. Hesaptaki paralel sayısı adda yazmıyorsa tek hat, cetvel ve rapor ada "(2 paralel)" ekler. Faz 3F yapılınca damar sayısı 5 olur.
- Hattın ürünü değişince (ad, S, katalog kaydı, BOYUTLANDIR) elle girilen Iz′ silinir ve bildirilir; eski katalog kaydının bağı da kalkar. Yoksa önceki ürünün akımıyla "Uygun" çıkar, katalog listesi ve yük akışı önceki ürünü alırdı. Aynı adın yeniden yazılması ve gerilim eki (`0,6/1 kV`) değişiklik sayılmaz. n ya da faz sayısı (1F / 3F) değişince de Iz′ yeniden girilir. Döşeme yöntemi değişince girilen Iz′ korunur; değeri siz denetleyin.
- Döşeme şekli değişince elle girilen Iz′ silinmez (kablo aynıdır), ama değerin eski döşemeye ait olduğu devre numarasıyla bildirilir.
- Başka yoldan gelen veride ad ile hesap farklıysa pano hata verir (`PNL.CABLE`) ve metraj notunda hat yazılır. Program hangisinin doğru olduğuna karar vermez.

## Sonuç verilmeyen durumlar

- Aynı adlı iki pano varsa proje hesabı, metraj ve rapor yapılmaz; hangi adın yinelendiği yazılır. Kural denetimi diğer panoları denetler.
- Sayı olmayan güç ya da uzunluk, 0–1 dışında cos φ, seçilmemiş faz, girilmemiş kesit, eksi değer ve uygun anma akımı bulunmayan akım "Uygun" sayılmaz (`PNL.DATA`). Hat boyu 0 ise gerilim düşümü ve otomatik kesme kontrol edilemedi uyarısı verilir (`PNL.LEN`). Paralel kablo sayısı tam sayı olmalıdır.
- Hesabın olduğu gibi kullanamadığı pano değerleri (ks, ana şalter In, %e sınırları, kök beslemenin kablo sayısı) `PNL.PDATA` ile adıyla yazılır; pano "Uygun" sayılmaz. Boş alan varsayılan demektir.
- Proje trafosunun beslediği kök panoların toplam talebi trafo gücüyle karşılaştırılır. Aktif güç Sr değerini aşıyorsa hata (`PNL.TRAFO`), yalnız görünür güç aşıyorsa "kontrol edilemedi" (`PNL.TRAFOQ`; sonuç kompanzasyona bağlı) yazılır. Panolar arası eşzamanlılık uygulanmaz. AGMODELI içinde ek trafo varsa aynı barada birleşen trafolar (paralel, kapalı kuplaj) birlikte sayılır: toplam talep toplam trafo gücüyle karşılaştırılır. Yükün trafolar arasında dağılımını YUKAKISI verir. Ağ modelinde ek kaynak ya da kuplaj varsa aynı denetim, hesaba katılan her işletme modunda da yapılır: bir trafo devre dışı, kuplaj kapalıyken kalan trafonun taşıdığı talep de Sr ile karşılaştırılır. Normal bağlantı ile en ağır moddan ağır olanı bir kez yazılır; moddan geliyorsa iletide modun adı geçer. O modda aynı baraya jeneratör, KGK ya da depolama da bağlıysa pay bilinmez ve kesin aşım yazılmaz. FV üretimi talepten düşülmez. Moddaki talep PANO değerlerinden toplanır; yük akışı o modda çözülemese de denetim yapılır. Grupta AG şebeke bağlantısı ya da gücü girilmemiş trafo varsa kesin aşırı yük yazılmaz: talep, gücü bilinen trafoların toplamını aşıyorsa "kontrol edilemedi" (`PNL.TRAFOQ`) yazılır.
- AGMODELI içinde pano, proje kaynağından başka bir kaynaktan da (jeneratör, KGK, depolama, ikinci trafo ya da şebeke; doğrudan, üst panosundan ya da kuplajla) beslenebiliyorsa otomatik kesme bütün etkin işletme modlarının en küçük Ik1 değeriyle (KISADEVRE zarfı) denetlenir. Jeneratör, KGK ve depolama için yalnız onların şebekesiz beslediği bir mod sayılır. Böyle bir mod tanımlı değilse ya da kaynak verisi eksikse, aşırı akım cihazıyla sağlanan kesme "kontrol edilemedi" olur (`PNL.LOOPUNK`; kaynak adı köşeli ayraçta yazılır). PANO ve BOYUTLANDIR aynı kuralı kullanır<!-- geliştirici --> (`src/net/protection.js` altUnproven)<!-- /geliştirici -->. Başka kaynağın döngüsü az da olsa büyükse o kullanılır; aşağıdaki %5 payı yalnız uyuşmazlık uyarısı içindir. Ağ hesabı yapılamazsa kesme kapasitesi de "kontrol edilemedi" olur; proje kaynağının akımı tek başına Icn'i aşıyorsa sonuç yine uygunsuzdur. KAK ile kesilen devre bu kuralın dışındadır; FV sayılmaz. IT sistemde zarf ikinci arızayı içermediğinden sonuç her zaman elle doğrulanır.
- Yalnız yedek devresi olan pano (P = 0, açıklama "Yedek"), hat boyu girilmiş olsa da "tümü sağlanıyor" sonucunu almaz: pencere, CSV ve rapor denetimin yapılmadığını yazar; TESISATDENETIM bu satırları denetlenen satır saymaz. Yedek devrenin kendi satırında sonuç "—"dir; eksik ya da uygunsuz değeri varsa o yazılır.
- Cetvel çizimle uyumsuzsa CSV'nin devre satırlarında da "Uygun" yazılmaz, "Kontrol edilemedi" yazılır; uygunsuz satır uygunsuz kalır.
- Kompakt şalterde Ii girilmemişse 10·In kabul edilir. Bu kabul PANO sonucunda, CSV'de, çizilen cetvelde ve BOYUTLANDIR'ın 3. ölçütünde ilgili devrelerle yazılır.
- Seçicilikte üst cihaz olan kompakt şalterin Ii değeri girilmemişse en düşük ayar (C eğrisi alanında 6,25·In, −%20 ile 5·In) esas alınır. Tipi elle MCCB seçilen ana şalter için de geçerlidir. Kabul, tam ve kısmi seçicilik metninde yazılır.
- Seçicilik PANO, BOYUTLANDIR, TCC ve ARIZASIM'de aynı cihazla değerlendirilir: satırın TCC eğrisi, yoksa katalog kaydı, yoksa pano alanları. Panoya girilen Ii kaydın ayarının yerine geçer. Kayıt uygulandıktan sonra tür ya da eğri değiştirilirse ya da kayıt bu bilgisayardaki katalogda yoksa kayıt kullanılmaz, pano alanları geçerlidir; PANO (pencere, CSV, çizilen cetvel, rapor), KURALDENETIM (`PNL.RECORD`) ve BOYUTLANDIR bunu cihaz başına bir kez yazar. Kaydı bulunamayan ana şalterde eski sürümün kendiliğinden yazdığı 10·In girilmiş Ii sayılmaz. PANO, kaydı kullanılan cihazı metinde adıyla yazar.
- Elektronik açma birimi (ETU) kaydında tek değeri olmayan ayar (`tr`, `Isd`, `tsd`, `Ii`) için en olumsuz uç alınır: üst cihazda en küçük, alt cihazda en büyük değer. Kayıtta hiç yazılmamışsa ön ayar adımlarının uçları kullanılır; `null` yazılan bölge kapalıdır. Kabul edilen aralık seçicilik metninde yazılır; TCC penceresinde ayar girilince kabul biter.
- Otomatik kesmedeki Ia, en büyük hat boyu ve motor kalkışındaki ani açmama sınırı da aynı cihazdan bulunur: TCC eğrisi, yoksa katalog kaydı, yoksa eğri ve Ii alanları. PANO ile BOYUTLANDIR aynı Ia'yı kullanır; kaydı kullanılan devreler sonuçta, CSV'de ve raporda Ia ile yazılır. Kaydın geçerli eğrisi yoksa (ör. noktaları girilmemiş sigorta) ve KAK da kesmiyorsa sonuç "kontrol edilemedi"dir.
- Termik-manyetik kompakt şalterde ısıl eğrinin 6·Ir noktası (`t6`) girilmemişse Ia = 1,2·Ii alınır: ısıl bölgenin biçimi üretici verisi değil kabuldür, daha küçük bir Ia'ya dayanak olmaz.
- Kesme kapasitesi panonun Icn alanıyla denetlenir. Bir devrenin, tali pano çıkışının ya da ana şalterin katalog kaydındaki Icn / Icu daha küçükse o değer kullanılır ve cihaz yazılır; daha büyükse pano alanı geçerli kalır. GESBAGLANTI (üretim katkısı) ve asistanın kısa devre aracı da aynı değeri kullanır. Pano alanı 200 kA üstündeyse (A olarak yazılmış) kayıttaki küçük değer sonucu "uygun" yapmaz.
- Ağ modelinde ek kaynak ya da kuplaj varsa PANO, KISADEVRE'nin etkin işletme modlarındaki en büyük Ik3'ü ve en küçük Ik1'i de hesaba katar: kapalı kuplajda (paralel trafolar) kesme kapasitesi, jeneratör modunda otomatik kesme tek trafonun değeriyle "uygun" çıkmaz. Belirleyici modun adı yazılır. Panoya girilen Ik3 ağın akımından %5'ten fazla küçükse ya da ağın akımı Icn'i aşıyorsa ağın akımı kullanılır; ek kaynak yokken zincirde hesaplanandan küçükse ve Icn hesaplanan değere yetmiyorsa sonuç "kontrol edilemedi"dir.
- Panoyu besleyen ek kaynağın verisi eksikse (ör. ikinci trafonun Sr ya da uk değeri) o kaynağın kısa devre akımı hesaplanamaz. Panoya girilen Ik3 de hesaplanan Ik3 de bu kaynağı kapsamayabilir. Kesme kapasitesi bu yüzden "uygun" değil "kontrol edilemedi" olur (`PNL.ICNUNK`); ileti kaynağı ve eksik alanı adıyla yazar. Bilinen kaynakların akımı tek başına Icn değerini aşıyorsa sonuç yine uygunsuzdur. BOYUTLANDIR'da devre başındaki ısıl dayanım (ölçüt 2) aynı kurala uyar.
- Frekans çeviricili motorda (kalkış yöntemi VFD) kalkış akımı MOTORKALKIS'taki gibi vfdK·Ib (girilmemişse 1·Ib) alınır; doğrudan yol verme oranı kst kullanılmaz.
- Sürücülü motorda girilen giriş güç katsayısı (SURUCUYUK) motorun cos φ değerinden küçükse devrenin akımı, gerilim düşümü ve panonun talebi bu katsayıyla hesaplanır.
- K ve Z eğrisi IEC 60898-1'de tanımlı değildir. Üç üreticinin yayımlanmış belgelerinde K için 8–14, 10–14 ve 12·In ± %20 (9,6–14,4), Z için 2–3 ve 3·In ± %20 (2,4–3,6) yazar. Otomatik kesmede en yüksek üst sınır (14,4·In ve 3,6·In), seçicilikte üst cihaz için en düşük alt sınır (8·In ve 2·In) alınır; satırda `PNL.CURVETYP` uyarısı verilir. Elinizdeki cihazın aralığı farklıysa üretici verisini TCC eğrisi olarak girin.
- BOYUTLANDIR otomatik kesmede panonun Ze değerinden küçük bir empedans kullanmaz; kaynak verisi de Ze de yoksa "kontrol edilemedi" yazar (ayrıntı: [dimension](dimension.md)).
- Panoya girilen Ze ağdan hesaplanan değerden %5'ten fazla küçükse PANO da otomatik kesmede hesaplanan (büyük) değeri kullanır ve uyuşmazlığı yazar (`PNL.ZENET`). Tali panolar kullanılan değerden türetilir. IT sistemde karşılaştırma yapılmaz. ARIZASIM Ik1 min'de aynı kuralı uygular. Kesme kapasitesi ve seçicilik ise en büyük akımla, yani girilen küçük Ze ile (U0/Ze) denetlenir. Panonun Ik1 min değeri (rapor, TCC) büyük empedanstan bulunur.

- **Tıbbi mekân:** Program IEC 60364-7-710 kurallarını (tıbbi IT sistemi, KAK seçimi, ek eşpotansiyel kuşaklama, güvenlik beslemesi, aktarma süresi) denetlemez. Bu mekânlardaki devrelere "Uygun" yazılmaz; `PNL.MED` nedenini yazar. Mekân, pano penceresindeki **Tıbbi mekân** alanından (grup 0, 1, 2) ya da pano adı ve devre açıklamasından ("Ameliyathane", "Röntgen", "Operating room"…) tanınır. "Klima dış ünite" ve "Muayene kapağı" gibi gündelik adlar tıbbi sayılmaz; "diş üniti" sayılır. Yanlış tanınan panoda **tıbbi değil** seçin. Alan pano içindir: farklı gruptaki odaları ayrı panolara bölün. Grup 2 seçili IT panosunda priz devresi için KAK istenmez.
- **IT bölümü:** TN ya da TT panodan beslenen IT panosu ayırma trafosu gerektirir; bu trafo modelde yoktur. Ze üst panodan türetilmez (panoya girin) ve Σ%e "kontrol edilemedi" olur. Yalıtım izleme cihazı IT bölümünün başladığı panoda aranır.

## Koruma kuralları ve besleme kablosu

- Koruma paketinin kesin uygunsuzlukları (KAK tipi, TN-C'de KAK ve PEN kesiti, IT yalıtım izleme) PANO, CSV, çizilen cetvel, TESISATDENETIM ve raporun devre satırında da yazılır: araç şarjı A tipi KAK ile "Uygun" görünmez. KURALDENETIM'de bulgu bir kez çıkar (`PROT.*`).
- **Yük türü:** KAK tipi denetimi devrenin yük türüne bakar. Pano satırındaki (VERITABLO'da da) **Yük türü** alanı **oto** iken tür açıklamadan tahmin edilir ve parantez içinde yazılır; tahmine dayalı fark "kontrol edilemedi" kalır. Alandan tür seçilirse o kullanılır; "Frekans çevirici" seçimi kalkış akımı hesabını da değiştirir. Araç şarjında **6 mA DC** işaretlenirse (cihazda RDC-DD var) A tipi KAK yeterli sayılır (IEC 60364-7-722); cihaz belgesiyle doğrulayın.
- **Pano silme** tek geri alma adımıdır: Ctrl+Z panoyu, devrelerini, ayarlarını ve tali panolarının bağını geri getirir. Pano penceresindeki **devre silme** (×) ve **Sıfırla** da birer geri alma adımıdır: devre, numarasına bağlı hesap ayarları, ağ verisi ve SEMAURET seçimiyle döner. Silinen panoların SEMAURET ve 3B tava seçimleri de silinir (Sıfırla'da ağ modelindeki devre kayıtları da); aynı adla açılan yeni pano onları almaz, geri al yerine koyar. Numarayı o arada alan yeni devre ilk boş numaraya geçer.
- **Alan düzenlemesi:** PANO penceresinde kapanan her alan (değer, liste, kutu) bir geri alma adımıdır; birlikte değişen kesit, kablo adı ve Iz′ aynı adımda döner. Katalog kaydını panoya uygulamak ve KATALOGESITLE de birer adımdır; projeye gömülen kayıt katalogda kalır. Pencereyi kapatıp Ctrl+Z kullanın. Çizim açık değilken yapılan pano düzenlemesi de geri alınır; yeni çizim açılınca panolar ona geçer, geri alma geçmişi geçmez. Sonradan başka yoldan değişen alana geri alma dokunmaz. "+ Devre", "Örnek devreler", "Fazları dengele", "Çizimden güncelle" düğmeleri ve Kaynak / trafo penceresindeki değişiklik de birer geri alma adımıdır.
- **İşletme modu akımı:** Ağ modelinde ek kaynak ya da kuplaj varsa ana şalter önerisi, `PNL.MAIN` ve besleme Iz′ denetimi, "hesaba kat" işaretli modların (ISLETMEMODU) en büyük giriş akımıyla da yapılır (YUKAKISI ile aynı çözücü ve ayarlar); bu panoların beslemesinde %e ve Σ%e de o akımla bulunur. Paralel trafoların altında ışınsal beslenen panoda yalnız kendi talebi geçerlidir; belirleyen modun adı PANO, CSV, cetvel ve raporda yazılır. Örnek (400 V, cos φ 0,8): A panosu 40 kW (72,17 A), B panosu 30 kW (54,13 A); B'nin trafosu devre dışı, kuplaj kapalıyken A girişinden 126,30 A geçer, ana şalter 80 A değil 160 A önerilir. Komşu panonun yükü eksikse, kuplajın kapalı olduğu mod yoksa ya da yük akışı çözülemezse sonuç "kontrol edilemedi" olur; hiç kapatılmayacak kuplajı AGMODELI'nde kilitleyin. Bir mod kilitli şalterin durumunu değiştiriyorsa o mod gerçekleşemez: akımı hesaba alınmaz, ilgili panolar "kontrol edilemedi" olur ve ileti şalteri ve modu adıyla yazar; modu ya da kilidi düzeltin. Panonun yalnız kendi (ve tali panolarının) yükünü taşıdığı modda talep akımı geçerlidir; hat düşümü yüzünden biraz büyük çıkan yük akışı akımı kullanılmaz.
- **İşletme modu akımı bilinmiyorsa** (kuplajın kapalı olduğu mod yok) o panonun beslemesinde %e, bütün devrelerinde kaynaktan Σ%e ve otomatik önerilen ana şalterle besleme Iz′ karşılaştırması da "kontrol edilemedi" olur. İleti kuplajı ve ISLETMEMODU'nu söyler; yükler girilmişse "yükü eksik" yazmaz.
- **Kuplajın kapalı olduğu mod yoksa kısa devre akımı da yalnız alt sınırdır:** kuplajın iki yanındaki panolarda (tali panolarıyla) kesme kapasitesi, seçicilik, pano ve bara kanalı dayanımı "kontrol edilemedi" olur, KISADEVRE bir bulgu yazar, ark etiketi üretilmez. Bilinen akım sınırı zaten aşıyorsa sonuç kesin "uygun değil"dir.
- "Kesitleri boyutlandır", Σ%e, otomatik kesme ya da pano koşullarından biri sağlanmıyor ya da kontrol edilemiyorsa "Tüm kesitler yeterli" yazmaz. Geçersiz cos φ (0…1 dışı) akımı küçültmez: ortalama cos φ "?", akımlar "≥" ile yazılır.
- Kaynak verisinde S"kQ ya da PkrT boşsa Ze'nin küçük çıkabileceği PANO'da ve raporda "Kabul" satırıyla yazılır.
- **Devre numarası:** PANO ya da VERITABLO içinde numara değişince hesap ayarları, ağ modelindeki şalter / hat / faz kayıtları (AGMODELI) ve SEMAURET yol verme seçimi yeni numaraya taşınır. Silinen devrenin ayarları (PANOYERLESIM kilitli yerleri ve elle girilen kaybı da) silinir, aynı numarayı alan yeni devreye geçmez; geri al hepsini döndürür. Numara değişikliği her zaman bir geri alma adımıdır: Ctrl+Z numarayı, ayarları ve ağ kaydını birlikte döndürür.
- **Yerleştirilmiş çizim:** Çizime konan tek hat, cetvel ve kolon şeması kendiliğinden yenilenmez. Cetvel, sonuç, yazılan işletme modu akımı ya da pano adı sonradan değişirse ya da çizim cetvelle uyumsuz duruma gelirse KURALDENETIM `PANO.CIZIMESKI` ile bildirir; `SEMAGUNCELLE` yerinde yeniler (aşağıda). Eski sürümde yerleştirilmiş ya da başlığı silinmiş çizimin neye göre çizildiği bilinmez: "güncelliği kontrol edilemedi" yazılır, silip yeniden yerleştirin.
- **Pano ön görünüşü** (PANOGORUNUS, model ya da pafta): pano adı, cihazları, muhafazası ya da yerleşimi sonradan değişirse aynı kural onu da bildirir. DXF ve DWG'de de bilinir; DXF R12 pano bilgisini taşımaz, orada "güncelliği kontrol edilemedi" yazılır.
- **Kısa devre tablosu:** Rapor 2.1, bölüm 3, CSV ve Kaynak / trafo penceresi bilinen Ik3 yalnız alt sınırsa "en az" ("≥") yazar; akım ağ modelinden gelse de.
- Kök panonun yükü birden çok fazdaysa 3 damarlı besleme kablosu hatadır (`PNL.FEEDCABLE`). Bütün yük tek fazdaysa 3 damar doğrudur.
- Ağ modelinde kaynak verisi (S"k) eksikse hesaplanan akım yalnız üst sınırdır, panoya girilen Ik3'ün yerine geçmez. Ek kaynakların hepsi FV ya da batarya eviricisi ise panoyu besleyenlerin katkısı (Ilimit·Ir, modların en büyüğü) girilen Ik3'e eklenir; barası silinmiş ya da şalteri her modda açık olan kaynak eklenmez; başka kaynak varsa kesme kapasitesi "kontrol edilemedi" olur. Üst sınır Icn'i aşmıyorsa sonuç uygundur; girilen Ik3 tek başına aşıyorsa uygunsuzdur.
- Tek fazlı abonelik ayrı bir besleme türü değildir: bütün devreler aynı faza yazılır. Ana şalter ve tali pano besleme koruması yine 3 kutuplu, tali pano beslemesi 5 damarlı kabul edilir.

## Çizimden aktarım (DEVRE ve "Çizimden güncelle")

- GUC metni: `300`, `1,2 kW`, `2000 W`, `1.200` (1200 W). Boş ya da okunamayan güç 0 sayılmaz: P küçültülmez (bilinen toplam daha büyükse ona çıkar), devre "kontrol edilemedi" olur. Bütün güçler girilip ya da o semboller kaldırılıp yeniden aktarılınca kalkar. P cetvelde elle yazılınca da kalkar (aynı değer yeniden yazılabilir) ve sonraki aktarımlarda geri gelmez; devrenin sembolleri ya da güçleri değişirse yeniden kontrol edilemez olur. Elle yazılan P çizimdeki bilinen toplamdan küçükse geçerli sayılmaz.
- Blok ya da ilişkili dizi içindeki sembollerin gücü toplanmaz; devre aynı biçimde "kontrol edilemedi" olur. EXPLODE ile parçalayıp yeniden aktarın. TESISATDENETIM iki durumu da "Gücü tam okunamayan devreler" bölümünde listeler. Dış referanstaki semboller sayılmaz.
- Güzergâh boyuna yay parçaları gerçek uzunluğuyla girer. R12 DXF'ten açılan çizimde çoklu çizgi eski biçimdedir (POLYLINE); güzergâh, kanal ve boru metrajı, şema telleri ondan da okunur. Bu biçimde devre bilgisi yazılmaz, güzergâh etiketinden tanınır: ucu yalnız bir devrenin etiketli güzergâhına değen etiketsiz kol da o devrenin boyuna girer. İki devreye değen ya da güzergâhın başından (pano ucu) çıkan etiketsiz çizgi sayılmaz.
- Sembol ya da pano taşınıp güzergâh eski yerinde kalırsa "Çizimden güncelle" boyu düzeltemez. Program bunu ayrıca bulur ("güzergâhın dışında"), genel sonuç "uygun" yazılmaz; DEVRE ya da AUTODEVRE ile güzergâh yeniden çizilir. Yalnız programın çizdiği biçimdeki güzergâha bakılır; elle çizilmiş ortak hat bildirilmez. Sınır, sembolün kendi büyüklüğüdür.
- Üç fazlı priz içeren yeni devre 3F ve 5 damarlı açılır. Yeni tek fazlı devre en az yüklü faza yazılır.
- Başka programda kaydedilmiş çizimde güzergâh, üzerindeki etiketten tanınır. Pano adında boşluk olabilir: `Zemin Kat/3  NYM 3x2,5`; bu ad yalnız o pano projede ya da çizimde varsa tanınır. Katmandaki kablo yazıları (`NYY 3x25/16`) ve notlar (`kesit 3/4`) devre etiketi sayılmaz.
- Sembolü silinen ya da başka devreye taşınan satır silinmez, bildirilir.
- **Elle yazılmış P ve L:** "Çizimden güncelle" (PANO, TESISATDENETIM) çizimden gelmeyen bir değeri değiştirecekse önce listeleyip sorar: **Elle yazılanı koru**, **Çizimdekini al** ya da **Vazgeç**. Korunan değer çizimden farklı kaldıkça panonun genel sonucu "kontrol edilemedi" olur. DEVRE ve AUTODEVRE, çizimdeki güzergâhı ve gücü değişmeyen devrenin elle yazılmış değerini korur ve söyler; güzergâhı ya da gücü değişen devrede çizimdeki değer yazılır ve değişiklik listelenir. Elle yazılan değer çizimdekiyle bir ara aynı çıksa da elle yazılmış sayılmayı sürdürür; ancak çizimdeki değer alınınca bundan çıkar.
- **Güzergâh payı %** kutusunu değiştirmek boyları kendiliğinden değiştirmez; "Çizimden güncelle" çizimden alınan boyları yeni payla yazar.
- DEVRE ile başka devreye geçen sembollerin eski güzergâhı silinir; eski devrede sembol kaldıysa güzergâh kalanlarla yeniden çizilir (kopyalanan dairenin boyu kaynak devreye eklenmez). Kalan sembollerin hepsine, taşınan sembole uğramayan güzergâhla ulaşılıyorsa o güzergâh ve etiketi olduğu gibi kalır.
- Çizim değişip **Çizimden güncelle** yapılmadıysa PANO, hesap raporu, CSV, çizilen cetvel, MESAJLAR ve ONKONTROL genel sonuç olarak "uygun" yazmaz; farklı pano ve devreleri listeler (`scheduleDrift`). Çizimde sembolü olmayan elle yazılmış devreler ve elle onaylanan P değerleri fark sayılmaz. Blok ya da dizi içindeki sembolün gücü değişince onay düşer; bu devrelerin güzergâh boyu da aktarılır.
- Sembol güçleri DEVRE ve AUTODEVRE pencerelerine aynı okumayla gelir; GUC en çok iki ondalıkla yazılır.
- DEVRE ataması ile pano cetveli tek geri alma adımıdır. Sembolün eski panosu da güncellenir.

## Eskiyen şemaları yenileme (SEMAGUNCELLE)

`SEMAGUNCELLE` (`SEMAYENILE`, `UPDATEDIAGRAMS`; Elektrik menüsü → Tek hat ve pano) çizimdeki eskimiş bütün şemaları yerinde yeniden çizer: PANO tek hat şeması ve cetveli, kolon şeması, KORUMA zaman–akım grafiği, GESSLD FV tek hat şeması, PANOGORUNUS ön görünüşü.

- Şemanın yeri, boyu, dönüklüğü ve katmanı korunur. Kopyalanmış şemaların her biri kendi yerinde yenilenir. Güncel şemaya dokunulmaz.
- Yalnız programın çizdiği nesneler değişir; şemanın çevresine elle eklediğiniz çizgi, yazı ve ölçü kalır. Programın yazdığı bir yazıyı elle değiştirdiyseniz yenilenen şemada güncel değer yazar.
- Ön görünüş bloktur: tanımı yenilenir, bütün kopyaları (paftadakiler de) birlikte değişir. Bloğa elle nesne eklenmiş ya da silinmişse yenilenmez, söylenir.
- Bütün yenileme tek geri alma adımıdır (`U`).
- Yenilenemeyen şema olduğu gibi kalır ve nedeni yazılır: panosu projede yok, katmanı kilitli, eski sürümde yerleştirilmiş, başlığı ya da çoğu silinmiş, parçaları (ör. yalnız cetveli) ayrı taşınmış ya da aynalanmış.
- Bütünüyle sildiğiniz bölüm (ör. cetvel) geri gelmez; yalnız FV tek hat şemasında (GESSLD) silinen parçalar da geri gelir. Şemadan elle kopyaladığınız parçalar yerinde kalır ve yenilenmez.
- Yazdırma penceresi, önizleme, `-PLOT` ve `PUBLISH` çizimde eski ya da güncelliği bilinmeyen sonuç varsa bunu yazar; yazdırma durdurulmaz. Ayrıntı MESAJLAR paletindedir.

## Pano adı ve silme

- Pano adı değişince çizimdeki semboller, linye güzergâhları ve etiketleri, ağ modelindeki bara / şalter başvuruları ve hesap ayarları da değişir; tek geri alma adımıdır. Yeni adın silinmiş panodan kalan ayarı varsa geri almada eski hâline döner. Çizimdeki ark etiketi ve 3B tava kablo seçimi de yeni adı izler; hak ediş kayıtlarında ölçümün yapıldığı ad kalır (`src/panelkeys.js`). Daha önce yerleştirilen tek hat, cetvel, kolon şeması ve ön görünüş kendiliğinden yenilenmez; `SEMAGUNCELLE` yeni adıyla yeniden çizer.
- SEMAURET sayfaları ve yol verme seçimleri de yeni ada bağlanır; sayfadaki yazı eski adı taşır, `PANO.SEMAESKI` bunu bildirir ve SEMAURET sayfayı cihaz tanımlarını koruyarak yeniler.
- Silinen panonun tali panoları üst panoya bağlanır; silinen panoda tanımlı topraklama sistemini, kök silindiyse onun besleme şeklini alır (tali panonun kendi alanı hesapta kullanılmadığı için Σ%e sınırı değişmez). Çizimde kalan semboller bildirilir.
- Pencerede silinen devrenin ağ modeli ve hesap ayarları (şalter durumu, faz bağlantısı, kalkış sırası, TCC / ark kaydı, 3B tava seçimi) da silinir; aynı numarayı alan yeni devreye geçmez. HARMONIK satırının adı kullanıcınındır, değişmez.

## Linye etiketindeki kablo

- BOYUTLANDIR **Uygula** ve PANO **Kesitleri boyutlandır**, programın yazdığı linye etiketlerini (`TP-1/3  NYM 3x6`) cetvelle aynı geri alma adımında yeni kabloya getirir.
- Etiket başka bir yolla cetvelden ayrılırsa PANO, TESISATDENETIM, DENETLE, KURALDENETIM (`NET.LABEL`) ve ONKONTROL devreyi iki kabloyla birlikte yazar. PANO **Çizimden güncelle** ya da TESISATDENETIM **Etiketleri güncelle** düğmesi etiketi cetvele getirir.
- Elle değiştirilen, kilitli katmandaki ve blok içindeki etiketlere dokunulmaz; adlarıyla bildirilir. Yalnız yazım farkı (`2,5` / `2.5`) fark sayılmaz. Bu işaret DXF'te de saklanır. Eski sürümle yapılmış çizimin etiketinde yalnız kablo adı yazıyorsa program yazmış sayılır.
- Çizime yerleştirilmiş tek hat şeması, cetvel, kolon şeması ve metraj tablosu yenilenmez; Uygula bunu söyler. Şema ve cetveli `SEMAGUNCELLE` yeniler; metraj tablosunu silip yeniden yerleştirin.

## Metraj

- Üst panodaki tali pano çıkış şalterleri sayılır. 125 A üstü cihaz "Kompakt şalter (MCCB)" olarak yazılır.
- Paralel hatta kalem adı tek kablodur, miktar n·L'dir: 2 paralel `4x185`, 20 m → `4x185`, 40 m.
- Panoda tanımlı aşırı gerilim koruma cihazı (BOYUTLANDIR, "Koruma" bölümü) METRAJ ve MALIYET'te tipiyle bir adet sayılır.
- FV tek hat şeması, antet ve pano ön görünüşü malzeme sayılmaz; şema sembollerinin adları ve adetleri notta yazılır. Projedeki panonun sembolü "Dağıtım panosu" satırındadır.
- Boyu girilmemiş devreler ve pano beslemeleri METRAJ ve MALIYET notunda listelenir; kablo adı yazılmamış beslemede 0 m kablosuz bağlantıdır. Boyu olup adı yazılmamış besleme "(tanımsız)" adıyla sayılır.
- Bara kanalı atanmış hatta şema, cetvel, rapor ve metraj kanal tipinin adını yazar; satırda kalan eski kablo adı gösterilmez.

## Sınırlar

- Pano cetvelindeki Ik3 zinciri motor katkısını içermez. Cetvel, motorların en büyük katkısını (Σ c·kst·IrM) ayrıca yazar; kesme kapasitesi bu katkıyla aşılabiliyorsa `PNL.ICNMOT` uyarısı verilir. Kesin değer KISADEVRE'dedir.
- Kablonun kısa devre dayanımı (I²t ≤ k²S²) PANO ve BOYUTLANDIR'da aynı işlevle denetlenir. Yetersizse devre "Uygun değil" olur. Cihazın I²t verisi yoksa ve standart üst sınır da yetmez ya da uygulanamazsa (ör. Icn ya da Ii girilmemiş) devrenin sonucu düşmez, ama "Uygun" bu denetimi kapsamaz: PANO, MESAJLAR, CSV, çizilen cetvel ve hesap raporu bunu devre numaraları ve nedeniyle pano başına bir kez yazar. BOYUTLANDIR aynı devrede 2. ölçütü "kontrol edilemedi" gösterir.
- Bu denetimin verisi PANO penceresinde girilir: her devrede, tali panonun "Besleme koruması" bölümünde ve ana şalterde enerji sınıfı (otomatik sigortanın üzerindeki küçük karenin içindeki 1, 2 ya da 3) ile üreticinin I²t değeri; devrede ve beslemede ayrıca şalterin kendi Icn değeri. Cetvelin üstündeki "Bu panodaki B / C otomatların enerji sınıfı" listesi panodaki boş alanları (devreler, tali pano çıkışları, ana şalter) tek geri alma adımında doldurur. Program sınıf seçmez. Beslemeye girilen değer üst panodaki çıkış satırında kullanılır.
- Standart sınırı yalnız sınıf 3, B / C eğrisi, In ≤ 63 A ve Icn 3 / 4,5 / 6 / 10 kA için bilinir. Sınıf 1 ve 2 kanıt vermez; üreticinin I²t değeri gerekir. I²t "35 kA²s" ya da "35000 A²s" biçiminde yazılır; birimi belli olmayan küçük sayı kabul edilmez. In, eğri, tip ya da katalog kaydı değişince girilmiş I²t silinir ve bildirilir.
- Ana şalterin sınıfı ve I²t değeri kablo denetimine girmez; üst panodaki sigortayla seçicilikte kullanılır.
- Dayanımı kanıtlanamayan devreler tek hat ve cetvelin güncellik işaretine girer: eski sürümün düz "Denetim: UYGUN" yazan çizimi `PANO.CIZIMESKI` ile bildirilir, SEMAGUNCELLE yeniler.
- Aşırı yük ayarı gövde anma akımından farklı olan şalterde (yalnız katalog kaydından gelir) Ir pencerede, raporda, CSV'de, tek hatta, cetvelde ve kolon şemasında yazılır.
- Yük akışı çözülemezse (yakınsamaz, enerjili kaynak yoktur ya da hesap hata verir) düşen gerilimdeki akımın 1,05·In ile karşılaştırılması yapılamaz. PANO bunu pano başına tek notla, nedeniyle yazar (pencere, çizim, CSV, rapor, `PNL.LFUNK`); devrelerin ve panonun sonucu değişmez.
- PANO motorların kısa devre katkısını üst sınırıyla alır; sonuç bu sınır yüzünden değişiyorsa "kontrol edilemedi" yazar. BOYUTLANDIR kısa devre hesabındaki akımla kesin sonuç verebilir.
- Kaynak verisi yokken girilen Ze besleme hattının kendi döngüsünden küçükse PANO bunu karşılaştırmaz; kısa devre hesabı varken BOYUTLANDIR büyük olanı kullanır ve farkı yazar.
- Pano cetvelindeki Zs·Ia ≤ U0 ölçütü cmin kullanmaz; boyutlandırma cmin·U0 kullanır ve daha sıkıdır. Sonuç bu iki sınırın arasına düşerse PANO `PNL.LOOPCMIN` uyarısıyla, BOYUTLANDIR 3. ölçütün satırında öbür yöntemin farklı sonuç verdiğini yazar.
- Ze, üst panonun Ze değeri ile kablo döngü empedansının büyüklükleri toplanarak bulunur (güvenli taraf).
- %e hesabı 20 °C iletkenlik (Cu 56, Al 35) ile yapılır; işletme sıcaklığında düşüm daha büyüktür. YUKAKISI sıcak iletkenle çözdüğü için senaryolarda 1,1–1,25 kat değer verir; sınıra yakın hatta onu esas alın.
