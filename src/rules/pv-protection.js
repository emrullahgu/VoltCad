// Kural paketi "pvprot": FV DC kablo, DC koruma (gPV, alt dizi, yük ayırıcı, birleştirici kutu), DC / AC SPD ve evirici AC çıkışı
// (GESDC / src/pv/elecdesign.js) bulgularını ortak bulgu şemasına taşır (Dalga 2e-7). Saf mantık, DOM yok.
// Yalnız GESDC ayarı olan STRING tasarımları denetlenir (project.ext.pvelec.items[tasarım kimliği]); proje değişmez.
// Paket src/ext/pvelec.js tarafından kaydedilir (registerPvProtPack); testler doğrudan çağırabilir. Belge: docs/features/pvelec.md
import { findingId, registerPack, getPack } from '../rules.js';
import { sldDrift, SLD_STALE } from '../pv/sld.js';
import { analyzePvElec, lpsFromProject, PROT_REFS, CABLE_REFS, SPD_REFS, AC_REFS } from '../pv/elecdesign.js';
import { t } from '../i18n.js';

/** Kod → {severity, title, clause, fix} */
export const PVE_CODES = {
  'PVE.INPUT': { severity: 'unchecked', title: t('FV elektrik tasarımında eksik veri'), clause: PROT_REFS.ocpr, fix: t('STRING tasarımını (modül, evirici, düzen) tamamlayın') },
  'PVE.STR.IZ': { severity: 'error', title: t('String kablosu akım taşıma yetersiz'), clause: CABLE_REFS.iz, fix: t('String kablo kesitini büyütün ya da string koruması (gPV) öngörün') },
  'PVE.STR.VD': { severity: 'warning', title: t('String kablosu gerilim düşümü sınırı aşıldı'), clause: CABLE_REFS.vd, fix: t('Kesiti büyütün ya da kablo boyunu kısaltın') },
  'PVE.STR.LEN': { severity: 'warning', title: t('String kablosu boyu çizimdekinden kısa girilmiş'), clause: CABLE_REFS.vd, fix: t('GESDC penceresinde string kablosu uzunluğunu çizimdeki en uzun hatta göre girin') },
  'PVE.MAIN.IZ': { severity: 'error', title: t('Ana DC kablosu akım taşıma yetersiz'), clause: CABLE_REFS.iz, fix: t('Ana DC kablo kesitini büyütün ya da alt dizi koruması öngörün') },
  'PVE.MAIN.VD': { severity: 'warning', title: t('Ana DC kablosu gerilim düşümü sınırı aşıldı'), clause: CABLE_REFS.vd, fix: t('Kesiti büyütün ya da birleştirici kutuyu eviriciye yaklaştırın') },
  'PVE.VD.TOTAL': { severity: 'warning', title: t('DC toplam gerilim düşümü sınırı aşıldı'), clause: CABLE_REFS.vd, fix: t('String / ana kablo kesitlerini büyütün') },
  'PVE.FUSE.NEED': { severity: 'error', title: t('String aşırı akım koruması (gPV) gerekli'), clause: PROT_REFS.ocpr, fix: t('gPV string sigortası öngörün ya da paralel string sayısını azaltın') },
  'PVE.FUSE.WIN': { severity: 'error', title: t('gPV sigorta anma değeri aralık dışında'), clause: PROT_REFS.fuse, fix: t('Sigorta anma akımını 1,5·Isc … 2,4·Isc ve ≤ I_MOD_MAX_OCPR aralığından seçin') },
  'PVE.FUSE.UN': { severity: 'error', title: t('gPV sigorta anma gerilimi yetersiz'), clause: PROT_REFS.fuse, fix: t('Anma gerilimi Voc,maks değerinden büyük gPV sigorta seçin') },
  'PVE.BOX.NEED': { severity: 'error', title: t('Birleştirici kutu gerekli'), clause: PROT_REFS.box, fix: t('Birleştirici kutu öngörün ya da stringleri MPPT girişlerine dağıtın') },
  'PVE.SUB.NEED': { severity: 'error', title: t('Alt dizi aşırı akım koruması gerekli'), clause: PROT_REFS.sub, fix: t('Alt dizi koruması öngörün ya da ana kablo kesitini ters akıma göre büyütün') },
  'PVE.SUB.WIN': { severity: 'error', title: t('Alt dizi koruma anma değeri aralık dışında'), clause: PROT_REFS.sub, fix: t('Anma akımını ISC MAX,alt … min(2,4·ISC,alt, Iz′) aralığından seçin') },
  'PVE.SUB.INFO': { severity: 'info', title: t('İkiden fazla paralel alt dizi'), clause: PROT_REFS.sub, fix: t('Koruma düzenini standart metniyle doğrulayın') },
  'PVE.SW.UE': { severity: 'error', title: t('DC yük ayırıcı anma gerilimi yetersiz'), clause: PROT_REFS.sw, fix: t('Ue ≥ Voc,maks olan DC (DC-PV) yük ayırıcı seçin') },
  'PVE.SW.IE': { severity: 'error', title: t('DC yük ayırıcı anma akımı yetersiz'), clause: PROT_REFS.sw, fix: t('Ie ≥ Np·ISC MAX olan yük ayırıcı seçin') },
  'PVE.SW.DATA': { severity: 'unchecked', title: t('DC yük ayırıcı değerleri girilmedi'), clause: PROT_REFS.sw, fix: t('Ayırıcının Ue / Ie değerlerini girin') },
  'PVE.SPD.MISSING': { severity: 'warning', title: t('DC SPD tanımlı değil'), clause: SPD_REFS.dc, fix: t('Evirici DC girişinde SPD öngörün') },
  'PVE.SPD.TYPE': { severity: 'error', title: t('DC SPD tipi yetersiz (Tip 1 gerekli)'), clause: SPD_REFS.type, fix: t('Tip 1 ya da Tip 1+2 DC SPD seçin veya ayırma mesafesini sağlayın') },
  'PVE.SPD.UCPV': { severity: 'error', title: t('DC SPD Ucpv < Voc,maks'), clause: SPD_REFS.dc, fix: t('Ucpv ≥ Voc,maks olan SPD seçin') },
  'PVE.SPD.ISCPV': { severity: 'error', title: t('DC SPD Iscpv yetersiz'), clause: SPD_REFS.dc, fix: t('Iscpv ≥ ISC MAX toplamı olan SPD seçin') },
  'PVE.SPD.UP': { severity: 'error', title: t('DC SPD koruma seviyesi yüksek (Up > 0,8·Uw)'), clause: SPD_REFS.up, fix: t('Daha düşük Up\'li SPD seçin ya da bağlantıyı kısaltın') },
  'PVE.SPD.LEAD': { severity: 'warning', title: t('DC SPD bağlantı iletkeni uzun'), clause: SPD_REFS.lead, fix: t('Bağlantıyı ≤ 0,5 m yapın') },
  'PVE.SPD.NEAR': { severity: 'warning', title: t('Modül tarafında ek DC SPD gerekli (10 m kuralı)'), clause: SPD_REFS.near, fix: t('Birleştirici kutuya / modüllerin yanına ek DC SPD koyun') },
  'PVE.AC.BRK': { severity: 'error', title: t('Evirici AC çıkış kesicisi yetersiz'), clause: AC_REFS.brk, fix: t('In ≥ evirici en büyük AC akımı olan kesici seçin') },
  'PVE.AC.CABLE': { severity: 'error', title: t('Evirici AC kablosu yetersiz'), clause: AC_REFS.cable, fix: t('Kablo kesitini büyütün') },
  'PVE.AC.VD': { severity: 'warning', title: t('Evirici AC kablosu gerilim düşümü sınırı aşıldı'), clause: AC_REFS.vd, fix: t('Kesiti büyütün ya da kabloyu kısaltın') },
  'PVE.AC.TRAFO': { severity: 'error', title: t('Trafo gücü evirici toplamından küçük'), clause: '', fix: t('Daha büyük trafo seçin ya da evirici gücünü azaltın') },
  'PVE.AC.SPD.MISSING': { severity: 'warning', title: t('Bağlantı panosunda AC SPD yok'), clause: SPD_REFS.acNeed, fix: t('Bağlantı panosunda AC SPD öngörün') },
  'PVE.AC.SPD.TYPE': { severity: 'error', title: t('AC SPD tipi yetersiz (YKS var)'), clause: SPD_REFS.ac, fix: t('Tip 1 ya da Tip 1+2 SPD seçin') },
  'PVE.AC.SPD.UC': { severity: 'error', title: t('AC SPD Uc yetersiz'), clause: SPD_REFS.ac, fix: t('Sisteme uygun Uc değerli SPD seçin') },
  'PVE.AC.SPD.UP': { severity: 'error', title: t('AC SPD koruma seviyesi yüksek'), clause: SPD_REFS.ac, fix: t('Daha düşük Up\'li SPD seçin ya da bağlantıyı kısaltın') },
  'PVE.AC.SPD.LEAD': { severity: 'warning', title: t('AC SPD bağlantı iletkeni uzun'), clause: SPD_REFS.lead, fix: t('Bağlantıyı ≤ 0,5 m yapın') },
  'PVE.AC.SPD.NEAR': { severity: 'warning', title: t('Evirici AC uçlarında ek SPD gerekli (10 m kuralı)'), clause: SPD_REFS.near, fix: t('Evirici AC çıkışına Tip 2 SPD ekleyin') },
  'PVE.SLD': { severity: 'warning', title: t('FV tek hat şeması güncel hesaptan farklı'), clause: '', fix: t('SEMAGUNCELLE ile yerinde yenileyin'), fixCmd: 'SEMAGUNCELLE' },
  'PVE.DATA': { severity: 'info', title: t('Doğrulanmamış kablo verisi'), clause: CABLE_REFS.table, fix: t('Kablo Iz değerlerini veri sayfasından doğrulayıp girin') },
};

