# Canlı metraj + maliyet (keşif): poz, birim fiyat, fire payı, fiyat listesi

> GES yerleşimi ve yıldırımdan korunma gibi eklenti metraj bölümleri (`registerBoqSection`) MALIYET miktarlarına da METRAJ ile aynı satırlarla girer.

METRAJ kalemleri (kablolar tip ve boy, otomatik sigortalar, kaçak akım röleleri, ana şalterler, panolar, semboller/bloklar, kanal/boru boyları ve elle eklenen kalemler) kullanıcının yüklediği **birim fiyat listesindeki pozlara** bağlanır. Sağ paneldeki **Maliyet** sekmesi çizim ya da pano cetveli değiştikçe kendiliğinden yenilenir. Sekme toplamları, pano ve kategori dökümünü, fire payını, işçilik payını ve KDV'yi gösterir. Sonuç CSV (Excel) olarak kaydedilebilir ve elektrik hesap raporuna bölüm olarak eklenebilir.

- Kod: `src/boqcost.js` (miktar, eşleştirme, maliyet; DOM yok), `src/prices.js` (CSV fiyat listesi ayrıştırıcı, şablon, kurgusal örnek), `src/ext/boqcost.js` (komutlar, sekme, rapor bölümü).
- Testler: `tests/boqcost.test.js`, `tests/prices.test.js`.
- Şablon dosyaları: `data/prices/sablon.csv` (boş şablon), `data/prices/ornek-kurgusal.csv` (kurgusal örnek). Uygulama içinden de indirilebilir.

> **VoltCAD birim fiyat dağıtmaz.** Resmî ya da gerçek birim fiyatlar programla gelmez. Kullanıcı kendi listesini yükler: yayımlanmış birim fiyat cetvelini, kurum listesini ya da tedarikçi teklifini şablona aktarır. Örnek liste **kurgusaldır**. Poz numaraları `ORN-…` biçimindedir, tutarlar uydurmadır ve para birimi ISO 4217 deneme kodu `XTS`'dir.

## Komutlar
AutoCAD'de keşif/maliyet komutu yoktur. Bu yüzden İngilizce adlar kavramsal adlardır, Türkçe karşılıkları yanlarında verilmiştir.

| Komut | Türkçe | İş |
|---|---|---|
| `BOQCOST`, `COSTSCHEDULE` | `MALIYET`, `KESIFMALIYET` | Maliyet sekmesini açar |
| `PRICELIST` | `FIYATLISTESI`, `BIRIMFIYAT` | CSV fiyat listesi yükler |
| `COSTMATCH` | `MALIYETESLE` | Eşlenmemiş kalemleri pozlarla otomatik eşler |
| `COSTEXPORT` | `MALIYETCSV` | Maliyet tablosunu CSV (Excel) olarak kaydeder |
| `COSTXLSX` | `MALIYETXLSX`, `KESIFXLSX` | Formüllü Excel çalışma kitabı |
| `COSTPDF` | `MALIYETPDF`, `KESIFPDF` | Keşif / maliyet belgesi (PDF) |
| `COSTWORD` | `MALIYETWORD`, `KESIFWORD` | Keşif / maliyet belgesi (Word) |

- `Hesap → Keşif, maliyet ve hak ediş` menüsü: **Keşif / maliyet (birim fiyat)**. `Hesap` şeridinin `Keşif ve rapor` panelinde de vardır (**Maliyet**).
- `Hesap → Sonuç listeleri (CSV / XLSX)` menüsü ve üst çubuktaki **Dışa aktar ▾** düğmesi: **Keşif / maliyet tablosu (CSV)…**, **(formüllü XLSX)…**, **(PDF)…**, **(Word)…**.
- METRAJ diyaloğunda yeni bir **Maliyet…** düğmesi vardır.

## Maliyet sekmesi
- **Özet**: ara toplam (fire dahil), içindeki fire payı ve işçilik, KDV, genel toplam. Kuru girilmemiş para birimindeki tutarlar ayrıca gösterilir ve toplama katılmaz. Altta eşlenen, eşlenmeyen, sorunlu ve hariç kalem sayıları yazar.
- **Düğmeler**:
  - *Fiyat listesi yükle…*
  - *Otomatik eşle*: elle yapılan eşlemeler korunur.
  - *CSV*
  - *Rapora ekle*: elektrik hesap raporuna (RAPOR) "Keşif ve maliyet özeti" bölümü eklenir.
