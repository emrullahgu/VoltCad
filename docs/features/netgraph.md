# Elektrik bağlantı grafiği (netgraph), etki analizi (ETKI) ve "şalteri aç" simülasyonu

Çizimdeki elektrik nesneleri ile pano projesini tek bir bağlantı grafiğinde birleştirir. Bu grafik üzerinden şunlar yapılır:
- bir pano, devre ya da şalter açılırsa nelerin enerjisiz kalacağı gösterilir (**ETKI**),
- şalterler yalnız ekranda açılıp kapatılarak enerjisiz yükler izlenir (**SALTERIAC**),
- bağlantı hataları raporlanır (**NETDENETIM**).

Çizim ve proje hiçbir zaman değiştirilmez. Vurgular yalnız kaplamadır (overlay).

Kod:
- `src/netgraph.js`: saf mantık, DOM kullanmaz.
- `src/ext/impact.js`: komutlar, diyaloglar ve kaplama.

Testler:
- `tests/netgraph.test.js`
- `tests/impact-ext.test.js`
- <!-- geliştirici -->Ortak çok panolu fikstür: `tests/netgraph-fixtures.js`<!-- /geliştirici -->

## Komutlar
| Komut (AutoCAD tarzı / Türkçe) | İşlev |
|---|---|
| `ETKI`, `ETKİ`, `IMPACT`, `ETKIANALIZI` | Etki analizi. Önceden tek nesne seçiliyse doğrudan onu çözümler. |
| `SALTERIAC`, `ŞALTERİAÇ`, `SALTERAC`, `BREAKEROPEN`, `BREAKERTOGGLE` | Seçilen elemanın şalterini simülasyonda açar; açıksa kapatır. |
| `SALTERKAPAT`, `ŞALTERKAPAT`, `BREAKERCLOSE` | Açık şalterlerin hepsini kapatır ve simülasyonu sıfırlar. |
| `ETKILISTE`, `IMPACTLIST`, `SALTERLISTE` | Şalter ağacını açar: durum, bağlı yük, Etki ve Aç/Kapat düğmeleri. |
| `ETKIKAPAT`, `ETKİKAPAT`, `IMPACTCLEAR` | Etki vurgusunu kaldırır ve simülasyonu sıfırlar. |
| `NETDENETIM`, `NETCHECK`, `BAGLANTIDENETIM` | Bağlantı grafiğindeki bulguları listeler. Her bulgunun yanında Seç düğmesi vardır. |

Elektrik → Tek hat ve pano menüsünde dört öğe bulunur:
- Etki analizi
- Şalteri aç simülasyonu
- Şalter ağacı / etki listesi
- Bağlantı denetimi

### ETKI istemi
`Pano, devre, güzergâh veya yük sembolü seçin ya da ad yazın (TP-1, TP-1/3, ADP/>TP-1, TRAFO) [Liste(L)/Bulgular(B)/Temizle(T)] <Liste>`

**Tıklama ile hedef seçme**
- Pano sembolü (`PANO` özniteliği): panonun ana şalteri hedef alınır.
- Yük sembolü, linye güzergâhı veya linye etiket yazısı (`TP-1/3  NYM…`): o devrenin devre şalteri hedef alınır.

**Yazarak hedef seçme**
| Yazılan | Hedef |
|---|---|
| `TP-1` | Pano |
| `TP-1/3` | Devre |
| `ADP/>TP-1`, `ADP/->TP-1` veya `ADP/→TP-1` | ADP'deki TP-1 besleme şalteri |
| `TRAFO` / `TR` | Trafo |
| `KAYNAK` | Şebeke kaynağı |

Büyük/küçük harf fark etmez. Ad bulunamazsa girdi nokta olarak denenir: `2000,0` gibi koordinat yazılabilir, OSNAP geçersiz kılma (`MID`, `PER`, `FROM`…) diğer nokta istemlerindeki gibi çalışır.

**Seçenekler**
- `L`: şalter ağacını açar.
- `B`: bulguları açar.
- `T`: vurguyu temizler.
- Enter: şalter ağacını açar.

