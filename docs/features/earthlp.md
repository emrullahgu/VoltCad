# Topraklama yöntem profili (EN 50522 / TR) ve IEC 62305-2 yıldırım risk analizi (Dalga 3, earthlp)

**Ne yapar:**

- **TOPRAKYONTEM** — projenin topraklama yöntemini **tek yerde** seçer (EN 50522, TR Elektrik Tesislerinde Topraklamalar Yönetmeliği ya da yalnız elle UTp). Seçilen profilin izin verilen dokunma gerilimi eğrisi **UTp(tf)** arıza süresine göre **log-log enterpolasyonla** okunur. Eğri noktaları, sürüm, kaynak madde ve **"kullanıcı doğruladı"** bayrağı bu pencerede düzenlenir.
- **TOPRAKAG / Hesap sekmesi "IEEE 80 topraklama ağı"** — eskiden tek bir elle girilen UTp değeri vardı; artık UTp profilden tf'ye göre okunur, **azalma katsayısı r** ile toprak potansiyel yükselmesi **UE = r·IE·ZE** hesaplanır. Elle UTp girilirse eğriden **önce gelir** (geriye uyumlu). UTp kaynağı (profil, sürüm, madde, doğrulama durumu) sonuçta ve elektrik hesap raporunda yazılır.
- **YILDIRIMRISK** — IEC 62305-2:2010 (Ed. 2) ile insan hayatı kaybı riski **R1**'i bileşenleriyle (RA, RB, RC, RM, RU, RV, RW, RZ) hesaplar, kabul edilebilir riskle (RT) karşılaştırır ve R1 ≤ RT sağlayan **en hafif YKS (YKS) sınıfını** önerir. Önerilen sınıf tek tıkla YK penceresine (IEC 62305-3) aktarılır; FV SPD seçimi (GESDC, `src/pv/spd.js`) YKS durumunu bu analizden alır.
- **Kural paketi "earthlp"** — MESAJLAR / KURALDENETIM'de: `TOPRAK.VERI`, `TOPRAK.UTP`, `TOPRAK.DOKUNMA`, `TOPRAK.ADIM`, `TOPRAK.GIRDI`, `TOPRAK.NOT`, `LPR.RISK`, `LPR.CLASS`, `LPR.INPUT`.

> **Mühendislik yardımcısıdır; onaylı hesap değildir.** EN 50522, IEC 62305-2 ücretli standartlardır; bağıntılar yeniden türetilmiş, standart metni ve tabloları belgeye/arayüze kopyalanmamıştır. Sayısal katsayılar `data/` ve kod sabitlerinde **doğrulanmamış** veri olarak durur; tablo ve madde numaraları lisanslı metinden doğrulanmalıdır. Yönetmelik eğrisi (TR) birincil kaynaktan doğrulanamadığı için **boş** dağıtılır. Ürün/yazılım markaları komut ya da arayüz adı olarak kullanılmaz.

## Komutlar

| Komut | Diğer adlar | İş |
|---|---|---|
| `TOPRAKYONTEM` | `TOPRAKYÖNTEM`, `EARTHMETHOD` | Proje topraklama yöntemi, UTp(tf) noktaları, kaynak, doğrulama; önizleme tablosu |
| `TOPRAKAG` | `TOPRAKLAMAAGI`, `EARTHGRID` | (mevcut) IEEE 80 ağı; formda "Topraklama yöntemi (proje)", "Azalma katsayısı r", "Elle UTp" alanları |
| `YILDIRIMRISK` | `YILDIRIMRİSK`, `YKRISK`, `LPRISK` | IEC 62305-2 risk analizi (geniş pencere); Hesap sekmesinde "Yıldırım risk analizi (IEC 62305-2)" |
| `YK` | `YILDIRIM`, `LPS` | (mevcut) merkez pencerede risk özeti ve "Risk analizi (YILDIRIMRISK)" düğmesi |