- **Görünüm**:
  - *Kategori*: Kablolar, Şalt, Pano, Semboller / bloklar, Kanal / boru, Ek kalemler.
  - *Pano*: her panonun payı (aşağıdaki dağıtım kuralıyla).
  - *Eşlenmeyen / sorunlu*: yalnız iş bekleyen kalemler.
  - *Süz…* alanı kalem, poz ve poz tanımında arar.
- **Satır işaretleri**: `○` eşlenmedi, `⚠` sorun var (poz bulunamadı, fiyat yok, kur yok, birim uyumsuz), `—` hariç. Poz yanındaki `(oto)` otomatik önerilmiş eşlemedir ve gözden geçirilmelidir.
- **Satır düzenleyici** (satıra tıklayın):
  - *Poz*: listelerdeki pozlar önerilir; yazılabilir de.
  - *Fire %*: o kalem için öncelikli değerdir; boş bırakılırsa poz ya da kategori değeri kullanılır.
  - Birim fiyat ve kur, fire dahil miktar ve birim çarpanı, pano dağılımı ve uyarılar gösterilir.
  - *Hariç tut* (ör. antet bloğu) ve *Eşlemeyi kaldır*.
- **Fiyat listeleri**:
  - Yüklü listeler sıralıdır. Aynı poz birden çok listede varsa, eşlemede liste belirtilmemişse üstteki kullanılır; `↑` ile öncelik değiştirilir. Üste alınan liste, geçtiği listeye bağlı eşlemelerden aynı pozu fiyatlı olarak içerenleri de devralır.
  - Yeni liste başka adla yüklenirse eski fiyatlar kendiliğinden değişmez. Keşifte kullanılan bir pozun yeni listedeki fiyatı farklıysa **Fiyatı farklı pozlar** penceresi
    açılır: poz, iki fiyat, geçerli liste ve ara toplamın eski ve yeni değeri yazar. **Yeni fiyatlara geç** işaretli pozları tek adımda yeni listeye bağlar ve listeyi başa alır;
    **Şimdiki fiyatlar kalsın** hiçbir şeyi değiştirmez. Aynı numaralı pozun tanımı ya da birimi farklıysa poz işaretsiz gelir. Fark sürdükçe sekmede bir satır ve
    **Karşılaştır…** düğmesi durur; yanıt verilmemiş fark *Eşlenmeyen / sorunlu* görünümünde de listelenir. Dondurulmuş sözleşme ve hak edişler değişmez.
  - Her liste şablon biçiminde CSV olarak kaydedilebilir ya da kaldırılabilir. Kaldırmadan önce fiyatı değişecek kalem sayısı ve ara toplamın eski ve yeni değeri yazılır; fiyatı değişen satırda eski ve yeni fiyat görünür. Birim fiyatı aynı kalıp yalnız fire ya da işçilik payı değişen kalemler ayrıca sayılır; satırında eski ve yeni tutar yazılır. Kaldırılınca eşlemeler korunur; poz bulunamazsa ⚠ gösterilir.
  - *Şablon CSV* ve *Kurgusal örnek* düğmeleri vardır.
  - Aynı adlı liste yeniden yüklenince yerine konur. Eşlemeler poz numarasıyla korunur. Poz numarası olmayan satıra verilen `#12` gibi numara yalnız satırı gösterir: eşleme aynı tanım ve birimdeki satıra taşınır, böyle tek bir satır yoksa kaldırılır ve bildirilir. `#12` başka listede aranmaz.
- **Ayarlar**:
  - Toplam para birimi (varsayılan TRY). Kurlar her toplam para birimi için ayrı saklanır: birim değişince eski kurlar kullanılmaz, geri dönülünce yerindedir.
  - KDV aç/kapa ve oranı.
  - Listelerde geçen her yabancı para birimi için kur (`1 EUR = … TRY`).
  - Kategori başına varsayılan fire %.
  - Miktar kaynakları: *İç içe blokları say* (COUNT modeli) ve *Kanal / boru boylarını katmandan al*.
  - Katman kuralları: her satırda `düzenli ifade => kalem adı`.
