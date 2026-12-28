# Kopyalama panosu ve sürükle-bırak (COPYCLIP, PASTECLIP, COPYBASE…)

Kod: `src/clipboard/clip.js` (saf: pano biçimi, çizime uyarlama) · `src/ext/clipboard.js` (komutlar, tarayıcı olayları, sürükle-bırak) · `electron/ipc/clipboard.cjs` (masaüstünde pano okuma) · testler `tests/u3-pano.test.js`. Plan: `docs/arastirma/2026-12-21-urunlesme-plani.md` §8.1 Ü3.5.

## Kullanıcı için

| Komut | Kısayol | Türkçe ad | Ne yapar |
|---|---|---|---|
| `COPYCLIP` | Ctrl+C | `PANOYAKOPYALA` | Seçimi kopyalama panosuna alır. Baz noktası seçim kutusunun sol alt köşesidir |
| `CUTCLIP` | Ctrl+X | `PANOYAKES` | Kopyalama panosuna alır ve çizimden siler |
| `COPYBASE` | Ctrl+Shift+C | `BAZLAKOPYALA` | Baz noktasını sorar, sonra kopyalar. Seçim yoksa önce baz noktası, sonra nesneler istenir |
| `PASTECLIP` | Ctrl+V | `YAPISTIR` | Ekleme noktasını sorar; nesneler imleçte görünür |
| `PASTEBLOCK` | Ctrl+Shift+V | `BLOKYAPISTIR` | `A$C…` adlı tek blok olarak yapıştırır |
| `PASTEORIG` | — | `ASLINAYAPISTIR` | Kaynak çizimdeki koordinatlara yapıştırır, nokta sormaz |

Komutlar sağ tık menüsündeki **Kes / kopyala / yapıştır** alt menüsünde de vardır. macOS'ta Ctrl yerine ⌘ kullanılır.

- Kopyalama panosu başka çizim açılınca silinmez. Nesneler başka bir VoltCAD penceresine ya da tarayıcı sekmesine de yapıştırılabilir.
- Nesnelerin kullandığı katman, çizgi tipi, yazı stili, ölçü stili, çoklu kılavuz stili, tablo stili ve bloklar da gelir. Çizimde aynı adlı tanım varsa **çizimdeki** kullanılır; blok içeriği farklıysa ileti bunu söyler.
- Çizim birimleri (INSUNITS) farklıysa nesneler ölçeklenir (ör. metreden milimetreye ×1000). Biri birimsizse ölçeklenmez.
- Bütün üyeleri kopyalanan grup, yapıştırınca adsız grup (`*A1`…) olur (blok olarak yapıştırmada olmaz).
- Yapıştırma tek geri alma adımıdır. Geri alınca yapıştırmayla gelen katman, blok, çizgi tipi ve yazı stili tanımları da silinir; bu arada başka yerde (ör. bir paftada) kullanılan tanım kalır. Yineleme tanımları geri koyar.
- Betikte, makroda ve LISP `(command …)` içinde sonraki komut, kopyalama panosu okunup yapıştırma bitince çalışır.
- Kopyalama panosunda düz metin varken çizimde Ctrl+V çok satırlı yazı (MTEXT) ekler. Metin sekme içeriyorsa (Excel hücreleri) [tablo](tablo.md) eklenir. İmleç komut satırındaysa ya da bir komut sürüyorsa metin çizime eklenmez.
- Komut satırında, bir panelde ya da pencerede yazı seçiliyse Ctrl+C o yazıyı kopyalar.
- İnceleme modunda kopyalama çalışır, kesme ve yapıştırma çalışmaz.

### Sürükle-bırak

Seçili bir nesnenin üstünde (tutamaçta değil) basıp sürükleyin:

