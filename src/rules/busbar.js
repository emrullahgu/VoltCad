// Kural paketi "busbar": pano barası kısa devre kuvvetleri (IEC 60865-1) ve bara kanalı (IEC 61439-6) bulguları — saf mantık, DOM yok.
// Proje verisinden okur: ext.busbar.panels[pano] (BARAKUVVET girdileri), ext.thermal.panels[pano].bus (bara boyutu), pn.iec61439
// (Ipk/Icw — salt okuma), pano besleme / devre satırlarındaki `busway` alanı ve ext.busway ayarları. Proje DEĞİŞMEZ.
// Paket src/ext/busbar.js tarafından kaydedilir (registerBusbarPack). Belge: docs/features/busbar.md
import { findingId, registerPack, getPack } from '../rules.js';
import { busbarForces, panelBusbarInput, REFS as BREFS } from '../busbar-calc.js';
import { projectBusways, REFS as WREFS } from '../net/busway.js';
import { uncheckedText } from '../verdict.js';
import { t, N_, numLocale, localeNum } from '../i18n.js';

export const BUSBAR_KEY = 'busbar';

export const BUSBAR_CODES = {
  'BARA.KUVVET': { severity: 'error', title: t('Bara kısa devre eğilme gerilmesi izin verilen değeri aşıyor'), clause: `${BREFS.stress} (σtot ≤ q·Rp0,2, σs ≤ Rp0,2)`, fix: t('Mesnet aralığını kısaltın, faz aralığını büyütün, daha büyük kesitli bara ya da daha yüksek Rp0,2 seçin (BARAKUVVET)') },
  'BARA.MESNET': { severity: 'error', title: t('Bara mesnet (izolatör) kuvveti mesnet dayanımını aşıyor'), clause: BREFS.support, fix: t('Daha yüksek dayanımlı mesnet seçin ya da mesnet aralığını kısaltın') },
  'BARA.ISIL': { severity: 'error', title: t('Bara ısıl kısa devre dayanımı yetersiz (Sth > Sthr)'), clause: BREFS.thermal, fix: t('Bara kesitini büyütün ya da arıza süresini kısaltın') },
  'BARA.VERI': { severity: 'unchecked', title: t('Bara kuvvet hesabı yapılamadı (eksik girdi)'), clause: BREFS.force, fix: t('BARAKUVVET penceresinde ip, mesnet aralığı ve bara ölçülerini tamamlayın') },
  'BARA.KANAL.AKIM': { severity: 'error', title: t('Bara kanalı yük akımı azaltılmış anma akımını aşıyor'), clause: `${WREFS.overload}; ${WREFS.product}`, fix: t('Daha yüksek anma akımlı bara kanalı tipi seçin (BARAKANALI)') },
  'BARA.KANAL.ICW': { severity: 'error', title: t('Bara kanalı ısıl kısa devre dayanımı (Icw) yetersiz'), clause: WREFS.icw, fix: t('Daha yüksek Icw değerli tip seçin ya da akım sınırlayıcı koruma kullanın') },
  'BARA.KANAL.IPK': { severity: 'error', title: t('Bara kanalı dinamik dayanımı (Ipk) yetersiz'), clause: WREFS.ipk, fix: t('Daha yüksek Ipk değerli tip seçin ya da akım sınırlayıcı koruma kullanın') },
  'BARA.KANAL.DU': { severity: 'warning', title: t('Bara kanalı gerilim düşümü sınırı aşıyor'), clause: WREFS.drop, fix: t('Daha düşük empedanslı tip seçin ya da besleme noktasını yükün ortasına alın') },
  'BARA.KANAL.VERI': { severity: 'unchecked', title: t('Bara kanalı kontrol edilemedi (eksik girdi)'), clause: WREFS.product, fix: t('Bara kanalının tipini BARAKANALI, uzunluğunu PANO penceresinde tamamlayın') },
  'BARA.KANAL.ORNEK': { severity: 'warning', title: t('Bara kanalında KURGUSAL örnek tip kullanılıyor'), clause: t('Gerçek ürün verisi kullanıcı tarafından girilir (katalog / tip tablosu)'), fix: t('BARAKANALI penceresinde gerçek tipi seçin ya da tip tablosunu içe aktarın') },
};

