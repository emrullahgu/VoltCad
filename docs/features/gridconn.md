# GES / BESS bağlantı ön değerlendirmesi: gerilim yükselmesi, Ik katkısı, ters güç (Dalga 2e-10)

Ağ modelindeki (`src/net/model.js`) FV evirici (`pv`) ve depolama eviricisi (`storage`) kaynaklarının şebekeye bağlantısını
ön değerlendirir. Sonuçlar:

- **gerilim yükselmesi**: bağlantı noktasında (PCC) ve her barada, "en yüksek üretim + en düşük yük" ile "üretim yok + en
  düşük yük" durumlarının faz bazında yük akışı farkı; OG bağlantı noktası için S"kQ ile doğrusal yaklaşım,
- **evirici kısa devre katkısı** (akım sınırlı, `Ik = k·Ir`, k kullanıcı / üretici verisi) ve bunun pano kesme
  kapasitesine (Icn) etkisi; koruma kör bölgesi (blinding) payı ve sempatik açma göstergesi,
- **ters güç akışı**: trafo / kaynak ve fider dallarında güç yönünün dönmesi, ters yönde trafo yüklenmesi,
- **ihracat** (bağlantı noktasından şebekeye verilen güç) ve ihracat sınırı,
- **depolama şarjı** durumunda en yüksek yükte gerilim düşümü ve trafo yüklenmesi,
- kullanıcı doğrulamalı **TR lisanssız üretim eşikleri** (`data/regs/tr-lisanssiz.json`) ile kural denetimleri,
- rapor bölümü "Bağlantı Görüşü Ön Değerlendirmesi", CSV ve MESAJLAR bulguları (kural paketi `gridconn`).

Kaynak: diğer araçlar araştırma belgesi (2026-12-01) §2.1, §2.2.6, §4, §8.1 satır 2e-10 ve §10.

> **Sorumluluk.** Çıktı resmî başvuru formu, EDAŞ bağlantı görüşü ya da mevzuat yorumu **değildir**. Eşik değerlerinin
> tamamı kullanıcı doğrulamalıdır; nihai karar ilgili dağıtım şirketine ve yetkili mühendise aittir.

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/net/dergen.js` | Saf mantık: ayarlar, `invSC` (evirici katkısı), enjeksiyon, çalışma modu, durum yük akışı (`runCase`), `assessDg`, CSV |
| `src/net/dgregs.js` | Kural kümesi biçimi, doğrulama (`normalizeRegs`, `parseRegsJson`), kullanıcı değişiklikleri (`applyRegOverrides`) |
| `data/regs/tr-lisanssiz.json` | Dağıtılan TR kümesi: tüm değerler "kullanıcı doğrulamalı" / "mühendislik varsayımı" bayraklı, yalnız dayanak adı ve madde ("doğrulanmalı") |
| `src/ext/gridconn.js` | GESBAGLANTI sekmesi, CSV, rapor bölümü, kural paketi `gridconn`, sonuç kaynağı, LISP |
| `src/ext-api.js` | `// ---- d2v/gridconn ----` bloğu: `registerGridConnSource`, `gridConnResult` |
| `tests/gridconn.test.js` | Kapalı biçim (tek hat) yükselme, doğrusal yaklaşım, OG yaklaşımı, ters güç, ihracat, şarj, kısa devre / Icn, ada, kural kümesi |
| `tests/gridconn-ext.test.js` | Komutlar, kalıcılık, önbellek, kural paketi, sekme, CSV, rapor, kullanıcı kural kümesi, LISP |
| `tests/gridconn-fixtures.js` | Kurgusal örnek tesis (trafo / AG şebeke, FV 100 kVA, BESS 50 kVA) |

`src/net/model.js` zaten `pv` ve `storage` kaynak türlerini (Sr, Ur, Ilimit) içerdiği için model değiştirilmedi.
`src/sc60909.js` / `src/net/shortcircuit.js` çok kaynaklı sonuçları evirici katkısını zaten içerir (`converterSource`,
`faultCurrents` süperpozisyonu, en büyük akımda); bu birim k değerini (`invSC`) model kopyasında kaynak parametresine
yazarak aynı çekirdeği iki kez (üretimsiz / üretimli) çalıştırır — paylaşılan dosyalarda değişiklik gerekmedi.

## Komutlar

