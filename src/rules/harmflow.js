// Kural paketi "harmflow": ağ çapında harmonik çalışmasının (HARMONIKAG, src/net/harmflow.js) bulgularını ortak bulgu şemasına
// (src/rules.js, SIMARIS/EPLAN araştırması §4.3) taşır — saf mantık, DOM yok. Paket src/ext/harmflow.js tarafından kaydedilir.
// Hesap yalnız proje eklenti verisi (project.ext.harmflow) varsa yapılır: kullanıcı HARMONIKAG'ı hiç açmadıysa bulgu üretilmez.
// Belge: docs/features/harmflow.md
import { buildNetModel } from '../net/model.js';
import { runHarmonicStudy, normalizeHfSettings } from '../net/harmflow.js';
import { findingId } from '../rules.js';
import { t } from '../i18n.js';

/** Bulgu kodları: şiddet, başlık, madde, öneri */
export const HFLOW_CODES = {
  'HFLOW.THDV': { severity: 'error', title: t('Bara THDv sınırı aşılıyor (ağ harmonik akışı)'), clause: t('IEEE 519-2022 5.1, Tablo 1'), fix: t('Harmonik akımlarını azaltın (filtre, çok darbeli sürücü) ya da kaynak empedansını düşürün') },
  'HFLOW.VH': { severity: 'error', title: t('Bireysel gerilim harmoniği sınırı aşılıyor'), clause: t('IEEE 519-2022 5.1, Tablo 1'), fix: t('İlgili mertebeye ayarlı filtre ekleyin ya da rezonansı kaydırın') },
  'HFLOW.PLAN': { severity: 'warning', title: t('IEC TR 61000-3-6 planlama seviyesi aşılıyor (OG / YG bara)'), clause: t('IEC TR 61000-3-6:2008 gösterge planlama seviyeleri'), fix: t('Şebeke işletmecisinin planlama seviyelerini girin; emisyonu azaltın') },
  'HFLOW.TDD': { severity: 'error', title: t('PCC TDD sınırı aşılıyor'), clause: t('IEEE 519-2022 5.2, Tablo 2'), fix: t('IL (en büyük talep akımı) değerini doğrulayın; filtre ya da düşük bozulmalı sürücü kullanın') },
  'HFLOW.IH': { severity: 'error', title: t('PCC bireysel akım harmoniği sınırı aşılıyor'), clause: t('IEEE 519-2022 5.2, Tablo 2'), fix: t('İlgili mertebeye ayarlı filtre ya da aktif filtre kullanın') },
  'HFLOW.RES': { severity: 'warning', title: t('Paralel rezonans akım bulunan harmoniğe yakın (frekans taraması)'), clause: t('Sürüş noktası empedansı |Zkk(h)| tepe noktası; ±%10 yakınlık proje kabulü'), fix: t('Reaktörlü (filtreli) kademe kullanın ya da kademe gücünü / reaktör oranını değiştirin') },
  'HFLOW.CAPDUTY': { severity: 'error', title: t('Kondansatör görev sınırı aşılıyor (Vrms / Vtepe / Irms / kvar)'), clause: t('IEEE 18-2012 sürekli sınırlar; IEEE 1531-2020'), fix: t('Daha yüksek anma gerilimli kondansatör seçin ya da filtre ayarını değiştirin') },
  'HFLOW.EMIS': { severity: 'error', title: t('PCC emisyonu aşama 2 tahsisini aşıyor'), clause: t('IEC TR 61000-3-6:2008 aşama 2, OG madde 8.2 / YG-ÇYG madde 9.2 (E_Uhi = G_h·(Si/St)^(1/α), E_Ihi = E_Uhi/Z_h)'), fix: t('Emisyonu azaltın (filtre) ya da işletmeciyle aşama 3 değerlendirmesi yapın') },
  'HFLOW.EMISLV': { severity: 'unchecked', title: t('Emisyon tahsisi yapılmadı: PCC AG (OG/YG PCC gerekir)'), clause: t('IEC TR 61000-3-6:2008 aşama 2 (OG madde 8.2) — AG PCC kapsam dışı'), fix: t('OG şebeke / trafo OG barasını PCC olarak modelleyin ya da AG için işletmeci sınırlarını kullanın') },
  'HFLOW.EMISX': { severity: 'warning', title: t('Üst şebekeden aktarılan pay planlama seviyesini dolduruyor (G_h = 0)'), clause: t('IEC TR 61000-3-6:2008 aşama 2 küresel katkı'), fix: t('T_hUS ve üst şebeke planlama seviyesini işletmeciyle doğrulayın') },
  'HFLOW.VERI': { severity: 'unchecked', title: t('Harmonik sınırları kontrol edilemedi: dal ya da yük verisi eksik'), clause: t('IEEE 519-2022 5.1, Tablo 1'), fix: t('Kablo boyunu, kesitini, bara kanalı X′ değerini ve yüklerin gücünü / cos φ değerini girin') },
  'HFLOW.SINIR': { severity: 'unchecked', title: t('Harmonik sınırı kontrol edilemedi: sınır değeri ya da IL yok'), clause: t('IEEE 519-2022 5.1, Tablo 1'), fix: t('HARMONIKAG sekmesinde sınır profilini ve IL değerini girin') },
  'HFLOW.INPUT': { severity: 'unchecked', title: t('Ağ harmonik çalışması hesaplanamadı'), clause: '', fix: t('HARMONIKAG sekmesinde ağ ve spektrum verisini denetleyin') },
};
const MAP = { thdv: 'HFLOW.THDV', vh: 'HFLOW.VH', plan: 'HFLOW.PLAN', tdd: 'HFLOW.TDD', ih: 'HFLOW.IH', res: 'HFLOW.RES', capDuty: 'HFLOW.CAPDUTY', emission: 'HFLOW.EMIS', emisExhausted: 'HFLOW.EMISX', emisLv: 'HFLOW.EMISLV', cableMissing: 'HFLOW.VERI', noLimit: 'HFLOW.SINIR' };

