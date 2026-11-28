# Dosya kilidi (checkout) ve dış değişiklik algılama

**Dosyalar:** `electron/vclock.cjs` (kilit dosyası mantığı: oku/yaz/sınıflandır/bırak, kalp atışı), `electron/main.cjs` (dar kapsamlı IPC, kaydetme koruması, dosya izleme), `electron/preload.cjs` (köprü: `acquireLock`, `releaseLock`, `queryLock`, `whoHas`, `watchFile`, `checkFile`, `reloadFile`, `onExternalChange`), `src/checkout.js` (soru metinleri, durum rozeti, diskteki sürümle fark — DOM'suz), `src/ext/checkout.js` (arayüz ve komutlar). Testler: `tests/vclock.test.js`, `tests/checkout-ipc.test.js`, `tests/checkout.test.js`, `tests/checkout-ui.test.js`.

Fikir AutoCAD'in çizimin yanına yazdığı `.dwl` / `.dwl2` "kim açtı" dosyalarından alındı; kod ve biçim VoltCAD'e özgüdür (AutoCAD `.vclock` dosyasını okumaz, VoltCAD de `.dwl` yazmaz).

## Ne yapar (masaüstü sürümü)
- **Kilit:** Bir DWG/DXF/VCAD çizimi açıldığında yanına `<dosya adı>.vclock` yazılır (ör. `pano.dxf` → `pano.dxf.vclock`; aynı adlı DWG ve DXF ayrı kilitlenir). Kilit; kullanıcı adı, bilgisayar adı, süreç numarası, oturum kimliği, açılış zamanı ve son etkinlik (kalp atışı) zamanını içerir. Durum çubuğunda dosya adının yanında **KİLİT** rozeti görünür.
- **Başkasının kilidi:** Aynı dosyayı başka bir VoltCAD kullanıcısı açınca "Dosya kullanımda — *ali (SAHA-PC) — 28.11.2026 14:05 tarihinden beri, son etkinlik 3 dk önce*" sorusu çıkar: **Salt okunur aç** (varsayılan) ya da **Kilidi devral**. Salt okunurda durum çubuğunda kırmızı **SALT OKUNUR** rozeti görünür; çizim incelenip değiştirilebilir ama bu dosyanın üzerine kaydedilmez.
- **Kaydetme koruması (ana süreçte):** Kaydetme hedefi başkasının *geçerli* kilidindeyse (ya da kilit dosyası o an okunamıyorsa) dosya yazılmaz; "Dosya kilitli" uyarısı ve **Farklı kaydet…** penceresi açılır (vazgeçilirse hiçbir şey yazılmaz). Pencerede yine kilitli bir dosya seçilirse uyarı tekrarlanır. Hedefte başka birinin *zaman aşımıyla bayat* kilidi varsa "Bayat dosya kilidi" sorulur: **Yine de kaydet / Farklı kaydet…** (varsayılan) **/ İptal** — bilgisayarların saatleri farklıysa kilit sahibi hâlâ çalışıyor olabilir. Bu koruma oluşturucu sürece güvenmez; kilit dosyası doğrudan ana süreçte okunur.
- **Farklı kaydet:** Çizim yeni bir yola kaydedilince (AutoCAD SAVEAS gibi) belge o dosyaya taşınır: eski kilit bırakılır, yeni dosya kilitlenir ve izlenir. **Yeni çizim** açılınca kilit bırakılır.
- **Kapanış:** Program kapanınca bu oturumun tüm kilitleri silinir. Başkasının kilidine hiçbir koşulda dokunulmaz (bırakma yalnız oturum kimliği eşleşirse siler).
- **Dış değişiklik:** Açık dosya diskte değişirse (başka program, başka kullanıcı, OneDrive/Dropbox eşitlemesi) **Benimkini koru / Karşılaştır… / Yeniden yükle** sorulur. Silinir ya da taşınırsa "Dosya diskte bulunamıyor" uyarısı çıkar; dosya geri gelirse yeniden haber verilir. VoltCAD'in kendi kaydı dış değişiklik sayılmaz.
- **Kilit kaybı:** Kalp atışı sırasında kilidin başkası tarafından devralındığı (ya da içeriğinin bozulduğu) görülürse "Dosya kilidi kaybedildi" uyarısı çıkar; çizim salt okunur olur, istenirse kilit geri alınır. Kilit dosyası yalnız **geçici olarak okunamıyorsa** (EBUSY, EACCES, ağ zaman aşımı — ör. virüs tarayıcısı ya da eşitleme dosyayı tutuyor) kilit kaybı sayılmaz: kilit bizde kalır, bir sonraki kalp atışında yeniden denenir.
- **Bayat kilit:** Aynı kullanıcı + aynı bilgisayardan kalan bayat kilit (ör. program çöktü) sormadan devralınır ve bilgi verilir. Başka birinin bayat kilidinde soru yine sorulur: sahibi süreç kapalıysa ya da kilit bozuksa varsayılan **Kilidi devral**, yalnız zaman aşımıyla bayatsa (saat farkı olabilir) varsayılan **Salt okunur aç** olur.
- **Soru kuyruğu:** Kilit / dış değişiklik soruları tek tek ve başka pencere açık değilken gösterilir. Soru açıkken başka bir pencere onun yerini alırsa (ör. Gezgin'den başka çizim açılırken "kaydedilmemiş değişiklikler" sorusu) yarıda kalan soru yanıtlanmış sayılmaz; o pencere kapanınca yeniden sorulur.
- **Tarayıcı (web) sürümü:** Diske erişim olmadığı için kilit ve izleme yoktur; komutlar bunu açıklayan bir bilgi mesajı gösterir.

## Komutlar
| Komut | İş |
|---|---|
| `DOSYAKILIDI`, `VCKILIT`, `CHECKOUT` (Araçlar menüsü: *Dosya kilidi / dış değişiklik…*; durum çubuğundaki rozete tıklamak da açar) | Açık çizimin kilit durumu; **Kilidi bırak / al / devral**, **Diskle karşılaştır…**, **Diskteki sürüme dön**; tercihler: "Açtığım çizimleri kilitle", "Dosya diskte dışarıdan değişince haber ver" (ikisi de varsayılan açık, tarayıcıda saklanır) |
| `WHOHAS`, `KIMDE` | AutoCAD Express Tools WHOHAS karşılığı: açık çizimin (ya da **Başka çizim seç…** ile seçilen herhangi bir DWG/DXF/VCAD'in) kilidini kimin, hangi bilgisayardan, ne zamandan beri tuttuğunu gösterir. Seçilen dosyanın yalnız yanındaki kilit okunur; çizimin kendisi okunmaz |
| `REVERT`, `YENIDENYUKLE`, `VCRELOAD` | AutoCAD Express Tools REVERT karşılığı: çizimi diskteki son sürümüyle yeniden yükler (kaydedilmemiş değişiklik varsa onay istenir) |
| `DISKFARK`, `VCDIFF` | Bellekteki çizimi diskteki sürümle karşılaştırır (aşağıya bakın) |

## Kilit dosyası biçimi
Tek satır UTF-8 JSON (`electron/vclock.cjs`):
```json
{"app":"VoltCAD","v":1,"user":"emre","machine":"OFIS-PC","pid":1234,"session":"3f1c…","file":"pano.dxf","opened":"2026-11-28T10:00:00.000Z","beat":"2026-11-28T10:05:00.000Z"}
```
- İlk oluşturma işletim sisteminin "yoksa oluştur" bayrağıyla (`wx`) yapılır: iki kullanıcı aynı anda açarsa yalnız biri kilidi alır. Yenileme/devralma geçici dosya + yeniden adlandırma ile yapılır (yarım yazılmış kilit okunmaz); ağ sürücüsü yeniden adlandırmayı reddederse doğrudan yazılır.
- Okumada yalnız beklenen alanlar alınır, uzunlukları sınırlanır; 64 KB'tan büyük, boş ya da çözülemeyen dosya "bozuk" sayılır.

## Bağıntılar ve kurallar
- **Durum sınıflandırması** (`classify`):
  - `mine`: kilitteki oturum kimliği bu oturumunki.
  - `stale` (bayat): kilit içeriği bozuk (okunabilen ama çözülemeyen); **ya da** kilit aynı bilgisayardan ve `process.kill(pid, 0)` ile sahibi sürecin artık çalışmadığı görülüyor; **ya da** `şimdi − beat > 30 dk` **ve** bu süreç aynı kilidin `beat` değerinin ilerlediğini son 30 dk içinde (kendi saatiyle) görmemiş.
  - `foreign`: geçerli başkasının kilidi. Gelecekteki `beat` (saat farkı) geçerli sayılır. Kilit dosyası var ama okunamıyorsa (EBUSY, EACCES, ağ hatası) de `foreign` (gerekçe *okunamıyor*): sahibi yaşıyor olabilir, bayat sayılıp üzerine yazılmaz.
  - **Saat farkı:** `beat` kilit sahibinin saatiyle yazılır, okuyan kendi saatiyle karşılaştırır. Sahibin saati 30 dk'dan fazla gerideyse canlı kilit ilk okumada bayat görünür. Ana süreç her çizim + oturum için son görülen `beat` değerini saklar (en çok 256 kayıt); iki okuma arasında `beat` değiştiyse sahibi çalışıyordur ve kilit — yaşı ne olursa olsun — geçerli sayılır (ör. dosyayı açtıktan bir süre sonra kaydederken). İlk okumada bu bilinemeyeceği için zaman aşımıyla bayat kilitte varsayılan seçenek güvenli olandır ve kaydetmeden önce sorulur.
  - `own`: kilit aynı kullanıcı adı + aynı bilgisayar adından (büyük/küçük harf duyarsız).
- **Kalp atışı:** kilit sahibi `beat` alanını 5 dk'da bir ve pencere odağa geldiğinde (en çok dakikada bir) yeniler. Böylece çöken ya da ağı kopan bir oturumun kilidi en geç 30 dk sonra bayat sayılır.
- **Dış değişiklik algılama:** izlenen dosyanın `(mtime, boyut)` çifti "bilinen" durumla karşılaştırılır. Denetim `fs.watchFile` (2 sn aralıklı yoklama; OneDrive/ağ sürücülerinde `fs.watch`'tan güvenilir) ve pencere odağa geldiğinde yapılır. Değişiklik görülünce 0,7 sn sonra yeniden okunur; iki okuma aynıysa (yazma bitmiş) tek bir bildirim gönderilir. Aynı disk durumu ikinci kez bildirilmez. "Benimkini koru" ya da yeniden yükleme diskteki durumu "bilinen" yapar; VoltCAD kendi kaydından sonra bilinen durumu kendisi günceller.
- **Diskteki sürümle fark** (`diffEntities`, `src/checkout.js`): Diskteki dosya ayrı bir ayrıştırıcı işçisinde okunur ve geçici bir belgeye yüklenir. Model alanındaki her nesne için içerik imzası çıkarılır: tutamaç, sahiplik/sözlük başvuruları, türetilmiş sayaçlar (`numberOfVertices`) ve `_` ile başlayan iç alanlar atılır, anahtarlar sıralanır, sayılar 10⁻⁶'ya yuvarlanır. **Varsayılan değerli alanlar da atılır**, çünkü oturumda çizilen nesne bellekte yalnız birkaç alanla durur, aynı nesne DXF'ten geri okununca varsayılanları da taşır: `colorIndex` 256 (DAYALI), `lineweight` 29/31/−1/−3 (DAYALI/VARSAYILAN), `lineType` boş/BYLAYER, `isVisible` true, `lineTypeScale`, `xScale/yScale/zScale`, `lineSpacing`, `lineSpacingStyle`, `drawingDirection`, `attachmentPoint`, `columnCount/rowCount` = 1, `styleName` STANDARD, `extrusionDirection` (0,0,1) ile 0, false, boş metin/dizi/nesne değerleri (ör. `z: 0`, `xdata: []`). Anlamlı "boş" değerler korunur: `colorIndex` 0 (BLOKA DAYALI), `lineweight` 0 (0,00 mm), `isVisible` false. Çizgi kalınlığı dizin ya da 1/100 mm olarak yazılmış olsun aynı kalınlık aynı anahtarı verir; çizgi tipi adı büyük/küçük harf duyarsızdır; MTEXT dönme açısı yön vektöründen ya da `rotation` alanından tek bir açıya ([0, 2π)) indirgenir. (1) İmzalar çoklu küme olarak eşleştirilir (sıra önemsiz) → *aynı*; (2) kalanlar arasında aynı tutamaç ve aynı türdeki çiftler → *değişmiş*; geri kalanlar *yalnız sizde* / *yalnız diskte*. Sonuç türlere göre tablo ve yalnız bir tarafta olan katmanlar olarak gösterilir; **Farklı N nesnemi seç** bellekteki farklı nesneleri seçip onlara yakınlaştırır. İşlem O(n)'dir (20 000 nesne < 0,1 sn).

## Güvenlik modeli
Mevcut "güvenilir yollar" modeline uyar (`tests/electron-ipc.test.js`): oluşturucu süreç yalnız kullanıcının açtığı/kaydettiği yolları kullanabilir.
- `lock-acquire`, `lock-release`, `lock-query`: yalnız güvenilir listede olan ve uzantısı `.dwg/.dxf/.vcad` olan yollar. Kilit yolu ana süreçte `<yol>.vclock` olarak türetilir; oluşturucu kilit yolunu veremez ve geri almaz. Zorla devralma yalnız `{force: true}` ile.
- `lock-release` yalnız bu oturumun tuttuğu kilidi siler.
- `lock-whohas`: dosya ana süreçteki "Aç" penceresiyle seçilir; yalnız yanındaki kilit okunur, seçilen yol güvenilir listeye eklenmez.
- `watch-file`, `reload-file`: yalnız güvenilir yollar; `reload-file` yalnız o an izlenen dosyayı mevcut `open-file` kanalıyla gönderir.

## Sınırlamalar
- Kilit **tavsiye niteliğindedir**: yalnız VoltCAD kilidi okur. AutoCAD ve diğer programlar `.vclock` dosyasını tanımaz; VoltCAD de AutoCAD'in `.dwl` dosyalarını okumaz. Klasörü paylaşan herkesin VoltCAD kullanması gerekir.
- Kilit dosyası gizli değildir; klasörde görünür. Klasör yazmaya kapalıysa kilit yazılamaz, durum çubuğunda **KİLİTSİZ** gösterilir ve bir kez uyarılır; çalışma kilitsiz sürer.
- Bulut eşitlemeli klasörlerde (OneDrive, Dropbox) kilit dosyası da eşitlenir; eşitleme gecikmesi süresince iki kişi aynı dosyayı kilitsiz görebilir. Bu bir dağıtık kilit değildir.
- Bayatlık süresi (30 dk) ve kalp atışı aralığı (5 dk) sabittir. Uyuyan (bekleme kipindeki) bilgisayarın kilidi 30 dk sonra bayat sayılır.
- Salt okunur kip kaydetmeyi yalnız **o dosyaya** engeller; çizim bellekte değiştirilebilir ve farklı bir ada kaydedilebilir. DWG zaten yalnız okunur (VoltCAD DWG yazmaz), DWG kilidi yalnız "kim açık tutuyor" bilgisi içindir.
- `.vcad` projesi kaydetmek belgenin yolunu değiştirmez (mevcut davranış); kilit ve izleme açılan/DXF olarak kaydedilen yolda kalır.
- Program açıkken açılmış ama sonra başka bir dosyaya geçilmiş belgelerin kilitleri hemen bırakılır; geliştirme sırasında pencerenin yenilenmesi (F5) durumunda eski kilitler program kapanana kadar kalır.
- Karşılaştırma yalnız model alanını kapsar (pafta nesneleri, blok tanımı içerikleri, katman özellikleri karşılaştırılmaz; yalnız katman adları). `_` ile başlayan iç VoltCAD alanları (ör. devre ataması) imzaya girmez. Farklı yazılımın kaydettiği DXF'te sayısal yuvarlama ya da yukarıdaki listede olmayan varsayılan değerlerin açık yazılması "farklı" görünebilir. Yeni çizilen nesnelerin tutamacı olmadığından gerçekten değişmiş yeni nesneler *değişmiş* değil, *yalnız sizde* + *yalnız diskte* olarak görünür. "Yalnız diskte" nesneler çizime eklenmez (birleştirme yoktur).
