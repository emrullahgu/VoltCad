# Yazı stilleri ve karmaşık çizgi tipleri (textltype)

**Ne yapar:** DWG/DXF'teki STYLE tablosunu (yazı tipi dosyası, sabit yükseklik 40, genişlik 41, eğiklik 50, bayrak 70) belgeye alır; yazıları ekranda, PDF'te ve SVG'de genişlik faktörü + eğiklikle çizer. İçinde yazı bulunan çizgi tiplerinin (GAS_LINE, HOT_WATER_SUPPLY…) gömülü yazılarını çizgi boyunca çizer, DXF 2004 dışa aktarımında LTYPE öğelerini ve STYLE kayıtlarını korur. Pafta pencerelerinde PSLTSCALE uygulanır. Stil tablosu ve PSLTSCALE `.vcad` içinde de saklanır.

**Komutlar:** `STYLE` / `ST` / `YAZISTILI` (stil listesi, yazı tipi, sabit yükseklik, genişlik, eğiklik düzenleme; geri alınabilir) · `LINETYPE` / `LTYPE` / `CIZGITIPI` (çizgi tipleri, gömülü öğeler, kullanım sayısı, LTSCALE ve PSLTSCALE) · `PSLTSCALE` (0/1). Araçlar menüsünde de vardır. Nesne çizgi tipi ölçeği (48) Özellik panelindeki "Tip ölçeği" alanıdır.

**Bağıntılar (kaynak: AutoCAD DXF Reference — STYLE, TEXT, MTEXT, LTYPE grup kodları; AutoCAD Customization Guide "Text in Custom Linetypes"):**
- TEXT/ATTRIB/ATTDEF: genişlik = nesnenin 41'i, eğiklik = nesnenin 51'i (AutoCAD bunları oluştururken stilden kopyalar; stil sonradan değişse mevcut tek satırlı yazı değişmez). Stilden yalnız yazı tipi alınır; nesne yüksekliği 0 ise stilin sabit yüksekliği.
- MTEXT: kendi genişlik/eğiklik alanı yoktur → stilin 41 ve 50 değerleri uygulanır (satır kaydırma genişliği de wf'ye bölünür).
- Eğik yazı dönüşümü (yazı ekseninde): x' = wf·x + tan(θ)·y, y' = y — eğim açısı genişlik faktöründen bağımsızdır (ezdxf `mtext_complex` ile aynı). PDF: Tm = R(α)·[[wf, tanθ],[0, 1]].
- Desen uzunluğu = tanım × LTSCALE × nesne ölçeği (48). PSLTSCALE=1 iken pafta penceresinde ayrıca × 1/ölçek (ölçek = pencere yüksekliği / görünüm yüksekliği) → desen kâğıtta her pencerede aynı boydadır; PSLTSCALE=0 iken desen model birimiyle pencereyle birlikte ölçeklenir.
- Gömülü yazı (74 bit 2): köken = taşıyan öğenin sonu + X·u + Y·n (u çizgi yönü, n sol normal), yükseklik = S × (stil sabit yüksekliği, 0 ise 1) × desen ölçeği, açı = çizgi yönü + R (74 bit 1 ise mutlak A), sol-taban hizalı.
- Örnek (acad.lin GAS_LINE `A,.5,-.2,["GAS",STANDARD,S=.1,R=0.0,X=-0.1,Y=-.05],-.25`, ölçek 1, 10 birim yatay çizgi): yazılar x = 0.6 + 0.95k (k = 0…9), y = −0.05, h = 0.1 → 10 yazı (testte doğrulanır).

**Kabuller:** S = 0 ise 1 alınır (proje kabulü). Desen evresi ekrandaki kesik çizgiyle aynıdır: ilk çizgi (≥0) öğesinden başlar, polyline köşelerinde kesintisiz sürer; AutoCAD'in "A" hizalaması (uçları tam çizgiyle bitirme) uygulanmaz. Yazı, öğe sonu çizgi uzunluğunu aşıyorsa çizilmez.

**SHX yaklaşımı (SHX dosyası yoktur, glif ve karakter genişlikleri farklıdır):** txt, simplex, romans, romand, isocp/isoct(2,3), cyrillic, gdt → Arial (sans) · monotxt → Courier New · complex, romanc, romant, greek*, gothic* → Times New Roman · italic, italicc, italict → Times italik · scripts, scriptc → el yazısı (cursive) · sy* sembol fontları → Arial (sembol glifleri eşlenmez) · bilinmeyen SHX → Arial. TTF: arial, times, cour, calibri, tahoma, verdana, consola, isocpeur… bilinen aileye; bilinmeyen TTF dosya adıyla denenir, yoksa Arial.

**Sınırlamalar:**
- LTYPE 50 birimi: DXF Reference "radyan" der; genel kural (50–58 derece), libredwg-web okuyucusu ve ezdxf derece kullanır. Okuyucumuzla tutarlılık için DXF'e derece yazılır; gerçek bir AutoCAD dosyasıyla doğrulanmadı.
- Şekil öğeleri (74 bit 4, ör. ltypeshp.shx) çizilmez (boşluk kalır); dışa aktarımda şekil dosyası stili biliniyorsa korunur, bilinmiyorsa düz boşluk yazılır. Stili çözülemeyen yazı öğesi Standard'a bağlanır.
- libredwg-web dönüştürücüsü STYLE sabit yüksekliğini 0 verir ve LTYPE 340 başvurusunu atlar; bunlar ham nesnelerden (`enrichTables`) tamamlanır.
- PDF tek yazı tipiyle (Helvetica) yazılır: genişlik ve eğiklik uygulanır, yazı tipi ailesi/italik uygulanmaz. U (upright) bayrağı, dikey stil, ters/baş aşağı (71), büyük yazı tipi (bigfont) ve MTEXT satır içi \W/\Q/\f kodları uygulanmaz.
