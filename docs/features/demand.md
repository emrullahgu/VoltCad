# Talep katsayısı kural motoru ve yük özeti (Dalga 2e-11)

Pano cetvelindeki tek genel eşzamanlılık katsayısının (`ks`) yerine, devreleri yük sınıflarına ayırıp her sınıfa
kullanıcı tarafından doğrulanabilir bir kural uygulayan talep motoru. Pano ve bina için yük özeti (kurulu kW,
talep kW, kVA, akım) üretir; sonuç trafo seçimini (KAYIPRAPOR<!-- geliştirici --> / `src/losses.js`<!-- /geliştirici -->), yük akışını (YUKAKISI) ve
elektrik hesap raporunu besler.

Kaynak: diğer araçlar araştırma belgesi (2026-12-01) §3 "Talep katsayısı (2e-11)" ve §8.1 satır 2e-11; hukuki
sınırlar §10.3, §10.5, §10.6.

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/demand.js` | Saf mantık: sınıflandırma (`classify`), kural doğrulama (`validateProfile`), kural uygulama (`applyRule`), pano talebi (`panelDemand`), kanca üretici (`makePanelDemandHook`, `hookOptions`), yük özeti (`loadSummary`), trafo önerisi (`transformerForDemand`), CSV |
| `data/demand/tr-ic-tesisler.json` | "TR iç tesisler — konut" profili (**kullanıcı doğrulamalı**) |
| `data/demand/genel-sabit.json` | "Genel sabit katsayılar (IEC tarzı örnek)" profili (örnek değerler) |
| `data/demand/ornek-kullanici.json` | Kullanıcı kümesi şablonu (**kurgusal**; dört yöntemi gösterir) |
| `src/ext/demand.js` | TALEP sekmesi, komutlar, panel.js kancasının kaydı, rapor bölümü, CSV, profil içe/dışa aktarma, LISP |
| `src/panel.js` | `// ---- d2z/demand ----` bloğu: `setPanelDemand(fn)` kancası; `computePanel` profil varsa `Pt`, `cos`, `It`, `Imax`'ı ondan alır |
| `src/ext-api.js` | `// ---- d2z/demand ----` bloğu: `registerDemandSummarySource`, `getDemandSummary` |
| `src/losses.js`, `src/net/loadflow.js`, `src/ext/loadflow.js` | Etkin katsayıyı (`res.demand.k`) kullanan cerrahi değişiklikler |
| `src/elreport.js`, `src/ui/panel-ui.js` | Profil etkinse "ks" yerine etkin talep katsayısını ve profil adını yazar |
| `tests/demand.test.js`, `tests/demand-ext.test.js` | Testler |

## Komutlar

| Komut | Diğer adlar | İşlev |
|---|---|---|
| `TALEP` | `TALEPKATSAYISI`, `TALEPKATSAYI`, `YUKOZETI`, `YÜKÖZETİ`, `YUKOZET`, `DEMAND`, `DEMANDFACTOR`, `LOADSUMMARY` | Sağ paneldeki "Talep" sekmesini açar |
| `TALEPCSV` | `YUKOZETICSV`, `YÜKÖZETİCSV`, `LOADSUMMARYCSV` | Yük özetini CSV olarak dışa aktarır (Excel, `;`, UTF-8 BOM) |
| `TALEPPROFIL` | `TALEPPROFİL`, `DEMANDPROFILE` | Kullanıcı talep profili (JSON) içe aktarır |

Menü: **Elektrik → Tek hat ve pano → Talep katsayıları ve yük özeti**; **Hesap → Sonuç listeleri (CSV / XLSX) → Yük özeti (CSV)…** (üst çubuktaki **Dışa aktar ▾** listesinde de vardır).
LISP: `(vc:demand)` → bina talebi [kW]; `(vc:demand "TP-1")` → pano talebi [kW] (yoksa `nil`).

## Model

### Yük sınıfları

`konut` (daire), `aydinlatma`, `priz`, `motor`, `isitma`, `hvac`, `mutfak`, `asansor`, `yedek`, `diger`, `tali`
(tali pano besleme satırı). Devrenin sınıfı şu sırayla belirlenir:

