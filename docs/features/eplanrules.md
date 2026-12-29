# Cihaz seçimi (CIHAZSEC), şema kuralları / ERC (SEMADENETIM) ve revizyon yönetimi (REVIZYON)

Dalga 3C, birim **eplanrules** (SIMARIS/EPLAN araştırması §5.3 E12, E13, E14; Dalga 3 planı §2.3).

**Dosyalar:**
- `src/devselect.js`: saf mantık. İşlev gereksinimi, gereksinim türetme (şema cihazı / pano devresi / komut satırı metni), sıralama.
- `src/catalog.js` (genişletme): `functionQuery` seçim süzgeci, `breakingCapacity`, `CatalogStore.select`; kontaktör alanları
  (`Uc_V`, `UcType`, `auxNO`, `auxNC`, `utilCat`). Kayıt şeması dosyası `data/catalog/catalog-record-1.schema.json` (`RECORD_SCHEMA` kopyası) güncellendi.
- `data/catalog/generic/kontaktor-ornek.json`: jenerik / kurgusal kontaktör örnekleri (AC-3 çerçeve büyüklükleri, "tipik değer").
- `src/schemrules.js` (genişletme): ERC uç tipi matrisi, `ercFindings`, `ERC_PACK` kural paketi.
- `src/rules/erc-matrix.json`: varsayılan (düzenlenebilir) uç tipi matrisi.
- `src/revisions.js`: saf mantık. Revizyon kaydı, değişiklik listesi, çizim değişiklik planı (bulut + antet satırı), PDF raporu.
- `src/titleblock.js` (genişletme): revizyon tablosu blokları (`VC_REV_BASLIK`, `VC_REV_SATIR`), satırların canlı alanları.
- `src/ext/eplanrules.js`: komutlar, diyaloglar, `.vcad` kalıcılığı, rapor kaynağı.
- Testler: `tests/eplanrules.test.js` (saf mantık), `tests/eplanrules-ext.test.js` (sahte ana makineyle eklenti).

<!-- geliştirici -->Çekirdek dosyalara (`editor.js`, `main.js`, `document.js`, `ext-api.js` …) dokunulmadı; yeni kanca açılmadı. Kullanılan kancalar:
`registerPack` (kural motoru), `registerNativeHook` (`erc`, `revisions`), `registerXdataField` (`revid`), `registerReportSource`
(`revizyon_degisiklik`), `registerInit`.<!-- /geliştirici -->

## Komutlar

| Komut | Takma adlar | İş |
|---|---|---|
| `DEVSELECT` | `CIHAZSEC`, `CİHAZSEÇ`, `PARTSELECT` | Cihaz seçimi penceresi. Seçili şema işlevinin cihazından (bobin → kontaktör, açtırıcı → koruma) ya da seçilen pano devresinden gereksinim alınır; elle düzenlenir. Sonuç listesi sıralıdır; "Ata" kaydı cihazın ana işlevine (yoksa seçili sembollere) yazar, "Devreye" kaydı pano devresine uygular (KATALOG ile aynı). Tek geri alma adımı. |
| `-DEVSELECT` | `-CIHAZSEC` | Komut satırı: `3p 16a 6ka c`, `kontaktör 3p ib=20 24vdc 1no 1nc`, `kak 4p 40a 30ma tip a` → en uygun 10 kayıt iletide. Eki olmayan gerilim (`400v`) tür kontaktör / röle ise bobin gerilimi Uc, değilse işletme gerilimi Ue sayılır; sayı ile birim arasında boşluk olabilir (`16 A`); Türkçe harfler katlanır (`şalter`). Rakamlar arasındaki virgül ondalıktır (`6,5ka`). Anlaşılmayan değer varsa arama yapılmaz, değer yazılır. |
| `SEMADENETIM` | `ŞEMADENETİM` | Şema denetimi penceresi: kurallar çalışır; şema bağlantı ("schemnet") ve ERC bulgu sayıları, ERC bulguları (tıklayınca nesneye gider), MESAJLAR kısayolları; "ERC matrisi" ve "Uç tipleri" sekmeleri. |
| `ERCMATRIS` | `ERCMATRIX`, `UCTIPI` | Aynı pencere, matris sekmesiyle açılır. |
| `REVISION` | `REVIZYON`, `REVİZYON` | Revizyon tamamla: taban sürüm, indeks, tarih, açıklama, hazırlayan / kontrol / onay, bulut, paftalar, sürüm kaydet, PDF. |
| `REVREPORT` | `REVRAPOR` | Tamamlanmış bir revizyonun değişiklik listesi PDF'i. |