- **Sol düğme:** taşır. Bırakırken **Ctrl** (macOS: ⌘) basılıysa kopyalar.
- **Sağ düğme:** bırakınca menü açılır: **Buraya taşı**, **Buraya kopyala**, **Blok olarak yapıştır**, **İptal**.
- Sağ düğme sürüklenmeden bırakılırsa her zamanki sağ tıktır. Süreye bağlı sağ tık açıksa (`SHORTCUTMENU` 16) menü, `SHORTCUTMENUDURATION` dolunca düğme basılıyken açılır.
- **Esc** ya da tuval dışına bırakmak iptal eder. Seçim kalır.

Seçili olmayan nesneden ya da boş yerden başlayan sürükleme eskisi gibi seçim penceresidir. Dokunmatikte sürükleme kaydırmadır.

### Sınırlar

- VoltCAD'in kopyalama panosu AutoCAD ile ortak değildir: AutoCAD'den kopyalanan nesne yapıştırılamaz. Başka programa yapıştırılınca VoltCAD'in metin verisi görünür (resim olarak yapıştırma yok).
- Nesneler pencereler arasında **sürüklenemez**; Ctrl+C / Ctrl+V kullanın.
- Geometrik kısıtlamalar kopyalanmaz. KES ve sürükleyerek taşıma sırasında kilitli ve donuk katmanlardaki nesneler atlanır.
- Pafta penceresi yalnız paftaya yapıştırılır (`pafta.md`); modele ve bloğa girmez.
- Web'de menüden ya da komut satırından yapıştırınca tarayıcı kopyalama panosu izni sorabilir. İzin verilmezse bu pencerede son kopyalanan nesneler yapıştırılır. Ctrl+V izin istemez.
- 128 milyon karakteri aşan seçim yalnız kopyalandığı pencerede yapıştırılabilir.
- Sürüklemede nesne yakalama (OSNAP) çalışmaz. Kesin konum için TAŞI ya da KOPYALA kullanın.

## Geliştirici için

- Pano metni: `VOLTCAD-CLIP/1 <25 haneli kimlik> <nesne sayısı>\n{json}`. Aynı metin iki biçimde yazılır: özel MIME `application/x-voltcad-clip` ve `text/plain`. Düz metin yedeği gereklidir: Ctrl+Shift+V olayında tarayıcı yalnız düz metin verir.
- Ctrl+C / X / V `copy`, `cut`, `paste` olaylarıyla çalışır. Menüden kopyalama aynı olayı `execCommand('copy')` ile üretir.
- Masaüstünde `clipboard-read` izni kapalı kalır (docs/features/security.md). `desktop.call('clipboard', 'read')` yalnız VoltCAD biçimindeki metni döndürür; panodaki başka içerik için `null` gelir.
- `decodeClip` girdiyi güvenilmez sayar: tür ve ad denetimi yapar, `__proto__` benzeri anahtarları ve `data:image/` olmayan resim adreslerini atar.
- `planPaste` belgeyi değiştirmez; önizleme bu plandan çizilir. `commitPaste` ve `commitPasteBlock` planı uygular. Yapıştırılan nesneler yeni UID ve tanıtıcı alır; ilişkili ölçü ve tarama panodaki nesnelerin kopyalarına bağlanır, dışarıdaki nesneye olan bağ kopar.
- Anonim bloklar (`*U1`, `*D3`…) baz noktası ve içerikle karşılaştırılır; aynısı çizimde başka adla varsa o kullanılır, yeniden yapıştırma kopya biriktirmez.
- Eklenen tablo kayıtları `doc.commit` kancalarıyla (`installTables`) geri alınır ve yinelenir. Tabloları paylaşan belgeler `opts.docs()` ile verilir.
- Pano okunurken aracın `busy` alanı `true` olur; `driveCommand` (`src/ext/actrec.js`) bu sürede belirteç vermez. Eşzamansız hazırlanan başka araçlar da bunu kullanabilir.
- Sürükle-bırak bir işaretçi süzgecidir (`registerPointerFilter`, `dragFilter`).
