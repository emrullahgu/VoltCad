# Dinamik giriş (DYN, F12) (Ü1.5)

**Dosyalar:** `src/cmdline/dyn.js` (saf mantık: alan modeli, Tab kilidi, `#`/`@`/göreli varsayılan, açı yarısı, imleç kilidi), `src/ext/dyninput.js` (imleç yanındaki ipucu, alanlar, ↓ seçenek listesi, DSETTINGS denetimleri), `src/editor.js` (`<açı` geçersiz kılma, `#` öneki, `inputLock`, `pointDone`), `src/sysvars.js` (DYN değişkenleri), `src/ext/osnap.js` (DSETTINGS › Dinamik Giriş sekmesi). Testler: `tests/u1-dyn.test.js`. Plan: `docs/arastirma/2026-12-21-urunlesme-plani.md` §8.1 Ü1.5.

## Ne yapar
AutoCAD'in dinamik girişi. F12 ya da durum çubuğundaki **DYN** düğmesi açar ve kapatır. Açıkken istem, seçenekler ve yazılan değerler imlecin yanında görünür. Komut satırı yine çalışır; yazılan her şey oraya da düşer.

### İmleç yanındaki istem
- İstem metni imlecin sağ altında görünür: `Sonraki noktayı belirtin veya ▾`. Komut adı ve köşeli parantezdeki seçenekler gösterilmez; `<varsayılan>` kalır.
- **↓ (aşağı ok)** seçenek listesini açar. Liste fareyle ya da ↑/↓ ve Enter ile seçilir. Esc yalnız listeyi kapatır, komut sürer. İpucudaki ▾ düğmesine tıklamak da listeyi açar.
- Komut satırı boşken ↑ komut geçmişinde gezer (değişmedi).

### İşaretçi girişi (ilk nokta)
- İki alan görünür: **X** ve **Y**. Yazılan sayı X alanına gider.
- **Tab** ya da **virgül** X'i kilitler ve Y alanına geçer. Kilitli alanda kilit simgesi görünür. İmleç kilitli değere uyar (X kilitliyken yalnız düşey kayar).
- Enter: yazılan alanlar kullanılır, eksik alan imleçten alınır. `3,4,5` gibi 3B nokta da yazılabilir.
- Yalnız X alanına sayı yazılıp Enter'a basılırsa (kilit yok) Y imleçten eklenmez: sayı olduğu gibi gider. Böylece sayı da kabul eden istemler (ör. SEMBOL yerleştirme noktasında açı) bozulmaz.
- Yapılandırılmış istem kullanmayan eski komutlarda X/Y alanları yalnız gerçek nokta istemlerinde görünür (taban noktası varsa ya da istem bir nokta istiyorsa). Kenar sayısı (ÇOKGEN), parça sayısı (BÖL) ve nesne seçme istemleri tek alanlıdır.

### Boyut girişi (ikinci ve sonraki noktalar)
- Tabandan imlece bir ölçü çizgisi ve açı yayı çizilir. İki alan görünür: **uzunluk** ve **açı**.
- Yazılan sayı uzunluk alanına gider. **Tab** uzunluğu kilitler ve açı alanına geçer. İmleç artık tabandan o uzaklıktaki çember üzerinde kalır.
- Açı alanına yazıp **Tab** açıyı kilitler. İmleç o açıdaki ışın üzerinde kalır. Shift+Tab geri gider.
- Açı alanı 0–180° gösterilir ve **imlecin bulunduğu yarıda** ölçülür. İmleç tabanın altındayken `30` yazmak 330° (−30°) verir. 180'den büyük ya da eksi değer olduğu gibi alınır.
- Kilitli alana Tab ile dönülünce değeri seçili gelir. Yeni değer yazmak değiştirir; silip Tab'a basmak kilidi çözer.
- **Yalnız uzunluk yazıp Enter:** doğrudan mesafe girişi. Nokta imleç yönündedir; polar ya da iz yolundaysa yol boyunca (Ü1.8).
- **Yalnız açı:** uzunluk imlecin ışın üzerindeki izdüşümüdür.
- Kilitli alanlar nokta kabul edilince, Esc'te ya da komut değişince sıfırlanır.

### Yalnız işaretçi girişi (DYNMODE 1)
- Boyut girişi kapalıyken ikinci nokta alanları imleç kutusunda görünür: kutupsal biçimde `uzunluk < açı`, kartezyen biçimde X/Y farkı. Ölçü çizgisi ve açı yayı çizilmez.
- Tab, kilit ve Enter boyut girişindeki gibi çalışır.

