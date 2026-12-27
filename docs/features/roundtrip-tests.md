# AutoCAD gidiş-dönüş test kümesi ve doğrulama kapısı (Ü2.11)

<!-- geliştirici -->

Bu birim, VoltCAD'in DWG/DXF dosyalarını açıp kaydederken ne kaybettiğini ölçer. Her dosya için şu döngü çalışır:

1. **Aç:** dosya uygulamanın kendi yoluyla açılır (`src/parsecore.js` + `CadDocument.load`, bütün eklentiler yüklü).
2. **Kaydet:** desteklenen her biçimle ayrı ayrı kaydedilir. Her biçim yeni açılmış bir belgeyle başlar.
3. **Yeniden aç:** kaydedilen dosya hem LibreDWG ile hem VoltCAD ile yeniden açılır.
4. **Karşılaştır:** kaynak ile çıktının envanteri karşılaştırılır ve farklar raporlanır.

Plandaki karşılığı: `docs/arastirma/2026-12-21-urunlesme-plani.md` §3.6 ("AutoCAD üretimi gidiş-dönüş test kümesi + ODA doğrulama"), §4.2 "Doğrulama" satırı, §8.1 Ü2.11 ve §9 karar 13. Karar 13 şöyle: bu kapı yeşil olmadan "AutoCAD ile uyumlu" denmez.

## Ne karşılaştırılır

| Kategori | Ne | Kayıp sayılır mı |
|---|---|---|
| varlık | Tür başına varlık sayısı (blok içleri dahil) | Evet |
| katman | Katman adları (büyük/küçük harf duyarsız) | Evet |
| blok | Adlı bloklar | Evet (anonim `*D`, `*U`, `*T` bloklarının sayısı yalnız uyarı) |
| metin | TEXT, MTEXT, ATTRIB, ATTDEF, TOLERANCE, MULTILEADER ve tablo metinleri (biçim kodları ayıklanmış düz metin) | Evet |
| geometri | Ana geometri: uç noktalar, merkez, yarıçap, ekleme noktası, köşeler, çoklu çizgi köşeleri (toleranslı) | Evet |
| xdata | Uygulama adına göre XDATA taşıyan varlık sayısı | Evet |
| ole / proxy | OLE2FRAME, ACAD_PROXY_ENTITY, ACAD_PROXY_OBJECT sayıları | Evet |
| dönüşüm | Temsil değişimi: POLYLINE ↔ LWPOLYLINE (geometri ayrıca denetlenir) | Hayır (`--strict` ile evet) |
| indirgeme | Nesnenin anlamını yitirdiği tür değişimi: DIMENSION → INSERT, LEADER / MULTILEADER → çizgi ya da MTEXT, ACAD_TABLE → INSERT, MLINE → çizgi, 3DSOLID / REGION → POLYLINE, ATTRIB / ATTDEF → TEXT, WIPEOUT → SOLID / HATCH | **Evet.** Yalnız hedef sürüm o türü hiç taşıyamıyorsa dönüşüm sayılır (aşağıda). `--allow-conversions` hepsini dönüşüm sayar |
| nesne | Sözlük ve nesne sayıları (XRECORD, DICTIONARY, VISUALSTYLE…) | Hayır, uyarı |
| alt-varlık | VERTEX, SEQEND sayıları (çoklu çizgi biçimi değişince doğal olarak değişir) | Hayır, uyarı |

Her koşunun sonucu şunlardan biridir:

- **KAYIPSIZ:** envanter aynı.
- **DÖNÜŞÜMLÜ:** kayıp yok; bazı nesneler başka türe çevrildi (temsil değişimi ya da biçimin zorunlu kıldığı indirgeme).
- **KAYIPLI:** veri kaybı var.
- **HATA:** kayıt ya da yeniden açma başarısız.
- **ATLANDI:** biçim bu kaynağa uygulanmıyor ya da ortamda yok.

Geometri toleransı varsayılan olarak `1e-6`'dır. Büyük koordinatlarda tolerans değerin büyüklüğüyle ölçeklenir.

### İndirgeme ne zaman dönüşüm sayılır

Her kayıt biçiminin `forcedDowngrades` listesi vardır. Bu liste yalnız hedef sürümün hiç taşıyamadığı türleri içerir:

