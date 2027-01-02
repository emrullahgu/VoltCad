# OG kablo ampasitesi (IEC 60287) ve trafo ısıl yaşlanma (IEC 60076-7) — Dalga 3A "thermeq"

OG kabloların sürekli akım taşıma kapasitesini IEC 60287-1-1 / 60287-2-1 yöntemiyle hesaplar (Neher-McGrath karşılaştırmalı)
ve yağlı trafoların üst yağ / sıcak nokta sıcaklıklarını, göreli yaşlanmasını ve ömür kaybını IEC 60076-7 fark denklemleriyle
24 saatlik yük çevrimi üzerinde bulur. OG kablosunda IEC 60364-5-52 tablosu kullanılırsa `OG.AMPASITE` uyarısı verir.

<!-- geliştirici -->Kaynak: Dalga 3 planı §2.2 (thermeq), diğer araçlar araştırması §8.3 "OG kablo ampasitesi", "Trafo yüklenmesi ve ısıl yaşlanma".<!-- /geliştirici -->

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/mvcable/iec60287.js` | R_ac (deri/yakınlık), Wd, λ1 (dolaşan + girdap), T1–T4 (toprak, boru, hava), sürekli akım, iletken sıcaklığı, Neher-McGrath, `mvTableGuard` |
| `src/net/txaging.js` | IEC 60076-7 fark denklemleri, kalıcı durum, göreli yaşlanma (iki kâğıt türü), 24 h çevrim, sınır denetimi (Tablo 4), izin verilen yük çarpanı, CSV, SVG grafik |
| `src/net/sources.js` | `// ---- d3a/thermeq ----` bloğu: `transformerLossRatio` — R = Pk/P0 kayıp verisinin paylaşımı |
| `src/rules/mvcable.js` | "thermeq" kural paketi: `OG.AMPASITE`, `OG.KABLO`, `TRAFO.ISIL` |
| `src/ext/thermeq.js` | OGKABLO ve TRAFOYASLANMA pencereleri, Hesap sekmesi türü, rapor bölümü, paket kaydı, `.vcad` durumu |
| `data/mvcable/ornek-kablolar-kurgusal.json` | **KURGUSAL** örnek kablo yapıları (hiçbir üreticinin ürünü değildir) |
| `tests/thermeq-iec60287.test.js`, `tests/thermeq-txaging.test.js`, `tests/thermeq-ext.test.js` | Testler |

## Komutlar

| Komut | Diğer adlar | İşlev |
|---|---|---|
| `OGKABLO` | `OGAMPASITE`, `OGKABLOAKIM`, `MVCABLE`, `CABLERATING` | OG kablo akım taşıma kapasitesi penceresi (birden çok etüt) |
| `TRAFOYASLANMA` | `TRAFOYAŞLANMA`, `TRAFOISIL`, `TRAFOISIL7`, `XFMRAGING`, `TXAGING` | Trafo ısıl yaşlanma penceresi (24 h profil, grafik, CSV) |

Menü çubuğunda **Hesap → Bara, kablo ve trafo** altında "OG kablo akım taşıma kapasitesi (IEC 60287)…" ve "Trafo ısıl yaşlanma (IEC 60076-7)…", Hesap sekmesinde "OG kablo ampasitesi (IEC 60287) ve trafo ısıl yaşlanma (IEC 60076-7)" türü
vardır. "Elektrik hesap raporuna ekle" işaretlenirse rapora iki bölüm eklenir.

## Nerede saklanır

Çalışmalar ve trafo girdileri `.vcad` dosyasında saklanır (`project.ext.thermeq`).
Çizim nesnesi üretilmediği için DXF'e yazılmaz.

## Kablo modeli (IEC 60287)

Girdiler (mm): iletken çapı `dc`, yalıtım kalınlığı `ti` (iç ve dış yarı iletken dahil — 60287-2-1 §4.1.2'de yarı iletken
katmanlar yalıtım sayılır), metal ekran (tel/şerit/boru; kesit `A` ya da `Rs20`), yatak `t2`, zırh `t` ve `λ2`, dış kılıf `t3`
(ya da dış çap `De`). R20 IEC 60228 değeri girilmezse ρ20/S kullanılır ve sonuçta uyarı yazılır (gerçek akım kapasitesi daha küçüktür).

