# SEMAURET — devre / motor listesinden şema sayfası üretimi (E20)

**Dosyalar:** `src/schemgen.js` (kural tablosu, sütun doluluğu, sayfa donatısı, kesinti noktaları, DT ataması, kilit, tek geri alma — saf mantık), `src/schemgen-macros.js` (yerleşik makrolar: DOL, yıldız / üçgen, frekans dönüştürücü, besleme), `src/ext/schemgen.js` (komutlar, diyalog, `.vcad` / DXF kalıcılığı), `src/symbols.js` (eksik IEC 60617 sembolleri, `// ---- d3b/schemgen ----` bölümü), `src/devices.js` (iki yeni işlev türü: `trip`, `drive`), `src/schemnet.js` (ucu tanımca olmayan sembol "uç geometrisi bilinmiyor" sayılmaz). Testler: `tests/schemgen.test.js`, `tests/schemgen-dxf.test.js`.

Araştırma dayanağı: `docs/arastirma/2026-11-30-simaris-eplan-entegrasyonu.md` §5.3 E20 ("cetvel → makro → sayfa"), `docs/arastirma/2026-12-02-dalga-3-plani.md` §2.3 "schemgen". Bağımlılık: `.vmac` makro biçimi (`docs/features/vmac.md`, `src/macros.js`). Tescilli makro / şablon biçimleri okunmaz; komut ve arayüzde marka adı kullanılmaz; yerleşik makrolar VoltCAD'in kendi kurgusal çizimleridir.

