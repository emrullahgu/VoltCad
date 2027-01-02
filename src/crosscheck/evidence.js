// Çapraz kontrol — okumanın kendi içinde tutarlılığı: imkânsız çıkan sütun "okunamadı" olur (birim ya da sütun yanlış anlaşılmıştır).
// Bunlar okumanın KANITIDIR, tasarım hakkında karar değildir: tek satırdaki aykırılık hiçbir şeyi değiştirmez. Saf mantık, DOM yok.
// Belge: docs/arastirma/2026-12-28-capraz-kontrol.md
import { CERTAIN, PROBABLE, UNREADABLE } from './values.js';

/** Kesitin taşıyabileceği akımın cömert üst sınırı (A): bunun üstü tek satırda hata olabilir, çoğunlukta yanlış okumadır */
const LIMIT = [[0.75, 16], [1, 20], [1.5, 32], [2.5, 40], [4, 63], [6, 80], [10, 100], [16, 160], [25, 200], [35, 250], [50, 315], [70, 400], [95, 400], [120, 500], [150, 630], [185, 630], [240, 800], [300, 1000], [400, 1250], [500, 1600], [630, 2000]];
const limit = (S) => LIMIT.find(([s]) => s >= S)?.[1] ?? Infinity;
const drop = (q) => (q ? { ...q, v: null, conf: UNREADABLE, why: 'doubtful' } : q);

const doubt = (q) => (q?.conf === CERTAIN ? { ...q, conf: PROBABLE } : q);

/** Belgenin sütunlarını tartar; gerekirse değerleri okunamadıya çevirir. En az üç satırın çoğunluğu imkânsızsa */
export function weigh(D) {
  const rows = D.rows.filter((r) => !r.spare), many = (list, bad) => list.length >= 3 && list.filter(bad).length > list.length / 2;
  // "B16, C20 …" sütununda ampersiz "3x1,5": yanlış sütuna düşmüş kablo yazısı olabilir
  const In = rows.filter((r) => r.breaker?.v), odd = (r) => !r.breaker.v.curve && /^\s*\d\s*[xX×]\s*\d+(?:[.,]\d+)?\s*$/.test(r.breaker.text || '');
  if (In.length >= 3 && In.filter((r) => r.breaker.v.curve).length > In.length / 2) for (const r of In) if (odd(r)) r.breaker = drop(r.breaker);
  // şalterlerin çoğu "1xB16" gibi yazılmışken yalın sayı güç ya da boy sütunundan kaymıştır; birden çok değeri birleşmiş yazı onay ister
  const full = (r) => r.breaker.v.curve || /[0-9] *A(?![A-Z])|[xX×/]/i.test(r.breaker.text || '');
  if (In.length >= 3 && In.filter((r) => r.breaker.v && full(r)).length > In.length / 2) for (const r of In) {
    if (r.breaker.v && !full(r)) r.breaker = drop(r.breaker);
  }
  for (const r of D.rows) if (r.breaker?.v && /^ *[0-9]{3,} +[0-9]/.test(r.breaker.text || '')) r.breaker = doubt(r.breaker);
  // "2 Ofis prizleri": numara adla aynı hücrede kalmış; numarası okunmadıysa ad, başka numara okunduysa numara da onay ister
  const lead = (r) => /^ *([0-9]{1,3})(?: *[.):–-] *| +)[^ 0-9]/.exec(r.desc?.v || '')?.[1], mixed = rows.filter((r) => lead(r));
  const clash = mixed.filter((r) => r.no?.v != null && +lead(r) !== +String(r.no.v).replace(/^[^0-9]+/, ''));
  for (const r of rows) if (r.no?.v == null && (lead(r) || /^[ 0-9.]+$/.test(r.desc?.v || ''))) r.desc = doubt(r.desc);
  if (clash.length >= 3) for (const r of clash) { r.no = doubt(r.no); r.desc = doubt(r.desc); }
  const IS = rows.filter((r) => r.breaker?.v?.In && r.cable?.v?.S);
  if (many(IS, (r) => r.breaker.v.In > limit(r.cable.v.S) * (r.cable.v.n || 1))) for (const r of rows) { r.breaker = drop(r.breaker); r.cable = drop(r.cable); }
  const PI = rows.filter((r) => r.breaker?.v?.In && r.P?.v > 0), cap = (r) => (r.phase?.v?.n === 1 ? 0.24 : 0.7) * r.breaker.v.In;
  if (many(PI, (r) => r.P.v > cap(r) * 1.3) || many(PI, (r) => r.P.v < cap(r) * 0.002)) for (const r of rows) r.P = drop(r.P);
  // birimi yazmayan güç sütunu: satırların toplamı birimli yazılmış toplama eşitse birim doğrulanmıştır; bin kat ayrıysa yanlıştır
  const P = rows.filter((r) => r.P), total = D.sumP;
  if (P.length >= 2 && total?.v > 0 && P.every((r) => r.P.v != null)) {
    const sum = P.reduce((a, r) => a + r.P.v, 0), q = sum / total.v;
    if (Math.abs(q - 1) < 0.005) { if (total.conf === CERTAIN) for (const r of P) if (r.P.conf === PROBABLE && !r.P.merged) r.P = { ...r.P, conf: CERTAIN }; } else if (Math.abs(q - 1000) < 20 || Math.abs(q * 1000 - 1) < 0.02) for (const r of P) r.P = drop(r.P);
  }
  return D;
}
