# FV DC kablo, DC koruma, DC/AC SPD, FV tek hat şeması ve lisanssız GES proje dosyası (Dalga 2e-7 + 2e-9)

**Ne yapar:** STRING (Dalga 2e-6) ile kurulan FV dizi tasarımını elektrik tarafında tamamlar:

- **GESDC** — string ve ana DC (alt dizi) kablolarını boyutlandırır (H1Z2Z2-K / EN 50618 akım taşıma, sıcaklık ve gruplama katsayısı, gerilim düşümü, kablo kaybı), string aşırı akım korumasını (gPV) **Np kuralıyla** belirler ve seçer, alt dizi korumasını, DC yük ayırıcıyı ve birleştirici (combiner) kutu düzenini verir; DC SPD (Tip 1 / Tip 2, Ucpv, Iscpv, Up ≤ 0,8·Uw, 10 m kuralı) ve evirici AC çıkışını (kesici, kablo, gerilim düşümü, AC SPD) denetler. Bulgular **"pvprot" kural paketiyle** MESAJLAR / KURALDENETIM'de görünür.
- **GESSLD** — DC (stringler → [gPV] → birleştirici kutu → ana DC kablosu → DC SPD → DC yük ayırıcı → evirici MPPT girişleri) ve AC (evirici → çıkış kesicisi / AC SPD → FV AC barası → ana kesici + AC SPD → çift yönlü sayaç → [trafo] → şebeke bağlantı noktası) tek hat şemasını çizime yerleştirir; kablo tipi / kesiti ve koruma cihazları GESDC sonucundan yazılır.
- **GESRAPOR** — Türkiye lisanssız (çatı / arazi) GES proje dosyası şablonunu PDF olarak üretir: kapak (künye), genel bilgiler, modül / evirici tabloları, string hesabı, DC / AC kablo hesabı, koruma, topraklama ve YKS notları, tek hat referansı, kontrol listesi ve sorumluluk notu.

> **Ön tasarım denetimidir; resmî form, mevzuat yorumu ya da onaylı hesap değildir.** Dayanak: **IEC 62548-1:2023**, **IEC 60364-7-712:2017**, **IEC 61643-32:2017** (+ IEC 61643-31 ürün değerleri), **IEC 62305-3:2010** (ayırma mesafesi, `src/lightning.js`), IEC 60364-5-52 (gruplama, AC kablo), IEC 60364-5-53 / 4-44 (AC SPD, `src/net/protection.js`). Standart metni ve tabloları çoğaltılmaz; bağıntılar yeniden türetilmiştir. "Doğrulanmalı" diye işaretlenen madde numaraları, çarpanlar ve kablo verisi lisanslı metinden / üretici veri sayfasından doğrulanmalıdır. Ürün ya da yazılım markaları komut / arayüz adı olarak kullanılmaz.