## Ne yapar
1. **Devre listesi:** pano projesindeki (PANO) devreler okunur: anahtar `pano/no`, açıklama, yük türü (<!-- geliştirici -->`src/panel.js kindOf`: <!-- /geliştirici -->aydınlatma / priz / motor / diğer), güç P (kW), anma akımı In, kablo. Devre başına elle **yol verme türü** (Otomatik / DOL / yıldız-üçgen / sürücü / besleme / üretme) ve **sürücü isteği** seçilebilir; seçimler projede saklanır.
2. **Makro seçimi (kural tablosu):** ilk eşleşen kural kazanır; kural yük türü + güç aralığı (+ sürücü isteği) → yol verme türü ve isteğe bağlı makro adı. Makro adı `.vmac` kütüphanesinde (proje / kullanıcı / jenerik) aranır; yoksa yerleşik SEMAURET makrosu kullanılır (uyarıyla).
3. **Sayfa ızgarasına yerleştirme:** sayfa = A3 yatay pafta, 8 sütun × 6 satır ızgara. Her makro genişliğine göre 1–3 sütun kaplar; sütunlar soldan sağa doldurulur (devre sırası korunur; sığmayan makro yeni sayfaya geçer). "Her pano yeni sayfadan" açıkken pano değişince yeni sayfa ve ayrı bara zinciri başlar.
4. **Kesinti noktaları:** her sayfada L1 L2 L3 N PE baraları yatay tellerdir; sol kenarda (sayfa başı) ve sağ kenarda (sayfa sonu) aynı adlı kesinti noktaları (`VC_KESINTI`, `KESINTI` özniteliği) vardır. Ardışık iki sayfada sağ kenardaki adlar ve yükseklikler sonraki sayfanın sol kenarındakilerle **eşlidir**.
5. **Cihaz etiketleri:** makronun yer tutucuları (`{=-Q?}`) projede boş olan ilk numarayı alır (`src/macros.js assignDesignations`, yapı başına). Yeniden üretimde aynı devre aynı makroyla üretiliyorsa önceki DT'leri korunur (başka cihazca alınmadıysa).
6. **Çapraz referans:** CAPRAZREF planı (`src/crossref.js planCrossref`) aynı işlemde uygulanır: kontak görüntüleri, CREF metinleri, kesinti noktası başvuruları. Öteki alanlarda (kilitli sayfalar, kullanıcı paftaları, model) değişen başvurular da aynı adıma bağlanır.
7. **Tek geri alma:** paftaların eklenmesi / kaldırılması, sayfa kayıtları (`doc.vcRefdes`), SEMAURET durumu ve CREF güncellemeleri tek adımdır (`src/multicommit.js commitAcross`). Öncü adım komutun çalıştırıldığı alandadır (Model ya da korunan bir pafta); etkin pafta yenilenecek bir SEMAURET sayfasıysa komut önce Model'e geçer.
8. **Kilitli sayfa:** yeniden üretimde elle değiştirilmiş ya da SEMAKILIT ile kilitlenmiş sayfa olduğu gibi korunur; üzerindeki devreler yeniden üretilmez, DT'leri dolu sayılır, sayfa numarası yeni sayfalara verilmez. Panonun yeni sayfaları korunan sayfanın bara adlarını kullanır (zincir kopmaz).
   Yeniden üretilen sayfada tel numaraları ve etiketleri aynı devrenin aynı tellerinde kalır (`src/wirecarry.js`; PLCSAYFA'da aynı kanalın telleri). Devrenin çizimi değiştiyse numarası taşınmaz, kaç telin numarasız kaldığı söylenir.

## Komutlar
| Komut | İş |
|---|---|
| `SCHEMGEN`, `SEMAURET`, `SEMAOLUSTUR` | Diyalog: pano seçimi, pafta adı öneki (varsayılan `SEMA-`), ilk sayfa no, sayfa açıklaması, işlev yapısı (`=`), "her pano yeni sayfadan", "motor dışı devreleri besleme makrosuyla üret"; devre tablosu (kural, makro, sütun önizlemesi; elle yol verme ve sürücü seçimi); mevcut SEMAURET sayfalarının durumu (kilitli / elle değişmiş → korunur); **Kural tablosu (JSON)**. "Üret" → sayfalar üretilir, özet: sayfa / devre sayısı, korunan sayfalar, atlanan devreler, kalan çapraz referans bulguları |
| `SCHEMLOCK`, `SEMAKILIT` | Etkin SEMAURET paftasını kilitler / kilidi açar (tek geri alma adımı, paftanın kendi geri alma yığınında). Kilit açılınca geçerli içerik yeni taban olur: sonraki üretimde sayfa yenilenir |

İki komut da **Elektrik → Şema ve cihaz** menüsündedir.

## Kural tablosu
Varsayılan (`DEFAULT_RULES`; ilk eşleşen kazanır):

| Kural | Koşul | Yol verme |
|---|---|---|
| Sürücü istenen motor | yük motor / pompa / fan, `vfd: true` | frekans dönüştürücü |
| Küçük motor | P ≤ 4 kW | doğrudan (DOL) |
| Orta motor | 4 kW < P ≤ 45 kW | yıldız / üçgen |
| Büyük motor | P > 45 kW | frekans dönüştürücü |
| Öteki devreler | — | besleme |

Biçim: `{"id", "label", "when": {"load": ["motor", "pompa", "fan"], "pMin": kW (hariç: P > pMin), "pMax": kW (dahil: P ≤ pMax), "vfd": true|false}, "start": "dol"|"yd"|"vfd"|"feeder"|"skip", "macro": "kütüphanedeki makro adı", "variant", "valueSet"}`. Gücü bilinmeyen motor güç eşikli kurallara uymaz (varsayılan tabloda besleme olur; elle seçin).

**Eşikler proje kabulüdür, standart değeri değildir.** Doğrudan yol vermede kalkış akımı yaklaşık 6–8 × In'dir<!-- geliştirici --> (`src/panel.js` KST_DEFAULT = 7)<!-- /geliştirici -->; yıldız / üçgen kalkışta sargı gerilimi Un/√3 olduğundan şebekeden çekilen kalkış akımı ve momenti yaklaşık üçte bire iner (I_Y = I_Δ / 3). Yol verici türleri IEC 60947-4-1 (elektromekanik kontaktör ve motor yol vericiler), frekans dönüştürücüler IEC 61800 ailesi kapsamındadır; sınır gücü dağıtım şirketinin bağlantı koşulu ve şebeke kısa devre gücüne göre belirlenmelidir — madde numaraları baskıya göre doğrulanmalıdır. Kalkış gerilim düşümü için `docs/features/motorstart.md` (MOTORKALKIS) kullanılır; SEMAURET hesap yapmaz, yalnız şema üretir.

## Yerleşik makrolar (`src/schemgen-macros.js`)
<!-- geliştirici -->`src/macros.js captureMacro` ile kaydedilir (SEMAMAKROKAYDET ile aynı yol): DT yer tutucuları, bağlantı noktaları ve başvuru ağı `.vmac` kurallarına uyar; makro dosyası olarak dışa aktarılıp değiştirilebilir ve kural tablosunda adıyla gösterilebilir.<!-- /geliştirici --> Parametreler: `{$BASLIK}` (pano / no / açıklama), `{$P}` (kW), `{$IN}` (A), beslemede `{$KABLO}`.

| Makro (ad) | Sütun | Cihazlar |
|---|---|---|
| `SEMAURET DOL yol verme` | 2 | `-F` motor koruma şalteri (3 × `VC_KESICI_KUTUP` + `VC_KORUMA_TETIK`, KONTAKLAR 3P+1NO), `-Q` kontaktör (3P+1NO), `-M` motor; kumanda: `-F` 13-14 → `-S` durdur (11-12) → `-S` başlat (13-14) ∥ `-Q` 13-14 mühürleme → `-Q` bobini → N |
| `SEMAURET Y/D yol verme` | 3 | `-F`, hat `-Q1` (3P+1NO), yıldız `-Q2` ve üçgen `-Q3` (3P+1NC), zaman rölesi `-K` (1NO+1NC; 15-16 gecikmeli açan yıldız kolunda, 17-18 gecikmeli kapayan üçgen kolunda), karşılıklı kilitleme (`-Q3` 21-22 yıldız kolunda, `-Q2` 21-22 üçgen kolunda); üçgen bağlantısı U1–W2, V1–U2, W1–V2 (`-M` klemens işlevleri U2 / V2 / W2) |
| `SEMAURET Frekans dönüştürücü` | 2 | `-F`, `-T` frekans dönüştürücü (`VC_FREKANS_DONUSTURUCU`, giriş L1 L2 L3, çıkış U V W), `-M`; çalıştırma rölesi `-K` (3NO: mühürleme 13-14, çalışıyor lambası `-P` 23-24, sürücünün çalıştırma girişi 33-34 — `-T` klemensleri `24V` → `DI1`; uç adları jenerik, sürücünün kılavuzuna göre BN ile değiştirilir) |
| `SEMAURET Besleme` | 1 | `-F` 3 kutuplu koruma şalteri (3P), çıkış klemensleri `-X` 1…5 (L1 L2 L3 N PE). Tek fazlı devrede 1 kutup + faz / N / PE klemensleri; KAK'lı devrede ek `-F` kaçak akım koruma şalteri (`VC_KAK_TETIK`, 2P ya da 4P); cetvelde RCBO kaydı seçiliyse tek `-F` (N kutbu ve iki açtırma elemanı aynı DT'de) |

