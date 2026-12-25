// Arayüzde GÖSTERİLEN komut adı. Türkçe arayüzde menülerdeki ad aynen; öteki dillerde, Türkçe kısaltma taşıyan adların
// (3B, 2B, RAPOR…) yerine aynı komutun kayıtlı İngilizce takma adı yazılır. Yalnız gösterimdir: saklanan makro ve çalışan komut değişmez.
import { getLang, SOURCE_LANG } from './i18n.js';

/** Türkçe ad → aynı komutun İngilizce takma adı (tests/rc5-ingilizce-adlar.test.js ikisinin aynı komut olduğunu denetler) */
export const INTL_NAMES = Object.freeze({
  '3B': '3D', PANO3B: 'CABINET3D', TAVA3B: 'TRAY3D', KESIT2B: 'SECTION2D', KESITDUZLEM: 'SECTIONPLANE',
  RAPOR: 'REPORT', RAPORLAR: 'REPORTS', RAPORPDF: 'REPORTBOOK', RAPORXLSX: 'REPORTXLSX', AYDRAPOR: 'LIGHTREPORT', KAYIPRAPOR: 'LOSSREPORT', GESRAPOR: 'PVREPORT',
  DOSYARAPORU: 'FILEREPORT', ACISRAPOR: 'ACISREPORT',
  PANO: 'PANEL', METRAJ: 'BOQ', DEVRE: 'CIRCUIT', AYD: 'LUX', ANTET: 'TITLEBLOCK',
});
export const shownCommand = (c) => (getLang() !== SOURCE_LANG && Object.hasOwn(INTL_NAMES, c) ? INTL_NAMES[c] : c);
