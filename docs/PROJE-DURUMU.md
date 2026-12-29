# VoltCAD: Proje Durumu, Risk Analizi ve Yol Haritası

Güncelleme tarihi: 2026-12-20

> Süreler iş günü (g) cinsindendir ve plan belgelerindeki tahminlerdir. Paralel çalışan yapay zekâ ajanları sayesinde gerçekleşen süreler çok daha kısa oldu. Asıl sınırlayıcı etken haftalık kullanım kotasıdır.

## 1. Yönetici Özeti

- **Ana dal (`main`):** Dalga 1–3, çoklu platform altyapısı, 12 dil ve Electron 45 birleşti (757 commit).
- **Çalışma dalı (`dalga-4`):** Dalga 4A tamamlandı.
  - 4B'nin 13/16 birimi birleşti, kalan 3 birim yarım duruyor.
  - 4B'nin 487 yeni metninin çevirisi henüz başlamadı.
  - İş, kullanıcının talimatıyla "devam et" denene kadar durduruldu.
- **Test durumu:** 3.807 test, 0 başarısız (`dalga-4`).
- **Dil desteği:** 12 arayüz dili, yaklaşık 17.300 metin. 4B'nin 487 yeni metni şimdilik yalnız Türkçe ve İngilizce.
- **Platformlar:** Windows paketi derlenip denendi. macOS (Intel/Apple Silicon) yapılandırıldı ama henüz denenmedi. Linux (AppImage/deb) paketleri 28.12.2026'da Ubuntu 24.04 kapsayıcısında sanal ekranla denendi; gerçek masaüstünde denenmedi.
- **Proje başlangıcı:** 2026-11-27 (24 takvim günü).
- **İlerleme:** Dalga 1–3 tamam; Dalga 4'ün yaklaşık %30'u (≈ 143 / 474 g) bitti.

## 2. Kritik Bulgular ve Risk Analizi

### 2.1 Kota ve takvim gerçekçiliği

- Kalan ≈ 331 g iş için tahmini 45–60 milyon token ve 2,5–3 haftalık kota gerekiyor. Hedef bitiş: ≈ 2027-01-10.
- 4C (128 g) ve 4D (127 g) birlikte kalan işin %77'si. Kesin B-rep boolean ve STEP işlemleri, gün ışığı radyozitesi ve ortak çalışma tutarlılığında inceleme-düzeltme turları artarsa takvim kayabilir.

### 2.2 Doğrulama kör noktaları

- macOS derlemeleri (Intel/Apple Silicon) hiç denenmedi. Linux (AppImage/deb) paketleri 28.12.2026'da Ubuntu 24.04 kapsayıcısında sanal ekranla denendi; gerçek masaüstünde denenmedi.
- GitHub Actions faturalama kilidi nedeniyle CI ve Pages çalışmıyor.
- macOS imzalama için Apple Developer hesabı gerekiyor.

### 2.3 Regresyon ve veri bütünlüğü

- `samples/example_2000.dxf` açılış hatası ("Maximum call stack size exceeded") giderildi (21 Aralık, `src/sysvars.js`; test: `tests/parse-stack.test.js`).
- Komut satırıyla verilen dosya ekranda açılmıyor; yalnız güvenilir yollar listesine ekleniyor.
- Bu iki hata Electron 39'da da vardı, yükseltmeden gelmiyor.
- **Veri kaybı riski:** Electron 45 ile açılan bir profil eski sürümle açılırsa tarayıcı tarafındaki IndexedDB verisi silinir. Testlerde ayrı profil kullanılıyor; saha ve müşteri kullanımında sürüm/profil kilidi şart.

### 2.4 Standart, çeviri ve KVKK uyumu

- "Doğrulanmalı" işaretli standart değerleri (EN 13201, IEC 60909, IEEE 1584 vb.) resmi standart nüshalarıyla kontrol edilmeli.
- Telifli tablolar (CIE r-tabloları vb.) dağıtılmıyor, kullanıcı içe aktarıyor.
- Yapay zekâ çevirilerini anadili konuşan mühendisler gözden geçirmeli.
- egress-gate ve 90 günlük denetim kaydı dahil KVKK/açık rıza metinleri hukuk onayı bekliyor.

