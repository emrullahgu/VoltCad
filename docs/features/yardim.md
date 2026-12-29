# Yardım penceresi ve hata açıklamaları

**Dosyalar:** `src/ext/help.js` (pencere), `src/help/shortcuts.js` (kısayol ve kısaltma tabloları), `src/help/acad.js` (AutoCAD'den gelenler), `src/help/openerror.js` (açılamayan dosya), `src/help/howto.js` (nasıl yapılır), `src/help/advice.js` (iletilere yapılacak iş eki). Test: `tests/yardim-ornek.test.js`; belge ile programın uyumu: `tests/bulgu-belge.test.js`, `tests/bulgu-belge-pencere.test.js`.

**Komutlar:** `HELP` / `YARDIM` / `?` ya da **F1**, `AUTOCADREHBERI`. Yardım metinlerinde arama: `YARDIMARA`<!-- geliştirici --> ([agent-docs-help.md](agent-docs-help.md))<!-- /geliştirici -->.

- **Başlangıç:** fare, seçim ve koordinat girişinin özeti; yardımda arama, örnek çizimler ve hızlı tur düğmeleri.
- **Nasıl yapılır?:** günlük işlerin adımları ve komut düğmeleri ([nasil-yapilir.md](nasil-yapilir.md)<!-- geliştirici -->; kaynak `src/help/howto.js`<!-- /geliştirici -->). `YARDIMARA` sorguya uyan işleri en üstte gösterir.
- **Sayfayı okuma:** arama sonucunun başlığına basınca sayfanın tamamı aynı pencerede açılır ve bulunan bölüme gelir. "Sayfada ara" kutusu geçen yerleri işaretler (Enter: sonraki, Shift+Enter: önceki), sayfalar arasındaki bağlantılar aynı pencerede açılır, "Geri" önceki sayfaya ya da sonuçlara döner. Metin seçilip kopyalanabilir. Sayfalar Türkçedir. Tarayıcıda çalışan sürümde sayfa açılırken internet bağlantısı gerekir; masaüstünde gerekmez.
- **Etkin komut:** F1'e bir komut sürerken basılırsa pencere komutun adlarını, o anki istemi ve "Bu komutu yardımda ara" düğmesini gösterir. Düğme komutun belgede geçen adını arar; komutu anlatan bölümler önde gelir. Pencere ve "Yardımda ara", "Kısayolları değiştir" düğmeleri komutu iptal etmez; `'HELP` şeffaf komut olarak da yazılabilir.
- **Kısayollar:** liste elle yazılmaz. Yerleşik, değiştirilmiş (CUI) ve kullanıcının eklediği kısayollar ile etkin kısaltma tablosundan (acad.pgp ve kullanıcı) üretilir. Programda karşılığı olmayan kısaltma gösterilmez. Arama aksansız çalışır: "cizgi" yazınca "Çizgi" bulunur.
- **AutoCAD'den gelenler:** aynı çalışanlar, farklar, adı farklı komutlar ve karşılığı olmayanlar ([autocadden-gelenler.md](autocadden-gelenler.md)).

## Açılamayan dosya

Hata iletisi nedenin yanında yapılacak işi de söyler. Dosyanın ilk baytlarına bakılır: boş dosya, web sayfası, zip arşivi, uzantısı yanlış DWG ya da DXF, DWG olmayan içerik, R14 öncesi DWG, daha yeni sürümde kaydedilmiş proje, bozuk DWG / DXF / VCAD. Uzantısı tanınmayan dosyada (`.bak`, `.sv$`, `.dwt`) içerik DWG, DXF ya da VoltCAD projesiyse uzantının neye çevrileceği yazılır.

## Sınırlar

- Aramada sonuçlar uygunluk sırasındadır: komut adı arandıysa önce komutun kendi sayfası, sonra o komutla yapılan işler (Nasıl yapılır?), sonra komutu anan sayfalar gelir.
- Hesap penceresi (PANO, SEMAURET …) açıkken F1 yardım aramasını onun üstünde ayrı pencerede, son çalıştırılan komutun adıyla açar; hesap penceresi ve yazılanlar durur. Yardım penceresi açıkken F1 ikincisini açmaz. Komutu anlatan sayfa bulunursa doğrudan o sayfa gelir; "Geri" arama sonuçlarına döner.
- Ücretsiz web görüntüleyicide bu pencere, örnekler ve tur yoktur; onun üst çubuktaki **?** düğmesiyle açılan kendi kısa yardımı vardır.
- "Nasıl yapılır?" adımlarındaki komut adları Türkçe ya da İngilizce kısa biçimdedir; her iki ad da çalışır.
- Pencerenin görünümü gerçek tarayıcıda ve Electron'da denenmemiştir.