`SCHEMCHECK` eski davranışını korur (yalnız "schemnet" paketi süzülü MESAJLAR). <!-- geliştirici -->`SEMADENETIM` adını `src/ext/schemnet.js` de
kaydeder; eklentiler alfabetik yüklendiği için bu birim başlatmada (`registerInit`) adı geniş pencereye bağlar.<!-- /geliştirici -->

## Cihaz seçimi

### İşlev gereksinimi

`{kind | role, In, Ib, Ik_kA, poles, curve, Ue, Uc, UcType, NO, NC, IdN, rcdType}` — rol: `protect` (MCB/RCBO/MCCB/ACB), `mcb`,
`mccb`, `rcd`, `fuse`, `contactor`, `spd`.

**Süzgeç** (`catalog.js functionQuery`; her denetim `{key, ok, have, want, text}` olarak döner, bilinmeyen kayıt değeri başarısızdır):

| Denetim | Koşul | Dayanak |
|---|---|---|
| Anma akımı | İstenen `In` kaydın In listesinde; `Ib` verilmişse seçilen In ≥ Ib (en küçük uygun değer) | IEC 60364-4-43 Madde 433.1 (Ib ≤ In ≤ Iz; Iz koşulu kablo boyutlandırmasında denetlenir) |
| Kesme kapasitesi | Icap ≥ Ik; Icap = MCB/RCBO için Icn (IEC 60898-1), diğerleri için Icu (IEC 60947-2) | IEC 60364-4-43 Madde 434.5.1 (kesme kapasitesi kurulum yerindeki en büyük beklenen kısa devre akımından küçük olamaz; kaskad / yedek koruma bu birimde değerlendirilmez) |
| Kutup | Tam eşleşme (tek fazlı devrede 1 ya da 2) | Proje kabulü |
| Eğri, Ue, IΔn, KAK tipi | Eşitlik / Ue ≥ istenen | IEC 60898-1, IEC 61008/61009 |
| Bobin | `Uc` kaydın `Uc_V` listesinde; `UcType` eşit (AC/DC bobin her ikisine uyar) | IEC 60947-4-1 (kontaktör), IEC 60947-5-1 (kumanda devresi aygıtları) |
| Yardımcı kontak | NO ve NC sayısı istenenden az olamaz (yalnız yerleşik kontaklar; ek kontak blokları sayılmaz) | Proje kabulü |

Kesme kapasitesi denetimi kısa devre akımını kesmeyen türlerde (kontaktör, klemens, kablo, RCCB, parafudr …) uygulanmaz. Parafudrun
Icu / Icn değeri yoktur; kısa devre dayanımı ayrı bir anma değeridir (IEC 61643-11) ve bu birimde denetlenmez.

**Sıralama** (`devselect.js rankCandidates`; yalnız öneri sırasıdır, mühendislik doğrulaması değildir):

```
puan = 1000 − 100·max(0, In/ref − 1) − 15·max(0, log2(Icap/Ik)) − 10·(kutup fazlası) − 4·(yardımcı kontak fazlası)
       − 0,01·fiyat + katman (+3 proje, +2 kullanıcı) − 1 (tipik / jenerik değer)
ref = Ib (yoksa In)
```

Gereğinden büyük cihaz ve gereğinden yüksek kesme kapasitesi (maliyet) geride kalır. Sonuç boşsa pencere "en sık eleyen" denetimi
gösterir; "Elenenleri göster" ile her kaydın neden elendiği listelenir.

