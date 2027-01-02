// Tehlikeli bölge sınıflandırması (ATEX) ve Ex ekipman uygunluğu — saf mantık, DOM yok (Dalga 3B, atex).
// Geometri (bölge çokgenleri, nokta-bölge ilişkisi, çizim denetimi): src/atex-zones.js · Kurallar: src/rules/atex.js
// Arayüz: src/ext/atex.js (EXBOLGE, EXLISTE, EXISARET) · Belge: docs/features/atex.md
//
// İlke (Dalga 3 planı §4-4): bölge türü ve yayılım mesafesi PROJE GİRDİSİDİR. IEC 60079-10-1 / -10-2 hesap yöntemi gömülmez;
// isteğe bağlı "basitleştirilmiş serbest jet tahmini" (estimateJetExtent) her zaman dogrulanmali = true etiketlidir.
// VoltCAD yalnız bölge içindeki ekipmanın uygunluğunu denetler:
//   EPL ≥ gerekli EPL      IEC 60079-14 Md. 5.3–5.4 (bölge → EPL), 1999/92/AT Ek II-B (bölge → kategori)
//   grup uyumu             IEC 60079-14 Md. 5.5 (IIC ⊇ IIB ⊇ IIA; IIIC ⊇ IIIB ⊇ IIIA; alt bölümsüz "II" tüm gazlar — d / i hariç)
//   sıcaklık               IEC 60079-14 Md. 5.6 (gaz: Tmax < tutuşma sıcaklığı; toz: Tmax ≤ ⅔·TCL ve Tmax ≤ T5mm − 75 K)
//   ortam sıcaklığı        IEC 60079-0 (işaretsiz Ta aralığı −20 °C … +40 °C)
// Madde numaraları IEC 60079-14:2013 baskısına göredir; standart metni kopyalanmamıştır (yalnız madde numarası ve kural).
// Sıcaklık sınıfı üst sınırları (T1 450 … T6 85 °C) IEC 60079-0'ın genel kabul görmüş sınıf değerleridir.
import { t, tOut, N_, numLocale, getOutLang, tcOut } from './i18n.js';
import { alanDenetimi } from './karar.js';
import { csvRow } from './csvout.js';

// ---------------------------------------------------------------- sabitler

/** Bölgeler: atm 'G' gaz/buhar/sis, 'D' yanıcı toz; req: en az gerekli EPL */
export const ZONES = {
  0: { atm: 'G', req: 'Ga', cat: '1G', label: t('Bölge 0'), desc: t('Patlayıcı gaz atmosferi sürekli / uzun süreli / sık') },
  1: { atm: 'G', req: 'Gb', cat: '2G', label: t('Bölge 1'), desc: t('Normal işletmede ara sıra') },
  2: { atm: 'G', req: 'Gc', cat: '3G', label: t('Bölge 2'), desc: t('Normal işletmede beklenmez; olursa kısa süreli') },
  20: { atm: 'D', req: 'Da', cat: '1D', label: t('Bölge 20'), desc: t('Yanıcı toz bulutu sürekli / uzun süreli / sık') },
  21: { atm: 'D', req: 'Db', cat: '2D', label: t('Bölge 21'), desc: t('Normal işletmede ara sıra') },
  22: { atm: 'D', req: 'Dc', cat: '3D', label: t('Bölge 22'), desc: t('Normal işletmede beklenmez; olursa kısa süreli') },
};
export const ZONE_KEYS = ['0', '1', '2', '20', '21', '22'];
/** Çizime / rapora yazılan bölge adı (belgenin çıktı dili); ZONES[].label arayüz dilindedir */
const ZONE_LABEL_OUT = { 0: () => tOut('Bölge 0'), 1: () => tOut('Bölge 1'), 2: () => tOut('Bölge 2'), 20: () => tOut('Bölge 20'), 21: () => tOut('Bölge 21'), 22: () => tOut('Bölge 22') };
export const zoneLabelOut = (z) => ZONE_LABEL_OUT[z]?.() ?? ZONES[z]?.label ?? String(z);

/** Ağırlık: aynı atmosferde küçük sayı daha ağır bölge (0 > 1 > 2; 20 > 21 > 22) */
export const ZONE_SEVERITY = { 0: 3, 1: 2, 2: 1, 20: 3, 21: 2, 22: 1 };
/** EPL koruma düzeyi sırası (a en yüksek) */
export const EPL_RANK = { Ga: 3, Gb: 2, Gc: 1, Da: 3, Db: 2, Dc: 1, Ma: 2, Mb: 1 };
export const EPLS = Object.keys(EPL_RANK);
/** 2014/34/AB ekipman kategorisi → EPL karşılığı */
export const CATEGORY_EPL = { '1G': 'Ga', '2G': 'Gb', '3G': 'Gc', '1D': 'Da', '2D': 'Db', '3D': 'Dc', M1: 'Ma', M2: 'Mb' };
/** Sıcaklık sınıfı → en yüksek yüzey sıcaklığı [°C] */
export const T_CLASSES = { T1: 450, T2: 300, T3: 200, T4: 135, T5: 100, T6: 85 };
export const T_KEYS = Object.keys(T_CLASSES);
export const GAS_GROUPS = ['IIA', 'IIB', 'IIC'];
export const DUST_GROUPS = ['IIIA', 'IIIB', 'IIIC'];
/** Ekipman grubu değerleri (II: alt bölümsüz; IIB+H2: IIB + hidrojen) */
export const EQUIP_GROUPS = ['I', 'II', 'IIA', 'IIB', 'IIB+H2', 'IIC', 'IIIA', 'IIIB', 'IIIC'];
export const GROUP_LABEL = {
  IIA: t('IIA (ör. propan tipi)'), IIB: t('IIB (ör. etilen tipi)'), IIC: t('IIC (hidrojen / asetilen tipi)'),
  IIIA: t('IIIA yanıcı uçuşan lif'), IIIB: t('IIIB iletken olmayan toz'), IIIC: t('IIIC iletken toz'),
};
/** Salım derecesi (IEC 60079-10-1 terimleri) */
export const GRADES = { continuous: t('Sürekli'), primary: t('Birincil'), secondary: t('İkincil') };
/** İşaretsiz ekipmanın ortam sıcaklığı aralığı [°C] (IEC 60079-0) */
export const DEFAULT_TA = [-20, 40];
/** Koruma tipi kısaltmaları → açıklama ve (EPL işareti olmayan eski işaretlerde) çıkarılan EPL */
export const PROTECTION = {
  da: [t('Alev geçirmez muhafaza (da)'), 'Ga'], db: [t('Alev geçirmez muhafaza (db)'), 'Gb'], dc: [t('Alev geçirmez muhafaza (dc)'), 'Gc'], d: [t('Alev geçirmez muhafaza (d)'), 'Gb'],
  eb: [t('Artırılmış emniyet (eb)'), 'Gb'], ec: [t('Artırılmış emniyet (ec)'), 'Gc'], e: [t('Artırılmış emniyet (e)'), 'Gb'],
  ia: [t('Kendinden güvenli (ia)'), 'Ga'], ib: [t('Kendinden güvenli (ib)'), 'Gb'], ic: [t('Kendinden güvenli (ic)'), 'Gc'],
  ma: [t('Kapsülleme (ma)'), 'Ga'], mb: [t('Kapsülleme (mb)'), 'Gb'], mc: [t('Kapsülleme (mc)'), 'Gc'], m: [t('Kapsülleme (m)'), 'Gb'],
  pxb: [t('Basınçlı muhafaza (pxb)'), 'Gb'], pyb: [t('Basınçlı muhafaza (pyb)'), 'Gb'], pzc: [t('Basınçlı muhafaza (pzc)'), 'Gc'], p: [t('Basınçlı muhafaza (p)'), 'Gb'],
  pb: [t('Basınçlı muhafaza – toz (pb)'), 'Db'], pc: [t('Basınçlı muhafaza – toz (pc)'), 'Dc'],
  q: [t('Toz dolgu (q)'), 'Gb'], ob: [t('Sıvı daldırma (ob)'), 'Gb'], oc: [t('Sıvı daldırma (oc)'), 'Gc'], o: [t('Sıvı daldırma (o)'), 'Gb'],
  ta: [t('Muhafaza ile toz koruması (ta)'), 'Da'], tb: [t('Muhafaza ile toz koruması (tb)'), 'Db'], tc: [t('Muhafaza ile toz koruması (tc)'), 'Dc'], tD: [t('Muhafaza ile toz koruması (tD)'), 'Db'],
  nA: [t('Kıvılcımsız (nA)'), 'Gc'], nC: [t('Kıvılcımlı, korumalı (nC)'), 'Gc'], nR: [t('Solunum kısıtlı (nR)'), 'Gc'], nL: [t('Enerji sınırlı (nL)'), 'Gc'], n: [t('n tipi'), 'Gc'],
  'op is': [t('Optik ışıma (op is)'), null], 'op pr': [t('Optik ışıma (op pr)'), null], 'op sh': [t('Optik ışıma (op sh)'), null],
  h: [t('Elektrik dışı ekipman (h)'), null],
  sa: [t('Özel koruma (sa)'), 'Ga'], sb: [t('Özel koruma (sb)'), 'Gb'], sc: [t('Özel koruma (sc)'), 'Gc'], s: [t('Özel koruma (s)'), 'Gb'],
};
/** Toz için koruma tiplerinin EPL karşılığı (ia/ib/ic, ma/mb/mc toz bölümünde D olur) */
const DUST_PROT_EPL = { ia: 'Da', ib: 'Db', ic: 'Dc', ma: 'Da', mb: 'Db', mc: 'Dc', ta: 'Da', tb: 'Db', tc: 'Dc', tD: 'Db', pb: 'Db', pc: 'Dc' };

