# DIŞ İNCELEME BULGULARI (r5-xref): DOĞRULANMADI

Orkestratörün notu: bu bulguları başka bir yapay zekâ salt okuyarak yazdı; yanlış olabilir. Her birini kendi betiğinle yeniden üretmeyi dene. Gerçekse regresyon testiyle düzelt, değilse raporunda nedenini yaz. Bitince BU DOSYAYI SİL; dala kaydetme (commit etme).

# İnceleme Raporu: `r5-xref`

İncelenen değişiklikler: Bağımlı çizgi tipi/yazı stili önekleri, `XBIND`, `XRENAME`, `XOPEN`, `REFEDIT`/`REFCLOSE`, eksik dosya arama ve masaüstü okuma köprüsü (`electron/ipc/xrefs.cjs`, `electron/ipc/images.cjs`), paftada dış referans bağlama/ayırma/ad değiştirme, döngü kırma, sekme başına web dosya belleği, boşaltılmış referans katman saklama ve `XCLIP` (`SPATIAL_FILTER`, ters kırpma anahtar deliği, içbükey dolgu kırpması, iç içe kırpma ve kaynak yaması) (`src/xref.js`, `src/xrefsym.js`, `src/xclip.js`, `src/ext/xref.js`, `src/ext/xrefdlg.js`, `src/dxf/patchwriter.js`, `src/dxf2004.js`, `src/geometry.js`).

## Bulgular

### 1. `keyhole()` içbükey ters kırpma sınırında köprüyü çokgenin kendi kenarından geçirebiliyor

- **Dosya ve satır:** `src/xclip.js:350-358` (etkisi: `src/xclip.js:167-190, 339`)
- **Somut adım / girdi:** İçbükey bir ters kırpma sınırı oluşturulur; örneğin `pts = [0, 10, 10, 0, 10, 10, 6, 6]` ve `bounds = [0, 0, 10, 10]`. Bu kırpma DXF'e yazıldığında `spatialFilterPairs` → `keyhole(pts, bounds)` çağrılır.
- **Beklenen sonuç:** Dış çerçeve köşesi `(o[0], o[1])` ile delik köşesi arasındaki köprü doğru parçası deliğin hiçbir kenarını kesmemeli; oluşan anahtar deliği çokgeni basit (kendini kesmeyen) olmalıdır.
- **Oluşan sonuç:** `keyhole`, delikte `(o[0], o[1]) = (-0.5, -0.5)` noktasına Öklid uzaklığı en küçük olan köşeyi seçer (`src/xclip.js:355`). Örnek çokgende içbükey köşe `(6, 6)` uzaklığı `9.19` ile `(0, 10)` ve `(10, 0)` köşelerinden (`10.51`) daha yakındır. Seçilen `(-0.5, -0.5) → (6, 6)` köprüsü, deliğin `(0, 10) → (10, 0)` kenarını `(5, 5)` noktasında keser. Oluşan kendini kesen `SPATIAL_FILTER` çokgeni AutoCAD'de ve XDATA'sız geri okumada hatalı kırpma üretir; ayrıca `convexParts` kulak kesmeyi tamamlayamayıp (`cut < 0`, `src/xclip.js:183`) ham çokgeni döndürdüğünden dolgu/tarama kırpması da bozulur.
- **Kesinlik:** `kesin`
- **Kısa düzeltme önerisi:** Öklid uzaklığı yerine `x` koordinatı en küçük olan (eşitlikte `y` en küçük) köşeyi seçin: `o[0] < minX` olduğundan `(o[0], o[1]) → (minX, y)` açık doğru parçasının tüm noktaları `x < minX` bölgesinde kalır ve delik kenarlarıyla kesişmesi geometrik olarak imkânsızdır.

### 2. Web sürümünde "Eksik dosyaları klasörde ara…" iç içe eksik dış referansları yüklemiyor