// eksik verinin girildiği yer: öneri yalnız gerçekten eksik olanı ister
const MISS_FIX = [
  [['kT'], N_('BARAKANALI penceresindeki tip tablosuna üreticinin sıcaklık katsayılarını (kT) ekleyip tipi yeniden atayın')],
  [['Ta', 'kH', 'kM', 'tk'], N_('BARAKANALI penceresindeki denetim ayarlarında {list} değerini girin ya da düzeltin')],
  [['Icw', 'Ipk', 'tcw', 'X′', 'bwR'], N_('BARAKANALI penceresindeki tip tablosuna {list} değerini ekleyip tipi yeniden atayın')],
  [['Ik', 'ip'], N_('PANO penceresinde panonun Ik3 değerini ya da kaynak / trafo verilerini tamamlayın')],
  [['Ib'], N_('PANO penceresinde beslenen yüklerin gücünü ve cos φ değerini tamamlayın')],
  [['In'], N_('PANO penceresinde bara kanalını koruyan şalterin anma akımını seçin')],
];
export function buswayFix(missing = []) {
  const out = MISS_FIX.map(([keys, m]) => [m, keys.filter((k) => missing.includes(k))]).filter((x) => x[1].length).map(([m, l]) => t(m, { list: l.map((k) => (k === 'Ta' ? t('Ortam °C') : k)).join(', ') }));
  return out.length ? out.join('. ') : null;
}

const fmt = (v, d = 1) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : localeNum(+v, numLocale(), d));

/** Ham bulgular (proje). panels: computeProject sonucu (Map) — yoksa pano sonuçsuz değerlendirilir (ip yalnız elle / Ipk). */
export function busbarFindings(project, panels = null) {
  const out = [];
  const st = project?.ext?.[BUSBAR_KEY]?.panels;
  const thermal = project?.ext?.thermal?.panels || {};
  const list = Array.isArray(project?.list) ? project.list : [];
  if (st && typeof st === 'object') {
    for (const [name, s] of Object.entries(st)) {
      if (!s || typeof s !== 'object' || s.check === false) continue;
      const pn = list.find((p) => p?.name === name) || null;
      if (!pn) continue;
      const refs = { uids: [], panel: name, circuit: null, ents: [] };
      const { input } = panelBusbarInput(pn, panels?.get?.(name) || null, s, thermal[name] || null);
      let r;
      try { r = busbarForces(input); } catch (err) { r = { ok: false, errors: [String(err?.message || err)] }; }
      if (!r.ok) { out.push({ code: 'BARA.VERI', key: `${name}|veri`, refs, message: t('{name} barası: {errors}', { name, errors: r.errors.join('; ') }) }); continue; }
      if (r.missing.length) out.push({ code: 'BARA.VERI', key: `${name}|veri`, refs, message: t('{name} barası: {errors}', { name, errors: uncheckedText(r.missing) }) });
      if (!r.okMain) out.push({ code: 'BARA.KUVVET', key: `${name}|sigma`, refs, data: { sigmaTot: r.sigmaTot, limit: r.limMain }, message: t('{name} barası: σtot = {sigmaTot} N/mm² > q·Rp0,2 = {limMain} N/mm² (ip = {ip} kA, l = {l} m, a = {v1} mm)', { name, sigmaTot: fmt(r.sigmaTot), limMain: fmt(r.limMain), ip: fmt(r.ip, 2), l: fmt(r.l, 2), v1: fmt(r.a * 1000, 0) }) });
      if (r.okSub === false) out.push({ code: 'BARA.KUVVET', key: `${name}|sub`, refs, data: { sigmaS: r.sigmaS }, message: t('{name} barası: alt iletken σs = {sigmaS} N/mm² > Rp0,2 = {Rp02} N/mm²', { name, sigmaS: fmt(r.sigmaS), Rp02: fmt(r.mat.Rp02, 0) }) });
      if (r.okSupport === false) out.push({ code: 'BARA.MESNET', key: `${name}|mesnet`, refs, message: t('{name} barası: mesnet kuvveti Fd = {v1} N > mesnet dayanımı {Fsupport} N', { name, v1: fmt(Math.max(r.FdA, r.FdB), 0), Fsupport: fmt(r.Fsupport, 0) }) });
      if (r.thermal?.ok === false) out.push({ code: 'BARA.ISIL', key: `${name}|isil`, refs, message: t('{name} barası: Sth = {Sth} A/mm² > Sthr = {SthrTk} A/mm² (Tk = {Tk} s)', { name, Sth: fmt(r.thermal.Sth), SthrTk: fmt(r.thermal.SthrTk), Tk: fmt(r.thermal.Tk, 2) }) });
    }
  }
  let bws = [];
  try { bws = projectBusways(project, panels); } catch { bws = []; }
  for (const u of bws) {
    const refs = { uids: [], panel: u.panel, circuit: u.circuit, ents: [] };
    const k = `${u.panel}|${u.circuit ?? 'F'}`;
    const c = u.check;
    if (u.bw.sample) out.push({ code: 'BARA.KANAL.ORNEK', key: `${k}|ornek`, refs, message: t('{label}: "{name}" KURGUSAL örnek tiptir', { label: u.label, name: u.bw.name }) });
    if (!c?.ok) { out.push({ code: 'BARA.KANAL.VERI', key: `${k}|veri`, refs, message: `${u.label}: ${(c?.errors || []).join('; ')}` }); continue; }
    if (c.missing.length) out.push({ code: 'BARA.KANAL.VERI', key: `${k}|veri`, refs, ...(buswayFix(c.missing) ? { fix: buswayFix(c.missing) } : {}), message: `${u.label}: ${uncheckedText(c.missing)}` });
    if (c.checks.rating === false) out.push({ code: 'BARA.KANAL.AKIM', key: `${k}|akim`, refs, data: { Ib: c.rating.Ib, In: c.rating.Is, Iz: c.rating.Iz }, message: `${u.label}: ${c.rating.Ib > c.rating.Iz + 1e-9 ? `Ib = ${fmt(c.rating.Ib)} A` : `In (Ir) = ${fmt(c.rating.Is)} A`} > Iz = In·kT·kH·kM = ${fmt(c.rating.Iz)} A (${u.bw.name})` });
    if (c.checks.icw === false) out.push({ code: 'BARA.KANAL.ICW', key: `${k}|icw`, refs, message: `${u.label}: Ik = ${fmt(c.sc.IkStart, 2)} kA, tk = ${fmt(c.sc.tk, 2)} s > Icw = ${fmt(c.sc.Icw, 1)} kA (${fmt(c.sc.tcw, 2)} s)` });
    if (c.checks.ipk === false) out.push({ code: 'BARA.KANAL.IPK', key: `${k}|ipk`, refs, message: `${u.label}: ip = ${fmt(c.sc.ipStart, 1)} kA > Ipk = ${fmt(c.sc.Ipk, 1)} kA` });
    if (c.checks.drop === false) out.push({ code: 'BARA.KANAL.DU', key: `${k}|du`, refs, message: `${u.label}: ΔU = %${fmt(c.drop.pct, 2)} > %${fmt(project?.ext?.busway?.settings?.duMax, 1)} (${c.drop.method})` });
  }
  return out;
}