| Büyüklük | Bağıntı | Madde |
|---|---|---|
| R′ | R0·[1 + α20(θ − 20)] | 60287-1-1 §2.1.1 |
| ys | xs⁴/(192 + 0,8xs⁴), xs² = 8πf/R′·10⁻⁷·ks (xs > 2,8 için parçalı ifadeler) | §2.1.2 |
| yp | F(xp)·(dc/s)²·[0,312(dc/s)² + 1,18/(F(xp) + 0,27)] | §2.1.4 |
| Wd | ω·C·U0²·tanδ, C = ε/(18·ln(Di/dc))·10⁻⁹ | §2.2 (Tablo 3 eşiğinin altında ihmal; seçenekle zorlanabilir) |
| λ1′ üçgen | (Rs/R)/[1 + (Rs/X)²], X = 2ω·10⁻⁷·ln(2s/d) | §2.3.1 |
| λ1′ düz | P = X + Xm, Q = X − Xm/3, Xm = 2ω·10⁻⁷·ln2; dış kablolar (Rs/R)·[¾·P²/(Rs²+P²) + ¼·Q²/(Rs²+Q²) ± 2RsPQXm/(√3(Rs²+P²)(Rs²+Q²))], orta (Rs/R)·Q²/(Rs²+Q²); en büyüğü alınır | §2.3.1 c) |
| λ1″ | Rs/R·[gs·λ0(1 + Δ1 + Δ2) + (β1ts)⁴/12·10¹²] — yalnız boru kılıf, tek nokta / çapraz bağlı | §2.3.6 |
| T1, T2, T3 | ρT/2π·ln(1 + 2t/D); toprağa gömülü bitişik üçgende (metal ekranlı) T3 × 1,6 | 60287-2-1 §4.1 |
| T4 toprak | tek: ρ/2π·ln(u + √(u²−1)); üçgen bitişik: 1,5ρ/π·[ln(2u) − 0,630]; düz bitişik: ρ·[0,475·ln(2u) − 0,346]; aralıklı ve bitişik **metal olmayan** borular: Kennelly Π d′/d (bitişik bağıntılar yalnız metal yüzey içindir) | §4.2.2, §4.2.3 |
| T4 boru | T4′ = U/[1 + 0,1(V + Yθm)De] + T4″ = ρd/2π·ln(Do/Di) + T4‴ (toprak, De → Do) | §4.2.7 (Tablo 4 sabitleri) |
| T4 hava | 1/[πDe*·h·(Δθs)^¼], h = Z/(De*)^g + E; güneş: σ·De*·H terimi | §4.2.1 (Tablo 2), 60287-1-1 §1.4.1.2 |

Sürekli akım: I = √{[Δθ − Wd(0,5T1 + n(T2+T3+T4))] / [R·T1 + nR(1+λ1)T2 + nR(1+λ1+λ2)(T3+T4)]} (60287-1-1 §1.4.1.1).
Ekran sıcaklığı θs = θ − (I²R + 0,5Wd)·T1, havada yüzey sıcaklık farkı ve borudaki ortalama hava sıcaklığı θm akımla birlikte
yinelenir. Verilen yük akımında iletken sıcaklığını (R(θ) ve λ1(θs) tutarlı) bisection ile bulur.

Neher-McGrath (1957) karşılaştırması: aynı iç dirençlerle toprak ısıl direnci
Re = ρ/2π·[ln(Dx/De) + LF·ln(4L·F/Dx)], Dx = 1,02·√(δ·24 h) (δ toprak ısıl yayınımı, varsayılan 0,0018 m²/h). LF = 1'de
IEC değerine çok yakındır (ln(2u) ≈ arcosh u); LF < 1 çevrimsel yükün etkisini gösterir.

## Hat denetimleri (uzunluk, kısa devre, gerilim sınıfı)

OGKABLO penceresindeki **Şebeke ve hat** alanları doldurulunca akım taşıma kapasitesinin yanında üç denetim daha yapılır. Her biri
"uygun", "uygun değil" ya da "kontrol edilemedi" olur; eksik alan adıyla yazılır ve hiçbir zaman "uygun" sonucu vermez.

