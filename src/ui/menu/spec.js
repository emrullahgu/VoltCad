// Ü5.4 — Menü çubuğu, şerit ve bağlamsal şerit tanımları (saf veri; DOM yok). Ayrıntı: docs/features/menuler.md
//
// Öğe biçimleri:
//   'KOMUT'                      etiket kayıtlı menü öğesinden (registerMenuItem) alınır
//   ['KOMUT', N_('Etiket')]      etiket burada verilir (çekirdek komutlar)
//   { label, items }             alt menü           '-'  ayraç
//   { dynamic: 'palettes' | 'workspaces' | 'recent' | 'rest' }  çalışma anında doldurulur (src/ext/menus.js)
// Her öğe bir KOMUTTUR ve editor.run ile çalışır: geçmişe girer, Enter ile tekrarlanır, eylem makrosuna kaydedilir.
// tests/u5-menu.test.js her komutun var olduğunu ve her kayıtlı menü öğesinin / panelin menüde bulunduğunu denetler.
import { N_ } from '../../i18n.js';

const L = (label, items) => ({ label, items });

export const MENUS = Object.freeze([
  { id: 'file', label: N_('Dosya'), items: [
    ['NEW', N_('Yeni…')], ['QNEW', N_('Yeni (varsayılan şablonla)')], ['OPEN', N_('Aç…')], { label: N_('Son açılanlar'), dynamic: 'recent' }, ['DRAWINGRECOVERY', N_('Çizim kurtarma…')], ['RECOVER', N_('Hasarlı dosyayı kurtar…')], ['CLOSE', N_('Çizimi kapat')], '-',
    ['QSAVE', N_('Kaydet')], ['SAVEAS', N_('Farklı kaydet…')], ['VCADOUT', N_('VoltCAD projesi (.vcad) olarak kaydet…')], ['TICARISIZKOPYA', N_('Ticari verisiz proje kopyası (.vcad)…')], ['SAVEALL', N_('Tüm çizimleri kaydet')], ['SAVETEMPLATE', N_('Şablon olarak kaydet…')], ['TEMPLATES', N_('Çizim şablonları…')], '-',
    L(N_('İçe aktar'), [['VCADIN', N_('VoltCAD projesi (.vcad)…')], ['PDFICEAKTAR', N_('PDF (vektörel → çizgi)…')], ['IMAGEATTACH', N_('Resim / PDF altlığı ekle…')], ['COORDIN', N_('Koordinat dosyası (CSV / TXT)…')], 'IFCAL', 'GLDFIMPORT', 'PVIMPORT', 'IKLIMVERISI', 'XLSXAL', 'OZNICE', 'FIYATAL', 'KATALOGAL']),
    L(N_('Dışa aktar'), [
      ['PNGOUT', N_('PNG: tüm çizim')], ['PNGVIEW', N_('PNG: mevcut görünüm')], ['SVGOUT', N_('SVG (vektörel)')], ['DXFR12OUT', N_('DXF R12 (eski yazılımlar için)…')], '-',
      ['DWGSAVEBACK', N_('DWG: özgün sürümle kaydet (yerinde)…')], ['DWGOUT', N_('DWG (R2000)…')], '-', ['3DEXPORT', N_('3B model (glTF, STL, OBJ, 3MF)…')], ['OBJOUT', N_('3B model: OBJ + MTL…')], ['STLOUT', N_('3B baskı: STL / 3MF…')], 'IFCVER', 'IFCIDS', ['AGEXPORT', N_('Ağ modeli: OpenDSS / pandapower / MATPOWER…')], ['OZNDISA', N_('Blok öznitelikleri (XLSX / TXT)')], 'PROJEPAKET', { label: N_('Diğer çıktılar'), dynamic: 'exports' },
    ]),
    L(N_('Bulut'), ['BULUTDEPO', ['BULUTKAYDET', N_('Buluta kaydet (şifreli)…')], 'BULUTBAGLANTI']), '-',
    'PAGESETUP', 'STYLESMANAGER', 'PREVIEW', ['PLOT', N_('Yazdır / ölçekli PDF…')], ['PUBLISH', N_('Yayınla: tüm paftalar tek PDF…')], ['QPRINT', N_('Hızlı yazdır (ekran görüntüsü)')], '-',
    L(N_('Çizim yardımcıları'), ['DWGPROPS', ['DWGINFO', N_('Çizim bilgileri')], 'STATUS', 'TIME', 'DOSYARAPORU', ['UNITS', N_('Birimler…')], ['LIMITS', N_('Çizim sınırları')], 'AUDIT', 'PURGEDLG', 'RENAME', 'OVERKILL', 'HIJYEN', 'DOSYAKILIDI', 'SURUM', 'GECMIS']),
  ] },
  { id: 'edit', label: N_('Düzen'), items: [
    ['U', N_('Geri al')], ['REDO', N_('Yinele')], 'UNDOMEM', '-',
    ['CUTCLIP', N_('Kes')], ['COPYCLIP', N_('Panoya kopyala')], ['COPYBASE', N_('Baz noktasıyla kopyala')], ['PASTECLIP', N_('Yapıştır')], ['PASTEBLOCK', N_('Blok olarak yapıştır')], 'PASTEORIG', '-',
    ['ERASE', N_('Sil')], 'OOPS', ['AI_SELALL', N_('Tümünü seç')], ['QSELECT', N_('Hızlı seçim…')], ['FILTER', N_('Seçim süzgeci (FILTER)…')], ['SELECTSIMILAR', N_('Benzerini seç')], 'FASTSEL', 'KIMLIKBUL', '-', 'FIND',
  ] },
  { id: 'view', label: N_('Görünüm'), items: [
    ['REDRAW', N_('Yeniden çiz')], ['REGEN', N_('Yeniden oluştur')], '-',
    L(N_('Yakınlaştır'), [['ZOOM', N_('Yakınlaştır (seçenekli)')], ['ZE', N_('Tümünü göster')], ['ZOOMIN', N_('Yakınlaş')], ['ZOOMOUT', N_('Uzaklaş')]]), ['PAN', N_('Kaydır')], 'VIEW', '-',
    ['CLEANSCREENON', N_('Temiz ekran')], ['MENUCUBUGU', N_('Menü çubuğu')], ['KEYTIPS', N_('Tuş ipuçlarını göster')],
    L(N_('Şerit'), [['RIBBON', N_('Şeridi göster')], ['RIBBONCLOSE', N_('Şeridi kapat')], ['RIBBONMINIMIZE', N_('Şeridi küçült / büyüt')]]), ['TOOLBAR', N_('Sol araç çubuğu')], '-',
    L(N_('Pafta ve görünüm pencereleri'), [['LAYOUTNEW', N_('Yeni pafta')], ['LAYOUT', N_('Pafta yönetimi (kopyala, adlandır, sırala, sil, şablon)')], '-', ['MVIEW', N_('Görünüm penceresi')], ['VPSCALE', N_('Görünüm penceresi ölçeği')], ['VPORTS', N_('Pencere düzeni (1–4)')], ['VPCLIP', N_('Pencereyi kırp')], ['VPROTATE', N_('Pencere görünümünü döndür')], ['MVSETUP', N_('Pencereleri hizala ve ölçekle')], '-', ['MSPACE', N_('Pencere içinde modeli düzenle')], ['PSPACE', N_('Kâğıt alanına dön')], ['VPMAX', N_('Pencereyi modelde büyüt')], ['VPMIN', N_('Büyütülmüş pencereden dön')], ['CHSPACE', N_('Nesneyi kâğıt / model alanına taşı')], '-', ['VPLAYER', N_('Pencere katmanları — VPLAYER')], 'PAGESETUP', ['ANTET', N_('Çerçeve ve antet')]]), 'CANNOSCALE', 'SCALELISTEDIT', '-',
    L(N_('3B görünüm'), [['3DORBIT', N_('3B görünüm')], 'VPOINT', 'NAVVCUBE', 'VSCURRENT', 'HIDE', 'KESITDUZLEM', 'KESIT2B', 'FLATSHOT', '-', 'RSAHNE', 'RKAMERA', 'MALZEME', 'FOTOKATI']),
    ['UCS', N_('Kullanıcı koordinat sistemi (UCS)')], '-', ['INCELE', N_('Salt okunur inceleme modu')],
  ] },
  { id: 'insert', label: N_('Ekle'), items: [
    'INSERTDLG', 'INSERTFILE', ['SEMBOLLER', N_('Elektrik sembolleri')], ['ADCENTER', N_('Tasarım Merkezi')], ['PALETLER', N_('Araç paletleri')], '-',
    'XREF', ['XATTACH', N_('Dış referans bağla…')], 'XCLIP', 'XBIND', 'XOPEN', ['IMAGEATTACH', N_('Resim / PDF altlığı ekle…')], 'PDFATTACH', ['IMAGECLIP', N_('Resmi kırp — IMAGECLIP')], ['IMAGEADJUST', N_('Resim ayarı — parlaklık, karşıtlık, soldurma')], 'PDFLAYERS', 'PDFADJUST', 'ALTLIKOLCEK', 'PDFALTLIKAL', 'RESIMCIZGI', ['PDFICEAKTAR', N_('PDF (vektörel → çizgi)…')], '-',
    'FIELD', 'UPDATEFIELD', 'FIELDEVAL', 'VERITABLO', '-', L(N_('IFC modeli'), ['IFCAL', 'IFCKAT', 'IFCMODELLER']), ['ANTET', N_('Çerçeve ve antet')],
  ] },
  { id: 'format', label: N_('Biçim'), items: [
    ['LAYER', N_('Katmanlar')], 'LAYERSTATE', 'KATMANFILTRE',
    L(N_('Katman araçları'), ['LAYISO', 'LAYUNISO', 'LAYMCUR', 'LAYWALK', '-', ['LAYOFF', N_('Nesnenin katmanını kapat')], ['LAYON', N_('Tüm katmanları aç')], ['LAYFRZ', N_('Nesnenin katmanını dondur')], ['LAYTHW', N_('Tüm katmanları çöz')], ['LAYLCK', N_('Nesnenin katmanını kilitle')], ['LAYULK', N_('Nesnenin katman kilidini aç')], '-', ['LAYMCH', N_('Katman eşle')], ['LAYCUR', N_('Geçerli katmana taşı')], ['COPYTOLAYER', N_('Nesneleri katmana kopyala')], ['LAYMRG', N_('Katmanları birleştir')], ['LAYDEL', N_('Katmanı sil')], 'LAYTRANS', '-', ['LAYVPI', N_('Katmanı pencerede yalıt')], ['LAYERP', N_('Önceki katman ayarları')]]), '-',
    ['COLOR', N_('Renk…')], ['LINETYPE', N_('Çizgi tipleri…')], ['LWEIGHT', N_('Çizgi kalınlığı ayarları…')], 'STYLE', 'DIMSTYLE', 'MLEADERSTYLE', ['HPPALETTE', N_('Tarama desen paleti…')], 'STYLESMANAGER', '-',
    ['UNITS', N_('Birimler…')], ['LIMITS', N_('Çizim sınırları')], 'SCALELISTEDIT', 'PTYPE', '-', 'STANDARDS', 'CHECKSTANDARDS',
  ] },
  { id: 'tools', label: N_('Araçlar'), items: [
    ['CMDPALETTE', N_('Komut ara…')], ['QUICKCALC', N_('Hızlı hesap')], 'FORMUL', '-',
    L(N_('Ölç ve sorgula'), [['DIST', N_('Mesafe')], ['AREA', N_('Alan')], ['ALANIC', N_('İç noktadan alan')], 'MEASUREGEOM', ['ID', N_('Nokta koordinatı')], ['LIST', N_('Nesne listesi')], 'MASSPROP']),
    ['DRAWORDER', N_('Çizim sırası…')], L(N_('Yalıt'), ['ISOLATEOBJECTS', 'HIDEOBJECTS', 'UNISOLATEOBJECTS']), L(N_('Grup'), ['GROUP', 'UNGROUP', 'GRUPLAR', ['PICKSTYLE', N_('Grup seçimi aç/kapa')]]), '-',
    L(N_('Karşılaştır ve sürümler'), ['COMPARE', 'REVETKI', 'REVISION', 'SURUM', 'GECMIS', 'PRECHECK', 'CAPRAZKONTROL']), L(N_('Sayım ve veri'), ['COUNT', 'COUNTTABLE', 'VERITABLO', 'BLOKLASTIR', 'BLOKLASTIRTUMU']), '-',
    L(N_('LISP, betik ve makro'), [['APPLOAD', N_('LISP / DCL yükle…')], ['SCRIPT', N_('Betik çalıştır (.scr)…')], ['RSCRIPT', N_('Betiği yeniden başlat')], ['RESUME', N_('Askıdaki betiği sürdür')], '-', 'ACTRECORD', 'ACTSTOP', 'ACTPLAY', 'ACTMANAGER']), 'PLUGINS',
    L(N_('Yapay zekâ ajanı'), ['AJAN', 'AJANSAGLAYICI', 'AJANGIZLILIK', 'AJANARACLARI', 'AJANELEKTRIK']), '-',
    'KISAYOL', ['DSETTINGS', N_('Çizim yardımcısı ayarları…')], 'OSNAP', ['ISODRAFT', N_('İzometrik çizim kipi')], 'QPROPS', 'SYSVARMONITOR',
    L(N_('Bakım ve tanılama'), ['DXFPASS', ['DXFUYUM', N_('DXF uyumluluğu…')], 'ACISRAPOR', 'KIMLIK', 'BELLEKBUTCE', 'OCCT', ['MISSINGFONTS', N_('Eksik yazı tipleri…')]]), ['DIL', N_('Arayüz dili (Language)…')], '-', ['CUI', N_('Arayüzü özelleştir…')], ['OPTIONS', N_('Seçenekler…')], { label: N_('Diğer'), dynamic: 'rest' },
  ] },
  { id: 'draw', label: N_('Çiz'), items: [
    L(N_('Harita'), [['PARSELOKU', N_('Parsel oku')], ['VAZIYET', N_('Vaziyet planı')]]),
    ['LINE', N_('Çizgi')], ['RAY', N_('Işın')], ['XLINE', N_('Yapı çizgisi')], ['PLINE', N_('Polyline')], ['POLYGON', N_('Çokgen')], ['RECTANG', N_('Dikdörtgen')], '-',
    ['ARC', N_('Yay (3 nokta)')], ['CIRCLE', N_('Daire')], ['DONUT', N_('Halka')], ['SPLINE', N_('Spline')], ['ELLIPSE', N_('Elips')], ['POINT', N_('Nokta')], ['DIVIDE', N_('Eşit böl')], ['MEASURE', N_('Aralıkla böl')], '-',
    L(N_('Blok'), ['BLOCKDLG', 'ATTDEF', 'WBLOCK']), L(N_('Tablo'), [['TABLE', N_('Tablo ekle…')], ['TABLEDIT', N_('Tablo düzenle')], ['TABLESTYLE', N_('Tablo stilleri…')], ['TABLOCEVIR', N_('Bloğu tabloya çevir')], ['TABLEEXPORT', N_('Tabloyu CSV olarak aktar…')]]), '-',
    'HATCH', 'HATCHPATH', 'PATLOAD', 'BOUNDARY', 'REGION', 'WIPEOUT', ['REVCLOUD', N_('Revizyon bulutu')], 'SKETCH', 'SOLID', 'BREAKLINE', 'ADDSELECTED', '-',
    'MTEXT', 'DTEXT', 'ARCTEXT', 'TCIRCLE', 'TCOUNT', '-',
    L(N_('3B modelleme'), ['BOX', 'WEDGE', 'CYLINDER', 'CONE', 'SPHERE', 'TORUS', 'PYRAMID', 'POLYSOLID', '-', 'EXTRUDE', 'REVOLVE', 'SWEEP', 'LOFT', '-', '3DPOLY', '3DFACE', 'EXTRUDEAG', 'ELEV', '-', ['KATIBIRLESIM', N_('Katı birleşim')], ['KATICIKAR', N_('Katı fark')], ['KATIKESISIM', N_('Katı kesişim')], 'KATIBREP']),
  ] },
  { id: 'dim', label: N_('Ölçü'), items: [
    'DIM', 'QDIM', '-', ['DIMLINEAR', N_('Doğrusal ölçü')], ['DIMALIGNED', N_('Hizalı ölçü')], ['DIMARC', N_('Yay uzunluğu ölçüsü')], ['DIMORDINATE', N_('Koordinat ölçüsü')], ['DIMRADIUS', N_('Yarıçap ölçüsü')], 'DIMJOGGED', ['DIMDIAMETER', N_('Çap ölçüsü')], ['DIMANGULAR', N_('Açısal ölçü')], '-',
    'DIMBASELINE', 'DIMCONTINUE', '-', 'DIMSPACE', 'DIMBREAK', 'DIMCENTER', 'DIMINSPECT', 'DIMJOGLINE', '-', 'MLEADER', 'MLEADERALIGN', 'MLEADERCOLLECT', ['MLEADEREDIT', N_('Kılavuz ekle / kaldır')], 'MLEADERSTYLE', '-',
    'DIMEDIT', 'DIMTEDIT', '-', 'DIMSTYLE', 'DIMOVERRIDE', 'DIMREASSOCIATE', 'DIMDISASSOCIATE',
  ] },
  { id: 'modify', label: N_('Değiştir'), items: [
    ['PROPERTIES', N_('Özellikler')], ['MATCHPROP', N_('Özellik eşle')], ['MATCHPROPAYAR', N_('Özellik eşle ayarları…')], ['SETBYLAYER', N_('ByLayer yap')],
    L(N_('Nesne'), ['HATCHEDIT', 'HATCHSETORIGIN', 'HATCHSETBOUNDARY', 'HATCHGENERATEBOUNDARY', ['PEDIT', N_('Polyline düzenle')], ['SPLINEDIT', N_('Spline düzenle')], ['TEXTEDIT', N_('Yazıyı düzenle')], 'ARRAYEDIT', 'BEDIT', ['EATTEDIT', N_('Öznitelikleri düzenle')], 'BATTMAN', ['BLOCKREPLACE', N_('Blok değiştir')], ['NCOPY', N_('İç nesne kopyala')], ['XPLODE', N_('Özellikli parçala')], ['REVERSE', N_('Yönü ters çevir')]]),
    L(N_('Yazı araçları'), ['SPELL', 'TCASE', 'TXT2MTXT', 'JUSTIFYTEXT', 'SCALETEXT', '-', 'TEXTMASK', 'TEXTUNMASK']), '-',
    ['ERASE', N_('Sil')], ['OOPS', N_('Son silineni geri getir')], ['COPY', N_('Kopyala')], ['MIRROR', N_('Aynala')], ['OFFSET', N_('Ötele')], L(N_('Dizi'), ['ARRAYRECTDLG', ['ARRAYPOLAR', N_('Dairesel dizi')], 'ARRAYPATH']),
    ['MOVE', N_('Taşı')], ['ROTATE', N_('Döndür')], ['SCALE', N_('Ölçekle')], ['STRETCH', N_('Esnet')], ['LENGTHEN', N_('Boy değiştir')], ['ALIGN', N_('Hizala')], '-',
    ['TRIM', N_('Kırp')], ['EXTEND', N_('Uzat')], ['BREAK', N_('Kopar')], ['JOIN', N_('Birleştir')], ['CHAMFER', N_('Pah kır')], ['FILLET', N_('Yuvarla')], '-', 'COPYM', 'MOCORO', 'EXTRIM', '-',
    L(N_('3B işlemler'), ['3DMOVE', '3DROTATE', '3DSCALE', '3DALIGN', 'MIRROR3D', '3DARRAY', '-', 'SLICE', 'PRESSPULL', 'INTERFERE', 'CONVTOSOLID']),
    L(N_('Bölge (REGION) işlemleri'), ['UNION', 'SUBTRACT', 'INTERSECT']), ['EXPLODE', N_('Parçala')], 'OVERKILL', 'FLATTEN', ['DRAWORDER', N_('Çizim sırası…')],
  ] },
  { id: 'param', label: N_('Parametrik'), items: [
    L(N_('Geometrik kısıtlamalar'), [['GCO', N_('Çakışık (uç)')], ['GCCOLLINEAR', N_('Eşdoğrusal')], ['GCON', N_('Eşmerkezli')], ['GF', N_('Sabit')], ['GPA', N_('Paralel')], ['GPE', N_('Dik')], ['GH', N_('Yatay')], ['GV', N_('Düşey')], ['GCTANGENT', N_('Teğet')], ['GCSYMMETRIC', N_('Simetrik')], ['GE', N_('Eşit')], ['GCMIDPOINT', N_('Orta nokta')], ['GCPOINTONOBJECT', N_('Nesne üzerinde nokta')]]),
    ['AUTOCONSTRAIN', N_('Otomatik kısıtla')], ['CSHOW', N_('Kısıtlama simgelerini göster / gizle')], '-',
    L(N_('Boyutsal kısıtlamalar'), [['DCLEN', N_('Uzunluk (boyutsal)')], ['DCHORIZONTAL', N_('Yatay uzaklık (boyutsal)')], ['DCVERTICAL', N_('Düşey uzaklık (boyutsal)')], ['DCALIGNED', N_('Hizalı uzaklık (boyutsal)')], ['DCRAD', N_('Yarıçap (boyutsal)')], ['DCDIAMETER', N_('Çap (boyutsal)')], ['DCANGULAR', N_('Açı (boyutsal)')]]), '-',
    ['DELCON', N_('Kısıtlama sil')], 'PARAMETERS', 'KISITDURUM', ['DYNBLOCK', N_('Dinamik blok oluştur')],
  ] },
  { id: 'elec', label: N_('Elektrik'), items: [
    L(N_('Tek hat ve pano'), [['PANO', N_('Pano cetveli / tek hat')], 'BOYUTLANDIR', 'TALEP', 'AGTASARIM', '-', 'ISLETMEMODU', 'AGGORUNUM', 'AGMODELI', 'AGCOZUCU', 'SALTERIAC', 'ETKI', 'ETKILISTE', 'NETDENETIM', '-', 'SEMAGUNCELLE']),
    L(N_('Tesisat ve linye'), [['DEVRE', N_('Linye / devre çiz ve ata')], 'AUTODEVRE', 'TESISATDENETIM', ['SEMBOLLER', N_('Elektrik sembolleri')], '-', 'TAVATANIM', 'TAVA3B', 'TAVADOLULUK', '-', 'DEVREBALON']),
    L(N_('Şema ve cihaz'), ['SEMAURET', 'SEMAKILIT', 'POTANSIYEL', 'KLEMENS', 'KABLO', 'TELNUM', 'TELOZELLIK', '-', 'CIHAZLAR', 'CIHAZSEC', 'CAPRAZREF', 'CREFGIT', 'KONTAKATA', 'UCNUM', '-', 'YAPI', 'SAYFA', 'DTNUM', 'DTATA', 'DTDENETIM', '-', 'SEMAMAKROKAYDET', 'MAKROYERLES', 'MAKROKUTUPHANE']),
    L('PLC', ['PLCKART', 'PLCLISTE', 'PLCATA', 'PLCCIZ', 'PLCSAYFA', 'PLCGERIOKU', 'PLCALARM', 'PLCMIMIK', 'IOSAYIM', 'PLCDISA']),
    L(N_('Pano imalatı'), ['PANOYERLESIM', 'PANOGORUNUSLER', 'PANO3B', 'PANODENETIM', 'PANOISI', '-', 'SANALKABLO', 'TELLISTESI', 'DELIKDXF']), '-',
    L(N_('Aydınlatma'), [
      ['AYD', N_('Aydınlatma hesabı')], 'ODA', L(N_('Oda'), ['ODAACIKLIK', 'ODAENGEL', 'ODAYUZEY', 'ODAUF']), 'ARMYERLES', 'ARMATURTIPI', '-',
      'FOTOMETRI', 'HESAPYUZEY', 'GOREVALANI', 'YUZEYHESAP', 'RADYOZITE', 'UGRNOKTA', 'UGRTABLO', 'BAKIMFAKTORU', '-',
      'SAHTERENK', 'IZOLUKS', 'LVK', 'L3DEKLE', 'GLDFBILGI', '-', L(N_('Acil aydınlatma'), ['ACILYERLES', 'KACISYOLU', 'ACILDENETIM', 'ACILTIP', 'ACILBELGE']), L(N_('Kumanda ve DALI'), ['SAHNE', 'SAHNEGRUP', 'DALIDENETIM']), L(N_('Dış alan'), ['DISALAN', 'ISIKKIRLILIGI', 'DISKURAL']), '-', 'LENI', 'AYDRAPOR', 'AYDKURAL',
    ]),
    L(N_('Güneş enerjisi (GES)'), ['GESARAZI', 'ARAZIOKU', 'ARAZIBOY', '-', 'GESYERLES', 'GESSIRA', 'GUNESKONUM', '-', 'STRING', 'GESDC', 'GESSLD', 'GESVERIM', 'GESBAGLANTI', '-', 'GESTOPRAK', 'GESTEST', 'GESRAPOR', '-', 'IKLIMVERISI', 'PVIMPORT']),
    L(N_('Topraklama ve yıldırım'), ['TOPRAKAG', 'TOPRAKYONTEM', '-', 'YK', 'YILDIRIMRISK']),
    L(N_('Tehlikeli bölgeler (ATEX)'), ['EXBOLGE', 'EXLISTE', 'EXISARET']), '-',
    L(N_('Ürün kataloğu'), ['KATALOG', 'KATALOGAL', 'KATALOGESITLE']), L(N_('Kural ve denetim'), ['KURALDENETIM', 'SEMADENETIM', 'MESAJLAR', 'KURALLAR', 'PRECHECK', 'CAPRAZKONTROL']),
  ] },
  { id: 'calc', label: N_('Hesap'), items: [
    ['GERILIMDUSUMU', N_('Gerilim düşümü ve kesit')], 'BOYUTLANDIR', '-',
    'KISADEVRE', 'YUKAKISI', 'DENGESIZAKIS', 'HARMONIK', 'HARMONIKAG', 'KAYIPRAPOR', '-',
    L(N_('Motor ve sürücü'), ['MOTORKALKIS', 'DINAMIKKALKIS', 'FLICKER', 'SURUCUYUK']),
    L(N_('Koruma ve seçicilik'), ['TCC', 'KORUMA', 'ARIZASIM', 'ARIZATARA', 'ARKPARLAMA']),
    L(N_('Bara, kablo ve trafo'), ['BARAKUVVET', 'BARAKANALI', 'YANGINKURAL', 'OGKABLO', 'TRAFOYASLANMA']), L(N_('DC ve akü'), ['DCKISADEVRE', 'AKUBOYUT']), 'REAKTIFCEZA', '-',
    L(N_('Keşif, maliyet ve hak ediş'), [['METRAJ', N_('Metraj ve keşif listesi')], 'MALIYET', 'FIYATAL', 'HAKEDIS', 'SARTNAME']),
    L(N_('Sonuç listeleri (CSV / XLSX)'), [
      ['BOYUTLANDIRCSV', N_('Kablo hesap cetveli (CSV)…')], ['TALEPCSV', N_('Yük özeti (CSV)…')], ['KISADEVRECSV', N_('Kısa devre listesi (CSV)…')], ['DCKISADEVRECSV', N_('DC kısa devre eğrisi (CSV)…')], ['YUKAKISICSV', N_('Yük akışı sonuçları (CSV)…')], ['ARIZATARACSV', N_('Arıza / seçicilik taraması (CSV)…')], ['DENGESIZAKISCSV', N_('Dengesiz akış sonuçları (CSV)…')], ['HARMONIKAGCSV', N_('Ağ harmonik akışı sonuçları (CSV)…')], ['MOTORKALKISCSV', N_('Motor kalkışı sonuçları (CSV)…')], ['DINAMIKKALKISCSV', N_('Dinamik motor kalkışı (CSV)…')], ['FLICKERCSV', N_('Flicker sonuçları (CSV)…')], ['SURUCUYUKCSV', N_('VFD yük listesi (CSV)…')], ['ARKCSV', N_('Ark parlaması sonuçları (CSV)…')], ['ARKETIKETPDF', N_('Ark parlaması etiketleri (PDF)…')], ['GESBAGLANTICSV', N_('GES bağlantı ön değerlendirmesi (CSV)…')], ['AGBELGE', N_('Ağ belge listeleri (CSV / ZIP)…')], ['MALIYETCSV', N_('Keşif / maliyet tablosu (CSV)…')], ['MALIYETXLSX', N_('Keşif / maliyet (formüllü XLSX)…')], ['MALIYETPDF', N_('Keşif / maliyet (PDF)…')], ['MALIYETWORD', N_('Keşif / maliyet (Word)…')], ['HAKEDISXLSX', N_('Hak ediş (formüllü XLSX)…')], ['HAKEDISPDF', N_('Hak ediş (PDF)…')], ['HAKEDISWORD', N_('Hak ediş (Word)…')],
    ]),
    L(N_('Raporlar'), [['RAPOR', N_('Elektrik hesap raporu (PDF)')], 'RAPORLAR', ['RAPORPDF', N_('Rapor kitabı (PDF, yer imli)')], ['RAPORXLSX', N_('Raporlar (XLSX)')], 'AYDRAPOR', 'GESRAPOR', 'KAYIPRAPOR', 'PROJEPAKET']),
  ] },
  { id: 'window', label: N_('Pencere'), items: [
    'MODULLER', { label: N_('Paletler'), dynamic: 'palettes' }, ['HIDEPALETTES', N_('Tüm paletleri gizle')], ['SHOWPALETTES', N_('Tüm paletleri göster')], 'PALETDUZENI', 'PALETSAYDAMLIK', '-',
    ['COMMANDLINE', N_('Komut satırı')], ['TEXTSCR', N_('Komut geçmişi penceresi')], '-',
    L(N_('Çizim sekmeleri'), [['NEXTDRAWING', N_('Sonraki çizim')], ['PREVDRAWING', N_('Önceki çizim')], '-', ['CLOSEALLOTHER', N_('Diğer çizimleri kapat')], ['CLOSEALL', N_('Tüm çizimleri kapat')], ['RESTORESESSION', N_('Son oturumdaki çizimleri aç')], '-', ['FILETAB', N_('Sekme çubuğunu göster')], ['FILETABCLOSE', N_('Sekme çubuğunu gizle')]]),
    { label: N_('Çalışma alanları'), dynamic: 'workspaces' }, ['WSSAVE', N_('Geçerli düzeni farklı kaydet…')], 'WSSETTINGS', 'WSRESET',
  ] },
  { id: 'help', label: N_('Yardım'), items: [
    ['HELP', N_('Yardım')], ['HELPSEARCH', N_('Yardımda ara…')], ['AUTOCADREHBERI', N_('AutoCAD\'den gelenler')], ['ORNEK', N_('Örnek çizimler')], 'ORNEKPROJE', ['TUR', N_('Hızlı tur')], '-', 'KISAYOL', ['CMDPALETTE', N_('Komut ara…')], '-',
    'GUNCELLEME', '-', 'HESAP', 'GIZLILIK', 'YASAL', 'CEREZ', '-', 'HAKKINDA',
  ] },
]);

