# Yerel yardım araması (Dalga 4B, agent-docs-help)

Yapay zekâ ajanı için `search_help` aracı ve aynı aramayı ajansız yapan YARDIMARA komutu. Arama VoltCAD'in kendi
belgelerinde (README.md ve docs/features/*.md) yapılır. Tamamen yereldir: ağ çağrısı yoktur, çizim verisi okunmaz ve
makineden hiçbir şey çıkmaz. Bu yüzden egress-gate rızası gerekmez.

## Komutlar

| Komut | İş |
|---|---|
| `YARDIMARA`, `YARDIMBUL` / `HELPSEARCH` | Yardım araması penceresini açar. Konu yazılır (ör. "armatür yerleştir", "kablo kesiti"); en çok 10 sonuç belge yolu, bölüm, ilgili komut adları ve kısa alıntıyla listelenir. |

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

- Kaynaklar: `docs/features/*.md` (ilk H1 belge başlığı, her H2/H3 ayrı bölüm), `README.md` (bölümler; tablo
  satırları ayrı girdi) ve `src/ext/*.js` içindeki `registerCommand([...])` kayıtları.
- README tablosunda `docs/features/<ad>.md` bağlantısı olan satır, o belgenin giriş bölümüne eklenir. Böylece kısa
  kullanıcı özeti de belgeyi bulmaya yardım eder.
- Kod blokları dizine girmez. Bölüm metninde geçen kayıtlı komut adları (en çok 8) sonuçta `commands` alanında döner.
- Alıntı en çok 240 karakterdir.
- **Belirlenimci:** dosyalar kod noktası sırasıyla okunur, tarih/saat ya da mutlak yol yazılmaz, anahtarlar sıralıdır.
  Aynı girdi her makinede aynı baytı üretir. JSON satır başına bir belge / bir sözcük yazılır (fark dostu).
- Biçim (`voltcad-help-index`, sürüm 1): `{format, version, note, sources, avgLen, files: [{file, title}],
  docs: [{f, section, anchor, excerpt, len, commands?}], postings: {kök: kodlanmış dizgi}}`. Kodlanmış dizgi boşlukla
  ayrılmış `fark[.tf]` öğeleridir (36 tabanı; fark önceki belge numarasından farktır, tf = 1 ise yazılmaz).

Belge eklenip değiştiğinde dizin yeniden üretilmelidir. Test, eski dizini hata değil **atlama** olarak bildirir
(başka birimlerin belgeleri birleştirmede eklenir). Birleştirme adımında `node tools/build-help-index.mjs` çalıştırılır.

## Arama yöntemi

- **Sözcük işleme** (dizin ve sorgu aynı işlevi kullanır): Türkçe küçük harf (İ→i, I→ı), sonra ASCII katlama
  (ç→c, ğ→g, ı→i, ö→o, ş→s, ü→u). "Armatür", "ARMATUR" ve "armatur" aynı sözcüktür. Durak sözcükleri (ve, ile, için,
  the …) ve tek harfli belirteçler atılır.
- **Kök:** ilk 5 harf (F5 kesmesi). Türkçe eklemeli bir dildir. Bu basit kesme, Türkçe bilgi erişiminde etkili bir
  kök bulma yolu olarak bildirilmiştir (Can ve ark., "Information retrieval on Turkish texts", JASIST 59(3), 2008).
  "kesiti", "kesitleri" → "kesit"; "yerleştir", "yerleşim" → "yerle". Sayılar kesilmez.
- **Sıralama:** BM25, k1 = 1,2 ve b = 0,75 (Robertson ve Zaragoza, "The Probabilistic Relevance Framework: BM25 and
  Beyond", 2009). Belge başlığı sözcükleri ×3, bölüm başlığı ×2 ağırlıkla sayılır (basitleştirilmiş BM25F). Sorgu
  sözcüklerinin tamamını içeren bölüm kapsama çarpanıyla öne geçer. Aynı dosyadan en çok 2 sonuç döner.
- Eşit puanda dizin sırası kullanılır. Aynı sorgu her zaman aynı sonucu verir.

## Kabul ölçütleri (Dalga 4 planı §3)

- "armatür yerleştir" → `docs/features/lightauto.md` ilk 3 sonuçta. "kablo kesiti" → `docs/features/dimension.md`
  ilk 3 sonuçta. Aynı sınama Türkçe karaktersiz yazımla (`ARMATUR YERLESTIR`, `KABLO KESITI`) da yapılır.
- Dizin üretimi belirlenimcidir: iki üretim ve farklı dosya yazım sırasıyla kurulan iki fikstür aynı baytı verir.

## Gizlilik

Araç yalnız uygulamayla gelen belge dizinini okur. Çizime, seçime ya da proje verisine erişmez. Ağ çağrısı yapmaz
(test, sahte `fetch` ile 0 çağrı doğrular). Sorgu metni hiçbir yere kaydedilmez.

## Bilinen sınırlar

- Belgeler Türkçedir. Arayüz başka dildeyken de başlık, bölüm ve alıntılar Türkçe görünür. İngilizce sorgu yalnız
  belgede geçen İngilizce terimleri (komut adları, standart adları) bulur.
- Anlamsal arama yoktur: eş anlamlılar ("luminaire" ↔ "armatür") eşleşmez. Model Türkçe anahtar sözcük kullanmaya
  yönlendirilir (araç açıklaması).
- F5 kesmesi farklı sözcükleri birleştirebilir ("kablo" ve "kablolama" aynı kök). Kısa sorgularda gürültü olabilir.
- Belge yolları uygulama içinde açılmaz; dağıtımda docs/ klasörü yoktur. Yol yalnız kaynak gösterir.
- Modele giden araç açıklaması ve "sonuç bulunamadı" notu Türkçedir ve çevrilmez (agent-core sistem istemiyle aynı).
