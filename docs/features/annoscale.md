# Ek açıklama ölçeği (CANNOSCALE)

AutoCAD'deki ek açıklamalı (annotative) nesneler gibi: yazı, ölçü ve çoklu kılavuzlu notun **kâğıttaki** boyutu sabit tutulur, modeldeki boyutu geçerli ek açıklama ölçeğine göre hesaplanır. Ölçek 1:100'den 1:50'ye geçince 2,5 mm'lik yazı modelde 250 mm'den 125 mm'ye iner; kâğıtta yine 2,5 mm çıkar.

Ölçekler çizimin ölçek listesinden gelir ([scalelist](scalelist.md), SCALELISTEDIT). Nesneler ölçekleri **ad** olarak tutar (ör. `1:50`); ad listede yoksa `1:N` / `K:1` olarak çözülür.

## Hangi nesneler

| Nesne | Kâğıt boyutu olarak tutulan | Sabit kalan nokta |
|---|---|---|
| TEXT | yazı yüksekliği | ekleme / hizalama noktası |
| MTEXT | yazı yüksekliği ve sütun genişliği | ekleme noktası |
| VoltCAD ölçüsü (doğrusal, hizalı, yarıçap, çap, açı, yay boyu, koordinat) | yazı yüksekliği, ok boyu, uzatma çizgisi aralığı ve taşması (tanımlıysa) | ölçü tanım noktaları |
| Yerel MLEADER (yazı ya da devre balonu) | yazı yüksekliği, ok boyu, kırılma (iniş) boyu, yazı boşluğu, balon yarıçapı | ok ucu ve iniş noktası; yazı / balon iniş noktasından yeniden yerleşir |
| ATTDEF (öznitelik tanımı) | yazı yüksekliği | ekleme / hizalama noktası |
| Açıklayıcı blok eklemesi (tanımı *Açıklayıcı* işaretli) | ekleme ölçeği (X, Y, Z); öznitelikler birlikte ölçeklenir | ekleme noktası |
| Öznitelikli sıradan blok eklemesi | yalnız ek açıklamalı ATTDEF'ten gelen özniteliklerin yazı yüksekliği (ANNOTATIVE ile seçilen eklemede bütün öznitelikler) | özniteliğin kendi noktası; blok geometrisi değişmez |
| Desenli tarama (HATCH) | desen ölçeği (çizgi aralığı, kesik boyları) | desen başlangıcı ve sınır |

Yapılamayanlar: blok tabanlı (DXF'ten gelen, VoltCAD'in kendi çizmediği) ölçü, AutoCAD MLEADER'ı, dolu ve degrade tarama, bağlam verisi taşıyan AutoCAD taraması, dizi eklemesi (MINSERT).

**Açıklayıcı blok.** BLOCKDLG'de *Açıklayıcı* işaretlenince seçilen nesneler model boyutunda kabul edilir ve tanım kâğıt milimetresine indirilir. INSERT, Bloklar paleti, betik INSERT ve DIVIDE / MEASURE bloğu geçerli ek açıklama ölçeğiyle büyütür; elle verilen ölçek bununla çarpılır. BLOCKPROPS ile işareti sonradan açmak tanımı değiştirmez: tanım olduğu gibi kâğıt milimetresi sayılır, yalnız yeni eklemeler etkilenir (AutoCAD gibi). BLOCKDLG ile var olan blok yeniden tanımlanırken işaret değişirse tanım kâğıt ↔ model boyutuna geçtiğinden var olan eklemelerin (model, paftalar, iç içe) ölçeği aynı adımda düzeltilir: çizimdeki boyutları değişmez.

## Komutlar

