# Statik motor kalkışı ve sıralı kalkış (Dalga 2e-5)

Ağ modeli (`src/net/model.js`) ve seçilen işletme modu üzerinde **statik motor kalkışı** etüdü yapar: kalkan motor kilitli
rotor empedansıyla yük akışına (`src/net/loadflow.js`) eklenir, ağ yeniden çözülür ve motor ucunda, her barada ve diğer
yüklerde **gerilim çökmesi** raporlanır. Jeneratör beslemeli durumda jeneratör geçici reaktansı x′d ile modellenir.
Sıralı kalkış senaryosunda motorlar zaman adımlarıyla devreye girer; önceki adımlarda kalkışı biten motorlar çalışan yük olur.

Kaynak: "Diğer araçlar" araştırma belgesi §2.2.5 ve §8.1 satır 2e-5; SIMARIS/EPLAN araştırma belgesi §2 S19 (yük alanları
`{start, kst, tst, cos φst, η}` bu birime öne çekildi).

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/net/motorstart.js` | Saf mantık: ayarlar, motor verisi (`motorData`), kod harfi, kalkış yükü, jeneratör geçici modeli, tek adım çözümü (`solveStartStep`), ağ modelinde etüt (`runMotorStart`), yaklaşık formüller, CSV |
| `src/ext/motorstart.js` | MOTORKALKIS sekmesi, CSV, elektrik raporu bölümü, kural paketi `motorstart`, sağlayıcı, LISP |
| `src/ext-api.js` | `// ---- d2v/motorstart ----` bloğu: `registerMotorStartProvider`, `motorStartResult` |
| `tests/motorstart.test.js` | Elle hesaplar (kapalı biçim), yöntemler, kod harfi, jeneratör, ağ modeli, sıralı kalkış, moment |
| `tests/motorstart-ext.test.js` | Komutlar, sekme, kalıcılık, CSV, rapor, kural bulguları, sağlayıcı, LISP |

## Komutlar

| Komut | Diğer adlar | İşlev |
|---|---|---|
| `MOTORKALKIS` | `MOTORKALKIŞ`, `MOTORKALKISI`, `MOTORKALKIŞI`, `MOTORSTART` | Sağ paneldeki "Motor kalkışı" sekmesini açar ve hesaplar (etüt ayarlarını projede oluşturur) |
| `MOTORKALKISCSV` | `MOTORKALKIŞCSV`, `MOTORSTARTCSV` | Sonuçları CSV (noktalı virgül, ondalık virgül) olarak kaydeder |

`Hesap → Motor ve sürücü` menüsünde "Motor kalkışı (gerilim çökmesi, sıralı kalkış)" öğesi vardır. "Motor kalkışı
sonuçları (CSV)…" `Hesap → Sonuç listeleri (CSV / XLSX)` menüsünde ve üst çubuktaki **Dışa aktar ▾** düğmesindedir. LISP: `(vc:motorstart-dip "ADP/1")` motorun tek başına kalkışında uçtaki çökmeyi [%],
`(vc:motorstart-worst)` tüm durumlardaki en büyük bara çökmesini [%] döndürür.

### Sekme

- **Ayarlar**: işletme modu (boş: yük akışının modu; jeneratör beslemeli kalkış için jeneratörün devrede olduğu modu seçin),
  eşikler (motor ucu çökme / en düşük gerilim, diğer bara ve yükler çökme / en düşük gerilim), girilmemiş veriler için
  varsayılan cos φst, oto-trafo kademesi a, yumuşak yol verici k·In, frekans çevirici k·In, kalkış süresi, jeneratör x′d.
  "Her motoru tek tek kaldır" (diğer motorlar çalışıyor) ve "Elektrik hesap raporuna ekle" seçenekleri.
- **Jeneratörler**: kaynak başına x′d [%] ve R/x′d.
- **Motorlar**: pano cetvelindeki motor devreleri (devre türü "Motor"). Alanlar doğrudan devre satırına yazılır.
- **Sıralı kalkış**: adımlar (t [s] ve o anda kalkan motorlar), "adımlarda olmayan motorlar kapalı" seçeneği.
- **Sonuç**: her durum için kalkan motor(lar), motor ucundaki çökme ve gerilim, yaklaşık formül, en kötü bara, diğer
  yüklerdeki en büyük çökme, kaynak yükü ve sonuç; en kötü durumun bara tablosu; bulgular.