- **Ek kalemler**: çizimde ya da cetvelde olmayan kalemler (işçilik, sarf malzemesi…) için kategori, kalem, miktar, birim ve isteğe bağlı pano girilir.
- **Canlı güncelleme**:
  - Model uzayı belgesi değişince (ekle, sil, değiştir, geri al, dosya aç) sekme ~0,4 s gecikmeyle (debounce) yeniden hesaplanır.
  - Pano cetveli belge olayı üretmez. Sekme açıkken proje verisinin imzası 1,5 s'de bir karşılaştırılır.
  - Sekme kapalıyken hesap yapılmaz.

## Miktarlar (`costQuantities`)
METRAJ (`src/boq.js`, `projectBoq`) ile aynı kalem adları ve kurallar kullanılır. Ek olarak her kalemin pano dağılımı (`byPanel`) tutulur. 
Aynı kalem farklı birimlerle girilmişse aynı ölçüdeki miktarlar (`m`, `km`, `100 m`, `cm`; `kg`, `t`) ilk satırın birimine çevrilip toplanır; çevrilemeyen birim ayrı satırda kalır ve ayrı eşlenir.
- **Lejant:** Adı ya da katmanı LEJANT / LEGEND olan, sembolleri kadar açıklama yazısı taşıyan sembol listesi bloğu malzeme ve armatür sayılmaz; adı notta yazılır (`src/diagsym.js` `isLegend`, aydınlatma hesapları da bunu kullanır). Yazısız ya da devreye atanmış sembol taşıyan blok sayılır.
- Lejant katmanında blok yapılmadan duran, devresi olmayan semboller sayılır ama notta adıyla yazılır; sembol listesinin parçasıysa düşülmelidir.
- **Kablolar**:
  - Devre kablosu: cetveldeki `L` değeri devrenin panosuna yazılır.
  - Pano besleme kablosu: beslenen panoya yazılır.
  - Kablo adı tek yazıma çevrilir (`3X2.5` → `3x2,5`).
- **Şalt**:
  - Her devre için MCB (eğri, `In`, 1P/3P).
  - İşaretli devrede KAK (IΔn, tip, 2P/4P). Katalogdan RCBO atanmış devre tek kalemdir; ayrıca sigorta ve KAK yazılmaz (METRAJ ve şartname de böyle).
  - Pano ana şalteri ve pano girişi KAK'ı.
- **Pano**: her pano için bir "Dağıtım panosu". Plandaki tali / ana pano sembolü, `PANO` adı cetveldeki bir panoysa ayrıca sayılmaz; adet notta yazılır. Aynı adı taşıyan ikinci sembol sembol satırında görünür.
- **Eksik ya da eski veri**: boyu girilmemiş devre ve beslemeler, kablo adı kesitiyle uyuşmayan hatlar ve çizimden aktarılmamış değişiklikler METRAJ ile maliyet çıktılarının notunda "DİKKAT" ile listelenir.
- **Kaynak cihazları**: pano kaynağındaki trafo ile ağ modelindeki (AGMODELI) ek trafo, jeneratör, KGK, FV evirici ve depolama eviricisi tür ve güce göre sayılır ("Transformatör 1600 kVA", 2 adet). Gücü girilmemiş cihaz "?" ile yazılır.
- **Kuplaj şalterleri** ağ modelinden adet olarak "Şalt" grubuna girer. Anma akımı modelde olmadığından kalem adında yazılır ve fiyatı siz verirsiniz. Ek kaynakların giriş şalterleri sayılmaz, not olarak söylenir.
  - Birim fiyat verilmez; öbür fiyatsız kalemler gibi listeden eşlenir. İşveren ya da dağıtım şirketi sağlıyorsa kalemi hariç tutun.
  - Plandaki trafo (`VC_TRAFO`) ve evirici (`VC_FV_EVIRICI`) sembolleri modeldeki adede kadar ayrıca sayılmaz; fazlası sembol satırında kalır. Elle eklenmiş "Trafo…" gibi bir kalem varsa çift sayım uyarısı yazılır.
  - Önceki sürümde trafo ya da evirici sembolünün satırına verdiğiniz fiyat, fire ve "Hariç tut" seçimi yeni kalemde geçerli kalır; yeni kalemde değiştirebilirsiniz.
  - OG hücresi, OG kablosu ve topraklama malzemesi projede adet olarak tanımlı değildir: sayılmaz, notta "DİKKAT" ile yazılır, ek kalem olarak elle eklenir.
  - Eski sürümle dondurulmuş sözleşme keşfinde bu kalemler yoktur; metraj farkında "Eklendi" görünürler.