// ---------------------------------------------------------------- şerit
// Panel öğesi: 'KOMUT' (etiketi kısa ad tablosundan ya da menüden), '!KOMUT' büyük düğme.
const P = (id, label, items) => ({ id, label, items });
export const RIBBON = Object.freeze([
  { id: 'home', label: N_('Giriş'), panels: [
    P('draw', N_('Çiz'), ['!LINE', '!PLINE', '!CIRCLE', '!ARC', 'RECTANG', 'ELLIPSE', 'HATCH', 'POLYGON', 'SPLINE', 'XLINE']),
    P('modify', N_('Değiştir'), ['MOVE', 'COPY', 'STRETCH', 'ROTATE', 'MIRROR', 'SCALE', 'TRIM', 'EXTEND', 'FILLET', 'ARRAYRECTDLG', 'OFFSET', 'EXPLODE', 'ERASE', 'CHAMFER', 'JOIN', 'BREAK', 'LENGTHEN', 'ARRAYPOLAR']),
    P('annot', N_('Açıklama'), ['!MTEXT', '!DIM', 'DIMLINEAR', 'MLEADER', 'TABLE']),
    P('layers', N_('Katmanlar'), ['!LAYER', 'LAYISO', 'LAYUNISO', 'LAYMCUR', 'LAYOFF', 'LAYFRZ', 'LAYLCK', 'LAYMCH', 'LAYERSTATE', 'LAYWALK', 'LAYERP']),
    P('block', N_('Blok'), ['!INSERTDLG', 'BLOCKDLG', 'BEDIT', 'EATTEDIT']),
    P('props', N_('Özellikler'), ['!MATCHPROP', 'PROPERTIES', 'QPROPS', 'DRAWORDER', 'COLOR', 'LINETYPE', 'LWEIGHT', 'SETBYLAYER', 'LIST']),
    P('groups', N_('Grup'), ['GROUP', 'UNGROUP', 'GRUPLAR']),
    P('util', N_('Yardımcılar'), ['!MEASUREGEOM', 'QSELECT', 'SELECTSIMILAR', 'FIND', 'DIST', 'AREA', 'QUICKCALC']),
    P('clip', N_('Kopyala ve yapıştır'), ['!PASTECLIP', 'COPYCLIP', 'CUTCLIP', 'COPYBASE']),
  ] },
  { id: 'insert', label: N_('Ekle'), panels: [
    P('block', N_('Blok'), ['!INSERTDLG', '!SEMBOLLER', 'ADCENTER', 'BLOCKDLG', 'BEDIT', 'WBLOCK']), P('attr', N_('Öznitelik'), ['ATTDEF', 'EATTEDIT', 'BATTMAN']),
    P('ref', N_('Referans'), ['!XREF', 'XATTACH', 'XCLIP', 'IMAGEATTACH', 'PDFATTACH']), P('import', N_('İçe aktar'), ['!PDFICEAKTAR', 'IFCAL', 'COORDIN', 'XLSXAL', 'VCADIN']), P('data', N_('Veri'), ['FIELD', 'UPDATEFIELD', 'VERITABLO', 'DWGPROPS']),
  ] },
  { id: 'annotate', label: N_('Açıklama'), panels: [
    P('text', N_('Yazı'), ['!MTEXT', 'DTEXT', 'FIND', 'STYLE', 'TCASE', 'TXT2MTXT', 'JUSTIFYTEXT', 'SCALETEXT', 'TEXTMASK']), P('dim', N_('Ölçü'), ['!DIM', 'DIMLINEAR', 'DIMALIGNED', 'DIMANGULAR', 'DIMRADIUS', 'DIMDIAMETER', 'DIMARC', 'DIMORDINATE', 'QDIM', 'DIMCONTINUE', 'DIMBASELINE', 'DIMJOGGED', 'DIMSPACE', 'DIMBREAK', 'DIMCENTER', 'DIMINSPECT', 'DIMJOGLINE', 'DIMEDIT', 'DIMTEDIT', 'DIMSTYLE']),
    P('leader', N_('Kılavuz'), ['!MLEADER', 'MLEADERALIGN', 'MLEADERCOLLECT', 'MLEADERSTYLE']), P('table', N_('Tablo'), ['!TABLE', 'TABLEDIT', 'TABLESTYLE', 'TABLEEXPORT', 'COUNTTABLE']), P('markup', N_('İşaretleme'), ['REVCLOUD', 'WIPEOUT', 'DEVREBALON']), P('scale', N_('Ek açıklama ölçeği'), ['CANNOSCALE', 'SCALELISTEDIT']),
  ] },
  { id: 'param', label: N_('Parametrik'), panels: [
    P('geom', N_('Geometrik'), ['!AUTOCONSTRAIN', 'GCO', 'GPA', 'GPE', 'GH', 'GV', 'GCTANGENT', 'GE', 'GCSYMMETRIC', 'GCON', 'GF', 'GCCOLLINEAR', 'CSHOW']),
    P('dim', N_('Boyutsal'), ['DCLEN', 'DCALIGNED', 'DCRAD', 'DCDIAMETER', 'DCANGULAR']), P('manage', N_('Yönet'), ['!PARAMETERS', 'DELCON', 'KISITDURUM']),
  ] },
  { id: 'view', label: N_('Görünüm'), panels: [
    P('nav', N_('Gezinme'), ['!ZE', 'ZOOM', 'PAN', 'ZOOMIN', 'ZOOMOUT', 'REGEN']), P('3d', N_('3B görünüm'), ['!3DORBIT', 'VPOINT', 'NAVVCUBE', 'VSCURRENT', 'KESITDUZLEM', 'FLATSHOT', 'RSAHNE']),
    P('vp', N_('Pafta'), ['LAYOUTNEW', 'MVIEW', 'VPSCALE', 'ANTET']), P('pal', N_('Paletler'), ['!MODULLER', 'PROPERTIES', 'LAYER', 'PALETLER', 'ADCENTER', 'XREF']), P('ui', N_('Arayüz'), ['CLEANSCREENON', 'MENUCUBUGU', 'TOOLBAR', 'WSSETTINGS', 'COMMANDLINE', 'TEXTSCR']),
  ] },
  { id: 'manage', label: N_('Yönet'), panels: [
    P('macro', N_('Makro ve LISP'), ['!ACTRECORD', 'ACTPLAY', 'ACTMANAGER', 'APPLOAD', 'SCRIPT', 'PLUGINS']), P('std', N_('CAD standartları'), ['STANDARDS', 'CHECKSTANDARDS', 'LAYTRANS']), P('clean', N_('Temizle'), ['PURGEDLG', 'OVERKILL', 'AUDIT', 'HIJYEN']),
    P('review', N_('Karşılaştır'), ['!COMPARE', 'REVETKI', 'GECMIS', 'SURUM', 'PRECHECK', 'CAPRAZKONTROL']), P('custom', N_('Özelleştir'), ['OPTIONS', 'KISAYOL', 'DSETTINGS']),
  ] },
  { id: 'output', label: N_('Çıktı'), panels: [
    P('plot', N_('Çizdir'), ['!PLOT', '!PUBLISH', 'PREVIEW', 'PAGESETUP', 'STYLESMANAGER']), P('export', N_('Dışa aktar'), ['SAVEAS', 'VCADOUT', 'DWGOUT', 'PNGOUT', 'SVGOUT', '3DEXPORT', 'IFCVER', 'PROJEPAKET']),
  ] },
  { id: 'elec', label: N_('Elektrik'), panels: [
    P('sld', N_('Tek hat ve pano'), ['!PANO', '!BOYUTLANDIR', 'TALEP', 'AGTASARIM', 'AGMODELI', 'ISLETMEMODU', 'ETKI', 'NETDENETIM']), P('inst', N_('Tesisat'), ['!DEVRE', 'SEMBOLLER', 'AUTODEVRE', 'TESISATDENETIM', 'TAVA3B', 'TAVADOLULUK']),
    P('schem', N_('Şema ve cihaz'), ['!SEMAURET', 'KLEMENS', 'KABLO', 'TELNUM', 'CIHAZLAR', 'CAPRAZREF', 'DTNUM', 'YAPI', 'SEMADENETIM', 'MAKROKUTUPHANE']), P('plc', 'PLC', ['!PLCKART', 'PLCATA', 'PLCLISTE', 'PLCSAYFA']),
    P('cab', N_('Pano imalatı'), ['!PANOYERLESIM', 'PANOGORUNUSLER', 'PANO3B', 'PANODENETIM', 'PANOISI', 'SANALKABLO', 'TELLISTESI', 'DELIKDXF']), P('cat', N_('Ürün kataloğu'), ['!KATALOG', 'KATALOGESITLE', 'KURALDENETIM']),
  ] },
  { id: 'calc', label: N_('Hesap'), panels: [
    P('net', N_('Ağ hesapları'), ['!GERILIMDUSUMU', '!KISADEVRE', '!YUKAKISI', 'DENGESIZAKIS', 'HARMONIK', 'HARMONIKAG', 'KAYIPRAPOR', 'REAKTIFCEZA']), P('motor', N_('Motor ve sürücü'), ['MOTORKALKIS', 'DINAMIKKALKIS', 'FLICKER', 'SURUCUYUK']),
    P('prot', N_('Koruma'), ['!TCC', 'KORUMA', 'ARIZASIM', 'ARIZATARA', 'ARKPARLAMA']), P('bus', N_('Bara, kablo ve trafo'), ['BARAKUVVET', 'BARAKANALI', 'YANGINKURAL', 'OGKABLO', 'TRAFOYASLANMA']), P('dc', N_('DC ve akü'), ['DCKISADEVRE', 'AKUBOYUT']),
    P('earth', N_('Topraklama ve yıldırım'), ['!TOPRAKAG', 'TOPRAKYONTEM', 'YK', 'YILDIRIMRISK']), P('ex', 'ATEX', ['EXBOLGE', 'EXLISTE', 'EXISARET']), P('cost', N_('Keşif ve rapor'), ['!METRAJ', '!RAPOR', 'MALIYET', 'HAKEDIS', 'SARTNAME', 'RAPORLAR']),
  ] },
  { id: 'light', label: N_('Aydınlatma'), panels: [
    P('design', N_('Tasarım'), ['!AYD', '!ODA', 'ARMYERLES', 'ARMATURTIPI', 'ODAACIKLIK', 'ODAENGEL']), P('calc', N_('Hesap'), ['!FOTOMETRI', 'HESAPYUZEY', 'GOREVALANI', 'YUZEYHESAP', 'RADYOZITE', 'UGRNOKTA', 'UGRTABLO', 'BAKIMFAKTORU']), P('viz', N_('Gösterim'), ['SAHTERENK', 'IZOLUKS', 'LVK', 'FOTOKATI']),
    P('emerg', N_('Acil aydınlatma'), ['ACILYERLES', 'KACISYOLU', 'ACILDENETIM', 'ACILBELGE']), P('ctrl', N_('Kumanda ve DALI'), ['SAHNE', 'SAHNEGRUP', 'DALIDENETIM']), P('out', N_('Dış alan'), ['DISALAN', 'ISIKKIRLILIGI']), P('rep', N_('Enerji ve rapor'), ['!AYDRAPOR', 'LENI']),
  ] },
  { id: 'pv', label: N_('GES'), panels: [
    P('layout', N_('Yerleşim'), ['!GESYERLES', 'GESARAZI', 'GESSIRA', 'GUNESKONUM']), P('elec', N_('Elektrik'), ['!STRING', 'GESDC', 'GESSLD', 'GESBAGLANTI', 'GESTOPRAK']), P('yield', N_('Verim'), ['!GESVERIM', 'IKLIMVERISI', 'PVIMPORT']), P('doc', N_('Belge'), ['GESRAPOR', 'GESTEST']),
  ] },
]);

