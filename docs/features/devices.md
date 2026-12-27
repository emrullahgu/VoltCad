# Cihaz / işlev modeli, elektriksel çapraz referans, kontak görüntüsü, kesinti noktaları ve IEC 60617 şema sembolleri

**Dosyalar:** `src/devices.js` (işlev türleri, işlev toplama, cihaz gruplama, kontak kapasitesi, uç adı numaralama, öznitelik yazımı), `src/crossref.js` (adres, kontak görüntüsü, kesinti noktası eşleme, güncelleme planı, denetim bulguları ve kural paketi), `src/ext/devices.js` (komutlar, otomatik güncelleme kancaları, Cihazlar paleti, kalıcılık kayıtları), `src/symbols.js` (sonda `d2y/devices` bloğu: `SCHEM_SYMBOLS`). <!-- geliştirici -->Çekirdekte tek küçük değişiklik: `src/devtag.js` yan işlevleri (kontak, klemens, kesinti, PE) cihaz saymaz ve ana işlev sembollerine varsayılan sınıf verir.<!-- /geliştirici --> Testler: `tests/devices.test.js` (saf mantık), `tests/devices-ext.test.js` (kayıtlar, `.vcad`, otomatik güncelleme, KONTAKATA), `tests/devices-dxf.test.js` (DXF 2004 gidiş-dönüşü).

Araştırma dayanağı: `docs/arastirma/2026-11-30-simaris-eplan-entegrasyonu.md` §3.1 E3–E4, §4.1, §5.2 satır 2c-10. Bağımlılık: 2c-3 (`src/refdes.js`, `src/devtag.js`, `src/projstruct.js` — YAPI, SAYFA, DTNUM).

> **Ad çakışması:** `XREF`<!-- geliştirici --> / `src/xref.js`<!-- /geliştirici --> DWG dış referansıdır. Bu birim şema sayfaları arasındaki **elektriksel** çapraz referanstır; komutları `CAPRAZREF` / `CREFGIT`<!-- geliştirici -->, modülü `src/crossref.js`<!-- /geliştirici -->'tir.

## Ne yapar
- **Cihaz = bir DT.** Aynı tam tanımı (sayfa yapısı + cihazın kendi `ISLEV`/`KONUM` öznitelikleri + `DT`, ör. `=KUM+TP1-K1`) taşıyan şema sembolleri tek cihazın işlevleridir. Ana işlev (bobin, buton, lamba, motor) cihazı temsil eder; yan işlevler (ana kontaklar, yardımcı kontaklar, klemensler) ona bağlıdır. Parça bilgisi (kontak kapasitesi) ana işlevdedir.
- **Çapraz referans:** her kontağın yanına bobininin adresi (`/3.2` = sayfa 3, sütun 2) yazılır; bobinin altına kontak görüntüsü (hangi kontak, uç adları, hangi sayfa/sütunda) çizilir. Kesinti noktaları adlarıyla eşleşir ve birbirlerini gösterir.
- **Otomatik güncelleme:** işlev sembolü taşınınca, eklenince, silinince ya da DT değişince başvurular kendiliğinden güncellenir (aynı alanda aynı geri alma adımında).
- **Denetim:** bobinsiz kontak, bağlanmamış kontak, çift bobin, aynı uç adı, kapasite aşımı, eşsiz / adsız kesinti noktası, sayfasız işlev ve güncel olmayan başvurular kural bulgusu olarak Mesajlar paletine düşer<!-- geliştirici --> (`src/rules.js` tek bulgu şeması, paket `crossref`)<!-- /geliştirici -->.
- **Yeni şema sembolleri** (Semboller sekmesi → `sema` grubu, katman `E-KUMANDA`): bobin, kapayan / açan / değişken kontak, ana kontak, kapayan / açan buton, sinyal lambası, 3~ motor, klemens, kesinti noktası, PE. Her sembolde uç (pin) meta verisi vardır.