| Komut | Ne yapar |
|---|---|
| `CANNOSCALE`, `EKOLCEK`, `EKÖLÇEK`, `ANNOSCALE` | Geçerli ek açıklama ölçeği. Komut satırına ad ya da oran yazılır (`1:50`, `1/20`, `2:1`); Enter ayar diyaloğunu açar. Araçlar menüsünde "Ek açıklama ölçeği". |
| `ANNOTATIVE`, `EKACIKLAMALI`, `EKAÇIKLAMALI`, `ANNO` | Seçili uygun nesneleri ek açıklamalı yapar (`Evet`, varsayılan) ya da kaldırır (`Hayır`). Yapılırken geçerli model boyutu, geçerli ölçekteki kâğıt boyutu sayılır; kaldırılırken model boyutu korunur. |
| `OBJECTSCALE`, `NESNEOLCEK`, `NESNEÖLÇEK` | Seçili ek açıklamalı nesnelerin ölçek listesi: işaret kutularıyla ekle / çıkar. Her nesnede en az bir ölçek kalır. |
| `-OBJECTSCALE`, `-NESNEOLCEK`, `-NESNEÖLÇEK` | Aynı iş komut satırından (betik, menü makrosu): `[Ekle/Sil/?]`, sonra ölçek adı ya da oranı (Enter: geçerli ölçek). |
| `AIOBJECTSCALEADD`, `AIOBJECTSCALEREMOVE` | Geçerli ölçeği seçili nesnelere diyalogsuz ekler / onlardan çıkarır. |
| `ANNOUPDATE`, `EKGUNCELLE`, `EKGÜNCELLE` | Kâğıt boyutlarını geçerli ölçekte yeniden uygular (seçim varsa seçili nesnelere, yoksa tümüne). |
| `ANNORESET`, `EKSIFIRLA` | Seçili nesnelerin ölçek başına ayrı konumlarını kaldırır; bütün temsiller geçerli temsilin yerine gelir. |
| `ANNOAUTOSCALE`, `ANNOALLVISIBLE`, `VCANNONEW`, `SELECTIONANNODISPLAY` | Sistem değişkeni istemi (SETVAR ile de). |

## Sistem değişkenleri

| Değişken | Varsayılan | Anlamı |
|---|---|---|
| `CANNOSCALE` | `1:100` (listede yoksa listenin ilk ölçeği) | Model alanının geçerli ek açıklama ölçeği |
| `CANNOSCALEVALUE` | — | Salt okunur: geçerli ölçeğin değeri, kâğıt / çizim (1:50 → 0,02). |
| `ANNOAUTOSCALE` | 1 | 1: ölçek değişince yeni ölçek tüm ek açıklamalı nesnelerin listesine eklenir. 0: eklenmez. |
| `ANNOALLVISIBLE` | 1 | 1: tüm ek açıklamalı nesneler görünür. 0: yalnız geçerli ölçeği (pafta penceresinde pencere ölçeğini) destekleyenler görünür; gizli nesneler seçilemez ve yakalanamaz. Model sekmesinin ve her paftanın değeri ayrıdır: komut ve GÖR düğmesi etkin sekmeyi değiştirir. Kendi değeri olmayan pafta modelinkini kullanır. |
| `VCANNONEW` | 0 | VoltCAD'e özgü. 1: yeni yazı / ölçü / MLEADER ek açıklamalı oluşturulur. |
| `SELECTIONANNODISPLAY` | 1 | 1: seçili nesnenin öteki ölçek temsilleri model alanında soluk gösterilir (en çok 200 nesne; tarama hariç). |

SELECTIONANNODISPLAY bu cihazda, ötekiler çizimle (`.vcad`) saklanır. AutoCAD'de ANNOAUTOSCALE kullanıcı ayarıdır ve 1–4 / negatif değerler alır; VoltCAD'de çizim ayarıdır ve yalnız 0 / 1 alır.

## Durum çubuğu ve özellikler

