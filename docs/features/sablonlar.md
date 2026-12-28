# Çizim şablonları (NEW, QNEW, SAVETEMPLATE, TEMPLATES)

**Dosyalar:** `src/templates.js` (saf mantık), `src/ext/templates.js` (pencereler, komutlar), `src/main.js` `newDrawing(tpl)`. Test: `tests/sablonlar.test.js`.

| Komut | Takma ad | Ne yapar |
|---|---|---|
| NEW (Ctrl+N) | `YENİ` | Şablon penceresi: boş metrik (mm), boş inç, listedeki şablonlar ya da dosyadan ekleme |
| QNEW, sekme çubuğundaki +, başlangıç ekranındaki "Boş çizim" düğmesi | `HIZLIYENİ` | Varsayılan şablonla sormadan yeni çizim; varsayılan seçilmediyse boş metrik çizim |
| SAVETEMPLATE | `ŞABLONKAYDET` | Açık çizimi şablon olarak kaydeder (DXF 2004–2018 ya da .vcad), listeye ekler, istenirse varsayılan yapar. Biçimin taşıyamadığı veri varsa yazmadan önce sorulur |
| TEMPLATES | `ŞABLONLAR` | Listeyi yönetir: ekle, varsayılan yap, listeden kaldır (dosya silinmez) |

- Şablon olabilen dosyalar: `.dwt`, `.dxf`, `.vcad`, `.dwg`. Tür uzantıdan değil içerikten anlaşılır.
- Şablondan açılan çizim "Yeni çizim" adını alır ve şablon dosyasına bağlanmaz: ilk kayıtta ad sorulur, biçim `SAVEFORMAT`'tır, şablonun üzerine yazılmaz; çizim kendi belge kimliğini alır, `.vcad` şablonunun VoltCAD Bulut bağı taşınmaz. Katmanlar, stiller, bloklar, paftalar, birimler ve nesneler gelir. Şablonda olup seçilen biçimde yazılamayan kayıtlar (boş pafta, veri tablosu…) DXF şablonunda kayıtta bildirilir.
- `.dwt` dosyası Aç ile ya da sürükleyip bırakarak açılırsa yeni çizim oluşturulur.
- Varsayılan şablon okunamazsa (silinmiş, ağ yok) uyarı verilir ve şablon penceresi açılır; sessizce boş çizim açılmaz.
- `FILEDIA` = 0: NEW dosyayı komut satırından sorar. Enter varsayılan şablondur, `.` boş çizim. Aynı adlı birden çok şablon varsa hiçbiri seçilmez; tam yollar gösterilir ve yol istenir.
- `QNEWTEMPLATE` (salt okunur) varsayılan şablonun adını verir; Seçenekler > Aç ve kaydet'te görünür.

Masaüstünde liste yalnız dosya yolunu tutar ve şablon her seferinde yolundan okunur; ağdaki ortak şablon güncel kalır. Tarayıcıda şablonun bir kopyası o tarayıcıda saklanır. Hiçbir şablon dışarı gönderilmez.

## Sınırlar
- Projede fiyat listesi, keşif ya da hak ediş verisi varsa `.vcad` şablona yazılmaz; pencere söyler, istenirse bırakılır (bkz. [PROJEPAKET](projpack.md)).
- `.dwt` yazılmaz; şablon DXF ya da .vcad olarak kaydedilir. `.dwt` okumanın kapsamı DWG okuma ile aynıdır.
- Uygulamayla hazır antetli şablon gelmez.
- Komut satırında yazılan yol masaüstünde yalnız daha önce seçilmiş bir dosyaysa okunur.
- Görüntüleyicide şablon yoktur.