## Komutlar
| Komut | İş |
|---|---|
| `CROSSREF`, `CAPRAZREF`, `CREF` | Ayarlar (adres deseni, aynı sayfa deseni, kesinti kipi, kontak görüntüsü, boş kontaklar, eksik uç adlarını önce ata, otomatik güncelleme) + **Güncelle ve denetle** ya da **Yalnız denetle**. Sonuç Mesajlar paletinde `crossref` paketine süzülmüş olarak açılır |
| `CROSSREFUPDATE`, `CAPRAZGUNCELLE`, `CREFU` | Ayar sormadan tüm projede güncelle (eksik uç adları ayarı açıksa önce onlar) |
| `CROSSREFGO`, `CREFGIT` | Seçili işlevin eşlerine git: bobinden kontaklara, kontaktan bobine ve kardeş kontaklara, kesinti noktasından aynı adlı noktalara. Tek eş varsa doğrudan, birden çoksa listeden; gerekirse paftaya geçer, seçer ve yakınlaşır |
| `FNASSIGN`, `KONTAKATA`, `ISLEVATA` | Seçili kontak / klemens / buton sembollerini bir cihaza bağlar: `DT` yazılır; cihazın yapısı işlevin sayfasından farklıysa `ISLEV` / `KONUM` açıkça yazılır; isteğe bağlı eksik uç adları cihazdaki sıradaki numarayla aynı adımda atanır. Hedef: tam tanım (`=KUM-K1`), projede tekse yalnız DT (`-K1`) ya da yeni DT |
| `PINNUM`, `UCNUM`, `BNNUM` | Eksik (ya da tümü) uç adlarını atar; önce eski → yeni listesi |
| `DEVICES`, `CIHAZLAR`, `DEVICELIST` | Sağ panel → **Cihazlar**: cihaz başına işlevler (tür, uç adları, adres, mevcut başvuru, "Git"), kapasite kullanımı, bağlanmamış işlevler, kesinti noktası grupları; arama, "yalnız sorunlu", Güncelle / Ayarlar / Denetle / Uç adları düğmeleri. Güncel olmayan işlevler renkli gösterilir |

Elektrik → Şema ve cihaz menüsünde `CIHAZLAR`, `CAPRAZREF`, `CREFGIT`, `KONTAKATA` ve `UCNUM` bulunur; `CROSSREFUPDATE` menüde yoktur: komut satırından ya da **Cihazlar** sekmesindeki **Güncelle** düğmesinden çalışır. Komutla yapılan her güncelleme **tek geri alma adımıdır**; birden çok alanı (model + paftalar) etkileyen değişiklikler her alanın kendi geri alma yığınına bağlı adımlarla yazılır (`src/multicommit.js`, YAPI/DTNUM ile aynı düzen). Eksik uç adı ataması (seçiliyse) ondan önce ayrı bir adımdır. Ayar değişikliği güncelleme adımıyla birlikte geri alınır.

## Veri modeli
### İşlev (function)
Şemadaki bir INSERT. Türü öncelik sırasıyla: nesnenin `_fnKind` alanı → proje blok eşlemesi (`doc.vcCrossref.fnMap`: `{BLOK: tür | ''}`, `''` = işlev değil) → VoltCAD şema sembolünün `fn` alanı. Dinamik bloklarda etkin durumun bloğu esas alınır.

| Tür | Açıklama | Ana işlev | Kontak sınıfı | Varsayılan uçlar |
|---|---|---|---|---|
| `coil` | Bobin (kontaktör / röle) | evet | — | A1-A2 |
| `power` | Ana (güç) kontağı | — | power | 1-2 (kutup sırasıyla 3-4, 5-6 …) |
| `no` / `nc` / `co` | Kapayan / açan / değişken yardımcı kontak | — | no / nc / co | x3-x4 / x1-x2 / x1-x2-x4 |
| `pbno` / `pbnc` | Buton (kapayan / açan) | evet | no / nc | x3-x4 / x1-x2 |
| `lamp` | Sinyal lambası | evet | — | X1-X2 |
| `motor` | 3~ motor | evet | — | U1, V1, W1 |
| `terminal` | Klemens (cihaz = klemens dizisi, ör. `-X1`) | — | — | dizide sıradaki no |
| `interrupt` | Kesinti noktası (cihaz değil) | — | — | — |
| `pe` | Koruma iletkeni (cihaz değil) | — | — | — |

