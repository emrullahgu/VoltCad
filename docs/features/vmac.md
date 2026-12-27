# Şema makroları ve şablon kütüphanesi (`.vmac`)

**Dosyalar:** `src/macros.js` (biçim, doğrulama, göç, DT / değer yer tutucuları, koşullar, varyantlar, değer setleri, kayıt, yerleştirme planı, schemnet imzası, kütüphane yardımcıları — saf mantık), `src/ext/macros.js` (komutlar, diyaloglar, yerleştirme aracı, Makrolar paleti, `.vcad` / DXF kalıcılığı, `.vmac` dosya içe aktarıcı), `data/macros/generic/*.vmac` (jenerik örnekler), `tools/macros-generic.mjs` (örnek üretici / denetleyici). <!-- geliştirici -->Biçim: `docs/formats/vmac.md`.<!-- /geliştirici --> Testler: `tests/vmac.test.js`.

Araştırma dayanağı: `docs/arastirma/2026-11-30-simaris-eplan-entegrasyonu.md` §5.3 E11 ("makrolar, yer tutucu nesneler, değer kümeleri"), §7 (hukuki sınırlar); `docs/arastirma/2026-12-02-dalga-3-plani.md` §2.3 "vmac". Bağımlılık yok; SEMAURET (schemgen) ve PLC sayfaları bu biçimi kullanacak.

> **Ad çakışması:** `MAKROKAYDET`, `MAKROLAR`, `MAKROOYNAT` eylem kaydedicisinin (ACTRECORD, `src/ext/actrec.js`) komut adlarıdır ve değiştirilmedi. Şema makroları bu yüzden `SEMAMAKROKAYDET` / `VMACSAVE` ve `MAKROYERLES` / `VMACINSERT` adlarını kullanır. Kod ve kayıtlarda da eylem kaydedicisinin "makro" adları (`macro` palet öğesi, `voltcad.actrec` deposu) yeniden kullanılmaz: anahtarlar `vmac`.

## Ne yapar
- **Kaydet:** seçili şema parçası (semboller, teller, metinler, potansiyel tanımları, kesinti noktaları) bir taban noktasına göre `.vmac` makrosu olur. Cihaz etiketleri (`-K1`, `-S2` …) yer tutucuya (`{=-K?}`, `{=-S?:2}`) çevrilir, UID'ler göreli başvurulara (`r1 …`) dönüşür, işlev / cihaz kayıtları, bağlantı noktaları ve makronun kendi schemnet potansiyelleri (başvuru ağı) yazılır.
- **Yerleştir:** makro bir noktaya (isteğe bağlı döndürme / ölçek) yerleşir; her yer tutucu hedef sayfanın yapısında **sıradaki boş DT**'yi alır (`-K1` doluysa `-K2`), nesneler yeni UID alır, metinlerdeki `{$P}` alanları seçilen değer setiyle doldurulur, koşullu nesneler (`when`) değerlere göre seçilir. Bağlantı noktaları hedefteki tellere değerse schemnet onları aynı potansiyele katar; kesinti noktaları ve potansiyel tanımları adlarıyla birleşir (isteğe bağlı ad eşlemesiyle başka potansiyele).
- **Denetle:** yerleştirmeden sonra örneğin schemnet imzası makronun başvuru ağıyla karşılaştırılır (eş yapı), bağlantı noktalarının kaçının bağlandığı bildirilir. Çapraz referans otomatik açıksa (CAPRAZREF) kontak görüntüleri ve başvurular aynı geri alma adımında üretilir.
- **Varyant:** aynı makronun görünüş setleri (ör. A çok hatlı, B tek hat). Bir makroya yeni varyant, mevcut makro seçilerek kaydedilir; aynı sınıftaki cihazlar aynı yer tutucuyu paylaşır (A'daki `-Q1` bobini ile B'deki `-Q1` kontaktör sembolü aynı cihazdır).
- **Değer seti:** şablon değişkenleri (motor gücü, sigorta akımı, priz adedi …) ve hazır kümeleri.

