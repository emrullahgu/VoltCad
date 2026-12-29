# Eylem kaydedici (ACTRECORD) ve merkezî sistem değişkenleri (SETVAR, SYSVARMONITOR)

Kod: `src/sysvars.js` (saf: değişken tablosu, doğrulama, olaylar, liste, izleyici yardımcıları, DXF başlık çiftleri) · `src/actrec.js` (saf: kayıt olayları, ssget benzeri seçim ölçütü, .scr / .lsp / palet makrosu üretimi, makro deposu) · `src/ext/actrec.js` (komutlar, düzenleyici izleme, oynatma sürücüsü, diyaloglar, .vcad / DXF kalıcılığı, işlem günlüğü) · `src/ext/gaptol.js` (SETVAR istemi; listeleme eklendi) · testler `tests/actrec-sysvars.test.js`, `tests/actrec-recorder.test.js`, `tests/actrec-fix.test.js`.

Araştırma belgesi (2026-11-28, bölüm 4, Dalga 2): "Makro kaydedici" ve "Sistem değişkeni kaydı + SETVAR + SYSVARMONITOR" satırları.

## 1. Sistem değişkenleri — tek kaynak

<!-- geliştirici -->Önceden iki ayrı tablo vardı: LISP `(getvar)/(setvar)` içindeki sabit eşleme (`lisp.js`) ve eklentilerin `registerSysvar` kaydı. İkisi `src/sysvars.js` içindeki **`SYSVARS`** tablosunda birleşti:<!-- /geliştirici -->

- <!-- geliştirici -->`ext-api` `registerSysvar / getSysvar / setSysvar` aynen çalışır ve bu tabloya yönlenir; `registry.sysvars === SYSVARS.entries` (eski kodun kullandığı `e.value`, `e.normalize`, `e.readOnly`, `e.init` alanları korunur).<!-- /geliştirici --> İşlem API'sinin `setvar` işlemi (`src/ops.js` `makeVarAdapter`) artık yerleşik değişkenleri de görür.
- `lisp.js` GETVAR / SETVAR önce tabloya bakar; tabloda olmayan adlar eskisi gibi yorumlayıcıya özel geçici tabloda tutulur (`(setvar "BENIMDEG" 42)`).
- LISP'e dönüşte `int` türü BigInt (AutoLISP INT), nokta liste olarak verilir.

### Kayıt biçimi
```
registerSysvar('AD', {type: 'int'|'real'|'string'|'point', init, desc,
                      scope: 'session'|'drawing'|'registry', min, max, values: [...], maxLength,
                      readOnly, normalize(v), onChange(v), get(ctx), set(v, ctx)})
```
- **type / min / max / values** verilirse genel doğrulama yapılır (ondalık virgül kabul edilir: `1,25`); kaydın kendi `normalize`'ı varsa o kullanılır. Tür bildirilmemiş eski kayıtlar değeri olduğu gibi alır (geriye uyum).
- **scope**: `session` (oturum), `drawing` (çizimle saklanır: `.vcad` `docExt.actrec.sysvars`, uygun olanlar DXF başlığında), `registry` (kullanıcı tercihi; tarayıcı deposu `voltcad.sysvars`, tanımda geri yüklenir).
- **get / set**: değeri uygulama nesnesinde duran değişkenler (geçerli katman, ORTHO …). Bağlam `ctx = {doc, editor, app, lastPoint}` — uygulamada LISP ana bilgisayarı (lispHost) bağlanır; testlerde ve LISP'te çağıranın bağlamı kullanılır (iki çizim aynı anda açıksa `USERI1` her çizimin kendi değeridir).
<!-- geliştirici -->
- **Olaylar** (`SYSVARS.on`): `{type: 'change', name, old, value, source}` yalnız değer gerçekten değişince; `source` = `api | lisp | setvar | monitor | reset | load | poll`. Dışarıdan değişen erişimcili değişkenler (ör. F8 ile ORTHOMODE) izleme listesindeyse 1,5 sn'de bir yoklanır (`poll`). Bağlı belge değiştiyse (çizim açma, sekme değiştirme) çizim kapsamlı değerler sessizce yeniden temellenir — başka belgeye geçmek değişiklik sayılmaz, SYSVARMONITOR bildirimi üretmez.
<!-- /geliştirici -->

