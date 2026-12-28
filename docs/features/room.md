# Oda modeli (ODA) — Dalga 2d-L8

Aydınlatma hesabı için oda modeli: planda kapalı sınır, yükseklik, çalışma düzlemi, yansıtma katsayıları (tavan / duvar /
döşeme, duvar başına özel ρ), açıklıklar (pencere, kapı, açık geçiş) ve engeller (mobilya, kolon). Model; radyozite
yamalarını (L9), 3B görünümü, otomatik hesap yüzeylerini (L2, `src/light/calcsurf.js`), lümen yöntemi için oda indeksini
(`src/lighting.js`) ve bir kullanım faktörü (UF) yaklaşığını üretir. Pencere nesnesi gün ışığı modülüyle ortaktır.

- <!-- geliştirici -->Saf hesap: `src/light/room.js` (DOM ve three.js bağımlılığı yok)<!-- /geliştirici -->
- Arayüz: `src/ext/room.js` (komutlar, "Oda" paleti, 3B eklentisi, rapor bölümü, `getRooms` sağlayıcısı)
- Testler: `tests/room.test.js`, `tests/room-ext.test.js`

## Komutlar

| Komut (takma adlar) | İşlev |
|---|---|
| `ODA` (`ODAMODELI`, `ROOM`, `ROOMMODEL`) | Seçili kapalı polyline'lardan oda oluşturur; seçim yoksa odanın içine tıklanır (sınır iç noktadan bulunur, duvarlarda boşluk varsa `HPGAPTOL` toleransı kullanılır) ya da kapalı polyline'a tıklanır. Seçili odalar varsa düzenler (çoklu düzenlemede boş alan = değiştirme). |
| `ODAACIKLIK` (`ODAAÇIKLIK`, `ACIKLIK`, `ROOMOPENING`) | Seçili doğru / açık polyline / blok eklemesini açıklık yapar ya da düzenler; seçim yoksa duvar üstünde iki nokta istenir ve E-AYD-ODA katmanına iki köşeli polyline eklenir. |
| `ODAENGEL` (`ENGEL`, `ROOMOBSTACLE`) | Seçili kapalı polyline'ları ya da blok eklemelerini engel yapar (alt kot, yükseklik, ρ). |
| `ODAYUZEY` (`ODAYÜZEY`, `ROOMSURF`, `ROOMSURFACES`) | Seçili (yoksa tüm) odalar için E-AYD-HESAP katmanına hesap yüzeyleri ekler: çalışma düzlemi (rol "mahal", kenar bandı), tavan (aşağı bakan), her duvar (içe bakan). `YUZEYHESAP` ile hesaplanır; odanın sınırı, yüksekliği, kotu ya da ρ'su sonradan değiştiyse uyarılır. Odayla birlikte kopyalanan yüzeyler kopya odaya bağlanır; aynalanan duvar yüzeyi yine odanın içine bakar. |
| `ODAUF` (`ODAINDEKSI`, `ROOMUF`, `ROOMINDEX`) | Oda indeksi k, UF yaklaşığı ve hedef Ē için lümen yöntemi (gerekli armatür sayısı). Armatürler `FOTOMETRİ` tiplerinden, oda sınırı içindekiler alınır. |

Palet: sağ panelde **Oda** sekmesi — odaların özeti (A, P, H, wp, k, ρ, ρ̄ duvar, açıklık / pencere alanı ve oranı, engel
sayısı, uyarılar), "Seç / düzenle", "Yüzeyler", "k / UF" düğmeleri ve 3B gösterim anahtarı.

## Nerede saklanır

Tanımlar çizim nesnesinin üzerindedir; TAŞI / DÖNDÜR / KOPYALA ile birlikte gider ve geri alınır. `.vcad`'de nesneyle,
DXF 2004'te nesnenin VOLTCAD XDATA'sında saklanır (her alan ≤ 250 karakter; sığmazsa önce ad, sonra profil, sonra duvar ρ
girdileri kısaltılır).

| Alan | Nesne | Kısa anahtarlar |
|---|---|---|
| `_room` | E-AYD-ODA katmanında kapalı polyline (oda sınırı) | `n` ad, `H` net yükseklik, `wp` çalışma düzlemi (döşemeden), `zf` döşeme kotu, `su` armatür sarkması, `mf` MF, `rc`/`rw`/`rf` ρ tavan/duvar/döşeme, `wr` duvar başına ρ (`{"kenar no (0'dan)": ρ}`), `ao: 0` blok adından açıklık tanımayı kapatır, `p` profil |
| `_roomop` | duvar üstündeki doğru / açık polyline ya da kapı / pencere bloğu | `k` tür (`w` pencere, `d` kapı, `o` açık geçiş), `s` denizlik, `t` lento (döşemeden), `tau` geçirgenlik, `rho` yansıtma, `n` ad |
| `_roomob` | kapalı polyline ya da blok eklemesi | `z` alt kot (döşemeden), `h` yükseklik, `rho`, `n` ad |

