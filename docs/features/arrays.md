# Diziler: ARRAYRECT, ARRAYPATH, ilişkili dizi (ARRAYEDIT)

Seçili nesneleri dikdörtgen ızgarada ya da bir yol boyunca çoğaltır. Kod: `src/arrays.js` (saf geometri ve geri alınabilir belge işlemleri), `src/ext/arrays.js` (komutlar, diyalog, önizleme). Testler: `tests/arrays.test.js`.

## Komutlar
- `ARRAY` / `AR` / `DIZI`: dizi türünü sorar — `D` dikdörtgen (Enter), `Y` yol, `P` polar (mevcut ARRAYPOLAR).
- `ARRAYRECT` / `DIKDIZI`: diyalog (satır, sütun, satır/sütun aralığı, dizi açısı, **İlişkili** onay kutusu); değerler değiştikçe çizimde canlı önizleme.
- `ARRAYEDIT` / `DIZIDUZENLE`: seçili (ya da tıklanan) ilişkili dizinin diyaloğunu açar; değişiklik tek adımda geri alınır. Özellik panelinde dizi satırındaki **Düzenle…** düğmesi de aynı komutu çalıştırır.
- `ARRAYPATH` / `YOLDIZI`: yol seçimi (çizgi, yay, daire, LWPOLYLINE/POLYLINE, SPLINE, ELLIPSE, 3B polyline'ın XY izdüşümü), ardından komut satırı seçenekleri: `A<n>` adet, `M<d>` aralıkla yerleştir, `E` eşit böl, `H` hizalamayı aç/kapa, `B` baz noktası, `T` teğet yönü (iki nokta), `R` ters yön, Enter oluştur. Sonuç ayrı kopyalardır.
- "Araçlar ▾" menüsünde: Dikdörtgen dizi…, Yol boyunca dizi, İlişkili diziyi düzenle….

## Bağıntılar
- Dikdörtgen öğe kayması: `d(r,c) = R(α)·(c·Δsütun, r·Δsatır)`; α dizi açısı (satır ekseni, saat yönü tersi). Öğeler yalnız ötelenir, kendi yönünü korur (VoltCAD kabulü; tüm diziyi döndürmek için ROTATE).
- İlişkili dizi: seçim `VC_ARRAY_n` bloğuna alınır, satır/sütun/aralık/açı alanlı **tek INSERT** eklenir (MINSERT eşdeğeri; DXF INSERT grup kodları 70 sütun sayısı, 71 satır sayısı, 44 sütun aralığı, 45 satır aralığı, 50 dönüş). Öğe dünya konumu: `P = ip + R(rot)·((c·44, r·45) + S·(b − bp))`, `S = diag(xScale, yScale)`. Öğe yönünün açıdan bağımsız kalması için blok içeriği `R(−α)` ile ters döndürülerek saklanır; ARRAYEDIT'te açı değişirse içerik `R(sgn·(α_eski − α_yeni))` ile döndürülür (`sgn = işaret(xScale·yScale)`, aynalı eklemede −1).
- Yol dizisi, eşit böl: açık yolda `s_k = L·k/(n−1)`, kapalı yolda `s_k = L·k/n`. Aralıkla: `s_k = k·d`, sığan öğe sayısı açık yolda `⌊L/d⌋+1`, kapalı yolda `⌈L/d⌉` (adet verilirse üst sınır).
- Öğe matrisi: `M_k = T(P(s_k))·R(θ(s_k) − θ_ref)·T(−B)`; B baz noktası (varsayılan yol başlangıcı → ilk öğe yerinde kalır), θ yol teğeti, θ_ref varsayılan θ(0) ya da `T` ile seçilen kaynak doğrultusu. Hizalama kapalıyken dönüş 0.
- Yay ve bulge parçalarında konum/teğet analitiktir (`θ = 4·atan(bulge)`, geometry.js ile aynı merkez bağıntısı).

## Kabuller
- Varsayılan aralık = seçimin sınır kutusu boyutu × 1,5 (önceki DİZİ diyaloğuyla aynı); proje kabulüdür, kullanıcı değiştirir.
- İlişkili dizinin baz (ekleme) noktası seçimin sınır kutusunun sol alt köşesidir; INSERT, kaynaklar tek katmandaysa o katmana, değilse geçerli katmana konur.
- Yol dizisinde ilk öğe matrisi birim değilse (baz noktası/teğet yönü seçildiyse) kaynak nesneler ilk öğe konumuna dönüştürülür (kaynaklar dizinin ilk öğesi olur).
- Blok tanımı yalnız `VC_ARRAY_n` adlıysa ve başka başvurusu yoksa yerinde güncellenir; aksi halde yeni `VC_ARRAY_n` oluşturulur (diğer eklemeler etkilenmez). Geri al/yinele blok tanımlarını da geri getirir.
- MIRROR, MINSERT'in satır aralığının işaretini de çevirir (`document.js` transformEntity; önceden yalnız yScale çevriliyordu).

## Sınırlamalar
- Polar dizi ilişkili değildir (ayrı kopyalar); yol dizisi de ilişkili değildir, yol sonradan değişirse öğeler güncellenmez.
- ARRAYEDIT öğe bazında düzenleme (kaynak değiştirme/öğe silme) ve 3B "seviye" desteklemez; ayrı nesneye dönüştürmek için PARÇALA (X).
- X/Y ölçeği eşit olmayan dizilerde ARRAYEDIT ile açı değiştirilemez.
- ELLIPSE yolu tur başına 1440 noktalı, SPLINE yolu geometry.js örneklemesiyle (en çok 400 adım) çokgenleştirilir; bu yollarda konum/teğet yaklaşıktır (testte tam elipste < 5·10⁻³ birim).
- Tek komutta en çok 100 000 nesne (öğe × kaynak) üretilir (VoltCAD başarım sınırı); önizleme ilk 400 öğeyi çizer.