### Yerleşik değişkenler
`CLAYER, CECOLOR, TEXTSIZE, OSMODE, ORTHOMODE, INSUNITS, LTSCALE, PSLTSCALE, LASTPOINT`, salt okunur `DWGNAME, DWGPREFIX, ACADVER, PRODUCT, CDATE, EXTMIN, EXTMAX, VIEWCTR`, kullanıcı değişkenleri `USERI1–5` (tam sayı, −32767…32767), `USERR1–5` (gerçek), `USERS1–5` (dizi, en çok 460 karakter; oturum kapsamlı — çizimle saklanmaz). Davranış eski LISP tablosuyla aynıdır (OSMODE 16384 biti = kapalı, `(setvar "OSMODE" 0)` → 0 okunur, LTSCALE > 0 …). Bu birimin değişkenleri: `ACTRECORDERSTATE` (salt okunur: 0 boşta, 1 kayıt, 2 oynatma), `VCACTPOINT` (0 mutlak / 1 göreli nokta kaydı), `VCSYSMON` (1: izleyici bildirimi açık).

### Nerede saklanır
- `.vcad`: `docExt.actrec = {sysvars: {USERI1: 7, …}, macros: [...]}` — çizim kapsamlı, sıfırdan farklı kullanıcı değişkenleri ve eklenti kayıtları; yerleşik CLAYER vb. zaten belgenin kendi alanlarında saklanır. Hiçbir değer yoksa alan yazılmaz.
<!-- geliştirici -->
- DXF: `$USERI1…5` (grup 70) ve `$USERR1…5` (grup 40) yazım şablonundaki başlık değişkenlerine yazılır (`registerDxfHeaderHook`). Okumada LibreDWG `$USERR` değerlerini veriyor, `$USERI` değerlerini vermiyor; bu yüzden ayrıştırma işçisi (`parser.worker.js`) DXF metninin HEADER bölümünden `$USERIn` değerlerini ayrıca okur (`dxfUserInts`). DWG'de yalnız LibreDWG'nin verdiği alanlar okunur.
<!-- /geliştirici -->