### Koordinat yazımı (AutoCAD kuralları)
| Yazılan | DYN açık, ikinci nokta | DYN kapalı |
|---|---|---|
| `10,5` | göreli (`@10,5`) | mutlak |
| `10<30` | göreli kutupsal | mutlak kutupsal |
| `#10,5` | mutlak | mutlak |
| `@10,5` | göreli | göreli |
| `*10,5` | dünya (WCS) mutlak | dünya mutlak |
| `10`, `-10` | doğrudan mesafe (eksi: ters yönde) | doğrudan mesafe |
| `<45` | açı geçersiz kılma | açı geçersiz kılma |

- İlk nokta her zaman mutlaktır.
- `DYNPICOORDS` 1 ise ikinci nokta da mutlaktır.
- Betik, LISP (`command`) ve makro girdisi dönüştürülmez; yalnız klavyeden yazılan girdi göreli sayılır.
- Ondalık ayırıcı noktadır; virgül koordinat ayırıcıdır (AutoCAD gibi).

### Açı geçersiz kılma (`<45`)
- Nokta isteminde `<45` yazıp Enter: komut satırında `Açı geçersiz kılma: 45°` görünür. Sonraki nokta tabandan 45° ışınındadır.
- İmleç ışına kilitlenir; ipucu `Açı kilidi: 12 < 45°` gösterir. Sayı yazmak ışın boyunca o uzaklığı verir.
- Yalnız bir nokta için geçerlidir. Esc ya da nokta kabulü kilidi kaldırır. DYN kapalıyken de çalışır.
- Açı UCS'ye göredir.

### Esc
Esc etkin komutu iptal eder, alanları, kilitleri ve listeyi temizler. Komut satırı boşalır.

### Sistem değişkenleri
| Değişken | Anlamı | Varsayılan |
|---|---|---|
| `DYNMODE` | 0 kapalı, 1 işaretçi girişi, 2 boyut girişi, 3 ikisi; eksi değer F12 ile geçici kapalı. 0 iken F12 3 ile açar. | 3 |
| `DYNPROMPT` | 1: istem ve seçenekler imleç yanında | 1 |
| `DYNPICOORDS` | İkinci nokta: 0 göreli, 1 mutlak | 0 |
| `DYNPIFORMAT` | Boyut girişi kapalıyken ikinci nokta alanları: 0 kutupsal (uzunluk/açı), 1 kartezyen (X/Y) | 0 |
| `DYNDIGRIP` | Tutamaçla uzatmada gösterilecek alanlar (bit maskesi) | 31 |

DSETTINGS › **Dinamik Giriş** sekmesi aynı ayarları gösterir: İşaretçi girişi (biçim, koordinatlar), Boyut girişi, Dinamik istemler. İşaretçi girişi ve boyut girişi kutularının ikisi de boşsa DYN kapanır (`DYNMODE` 0); F12 yeniden 3 ile açar.

### Henüz yapılmayanlar
- Tutamaç düzenlemede boyut alanları (`DYNDIGRIP` yalnız saklanır).
- Mesafe/yarıçap istemlerinde (ör. DAİRE yarıçapı) ölçü çizgili alan; bu istemler tek alan gösterir.
- `DYNINFOTIPS`, `DYNTOOLTIPS`, ipucu görünüm ayarları (renk, saydamlık) yok.
- Fit-inç ve kesir yazımı yalnız çizimin uzunluk birimi buna uygunsa geçer ([birimler.md](birimler.md)).

## Geliştirici için
- Alan türü `fieldKind(flags, {pointPrompt, hasBase})`: `xy`, `rxy`, `polar` (boyut girişi, tuvalde), `ppolar` (yalnız işaretçi girişi, imleç kutusunda), `single`. `DynFields` etkin alanın metnini komut satırından alır; `tab()`, `comma()`, `compose()`, `lock()` saf işlevlerdir.
- `src/ext/dyninput.js` komut satırı formunun `keydown` olayını yakalama aşamasında dinler. Tab, virgül ve ↓'yü main.js'ten önce işler. Enter'da `compose()` sonucunu komut satırına yazar; gönderimi main.js yapar.
- `editor.inputLock = {src, tool, base, a?, len?, x?, y?, rel?}` imleci kilitler (`updateCursor` sonu, `lockPoint`). Açı kilidinde `alignHit` ışın yoludur (`src: 'lock'`); doğrudan mesafe onu kullanır. `editor.pointDone()` her nokta kabulünde kilidi kaldırır ve `pointSeq`'i artırır; eklenti alanları buna göre sıfırlar.
- `editor.dynUi` true iken eski tuval ipucu çizilmez. DYN uzunluk/açı alanları gösterilirken (`dynShowsLenAng`) eski uzunluk/açı etiketi de çizilmez.