- **Semboller / bloklar**:
  - <!-- geliştirici -->Sayım `src/count.js` `collectInstances` ile yapılır (Dalga 1 COUNT modeli).<!-- /geliştirici -->
  - MINSERT `sütun × satır` sayılır.
  - Anonim bloklar ve sayım tabloları sayılmaz.
  - Pano penceresinden çizime yerleştirilen tek hat şemasının sigorta ve KAK sembolleri sayılmaz: bu cihazlar pano cetvelinden sayılır. METRAJ ve Maliyet sekmesi sayılmayan sembol adedini notta yazar (`src/diagsym.js`). Aynı not maliyetin CSV, XLSX, PDF ve Word çıktısında da vardır.
  - Şema sembolü ayrı işaretlenir (`_sema`); işaret `.vcad` ve DXF'te saklanır, kopyalanan şemada da kalır. Şemadan tek başına plana kopyalanan sembol çizgiye bağlı olmadığından malzeme sayılır.
  - İşaretsiz eski çizimde şema katmanından (`E-TEK-HAT`), bağlı çizgilerden ve etiketin tam yerinden tanınır. Emin olunamayan sembol sayılır ve notla bildirilir.
  - Hiçbir panoda devre yoksa (ör. pano verisi olmayan DXF) şema sembolleri sayılır ve notla bildirilir: cihazlar başka satırda yoktur.
  - İç içe bloklar ayara bağlıdır. Varsayılan kapalıdır; METRAJ gibi yalnız üst düzey eklemeler sayılır.
  - Dinamik VoltCAD sembollerinde durum satır adına girer (`Priz — Çift`).
  - Pano: bloğun `PANO` özniteliğidir (AUTODEVRE/DEVRE atar). Boşsa `(pano dışı)`. Projede tanımlı olmayan pano adı uyarı verir.
  - FV tek hat şeması (`FV-TEKHAT`), antet ve pano ön görünüşü (`VC_PANO_…`) malzeme sayılmaz (METRAJ ile ortak kural, `src/boq.js` `diagramFilter`). Sayılmayan şema sembolleri notta adları ve adetleriyle yazılır.
  - `PANO` özniteliği projedeki bir panoyu gösteren pano sembolü "Dağıtım panosu" satırındadır, ayrıca sayılmaz.
- **Kanal / boru**:
  - Kural eşleşen katmanlardaki model uzayı üst düzey LINE, ARC, LWPOLYLINE ve 2B POLYLINE nesnelerinin uzunluğu alınır (`qprops.js` `entLength`; yay ve şişkin kenarlar dahil). Uzunluk çizim biriminden metreye çevrilir (`calc.js` `unitToMeter`).
  - Varsayılan kurallar: `^E[-_].*(KANAL|TAVA|TRAY)` → "Kablo kanalı / tava", `^E[-_].*(BORU|SPIRAL|CONDUIT|PIPE)` → "Boru". Kalem adı `etiket — katman` olur.
  - Kurallar Türkçe karakterden ve büyük/küçük harften bağımsızdır. Varsayılan kurallar mimari tesisat katmanlarını almasın diye yalnız `E-` önekli katmanlara bakar.