// Bulgu kodları (src/rules/atex.js aynı kodları kullanır)
export const CLAUSES = {
  'EX.EPL': t('IEC 60079-14:2013 Md. 5.3–5.4 (bölge → EPL); 1999/92/AT Ek II-B (bölge → kategori)'),
  'EX.GRUP': t('IEC 60079-14:2013 Md. 5.5; IEC 60079-0 (grup alt bölümleri)'),
  'EX.TSINIF': t('IEC 60079-14:2013 Md. 5.6 (gaz: Tmax < tutuşma sıcaklığı, Tmax ≤ gaz T sınıfı sınırı; toz: Tmax ≤ ⅔·TCL, Tmax ≤ T5mm − 75 K)'),
  'EX.TA': t('IEC 60079-0 (Ta işaretsizse −20 °C … +40 °C)'),
  'EX.TAVERI': t('IEC 60079-0 (Ta işaretsizse −20 °C … +40 °C)'),
  'EX.VERI': t('IEC 60079-14:2013 Md. 4 (belgeler) — ekipman Ex işareti / sertifikası'),
  'EX.MADDE': t('IEC 60079-10-1 / -10-2 (madde özellikleri: grup, tutuşma sıcaklığı) — proje girdisi'),
  'EX.TAHMIN': t('IEC 60079-10-1 (yayılım mesafesi proje girdisidir; VoltCAD tahmini doğrulanmalı)'),
};

// ---------------------------------------------------------------- yardımcılar

const fold = (s) => String(s ?? '').normalize('NFKC');
const num = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v == null || typeof v === 'boolean') return null;
  const m = /^\s*([-+−]?\d+(?:[.,]\d+)?)/.exec(String(v));
  return m ? +m[1].replace(',', '.').replace('−', '-') : null;
};
const fmt = (v, d = 1) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d }));
const fmtOut = (v, d = 1) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+(+v).toFixed(d)).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d }));
export const zoneKey = (z) => { const k = String(z ?? '').trim().replace(/^(bölge|bolge|zone|z)\s*/i, ''); return ZONE_KEYS.includes(k) ? k : null; };
export const isGasZone = (z) => ZONES[zoneKey(z)]?.atm === 'G';
export const isDustZone = (z) => ZONES[zoneKey(z)]?.atm === 'D';

/** EPL yazımını normalleştirir ('gb', 'GB', 'G b' → 'Gb'); geçersizse null */
export function normEpl(s) {
  const m = /^\s*([GDM])\s*([abc])\s*$/i.exec(String(s ?? ''));
  if (!m) return null;
  const v = m[1].toUpperCase() + m[2].toLowerCase();
  return EPL_RANK[v] != null ? v : null;
}
/** Grup yazımını normalleştirir ('iib' → 'IIB', 'IIB + H2' → 'IIB+H2'); geçersizse null */
export function normGroup(s) {
  const v = String(s ?? '').toUpperCase().replace(/\s+/g, '').replace(/^GRUP|^GROUP/, '');
  return EQUIP_GROUPS.includes(v) ? v : null;
}
/** T sınıfını normalleştirir ('t4' → 'T4') */
export function normTClass(s) { const v = String(s ?? '').trim().toUpperCase(); return T_CLASSES[v] != null ? v : null; }

/** Gaz grubu sırası (IIA 1 … IIC 3); toz IIIA 1 … IIIC 3 */
const gasRank = (g) => GAS_GROUPS.indexOf(g) + 1;
const dustRank = (g) => DUST_GROUPS.indexOf(g) + 1;

/** Hidrojen içeren madde mi (IIB+H2 ekipmanı için) */
export const isHydrogen = (sub) => !!(sub && (sub.h2 === true || /\b(h2|hidrojen|hydrogen)\b/i.test(String(sub.name || ''))));

// ---------------------------------------------------------------- Ex işareti ayrıştırma

/**
 * Ex işaretini ayrıştırır. Örnekler:
 *   "Ex db eb IIC T4 Gb"   "II 2G Ex d IIB T4"   "Ex db IIC T6 Gb / Ex tb IIIC T85°C Db"
 *   "CE 0123 II 2GD Ex e IIC T4 Gb Ex tb IIIC T130°C Db -40°C ≤ Ta ≤ +60°C"   "EEx d IIB T3" (eski işaret)
 * @returns {{gas: object|null, dust: object|null, ta: number[]|null, category: {gas, dust}, cert: string|null, marking: string, errors: string[], warnings: string[]}}
 *   gas/dust: {epl, group, tclass, tmax_C, protection: string[], eplFrom: 'işaret'|'kategori'|'koruma tipi'|null}
 */
