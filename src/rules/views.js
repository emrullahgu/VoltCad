// Eski diyalogların bulgu görünümleri — saf mantık, DOM yok.
// NETDENETIM (src/ext/impact.js) bağlantı grafiği bulgularını doğrudan G.issues'tan değil, kural motorunun "net" paketiyle
// aynı dönüşümden (src/rules/net.js netIssueToFinding + src/rules.js makeFinding) alır: kod, şiddet, öneri, kararlı kimlik
// ve çizim başvuruları MESAJLAR paletindekiyle aynıdır. Belge: docs/features/findings.md
import { makeFinding, getPack, SEVERITY_TR, countFindings } from '../rules.js';
import { netIssueToFinding } from './net.js';

/**
 * Bağlantı grafiğinin bulguları (şemalı). Sıra G.issues sırasıdır (grafik bulgu sırası korunur).
 * @param {object} G buildNetGraph sonucu
 * @param {{ignored?: Set|Map|object}} o yok sayma deposu (MESAJLAR ile ortak) → state 'ignored'
 */
export function netFindings(G, { ignored = null } = {}) {
  if (!G?.issues) return [];
  const pack = getPack('net') || { id: 'net', source: 'net' };
  const rule = pack.rules?.find((r) => r.code === 'NET') || { code: 'NET' };
  const isIgn = (id) => !!ignored && (ignored instanceof Set || ignored instanceof Map ? ignored.has(id) : Object.prototype.hasOwnProperty.call(ignored.items || ignored, id));
  return G.issues.map((i) => {
    const f = makeFinding(netIssueToFinding(G, i), rule, pack);
    if (isIgn(f.id)) f.state = 'ignored';
    return f;
  });
}

/** Diyalog başlığı için sayım (yalnız açık bulgular, şiddete göre) */
export function findingSummary(list) {
  const c = countFindings(list);
  const parts = [];
  for (const k of ['error', 'dimfail', 'warning', 'info', 'unchecked']) if (c[k]) parts.push(`${c[k]} ${SEVERITY_TR[k].toLocaleLowerCase('tr')}`);
  return { counts: c, text: parts.join(', ') };
}