**Sonuç diyaloğu**
- Besleme yolu (kaynak → … → hedef).
- Açılacak şalter.
- Enerjisi kesilecek bağlı yük (kW).
- Yük sembolü adedi.
- Devre ve pano listesi, paftalar.
- Etkilenen devreler tablosu. Satıra tıklanınca o devrenin nesneleri seçilir.

**Sonuç diyaloğundaki düğmeler**
- **Şalteri aç / kapat**: simülasyona ekler veya çıkarır.
- **Seç / göster**: yalnız etkin sayfadaki nesneleri seçer. Başka paftadakiler bildirimde adıyla belirtilir.
- **CSV**: rapor kaydeder.
- **Şalter listesi**: şalter ağacını açar.
- **Vurguyu kaldır**

**Çizimdeki renkler**
- Turuncu: enerjisi kesilecek güzergâh ve semboller.
- Mavi: seçilen eleman.

### SALTERIAC istemi
`… [Liste(L)/Hepsini kapat(K)] <bitir>`

Her tıklama veya yazılan ad bir şalteri açar ya da kapatır. Komut satırına şunlar yazılır:
- açık şalter sayısı,
- enerjisiz kalan yük sembolü,
- devre sayısı,
- toplam kW.

Çizimde gösterim:
- Enerjisiz kalan güzergâh ve semboller kırmızı kesikli çizgiyle gösterilir. Semboller ayrıca **X** ile işaretlenir.
- Açık şalterin panosunun sembolünde kırmızı halka ve `AÇIK` etiketi görünür.

Şalter ağacında **Simülasyon CSV** ve **Enerjisizleri seç** düğmeleri vardır.

Simülasyon durumu oturumluktur:
- Çizim yeniden yüklenince sıfırlanır.
- Çizim düzenlenince grafik yaklaşık 0,3 s içinde yeniden kurulur.
- Açık şalterler korunur, çünkü anahtarlar UID'ye ve adlara bağlıdır.

## Grafik modeli
```
SRC (kaynak, öncelik 4)
 └ TR (trafo, öncelik 3; proje kaynağında Sr > 0 ise)
    └ M:ADP (ana şalter) → P:ADP (pano barası, öncelik 2)
         ├ B:ADP/1 (devre şalteri) → C:ADP/1 (devre, öncelik 1) → L:<uid> (yük sembolleri), R:<uid> (güzergâhlar)
         └ B:ADP/→TP-1 (tali besleme şalteri) → M:TP-1 → P:TP-1 → …
```

**Düğüm anahtarları**
- Çizim nesnelerinin düğümleri **kalıcı UID** ile anahtarlanır (`src/uid.js`): `L:<uid>`, `R:<uid>`. UID yoksa `sayfa#kimlik` kullanılır.
- Proje düğümleri pano adı ve devre numarasıyla anahtarlanır.
- Pafta (layout) nesneleri de taranır. Her yük ve güzergâh hangi sayfada olduğunu (`Model` ya da pafta adı) taşır.

**Pano besleme ağacı**
Pano besleme ağacı cetvelden kurulur. <!-- geliştirici -->`src/panel.js` `computeProject` ve `riserEntities` da tali pano listesini ve kökleri bu işlevden alır.<!-- /geliştirici --> Kurallar eskisiyle birebir aynıdır:
- `kids`: `parent === ad` olan panolar, liste sırasıyla.
- Aynı ad iki kez varsa sonraki geçerlidir.
- Döngüde "Pano besleme döngüsü" hatası verilir.

<!-- geliştirici -->`src/autocircuit.js` (TESISATDENETIM) pano adlarını aynı topolojiden okur. Mevcut çıktılar değişmedi; bunu `tests/panel.test.js`, `tests/autocircuit*.test.js` ve `tests/netgraph.test.js` doğrular.<!-- /geliştirici -->

## Algoritmalar ve kaynaklar
<!-- geliştirici -->Kodlar kopyalanmadı; yöntemler JavaScript'te yeniden yazıldı.<!-- /geliştirici -->

