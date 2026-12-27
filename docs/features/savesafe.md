# Kayıt güvenliği: .bak, atomik yazma, SAVETIME (.sv$), Çizim Kurtarma, .dwl uyumu

**Dosyalar:** `electron/savesafe.cjs` (atomik yazma, `.bak`, `.dwl`/`.dwl2` okuma-yazma — DOM'suz), `electron/ipc/savesafe.cjs` (`.sv$` otomatik kayıt deposu, ad alanı `savesafe`), `electron/main.cjs` (`save-file` ve kilit kanallarına bağlantı), `src/savesafe.js` (SAVETIME sayacı, kurtarma listesi — saf mantık), `src/ext/savesafe.js` (sistem değişkenleri, komutlar, Çizim Kurtarma Yöneticisi), `src/checkout.js` / `src/ext/checkout.js` (AutoCAD kilidi uyarısı, WHOHAS). Testler: `tests/savesafe.test.js`.

Plan: `docs/arastirma/2026-12-21-urunlesme-plani.md` §3.6, §4.2 ve §8.1 Ü2.8. Amaç AutoCAD kullanıcısının alıştığı kayıt güvenliğini aynı adlarla vermek.

## AutoCAD ile karşılıklar
| AutoCAD | VoltCAD | Not |
|---|---|---|
| `ISAVEBAK` (varsayılan 1) | `ISAVEBAK` (varsayılan 1, kullanıcı tercihi) | 1: kaydetmeden önce diskteki eski sürüm yedeklenir |
| `.bak` | `pano.dwg` → `pano.bak`; `pano.dxf` → `pano.dxf.bak`; `pano.vcad` → `pano.vcad.bak` | DWG'de AutoCAD ile aynı ad. DXF/VCAD'de uzantı korunur ki aynı klasördeki `pano.dwg`'nin yedeği ezilmesin. Yedek uzantısı `.dwg`/`.dxf`/`.vcad` yapılarak açılır |
| `SAVETIME` (dakika, varsayılan 10, 0 kapalı, en çok 600) | aynı | Sayaç kaydedildikten sonraki ilk değişiklikte başlar, her otomatik kayıttan sonra yeniden başlar |
| `.sv$` | `<çizim adı>_<oturum anahtarı>.sv$` | İçerik VoltCAD projesidir (`.vcad`, JSON ya da zip): uzantısı `.vcad` yapılarak da açılabilir (AutoCAD'de `.dwg` yapılır) |
| `SAVEFILEPATH` | `SAVEFILEPATH` (salt okunur) | Masaüstünde `<kullanıcı verisi>/autosave`. Geçici klasör yerine kalıcı klasör seçildi: Windows Disk Temizleme `%TEMP%`'i silebilir |
| `SAVEFILE` | `SAVEFILE` (salt okunur) | Bu belgenin son `.sv$` dosyasının adı |
| `DRAWINGRECOVERY` (`DRM`) | `DRAWINGRECOVERY`, `DRM`, `ÇİZİMKURTARMA`, `CIZIMKURTARMA` | Çizim Kurtarma Yöneticisi |
| `DRAWINGRECOVERYHIDE` | `DRAWINGRECOVERYHIDE`, `ÇİZİMKURTARMAGİZLE` | Yöneticiyi kapatır |
| `.dwl` / `.dwl2` | aynı adlar, aynı yer (`pano.dwg` → `pano.dwl`, `pano.dwl2`) | Aşağıya bakın |
| `WHOHAS` | `WHOHAS`, `KIMDE` | VoltCAD kilidine ek olarak AutoCAD'in `.dwl` sahibini de gösterir |

## Atomik yazma
Masaüstünde her kayıt (`save-file`) şöyle yapılır (`safeWrite`):
1. Veri hedefle aynı klasörde gizli geçici dosyaya (`.<ad>.<pid>.<rastgele>.vctmp`, "yalnız yoksa oluştur") yazılır ve `fsync` edilir.
2. Hedef varsa ve çizimse (`.dwg/.dxf/.vcad`) ve `ISAVEBAK=1` ise eski dosya `.bak`'a kopyalanır; kopya da geçici dosya + yeniden adlandırma ile yerine konur.
3. Geçici dosya hedefin üzerine yeniden adlandırılır (tek adımda: yarım dosya hiç görünmez). Windows'ta virüs tarayıcısı / eşitleme kısa süre tutarsa birkaç kez yeniden denenir.
4. Hedef başka bir programda silinmeye kapalı biçimde açıksa yeniden adlandırma hep reddedilir: o zaman (yedek alındıktan sonra) geçici dosyanın içeriği hedefe kopyalanır. Bu son yol atomik değildir ama `.bak` korunur.
- `.bak` alınamazsa (eski `.bak` salt okunur ya da başka bir programda açık, izin yok) kayıt **yine yapılır** — AutoCAD gibi yedek en iyi çabadır. Çizim atomik yazılır; kullanıcıya "`.bak` yedeği alınamadı … çizim yine de kaydedildi" uyarısı gösterilir.
- Yazım ya da yeniden adlandırma başka bir nedenle (dolu disk, ağ kopması) başarısız olursa eski dosya olduğu gibi kalır, geçici dosya silinir, kullanıcıya hata gösterilir.
- Hedef bir sembolik bağlantıysa gösterdiği dosyaya yazılır; bağlantı korunur. POSIX'te dosya izinleri korunur.
- DXF kaydından sonra yapılan ikinci yazım (DOSYA alanları için) yedeği ezmesin diye `.bak` almaz.
- Tarayıcı (web) sürümü dosyayı indirir; bu kurallar yalnız masaüstündedir.

## SAVETIME ve .sv$ dosyaları
- 15 saniyede bir, açık bütün çizim sekmeleri için denetlenir (her turda en çok biri yazılır; arka planda değişmeyen çizim yeniden yazılmaz). Belge kirliyse ve son değişiklikten (ya da son otomatik kayıttan) bu yana `SAVETIME` dakika geçtiyse `.sv$` yazılır. Belge kaydedilince ya da yeni çizim açılınca o belgenin `.sv$` dosyası silinir.
- Program normal kapanınca (çıkış) bu oturumun `.sv$` dosyaları silinir (AutoCAD gibi). Program çöker, donar ya da elektrik kesilirse dosyalar kalır.
- Tarayıcıdaki **otomatik kurtarma** (`src/tabs/manager.js`, 15 saniyede bir, açılışta "Kurtarılabilir çizim bulundu" sorusu) ayrıca sürer; masaüstünde iki yöntem birlikte çalışır.
- Yanında `<…>.sv$.json` üst bilgisi durur: asıl dosya adı, asıl yol (varsa), zaman, boyut.

## Çizim Kurtarma Yöneticisi
- Açılışta önceki oturumdan kalan ve **daha önce gösterilmemiş** bir `.sv$` varsa kendiliğinden açılır (başka bir pencere, ör. otomatik kurtarma sorusu, açıksa kapanmasını bekler). AutoCAD gibi yalnız çökmeden sonraki ilk açılışta çıkar: gösterilen dosyalar (ad + zaman) bu cihazda tutulur; aynı liste sonraki açılışlarda yeniden açılmaz, yeni bir çökme kalıntısı çıkarsa açılır. `DRAWINGRECOVERY` ile her zaman açılır.
- Her satır: çizim adı, asıl yol, otomatik kayıt zamanı, boyut; **Aç** ve **Sil**.
- **Aç**: dosya `<ad>_kurtarilan.vcad` adıyla açılır, kaydedilmemiş sayılır (kapatırken sorulur); asıl dosyanın üzerine kendiliğinden yazılmaz, Farklı kaydet ile saklanır.
- **Sil**: onay sorulur (geri alınamaz), `.sv$` ve üst bilgisi silinir.

## AutoCAD .dwl / .dwl2 uyumu
- VoltCAD bir DWG/DXF çizimin kilidini aldığında (bkz. `docs/features/checkout.md`) yanına AutoCAD biçiminde `.dwl` (satır satır: kullanıcı, bilgisayar, tarih; CRLF; Windows-1254 kod sayfası) ve `.dwl2` (XML `<whohas>`: `username`, `machinename`, `datetime`) yazar. Kişisel klasör yolu (`localappdatapath`) paylaşılan klasöre yazılmaz, boş bırakılır. `.dwl2`'ye ek olarak `<application>VoltCAD</application>` yazılır: başka bir VoltCAD bu `.dwl`'yi AutoCAD'inki sanmaz; VoltCAD'ler arası çakışmayı `.vclock` anlatır (oturum, kalp atışı, devralma).
- Önce `.vclock` denetlenir; başka bir VoltCAD tutuyorsa onun bilgisi gösterilir. `.dwl`'ye yalnız `.vclock` yoksa ya da bayatsa bakılır.
- Windows'ta `.dwl` çizim açık kaldıkça paylaşımsız açık tutulur: AutoCAD onu silemez ve çizimi "kullanımda" sayar. Kilit bırakılınca (başka dosya, yeni çizim, çıkış) iki dosya silinir.
- AutoCAD'in ölçüsü kullanılır: **silinebilen `.dwl` bayattır** (sahibi çökmüş). VoltCAD `.dwl`'yi geçici bir ada taşıyıp geri alarak dener (sorgu yan etkisizdir). Taşınamıyorsa (paylaşım ihlali) çizim başka bir programda — pratikte AutoCAD'de — açıktır:
  - Açılışta "Dosya kullanımda" sorusu çıkar (kullanıcı, bilgisayar, açılış zamanı `.dwl`/`.dwl2`'den), **Salt okunur aç** varsayılandır.
  - Kaydetmede ana süreç "Dosya kilitli" uyarısıyla **Farklı kaydet…** ister (VoltCAD kilidiyle aynı koruma).
  - **Kilidi devral** sunulmaz (AutoCAD de AutoCAD'de açık çizim için sunmaz); `DOSYAKILIDI` ile zorla devralma da reddedilir. Çizim AutoCAD'de kapatılınca kilit kalkar. Kayıt uyarısı da "önce çizimi AutoCAD'de kapatın" der.
  - `WHOHAS` AutoCAD satırını ayrıca gösterir.
- Bayat `.dwl`/`.dwl2` (AutoCAD çökmüş) VoltCAD açınca önce silinir, sonra yenisi yazılır (Windows'ta gizli ya da salt okunur dosyanın üzerine doğrudan yazılamaz). Yazılamazsa günlüğe yazılır ve kilit yanıtında `dwl:false` döner.

## Güvenlik ve gizlilik
- Ağ erişimi yoktur. `.sv$` yalnız kullanıcı verisi klasörüne yazılır; oluşturucu yalnız oturum anahtarı (`^[a-z0-9]{6,32}$`) ve dosya adı verir, yol ana süreçte türetilir. `read`/`discard` yalnız o klasördeki `.sv$` adlarını kabul eder (`../`, ayırıcı, sürücü harfi reddedilir).
- `.bak` ve `.dwl` yalnız güvenilir (kullanıcının açtığı/kaydettiği) çizim yollarının yanına yazılır; başkasının tuttuğu `.dwl`'ye asla yazılmaz, silinmez.
- `.dwl`/`.dwl2`'de kullanıcı adı ve bilgisayar adı bulunur (AutoCAD'deki gibi); bu bilgi zaten VoltCAD kilidinde (`.vclock`) de vardır.

## Sınırlamalar
- `.dwl` uyumu gerçek AutoCAD ile henüz elle doğrulanmadı: AutoCAD'in VoltCAD'in yazdığı `.dwl`'de "kullanımda" uyarısı göstermesi ve tarih biçimini okuması beklenir ama sürümden sürüme farklı olabilir. AutoCAD açık tuttuğu `.dwl`'yi okumaya izin verir; VoltCAD'in tuttuğu `.dwl` Windows'ta okunamaz, AutoCAD bilgiyi `.dwl2`'den okumazsa kullanıcı adı boş görünebilir.
- macOS/Linux'ta dosya paylaşım kipi yoktur: VoltCAD `.dwl`'yi tutamaz, AutoCAD (ağ paylaşımında) onu bayat sayıp silebilir. Yerel diskte başkasının "tuttuğu" `.dwl` de anlaşılamaz (bayat görünür).
- `.sv$` içeriği DWG değil VoltCAD projesidir: AutoCAD'de açmak için önce VoltCAD'de açıp DXF olarak kaydedin.
- Kurtarma Yöneticisi `.bak` dosyalarını listelemez; `.bak` elle yeniden adlandırılarak açılır.
- `SAVEFILEPATH` değiştirilemez (oluşturucunun rastgele klasöre yazması engellendi).
