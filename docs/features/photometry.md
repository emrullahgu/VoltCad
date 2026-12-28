# Fotometri: EULUMDAT / IES ve noktasal aydınlık düzeyi

**Ne yapar:** Armatürün ışık dağılım dosyasını (.ldt EULUMDAT, .ies ANSI/IES LM-63) okur, seçilen armatür sembollerinin/bloklarının konumlarından yatay çalışma düzleminde ızgara noktalarının aydınlık düzeyini hesaplar; Emin, Eort, Emax ve U0 verir, değerleri ve isteğe bağlı eş aydınlık eğrilerini çizime yazar, sonucu elektrik hesap raporuna ekler. Kod: `src/photometry.js` (saf hesap), `src/ext/photometry.js` (arayüz).

**Komutlar**
- `FOTOMETRI` / `FOTOMETRİ` / `PHOTOMETRY` (menüde Elektrik → Aydınlatma → Fotometrik hesap; şeritte Aydınlatma → Hesap): armatürleri seçin (seçim yoksa komut seçim ister; Esc iptal eder). Seçimdeki eklemeler şöyle değerlendirilir:
  - aydınlatma kategorisindeki VoltCAD sembolleri (dinamik armatür dahil) armatürdür;
  - ilişkili dizi blokları (`VC_ARRAY_n`, ARRAYRECT) ile içinde VoltCAD aydınlatma sembolü bulunan bloklar kendileri armatür sayılmaz; içleri tam dönüşümle açılır (ekleme noktası, dönüş, ölçek/ayna, MINSERT satır/sütun kayması, blok baz noktası, OCS Z = −1);
  - VoltCAD dışı diğer blok eklemelerinin her biri tek armatürdür.

  Diğer VoltCAD sembolleri (priz, anahtar…), VoltCAD'in kendi blokları (`VC_…`, ör. antet) ve anonim (`*…`) bloklar atlanır. Diyalog armatür sayısını blok adına göre dökümüyle gösterir; yanlış blok sayılmadığını buradan denetleyin. Armatür konumu eklemenin ekleme noktasıdır.

  Seçimde kapalı polyline varsa en büyüğü hesap alanıdır. Yoksa komut alanı ister: kapalı polyline'a tıklanır ya da iki köşe verilir (dikdörtgen, DİKDÖRTGEN komutu gibi UCS eksenlerine hizalıdır). Diyalogda dosya yüklenir ; lamba akısı, C0 ofseti, montaj ve çalışma düzlemi yüksekliği, MF, ızgara aralığı ve eğri düzeyleri girilir. "Çizime yaz" ızgara değerlerini `E-AYD-HESAP` katmanına TEXT, eğrileri LWPOLYLINE, özeti MTEXT olarak tek geri alma adımıyla yazar. Geri alma çizim nesnelerini siler, rapora kaydedilen sonuç kalır; o sonuç Hesap sekmesinden silinir. Komut paftada çalışmaz.
- Hesap sekmesi → "Noktasal aydınlık düzeyi (fotometri)": tek armatür, tek nokta kontrolü (dosyadan I(C,γ) ya da elle I) ve rapora aktarılacak sonuçların listesi/silinmesi.
- Rapor (`RAPOR`): "3A. Ek hesaplar" altında alan başına tablo; veriler .vcad ile saklanır. Armatür tiplerinin dosya metinleri de proje verisinde (sıkıştırılmış) tutulur; sınırlar için bkz. illum.md (Saklama).
- Koşuda kullanılan armatürler, alan sınırı ve hesap girdileri sonuçla saklanır (`src`). Armatür taşınır, silinir, tipi değişir, alana armatür eklenir ya da sınır değişirse rapor sonucu **BAYAT** yazar; LPD ve UGR sonuçları da böyledir. MESAJLAR paletinde `aydinlatma-guncel` paketi (`src/ext/lightreport.js`) bayat sonuçları ve plandaki ARMYERLES özetlerini listeler. Kaynağı saklanmamış eski koşu kontrol edilemez.
- Tipi ya da montaj yüksekliği belirsiz olduğu için hesaba katılmayan blok varsa sonuç raporda sayısıyla yazılır; mahal ve güç yoğunluğu (LPD) sınırı "uygun" sayılmaz. Blok armatürse tip atayın, değilse seçime almayın.
- Seçimde genel armatürlerle birlikte yalnız acil çalışan armatür (`VC_ACIL_AYD`) varsa hesaba katılmaz ve bildirilir.

