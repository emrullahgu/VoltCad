# Çok kullanıcılı seçici geri al / yinele (collab-undo, Dalga 4C)

Ortak çalışma oturumunda herkes yalnız **kendi** adımlarını geri alır (plan §6 K-C5). Geri alma başka bir eşin yaptığı işi bozmaz. Bu birim yalnız mantığı getirir. Arayüze bağlanması (U / REDO, Ctrl+Z ve bildirim satırı) collab-session-ui (4D) birimindedir. Bu birim ağa hiçbir şey göndermez.

## Dosyalar

| Dosya | Görev |
|---|---|
| `src/collab/undo.js` | `installCollabUndo(doc, opts)`, `planStep(doc, op, yön)`, `collabStep(doc, yön)`, `netEffect(op)`, yardımcılar |
| `tests/collab-undo.test.js` | Kabul testleri |
| `src/locales/en/w4c-collab-undo.json` | Bildirim metinlerinin İngilizcesi |

## Ne değişir?

Düz geri alma, nesnenin adımdan önceki **bütün** hâlini geri yazar. Ortak oturumda bu başkasının işini siler. Örnek: A bir çizgiyi taşır, B aynı çizginin rengini değiştirir. A geri alınca çizgi eski yerine döner, ama B'nin rengi de eski renge döner.

Seçici geri almada:

- Adımın her nesnesi UID ile izlenir. Adımın değiştirdiği **alan grupları** bulunur. Gruplar CRDT kaydının gruplarıyla aynıdır (`src/collab/model.js`):

  | Grup | İçerik |
  |---|---|
  | `g` | tür ve geometri (uç noktalar, köşeler, yarıçap …) |
  | `s` | görünüm: katman, renk, çizgi tipi, çizgi kalınlığı, saydamlık, görünürlük |
  | `x` | metin ve yazı stili |
  | `f:<anahtar>` | `registerCollabField` ile kaydedilmiş eklenti nesne alanı |

- Geri almada nesnenin **şu anki** hâli alınır. Yalnız adımın değiştirdiği gruplar eski değerine döner. Başkasının değiştirdiği gruplar olduğu gibi kalır.
- "Son yazan kazanır" birimi ile "geri alınan" birim aynıdır. Bu yüzden aynı gruptaki iki farklı özellik (ör. A katmanı, B rengi değiştirdi; ikisi de görünüm grubu) çatışma sayılır. CRDT'de de bu iki değişiklikten yalnız biri kalır.
- Yineleme aynı kuralla ters yönde çalışır.

## Çatışma: atlama ve bildirim

Bir nesnede şu durumlardan biri varsa o nesnenin geri alınması **atlanır**:

| Neden | Durum |
|---|---|
| `modified` | Adımın değiştirdiği bir grubu adımdan sonra başka biri de değiştirdi (ör. iki eş aynı nesneyi taşıdı). |
| `deleted` | Adımın değiştirdiği nesne başka biri tarafından silindi. |
| `exists` | Geri getirilecek (silinmiş) nesnenin UID'si belgede yeniden var. UID belgede tekil kalır. |

Nesne bütün olarak atlanır; geometri yarım geri alınmaz. Adımdaki öbür nesneler geri alınır ("kısmen geri alındı" bildirimi). Adımın bütün nesneleri atlanırsa adım tümüyle atlanır. Adım yığından çıkar ve yineleme yığınına girmez. Böylece kullanıcı aynı çatışmaya takılıp kalmaz. Atlanan adımda `undo()` yine bir metin döndürür ("Atlandı: …"). Bu nedenle `UNDO <sayı>` ve `UNDO Back` döngüleri atlanan adımda durmaz.

Bildirim `onNotice` geri çağrısıyla gelir:

```js
{ kind: 'skipped' | 'partial', dir: 'undo' | 'redo', label: 'Taşı',
  conflicts: [{ uid, reason: 'modified' | 'deleted' | 'exists' }], text: 'Geri alma atlandı: Taşı — 1 nesne …' }
```

Kendi eklediğiniz bir nesneyi başka bir eş değiştirmişse eklemenin geri alınması da atlanır. Eklemeyi geri almak nesneyi siler; silinseydi karşı eşin işi kaybolurdu. Eklediğiniz nesne başka biri tarafından zaten silinmişse yapılacak iş yoktur; bu çatışma sayılmaz.

## Silmenin geri alınması