export function parseExMarking(text) {
  const marking = fold(text).replace(/\s+/g, ' ').trim();
  const out = { gas: null, dust: null, ta: null, category: { gas: null, dust: null }, cert: null, marking, errors: [], warnings: [] };
  if (!marking) return out;
  let s = marking.replace(/[⟨〈<]\s*Ex\s*[⟩〉>]/gi, ' ').replace(/ε\s*x/gi, ' ');
  // ortam sıcaklığı: "-20°C ≤ Ta ≤ +60°C", "Ta -40…+55 °C", "Ta = -20 °C to +40 °C"
  const taA = /([-+−]?\d+)\s*°?\s*C?\s*(?:≤|<=|<)\s*T\s*a(?:mb)?\s*(?:≤|<=|<)\s*([-+−]?\d+)\s*°?\s*C?/i.exec(s);
  const taB = !taA && /T\s*a(?:mb)?\s*[=:]?\s*([-+−]?\d+)\s*°?\s*C?\s*(?:\.\.\.|…|to|ile|\/|~|–|—|-(?=\s*[+−-]?\d))\s*([-+−]?\d+)\s*°?\s*C?/i.exec(s);
  const ta = taA || taB;
  if (ta) {
    const a = num(ta[1]), b = num(ta[2]);
    if (a != null && b != null) out.ta = [Math.min(a, b), Math.max(a, b)];
    s = s.replace(ta[0], ' ');
  }
  // sertifika numarası (IECEx ABC 12.0001X, XYZ 12 ATEX 3456 X)
  const cert = /(IECEx\s+[A-Z]{2,6}\s+\d{2}\.\d{3,5}\s*[XU]?|[A-Z][A-Za-z]{1,10}(?:\s+[A-Z][A-Za-z]{1,10})?\s+\d{2}\s*ATEX\s*[A-Z]?\d{2,6}\s*[XU]?)/.exec(s);
  if (cert) { out.cert = cert[1].replace(/\s+/g, ' ').trim(); s = s.replace(cert[0], ' '); }
  // ATEX grup/kategori: "II 2G", "II 2 GD", "II 2G 2D", "I M2"
  // "II 2(1)G": parantezdeki ilişkili devrenin kategorisidir; "II 1/2G": bölge sınırındaki ekipman, ağırlığı düşük olan alınır
  s = s.replace(/\b(II\s*[123])\s*\(\s*[123]\s*\)(?=\s*[GD])/gi, '$1 ').replace(/\b(II\s*)([123])\s*\/\s*([123])(?=\s*[GD])/gi, (_, a, b, c) => `${a}${Math.max(+b, +c)}`);
  const catRe = /(?:^|[\s/&+,;])(I{1,2})\s*(M\s*[12]|[123]\s*G\s*[/&+]?\s*D|[123]\s*[GD])(?:[\s/&+,]+([123])\s*([GD]))?(?=\s|$|\/|;|,)/gi;
  const cats = { gas: [], dust: [] }; // işaretteki bütün Grup II kategorileri
  let cm;
  while ((cm = catRe.exec(s))) {
    const grp = cm[1].toUpperCase();
    const c = cm[2].toUpperCase().replace(/\s+/g, '');
    if (grp === 'I' && /^M[12]$/.test(c)) out.category.gas ||= c;
    else if (grp === 'II') {
      const lvl = c[0];
      if (c.includes('G')) out.category.gas = `${lvl}G`;
      if (c.includes('D')) out.category.dust = `${lvl}D`;
      if (cm[3]) { const k = `${cm[3]}${cm[4].toUpperCase()}`; if (k.endsWith('G')) out.category.gas = k; else out.category.dust = k; }
      if (/G$/.test(out.category.gas)) cats.gas.push(out.category.gas);
      if (out.category.dust) cats.dust.push(out.category.dust);
    }
    s = s.slice(0, cm.index) + ' '.repeat(cm[0].length) + s.slice(cm.index + cm[0].length);
    catRe.lastIndex = cm.index + cm[0].length;
  }
  // "Ex" bölümleri
  s = s.replace(/\bEEx\b/g, 'Ex');
  // ilişkili cihaz: "[Ex ia Ga] IIC" (tümü köşeli parantezde; "Ex db [ia Ga] IIC T4 Gb" saha cihazıdır)
  s = s.replace(/\[\s*Ex\b([^\]]*)\]/g, (_, body) => ` Ex __ILISKILI__ ${body} `);
  // ayrık yazılmış en yüksek yüzey sıcaklığı: "T 135 °C", "T135 °C" → "T135°C"
  s = s.replace(/\bT\s*(\d{2,3})\s*°?\s*C\b/g, 'T$1°C');
  const segs = s.split(/\bEx\b/).slice(1).map((x) => x.replace(/^[\s,;/]+|[\s,;/]+$/g, ''));
  if (!segs.length && !out.category.gas && !out.category.dust) { out.errors.push(t('Ex işareti bulunamadı ("Ex …" ya da "II 2G …" bekleniyor)')); return out; }
  const nPart = { gas: 0, dust: 0 };
  for (const seg of segs) {
    const part = { epl: null, group: null, tclass: null, tmax_C: null, protection: [], eplFrom: null };
    const toks = seg.replace(/[,;/()]/g, ' ').replace(/\bop\s+(is|pr|sh)\b/gi, 'op_$1').split(/\s+/).filter(Boolean);
    let inBr = false;
    for (const t0 of toks) {
      const tk = t0.replace(/°/g, '');
      let m;
      if (tk === '__ILISKILI__') { part.associated = true; continue; }
      // saha cihazındaki ilişkili devre parantezi "[ia Ga]": cihazın EPL / koruma tipi değildir → yok sayılır
      if (t0.startsWith('[') || inBr) { inBr = !t0.endsWith(']'); continue; }
      if ((m = /^(I|II|IIA|IIB|IIC|IIIA|IIIB|IIIC)(\+H2)?$/i.exec(tk))) { part.group = normGroup(m[1] + (m[2] || '')) || part.group; continue; }
      // birden çok sıcaklık yazılıysa ("T4/T6", "T85°C/T100°C") yüksek olan geçerlidir
      if ((m = /^T([1-6])$/i.exec(tk))) { if (!(part.tclass && T_CLASSES[part.tclass] > T_CLASSES[`T${m[1]}`])) part.tclass = `T${m[1]}`; continue; }
      if ((m = /^T(\d{2,3})C?$/i.exec(tk))) { part.tmax_C = Math.max(part.tmax_C ?? 0, +m[1]); continue; }
      if ((m = /^T\d{2,3}C?$/i.exec(tk))) continue;
      // EPL büyük harfle başlar (Gb, Db); koruma tipi küçük harftir (db, eb) — "db" ile "Db" ayrımı bu yüzden harf duyarlı
      // "Ga/Gb" (bölge sınırı): düşük olan geçerlidir
      if (/^[GDM][abc]$/.test(tk)) { if (!(part.epl?.[0] === tk[0] && EPL_RANK[part.epl] < EPL_RANK[tk])) part.epl = tk; part.eplFrom = 'işaret'; continue; }
      if ((m = /^op_(is|pr|sh)$/i.exec(tk))) { part.protection.push(`op ${m[1].toLowerCase()}`); continue; }
      const p = tk.replace(/^\[|\]$/g, '');
      // "db+eb": bağımsız iki koruma tipi birlikte (IEC 60079-26)
      const plus = p.split('+').filter(Boolean);
      if (plus.length > 1 && plus.every((x) => PROTECTION[x])) { part.protection.push(...plus); part.combined = true; continue; }
      if (PROTECTION[p]) { part.protection.push(p); continue; }
      // eski birleşik yazım: "de" = d + e, "dem" = d + e + m
      if (/^[demopq]{2,4}$/.test(p) && [...p].every((ch) => PROTECTION[ch])) { part.protection.push(...p); continue; }
      if (normEpl(tk)) { part.epl = normEpl(tk); part.eplFrom = 'işaret'; continue; }
      if (PROTECTION[p.toLowerCase()]) { part.protection.push(p.toLowerCase()); continue; }
      if (/^\d+$/.test(tk) || /^CE$/i.test(tk) || /^X$|^U$/i.test(tk)) continue;
      out.warnings.push(t('tanınmayan belirteç: {tok}', { tok: t0 }));
    }
    const dust = (part.group && part.group.startsWith('III')) || (part.epl && part.epl[0] === 'D') || (!part.group && !part.epl && part.protection.some((x) => /^t/.test(x)));
    const key = dust ? 'dust' : 'gas';
    nPart[key]++;
    if (key === 'gas' && out.gas?.group === 'I' && part.group && part.group !== 'I') { out.gas = part; continue; } // maden + Grup II işareti: bölgede Grup II bölümü geçerlidir
    if (out[key]) { out.warnings.push((dust ? t('ikinci toz bölümü yok sayıldı: Ex {seg}', { seg }) : t('ikinci gaz bölümü yok sayıldı: Ex {seg}', { seg }))); continue; }
    out[key] = part;
  }
  // kategoriden yalnız işaret (Ex bölümü yok ya da EPL yok)
  for (const key of ['gas', 'dust']) {
    const cat = out.category[key];
    if (cat && !out[key]) out[key] = { epl: null, group: key === 'gas' ? 'II' : null, tclass: null, tmax_C: null, protection: [], eplFrom: null };
    const part = out[key];
    if (!part) continue;
    if (cat) {
      // birden çok bölüm ve kategori varsa ("II 2G … Gb / II 3G … Gc") bölümün kendi kategorisi, yoksa en düşüğü
      const own = nPart[key] > 1 ? cats[key].find((x) => CATEGORY_EPL[x] === part.epl) : null;
      part.category = own || [...cats[key]].sort((a, b) => b.localeCompare(a))[0] || cat;
    }
    if (!part.epl && cat && CATEGORY_EPL[cat]) { part.epl = CATEGORY_EPL[cat]; part.eplFrom = 'kategori'; }
    if (!part.epl) {
      const inferred = part.protection.map((p) => (key === 'dust' ? DUST_PROT_EPL[p] : PROTECTION[p]?.[1])).filter((x) => x && x[0] === (key === 'dust' ? 'D' : 'G'));
      if (inferred.length) { part.epl = inferred.sort((a, b) => EPL_RANK[a] - EPL_RANK[b])[0]; part.eplFrom = 'koruma tipi'; }
    }
    if (part.epl && part.epl[0] !== (key === 'dust' ? 'D' : 'G') && part.epl[0] !== 'M') out.warnings.push((key === 'dust' ? t("toz bölümünde {epl} EPL'si uyumsuz", { epl: part.epl }) : t("gaz bölümünde {epl} EPL'si uyumsuz", { epl: part.epl })));
    const clash = markConflict(part, key === 'dust');
    if (clash) out.warnings.push(clash.text);
    if (!part.epl) out.warnings.push((key === 'dust' ? t('toz bölümünde EPL / kategori yok') : t('gaz bölümünde EPL / kategori yok')));
    if (part.associated) out.warnings.push((key === 'dust' ? t('ilişkili cihaz ([Ex …]) — toz bölümü tehlikeli bölge dışına kurulmalı (IEC 60079-14 Md. 16)') : t('ilişkili cihaz ([Ex …]) — gaz bölümü tehlikeli bölge dışına kurulmalı (IEC 60079-14 Md. 16)')));
    if (key === 'gas' && !part.tclass && part.tmax_C == null && !part.associated) out.warnings.push(t('gaz bölümünde sıcaklık sınıfı yok'));
    if (key === 'dust' && part.tmax_C == null && !part.tclass && !part.associated) out.warnings.push(t('toz bölümünde en yüksek yüzey sıcaklığı (T…°C) yok'));
    if (!part.group) out.warnings.push((key === 'dust' ? t('toz bölümünde grup yok') : t('gaz bölümünde grup yok')));
  }
  if (!out.gas && !out.dust) out.errors.push(t('Ex işaretinde gaz ya da toz bölümü çözümlenemedi'));
  return out;
}