/**
 * Bağlamsal sekmeler: seçimdeki bütün nesneler types içindeyse (ve test geçerse) ya da when durumu sağlanıyorsa görünür.
 * fields: Özellikler paletinin alan anahtarları (src/props/registry.js) — değer aynı yolla (applyField) yazılır:
 * tek geri alma adımı, kilitli katman korunur.
 */
export const CONTEXT = Object.freeze([
  { id: 'ctx-hatch', label: N_('Tarama düzenleyici'), types: ['HATCH'], fields: [['pattern', N_('Desen'), ['pname', 'pangle', 'pscale']], ['props', N_('Özellikler'), ['color', 'layer', 'transp']], ['opt', N_('Seçenekler'), ['island', 'assoc']]], panels: [P('edit', N_('Düzenle'), ['!HATCHEDIT', 'HPPALETTE', 'MATCHPROP', 'EXPLODE'])] },
  { id: 'ctx-text', label: N_('Yazı düzenleyici'), types: ['TEXT', 'MTEXT'], fields: [['style', N_('Stil'), ['tstyle', 'height', 'justify']], ['format', N_('Biçimlendirme'), ['rotation', 'widthFactor', 'color']]], panels: [P('edit', N_('Düzenle'), ['!TEXTEDIT', 'FIND', 'FIELD', 'STYLE', 'TCASE', 'JUSTIFYTEXT', 'TXT2MTXT', 'MATCHPROP'])] },
  { id: 'ctx-dim', label: N_('Ölçü düzenleyici'), types: ['DIMENSION'], fields: [['text', N_('Yazı'), ['dimtxt', 'dimtext', 'dimdec']], ['style', N_('Stil'), ['dimasz', 'dimpost', 'dimlfac']]], panels: [P('edit', N_('Düzenle'), ['!DIMSTYLE', 'DIMOVERRIDE', 'DIMREASSOCIATE', 'DIMDISASSOCIATE', 'MATCHPROP'])] },
  { id: 'ctx-leader', label: N_('Kılavuz düzenleyici'), types: ['MULTILEADER'], fields: [['props', N_('Özellikler'), ['color', 'layer', 'ltype']]], panels: [P('edit', N_('Düzenle'), ['!MLEADEREDIT', 'MLEADERALIGN', 'MLEADERCOLLECT', 'MLEADERSTYLE'])] },
  { id: 'ctx-array', label: N_('Dizi düzenleyici'), types: ['INSERT'], test: 'array', fields: [['props', N_('Özellikler'), ['layer', 'color', 'rotation']]], panels: [P('edit', N_('Düzenle'), ['!ARRAYEDIT', 'EXPLODE', 'MATCHPROP'])] },
  { id: 'ctx-xref', label: N_('Dış referans'), types: ['INSERT'], test: 'xref', fields: [['scale', N_('Ölçek'), ['xScale', 'yScale', 'rotation']]], panels: [P('edit', N_('Düzenle'), ['!XREF', 'XOPEN', 'XCLIP', 'LAYER'])] },
  { id: 'ctx-table', label: N_('Tablo düzenleyici'), types: ['INSERT', 'ACAD_TABLE'], test: 'table', fields: [['props', N_('Özellikler'), ['layer', 'color', 'lweight']]], panels: [P('edit', N_('Düzenle'), ['!TABLEDIT', 'TABLESTYLE', 'TABLEEXPORT', 'EXPLODE', 'UPDATEFIELD', 'MATCHPROP'])] },
  { id: 'ctx-block', label: N_('Blok'), types: ['INSERT'], fields: [['scale', N_('Ölçek'), ['xScale', 'yScale', 'rotation']]], panels: [P('edit', N_('Düzenle'), ['!BEDIT', '!EATTEDIT', 'EXPLODE', 'WBLOCK', 'COUNT', 'SELECTSIMILAR']), P('elec', N_('Elektrik'), ['DEVRE', 'KATALOG', 'DTATA'])] },
  { id: 'ctx-image', label: N_('Resim'), types: ['IMAGE'], fields: [['adjust', N_('Ayarla'), ['iopacity', 'iframe', 'layer']]], panels: [P('edit', N_('Düzenle'), ['IMAGECLIP', 'IMAGEADJUST', 'ALTLIKOLCEK', 'RESIMCIZGI', 'DRAWORDER', 'XREF', 'MATCHPROP'])] },
  { id: 'ctx-pdf', label: N_('PDF altlığı'), types: ['PDFUNDERLAY'], fields: [['adjust', N_('Ayarla'), ['ucontrast', 'ufade', 'layer']]], panels: [P('edit', N_('Düzenle'), ['PDFCLIP', 'PDFADJUST', 'PDFLAYERS', 'ALTLIKOLCEK', 'PDFALTLIKAL', 'DRAWORDER', 'XREF', 'MATCHPROP'])] },
  { id: 'ctx-pline', label: N_('Polyline'), types: ['LWPOLYLINE', 'POLYLINE'], fields: [['props', N_('Özellikler'), ['width', 'closed', 'ltgen']]], panels: [P('edit', N_('Düzenle'), ['!PEDIT', 'JOIN', 'REVERSE', 'OFFSET', 'FILLET', 'EXPLODE'])] },
  { id: 'ctx-bedit', label: N_('Blok düzenleyici'), when: 'bedit', panels: [P('close', N_('Bitir'), ['!BSAVE', '!BCLOSE']), P('attr', N_('Öznitelik'), ['ATTDEF', 'BATTMAN']), P('param', N_('Parametrik'), ['AUTOCONSTRAIN', 'GCO', 'DCLEN', 'PARAMETERS', 'DYNBLOCK'])] },
  { id: 'ctx-layout', label: N_('Görünüm penceresi'), when: 'layout', panels: [P('vp', N_('Görünüm penceresi'), ['!MVIEW', '!VPSCALE', 'VPCLIP', 'VPROTATE', 'MVSETUP', 'VPMAX']), P('space', N_('Model / kâğıt alanı'), ['!MSPACE', 'PSPACE', 'CHSPACE', 'VPLAYER']), P('page', N_('Sayfa'), ['PAGESETUP', 'ANTET', 'PREVIEW', 'PLOT', 'PUBLISH', 'LAYOUTNEW'])] },
]);

