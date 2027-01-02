# Deneysel DWG yazma (R2000 / AC1015)

VoltCAD çizimi **deneysel** olarak AutoCAD R2000 (AC1015) DWG biçiminde kaydedebilir. Varsayılan ve önerilen
değişim biçimi **DXF 2004** olarak kalır: `Ctrl+S` ve "Kaydet" davranışı değişmez<!-- geliştirici -->, `src/dxf2004.js` ve
`package.json` değiştirilmemiştir<!-- /geliştirici -->. DWG yazıcı VoltCAD'in DXF 2004 çıktısını girdi olarak alır; böylece yeni varlık
türlerinin (ölçü, MLEADER, VSOLID…) DXF eşlemesi tek yerde kalır.

> DWG'den açılan çizimler için birincil yol artık **özgün sürümle yerinde kayıttır** (`docs/features/dwg-yerinde.md`,
> komut `DWGSAVEBACK`). Bu sayfadaki R2000 kaydı onun **yedeğidir**: sürüm ya da değişiklik yerinde kaydedilemediğinde
> kullanıcıya nedeni gösterilir ve bu kayıt yolu önerilir.

<!-- geliştirici -->Kaynak: Dalga 3 planı (`docs/arastirma/2026-12-02-dalga-3-plani.md`) "dwgwrite", §2.1 ve risk 1; genel yol haritası
§4 Dalga 3 "DWG yazma (deneysel, r2000)", §5 DWG satırı, §6-4.<!-- /geliştirici -->

## Komutlar ve ayarlar

| Komut | Takma adlar | İşlev |
|---|---|---|
| `DWGOUT` | `DWGKAYDET`, `DWGYAZ`, `SAVEASDWG` | Deneysel uyarıyı gösterir → DXF 2004 üretir → işçide DWG R2000'e çevirir → aynı LibreDWG WASM ile yeniden okuyup karşılaştırır → **öz denetim raporunu** gösterir → kullanıcı onaylarsa `<ad>_r2000.dwg` olarak kaydeder |

- Menü: **Dosya → Dışa aktar → DWG (R2000)…**; üst çubuktaki **Dışa aktar ▾** düğmesinde **DWG (deneysel) olarak kaydet — R2000…**.
- `Ctrl+S` bu kaydı başlatmaz. `Ctrl+Shift+S` (Farklı kaydet) biçim listesindeki **DWG R2000 (deneysel)** seçilirse bu akış başlar.
  Kaydetme biçimleri ve `SAVEFORMAT` / `DWGCTRLS`: [kayit-akisi](kayit-akisi.md).
- "Deneysel" uyarı kutusu hem başlangıç penceresinde hem rapor penceresinde **her seferinde** gösterilir.
- Öz denetim farklar bulursa düğme "Farklara rağmen kaydet" olur; dosya hiç yeniden okunamazsa kayıt düğmesi gösterilmez.
- DWG başka bir klasöre kaydedilirse göreli dış referans, resim ve PDF yolları o klasöre göre yazılır. Açık çizimin kendi yolları değişmez.
- "Raporu kopyala" düğmesi düz metin raporu panoya alır.
- Sistem değişkeni `DWGYAZICI` (kullanıcı kapsamı, varsayılan 0):
  `0` otomatik (çatal LibreDWG WASM varsa o, yoksa yerleşik JS R2000), `1` yalnız yerleşik JS, `2` yalnız çatal WASM.
- Projede (`.vcad`) saklananlar: son DWG kaydının tarihi, yazıcı, sürüm, bayt sayısı, öz denetim sonucu
  ve ilk hata/uyarılar saklanır (çizimle birlikte taşınan izlenebilirlik kaydı).

## Mimari

