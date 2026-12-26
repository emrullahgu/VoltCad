// Bayat aydınlatma sonuçları: çizime yazılan yazılar (YUZEYHESAP, FOTOMETRİ, UGRNOKTA, DISALAN, ARMYERLES özeti) hesabın yapıldığı
// ana aittir; armatür, oda ya da tip sonradan değişirse MESAJLAR paletinde listelenir. Denetim her modülün kendi dosyasındadır.
import { registerPack, getPack } from '../rules.js';
import { getHost } from '../ext-api.js';
import { _internal as LC } from './lightcalc.js';
import { freshRuns } from './photometry.js';
import { staleLabels } from './lightauto.js';
import { outdoorStale } from './outdoor.js';
import { t } from '../i18n.js';

/** Bayat sonuçlar: [{cmd, name, why, uid?}] */
export function staleLight(doc = getHost()?.modelDoc || getHost()?.doc, ext = getHost()?.project?.()?.ext || {}) {
  const out = [];
  if (!doc?.items) return out;
  for (const r of LC.freshResults(doc, t)) if (r.stale && !r.parent) out.push({ cmd: 'YUZEYHESAP', name: r.name, why: r.stale, uid: r.uid });
  for (const [cmd, runs] of [['FOTOMETRI', ext.photometry?.runs], ['UGRNOKTA', ext.ugr?.runs]]) for (const r of freshRuns(runs, doc, t)) if (r.stale) out.push({ cmd, name: r.name, why: r.stale });
  for (const [cmd, runs] of [['DISALAN', ext.outdoor?.runs], ['ISIKKIRLILIGI', ext.outdoor?.obtr]]) for (const r of runs || []) { const why = outdoorStale(r, doc, t); if (why) out.push({ cmd, name: r.name, why, uid: r.src?.uid }); }
  for (const x of staleLabels(doc)) out.push({ cmd: 'ARMYERLES', ...x });
  return out;
}
const PACK = {
  id: 'aydinlatma-guncel', name: t('Aydınlatma sonuçlarının güncelliği'), version: '1', source: 'lightstale',
  desc: t('Armatür, tip, oda ya da bakım faktörü değiştikten sonra yeniden hesaplanmamış aydınlatma sonuçları ve plandaki özet yazıları'),
  rules: [{
    code: 'AYDG.BAYAT', scope: 'project', severity: 'warning', title: t('Bayat aydınlatma sonucu'),
    check: (_, ctx) => (ctx?.doc ? staleLight(ctx.doc, ctx.project?.ext || {}).map((x) => ({
      severity: 'warning', key: `${x.cmd}|${x.uid || x.name}`, refs: { uids: x.uid ? [x.uid] : [] },
      message: t('{cmd} — {name}: BAYAT, {why}; çizimdeki yazı ve kayıtlı sonuç eski', x), fix: t('{cmd} ile yeniden hesaplayın', { cmd: x.cmd }),
    })) : []),
  }],
};
try { if (!getPack(PACK.id)) registerPack(PACK); } catch (err) { console.warn('Aydınlatma güncellik paketi', err); }
