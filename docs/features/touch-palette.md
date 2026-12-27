# Dokunmatik komut paleti ve seçenek çipleri

Dalga 4, birim `dokunmatik-palet` (4B). Dayandığı birim: `dokunmatik-kabuk` (4A). Telefonda ve tablette komut adını ezbere bilmeden, klavye açmadan da komut seçmeyi ve komut seçeneklerine dokunmayı sağlar. Masaüstünde fare ile düzen değişmez.

## Ne gelir

| Özellik | Açıklama |
|---|---|
| Komut paleti | Aranabilir komut listesi. Komut adıyla (`L`, `ÇİZGİ`, `cizgi`) ya da açıklamayla (`daire`, `doğrusal ölçü`) bulunur. Çekirdek komutlar, eklenti komutları, "Araçlar" menüsü öğeleri, LISP `C:` komutları ve kullanıcı takma adları (ALIASEDIT) listelenir. |
| Seçenek çipleri | Etkin komutun istemindeki seçenekler (`[K=Kopya / R=Referans]`, `[Evet/Hayır] <Evet>`) komut satırının üstünde dokunulabilir düğme olur. Yanında her zaman **↵ Bitir** (Enter) ve **Esc İptal** çipleri vardır. |
| Palet düğmesi | Dokunmatik arayüzde komut satırının solunda `⌕` düğmesi paleti açar. |

## Komutlar ve değişken

| Komut | Ne yapar |
|---|---|
| `KOMUTARA` / `KOMUTPALETI` / `CMDPALETTE` | Komut paletini açar (her düzende, masaüstünde de). |

| Değişken | Değer |
|---|---|
| `VCOPTCHIPS` | Seçenek çipleri ve palet düğmesi: 0 otomatik (yalnız dokunmatik arayüzde, `body.touch-ui`), 1 her zaman, 2 hiçbir zaman. Kullanıcı tercihidir, tarayıcıda saklanır. |

## Arama

### Türkçe normalizasyon

Arama metni ve komut adları/açıklamaları aynı biçimde katlanır (`foldTr`, `src/touch/palette.js`):

- `İ`, `I`, `ı`, `i` → `i`. Böylece `IŞIK`, `ışık`, `isik`, `İŞİK` aynıdır. Kullanıcı ASCII klavyeyle yazabildiği için `I` hem `ı` hem `i` sayılır.
- `ç → c`, `ğ → g`, `ö → o`, `ş → s`, `ü → u`.
- Aksanlar atılır (`â`, `î`, `û`, `é` …; Unicode NFD + birleşik işaret silme). `kâr` = `kar`.
- JavaScript tuzakları giderilir: `'İ'.toLowerCase()` iki karakter (`i` + U+0307) verir, katlama tek `i` verir. Ayrık yazılmış `I` + U+0307 önce NFC ile birleştirilir.
- Yerel ayardan bağımsızdır (`toLocaleLowerCase` kullanılmaz). Aynı girdi her makinede ve her arayüz dilinde aynı sonucu verir.

Açıklamalar hem arayüz dilinde hem Türkçe kaynak metniyle aranır. İngilizce arayüzde `circle` da `daire` de Daire komutunu bulur.

### Puanlama

Sorgu sözcüklere bölünür. Her sözcük girdide bir yerde eşleşmelidir. Puanlar toplanır:

| Eşleşme | Puan |
|---|---|
| Takma ad tam eşleşme (`OLC`) | 100 |
| Takma ad öneki (`OLCU…`) | 80–88 (önek ne kadar uzunsa o kadar yüksek) |
| Açıklamanın ilk sözcüğünün öneki | 65 |
| Açıklamadaki herhangi bir sözcüğün öneki | 60 |
| Açıklama içinde alt dizgi (≥ 2 harf) | 40 |
| Takma ad içinde alt dizgi (≥ 2 harf) | 35 |
| Harfler sırasıyla geçiyor (alt dizi, ≥ 2 harf) | 10 |

### Sıralama (tutarlı)

Sıralama tamamen belirlenimcidir. Girdi tablolarının sırası, karıştırma ya da yineleme sonucu değiştirmez:

1. puan (yüksek önce),
2. son kullanım sırası (yalnız eşit puanda; son kullanılan bir komut daha iyi eşleşen komutu geçemez),
3. ana ad uzunluğu (kısa önce),
4. katlanmış ana ad (kod birimi sırası, yerelden bağımsız),
5. girdi kimliği.