## Veri modeli

### Motor devresi satırı (pano cetveli; S19 alanları)

| Alan | Anlam | Girilmemişse |
|---|---|---|
| `P` | Anma mil gücü Pn [kW] (çizimde ΣGUC varsa o) | — |
| `eta`, `cos` | Anma verimi ve güç katsayısı | η = 0,85 (`panel.js ETA_DEFAULT`), cos φ = 0,85 (kabul bulgusunda belirtilir; yük akışının 0,9 varsayılanı motor verisine taşınmaz) |
| `kst` | Kilitli rotor akım oranı I_LR/In | aşağıdaki sıra |
| `slr` | Kilitli rotor görünür gücü oranı S_LR/Pn [kVA/kW] | — |
| `kstCode` | Kod harfi (A … V) | — |
| `cosst` | Kalkış güç katsayısı cos φst | ayar (0,3) |
| `start` | Yöntem: `DOL` (boş), `YD`, `AT`, `SS`, `VFD` | DOL |
| `startTap` | Oto-trafo kademesi a (0–1) | ayar (0,65) |
| `startLim` | Yumuşak yol verici akım sınırı k (×In) | ayar (3) |
| `vfdK` | Frekans çevirici hat akımı k (×In) | ayar (1) |
| `tst` | Kalkış süresi [s] (sıralı kalkış) | ayar (5 s) |
| `tlr` | Kilitli rotor momenti oranı T_LR/Tn (moment denetimi için) | denetim yapılmaz |

Kilitli rotor gücü önceliği: `kst` → `slr` → `kstCode` → varsayılan kst = 7 (`panel.js KST_DEFAULT`). Kabul edilen her değer
"kabul" bulgusu (`MS.VERI`, bilgi) olarak listelenir.

### Etüt ayarları (`project.ext.motorstart`)

`{version, mode, dipMotor, uMinMotor, dipOther, uMinOther, cosst, xdp, genRX, atTap, ssLim, vfdK, vfdCos, tst, individual,
sources: {kaynakId: {xdp, rx}}, sequence: {on, unlistedOff, steps: [{t, motors: ["PANO/devre"]}]}, report}` —
`normalizeMsSettings` ile doğrulanır. Proje verisiyle (.vcad "panels" ve tarayıcı proje kaydı) saklanır; DXF'e yazılmaz
(çizim nesnesi üretilmez). Motor alanları pano verisiyle birlikte saklanır.

## Yöntem ve formüller

1. **Giriş görünür gücü** S_giriş = Pn/(η·cos φn). **[Düzeltme, araştırma belgesi]** Çıkış gücüyle (Pn/cos φ) hesap kalkış
   kVA'sını η oranında eksik verir ve çökmeyi iyimser gösterir.
2. **Kilitli rotor gücü** S_LR = kst·S_giriş ya da S_LR = sLR·Pn. Kod harfi motor etiketindeki kVA/hp aralığıdır; aralığın
   **üst sınırı** alınır (güvenli taraf) ve 1 hp = 0,746 kW ile kVA/kW'a çevrilir.
   **[Düzeltme]** Araştırma belgesi bağıntıyı "IEC 60034-12 kod harfi" olarak anar. IEC 60034-12 tasarım N/H motorlar için
   kilitli rotor görünür gücünün **üst sınırını** sLR = S_LR/Pn (kVA/kW) olarak verir; harf tablosu ise etiketlerde yaygın
   kullanılan kVA/hp aralıklarıdır. İkisi de girilebilir (`slr` ya da `kstCode`); tablo yalnız sayısal aralıktır.
