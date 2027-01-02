# Bara kuvvetleri (IEC 60865-1), bara kanalı (S12) ve yangın dayanımı (S13)

Dalga 3B birimi **busbar**. <!-- geliştirici -->Kaynak: `docs/arastirma/2026-12-02-dalga-3-plani.md` "busbar"; SIMARIS/EPLAN araştırması §5.3 S12, S13, S26;
diğer araçlar araştırması §8.3 "Kısa devre kuvvetleri".<!-- /geliştirici -->

| Dosya | İçerik |
|---|---|
| `src/busbar-calc.js` | IEC 60865-1 rijit bara: etkin aralık, kuvvet, gerilme, doğal frekans, dinamik çarpanlar, mesnet kuvveti, ısıl dayanım (saf mantık) |
| `src/net/busway.js` | Bara kanalı dalı: tip verisi, R/X, ΔU (kabloyla aynı bağıntı), kısa devre, Icw/Ipk, anma, proje taraması |
| `src/net/model.js` | Dal tipi `busway` (pano besleme / devre satırında `busway` alanı) — `BRANCH_TYPES`, `branchType()` |
| `src/net/loadflow.js`, `src/net/shortcircuit.js` | Bara kanalı dalında empedans `busway.js`'ten (küçük cerrahi değişiklik; alan yoksa eski davranış) |
| `src/thermal.js` | `barGeometry(bus)` — PANOISI bara kaydının paylaşımı (salt okuma) |
| `src/rules/fire.js` | Kural paketi `fire`: YANGIN.KABLO, YANGIN.SINIF, YANGIN.SISTEM, YANGIN.DU |
| `src/rules/busbar.js` | Kural paketi `busbar`: BARA.KUVVET, BARA.MESNET, BARA.ISIL, BARA.VERI, BARA.KANAL.* |
| `src/ext/busbar.js` | Arayüz: BARAKUVVET, BARAKANALI, YANGINKURAL, Hesap sekmesi, elektrik raporu bölümü |
| `tests/busbar60865.test.js`, `tests/busway.test.js` | Testler |

## Komutlar

| Komut | Diğer adlar | İşlev |
|---|---|---|
| `BARAKUVVET` | `BARAKV`, `BUSBARFORCE` | Seçili panonun barası için kuvvet, gerilme, frekans, mesnet kuvveti ve ısıl dayanım. ip pano anma alanlarından (Ik3 / Ipk / Icw), bara boyutu PANOISI bara kaydından okunur — ikisi de **salt okunur**; "Elle" seçilirse girilir. |
| `BARAKANALI` | `BKANAL`, `BUSWAY` | Bara kanalı tip tablosu (proje / katalog `BUSWAY` / KURGUSAL örnek), pano beslemesine ya da devreye atama, ΔU, kanal başı ve uç kısa devre, Icw / Ipk ve anma denetimi tablosu. |
| `YANGINKURAL` | `YANGINDAYANIM`, `FIRERULE` | Güvenlik servisi devreleri için proje yangın dayanım kuralı; algılanan devrelerin kategori ve sınıf tablosu (satırda düzenlenebilir). "Bütün devreler ve beslemeler" seçilince açıklamasından tanınmayan devre de elle işaretlenir. |

Mesnet aralığı l metredir; 50 m'den büyük değer (mm yazılmış) hesabı durdurur.

Hesap sekmesinde "Bara kuvvetleri (IEC 60865-1)" bulunur. "Elektrik hesap raporuna ekle" işaretli panoların hesabı ve bara kanalı
tablosu elektrik raporuna eklenir. Bulgular KURALDENETIM / MESAJLAR paletinde görünür (`fire`, `busbar` paketleri).

## Veriler ve saklama

