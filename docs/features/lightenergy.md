# Aydınlatma enerjisi: LPD, LENI (EN 15193-1 basit yöntem) ve elektrik bağı

Dalga 2d, birim L11. Aydınlatma hesabının enerji tarafını ve elektrik tasarımıyla bağını kurar:

- **LPD (aydınlatma güç yoğunluğu):** her FOTOMETRİ sonucu için W/m² ve W/(m²·100 lx),
- **LENI:** EN 15193-1:2017 basit yöntemiyle bölge ve bina yıllık aydınlatma enerjisi,
- **Sahne / kontrol grubu bağı:** SAHNE çalışmalarından bölge, kontrol grubu başına anma gücü ve sahne kullanım programı,
- **Elektrik bağı:** armatür gücünden devre bağlı yükü (GUC özniteliği), LED sürücü ani akımına göre MCB başına sürücü sayısı ve kural bulguları.

<!-- geliştirici -->Saf mantık `src/light/energy.js`, arayüz `src/ext/lightenergy.js`, varsayılanlar `src/rules/en15193-defaults.json` ve `src/rules/lpd-limits.json`.<!-- /geliştirici --> Testler: `tests/lightenergy.test.js`, `tests/lightenergy-ext.test.js`.

> **Uyarı.** Standart metinleri telifli olduğu için aktarılmamıştır. Bağıntılar yaygın yayımlanmış özetlerden yeniden türetilmiştir. Madde numaraları ve sayısal varsayılanlar **doğrulanmalıdır**. JSON tablolarında her bölümde `kullanici_dogruladi: false` bulunur. VoltCAD hiçbir LPD sınır değeri dağıtmaz. Üretici sürücü verisi kullanıcı tarafından girilir. Örnek sürücü ve örnek darbe tablosu **kurgusaldır**.

## Komutlar

| Komut | Takma adlar | İş |
|---|---|---|
| `LENI` | `AYDENERJI`, `AYDINLATMAENERJISI`, `LIGHTENERGY` | Bölgeler, armatür tipi güçleri ve sürücüleri, LED sürücü kütüphanesi, ani akım ayarları ve JSON tablolarının bulunduğu diyaloğu açar. "LENI hesapla" düğmesi sonucu gösterir. |
| `AYDGUCYAZ` | `ARMATURGUCYAZ`, `ARMATÜRGÜÇYAZ`, `LUMPOWERWRITE` | Armatür gücünü aydınlatma sembollerinin `GUC` özniteliğine yazar. Seçim varsa yalnız seçimdekilere, yoksa tüm çizime uygulanır. Cetvelde çizimle aynı olan devre gücü de aynı adımda güncellenir; elle yazılmış güç değişmez. Tek geri alma adımıdır. |
| `SURUCUDENETIM` | `SÜRÜCÜDENETİM`, `ANIAKIM`, `INRUSHCHECK` | Aydınlatma devrelerinin bağlı yükünü ve sürücü ani akımını tablo olarak gösterir. Bulgular MESAJLAR paletinde `aydinlatma-enerji` paketinde de listelenir. |
| `LPD` | `GUCYOGUNLUGU`, `GÜÇYOĞUNLUĞU`, `LPDLIST` | Kaydedilmiş FOTOMETRİ sonuçlarının LPD listesini açar. |

Menü: Elektrik → Aydınlatma → "Aydınlatma enerjisi — LENI / LPD / sürücü ani akımı…" (şeritte Aydınlatma → Enerji ve rapor).

## Veriler ve saklama

Proje verisi `.vcad` dosyasında saklanır:

