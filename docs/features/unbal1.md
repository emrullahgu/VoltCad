# Dengesiz 3 faz yük akışı, aşama 1 — radyal, abc (Dalga 3A unbal1)

Radyal dağıtım ağını **abc faz koordinatlarında** ileri-geri süpürme (merdiven) yöntemiyle çözer: her düğümde faz
gerilimleri (genlik, açı, pu), nötr gerilimi, simetrili bileşenler ve **gerilim dengesizliği VUF = |V2|/|V1|**; her dalda
faz akımları, **nötr akımı**, güç ve kayıp. Hat empedansı istenirse iletken geometrisinden **değiştirilmiş Carson
denklemleri + Kron indirgemesi** ile türetilir. Tek fazlı ve faz-faz yükler, Dyn / YNyn trafolar ve sabit kademeli
regülatör desteklenir.

<!-- geliştirici -->Kaynak: Dalga 3 planı §2.2 "unbal1"; "Diğer araçlar" araştırma belgesi §2.1 ve §8.2 "Dengesiz 3 faz akış, aşama 1".<!-- /geliştirici -->
Aşama 2 (Newton-Raphson, gözlü ağ, π hat bağlantı grupları, OLTC/regülatör denetimi, IEEE 34) yoktur.

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/net/linecalc.js` | Carson ilkel matrisi, Kron indirgemesi, havai hat (`overheadLine`), eş merkezli nötrlü kablo (`concentricCable`), potansiyel katsayılarıyla şönt admitans, simetrili bileşen ↔ faz matrisi, `lineFromSpec` |
| `src/net/unbal.js` | Çözücü `solveUnbalanced`, sonuç `summarizeUnbal`, yük elemanları / ZIP, trafo modeli `xfModel`, mevcut yük akışı ağından dönüşüm `fromLfNetwork`, ayarlar, bulgular `ubFindings`, CSV |
| `src/net/unbalrun.js` | Ağ modeli + işletme modu üzerinde tam çalıştırma `runUnbalanced` (isteğe bağlı mevcut yük akışıyla karşılaştırma) |
| `src/net/model.js` | **[sıcak dosya, eklemeli]** `doc.net.lines` (dal faz bağlantısı + hat tanımı), `doc.net.loadConn` (yük faz bağlantısı); yük düğümünde `conn`, dalda `phases` / `line` |
| `src/ext/unbal.js` | DENGESIZAKIS sekmesi, CSV, elektrik raporu bölümü, kural paketi `unbal`, sağlayıcı, LISP |
| `src/ext-api.js` | `// ---- d3a/unbal1 ----` bloğu: `registerUnbalProvider`, `unbalResult` |
| `tests/unbal1.test.js` | IEEE 4 / 13 düğüm doğrulaması, mevcut yük akışıyla eşdeğerlik, kapalı biçim, trafo, topoloji, model.js kalıcılığı |
| `tests/unbal1-linecalc.test.js` | Carson + Kron, IEEE 13 konfigürasyon 601–606 matrisleri |
| `tests/unbal1-ext.test.js` | Komutlar, sekme, doc.net yazımı / geri alma, CSV, rapor, kurallar, sağlayıcı, LISP |
| `tests/unbal1-fixtures.js`, `tests/unbal1-build.js` | IEEE test fiderlerinin girdi ve yayımlanmış sonuçları (kendi sayısal fikstürümüz), ağ kurucular |
| `tools/validate/unbal/README.md` | Doğrulama verisinin kaynağı ve karşılaştırma notları |

## Komutlar

| Komut | Diğer adlar | İşlev |
|---|---|---|
| `DENGESIZAKIS` | `DENGESİZAKIŞ`, `DENGESIZAKIM`, `UNBALFLOW`, `UNBALANCEDFLOW` | Sağ paneldeki "Dengesiz akış" sekmesini açar ve hesaplar (etüt ayarlarını projede oluşturur) |
| `DENGESIZAKISCSV` | `DENGESİZAKIŞCSV`, `UNBALFLOWCSV` | Sonuçları CSV (noktalı virgül, ondalık virgül) olarak kaydeder |

`Hesap` menüsünde "Dengesiz 3 faz yük akışı (faz gerilimi, nötr akımı, VUF)" öğesi vardır.
"Dengesiz akış sonuçları (CSV)…" `Hesap → Sonuç listeleri (CSV / XLSX)` menüsünde ve üst çubuktaki **Dışa aktar ▾** düğmesindedir. LISP: `(vc:unbal-vuf "ADP")` → VUF [%], `(vc:unbal-bus "ADP")` →
`(Ua Ub Uc)` [V], `(vc:unbal-in "B:ADP/→TP-1")` → dal nötr akımı [A].

