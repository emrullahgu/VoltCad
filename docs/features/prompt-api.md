# Komut istemleri ve seçenekler (yapılandırılmış istem API'si)

Kod: `src/prompt.js` (istem tanımı, ortak seçenek ayrıştırıcı, dağıtıcılar) · `src/editor.js` (`Editor.prompt`, `promptOptions`, `chooseKeyword`; taşınan komutlar, `PROMPT_KEYWORDS`) · `src/main.js` (`renderPrompt`: tıklanabilir seçenekler) · `src/ext/touchpalette.js` (dokunmatik çipler) · `src/ext/offset2d.js`, `src/ext/trimmodes.js` · eklentiler için `src/ext-api.js` (`toolPrompt`, `promptTool`, `matchKeyword`) · testler `tests/u1-istem.test.js`. Plan: `docs/arastirma/2026-12-21-urunlesme-plani.md` §8.1 Ü1.2.

Komutlar istemlerini AutoCAD biçiminde gösterir. Seçenekler hem AutoCAD harfleriyle hem Türkçe karşılıklarıyla yazılabilir. Seçeneğe fareyle de tıklanabilir.

## Kullanıcı için

İstem şöyle görünür:

`ÇİZGİ — Sonraki noktayı belirtin veya [Kapat/Geri al]:`

İngilizce arayüzde aynı istem AutoCAD'deki gibidir: `LINE — Specify next point or [Close/Undo]:`

- **Seçenek yazma.** Seçeneğin büyük harfini yazın: `C` ya da `K` (Kapat), `U` ya da `G` (Geri al). Sözcüğün tamamı ya da başı da olur: `kapat`, `KAP`, `close`, `geri`.
- **Ortadaki büyük harf.** `cuTting` gibi seçeneklerde kısaltma büyük harftir (`T`). Baştan yazılacaksa en az o harfe kadar yazılır (`CUT`).
- **Türkçe karakterler.** `çit` ile `cit` aynıdır. Büyük/küçük harf fark etmez.
- **Alt çizgi.** `_Close` gibi alt çizgili girdi her dilde AutoCAD (İngilizce) seçeneğidir. Betik ve menü makroları bunu kullanmalıdır.
- **Tıklama.** Komut satırında köşeli parantez içindeki seçenekler tıklanabilir. Dokunmatik ekranda aynı seçenekler çip olarak görünür.
- **Varsayılan.** `<…>` içindeki değer ya da seçenek **Enter** veya **Boşluk** ile kabul edilir. Örnek: `Dairenin yarıçapını belirtin veya [Çap] <10>:` isteminde Enter, 10 yarıçaplı daire çizer.
- **Ayrı değer istemi.** Değer isteyen seçenek kendi istemini açar: YUVARLA'da `R` → `Yuvarlatma yarıçapını belirtin <0>:`. Eski tek satırlık yazım da çalışır (`R5`, DAİRE'de `D20` ya da `Ç20`).
- **Sayılar.** Mesafe, açı ve çarpanda ondalık virgül ya da nokta olur (`2,5` = `2.5`). Bu istemlerde nokta da gösterilebilir. Yarıçap, açı ve çarpanda nokta baz noktasına göre ölçülür. YUVARLA yarıçapı ve DİKDÖRTGEN değerleri (pah, yuvarlatma, genişlik, Boyutlar) gibi baz noktası olmayan mesafe istemlerinde ilk noktadan sonra `İkinci noktayı belirtin` sorulur. İki nokta arasındaki uzaklık değer olur.

### Taşınan komutlar

