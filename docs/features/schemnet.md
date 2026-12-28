# Şema ağı: pin düzeyi potansiyel, klemens / fiş, kablo damarları, tel numaralama (Dalga 2c-11)

<!-- geliştirici -->Kaynak: `docs/arastirma/2026-11-30-simaris-eplan-entegrasyonu.md` §3.1 (E5 potansiyel, E6 tel numaralama, E7 klemens,
E8 kablo), §4.3 (Katman 2) ve §4.4 (klemens ve kablo modeli), §5.2 satır 2c-11.<!-- /geliştirici -->

| Modül | İçerik |
|---|---|
| `src/schemnet.js` | Bağlantı noktaları, sinyal ve potansiyel (birleşim-bul), potansiyel adı / türü, ağ bulguları |
| `src/terminals.js` | Klemens dizileri, köprüler, seviyeler, fişler, klemens planı satırları, numaralama |
| `src/cables.js` | Kablo tanımı, tip ayrıştırma, HD 308 damar renkleri, otomatik damar ataması, kablo listesi / damar planı |
| `src/wirenum.js` | Tel numarası şemaları, etiket yerleşimi, yeniden numaralama, tel listesi |
| `src/schemrules.js` | Tüm bulgular tek kural paketinde (`schemnet`), rapor satırları |
| `src/ext/schemnet.js` | Komutlar, diyaloglar, .vcad / DXF kalıcılığı, rapor kaynakları, MESAJLAR bağlantısı |

<!-- geliştirici -->Tümü saf mantıktır (DOM yok); testler `tests/schemnet*.test.js`, örnek şema `tests/schemnet-fixture.js` (kurgusal,
jenerik).<!-- /geliştirici -->

## Komutlar

| Komut (AutoCAD tarzı / Türkçe) | İş |
|---|---|
| `POTENTIAL`, `POTANSIYEL`, `POT` | Potansiyel listesi (ad, tür, sinyal / uç / tel sayısı, kısa devre), ayarlar (tel katmanları, tolerans, kontak aktarımı, potansiyel türleri), seçili telin başına potansiyel tanım noktası, denetim |
| `TERMINALSTRIP`, `KLEMENS`, `KLEMENSDIZI` | Klemens dizisi seçimi ve klemens planı önizlemesi; diziyi konum sırasıyla numarala (tümü / yalnız boşlar, başlangıç); seçili klemenslere DT, seviye, köprü, tür, fiş (erkek / dişi), pin sayısı |
| `CABLE`, `KABLO` | Kablo listesi; seçili telleri yeni (DT, tip, katalog, uzunluk, elle damar listesi, ekran) ya da mevcut kabloya ata — damarlar otomatik; atamayı kaldır |
| `WIRENUM`, `TELNUM`, `TELNO` | Tel numaralama: şema, biçim, başlangıç, mevcutları koru, etiket yerleşimi (her tel / sinyal başına / yok), yazı yüksekliği, yalnız seçili teller |
| `WIREPROP`, `TELOZELLIK` | Seçili tellerin rengi (IEC 60757 kodu) ve kesiti |
| `SCHEMCHECK` | Kural denetimi → MESAJLAR ("schemnet" paketi süzülü) |
| `SEMADENETIM` | Şema denetimi penceresi: şema bağlantı + ERC bulguları, ERC uç tipi matrisi, uç tipleri (`docs/features/eplanrules.md`) |

Her komut tek geri alma adımıdır; model ve paftalar birlikte değişiyorsa öteki alanların adımları öncü adıma bağlıdır
(`src/multicommit.js`). Ayar değişiklikleri de aynı adımda geri alınır.

## Model

### Düğümler ve bağlantı noktaları

