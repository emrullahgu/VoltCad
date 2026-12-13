# Testler

`npm test` (= `node --test tests/*.test.js`, Node ≥ 22: glob'u Node kendisi açar, Windows `cmd` altında da çalışır).
Testler Windows, macOS ve Ubuntu'da aynı sonucu verecek biçimde yazılır; ortak yardımcılar `tests/_env.js`'tedir.

## Kurallar

- **Geçici dosya**: sabit `/tmp` ya da `C:\tmp` yok. `tmpDir(önek)` / `tmpFile(ad)` kullanın (os.tmpdir() + mkdtemp,
  süreç bitince silinir). Python betiklerine yol `sys.argv` ile verilir, betik metnine gömülmez.
- **Dış araçlar** algılanır, yoksa test atlanır (`{ skip: !EZPY && 'ezdxf yok' }` ya da `t.skip(...)`):
  `ezdxfPython()` (ezdxf kurulu python / py / python3), `python()`, `hasPdftotext()` / `hasPdfinfo()`
  (yalnız **poppler**; Git for Windows'taki xpdf `pdftotext` sayılmaz), `findSoffice()`, `hasBash()`, `hasGit()`.
  Araç yokken de denetlenebilecek kısım saf JS ile denetlenir (ör. `pdfPageInfo(bytes)` sayfa sayısı / boyutu).
- **Süre eşikleri** `budget(ms)` ile yazılır: `ms × VC_TEST_TIME_FACTOR` (varsayılan 1). Eşik silinmez.
- **Sembolik bağ**: `trySymlink(t, hedef, bağ)` — Windows'ta yetki yoksa (EPERM) test atlanır.
- **Satır sonu**: depo `.gitattributes` ile LF'tir; fikstür metni karşılaştırılırken gerekirse `lf(s)`.
- **Yerel ayar / saat dilimi**: biçimlendirmede yerel ayar açıkça verilir (`'tr-TR'`); tarih testleri ya yerel
  saatle kurup yerel saatle biçimlendirir ya da UTC (`toISOString`) karşılaştırır.

## Ortam değişkenleri

| Değişken | Anlamı |
| --- | --- |
| `VC_TEST_TIME_FACTOR` | Süre eşiği / bekleme çarpanı (CI için ör. `4`). |
| `VC_PYTHON` | ezdxf denetimleri için tercih edilen Python komutu (ör. `python3.12`). |
| `SOFFICE` | LibreOffice `soffice` yolu (formül yeniden hesap testi). |