**Bağıntılar**
- Nokta kaynak, ters kare ve Lambert kosinüs kanunları: E = I·cos ε / d², d = h / cos γ, yatay düzlemde ε = γ ⇒ **E = I(C, γ)·cos³γ / h²**; toplam **E = MF · Σ I_i(C_i, γ_i)·cos³γ_i / h²**, γ = arctan(d/h), h = montaj yüksekliği − çalışma düzlemi yüksekliği (tüm armatürler için aynı).
- **U0 = Emin / Eort** (TS EN 12464-1'deki düzgünlük tanımı); Eort ızgara noktalarının aritmetik ortalamasıdır.
- MF kullanıcı girdisidir; bileşenleri CIE 97:2005'e göre MF = LLMF·LSF·LMF·RSMF.
- I(C, γ): C düzlemleri ve γ açıları arasında çift doğrusal enterpolasyon; ölçülen γ aralığı dışında 0. Denetim için dağılımdan akı Φ = ∫∫ I·sin γ dγ dC sayısal olarak gösterilir.
- **EULUMDAT** (A. Stockmar, 1990 biçim tanımı): satır 3 Isym; ışık şiddeti bloğu Isym=0: C(1…Mc), 1: tek düzlem, 2: C0–C180 (Mc/2+1), 3: Mc1 = 3·Mc/4+1 … Mc1+Mc/2 (C270→C0→C90), 4: C0–C90 (Mc/4+1). I [cd] = değer [cd/klm] · Φ_lamba(1. lamba seti, satır 26c) / 1000 · çevirme katsayısı (satır 24). Lamba setleri set başına 6 satır (26a–26f) okunur.
- **IES LM-63** (başlıksız LM-63-1986, `IESNA91`, `IESNA:LM-63-1995`, `IESNA:LM-63-2002`, `IES:LM-63-2019`; `[MORE]` desteklenir): tip C doğrudan okunur, tip B C'ye çevrilir, tip A reddedilir. `TILT` verisi (dosya içinde ya da ayrı dosyada) uygulanır. I = değer · çarpan · balast faktörü. Balast faktöründen sonraki alanın anlamı sürüme göre değişir. 1986/1991/1995'te "balast-lamba fotometrik faktörü"dür ve çarpan olarak uygulanır. 2002'de "gelecek kullanım" alanıdır (1 olmalı), uygulanmaz; 1 değilse uyarı verilir. 2019'da "dosya üretim türü" kodudur (ör. 1.10000), uygulanmaz ve bilgi satırında gösterilir. Lamba başına lm = −1 ise mutlak fotometri: akı ölçeklemesi yapılmaz. Simetri yatay açı aralığından: son açı 0 dönel, 0–90 çeyrek, 0–180 C0–C180, 90–270 C90–C270, 0–360 simetri yok.
- **Bozuk dosyalar:** ışık dağılımı eksik ya da kesikse dosya açık hatayla reddedilir. EULUMDAT'ın hesaba girmeyen bilgi alanlarındaki (Dc, DFF, LORL, boyut, güç) bozukluk dosyayı reddettirmez; boş çevirme katsayısı (satır 24) 1 alınır ve bildirilir. Negatif ışık şiddeti 0 alınır ve uyarı verilir. Ondalık virgülle yazılmış IES tanınır, ondalık okunur ve uyarı verilir (dış TILT dosyası hariç).
- Kullanıcı lamba akısı girerse ölçek = Φ_kullanıcı / Φ_dosya.

**Kabuller**
- C0 yönü = armatür bloğunun yerel +X ekseninin çizimdeki yönü, yani eklemenin dönüş açısı (iç içe/dizi bloğunda üst eklemelerin dönüşüyle birlikte) + isteğe bağlı C0 ofseti. C planda saat yönünün tersine artar, aynalı eklemede saat yönünde. Her iki biçimde de aynı C yönü kabul edilmiştir; C0–C180 düzlemine göre simetrik armatürlerde yön farkı sonucu değiştirmez, asimetrik armatürde üretici belgesiyle doğrulayın. EULUMDAT'ta doğrusal armatürün boyu C90–C270 doğrultusundadır; sembolün uzun kenarı yerel X ekseninde ise (Lineer sembolü) tipin C0 ofseti 90° girilmelidir. Tip bilgisinde bunun için uyarı çıkar. FOTOMETRİ, YUZEYHESAP, UGRNOKTA ve ISIKSAHNE sonucu da ışık yayan alanın boyu sembolün uzun kenarına dik kalan armatürleri sayar ve bildirir (`src/light/axischeck.js`; kare / yuvarlak sembolde ve kenar oranı 1,5'in altında kontrol edilemez). Ofset kendiliğinden değiştirilmez.
- Izgara: her yönde n = ⌈boyut/aralık⌉ hücre, nokta = hücre merkezi; çokgen dışı noktalar atlanır. Izgara UCS eksenlerine hizalıdır (UCS yoksa dünya eksenleri); UCS döndürülmüşse yazılar UCS açısında yazılır. Eş aydınlık eğrileri yarı aralıklı ayrı ağda marching squares ile (eyer hücrelerinde merkez ortalaması) hesaplanır.
- Varsayılanlar (montaj 2,8 m, çalışma düzlemi 0,85 m, MF 0,80, ızgara 0,5 m) proje kabulüdür ve arayüzde öyle etiketlenmiştir.

