# Arıza simülasyonu ve seçicilik canlandırması (S10)

Dalga 3C birimi **faultsim**. <!-- geliştirici -->Kaynak: `docs/arastirma/2026-12-02-dalga-3-plani.md` §2.2 "faultsim"; SIMARIS/EPLAN araştırması
§5.3 S10 (ağ çapında seçicilik ve arıza simülasyonu: "kim önce açar").<!-- /geliştirici -->

| Dosya | İçerik |
|---|---|
| `src/net/faultsim.js` | Saf mantık: arıza akımı, besleme yolu, cihaz çözücüsü, açma süreleri, ilk açan, seçicilik, enerjilendirme, zaman çizelgesi, ağ taraması, CSV |
| `src/rules/faultsim.js` | Kural paketi `faultsim`: ARIZA.SECICILIK, ARIZA.ACMAYOK, ARIZA.VERI |
| `src/ext/faultsim.js` | Arayüz: ARIZASIM, ARIZATARA, ARIZAKAPAT; ETKI kaplamasının yeniden kullanımı; canlandırma |
| `tests/faultsim.test.js`, `tests/faultsim-ext.test.js` | Testler (3 kademeli KURGUSAL örnek ağ; sahte ana makineyle arayüz akışı) |

<!-- geliştirici -->Salt okunan mevcut modüller: `src/net/opmodes.js` (`topology`, `feedPath` — enerjilendirme), `src/netgraph.js` (`simulateOpen`,
`impact` — ETKI), `src/net/shortcircuit.js` (`solveMode`), `src/tcc/devices.js` (`tripModel`), `src/tcc/coord.js` (`evaluatePair`),
`src/net/dimension.js` (`deviceOf`), `src/panel.js` (`computeProject`, `mainDevice`). Paylaşılan sıcak dosyalara dokunulmadı;
`src/ext-api.js`'e yeni kanca eklenmedi (mevcut `extData`, `registerExportItem`, `registerInit` kullanılır).<!-- /geliştirici -->

## Komutlar

| Komut | Diğer adlar | İşlev |
|---|---|---|
| `ARIZASIM` | `ARIZASİM`, `FAULTSIM`, `ARIZASIMULASYONU`, `SECICILIKSIM` | Arıza noktası seçilir (pano / devre / yük sembolü / linye güzergâhı ya da etiketine tıklama, ya da `TP-1`, `TP-1/3` yazma; tek seçili nesne varsa doğrudan). Ayarlardaki her arıza durumu için sonuç penceresi açılır ve ilk durumun enerjisiz bölgesi çizimde gösterilir. Seçenekler: `Tara(T)`, `Kapat(K)`. |
| `ARIZATARA` | `FAULTSCAN`, `SECICILIKTARA` | Ağ çapında tarama: her enerjili devre ucu ve bara için simülasyon; seçici olmayan / açanı olmayan noktalar listesi (satıra tıklayınca o noktada ARIZASIM), CSV. |
| `ARIZATARACSV` | `FAULTSCANCSV`, `SECICILIKTARACSV` | Taramayı CSV olarak kaydeder (Hesap › Sonuç listeleri). |
| `ARIZAKAPAT` | `FAULTCLEAR` | Arıza kaplamasını kaldırır; ARIZASIM öncesinde ETKI / SALTERAC ile kurulmuş şalter simülasyonu varsa geri yükler. |

Menü: **Hesap → Koruma ve seçicilik** altında "Arıza simülasyonu / seçicilik canlandırması" ve "Ağ çapında arıza / seçicilik taraması".
Tarama CSV'si tarama penceresindeki **CSV** düğmesiyle, üst çubuktaki **Dışa aktar ▾** listesinden ("Arıza / seçicilik taraması (CSV)…") ya
da `EXPORT` penceresinden alınır.

### Sonuç penceresi

- İşletme modu seçimi (ISLETMEMODU modları; varsayılan etkin mod), Δt (seçicilik zaman payı), elle akım (boşsa kısa devre hesabı),
  arıza durumları (Ik3 maks, Ik3 min, Ik1 maks, Ik1 min — varsayılan Ik3 maks + Ik1 min).