/** İşaretteki kategori (ör. 3G) ile yazılı EPL (ör. Gb) aynı düzeyi göstermiyorsa kategorinin EPL karşılığı, yoksa null */
export function categoryConflict(part) {
  const c = CATEGORY_EPL[part?.category];
  return c && part.epl && c[0] === part.epl[0] && c !== part.epl ? c : null;
}
/** Yalnız öteki atmosfere ait koruma tipi: gazda t ve p(b/c); tozda d, e, q, o, n */
const WRONG_ATM = { gas: /^(t[abcD]|p[bc])$/, dust: /^(d[abc]?|e[bc]?|q|o[bc]?|n[ACRL]?)$/ };
/**
 * Yazılı EPL'yi sağladığı işaretten okunamayan koruma tipleri (ör. nA ile Gb): tiplerin sağladığı EPL, çelişki yoksa null.
 * Her tip ekipmanın bir bölümünü korur, düzeyi yazılı EPL'nin altında kalan tip çelişkidir. Düzeyi yazılmayan eski tiplerden d, e, q, o, p en çok b
 * verir; m, s, tD, h bilinmez, karara girmez. İki bağımsız b düzeyi tip a düzeyi verebilir (IEC 60079-26): "db+eb" yazımı kabul edilir, "db eb"
 * sertifikadan doğrulanmalıdır. @returns {string|null}
 */
export function protectionConflict(part, dust = false) { return protectionGap(part, dust)?.epl ?? null; }
/** protectionConflict ayrıntısı: sure = hiçbir okuma yazılı EPL'yi vermiyor (uygunsuz); değilse yalnız doğrulanamıyor */
function protectionGap(part, dust) {
  const at = dust ? 'D' : 'G', P = (part?.protection || []).filter((p) => !/^op /.test(p));
  if (!part?.epl || part.epl[0] !== at || !P.length) return null;
  if (P.every((p) => WRONG_ATM[dust ? 'dust' : 'gas'].test(p))) return { epl: null, sure: false };
  const L = P.filter((p) => !/^(m|s|tD|h)$/.test(p)).map((p) => (dust ? DUST_PROT_EPL[p] : PROTECTION[p]?.[1])).filter((x) => x?.[0] === at).sort((a, b) => EPL_RANK[b] - EPL_RANK[a]);
  const want = EPL_RANK[part.epl], low = L[L.length - 1];
  if (!low || EPL_RANK[low] >= want) return null;
  const pair = want === 3 && L.filter((x) => EPL_RANK[x] >= 2).length > 1;
  if (pair && part.combined && EPL_RANK[low] === 2) return null;
  return { epl: low, sure: EPL_RANK[L[0]] < want && !pair && P.length === L.length };
}
/** İşaretin kendi içindeki çelişkisi: {epl: geçerli sayılacak en düşük düzey, text} ya da null. Yalnız doğrulanamayan koruma tipi düzeyi düşürmez */
function markConflict(p, dust) {
  const c = categoryConflict(p), q = protectionGap(p, dust);
  if (!c && !q) return null;
  const prot = p.protection.join(' ');
  return { epl: [c, q?.sure ? q.epl : null, p.epl].filter(Boolean).sort((a, b) => EPL_RANK[a] - EPL_RANK[b])[0],
    text: c ? conflictText(p) : q.sure ? t('işaret çelişkili: koruma tipi {prot} en çok EPL {protEpl} sağlar, işaretten okunan EPL {epl}, sertifikadan doğrulayın', { prot, protEpl: q.epl, epl: p.epl })
      : t('koruma tipi {prot} işaretteki EPL {epl} düzeyini tek başına kanıtlamıyor, sertifikadan doğrulayın', { prot, epl: p.epl }) };
}
const conflictText = (p) => t('işaret çelişkili: kategori {cat} ({catEpl}) ile EPL {epl} aynı düzey değil, sertifikadan doğrulayın', { cat: p.category, catEpl: CATEGORY_EPL[p.category], epl: p.epl });

/** Bölümün en yüksek yüzey sıcaklığı [°C]: açık yazılan değer sınıf değerinden önce gelir (sınıfı aşıyorsa da yüksek olan geçerlidir) */
export function partTmax(part) {
  if (!part) return null;
  return num(part.tmax_C) ?? T_CLASSES[part.tclass] ?? null;
}

/** Bölümü kısa yazar: "Ex db eb IIC T4 Gb" */
export function partText(part, dust = false) {
  if (!part) return '';
  if (part.associated) return `[${['Ex', ...(part.protection || []), part.epl].filter(Boolean).join(' ')}]${part.group ? ' ' + part.group : ''}`;
  return ['Ex', ...(part.protection || []), part.group, dust ? (part.tmax_C != null ? `T${part.tmax_C}°C` : part.tclass) : part.tclass || (part.tmax_C != null ? `T${part.tmax_C}°C` : null), part.epl].filter(Boolean).join(' ');
}

// ---------------------------------------------------------------- katalog "ex" alanı

const partSchema = {
  type: ['object', 'null'],
  properties: {
    epl: { enum: [...EPLS, null] }, group: { enum: [...EQUIP_GROUPS, null] }, tclass: { enum: [...T_KEYS, null] },
    tmax_C: { type: ['number', 'null'] }, protection: { type: 'array', items: { type: 'string' } }, eplFrom: { type: ['string', 'null'] },
    associated: { type: 'boolean' }, combined: { type: 'boolean' }, category: { type: ['string', 'null'] },
  },
};
/** Katalog kaydının "ex" alt nesnesinin şeması (JSON Schema 2020-12 alt kümesi; catalog.js validateSchema uygular) */
export const EX_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://voltcad.local/schema/ex-1.schema.json',
  title: 'VoltCAD Ex ekipman verisi v1 (katalog kaydının "ex" alanı)',
  type: 'object',
  properties: {
    marking: { type: ['string', 'null'] }, cert: { type: ['string', 'null'] },
    gas: partSchema, dust: partSchema,
    ta: { type: ['array', 'null'], items: { type: 'number' }, minItems: 2, maxItems: 2 },
    Pmax_W: { type: ['number', 'null'] }, note: { type: ['string', 'null'] },
  },
};

function normPart(p) {
  if (!p || typeof p !== 'object') return null;
  const o = {
    epl: normEpl(p.epl), group: normGroup(p.group), tclass: normTClass(p.tclass), tmax_C: num(p.tmax_C),
    protection: Array.isArray(p.protection) ? p.protection.map(String).filter(Boolean) : p.protection ? String(p.protection).split(/[\s,]+/).filter(Boolean) : [],
    eplFrom: p.eplFrom ? String(p.eplFrom) : (normEpl(p.epl) ? 'işaret' : null),
  };
  if (p.associated === true) o.associated = true;
  if (p.combined === true) o.combined = true;
  if (CATEGORY_EPL[p.category]) o.category = p.category;
  if (!o.epl && !o.group && !o.tclass && o.tmax_C == null && !o.protection.length) return null;
  return o;
}

/**
 * "ex" alt nesnesini kanonik biçime getirir (kopya döner). Dizgi verilirse Ex işareti olarak ayrıştırılır;
 * nesnede marking varsa ve gas/dust boşsa işaretten doldurulur. Boşsa null.
 */
export function normalizeEx(ex) {
  if (ex == null || ex === '') return null;
  if (typeof ex === 'string') ex = { marking: ex };
  if (typeof ex !== 'object' || Array.isArray(ex)) return null;
  const o = { ...ex };
  o.marking = o.marking != null && String(o.marking).trim() ? fold(o.marking).replace(/\s+/g, ' ').trim() : null;
  o.cert = o.cert != null && String(o.cert).trim() ? String(o.cert).trim() : null;
  o.gas = normPart(o.gas);
  o.dust = normPart(o.dust);
  if (Array.isArray(o.ta) && o.ta.length === 2) { const a = num(o.ta[0]), b = num(o.ta[1]); o.ta = a != null && b != null ? [Math.min(a, b), Math.max(a, b)] : null; } else o.ta = null;
  if (o.marking && (!o.gas && !o.dust || !o.ta || !o.cert || ['gas', 'dust'].some((k) => o[k] && !o[k].category))) {
    const p = parseExMarking(o.marking);
    if (!o.gas && !o.dust) { o.gas = p.gas; o.dust = p.dust; }
    for (const k of ['gas', 'dust']) if (o[k] && !o[k].category && p[k]?.category) o[k].category = p[k].category; // katalog alanı işaretteki kategoriyle karşılaştırılır
    if (!o.ta) o.ta = p.ta;
    if (!o.cert) o.cert = p.cert;
  }
  if (o.Pmax_W != null) { const n = num(o.Pmax_W); o.Pmax_W = n; }
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  if (!o.gas && !o.dust && !o.marking) return null;
  return o;
}

/**
 * Katalog kaydının "ex" alanı anlam denetimi.
 * @param {object} rec katalog kaydı
 * @param {(v, s, path) => {path,msg}[]} validateSchema catalog.js şema doğrulayıcısı
 */
