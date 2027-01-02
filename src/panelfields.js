// Pano cetveli alanlarının okunur adları: karşılaştırma ve pano alma listesi (arayüz dili), revizyon ve rapor (belge dili). Saf mantık, DOM yok.
import { t, tOut, tc, tcOut, N_ } from './i18n.js';

/** Devre alanlarının okunur adları */
const FIELD_LABELS = {
  P: N_('Güç (kW)'), cos: 'cos φ', kind: N_('Tür'), eta: N_('Verim'), kst: 'Ist/In', L: N_('Boy (m)'), cable: N_('Kablo'), S: N_('Kesit (mm²)'),
  mat: N_('İletken'), n: N_('Paralel kablo'), Spe: N_('PE kesiti (mm²)'), SN: 'N (mm²)', i2t: 'I²t (A²s)', ecl: N_('Enerji sınıfı'), method: N_('Döşeme yöntemi'), Iz: 'Iz (A)', In: N_('Sigorta In (A)'), curve: N_('Eğri'), devKind: N_('Kompakt şalter (MCCB)'), Ii: 'Ii (A)',
  rcd: N_('KAK'), rcdIdn: N_('KAK IΔn (mA)'), rcdType: N_('KAK tipi'), loadType: N_('Yük türü'), rcd6dc: N_('6 mA DC algılama'), phase: N_('Faz'), desc: N_('Açıklama'), no: N_('No'),
  U: N_('Gerilim U (V)'), U1: N_('Faz gerilimi U₀ (V)'), ks: N_('Eşzamanlılık katsayısı'), feeder: N_('Besleme hattı'), busway: N_('Bara kanalı'), Ze: 'Ze (Ω)', Ik3: 'Ik3 (kA)', Icn: 'Icn (kA)',
<<<<<<< HEAD
  mainIn: N_('Ana şalter In (A)'), mainKind: N_('Ana şalter tipi'), mainRcd: N_('Giriş KAK (mA)'), mainEcl: N_('Ana şalter enerji sınıfı'), mainI2t: N_('Ana şalter I²t (A²s)'), parent: N_('Üst pano'), supply: N_('Besleme şekli'),
=======
  mainIn: N_('Ana şalter In (A)'), mainKind: N_('Ana şalter tipi'), mainRcd: N_('Giriş KAK (mA)'), mainCurve: N_('Ana şalter eğrisi'), mainRcdType: N_('Giriş KAK tipi'), parent: N_('Üst pano'), supply: N_('Besleme şekli'),
>>>>>>> 689be25f5fe4939f9147eb11e9273cee0f7d07b8
};
export const fieldLabelOut = (k) => (k === 'curve' ? tcOut('açma', 'Eğri') : FIELD_LABELS[k] ? tOut(FIELD_LABELS[k]) : String(k));
export const fieldLabel = (k) => (k === 'curve' ? tc('açma', 'Eğri') : FIELD_LABELS[k] ? t(FIELD_LABELS[k]) : String(k));