| Komut | Diğer adlar | İşlev |
|---|---|---|
| `GESBAGLANTI` | `GESBAĞLANTI`, `DERBAGLANTI`, `DERBAĞLANTI`, `GRIDCONN`, `DGCONNECT` | "GES bağlantısı" sekmesini açar, proje ayarını oluşturur ve hesaplar |
| `GESBAGLANTICSV` | `GESBAĞLANTICSV`, `GRIDCONNCSV` | Sonucu CSV (noktalı virgül, ondalık virgül, UTF-8 BOM) olarak kaydeder |
| `GESKURAL` | `GESKURALYUKLE`, `GRIDCONNREGS` | Kullanıcı kural kümesi (JSON, aynı biçim) yükler; dağıtılan kümenin yerine geçer |

Menü çubuğunda **Elektrik → Güneş enerjisi (GES)** altında "GES / BESS bağlantı ön değerlendirmesi …", **Hesap → Sonuç listeleri
(CSV / XLSX)** altında "GES bağlantı ön değerlendirmesi (CSV)…" vardır (CSV üst çubuktaki **Dışa aktar ▾** listesinde de bulunur). LISP: `(vc:gesbaglanti-du)` bağlantı noktası gerilim yükselmesi [%],
`(vc:gesbaglanti-ihracat)` şebekeye verilen güç [kW].

### Sekme

- **Ayarlar**: temel işletme modu, bağlantı noktası barası (boş: proje kaynağının bağlantı noktası), bağlantı seviyesi
  (otomatik / AG / OG), en düşük ve en yüksek yük yüzdesi (bağlı güce göre; pano ks ayrıca uygulanır), ihracat sınırı.
- **Üretim kaynakları** (AGMODELI ile eklenir): açık / kapalı, P (boş: Sr·cos φ; girilen değer de Sr·cos φ ile sınırlanır, görünür güç Sr'yi aşamaz), cos φ ve Q yönü
  (endüktif: Q çeker, kapasitif: Q verir), bağlantı (3F / L1 / L2 / L3), k = Ik/Ir (boş: kaynağın "Ik sınırı" parametresi,
  o da yoksa 1,5), depolama kipi (deşarj / şarj / boşta) ve şarj gücü, evirici bağlantı kablosu (L, S).
- **Kural kümesi**: her denetim açılıp kapatılabilir, değeri değiştirilebilir (dosyadaki değer yer tutucu olarak görünür;
  değiştirilen satır "kullanıcı tanımlı" olur). Dayanak ve madde ("doğrulanmalı") sütunu gösterilir.
- **Sonuç**: bulgular, bağlantı noktası yükselmesi (fazörsel, doğrusal yaklaşım, OG yaklaşımı), bara gerilimleri (dört
  durum), ters güç tablosu, koruma (aşağıdaki eviricilerin Σ Ik / In), kısa devre ve Icn, kural denetimleri.

## Model

### Durumlar

| Durum | Üretim | Yük | Amaç |
|---|---|---|---|
| `ref` | yok | en düşük (minLoad %; cetvel ile çizimdeki güç farklıysa küçüğü) | gerilim yükselmesinin referansı |
| `maxgen` | FV tam güç, BESS seçilen kipte | en düşük | gerilim yükselmesi, ters güç, ihracat |
| `normal` | yok | en yüksek (maxLoad %) | dal güç yönünün karşılaştırması |
| `charge` (yalnız depolama varsa) | FV yok, BESS şarjda | en yüksek | gerilim düşümü, trafo yüklenmesi |

Her durum <!-- geliştirici -->`src/net/loadflow.js` ile <!-- /geliştirici -->faz bazında (L1, L2, L3, N) çözülür; iletken sıcaklığı, R20 kaynağı ve eşzamanlılık
YUKAKISI ayarlarından gelir. Eviriciler **gerilim kaynağı listesinden çıkarılır** ve sabit güç enjeksiyonu (negatif yük,
`fixed`, pano ks uygulanmaz) olarak bağlandıkları düğüme eklenir: yük akışındaki varsayılan "uç gerilimi ayarlı ideal
kaynak" modeli gerilim yükselmesini gösteremez. Tek fazlı bağlantıda enjeksiyon faz-nötr yapılır (dengesizlik ve nötr akımı
hesaba katılır).

### Çalışma modu

Temel mod (ayar → YUKAKISI modu → etkin mod) kopyalanır; açık üretim kaynaklarının giriş şalterleri kapatılır, kapalı
olanlarınki açılır ve paralel çalışmaya izin verilir (`studyMode`). Depolama kaynağının rolü "yedek" olduğundan giriş
şalteri normalde açıktır; çalışma modu onu kapatır. Kısa devre için aynı mod üretimli ve üretimsiz iki kez çözülür.