export function checkEx(rec, validateSchema = null) {
  const errors = [], warnings = [];
  const ex = rec?.ex;
  if (ex == null) return { errors, warnings };
  if (typeof ex !== 'object' || Array.isArray(ex)) { errors.push({ path: '/ex', msg: t('nesne olmalı') }); return { errors, warnings }; }
  if (validateSchema) errors.push(...validateSchema(ex, EX_SCHEMA, '/ex'));
  if (!ex.gas && !ex.dust) errors.push({ path: '/ex', msg: t('gaz ya da toz bölümü (EPL, grup, sıcaklık) gerekli') });
  for (const k of ['gas', 'dust']) {
    const p = ex[k];
    if (!p) continue;
    const dust = k === 'dust';
    if (!p.epl) errors.push({ path: `/ex/${k}/epl`, msg: t('EPL gerekli (Ga/Gb/Gc ya da Da/Db/Dc)') });
    else if (p.epl[0] !== (dust ? 'D' : 'G')) errors.push({ path: `/ex/${k}/epl`, msg: (dust ? t('toz bölümünde {epl} olamaz', { epl: p.epl }) : t('gaz bölümünde {epl} olamaz', { epl: p.epl })) });
    if (!p.group) errors.push({ path: `/ex/${k}/group`, msg: t('grup gerekli') });
    else if (dust !== p.group.startsWith('III')) errors.push({ path: `/ex/${k}/group`, msg: (dust ? t('toz bölümünde {group} grubu olamaz', { group: p.group }) : t('gaz bölümünde {group} grubu olamaz', { group: p.group })) });
    if (partTmax(p) == null) (dust ? errors : warnings).push({ path: `/ex/${k}/${dust ? 'tmax_C' : 'tclass'}`, msg: dust ? t('en yüksek yüzey sıcaklığı (T…°C) gerekli') : t('sıcaklık sınıfı yok') });
    if (p.tmax_C != null && !(p.tmax_C > 0 && p.tmax_C < 1000)) errors.push({ path: `/ex/${k}/tmax_C`, msg: t('yüzey sıcaklığı 0…1000 °C aralığında olmalı') });
    const clash = markConflict((p.category ? p : normalizeEx({ ...ex, cert: null })?.[k]) || p, dust);
    if (clash) warnings.push({ path: `/ex/${k}/epl`, msg: clash.text });
    if (p.eplFrom && p.eplFrom !== 'işaret') warnings.push({ path: `/ex/${k}/epl`, msg: t('EPL {from} üzerinden çıkarıldı — sertifikadan doğrulayın', { from: p.eplFrom }) });
  }
  if (ex.ta && ex.ta[0] >= ex.ta[1]) errors.push({ path: '/ex/ta', msg: t('Ta alt sınırı üst sınırdan küçük olmalı') });
  if (!ex.cert) warnings.push({ path: '/ex/cert', msg: t('sertifika numarası (ATEX / IECEx) yok') });
  return { errors, warnings };
}

/** Katalog özet metni */
export function exSummary(ex) {
  if (!ex) return '';
  return [partText(ex.gas), partText(ex.dust, true)].filter(Boolean).join(' / ') || ex.marking || '';
}

// ---------------------------------------------------------------- madde ve bölge gereksinimi

/**
 * Madde (gaz/buhar ya da toz) kaydını normalleştirir.
 * {name, group: 'IIA'…'IIIC', ait_C (gaz tutuşma sıcaklığı), tclass (gazın sıcaklık sınıfı; ait yoksa),
 *  tcl_C (toz bulutu tutuşma), t5_C (5 mm tabaka tutuşma), layer_mm (tabaka kalınlığı), lfl_pct, rd, h2, source, dogrulanmali}
 */
export function normalizeSubstance(s) {
  if (!s || typeof s !== 'object') return null;
  const o = {
    name: s.name != null ? String(s.name).trim() : '',
    group: normGroup(s.group),
    ait_C: num(s.ait_C), tclass: normTClass(s.tclass), tcl_C: num(s.tcl_C), t5_C: num(s.t5_C), layer_mm: num(s.layer_mm),
    lfl_pct: num(s.lfl_pct), rd: num(s.rd), h2: s.h2 === true || undefined, source: s.source ? String(s.source) : undefined,
  };
  if (!GAS_GROUPS.includes(o.group) && !DUST_GROUPS.includes(o.group)) o.group = null;
  for (const k of Object.keys(o)) if (o[k] == null || o[k] === '') delete o[k];
  return Object.keys(o).length ? o : null;
}

/**
 * Bir noktayı kapsayan bölgelerden birleşik gereksinim. zones: [{zone, substance}]
 * @returns {{gas: null|{zone, req, group, ait_C, tclassLimit, h2, missing: string[]}, dust: null|{zone, req, group, tcl_C, t5_C, layer_mm, missing}}}
 */
export function combineRequirement(zones) {
  const res = { gas: null, dust: null };
  for (const z of zones || []) {
    const k = zoneKey(z?.zone);
    if (!k) continue;
    const Z = ZONES[k];
    const sub = normalizeSubstance(z.substance) || {};
    const key = Z.atm === 'G' ? 'gas' : 'dust';
    const r = res[key] ||= { zone: k, req: Z.req, group: null, h2: false, missing: new Set(), zones: [] };
    r.zones.push(k);
    if (ZONE_SEVERITY[k] > ZONE_SEVERITY[r.zone]) { r.zone = k; r.req = Z.req; }
    if (key === 'gas') {
      const g = GAS_GROUPS.includes(sub.group) ? sub.group : null;
      if (!g) r.missing.add(N_('grup'));
      else if (!r.group || gasRank(g) > gasRank(r.group)) r.group = g;
      // IIB+H2 yalnız gerekli IIC'nin TÜM kaynağı hidrojense yeter (ör. hidrojen + asetilen → IIC ekipman gerekir)
      if (g === 'IIC') { r._iic = (r._iic || 0) + 1; if (isHydrogen(sub)) r._h2 = (r._h2 || 0) + 1; }
      if (sub.ait_C != null) r.ait_C = r.ait_C == null ? sub.ait_C : Math.min(r.ait_C, sub.ait_C);
      else if (sub.tclass) { const t = T_CLASSES[sub.tclass]; r.tclassLimit = r.tclassLimit == null ? t : Math.min(r.tclassLimit, t); }
      else r.missing.add(N_('tutuşma sıcaklığı'));
    } else {
      const g = DUST_GROUPS.includes(sub.group) ? sub.group : null;
      if (!g) r.missing.add(N_('grup'));
      else if (!r.group || dustRank(g) > dustRank(r.group)) r.group = g;
      if (sub.tcl_C != null) r.tcl_C = r.tcl_C == null ? sub.tcl_C : Math.min(r.tcl_C, sub.tcl_C);
      if (sub.t5_C != null) r.t5_C = r.t5_C == null ? sub.t5_C : Math.min(r.t5_C, sub.t5_C);
      if (sub.layer_mm != null) r.layer_mm = Math.max(r.layer_mm || 0, sub.layer_mm);
      // iki sınır birlikte aranır: ⅔·TCL (bulut) ve T5mm − 75 K (tabaka; tabaka kalınlığı 0 girilmişse aranmaz)
      if (sub.tcl_C == null && sub.t5_C == null) r.missing.add(N_('tutuşma sıcaklığı (bulut / tabaka)'));
      else if (sub.tcl_C == null) r.missing.add(N_('bulut tutuşma sıcaklığı TCL'));
      else if (sub.t5_C == null && sub.layer_mm !== 0) r.missing.add(N_('tabaka tutuşma sıcaklığı T5mm'));
    }
  }
  if (res.gas) { res.gas.h2 = !!res.gas._iic && res.gas._h2 === res.gas._iic; delete res.gas._iic; delete res.gas._h2; }
  for (const k of ['gas', 'dust']) if (res[k]) res[k].missing = [...res[k].missing];
  return res;
}

/** Gaz için izin verilen en yüksek yüzey sıcaklığı [°C] (tutuşma sıcaklığı ya da gaz sıcaklık sınıfı) */
export function gasTempLimit(req) {
  if (!req) return null;
  const a = req.ait_C ?? null, b = req.tclassLimit ?? null;
  if (a != null && b != null) return Math.min(a, b);
  return a ?? b;
}
/**
 * Toz için izin verilen en yüksek yüzey sıcaklığı [°C]: min(⅔·TCL, T5mm − 75 K) (IEC 60079-14 Md. 5.6.3).
 * 5 mm'den kalın tabaka bu basit kuralın dışında kalır (laboratuvar / standart eğrisi gerekir) → tooThick.
 */
export function dustTempLimit(req) {
  if (!req) return { limit: null, parts: [] };
  const parts = [];
  if (req.tcl_C != null) parts.push({ k: 'bulut', v: (2 / 3) * req.tcl_C, text: `⅔·TCL = ⅔·${fmt(req.tcl_C, 0)} = ${fmt((2 / 3) * req.tcl_C, 0)} °C` });
  if (req.t5_C != null) parts.push({ k: 'tabaka', v: req.t5_C - 75, text: `T5mm − 75 = ${fmt(req.t5_C, 0)} − 75 = ${fmt(req.t5_C - 75, 0)} °C` });
  const limit = parts.length ? Math.min(...parts.map((p) => p.v)) : null;
  return { limit, parts, tooThick: req.layer_mm != null && req.layer_mm > 5 };
}

