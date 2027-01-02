# Pano yerleşimi v1 — muhafaza, montaj plakası, DIN ray, kablo kanalı, IEC 61439 kontrolleri

**Ne yapar:** Pano cetvelindeki (Pano sekmesi) cihazlardan pano içi yerleşimi kurar: muhafaza ve montaj plakası, iki yanda dikey ve her cihaz sırasının altında yatay kablo kanalları, TH35 DIN rayları; cihazları modül genişlikleriyle (17,5 / 18 mm) raylara devre grupları bir arada kalacak biçimde dizer; katalogdan en küçük uygun muhafazayı seçer; kanal doluluğunu tahmin eder; raydaki çakışmaları ve montaj açıklıklarını denetler; 2B ön görünüşü (lejant ve ölçülerle) blok olarak çizime yerleştirir; IEC 61439-1/-2 anma kontrollerini (InA ve anma eşzamanlılık katsayısı, Icw/Ipk/Icc, sıcaklık artışı, iç ayırma biçimi, IP/IK) yapar.

Kaynak plan: `docs/arastirma/2026-11-30-simaris-eplan-entegrasyonu.md` §5.2 satır 2c-13, §3.2 (P1 mekanik model, P2 raya dizme ve muhafaza seçimi, P3 çakışma, P5 kanal doluluğu, P9 2B görünüş) ve §2 S24 (IEC 61439 anma kontrolü), S28 (ısıl bağlantı).

> VoltCAD bir **mühendislik yardımcısıdır, onaylı hesap aracı değildir.** Sonuçlar IEC 61439 tasarım doğrulamasının (md. 10) ve rutin doğrulamanın (md. 11) yerini tutmaz. Standart metni gömülmemiştir; yalnız bağıntılar, madde/tablo numaraları ve kendi sözlerimizle açıklamalar verilir. Tablo değerlerini standardın güncel baskısıyla doğrulayın.

## Komutlar
| Komut | Diğer adlar | İşlev |
|---|---|---|
| `PANOYERLESIM` | `PANOYERLEŞİM`, `CABINETLAYOUT`, `PYER` | Pano yerleşimi penceresi (form + önizleme + denetim + lejant + malzeme listesi) |
| `PANOGORUNUS` | `PANOGÖRÜNÜŞ`, `CABINETVIEW` | Seçili panonun ön görünüşünü çizime yerleştirir (nokta: muhafaza sol alt köşesi). Pano sonradan değişirse MESAJLAR bildirir, `SEMAGUNCELLE` yeniler |

Ayrıca **Hesap sekmesi → "Pano yerleşimi ve IEC 61439 kontrolleri"** aynı formu gösterir; menü çubuğunda **Elektrik → Pano imalatı** altında "Pano yerleşimi (ray, kanal, IEC 61439)…" vardır. Bulgular **MESAJLAR** paletinde `cabinet` kural paketiyle (kodlar `PANO.*`) görünür; bulgunun düzeltme komutu `PANOYERLESIM`'dir.

## Pencere
- **Muhafaza:** *En küçük uygun muhafaza* (otomatik; montaj türü süzgeci: duvar / dikili / ikisi), *Katalogdan* (ENCLOSURE kayıtları) ya da *Elle ölçü* (G × Y × D, montaj türü).
- **Ray ve kanal:** modül adımı (17,5 mm DIN 43880 / 18 mm), ray yedek payı (varsayılan 0,2 = %20), gruplar arası boşluk, yatay ve dikey kanal (DUCT kayıtları), ray tipi (RAIL), en çok ray sayısı (0: sığdığı kadar), kanal doluluğu uyarı/sınır oranları, çıkış klemensleri, ısıl kontrol.
- **IEC 61439 anma değerleri** (`pn.iec61439`): InA, ana bara anma akımı, RDF tablosu (IEC 61439-2 / IEC 61439-3), RDF elle, Icw ve tcw, Ipk, Icc, iç ayırma biçimi (1, 2a, 2b, 3a, 3b, 4a, 4b), IP kodu, IK kodu, kurulum yeri (iç / dış).
- **Ek cihazlar:** güç kaynağı, kontaktör, ölçü aleti gibi cetvelde olmayan raya takılan cihazlar (ad, modül sayısı, adet). Adet 1–200 arası tam sayıdır; başka değer "kontrol edilemedi" olarak yazılır, yerleşim ve kayıpta yukarı yuvarlanmış adet kullanılır.
- **Sonuç:** SVG önizleme (çakışan cihaz kırmızı, kanal doluluğu renkli), özet satırları, bulgu listesi, muhafaza seçim adayları ve gerekçeleri, lejant, malzeme listesi.
- **Düğmeler:** *Ön görünüşü çizime yerleştir*, *Bu muhafazayı sabitle* (otomatik seçimi katalog seçimine çevirir), *Yerleşimi kilitle* / *Kilidi kaldır* (şimdiki ray konumları sabitlenir; sonradan eklenen cihazlar ilgili rayın sonuna dizilir; şema cihazının konumu etiketiyle saklanır, şema yeniden üretilince kalır), *Malzeme CSV*.
- **Rapor:** "Elektrik hesap raporuna ekle" işaretli panolar için "3A. Ek hesaplar" altına muhafaza, anma değerleri, devre bazında Inc·RDF tablosu, lejant ve bulgular yazılır; hatalar, RDF·Inc aşımı, yetersiz IP derecesi, cihaz yüksekliğinde aşılan iç hava sınırı, yetersiz montaj açıklığı ve kontrol edilemeyen koşullar "4. Sonuç" listesine eklenir.

