# Kesin katı çekirdeği (OCCT) — `kernel3d-occt-backend`

Dalga 4C birimi. Katı çekirdeğine (kernel3d) `occt` arka ucunu ekler:

- kesin B-rep boolean (birleşim, fark, kesişim),
- ağ ↔ B-rep köprüsü,
- kesin yay, daire ve elips kenarlı ekstrüzyon ve döndürme.

Altyapı olarak [brep-runtime](brep-runtime.md) (OCCT WASM çalışma zamanı) ve [brep-model](brep-model.md) (VSOLID'in B-rep alanı)
kullanılır.

**Bu yazılım Open CASCADE Technology yazılımının olanaklarını kullanır.**

## Kullanıcı için

### Ne kazanılır

- **Kesin boolean.** `BİRLEŞİM` / `ÇIKAR` / `KESİŞİM` (`UNION` / `SUBTRACT` / `INTERSECT`, `KATIBIRLESIM` …) OCCT'de B-rep
  üzerinde yapılır. Sonuç B-rep'li bir katıdır. Hacim, alan, kütle merkezi ve atalet kesin değerlerdir; MASSPROP bunları
  gösterir. Silindirli bir delik açılsa bile delik gerçek silindir yüzüdür, çokgen değildir.
- **B-rep korunur.** Eski ağ boolean'ı B-rep'li işlenenin kesin verisini düşürür ([brep-model](brep-model.md)). Modül
  kuruluysa ve `VCSOLIDKERNEL=auto` ise, işlenenlerden biri B-rep'li olduğunda boolean kendiliğinden OCCT'de yapılır ve
  B-rep düşmez.
- **Kesin profil.** `VCSOLIDEXACT` açıkken KATIEXTRUDE ve DONDUR3B, yaylı polyline'ın yaylarını, daireyi ve elipsi örneklemeden
  gerçek eğri olarak kullanır. Daire profilinin ekstrüzyonu gerçek silindirdir: hacim πr²h'ye 1e-9 göreli içinde eşittir.
  Bölgede (REGION) delikler ve adalar desteklenir. Döndürmede delikler de döndürülüp çıkarılır; ağ yolu bunları yok sayar.
- **Ağ ↔ B-rep köprüsü.** B-rep'i olmayan (eski ya da DXF'ten gelen) ağ katıları boolean'a girerken B-rep'e çevrilir. Her üçgen
  bir yüz olur, yüzler dikilir ve katılaştırılır. Aynı düzlemdeki komşu yüzler birleştirilir. Çevirme kayıpsızdır: ağ
  çokyüzlüsünün hacmi aynen korunur. Eğri yüzeyler ise ağ çözünürlüğünde kalır; bu durum iletide yazılır.

### Ayarlar

