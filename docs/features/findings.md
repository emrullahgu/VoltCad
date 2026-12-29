# Bulguların kural motoruna taşınması (Dalga 2c-14b)

**Ne yapar:** Bağlantı denetimi (NETDENETIM), harmonik analizi, OG/AG koruma koordinasyonu, yıldırımdan korunma ve pano cetveli uygunsuzlukları tek bulgu şemasıyla<!-- geliştirici --> (SIMARIS/EPLAN araştırması §4.3; `src/rules.js`)<!-- /geliştirici --> üretilir. Sonuç olarak:

- **MESAJLAR** paleti (KURALDENETIM ile) bu hesapların bulgularını da gösterir: şiddet, kod, madde başvurusu, düzeltme önerisi, yok say / geri al, CSV ve tıklayınca çizimde yakınlaş + seç.
- **NETDENETIM** diyaloğu, kural motorunun `net` paketiyle aynı bulguların görünümüdür: her satırda kod ve öneri, "Seç (n)" ve **Yok say / Geri al** (MESAJLAR ile ortak yok sayma listesi; .vcad ve DXF XDATA ile saklanır); "Mesajlar" düğmesi paleti açar.
- **Elektrik hesap raporu "4. Sonuç"** listesi bulgulardan kurulur: her madde eski metniyle aynıdır, sonuna köşeli parantez içinde madde başvurusu eklenir (ör. `• ADP: kesme kapasitesi Ik3 8 kA > Icn 6 kA [IEC 60364-4-43 434.5.1 (…)]`).
- **"3A. Ek hesaplar" ve "4. Sonuç":** rapora eklenen her çalışmanın "uygun değil" ya da sınır aşımı sonuçta uygunsuzluk, "kontrol edilemedi" ve "güncel değil" sonucu sonuçta "koşul kontrol edilemedi" olarak adıyla yazılır; bunlardan biri varken "tüm koşullar sağlanmaktadır" cümlesi yazılmaz. Yük akışı, motor kalkışı, dengesiz akış, harmonik ve flicker sınır aşımları tür başına tek satırdır ("(+3)": üç tane daha; ayrıntı bölümde). Rapora eklenmeyen çalışma sonuca katılmaz. MESAJLAR'da bu raporun kapsamı dışında kalan açık hatalar (yangın kablosu, rapora eklenmemiş hesaplar) varsa sonuç bölümü sayılarını yazar; güncel denetim sonucu yeniden kullanılır.<!-- geliştirici --> Bağlantı: `src/rules/calcfind.js` `reportFinding` / `sectionErrors` / `sectionVerdict`; yeni bölüm `tests/gemyuksek-rapor.test.js` tablosuna eklenir.<!-- /geliştirici -->
- Pano cetveli çıktıları (`panel.js rowIssues`, pano düzenleyicisi, OTODEVRE uygunsuz satırları) **değişmez**; aynı kural tanımlarından (`src/rules/panel-rows.js`) gelir.

## Komutlar

Yeni komut yoktur; mevcut komutlar genişletildi.

| Komut (Türkçe / AutoCAD tarzı) | Ne olur |
|---|---|
| `KURALDENETIM` / `RULECHECK`, `CHECKRULES` | Tüm etkin paketler (panel, net, drawing **+ harm, prot, lps**) çalışır, MESAJLAR açılır |
| `MESAJLAR` / `MESSAGES` | Bulgu paleti; paket süzgecinde "Harmonik analizi", "OG/AG koruma koordinasyonu", "Yıldırımdan korunma" görünür |
| `KURALLAR` / `RULES` | Yeni paketler ve her bulgu kodu ayrı kural olarak listelenir (madde ve öneriyle); tek tek kapatılabilir (.vcad içinde saklanır) |
| `NETDENETIM` / `NETCHECK` | Bağlantı denetimi — bulgu görünümü (kod, öneri, yok say) |

## Model

Bulgular hesap pencerelerindeki sonuçlardan üretilir: elektrik ağı, pano, harmonik, koruma, yıldırım. "Yok say" dediğiniz bulgu yeniden
hesapta yok sayılmış kalır; düzelen bulgu bir değerlendirme boyunca "Düzeldi" görünür.
- "Yakınlaş / seç" bulgunun çizimdeki karşılığını seçer (bulgu başına en çok 2000 nesne). Çizimde karşılığı yoksa palet "çizimde karşılığı yok"
  der.
