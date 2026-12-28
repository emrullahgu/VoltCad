# AutoCAD uyumluluğu, ikinci tur (A): pencere katmanları, çizim sırası, sayfa ayarları, dinamik bloklar

Bir AutoCAD çizimi VoltCad'de açılıp kaydedildiğinde aşağıdaki veriler de korunur. VoltCad'in desteklemediği kısımlar kayıp
raporunda (`DOSYARAPORU`) bildirilir.

## Pencereye özgü katman ayarları

Pafta penceresinde bir katman yalnız o pencerede dondurulabilir; rengi, çizgi tipi, kalınlığı ve saydamlığı o pencere için
değiştirilebilir. Ekran, yazdırma ve PDF aynı ayarı kullanır.

- **Katmanlar** sekmesinde **Pencere katmanları** bölümünü açın, pencereyi seçin ve satırdaki değeri değiştirin. "—" katmanın kendi
  değeridir. Adı kalın yazılan katmanda geçersiz kılma vardır; × düğmesi onu kaldırır.
- Komut: `VPLAYER` (`PENCEREKATMAN`). Seçenekler:

| Seçenek | İşlev |
|---|---|
| `?` | Etkin paftadaki pencerelerin donuk ve geçersiz kılınan katmanlarını listeler |
| `Freeze` / `Thaw` (Dondur / Çöz) | Katmanı seçilen pencerede dondurur ya da çözer |
| `Reset` (Sıfırla) | Görünürlüğü "yeni pencere" varsayılanına döndürür |
| `Color`, `Ltype`, `LWeight`, `TRansparency` | Pencereye özgü özellik; `.` girilirse katmanın değeri geçerli olur |
| `CLear` (Temizle) | Bütün geçersiz kılmaları kaldırır (VoltCad eki) |
| `Newfrz` | Bütün pencerelerde donuk yeni katman açar |
| `Vpvisdflt` | Katman yeni pencerelerde donuk mu, çözük mü başlasın |

Katman adları virgülle ayrılır; `*` ve `?` kullanılabilir. Pencere istemi: tıklayın ya da `All` ile etkin paftadaki bütün pencereleri
seçin. Her değişiklik tek adımda geri alınır.
Katman silinince, birleştirilince ya da temizlenince pencere ayarları da gider.

Sınırlar: pencereye özgü **çizdirme stili** (STB) ve paftalar arası `All` yoktur. Kaynak dosyada böyle bir kayıt varsa DXF ve DWG
yazımında ham haliyle korunur, ama uygulanmaz.

## Çizim sırası

Model, pafta ve blok içindeki `SORTENTSTABLE` okunur; çizim, seçim ve yazdırma bu sırayı izler. `DRAWORDER`, silme ve ekleme sonrası
tablo güncellenir. Sıra değişmediyse kaynak kayıt aynen kalır.

## Sayfa ayarları

`LAYOUT` ve adlı `PLOTSETTINGS` kayıtlarının bütün alanları tutulur; yalnız düzenlenen alan değişir. Bilgisayarda bulunmayan yazıcı,
kâğıt ve stil tablosu adı silinmez.

Sınır: içi boş ve varsayılan adlı (Layout1…) paftalar VoltCad'de gösterilmez. DXF yamasında dosyada kalırlar; tam yeniden yazımda ve DWG
dönüştürmesinde sayfa ayarlarıyla birlikte düşerler.

## Dinamik bloklar

VoltCad dinamik blok parametrelerini düzenlemez, ama korur: değerlendirme grafiği, parametre ve eylem nesneleri, `INSERT` temsil verisi
ve anonim örneğin (`*U12`) kaynak bloğa bağı. Örnek taşınınca ya da döndürülünce bağ kopmaz.
Tanımdan bir nesne silinirse o nesne görünürlük ve eylem listelerinden de çıkarılır; geri kalan parametreler korunur. Kullanılmayanları
temizleme, örneği duran kaynak bloğu silmez.

Örnek, Özellikler paletinde, hızlı seçimde, `COUNT` sayımında ve metrajda kaynak bloğun adıyla görünür. Önceki sürümler bu örnekleri
sayımın ve metrajın dışında bırakıyordu.

| Kayıt yolu | Dinamik blok |
|---|---|
| DXF açıp DXF kaydetmek | Korunur |
| DWG'yi yerinde kaydetmek | Korunur (desteklenmeyen değişiklikte yerinde kayıt reddedilir) |
| DWG R2000'e dönüştürmek | Görünüm ve kaynak ad korunur; parametreler kaybolur, kayıp raporunda sayılır |
| DWG açıp DXF kaydetmek | Aynı: LibreDWG bu nesneleri okuyamaz |

## Katman, blok ve pafta eklenti verisi

Katman, blok kaydı ve paftaya başka uygulamaların bağladığı XDATA ve sözlük/XRECORD verileri DWG'den de okunur ve yazılır.
Okunamayan parçalar kayıp raporunda sayılır (R2007+ DWG'de LibreDWG'nin boş döndürdüğü XDATA metinleri dahil: bozuk veri yazılmaz).

## Katman durumu düzeltmesi (DXF)

LibreDWG, DXF'teki katman bayraklarını yanlış okuyordu: kilitli katman kilitsiz, kapalı katman açık, "yeni pencerede donuk" katman kapalı
geliyor, kapalı katmanın rengi bozuluyordu. Bu alanlar artık doğrudan dosya metninden alınır (`src/plot/layerprops.js`).

## Kod

| Dosya | Görev |
|---|---|
| `src/dxf/x2scan.js` | DXF metninden ve libredwg'den okuma |
| `src/dxf/x2model.js`, `src/dxf/effname.js` | Belge modeline uygulama; etkin blok adı |
| `src/dxf/x2write.js` | Yama ve tam yazım |
| `src/dxf/x2prune.js` | Silinen nesneleri dinamik blok kayıtlarının listelerinden çıkarma |
| `src/vplayers.js`, `src/ext/vplayer.js` | Pencere katmanları: mantık; komut ve panel |
| `src/ext/uyum2a.js` | Yükleme, `.vcad` ve katman adı bağlantıları |
| `src/dwg/r2000.js`, `src/dwg/r2000spec.js`, `src/dwg/forkfix.js` | DWG yazımı; WASM yazıcının attığı XRECORD gruplarının onarımı |

## Doğrulama

<!-- geliştirici -->`tests/u2-10a-uyum.test.js`, `tests/u2-10a-dwg.test.js` ve `tests/u2-10a-inceleme.test.js`.<!-- /geliştirici --> Pencere katmanı, sıra tablosu, adlı sayfa ayarı ve dinamik blok sınamaları
**sentetik** dosyayla yapıldı; depodaki örnek çizimlerde bu yapılar yok (yalnız pafta sayfa ayarları ve katman sözlükleri var). Yazılan
DWG dosyaları LibreDWG ile geri okundu. Sonuçlar AutoCAD'de açılarak denenmedi.