- Durum sekmeleri (✓ seçici, ✗ seçici değil).
- Besleme yolundaki koruma cihazları (kaynaktan arızaya): TCC modeli, cihaz kaynağı, arıza akımındaki tmin / tmax, durum
  (açar (ilk) / açabilir (seçicilik kaybı) / açmaz (geri döner) / açmaz (üretici tablosu: seçici)). TCC çalışmasında cihaz varsa
  her şalter için açılır listeden atanabilir (`otomatik` = pano verisi).
- Zaman çizelgesi, enerjisiz kalan devreler ve kW, seçicilik kaybının ek etkisi, notlar, bulgular.
- Düğmeler: **Canlandır** (olaylar sırayla oynatılır; her açmada çizim kaplaması güncellenir, komut satırına `t = … : olay` yazılır),
  **Çizimde göster**, **CSV**, **Ağı tara**, **Kural denetimine kat** (işaret), **Kaplamayı kaldır**.

## Hesap modeli

Bir düğümde (bara ya da devre ucu) ve bir arıza durumunda:

1. **Arıza akımı** — seçili işletme modunda `solveMode` (IEC 60909-0:2016): Ik3 (7.2), Ik1 (7.5); en büyük akım cmax ve 20 °C
   iletken, en küçük akım cmin ve θe (KISADEVRE ayarları, `doc.sc2`). Devre ucu = devre kablosunun sonu. Tek fazlı devrede Ik3
   durumu atlanır (bulgu üretmez). TT / IT sistemde Ik1 kısa devre çözümünde hesaplanmaz → ARIZA.VERI. Akım elle de verilebilir.
2. **Besleme yolu** — `topology(M, mod)` ağacında kaynaktan düğüme dallar (`feedPath`); her dalın şalterleri sırasıyla:
   giriş (kök pano ana şalteri ya da ek kaynak giriş şalteri) → tali besleme şalteri + tali ana şalter → devre şalteri.
3. **Cihaz kaydı** (şalter kimliği netgraph / ağ modeliyle aynı):
   - kullanıcı ataması `ext.faultsim.devices[şalter]` — `{tccId}` (TCC çalışmasındaki cihaz) ya da açık eğri kaydı (`voltcad.tcc/1`);
   - `M:<pano>`: kullanılan ana şalter In (`computeProject`), tür `mainKind` / `mainCurve` / `mainIi` (`mainDevice`), katalog
     `mainCatalogId` (`tccFromCatalog`);
   - `B:<üst>/→<tali>`: üst panonun sanal besleme satırı (feeder.In ya da tali ana şalter In; `feeder.devKind`, `Ii`, `catalogId`, `tcc`);
   - `B:<pano>/<devre>`: cetvel satırı (`deviceOf`: satır TCC kaydı > katalog > MCB IEC 60898-1 (In ≤ 125 A) > kompakt IEC 60947-2);
   - ek kaynak giriş (`Q:<kaynak>`) ve kuplaj şalterleri yalnız atamayla modellenir (yoksa "cihaz atanmamış").
   Besleme döngüsü varsa döngüdeki panolar dışarıda bırakılarak pano sonuçları yeniden hesaplanır.
