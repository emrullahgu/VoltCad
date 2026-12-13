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
| `VC_REQUIRE_TOOLS` | Virgülle ayrılmış araç adları (`python`, `ezdxf`, `poppler`, `soffice`, `bash`, `git` ya da `all`). Listedeki araç bulunamazsa testler **atlanmaz, başarısız olur** — CI'da kurulum hatası sessizce kapsamı düşürmesin diye. |

## CI kurulumu (Windows / macOS / Ubuntu)

Dış araç yoksa testler atlanır; CI'da bunların gerçekten çalışması için araçlar kurulmalı ve
`VC_REQUIRE_TOOLS` ile zorunlu kılınmalıdır.

- **ezdxf**: düz `pip install ezdxf` GitHub'ın ubuntu-24.04 (sistem `python3`) ve macOS (Homebrew `python3`)
  koşucularında PEP 668 nedeniyle reddedilir (`externally-managed-environment`); o zaman `ezdxfPython()` null döner ve
  25+ test dosyasındaki ezdxf denetimleri sessizce atlanır. Bunun yerine:
  - `actions/setup-python` (ör. `python-version: '3.12'`) adımından sonra `python -m pip install ezdxf`
    (araç önbelleğindeki Python "externally managed" değildir; `PATH`'te önce o bulunur), **ya da**
  - bir venv: `python3 -m venv .venv && .venv/bin/pip install ezdxf` ve `VC_PYTHON=$PWD/.venv/bin/python`
    (Windows'ta `.venv\Scripts\python.exe`).
- **poppler** (`pdftotext`, `pdfinfo`): Ubuntu `sudo apt-get install -y poppler-utils`, macOS `brew install poppler`,
  Windows ör. `choco install poppler` (doğrulanmadı; Git for Windows'un xpdf `pdftotext`'i sayılmaz).
- Test adımında ör. `VC_REQUIRE_TOOLS=python,ezdxf,poppler` ve yük için `VC_TEST_TIME_FACTOR=4`.

Örnek (GitHub Actions, doğrulanmadı — bu depoda Actions şu an çalıştırılamıyor):

```yaml
- uses: actions/setup-python@v5
  with: { python-version: '3.12' }
- run: python -m pip install ezdxf
- if: runner.os == 'Linux'
  run: sudo apt-get update && sudo apt-get install -y poppler-utils
- if: runner.os == 'macOS'
  run: brew install poppler
- run: npm test
  env:
    # Windows'ta poppler kurulumu (choco) doğrulanmadı; orada poppler zorunlu tutulmaz.
    VC_REQUIRE_TOOLS: ${{ runner.os == 'Windows' && 'python,ezdxf' || 'python,ezdxf,poppler' }}
    VC_TEST_TIME_FACTOR: '4'
```