| Denetim | Bağıntı | Gereken alanlar |
|---|---|---|
| Gerilim düşümü | %e = 100·√3·I·ℓ·(R·cos φ + X·sin φ)/U; R: θmax sıcaklığındaki AC direnç × (1 + λ1), X = 2πf·(0,05 + 0,2·ln(2·GMD/dc)) mΩ/km, GMD üçgende s, düz dizilişte 2^⅓·s | uzunluk (m), yük akımı (A), cos φ, şebeke gerilimi (kV), sınır (%) |
| Hat sonunda I"k3 | c·U/(√3·abs(Zş + Zk)); Zş = c·U/(√3·I"k3,baş), Rş = 0,1·Xş kabulü, kablo 20 °C, c = 1,1 (IEC 60909-0) | hat başında I"k3 (kA), uzunluk, şebeke gerilimi |
| İletkenin kısa devre ısıl dayanımı | Ith²·tk ≤ K²·S²·ln[(θf + β)/(θi + β)] (IEC 60949); Cu K = 226, β = 234,5; Al K = 148, β = 228; θi = θmax, θf = 250 °C (XLPE, EPR, HEPR) | hat başında I"k3, arıza süresi tk (s) |
| Gerilim sınıfı | kablo Um ≥ şebeke Um ve U0 ≥ aşağıdaki değer (IEC 60183, IEC 60502-2 Tablo 1) | şebeke gerilimi, toprak arızası sınıfı |

- Isıl dayanım **hat başındaki** akımla denetlenir: kabloyu en çok ısıtan arıza besleme ucundaki arızadır. Uzunlukla azalan hat sonu akımı
  bilgi olarak yazılır; hat sonundaki koruma ve teçhizat seçiminde kullanılır.
- Ith, I"k3 değerinden doğru akım bileşeni eklenerek bulunur (IEC 60909-0, R/X = 0,1). tk 5 s üstündeyse adyabatik bağıntı kullanılmaz.
  PE yalıtımın kısa devre sıcaklığı programda yoktur: sonuç "kontrol edilemedi" olur. Metal ekranın toprak arızası dayanımı denetlenmez.
- Gerilim düşümü sınırı için hazır değer yoktur; dağıtım şirketinin ya da projenin sınırını siz girersiniz.
- R20 girilmemişse hesaplanan akım kapasitesi gerçekten büyük, gerilim düşümü gerçekten küçüktür. Sınır bu değerlerle aşılıyorsa sonuç "uygun değil", aşılmıyorsa "kontrol edilemedi" olur; "uygun" yazılmaz.
- Kablo Um alanı boşsa Um kablonun U değerinden (3, 6, 10, 15, 20, 30 kV → 3,6, 7,2, 12, 17,5, 24, 36 kV), şebekenin Um alanı boşsa şebeke
  geriliminden (ör. 15,8 → 17,5, 34,5 → 36 kV) alınır ve kabul olarak yazılır. Listede olmayan gerilimde Um girilmelidir (ör. 20,3/35 kV kabloda 42).

| Um (kV) | U0 en az, sınıf A ve B (kV) | U0 en az, sınıf C (kV) |
|---|---|---|
| 7,2 | 3,6 | 6 |
| 12 | 6 | 8,7 |
| 17,5 | 8,7 | 12 |
| 24 | 12 | 18 |
| 36 | 18 | verilmez, "kontrol edilemedi" |

U0 alanına 3,5, 5,8, 11,5 ya da 17,3 kV yazılmışsa (ör. 11,5/20 kV) kablo sırasıyla 3,6, 6, 12 ve 18 kV sayılır (IEC 60502-2 4.1 Not 1).

Sınıf A: toprak arızası 1 dakika içinde açılır. Sınıf B: şebeke toprak arızasıyla kısa süre (genellikle en çok 1 saat) çalışır. Sınıf C: öteki
şebekeler. Um yeterli olduğu hâlde kablonun U değeri şebeke geriliminden küçükse (ör. 34,5 kV şebekede 18/30 kV kablo) sonuç "kontrol
edilemedi" olur; üreticinin onayı gerekir.

Boş bırakılan alanların yerine kullanılan değerler (R20, θ0, frekans, θmax, derinlik, toprak direnci, eksen aralığı, dış çap) pencerede ve
raporda "Kabuller" satırında yazılır.

## Trafo modeli (IEC 60076-7)

