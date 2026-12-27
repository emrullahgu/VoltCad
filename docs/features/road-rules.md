# Yol aydınlatması sınıfları (road-rules, Dalga 4A)

<!-- geliştirici -->

Saf mantık: `src/road/classes.js`. Veri: `src/rules/en13201-2.json`, `src/rules/tedas-yol-2022.json`.
Test: `tests/road-classes.test.js`. Arayüz (YOLKURAL vb.) road-ext biriminde (4D) gelir; bu birim komut eklemez.

## Ne sağlar

- **EN 13201-2 sınıf şablonu.** M1–M6, C0–C5, P1–P7, HS1–HS4, SC1–SC9, EV1–EV6 sınıfları ve ölçüt anahtarları
  (M: `L_ort`, `Uo`, `Ul`, `fTI`, `REI`; C: `E_ort`, `Uo`; P: `E_ort`, `E_min` ve yüz tanıma gerektiğinde
  koşullu `Ev_min`, `Esc_min`; HS: `Ehs_ort`, `Uo`; SC: `Esc_min`; EV: `Ev_min`). Parlama ölçütü iki baskıda da
  `fTI` anahtarıyla durur (EN 13201-2:2015 Çizelge 1 adı; road-ti-rei birimi de `fTI` üretir), böylece aynı değer
  nesnesi her iki baskıyla denetlenebilir. İki baskı aynı dosyada durur: `2015` (EN 13201-2:2015) ve `2026`
  (prEN 13201-2:2026, `taslak: true`). **Bütün sınır değerleri `null`'dır.**
- **Denetim** `checkClass(rules, 'M3', {L_ort, Uo, …}, {edition})`: her ölçüt için sınır, değer, geçer/kalır.
  Sınır `null` ise satır `–` gösterir, sonuç `ok: null` (karar verilemedi) olur ve uyarı çıkar.
  `"kosul"` alanı olan ölçütler (P ailesinde `kosul: "yuz_tanima"` ile `Ev_min`, `Esc_min`) yalnız
  `{yuzTanima: true}` ya da `{kosullar: {yuz_tanima: true}}` verilince denetlenir; yoksa satır hiç çıkmaz.
  Hangi P sınıfına hangi ek Ev/Esc sınırının bağlandığı lisanslı nüshadan **doğrulanmalı**.
- **CEN/TR 13201-1 sihirbazı** `selectClass(rules, 'M', {hiz: 'yuksek', …})`: sınıf no = taban − ΣVW.
  Ağırlıklar (`vw`) şablonda `null`; biri bile `null` ise sınıf verilmez. Yuvarlama `asagi` (varsayılan; küçük
  numara = daha sıkı sınıf), `yukari` ya da `en_yakin`; sonuç aile aralığına kırpılır ve uyarı yazılır.
  `taban`, `en_kucuk`, `en_buyuk` tamsayı olmalı ve `en_kucuk ≤ en_buyuk` aile aralığında kalmalıdır; aksi
  durumda doğrulama hata verir, `selectClass` var olmayan bir sınıf adı döndürmez (`cls: null` + uyarı).
- **TEDAŞ profili** `tedasRowClass(profile, satirId)` (Çizelge 2 satırı → sınıf) ve
  `junctionClass(profile, ['M2', 'M3'])` (kavşak: gelen yolların en yüksek sınıfının eşdeğer C sınıfı,
  `kademe_farki` kadar üst sınıf; C0'ın altına düşerse C0'a kırpılır ve uyarı yazılır). `classWizard(rules, profile, {yontem: 'tedas'|'cen'|'kavsak', …})` üçünü
  tek girişte toplar.
- **Şema doğrulama** `validateClassRules(json)` / `validateTedasProfile(json)`: şema adı, sürüm, geçersiz
  sınıf/aile, eksik alan, değer türü, yinelenen satır kimliği, eşdeğerlik tablosu. Hata varsa programla gelen
  şablon kullanılır.

## Telif ve doğrulama

- EN 13201-2 ve CEN/TR 13201-1 metin ve çizelgeleri telifli olduğu için depoya **yalnız yapı** girer
  (plan §5). Kullanıcı lisanslı nüshasından sayıları girer ya da JSON içe aktarır, sonra `"dogrulandi": true` yapar.
- `dogrulandi: false` olan her tablo (kural, seçim, TEDAŞ profili, kavşak kuralı) sonuca uyarı ekler.
- **K-Y2 (TEDAŞ profilinin dağıtımı) karara bağlanmadı.** Bu yüzden `tedas-yol-2022.json` kaynak gösterilen bir
  şablondur: Çizelge 2 satırları boş, Ek-1 ve md. 15 sınırları `null`. Yalnız kavşak kuralının yapısı ve
  M1…M6 → C0…C5 eşdeğerliği `dogrulandi: false` olarak gelir; metinden doğrulanmalıdır.
- Sihirbaz parametre/seçenek kümeleri, yuvarlama kuralı ve madde numaraları **doğrulanmalı**.
- Sonuç tasarım yardımıdır; TEDAŞ onayı ya da kabul ölçümü yerine geçmez.

## Kullanıcı tablosu biçimi (özet)

```json
{ "sema": "voltcad-en13201-2", "surum": 1, "dogrulandi": true, "varsayilan_baski": "2015",
  "baskilar": { "2015": { "aileler": { "M": {
    "olcutler": [ { "anahtar": "L_ort", "yon": "min", "birim": "cd/m²" } ],
    "siniflar": { "M3": { "L_ort": 0 } } } } } } }
```

TEDAŞ satırı: `{ "id": "…", "ad": "…", "sinif": "M3" }` (`sinif` `null` olabilir).