| Değişken | Varsayılan | Anlam |
|---|---|---|
| `VCSOLIDKERNEL` | `auto` | Boolean çekirdeği. `auto`: işlenenlerden biri B-rep'liyse ve modül kuruluysa OCCT, değilse Manifold (yüklüyse) ya da yerleşik `js`. `occt`: her zaman OCCT. `manifold`, `js`: ağ çekirdeği (B-rep düşer). |
| `VCSOLIDEXACT` | `1` | `0`: kesin profil kapalı, `auto` boolean da B-rep korumaz (yalnız `VCSOLIDKERNEL=occt` boolean'ı kesindir). `1`: `VCSOLIDKERNEL=occt` iken KATIEXTRUDE / DONDUR3B de kesin, `auto` boolean B-rep'i korur. `2`: her zaman kesin (boolean ve profil). |

Örnek: `VCSOLIDKERNEL` → `occt` yazıldığında boolean, ekstrüzyon ve döndürme kesin olur.

### Modül kurulu değilse

- OCCT modülü bu komutlarda **hiçbir zaman indirilmez** ve indirme sorulmaz. Yalnız daha önce `OCCT` komutuyla kurulmuş modül
  yerel önbellekten yüklenir. İndirme ve kurulum için `OCCT` komutu kullanılır ([brep-runtime](brep-runtime.md)).
- Kesin işlem **açıkça istenmişse** (`VCSOLIDKERNEL=occt` ya da `VCSOLIDEXACT=2`), işlem ağ (mesh) çekirdeğiyle yapılır. İletiye
  şu not eklenir: "Kesin işlem için B-rep modülü (OCCT) kurulu değil; işlem ağ (mesh) çekirdeğiyle yapıldı. Kurmak için: OCCT
  komutu."
- `auto` kipinde (B-rep'li işlenen var, açık istek yok) eski davranış sürer: ağ boolean'ı yapılır ve "B-rep verisi düştü …
  OCCT komutu" uyarısı çıkar.
- Bir komutta birden çok profil varsa modül yüklemesi yalnız bir kez denenir.

### OCCT işlemi başarısız olursa

- Bazı durumlarda OCCT boolean'ı hata verir (`BooleanFailed`), geçersiz şekil üretir ya da profilden yüz kurulamaz. O zaman
  işlem ağ çekirdeğiyle yinelenir. İletiye şu not eklenir: "Kesin (OCCT) işlem başarısız (…); işlem ağ (mesh) çekirdeğiyle
  yapıldı."
- Geçersiz sonuç önce bir kez OCCT `fixShape` ile onarılmaya çalışılır.
- 20 000 üçgenden büyük ağ katıları B-rep'e çevrilmez (`TOO_LARGE`); ağ yoluna düşülür. Sınır `MAX_MESH_TRIS`'tir. Üçgen başına
  bir yüz dikmek büyük ağlarda saniyeler sürer.
- Her komut yine **tek geri alma adımıdır**. Hesap sürerken çizim değişirse sonuç uygulanmaz.

## Hassasiyet

- İşlenenler önce ortak bir merkeze (c) ötelenir; c sınır kutularının merkezidir ve **tamsayıya yuvarlanır**. İşlem orijin
  çevresinde yapılır, sonuç +c ile geri taşınır. Geri taşıma bir OCCT konum dönüşümüdür ve kayıpsızdır.
- c tamsayı olduğu için x − c ve (x − c) + c Float64'te kesindir (Sterbenz önsavı). Bu, UTM ölçeğinde (X ≈ 500000) de geçerlidir.
- Kütle özellikleri ve görüntü ağı için brep-model'in orijine öteleyerek ölçme ve üçgenleme kuralları geçerlidir.
- Testte X = 500000'de silindir hacmi πr²h'ye 1e-9 göreli içinde eşittir. Kutu − silindir farkı a³ − πr²h'ye, küp farkı
  0,875'e aynı hassasiyetle eşittir.
- Elips: OCCT kütle özellikleri (BRepGProp, öntanımlı Gauss integrasyonu) elips yüzünde ~1,4e-7 göreli sapma verdi. Daire ve
  doğru kenarlarda sapma 1e-15 düzeyindedir. Elips hacmi bu yüzden 1e-6 ile sınanır. Daha sıkı integrasyon (eps'li
  `VolumeProperties`) occt-wasm 5.27'de dışa açık değildir (**doğrulanmalı**).

## Geliştirici için

### `src/brep/ops-basic.js`

DOM'suz. OCCT çağrıları yalnız çalışma zamanı (`rt`) ya da onun `withScope` kapsamı (`s`) üzerinden yapılır.

| İşlev | İş |
|---|---|
| `ensureOcct(rt)` | `rt.tryEnsure({interactive: false})`; indirme sormaz |
| `meshToShape(s, mesh, {offset, maxTris})` | ağ → katı (`buildTriFace` × n, `sewAndSolidify`, `unifySameDomain`) |
| `loopWire / loopFace(s, loop, z, offset)` | kesin halka → tel / yüz (`makeLineEdge`, `makeArcEdge`, `makeCircleEdge`, `makeEllipseArc`) |
| `booleanShapes(s, kind, A, B)` | `fuse` / `fuseAll`, `cut` / `cutAll`, `common`; boş sonuç; `isValid` + `fixShape` |
| `extrudeProfileShape`, `revolveProfileShape` | delikler taşırılmış araç katılarıyla çıkarılır (eş düzlemli kapak yüzü olmaz) |
| `exactBooleanEntities(rt, kind, A, B, {props, history, segments, worldMesh})` | VSOLID'ler → B-rep'li VSOLID; B-rep'li işlenen kayıtlı B-rep'iyle (dünya, `_xf` uygulanmış) girer |
| `exactExtrudeEntity`, `exactRevolveEntity` | kesin profil → B-rep'li VSOLID |
| `booleanMeshes(rt, kind, meshes)`, `createOcctEngine(rt)` | kernel3d `runOp` sözleşmesinde ağ girdili kesin boolean |
| `ExactOpError` (`code`: `UNAVAILABLE`, `BOOLEAN_FAILED`, `TOO_LARGE`, `BAD_PROFILE`, `BAD_KIND`), `describeExactError(err, t)` | hatalar (iletiler `N_` ile işaretli Türkçe anahtarlar) |

### kernel3d `engine: 'occt'`

`runOp('boolean', {kind, meshes, engine: 'occt'})` (`src/kernel3d/manifold-backend.js`):

- Motor `setOcctEngine(fn)` ile verilir. `src/ext/solid3d.js` açılışta ana iş parçacığındaki örneğe `createOcctEngine(getBrepRuntime)`
  bağlar. Bu örnek `runInline` ve eklentilerin kullandığı örnektir.
- Katı çekirdeği işçisinde (`src/kernel3d/worker.js`) motor yoktur. OCCT kendi işçisinde çalışır; çekirdekler arasında tutamaç
  taşınamaz. Bu yüzden işçide `engine: 'occt'` ağ yoluna düşer. Komutlar kesin yolu doğrudan `ops-basic.js` ile çalıştırır.
- Motor yoksa ya da hata verirse işlem `auto` ile yinelenir. Sonuca iki alan eklenir:
  - `occtFallback: {reason, detail}`; `reason` değerleri `UNAVAILABLE`, `BOOLEAN_FAILED`, `TOO_LARGE` …
  - `note`: `OCCT_FALLBACK_NOTE`, çevrilmemiş Türkçe anahtar.
- Başarılı sonuçta `backend: 'occt'` ve kesin `volume` döner. Sonuçta ayrıca `brep` (`ocb1:` dizgisi) ve `brepProps` bulunur.
- `info` işlemi `occt: true|false` döndürür. Motor kayıtlıysa `backends` dizisinde `occt` ilk sıradadır.

### `src/kernel3d/profile.js`

`exactProfileOf(e, {segments})`, `solidProfileOf` ile aynı nesneleri ve gruplamayı kullanır, fakat halkaları örneklemez:

- `{kind: 'bulge', pts: [{x, y, b}…]}`: kapalı yaylı halka; kenar i, pts[i] → pts[i+1], bulge `pts[i].b`.
- `{kind: 'circle', cx, cy, r}`.
- `{kind: 'ellipse', cx, cy, mx, my, ratio}`.

Her halkada ayrıca `ring` bulunur: aynı halkanın örneklemesidir ve gruplama ile ağ yedeği için kullanılır.

OCS Z = −1 olan nesnede x aynalanır ve bulge işareti çevrilir; sonuç `model3d.profileOf` ile aynı WCS geometrisidir.
`bulgeArcMid(p, q, b)` yayın orta noktasını verir; OCCT `makeArcEdge` için kullanılır.

## Dosyalar

| Dosya | İş |
|---|---|
| `src/brep/ops-basic.js` | OCCT temel işlemleri, köprü, yüksek düzey varlık işlemleri, kernel3d motoru |
| `src/kernel3d/manifold-backend.js` | `engine: 'occt'` dalı, `setOcctEngine`, `occtFallback` |
| `src/kernel3d/profile.js` | `exactProfileOf`, `bulgeArcMid` |
| `src/ext/solid3d.js` | `VCSOLIDKERNEL=occt`, `VCSOLIDEXACT`, `exactDecision`, komutlarda kesin yol ve ağ yoluna düşme iletileri |
| `tests/brep-boolean.test.js` | sınamalar |

## Testler

`tests/brep-boolean.test.js`:

- Modülsüz sınamalar:
  - kesin profil: bulge korunur, yay orta noktası, OCS aynası, daire / elips / bölge (delik + ada);
  - karar tablosu ve sistem değişkenleri;
  - `engine: 'occt'` motor yokken ve motor hata verince ağ yoluna düşme;
  - komutlarda "kurulu değil → OCCT komutu" iletisi ve `BooleanFailed` bildirimi;
  - indirme onayının istenmediği (`{interactive: false}`), yüklemenin profil başına yinelenmediği.
- **Gerçek OCCT** (ikili bulunursa: `node_modules/occt-wasm` ya da `VOLTCAD_OCCT_WASM=<yol>`):
  - `tests/kernel3d.test.js` boolean vakaları `engine: 'occt'` ile geçer: 1 m küp − 0,5 m küp = 0,875 (üç yerleşim, mm
    ölçeğinde 4,5e6 uzaklıkta); V(A∪B) + V(A∩B) = V(A) + V(B); yüz yüze ve ayrık birleşim; boş kesişim; üç işlenen;
    çokgen delik; silindir ağlarında kapsama-dışlama. Sonuç ağları su geçirmezdir.
  - `TOO_LARGE` sınırında ağ yoluna düşme.
  - Kesin daire ekstrüzyonu πr²h (1e-9), alan, kütle merkezi ve sınır kutusu; X = 500000'de aynı hassasiyet; görüntü ağı
    Float32'ye yuvarlanmaz.
  - Yaylı polyline (kanal, negatif yükseklik), delikli + adalı bölge, elips.
  - DONDUR3B: halka π(R² − r²)h, çeyrek tur, delikli profil (Pappus), kısmi açıda delik.
  - Kesin boolean: B-rep'li silindir (auto kipinde) kutudan çıkarılır, a³ − πr²h (1e-9); B-rep korunur. Katman, renk ve geçmiş
    korunur; tek geri alma adımıdır. X = 0 ve X = 500000'de sınanır. `occt` kipinde B-rep'siz kutular 0,875 verir. Boş kesişimde
    çizim değişmez.
  - Tutamaç sayısı işlemlerden sonra değişmez.

## Doğrulanmamış

- Tarayıcıda ve Electron'da elle deneme: komutlar OCCT işçisinde (`src/brep/worker.js`) çalışır. Ağ → B-rep köprüsünde her üçgen
  bir ileti gidiş-dönüşüdür; birkaç bin üçgenlik ağlarda süre ölçülmedi.
- macOS / Linux.
- OCCT'nin eş düzlemli ve teğet durumlardaki boolean sağlamlığı: testlerde yüz yüze birleşim geçti, genel durum OCCT'nin kendi
  sınırıdır.
- Elips hacmindeki ~1e-7 sapmanın kaynağı (yukarıda).
