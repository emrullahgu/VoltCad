# Tarama 2 — inceleme düzeltmeleri

<!-- geliştirici -->

Bu belge `hatch2` biriminin (bkz. [hatch2.md](hatch2.md)) inceleme sonrası düzeltmelerini özetler.

## 1. Negatif adımlı desen ailesi (dy < 0, aynalı dönüşüm)

`src/hatchpat.js` `familySegments`: Desen çizgisi ailesinin normal yöndeki adımı `adım = offset · n`
negatif olduğunda normal ters çevrilir (`n ← −n`, `adım ← −adım`). Çevrildikten sonra `d(p) = (p − base) · n`
uzaklığı `k · adım` olan k. çizgi **`base + k · offset`** noktasından geçer (çünkü `offset · n = adım > 0`).
Önceki kod çizgi orijinini `base + sgn·k·offset`, evreyi `t − sgn·k·(offset · yön)` olarak alıyordu; `sgn = −1`
iken tüm çizgiler taban noktasına göre aynalanıp sınırın dışına düşüyordu.

Etkilenen durumlar:
- `.PAT` satırında `dy < 0` (yerleşik `VC_TUGLA` dahil),
- aynalı dönüşümle çizilen taramalar: negatif X ölçekli blok ekleme (aynalı elektrik sembolleri), OCS z = −1 tarama
  (`transformDefLines` yönü aynalar, `offset · n` işaret değiştirir).

Ortak kırpıcıyı kullanan tüm çıktılar düzelir: ekran (`hatchdraw.js`), PDF (`pdf.js hatchSegments`) ve R12 DXF
(`dxfwriter.js`).

## 2. DİZİ (ARRAY / ARRAYPOLAR) ile çoğaltılan ilişkili taramalar

`src/hatchassoc.js` `assocBeforeCommit`: Tek bir commit aynı sınır nesnesinin birden çok kopyasını eklediğinde
(DİZİ, KUTUPSAL DİZİ tüm kopyaları tek `addEntities` çağrısıyla ekler) her kaynak UID artık kopyalarının
**listesine** eşlenir. Her tarama kopyası, kendisiyle birlikte dönüşmüş sınır yollarına en yakın sınır kopyasına
bağlanır:

- ölçüt: sınır kopyasının çokgenleştirilmiş geometrisinden en çok 32 örnek nokta alınır, tarama kopyasının
  halkalarına (kenar parçalarına) uzaklıklarının ortalaması hesaplanır; en küçük olan seçilir,
- kaynak sınırın tek kopyası varsa (KOPYALA, TAŞI+kopya) eski davranış aynen sürer (ölçüm yapılmaz),
- doğrusal, kutupsal ve ayna dizilerinde çalışır (ölçüt dönüşümden bağımsızdır; yalnız geometrik çakışmaya bakar).

Sınır: tamamen üst üste binen iki sınır kopyası (sıfır aralıklı dizi) ayırt edilemez; ilk en yakın seçilir.

## 3. HPISLANDDETECTION ilk değeri

AutoCAD'de `HPISLANDDETECTION` ilk değeri **1 (Dış / Outer)** olduğundan VoltCAD varsayılanı 0'dan 1'e alındı.
Kullanıcının kaydettiği tercih (yerel profil) varsa o kullanılır. DXF grup kodu 75 yazımı değişmedi.