- Durum çubuğunda **Ö.Ö.** seçicisi geçerli ölçeği gösterir; listeden seçilince ölçek değişir. "Ayarlar…" diyaloğu açar. **GÖR** düğmesi ANNOALLVISIBLE'ı, **OTO** düğmesi ANNOAUTOSCALE'ı açar / kapatır (açıkken vurgulu).
- Özellikler sekmesinde seçim yokken "Ek açıklama ölçeği" ve "Yeni yazı/ölçü ek açıklamalı" ayarı bulunur.
- Uygun nesne seçiliyken "Ek açıklama" bölümü: **Ek açıklamalı** (Evet / Hayır / Karışık; işaret kutusu ile değiştirilir), tek nesnede **Kâğıt yüksekliği (mm)** (blok ve taramada **Kâğıt ölçeği**; değiştirilince model boyutu geçerli ölçekte güncellenir; ölçünün ok boyu gibi diğer kâğıt boyutları orantılı değişir), **Model yüksekliği**, **Ölçekler** ("Düzenle…" OBJECTSCALE'i açar), ayrı konum varsa **Ölçek konumları** ("Sıfırla" = ANNORESET) ve geçerli ölçeği desteklemeyen nesne sayısı.

## Davranış

**Ölçek başına konum.** Birden çok ölçeği olan nesnede tutamaçla taşıma yalnız geçerli ölçeğin temsilini taşır: 1:50'de kaydırılan yazı 1:100'de yerinde kalır. TAŞI, DÖNDÜR, AYNALA gibi komutlar bütün temsillere uygulanır. CANNOSCALE değişince, pafta penceresinde ve pafta PDF'inde nesne o ölçekteki yerinde çizilir. Geçerli ölçek nesnenin listesinde yoksa ya da tek ölçek varsa nesne bir bütün olarak taşınır. OBJECTSCALE ile eklenen ölçek geçerli konumda başlar.

**Ölçek değişimi.** CANNOSCALE değişince model alanındaki tüm ek açıklamalı nesneler yeni ölçekte, kendi sabit noktaları çevresinde yeniden boyutlanır. Bu **tek bir geri alma adımıdır** ve geri alma ölçeği de geri alır: nesne boyutu ile CANNOSCALE hiçbir zaman ayrışmaz. Değişen ek açıklamalı nesne olmasa da (ör. hepsi silinmişken) ölçek değişimi bir geri alma adımıdır ve yinele yığınını temizler; böylece silinmiş bir nesneyi geri getiren adıma ulaşmadan önce ölçek de geri alınır. Aynı ölçek yeniden seçilirse adım oluşmaz. AutoCAD CANNOSCALE'i geri alınamayan bir sistem değişkeni sayar, ama VoltCAD'de nesnenin geometri alanları gerçekten değiştiği için geri alma tutarlı kalsın diye adım oluşturulur.

**Ölçek listesi değişince.** CANNOSCALE, adıyla birlikte 1:N değerini de saklar. Geçerli ölçek SCALELISTEDIT ile yeniden adlandırılırsa yeni adını alır (dosyaya da o ad yazılır). Silinir, değeri değiştirilir ya da liste varsayılanlara döndürülürse geçerli ölçek eski 1:N değerinde kalır (nesneler yeniden boyutlanmaz); görünen ad listede aynı değerli kayıt varsa onun adı, yoksa `1:N` olur. Yeni değeri kullanmak için ölçeği yeniden seçin. Nesnelerin ölçek listeleri de güncellenir: yeniden adlandırılan ölçek yeni adını alır, silinen ölçek aynı değerli kayıt ya da `1:N` olarak kalır, değeri değişen ölçek yeni değeriyle desteklenir. Liste ve nesneler tek geri alma adımıdır.

**Model boyutu esastır.** Ek açıklamalı nesnenin olağan alanları (yazı yüksekliği, ölçü boyutları…) her zaman geçerli ölçekteki model boyutundadır. Seçim, yakalama, tutamaçlar, sınırlar, ölçüm, DXF / DWG / IFC dışa aktarma bu yüzden değişmeden çalışır. Her düzenlemede kâğıt boyutu modelden yeniden türetilir: SCALE ile 2 kat büyütülen 2,5 mm'lik yazı 5 mm'lik yazı olur, özellik panelinden ya da MATCHPROP ile değişen yükseklik de kâğıt boyutuna yansır.

**Başka ölçekten gelen nesne.** Nesne, geometrisinin hangi katsayıyla kurulduğunu da tutar. Başka bir çizimden (farklı CANNOSCALE ya da birim) yapıştırılan ek açıklamalı nesne kâğıt boyutunu korur ve geçerli ölçekte yeniden kurulur. Çizim birimi değiştirilirse ANNOUPDATE ile tüm nesneler yeni birime göre kurulabilir.

**Pafta pencereleri.** Pafta görünümünde her pencere modeli kendi ölçeğinde çizer (1:N = görünüm yüksekliği × birim mm / pencere yüksekliği). Pencere ölçeğini destekleyen ek açıklamalı nesne o ölçekteki boyutuyla çizilir; bu yalnız bir **görüntü dönüşümüdür**, belge değişmez. Desteklemeyen nesne ANNOALLVISIBLE = 1 iken geçerli (CANNOSCALE) boyutunda görünür, 0 iken gizlenir. Aynı kural pafta PDF çıktısında da uygulanır. Bir pencerede doğru boyut için nesnelere pencere ölçeğini OBJECTSCALE ile ekleyin ya da ANNOAUTOSCALE açıkken CANNOSCALE'i bir kez o ölçeğe getirin.

**Model PDF çıktısı.** Model alanı çıktısı nesneleri geçerli CANNOSCALE boyutunda basar. Çıktı ölçeği (ör. 1:50) CANNOSCALE'den (ör. 1:100) farklıysa yazılar kâğıtta 2 kat büyük çıkar — AutoCAD'de de böyledir; çıktıdan önce CANNOSCALE'i çıktı ölçeğine getirin. ANNOALLVISIBLE = 0 iken gizli nesneler basılmaz.

**Yeni nesneler (VCANNONEW = 1).** YAZI (T), NOT, MLEADER, DEVREBALON ve ölçü araçları (DIMLIN, DIMAL, DIMRAD, DIMDIA, DIMANG, DIMARC, DIMORD, akıllı ölçü, DIMBASELINE, DIMCONTINUE, QDIM) ek açıklamalı nesne oluşturur; ölçek listesi `[CANNOSCALE]` olur.
- DTEXT "Kâğıt yazı yüksekliği (mm)" sorar (AutoCAD gibi); hizalı (A) ve sabit yükseklikli stilde yazı kurulduğu model boyunda kalır. MTEXT düzenleyicisi model yüksekliğini gösterir (başlangıç: son kâğıt yüksekliği × ölçek); girilen yükseklik ve çizilen sütun genişliği aynen korunur.
- YAZI, NOT (yerel MLEADER kurarken, NOTEMLEADER = 1) ve MLEADER yazı isteminde başlık "ek açıklamalı (Yükseklik = kâğıt yüksekliği, mm)" der: girilen değer **kâğıt yüksekliğidir**, model yüksekliği = kâğıt × N / birim mm. Varsayılan değer son kullanılan kâğıt yüksekliğidir (2,5 mm).
- Ölçüler ayardaki "yeni ölçü yazısı kâğıt yüksekliği" ile (varsayılan 2,5 mm), devre balonu "yeni yazı kâğıt yüksekliği" ile kurulur; ok boyu ve diğer boyutlar ölçü stilindeki oranlarını korur.
- Kopyalanan / yapıştırılan nesneler yeni nesne sayılmaz. Komut dosyaları, LISP ve diğer modüllerin ürettiği yazılar ek açıklamalı yapılmaz.

**Pano, tasarım merkezi, WBLOCK.** Ölçek adı hedef çizimde yoksa ya da başka orana aitse nesnenin listesinde `1:N` olur (ör. `Detay` → `1:30`); birim farklıysa ölçek başına konumlar da yeni birime çevrilir. WBLOCK dosyası çizimin ölçek listesini ve geçerli ölçeğini taşır; açıklayıcı bloğun kendisi yazılırken dosya birimi mm'dir (tanım kâğıt milimetresidir). Geçerli ölçeği desteklemeyen nesnenin aynı çizimdeki kopyası özgünle aynı boyda kalır.

**Blok düzenleme (BEDIT).** Oturumdaki ek açıklamalı nesneler tanımdaki ölçeğinde kalır; geçerli ölçek farklı olsa ya da oturum sırasında değişse de boyları değişmez.

**Kâğıt alanı.** Pafta (kâğıt) alanındaki nesneler zaten 1:1'dir; ek açıklamalı yapılamaz, oraya kopyalanan nesnenin ek açıklama verisi silinir.

## Saklama ve değiş tokuş

- `.vcad`: nesnenin `_anno` alanı (`paper` kâğıt boyutları, `scales` ölçek adları, `k` geometri katsayısı) nesneyle; çizim ayarı `annoscale` belge verisi olarak saklanır. Kopyala / yapıştır, geri al / yinele ve blok düzenleme nesneyle birlikte taşır. Çizim ayarı geçerli ölçeğin 1:N değerini de (`n`) tutar.
- DXF / DWG yazma: nesneler geçerli model boyutunda yazılır (her CAD programında doğru görünür). Ek açıklama verisi VOLTCAD XDATA'sına `_anno` alanı olarak eklenir (gerekirse `_anno1` … `_anno11` parçaları): kâğıt boyutları, ölçek adları, yazım anındaki CANNOSCALE adı, geometrinin yazıldığı 1:N değeri ve ölçek listesine özgü adların (ör. `Detay`) 1:N değerleri. VoltCAD bu dosyayı açınca nesneler yine ek açıklamalıdır (ölçü ve MLEADER için sınırlamalara bakın); ölçek listesi DXF'e yazılmadığından özel adlar açılışta çizimin ölçek listesine geri eklenir. Ölçek başına konum farkları da aynı alandadır. Blok tanımındaki ek açıklamalı ATTDEF ve bloğun açıklayıcı işareti (BLOCK_RECORD'da `VOLTCAD` XDATA'sı, `_blockanno`) de yazılıp okunur.
- CANNOSCALE: DXF'e AutoCAD'in yerinde, `AcDbVariableDictionary` içinde `CANNOSCALE` DICTIONARYVAR kaydı olarak yazılır; ölçeğin `ACAD_SCALELIST`'te SCALE kaydı yoksa eklenir. Kaynağı DXF olan çizimde dosyanın kendi kaydı güncellenir, öteki değişkenlere dokunulmaz. Ölçek değiştirilmediyse kaynağın kaydı (yoksa yokluğu) olduğu gibi kalır. `Detay` ya da `1/8" = 1'-0"` gibi `1:N` biçiminde olmayan geçerli ölçek, dosyanın SCALE kaydından çizimin listesine eklenerek okunur. Açarken sıra: VoltCAD verisi, bağlam verisi, dosyanın CANNOSCALE'i (DXF ve DWG).
- DXF / DWG okuma: AutoCAD'de ek açıklamalı olan nesne (`AcadAnnotative` XDATA'sı) ek açıklamalı işaretlenir: kâğıt boyutu = okunan boyut / geçerli ölçek katsayısı. DXF'te bağlam verisi (AcDbContextDataManager) varsa ölçek listesi, dosyanın CANNOSCALE'i ve yazılarda ölçek başına konum da okunur; bloklarda bağlam ölçekleri ek açıklama ölçekleriyle orantılıysa ekleme ek açıklamalı olur, değilse aynen korunur; değişen nesnede güncellenerek yazılır ([uyum-ikinci-tur-b](uyum-ikinci-tur-b.md)). VoltCAD'de sıfırdan oluşturulan ek açıklamalı nesne AutoCAD'de ek açıklamasız görünür.

