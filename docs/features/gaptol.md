# Boşluk toleranslı BOUNDARY / HATCH (HPGAPTOL)

Kod: `src/gaptol.js` (saf hesap: köprü parçaları, bölge arama) · `src/ext/gaptol.js` (HPGAPTOL sistem değişkeni, SETVAR, LISP köprüsü, HATCH `T` seçeneği, iç nokta halka bulucusu) · `src/ext/geomtools.js` (BO aracı) · testler `tests/gaptol.test.js`.

Mimari tasarım ve elektrik projelerinde odalar çoğu zaman tam kapalı çizilmez: duvar çizgisi köşeye birkaç milimetre varmaz, bölme duvarı karşı duvara değmez, kapı açıklığının söveleri kapatılmamıştır. AutoCAD'de olduğu gibi **HPGAPTOL** sıfırdan büyükken bu boyuta kadar olan açıklıklar iç nokta seçiminde düz köprülerle kapatılır; 0 iken (varsayılan) davranış eskisi gibidir — yalnız tam kapalı bölgeler bulunur.

## Komutlar ve seçenekler
- **HPGAPTOL** — komut satırına yazın, yeni değeri girin (`0,5` veya `0.5`; Enter: değiştirme). Geçerli aralık **0 – 5000** çizim birimi (AutoCAD ile aynı); aralık dışı değer reddedilir. Değer tarayıcıda saklanır ve oturumlar arasında korunur (AutoCAD'de de çizime değil kullanıcı ayarlarına yazılır; DXF'e yazılmaz).
- **SETVAR / SISDEG** — değişken adı, ardından değer. `?` kayıtlı sistem değişkenlerini değer ve açıklamalarıyla listeler.
- **LISP** — `(getvar "HPGAPTOL")` gerçek sayı döndürür, `(setvar "HPGAPTOL" 0.5)` atar; aralık dışı değerde LISP hatası. Diğer değişkenler (CLAYER, OSMODE, kullanıcı değişkenleri…) eskisi gibi çalışır.
- **BO / BOUNDARY / SINIR** — iç nokta isteminde **`T`** = boşluk toleransı (değer sorulur; `T0,5` gibi doğrudan değer de verilebilir). Değer değişince o ana kadar seçilmiş bölgeler yeni toleransla yeniden hesaplanır. Köprülenen açıklıklar önizlemede **kesikli kırmızı** çizilir; mesajda "N boşluk köprülendi" yazar. `A` (ada algılama) ve `G` (geri al) değişmedi.
- **H / BH / HATCH / TARA** — iç nokta isteminde **`T`** = boşluk toleransı (istem sonunda geçerli değer görünür: `T=boşluk toleransı (0,5)`). Kapalı nesne seçimi ve desen iletişim kutusu (askHatch) değişmedi.
- `Boşluk toleransı (HPGAPTOL) girin <x>:` alt isteminde **Enter** (boş girdi) AutoCAD `<varsayılan>` kuralıyla değeri korur ve iç nokta istemine döner; HATCH/BO bitmez (komutu bitirmek için ikinci Enter). Eklenti API'si: `registerToolOption` işleyicisinin `onEnter` alanı.
- Aynı HPGAPTOL değeri **iç noktadan alan** (`areapick`) ve **aydınlatma yerleşimi** (`light`, oda içine tıklama) için de kullanılır.

## Yöntem (kenar grafı)
ezdxf `edgeminer.py` / `edgesmith.py` (Manfred Moitzi, **MIT**) fikrinden JavaScript'te yeniden yazıldı; kod kopyalanmadı. edgeminer gevşek kenarları uç noktalarından tolerans içinde eşleyip kapalı halkaları arar. VoltCAD'de aynı fikir mevcut düzlemsel graf çözücüsüne (`src/boundtools.js`) uyarlanır:

1. Görünür ilkellerden doğru parçaları toplanır (yay/daire/spline çizim parçalamasından; XLINE/RAY arama bölgesine kırpılarak girer; yazı ve desenli tarama hariç).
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
- İlk (ekran) aramada parça sayısı 40 000'i aşarsa eskisi gibi "çok fazla nesne" uyarısı verilir; büyütme sırasında aşılırsa o ana kadarki en iyi sonuç kullanılır.
- Mesajda "bölge ekran dışına taşıyor, tüm sınır kullanıldı" yazar.

HATCH, ışık ve alan araçlarında HPGAPTOL = 0 iken önce eski çözücü (`boundary.js/findBoundary`) denenir — eski çalışan durumlar aynen kalır. Eski çözücünün bulamadığı durumlarda (ör. sağa giden ışın önce bir adaya çarpıyorsa) adalı çözücüye (`regionFromSegments`, ada olmadan) düşülür.

**Açık oda koruması (halka kipi):** graf çözücü sarkan kenarları budadığından, açıklığı toleranstan büyük bir odanın çizgileri silinmiş gibi olur ve noktayı saran bir sonraki kapalı halka (pafta çerçevesi, bina dış hattı) bulunurdu — HATCH bunu içindeki odalarla birlikte tümüyle tarardı. Bu yüzden HATCH/ışık/alan için graf çözücünün sonucu yalnız noktadan **sağa atılan ışının ilk çarptığı parça** bulunan dış sınırın ya da bir adanın üzerindeyse kabul edilir (eski `findBoundary`'nin ölçütü); ilk engel budanmış bir kenarsa "Kapalı sınır bulunamadı" denir. BO (`regionAt` ile aynı) bu denetimi yapmaz.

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
- Açık oda koruması ışının ilk çarptığı parçaya bakar: iç noktanın sağında hiçbir yere bağlı olmayan serbest bir çizgi (ör. tek başına mobilya çizgisi) varsa sınır bulunamaz (eski `findBoundary` ile aynı); başka bir noktadan tıklayın.
- HATCH desen iletişim kutusunda (askHatch) tolerans alanı yoktur; iç noktalar kutudan önce seçildiği için tolerans istemde `T` ile verilir.
