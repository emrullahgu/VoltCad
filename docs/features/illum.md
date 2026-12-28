# 3B armatür çekirdeği ve çoklu armatür tipi (Dalga 2d — L1)

**Ne yapar:** Aydınlatma hesabının ortak doğrudan bileşen çekirdeğidir. Her armatür tam 3B konum ve duruşla (x, y, z, C0 dönüşü, eğim, yanal eğim, ayna) hesaba girer. Aynı hesapta birden çok armatür tipi kullanılabilir. Herhangi bir noktada, herhangi bir yüzey normalinde aydınlık düzeyi verir: Eh, Ev, Ez, Esz, Ehs, E_göz. Tip B fotometri tip C'ye çevrilir. IES TILT çarpanları ve EULUMDAT çoklu lamba setleri desteklenir. FOTOMETRİ komutu bu çekirdeği kullanır. Eski "tek dosya, tek montaj yüksekliği" sınırı kalkmıştır.

Kod:
- `src/light/illum.js`: saf hesap (DOM yok). I(C,γ) enterpolasyonu, duruş, ölçü türleri, ızgara, örnek çözümü.
- `src/light/phfile.js`: dosya katmanı. TILT, tip B → C, içerik özeti, sıkıştırılmış saklama, tip kitaplığı.
- `src/photometry.js`: eski API korunur. `intensity`, `foldC` ve `pointIlluminance` çekirdeği çağıran sarmalayıcılardır; sonuçlar eskisiyle aynıdır (regresyon testi).
- `src/ext/photometry.js`: arayüz. FOTOMETRİ diyaloğu, ARMATURTIPI komutu, Hesap sekmesi ve rapor.

## Komutlar

