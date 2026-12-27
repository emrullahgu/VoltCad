# Işık sahneleri, kontrol grupları, sonuç bayatlama ve DALI denetimi

Dalga 2d, iş birimi L10 (bkz. `docs/arastirma/2026-11-30-dialux-relux-entegrasyonu.md` §2 "Işık sahneleri ve kontrol grupları", "Sonuç bayatlama" satırları ve §7.1 L10).

- Saf mantık: `src/light/scenes.js` (DOM yok)
- Arayüz ve kayıt: `src/ext/scenes.js` (komutlar, "Sahneler" sekmesi, değişiklik kancası, `.vcad` kancası, DXF XDATA alanı, "dali" kural paketi, rapor bölümü)
- Testler: `tests/scenes.test.js` (saf mantık), `tests/scenes-ext.test.js` (sahte ana makineyle uçtan uca akış)

## Komutlar

| Komut | Takma adlar | İş |
|---|---|---|
| `SAHNE` | `SAHNELER`, `ISIKSAHNE`, `IŞIKSAHNE`, `ISIKSAHNESI`, `LIGHTSCENE`, `LIGHTSCENES` | Seçili armatürler (ve alanı veren kapalı polyline) için sahne çalışması kurar ve hesaplar. Seçimde polyline yoksa alan tıklanarak (kapalı polyline ya da dikdörtgen) seçilir. Seçim yoksa "Sahneler" sekmesini açar. |
| `SAHNEGRUP` | `SAHNEGRUBU`, `KONTROLGRUBU`, `LIGHTGROUP` | Seçili armatürlere elle kontrol grubu, DALI hattı, DALI kısa adresi (0–63) ve kontrol cihazı sayısı atar. Tek geri alma adımıdır. |
| `SAHNEHESAP` | `SAHNEYENILE`, `SAHNEYENİLE`, `SCENERECALC` | Bayat (ya da sonuç önbelleği olmayan) tüm çalışmaları toplu yeniden hesaplar. |
| `DALIDENETIM` | `DALİDENETİM`, `DALICHECK` | DALI hat denetimini çalıştırır, sonucu sekmede gösterir. |

Menü (`Elektrik → Aydınlatma → Kumanda ve DALI`): SAHNE, SAHNEGRUP, DALIDENETIM. `Aydınlatma` şeridinin `Kumanda ve DALI` panelinde de bulunurlar. Sağ panelde **Sahneler** sekmesi; bayat çalışma varsa sekme adı `Sahneler ⚠n` olur.

## Model

