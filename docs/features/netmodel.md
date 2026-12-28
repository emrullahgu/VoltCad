# Ağ modeli, işletme modları ve sistem topraklama tipi (Dalga 2c-4)

Pano projesi ve bağlantı grafiği (netgraph) üzerine elektriksel bir **ağ modeli** kurar. Model şunları içerir:
- kaynaklar: şebeke, OG + trafo, trafo, jeneratör, KGK, FV, depolama,
- baralar, kaynak giriş / kuplaj / besleme / devre şalterleri, yükler.

Bu model üzerinde **işletme modları** tanımlanır (normal, kaynak devre dışı, jeneratör / acil, kuplaj, paralel). Her mod bir şalter durum kümesidir. Mod başına topoloji sorguları, yük akışı, kısa devre ve boyutlandırma hesaplarının girdisidir.

Her kaynağa bir **sistem topraklama tipi** atanır: TN-S, TN-C, TN-C-S, TT ya da IT. Çok kaynaklı TN-S tesislerde iki kural denetlenir: tek **merkezi topraklama noktası (CEP)** ve **4 kutuplu** kaynak giriş / kuplaj şalterleri.

Kod:
- `src/net/model.js`: saf mantık, DOM yok. Model kurulumu, kalıcı verinin doğrulanması, kaynak eşdeğeri.
- `src/net/opmodes.js`: saf mantık. Mod topolojisi, topraklama kuralları, önerilen modlar, zarf, matris, CSV.
- `src/ext/netmodel.js`: komutlar, diyalog, `.vcad` kalıcılığı, LISP.

Testler:
- `tests/netmodel.test.js` (model + modlar + kurallar)
- `tests/netmodel-ext.test.js` (komutlar, kalıcılık, geri al, diyalog, LISP)
- <!-- geliştirici -->Fikstür: `tests/netmodel-fixtures.js`.<!-- /geliştirici --> İki trafolu ve jeneratörlü **kurgusal** bir binadır; gerçek proje ya da üretici verisi değildir.

## Komutlar
| Komut (AutoCAD tarzı / Türkçe) | İşlev |
|---|---|
| `ISLETMEMODU`, `İŞLETMEMODU`, `ISLETMEMODLARI`, `OPMODE`, `OPMODES`, `OPERATINGMODES` | Diyalog **İşletme modları** görünümüyle açılır. |
| `AGMODELI`, `AĞMODELİ`, `AGMODEL`, `NETMODEL` | Diyalog **Kaynaklar ve sistem** görünümüyle açılır. |
| `TOPRAKLAMADENETIM`, `SISTEMTIPIDENETIM`, `EARTHINGCHECK` | Diyalog **Denetim** görünümüyle açılır. |

**Elektrik → Tek hat ve pano** menüsünde iki öğe bulunur: *İşletme modları* ve *Ağ modeli*.

### Diyalog
Üç görünümü vardır; üstteki düğmelerle geçilir. Düzenlemeler önce bir taslağa yazılır. **Kaydet**, taslağı çizime **tek geri alma adımı** olarak yazar (`U` / `REDO` ile geri alınır). **CSV**, matrisi, mod özetini ve bulguları Excel'e (`;` ayraçlı, UTF-8 BOM) aktarır.

