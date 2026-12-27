// Tıbbi mekân (IEC 60364-7-710) tanıma — saf mantık, DOM yok. Belge: docs/features/pano-tutarlilik.md
// Program 710 kurallarını (tıbbi IT sistemi, ek eş potansiyel kuşaklama, güvenlik beslemesi, KAK seçimi) denetlemez. Bu modül yalnız
// devrenin böyle bir mekâna ait olup olmadığını bulur; kural (panel-rows.js PNL.MED) bu devrelerde "uygun" yerine nedenini yazar.
// pn.med: '' açıklamadan · 'no' tıbbi mekân değil · '0' | '1' | '2' grup.
import { foldDesc } from './loadwords.js';

const E = '(?!\\p{L})'; // sözcük sonu
const START = [
  // Türkçe ("hasta" yalnız oda / yatak ile: İspanyolcada edattır; araç muayene istasyonu tıbbi değildir)
  `ameliyat|hastane|hasta (?:oda|yatag|basi)|yogun bakim|dogumhane|(?<!arac )muayene(?! (?:istasyon|kapa[gk]|baca|rogar|cukur|kanal))|poliklinik|tibbi|disci${E}|dis (?:unit(?:i|ler|leri)?${E}|hekim)|acil servis|anjiyo|diyaliz|(?<!(?:kamera|guvenlik) )goruntuleme (?:merkez|oda)|mr (?:oda|cihaz)`,
  `operating (?:room|theat)|operation theat|surg(?:ery|ical)|hospital(?!ity)|patient|pacient|pazient|pacjent|intensive care|icu${E}|x-?ray|mri${E}|ct scan|dialys|dialis|dializ|exam(?:ination)? room|dental|dentist|dentair|odontolog|stomatolog`,
  `medic(?!ine cab|ion|ao${E}|oes${E})|medik|medizin|medyczn|clini[cq]|klini[kc]|chirurg|cirug|cirurg|rontgen|rentgen|radiolog|radiograph|radiograf|angiogra|tomogra|endoscop|endoskop`,
  `op-?saal|operationssaal|krankenh|krankenz|intensivst|intensivpf|kreissaal|untersuchungsr|arztpraxis|zahnarzt`,
  `salles? d.(?:operation|examen)|bloc operatoire|hopita|reanimation|soins intensifs|irm${E}`,
  `quirofano|cuidados intensivos|uci${E}|uti${E}|rayos x|raios? x|raggi x|resonancia magn|ressonancia magn|risonanza magn|sala de part|sala parto|consultorio|ospedal|sala operatoria|terapia intensiva|ambulatorio|centro cirurgico`,
  `sala operacyjna|szpital|intensywnej terapii|gabinet lekarsk|porodow`,
  `операционн(?!\\p{L}+ систем)|больни|госпитал|пациент|палат(?!к)|реанимац|рентген|ангиограф|томограф|мрт${E}|диализ|эндоскоп|клиник|медицин|стоматолог|хирург|процедурн`,
  `غرف[ةه] (?:ال)?عمليات|(?:ال)?مستشف|(?:ال)?مريض|(?:ال)?مرضى|(?:ال)?عناي[ةه] (?:ال)?مركز|(?:ال)?اشع[ةه](?! (?:ال)?(?:شمس|تحت))|(?:ال)?عياد[ةه]|(?:ال)?طبي[ةه]?${E}|غسيل (?:ال)?كل|(?:ال)?اسنان|(?:ال)?جراح|(?:ال)?تنظير|رنين مغناطيس`,
].join('|');
const ANY = '手术|手術|医院|病院|病房|病室|重症|监护室|集中治療|放射科|x ?射线|x ?光|x ?線|造影|透析|内镜|内視鏡|诊所|诊室|门诊|診察|診療|クリニック|レントゲン|医疗|医療|医用|牙科|歯科|产房|分娩|磁共振'
  + '|수술|병원|병실|중환자|엑스레이|투석|내시경|진료|클리닉|의료|치과|분만|혈관조영|방사선';
const RX = new RegExp(`(?<!\\p{L})(?:${START})|${ANY}`, 'u');

/** Metin tıbbi mekân anlatıyor mu (13 arayüz dili) */
export const isMedicalText = (s) => RX.test(foldDesc(tooth(s)));
// Katlama "dış" (dışarı) ile "diş"i aynı yapar: "Klima dış ünite" diş üniti değildir. Ayrım katlamadan önce, Türkçe küçük harfle yapılır;
// "ünite" yalnız "diş" açıkça yazılmışsa diş ünitidir (ASCII "Klima dis unite" klimadır).
const tooth = (s) => String(s ?? '').normalize('NFC').toLocaleLowerCase('tr-TR').replace(/(?<!\p{L})dış(?!\p{L})/gu, 'haric').replace(/(?<!\p{L})diş ünite\p{L}*/gu, 'diş ünit');

export const MED_GROUPS = ['0', '1', '2'];
/** Satırın tıbbi mekân bilgisi: null (değil) ya da {group: '0' | '1' | '2' | null}; null grup: yalnız adından anlaşıldı */
export function medicalOf(pn, row) {
  const m = String(pn?.med ?? '');
  if (m === 'no' || row?.spare) return null;
  if (MED_GROUPS.includes(m)) return { group: m };
  return isMedicalText(pn?.name) || (!row?.virtual && isMedicalText(row?.desc)) ? { group: null } : null;
}
