# Yardım penceresi ve hata açıklamaları

**Dosyalar:** `src/ext/help.js` (pencere), `src/help/shortcuts.js` (kısayol ve kısaltma tabloları), `src/help/acad.js` (AutoCAD'den gelenler), `src/help/openerror.js` (açılamayan dosya), `src/help/howto.js` (nasıl yapılır), `src/help/advice.js` (iletilere yapılacak iş eki). Test: `tests/yardim-ornek.test.js`, `tests/yardim-ornek-komut.test.js`.

**Komutlar:** `HELP` / `YARDIM` / `?` ya da **F1**, `AUTOCADREHBERI`. Yardım metinlerinde arama: `YARDIMARA` ([agent-docs-help.md](agent-docs-help.md)).

- **Başlangıç:** fare, seçim ve koordinat girişinin özeti; yardımda arama, örnek çizimler ve hızlı tur düğmeleri.
- **Nasıl yapılır?:** günlük işlerin adımları ve komut düğmeleri ([nasil-yapilir.md](nasil-yapilir.md); kaynak `src/help/howto.js`). `YARDIMARA` sorguya uyan komutları (ad, kısaltma, menü adı) ve işleri en üstte gösterir.
- **Etkin komut:** F1'e bir komut sürerken basılırsa pencere komutun adlarını, o anki istemi ve "Bu komutu yardımda ara" düğmesini gösterir. Pencere ve "Yardımda ara", "Kısayolları değiştir" düğmeleri komutu iptal etmez; `'HELP` ya da `'?` şeffaf komut olarak da yazılabilir.
- **Kısayollar:** liste elle yazılmaz. Yerleşik, değiştirilmiş (CUI) ve kullanıcının eklediği kısayollar ile etkin kısaltma tablosundan (acad.pgp ve kullanıcı) üretilir. Programda karşılığı olmayan kısaltma gösterilmez. Arama aksansız çalışır: "cizgi" yazınca "Çizgi" bulunur.
- **AutoCAD'den gelenler:** aynı çalışanlar, farklar, adı farklı komutlar ve karşılığı olmayanlar ([autocadden-gelenler.md](autocadden-gelenler.md)).

## Bilinmeyen komut

Yazım hatasında yakın komutlar önerilir. AutoCAD'de olup burada adı farklı olan komutta (ör. `MLINE`) karşılığı, hiç olmayanda (ör. `HELIX`) bu durum yazılır ve öneri listesindeki benzer adlı komut Enter ile kendiliğinden çalışmaz (ok tuşu ya da Tab ile seçilebilir). Ötekilerde F1 önerilir.

## Açılamayan dosya

Hata iletisi nedenin yanında yapılacak işi de söyler. Dosyanın ilk baytlarına bakılır: boş dosya, web sayfası, zip arşivi, uzantısı yanlış DWG ya da DXF, DWG olmayan içerik, R14 öncesi DWG, daha yeni sürümde kaydedilmiş proje, bozuk DWG / DXF / VCAD. Uzantısı tanınmayan dosyada (`.bak`, `.sv$`, `.dwt`) içerik DWG, DXF ya da VoltCAD projesiyse uzantının neye çevrileceği yazılır.

## Sınırlar

- Pencere açıkken F1 ikinci bir yardım penceresi açmaz. Komut başına ayrı yardım sayfası yoktur; F1 ilgili belgeleri aratır.
- Web görüntüleyicide yardım penceresi, örnekler ve tur yoktur.
- "Nasıl yapılır?" adımlarındaki komut adları Türkçe ya da İngilizce kısa biçimdedir; her iki ad da çalışır.
- Pencerenin görünümü gerçek tarayıcıda ve Electron'da denenmemiştir.
