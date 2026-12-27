# Katı (VSOLID) kesin B-rep alanı — `brep-solid-model`

Dalga 4B birimi. Mevcut VSOLID katısına isteğe bağlı kesin B-rep (OCCT sınır gösterimi) alanı ekler<!-- geliştirici --> (karar K-B4: ayrı
`VBREP` türü yok)<!-- /geliştirici -->. Saklama, görüntü önbelleği, `.vcad` girdisi ve kesin kütle özellikleri (MASSPROP) bu birimdedir. B-rep
**üreten** komutlar (kesin boolean, STEP içe aktarma, kesin modelleme) sonraki birimlerdedir (kernel3d-occt-backend, step-io,
brep-modeling-ops). Onlar sonuçlarını `solidFromShape` ile varlığa çevirir.

**Bu yazılım Open CASCADE Technology yazılımının olanaklarını kullanır.** (OCCT çalışma zamanı: [brep-runtime](brep-runtime.md))

## Kullanıcı için

- B-rep'li bir katı, OCCT modülü **kurulu olmasa da** açılır, çizilir, seçilir, DXF'e yazılır. Görünen şey kayıtlı görüntü
  ağıdır. Açılışta uyarı çıkmaz, indirme sorulmaz (<!-- geliştirici -->K-B2: <!-- /geliştirici -->modül ilk kullanımda onayla indirilir).
- **MASSPROP (KUTLEOZ)**: B-rep'li katıda "Kesin (B-rep, …)" bölümü görünür: hacim, yüzey alanı, kütle merkezi, kütle merkezine
  göre atalet momentleri ve çarpımları, asal momentler, dönme yarıçapları (birim yoğunluk ρ = 1). Ağ değerleri karşılaştırma
  için parantez içindedir. Atalet çarpımları Pxy = ∫xy dV (AutoCAD MASSPROP "Products of inertia" ile aynı işaret) olarak
  yazılır.
  - Değerler önce **önbellekten** gelir: katı oluşturulurken OCCT ile ölçülür ve dosyada saklanır. TAŞI / DÖNDÜR / AYNALA /
    ÖLÇEKLE sonrası dönüştürülür; modül gerekmez.
  - Eşit olmayan ölçek gibi genel bir dönüşümde alan ve atalet önbellekten çıkarılamaz. Modül kuruluysa (yalnız yerel
    önbellekten yüklenir, indirme sorulmaz) canlı OCCT ölçümü yapılır. Kurulu değilse ağ değeri gösterilir, "OCCT komutu"
    notu ve **B-rep modülü (OCCT)…** düğmesi çıkar.
- **Ağ boolean'ı** (BİRLEŞİM / ÇIKAR / KESİŞİM, Manifold ya da js çekirdeği) kesin B-rep'i taşıyamaz. Sonuç ağ katısıdır,
  ileti "… katının kesin B-rep verisi düştü …" der (K-B6, önerilen seçenek). Geri al işlenenleri B-rep'leriyle geri getirir.
- **KATIBREP** (`BREPBILGI`, `BREPINFO`): seçimdeki (seçim yoksa bütün çizimdeki) katıların B-rep sayısı ve boyutu, modül
  durumu. Seçimde B-rep'li katı varsa **Seçimin B-rep verisini sil** (dosyayı küçültür, katı ağ katısı olarak kalır; tek geri
  alma adımı) ve **B-rep modülü (OCCT)…** düğmeleri.
- DXF/DWG'ye B-rep yazılmaz (açık kaynak ACIS SAT yazıcısı yok); POLYFACE ağı yazılır. Kayıpsız saklama `.vcad`'dedir.

## Veriler (`src/brep/entity.js`)

Katı, ekranda gösterilen üçgen ağıyla birlikte saklanır; B-rep bunun kesin karşılığıdır. Birleşim, çıkarma, kesişim ve süpürme gibi
ağ üzerinde çalışan işlemlerin sonucunda B-rep yoktur. Ağ başka bir yolla (eski sürüm, eklenti) değişmişse B-rep kullanılmaz: yanlış kesin
değer yerine ağ değeri gösterilir.

<!-- geliştirici -->
```
VSOLID {
  …, mesh: 'vcm1:…',             // görüntü önbelleği (B-rep'in üçgenlenmiş hâli, Float64)
  brep: 'ocb1:<base64>'          // OCCT ikili BRep (BinTools; toBREPBinary) — varsayılan
      | 'oct1:<base64>',         // OCCT metin BRep (UTF-8; toBREP)
  brepInfo: { v: 1, occt: '5.27.0', mk: '<ağ anahtarı>',
              props: { volume, area, centroid[3], inertia[9], bbox[6] } }   // yerel (dönüşümsüz) kesin değerler
  _xf?: [a,b,c,d,e,f]            // TAŞI/DÖNDÜR/ÖLÇEKLE/AYNALA birikimi (değişmedi)
}
```

