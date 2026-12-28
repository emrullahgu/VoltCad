# Dış alan aydınlatması (EN 12464-2), kamaşma değerlendirmesi GR ve ışık kirliliği (CIE 150) (Dalga 3 — d3b/outdoor)

**Ne yapar:** Dış çalışma alanlarının (otopark, yükleme alanı, şantiye, depolama sahası vb.) aydınlatmasını EN 12464-2 yöntemiyle değerlendirir. CIE 112 kamaşma değerlendirmesi (GR) ile birlikte çalışır. Ayrıca tesisin çevreye verdiği rahatsız edici ışığı CIE 150 büyüklükleriyle denetler.

- **DISALAN:** seçilen kapalı polyline(lar) dış görev alanı olur. Hesap ızgarası, Em / Emin / Uo, tüm ızgara gözlemcileri ve bakış yönleri için GR, görev profili denetimi (✓/✗).
- **ISIKKIRLILIGI:** komşu mülk pencerelerinde düşey aydınlık düzeyi Ev, pencereye doğru armatür ışık şiddeti I ve tesisin yukarı ışık oranı ULR. Çevre bölgesini (E0–E4) ve dönemi (kısıtlama saatinden önce / sonra) kullanıcı seçer.
- **DISKURAL:** Dış alan kural / sınır tablosunun proje kopyasını düzenler (JSON).

Kod:
- `src/light/outdoor.js`: saf hesap (DOM yok). Dış alan yüzeyi (calcsurf), ızgara ve aydınlık düzeyi (illum.js), istatistik, GR (nokta, tarama, alan), gereksinim denetimi.
- `src/light/obtrusive.js`: saf hesap. Çevre bölgesi tablosu, akı tümlevi (dünya çerçevesinde yukarı / aşağı akı, yerel `partialFlux`), ULR, pencere Ev / I, denetim.
- `src/rules/en12464-2.json`: kural ŞABLONU. Standart metni ve sınır tabloları aktarılmamıştır. Görev profilleri KURGUSAL örnektir (`ornek: true`), çevre bölgesi sınırları boştur (`null`).
- `src/ext/outdoor.js`: arayüz. Komutlar, diyaloglar, çizime yazma, proje verisi, elektrik hesap raporu bölümü (`registerReportSection`) ve AYDRAPOR katkısı (`registerLightReportPart`, anahtar `outdoor`).
- `tests/outdoor.test.js` (saf hesap), `tests/outdoor-ext.test.js` (komutlar, saklama, rapor).

<!-- geliştirici -->Yeni `ext-api` kancası eklenmedi; mevcut `registerLightReportPart`, `registerReportSection`, `extData` kullanılır.<!-- /geliştirici --> Armatür sahnesi YUZEYHESAP ile aynı kuralla kurulur (<!-- geliştirici -->`src/ext/lightcalc.js` `buildScene`: <!-- /geliştirici -->FOTOMETRİ tipleri, blok eşlemesi, ARMATURTIPI, eğim / yönelme dahil).

## Komutlar

