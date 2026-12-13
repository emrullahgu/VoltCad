// Kural paketi "pvcomm": FV topraklama / eşpotansiyel bağlama denetimleri (GESTOPRAK, src/pv/earthing.js) ve IEC 62446-1
// devreye alma ölçüm sapmaları (GESTEST, src/pv/commissioning.js) bulgularını ortak bulgu şemasına taşır (Dalga 3, pvcomm).
// Saf mantık, DOM yok. Yalnız pvcomm kaydı olan STRING tasarımları denetlenir (project.ext.pvcomm.items[tasarım kimliği]:
// earth → topraklama denetimi, comm → ölçüm tablosu); proje değişmez. Paket src/ext/pvcomm.js tarafından kaydedilir.
// Belge: docs/features/pvcomm.md
import { findingId, registerPack, getPack } from '../rules.js';
import { analyzePvEarthing, EARTH_REFS } from '../pv/earthing.js';
import { commissioningModel, COMM_REF } from '../pv/commissioning.js';
import { analyzePvElec, normalizeElec } from '../pv/elecdesign.js';
import { t } from '../i18n.js';

/** Kod → {severity, title, clause, fix} */
export const PVC_CODES = {
  'FV.TOPRAK.KORUMA': { severity: 'error', title: t('FV çerçevesi koruyucu topraklamaya bağlı değil (sınıf I modül)'), clause: EARTH_REFS.prot, fix: t('Çerçeve ve taşıyıcı yapıyı koruma iletkenine bağlayın ya da sınıf II modül seçin') },
  'FV.TOPRAK.YKS': { severity: 'error', title: t('FV dizisi YKS\'ye bağlanmalı (ayırma mesafesi sağlanmıyor)'), clause: EARTH_REFS.lps, fix: t('Dizi metal yapısını eşpotansiyel baraya / YKS\'ye bağlayın (Tip 1 DC SPD) ya da ayırma mesafesini sağlayın') },
  'FV.TOPRAK.KESIT': { severity: 'error', title: t('FV bağlama iletkeni kesiti yetersiz'), clause: EARTH_REFS.size, fix: t('Bağlama iletkeni kesitini en küçük değere büyütün') },
  'FV.TOPRAK.FE': { severity: 'error', title: t('İşlevsel topraklı dizi galvanik ayırmasız eviricide'), clause: EARTH_REFS.fe, fix: t('Yalıtım trafolu evirici seçin ya da üreticinin kutup topraklama iznini belgeleyin') },
  'FV.TOPRAK.FECIHAZ': { severity: 'error', title: t('İşlevsel topraklama iletkeninde arıza kesme düzeni yok'), clause: EARTH_REFS.fe, fix: t('FE iletkenine sigorta, toprak arızası kesicisi ya da yüksek değerli direnç koyun') },
  'FV.TOPRAK.IZOLE': { severity: 'warning', title: t('Yüzen dizide yalıtım izleme / toprak arızası uyarısı yok'), clause: EARTH_REFS.iso, fix: t('Evirici yalıtım ölçümü özelliğini ya da ayrı yalıtım izleme cihazını öngörün') },
  'FV.TOPRAK.KAK': { severity: 'warning', title: t('Trafosuz eviricide B tipi KAK / üretici beyanı yok'), clause: EARTH_REFS.rcd, fix: t('B tipi KAK kullanın ya da eviricinin DC kaçak akım beyanını belgeleyin') },
  'FV.TOPRAK.TT': { severity: 'error', title: t('TT sistemi: RA · IΔn > UL'), clause: EARTH_REFS.tt, fix: t('Topraklama direncini düşürün ya da daha duyarlı KAK seçin') },
  'FV.TOPRAK.UTP': { severity: 'error', title: t('OG bağlantı: dokunma gerilimi UTp ile kanıtlanamadı'), clause: EARTH_REFS.mv, fix: t('Topraklama tesisini iyileştirin (ZE) ya da dokunma gerilimi hesabını (UT) girin; yöntem TOPRAKYONTEM') },
  'FV.TOPRAK.VERI': { severity: 'warning', title: t('FV OG bağlantısında UTp eğrisi doğrulanmadı / tanımsız'), clause: EARTH_REFS.mv, fix: t('TOPRAKYONTEM ile eğriyi doğrulayın ya da elle UTp girin') },
  'FV.TEST': { severity: 'warning', title: t('FV string ölçümü beklenen değerden sapıyor (> tolerans)'), clause: COMM_REF, fix: t('Ölçüm koşulunu (ışınım, modül sıcaklığı) ve string bağlantısını denetleyin; ölçümü yineleyin') },
  'FV.TEST.RISO': { severity: 'error', title: t('FV DC yalıtım direnci sınırın altında'), clause: COMM_REF, fix: t('Yalıtım hatasını (nem, kablo hasarı, konnektör) bulun; düzelttikten sonra ölçümü yineleyin') },
  'FV.TEST.POL': { severity: 'error', title: t('FV stringinde ters kutup'), clause: COMM_REF, fix: t('String kablolarının kutuplarını düzeltin; birleştirmeden önce yeniden ölçün') },
  'FV.TEST.FARK': { severity: 'warning', title: t('Aynı MPPT stringleri arasında Voc farkı'), clause: COMM_REF, fix: t('Eksik / ters modül, gölge ya da bağlantı hatası için stringi denetleyin') },
  'FV.TEST.INPUT': { severity: 'unchecked', title: t('FV devreye alma modeli hesaplanamadı'), clause: COMM_REF, fix: t('STRING tasarımını (modül, evirici, düzen) tamamlayın') },
};

