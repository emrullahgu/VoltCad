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
import { makeFinding, evaluate, createContext, sortFindings, countFindings, severityRank, listPacks } from './rules.js';
import { protectionPack, protCounts } from './net/protection.js';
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
import { rowKey } from './loadwords.js';
import { nothingToCheck, emptyText } from './verdict.js';
import { sheetOutput, hiddenItem, hiddenLayer, unseenItems } from './sheetvis.js';
import { isVpFrozen } from './vplayers.js';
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
 *   zorunlu · units: izinli INSUNITS · requireLayouts: en az bir pafta · requireTitle: antet zorunlu · requirePanel: devresi olan
 *   pano cetveli zorunlu (yoksa yalnız çizimde yük sembolü varsa aranır) · calcWarnings: hesap
 *   uyarılarını (warning) da listele · scales: izinli 1:N değerleri (boş: DEFAULT_SCALES)
 */
export const PROFILES = Object.freeze({
  genel: Object.freeze({
    id: 'genel', name: N_('Genel (temel kontrol)'), desc: N_('Her proje için temel kontroller: antet, devre etiketleri, hesap hataları, birim.'),
    titleRequired: ['PROJE', 'PAFTA_ADI'], titleRecommended: ['MUELLIF', 'TARIH', 'OLCEK'], layers: [], layersIfElec: [],
    units: [4, 5, 6], requireLayouts: false, requireTitle: false, requirePanel: false, calcWarnings: false, scales: [], sev: {},
  }),
  edas: Object.freeze({
    id: 'edas', name: N_('Dağıtım şirketi (EDAŞ) iç tesisat projesi'), desc: N_('İç tesisat / bina elektrik projesi onaya gönderilmeden önce: antet ve müellif bilgileri, pano cetveli, hesap uygunluğu, linye ve pafta düzeni.'),
    titleRequired: ['PROJE', 'YER', 'PAFTA_NO', 'PAFTA_ADI', 'OLCEK', 'MUELLIF', 'YAPI_SAHIBI', 'TARIH'], titleRecommended: ['CIZEN', 'KONTROL', 'REV'],
    layers: [TB_LAYER], layersIfElec: [LINYE_LAYER, 'E-PANO'], units: [4, 5, 6], requireLayouts: true, requireTitle: true, requirePanel: true, calcWarnings: true, scales: [],
    sev: { 'PRE.PRJ.NOPANEL': 'error', 'PRE.PRJ.META': 'warning' },
  }),
  belediye: Object.freeze({
    id: 'belediye', name: N_('Belediye / yapı ruhsatı eki'), desc: N_('Ruhsat eki elektrik projesi: antet, ada-parsel, yapı sahibi, müellif, ölçek ve pafta düzeni.'),
    titleRequired: ['PROJE', 'YER', 'PAFTA_NO', 'PAFTA_ADI', 'OLCEK', 'MUELLIF', 'YAPI_SAHIBI', 'TARIH'], titleRecommended: ['CIZEN', 'KONTROL'],
    layers: [TB_LAYER], layersIfElec: [], units: [4, 5, 6], requireLayouts: true, requireTitle: true, requirePanel: true, calcWarnings: false, scales: [],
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
  for (const k of ['requireLayouts', 'requireTitle', 'requirePanel', 'calcWarnings']) if (typeof over[k] === 'boolean') p[k] = over[k];
  if (over.sev && typeof over.sev === 'object') for (const [c, s] of Object.entries(over.sev)) if (/^PRE\.[A-Z.]+$/.test(c) && ['error', 'warning', 'info', 'off'].includes(s)) p.sev[c] = s;
  return p;
}

const SETTINGS = [['titleRequired', N_('Zorunlu antet alanları')], ['titleRecommended', N_('Önerilen antet alanları')], ['layers', N_('Zorunlu katmanlar')], ['layersIfElec', N_('Elektrik sembolü varsa zorunlu katmanlar')],
  ['units', N_('İzinli çizim birimleri')], ['scales', N_('İzinli ölçekler')], ['requireLayouts', N_('Pafta zorunlu')], ['requireTitle', N_('Antet zorunlu')], ['requirePanel', N_('Pano cetveli zorunlu')], ['calcWarnings', N_('Hesap uyarıları listelenir')]];
/** Etkin profilin VoltCAD varsayılanından farkları (rapor dilinde): ["ad: yeni (varsayılan: eski)"]; fark yoksa [] */
export function profileChanges(p) {
  const B = PROFILES[p?.id];
  if (!B) return [];
  const show = (k, v) => (typeof v === 'boolean' ? tOut(v ? 'evet' : 'hayır') : (v || []).map((x) => (/^title/.test(k) ? tbLabel(x) : k === 'units' ? unitName(x) : k === 'scales' ? `1:${fmtNumOut(x, 6)}` : x)).join(', ') || '—');
  const same = (a, b) => (Array.isArray(b) ? a?.length === b.length && b.every((x) => a.includes(x)) : a === b);
  const line = (name, now, def) => tOut('{name}: {now} (varsayılan: {def})', { name, now, def });
  return [...SETTINGS.filter(([k]) => !same(p[k], B[k])).map(([k, l]) => line(tOut(l), show(k, p[k]), show(k, B[k]))),
    ...[...new Set([...Object.keys(p.sev || {}), ...Object.keys(B.sev)])].filter((c) => p.sev?.[c] !== B.sev[c]).map((c) => line(c, p.sev?.[c] === 'off' ? tOut('kapalı') : sevText(p.sev?.[c]), sevText(B.sev[c])))];
}
const SEV_TEXT = { error: N_('hata'), warning: N_('uyarı'), info: N_('bilgi') };
const sevText = (s) => (SEV_TEXT[s] ? tOut(SEV_TEXT[s]) : '—');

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
/** Antet ölçeği pencerelerin tek tek okunacağını söylüyor mu ("diğerleri belirtilen ölçekte", "ölçeksiz", "as noted", "NTS"): yazılmayan pencere ölçeği hata değildir */
export const scaleNoted = (text) => /belirt|göster|üzerinde|altında|detay|muhtelif|çeşitli|değişken|ölçeksiz|\bnts\b|not to scale|noted|shown|indicated|varies|various|detail|angegeben|maßstabslos|indiqu|indicad|indicat|podan|wskazan|указан|図示|如图|见图|도면|مبين/.test(String(text ?? '').toLowerCase().replace(/\u0307/g, ''));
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
    // out: çıktıda ne göründüğü (src/sheetvis.js); pid: nesnenin out.pd içindeki kimliği (yüklü olmayan paftada id boştur)
    layouts: (doc?.layouts || []).map((L) => {
      const out = sheetOutput(doc, L);
      return { out, L, name: String(L.name ?? ''), items: out.live ? layoutItems(L).map((x) => ({ ...x, pid: x.id })) : out.pd.order.map((pid) => ({ id: null, pid, e: out.pd.items.get(pid)?.e })).filter((x) => x.e), viewports: Array.isArray(L.viewports) ? L.viewports : [] };
    }),
    model: doc ? doc.order.map((id) => ({ id, e: doc.items.get(id)?.e })).filter((x) => x.e) : [],
    titleBlocks: input.titleBlocks || [],
    rulesInput: input.rules || null,
    ignored: input.ignored || null,
  };
  /** Antetler: [{sheet, id, e, lay, hidden: çıktıda görünmeme nedeni | null}] (paftalar + model) */
  ctx.antets = () => {
    if (ctx._antets) return ctx._antets;
    const out = [];
    for (const lay of ctx.layouts) for (const it of lay.items) if (isTitleBlock(it.e, ctx.titleBlocks)) out.push({ sheet: lay.name, ...it, lay, hidden: hiddenItem(lay.out.pd, it.pid, lay.out.page) });
    for (const it of ctx.model) if (isTitleBlock(it.e, ctx.titleBlocks)) out.push({ sheet: 'Model', ...it, lay: null, hidden: hiddenItem(doc, it.id) });
    return (ctx._antets = out);
  };
  /** Çıktıda görünen antetler; judged: içlerinde denetimi "uygun" yapabilecek (pafta varsa paftadaki) antet var mı */
  ctx.titles = () => { const A = ctx.antets().filter((a) => !a.hidden); return { A, judged: A.some((a) => a.lay || !ctx.layouts.length) }; };
  /** Devresi olan panolar: devresiz pano (ör. dokunulmamış varsayılan pano) hiçbir devre / hesap maddesini "uygun" yapmaz */
  ctx.panels = ctx.list.filter((p) => p.circuits?.length);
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

const WHY = { frozen: N_('dondurulmuş'), off: N_('kapalı'), noplot: N_('çizdirilmiyor'), outside: N_('kâğıdın dışında'), empty: N_('boş'), invalid: N_('geçersiz') };
const whyOut = (w) => tOut(WHY[w] || w);
/** Bulgu yoksa: denetlenecek şey gerçekten vardı → [] (uygun), yoktu → null (uygulanmadı) */
const orSkip = (out, judged) => (out.length || judged ? out : null);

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
        const has = new Set(ctx.titles().A.filter((a) => a.lay).map((a) => a.lay));
        return ctx.layouts.filter((lay) => !has.has(lay)).map((lay) => {
          const h = ctx.antets().find((a) => a.lay === lay);
          return h ? { severity: sev, key: `gizli|${lay.name}`, message: tOut('Pafta "{s}": antet var ama çıktıda görünmüyor ({why})', { s: lay.name, why: whyOut(h.hidden) }), refs: { ents: [ref(lay.name, h)] } }
            : { severity: sev, key: lay.name, message: tOut('Pafta "{s}": antet yok (VC_ANTET ya da PROJE / PAFTA_NO / ÖLÇEK öznitelikli blok)', { s: lay.name }) };
        });
      }
      if (ctx.titles().A.length) return [];
      const h = ctx.antets()[0];
      if (h) return [{ severity: sev, key: 'gizli', message: tOut('Çizimdeki antet çıktıda görünmüyor ({why})', { why: whyOut(h.hidden) }), refs: { ents: [ref('Model', h)] } }];
      return [{ severity: sev, message: tOut('Çizimde antet bulunamadı (VC_ANTET ya da PROJE / PAFTA_NO / ÖLÇEK öznitelikli blok)') }];
    },
  },
  {
    code: 'PRE.TB.FIELD', cat: 'title', severity: 'error', title: N_('Antet alanları dolu'),
    fix: N_('Antetin boş alanlarını Özellikler sekmesinden doldurun; proje bilgileri için Proje bilgileri penceresi'),
    run(ctx) {
      const { A, judged } = ctx.titles();
      if (!A.length || !(n(ctx.profile.titleRequired) + n(ctx.profile.titleRecommended))) return null;
      const out = [];
      for (const a of A) {
        const val = (tag) => { const at = (a.e.attribs || []).find((x) => String(x.tag).toUpperCase() === tag); return at ? attrValue(at) : null; };
        const has = (tag) => (a.e.attribs || []).some((x) => String(x.tag).toUpperCase() === tag);
        const miss = ctx.profile.titleRequired.filter((tag) => has(tag) || a.e.name === TB_NAME ? !val(tag) : true);
        const rec = ctx.profile.titleRecommended.filter((tag) => (has(tag) || a.e.name === TB_NAME) && !val(tag));
        const where = a.sheet === 'Model' ? tcOut('sekme', 'Model') : tOut('Pafta "{s}"', { s: a.sheet });
        if (miss.length) out.push({ severity: 'error', key: 'req', message: tOut('{where}: antette zorunlu alan boş: {list}', { where, list: miss.map(tbLabel).join(', ') }), refs: { ents: [ref(a.sheet, a)] }, data: { tags: miss } });
        if (rec.length) out.push({ severity: 'warning', key: 'rec', message: tOut('{where}: antette önerilen alan boş: {list}', { where, list: rec.map(tbLabel).join(', ') }), refs: { ents: [ref(a.sheet, a)] }, data: { tags: rec } });
        // değeri dolu ama çıktıda görünmeyen (gizli öznitelik ya da kapalı / donuk / çizdirilmeyen katman) ve blokta hiç bulunmayan alanlar
        const hid = [...ctx.profile.titleRequired, ...ctx.profile.titleRecommended].filter((tag) => { const at = (a.e.attribs || []).find((x) => String(x.tag).toUpperCase() === tag); return at && attrValue(at) && ((at.flags & 1 && +ctx.doc.header?.ATTMODE !== 2) || hiddenLayer(ctx.doc.layers, at.layer ?? a.e.layer)); });
        if (hid.length) out.push({ severity: 'warning', key: 'gizli', message: tOut('{where}: antet alanı dolu ama çıktıda görünmüyor: {list}', { where, list: hid.map(tbLabel).join(', ') }), refs: { ents: [ref(a.sheet, a)] }, data: { tags: hid } });
        const abs = ctx.profile.titleRecommended.filter((tag) => !has(tag) && a.e.name !== TB_NAME);
        if (abs.length) out.push({ severity: 'info', key: 'yok', message: tOut('{where}: antette önerilen alan bulunmuyor: {list}', { where, list: abs.map(tbLabel).join(', ') }), refs: { ents: [ref(a.sheet, a)] }, data: { tags: abs } });
      }
      return orSkip(out, judged);
    },
  },
  {
    code: 'PRE.TB.SHEETNO', cat: 'title', severity: 'warning', title: N_('Pafta numaraları tekil'),
    fix: N_('Her paftaya ayrı pafta numarası verin'),
    run(ctx) {
      const A = ctx.titles().A.filter((a) => a.lay);
      if (!A.length) return null;
      const by = new Map(), none = [];
      for (const a of A) { const k = String(getAttr(a.e, 'PAFTA_NO') ?? '').trim(); if (!k) { none.push(a); continue; } if (!by.has(k)) by.set(k, []); by.get(k).push(a); }
      const out = [];
      for (const [no, L] of by) if (L.length > 1) out.push({ key: no, message: tOut('Pafta numarası {no} birden çok paftada: {list}', { no, list: L.map((a) => a.sheet).join(', ') }), refs: { ents: L.map((a) => ref(a.sheet, a)) } });
      if (none.length) out.push({ severity: A.length > 1 ? 'warning' : 'info', key: 'bos', message: tOut('Pafta numarası yazılmamış: {list}', { list: none.map((a) => a.sheet).join(', ') }), refs: { ents: none.map((a) => ref(a.sheet, a)) } });
      return out;
    },
  },
  {
    code: 'PRE.TB.REV', cat: 'title', severity: 'warning', title: N_('Antet revizyonu son revizyonla aynı'),
    fix: N_('REVIZYON komutuyla revizyonu işleyin ya da antetteki REV. alanını düzeltin'),
    run(ctx) {
      const { A, judged } = ctx.titles();
      const list = ctx.doc ? revStateOf({ vcRevisions: ctx.doc.vcRevisions }).list : [];
      if (!A.length || !list.length) return null;
      const last = String(list[list.length - 1].rev);
      const out = [];
      for (const a of A) {
        const v = getAttr(a.e, 'REV');
        if (String(v ?? '').trim() === last) continue;
        out.push({ key: `${a.sheet}#${a.id}`, message: tOut('{sheet}: antette REV. "{v}", son revizyon "{last}"', { sheet: a.sheet, v: String(v ?? '').trim() || '—', last }), refs: { ents: [ref(a.sheet, a)] } });
      }
      return orSkip(out, judged);
    },
  },
  // ---- devreler
  {
    code: 'PRE.CIR.LABEL', cat: 'circuit', severity: 'warning', title: N_('Devrelerin açıklaması (etiketi) var'),
    fix: N_('Pano cetvelinde devre açıklamasını yazın (ör. "Salon aydınlatma")'),
    run(ctx) {
      if (!ctx.panels.length) return null;
      const out = [];
      for (const pn of ctx.list) for (const [i, c] of (pn.circuits || []).entries()) if (!String(c.desc ?? '').trim()) out.push({ message: tOut('{panel}/{no}: devre açıklaması boş', { panel: pn.name, no: rowKey(c, i) }), refs: { panel: pn.name, circuit: rowKey(c, i) } });
      return out;
    },
  },
  {
    code: 'PRE.CIR.NO', cat: 'circuit', severity: 'error', title: N_('Devre numaraları dolu ve tekil'),
    fix: N_('Pano cetvelinde her devreye panoda tekil bir numara verin'),
    run(ctx) {
      if (!ctx.panels.length) return null;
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
      return orSkip(out, ctx.panels.length);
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
      if (A.error) out.push({ key: 'err|hesap', message: tOut('Kural çalıştırılamadı ({rule}): {msg}', { rule: 'TESISATDENETIM', msg: A.error }) });
      // karşılaştırma modeldeki sembollerledir: çıktıda görünmeyen sembol cetvelde olup gönderilen paftada yoktur
      const sheets = ctx.layouts.map((l) => l.out), syms = ctx.symbols().map((s) => s.id);
      const lost = !sheets.length || sheets.some((s) => s.windows.some((w) => !w.state)) ? unseenItems(ctx.doc, syms, sheets) : [];
      if (lost.length) out.push({ key: 'gorunmeyen', message: tOut('{n} elektrik sembolü çıktıda görünmüyor (katmanı kapalı, dondurulmuş, çizdirilmiyor ya da hiçbir pencerede değil)', { n: lost.length }), fix: tOut('Katmanı açın / çözün ya da görünüm penceresini sembolleri gösterecek biçimde ayarlayın'), refs: { ents: lost.slice(0, 200).map((id) => ref('Model', { id, e: ctx.doc.items.get(id)?.e })) } });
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
      return orSkip(out, A.scope.loads + A.scope.panos + A.scope.routes > 0); // çizimde sembol / güzergâh yok: cetvelle karşılaştırılacak bir şey yok
    },
  },
  // ---- hesaplar
  {
    code: 'PRE.CALC', cat: 'calc', severity: 'error', title: N_('Hesapların uygunluğu (pano ve ağ denetimi)'),
    fix: N_('MESAJLAR / KURALDENETIM listesindeki bulguları giderin; kesit, koruma ve gerilim düşümü pano cetvelinde düzeltilir'),
    run(ctx) {
      if (!ctx.panels.length) return null;
      // koruma paketi (TN-C / TT / IT, KAK tipi, PEN) uygulamada kayıtlıdır; değilse burada kurulur: ön kontrol MESAJLAR ile aynı yargıyı verir
      const packs = ['panel', ...(ctx.doc ? ['net'] : []), 'protection'], all = listPacks();
      const ev = evaluate(ctx.rulesCtx(), { packs, packList: all.some((p) => p.id === 'protection') ? all : [...all, protectionPack()], ignored: ctx.ignored, keepFixed: false });
      const out = [];
      let quiet = 0;
      for (const f of ev.findings) {
        if (f.pack === 'protection' && !protCounts(f)) continue; // rapor sonucuyla aynı kapsam (src/rules/report.js protectionErrors)
        if (f.severity === 'warning' && f.state !== 'ignored' && !ctx.profile.calcWarnings) quiet++;
        const sev = f.severity === 'error' || f.severity === 'dimfail' ? 'error' : f.severity === 'unchecked' ? 'warning' : f.severity === 'warning' ? (ctx.profile.calcWarnings ? 'warning' : null) : null;
        if (!sev) continue;
        out.push({ severity: sev, key: f.id, message: `${f.code}: ${f.message}`, clause: f.clause, fix: f.fix || undefined, refs: f.refs, data: { rule: f.code, pack: f.pack }, ...(f.state === 'ignored' ? { ignored: ctx.ignored?.items?.[f.id] || ctx.ignored?.items?.[f.oldId] || {} } : {}) });
      }
      ctx.quiet = quiet; // sonuç satırında söylenir (statusText)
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
        for (const [i, c] of (pn.circuits || []).entries()) if (+c.Iz > 0) out.push({ severity: 'info', key: `iz|${pn.name}|${rowKey(c, i)}`, message: tOut('{panel}/{no}: Iz elle girilmiş ({v} A)', { panel: pn.name, no: rowKey(c, i), v: c.Iz }), refs: { panel: pn.name, circuit: rowKey(c, i) } });
      }
      return orSkip(out, false); // elle girilmiş değer yok: doğrulanacak bir şey yok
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
        else if (hiddenLayer(ctx.doc.layers, name)) out.push({ key: `gizli|${name}`, message: tOut('Zorunlu katman "{name}" çıktıda görünmüyor ({why})', { name, why: whyOut(hiddenLayer(ctx.doc.layers, name)) }) });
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
      const count = (e) => used.set(String(e.layer ?? '0'), (used.get(String(e.layer ?? '0')) || 0) + 1);
      for (const it of ctx.model) count(it.e);
      const inModel = new Set(used.keys());
      for (const lay of ctx.layouts) for (const it of lay.items) if (it.e.type !== 'VIEWPORT') count(it.e);
      if (!used.size) return null;
      const wins = ctx.layouts.flatMap((l) => l.out.windows.filter((w) => !w.state)); // modeli gösteren pencereler
      const out = [];
      for (const [name, L] of ctx.doc.layers) {
        if (!used.get(name)) continue;
        if (L.off || L.frozen) out.push({ severity: 'info', key: name, message: tOut('Katman "{name}" {state} ({n} nesne)', { name, state: L.frozen ? tOut('dondurulmuş') : tOut('kapalı'), n: used.get(name) }) });
        else if (L.noPlot || hiddenLayer(ctx.doc.layers, name) === 'noplot') out.push({ ...(/^defpoints$/i.test(name) ? { severity: 'info' } : {}), key: name, /* DEFPOINTS bilerek çizdirilmez */ message: tOut('Katman "{name}" çizdirilmiyor ({n} nesne)', { name, n: used.get(name) }) });
        else if (wins.length && inModel.has(name) && wins.every((w) => isVpFrozen(w.vp, name))) out.push({ severity: 'info', key: `vp|${name}`, message: tOut('Katman "{name}" bütün görünüm pencerelerinde dondurulmuş', { name }) });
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
      if (!ctx.model.length) return null;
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
      // pafta zorunluysa ve hiçbir paftada model görünmüyorsa gönderilecek çizim yoktur: hata
      const severity = ctx.profile.requireLayouts && !ctx.layouts.some((lay) => lay.out.windows.some((w) => !w.state)) ? 'error' : 'warning';
      for (const lay of ctx.layouts) {
        const W = lay.out.windows, bad = W.filter((w) => w.state);
        const why = (l) => [...new Set(l.map((w) => whyOut(w.state)))].join(', ');
        if (!W.length) out.push({ severity, key: lay.name, message: tOut('Pafta "{s}": görünüm penceresi yok', { s: lay.name }) });
        else if (bad.length === W.length) out.push({ severity, key: `gizli|${lay.name}`, message: tOut('Pafta "{s}": görünüm penceresi var ama model çıktıda görünmüyor (pencere {why})', { s: lay.name, why: why(bad) }), fix: tOut('Pencereyi açın (MVIEW), modele odaklayın ve pencerede dondurulmuş katmanları çözün') });
        else if (bad.length) out.push({ severity: 'info', key: `kismi|${lay.name}`, message: tOut('Pafta "{s}": {n} görünüm penceresi çıktıda boş kalıyor ({why})', { s: lay.name, n: bad.length, why: why(bad) }) });
      }
      return out;
    },
  },
  {
    code: 'PRE.SCALE', cat: 'units', severity: 'warning', title: N_('Pencere ölçekleri standart ve antetle uyumlu'),
    fix: N_('Pencere ölçeğini standart bir değere (1:50, 1:100 …) getirin; antetteki ÖLÇEK alanını güncelleyin'),
    run(ctx) {
      const seen = (l) => l.out.windows.filter((w) => !w.state).map((w) => w.vp); // yalnız çıktıda görünen pencereler
      const lays = ctx.layouts.filter((l) => seen(l).length);
      if (!lays.length) return null;
      const allowed = (ctx.profile.scales.length ? ctx.profile.scales : DEFAULT_SCALES.map(scaleN)).map(Number);
      const isStd = (N) => allowed.some((a) => Math.abs(a - N) <= 1e-3 * Math.max(1, a));
      const out = [];
      let titled = false;
      for (const lay of lays) {
        const um = ctx.unitMm / layoutPageUnitMm(ctx.doc, lay.name); // inç kâğıtlı paftada pencere yüksekliği inçtir
        const Ns = [...new Set(seen(lay).map((v) => Math.round((v.viewHeight * um) / v.height * 100) / 100))];
        for (const N of Ns) if (!isStd(N)) out.push({ key: `${lay.name}|${N}`, message: tOut('Pafta "{s}": pencere ölçeği 1:{N} standart değil', { s: lay.name, N: fmtNumOut(N, 6) }) });
        const ant = ctx.titles().A.find((a) => a.lay === lay);
        const ol = ant ? String(getAttr(ant.e, 'OLCEK') ?? '').trim() : null;
        if (ant) titled = true;
        if (ant && !ol) out.push({ severity: 'info', key: `${lay.name}|yok`, message: tOut('Pafta "{s}": antette ölçek yazmıyor, pencere ölçeğiyle karşılaştırılamadı', { s: lay.name }) });
        if (ant && ol && Ns.length) {
          // antette yazan her ölçek paftadaki bir pencerede bulunmalı; her pencerenin ölçeği de antette yazmalı
          const yazan = statedScales(ol), ayni = (N, v) => Math.abs(N - v) <= 1e-3 * Math.max(1, N);
          const eksik = yazan.length && !scaleNoted(ol) ? Ns.filter((v) => !yazan.some((N) => ayni(N, v))) : [];
          if (yazan.some((N) => !Ns.some((v) => ayni(N, v))) || eksik.length) out.push({ key: `${lay.name}|tb`, message: tOut('Pafta "{s}": antette ölçek {tb}, pencere {vp}', { s: lay.name, tb: String(ol), vp: scaleText(seen(lay), um) }), refs: { ents: [ref(lay.name, ant)] } });
        }
      }
      return orSkip(out, titled); // antet yoksa ölçek hiçbir şeyle karşılaştırılmadı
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
      // besleme panosu (altında pano olan) devresiz olabilir; öbür devresiz panolar eksik cetveldir
      if (ctx.panels.length) return ctx.list.filter((p) => !p.circuits?.length && !ctx.list.some((q) => q.parent === p.name)).map((p) => ({ severity: 'warning', key: `bos|${p.name}`, message: tOut('Pano "{name}": cetvelinde devre yok', { name: p.name }), refs: { panel: p.name } }));
      const load = ctx.symbols().some((s) => s.cat !== 'pano');
      if (load && !ctx.list.length) return [{ message: tOut('Çizimde elektrik yük sembolleri var ama projede pano cetveli yok') }];
      return load || ctx.profile.requirePanel ? [{ key: 'bos', message: tOut('Devresi olan pano cetveli yok: devreler ve hesaplar kontrol edilemedi') }] : null;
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
 *   counts, status: 'ready'|'warnings'|'blocked'|'empty', errors: [{code, message}], ms,
 *   profile.changes: profilin varsayılandan farkları · ignored: MESAJLAR'da yok sayılmış, bu yüzden sayıma girmeyen bulgular ({…bulgu, note, ignoredAt}) ·
 *   quiet: profil istemediği için listelenmeyen hesap uyarısı sayısı ·
 *   suppressed: varsayılan profilde çıkacak ama değiştirilen ayar yüzünden listelenmeyen hata / uyarılar}
 * Yok sayılan bulgu ya da ayarla gizlenen hata varken sonuç "ready" olmaz (madde de "uygun" görünmez).
 */
export function runPrecheck(input = {}, opts = {}) {
  const t0 = Date.now();
  const ctx = input.ctx || precheckContext(input);
  const P = ctx.profile;
  const items = [], checks = [], errors = [], ignored = [];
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
      if (raw.ignored) { f.state = 'ignored'; f.note = String(raw.ignored.note || ''); f.ignoredAt = String(raw.ignored.at || ''); ignored.push(f); row.ignored = (row.ignored || 0) + 1; continue; }
      items.push(f);
      row.count++;
      if (!worst || severityRank(f.severity) < severityRank(worst)) worst = f.severity;
    }
    row.status = !worst ? 'pass' : worst === 'error' || worst === 'dimfail' ? 'fail' : worst === 'warning' || worst === 'unchecked' ? 'warn' : 'info';
    if (row.ignored && row.status !== 'fail') row.status = 'warn';
  }
  sortFindings(items);
  items.sort((a, b) => CATEGORIES.findIndex((c) => c.id === a.cat) - CATEGORIES.findIndex((c) => c.id === b.cat) || severityRank(a.severity) - severityRank(b.severity));
  const counts = countFindings(items);
  // değiştirilen ayarın gizledikleri: aynı bağlam varsayılan profille de değerlendirilir
  const changes = profileChanges(P), suppressed = [];
  if ((changes.length || opts.disabled?.size) && !opts.base) {
    const rank = new Map(items.map((f) => [f.id, severityRank(f.severity)]));
    for (const f of runPrecheck({ ctx: { ...ctx, profile: customizeProfile(P.id) } }, { base: true }).items) if (f.severity !== 'info' && !(rank.get(f.id) <= severityRank(f.severity))) suppressed.push(f);
  }
  for (const f of suppressed) { const row = checks.find((c) => c.code === f.code); if (row && ['pass', 'skip', 'info', 'off'].includes(row.status)) row.status = f.severity === 'warning' || f.severity === 'unchecked' ? (row.status === 'off' ? 'off' : 'info') : 'warn'; }
  const hidden = suppressed.filter((f) => f.severity === 'error' || f.severity === 'dimfail').length;
  const status = counts.error + (counts.dimfail || 0) > 0 ? 'blocked' : counts.warning + (counts.unchecked || 0) + errors.length + ignored.length + hidden > 0 ? 'warnings' : 'ready';
  // boş çizim + boş proje: denetlenecek bir şey yok; bulgular (ör. antet) yine listelenir
  const empty = nothingToCheck(ctx.doc, ctx.project);
  return { version: PRECHECK_VERSION, profile: { id: P.id, name: tOut(P.name), changes }, ignored, suppressed, quiet: ctx.quiet || 0, at: new Date().toISOString(), items, checks, counts, status: empty ? 'empty' : status, errors, ms: Date.now() - t0, ctx: opts.keepCtx ? ctx : undefined };
}