- **Dosya ve satır:** `src/ext/xrefdlg.js:149-176` (ilgili: `src/ext/xref.js:368`)
- **Somut adım / girdi:** Web sürümünde (`!desk()`), üst düzey dış referans `A` yüklü (`LOADED`), onun iç içe dış referansı `B` eksik (`NOTFOUND`) durumdayken palette **Eksik dosyaları klasörde ara…** (`searchMissing`) tıklanır ve dosya seçiciden `B`'nin dosyası seçilir.
- **Beklenen sonuç:** Seçilen dosya önbelleğe alınıp üst referans `A` yeniden yüklenerek iç içe referans `B` çözümlenmeli ve `LOADED` durumuna geçmelidir.
- **Oluşan sonuç:** Web dalı (`src/ext/xrefdlg.js:158-162`) dosyaları `U.cachePut` ile önbelleğe koyar ancak `hit` haritasına hiçbir şey eklemez (`hit.size === 0`). Ardından `U.resolveAll` iç içe referansları atlar (`src/ext/xref.js:368`: `isNestedOnly(doc, r.name)`). Satır 175'te `const tops = new Set(missing().filter(([n]) => hit.has(n))...)` yalnızca `hit` içindeki adlara baktığından `tops` boş kalır, `U.reloadXrefs` hiç çağrılmaz ve kullanıcı doğru dosyayı seçmesine karşın `B` hâlâ eksik görünür.
- **Kesinlik:** `kesin`
- **Kısa düzeltme önerisi:** Web dalında seçilen dosya adlarını eksik referansların `baseName(b._xref.path || b._xref.file)` adlarıyla eşleştirip `hit.set(n, f.name)` olarak işaretleyin (veya `tops` hesabında `!d?.call` iken `cacheGet(doc, b._xref.path || b._xref.file, b._xref.hash)` bulunan eksikleri de dahil edin).

### 3. `XOPEN` ile açılan dosya değiştiğinde başka bir referans zaten `RELOAD` durumundaysa bildirim çıkmıyor

- **Dosya ve satır:** `src/ext/xrefdlg.js:117-119`, `src/ext/xref.js:394-412`
- **Somut adım / girdi:** Masaüstü sürümünde ana çizimde iki yüklü dış referans vardır: `A` (daha önce diskte değişmiş, durumu `RELOAD`) ve `B` (`LOADED`). Kullanıcı `XOPEN` ile `B` dosyasını yeni sekmede açar, değiştirip kaydeder ve ana çizim sekmesine geri döner.
- **Beklenen sonuç:** Açılan `B` dosyası değiştiği için `"Açtığınız dış referans dosyası değişti — XREF paletinden 'Yeniden yükle' ile güncelleyin"` uyarısı gösterilmelidir.
- **Oluşan sonuç:** `src/ext/xrefdlg.js:117` satırındaki `old`, çizimdeki **tüm** `RELOAD` durumundaki referansları sayar (`old = 1`, `A` yüzünden). Satır 119'daki `U.checkStatus(doc, { quiet: true, only })` ise yalnızca `only` kümesindeki (`B`) referansları denetler ve yalnızca `only` içindeki `RELOAD` sayısını (`changed = 1`) döndürür (`src/ext/xref.js:401, 407`). `1 > 1` karşılaştırması `false` çıktığından uyarı hiç gösterilmez.
- **Kesinlik:** `kesin`
- **Kısa düzeltme önerisi:** `old` sayımını tüm referanslar yerine `only` ile eşleşen referanslar üzerinden yapın (`listXrefs(doc).filter((r) => r.status === XREF_STATUS.RELOAD && [...only].some((p) => samePath(p, r.found))).length`) veya `checkStatus` sonrası `listXrefs(doc)` içindeki toplam `RELOAD` sayısını `old` ile karşılaştırın.

### 4. `detachXref` açık paftadan (`L._doc`) silinecek eklemeleri `hostUses` hesabından düşmüyor