Uç numaraları IEC 60947-1 Ek L alışkanlığıdır (ana kontak 1-2 / 3-4 / 5-6, bobin A1-A2, yardımcı kontakta ilk hane sıra no, ikinci hane işlev: 1-2 açan, 3-4 kapayan); zaman rölesi kontaklarında 5-6 / 7-8 işlev haneleri IEC 60947-5-1 alışkanlığıdır. Sınıf harfleri IEC 81346-2'ye göre proje kabulüdür (F koruma, Q güç anahtarlama, K kumanda rölesi, T dönüştürücü, M motor, S buton, P lamba (gösterge), X klemens). Madde / ek numaraları baskıya göre doğrulanmalıdır; numaralar `BN` özniteliğiyle değiştirilebilir.

## Eklenen semboller ve işlev türleri
| Sembol | Tür | Açıklama |
|---|---|---|
| `VC_KESICI_KUTUP` | `power` | Devre kesici / motor koruma şalteri kutbu (ana kontak + kesici işareti ×), uçlar 1 / 2 |
| `VC_KONTAK_NO_GEC` | `no` | Çekmede gecikmeli kapayan kontak (gecikme işareti), uçlar 3 / 4 |
| `VC_KONTAK_NC_GEC` | `nc` | Çekmede gecikmeli açan kontak, uçlar 1 / 2 |
| `VC_FREKANS_DONUSTURUCU` | `drive` | Frekans dönüştürücü (kare + köşegen dönüştürücü gösterimi), sınıf TA; uçlar L1 L2 L3 / U V W |
| `VC_KORUMA_TETIK` | `trip` | Termik + manyetik açtırma elemanı; **ucu yoktur** (`SCHEM_AUX_SYMBOLS`), kesici kutuplarının ana işlevidir, kontak görüntüsü altında çizilir |

Yeni türler (`src/devices.js FN_KINDS`): `trip` (ana işlev, ucu yok, potansiyel aktarmaz) ve `drive` (ana işlev, yüktür: giriş ve çıkış farklı potansiyeldir). Çizimler VoltCAD'indir; IEC 60617 grafikleri kopyalanmadı, yalnız gösterim fikri izlendi.