- B-rep **yerel** koordinatlarda saklanır. Dünya B-rep'i = yerel B-rep + `_xf`. `xfMatrix(_xf, m, zOff)`, kernel3d `xfMesh`
  ile birebir aynı 3×4 matrisi verir: x' = a·x + c·y + e, y' = b·x + d·y + f, z' = z·√|ad − bc|.
- **Tutarlılık**: `brepInfo.mk`, oluşturma anındaki `mesh` dizgisinin 64 bit özetidir (FNV-1a ×2; kriptografik değil).
  Ağı B-rep'ten geçmeden değiştiren bir işlem (eski sürüm, eklenti) eşleşmeyi bozar. Durum o zaman `stale` olur ve B-rep
  **yok sayılır**, yanlış kesin değer göstermektense ağa düşülür. Durumlar: `none` | `ok` | `stale` | `bad` (okunamıyor,
  ör. eksik zip girdisi).
- `makeSolidEntity` (yeni ağdan katı) B-rep alanlarını kopyalamaz. Ağ boolean'ı, süpürme vb. sonuçlar bu yüzden B-rep'sizdir.
- `solidFromShape(s, h, props, history)`: OCCT şeklini ölçer, görüntü ağını üretir, BRep'i kodlar. Görüntü ağı şekil sınır
  kutusu merkezine ötelenip üçgenlenir, merkez Float64'te geri eklenir. occt-wasm üçgen köşelerini Float32 verir; UTM
  ölçeğinde (X ≈ 500000) yerinde üçgenlense köşeler ~3 cm kayardı. Bölüm sayısı `VCSOLIDSEG` ile aynı anlamdadır
  (doğrusal sapma = 1e-3 · köşegen, açısal = 2π / bölüm).
- `refreshDisplayMesh`: görüntü ağını B-rep'ten yeniden üretir (B-rep ve önbellek değişmez).
<!-- /geliştirici -->

## Kesin özellikler (`src/brep/massprop.js`)

Değer sırasıyla B-rep modülünden, dosyada saklanan ölçümden ya da ağdan alınır; "Kesin" yazısı yalnız ilk ikisinde görünür.
- Taşıma, döndürme, aynalama ve eşit ölçekte saklanan kesin değerler dönüştürülür, modül gerekmez. Sınır kutusu yalnız eksenlere paralel
  dönüşümde kesin kalır.
- Eşit olmayan ölçekte hacim ve kütle merkezi dönüştürülür; yüzey alanı ve atalet için modül gerekir.
- Harita koordinatlarında (X ≈ 500 000) ağdan hesaplanan hacim yaklaşık milyonda bir sapar; kesin değer etkilenmez.

<!-- geliştirici -->
Kaynak sırası: canlı OCCT (`measureExact`) → önbellek (`exactProps`) → ağ (`solidInfo.mesh`).

| `_xf` türü | Hacim | Kütle merkezi | Alan | Atalet | Sınır kutusu |
|---|---|---|---|---|---|
| öteleme, 90° katı döndürme/aynalama | kesin | kesin | kesin | kesin | kesin |
| benzerlik (döndürme, aynalama, eşit ölçek k) | ·k³ | afin | ·k² | k⁵·R I Rᵀ | eksen hizalıysa |
| genel afin (eşit olmayan ölçek, kayma) | ·\|det\| | afin | — (OCCT) | — (OCCT) | eksen hizalıysa |

Tanımlar OCCT `GProp_GProps` ile aynıdır: V = ∫dV, C = (1/V)∫r dV, I = ∫(|r−C|²E − (r−C)(r−C)ᵀ) dV. Asal momentler
simetrik 3×3 Jacobi dönüşleriyle bulunur, dönme yarıçapı k = √(I/V).

- `kernel3d/api.js solidInfo` dalı: geçerli B-rep varsa `volume`, `area`, `centroid`, `bbox` önbellekteki kesin değerlerdir.
  Dönüştürülemeyen alan ağdan kalır. Ağ değerleri her zaman `info.mesh` altındadır. `info.brep` durumu, `info.exact` kaynağı ve
  ataleti verir. B-rep'siz katılarda çıktı eskisiyle aynıdır.
- **Canlı ölçüm hassasiyeti**: dünya şekli OCCT'ye L·(x − c₀) olarak (yerel kütle merkezi orijinde) verilir, öteleme
  sonradan Float64'te eklenir. Aksi hâlde X ≈ 500000'de OCCT'nin atalet tensörü göreli ~3e-4 sapıyordu (sınamada görüldü).
  Önbellek ölçümü (`measureShape`, `solidFromShape` kullanır) da aynı nedenle şekli sınır kutusu merkezine öteleyip ölçer:
  1,1×2,2×3,3 kutu (500000,3; 4400000,7; 12,9) konumunda yerinde ölçülünce Izz −%1,4 sapıyor, sahte Ixy ≈ 0,002 çıkıyordu;
  şimdi analitik değere ~1e-9 göreli (STEP içe aktarma, saha koordinatlı modeller).