Proje ayarları `extData('room').params`: `tol` (açıklık bağlama toleransı, 0,3 m),
`show3d`, `winPat` / `doorPat` (ek blok adı desenleri, düzenli ifade), `E` (lümen yöntemi hedefi).

## Model

```text
Room { id, name, ring (CCW, m), zF, H, wp, susp, MF, rho {ceil, wall, floor}, wallRho[i],
       openings [{wall, offset, w, sill, head, kind, tau, rho, name}], obstacles [{ring, z0, h, rho, name}], profile }
```

- İç halka CCW'dir (saat yönünde çizilen sınır ilk köşe yerinde kalacak şekilde çevrilir). Kullanıcı duvar numarası
  (`wr` anahtarı, uyarılar, yüzey adları) ise **çizim sırasını** izler: 1. köşe → 2. köşe = 1. duvar. Çevrilmiş sınırda
  çizimdeki j. kenar iç halkanın n−1−j. kenarıdır; eşleme `room.wallNo[i]` / `walls(room)[i].no` ile verilir ve Oda
  paletinde duvar numarası, uzunluk ve ρ listelenir. Sınır ters çevrilince ya da köşe eklenip silinince özel ρ kendi duvarında kalır.
  Saf API'deki `{wall, offset, w}` biçiminde `wall` iç halka kenarıdır.
- Açıklık; ağırlık merkezinin duvara uzaklığı tolerans içinde olan en yakın duvara bağlanır (üst üste
  duran katlarda nesnenin Z kotunun düştüğü kattaki odaya; kot hiçbir kata uymuyorsa uyarılır), noktaların duvar
  doğrultusundaki izdüşümü duvar boyuyla kırpılır (blok eklemesinde blok ilkellerinin izdüşümü → kapı / pencere genişliği).
  Blok eklemesinde ağırlık merkezi duvardan uzaksa (kapı kanadı ve açılma yayı odanın içine taşar) yedek bağlama
  kullanılır: her duvar için yalnız duvara dik uzaklığı ≤ tolerans ve izdüşümü duvar boyunca [−tol, L + tol] içinde kalan
  noktalar alınır (en az iki nokta); en çok yakın noktası olan duvar seçilir, genişlik bu noktaların izdüşümüdür (standart
  kapı sembolünde menteşe ile açılma yayının duvardaki ucu arası → kanat genişliği). ODAACIKLIK seçim yolu hiçbir duvara
  bağlanamayan açıklıkları sayarak uyarır.
- Saf API açıklık biçimi `{wall, offset, w, kind}`: `def.k` yoksa `kind` (`window` / `door` / `opening` ya da `w` / `d` /
  `o`) okunur; tanınmayan tür uyarıyla pencere alınır.
- Blok adı desenleri (büyük/küçük harf duyarsız): pencere `PENCERE|WINDOW|FENSTER|PNC|WIN|VİTRİN`, kapı
  `KAPI|DOOR|TUR|DRn|KPn`. Projeye özgü adlar `winPat` / `doorPat` ile eklenir. Kapı / pencereyle ilgili elektrik
  sembolleri yerleşik desenlerden dışlanır (ZİL, BELL, DİYAFON, INTERCOM, CONTACT, KONTAK, SENS…, ALARM, KİLİT / KİLİD,
  LOCK, BUTON, SWITCH, ANAHTAR, OPENER, AÇMA, OKUYUCU, READER, ACCESS, GEÇİŞ, MAGNET, MOTOR, DETECT, KAMERA, PRİZ,
  SOCKET): ör. `KAPI_ZILI`, `DOOR_CONTACT` açıklık sayılmaz. Özel desenler dışlamadan önce denenir.
- Engel bir oda içinde (ağırlık merkezini içeren en küçük oda) yükseltilmiş prizmadır; blok eklemesinin izi dönüşe hizalı
  sınır dikdörtgenidir. Tavanı aşan engel kırpılır, oda dışındaki engel atlanır (uyarı).
- Aynı duvarda çakışan açıklıklardan sonraki atlanır (uyarı). Lento H'ye kırpılır (uyarı); denizliği H'de ya da üstünde
  olan açıklık atlanır (uyarı); denizlik lentodan yüksekse lento H alınır (uyarı).

### Varsayılanlar (PROJE KABULÜDÜR, standart değeri değildir)

| Büyüklük | Değer |
|---|---|
| H / wp / sarkma / MF | 3 m / 0,85 m / 0 / 0,8 |
| ρ tavan / duvar / döşeme | 0,7 / 0,5 / 0,2 |
| Pencere: denizlik / lento / τ / ρ | 0,9 m / 2,1 m / 0,7 / 0,1 |
| Kapı: denizlik / lento / τ / ρ | 0 / 2,1 m / 0 / 0,4 |
| Açık geçiş: τ / ρ | 1 / 0 (ışık kaybolur) |

## Formüller