1. **Eşpotansiyel (linye neti)**
   - Kaynak: QElectroTech `sources/qetgraphicsitem/conductor.cpp`, `relatedPotentialConductors` / `setPropertyToPotential` (GPL-2.0-or-later).
   - Öğeler güzergâhlar ve yük sembolleridir; birleşim-bul (union-find) ile birleştirilir.
   - Yük sembolünün ekleme noktası bir güzergâh köşesindeyse (tolerans içinde) sembol o güzergâhın netindedir. `PANO`+`DEVRE` öznitelikli sembol, başka devre etiketli güzergâhın köşesine bağlanmaz (DEVRE güzergâhının L köşesi komşu devrenin sembolüne denk gelebilir).
   - Güzergâh ucu başka bir güzergâhın köşesinde ya da parçası üzerindeyse (T bağlantısı) iki güzergâh birleşir.
   - **Pano ucu bara sayılır.** `PANO` özniteliği dolu pano sembolünün ekleme noktasında birleşen güzergâhlar birleştirilmez; pano o netlerin pano sürücüsü olur. Buat (`VC_BUAT`), sayaç (`VC_SAYAC`) ve `PANO` özniteliği boş pano sembolü sıradan ek noktasıdır: güzergâhlar orada birleşir.
   - **Ortak koridor kuralı.** Farklı etiketli iki güzergâh uç uca değse de birleştirilmez.
   - Devre bilgisi tüm nete yayılır. Özniteliği olmayan ama tek devreli bir netin güzergâhı üzerindeki sembol o devreye bağlanır ve "devre güzergâhtan çıkarıldı" uyarısı verilir.
   - Kesişen ama ortak köşesi olmayan çizgiler bağlı değildir (KiCad kuralı).
2. **Sürücü önceliği ve çakışma**
   - Kaynak: KiCad `eeschema/connection_graph.cpp`, `resolveAllDrivers` / `GetDriverPriority` (GPL-2.0-or-later).
   - Bir netin sürücüleri:
     - güzergâh etiketleri (programın yazdığı devre bilgisi ya da E-LINYE yazısı `PANO/DEVRE`): devre, öncelik 1;
     - `PANO`+`DEVRE` öznitelikli semboller: devre, öncelik 1;
     - güzergâhın değdiği pano sembolleri: pano, öncelik 2.
   - Net adı en yüksek öncelikli sürücüden gelir.
   - Aynı nette iki farklı devre **devre çakışmasıdır** (hata).
   - İki farklı pano **pano kısa devresidir** (hata).
   - Devre ile başladığı panonun uyuşmaması uyarıdır.
3. **Etiket ilişkilendirme**
   - DWG/DXF'ten okunan güzergâhta `_circuit` yoktur.
   - Kural <!-- geliştirici -->`electrical.js` `circuitOfRoute` ile aynıdır: <!-- /geliştirici -->güzergâha en yakın yazı, kendi yüksekliğinin 1,5 katı içindeyse kabul edilir; eşitlikte çizim sırasında önce gelen seçilir.
   - `circuitOfRoute` gibi yalnız köşe listesi (`vertices`) taranır: E-LINYE katmanındaki `LINE` yazıyla etiketlenmez, kapalı çoklu çizginin kapanış parçası hesaba katılmaz (`routeLengths` ve pano eşitlemesiyle tutarlı). `LINE` güzergâhı bağlantı için yine kullanılır.
   - <!-- geliştirici -->Yalnız 1,5·max(h) yarıçapındaki adaylar ızgarayla aranır. Sonuç tam taramayla aynıdır; rastgele fikstürle test edildi.<!-- /geliştirici -->
4. **Enerjisiz elemanlar**
   - Kaynak: pandapower `pandapower/topology/graph_searches.py` `unsupplied_buses`, `create_graph.py` (BSD-3-Clause, © pandapower geliştiricileri).
   - Kaynaktan derinlik öncelikli arama yapılır. Açık şalterin girişi enerjili, çıkışı enerjisizdir; açık anahtar kenarı keser.
   - Erişilemeyen her düğüm enerjisizdir.
   - Etki = (açık şalterlerle enerjili) − (hedef şalter de açıkken enerjili).
