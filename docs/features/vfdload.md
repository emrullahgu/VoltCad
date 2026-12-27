# Sürücülü motor (VFD) yük tipi (Dalga 3C vfdload — S19 kalanı)

Ağ modeline (`src/net/model.js`) birinci sınıf bir **`vfd` yük tipi** ekler. Frekans çevirici (VFD) ile beslenen devre artık
üç hesapta tutarlı davranır:

- **Yük akışı** (`src/net/loadflow.js`, YUKAKISI): şebeke tarafı reaktif güç sürücünün **giriş** güç katsayısından hesaplanır.
- **Motor kalkışı**<!-- geliştirici --> (`src/net/motorstart.js`, MOTORKALKIS; dinamik kalkış `src/net/motordyn.js` da aynı listeyi kullanır)<!-- /geliştirici -->:
  kalkış yöntemi model yük tipinden okunur; VFD yükünde statik kalkış çökmesi **VFD yöntemiyle (≈ k·In)** hesaplanır,
  DOL kilitli rotor akımı kullanılmaz.
- **Harmonik akış** (`src/net/harmflow.js`, HARMONIKAG): spektrumu atanmamış VFD yükü, yük satırındaki ya da varsayılan
  **ideal 6 darbeli (TEORİ)** spektrumla (tek fazlı VFD'de **ideal tek fazlı köprü**, 3. harmonik dahil) harmonik kaynağı olur.

<!-- geliştirici -->Kaynak: Dalga 3 planı §2.2 (vfdload), SIMARIS/EPLAN araştırma belgesi §5.3 S19 (S14 — bara kompanzasyonu, şönt kondansatör,
rezonans h ≈ √(Sk/Qc), detuned p% — Dalga 2'de yapıldı, plan §0; burada yeniden yazılmadı). `src/catalog.js` kullanılmaz:
değerler yük (pano cetveli) satırındadır.<!-- /geliştirici -->

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/net/model.js` | `// ---- d3c/vfdload ----` bloğu: `LOAD_CLASSES`, `VFD_DEFAULTS`, `vfdOfRow`, `isVfdLoad`, `vfdLoads`; yük düğümünde `loadClass` ve `vfd` alanları, `vfdStartConflict` bulgusu |
| `src/net/loadflow.js` | `buildLfNetwork`: VFD yükünde Q = P·tan(acos PF_giriş); `meta.vfd` (yalnız VFD yükünde) |
| `src/net/harmflow.js` | `VFD_SPEC_DEFAULT`, `VFD_SPEC_1F`, `singlePhaseBridgeSpectrum`, `vfdSpectrum`; `buildHarmNetwork` yük döngüsünde atanmamış VFD yükü → enjeksiyon (`vfd: true`, `theory`), bulgular `vfdSpectrum`, `vfdSpecMissing` |
| `src/net/motorstart.js` | `motorsOf`: model yük tipi VFD → yöntem `VFD` (satırdaki DOL geçersiz), devre türü "motor" olmasa da etüde girer; `motorData`: VFD'de cos φ = satır `pfIn` (yoksa ayar `vfdCos`); devre türü "motor" olmayan VFD yükünde η = 1 |
| `src/net/vfdload.js` | Saf mantık: VFD aday listesi (`vfdRows`), aç / kapat (`setVfd`), alan yazımı (`setVfdField`), etkin kalkış yöntemi (`startMethodOf`, `setStartMethod`), özet, CSV |
| `src/ext/vfdload.js` | SURUCUYUK sekmesi, CSV, LISP |
| `src/ext/motorstart.js` | Motor tablosu VFD yüklerini de listeler; yöntem seçimi ve k·In hücresi **etkin** yöntemden (`startMethodOf`) gösterilir, DOL seçimi `loadType 'vfd'`yi de kaldırır (`setStartMethod`) |
| `tests/vfdload.test.js` | Yük tipi, yük akışı, motor kalkışı, harmonik kaynak, eski proje eşdeğerliği, liste / CSV |
| `tests/vfdload-fix.test.js` | Gözden geçirme düzeltmeleri: etkin kalkış yöntemi, tek fazlı VFD spektrumu, motor olmayan VFD yükünde güç tabanı |

## Komutlar

| Komut | Diğer adlar | İşlev |
|---|---|---|
| `SURUCUYUK` | `SÜRÜCÜYÜK`, `VFDYUK`, `VFDYÜK`, `VFDLOAD` | Sağ panelde "VFD yükleri" sekmesini açar: motor / sürücülü devreler, VFD aç-kapat, giriş cos φ, spektrum, öneriler |
| `SURUCUYUKCSV` | `SÜRÜCÜYÜKCSV`, `VFDLOADCSV` | VFD listesini CSV (noktalı virgül, ondalık virgül, BOM) olarak kaydeder |

Hesap → Motor ve sürücü menüsünde (şeritte aynı adlı panelde) "Sürücülü motor (VFD) yükleri", Hesap → Sonuç listeleri (CSV / XLSX)
menüsünde ve üst çubuktaki "Dışa aktar ▾" düğmesinde "VFD yük listesi (CSV)…" vardır.
LISP: `(vc:vfd-loads)` VFD yük anahtarlarını (`"ADP/1"` …), `(vc:vfd-kw)` toplam VFD gücünü [kW] döndürür.
Sekmedeki "Motor kalkışı" ve "Harmonik ağ" düğmeleri MOTORKALKIS ve HARMONIKAG'ı açar.

## Model

Yük düğümü (`kind: 'load'`) iki yeni alan taşır:

- `loadClass`: `'vfd'` ya da `''` (pano devre türünden — aydınlatma / motor / priz / diğer — bağımsız ek sınıf),
- `vfd`: `null` ya da `{from, pfIn, pfInSet, spec, specSet}`.

**Kendiliğinden atama** (yeni bir "tip" alanı gerekmez; `vfdOfRow`):

1. satırın kalkış yöntemi `start === 'VFD'` (MOTORKALKIS yöntemi) → `from: 'start'`, ya da
2. koruma yük türü **açıkça** `loadType === 'vfd'`<!-- geliştirici --> (`src/net/protection.js` LOAD_TYPES; KAK tipi B/F seçimi)<!-- /geliştirici --> ve kalkış
   yöntemi boş / DOL → `from: 'loadType'`.

Açıklamadan kestirim (`loadTypeOf` metin sezgisi: "frekans", "inverter", "sürücü"…) **kullanılmaz**; yalnız SURUCUYUK
sekmesinde öneri olarak gösterilir. `loadType: 'vfd'` ile YD / AT / SS çelişkisinde yük VFD sayılmaz ve model bilgi
bulgusu `vfdStartConflict` verir (ör. yumuşak yol verici yük türü yanlış seçilmiş olabilir).

**Satır alanları** (pano cetveli; .vcad "panels" ile kalıcı, DXF'e yazılmaz):

| Alan | Anlam | Varsayılan |
|---|---|---|
| `start` | Kalkış yöntemi (`'VFD'` → VFD yükü) | — |
| `loadType` | Koruma yük türü (`'vfd'` → VFD yükü, kalkış boş / DOL iken) | — |
| `pfIn` | Sürücü giriş (şebeke tarafı) temel bileşen güç katsayısı, 0 < x ≤ 1 | `VFD_DEFAULTS.pfIn` = 0,95 |
| `vfdSpec` | Harmonik spektrum anahtarı: `6p`, `12p`, HARMONIKAG kullanıcı spektrumu kimliği ya da `none` | 3F: `6p`; 1F: ideal tek fazlı köprü (`1p`, yalnız varsayılan) |
| `vfdK` | (MOTORKALKIS'ten) kalkış akımı k·In | ayar `vfdK` = 1 |

Varsayılanlar **ürün kabulüdür** (diyot doğrultuculu, DC şoklu 6 darbeli sürücü için tipik mertebe), standart değeri
değildir; üretici verisi esastır.

## Formüller

**Yük akışı** (dengeli eşdeğer, faz bazında çözücü değişmedi):

    P = P_elektriksel (devre türü motor ise Pn/η, diğer türlerde girilen P<!-- geliştirici --> — panel.js electricalP, değişmedi<!-- /geliştirici -->)
    Q = P · tan(acos PF_giriş)

Sürücünün şebekeden çektiği temel bileşen akımı, DC ara devre nedeniyle motorun cos φ'sinden büyük ölçüde bağımsızdır;
bu yüzden motor cos φ'si yerine `pfIn` kullanılır. `meta.cos` motor cos φ'si olarak kalır (motor kalkış verisi için).
Harmonik akımların gerçek güç katsayısına (distorsiyon katsayısı) etkisi yük akışında modellenmez.

**Motor kalkışı** (yöntem, <!-- geliştirici -->`motorstart.js` başlığındaki VFD tanımı; <!-- /geliştirici -->IEEE 3002.7-2018 yöntem kılavuzu):

    S_kalkış = k · S_giriş,   S_giriş = Pn/(η·cos φn),   I_kalkış = k · In      (sabit akım modeli)
    devre türü "motor" değilse η = 1 (S_giriş = P/cos φ): P o satırda elektriksel giriş gücüdür; yük akışıyla aynı güç tabanı
    cos φ_kalkış = pfIn (satır) ya da vfdCos (ayar, 0,95)

Kilitli rotor akımı (kst·In) VFD yükünde kullanılmaz. Kalkış momenti VFD'de hesaplanmaz (sürücü momenti denetler).

**Harmonik kaynak** (akım enjeksiyonu<!-- geliştirici -->, `harmflow.js` başlığı<!-- /geliştirici -->):

    |Ih| = I1 · (Ih/I1)[%]/100,   I1 = |S|/(√3·Un),   S = P + jQ (yukarıdaki Q ile)
    ideal p darbeli spektrum (teori): h = k·p ± 1,  Ih/I1 = 1/h
    ideal tek fazlı köprü (teori, 1F VFD varsayılanı): h = 3, 5, 7, 9 … (tüm tek h),  Ih/I1 = 1/h

İdeal spektrum, sonsuz endüktanslı DC tarafı ve anlık komütasyon kabulüyle türetilen kuramsal üst sınırdır; gerçek
sürücülerde (DC / AC şok, komütasyon açısı) 5. ve 7. harmonikler farklıdır. Enjeksiyon `theory: true` ve spektrum adında
"(teori)" etiketiyle işaretlenir. Tek fazlı köprü spektrumu, sonsuz endüktanslı DC tarafında şebeke akımının kare
dalga olmasından (Fourier açılımı: yalnız tek harmonikler, 1/h) türetilmiştir; 6 darbeli spektrumdan farkı 3. / 9. …
harmoniklerdir. Kapasitif DC ara devreli gerçek tek fazlı sürücüde 3. harmonik bundan da büyüktür (çoğunlukla Ih/I1 > %50);
bu varsayılan alt kestirimdir, ölçüm / üretici spektrumu girilmelidir; çalışma bilgi bulgusu `vfdSpectrum` verir. Toplama yasası, sınırlar ve emisyon
tahsisi değişmedi (IEEE 519-2022 5.1–5.2 Tablo 1–2; IEC TR 61000-3-6:2008).

**Öncelik** (harmonik ağda yük spektrumu):

1. devre ataması (`settings.loads[yükId].spec`, `none` dahil),
2. dış profil (HARMONIK `getHarmonics`),
3. devre türü ataması (`settings.byKind[tür]`, `none` dahil),
4. **VFD yükü**: satır `vfdSpec` → tanımsızsa yerleşik varsayılan: 3F yükte `6p`, tek fazlı (L1/L2/L3, faz atanmamış → L1) yükte
   ideal tek fazlı köprü `1p` (uyarı `vfdSpecMissing` yalnız tanımsız anahtar girilmişse); `vfdSpec = 'none'` → kaynak değil.

Mevcut kompanzasyon / rezonans uyarıları (YUKAKISI kademeleri, h_r ≈ √(Sk/Qc), detuned p%) değişmeden çalışır; VFD
kaynakları bu rezonans denetimine kendiliğinden katılır.

## Geriye uyumluluk

- VFD tetikleyicisi olmayan satırlar (eski projeler) için yük akışı, motor kalkışı ve harmonik sonuçları **aynıdır**:
  `pfIn` / `vfdSpec` alanları VFD değilken etkisizdir; açıklamaya göre kestirim yapılmaz (`tests/vfdload.test.js`).
- Eski projede `start: 'VFD'` olan motor zaten VFD yöntemiyle kalkıyordu; artık ayrıca yük akışında giriş cos φ (0,95)
  kullanılır ve harmonik ağda (atama yoksa) 6 darbeli kaynak olur — birimin amacı budur.
- VFD olmayan yükün `meta`sına yeni anahtar eklenmez; enjeksiyon kaydına `vfd` / `theory` yalnız VFD varsayılanında eklenir.

## Sınırlar

- Sürücü verimi ve DC ara devre kayıpları ihmal. P = elektriksel güç: devre türü "motor" ise Pn/η<!-- geliştirici --> (panel.js electricalP)<!-- /geliştirici -->,
  diğer türlerde (ör. `diger` + VFD) girilen P doğrudan elektriksel giriş gücüdür; motor kalkışı da bu satırlarda η = 1 alır
  (yük akışı ve kalkış tabanı aynı güç). Motor mil gücü girilecekse devre türü "Motor" seçilmelidir.
- Aktif ön uçlu (AFE) sürücü için `vfdSpec` kullanıcı spektrumu (HARMONIKAG) ya da `none` seçilmelidir; ayrı model yok.
- Faz bazında (dengesiz) harmonik ve sürücü giriş akımının gerilime bağımlılığı modellenmez.
- Tek fazlı VFD (ör. küçük pompa) aynı dengeli eşdeğerle (1F yük üç faza eşit dağıtılmış) alınır. Varsayılan spektrumu
  3. harmoniği içerir, ancak 3'ün katlarının nötrde toplanması dengeli ağda HARMONIKAG'ın "3'ün katı harmonikler" ayarına
  bağlıdır (varsayılan sıfır bileşen yolu); nötr akımı için dengesiz (faz bazında) harmonik etüt yoktur.
- Yük türü / kalkış yöntemi seçimi pano cetvelinde, SURUCUYUK sekmesinde ya da MOTORKALKIS motor tablosunda yapılır
  (tablo etkin yöntemi gösterir; `loadType 'vfd'` satırında DOL seçmek yük türünü de kaldırır, YD / AT / SS seçmek
  `vfdStartConflict` bilgi bulgusuyla VFD'yi kapatır); çizim nesnesi üretilmez.

## Standart başvuruları (yalnız numara)

IEC 61800-3 (ayarlı hızlı sürücüler — EMC, bilgi), IEEE 519-2022 (harmonik sınırları), IEC TR 61000-3-6:2008 (planlama,
toplama yasası), IEEE 3002.7-2018 (motor kalkışı etüdü yöntemi), IEC 60364-5-53 / IEC 62423 (KAK tipi B/F — koruma modülü).
Standart metni kopyalanmamıştır; sayısal varsayılanlar ürün kabulüdür.