Silinen nesne kendi UID'si ve çizim sırasındaki eski yeriyle geri gelir. Karşı eşte de aynı UID ile görünür.

## Tek kullanıcı davranışı

- `installCollabUndo` yalnız oturum açıkken kurulur. Oturum dışında belge sınıfının kendi `undo()` / `redo()` yöntemleri çalışır; hiçbir şey değişmez.
- Oturum içinde, adımdan sonra kimse adımın nesnelerine dokunmamışsa **özgün adım nesnesi** olduğu gibi kullanılır (aynı sıra konumları, aynı kancalar). `stats.exact` bu yolu sayar.
- Testte 400 rastgele işlemlik bir dizi üç biçimde koşturulur: kurulmamış, kurulu, yarıda kaldırılıp yeniden kurulmuş. Üçünde son çizim aynıdır. Kurulu ve kurulmamış koşuda dönen etiketler ve geri al / yinele yığınları da aynıdır.

## Kullanım

```js
import { installCollabUndo } from './src/collab/undo.js';

// oturum açılınca (collab-session-ui, 4D): model belgesi ve açık pafta belgeleri için
const h = installCollabUndo(doc, { onNotice: (n) => app.message(n.text) });
// … editör, U / REDO, UNDO sayı / Back, TRIM / OFFSET içi geri al kendiliğinden seçici olur
h.stats; // { exact, selective, partial, skipped }
// oturum kapanınca
h.uninstall();
```

Kurulum yöntemleri yalnız o belge örneğinde sarar (`doc.undo`, `doc.redo`). `src/document.js` değişmez. Her pafta belgesinin (`paperDoc`) kendi yığını vardır; oturum arayüzü onlara da ayrı kurar. `planStep` belgeyi değiştirmez; arayüz geri almadan önce ne olacağını göstermek için kullanabilir.

`Y.UndoManager` bilinçli olarak kullanılmaz. Yığınlar belgede kalır. `binding.js` yerel geri al / yinele adımını her zamanki gibi tek CRDT işlemi olarak yazar. Geri al yığınlarında yalnız yerel adımlar bulunur.

## Birleşik adımlar (UNDO BEgin / End)

Birleşik adımın bütün alt adımları tek adım gibi ele alınır. Nesne başına net etki çıkarılır: her öğe için ilk "önce" ve son "sonra" hâli alınır, sonra UID'ye göre birleştirilir. TRIM ve PEDIT gibi UID devreden işlemlerde silinen ve eklenen öğe aynı UID'nin önceki ve sonraki hâlidir. Alt adımların nesne dışı kancaları sırayla çalışır.

## Sınırlar

- Nesne dışı adım kancaları seçici değildir. Bunlar kısıt ekleme / kaldırma, görünüm penceresi ve benzeri durumlardır. Adım uygulanırsa kancalar olduğu gibi çalışır. Kısıt ve ilişkili nesne tutarlılığı collab-invariants biriminin işidir.
- Bir adım yalnız çatışan nesnelerden oluşuyorsa kancaları da çalışmaz; adım tümüyle atlanır.
- Çatışma denetimi yerel belgenin o anki hâline göre yapılır. Henüz ulaşmamış (ağda bekleyen) bir uzak değişiklik görülemez. Bu durumda iki değişiklik CRDT'de birleşir ve kazanan CRDT'nin belirlenimci kuralıyla seçilir (alan grubu başına son yazan). Eşler yine aynı sonuca varır; fuzz testi bunu üç eşle sınar.
- Çizim sırası (REORDER) geri al adımı değildir, bu birimin kapsamı dışındadır.

## Testler

`node --test tests/collab-undo.test.js`

- Kabul 1: A taşır, B renk değiştirir, A geri alır: konum geri döner, renk B'de kalır. Yineleme de seçicidir.
- Kabul 2: A ve B aynı nesneyi taşır, A geri alır: geri alma atlanır, bildirim çıkar, çizim değişmez.
- Kabul 3: silmenin geri alınması UID'yi ve çizim sırasını iki eşte de korur.
- Kabul 4: oturum dışında tek kullanıcı davranışı birebir aynıdır.
- Ayrıca: kısmi geri alma, yinelemede çatışma, silinmiş nesne, yeniden oluşmuş UID, eklenti alanı grubu, aynı grupta farklı özellik, UID devreden adım, birleşik adım, üç eşli fuzz (yakınsama, yığınlarda yalnız yerel adımlar).