Öznitelikler (ATTRIB; blok tanımında ATTDEF gerekmez; DWG/DXF ile taşınır):
- `DT`, `ISLEV`, `KONUM` — cihaz etiketi ve yapısı (`src/devtag.js`, docs/features/refdes.md).
- `BN` — bağlantı noktası (uç) adları, `-` ile: `13-14`, `11-12-14`, `A1-A2`; klemenste klemens no (`3`). Görünür, sembolün sağında.
- `KONTAKLAR` — ana işlevde kontak kapasitesi: `3P+2NO+1NC` (P/G ana kutup, NO/NA kapayan, NC/NK açan, CO/DK değişken). Görünmez.
- `KESINTI` — kesinti noktasının adı (potansiyel adı, ör. `L1`, `24V+`). `YILDIZ` = `1` yıldız kipinde merkez noktayı seçer.
- `CREF` — çapraz başvuru metni (komut yazar; elle yazılanın üzerine yazılır). Görünür, sembolün solunda, sağa hizalı.

Nesne alanları: `_fnKind` (işlev türü; DXF'te VOLTCAD XDATA `fnKind`), `_cref` (kontak görüntüsü nesnelerinde `img:<bobin UID>`; XDATA `cref`).

### Cihaz (device)
`{key = full, dt, functions, mains, main, contacts, terminals, capacity, capText}`. Ana işlev seçimi: bobin → buton → öteki ana işlevler (sayfa sırasıyla ilki). Bir cihazda tek bobin / lamba / motor olabilir; birden çok buton öğesi (ör. aynı butonun açan ve kapayan öğeleri) olağandır; farklı aileler (bobin + lamba) birlikte hata sayılır.

<!-- geliştirici -->**`src/devtag.js` ile ilişki:** <!-- /geliştirici -->DTNUM / DTDENETIM yalnız ana işlevleri cihaz sayar. DTNUM bir cihazı yeniden numaralarken eski tam tanımı taşıyan yan işlevleri (kontak, klemens; `collectDevices(..., {subordinates: true})` → `planNumbering` `followers`) yeni DT'ye taşır; tabloda bunlar da görünür. Aynı eski tanımı birden çok cihaz taşıyorsa (kopyalanmış devre, "yalnız çakışan" kipi) her yan işlev en yakın cihaza gider: aynı belge ve sayfa, sonra sayfa farkı, sonra uzaklık. Aynı uçlu (BN) ikincisi bulunmayan ve kopyadan önce çizilmiş kontak özgün cihazda kalır. Kilitli (`_dtLock`) yan işlev taşınmaz, "atlandı" olarak bildirilir. Kesinti noktası ve PE taşınmaz. Yan işlevler (kontak, klemens) ana işlevin DT'sini paylaştığı için orada sayılmaz — aksi hâlde aynı `-K1`'i taşıyan bobin ve kontakları "çakışan tanım" olurdu. Yeni ana işlev sembolleri varsayılan sınıf alır: bobin `KF` (belge ve örneklerdeki `-K1` alışkanlığıyla uyumlu; güç devresini anahtarlayan kontaktör için DTATA'da ya da YAPI blok eşlemesinde sınıf `QA` verilebilir), butonlar `SF`, lamba `PF`, motor `MA`. Proje sınıf eşlemesi (YAPI) ve `_dtClass` bunları geçersiz kılar. Tanınmayan bloklarda eski davranış değişmez.

### Ayarlar (`doc.vcCrossref`, `.vcad` docExt `crossref`)
`{pattern: '/{S}.{C}', samePattern: '', interrupt: 'chain'|'star', image: true, unused: true, autoPins: true, auto: true, maxList: 6, fnMap: {}}`. Varsayılanlar yazılmaz. DXF'e yazılmaz (DXF açılınca varsayılanlar); öznitelikler ve görüntü nesneleri DXF'te eksiksiz taşınır.