- `DISALAN` / `DIŞALAN` / `DISALANHESAP` / `OUTDOORAREA` / `OUTDOOR` (menü: `Elektrik → Aydınlatma → Dış alan`, "Dış alan aydınlatması — EN 12464-2 + GR…"): önce alan sınırı olan kapalı polyline(lar) seçilir. Diyalogda şunlar girilir:
  - Görev profili (DISKURAL tablosundan) ya da elle gereksinim Em [lx] / Uo / GR_L / Ra. Elle girilen değer profildekinin önüne geçer; boş alan profilden alınır.
  - Kurulu armatür Ra: tesisin sağladığı renksel geriverim (gereksinimden ayrı alan). Boş bırakılırsa Ra gereksinimi kontrol edilemez: alan kararı “kontrol edilemedi (eksik: Ra)” olur, “uygun” yazılmaz.
  - Yüzey kotu z [m], eğim [°] ve yükselen yön [°]. Eğim 0 değilse yüzey eğik düzlem olur (rampa, şev).
  - Izgara aralığı [m]. 0 verilirse ızgara bağıntısı kullanılır (aşağıda).
  - Alan yansıtması ρ: GR'deki Lve için gerekir. Proje kabulüdür; varsayılan 0,2.
  - GR hesapla (aç / kapa), göz yüksekliği [m], bakış açısı adımı [°].
  - "FOTOMETRİ bakım faktörünü uygula": açıkken Em bakım değeridir.
  - Nokta değerlerini çizime yaz, yazı yüksekliği.
  - "Hesapla" sonucu tablo olarak gösterir: alan, ızgara, Em, Emin, Uo, en büyük GR ve yönü, denetim satırları ve uyarılar.
  - "Çizime yaz ve rapora kaydet" `E-AYD-DIS` katmanına şunları yazar: alan merkezine sonuç yazıları, isteğe bağlı nokta değerleri, en büyük GR gözlemcisinin dairesi ve bakış yönü çizgisi. İşlem tek geri alma adımıdır. Sonuç projede saklanır.
- `ISIKKIRLILIGI` / `IŞIKKİRLİLİĞİ` / `ISIKKIRLILIK` / `OBTRUSIVELIGHT` / `LIGHTPOLLUTION`: pencereler iki yolla verilir. Birincisi, seçimdeki LINE'lar ya da açık polyline'ların ilk iki köşesidir. Seçim yoksa pencere uçları tıklanır; Enter hesabı başlatır. Hiç pencere verilmezse yalnız ULR hesaplanır. Diyalogda şunlar seçilir:
  - Çevre bölgesi E0…E4 ve dönem: kısıtlama saatinden önce / sonra.
  - Pencere alt / üst kotu [m], pencere ızgara aralığı [m] (varsayılan 0,5).
  - Pencere yüzü: otomatik (armatürlerin ağırlık merkezine bakan yüz), çizginin sağı ya da solu.
  - "Çizime yaz ve rapora kaydet" pencere çizgilerini ve Ev / I yazılarını, bölge / ULR / sonuç satırını `E-AYD-DIS` katmanına yazar (tek geri alma adımı). Sonuç projede saklanır.
- `DISKURAL` / `DIŞKURAL` / `EN12464-2` / `EN124642` / `OUTDOORRULES`: kural tablosunu JSON olarak gösterir. Düğmeler: Doğrula, Şablona dön, JSON dışa aktar, Projeye kaydet. Geçersiz tablo kaydedilmez; hatalar listelenir.

## Model

```text
extData('outdoor') = {
  params:  {name, ref, Em, Uo, GRL, Ra, RaInst, z, slope, az, spacing, rho, gr, eyeH, step, useMF, values, textH},
  oparams: {name, zone: 'E0'…'E4', period: 'once'|'sonra', z0, z1, spacing, face: 'auto'|'right'|'left', textH},
  runs: [{name, date, ref, sample, area, n, su, sv, p, Em, Emin, Emax, Uo, g2, Ehav, rho, MF, nLum,
          GR, GRaz, GRobs:{x,y} (çizim birimi), Lve, exp, req:{Em,Uo,GRL,Ra}, checks[], ok, warnings[]}],
  obtr: [{name, date, zone, zoneName, period, limits:{Ev,I,ULR}, Ev, I, ULR, up, total, nLum, z:[z0,z1],
          windows:[{name, EvMax, EvAvg, Imax, lum, at, ok}], checks[], ok, warnings[]}],
  rules?: <en12464-2.json biçiminde kullanıcı tablosu>
}
```

Proje verisi `.vcad` ile saklanır. Çizime yazılan nesneler sıradan TEXT / LINE / CIRCLE olduğundan DXF'e olduğu gibi gider.

