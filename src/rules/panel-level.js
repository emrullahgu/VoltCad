// Pano düzeyi ek denetimler (besleme kablosu ve ana şalter): kural motoru (src/rules/panel.js) ve PDF hesap raporu
// (src/elreport.js) aynı tanımı kullanır. Saf mantık, DOM yok. Belge: docs/features/pano-tutarlilik.md
// Tali panonun besleme kablosu üst panonun "→" satırında denetlenir; burada yalnız kök panonun beslemesi bakılır.
import { cableConflicts } from '../cabletext.js';

export const PANEL_LEVEL = {
  'PNL.MAIN': { severity: 'error', clause: 'IEC 60364-4-43 433.1 (Ib ≤ In)' },
  'PNL.NOMAIN': { severity: 'error', clause: 'IEC 60364-4-43 433.1 (Ib ≤ In)' },
  'PNL.FEEDUNK': { severity: 'unchecked', clause: 'IEC 60364-5-52 523' },
  'PNL.FEEDCABLE': { severity: 'error', clause: 'IEC 60364-5-52 523' },
  'PNL.ICNMOT': { severity: 'warning', clause: 'IEC 60909-0 (6.10)' },
  'PNL.FEEDVD': { severity: 'error', clause: 'IEC 60364-5-52 525' },
};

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
  if (res.IkMotor > 0 && +pn.Icn >= res.Ik3 && +pn.Icn < res.Ik3 + res.IkMotor) out.push({ code: 'PNL.ICNMOT', text: t('Kesme kapasitesi motor katkısıyla aşılabilir: Ik3 {ik} kA + motorlar en çok {mot} kA > Icn {icn} kA; KISADEVRE ile hesaplayın', { ik: nf(res.Ik3, 2), mot: nf(res.IkMotor, 2), icn: nf(+pn.Icn, 1) }) });
  if (!root) return out;
  if (!f.busway && cableConflicts(f).length) out.push({ code: 'PNL.FEEDCABLE', text: t('Kablo adı "{ad}" hesapla uyuşmuyor: {fark}', { ad: f.cable, fark: conflictText(f) }) });
  if (res.main && res.feedAmp?.needIz) out.push({ code: 'PNL.FEEDUNK', text: t('Besleme kablosu {cable}: Iz′ bilinmiyor, akım taşıma denetlenmedi', { cable: f.cable || '—' }) });
  const lim = +pn.limit;
  if (lim > 0 && res.feed?.pct > lim + 1e-9) out.push({ code: 'PNL.FEEDVD', text: t('Besleme gerilim düşümü %{pct} > sınır %{lim}', { pct: nf(res.feed.pct, 2), lim: nf(lim, 1) }) });
  return out;
}