## Adres ve metinler
- **Adres** sayfa ızgarasından hesaplanır (`src/projstruct.js` `cellAddress`; SAYFA ile tanımlanan sütun/satır bölmesi). Desen belirteçleri: `{S}` sayfa no, `{C}` sütun, `{R}` satır harfi, `{Y}` sayfa yapısı. Varsayılan `/{S}.{C}` → `/3.4`; satır da istenirse `/{S}.{C}{R}` → `/3.4B`; yapı ile `{Y}/{S}.{C}` → `=KUM/3.4`. Hedef aynı sayfadaysa `samePattern` (ör. `.{C}` → `.4`) kullanılabilir. Bu, IEC 61082-1'deki ızgara (bölge) başvurusu fikrine dayanır; biçimin kendisi proje kabulüdür (standardın madde numarası baskıya göre doğrulanmalıdır).
- **Model alanındaki** semboller, kendilerini gösteren ilk pafta görünüm penceresinin sayfasına düşer (DT numaralamasıyla aynı kural). Hiçbir sayfaya düşmeyen işlevin adresi boştur (bulgu `CREF.SAYFADISI`).
- **Kontak → bobin:** her yan kontağın `CREF`'i ana işlevin adresidir. Ana işlevi olmayan cihazda boş bırakılır (bulgu `CREF.BOBINYOK`).
- **Kontak görüntüsü:** ana işlevin son ucunun altında, dünya eksenine hizalı küçük tablo: üstte ayırıcı çizgi, solda dikey eksen; her satırda kontak simgesi (kapayan / açan / değişken / ana — ana kontakta yay), uç adları ve sağa dayalı adres. Sıra: ana kontaklar, kapayan, açan, değişken; aynı türde uç adı sırası. `KONTAKLAR` verilmişse kullanılmayan kontaklar adressiz satır olarak eklenir (ayar: "boş kontaklar"). Boyutlar sembol boyuyla ölçeklenir. Nesneler `VC-CAPRAZREF` katmanındadır; elle taşınır ya da silinirse bir sonraki güncellemede (bobin / kontak değişikliği ya da `CAPRAZGUNCELLE`) yerine çizilir; o zamana dek `CREF.ESKI` bulgusu görünür (katmanı kapatarak gizlenebilir).
- **Görüntü kapalıysa** bobinin `CREF`'ine kontak adresleri yazılır (en çok `maxList`, fazlası `…(+n)`).
- **Kesinti noktaları:** ad (büyük/küçük harf duyarsız, baştaki/sondaki boşluk atılır) ile gruplanır; sayfa → sütun → yukarıdan aşağı sırası. *Zincir:* her nokta bir sonrakini, sonuncusu bir öncekini gösterir. *Yıldız:* merkez (`YILDIZ=1` ya da sıradaki ilk nokta) tüm ötekilerin adreslerini, ötekiler merkezi gösterir. Tek kalan ya da adsız noktaya metin yazılmaz (bulgu).

## Uç adları (UCNUM, KONTAKATA, CAPRAZREF)
IEC 60947-1 Ek L'deki uç işaretleme **alışkanlığı** esas alınmıştır (alçak gerilim anahtarlama cihazlarında; ek/madde numarası baskıya göre doğrulanmalıdır; numaralar proje kabulüdür ve `BN` ile elle değiştirilebilir):
- Yardımcı kontaklar: iki haneli; **ilk hane sıra no** (cihaz içinde kapayan / açan / değişken ve buton öğeleri arasında paylaşılır), **ikinci hane işlev**: açan `1-2`, kapayan `3-4`, değişken `1-2-4`. Örnek: `13-14`, `21-22`, `31-32-34`. 9'dan sonra sıra no çok haneli yazılır (`103-104`).
- Ana kontaklar: kutup sırasıyla `1-2`, `3-4`, `5-6`, `7-8`.
- Bobin `A1-A2`, lamba `X1-X2`, motor `U1-V1-W1` (IEC 60034-8 alışkanlığı).
- Klemens: dizide (aynı DT) sıradaki boş sayı.
- Dolu uç adları korunur ve sıra no / kutup / klemens no olarak "dolu" sayılır; yalnız eksikler numaralanır ("tümü" kipi hepsini baştan dağıtır). Sıra: sayfa → sütun → yukarıdan aşağı.