| Dosya | Görev |
|---|---|
| `src/dwg/bits.js` | DWG bit akışı: B, BB, BS, BL, BD, RC, RS, RL, RD, DD, BT, BE, H, TV, CMC; MC/MS modüler sayılar; CRC-16 |
| `src/dwg/r2000header.js` | Başlık değişkenleri bölümünün R2000 alan sırası (yazma + okuma) |
| `src/dwg/r2000spec.js` | Nesne/varlık alan tanımları — **tek tanımdan** yazma (`Enc`) ve okuma (`Dec`) |
| `src/dwg/dxfscan.js` | DXF metni → tablolar, bloklar, varlıklar (alt varlıklar bağlı), nesneler |
| `src/dwg/r2000.js` | Yerleşik JS R2000 yazıcı: DXF modeli → DWG nesneleri → dosya birleştirme |
| `src/dwg/selfcheck.js` | Kaynak DXF envanteri ↔ yeniden okunan DWG envanteri karşılaştırması, metin rapor |
| `src/dwg/forkprep.js` | Çatal LibreDWG için "LibreDWG uyumlu DXF" ön-işlemesi (sabit tanıtıcı çakışmaları, R2000 dışı nesneler…) |
| `src/dwg/pipeline.js` | Hat: çatal WASM (uyarlayıcı `adaptFork`, `forkWrite`) ya da JS yazıcı → yeniden okuma → karşılaştırma (testler de bunu kullanır) |
| `src/dwgwriter.worker.js` | İşçi: LibreDWG (okuma) + çatal yazma WASM'ını yükler (bir kez derler, her kayıtta temiz örnek), hattı çalıştırır |
| `src/ext/dwgout.js` | Komutlar, menü öğesi, sistem değişkeni, uyarı ve rapor pencereleri |
| `tools/libredwg-web-build/` | Çatal LibreDWG yazma WASM'ının derleme betikleri ve sözleşmesi (GPL-3) |
| `public/wasm/libredwg-write.{mjs,wasm}` | Çatal LibreDWG 0.14 derlemesi — **ayrı, değiştirilebilir** dosya (`libredwg-write.SOURCE.txt`: kaynak commit, yama, sha256) |

### Yazıcı arka uçları

1. **Çatal LibreDWG WASM (birincil).** LibreDWG **0.14** kararlı etiketi (commit `d9468ae9`) + VoltCAD yamaları
   (`tools/libredwg-web-build/patches/0001-voltcad-libredwg-0.14.patch`), Emscripten ile `public/wasm/libredwg-write.wasm`
   (4 519 801 B; gzip ≈ 1,2 MB) + `libredwg-write.mjs` olarak derlenmiştir (`tools/libredwg-web-build/build.sh`).
   C sarmalayıcısı `vc_dxf2dwg(girdi, çıktı, günlük)` LibreDWG `dxf2dwg --as r2000` aracıyla aynı sırayı izler:
   `dxf_read_file` → `header.version = R_2000` → `dwg_write_file`. Uygulamanın okuma için kullandığı
   `@mlightcad/libredwg-web` paketi ve `package.json` değişmez. WASM ana pakete girmez, service worker önbelleğine baştan
   alınmaz; yalnız ilk DWG kaydında işçide indirilir, `WebAssembly.Module` bir kez derlenir ve her dönüşüm **temiz bir
   örnekte** çalışır (LibreDWG DXF okuyucusunun küresel durumu sonraki kayda taşınmaz). Dosya silinirse/yüklenemezse
   (ya da LibreDWG kritik hata verir/çökerse) `DWGYAZICI = 0` iken yerleşik JS yazıcıya geçilir ve raporda not düşülür.