Kural tablosu (`src/rules/en12464-2.json`):
<!-- geliştirici -->
- `izgara`: `katsayi`, `taban`, `p_ust_sinir_m`, `en_boy_orani_ust`, `kenar_bandi_m` (dış alanda 0).
- `gr`: `us` (0,9), `us_dogrulandi` (false), `goz_yuksekligi_m` (1,5), `bakis_asagi_derece` (2), `theta_min_derece` (1,5), `theta_max_derece` (60), `aci_adimi_derece` (45), `lve_katsayi` (0,035).
- `profiller[]`: `{ref, ad, Em, Uo, GRL, Ra, ornek}`.
<!-- /geliştirici -->
- `isik_kirliligi`: `{dogrulandi, bolgeler: [{kod, ad, Ev_once, Ev_sonra, I_once, I_sonra, ULR}]}`. `null` olan sınır denetlenmez; değer yalnız raporlanır.

## Bağıntılar

### Izgara ve aydınlık düzeyi

Izgara bağıntısı EN 12464-1 ile aynıdır (EN 12464-2:2014 ızgara maddesi — madde numarası doğrulanmalı): p = 0,2 · 5^log10(d) ≤ 10 m. d hesap alanının uzun kenarıdır [m]. Hücre en / boy oranı ≤ 2'dir ve hesap noktaları hücre merkezleridir. Dış alanda kenar bandı yoktur.

Her noktada E, nokta kaynak yönteminin doğrudan bileşenidir: E = Σ k · I(C, γ) · cos ε / d². Yatay yüzeyde ölçü Eh, eğik yüzeyde yüzeye diktir. İstatistik: Em ortalama, Emin, Uo = Emin / Em.

### GR (CIE 112:1994 yöntemi)

EN 12464-2'deki GR_L sınırıyla karşılaştırılır (EN 12464-2:2014 §4.4 kamaşma maddesi ve §5 gereksinim tabloları — doğrulanmalı).

```text
GR  = 27 + 24 · log10( Lvl / Lve^a )        a = 0,9   (DOĞRULANMALI — 0,8 olduğu da bildirilir; DR §9)
Lvl = 10 · Σ_i E_göz,i / θi²                [cd/m²]  armatürlerin örtü parıltısı
      E_göz,i = I_i · cos θi / d_i²          bakış doğrultusuna dik düzlemde gözdeki aydınlık düzeyi [lx]
      θi [°]: bakış doğrultusu ile armatür doğrultusu arası açı; θ < 1,5° → 1,5°; θ > 60° → hesaba girmez
Lve = 0,035 · ρ · E_hav / π                  [cd/m²]  çevrenin eşdeğer örtü parıltısı
```

- Gözlemci: göz yüksekliği 1,5 m, bakış yatayın 2° altında.
- Gözlemciler hesap ızgarası noktalarıdır (en çok 400; daha çoksa eşit adımla seyreltilir).
- Bakış yönleri eşit açı adımıyla taranır (varsayılan 45°). Açı dünya +X ekseninden saat yönünün tersine ölçülür.
- Alanın GR değeri tüm nokta ve yönlerin en büyüğüdür. Lvl = 0 ise kamaşma yoktur ("<10" gösterilir).
- E_hav alanın ortalama yatay aydınlık düzeyidir; eğik yüzeyde ayrıca yatay ölçüyle hesaplanır.
- Üs, kural tablosundaki `us` değeridir ve kullanıcı değiştirebilir. `us_dogrulandi` işaretlenene kadar sonuçlarda uyarı çıkar.

Örnek (test, elle türetilmiş): izotrop 10 000 cd armatür 20 m ötede ve 10 m yükseklikte, göz 1,5 m'de. θ = atan(8,5/20) + 2° = 25,03°, d² = 472,25 m², E_göz = 19,19 lx, Lvl = 0,3064 cd/m². ρ = 0,25 ve E_hav = 15 lx için Lve = 0,04178 cd/m². Sonuç GR = 27 + 24 · log10(0,3064 / 0,04178^0,9) = 44,4.

### Işık kirliliği (CIE 150:2017; EN 12464-2:2014 §4.5 — doğrulanmalı)