Menüde Elektrik → Topraklama ve yıldırım, şeritte Hesap → Topraklama ve yıldırım: "Topraklama yöntemi ve UTp(tf) eğrisi…", "Yıldırım risk analizi (IEC 62305-2)…".

## Veriler ve saklama

- **Yöntem seçimi:** `project.ext.earthing = {method: 'en50522'|'tr'|'manual', profiles: {<id>: {noktalar?, surum?, kaynak_madde?, kullanici_dogruladi, dogrulama_tarihi, dogrulayan}}}` (`.vcad` proje verisi). Hiç seçilmemiş projede yöntem yoktur → **eski davranış** (yalnız elle UTp); böylece eski projelerin sonuçları değişmez. Seçim TOPRAKYONTEM'den ya da TOPRAKAG formundan yapılır. TOPRAKYONTEM penceresini açıp kapatmak projeyi değiştirmez: kayıt ancak bir alan (yöntem, noktalar, kaynak, doğrulama) değiştirilince oluşur; "— seçilmedi —" yöntemi boş bırakır.
- **Profil verisi:** `data/regs/earthing/en50522.json`, `data/regs/earthing/tr-topraklama.json` — biçim `voltcad-earthing-utp`, alanlar `{surum, kaynak_madde, kullanici_dogruladi, noktalar: [[tf s, UTp V], …]}`. Dağıtılan dosyalarda `kullanici_dogruladi: false`'tur; doğrulama yalnız projede kullanıcı tarafından işaretlenir. Kullanıcı noktaları girerse dağıtılan noktaların yerine geçer ve doğrulama bayrağı sıfırlanır (yeniden doğrulanmalı).
- **IEEE 80 ağı:** `project.ext.earthgrid` (mevcut) + yeni `rFactor` alanı. <!-- geliştirici -->Saf hesap `src/earthgrid.js ieee80(o)`; yöntem girdisi `o.earthMethod`, `o.earthOverride` (`src/earthing/method.js withEarthMethod`).<!-- /geliştirici -->
- **Risk analizi:** `project.ext.lightning.risk = {input, report}` — `input`: `{NG, RT, special, structure: {L, W, H, Hp, cd}, measures: {lps, peb}, nt, zones: [...], lines: [...]}`. İlk açılışta **kurgusal** örnek veriyle başlar (proje verisi değildir): örnek işaretlidir ve pencere/Hesap sekmesi açılınca projeye **yazılmaz**; kullanıcı ilk alanı değiştirdiğinde girdiler projeye kaydedilir ve işaret kalkar. İşaretli örnek FV SPD / YK hesapları, kural paketi ve "sınıfı uygula" düğmesi tarafından yok sayılır. Bozuk / elle düzenlenmiş `.vcad`'deki `null` bölge ve hat öğeleri atlanır.
- **Saf modüller:** `src/earthing/method.js` (profil, enterpolasyon, UE, bulgu), `src/lightning/risk.js` (risk hesabı, önlem seçimi, `riskOutcome`), `src/rules/earthlp.js` (kural paketi). Arayüz: `src/ext/earthlp.js`; değişen dosyalar `src/earthgrid.js`, `src/ext/earthgrid.js`, `src/ext/lightning.js`, `src/pv/spd.js`, `src/pv/elecdesign.js`.

## Bağıntılar — topraklama

- **UTp(tf), log-log enterpolasyon** (komşu noktalar (t1, U1), (t2, U2)):
  log U = log U1 + (log tf − log t1)·(log U2 − log U1)/(log t2 − log t1).
  tf eğrinin dışındaysa uçtaki değer sabit alınır ve uyarı yazılır (kısa sürede ilk nokta, uzun sürede son nokta). tf boşsa şok süresi ts kullanılır.
  Eğri 10 s'den önce bitiyor ve tf bu uçtan uzunsa UTp yalnız üst sınırdır: aşım yine uygunsuzluktur, sağlanıyorsa sonuç "kontrol edilemedi" olur. Doğrulanmamış eğride ve süre uzadıkça artan (hatalı) noktalı eğride de aynısı geçerlidir. Noktalar kaydedilirken metnin tamamı denetlenir; okunamayan ya da yinelenen tek satır varsa hiçbiri kaydedilmez, kayıtlı eğri ve yazılan metin kalır.
