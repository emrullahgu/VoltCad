# Yerel yardım araması (Dalga 4B, agent-docs-help)

Yapay zekâ ajanı için `search_help` aracı ve aynı aramayı ajansız yapan YARDIMARA komutu. Arama VoltCAD'in kendi
belgelerinde (README.md ve docs/features/*.md) yapılır. Tamamen yereldir: ağ çağrısı yoktur, çizim verisi okunmaz ve
makineden hiçbir şey çıkmaz. Bu yüzden egress-gate rızası gerekmez.

## Komutlar

| Komut | İş |
|---|---|
| `YARDIMARA`, `YARDIMBUL` / `HELPSEARCH` | Yardım araması penceresini açar. Konu yazılır (ör. "armatür yerleştir", "kablo kesiti"); en çok 10 sonuç başlık, bölüm, ilgili komut adları ve kısa alıntıyla listelenir. |

Ajan tarafında araç adı `search_help`, türü `read`'dir (belgeyi değiştirmez). Girdi:
`{query: dizgi (1–300 karakter), limit?: 1–10 (varsayılan 5)}`. Çıktı:
`{query, count, results: [{rank, title, section, file ("yol#bağlantı"), commands, excerpt}], note?}`.

## Dosyalar

| Dosya | Görev |
|---|---|
| `tools/build-help-index.mjs` | Dizin üreticisi. `node tools/build-help-index.mjs` dizini yazar, `--check` güncel değilse 1 ile çıkar, `--root=<dizin>` başka kök. |
| `src/agent/help-index.json` | Üretilen dizin (≈ 1 MB). Elle düzenlenmez. İlk aramada tembel yüklenir, ana pakete girmez. |
| `src/agent/tools/help.js` | Saf mantık: sözcük işleme, sözcük listesi kodlaması, dizin denetimi, BM25 araması, araç tanımı (`createSearchHelpTool`). |
| `src/ext/agent-help.js` | Aracı `registerAgentTool` ile kaydeder. YARDIMARA penceresi. |
| `tests/agent-help.test.js` | Kabul ve birim testleri (ağsız). |

## Dizin üretimi

- Kaynaklar: `docs/features/*.md` (ilk H1 belge başlığı, her H2/H3 ayrı bölüm) ve `README.md` (bölümler; tablo
  satırları ayrı girdi). Bu birimin kendi belgesi (bu dosya) dizine **girmez**: kabul sorgularını ve beklenen dosyaları
  aynen andığı için aramada gürültü olurdu. YARDIMARA komutu README satırından yine bulunur.
- Komut adları üç kaynaktan okunur: `src/ext/*.js` içindeki `registerCommand([...])` kayıtları, çekirdek komut tablosu
  (`src/editor.js` `COMMANDS`) ve `src/main.js` `app.lispCommand` içindeki adlar (PUBLISH, APPLOAD, PDFIMPORT …).
  Çekirdek tablodaki 3 harften kısa takma adlar (L, CO, TR …) alınmaz, çünkü düz metindeki kısaltmalarla (PE
  iletkeni gibi) karışırlar. Başka yerde kod içinde ayrıştırılan komutlar (ör. LISP ile tanımlananlar) listelenmez.
- Tablo satırı girdisinin gövdesi satırın tamamıdır; satırın konusu (ilk hücre) alıntıda görünür.
- README tablosunda `docs/features/<ad>.md` bağlantısı olan satır, o belgenin giriş bölümüne eklenir. Böylece kısa
  kullanıcı özeti de belgeyi bulmaya yardım eder.
- Program kodu ve JSON blokları dizine girmez. Bölüm metninde geçen kayıtlı komut adları (en çok 8) sonuçta `commands` alanında döner.
- Alıntı en çok 240 karakterdir.
- **İç adlar:** ters tırnak içinde yazılan program adı (`syncPanel`, `_tray`, `project.ext.tcc`) kullanıcı metninde kalmaz. Yalnız ayraç
  içindeyse ayraç, değilse o cümle ya da tablo satırı atılır. Kullanıcının bileceği sınır ya da uyarı bu yüzden iç ad geçmeden yazılır:
  "kanal doluluk sınırı (`fillMax`) %50". Bağıntı ve komut istemi içeren kod blokları kalır; program kodu, JSON ve veri kalıbı gider.
- **Komut tabloları:** ilk hücresi komut adı olan her satır ayrı girdidir; arama komutun kendi satırını gösterir.
- **Yalnız kullanıcı metni:** belgedeki kod notları dizine girmez (`userText`). Atılanlar: `<!-- geliştirici -->` … `<!-- /geliştirici -->`
  arası (kapanışı yoksa sayfanın sonuna kadar; başlığın hemen altındaysa bütün sayfa), "Dosyalar", "Testler", "Geliştirici …" gibi
  başlıklar (`DEV_HEADING`), kod dosyasıyla başlayan maddeler, "Kod: …" ve "Kaynak: …" cümleleri, ayraçtaki kod ve plan kodu başvuruları.
  Kalan metinde kod yolu, test adı, kanca ya da plan kodu varsa `tests/yardim-kullanici.test.js` düşer: notu işaretlerin arasına alın.
  Kullanıcının bilmesi gereken adım, sınır ve uyarı işaretlerin dışında kalır.
- **Belirlenimci:** dosyalar kod noktası sırasıyla okunur, tarih/saat ya da mutlak yol yazılmaz, anahtarlar sıralıdır.
  Aynı girdi her makinede aynı baytı üretir. JSON satır başına bir belge / bir sözcük yazılır (fark dostu).
- Biçim (`voltcad-help-index`, sürüm 1): `{format, version, note, sources, avgLen, files: [{file, title}],
  docs: [{f, section, anchor, excerpt, len, commands?}], postings: {kök: kodlanmış dizgi}}`. Kodlanmış dizgi boşlukla
  ayrılmış `fark[.tf]` öğeleridir (36 tabanı; fark önceki belge numarasından farktır, tf = 1 ise yazılmaz).

Belge eklenip değiştiğinde dizin yeniden üretilmelidir. Eski dizin yeni belgeleri bulamaz ve öyle dağıtılır; bu
yüzden test eski dizini **hata** olarak bildirir (`işlenmiş dizin güncel` testi). Başka birimlerin belgeleri
birleştirilince bu test kırmızıya döner: **birleştirme denetim listesinin zorunlu adımı**
`node tools/build-help-index.mjs` çalıştırıp `src/agent/help-index.json` dosyasını işlemektir
(`node tools/build-help-index.mjs --check` 0 ile çıkmalıdır).

## Arama yöntemi

- **Sözcük işleme** (dizin ve sorgu aynı işlevi kullanır): Türkçe küçük harf (İ→i, I→ı), sonra ASCII katlama
  (ç→c, ğ→g, ı→i, ö→o, ş→s, ü→u). "Armatür", "ARMATUR" ve "armatur" aynı sözcüktür. Durak sözcükleri (ve, ile, için,
  the …) ve tek harfli belirteçler atılır.
- **Kök:** ilk 5 harf (F5 kesmesi). Türkçe eklemeli bir dildir. Bu basit kesme, Türkçe bilgi erişiminde etkili bir
  kök bulma yolu olarak bildirilmiştir (Can ve ark., "Information retrieval on Turkish texts", JASIST 59(3), 2008).
  "kesiti", "kesitleri" → "kesit"; "yerleştir", "yerleşim" → "yerle". Sayılar kesilmez.
- **Sıralama:** BM25, k1 = 1,2 ve b = 0,75 (Robertson ve Zaragoza, "The Probabilistic Relevance Framework: BM25 and
  Beyond", 2009). Belge başlığı sözcükleri ×3 ağırlıkla yalnız belgenin giriş girdisine, bölüm başlığı ×2 ağırlıkla
  kendi bölümüne sayılır (basitleştirilmiş BM25F). Başlık her bölüme eklenseydi, başlığı sorguya uyan belgenin kısa
  ve konu dışı bölümleri (BM25 kısa bölümü kayırır) konuyu asıl anlatan bölümlerin önüne geçerdi. Sorgu
  sözcüklerinin tamamını içeren bölüm kapsama çarpanıyla öne geçer. Aynı dosyadan en çok 2 sonuç döner.
- **Komut adı:** sorgu büyük harfli tek bir komut adıysa (`DIST`; F1 ve ajan böyle arar) önce komutun adıyla geçtiği bölümler
  gelir, komut listesinde ya da satır başında anlatanlar en öndedir. Bunun için dizinde kök kesmesi uygulanmayan `!ad`
  anahtarları vardır; yalnız kökle arama DIST'i `dist-electron` ile karıştırırdı.
- Eşit puanda dizin sırası kullanılır. Aynı sorgu her zaman aynı sonucu verir.

## Kabul ölçütleri (Dalga 4 planı §3)

- "armatür yerleştir" → `docs/features/lightauto.md` ilk 3 sonuçta. "kablo kesiti" → `docs/features/dimension.md`
  ilk 3 sonuçta. Aynı sınama Türkçe karaktersiz yazımla (`ARMATUR YERLESTIR`, `KABLO KESITI`) da yapılır.
- Dizin üretimi belirlenimcidir: iki üretim ve farklı dosya yazım sırasıyla kurulan iki fikstür aynı baytı verir.
- Gerileme sorgusu: "gerilim düşümü" → `docs/features/loadflow.md` ilk 3'te ve sweeptray "3B görüntü" / "Kalıcılık"
  bölümlerinin önünde. README tablo satırı alıntıları boş kalmaz.

## Gizlilik

Araç yalnız uygulamayla gelen belge dizinini okur. Çizime, seçime ya da proje verisine erişmez. Ağ çağrısı yapmaz
(test, sahte `fetch` ile 0 çağrı doğrular). Sorgu metni hiçbir yere kaydedilmez.

## Bilinen sınırlar

- Belgeler Türkçedir. Arayüz başka dildeyken de başlık, bölüm ve alıntılar Türkçe görünür. İngilizce sorgu yalnız
  belgede geçen İngilizce terimleri (komut adları, standart adları) bulur.
- Anlamsal arama yoktur: eş anlamlılar ("luminaire" ↔ "armatür") eşleşmez. Model Türkçe anahtar sözcük kullanmaya
  yönlendirilir (araç açıklaması).
- Ağırlıklar (×3, ×2, kapsama çarpanı) sezgiseldir; yalnız kabul ve gerileme sorgularıyla sınanmıştır, geniş bir
  sorgu kümesiyle ayarlanmamıştır (doğrulanmalı).
- F5 kesmesi farklı sözcükleri birleştirebilir ("kablo" ve "kablolama" aynı kök). Kısa sorgularda gürültü olabilir.
- Belge yolları uygulama içinde açılmaz; dağıtımda docs/ klasörü yoktur. Yol yalnız kaynak gösterir.
- Modele giden araç açıklaması ve "sonuç bulunamadı" notu Türkçedir ve çevrilmez (agent-core sistem istemiyle aynı).