## Sayfa düzeni ve sütun genişliği
- Pafta A3 (420 × 297 mm), ızgara dikdörtgeni [10, 30, 410, 287] (sütun genişliği w = 400 / 8 = 50 mm), etiket şeridi 4 mm, antet [10, 10, 410, 30]. Sayfa kaydı (`doc.vcRefdes.sheets`): sayfa no, açıklama, tür "çok hatlı", ızgara (CAPRAZREF adresleri `/{sayfa}.{sütun}` buna göre).
- Baralar: L1 y = 274, L2 269, L3 264, N 259, PE 254; x = 20 … 400 (ızgara içinde 6 mm pay). Makronun taban noktası sütunun sol kenarının 4 mm sağında, L1 yüksekliğindedir; baraya inen teller T bağlantısıyla bağlanır (schemnet: tel ucu başka telin parçası üzerindeyse bağlantıdır, yalnız kesişme bağlantı değildir).
- Sütun sayısı: `span = ⌈ max(pad + kayma + bbox_sağ, pad + kayma + erişim + pay) / w ⌉`; pad = 4 mm, pay = 10 mm (son sütunda baraya inen tel bara ucunun içinde kalsın), erişim = baraya değen bağlantı noktalarının en sağdaki x'i. Makronun sol taşması 4 mm'yi aşarsa kayma kadar sağa alınır.
- Makro sayfa yüksekliğini aşarsa, bağlantı noktası bara dışında kalırsa ya da makro 8 sütundan genişse uyarı verilir (yine yerleştirilir).

## Kesinti noktaları ve potansiyel adları
- Her sayfanın sol ve sağ kenarında her bara için bir kesinti noktası vardır; zincirin ilk sayfasının solu ve son sayfasının sağı da kesinti noktasıdır. Böylece her ad her sayfada en az iki kez geçer (CREF.KESINTITEK çıkmaz) ve bara uçları boşta kalmaz (SCHEM.TELUCU çıkmaz).
- Baralar **potansiyel tanım noktası (POT) kullanmaz**: kesinti noktası adı schemnet'te "zayıf" addır. Birden çok panoda bara adına pano kodu eklenir (`L1-TP1`; her yazı sisteminin harfleri korunur, kodu aynı çıkan panolara ada bağlı kısa ek gelir). Potansiyel türü addan çıkarılır (L1 → L, N, PE).
- Birden çok pano zinciri varsa adlara pano kodu eklenir (`L1-TP1`, `N-TP1` …): zincirler birbirine bağlanmaz.
- Çapraz başvuru kesinti noktası kipine göre yazılır (varsayılan zincir: her nokta bir sonrakini, sonuncusu bir öncekini gösterir; sayfa N sağ → sayfa N+1 sol). Biçim CAPRAZREF ayarlarıyla değişir (`docs/features/devices.md`).