- <!-- geliştirici -->**İşlev uçları:** `src/devices.js` işlevleri (bobin, kontak, buton, lamba, motor, klemens, kesinti noktası, PE) ve
  `src/symbols.js` `SCHEM_SYMBOLS` uç meta verisi (`pins: [{n, x, y, dir}]`).<!-- /geliştirici --> Uç dünya konumu ekleme dönüşümüyle bulunur.
  Uç adı: BN özniteliğindeki sıra (yoksa sembol varsayılanı, ör. A1/A2); klemenste sembol uç adı (1 üst, 2 alt), başvuru
  metni `-X1:<klemens no>`.
- **Teller:** tel katmanlarındaki `LINE` / `LWPOLYLINE` / `POLYLINE` (varsayılan katmanlar `E-KUMANDA`, `E-TEL`, `E-TEL-*`,
  `VC-TEL`, `VC-TEL-*`; `*` joker) ya da tel verisi (TELOZELLIK) taşıyan nesneler. Çapraz referans görüntüsü, rapor ve tel no
  nesneleri tel sayılmaz. Yaylı çoklu çizgi parçaları düz parça kabul edilir.
- **Potansiyel tanım noktası:** `POT` öznitelikli `INSERT` (VoltCAD sembolü `VC_POTANSIYEL`; isteğe bağlı `POTTUR`).
- **Bağlantı:** tolerans içinde çakışan iki düğüm birleşir (tel köşesi ↔ uç, tel ucu ↔ tel ucu …). Tel ucu, sembol ucu ya da
  tanım noktası başka bir telin parçası üzerindeyse T bağlantısıdır. **Yalnız kesişen iki tel bağlantı değildir** (IEC
  61082-1 bağlantı gösterimi alışkanlığı: bağlantı, köşe / uç paylaşımıyla çizilmelidir).
- **Tolerans:** ayar (`tol`, çizim birimi) ya da otomatik: alandaki şema sembollerinin ortanca boyunun %5'i (sembol yoksa 0,5).

### Sinyal ve potansiyel

- **Sinyal:** teller ve doğrudan dokunan uçlarla oluşan küme (cihazdan geçmez). Aynı adlı kesinti noktaları (KESINTI
  özniteliği, `src/crossref.js`) telin devamıdır: sinyali de potansiyeli de sayfalar arasında birleştirir.
- **Potansiyel:** sinyaller + cihaz içi aktarım + klemens köprüleri.
  - Aktaran türler: klemens, ana kontak, NO / NC / değişken kontak, butonlar. Bobin, lamba, motor aktarmaz (yüktür).
    "Kontaklar ve butonlar potansiyel aktarır" ayarı kapalıysa yalnız klemensler aktarır.
  - Yıldız / üçgen ve ileri / geri yol vermede kontaklar farklı fazları tek potansiyel yapmaz: kontaklar arasındaki tel
    parçası en yakın fazın potansiyelini alır. Faz ile N / PE / DC arasında yüksüz (yalnız kontaklı) yol, tanımlı iki fazı
    doğrudan bağlayan tek kontak ve telle birleşen fazlar kısa devre bulgusudur.
  - Köprü: aynı klemens dizisinde aynı `KOPRU` değerini taşıyan klemensler (büyük/küçük harf duyarsız).
- **Ad (sürücü önceliği):** potansiyel tanım noktası ve PE sembolü güçlü addır; kesinti noktası adı zayıf addır (güçlü ad
  yoksa kullanılır). Bir potansiyelde iki farklı güçlü ad → kısa devre bulgusu. Sinyal adı kendi tanımından, yoksa
  potansiyelden gelir.
- **Tür:** `POTTUR` özniteliği → ayarlardaki potansiyel listesi (`ad=tür[=renk]`) → addan çıkarım:
  `L1/L2/L3/L → L`, `N → N`, `PE → PE`, `PEN → PEN`, `24V / L+ / +… → DCP`, `0V / M / L- / -… → DCM`, `…VAC → L`, diğerleri `SIG`.

