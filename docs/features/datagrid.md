# Veri tablosu (VERITABLO) ve XLSX profilleri (Dalga 2e-12)

Çizim ve proje verisini tek, sanal kaydırmalı bir ızgarada gösterir ve düzenletir: nesneler (türe göre özellikleri),
blok öznitelikleri, pano devreleri, katalog kayıtları ve rapor sorgusu sonuçları. Düzenlemeler önce **bekleyen
değişiklik** olarak ızgarada tutulur; "Uygula" hepsini **tek geri alma adımıyla** belgeye / projeye yazar. Aynı veri
XLSX, sekmeli metin (TXT) ve CSV olarak dışa aktarılıp Excel'de düzenlendikten sonra geri alınabilir (AutoCAD
ATTOUT/ATTIN ve EPLAN Excel içe aktarma mantığına benzer; kod ya da biçim kopyalanmadı).

Kaynak: `docs/arastirma/2026-12-01-diger-araclar-entegrasyonu.md` §6.1 ("XLSX gidiş-dönüş (UID sütunu)", "uygulama içi
formüllü ızgara: Dalga 3, 2e-12 ızgarasının üstüne katman") ve §8.1 satır 2e-12; SIMARIS/EPLAN belgesi §3.1 E17
(Excel round-trip, UID sütunu, `applyOps` önizleme).

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/ui/grid.js` | `GridModel` (saf: sütun türleri, doğrulama, sıralama, süzgeç, çoklu seçim, bekleyen düzenlemeler, yerel geri al/yinele, Excel TSV kopyala/yapıştır, aşağı doldur) ve `createGrid` (DOM görünümü: yalnız görünen satırlar çizilir) |
| `src/datagrid.js` | Saf veri kaynakları: `entitySource`, `attributeSource`, `circuitSource`, `catalogSource`, `reportSource`, `tableSource`; uygulama planları `entityOps` (işlem API'si), `circuitPlan` / `applyCircuitPatches`, `catalogPlan` |
| `src/xlsprofile.js` | Profiller, XLSX/TXT/CSV dışa aktarma, `_VoltCAD` üst veri sayfası, başlık eşleme, `diffTable` (içe aktarma farkı) |
| `src/ext/datagrid.js` | Komutlar, pencere, uygulama (tek adım), dosya seçme, proje durumu |
| `src/ext/reports.js` | Tek satır düzeltme: `allSources` işlev bildirimi oldu (modül yüklenirken `setBuiltinForms` onu tanımından önce çağırıyordu; Vite'ta uygulama açılmıyordu) |
| `tests/datagrid.test.js`, `tests/datagrid-xlsx.test.js`, `tests/datagrid-ext.test.js` | Testler |

Paylaşılan sıcak dosyalara (`editor.js`, `main.js`, `document.js`, `ext-api.js` …) dokunulmadı; yeni kanca eklenmedi.
Nesne düzenlemeleri mevcut `getApi().applyOps` üzerinden yapılır.

## Komutlar

| Komut | Diğer adlar | İşlev |
|---|---|---|
| `DATAGRID` | `VERITABLO`, `VTABLO` | Veri tablosu penceresi. Çizimde seçim varsa "Yalnız seçili" işaretli açılır |
| `ATTOUT` | `OZNDISA` | Blok özniteliklerini dışa aktarır (seçim varsa yalnız seçim): XLSX ya da sekmeli metin |
| `ATTIN` | `OZNICE` | Düzenlenmiş tabloyu içe aktarır: özet → "Uygula" (tek adım) ya da "Izgarada incele" |

Menüde: Veri tablosu **Ekle** ve **Araçlar → Sayım ve veri** altında, "Öznitelikleri içe aktar" **Dosya → İçe aktar** altında, "Blok öznitelikleri (XLSX / TXT)" **Dosya → Dışa aktar** altındadır.

## Kaynaklar

| Kaynak | Satır | Sütunlar | Düzenlenebilir | Eşleme (içe aktarma) |
|---|---|---|---|---|
| Nesneler | Seçilen türdeki nesneler (ya da tümü) | UID, tutamaç, tür, katman, renk (ACI 0–256) + tek türde Hızlı Özellikler alanları (`qprops.js qpModel`: yazı metni / yükseklik / açı, çember yarıçap / çap / çevre / alan, çizgi boy / açı, blok açı / ölçek, polyline kapalı / genişlik…) ; karma türde uzunluk / alan (salt okunur) | katman, renk, türe özgü alanlar | UID, yoksa HANDLE |
| Blok öznitelikleri | Özniteliği olan INSERT'ler (listeden seçilen ad aynen, yoksa blok adı kalıbı) | HANDLE, BLOCKNAME, UID, LAYER, her etiket bir sütun (blok tanımındaki ATTDEF sırası, sonra karşılaşma sırası) | katman, öznitelik metinleri | UID, yoksa HANDLE |
| Pano devreleri | Projedeki tüm panoların devreleri (ya da tek pano) | Pano, devre no, açıklama, tür, faz, P, cos φ, η, Ist/In, L, kablo, S, iletken, eğri, In, KAK, IΔn, KAK tipi, yük türü, 6 mA DC algılama, katalog + hesap: Ib, In (seçilen), %e, Iz denetimi (salt okunur, `computeProject`) | devre alanları | PANO + Devre |
| Katalog kayıtları | Proje + kullanıcı + jenerik katalog (tür süzgeci) | Kimlik, katman, tür, açıklama, üretici, parça no, seri, tedarikçi, sipariş no, fiyat, para birimi, birim, poz no, etiketler | proje / kullanıcı kayıtları (jenerik salt okunur) | ID |
| Rapor sorgusu | `.vform` şablonunun `buildReport` satırları (süzgeç / sıralama uygulanmış) | şablon sütunları (tümü sayı olan sütun sayısal) | hayır (dışa aktarılabilir) | — |

Eksik öznitelik hücresi `<>` gösterilir, salt okunurdur; dışa aktarmada `<>` yazılır ve içe aktarmada yok sayılır
(AutoCAD ATTOUT kuralıyla uyumlu). Eksik öznitelik içe aktarmayla **oluşturulmaz** (blok tanımı değiştirilmez).

## Izgara (src/ui/grid.js)

- **Sanal kaydırma:** sabit satır yüksekliği (22 px); yalnız görünen satırlar + 8 satır pay çizilir. Ölçüm (Chromium,
  100 000 satır × 4 sütun): ilk çizim 4 ms, kaydırma karesi ≤ 9 ms, sıralama 32 ms, metin süzgeci 128 ms.
  Node testi: 100 000 satırda sıralama + süzgeç < 5 s ve 10 000 hücrelik yapıştırma < 3 s sınırıyla denetlenir.
- **Sütun türleri:** `text`, `num`, `int`, `bool`, `enum` (seçenek değeri ya da etiketi kabul edilir); `min` / `max`,
  `nullable`, `validate(v, row)`; `readOnly` sabit ya da satıra göre işlev.
- **Sayı girişi:** Türkçe ve İngilizce yazım: `2,5`, `2.5`, `1.234,5`, `1,234.5`, `1 234,5`, `-3e-2`. Gösterim ve kopyalama
  arayüz dilinin ondalığını kullanır (Türkçede virgül, İngilizcede nokta: aynı dildeki Excel yapıştırmayı sayı olarak alır). Kopyalamada tam hassasiyet (12 anlamlı basamak).
- **Mantıksal:** evet/hayır, doğru/yanlış, 1/0, x, TRUE/FALSE (XLSX `t="b"`); evet/hayır bütün arayüz dillerinde okunur.
- **Sıralama:** başlığa tıkla (artan → azalan → kaldır), Shift+tıkla ikincil anahtar. Boşlar her iki yönde sonda; metin
  Türkçe doğal sıra (`Intl.Collator('tr', {numeric: true})`: `Devre 2 < Devre 10`, `ı < i`). Kararlı sıralama.
- **Süzgeç satırı:** `metin` (içerir), `=metin` (eşit), `!metin` (içermez), `>5`, `>=5`, `<5`, `<=5`, `<>5`, `a*b` / `a?b`
  (joker), `(boş)`, `(dolu)` (öbür arayüz dillerindeki karşılıkları da, ör. `(empty)`, `(leer)`); büyük/küçük harf duyarsız (Türkçe). Pencerede ayrıca tüm sütunlarda hızlı arama ve
  "Yalnız değişenler".
- **Seçim:** tıkla, Shift+tıkla / sürükle (aralık), Ctrl+tıkla (ek aralık), satır numarası (satır seçimi), Ctrl+A.
  Durum çubuğu: satır sayısı, seçim boyutu, sayısal hücrelerin Σ / ortalama / en az / en çok, bekleyen değişiklik sayısı.
- **Klavye:** oklar; Shift (aralığı genişlet); Ctrl+ok (tablo kenarı); PgUp/PgDn; Home/End (Ctrl: tablo başı/sonu);
  Tab / Shift+Tab; Enter / F2 düzenle (salt okunur hücrede Enter: nesneyi çizimde göster); yazmaya başlamak hücreyi
  o karakterle düzenler; düzenleyicide Enter (aşağı), Tab (sağa), Esc (vazgeç); Space onay kutusunu değiştirir;
  Del / Backspace temizle; Ctrl+C / Ctrl+X / Ctrl+V; Ctrl+D aşağı doldur; Ctrl+Z / Ctrl+Y (Ctrl+Shift+Z).
  Birden çok aralık seçiliyken Ctrl+X yapılmaz (panoya yalnız son aralık girerdi).
- **Açık hücre:** başka kutuya tıklanınca değer işlenir, odak o kutuda kalır. Değer geçersizse hücre açık kalır; düzeltilene
  dek sıralama yapılmaz, süzgeç bekler. Değer her durumda kendi satırına (satır kimliğiyle) yazılır.
- **Kaynak / tür / profil değişimi:** bekleyen değişiklik varsa ilk seferde uyarılır ve kutu geri alınır; aynı seçim yinelenince
  değişiklikler atılır. **Yalnız seçili** bekleyenleri korur; yalnız gizlenecek satırda değişiklik varsa uyarır. Yalnız seçili
  satırlarla **Uygula** öbür satırların kayıtlı formüllerini silmez. Aynı kaynağa içe aktarma bekleyenlerle birleşir.
- **Formül ve seçim:** "Yalnız seçili" ve tek pano yalnız gösterilen satırları daraltır; `F2` gibi başvurular bütün satırların
  sırasına göredir, gösterilmeyen satır değişmez. Formüller değerlerle aynı geri alma adımında saklanır.
- **Pano devresi:** kesit, kablo adı, iletken ve faz pano penceresindeki gibi birlikte değişir; kablo değişince elle girilen Iz′
  silinir ve iletide yazılır. Ib, %e ve Iz denetimi bekleyen değişikliklere göre hesaplanır (dışa aktarmada da); birbirini
  değiştiren formüller sonuca varmazsa "kontrol edilemedi" yazar.
- **Bağlı alanlar:** çemberde yarıçap, çap, çevre ve alandan son yazılan geçerlidir, öbürleri ona göre görünür.
- **Kilitli katman:** nesneleri salt okunurdur; içe aktarmada farklı değer hata olarak bildirilir.
- **Doğrulama:** geçersiz girdi uygulanmaz; düzenleyici açık kalır, kenarı kırmızı olur, hata durum çubuğunda yazılır.
- **Excel yapıştırma kuralları:** pano metni sekme / CRLF ile bölünür; tırnaklı hücreler (içinde sekme, satır sonu, `""`)
  çözülür, kapanmayan tırnak düz metin sayılır, sondaki satır sonu boş satır üretmez. Tek hücrelik pano tüm seçime
  yayılır; seçim pano boyutunun tam katıysa döşenir; aksi halde etkin hücreden pano boyutunda yapıştırılır (tablo
  kenarında kırpılır). Salt okunur hücreler atlanır, geçersiz değerler uygulanmaz (geçerliler uygulanır). Tek yerel adım.
- **Aşağı doldur (Ctrl+D):** her aralıkta ilk satırın değeri alttakilere kopyalanır; tek satırlık seçimde üstteki satırdan
  (Excel davranışı). Seri artırma yapılmaz.
- **Pano erişimi:** gizli bir `textarea` odakta tutulur; `copy` / `cut` / `paste` olayları kullanılır (izin istemez;
  tarayıcı ve Electron'da aynı). IME / ekran klavyesi girişi de düzenleyiciyi açar.
- **Geri al:** ızgaradaki geri al / yinele yalnız bekleyen düzenlemeleri etkiler. "Uygula" sonrası belgedeki değişiklik
  normal Geri Al (U / Ctrl+Z) ile **tek adımda** döner.

Başka modüller ızgarayı doğrudan kullanabilir:

```js
import { GridModel, createGrid } from '../ui/grid.js';
const model = new GridModel({ columns: [{ key: 'ad', label: 'Ad', type: 'text' }, { key: 'p', label: 'P', type: 'num', min: 0 }], rows });
const grid = createGrid(kapsayici, model, { height: '50vh', onLayout: (genislikler) => {}, onActivate: (row) => {} });
// … model.changes() → [{key, row, fields: {ad: {from, to}}}] ; grid.destroy()
```

## Uygulama (tek geri alma adımı)

| Kaynak | Yol |
|---|---|
| Nesneler, öznitelikler | `entityOps` her nesne için tek `{op: 'mod', uid, entity}` üretir (katman/renk önce, sonra tür alanları sütun sırasıyla; `qprops` `set` işlevleri: ör. blok açısı öznitelikleri de döndürür) → `getApi().applyOps(ops, {label: 'VERITABLO: …', cmd: 'VERITABLO'})`. İşlem API'si atomiktir: tek hata varsa hiçbir şey yazılmaz. Eksik katman aynı adımda oluşur. |
| Pano devreleri | `circuitPlan` alan yamaları (önce / sonra) üretir; aynı panoda yinelenen devre numarası reddedilir. Devre nesneleri **yerinde** değişir (pano sekmesi başvuruları korunur), proje kaydedilir; `modelDoc.commit(label, [], {undo, redo})` kancası geri al/yineleyi sağlar. |
| Katalog | `catalogPlan` kaydı kopyalar, alan yollarını yazar (boş isteğe bağlı alan silinir), `validateRecord` ile doğrular; `CatalogStore.put` (proje katmanı `.vcad`'e, kullanıcı katmanı kütüphaneye yazılır) ve geri al kancası. Jenerik kayıt düzenlenemez. |

## XLSX / TXT / CSV profilleri (src/xlsprofile.js)

Profil: `{schema: 'voltcad.xlsprofile/1', id, name, source, params, columns, sheet, header}`.

- `source`: `attributes` | `entities` | `circuits` | `catalog`; `params`: kaynak parametreleri (blok kalıbı, nesne türü,
  pano, katalog türü); `columns`: dışa aktarılacak sütun anahtarları (`null`: tümü; eşleme sütunları her zaman başta);
  `header`: `xh` (XLSX başlığı: HANDLE, BLOCKNAME, etiket adı, `P [kW]` …) ya da `label`.
- Yerleşik profiller: `oznitelik` (ATTOUT/ATTIN benzeri), `devreler`, `katalog`, `yazilar` (TEXT), `bloklar` (INSERT).
  Proje profilleri pencerede "Profil kaydet" ile `project.ext.datagrid.profiles` altına yazılır (`.vcad` ile taşınır).
- **XLSX:** veri sayfası (başlık kalın, dondurulmuş, süzgeçli; sayı sayı, mantıksal mantıksal, seçenek dilden
  bağımsız değeriyle: `aydinlatma`, `priz`) +
  `_VoltCAD` üst veri sayfası (biçim, profil, kaynak, parametreler JSON, satır sayısı, eşleme, tarih). Yazıcı:
  `src/xlsx.js writeXlsx` (fflate; ek bağımlılık yok).
- **TXT:** sekmeli metin, UTF-8 BOM (ATTOUT biçimi; Excel doğrudan açar). **CSV:** `;` ayraç, ondalık virgül, BOM.
- **İçe aktarma kodlaması:** .txt / .tsv / .csv önce UTF-8 (BOM'lu / BOM'suz) ya da UTF-16 BOM olarak okunur; UTF-8 geçersizse Windows-1254 (Türkçe Excel'in "Metin (Sekmeyle ayrılmış)" / "CSV" kaydı ANSI kod sayfasındadır). Boş hücre, belgede de boş görünen değerle (ör. X/Y ölçeği eşit olmayan bloğun "Ölçek" sütunu) karşılaştırıldığında değişiklik sayılmaz.
- **İçe aktarma (`diffTable`):** başlıklar sırayla sütun anahtarı, XLSX başlığı, etiket, "etiket [birim]" ile eşlenir;
  tür alanlarının başlığı sabit anahtarı da taşır (`Radius [qp:r]`), dosya başka arayüz dilinde de içe aktarılır
  (Türkçe büyük harfe katlanarak). Satır, ilk kullanılabilir eşleme seçeneğiyle bulunur (UID → HANDLE; PANO+Devre; ID).
  HANDLE'a yalnız UID boşsa ya da dosyadaki hiçbir UID çizimde yoksa bakılır; blok adı ya da tür uymuyorsa satır alınmaz.
  Yalnız **değişen ve düzenlenebilir** hücreler bekleyen düzenleme olur. Raporlanır: eşleşen satır, değişecek hücre,
  belgede olmayan satır, tanınmayan sütun, yok sayılan salt okunur fark, hatalı hücre (satır numarasıyla; Excel hata hücresi `#REF!`, `#DIV/0!` da böyledir, çizimdeki değer korunur; kayıtlı sonucu olmayan formül hücresi de hatadır), tabloda
  yinelenen satır (ilki kullanılır), belgede birden çok satıra uyan eşleme değeri (atlanır). Üst veri sayfası varsa kaynak
  türü ve parametreler oradan alınır (seçimden yapılan dışa aktarma aynı alt kümeyle karşılaştırılır).
- Excel'de satır sırası değiştirilebilir, satır silinebilir (silinen satır belgede değişmez — nesne silinmez), sütun
  eklenebilir (yok sayılır).

## Kalıcılık

`project.ext.datagrid` (`.vcad` ve tarayıcı proje kaydı): `last` (son kaynak ve parametreler), `layout[kaynak anahtarı]`
(sütun genişlikleri, sıralama), `profiles` (proje profilleri), `formulas` ve `calc` (hücre formülleri ve hesap
sütunları — Dalga 3 formül katmanı, `docs/features/formula.md`). Düzenlenen veri çizimin / projenin kendisidir: nesne ve
öznitelikler DXF/DWG ile, devreler ve katalog kayıtları `.vcad` ile taşınır. DXF'e ayrıca bir şey yazılmaz.

## Varsayımlar ve sınırlar

- Nesneler UID ile düzenlenir (yüklemede `ensureDocUids` atar); UID'si olmayan satır salt okunurdur.
- Nesne kaynağı etkin alanı (model ya da açık pafta) gösterir; pano devreleri ve katalog proje düzeyindedir.
- Tür alanları ilk nesnenin Hızlı Özellikler alan listesinden gelir; biçimli MTEXT metni salt okunurdur (`qprops` kuralı).
- Eksik öznitelik oluşturulmaz; blok tanımı / ATTDEF değiştirilmez. Nesne ekleme / silme ızgaradan yapılmaz.
- Hücreye `=` ile yazılan formüller ve hesap sütunları XLSX'e formül olarak yazılır. Dışa aktarılmayan sütuna ya da
  bütün sütuna başvuran ve VoltCAD işlevi kullanan formüllerin yalnız değeri yazılır ([formula](formula.md)). XLSX
  okumada formülün son hesaplanan değeri okunur (`readXlsx`).
- Pano devresi değişikliği sonrası pano sekmesi kendiliğinden yeniden çizilmeyebilir (sekme değiştirince güncellenir).
- Sanal kaydırma sabit satır yüksekliği varsayar; çok satırlı metin tek satırda gösterilir (düzenleyicide Alt+Enter satır açar).
- Örnek ve test verileri kurgusaldır; üretici kataloğu / fiyat verisi dağıtılmaz.

## Testler

- `tests/datagrid.test.js`: sayı / mantıksal / seçenek ayrıştırma, TSV ayrıştırma (tırnak, sekme, satır sonu, bozuk tırnak,
  gidiş-dönüş), süzgeç ifadeleri, Türkçe doğal sıra, çok anahtarlı sıralama, seçim ve klavye hareketi, doğrulama,
  yerel geri al / yinele, yapıştırma kuralları (yayma, blok, döşeme, kırpma, salt okunur, hatalı hücre), kopyalama,
  aşağı doldurma, seçim özeti, 100 000 satır.
- `tests/datagrid-xlsx.test.js`: nesne / öznitelik / devre / katalog / rapor kaynakları, `entityOps` + `applyOps` tek adım ve
  geri alma, XLSX gidiş-dönüşü (sıra değişimi, bilinmeyen satır / sütun, `<>`, UID yerine HANDLE eşlemesi), TXT / CSV,
  başlık eşleme, devre XLSX'i (salt okunur fark yok sayılır).
- `tests/datagrid-ext.test.js`: komut kayıtları, `applyChanges` (işlem API'si, devre ve katalog geri al / yinele),
  üst veri sayfasıyla içe aktarma.