/** Şerit düğmelerinin kısa adları (menü etiketi uzun olanlar). Uzun etiket ipucunda gösterilir. */
export const SHORT_LABELS = Object.freeze({
  BOYUTLANDIR: N_('Boyutlandır'), TALEP: N_('Talep gücü'), AGTASARIM: N_('Ağ sihirbazı'), AGMODELI: N_('Ağ modeli'), ISLETMEMODU: N_('İşletme modları'), ETKI: N_('Etki analizi'), NETDENETIM: N_('Bağlantı denetimi'), PANO: N_('Pano / tek hat'),
  DEVRE: N_('Linye'), SEMBOLLER: N_('Semboller'), ADCENTER: N_('Tasarım Merkezi'), AUTODEVRE: N_('Otomatik devre'), TESISATDENETIM: N_('Tesisat denetimi'), TAVA3B: N_('Tava güzergâhı'), TAVADOLULUK: N_('Tava doluluğu'), SEMAURET: N_('Şema üret'), KLEMENS: N_('Klemens'), KABLO: N_('Kablo'), TELNUM: N_('Tel numarala'),
  CIHAZLAR: N_('Cihazlar'), CAPRAZREF: N_('Çapraz referans'), DTNUM: N_('Etiketle'), DTATA: N_('Etiket ata'), YAPI: N_('Proje yapısı'), SEMADENETIM: N_('Şema denetimi'), MAKROKUTUPHANE: N_('Şema makroları'), PLCKART: N_('PLC kartları'), PLCATA: N_('Kanala ata'), PLCLISTE: N_('Atama listesi'), PLCSAYFA: N_('Kart sayfaları'),
  PANOYERLESIM: N_('Pano yerleşimi'), PANOGORUNUSLER: N_('Pano görünüşleri'), PANO3B: N_('Pano 3B'), PANODENETIM: N_('Pano denetimi'), PANOISI: N_('Isıl hesap'), SANALKABLO: N_('Sanal kablolama'), TELLISTESI: N_('Tel listesi'), DELIKDXF: N_('NC delik'), KATALOG: N_('Katalog'), KATALOGESITLE: N_('Projeye uygula'), KURALDENETIM: N_('Kural denetimi'),
  GERILIMDUSUMU: N_('Gerilim düşümü'), KISADEVRE: N_('Kısa devre'), YUKAKISI: N_('Yük akışı'), DENGESIZAKIS: N_('Dengesiz akış'), HARMONIK: N_('Harmonik'), HARMONIKAG: N_('Harmonik ağ'), KAYIPRAPOR: N_('Kayıplar'), REAKTIFCEZA: N_('Reaktif ceza'), MOTORKALKIS: N_('Motor kalkışı'), DINAMIKKALKIS: N_('Dinamik kalkış'), FLICKER: N_('Kırpışma'), SURUCUYUK: N_('VFD yükleri'),
  TCC: N_('Seçicilik (TCC)'), KORUMA: N_('OG/AG koruma'), ARIZASIM: N_('Arıza simülasyonu'), ARIZATARA: N_('Arıza taraması'), ARKPARLAMA: N_('Ark parlaması'), BARAKUVVET: N_('Bara kuvvetleri'), BARAKANALI: N_('Bara kanalı'), YANGINKURAL: N_('Yangın dayanımı'), OGKABLO: N_('OG kablo'), TRAFOYASLANMA: N_('Trafo yaşlanma'), DCKISADEVRE: N_('DC kısa devre'), AKUBOYUT: N_('Akü boyutu'),
  TOPRAKAG: N_('Topraklama ağı'), TOPRAKYONTEM: N_('Topraklama yöntemi'), YK: N_('Yıldırımdan korunma'), YILDIRIMRISK: N_('Yıldırım riski'), EXBOLGE: N_('Ex bölgeleri'), EXLISTE: N_('Ex ekipman'), EXISARET: N_('Ex işareti'), METRAJ: N_('Metraj'), RAPOR: N_('Hesap raporu'), MALIYET: N_('Maliyet'), HAKEDIS: N_('Hak ediş'), SARTNAME: N_('Şartname'), RAPORLAR: N_('Raporlar'),
  AYD: N_('Aydınlatma'), ODA: N_('Oda modeli'), ARMYERLES: N_('Otomatik yerleşim'), ARMATURTIPI: N_('Armatür tipi'), ODAACIKLIK: N_('Açıklık'), ODAENGEL: N_('Engel'), FOTOMETRI: N_('Fotometrik hesap'), HESAPYUZEY: N_('Hesap yüzeyi'), GOREVALANI: N_('Görev alanı'), YUZEYHESAP: N_('Yüzeyleri hesapla'), RADYOZITE: N_('Radyozite'), UGRNOKTA: N_('UGR noktası'), UGRTABLO: N_('UGR tablosu'), BAKIMFAKTORU: N_('Bakım faktörü'),
  SAHTERENK: N_('Sahte renk'), IZOLUKS: N_('İzoluks'), LVK: N_('Işık dağılımı'), FOTOKATI: N_('Fotometrik katı'), ACILYERLES: N_('Acil yerleşim'), KACISYOLU: N_('Kaçış yolu'), ACILDENETIM: N_('Acil denetim'), ACILBELGE: N_('Acil belgeleri'), SAHNE: N_('Sahneler'), SAHNEGRUP: N_('Kontrol grubu'), DALIDENETIM: N_('DALI denetimi'), DISALAN: N_('Dış alan'), ISIKKIRLILIGI: N_('Işık kirliliği'), AYDRAPOR: N_('Aydınlatma raporu'), LENI: 'LENI / LPD',
  GESARAZI: N_('Arazi yüzeyi'), GESYERLES: N_('GES yerleşimi'), GESSIRA: N_('Sıra aralığı'), GUNESKONUM: N_('Güneş konumu'), STRING: 'String', GESDC: N_('DC kablo ve SPD'), GESSLD: N_('FV tek hat'), GESBAGLANTI: N_('Şebeke bağlantısı'), GESTOPRAK: N_('FV topraklama'), GESVERIM: N_('Yıllık verim'), IKLIMVERISI: N_('İklim verisi'), PVIMPORT: 'PAN / OND', GESRAPOR: N_('GES dosyası'), GESTEST: N_('Devreye alma'),
  MEASUREGEOM: N_('Ölç'), DIM: N_('Akıllı ölçü'), QDIM: N_('Hızlı ölçü'), DIMCONTINUE: N_('Zincir'), DIMBASELINE: N_('Taban çizgili'), MLEADER: N_('Kılavuz'), MLEADERALIGN: N_('Hizala'), MLEADERCOLLECT: N_('Topla'), MLEADERSTYLE: N_('Kılavuz stili'), LAYISO: N_('Yalıt'), LAYUNISO: N_('Yalıtımı kaldır'), LAYMCUR: N_('Geçerli yap'), LAYWALK: N_('Gezgin'), LAYOFF: N_('Kapat'), LAYFRZ: N_('Dondur'), LAYLCK: N_('Kilitle'), LAYERSTATE: N_('Durumlar'),
  INSERTDLG: N_('Blok ekle'), BLOCKDLG: N_('Blok oluştur'), EATTEDIT: N_('Öznitelikler'), BATTMAN: N_('Yönetici'), ATTDEF: N_('Tanımla'), WBLOCK: N_('Dosyaya yaz'), XREF: N_('Dış referanslar'), XATTACH: N_('Bağla'), XCLIP: N_('Sınırla kırp'), IMAGECLIP: N_('Sınırla kırp'), IMAGEADJUST: N_('Ayarla'), IMAGEATTACH: N_('Resim'), PDFATTACH: 'PDF', PDFCLIP: N_('Sınırla kırp'), PDFADJUST: N_('Ayarla'), PDFLAYERS: N_('Katmanlar'), ALTLIKOLCEK: N_('Ölçekle'), PDFALTLIKAL: N_('Çizgiye çevir'), RESIMCIZGI: N_('Çizgi çıkar'), PDFICEAKTAR: N_('PDF içe aktar'), IFCAL: 'IFC', COORDIN: N_('Koordinat'), XLSXAL: N_('Tablo (XLSX)'), VCADIN: '.vcad',
  FIELD: N_('Alan (metin)'), UPDATEFIELD: N_('Alanları güncelle'), VERITABLO: N_('Veri tablosu'), DWGPROPS: N_('Çizim özellikleri'), COUNTTABLE: N_('Sayım tablosu'), TABLEDIT: N_('Düzenle'), TABLESTYLE: N_('Stiller'), TABLEEXPORT: N_('CSV aktar'), COUNT: N_('Sayım'), CANNOSCALE: N_('Ölçek'), SCALELISTEDIT: N_('Ölçek listesi'), HPPALETTE: N_('Desenler'), TEXTEDIT: N_('Düzenle'), HATCHEDIT: N_('Düzenle'), HATCH: N_('Tarama'),
  VPOINT: N_('Görünüşler'), MTEXT: N_('Yazı'), DTEXT: N_('Tek satır'), STYLE: N_('Yazı stilleri'), FIND: N_('Bul ve değiştir'), DEVREBALON: N_('Devre balonu'), WIPEOUT: N_('Maske'), ARRAYRECTDLG: N_('Dizi'), MODULLER: N_('Modüller'), NAVVCUBE: N_('Görünüm küpü'), VSCURRENT: N_('Görsel stil'), KESITDUZLEM: N_('Kesit'), FLATSHOT: N_('Düz görünüş'), RSAHNE: N_('Render'), WSSETTINGS: N_('Çalışma alanı'), TEXTSCR: N_('Geçmiş'),
  SPELL: N_('Yazım denetimi'), TCASE: N_('Harf düzeni'), TXT2MTXT: N_('Yazıları birleştir'), JUSTIFYTEXT: N_('Yaslama'), SCALETEXT: N_('Yazı ölçekle'), TEXTMASK: N_('Yazı maskesi'),
  ACTRECORD: N_('Kaydet'), ACTPLAY: N_('Oynat'), ACTMANAGER: N_('Makrolar'), APPLOAD: N_('LISP yükle'), SCRIPT: N_('Betik çalıştır'), PLUGINS: N_('Eklentiler'), STANDARDS: N_('Standartlar'), CHECKSTANDARDS: N_('Denetle'), LAYTRANS: N_('Katman çevir'), PURGEDLG: N_('Temizle'), OVERKILL: N_('Çiftleri sil'), AUDIT: N_('Denetle ve onar'), HIJYEN: N_('Proje temizliği'), COMPARE: N_('Karşılaştır'), REVETKI: N_('Revizyon etkisi'), GECMIS: N_('Geçmiş'), SURUM: N_('Sürüm kaydet'), PRECHECK: N_('Ön kontrol'), CAPRAZKONTROL: N_('Çapraz kontrol'),
  KISAYOL: N_('Kısayollar'), DSETTINGS: N_('Çizim ayarları'), OPTIONS: N_('Seçenekler'), PLOT: N_('Yazdır'), PUBLISH: N_('Yayınla'), PREVIEW: N_('Önizleme'), PAGESETUP: N_('Sayfa ayarı'), STYLESMANAGER: N_('Çizim stilleri'), VCADOUT: '.vcad', DWGOUT: 'DWG', PNGOUT: 'PNG', SVGOUT: 'SVG', '3DEXPORT': N_('3B model'), IFCVER: 'IFC', PROJEPAKET: N_('Proje paketi'),
  PARAMETERS: N_('Parametreler'), KISITDURUM: N_('Durum'), CSHOW: N_('Simgeler'), AUTOCONSTRAIN: N_('Otomatik'), DCLEN: N_('Uzunluk'), DCALIGNED: N_('Hizalı'), DCRAD: N_('Yarıçap'), DCDIAMETER: N_('Çap'), DCANGULAR: N_('Açı'), GCO: N_('Çakışık'), GROUP: N_('Grupla'), UNGROUP: N_('Grubu çöz'), GRUPLAR: N_('Grup yöneticisi'), QPROPS: N_('Hızlı özellikler'), COPYBASE: N_('Bazla kopyala'), RAPORPDF: N_('Rapor kitabı'),
  BEDIT: N_('Blok düzenle'), DYNBLOCK: N_('Dinamik blok'), BSAVE: N_('Bloğu kaydet'), BCLOSE: N_('Düzenleyiciyi kapat'), DIMSTYLE: N_('Ölçü stili'), DIMOVERRIDE: N_('Geçersiz kıl'), DIMREASSOCIATE: N_('Geometriye bağla'), DIMDISASSOCIATE: N_('İlişkiyi kaldır'), ARRAYEDIT: N_('Diziyi düzenle'), MLEADEREDIT: N_('Kılavuz ekle'), TABLE: N_('Tablo'), ARC: N_('Yay'), SAVEAS: N_('Farklı kaydet'), DRAWORDER: N_('Çizim sırası'), QSELECT: N_('Hızlı seçim'), PALETLER: N_('Araç paletleri'), VPSCALE: N_('Pencere ölçeği'),
});

