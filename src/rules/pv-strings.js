// Kural paketi "pv": FV string boyutlandırma (STRING / src/pv/strings.js) bulgularını ortak bulgu şemasına taşır (Dalga 2e-6).
// Saf mantık, DOM yok. Tasarımlar proje verisinden okunur (pano projesi ext.pvstrings.designs); proje değişmez.
// Paket src/ext/pvstrings.js tarafından kaydedilir (registerPvPack); testler doğrudan çağırabilir.
// Belge: docs/features/pvstrings.md
import { findingId, registerPack, getPack } from '../rules.js';
import { checkDesign, REFS } from '../pv/strings.js';
import { t } from '../i18n.js';

/** Kod → {severity, title, clause, fix}. Şiddet: tasarım denetimindeki varsayılan (unchecked: veri eksik) */
export const PV_CODES = {
  'PV.INPUT': { severity: 'unchecked', title: t('FV tasarımında eksik veri'), clause: REFS.std, fix: t('Modül ve evirici kaydını (STC değerleri, MPPT sınırları) tamamlayın') },
  'PV.MPPT': { severity: 'error', title: t('MPPT sayısı aşıldı'), clause: REFS.mppt, fix: t('Kullanılan MPPT sayısını eviricinin MPPT sayısına indirin ya da evirici sayısını artırın') },
  'PV.VOC.INV': { severity: 'error', title: t('String Voc,maks evirici DC gerilim sınırını aşıyor'), clause: REFS.voc, fix: t('Seri modül sayısını (Ns) azaltın; en düşük saha sıcaklığını denetleyin') },
  'PV.VOC.MOD': { severity: 'error', title: t('String Voc,maks modül sistem gerilimini aşıyor'), clause: REFS.voc, fix: t('Seri modül sayısını (Ns) azaltın ya da daha yüksek sistem gerilimli modül seçin') },
  'PV.VMP.MIN': { severity: 'warning', title: t('Sıcakta Vmp MPPT alt sınırının altında'), clause: REFS.mppt, fix: t('Seri modül sayısını (Ns) artırın') },
  'PV.VMP.MAX': { severity: 'warning', title: t('Soğukta Vmp MPPT üst sınırının üstünde'), clause: REFS.mppt, fix: t('Seri modül sayısını (Ns) azaltın') },
  'PV.VSTART': { severity: 'info', title: t('String gerilimi başlama geriliminin altında'), clause: REFS.mppt, fix: t('Seri modül sayısını (Ns) artırın') },
  'PV.ISC': { severity: 'error', title: t('MPPT kısa devre akımı sınırı aşıldı'), clause: REFS.iscmax, fix: t('MPPT başına paralel string sayısını (Np) azaltın') },
  'PV.IMP': { severity: 'warning', title: t('MPPT işletme akımı sınırı aşıldı (akım sınırlama)'), clause: REFS.mppt, fix: t('MPPT başına paralel string sayısını (Np) azaltın') },
  'PV.INPUTS': { severity: 'error', title: t('MPPT giriş sayısı yetersiz'), clause: REFS.mppt, fix: t('Stringleri diğer MPPT\'lere dağıtın ya da harici birleştirme kullanın') },
  'PV.REV': { severity: 'warning', title: t('String aşırı akım (ters akım) koruması gerekli'), clause: REFS.ocpr, fix: t('String sigortası (gPV) öngörün ya da paralel string sayısını azaltın (DC koruma: Dalga 2e-7)') },
  'PV.DCAC': { severity: 'warning', title: t('DC/AC oranı hedef aralık dışında'), clause: REFS.dcac, fix: t('Modül sayısını ya da evirici gücünü değiştirin') },
  'PV.PDC': { severity: 'warning', title: t('Evirici en büyük DC gücü aşıldı'), clause: REFS.mppt, fix: t('Evirici başına modül sayısını azaltın') },
  'PV.KI': { severity: 'warning', title: t('K_I 1,25\'ten küçük girildi'), clause: REFS.iscmax, fix: t('K_I ≥ 1,25 girin') },
};

const clone = (o) => { try { return structuredClone(o); } catch { return JSON.parse(JSON.stringify(o)); } };

/** Projedeki tasarımlar (proje ext.pvstrings.designs) */
export function projectDesigns(project) {
  const x = project?.ext?.pvstrings;
  return x && typeof x === 'object' && Array.isArray(x.designs) ? x.designs : [];
}

/**
 * Tek tasarımın ham bulguları (geçen denetimler bulgu üretmez; info yalnız başarısızsa).
 * @returns {{code, severity, message, key, data}[]}
 */
export function designFindings(design) {
  const name = design?.name || design?.id || t('FV tasarımı');
  let r;
  try { r = checkDesign(clone(design)); } catch (err) { return [{ code: 'PV.INPUT', severity: 'unchecked', message: t('{name}: hesaplanamadı — {v1}', { name, v1: err?.message || err }), key: `${design?.id}|calc` }]; }
  if (r.errors.length) return [{ code: 'PV.INPUT', severity: 'unchecked', message: `${name}: ${r.errors.join('; ')}`, key: `${design?.id}|input`, data: { design: design?.id } }];
  const out = [];
  for (const c of r.checks) {
    if (c.ok === true) continue;
    if (!PV_CODES[c.code]) continue;
    out.push({
      code: c.code, severity: c.severity, message: `${name} — ${c.message}`, clause: c.clause,
      key: `${design.id}|${c.code}|${c.mppt ?? ''}`, data: { design: design.id, mppt: c.mppt, value: c.value, limit: c.limit, unit: c.unit },
    });
  }
  return out;
}

/** Bağlamın tüm FV bulguları (bağlam başına bir kez) */
export function pvCtxFindings(ctx) {
  if (ctx._pvF) return ctx._pvF;
  const out = [];
  for (const d of projectDesigns(ctx?.project)) {
    for (const x of designFindings(d)) out.push({ ...x, id: findingId(x.code, {}, x.key), refs: { uids: [], panel: null, circuit: null, ents: [] } });
  }
  ctx._pvF = out;
  return out;
}

export const PV_PACK = {
  id: 'pv', name: t('FV string boyutlandırma'), version: '1', source: 'pv',
  desc: t('STRING tasarımlarının bulguları: Voc,maks (evirici / modül), MPPT penceresi, ISC MAX = K_I·ISC STC, ters akım (Np), DC/AC oranı (IEC 62548-1:2023, IEC 60364-7-712)'),
  rules: Object.entries(PV_CODES).map(([code, x]) => ({
    code, scope: 'project', severity: x.severity, clause: x.clause, fix: x.fix, title: x.title,
    check: (t, ctx) => pvCtxFindings(ctx).filter((f) => f.code === code),
  })),
};

/** Paketi yerleşik olarak kaydeder (yinelenen çağrı zararsız) */
export function registerPvPack() {
  const cur = getPack(PV_PACK.id);
  if (!(cur && cur.builtin && cur.rules === PV_PACK.rules)) registerPack({ ...PV_PACK, builtin: true });
  return PV_PACK.id;
}