**Sınırlamalar**
- Varsayılan hesap yalnız doğrudan bileşendir; engeller ve gölgelenme hesaba girmez. Yansımalar için `RADYOZITE` ([radiosity.md](radiosity.md)), kamaşma için UGR komutları ([ugr.md](ugr.md)), düşey ve diğer ölçü türleri için [illum.md](illum.md); engel yoksa sonuç gerçek değerin altında kalır. Tam hesap için DIALux/Relux gibi yazılımlar gerekir.
- Nokta kaynak yaklaşımı: armatür boyutu hesap mesafesine göre büyükse (armatüre çok yakın noktalar) hata artar.
<!-- geliştirici -->- `parseIes` / `parseLdt` (eski API) IES `TILT=INCLUDE`/dosya ve tip A/B fotometriyi reddeder, EULUMDAT'ta 1. lamba setini kullanır.<!-- /geliştirici -->
- EULUMDAT dosyasında birden çok lamba seti varsa FOTOMETRİ penceresinde seçilir (bkz. `illum.md`). Tip A fotometri desteklenmez.
- Izgara en çok 100 000, eğri ağı en çok 120 000 düğüm.
- Dalga 2d L1 ile kalktı: armatür başına tip, montaj yüksekliği (ekleme Z'si dahil), eğim ve yanal eğim; aynı hesapta birden çok fotometri dosyası (bkz. `illum.md`). `pointIlluminance` tek yükseklikli eski özel durumdur.
- VoltCAD dışı bir blok içindeki VoltCAD dışı bloklar açılmaz: dış blok tek armatür sayılır. Diyalogdaki dökümle denetleyin.

**Testler**
- `tests/photometry.test.js`: ayrıştırıcılar, IES 2. alanın sürüme göre işlenmesi, simetri açılımı ve enterpolasyon. Elle doğrulanabilir değerler: izotrop 1000 cd, h = 2 m → 250 lx; ofsette I·cos³γ/h². Ayrıca iç içe blok ve OCS Z = −1 eklemeleri, ilişkili dizinin (VC_ARRAY_n) ilişkisiz kopyalarla aynı armatür konum/yönlerini vermesi.
- `tests/photometry-grid.test.js`: ızgara istatistikleri, UCS çerçevesinde değişmezlik, eğriler, DXF 2004 + ezdxf denetimi.
- `tests/r5-aydinlatma.test.js`: bağımsız yeniden hesap — ters kare / kosinüs, düzgün parıltılı disk (E = π·L·sin²α), akının korunumu, elle UGR, bozuk ve ondalık virgüllü dosyalar.
- <!-- geliştirici -->Sentetik dosyalar: `tests/photometry-fixtures.js`.<!-- /geliştirici -->
