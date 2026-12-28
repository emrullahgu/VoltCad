// Onaya göndermeden ön kontrol (Ü8A, ürünleşme planı §7.2 madde 2) — saf mantık, DOM yok.
// Kayıt / arayüz: src/ext/precheck.js · PDF: src/precheckreport.js · belge: docs/features/precheck.md · testler: tests/precheck.test.js
//
// Proje dağıtım şirketine (EDAŞ) ya da belediyeye gönderilmeden önce kural tabanlı kontrol listesi çalıştırır. Her madde
// (CHECKS) bir kategoriye (antet, devreler, hesaplar, katmanlar, ölçek / birim, proje) ve profile göre şiddete sahiptir.
// Bulgular kural motorunun ortak şemasındadır (src/rules.js makeFinding): kod, şiddet, ileti, öneri, çizim başvuruları
// (sayfa + nesne kimliği + UID) → MESAJLAR paletindeki gibi tıklayınca nesneye gidilebilir.
//
// Profiller (PROFILES) yalnız VERİdir: zorunlu / önerilen antet alanları, zorunlu katmanlar, izinli çizim birimleri,
// pafta zorunluluğu ve hesap uyarılarının dahil olup olmadığı. Kullanıcı profili (customizeProfile) üzerine yazar.
// Profil adları kontrol masasının kendi listesi DEĞİLDİR: VoltCAD'in önerdiği başlangıç listesidir ("EDAŞ onaylı" denmez).
// Ek madde: registerPrecheckCheck({code, cat, title, run(ctx) → ham bulgu dizisi | null}).
import { makeFinding, evaluate, createContext, sortFindings, countFindings, severityRank } from './rules.js';
import { labelText } from './routelabel.js';
import { auditInstallation, powerGapText, offRouteText, driftLines, routeOnly } from './autocircuit.js';
import { getAttr, symbolInfo, LINYE_LAYER } from './electrical.js';
import { TB_NAME, TB_TAGS, TB_LAYER, scaleText } from './titleblock.js';
import { revStateOf } from './revisions.js';
import { unitToMeter } from './calc.js';
import { layoutPageUnitMm } from './plot/layoutpage.js';
import { scaleN, DEFAULT_SCALES } from './scalelist.js';
import { validUid } from './uid.js';
import { tOut, tnOut, N_, fmtNumOut, tcOut } from './i18n.js';
import { nothingToCheck, emptyText } from './verdict.js';
import { csvRow } from './csvout.js';
import { toOut } from './i18nout.js';
import { UNIT_NAMES as UNIT_CODES } from './units.js';

export const PRECHECK_VERSION = 1;
export const PACK_ID = 'precheck';

/** Kategoriler (rapor sırası) */
export const CATEGORIES = Object.freeze([
  { id: 'title', label: N_('Antet ve pafta bilgileri') },
  { id: 'circuit', label: N_('Devreler ve etiketler') },
  { id: 'calc', label: N_('Hesaplar') },
  { id: 'layer', label: N_('Katmanlar') },
  { id: 'units', label: N_('Ölçek ve birimler') },
  { id: 'project', label: N_('Proje ve revizyon') },
]);
export const catLabel = (id) => tOut(CATEGORIES.find((c) => c.id === id)?.label || id);

/** Antet alanlarının okunur adları (titleblock.js CELLS ile aynı) */
export const TB_LABELS = Object.freeze({
  PROJE: N_('PROJE'), YER: N_('YER / ADA-PARSEL'), PAFTA_NO: N_('PAFTA NO'), PAFTA_ADI: N_('PAFTA ADI'), OLCEK: N_('ÖLÇEK'), REV: N_('REV.'),
  MUELLIF: N_('MÜELLİF (ELK. MÜH.)'), CIZEN: N_('ÇİZEN'), KONTROL: N_('KONTROL'), YAPI_SAHIBI: N_('YAPI SAHİBİ'), TARIH: N_('TARİH'), KAGIT: N_('KÂĞIT'),
});
const tbLabel = (tag) => (TB_LABELS[tag] ? tOut(TB_LABELS[tag]) : tag);

/** INSUNITS adları */
const UNIT_NAMES = { 0: N_('birimsiz'), 1: N_('inç'), 2: N_('fit'), 4: 'mm', 5: 'cm', 6: 'm', 7: 'km' };
export const unitName = (u) => (UNIT_NAMES[u] ? tOut(UNIT_NAMES[u]) : UNIT_CODES[u] || String(u));

/**
 * Yerleşik profiller. sev: madde koduna göre şiddet üstüne yazma ('off' maddeyi kapatır).
 *   titleRequired / titleRecommended: antet etiketleri · layers: zorunlu katmanlar · layersIfElec: çizimde elektrik sembolü varsa
 *   zorunlu · units: izinli INSUNITS · requireLayouts: en az bir pafta · requireTitle: antet zorunlu · calcWarnings: hesap
 *   uyarılarını (warning) da listele · scales: izinli 1:N değerleri (boş: DEFAULT_SCALES)
 */
