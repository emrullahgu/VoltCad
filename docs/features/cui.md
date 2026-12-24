# Arayüz özelleştirme (CUI)

Kod: `src/options/cui.js` (saf: model, çakışma, güvenli içe aktarma) · `src/ext/cui.js` (pencere, çalışma anı) · kısayol deposu ve makro çalıştırıcı `src/ext/palettes.js` · testler `tests/u5-secenek.test.js`, `tests/u5-secenek-dom.test.js`.

`CUI` (`OZELLESTIR`) pencereyi açar; `KISAYOL` doğrudan klavye sekmesine gider. `CUIEXPORT` ve `CUIIMPORT` dosyaya yazar / dosyadan alır. Değişiklikler **Uygula** ya da **Tamam** ile kaydedilir.

## Sekmeler

- **Klavye.** Alana tıklayıp tuşlara basın, komut ya da makro yazın, **Ata**. Tuş başka işteyse adı gösterilir ve **Üzerine yaz** çıkar. VoltCAD kısayolları (F8, Ctrl+F…) da değiştirilebilir; boş komut tuşu kapatır, **Geri al** ilk hâline döndürür. Esc, Enter, Boşluk, Del, Tab, oklar ile tarayıcı / sistem tuşları (Ctrl+C, Ctrl+W, F5…) değiştirilemez.
- **Fare.** Orta düğme (kaydırma `MBUTTONPAN 0` ile kapalıyken), orta düğmeye çift tık, 4. ve 5. düğme.
- **Çift tık.** Nesne türüne göre: yerleşik düzenleme, Özellikler paleti, hiçbir şey, makro. Makro nesne seçiliyken çalışır.
- **Sağ tık menüsü.** Boşta, seçim varken ve komut sürerken açılan menülerin öğeleri gizlenir, özel öğe eklenir. Komut menüsünde Enter ve İptal gizlenemez.
- **Araç çubuğu.** Sol çubuğun düğmeleri gizlenir, sıralanır; özel düğme eklenir.
- **Takma adlar ve aktarım.** PGP düzenleyicisi ([pgp](pgp.md)), dışa / içe aktarma, hepsini sıfırlama.

Makro yazımı: [palettes](palettes.md). Satır başına bir komut; seçenekler aynı satıra yazılır (`ZOOM E` ya da `^C^CZOOM;E`). Tek satırlık alanda satır sonu `⏎` ile gösterilir ve yazılır.

## İçe aktarma güvenliği

Dosyaya güvenilmez. İçe aktarma sırasında hiçbir şey çalıştırılmaz; önce ne ekleneceği, hangi tuşların kapatılacağı ve hangi öğelerin gizleneceği gösterilir.

- Makro yalnız var olan yerleşik komutlara bağlanabilir. Yüklü LISP komutları ve kullanıcının takma adları sayılmaz; varsayılan PGP adları (PR…) sayılır.
- Reddedilir: LISP ve DIESEL ifadesi, yinelenen makro (`*^C^C`), `C:` komutu, eklenti / betik / kural yükleyen, makro oynatan, güvenlik, gizlilik, hesap, bulut ve ajan komutları, bunları `SETVAR` ile değiştirmek.
- Birden çok adımlı makro yalnız tek tek onaylanırsa alınır.
- Palet öğesine bağlı kısayollar taşınmaz; onlar palet dosyasıyla taşınır.

## Saklama

Kullanıcı kısayolları `voltcad.shortcuts`, diğer özelleştirmeler `voltcad.cui` anahtarındadır. Bozuk kayıt temizlenerek okunur. İnceleme modunda özelleştirilmiş tuş, fare ve düğmeler çalışmaz.

## Sınırlar

- Üst menüler özelleştirilemez (şerit / menü düzeni ayrı iştir).
- AutoCAD `.cuix` / `.mnu` dosyası okunmaz.
- Ctrl+Alt birleşimleri AltGr ile çakıştığı için atanamaz.