/** Kısa yardım (zengin ipucu). Olmayanlarda menünün uzun etiketi gösterilir. */
export const HELP = Object.freeze({
  LINE: N_('Ardışık doğru parçaları çizer. K: kapat, G: son noktayı geri al.'), PLINE: N_('Tek nesne olan doğru ve yay zinciri çizer.'), CIRCLE: N_('Merkez ve yarıçapla daire çizer.'), ARC: N_('Üç noktadan geçen yay çizer.'), RECTANG: N_('İki köşeden dikdörtgen çizer.'), ELLIPSE: N_('Eksen uçlarından elips çizer.'), POLYGON: N_('Kenar sayısı verilen düzgün çokgen çizer.'), SPLINE: N_('Noktalardan geçen yumuşak eğri çizer.'), XLINE: N_('İki yöne sonsuz uzanan yardımcı doğru çizer.'), HATCH: N_('Kapalı bir alanı desen, düz dolgu ya da gradyanla doldurur.'), POINT: N_('Nokta nesnesi ekler.'),
  MOVE: N_('Seçilen nesneleri baz noktasından hedefe taşır.'), COPY: N_('Seçilen nesneleri istenen sayıda kopyalar.'), ROTATE: N_('Nesneleri baz noktası çevresinde döndürür.'), SCALE: N_('Nesneleri baz noktasına göre büyütür ya da küçültür.'), MIRROR: N_('Nesnelerin iki noktalı eksene göre aynasını alır.'), STRETCH: N_('Kesişen pencerenin içindeki uçları taşır, bağlı kenarlar uzar.'), OFFSET: N_('Verilen uzaklıkta paralel kopya çıkarır.'), TRIM: N_('Nesnenin kesişim dışında kalan parçasını keser. Shift: uzatır.'), EXTEND: N_('Nesneyi en yakın sınıra kadar uzatır. Shift: kırpar.'), FILLET: N_('İki nesneyi verilen yarıçaplı yayla birleştirir.'), CHAMFER: N_('İki doğruyu verilen uzaklıklarla pahlar.'), BREAK: N_('Nesneyi iki nokta arasında koparır.'), JOIN: N_('Uç uca nesneleri tek nesne yapar.'), LENGTHEN: N_('Çizgi ya da yayın boyunu değiştirir.'), ALIGN: N_('Nesneleri nokta çiftleriyle başka nesneye hizalar.'), EXPLODE: N_('Blok, polyline ya da ölçüyü parçalarına ayırır.'), ERASE: N_('Seçilen nesneleri siler.'), ARRAYRECTDLG: N_('Satır ve sütun düzeninde ilişkili kopyalar üretir.'),
  MTEXT: N_('Çok satırlı, biçimli yazı ekler.'), DTEXT: N_('Tek satırlık yazılar ekler.'), DIM: N_('Üzerine gelinen nesneye uygun ölçüyü seçer ve yerleştirir.'), MLEADER: N_('Oklu açıklama yazısı ekler.'), TABLE: N_('Satır ve sütunlu tablo yerleştirir.'), LAYER: N_('Katman panelini açar: aç/kapat, dondur, kilitle, renk.'), LAYISO: N_('Yalnız seçilen nesnelerin katmanlarını gösterir.'), LAYOFF: N_('Tıklanan nesnenin katmanını kapatır.'), INSERTDLG: N_('Çizimdeki blokları önizlemeyle yerleştirir.'), BLOCKDLG: N_('Seçilen nesnelerden blok tanımı oluşturur.'), MATCHPROP: N_('Kaynak nesnenin özelliklerini hedeflere aktarır.'), PROPERTIES: N_('Seçilen nesnelerin özelliklerini gösterir ve düzenler.'), QSELECT: N_('Tür ve özelliğe göre nesne seçer.'), MEASUREGEOM: N_('Uzaklık, yarıçap, açı ve alan ölçer.'), PLOT: N_('Çizimi yazdırır ya da ölçekli PDF üretir.'), XREF: N_('Dış çizimleri bağlar, yeniler ve yönetir.'),
  KEYTIPS: N_('Menü ve şeritte harfleri gösterir; harfe basınca o düğme çalışır. Masaüstünde Alt, tarayıcıda Alt+M.'),
  PANO: N_('Panoları, linyeleri ve tek hat şemasını düzenler.'), DEVRE: N_('Sembolleri linyeye bağlar ve hattı çizer.'), GERILIMDUSUMU: N_('Hat boyunca gerilim düşümünü ve kesiti hesaplar.'), KISADEVRE: N_('Ağdaki kısa devre akımlarını hesaplar.'), YUKAKISI: N_('Baralardaki gerilimi ve hatlardaki yükü hesaplar.'), AYD: N_('Oda için armatür sayısını hesaplar ve yerleştirir.'), TOPRAKAG: N_('Topraklama ağının dokunma ve adım gerilimini hesaplar.'), GESYERLES: N_('Çatı ya da araziye panel sıralarını yerleştirir.'), METRAJ: N_('Çizimdeki malzemeyi sayar ve keşif listesi çıkarır.'), RAPOR: N_('Hesapları tek PDF raporda toplar.'), MODULLER: N_('Bütün paletleri ve elektrik modüllerini gruplu gösterir.'), CMDPALETTE: N_('Bütün komutlarda arama yapar.'),
});