## Otomatik güncelleme<!-- geliştirici --> (registerTxHook + registerCommitHook)<!-- /geliştirici -->
- **Aynı alan:** işlev sembolüne ya da DT'li bir INSERT'e dokunan her işlemde (taşı, kopyala, sil, öznitelik değiştir, DTNUM …) işlem kancası (`registerTxHook.after`) cihaz modelini proje genelinde kurar ama yalnız **o alanın** değişikliklerini planlar (`planCrossref(..., {onlyDoc})`: öteki alanların öznitelik klonları ve kontak görüntüsü karşılaştırmaları atlanır) ve aynı geri alma adımına ekler: geri alma bobini ve başvuruları birlikte geri getirir. Ölçüm (40 pafta, 600 bobin, 1200 kontak): kanca düzenleme başına ≈ 165 ms'den ≈ 15 ms'ye indi; tam plan (palet, kural denetimi) görüntü imzası karşılaştırması hızlandırıldığı için ≈ 160 ms'den ≈ 70 ms'ye.
- **Öteki alanlar:** ilgili her işlemden sonra değişiklik kancası (`registerCommitHook`) ertelenmiş tam planı çalıştırır; başka paftalarda değişiklik varsa kısa gecikmeyle her alana kendi "Çapraz referans (otomatik)" adımını yazar. SAYFA / YAPI gibi yalnız veri değiştiren işlemlerden sonra da (sayfa no değişti → adresler) aynı yol çalışır.
- **Geri al / yinele** sonrası hiçbir şey yazılmaz (yinele yığını bozulmasın); Cihazlar paleti ve `CREF.ESKI` bulgusu "güncel değil" durumunu gösterir, `CAPRAZGUNCELLE` tamamlar.
- Kapatma: CAPRAZREF → "Düzenlemede otomatik güncelle". Çizim açılırken güncelleme yapılmaz (dosya değişmiş sayılmaz).
- Kendi yazdığı adımlar kancaları yeniden tetiklemez (`S.busy`). Hata olursa konsola uyarı yazılır ve kanca o işlemde hiçbir şey eklemez; düzenleme etkilenmez.

## Denetim bulguları (paket `crossref`, kaynak `schem`)
| Kod | Şiddet | Durum | Öneri |
|---|---|---|---|
| `CREF.BOBINYOK` | hata | Kontağın cihazında bobin / ana işlev yok | Aynı DT'li bobin yerleştir ya da KONTAKATA |
| `CREF.COKBOBIN` | hata | Cihazda birden çok bobin / lamba / motor ya da karışık ana işlev | DTATA |
| `CREF.UCCAKISMA` | hata | Cihaz içinde aynı uç adı birden çok işlevde (klemenste aynı klemens no) | BN düzelt / UCNUM |
| `CREF.KAPASITE` | hata | Kontak sayısı `KONTAKLAR` kapasitesini aşıyor | — |
| `CREF.KAPASITEMETNI` | uyarı | `KONTAKLAR` metni anlaşılamadı | Biçim `3P+2NO+1NC` |
| `CREF.DTYOK` | uyarı | Kontak / klemens hiçbir cihaza bağlı değil | KONTAKATA |
| `CREF.KESINTITEK` | uyarı | Kesinti noktasının eşi yok | — |
| `CREF.KESINTIADSIZ` | uyarı | Kesinti noktasının adı boş | — |
| `CREF.UCYOK` | bilgi | Kontak / klemens uç adları boş (cihaz başına tek bulgu) | UCNUM |
| `CREF.ESKI` | bilgi | Başvuru metni / kontak görüntüsü güncel değil | CAPRAZREF |
| `CREF.SAYFADISI` | denetlenmedi | Başvurusu olan işlev hiçbir sayfa ızgarasında değil | SAYFA |

Bulgu başvuruları sayfa adı + nesne kimliği + UID'dir; Mesajlar paletinde "git" ilgili paftadaki sembolü seçer. Bulgu kimliği kod + UID özetidir (yok sayma listesi kalıcıdır). Canlı kural denetimi (RULELIVE) açıksa bulgular düzenlemeyle güncellenir.

## Şema sembolleri (`SCHEM_SYMBOLS`)
VoltCAD'in kendi çizimleridir; IEC 60617 veri tabanındaki genel gösterim **fikrine** uygundur, standardın grafik dosyaları kopyalanmamıştır. 1 birimlik kutuda dikey yerleşim (akım yolu yukarıdan aşağı, uçlar y = ±0,5); ekleme ölçeği sembol boyudur. <!-- geliştirici -->Her kayıtta `fn` (işlev türü), `cls` (ana işlevlerde varsayılan IEC 81346-2 sınıfı) ve `pins: [{n, x, y, dir}]` (blok koordinatında uç konumu, varsayılan uç adı, çıkış yönü) bulunur; `src/devices.js` `pinWorld(e, uç)` dünya konumunu verir.<!-- /geliştirici -->