- **occt-wasm 5.27 `transform` sınırı**: yalnız benzerlik dönüşümlerini doğru uygular. diag(2,1,1) için hacmi koruyan eşit
  ölçek (2^(1/3)) yapar, kaymayı yok sayar (sınamada görüldü). Bu yüzden `applyMatrix` benzerlik dışı matrislerde
  `generalTransform`'u kullanır (yüzler B-spline'a çevrilir, ölçüm uyarlamalı, göreli ~1e-7).
- Bilinen sınır (bu birimin dışında): kernel3d `meshVolume` orijine göre işaretli dört yüzlülerle toplar. UTM ölçeğinde ağ
  hacmi göreli ~1e-6 sapar (20×10×30 kutu, X = 500000: 6000,0098). Kesin değer bu durumda önbellekten / OCCT'den gelir.
  Ağ tarafındaki düzeltme kernel3d-occt-backend birimindedir ("X = 500000'de hacim hassasiyeti").
<!-- /geliştirici -->

## `.vcad` (`src/vcadfile.js`)

B-rep `.vcad` dosyasında kayıpsız saklanır. Dosyadaki B-rep verisi bulunamazsa "Katının B-rep verisi bulunamadı (ağıyla açıldı)" uyarısı
verilir ve katı ağıyla açılır. B-rep'i tanımayan eski bir VoltCAD sürümü katıyı ağıyla açar; o sürümde kaydedilirse B-rep kaybolabilir.

<!-- geliştirici -->
- Düz JSON dosyada `brep` alanı dizgi olarak durur.
- Ağ + B-rep verisi `meshZipMin`'i (256 KiB) aşarsa dosya zip olur. Her B-rep `brep/<n>.brep` girdisinde ham baytlarla saklanır
  (BRep sıkıştırılmamış biçimdir: deflate level 6). JSON'da `vcad-brep:brep/<n>.brep#bin|txt` başvurusu kalır.
- Okurken girdi yoksa uyarı verilir ("Katının B-rep verisi bulunamadı (ağıyla açıldı)"). Başvuru dizgisi kalır (durum `bad`),
  katı ağıyla açılır.
- Gidiş-dönüş bayt bayt aynıdır: OCCT'de yeniden kurulan şeklin hacmi bit düzeyinde aynı çıkar (sınama).
- B-rep'siz dosyaların çıktısı değişmez. Eski sürümler bilinmeyen `brep` / `brepInfo` alanlarını olduğu gibi taşır. Zip'teki
  `brep/` girdilerini okuyamazlar: başvuru dizgisi kalır, katı ağıyla açılır, sonraki kayıtta B-rep kaybolabilir.
<!-- /geliştirici -->

## Biçim sürümü

Saklanan B-rep yalnız VoltCAD içindir. FreeCAD ya da CAD Assistant ile uyumu doğrulanmadı; başka programa aktarmak için STEP kullanın.

<!-- geliştirici -->
- `toBREPBinary` çıktısının başlığı `Open CASCADE Topology V4` (BinTools biçim sürümü 4; occt-wasm 5.27.0'da gözlendi). Metin
  biçimi `CASCADE Topology V3`.
- Masaüstü OCCT sürümleriyle (FreeCAD, CAD Assistant) ikili uyumu **doğrulanmalı**. Plan "V8 ikili uyumu" diyordu, gözlenen
  başlık V4'tür. Değişim biçimi olarak STEP (step-io) önerilir. `.brep` girdisi VoltCAD'in kendi saklamasıdır.
<!-- /geliştirici -->

## Gizlilik

B-rep verisi yalnız `.vcad` dosyasına yazılır, hiçbir yere gönderilmez. MASSPROP modülü kendiliğinden indirmez.

<!-- geliştirici -->
B-rep verisi yalnız `.vcad` dosyasına yazılır. Bu birim ağ çıkışı yapmaz. OCCT modülünün indirilmesi occt-runtime'ın onaylı
akışıdır (egress-gate). MASSPROP indirme **sormaz**, modülü yalnız yerel önbellekten yükler.
<!-- /geliştirici -->

## Sınamalar

`tests/brep-entity.test.js`: saklama biçimi, durumlar, xfMatrix ↔ xfMesh, önbellek dönüşümleri (TAŞI/DÖNDÜR/AYNALA/ÖLÇEKLE,
hacim ağa 1e-6 içinde), Jacobi, MASSPROP metni ve OCCT yönlendirmesi, atalet çarpımı işareti (45° döndürülmüş kutu), MASSPROP eylem sarmalayıcısı
(özgün bölge eylemi / eşzamanlı önbellek yolu / sahte rt ile canlı yol ve OCCT düğmesi), `.vcad` (JSON/zip, eksik girdi), eski fikstür
(`tests/fixtures/brep/eski-vsolid.vcad`), OCCT'siz açılış (3B, DXF), ağ boolean'ında düşürme ve ileti, KATIBREP silme.
Gerçek OCCT ile (ikili varsa): `solidFromShape`, `.vcad` gidiş-dönüşünde bit düzeyinde aynı hacim, dönüşüm sonrası canlı =
önbellek = ağ, genel afin canlı ölçüm, silindir πr²h, UTM'de görüntü ağı ve önbellekteki atalet, metin BRep, ağ yenileme.