/** Çalışma sonucu → ham bulgular (bulgu kimliği: kod + düğüm; çizim nesnesinden bağımsız) */
export function harmflowFindings(S, { panelRefs = null } = {}) {
  const out = [];
  for (const i of S?.issues || []) {
    const code = MAP[i.code];
    if (!code) continue;
    const node = (i.ids || [])[0] || '';
    const panel = node.startsWith('P:') ? node.slice(2) : null;
    const key = i.data?.std ? `${node}:${i.data.std}` : node; // aynı barada birden çok standart: ayrı bulgu
    const ents = panel && typeof panelRefs === 'function' ? panelRefs(panel) : [];
    const refs = { uids: [], panel, circuit: null, ents };
    out.push({ code, severity: HFLOW_CODES[code].severity, message: t('Harmonik ağ: {text}', { text: i.text }), key, refs, id: findingId(code, { panel }, key), data: i.data ?? null });
  }
  return out;
}

let studyProvider = null;
/**
 * Arayüz katmanının (src/ext/harmflow.js) çalıştırıcısını kaydeder: sekmeyle aynı girdiler (kablo kataloğu, HARMONIK 'ext'
 * spektrumları, YUKAKISI sonucu) ve aynı önbellek — kural bulguları sekmeyle tutarlı olur. fn({project, list, source, doc,
 * settings}) → çalışma | null (null → saf yedek). null verilirse kayıt kaldırılır.
 */
export function setHarmflowStudyProvider(fn) { studyProvider = typeof fn === 'function' ? fn : null; }

/** Bağlamdan çalışma (bağlam başına bir kez); proje harmflow verisi yoksa null */
export function harmflowCtxStudy(ctx) {
  if (ctx._hflow !== undefined) return ctx._hflow;
  const P = ctx?.project;
  const st = P?.ext?.harmflow;
  if (!st || typeof st !== 'object') return (ctx._hflow = null);
  if (studyProvider) {
    try {
      const S = studyProvider({ project: P, list: ctx.list(), source: P.source || null, doc: ctx.doc ?? null, settings: normalizeHfSettings(st) });
      if (S) return (ctx._hflow = S);
    } catch (err) { return (ctx._hflow = { error: err }); }
  }
  try {
    const project = { list: ctx.list(), source: P.source || null };
    const M = buildNetModel({ project, graph: ctx.doc ? ctx.net() || null : null, net: ctx.doc?.net ?? null });
    ctx._hflow = runHarmonicStudy({ M, settings: st, lfSettings: P.ext?.loadflow || {}, panelRes: (ctx.netPanels || ctx.panels)() || null });
  } catch (err) { ctx._hflow = { error: err }; }
  return ctx._hflow;
}

/** Bağlam bulguları (önbellekli) */
export function harmflowCtxFindings(ctx) {
  if (ctx._hflowF) return ctx._hflowF;
  const S = harmflowCtxStudy(ctx);
  let out = [];
  if (S?.error) out = [{ code: 'HFLOW.INPUT', severity: 'unchecked', message: t('Ağ harmonik çalışması hesaplanamadı: {v1}', { v1: S.error?.message || S.error }), key: 'calc', id: findingId('HFLOW.INPUT', {}, 'calc') }];
  else if (S) out = harmflowFindings(S, { panelRefs: (p) => { try { return ctx.panelRefs(p).slice(0, 2000); } catch { return []; } } });
  ctx._hflowF = out;
  return out;
}

export const HFLOW_PACK = {
  id: 'harmflow', name: t('Ağ harmonik akışı'), version: '1', source: 'pq',
  desc: t('HARMONIKAG bulguları: bara THDv / bireysel gerilim (IEEE 519), IEC TR 61000-3-6 planlama, PCC TDD, rezonans, kondansatör görevi, emisyon tahsisi'),
  rules: Object.entries(HFLOW_CODES).map(([code, d]) => ({
    code, scope: 'project', severity: d.severity, clause: d.clause, fix: d.fix, title: d.title,
    check: (t, ctx) => harmflowCtxFindings(ctx).filter((x) => x.code === code),
  })),
};