- **Oda indeksi** (lümen yöntemi; CIE 40 / CIE 52 tanımı): `k = 2·A / (hm·P)`, `hm = H − wp − sarkma`. Dikdörtgende
  `L·W / (hm·(L+W))` ile aynıdır. AYDINLATMA penceresi `k` olarak bu genel
  değeri verir; `kBox` sınır kutusundan hesaplanan bilgi değeridir. Armatür çalışma düzleminin üzerinde değilse ya da
  Φ, UF, MF, Ē sıfırsa ya da tek odada 20 000'den çok armatür gerekiyorsa `lumenCalc` `errors` döndürür ve diyalog sonuç yerine uyarı gösterir.
- **Etkin duvar yansıtması**: `ρ̄_duvar = Σ ρ_i·A_i / Σ A_i` (net duvar parçaları kendi ρ'larıyla, açıklıklar kendi ρ'larıyla).
- **UF yaklaşığı** (`utilisationFactor`; hızlı sonuç verir, ayrıntılı çözüm için [RADYOZITE](radiosity.md)):
  1. Doğrudan akı paylaşımı: fotometrinin 5°×5° akı kutuları; aşağı akının çalışma düzlemi kotunda oda izine düşen kısmı
     → çalışma düzlemi, yukarı akı → tavan, kalan → duvarlar (`glare.js fluxSplit`).
  2. Aynı alan ve çevreli eşdeğer dikdörtgen kutu (`P² < 16A` ise aynı alanlı kare), yükseklik `H − wp`; üç yüzeyli
     karşılıklı yansıma `E_ind = F·ρ·(E_dir + E_ind)` (`glare.js interreflect`; paralel dikdörtgen biçim çarpanı Howell
     C-11, toplam ve karşılıklılık bağıntıları).
  3. `UF = (Φ_doğrudan,wp + E_ind,wp·A) / Φ_lamba`. Lamba akısı EULUMDAT 1. lamba setinin akısıyla ölçeklenir; mutlak
     fotometride lamba = armatür akısı (LOR = 1).
  Test: eşit ρ'lu kapalı kutuda toplam gelen akı `Φ/(1−ρ)` (enerji korunumu).
- **Lümen yöntemi**: `N = E·A / (Φ·UF·MF)` (`lighting.js`).

## Çıktılar (API)

| İşlev | Açıklama |
|---|---|
| `buildRoom({ring, def, openings, obstacles, tol})` | Model + uyarılar |
| `toPatches(room, maxSize)` | Radyozite yamaları `{id, surf, kind, center, normal, area, rho, tau?, verts}`; döşemeden zeminde duran engellerin izi, tavandan tavana değenlerinki çıkarılır; duvarlar açıklıksız parçalara, açıklıklar ayrı yamalara bölünür; engelin üstü, yanları (dışa), havadakinin altı. Alan korunumu test edilir. |
| `toMeshData(room, {scale})` / `toThree(room, THREE, {scale})` | 3B ağ (three.js dışarıdan verilir; 3B görünümde çizim birimi `scale = 1/toM`) |
| `calcSurfaces(room)` | CalcSurface listesi: çalışma düzlemi (çalışma düzlemini kesen engel izleri delik), tavan, duvarlar (açıklıklar delik) |
| `roomIndex`, `roomStats`, `lumenFromRoom`, `utilisationFactor` | k, özet ölçüler, lümen yöntemi, UF yaklaşığı |
| `windowsOf(room)` | Ortak pencere nesnesi: plan uçları, 3B köşeler, alan, τ, iç / dış normal (gün ışığı: DF, FD bölgesi) |
| `occluder(room)` | `illum.js` için görünürlük işlevi `(prep, x, y, z) → boolean`: engel prizmaları ve içbükey odada duvarlar ışığı keser |
| `getRooms({doc})` (ext-api) | Belgedeki odalar (metre) — `registerRoomProvider` ile ek sağlayıcı eklenebilir |

## Sınırlar

- Oda sınırındaki yaylar en çok 10°'lik düz duvarlara bölünür; 10° ve altındaki yay tek duvardır (duvar numaraları ve açıklık bağları buna göredir). Alan farkı %1'i aşarsa oda uyarı verir: yay üstüne ara köşe ekleyin.
- Duvarlar düşey ve kalınlıksızdır (iç yüz); eğik tavan, kiriş, asma tavan boşluğu modellenmez.
- Açıklık tek duvarda kalır (köşeden dönen pencere iki açıklık olarak girilmelidir).
- Engeller düşey prizmadır; üst üste binen engellerin döşeme izleri çift çıkarılabilir (yama alanı sıfırın altına inmez).
- ODAYUZEY'in çizim nesnesi yüzeylerinde açıklık / engel delikleri yoktur (API yüzeylerinde vardır).
- UF yaklaşığında engeller ve çalışma düzleminin altındaki boşluğun eşdeğer yansıtması yok sayılır; üretici UF tablosu ya
  da radyozite sonucu önceliklidir.
- Blok adından açıklık tanıma bir sezgidir; yanlış eşleşmede oda tanımında `ao` kapatılmalı ya da açıklık elle girilmelidir.
