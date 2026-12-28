# Boşluk toleranslı BOUNDARY / HATCH (HPGAPTOL)

Kod: `src/gaptol.js` (saf hesap: köprü parçaları, bölge arama) · `src/ext/gaptol.js` (HPGAPTOL sistem değişkeni, SETVAR, LISP köprüsü, HATCH `T` seçeneği, iç nokta halka bulucusu) · `src/ext/geomtools.js` (BO aracı) · testler `tests/gaptol.test.js`.

Mimari tasarım ve elektrik projelerinde odalar çoğu zaman tam kapalı çizilmez: duvar çizgisi köşeye birkaç milimetre varmaz, bölme duvarı karşı duvara değmez, kapı açıklığının söveleri kapatılmamıştır. AutoCAD'de olduğu gibi **HPGAPTOL** sıfırdan büyükken bu boyuta kadar olan açıklıklar iç nokta seçiminde düz köprülerle kapatılır; 0 iken (varsayılan) davranış eskisi gibidir — yalnız tam kapalı bölgeler bulunur.

## Komutlar ve seçenekler
- **HPGAPTOL** — komut satırına yazın, yeni değeri girin (`0,5` veya `0.5`; Enter: değiştirme). Geçerli aralık **0 – 5000** çizim birimi (AutoCAD ile aynı); aralık dışı değer reddedilir. Değer tarayıcıda saklanır ve oturumlar arasında korunur (AutoCAD'de de çizime değil kullanıcı ayarlarına yazılır; DXF'e yazılmaz).
- **SETVAR / SISDEG** — değişken adı, ardından değer. `?` kayıtlı sistem değişkenlerini değer ve açıklamalarıyla listeler.
- **LISP** — `(getvar "HPGAPTOL")` gerçek sayı döndürür, `(setvar "HPGAPTOL" 0.5)` atar; aralık dışı değerde LISP hatası. Diğer değişkenler (CLAYER, OSMODE, kullanıcı değişkenleri…) eskisi gibi çalışır.
- **BO / BOUNDARY / SINIR** — iç nokta isteminde **`T`** = boşluk toleransı (değer sorulur; `T0,5` gibi doğrudan değer de verilebilir). Değer değişince o ana kadar seçilmiş bölgeler yeni toleransla yeniden hesaplanır. Köprülenen açıklıklar önizlemede **kesikli kırmızı** çizilir; mesajda "N boşluk köprülendi" yazar. `A` (ada algılama) ve `G` (geri al) değişmedi.
- **H / BH / HATCH / TARA** — iç nokta isteminde **`T`** = boşluk toleransı (istem sonunda geçerli değer görünür: `T=boşluk toleransı (0,5)`). Kapalı nesne seçimi ve desen iletişim kutusu (askHatch) değişmedi.
- `Boşluk toleransı (HPGAPTOL) girin <x>:` alt isteminde **Enter** (boş girdi) AutoCAD `<varsayılan>` kuralıyla değeri korur ve iç nokta istemine döner; HATCH/BO bitmez (komutu bitirmek için ikinci Enter). <!-- geliştirici -->Eklenti API'si: `registerToolOption` işleyicisinin `onEnter` alanı.<!-- /geliştirici -->
- Aynı HPGAPTOL değeri **iç noktadan alan** (`areapick`) ve **aydınlatma yerleşimi** (`light`, oda içine tıklama) için de kullanılır.

## Oda sınırı: duvar olmayan çizgiler (AYDINLATMA, ODA, AN, EXBOLGE)
Oda içine tıklanan komutlarda (`AYDINLATMA`, `ODA`, iç noktadan alan `AN`, EXBOLGE "iç noktadan alan") programın duvar olmadığını bildiği nesneler sınır sayılmaz. Kod: `src/roomboundary.js`, test: `tests/rc5-oda-siniri.test.js`. **HATCH ve BOUNDARY değişmedi**: AutoCAD gibi görünür her çizgiyi sınır sayarlar.

