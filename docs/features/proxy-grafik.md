# Proxy grafiği ve özel nesnelerin korunması (Ü2.7)

AutoCAD Mechanical, Architecture, Civil ya da elektrik eklentileri çizime kendi nesnelerini koyar. Bu nesneler uygulaması
yüklü olmayan bir programda **proxy** olur (`ACAD_PROXY_ENTITY`, `ACAD_PROXY_OBJECT`). VoltCAD onların verisini yorumlamaz;
nesneyle birlikte saklanan **grafiği** çözüp gösterir ve veriyi kayıtta aynen korur.

> **Doğrulama durumu:** Depoda gerçek bir eklentinin proxy'li dosyası yok. Proxy testleri `samples/` dosyalarına eklenen yapay
> kayıtlarla yapıldı. Yalnız grafik çözücü, `samples/example_2000.dxf` içindeki AutoCAD nesne grafikleriyle de denendi.
> **AutoCAD'de açma ve AUDIT denetimi yapılmadı.**

## Komutlar ve ayarlar

| Ad | Tür | Varsayılan | İşlev |
|---|---|---|---|
| `PROXYSHOW` | sistem değişkeni | 1 | 0 gösterme, 1 kayıtlı grafiği göster, 2 yalnız sınır kutusu. Çizdirme ekrandakiyle aynıdır |
| `PROXYNOTICE` | sistem değişkeni | 1 | 1 ise açılışta kaç özel nesne olduğu ve hangi uygulamalardan geldiği komut satırında bildirilir; açılışı durdurmaz |
| `PROXYBILGI` (`PROXYINFO`) | komut | — | Sınıf, uygulama, adet ve izinler; tek nesne seçiliyse onun sınıfı |

`PARCALA` (`EXPLODE`), proxy'yi grafiğindeki sıradan nesnelere çevirir. Uygulamanın verisi bu nesnelere geçmez.

## İzin bayrakları

Sınıf kaydındaki (CLASS, grup 90) bayraklar her düzenlemede denetlenir: silme 1, dönüşüm 2, renk 4, katman 8, çizgi tipi 16, çizgi tipi
ölçeği 32, görünürlük 64, kopyalama 128, çizgi kalınlığı 256. İzin verilmeyen değişiklik o nesneye uygulanmaz ve nedeni yazılır; seçimdeki
diğer nesneler etkilenmez. Patlatma silme izni ister. Sınıf kaydı olmayan proxy'de işlem serbesttir, çünkü ham veri zaten değiştirilmez.
AutoCAD'in kendi sınıfları (ObjectDBX Classes vb.) proxy sayılmaz. AutoCAD ile gelen eklenti sınıflarına (MPOLYGON, Express metinleri) bayrak
uygulanmaz: bayrakları kısıtlı olsa da uygulamaları AutoCAD'de hep yüklüdür.

## Kayıtta ne olur

| Yol | Dokunulmamış proxy | Taşınan / ölçeklenen proxy | Proxy nesnesi (OBJECTS) |
|---|---|---|---|
| DXF, kaynak yaması | kayıt aynen | ham veri aynen, anonim blok + INSERT ile konumlanır | aynen |
| DXF, tam yeniden yazım | grafik ve veri bitleri aynen; sınıf numarası (91) ve tanıtıcılar yeni dosyaya eşlenir | aynı | aynı (DXF kaynağı) |
| DWG, yerinde kayıt (R2000, R2010–R2018) | **bayt bayt aynı** | yerinde kayıt reddedilir, nedeni gösterilir | bayt bayt aynı |
| DWG R2000 dönüşümü | grafiği anonim blok + INSERT; raporda "dönüştürülen" | aynı | yazılmaz; raporda "kaybolan" |
| DXF R12 | grafiği çizgilere patlatılır | aynı | yazılmaz |

- Taşınan ya da kopyalanan proxy'nin sahip olduğu (grup 360) nesneler de yazılır. Yamada taşınan proxy'nin kaynak nesneleri aynen kalır,
  yalnız sahipleri (330) bloktaki kayda çevrilir. Her kopya kendi nesne kopyasını alır.
- R2000 DWG yazıcıları proxy kaydı yazamaz (yerleşik yazıcı atlar, LibreDWG bozuk 499 kaydı üretir). Bu yüzden proxy nesnesi ve onu
  gösteren sözlük girdisi hiç verilmez. Grafiği olmayan proxy varlığı "kaybolan" sayılır.
- Tam yeniden yazım 2004 biçimindedir: R2010+ grup kodları 160/161/162 → 92/93/96, R2018'in 71/97 çifti → 95 olur; değerler değişmez.
- R2000'de listenin son nesnesinden sonra yeni nesne eklenirse biçim gereği son nesnenin bağ bitleri değişir; veri ve grafik aynı kalır.

