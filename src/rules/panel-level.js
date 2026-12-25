// Pano düzeyi ek denetimler (besleme kablosu ve ana şalter): kural motoru (src/rules/panel.js) ve PDF hesap raporu
// (src/elreport.js) aynı tanımı kullanır. Saf mantık, DOM yok. Belge: docs/features/pano-tutarlilik.md
// Tali panonun besleme kablosu üst panonun "→" satırında denetlenir; burada yalnız kök panonun beslemesi bakılır.
import { cableConflicts } from '../cabletext.js';
import { given, posOf, wrong } from '../verdict.js';
import { buswayXKnown } from '../net/busway.js';

/** Beslemenin gerilim düşümü hesaplanabilir mi (boy 0: pano kaynağın yanında — geçerli; boş ya da eksi değil) */
export const feedDropKnown = (pn) => (pn.feeder?.busway ? buswayXKnown(pn.feeder.busway) : given(pn.feeder?.L) && +pn.feeder.L >= 0 && posOf(pn.feeder?.S) != null && !wrong(pn.x));

export const PANEL_LEVEL = {
  'PNL.MAIN': { severity: 'error', clause: 'IEC 60364-4-43 433.1 (Ib ≤ In)' },
  'PNL.NOMAIN': { severity: 'error', clause: 'IEC 60364-4-43 433.1 (Ib ≤ In)' },
  'PNL.FEEDUNK': { severity: 'unchecked', clause: 'IEC 60364-5-52 523' },
  'PNL.FEEDCABLE': { severity: 'error', clause: 'IEC 60364-5-52 523' },
  'PNL.ICNMOT': { severity: 'warning', clause: 'IEC 60909-0 (6.10)' },
  'PNL.FEEDVD': { severity: 'error', clause: 'IEC 60364-5-52 525' },
  'PNL.LOADUNK': { severity: 'unchecked', clause: 'IEC 60364-4-43 433.1 (Ib ≤ In)' },
  'PNL.LOOPUNK': { severity: 'unchecked', clause: 'IEC 60364-4-41 411.3.2' },
  'PNL.ICNUNK': { severity: 'unchecked', clause: 'IEC 60364-4-43 434.5.1' },
  'PNL.SUMUNK': { severity: 'unchecked', clause: 'IEC 60364-5-52 525' },
};

/** kA olarak girilen alanda bu değerin üstü A ile karıştırılmış sayılır (AG panoda 200 kA üstü Icn / Ik3 yoktur) */
const KA_MAX = 200;
/**
 * Kesme kapasitesi: Icn ≥ Ik3. Rapor, pano penceresi, kural motoru ve asistan aynı sonucu kullanır.
 * @returns {{ok: boolean|null, why: null|'Ik3'|'Icn'|'unit'}} ok null: denetlenemedi (why)
 */
export function icnStatus(pn, res) {
  const ik = posOf(res?.Ik3), icn = posOf(pn?.Icn);
  if (ik == null) return { ok: null, why: 'Ik3' };
  if (icn == null) return { ok: null, why: 'Icn' };
  if (ik > KA_MAX || icn > KA_MAX) return { ok: null, why: 'unit' };
  return { ok: icn >= ik, why: null };
}
export const icnWhy = (why, t) => (why === 'Ik3' ? t('Kesme kapasitesi denetlenemedi: Ik3 bilinmiyor') : why === 'Icn' ? t('Kesme kapasitesi denetlenemedi: Icn girilmedi') : t('Kesme kapasitesi denetlenemedi: Ik3 ya da Icn 200 kA üstünde — değer A değil kA girilmeli'));
/** Otomatik kesmenin denetlenemediği nedenler (panel.js loopMiss; hat boyu "len" satır kuralında) */
export const loopMissText = (miss, t) => ({
  Ze: () => t('Ze bilinmiyor'), RA: () => t('TT: topraklayıcı direnci RA girilmedi'), In: () => t('koruma anma akımı bilinmiyor'), L: () => t('hat boyu girilmedi'), S: () => t('kesit girilmedi'), U: () => t('pano gerilimi geçersiz'),
  bwX: () => t('bara kanalı X′ değeri girilmedi'),
  TTZ: () => t('TT: KAK yok ve döngü empedansı ölçülmedi (türetilen Ze topraklayıcı dirençlerini içermez)'), IDN: () => t('KAK IΔn (mA) girilmedi ya da geçersiz'), CURVE: () => t('açma eğrisinin ani açma üst sınırı bilinmiyor (yalnız B, C, D, Z)'), Z: () => t('reaktans x′ ya da PE kesiti geçersiz'), ITKAK: () => t('IT: ikinci arızada KAK ile kesme elle doğrulanmalı'),
}[miss] || (() => ''))();