- **Dışlananlar:** linye, kablo, güzergâh ve kumanda hattı, elektrik sembolü, armatür, hesap yüzeyi, oda engeli, kablo tavası, yazı, tablo, antet, resim ve programın açtığı elektrik katmanları (`E-LINYE`, `E-AYDINLATMA`, `E-PRIZ`, `E-PANO`, `E-AYD-…`, `FV-…`, `VC-TEL`, `YK-…` …; dış referansta `ad|katman`). `E-AYD-ODA` (oda modeli) sınır olarak kalır.
- **Kapı bloğu:** kanat ve yay duvar değildir; yerine menteşeden kilit ucuna eşik çizgisi konur. Oda kanadın süpürdüğü alanı kaybetmez, komşu odaya da açılmaz. Kapı, ODAACIKLIK işaretinden ya da blok adından tanınır. Eşik kurulamazsa (kanat yönü belirsiz, eşik duvara varmıyor) kapı çizildiği gibi kullanılır ve uyarı verilir. Kapısız açıklıkta HPGAPTOL kuralları geçerlidir.
- **Uyarı:** bulunan sınır kapı kanadından, odadan küçük bir bloktan (mobilya, vitrifiye), adı elektrik / mobilya / ölçü / kapı diyen bir katmandan ya da yalnız elektrik katmanındaki çizgilerle kapanıyorsa ileti satırında ve AYDINLATMA penceresinde yazar. Blok olmayan ya da bütün plan bloğunun (dış referans) içindeki kapının kanadı ve yayı sınırsa, bir de odanın kendisi elektrik katmanında çizilip dışındaki çerçeve bulunduysa aynı uyarı çıkar. Alanı denetleyin; yanlışsa kapalı polyline seçin.
- UGR, acil aydınlatma, ARMYERLES ve hesap yüzeyi komutları iç nokta değil seçili kapalı polyline / ODA kullanır; bu kural onları etkilemez.

## Yöntem (kenar grafı)
ezdxf `edgeminer.py` / `edgesmith.py` (Manfred Moitzi, **MIT**) fikrinden JavaScript'te yeniden yazıldı; kod kopyalanmadı. edgeminer gevşek kenarları uç noktalarından tolerans içinde eşleyip kapalı halkaları arar. VoltCAD'de aynı fikir mevcut düzlemsel graf çözücüsüne (`src/boundtools.js`) uyarlanır:

1. Görünür ilkellerden parçalar toplanır; yay/elips/spline kirişleri gerçek eğri üstündeki kesişimlerden bölünür (bkz. `tarama-sinir.md`; XLINE/RAY arama bölgesine kırpılarak girer; ölçü, kılavuz, yazı ve desenli tarama hariç).
2. **Serbest uç**: başka hiçbir parçanın ucuna ya da içine değmeyen parça ucu (kesişimlerden bölünmemiş grafta derecesi 1 olan köşe). "Değme" ölçütü köşe birleştirme toleransının 4 katıdır: ε = max(10⁻⁹·köşegen, 64·2,2·10⁻¹⁶·|koordinat|ₘₐₓ) — büyük koordinatta (UTM) yuvarlama hatasının altına inmez.
3. **Köprüler** (her biri ≤ HPGAPTOL uzunlukta, tekrarsız):
   - serbest uçtan tolerans içindeki serbest uçlara (yakından uzağa en çok 6; aynı parçanın öbür ucu hariç) — köşe açıklığı, çift çizgili duvarda söve kapağı **ve** kapı açıklığı birlikte kapanır;
   - serbest uçtan tolerans içindeki **en yakın parça noktasına** (dik izdüşüm) — T-boşluğu: karşı duvara varmayan bölme çizgisi.
4. Köprülerle birlikte düzlemsel graf kurulur (kesişimlerde bölme, sarkan kenarları budama), tüm yüz çevrimleri izlenir; noktayı içeren **en küçük** saat yönü tersi çevrim dış sınır, aynı bileşende olmayan ve başka adanın içinde kalmayan saat yönü çevrimler adadır (`regionFromSegments`). Köprüler grafın sıradan kenarları olduğundan sınırın gerçek duvarlardan geçen kısmı aynen kalır; doğrusal köprü (ör. düz duvardaki açıklık) sadeleştirmede kaybolur.
5. Sonuçta yalnız sınırın (dış veya ada) üzerindeki köprüler "köprülenen boşluk" olarak raporlanır.

Köprü boyu tolerans ile sınırlı olduğundan çizimin yalnız tolerans ölçeğindeki açıklıkları kapanır. Tolerans, kapatmak istemediğiniz en dar geçitten (kapı, şaft, koridor) küçük seçilmelidir — AutoCAD'de de böyledir.