/** Yerleşik kısayollar. '{d}': masaüstünde Ctrl, tarayıcıda Alt (tarayıcı Ctrl+1…9'u sekmeler için kullanır). */
export const SHORTCUTS = Object.freeze({
  HELP: 'F1', OPEN: 'Ctrl+O', QSAVE: 'Ctrl+S', SAVEAS: 'Ctrl+Shift+S', PLOT: 'Ctrl+P', U: 'Ctrl+Z', REDO: 'Ctrl+Y', CUTCLIP: 'Ctrl+X', COPYCLIP: 'Ctrl+C', COPYBASE: 'Ctrl+Shift+C', PASTECLIP: 'Ctrl+V', PASTEBLOCK: 'Ctrl+Shift+V',
  AI_SELALL: 'Ctrl+A', FIND: 'Ctrl+F', ERASE: 'Del', PICKSTYLE: 'Ctrl+Shift+A', CLEANSCREENON: 'Ctrl+0', PROPERTIES: '{d}+1', ADCENTER: '{d}+2', PALETLER: '{d}+3', QUICKCALC: '{d}+8', COMMANDLINE: '{d}+9', HIDEPALETTES: 'Ctrl+Shift+H', TEXTSCR: 'F2', OSNAP: 'F3',
});

/**
 * MODULLER penceresindeki komut modülleri: paleti olmayan (pencere ya da araçla çalışan) elektrik işleri. Gruplar paletlerin
 * gruplarından sonra gelir; tıklama komutu çalıştırır.
 */