- Hesaplar proje verisini değiştirmez. Hiç kullanılmamış pencerenin örnek verisi bulgu üretmez: örnek yük değiştirilmeden harmonik, cihaz
  eklenmeden koruma, analiz yapılmadan yıldırım bulgusu çıkmaz.

<!-- geliştirici -->
Bulgu şeması (değişmedi, `src/rules.js`): `{id, code, severity, message, text, pack, source, rule, clause, fix, fixCmd, state, mode, refs: {uids, panel, circuit, ents}, uid, data}`.

| Paket (`source`) | Dosya | Veri | Kodlar |
|---|---|---|---|
| `net` (`net`) | `src/rules/net.js` (mevcut), görünüm `src/rules/views.js` | bağlantı grafiği `G.issues` | `NET.<TÜR>` |
| `panel` (`dim`) | `src/rules/panel.js`, `panel-rows.js` (mevcut) | pano projesi | `PNL.*` |
| `harm` (`pq`) | `src/rules/calc.js` | `project.ext.harmonics` | `HARM.TDD`, `HARM.IH`, `HARM.THDV`, `HARM.VH`, `HARM.RES`, `HARM.TRAFO`, `HARM.INPUT`, `HARM.NOTE` |
| `prot` (`tcc`) | `src/rules/calc.js` | `project.ext.mvprot` | `PROT.CTI`, `PROT.CLEAR`, `PROT.INRUSH`, `PROT.WITHSTAND`, `PROT.INPUT`, `PROT.NOTE` |
| `lps` (`lps`) | `src/rules/calc.js` | `project.ext.lightning` (`last` analiz özetleri + ayırma mesafesi girdileri) | `LPS.PLAN`, `LPS.SECT`, `LPS.MESH`, `LPS.DOWN`, `LPS.SEP` |

- Bağdaştırıcılar (`src/rules/calcfind.js`, içe aktarmasız): `harmFindings(r)`, `protFindings(coord)`, `lpsFindings(st, sep)` hesap sonucundan ham bulgu üretir. `report: true` yalnız raporun uygunsuzluklarını verir; varsayılan kipte palet için bilgi (`*.NOTE`) ve kontrol edilemedi (`*.INPUT`) bulguları da eklenir.
- Rapor bölümleri (`registerReportSection`) eskisi gibi `ctx.issues` dizisine **metin** ekler (eklentilerle geriye uyumlu); `reportFinding(ctx, bulgu)` aynı anda `ctx.findings` dizisine şemalı bulguyu (`at` = metnin sırası) ekler. `issueFindings(issues, findings)` Sonuç listesini kurar; şemalı bulgusu olmayan düz metinler `textFinding` ile metnin başına göre sınıflanır (pano ısıl hesabı `THERM.*`, topraklama ağı `EARTH.*`, kayıplar `LOSS.*`, bilinmeyen `RPT`).
- Bölüm hata verirse ya da hesabı yapılamazsa `sectionFailed(ctx, ileti)` sonuç listesine `RPT.SECTION` (`unchecked`) bulgusu ekler: denetimi yapılmamış bölüm varken rapor koşulların sağlandığını yazmaz. Bölüm kendi hatasını yutmamalıdır. Hata fırlatmadan sonuç vermeyen çalışmalar da (yakınsamayan akış, geçersiz röle / akü / kablo girdisi) aynı yolla bildirilir; bölümde “Hata” yazılan hesap bulguları (`severity: 'error'`: yük akışı, dengesiz akış, ağ harmonik, motor kalkışı, GES bağlantı, DC kısa devre, akü, trafo yüklenmesi) `sectionErrors(ctx, başlık, bulgular, toOut)` ile `RPT.CALC` olarak sonuca girer; uyarılar yalnız bölümde kalır. Çizim yalnız `D.path` / `D.text` ile yapılır (`D.ops` Word belgesinde yoktur).
- Pano satırı: `rowFindings(pn, row)` = `rowIssues` ile aynı kurallar, sıra ve metin + kod / madde / öneri; `rowReportFinding` raporun eski "Pano / devre N (açıklama): …" satırını verir (birden çok kural: kod `PNL.ROW`, kodlar `data.codes` içinde, maddeler birleşik).
- **Kararlı kimlik:** hesap bulgularının kimliği kod + anahtardan (ör. `LPS.PLAN`, anahtar `plan`; CTI: üst / alt cihaz kimliği + arıza durumu; trafo kontrolleri: trafo kimliği + kontrol kimliği `inrush` / `th3` / `th1` — etiket tk değerini içerdiğinden kullanılmaz, tk değişince yok sayma korunur) türetilir; çizim nesnesi kimliklerinden bağımsızdır → yok sayma yeniden hesapta korunur, düzelen bulgu bir değerlendirme boyunca "Düzeldi" görünür.
- **Yakınlaş / seç:** harmonik → `E-HARMONIK`, koruma → `E-KORUMA-TCC` katmanındaki yerleştirilmiş grafik; yıldırım → `YK-KORUNMAYAN` (plan), `YK-KESIT-TEMAS` (kesit), `YK-AG-HATA` (ağ), `YK-INIS` (iniş), `YK-INIS` + `YK-ILETKEN` (ayırma). Bulgu başına en çok 2000 nesne. Çizimde karşılığı yoksa palet "çizimde karşılığı yok" der.
- Hesaplar proje verisinin **kopyası** üzerinde yapılır; proje değişmez. Harmonik paketi, diyaloğun açılışta koyduğu örnek yük değiştirilmemiş ve çalışma rapora eklenmemişse bulgu üretmez. Koruma paketi cihaz yoksa, yıldırım paketi analiz yapılmamışsa (boş `last`) bulgu üretmez.
- Paketler `src/ext/findings.js` tarafından yerleşik olarak kaydedilir (`registerCalcPacks`); aynı kimlikli kullanıcı JSON paketi yüklenemez.
<!-- /geliştirici -->