Tümü proje verisidir (`.vcad` içinde proje `ext` alanı ve pano listesi; DXF'e yazılmaz):

- `ext.busbar.panels[pano]` — BARAKUVVET girdileri (`ipFrom: 'cabinet'|'manual'`, `ipBasis: 'auto'|'fault'|'rated'`, `barFrom: 'thermal'|'manual'`,
  `a`, `l`, `ls`, `b`, `d`, `n`, `gap`, `subAxis`, `stiff`, `support`, `basis`, `method`, elle katsayılar, `thermal`, `report`).
- `ext.busway` — `{types: [tip], settings: {duMax, Ta, kH, kM, theta, tk}, report}`. Tip için girilenler: ad, iletken malzemesi, In, R20, X; isteğe bağlı Rpe, X0, Icw, tcw, Ipk, kT ve yangın sınıfı (R20, X, Rpe, X0 mΩ/m = Ω/km; Icw, Ipk kA; kT sıcaklık–katsayı çiftleri).
- Pano beslemesi `pn.feeder.busway` ya da devre satırı `c.busway` — tipin **kopyası** + `dist: 'end'|'uniform'`, isteğe bağlı `taps: [{pos, I}]`
  (katalog akıllı nesneleri gibi: tip sonradan silinse de hesap çalışır). Uzunluk satırın `L` alanıdır.
- `ext.fire` — `{autoDetect, cats: {[kategori]: {required, minMinutes, system}}, duMax, thetaFire, ref, verified}`.
- Satır alanları: `fireClass` (kablo / sistem sınıfı), `busway.fireClass`, `safety` (kategori kimliği ya da `yok`), `fe: {class, Lfire, thetaFire}`.
- Pano okunan alanları: `pn.iec61439` (Icw, tcw, Ipk — **değiştirilmez**, `panelRating` çağrılmaz), `ext.thermal.panels[pano].bus`.

<!-- geliştirici -->
Ağ modelinde besleme / devre satırında geçerli `busway` varsa dal `{type: 'busway', busway}` taşır; `kind` değişmez (`feeder` / `circuit` /
kök panoda `incomer`), böylece eski tüketiciler etkilenmez. Yük akışı ve kısa devre dal empedansını `buswayImpedance` / `buswaySeqZ`'den alır.
Alan yoksa dal kablodur ve sonuçlar önceki sürümle aynıdır.
<!-- /geliştirici -->

## IEC 60865-1 bağıntıları

Standart metni ve tabloları gömülmez; bağıntılar yeniden türetilmiştir, madde numaraları başvuru içindir.

- Üç fazlı orta iletken kuvveti: **Fm3 = (μ0/2π)·(√3/2)·ip3²·l/am** (madde 5.2, eş. 1). İki fazlı: Fm2 = (μ0/2π)·ip2²·l/am (eş. 2).
- Alt iletken: Fs = (μ0/2π)·(ip/n)²·ls/as, 1/as = Σ k1i/a1i (eş. 3–4).
- **Etkin aralık** am, as: dikdörtgen kesitte akım düzgün dağılmış kabul edilerek kuvvetin tam integrali alınır. Kuvvete dik doğrultudaki
  çift integral kapalı biçimde (∫(α ± v)·u/(u² + v²) dv = α·atan(v/u) ± (u/2)·ln(u² + v²)), kuvvet doğrultusundaki integral üçgen ağırlıklı
  bileşik Simpson ile hesaplanır. Ana iletken n alt iletkenden oluşuyorsa tüm alt iletken çiftlerinin ortalaması alınır (eşit akım paylaşımı).
  İnce şerit sınırında kapalı biçim k = (2a/b)·atan(b/a) − (a/b)²·ln(1 + (b/a)²) ile, genel durumda bağımsız filaman toplamıyla doğrulanır.
  Standarttaki k12 eğrisi bu integralin grafiğidir; eğri okunmaz.
- Eğilme gerilmesi: **σm = Vσ·Vr·β·Fm·l/(8·Z)** (madde 5.4.3, eş. 6). Plan belgesindeki formülde `l` eksikti: düzgün yayılı yükte basit
  kiriş momenti M = F·l/8 olduğundan l zorunludur.
- Alt iletken: σs = Vσs·Vrs·Fs·ls/(c·Zs); c = 16 (plastik göçme, iki ucu ankastre) ya da 12 (elastik; yalnız gerilme için güvenli taraf).
- Denetim: σtot = σm + σs ≤ q·Rp0,2 ve σs ≤ Rp0,2 (eş. 8–10). q = Zplastik/Zelastik: dikdörtgen 1,5; dolu daire 16/(3π) ≈ 1,70;
  boru 16·D·(D³ − d³)/(3π·(D⁴ − d⁴)).
- Mesnet kuvveti: Fd = VF·Vr·α·Fm (madde 5.4.4, eş. 11).
- Yazılmış olanaksız değer (eksi, 0, Rp0,2 = 1e12 …) varsayılana dönmez: hesap yapılmaz, alan ve aralığı yazılır. Boş alan belgelenmiş varsayılanı alır.
- Sonuç: sağlanmayan denetim varsa "uygun değil"; "Isıl kontrol: yap" seçiliyken Ith (ya da Ik / Icw), Tk, θb veya θe boşsa, ya da mesnet
  dayanımı boş veya geçersizse "kontrol edilemedi" (pencere, rapor ve `BARA.VERI` bulgusu).
- Doğal frekans: fc = (γ/l²)·√(E·J/m′) (madde 5.4.5, eş. 12).
- Isıl dayanım (madde 6, adyabatik): Sthr(Tkr) = (1/√Tkr)·√[(κ20·c·ρ/α20)·ln((1 + α20(θe − 20))/(1 + α20(θb − 20)))];
  Sth = Ith/S ≤ Sthr·√(Tkr/Tk). Ith yoksa Ik3 ve κ'dan Ith = Ik·√(m + n), n = 1 (IEC 60909-0 Bölüm 14 m bağıntısı).

### Katsayılar (tablo yerine türetme)

- **γ** = λ1²/(2π), λ1 düzgün yükün uyardığı (simetrik) birinci modun öz değeri: basit–basit π (γ = 1,571), ankastre–basit 3,9266
  (2,454), iki ucu ankastre 4,7300 (3,561). Sürekli kirişte her açıklığın basit mesnetli modu (γ = π/2) antisimetriktir ve düzgün
  elektromanyetik yükle uyarılmaz: 2 eşit açıklıkta simetri gereği orta mesnette eğim sıfırdır → her açıklık ankastre–basit (γ ≈ 2,454);
  ≥ 3 açıklıkta iç açıklıklar aynı yönde eğilir, mesnetlerde eğim sıfırdır → ankastre–ankastre (γ ≈ 3,561). <!-- geliştirici -->Bu değerler IEC 60865-1
  Tablo 3 ile uyumludur; frekans denklemlerinin (tan λ = tanh λ, cos λ·cosh λ = 1) bağımsız sayısal kökleriyle test edilir.<!-- /geliştirici -->
- **α**: düzgün yayılı yükte statik mesnet tepkileri (basit 0,5/0,5; ankastre–basit 0,625/0,375; iki açıklık 0,375/1,25; üç açıklık 0,4/1,1).
- **β**: "elastik" esasta en büyük elastik moment/(F·l/8) — basit 1; ankastre–basit 1; iki ucu ankastre 8/12; iki açıklık 1; ≥ 3 açıklık 0,8
  (eğilme gerilmesi için güvenli taraf, **varsayılan**). "Plastik" esasta plastik göçme momenti/(F·l/8) — basit 1; iki ucu ankastre 0,5; ankastre–basit ve sürekli
  kiriş 0,73 (ideal plastik mafsal çözümü 8/11,657 = 0,686 verir; standart Tablo 3 bu durumlar için 0,73 kullandığından güvenli taraf
  olarak 0,73 alınır).
- **Vσ, Vr, VF**: "Basit" yöntemde en büyük değerler: Vσ·Vr = 1 (üç fazlı tekrar kapama varsa Vr = 1,8); VF·Vr plastik sınırla:
  σF ≥ 0,8·R′p0,2 → 1; 0,8·R′p0,2 > σF ≥ 0,8·R′p0,2/2,7 → 0,8·R′p0,2/σF; daha küçük → 2,7.
  σF, seçili esastan bağımsız olarak **plastik** β ile (β elle girilmişse o değerle) ve alt iletkende 16 böleniyle bulunan ayrı gerilmedir:
  elastik esasın büyük gerilmesi sınırı, dolayısıyla mesnet kuvvetini küçültürdü (güvensiz taraf, en çok %27). Seçili esas yalnız eğilme
  gerilmesi denetimini etkiler. Örnek (fs, 60×10, l = 0,6 m, a = 0,1 m, ip = 52 kA, R′p0,2 = 290): σF = 145,9 N/mm², VF·Vr = 1,59, Fd = 2648 N.
  "Doğal frekans" yönteminde tek serbestlik dereceli kiriş modeli ẍ + 2ζωc·ẋ + ωc²·x = ωc²·g(t) RK4 ile çözülür; g(t) üç fazlı orta iletkende
  i2·(i3 − i1)/((√3/2)·κ²), iki fazlıda i²/κ² (akımlar sönümlü DC bileşenli, τ κ'dan). En kötü faz açısı taranır; VF = en büyük |x|
  (arıza süresince ve kesildikten sonraki serbest titreşim genliği). Vσ = min(1, VF), VF·Vr = min(VF·Vr, plastik sınır). Bu bir
  **program hesabıdır**; standart Şekil 4 eğrilerinin yerine geçmez — eğri değerleri elle girilebilir (Vσ, VF alanları).
  Başarım: sonuç girdiye göre önbelleklenir; fc/f ≥ 10 (yarı statik bölge) iken benzetim DC bileşeni sönene dek (8τ + 2 periyot,
  en az 0,1 s) yapılır — sonrasında kuvvet tepeleri küçülür, serbest titreşim genliği sona eklenen serbest genlikle kapsanır.

### Kabuller

- Ana iletken alt iletkenleri varsayılan olarak bağımsız eğilir (Z = n·Zs, güvenli taraf). "Rijit" seçeneği tam bileşik kesittir
  (Steiner); yalnız gerçekten rijit bağlantı parçalarında geçerlidir.
- Bara kaydı dik yerleşimde yüz yüze (b = genişlik, d = kalınlık, alt iletkenler fazlar doğrultusunda), yatık yerleşimde kuvvet yönündeki
  boyut genişlik kabul edilir. Alt iletken açıklığı her iki yerleşimde bir bara kalınlığıdır (açıklık alanı girilmişse o). Farklı düzenler
  elle girilir.
- Malzeme: E, yoğunluk, özgül ısı genel mühendislik değerleri; **Rp0,2 değerleri tipiktir** — malzeme sertifikasından girilmelidir (uyarı verilir).
- ip pano alanlarından: "hesaplanan" = n·Ik3 (IEC 61439-1 Tablo 7 n), "anma" = Ipk (elle ya da n·Icw). κ = ip/(√2·Ik). Elle girilen κ 1…2 dışındaysa hesap
  yapılmaz (hata); boşsa pano değeri, o da yoksa 1,8.

## Bara kanalı (S12)

- R(θ) = R′20·(1 + α20·(θ − 20))·L, X = X′·L (faz başına). Nötr faz iletkeniyle aynı kabul edilir.
- **ΔU kabloyla aynı bağıntıdan**: <!-- geliştirici -->`src/calc.js voltageDrop` <!-- /geliştirici -->bara kanalının birim boy değerleriyle çağrılır (eşdeğer iletkenlik
  k = 1/R′, S = 1; x = X′): ΔU = √3·I·(R·cosφ + X·sinφ) (tek fazlıda 2·I·…). Eşit dağılmış yükte k = 0,5; çıkış listesinde (`taps`) her
  bölümden geçen akım ile bölüm bölüm toplanır. Varsayılan iletken sıcaklığı 20 °C (kabloyla aynı kabul); BARAKANALI ayarından değiştirilebilir.
  Başvuru: IEC 60364-5-52 md. 525 / Ek G.
- Sıfır bileşen: R0 = R1 + 3·Rpe, X0 = X0′·L (verilmezse 4·X1 — kabloyla aynı kabul; Rpe verilmezse faz direnci).
- Anma: Ib ≤ In (Ir) ≤ Iz = In·kT·kH·kM; korumanın anma ya da ayar akımı da düzeltilmiş Iz'yi aşamaz. PANO, BOYUTLANDIR, MESAJLAR ve rapor aynı Iz'yi kullanır. Boyu, R′20 / In ya da X′ değeri eksik kanalda sonuç "uygun" olmaz, "kontrol edilemedi" yazılır. Metrajda kanalın boyu, atamadan önceki kablonun paralel sayısıyla çarpılmaz. (kT tip tablosundan doğrusal ara değer; yoksa 1 ve uyarı). IEC 60364-4-43 md. 433, IEC 61439-6.
- Kısa devre: kanal başındaki kaynak empedansı proje zincirinden (kök panoda trafo çıkışı, tali panoda üst pano barası;
  en büyük akım, c = 1,1). Isıl: Ik²·tk ≤ Icw²·tcw (IEC 61439-1 md. 5.3.4; tcw boşsa 1 s, yazılmış ama geçersizse kontrol edilemedi); dinamik: ip ≤ Ipk (md. 5.3.3). Ipk yoksa IEC 60364-4-43
  md. 434'e göre koruma cihazının akım sınırlamasıyla değerlendirilmesi için uyarı verilir.
- Tip verisi **kullanıcı verisidir** (katalog `BUSWAY` kaydı: `electrical.In`, `R20_ohm_km`, `X_ohm_km`, `Icw_kA`, ek alanlar `Ipk_kA`, `Rpe_ohm_km`,
  `X0_ohm_km`, `fireClass`, `kT`; ya da proje tip tablosu JSON). Programla yalnız açıkça "KURGUSAL" işaretli üç örnek tip gelir; kullanılırsa
  `BARA.KANAL.ORNEK` uyarısı üretilir.

## Yangın dayanımı (S13)

- Güvenlik servisi kategorileri: acil / güvenlik aydınlatması, yangın pompası / sprinkler, duman tahliye / basınçlandırma, yangın algılama /
  alarm, itfaiye asansörü, diğer. Satırda `safety` alanı önceliklidir (`yok` = denetlenmez); yoksa açıklamadaki anahtar kelimelerden
  (Türkçe ve öbür arayüz dilleri; harfler katlanarak) algılanır. Pano adı / açıklaması güvenlik servisiyse **pano beslemesi** denetlenir.
  Panodan (tali panoları dahil) yalnız güvenlik servisi besleniyorsa beslemesi de denetlenir; birden çok servis varsa besleme her birinin süre ve sistem (E) gereksinimini ayrı ayrı sağlamalıdır (90 dk kablo sınıfı, 30 dk sistem dayanımının yerine geçmez); "duman dedektörü" yangın algılama sayılır, duman tahliye sayılmaz; karışık yüklü pano ve kök pano kendiliğinden algılanmaz,
  gerekiyorsa pano satırında kategori seçilir.
- Sınıf gösterimi: `PHnn` (EN 50200 / IEC 60331 türü kablo devre bütünlüğü), `FEnnn` (IEC 60331), `Pnn` (EN 50577) — kablo sınıfı;
  `Enn` (DIN 4102-12 sistem fonksiyon dayanımı) — sistem sınıfı. Birden çok sınıf `/`, `,`, `+` ile yazılabilir. Bara kanalı satırında
  sınıf `busway.fireClass`'tan okunur. Kablo adında yazan sınıf (ör. "NHXH FE180") okunmaz, sınıf alanına yazılır.
- Proje kuralı kullanıcı verisidir: kategori başına "denetle", en az süre (dk) ve "sistem (E) zorunlu". Süre değerleri yürürlükteki
  yönetmelikten (ör. Binaların Yangından Korunması Hakkında Yönetmelik) proje sahibince girilir; program **değer dağıtmaz**. Kural boşsa
  yalnız güvenlik devresinde tanınan bir sınıfın bulunması denetlenir.
- Sıcak iletken (yangın bölgesi): `fe: {Lfire, thetaFire}` → iki parçalı direnç R = R20·[(L − Lf)·(1 + α(θref − 20)) + Lf·(1 + α(θf − 20))]/L;
  ΔU yine kabloyla aynı bağıntıdan (eşdeğer k). ΔU sınırı girilmişse denetlenir.

| Kod | Şiddet | Koşul |
|---|---|---|
| `YANGIN.KABLO` | hata | Güvenlik servisi devresinde / beslemesinde tanınan yangın dayanım sınıfı yok |
| `YANGIN.SINIF` | hata | Sınıfın süresi proje kuralındaki en az süreden kısa; sınıf süre belirtmiyorsa (ör. IEC 60331, EN 50200) "kontrol edilemedi" |
| `YANGIN.SISTEM` | uyarı | Kural sistem (E) sınıfı istiyor, yalnız kablo sınıfı var |
| `YANGIN.DU` | uyarı | Yangın bölgesinde sıcak iletkenle ΔU > girilen sınır |
| `BARA.KUVVET` | hata | σtot > q·Rp0,2 ya da σs > Rp0,2 |
| `BARA.MESNET` | hata | Fd > girilen mesnet dayanımı |
| `BARA.ISIL` | hata | Sth > Sthr·√(1/Tk) |
| `BARA.VERI` | kontrol edilemedi | Hesap için girdi eksik |
| `BARA.KANAL.AKIM` | hata | Ib ya da korumanın In (Ir) değeri > In·kT·kH·kM |
| `BARA.KANAL.ICW` | hata | Ik²·tk > Icw²·tcw |
| `BARA.KANAL.IPK` | hata | ip > Ipk |
| `BARA.KANAL.DU` | uyarı | ΔU > ayarlanan sınır |
| `BARA.KANAL.VERI` | kontrol edilemedi | Tip ya da girdi eksik; öneri yalnız eksik verinin girildiği yeri söyler |
| `BARA.KANAL.ORNEK` | uyarı | KURGUSAL örnek tip kullanılıyor |

## Testler

- `tests/busbar60865.test.js`: etkin aralık (ince şerit kapalı biçimi, bağımsız filaman toplamı ±%0,5); IEC 60865-2 **tarzında** iki örnek
  (tek bara üç fazlı basit mesnet; 2 alt iletkenli iki fazlı ankastre) — beklenen değerler testte bağıntılardan ve kaba kuvvet integralinden
  hesaplanır, kabul ±%2 (standarttaki örnek sonuçlar depoya konmaz); kiriş katsayıları; dinamik yanıt sınırları; plastik sınır; q; adyabatik
  Sthr; pano Ipk/Icw salt okuma (pano değişmez); PANOISI bara kaydı; kural bulguları.
- `tests/busway.test.js`: bara kanalı ΔU'sunun `calc.js voltageDrop` ile birebir aynı olması (üç ve tek fazlı), k = 0,5 ve çıkış listesi;
  tip / katalog kaydı; empedans ve sıfır bileşen; anma, Icw (I²t), Ipk, ΔU denetimi; ağ modelinde `busway` dal tipi, yük akışı ve kısa devre
  empedansının bara kanalından alınması (KAT1 Z1 = ADP Z1 + bara kanalı Z1); geri uyum (alan yoksa kablo); yangın kuralı bulguları;
  kural motoru; arayüz duman testi (pencereleri açmak projeyi değiştirmez).

## Sınırlar

- Hesaplar tasarım yardımıdır; IEC 61439 tasarım doğrulaması, deney raporu ya da itfaiye onayının yerini tutmaz.
- Rijit iletkenler içindir; esnek iletkenler (IEC 60865-1 madde 5.5, gergi kuvvetleri) yoktur.
- Vσ / VF program hesabıdır (SDOF, sönüm varsayılan 0, süre Tk ile sınırlı). Rezonans bölgesinde (fc/f ≈ 1 ya da 2) sonuç en büyük
  değerlerle sınırlanır ve uyarı verilir. Alt iletkenlerin bağlantı parçalarıyla bileşik eğilmesi (standarttaki ara değerler) yalnız
  "bağımsız" ve "tam rijit" uçlarıyla temsil edilir; ara değer elle Z/β ile verilmelidir.
- Pano cetvelindeki besleme satırı ve üst panonun "→" satırı bara kanalının R′20 / X′ değerleriyle hesaplanır (kablo kesiti kullanılmaz).
- Pano cetvelinin kısa devre zinciri (Ik3 ve buna bağlı BARAKUVVET ip'si, kesici denetimleri) pano
  beslemesi bara kanalıysa kablo bağıntısı yerine tipin R′20 / X′ değerlerini kullanır; faz-PE döngüsü (Ze) de
  c = 1,2·(R′20 + R′pe)·L + j·2·X′·L ile bara kanalından alınır. Besleme satırındaki eski kablo kesiti (S) sonucu etkilemez. Ağ kısa
  devresi (KISADEVRE) ile aynı Ik3 elde edilir (test). BOYUTLANDIR bara kanalını yalnız denetler, kablo kesiti yazmaz (anma akımı, Icw²·tcw,
  R′20 / X′); KAYIPRAPOR kaybı R′20 ile bulur.
- Yangın bölgesinde Ikmin azalması (koruma cihazının açma koşulu) ayrıca hesaplanmaz; iki parçalı direnç çarpanı `fireZoneDrop().factor`
  ile raporlanır.