## Ekrana sığmayan bölge
Eskiden sınır yalnız görünür ekrandaki nesnelerden aranıyordu. Şimdi:
- İlk arama görünür ekranda yapılır (eski davranış).
- Bulunan sınırın kutusu (HPGAPTOL kadar genişletilmiş) ekranın dışına taşıyorsa arama dikdörtgeni bu kutuyu (%5 payla) kapsayacak biçimde büyütülüp yeniden aranır; ekran dışındaki bir bölme duvarı artık hesaba katılır (eskiden sınır yanlışlıkla büyük çıkabiliyordu).
- Sınır bulunamazsa dikdörtgen her adımda yaklaşık 3 kat büyütülür, en çok çizim kapsamına (extents) kadar.
- Sonuç, kutusu arama dikdörtgeninin içinde kaldığında **kesindir**: o kutuya değen her nesne aramaya girmiştir.
- Görünümde 4000'den çok parça varsa arama noktanın çevresinden başlar ve bölge sığana dek büyür; bölgenin kendi çevresinde parça sayısı 120 000'i aşarsa "çok fazla nesne" uyarısı verilir, büyütme sırasında aşılırsa o ana kadarki en iyi sonuç kullanılır.
- Mesajda "bölge ekran dışına taşıyor, tüm sınır kullanıldı" yazar.

**Açık oda koruması (halka ve tarama kipi):** graf çözücü sarkan kenarları budadığından, açıklığı toleranstan büyük bir odanın çizgileri silinmiş gibi olur ve noktayı saran bir sonraki kapalı halka (pafta çerçevesi, bina dış hattı) bulunurdu. HATCH/ışık/alan bu halkayı reddeder: noktadan sağa giden ışın dış halkaya, bir adaya ya da onlara bağlı bir çizgiye çarpmıyorsa, çarpan çizgi grubunun noktayı 72 yönün kaçında çevrelediğine bakılır; %80 ve üstü "açıklıklı oda" sayılır ve "Kapalı sınır bulunamadı" denir. Daha azı oda içindeki dağınık çizgidir, sınırı etkilemez. BO bu denetimi yapmaz.

## Eklenti API'si (src/ext-api.js, yalnız sona eklendi)
- `registerSysvar(name, {init, type, desc, normalize, onChange, readOnly})`, `getSysvar(name, def)`, `setSysvar(name, v)` — genel sistem değişkeni kaydı; SETVAR komutu ve LISP getvar/setvar kayıtlı tüm değişkenleri tanır.
- `registerToolOption(toolName, {hint, onValue, onEnter})` — yerleşik bir araca komut satırı seçeneği (aracın kendi `onValue`'su girdiyi işlemezse denenir; `onEnter(ed, tool)` true dönerse Enter aracı bitirmez).
- `registerRingFinder((ed, p, kind) => ring | null)` — HATCH / ışık / alan iç nokta halka bulucusu (`kind`: `hatch`, `light`, `area`); kayıtlı değilse `findBoundary` kullanılır.

## Sınırlamalar
- Köprüler düz parçadır; yay/eğri uzantısı (eğriyi kesişene dek uzatma) yapılmaz.
- Serbest uç ölçütü kesişimden önce uygulanır: bir duvar ucuna yalnız kısa bir sarkan çizgi (ör. kapı kanadı) değiyorsa o duvar ucu serbest sayılmaz — köprü sarkan çizginin öbür ucundan kurulur. Karşı duvarı geçen (taşan) çizginin ucu serbest sayılır; taşan kısım sarkan kenar olarak budanır, ucundan kurulan köprüler yalnız tolerans bölgesinde küçük yüzler oluşturur.
- Bir kolon (ada) duvara tolerans içinde yakınsa köprüyle duvara bağlanır ve ada değil sınırın parçası olur (alan yine doğrudur).
- AutoCAD'deki "Açık alan bulundu, taransın mı?" onay sorusu yoktur; bunun yerine köprü sayısı mesajda bildirilir ve BO önizlemesinde köprüler gösterilir.
- Başarısız tıklamada (bölge yok) arama tüm çizime büyüdüğünden çok büyük çizimlerde (≈20 000 parça) yanıt ~1 sn sürebilir.
- HATCH desen iletişim kutusunda (askHatch) tolerans alanı yoktur; iç noktalar kutudan önce seçildiği için tolerans istemde `T` ile verilir.