4. **Açma süreleri** — `tripModel` ile arıza akımı I'da tmin(I) (en erken, bandın alt sınırı) ve tmax(I) (en geç, bandın üst sınırı);
   açmama = ∞. Modeller ve toleranslar `data/tcc/tolerance-presets.json` (düzenlenebilir proje kabulü): MCB ani açma bölgesi
   IEC 60898-1 8.6.1 (B 3…5, C 5…10, D 10…20·In), kompakt şalter geleneksel akımları IEC 60947-2 7.2.1.2 / Tablo 6, ani açma ±%20.
   Kaynak verisi (S"kQ / trafo) girilmemişse akım yalnız üst sınırdır: açma süresi, seçicilik ve temizlenme "kontrol edilemedi" olur
   (`ARIZA.VERI`). Panoya Ze girilmişse Ik1 min'de BOYUTLANDIR ile aynı kural geçerlidir: ağdan hesaplanan
   döngü ile girilen Ze'nin büyüğü kullanılır, belirgin fark (%5) not edilir. Öbür arıza durumları Ze'yi kullanmaz. IT sistemde Ze ikinci arıza
   döngüsüdür; ilk arızanın akımı ondan bulunmaz.
5. **İlk açan** — tmax(I) en küçük cihaz (eşitlikte arızaya en yakın). Arıza en geç `tc = tmax(ilk açan)` anında temizlenir.
6. **Seçicilik** — başka bir cihaz için `tmin(I) < tc + Δt` ise bantlar örtüşür ve o cihaz da açabilir. Ölçüt TCC seçicilik ölçütüyle
   aynıdır ("alt cihazın en geç açma süresi + Δt < üst cihazın en erken açma süresi"), burada tek bir akımda uygulanır.
   Çift için `evaluatePair(üst, alt, {Ikmax: I, Δt, tablo})` ayrıca değerlendirilir: üretici seçicilik tablosunda (TCC çalışması
   `ext.tcc.table`) çift tam seçiciyse ya da Is ≥ I ise tablo esas alınır ve cihaz açmaz sayılır; çakışma 80 ms altındaysa eğri
   karşılaştırmasının geçerli olmadığı not edilir. Arızaya en yakın modelli cihazın üstündeki bir cihaz açıyorsa seçicilik kaybıdır
   (IEC 60364-5-53:2019 536.4 — eski baskıda 535.1; baskıya göre doğrulanmalı).
7. **Enerjilendirme** — açan şalterler işletme modunun anahtar kümesine "açık" eklenir ve `topology()` yeniden kurulur; modun temel
   durumunda enerjili olup sonra enerjisiz kalan yükler (devreler) ve baralar listelenir. Pano ve devre şalterlerinin anahtarları
   netgraph ile aynı olduğundan liste ETKI (`impact` / `simulateOpen`) ile aynıdır (testle sabitlenir). Seçici değilse "yalnız en
   yakın koruma açsaydı" durumu da hesaplanır: fark, seçicilik kaybının ek etkisidir.
   Tek kaynaklı, gözsüz (radyal) adada `topology()` yeniden kurulmaz: enerjisiz kalanlar mod ağacında açılan dalın alt ağacıdır
   (aynı sonuç; ağ taraması düğüm başına O(alt ağaç)). Paralel / gözlü adada tam enerjilendirme yapılır ve sonuç bağlamda açık
   şalter kümesine göre önbelleklenir.
   **Çok yönlü besleme** — açmalardan sonra arıza noktası hâlâ enerjiliyse (paralel kaynak, kapalı kuplaj, gözlü işletme) yeni
   topolojide kalan besleme yolu bulunur ve o yolun cihazları aynı akımla değerlendirilir; en küçük tmax'lı cihaz açar (`feedTrip`).
   Bu, nokta enerjisiz kalana dek yinelenir. Yolda açan cihaz yoksa arıza **temizlenmez**: `cleared = false`, temizleme süresi
   yok, ARIZA.ACMAYOK bulgusu. Temizlenirse sonuç `feeds > 1` ve seçicilik **belirsiz** (`selective = null`; akımın yollara dağılımı
   hesaplanmaz); ilk yolda seçicilik kaybı bulunduysa ARIZA.SECICILIK korunur. Temizleme süresi en geç açan yolun tmax'ıdır.
8. **Zaman çizelgesi** — `fault` (t = 0), `band` (ilk açanın bandı başlar, tmin), `trip` (eşzamanlı açabilenler tmin'de, ilk açan
   tmax'ta; ek besleme yolunda açan tmax'ta), `clear` (tc), `fed` (arıza temizlenmedi), `reset` (açmayan cihazlar kapalı kalır,
   en erken süreleriyle).

Çizim kaplaması: açan şalterler ETKI'nin "şalteri aç" durumuna (`src/ext/impact.js` `S.open` / `S.sim`) yazılır; enerjisiz kalanlar
kırmızı kesikli, açık şalterin panosu kırmızı halkayla gösterilir. ETKILISTE açık şalterleri gösterir; ETKIKAPAT / ARIZAKAPAT kaldırır.
Kullanıcının önceden kurduğu ETKI şalter simülasyonu (açık şalterler, etki hedefi) ilk arıza kaplamasında saklanır ve ARIZAKAPAT'ta
geri yüklenir; arada ETKI durumu elle değiştirildiyse geri yükleme yapılmaz.
Çizim ve proje verisi değişmez (ayarlar dışında).

## Bulgular (kural paketi `faultsim`)

| Kod | Şiddet | Koşul |
|---|---|---|
| `ARIZA.SECICILIK` | uyarı | Arızaya en yakın korumanın üstündeki bir cihaz da açabiliyor. Ek enerjisiz devre yoksa (aynı dalda seri besleme şalteri + tali ana şalter) **bilgi** düzeyine iner. İleti açan üst cihazları, çift değerlendirmesini (Is) ve ek kesintiyi verir. |
| `ARIZA.ACMAYOK` | hata | Arıza akımında yoldaki hiçbir cihaz kesin açmıyor (tmax = ∞) — IEC 60364-4-41 411.3.2 / IEC 60364-4-43 434 için ayrıntılı denetim BOYUTLANDIR'dadır. |
| `ARIZA.VERI` | denetlenemedi | Arıza akımı hesaplanamadı (sonsuz kaynak, TT/IT'de Ik1, enerjisiz düğüm) ya da yolda modelli cihaz yok / en yakın şalterin verisi yok. |

Bulgu başvuruları: pano (ve devre ucu için devre numarası); anahtar `düğüm|durum`. Paket, çalışma kurulmuşsa (`ext.faultsim` var —
ARIZASIM ilk çalıştırıldığında yazılır) ve "Kural denetimine kat" açıksa ağ taramasını (çizimsiz model, oturum önbellekli) kullanır;
MESAJLAR / KURALDENETIM'de görünür, düzeltme komutu `ARIZASIM`.

## Veri ve kalıcılık

`project.ext.faultsim` (`.vcad` içinde proje verisi; DXF'e yazılmaz):
`{version, cases: ['Ik3max','Ik1min'], dt: 0, rule: true, scanBuses: true, devices: {[şalter]: {tccId} | TCC kaydı}}`.
Normalleştirme bilinmeyen alanları atar; Δt 0…2 s; bilinmeyen durum adları atılır.

## Kabuller ve sınırlar

- CSV çıktısının ileti metinleri belgenin çıktı dilinde yeniden üretilir; şalter ve işletme modu adları ağ modelinden geldiği gibi yazılır.
- **Radyal akım kabulü**: yol üzerindeki her cihazdan arıza akımının tamamı geçer. Paralel kaynak, motor ve evirici katkısında üst
  cihazların gerçek akımı daha küçüktür; bu kabul onları daha hızlı açtırır (seçicilik açısından güvenli taraf). Çok kaynaklı adada not düşülür.
- Gözlü (ring) ya da paralel işletmede ilk yol kaynaktan genişlik öncelikli ağaç yoludur; diğer yollar ancak ilk yolun açmasından
  sonra arıza hâlâ besleniyorsa sırayla değerlendirilir (her yolda arıza akımının tamamı; akım paylaşımı ve açmalar sonrası yeniden
  dağılım hesaplanmaz). Bu durumda seçicilik "belirsiz" raporlanır.
- Cihaz eğrileri parametrik standart modeller ve ön ayar toleranslarıdır; ısıl bölge biçimi üreticiye özgüdür. Akım sınırlayıcı
  kesicilerin dinamik davranışı (80 ms altı) eğrilerde görünmez — üretici seçicilik tablosu girilmelidir. Örnek veriler KURGUSALDIR;
  üretici eğrisi / tablosu kullanıcı tarafından içe aktarılır.
- Toprak arızası koruması (G) ve kaçak akım cihazları (RCD) zaman çizelgesine katılmaz (RCD seçiciliği: KORUMA / `rcdSelectivity`).
- Arıza empedansı sıfır (metalik arıza); ark direnci dikkate alınmaz (ark akımı: ARKPARLAMA).
- Cihaz açtıktan sonraki yeniden dağılım (kalan cihazların akımının değişmesi) modellenmez: tek arıza, tek temizleme.