- **Dosya ve satır:** `src/xref.js:707-719`, `src/xref.js:543-563`
- **Somut adım / girdi:** Bir dış referans `PLAN` açık bir pafta sekmesine (`L._doc`) eklenir ve bu `INSERT` nesnesinin katmanı bağımlı bir katman (`PLAN|DUVAR`) ya da çizgi tipi bağımlı bir çizgi tipi (`PLAN|EKSEN`) olarak atanır (ör. etkin katman `PLAN|DUVAR` iken ekleme yapılır). Ardından `XDETACH` ile `PLAN` ayrılır.
- **Beklenen sonuç:** Referansın paftadaki eklemesi de silindiğinden, ana çizimde başka hiçbir nesne tarafından kullanılmayan `PLAN|DUVAR` katmanı ve `PLAN|EKSEN` çizgi tipi de silinmelidir.
- **Oluşan sonuç:** `detachXref`, modeldeki silinecek eklemeleri `gone = new Set(refs.model)` ile `doc.items` kopyasından çıkarır (`src/xref.js:713-714`), ancak açık paftalardaki silinecek eklemeler (`paperDeletes`, satır 708) `commitAcross` aşamasında silineceği için o anda hâlâ `L._doc.items` içindedir ve `doc.layouts` süzülmeden `hostUses`'a verilir. `hostUses` (`src/xref.js:550`) bu silinecek eklemeyi ana çizim kullanımı olarak saydığından `dropDependents` `PLAN|DUVAR` katmanını ve `PLAN|EKSEN` çizgi tipini silemez; çizimde artık bağımlı semboller kalır.
- **Kesinlik:** `kesin`
- **Kısa düzeltme önerisi:** `hostUses` çağrısında `layouts` dizisindeki her açık pafta (`L._doc`) için `paperDeletes` içinde silinecek `ids` kümesini de süzün.

### 5. Birden fazla referans aynı anda bağlanırken `mergeChange` aynı `INSERT` üzerindeki `attribs` değişikliklerini eziyor

- **Dosya ve satır:** `src/ext/xref.js:659-672`
- **Somut adım / girdi:** Çizimde iki yüklü dış referans (`A` ve `B`) ve iki özniteliğe sahip bir `INSERT` vardır: `attribs[0]` katmanı `A|DUVAR`, `attribs[1]` katmanı `B|DUVAR`. Kullanıcı her iki referansı birden bağlar (`bindXrefs(['A', 'B'])`, ör. `-XREF` → `B` → `*`).
- **Beklenen sonuç:** Bağlama sonunda `attribs[0].layer` değeri `A$0$DUVAR`, `attribs[1].layer` değeri `B$0$DUVAR` olmalıdır.
- **Oluşan sonuç:** `bindXref(doc, 'A')` ve `bindXref(doc, 'B')` aynı işlem içinde henüz commit edilmemiş özgün `e` üzerinden ayrı değişiklik nesneleri üretir: birincisi `attribs[0]`'ı, ikincisi `attribs[1]`'i değiştirir. `mergeChange(a, b)` (`src/ext/xref.js:661`) `attribs` dizisini öğe bazında birleştirmek yerine `after.attribs = structuredClone(b.after.attribs)` ile tüm diziyi ezer. Sonuçta `attribs[0]` silinmiş olan `A|DUVAR` katmanında kalır.
- **Kesinlik:** `kesin`
- **Kısa düzeltme önerisi:** `mergeChange` içinde `attribs` dizisini indeks bazında `mergeChange` ile (öğe öğe) birleştirin; benzer şekilde `text` nesnesi için alan bazında birleştirme yapın.

### 6. `BIND` işlemi çizgi tiplerinin gömülü yazı stili başvurularını (`elems[].style`) eksik güncelliyor

- **Dosya ve satır:** `src/xref.js:780-799, 823-842`
- **Somut adım / girdi:**
  - Senaryo A: Üst dış referans `A`, iç içe dış referans `B`'nin yazı stilini (`B|ST`) kullanan karmaşık (metinli) bir çizgi tipi (`A|LT`) içerir; `A` bağlanır (`bindXref(doc, 'A')`).
  - Senaryo B: Ana çizimdeki bir çizgi tipi `A|ST` yazı stilini kullanır; `A` bağlanır (`bindXref(doc, 'A')`).
