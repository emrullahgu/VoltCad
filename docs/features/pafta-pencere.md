# Pafta: pencereden model alanı (MSPACE, PSPACE), -LAYOUT, MVIEW

Kod: `src/plot/floating.js` (etkin pencere), `src/ext/layoutcli.js` (komutlar), `src/cmdline/zoom.js` (nXP). Sınama: `tests/pafta-pencere.test.js`, `tests/senaryo-cizim.test.js`.

| Komut | Kısaltma | İş |
|---|---|---|
| MSPACE | MS, MODELALANI | Pencerenin içinden model alanında çalışır. Pencereye çift tıklamak da aynıdır |
| PSPACE | PS, KAGITALANI | Kâğıt alanına döner. Pencerenin dışına çift tıklamak da aynıdır |
| VPMAX / VPMIN | PENCEREBUYUT / PENCEREKUCULT | Pencereyi tüm ekrana büyütür, geri küçültür; pencere ölçeği değişmez |
| MODEL | MODELSEKMESI | Model sekmesine geçer |
| -LAYOUT | LO, LAYOUT | [Kopyala/Sil/Yeni/yeniden adlandır/Geçerli/?] |
| MVIEW | MV, -VPORTS, PENCERE | İki köşe ya da [Sığdır/Kilit/2/3/4] |

- Pencere etkinken çizim ve düzenleme model belgesine yazılır; ZOOM ve PAN pencerenin görünümünü değiştirir.
- Ölçek vermek: `MS`, `Z`, `1/50XP`, `PS`. Bire elli ölçekli pencerede 50 birim kâğıtta 1 birimdir.
- Kilitli pencerede (`MV`, `L`, `ON`) yakınlaştırma pencerenin ölçeğini bozmaz. DWG/DXF'ten kilitli gelen pencere de kilitlidir.
- ZOOM Önceki her pencerenin kendi görünüm geçmişini kullanır.
- Pafta ve pencere işlemleri tek adımda geri alınır. Üzerinde çizim yapılmış paftanın oluşturulması modelde U ile geri alınmaz (içindekiler kaybolmasın); -LAYOUT Sil kullanılır. Hemen ardından ikinci U bu adımı atlar, pafta kalır ve önceki adımlar geri alınır. Geri alma her sekmede kendi yığınıyladır; dönen paftanın adı arada başka paftaya verildiyse "ad (2)" olur. Pafta adı `< > / \ " : ; ? * | = ,` içeremez ve yinelenemez.
- İnceleme kipinde pencereye girilebilir, ama görünüm değişikliği çizime yazılmaz.

## Sınırlar

- Pencereler seçilebilir nesne değildir; MVIEW'da ON/OFF, Object ve Polygonal yoktur.
- Dönük (twist) görünümlü pencerede model alanına girilemez; ölçek VPS ile verilir.
- İmleç etkin pencerenin dışındayken fare tekerleği kâğıdı değil pencereyi yakınlaştırır.
- -LAYOUT'ta şablondan (Template) ve farklı kaydet (SAveas) seçenekleri yoktur.
