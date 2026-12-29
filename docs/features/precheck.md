# ONKONTROL / PRECHECK: onaya göndermeden ön kontrol

Projeyi dağıtım şirketine (EDAŞ) ya da belediyeye göndermeden önce kural tabanlı bir kontrol listesi çalıştırır; hatalar
çizimde tek tek gösterilir ve PDF rapor yazılır (ürünleşme planı §7.2 madde 2, Ü8A).

> Ön kontrol VoltCAD'in önerdiği listedir. Kontrol masasının resmî listesinin yerini tutmaz, onay garantisi vermez.
> "EDAŞ onaylı" ya da "kabul garantili" denmez (plan §7.1).

**Dosyalar:**
- `src/precheck.js`: saf mantık (DOM yok). Profiller, maddeler, değerlendirme, CSV.
- `src/precheckreport.js`: PDF raporu (kontrol listesi + bulgular).
- `src/sheetvis.js`: paftanın PDF'inde gerçekten ne göründüğü (çizdirme ile aynı görünürlük kuralları).
- `src/resultwatch.js`: saklanan sonucun eskidiğini izler (REVETKI de kullanır).
- `src/ext/precheck.js`: komutlar, "Ön kontrol" sekmesi, proje ayarı penceresi.
- Testler: `tests/precheck.test.js`, `tests/rc8-teslim.test.js`.

<!-- geliştirici -->Mevcut modüllerin üstüne kuruludur: hesap uygunluğu `src/rules.js` kural motoru ("panel" ve "net" paketleri; MESAJLAR /
KURALDENETIM ile aynı bulgular), çizim ↔ cetvel uyumu `src/autocircuit.js auditInstallation` (TESISATDENETIM), antet
`src/titleblock.js`, revizyon `src/revisions.js`, ölçek `src/scalelist.js`.<!-- /geliştirici --> Bulgular kural motorunun ortak şemasındadır
(`makeFinding`): kod, şiddet, ileti, öneri, çizim başvuruları.

## Komutlar
| Komut | Takma adlar | İş |
|---|---|---|
| `PRECHECK` | `ONKONTROL`, `ÖNKONTROL`, `ONAYKONTROL` | "Ön kontrol" sekmesini açar ve kontrolü çalıştırır. |
| `PRECHECKPDF` | `ONKONTROLPDF` | Kontrolü yeniden çalıştırır ve raporu PDF olarak yazar. |
| `PRECHECKSET` | `ONKONTROLAYAR` | Bu projeye özel profil ayarı (zorunlu / önerilen antet alanları, zorunlu katmanlar, hesap uyarıları). |

`ONKONTROL` ve `ONKONTROLPDF` çizimi değiştirmez (inceleme modunda çalışır). Seçilen profil uygulama tercihidir (tarayıcıda
saklanır). Projede kayıtlı temel profil varsa açılışta o geçerlidir; listeden yapılan seçim çizim açık kaldıkça önceliklidir.
`ONKONTROLAYAR` yalnız Kaydet ile proje verisine (`project.ext.precheck`) yazar, inceleme modunda yasaktır.

## Sekme
Profil seçimi, "Kontrol et", PDF, CSV ve Ayarlar düğmeleri; durum satırı (hazır / uyarılar var / hata var); kategori kategori
kontrol listesi (uygun / hata / uyarı / bilgi / uygulanmadı / kontrol edilemedi / kapalı; tıklanınca o maddenin bulguları süzülür); bulgu listesi.
Bulguya tıklamak ilgili nesneleri seçer ve yakınlaştırır (MESAJLAR ile aynı yol; devre bulgularında yük sembolleri ve güzergâh).
Kontrolden sonra çizim, pafta, proje, profil, katman ya da yok sayma listesi değişirse durum satırı "Bu sonuç eski" der ve yeşil gösterilmez; kontrol
kendiliğinden yinelenmez, "Kontrol et" ile yenilenir.
PDF ve CSV her zaman güncel çizimi yeniden denetler; başka çizim açılınca eski bulgular silinir.
MESAJLAR'da yok sayılan hesap bulguları hata sayımına girmez ama gizlenmez: sekmede, PDF'te ve CSV'de notuyla "Yok sayılan bulgular"
başlığında listelenir; madde "uygun", sonuç "hazır" olmaz. `ONKONTROLAYAR` ile değiştirilen her profil ayarı da varsayılanıyla birlikte
yazılır. Varsayılan profilde çıkacak ama değiştirilen ayar yüzünden listelenmeyen bulgular ayrıca gösterilir; aralarında hata varsa
sonuç "hazır" olmaz.