3. **Kilitli rotor empedansı** Z_LR = Un²/S_LR, ∠Z_LR = arccos(cos φst). 3F motorda faz başına yıldız eşdeğeri; yük akışında
   "sabit empedans" yükü olarak (S = S_LR, cos φst, Un'de) girilir: I = U·conj(S)/Un².
4. **Yol verme yöntemleri** (hat tarafı eşdeğeri):

   | Yöntem | Hat tarafı model | Kalkış gücü (Un'de) | Moment çarpanı kT |
   |---|---|---|---|
   | DOL | sabit empedans Z_LR | S_LR | 1 |
   | YD (yıldız-üçgen) | sabit empedans 3·Z_LR | S_LR/3 | 1/3 |
   | AT (oto-trafo, a) | sabit empedans Z_LR/a² | a²·S_LR | a² |
   | SS (yumuşak yol verici) | sabit akım k·In (k·In ≤ I_LR) | k·S_giriş | (k·In/I_LR)² |
   | VFD (frekans çevirici) | sabit akım k·In, cos φ ≈ 0,95 | k·S_giriş | hesaplanmaz |

   Yıldız-üçgen geçiş darbesi, oto-trafo kaçak / mıknatıslanma empedansı ve yumuşak yol vericinin harmonikleri modellenmez.
5. **Diğer yükler** yük akışı ayarındaki yük modelindedir (varsayılan sabit güç: gerilim düştükçe akım artar). Kalkan motor
   `fixed` yüktür (bara eşzamanlılık katsayısı ks uygulanmaz); çalışan motorlar normal yüktür.
6. **Jeneratör** (geçici durum, sabit akı bağı kabulü): Z′ = R + j·x′d·Ur²/Sr, E′ = U_önce + Z′·I_önce (faz başına; kalkış
   öncesi kararlı durumda AVR uç gerilimini tutar). Yüksüz, R = 0 ve cos φst → 0 sınırında sonuç `sources.js voltageDip`
   bağıntısıyla özdeştir: d = x′d·s/(1 + x′d·s), s = S_LR/Sr (testte doğrulanır). x′d tanımı IEC 60034-4-1'dedir; değer
   üretici verisidir (girilmemişse %25 kabul + bilgi bulgusu). Şebeke ve trafo kaynakları yük akışındaki empedanslarıyla
   (trafo uk / Pk, şebeke S"kQ) kalır. Evirici kaynaklarda (KGK, FV, depolama) akım sınırı modellenmez (bilgi bulgusu).
7. **Çökme** d% = 100·(U_önce − U_kalkış)/U_önce; motor ucunda 3F için en düşük fazlar arası gerilim, 1F için faz-nötr
   gerilim; barada en düşük faz-nötr gerilim. **Kalkış gerilimi** U% = 100·U_kalkış/Un.
8. **Yaklaşık denetim** (elle hesap biçimi, sekmede "Yaklaşık"): k = (R_th·cos φst + X_th·sin φst)/|Z_kalkış|,
   |Z_kalkış| = U²/S_kalkış, d ≈ k/(1 + k). Z_th kaynak iç empedansı + besleme yolu dal empedanslarıdır (`busSk` ile aynı
   yol). Empedans açıları aynıysa bilinen d ≈ S/(S + Sk) biçimine indirgenir (`approxDip`).
9. **Kalkış momenti** (bilgi): sabit empedanslı yöntemlerde (DOL, YD, AT) Tst/Tn ≈ tLR·kT·(U/Un)². Yumuşak yol vericide hat
   akımı k·In'de tutulduğundan motor gerilim oranı U_m/Un = k·In/I_LR'dir ve Tst/Tn ≈ tLR·(k·In/I_LR)² olur; ayrıca (U/Un)²
   ile çarpılmaz (aksi hâlde moment iki kez düşürülür). tLR girilmişse ve sonuç 1'in altındaysa uyarı (`MS.MOMENT`); yük
   momenti karşılaştırması kullanıcıya aittir.
10. **Yakınsamayan durum**: önce ya da kalkış yük akışı yakınsamazsa son yinelemenin gerilimleri anlamsızdır; o durumun
   gerilim, çökme, akım ve moment değerleri boş (null) bırakılır, en kötü bara / en kötü adım seçimine girmez ve yalnız
   `MS.YAKINSAMA` hatası üretilir.

### Sıralı kalkış

Adımlar t'ye göre sıralanır. t anındaki adımda: o adımın motorları **kalkar**; daha önce başlayıp t < t0 + tst olan motorlar
**hâlâ kalkıştadır** (kalkış empedansıyla); kalkışı bitenler **çalışan yüktür**; sonraki adımların motorları **kapalıdır**
(seçenekle, adımlarda olmayan motorlar da kapalı alınabilir; varsayılan: çalışıyor). Her adımın "önce" durumu, o adımın
motorları kapalıyken çözülür; jeneratör E′ bu durumdan türetilir. Aynı motor birden çok adımdaysa ilk adım kullanılır,
modelde olmayan anahtar adımdan çıkarılır (uyarı).

### Eşikler

Başlangıç değerleri **yaygın uygulamadır, standart değeri değildir** ve kullanıcı tarafından değiştirilir:
motor ucunda çökme ≤ %15 ve U ≥ %80 Un; diğer bara ve yüklerde çökme ≤ %10 ve U ≥ %85 Un. Yöntem için kılavuz
IEEE 3002.7-2018'dir (motor kalkışı etüdü önerilen uygulaması; metin kopyalanmadı).

## Bulgular ve kural paketi

Etüt bulguları `{code, severity, text, ids, source: 'motorstart', mode, key}` şemasındadır; `motorstart` kural paketi
(yalnız proje MOTORKALKIS ile açılmışsa, `project.ext.motorstart` varsa değerlendirilir) bunları Mesajlar sekmesine taşır.
Motor bulguları pano / devre başvurusu, bara bulguları pano başvurusu taşır.

| Kural | Şiddet | Etüt kodları |
|---|---|---|
| `MS.MOTOR` | uyarı | `msMotorDip` (motor ucunda çökme / gerilim eşiği) |
| `MS.DIGER` | uyarı | `msBusDip`, `msLoadDip` (diğer bara ve yükler) |
| `MS.YAKINSAMA` | hata | `msNotConverged` (gerilim çökmesi / veri hatası), `msNoSource` |
| `MS.MOMENT` | uyarı | `msTorque` |
| `MS.VERI` | bilgi | `msAssumed`, `msGenXd`, `msGenData`, `msInverter`, `msSeqUnknown`, `msSeqDup` |

## Rapor, CSV, uzantı noktası

- Elektrik hesap raporu: "Motor kalkışı (statik) ve gerilim çökmesi" bölümü (motor verisi, durum tablosu, bulgular, kaynaklar).
- CSV: motorlar (S_giriş, In, kst ve kaynağı, S_LR, Z_LR, yöntem, hat kalkış gücü / akımı, kabuller), her durum için motor ve
  bara tabloları, bulgular.
- `motorStartResult({mode?, settings?})` (ext-api): sonraki birimler (gerilim dalgalanması / flicker, jeneratör
  boyutlandırma) etüt sonucunu buradan alır.

## Kabuller ve sınırlar

- YUKAKISI'nın sabit kompanzasyon grupları kalkıştan önce ve kalkışta ağdadır (statik ve dinamik etüt). Otomatik kademeler hesaba katılmaz, bulgu olarak yazılır.
- Statik (kararlı hal, temel frekans) etüttür: hızlanma süresi, moment-hız eğrisi, AVR / regülatör tepkisi, kontaktör geçiş
  darbeleri ve asimetrik ilk akım tepesi hesaplanmaz — hızlanma zaman serisi için DINAMIKKALKIS ([motordyn](motordyn.md), Dalga 3B).
- Gerilim dalgalanması / flicker (Pst/Plt) bu birimde yoktur — FLICKER ([motordyn](motordyn.md), Dalga 3B).
- Dengeli kalkış kabulü: 3F motor dengeli üçgen eşdeğeridir; ağdaki dengesiz 1F yükler yük akışında faz bazında kalır.
- Oto-trafo, yumuşak yol verici ve frekans çevirici basitleştirilmiş hat modelleridir; üretici kalkış verisi esastır.
- Örnek ve test verileri **kurgusaldır**; gerçek motor / jeneratör verisi kullanıcı tarafından girilir.