### Gereksinim türetme

- **Şema cihazı**<!-- geliştirici --> (`requirementFromDevice`, `src/devices.js` cihaz modeli)<!-- /geliştirici -->: bobin → kontaktör. Kutup = max(`KONTAKLAR` ana kutup
  kapasitesi, çizilmiş ana kontak sayısı); NO / NC = kapasite ile çizilmiş yardımcı kontakların büyüğü; değişken (CO) kontak hem bir
  NO hem bir NC sayılır. Ana işlevin öznitelikleri: `UC` (bobin gerilimi: `24VDC`, `230 V~`, `110 V AC/DC`), `IN`, `IB`, `IK`.
  Açtırıcı (`VC_KORUMA_TETIK`) → koruma; kutup = ana kontak sayısı.
- **Pano devresi** (`requirementFromCircuit`): `3F` → 3 kutup, tek faz → 1 ya da 2; sabit `In`, eğri; KAK'lı devrede RCBO da
  aday; `Ik` devre başı kısa devre akımı verilirse.

## Şema kuralları: ERC uç tipi matrisi

Her işlev ucunun bir **uç tipi** vardır: giriş (IN), itme-çekme çıkış (OUT), çift yönlü (BIDI), üç durumlu (TRI), pasif (PAS),
besleme girişi (PWRIN), besleme çıkışı (PWROUT), açık kollektör (OC), bağlantısız (NC), belirsiz (UNSPEC). Fikir KiCad ERC pin tipi
matrisinden alındı (GPL-2+; yalnız fikir — kod ve tablo alınmadı, tablo VoltCAD'in kendi proje kabulüdür).

**Ucun tipi** (öncelik): `UCTUR` özniteliği → proje blok eşlemesi → varsayılan blok eşlemesi → işlev türü (`kinds`) → PAS.
`UCTUR` yazımları: `CIKIS` (tüm uçlar) · `A1=GIRIS A2=PASIF` (ada göre; `*` diğerleri) · `OUT-PAS` (sırayla). Türkçe ve İngilizce
adlar kabul edilir. Varsayılan işlev türleri: bobin, kontak, buton, lamba, klemens → PAS; motor → PWRIN; frekans dönüştürücü
L1–L3 → PWRIN, U/V/W → PWROUT. Varsayılan şemalarda (yalnız pasif uçlar) ERC bulgusu çıkmaz.

**Değerlendirme** (`ercFindings`):
1. Sinyal (tel + doğrudan dokunan uçlar; cihaz içinden geçmez — kontak açıkken iki taraf bağlı değildir) başına, farklı işlevlerin
   uç çiftleri matristen değerlendirilir; kod başına tek bulgu. Aynı işlevin uçları değerlendirilmez (o durum `SCHEM.KOPRULU`).
2. Bağlantısız (NC) uç tele ya da başka uca bağlıysa `ERC.BAGSIZUC`.
3. Potansiyel düzeyinde (kontaklar ve klemensler potansiyel aktarır): girişin ya da besleme girişinin potansiyelinde sürücü
   (OUT, BIDI, TRI, PWROUT, OC ucu) ya da potansiyel tanım noktası / PE yoksa `ERC.SURUCUSUZ` (uyarı) / `ERC.BESLEMESIZ` (bilgi).
   Tanım noktası olmayan ama adı bir kesinti noktasından gelen besleme potansiyeli (L1…L3, N, PEN, L+ / L−; SEMAURET bara hatları
   böyle çizilir) başka sayfadan / çizimden beslenmiş sayılır: besleme girişi için `ERC.BESLEMESIZ` üretilmez (sinyal girişi
   denetimi sürer).

| Kod | Varsayılan | Durum |
|---|---|---|
| `ERC.CIKISCIKIS` | hata | İki itme-çekme çıkış aynı hatta |
| `ERC.CIKISBESLEME` | hata | Çıkış besleme çıkışına bağlı |
| `ERC.BESLEMEBESLEME` | hata | İki besleme çıkışı (kaynak) paralel |
| `ERC.BAGSIZUC` | hata | NC işaretli uç bağlı |
| `ERC.ACIKKOLCIKIS`, `ERC.UCDURUMCIKIS` | uyarı | Açık kollektör / üç durumlu uç itme-çekme ya da besleme çıkışıyla |
| `ERC.BELIRSIZ` | uyarı | Belirsiz tipli uç bağlı |
| `ERC.UYUMSUZ` | — | Kodsuz hücrenin projede uyarı / hata yapılması |
| `ERC.SURUCUSUZ` | uyarı | Giriş sürülmüyor |
| `ERC.BESLEMESIZ` | bilgi | Besleme girişi beslenmiyor |

**Matrisin düzenlenmesi:** SEMADENETIM → "ERC matrisi" sekmesinde her hücre `uygun / bilgi / uyarı / hata` seçilir (projeye özel
hücre mavi çerçeveli); blok uç tipi eşlemesi eklenir (ör. `PLC_DO` → `CIKIS`). Değişiklikler tek geri alma adımıdır ve `.vcad` dosyasında saklanır.
`UCTUR` özniteliği ATTRIB olduğundan DWG/DXF ile taşınır. Bulgular MESAJLAR'da "erc" paketindedir (yok sayma, "düzeldi" durumu ve CSV
kural motorunun ortak özellikleridir; `docs/features/rules.md`).

