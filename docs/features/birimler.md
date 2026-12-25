# Çizim birimleri (UNITS)

Uzunluk ve açıların gösterimi ile yazılan değerlerin okunuşu çizime bağlı altı değişkenle belirlenir. Çizim verisi değişmez: iç hesap her zaman çizim birimi ve radyandır.

| Değişken | Değerler | Varsayılan |
|---|---|---|
| LUNITS | 1 bilimsel, 2 ondalık, 3 mühendislik, 4 mimari, 5 kesirli | 2 |
| LUPREC | 0–8 hane; mimari ve kesirlide en küçük payda 2^LUPREC | 4 |
| AUNITS | 0 ondalık derece, 1 derece/dakika/saniye, 2 grad, 3 radyan, 4 kerteriz | 0 |
| AUPREC | 0–8 | 2 |
| ANGBASE | 0 açısının yönü (derece yazılır, LISP'te radyan) | 0 |
| ANGDIR | 0 saat yönünün tersi, 1 saat yönü | 0 |

Değerler DXF ve DWG başlığından okunur, DXF, DWG ve .vcad'e yazılır. WBLOCK ile yazılan yeni çizim ve arka plandaki sekmenin kurtarma kaydı da bu değerleri taşır.

## Komutlar

- **UNITS (UN, BİRİMLER):** Uzunluk türü ve duyarlığı, açı türü ve duyarlığı, saat yönü, 0 açısının yönü, ekleme birimi (INSUNITS 0–20) ve örnek çıktı.
- **-UNITS (-UN):** AutoCAD istem sırası: uzunluk biçimi, duyarlık (mimari ve kesirlide payda), açı biçimi (1–5), açı duyarlığı, 0 yönü, saat yönü. Değerler son istemden sonra uygulanır; Esc hiçbirini değiştirmez. İlk istemde ekleme birimi seçilirse (`-UNITS _Millimeters`) komut hemen biter.

## Yazım

| Biçim | Örnek |
|---|---|
| Mimari | `1'-6 1/2"`, `1'6-1/2`, `18.5`, `6-1/2` |
| Mühendislik | `1'-6.5"` |
| Kesirli | `18-1/2`, `1/2` |
| Bilimsel | `1.85E+01` |
| Açı | `45d30'15"`, `45°30'`, `50g`, `0.785r`, `N45d30'E`, `N` |

- Mimari ve mühendislik biçiminde 1 birim = 1 inçtir; işaretsiz sayı inç sayılır.
- Komut satırında Boşluk girdiyi gönderdiğinden tam sayı ile kesir arasına tire yazılır.
- `°`, `d`, `g`, `r` ve kerteriz yazımı her AUNITS değerinde geçer. Kerteriz mutlak yöndür: ANGBASE ve ANGDIR uygulanmaz.
- Ondalık birim ve varsayılan açı ayarında sayı okuma kuralları eskisi gibidir; uzunluk istemlerinde kesir de (`1/2`, `1-3/4`) geçer.
- Yön isteyen açılara ANGBASE ve ANGDIR, dönüş isteyenlere yalnız ANGDIR, açı büyüklüklerine yalnız birim uygulanır.

Birimler durum çubuğu koordinatlarında, dinamik girdide, izleme ipucunda, DIST, ID, AREA, LIST, MEASUREGEOM iletilerinde, Özellikler ve Hızlı Özellikler paletinde geçerlidir.

## Ölçüler

Ölçü yazısı LUNITS'e değil ölçü stiline bağlıdır (AutoCAD ile aynı). DIMSTYLE kutusunda **Uzunluk birimi** (DIMLUNIT) ve **Açı birimi** (DIMAUNIT) seçilir; duyarlık DIMDEC ve DIMADEC'tir. Stil, ölçüye özgü geçersiz kılma ve DXF/DWG kaydı desteklenir. Dosyadan gelen mimari, mühendislik, kesirli ve bilimsel ölçü ölçeklenince yazısı aynı biçimde güncellenir.

## Ekleme birimi

INSUNITS blok ve dış referans eklemede ölçek çarpanını verir. Bilinen bütün kodlar (1–24) çevrilir; taraflardan biri birimsizse INSUNITSDEFSOURCE / INSUNITSDEFTARGET kullanılır. Birim değişikliği çizimi kaydedilmemiş sayar; paftada yapılsa da modele yazılır.

## LISP ve alanlar

`rtos`, `angtos`, `distof`, `angtof` kip bağımsız değişkenini destekler; verilmezse çizimin birim ayarı kullanılır. `getdist`, `getangle` ve `getorient` yazılan birimli değeri okur; `getangle` sonucu ANGBASE yönünden, `getorient` sonucu doğudan ölçer, ikisi de saat yönünün tersinedir. `(command …)` ve .scr betiğindeki nokta, uzunluk ve açılar komut satırındaki gibi çizimin birimiyle okunur (açıya verilen sayı da AUNITS birimindedir). Alan biçimlerinde `%lu1`–`%lu6` ve `%au0`–`%au5` geçerlidir ([fields.md](fields.md)).

## Sınırlar

- Ölçü yazısında kesir düz yazılır (`1/2`); yığılmış kesir (DIMFRAC) yazılmaz. DIMZIN yalnız dosyadan gelen ölçünün yazısı yenilenirken uygulanır; yeni ölçüde 0 fit ve 0 inç atlanır. Kaynak dosyadaki değerler korunur. Yığılmış kesirli eski ölçü ölçeklenince kesri düz yazıya döner.
- İkincil birim (DIMALT) yazılmaz.
- Katman açıklaması DXF ve DWG'de 255 baytla sınırlıdır (ş, ğ gibi karakterler 7 bayt sayılır); uzun metnin sonu kesilir. .vcad'de 255 karakter tam saklanır. Komut satırında 255 karakterden uzun açıklama reddedilir. R2007 ve sonrası DWG'de okunamayan açıklama kayıp raporunda sayılır.
- Silindirik ve küresel koordinatta (`@10<45<30`) yatay düzlemden ölçülen ikinci açıya ANGBASE ve ANGDIR uygulanmaz.
- Ölçek isteminde yalnız düz sayı ve kesir geçer; fit/inç işaretli değer reddedilir.
- Betik ve LISP'teki `-LAYER` komutunda stAte, MATerial ve rEconcile yoktur; hata verir. Komut satırında yazın.
- Eski 3B komutların (EXTRUDE, KATIEXTRUDE, KESITDUZLEM) iletileri yüksekliği ondalık yazar; girdi birimlidir.
- Mühendislik hesabı kutuları (gerilim düşümü, aydınlatma vb.) kendi birimlerini kullanır; bu ayarlardan etkilenmez.

Kod: `src/units.js` (saf mantık), `src/ext/units.js` (komutlar), `src/cmdvars.js` (değişkenler). Test: `tests/r5-birimler.test.js`.