## Model (src/cabinet.js)
Koordinatlar milimetredir. Ön görünüşte muhafazanın sol alt köşesi (0, 0); plaka koordinatlarında plakanın sol alt köşesi (0, 0), y yukarı.

- **Muhafaza** (`enclosureOf`): `{W, H, D, mount: 'wall'|'floor', plate: {W, H}, IP, IK}`. Muhafaza ölçüleri, montaj biçimi, plaka, IP ve IK katalog kaydındadır. Plaka verilmezse her yandan 35 mm içeride kabul edilir.
- **Kanal** (`ductOf`): Kanal genişliği plakadaki görünür genişliktir; net kesit `(W − 2t)(H − 2t)`, t et kalınlığı (varsayılan 2 mm) ya da katalogdaki net kesit.
- **Ray:** TH35 (IEC 60715 / EN 60715) 35 × 7,5 mm ya da 35 × 15 mm; yükseklik derinlik hesabına girer.
- **Geometri** (`buildLayout`): kenar payı 10 mm; iki yanda dikey kanal; üstte bir yatay kanal; her sıranın altında bir yatay kanal. Sıra adımı = kanal açıklığı + sıra yüksekliği + kanal açıklığı + yatay kanal genişliği (varsayılan 20 + 90 + 20 + 40 = 170 mm). Ray boyu = plaka genişliği − 2·(kenar + dikey kanal + yan boşluk). Plakaya monte cihaz (MCCB) varsa en üst sıra "plaka bölgesi"dir (yüksekliği en yüksek gövde). Klemens varsa ve en az iki ray sığıyorsa en alt ray klemens rayıdır; klemensler tek raya sığmazsa alttan yukarı ek raylar klemens rayı olarak ayrılır (k = 1, 2, …; en az bir cihaz rayı kalır, en az yerleşemeyen cihaz veren en küçük k seçilir).
- **Cihaz listesi** (`devicesFromPanel`): ana şalter (`-Q1`; MCB 3 modül, MCCB ya da In > 125 A ise plaka cihazı), ana KAK (`-F0`, 4 modül), her devre için KAK (`-F<no>.1`; 1F 2 modül, 3F 4 modül, devre grubunda MCB'den önce) ve MCB (`-F<no>`; 1F 1 modül, 3F 3 modül; kompakt şalter çıkışı, yani MCCB seçili ya da In > 125 A, ana şalter gibi plaka cihazıdır), tali pano besleme satırları (`-F<pano>`), çıkış klemensleri (`-X1:<no>.<damar>`; damar sayısı kablo adından, genişlik kesitten) ve ek cihazlar. Devrenin katalog kaydı varsa (`c.catalogId`, `c.rcdCatalogId`, `pn.mainCatalogId`) modül sayısı / ölçüler kayıttan alınır; RCBO kaydında ayrı KAK eklenmez.
- **Raya dizme:** öğe sırası korunur; aynı devrenin cihazları (grup) önce bütün halde ve yedek payı bırakılarak ilk uygun raya, olmazsa yedeksiz, o da olmazsa öğe öğe yerleştirilir; hiçbir raya sığmayan öğe "yerleştirilemedi" listesine girer. Plaka cihazları yalnız plaka bölgesine, klemensler yalnız klemens rayına (yoksa herhangi bir raya) gider. Sabitlenen öğeler (x: ray başından mm) önce yerleşir.
- **Durum** (`normalizeCabinet`, `.vcad` içinde `project.ext.cabinet.panels[<pano adı>]`): `mode` (`auto` / `catalog` / `manual`), `enclosureId`, `enclosure` (elle ölçü), `settings`, `pins`, `extra`, `report`, `uid` (durumu olan panoya kalıcı `pn.uid` damgalanır ve proje JSON'uyla saklanır; pano yeniden adlandırılınca durum bu uid ile bulunur; kopyalanmış pano aynı uid'yi taşıyorsa kendi uid'sini alır ve asıl panonun durumunu devralmaz).

## Hesaplar ve denetimler

### Muhafaza seçimi
Adaylar plaka alanına (G·Y), eşitlikte derinliğe göre sıralanır; ilk uygun aday seçilir. Uygunluk: plaka kanallar için yeterli, tüm cihazlar yerleşti, ray yedeği hedefin altında değil, derinlik yeterli ve (ısıl kontrol açıksa) IEC TR 60890 sonucu cihaz çevre sıcaklığı sınırının altında. Isıl koşulu sağlayan aday yoksa yalnız yerleşime göre en küçük aday seçilir ve `PANO.ISI` bulgusu verilir. Yerleşim kilitliyse (`pins`) sabitlenmiş cihazları ray / plaka sınırları içinde tutamayan aday da elenir (kilitten sonra devre silinince daha küçük muhafazaya geçip ray dışı çakışma üretmez). Hiç aday uymazsa istenen montaj türündeki (duvar / dikili süzgeci korunur) en büyük muhafaza gösterilir — o türde kayıt yoksa elle ölçü bu montaj türüyle kullanılır — ve `PANO.YERLESIM` bulgusu verilir.

### Derinlik
**Dgerekli = plaka ofseti (20 mm) + ray yüksekliği + en derin cihaz + kapı boşluğu (25 mm)** (plaka cihazlarında ray yüksekliği yoktur). Varsayılanlar kabuldür; ayarlardan değiştirilebilir. Aşılırsa `PANO.DERINLIK`.

### Çakışma ve açıklık (`detectClashes`)
Eksene hizalı dikdörtgenler (AABB) x'e göre süpürülür: cihaz–cihaz örtüşmesi ve cihaz–kanal örtüşmesi `PANO.CAKISMA`; ray ya da plaka sınırı dışı `PANO.CAKISMA`; cihazın katalogdaki montaj açıklığı (sol, sağ, üst, alt; mm) başka cihaza ya da kanala giriyorsa `PANO.ACIKLIK` (uyarı). Bitişik cihazlar (kenar kenara) çakışma sayılmaz.

### Kanal doluluğu (`ductFill`)
**Doluluk = Σ π·d²/4 ÷ A_net.** d: tek damar iletken dış çapı (`WIRE_OD`, H07V-K benzeri **tipik** değerler; tablo dışında d ≈ 1,6·√S + 1 mm). Güzergâh kabulü: cihaz iletkenleri sırasının altındaki yatay kanala, oradan cihazın bulunduğu yarıdaki dikey kanala, dikey kanalda aşağı iner; en alttaki yatay kanal klemenslere giden iletkenleri taşır (iki yanın büyüğü). Son sıradaki cihazlar doğrudan en alt kanala girer. Besleme iletkenleri sağ dikey kanalı kullanır. Ana şalter → devre cihazı bağlantıları tarak bara kabulüyle sayılmaz. Varsayılan sınırlar %40 (uyarı) / %50 (hata) **program kabulüdür, standart sınırı değildir** (ticari programların varsayılanı %70/%80; daha temkinli ön ayar seçildi).

### Montaj anma akımı ve anma eşzamanlılık katsayısı (IEC 61439-1 md. 5.3.1, 5.3.2, 5.4; IEC 61439-2 Tablo 101)
- Her çıkış devresi Inc·RDF akımıyla yüklenmiş kabul edilir. Faz başına toplam **Σ Inc·RDF** (3F devre üç faza da, tek faz devre kendi fazına) en yüklü fazda **≤ InA** olmalıdır (`PANO.INA`). Inc = devre koruma cihazının kullanılan anma akımı.
- RDF, dağıtım devresi sayısına göre tablodan alınır (elle girilirse tüm devrelere o uygulanır):
  - IEC 61439-2 Tablo 101 (PSC): 1 → 1,0; 2–3 → 0,9; 4–5 → 0,8; 6–9 → 0,7; ≥ 10 → 0,6.
  - IEC 61439-3 Tablo 101 (DBO): 1 → 1,0; 2–3 → 0,8; 4–5 → 0,7; 6–9 → 0,6; ≥ 10 → 0,5.
  - Motor devreleri (IEC 61439-2 Tablo 101): ≤ 100 kW → 0,8; > 100 kW → 1,0.
- InA girilmezse ana bara anma akımı ile ana şalter In'inin küçüğü, o da yoksa ana şalter In'i kabul edilir. Girilen InA ana şalter In'inden büyükse bulgu verilir (montaj anma akımı giriş devresinin anma akımını aşamaz).
- **RDF tablosu seçilmediyse** (varsayılan) denetim iki tabloyla da yapılır. İki tablo aynı sonucu veriyorsa sonuç yazılır; değişiyorsa `PANO.INA` ve `PANO.INC` "kontrol edilemedi" olur ve "RDF tablosu" seçimi istenir. Program panonun hangi standarda girdiğini tahmin etmez. rc.6 ve öncesinde IEC 61439-2 varsayılandı ve seçim ayrıca saklanmıyordu: o projelerde de seçim bir kez istenir. IEC 61439-3 seçilmişse geçerlidir.
- Devrenin hesaplanan yük akımı Ib > RDF·Inc ise `PANO.INC` uyarısı (doğrulanmış yüklenmenin üzerinde çalışma).

### Kısa devre dayanımı (IEC 61439-1 md. 5.3.3–5.3.5, Tablo 7)
- **Ik3 ≤ Icw** (tcw süresi için; Ik3 pano cetvelindeki girilen ya da IEC 60909 zincirinden gelen değer). Yalnız Ze biliniyorsa U0/Ze alt sınırdır: dayanımı aşıyorsa hata, aşmıyorsa "kontrol edilemedi"; uygun yazılmaz.
- **ip = n·Ik3 ≤ Ipk**; Ipk girilmezse **Ipk = n·Icw**. n katsayısı (Tablo 7; kısa devre akımı efektif değerine göre): ≤ 5 kA → 1,5 (cos φ 0,7); ≤ 10 kA → 1,7 (0,5); ≤ 20 kA → 2,0 (0,3); ≤ 50 kA → 2,1 (0,25); > 50 kA → 2,2 (0,2).
- Şartlı kısa devre akımı verilmişse **Ik3 ≤ Icc**. Icw ve Icc ikisi de yoksa bulgu "kontrol edilemedi" düzeyindedir.

### Sıcaklık artışı (IEC 61439-1 md. 10.10; IEC TR 60890 — `src/thermal.js`)
Muhafaza ölçüleri yerleşimden, kayıplar pano cetvelinden alınır. PANOISI'de bu pano için ayar varsa (ortam, sınır, havalandırma, bara, elle kayıplar…) o kullanılır; yoksa kurulum düzeni duvar tipi muhafazada "duvara monte", dikilide "serbest duran" alınır. Cihaz seviyesindeki iç hava sıcaklığı sınırı aşarsa `PANO.ISI`. Bağıntılar için bkz. `docs/features/thermal.md`.

### İç ayırma biçimi, IP ve IK
- Biçim (IEC 61439-2 md. 8.101, Tablo 104) yalnız **kaydedilir** ve ön görünüşe / rapora yazılır; girilmemişse "kontrol edilemedi", geçersizse uyarı (`PANO.FORM`). Biçimler (kendi sözlerimizle): 1 ayırma yok; 2a baralar birimlerden ayrı, uçlar ayrılmamış; 2b uçlar da baralardan ayrı; 3a baralar ve birimler birbirinden ayrı, uçlar baralardan ayrılmamış; 3b 3a + uçlar baralardan ayrı; 4a uçlar ilgili birimle aynı bölmede; 4b uçlar ilgili birimden de ayrı bölmede.
- IP kodu IEC 60529 biçimine göre ayrıştırılır (`IP54`, `IP2X`, `IPXXB`, `IP65W`…); geçersiz kod hata. Kapalı montajda temel koruma için en az IP2X ya da IPXXB (IEC 61439-1 md. 8.2.2 / 8.4.2.3) aranır; dış ortamda suya karşı en az IPX3 (md. 8.2.2) aranır (`PANO.IP`).
- IK kodu IEC 62262 biçimine göre (IK00…IK10) ayrıştırılır; yalnız kaydedilir (`PANO.IK`).

## Bulgu kodları
| Kod | Varsayılan düzey | Anlam |
|---|---|---|
| `PANO.YERLESIM` | Hata | Cihaz sığmadı, plaka çok küçük, uygun muhafaza yok |
| `PANO.CAKISMA` | Hata | Cihaz–cihaz / cihaz–kanal örtüşmesi, ray ya da plaka dışı |
| `PANO.ACIKLIK` | Uyarı | Montaj açıklığı sağlanmıyor |
| `PANO.KANAL` | Uyarı / Hata | Kanal doluluğu uyarı / sınır oranını aşıyor |
| `PANO.DERINLIK` | Hata | Muhafaza derinliği yetersiz |
| `PANO.YEDEK` | Bilgi | Ray yedeği hedefin altında |
| `PANO.INA` | Hata | Σ Inc·RDF > InA; InA > ana şalter In; InA belirsiz |
| `PANO.INC` | Uyarı | Ib > RDF·Inc |
| `PANO.ICW` | Hata | Ik3 > Icw, ip > Ipk, Ik3 > Icc; dayanım girilmemiş (kontrol edilemedi) |
| `PANO.ISI` | Hata / Kontrol edilemedi | IEC TR 60890 iç hava sıcaklığı sınırı aşıyor; PANOISI'de açık ana bara akımı izin verileni aşıyor ya da (paralel barada üretici akımı yok) kontrol edilemedi |
| `PANO.FORM` | Kontrol edilemedi | İç ayırma biçimi yok / geçersiz |
| `PANO.IP` | Uyarı | IP yok / geçersiz / IP2X altı / dış ortamda IPX3 altı |
| `PANO.IK` | Kontrol edilemedi | IK yok / geçersiz |

## 2B ön görünüş
Çizilenler: muhafaza ve plaka dış çizgileri, dişli kanal dikdörtgenleri, 35 mm ray bantları, cihaz dikdörtgenleri (DT etiketi ve lejant pozisyon numarası), kapı cihazları (`DASHED`), ilkel ölçüler (genel genişlik ve yükseklik, sağda ray aralıkları zincir ölçüsü, derinlik notu), başlık ve alt başlık (muhafaza, IP, IK, biçim, InA), sağda lejant tablosu (Poz, DT, Açıklama, Modül, Adet; klemensler dizi ve genişlik başına tek satır, kesitleri yazılı; kapı cihazları "(kapı)" ekiyle) ve özet satırları. Katmanlar: `E-PANO`, `E-PANO-RAY`, `E-PANO-KANAL`, `E-PANO-CIHAZ`, `E-PANO-OLCU`, `E-PANO-LEJANT`. Plaka bölgesi (MCCB sırası) `DASHED` çizgi tipiyle (`lineType`) çizilir. Varlıklar `VC_PANO_<PANO>` bloğunda toplanır (ad başka bir panonun görünüşüne aitse — ör. `TP-1` ile `TP 1` aynı ada katlanır — `_2`, `_3`… soneki eklenir; sahiplik blok etiketi ya da INSERT XDATA `cabpano` ile belirlenir) ve bir INSERT ile yerleştirilir; ölçek çizim birimine göre (mm → birim) ayarlanır.

Yeniden yerleştirmede blok tanımı yerinde güncellenir (aynı bloğu kullanan diğer görünüşler de yenilenir); blok tanımı ve INSERT tek geri alma adımıdır. Ölçüler `DIMENSION` değil ilkel çizgi + metindir (blok içinde her ortamda aynı görünür).

## Nerede saklanır
- `.vcad`: yerleşim durumu ve anma değerleri pano projesiyle birlikte saklanır.
- DXF: ön görünüş bloğu normal blok olarak yazılır; INSERT'in panosu VOLTCAD XDATA'sında `cabpano` alanıyla saklanır ve geri okunur.
- Jenerik ölçüler: `data/catalog/generic/pano.json` (= `genericCabinetPackage()`; testte eşitliği denetlenir) katalog sekmesinde jenerik katmanda görünür.

## Şemayla tutarlılık (`src/cabinet/schemdev.js`)
"Şemadaki cihazları yerleştir" (varsayılan açık): SEMAURET ile üretilmiş devrelerde koruma / KAK / klemens etiketleri şemadan alınır; kontaktör, röle ve sürücü de raya ya da plakaya eklenir. Şemada `-Q1` kullanılıyorsa ana şalter `-Q0` olur. "Kapı cihazlarını ekle" buton ve lambaları kapıya dizer. Motorlar saha cihazıdır, panoda aranmaz.

| Kod (paket `cabschem`) | Düzey | Anlam |
|---|---|---|
| `PANO.SEMAESKI` | Uyarı | Devre cetvelde değişti ya da silindi, şema eski; devre çizimi kopyalanmış ama cetvelde satırı yok |
| `PANO.SEMAYOK` | Bilgi | Cetveldeki devre şemada yok |
| `PANO.CIHAZYOK` | Uyarı | Şema cihazı pano yerleşiminde yok |
| `PANO.KAPIYOK` | Bilgi | Buton / lamba kapıda yok |
| `PANO.FAZLA` | Bilgi | Yerleşimdeki ek cihaz şemada yok |

`PANO.SEMAESKI` üretim anında çizilen değerleri karşılaştırır (başlık, güç, akım, kablo; yerleşik besleme makrosunda faz / KAK düzeni) — yalnız makronun çizdiği değerler. Elle değiştirilmiş sayfada yeni değer yazılmışsa güncel sayılır. Kayıt yoksa (DXF / DWG, eski dosya) yalnız başlık ve güç yazısı denetlenir.

## Kabuller ve sınırlar
- Katalog kaydı olmayan kontaktör, röle ve sürücünün gövde ölçüsü tipik kabuldür (listede "tipik ölçü" yazar) ve kaybı bilinmez: ısıl sonuç "uygun" değil "kontrol edilemedi" olur; kayıp `PANOISI` tablosunda "Elle W" sütununa yazılır ya da satır kapatılır. Elle çizilmiş (SEMAURET dışı) cihazların panosu bilinmediğinden yerleşime kendiliğinden eklenmez.
- Jenerik muhafaza ölçü ızgarası, plaka payı (35 mm), kanal kesitleri ve et kalınlığı (2 mm), klemens genişlikleri, MCCB gövde ölçüleri (`MCCB_TYPICAL`), DIN cihaz gövdesi (90 × 70 mm) ve iletken çapları **tipik değerlerdir**, hiçbir üreticinin verisi değildir. Gerçek ölçüler kullanıcı tarafından katalog içe aktarmayla girilmelidir; katalog kaydı varsa her zaman kayıt kullanılır.
- Cihazlar yalnız yatay raylara, soldan sağa dizilir; dikey ray, döndürülmüş cihaz ve çok hücreli şalt panosu sütunları (alan/sütun düzeni) yoktur. Kapı cihazları raya dizilmez: "Kapı cihazlarını ekle" düğmesiyle ya da `PANODENETIM` penceresindeki tabloyla kapıya konur ([cabcheck.md](cabcheck.md)). Sabitleme yalnız ray ve konum olarak saklanır; serbest sürükle-bırak yoktur.
- Bu penceredeki kanal doluluğu yukarıdaki güzergâh kabulüyle **tahmindir**. Şemadaki tellerin gerçek güzergâhı ve boyu `SANALKABLO` ile ([vwire.md](vwire.md)), bu güzergâhlara göre kanal doluluğu `PANODENETIM` ile ([cabcheck.md](cabcheck.md)) hesaplanır.
- Ana şalter → devre bağlantıları tarak bara kabul edilir; bara sistemi ve kompartıman bölmeleri çizilmez (biçim yalnız kaydedilir).
- RDF yalnız devre sayısı ve motor/dağıtım ayrımıyla tablodan seçilir; üretici doğrulama verisi (tip testi) varsa elle girilmelidir.
- Isıl kontrol tek bölmeli muhafaza içindir; çok hücreli panoda her hücre ayrı hesaplanmalıdır (bkz. `thermal.md`).
- <!-- geliştirici -->Bu birim `panel.js newPanel`'i değiştirmez: anma alanları ilk kullanımda `pn.iec61439` olarak eklenir; eski projeler olduğu gibi açılır.<!-- /geliştirici -->