1. Tali pano besleme satırı → `tali`.
2. Devrede elle seçilen sınıf.
3. Pano sınıfı (ör. daire panosu için "Konut").
4. Devre türü aydınlatma ise "aydınlatma", priz ise "priz" — açıklamadaki yer adları (mutfak,
   asansör, kazan dairesi, daire) sınıfı değiştirmez: "Mutfak aydınlatma", "Asansör kabin aydınlatması" aydınlatma,
   "Mutfak priz" priz kalır. İstisnalar: "yedek" her zaman `yedek`; priz devresinde açık cihaz adı (fırın, ocak,
   bulaşık, davlumbaz, klima/fan coil/VRF, ısıtıcı/kombi/termosifon/boyler) ilgili sınıfa geçirir.
5. Diğer devrelerde açıklamadan tahmin (asansör, mutfak/fırın/ocak, klima/fan coil/VRF, ısıtıcı/kombi/termosifon,
   yedek, daire/konut).
6. `panel.js` devre türü motor ise `motor`; geri kalanı `diger`.

Tür boşken (`kind` seçilmemiş) açıklamadaki priz, aydınlatma ve motor sözcükleri 13 arayüz dilinde tanınır; büyük/küçük harf,
aksan ve ı/i farkı önemsizdir ("PRIZ", "Socket outlet", "Außensteckdose"). Açıklamada iki tür geçiyorsa koruması sıkı olan alınır:
"Aydınlatma ve priz" priz devresidir (30 mA KAK aranır). <!-- geliştirici -->Sözcükler `src/loadwords.js` içindedir.<!-- /geliştirici -->

### Kural yöntemleri

Kural biçimi: `{method, factor?, steps?: [{upTo, factor}], basis?: 'kW'|'kVA', largest?, note?}`. `upTo: null`
sınırsız son kademedir. Sınıfın kurulu gücü P = Σ Pel (motorda Pel = P/η<!-- geliştirici -->, `panel.js` ile aynı<!-- /geliştirici -->); görünür güç
S = Σ P/cosφ (cetvelle aynı aritmetik toplam); Q = Σ √(S² − P²).

| Yöntem | Bağıntı |
|---|---|
| `constant` | Pd = k · P |
| `byCount` | n = Σ adet (devrenin adedi; tali pano satırında alt panonun adedi; yoksa 1); k = n ≤ upTo olan ilk kademenin katsayısı; Pd = k · P |
| `byLoad` | X = P (kW) ya da S (kVA); Xd = Σ dilim · k_dilim (ilk sınıra kadar k1, sonraki dilim k2 …); etkin k = Xd / X; Pd = k · P, Sd = k · S |
| `largestMotor` | en büyük birim (P/adet) × kE + kalan × k; P, Q ve S için ayrı ayrı |

Son kademe sınırlıysa sınırın ötesi son katsayıyla devam eder (doğrulamada uyarı verilir).

### Pano talebi

```
Pt = Σ_sınıf Pd,   St = Σ_sınıf Sd,   cosφ_talep = Pt / St
k (etkin) = Pt / Pk           (Pk: cetveldeki kurulu güç, tali besleme satırları dahil)
It = Pt / (√3 · U · cosφ_talep),   Imax = max(faz yükü) · k / (U0 · cosφ_talep)
```

"ks ek çarpan" seçeneği açıksa (proje ya da pano) Pt ve St ayrıca `ks` ile çarpılır; kapalıysa
(önerilen) profil etkin panoda `ks` yok sayılır. Bütün sınıflara `ks` ile aynı sabit katsayı verilirse sonuç eski
yolla birebir aynıdır (testle güvence altında).

Çok panolu projede (`computeProject`) tali panonun talep gücü üst panoya `tali` sınıfı satırı olarak çıkar; üst
panonun `tali` kuralı (ör. daire adedine göre) tali panolar arası eşzamanlılığı verir. Konut kuralı daire panosunun
kendi devrelerine uygulanır; üst düzeyde tekrar uygulanmaz (çift indirgeme yok).

### Profil seçimi ve geriye uyumluluk

- Proje varsayılanı: Projenin talep profili (boş = yok).
- Pano başına: Panonun kendi profili; boşsa projeninki; `"yok"` → profil yok.
- Profil çözülemeyen panoda eski yol (`Pt = Pk · ks`) kullanılır; sonuç nesnesine
  `demand` alanı eklenmez. Proje TALEP ile hiç yapılandırılmamışsa (eklenti verisi yok, pano seçimi yok) hiçbir
  çıktı değişmez.

