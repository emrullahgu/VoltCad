# Canlı metraj + maliyet — inceleme düzeltmeleri

<!-- geliştirici -->

Ana belge: [boqcost.md](boqcost.md). Komutlar ve seçenekler değişmedi (MALIYET / MALIYETESLE…); aşağıdaki üç davranış düzeltildi.

## 1. Binlik noktalı Türkçe fiyatlar (src/prices.js)

**Sorun:** `12.500` (tek nokta + tam 3 hane) zayıf kanıt sayılıyordu. İki binlikli değer tek bir `45,5` ile berabere kalınca ondalık ayracı belirsiz oluyordu. Yalnız tam sayı binlikli sütunda (Türkçe Excel `#.##0` biçimi) ise nokta ondalık seçiliyordu. Sonuçta pano/şalt fiyatları 1/1000 okunuyor, uyarı da verilmiyordu.

**Algoritma (`detectDecimalInfo(values, hint)`):**
1. **Kesin kanıt:** iki ayraç birlikte (`1.234,56` → `,`), tek ayraç + 3'ten farklı hane (`12,5` → `,`), aynı ayraçtan birden çok (`1.234.567` → `,`). Çoğunluk varsa o seçilir (`basis: 'strong'`). Belirsiz hücreler buna göre okunur.
2. **Belirsiz hücre:** tek ayraç + tam 3 hane (`12.500`, `1,250`). Kesin kanıt yoksa ya da berabereyse **CSV ayracı ipucu** kullanılır (`decimalHint`): `;` → ondalık virgül (Türkçe/Avrupa Excel'in liste ayracı), `,` → ondalık nokta (`basis: 'hint'`).
3. İpucu yoksa (sekme, `|`) eski davranış korunur: belirsiz hücre kendi ayracının ondalık olduğuna zayıf kanıttır (`basis: 'weak'`).
4. Belirsiz hücre kesin kanıt olmadan yorumlandıysa yükleme uyarısı verilir ("N fiyat hücresi "1.250" gibi belirsiz … — tutarları denetleyin").

`detectDecimal(values, hint)` geriye uyumludur (yalnız ayracı döndürür). Kullanıcı `decimal` seçeneğiyle ayracı zorlayabilir.

**Sınır:** Sekme ayraçlı dosyada yalnız `12.500` gibi belirsiz değerler varsa yerel ayar bilinemez; değer ondalık okunur ve uyarı verilir.

## 2. Elle eşlemeler korunur (src/boqcost.js `autoMatch`)

**Sorun:** Poz yüklü listelerde bulunamayınca elle eşleme (`auto: false`) otomatik öneriyle değiştiriliyordu. Liste kaldırılıp yenisi yüklenince elle seçilen pozlar sessizce "(oto)" pozlara dönüşüyordu.

**Düzeltme:** Elle eşleme (`auto` doğru değil) hiçbir koşulda (`overwrite` dahil) değiştirilmez. Poz bulunamazsa satır `missing` (⚠ "pozu yüklü fiyat listelerinde yok") kalır. Bulunamayan *otomatik* eşleme ise yeniden önerilir.

## 3. Eşleşme kuralı sözcük sınırlı (src/boqcost.js `matchRule`)

**Sorun:** Kural parçaları düz alt dizgi olarak aranıyordu: `NYY 5x1` → `NYY 5x10`, `B16` → `B160` ile eşleşiyordu. Kural eşleşmesi (puan ≥ 1) sözcük benzerliğini yendiği için kısa bir kural yanlış pozu kazandırabiliyordu.

**Düzeltme:** Parçanın harf/rakamla biten ucu metinde harf/rakamla sürmemelidir. Rakamla biten uç ondalık virgül + rakamla da sürmemelidir (`3x1` ⊄ `3x1,5`). Baştaki uç için de aynı kural geçerlidir. Düzenli ifade (`/…/`) kuralları değişmedi.

**Ölü kod:** `?? matchRule(rule, kategori + kalem)` hiç çalışmıyordu (matchRule yalnız boş kuralda null döner). Kaldırıldı ve kural yalnız kalem adında aranır. Kategori metnini katmak zararlı olurdu: "Kanal / boru" kategorisi `/boru|spiral/` kuralını her kablo kanalı satırına eşlerdi (kurgusal örnek listede doğrulandı). Belgedeki "sonra kategori + kalem" ifadesi buna göre düzeltildi.

## Testler
- `tests/prices.test.js`: "düzeltme: ";" ayraçlı Türkçe CSV'de "12.500" binlik okunur…"
- `tests/boqcost.test.js`: "düzeltme: autoMatch elle eşlemeyi…", "düzeltme: Eşleşme kuralı sözcük sınırlı…"