// ---------------------------------------------------------------- ekipman denetimi

const issue = (code, severity, message, extra = {}) => ({ code, severity, message, clause: CLAUSES[code] || '', ...extra });

/** Alt grup (IIA/IIB/IIC) zorunlu koruma tipleri: alev geçirmez (d*) ve kendinden güvenli (i*) — IEC 60079-0 grup alt bölümleri */
export const needsSubgroup = (protection) => (protection || []).some((p) => /^(d|i)[a-c]?$/.test(String(p)));

/**
 * Ekipman grubu madde grubuna uygun mu (gaz). protection verilirse d / i korumada alt bölümsüz "II" kabul edilmez; koruma tipi yazılmamışsa ya da
 * nC / nL ise (bunlarda da alt grup aranabilir) null: kontrol edilemedi.
 */
export function gasGroupOk(equip, need, h2 = false, protection = null) {
  if (!need) return true;
  if (equip === 'II') return needsSubgroup(protection) ? false : protection && (!protection.length || protection.some((p) => /^n[CL]$/.test(p))) ? null : true; // alt bölümsüz Grup II: tüm gaz alt grupları (d / i dışında)
  if (equip === 'IIB+H2') return gasRank(need) <= 2 || (need === 'IIC' && h2);
  if (!GAS_GROUPS.includes(equip)) return false;
  return gasRank(equip) >= gasRank(need);
}
/** Ekipman grubu toz grubuna uygun mu */
export function dustGroupOk(equip, need) {
  if (!need) return true;
  if (!DUST_GROUPS.includes(equip)) return false;
  return dustRank(equip) >= dustRank(need);
}

/**
 * Tek ekipmanın bölge gereksinimine uygunluğu.
 * @param {object|null} ex normalizeEx sonucu (null: Ex verisi yok)
 * @param {{gas, dust}} req combineRequirement sonucu
 * @param {{ambient?: {min, max}}} [o]
 * @returns {{ok: boolean, issues: {code, severity, message, clause}[], checks: object, taAssumed?: boolean}} taAssumed: proje ortam sıcaklığı girilmedi, −20 … +40 °C kabul edildi
 */
export function checkEquipment(ex, req, o = {}) {
  const issues = [];
  const checks = { gas: null, dust: null };
  if (!req?.gas && !req?.dust) return { ok: true, issues, checks };
  if (!ex || (!ex.gas && !ex.dust)) {
    const z = [req.gas?.zone, req.dust?.zone].filter((x) => x != null).map((k) => ZONES[k].label).join(' + ');
    issues.push(issue('EX.VERI', 'warning', t('{zone} içinde Ex işareti / katalog Ex verisi yok — uygunluk kontrol edilemedi', { zone: z })));
    return { ok: false, issues, checks };
  }
  for (const key of ['gas', 'dust']) {
    const r = req[key];
    if (!r) continue;
    const push = (q) => issues.push({ ...q, atm: key });
    const dust = key === 'dust';
    const p = ex[key];
    const zl = ZONES[r.zone].label;
    const c = checks[key] = { zone: r.zone, req: r.req, epl: p?.epl || null, eplOk: false, groupOk: null, tempOk: null, limit: null, tmax: null };
    if (!p || !p.epl) {
      push(issue('EX.EPL', 'error', (dust ? t("{zone} (toz) için {req} gerekli; ekipmanda toz (D) EPL'si yok", { zone: zl, req: r.req }) : t("{zone} (gaz) için {req} gerekli; ekipmanda gaz (G) EPL'si yok", { zone: zl, req: r.req })) + (ex[dust ? 'gas' : 'dust']?.epl ? ' ' + t('(yalnız {epl})', { epl: ex[dust ? 'gas' : 'dust'].epl }) : ''), { data: { zone: r.zone, req: r.req, epl: null } }));
      continue;
    }
    if (p.associated) {
      push(issue('EX.EPL', 'error', t('{zone}: ilişkili cihaz ([{part}]) tehlikeli bölge içine kurulamaz — bölge dışına alın ya da uygun saha korumalı muhafazaya koyun', { zone: zl, part: partText({ ...p, associated: false, group: null }) }), { data: { zone: r.zone, req: r.req, epl: p.epl, associated: true } }));
      continue;
    }
    const clash = markConflict(p, dust), low = clash?.epl || p.epl; // çelişkide düşük düzey geçerlidir
    c.eplOk = low[0] === r.req[0] && EPL_RANK[low] >= EPL_RANK[r.req];
    if (clash) {
      push(issue('EX.EPL', c.eplOk ? 'unchecked' : 'error', t('{zone}: gerekli EPL {req}; {text}', { zone: zl, req: r.req, text: clash.text }), { key: 'celiski', data: { zone: r.zone, req: r.req, epl: p.epl, category: p.category } }));
      if (c.eplOk) c.eplOk = null;
    } else if (!c.eplOk) push(issue('EX.EPL', 'error', t('{zone}: gerekli EPL {req} (kategori {cat}), ekipman {epl}', { zone: zl, req: r.req, cat: ZONES[r.zone].cat, epl: p.epl }) + (p.eplFrom && p.eplFrom !== 'işaret' ? ' ' + t('({from} üzerinden)', { from: p.eplFrom }) : ''), { data: { zone: r.zone, req: r.req, epl: p.epl } }));
    // grup
    if (r.group) {
      c.groupOk = dust ? dustGroupOk(p.group, r.group) : gasGroupOk(p.group, r.group, r.h2, p.protection);
      const sub = !dust && p.group === 'II' && needsSubgroup(p.protection) ? ' ' + t('(d / i korumada alt grup IIA / IIB / IIC zorunlu; işaret geçersiz)') : '';
      if (c.groupOk == null) push(issue('EX.GRUP', 'unchecked', t('{zone}: ekipman grubu yalnız "II" yazılı; {prot}madde grubu {group} için alt grup (IIA / IIB / IIC) kontrol edilemedi', { zone: zl, prot: p.protection.length ? '' : t('koruma tipi yazılmamış') + ', ', group: r.group }), { key: 'grup', data: { need: r.group, equip: p.group } }));
      else if (!c.groupOk) push(issue('EX.GRUP', 'error', t('{zone}: madde grubu {group}{h2}, ekipman grubu {equip}{sub} — {order}', { zone: zl, group: r.group, h2: r.h2 ? ' ' + t('(hidrojen)') : '', equip: p.group || t('yok'), sub, order: dust ? 'IIIC ⊇ IIIB ⊇ IIIA' : 'IIC ⊇ IIB ⊇ IIA' }), { data: { need: r.group, equip: p.group || null } }));
    }
    // sıcaklık
    const tmax = partTmax(p);
    c.tmax = tmax;
    if (!dust) {
      const lim = gasTempLimit(r);
      c.limit = lim;
      if (lim != null) {
        if (tmax == null) { c.tempOk = false; push(issue('EX.TSINIF', 'error', t('{zone}: ekipmanın sıcaklık sınıfı yok; izin verilen en yüksek yüzey sıcaklığı {lim} °C', { zone: zl, lim: fmt(lim, 0) }), { data: { limit: lim, tmax: null } })); }
        else {
          // tutuşma sıcaklığına karşı kesin küçük (T4 → AIT > 135 °C; sınırda eşitlik uygun sayılmaz — ihtiyatlı okuma);
          // gazın kendi T sınıfı sınırına karşı ≤ (T4 gaz → T4 ekipman uygun)
          const aitOk = r.ait_C == null || tmax < r.ait_C, tcOk = r.tclassLimit == null || tmax <= r.tclassLimit;
          c.tempOk = aitOk && tcOk;
          if (!c.tempOk) push(issue('EX.TSINIF', 'error', t('{zone}: ekipman {tc}Tmax {tmax} °C {cmp}', { zone: zl, tc: p.tclass ? p.tclass + ' → ' : '', tmax: fmt(tmax, 0), cmp: !aitOk ? t('{op} tutuşma sıcaklığı {ait} °C (Tmax < AIT olmalı)', { op: tmax === r.ait_C ? '=' : '>', ait: fmt(r.ait_C, 0) }) : t('> gaz sıcaklık sınıfı sınırı {lim} °C', { lim: fmt(r.tclassLimit, 0) }) }), { data: { limit: lim, tmax } }));
        }
      }
    } else {
      const d = dustTempLimit(r);
      c.limit = d.limit;
      if (d.limit != null) {
        if (tmax == null) { c.tempOk = false; push(issue('EX.TSINIF', 'error', t('{zone}: ekipmanın en yüksek yüzey sıcaklığı yok; izin verilen {lim} °C ({parts})', { zone: zl, lim: fmt(d.limit, 0), parts: d.parts.map((x) => x.text).join('; ') }), { data: { limit: d.limit, tmax: null } })); }
        else {
          c.tempOk = tmax <= d.limit;
          if (!c.tempOk) push(issue('EX.TSINIF', 'error', t('{zone}: Tmax {tmax} °C > izin verilen {lim} °C ({parts})', { zone: zl, tmax: fmt(tmax, 0), lim: fmt(d.limit, 0), parts: d.parts.map((x) => x.text).join('; ') }), { data: { limit: d.limit, tmax } }));
        }
      }
      if (d.tooThick && c.tempOk) c.tempOk = null; // basit kural kalın tabakada kanıt sayılmaz; aşım yine aşımdır
      if (d.tooThick) push(issue('EX.TSINIF', 'unchecked', t('{zone}: toz tabakası {mm} mm > 5 mm — ⅔·TCL / T5mm − 75 K kuralı yetmez; yüzey sıcaklığı sınırı laboratuvar verisiyle belirlenmeli', { zone: zl, mm: fmt(r.layer_mm, 0) }), { key: 'thick' }));
    }
    if (r.missing?.length) push(issue('EX.MADDE', 'unchecked', t('{zone}: madde verisi eksik ({list}) — {what}uygunluğu kontrol edilemedi', { zone: zl, list: r.missing.map((m) => t(m)).join(', '), what: (r.missing.includes('grup') ? t('grup') + ' ' : '') + (r.missing.some((m) => /sıcaklı/.test(m)) ? t('sıcaklık') + ' ' : '') }), { key: `madde-${key}` }));
  }
  // ortam sıcaklığı
  const ta = Array.isArray(ex.ta) ? ex.ta : DEFAULT_TA, lo = num(o.ambient?.min), hi = num(o.ambient?.max);
  let taAssumed = false;
  if ([lo, hi].some((v) => v != null && (v < ta[0] || v > ta[1]))) { // tek sınır girilmişse o da iki yönde denetlenir
    issues.push(issue('EX.TA', 'error', t('Proje ortam sıcaklığı {lo} … {hi} °C, ekipman Ta {ta0} … {ta1} °C', { lo: fmt(lo, 0), hi: fmt(hi, 0), ta0: fmt(ta[0], 0), ta1: fmt(ta[1], 0) }) + (Array.isArray(ex.ta) ? '' : ' ' + t('(işaretsiz: varsayılan)'))));
  } else if ((lo == null && ta[0] > DEFAULT_TA[0]) || (hi == null && ta[1] < DEFAULT_TA[1])) {
    // olağan ortamdan (−20 … +40 °C) dar aralık: girilmeyen sıcaklık uygun sayılmaz
    issues.push(issue('EX.TAVERI', 'unchecked', t('Proje ortam sıcaklığı girilmedi; ekipmanın Ta aralığı ({ta0} … {ta1} °C) kontrol edilemedi', { ta0: fmt(ta[0], 0), ta1: fmt(ta[1], 0) }), { key: 'ta' }));
  } else taAssumed = lo == null || hi == null; // aralık olağan ortamı kapsıyor: uygunluk −20 … +40 °C kabulüyle yazılır
  const ok = !issues.some((x) => x.severity === 'error' || x.code === 'EX.VERI');
  return { ok, issues, checks, taAssumed };
}