export const COMMAND_MODULES = Object.freeze([
  { id: 'sld', label: N_('Tek hat ve pano'), items: ['PANO', 'BOYUTLANDIR', 'TALEP', 'AGTASARIM', 'ISLETMEMODU', 'ETKI'] },
  { id: 'schem', label: N_('Şema, cihaz ve PLC'), items: ['SEMAURET', 'KLEMENS', 'KABLO', 'TELNUM', 'CAPRAZREF', 'PLCKART', 'PLCLISTE', 'MAKROKUTUPHANE'] },
  { id: 'cab', label: N_('Pano imalatı'), items: ['PANOYERLESIM', 'PANO3B', 'PANODENETIM', 'PANOISI', 'SANALKABLO', 'TELLISTESI', 'DELIKDXF'] },
  { id: 'light', label: N_('Aydınlatma'), items: ['AYD', 'ARMYERLES', 'FOTOMETRI', 'RADYOZITE', 'UGRTABLO', 'ACILYERLES', 'ACILDENETIM', 'DISALAN', 'LENI', 'AYDRAPOR'] },
  { id: 'pv', label: N_('Güneş enerjisi (GES)'), items: ['GESYERLES', 'STRING', 'GESDC', 'GESSLD', 'GESVERIM', 'GESRAPOR'] },
  { id: 'earth', label: N_('Topraklama ve yıldırım'), items: ['TOPRAKAG', 'TOPRAKYONTEM', 'YK', 'YILDIRIMRISK', 'GESTOPRAK'] },
  { id: 'prot', label: N_('Koruma, bara ve kablo'), items: ['TCC', 'KORUMA', 'ARIZASIM', 'BARAKUVVET', 'BARAKANALI', 'OGKABLO', 'DCKISADEVRE', 'AKUBOYUT'] },
  { id: 'rep', label: N_('Keşif ve rapor'), items: ['METRAJ', 'RAPOR', 'RAPORLAR', 'HAKEDIS', 'SARTNAME', 'KAYIPRAPOR', 'PROJEPAKET'] },
]);