/** Durum metni (rapor dili) */
export function statusText(res) {
  const c = res.counts;
  const err = res.errors?.length ? ` ${tnOut('{n} madde çalıştırılamadı: kontrol edilemedi.', res.errors.length)}` : '';
  // temiz olmayan / sınırlı denetim her durumda aynı satırda söylenir
  const ign = res.ignored?.length || 0, sup = res.suppressed?.length || 0, skip = (res.checks || []).filter((x) => x.status === 'skip').length;
  const tail = [ign ? tOut('Yok sayılan bulgu: {n}.', { n: ign }) : '', sup ? tOut('Değiştirilen profil ayarı yüzünden listelenmeyen bulgu: {n}.', { n: sup }) : '', !sup && res.profile?.changes?.length ? tOut('Profil ayarları bu projede değiştirilmiş.') : '',
    res.quiet ? tOut('Bu profil hesap uyarılarını listelemiyor: {n} uyarı var (MESAJLAR).', { n: res.quiet }) : '',
    res.status === 'ready' && skip ? tOut('Denetlenecek verisi olmadığı için uygulanmayan madde: {n}.', { n: skip }) : ''].filter(Boolean).map((x) => ` ${x}`).join('');
  if (res.status === 'empty') return emptyText(tOut) + err;
  const w = c.warning + (c.unchecked || 0);
  if (res.status === 'warnings' && !w) return (err + tail).trim();
  if (res.status === 'ready') return tOut('Ön kontrol temiz: gönderime hazır görünüyor (son kararı müellif verir).') + tail;
  if (res.status === 'warnings' && (ign || sup)) return tOut('Açık hata yok, {w} uyarı var.', { w }) + err + tail;
  if (res.status === 'warnings') return tOut('Hata yok, {w} uyarı var: uyarıları gözden geçirip gönderin.', { w }) + err + tail;
  return tOut('{e} hata, {w} uyarı: hatalar giderilmeden gönderilmesi önerilmez.', { e: c.error + (c.dimfail || 0), w }) + err + tail;
}