```
{ v: 1,
  zones: [Bölge],                 // LENI bölgeleri
  typeP: {tipId: W},              // armatür tipi gücü (kullanıcı); yoksa fotometri dosyasındaki giriş gücü
  typeDrv: {tipId: {d: sürücüId, n: armatür başına sürücü}},
  drivers: [Sürücü],              // kullanıcı sürücü kütüphanesi
  inrush: {pulse, pulseUser, warn, U, lambda, simultaneous},
  defaultsUser: null | {…},       // EN 15193 kullanıcı tablosu (gömülü tablonun üstüne birleştirilir)
  lpdUser: null | {…}, lpdProfile: '',   // LPD sınır tablosu ve seçili profil
  results: [LPD sonucu], tol: 0.05 }
```

<!-- geliştirici -->
- **Bölge:** `{id, name, A [m²], Pn [W], profile (bina tipi), tD?, tN? [h/a], control (FOC seçeneği), FA?, FO?, daylight (FD,C seçeneği), FDS?, AD? [m²], FD?, fc ('yok'|'yaklasik'|'dogrusal'|'elle'), MF?, FC?, parasitic ('yok'|'guc'|'varsayilan'), Ppc?, Pem? [W], te? [h], study?, groups?: [{id, name, P, n}], schedule?: [{scene, h}]}`.
<!-- /geliştirici -->
<!-- geliştirici -->
- **Sürücü:** `{id, name, Ipeak [A], tw [µs], P [W], Iin? [A], standby? [W], maxPerMcb?: {"B16": n, "C10": n}}`. Üretici "MCB başına en çok sürücü" tablosu varsa tahmin yerine o kullanılır.
<!-- /geliştirici -->
- **Armatürdeki sürücü:** `SURUCU` özniteliği (`"ID"` ya da `"ID*2"`; `"ID×2"` ve iki yanı boşluklu `"ID x 2"` da kabul edilir). Boşluksuz `x` çarpan sayılmaz, bu yüzden `"LCA-1X36"` gibi kimlikler bölünmez. Kimlikler yerel ayardan bağımsız büyük harfe çevrilir ve `İ` düz `I` sayılır (JSON'daki `drv-i1` ile öznitelikteki `DRV-I1` eşleşir). Tipe atanmış sürücüden önce gelir. Öznitelik olduğu için DWG/DXF ile taşınır.
- **Armatür gücü** `GUC` özniteliğine yazılır (DWG/DXF ile taşınır). Dizi eklemesinde GUC = toplam / (satır × sütun) olarak yazılır. <!-- geliştirici -->Bu, `electrical.js` `collectCircuits` çarpanıyla tutarlıdır.<!-- /geliştirici -->

Armatür tipi, FOTOMETRİ ile aynı kurallarla çözülür: ARMATURTIPI, `ARMATUR_TIPI` özniteliği, blok eşlemesi, varsayılan tip. Armatürün devresi bağlantı grafiğinden (`netgraph.js`) alınır, yoksa PANO / DEVRE özniteliklerinden okunur. Bu, SAHNE kontrol gruplarıyla aynı kuraldır.

## Bağıntılar

### LPD

- LPD = ΣP / A [W/m²]
- Normalize LPD = ΣP / (A · Ē / 100) [W/(m²·100 lx)]

ΣP, sonuçtaki armatürlerin tip güçleri toplamıdır. A, hesap alanıdır. Ē, hesap ızgarasının ortalama aydınlık düzeyidir (FOTOMETRİ'de yalnız doğrudan bileşen, gerçek Ē'nin altında kalır). Sonuç, FOTOMETRİ "Hesapla" sırasında <!-- geliştirici -->`registerLightResultHook` ile <!-- /geliştirici -->alınır ve proje verisine kaydedilir; bildirimde gösterilir.

Sınırlar `lpd-limits.json` → `profiller` (`lpd_max`, `lpdn_max`) içindedir. Gömülü tablo **boştur**. `ornek` bölümü yalnız biçimi gösterir: değerleri kurgusaldır ve denetimde **hiç kullanılmaz**. Kullanıcı, doğruladığı değerleri LENI diyaloğunda "LPD sınır tablosu yükle" ile yükler ve profil seçer.

### LENI — EN 15193-1:2017 basit yöntem (madde numaraları doğrulanmalı)

- W_L = Σ Pn · FC · FO · (tD · FD + tN) / 1000 [kWh/a]
- W_P = Σ { Ppc · [ty − (tD + tN)] + Pem · te } / 1000 [kWh/a]
- LENI = (W_L + W_P) / A [kWh/(m²·a)]; bina LENI = ΣW / ΣA

Kabul testi: FD = FO = FC = 1 ise W_L = Pn · (tD + tN) / 1000 (`tests/lightenergy.test.js`).

**Faktörler** (değerler `en15193-defaults.json` içinde, hepsi doğrulanmalı):

- **tD, tN:** bina tipine göre yıllık gündüz ve gece kullanım saatleri (EN 15193:2007 Ek F'nin yaygın yayımlanmış değerleri). Bölgede elle de girilebilir.
- **FO (doluluk):** kontrol seçeneğinin FOC değerinden hesaplanır. FA (yokluk faktörü) verilirse parçalı bağıntı kullanılır:
  - 0 ≤ FA < 0,2 → FO = 1 − (1 − FOC)·FA/0,2
  - 0,2 ≤ FA < 0,9 → FO = FOC + 0,2 − FA
  - 0,9 ≤ FA ≤ 1 → FO = (7 − 10·FOC)·(FA − 1)

  Bağıntı uç noktalarda süreklidir (testle sabitlenmiştir). FA yoksa FO = FOC alınır (basitleştirme). FO bölgede doğrudan da girilebilir.
- **FD (gün ışığı):** basit yaklaşımda FD = 1 − FD,S · FD,C · (A_D / A). FD,S bölgede kullanıcı tarafından girilir. A_D girilmemişse gün ışığı tasarrufu sayılmaz (güvenli taraf; uyarı yazılır). FD,C kontrol tipine göre **örnek** değerdir. FD doğrudan da girilebilir. Ayrıntılı FD yöntemi (pencere, DF sınıfı, enlem) yoktur; FD elle girilir.
- **FC (sabit aydınlık düzeyi kontrolü):** kontrol yoksa 1. Seçenekler:
  - yaklaşık: FC ≈ (1 + MF)/2,
  - doğrusal: FC = MF·ln(1/MF)/(1 − MF) (`maintenance.js fcLinear`; MF bakım çevriminde doğrusal düşer kabulü),
  - elle: örneğin BAKIM yardımcısının integral FC'si.
- **Parazitik:**
  - "güç" seçeneği: Ppc (kontrol bekleme gücü), Pem (acil şarj gücü) ve te (şarj süresi, varsayılan 8760 h).
  - "varsayılan" seçeneği: alan başına yıllık enerji (acil 1 + kontrol 5 kWh/(m²·a); EN 15193:2007 özetlerinden, doğrulanmalı).

### Sahne / kontrol grubu kullanım programı (`src/light/scenes.js` bağı)

"SAHNE çalışmalarından bölge üret", her SAHNE çalışmasını bir bölgeye çevirir:

- A = hesap alanı,
- Pn = alandaki armatürlerin tip güçleri toplamı,
- kontrol grubu başına anma gücü P_g. Grup, elle verilen gruptur; yoksa devredir.

Bölgeye sahne programı ("Sahne adı=saat; …") girilirse LENI basit yöntem yerine şöyle hesaplanır:

- W_L = FC · Σ_s h_s · Σ_g P_g · p(k_s,g) / 1000
- p(k) = p0 + (1 − p0)·k (k > 0), p(0) = 0

k_s,g, sahnedeki grup karartma düzeyidir (ışık akısı oranı). p0, sürücünün akıdan bağımsız güç payıdır. Varsayılan 0,1 bir proje kabulüdür; ürün verisinden girilmelidir. Kapalı saatler parazitik bekleme süresine girer: ty − Σh. Programlı bölgede FO ve FD uygulanmaz, çünkü program doluluğu ve gün ışığını zaten temsil eder. Bağlı SAHNE çalışması silinirse basit yönteme düşülür ve uyarı verilir. Çalışmanın armatürleri bölge kaydından sonra değişmişse sonuç ve rapor, eski güçle hesaplandığını uyarı olarak yazar.

### Elektrik bağı: devre bağlı yükü

- Armatür başına güç şu sırayla alınır: tip gücü (kullanıcı) → fotometri dosyasındaki giriş gücü (EULUMDAT lamba seti / IES giriş gücü) → bilinmiyor.
- Devre başına Σ armatür gücü ile Σ GUC öznitelikleri karşılaştırılır.
  - GUC boşsa `AYD.GUCYOK` (uyarı) verilir.
  - Fark toleransı (varsayılan %5) aşarsa `AYD.GUC` (uyarı) verilir.
  - Düzeltme komutu `AYDGUCYAZ`'dır: sembol gücünü (GUC) ve cetvelde çizimle aynı olan devre gücünü tek geri alma adımında yazar. Cetvelde elle yazılmış güç değişmez, devrenin adı bildirilir.
- **Armatür değişince:** tipi açıkça atanmış armatürün (ARMATURTIPI, öznitelik ya da sembol → tip eşlemesi) gücü sembolündeki güçten farklıysa PANO devreyi iki güçle birlikte yazar
  ("armatürlerin gücü 40 W, sembollerde 72 W") ve genel sonuç "kontrol edilemedi" olur. **Armatür gücüyle güncelle** düğmesi PANO'da o panonun, MESAJLAR'da seçili bulgunun devresini günceller. PANO, `AYD.GUC` ile aynı toleransı (varsayılan %5) kullanır: devrenin toplam farkı bunu aşmıyorsa bildirilmez; GUC boşsa hep bildirilir.
  Projenin varsayılan fotometri tipi bu karşılaştırmaya girmez. Fotometri dosyası olmayan armatürde yeni güç bilinmez; BLOCKREPLACE bu durumda eski gücün korunduğunu bildirir.

### Elektrik bağı: LED sürücü ani akımı → MCB başına sürücü

- MCB anlık (manyetik) açma aralığı: B 3–5, C 5–10, D 10–20 × In (IEC 60898-1; tablo numarası doğrulanmalı). Temkinli kabul, alt sınırdır (m_min).
- Ani akım açma eşiği (tepe değer): Î_açma = √2 · m_min · In · k(tw).
- k(tw), kısa darbede açma eşiğinin yükselmesini anlatan darbe süresi düzeltmesidir.
  - Varsayılan **k = 1** (temkinli; hiçbir tolerans verilmez).
  - Kullanıcı kendi üretici ya da ölçüm verisinden "µs=k; …" tablosu girebilir.
  - Örnek tablo (`SAMPLE_PULSE_TABLE`) kurgusaldır ve kendiliğinden kullanılmaz.
- Devre değerlendirmesi:
  - Aynı devredeki sürücüler aynı anda anahtarlanır (en kötü durum) ve tepe akımlar toplanır: ΣÎ = Σ n_i · Ipeak_i (× eş zamanlılık çarpanı).
  - Darbe süresi olarak en uzun darbe alınır (en küçük k).
  - Oran = ΣÎ / Î_açma.
  - Tek tip sürücülü devrede en çok sürücü sayısı n_max = ⌊Î_açma / Ipeak⌋ olur.
  - Üretici "MCB başına en çok sürücü" tablosu (ör. `{"B16": 20}`) varsa tahmin yerine o kullanılır. Karışık devrede kullanım oranları toplanır.
  - Sürekli akım da denetlenir: Σ Iin ≤ In, Iin = P / (U · λ). Varsayılanlar U = 230 V, λ = 0,95.
- MCB eğrisi ve anma akımı pano cetvelinden okunur.

Bulgular (`aydinlatma-enerji` kural paketi, kapsam `project`):

| Kod | Şiddet | Ne zaman |
|---|---|---|
| `AYD.ANIAKIM` | uyarı (temkinli tahmin) / **hata** (üretici tablosu ya da kullanıcı darbe tablosu) | ΣÎ > Î_açma ya da n > n_max (üretici) |
| `AYD.ANIAKIMSINIR` | uyarı | oran > uyarı eşiği (varsayılan 0,9) |
| `AYD.SUREKLI` | uyarı | Σ Iin > In |
| `AYD.MCB` | kontrol edilemedi | devrede sürücü var, MCB bilinmiyor ya da sürücü verisi bu MCB için yetersiz |
| `AYD.SURUCUTANIMSIZ` | uyarı | kütüphanede olmayan sürücü kimliği |
| `AYD.SURUCUVERI` | bilgi | bazı armatürlerin sürücü verisi yok (kısmi değerlendirme) |
| `AYD.GUCYOK` / `AYD.GUC` | uyarı | GUC boş / armatür gücüyle uyuşmuyor (düzeltme: `AYDGUCYAZ`) |
| `AYD.GUCBILINMIYOR` | bilgi | armatür gücü bilinmiyor |
| `AYD.DEVRESIZ` | bilgi | devresiz armatür |
| `AYD.LPD` | uyarı | seçili kullanıcı LPD profili aşıldı |

FOTOMETRİ tipi de sürücü de tanımlı değilse elektrik bağı bulgusu üretilmez, çünkü özellik kullanılmıyor sayılır.

## Rapor

Elektrik hesap raporuna "Aydınlatma enerjisi — LENI, LPD ve sürücü ani akımı" bölümü eklenir (`registerReportSection`). Bölümde şunlar bulunur:

- bölge LENI tablosu: yöntem, A, Pn, tD/tN, FO, FD, FC, W_L, W_P, LENI ve toplam,
- LPD tablosu ve sınır profili,
- aydınlatma devreleri tablosu: armatür, P, GUC, MCB, sürücüler, ΣÎ, eşik, oran, durum,
- kabuller.

## Kabuller ve sınırlar

- LENI basit yöntemdir. Saatlik gün ışığı ya da sensör simülasyonu yapılmaz (Dalga 2f). FD yaklaşık ya da elle girilir.
- Pn, armatür tipi anma gücüdür. Sürücü verimi ve karartmada güç eğrisi yalnız p0 doğrusal modeliyle temsil edilir.
- Ani akım denetimi temkinlidir:
  - aynı anda anahtarlama ve anlık açma alt sınırı esas alınır,
  - hat empedansının ani akımı azaltması ve faz açısına bağlı anahtarlama yok sayılır,
  - ani akım sınırlayıcı ya da kademeli anahtarlama modellenmez.

  Kesin değerlendirme için üreticinin "MCB başına sürücü" tablosu girilmelidir.
- Ipeak ve darbe süresinin ölçüm koşulları (ör. darbe yarı yükseklik genişliği, şebeke empedansı) ürün belgesinden doğrulanmalıdır. IEC 61347 / NEMA 410 madde numaraları doğrulanmamıştır.
- LPD'deki Ē yalnız doğrudan bileşendir. Normalize LPD bu yüzden gerçek değerin üstünde kalabilir.
- Doğrulanmamış değerler:
  - EN 15193-1:2017 madde numaraları,
  - EN 15193:2007 Ek F değerleri (tD/tN, FOC, FA bağıntısı, FD,C, parazitik),
  - FC ≈ (1 + MF)/2,
  - IEC 60898-1 tablo numarası,
  - p0.
- FO, FOC, FA, FD ve FD,S 0–1 arasında oran olmalıdır; yüzde yazılırsa (ör. 40) LENI verilmez. A_D bölge alanından büyük olamaz.
- Devrede sürücüsü bilinmeyen armatür varsa ani akım sonucu "kontrol edilemedi" olur; bilinen parça tek başına eşiği aşıyorsa "AŞIM" kalır.
- Okunamayan sahne programı kaydedilmez, eski program korunur.