- **FV yerleşimi** ve **Yıldırımdan korunma**: <!-- geliştirici -->`registerBoqSection` bölümlerinin <!-- /geliştirici -->METRAJ'daki kalemleri (modül, masa, ray, kelepçe, DC kablo, konnektör; çubuk, iletken, iniş). Bu bölümlerin saydığı bloklar sembol sayımına ayrıca girmez.
- **Ek kalemler**: elle girilen miktarlar.
- **Kalem anahtarı**: `kategori|kalem adı`. Eşleme bu anahtarla saklanır. VoltCAD sembolünün görünen adı bir sürümde değişse de anahtarı değişmez; aynı adı taşıyan kullanıcı bloğu ayrı kalemdir, fiyatı ve sözleşme miktarı karışmaz. Kalem adı değişirse (ör. kablo tipi değişti) eski eşleme yeni kaleme geçmez; yeni kalem "eşlenmedi" olarak görünür.

Dış referans çizimleri malzeme sayılmaz (notta listelenir). Adı mevcut ya da sökülecek tesisi gösteren katmanlardaki semboller sayılır, adetleri notta uyarı olarak yazılır.

## Fiyat listesi (CSV)
Şablon sütunları (`;` ayraçlı, UTF-8 BOM):

`Poz No;Tanım;Birim;Birim Fiyat;Para Birimi;Fire %;İşçilik %;Kategori;Eşleşme;Not`

- **Zorunlu sütunlar**: *Birim Fiyat* ve (*Poz No* ya da *Tanım*). Poz no yoksa `#satır` atanır ve uyarı verilir.
- **Başlık tanıma**:
  - Türkçe/İngilizce eşanlamlılar tanınır (`Açıklama`, `Ölçü Birimi`, `Birim Fiyatı (TL)`, `Döviz`, `Item code`, `Unit price`…).
  - Ön ek eşleşmesinde en uzun eşanlamlı kazanır.
  - Tam adı yazılmış sütun ön ek eşleşmesinden önce gelir (`Fiyat Birimi`, `Birim Fiyat`ın yerini almaz).
  - Tanınmayan sütunlar yok sayılır.
  - Başlık hiç tanınmazsa sütunlar şablon sırasıyla okunur ve uyarı verilir.