<!-- geliştirici -->Algoritma fikirleri: birleşim-bul ve sürücü önceliği `src/netgraph.js` ile aynıdır (QElectroTech `conductor.cpp`
eşpotansiyel dolaşımı, KiCad `connection_graph.cpp` sürücü önceliği — GPL-2.0-or-later projeler; yalnız fikir, kod
kopyalanmadı).<!-- /geliştirici --> Potansiyel / sinyal ayrımı EPLAN'ın genel kavramıdır<!-- geliştirici --> (araştırma belgesi E5)<!-- /geliştirici -->; veri biçimi alınmadı.

### Klemens ve fiş (`src/terminals.js`)

- Klemens = `VC_KLEMENS` işlevi; dizi = aynı tam tanım (yapı + DT, ör. `=KUM-X1`). Klemens no = BN.
- Öznitelikler: `SEVIYE` (katlı klemens, varsayılan 1), `KOPRU` (köprü grubu), `KTUR` (L / N / PE / SIGORTALI / AYIRMALI;
  boşsa potansiyel türünden), `FIS` (dizi bir fiştir: E/erkek, D/dişi), `PINSAYISI` (fiş pin sayısı).
- İç / dış bağlantı: üst uç (sembol ucu 1) iç, alt uç (2) dıştır; yalnız bir tarafa kablo damarı atanmışsa o taraf dıştır.
- Klemens planı satırı: dizi, no, seviye, tür, köprü, iç bağlantı (aynı sinyaldeki öteki uçlar), dış bağlantı, kablo, damar,
  potansiyel, sayfa, adres.
- Motor / sürücünün kendi uçları ve PLC kart uçları klemens dizisi sayılmaz.
- Numaralama: dizideki klemensler sayfa → sütun → konum sırasıyla; "yalnız boşlar" dolu numaraları atlar.

### Kablo (`src/cables.js`)

- Kablo tanımı = `VC_KABLO` sembolü ya da `KABLOTIP` öznitelikli `INSERT`. Öznitelikler: `DT` (-W1), `KABLOTIP`, `KATALOG`
  (katalog kimliği; <!-- geliştirici -->`src/catalog.js` <!-- /geliştirici -->kablo kaydı tip ve kesit sağlar), `UZUNLUK` (m; metnin tümü okunur, `1,234` gibi iki anlamlı
  ya da geçersiz yazım pencerede reddedilir, çizimde kayıtlıysa listeye katılmaz ve `KBL.UZUNLUK` ile bildirilir), `KAYNAK` / `HEDEF` (elle; boşsa bağlı
  uçlardan), `EKRAN` (1), `DAMARLAR` (elle damar listesi).
- Kablo kimliği `INSERT`'in kalıcı UID'sidir; tel → damar ataması telle saklanır. Hesap kablosuyla bağ (`calcRef`) bu birimde yoktur (bkz. sınırlar).
- Tip ayrıştırma: `5G1,5` (G: yeşil-sarılı), `4x16` (x: yeşil-sarısız; `-J` eki yeşil-sarılı, `-O` eki yeşil-sarısız),
  `2x2x0,5` (çift bükümlü), ekran: tip kodunda `CY` / `CH` / `(St)` / `-C` ya da EKRAN / SHIELD. Bileşik tip
  (`NYY-J 3x2,5 + 2x1,5`, `4x35+1x16`): `+` ile ayrılan grupların damarları toplanır, kesit ilk (ana) grubundur; her grupta
  son `NxS` eşleşmesi alınır (tip kodundaki `N2X2Y` gibi parçalar atlanır).
- Damar renkleri **HD 308 S2** dizileriyle (veri):
  - yeşil-sarılı: 3G → GNYE BU BN · 4G → GNYE BN BK GY · 5G → GNYE BU BN BK GY
  - yeşil-sarısız: 2x → BU BN · 3x → BN BK GY · 4x → BU BN BK GY · 5x → BU BN BK GY BK
  - 5'ten çok damar: numaralı siyah damarlar (1…n) + (varsa) GNYE. Ekran `SH`.
  - Görev: GNYE → PE, BU → N (renk kodlu kablolarda), diğer renkli → L, numaralı → sinyal.