```text
Ev  = Σ k · I · cos ψ / d²                  pencere düzlemine dik (dışa bakan normal) aydınlık düzeyi [lx]; en büyük nokta değeri
I   = max_i I_i(pencere noktası yönü)        pencerenin baktığı yarı uzaydaki armatürlerin pencereye doğru şiddeti [cd]
ULR = Σ Φ_üst,i / Σ Φ_i                     kurulu duruşta yatay düzlemin üstüne çıkan akı / armatür akısı
      Φ = ∮ k · I(ω) dω,  dω = sin Θ dΘ dφ   (dünya çerçevesinde küresel ızgara, orta nokta kuralı; Θ nadirden)
```

- Θ = 90° her zaman bir hücre sınırıdır. Bu nedenle yatayın altında kalan dağılım (0° eğimli tam kesimli armatür) ULR = 0 verir.
- Aynı tip, duruş ve çarpana sahip armatürler bir kez tümlenir.
- Varsayılan adımlar ΔΘ = 1°, Δφ = 5°'dir.
- Eğik kurulan tam kesimli (Lambert benzeri) armatürde ULR ≈ (1 − cos β)/2'dir. <!-- geliştirici -->Test β = 30° için 0,067 ± 0,01 ile doğrular.<!-- /geliştirici -->
- `partialFlux(ph, γ1, γ2)`: yerel çerçevede γ kuşağının akısıdır, dosya ölçeğindedir. Armatürün kendi ULOR değeri, γ = 90°…180° kuşağındaki akının toplam akıya oranıdır.

## Kabuller ve sınırlar

- Yalnız doğrudan bileşen hesaplanır: yansıma, engel ve gölge yoktur (dış alanda yansıyan bileşen küçüktür; engeller hesaba girmez).
- Işık kirliliği değerleri yeni durumdadır (MF = 1, en elverişsiz durum). Pencere görüşü açık kabul edilir. Yansıyan ışık (UFR), cephe ve tabela parıltısı ile gökyüzü parlaklığı bu birimde hesaplanmaz.
- Varsayılan değerler (ρ = 0,2, açı adımı 45°, pencere kotları 1–2,5 m) proje kabulüdür, standart değeri değildir.
- Programla gelen tabloda görev profilleri KURGUSALDIR. Çevre bölgesi sınırları bilerek boş bırakılmıştır. Gerçek değerler lisanslı TS EN 12464-2 / CIE 150 nüshasından DISKURAL ile girilir ve `"dogrulandi": true` yapılır. Doğrulanmamış tablo kullanıldığında sonuç, diyalog ve raporda uyarı verilir.
- Standart metni kopyalanmamıştır. Yalnız madde numarası ve yeniden türetilmiş bağıntılar kullanılır. Madde numaraları doğrulanmalıdır.
- GR gözlemci sayısı ızgaraya bağlıdır. Büyük alanlarda ızgara seyreltilir (en çok 400 gözlemci); daha sık değerlendirme için ızgara aralığı küçültülerek ayrı alanlar hesaplanabilir.
- Yol aydınlatması (EN 13201) bu birimin kapsamında değildir.

## Rapor

- Elektrik hesap raporu "Ek hesaplar": dış alan tablosu (alan, profil, A, Em, Emin, Uo, GR, gereksinim, sonuç) ve ışık kirliliği tablosu (bölge, Ev / sınır, I / sınır, ULR / sınır, sonuç). Kabuller eklenir.
- Tipi ya da montaj yüksekliği belirsiz olduğu için hesaba katılmayan blok varsa sonuç raporda sayısıyla yazılır; sağlanan sınır "kontrol edilemedi" olur, aşım değişmez.
- AYDRAPOR: kayıtlı sonuç varsa "Dış alan (EN 12464-2) ve ışık kirliliği (CIE 150)" ayrı sayfası açılır ve kabuller listesine eklenir. Veri yoksa sayfa açılmaz.