**Sahne çalışması** = hesap alanı (kapalı çokgen, çizim birimi) + armatür kümesi (UID ile) + hesap değerleri (çalışma düzlemi, MF, ızgara aralığı, ölçü türü; başlangıç değerleri FOTOMETRİ'den alınır) + kontrol grupları + sahneler + grup başına sonuç alanları.

**Kontrol grubu** önceliği (armatür / yaprak başına):

1. Elle atanmış grup: Elle verilen grup (SAHNEGRUP; dizi / blok eklemesine verilirse içindeki tüm armatürlere uygulanır, yaprak değeri önce gelir).
2. Elektrik devresi: bağlantı grafiğinden (`src/netgraph.js`; PANO / DEVRE öznitelikleri ve linye güzergâhından çıkarılan devre), yoksa doğrudan PANO / DEVRE öznitelikleri (AUTODEVRE'nin yazdığı değerler). Grup kimliği `C:PANO/DEVRE`.
3. Hiçbiri yoksa "Devresiz" grubu.

**Sahne** = grup başına karartma düzeyi `k_g ∈ [0, 1]` (ışık akısı oranı) + tanımsız gruplar için varsayılan düzey. Çalışma başına en çok 64 sahne saklanır (DALI cihazı 16 sahne saklar; aşımda uyarı).

Armatür tipi, montaj yüksekliği, eğim vb. FOTOMETRİ ile aynı kurallarla çözülür (ARMATURTIPI → öznitelik → blok eşlemesi → ekleme Z → tip → genel değer; tip kütüphanesi FOTOMETRİ'nin proje verisidir).

## Formüller

**Doğrusal süperpozisyon.** Doğrudan bileşen (illum.md):

E(p) = MF · Σ_i k_i · I_i(C_i, γ_i) · f(ölçü) / d_i²

ifadesi armatür akı çarpanı `k_i`'ye göre doğrusaldır. Grup g'deki her armatür aynı `k_g` ile karartılırsa

E_sahne(p) = Σ_g k_g · E_g(p),  E_g: grubun %100 düzeydeki sonucu.

<!-- geliştirici -->Her grubun sonucu (`Float32Array`, ızgara noktası başına) bir kez hesaplanır; sahne değiştirmek yalnız ağırlıklı toplamdır (anında). Test: karartılmış sahne, akı çarpanlı doğrudan hesapla nokta nokta karşılaştırılır (`tests/scenes.test.js`, `tests/scenes-ext.test.js`).<!-- /geliştirici --> SAHNE yalnız doğrudan bileşeni hesaplar. Dolaylı bileşen `RADYOZITE` ile bulunur; o da kaynak terimine göre doğrusaldır ve kontrol grupları ayrı çözülebilir (bkz. [radiosity](radiosity.md)). **UGR doğrusal değildir**, sahne başına ayrıca hesaplanmalıdır (bu birimde UGR yok).

İstatistikler: Eort = ızgara noktalarının aritmetik ortalaması, U0 = Emin / Eort, g2 = Emin / Emax (TS EN 12464-1 tanımları; FOTOMETRİ ile aynı).

**DALI ark düzeyi** (gösterim için): IEC 62386-102 logaritmik karartma eğrisi

X(n) = 10^((n − 1)/(253/3) − 1) %,  n = 1…254 (n = 1 → %0,1; n = 254 → %100; n = 0 kapalı).

Sekme her grup düzeyine en yakın `n` değerini gösterir: n = 1 + (253/3)·(log10 X% + 1). Örnek: %50 → 229.

**DALI bus kablosu gerilim düşümü** (gidiş-dönüş, bakır κ = 56 m/(Ω·mm²)):

ΔU = 2 · L · I / (κ · A)

I: bus güç kaynağı anma akımı (en kötü durum), L: hat uzunluğu [m], A: kesit [mm²]. Kontrol: 300 m, 1,5 mm², 250 mA → 1,79 V (≤ 2 V). Gereken en küçük kesit A_min = 2·L·I/(κ·2 V).

## DALI denetimi

Hatlar Sahneler sekmesinde tanımlanır: kimlik, ad, bus güç kaynağı akımı [mA] (kullanıcı değeri, ör. 250), uzunluk [m], kesit [mm²], diğer cihazların akımı [mA] (sensör, buton), cihaz başına akım [mA] (varsayılan 2). Kontrol grubu → hat eşlemesi grup tablosunda; armatür başına SAHNEGRUP ile hat ve kısa adres verilebilir. Her yaprak armatür = 1 kontrol cihazı (SAHNEGRUP "cihaz sayısı" ile değiştirilir).

| Kod | Şiddet | Denetim |
|---|---|---|
| `DALI.ADRES` | hata | Hatta > 64 kontrol cihazı (kısa adres 0–63) |
| `DALI.GRUP` | hata | Hatta > 16 kontrol grubu (grup adresi 0–15) |
| `DALI.ADRESCIFT` / `DALI.ADRESARALIK` | hata | Aynı kısa adres birden çok armatürde / 0–63 dışında |
| `DALI.KAYNAK` | hata | Bus güç kaynağı > 250 mA |
| `DALI.AKIM` | hata | Σ cihaz × cihaz akımı + diğer > güç kaynağı akımı |
| `DALI.AKIMREZERV` | uyarı | Yük, güç kaynağının (100 − rezerv) %'sini aşıyor (rezerv proje değeri, varsayılan %10) |
| `DALI.GD` | hata | Bus kablosunda ΔU > 2 V (düzeltme önerisi: en küçük kesit) |
| `DALI.UZUNLUK` | uyarı | Bus uzunluğu > 300 m |
| `DALI.HATYOK` | uyarı | Armatüre tanımsız hat atanmış |
| `DALI.ATANMAMIS` | bilgi | Hiçbir hatta olmayan armatürler (yalnız en az bir hat tanımlıysa) |
| `DALI.SAHNE` | uyarı | Çalışmada > 16 sahne |

Hiç hat tanımlı değilse bulgu üretilmez (DALI kullanılmıyor sayılır). Bulgular kural motoruna "dali" paketi olarak kaydedilir<!-- geliştirici --> (`registerPack`, kapsam `project`)<!-- /geliştirici -->; KURALDENETIM / MESAJLAR paletinde görünür, yok sayılabilir ve ilgili armatürlere (UID) yakınlaşılabilir.

Standart dayanağı: IEC 62386-101 (sistem bileşenleri, bus güç kaynağı ve kablolama gereksinimleri) ve IEC 62386-102 (kontrol cihazı: kısa adres, grup, sahne, logaritmik karartma eğrisi). Sınır değerleri yaygın bilinen sistem değerleridir; **madde numaraları ve değerler kullanıcının lisanslı IEC 62386 nüshasıyla doğrulanmalıdır.** Standart metni kopyalanmamıştır.

## Sonuç bayatlama

Çalışma, hesapladığı her armatür eklemesinin UID'sini (`src/uid.js`) ve **parmak izini** saklar: blok adı, ekleme noktası (x, y, z), dönüş, ölçekler, OCS, dizi sütun / satır değerleri, ARMATURTIPI, SAHNEGRUP ve öznitelikler (PANO, DEVRE, ARMATUR_TIPI, MONTAJ_Z…). Katman, renk gibi hesabı etkilemeyen özellikler parmak izine girmez. Ayrıca FOTOMETRİ tip kütüphanesinin özeti (tipler, Φ, lamba seti, blok eşlemesi, varsayılan tip) saklanır.

<!-- geliştirici -->`registerCommitHook` her commit / geri al / yinele sonrası çağrılır; <!-- /geliştirici -->değişen UID'ler (`opUidSummary`) çalışmaya dokunuyorsa (ya da yeni nesne eklendiyse) 150 ms sonra tüm çalışmalar yeniden denetlenir:

- armatür silindi (UID artık yok),
- armatür taşındı / düzenlendi (parmak izi farklı),
- alana yeni armatür eklendi (alan içinde, çalışmada olmayan ve kurulurken dışarıda bırakılmamış armatür),
- armatür tipleri değişti (FOTOMETRİ kütüphanesi; sekme açılınca / SAHNE çalışınca denetlenir),
- hesap değerleri değişti (sekmede düzenlendi),
- sonuç önbelleği yok (`.vcad` boyut sınırı nedeniyle yazılmamış).

Durum parmak izinden yeniden hesaplandığı için **geri al** çalışmayı yeniden güncel yapar. Yeni bayatlayan çalışmalar komut satırına bildirilir, sekmede `[BAYAT]` rozeti ve neden özeti görünür. "Bayatları yeniden hesapla" / SAHNEHESAP: silinen armatürler çıkarılır, alana yeni girenler eklenir, gruplar yeniden kurulur, sahne düzeyleri korunur (artık olmayan grupların düzeyi silinir, yeni gruplar sahnenin varsayılan düzeyini alır).

## Nerede saklanır

Çalışmalar, DALI hatları ve grup sonuçları `.vcad` dosyasında saklanır. Sonuçlar çok büyükse en büyük çalışmaların sonucu bırakılır;
açılışta "sonuç önbelleği yok" yazar ve SAHNEHESAP ile yeniden hesaplanır.

<!-- geliştirici -->
- Çalışmalar ve DALI hatları: `.vcad` dosyasında saklanır (`registerNativeHook`). Grup sonuçları deflate + base64 Float32 olarak yazılır; toplam 4 milyon karakteri aşarsa en büyük çalışmalardan başlayarak sonuçlar bırakılır (yüklemede "sonuç önbelleği yok" → SAHNEHESAP).
<!-- /geliştirici -->
- Armatür grubu / DALI verisi nesneyle `.vcad`'de, DXF 2004'te VOLTCAD XDATA'sında (`_lgrp`, `registerXdataField`).
- DXF / DWG açılınca önceki çizimin çalışmaları temizlenir (çalışma tanımları DXF'e yazılmaz; armatür grup verisi yazılır).

## Rapor

Elektrik hesap raporunun "Ek hesaplar" bölümüne (`registerReportSection`) çalışma × sahne tablosu: grup düzeyleri, Emin, Eort, Emax, U0 ve durum (güncel / BAYAT).

## Kabuller ve sınırlar

- Yalnız doğrudan bileşen (FOTOMETRİ çekirdeği). Dolaylı bileşen, engeller ve gölgelenme yoktur.
- Karartma düzeyi ışık akısı oranıdır; sürücü verimi, renk sıcaklığı kayması, düşük düzeydeki doğrusal olmayan sürücü davranışı yok sayılır.
- UGR hesaplanmaz (doğrusal değildir; sahne başına ayrı hesap gerekir).
- Izgara dünya X/Y eksenlerine hizalıdır (FOTOMETRİ'deki UCS döndürmesi uygulanmaz).
- Parmak izi üst düzey eklemenin değerlerini kapsar; dizi / blok **tanımının** içinin değişmesi (BEDIT) bayatlık olarak algılanmaz — SAHNEHESAP ile yeniden hesaplayın. Linye güzergâhı değişince çıkarılan devre (ve dolayısıyla grup) değişebilir; bu da bayatlık sayılmaz.
- DALI denetimi çizimin tüm armatürlerini kapsar (yalnız çalışmadakileri değil). Kısa adres otomatik dağıtılmaz; yalnız elle verilen adresler denetlenir. Bus akımı en kötü durum (cihaz başına 2 mA) kabulüyle hesaplanır; gerçek değer üretici belgesinden girilmelidir.
- Varsayılan değerler (rezerv %10, cihaz 2 mA, kesit 1,5 mm², kaynak 250 mA) örnek / proje kabulüdür.