5. **Kaynaktan yol**
   - Kaynak: pandapower `elements_on_path`.
   - `upstreamPath`: ebeveyn zinciri. `connected: false` ise yol kaynağa ulaşmaz.

## Hesaplanan büyüklükler
**Devrenin bağlı gücü**
- Çizimde sembolü varsa: `P = Σ(GUC × adet) / 1000` [kW]. Adet = sütun × satır<!-- geliştirici -->; `electrical.js` `collectCircuits` ile aynıdır<!-- /geliştirici -->.
- Sembolü yoksa pano cetvelindeki `P` [kW] kullanılır.
- İkisi de var ve farklıysa büyük olan kullanılır, bulgu iki değeri de yazar.

**Etkilenen toplam**
- Formül: `ΣP = Σ devre P + Σ(devresiz yük W)/1000`.
- Bu **kurulu (bağlı) güçtür**. Eşzamanlılık katsayısı uygulanmaz.
- Talep gücü için pano cetvelindeki `Pt = ks · ΣP` değerine bakılmalıdır (`computeProject`).

**Varsayımlar**
- Şebeke radyaldir: her elemanın tek bir besleme yolu vardır. Ring ya da çift besleme modellenmez.
- Şalter açılınca yalnız o şalterin altı enerjisiz kalır. Seçicilik ve kademelenme simülasyonda dikkate alınmaz. Seçicilik (`selectivity.js`) pano cetvelinde ayrıca denetlenir.
- Ayırma ve anahtarlama elemanlarının seçimi bu modülün işi değildir. İlgili hükümler: IEC 60364-5-53, bölüm 536 "Ayırma ve anahtarlama" (eski baskılarda 537).
- Simülasyon yalnız hangi yüklerin enerjisiz kalacağını gösterir. Güvenli çalışma için ayırma, kilitleme ve gerilim yokluğu denetimi bu modülün kapsamı dışındadır (bkz. EN 50110-1 işletme kuralları).
- Üst panosu projede bulunmayan pano varsayılan olarak **enerjisizdir**. `buildNetGraph(..., { missingParentAsRoot: true })` ile kaynaktan beslenmiş sayılabilir. Bu durumda davranış `computeProject` ile aynıdır: o pano kök kabul edilir.

## Bağlantı denetimi bulguları
| Tür | Şiddet | Açıklama |
|---|---|---|
| `loop` | hata | Pano besleme döngüsü (A → B → A, kendini besleyen pano). Döngüdekiler enerjisizdir. |
| Üst pano yok | hata | Panonun üst panosu projede yok. |
| Numarasız devre | uyarı | Cetvel satırında devre numarası yok; satır düşmez, `PANO/?n` adıyla (n: satır sırası) hesaplara girer. |
| Yinelenen ad | hata | Aynı adlı iki pano / cetvelde aynı numaralı iki devre var. |
| Pano yok | hata | Yük sembolü projede olmayan panoya bağlı. Enerjisizdir. |
| Çakışma | hata | Aynı nette iki devre / iki pano var. |
| `unsupplied` | hata | Kaynağa bağlı olmayan yüklerin toplamı (adet, kW). |
| `orphan` | uyarı | `PANO` / `DEVRE` özniteliği yok ve sembol bir devre güzergâhı üzerinde değil. |
| Devresiz | uyarı | `PANO` var ama `DEVRE` yok. |
| `inferred` | uyarı | Devre öznitelikten değil güzergâhtan çıkarıldı. |
| Cetvelde yok | uyarı | Devre çizimde var, cetvelde satırı yok. Şalter bilgisi eksiktir. |
| Pano uyuşmuyor | uyarı | Devre güzergâhı başka bir panodan başlıyor. |
| Etiketsiz güzergâh | uyarı | Panodan çıkan güzergâhın devresi yok. |
| Sahipsiz güzergâh | uyarı | Güzergâhın devresinin ne sembolü ne cetvel satırı var. |
| Boş devre | uyarı | Cetvelde `P = 0` ve çizimde sembol yok. |
| Tanımsız pano sembolü | uyarı | Pano sembolündeki ad projede tanımlı değil. |
| Güç farkı | uyarı | Cetveldeki P ile çizimdeki ΣGUC farklı; hesaplar büyük güçle yapılır. |
| Yalnız cetvelde | bilgi | Devre yalnız cetvelde var, çizimde sembolü yok. |
| Bağlantısız güzergâh | bilgi | Hiçbir pano ya da devreye bağlı olmayan güzergâh parçası. |