## Komutlar
| Komut | İş |
|---|---|
| `VMACSAVE`, `SEMAMAKROKAYDET`, `VMACKAYDET` | Seçim gerekir. Taban noktası sorulur; diyalog: ad, kategori, açıklama, varyant adı, hedef (**proje kütüphanesi** — `.vcad` içinde, **kullanıcı kütüphanesi** — bu bilgisayar, **.vmac dosyası**), "mevcut makroya varyant olarak ekle", "DT'leri yer tutucuya çevir" (varsayılan açık), "ISLEV / KONUM özniteliklerini koru" (varsayılan kapalı: yerleşince hedef sayfanın yapısı geçerli). Sonuç: nesne / cihaz / bağlantı noktası sayısı ve uyarılar |
| `VMACINSERT`, `MAKROYERLES`, `SEMAMAKROYERLES`, `VMACYERLES` | Kütüphane diyaloğu: arama, makro listesi (jenerik / proje / kullanıcı / dosyadan açılan), varyant, değer seti, parametre değerleri, döndürme (°), ölçek, **cihaz etiketleri** (yer tutucu başına önerilen DT; elle değiştirilebilir), **potansiyel eşleme** (makronun `L1` kesinti noktası hedefte `L2`'ye bağlansın gibi). "Yerleştir…" → nokta sorulur (kesikli önizleme; komut satırına sayı yazmak döndürme açısını değiştirir). Ayrıca "Projeye kopyala", "Projeden sil", ".vmac kaydet", "Dosyadan aç…" |
| `VMACLIB`, `MAKROKUTUPHANE`, `SEMAMAKROLAR` | Sağ panel → **Makrolar**: kaynaklara göre kütüphane (her makroda "Yerleştir"), yerleştirilmiş örnekler (ad, varyant, atanan DT'ler, alan; "Seç" geçerli alandaki nesneleri seçer) |

`Elektrik → Şema ve cihaz` menüsünde üç komutun karşılığı vardır. `.vmac` dosyası sürükle-bırak / aç ile proje kütüphanesine eklenir (`registerFileImporter('vmac')`).

**Geri alma:** yerleştirme tek adımdır (nesneler + örnek kaydı; çapraz referans otomatik güncellemesi aynı adımda). Proje kütüphanesine ekleme / silme ayrı, geri alınabilir adımdır. Yerleşen makronun yeni blok tanımları (gömülü bloklar ya da hedefte henüz olmayan VoltCAD sembolleri) geri almada silinmez (POTANSIYEL / sembol eklemeyle aynı davranış; kullanılmıyorsa PURGE temizler).

## Kayıtta neler alınır, neler alınmaz
- Alınır: seçili nesnelerin tümü; tel verisi (renk, kesit, kablo — tel no hariç), işlev türü (proje blok eşlemesiyle tanınan türler nesneye yazılır: makro başka projede de aynı türle çalışır), sınıf (`_dtClass`), öznitelikler (DT yer tutucuya çevrilmiş), VoltCAD sembolü olmayan blok tanımları (iç içe olanlarla).
- Alınmaz (türetilmiş; yerleştirmeden sonra yeniden üretilir): kontak görüntüsü nesneleri (`_cref`), `CREF` öznitelikleri (CAPRAZREF), tel numarası metinleri (`_wno`) ve tel no alanı (TELNUM), rapor nesneleri. UID, tanıtıcı, yabancı DXF verisi (`_pass`), DT kilidi (`_dtLock`) atılır.
- Varsayılan olarak `ISLEV` / `KONUM` öznitelikleri atılır (makro bulunduğu yapıya bağlanmasın); istenirse korunur.
- Metinlerdeki `{$AD}` alanları otomatik parametre olur (etiket = ad, varsayılan boş); etiket, birim ve değer setleri `.vmac` dosyasında düzenlenebilir.

## Model
### Yer tutucu ve numaralama
- Kayıtta her geçerli DT'nin son düzeyindeki sınıf harfleri alınır (`-K1` → `K`, `-QA12` → `QA`). Aynı harfli DT'ler doğal sırayla yuva alır: ilki `{=-K?}`, sonrakiler `{=-K?:2}`, `{=-K?:3}`. DT metni `DT` dışındaki özniteliklerde ve yazılarda tam sözcük olarak geçiyorsa (ör. "-K1 bobini") o da yer tutucuya çevrilir.
- Çok düzeyli DT (`-A1.K2`) tek düzeyli numara alır (uyarı). Sınıf harfi olmayan DT sabit kalır (uyarı; yerleştirmede çakışabilir, çakışırsa uyarı).
- Yerleştirmede dolu DT kümesi = yerleştirme noktasının sayfa yapısındaki tüm DT'ler (<!-- geliştirici -->`src/devices.js collectFunctions` işlevleri + <!-- /geliştirici -->DT taşıyan öteki INSERT'ler; yapı = sayfa yapısı + nesnenin kendi `ISLEV`/`KONUM`'u, DTNUM'daki "yapı başına" kapsamla aynı). Her yer tutucu 1'den başlayarak ilk boş numarayı alır (boşluklar doldurulur, DTNUM varsayılanı gibi). Yer tutucu sırası: harf → yuva.
- Sonuç: aynı makro art arda iki kez yerleştirildiğinde (`-K1`, `-K2`) DT çakışması olmaz; bobin ve kontakları ortak yer tutucuyla aynı yeni DT'yi alır.

### Bağlantı noktası ve potansiyel birleşmesi
- Kayıtta seçimin sınırındaki tel uçları / işlev uçları (seçim dışıyla çakışan ya da makro içinde boşta olanlar) `connections` listesine yazılır.
- Yerleştirmede bağlantı geometriktir: nokta hedefte bir tel köşesine, tel parçasına (T bağlantısı) ya da işlev ucuna schemnet toleransı içinde değerse aynı potansiyele katılır. Arayüz "n/m bağlantı noktası bağlı" der.
- Kesinti noktaları (`KESINTI`) aynı adlı tüm noktalarla birleşir (schemnet kuralı); jenerik örnekler beslemeyi `L1`, `L2`, `L3`, `N` kesinti noktalarıyla alır, bu yüzden projedeki aynı adlı potansiyellere kendiliğinden katılır. Potansiyel eşlemesi kesinti noktası ve `POT` tanımı adlarını yerleştirmede değiştirir.

### Eş yapı (izomorfizm) ölçütü
Kayıtta makronun kendi schemnet potansiyelleri yer tutuculu uç anahtarlarıyla (`{=-K?}:A1`, `{=-X?}:3/1`, `↯N`, `PE`, `POT:L1`) saklanır. Yerleştirmeden sonra proje schemnet'inde yalnız örneğin düğümleri alınır, yeni DT'ler yer tutuculara geri çevrilir ve aynı imza üretilir. <!-- geliştirici -->İmzalar eşitse potansiyel bölüntüsü (hangi uçlar aynı potansiyelde) ve adlar aynıdır. Kaynak çizimdeki seçimin imzası da aynı yolla hesaplanır (`selectionSignature`): testler "kaydet → yerleştir → özgün şemayla eş yapı" koşulunu bununla denetler.<!-- /geliştirici -->

## Jenerik örnekler (`data/macros/generic`)
VoltCAD'in kendi kurgusal çizimleridir; üretici makrosu, kütüphanesi, katalog verisi ya da standart grafiği içermez. Değer setleri "örnek" olarak işaretlidir (motor akımları yaklaşık / kurgusal; boyutlandırma için kullanılmaz — kablo ve koruma seçimi için `docs/features/dimension.md`).

| Dosya | Varyantlar | Cihazlar | Parametreler / değer setleri |
|---|---|---|---|
| `dol-yolverme.vmac` | A çok hatlı (güç + kumanda), B tek hat | `{=-Q?}` kontaktör (bobin, 3 ana kontak, 13-14 mühürleme, 23-24 lamba kontağı; sınıf QA), `{=-M?}` motor, `{=-S?}` durdurma (açan), `{=-S?:2}` başlatma (kapayan), `{=-H?}` çalışıyor lambası | `P`, `IN`; 2,2 / 4 / 7,5 kW (örnek) |
| `yildiz-ucgen.vmac` | A çok hatlı | `{=-Q?}` hat, `{=-Q?:2}` yıldız, `{=-Q?:3}` üçgen kontaktörü, `{=-K?}` zaman rölesi (15-16 gecikmeli açan, 17-18 gecikmeli kapayan), karşılıklı kilitleme (11-12), `{=-M?}` motor (U2/V2/W2 motor DT'sindeki klemens işlevleri), butonlar | `P`, `T` (yıldız süresi); 11 / 15 / 22 kW (örnek) |
| `priz-devresi.vmac` | A çok hatlı (klemensli), B tek hat / tesisat | `{=-X?}` pano klemensleri (L, N, PE), `{=-XD?}`…`{=-XD?:3}` prizler (L / N / PE klemens işlevleri, zincirleme), B'de `{=-F?}` otomatik sigorta, `{=-F?:2}` kaçak akım rölesi | `IN`, `KESIT`, `ADET` (1–3; `when` ile 2. ve 3. priz), `RCD` (evet / hayır; B'de KAK); genel / ıslak hacim / tek priz (örnek) |

Kontak uç numaraları IEC 60947-1 Ek L alışkanlığını izler (bobin A1-A2, ana kontaklar 1-2 / 3-4 / 5-6, yardımcı kontaklarda ilk hane sıra no, ikinci hane işlev); zaman rölesi kontaklarında 5-6 / 7-8 işlev haneleri IEC 60947-5-1 alışkanlığıdır. Madde / ek numaraları baskıya göre doğrulanmalıdır; numaralar proje kabulüdür ve `BN` özniteliğiyle değiştirilebilir (`docs/features/devices.md`). Tel renkleri (priz: L kahverengi, N mavi, PE yeşil-sarı) IEC 60445 Madde 6.2 ile uyumludur (schemnet renk kuralları).

<!-- geliştirici -->Örnekleri yeniden üretmek: `node tools/macros-generic.mjs`; güncel mi: `node tools/macros-generic.mjs --check` (testte de denetlenir).<!-- /geliştirici --> Örnekler `captureMacro` ile üretildiği için biçimin canlı testidir.

## Nerede saklanır
- `.vcad`: proje kütüphanesi + yerleştirme kayıtları (`registerNativeHook('vmac')`); boşsa yazılmaz. <!-- geliştirici -->Yerleşen nesneler `_vmac` (örnek kimliği) alanını `.vcad`'de nesneyle taşır.<!-- /geliştirici -->
- DXF 2004: nesne başına VOLTCAD XDATA `vmac` alanı (`registerXdataField`). DXF yüklemesinde önceki projenin kütüphanesi taşınmaz (`registerLoadHook`). Proje kütüphanesi DXF'e yazılmaz (yalnız `.vcad`); paylaşmak için `.vmac` dışa aktarılır.
- Kullanıcı kütüphanesi: `localStorage['voltcad.vmac.user']`.

## Varsayımlar ve sınırlar
- Döndürme / ölçek eşit ölçeklidir (`src/document.js transformEntity`); ayna yok. Ölçek, sembol boyunu ve schemnet toleransını birlikte değiştirir.
- Numaralama biçimi yalnız `{L}{N}` (sınıf + sayaç). Sayfa / sütun tabanlı DT biçimleri (`3F4`) için yerleştirmeden sonra DTNUM çalıştırılır.
- Kesinti noktası adları korunur (potansiyel adıdır); makro içinde yalnız iç bağlantı için kullanılan kesinti noktası adları iki yerleştirmede birbirine bağlanır — iç bağlantılar tel ile çizilmelidir ya da potansiyel eşlemesiyle ad değiştirilir.
- Klemens dizisi (`-X1`) yer tutucuya çevrilir; mevcut bir diziye klemens eklenecekse yerleştirme diyaloğunda DT elle verilir (`-X1`), klemens numaraları sonra UCNUM / KLEMENS ile düzenlenir.
- Bağlantı noktaları yalnız aynı alanda (model ya da aynı pafta) geometrik olarak bağlanır; paftalar arası bağlantı kesinti noktalarıyladır.
- schemnet kontak ve klemenslerde potansiyel aktarır; yıldız / üçgen ve ileri / geri yol vermede farklı fazlar ayrı potansiyel kalır, kontaklar arasındaki tel parçası en yakın fazın adını alır.
- Koşullar yalnız tanımlı JSON işlemleriyle değerlendirilir (eval yok). Değerlendirilemeyen koşul "sağlanmadı" sayılır (nesne yerleşmez).
- Tescilli makro / şablon biçimleri okunmaz ve yazılmaz; marka adları komut ve arayüzde kullanılmaz.
