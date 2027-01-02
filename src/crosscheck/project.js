// Çapraz kontrol — PANO proje verisi, çizimden okunan belgelerle aynı biçimde (satırlar, ana şalter, besleme). Saf mantık, DOM yok.
// Hesap yapılmaz, programın kendi sonucu (computeProject) alınır. Belge: docs/arastirma/2026-12-28-capraz-kontrol.md
import { computeProject, computePanel, rcdOf, mainRcdLabel } from '../panel.js';
import { cableShown } from '../cabletext.js';
import { rowDeviceText } from '../selectivity.js';
import { lacks } from '../readmark.js';
import { tOut } from '../i18n.js';
import { circuitNo, parseBreaker, parseCable, parseRcd, parseCounts, parsePhase, CERTAIN, UNREADABLE } from './values.js';

const num = (v, tol, unit) => (v != null && v !== '' && Number.isFinite(+v) ? { v: +v, text: `${+(+v).toFixed(3)} ${unit}`, conf: CERTAIN, ids: [], tol } : undefined);
const own = (v) => (v ? { ...v, ids: [] } : undefined);

/** @returns {object[]} pano başına {kind: 'project', name, rows, sumP, demand, main, mainRcd, feedCable, feedL, parent} */
export function readProject(panels, source = null) {
  const list = (panels || []).filter((p) => p?.name && Array.isArray(p.circuits));
  let R = null;
  try { R = computeProject(list, source); } catch { /* aynı adlı pano / besleme döngüsü: panolar tek tek okunur, toplam güç kullanılmaz */ }
  return list.map((pn) => {
    const res = R?.get(pn.name) || computePanel(pn), sure = !!R && !res.incomplete?.length;
    const D = { kind: 'project', name: { v: pn.name, text: pn.name, conf: CERTAIN, ids: [] }, ids: [], rows: [], rcdSeen: true };
    for (const c of res.rows) {
      const desc = String(c.desc || ''), rc = rcdOf(c), n = parseCounts(desc);
      const Q = { ids: [], spare: !!c.spare, desc: { v: desc, text: desc, conf: CERTAIN, ids: [] } };
      if (c.virtual) Q.feed = { v: String(c.no).replace(/^→/, ''), text: String(c.no), conf: CERTAIN, ids: [] };
      else { const no = circuitNo(String(c.no)); Q.no = { v: no, text: String(c.no), conf: no ? CERTAIN : UNREADABLE, ids: [] }; }
      if (+c.P > 0) Q.P = num(c.P, 0.0005, 'kW');
      Q.breaker = own(parseBreaker(rowDeviceText(c), { bare: true }));
      if (!lacks(c, 'rcd') && !(rc && (lacks(c, 'rcdIdn') || lacks(c, 'rcdType')))) Q.rcd = { v: rc ? { idn: rc.IdN, type: rc.type } : { idn: 0, type: null }, text: rc ? `${rc.IdN} mA ${rc.type}` : '-', conf: CERTAIN, ids: [] };
      Q.phase = own(parsePhase(c.phase, { column: true }));
      const cable = cableShown(c, tOut);
      if (cable && cable !== '—') Q.cable = own(parseCable(cable, { column: true }));
      if (+c.L > 0) Q.L = num(c.L, 0.0005, 'm');
      if (n.priz) Q.nPriz = own(n.priz);
      if (n.aydinlatma) Q.nLight = own(n.aydinlatma);
      D.rows.push(Q);
    }
    if (sure) { D.sumP = num(res.Pk, 0.0005, 'kW'); if (!res.ksMiss) D.demand = num(res.Pt, 0.0005, 'kW'); }
    if (+res.main > 0) D.main = own(parseBreaker(`3x${res.main} A`));
    D.mainRcd = own(mainRcdLabel(pn) ? parseRcd(mainRcdLabel(pn)) : null);
    const f = pn.feeder || {}, fc = cableShown(f, tOut);
    if (f.cable || +f.S > 0 || f.busway) D.feedCable = own(parseCable(fc, { column: true }));
    if (+f.L > 0) D.feedL = num(f.L, 0.0005, 'm');
    if (pn.parent) D.parent = { v: pn.parent, text: pn.parent, conf: CERTAIN, ids: [] };
    return D;
  });
}