## Kilit ve elle düzenleme tespiti
- Üretimde her sayfanın **içerik özeti** saklanır: türetilmiş nesneler (kontak görüntüsü, tel no metni), CREF öznitelikleri, tel no alanı, UID / tanıtıcı ve SEMAURET işaretleri hariç tüm nesnelerin sıradan bağımsız özeti (sayılar 1e-4'e yuvarlanır; FNV tabanlı 64 bit). CAPRAZREF ya da TELNUM'un yeniden yazması sayfayı "değişmiş" yapmaz; nesne ekleme / silme / taşıma, öznitelik (DT dahil — DTNUM) değişikliği yapar.
- Yeniden üretimde: açık kilit (SEMAKILIT; antet çerçevesinin işareti `pid!` ve kayıt) ya da özet farkı → sayfa korunur. Kayıt yoksa (DXF'ten yüklenen proje) işaretsiz kullanıcı nesnesi içeren sayfa korunur.
- Korunan sayfalardaki CREF metinleri (ör. komşu sayfanın kesinti noktası adresi) aynı geri alma adımında güncellenebilir; bu türetilmiş alandır, kilidi bozmaz.
- Kaldırılan sayfalardaki devreler yeniden üretilir; elle eklenen notlar yalnız kilitli sayfalarda kalır — korunması gereken sayfayı düzenleyin ya da kilitleyin.
- **Kapsam (pano seçimi):** diyalogda yalnız bazı panolar seçilirse yalnız onların sayfaları yenilenir; seçilmeyen panoların kilitsiz sayfalarına dokunulmaz (silinmez, numarası yeni sayfalara verilmez). Bütün panolar seçiliyse bütün kilitsiz SEMAURET sayfaları yenilenir (pano projesinden silinen panonun sayfaları da kalkar). "Her pano yeni sayfadan" kapalıyken bir sayfada seçilen ve seçilmeyen panoların devreleri birlikteyse sayfa korunur, seçilen devreleri yeniden üretilmez (uyarı) — bütün panoları seçin. Saf API: `planGeneration(md, {circuits, panels})` — `panels` dizi (kapsam), `'*'` (hepsi) ya da verilmezse devre listesindeki panolar.
- Pafta sekme sırası: yeni ve korunan SEMAURET paftaları kendi yuvalarında sayfa numarasına göre sıralanır (kilitli sayfa zincirin ortasındaysa da SEMA-1, SEMA-2, SEMA-3); kullanıcı paftaları yerinde kalır.
- Üretilecek ve kaldırılacak sayfa yoksa (ör. bütün devreler atlandı) belge değişmez, boş geri alma adımı açılmaz.

## Nerede saklanır

Sayfalar DXF 2004'te de tanınır: dosya yeniden açılınca hangi sayfanın hangi devrelere ait olduğu bilinir. Elle değişiklik DXF'ten sonra
yalnız sayfaya yeni nesne eklenmişse anlaşılır.

- `.vcad`: `docExt.schemgen` = `{v, settings: {prefix, startPage, byPanel, feeders, desc, fn, loc, rules?, overrides?}, pages: [{pid, name, pageNo, group, hash, locked, circuits: [{key, macro, start, dts, instance, col, span}]}]}`; paftada `_vcSchem = pid`; sayfa kayıtları `docExt.refdes` (YAPI / SAYFA ile aynı).
<!-- geliştirici -->
- DXF 2004: nesne başına VOLTCAD XDATA `schemgen` alanı (`_sg`): `pid` (sayfa donatısı), `pid:pano/no` (makro nesneleri), `pid!` (kilitli sayfanın antet çerçevesi). Sayfa ızgarası VOLTCAD_REFDES XRECORD ile taşınır. DXF yüklemesinde SEMAURET kayıtları taşınmaz; sayfalar ve devreleri işaretlerden yeniden tanınır (içerik özeti bilinmediği için yalnız işaretsiz nesne eklenmişse "elle değişmiş" sayılır).
<!-- /geliştirici -->

## Varsayımlar ve sınırlar
- Motor devresinde cetveldeki KAK yol verme makrosuna çizilmez; üretim uyarı verir, elle eklenir.
- Cetvel sonradan değişirse şema kendiliğinden güncellenmez: MESAJLAR'da `PANO.SEMAESKI` / `PANO.SEMAYOK` bildirir, SEMAURET yeniden çalıştırılır. TELNUM sayfayı "elle değişmiş" yapmaz.
- Kaynak yalnız pano projesidir (PANO devre listesi); ağ modeli (AGMODEL) yükleri ve tablo içe aktarma bu sürümde yok.
- Sayfa boyu A3 ve 8 sütun sabittir; sayfa başına tek sıra (satır doluluğu yok). Sütun sırası devre sırasıdır (yeniden sıralama / sıkıştırma yapılmaz).
- Kumanda devresi doğrudan L1–N'den beslenir; makine donanımında kumanda transformatörü ve koruması (IEC 60204-1) gerekiyorsa makro değiştirilmeli ya da kural tablosunda kendi makronuz gösterilmelidir. Motor PE bağlantısı ve motor klemens dizisi çizilmez; kablo / klemens planı ayrıca (KLEMENS, KABLO).
- Yıldız / üçgen makrosunda L1 / L2 / L3 ayrı potansiyel kalır; kontaklar arasındaki tel parçası en yakın fazın adını taşır (`docs/features/schemnet.md`).
- DT biçimi yalnız `{L}{N}` (sınıf + sayaç). Sayfa / sütun tabanlı DT için üretimden sonra DTNUM çalıştırılır (sayfayı "elle değişmiş" yapar — gerekirse kilit açılır).
- Geri alma komutun çalıştırıldığı alanın yığınındadır; üretimden sonra yeni bir SEMAURET paftasına geçilirse geri almak için o alana (Model ya da öncü pafta) dönülür.
- Yerleşik makrolar ve kural eşikleri kurgusal / örnektir; cihaz seçimi ve boyutlandırma için `docs/features/dimension.md` (BOYUTLANDIR) ve katalog (KATALOG) kullanılır.
