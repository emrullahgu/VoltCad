# GES yerleşimi — modül masaları, sıra aralığı / GCR, string kablolama ve metraj, güneş konumu (Dalga 2e-8)

**Ne yapar:** Çizimdeki çatı ya da arazi sınırının (kapalı polyline) içine, kenar payı, engel payı ve yangın/bakım yollarını gözeterek **N × M modüllük masalar** yerleştirir. Düz çatı / arazide eğimli sehpa ile, eğik çatıda çatı düzleminde (flush) montaj desteklenir. Sıra adımı **kış gündönümü gölge ölçütünden** (seçilen saat aralığında sıradan sıraya gölge yok), **GCR**'den ya da elle belirlenir. Modüller `FV-MODUL` katmanına **INSERT** olarak işlenir; STRING (2e-6) tasarımındaki düzene göre (Ns, MPPT başına string, MPPT ve evirici sayısı) **string ataması** yapılır (yılan / atlamalı / doğrusal desen), her stringin evirici/toplama noktasına **DC kablo boyu** tahmin edilir ve **metraja** modül, masa, ray, kelepçe, ayak/kanca, DC kablo ve konnektör kalemleri eklenir. Ayrıca bağımsız **güneş konumu** ve **sıra aralığı** hesap pencereleri vardır.

> Ön tasarım aracıdır. Sıra adımı 2B profil geometrisinden (sonsuz uzun sıralar, düz ve aynı kotta zemin) türetilir; yıllık gölge kaybı `GESVERIM` komutundadır. **Eğimli arazide** masalar arazi yüzeyine oturtulabilir: `GESARAZI` ile yüzey tanımlayıp pencerenin "Arazi" bölümünde seçin ([eğimli arazide GES](pvterrain.md)). Arazi seçilmediyse hesap düz zemin kabulüyledir. Kenar payı, yangın/bakım geçitleri ve itfaiye erişimi **yerel yönetmelik ve idare şartına bağlı proje girdileridir**; VoltCAD bir değer dayatmaz (varsayılanlar yalnız örnek). Örnek modül ölçüleri **kurgusaldır**; gerçek değer katalog kaydının `mech` alanından ya da veri sayfasından girilir.

## Komutlar
| Komut | Diğer adlar | İş |
|---|---|---|
| `GESYERLES` | `FVYERLES`, `PVLAYOUT`, `GESYERLEŞ` | Seçili kapalı sınır (+ engeller, yol çizgileri) için yeni yerleşim kaydı ve pencere; bu sınırın kaydı zaten varsa yenisi açılmaz, mevcut kayıt seçimle güncellenir (seçilmeyen ama çizimde duran engel ve yollar korunur); seçimde sınır yoksa ve kayıt varsa mevcut kayıtlar açılır |
| `GESSIRA` | `SIRAARALIGI`, `SIRAARALIĞI`, `PVPITCH` | Sıra adımı / GCR / sınır açısı hesap penceresi |
| `GUNESKONUM` | `GÜNEŞKONUM`, `SUNPOS` | Tarih, saat, yer için güneş yükselti, azimut, deklinasyon, saat açısı, zaman denklemi. Takvimde olmayan tarih (31 Şubat) kabul edilmez |

- Hesap sekmesi: "GES yerleşimi, sıra aralığı ve güneş konumu". Elektrik → Güneş enerjisi (GES) menüsünde ve şeritte GES → Yerleşim panelinde üç giriş.
- Pencerede **Çizime yerleştir** hesaplayıp işler; **Noktayı göster ve yerleştir** önce evirici/toplama noktalarını (evirici sırasıyla, Enter ile bitir) çizimde aldırır. Aynı kayıt yeniden yerleştirildiğinde önceki çıktısı  silinir; işlem **tek geri alma adımıdır**.

### Seçim kuralları
- **Sınır:** seçimdeki en büyük kapalı eğri (kapalı polyline, daire, elips …).
- **Engeller:** diğer kapalı eğriler (baca, çatı ışıklığı, HVAC, gölge yapan yapı); tam elips ve "Kapalı" işareti olmasa da uçları birleşen çizgiler de kapalıdır. Engel payı (m) kadar uzak tutulur.
- **Yollar:** açık çizgi/polyline'lar yangın/bakım yolu ekseni sayılır; yol genişliğinin yarısı kadar her iki yan boş kalır.
- Önceki yerleşim çıktıları seçimde olsa da yok sayılır.