### DWG'den okuma

<!-- geliştirici -->libredwg-web tür 498'i eksik verir, tanımadığı sınıfları ise hiç vermez.<!-- /geliştirici --> <!-- geliştirici -->`src/proxy/dwgproxy.js` bu kayıtları R2000 ve R2010–R2018
baytlarından kendisi okur.<!-- /geliştirici --> Uygulaması tanınmayan sınıf (tür ≥ 500), AutoCAD'in yaptığı gibi proxy'ye çevrilir. Sınırlar:

- R2004 / R2007 DWG'de yalnız grafik kullanılır (kayıtta anonim blok). R13/R14'te proxy okunamaz; adedi bildirilir.
- DWG'deki proxy **nesneleri** (OBJECTS) DXF'e taşınmaz ve kayıp raporuna geçer. Yerinde DWG kaydında kalırlar.

### DXF'ten okuma

LibreDWG iki hata yapıyordu: blok tanımındaki proxy'yi model uzayına koyuyor, 160/161 kodlu proxy için verisiz bir kopya üretiyordu. İkisi de
kayıtta çizimi bozardı. <!-- geliştirici -->`src/proxy/dxfproxy.js` ham taramayla uyuşmayan kaydı çıkarır; varlık ham gövdeden doğru yere kurulur.<!-- /geliştirici -->

## Grafik metadosyası (`src/proxy/metafile.js`)

Kaynak: herkese açık "Open Design Specification for .dwg files" 5.4.1, bölüm 29, ve örnek dosyanın gözlemi. Akış `RL toplam boy, RL parça sayısı`,
ardından `[RL boy, RL tür, veri]` parçalarıdır.

| Tür | İçerik |
|---|---|
| 1 | sınırlar |
| 2, 3 | daire, üç noktalı daire |
| 4, 5, 44 | yay (merkez), yay (üç nokta), eliptik yay |
| 6, 7, 32, 33 | çoklu çizgi, çokgen, normalli çoklu çizgi, LWPOLYLINE kaydı |
| 8, 9 | ağ, kabuk (kenar / yüz rengi, katmanı, görünürlüğü) |
| 10, 11, 36, 38 | metin (iki biçim) ve Unicode karşılıkları |
| 12, 13 | sonsuz doğru, ışın |
| 14, 16, 18–20, 22–25 | renk, katman, çizgi tipi, işaret, dolgu, gerçek renk, çizgi kalınlığı, çizgi tipi ölçeği, kalınlık |
| 27–31 | kırpma ve matris yığını |
| 26, 34, 35 | çizim stili, malzeme, eşleyici: görüntüye etkisi yok, atlanır |

Tür 44 belgede yoktur; alan sırası yalnız yapay veriyle denendi. Bilinmeyen tür boyuyla atlanır.

<!-- geliştirici -->`entities.js` bu işlemleri sıradan VoltCAD nesnelerine çevirir.<!-- /geliştirici --> XY'ye paralel daire ve yay kesin kalır; eğik olanlar elips ya da 3B çoklu çizgi olur.

## Güvenilmeyen girdi

Her boy ve sayı kalan bayta göre denetlenir. Üst sınırlar: 200.000 parça, 1.000.000 nokta, 100.000 işlem, 64 düzey yığın, 256 kırpma köşesi.
Kırpma işinin de bir bütçesi vardır; aşılırsa kalan geometri kırpılmadan çizilir. Bozuk parça atlanır, sonrakiler okunur.
<!-- geliştirici -->Fuzz: `node tools/fuzz.mjs --target proxy --iters 20000`.<!-- /geliştirici -->

## Yakalama

Uç, orta ve en yakın, çizilen geometriden çalışır. Merkez, çeyrek, teğet ve kesin kesişim yakalanmaz<!-- geliştirici -->: `src/proxy/snap.js` hazırdır ama henüz bağlı
değildir<!-- /geliştirici -->. <!-- geliştirici -->`src/snaps.js` içinde, `itemShapes`'in INSERT dalından sonra:<!-- /geliştirici -->

```js
import { proxyShapes } from './proxy/snap.js';
if (e?._pass?.raw) return proxyShapes(e);
```

## Dosyalar ve testler

`src/proxy/`: `metafile.js` çözücü, `entities.js` nesnelere çevirme, `data.js` ham veri ve sınıflar, `display.js` çizim, `custom.js` izinler, `explode.js`,
`dwgproxy.js`, `dxfproxy.js`, `snap.js`. Arayüz: `src/ext/proxy.js`.
Testler: `tests/u2-7-proxy-metafile.test.js`, `tests/u2-7-proxy.test.js`; fikstür: `tests/proxy-fixtures.js`.