### Yük özeti ve trafo

Her pano için kurulu güç (kendi devreleri ve alt ağaç toplamı), Pk, etkin
k, talep kW, kVA, cosφ, talep akımı ve ana şalteri; bina için kök panoların toplamını verir:

```
Bina Pd = Σ_kök Pt · kb,   Sd = Σ_kök (Pt / cosφ) · kb,   I = Sd / (√3 · U)
```

`kb` "kök panolar arası eşzamanlılık" alanıdır (vars. 1; yalnız özet ve trafo önerisinde kullanılır).
Gücü girilmemiş devre varsa talep yalnız alt sınırdır ("≥"): devreler listelenir, trafo önerilmez ve yük KAYIPRAPOR'a aktarılmaz.
Trafo önerisi <!-- geliştirici -->`src/net/sources.js` `selectTransformer` ile yapılır <!-- /geliştirici -->(kd = 1; eşzamanlılık talepte uygulandı):
Sgerek = Sd · (1 + yedek) / βmax. Gücü girilmemiş devre varken trafo önerilmez; yük beklenmeyen satırın açıklaması "Yedek", "Yedek linye", "Rezerv" ya da "Boş" olmalıdır.

### Beslenen hesaplar

| Hesap | Nasıl |
|---|---|
| Pano cetveli, tek hat, CSV, kolon şeması, metraj, hesap raporu | Pt, cos φ, It ve ana şalter doğrudan değişir |
| Kayıp raporu (KAYIPRAPOR) | Trafo yükü `Sload = Σ kök Pt/cos` zaten talepten gelir; pano besleme akımı etkin k ile (`src/losses.js`). "KAYIPRAPOR trafo seçimine aktar" düğmesi bina talebini (kb dahil) yuvarlamadan elle yük olarak yazar |
| Yük akışı (YUKAKISI) | Bara girişi eşzamanlılığı `ks` yerine etkin `k = Pt/Pk` (k = 0 da geçerlidir, ör. yalnız yedek devreler) |
| Sonraki birimler | `getDemandSummary()` (ext-api) |

## Nerede saklanır

- `project.ext.demand = {profile, useKs, buildingFactor, reserve, maxLoading, n, redundant, report, userProfiles[]}` —
  `.vcad` dosyasının `panels` alanında ve tarayıcı proje kaydında saklanır.
- Pano: `pn.demand = {profile?, cls?, units?, useKs?}`; devre: `c.loadClass`, `c.units` (pano verisiyle birlikte).
- DXF'e yazılmaz (çizim nesnesi üretmez; pano verisi DXF'te tutulmaz).

## Profil dosyası (JSON)

```json
{
  "format": "voltcad-demand-profile", "version": 1,
  "id": "benim-kumem", "name": "Benim kümem", "status": "kullanici", "verify": true,
  "source": "…lisanslı kopya, madde no, tarih…", "date": "2026-12-01", "notes": ["…"], "useKs": false,
  "rules": {
    "konut": { "method": "byLoad", "basis": "kW", "steps": [{ "upTo": 8, "factor": 0.6 }, { "upTo": null, "factor": 0.4 }] },
    "motor": { "method": "largestMotor", "largest": 1.25, "factor": 1 },
    "tali":  { "method": "byCount", "steps": [{ "upTo": 2, "factor": 1 }, { "upTo": null, "factor": 0.7 }] }
  },
  "default": { "method": "constant", "factor": 1 }
}
```

Doğrulama: kimlik 1–64 karakter (`yok` ayrılmış), ad zorunlu, yöntem bilinen dört yöntemden biri, katsayılar 0…2
(en büyük motor 0…3), kademe sınırları artan ve pozitif, sınırsız kademeden sonra kademe yok. Bilinmeyen sınıf
adları uyarıyla atlanır. Hazır profil kimliğiyle çakışan içe aktarmaya `-kullanici` eklenir. Hazır profiller
düzenlenemez; "Kopyala" ile kullanıcı kümesine alınıp düzenlenir (kademeler `8:0,6; *:0,4` metniyle girilir).
Sekmede yapılan kural değişikliği önce profilin kopyası üzerinde doğrulanır; geçersizse uyarı verilir ve kayıtlı
profil değişmez. Kayıtlı ama doğrulamadan geçmeyen profiller (ör. elle düzenlenmiş `.vcad`) silinmez: hesapta
kullanılmaz, sekmede uyarıyla ve "Geçersiz profili sil" düğmesiyle gösterilir; bu profili (ya da bulunmayan bir
profili) seçmiş panolar için de "profil bulunamadı/geçersiz — Pt = Pk · ks" uyarısı çıkar (`profileWarnings`).