export const PROFILES = Object.freeze({
  genel: Object.freeze({
    id: 'genel', name: N_('Genel (temel kontrol)'), desc: N_('Her proje için temel kontroller: antet, devre etiketleri, hesap hataları, birim.'),
    titleRequired: ['PROJE', 'PAFTA_ADI'], titleRecommended: ['MUELLIF', 'TARIH', 'OLCEK'], layers: [], layersIfElec: [],
    units: [4, 5, 6], requireLayouts: false, requireTitle: false, calcWarnings: false, scales: [], sev: {},
  }),
  edas: Object.freeze({
    id: 'edas', name: N_('Dağıtım şirketi (EDAŞ) iç tesisat projesi'), desc: N_('İç tesisat / bina elektrik projesi onaya gönderilmeden önce: antet ve müellif bilgileri, pano cetveli, hesap uygunluğu, linye ve pafta düzeni.'),
    titleRequired: ['PROJE', 'YER', 'PAFTA_NO', 'PAFTA_ADI', 'OLCEK', 'MUELLIF', 'YAPI_SAHIBI', 'TARIH'], titleRecommended: ['CIZEN', 'KONTROL', 'REV'],
    layers: [TB_LAYER], layersIfElec: [LINYE_LAYER, 'E-PANO'], units: [4, 5, 6], requireLayouts: true, requireTitle: true, calcWarnings: true, scales: [],
    sev: { 'PRE.PRJ.NOPANEL': 'error', 'PRE.PRJ.META': 'warning' },
  }),
  belediye: Object.freeze({
    id: 'belediye', name: N_('Belediye / yapı ruhsatı eki'), desc: N_('Ruhsat eki elektrik projesi: antet, ada-parsel, yapı sahibi, müellif, ölçek ve pafta düzeni.'),
    titleRequired: ['PROJE', 'YER', 'PAFTA_NO', 'PAFTA_ADI', 'OLCEK', 'MUELLIF', 'YAPI_SAHIBI', 'TARIH'], titleRecommended: ['CIZEN', 'KONTROL'],
    layers: [TB_LAYER], layersIfElec: [], units: [4, 5, 6], requireLayouts: true, requireTitle: true, calcWarnings: false, scales: [],
    sev: { 'PRE.CIR.AUDIT': 'info' },
  }),
});
export const PROFILE_IDS = Object.keys(PROFILES);

/** Kullanıcı ayarını profile uygular (yalnız bilinen alanlar; dizi alanları etiket / katman adı olarak temizlenir) */
export function customizeProfile(base, over = {}) {
  const p = { ...(PROFILES[base] || PROFILES.genel) };
  p.sev = { ...p.sev };
  if (!over || typeof over !== 'object') return p;
  const strs = (a, max = 60) => (Array.isArray(a) ? [...new Set(a.map((x) => String(x ?? '').trim()).filter(Boolean).map((x) => x.slice(0, 255)))].slice(0, max) : null);
  for (const k of ['titleRequired', 'titleRecommended', 'layers', 'layersIfElec']) { const v = strs(over[k]); if (v) p[k] = v; }
  if (Array.isArray(over.units)) p.units = over.units.map(Number).filter((u) => Number.isInteger(u) && u >= 0 && u <= 24);
  if (Array.isArray(over.scales)) p.scales = over.scales.map(Number).filter((n) => Number.isFinite(n) && n > 0 && n < 1e7);
  for (const k of ['requireLayouts', 'requireTitle', 'calcWarnings']) if (typeof over[k] === 'boolean') p[k] = over[k];
  if (over.sev && typeof over.sev === 'object') for (const [c, s] of Object.entries(over.sev)) if (/^PRE\.[A-Z.]+$/.test(c) && ['error', 'warning', 'info', 'off'].includes(s)) p.sev[c] = s;
  return p;
}

// ---------------------------------------------------------------- bağlam

const attrValue = (a) => { const v = typeof a?.text === 'object' ? a.text?.text : a?.text; return String(v ?? '').trim(); };
/** Paftanın nesneleri: önce yüklü kâğıt belgesi (_doc, canlı kimliklerle), yoksa düz liste (kimlik yok, UID ile) */
export function layoutItems(L) {
  if (L?._doc?.order) return L._doc.order.map((id) => ({ id, e: L._doc.items.get(id)?.e })).filter((x) => x.e);
  return (Array.isArray(L?.entities) ? L.entities : []).filter(Boolean).map((e) => ({ id: e.id ?? null, e }));
}
/** Antet bloğu mu: VC_ANTET ya da en az 3 bilinen antet etiketi taşıyan öznitelikli blok (DWG'den gelen antetler) */
export function isTitleBlock(e, extraNames = []) {
  if (e?.type !== 'INSERT') return false;
  if (e.name === TB_NAME || extraNames.includes(e.name)) return true;
  const tags = new Set((e.attribs || []).map((a) => String(a.tag || '').toUpperCase()));
  return TB_TAGS.filter((t) => tags.has(t)).length >= 3;
}
/**
 * Antet ÖLÇEK metninde yazan ölçekler → [N] (1:N). "1/100, 1/20", "1:33,3", "1/1.000", "50" okunur; ölçek içermeyen serbest metin
 * ("Belirtildiği gibi") boş dizi verir. Virgül hem liste ayırıcı hem ondalık olabilir: ardından yeni bir oran başlıyorsa ayırıcıdır.
 */
export function statedScales(text) {
  const s = String(text ?? '').trim();
  const num = (x) => (/^\d{1,3}(\.\d{3})+$/.test(x) ? +x.replace(/\./g, '') : +x.replace(',', '.'));
  const out = [];
  for (const m of s.matchAll(/(\d+(?:[.,]\d+)?)\s*[:/=]\s*(\d{1,3}(?:\.\d{3})+(?!\d)|\d+(?:[.,]\d+(?![\d\s]*[:/=]))?)/g)) { const N = num(m[2]) / num(m[1]); if (N > 0 && Number.isFinite(N)) out.push(N); }
  if (!out.length && /^\d+([.,]\d+)?$/.test(s) && num(s) > 0) out.push(num(s));
  return [...new Set(out)];
}
const ref = (sheet, it) => ({ sheet, id: it.id ?? null, uid: validUid(it.e?.uid) ? it.e.uid : null });