<!-- geliştirici -->

## Sorgu API'si (`src/netgraph.js`)
- `buildNetGraph(doc, project, {tol, missingParentAsRoot})` → `G`. İçerik:
  - `nodes`, `nets`, `issues`, `topo`, `byRef`, `byUid`
  - `tol`: varsayılan, çizim kapsamının 1e-7'si.
- `panelTopology(list)`
- `energized(G, open)`
- `downstream(G, key)`
- `upstreamPath(G, key)`
- `breakerOf(G, key)`
- `connectedLoad(G, key, {open})`
- `loadTotals(G)`: tek geçişte her düğümün bağlı yükü.
- `impact(G, key, {open})` → `{breaker, path, affected, total, alreadyOff}`
- `simulateOpen(G, open)` → `{deenergized, baseline, live}`
- `breakerList(G)`
- `resolveTarget(G, text)`
- `nodeOfEntity(G, id, sheet)`
- `summarize(G, keys)`
- `impactCsv(G, rep)`: `;` ayraçlı, UTF-8 BOM.
- `issueCounts(G)`

<!-- /geliştirici -->

## CSV raporu
**Başlık bölümü**
- Besleme yolu
- Açık şalterler
- Etkilenen bağlı yük (kW)
- Yük sembolü adedi
- Devre sayısı
- Panolar
- Paftalar

**DEVRELER tablosu sütunları**
- Pano
- Devre
- Açıklama
- Faz
- Kablo
- Sembol
- Çizim ΣGUC
- Cetvel P
- Hesaba alınan kW

**YÜKLER tablosu sütunları**
- Pano
- Devre
- Sembol
- Adet
- Güç W
- Pafta
- Not: "devre güzergâhtan çıkarıldı" ya da "GUC yok".

## Sınırlar
- Ek kutusu olarak yalnız `VC_BUAT` ve `VC_SAYAC` tanınır. Başka bir buat bloğu kullanıyorsanız `PANO` özniteliğini boş bırakın.
- `PANO` / `DEVRE` özniteliği boş sembol iki devrenin köşesine denk gelirse iki devre birleşir ve devre çakışması bildirilir. Sembole pano ve devreyi yazın.
- Yalnız VoltCAD yük sembolleri yük sayılır: priz ve aydınlatma kategorisi (`electrical.js` `LOAD_CATS`).
- Pano sembolleri `pano` kategorisindedir. Trafo sembolü `VC_TRAFO` yalnız gösterim için trafo düğümüne bağlanır.
- Tek hat şemasındaki `VC_MCB` sembolleri devre şalterine eşlenmez. Hedef pano/devre adıyla ya da şalter ağacından seçilir.
- Bağlantı geometrisi yalnız köşe/uç çakışmasıdır. Yay (bulge) parçaları düz kiriş olarak ele alınır.
- Grafik her komutta, çizim (model ya da pafta) değişince ve pano projesi değişince (içerik imzası karşılaştırılır) yeniden kurulur; artımlı güncelleme yoktur. 20 000 nesnelik bir projede (2 000 devre) kurulum yaklaşık 0,2 s, bir etki sorgusu yaklaşık 0,04 s sürer.
- Pafta ilk kez açılmadıysa pafta nesneleri sayfa içi sırayla (`Pafta#iN`) eşlenir. Açıldığında kimlikler güncellenir. UID taşıyan nesnelerin anahtarı değişmez.