## Revizyon yönetimi

**Akış** (`REVIZYON`):
1. Taban sürüm: bu çizimin adlandırılmış sürümlerinden biri (`SURUM`, `src/versions.js`). Geçerli çizim (A, yeni) taban sürümle
   (B, eski) KARŞILAŞTIR motoruyla (`src/compare.js compareDocs`; pano cetvelleri dahil) karşılaştırılır. Taban seçilmezse yalnız
   antet satırı eklenir.
2. Değişiklik listesi (`changeRows`): nesne farkları (eklendi / silindi / değişti / taşındı / özellik; nesne, katman, konum,
   ayrıntı), katman, blok tanımı ve pano cetveli farkları (pano alanlarının eski → yeni değeriyle). Kayıtta en çok 2000 satır tutulur. Revizyon açıklaması, imzalar ve saklanan satırların ayrıntıları tam olarak kaydedilir. Yeni kayıtlarda varsayılan tarih ISO biçimindedir. Rapor tarihi ve değişiklik türleri belge dilinde gösterilir.
3. Revizyon bulutu (`compare.js revcloudEntities`): değişiklik kümelerinin çevresine, `REVİZYON` katmanına (yoksa kırmızı
   oluşturulur). Bulutlar `_revId` taşır (DXF: VOLTCAD XDATA `revid`).
4. Antet satırı: antetli her pafta (ya da seçilenler) için antetin hemen üstüne başlık satırı (bir kez) ve revizyon satırı
   (yukarı doğru; en yeni en üstte). Satır antetle aynı genişlikte (180 mm, ISO 7200 üst sınırı) ve antetin ölçek / dönüşünü alır.
   Sütunlar: Rev. · Tarih · Açıklama · Hazırlayan · Kontrol.
5. Satır öznitelikleri **canlı alandır** (FIELD, `docs/features/fields.md`): `%<OZEL:Rev3.Tarih>%` gibi özel çizim özelliklerine
   bağlıdır; değerler proje özel özelliklerine (`Rev3.No`, `Rev3.Tarih`, `Rev3.Aciklama`, `Rev3.Hazirlayan`, `Rev3.Kontrol`) yazılır.
   Antetin REV özniteliği `%<OZEL:Revizyon>%` alanına bağlanır (paftanın girdiği en yüksek indeks). Yeni revizyona girmeyen
   paftanın anteti kendi son satırının alanına (`%<OZEL:RevN.No>%`) bağlanır, indeksi değişmez. Özellik `DWGPROPS` (`OZELOZELLIK`) penceresinden
   değiştirilirse satır alan güncellemesiyle (`ALANGUNCELLE`) yenilenir.