## Komutlar
| Komut | Diğer adlar | İş |
|---|---|---|
| `GESDC` | `FVDC`, `DCKABLO`, `GESKORUMA` | DC kablo / koruma / SPD / AC çıkışı penceresi (Hesap sekmesinde de: "FV DC kablo, koruma ve SPD (IEC 62548-1)") |
| `GESSLD` | `FVTEKHAT`, `GESTEKHAT` | Tek hat şemasını yerleştirir: sol üst köşe noktası seçilir; sayı yazmak sembol boyunu değiştirir; ilk boy çizim ölçeğinden (ya da `TEXTSIZE`'dan) bulunur |
| `GESRAPOR` | `FVRAPOR`, `LISANSSIZRAPOR` | Lisanssız GES proje dosyası (PDF): künye alanları + elle işaretlenen kontrol listesi maddeleri |

Menü: **Elektrik → Güneş enerjisi (GES)** altında "FV DC kablo, koruma ve SPD…", "FV tek hat şeması çiz…", "Lisanssız GES proje dosyası (PDF)…". Önce **STRING** ile modül, evirici, saha sıcaklıkları ve düzen (Ns × Np, MPPT, evirici sayısı) girilmelidir.

## Model
- **Girdi:** STRING tasarımı (modül / evirici verisi, saha, MPPT düzeni, paralel grup, string sigortası) ve tasarım başına GESDC ayarı. <!-- geliştirici -->`src/net/model.js`'e dokunulmaz (FV kaynak türleri başka birimde).<!-- /geliştirici -->
- **MPPT grubu:** kullanılan her MPPT için (tüm eviriciler özdeş kabul edilir) — Voc,maks, ISC MAX, string koruması, string kablosu, birleştirici kutu düzeni, ana DC kablosu + alt dizi koruması, toplam ΔU, DC yük ayırıcı, DC SPD, kayıp.
- **AC tarafı:** evirici başına Ib, çıkış kesicisi, AC kablosu, ΔU; toplam akım ve ana kesici; bağlantı panosu ve evirici çıkışı AC SPD.
- **YKS durumu:** GESDC ayarı ("var" / "yok") önce; yoksa BOYUTLANDIR koruma ayarı ("yapıda yıldırımlık var") ve YILDIRIM ayırma mesafesi verisi (LPS sınıfı, kc / iniş sayısı, km, l, mevcut uzaklık). Ayırma mesafesi **yeni formülle yazılmaz**: ayırma mesafesi hesaplanır (IEC 62305-3 6.3, Denk. 4).

## Bağıntılar
**Akım (STRING'den):** ISC MAX = K_I · ISC STC, K_I ≥ 1,25 (IEC 62548-1:2023 tanımı — madde no. doğrulanmalı).

**String aşırı akım koruması** (IEC 62548-1:2023; IEC 60364-7-712:2017 712.433 — madde no. ve 1,35 çarpanı doğrulanmalı):
- Gereksinim: **(Np − 1) · ISC MAX > k · I_MOD_MAX_OCPR** — **Np aynı noktaya paralel bağlı string sayısıdır, seri modül sayısı Ns DEĞİLDİR**. k = 1 ya da 1,35 (STRING ayarı). Np varsayılan MPPT başına; ortak bara için STRING'deki "ortak bara paralel string sayısı". Sigorta SAYISI ise MPPT'nin kendi string sayısı × korunan kutup sayısıdır (ortak bara grubu ölçütü yalnız gereksinimi belirler).
- gPV anma aralığı: **1,5 · ISC MOD < In < 2,4 · ISC MOD ve In ≤ I_MOD_MAX_OCPR**; en küçük standart değer seçilir. Çarpanlar ikincil kaynaklara dayanır — **doğrulanmalı** (`FUSE_FACTORS.verified = false`). Anma gerilimi ≥ Voc,maks (IEC 60269-6 gPV).
- Kutup: topraklanmamış (yüzen) dizide **iki kutupta**, bir kutbu işlevsel topraklı dizide topraksız kutupta sigorta.
- Mod: otomatik (gerekirse; STRING'de "string sigortası öngörüldü" işaretliyse her durumda), her durumda, yok ("yok" + gerekli → `PVE.FUSE.NEED`, hata). Sigorta kullanılıp anma gerilimi Un girilmemişse `PVE.FUSE.UN` **kontrol edilemedi** olur.

**Kablo** (IEC 62548-1:2023 kablo akım değerleri ilkesi; IEC 60364-7-712 712.523 — doğrulanmalı):
- String kablosu gerekli akımı: korumasız **max(ISC MAX, (Np − 1) · ISC MAX)**; korumalı **max(ISC MAX, In)**. Kutu ve alt dizi sigortası olsa da korumasız string kablosundaki ters akım, kaynakları yalnız diğer stringler olduğundan (Np − 1) · ISC MAX'ı aşamaz.
- Ana DC (birleştirici kutu → evirici) kablosu: **n_string,kutu · ISC MAX**; alt dizi koruması varsa **max(…, In_alt)**; alt diziler paralel ve koruma "yok" seçiliyse kablo **(n_alt − 1) · ISC MAX,alt** ters akımına göre büyütülür.
- **Iz′ = Iz(döşeme) · kθ(ortam) · kg(gruplama)** — Iz ve kθ `data/pv/cable-en50618.json` (60 °C ortam tabanı; tabanın altında kθ = 1, aradaki sıcaklıkta bir üst değer), kg IEC 60364-5-52 Tablo B.52.17 (`src/ampacity.js groupFactor`). Döşeme: havada tek kablo / yüzeyde tek kablo / yüzeyde bitişik iki kablo.
- İletken sıcaklığı **θ ≈ Ta + (θ_taban − Ta) · (I / Iz′)²** (θ_taban = 120 °C, aşılmaz; elle verilebilir). **R′(θ) = R′20 · [1 + 0,00393 · (θ − 20)]** (IEC 60228 sınıf 5 kalaylı bakır R′20).
- **ΔU = 2 · L · I · R′(θ)**, %ΔU = 100 · ΔU / (Ns · Vmp,STC), I = Imp (string) ya da n · Imp (ana). **Kayıp = 2 · L · I² · R′(θ)** (STC işletme akımı); toplam = (string kaybı · Np + her kutunun kendi string sayısıyla ana kablo kaybı) · evirici sayısı.
- Kesit: kullanıcı sabitlemediyse **akım ve ΔU ölçütlerinin büyüğü** (tablodaki en küçük uygun kesit). String ve ana kablo tek tek uygun olduğu hâlde toplam ΔU sınırı aşılıyorsa otomatik kesitler büyütülür: sınırı sağlayan kesitlerden en az bakır isteyeni seçilir ve notlarda yazılır; elle girilen kesit değişmez. ΔU sınırları (string / ana / toplam) kullanıcı girdisidir (varsayılan %1 / %1 / %1,5) — standart sınırı değildir.

**Alt dizi koruması** (IEC 62548-1:2023 — madde no. ve çarpanlar doğrulanmalı): n_alt > 1 ve **(n_alt − 1) · ISC MAX,alt > Iz′(ana kablo)** → gerekli; aralık **ISC MAX,alt ≤ In ≤ min(2,4 · ISC STC,alt, Iz′)**. İkiden fazla paralel alt dizide bilgi bulgusu (standart metniyle doğrulayın).

**DC yük ayırıcı** (IEC 60364-7-712 712.536.2; IEC 60947-3 DC-PV kullanım kategorisi — doğrulanmalı): **Ue ≥ Voc,maks (T_min)**, **Ie ≥ Np · ISC MAX** (evirici girişi); kutu varsa kutu çıkışı için Ie ≥ n_string,kutu · ISC MAX. Değerler girilmezse yalnız gereksinim yazılır (entegre değilse "kontrol edilemedi").

**Birleştirici kutu:** "otomatik" → MPPT girişi sayısı yetmiyorsa (giriş sayısı bilinmiyorsa string sigortası gerekiyor ve Np > 2 ise). MPPT başına kutu (alt dizi) sayısı kullanıcı girdisi; stringler kutulara eşit dağıtılır (ör. 7 string / 3 kutu → 3/2/2), sigorta sayısı = giriş × kutup.

**DC SPD** (IEC 61643-32; IEC 61643-31 — madde no. doğrulanmalı):
- Tip: dış YKS var **ve** ayırma mesafesi sağlanmıyor → **Tip 1 (1+2)**; YKS var, ayırma bilinmiyor → güvenli tarafta Tip 1; YKS yok ya da ayırma sağlanıyor → Tip 2; YKS bilinmiyor → Tip 2 (not).
- **Ucpv ≥ Voc,maks**; **Iscpv ≥ SPD noktasındaki ISC MAX toplamı** (evirici girişi Np · ISC MAX; kutu tarafı n_string,kutu · ISC MAX).
- **Up,etkin = Up + bağlantı düşümü (≈ 1 kV/m, `src/net/protection.js`) ≤ 0,8 · Uw** (evirici DC / modül darbe dayanımı; ≈ %20 pay — doğrulanmalı). Bağlantı iletkeni ≤ 0,5 m; boyu girilmemişse iletken düşümü 0 sayılmaz: yalnız aşım kesindir, uygunluk **kontrol edilemedi** olur (AC SPD'de de).
- **10 m kuralı:** evirici SPD'si ile modüller arası kablo (varsayılan string + ana DC uzunluğu) > 10 m → modül / kutu tarafında ek DC SPD.

**AC SPD ve AC çıkışı**<!-- geliştirici --> (`src/net/protection.js` ile aynı ölçütler)<!-- /geliştirici -->: bağlantı panosunda SPD; YKS varsa **Tip 1 (1+2)**; **Uc ≥ 1,1·U0** (TN / TT) ya da **√3·U0** (IT); **Up + bağlantı ≤ Uw** (aşırı gerilim kategorisi, IEC 60364-4-44 Tablo 443.2); evirici ile pano SPD'si arası > 10 m → evirici AC uçlarında ek Tip 2. Ib = evirici en büyük AC akımı (yoksa **P / (√3 · U · cosφ)**, not); **In ≥ Ib** (en küçük standart değer; üretici kesici önerisi ayrıca denetlenir); AC kablosu Cu, yalıtımı yazılan kablo tipinden (PVC ya da XLPE)<!-- geliştirici -->, `src/ampacity.js` (`minSectionForIn`)<!-- /geliştirici -->; "AC kesit: otomatik" akımı **ve** ΔU sınırını birlikte sağlayan en küçük kesiti seçer, hangisinin belirlediği notlarda yazar (kablo boyu girilmemişse ya da 300 mm² bile sınırı sağlamıyorsa kesit akıma göredir, not düşülür); **%ΔU = 100 · √3 · Ib · R · cosφ / U** (1 fazda 2 · Ib · R · cosφ / U0), R = L / (56 · S) · [1 + 0,00393 · (θ − 20)], θ = Ta + (90 − Ta) · (Ib / Iz′)² (reaktans katılmaz). U evirici kaydındaki AC gerilimidir (yoksa pencere ayarı, not düşülür). Girilmemiş (boş / 0) kablo boyu ya da sınırla ΔU **kontrol edilemedi** olur. Boşaltılan ortam sıcaklığı ya da gruplanan devre sayısı (DC ve AC) varsayılana dönmez: Iz′ ve ΔU **kontrol edilemedi** olur. Evirici akımı, anma gücü ve gerilimi bağdaşmıyorsa (Iac < 0,9 · P / (√3 · U), U < 100 V — programın birim hatası ölçütleri) AC kesici, kablo, ΔU ve Uc onaylanmaz.

- **Karar:** STRING denetiminin hata düzeyindeki bulguları (ör. `PV.VOC.INV`, `PV.VOC.MOD`, `PV.ISC`, `PV.MPPT`; `PV.REV` hariç — koruma gereksinimini GESDC kendi sigorta ayarıyla denetler; `PV.INPUTS` hariç — giriş sayısı aşımı birleştirici kutuyla çözülür, kutu "yok" ise `PVE.BOX.NEED`) GESDC sonucuna `PVE.STRING` (hata; `src` = asıl kod) olarak taşınır: string sınırı aşılmışsa kablo / koruma denetimleri geçse bile karar "UYGUN DEĞİL" olur (panel, GESSLD bildirimi, rapor uyarısı). Kablo ve koruma hesapları yine yapılır. `PVE.STRING` "pvprot" paketinde bulgu üretmez (aynı bulgu STRING kural paketinden gelir).

## Kural paketi "pvprot" (`src/rules/pv-protection.js`)
Yerleşik paket (kaynak `pv`, kapsam `project`). Yalnız **GESDC ayarı olan** tasarımlar denetlenir (STRING tasarımı tek başına SPD vb. bulgusu üretmez). Kodlar: `PVE.STR.IZ`, `PVE.MAIN.IZ`, `PVE.FUSE.NEED`, `PVE.BOX.NEED`, `PVE.SUB.NEED`, `PVE.FUSE.WIN`, `PVE.FUSE.UN`, `PVE.SUB.WIN`, `PVE.SW.UE`, `PVE.SW.IE`, `PVE.SPD.TYPE`, `PVE.SPD.UCPV`, `PVE.SPD.ISCPV`, `PVE.SPD.UP`, `PVE.AC.BRK`, `PVE.AC.CABLE`, `PVE.AC.SPD.TYPE`, `PVE.AC.SPD.UC`, `PVE.AC.SPD.UP`, `PVE.STR.VD`, `PVE.MAIN.VD`, `PVE.VD.TOTAL`, `PVE.AC.VD` (hata); `PVE.SPD.MISSING`, `PVE.SPD.LEAD`, `PVE.SPD.NEAR`, `PVE.AC.SPD.MISSING` (YKS varsa hata), `PVE.AC.SPD.LEAD`, `PVE.AC.SPD.NEAR` (uyarı); `PVE.SW.DATA`, `PVE.INPUT` (kontrol edilemedi); `PVE.SUB.INFO`, `PVE.DATA` (bilgi: doğrulanmamış kablo verisi). Bulgu kimliği tasarım + kod + MPPT + konumdan türetilir (yok sayma kalıcıdır).

## Tek hat şeması (`src/pv/sld.js`)
- Saf üretici: `buildPvSld(sonuç, {s, origin, maxInv})` → `{ents, blocks, bbox, counts}`. Dikey akış; MPPT başına bir sütun (`Np × string (Ns × Pmax)`); birden çok MPPT'de her kol evirici gövdesinde kendi girişinde biter, kollar birleşmez; evirici AC parafudru evirici ile çıkış kesicisi arasındadır; evirici başına bir blok; evirici sayısı 4'ten büyükse tek blok + "Evirici × n (özdeş)".
- Katmanlar: `FV-TEKHAT` (semboller), `FV-TEKHAT-HAT` (hatlar), `FV-TEKHAT-YAZI` (yazılar). Yazılar: string kablosu `H1Z2Z2-K 1×S mm², L m` + ΔU, gPV (In × kutup, Un ≥ Voc,maks), birleştirici kutu (giriş / sigorta sayısı), ana DC kablosu, DC SPD tipi ve Ucpv, DC yük ayırıcı (Ue / Ie), evirici (kW, MPPT), AC kablosu, kesiciler, AC SPD, sayaç, trafo (OG bağlantıda), şebeke bağlantı noktası, sorumluluk notu. Tanımlanmamış SPD'ler "(öngörülmeli)" ile yazılır.
- **Yeni semboller** (`src/symbols.js`, kategori `fv`, katman `E-FV`; VoltCAD'in kendi çizimi): `VC_FV_STRING` (modül dizisi), `VC_FV_BIRLESTIRICI` (birleştirici kutu), `VC_FV_EVIRICI` (DC/AC evirici), `VC_FV_DC_AYIRICI` (DC yük ayırıcı), `VC_SAYAC_CIFT` (çift yönlü sayaç), `VC_SEBEKE` (şebeke bağlantı noktası). Mevcut `VC_SIGORTA`, `VC_PARAFUDR`, `VC_MCB`, `VC_TRAFO`, `VC_TOPRAKLAMA` kullanılır. Tüm semboller Sembol paletinde ve SAYIM'da (patlatılmış örnek araması) kullanılabilir.
- Şema sıradan çizim nesneleridir (INSERT / LINE / TEXT) → DXF / DWG'ye yazılır; tek geri alma adımıyla eklenir. Hesap değişirse şema yeniden üretilmelidir (canlı bağ yoktur).

## Lisanssız GES proje dosyası (`src/pv/trreport.js`, `data/pv/tr-checklist.json`)
- Bölümler: 1 genel bilgiler, 2 modül, 3 evirici, 4 string hesabı (STRING denetim tablosu), 5 DC kablo hesabı (hat / kablo / L / I_gerekli / Iz′ / ΔU / kayıp), 6 AC kablo hesabı, 7 koruma ve aşırı gerilim, 8 topraklama ve YKS notları, 9 tek hat referansı (pafta), 10 kontrol listesi, 11 kabuller ve sorumluluk. PDF'te yer imleri vardır.
- **Kontrol listesi** (24 madde; genel, proje, DC, AC, koruma, topraklama, yapı, devreye alma): her maddede bölüm, metin, dayanak, bağlı kural kodları, doğrulama tarihi ve durum vardır. Dayanaklarda yalnız yönetmelik adı, RG tarih / sayı ve (biliniyorsa) madde atfı vardır — **mevzuat metni kopyalanmaz**; madde numaraları bilinmediği için `null` ve "madde no. doğrulanmalı" yazılır. Tüm maddeler **"kullanıcı doğrulamalı"** durumundadır. Kaynaklar: Lisanssız Elektrik Üretim Yönetmeliği (RG 12.05.2019 / 30772), Elektrik Tesisleri Proje Yönetmeliği, Elektrik İç Tesisleri Yönetmeliği, Topraklamalar Yönetmeliği, Kuvvetli Akım Tesisleri Yönetmeliği, Bağlantı ve Sistem Kullanım Yönetmeliği, Binaların Yangından Korunması Hakkında Yönetmelik, kurumun kesin proje kapsamı, IEC standartları — hepsi `dogrulandi: false`. 2025–2026 değişiklikleri ve EPDK kararları esas alınmadı (birincil kaynaktan açılamadı); hiçbir eşik bu dosyadan koda gömülmez.
- Durum: maddenin `kontrol` kodlarından biri hata → "UYGUN DEĞİL", uyarı → "uyarı", veri eksik → "kontrol edilemedi", hepsi geçti → "hesapla uygun (doğrulanmalı)"; kodsuz madde "kullanıcı doğrulamalı" ya da GESRAPOR penceresinde işaretlendiyse "kullanıcı işaretledi".

## Nerede saklanır

GESDC ayarları, künye ve denetim listesi `.vcad` dosyasında saklanır.

<!-- geliştirici -->
- GESDC ayarları, künye ve denetim listesi `.vcad` dosyasında saklanır. Ayar: `{earthing, string: {L, S, install, Tamb, group, groupMode, Tcond}, main: {…}, izOverride: {kesit: Iz}, combiner, nSub, fuse: {mode, In, Un}, sub: {mode, In}, sw: {Ue, Ie, integrated}, vd: {string, main, total}, spd: {lps, sepKept, dc, near, UwInv, UwMod, Lcable}, ac: {U, U0, sys, cosphi, L, S, method, Tamb, group, In, vdLimit, cableType, spd, spdInv, Lspd, uwCat, connection, trafo_kVA, mainIn}, report}`.
<!-- /geliştirici -->
- DXF / DWG: tek hat şeması çizim nesneleri ve sembol blokları olarak.
- "Elektrik hesap raporuna ekle" işaretli ayarlar "3A. Ek hesaplar" altına yazılır; hatalar "4. Sonuç" listesine eklenir.

## Kabuller ve sınırlar
- Kablo akım taşıma ve sıcaklık katsayısı tablosu **gösterge veridir** (üretici veri sayfalarında EN 50618 Ek A'ya atıfla yayımlanan tipik değerler; `verified: false`). Kullanıcı seçilen kablonun veri sayfasından doğruladığı Iz değerini kesit başına girebilir (`izOverride`); girilen değer "doğrulanmış" sayılır.
- 60 °C'nin altındaki ortamda kθ = 1 alınır (daha düşük ortamdaki artış kullanılmaz — güvenli taraf).
- Tüm eviriciler ve aynı sıradaki MPPT grupları özdeş kabul edilir; en uzun string uzunluğu tüm stringlere uygulanır (güvenli taraf).
- Gerilim düşümü ve kayıp STC işletme akımıyla (Imp) hesaplanır; yıllık enerji kaybını `GESVERIM` hesaplar ([pvyield.md](pvyield.md)).
- Kısa devre katkısı / şebeke bağlantı ön değerlendirmesi (gerilim yükselmesi, ters güç) bu birimin dışındadır; `GESBAGLANTI` yapar ([gridconn.md](gridconn.md)).
- Bu birim topraklama / eşpotansiyel ve LPS yerleşim tasarımı yapmaz; yalnız ayırma mesafesi sonucunu ve notları raporlar. Topraklama ve eşpotansiyel denetimi `GESTOPRAK` komutundadır ([pvcomm.md](pvcomm.md)).
- gPV çarpanları (1,5 / 2,4), alt dizi aralığı, Up ≤ 0,8·Uw ve 10 m kuralı ikincil kaynaklara göre yazılmıştır ve **doğrulanmalıdır**; madde numaraları (712.433, 712.523, 712.534, 712.536) da öyle.
- Bu hesap bir mühendislik yardımcısıdır; onaylı tasarım hesabının, üretici verisinin ve proje müellifinin sorumluluğunun yerine geçmez. Proje dosyası şablonu resmî başvuru formu değildir.

- Evirici AC kablosunda ΔU yüzdesi eviricinin kendi AC gerilimine (ör. 800 V) göredir; veri sayfasında gerilim yoksa ayardaki gerilim kullanılır.
- Birden çok tek fazlı eviricide ana akım ΣIb = n·Ib alınır (faz dağılımı hesaba katılmaz; güvenli taraf).
- Tek hat şeması ve proje dosyasında sayılar ve döşeme adları çıktı dilindedir; hesap denetim iletileri arayüz dilinde kalır.

## Dosyalar
`src/pv/dccable.js`, `src/pv/dcprotect.js`, `src/pv/spd.js`, `src/pv/elecdesign.js`, `src/pv/sld.js`, `src/pv/trreport.js`, `src/rules/pv-protection.js`, `src/ext/pvelec.js`, `data/pv/cable-en50618.json`, `data/pv/tr-checklist.json`; `src/symbols.js` sonuna FV sembolleri eklendi (`// ---- d2u/pvelec ----`). Testler: `tests/pvelec.test.js` (el hesapları), `tests/pvelec-sld.test.js` (tek hat, semboller, proje dosyası — yapısal), `tests/pvelec-ext.test.js` (komutlar, kalıcılık, sahte ana makine).

## Çizim ve ayarla tutarlılık
- **String boyu (`PVE.STR.LEN`):** GESDC'deki string kablosu boyu (başlangıç değeri 30 m), çizime işlenen yerleşimdeki (GESYERLES) en uzun string hattından kısaysa bildirilir ve gerilim düşümü (`PVE.STR.VD`, `PVE.VD.TOTAL`) çizimdeki uzun boyla değerlendirilir. Çizimdeki boyla sınır aşılıyorsa sonuç UYGUN DEĞİL olur; aşılmıyorsa uyarıdır. Kesit, kayıp ve kablo toplamı ayardaki boyla hesaplanır, bu yüzden boyu düzeltin. Birleştirici kutu varsa string ve ana DC boyunun toplamı karşılaştırılır. Penceredeki düğme çizimdeki boyu alır; bütün MPPT'ler birleştirici kutuluysa girilmiş ana DC boyu bu boydan düşülür. Yerleştirmeden sonra girdisi değişen yerleşimin (GESYERLES "yeniden yerleştirin" der) hat boyları kullanılmaz: girilen boyla uygun çıkan gerilim düşümü "kontrol edilemedi" olur ve boy çizimden alınamaz. Yerleşimin arazi yüzeyi onay bekliyorsa boylar taslaktır, sonuç yine "kontrol edilemedi" olur.
- **Yerleşim ile uyum (`PVE.LAYOUT`, uyarı):** çizime işlenen yerleşimin (GESYERLES) modülü, gücü, modül sayısı ya da stringleri bağlı STRING tasarımından farklıysa iki değer birlikte yazılır; hesap STRING'deki değerler içindir. Modül ya da string hatları yerleştirmeden sonra silinmiş, taşınmış ya da çoğaltılmışsa çizimdeki boylar kullanılmaz; girilen boyla uygun çıkan gerilim düşümü "kontrol edilemedi" olur.
- **Tek hat şeması (`PVE.SLD`, uyarı):** GESSLD yazı, sembol ve hatları tasarımın kimliğini taşır (`pvSld`, DXF'te VOLTCAD XDATA). Hesap değişip şemadaki yazılar eskiyince ya da şemadan bir sembol, hat veya yazı silinince GESDC penceresi, MESAJLAR, elektrik hesap raporu ve GESRAPOR bunu yazar. Şema kendiliğinden yenilenmez: `SEMAGUNCELLE` yerinde yeniler ve silinen parçaları da geri getirir. rc.6 ve öncesinde çizilmiş izli şemalarda sembollerin izi olmadığından şemayı silip GESSLD ile yeniden çizmeniz istenir. Tasarımı projeden silinmiş şema ile tasarım kimliği taşımayan eski sürüm şeması `GES.CIZIMESKI` ile bildirilir; ikincisinin güncelliği kontrol edilemez.
- **AC kablo tipi:** akım taşıma ve işletme sıcaklığı yazılan tipin yalıtımıyla hesaplanır (N2XH, YXV … XLPE 90 °C; NYY, NYM … PVC 70 °C). Alüminyum (NAYY, NA2XY …) ve 60 °C kauçuk (H07RN-F) kablonun tablosu yoktur: AC kablo ve gerilim düşümü "kontrol edilemedi" olur.
- **Alt dizi koruması "var":** tek kutuda da seçilen cihaz denetlenir ve şemaya yazılır; "otomatik" yalnız birden çok kutuda gerekirse koruma koyar.
- **Trafo gücü (`PVE.AC.TRAFO`, hata):** OG bağlantıda girilen trafo gücü eviricilerin toplam AC gücünden (cos φ'ye bölünmüş) küçükse. Trafo gücü girilmemişse "kontrol edilemedi" yazılır ve tasarım uygun sayılmaz.
- **Aşılan gerilim düşümü:** girilen sınır (AC, string, ana DC, toplam) aşılıyorsa sonuç her zaman UYGUN DEĞİL olur; kesiti elle girmiş olmanız ya da aşımın yalnız girilen boydan gelmesi sonucu değiştirmez. Otomatik kesitte sınırı hiçbir tablo kesiti sağlamıyorsa bu da yazılır.