| Biçim | Zorunlu indirgemeler |
|---|---|
| `dxf2004` | MULTILEADER (AC1021'de geldi) |
| `dxf2007`, `dxf2010`, `dxf2013`, `dxf2018` | yok |
| `dxf-r12` | R13 ve sonrası türler: LEADER, MLINE, REGION, 3DSOLID, WIPEOUT, ACAD_TABLE, ARC_DIMENSION, LARGE_RADIAL_DIMENSION, MULTILEADER |
| `dwg2000-js`, `dwg2000-wasm` | ACAD_TABLE, ARC_DIMENSION, LARGE_RADIAL_DIMENSION, MULTILEADER |
| `dwg-inplace` | yok |

Yazıcının kendi tercihiyle yaptığı patlatma bu listeye girmez. Örnek: yerleşik R2000 DWG yazıcısı DIMENSION'ı blok eklemesi olarak yazar. AC1015 DIMENSION'ı taşıyabildiği için bu bir kayıptır ve kapıyı kapatır. (DXF 2004 yazıcısı LEADER, MLINE ve ölçüleri Ü2.10b'den beri kendi türüyle yazar.)

İndirgemeler sayıya göre eşleştirilir. Bu türlerin çoğunun geometrisi denetlenmez. Bu yüzden izin verilmiş bir indirgeme de veri korunduğunun kanıtı değildir.

**Sınır:** kaynak da çıktı da aynı LibreDWG okuyucusuyla okunur. LibreDWG'nin hiç göremediği bir kayıp bu karşılaştırmada görünmez. Bağımsız denetim için ODA kapısı vardır (aşağıda).

## Kayıt biçimleri

| Kimlik | Biçim | Not |
|---|---|---|
| `dxf2004` | DXF 2004 (AC1018) | Varsayılan kayıt (Ctrl+S) |
| `dxf2007`, `dxf2010`, `dxf2013`, `dxf2018` | DXF 2007 (AC1021), 2010 (AC1024), 2013 (AC1027), 2018 (AC1032) | Baştan yazım ölçülür (kaynak yaması kapalı) |
| `dxf-r12` | DXF R12 (AC1009) | Eski uygulamalar için; çok şey kaybeder |
| `dwg2000-js` | DWG R2000, yerleşik JS yazıcı | Deneysel (`DWGOUT`) |
| `dwg2000-wasm` | DWG R2000, çatal LibreDWG WASM | Deneysel; `public/wasm/libredwg-write.*` yoksa atlanır |
| `dwg-inplace` | DWG yerinde kayıt, değişiklik yok | Ü2.6 PoC; yalnız AC1015 ve AC1024/1027/1032 kaynaklar; normal kayda bağlı değil |

Yeni bir kayıt biçimi (ör. yeni bir DWG sürümü) eklenince `tests/roundtrip/harness.js` içindeki `SAVERS` listesine bir satır eklenir.

## Girdiler

- **Depo örnekleri:** `samples/*.dwg` ve `samples/*.dxf`.
- **Kendi üretilen fikstürler** (`tests/roundtrip/fixtures.js`). Üçüncü taraf dosya indirilmez.
  - `fikstur-temel.dxf`: çizgi, yay, blok + öznitelik, Türkçe katman ve metin, ölçü, tarama, MLEADER, katı ağ.
  - `fikstur-acad.dxf`: AutoCAD'e özgü kayıtlar; OLE2FRAME (Excel benzeri yük), ACAD_PROXY_ENTITY, yabancı XDATA, TOLERANCE, başka uygulamanın sözlüğü.
  - `fikstur-temel-r2000.dwg`: ilk fikstürün DWG R2000 hâli.
- **Sahibin AutoCAD dosyaları:** `tests/roundtrip/local/` klasörü. Bu klasör git dışıdır (`.gitignore`).

## Kendi AutoCAD dosyalarınızı eklemek

Gerçek proje dosyaları gizli ya da telifli olabilir. Bu yüzden depoya girmezler.

1. AutoCAD'de ürettiğiniz DWG/DXF dosyalarını `tests/roundtrip/local/` altına kopyalayın. Alt klasör açabilirsiniz.
2. Mümkünse çeşitli dosyalar seçin:
   - farklı sürümler: 2000, 2004, 2007, 2010, 2013, 2018;
   - OLE/Excel tablosu, ACAD_TABLE ve DATALINK;
   - Civil 3D / MEP proxy nesneleri;
   - dinamik blok, MLEADER, IMAGE, R2013+ ACIS katı;
   - çok paftalı çizimler.
3. Raporu çalıştırın:

   ```
   node tools/roundtrip-report.mjs
   ```

   Ya da yalnız belirli bir klasörü verin. Klasör depo dışında olabilir:

   ```
   node tools/roundtrip-report.mjs D:\proje\dwg
   ```

4. Rapor `tools/.work/roundtrip/rapor.md` dosyasına yazılır. Kaydedilen çıktı dosyaları `tools/.work/roundtrip/cikti/` altındadır. Bu klasör de git dışıdır ve her koşuda temizlenir. Çıktıları AutoCAD'de elle açıp `AUDIT` çalıştırabilirsiniz.

   **Uyarı:** çıktıları başka bir klasöre almak için `--keep=klasör` verirseniz araç o klasörde hiçbir şey silmez. Klasör yeni ya da boş olmalıdır; ya da yalnız aracın önceki çıktılarını (`…__dxf2004.dxf` gibi) içermelidir. Depo kökü ya da üst klasörü, `tests/roundtrip/local/`, `samples/` ve girdi klasörleri reddedilir. Böylece kendi dosyalarınız silinmez.

Rapor dosya adlarını içerir. Paylaşmadan önce gözden geçirin.

## ODA File Converter kapısı (isteğe bağlı)

ODA File Converter, ODA'nın ücretsiz dönüştürücüsüdür. Bağımsız bir DWG/DXF okuyucusu olduğu için LibreDWG'nin göremediği bozulmaları yakalayabilir.

- VoltCAD bu aracı **dağıtmaz** ve **indirmez**. Lisansı GPL-3 ile uyumlu değildir.
- Kurmak isterseniz ODA'nın sitesinden kendiniz indirip kurun.
- Kurulu değilse kapı temizce atlanır ve raporda "atlandı" yazar.

Araç şu sırayla aranır:

1. `ODA_FILE_CONVERTER` ortam değişkeni (tam yol);
2. Windows: `C:\Program Files\ODA\ODAFileConverter*\ODAFileConverter.exe` (en yeni sürüm);
3. macOS: `/Applications/ODAFileConverter.app/Contents/MacOS/ODAFileConverter`;
4. Linux: `/usr/bin/ODAFileConverter`, `/usr/local/bin/ODAFileConverter`, `/opt/ODAFileConverter*/`.

Yolu elle de verebilirsiniz:

```
node tools/roundtrip-report.mjs --oda="C:\Program Files\ODA\ODAFileConverter 26.1.0\ODAFileConverter.exe"
```

Her çıktı dosyası için şunlar yapılır:

1. Dosya geçici bir klasöre konur.
2. ODA denetim (audit) açık olarak DXF 2018'e çevirir. Sürümü `--oda-version=ACAD2013` gibi değiştirebilirsiniz.
3. Araç kabuk kullanılmadan, argüman dizisiyle çalıştırılır.

Sonuç şöyle değerlendirilir:

- ODA sıfır olmayan çıkış koduyla biterse, çıktı üretmezse ya da `.err`/`.log` dosyasına hata yazarsa sonuç **KALDI** olur.
- Çıktı üretilirse LibreDWG ile yeniden okunur ve VoltCAD çıktısıyla karşılaştırılır. Kayıp varsa (ör. denetim bozuk bir nesneyi `.err` yazmadan attıysa) sonuç yine **KALDI** olur. Yalnız POLYLINE ↔ LWPOLYLINE temsil değişimine izin verilir.

Linux'ta ODA bir ekran ister. Gerekirse `xvfb-run` ile çalıştırın: `xvfb-run node tools/roundtrip-report.mjs`.

## Kapı ve taban çizgisi

- `--gate`: kayıplı ya da hatalı koşu ya da ODA başarısızlığı varsa çıkış kodu 1 olur. İndirgemeler kayıptır. `--allow-conversions` onları dönüşüm sayar; bu kip karar 13 için kanıt değildir. `--strict` ile dönüşümler de kayıp sayılır.
- `tests/roundtrip/baseline.json`: depo örnekleri ve fikstürler için bugünkü kayıp imzası. `npm test` içindeki `tests/roundtrip.test.js` bütün biçimleri çalıştırır. Bir kayıp yeni çıkarsa ya da sayısı artarsa test **başarısız** olur.
- Taban çizgisinde olup bu koşuda sonucu olmayan anahtar da gerilemedir: kayıt hata verdi, kaynak okunamadı, biçim ortamda olmadığı için atlandı ya da örnek silindi. `--formats`, `--no-samples` ve `--no-fixtures` ile bilerek dışarıda bırakılanlar sayılmaz.
- Bir birim kaybı azaltırsa test geçer ve iyileşmeyi yazar. Taban çizgisini şöyle güncelleyin:

  ```
  node tools/roundtrip-report.mjs --write-baseline
  ```

  Bu komut yalnız tam koşuda çalışır: dosya girdisi, `--formats`, `--no-samples`, `--no-fixtures`, `--tol` ya da `--allow-conversions` verilirse reddeder. Hata veren ya da ortamda olmayan biçim varsa da yazmaz. Böylece kısmi bir koşu taban çizgisinin diğer anahtarlarını silmez.

  Güncellenen `baseline.json` dosyasını aynı committe gönderin.
- `--baseline`: komut satırında taban çizgisiyle karşılaştırır. Gerileme varsa çıkış kodu 1 olur.

Her dosya birimi (Ü2.x) bu kapıyla kapanır: `npm test` yeşil olmalı ve taban çizgisi gerilememelidir. Satış öncesi koşul (karar 13) daha sıkıdır:

- sahibin `tests/roundtrip/local/` dosyalarıyla `node tools/roundtrip-report.mjs --gate` açık olmalı;
- ODA kapısı **GEÇTİ** olmalı;
- çıktılar AutoCAD'de `OPEN` + `AUDIT` ile temiz açılmalı.

## Seçenekler

| Seçenek | İşlev |
|---|---|
| `--formats=dxf2004,dwg2000-js` | Yalnız seçilen biçimler |
| `--no-samples`, `--no-fixtures`, `--no-local` | Girdi gruplarını kapatır |
| `--tol=1e-4` | Geometri toleransı |
| `--strict` | Dönüşümleri kayıp say |
| `--allow-conversions` | Biçimin zorunlu kılmadığı indirgemeleri de dönüşüm say (kapı için kanıt değildir) |
| `--out=yol.md`, `--json` | Rapor yolu; ayrıca JSON |
| `--keep=dizin`, `--no-keep` | Çıktı dosyalarının yeri (yeni ya da boş klasör; hiçbir şey silinmez); saklama |
| `--oda=yol`, `--no-oda`, `--oda-version=ACAD2018` | ODA kapısı |
| `--gate`, `--baseline`, `--write-baseline` | Kapı ve taban çizgisi |

## Dosyalar

| Dosya | Görev |
|---|---|
| `tests/roundtrip/inventory.js` | Envanter (LibreDWG + DXF taraması), metin ve geometri imzası, karşılaştırma, kayıp imzası |
| `tests/roundtrip/harness.js` | Ortam, açma yolu, kayıt biçimleri, koşu, kapı, taban çizgisi |
| `tests/roundtrip/fixtures.js` | Kendi üretilen fikstürler |
| `tests/roundtrip/oda.js` | ODA File Converter bulma ve çalıştırma |
| `tests/roundtrip/report.js` | Markdown ve konsol raporu |
| `tests/roundtrip/baseline.json` | Taban çizgisi |
| `tests/roundtrip.test.js` | Testler (sahte ODA dönüştürücüsü dahil) |
| `tools/roundtrip-report.mjs` | Komut satırı aracı |

## Doğrulanmayanlar

- Gerçek ODA File Converter ile çalıştırma denenmedi; geliştirme makinesinde kurulu değil. Testler sahte bir dönüştürücü kullanır.
- ODA'nın hata dosyası adları (`.err`) ve çıkış kodu anlamı (başarıda 0) ODA belgesine göre varsayıldı. Bu yüzden kapı tek bir sinyale dayanmaz: çıkış kodu, hata dosyası ve bağımsız yeniden okuma birlikte değerlendirilir.
- Depoda AutoCAD üretimi yalnız iki DWG (2000, 2018) ve bir DXF var. R2004, R2007, R2010, R2013 örnekleri yok.
