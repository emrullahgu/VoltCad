# B-rep modülü (OCCT WASM) çalışma zamanı — `occt-runtime`

Dalga 4A birimi. Kesin katı modelleme (B-rep), STEP ve kesin görünüşler için açık kaynak Open CASCADE Technology (OCCT)
çekirdeğinin WebAssembly derlemesini ([occt-wasm](https://github.com/andymai/occt-wasm)) yükler. Bu birim yalnız altyapıdır:
VSOLID'e B-rep alanı (brep-solid-model), kesin boolean (kernel3d-occt-backend), STEP (step-io) gibi özellikler sonraki
birimlerde bu çalışma zamanını kullanır.

**Bu yazılım Open CASCADE Technology yazılımının olanaklarını kullanır.**

## Kullanıcı için

- Komut: `OCCT` (diğer adlar: `BREPMODUL`, `OCCTKUR`, `OCCTINSTALL`, `BREPRUNTIME`). Menü: **Araçlar → Bakım ve tanılama → B-rep modülü (OCCT): indir, durum, lisanslar…**.
- Modül kuruluma ve web paketine **dahil değildir**. İlk kez gerektiğinde bir onay diyaloğu açılır. Diyalogda şunlar gösterilir:
  - indirme boyutu (≈ 7,1 MB; npm erişilemezse yedek kaynaklarda en çok 21,5 MB; açılınca 21,5 MB),
  - kaynak adresleri,
  - ne gönderildiği: yalnız standart indirme isteği; çizim/proje verisi, çerez ve sayfa adresi gönderilmez,
  - nerede saklanacağı (tarayıcı kalıcı depoya izin vermiyorsa, ör. Firefox gizli penceresinde, "yalnız bu oturum" yazar),
  - lisans,
  - indirmenin gizlilik kapısından geçtiği (kapı ayrıca izin ve önizleme sorar).
- "İndir" denince dosya indirilir, SHA-256 özetiyle doğrulanır ve bu bilgisayarda saklanır. Sonraki açılışlarda ağ gerekmez (çevrimdışı çalışır).
- Onay verilmezse hiçbir ağ isteği yapılmaz; katı işlemleri bugünkü ağ (mesh) çekirdeğiyle sürer.
- Bir `.vcad` açılırken ya da arka planda **kendiliğinden indirme yapılmaz**. İndirme yalnız `OCCT` diyaloğundan ya da bir
  B-rep komutunun açık kullanıcı eyleminden başlar.
- **Dosyadan yükle…**: ağı olmayan (air-gapped) makineler için npm paketi (`occt-wasm-5.27.0.tgz`) ya da `occt-wasm.wasm`
  seçilir. Sabit özetle eşleşirse "doğrulandı" olarak kurulur.
- **Değiştirilmiş modül (LGPL-2.1 §6):** Kullanıcı OCCT'yi kendisi değiştirip yeniden derleyebilir. Talimat
  `occt-wasm.SOURCE.txt` içindedir. Böyle bir ikili, "Değiştirilmiş ya da kendi derlediğim modülü kabul et" kutusu
  işaretlenerek yüklenir. Durumda "değiştirilmiş modül" görünür. Bütünlüğü kurulum anındaki özetle denetlenir.
- **Dene**: modülü yükler, 20×20×20 kutu oluşturup hacmini (8000) ve yükleme süresini gösterir.
- **Kaldır**: indirilen modülü siler. Yeniden gerektiğinde yeniden onay istenir.
- **Lisanslar ve kaynak**: LGPL-2.1 metnini, OCCT istisnasını, MIT/Apache metinlerini ve kaynak/yeniden derleme bilgisini gösterir.
- Tarayıcı ya da bilgisayar modülün gerektirdiği özellikleri desteklemiyorsa modül yüklenmez; bu, onaydan ve indirmeden önce denetlenir,
  ileti gösterilir ve katı işlemleri ağ çekirdeğiyle sürer.

<!-- geliştirici -->
Ortam gerekli WebAssembly özelliklerini (SIMD, kuyruk çağrısı, **eski (legacy) önermeli** WASM istisnaları) desteklemiyorsa
modül yüklenmez; bu denetim onay ve indirmeden **önce** yapılır. Sabit derleme `try`/`delegate` (legacy EH) kullanır: Node 24'te
`--no-experimental-wasm-legacy-eh` ile ikili doğrulanmaz, `--no-experimental-wasm-exnref` ile doğrulanır. Yalnız exnref
destekleyen motor bu yüzden "eksik: WASM istisnaları" alır (`OCCT_WASM.eh = 'legacy'`, `detectWasmFeatures(WA, {eh})`). Bu
durumda Türkçe bir ileti gösterilir ve katı işlemleri ağ çekirdeğiyle sürer. İşçi (Web Worker) çökerse işlemler ana iş
parçacığında devam eder ve bir kez bilgi iletisi çıkar.
<!-- /geliştirici -->

<!-- geliştirici -->

## Dağıtım kararı (K-B2) ve plandan sapmalar

Kullanıcı kararı K-B2 plan satırını geçersiz kılar: OCCT WASM kuruluma ve `public/`'e gömülmez. Sonuçları:

| Plan satırı / kabul ölçütü | Bu birimde |
|---|---|
| `public/wasm/occt/*` WASM | Yalnız JS yapıştırıcısı ve lisans dosyaları `public/wasm/occt/5.27.0/` altındadır (≈ 360 KB). WASM indirilir ve `.gitignore`'dadır. |
| `asarUnpack: ["dist/wasm/occt/**"]` | Eklendi. Yapıştırıcı ve lisans dosyaları paketlenmiş uygulamada `app.asar.unpacked` altında açık durur. "WASM `app.asar.unpacked` altından yüklenir" ölçütü K-B2 ile **geçersizdir**: WASM userData/OPFS önbelleğinden yüklenir. |
| SW önbelleğinden `wasm/occt/**` hariç | Uygulandı: ön-önbellek listesinde yoktur. `wasm/occt/` istekleri kalıcı `voltcad-occt-runtime` önbelleğinden sunulur ve SW sürüm değişiminde silinmez. Böylece web'de de çevrimdışı kullanım sürer. |
| `package.json` bağımlılığı | `occt-wasm` **devDependency** olarak tam sürümle (`5.27.0`) eklendi. Çalışma zamanında `node_modules`'tan bir şey kullanılmaz. Paket, kopyalama aracı ve Node testleri içindir. |
| İmzalı modül | İmza kancası hazırdır: `manifest.js` içinde `OCCT_SIGNATURE` ve `createBrepRuntime({verifySignature})`. Mağaza güven zinciri (store-trust, 4D) gelince bağlanır. Bugün bütünlük yalnız sabit SHA-256 (+ npm sha512) ile sağlanır. |

<!-- geliştirici -->

### Paket doğrulaması (npm, 2026-12-14)

- `occt-wasm@5.27.0`. Plandaki sürüm doğrudur ve en son sürümdür (`time.modified` 2026-12-08).
- Lisans alanı: `(MIT OR Apache-2.0) AND LGPL-2.1-only WITH OCCT-exception-1.0`. GPL-3.0-or-later ile uyumludur: LGPL-2.1 §3
  GPL-2-or-later'a, dolayısıyla GPL-3'e geçişe izin verir.
- Paket içeriği:
  - `dist/occt-wasm.wasm`: 21 517 804 bayt; SHA-256 `b57f8cb0…5dfc1f`.
  - `dist/occt-wasm.js`: Emscripten glue, 114 KB.
  - `dist/index.js`: `OcctKernel` cephesi, 118 KB.
  - lisans dosyaları: `LICENSE_LGPL_21.txt`, `OCCT_LGPL_EXCEPTION.txt`, `LICENSE-MIT`, `LICENSE-APACHE`, `LICENSE_RAPIDJSON.txt`, `SOURCE.txt`.
  - Tarball: 7 075 214 bayt, sha512 `SCLZ4UGf…Mr/RQ==`.
- Dışa aktarımlar:
  - `.`: `OcctKernel`, `OcctError`, `OcctErrorCode` …
  - `./worker`: `OcctWorker`, Comlink ile.
  - `./dist/occt-wasm.js` ve `./dist/occt-wasm.wasm`.
- Bağımlılık `comlink ^4.4.2` (Apache-2.0) kurulur ama kullanılmaz. VoltCAD kendi işçisini (`src/brep/worker.js`) kullanır.
- Paket Vite ile **paketlenmez**. Glue içindeki `new URL("occt-wasm.wasm", import.meta.url)` deseni Vite'ın 21,5 MB'lık
  WASM'ı `dist/`'e kopyalamasına yol açardı. Yapıştırıcı bu yüzden `public/`'ten çalışma zamanında `import()` edilir.
  CSP `script-src 'self'` buna izin verir.

<!-- /geliştirici -->

<!-- geliştirici -->

### Kaynak adresleri

Kaynaklar sırayla denenir. Hepsi sürüme sabit (immutable) adreslerdir.

1. `https://registry.npmjs.org/occt-wasm/-/occt-wasm-5.27.0.tgz`: 7,1 MB, CORS `*`. Önce npm sha512'si denetlenir, sonra tarball içindeki `package/dist/occt-wasm.wasm` çıkarılır.
2. `https://cdn.jsdelivr.net/npm/occt-wasm@5.27.0/dist/occt-wasm.wasm`: ham, 21,5 MB.
3. `https://unpkg.com/occt-wasm@5.27.0/dist/occt-wasm.wasm`: ham, 21,5 MB.

Her durumda WASM'ın SHA-256'sı `OCCT_WASM.sha256` ile denetlenir. Eşleşmeyen içerik kullanılmaz ve sıradaki kaynağa geçilir.
2026-12-14'te üç kaynak da aynı özeti verdi.

<!-- /geliştirici -->

<!-- /geliştirici -->

## Gizlilik (KVKK) ve çıkış kapısı

İndirme varsayılan kapalıdır. İki onay birlikte gerekir: OCCT penceresinde o indirme için verdiğiniz onay ve gizlilik kapısının izni.
- Yalnız dosya isteği gönderilir; çizim, proje verisi, çerez ve sayfa adresi gönderilmez.
- Kapı her istekte önizleme gösterir. Bir kaynak yanıt vermez ve sıradakine geçilirse yeniden sorulur; vazgeçerseniz başka kaynak denenmez.
- Kapı çalışmıyorsa indirme yapılmaz.
- İzinli kaynaklar: `registry.npmjs.org`, `cdn.jsdelivr.net`, `unpkg.com`. Bu adresler kurumunuzda kapalıysa "Dosyadan yükle…" kullanın.
- Masaüstünde ilerleme çubuğu indirme bitince dolar.

<!-- geliştirici -->
- İndirme bir ağ çıkışıdır ve **varsayılan kapalıdır**. İki anahtar birlikte gerekir:
  - kullanıcının o indirme için `OCCT` diyaloğunda verdiği açık onay (yerel kapı yalnız bu indirme süresince ve yalnız
    `OCCT_ORIGINS` kökenlerine açılır, bitince kapanır),
  - çıkış kapısının (egress-gate) izni.
- İstek yalnız `GET`'tir; gövde yoktur. Çerez ve sayfa adresi gönderilmez.
- **egress-gate sözleşmesi** (`src/ext-api.js` "Dalga 4: egress-gate"), `src/brep/egress-link.js`:
  - Açılışta `registerEgressTarget({id: 'occt-runtime', label, purpose, origins, kind: 'download', scope: 'global',
    consent: 'required'})` çağrılır. Dönüş değeri kaydı silen **işlevdir** (`egress.unregister()`).
  - Kapı kuruluysa (`getEgressGate()`), indirme **yalnız** `egressSend({target: 'occt-runtime', url, method: 'GET', summary})`
    ile yapılır. Böylece kapının rıza kaydı, gönderim önizlemesi ve denetim kaydı uygulanır. Masaüstünde istek ana süreçten
    (`electron/ipc/egress.cjs`, `net.request`, 32 MB sınırı: 21,5 MB'a yeter) gider. Yanıt akışsızdır; ilerleme çubuğu
    indirme bitince dolar.
  - egress-gate API'si var ama kapı kurulmamışsa indirme **reddedilir** (`EGRESS_BLOCKED`; kapıyı atlayan doğrudan fetch yok).
  - egress-gate API'si hiç yoksa (birleşmeden önceki `main`) yerel kapı + doğrudan `fetch` (`credentials: 'omit'`,
    `referrerPolicy: 'no-referrer'`).
  - Kapı hataları: `NO_CONSENT` / `CANCELLED` → `NO_CONSENT` (kullanıcı vazgeçti; sıradaki kaynak **denenmez**, yeniden
    sorulmaz); `NET` → `OFFLINE`; `CSP` / `ORIGIN` / diğerleri → `EGRESS_BLOCKED` (sıradaki kaynak denenir).
  - Kapı her gönderimde önizleme gösterir: bir kaynak başarısız olup sıradakine geçilirse önizleme yeniden sorulur.
- **Web CSP listesi:** bağlantı kurulabilen adresler sabit bir listedir (`src/privacy/egress.js` `CSP_CONNECT`,
  `electron/ipc/egress.cjs` `CSP_CONNECT`, `index.html`). Üç OCCT kökeni bu listededir: `https://registry.npmjs.org`,
  `https://cdn.jsdelivr.net`, `https://unpkg.com`. Listeden çıkarılırlarsa web sürümünde kapı her kaynağı `CSP` ile reddeder ve
  kullanıcı yalnız "Dosyadan yükle…" ile kurabilir (masaüstünde istek ana süreçten gittiği için CSP engellemez; ana süreç
  izin listesi rızadan sonra bu kökenleri içerir). `tests/brep-runtime.test.js` içindeki "egress-gate (birleşik)" testi bunu
  denetler.
<!-- /geliştirici -->

<!-- geliştirici -->

## Önbellek

| Ortam | Depo | Yer |
|---|---|---|
| Masaüstü (Electron) | `desktop` | `userData/occt/occt-wasm-<sürüm>.wasm` + `.json`. Ana süreç: `electron/ipc/occt.cjs`, `desktop.call('occt', …)` köprüsüyle. |
| Tarayıcı | `opfs` | Origin Private File System, `voltcad-occt/` |
| OPFS yoksa | `cache` | Cache Storage `voltcad-occt-runtime`; yapay anahtar `https://voltcad.invalid/occt/…` |
| Depolama kapalı | `memory` | yalnız oturum |

- Depo ilk kullanımda **denenerek** seçilir (`pickStore()` zaman uyumsuzdur, her adayda `keys()` çağrılır). API'nin var olması
  yetmez: Firefox gizli pencerede `navigator.storage.getDirectory` reddeder, masaüstünde `occt` IPC ad alanı kayıtlı
  olmayabilir. Çalışmayan arka uç atlanır (`desktop` → `opfs` → `cache` → `memory`). Onay diyaloğu ve `cacheInfo()`
  gerçekten kullanılan depoyu gösterir.
- Her yüklemede önbellekteki ikilinin SHA-256'sı yeniden denetlenir. Bozuk ya da kurcalanmış kayıt silinir; kullanıcı yeniden onay verirse yeniden indirilir.
- Sürüm yükseltmesinden sonra eski sürüm kayıtları budanır.
- `electron/ipc/occt.cjs` `{ns: 'occt', methods, register(ipcMain, ctx)}` biçimindedir (§2.0 madde 4):
  - `register`, `ctx.handle(yöntem, işlev)` verilmişse onu kullanır; yoksa `occt:<yöntem>` kanallarını kaydeder.
  - Ana süreç SHA-256'yı yeniden hesaplar. Yazım atomiktir; anahtar `occt-wasm-x.y.z` biçimiyle sınırlıdır.
  - Ağ erişimi yoktur.

<!-- /geliştirici -->

## Geliştirici API'si (`src/brep/runtime.js`)

```js
import { getBrepRuntime } from '../brep/runtime.js';
const rt = getBrepRuntime();

// Otomatik yol (dosya açma vb.): ASLA indirme sormaz. Önbellekte yoksa {ok:false} → ağ (mesh) yoluna düş, uyarı yok.
const r = await rt.tryEnsure();
if (r.ok) {
  const vol = await rt.withScope(async (s) => {
    const box = await s.call('makeBox', 20, 20, 20);    // OcctKernel yöntemleri (occt-wasm API'si)
    return s.call('getVolume', box);                    // 8000
  });                                                    // withScope: s.call ile üretilen tanıtıcılar sonunda bırakılır
}

// Kullanıcı eylemi (B-rep komutu): gerekirse onay diyaloğu → indir → doğrula → yükle
await rt.ensure({ interactive: true });
```

- `call(method, ...args)`: `OcctKernel` yöntemini çağırır. İşçide çalışır; işçi yoksa ya da çökerse satır içinde çalışır.
  - Yasak yöntemler: `getRawModule`, `getRawKernel`, `releaseAll`, XCAF belge nesneleri. XCAF nesneleri iletiyle taşınamaz;
    step-io bunlar için `src/brep/host.js` `ops` tablosuna bileşik işlem ekler.
  - Ağ sonuçlarındaki tipli diziler (`tessellate`) kopyasız aktarılır.
- `withScope(fn)`: `fn(s)` çağrılır; **`s.call`** ile üretilen tanıtıcılar kapsam bitince bırakılır. 1000 işlem sonunda
  tanıtıcı sayısı sabit kalır (test).
  - **Eşzamanlılık kuralı:** her kapsam yalnız kendi `s.call` çağrılarının ürettiği tanıtıcıları bırakır. `host.js` her
    çağrıdan önce ve sonra `checkpoint()` alır; çekirdek tek iş parçacıklıdır ve tanıtıcı kimlikleri artandır (bırakılan
    kimlik yeniden kullanılmaz; gerçek WASM ile sınandı). Bu yüzden üst üste binen kapsamlar (ör. arka plan tessellate +
    kullanıcı komutu) ve kapsam dışı `rt.call` çağrıları birbirinin şekillerini silmez.
  - Kapsam içinde `rt.call` ile üretilen tanıtıcı kapsama **ait değildir** ve bırakılmaz. İç içe kapsam için `rt.withScope`.
  - `releaseSince(mark)` işlemi hâlâ vardır ama işaretten sonraki **bütün** tanıtıcıları bırakır; eşzamanlı kullanımda güvensizdir.
- `generation` ve tanıtıcılar: tanıtıcılar çekirdek örneğine özeldir. İşçi çöktüğünde, `terminate()` ya da yeniden yüklemede
  `generation` artar. Yeni çekirdek tanıtıcıları yine 1'den sayar; eski bir sayı **başka bir şekli** gösterebilir. Bu yüzden:
  - işçi çöktüğünde işçide bekleyen `call`, `scopeOpen`, `scopeClose`, `releaseSince` istekleri yeniden çalıştırılmaz,
    `STALE_HANDLE` ile reddedilir. Yalnız `info` ve `checkpoint` satır içi yedekte yeniden çalışır. Sonraki istekler satır
    içi yedekte sürer.
  - `callIn(gen, method, ...args)` ve `s.call` kuşağa bağlıdır: kuşak değiştiyse `STALE_HANDLE`. Kuşaklar arası tanıtıcı
    tutan çağıran (`rt.generation`'ı tanıtıcıyla birlikte saklayıp) bunları kullanmalıdır. Düz `call` kuşak denetlemez.
  - Kalıcı veri BRep/STEP metni olarak saklanır ve `STALE_HANDLE` gelince oradan yeniden kurulur (brep-solid-model).
- `terminate()`: bekleyen istekleri `TERMINATED` ile reddeder. Süren bir `ensure()` da durur: satır içine düşmez, geri düşme
  iletisi çıkmaz, durum `idle` kalır. Sonraki istek modülü önbellekten, onaysız yeniden yükler.
- `status()`: `{state, mode: 'worker'|'inline', loadMs, generation, source, modified}`.
- `cacheInfo()`, `installFromFile(bytes, name, {allowModified})`, `remove()`.
- `on(fn)` olayları:
  - `'state'`
  - `'progress'`: `{source, done, total}`
  - `'fallback'`: `{reason}` (`UNSUPPORTED`, `WORKER_CRASH`, `LOAD_FAILED` …). `NO_CONSENT` için olay yoktur; ağ yolu sessiz sürer.
- Hatalar: `BrepRuntimeError` (`code`: `src/brep/errors.js` `BREP_ERR`).
  - İleti anahtarları Türkçedir ve `N_` ile işaretlidir. Arayüz `describeError(err, t)` ile çevirir.
  - OCCT hataları `code: 'OCCT'` olarak gelir; ayrıntı `occtCode`, `operation` ve `faultyEdges` alanlarındadır.

### Dosyalar

| Dosya | İş |
|---|---|
| `src/brep/manifest.js` | sabit sürüm, kaynaklar, özetler, imza kancası |
| `src/brep/caps.js` | SIMD / tail-call / EH denetimi (`WebAssembly.validate` deneme modülleri) |
| `src/brep/fetcher.js` | akışlı indirme, SRI, SHA-256, gzip, tar |
| `src/brep/store.js` | önbellek arka uçları |
| `src/brep/host.js` | yapıştırıcı yükleme + istek dağıtıcı (işçi ve satır içi ortak) |
| `src/brep/worker.js` | modül işçisi |
| `src/brep/runtime.js` | istemci |
| `src/brep/errors.js` | hata kodları ve iletiler |
| `src/brep/egress-link.js` | çıkış kapısı bağlantısı |
| `src/ext/brepruntime.js` | `OCCT` diyaloğu, onay, ilerleme, bildirimler |
| `electron/ipc/occt.cjs` | Electron userData deposu |
| `tools/occt-kopyala.mjs` | yapıştırıcı + lisans kopyalama ve `--check` |

<!-- geliştirici -->

### Sürüm yükseltme

1. `package.json` devDependencies `occt-wasm` sürümünü değiştirin ve `npm install` çalıştırın.
2. `node tools/occt-kopyala.mjs` çalıştırın. Araç yeni klasörü oluşturur ve özetleri basar.
3. `src/brep/manifest.js` içinde şunları güncelleyin: `OCCT_VERSION`, `OCCT_WASM`, `OCCT_GLUE_FILES`, `OCCT_SOURCES`
   (tarball boyutu ve `integrity`: `npm view occt-wasm@x dist.integrity`).
4. Eski `public/wasm/occt/<eski>/` klasörünü silin.
5. `node tools/occt-kopyala.mjs --check` ve `node --test tests/brep-runtime.test.js` çalıştırın.

<!-- /geliştirici -->

## Testler

`tests/brep-runtime.test.js`:

- Manifest ve paketleme sınamaları:
  - yapıştırıcı özetleri,
  - LGPL/OCCT istisnası/SOURCE dosyaları,
  - WASM'ın `public/` ve git dışında olduğu,
  - `asarUnpack`,
  - kilit dosyasındaki bütünlüğün indirme kaynağıyla aynı olduğu.
- SW ön-önbellek listesinde `wasm/occt` olmadığı.
- Yetenek denetimi ve eksik özellikte `UNSUPPORTED`, Türkçe ileti, ağ yoluna düşme olayı.
- İndirme:
  - SRI,
  - tar/gzip,
  - kaynak sırası,
  - kurcalanmış içerik,
  - çevrimdışı durum,
  - boyut sınırı,
  - çerez/adres gönderilmemesi.
- **Onay yokken ve onay reddedilince hiç `fetch` çağrılmaması** (KVKK).
- Çıkış kapısı: egress-gate `src/ext-api.js` sözleşmesinin birebir kopyasıyla (kaydı silen işlev, `egressSend`,
  `getEgressGate`); kapı kuruluyken doğrudan `fetch` hiç çağrılmaz; kapı API'si var ama kapı yoksa kapalı başarısız; rıza /
  önizleme reddinde ikinci kaynak denenmez; CSP engelinde sıradaki kaynak; denetim kaydı. egress-gate birleşmişse
  (`src/privacy/egress.js` varsa) gerçek `createEgressGate` ile indirme ve CSP'de OCCT kökenleri.
- Yalnız exnref destekleyen motorun onaydan önce elenmesi (legacy EH).
- Eşzamanlı kapsamlar (satır içi ve işçi; iç içe; kapsam dışı çağrı), kuşak değişiminde `STALE_HANDLE`,
  yükleme sırasında `terminate()`.
- Depo seçiminde çalışmayan arka ucun atlanması.
- Onayla indirme, önbellek ve ikinci açılışta ağsız yükleme; bozuk önbellek.
- İşçi kipi:
  - çökmede satır içi yedek,
  - işçi başlatılamazsa satır içi,
  - `terminate` sonrası yeni istek,
  - zaman aşımı.
- Dosyadan kurma ve değiştirilmiş modül (LGPL §6).
- Electron deposu.
- **Gerçek WASM** (ikili bulunursa: `node_modules/occt-wasm` ya da `VOLTCAD_OCCT_WASM=<yol>`):
  - kutu hacmi 8000,
  - STEP gidiş-dönüşünde hacim 1e-9 göreli içinde,
  - 1000 işlemde tanıtıcı sayısı sabit,
  - eşzamanlı iki kapsam (A kapanınca B'nin şekli yaşar), bırakılan kimliğin yeniden kullanılmadığı,
    `terminate` sonrası eski kuşak tanıtıcısının `STALE_HANDLE` aldığı,
  - yükleme süresi `t.diagnostic` ile raporlanır (Windows x64, Node 24: ≈ 140 ms).

## Doğrulanmamış

- macOS ve Linux'ta çalıştırılmadı; Safari / iOS'ta gerekli tarayıcı özelliklerinin desteklendiği doğrulanmadı.
- Gerçek ağdan indirme otomatik sınamalarda denenmez.
- Masaüstünde indirme 120 saniyede tamamlanmazsa kesilir: yavaş bağlantıda 21,5 MB'lık yedek kaynak bu sürede inmeyebilir.

<!-- geliştirici -->
- macOS ve Linux'ta çalıştırma.
- Gerçek ağdan indirme. Testlerde ağ sahtedir; kaynak adresleri ve özetler 2026-12-14'te `curl` ile ayrıca denetlendi.
- Elle denendi (2026-12-14, Windows): `vite preview` (Chromium) ve paketlenmemiş Electron 45 (`app://`, ayrı `--user-data-dir`).
  Denenen akış:
  - `OCCT` diyaloğu,
  - onay reddinde hiç dış istek olmaması,
  - "Dosyadan yükle" ile npm tarball'ından kurulum ve doğrulama,
  - OPFS deposu,
  - modül işçisinde yükleme (≈ 145–150 ms) ve kutu hacmi 8000,
  - yeniden açılışta onaysız ve ağsız yükleme.
- Bu ortamda service worker kaydı yapılamadı. SW'nin `wasm/occt/` önbelleği yalnız birim testiyle sınandı.
- Safari/iOS'ta WASM istisnaları ve kuyruk çağrısı desteği.
- egress-gate ile birleşik çalışma: sözleşme `w4a/egress-gate` dalındaki `src/ext-api.js`'ten alındı ve testte birebir
  kopyalandı; birleşik dalda uygulama içinde (gerçek rıza/önizleme diyalogları, Electron `net.request`, izin listesi
  eşitlemesi) denenmedi.
- egress-gate ana süreç zaman aşımı 120 sn: yavaş bağlantıda 21,5 MB'lık yedek kaynak bu sürede inmeyebilir.
- `electron/ipc` yükleyicisinin `register(ipcMain, ctx)` sözleşmesi.
- Paketlenmiş uygulamada `app://` şemasının `app.asar.unpacked` altındaki yapıştırıcıyı sunması.
<!-- /geliştirici -->
