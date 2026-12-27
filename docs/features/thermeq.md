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

## Saklama

Durum proje eklenti verisinde `project.ext.thermeq` (`.vcad` ve tarayıcı proje kaydı) tutulur:
`{studies: [{id, name, sample, cable, inst, Iload, nm: {LF, delta}}], active, tx: {enabled, useSource, Sr, peakKVA, input}, report}`.
Çizim nesnesi üretilmediği için DXF'e yazılmaz.

## Kablo modeli (IEC 60287)

Girdiler (mm): iletken çapı `dc`, yalıtım kalınlığı `ti` (iç ve dış yarı iletken dahil — 60287-2-1 §4.1.2'de yarı iletken
katmanlar yalıtım sayılır), metal ekran (tel/şerit/boru; kesit `A` ya da `Rs20`), yatak `t2`, zırh `t` ve `λ2`, dış kılıf `t3`
(ya da dış çap `De`). R20 IEC 60228 değeri girilmezse ρ20/S kullanılır.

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
yinelenir. `conductorTemperature` verilen yük akımında iletken sıcaklığını (R(θ) ve λ1(θs) tutarlı) bisection ile bulur.

Neher-McGrath (1957) karşılaştırması: aynı iç dirençlerle toprak ısıl direnci
Re = ρ/2π·[ln(Dx/De) + LF·ln(4L·F/Dx)], Dx = 1,02·√(δ·24 h) (δ toprak ısıl yayınımı, varsayılan 0,0018 m²/h). LF = 1'de
IEC değerine çok yakındır (ln(2u) ≈ arcosh u); LF < 1 çevrimsel yükün etkisini gösterir.

## Trafo modeli (IEC 60076-7)

Fark denklemleri (IEC 60076-7:2005 Ek C, denklem C.6–C.11; 2018 baskısında Ek F):

- Dθo = Dt/(k11·τo)·([(1 + K²R)/(1 + R)]^x·Δθor − (θo − θa))
- DΔθh1 = Dt/(k22·τw)·(k21·Δθhr·K^y − Δθh1), DΔθh2 = Dt/(τo/k22)·((k21 − 1)·Δθhr·K^y − Δθh2)
- θh = θo + Δθh1 − Δθh2; başlangıç kalıcı durumdan
- Göreli yaşlanma (§6.2): iyileştirilmemiş kâğıt V = 2^((θh − 98)/6); iyileştirilmiş kâğıt V = exp(15000/383 − 15000/(θh + 273))
- Ömür kaybı (§6.3): L = Σ V·Dt

Isıl sabitler (x, y, k11, k21, k22, τo, τw) Tablo 5'ten soğutma türüne göre gelir, trafoya özgü değerlerle değiştirilebilir.
Δθhr verilmezse H·gr (§8.1.2). R = Pk/P0 kaynak trafosu (`project.source.Pk`) ve KAYIPRAPOR P0 değerinden
(`transformerLossRatio`) alınır; "Kaynak trafosu / proje yükünü kullan" açıkken profil, proje tepe yükü / Sr oranına ölçeklenir.
24 h çevrim dakikalık adımla (Dt ≤ τw/2) periyodik kalıcı duruma ulaşana dek tekrarlanır (en çok 10 gün). Sınırlar Tablo 4
(dağıtım / orta / büyük güç; normal çevrimsel, uzun ve kısa süreli acil); θh > 140 °C'de gaz kabarcığı uyarısı (§7).
"İzin verilen yük çarpanı" profili sıcak nokta sınırına ulaşana dek ölçekler (bisection).

## Kural paketi "thermeq"

| Kod | Kapsam | Şiddet | Koşul |
|---|---|---|---|
| `OG.AMPASITE` | devre, pano beslemesi | uyarı | Hat gerilimi > 1 kV, kablo adında U0/U > 1 kV ya da OG kablo tipi (N2XS…, NA2XS…) varken Iz IEC 60364-5-52 tablosundan alınmış (Iz elle girilmemiş) |
| `OG.KABLO` | proje | hata | OGKABLO etüdünde yük akımı > IEC 60287 akımı (rapora eklenmiş etütte yük akımı girilmemişse "kontrol edilemedi"; pencerenin kendi açtığı, hiç değiştirilmemiş örnek etüt sayılmaz) |
| `TRAFO.ISIL` | proje | uyarı / bilgi | Etüt "kural denetimine ekle" ile açıkken Tablo 4 sınırı aşılıyor ya da ortalama V > 1. Trafonun yükü bilinmiyor ve profil kurgusal örnekse "kontrol edilemedi" |

Bulgular MESAJLAR / KURALDENETIM paletinde görünür; düzeltme komutu OGKABLO / TRAFOYASLANMA'dır.

## Doğrulama

- IEC 60076-7:2005 Ek C örnek yük çevrimi (girdiler testte): 41 adımın hepsinde sıcak nokta ±2 K içinde (en büyük fark
  ≈ 0,05 K), ömür kaybı 8851 min ±%2.
- IEC 60287: yayımlanmış basit öğretici örnek (R = 0,387 mΩ/m, ΣT = 8,38 K·m/W, Δθ = 65 K → 142 A) ±%3; 12/20 kV 1×240 Cu
  üçgen gömülü kablo için testte bağımsız olarak adım adım yazılmış el hesabı (R′, ys, yp, λ1, T1, T3, T4) ±%3.
  Düz dizilişte iki uçtan topraklı ekran λ1′ değerleri, üç ekran devresinin (ΣIs = 0, eşit ekran gerilimi) doğrudan
  karmaşık sayısal çözümüyle karşılaştırılır: toplam ve orta kablo %1, dış kablolar %15 içinde (tests/thermeq-fix.test.js).
  CIGRE TB 880 vakaları yeniden dağıtım hakkı nedeniyle depoya konmadı; kendi beklenen değerlerimiz kullanıldı.

## Kabuller ve sınırlar

- Boru çapı girilmezse Di = 1,5·De, Do = 1,15·Di kabul edilir; kablo eksen aralığı (λ1, yakınlık etkisi, T4) bu durumda da en az boru dış
  çapıdır. Kullanılamayan boru çapı ya da dış çaptan küçük s girdisi uyarıyla bildirilir.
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
