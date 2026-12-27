# Bağlantı grafiği (netgraph) — inceleme düzeltmeleri

<!-- geliştirici -->

Ana belge: [netgraph.md](netgraph.md). Bu sayfa Dalga 2 incelemesinde düzeltilen davranışları özetler.
Kod: `src/netgraph.js`, `src/ext/impact.js` · Testler: `tests/netgraph-fix.test.js`.

## Komutlar
Komut adları değişmedi: `ETKI` / `IMPACT`, `SALTERIAC` / `BREAKEROPEN`, `SALTERKAPAT` / `BREAKERCLOSE`,
`ETKILISTE` / `IMPACTLIST`, `ETKIKAPAT` / `IMPACTCLEAR`, `NETDENETIM` / `NETCHECK`.

## Düzeltmeler

### 1. Buat, sayaç ve adsız pano sembolü bara değil, ek noktasıdır
- **Önce:** `pano` kategorisindeki her INSERT bara ucu sayılıyordu. Bu kategoride `VC_BUAT`, `VC_SAYAC` ve
  `VC_KOMPANZASYON` da var. Buatta eklenen etiketli güzergâh ile devamı ayrı netlere düşüyordu. Bu yüzden aşağıdaki
  yükler devresiz kalıyor, enerjisiz ve sahipsiz raporlanıyordu.
- **Şimdi:** Yalnız `PANO` özniteliği dolu ve buat ya da sayaç olmayan sembol bara ucudur. Bu uçta güzergâhlar
  birleşmez ve sembol netin pano sürücüsü olur.
- Buat, sayaç ve `PANO` özniteliği boş pano sembolü sıradan ek noktasıdır. Güzergâhlar orada köşe / uç kuralıyla birleşir.
- Kompanzasyon panosu `PANO` özniteliği taşıyorsa bara ucu sayılır.

### 2. Öznitelikli sembol başka devrenin güzergâh köşesine bağlanmaz
- **Önce:** Yük sembolü, ekleme noktasında köşesi olan her güzergâha bağlanıyordu.
- **Sorun:** DEVRE komutu (`electrical.js` `routePoints`, dik yönlendirme) L köşesini `[b.x, a.y]` noktasına koyar.
  Aydınlatma ızgarasında bu köşe komşu devrenin spotuna denk gelir. İki devre tek nette birleşiyor, yanlış bir
  "sürücü çakışması" hatası çıkıyor ve net devresiz kalıyordu.
- **Şimdi:** `PANO`+`DEVRE` öznitelikli sembol, farklı devre etiketli güzergâhla birleştirilmez. Bu, güzergâh uçları
  için zaten uygulanan ortak koridor kuralının sembollere uygulanmasıdır.
- Özniteliksiz semboller için kural değişmedi.

### 3. Etiket eşlemesi `circuitOfRoute` ile birebir
- `electrical.js` `circuitOfRoute` yalnız `e.vertices` listesini dolaşır. Sonuç olarak:
  - E-LINYE katmanındaki `LINE` için sonuç `null` olur;
  - kapalı çoklu çizginin kapanış parçası dikkate alınmaz.
- netgraph artık aynı parçaları kullanır. Böylece ETKI / NETDENETIM ile `routeLengths` ve pano eşitlemesi aynı devreyi görür.
- `LINE` güzergâhı bağlantı (birleşim) için kullanılmaya devam eder, yalnız yazıyla etiketlenmez. `_circuit` taşıyan
  `LINE` güzergâhı etiketli sayılır.

### 4. Grafik önbelleği pano projesi ve pafta değişikliklerinde yenilenir
- **Önce:** Önbellek yalnız model belgesinin `change` / `load` olaylarıyla geçersiz oluyordu. Pano düzenleyicisindeki
  değişiklikler (devre ekle / sil, pano adı, üst pano) ve pafta belgesindeki düzenlemeler eski topolojiyle çalışıyordu.
- **Şimdi:**
  - Her grafik isteğinde pano projesinin içerik imzası (`JSON.stringify`) öncekiyle karşılaştırılır.
  - Açılmış her pafta belgesine bir kez abone olunur; `change` / `load` olayında önbellek eskir.
- Proje imzası küçük bir JSON'dur. Maliyeti grafik kurulumunun yanında önemsizdir.

### 5. Seçim isteminde koordinat ve OSNAP geçersiz kılma
- **Önce:** Aracın `onValue` işlevi her zaman `true` döndürüyordu. `1000,0` gibi bir koordinat ya da `MID` gibi bir OSNAP
  geçersiz kılma "bulunamadı" iletisiyle reddediliyordu.
- **Şimdi:** Sıralama şöyledir:
  1. seçenek harfleri (`L`, `B`, `T`, `K`);
  2. pano / devre / besleme adı;
  3. editörün `inputHook` işlevi (OSNAP geçersiz kılma);
  4. `parsePoint` ile koordinat. Koordinat tıklama ile aynı yoldan işlenir (`onPoint`).
- Hiçbiri tutmazsa eski "bulunamadı" iletisi verilir.

## Sınırlar
- Buat / sayaç listesi sabittir: `VC_BUAT`, `VC_SAYAC`. Başka bir ek kutusu bloğu kullanılıyorsa `PANO` özniteliği boş
  bırakılmalıdır.
- Özniteliksiz bir sembol iki farklı devrenin köşesine aynı anda denk gelirse iki devre birleşir ve sürücü çakışması
  raporlanır. Bu gerçek bir belirsizliktir; sembole `PANO` / `DEVRE` yazılmalıdır.
- Proje imzası alan sırasına duyarlıdır. Yalnız sıralama değişse de grafik yeniden kurulur; bu zararsızdır.