### Bağlantı noktası (PCC)

- Boş ayarda proje kaynağının düğümü kullanılır. Kaynak **AG şebeke** (`grid`) ise bu düğüm şebeke empedansının
  arkasındaki bağlantı noktasıdır → seviye AG, yükselme yük akışından.
- Kaynak **OG şebeke + trafo** (`mvtrafo`) ise seviye OG: trafonun OG tarafı modelde düğüm olmadığından yükselme
  S"kQ (min; yoksa max — iyimser, bilgi bulgusu) ile doğrusal yaklaşımla hesaplanır. AG uçlarındaki fazörsel yükselme
  ayrıca verilir. `trafo` (OG sonsuz) kaynağında OG yükselmesi hesaplanamaz.
- AG şebeke kaynağında S"kQ (min / max) girilmemişse yük akışı şebekeyi ideal (Z = 0) alır. Bağlantı noktası kaynak
  düğümüyse yükselme tam 0 çıkacağından **hesaplanamadı** sayılır (`GEN.INPUT`, kontrol edilemedi; `TR.DU.AG` notu
  "hesaplanamadı"); bara seçilmişse yükselme yalnız kablo payıdır (iyimser, `GEN.INPUT` uyarı). S"k oran denetimleri de
  bu durumda uygulanmaz.
- Bara seçilirse o bara (seviye ayardan; otomatikte AG).
- Birden çok şebeke kaynağı varsa bağlantı noktası seçilmelidir: ihracat ve sınırı yalnız o noktadan geçen işaretli güce bakar.

## Bağıntılar

Standart metni kopyalanmadı; bağıntılar devre teorisinden kendi türetimimizdir.

- **Fazörsel yükselme**: `ΔU% = maxfaz (Uop,maxgen − Uop,ref)`, `Uop = 100·|U_fn| / U0` (U0 anma faz-nötr gerilimi).
- **Doğrusal yaklaşım** (karşılaştırma): `ΔU% ≈ 100·(R·ΔP + X·ΔQ) / U²`; R, X bağlantı noktasından kaynağa Thevenin
  empedansı (kaynak iç Z + ağaç yolu), ΔP, ΔQ üretimle değişen ihraç gücü (şebekeye doğru +; Q > 0 kapasitif).
  İkinci mertebe terimi ihmal eder: X baskın (R/X küçük) zayıf şebekede birim cos φ enjeksiyonu gerilimi neredeyse hiç
  yükseltmez, hatta düşürebilir (`|U| = E·cos δ`); yaklaşım bu durumda yükselmeyi fazla gösterir. Karar fazörsel değerle
  verilir.
