# Komut satırı: otomatik tamamlama, AutoCorrect, geçmiş ve günlük

Kod: `src/cmdline/autocomplete.js` (saf mantık: dizin, sıralama, Damerau-Levenshtein, AutoCorrect belleği, geçmiş, günlük biçimi) · `src/ext/cmdline.js` (öneri listesi, F2 penceresi, INPUTSEARCHOPTIONS, LOGFILEON) · `electron/ipc/cmdlog.cjs` (masaüstü günlük dosyası) · `src/main.js` (komut satırı tuşları `app.cmdline`'a gider) · testler `tests/u1-tamamla.test.js`. Plan: `docs/arastirma/2026-12-21-urunlesme-plani.md` §3 "Komut satırı ve klavye", §8.1 Ü1.4.

Komut satırı AutoCAD'deki gibi yazarken öneri verir. Yanlış yazılan komutu düzeltir. Önceki komutları ve girdileri hatırlar. Tüm geçmiş F2 ile açılan pencerede durur.

## Öneriler

Komut satırına yazmaya başlayınca liste açılır. Liste şunları içerir:

- **Komutlar ve takma adlar.** Çekirdek komutlar, eklenti komutları, ALIASEDIT takma adları. Türkçe adlar da (`ÇİZGİ`, `cizgi`, `CİZ`) aynı komutu bulur.
- **LISP komutları.** Yüklü `C:` işlevleri (`(defun c:PRIZSAY …)` → `PRIZSAY`).
- **Sistem değişkenleri.** `ORTH` → `ORTHOMODE`. Aynı adlı komut varsa yalnız komut görünür.
- **İçerik.** Çizimdeki bloklar ve katmanlar. Blok önerisini seçmek bloğu ekler. Katman önerisini seçmek onu geçerli katman yapar (AutoCAD içerik araması gibi).

Eşleşme sırası:

1. Tam ad (`L` → ÇİZGİ).
2. Başı tutan ad (`CI` → CIRCLE, CIZGI).
3. Ortada geçen ad (`SPACE` → PSPACE, MSPACE). Bu arama AutoCAD'deki gibi INPUTSEARCHOPTIONS'taki "Orta-dize araması" ayarıyla açılır/kapanır (varsayılan açık).
4. Açıklamada geçen sözcük (`kopyala` → COPY).
5. Yazım düzeltmesi (aşağıya bakın).

Aynı sırada olanlar **kullanım sıklığına** göre dizilir. En çok kullandığınız komut en üste gelir. Sonra komut, LISP, değişken, blok, katman sırası; sonra kısa ad gelir.

### Tuşlar

- **Yukarı / Aşağı**: liste açıkken öneriler arasında gezinir. Seçilen öneri satıra yazılır.
- **Tab**: seçili öneriyi satıra yazar. Art arda Tab sıradaki öneriye geçer (Shift+Tab geri).
- **Enter / Boşluk**: yazılan tam bir komut, takma ad ya da değişken adıysa o çalışır. Değilse listedeki seçili öneri çalışır. Yazılan bir iş ya da nesne adıysa (`MLINE`) ortadan eşleşen komut başlatılmaz, o işin komutu söylenir.
- **Satır içi tamamlama**: `COP` yazınca en üstteki önerinin kalanı seçili olarak eklenir (`COP|Y`). Enter ya da Boşluk kabul eder. Yazmayı sürdürmek seçili kısmı siler. Geri silme tamamlamayı kaldırır.
- **Esc**: listeyi ve satırı temizler.
- Fare ile öneriye tıklamak onu çalıştırır.

Komut içindeyken (nokta, mesafe istemi) liste açılmaz. Yalnız ad bekleyen istemlerde açılır. Şimdilik bu `CLAYER` istemidir: katman adları önerilir. Eklenti araçları `tool.complete = 'layer'` (ya da `'block'`, dizi) ile kendi istemlerinde içerik önerisi açabilir.

## AutoCorrect (yazım düzeltmesi)

Yazılan ad hiçbir şeyle eşleşmezse liste **"Bunu mu demek istediniz?"** başlığıyla düzeltmeleri gösterir. Uzaklık Damerau-Levenshtein ile ölçülür. İki harfin yer değiştirmesi tek hatadır: `LIEN` → LINE, `CIRLCE` → CIRCLE. Üç harften kısa girdiye düzeltme önerilmez. 3–5 harfte bir, daha uzunda iki hataya izin verilir.

Aynı yazım hatası için aynı düzeltme **3 kez** seçilince VoltCAD bunu öğrenir. Sonra öğrenilen düzeltme listede en üste gelir (en yakın aday başka olsa da: `LIEN` için LEN öğrenildiyse LINE'dan önce) ve Enter onu çalıştırır. Liste kapalıyken yazım hatası Enter ile kendiliğinden düzelir ve `LIEN → LEN (otomatik düzeltme)` iletisi çıkar. Eşik INPUTSEARCHOPTIONS'ta değişir.

Liste kapalıyken (AUTOCOMPLETEMODE = 0) bilinmeyen komut iletisine öneriler eklenir: `Bilinmeyen komut: "LIEN". Bunu mu demek istediniz: LINE?`

## INPUTSEARCHOPTIONS

`INPUTSEARCHOPTIONS` (`TAMAMLAMAAYAR`) AutoCAD'deki "Input Search Options" penceresini açar:

- Otomatik tamamlama açık/kapalı, satır içi tamamlama, öneri listesi, tür etiketi, gecikme (AUTOCOMPLETEMODE ve AUTOCOMPLETEDELAY'i değiştirir).
- Orta-dize araması (AutoCAD'deki gibi AUTOCOMPLETEMODE biti değil, bu pencerenin ayarı).
- Kullanım sıklığına göre sıralama.
- AutoCorrect açık/kapalı ve "kaç kez seçilince kendiliğinden düzeltilsin" (1–10, varsayılan 3).
- Aranacak kaynaklar: sistem değişkenleri (AUTOCOMPLETEMODE 16 bitiyle eşlenir), bloklar, katmanlar.
- Öğrenilen düzeltmelerin listesi. Her biri ayrı silinebilir.
- Kullanım sayılarını ve geçmişi sıfırlama.

## Geçmiş (Yukarı/Aşağı)

- Boştayken **Yukarı** son komutları geri getirir (en yeni önce). **Aşağı** yeniye döner; sonunda yazmakta olduğunuz satır geri gelir.
- Komut içindeyken Yukarı/Aşağı o ana kadar yazılan **girdileri** (koordinat, mesafe, seçenek) getirir. Bu liste CMDINPUTHISTORYMAX kadar uzun olur (varsayılan 20; 0 kapalı).
- Araç çubuğu, menü ve kısayolla başlatılan komutlar da geçmişe girer.
- Tuval odaktayken Yukarı/Aşağı komut satırına geçer ve geçmişi getirir.
- Geçmiş tarayıcı deposunda kalıcıdır (en çok 100 komut). Uygulama kapanınca kaybolmaz.

## F2 komut geçmişi penceresi

**F2** (ya da `TEXTSCR`, `KOMUTGECMISI`) bu oturumun tüm komut geçmişini açar. Pencerede şunlar satır satır durur:

- istem ve yazılan girdi: `ÇİZGİ — Sonraki noktayı belirtin veya [Geri al]: @10<0`,
- araç çubuğundan başlatılan komut: `Komut: _LINE`,
- iletiler (LIST, DIST sonucu, hatalar kırmızı).

Metin seçilip kopyalanabilir. Üstteki kutu Türkçe duyarsız arar (`cizgi` = ÇİZGİ) ve eşleşen satırları gösterir. **Kopyala** düğmesi ya da `COPYHIST` tüm geçmişi panoya alır. F2, Esc ya da `GRAPHSCR` pencereyi kapatır. Pencere en çok 5000 satır tutar.

Komut satırının hemen üstünde son **3 satır** görünür (CLIPROMPTLINES; 0 kapalı). Bu satırlar bir süre sonra solar; yeni satır gelince yeniden görünür.

## Komut günlüğü (LOGFILEON / LOGFILEOFF)

`LOGFILEON` (`GUNLUKAC`) komut geçmişini bir dosyaya yazmaya başlar. `LOGFILEOFF` (`GUNLUKKAPAT`) durdurur. Ayar LOGFILEMODE'da saklanır ve sonraki açılışta sürer. Her oturum bir başlık satırıyla başlar: `[ VoltCAD - 22.12.2026 14:05:09 - pano.dwg ]`.

- **Masaüstü**: dosya kullanıcı veri klasöründe, `logs/<çizim adı>.log` (LOGFILEPATH, LOGFILENAME salt okunurdur). Satırlar toplu yazılır (1,5 sn). Dosya 16 MB'ı aşınca `<ad>.old.log` olarak saklanır ve yenisi başlar. Uygulama dosya yolunu değiştiremez; yalnız çizim adından güvenli bir dosya adı üretilir.
- **Web**: günlük tarayıcı deposunda tutulur (en çok 512 KB). F2 penceresindeki **Günlük** düğmesi onu `.log` dosyası olarak kaydeder.

## Değişkenler

| Değişken | Anlamı | Varsayılan |
|---|---|---|
| AUTOCOMPLETEMODE | AutoCAD bitleri: 1 açık, 2 satır içi tamamlama, 4 liste, 8 tür etiketi, 16 sistem değişkenleri hariç, 32 gecikmeli | 15 |
| AUTOCOMPLETEDELAY | Liste gecikmesi (sn, 32 biti açıkken). Liste görünmeden Enter yazılanı olduğu gibi çalıştırır | 0,3 |
| CLIPROMPTLINES | Komut satırının üstündeki geçmiş satırı | 3 |
| CMDINPUTHISTORYMAX | Komut içi girdi geçmişi | 20 |
| LOGFILEMODE | Komut günlüğü (1 açık) | 0 |
| LOGFILEPATH | Günlük klasörü (salt okunur) | — |
| LOGFILENAME | Günlük dosyası adı (salt okunur) | — |

## Gizlilik

Geçmiş, kullanım sayıları, öğrenilen düzeltmeler ve ayarlar yalnız bu cihazın tarayıcı deposundadır (`voltcad.history`, `voltcad.history.input`, `voltcad.cmdusage`, `voltcad.autocorrect`, `voltcad.inputsearch`, web günlüğü `voltcad.cmdlog`). Hiçbiri ağa gönderilmez. İnceleme modunda bu komutlar çalışır; belgeyi değiştirmezler.

## Geliştirici için

- `app.cmdline` (src/ext/cmdline.js): `keydown(e)` true dönerse tuş işlenmiştir; `accept()` false dönerse öneri kendisi çalışmıştır (blok ekleme, katman), form gönderilmez; `hide()`; `state()` (testler).
- `editor.run` sarılır: her çalışan komut kullanım sayısını artırır. Yazılmayan komutlar (araç çubuğu) geçmişe ve günlüğe `_AD` olarak girer.
- `app.prompt` sarılır: istem değişince yanıtlanmamış önceki istem günlüğe yazılır. İletiler `#toast` öğesinden okunur.
- Saf işlevler: `buildIndex`, `suggest`, `corrections`, `damerau`, `learnCorrection`, `autoCorrected`, `pushHistory`, `historyStep`, `searchLines`, `logHeader`, `logBaseName`.

## Sınırlar

- Komut satırını gizleme (Ctrl+9), yüzdürme ve yapıştırma: [dock](dock.md).
- Komut içi girdi geçmişi istem türüne göre ayrılmaz (AutoCAD nokta ve mesafe girdilerini ayrı tutar).
- İçerik aramasında tarama desenleri, yazı ve ölçü stilleri yok.
- Liste satırında simge yerine kısa tür etiketi gösterilir.
- Etkin komut sırasında yazılan şeffaf komutlar (`'Z`) listede önerilmez; tam adı ya da kısaltması yazılınca çalışır ([pgp.md](pgp.md)).