### İşlem günlüğü
Her değişiklik (kaynak `load` ve `poll` hariç; yoklamayla fark edilen değişiklik SETVAR çalıştırılmadığı için "SETVAR" girdisi olarak yazılmaz) işlem günlüğüne (`src/ext/journal.js`) `kind: 'setvar'` girdisi olarak yazılır: <!-- geliştirici -->`ops: [{op: 'setvar', name, value}]` — İşlem API'siyle yeniden oynatılabilir. Aynı değişiklik bir commit'in setvar işlemi olarak zaten günlükteyse (İşlem API'si, geri alma) yinelenmez.<!-- /geliştirici -->

## 2. SETVAR ve değişken adları
- **SETVAR / SISDEG / SISTEMDEGISKENI** — ad, ardından değer (`<geçerli>` Enter ile korunur). Aralık / tür dışı değer reddedilir, ileti gösterilir.
- **`?`** → `Listelenecek değişken(ler)i girin <*>:`; joker desen (AutoCAD wcmatch alt kümesi: `*  ?  #  @  ~`, virgülle birden çok desen) girilir; Enter = `*`. Desen ad yerine doğrudan da yazılabilir (`SETVAR` → `USER*`). Liste metin penceresinde: ad, değer, tür, kapsam, salt okunur bilgisi ve açıklama.
- Kayıtlı **her değişken adı** komut satırında yazılınca (aynı adlı bir komut yoksa) doğrudan SETVAR istemi açılır (`OSMODE`, `USERI1` …); salt okunurlar değeri gösterir.

## 3. SYSVARMONITOR / SISDEGIZLE
İzleme listesi (varsayılan: OSMODE, ORTHOMODE, LTSCALE, PSLTSCALE, INSUNITS, HPGAPTOL), her satırda **izlenen** ve **güncel** değer; farklı olanlar ⚠ ile işaretlenir.
- **Ekle** (ad, listeden öneri), **×** çıkar, **⇐** güncel değeri izlenen değer yap, **Güncelleri izle**, **Varsayılan liste**.
- **Tümünü sıfırla**: farklılaşan değişkenleri izlenen değerlerine döndürür (salt okunur / geçersizler raporlanır; her değişiklik günlüğe yazılır).
- **Değişince bildir (VCSYSMON)**: izlenen değişken izlenen değerden farklılaşınca bildirim; değerine dönünce bilgi iletisi.
- Liste tarayıcıda saklanır (`voltcad.sysvarmonitor`).
- Dosya ya da örnek açmak, başka sekmeye geçmek değişiklik sayılmaz: çizimle gelen birim ve ölçek için bildirim çıkmaz.

## 4. Eylem kaydedici

| Komut | Takma ad | İş |
|---|---|---|
| ACTRECORD | MAKROKAYDET, EYLEMKAYDET | kayda başla (VCACTPOINT = 1 ise önce taban noktası sorulur) |
| ACTSTOP | MAKRODURDUR | kaydı bitir → ad, açıklama, "araç paletine ekle", "çizimle sakla" |
| ACTPLAY | MAKROOYNAT | makro oynat: ad / `?` (yönetici) / Enter (son oynatılan) |
| ACTMANAGER | MAKROLAR, MAKROYONETICI | liste, betik düzenleme, oynat, .scr / .lsp indir, palete ekle, çoğalt, sil, içe/dışa aktar (.json, .scr) |
| ACTBASEPOINT | MAKROTABAN | kayıt sırasında taban noktası iste; sonraki tıklamalar ona göre göreli |
| ACTUSERINPUT | KULLANICIGIRDISI | sıradaki girdi oynatmada kullanıcıdan istenir (betikte `\`) |
| ACTUSERMESSAGE | MAKROILETI | oynatmada gösterilecek ileti (`(alert …)`) |

Kayıt sürerken ekranın üstünde kırmızı rozet görünür (tıklanınca ACTSTOP). Komut sürerken ACTSTOP / ACTUSERINPUT yazılabilir.

### Ne kaydedilir (olay modeli)
<!-- geliştirici -->Düzenleyicinin `run / input / enter / cancel` yöntemleri ve etkin aracın `onPoint`'i örnek düzeyinde sarılır (`editor.js`'e dokunulmaz; kayıt yokken sarmalayıcı yalnız özgün yöntemi çağırır).<!-- /geliştirici -->
- **Komut**: yazıldığı gibi (`L`, `CIZGI`, `symbol:…`). Tanınmayan komutlar ve kaydedicinin kendi komutları kaydedilmez.
- **Yazılan değer / seçenek**: yazıldığı gibi (`10`, `@5<45`, `K`) — oynatmada aynı yorumlanır. İstisna: nokta isteminde yazılan çıplak sayı düzenleyicide imleç yönünde **doğrudan mesafe girişi** olarak çözülürse (`50` → taban noktasından imleç yönünde 50), kayda çözülen nokta yazılır (`*x,y`, göreli kipte tabana göre); oynatma böylece fare konumundan bağımsızdır. Aracın seçeneği olarak tüketilen sayı (ör. CIRCLE yarıçapı) değer olarak kalır.
- **Tıklanan nokta**: mutlak dünya koordinatı `*x,y[,z]` (en çok 8 ondalık) ya da göreli kipte `(mapcar '+ actbase '(dx dy dz))`; oynatma başında `(setq actbase (getpoint "Taban noktası: "))` ile yeni taban sorulur.
- **Seçim**: ssget benzeri ölçüt (`selectionCriteria`), öncelik sırasıyla: tüm nesneler (`ALL`) → kayıtta oluşturulan son N nesne (`L` / `(vc-sonn N)`) → yalnız bu nesneleri seçen katman ve/veya tür süzgeci (`(ssget "X" '((0 . "LINE") (8 . "E-AYD")))`; katman adındaki wcmatch karakterleri ters tırnakla kaçırılır) → kalıcı UID listesi (`(vc-uidsel "…")`, yalnız aynı çizimde anlamlı). ESNET'te kesişen pencere ve çokgenler köşeleriyle (`C`, `CP`) kaydedilir; oynatmada da uçlar esner. Hiçbiri olmazsa (UID'siz nesneler, 5000'i aşan seçim) seçim oynatmada kullanıcıya bırakılır (`\`) — komuttan önce yapılan seçimde de, komuttan sonra Enter ile onaylanan seçimde de.
- **ZOOM / PAN / REGEN / 3B görünüm**: yorum satırı (`; ZOOM (görünüm — oynatmada atlanır)`), girdileri kaydedilmez (FreeCAD makro kaydedicisinin "arayüz işlemleri yorum olarak" fikri).
- **Esc**: oynatma betiğinde `^C` (yalnız o komutu iptal eder); seçim yapılmadan vazgeçilen komut hiç kaydedilmez.

### Oynatma
Makro, mevcut betik motoruyla (`src/cmdengine.js`, `.scr` sözdizimi) çalıştırılır. <!-- geliştirici -->`registerScriptHook` ile motorun önüne bir kanca girer: oynatma sırasında en üst düzey komutlar **düzenleyiciyle sürülür** (kayıt nasıl yapıldıysa öyle: komut çalıştırılır, sıradaki belirteçler etkin araca nokta / değer / Enter olarak verilir, araç bitince sıradaki komuta geçilir).<!-- /geliştirici --> `(command …)` içindeki iç içe çağrılar ve düzenleyicisiz (başsız) motor yerleşik betik yolunu kullanır. `\` duraklamasında kullanıcı girdisi beklenir (Esc makroyu iptal eder). Makro içinde makro oynatılamaz; kayıt sürerken oynatma yapılamaz.

Her betikte (SCRIPT, `(command)`) motorun tanımadığı düzenleyici komutları (OFFSET, TRIM …) da aynı sürücüyle çalışır; `ACTPLAY <ad>` satırı betikten makro oynatır.

### Saklama ve dışa aktarma
- Makrolar bu cihazda (`voltcad.actrec`) saklanır (en çok 200 makro, makro başına 20 000 olay); "çizimle sakla" işareti o çizime aittir: makro yalnız o çizimin `.vcad` dosyasına ve kurtarma kaydına yazılır, dosya açılınca listeye eklenir.
- **.scr**: oynatma betiği; `^C` satırları Enter'a çevrilir (komut isteminde fazladan Enter son komutu yineleyeceği için ardışık Enter'lar teke iner).
- **.lsp**: `(defun c:AD ( / actbase) (command …) … (princ))`; Esc → `(command)`. Ad ASCII'ye sadeleştirilir (`Kablo Çiz` → `c:KABLO_CIZ`). Betik elle düzenlendiyse .lsp betik belirteçlerinden üretilir.
- **Araç paleti makrosu**: "Makrolar" paletine öğe eklenir (`src/ext/palettes.js` `addMacroItem`): `(vc-actplay-script "…")` (betik gömülü); çok uzun betikte `(vc-actplay "ad")`.
- Yönetici içe aktarma: `.json` (tümünü dışa aktar biçimi) veya `.scr`. Bozuk olaylar / alanlar atlanır, yineleyen adlar `(2)` ekiyle ayrılır.

## 5. Eklenti API'si (ext-api, `// ---- d2x/actrec ----` bloğu)
- `registerScriptHook({pre?, fallback?})` — `pre(raw, eng)`: her komuttan önce (true: işlendi); `fallback(raw, eng)`: motorun ve LISP `c:` komutlarının tanımadığı komutta. Dönüş işlevi kancayı kaldırır.
- `registerDxfHeaderHook((doc) => [['$AD', [[kod, değer]]], …])` — DXF 2004 yazımında şablondaki başlık değişkenlerinin değerini değiştirir.
- LISP: `(vc-sonn N)`, `(vc-uidsel "uid" …)`, `(vc-actplay "ad")`, `(vc-actplay-script "betik")`.

## 6. Varsayımlar ve sınırlar
- Kayıt, gösterilen noktaları, yazılan değerleri ve Enter'ı izler; iletişim kutularının içindeki seçimler (ör. desen seçimi) kaydedilmez — oynatmada diyalog açılır ve kullanıcı seçer.
- Nokta yakalaması (OSNAP) kayıtta çözülmüş nokta olarak saklanır; oynatmada yeniden yakalanmaz.
- Seçim ölçütü kayıt anındaki çizime göre "tam olarak bu nesneler" koşulunu sağlayan en genel süzgeçtir; farklı bir çizimde aynı süzgeç farklı sayıda nesne seçebilir (AutoCAD Action Recorder'daki "seçim sorulsun" seçeneği yerine ACTUSERINPUT kullanılır).
- `USERS1–5` çizimle saklanmaz. Kullanıcı kapsamlı (`registry`) değerler yalnız bu tarayıcı / kullanıcı profili içindir.
- SETVAR joker desenleri `[...]` karakter sınıfını desteklemez.
- Kaydedici yalnız model/pafta düzenleyicisinde çalışır; 3B gezinme, yazdırma diyalogları ve dosya işlemleri kaydedilmez.