### Sekme

- **Ayarlar**: işletme modu (boş: YUKAKISI'nın modu), VUF sınırı (başlangıç %2), faz gerilim bandı (%90–%110), nötr akımı
  uyarı eşiği (en büyük faz akımının %50'si), frekans (Carson için, 50 Hz), rapora ekleme.
- **Sonuç**: yakınsama, toplamlar, mevcut yük akışıyla en büyük fark (pu); düğüm gerilimleri (Ua/Ub/Uc ∠, pu, VUF, V0, Vn),
  dallar (Ia/Ib/Ic, IN, |ΣI|, P, kayıp), yükler (bağlantı, en düşük gerilim, P, IN), bulgular.
- **Yük faz bağlantısı**: devre başına `abc`, `L1-N`, `L2-N`, `L3-N`, `L1-L2`, `L2-L3`, `L3-L1`; 3F yük için üçgen
  (varsayılan; YUKAKISI ile aynı) ya da yıldız (nötr akımı çeker). Boş: pano cetvelindeki faz.
- **Hat tanımı**: dal başına fazlar, model (kablo R/X · simetrili bileşen R1/X1/R0/X0 · havai hat geometrisi · eş merkezli
  nötrlü kablo · faz matrisi), uzunluk (boş: pano kablo uzunluğu), nötr (topraklı = Kron / açık nötr — yalnız havai hat geometrisinde), "trafo" seçeneği
  (dal Dyn11 / Dyn1 / YNyn0 transformatör olarak modellenir: Sn, uk, Pk, Uh, Ul, kademe; tanım geçersizse dal açık sayılır ve
  hata bildirilir — kablo modeline düşülmez). Geometri, kablo ve matris verisi
  JSON olarak girilir; alandaki yer tutucu biçim **kurgusal** örnektir.

## Veriler (`src/net/model.js`, geriye uyumlu)

`doc.net` (`.vcad` docExt.net) iki isteğe bağlı alan kazanır; eski dosyalarda yoktur ve boş nesne olarak okunur:

```js
lines: { [dalId]: { phases?: 'abc'|'ab'|'ac'|'bc'|'a'|'b'|'c', type?: 'cable'|'seq'|'geometry'|'cn'|'matrix', L?: m,
                    R1?, X1?, R0?, X0?: Ω/km, B1?: µS/km, neutral?: 'kron'|'open', shunt?: false,
                    geom?: overheadLine girdisi, cn?: concentricCable girdisi, Z?: 3×3 Ω/km, Y?: 3×3 S/km,
                    xf?: { conn: 'Dyn11'|'Dyn1'|'YNyn0', Sn kVA, Uh V, Ul V, uk %, Pk kW | R %, X %, tapPct % } } }
loadConn: { [yükId]: { conn?: 'abc'|'a'|'b'|'c'|'ab'|'bc'|'ca', wiring?: 'Y'|'D' } }
```

Model kurulurken yük düğümleri `conn` (cetvel fazından: `3F` → `abc`, `L2` → `b`; `loadConn` önceliklidir), `wiring`,
`connSet`; dallar `line` ve `phases` alanını alır. Modelde artık olmayan kayıtlar `staleLine` / `staleLoadConn` bilgi
bulgusu üretir. Yazım tek geri alma adımıdır. Proje eklenti verisi `project.ext.unbal` yalnız etüt
ayarlarını tutar. DXF'e bir şey yazılmaz (çizim nesnesi yok).

## Yöntem ve bağıntılar

Kaynak: W. H. Kersting, *Distribution System Modeling and Analysis* (bl. 4 hat empedansı, bl. 5 şönt admitans,
bl. 8 trafo, bl. 9 yükler, bl. 10 süpürme) — yöntem; metin ve kod kopyalanmadı. Carson (1926) toprak dönüşlü hat teorisi.

**Değiştirilmiş Carson** (Ω/km; GMR, D metre; ρ Ω·m; f Hz; G = 10⁻⁴ Ω/km):

- z_ii = r_i + π²·f·G + j·4π·f·G·[ln(1/GMR_i) + 6,49038 + ½·ln(ρ/f)]
- z_ij = π²·f·G + j·4π·f·G·[ln(1/D_ij) + 6,49038 + ½·ln(ρ/f)]

(ft/mil biriminde sabit 7,6786; 60 Hz, 100 Ω·m için 0,0953 + j0,12134·(ln(1/GMR) + 7,93402) Ω/mil.)

**Kron indirgemesi** (nötr her iki uçta topraklı): Z_abc = Z_ij − Z_in·Z_nn⁻¹·Z_nj; nötr iletken akımı I_n = t_n·I_abc,
t_n = −Z_nn⁻¹·Z_nj. Açık nötr seçilirse ilkel Carson matrisinden 4×4 (a, b, c, n) kurulur (`kron: false` otomatik) ve nötr gerilimi izlenir
(yalnız kaynakta topraklı). Bu yalnız **tek nötr iletkenli havai hat geometrisinde** mümkündür: Kron indirgenmiş, simetrili
bileşen (R0/X0) ve kullanıcı faz matrisleri nötr/toprak dönüşünü zaten içerir; üzerine nötr Zn eklemek dönüş empedansını
iki kez sayar. Bu modellerde (ve eş merkezli nötrlü kablo, nötrsüz ya da çok nötrlü geometride) "açık nötr" uyarıyla yok sayılır ve 3×3 kullanılır; arayüz seçeneği yalnız geometri modelinde gösterir.

**Eş merkezli nötr**: GMR_cn = (GMR_s·k·R^(k−1))^(1/k), r_cn = r_s/k; faz–kendi nötrü R, faz–komşu nötrü
(D^k − R^k)^(1/k), nötr–nötr D. Şönt: y = j·ω·2π·ε0·εr / [ln(R/RD_c) − (1/k)·ln(k·RD_s/R)] (εr = 2,3).

**Havai hat şönt admitansı**: P_ii = ln(S_ii/RD_i)/(2πε0), P_ij = ln(S_ij/D_ij)/(2πε0) (görüntü yöntemi), Kron, C = P⁻¹,
Y = jωC. Toplam Y iki uca Y/2 olarak düğüm enjeksiyonu yapılır.

**Simetrili bileşenden**: Z_s = (2Z1 + Z0)/3, Z_m = (Z0 − Z1)/3 (tam çaprazlanmış hat).

**Süpürme**: düğüm gerilimi [Va, Vb, Vc, Vn]. Geri: dal akımı = alt ağaç yük/şönt akımları; pano eşzamanlılık katsayısı ks
YUKAKISI ile aynı biçimde baranın giriş dalına uygulanır. Topraklı düğümde (Kron hattı, trafo AG yıldız noktası) nötr
akımı toprağa verilir. İleri: hat V_alt = V_üst − Z·I; trafo V_p = (V_x − V_y)/n − Zt·I_p; regülatör
V = (1 + 0,00625·kademe)·V (sabit kademe). Yakınsama: max |ΔV| ≤ 10⁻⁹·U_kaynak.

**Trafo bağlantıları** (AG fazı ← YG uç çifti): YNyn0 a ← A−N (n = U_YG/U_AG); Dyn1 a ← A−C (AG 30° geri, ANSI);
Dyn11 a ← A−B (AG 30° ileri, IEC dağıtım trafosu); Dyn için n = U_YG,hat/U_AG,faz. Zt = (R% + jX%)·U_AG²/Sn (AG tarafı,
faz başına); R%/X% yoksa uk ve Pk'den. Pk ile uk bağdaşmıyorsa (100·Pk/Sn ≥ uk) model kurulmaz, uyarı verilir. YG akımı I_x += I_p/n, I_y −= I_p/n (Dyn'de YG hattında sıfır bileşen yoktur).

**Yükler** (ZIP): sabit güç I = conj(S/V); sabit akım |I| = |S|/Un, ∠I = ∠V − φ; sabit empedans I = V·conj(S)/Un².
Yıldız elemanı Vp − Vn, üçgen elemanı Vp − Vq gerilimine bağlıdır. Kondansatörler sabit empedanslı, ks dışı yüklerdir.

**Dengesizlik**: V0, V1, V2 = A⁻¹·V_abc; VUF = |V2|/|V1| faz-faz gerilimlerinden (sıfır bileşenden bağımsız; IEC 61000-4-30
tanımı). EN 50160:2010 §4.2.5 AG sınırı (%2, 10 dk ortalamaların %95'i) yalnız bilgi amaçlı başlangıç eşiğidir; ölçüm
değil, kararlı hal hesap değeridir. Bilgi: LVUR (en büyük faz-faz sapması / ortalama) da sonuçta vardır.

## Mevcut yük akışıyla ilişki

Hat tanımı verilmemiş dallar YUKAKISI ile **aynı fiziksel modelde** kalır: faz ve nötr kablo R/X'i, açık nötr, karşılıklı
empedans yok (Z4 = diag(Z, Z, Z, Zn)); 3F yük üçgen eşdeğeri, 1F yük faz-nötr; kaynak EMK + iç empedans. Bu durumda iki
çözücü aynı ağda aynı sonucu verir (test: 10⁻⁹ pu; sekmede "mevcut yük akışıyla en büyük fark"). Hat tanımı, yük
bağlantısı ya da trafo dalı eklendiğinde dengesiz akış daha ayrıntılı modeldir; YUKAKISI değişmez (geri dönüş korunur).

YUKAKISI ayarlarındaki **kompanzasyon** kayıtları (`comp`) dengesiz akışa da aynen taşınır: devredeki güç Qsw (sabit ya da
otomatik kademe seçimi) YUKAKISI sonucundan alınır ve bara üzerinde sabit empedanslı, üçgen bağlı 3F kondansatör yükü
(`CAP:<bara>`, ks dışı) olarak eklenir. "Mevcut yük akışıyla en büyük fark" karşılaştırması da kondansatörlü aynı ağda yapılır.

## Doğrulama

| Durum | Kabul | Gerçekleşen |
|---|---|---|
| IEEE 4 düğüm, YNyn0, dengeli / dengesiz yük, düğüm 2–4 gerilimi | ±%0,5 | ≤ %0,03; açı ≤ 0,1° |
| IEEE 4 düğüm, Dyn1 (step-down), dengeli / dengesiz; düğüm 2 faz-faz | ±%0,5 | ≤ %0,03; açı ≤ 0,1° |
| IEEE 13 düğüm (regülatör kademeleri 10/8/11, yayılı yük yarı yarıya iki uçta), 14 düğüm × faz | ±%0,5 | ≤ %0,02; açı ≤ 0,1° |
| IEEE 13, yayılı yük 1/3 noktasında / ortada / hat matrisleri Carson + Kron ile türetilmiş | ±%0,5 | ≤ %0,15 |
| IEEE 13 dal akımları (671–692, 692–675, 684–652, 684–611, 632–645) | ±%0,5 | sağlandı |
| IEEE 13 konfigürasyon 601–606 faz matrisi (Carson + Kron, eş merkezli nötr) | ±%0,2 | sağlandı |
| Dengeli / dengesiz 1F yük, kablo modeli: YUKAKISI ile | 10⁻⁹ pu | sağlandı |

<!-- geliştirici -->Referans değerler IEEE PES Dağıtım Sistemi Analizi Alt Komitesi radyal test fiderlerinin yayımlanmış sonuçlarından kendi
sayısal fikstürümüz olarak `tests/unbal1-fixtures.js`'e yazılmıştır (ayrıntı: `tools/validate/unbal/README.md`).<!-- /geliştirici -->

## Kabuller ve sınırlar

- Yalnız **radyal, ada başına tek kaynaklı** ağ (elektrikçe ayrı adalar kendi kaynağıyla ayrı ayrı çözülür, toplamlar birleştirilir): göz oluşturan dal açık kabul edilir ve `UB.TOPOLOJI` hatası verir; birden fazla
  enerjili kaynağın paralel çalıştığı adada ilki kullanılır ve hata verilir. Gözlü ağ, paralel kaynak, NR çözücü, bağlantı grubu π modeli yoktur.
- Regülatör sabit kademelidir (otomatik kademe denetimi / LDC yok). Trafo boşta kayıpları ve mıknatıslanma akımı ihmal.
- Desteklenen trafo bağlantıları YNyn0, Dyn1, Dyn11 (AG topraklı yıldız). Açık üçgen, Yd, Dd, merkez uçlu tek faz yok.
- Yükler kararlı hal ZIP modelidir; motor / evirici dinamiği yok. ks eşzamanlılığı YUKAKISI ile aynı tasarım kabulüdür.
- Carson seri açılımının ilk terimleri (değiştirilmiş Carson) kullanılır; toprak özdirenci varsayılan 100 Ω·m, kullanıcı
  geometride `rho` ile değiştirebilir. Kablo zırhı / ekranı (bant ekran) ayrıca modellenmez; gerekirse faz matrisi girilir.
- Hat şönt admitansı yalnız geometri / eş merkezli kablo / matris / B1 verisinde vardır; kablo R/X modelinde yoktur.
- Sonuçlar tasarım kontrolüdür; ölçüm ve şebeke işletmecisi verisi esastır. Hiçbir üretici kütüphanesi, eğrisi ya da
  biçimi kopyalanmamıştır; JSON yer tutucuları kurgusaldır.

## Sonraki birimler için

- `unbalResult({mode?, settings?})` (ext-api) → `runUnbalanced` çıktısı (`S.nodes`, `S.branches`, `S.loads`, `issues`).
- `runUnbalanced({M, mode, settings, lfSettings, lookup, panelRes, compare})` saf mantıktır (DOM yok).
- Kural paketi `unbal`: `UB.VUF`, `UB.GERILIM`, `UB.NOTR`, `UB.YAKINSAMA`, `UB.TOPOLOJI`, `UB.VERI` (yalnız DENGESIZAKIS kullanılmış projede çalışır).
