# Gün ışığı gök modelleri ve gök bölütlemesi (Dalga 4, dl-sky)

<!-- geliştirici -->

**Ne yapar:** Gün ışığı hesaplarının ortak çekirdeğidir. Gökyüzünün parıltı dağılımını beş modelle verir: düzgün gök, CIE geleneksel kapalı gök, CIE genel gök (ISO 15469 / CIE S 011'in 15 standart tipi), CIE açık gök ve Perez tüm-hava gök modeli. Gök yarıküresini Tregenza (145 parça) ya da Reinhart MF n alt bölütlemesiyle parçalara ayırır. Her parçaya parıltı ve aydınlık düzeyi payı atanır. Buna **gök vektörü** denir.

Bu birimin arayüzü ve komutu yoktur. Saf, DOM'suz modüllerdir, işçi (worker) içinde de çalışır. Kullanan birimler: dl-climate, dl-df-splitflux, dl-skyrad, dl-dc, render-gltf-blender-bundle.

> Hesap tamamen yereldir, ağ kullanılmaz. CIE gök katsayıları ve Perez 1993 katsayıları yayımlanmış makale değerleridir, VoltCAD ekibince birincil kaynaktan **doğrulanmamıştır** (`kullanici_dogruladi: false`). Kullanıcı lisanslı ISO 15469 nüshasıyla karşılaştırıp kendi tablosunu verebilir (§6 K-G1).

## Dosyalar
| Dosya | İçerik |
|---|---|
| `src/daylight/sky.js` | `skyModel` (genel üretici), `cieOvercastRel`, `cieGeneralSky`, `cieSkyParams`, `CIE_SKY_TYPES`, `perezParams` (ε, Δ), `perezCoefficients`, `perezSky`, `PEREZ_1993`, `PEREZ_LIMITS`, `PEREZ_DOMAIN`, `skyError`, `horizontalIlluminance`, `normalizeSky`, `skyVector`, `brightestPatch`, `angleBetween`, `skyModelLabel`, `cieSkyTypeLabel` |
| `src/daylight/skypatches.js` | `reinhartPatches(mf, {ground})`, `tregenzaPatches`, `patchCount`, `patchIndex`, `rowHeight`, `TREGENZA_ROW_COUNTS`, `MAX_MF` |
| `src/rules/cie-sky-types.json` | 15 tipin a, b, c, d, e katsayıları; dereceleme (I–VI) ve saçılma (1–6) grupları; `kullanici_dogruladi: false` |
| `tests/daylight-sky.test.js` | Kabul sınamaları (aşağıda) |

## Kurallar
- Açılar derece cinsindendir. Azimut kuzeyden saat yönünde ölçülür (doğu = 90°).
- Yön vektörü x = doğu, y = kuzey, z = yukarı. `src/pv/sun.js` `sunVector` ile aynıdır.
- Modeller **göreli** parıltı verir. CIE modellerinde L(zenit) = 1'dir. Mutlak değer için `normalizeSky(model, {Eh})` ya da `{Lz}` kullanılır. `skyVector` aynı hedefleri alır.
- Güneş yüksekliği 0'ın altındaysa dağılımın biçimi için 0°'a kırpılır (`sunClipped: true`). Bu durum alacakaranlıkta işe yarar.
- Güneşin kendi diski bu modellere dahil değildir. Dolaysız güneş ayrıca hesaplanır.

## Modeller
| Model | Bağıntı | Not |
|---|---|---|
| `uniform` | L = Lz | Eh = π·Lz |
| `cie-overcast` | L = Lz·(1 + 2·cos Z)/3 | Moon & Spencer 1942, CIE 1955. Zenit/ufuk oranı 3:1, Eh = (7π/9)·Lz |
| `cie` | L/Lz = f(χ)·φ(Z) / (f(Zs)·φ(0)) | φ(Z) = 1 + a·exp(b/cos Z), φ(90°) = 1. f(χ) = 1 + c·[exp(dχ) − exp(dπ/2)] + e·cos²χ. Tip 1…15 ya da özel {a,b,c,d,e}; kullanıcı tablosu `table` ile verilir |
| `cie-clear` | Tip 12 (CIE standart açık gök), `polluted: true` ile tip 13 | CIE 110-1994 / Kittler açık gök bağıntısının genel gök karşılığı |
| `perez` | lv = [1 + a·exp(b/cos Z)]·[1 + c·exp(dγ) + e·cos²γ] | Perez, Seals, Michalsky 1993. Katsayılar ε kutusuna, Δ'ya ve güneş zenit açısına bağlıdır. ε kutusu 1'de c ve d özel bağıntıyla hesaplanır |

### Perez ayrıntıları
- ε ve Δ doğrudan verilebilir. Verilmezse DHI, DNI, güneş yüksekliği ve yılın günü (ya da `dniExtra`) ile hesaplanır.
- Tanımlar Perez 1990 ile aynıdır: κ = 1,041, Zs radyan. Δ = DHI·m / E0.
- ε kutuları ve hava kütlesi `src/pv/transpose.js`'ten (`perezBin`, `airmassRelative`), E0 `src/pv/decomp.js` `extraRadiation`'dan gelir. Yeni algoritma yazılmadı.
- Varsayılan olarak ε [1, 12], Δ [0,01, 0,6] aralığına kırpılır (`PEREZ_LIMITS`). Bu aralık ölçüm kümesinin kabaca kapsadığı aralıktır ve **doğrulanmalıdır**. `clamp: false` ile kırpma kapatılır.
- ε < 1 sayısal gürültüdür ve 1'e çekilir. ε = 1 uç durumunda bütün değerler sonlu ve negatif değildir (sınanır).
- Negatif çıkan parıltı 0'a kırpılır. Model bazı uç durumlarda negatif değer verebilir.
- **Tanım bölgesi düzeltmesi (`PEREZ_DOMAIN`, doğrulanmalı):** 1,065 ≤ ε < 2,8 kutularında (kutu 2–5) Δ < 0,2 için a < −1 ve b ≳ 0 olur. Bu durumda dereceleme terimi 1 + a·exp(b/cos Z) bütün yarıkürede negatiftir ve kırpmadan sonra gök tümüyle kararır. Örnek: DHI 50, DNI 50, güneş 45° (ε 1,66, Δ 0,053). Bu kutularda Δ en az 0,2'ye çekilir. Kavram Radiance `gendaylit`'in parametre denetiminden alındı, kod kopyalanmadı. Kural birincil kaynaktan doğrulanmalıdır. `domain: false` ile kapatılır.
- **Güvence (`guard`, varsayılan açık):** Düzeltmeden sonra gökte yeterli ışık yoksa, yani kaba örneklemede parıltısı 0'dan büyük noktaların payı %25'in altındaysa, Δ 0,02 adımlarla 0,6'ya dek artırılır. Bu durum ör. 2,8 ≤ ε < 4,5 kutusunda yüksek güneş ve Δ < 0,06 için olur. Yine ışık yoksa CIE geleneksel kapalı gök biçimine düşülür. Model hiçbir zaman sessizce sıfır gök döndürmez.
- Ne yapıldığı işaretlenir: `perezSky(...).info` ve `skyModel(...).params` içinde `delta` (kullanılan), `deltaInput` (verilen), `adjusted` (Δ değişti), `fallback` (`null` ya da `'cie-overcast'`) bulunur. `skyModel` çıktısında `adjusted` ve `fallback` üst düzeyde de vardır. `guard: false` ham modeli verir.
- Sınanan aralık: ε 1…12, Δ 0,01…0,6, güneş 2…88° ızgarasında tümüyle karanlık gök kalmaz ve kapalı göke düşülmez. Akla yatkın DHI 30–150, DNI 0–800, güneş 5–85° çiftleri 8 ε kutusunun hepsine düşer ve hepsinde parça toplamı Eh'ye eşittir.
- Kısmi kırpma hâlâ olabilir: gökün bir bölümü 0 parıltılı kalabilir. Bu modelin kendi davranışıdır ve işaretlenmez.
- DHI ≤ 0 ise gök karanlıktır (`dark: true`), bütün parıltılar 0'dır.
- Işık etkinliği (W → lm) bu birimde yoktur, dl-climate'tedir. Mutlak parıltı için çağıran Ev,d'yi `Eh` olarak verir.

## Bölütleme
- **Tregenza (MF1):** 7 bant × 12°. Bantlarda sırayla 30/30/24/24/18/12/6 parça vardır, üstte bir zenit başlığı bulunur. Toplam 145 parçadır.
- **Reinhart MF n:** Bant yüksekliği 90°/(7n + 0,5)'tir. Her Tregenza bandı n alt banda, her alt bant n kat azimut parçasına bölünür. Zenit başlığı yarım bant yüksekliğindedir. Parça sayısı 144·n² + 1'dir: MF2 = 577, MF4 = 2305. Zeminle birlikte MF4 2306 olur.
- Her parça için merkez yüksekliği/azimutu, katı açısı (Ω) ve yatay düzleme izdüşümlü katı açısı (Ω·cos, bant için kesin) verilir. ΣΩ = 2π, ΣΩ·cos = π'dir.
- Sıralama ufuktan zenite doğru bant banttır. Bant içinde kuzeyden başlar, saat yönünde ilerler. İlk parçanın merkezi azimut 0°'dadır. Zemin parçası istenirse en sona eklenir; parıltısı ρ·Eh/π'dir (varsayılan ρ = 0,2).
- Bu sıralamanın Radiance `genskyvec` sırasıyla aynı olup olmadığı **doğrulanmamıştır**. Karşılaştırma dl-validation'dadır.
- Varsayılan bölütleme MF1'dir (web/mobil, §6 K-G3). MF2 isteğe bağlıdır. İzin verilen üst sınır MF12'dir.

## Gök vektörü (`skyVector`)
- `normalize: 'continuous'` (varsayılan): Sürekli modelin tümlevi Eh olacak biçimde ölçeklenir. Parça toplamı Eh'ye yalnız yaklaşık eşittir. Sapma, güneş çevresi ve ufuk parlaması keskinleştikçe büyür. Ölçülen en kötü durumlar MF1'de şöyledir: CIE genel gökte yaklaşık **%3** (bulanık tip 14–15, güneş 0–6°; ör. tip 15, güneş 5° → 1,028), Perez'de yaklaşık **%6** (alçak güneş, Δ = 0,6). MF4'te CIE için sapma %0,2'nin altındadır. Kapalı ve düzgün gökte sapma %0,1 dolayındadır.
- `normalize: 'discrete'`: Parça toplamı Σ L·Ω·cos tam olarak Eh olur. **Parça toplamının Eh'ye tam eşit olması gerekiyorsa** (enerji dengesi, gün ışığı katsayıları, yıllık hesap) bu seçilmelidir.
- `degenerate: true`: Gök karanlık işaretli değilken (`dark` yok) parça toplamı ya da tümlev 0 ise ölçek 0 olur ve bu alan işaretlenir. Çağıran bunu hata saymalıdır. `normalizeSky` de aynı alanı döndürür.
- `weights` her parçanın yatay aydınlık düzeyindeki payıdır ve toplamı 1'dir.
- Sürekli normalizasyon CIE genel gök ve Perez için sayısal tümleme yapar (256 × 512 nokta). Yıllık döngülerde (8760 saat) `discrete` seçilmelidir.

## Hatalar ve worker
Doğrulama hataları `skyError` ile üretilir. Her hata kararlı bir kod (`err.code`, ör. `sky/type-range`, `sky/sun-required`, `sky/mf-range`), çevrilmemiş Türkçe anahtar (`err.i18nKey`, `N_()` ile işaretli) ve parametreler (`err.i18nParams`) taşır. Ana iş parçacığında `err.message` zaten çevrilmiştir. Worker'da katalog yüklenmez ve `t()` Türkçe döner. Bu yüzden worker hatayı iletirken `code`, `i18nKey` ve `i18nParams` alanlarını da göndermelidir; arayüz (dl-ui) iletiyi `t(i18nKey, i18nParams)` ile gösterir. `skyModelLabel` ve `cieSkyTypeLabel` yalnız ana iş parçacığında kullanılmalıdır.

`cieGeneralSky` ve `perezSky` doğrudan çağrıldığında da güneş yüksekliği ve azimutu denetlenir. NaN ya da sonsuz değer `sky/not-number` hatası verir; sessizce NaN gök üretilmez.

## Kabul sınamaları (`tests/daylight-sky.test.js`)
- Kapalı gökte zenit/ufuk oranı 3:1'dir.
- Eh = (7π/9)·Lz bağıntısı bölüt toplamıyla tutar. Ölçülen sapma MF1'de %0,11 (sınır %1), MF4'te %0,007'dir (sınır %0,2).
- 15 tipin her biri 1'e normalizedir. Üç güneş konumunda L(zenit) = 1'dir ve parça ağırlıklarının toplamı 1'dir. Ayrık normalizasyonda parça toplamı 1'dir, sürekli normalizasyonda tümlev 1'dir.
- Açık gökte en büyük parıltı güneş çevresindedir: tip 11–15, cie-clear ve yüksek ε'lu Perez için en parlak MF4 parçası güneşe 6°'den yakındır.
- Alçak güneşte (0–6°) 15 tipin hepsinde sürekli normalizasyonla MF1 parça toplamı %3,5, MF4 parça toplamı %0,3 içindedir.
- Perez tanım bölgesi düzeltmesi, güvence ve kapalı göke düşme sınanır. Gözden geçirmede bulunan karanlık gök durumları (DHI 50/DNI 50 güneş 45°, DHI 30/DNI 100 ve DHI 50/DNI 200 güneş 25°) artık Eh verir. 8 ε kutusunun hepsinde akla yatkın DHI/DNI ile gök sıfır çıkmaz; ayrık normalizasyonla parça toplamı tam Eh'dir, sürekli normalizasyonla %7 içindedir.
- Hatalar kod ve anahtar taşır, anahtarlar İngilizce katalogdadır. Güneş konumu NaN ise doğrudan çağrılar da hata verir.
- Perez modelinde ε = 1 uç durumu kararlıdır. Δ 0…2 ve güneş yüksekliği 0…90° aralığında değerler sonlu ve negatif değildir. Model normalize edilebilir, ε = 1 ± küçük sapma aynı sonucu verir.
- Bölütlemede parça sayıları, katı açı toplamları ve `patchIndex` gidiş-dönüşü sınanır.

### Bilinen model özelliği
Tip 14 ve 15 bulanık göklerdir ve ufuk parlaması güçlüdür (b = −0,15). Bu tiplerde güneş yüksekliği yaklaşık 35°'nin altındayken en parlak nokta güneşin düşey düzleminde kalır, ama güneşle ufuk arasına, ufka kayar. Bu modelin kendi sonucudur, hata değildir. Sınama bu durumda en parlak parçanın güneş azimutunda ve güneşin altında olduğunu denetler.

## Kaynaklar
- ISO 15469:2004 / CIE S 011/E:2003 "Spatial distribution of daylight — CIE standard general sky". Katsayılar Kittler, Perez, Darula (1998) ve Darula, Kittler (2002) yayınlarından alınmıştır; standart metni aktarılmamıştır.
- CIE 110-1994 "Spatial distribution of daylight — luminance distributions of various reference skies".
- Moon, P., Spencer, D. E. (1942) "Illumination from a non-uniform sky", Illuminating Engineering 37:707–726.
- Perez, R., Seals, R., Michalsky, J. (1993) "All-weather model for sky luminance distribution — preliminary configuration and validation", Solar Energy 50(3):235–245.
- Perez, R. ve ark. (1990) Solar Energy 44(5):271–289. ε ve Δ tanımları için kullanıldı.
- Tregenza, P. R. (1987) Lighting Research & Technology 19(1):13–14.
- Reinhart, C. F., Walkenhorst, O. (2001) Energy and Buildings 33(7):683–697.
- Radiance `gendaylit` / `gensky` / `reinhart.cal` yalnız kavram için okunmuştur, kod kopyalanmamıştır (Radiance Software License v2.0).

## Dürüst sınırlar
- Katsayılar birincil kaynaktan doğrulanmadı.
- Perez parametre aralığı sınırları ve tanım bölgesi düzeltmesi (Δ tabanı 0,2, %25 aydınlık pay eşiği) doğrulanmalı. Eşik VoltCAD'in kendi seçimidir; gendaylit'in kurallarıyla tam karşılaştırma yapılmadı.
- Parça sıralamasının Radiance ile uyumu doğrulanmadı.
- Spektral ve melanopik dağılım yok, yalnız fotopik parıltı var.
- Güneş diski modele dahil değil.
- CIE zenit parıltısının mutlak değeri (Lz/Dv bağıntıları) bu birimde yok. Mutlak ölçek için çağıran Eh ya da Lz verir.
