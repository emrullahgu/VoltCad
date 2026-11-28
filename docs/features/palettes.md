# Araç paletleri ve klavye kısayolları

Sağ paneldeki **Palet** sekmesi adlandırılmış araç paletleri sunar; her palet düğmeleri (öğeler) tutar. Varsayılan olarak **Elektrik** (priz/aydınlatma/pano/zayıf akım sembolleri, E-PRIZ ve E-AYDINLATMA katman ön ayarları, linye çizimi, DEVRE, PANO, METRAJ, AYD, RAPOR, ANTET) ve **Sık komutlar** (L, PL, REC, C, DLI, M, CO, TR, O, H, AA… ile A3 çerçeve ve LISP örneği) paletleri gelir.

**Komutlar:** `PALET` / `PALETLER` / `TOOLPALETTES` sekmeyi açar · `KISAYOL` / `KISAYOLLAR` / `CUI` kısayol diyaloğunu açar (ikisi Araçlar ▾ menüsünde de var).

## Öğe türleri
- **Komut / makro:** satırlar sırayla çalışır. Tek sözcük (`PL`, `DLI`, `symbol:VC_SPOT`) komutu başlatır ve sonraki adım için komutun bitmesi (Enter) beklenir; tek başına sayı/koordinat (`0,0`, `@100<90`) etkin komuta girdi olur; `KOMUT arg arg` satırı .scr betiği gibi betik motorunda çalışır (boşluk = Enter, `\` = kullanıcı girdisi, `"…"` = boşluklu metin); `(…)` AutoLISP ifadesidir (çok satırlı olabilir); `^C^C_LINE;0,0;100,0;;` AutoCAD CUI makrosudur (`;` = Enter, `\` = duraklama); `;` ile başlayan satır açıklamadır. Esc makronun kalanını iptal eder. Yinelenen makro (`*^C^C`) ve DIESEL desteklenmez.
- **Sembol:** VoltCAD sembolünü `symbol:AD` aracıyla yerleştirir (Sembol sekmesindeki boy ve oto. katman ayarlarıyla).
- **Blok:** seçili blok eklemesinden ya da çizimdeki blok listesinden alınır. Tanım (iç içe bloklar, anonim ölçü blokları, kullanılan katmanların adı/rengi/çizgi tipi, INSUNITS) JSON olarak palette saklanır; böylece başka çizimlere de eklenebilir. Hedef çizimde aynı adlı blok varsa çizimdeki tanım kullanılır ve içerik farklıysa uyarılır (AutoCAD davranışı); çakışan anonim adlar (`*D7`) yeniden numaralanır. Sabit olmayan ATTDEF'ler varsayılan değerle ATTRIB olur. Yerleştirirken `A90` açı, `Ö2` ölçek.
- **Katman / renk ön ayarı:** geçerli katmanı ve yeni nesne rengini (ACI; ByLayer/ByBlock) ayarlar; katman yoksa verilen renkle oluşturur.

Sembol ve blok öğeleri tuvale **sürükle-bırak** ile yerleştirilebilir; sürükleme sırasında önizleme ve nesne yakalama (OSNAP) çalışır.

## Saklama, dışa/içe aktarma
Paletler `localStorage` (`voltcad.palettes`), kısayollar `voltcad.shortcuts` anahtarındadır. *Palet işlemleri* altında tek paleti ya da tümünü (kısayollarla) `{"format":"voltcad-palettes","version":1,…}` JSON dosyasına aktarabilir, **Ekle** (aynı adlılar "(2)" ekiyle, çakışan kimlikler yenilenir, öğeye bağlı kısayollar yeni kimliğe taşınır) veya **Değiştir** kipinde içe alabilirsiniz. İçe alınan her öğe doğrulanır; geçersizler uyarıyla atlanır. Sınırlar: 50 palet, palet başına 300 öğe, blok başına 1 MB JSON.

## Klavye kısayolları
Kısayol alanına tıklayıp tuşlara basarak kaydedilir; hedef bir makro ya da palet öğesi olabilir. Harf/rakamlar fiziksel tuşa göre adlanır (Türkçe Q'da "i" tuşu `İ`, "ı" tuşu `I`). Mevcut kısayolları bozmamak için şunlar **atanamaz**: VoltCAD kısayolları (Ctrl+O/S/Shift+S/P/Z/Shift+Z/Y/A/F, Esc, Enter, Boşluk, Del, F3, F7, F8, F10, F11, F12), tarayıcı/sistem ve metin düzenleme kısayolları (Ctrl+W/T/N/Tab/R/L/C/V/X, F5, F6, F1, Alt+F4, Alt+←, Ctrl+1…9, sayfa yakınlaştırma…), AltGr ile aynı olan Ctrl+Alt birleşimleri (Türkçe klavyede @ € { [ ] } \ | yazar) ve Ctrl/Alt içermeyen harf/rakamlar. İşlev tuşları (F2, F4, F9…) tek başına kullanılabilir. Metin alanlarında kısayollar çalışmaz; komut satırında yalnız Ctrl/Alt/F birleşimleri çalışır.

## Kabuller ve sınırlamalar
- Bu özellik mühendislik hesabı yapmaz. Birim dönüşümünde yalnız tanım gereği kesin çarpanlar kullanılır (1 in = 25,4 mm; 1 ft = 304,8 mm; 1 yd = 914,4 mm; mm/cm/dm/m/km); diğer/birimsiz INSUNITS için ölçek 1 alınır. A3 çerçeve makrosu ISO 216 A3 (420 × 297 mm) boyutunu çizer.
- Katman renkleri (E-PRIZ turuncu, E-AYDINLATMA sarı, E-LINYE kırmızı…) uygulamanın mevcut sembol katmanı kabulleridir, standart değildir; öğe düzenleyicide değiştirilebilir.
- Betik satırları VoltCAD betik motorunun desteklediği komutlarla (LINE, PLINE, RECTANG, CIRCLE, TEXT, INSERT, -LAYER, CHPROP, MOVE/COPY/ROTATE/SCALE/MIRROR, ZOOM…) ve tanımlı LISP `C:` komutlarıyla sınırlıdır; diğer komutlar tek sözcük (etkileşimli) olarak kullanılmalıdır.
- Paletler tarayıcıya/cihaza özeldir; başka cihaza JSON dışa aktarmayla taşınır. Blok öğesi eklendiğinde blok tanımı geri alınamaz biçimde çizime girer (ekleme geri alınabilir; kullanılmayan tanım PURGE ile temizlenir).