## 3. Öncelikli Karar ve Aksiyon Matrisi

| Öncelik | Konu | Etki alanı | Somut adım |
|---|---|---|---|
| 1 (Hemen) | 4B kapanışı ve profil koruması | `dalga-4` | Kalan 3 birimi ve 487 metnin çevirisini tamamla. Sürüm/profil uyumsuzluk kilidiyle IndexedDB silinmesini engelle. |
| 2 (Hemen) | Birleştirme stratejisi | `main` / `dalga-4` | Komut satırı açılış hatasını düzelt ya da kayda geçir (`example_2000.dxf` giderildi). `dalga-4`'ü kademeli ya da etiketli (release candidate) birleştir. |
| 3 (Kısa vade) | CI ve paket doğrulama | Yayın / DevOps | Faturalama kilidini çöz ya da kendi barındırılan runner ile Windows/Linux/macOS duman testlerini kur. |
| 4 (Kısa vade) | Kapsam kesme (plan §7) | 4C–4F | Gecikme riski doğarsa önce kendi sunucuda render düğümünü, yıllık gün ışığı zincirini ve yol tam paketini dondur. Dalga 5'i ticari geri bildirime bırak. |
| 5 (Yayın öncesi) | Hukuk ve standart onayı | SMM / Kurumsal | KVKK/açık rıza metinlerini onaylat. Telifli r-tablosu içe aktarma akışını ve kritik hesap katsayılarını belgele. |

## 4. Kalan İş ve Tahmin Özeti

| Kademe | Birim | Plan eforu | İçerik özeti |
|---|---|---|---|
| 4B (kalan) | 3 | ≈ 18 g | Ortak çalışma çizim bağı, AI CAD araçları, PWA + 487 metnin çevirisi |
| 4C | 21 | 128 g | Yol (TI, enerji, kavşak), gün ışığı (gölgeleme, radyozite), AI anahtar kasası, mağaza istemcisi, kesin B-rep ve STEP, PWA dosya katmanı |
| 4D | 19 | 127 g | Yol arayüzü ve optimizasyonu, EN 17037, AI panel ve MCP, LAN oturum arayüzü, masaüstü mağaza, Blender paketi, fillet/kabuk/loft, BCF, mobil testler |
| 4E | 6 | 37 g | Yol raporu ve besleme hattı, yıllık gün ışığı, LAN ortak çalışma, mağaza arayüzü, yerel Blender render |
| 4F | 3 | 21 g | Gün ışığına bağlı kontrol (LENI), web mağaza, kendi sunucunuzda render düğümü |
| **Dalga 4 kalan** | **52** | **≈ 331 g** | Tahmini bitiş ≈ 2027-01-10 (kesintisiz ≈ 8–12 saat ajan çalışması; kota nedeniyle 2,5–3 hafta) |
| Dalga 5 (ertelendi) | — | ≈ 135 g | B-rep özellik ağacı ve IFC, WebRTC/roller/sunucu, WebGPU render, mobil `.vcadview`/Android |

**Kısaltma seçeneği:** Plan belgesindeki §7 kesme sırası uygulanırsa kalan iş ≈ 270 g'ye, takvim ≈ 2 haftaya iner.

## 5. Mühendislik ve Saha Bağlamı Önceliği

Mevcut elektrik modülleri SMM, YG işletme sorumluluğu, periyodik kontrol ve keşif/metraj iş akışlarıyla doğrudan örtüşüyor: IEC 60909 kısa devre, harmonik akışı, IEEE 1584 ark parlaması, kompanzasyon, pano/NC çıktısı, metraj-hakediş.

Bu yüzden ilk ticari/saha denemesinde, 3B render ya da çok kullanıcılı ortak çalışmadan önce şu üç başlık öne alınmalı:

1. **DXF/DWG gidiş-dönüş doğruluğu:** komut satırı açılış hatasının giderilmesi (`example_2000.dxf` 21 Aralık'ta giderildi).
2. **Hesap ve rapor tutarlılığı:** "Doğrulanmalı" standart değerlerinin teyidi.
3. **Profil ve veri güvenliği:** Electron 45 / IndexedDB koruma kilidi.

---

# Ekler: ayrıntılı durum

## Ek 1. Özet tablosu

| | Durum |
|---|---|
| Ana dal (`main`) | Dalga 1–3, çoklu platform, 12 dil ve Electron 45 birleşti |
| Çalışma dalı (`dalga-4`) | Dalga 4A tamam. 4B'nin 13/16 birimi birleşti, kalan 3 birim ve çeviriler sürüyor |
| Testler | 3807 test, 0 başarısız (`dalga-4`) |
| Diller | 12 arayüz dili: Türkçe, İngilizce, Almanca, Fransızca, İspanyolca, İtalyanca, Portekizce (BR), Lehçe, Rusça, Arapça (sağdan sola), Çince, Japonca, Korece |
| Platformlar | Windows paketi derlenip denendi. macOS (Intel/Apple Silicon) yapılandırıldı ama denenmedi. Linux (AppImage/deb) paketleri 28.12.2026'da Ubuntu 24.04 kapsayıcısında sanal ekranla denendi; gerçek masaüstünde denenmedi |
| Proje başlangıcı | 2026-11-27 |
| Commit sayısı | `main`: 757, `dalga-4`: 853 |
| Özellik belgeleri | `docs/features/` altında 153 dosya |

## Ek 2. Yapılanlar

### 2.1 Temel CAD (Dalga 1 ve öncesi)

- **Dosyalar:** DWG (R14–2018+, LibreDWG/WASM) ve DXF okuma. DXF 2004 (varsayılan), deneysel DWG R2000 yazma, kayıpsız `.vcad` proje biçimi.
- **İçe aktarma:** PDF (vektör), CSV koordinat, resim ve PDF altlık.
- **Çizim ve düzenleme:** AutoCAD benzeri çizim, düzenleme ve ölçülendirme komutları. Yakalama (OSNAP, POLAR), katmanlar, paftalar (layout), dinamik bloklar, parametrik kısıtlar, tarama.
- **Otomasyon:** AutoLISP yorumlayıcısı ve `.scr` betikleri.
- **Görüntü ve çıktı:** 3B görünüm (three.js), PDF/SVG/PNG çıktısı, PUBLISH ile çok sayfalı PDF.
- **Elektrik:** Sembol kütüphanesi; devre ve pano çizelgesi; gerilim düşümü, kompanzasyon, IEC 60909 kısa devre, seçicilik hesapları; PDF hesap raporu.
- **Aydınlatma:** Lümen yöntemi (AYD).
- **Güvence:** Otomatik kurtarma kaydı.

### 2.2 Dalga 2 ve Dalga 3 (65 + 37 modül)

- **Elektrik:**
  - SIMARIS/EPLAN mantığıyla şebeke modeli, yük akışı, harmonik akışı, motor kalkışı, ark parlaması (IEEE 1584), TCC eğrileri ve koordinasyon.
  - OG kablo (IEC 60287), DC sistemler ve akü, topraklama ızgarası, yıldırım riski.
- **Aydınlatma:** DIALux/Relux mantığıyla fotometri (IES/LDT/L3D), radyozite, UGR, acil aydınlatma, dış aydınlatma, enerji (LENI).
- **GES (güneş enerjisi santrali):** Yerleşim, string tasarımı, verim (yield), gölgeleme, DC koruma, devreye alma.
- **Pano imalatı:** Kabin görünüşleri, sanal kablolama, NC/DXF çıktısı, denetimler.
- **3B / IFC:** IFC içe ve dışa aktarma, katı modelleme (manifold), kablo tavası güzergâhı.
- **Diğer:** Metraj ve maliyet, hakediş, PLC sayfaları, kurallar ve denetimler.

### 2.3 Sonradan eklenenler (Dalga 3 sonrası, `main`'de)

| İş | PR |
|---|---|
| Kullanıcı tanımlı ölçek listesi (SCALELISTEDIT) | #1 |
| Annotative (açıklamalı) ölçek | #1 |
| Kod inceleme botu (qodo) bulgularının düzeltilmesi (19 düzeltme) | #1 |
| Çoklu platform: macOS/Linux paketleri, 3 işletim sisteminde CI, taşınabilir testler | #2 |
| Çok dilli arayüz: yaklaşık 17.300 metin, 12 dil, ayrı çıktı dili | #3 |
| Electron 39 → 45.7.0 yükseltmesi | #4 |

### 2.4 Dalga 4A (tamam, `dalga-4` dalında, 12 birim)

| Birim | Ne getirdi |
|---|---|
| p0-finish | Electron ana süreç paketleme adımı, macOS yerel ağ izni metni, CI denetimleri |
| egress-gate | Çizim verisi çıkış kapısı: açık rıza, gönderim önizlemesi, 90 günlük denetim kaydı (GIZLILIK) |
| agent-core | Yapay zekâ ajanı çekirdeği: araç kaydı, öneri modeli |
| collab-model | Ortak çalışma veri modeli (Yjs) |
| road-model, road-rtable, road-rules | Yol en kesiti ve armatür düzeni, r-tablosu içe aktarma, EN 13201 sınıfları |
| dl-sky | Gün ışığı gök modelleri (CIE, Perez) |
| render-scene-model | Render sahnesi ve kameralar (RSAHNE, RKAMERA) |
| store-catalog-format | Eklenti mağazası katalog biçimi |
| occt-runtime | B-rep (OCCT) modülü: onaylı ilk kullanımda indirme, bütünlük doğrulaması (OCCT) |
| dokunmatik-kabuk | Dokunmatik arayüz düzeni (DOKUNMATIK, DOKUNHEDEF) |

### 2.5 Dalga 4B (sürüyor, 16 birim)

**Birleşenler (13):**
- yol parıltısı ve aydınlık düzeyi (EN 13201-3)
- iklim verisinden gün ışığı, gün ışığı faktörü
- yapay zekâ servisleri (Claude, OpenAI uyumlu, Ollama) ve yardım araması
- şifreli aktarım, mağaza güven zinciri
- render malzemeleri ve fotometrik ışıklar
- B-rep katı modeli
- dokunmatik jestler ve komut paleti

**Sürüyor (3):**
- ortak çalışmanın çizimle bağlanması
- yapay zekânın CAD araçları
- web uygulaması olarak kurma (PWA)

**Çeviri:** 4B'nin 487 yeni metni 11 dile çevriliyor.

## Ek 3. Planlananlar

Ayrıntılı plan: `docs/arastirma/2026-12-13-dalga-4-plani.md`

### 3.1 Dalga 4: kalan kademeler

| Kademe | Birim | Plan eforu | İçerik |
|---|---|---|---|
| 4B (kalan) | 3 | ≈ 21 g | Yukarıdaki 3 birim + çeviri |
| 4C | 21 | 128 g | Yol: eşik artışı (TI), enerji, kavşak. Gün ışığı: gölgeleme, radyozite, arayüz. Yapay zekâ: anahtar kasası ve elektrik araçları. Ortak çalışma: varlık, geri alma, tutarlılık. Mağaza istemcisi. Gerçekçi görsel stil. Kesin boolean, STEP içe/dışa aktarma, teknik resim görünüşleri. PWA dosya katmanı, mobil bellek, inceleme modu |
| 4D | 19 | 127 g | Yol aydınlatması arayüzü ve optimizasyonu, EN 17037, yapay zekâ ajanı paneli ve MCP sunucusu, ortak çalışma oturum arayüzü ve çevrimdışı birleştirme, masaüstü mağaza, Blender render paketi, fillet/kabuk/loft, yorum ve BCF, mobil uçtan uca testler |
| 4E | 6 | 37 g | Yol raporu ve besleme hattı, yıllık gün ışığı metrikleri, yerel ağda (LAN) ortak çalışma, mağaza arayüzü, yerel Blender render |
| 4F | 3 | 21 g | Gün ışığına bağlı kontrol (LENI), web'de mağaza, kendi sunucunuzda render düğümü |
| **Toplam (Dalga 4)** | **76** | **474 g** | 4A'dan önce P0 ön koşulları (≈ 11 g) yapıldı |

**Plan takvimi:**
- Kritik yol yaklaşık 65 iş günü. Tek geliştirici ve 5–6 paralel yapay zekâ ajanıyla plan tahmini yaklaşık 88 iş günü (18–20 hafta).
- Gerçekleşen hız: 4A (66 g'lük iş) yaklaşık 45 dakikada yapılıp incelendi. 4B'nin yapımı kullanım sınırı yüzünden bölündü ve 5 gün bekledi.
- Kalan 4B–4F için gerçekçi tahmin: kesintisiz yaklaşık 8–12 saat ajan çalışması. Takvimi belirleyen kullanım sınırları; büyük olasılıkla birkaç oturum ve birkaç hafta sürer.

**Kullanıcı kararları (2026-12-13):**
- **Yapay zekâ:** Claude + OpenAI uyumlu servisler + Ollama. Kullanıcı kendi anahtarını getirir; bulut kullanımı varsayılan kapalı.
- **Ortak çalışma:** Önce aynı makine ve yerel ağ (LAN); sunucu Dalga 5'te.
- **Render:** Yerel Blender + kullanıcının kendi barındırdığı düğüm.
- **B-rep:** OCCT ilk kullanımda onayla indirilir.

### 3.2 Dalga 5 (≈ 135 g, gerekçeli olarak ertelendi)

| İş | Efor |
|---|---|
| B-rep özellik ağacı ve topolojik adlandırma, B-rep → IFC | 29 g |
| Ortak çalışma: WebRTC P2P, roller ve yetkiler, kendi barındırılan sunucu | 31 g |
| Render: WebGPU yol izleyici, toplu render, güneş etüdü, çapraz doğrulama | ≈ 22 g |
| Mağaza: çevrimdışı katalog, geliştirici kiti, iframe paneller | ≈ 10 g |
| Mobil: tembel yükleme, `.vcadview`, Android sarmalayıcı | 28 g |
| Yol: EN 13201-4 saha ölçümü | 5 g |
| Gün ışığı: gerçek DGP (kamaşma) | ≈ 10 g |

## Ek 4. Harcanan süre ve bu hızla bitiş tahmini

> Rakamlar tahmindir. Takvim süreleri git kayıtlarından ve iş akışlarının kayıt dosyalarından alındı. Token sayıları iş akışlarının raporladığı alt ajan kullanımıdır. Ana oturumun kendi kullanımı bunlara dahil değildir.

### 4.1 Şimdiye kadar harcanan

| Dönem | Takvim | Yapılan iş | Ölçülen kullanım |
|---|---|---|---|
| Dalga 1–3 | 2026-11-27 → 2026-12-12 (16 gün) | Temel CAD + 128 modül (Dalga 2: 65, Dalga 3: 37, eklentiler: 26) | Ölçülmedi |
| Ölçek listesi, annotative ölçek, inceleme düzeltmeleri, çoklu platform | 2026-12-12 → 12-13 (≈ 2 gün) | PR #1, PR #2 | Ölçülmedi |
| Çok dilli arayüz (12 dil) | 2026-12-13 → 12-14 (≈ 1 gün; iki oturum, arada kullanım sınırı) | ≈ 17.300 metin × 12 dil, PR #3 | ≈ 51 milyon token, 193 ajan |
| Electron 45 | 2026-12-14 (≈ 25 dakika) | PR #4 | ≈ 0,8 milyon token |
| Dalga 4A | 2026-12-14 (≈ 45 dakika + 5 dakika çeviri) | 12 birim (plan eforu 66 g) | ≈ 8,8 milyon token |
| Dalga 4B (13/16 birim) | 2026-12-15 → 12-20 (gerçek çalışma ≈ 3 saat; 5 gün haftalık sınırı bekledi) | 13 birim (plan eforu ≈ 77 g) | ≈ 10–12 milyon token (tahmini) |
| **Toplam** | **2026-11-27 → 2026-12-20: 24 takvim günü** | Dalga 1–3 tamam, Dalga 4'ün ≈ %30'u (≈ 143 / 474 g) | |

**Darboğaz kullanım sınırı, bilgisayar süresi değil.** Bir kademe kesintisiz 1–3 saatte bitiyor. Ancak Dalga 4'te haftalık kullanım hakkı yaklaşık 4A + 4B (≈ 140–150 plan günü) kadar işe yetti ve iki kez sınıra takıldık.

### 4.2 Kalan iş

| Kalan | Plan eforu | Birim |
|---|---|---|
| 4B'nin kalanı (3 birim + 487 metnin çevirisi) | ≈ 18 g | 3 |
| 4C | 128 g | 21 |
| 4D | 127 g | 19 |
| 4E | 37 g | 6 |
| 4F | 21 g | 3 |
| **Dalga 4'ün kalanı** | **≈ 331 g** | **52** |
| Dalga 5 (ertelendi, isteğe bağlı) | ≈ 135 g | — |

### 4.3 Bu hızla tahmin

| Ölçüt | Hesap | Sonuç |
|---|---|---|
| Kesintisiz bilgisayar süresi | Kademe başına 1,5–3 saat; 4 kademe ve 4B'nin kalanı | **≈ 8–12 saat** |
| Token | 4A: 66 g için ≈ 8,8 M → plan günü başına ≈ 0,13 M. Kalan 331 g × 0,13 M ≈ 45 M; büyük kademelerde inceleme payıyla | **≈ 45–60 milyon token** |
| Haftalık kullanım hakkıyla takvim | Bir haftalık hak ≈ 140–150 plan günü → 331 g ≈ 2,3 haftalık hak | **≈ 2,5–3 hafta** |
| **Dalga 4'ün tahmini bitişi** | Haftalık sınır her hafta yenilenirse ve araya başka iş girmezse | **≈ 2027-01-10 dolayı** |
| Dalga 5 de yapılırsa | ≈ 135 g ≈ 1 haftalık hak daha | **≈ 2027-01-17 dolayı** |

**Plan belgesindeki tahminle karşılaştırma:** Plan, tek geliştirici ve 5–6 paralel ajanla Dalga 4 için ≈ 88 iş günü (18–20 hafta) öngörüyordu. Gerçekleşen hızla Dalga 4'ün tamamı yaklaşık 4 takvim haftasına (2026-12-14 → ≈ 2027-01-10) iniyor.

**Tahmini uzatabilecekler:**
- 4C ve 4D en büyük ve en zor kademeler: kesin B-rep işlemleri, gün ışığı radyozitesi, ortak çalışma tutarlılığı. Daha fazla inceleme ve düzeltme turu gerekebilir.
- Her kademe sonunda birleştirme, çeviri ve uygulamada deneme yapılıyor.
- Sizin kararınızı bekleyen konular var: `main`'e birleştirme, KVKK metinlerinin hukukçuya onaylatılması, macOS imzalama.
- macOS/Linux ve gerçek cihaz denemeleri bu tahmine dahil değil: CI kapalı ve bu makinede bu sistemler yok.

**Kısaltma seçeneği:** Plan belgesindeki kesme sırası uygulanırsa (§7: önce kendi sunucunuzda render düğümü, sonra yıllık gün ışığı zinciri, sonra yol tam paketi…) kalan iş ≈ 270 g'ye, takvim ≈ 2 haftaya iner.

## Ek 5. Açık konular ve sınırlar

- **Doğrulanmayan platformlar:** macOS paketleri hiç denenmedi; Linux paketleri yalnız kapsayıcıda, sanal ekranla denendi. GitHub Actions hesap faturalama kilidi yüzünden CI ve Pages çalışmıyor. macOS imzalama için Apple Developer hesabı gerekiyor.
- **Çeviriler:** Yapay zekâ ile yapıldı; her dili anadili konuşan bir mühendisin gözden geçirmesi gerekiyor.
- **Mühendislik değerleri:** "Doğrulanmalı" işaretli standart değerleri kendi standart nüshanızla kontrol etmelisiniz. Telifli tablolar (CIE r-tabloları vb.) dağıtılmaz, kullanıcı içe aktarır.
- **Yükseltmeden önce de olan hatalar:**
  - `example_2000.dxf` açılırken hata veriyordu; 21 Aralık'ta giderildi.
  - Komut satırıyla verilen dosya ekranda açılmıyor.
- **Veri kaybı uyarısı:** Electron 45 ile açılan profil eski bir sürümle açılırsa tarayıcı tarafı IndexedDB verisi silinir. Test sırasında bir kez yaşandı; uygulama artık testlerde her zaman ayrı profille açılıyor.
- **Bekleyen birleştirme:** `dalga-4` dalı `main`'e birleştirilmedi; birleştirme kararı sizde.
