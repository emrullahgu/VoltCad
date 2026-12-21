# Gün ışığı gölgeleme elemanları ve jaluzi/perde durumları (Dalga 4, dl-shading)

**Ne yapar:** Pencerelere gölgeleme elemanı tanımlar ve bunların gün ışığı hesabına etkisini verir. Beş tür vardır:

| Tür | Komutta adı | Hesaba nasıl girer |
|---|---|---|
| `overhang` | Saçak | Dış engel levhası (df.js ERC / SC) ve güneş gölgesi |
| `fin` | Yan kanat (sol, sağ, iki yan) | Dış engel levhası ve güneş gölgesi |
| `louvre` | Sabit lamelli güneş kırıcı | Pencere geçirgenliğine çarpan (kullanıcı τ'su ya da geometrik tahmin) |
| `blind` | Jaluzi: açık / eğik / kapalı | Duruma göre pencere geçirgenliğine çarpan |
| `screen` | Perde / stor: açık / kapalı | Duruma göre pencere geçirgenliğine çarpan |

Jaluzi ve perdenin üç kontrol kuralı vardır: **elle** (seçili durum), **kesme açısı izleme** (güneş pencereye vuruyorsa lamel doğrudan ışını tam kesen açıya döner; yalnız jaluzi) ve **güneş vurunca kapat** (pencerenin güneşli oranı eşiği aşınca kapanır; eşik proje kararıdır, varsayılan 0,05). Kurallar saatlik yıllık hesapta (dl-annual, dl-dc) kullanılmak üzere saf modülde hazırdır.

> Hesap tamamen yereldir, ağ kullanılmaz. Sonuçlar tasarım aşaması içindir, **sertifikalı değildir**. Kapalı perde / jaluzi geçirgenliği ürüne özgüdür; VoltCAD uydurma varsayılan vermez. Değer girilmezse eleman **opak** (τ = 0) alınır ve uyarı verilir. EN 14501 sınıf eşikleri dağıtılmaz.

## Komut
`GOLGELEME` (diğer adlar `GUNGOLGE`, `DLSHADE`, `DAYLIGHTSHADING`):
- Eleman ekle / düzenle / sil. Alanlar türe göre değişir.
- **Pencere ataması:** Seçili çizim nesnelerinin uid'si ya da yazılan pencere anahtarı (gün ışığı modelinin pencere kimliği) ile. Bir pencereye en çok 8 eleman atanır.
- **Güneş denetimi:** Tek düşey pencere (genişlik, yükseklik, azimut), konum, tarih ve saat için güneş konumu, profil açısı, yatay gölge açısı, tam gölge eşiği, sonlu elemanla gölgeli oran, kesme lamel açısı ve DF çarpanı τ gösterilir.
- Her değişiklik tek geri alma adımıdır.

Kalıcılık `.vcad` içinde `docExt.daylightshade` alanındadır (biçim `vcshade/1`). Ortak çalışma oturumunda bu alan belge alanı olarak senkronize edilir (son yazan kazanır).

## Dosyalar
| Dosya | İçerik |
|---|---|
| `src/daylight/shading.js` | Saf modül: `windowFrame`, `profileAngle` (rowshade'den), `horizontalShadowAngle`, `overhangCutoff`, `overhangShadedFraction`, `finCutoff`, `finShadedFraction`, `slatOpenFraction`, `cutoffSlatAngle`, `slatDiffuseTransmittance`, `devicePlates`, `sunShadedFraction`, `shadingObstructions`, `resolveState`, `deviceTransmittance`, `applyShading`, `shadeBoxRoom`, durum işlevleri (`normalizeState`, `serializeState`, `upsertDevice`, `removeDevice`, `assignDevice`, `devicesFor`) |
| `src/ext/daylightshade.js` | GOLGELEME diyaloğu, `.vcad` kancası, ortak çalışma alanı; diğer birimler için `shadeStateOf(doc)`, `shadeWindows(doc, windows, ctx)`, `shadeRoom(doc, room, ctx)`, `commitShade` |
| `tests/daylight-shading.test.js` | Kabul sınamaları |
| `src/locales/en/w4c-dl-shading.json` | İngilizce metinler |

## Kurallar
- Uzunluk m, açı derece. Eksenler x = doğu, y = kuzey, z = yukarı; azimut kuzeyden saat yönünde (dl-sky, dl-df ile aynı).
- Pencere çerçevesi: n dışa bakan normal (df.js / `boxRoom` kuralı: dışarıdan bakışta saat tersi köşe sırası; `outward` ile açıkça da verilebilir), u dışarıdan bakışta sağa, v yukarı. Pencere dikdörtgen kabul edilir (çokgenin u–v sınır kutusu).
- Pencere anahtarı: `windows[i].key ?? windows[i].id ?? i`.
- Saçak ve kanat ince levhadır (kalınlık yok). Lamel düz ve yansımasızdır (geometrik tahmin için).

## Bağıntılar

Bağıntılar bu birimde türetildi; bir standart maddesinden kopyalanmadı.

- **Profil açısı (düşey gölge açısı):** tan αp = tan αs / cos(γs − γw). `src/pv/rowshade.js` `profileAngle` işlevi doğrudan kullanılır.
- **Yatay gölge açısı:** γh = γs − γw (−180…180). γh > 0 iken güneş dışarıdan bakışta soldadır (güneye bakan pencerede batı).
- **Sonsuz geniş saçak:** gölgeli yükseklik oranı fs = clamp((D·tan αp − g) / H, 0, 1). Pencere αp ≥ atan((g + H) / D) iken **tam gölgededir**. Bu eşik `rowshade.limitAngle(L = g + H, β = 90°, d = D)` ile aynı bağıntıdır; test ikisini karşılaştırır.
- **Sonsuz yüksek yan kanat:** fs = clamp((D·tan|γh| − g) / W, 0, 1), yalnız güneş kanadın tarafındaysa.
- **Sonlu elemanlar:** Pencere yüzeyinde m×m (varsayılan 24×24) düzenli noktadan güneşe ışın atılır, levhalarla kesişim sınanır. Hata en çok ≈ 1/m.
- **Lamel, doğrudan ışın:** fo = max(0, 1 − w·|sin(φ + αp)| / (s·cos αp)); φ > 0 dış kenar aşağı. Kesme açısı φc = asin(min(1, s·cos αp / w)) − αp; s·cos αp > w ise lamel doğrudan ışını kesemez.
- **Lamel, dağınık (kapalı gök, DF):** τ_geo = ∫ L·cos θ·fo dω / ∫ L·cos θ dω, düşey pencere, CIE geleneksel kapalı gök L ∝ 1 + 2 sin γ. Lamel yansıması yok sayıldığı için **alt sınırdır**. ISO 52022-3 ayrıntılı yönteminin yerini tutmaz; üretici verisi varsa o girilmelidir.
- **Birleşim:** τ_v,top ≈ τ_v,cam · τ_v,eleman. Bu, ISO 52022-1 basitleştirilmiş yöntemindeki çarpım yapısıdır; karşılıklı yansımalar yok sayılır (madde ve kapsam **doğrulanmalı**). Konum (dışta / camlar arasında / içte) kaydedilir ama bu yaklaşımda τ'yu değiştirmez; güneş enerjisi kazancı (g_tot) bu birimin kapsamı dışındadır.
- **DF'ye etki:** df.js'de SC, ERC ve IRC pencere katsayısı k = τ·M·çerçeve'ye doğrusal bağlıdır. Durum geçirgenliği pencere τ'suna çarpan olarak işlendiğinde DF de aynı oranda düşer. Saçak ve kanatlar `shadingObstructions` ile df.js'e dış engel üçgenleri olarak verilir (`roomDF(..., {obstructions})`); Littlefair ortalama DF'si engel açısını ayrıca ister (`obstructionAngle`).

## Kabul sınamaları (`tests/daylight-shading.test.js`)
- Profil açısı eşiğinin üstünde pencere tam gölgededir. Eşik rowshade `limitAngle` ile, profil açısı rowshade `profileAngle` ile aynıdır. Sonlu (çok geniş) saçağın örneklemeli sonucu çözümlü bağıntıyla 1/40 içinde uyuşur.
- Jaluzi kapalıyken DF τ_kapalı oranında düşer: kutu odada her ızgara noktasında, IRC'de ve ortalama DF'de oran 1e-9 içinde τ_kapalı'dır. Açık durumda DF değişmez.
- `.vcad` gidiş-dönüşü korunur: düz JSON ve zip kodlamasında, ayrıca `CadDocument.toNative` / `loadNative` ile durum birebir geri gelir; geri al / yinele çalışır.
- Yan kanat yalnız kendi tarafındaki güneşi keser. Kesme açısında lamelden doğrudan ışın geçmez. Kontrol kuralları (kesme açısı, güneş vurunca kapat) saçak gölgesini hesaba katar.

## Sınırlar
- Kalın elemanlar, eğik saçaklar, eğimli / çatı pencereleri için güneş gölgesi denetlenmedi (çerçeve kurulur ama sınanmadı).
- Lamel yansıması, perde kumaşının açısal geçirgenliği ve EN 14501 / EN 410 ölçüm koşulları modellenmez; τ kullanıcıdan gelir.
- Gölgeleme elemanlarının gök radyozitesine (dl-skyrad) ve yıllık metriklere (dl-annual) bağlanması 4D'de dl-dc ile yapılır.

## Standartlar
- ISO 52022-1 (basitleştirilmiş yöntem; τ_v çarpım yapısı) ve ISO 52022-3 (ayrıntılı yöntem): yalnız kavram, madde numaraları **doğrulanmalı**.
- EN 14501: güneş koruma elemanları, ısıl ve görsel konfor sınıflandırması. Terimler (τ_v,n-h) kullanılır; sınıf eşikleri dağıtılmaz (**doğrulanmalı**).