function ctxFindings(ctx) {
  if (ctx._bbF) return ctx._bbF;
  let P = null;
  try { P = typeof ctx.panels === 'function' ? ctx.panels() : null; } catch { P = null; }
  ctx._bbF = busbarFindings(ctx?.project, P).map((x) => ({ ...x, clause: BUSBAR_CODES[x.code]?.clause || '', id: findingId(x.code, x.refs, x.key) }));
  return ctx._bbF;
}

export const BUSBAR_PACK = {
  id: 'busbar', name: t('Bara kuvvetleri ve bara kanalı'), version: '1', source: 'busbar',
  desc: 'BARA.KUVVET / MESNET / ISIL / VERI (IEC 60865-1), BARA.KANAL.AKIM / ICW / IPK / DU / ORNEK (IEC 61439-6)',
  rules: Object.entries(BUSBAR_CODES).map(([code, x]) => ({
    code, scope: 'project', severity: x.severity, clause: x.clause, fix: x.fix, title: x.title, fixCmd: code.startsWith('BARA.KANAL') ? 'BARAKANALI' : 'BARAKUVVET',
    check: (t, ctx) => ctxFindings(ctx).filter((f) => f.code === code),
  })),
};

/** Paketi yerleşik olarak kaydeder (yinelenen çağrı zararsız) */
export function registerBusbarPack() {
  const cur = getPack(BUSBAR_PACK.id);
  if (!(cur && cur.builtin && cur.rules === BUSBAR_PACK.rules)) registerPack({ ...BUSBAR_PACK, builtin: true });
  return BUSBAR_PACK.id;
}
