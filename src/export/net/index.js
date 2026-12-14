// Ağ dışa aktarıcı giriş noktası (Dalga 2e-3): tek çekirdek (core.js vcnet) → OpenDSS / pandapower / MATPOWER / vcnet JSON.
// Saf mantık, DOM yok. Arayüz: src/ext/netsolver.js (AGEXPORT) · Belge: docs/features/netsolver.md
import { buildVcnet, vcnetJson, vcnetSummary } from './core.js';
import { toDss } from './dss.js';
import { toPandapower } from './pandapower.js';
import { toMatpower } from './matpower.js';
import { runLoadFlow, solveLoadFlow, summarize, LF_SOLVERS } from '../../net/loadflow.js';
import { t, tOut } from '../../i18n.js';

/** Biçimler: anahtar → {label, ext, mime, write(vcnet, opts)} */
export const NET_FORMATS = {
  dss: { label: t('OpenDSS betiği (.dss)'), ext: 'dss', mime: 'text/plain', write: (V, o) => toDss(V, o) },
  pandapower: { label: t('pandapower Python betiği (.py)'), ext: 'py', mime: 'text/x-python', write: (V) => toPandapower(V) },
  matpower: { label: 'MATPOWER case (.m)', ext: 'm', mime: 'text/plain', write: (V, o) => toMatpower(V, o) },
  vcnet: { label: t('vcnet ara model (.json)'), ext: 'json', mime: 'application/json', write: (V) => vcnetJson(V) },
};
/** Komut satırı / arayüz takma adları */
export const FORMAT_ALIASES = { DSS: 'dss', OPENDSS: 'dss', PANDAPOWER: 'pandapower', PP: 'pandapower', PY: 'pandapower', MATPOWER: 'matpower', M: 'matpower', MPC: 'matpower', VCNET: 'vcnet', JSON: 'vcnet' };
export const formatKey = (s) => NET_FORMATS[String(s || '').toLowerCase()] ? String(s).toLowerCase() : FORMAT_ALIASES[String(s || '').toUpperCase()] || null;

/**
 * Ağ modelinden vcnet: işletme modu + yük akışı ayarları (aynı ağ, aynı empedanslar), isteğe bağlı çözüm sonuçlarıyla.
 * @param {{M, mode?, settings?, lookup?, L?: object, name?, results?: boolean, f?: number}} o
 *   L: hazır runLoadFlow çıktısı (verilmezse hesaplanır) · results: sonuçları göm (varsayılan true)
 */
export function vcnetFromModel({ M, mode = null, settings = {}, lookup = null, L = null, name = 'voltcad', results = true, f = 50 } = {}) {
  const LF = L || runLoadFlow({ M, mode, settings, lookup });
  let R = results ? LF.R : null, S = results ? LF.S : null;
  // ks (pano eşzamanlılık katsayısı) dış araçlarda yazılamaz (yükler anma değerleriyle gider): ks'li çözüm gömülürse
  // doğrulama koşumu sahte FARK bildirir, MATPOWER PV Pg'si de yazılan yüklerle uyuşmaz. Aynı ağ (aynı dallar, yükler,
  // kompanzasyon) aynı çözücüyle ks'siz yeniden çözülür ve o sonuç gömülür (core.js notu).
  if (R && R.diversity && (LF.net?.nodes || []).some((n) => Number.isFinite(+n.ks) && +n.ks > 0 && +n.ks !== 1)) {
    const st = LF.settings || {};
    R = (LF_SOLVERS[st.solver] || solveLoadFlow)(LF.net, { maxIt: st.maxIt ?? 60, tol: st.tol ?? 1e-7, diversity: false });
    const u1 = new Map((LF.net.loads || []).filter((l) => l.conn !== '3F').map((l) => [l.node, l.Unom]));
    S = summarize(R, { vdRef: st.vdRef, U0: (k) => u1.get(k) ?? null });
  }
  const V = buildVcnet({ net: LF.net, R, S, name, f, mode: LF.mode?.name || LF.mode?.id || null });
  if (R && R !== LF.R) V.notes.push(tOut('Gömülü VoltCAD sonuçları bu ağın ks uygulanmadan yeniden çözümüdür; YUKAKISI (ks bara girişinde) sonuçlarından farklıdır.'));
  return V;
}

/**
 * Dışa aktarım: biçim + vcnet → {text, ext, mime, label}
 * @param {string} fmt 'dss' | 'pandapower' | 'matpower' | 'vcnet' (takma adlar FORMAT_ALIASES)
 */
export function exportNet(fmt, V, opts = {}) {
  const k = formatKey(fmt);
  if (!k) throw new Error(t('Bilinmeyen ağ dışa aktarım biçimi: {fmt}', { fmt }));
  const F = NET_FORMATS[k];
  return { key: k, text: F.write(V, opts), ext: F.ext, mime: F.mime, label: F.label };
}

export { buildVcnet, vcnetSummary, vcnetJson, toDss, toPandapower, toMatpower };