/**
 * Değerlendirme bağlamı.
 * @param {{doc?: CadDocument (model), project?: {list, source, meta}, profile?: object|string, ignored?: any, rules?: object}} input
 */
export function precheckContext(input = {}) {
  const profile = typeof input.profile === 'object' && input.profile ? input.profile : customizeProfile(input.profile || 'genel');
  const doc = input.doc || null;
  const ctx = {
    doc, project: input.project || null, profile,
    list: Array.isArray(input.project?.list) ? input.project.list : [],
    meta: input.project?.meta || {},
    unitMm: unitToMeter(doc?.units ?? 4) * 1000,
    layouts: (doc?.layouts || []).map((L) => ({ L, name: String(L.name ?? ''), items: layoutItems(L), viewports: Array.isArray(L.viewports) ? L.viewports : [] })),
    model: doc ? doc.order.map((id) => ({ id, e: doc.items.get(id)?.e })).filter((x) => x.e) : [],
    titleBlocks: input.titleBlocks || [],
    rulesInput: input.rules || null,
    ignored: input.ignored || null,
  };
  /** Antetler: [{sheet, id, e}] (paftalar, yoksa model) */
  ctx.antets = () => {
    if (ctx._antets) return ctx._antets;
    const out = [];
    for (const lay of ctx.layouts) for (const it of lay.items) if (isTitleBlock(it.e, ctx.titleBlocks)) out.push({ sheet: lay.name, ...it, lay });
    for (const it of ctx.model) if (isTitleBlock(it.e, ctx.titleBlocks)) out.push({ sheet: 'Model', ...it, lay: null });
    return (ctx._antets = out);
  };
  /** Elektrik sembolleri (model): [{id, e, cat}] */
  ctx.symbols = () => {
    if (ctx._sym) return ctx._sym;
    const out = [];
    for (const it of ctx.model) { if (it.e.type !== 'INSERT') continue; const cat = symbolInfo(it.e.name)?.cat; if (cat) out.push({ ...it, cat }); }
    return (ctx._sym = out);
  };
  ctx.audit = () => {
    if (ctx._audit !== undefined) return ctx._audit;
    try { ctx._audit = doc ? auditInstallation(doc, ctx.project || { list: [] }, { unitM: unitToMeter(doc.units ?? 4) }) : null; }
    catch (err) { ctx._audit = null; ctx.auditError = err; }
    return ctx._audit;
  };
  ctx.rulesCtx = () => (ctx._rc ||= createContext({ doc, project: ctx.project || { list: [] } }));
  return ctx;
}

// ---------------------------------------------------------------- maddeler

