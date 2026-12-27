# Seyrek karmaşık çözücü, çözücü işçisi, ağ dışa aktarımı ve doğrulama koşumu (Dalga 2e-3)

Ağ hesaplarının (yük akışı, kısa devre Z-bus; sonraki birimlerde harmonik ve motor kalkışı) ortak sayısal çekirdeği:
karmaşık aritmetik, seyrek LU, Y-bus yük akışı, ana iş parçacığını kilitlemeyen işçi ve ağı OpenDSS / pandapower /
MATPOWER'a aktaran **tek** dışa aktarıcı. Araştırma belgesi: `docs/arastirma/2026-12-01-diger-araclar-entegrasyonu.md`
bölüm 2.2.3 ve 8.1 (2e-3).

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/net/cplx.js` | Karmaşık aritmetik: `CVec` (Float64Array çifti), Smith bölmesi, `{re, im}` ↔ `{R, X}` dönüştürücüler |
| `src/net/sparse.js` | CSC/CSR kurulum, RCM ve en küçük derece sıralaması, sol-bakışlı LU (`luFactor`, `luSolve`, `refactor`), Z-bus görünümü (`zbusView`, `zSolveLU`) |
| `src/net/lfybus.js` | Y-bus + seyrek LU yük akışı (`solveLoadFlowY`) — `solveLoadFlow` ile aynı girdi / çıktı |
| `src/net/solverops.js` | İşçi ve satır içi yedeğin ortak işlem kaydı (`lf`, `solve`, `zbus`, `bench`, `ping`; `registerSolverOp`) |
| `src/net/solver.worker.js` | Modül işçisi (mesaj protokolü) |
| `src/net/solver.js` | Söz (Promise) API'si: `createSolver`, `sharedSolver`, `runInline` (işçi yoksa / çökerse yedek) |
| `src/net/synth.js` | KURGUSAL sentetik ağ üreteci ve ölçüm planı (`runBench`) |
| `src/export/net/core.js` | Tek ara model **vcnet** (`buildVcnet`), ad sadeleştirme, sayı biçimi |
| `src/export/net/dss.js`, `pandapower.js`, `matpower.js`, `index.js` | Biçim yazıcıları ve giriş (`exportNet`, `vcnetFromModel`, `NET_FORMATS`) |
| `src/ext/netsolver.js` | Arayüz: AGEXPORT, AGCOZUCU, NETZBUS, LISP |
| `tools/validate/` | `make_cases.mjs`, `lf_compare.py` (OpenDSS / pandapower ile isteğe bağlı karşılaştırma), README |
| `tools/bench/sparse.mjs` | Ölçüm planı (100 / 1 000 / 10 000 bara) ve yoğun Gauss karşılaştırması |
| `tests/netsolver*.test.js` | Doğruluk (yoğun çözüme ve mevcut çözücülere karşı), dışa aktarıcı yapı + anlam, işçi protokolü, arayüz |

Paylaşılan dosyalarda yalnız iki küçük ekleme vardır: `src/net/loadflow.js` (`LF_SOLVERS` kaydı ve `solver` ayarı) ve
`src/net/sczbus.js` (`setZbusBackend` / `zSolveLDL`). Varsayılan davranış değişmez.

## Komutlar

| Komut | Takma adlar | İş |
|---|---|---|
| `AGEXPORT` | `AGDISAKTAR`, `AGDIŞAKTAR`, `NETEXPORT` | Ağ modelini seçilen işletme modunda dışa aktarır: OpenDSS `.dss`, pandapower `.py`, MATPOWER `.m`, vcnet `.json` ya da dördü birden. "VoltCAD sonuçlarını göm" açıkken VoltCAD gerilimleri ve kaynak güçleri vcnet'e (ve pandapower betiğine) yazılır. "Dışa aktar ▾" menüsünde de vardır. |
| `AGCOZUCU` | `AGÇÖZÜCÜ`, `NETSOLVER` | Yük akışı yöntemi (geri/ileri süpürme ↔ Y-bus seyrek LU), kısa devre Z-bus arka ucu (NETZBUS) ve **Ölç** düğmesi (sentetik 100 / 1 000 / 10 000 bara; arka plan işçisinde çalışır, arayüz donmaz). |

Sistem değişkeni **NETZBUS** (kullanıcı kapsamı): `0` yerleşik pivotsuz LDLᵀ, `1` seyrek LU (kısmi pivotlu), `2` otomatik
(LDLᵀ; çözülemezse LU) — varsayılan `2`. Otomatik kip yalnız LDLᵀ'nin başarısız olduğu durumda (ör. negatif reaktanslı
kondansatör dalları içeren harmonik ağı) farklı davranır; kısa devre sonuçları değişmez.

LISP: `(vc:netexport "dss")`, `(vc:netexport "matpower" "Mod adı")` → dışa aktarım metni (bilinmeyen biçim → nil).

## Saklama

- Dışa aktarım tercihleri (biçim, sonuç gömme, mod): proje eklenti verisi `project.ext.netsolver` (.vcad "panels" ve
  tarayıcı proje kaydı).
- Yük akışı yöntemi: YUKAKISI ayarları `project.ext.loadflow.solver = 'ybus'` (varsayılan süpürme için alan yazılmaz;
  eski projeler değişmez).
- NETZBUS: kullanıcı tercihi (sistem değişkeni deposu). DXF'e bir şey yazılmaz (çizim nesnesi üretilmez).

## Seyrek LU

- **Depolama**: CSC (sütun sıkıştırılmış; `colPtr`, `rowIdx`, `re`, `im`). `SparseBuilder` aynı konuma eklenenleri
  toplar; `addImpedance(i, j, z)` Y-bus damgası (j < 0 → şönt).
- **Sıralama** (A + Aᵀ örüntüsü üzerinde simetrik permütasyon): `amd` en küçük derece (yok etme grafiği, belirlenimci
  eşitlik bozma) — radyal (ağaç) ağda **dolgu sıfır**; `rcm` ters Cuthill–McKee; `natural`.
- **Ayrıştırma**: sol-bakışlı (Gilbert–Peierls) LU. Her sütunda önce L grafiğinde DFS ile erişim kümesi (topolojik
  sıra), sonra seyrek üçgen çözüm. Pivot: eşik kısmi pivotlama, köşegen tercihli (|a_kk| ≥ τ·max ise köşegen; τ = 0,1).
  `A·Q = P'·L·U`. Tekil matris (pivot ≤ 10⁻¹³·max|aij|) → `SingularError`.