- **Toprak potansiyel yükselmesi** (EN 50522 5.4 ve ilgili ek — doğrulanmalı): **UE = r·IE·ZE**. IE = 3I0 (TOPRAKAG'da "If, Sf, Df ile" girişinde If), ZE ≈ ağ direnci Rg (Sverak, IEEE 80 Denk. 52). r boşsa If girişinde **r = Sf** (aynı fiziksel anlam: toprağa akan pay), IG doğrudan girişinde r = 1 ve IE = IG (UE = GPR). r > 1 uyarı verir.
- **Ölçüt** (EN 50522 6.2 tasarım akışı — doğrulanmalı): UE ≤ UTp ise dokunma gerilimi ayrıca kanıtlanmaz; değilse hesaplanan dokunma (ağ) gerilimi **Em ≤ UTp** aranır. Mevcut IEEE 80 adım/dokunma (50/70 kg) denetimleri aynen sürer; "güvenli" sonucu = IEEE 80 adım ve dokunma + (UTp varsa) Em ≤ UTp (önceki ETTY kuralıyla aynı).

## Bağıntılar — IEC 62305-2:2010 (R1)

Tüm girdiler kullanıcıya aittir. Katsayı seçenekleri standardın Ek A (CD, CI, CT, CE), Ek B (PTA, PB, PSPD/PEB, KS3, PTU, PLD, PLI, CLD/CLI) ve Ek C (rt, rp, rf, hz, LT, LF, LO) tablolarının sayısal değerleridir (<!-- geliştirici -->`src/lightning/risk.js` sabitleri; <!-- /geliştirici -->numaralar doğrulanmalı). IEC 62305-2:2010 tablo eşlemesi: CLD/CLI Tablo B.4, PLD Tablo B.8, PLI Tablo B.9 (enerji hattı 1 / 0,6 / 0,3 / 0,16 / 0,1; haberleşme hattı 1 / 0,5 / 0,2 / 0,08 / 0,04 — UW = 1 / 1,5 / 2,5 / 4 / 6 kV).

- **Toplama alanları:** AD = L·W + 2·(3H)·(L + W) + π·(3H)² (çıkıntı Hp varsa AD′ = π·(3Hp)², büyük olan); AM = 2·500·(L + W) + π·500²; AL = 40·LL; AI = 4000·LL (LL bilinmiyorsa 1000 m); ADJ: hat ucundaki bitişik yapının AD'si.
- **Olay sayıları [1/yıl]:** ND = NG·AD·CD·10⁻⁶; NM = NG·AM·10⁻⁶; NL = NG·AL·CI·CE·CT·10⁻⁶; NI = NG·AI·CI·CE·CT·10⁻⁶; NDJ = NG·ADJ·CDJ·CT·10⁻⁶.
- **Olasılıklar:** PA = PTA·PB; PC = max(1 − Π(1 − PSPD·CLD); PSPD) (iç kablolama ekranlıysa ikinci terim 0); PM = PSPD·PMS, PMS = (KS1·KS2·KS3·KS4)², KS1 = 0,12·wm1, KS2 = 0,12·wm2 (ekran yoksa 1), KS4 = 1/UW; PU = PTU·PEB·PLD·CLD; PV = PEB·PLD·CLD; PW = PSPD·PLD·CLD; PZ = PSPD·PLI·CLI. PLD/PLI için UW, tablodaki **UW'yi aşmayan en büyük sütun** alınır (güvenli taraf).
- **Kayıplar (bölge z):** LA = LU = rt·LT·(nz/nt)·(tz/8760); LB = LV = rp·rf·hz·LF·(nz/nt)·(tz/8760); LC = LM = LW = LZ = LO·(nz/nt)·(tz/8760). rf bir patlama bölgesiyse rp = 1 alınır (yangın önlemi azaltması uygulanmaz) ve uyarı yazılır.
- **Bileşenler:** RA = ND·PA·LA; RB = ND·PB·LB; RC = ND·PC·LC; RM = NM·PM·LM; RU = (NL + NDJ)·PU·LU; RV = (NL + NDJ)·PV·LV; RW = (NL + NDJ)·PW·LW; RZ = NI·PZ·LZ (her hat ayrı, toplanır).
- **R1 = RA + RB + RC + RM + RU + RV + RW + RZ** — RC, RM, RW, RZ yalnız "patlama riski / hastane" (iç sistem arızası hayatı doğrudan tehlikeye atar) işaretliyse ya da bir bölgede patlama riski (rf, LF veya LO) ya da LO > 0 seçiliyse katılır. Çelişkili girdi güvenli tarafta okunur ve uyarıyla söylenir: patlama riskli bölgede LF ve LO en az 0,1 alınır; işaret konmuş ama LO seçilmemişse LO = 0,1 alınır.
- **Kabul edilebilir risk:** RT = 10⁻⁵ 1/yıl (L1 tipik değeri; proje girdisiyle değiştirilebilir).
- **Önlem seçimi:** R1 > RT ise YKS sınıfı **IV → III → II → I** sırasıyla denenir (mevcut YKS sınıfından başlayarak; daha zayıf sınıf önerilmez): PB sınıf değeri, PEB eşleşen LPL (IV/III → LPL III–IV, II → LPL II, I → LPL I); "special" ise koordineli SPD PSPD de aynı LPL. Kullanıcının mevcut daha iyi önlemleri kötüleştirilmez (olasılıkların küçüğü). İlk R1 ≤ RT sağlayan sınıf önerilir; sınıf I bile yetmiyorsa "ek önlem gerekir" yazılır (PTA/PTU, rp, ekranlama, hat ekranı).

## YKS sınıfının aktarımı

- **YK (IEC 62305-3):** YILDIRIMRISK sonucunda "YKS sınıfını YK'ya uygula" sınıfı YK penceresine yazar. YK merkez penceresi ve yıldırım rapor bölümü risk özetini (R1, önerilen sınıf) gösterir. Seçili sınıf önerilenden zayıfsa **LPR.CLASS** bulgusu.
- **FV SPD (`src/pv/spd.js lpsSituation`):** yeni `risk` girdisi. YKS durumu bilinmiyorken (GESDC "var/yok" seçilmemiş, BOYUTLANDIR koruma ayarında YKS yok) risk analizi YKS gerektiriyorsa **YKS var** kabul edilir → ayırma mesafesi bilinmiyorsa güvenli tarafta DC SPD **Tip 1**. Ayırma verisinde sınıf yoksa risk sınıfı kullanılır (ki, IEC 62305-3 Tablo 10). Kullanıcının açık seçimi her zaman önce gelir; risk "YKS gerekmez" diyorsa durum değiştirilmez.

## Bulgular (kural paketi "earthlp")

| Kod | Şiddet | Ne zaman |
|---|---|---|
| `TOPRAK.VERI` | Uyarı / Kontrol edilemedi | UTp doğrulanmamış ya da hatalı noktalı bir eğriden okundu; ya da seçilen profilde eğri yok ve elle UTp girilmedi |
| `TOPRAK.UTP` | Hata | UTp belirli, UE > UTp ve Em > UTp |
| `TOPRAK.DOKUNMA`, `TOPRAK.ADIM` | Hata | IEEE 80: Em ya da Es izin verilen değeri aşıyor (ağ rapora eklenmişse; TOPRAKAG çizince otomatik) |
| `TOPRAK.GIRDI` | Kontrol edilemedi | Rapora eklenmiş ağın girdisi eksik (Df ya da X/R dahil) ya da denklemlerin geçerlilik aralığı dışında |
| `TOPRAK.NOT` | Uyarı / kontrol edilemedi | Çizimdeki ağ notu şimdiki sonuca uymuyor (ör. toprak özdirenci sonradan değişti). Güncel not da varsa öbür notlar başka ağın olabilir: kontrol edilemedi |
| `LPR.RISK` | Hata | Mevcut önlemlerle R1 > RT |
| `LPR.CLASS` | Uyarı | YK'daki YKS sınıfı risk analizinin gerektirdiğinden zayıf |
| `LPR.INPUT` | Kontrol edilemedi | Risk girdileri eksik/hatalı |

Elektrik hesap raporunda: IEEE 80 bölümünde "UTp kaynağı: …" satırı ve UE karşılaştırması; ayrı "Yıldırım risk analizi — IEC 62305-2:2010" bölümü (rapora ekle işaretliyse; toplama alanları, olay sayıları, hat tablosu, bileşen tablosu, R1/RT, önlem önerisi ve denemeler). PDF'de üst simge kullanılmaz (`1,23·10^-5`).

## Testler

- `tests/earthing-method.test.js` — veri dosyası alanları, profil normalleştirme, log-log enterpolasyon (düğüm, ara, uçlar), elle değer önceliği, UE = r·IE·ZE, TOPRAK.VERI, IEEE 80'e bağlantı (yöntemsiz geriye uyum, eğri, r, tf yoksa ts, TR kullanıcı noktaları), kural paketi.
- `tests/lprisk.test.js` — **çözümlü örnekler** (girdiler test dosyasında, beklenen değerler el hesabıyla yazılmış; ±%2): Örnek A kır evi geometrisi (15 × 20 × 6 m, NG = 4; AD ≈ 2,58·10³ m², ND ≈ 1,03·10⁻²) → RA, RB, RU, RV, R1 ve önerilen sınıf IV; Örnek B "special" yapı → RC, RM, RW, RZ ve "sınıf I bile yetmez" yolu; çok bölge, bitişik yapı, FV SPD aktarımı, kural paketi, arayüz kayıtları ve rapor bölümü.

## Varsayımlar ve sınırlar

- Yalnız **R1** (insan hayatı kaybı). R2 (kamu hizmeti), R3 (kültürel miras), R4 (ekonomik kayıp ve maliyet-fayda) kapsam dışıdır.
- Yapı dikdörtgen kabul edilir (karmaşık biçim için AD elle hesaplanıp eşdeğer boyut girilebilir); bölge başına tek iç sistem (KS1–KS4, PSPD) vardır; hat başına tek bölüm (LL) vardır.
- Önlem seçimi yalnız YKS sınıfı + eşleşen SPD'yi dener; PTA/PTU, yangın önlemleri, ekranlama gibi ek önlemleri kullanıcı girer.
- EN 50522'deki ek dokunma direnci (ayakkabı, Ra) ile beklenen dokunma gerilimi UvTp, M önlemleri ve 2·UTp / 4·UTp basamakları değerlendirilmez; dokunma gerilimi IEEE 80 basitleştirilmiş Em ile hesaplanır (homojen toprak, dikdörtgen ağ).
- Dağıtılan EN 50522 noktaları yaygın yayımlanmış sayısal değerlerdir ve VoltCAD ekibince lisanslı metinle karşılaştırılmamıştır; TR profili boştur. Her iki durumda `TOPRAK.VERI` bulgusu kullanıcı doğrulayana kadar kalır.
- Yer yıldırım yoğunluğu NG, kişi sayıları, süreler ve tüm katsayı seçimleri proje girdisidir; başlangıç verisi kurgusaldır.