Boş sorguda önce son kullanılanlar (kullanım sırasıyla), ardından bütün komutlar ana ada göre alfabetik gelir. En fazla 50 sonuç gösterilir.

Son kullanılanlar yalnız tarayıcı deposunda (`voltcad.touchpalette.recent`, en fazla 12 komut kimliği) tutulur. Çizim verisi içermez ve makineden çıkmaz.

## İnceleme modu

İnceleme modunda paletten düzenleme komutları süzülür. Politika **varsayılan RET**'tir. Yalnız salt okunur komutlar listelenir:

`zoomext` (Tümünü göster), `view3d` (3B görünüm), `dist` (Mesafe), `area` (Alan), `areapick` (İç noktadan alan), `idpoint` (ID), `list` (LIST), `cshow` (kısıtlama çubuğu), `qselect` (hızlı seçim), `touchpalette`, `touchui`, `touchaudit`.

Eklenti komutları, menü öğeleri ve LISP komutları açıkça izin verilmedikçe gizlenir. `MEASURE` / `OLCUBOL` adına rağmen çizime nokta koyar, listede yoktur. Gizlenen komut sayısı palet altında yazılır. Palet dışından gelen bir çalıştırma isteği de (`runEntry`) aynı denetimden geçer.

<!-- geliştirici -->

**inceleme-modu birimi (4C) için sözleşme:**

- İnceleme modu açıkken `document.body` üzerinde `review-mode` sınıfı bulunur **ya da** `VCREVIEW` sistem değişkeni 1'dir. Palet ikisinden birine bakar. Değişken inceleme-modu biriminde tanımlanır.
- Ek izin ve yasaklar `setPaletteReviewPolicy({allow, deny})` ile verilir (`src/ext/touchpalette.js`). Araç adı, takma ad ya da girdi kimliği kabul edilir; yasak her zaman izinden önce gelir. Menü ve LISP girdileri yalnız kimlikleriyle (`menu:…`, `lisp:…`) izinlenir.
- Komut satırına doğrudan yazılan komutların engellenmesi inceleme-modu biriminin işidir. Palet yalnız kendi listesini ve kendi çalıştırma yolunu süzer.

<!-- /geliştirici -->

## Seçenek çipleri

Komut istemi (`#cmdPrompt`) her değiştiğinde köşeli parantezli gruplar çözülür (`parsePromptOptions`):

| İstem biçimi | Çipler |
|---|---|
| `[K=Kopya / R=Referans]` | K Kopya, R Referans |
| `[E=Evet / H=Hayır] <H>` | E, H (H varsayılan, çerçeveli) |
| `[Seç(S)/Geri al(U)] <Seç>` | S, U (S varsayılan) |
| `[Evet/Hayır] <Evet>` | Evet, Hayır |
| `[E=Evet H=Hayır] <Hayır>`, `[P=Polyline Ç=Çerçeveler] <Polyline: Enter>` | E, H / P, Ç: boşlukla ayrılmış seçenekler; varsayılan etiketle ya da `:` öncesiyle eşleşir |
| `[R=yarıçap, P=polyline, şu an R=5]` | R, P: virgülle ayrılmış; anahtarla başlamayan virgül parçası (`şu an …`) nottur, çip olmaz |
| `[I=içten (varsayılan), C=dıştan]` | I (varsayılan), C: `(varsayılan)` etiketten atılır; arayüz dilinin karşılığı da (`t('varsayılan')`) tanınır |
| `[D=Dünya, Ö=Önceki, N=Nesne, Z<açı>=Z ekseni etrafında döndür]` | D, Ö, N, Z (Z önek çipi) |
| `[A=açı, şu an 0°]`, `[B=blok/sembol]` | A (açı), B (blok/sembol: ardından anahtar gelmeyen eğik çizgi etiketin parçası) |
| `[İ<iç çap> / D<dış çap>]` | İ, D: **önek** çipi. Dokununca harf komut satırına yazılır, değer klavyeyle tamamlanır. |

Diğer çiplere dokunmak, o harfi komut satırına yazıp Enter'a basmakla aynıdır (`editor.input`). Birim parantezleri (`[m]`, `[A]`, `[kVA]`, `[W/m²]`, `[h/yıl]`) çip sayılmaz. Düz sözcük grubu en az iki seçenek ister ve her seçenek büyük harfle başlayan bir sözcük olmalıdır. Bir parça çözülemezse grubun tamamı atlanır; `[A/A]` gibi yinelenen düz sözcükler de atlanır. Çevrilmiş istemler (`[C=Copy / R=Reference]`) de aynı kurallarla çözülür.

