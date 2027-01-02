# Koordinat girişi: yazılan noktalar, sayılar ve @

Kod: `src/cmdline/coord.js` (ayrıştırma) · `src/editor.js` (`parsePoint`, `givePoint`, `lastPoint`) · `src/cmdline/scriptroute.js` (betik) · `src/tangentcircle.js` (üç teğet daire) · test: `tests/koordinat-girisi.test.js`, `tests/betik-secenekleri.test.js`, `tests/senaryo-cizim.test.js`

Nokta isteminde yazılan koordinat, AutoCAD söz dizimiyle okunur. Komut satırı, betik (.scr) ve LISP `(command …)` aynı ayrıştırıcıyı kullanır.

## Yazım

| Yazılan | Anlamı |
|---|---|
| `100,50` · `100,50,0` | mutlak nokta (UCS) |
| `@100,50` | son noktaya göre |
| `100<45` · `@100<45` | kutupsal: mesafe ve açı (derece) |
| `@` | son noktanın kendisi (LASTPOINT) |
| `*100,50` | dünya koordinatı (UCS yok sayılır) |
| `#100,50` | dinamik girişte mutlak koordinat |
| `50` | doğrudan mesafe: imleç yönünde |
| `1/2` · `1-3/4` · `1e3` · `-.5` | kesir, tamlı kesir, üstel ve kısa ondalık sayı; `6 1/2` = 6,5. Ayırıcısız iki sayı (`1 2`) reddedilir, 12 sayılmaz |
| `1,5;2,5` | ondalık virgüllü iki koordinat |

Yer sorulurken genişlik ya da boy da yazılabilen istemlerde (KORUMA, TCC, GESSLD, ARKETIKET) `32000,0` ve `33000,4000` noktadır, `12,5` sayıdır.

**Pencerelerdeki sayı kutuları.** Binlik noktayla yazılan `1.600` alandan çıkınca 1600 olur ve bu yorum iletiyle söylenir; ondalık için virgül kullanın (`1,6`). `1.250,5` ve `1.250.000` olduğu gibi okunur, `1.75` ve `0.125` ondalıktır. cos φ, verim, eşzamanlılık ve yüzde kutularında `1.000` ondalık kalır.

Bozuk yazım (`1.5.2,3` gibi) nokta üretmez; uyarı verilir ve istem sürer.

## Koordinat sistemi komutu

| Komut | İş |
|---|---|
| `UCS` | Kullanıcı koordinat sistemi: orijini, sonra X ekseni yönünde bir nokta gösterin. `D` dünya, `Ö` önceki, `N` nesneye hizala, `Z` ve açı Z ekseni çevresinde döndürür |

## Son nokta

`@`, komutlar arasında da geçerlidir: ÇİZGİ bittikten sonra DAİRE isteminde `@` yazmak çizginin son noktasını verir. Değer her belge için ayrı tutulur; `LASTPOINT` sistem değişkeniyle okunur ve yazılır.

## Üç teğet daire

`C`, `3P`, sonra her noktada `TAN` ve nesneye tık: üç doğru, yay ya da daireye teğet daire çizilir. Birden çok çözüm varsa tıklanan yerlere en yakın olan seçilir. `2P` de iki `TAN` ile çalışır.

## Üç noktadan daire ve yay

DAİRE `3P`, betikteki YAY ve PLINE `S` çemberi ilk noktaya göre hesaplar; harita koordinatlarında (≈ 500 000, 4 300 000 m) da seçilen noktalar çemberin üzerindedir. Noktalar koordinatın yuvarlama payı içinde doğrusalsa daire çizilmez.

## Nesne seçerken yakalama

Nesne isteyen istemlerde (YUVARLA, ÖTELE, KIRP …) sürekli yakalama ve ızgara tıklanan yeri kaydırmaz. Tek seferlik yakalama (`END`, `MID` …) yazılırsa uygulanır.

## Betik ve LISP

- LINE `U`, PLINE yay, CIRCLE `3P`/`2P`/`TTR`, ARC, RECTANG, POLYGON, ROTATE/SCALE `C` ve `R`, DIMLINEAR ve DIMALIGNED seçenekleri betikte de yazılan komutla aynı sonucu verir. Düz kullanım hızlı yoldan çizilir.
- INSERT, dönme açısından sonra öznitelik değerlerini blok tanımındaki sırayla okur. `""` ya da eksik değer varsayılanı bırakır. Sabit ve önceden ayarlı öznitelikler sorulmaz; `ATTREQ` 0 iken hiçbiri sorulmaz.

## Sınırlar

- Küresel yazımda (`d<a<b`) Z hesaplanır ama 2B çizim komutları Z'yi kullanmaz.
- Betikteki INSERT, öznitelik değeri sayısı eksikse kalan değerleri sormaz, varsayılanı yazar.