2. **Yerleşik JS R2000 yazıcı (yedek, her zaman var).** Saf JavaScript yazıcı (`src/dwg/r2000.js`). LibreDWG kodu
   kopyalanmamıştır: biçim, ODA "Open Design Specification for .dwg files" v5.4.1 belgesinden yeniden çıkarılmış ve
   `samples/example_2000.dwg` (AutoCAD'in yazdığı bir R2000 dosyası) bit bit çözülerek doğrulanmıştır.

Her iki durumda da çıktı, uygulamanın **okuma için kullandığı aynı LibreDWG WASM** (`@mlightcad/libredwg-web`) ile
yeniden okunur ve kaynak DXF ile karşılaştırılır.

## Çatal LibreDWG yolu

### Ön-işleme (`src/dwg/forkprep.js`, `prepareDxfForDwg`)

VoltCAD DXF 2004 çıktısı LibreDWG'ye verilmeden önce aşağıdaki adımlardan geçer; her adım LibreDWG 0.14 ile ölçülen bir
kayba karşılık gelir. Yapılan her değişiklik öz denetim raporunda "Dönüşüm notları" olarak listelenir.

| Adım | Neden (ölçülen) | İşlem |
|---|---|---|
| `*Model_Space` blok kaydı → tanıtıcı `1F` | LibreDWG DXF okuyucusu model alanı blok başlığını 0x1F ile önceden kurar; şablonda 1F başka nesnedeyse "Duplicate handle 1F" ve iki *Model_Space | tanıtıcı ve tüm başvuruları (DXF tanıtıcı grup kodları 5, 105, 320–369, 390–399, 480–481, 1005) eşlenir |
| `B` tanıtıcısı boşaltılır | R13–R2000 yazımında eksik VX_CONTROL sabit 0xB ile eklenir | B'deki nesne yeni tutamağa taşınır |
| Tanınmayan ya da R2000'e yazılamayan varlık türleri (AEC_WALL, MESH, HELIX, PDFUNDERLAY…) çıkarılır | tanımadığı türden sonra bölümün kalanı DWG'ye hiç yazılmıyordu | nesne silinir; tür ve sayı notlarda ve kayıp raporunda |
| MATERIAL, MLEADERSTYLE + yalnız bunları tutan sözlükler + CLASS kayıtları çıkarılır | R2000'de karşılığı yok (PLACEHOLDER / "Unstable Class") | nesne ve sözlük girdisi silinir |
| ARC_DIMENSION → kendi bloğuna INSERT (`*D` → `*U`) | R2000 kodlayıcısı yok, nesne düşüyordu | görünüm korunur |
| Eksik katman kaydı eklenir | DWG'de katman bir tanıtıcıdır; ad çözülemezse kaybolur | LAYER tablosuna kayıt |
| Satır/sütunlu INSERT'e `AcDbMInsertBlock` işareti | LibreDWG diziyi yalnız bu alt sınıf işaretiyle MINSERT'e yükseltir | dizi korunur |
| Kontrol + uydurma noktalı SPLINE'da uydurma noktaları atılır | ikisi birlikte yazılamıyor, eğri boş kalıyordu | eğri kontrol noktalarıyla tam tanımlı |
| MTEXT'e eksik `73`/`44` | yazılmazsa DWG'ye 0 / 0,0 gidiyordu | DXF başvurusu MTEXT: 73 = 1 "en az", 44 = satır aralığı çarpanı (0,25–4,00) → 1 / 1,0 (proje kabulü) |
| Bozuk köşe / öznitelik zincirini ardışık numaralama (`fixChains`; yerleşik JS yazıcıda da) | R2000'de alt varlıklar tanıtıcı sırasında ardışık okunur; arada başka nesne varsa sonraki ya da bütün köşeler yitiyordu | yalnız sırası bozuk zincirin tanıtıcıları değişir |
| ACIS metninde `^` ve ardından gelen boşluk → `^` | LibreDWG boşluğu veri sanıp her "A" harfinden sonra boşluk ekliyor, metnin sonunu kesiyordu | SAT metni kaynakla aynı |
| `$DIMSTYLE` tabloda yoksa `Standard` | çözülemeyen başlık başvurusu | başlık düzeltilir |

### LibreDWG yamaları (upstream'e gönderilecek)

| # | Dosya | Düzeltme (ODA spec v5.4.1 / DXF başvurusu) |
|---|---|---|
| 1 | `common_entity_data.spec`, `common_entity_handle_data.spec` | Blok varlıkları entmode 3 değil 0 + sahip tanıtıcısı yazılır (§20.4.1: R13+'ta 11 "kullanılmaz"); yamasız okuyucular blok ATTDEF'lerini model alanına koyar |
| 2 | `dynapi.c` | MTEXT DXF kodları: 40 = başlangıç metin yüksekliği, 41 = başvuru dikdörtgeni genişliği, 46 = dikdörtgen yüksekliği (§20.4.46); yamasız MTEXT yüksekliği 0 |
| 3 | `encode.c` | TEXT/ATTRIB/ATTDEF: hizalı yazıda (72/73 ≠ 0) hizalama noktası "yok" bayrağı konmaz (DXF TEXT grup 11) |
| 4 | `in_dxf.c` | Yalnız uydurma noktalı SPLINE (73 = 0, 74 > 0) uydurma verisi (senaryo 2) olarak saklanır |
| 5 | `dwg.spec` | Ordinat ölçü "Flags 2" en düşük biti = DXF 70 bit 6 (X ordinatı) (§20.4.23) |
| 6 | `in_dxf.c` | Başarım: `dxf_read_string` her karakterde kalan dosyaya `strlen` çağırıyordu (karesel); çıktı değişmez |

Yamalar `patches/` altında ayrı dosyadır; upstream (LibreDWG GitHub) kabul ettikçe `LIBREDWG_TAG` güncellenip yamadan
çıkarılır. Bu depodan otomatik gönderim yapılmaz (geliştirici el ile PR açar).

<!-- geliştirici -->Çatal dış referans bayrağını ve yolunu yazmaz; `forkfix.js` bunları DWG baytlarında tamamlar.<!-- /geliştirici --> Yitirilen dış referans öz denetimde hatadır.

## DWG R2000 dosya modeli (yerleşik yazıcı)

Düzen (ODA §3, R13–R15 dosya biçimi):

| Bölüm | İçerik |
|---|---|
| Dosya başlığı | `AC1015`, bakım sürümü, önizleme konumu (0), kod sayfası (30 = ANSI_1252), 5 bölüm konumlayıcısı (0 başlık, 1 sınıflar, 2 nesne haritası, 3 boş, 4 ölçü birimi), CRC, nöbetçi |
| Başlık değişkenleri | nöbetçi + RL boyut + bit akışı (≈200 değişken, R2000 sırası) + RS CRC + bitiş nöbetçisi |
| Sınıflar | yalnız kullanılan sınıflar (`ACDBDICTIONARYWDFLT`, `ACDBPLACEHOLDER`, `LAYOUT`, `DICTIONARYVAR`), numara 500'den |
| Nesneler | her nesne: MS boyut + [BS tür, RL veri bit boyu, H tanıtıcı, EED, ortak veri, türe özgü veri, tanıtıcı akışı] + RS CRC |
| Nesne haritası | ≤ 2032 baytlık bölümler: büyük uçlu RS boyut, (işaretsiz MC tanıtıcı farkı, işaretli MC konum farkı) çiftleri, büyük uçlu CRC; son bölüm boyutu 2 |
| Ölçü birimi | 4 bayt (`$MEASUREMENT`) |

Bit kodları (ODA §2): BS = 2 bit önek + {16 bit, 8 bit, 0, 256}; BL = 2 bit önek + {32 bit, 8 bit, 0}; BD = 2 bit önek +
{64 bit, 1.0, 0.0}; DD = varsayılana göre çift; BT (kalınlık) ve BE (ekstrüzyon) 1 bitlik kısaltmalı (R2000+);
H = 4 bit kod + 4 bit bayt sayısı + büyük uçlu bayt dizisi. CRC-16: çok terimli 0xA001 (yansıtılmış), bölüm ve
nesnelerde tohum 0xC0C1, dosya başlığında tohum 0 ve konumlayıcı sayısına göre XOR (5 kayıt → 0x3CC4).
Metinler (TV): BS uzunluk (sonlandırıcı dahil) + kod sayfası baytları; ASCII dışı karakterler `\U+XXXX` kaçışıyla
yazılır (Türkçe karakterler kod sayfasından bağımsız korunur).

### Eşleme (DXF 2004 → DWG R2000)

| DXF | DWG | Not |
|---|---|---|
| LINE, CIRCLE, ARC, POINT, ELLIPSE, SPLINE, SOLID, TRACE, 3DFACE, XLINE, RAY | aynı adlı sabit türler | açılar derece → radyan |
| LWPOLYLINE | LWPOLYLINE (77) | DXF 70 bit 1 (kapalı) → DWG bayrak 512, bit 128 (çizgi tipi köşelerden kesintisiz) → 256; bombe ve genişlikler. İkisi birlikteyse LibreDWG'ye 129 yerine 257 verilir (`forkprep.js`). Öz denetim bu bayrakları karşılaştırır |
| POLYLINE + VERTEX + SEQEND | POLYLINE_2D/3D/PFACE/MESH + VERTEX_2D/3D/PFACE/PFACE_FACE/MESH + SEQEND | VSOLID çokyüzlü ağı (70=64) dahil |
| INSERT (+ATTRIB+SEQEND), MINSERT | INSERT / MINSERT (+ATTRIB+SEQEND) | ölçek veri bayrağı (BB) |
| Köşe genişlikli LWPOLYLINE, kotlu SOLID / TRACE | aynı | LibreDWG için 70'e bayrak 32, kot için 38 eklenir (`forkprep.js`) |
| İki doğrulu açı ölçüsü | DIMENSION | LibreDWG 10 ile 16'yı takas ettiği için önce yer değiştirilir |
| TEXT, ATTDEF, ATTRIB, MTEXT | aynı | veri bayrakları (RC) varsayılan alanları atlar |
| Tarama (HATCH) | HATCH (78) | çokgen ve kenar (doğru/yay/elips/eğri) sınırları, desen çizgileri |
| LEADER | LEADER | ölçü stili tanıtıcısıyla |
| DIMENSION | **INSERT** (`*D` blok geometrisi) | patlatılmış ölçü olarak yazılır |
| VIEWPORT | VIEWPORT | paftalar |
| LAYER, LTYPE, STYLE, APPID, DIMSTYLE, VPORT, BLOCK_RECORD (+BLOCK/ENDBLK) | tablo kayıtları + denetim nesneleri | eksik zorunlu kayıtlar (0, ByBlock/ByLayer/Continuous, Standard, *Model_Space/*Paper_Space) eklenir |
| DICTIONARY, ACDBDICTIONARYWDFLT, ACDBPLACEHOLDER, LAYOUT, DICTIONARYVAR, XRECORD | aynı | VoltCAD XRECORD'ları (UID, yapı, PLC, kısıt) korunur |
| XDATA (1000–1071) | EED | 1003 (katman başvurusu) hariç |

Tanıtıcılar: DXF'teki tanıtıcılar (grup 5/105) aynen kullanılır; çakışan ya da geçersiz olanlar en büyük tanıtıcının
üstünden yeniden numaralanır (raporda belirtilir). `$HANDSEED` = en büyük tanıtıcı + 1. Varlıklar blok içinde açık
önceki/sonraki bağlarıyla zincirlenir (`nolinks = 0`), blok başlığı ilk/son varlığı ve ekleme listesini taşır.

## Öz denetim

Her kayıtta: yazılan DWG, LibreDWG `dwg_read_file` ile yeniden okunur (hata kodu dahil) ve karşılaştırılır:

- **Varlık türü sayıları** (alt varlıklar VERTEX/ATTRIB/SEQEND dahil; BLOCK/ENDBLK hariç). Beklenen = kaynak − yazıcının
  "atlandı" saydığı. JS yazıcıda DIMENSION kaynağı INSERT olarak beklenir; çatal LibreDWG yolunda ölçüler ölçü nesnesi
  olarak kalır ve beklenen envanter **ön-işlenmiş** DXF'ten çıkarılır (tanıtıcı eşlemesi ve ARC_DIMENSION → INSERT dahil);
  JS yazıcı listesinde olmayan türlerdeki farklar bu yolda hata değil uyarıdır. DWG adları karşılaştırma için DXF adına
  indirgenir (POLYLINE_PFACE → POLYLINE, VERTEX_PFACE_FACE → VERTEX, MINSERT → INSERT, DIMENSION_LINEAR → DIMENSION).
- **Katmanlar** (ad, büyük/küçük harf duyarsız) ve **bloklar** (ad). writeDxf2004 ASCII dışı karakterleri `\U+XXXX` kaçışıyla
  yazar (ör. `Ğ-ŞALT` → `\U+011E-\U+015EALT`); LibreDWG yeniden okumada bunları çözdüğü için beklenen adlar da
  karşılaştırmadan önce çözülür (`decodeDxfText`: `\U+XXXX`, bilinen kod sayfalarında `\M+nXXXX`). Böylece Türkçe katman/blok
  adları yanlışlıkla "eksik" raporlanmaz.
- **Tanıtıcılar**: kaynak DXF'teki her varlık tanıtıcısı yeniden okunan dosyada aynı türle bulunmalı.
- LibreDWG hata kodu ≥ 128 (kritik) ya da nesne sayısı 0 ise denetim **ölümcül** sayılır.
- **Blok eklemeleri**: yeri, ölçekleri ve açısı da karşılaştırılır. Fark varsa denetim "geçti" demez.
- Çizimde olup DWG'ye hiç yazılamayan nesneler (ör. AutoCAD'in yeni biçimli REGION'ı) adı ve sayısıyla "yazılmadı" satırı ve hata olarak listelenir; denetim geçmiş sayılmaz.
- R2000'de olmayan özellikler (gerçek renk, nesne ve katman saydamlığı, MTEXT arka planı), kapalı polyline olarak yazılan bölgeler (REGION) ve yazılamayan 3DFACE gizli kenarı sayılarak not edilir (`src/dwg/r2000loss.js`). MTEXT arka planı DXF aşamasında bırakıldığından sayısı yazıcının `opts.lost` alanıyla gelir. Not edilmeyen kayıp: taramanın sınıra bağı.
- R2000'e yazılamayan varlıklar (ör. MLINE, 3DSOLID ACIS) "yazılmadı" satırı ve uyarı olarak listelenir.
- Uygulama verisi (XDATA): LibreDWG yazıcısı bir nesnede birden çok uygulamanın verisi varsa onları ilk uygulamanın grubunda birleştirir. Öz denetim bu nesneleri sayar ve "geçti" demez. VoltCAD'in kendi verileri (antet alanları, PDF altlığı ve kalıcı kimlik) sayılmaz: birleşmiş hâlde de ayrılıp okunur, alanlar ve altlık VoltCAD'de geri açılır.

Fikstür sınaması (`tests/dwgwrite.test.js`, her iki yazıcıyla): çizgi, yay, daire, LWPOLYLINE + 3B polyline, blok + ATTDEF/ATTRIB,
katmanlar (Türkçe adlı katman `Ğ-ŞALT` ve blok `Ş-Blok` dahil), MTEXT/TEXT (Türkçe), patlatılmış ölçü, HATCH (desen + dolu), patlatılmış MLEADER (LEADER + MTEXT),
VSOLID çokyüzlü ağı, nokta, elips, eğri, SOLID, 3DFACE, XLINE → yeniden okumada tüm sayılar eşit, LibreDWG hata kodu 0.
Ayrıca aynı DXF'in LibreDWG DXF okuması ile DWG okuması varlık varlık (geometri, metin, katman, renk) karşılaştırılır.

## Varsayımlar ve sınırlar

- Çatal LibreDWG'nin yitirdiği katman çizdirme bayrağı, kapalı katman rengi ve ikiz ACI indeksleri (10, 50, … 255) ile
  ByLayer'a çevirdiği gerçek renkli nesnelerin (öznitelik ve ölçü dahil) en yakın ACI indeksi yazımdan sonra DWG baytlarında
  düzeltilir (`src/dwg/forkfix.js`). Varlıkta yalnız renk bitleri değişir. İndeksi yazılamayan nesne ayrıca not edilir.
- Çatalın boş yazdığı öznitelik etiketleri (Türkçe harf, küçük harf, boşluk ya da nokta içerenler: `GÜÇ`, `NO.1`) aynı yolla geri yazılır.
  Yazılamayan etiket kayıt raporunda sayısıyla söylenir.
- Yalnız **R2000** yazılır. R2000 kapsamı dışındaki bilgiler kaybolur: gerçek renk (420) ve saydamlık (yalnız ACI
  `62` yazılır), gradyan tarama (desen/dolgu olarak kalır), MATERIAL / MLEADERSTYLE / MLINESTYLE nesneleri, VIEW/UCS
  tablo kayıtları, ilişkisellik, dinamik bloklar, ACAD_TABLE ve native MLEADER (MLEADER,
  `MLEADERDXF` değerinden bağımsız olarak LEADER + MTEXT olur; tablo zaten patlatılır), ACIS katıları (VSOLID çokyüzlü ağ olarak gider).
- Işık (LIGHT) R2000 DWG'ye yazılmaz ve kayıp raporunda sayılır: LibreDWG ışığı boş (adsız, konumsuz) yazıyor, ardındaki nesneleri de
  okunmaz kılıyordu.
- JS yazıcıda ölçüler düzenlenebilir DIMENSION olarak değil, `*D` blok eklemesi olarak yazılır (çatal LibreDWG yolunda
  DIMENSION olarak kalır; yay uzunluğu ölçüsü blok eklemesi olur).
- Çatal yolda öz denetim aynı okuyucuya (libredwg-web) dayanır; okuyucunun göremediği kayıplar bu denetimde görünmez.
  AutoCAD / ODA ile açılabilirlik bu ortamda doğrulanmamıştır (bkz. aşağıdaki el ile denetim).
- Çizgi tipi gömülü metinleri 256 baytlık metin alanıyla sınırlıdır; XDATA 1003 kodları yazılmaz.
- R2000 XDATA uygulama adını `@mlightcad/libredwg-web` dönüştürücüsü UTF-16 sanıp bozuk gösterir (AutoCAD'in yazdığı
  R2000 dosyalarında da aynı); veri değerleri doğru okunur. Bu okuyucu sınırlamasıdır.
- Çokyüzlü ağ (POLYLINE_PFACE) LibreDWG dönüştürücüsünde `db.entities` listesine çıkmaz (DXF yolunda da aynı);
  ham nesne envanterinde sayılır.
- Yerleşik yazıcı önizleme resmi (thumbnail), AuxHeader ve ikinci dosya başlığı yazmaz; bunlar R2000 okuyucuları için
  isteğe bağlıdır.
- **ODA File Converter / ODA SDK paketlenmez ve dağıtılmaz.** <!-- geliştirici -->Dış uyumluluk denetimi geliştiricinin kendi makinesinde el
  ile yapılır (`node tools/libredwg-web-build/verify.mjs` çatal, `--js` yerleşik yazıcıyla bir `.dwg` üretir); CI'da yoktur.<!-- /geliştirici -->
- Çatal WASM'ı yeniden derlemek Emscripten gerektirir (`tools/libredwg-web-build/build.sh`, emsdk 7.0.1); betik
  depodaki derlemenin LibreDWG commit'ini (`d9468ae948b8…`, `LIBREDWG_COMMIT`) ve emcc 7.0.1 emscripten commit'ini
  (`ac0578743420…`, `EMSCRIPTEN_COMMIT`) doğrular; emcc PATH'te yoksa emsdk 7.0.1 etiketinden klonlanır ve commit'i
  (`a7c808831a66…`, `EMSDK_COMMIT`) doğrulanmadan emsdk betiği çalıştırılmaz; yama uygulanamazsa ya da SHA-256 özeti üretilemezse durur; yarım
  hazırlanmış kaynak ağacı yeniden kullanılmaz. <!-- geliştirici -->GPL-3 kaynak
  yayımlama yükümlülükleri `tools/libredwg-web-build/README.md` içinde anlatılır.<!-- /geliştirici -->

## Lisans

VoltCAD GPL-3.0-or-later'dır. <!-- geliştirici -->LibreDWG (GPL-3.0-or-later) yalnız okuma için `@mlightcad/libredwg-web` paketiyle ve
çatal yazma derlemesiyle (`public/wasm/libredwg-write.*`) kullanılır; çatal derlemenin kaynakları ve betikleri `tools/libredwg-web-build/`
altında yayımlanır, LibreDWG düzeltmeleri upstream'e gönderilir.<!-- /geliştirici --> Yerleşik JS yazıcı ODA'nın kamuya açık biçim
belgesinden bağımsız olarak yazılmıştır; hiçbir tescilli kitaplık, veri ya da biçim kodu kopyalanmamıştır.
