// "AutoCAD'den gelenler" sayfasının içeriği. Komut adları tests/yardim-ornek.test.js ile kayıtlara karşı denetlenir.
// Uzun metin: docs/features/autocadden-gelenler.md
import { t } from '../i18n.js';

/** Aynı çalışanlar ve farklar: [başlık, [madde…]] */
export const acadNotes = () => [
  [t('Aynı çalışanlar'), [
    t('Komut adları ve kısaltmalar aynıdır (L, PL, TR, EX, O, MA…). Kendi acad.pgp dosyanızı ALIASEDIT penceresinden içe aktarabilirsiniz.'),
    t('Enter ya da Boşluk son komutu yineler. Soldan sağa pencere içeridekileri, sağdan sola pencere kesişenleri seçer.'),
    t('Koordinat girişi: x,y · @dx,dy · @uzunluk<açı. Yalnız sayı yazarsanız imleç yönünde o kadar ilerlenir.'),
    t('F3 yakalama, F7 ızgara, F8 ORTHO, F9 SNAP, F10 POLAR, F11 izleme, F12 dinamik giriş, F2 komut geçmişi.'),
    t('Pafta, görünüm penceresi (MV), XREF, CTB/STB, dinamik blok, alan (FIELD), kısıtlama ve AutoLISP desteklenir.'),
  ]],
  [t('Farklı olanlar'), [
    t('DWG açılır, ama kayıt varsayılan olarak DXF 2004 biçimindedir. DWG yazma (DWGOUT, DWGSAVEBACK) deneyseldir: teslimden önce dosyayı AutoCAD\'de denetleyin.'),
    t('Pano, hesap ve proje verisi yalnız .vcad dosyasında bütünüyle saklanır. Çalışma dosyanızı .vcad tutun, paylaşım için DXF ya da PDF verin.'),
    t('Tarayıcı sürümünde Ctrl+rakam tarayıcınındır: paletler için Alt+1, Alt+2, Alt+3 kullanın.'),
    t('Elektrik işleri çizimle bağlıdır: sembolü yerleştirin, devreye atayın, pano cetveli ve metraj çizimden okunur.'),
  ]],
];

/** AutoCAD komutu → VoltCAD'deki yol: [AutoCAD, [VoltCAD komutları], açıklama] */
export const acadCommands = () => [
  ['ISOLATEOBJECTS, HIDEOBJECTS', ['LAYISO', 'LAYOFF'], t('Nesne yerine katman düzeyinde ayırma ve gizleme')],
  ['ETRANSMIT', ['PROJEPAKET'], t('Çizim, PDF ve hesap raporlarını tek pakette toplar')],
  ['SHEETSET, BATCHPLOT', ['PUBLISH'], t('Birden çok paftayı ve çizimi tek PDF olarak yayınlar')],
  ['DATAEXTRACTION', ['METRAJ'], t('Blok, kablo ve malzeme listesi')],
  ['PRESSPULL', ['KATIEXTRUDE'], t('Kapalı sınırdan katı oluşturur')],
  ['MLINE', ['PLINE', 'OFFSET'], t('Çizgiyi çizip iki yana öteleyin')],
  ['LAYERP', ['U', 'LAYERSTATE'], t('Geri al ya da kayıtlı katman durumu')],
  ['REFEDIT', ['BEDIT'], t('Blok tanımını blok düzenleyicide değiştirir')],
  ['OOPS', ['U'], t('Silinen nesneleri geri getirir')],
  ['SAVEAS (DWG)', ['DWGOUT', 'DWGSAVEBACK'], t('Deneysel DWG yazma')],
];
/** Karşılığı olmayanlar */
export const ACAD_MISSING = Object.freeze([
  'TOLERANCE', 'DATALINK', 'VPCLIP', 'RENDER', 'SOLIDEDIT', 'ADDSELECTED', 'SPLINEDIT', 'SPELL', 'RENAME', 'VIEW', 'VPORTS', 'TABLESTYLE', 'DIMBREAK', 'DIMSPACE', 'DIMEDIT',
  'CHSPACE', 'NCOPY', 'COPYTOLAYER', 'TCOUNT', 'HYPERLINK', 'SKETCH', '3DPOLY', 'MIRROR3D', 'ROTATE3D', 'BOX', 'CYLINDER', 'SPHERE', 'LOFT', 'SLICE', 'HELIX']);

/** Sayfada gösterilecekler, çalışan kayıtlara göre: artık aynı adla var olan komut "adı farklı" ya da "yok" listesinde kalmaz */
export function acadPage(known, rows = acadCommands(), missing = ACAD_MISSING) {
  const absent = (c) => c.includes('(') || !known(c); // "SAVEAS (DWG)" gibi koşullu satırlar kalır
  return {
    rows: rows.map(([a, v, d]) => [a.split(', ').filter(absent).join(', '), v.filter(known), d]).filter(([a, v]) => a && v.length),
    missing: missing.filter(absent),
  };
}