Fark denklemleri (IEC 60076-7:2005 Ek C, denklem C.6–C.11; 2018 baskısında Ek F):

- Dθo = Dt/(k11·τo)·([(1 + K²R)/(1 + R)]^x·Δθor − (θo − θa))
- DΔθh1 = Dt/(k22·τw)·(k21·Δθhr·K^y − Δθh1), DΔθh2 = Dt/(τo/k22)·((k21 − 1)·Δθhr·K^y − Δθh2)
- θh = θo + Δθh1 − Δθh2; başlangıç kalıcı durumdan
- Göreli yaşlanma (§6.2): iyileştirilmemiş kâğıt V = 2^((θh − 98)/6); iyileştirilmiş kâğıt V = exp(15000/383 − 15000/(θh + 273))
- Ömür kaybı (§6.3): L = Σ V·Dt

Isıl sabitler (x, y, k11, k21, k22, τo, τw) Tablo 5'ten soğutma türüne göre gelir, trafoya özgü değerlerle değiştirilebilir.
Δθhr verilmezse H·gr (§8.1.2). R = Pk/P0 kaynak trafosu ve KAYIPRAPOR P0 değerinden
(`transformerLossRatio`) alınır; "Kaynak trafosu / proje yükünü kullan" açıkken profil, proje tepe yükü / Sr oranına ölçeklenir. Örnek profil ölçeklenince de örnektir: saatlerin yarıdan çoğu örnekle aynıysa sıcaklık ve yaşlanma için yargı verilmez.
24 h çevrim dakikalık adımla (Dt ≤ τw/2 ve k11·τo, k22·τw, τo/k22 sabitlerinin en küçüğünün yarısı) periyodik kalıcı duruma ulaşana dek tekrarlanır (en çok 10–100 gün, adım sayısına göre). Sınırlar Tablo 4
(dağıtım / orta / büyük güç; normal çevrimsel, uzun ve kısa süreli acil); θh > 140 °C'de gaz kabarcığı uyarısı (§7).
"İzin verilen yük çarpanı" profili sıcak nokta sınırına ulaşana dek ölçekler (bisection).

## Kural paketi "thermeq"

| Kod | Kapsam | Şiddet | Koşul |
|---|---|---|---|
| `OG.AMPASITE` | devre, pano beslemesi | uyarı | Hat gerilimi > 1 kV, kablo adında U0/U > 1 kV ya da OG kablo tipi (N2XS…, NA2XS…) varken Iz IEC 60364-5-52 tablosundan alınmış (Iz elle girilmemiş) |
| `OG.KABLO` | proje | hata | OGKABLO etüdünde yük akımı > IEC 60287 akımı; gerilim düşümü, kısa devre ısıl dayanımı ya da gerilim sınıfı uygun değil (eksik alanlar etüt başına tek iletide "kontrol edilemedi"; rapora eklenmiş etütte yük akımı girilmemişse "kontrol edilemedi"; pencerenin kendi açtığı, hiç değiştirilmemiş örnek etüt sayılmaz) |
| `TRAFO.ISIL` | proje | uyarı / bilgi | Etüt "kural denetimine ekle" ile açıkken Tablo 4 sınırı aşılıyor ya da ortalama V > 1. Profil kurgusal örnekse (tepe yüke ölçeklenmiş olsa da) "kontrol edilemedi"; yalnız tepe yükün K sınırı denetlenir |

Bulgular MESAJLAR / KURALDENETIM paletinde görünür; düzeltme komutu OGKABLO / TRAFOYASLANMA'dır.

## Doğrulama

- IEC 60076-7:2005 Ek C örnek yük çevrimi : 41 adımın hepsinde sıcak nokta ±2 K içinde (en büyük fark
  ≈ 0,05 K), ömür kaybı 8851 min ±%2.
- IEC 60287: yayımlanmış basit öğretici örnek (R = 0,387 mΩ/m, ΣT = 8,38 K·m/W, Δθ = 65 K → 142 A) ±%3; 12/20 kV 1×240 Cu
  üçgen gömülü kablo için adım adım el hesabı (R′, ys, yp, λ1, T1, T3, T4) ±%3.
  Düz dizilişte iki uçtan topraklı ekran λ1′ değerleri, üç ekran devresinin (ΣIs = 0, eşit ekran gerilimi) doğrudan
  karmaşık sayısal çözümüyle karşılaştırılır: toplam ve orta kablo %1, dış kablolar %15 içinde (tests/thermeq-fix.test.js).
  CIGRE TB 880 vakaları yeniden dağıtım hakkı nedeniyle depoya konmadı; kendi beklenen değerlerimiz kullanıldı.

