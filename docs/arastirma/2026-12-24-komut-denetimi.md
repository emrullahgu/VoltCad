# Komut ve sistem değişkeni denetimi (2026-12-24)

Bu tablo `node tools/komut-denetimi.mjs --write` ile üretilir: her ad gerçek düzenleyicinin komut satırına verilip çalıştırılır.

- **Ölçülen**: komut tanınıyor mu ve başlıyor mu (istem / eylem / pencere). Seçeneklerin tek tek doğruluğu bu araçla ölçülmez; onu ilgili testler ve [komut-esligi.md](../features/komut-esligi.md) gösterir.
- **çalışıyor**: istem gösterdi ya da görünür bir sonuç / bildirim verdi. **tanınıyor**: komut bağlı, ama sonucu bu araçta görülemedi (pencere açıyor, dosya / pafta ortamı istiyor ya da sessiz bitiyor); burada doğrulanmadı.
- **kısmi** yargıları elle verilmiştir; "çalışıyor" ya da "tanınıyor" yazan bir komutun ele alınmamış bir seçeneği yine de eksik olabilir.
- "İş kolu": eksiği üstlenen paralel çalışma. Boşsa bu denetimin açık işidir.

**Komutlar**: 396 ad — 233 çalışıyor, 92 tanınıyor (sonuç burada doğrulanmadı), 13 kısmi, 58 yok. **Takma adlar**: 120 — 5 çalışmıyor. **Sistem değişkenleri**: 238 — 166 çalışıyor, 27 yalnız değer, 44 yok, 1 hata.

## Çizim