const n = (x) => x.length;
/** Tesisat denetimi hata verdi: ona dayanan karşılaştırma yapılamadı (maddenin öbür bulguları geçerli kalır) */
const auditFailed = (ctx) => ({ severity: 'warning', key: 'err|audit', message: tOut('Kural çalıştırılamadı ({rule}): {msg}', { rule: 'TESISATDENETIM', msg: String(ctx.auditError?.message || ctx.auditError) }) });
/** Yerleşik maddeler. run(ctx) → null (uygulanamaz: "atlandı") | [ham bulgu] (boş dizi: "uygun") */
export const CHECKS = [
  // ---- antet
  {
    code: 'PRE.TB.NONE', cat: 'title', severity: 'error', title: N_('Paftalarda antet var'),
    fix: N_('Paftaya çerçeve ve antet ekleyin (PAFTA / Pafta çerçevesi komutu)'),
    run(ctx) {
      if (!ctx.doc) return null;
      const sev = ctx.profile.requireTitle ? 'error' : 'warning';
      // pafta varsa her pafta ayrı denetlenir (model alanındaki antet paftanın yerine geçmez)
      if (ctx.layouts.length) {
        const has = new Set(ctx.antets().filter((a) => a.lay).map((a) => a.lay));
        return ctx.layouts.filter((lay) => !has.has(lay)).map((lay) => ({ severity: sev, key: lay.name, message: tOut('Pafta "{s}": antet yok (VC_ANTET ya da PROJE / PAFTA_NO / ÖLÇEK öznitelikli blok)', { s: lay.name }) }));
      }
      if (ctx.antets().length) return [];
      return [{ severity: sev, message: tOut('Çizimde antet bulunamadı (VC_ANTET ya da PROJE / PAFTA_NO / ÖLÇEK öznitelikli blok)') }];
    },
  },
  {
    code: 'PRE.TB.FIELD', cat: 'title', severity: 'error', title: N_('Antet alanları dolu'),
    fix: N_('Antetin boş alanlarını Özellikler sekmesinden doldurun; proje bilgileri için Proje bilgileri penceresi'),
    run(ctx) {
      const A = ctx.antets();
      if (!A.length) return null;
      const out = [];
      for (const a of A) {
        const val = (tag) => { const at = (a.e.attribs || []).find((x) => String(x.tag).toUpperCase() === tag); return at ? attrValue(at) : null; };
        const has = (tag) => (a.e.attribs || []).some((x) => String(x.tag).toUpperCase() === tag);
        const miss = ctx.profile.titleRequired.filter((tag) => has(tag) || a.e.name === TB_NAME ? !val(tag) : true);
        const rec = ctx.profile.titleRecommended.filter((tag) => (has(tag) || a.e.name === TB_NAME) && !val(tag));
        const where = a.sheet === 'Model' ? tcOut('sekme', 'Model') : tOut('Pafta "{s}"', { s: a.sheet });
        if (miss.length) out.push({ severity: 'error', key: 'req', message: tOut('{where}: antette zorunlu alan boş: {list}', { where, list: miss.map(tbLabel).join(', ') }), refs: { ents: [ref(a.sheet, a)] }, data: { tags: miss } });
        if (rec.length) out.push({ severity: 'warning', key: 'rec', message: tOut('{where}: antette önerilen alan boş: {list}', { where, list: rec.map(tbLabel).join(', ') }), refs: { ents: [ref(a.sheet, a)] }, data: { tags: rec } });
      }
      return out;
    },
  },
  {
    code: 'PRE.TB.SHEETNO', cat: 'title', severity: 'warning', title: N_('Pafta numaraları tekil'),
    fix: N_('Her paftaya ayrı pafta numarası verin'),
    run(ctx) {
      const A = ctx.antets().filter((a) => a.sheet !== 'Model');
      if (A.length < 2) return A.length ? [] : null;
      const by = new Map();
      for (const a of A) { const v = getAttr(a.e, 'PAFTA_NO'); if (!v) continue; const k = String(v).trim(); if (!by.has(k)) by.set(k, []); by.get(k).push(a); }
      const out = [];
      for (const [no, L] of by) if (L.length > 1) out.push({ key: no, message: tOut('Pafta numarası {no} birden çok paftada: {list}', { no, list: L.map((a) => a.sheet).join(', ') }), refs: { ents: L.map((a) => ref(a.sheet, a)) } });
      return out;
    },
  },
  {
    code: 'PRE.TB.REV', cat: 'title', severity: 'warning', title: N_('Antet revizyonu son revizyonla aynı'),
    fix: N_('REVIZYON komutuyla revizyonu işleyin ya da antetteki REV. alanını düzeltin'),
    run(ctx) {
      const A = ctx.antets();
      const list = ctx.doc ? revStateOf({ vcRevisions: ctx.doc.vcRevisions }).list : [];
      if (!A.length || !list.length) return null;
      const last = String(list[list.length - 1].rev);
      const out = [];
      for (const a of A) {
        const v = getAttr(a.e, 'REV');
        if (v == null || String(v).trim() === last) continue;
        out.push({ key: `${a.sheet}#${a.id}`, message: tOut('{sheet}: antette REV. "{v}", son revizyon "{last}"', { sheet: a.sheet, v: String(v).trim() || '—', last }), refs: { ents: [ref(a.sheet, a)] } });
      }
      return out;
    },
  },
  // ---- devreler
  {
    code: 'PRE.CIR.LABEL', cat: 'circuit', severity: 'warning', title: N_('Devrelerin açıklaması (etiketi) var'),
    fix: N_('Pano cetvelinde devre açıklamasını yazın (ör. "Salon aydınlatma")'),
    run(ctx) {
      if (!ctx.list.length) return null;
      const out = [];
      for (const pn of ctx.list) for (const c of pn.circuits || []) if (!String(c.desc ?? '').trim()) out.push({ message: tOut('{panel}/{no}: devre açıklaması boş', { panel: pn.name, no: c.no ?? '?' }), refs: { panel: pn.name, circuit: c.no ?? '' } });
      return out;
    },
  },
  {
    code: 'PRE.CIR.NO', cat: 'circuit', severity: 'error', title: N_('Devre numaraları dolu ve tekil'),
    fix: N_('Pano cetvelinde her devreye panoda tekil bir numara verin'),
    run(ctx) {
      if (!ctx.list.length) return null;
      const out = [];
      for (const pn of ctx.list) {
        const seen = new Map();
        for (const c of pn.circuits || []) {
          const no = String(c.no ?? '').trim();
          if (!no) { out.push({ key: `empty|${String(c.desc ?? '')}`, message: tOut('{panel}: numarasız devre ({desc})', { panel: pn.name, desc: c.desc || '—' }), refs: { panel: pn.name } }); continue; }
          seen.set(no, (seen.get(no) || 0) + 1);
        }
        for (const [no, k] of seen) if (k > 1) out.push({ message: tOut('{panel}: devre numarası {no} {k} kez kullanılmış', { panel: pn.name, no, k }), refs: { panel: pn.name, circuit: no } });
      }
      return out;
    },
  },
  {
    code: 'PRE.CIR.PANEL', cat: 'circuit', severity: 'error', title: N_('Pano adları tekil ve tanımlı'),
    fix: N_('Pano adlarını tekilleştirin; sembollerdeki PANO özniteliğini projedeki bir panoya bağlayın'),
    run(ctx) {
      if (!ctx.list.length && !ctx.doc) return null;
      const out = [];
      const names = new Map();
      for (const pn of ctx.list) { const k = String(pn.name ?? '').trim(); names.set(k, (names.get(k) || 0) + 1); }
      for (const [k, c] of names) if (!k) out.push({ key: 'empty', message: tOut('Adsız pano var') }); else if (c > 1) out.push({ key: k, message: tOut('Pano adı "{name}" {c} kez kullanılmış', { name: k, c }), refs: { panel: k } });
      const A = ctx.audit();
      if (ctx.auditError) out.push(auditFailed(ctx));
      for (const u of A?.unknownPanels || []) out.push({ key: `unk|${u.pano}`, message: tOut('Sembollerde PANO "{p}" projede yok ({n} nesne)', { p: u.pano, n: u.ids.length }), refs: { ents: u.ids.slice(0, 200).map((id) => ref('Model', { id, e: ctx.doc.items.get(id)?.e })) } });
      return out;
    },
  },
  {
    code: 'PRE.CIR.AUDIT', cat: 'circuit', severity: 'warning', title: N_('Çizim ile pano cetveli uyumlu (TESISATDENETIM)'),
    fix: N_('TESISATDENETIM ile listeyi açın: sembolleri devrelere atayın, güzergâh çizin, cetveli çizimden güncelleyin'),
    run(ctx) {
      const A = ctx.audit();
      if (ctx.auditError) throw ctx.auditError; // denetim yapılamadı: "uygulanmadı" (denetlenecek çizim yok) değildir
      if (!A) return null;
      const out = [];
      const ents = (ids) => ids.slice(0, 200).map((id) => ref('Model', { id, e: ctx.doc.items.get(id)?.e }));
      if (A.unassigned.ids.length) out.push({ key: 'unassigned', message: tOut('{n} yük sembolü hiçbir devreye atanmamış', { n: A.unassigned.count }), refs: { ents: ents(A.unassigned.ids) } });
      for (const r of A.noRoute) out.push({ key: `noroute|${r.key}`, message: tOut('{panel}/{no}: devrenin linye güzergâhı yok ({n} sembol)', { panel: r.pano, no: r.devre, n: r.n }), refs: { panel: r.pano, circuit: r.devre, ents: ents(r.ids) } });
      for (const r of A.orphanRoutes) out.push({ key: `orphan|${r.key}`, severity: 'info', message: tOut('{key}: sembolü olmayan güzergâh / etiket', { key: r.key }), refs: { ents: ents(r.ids) } });
      for (const r of A.offRoutes) out.push({ key: `offroute|${r.key}`, message: `${r.key}: ${offRouteText(r.off, tOut)}`, refs: { panel: r.pano, circuit: r.devre, ents: ents(r.ids) } });
      for (const u of A.unsynced) {
        const why = u.missing ? tOut('cetvelde satırı yok') : (u.diffs || []).map((d) => `${d.field}: ${tOut('çizim')} ${d.drawing} ≠ ${tOut('cetvel')} ${d.panel ?? '—'}`).join(', ');
        out.push({ key: `unsynced|${u.pano}|${u.devre}`, message: tOut('{panel}/{no}: cetvel çizimle uyumsuz ({why})', { panel: u.pano, no: u.devre, why }), refs: { panel: u.pano, circuit: u.devre, ents: ents(u.ids || []) } });
      }
      A.labels.forEach((d, i) => out.push({ key: `label|${d.key}|${d.id ?? d.block}|${d.id == null ? i : 0}`, message: labelText(d, tOut), refs: { panel: d.pano, circuit: d.no, ents: d.id == null ? [] : ents([d.id]) } }));
      for (const g of A.powerGaps || []) out.push({ key: `guc|${g.key}`, message: `${g.key}: ${powerGapText(g, tOut)}`, refs: { panel: g.pano, circuit: g.devre, ents: ents(g.ids) } });
      for (const s of A.staleRows) out.push({ key: `stale|${s.pano}|${s.no}`, message: tOut('{panel}/{no}: çizimde karşılığı kalmamış cetvel satırı ({desc})', { panel: s.pano, no: s.no, desc: s.desc || '—' }), refs: { panel: s.pano, circuit: s.no } });
      return out;
    },
  },
  // ---- hesaplar
  {
    code: 'PRE.CALC', cat: 'calc', severity: 'error', title: N_('Hesapların uygunluğu (pano ve ağ denetimi)'),
    fix: N_('MESAJLAR / KURALDENETIM listesindeki bulguları giderin; kesit, koruma ve gerilim düşümü pano cetvelinde düzeltilir'),
    run(ctx) {
      if (!ctx.list.length) return null;
      const packs = ['panel', ...(ctx.doc ? ['net'] : [])];
      const ev = evaluate(ctx.rulesCtx(), { packs, ignored: ctx.ignored, keepFixed: false });
      const out = [];
      for (const f of ev.findings) {
        if (f.state === 'ignored') continue;
        const sev = f.severity === 'error' || f.severity === 'dimfail' ? 'error' : f.severity === 'unchecked' ? 'warning' : f.severity === 'warning' ? (ctx.profile.calcWarnings ? 'warning' : null) : null;
        if (!sev) continue;
        out.push({ severity: sev, key: f.id, message: `${f.code}: ${f.message}`, clause: f.clause, fix: f.fix || undefined, refs: f.refs, data: { rule: f.code, pack: f.pack } });
      }
      // cetvel çizimle uyumlu değilse hesap sonucu çizim için geçerli değildir: madde "uygun" olamaz
      const drift = ctx.audit()?.drift || [];
      if (ctx.auditError) out.push(auditFailed(ctx));
      for (const pano of new Set(drift.map((d) => d.pano))) out.push({ severity: 'warning', key: `drift|${pano}`, message: tOut('Cetvel çizimle uyumlu değil, hesaplar kontrol edilemedi — {list}', { list: driftLines(drift.filter((d) => d.pano === pano), tOut).join('; ') }), fix: routeOnly(drift.filter((d) => d.pano === pano)) ? tOut('Güzergâhı DEVRE ile yeniden çizin') : tOut('PANO penceresinde bu panoyu açıp "{button}" düğmesine basın', { button: tOut('Çizimden güncelle') }), refs: { panel: pano } });
      for (const e of ev.errors.slice(0, 5)) out.push({ severity: 'warning', key: `err|${e.rule}`, message: tOut('Kural çalıştırılamadı ({rule}): {msg}', { rule: e.rule || e.pack || '?', msg: e.message }) });
      return out;
    },
  },
  {
    code: 'PRE.CALC.MANUAL', cat: 'calc', severity: 'warning', title: N_('Elle girilen hesap değerleri doğrulanmış'),
    fix: N_('Elle girilen Iz ve Ze değerlerinin kaynağını (katalog, ölçüm) raporda belirtin'),
    run(ctx) {
      if (!ctx.list.length) return null;
      const out = [];
      for (const pn of ctx.list) {
        if (pn.Ze !== '' && pn.Ze != null && +pn.Ze > 0) out.push({ severity: 'info', key: `ze|${pn.name}`, message: tOut('{panel}: Ze elle girilmiş ({v} Ω) — ölçüm / şebeke verisiyle doğrulayın', { panel: pn.name, v: fmtNumOut(+pn.Ze, 4) }), refs: { panel: pn.name } });
        for (const c of pn.circuits || []) if (+c.Iz > 0) out.push({ severity: 'info', key: `iz|${pn.name}|${c.no}`, message: tOut('{panel}/{no}: Iz elle girilmiş ({v} A)', { panel: pn.name, no: c.no, v: c.Iz }), refs: { panel: pn.name, circuit: c.no } });
      }
      return out;
    },
  },
  // ---- katmanlar
  {
    code: 'PRE.LAY.MISSING', cat: 'layer', severity: 'warning', title: N_('Zorunlu katmanlar var ve dolu'),
    fix: N_('Eksik katmanı oluşturup ilgili nesneleri bu katmana taşıyın (STANDARDS / LAYTRANS ile katman eşleme)'),
    run(ctx) {
      if (!ctx.doc) return null;
      const want = [...ctx.profile.layers, ...(ctx.symbols().length ? ctx.profile.layersIfElec : [])];
      if (!want.length) return null;
      const used = new Map();
      const count = (e) => used.set(String(e.layer ?? '0'), (used.get(String(e.layer ?? '0')) || 0) + 1);
      for (const it of ctx.model) count(it.e);
      for (const lay of ctx.layouts) for (const it of lay.items) count(it.e);
      const out = [];
      for (const name of [...new Set(want)]) {
        if (!ctx.doc.layers?.has?.(name)) out.push({ key: name, message: tOut('Katman "{name}" yok', { name }) });
        else if (!used.get(name)) out.push({ key: name, message: tOut('Katman "{name}" boş', { name }) });
      }
      return out;
    },
  },
  {
    code: 'PRE.LAY.HIDDEN', cat: 'layer', severity: 'warning', title: N_('Dolu katmanlar çıktıda görünür'),
    fix: N_('Katmanı açın / çözün ya da içeriği gerçekten gereksizse silin; çizdirilmeyen katmanlar onay dosyasında görünmez'),
    run(ctx) {
      if (!ctx.doc?.layers) return null;
      const used = new Map();
      for (const it of ctx.model) used.set(String(it.e.layer ?? '0'), (used.get(String(it.e.layer ?? '0')) || 0) + 1);
      const out = [];
      for (const [name, L] of ctx.doc.layers) {
        if (!used.get(name)) continue;
        if (L.off || L.frozen) out.push({ severity: 'info', key: name, message: tOut('Katman "{name}" {state} ({n} nesne)', { name, state: L.frozen ? tOut('dondurulmuş') : tOut('kapalı'), n: used.get(name) }) });
        else if (L.plot === false || L.noPlot) out.push({ key: name, message: tOut('Katman "{name}" çizdirilmiyor ({n} nesne)', { name, n: used.get(name) }) });
      }
      return out;
    },
  },
  {
    code: 'PRE.LAY.SYMBOL', cat: 'layer', severity: 'warning', title: N_('Elektrik sembolleri E-… katmanlarında'),
    fix: N_('Sembolleri ilgili E-… katmanına taşıyın (STANDARDS / CHECKSTANDARDS düzelt)'),
    run(ctx) {
      const S = ctx.symbols();
      if (!S.length) return null;
      const bad = S.filter((s) => !/^E-/i.test(String(s.e.layer ?? '')));
      if (!bad.length) return [];
      const layers = [...new Set(bad.map((s) => String(s.e.layer ?? '0')))];
      return [{ message: tOut('{n} elektrik sembolü E-… dışındaki katmanlarda: {list}', { n: bad.length, list: layers.slice(0, 8).join(', ') + (layers.length > 8 ? '…' : '') }), refs: { ents: bad.slice(0, 200).map((s) => ref('Model', s)) } }];
    },
  },
  {
    code: 'PRE.LAY.ZERO', cat: 'layer', severity: 'info', title: N_('0 katmanında çizim nesnesi yok'),
    fix: N_('0 katmanındaki nesneleri anlamlı katmanlara taşıyın (0 katmanı blok tanımları içindir)'),
    run(ctx) {
      if (!ctx.doc) return null;
      const z = ctx.model.filter((it) => String(it.e.layer ?? '0') === '0');
      if (!z.length) return [];
      return [{ message: tOut('0 katmanında {n} nesne var', { n: z.length }), refs: { ents: z.slice(0, 200).map((it) => ref('Model', it)) } }];
    },
  },
  // ---- ölçek ve birimler
  {
    code: 'PRE.UNIT', cat: 'units', severity: 'error', title: N_('Çizim birimi tanımlı ve uygun'),
    fix: N_('UNITS komutuyla çizim birimini (mm, cm ya da m) ayarlayın; ölçekleme gerekiyorsa SCALE ile düzeltin'),
    run(ctx) {
      if (!ctx.doc) return null;
      const u = ctx.doc.units ?? 0;
      if (!u) return [{ message: tOut('Çizim birimsiz (INSUNITS = 0): uzunluklar ve ölçek yorumlanamaz') }];
      if (ctx.profile.units.length && !ctx.profile.units.includes(u)) return [{ severity: 'warning', message: tOut('Çizim birimi {u}: profil {list} bekliyor', { u: unitName(u), list: ctx.profile.units.map(unitName).join(', ') }) }];
      return [];
    },
  },
  {
    code: 'PRE.SHEETS', cat: 'units', severity: 'warning', title: N_('Paftalar ve görünüm pencereleri var'),
    fix: N_('Pafta oluşturun ve model görünümünü pencereyle (MVIEW) yerleştirin'),
    run(ctx) {
      if (!ctx.doc) return null;
      if (!ctx.layouts.length) return [{ severity: ctx.profile.requireLayouts ? 'error' : 'warning', key: 'none', message: tOut('Projede pafta yok: onay dosyası model alanından çıkarılamaz') }];
      const out = [];
      for (const lay of ctx.layouts) if (!lay.viewports.length && !lay.items.some((it) => it.e.type === 'VIEWPORT')) out.push({ key: lay.name, message: tOut('Pafta "{s}": görünüm penceresi yok', { s: lay.name }) });
      return out;
    },
  },
  {
    code: 'PRE.SCALE', cat: 'units', severity: 'warning', title: N_('Pencere ölçekleri standart ve antetle uyumlu'),
    fix: N_('Pencere ölçeğini standart bir değere (1:50, 1:100 …) getirin; antetteki ÖLÇEK alanını güncelleyin'),
    run(ctx) {
      const lays = ctx.layouts.filter((l) => l.viewports.length);
      if (!lays.length) return null;
      const allowed = (ctx.profile.scales.length ? ctx.profile.scales : DEFAULT_SCALES.map(scaleN)).map(Number);
      const isStd = (N) => allowed.some((a) => Math.abs(a - N) <= 1e-3 * Math.max(1, a));
      const out = [];
      for (const lay of lays) {
        const um = ctx.unitMm / layoutPageUnitMm(ctx.doc, lay.name); // inç kâğıtlı paftada pencere yüksekliği inçtir
        const Ns = [...new Set(lay.viewports.filter((v) => v.viewHeight > 0 && v.height > 0).map((v) => Math.round((v.viewHeight * um) / v.height * 100) / 100))];
        for (const N of Ns) if (!isStd(N)) out.push({ key: `${lay.name}|${N}`, message: tOut('Pafta "{s}": pencere ölçeği 1:{N} standart değil', { s: lay.name, N: fmtNumOut(N, 6) }) });
        const ant = ctx.antets().find((a) => a.sheet === lay.name);
        const ol = ant ? getAttr(ant.e, 'OLCEK') : null;
        if (ant && ol && Ns.length) {
          // antette yazan her ölçek paftadaki bir pencerede bulunmalı
          if (statedScales(ol).some((N) => !Ns.some((v) => Math.abs(N - v) <= 1e-3 * Math.max(1, N)))) out.push({ key: `${lay.name}|tb`, message: tOut('Pafta "{s}": antette ölçek {tb}, pencere {vp}', { s: lay.name, tb: String(ol), vp: scaleText(lay.viewports, um) }), refs: { ents: [ref(lay.name, ant)] } });
        }
      }
      return out;
    },
  },
  // ---- proje
  {
    code: 'PRE.PRJ.META', cat: 'project', severity: 'info', title: N_('Proje bilgileri girilmiş'),
    fix: N_('Proje bilgileri penceresinde proje adı, yer, yapı sahibi ve müellifi doldurun (antet ve raporlara aktarılır)'),
    run(ctx) {
      if (!ctx.project) return null;
      const M = ctx.meta || {};
      const miss = [['project', tOut('proje adı')], ['location', tOut('yer')], ['owner', tOut('yapı sahibi')], ['author', tOut('müellif')]].filter(([k]) => !String(M[k] ?? '').trim()).map(([, l]) => l);
      return miss.length ? [{ message: tOut('Proje bilgilerinde boş: {list}', { list: miss.join(', ') }) }] : [];
    },
  },
  {
    code: 'PRE.PRJ.NOPANEL', cat: 'project', severity: 'warning', title: N_('Pano cetveli var'),
    fix: N_('PANO komutuyla pano cetvelini oluşturun ya da AUTODEVRE ile çizimden aktarın'),
    run(ctx) {
      if (ctx.list.length) return [];
      if (!ctx.symbols().some((s) => s.cat !== 'pano')) return null;
      return [{ message: tOut('Çizimde elektrik yük sembolleri var ama projede pano cetveli yok') }];
    },
  },
];