- **Beklenen sonuç:** `B|ST` → `B$0$ST` ve `A|ST` → `A$0$ST` olarak bağlandığında bu stillere başvuran çizgi tiplerindeki `elems[].style` alanları da yeni stil adlarına güncellenmelidir (`renameXref` içinde `src/xrefsym.js:43` satırında yapıldığı gibi).
- **Oluşan sonuç:** `bindTables` (`src/xref.js:841`) `renameLtypeStyles` çağrısına yalnızca kendi `m.styles` haritasını verir (iç içe referansların `all.styles` haritasını vermez) ve `renameHostRefs` (`src/xref.js:780-799`) `doc.ltypes` tablosunu hiç güncellemez. Eski `B|ST` / `A|ST` kayıtları `doc.textStyles`'tan silindiği için söz konusu çizgi tipleri var olmayan stil adlarına başvurmaya devam eder.
- **Kesinlik:** `kesin`
- **Kısa düzeltme önerisi:** `renameHostRefs` sonuna (`src/xref.js:797` yanına) `if (maps.styles?.size && doc.ltypes) for (const [k, d] of doc.ltypes) { const r = renameLtypeStyles(d, maps.styles); if (r !== d) doc.ltypes.set(k, r); }` satırını ekleyin; bu hem iç içe referans hem ana çizim çizgi tiplerini tek yerde kapsar.

## Kontrol Edilen Alanlar

- **Masaüstü güvenlik köprüsü (`electron/ipc/xrefs.cjs`, `electron/ipc/images.cjs`):** `isDrawingBytes` (DWG, binary DXF, UTF-8 BOM, 999 yorumları, tek CR satır sonu), `createImageStore` izin/boyut/uzantı denetimleri, `find` özyineleme derinliği/girdi/süre sınırları ve sembolik bağların izlenmemesi (`withFileTypes: true`).
- **Bağımlı semboller, `XRENAME`, `XBIND` (`src/xref.js`, `src/xrefsym.js`, `src/ext/xref.js`, `src/ext/xrefdlg.js`):** `AD|X` önek kuralı, `0`/`Defpoints`/`CONTINUOUS`/`BYLAYER`/`BYBLOCK` istisnaları, `layerHooks` pencere katman + çizgi tipi geri al/yinele sırası, `_keep` ile kullanılmayan XBIND blok/çizgi tiplerinin DXF'te korunması, `layerpalette.js`/`vplayer.js`/`props/ui.js` listelerinden `|` sembollerinin gizlenmesi.
- **Döngü kırma, iç içe paylaşım ve geri alma (`src/xref.js`, `src/ext/xref.js`):** `breakXrefCycles`, `dropStaleNested`, `shared`/`takenNames` ile aynı adlı farklı klasör dosyalarının ayrılması, pafta sekmesinde `leadOf(doc)` ile geri al yığını tutarlılığı.
- **Boşaltılmış referans VISRETAIN kalıcılığı (`src/dxf2004.js`, `src/ext/xref.js`, `src/xref.js`):** `registerDxfPrepare` geçici katman ekleme ve `finally` temizliği, `markDependentLayers` bayrak `16` (boşaltılmış) vs `48` (yüklü).
- **`XCLIP` kırpma geometrisi ve DXF/yama gidiş-dönüşü (`src/xclip.js`, `src/geometry.js`, `src/dxf/patchwriter.js`, `src/ext/xref.js`):** İç içe `clipNested` (`worldClipPolygon` `on === false` kontrolü dahil), `dropPassFilter`, yabancı `ACAD_XDICTIONARY` girdilerinin `st.into` (`dxfpass.js` → `xref.js` alfabetik sonlandırıcı sırası) ve `patchwriter.js:872-880` ile korunması, `clipFromFilter` XDATA/SPATIAL_FILTER önceliği.