// ---------------------------------------------------------------- basitleştirilmiş tahminler (doğrulanmalı)

/**
 * Salım derecesinden önerilen bölge — YALNIZ BAŞLANGIÇ ÖNERİSİ (orta seyrelme, iyi havalandırma kullanılabilirliği varsayımı).
 * Gerçek bölge türü havalandırma derecesi ve kullanılabilirliğine bağlıdır (IEC 60079-10-1); dogrulanmali.
 */
export function suggestZone(grade, atm = 'G') {
  const g = { continuous: 0, primary: 1, secondary: 2 }[grade];
  if (g == null) return null;
  return { zone: String(atm === 'D' ? 20 + g : g), dogrulanmali: true, note: t('Salım derecesi → bölge eşlemesi yalnız başlangıç önerisidir (orta seyrelme / iyi kullanılabilirlik varsayımı); havalandırma değerlendirmesiyle doğrulanmalı.') };
}

/**
 * Basitleştirilmiş serbest jet seyrelme tahmini (gaz/buhar, engelsiz yüksek hızlı jet).
 * Değişken yoğunluklu yuvarlak jetin eksen derişimi (Chen & Rodi 1980 korelasyonu):
 *   C(x)/C0 ≈ K · (d_eff / x) · √(ρg/ρa),  K ≈ 5,4
 * Yayılım mesafesi C(x) = k·LFL alınarak:  x = K · d_eff · √rd · C0 / (k · LFL)
 * Kısılmış (choked) akışta (p_mutlak/p_atm ≥ ((γ+1)/2)^(γ/(γ−1))) eşdeğer çap d_eff ≈ d·√(p_mutlak/p_atm) alınır (sözde kaynak).
 * IEC 60079-10-1 hesap yöntemi DEĞİLDİR: havalandırma, engel, sıvı havuzu, düşük hızlı salım ve ağır gaz yayılımı
 * dikkate alınmaz. Sonuç her zaman dogrulanmali = true etiketlidir.
 * @param {{d_mm, p_barg, lfl_pct, rd?, k?, C0?, gamma?, K?, pa_bar?}} i
 */
export function estimateJetExtent(i = {}) {
  // boşaltılan alan varsayılana dönmez; üst sınırlar birim hatasını yakalar
  const errors = alanDenetimi([[i.d_mm, t('Delik / sızıntı çapı d [mm]'), 0, 1000, { bos: true }], [i.p_barg, t('İşletme basıncı [bar(g)]'), 0, 1e4, { bos: true }], [i.rd, t('Bağıl yoğunluk (gaz / hava)'), 0, 20], [i.k, t('Güvenlik çarpanı k (0…1)'), 0, 1], [i.C0, t('Kaynakta hacim oranı C0 (saf gaz 1)'), 0, 1], [i.gamma, t('Özgül ısı oranı γ'), 1, 2]]);
  const d = num(i.d_mm), p = num(i.p_barg), lfl = num(i.lfl_pct);
  const rd = num(i.rd) ?? 1, k = num(i.k) ?? 0.5, C0 = num(i.C0) ?? 1, gamma = num(i.gamma) ?? 1.4, K = num(i.K) ?? 5.4, pa = num(i.pa_bar) ?? 1.01325;
  if (!(d > 0)) errors.push(t('delik çapı d [mm] > 0 olmalı'));
  if (!(p > 0)) errors.push(t('işletme basıncı [bar(g)] > 0 olmalı'));
  if (!(lfl > 0 && lfl < 100)) errors.push(t('LFL [% hacim] 0…100 aralığında olmalı'));
  if (!(rd > 0)) errors.push(t('bağıl yoğunluk > 0 olmalı'));
  if (!(k > 0 && k <= 1)) errors.push(t('güvenlik çarpanı k 0…1 aralığında olmalı'));
  if (!(C0 > 0 && C0 <= 1)) errors.push(t('kaynaktaki hacim oranı C0 0…1 aralığında olmalı'));
  if (!(gamma > 1)) errors.push(t('γ > 1 olmalı'));
  if (errors.length) return { ok: false, errors, dogrulanmali: true };
  const pAbs = p + pa, ratio = pAbs / pa;
  const crit = ((gamma + 1) / 2) ** (gamma / (gamma - 1));
  const choked = ratio >= crit;
  const dEff = choked ? d * Math.sqrt(ratio) : d;
  const x_m = (K * (dEff / 1000) * Math.sqrt(rd) * C0) / (k * (lfl / 100));
  const r_m = Math.ceil(x_m * 10 - 1e-9) / 10;
  const warnings = [];
  if (!choked) warnings.push(t('Kısılmamış (düşük basınçlı) salım: jet momentumu zayıf olabilir; serbest jet varsayımı iyimser kalabilir.'));
  if (rd > 1.2) warnings.push(t('Havadan ağır gaz: yere çöküp yayılma (ağır gaz dispersiyonu) bu tahminde yoktur.'));
  if (x_m < 0.1) warnings.push(t('Çok kısa mesafe: uygulamada bölge için alt sınır (ör. en az birkaç desimetre) proje kararıdır.'));
  return {
    ok: true, dogrulanmali: true, x_m, r_m, d_eff_mm: dEff, choked, ratio, crit,
    method: t('Basitleştirilmiş serbest jet seyrelme tahmini (Chen–Rodi eksen derişimi, sözde kaynak) — doğrulanmalı'),
    inputs: { d_mm: d, p_barg: p, lfl_pct: lfl, rd, k, C0, gamma, K, pa_bar: pa },
    warnings,
    assumptions: [t('Engelsiz, yüksek hızlı yuvarlak gaz jeti'), t('Havalandırma / seyrelme derecesi ve kullanılabilirliği dikkate alınmadı'),
      t('Sıvı salımı, havuz buharlaşması, iki fazlı akış dışında'), t('Sonuç IEC 60079-10-1 değerlendirmesinin yerini tutmaz')],
  };
}