## Veriler
Yerleşim kayıtları pano projesiyle `.vcad` dosyasında saklanır.

<!-- geliştirici -->
| Alan | İçerik |
|---|---|
| `id`, `name` | `gy-1` …, kullanıcı adı — kimlik hiçbir zaman yeniden kullanılmaz (kalıcı sayaç `seq` + çizimde hâlâ `pvLayout` taşıyan nesneler); böylece silinen kaydın çizimde kalan çıktısı yeni kaydın yeniden işlemesiyle silinmez |
| `geom` | `{boundary, obstacles, paths:[{pts, width}]}` — **çizim biriminde** anlık kopya (hesapta `unitMm/1000` ile m'ye çevrilir) |
| `prm` | `orient` (portrait/landscape), `nCols`, `nRows` (masa: sütun × şerit), `gapX`, `gapY`, `tableGap`, `mount` (flat/inplane), `tilt`, `azimuth` (K=0 saat yönü), `northDeg` (kuzeyin çizimdeki açısı, +X'ten CCW; varsayılan 90), `pitchMode` (shade/gcr/manual), `pitch`, `gcr`, `minAisle`, `lat`, `lon`, `tz`, `from`, `to`, `time` (solar/clock), `setback`, `clearance`, `pathWidth`, `rowGap` (çatı düzlemi), `fireRun`, `fireWidth`, `align`, `fillPartial`, `minCols`, `optimize` |
| `module` | `{length, width}` [m], `Pmax_W`, `label`, `catId`, `sample` |
| `strings` | `{source: 'design'|'manual', designId, ns, stringsPerMppt, mppts, nInv}` — `design` iken düzen STRING tasarımından (`config.ns/np/mpptsUsed/nInv` ya da MPPT başına `config.mppts`) okunur |
| `cab` | `{pattern, leadReach, riser, slack}` |
| `struct` | `{railsPerLane, supportSpacing, hookSpacing, railOverhang}` |
| `targets` | evirici/toplama noktaları (çizim birimi, evirici sırasıyla) |
| `report`, `placed`, `last` | rapor işareti; yerleştirme özeti (sayılar, adım, GCR, sınır açısı, string toplamları, **metraj satırları**, notlar) |
<!-- /geliştirici -->

**Çizim çıktısı (DXF'te kalıcı):**
- `FV-MODUL`: `VC_FV_MODUL` blok eklemeleri. Blok birim karedir (+ üst/arka kenar işareti); `xScale` = sıra boyunca modül ölçüsü, `yScale` = modülün plan derinliği (eğik boy · cos β), `rotation` = sıra ekseni açısı (radyan). Renk evirici başına.
- `FV-MASA`: masa sınırları (kapalı LWPOLYLINE). `FV-STRING`: modül bağlantı sırası (ince hat) ve string adı (`E<evirici>.M<MPPT>.S<sıra>`). `FV-KABLO`: her string ucundan (+ / −) toplama noktasına dik açılı güzergâh.
- VOLTCAD XDATA alanları (`registerXdataField`): **`pvLayout`** (yerleşim kimliği) ve **`pvString`** (string adı; kablo hattında `+`/`−` ekli). DXF'ten geri yüklemede metraj ve yeniden yerleştirme bu alanlarla çalışır.

## Güneş konumu (`src/pv/sun.js`)
Güneş konumu bu birimde hesaplanır; gök modelleri ayrı birimdedir ([daylight-sky](daylight-sky.md)).
- **Meeus (varsayılan):** J. Meeus, *Astronomical Algorithms* 2. bs. böl. 25 düşük doğruluk güneş koordinatları (görünür boylam: Ω terimiyle nütasyon + sapınç; eğiklik 22.2 + Ω düzeltmesi), böl. 12 Greenwich ortalama yıldız zamanı (12.4), yerel saat açısı H = θ0 + λ − α. Zenit: cos z = sinφ sinδ + cosφ cosδ cosH; azimut kuzeyden saat yönünde atan2(−sinH, tanδ cosφ − sinφ cosH). Paralaks 8,794″·sin z.
- **PSA:** Blanco-Muriel vd., *Solar Energy* 70(5):431–441 (2001) katsayıları (1999–2015'e uyarlanmış; sonrasında hata yavaşça büyür).
- **Kırılma:** SPA (Reda & Andreas 2004, *Solar Energy* 76(5):577–589; NREL/TP-560-34302) biçimi Δe = (P/1010)(283/(273+T))·1,02/(60·tan(e + 10,3/(e + 5,11))); varsayılan 1010 mbar, 10 °C.
- **Doğrulama (testler):** SPA örnek noktası Golden CO 17.10.2003 12:30:30 UTC−7, 820 mbar, 11 °C → zenit 50,11162°, azimut 194,34024° (iki algoritma ±0,005° içinde); Meeus örnek 25.a (1992 Eki 13,0) λ = 199,90895°, α = 198,38083°, δ = −7,78507°; örnek 28.b zaman denklemi 13,7094 dk; 2026'da iki algoritma 0,02° içinde.
- Ayrıca: `equationOfTime`, `sunFromSolarTime(φ, δ, saat)` (gerçek güneş saati), `sunsetHourAngle`, `declinationCooper` (Cooper 1969, elle denetim), `sunPositionSeries(lat, lon, tz, yıl, adım)` (8760 saatlik Float64Array vektör sürümü, adım ortası zaman damgası), `sunVector`.
- Kurallar: enlem kuzey +, boylam **doğu +**; azimut K = 0°, D = 90°, G = 180°. ΔT (TT − UT) ihmal edilir (< 0,001° etki).

## Sıra aralığı, GCR, gölge (`src/pv/rowshade.js`)
L = eğim yönündeki masa derinliği (eğik), β = eğim, γ = dizi azimutu, αs / γs = güneş yükseltisi / azimutu. Profil düzleminde yeniden türetilmiştir:
- Profil açısı: tan αp = tan αs / cos(γs − γ) (güneş dizinin arkasındaysa — cos ≤ 0 — sıradan sıraya gölge yoktur).
- **Gölgesiz adım (önden öne, yatay):** d = L·cosβ + L·sinβ·cos(γs − γ) / tan αs.
- **Ölçüt:** kış gündönümünde (kuzey yarıkürede 21 Aralık, güneyde 21 Haziran) `from`–`to` saatleri arasında (varsayılan 10:00–14:00 **gerçek güneş saati**; istenirse yerel saat + boylam + dilim) 5 dk adımla en büyük d. Bu, yaygın mühendislik pratiğidir; bir standart maddesine dayanmaz.
- **GCR** = L / d. **Sınır açısı:** tan α_lim = L·sinβ / (d − L·cosβ) (profil açısı bunun altına inince arka sıra gölgelenir; ölçüt anındaki profil açısına eşittir).
- **Gölgeli oran:** fs = clamp(1 − d·sin αp / (L·sin(αp + β)), 0, 1) (arka masanın alttan gölgelenen eğik kesri; benzer üçgenler).
- **Azimut varsayılanı yarıküreye göre:** yeni kayıtta enlem ≥ 0 ise 180° (güneye), enlem < 0 ise 0° (kuzeye, ekvatora bakan). Ölçüt saatlerinin tümünde güneş dizinin arkasındaysa (cos(γs − γ) ≤ 0) gölge ölçütü yalnız masa izdüşümünü verir; bu durumda azimutu denetleme uyarısı notlara eklenir.
- Sıra adımı hiçbir zaman masa izdüşümü + en dar geçiş (`minAisle`) değerinin altına inmez (not verilir).
- **Çatı düzleminde montaj:** adım = (masa derinliği + sıra arası boşluk)·cos(çatı eğimi); gölge hesabı yapılmaz.
- El hesabı örneği (testte): 2 dikey modül 1,722 m + 0,02 m → L = 3,464 m, β = 25°, φ = 39,9° → 10:00'da αs ≈ 20,76°, γs ≈ 150,6° → d ≈ 6,50 m, GCR ≈ 0,53.

## Yerleşim algoritması (`src/pv/layout.js`)
1. Yerel çerçeve: v = dizinin baktığı yönün tersi, u = sıra boyunca (güneye bakan dizide u = doğu, v = kuzey). Kuzeyin çizim açısı (`northDeg`) çizimdeki kuzeyi tanımlar.
2. Sıralar v boyunca adım aralığıyla dizilir; her sıra derinliği masa izdüşümü (L·cosβ) olan bir **şerittir**.
3. Şeritteki **serbest u aralıkları kesin bulunur:** sınır, engel ve yol kenarları (kendi paylarıyla genişletilmiş) şeride kırpılır, u izdüşümleri payla genişletilip birleştirilir; kalan her aralık bütün olarak içeride ya da dışarıdadır (orta nokta testi: sınır içinde, engel dışında). Pay kare (Chebyshev) komşulukla uygulanır: gerçek uzaklık her zaman ≥ pay (köşelerde güvenli yanda). İçbükey sınırlar doğru işlenir.
4. Aralığa masalar masa aralığıyla dizilir; "eksik masa" seçeneği sıra sonunu, en az sütun sayısını sağlayan eksik masayla doldurur; hizalama sırayı ortalar.
5. **Yangın/bakım geçidi:** kesintisiz blok uzunluğu girilmişse sıra boyunca blok bu uzunluğu aşmaz (araya geçit bırakılır; tek masa bu uzunluğu aşıyorsa yerleşim yapılmaz), v yönünde de blok derinliği aşılınca bir sonraki sıra en az geçit genişliği kadar açıklık bırakır.
6. `optimize`: sıra başlangıcı adımın 8 alt konumunda denenir, en çok modül veren seçilir.
7. Çıktı: masalar (köşeler, sütun × şerit), modüller (dünya köşeleri, merkez, yerel u/v), toplamlar (modül, masa, sıra, masa türleri, kWp, sınır alanı, plan kaplaması, GCR, adım).

## String ataması ve kablo (`src/pv/cabling.js`)
- **Düzen:** STRING tasarımı (Ns, Np, kullanılan MPPT, evirici sayısı; ya da MPPT başına `mppts`) ya da elle girdi → string yuvaları (evirici → MPPT → string). Stringler yerleşim sırasıyla ardışık modül gruplarından kurulur; aynı MPPT'nin stringleri fiziksel olarak yan yana düşer.
- **Desenler:** *yılan* (masa içinde şerit gidiş-dönüş, masalar sıra boyunca) — uçlar çoğunlukla masanın aynı ucunda; *atlamalı* (şerit boyunca Ns'lik grupta 1-3-5 … 6-4-2) — iki uç bitişik, dönüş kablosu yok; *doğrusal* — karşılaştırma için. Şerit geçişleri aynı uçta olacak biçimde şeritler sırayla ters yönde birleştirilir.
- **Kablo boyu:** güzergâh yerel çerçevede dik açılı (|Δu| + |Δv|: önce sıra boyunca ray/kanal, sonra ana hat). Uç başına: (uzaklık + iniş payı) · (1 + pay). Ardışık iki modül merkezi arası, modül kablolarının yettiği boyu (≈ iki modül kablosu) aşarsa ek **köprü kablosu** (aynı çarpanla) sayılır. Bu uzaklık masanın üstünde eğik ölçülür: 25° eğimli masada 2,00 m aralıklı iki şerit arasında 2,00 m sayılır, plandaki 1,81 m değil. Bir sıradan arkadakine geçişte masalar arası boşluk planda ölçülür; çatı düzleminde bütün uzaklık eğiktir. Ana hat planda ölçülür; çatı eğimi ana hat boyuna katılmaz.
- **Konnektör:** her alan kablosunun iki ucu birer parça: string başına 4 + köprü başına 2. FV DC konnektörleri **IEC 62852** kapsamındadır; farklı üretici/tip eşleştirilmemelidir (not olarak metraja yazılır).
- Eksik/artan modül ve kurulamayan string sayısı notla bildirilir.

## Taşıyıcı ve metraj
- **Varsayımlar (değiştirilebilir):** her modül şeridinin altında 2 ray, masa genişliği + iki uçta 0,05 m; uç kelepçe şerit başına 2 × ray sayısı; ara kelepçe şerit başına ray sayısı × (sütun − 1); eğimli sehpada masa başına ⌈genişlik / ayak aralığı⌉ + 1 ayak (ön-arka dikme çifti); çatı düzleminde ray başına ⌈ray / kanca aralığı⌉ + 1 kanca.
- **Metraj bölümü** (`registerBoqSection`): çizimde çıktısı olan her kayıt için modül adedi **çizimdeki INSERT'lerden**, diğer kalemler yerleştirme özetinden: masa türleri, montaj rayı (m), uç/ara kelepçe, ayak ya da kanca, string sayısı, DC kablo + ve − ana hat (m), köprü kablosu (m), konnektör. `VC_FV_MODUL` genel sembol sayımından çıkarılır. Modül sayısı özetten farklıysa yeniden yerleştirme notu verilir; kaydı olmayan modül blokları ayrı satırda sayılır.
- **Elektrik hesap raporu:** "Elektrik hesap raporuna ekle" işaretli ve yerleştirilmiş kayıtlar için modül/masa, montaj, sıra adımı ölçütü, GCR, sınır açısı, sonuç ve string/kablo özeti.

## Kabuller ve sınırlar
- Arazi yüzeyi seçilmediyse zemin düz ve tüm masalar aynı kotta sayılır; eğimli arazide `GESARAZI` ile yüzey tanımlayıp yerleşimde seçin. Aşağıdaki kabuller düz zemin içindir; arazili yerleşimin kabulleri [eğimli arazide GES](pvterrain.md) sayfasındadır.
- Sonsuz uzun sıra kabulü: sıra uçlarındaki yan gölge ve engel/parapet gölgesi hesaplanmaz (3B yakın gölge hesabı yoktur).
- Kış gündönümü saat aralığı ölçütü yıllık gölge kaybını sıfırlamaz; düşük güneşte (sabah/akşam) gölge kabul edilir.
- Pay kare komşuluk olduğundan eğik kenarlı sınırlarda biraz daha geniş boşluk kalabilir (güvenli yan).
- Kablo boyları güzergâh tahminidir; tava/kanal yeri, kesit, gerilim düşümü ve DC koruma `GESDC` komutundadır.
- Tracker, çift yüzlü ve doğu-batı (sırt sırta) masa düzeni kapsam dışıdır.
- Hiçbir üretici kütüphanesi, eğrisi ya da biçimi kullanılmaz; ürün adları komut/arayüzde geçmez.

- **Yerleştirmeden sonraki değişiklik:** yerleştirme özeti girdilerin izini (sınır ve engeller, modül, string düzeni, yerleşim ayarları, toplama noktası, kablo/taşıyıcı) taşır. Bunlardan biri ya da bağlı STRING tasarımı değişirse pencere, METRAJ, MALIYET ve rapor yerleşimin eskidiğini ve neyin değiştiğini yazar; yeniden yerleştirince uyarı kalkar. İzi olmayan eski kayıt yeniden hesaplanıp özetiyle karşılaştırılır. Yerleştirme geri alınınca özet de çizimle birlikte geri alınır.
- Bağlı STRING tasarımı silinmişse string kurulmaz ve uyarı verilir; elle girilmiş gizli değerler kullanılmaz.
- Toplama noktaları kayıtta saklanan koordinatlardır: istasyon sembolü MOVE ile taşınınca kayıt değişmez. Noktayı "Noktayı göster ve yerleştir" ile yeniden verin. Sınır, engel ve yol nesneleri ise izlenir (yukarıda).
- STRING tasarımına bağlı yerleşimde modül sonradan değişirse güç ve (katalogda varsa) ölçüler yerleşime de yansır. Eşleme izi olmayan eski kayıtta güç ya da modül tasarımınkinden farklıysa değer değiştirilmez: iki değer pencerede ve hesap notlarında gösterilir, geçerli olanı kullanıcı seçer. Katalogda mekanik ölçü yoksa örnek ölçüler kullanılır; pencerede ve hesap notlarında uyarı, kullanıcı ölçü girene kadar kalır. MPPT başına farklı paralel sayısı (Np listesi) korunur.
- Yerleşim ile bağlı STRING tasarımı arasında kalan fark (modül, güç, ölçü, modül sayısı, yinelenen ya da eksik string) sessiz geçmez: pencerede, metrajda, raporda, MESAJLAR'da (`GESY.FARK`), GESDC'de (`PVE.LAYOUT`) ve GESVERIM'de yazılır. İki kaydı farklı bırakmayı siz seçtiyseniz de yazılır.
- Metraj metni belgenin çıktı dilindedir; yerleştirmeden sonra dil değişirse metraj da değişir (yerleştirme özeti saklanır, metin saklanmaz). Eski kayıtlarda yeniden yerleştirene kadar Türkçe kalır.
- Gölge ölçütünde bitiş saati, örnekleme adımına denk gelmese de her zaman denetlenir.
- DXF ve DWG yerleşim kaydını taşımaz. Böyle açılan çizimde aynı sınıra yeniden yerleştirirken program, kaydı olmayan eski modülleri sayısıyla bildirir: eskileri silip yerleştirebilir, ikisini de saklayabilir ya da vazgeçebilirsiniz. Silme ve yerleştirme tek geri alma adımıdır. Eski yerleşim başka bir parsele de kopyalanmışsa yalnız bu sınırın içindekiler silinir.
- Sınır, engel ve yol nesneleri izlenir: yeniden yerleştirme şimdiki biçimlerini alır. Yerleştirmeden sonra sınır, engel, modül, string düzeni ya da ayar değişirse metraj ve rapor uyarır. Yerleştirme özeti geri al / yinele ile çizimle birlikte değişir. Sonradan çizilen ama GESYERLES seçimine katılmayan yeni bir engel bilinemez.
- Yerleştirilen modüller, masalar, string hatları ve kablolar da izlenir: silinir, taşınır, döndürülür ya da kopyalanırsa (başka parsele kopya dahil) yerleşim eskimiş sayılır; pencere, metraj, rapor ve MESAJLAR (`GESY.BAYAT`) neyin değiştiğini yazar. GESDC çizimdeki boyları kullanmaz, GESVERIM sonucu güncel saymaz. Geri Al uyarıyı kaldırır, Yinele geri getirir. Katmanı dondurmak ya da kapatmak değişiklik sayılmaz. Bu özelliğin öncesinde yerleştirilmiş kayıtlarda karşılaştırma özeti yoktur: yalnız eksik ya da fazla modül, eksik kablo ve sınırın dışına taşınmış modül bulunur; küçük kaydırma bulunmaz. Yeniden yerleştirince tam izlenir.
- Yerleştirilmiş kayıtta modül ölçüleri örnek değerse ya da string kurulamadıysa MESAJLAR (`GESY.EKSIK`) ve rapor "kontrol edilemedi" yazar. Arazili yerleşimin uygun olmayan ve kontrol edilemeyen masalarını `GESY.ARAZI` nedenleriyle yazar ve seçer.
- Gölge oranı bağımsız ışın yöntemiyle, güneş konumu NREL SPA raporundaki örnekle karşılaştırılmıştır (`tests/r5-ges.test.js`).
- Aynı STRING tasarımına bağlı birden çok yerleşimde her string bir kez kurulur: sonraki yerleşim, öncekilerde çizili olmayan stringleri alır. Yinelenen ya da eksik string GESVERIM'de yazılır.
- Çizim salt okunursa ya da işlem reddedilirse yerleşim yapılmamış sayılır: ileti çıkar, metraj ve rapor önceki yerleşimi yazmayı sürdürür.
- Sınır nesnesi çizimden silinirse yerleşim yapılamaz ve eskisi güncel sayılmaz: silmeyi geri alın ya da yeni sınırı seçin.
- Boş bırakılan pay, geçit ve kablo erişimi 0 sayılmaz, istenir (0 yazılabilir). Blok sınırı girilmiş, geçit genişliği 0 ise bloklar yalnız masa ve sıra aralığıyla ayrılır, bu yazılır; o aralık da 0 olup bitişik masalar blok sınırını aşıyorsa yerleşim yapılmaz. Hiç masa sığmıyorsa eski yerleşim çizimde kalır.
- Rapor, yerleştirme anındaki ayarı yazar; ayar sonradan değiştiyse "GÜNCEL DEĞİL" notu düşülür.

## Dosyalar
- `src/pv/sun.js`, `src/pv/rowshade.js`, `src/pv/layout.js`, `src/pv/cabling.js` — saf mantık
- `src/ext/pvlayout.js` — komutlar, pencere, çizime işleme, XDATA, metraj ve rapor
- `tests/pvlayout-sun.test.js`, `tests/pvlayout-rowshade.test.js`, `tests/pvlayout-layout.test.js`, `tests/pvlayout-cabling.test.js`, `tests/pvlayout-ext.test.js`