- **OG yaklaşımı**: `ZQ = U²/S"kQ` (AG'ye indirgenmiş, c = 1), `XQ = ZQ/√(1 + (R/X)²)`, `RQ = (R/X)·XQ`; ΔP, ΔQ kaynağın
  EMK tarafındaki (trafo iç kayıpları ve reaktif tüketimi dahil) güç farkı.
- **Evirici katkısı** (`invSC`): 3 faz `Ir = Sr/(√3·Ur)`; tek faz (L1/L2/L3) `Ir = Sr/U0` (U0 faz-nötr: `Ur ≤ 250 V` ise
  Ur, değilse `Ur/√3`); `Ik = k·Ir`. Kısa devre çekirdeği eviricileri dengeli 3 faz kaynak kabul ettiğinden tek faz
  evirici, arızalı fazda `k·Sr/U0` verecek eşdeğer 3 faz kaynakla (`Sr' = 3·Sr`, `Ur' = √3·U0`) eklenir — tek fazın
  katkısını üç faza yazan güvenli taraf üst sınırı. k ürün / kullanıcı verisidir (tipik 1,0–1,5; standart
  değeri değildir). IEC 60909-0:2016'daki tam dönüştürücülü santral birimi yaklaşımı (akım sınırlı kaynak, süperpozisyon)
  aynı yapıdadır — **madde numarası doğrulanmalı**. <!-- geliştirici -->Ağ içi dağılım `src/sc60909.js` `faultCurrents`:
  `Ik3 = (E + Σ|Zij|·Ij)/|Z1|` (her katkı kendi sınırını aşamaz).<!-- /geliştirici --> En küçük akımda evirici katkısı alınmaz (güvenli taraf).
- **Kesme kapasitesi**: pano I"k3 max (üretimli) ≤ panonun Icn değeri (kA). Üretim olmadan uygunken üretimle aşılıyorsa
  `GEN.ICN` (hata), zaten aşılıyorsa `GEN.ICN.PRE` (uyarı; KISADEVRE / pano denetimi de bildirir). Kaynak verisi ya da besleme kablosunun
  boyu / kesiti eksikse I"k3 yalnız üst sınırdır: Icn'i aşması uygunsuzluk kanıtı değildir, sonuç "kontrol edilemedi" olur (PANO ile aynı).
- **Kör bölge payı**: `Ik3conv / Ik3` ≥ %10 olan baralarda bilgi bulgusu (üst koruma evirici payını görmeyebilir).
- **Sempatik açma göstergesi**: fider dalının aşağısındaki açık eviricilerin `Σ Ik` değeri, fider korumasının **ani açma
  eşiğini** aşarsa uyarı (yönsüz korumada başka fiderdeki arızada ters yönde ani açma). Eşik besleme şalterinin Ii değeridir [A]; yoksa
  eğrinin ani açma bölgesi alt sınırı `m·In` (IEC 60898-1 ani açma bölgeleri: B 3–5, C 5–10, D 10–20·In; eğri girilmemişse
  C); In besleme şalterinindir, yoksa pano hesabındaki ana şalter In. `Σ Ik` birkaç·In düzeyinde termik (dakika) bölgesinde
  kalır; arıza süresi içinde açma beklenmediğinden anma akımıyla karşılaştırılmaz. Kesin değerlendirme TCC / seçicilik (`TCC`) ile yapılır.
- **Ters güç**: `maxgen` durumunda kaynak P < 0 (şebekeye); dalda P_maxgen < 0 iken P_normal > 0 ise yön dönüyor.
  Ters yönde trafo yüklenmesi `|S|/Sr` ile kural sınırı karşılaştırılır; şarj durumunda da yüklenme denetlenir.
- **İhracat**: yalnız seçilen bağlantı noktasından şebekeye geçen işaretli güç (maxgen; şebekeden çekiliyorsa eksi). Nokta kaynak ya da kaynağın
  doğrudan beslediği tek bara ise kaynağın gücü, aynı kaynaktan beslenen birkaç baradan biri ya da tali bara ise onu besleyen dalın bara ucundaki güçtür; öteki trafoların yükü düşülmez. Tali bara
  kapalı kuplajla başka yoldan da besleniyorsa ya da nokta seçilmemişken öteki kaynaklarla toplam sınırı aşıyorsa sonuç **kontrol edilemedi**
  olur ve neden yazılır (`GEN.INPUT`). Her ihracat kuralı kendi değeriyle, GESBAGLANTI ayarı ayrıca
  denetlenir (değeri boş kural ayarı kullanır); özet satırında en küçük sınır yazılır. GESBAGLANTI
  ihracat sınırı ayarı kural satırından bağımsız denetlenir: `TR.IHRACAT` kapalıysa ya da kullanıcı kümesinde ihracat sınırı satırı yoksa da aşımda `GEN.EXPORT` (hata) verilir.
- **Trafo payı**: eviricilerin ΣSr'si bağlı oldukları trafonun gücüyle karşılaştırılır; kapalı kuplajla paralel çalışan trafolar birlikte
  alınır, en yüksek oran yazılır. Evirici bağlı trafonun Sr'si girilmemişse sonuç "uygun" değil **kontrol edilemedi** olur.
- **Sr girilmemiş evirici** (açıksa): hesapta yer almaz; ona bağlı denetimler "uygun" değil **kontrol edilemedi** olur, kesin aşım aşım olarak
  kalır. Kapalı evirici sayılmaz.
- **Bağlantı noktası S"k,min** (kullanıcı tanımlı oran denetimleri): OG'de S"kQ; AG şebekede kaynak S"kQ; bara seçilmişse
  üretimsiz en küçük I"k3 ile `√3·Un·I"k`.

## Kural kümesi (`data/regs/tr-lisanssiz.json`)

Biçim `voltcad-regs` sürüm 1: `{id, name, status, verify, date, sources[], notes[], checks[]}`. Denetim satırı:
`{id, kind, enabled, value, unit, severity, label, dayanak, madde, durum, level?, note?}`.

| Kimlik | Tür | Varsayılan | Durum |
|---|---|---|---|
| `TR.1F.MAX` | Tek fazlı bağlantıda en büyük güç (evirici anma gücü Sr ile; ayarlanan P / cos φ değil) | 10 kW | kullanıcı doğrulamalı |
| `TR.AG.MAX` | AG'den bağlanabilen en büyük güç (bağlantı gerilim seviyesi eşiği; toplam kurulu güç ΣSr) | **boş** — kullanıcı girer | kullanıcı doğrulamalı |
| `TR.TRAFO.PAY` | Trafo gücünden üretime ayrılan pay | %50 | kullanıcı doğrulamalı (örnek) |
| `TR.DU.AG` / `TR.DU.OG` | Gerilim yükselmesi | %3 / %2 (Avrupa uygulamalarındaki tipik değerler) | kullanıcı doğrulamalı |
| `TR.U.MAX` / `TR.U.MIN` | Baranın en yüksek / en düşük gerilimi | %110 / %90 (EN 50160 4.2.2, doğrulanmalı) | mühendislik varsayımı |
| `TR.TERS.TRAFO` | Trafoda ters güç | %100 Sr | mühendislik varsayımı |
| `TR.IHRACAT` | Şebekeye verilebilen güç | **boş** — bağlantı anlaşması | kullanıcı doğrulamalı |
| `TR.BAG.ORAN` | Bağlanabilirlik oranı | kapalı, boş | kullanıcı tanımlı |
| `TR.RES.SK` | Kısa devre gücünden pay | kapalı, %5 (RES uygulaması, EMO ikincil kaynağı) | kullanıcı doğrulamalı |

- Dayanak: Elektrik Piyasasında Lisanssız Elektrik Üretim Yönetmeliği (RG 12.05.2019 / 30772 ve değişiklikleri) ve
  bağlantıya ilişkin usul ve esaslar. **Madde numaraları doğrulanmadı** ("doğrulanmalı"); yönetmelik metni kopyalanmadı.
- 2025-11 ve 2026-04 yönetmelik değişiklikleri ile 2026 tarihli EPDK kararları birincil kaynaktan açılamadı; hiçbir değer
  bunlara dayandırılmadı.
- "Bağlanabilirlik oranı" için alan raporlarındaki Ik3/In tanımı doğrulanamadığından formül adıyla kodlanmadı; kullanıcı
  tanımlı oran olarak durur (varsayılan kapalı).
- Değeri boş açık denetim `GEN.REG.UNSET` ("kontrol edilemedi") üretir. Hesap raporunun sonucunda bu denetimler eksik girdi sayılmaz, "isteğe bağlı sınır değeri girilmediği için kontrol edilemeyen koşullar" satırında adlarıyla yazılır. Değeri girilmiş ama kaynak verisi (trafo Sr, uk ya da S"kQ) olmadığı için sonuçlanmayan denetim ise "kontrol edilemedi" sayılır. Kullanıcı değişiklikleri `project.ext.gridconn.regs`
  içinde `{id: {value, enabled}}` olarak saklanır; GESKURAL ile yüklenen küme `customRegs` olarak saklanır.

## Bulgular (kural paketi `gridconn`)

| Kod | Şiddet | Anlam |
|---|---|---|
| `GEN.NONE` | bilgi | Ağ modelinde FV / depolama yok |
| `GEN.INPUT` | kontrol edilemedi / uyarı / bilgi | Eksik veri (Sr, bara, S"kQ min, bilinmeyen PCC barası) |
| `GEN.ISLAND` | hata | Evirici şebeke (gerilim kaynağı) ile aynı adada değil — ada işletmesi yok sayılır |
| `GEN.LF` | hata | Yük akışı yakınsamadı / tekil; bu durumda gerilim, ters güç ve ihraç denetimleri "kontrol edilemedi" olur |
| `GEN.DU.PCC` | kural şiddeti | Bağlantı noktası gerilim yükselmesi sınırı aşıldı |
| `GEN.U.MAX` / `GEN.U.MIN` | kural şiddeti | Bara gerilimi üst (üretim) / alt (şarj) sınır dışı |
| `GEN.REV.TRAFO` | bilgi | Trafo / kaynak üzerinden ters güç |
| `GEN.REV.LOAD` | kural şiddeti | Ters güçte (ya da şarjda) trafo yüklenme sınırı aşıldı |
| `GEN.REV.FEEDER` | bilgi | Dalda güç yönü dönüyor |
| `GEN.FEED` | hata | Üretimde ya da şarjda ana şalterin / besleme korumasının In değerinden büyük akım (cetvel korumayı yalnız yükten seçer) |
| `GEN.SYMP` | uyarı | Sempatik açma göstergesi |
| `GEN.BLIND` | bilgi | Kör bölge payı ≥ %10 |
| `GEN.ICN` / `GEN.ICN.PRE` | hata / uyarı | Kesme kapasitesi (üretimle / üretimsiz de) aşıldı |
| `GEN.EXPORT` | kural şiddeti | İhracat sınırı aşıldı |
| `GEN.REG` / `GEN.REG.UNSET` | kural şiddeti / kontrol edilemedi | Diğer kural kümesi denetimleri |

Bulgular yalnız proje GESBAGLANTI ile yapılandırılmışsa (`project.ext.gridconn`) ve modelde üretim kaynağı varsa
üretilir; kimlikler kod + bara + kural kimliğinden kararlıdır (yok sayma listesi çalışır). Pano baraları (`P:<pano>`)
bulgunun pano başvurusuna yazılır.

## Nerede saklanır

- Ayarlar pano projesiyle `.vcad` dosyasında saklanır. Çizim nesnesi üretmez, DXF'e yazılmaz.
- Kaynaklar (FV / depolama: Sr, Ur, Ik sınırı, bara, giriş şalteri) AGMODELI verisidir.
- Kısa devre ayarları KISADEVRE'den, yük akışı ayarları YUKAKISI'dan (`project.ext.loadflow`) okunur.

## Ext API

```js
import { registerGridConnSource, gridConnResult } from '../ext-api.js';
const A = gridConnResult({ settings: { minLoad: 10 } }); // assessDg çıktısı ya da null
```

Sonuç yapısı (`assessDg`): `{settings, lf, regs, mode, dg[], cases{ref, maxgen, normal, charge?}, buses[{id, name, Uref, Ugen,
rise, Unormal, Ucharge, R, X}], pcc{id, name, level, rise, lv, approx, mv, dP, dQ, Z}, reverse{sources[], branches[]},
protection[], sc{buses[{Ik3a, Ik3b, dIk, Ik3conv, convShare, Icn, okBefore, okAfter, contrib[]}]}, export{P, Q, limit, why, others[]},
checks[], issues[], counts, totals}`.

## Varsayımlar ve sınırlar

- Kararlı hal, temel frekans; evirici kontrol dinamiği, Q(U) / P(U) eğrileri, aktif güç azaltma ve flicker bu
  hesapta modellenmez. Q(U) etkisi sabit cos φ ile yaklaşık denenebilir.
- Kompanzasyon kondansatörleri (YUKAKISI kompanzasyon kayıtları) bu çalışmaya katılmaz; en düşük yükte kondansatör
  gerilimi ayrıca yükseltebilir.
- OG ağı modellenmez; OG bağlantı noktası yükselmesi tek empedanslı (S"kQ) doğrusal yaklaşımdır. OG dağıtım fiderindeki
  diğer üretim / yük ve kademe değiştirici dikkate alınmaz.
- Tek gerilim seviyesi (AG) varsayılır; ayrı OG baraları ve trafo kademe denetimi yoktur.
- Evirici kısa devre katkısı üretici verisidir; negatif bileşen ayrıntısı yoktur (<!-- geliştirici -->shortcircuit.js <!-- /geliştirici -->`Ilimit1` kaynak ayarı
  kullanılabilir). Tek faz evirici katkısı simetrik arızada güvenli taraf üst sınırıyla (üç faza birden) alınır.
- Sempatik açma ve kör bölge yalnız göstergedir; koruma ayarı koordinasyonu TCC / seçicilik birimiyle yapılır.
- FV DC tarafı (Voc, string, DC koruma) burada hesaplanmaz: `STRING` ve `GESDC` komutlarını kullanın.
- Bağlantı ön değerlendirmesi mühendislik yardımcısıdır; TEİAŞ / EDAŞ bağlantı görüşünün, resmî başvuru formlarının ve
  yetkili mühendis onayının yerine geçmez.

- Projede STRING tasarımı varsa ağ modelindeki FV kaynaklarının toplam Sr değeri tasarımların evirici gücüyle karşılaştırılır. Hiçbir tasarım birleşimi %1 içinde tutmuyorsa `GEN.INPUT` (kontrol edilemedi) yazılır.