- **Faktör yeniden kullanımı**: `refactor(F, A')` aynı örüntülü yeni değerlerde simgesel analizi ve pivot sırasını
  korur (frekans taraması, kademe / sıcaklık değişimi). Örüntü dışı eleman ya da küçülen pivot → `false` (tam ayrıştırma).
- <!-- geliştirici -->**Z-bus görünümü**: `zbusView(F)` → `{get(i, j), diag(i), col(j)}`; `src/net/sczbus.js` `zSolve` ile aynı arayüz.<!-- /geliştirici --> Tam
  ters alınmaz; köşegen için geri yerine koyma ilgili sıraya kadar yapılır, sütunlar önbelleğe alınır.

Yöntem kaynakları (yalnız yöntem, kod sıfırdan yazıldı): Gilbert & Peierls 1988; George & Liu 1981 (RCM, en küçük
derece); Davis 2006 (seyrek doğrudan yöntemler).

## Y-bus yük akışı (`solver: 'ybus'`)

Model <!-- geliştirici -->`src/net/loadflow.js` ile aynıdır (docs/features/loadflow.md): <!-- /geliştirici -->her iletken (L1, L2, L3, N) ayrı ağdır, dallar
arasında karşılıklı kuplaj yoktur. Bu nedenle iki Y matrisi yeter: faz (Z) ve nötr (Zn); her biri bir kez ayrıştırılır.