## Bağıntılar ve madde başvuruları

Madde numaraları kendi ifademizle verilir; standart metni kopyalanmamıştır. Hesap bağıntıları ilgili modül belgelerindedir (`harmonics.md`, `mvprot.md`, `lightning.md`, `rules.md`).

| Kod | Şiddet | Koşul | Başvuru |
|---|---|---|---|
| `HARM.TDD` | Hata | TDD = √ΣIh²/IL > sınıf sınırı | IEEE 519-2022 5.2, Tablo 2 (Isc/IL sınıfı) |
| `HARM.IH` | Hata | Ih/IL > bireysel sınır (h = 2…50) | IEEE 519-2022 5.2, Tablo 2 |
| `HARM.THDV` | Hata | THDv = √ΣVh² / U1 > sınır | IEEE 519-2022 5.1, Tablo 1 |
| `HARM.VH` | Hata | Vh/U1 > bireysel sınır | IEEE 519-2022 5.1, Tablo 1 |
| `HARM.RES` | Uyarı | h_r = √(Xc/(X1 + XL)), akım bulunan harmoniğe ±%10 yakın | proje kabulü (±%10) |
| `HARM.TRAFO` | Hata | Irms/IR > Imax = √(PLL-R/(1 + FHL·PEC-R)) | IEEE C57.110 |
| `PROT.CTI` | Hata | Δt = t_üst − t_alt < CTI (alt cihaz konumundaki arıza akımında) | IEC 60255-151:2009 4.4.1.3 denklem (1); CTI proje kabulü |
| `PROT.CLEAR` | Hata | girilen arıza akımında alt cihaz da üst cihaz da açmıyor | IEC 60364-4-43 430.3 |
| `PROT.INRUSH` | Hata | OG koruması mıknatıslanma ani akımı noktasında açıyor | mıknatıslanma noktası proje kabulü |
| `PROT.WITHSTAND` | Hata | ısıl dayanım noktasında süre aşılıyor (I = U/(√3·(Zt+Zs)), 2 s) | IEC 60076-5:2006 4.1.2–4.1.3 |
| `LPS.PLAN` / `LPS.SECT` | Hata | yuvarlanan küre çatıya / yapıya değiyor (r = √(2Rh − h²)) | IEC 62305-3:2010 5.2.2, Tablo 2, Ek A |
| `LPS.MESH` | Hata | göz > w × w ya da çatı ağ dışında | IEC 62305-3:2010 5.2.2, Tablo 2 |
| `LPS.DOWN` | Hata | n < max(2; ⌈P/d⌉) | IEC 62305-3:2010 5.3.3, Tablo 4 |
| `LPS.SEP` | Hata | d < s = ki·(kc/km)·l | IEC 62305-3:2010 6.3, denklem (4), Tablo 10–12 |
| `PNL.ICN` | Hata | Icn < Ik3 | IEC 60364-4-43 434.5.1 |
| `PNL.FEEDIZ` | Hata | ana şalter In > besleme Iz′ | IEC 60364-4-43 433.1 |
| `PNL.*` satır kuralları | — | <!-- geliştirici -->`src/rules/panel-rows.js` <!-- /geliştirici -->(433.1, 525, 411.4.4, 411.4.5, 411.3.3, IEC 60898-1 bantları) | rules.md |

