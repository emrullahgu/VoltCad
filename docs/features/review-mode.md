# Salt okunur inceleme modu

Dalga 4, birim `inceleme-modu` (4C). Dayandığı birimler: `dokunmatik-kabuk`, `dokunmatik-jest` (ve `dokunmatik-palet`'in inceleme süzgeci). Çizimi telefonda ya da tablette, yanlışlıkla bir şey silmeden ya da taşımadan incelemeyi sağlar. Katmanlar açılıp kapatılır, ölçü alınır, paftalar arasında geçilir, 3B görünümde gezilir. Çizim değiştirilemez.

## Ne gelir

| Özellik | Açıklama |
|---|---|
| Salt okunur çizim | Mod açıkken yerel hiçbir değişiklik belgeye uygulanmaz. Bu, komutlardan, araç çubuğundan, jestlerden, eklentilerden ve LISP'ten gelen değişiklikler için de geçerlidir. Geri al ve yinele de kapalıdır. Böylece moddan önceki adımlar yanlışlıkla geri alınamaz. |
| İnceleme çubuğu | Ekranın üstünde ≥ 44 px düğmeler bulunur: **Katman**, **Ölç** (DI), **Alan** (AA), **Sığdır**, pafta seçimi (Model + paftalar), **3B**, **PDF**, **Yazdır** ve **Çık**. |
| Katman görünürlüğü | Katman panelinde yalnız şunlar çalışır: göz düğmesi, ada tıklayarak geçerli katmanı seçme, katman arama, **Tümünü aç** ve **İzole et**. Kilit, renk, çift tıkla açılan katman ayarları (ad, renk, çizgi tipi, kalınlık, saydamlık), **+ Yeni** ve eklenti panelleri (katman durumu uygula, filtre yöneticisi) soluk gösterilir ve çalışmaz. Görünürlük değişiklikleri geçicidir: moddan çıkınca girişte var olan katmanların görünürlüğü (kapalı / donuk) eski hâline döner. Başka alanlara ve inceleme sırasında eklenen katmanlara dokunulmaz. |
| Ölçüm | Mesafe (DI), alan (AA, AN), nokta (ID), LIST, MEASUREGEOM ve MASSPROP komutları kullanılabilir. Nesne yakalama ayarı (OSNAP) da açıktır. |
| Pafta ve 3B gezinme | Pafta seçimi, 3B görünüm, ViewCube, görsel stil (VSCURRENT), yakınlaştır, uzaklaştır ve büyüteç kullanılabilir. Paftada görünüm penceresine çift dokunmak pencere diyaloğunu (ölçek, merkez, sil) açmaz. |
| Kaydetme ve yazdırma | Mod açıkken kaydetme ve yazdırma kapalıdır: Ctrl+S, Ctrl+Shift+S, Ctrl+P, **Kaydet** düğmesi, dışa aktarma menüsündeki bütün DXF, VCAD ve DWG kayıtları (DWG R2000 ve özgün sürümle yerinde kayıt dahil), buluta kayıt, DXF paylaşma, ölçekli PDF ve çok sayfalı PDF ile LISP / betik `QSAVE`. Böylece geçici katman görünürlüğü dosyaya yazılmaz. Dosya menüsündeki SVG, PNG ve **Hızlı yazdır** da kapalıdır; üst çubuktaki **Dışa aktar ▾** düğmesinin aynı öğeleri (görüneni verir) ile inceleme çubuğundaki **PDF** ve **Yazdır** düğmeleri açıktır (aşağıda "Ücretsiz web görüntüleyici ve görünüm çıktısı"). Ortak çalışmada eşten gelen değişiklikleri kaydetmek için moddan çıkın. |
| Telefonda kendiliğinden | Telefonda dosya açılınca mod kendiliğinden başlar (`VCREVIEWAUTO`). Boş yeni çizim "dosya açma" sayılmaz. |
| Araç çubuğu | Mod açıkken araç çubuğunda yalnız izinli düğmeler görünür. |
| Komut paleti | Dokunmatik palet yalnız izinli komutları listeler. İzin listesi bu birimden gelir. |

## Komut ve değişkenler

| Komut | Ne yapar |
|---|---|
| `INCELE` / `İNCELE` / `INCELEME` / `REVIEW` | Modu açar ya da kapatır. Mod açıkken de kullanılabilir. |

| Değişken | Değer |
|---|---|
| `VCREVIEW` | Modun durumu: 0 kapalı, 1 açık. Oturumla sınırlıdır. Değişken değişirse (eklenti, ya da mod kapalıyken `SETVAR`) mod da açılır ya da kapanır. Mod açıkken `SETVAR` yasaktır; değişkenin adı yazılarak (`VCREVIEW` → `0`) moddan çıkılabilir. Dokunmatik palet bu değişkeni okur. |
| `VCREVIEWAUTO` | Mod kendiliğinden ne zaman açılsın: 0 hiçbir zaman, **1 telefonda dosya açılınca (varsayılan)**, 2 her açılan dosyada. Kullanıcı tercihidir ve tarayıcıda saklanır. |

## Komut sınıflaması

Her komut ya **izinli** ya da **yasak** olarak sınıflanmıştır (`src/review/mode.js`, `REVIEW_ALLOW` / `REVIEW_DENY`). Sınıflama, takma adlarla değil iç komut adlarıyla yapılır. Kısıtlamalar (`gc:*`), sembol yerleştirme (`symbol:*`) ve komut satırına yazılan sistem değişkeni adları (`sv_*`; ör. `CLAYER`, `OSMODE`, `LTSCALE`) ön ekle yasaktır. Tek istisna izin listesindeki `sv_vcreview`'dur.

- **İzinli:** görünüm ve gezinme, ölçüm, sorgu ve seçim, karşılaştırma görünümü, belge dışı uygulama ayarları (dil, gizlilik, PWA, yardım, kısayollar) ve `INCELE`.
- **Yasak:** çizimi değiştirebilen her komut. Bu, commit eden komutları da, `extData` / katman / sistem değişkeni yazanları da kapsar. Belge ayarını değiştirenler, dış dosya bağlayanlar, hesap sonucunu çizime yazanlar ve çizim verisini ağa gönderebilenler de yasaktır. Kuşkulu durumda komut yasaktır. Liste bilinçli olarak dar tutuldu.
- **Sınıflanmamış komut** (yeni eklenti, LISP `C:` komutu, kullanıcı makrosu) çalışma anında yasak sayılır (varsayılan RET).

<!-- geliştirici -->`tests/review-mode.test.js`, bütün çekirdek komutlarını, eklenti takma adlarını, eylemlerini ve araçlarını sayar. Saymadan önce `setHost` ile başlatma kancalarını çalıştırır; böylece çalışma anında kaydedilen komutlar da (ör. `src/ext/actrec.js`'in her değişken için kaydettiği `sv_<ad>`) sayılır. Sınıflanmamış bir komut bu testi kırar. Yeni komut ekleyen birim onu iki listeden birine yazmalıdır.<!-- /geliştirici -->

Çıktı komutları (PLOT, CSV/PDF raporları) da yasaktır. Bunların çoğu ayarlarını ya da sonucunu çizime yazar. Bunun yerine ayarsız çalışan `REVIEWPDF`, `REVIEWPRINT` ve `REVIEWPUBLISH` kullanılır. Ölçek, kâğıt ya da çizim stili seçerek yazdırmak için moddan çıkın.

## Nasıl çalışır (üç katman)

1. **Komut süzgeci.** <!-- geliştirici -->`src/ext/review.js`, `editor.run`'ı sarar.<!-- /geliştirici --> Yazılan komut, Editor ile aynı sırayla iç ada çevrilir: önce kullanıcı takma adı (ALIASEDIT), sonra çekirdek takma adı, sonra eklenti takma adı. Ad izinli değilse komut çalışmaz ve "İnceleme modunda bu komut kullanılamaz: …" iletisi çıkar.
2. <!-- geliştirici -->**Belge koruması (asıl güvence).** `CadDocument.prototype.commit`, `undo` ve `redo` sarılır (`installCommitGuard`).<!-- /geliştirici --> Mod açıkken yerel `commit` hiçbir şey yapmaz. UID damgası, değişikliklerin uygulanması, kısıt çözümü, eklenti işlem kancaları, geri alma yığını, `dirty`, commit kancaları ve `change` olayı çalışmaz. `addEntities` ve `deleteIds` de commit üzerinden geçtiği için korunur. Süzgeçten kaçan her yol (araç çubuğu, tutamaç sürükleme, iki parmakla geri al jesti, eklenti, ajan önerisi, LISP) bu katmanda durur. Ret iletisi 1,5 saniyede bir kez gösterilir.

   <!-- geliştirici -->Bazı kodlar değişikliği commit'ten **önce** kendisi uygular ve commit'i yalnız geri alma adımı için yapar: `commit(label, [], {undo, redo})` (ör. `main.js` `vpChange`, `groups.js`, katman durumları, yazı stilleri). Koruma, engellediği commit'te `hooks.undo` bir işlevse onu hemen çağırır. Böylece önceden uygulanan değişiklik geri alınır ve geri alma yığınına iz kalmaz.<!-- /geliştirici -->
3. **Commit'ten geçmeyen arayüz yolları.** Katman paneli, pafta penceresi diyaloğu (`app.viewportDialog`), kaydetme ve yazdırma ayrıca kapatılır (yukarıdaki tablo). <!-- geliştirici -->Katman adı değişikliği kancaları (`registerLayerRename`) mod açıkken çalışmaz.<!-- /geliştirici --> <!-- geliştirici -->Bunlar `src/ext/review.js`'te olay yakalama aşamasında ve `app` işlevleri sarılarak yapılır; `main.js` değişmez.<!-- /geliştirici -->

Ortak çalışmada başka eşten gelen değişiklikler (`commit(…, {remote: true})`) uygulanmaya devam eder. İnceleyen kişi canlı çizimi izleyebilir, kendisi değiştiremez. Çıkışta yalnız girişte var olan katmanların kapalı / donuk alanları geri yüklenir: eşin eklediği katmanlar ve eşten gelen renk, çizgi tipi gibi değişiklikler korunur. Eş inceleme sırasında bir katmanın görünürlüğünü değiştirdiyse bu değişiklik çıkışta yerelde geri alınır (sınır).

## Ücretsiz web görüntüleyici ve görünüm çıktısı (Ü6.6)

- `REVIEWPDF` / `INCELEPDF`, `REVIEWPRINT` / `INCELEYAZDIR`, `REVIEWPUBLISH` / `INCELEPAFTALAR` (`src/ext/reviewprint.js`):
  görünümü PDF'e / yazıcıya, bütün paftaları çok sayfalı PDF'e gönderir. Ayarsızdır ve belgeye yazmaz; bu yüzden
  inceleme modunda izinlidir (inceleme çubuğunda *PDF* ve *Yazdır* düğmeleri).
- `lockReview(true)`: modu kalıcı açar (ücretsiz web görüntüleyici); Çık, `INCELE` ve `VCREVIEW` → 0 reddedilir.
  Kilitliyken belge hep "temiz"dir (`keepDocClean`): belge "değişti" olarak işaretlenmez, otomatik kurtarma kaydı oluşmaz.
- Durum çubuğundaki ek açıklama ölçeği (ölçek listesi, GÖR, OTO) inceleme modunda engellenir.
- İnceleme çubuğu çizim alanının içindedir; sığmazsa alt satıra inmez, yatay kayar (sağ paneli örtmez).
- Pafta sekmesindeki "+" (yeni pafta) inceleme modunda gizlenir ve engellenir.
- Ayrıntı: [web-goruntuleyici](web-goruntuleyici.md).

## Cihaz algılama

Telefon şöyle tanımlanır: birincil işaretçi kaba (`(pointer: coarse)`) ve ekranın **kısa kenarı ≤ 560 CSS px**. 560 px, dokunmatik kabuğun telefon eşiğidir (`src/touch/sheet.js` `layoutMode`). Burada genişlik yerine kısa kenar kullanılır. Böylece yatay tutulan telefon (ör. 844 × 390) da telefon sayılır. Fareyle kullanılan dar tarayıcı penceresi telefon sayılmaz. Dokunmatik ekranlı dizüstü bilgisayar da (fare birincil işaretçiyse) telefon sayılmaz.

Plan §6 K-M1 ("telefon her zaman inceleme modunda mı açılsın, tablette düzenlemeye geç düğmesi olsun mu") için kalın önerilen bir seçenek yoktu. Kabul ölçütü ("telefonda dosya açılınca mod kendiliğinden başlar") uygulandı. Kalan kısım şöyle çözüldü:

- Varsayılan yalnız telefondur.
- Tablette mod kendiliğinden açılmaz, `INCELE` ile açılır.
- **Çık** düğmesi her cihazda vardır ve düzenlemeye geçer.
- `VCREVIEWAUTO` ile davranış değiştirilebilir.

Kullanıcı aksini isterse bu varsayılan değişir.

## Gizlilik

Bu birim ağa hiçbir şey göndermez ve çıkış hedefi kaydetmez. Kalıcı olarak yalnız `VCREVIEWAUTO` tercihi tarayıcıda saklanır.

## Sınırlar

- Proje verisini ya da katman tablosunu doğrudan yazan komutlar yasak listesindedir. Çıkışta yalnız görünürlük (kapalı / donuk) geri yüklenir. Komut süzgecinin ve arayüz kapılarının dışında doğrudan proje verisini ya da katman tablosunu yazan bir eklenti yine de belgeyi değiştirebilir. <!-- geliştirici -->Bu durumun tek çaresi o eklentinin komutunu yasak listesinde tutmaktır.<!-- /geliştirici -->
- Çizimi yazan bütün kayıt komutları kapalıdır (`src/ext/review.js`). <!-- geliştirici -->Katman paneli ve yazdırma kapıları `main.js`'in denetim yapısına (seçiciler, düğme başlıkları) dayanır.<!-- /geliştirici --> <!-- geliştirici -->Panel ya da menü değişirse bu kapılar güncellenmelidir.<!-- /geliştirici --> Otomatik kayıt (SAVETIME) yalnız çizim değişmişse kurtarma dosyası yazar. İnceleme sırasında bu ancak eşten değişiklik gelince olur ve kurtarma dosyası o anki görünürlüğü içerir.
- İnceleme sırasında başka dosya açılırsa mod açık kalır. Katman anlık görüntüsü yeni çizime geçer.
- Komut satırına yazılan sistem değişkeni adları (ör. `OSMODE`) da süzgeçte durur. İnceleme modunda değişken okumak ya da yazmak için moddan çıkın.
- Gerçek telefon ve tablette henüz denenmedi (**doğrulanmalı**). Otomatik testler cihaz algılamayı ve load olayıyla kendiliğinden başlatmayı taklit ortamında sınar.

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/review/mode.js` | Saf mantık: komut sınıflaması, ad çözümleme, commit koruması, katman anlık görüntüsü, cihaz algılama, kendiliğinden başlatma kararı. DOM yoktur. |
| `src/ext/review.js` | Arayüz: `INCELE` komutu, değişkenler, inceleme çubuğu, araç çubuğu süzgeci, `editor.run` sarması, load olayı. |
| `tests/review-mode.test.js` | Sınıflama eksiksizliği, commit koruması (gerçek `CadDocument`), katman geri yükleme, süzgeç, cihaz algılama, kendiliğinden başlatma. |
