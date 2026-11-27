# VoltCAD Viewer

Tarayıcıda ve Windows'ta çalışan **DWG / DXF görüntüleyici ve revizyon editörü**. Proje kontrolü, ölçüm, revizyon işaretleme ve küçük düzeltmeler için tasarlandı.

- **Web:** GitHub Pages üzerinde yayınlanır, kurulum gerekmez. Dosyalar tarayıcıda işlenir, sunucuya yüklenmez.
- **Windows:** Aynı kod tabanından Electron ile derlenen masaüstü uygulaması (kurulum `.exe` + taşınabilir `.exe`). `.dwg` / `.dxf` dosya ilişkilendirmesi, çevrimdışı çalışma, doğrudan diske kaydetme.

## Özellikler

| Alan | Kapsam |
|---|---|
| Okuma | DWG (R14 – 2018+, LibreDWG/WASM), DXF (ASCII/binary) |
| Görüntüleme | LINE, ARC, CIRCLE, ELLIPSE, LWPOLYLINE/POLYLINE (bulge), SPLINE (NURBS), TEXT, MTEXT (satır kaydırma), INSERT (iç içe blok, dizi, öznitelik), DIMENSION, HATCH (desen çizgileri / dolgu), SOLID, LEADER, MLEADER, POINT, WIPEOUT, 3DFACE |
| Gezinme | Teker yakınlaştırma, orta tuş / Boşluk+sürükle kaydırma, dokunmatik iki parmak, tümünü göster |
| Seçim | Tık, pencere (sol→sağ), kesişen (sağ→sol), Shift ile ekle/çıkar, tutamaçla düzenleme |
| Çizim | Çizgi, polyline, dikdörtgen, daire, yazı |
| Revizyon | Revizyon bulutu, oklu revizyon notu (otomatik `REVİZYON` katmanı, kırmızı) |
| Düzenleme | Taşı, kopyala, döndür, sil, özellik paneli (katman, renk, koordinat, yarıçap, yazı, blok öznitelikleri), metin bul/değiştir, geri al/yinele (200 adım) |
| Ölçüm | Mesafe (ΔX, ΔY, açı), alan/çevre (nokta ile veya seçili kapalı polyline/daire), m² dönüşümü |
| Yakalama | Uç, orta, merkez, ekleme noktası; ORTHO (F8), ızgara (F7), OSNAP (F3) |
| Komut satırı | AutoCAD kısaltmaları (L, PL, REC, C, T, RC, N, M, CO, RO, E, DI, AA, Z), `x,y`, `@dx,dy`, `@L<açı`, doğrudan mesafe girişi |
| Katmanlar | Aç/kapa, kilitle, renk, geçerli katman, izole et, arama |
| Kayıt / çıktı | DXF (AutoCAD R12 — tüm CAD yazılımları açar), SVG, PNG (tüm çizim / görünüm), Yazdır / PDF (A3) |

### Bilinen sınırlamalar

- **DWG olarak kaydetme yoktur.** Düzeltilen çizim DXF olarak kaydedilir; AutoCAD'de açıp `SAVEAS` ile DWG yapılabilir.
- R12 DXF'te karşılığı olmayan nesneler (MTEXT, DIMENSION, HATCH, SPLINE, ELLIPSE, MLEADER, TABLE) kayıtta **çizgi + yazıya dönüştürülür**; tarama yalnız sınır olarak yazılır. Görüntülemede bu nesneler tam çizilir.
- Çizgi tipleri (kesik/noktalı) ve çizgi kalınlıkları ekranda düz ve ince çizilir.
- Yalnızca model alanı (Model Space) gösterilir; kâğıt alanı yerleşimleri (Layout) gösterilmez.
- Yazılar Arial ile çizilir; SHX yazı tiplerinin genişlikleri birebir aynı olmayabilir.
- 3D katı (3DSOLID), TOLERANCE ve ACAD_TABLE (blok karşılığı yoksa) gösterilmez.

## Geliştirme

```bash
npm install          # Electron ikilisini indirmek istemiyorsanız: ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm install
npm run dev          # http://localhost:5173
npm test             # DWG/DXF okuma, düzenleme ve DXF gidiş-dönüş testleri
npm run build        # dist/ (statik web sitesi)
npm run electron     # masaüstü uygulamasını yerelde çalıştır
npm run dist:win     # Windows kurulum dosyaları (Windows'ta çalıştırın) -> release/
```

## Yayınlama (GitHub)

1. **Web sitesi:** Depo ayarlarında *Settings → Pages → Build and deployment → Source: GitHub Actions* seçin. `main` dalına her gönderimde `Web sürümü (GitHub Pages)` iş akışı siteyi `https://<kullanıcı>.github.io/<depo>/` adresine yayınlar.
2. **Windows uygulaması:** Sürüm etiketi gönderin:
   ```bash
   git tag v0.1.0 && git push origin v0.1.0
   ```
   `Windows uygulaması` iş akışı `windows-latest` üzerinde derler ve kurulum dosyalarını *Releases* sayfasına ekler. Web sitesindeki **“Windows uygulamasını indir”** düğmesi otomatik olarak `releases/latest` sayfasına gider.

> Kurulum dosyası kod imzalı değildir; Windows SmartScreen ilk çalıştırmada uyarı verebilir (*Ek bilgi → Yine de çalıştır*). Kurumsal dağıtım için bir kod imzalama sertifikası (`CSC_LINK`, `CSC_KEY_PASSWORD` gizli değişkenleri) eklenebilir.

## Mimari

```
src/parser.worker.js   DWG/DXF ayrıştırma (LibreDWG WASM, Web Worker)
src/geometry.js        Varlık → çizim ilkelleri (tesselasyon, blok dönüşümleri, OCS)
src/document.js        Doküman modeli, katmanlar, geri al/yinele, rijit dönüşümler
src/renderer.js        Canvas 2D çizim motoru (renk gruplu toplu çizim, görünür alan kırpma)
src/editor.js          Seçim, yakalama, komutlar ve araçlar
src/dxfwriter.js       AutoCAD R12 DXF yazıcı (Türkçe karakterler \U+ kaçışı ile korunur)
src/exporters.js       SVG / PNG / yazdırma
electron/              Windows masaüstü kabuğu (app:// protokolü, dosya ilişkilendirme, IPC)
```

## Lisans

GPL-3.0-or-later. DWG okuma için kullanılan [LibreDWG](https://www.gnu.org/software/libredwg/) ve [@mlightcad/libredwg-web](https://github.com/mlightcad/libredwg-web) GPLv3 lisanslıdır. `samples/` altındaki örnek çizimler LibreDWG test verisidir.