// ---------------------------------------------------------------- proje durumu

export const EXT_KEY = 'atex';
export const SOURCE_KINDS = { point: t('Nokta kaynak'), line: t('Çizgi (boru hattı / flanş dizisi)'), area: t('Alan (tank / çukur / oda)') };

/** Yeni salım kaynağı */
export function newSource(o = {}) {
  return {
    id: o.id || null, name: o.name || '', kind: SOURCE_KINDS[o.kind] ? o.kind : 'point', sheet: o.sheet || 'Model',
    pts: Array.isArray(o.pts) ? o.pts.map((p) => { const b = num(p[2]); return b ? [num(p[0]) ?? 0, num(p[1]) ?? 0, b] : [num(p[0]) ?? 0, num(p[1]) ?? 0]; }) : [], // [x, y, bulge?]: yay parçası korunur
    grade: GRADES[o.grade] ? o.grade : 'secondary',
    substance: normalizeSubstance(o.substance) || {},
    zones: Array.isArray(o.zones) ? o.zones.map(normalizeZoneEntry).filter(Boolean) : [],
    note: o.note || '',
  };
}
/** Bölge satırı: {zone, r_m (yayılım mesafesi, m), est?: estimateJetExtent sonucu + verified} */
export function normalizeZoneEntry(z) {
  if (!z || typeof z !== 'object') return null;
  const k = zoneKey(z.zone);
  if (!k) return null;
  const r = num(z.r_m);
  const o = { zone: k, r_m: r != null && r >= 0 ? r : 0 };
  if (z.est && typeof z.est === 'object') o.est = { ...z.est, dogrulanmali: true, verified: !!z.est.verified };
  return o;
}

/**
 * Kaynağı değiştirir; madde ya da bölge türü değişince eski değerlere ait "doğrulandı" işareti düşer.
 * @returns {boolean} doğrulama kaldırıldı mı
 */
export function editSource(src, fn) {
  const sig = () => JSON.stringify(Object.entries(normalizeSubstance(src.substance) || {}).sort());
  const s0 = sig(), z0 = new Map((src.zones || []).map((z) => [z.est, z.zone]));
  fn(src);
  const changed = sig() !== s0;
  let n = 0;
  for (const z of src.zones || []) if (z.est?.verified && z0.has(z.est) && (changed || z0.get(z.est) !== z.zone)) { z.est.verified = false; z.est.verifiedAt = null; n++; }
  return n > 0;
}

/** Proje durumunu (ext.atex) normalleştirir; bozuk/eksik alanlar onarılır */
export function normalizeState(st) {
  const s = st && typeof st === 'object' ? st : {};
  s.v = 1;
  if (!Array.isArray(s.sources)) s.sources = [];
  s.sources = s.sources.filter((x) => x && typeof x === 'object').map((x) => Object.assign(x, newSource(x), { id: x.id || null }));
  const seen = new Set();
  let n = 0;
  for (const x of s.sources) {
    if (!x.id || seen.has(x.id)) { do x.id = `S${++n}`; while (seen.has(x.id) || s.sources.some((y) => y !== x && y.id === x.id)); }
    seen.add(x.id);
  }
  if (!s.ambient || typeof s.ambient !== 'object') s.ambient = { min: null, max: null };
  s.ambient = { min: num(s.ambient.min), max: num(s.ambient.max) };
  if (!s.defaults || typeof s.defaults !== 'object') s.defaults = {};
  s.defaults.substance = normalizeSubstance(s.defaults.substance) || {};
  if (!Array.isArray(s.substances)) s.substances = [];
  s.substances = s.substances.map(normalizeSubstance).filter((x) => x && x.name);
  if (!s.hatch || typeof s.hatch !== 'object') s.hatch = {};
  s.hatch.spacing_m = num(s.hatch.spacing_m) > 0 ? num(s.hatch.spacing_m) : 0.25;
  return s;
}
/** Sonraki boş kaynak kimliği */
export function nextSourceId(st) {
  const used = new Set((st?.sources || []).map((x) => x.id));
  let n = 1;
  while (used.has(`S${n}`)) n++;
  return `S${n}`;
}

/** Kaynağın bölgeleri ağırlık sırasıyla (en ağır önce) */
export function sortedZones(src) {
  return (src?.zones || []).slice().sort((a, b) => (ZONES[a.zone].atm === ZONES[b.zone].atm ? ZONE_SEVERITY[b.zone] - ZONE_SEVERITY[a.zone] : ZONES[a.zone].atm === 'G' ? -1 : 1));
}

/** Bölge yayılımı tutarlılık uyarıları (ör. Bölge 2 yarıçapı Bölge 1'den küçük) */
export function sourceWarnings(src) {
  const w = [];
  const zs = sortedZones(src);
  for (const atm of ['G', 'D']) {
    const list = zs.filter((z) => ZONES[z.zone].atm === atm);
    for (let i = 1; i < list.length; i++) if (list[i].r_m < list[i - 1].r_m) w.push(t('{z1} yayılımı ({r1} m) {z0} yayılımından ({r0} m) küçük — dış bölge iç bölgeyi kapsamalı', { z1: ZONES[list[i].zone].label, r1: fmt(list[i].r_m, 2), z0: ZONES[list[i - 1].zone].label, r0: fmt(list[i - 1].r_m, 2) }));
    const seen = new Set();
    for (const z of list) { if (seen.has(z.zone)) w.push(t('{zone} iki kez tanımlı', { zone: ZONES[z.zone].label })); seen.add(z.zone); }
  }
  const sub = src?.substance || {};
  if (zs.some((z) => ZONES[z.zone].atm === 'G') && !GAS_GROUPS.includes(sub.group)) w.push(t('Gaz bölgesi için madde grubu (IIA/IIB/IIC) girilmemiş'));
  if (zs.some((z) => ZONES[z.zone].atm === 'D') && !DUST_GROUPS.includes(sub.group)) w.push(t('Toz bölgesi için madde grubu (IIIA/IIIB/IIIC) girilmemiş'));
  if (zs.some((z) => ZONES[z.zone].atm === 'G') && zs.some((z) => ZONES[z.zone].atm === 'D')) w.push(t('Aynı kaynakta gaz ve toz bölgesi: hibrit karışım — madde verisi her biri için ayrı kaynakla girilmeli'));
  if (src?.kind === 'point' && zs.some((z) => !(z.r_m > 0))) w.push(t('Nokta kaynakta yayılım mesafesi 0 olamaz'));
  return w;
}

// ---------------------------------------------------------------- Ex ekipman listesi

export const LIST_FIELDS = [
  { key: 'tag', get label() { return tcOut('öznitelik', 'Etiket'); } }, { key: 'block', get label() { return tOut('Blok'); } }, { key: 'desc', get label() { return tOut('Tanım'); } }, { key: 'zones', get label() { return tOut('Bölge'); } },
  { key: 'req', get label() { return tOut('Gerekli'); } }, { key: 'marking', get label() { return tOut('Ex işareti'); } }, { key: 'cert', get label() { return tOut('Sertifika'); } }, { key: 'source', get label() { return tOut('Ex verisi'); } },
  { key: 'result', get label() { return tOut('Sonuç'); } }, { key: 'codes', get label() { return tOut('Bulgular'); } },
];

/** Satırın "gerekli" metni: "Bölge 1 · Gb · IIB · ≤ 280 °C" (Ex listesi / CSV: belgenin çıktı dili) */
export function requirementText(req) {
  const p = [];
  if (req?.gas) { const r = req.gas, lim = gasTempLimit(r); p.push([zoneLabelOut(r.zone), r.req, r.group ? r.group + (r.h2 ? '+H2' : '') : tOut('grup ?'), lim != null ? `≤ ${fmtOut(lim, 0)} °C` : 'T ?'].join(' · ')); }
  if (req?.dust) { const r = req.dust, lim = dustTempLimit(r).limit; p.push([zoneLabelOut(r.zone), r.req, r.group || tOut('grup ?'), lim != null ? `≤ ${fmtOut(lim, 0)} °C` : 'T ?'].join(' · ')); }
  return p.join(' / ');
}

/** CSV (noktalı virgül; Türkçe Excel) */
export function exListCsv(rows, { title = 'VoltCAD Ex ekipman listesi', date = null } = {}) {
  const lines = [csvRow([`# ${title}${date ? ' — ' + date : ''}`]), csvRow(LIST_FIELDS.map((f) => f.label))];
  for (const r of rows) lines.push(csvRow(LIST_FIELDS.map((f) => r[f.key])));
  return '﻿' + lines.join('\r\n') + '\r\n';
}