const EXTRA = [];
/** Ek kontrol maddesi (eklenti): {code: 'PRE.X…', cat, severity, title, fix?, run(ctx)}. Dönüş: kaldırma işlevi */
export function registerPrecheckCheck(c) {
  if (!c || typeof c.run !== 'function' || !/^PRE\.[A-Z0-9.]+$/.test(String(c.code || ''))) throw new Error(tOut('Geçersiz ön kontrol maddesi'));
  EXTRA.push(c);
  return () => { const i = EXTRA.indexOf(c); if (i >= 0) EXTRA.splice(i, 1); };
}
export const allChecks = () => [...CHECKS, ...EXTRA];

// ---------------------------------------------------------------- değerlendirme

/**
 * Ön kontrolü çalıştırır.
 * @returns {{version, profile: {id, name}, at, items: bulgu[], checks: [{code, cat, title, status: 'pass'|'fail'|'warn'|'info'|'skip'|'off'|'error', count, severity, error?}],
 *   ('skip': projede denetlenecek bir şey yok; 'error': madde hata verdi, kontrol edilemedi — nedeni error alanında)
 *   counts, status: 'ready'|'warnings'|'blocked'|'empty', errors: [{code, message}], ms}}
 */
export function runPrecheck(input = {}, opts = {}) {
  const t0 = Date.now();
  const ctx = input.ctx || precheckContext(input);
  const P = ctx.profile;
  const items = [], checks = [], errors = [];
  for (const c of allChecks()) {
    const over = P.sev?.[c.code];
    const row = { code: c.code, cat: c.cat, title: tOut(c.title), status: 'pass', count: 0, severity: over && over !== 'off' ? over : c.severity };
    checks.push(row);
    if (over === 'off' || opts.disabled?.has?.(c.code)) { row.status = 'off'; continue; }
    let raws;
    try { raws = c.run(ctx); } catch (err) { errors.push({ code: c.code, message: String(err?.message || err) }); row.status = 'error'; row.error = String(err?.message || err); continue; }
    if (raws == null) { row.status = 'skip'; continue; }
    let worst = null;
    for (const raw of raws) {
      // şiddet: profil üstüne yazması > madde içi (ör. önerilen alan uyarısı) > madde varsayılanı
      let sev = raw.severity || c.severity;
      if (over && over !== 'off') sev = severityRank(raw.severity || c.severity) < severityRank(c.severity) ? raw.severity : over;
      const f = makeFinding({ ...raw, code: c.code, severity: sev, fix: raw.fix ?? (c.fix ? tOut(c.fix) : null), source: PACK_ID }, { code: c.code, severity: sev }, { id: PACK_ID, source: PACK_ID });
      f.cat = c.cat;
      f.title = row.title;
      items.push(f);
      row.count++;
      if (!worst || severityRank(f.severity) < severityRank(worst)) worst = f.severity;
    }
    row.status = !worst ? 'pass' : worst === 'error' || worst === 'dimfail' ? 'fail' : worst === 'warning' || worst === 'unchecked' ? 'warn' : 'info';
  }
  sortFindings(items);
  items.sort((a, b) => CATEGORIES.findIndex((c) => c.id === a.cat) - CATEGORIES.findIndex((c) => c.id === b.cat) || severityRank(a.severity) - severityRank(b.severity));
  const counts = countFindings(items);
  const status = counts.error + (counts.dimfail || 0) > 0 ? 'blocked' : counts.warning + (counts.unchecked || 0) + errors.length > 0 ? 'warnings' : 'ready';
  // boş çizim + boş proje: denetlenecek bir şey yok; bulgular (ör. antet) yine listelenir
  const empty = nothingToCheck(ctx.doc, ctx.project);
  return { version: PRECHECK_VERSION, profile: { id: P.id, name: tOut(P.name) }, at: new Date().toISOString(), items, checks, counts, status: empty ? 'empty' : status, errors, ms: Date.now() - t0, ctx: opts.keepCtx ? ctx : undefined };
}

