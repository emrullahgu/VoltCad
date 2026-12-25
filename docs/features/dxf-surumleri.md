# DXF 2007, 2010, 2013 ve 2018 yazımı

**Dosyalar:** `src/dxf/upgrade.js` (sürüm yükseltme), `src/dxf/utf8in.js` (UTF-8 DXF okuma), `src/dxf/longlines.js` (4096 bayttan uzun satırlar), `src/dxf2004.js` (`opts.version`), `src/savefmt.js`, `src/savedrawing.js`. Testler: `tests/dxf-surumleri.test.js`, `tests/dxf-structure.js` (bağımsız yapı denetçisi), `tests/roundtrip.test.js`.

## Kullanım
- SAVEAS penceresinde ve komut satırında (`-SAVEAS` > 2018, 2013, 2010, 2007), EXPORT'ta ve betikte (`(command "SAVEAS" "2018" "C:/is/a.dxf")`).
- Yeni çizimlerin varsayılanı: `SAVEFORMAT` = DXF2018, DXF2013, DXF2010 ya da DXF2007 (Seçenekler > Aç ve kaydet). Başlangıç değeri DXF2004'tür.
- DXF 2007 ya da sonrasından açılan çizimde Ctrl+S özgün sürümü korur. Farklı kaydet'te seçilen sürüm gerçekten yazılır (2018 → 2004 ve 2004 → 2018 çevrilir).

## Nasıl çalışır?
Önce DXF 2004 içeriği kurulur, sonra seçilen sürüme yükseltilir:

| Konu | Yazılan |
|---|---|
| Sürüm | `$ACADVER` AC1021, AC1024, AC1027, AC1032 ve sürümün gerektirdiği başlık değişkenleri |
| Yazı | UTF-8. Uzun MTEXT parçaları karakter ortasından bölünmez |
| Tablolar | LAYER malzeme bağı, BLOCK_RECORD birim ve patlatma alanları, CLASSES örnek sayısı |
| Nesneler | ATTRIB / ATTDEF, DIMENSION ve tablo sürüm alanları, kırpma alanı; gerçek renk, saydamlık, MTEXT, LWPOLYLINE, HATCH, paftalar ve resimler |
| Tutamaçlar | `$HANDSEED` bütün tutamaçlardan büyüktür; sahip ve sözlük bağları denetlenir |

Açılan 2007+ DXF'e kaynak yaması uygulanırken yeni kayıtlar da UTF-8 ve aynı sürüm gruplarıyla yazılır. 2007+ DXF okunurken Türkçe ve diğer ASCII dışı yazılar doğru çözülür. LibreDWG'nin 4096 bayt satır sınırını aşan yazı (her DXF sürümünde) okumadan önce kısa işaretle değiştirilip geri konur; sonraki nesneler kaybolmaz.

Çizimde eklemesi olmayan blok tanımları ve yüklenmiş ama kullanılmayan çizgi tipleri de yazılır (her DXF sürümünde; yalnız PURGE siler). Kullanılmayan anonim bloklar ve dış referansa ait tanımlar yazılmaz; görünürlük durumlu (dinamik) blok hiç eklenmemişse yalnız ilk durumu yazılır.

## Doğrulama
Her sürüm LibreDWG ile yeniden okunur; ayrıca okuyucudan bağımsız bir denetçi bölüm sırasını, zorunlu tabloları, sınıfları, alt sınıf işaretlerini, tutamaç tekilliğini, sahip bağlarını ve UTF-8 geçerliliğini denetler.

## Sınırlar
- **AutoCAD'de açılarak doğrulanmadı.** Önemli teslimlerde hedef programda denetleyin; en çok sınanmış biçim DXF 2004'tür.
- 3B katılar (3DSOLID, REGION, BODY) 2013 ve 2018'de de SAT metni olarak yazılır. AutoCAD bu sürümlerde ikili (SAB) veri bekler; kayıttan önce uyarılır (açılan 2013+ çizime sonradan eklenen katı için de), WBLOCK uyarıyı sonuç iletisinde verir. Katı içeren çizimde DXF 2010 ya da daha eskisini seçin.
- Yeni sürümlere özgü nesneler (ör. çok sütunlu MTEXT'in yeni alanları) üretilmez; içerik 2004 kapsamındadır.
- Sürüm değiştiren kayıt dosyayı baştan yazar; [dxfpass](dxfpass.md) sınırları geçerlidir. Kaynakta olup yazılamayan kayıtlar (adlı görünüm, UCS, boş pafta, tablo stili, ilişkili ölçü verisi…) kayıttan önce türü ve sayısıyla bildirilir. Aynı sürümde de dosya baştan yazılıyorsa (`DXFPATCH` = 0 ya da kaynak yaması kullanılamadı) aynı bildirim yapılır. Bu yolda başka programdan gelen MLEADER, LEADER + MTEXT; tablo (ACAD_TABLE) ise görünümü aynı kalan blok olur.
- LibreDWG, yazıda düz metin olarak geçen `\U+00C7` gibi dizileri de karaktere çevirir (okuma sınırı).
- Proje paketi ve paylaşma `SAVEFORMAT`'a bakmaz: yeni çizim DXF 2004, DXF'ten açılan çizim kendi sürümüyle yazılır. WBLOCK `SAVEFORMAT` sürümünü kullanır; DXF'ten açılan çizimde "Tüm çizim" kaynağın sürümüyle yazılır. Yazılan sürümü WBLOCK iletisi ve proje paketinin dosya başlığı söyler.
- İkili DXF yazılmaz.