2024 baskısında IEC 62305-3 tablo numaraları değişmiştir (lightning.md); kodlar 2010 numaralandırmasıyla verilir.

## Kabuller

- Rapordaki uygunsuzluklar `error` (Hata) şiddetindedir; yalnız paralel rezonans yakınlığı `warning` (risk) sayılır. Girdisi eksik hesap `unchecked` (Kontrol edilemedi), hesap notları (`IL = I1` kabulü, etkin aralık dışı, kademe yok …) `info` şiddetindedir ve rapora eklenmez (raporda zaten "Uyarı:" satırı olarak yazılır).
- Sonuç listesindeki madde metni aynı kalır; yalnız sonuna madde başvurusu eklenir. Eski bölümler ve üçüncü taraf eklentiler `ctx.issues` dizisine metin eklemeye devam edebilir; o metinler metin başına göre sınıflanır.
- NETDENETIM başlığındaki sayılar (`hata / uyarı / bilgi`) bağlantı grafiğinin toplamlarıdır (yok sayılanlar dahil); yok sayılan satırlar soluk gösterilir.
- Örnek veri yoktur; bulgular yalnız kullanıcının girdiği hesap verisinden üretilir.

## Sınırlamalar

- HARMONIK / KORUMA / YK pencerelerindeki girdi değişiklikleri çizim değişikliği üretmez; bu nedenle pencerelerin proje kaydı (`persist`) `calcInputChanged()` (src/ext/findings.js) ile canlı denetimi (`RULELIVE = 1` ve denetim en az bir kez çalışmışsa) gecikmeli olarak yeniden planlar — MESAJLAR'daki HARM./PROT./YKS. bulguları güncel kalır.
- Yıldırım bulguları son analiz özetinden (`last`) gelir; YK katmanları sonradan elle değiştirilirse analiz komutu yeniden çalıştırılmalıdır.
- Hesap bulgularının pano / devre başvurusu yoktur (proje kapsamlı); harmonik çalışmasının hangi baraya ait olduğu modelde tutulmaz.
- `PANOISI` penceresinin ısıl hesabı ve kayıplar ayrı paket olarak MESAJLAR paletine taşınmadı (yalnız rapor Sonuç listesinde sınıflanır). Pano yerleşiminin ısıl denetimi (`PANO.ISI`, `PANO.ISI.CIHAZ`) `cabinet` paketiyle paletin içindedir ([cabcheck](cabcheck.md)). Topraklama ağından yalnız UTp(tf) eğrisinin doğrulanması ve dokunma gerilimi denetimi (`TOPRAK.VERI`, `TOPRAK.UTP`) `earthlp` paketiyle paletin içindedir ([earthlp](earthlp.md)).
- HARMONIK, KORUMA ve YK pencerelerinin kendi sonuç görünümleri (tablolar, UYGUN / UYGUN DEĞİL rozetleri) değişmedi; aynı hesap sonucunu gösterirler, ancak bulgu kodu / madde / yok sayma durumu yalnız MESAJLAR paletinde görünür (bu pencereler henüz bulgu görünümüne dönüştürülmedi).
- NETDENETIM (src/ext/impact.js) kural motoru eklentisini (src/ext/rules.js) tembel `import()` ile yükler; statik içe aktarma eklenti yükleme sırasını (Araçlar menüsü, commit / native kanca sırası) değiştirirdi.

## Testler

`tests/findings.test.js`: paket doğrulaması ve kod tablosu tutarlılığı; harmonik / koruma / yıldırım bağdaştırıcılarının rapor metinleriyle birebir eşliği (rapor bölümleri gerçek çağrılarla); kural motoru değerlendirmesi (kararlı kimlik, proje değişmezliği, yok sayma, düzeldi durumu, kural kapatma, katman başvuruları); `rowFindings` = `rowIssues`; Sonuç eşlemesi ve metin sınıflama; gerçek `electricalReport` Sonuç maddeleri (madde başvurulu); `netFindings` = `net` paketi (kimlik ve seçim başvuruları eski diyalogla aynı); NETDENETIM diyaloğunda kod, öneri, ortak yok sayma. `tests/findings-fix.test.js`: impact.js'in src/ext/rules.js'i statik yüklememesi (menü sırası), hesap penceresi girdisinin canlı denetimi planlaması, PROT.INRUSH / PROT.WITHSTAND kimliğinin tk değişiminde korunması.