## Sınırlamalar

- MTEXT içindeki mutlak yükseklik kodları (`\H5;`) ve sabit yükseklikli yazı stilleri ölçeklenmez; göreli kodlar (`\H2x;`) ölçeklenir.
- Blok içindeki ek açıklamalı nesneler ölçek değişiminde yeniden boyutlanmaz. EXPLODE ile patlatılınca göründükleri boyutta (INSERT ölçeği dahil) kalır; kâğıt boyutu bu boyuttan geçerli ölçekte yeniden türetilir.
- DXF gidiş-dönüşünde VoltCAD'de oluşturulan yazı, blok, tarama, yerel MLEADER (MLEADERDXF = 1) ve ilişkili ölçü ek açıklamalı kalır; ilişkisiz ölçü düz (blok tabanlı) DIMENSION olarak geri okunur ve ek açıklama verisi düşer. DWG (R2000) çıktısında bütün ölçü ve MLEADER'ların verisi düşer. Kayıp raporu düşenlerin sayısını bildirir. Ek açıklamayı korumak için `.vcad` kullanın.
- VoltCAD'de ek açıklamalı yapılan nesneye AutoCAD bağlam verisi ve bloğa `AcadAnnotative` işareti **yazılmaz**: kayıt düzeni gerçek dosyayla doğrulanamadı, hatalı kayıt dosyanın AutoCAD'de açılmasını engelleyebilir. AutoCAD bu nesneleri geçerli ölçekteki boyutunda, ek açıklamasız görür.
- Tarama bağlam verisi (`ACDB_HATCHSCALECONTEXTDATA`) okunmaz; böyle tarama ek açıklamasız kalır ve verisi korunur.
- Pafta başına ANNOALLVISIBLE yalnız `.vcad`'de saklanır; DXF / DWG'ye yazılmaz, dosyadan okunmaz.
- DWG çıktısında CANNOSCALE yoktur (DWG'den okunur). Bloğun açıklayıcı işareti de DWG'ye yazılamaz; açarken modeldeki ek açıklamalı eklemesinden geri kurulur, modelde eklemesi olmayan blokta kaybolur (BLOCKPROPS ile yeniden işaretleyin).
- AutoCAD'den farklar: ANNOAUTOSCALE = 0 iken CANNOSCALE değişince yeni ölçeği desteklemeyen nesne de yeni ölçekte boyutlanır (AutoCAD'de önceki temsilinde kalır); SCALE kâğıt boyutunu da değiştirir (AutoCAD'de ek açıklamalı nesnenin yalnız yeri değişir).
- Tutamaç dışında tek temsili taşıyan komut yoktur; ölçünün tutamacı bütün temsilleri birlikte taşır (ölçek başına ayrı ölçü çizgisi yeri verilemez). Yazının temsil başına hizası ve MTEXT genişliği ayrı tutulmaz.
- 2880 karakteri aşan ek açıklama verisi (yaklaşık 60'tan çok ölçekli, ayrı konumlu nesne) DXF'e kısaltılarak yazılır: önce ayrı konumlar, yine sığmazsa yazıldığı ölçek dışındaki ölçekler düşer. `.vcad`'de kalır.
- Çizim birimi mm değilse 1:N'in anlamı AutoCAD'den ayrılır: VoltCAD birimi hesaba katar (metre çiziminde 1:100 → kâğıt mm'si başına 0,1 birim), AutoCAD oranı doğrudan çizim birimi sayar (100 birim). Dosyaya ölçeğin adı ve oranı yazılır; AutoCAD'de bu çizime yeni ek açıklamalı nesne ekleyecekseniz geçerli ölçeği orada yeniden seçin.
- Dosyanın ACAD_SCALELIST'indeki ölçeklerden yalnız kullanılanlar (geçerli ölçek, bağlam verisi) çizimin listesine alınır; ötekiler dosyada korunur.
- CANNOSCALE kaydı denetimlerden (tutamaç, sahiplik, HANDSEED) geçer; gerçek AutoCAD'de açılıp denenmedi.

Saf mantık: `src/annoscale.js`. Türler, konumlar, blok, ölçek listesi, seçim gösterimi: `src/anno/`. CANNOSCALE kaydı: `src/dxf/canno.js`. Arayüz: `src/ext/annoscale.js`. Çizim kancaları: `src/renderer.js` (drawTo / drawLayout), `src/pdf.js` (drawDoc), `src/document.js` (isVisible, paperDoc). Testler: `tests/annoscale.test.js`, `tests/annoscale-ext.test.js`, `tests/annoscale-fix.test.js`, `tests/r5-annotative.test.js`, `tests/r5-annotative-4.test.js`.