## Profiller
| Profil | Zorunlu antet alanları | Zorunlu katmanlar | Pafta | Hesap uyarıları |
|---|---|---|---|---|
| `genel` | PROJE, PAFTA ADI (önerilen: MÜELLİF, TARİH, ÖLÇEK) | — | uyarı | yalnız hatalar |
| `edas` | PROJE, YER, PAFTA NO, PAFTA ADI, ÖLÇEK, MÜELLİF, YAPI SAHİBİ, TARİH (önerilen: ÇİZEN, KONTROL, REV.) | PAFTA-CERCEVE; elektrik sembolü varsa E-LINYE, E-PANO | zorunlu | dahil |
| `belediye` | `edas` ile aynı antet alanları (önerilen: ÇİZEN, KONTROL) | PAFTA-CERCEVE | zorunlu | yalnız hatalar |

İzinli çizim birimleri her üç profilde mm, cm, m. Profil ayrıca madde şiddetini değiştirebilir (`sev`; `off` maddeyi kapatır).

## Maddeler
Hiçbir madde, denetlediği şey yokken, boşken, kapalı / donuk / çizdirilmeyen katmandayken ya da görünmeyen penceredeyken "uygun" olmaz:
nedeni bulgu olarak yazılır ya da madde "uygulanmadı" görünür. Görünürlük, paftanın PDF'ini yazan kurallarla belirlenir.