## Hazır profiller ve standart/mevzuat notları

- **TR iç tesisler — konut**: Elektrik İç Tesisleri Yönetmeliği'ndeki konut eşzamanlılığı (ilk 8 kW %60, kalanı
  %40). Yürürlükteki metin ve EDAŞ şartları **kullanıcı tarafından doğrulanmalıdır** (araştırma belgesi §10.5:
  2025–2026 değişiklikleri birincil kaynaktan teyit edilmedi). Diğer sınıflar doğrulanmamıştır, güvenli taraf olarak
  1 alınmıştır; daireler arası eşzamanlılık kullanıcı tarafından `tali` kuralına girilir.
- **Genel sabit katsayılar (IEC tarzı örnek)**: IEC 60364 (Bölüm 1 ve 3, güç talebinin değerlendirilmesi) talep ve
  eşzamanlılığın belirlenmesini tasarımcıya bırakır; bu profildeki sayılar hiçbir standart tablosundan alınmamış
  örnek mühendislik varsayımlarıdır.
- **Kullanıcı kümesi şablonu**: kurgusal; dört yöntemin biçimini gösterir, gerçek projede kullanılmaz.
- Telifli talep/doluluk tabloları (ör. yabancı elektrik yönetmeliklerinin talep tabloları) VoltCAD ile dağıtılmaz;
  kullanıcı lisanslı kopyasından kendi kümesine girebilir (araştırma belgesi §10.3).
- Ticari araç adları komut, profil veya arayüz metninde kullanılmaz.

## Varsayımlar ve sınırlar

- Talep katsayıları mühendislik varsayımıdır; nihai değerleri yetkili mühendis ve EDAŞ belirler. Profil
  "kullanıcı doğrulamalı" olduğu sürece sekme ve rapor uyarı gösterir.
- Görünür güç, cetvelle tutarlı olsun diye aritmetik toplanır (fazörsel toplamdan biraz büyük; güvenli taraf).
- Sınıf talebi kurulu güç üzerinden hesaplanır; zaman profili (günlük yük eğrisi) ve sınıflar arası zaman kayması
  modellenmez.
- Yük akışında etkin k bara girişine uygulanır (aynı tasarım kabulü: devreler tam yükte, pano girişi Pk·k).
- Pano ısıl hesabı (PANOISI, `src/thermal.js`) profil seçiliyken ana şalter, bara ve besleme akımında etkin katsayıyı
  (`demand.k`), jeneratör yük listesi (`genLoadsFromPanels`) her devrenin sınıf katsayısını kullanır.
- Boş ya da geçersiz `ks` alanı 1 sayılır (0 değil).
- Kök panolar arası eşzamanlılık (kb) yalnız yük özeti, trafo önerisi ve "trafo seçimine aktar" için kullanılır;
  kayıp raporunun otomatik trafo yükü kendi "trafo yükü eşzamanlılık katsayısı" alanını kullanır.

## Testler

`tests/demand.test.js`: belge vakaları (12 kW konut → 6,4 kW; byLoad 15 kVA → 8 kVA; 11 + 5,5 + 4 kW motor, en büyük
%125 → 23,25 kW), kademe/adet yardımcıları, metin ayrıştırma, profil doğrulama, sınıflandırma, kanca yokken eski
davranış, ks eşdeğer profilde birebir aynı sonuç, TR daire panosu, tali adedi ve yük özeti, kayıp raporu besleme
akımı. `tests/demand-ext.test.js`: kayıtlar, salt okumada veri oluşmaması, proje/pano profil seçimi, yük akışı ve
kayıp raporu beslemesi, profil içe/dışa aktarma, sekme etkileşimleri, rapor bölümü, CSV, LISP, uçtan uca daire
binası. `tests/demand-fix.test.js`: geçersiz kural düzenlemesinin profili silmemesi, geçersiz kayıtlı profilin
korunup uyarılması, k = 0 panoda yük akışı bara katsayısı, yer adı içeren aydınlatma/priz devrelerinin sınıflandırılması.
