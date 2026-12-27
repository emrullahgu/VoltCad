# Diziler: ARRAYRECT, ARRAYPATH, ilişkili dizi (ARRAYEDIT)

Seçili nesneleri dikdörtgen ızgarada ya da bir yol boyunca çoğaltır. Kod: `src/arrays.js` (saf geometri ve geri alınabilir belge işlemleri), `src/ext/arrays.js` (komutlar, diyalog, önizleme). Testler: `tests/arrays.test.js`.

## Komutlar
- `ARRAY` / `AR` / `DIZI`: dizi türünü sorar — [Dikdörtgen/Yol/Polar]; son seçilen tür varsayılandır (ARRAYTYPE). Seçim yoksa önce nesne seçimi istenir.
- `ARRAYRECT` / `DIKDIZI`: AutoCAD istemleriyle [ilişKili/Baz noktası/saYı/Aralık/SÜtunlar/SAtırlar/Çıkış], canlı önizleme; Enter oluşturur (`src/commands/array.js`, bkz. [komut-esligi.md](komut-esligi.md)).
- `ARRAYRECTDLG` / `DIZIDIYALOG`: diyalog (satır, sütun, satır/sütun aralığı, dizi açısı, **İlişkili** onay kutusu); değerler değiştikçe çizimde canlı önizleme. Esc ya da İptal hiçbir şey değiştirmez.
- `ARRAYEDIT` / `DIZIDUZENLE`: seçili (ya da tıklanan) ilişkili dizinin diyaloğunu açar; değişiklik tek adımda geri alınır. Özellik panelinde dizi satırındaki **Düzenle…** düğmesi de aynı komutu çalıştırır. İçe aktarılan MINSERT'ler (satır/sütun sayısı > 1 olan INSERT) de düzenlenebilir.
- `ARRAYPATH` / `YOLDIZI`: yol seçimi (çizgi, yay, daire, LWPOLYLINE/POLYLINE, SPLINE, ELLIPSE, 3B polyline'ın XY izdüşümü; dizi, tıklanan uca yakın uçtan başlar), ardından [ilişKili/Yöntem/Baz noktası/Teğet yönü/Öğeler/SAtırlar/Hizala/Çıkış]. Sonuç ayrı kopyalardır. Yalnız 1 öğe sığıyorsa oluşturulmaz, araç açık kalır.
- `ARRAYPOLAR` / `AP`: merkez noktası, ardından [ilişKili/Baz noktası/Öğeler/Ara açı/Doldurma açısı/SAtırlar/öğeleri Yönlendir/Çıkış].
- Menü: **Değiştir → Dizi** altında Dikdörtgen dizi…, Dairesel dizi ve Yol boyunca dizi; **Değiştir → Nesne** altında İlişkili diziyi düzenle….

## Bağıntılar
- Dikdörtgen öğe kayması: Öğenin yeri (sütun no × sütun aralığı, satır no × satır aralığı) vektörünün α kadar döndürülmüşüdür; α dizi açısı (satır doğrultusu = sütunların dizildiği eksen, saat yönü tersi). Öğeler yalnız ötelenir, kendi yönünü korur (VoltCAD kabulü; tüm diziyi döndürmek için ROTATE).
- Dizi açısı diyalogda **etkin KKS'nin (UCS) X eksenine göre** girilir ve gösterilir (KKS yoksa dünya X ekseni): `α = α_KKS + α_girilen`. INSERT'e dünya açısı yazılır; son kullanılan açı KKS'ye göre hatırlanır.
- İlişkili dizi: satır/sütun/aralık/açı alanlı **tek INSERT** (MINSERT eşdeğeri; DXF INSERT grup kodları 70 sütun sayısı, 71 satır sayısı, 44 sütun aralığı, 45 satır aralığı, 50 dönüş). Öğe dünya konumu: `P = ip + R(rot)·((c·44, r·45) + S·(b − bp))`, `S = diag(xScale, yScale)` — aralıklar döndürülür ama ölçeklenmez<!-- geliştirici --> (geometry.js, view3d.js ve ezdxf `multi_insert` aynı yorumu kullanır)<!-- /geliştirici -->.
  - **Doğrudan MINSERT:** seçim tek bir blok eklemesiyse (INSERT, kendisi dizi değil) ve açısı dizi açısına eşitse (|ρ − α| < 10⁻⁹ rad) bu INSERT yerinde MINSERT'e çevrilir: blok adı, öznitelikler (PANO/DEVRE/GUC), dinamik durum ve katman korunur, VC_ARRAY bloğu oluşmaz. ρ = α olduğundan sonuç ilişkisiz kopyalarla aynı geometridir. Metraj (BOQ), devre toplama ve fotometri MINSERT'i zaten `sütun × satır` sembol olarak saydığı için sembol dizisi bu hesaplarda doğru görünür.
  - **VC_ARRAY bloğu:** diğer durumlarda seçim `VC_ARRAY_n` bloğuna alınır ve bu bloğa tek INSERT eklenir. Öğe yönünün açıdan bağımsız kalması için blok içeriği `R(−α)` ile ters döndürülerek saklanır. Seçimde blok/sembol varsa diyalog uyarır: iç içe bloktaki semboller metraj, devre ve fotometri hesaplarına girmez (bkz. Sınırlamalar).
- ARRAYEDIT'te açı değişirse içerik `R(sgn·(α_eski − α_yeni))` ile döndürülür (`sgn = işaret(xScale·yScale)`, aynalı eklemede −1). Açı alanına dokunulmadıysa INSERT açısı aynen korunur (gösterim yuvarlaması yeni blok doğurmaz); 10⁻⁹ rad'dan küçük farklar değişiklik sayılmaz.
- Yol dizisi, eşit böl: açık yolda `s_k = L·k/(n−1)`, kapalı yolda `s_k = L·k/n`. Aralıkla: `s_k = k·d`, sığan öğe sayısı açık yolda `⌊L/d⌋+1`, kapalı yolda `⌈L/d⌉` (adet verilirse üst sınır).
- Öğe matrisi: `M_k = T(P(s_k))·R(θ(s_k) − θ_ref)·T(−B)`; B baz noktası (varsayılan yol başlangıcı → ilk öğe yerinde kalır), θ yol teğeti, θ_ref varsayılan θ(0) ya da Teğet yönü ile seçilen kaynak doğrultusu. Hizalama kapalıyken dönüş 0.
- Yay ve bulge parçalarında konum/teğet analitiktir (`θ = 4·atan(bulge)`<!-- geliştirici -->, geometry.js ile aynı merkez bağıntısı<!-- /geliştirici -->).

## Kabuller
- Varsayılan aralık = seçimin sınır kutusu boyutu × 1,5 (önceki DİZİ diyaloğuyla aynı); proje kabulüdür, kullanıcı değiştirir. Yol dizisinde varsayılan aralık `max(seçim boyutu, L/10) × 1,5`; önceki kullanımdan kalan aralık yeni yolun uzunluğundan büyük ya da eşitse yeniden hesaplanır.
- Diyalog değerleri 12 anlamlı basamakla gösterilir (çok küçük/büyük birimlerde değer sıfıra yuvarlanmaz).
- VC_ARRAY dizisinin baz (ekleme) noktası seçimin sınır kutusunun sol alt köşesidir; INSERT, kaynaklar tek katmandaysa o katmana, değilse geçerli katmana konur.
- Yol dizisinde ilk öğe matrisi birim değilse (baz noktası/teğet yönü seçildiyse) kaynak nesneler ilk öğe konumuna dönüştürülür (kaynaklar dizinin ilk öğesi olur).
- Blok tanımı yalnız `VC_ARRAY_n` adlıysa ve başka başvurusu yoksa (model, paftalar, diğer bloklar) yerinde güncellenir; aksi halde yeni `VC_ARRAY_n` oluşturulur (diğer eklemeler etkilenmez). Dinamik (görünürlük durumlu) bloğun kopyasında durum listesi korunur. Geri al/yinele blok tanımlarını da geri getirir.
- Tek komutta en çok 100 000 nesne (öğe × kaynak nesne; ARRAYEDIT'te öğe × blok nesnesi) üretilir (VoltCAD başarım sınırı); önizleme ilk 400 öğeyi çizer.
- MIRROR, MINSERT'in satır aralığının işaretini de çevirir<!-- geliştirici --> (`document.js` transformEntity; önceden yalnız yScale çevriliyordu)<!-- /geliştirici -->.
- 3B görünüm (`view3d.js`) MINSERT'in tüm satır/sütun öğelerini çizer (önceden yalnız ilk öğe görünüyordu).
- Pafta (kâğıt alanı) sekmesinde de çalışır; VC_ARRAY blokları model ve paftalarca paylaşılan blok tablosuna yazılır.

## Sınırlamalar
- Yalnız dikdörtgen dizi ilişkilidir. Polar ve yol dizisinin istemindeki **ilişKili** seçeneği bunu bildirir ve isteme döner; sonuç ayrı kopyalardır. Yol sonradan değişirse öğeler güncellenmez.
- VC_ARRAY bloğunun içindeki semboller metraj, devre toplama ve fotometri hesaplarına girmez (bu hesaplar iç içe blokları açmaz). Sembol dizilerinde tek sembol seçip dizi açısını sembol açısına eşitleyin (doğrudan MINSERT) ya da ilişkisiz dizi kullanın; mevcut diziyi PARÇALA (X) VC_ARRAY içeriğine (ayrı semboller) açar.
- Doğrudan sembol MINSERT'inde ARRAYEDIT ile açı değiştirilirse blok içeriğinin döndürülmüş kopyası (`VC_ARRAY_n`) kullanılır ve dizi artık sembol olarak sayılmaz (komut satırında uyarı verilir). Doğrudan MINSERT'in öznitelik yazıları (ör. görünür DEVRE etiketi) her öğede çizilir; PARÇALA bu diziyi sembollere değil çizgilere ayırır.
- ARRAYEDIT öğe bazında düzenleme (kaynak değiştirme/öğe silme) ve 3B "seviye" desteklemez; ayrı nesneye dönüştürmek için PARÇALA (X).
- X/Y ölçeği eşit olmayan dizilerde ARRAYEDIT ile açı değiştirilemez.
- ELLIPSE yolu tur başına 1440 noktalı, SPLINE yolu <!-- geliştirici -->geometry.js <!-- /geliştirici -->örneklemesiyle (kontrol noktalı NURBS en çok 400 adım; yalnız uydurma noktalı spline, VoltCAD'in çizdiği Catmull-Rom eğrisi, parça başına 12 adım) çokgenleştirilir; bu yollarda konum/teğet yaklaşıktır (tam elipste sapma < 5·10⁻³ birim).
