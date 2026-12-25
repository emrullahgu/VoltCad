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
| `1/2` · `1-3/4` · `1e3` · `-.5` | kesir, tamlı kesir, üstel ve kısa ondalık sayı |
| `1,5;2,5` | ondalık virgüllü iki koordinat |

Bozuk yazım (`1.5.2,3` gibi) nokta üretmez; uyarı verilir ve istem sürer.

## Son nokta

`@`, komutlar arasında da geçerlidir: ÇİZGİ bittikten sonra DAİRE isteminde `@` yazmak çizginin son noktasını verir. Değer her belge için ayrı tutulur; `LASTPOINT` sistem değişkeniyle okunur ve yazılır.

## Üç teğet daire

`C`, `3P`, sonra her noktada `TAN` ve nesneye tık: üç doğru, yay ya da daireye teğet daire çizilir. Birden çok çözüm varsa tıklanan yerlere en yakın olan seçilir. `2P` de iki `TAN` ile çalışır.

## Nesne seçerken yakalama

Nesne isteyen istemlerde (YUVARLA, ÖTELE, KIRP …) sürekli yakalama ve ızgara tıklanan yeri kaydırmaz. Tek seferlik yakalama (`END`, `MID` …) yazılırsa uygulanır.

## Betik ve LISP

- LINE `U`, PLINE yay, CIRCLE `3P`/`2P`/`TTR`, ARC, RECTANG, POLYGON, ROTATE/SCALE `C` ve `R`, DIMLINEAR ve DIMALIGNED seçenekleri betikte de yazılan komutla aynı sonucu verir. Düz kullanım hızlı yoldan çizilir.
- COPY betikte de Dizi (`A`, ardından Sığdır `F`), Mod ve Geri al seçeneklerini alır; baz noktası isteminde Enter Yer değiştirme'dir. PLINE yayında Açı, Merkez ve Yarıçap kullanılabilir.
- ZOOM çarpanı (`2`, `2X`, `1/50XP`) ekranda ve betikte aynı anlamdadır: X soneki yoksa tam görünüme göredir.
- -HATCH betikte de HPDRAWORDER, HPISLANDDETECTION ve HPANG (derece) değişkenlerini kullanır.
- INSERT, dönme açısından sonra öznitelik değerlerini blok tanımındaki sırayla okur. `""` ya da eksik değer varsayılanı bırakır. Sabit ve önceden ayarlı öznitelikler sorulmaz; `ATTREQ` 0 iken hiçbiri sorulmaz.

## Sınırlar

- Küresel yazımda (`d<a<b`) Z hesaplanır ama 2B çizim komutları Z'yi kullanmaz.
- Betikteki INSERT, öznitelik değeri sayısı eksikse kalan değerleri sormaz, varsayılanı yazar.