| Kod | Kategori | Kontrol | Varsayılan şiddet |
|---|---|---|---|
| `PRE.TB.NONE` | Antet | Her paftada antet var, eksik paftalar adıyla listelenir; pafta yoksa model alanına bakılır (VC_ANTET ya da PROJE / PAFTA_NO / OLCEK gibi en az 3 antet özniteliği taşıyan blok: DWG'den gelen antetler) | hata (genel: uyarı) |
| `PRE.TB.FIELD` | Antet | Zorunlu alan boşsa hata, önerilen alan boşsa uyarı; alan dolu ama gizli öznitelikte ya da görünmeyen katmandaysa uyarı | hata |
| `PRE.TB.SHEETNO` | Antet | Pafta numaraları yazılmış ve tekil | uyarı |
| `PRE.TB.REV` | Antet | Antetteki REV. son REVIZYON kaydıyla aynı | uyarı |
| `PRE.CIR.LABEL` | Devreler | Devre açıklaması dolu | uyarı |
| `PRE.CIR.NO` | Devreler | Devre numarası dolu ve panoda tekil | hata |
| `PRE.CIR.PANEL` | Devreler | Pano adı tekil; sembollerin PANO özniteliği projede tanımlı | hata |
| `PRE.CIR.AUDIT` | Devreler | TESISATDENETIM: atanmamış yük sembolü, güzergâhsız devre, sembolsüz güzergâh, cetvelle uyumsuz devre, çizimde karşılığı kalmamış satır, PDF'te görünmeyen elektrik sembolü | uyarı |
| `PRE.CALC` | Hesaplar | Pano ve ağ kural paketlerinin hata / boyutlandırma bulguları ile koruma paketinin rapor sonucuna giren bulguları (sistem tipi, KAK tipi, PEN, SPD) (hata), kontrol edilemeyenler (uyarı), profil isterse uyarılar; istemiyorsa listelenmeyen uyarı sayısı sonuç satırında yazılır | hata |
| `PRE.CALC.MANUAL` | Hesaplar | Elle girilen Ze ve Iz değerleri (kaynağı raporda belirtilmeli) | bilgi |
| `PRE.LAY.MISSING` | Katmanlar | Profilin zorunlu katmanları var, dolu ve çıktıda görünür | uyarı |
| `PRE.LAY.HIDDEN` | Katmanlar | Model ya da paftada dolu katman kapalı / dondurulmuş / bütün pencerelerde donuk (bilgi) ya da çizdirilmiyor (uyarı; DEFPOINTS bilgi) | uyarı |
| `PRE.LAY.SYMBOL` | Katmanlar | Elektrik sembolleri E-… katmanlarında | uyarı |
| `PRE.LAY.ZERO` | Katmanlar | 0 katmanında model nesnesi | bilgi |
| `PRE.UNIT` | Ölçek / birim | Çizim birimi tanımlı (birimsiz: hata) ve profilin izin verdiği birim | hata |
| `PRE.SHEETS` | Ölçek / birim | Pafta var (profil zorunlu tutuyorsa hata); her paftada açık, geçerli, kâğıdın içinde ve modeli gösteren görünüm penceresi (pafta zorunluysa ve hiçbir pafta modeli göstermiyorsa hata) | uyarı |
| `PRE.SCALE` | Ölçek / birim | Pencere ölçeği standart (ölçek listesi); antetteki ÖLÇEK'te yazan her ölçek paftadaki bir pencerede var, görünen her pencerenin ölçeği de antette yazıyor (serbest metin atlanır; "belirtilen ölçekte", "detay", "ölçeksiz", "as noted", "NTS" gibi bir söz varsa yazılmayan pencere ölçeği bildirilmez) | uyarı |
| `PRE.PRJ.META` | Proje | Proje bilgileri (proje adı, yer, yapı sahibi, müellif) | bilgi (edas: uyarı) |
| `PRE.PRJ.NOPANEL` | Proje | Devresi olan pano cetveli var. `edas` ve `belediye` her zaman arar, `genel` yalnız çizimde yük sembolü varsa. Dokunulmamış varsayılan pano cetvel sayılmaz; öbür panolar doluyken devresiz pano uyarıdır | uyarı (edas: hata) |

Uygulanamayan madde (ör. revizyon kaydı yoksa `PRE.TB.REV`) "uygulanmadı" görünür. Çalışırken hata veren madde
"kontrol edilemedi" olur; nedeni sekmede, PDF raporunda ve CSV'de yazılır, sonuç "hazır" olamaz. Diğer maddeler etkilenmez.

**Durum:** en az bir hata → "hata var" (gönderilmesi önerilmez); yalnız uyarı, yok sayılan bulgu ya da ayarla gizlenen hata → "uyarılar var"; hiçbiri yoksa "hazır görünüyor
(son kararı müellif verir)"; uygulanmayan madde sayısı aynı satırda yazılır.

## Genişletme
Eklenti ek madde kaydedebilir:

```js
import { registerPrecheckCheck } from '../precheck.js';
registerPrecheckCheck({ code: 'PRE.X.ORNEK', cat: 'project', severity: 'warning', title: 'Örnek madde',
  run: (ctx) => [{ message: '…', refs: { panel: 'TP-1' } }] }); // null: uygulanamaz, []: uygun
```

`ctx`: `doc`, `project`, `profile`, `list` (panolar), `meta`, `layouts`, `model`, `antets()`, `symbols()`, `audit()`,
`rulesCtx()`. Bulgu kimlikleri kod + başvurulardan türetilir (aynı sorun her çalıştırmada aynı kimliği alır).

## Sınırlar
- Profil içerikleri genel uygulamadan derlenmiş başlangıç listeleridir. Bir dağıtım şirketinin ya da belediyenin kendi listesi
  `ONKONTROLAYAR` ile projeye işlenmelidir.
- Antet tanıma VC_ANTET ve yaygın etiket adlarına dayanır; farklı etiketli kurum antetleri en az 3 tanınan etiket taşımıyorsa
  tanınmaz.
- Ölçek kontrolü pencerelerin ölçeğini okur; pafta içinde 1:1 dışındaki çizimleri (ölçekli blok) denetlemez.