- Otomatik atama: her sinyal bir damar. PE → yeşil-sarı; N → mavi; L1/L2/L3 → sıradaki faz damarları; öteki potansiyeller →
  sıradaki boş damar (yeşil-sarı ve mavi ayrılır, ekran kullanılmaz). Mevcut kabloya eklemede seçili olmayan tellerin dolu
  damarları korunur; aynı sinyalin o kabloda damarı varsa yeni tel de o damarı alır (KABLO diyaloğundan gelen kablo kaydı güncel modelde UID / tam tanım / DT ile yeniden çözülür). Damar
  kalmazsa kullanıcıya bildirilir.
- Kaynak / hedef: atanmış teller yukarıdan aşağı (eşitse soldan sağa) yönlendirilir; baş uçlardaki cihazlar kaynak, son
  uçlardakiler hedeftir (elle `KAYNAK` / `HEDEF` önceliklidir).

### Tel numaralama (`src/wirenum.js`)

Numara birimi **sinyaldir** (bir sinyalin tüm telleri aynı numarayı taşır).

| Şema | Varsayılan biçim | Kural |
|---|---|---|
| Sıralı | `{N}` | Tüm projede sayfa → sütun → yukarıdan aşağı |
| Sayfa / sütun | `{S}.{C}.{N}` | Sayaç her sayfa + sütunda yeniden başlar |
| Potansiyel | `{POT}` (adsız: `{N}`) | Adlı potansiyelin tüm sinyalleri adını alır; `{POT}.{n}` ile alt sayaç (aynı adlı ayrı potansiyellerde ortak) |

Belirteçler: `{N}` sayaç, `{n}` potansiyel içi alt sayaç, `{POT}` potansiyel adı, `{S}` sayfa no, `{C}` sütun, `{R}` satır.
"Mevcutları koru": numarası olan sinyaller (elle verilmiş dahil) korunur, yenilere boş numaralar verilir; kopyalanan devrenin yinelenen numarası yenilenir (özgün tel numarasını korur; klemensin iki yanı ve köprülü klemensler aynı numarayı taşıyabilir). Kablo tanımıyla birlikte kopyalanan teller kopya kabloya bağlanır. "Yalnız seçili":
seçili tellerin sinyalleri yeniden numaralanır, ötekilerin numarası ve etiketi aynen kalır; önizleme yalnız bu sinyalleri gösterir. Fikir: QElectroTech autoNum (biçim belirteçli
sayaçlar); kod kopyalanmadı. Etiket: `VC-TELNO` katmanında `TEXT`, telin en uzun parçasının ortasında (dikey parçada 90°,
telin solunda); yeniden numaralamada güncellenir / silinir. `{N}` içermeyen biçimde (ör. `{S}.{C}`)
numara sayaçla değişmez: çakışma aranmaz, aynı numara birden çok sinyale verilir ve önizlemede uyarı gösterilir. Etiket telini izler: taşıma, uzatma, silme, kopyalama ve bölmede aynı geri alma adımında güncellenir (`src/wirelabels.js`).

Tel listesinde (`wires`) kaynak / hedef, telin ucuna doğrudan değen uçlardır; yön kablo listesi ve damar planıyla aynıdır (yukarıdan aşağı, eşitse soldan sağa; çizim yönüne bağlı değildir); uç başka tele T bağlantısıyla bağlıysa
sinyaldeki öteki uçlar (karşı uçtakiler hariç) `… ` önekiyle yazılır.

## Nerede saklanır

- **Tel verisi** nesnenin kendisinde: `e._wire = {no, color, cs, cable, core}` → .vcad'de nesneyle; DXF'te VOLTCAD XDATA
  alanı `wire` (JSON, doğrulanır). Tel no etiketi `_wno` → XDATA `wno`.