const clone = (o) => { try { return structuredClone(o); } catch { return JSON.parse(JSON.stringify(o)); } };

/** GESDC ayarı olan tasarımlar: [{design, cfg}] */
export function projectElecItems(project) {
  const ds = Array.isArray(project?.ext?.pvstrings?.designs) ? project.ext.pvstrings.designs : [];
  const items = project?.ext?.pvelec?.items;
  if (!items || typeof items !== 'object') return [];
  return ds.filter((d) => d && items[d.id]).map((d) => ({ design: d, cfg: items[d.id] }));
}

/** Tek tasarımın ham bulguları (geçen denetimler bulgu üretmez) */
export function elecFindings(design, cfg, project = null, doc = null) {
  const name = design?.name || design?.id || t('FV tasarımı');
  let r;
  try { r = analyzePvElec(clone(design), clone(cfg || {}), { sit: lpsFromProject(project, cfg?.spd || {}), project }); }
  catch (err) { return [{ code: 'PVE.INPUT', severity: 'unchecked', message: t('{name}: hesaplanamadı — {v1}', { name, v1: err?.message || err }), key: `${design?.id}|calc` }]; }
  if (r.errors?.length) return [{ code: 'PVE.INPUT', severity: 'unchecked', message: `${name}: ${r.errors.join('; ')}`, key: `${design?.id}|input`, data: { design: design?.id } }];
  const out = [];
  if (sldDrift(doc, r)) out.push({ code: 'PVE.SLD', severity: 'warning', message: `${name} — ${t(SLD_STALE)}`, clause: '', key: `${design.id}|PVE.SLD`, data: { design: design.id } });
  for (const k of r.checks) {
    if (k.ok === true || !PVE_CODES[k.code]) continue;
    out.push({ code: k.code, severity: k.severity, message: `${name} — ${k.message}`, clause: k.clause, key: `${design.id}|${k.code}|${k.mppt ?? ''}|${k.where ?? ''}`, data: { design: design.id, mppt: k.mppt } });
  }
  return out;
}