| Komut | İstemler ve seçenekler |
|---|---|
| ÇİZGİ (L) | İlk noktayı belirtin · Sonraki noktayı belirtin veya [Kapat/Geri al] (Kapat üç noktadan sonra). Geri al son parçayı siler; parça kalmazsa ilk nokta istemine döner. |
| POLYLINE (PL) | Başlangıç noktasını belirtin · Sonraki noktayı belirtin veya [Kapat/Geri al]. Esc o ana kadar çizileni bırakır. |
| DAİRE (C) | Dairenin merkez noktasını belirtin veya [3N/2N] · Dairenin yarıçapını belirtin veya [Çap] <son yarıçap> · Dairenin çapını belirtin <…>. 3N üç noktadan, 2N çapın iki ucundan daire çizer. |
| YAY (A) | Yayın başlangıç noktasını belirtin veya [Merkez] · Yayın ikinci noktasını belirtin veya [Merkez] · Yayın bitiş noktasını belirtin. Merkezli yolda bitiş isteminde [Açı] (kapsanan açı; eksi değer saat yönünde). |
| DİKDÖRTGEN (REC) | İlk köşe noktasını belirtin veya [Pah/Yuvarla/Genişlik] · Diğer köşe noktasını belirtin veya [Boyutlar]. Pah, Yuvarla ve Genişlik oturum boyunca hatırlanır; geçerli değerler başlıkta görünür. Boyutlar: uzunluk, genişlik, sonra köşenin yönü için bir nokta. |
| ÖTELE (O) | Öteleme mesafesini belirtin veya [Noktadan geçen/Sil/Katman] <son> · Ötelenecek nesneyi seçin veya [Bitir/Geri al] <Bitir> · taraf noktası veya [Bitir/Çoklu/Geri al]. Eski harfler (T/N, E/S, L/K, B, M/Ç) sürer. |
| YUVARLA (F) | İlk nesneyi seçin veya [Geri al/Polyline/Yarıçap/Çoklu] · İkinci nesneyi seçin ya da köşe uygulamak için Shift ile seçin veya [Yarıçap]. Shift ile seçim keskin köşe yapar. Çoklu'da komut sürer, Geri al son yuvarlatmayı geri alır. |
| KIRP (TR) / UZAT (EX) | Kırpılacak nesneyi seçin ya da uzatmak için Shift ile seçin veya [Kenarlar/Çit/kenar Modu/Geri al]. AutoCAD harfleri: T (cuTting) ya da B (Boundary), F, E, U; eski K, Ç, E, G sürer. |
| TAŞI (M) | Baz noktasını belirtin veya [Yer değiştirme] <Yer değiştirme> · İkinci noktayı belirtin <ilk noktayı yer değiştirme olarak kullan>. Yer değiştirme (yazılan `dx,dy` ya da Enter ile baz noktası) geçerli UCS'te bir vektör olarak okunur. |
| KOPYALA (CO) | Baz noktasını belirtin veya [Yer değiştirme/Mod] · İkinci nokta (Enter: ilk noktayı yer değiştirme olarak kullan) · sonra İkinci noktayı belirtin veya [Bitir/Geri al] <Bitir>. Mod: [Tek/Çoklu], oturum boyunca hatırlanır. |
| DÖNDÜR (RO) | Baz noktasını belirtin · Dönme açısını belirtin veya [Kopya/Referans] <son açı> · Referans: referans açı (sayı ya da iki nokta), Yeni açıyı belirtin veya [Noktalar]. |
| ÖLÇEKLE (SC) | Baz noktasını belirtin · Ölçek çarpanını belirtin veya [Kopya/Referans] <son çarpan> · Referans: referans uzunluk (sayı ya da iki nokta), Yeni uzunluğu belirtin veya [Noktalar]. |
| AYNALA (MI) | Ayna çizgisinin ilk/ikinci noktasını belirtin · Kaynak nesneler silinsin mi? [Evet/Hayır] <Hayır>. |

Öteki komutlar Ü1.10'da bu API'ye taşınacak. Onların istemleri şimdilik eski biçimdedir; dokunmatik çipler onlar için istem metnini ayrıştırmayı sürdürür.

### Henüz yapılmayanlar

- ÇİZGİ'de ilk nokta isteminde Enter ile son çizginin ucundan devam etme yok.
- POLYLINE'da [Yay/Yarım genişlik/Uzunluk/Genişlik] yok.
- DAİRE'de [Ttr (teğet teğet yarıçap)] yok.
- YAY'da ikinci nokta isteminde [Bitiş] ve merkezli yolda [kiriş Uzunluğu] yok.
- DİKDÖRTGEN'de [Yükseklik/Kalınlık] ve ikinci köşede [Alan/Döndürme] yok.
- KOPYALA'da [Dizi], YUVARLA'da [Kırp] (kırpmasız mod) yok.

## Geliştirici için

### İstem tanımı

```js
import { prompt, promptTool } from './prompt.js';   // eklentide: import { toolPrompt, promptTool } from '../ext-api.js'

prompt(ed, tool, 'Sonraki noktayı belirtin', {
  title: t('ÇİZGİ'),                       // komut adı; metnin başına "ÇİZGİ — " olarak eklenir
  keywords: [{ key: 'Close', tr: 'Kapat' }, { key: 'Undo', tr: 'Geri al', alias: ['GERI'] }],
  default: 'undo',                         // anahtar sözcük kimliği ya da değer (sayı/metin)
  defaultText: '…',                        // serbest <…> metni (ör. "ilk noktayı yer değiştirme olarak kullan")
  inputKind: 'point',                      // 'point' | 'distance' | 'angle' | 'int' | 'real' | 'string' | 'keyword' | 'selection'
  points: true,                            // distance/angle/real isteminde nokta da kabul edilir (onPoint)
  positive: true,                          // sayı > 0 olmalı
  or: false,                               // "veya" yazılmasın (AutoCAD: "Enter layer option … [Current/Source]")
  spaces: true,                            // Boşluk metnin parçası, Enter gönderir (CAL ifadesi, katman adı); yalnız bu istem için
  onPoint(p, ev) {}, onValue(v) {}, onKeyword(id, kw) {}, onEnter() {}, onText(s) {},
});
```