- Kaynak: `Zs ≠ 0` → Norton eşdeğeri (şönt `1/Zs`, enjeksiyon `E/Zs`); `Zs = 0` (AVR'li jeneratör, evirici) → faz
  gerilimi sabit (Dirichlet). Kaynak yıldız noktası topraklı: kaynak düğümünde `Vn = 0`.
- Sıfır empedanslı dallar (kuplaj, kablo verisi olmayan dal) birleşim-bul ile **süper düğüme** birleştirilir; akımları
  süper düğüm içinde KCL ağacıyla bulunur (Y'ye sonsuz admitans girmez). Ağacın kökleri faz iletkenleri için süper
  düğümdeki tüm ideal kaynaklar, nötr için tüm kaynaklardır (çok köklü BFS): her kaynak kendi alt ağacını besler ve iki
  kök arasındaki sıfır dal akım taşımaz. Bu paylaşım matematikte belirsizdir; süpürmenin seçtiği kuralla aynıdır, böylece
  kaynak P/Q ve kuplaj akımı da iki yöntemde aynı çıkar (`tests/netsolver-fix.test.js`).
- Yükler: akım enjeksiyonu; sabit P / I / Z bağıntıları `loadCurrents` ile aynı. Sabit nokta iterasyonu
  `V⁽ᵏ⁺¹⁾ = Y⁻¹·(I_kaynak − I_çekiş(V⁽ᵏ⁾))`, yakınsama `max|ΔV| ≤ tol·|E|`.
- Eşzamanlılık katsayısı ks: süpürmedeki tanım (baranın giriş dalı akımının değişken kısmı ks ile ölçeklenir) düğüm
  çekişlerine çevrilir: `S_k = ks_k·(D_k + Σ S_çocuk)`, `w_k = S_k − Σ S_çocuk + F_k` (D: değişken yük akımları,
  F: sabit). Aynı BFS ağacı kullanıldığından iki yöntem aynı denklemleri çözer.

Sonuç nesnesi `solveLoadFlow` ile aynı alanlara sahiptir (`V`, `Ibr`, `Iout`, `J`, `links` …; ek olarak `solver`,
`stats`); `summarize`, raporlar, KAYIPRAPOR ve CSV değişmeden çalışır. Testlerde iki yöntem radyal, gözlü, paralel
kaynaklı, sıfır empedanslı kuplajlı ve 1 000 baralı ağda yakınsama toleransı içinde aynı sonucu verir.

<!-- geliştirici -->

## Çözücü işçisi

```js
import { createSolver } from './net/solver.js';
const S = createSolver();                          // tarayıcı / Electron: modül işçisi; Node: satır içi
const { R, S: ozet } = await S.run('lf', { net, solver: 'ybus' });
const z = await S.run('zbus', { n, branches: [[i, j, R, X], [k, -1, R, X]], diag: 'all' });
```

Protokol: `{id, op, payload}` → `{id, ok, result}` | `{id, ok: false, error}`. Yük ve sonuç yapılandırılmış klonla
taşınır (Map, Float64Array; işlev yok). İşçi kurulamazsa ya da çökerse bekleyen istekler aynı kodla ana iş
parçacığında tamamlanır; `timeout` ve `terminate` desteklenir. Sonraki birimler (`harm`, `mstart` …)
`registerSolverOp` ile işlem ekler ve modüllerini `solverops.js` sonuna içe aktarır. Kısa devre (`scAnalyze`) ana iş
parçacığında kalır: ağ modeli işlev içerdiğinden klonlanamaz; ağır Z-bus için `zbus` işlemi kullanılır.

<!-- /geliştirici -->

<!-- geliştirici -->

## Ölçüm planı

Araştırma belgesindeki "10⁴ baraya kadar 100 ms" ifadesi kaynaksızdı; ölçüme dönüştürüldü (`node tools/bench/sparse.mjs`,
AGCOZUCU → Ölç). Örnek ölçüm (Node 24, geliştirici dizüstü; sentetik KURGUSAL ağlar, göz oranı %5):

| Bara | Göz dalı | Dolgu (nnz(L+U+D)/nnz(A)) | Ayrıştırma | Çözüm | Yük akışı süpürme / Y-bus |
|---|---|---|---|---|---|
| 100 | 0 | 1,00 | ~1 ms | 0,2 ms | ~4 / ~7 ms |
| 1 000 | 0 | 1,00 | ~5 ms | 0,1 ms | ~19 / ~39 ms |
| 1 000 | 50 | 1,29 | ~3 ms | 0,1 ms | ~30 / ~31 ms |
| 10 000 | 0 | 1,00 | ~21 ms | 1,7 ms | — |
| 10 000 | 500 | 1,87 | ~76 ms | 4,1 ms | — |

Sonuç: 10 000 baralı radyal / zayıf gözlü Y-bus'ın ayrıştırması bu makinede 100 ms altındadır; yük akışının toplam
süresi yük modeli değerlendirmesiyle (iterasyon başına) belirlenir. Küçük radyal ağlarda süpürme daha hızlıdır;
göz sayısı arttıkça (kırılma noktası matrisi yoğun büyür) Y-bus öne geçer. Yoğun Gauss ile aynı sistemde göreli fark
~10⁻¹⁴ (n = 400'de seyrek ~1 ms, yoğun ~280 ms).

<!-- /geliştirici -->

## Ağ dışa aktarımı (tek çekirdek)

Dışa aktarılan ağ, yük akışının çözdüğü ağın **aynısıdır**: `runLoadFlow` → `buildLfNetwork(...).net` (seçilen işletme
modunda yalnız kapalı dallar, YUKAKISI kablo sıcaklığındaki R(θ), aynı yük modelleri) → **vcnet** → biçim yazıcısı.
Birimler: kV (hat), Ω (dal toplamı), kW, kVAr, m. Adlar hedef araçlara uygun hale getirilir (`P:ADP-A` → `P_ADP_A`,
Türkçe harfler sadeleşir, büyük/küçük harf duyarsız benzersiz).

**Tek istisna — eşzamanlılık katsayısı ks:** YUKAKISI varsayılanında pano ks'si baranın giriş dalı akımını ölçekler
(tasarım kabulü; fiziksel bir ağ elemanı değildir). Hedef araçlarda karşılığı olmadığından yükler **anma değerleriyle**
yazılır. Gömülü sonuçların dış araçların çözeceği ağla aynı olması için `vcnetFromModel`, ks'li çözüm verildiğinde aynı
ağı (aynı dallar, yükler, kompanzasyon, aynı çözücü) **ks'siz yeniden çözer** ve o sonucu gömer; MATPOWER PV üreteç Pg'si
de bu çözümden gelir. Dosyalara not düşülür ve `results.diversity = false` yazılır. Bu yüzden gömülü değerler YUKAKISI
tablosundan (ks bara girişinde) farklı olabilir. `buildVcnet` doğrudan ks'li sonuçla çağrılırsa `results.diversity = true`
ve "UYARI" notu yazılır (`lf_compare.py` bu durumda uyarır).

Kullanıcı metinleri (başlık, işletme modu adı, dal / yük adları) yorum satırlarında tek satıra indirilir (satır sonu ve
denetim karakterleri boşluk); pandapower belge dizesinde ters eğik çizgi ve çift tırnak kaçışlanır (`pyDoc`).

| Biçim | Model | Eşleme |
|---|---|---|
| OpenDSS `.dss` | 4 iletkenli dengesiz (VoltCAD ile birebir) | İlk kaynak `New Circuit`, diğerleri `Vsource` (Z1 = Z0 = Zs); dal `Line phases=4 length=1 units=none`, köşegen `rmatrix/xmatrix` [R R R Rn] (karşılıklı terim yok), kapasite yok; nötr kaynak barasında toprağa (düğüm 0). Sıfır empedans → `switch=yes`. 1F yük faz-nötr, 3F yük üçgen; model P→1, Z→2, I→5; `vminpu=0.5` (OpenDSS 0,95 altında yükü sabit empedansa çevirir, VoltCAD çevirmez). |
| pandapower `.py` | Dengeli `runpp` (ve `--3ph` ile `runpp_3ph`) | vcnet JSON betiğe gömülür, ağ kararlı `create_*` işlevleriyle kurulur; `--json` pandapower JSON'u yazar. Kaynak `ext_grid` (+ iç bara ve Zs hattı, çünkü yük akışında ext_grid iç empedansı kullanılmaz). Sıfır empedans → bara-bara anahtarı. Yük modeli Z / I → const_z / const_i yüzdesi (sürüme göre sütun adı). |
| MATPOWER `.m` | Pozitif bileşen (dengeli), birim değer | Bara 1..N; Zs ≠ 0 ise iç bara + Zs dalı; ilk kaynak salınım (type 3), diğerleri PV (Pg = VoltCAD EMK gücü, Vg = \|E\|). Sabit Z yükleri Gs/Bs, sabit akım yükleri sabit güç; 1F yükler bara toplamına (not düşülür). Sıfır empedans → x = 10⁻⁶. Devre dışı kaynak barası type 4. |
| vcnet `.json` | Ara model + isteğe bağlı sonuçlar | Doğrulama koşumunun girdisi |

Dallar arasında karşılıklı empedans ve hat kapasitesi VoltCAD AG modelinde olmadığından yazılmaz.

## Doğrulama

- `tests/netsolver.test.js`: seyrek LU ↔ yoğun Gauss (rasgele seyrek, pivot gerektiren, üç sıralama; artık < 10⁻¹²),
  radyal Y-bus dolgusuz, `refactor`, Z-bus LU ↔ LDLᵀ ↔ yoğun ters, `scAnalyze` LU arka ucuyla aynı (10⁻⁹ göreli),
  Y-bus yük akışı ↔ süpürme (radyal / gözlü / paralel / ideal kaynak / ağ modeli üç işletme modu / 1 000 bara).
- `tests/netsolver-export.test.js`: üretilen MATPOWER case'i ve OpenDSS betiği test içinde **yeniden okunup bağımsız
  çözülür**; VoltCAD gerilimleriyle aynı sonuç (dengeli ağda MATPOWER, dengesiz 4 iletkenli ağda OpenDSS alt kümesi).
  pandapower betiğinde gömülü vcnet birebir; `python` varsa sözdizimi denetlenir ve betik çalıştırılır.
- `tests/netsolver-worker.test.js`: işçi protokolü sahte Worker ile (eşzamanlı istek, hata iletimi, çökme yedeği,
  zaman aşımı, kapatma); Node satır içi yedek.
- `tools/validate/`: gerçek OpenDSS (OpenDSSDirect.py) ve pandapower kuruluysa karşılaştırma (README).

## Varsayımlar ve sınırlar

- Y-bus yük akışı sabit nokta (örtük Z-bus Gauss) yöntemidir, Newton–Raphson değildir: ağır yüklü / zayıf ağda
  süpürmeyle aynı yakınsama sınırlarına sahiptir (yakınsamazsa `lfNotConverged` bulgusu).
- Faz iletkenleri arasında karşılıklı empedans yoktur (VoltCAD AG modeli). Carson/Kron hat empedansı, hat şönt
  admitansı ve YNyn0, Dyn1, Dyn11 trafo bağlantıları yalnız radyal ağlar için `DENGESIZAKIS` komutundadır
  (bkz. [unbal1](unbal1.md)). Gözlü ağda dengesiz trafo bağlantı gruplarının π modeli henüz yoktur.
- Sıfır empedanslı yolla paralellenmiş **farklı EMK'lı ideal** kaynaklarda akım paylaşımı belirsizdir; ilk kaynağın
  gerilimi kullanılır ve `lfIdealParallel` uyarısı verilir.
- Dışa aktarımda: MATPOWER ve pandapower `runpp` dengeli eşdeğerdir; tek fazlı yüklerin dengesizlik ve nötr etkisi
  yoktur. pandapower `runpp_3ph` nötrü çok noktadan topraklı kabul eder (sıfır bileşen R0 = R + 3·Rn yaklaşığı).
  İdeal kaynaklar OpenDSS'te çok küçük iç empedansla yazılır.
- Harici motor köprüsü (OpenDSS / pandapower'ı süreç olarak çalıştırıp sonucu geri okumak) henüz yoktur; bu birim
  yalnız dışa aktarım ve geliştirici doğrulamasını sağlar. PowerFactory DGS biçimi de henüz yoktur.
- Örnek ve sentetik ağlar KURGUSALDIR; hiçbir üretici / araç kütüphanesi verisi içermez.