6. RAPORLAR revizyon listesine satır eklenir (aynı indeksli elle girilmiş satır varsa eklenmez, geri almada da silinmez); satır eklenen paftaların sayfa revizyon indeksi (`projstruct` sayfa verisi `rev`)
   yeni indeks olur. <!-- geliştirici -->Revizyon kaydı `.vcad` docExt `revisions` içinde saklanır.<!-- /geliştirici -->
7. İsteğe bağlı: tamamlanmış hâl "Rev N" adıyla sürüm olarak kaydedilir ("Onay" doluysa onaylı ve korumalı). Bu ad doluysa yeni ad sorulur;
   eski sürüm değişmez, vazgeçilirse sürümün kaydedilmediği söylenir; değişiklik listesi PDF'i (revizyon
   bilgisi, taban sürüm, özet tablosu, değişiklik listesi, revizyon geçmişi, PDF yer imleri) kaydedilir.

Bulutlar, başlık / revizyon satırları ve antet REV alanı **tek geri alma adımıdır** (`src/multicommit.js`; model ve paftalar);
kayıt listesi, özel özellikler, RAPORLAR listesi ve sayfa indeksleri aynı adımla geri alınır / yinelenir. Revizyonun yeni
oluşturduğu `REVİZYON` katmanı ve `VC_REV_BASLIK` / `VC_REV_SATIR` blok tanımları geri almada (başka nesne kullanmıyorsa)
kaldırılır, yinelemede geri konur.

**Revizyonun kendi nesneleri karşılaştırılmaz** (`compareForRevision`): `REVİZYON` katmanındaki ya da revizyon işareti taşıyan nesneler,
`REVİZYON` katmanı ve `VC_REV_*` blok tanımları değişiklik listesine girmez ve bulut almaz — taban sürüm önceki bir revizyondan
eskiyse önceki bulutlar / antet satırları "eklendi" sayılmaz.

**İndeks:** sonraki indeks son kaydın (yoksa antetteki REV değerinin) devamıdır: `0 → 1`, `A → B`, `Z → AA`, `R09 → R10`. Aynı indeks
ikinci kez tamamlanamaz.

**Rapor kaynağı** `revizyon_degisiklik` (alanlar: rev, date, n, kind, object, layer, xy, detail): RAPORLAR şablonlarında tüm
revizyonların değişiklik listesi.

## Varsayımlar ve sınırlar

- Seçim önerisi yalnız katalogdaki teknik verilere dayanır; seçicilik, kaskad (yedek koruma), I²t ve kablo Iz koordinasyonu ayrı
  modüllerde (TCC / seçicilik, boyutlandırma) denetlenir. Jenerik kayıtlar "tipik değer"dir; üretici verisi kullanıcı kütüphanesine
  aktarılmalıdır (KATALOGAL). Kontaktör örnekleri kurgusaldır.
- Kontaktörde In, seçilen kullanım kategorisindeki (varsayılan AC-3) anma işletme akımı Ie olarak yorumlanır. AC-1 / AC-4
  dönüşümü yapılmaz.
- ERC uç tipleri şema sembollerinde varsayılan olarak pasiftir; anlamlı ERC için PLC / kaynak / sürücü uçlarına `UCTUR` ya da blok
  eşlemesi verilmelidir. ERC iletken kesiti / renk kuralları içermez (renk kuralları `SCHEM.PERENK` / `SCHEM.NRENK`).
- Revizyon karşılaştırması model alanını ve pano cetvellerini kapsar; pafta içerikleri, kısıtlamalar ve gruplar karşılaştırılmaz
  (`docs/features/compare.md`). Revizyon satırlarının konumu antet konumundan hesaplanır; antet taşınırsa satırlar elle taşınmalıdır.
- Taslak filigranı ve sayfa bazında "revizyon işareti" (EPLAN'daki gibi) bu birimde yoktur.
