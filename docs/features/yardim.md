# Yardım penceresi ve hata açıklamaları

**Dosyalar:** `src/ext/help.js` (pencere), `src/help/shortcuts.js` (kısayol ve kısaltma tabloları), `src/help/acad.js` (AutoCAD'den gelenler), `src/help/openerror.js` (açılamayan dosya). Test: `tests/yardim-ornek.test.js`.

**Komutlar:** `HELP` / `YARDIM` / `?` ya da **F1**, `AUTOCADREHBERI`. Yardım metinlerinde arama: `YARDIMARA` ([agent-docs-help.md](agent-docs-help.md)).

- **Başlangıç:** fare, seçim ve koordinat girişinin özeti; yardımda arama, örnek çizimler ve hızlı tur düğmeleri.
- **Kısayollar:** liste elle yazılmaz. Yerleşik, değiştirilmiş (CUI) ve kullanıcının eklediği kısayollar ile etkin kısaltma tablosundan (acad.pgp ve kullanıcı) üretilir. Programda karşılığı olmayan kısaltma gösterilmez. Arama aksansız çalışır: "cizgi" yazınca "Çizgi" bulunur.
- **AutoCAD'den gelenler:** aynı çalışanlar, farklar, adı farklı komutlar ve karşılığı olmayanlar ([autocadden-gelenler.md](autocadden-gelenler.md)).

## Açılamayan dosya

Hata iletisi nedenin yanında yapılacak işi de söyler. Dosyanın ilk baytlarına bakılır: boş dosya, web sayfası, zip arşivi, DWG olmayan içerik, R14 öncesi DWG, bozuk DWG / DXF / VCAD.

## Sınırlar

- Pencere açıkken F1 ikinci bir yardım penceresi açmaz; komuta özgü yardım yoktur.
- Web görüntüleyicide yardım penceresi, örnekler ve tur yoktur.
- Pencerenin görünümü gerçek tarayıcıda ve Electron'da denenmemiştir.