- **Klemens, kablo, potansiyel tanımı:** `ATTRIB` öznitelikleri (DT, BN, KOPRU, SEVIYE, KTUR, FIS, PINSAYISI, KABLOTIP,
  KATALOG, UZUNLUK, KAYNAK, HEDEF, EKRAN, DAMARLAR, POT, POTTUR) → DWG/DXF ile taşınır. Kablo UID'si kalıcı UID XDATA'sıyla.
- **Ayarlar** (`doc.vcSchemnet`: tel katmanları, tolerans, aktarım, potansiyel türleri, son TELNUM seçenekleri): .vcad
  `docExt.schemnet`; varsayılansa yazılmaz. DXF'e yazılmaz (DXF açılınca varsayılanlar).

## Raporlar ve MESAJLAR

Rapor kaynakları<!-- geliştirici --> (`registerReportSource`, `src/reports.js` yer tutucularını gölgeler)<!-- /geliştirici -->:

| Kaynak | Şablon | Satır |
|---|---|---|
| `terminals` | `forms/klemens-plani.vform` | Klemens |
| `cables` | `forms/kablo-listesi.vform` | Kablo (tip, kaynak, hedef, damar `5G1,5 (2/5)`, uzunluk) |
| `cablecores` | `forms/kablo-damar-plani.vform` | Kablo damarı (renk, görev, potansiyel, tel no, uçlar) |
| `wires` | `forms/tel-listesi.vform` | Tel (no, kaynak / hedef uç, potansiyel, renk, kesit, kablo, damar) |

Bu dört şablon, rapor yöneticisinde açıkça seçilmedikçe varsayılan kitaba girmez.

Kural paketi `schemnet`<!-- geliştirici --> (MESAJLAR; bulgu şeması `src/rules.js`, kaynak `schem`)<!-- /geliştirici -->:

| Kod | Şiddet | Anlam |
|---|---|---|
| `SCHEM.ACIKUC` | uyarı (klemens / değişken kontakta bilgi) | İşlev ucu hiçbir yere bağlı değil |
| `SCHEM.TELUCU` | uyarı | Tel ucu boşta |
| `SCHEM.KISADEVRE` | hata | Bir potansiyelde iki farklı güçlü ad (L1 ↔ L2, L1 ↔ PE …) |
| `SCHEM.KOPRULU` | uyarı | Aktarmayan cihazın (bobin, lamba, motor) iki ucu aynı telde |
| `SCHEM.KONTAKKOPRU` | uyarı | Kontak / buton / klemensin iki ucu aynı telde (bölünmemiş tel üzerine bırakılmış; iki taraf tek sinyal olur) |
| `SCHEM.PERENK` | hata | PE potansiyeli yeşil-sarı değil ya da yeşil-sarı tel PE dışında |
| `SCHEM.NRENK` | uyarı | N potansiyelindeki tel mavi değil |
| `SCHEM.AYNIAD` | bilgi | Aynı adlı potansiyel birbirine bağlı olmayan parçalarda (PE / PEN hariç) |
| `SCHEM.UCGEOMETRI` | kontrol edilemedi | Sembolün uç geometrisi bilinmiyor |
| `KLM.KOPRUTEK` | bilgi | Köprü grubunda tek klemens |
| `KLM.KOPRUPOT` | hata | Köprü farklı adlı potansiyelleri birleştiriyor |
| `KLM.FISPIN` | uyarı | Fiş pin numarası 1…PINSAYISI dışında |
| `KLM.SEVIYE` | uyarı | SEVIYE / KTUR geçersiz |
| `KLM.PETUR` | uyarı | KTUR=PE klemens PE potansiyelinde değil; ya da PE potansiyelinde KTUR=L / N / SIGORTALI / AYIRMALI (PEN'de N kabul edilir; genel klemens bildirilmez) |
| `KBL.TIPYOK` | uyarı | Damarlar belirlenemedi |
| `KBL.UZUNLUK` | uyarı | `UZUNLUK` okunamadı ya da iki anlamlı; uzunluk toplama katılmadı |
| `KBL.KABLOYOK` | hata | Tel tanımı olmayan kabloya atanmış |
| `KBL.DAMARYOK` | hata | Kabloda olmayan damar |
| `KBL.DAMARCIFT` | hata | Bir damar birden çok sinyalde |
| `KBL.PERENK` | hata | Yeşil-sarı damar PE dışında ya da PE yeşil-sarı olmayan damarda |
| `KBL.DAMARYETMEZ` | hata | Bağlantı sayısı damar sayısını aşıyor |
| `KBL.BOS` | bilgi | Kabloya bağlantı atanmamış |
| `KBL.DTCIFT` | hata | Aynı kablo DT'si iki kez |
| `TEL.NOCIFT` | uyarı | Aynı tel numarası farklı potansiyellerde |
| `TEL.SINYALNO` | uyarı | Bir sinyalin tellerinde farklı numaralar |
| `TEL.NOYOK` | bilgi | Numaralama kullanılan projede numarasız teller |

Aynı klemens numarası <!-- geliştirici -->`src/crossref.js` <!-- /geliştirici -->`CREF.UCCAKISMA` ile bildirilir (yinelenmez).

## Standart dayanakları (madde numaraları baskıya göre doğrulanmalıdır; metin aktarılmadı)

- **IEC 60445** (iletken tanıtımı), Madde 6.2: yeşil-sarı iki renk birleşimi yalnız koruma iletkeni içindir; nötr / orta
  nokta iletkeni mavidir. PEN için yeşil-sarı + mavi işaret ya da tersi kabul edilir (bu birim PEN'de iki rengi de kabul eder).
- **IEC 60204-1** Madde 13.2.2 (koruma iletkeninin tanıtılması, yeşil-sarı), Madde 13.2.3 (nötr iletkeni, açık mavi).
- **HD 308 S2**: kablo damar renk dizileri (yukarıdaki tablo; yalnız renk sırası veri olarak).
- **IEC 81346-2**: W (kablo), X (klemens / fiş) sınıfları; **IEC 61082-1**: bağlantı ve klemens planı gösterimi;
  **IEC 62491**: kablo ve iletken etiketleme (tel numarası).
- **IEC 60757**: renk kısaltmaları (BK, BN, RD, OG, YE, GN, BU, VT, GY, WH, PK, GD, TQ, SR, GNYE).

## Varsayımlar ve sınırlar

- Uç geometrisi yalnız VoltCAD şema sembollerinde vardır; proje eşlemesiyle tanıtılan kullanıcı bloklarının uçları bilinmez
  (`SCHEM.UCGEOMETRI`). Kara kutu / cihaz bağlantı noktası tanımı (E9) sonraki birimdir.
- Yaylı tel parçaları düz kabul edilir; T bağlantısı yalnız uç düğümleri için aranır (iç köşe başka telin parçası
  üzerindeyse bağlantı sayılmaz, köşe paylaşımı gerekir).
- Kontakların konumu (açık / kapalı) potansiyel aktarımını etkilemez: aktarım topolojiktir (EPLAN mantığı).
- Kablo damar kesiti tipten okunur; IEC 60364-5-52 hesap kablosu bağı ve kablo
  uzunluğunun güzergâhtan hesabı bu birimde yoktur.
- Klemens, fiş ve kablolar malzeme listesindedir (`src/schembom.js`); klemens dizisi uzunluğu, köprü malzemesi ve klemens / kablo grafiği (KLEMENSPLAN çizimi)
  sonraki birimlere bırakıldı; veriler rapor kaynaklarından alınabilir.
- IEC 60204-1 en küçük kesit matrisi<!-- geliştirici --> (araştırma belgesi E13)<!-- /geliştirici --> bu pakete dahil değildir.
- Örnek veriler (`tests/schemnet-fixture.js`) kurgusaldır; hiçbir üretici kütüphanesi, makro ya da biçimi kullanılmadı.