- **Ayraç**: Excel'in `sep=;` satırı varsa o kullanılır. Yoksa `;`, sekme, `,` ve `|` arasından satırlar boyunca tutarlı olan seçilir. Tırnak, `""` kaçışı ve hücre içi satır sonu (RFC 4180) desteklenir. `#` ile başlayan satırlar okunmaz.
- **Kodlama**: UTF-8 (BOM'lu/BOM'suz), BOM'lu UTF-16 ve geçersiz UTF-8'de Windows-1254 (Türkçe Excel'in "CSV (virgülle ayrılmış)" kaydı) desteklenir.
- **XLSX / PDF**: *Fiyat listesi yükle…* bu dosyalarda sütun eşleme sihirbazını (`FIYATAL`) açar. Eski `.xls` okunmaz; `.xlsx` ya da CSV UTF-8 olarak kaydedilmelidir.
- **Sayılar**:
  - `1.234,56`, `1,234.56`, `12,5`, `₺ 1 234,00`, `1.250,00 TL`, `€12,40`, `%18`, `(12,5)` okunur.
  - Ondalık ayracı sütundaki değerlerden kestirilir (`detectDecimalInfo`). Kesin kanıt (`1.234,56`, `12,5`, `1.234.567`) çoğunluğu belirler. `12.500` / `1,250` gibi tek ayraç + 3 hane belirsizdir: kesin kanıt yoksa ya da berabereyse CSV ayracı ipucu kullanılır (`;` → ondalık virgül, `.` binlik; `,` → ondalık nokta). Belirsiz hücreler kesin kanıtsız okunduysa uyarı verilir. Sütuna uymayan hücre kendi içinden kestirilir.
  - Binlik grupları 3 haneli olmalıdır; aksi hâlde hücre okunamaz ve uyarı verilir. Sıfırla başlayan ya da 3 haneden uzun ilk grup binlik olamaz: `0.125` ve `1.2345` her sütunda ondalık okunur. Sütunda iki yazım karışıksa belirsiz hücreler için uyarı verilir.
- **Para birimi**: `TL/₺ → TRY`, `€ → EUR`, `$ → USD`… Fiyat hücresindeki simge de kullanılır. Boşsa listenin para birimi (yüklemede toplam para birimi) geçerlidir. Tanınmayan 3 harfli kod büyük harfle korunur.
- **Birim**: `m/mt/metre`, `km`, `100 m`, `adet/ad/pcs`, `takım/set`, `cm`, `mm`, `kg`, `t/ton`, `g`, `m²`, `cm²`, `m³`, `lt`, `götürü` kanonik birimlere çevrilir.
- **Doğrulama**:
  - Fire % ve İşçilik % 0–100 aralığında olmalıdır.
  - Yinelenen poz uyarı verir ve sonraki kayıt yok sayılır. Poz karşılaştırması Türkçe karakterden ve büyük/küçük harften bağımsızdır.
  - Fiyatı boş kalemler listeye girer, ama eşlenirse "fiyat yok" olarak işaretlenir.
- **Eşleşme sütunu**: otomatik eşleştirme kuralıdır.
  - `+` VE, `|` VEYA anlamındadır: `MCB+B16 A 1P|C16 A 1P` → (MCB ve B16 A 1P) veya C16 A 1P.
  - `/…/` düzenli ifadedir: `/kanal|tava/`.
  - Arama yalnız kalem adında, sözcük sınırlı alt dizgi olarak yapılır (`NYY 5x1` → `NYY 5x10` ile eşleşmez; `B16` → `B160` ile eşleşmez; `3x1` → `3x1,5` ile eşleşmez). Türkçe karakter ve büyük/küçük harf duyarsızdır. Düzenli ifade (`/…/`) olduğu gibi uygulanır.

## Otomatik eşleştirme (`autoMatch`, `matchScore`)
- Elle yapılan ve hariç tutulan eşlemelere dokunulmaz; elle seçilen poz yüklü listelerde bulunmasa bile korunur ve ⚠ "poz bulunamadı" gösterilir. Bulunamayan *otomatik* eşleme yeniden önerilir. Poz kendi listesinden silinmiş, ama aynı numara başka listede varsa o fiyat uyarıyla (⚠ "seçilen listede yok") kullanılır; otomatik eşleme yeniden önerilir.
- *overwrite* seçeneği yalnız önceki otomatik eşlemeleri yeniden değerlendirir.
- Pozda **Eşleşme** kuralı varsa yalnız o belirler. Eşleşen kalemin puanı 1 + kural uzunluğu payıdır; daha özgül kural kazanır.
- Kalemle **birebir aynı adı** taşıyan poz (birimi de uyuyorsa) her şeyden önce gelir: "string ana hat (+)" ile "(−)" karışmaz. Pozun Eşleşme kuralı başka kalemi gösteriyorsa kural geçerlidir.
- Kural yoksa **sözcük benzerliği** kullanılır:
  - Metinler katlanır. `3x2.5 → 3x2,5`, `30 mA → 30ma`, `A tipi → tip_a` dönüşümleri yapılır. Tek harfler ve dolgu sözcükler (kablo, adet, örnek…) atılır.
  - Kalemdeki **rakam içeren her sözcük** pozda bulunmalıdır. Böylece kesit, akım ve kutup sayısı farklı pozlar elenir.
  - KAK tipi farklıysa (`tip_a` ≠ `tip_ac`) poz elenir.
  - Puan Jaccard benzerliğidir: J = |K ∩ P| / |K ∪ P|. Birimler uyumsuzsa puan yarıya iner. Eşik 0,5'tir ve en yüksek puan kazanır.
- Öneriler `(oto)` olarak işaretlenir. Mühendis gözden geçirmelidir: ör. yalnız "Çift topraklı priz" pozu varsa "Topraklı priz" kalemi ona önerilebilir.

## Maliyet bağıntıları (`computeCost`)
Her eşlenmiş kalem için:

- Fire oranı f, şu öncelikle seçilir: kalem düzenleyicideki değer, sonra pozun *Fire %*'si, sonra kategori varsayılanı, sonra 0.
- Fire dahil miktar: `q′ = q · (1 + f/100)`
- Birim çarpanı k: metraj birimi → poz birimi (`m → km`: 0,001, `m → 100 m`: 0,01, `kg → t`: 0,001, aynı birim: 1). Uyumsuz birimde k = 1 alınır ve "birim uyumsuz" uyarısı verilir. adet ↔ takım 1:1 alınır ve not edilir.
- Kur r: 1 poz para birimi = r toplam para birimi. Aynı para biriminde r = 1. Kur girilmemişse kalem toplama katılmaz; tutarı kendi para biriminde ayrıca gösterilir.
- Tutar: `T = round₂(q′ · k · P · r)` (P: birim fiyat)
- Fire payı: `T − round₂(q · k · P · r)`
- İşçilik: `round₂(T · i/100)`, malzeme `T − işçilik` (i: pozun *İşçilik %*'si). **Birim fiyat işçilik dahil kabul edilir.** İşçilik payı yalnız dökümdür, toplama ayrıca eklenmez. Bu, Türkiye'deki "malzeme + işçilik" birim fiyat tanımıyla uyumludur.
- Ara toplam `Σ T`. KDV `round₂(Σ T · KDV%/100)` (seçenek). Genel toplam `Σ T + KDV`.
- Yuvarlama: satır tutarları kuruşa yuvarlanıp toplanır (keşif cetveli uygulaması). `round₂` yarım değerde sıfırdan uzağa yuvarlar ve kayan nokta hatasına karşı düzeltilmiştir (`1,005 → 1,01`).
- **Pano dağıtımı**: satır tutarı panolara miktar payıyla dağıtılır. En büyük kalan yöntemi kullanılır, böylece pano tutarlarının toplamı satır tutarına kuruşu kuruşuna eşit olur. Panoya bağlanamayan miktar `(pano dışı)` sütununa düşer.
- Durumlar: `ok`, `warn` (birim uyumsuz; toplama girer), `unmapped`, `missing` (poz listelerde yok), `noprice`, `norate`, `skip`.

### Kabuller ve kaynaklar
- KDV oranı kullanıcı girdisidir; varsayılan %20'dir. 3065 sayılı Katma Değer Vergisi Kanunu md. 28'e göre oranlar Cumhurbaşkanı kararıyla belirlenir. Proje tarihinde yürürlükteki oran doğrulanmalıdır. Program oranı yasal değer olarak sunmaz.
- Fire payı bir standarttan alınmaz; proje/kurum kabulüdür. Kablo kesim artığı ve kanal ek payı gibi değerleri kullanıcı girer.
- Kablo boylarına pano içi bağlantı payı eklenmez (METRAJ notuyla aynı). Gerekirse kategori fire payı ya da ek kalem kullanılır.
- Veri modeli fikri **IfcOpenShell ifc5d**'den alınmıştır (LGPL-3.0-or-later; https://github.com/IfcOpenShell/IfcOpenShell). Kod kopyalanmamıştır. Karşılıklar: maliyet çizelgesi ↔ `IfcCostSchedule`, poz ↔ `IfcCostItem`, birim fiyat ↔ `IfcCostValue`, miktar ↔ `IfcPhysicalQuantity`, işçilik payı ↔ alt `IfcCostValue`. Kural: maliyet = miktar × birim değer.

## XLSX, PDF ve Word çıktıları (`src/costreport.js`)

- XLSX: `Tutar = ROUND(miktar·(1 + fire/100)·birim çarpanı·birim fiyat·kur; 2)`, ara toplam, KDV, genel toplam ve kategori özeti canlı formüldür. Pano toplamları da canlıdır: **Pano dağılımı** sayfası her kalemin tutarını sayfada yazan pano miktarlarına göre böler, artan kuruşları en büyük kalanlara verir (pencereyle aynı yöntem; yardımcı sütunlar: miktar ve kuruş kalanı). Miktar ya da fiyat değiştirilince pano toplamları da değişir.
- Metraj uyarıları (geçersiz katman kuralı, tanımsız pano, birimsiz çizim) CSV, XLSX, PDF ve Word belgelerinde de yazılır. Metrajın bir bölümü alınamadıysa belge keşfin eksik olduğunu belirtir.
- XLSX'te R sütunu fire payını hesaplar. Fireli tutardan kuruşa yuvarlanmış firesiz tutar çıkarılır. Kategori özeti ve ara toplam bu sütunu toplar.
- PDF / Word: künye, toplamlar, kalem / kategori / pano tabloları ve toplama **girmeyen** kalemlerin listesi (eşlenmemiş, fiyatsız, kursuz); toplama giren ama birimi uymayan ya da fiyatı başka listeden gelen kalemler "Denetlenecek kalemler" tablosunda.
- Kalem ve kategori adları Türkçe saklanır (eşleme anahtarı), belgeye çıktı dilinde yazılır; "Ek kalemler" kullanıcı metnidir, çevrilmez.
- Proje paketine CSV'nin yanında XLSX ve PDF de girer (en az bir kalem eşlenmişse).

## CSV çıktısı (`costCsv`)
- Biçim: UTF-8 BOM'lu, binlik ayraçsız; ayraç ve ondalık işareti belge dilinin Excel ayarına göredir (tr `;` ve virgül, en `,` ve nokta). Formül gibi başlayan metin zararsızlaştırılır.
- Satır sütunları: Kategori, Kalem, Miktar, Birim, Poz No, Poz tanımı, Fiyat listesi, Fire %, Miktar (fire dahil), Fiyat birimi, Birim fiyat, Para birimi, Kur, Tutar, İşçilik, Malzeme, Durum.
- Ardından kategori toplamları (tutar/işçilik/malzeme/fire payı), pano toplamları, ara toplam, fire payı, işçilik, KDV, genel toplam, kuru girilmeyen tutarlar ve notlar gelir.

## Elektrik raporu bölümü
*Rapora ekle* işaretliyse RAPOR (elektrik iç tesisat hesap raporu) "3A. Ek hesaplar" altına **Keşif ve maliyet özeti** bölümünü yazar. Bölümün içeriği:
- fiyat listeleri ve tarihleri, kalem sayıları, kurlar;
- eşlenmiş kalemler tablosu (kalem, miktar, poz, fire, birim fiyat, tutar);
- kategori tablosu (tutar, işçilik, fire payı) ve pano tablosu;
- ara toplam, fire payı, işçilik, KDV, genel toplam ve kabuller.

Eşlenmiş kalem yoksa yalnız kısa bir not yazılır. Maliyet "uygunsuzluk" listesine bir şey eklemez.

## Nerede saklanır
- Proje verisinde saklanır: fiyat listeleri (tüm pozlarıyla), eşlemeler, ek kalemler, para birimi, KDV, kurlar, kategori fire oranları, miktar kaynakları ve görünüm.
- Bu veri pano projesiyle birlikte `.vcad` dosyasına (`panels`) ve tarayıcı deposuna yazılır. Eski ya da elle bozulmuş veri onarılır.
- DXF/DWG'ye maliyet verisi yazılmaz. Pano projesi gibi `.vcad`'e özgüdür.

## Sınırlar
- Sekme ayraçlı fiyat dosyasında yalnız `12.500` gibi değerler varsa noktanın binlik mi ondalık mı olduğu anlaşılamaz: ondalık okunur ve uyarı verilir. Tutarları denetleyin ya da ondalık ayracını pencerede seçin.
- Eski `.xls` okunmaz. Çok sayfalı XLSX'te sihirbaz bir seferde bir sayfayı alır; başka sayfa için yeniden yüklenir.
- Kanal/boru boyu yalnız model uzayı üst düzey doğrusal nesnelerden alınır. Blok içindeki ve 3B nesneler ile SPLINE sayılmaz.
- Pano dağılımı kablolarda devrenin panosuna, sembollerde `PANO` özniteliğine bağlıdır. Kanal/boru kalemleri panoya bağlanmaz.
- Otomatik eşleştirme bir öneridir. Poz–kalem uygunluğunu (marka, tip, IP sınıfı…) mühendis doğrulamalıdır.
- Kur ve KDV kullanıcı girdisidir. Program çevrim içi kur ya da oran çekmez.
