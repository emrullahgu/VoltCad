# Çalışma alanları (Workspaces) ve profil dosyası

Kod: `src/workspace/store.js` (saf: depo, geçiş, profil) · `src/ext/workspace.js` (komutlar, pencereler, dişli menüsü) · `src/ui/dock/manager.js` `apply` · testler `tests/u5-calisma.test.js`, `tests/u5-calisma-dom.test.js`, `tests/u5-dock-dom.test.js`. Plan: `docs/arastirma/2026-12-21-urunlesme-plani.md` §5 ve §8.1 Ü5.2.

Çalışma alanı, ekran düzeninin adlandırılmış kaydıdır: paletlerin yeri (yapışık, yüzen, sekmeli), boyutu, görünürlüğü ve kipi, komut satırının yeri, raya sabitlenen modüller, durum çubuğunda görünen düğmeler, şeridin durumu, etkin sekmesi, gizli sekme ve panelleri, menü çubuğunun ve sol araç çubuğunun görünürlüğü. Çizimi değiştirmez.

## Kullanıcı için

### Durum çubuğundaki dişli

Sağ alttaki dişliye tıklayın:

- **Çalışma alanları**: geçerli olan işaretlidir. Tıklanan alana geçilir. Geçerli alana yeniden tıklamak onu kayıtlı hâline döndürür.
- **Geçerli düzeni farklı kaydet…**: ad verin. Ad varsa değiştirmek için onay istenir.
- **Çalışma alanı ayarları…**: menüde görünme, sıra, ad, silme, otomatik kayıt.
- **Çalışma alanı adını göster**: dişlinin yanında ad görünür.
- **Profili dışa aktar… / içe aktar…**
- **Varsayılana dön**: tek tıkla ilk düzen. Kendi çalışma alanlarınız silinmez.

Menü, süren komutu kesmez. Dişli, durum çubuğunun ☰ listesinden gizlenebilir; komutlar yine çalışır.

### Yerleşik çalışma alanı

**Varsayılan** (AutoCAD'deki *Drafting & Annotation*; Türkçe dışındaki dillerde bu adla görünür) hep vardır, yeniden adlandırılamaz ve silinemez. Üzerine kaydedilebilir; **Varsayılana dön** bu değişikliği siler ve ilk düzeni geri getirir.

### Komutlar

| Komut | Türkçe | İş |
|---|---|---|
| `WORKSPACE` | `CALISMAALANI` | [Geçerli yap / Farklı kaydet / Yeniden adlandır / Sil / Ayarlar / ?] |
| `WSSAVE`, `-WSSAVE` | `CALISMAALANIKAYDET` | Kaydet: pencere ya da komut satırı |
| `WSSETTINGS` | `CALISMAALANIAYARLARI` | Ayarlar penceresi |
| `WSRESET` | `VARSAYILANCALISMAALANI` | Varsayılana dön (VoltCAD'e özgü) |
| `WSEXPORT`, `WSIMPORT` | `PROFILDISAAKTAR`, `PROFILICEAKTAR` | Profil dosyası (VoltCAD'e özgü) |

Ad istemlerinde Boşluk adın parçasıdır; Enter gönderir. `?` çalışma alanlarını listeler. Geçerli alan silinemez.

| Değişken | Değer |
|---|---|
| `WSCURRENT` | Geçerli çalışma alanının adı. Atanınca o alana geçilir. Yerleşik alan için her dilde `Varsayılan` ya da `Drafting & Annotation` yazılabilir. |
| `WSAUTOSAVE` | 0: geçişte değişiklikler kaydedilmez (varsayılan). 1: ayrılınan alana kaydedilir. |

LISP örneği: `(setvar "WSCURRENT" "Drafting & Annotation")`.

### Profil dosyası

`voltcad-profil.json` bütün çalışma alanlarını, o anki düzeni ve ayarları taşır; çizim verisi, takma ad ya da anahtar içermez. İçe aktarırken aynı adlı ama farklı bir alan varsa sorulur: sizinki korunur ve dosyadaki "Ad (2)" gibi boştaki ilk adla eklenir ya da sizinki değiştirilir. **Dosyadaki düzene ve ayarlara geç** işaretli değilse ekranınız değişmez, yalnız alanlar eklenir.

### Nerede saklanır

Çalışma alanları bu cihazda saklanır (`voltcad.workspaces`), en çok 100 tane. Kaydedilmemiş düzen değişikliği de uygulama kapanınca kaybolmaz: açılışta en son düzen gelir ([dock](dock.md)).

## Sınırlar

- `WORKSPACE` komutunda **Edit** seçeneği yok (AutoCAD'de CUI penceresini açar; burada `CUI` komutu). Düzeni değiştirip aynı adla kaydedin.
- "My Workspace" düğmesi, menüye ayraç ekleme yok.
- Üst çubuk ve sol araç çubuğunun yeri değişmez; araç çubuğunun yalnız görünürlüğü kaydedilir.
- Şerit ve çubuk bilgisi olmayan eski çalışma alanı ve profil bunları değiştirmez; yeniden kaydedilince eklenir. Bağlamsal sekmeler ve geçici açılma kaydedilmez. Temiz ekran kaydedilmez; alan değişince kapanır.
- Yakalama, takma ad ve seçenek ayarları profile girmez (OPTIONS profilleri: [options](options.md)).
- Masaüstü pencere boyutu ve konumu hatırlanmaz.
- 900 px ve altında palet düzeni uygulanır ama ancak geniş ekranda görünür.

## Geliştirici için

- Depo her işlemde yeniden okunur; iki pencere birbirinin kaydettiği alanı silmez.
- Yüklü olmayan eklentinin paleti kayıtta kalır, uygulanırken atlanır (`normalizeLayout` `known`).
- Durum çubuğu tercihi `statusPrefs.get/set` (`src/ext/statusbar.js`) ile okunur ve yazılır.
- Profil biçimi: `{format: 'voltcad-profile', version: 1, current, autosave, label, live, workspaces[]}`. Okuma `parseProfile`; bozuk kayıtlar atılır ve sayılır, en çok 2 MB.
