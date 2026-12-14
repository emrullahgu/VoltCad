// Kural paketi "faultsim": ağ çapında arıza / seçicilik taraması bulguları (ARIZA.SECICILIK, ARIZA.ACMAYOK, ARIZA.VERI).
// Saf mantık, DOM yok. Tarama src/net/faultsim.js scanFaults ile yapılır; paket src/ext/faultsim.js tarafından bir sonuç
// sağlayıcısıyla kaydedilir (faultRulePack(get)). Sağlayıcı null döndürürse (çalışma kurulmamış ya da kural kapalı) bulgu
// üretilmez. Proje DEĞİŞMEZ. Belge: docs/features/faultsim.md
import { findingId, registerPack, getPack } from '../rules.js';
import { FAULT_CODES } from '../net/faultsim.js';
import { t } from '../i18n.js';

export const FAULTSIM_PACK_ID = 'faultsim';

/** Bağlam başına tek tarama (önbellek) */
function ctxFindings(ctx, get) {
  if (ctx._fsF) return ctx._fsF;
  let S = null;
  try { S = typeof get === 'function' ? get(ctx) : null; } catch { S = null; }
  ctx._fsF = (S?.findings || []).map((f) => ({ ...f, id: findingId(f.code, f.refs, f.key) }));
  return ctx._fsF;
}

/**
 * Paket tanımı.
 * @param {(ctx) => {findings: object[]}|null} get tarama sonucu sağlayıcısı (scanFaults çıktısı)
 */
export function faultRulePack(get) {
  return {
    id: FAULTSIM_PACK_ID, name: t('Arıza simülasyonu ve seçicilik'), version: '1', source: 'faultsim',
    desc: t('ARIZA.SECICILIK (üst kademe de açıyor), ARIZA.ACMAYOK (arızayı hiçbir koruma açmıyor), ARIZA.VERI (eksik veri) — ARIZASIM ağ taraması'),
    rules: Object.entries(FAULT_CODES).map(([code, x]) => ({
      code, scope: 'project', severity: x.severity, clause: x.clause, fix: x.fix, title: x.title, fixCmd: 'ARIZASIM',
      check: (t, ctx) => ctxFindings(ctx, get).filter((f) => f.code === code),
    })),
  };
}

/** Paketi kaydeder (yinelenen çağrı zararsız; sağlayıcı değişirse paket yenilenir) */
export function registerFaultPack(get) {
  const cur = getPack(FAULTSIM_PACK_ID);
  if (cur && cur._get === get) return FAULTSIM_PACK_ID;
  registerPack({ ...faultRulePack(get), builtin: true, _get: get });
  return FAULTSIM_PACK_ID;
}