| Komut | Durum | Ölçüm | Not / iş kolu |
|---|---|---|---|
| LINE | çalışıyor | istem: ÇİZGİ — İlk noktayı belirtin: |  |
| PLINE | çalışıyor | istem: POLYLINE — Başlangıç noktasını belirtin: |  |
| CIRCLE | çalışıyor | istem: DAİRE — Dairenin merkez noktasını belirtin veya [3N/2N/Ttr (teğet teğet yarıçap)]: |  |
| ARC | çalışıyor | istem: YAY — Yayın başlangıç noktasını belirtin veya [Merkez]: |  |
| ELLIPSE | çalışıyor | istem: ELİPS — Elipsin eksen uç noktasını belirtin veya [Yay/Merkez]: |  |
| RECTANG | çalışıyor | istem: DİKDÖRTGEN — İlk köşe noktasını belirtin veya [Pah/Kot/Yuvarla/kaLınlık/Genişlik]: |  |
| RECTANGLE | çalışıyor | istem: DİKDÖRTGEN — İlk köşe noktasını belirtin veya [Pah/Kot/Yuvarla/kaLınlık/Genişlik]: |  |
| POLYGON | çalışıyor | istem: ÇOKGEN — Kenar sayısını girin <4>: |  |
| SPLINE | çalışıyor | istem: SPLINE — İlk noktayı belirtin veya [Yöntem/Düğümler/Nesne]: |  |
| XLINE | çalışıyor | istem: SONSUZ ÇİZGİ — Bir nokta belirtin veya [Yatay/Düşey/Açı/Bölen (açıortay)/Ötele]: |  |
| RAY | çalışıyor | istem: IŞIN — Başlangıç noktasını belirtin: |  |
| POINT | çalışıyor | istem: NOKTA — Bir nokta belirtin: |  |
| DIVIDE | çalışıyor | istem: BÖL — Bölünecek nesneyi seçin: |  |
| MEASURE | çalışıyor | istem: ÖLÇÜYLE BÖL — Ölçüyle bölünecek nesneyi seçin: |  |
| DONUT | çalışıyor | istem: HALKA — Halkanın iç çapını belirtin <0,5>: |  |
| REVCLOUD | çalışıyor | istem: REVİZYON BULUTU — İlk köşe noktasını belirtin veya [Yay uzunluğu/Nesne/Dikdörtgen/Çokgen/s |  |
| SKETCH | kısmi | istem: SERBEST ÇİZİM — Serbest çizime başlamak için tıklayın veya [tÜr/Artım/tolerans]: | bağlantılı kaldır/sil alt kipleri yok |
| SOLID | çalışıyor | istem: DOLU ALAN — İlk noktayı belirtin: |  |
| HATCH | çalışıyor | istem: TARAMA [ANSI31 0,38 / 0°] — 0 sınır; iç noktaya tıklayın veya kapalı nesne seçin; Enter: u |  |
| BOUNDARY | çalışıyor | istem: SINIR (BO) [ada algılama: AÇIK] — İç noktaya tıklayın (0 bölge) · A=Ada algılama G=Geri al |  |
| REGION | çalışıyor | istem: Nesneleri seçin: |  |
| ADDSELECTED | kısmi | istem: ADDSELECTED — Nesne seçin: | tabloda yalnız genel özellikler taşınır; görüntü, altlık ve 3B katı eklenmez; gradyan renk |
| WIPEOUT | kısmi | istem: WIPEOUT — İlk nokta veya [P=Polyline Ç=Çerçeveler] <Polyline: Enter> | istem harfleri AutoCAD'inkiyle aynı; yalnız görünür ve yazdırılmayan çerçeve kipi yok |
| MLINE | yok | — | ölçü ve yazı |
| TRACE | yok | — |  |
| HELIX | yok | — | 3B |
| TABLE | tanınıyor | pencere |  |
| 3DPOLY | çalışıyor | istem: 3DPOLY — İlk noktayı belirtin (x,y,z): |  |

## Değiştirme

| Komut | Durum | Ölçüm | Not / iş kolu |
|---|---|---|---|
| ERASE | çalışıyor | istem: Nesneleri seçin: |  |
| OOPS | çalışıyor | eylem: Geri getirilecek silinmiş nesne yok |  |
| COPY | çalışıyor | istem: KOPYALA — Nesneleri seçin: |  |
| MIRROR | çalışıyor | istem: AYNALA — Nesneleri seçin: |  |
| OFFSET | çalışıyor | istem: ÖTELE (Sil=Hayır, Katman=Kaynak, OFFSETGAPTYPE=0) — Öteleme mesafesini belirtin veya [Nokt |  |
| ARRAY | çalışıyor | istem: Nesneleri seçin: |  |
| ARRAYRECT | çalışıyor | istem: Nesneleri seçin: |  |
| ARRAYPATH | çalışıyor | istem: Nesneleri seçin: |  |
| ARRAYPOLAR | çalışıyor | istem: Nesneleri seçin: |  |
| ARRAYEDIT | çalışıyor | istem: DİZİ DÜZENLE — İlişkili diziyi seçin (VC_ARRAY bloğu ya da MINSERT) |  |
| ARRAYCLOSE | yok | — |  |
| -ARRAY | çalışıyor | istem: DİZİ — Nesneleri seçin: |  |
| MOVE | çalışıyor | istem: TAŞI — Nesneleri seçin: |  |
| ROTATE | çalışıyor | istem: DÖNDÜR — Nesneleri seçin: |  |
| SCALE | çalışıyor | istem: ÖLÇEKLE — Nesneleri seçin: |  |
| STRETCH | çalışıyor | istem: ESNET — Nesneleri seçin: |  |
| LENGTHEN | çalışıyor | istem: UZUNLUK DEĞİŞTİR — Ölçülecek nesneyi seçin veya [Fark/Yüzde/Toplam/DİNamik] <Toplam>: |  |
| TRIM | çalışıyor | istem: KIRP (kenar: tümü, kenar modu: uzatma yok) — Kırpılacak nesneyi seçin ya da uzatmak için S |  |
| EXTEND | çalışıyor | istem: UZAT (sınır: tümü, kenar modu: uzatma yok) — Uzatılacak nesneyi seçin ya da kırpmak için S |  |
| BREAK | çalışıyor | istem: KOPAR — Nesne seçin: |  |
| BREAKATPOINT | çalışıyor | istem: NOKTADAN KOPAR — Nesne seçin: |  |
| JOIN | çalışıyor | istem: Kaynak nesneyi ya da birlikte birleştirilecek nesneleri seçin: |  |
| CHAMFER | çalışıyor | istem: PAH (Mesafe1 = 0, Mesafe2 = 0) — İlk çizgiyi seçin veya [Geri al/Polyline/meSafe/Açı/Kırp/ |  |
| FILLET | çalışıyor | istem: YUVARLA (R=0) — İlk nesneyi seçin veya [Geri al/Polyline/Yarıçap/Kırp/Çoklu]: |  |
| BLEND | çalışıyor | istem: GEÇİŞ EĞRİSİ — İlk nesneyi seçin veya [Süreklilik]: |  |
| EXPLODE | çalışıyor | istem: Nesneleri seçin: |  |
| ALIGN | çalışıyor | istem: Nesneleri seçin: |  |
| PEDIT | çalışıyor | istem: PEDIT — Polyline seçin veya [Çoklu]: |  |
| SPLINEDIT | kısmi | istem: SPLINEDIT — Spline seçin: | köprüleme (kink) yok |
| REVERSE | çalışıyor | istem: Nesneleri seçin: |  |
| OVERKILL | tanınıyor | pencere |  |
| -OVERKILL | çalışıyor | istem: -OVERKILL — Nesneleri seçin [Tümü(ALL)/Önceki(P)/Son(L)] (Enter: seçim yoksa tüm çizim): |  |
| MATCHPROP | çalışıyor | istem: ÖZELLİK EŞLE — Kaynak nesneyi seçin: |  |
| DRAWORDER | çalışıyor | istem: Nesneleri seçin: |  |
| TEXTTOFRONT | çalışıyor | istem: YAZILARI ÖNE AL — [Metin (M) / Ölçüler (OL) / Kılavuzlar (G) / Hepsi (H)] <Hepsi>: |  |
| HATCHTOBACK | çalışıyor | eylem: Arkaya gönderilecek tarama yok |  |
| HATCHEDIT | çalışıyor | istem: TARAMA DÜZENLE — Tarama nesnesini seçin |  |
| DDEDIT | çalışıyor | istem: TEXTEDIT — Düzenlenecek yazı, öznitelikli blok, tablo ya da ölçü seçin (Enter: bitir): |  |
| TEXTEDIT | çalışıyor | istem: TEXTEDIT — Düzenlenecek yazı, öznitelikli blok, tablo ya da ölçü seçin (Enter: bitir): |  |
| CHANGE | çalışıyor | istem: CHANGE — Nesneleri seçin: |  |
| CHPROP | çalışıyor | istem: CHPROP — Nesneleri seçin: |  |
| PROPERTIES | tanınıyor | pencere |  |
| PROPERTIESCLOSE | tanınıyor | eylem: Paletler dar ekranda taşınamaz; Panel düğmesini kullanın. |  |
| QUICKPROPERTIES | çalışıyor | eylem: Hızlı özellikler kapalı (QPROPS) |  |
| U | çalışıyor | eylem: Geri alındı: x |  |
| UNDO | çalışıyor | istem: UNDO — Geri alınacak işlem sayısı veya [Otomatik(A)/Denetim(C)/Başla(BE)/Bitir(E)/İşaret(M |  |
| REDO | çalışıyor | eylem: Yinelenecek işlem yok |  |
| MREDO | çalışıyor | istem: MREDO — İşlem sayısını girin veya [Tümü/Son]: |  |
| MULTIPLE | çalışıyor | istem: MULTIPLE — Yinelenecek komutun adını girin: |  |

## Seçim ve gruplar

| Komut | Durum | Ölçüm | Not / iş kolu |
|---|---|---|---|
| SELECT | çalışıyor | istem: Nesneleri seçin: |  |
| QSELECT | tanınıyor | pencere |  |
| SELECTSIMILAR | çalışıyor | istem: SELECTSIMILAR — Nesneleri seçin veya [Ayarlar]: |  |
| AI_DESELECT | tanınıyor | eylem |  |
| FILTER | tanınıyor | pencere |  |
| GROUP | çalışıyor | istem: Nesneleri seçin: |  |
| -GROUP | yok | — | seçim ve yakalama |
| UNGROUP | çalışıyor | eylem: Çizimde grup yok |  |
| GROUPEDIT | yok | — | seçim ve yakalama |
| CLASSICGROUP | tanınıyor | pencere |  |
| ISOLATEOBJECTS | kısmi | istem: ISOLATEOBJECTS — Nesneleri seçin: | yalıtım dosyaya yazılmaz (OBJECTISOLATIONMODE 1 yok) |
| HIDEOBJECTS | çalışıyor | istem: HIDEOBJECTS — Nesneleri seçin: |  |
| UNISOLATEOBJECTS | çalışıyor | eylem: Gizli nesne yok |  |
| COPYCLIP | çalışıyor | istem: Nesneleri seçin: |  |
| CUTCLIP | çalışıyor | istem: Nesneleri seçin: |  |
| PASTECLIP | çalışıyor | eylem: Panoda VoltCAD nesnesi yok |  |
| COPYBASE | çalışıyor | istem: BAZ NOKTASIYLA KOPYALA — Baz noktasını belirtin: |  |
| PASTEBLOCK | çalışıyor | eylem: Panoda VoltCAD nesnesi yok |  |
| PASTEORIG | çalışıyor | eylem: Panoda VoltCAD nesnesi yok |  |
| PASTESPEC | yok | — |  |
| MINSERT | çalışıyor | istem: MINSERT — Blok adını (ya da dosya yolunu) girin veya [?]: |  |
| DDINSERT | tanınıyor | pencere |  |
| DDATTE | çalışıyor | istem: EATTEDIT — öznitelikli bloğu seçin |  |

## Yazı ve ölçü

| Komut | Durum | Ölçüm | Not / iş kolu |
|---|---|---|---|
| TEXT | çalışıyor | istem: DTEXT — Başlangıç noktası ya da [Yasla (J) / Stil (S)]: |  |
| DTEXT | çalışıyor | istem: DTEXT — Başlangıç noktası ya da [Yasla (J) / Stil (S)]: |  |
| MTEXT | çalışıyor | istem: MTEXT — İlk köşe: |  |
| -MTEXT | çalışıyor | istem: ÇOK SATIRLI YAZI — İlk köşeyi belirtin: |  |
| STYLE | tanınıyor | pencere |  |
| -STYLE | yok | — | ölçü ve yazı |
| FIND | tanınıyor | pencere |  |
| SPELL | çalışıyor | eylem: Bilinen yazım hatası bulunamadı. |  |
| SCALETEXT | çalışıyor | istem: YAZI ÖLÇEKLE — Nesneleri seçin: |  |
| JUSTIFYTEXT | çalışıyor | istem: YASLAMA DEĞİŞTİR — Nesneleri seçin: |  |
| TEXTALIGN | yok | — | ölçü ve yazı |
| FIELD | tanınıyor | pencere |  |
| UPDATEFIELD | çalışıyor | eylem: Güncellenecek alan yok |  |
| DIM | çalışıyor | istem: DIM — Nesne seçin veya 1. uzatma çizgisi başlangıcı [Açısal(A)/Taban(B)/Sürekli(C)/Koordin |  |
| QDIM | çalışıyor | istem: Nesneleri seçin: |  |
| DIMLINEAR | çalışıyor | istem: DOĞRUSAL ÖLÇÜ — İlk uzatma çizgisinin başlangıcını belirtin <nesne seç>: |  |
| DIMALIGNED | çalışıyor | istem: HİZALI ÖLÇÜ — İlk uzatma çizgisinin başlangıcını belirtin <nesne seç>: |  |
| DIMANGULAR | çalışıyor | istem: AÇISAL ÖLÇÜ — Yay, daire veya çizgi seçin <köşe belirt>: |  |
| DIMRADIUS | çalışıyor | istem: YARIÇAP ÖLÇÜSÜ — Yay veya daire seçin: |  |
| DIMDIAMETER | çalışıyor | istem: ÇAP ÖLÇÜSÜ — Yay veya daire seçin: |  |
| DIMARC | çalışıyor | istem: YAY UZUNLUĞU ÖLÇÜSÜ — Yay veya polyline yay parçası seçin: |  |
| DIMORDINATE | çalışıyor | istem: KOORDİNAT ÖLÇÜSÜ — Özellik noktasını belirtin veya [Orijin]: |  |
| DIMBASELINE | çalışıyor | istem: TABAN ÖLÇÜ (DIMBASELINE) — Taban ölçüsünü seçin (doğrusal, hizalı, açısal, koordinat) (Ent |  |
| DIMCONTINUE | çalışıyor | istem: SÜREKLİ ÖLÇÜ (DIMCONTINUE) — Taban ölçüsünü seçin (doğrusal, hizalı, açısal, koordinat) (E |  |
| DIMSPACE | çalışıyor | istem: ÖLÇÜ ARALIĞI — Taban ölçüsünü seçin: |  |
| DIMBREAK | çalışıyor | istem: ÖLÇÜ KIRMA — Kırılacak ölçüleri seçin: |  |
| DIMEDIT | çalışıyor | istem: ÖLÇÜ DÜZENLE — Ölçü düzenleme türünü girin veya [Varsayılan/Yeni/Döndür/Eğik] <Varsayılan> |  |
| DIMTEDIT | çalışıyor | istem: ÖLÇÜ YAZISI — Ölçü seçin: |  |
| DIMCENTER | çalışıyor | istem: MERKEZ İŞARETİ — Yay veya daire seçin: |  |
| CENTERMARK | yok | — | ölçü ve yazı |
| CENTERLINE | yok | — | ölçü ve yazı |
| DIMJOGGED | çalışıyor | istem: KIRIKLI YARIÇAP ÖLÇÜSÜ — Yay veya daire seçin: |  |
| DIMJOGLINE | çalışıyor | istem: ÖLÇÜ ÇİZGİSİ KIRIĞI — Kırık eklenecek ölçüyü seçin veya [Kaldır]: |  |
| DIMINSPECT | çalışıyor | istem: DENETİM ÖLÇÜSÜ — Çerçeve biçimini girin veya [Yuvarlak/Açılı/çerçeveSiz/Kaldır] <Yuvarlak> |  |
| DIMSTYLE | tanınıyor | pencere |  |
| -DIMSTYLE | çalışıyor | istem: -DIMSTYLE — Geçerli: Standard [Kaydet(S)/Geri yükle(R)/Durum(ST)/Uygula(A)/Liste(?)] <Geri |  |
| DIMOVERRIDE | çalışıyor | istem: DIMOVERRIDE — Değişken adı (örn. DIMTXT) veya [Temizle(C)] (Enter: ölçü seç) |  |
| DIMREASSOCIATE | çalışıyor | istem: Nesneleri seçin: |  |
| DIMDISASSOCIATE | çalışıyor | istem: Nesneleri seçin: |  |
| DIMREGEN | yok | — | ölçü ve yazı |
| TOLERANCE | yok | — | ölçü ve yazı |
| LEADER | yok | — | ölçü ve yazı |
| QLEADER | çalışıyor | istem: NOT — Ok ucu noktası |  |
| MLEADER | çalışıyor | istem: MLEADER (stil Standard) — Ok ucu noktası · İ=iniş önce · Y=içerik önce · N=nokta sayısı ·  |  |
| MLEADEREDIT | çalışıyor | istem: MLEADEREDIT — MLEADER seçin |  |
| MLEADERALIGN | çalışıyor | istem: Nesneleri seçin: |  |
| MLEADERCOLLECT | çalışıyor | istem: Nesneleri seçin: |  |
| MLEADERSTYLE | tanınıyor | pencere |  |
| TABLESTYLE | tanınıyor | pencere |  |
| TABLEDIT | çalışıyor | istem: TABLEDIT — Bir tablo hücresi seçin: |  |

## Katman ve özellik

| Komut | Durum | Ölçüm | Not / iş kolu |
|---|---|---|---|
| LAYER | tanınıyor | pencere |  |
| -LAYER | çalışıyor | istem: KATMAN — Geçerli katman: "0" — Seçenek girin [?/Yap/Geçerli/yeNi/Ad değiştir/aÇ/Kapat/rEnk |  |
| LAYISO | çalışıyor | istem: LAYISO — Yalıtılacak katmanlardaki nesneleri seçin veya [Ayarlar]: |  |
| LAYUNISO | çalışıyor | eylem: Geri alınacak katman yalıtımı yok. |  |
| LAYOFF | çalışıyor | istem: LAYOFF — Kapatılacak katmandaki nesneyi seçin veya [Ayarlar]: |  |
| LAYON | çalışıyor | eylem: Bütün katmanlar zaten açık. |  |
| LAYFRZ | çalışıyor | istem: LAYFRZ — Dondurulacak katmandaki nesneyi seçin veya [Ayarlar]: |  |
| LAYTHW | çalışıyor | eylem: Donmuş katman yok. |  |
| LAYLCK | çalışıyor | istem: LAYLCK — Kilitlenecek katmandaki nesneyi seçin: |  |
| LAYULK | çalışıyor | istem: LAYULK — Kilidi açılacak katmandaki nesneyi seçin: |  |
| LAYMCH | çalışıyor | istem: LAYMCH — Katmanı değişecek nesneleri seçin: |  |
| LAYMCUR | çalışıyor | istem: LAYMCUR — Katmanı geçerli olacak nesneyi seçin: |  |
| LAYCUR | çalışıyor | istem: LAYCUR — Geçerli katmana taşınacak nesneleri seçin: |  |
| LAYMRG | çalışıyor | istem: LAYMRG — Birleştirilecek katmandaki nesneyi seçin veya [Ad]: |  |
| LAYDEL | çalışıyor | istem: LAYDEL — Silinecek katmandaki nesneyi seçin veya [Ad]: |  |
| LAYWALK | tanınıyor | eylem |  |
| LAYVPI | çalışıyor | eylem: LAYVPI pafta sekmesinde çalışır. |  |
| COPYTOLAYER | çalışıyor | istem: COPYTOLAYER — Kopyalanacak nesneleri seçin: |  |
| LAYERP | çalışıyor | eylem: Geri alınacak katman değişikliği yok. |  |
| LAYERPMODE | çalışıyor | istem: LAYERPMODE için yeni değer girin <1>: |  |
| LAYERSTATE | tanınıyor | pencere |  |
| LAYTRANS | tanınıyor | pencere |  |
| SETBYLAYER | çalışıyor | istem: SETBYLAYER — Nesneleri seçin: |  |
| COLOR | tanınıyor | pencere |  |
| LINETYPE | tanınıyor | eylem |  |
| -LINETYPE | çalışıyor | istem: LINETYPE — Seçenek girin [?/Oluştur/Yükle/Ayarla]: |  |
| LTSCALE | çalışıyor | istem: LTSCALE için yeni değer girin <1>: |  |
| LWEIGHT | tanınıyor | pencere |  |
| TRANSPARENCY | yok | — | katman ve özellik |
| RENAME | tanınıyor | pencere |  |
| -RENAME | çalışıyor | istem: -RENAME — Yeniden adlandırılacak nesne türünü girin [Blok/Ölçü stili/Katman/Çizgi tipi/Yaz |  |

## Blok, dış başvuru, veri

| Komut | Durum | Ölçüm | Not / iş kolu |
|---|---|---|---|
| BLOCK | tanınıyor | pencere |  |
| -BLOCK | çalışıyor | istem: -BLOCK — Blok adını girin veya [?]: |  |
| INSERT | tanınıyor | pencere |  |
| -INSERT | çalışıyor | istem: -INSERT — Blok adını (ya da dosya yolunu) girin veya [?]: |  |
| WBLOCK | tanınıyor | pencere |  |
| -WBLOCK | çalışıyor | istem: -WBLOCK — Çıktı dosyasının adını girin <Yeni çizim_secim>: |  |
| BEDIT | çalışıyor | eylem: Çizimde blok tanımı yok |  |
| BSAVE | çalışıyor | eylem: Blok düzenleyici açık değil (BEDIT) |  |
| BCLOSE | çalışıyor | eylem: Blok düzenleyici açık değil (BEDIT) |  |
| REFEDIT | çalışıyor | istem: REFEDIT — Düzenlenecek blok eklemesini seçin: |  |
| REFCLOSE | çalışıyor | eylem: Blok düzenleyici açık değil (BEDIT) |  |
| ATTDEF | tanınıyor | pencere |  |
| -ATTDEF | çalışıyor | istem: ÖZNİTELİK TANIMI — Kipler: Görünmez=Hayır Sabit=Hayır Doğrula=Hayır Ön ayarlı=Hayır Konumu |  |
| ATTEDIT | çalışıyor | istem: ATTEDIT — Öznitelikli blok seçin (Enter: bitir): |  |
| EATTEDIT | çalışıyor | istem: EATTEDIT — öznitelikli bloğu seçin |  |
| ATTDISP | çalışıyor | istem: ATTDISP — Öznitelik görünürlüğünü seçin [Normal/Açık/Kapalı] <Normal>: |  |
| ATTSYNC | çalışıyor | eylem: ATTSYNC: eklemeler zaten tanımlarla aynı |  |
| BATTMAN | çalışıyor | eylem: Çizimde blok tanımı yok |  |
| ATTEXT | yok | — | blok |
| DATAEXTRACTION | kısmi | pencere | sihirbaz yok; Veri tablosu penceresi (XLSX/CSV) açılır |
| EATTEXT | kısmi | pencere | Veri tablosu penceresini açar |
| DATALINK | yok | — | tablo |
| COUNT | çalışıyor | istem: SAY (COUNT) — Sayılacak bloğa tıklayın veya [Liste(L)/Pencere(P)/Sınır(S)/Tümü(T)/Tablo(TB |  |
| COUNTLIST | tanınıyor | eylem |  |
| XREF | tanınıyor | eylem |  |
| XATTACH | tanınıyor | pencere |  |
| ATTACH | yok | — | blok |
| XBIND | çalışıyor | eylem: Bağlanacak bağımlı sembol yok (yüklü dış referans bulunmuyor) |  |
| XCLIP | çalışıyor | istem: XCLIP — Kırpılacak blok / dış referans eklemesine tıklayın (birden çok seçim için önce seç |  |
| XOPEN | çalışıyor | eylem: Çizimde dış referans yok |  |
| IMAGEATTACH | tanınıyor | eylem |  |
| IMAGE | tanınıyor | eylem |  |
| IMAGECLIP | çalışıyor | istem: IMAGECLIP — kırpılacak resmin çerçevesine tıklayın: |  |
| IMAGEADJUST | çalışıyor | eylem: Önce dosya referanslı bir resim seçin (IMAGEADJUST) |  |
| IMAGEFRAME | çalışıyor | istem: IMAGEFRAME için yeni değer girin <1>: |  |
| PDFATTACH | tanınıyor | eylem |  |
| PDFIMPORT | tanınıyor | pencere |  |
| CLIP | yok | — | dış başvuru / altlık |
| ADCENTER | tanınıyor | pencere |  |
| TOOLPALETTES | tanınıyor | pencere |  |
| BASE | çalışıyor | istem: BASE — Taban noktasını girin <0,0,0>: |  |
| BLOCKREPLACE | çalışıyor | eylem: Çizimde blok tanımı yok |  |

## Sorgu ve yardımcılar

| Komut | Durum | Ölçüm | Not / iş kolu |
|---|---|---|---|
| DIST | çalışıyor | istem: ÖLÇ — İlk noktayı belirtin: |  |
| AREA | çalışıyor | istem: ALAN — İlk köşe noktasını belirtin veya [Nesne/Ekle/Çıkar] <Nesne>: |  |
| LIST | çalışıyor | istem: Nesneleri seçin: |  |
| ID | çalışıyor | istem: ID — Bir nokta belirtin: |  |
| MEASUREGEOM | çalışıyor | istem: ÖLÇ (MEA) Mesafe — Birinci nokta [M=Mesafe Y=Yarıçap A=Açı L=Alan X=Çık] |  |
| MASSPROP | çalışıyor | istem: Nesneleri seçin: |  |
| TIME | çalışıyor | istem: TIME — Kronometre seçeneği girin veya [Göster/AÇ/KAPAT/Sıfırla]: |  |
| STATUS | çalışıyor | eylem: metin: STATUS |  |
| CAL | çalışıyor | istem: CAL — İfade: |  |
| QUICKCALC | tanınıyor | pencere |  |
| DWGPROPS | tanınıyor | pencere |  |
| UNITS | tanınıyor | pencere |  |
| -UNITS | çalışıyor | istem: BİRİMLER — Uzunluk biçimini (1 bilimsel, 2 ondalık, 3 mühendislik, 4 mimari, 5 kesirli) ya |  |
| LIMITS | çalışıyor | istem: ÇİZİM SINIRLARI — Sol alt köşeyi belirtin <0,0>: |  |
| PURGE | tanınıyor | pencere |  |
| -PURGE | çalışıyor | istem: -PURGE — Temizlenecek kullanılmayan nesnelerin türünü girin [Bloklar/Katmanlar/Çizgi tiple |  |
| AUDIT | tanınıyor | pencere |  |
| RECOVER | çalışıyor | eylem: Kurtarılamadı: document is not defined |  |
| RECOVERALL | yok | — |  |
| DRAWINGRECOVERY | çalışıyor | eylem: Çizim kurtarma (.sv$) yalnız masaüstü sürümünde; tarayıcıda otomatik kurtarma açılışta sor |  |
| HYPERLINK | yok | — |  |
| SHOWURLS | yok | — |  |
| SETVAR | çalışıyor | istem: SETVAR — Değişken adını girin veya [?]: |  |
| SYSVARMONITOR | tanınıyor | pencere |  |
| PTYPE | tanınıyor | pencere |  |
| DDPTYPE | tanınıyor | pencere |  |
| DDUNITS | tanınıyor | pencere |  |
| DDGRIPS | tanınıyor | pencere |  |
| DDSELECT | tanınıyor | pencere |  |
| DDVIEW | tanınıyor | pencere |  |
| RTPAN | çalışıyor | istem: Kaydır: sürükleyin (Esc: çıkış) |  |
| QUICKCALCCLOSE | tanınıyor | eylem: Paletler dar ekranda taşınamaz; Panel düğmesini kullanın. |  |
| OPTIONS | tanınıyor | pencere |  |
| DSETTINGS | tanınıyor | pencere |  |
| OSNAP | tanınıyor | pencere |  |
| -OSNAP | çalışıyor | istem: -OSNAP — Yakalama türleri (ör. END,MID,INT,PER) veya NONE <END,CEN,INT,EXT> |  |
| SNAP | çalışıyor | istem: SNAP — Yakalama aralığını belirtin veya [AÇ (ON) / KAPAT (OFF) / En-boy (A) / Stil (S) / T |  |
| GRID | çalışıyor | istem: GRID — Izgara aralığını (X) belirtin veya [AÇ (ON) / KAPAT (OFF) / Yakalama (S) / En-boy ( |  |
| ORTHO | çalışıyor | istem: ORTHO — Kip girin [AÇ (ON) / KAPAT (OFF)] <KAPAT>: |  |
| ISODRAFT | çalışıyor | istem: ISODRAFT — Seçenek girin [Dik izdüşüm (O) / Sol (L) / Üst (T) / Sağ (R)] <Dik izdüşüm>: |  |
| ISOPLANE | çalışıyor | istem: ISOPLANE — İzometrik düzlemi girin [Sol (L) / Üst (T) / Sağ (R)] <Üst>: |  |
| UCS | çalışıyor | istem: UCS — Orijin noktası veya [D=Dünya, Ö=Önceki, N=Nesne, Z<açı>=Z ekseni etrafında döndür] ( |  |
| UCSICON | çalışıyor | istem: UCSICON — Bir seçenek girin [AÇ/KAPAT/Köşede/ORijinde] <AÇ>: |  |
| UCSMAN | yok | — | 3B |
| PLAN | yok | — | 3B |
| CUI | tanınıyor | pencere |  |
| ALIASEDIT | tanınıyor | pencere |  |
| STANDARDS | tanınıyor | pencere |  |
| CHECKSTANDARDS | tanınıyor | pencere |  |
| COMPARE | tanınıyor | pencere |  |
| DWGCOMPARE | tanınıyor | pencere |  |
| GEOMCONSTRAINT | çalışıyor | istem: GEOMCONSTRAINT — Kısıtlama türünü girin veya [Yatay/Düşey/diK/PAralel/Teğet/ÇAkışık/eşMerk |  |
| DIMCONSTRAINT | çalışıyor | istem: DIMCONSTRAINT — Kısıtlama türünü girin veya [doğrUsal/Yatay/Düşey/hiZalı/yarıÇap]: |  |
| AUTOCONSTRAIN | çalışıyor | istem: Nesneleri seçin: |  |
| PARAMETERS | tanınıyor | pencere |  |
| DELCONSTRAINT | çalışıyor | istem: Nesneleri seçin: |  |

## Görünüm

| Komut | Durum | Ölçüm | Not / iş kolu |
|---|---|---|---|
| ZOOM | çalışıyor | istem: YAKINLAŞTIR — Pencere köşesini belirtin, ölçek çarpanı girin (nX veya nXP) veya [Tümü/Merk |  |
| PAN | çalışıyor | istem: Kaydır: sürükleyin (Esc: çıkış) |  |
| REDRAW | tanınıyor | eylem |  |
| REDRAWALL | tanınıyor | eylem |  |
| REGEN | çalışıyor | eylem: Çizim yeniden oluşturuldu |  |
| REGENALL | çalışıyor | eylem: Çizim yeniden oluşturuldu |  |
| FILL | çalışıyor | istem: FILL — Kip girin [AÇ/KAPAT] <AÇ>: |  |
| QTEXT | çalışıyor | istem: QTEXT — Kip girin [AÇ/KAPAT] <KAPAT>: |  |
| REGENAUTO | kısmi | istem: REGENAUTO — Kip girin veya [AÇ/KAPAT] <AÇ>: | çizim zaten her zaman güncel; yalnız değer |
| VIEW | kısmi | pencere | UCS, katman durumu, görsel stil ve 3B yön saklanmaz |
| -VIEW | çalışıyor | istem: -VIEW — Seçenek girin veya [?/siL/Geri çağır/Kaydet/Pencere]: |  |
| VIEWGO | çalışıyor | istem: VIEWGO — Geri çağrılacak görünümün adı |  |
| VIEWRES | yok | — |  |
| DSVIEWER | yok | — |  |
| VPORTS | çalışıyor | istem: VPORTS — Model alanı bölmeleri [2/3/4/TEk/Birleştir/Geçiş/Kaydet/geri Yükle/siL/?] <3>: |  |
| -VPORTS | çalışıyor | istem: VPORTS — Model alanı bölmeleri [2/3/4/TEk/Birleştir/Geçiş/Kaydet/geri Yükle/siL/?] <3>: |  |
| CLEANSCREENON | çalışıyor | eylem: Temiz ekran açık. Çıkmak için Ctrl+0 ya da CLEANSCREENOFF. |  |
| CLEANSCREENOFF | tanınıyor | eylem |  |
| TEXTSCR | tanınıyor | eylem |  |
| GRAPHSCR | tanınıyor | eylem |  |
| COMMANDLINE | tanınıyor | eylem: Paletler dar ekranda taşınamaz; Panel düğmesini kullanın. |  |
| COMMANDLINEHIDE | tanınıyor | eylem: Paletler dar ekranda taşınamaz; Panel düğmesini kullanın. |  |
| HIDE | tanınıyor | pencere |  |
| VISUALSTYLES | çalışıyor | istem: GÖRSEL STİL — T=Tel kafes / G=Gölgeli / K=Gölgeli + kenar / S=Gizli çizgi [D=Dik / P=Persp |  |
| VSCURRENT | çalışıyor | istem: GÖRSEL STİL — T=Tel kafes / G=Gölgeli / K=Gölgeli + kenar / S=Gizli çizgi [D=Dik / P=Persp |  |
| VPOINT | çalışıyor | istem: VPOINT — Bakış doğrultusunu belirtin (x,y,z) veya [Üst/Alt/ÖN/ARka/SOl/SAğ/GB/GD/KD/KB] <G |  |
| 3DORBIT | tanınıyor | pencere |  |
| NAVVCUBE | çalışıyor | istem: NAVVCUBE — Görünüm küpü AÇIK: A=Aç (ON) / K=Kapat (OFF) / P=Pusula: Açık / B=Boyut: Orta / |  |

## Dosya ve çıktı

| Komut | Durum | Ölçüm | Not / iş kolu |
|---|---|---|---|
| NEW | tanınıyor | eylem: Bu ortamda dosya işlemi yok. |  |
| QNEW | tanınıyor | eylem: Bu ortamda dosya işlemi yok. |  |
| OPEN | tanınıyor | eylem: Bu ortamda dosya işlemi yok. |  |
| SAVE | tanınıyor | eylem: Bu ortamda dosya işlemi yok. |  |
| QSAVE | tanınıyor | eylem: Bu ortamda dosya işlemi yok. |  |
| SAVEAS | tanınıyor | eylem: Bu ortamda dosya işlemi yok. |  |
| CLOSE | tanınıyor | eylem: Bu ortamda dosya işlemi yok. |  |
| CLOSEALL | tanınıyor | eylem: Bu ortamda çizim sekmeleri yok. |  |
| QUIT | çalışıyor | eylem: Çıkmak için tarayıcı sekmesini kapatın. |  |
| EXIT | çalışıyor | eylem: Çıkmak için tarayıcı sekmesini kapatın. |  |
| PLOT | tanınıyor | pencere |  |
| -PLOT | çalışıyor | istem: -PLOT — Ayrıntılı yazdırma yapılandırması? [Evet/Hayır] <Hayır>: |  |
| PREVIEW | tanınıyor | eylem |  |
| PAGESETUP | tanınıyor | pencere |  |
| PUBLISH | tanınıyor | pencere |  |
| PLOTSTYLE | yok | — | çizdirme / çıktı |
| STYLESMANAGER | tanınıyor | pencere |  |
| EXPORT | tanınıyor | eylem: Bu ortamda dosya işlemi yok. |  |
| EXPORTPDF | yok | — | çizdirme / çıktı |
| IMPORT | çalışıyor | istem: IMPORT — İçe aktarılacak dosya türünü girin veya [Pdf/Dxf / dwg/Ifc] <Pdf>: |  |
| DXFIN | tanınıyor | eylem: Bu ortamda dosya işlemi yok. |  |
| DXFOUT | tanınıyor | eylem: Bu ortamda dosya işlemi yok. |  |
| DWGCONVERT | yok | — | çizdirme / çıktı |
| ETRANSMIT | yok | — | çizdirme / çıktı |
| PNGOUT | tanınıyor | eylem: Bu ortamda dosya işlemi yok. |  |
| JPGOUT | yok | — | çizdirme / çıktı |
| WMFOUT | yok | — | çizdirme / çıktı |
| LAYOUT | çalışıyor | istem: LAYOUT — Pafta seçeneği girin [Kopyala/siL/Yeni/şaBlon/Farklı kaydet/yeniden Adlandır/Taşı |  |
| LAYOUTWIZARD | yok | — | katman ve özellik |
| MODEL | tanınıyor | eylem |  |
| MSPACE | çalışıyor | eylem: MSPACE pafta sekmesinde çalışır |  |
| PSPACE | çalışıyor | eylem: PSPACE pafta sekmesinde çalışır |  |
| MVIEW | çalışıyor | eylem: Görünüm penceresi komutları pafta sekmesinde çalışır |  |
| VPLAYER | çalışıyor | istem: VPLAYER — Seçenek girin [?/Dondur/Çöz/Sıfırla/Renk/çizgiTipi/Kalınlık/sAydamlık/teMizle/Ye |  |
| VPCLIP | çalışıyor | eylem: Görünüm penceresi komutları pafta sekmesinde çalışır |  |
| VPMAX | çalışıyor | eylem: VPMAX pafta sekmesinde çalışır |  |
| VPMIN | çalışıyor | eylem: Büyütülmüş pencere yok |  |
| PSETUPIN | yok | — | pafta |
| SHEETSET | yok | — | pafta |
| CHSPACE | çalışıyor | eylem: CHSPACE pafta sekmesinde çalışır |  |
| EXPORTLAYOUT | yok | — | pafta |

## Otomasyon ve ek açıklama ölçeği

| Komut | Durum | Ölçüm | Not / iş kolu |
|---|---|---|---|
| APPLOAD | tanınıyor | pencere |  |
| SCRIPT | tanınıyor | pencere |  |
| RSCRIPT | yok | — | LISP ve betik |
| DELAY | yok | — | LISP ve betik |
| RESUME | yok | — | LISP ve betik |
| ACTRECORD | çalışıyor | eylem: Eylem kaydı başladı — komutları kullanın; bitirmek için ACTSTOP |  |
| ACTSTOP | çalışıyor | eylem: Kayıt boş — makro oluşturulmadı |  |
| ACTMANAGER | tanınıyor | pencere |  |
| OBJECTSCALE | çalışıyor | istem: Nesneleri seçin: |  |
| SCALELISTEDIT | tanınıyor | pencere |  |
| ANNOUPDATE | çalışıyor | eylem: Güncellenecek ek açıklamalı nesne yok |  |
| ANNORESET | çalışıyor | istem: Nesneleri seçin: |  |
| HELP | tanınıyor | pencere |  |
| ABOUT | tanınıyor | pencere |  |

## Express araçları

| Komut | Durum | Ölçüm | Not / iş kolu |
|---|---|---|---|
| BREAKLINE | kısmi | istem: KESME ÇİZGİSİ — Kesme çizgisinin ilk noktasını belirtin veya [Boyut/Uzantı]: | özel blok seçeneği yok |
| TCIRCLE | kısmi | istem: YAZI ÇERÇEVESİ — Nesneleri seçin: | sabit genişlik/yükseklik ayrı seçilemez |
| ARCTEXT | kısmi | istem: YAYA HİZALI YAZI — Bir yay ya da daire seçin: | harfler ayrı TEXT nesnesidir, sonradan topluca düzenlenmez |
| TCOUNT | çalışıyor | istem: TCOUNT — Nesneleri seçin: |  |
| BURST | çalışıyor | istem: Nesneleri seçin: |  |
| COPYM | çalışıyor | istem: COPYM — Nesneleri seçin: |  |
| MOCORO | çalışıyor | istem: MOCORO — Nesneleri seçin: |  |
| EXTRIM | çalışıyor | istem: EXTRIM — Kesici kenar olacak çizgi, polyline, daire, yay, elips ya da spline’ı seçin: |  |
| NCOPY | çalışıyor | istem: NCOPY — Kopyalanacak iç nesneleri seçin: |  |
| FLATTEN | kısmi | istem: FLATTEN — Nesneleri seçin: | blok içeriği ve eğik düzlemdeki nesneler atlanır |
| TXT2MTXT | çalışıyor | istem: YAZIDAN ÇOK SATIRLIYA — Nesneleri seçin: |  |
| TORIENT | yok | — | ölçü ve yazı |
| TEXTFIT | yok | — | ölçü ve yazı |
| TEXTMASK | çalışıyor | istem: YAZI MASKESİ — Nesneleri seçin: |  |
| SUPERHATCH | yok | — | tarama |
| CLIPIT | yok | — | dış başvuru / altlık |
| XLIST | yok | — | dış başvuru / altlık |
| XDLIST | çalışıyor | istem: Nesneleri seçin: |  |
| SSX | yok | — | seçim ve yakalama |
| DIMEX | yok | — | ölçü ve yazı |
| DIMIM | yok | — | ölçü ve yazı |
| LSP | yok | — | LISP ve betik |
| REPURLS | yok | — |  |
| GETSEL | yok | — | seçim ve yakalama |
| MKLTYPE | yok | — |  |
| MKSHAPE | yok | — |  |
| FASTSEL | çalışıyor | istem: FASTSEL — Değenleri seçilecek nesneyi gösterin: |  |
| FS | çalışıyor | istem: FASTSEL — Değenleri seçilecek nesneyi gösterin: |  |
| SYSVDLG | yok | — |  |
| TXTEXP | yok | — |  |
| ATTREDEF | yok | — | blok |
| BEXTEND | yok | — |  |
| BTRIM | yok | — |  |
| TFRAMES | yok | — |  |

## Takma adlar

Çalışmayanlar:

| Kısa ad | Hedef | İş kolu |
|---|---|---|
| UC | UCSMAN | 3B |
| TOL | TOLERANCE | ölçü ve yazı |
| RR | RENDER | LISP ve betik |
| IO | INSERTOBJ |  |
| GR |  |  |

Çalışanlar: L, PL, C, A, EL, REC, POL, SPL, XL, PO, DIV, ME, DO, H, BH, BO, REG, E, CO, CP, M, MI, O, AR, RO, SC, S, LEN, TR, EX, BR, J, CHA, F, X, AL, PE, SPE, MA, DR, HE, ED, CH, MO, PR, OP, DS, OS, SN, UN, T, MT, DT, ST, D, DLI, DAL, DAN, DRA, DDI, DOR, DBA, DCO, DCE, MLD, LE, LA, LT, LTS, LW, COL, REN, I, B, W, ATT, ATE, XA, XR, IM, IAT, XB, XC, DC, TP, DI, AA, LI, LS, PU, Z, P, R, RA, RE, REA, V, PRINT, MS, PS, MV, G, ADC, TB, TO, SO, HI, CLI, SCR, AP, EXP, IMP, GD, VP, VS

## Sistem değişkenleri

**Çalışıyor** (okundu ve kendi değeri geri atandı; etkisi tek tek ölçülmedi): ACADVER, ACISTESS, ANGBASE, ANGDIR, ANNOALLVISIBLE, ANNOAUTOSCALE, APBOX, APERTURE, AREA, ATTMODE, ATTREQ, AUNITS, AUPREC, AUTOSNAP, CANNOSCALE, CDATE, CECOLOR, CELTSCALE, CELTYPE, CELWEIGHT, CETRANSPARENCY, CHAMFERA, CHAMFERB, CHAMFERC, CHAMFERD, CHAMMODE, CIRCLERAD, CLAYER, CLIPROMPTLINES, CMDACTIVE, CMDNAMES, COPYMODE, CURSORSIZE, CURSORTYPE, DATE, DBLCLKEDIT, DBMOD, DELOBJ, DIMASSOC, DISTANCE, DONUTID, DONUTOD, DWGNAME, DWGPREFIX, DWGTITLED, DYNMODE, DYNPROMPT, EDGEMODE, ELEVATION, EXTMAX, EXTMIN, FILEDIA, FILLETRAD, FILLMODE, FONTALT, GRIDMODE, GRIDUNIT, GRIPS, GRIPSIZE, HANDLES, HPANG, HPASSOC, HPDRAWORDER, HPGAPTOL, HPISLANDDETECTION, HPNAME, HPSCALE, HPSEPARATE, IMAGEFRAME, INSBASE, INSUNITS, INSUNITSDEFSOURCE, INSUNITSDEFTARGET, ISAVEBAK, LASTPOINT, LAYLOCKFADECTL, LIMMAX, LIMMIN, LOCALE, LOGFILEMODE, LTSCALE, LUNITS, LUPREC, LWDEFAULT, LWDISPLAY, MBUTTONPAN, MENUBAR, MIRRTEXT, OFFSETDIST, OFFSETGAPTYPE, ORTHOMODE, OSMODE, PDFFRAME, PDMODE, PDSIZE, PEDITACCEPT, PELLIPSE, PERIMETER, PICKADD, PICKAUTO, PICKBOX, PICKDRAG, PICKFIRST, PICKSTYLE, PLATFORM, PLINEGEN, PLINEWID, POLARADDANG, POLARANG, POLARDIST, POLARMODE, POLYSIDES, PRODUCT, PROJMODE, PSLTSCALE, QPMODE, QTEXTMODE, REVCLOUDAPPROXARCLEN, REVCLOUDCREATEMODE, RIBBONSTATE, SAVEFILE, SAVEFILEPATH, SAVENAME, SAVETIME, SCREENSIZE, SELECTIONAREA, SELECTIONCYCLING, SELECTIONPREVIEW, SHORTCUTMENU, SKETCHINC, SKPOLY, SKTOLERANCE, SNAPANG, SNAPBASE, SNAPISOPAIR, SNAPMODE, SNAPSTYL, SNAPTYPE, SNAPUNIT, SPLINESEGS, SPLINETYPE, TDCREATE, TDINDWG, TDUPDATE, TDUSRTIMER, TEXTSIZE, TEXTSTYLE, THICKNESS, TOOLTIPS, TRACKPATH, TRIMMODE, TRIMEXTENDMODE, UCSICON, UCSORG, USERI1, USERR1, USERS1, VIEWCTR, VIEWSIZE, VISRETAIN, WIPEOUTFRAME, WORLDUCS, XCLIPFRAME, FSMODE, ZOOMFACTOR, ZOOMWHEEL

**Yalnız değer** (LISP / betik uyumluluğu için saklanır, davranışı değiştirmez): ATTDIA, AUDITCTL, BLIPMODE, CMDDIA, CMDECHO, DRAGMODE, DWGCHECK, EXPERT, HIGHLIGHT, ISAVEPERCENT, MENUECHO, NOMUTT, OBJECTISOLATIONMODE, PLINETYPE, REGENMODE, SPLFRAME, UCSFOLLOW, WHIPARC, TEXTEVAL, SORTENTS, INDEXCTL, TREEDEPTH, RASTERPREVIEW, DEMANDLOAD, XLOADCTL, COORDS, ACADLSPASDOC

**Hata**: WSCURRENT (Arayüz henüz hazır değil.)

**Yok**:

| Değişken | İş kolu |
|---|---|
| CTAB | pafta |
| CVPORT | pafta |
| DCTCUST |  |
| DIMASZ | ölçü ve yazı |
| DIMBLK | ölçü ve yazı |
| DIMCEN | ölçü ve yazı |
| DIMDEC | ölçü ve yazı |
| DIMEXE | ölçü ve yazı |
| DIMEXO | ölçü ve yazı |
| DIMGAP | ölçü ve yazı |
| DIMLFAC | ölçü ve yazı |
| DIMLUNIT | ölçü ve yazı |
| DIMSCALE | ölçü ve yazı |
| DIMSE1 | ölçü ve yazı |
| DIMSTYLE | ölçü ve yazı |
| DIMTAD | ölçü ve yazı |
| DIMTIH | ölçü ve yazı |
| DIMTOH | ölçü ve yazı |
| DIMTXSTY | ölçü ve yazı |
| DIMTXT | ölçü ve yazı |
| FIELDEVAL |  |
| FRAME | dış başvuru / altlık |
| GROUPDISPLAYMODE | seçim ve yakalama |
| HPTRANSPARENCY | tarama |
| INSNAME | blok |
| LASTANGLE |  |
| LAYOUTTAB | katman ve özellik |
| LIMCHECK |  |
| MAXACTVP | pafta |
| MEASUREMENT | birimler |
| MIRRHATCH | tarama |
| MLEADERSCALE |  |
| MSLTSCALE | ek açıklama ölçeği |
| OSNAPCOORD |  |
| PSTYLEMODE | çizdirme / çıktı |
| SURFTAB1 | 3B |
| TABLETOOLBAR | tablo |
| TEXTFILL | tarama |
| TILEMODE | pafta |
| UCSNAME |  |
| UNITMODE | birimler |
| VSMAX | 3B |
| VSMIN | 3B |
| XREFNOTIFY | dış başvuru / altlık |