const clone = (o) => { try { return structuredClone(o); } catch { return JSON.parse(JSON.stringify(o)); } };

/** pvcomm kaydı olan tasarımlar: [{design, earth, comm, elec}] (elec: GESDC ayarı ya da null) */
export function projectCommItems(project) {
  const ds = Array.isArray(project?.ext?.pvstrings?.designs) ? project.ext.pvstrings.designs : [];
  const items = project?.ext?.pvcomm?.items;
  if (!items || typeof items !== 'object') return [];
  const elec = project?.ext?.pvelec?.items || {};
  return ds.filter((d) => d && items[d.id] && typeof items[d.id] === 'object')
    .map((d) => ({ design: d, earth: items[d.id].earth || null, comm: items[d.id].comm || null, elec: elec[d.id] || null }));
}

/** Tasarımın topraklama ham bulguları (geçen ve bilgi denetimleri bulgu üretmez) */
export function earthFindings(design, earth, elecCfg = null, project = null) {
  const name = design?.name || design?.id || t('FV tasarımı');
  let r;
  try { r = analyzePvEarthing(clone(design), clone(elecCfg || {}), clone(earth || {}), { project }); }
  catch (err) { return [{ code: 'FV.TEST.INPUT', severity: 'unchecked', message: t('{name}: topraklama denetimi yapılamadı — {v1}', { name, v1: err?.message || err }), key: `${design?.id}|earth` }]; }
  const out = [];
  for (const k of r.checks) {
    if (k.ok === true || k.severity === 'info' || !PVC_CODES[k.code]) continue;
    out.push({ code: k.code, severity: k.severity, message: `${name} — ${k.message}`, clause: k.clause, key: `${design.id}|${k.code}`, data: { design: design.id } });
  }
  return out;
}

/** Tasarımın devreye alma ölçüm bulguları */
export function commFindings(design, comm, ctx = {}) {
  const name = design?.name || design?.id || t('FV tasarımı');
  let m;
  try {
    let elec = null;
    if (ctx.elecCfg) { try { elec = analyzePvElec(clone(design), normalizeElec(clone(ctx.elecCfg)), { project: ctx.project }); } catch { elec = null; } }
    m = commissioningModel({ design: clone(design), comm: clone(comm || {}), elec });
  } catch (err) { return [{ code: 'FV.TEST.INPUT', severity: 'unchecked', message: `${name}: ${err?.message || err}`, key: `${design?.id}|comm` }]; }
  if (m.errors?.length) return [{ code: 'FV.TEST.INPUT', severity: 'unchecked', message: `${name}: ${m.errors.join('; ')}`, key: `${design?.id}|input`, data: { design: design?.id } }];
  return m.findings.map((x) => ({ ...x, clause: COMM_REF }));
}

/** Bağlamın tüm pvcomm bulguları (bağlam başına bir kez) */
export function pvCommCtxFindings(ctx) {
  if (ctx._pvcF) return ctx._pvcF;
  const out = [];
  for (const it of projectCommItems(ctx?.project)) {
    const raw = [];
    if (it.earth) raw.push(...earthFindings(it.design, it.earth, it.elec, ctx.project));
    if (it.comm) raw.push(...commFindings(it.design, it.comm, { elecCfg: it.elec, project: ctx.project }));
    for (const x of raw) out.push({ ...x, id: findingId(x.code, {}, x.key), refs: { uids: [], panel: null, circuit: null, ents: [] } });
  }
  ctx._pvcF = out;
  return out;
}

export const PV_COMM_PACK = {
  id: 'pvcomm', name: t('FV topraklama ve devreye alma testleri'), version: '1', source: 'pv',
  desc: t('GESTOPRAK / GESTEST bulguları: çerçeve koruyucu topraklama, YKS eşpotansiyeli, bağlama kesiti, işlevsel topraklama, KAK, TT, OG UTp; IEC 62446-1 Kategori 1 ölçümlerinde Voc / Isc sapması (> %5), yalıtım direnci, kutup'),
  rules: Object.entries(PVC_CODES).map(([code, x]) => ({
    code, scope: 'project', severity: x.severity, clause: x.clause, fix: x.fix, title: x.title,
    check: (t, ctx) => pvCommCtxFindings(ctx).filter((f) => f.code === code),
  })),
};

/** Paketi yerleşik olarak kaydeder (yinelenen çağrı zararsız) */
export function registerPvCommPack() {
  const cur = getPack(PV_COMM_PACK.id);
  if (!(cur && cur.builtin && cur.rules === PV_COMM_PACK.rules)) registerPack({ ...PV_COMM_PACK, builtin: true });
  return PV_COMM_PACK.id;
}