| Blok | Sembol | `fn` | Uçlar |
|---|---|---|---|
| `VC_BOBIN` | Bobin (dikdörtgen işletme düzeni) | coil | A1 üst, A2 alt |
| `VC_KONTAK_NO` | Kapayan kontak | no | 3 üst, 4 alt |
| `VC_KONTAK_NC` | Açan kontak | nc | 1 üst, 2 alt |
| `VC_KONTAK_CO` | Değişken kontak (ortak altta) | co | 1 alt, 2 sağ üst, 4 sol üst |
| `VC_KONTAK_GUC` | Kontaktör ana kontağı (sabit uçta yay) | power | 1 üst, 2 alt |
| `VC_BUTON_NO` / `VC_BUTON_NC` | Basmalı buton (kapayan / açan; bağlantı çizgisi + basma başı) | pbno / pbnc | 3-4 / 1-2 |
| `VC_LAMBA` | Sinyal lambası (daire içinde çarpı) | lamp | X1, X2 |
| `VC_MOTOR_SEMA` | 3~ motor (daire, M ve 3~, üç uç) | motor | U1, V1, W1 |
| `VC_KLEMENS` | Klemens (küçük daire) | terminal | 1 üst, 2 alt |
| `VC_KESINTI` | Kesinti noktası (ok başı) | interrupt | 1 üst |
| `VC_PE` | Koruma iletkeni (toprak + daire) | pe | PE üst |

Semboller mevcut `SYMBOLS` listesinin sonuna eklenir; Semboller sekmesi, Paletler ve SEMBOL aracı onları kendiliğinden gösterir (`sema` grubu, oto. katman `E-KUMANDA`). Patlatılmış sembol araması (COUNT) için hepsinin doğru parçası vardır.

## Kalıcılık
- `.vcad`: ayarlar `docExt.crossref`; öznitelikler, `_fnKind` ve görüntü nesnelerinin `_cref` alanı nesneyle birlikte.
- DXF 2004: öznitelikler ATTRIB olarak; `_fnKind` ve `_cref` VOLTCAD XDATA'sında (`fnKind`, `cref`). Görüntü sahibi bobinin **UID'siyle** eşleştiğinden kalıcı UID (DXF'te `_uid` XDATA, `src/ext/vcad2.js`) korunmalıdır; UID'siz bir DXF açılırsa ilk güncellemede eski görüntüler silinip yeniden çizilir.
- Ayarlar DXF'e yazılmaz.

## Varsayımlar ve sınırlar
- Kontak görüntüsü bobinin altına, dünya eksenine hizalı çizilir (döndürülmüş bobinde de yataydır); şema sayfalarında bobinlerin altında boş alan bırakılmalıdır. Görüntü düzeni (satır yüksekliği, genişlik) sabittir.
- Kontak kapasitesi yalnız `KONTAKLAR` özniteliğinden okunur; katalog kaydının `functionTemplates` alanıyla bağ sonraki iştir<!-- geliştirici --> (2c-2 / E12)<!-- /geliştirici -->.
- Bobinsiz cihazların (ör. yalnız klemensler) kontak görüntüsü yoktur. Buton gibi ana işlevin ek kontak sembolleri varsa onların da görüntüsü çizilir.
- Kesinti noktaları yalnız ada göre eşleşir (yapıdan bağımsız); potansiyel yayılımı ve bağlantı doğrulaması `POTANSIYEL` ve `SEMADENETIM` komutlarının işidir.
- Kontak görüntüsü nesneleri sıradan çizim nesneleridir: elle düzenleme bir sonraki güncellemede geri alınır.
- Adres deseni ve aynı sayfa deseni proje geneli tektir; sayfa başına desen yoktur.
- Bütün uç numarası ve sınıf varsayılanları değiştirilebilir proje kabulüdür; standart metni aktarılmamıştır. Gönderme yapılan standartlar: IEC 81346-1/-2 (yapı ve sınıf), IEC 61082-1 (belge hazırlama, çapraz başvuru), IEC 60617 (grafik semboller), IEC 60947-1 Ek L (uç işaretleme), IEC 60034-8 (motor uç işaretleri).