/** CSV (; ayraçlı, rapor dili) */
export function precheckCsv(res) {
  const R = [[tOut('Kategori'), tOut('Kod'), tOut('Şiddet'), tOut('Açıklama'), tOut('Pano'), tOut('Devre'), tOut('Öneri')]];
  for (const f of res.items) R.push([catLabel(f.cat), f.code, f.severity, toOut(f.message), f.refs.panel ?? '', f.refs.circuit ?? '', toOut(f.fix ?? '')]);
  for (const c of res.checks || []) if (c.status === 'error') R.push([catLabel(c.cat), c.code, 'unchecked', `${tOut('kontrol edilemedi')} — ${tOut('{code} çalıştırılamadı: {msg}', { code: c.code, msg: c.error })}`, '', '', '']);
  const extra = (list, why) => { for (const f of list || []) R.push([catLabel(f.cat), f.code, `${f.severity} (${why})`, [toOut(f.message), f.note].filter(Boolean).join(' — '), f.refs.panel ?? '', f.refs.circuit ?? '', '']); };
  extra(res.ignored, tOut('yok sayıldı')); extra(res.suppressed, tOut('ayarla kapatıldı'));
  for (const s of res.profile?.changes?.length ? res.profile.changes : [tOut('Profil ayarları VoltCAD varsayılanında')]) R.push([tOut('Kontrol profili'), '', 'info', `${res.profile?.name || ''} — ${s}`, '', '', '']);
  return '\ufeff' + R.map((r) => csvRow(r)).join('\r\n') + '\r\n';
}