- `inputKind: 'selection'`: `Nesneleri seçin` istemi (`src/selectobj.js`, bkz. `secim.md`). Tıklar, pencere, kement ve W/C/F/P/L… seçenekleri motora gider; Enter `onSelection(ids)` çağırır. İstem başlarken seçim boşalır, bitince önceki seçim geri gelir. Aracın kendi `keywords` seçenekleri motorunkilerden öncedir. `onSelection` yeni istem kurmalı ya da `ed.finishTool()` çağırmalıdır.
- `hideKeywords: true`: seçenekler yazılabilir ama istem metninde görünmez.
- `prompt()` `tool.spec` ve `tool.prompt`'u kurar, komut satırını günceller. Metin `Editor.setPrompt` → `app.prompt(text, spec)` yoluyla gider; `main.js` spec'teki seçenekleri tıklanabilir yapar.
- `spaces: true` verilen istemde `tool.spaces` açılır (`spaceSubmits` Boşluğu Enter saymaz). Sonraki `prompt()` çağrısı `spaces` vermezse kapanır.
- `tool.prompt` sonradan düz metinle değişirse (eski `ed.setPrompt('…')`) spec etkisiz kalır (`activeSpec(tool)` null döner).
- Anahtar sözcük alanları: `key` AutoCAD (İngilizce, evrensel) sözcüğü; büyük harfleri kısaltmadır (`Close`, `cuTting`, `mOde`, `3P`). `en` İngilizce görünen metin (varsayılan `key`, ör. `cuTting edges`). `tr` Türkçe karşılık; büyük harfi Türkçe kısaltmadır (`Kapat` → K, `kenar Modu` → M). `alias` ek tam eşleşmeler (eski VoltCAD harfleri). `id` işleyiciye gelen kimlik (varsayılan `key` küçük harf).
- Anahtar sözcük metinleri `t()` ile sarılmaz. Kullanıcı onları yazar; çeviri eşleşmeyi bozardı. Türkçe arayüzde `tr`, öteki dillerde AutoCAD'in İngilizce sözcüğü gösterilir. İstem metni (`text`, `title`) her zaman `t()` ile sarılır.

### Ortak seçenek ayrıştırıcı

`matchKeyword(input, keywords)` sırayla dener ve bir katmanda tek aday çıkarsa onu döndürür:

1. `_` önekli girdi: yalnız İngilizce sözcük (tam, kısaltma, önek).
2. Arayüz dilinin tam eşleşmesi (sözcük ya da kısaltma), sonra öteki dilin tam eşleşmesi.
3. Takma ad.
4. Arayüz dilinde önek (en az kısaltmanın son harfine kadar), sonra öteki dilde önek.

Aynı katmanda iki aday çıkarsa eşleşme yok sayılır. `keywordConflicts(keywords)` bir kümede kısaltma çakışmasını bulur; testler taşınan her istem kümesini bununla denetler.

`readInput(spec, input)` girdiyi sınıflar: `enter`, `keyword`, `value` (inputKind'e göre sayı ya da metin), `invalid` (ileti ile), `other` (nokta; editör ayrıştırır).

### İstemden yönetilen araç

```js
let t;
return promptTool(ed, {
  pts: [],
  base: () => t.pts.at(-1),
  start(tt) { t = tt; first(); },          // ilk istemi kurar
  preview(ctx, r, c) { … },
});
```

`promptTool` aracın `onPoint`, `onValue` ve `finish` (Enter) yöntemlerini geçerli isteme yönlendirir. Enter sırası: `onEnter`, sonra varsayılan anahtar sözcük (`onKeyword`), sonra varsayılan değer (`onValue`); hiçbiri yoksa araç biter. Değer isteyen seçenek, işleyicisinde yeni bir `prompt()` açar ve değer gelince önceki isteme döner.

Kendi `onValue`'su olan eski araçlar (ÖTELE, KIRP/UZAT) yalnız istem metni için `prompt()`'u, seçenekleri ayırmak için `matchKeyword()`'ü kullanır.

### Arayüz

- `Editor.prompt(text, opts)` etkin araç için kısayoldur.
- `Editor.promptOptions()` etkin istemin seçeneklerini verir: `[{label, short, submit, isDefault}]`. `submit` evrensel sözcüktür (`_Close`).
- `Editor.chooseKeyword(submit)` tıklanan seçeneği komut satırına yazılmış gibi işler.
- Dokunmatik çipler önce `promptOptions()`'ı kullanır; boşsa istem metnini `parsePromptOptions` ile ayrıştırır (eski istemler).