/** Durum metni (rapor dili) */
export function statusText(res) {
  const c = res.counts;
  const err = res.errors?.length ? ` ${tnOut('{n} madde çalıştırılamadı: kontrol edilemedi.', res.errors.length)}` : '';
  if (res.status === 'empty') return emptyText(tOut) + err;
  if (err && res.status === 'warnings' && !(c.warning + (c.unchecked || 0))) return err.trim();
  if (res.status === 'ready') return tOut('Ön kontrol temiz: gönderime hazır görünüyor (son kararı müellif verir).');
  if (res.status === 'warnings') return tOut('Hata yok, {w} uyarı var: uyarıları gözden geçirip gönderin.', { w: c.warning + (c.unchecked || 0) }) + err;
  return tOut('{e} hata, {w} uyarı: hatalar giderilmeden gönderilmesi önerilmez.', { e: c.error + (c.dimfail || 0), w: c.warning + (c.unchecked || 0) }) + err;
}

/** CSV (; ayraçlı, rapor dili) */
export function precheckCsv(res) {
  const R = [[tOut('Kategori'), tOut('Kod'), tOut('Şiddet'), tOut('Açıklama'), tOut('Pano'), tOut('Devre'), tOut('Öneri')]];
  for (const f of res.items) R.push([catLabel(f.cat), f.code, f.severity, toOut(f.message), f.refs.panel ?? '', f.refs.circuit ?? '', toOut(f.fix ?? '')]);
  for (const c of res.checks || []) if (c.status === 'error') R.push([catLabel(c.cat), c.code, 'unchecked', `${tOut('kontrol edilemedi')} — ${tOut('{code} çalıştırılamadı: {msg}', { code: c.code, msg: c.error })}`, '', '', '']);
  return '\ufeff' + R.map((r) => csvRow(r)).join('\r\n') + '\r\n';
}