## Kabuller ve sınırlar

- Yazılmış olanaksız değer (eksi, 0, θmax = 1e12, ks = −1, Sr = 1e12 …) varsayılana dönmez: hesap yapılmaz, alan ve aralığı yazılır. Boş alan belgelenmiş varsayılanı alır.
- Kesit S, girilen iletken çapının dolu alanından büyük olamaz; R20 de o çaptaki dolu iletkenin direncinden küçük olamaz (anma kesiti için %10 pay tanınır, standart sınırı değildir). Uymayan yapıda hesap yapılmaz.
- θmax seçilen yalıtımın sınırından yüksek girilirse akım kapasitesi gösterilir, ama yük akımı "kontrol edilemedi" olur; kapasiteyi aşan yük yine uygun değildir.
- TRAFOYASLANMA'da K profilinin bütün saatleri 0 ise tepe yük dağıtılamaz, hesap yapılmaz.
- Boru çapı girilmezse Di = 1,5·De, Do = 1,15·Di kabul edilir; kablo eksen aralığı (λ1, yakınlık etkisi, T4) bu durumda da en az boru dış
  çapıdır. Kullanılamayan boru çapı ve kablo ya da boru dış çapından küçük yazılmış s hatadır, akım verilmez; bitişik diziliş için s boş bırakılır.
- Bitişik dizilişin T4 bağıntıları üçgende u ≥ 4, düzde u ≥ 5 için geçerlidir (u = 2L/De); daha sığ gömmede uyarı verilir.
- Üçgen dizilişte L grup ekseninin derinliğidir; tepe kablo (s/√3 yukarıda) toprak yüzeyini aşıyorsa hesap gerekçeyle reddedilir.
- Yalnız tel ekranlı (ekranı çevreyi kısmen örten) bitişik üçgende T1 için standarttaki küçük artış uygulanmaz (etkisi akımda ~%1).
- Üç damarlı kablolar: ayrı ekranlı damarlar üçgen bitişik kabul edilir (SL tipi yaklaşımı); dolgu/yatak ısıl direnci T2
  silindirik kabuk yaklaşımıyla hesaplanır (IEC 60287-2-1 geometrik çarpanı yerine) — üretici değeri `Tover` ile girilebilir.
- Gömme derinliği L, kablo (boruda boru) dış yarıçapından büyük olmalıdır (u = 2L/De > 1); aksi hâlde hesap hata verir
  (çoğunlukla birim yanlışlığı: L metre cinsindendir).
- Kablo adından anma gerilimi okunurken birimsiz yazımda (ör. `12/20`) yalnız U ≤ 45 kabul edilir; `300/500`, `450/750`
  gibi AG volt değerleri OG sayılmaz.
- Zırh kaybı λ2 kullanıcı girdisidir (manyetik olmayan zırh / zırhsız: 0).
- Düz dizilişte iki uçtan topraklı ekranda en kayıplı kablonun λ1'i ile orta kablonun T4'ü birlikte kullanılır (güvenli yan).
- Kapsam dışı: toprak kuruması (iki bölge modeli), beton kanal bloğu, çok devreli gruplar, eşit olmayan yüklü kablolar,
  çapraz bağlamada kalan dengesizlik, geçici (çevrimsel) kablo yükü (IEC 60853).
- Trafo modeli IEC 60076-7:2005 fark denklemleri ve yaşlanma bağıntılarıdır; 2018 baskısındaki nem/oksijen etkili yaşlanma
  (Arrhenius A, E değerleri) uygulanmamıştır. OD soğutmada direnç değişimi düzeltmesi uygulanmaz.
- Örnek kablo yapıları ve örnek günlük profil **KURGUSALDIR**; gerçek veriler kullanıcı tarafından girilir.
- Standart metni gömülmez; bağıntılar yeniden yazılmış, sabit tabloları (Tablo 1–5) yalnız sayısal değer olarak kullanılmıştır.