/**
 * @param {object} pn pano
 * @param {object} res computeProject sonucu
 * @param {(v: number, d?: number) => string} nf sayı biçimi
 * @param {Function} t çeviri (arayüz: t, rapor: tOut)
 * @param {(c: object) => string} conflictText kablo uyuşmazlığı metni
 * @returns {{code: string, text: string}[]}
 */
export function panelLevelIssues(pn, res, nf, t, conflictText) {
  const out = [], f = pn.feeder || {};
  const Id = Math.max(res.It || 0, res.Imax || 0);
  const root = !pn.parent || res.rootFeed !== false;
  if (Id > 0 && !res.main) out.push({ code: 'PNL.NOMAIN', text: t('Ana şalter seçilemedi: talep akımı {I} A için uygun anma akımı yok', { I: nf(Id, 0) }) });
  if (res.warnMain) out.push({ code: 'PNL.MAIN', text: t('Ana şalter {main} A < talep akımı {I} A (en yüklü faz)', { main: res.main, I: nf(Id, 1) }) });
  const icn = icnStatus(pn, res);
  if (res.IkMotor > 0 && icn.ok && +pn.Icn < res.Ik3 + res.IkMotor) out.push({ code: 'PNL.ICNMOT', text: t('Kesme kapasitesi motor katkısıyla aşılabilir: Ik3 {ik} kA + motorlar en çok {mot} kA > Icn {icn} kA; KISADEVRE ile hesaplayın', { ik: nf(res.Ik3, 2), mot: nf(res.IkMotor, 2), icn: nf(+pn.Icn, 1) }) });
  const rows = res.rows || [], add = (code, text) => out.push({ code, text });
  if (rows.length) {
    if (res.incomplete?.length) add('PNL.LOADUNK', t('Yükü eksik devreler: {list} — talep gücü, ana şalter ve gerilim düşümü denetlenemedi', { list: res.incomplete.join(', ') }));
    const by = new Map();
    for (const r of rows) if (r.loopMiss && r.loopMiss !== 'L') by.set(r.loopMiss, [...(by.get(r.loopMiss) || []), String(r.no)]);
    if (by.size) add('PNL.LOOPUNK', t('Otomatik kesme denetlenemedi: {list}', { list: [...by].map(([k, nos]) => `${loopMissText(k, t)}${nos.length < rows.length ? ` (${nos.join(', ')})` : ''}`).join('; ') }));
    if (icn.ok == null) add('PNL.ICNUNK', icnWhy(icn.why, t));
  }
  if (!root) return out;
  if (rows.length) {
    if (!(+pn.limitTotal > 0) && !['sayac', 'trafo'].includes(res.supply ?? pn.supply)) add('PNL.SUMUNK', t('Kaynaktan Σ%e sınırı denetlenmedi: besleme şekli seçilmedi'));
    else if (!feedDropKnown(pn)) add('PNL.SUMUNK', f.busway ? t('Kaynaktan Σ%e denetlenemedi: besleme bara kanalının X′ değeri girilmedi') : t('Kaynaktan Σ%e denetlenemedi: besleme hattının boyu girilmedi'));
  }
  if (!f.busway && cableConflicts(f).length) out.push({ code: 'PNL.FEEDCABLE', text: t('Kablo adı "{ad}" hesapla uyuşmuyor: {fark}', { ad: f.cable, fark: conflictText(f) }) });
  if (res.main && res.feedAmp?.needIz) out.push({ code: 'PNL.FEEDUNK', text: t('Besleme kablosu {cable}: Iz′ bilinmiyor, akım taşıma denetlenmedi', { cable: f.cable || '—' }) });
  if (res.main && !res.feedAmp?.needIz && (res.feedAmp?.kgMissing || res.feedAmp?.kgOut || res.feedAmp?.izMiss?.length) && res.feedAmp.okIz !== false) out.push({ code: 'PNL.FEEDUNK', text: t('Besleme kablosu {cable}: gruplama katsayısı bilinmiyor, akım taşıma denetlenemedi', { cable: f.cable || '—' }) });
  const lim = given(pn.limit) ? +pn.limit : 3; // boş: rowLimits ile aynı varsayılan (panel.js VD_DEFAULTS.limit)
  if (lim > 0 && res.feed?.pct > lim + 1e-9) out.push({ code: 'PNL.FEEDVD', text: t('Besleme gerilim düşümü %{pct} > sınır %{lim}', { pct: nf(res.feed.pct, 2), lim: nf(lim, 1) }) });
  return out;
}