1. **Kaynaklar ve sistem**
   - Varsayılan sistem tipi.
   - Proje kaynağının sistem tipi, yıldız noktası, S"kQ min ve RQ/XQ değeri.
   - CEP barası ve not.
   - Ek kaynaklar: `+ Trafo`, `+ Jeneratör`, `+ KGK`, `+ FV`, `+ Depolama`. Her biri için bara, rol (asıl / yedek), sistem tipi, yıldız noktası (CEP'te / kaynakta), katalogsuz parametreler, giriş şalterinin kutup sayısı ve normal durumu girilir.
   - Kuplajlar: A / B barası, iki yönlü ya da yönlü (A → B), kutup sayısı, normal durumu, kilit.
   - Pano şalterlerinin kutup sayısı ve normal durumu.
   - Baraya özel sistem tipi. Boş bırakılırsa besleyen kaynaktan alınır.
2. **İşletme modları**: şalter × mod matrisi.
   - Soluk hücre, şalterin normal durumunu gösterir.
   - Hücreye tıklamak durumu o modda tersine çevirir; ikinci tıklama normale döndürür.
   - Her sütunda şunlar bulunur: ad, tür, "paralele izin", "hesaba kat" (zarfa girer), Sil ve etkin mod (radyo düğmesi).
   - Alt satırlar her mod için enerjili kW, enerjisiz devreler, devredeki kaynaklar, paralel durumu ve hata sayısını gösterir.
   - **Önerilen modları ekle** düğmesi bkz. aşağıda. **+ Boş mod** düğmesi de vardır.
3. **Denetim**: önem sırasına göre bulgular. Ayrıca etkin modda her bara için sistem tipi ve besleme yolu (şalter → düğüm zinciri) listelenir.

### LISP
| İfade | Sonuç |
|---|---|
| `(vc:opmode-list)` | Mod kimlikleri listesi |
| `(vc:opmode)` | Etkin mod kimliği |
| `(vc:opmode-set "EM-G1")` | Etkin modu değiştirir (tek geri alma adımı). Başarılıysa `T`, mod yoksa `nil` |

## Model (Katman 1)
<!-- geliştirici -->Araştırma belgesi §4.3'teki ilkeye uyar: **tek anahtar uzayı**.<!-- /geliştirici --> Ayrı bir ağ veri tabanı kurulmaz. Pano, şalter ve devre düğümleri netgraph anahtarlarını kullanır. Model her çağrıda pano projesinden ve netgraph'tan yeniden türetilir.

| Öğe | Kimlik | Kaynağı |
|---|---|---|
| Proje kaynağı | `TR` (trafo tanımlıysa OG şebeke + trafo) ya da `SRC` (AG şebeke) | pano projesindeki kaynak (S"kQ, Sr, uk, Pk) ve şebeke ayarı |
| Ek kaynak | `SRC:<id>` | ağ modeli |
| Pano barası | `P:<pano>` | pano projesi (netgraph ile aynı) |
| Ek bara | `N:<ad>` | ağ modeli (pano barasının ayarı ek bara değildir: pano silinince bildirilir) |
| Yük (devre) | `C:<pano>/<devre>` | netgraph devre düğümü. Güç: çizimde ΣGUC, yoksa cetvel P; farklıysa büyüğü |
| Kaynak giriş dalı | `I:<kaynak>/<pano>` ya da `I:<id>` | kök pano / ek kaynak |
| Tali pano besleme dalı | `B:<üst>/→<pano>` | üst panodaki besleme şalteri + kablo + tali pano ana şalteri |
| Kuplaj dalı | `K:<id>` | ağ modeli |
| Devre dalı | `B:<pano>/<devre>` | devre şalteri + linye |

Şalter kimlikleri netgraph ile aynıdır: `M:<pano>`, `B:<üst>/→<pano>`, `B:<pano>/<devre>`. Ek kaynakların şalterleri `Q:<id>`, kuplajlarınki `Q:<id>` kimliğini alır.

Bir dal ancak **tüm şalterleri kapalıysa** iletir. Dal, üst şalter + bağlantı + alt şalter zinciridir (SIMARIS'teki devre kavramına karşılık gelir).

**Kök panonun girişi**
- Bir kök panoya ek kaynak bağlanmamışsa proje kaynağından beslenir.
- Kök panoya **asıl** (normal) rollü bir ek kaynak bağlanırsa ve proje kaynağına en az bir **başka** kök pano kalıyorsa, bu kaynak panonun ana şalterini (`M:<pano>`) giriş şalteri olarak devralır. Proje kaynağı artık o panoyu beslemez. Örnek: TR1 → ADP-A, TR2 → ADP-B.
- Diğer durumlarda kaynak aynı baraya kendi şalteriyle (`Q:<id>`) bağlanır ve proje kaynağının girişi korunur: yedek kaynaklar (jeneratör, KGK, depolama), tek kök panolu projeler (ör. trafo + jeneratör ya da iki paralel trafo aynı ADP'de) ve aynı panoya bağlanan ikinci kaynak. Böylece tek ADP'li binada jeneratör eklemek binayı normal modda enerjisiz bırakmaz; çok kaynaklı TN-S CEP / 4P denetimleri çalışır.
- Kaynak kaydında `sw.id` verilirse kendiliğinden devralma yapılmaz ve o şalter kimliği kullanılır. `sw.id = 'M:<kök pano>'` açıkça devralma demektir. Tüm kök panolar devredilmişse proje kaynağı hiçbir panoyu beslemez; bu durum bilgi olarak bildirilir.
- Şalterin kendi kaydı (ek kaynağın "Giriş şalteri" kutup / normal durum seçimi, kuplaj kaydı) genel şalter ayarından önce gelir. Kalmış eski ayar çelişiyorsa bilgi olarak bildirilir.

### Katalogsuz kaynak parametreleri
Varsayılanlar değiştirilebilir. Bunlar **standart değeri değildir**.

| Tür | Parametreler (varsayılan) |
|---|---|
| `grid` şebeke | Un 400 V, S"kQ max / min (MVA), RQ/XQ 0,1 |
| `mvtrafo` OG + trafo | Ur 400 V, S"kQ max 500 MVA / min, RQ/XQ 0,1, Sr 630 kVA, uk %6, Pk, P0 |
| `trafo` (OG sonsuz) | Ur, Sr, uk, Pk, P0 |
| `gen` jeneratör | Ur 400 V, Sr 250 kVA, x"d %12, cos φr 0,8, RGf/X"d 0,15 |
| `ups` KGK | Ur, Sr 60 kVA, Ik sınırı 1,5·Ir (**ürün varsayılanı**) |
| `pv`, `storage` | Ur, Sr 50 kVA, Ik sınırı 1,2·Ir (ürün varsayılanı) |

Rol: şebeke, trafo ve FV için **asıl**; jeneratör, KGK ve depolama için **yedek**. Yedek kaynağın giriş şalteri varsayılan olarak "normalde açık"tır.

### Kaynak eşdeğeri
Değerler AG tarafına indirgenmiş pozitif bileşen empedansıdır, birimi Ω.
- Şebeke: ZQ = c·Un²/S"kQ, XQ = ZQ/√(1 + (RQ/XQ)²), RQ = (RQ/XQ)·XQ.
- OG + trafo: yukarıdaki ZQ'ya trafo empedansı (KT düzeltmeli, IEC 60909-0 eşitlik 12a) eklenir.
- Jeneratör: X"d = x"d·UrG²/SrG. RGf = 0,15·X"d (UrG ≤ 1 kV için; IEC 60909-0:2016 6.6.1). KG = (Un/UrG)·cmax/(1 + x"d·sin φrG) (IEC 60909-0:2016 eşitlik 18). ZGK = KG·(RGf + jX"d).
- KGK / FV / depolama: evirici akım sınırlı kaynaktır, empedansı yoktur. Ilim = (Ik sınırı)·Ir.

Ayrıntılı kısa devre (Ik2, Ik1, cmin, Z-bus, motor katkısı) `KISADEVRE` komutundadır.

## İşletme modları
Bir mod şu biçimdedir: `{id, name, kind: normal|emergency|coupling|parallel|other, sw: {şalterId: 'open'|'closed'}, allowParallel, active}`. Modda yazılmayan şalter **normal durumundadır**. Kayıtlı mod yoksa hesaplar örtük bir "Normal" mod ile yapılır.

**Mod başına topoloji** (`topology(M, mode)`):
- Kapalı dallardan **adalar** çıkarılır. Her ada için kaynaklar, baralar, yükler, paralel çalışma (adada birden çok kaynak) ve gözlü yapı (dal sayısı > düğüm − 1) belirlenir.
- Tüm kaynaklardan aynı anda genişlik öncelikli arama yapılır. Bundan her düğümün ebeveyni (`parent`), **besleme yolu** (`feedPath`), alt ağacı (`downstreamOf`) ve besleyen kaynakları (`sourcesOf`) türetilir.
- Enerjili ve enerjisiz yükler ile bunların kW toplamları hesaplanır.
- Bara sistem tipi (`busSys`) çıkarılır: bara için ayrıca girilmişse o değer, yoksa üstteki baranın tipi alınır.
- Yöntem pandapower `topology` modülündeki mantığın yeniden yazımıdır (açık şalter kenarı keser; BSD-3-Clause). Kod kopyalanmadı.

**Moda bağlı bulgular**

| Kod | Önem | Koşul |
|---|---|---|
| Paralel izni yok | hata | Adada birden çok kaynak var ve modda paralele izin yok |
| `parallel` | bilgi | Paralel çalışma var ve modda izinli |
| Ters kuplaj | hata | Yönlü kuplaj (A → B) B'den A'ya besliyor |
| `backfeed` | uyarı | Tali pano üzerinden üst pano geri besleniyor |
| Kilitli şalter | hata | Kilitli şalterin durumu modda değiştirilmiş |
| `deenergized` | normal modda uyarı, diğer modlarda bilgi | Enerjisiz devreler var (acil modda yük atma beklenen bir durumdur) |
| `mesh` | bilgi | Gözlü (radyal olmayan) ada |
| Sistem tipi değişiyor | uyarı | Bara sistem tipi moda göre değişiyor |

**Önerilen modlar** (`suggestModes`):
- `NORMAL`: yedek kaynaklar açık.
- `OUT-<kaynak>`: birden çok asıl kaynak ve en az bir kuplaj varsa, her asıl kaynak için o kaynak devre dışıdır.
- `EM-<yedek>`: her yedek kaynak için acil mod. Asıl kaynaklar açık, yedek kaynak kapalı. Yedek kaynak tali panoya bağlıysa o panonun ana şalteri (`M:<pano>`) de açılır: tali panonun KGK'sı ya da jeneratörü üst panoyu geri beslemez. Kilitli ana şaltere dokunulmaz.
- Yukarıdaki modların hiçbirinde kapanmayan kuplaj için (ör. aynı ana panonun iki tali panosu arasındaki kuplaj) iki mod: bir ucun beslemesi kesik, kuplaj kapalı. Kilitli kuplaj için mod önerilmez.
- Silinen kaynağın ya da kuplajın şalteri modlardan da çıkarılır; aynı adı alan yeni kuplaj eski modda kendiliğinden kapanmaz.

Kuplajlar **açgözlü** biçimde kapatılır: kaynaksız bir adayı kaynaklı adaya bağlayan ve paralel çalışma oluşturmayan kuplaj kapanır. Kilitli kuplajlara ve yönlü kuplajın ters yönüne dokunulmaz.

**Zarf:** her etkin mod için bir değer hesaplanır. En büyük ya da en küçük değer, onu veren **belirleyici modla** birlikte döner. Örnek: Ib ve Ikmax için en büyük, Ikmin için en küçük.

## Sistem tipi ve TN-S CEP / 4P kuralları
Madde numaraları IEC 60364-4-44 Ed.2.2 (2018) içindekiler listesinden doğrulandı. Ed.3.0 (2024) numaraları bir kaydırılmıştır ve parantez içinde verilir. Standart metni kopyalanmadı; kurallar kendi ifademizle yazıldı.

| Kod | Önem | Kural |
|---|---|---|
| CEP yok | hata | Birbirine bağlanabilen ≥ 2 TN-S / TN-C-S kaynakta CEP tanımlı değil. Kaynakların yıldız noktaları N-PE bağlantısını yalnız tek bir merkezi noktada yapar. **IEC 60364-4-44 444.4.6 "Multiple-source supply" (Ed.3.0: 444.4.7)** |
| CEP grup dışında | hata | CEP barası grubun dışında. Her çok kaynaklı grubun kendi tek CEP'i olmalıdır |
| Ek N-PE köprüsü | hata | Kaynakta ayrıca N-PE köprüsü var. Nötr akımı PE'ye kaçar. 444.4.6 ve IEC 60364-5-54:2011 543.4 |
| Topraklama yeri bilinmiyor | kontrol edilemedi | Yıldız noktasının topraklandığı yer girilmemiş |
| `poles3` | hata | Kaynak giriş ya da kuplaj şalteri 3 kutuplu. Alternatif kaynağa aktarma yapan cihaz nötrü de anahtarlamalıdır. **IEC 60364-4-44 444.4.7 "Transfer of supply" (Ed.3.0: 444.4.8)** |
| Kutup sayısı bilinmiyor | kontrol edilemedi | Kutup sayısı girilmemiş (4P gerekir) |
| Farklı sistem tipleri | hata | Aynı tesisi besleyebilen kaynakların sistem tipleri farklı |
| Çok kaynaklı TN-C | uyarı | Çok kaynaklı TN-C. PEN anahtarlanamaz ve nötr akımı yapıya dağılır; TN-S + tek CEP önerilir |
| PEN yeniden birleşiyor | hata | TN-S (ya da TN-C-S) baranın aşağısında TN-C bara var. PEN, N ve PE olarak ayrıldıktan sonra yeniden birleştirilemez. **IEC 60364-5-54:2011 543.4 "PEN, PEL or PEM conductors"** (alt madde 543.4.3) |
| Ayrı kaynak gerekir | uyarı | TN → TT / IT ya da TT ↔ IT geçişi var. Ayrı kaynak (ayırma trafosu) ya da ayrı topraklama gerekir; bu geçiş modelde kaynak olarak yoktur |
| Varsayılan sistem tipi | bilgi | Sistem tipi girilmemiş, TN-S varsayıldı. Sistem tipleri IEC 60364-1 312.2'de tanımlıdır |

**Grup tanımı.** Grup, şalter durumundan bağımsız olarak (tüm dallar kapalı sayılarak) birbirine bağlanabilen kaynaklardan oluşur. Bir modda paralel ya da aktarmalı çalışabilen kaynaklar böylece aynı gruba düşer. Kuplajı olmayan ve aynı baraya bağlanmayan iki trafo ayrı gruplardır; bunlar için CEP / 4P istenmez.

**4P istenen şalterler.**
- Gruptaki her kaynağın giriş şalterleri. Proje kaynağı için bu, kök panonun ana şalteridir.
- Gruptaki kuplaj şalterleri.

Tali pano besleme ve devre şalterleri bu kuralın dışındadır.

**TN-C-S kaynak.** Çok kaynaklı kuralda TN-S ile aynı işlem görür: tesis tarafı CEP'ten sonra TN-S'dir. Kaynakla CEP arasında PEN bulunmamalıdır.

## Nerede saklanır
- Ağ modeli (`doc.net`) `.vcad` dosyasında `docExt.net` olarak saklanır (`registerNativeHook`, `src/document.js toNative/loadNative`). <!-- geliştirici -->`src/vcadfile.js` kapsayıcısı değişmedi; veri JSON gövdesinin içindedir.<!-- /geliştirici -->
- Veri boşsa dosyaya yazılmaz. Ağ verisi olmayan bir `.vcad` açılınca önceki ağ modeli temizlenir.
- Geçersiz kayıtlar atılır: yinelenen ya da hatalı kimlik, bilinmeyen tür, 3/4 dışındaki kutup, bilinmeyen alanlar. Eksik varsayılanları tamamlar.
- Kimliklerde `/`, `:`, `>` ve boşluk kullanılamaz. Kaynak ve kuplaj kimlikleri birlikte benzersizdir.
- **DXF**: ağ verisi DXF'e yazılmaz. Pano projesi de DXF'te saklanmaz, yalnız `.vcad` ve tarayıcıda saklanır; ağ modeli ona bağlı olduğundan aynı kural geçerlidir.

## Diğer birimler için API
```js
import { buildNetModel } from './src/net/model.js';
import { analyze, topology, feedPath, sourcesOf, runModes, envelope } from './src/net/opmodes.js';
import { currentModel, activeTopology, commitNet, netOf } from './src/ext/netmodel.js'; // yalnız arayüz katmanında
const M = buildNetModel({ project, graph, net: doc.net });
const A = analyze(M);                              // {modes, topo: Map(modeId → T), earthing, issues, counts}
const T = A.topo.get(M.net.activeMode) ?? topology(M);
feedPath(T, 'C:TP-1/2');                           // [{node, branch}] kaynaktan yüke
envelope(runModes(M), (T) => T.kWOn, 'max');       // {value, mode}
```
Bulgu şeması: `{code, severity: 'error'|'warn'|'info'|'unchecked', ids, mode?, text, source: 'net'}`. Bu bulgular **Denetim** görünümünde ve CSV'de verilir; kural motoruna (Mesajlar paleti) aktarılmaz.

## Varsayımlar ve sınırlar
- S"kQ min, S"kQ max değerinden büyük kalırsa (ör. yalnız max güncellenmişse) max kullanılır ve uyarı verilir (`skqOrder`). OG trafoların S"kQ max değerleri farklıysa bilgi notu çıkar (`skqDiffer`).
- Model yalnız **topolojiktir**: yük akışı (2c-5), kısa devre (2c-6) ve koruma / Ig denetimi (2c-8) bu birimde yapılmaz. Topraklama arıza koruması (G) ayarının CEP konumuna göre denetimi yapılmaz.
- Tek CEP desteklenir. Birbirinden bağımsız iki çok kaynaklı grup varsa ikincisi "CEP grup dışında" bulgusu verir.
- Besleme ağacı en yakın kaynaktan genişlik öncelikli aramayla kurulur. FV ve depolama eviricisi, adada başka kaynak varsa ağacın kökü değildir (şebekeyi izler). Paralel ya da gözlü adalarda bu ağaç gerçek akış yönünü göstermez. Yönlü kuplaj ve geri besleme denetimi de bu yaklaşımla yapılır.
- Pano yapısı pano projesinden gelir: bir panonun tek bir üst panosu vardır.  Kök panolar dışındaki baralara bağlanan kaynaklar kendi şalterleriyle bağlanır.
- TN-C sistemde PEN'in anahtarlanmaması kuralı yalnız uyarı (`tncMulti`) olarak verilir. Bu kuralın IEC 60364-4-46'daki madde numarası önizlemeden doğrulanamadı ve bu yüzden kodda atıf yapılmadı.
- Bütün sayılar katalogsuzdur. Üretici verisi (eğri, kaskad tablosu, ürün kütüphanesi) dağıtılmaz; kullanıcı girer.