/** Bağlamın tüm FV elektrik bulguları (bağlam başına bir kez) */
export function pvProtCtxFindings(ctx) {
  if (ctx._pveF) return ctx._pveF;
  const out = [];
  for (const { design, cfg } of projectElecItems(ctx?.project)) {
    for (const x of elecFindings(design, cfg, ctx.project, ctx.doc)) out.push({ ...x, id: findingId(x.code, {}, x.key), refs: { uids: [], panel: null, circuit: null, ents: [] } });
  }
  ctx._pveF = out;
  return out;
}

export const PV_PROT_PACK = {
  id: 'pvprot', name: t('FV DC kablo, koruma ve SPD'), version: '1', source: 'pv',
  desc: t('GESDC bulguları: string / ana DC kablo Iz′ ve ΔU, gPV string koruması (Np), alt dizi koruması, DC yük ayırıcı, DC/AC SPD (Tip, Ucpv, Up ≤ 0,8·Uw, 10 m), evirici AC çıkışı (IEC 62548-1:2023, IEC 60364-7-712, IEC 61643-32)'),
  rules: Object.entries(PVE_CODES).map(([code, x]) => ({
    code, scope: 'project', severity: x.severity, clause: x.clause, fix: x.fix, fixCmd: x.fixCmd, title: x.title,
    check: (t, ctx) => pvProtCtxFindings(ctx).filter((f) => f.code === code),
  })),
};

/** Paketi yerleşik olarak kaydeder (yinelenen çağrı zararsız) */
export function registerPvProtPack() {
  const cur = getPack(PV_PROT_PACK.id);
  if (!(cur && cur.builtin && cur.rules === PV_PROT_PACK.rules)) registerPack({ ...PV_PROT_PACK, builtin: true });
  return PV_PROT_PACK.id;
}