## Erişilebilirlik

- **WAI-ARIA APG Combobox** (liste açılır kutulu birleşik kutu) deseni, `<dialog>` içinde. Girdi `role="combobox"`, `aria-autocomplete="list"`, `aria-expanded`, `aria-controls` ve `aria-activedescendant` taşır. Liste `role="listbox"`, öğeler `role="option"` ve `aria-selected` taşır (WCAG 2.2 4.1.2).
- **Klavye** (WCAG 2.2 2.1.1): ↓/↑ seçimi gezdirir (başa döner), PageDown/PageUp 8 adım atlar, Enter çalıştırır. Esc önce yazıyı siler, yazı boşsa paleti kapatır. Odak kapanınca çağrıldığı yere ya da tuvale döner. Palet `KOMUTARA` komutuyla klavyeden açılır.
- Sonuç sayısı ve inceleme modu notu `aria-live="polite"` bölgesinde okunur.
- Çip şeridi `role="toolbar"`, her çipin erişilebilir adı "etiket (anahtar)" biçimindedir. Varsayılan seçenek `aria-describedby` ile duyurulur.
- Bütün dokunma hedefleri (palet öğeleri, çipler, düğmeler) en az 44 × 44 px'tir (WCAG 2.2 2.5.5 / 2.5.8).

## Dosyalar

| Dosya | İçerik |
|---|---|
| `src/touch/palette.js` | Saf mantık (DOM yok): Türkçe katlama, girdi kurma, puanlama, tutarlı sıralama, inceleme süzgeci, seçenek çipi ayrıştırma, son kullanılanlar. |
| `src/ext/touchpalette.js` | Palet diyaloğu, çip şeridi, palet düğmesi, komut ve değişken kaydı, kendi CSS'i (`<style id="touch-palette-css">`, `touch-css`'in ardına). |
| `tests/touch-palette.test.js` | Normalizasyon, arama, sıralama tutarlılığı, inceleme süzgeci, çip ayrıştırma, DOM'suz yükleme, ARIA öznitelikleri, İngilizce katalog. |
| `src/locales/<dil>/w4b-dokunmatik-palet.json` | Metinlerin çevirileri. |

Yeni dış bağımlılık yoktur.

## Masaüstü değişmezliği

Palet düğmesi ve çip şeridi varsayılan olarak `display: none`'dır. Yalnız `body.touch-ui` (dokunmatik kabuğun koyduğu sınıf) ya da `VCOPTCHIPS=1` (`body.tp-chips-force`) ile görünür. `display: none` öğeler `.bottom` ızgarasında yer kaplamaz, bu yüzden masaüstü alt çubuk düzeni değişmez. Var olan komut satırı otomatik tamamlaması (`main.js`) olduğu gibi kalır. Palet ek bir yoldur.

## Sınırlar ve doğrulanmamış noktalar

- Gerçek iPhone/iPad ve Android cihazda denenmedi. Yalnız Chromium mobil öykünmesinde (375 × 812, `touch-ui`) elle denendi (2026-12-20): palet düğmesi 44 × 44 px, inceleme modunda süzme, Esc ile temizle/kapat, çiplerle iptal. Yazılım klavyesi açıkken diyaloğun konumu yalnız CSS kuralıyla (`--kb-inset`) ayarlandı, cihazda ölçülmedi.
- Ekran okuyucularla (VoiceOver, TalkBack, NVDA) combobox duyuruları denenmedi. Öznitelikler APG desenine göre kondu ve testte kaynakta denetlendi.
- Çip ayrıştırma istem metnine dayanır. Seçeneklerini köşeli parantezle yazmayan eklenti komutları çip üretmez. Önek çipleri (`İ<iç çap>`) değeri klavyeyle ister.
- Eklenti komutlarının çoğunun açıklaması yoktur. Açıklama, "Araçlar" menüsünde aynı kısayolla kayıtlı öğe varsa ondan alınır, yoksa yalnız takma adlar gösterilir.
- İnceleme modunun kendisi (`review-mode` sınıfı / `VCREVIEW`) ayrı birimdir: `INCELE` komutu, [review-mode](review-mode.md). İzinli komut listesini o birim verir; bu birimde yalnız süzgeç vardır.