- `FOTOMETRI` / `FOTOMETRİ` / `PHOTOMETRY`: armatürleri ve isteğe bağlı olarak alanı veren kapalı polyline'ı seçin. Armatür sayma kuralları değişmedi (bkz. `photometry.md`). Diyalogda şu bölümler vardır:
  - **Armatür tipleri:** her `.ldt` / `.ies` dosyası bir tiptir ve birden çok dosya seçilebilir. Tabloda şunlar düzenlenir: kod (A, B, …), kullanıcı Φ (boş bırakılırsa dosyadaki değer), lamba seti (EULUMDAT'ta birden çok set varsa bir set ya da "tüm setler"), tipin varsayılan montaj yüksekliği Hm, C0 ofseti ve ışık yayan alan (C0 × C90, m; boş bırakılırsa dosyadan okunur). Varsayılan tip de burada seçilir.
  - **Seçimdeki armatürler (blok adına göre):** her blok adı için tip ve montaj Z [m] verilir. Bu eşleme projede saklanır (`blockMap`).
  - **Genel:** genel montaj yüksekliği, "ekleme Z yükseltisini montaj yüksekliği say", çalışma düzlemi, MF, ızgara aralığı, ölçü türü (Eh / Ev / Ez / Esz / Ehs) ve Ev/Esz yüz yönü (UCS X ekseninden, derece).
  - Sonuçta Emin, Eort, Emax, U0 ve **g2 = Emin/Emax** gösterilir. Tip başına armatür sayısı ve montaj Z aralığı da yazılır. Çalışma düzleminde ya da altında kalan, çözülemeyen armatürler için uyarı verilir. "Çizime yaz" adımı eskisi gibidir: `E-AYD-HESAP` katmanına yazar ve tek geri alma adımıdır.
- Tip tablosunda bir tipin kodu değiştirilirse, ARMATURTIPI ile o koda atanmış armatürlerin değeri de yeni koda taşınır (tek geri alma adımı). Silinen ya da artık tanımlı olmayan bir koda atanmış armatür yedek tiple (öznitelik → blok → varsayılan) hesaplanır, ancak sonuçta her zaman ⚠ uyarısı gösterilir; sessizce başka tiple hesaplanmaz.
- `ARMATURTIPI` / `ARMATÜRTİPİ` / `ARMTIP` / `LUMTYPE` (menüde Elektrik → Aydınlatma, şeritte Aydınlatma → Tasarım): seçili armatürlere (sembol, blok ya da dizi eklemesi) şu değerleri atar: tip, montaj yüksekliği Z, eğim, yanal eğim, C0 ek dönüşü ve akı çarpanı (karartma). Tekli seçimde boş alan değeri kaldırır; çoklu seçimde boş alan o değeri değiştirmez. İşlem geri alınabilir. Değer armatür sembolüyle saklanır: `.vcad` ve DXF 2004 dosyasında nesneyle taşınır. Dizi ya da kap bloğa verilen değer içindeki tüm armatürlere uygulanır; yaprak armatürün kendi değeri önce gelir.
- Hesap sekmesi → "Noktasal aydınlık düzeyi (fotometri, 3B)": tip seçimi, h, dx, dy, eğim, yanal eğim, yüz yönü ve MF girilir. Tek armatür için tek noktada Eh, Ev, Ez, Esz ve Ehs gösterilir. Eğimsiz armatürde eski açıklama satırı (I·cos³γ/h²) korunur.

## Değerlerin çözüm sırası (armatür başına)

| Alan | Öncelik (soldan sağa) |
|---|---|
| Tip | ARMATURTIPI değeri → öznitelik `ARMATUR_TIPI` / `ARM_TIP` / `ARMTIP` / `LUMTYPE` / `TIP` / `TYPE` → blok eşlemesi → varsayılan tip (tek tip varsa o) |
| Montaj Z [m] | ARMATURTIPI → öznitelik `MONTAJ_Z` / `MONTAJ` / `MOUNT_Z` / `HM` / `Z` ("2,8 m" okunur) → blok eşlemesi → ekleme Z yükseltisi (seçenek açıksa ve Z ≠ 0; zincirdeki ekleme Z'leri toplanır, çizim birimi → m) → tipin Hm'si → genel Hm |
| Eğim / yanal eğim [°] | ARMATURTIPI → öznitelik `EGIM` / `TILT`, `YANAL_EGIM` / `ROLL` → 0 |

Öznitelik değeri tip koduyla ya da armatür adıyla eşleşir (büyük/küçük harf duyarsız). Çözülemeyen armatür hesaba katılmaz ve diyalogda bildirilir.

## Model

Fotometri dosyaları projeyle birlikte saklanır; aynı dosya bir kez tutulur, tipi silinen dosya temizlenir. Tek dosya en çok 1 000 000 karakter,
projedeki dosyaların toplamı (sıkıştırılmış) en çok 1 500 000 karakter olabilir; aşılırsa dosya eklenmez ve ileti verilir. Eski projelerdeki
tek dosya ilk açılışta "A" tipine taşınır, girdiğiniz ışık akısı korunur.

```text
LuminaireType     { id, ph (tip C), fluxScale = Φ_kullanıcı/Φ_set, lampSet: k | 'sum', Hm?, c0 [°], emitL, emitW [m], hash, file }
LuminaireInstance { x, y, z [m], rotZ, tilt, roll [rad], s = ±1 (ayna), typeId, fluxScale (karartma) }
Proje verisi extData('photometry') = { types:[{id, hash, phi, lampSet, Hm, c0, emitL, emitW}], files:{hash: {name, size, enc, data}},
                                        blockMap:{blok: {type, z}}, params, calc, runs }
```

<!-- geliştirici -->
- **Saklama:** her dosya içerik özetiyle (`hashText`) bir kez saklanır. 4 096 karakteri aşan metin deflate ile sıkıştırılır (`three/examples/jsm/libs/fflate.module.js`) ve base64 olarak tutulur. Kullanılmayan dosyalar tip silinince temizlenir. **Sınırlar:** tek dosyanın ham metni en çok 1 000 000 karakter (`MAX_FILE_CHARS`), kütüphanede saklanan (sıkıştırılmış) verinin toplamı en çok 1 500 000 karakter (`MAX_LIB_CHARS`) olabilir; aşılırsa dosya eklenmez ve ileti verilir. Proje verisi tarayıcı yerel deposuna da yazıldığından sınırsız veri yerel kaydı sessizce durdurabilirdi. Eski projelerdeki tek dosya kaydı (`lum`) ilk açılışta "A" tipine taşınır; kullanıcı Φ'si korunur. Özet kriptografik değildir, yalnız yinelenen dosyayı ayırt eder.
<!-- /geliştirici -->
- Raporda bölüm başlığı ve sütunlar değişmedi. Çok tipli hesapta "Armatür" sütununda tip dökümü yer alır. Yükseklikler farklıysa h aralık olarak yazılır, Φ sütununda "çeşitli" görünür.

## Bağıntılar

Yerel (fotometrik) çerçeve şöyledir: +X = C0, +Y = C90, +Z yukarı; γ = 0 nadirdir. Dünya ← yerel dönüşümü:

- **R = Rz(rotZ) · Ry(−tilt) · Rx(roll)**. Eğim > 0 ışık eksenini C0 yönüne, yanal eğim > 0 C90 yönüne kaldırır.
- Aynalı eklemede R·S kullanılır, S = diag(1, −1, 1). Bu yüzden C saat yönünde artar ve yanal eğim yine armatürün kendi C90'ına doğrudur.
- rotZ, eklemenin C0 yönüdür (iç içe dönüşümlerle). Buna tipin C0 ofseti ve ARMATURTIPI'nin ek dönüşü eklenir.
- `aimPose(pos, hedef)` ışık eksenini hedef noktaya çevirir (projektör için).

Nokta kaynak, ters kare ve Lambert kosinüs kanunları ile (v = p − L, d = |v|, ŵ = −v/d):

- **E_n = k · I(C, γ) · max(0, ŵ·n̂) / d²**, k = MF · fluxScale · lamba seti ölçeği · TILT çarpanı · karartma.
- Yatay düzlemde ve eğimsiz armatürde ŵ·n̂ = cos γ, d = h / cos γ olur; buradan eski **E = I · cos³γ / h²** bağıntısı çıkar.
- **Ez** (silindirik): yarıçapı r, boyu l olan düşey silindir, düşeyle ε açısı yapan paralel ışından 2rl·sin ε izdüşüm alanıyla akı alır. Yan yüzey 2πrl olduğundan Ez = E_⊥ · sin ε / π = **I · sin ε / (π d²)**. Bu değer, Ev'nin tüm yatay yönlerdeki ortalamasıdır .
- **Esz** (yarı silindirik, yüz yönü f): yarım silindirin eğri yüzeyinde ∫cos(φ − α)⁺ dφ = 1 + cos α, alan πrl olduğundan **Esz = I · sin ε · (1 + cos α) / (π d²)**. α, gelişin yatay izdüşümü ile f arasındaki açıdır; düz arka yüz dahil değildir.
- **Ehs** (yarı küresel, yatay düzlem üzerindeki kubbe): izdüşüm alanı πr²(1 + cos ε)/2, kubbe yüzeyi 2πr² olduğundan **Ehs = I · (1 + cos ε) / (4 d²)**.
- **E_göz**: bakış yönü v̂ için E = I · cos θ / d², θ = ∠(v̂, ŵ). İsteğe bağlı görüş yarı açısının dışında 0'dır.
- **Alan kaynak:** d < 5 · max(emitL, emitW) ise kaynak n × m alt kaynağa bölünür; n = ⌈5·emitL/d⌉ ≤ 12. Her alt kaynak I/(n·m) şiddetle kendi doğrultusundan hesaplanır. Lambert kare kaynak altında analitik çözüme %2 içinde yaklaşır (test). `contribution` alt kaynak sayısını `sub` olarak döndürür; Hesap sekmesindeki tek nokta açıklaması `sub > 1` iken I · cos³γ / h² çarpanlarını değil alt kaynak ortalamasını gösterir.
- <!-- geliştirici -->İsteğe bağlı görünürlük işlevi `visible(prep, x, y, z)` engel/gölge modülleri (L5, L9) için kancadır; L1'de kullanılmaz.<!-- /geliştirici -->

Ölçü türleri EN 12464-1:2021 §5 (hesap ızgarası ve ölçüler) ile EN 13201-3'te (yarı silindirik) tanımlanan büyüklüklere karşılık gelir. Madde numaraları kullanıcının lisanslı nüshasıyla doğrulanmalıdır; standart metni ve tabloları kopyalanmamıştır. U0 = Emin/Eort ve g2 = Emin/Emax tanımları değişmedi.

### I(C, γ) enterpolasyonu

C ve γ'da çift doğrusal enterpolasyon yapılır. C açısı simetri türünün ölçülmüş bölgesine katlanır (dönel, C0–C180, C90–C270, çeyrek). Simetri yoksa son düzlem ile (ilk düzlem + 360°) arası doğrusal kapatılır. Ölçülen γ aralığı dışında I = 0 alınır. <!-- geliştirici -->Kod Dalga 1'deki `intensity` ile aynıdır, yalnız yeri değişti.<!-- /geliştirici -->

### Tip B → tip C (IES fotometri tipi 2)

B çerçevesi şöyledir: ana eksen x_B (H = V = 0), kutup ekseni yanal yatay y_B. Doğrultu d_B = (cos H·cos V, sin H, cos H·sin V) olur; H yanal açı, V düşey açıdır.

- **Kabul:** ana eksen nadire (γ = 0), +V C0 yönüne, +H C90 yönüne eşlenir. Projektör sahadaki yönüne eğimle çevrilir.
- Dönüşüm sırasında her (C, γ) için B açıları bulunur: H = asin(sin γ·sin C), V = atan2(sin γ·cos C, cos γ). I bu açılarda B ızgarasından çift doğrusal enterpolasyonla okunur.
- Ölçülmemiş yönlerde (arka yarım küre dahil) I = 0 alınır.
- Yatay açılar 0'dan başlıyorsa yanal simetri vardır (C0–C180 simetrisi); düşey açılar 0'dan başlıyorsa düşey simetri vardır (C90–C270). İkisi birden varsa çeyrek simetri olur.
- Çözünürlük: C adımı 1–2,5°, γ adımı 0,25–1° (verinin en küçük adımına göre).
- Tip A (3) desteklenmez ve hata verir. Eski `parseIes` tip B'yi reddetmeye devam eder; genişletilmiş yol `parseIesEx` / `parsePhotometryEx`'tir.

### IES TILT

- `TILT=INCLUDE` desteklenir: geometri, N, N açı ve N çarpan okunur. `TILT=<dosya>` için o dosyanın metni `tiltText` olarak verilebilir; verilmezse çarpan 1 alınır ve uyarı verilir. Arayüz şimdilik dış TILT dosyası istemez.
- **Tablo açısı armatürün eğim açısıdır:** ışık ekseninin (nadir, yerel −Z) aşağı düşeyle yaptığı açı; eğim ve yanal eğimin bileşkesidir (cos açı = R₃₃, duruş matrisinin z–z öğesi). Bu, her üç geometride aynıdır.
- Lamba–armatür geometrisi (IES LM-63, TILT bölümü) yalnızca tablonun hangi lamba duruşu için ölçüldüğünü anlatır: 1 = armatür aşağı bakarken düşey (başı yukarı / aşağı) lamba, armatürle birlikte eğilir; 2 = yatay lamba, armatür eğildiğinde yatay kalır; 3 = yatay lamba, armatürle birlikte eğilir. Çarpanın kendisi her durumda armatür eğim açısıyla okunur. (Önceki sürüm 2 ve 3'te lamba ekseninin yatayla açısını kullanıyordu; geometri 3'lü bir projektör 45° eğikken çarpan yanlışlıkla M(0) oluyordu.)
- Çarpan tablo açıları arasında doğrusal enterpolasyonla bulunur; tablo dışında uçtaki değer kullanılır. Armatür başına bir kez hesaplanır.

### Lamba setleri (EULUMDAT satır 26a–26f)

Ayrıştırıcı şiddetleri 1. setin akısına göre verir (cd/klm · Φ₁/1000). Set k seçilirse ölçek Φ_k/Φ₁, "tüm setler" seçilirse ΣΦ/Φ₁ olur. Kullanıcı Φ girerse bu değer seçilen setin akısının yerine geçer (k = Φ_kullanıcı/Φ₁). Rapordaki güç seçilen setinkidir. Bilgi penceresi, rapor ve IES yazımındaki uyarı seçilen setin numarasını ve akısını yazar.

## Kabuller ve sınırlar

- Hesap yalnız doğrudan bileşendir: yansımalar ve engeller dahil değildir, sonuç gerçek değerin altında kalır. Yansıyan bileşen için `RADYOZITE` ([radiosity.md](radiosity.md)).
- Montaj yüksekliği döşemeden ölçülür. Çalışma düzlemi ve ızgara noktaları z = çalışma düzlemi yüksekliğindedir. Ekleme Z yükseltisi döşeme Z = 0 kabulüyle okunur.
- Işık yayan alan doğrultuları: EULUMDAT'ta C0 düzlemi armatürün kısa eksenine paraleldir, bu yüzden satır 16 (boy) C90–C270, satır 17 (en) C0–C180 doğrultusunda alınır (GLDF ile aynı). IES'te C0 armatür boyunadır: boy C0–C180, genişlik C90–C270 doğrultusundadır. Bazı üretici dosyaları kurala uymaz. Tip tablosunda elle düzeltilebilir.
- EULUMDAT ölçüm eğimi (satır 25) sıfırdan farklıysa uyarı verilir; dağılım olduğu gibi kullanılır.
- Dizi/blok içindeki armatürlerin ekleme Z'leri toplanır. Eğik (Z ekseni dışında dönmüş) blok eklemeleri desteklenmez, eğim armatür değeri olarak verilmelidir.
- Varsayılan değerler (2,8 m, 0,85 m, MF 0,80, 0,5 m) proje kabulüdür, standart değeri değildir.
- Örnek veriler sentetiktir. Üretici dosyaları projeye kullanıcı tarafından gömülür ve VoltCAD ile dağıtılmaz.

## Testler

- `tests/illum.test.js`:
  - Analitik durumlar: izotrop nokta kaynak (dik altı ve 45°; Eh, Ev, Ez, Esz, Ehs, E_göz), Ez ve Esz'nin Ev yön ortalamasına eşitliği, Lambert dağılımında Φ = π·I₀ ve E = I₀·cos⁴γ/h², Lambert kare alan kaynak.
  - Regresyon: Dalga 1 `pointIlluminance`'ın birebir kopyası ile 200 rastgele nokta, asimetrik dağılım, döndürülmüş ve aynalı armatür; `computeGrid` ile `evalGrid` + `gridStats` karşılaştırması.
  - Duruş: eğim, yanal eğim, ayna, `aimPose`, dönüş matrisinin dikliği.
  - Çoklu tip, lamba setleri, TILT (INCLUDE / dosya / geometri 1–3), tip B → C (eksen simetrik ışın, yarı düzlem farkı, gidiş-dönüş).
  - Örnek çözüm önceliği, saklama (özet, sıkıştırma, tekilleştirme, tip kitaplığı).
- `tests/illum-ext.test.js`: sahte ana makineyle FOTOMETRİ akışı yürütülür (iki tip, blok eşlemesi, öznitelikle yükseklik; sonuç çekirdekle karşılaştırılır). Ayrıca Dalga 1 proje verisinin taşınması, ARMATURTIPI + geri al / yinele ve `_illum` XDATA alanı test edilir.
- Mevcut `tests/photometry*.test.js` değiştirilmeden geçer.
