// Teknik şartname üretici (S25 kalanı) — saf mantık, DOM yok.
// Girdi: keşif/maliyet kalemleri (src/boqcost.js costQuantities + computeCost; poz eşlemesi ve fiyat listeleri MALIYET
// sekmesinden), cihaz kataloğu kayıtları (src/catalog.js; pano projesindeki ve çizimdeki katalog başvuruları, yoksa
// kalem adından jenerik kayıt tahmini) ve kendi şablonlarımız (forms/sartname/*.vform: .vform rapor şablonu +
// options.spec şartname metni). Çıktı: numaralı bölümler, kalem başına teknik metin (poz no + katalog nitelikleri),
// eşlenmemiş / katalogsuz kalemler için uyarı satırları; düz metin, rapor satırları (registerReportSource "sartname"),
// XLSX tablosu ve PDF (src/pdfdoc.js).
// Şablon dili bilinçli olarak küçüktür (eval yok): {ad} ya da {ad|varsayılan} yer tutucu; [[ … ]] isteğe bağlı parça —
// içindeki yer tutuculardan biri boşsa parça tümüyle düşer.
// Arayüz: src/ext/budget.js (SARTNAME) · Belge: docs/features/budget.md
import { computeCost, resolvePrice, CATS, deviceName, rcboName } from '../boqcost.js';
import { normCable, lineName, isRcbo } from '../boq.js';
import { computeProject, rcdOf } from '../panel.js';
import { KINDS, rangeText } from '../catalog.js';
import { blockKey } from '../count.js';
import { parseCableText } from '../cabletext.js';
import { fold, unitLabelOut } from '../prices.js';
import { parseVform } from '../reports.js';
import { PdfDoc, wrap } from '../pdfdoc.js';

import { numLocale, getOutLang, tOut, t, N_ } from '../i18n.js';
import { pctOut, srcOut, itemOut, dateOut } from '../i18nout.js';
export const SPEC_SCHEMA = 'voltcad.sartname/1';
/** Rapor kaynağı adı (registerReportSource) */
export const SPEC_SOURCE = 'sartname';
/** Kalem durumları */
export const SPEC_STATUS = { ok: N_('eksiksiz'), nopoz: N_('poz eşlenmedi'), missing: N_('poz listede yok'), nocatalog: N_('katalog niteliği yok') };

const str = (v) => (v == null ? '' : String(v));
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);
const nf = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '' : (+(+v).toFixed(d)).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d }));

// ---------------------------------------------------------------- şablon dili

/**
 * Yer tutucuları doldurur. {ad} / {ad|varsayılan}; [[ … ]] içindeki yer tutuculardan biri boşsa parça düşer.
 * Değer işlevi çağrılmaz, ifade değerlendirilmez (eval yok).
 * @param {string} tpl
 * @param {Object<string, any>} vars düz anahtarlar ("attr.In" gibi noktalı adlar da düz anahtardır)
 */
export function fillTemplate(tpl, vars = {}) {
  const val = (name, def) => {
    const v = Object.prototype.hasOwnProperty.call(vars, name) ? vars[name] : null; // kalıtılan ad (constructor …) okunmaz
    const s = Array.isArray(v) ? v.filter((x) => x != null && x !== '').join(', ') : v == null ? '' : typeof v === 'number' ? nf(v, 4) : String(v);
    return s.trim() ? s : def ?? '';
  };
  const sub = (s, track) => s.replace(/\{([A-Za-z0-9_.]+)(?:\|([^{}]*))?\}/g, (_, name, def) => {
    const v = val(name, def);
    if (!v && track) track.empty = true;
    return v;
  });
  const out = String(tpl ?? '').replace(/\[\[([\s\S]*?)\]\]/g, (_, part) => { const t = { empty: false }; const s = sub(part, t); return t.empty ? '' : s; });
  return sub(out, null).replace(/[ \t]{2,}/g, ' ').replace(/\s+([,.;:])/g, '$1').trim();
}

// ---------------------------------------------------------------- şablon (.vform + options.spec)

const DEFAULT_WARN = Object.freeze({
  nopoz: N_('UYARI: "{item}" kalemi ({qty} {unit}) için birim fiyat pozu eşlenmemiş. MALIYET sekmesinden poz atayın ya da fiyat listesi yükleyin (FIYATAL).'),
  missing: N_('UYARI: "{item}" kalemine atanan "{poz}" pozu yüklü fiyat listelerinde bulunamadı.'),
  nocatalog: N_('UYARI: "{item}" kalemi için katalog kaydı bağlı değil; teknik nitelikler kalem adından okunabildiği kadarıyla yazıldı. KATALOG ile kayıt atayın.'),
});
/** Varsayılan uyarı şablonları çıktı dilinde ({item} vb. yer tutucular fillTemplate ile doldurulur) */
const defaultWarn = () => Object.fromEntries(Object.entries(DEFAULT_WARN).map(([k, v]) => [k, tOut(v)]));

/**
 * Şartname tanımını doğrular/tamamlar.
 * spec: {schema, intro: [..], general: [{title, text: [..]}], sections: [{id, title, cats: [..], kinds?: [..], match?: regex,
 *        intro: [..], clauses: [..], items: {tür: şablon, default: şablon}}], itemDefault, closing: [{title, text}], warnings: {nopoz, missing, nocatalog}}
 */
export function normalizeSpec(o) {
  const errors = [], warnings = [];
  const s = isObj(o) ? o : {};
  if (!isObj(o)) errors.push(t('Şablonda şartname tanımı (options.spec) yok'));
  if (s.schema && s.schema !== SPEC_SCHEMA) warnings.push(t('Bilinmeyen şartname şeması "{schema}" (beklenen {SPEC_SCHEMA})', { schema: s.schema, SPEC_SCHEMA }));
  const texts = (v) => arr(v).map(str).filter((x) => x.trim());
  const blocks = (v) => arr(v).filter(isObj).map((b) => ({ title: str(b.title), text: texts(b.text) })).filter((b) => b.title || b.text.length);
  const spec = {
    schema: SPEC_SCHEMA,
    intro: texts(s.intro),
    general: blocks(s.general),
    sections: arr(s.sections).filter(isObj).map((x, i) => ({
      id: str(x.id || `b${i + 1}`), title: str(x.title || x.id || tOut('Bölüm {v}', { v: i + 1 })), cats: texts(x.cats), kinds: texts(x.kinds).map((k) => k.toLowerCase()),
      match: str(x.match), intro: texts(x.intro), clauses: texts(x.clauses), items: isObj(x.items) ? Object.fromEntries(Object.entries(x.items).map(([k, v]) => [k.toLowerCase(), str(v)])) : {},
    })),
    itemDefault: str(s.itemDefault || '{item}: {qty} {unit}.[[ Nitelikler: {attrs}.]]'),
    closing: blocks(s.closing),
    warnings: { ...defaultWarn(), ...(isObj(s.warnings) ? Object.fromEntries(Object.entries(s.warnings).map(([k, v]) => [k, str(v)])) : {}) },
    attrsLimit: Number.isFinite(+s.attrsLimit) && +s.attrsLimit > 0 ? +s.attrsLimit : 8,
  };
  for (const sec of spec.sections) if (sec.match) { try { new RegExp(sec.match, 'i'); } catch { errors.push(t('Bölüm "{title}": geçersiz düzenli ifade "{match}"', { title: sec.title, match: sec.match })); sec.match = ''; } }
  if (!spec.sections.length) warnings.push(t('Şartnamede bölüm yok: tüm kalemler "Diğer kalemler" altında toplanır'));
  return { spec, errors, warnings };
}

/**
 * forms/sartname/*.vform metni → {form, spec, errors, warnings}. form: .vform rapor şablonu (src/reports.js normalizeForm);
 * spec: form.options.spec (normalizeSpec).
 */
export function parseSpecForm(text, opt = {}) {
  const r = parseVform(text, opt);
  if (!r.form) return { form: null, spec: null, errors: r.errors, warnings: r.warnings };
  const s = normalizeSpec(r.form.options?.spec);
  return { form: r.form, spec: s.spec, errors: [...r.errors, ...s.errors], warnings: [...r.warnings, ...s.warnings] };
}

// ---------------------------------------------------------------- kalem adından ipuçları

const numTr = (s) => { const v = Number(String(s).replace(',', '.')); return Number.isFinite(v) ? v : null; };
/**
 * Keşif kalem adından tür ve nitelik ipucu (src/boqcost.js costQuantities kalem adları ile aynı kalıplar).
 * @returns {{type: 'cable'|'mcb'|'rcbo'|'mccb'|'rcd'|'main'|'panel'|'symbol'|'linear'|'other', ...}}
 */
export function itemHint(row) {
  const cat = str(row?.cat), item = str(row?.item);
  if (cat === 'Kablolar') {
    const p = parseCableText(item), m = p && /^(?:\d+\s*x\s*\(?\s*)?([\p{L}\d-]+(?:\s+(?!\d+\s*x)[\p{L}\d-]+)?)/u.exec(item.slice(0, p.at[0]));
    if (m) return { type: 'cable', series: m[1].trim(), cores: p.single ? 1 : p.cores, S: p.S };
    return { type: 'cable' };
  }
  if (cat === 'Şalt') {
    let m = /\(MCB\)\s*([A-Z])\s*(\d+(?:[.,]\d+)?|\?)\s*A\s*(\d)P/i.exec(item);
    if (m) return { type: 'mcb', curve: m[1].toUpperCase(), In: numTr(m[2]), poles: +m[3] };
    m = /\(RCBO\)\s*([A-Z])\s*(\d+(?:[.,]\d+)?|\?)\s*A\s*(\d+(?:[.,]\d+)?)\s*mA\s*(\w+)\s*tipi\s*(\d)P/i.exec(item);
    if (m) return { type: 'rcbo', curve: m[1].toUpperCase(), In: numTr(m[2]), IdN: numTr(m[3]), rcdType: m[4].toUpperCase(), poles: +m[5] };
    m = /\(MCCB\)\s*(\d+(?:[.,]\d+)?)\s*A\s*(\d)P/i.exec(item);
    if (m) return { type: 'mccb', In: numTr(m[1]), poles: +m[2] };
    m = /\(KAK\)\s*(\d+(?:[.,]\d+)?)\s*mA\s*(\w+)\s*tipi\s*(\d)P/i.exec(item);
    if (m) return { type: 'rcd', IdN: numTr(m[1]), rcdType: m[2].toUpperCase(), poles: +m[3], main: /pano girişi/i.test(item) };
    m = /ana şalteri\s*(\d)\s*x\s*(\d+(?:[.,]\d+)?)\s*A/i.exec(item);
    if (m) return { type: 'main', poles: +m[1], In: numTr(m[2]) };
    return { type: 'other' };
  }
  if (cat === 'Pano') return { type: 'panel' };
  if (cat === 'Kanal / boru') return { type: 'linear', duct: /kanal|tava/i.test(item), pipe: /boru/i.test(item) };
  if (cat === 'Semboller / bloklar') {
    const f = fold(item);
    const sub = /armatur|aydinlatma|led|spot|lamba|projektor|floresan|acil/.test(f) ? 'luminaire' : /priz/.test(f) ? 'socket' : /anahtar|komutator|buton/.test(f) ? 'switch'
      : /duman|isi|dedektor|sensor|alarm|siren/.test(f) ? 'sensor' : 'symbol';
    return { type: 'symbol', sub };
  }
  return { type: 'other' };
}

// ---------------------------------------------------------------- katalog bağlantısı

/**
 * Keşif kalemi anahtarı → katalog kimlikleri (pano projesindeki ve çizimdeki açık başvurular).
 * Kalem adları src/boqcost.js costQuantities ile aynı kurallarla üretilir (aynı computeProject sonucu).
 * @param {object[]} list pano listesi
 * @param {object[]} inserts çizimdeki INSERT nesneleri (catalogId taşıyanlar)
 * @param {object} [src] computeProject kaynak seçeneği
 * @param {(id: string) => object|null} [lookup] katalog kaydı: rcdCatalogId yoksa KAK kalemi devrenin koruma kaydına
 *   (catalogId) yalnız kayıt RCD/RCBO ise bağlanır — MCB kaydı KAK kalemine bağlanmaz
 * @returns {Map<string, string[]>}
 */
export function catalogLinks(list = [], inserts = [], src = null, lookup = null) {
  const out = new Map();
  const add = (key, id) => { if (!id || typeof id !== 'string') return; const a = out.get(key) || []; if (!a.includes(id)) a.push(id); out.set(key, a); };
  let res = new Map();
  if (list.length) { try { res = computeProject(list, src); } catch { res = new Map(); } }
  const lineId = (c) => { if (!c?.busway) return c?.cableCatalogId; try { return lookup?.(c.busway.type) ? c.busway.type : null; } catch { return null; } }; // bara kanalında eski kablonun kaydı değil
  for (const pn of list) {
    const r = res.get(pn.name);
    for (const [ci, c] of (pn.circuits || []).entries()) {
      if (lineId(c)) add(`Kablolar|${normCable(lineName(c))}`, lineId(c));
      const row = r?.rows?.[ci];
      const In = row?.InUsed ?? (+c.In || null);
      const three = c.phase === '3F';
      const k = rcdOf(c);
      if (isRcbo(c, In)) { add(`Şalt|${rcboName(c.curve || 'B', In, three, k)}`, c.catalogId); continue; }
      if (c.catalogId) add(`Şalt|${deviceName(c.curve || 'B', In, three, c)}`, c.catalogId);
      // KAK kaydı: rcdCatalogId (catalog.js applyDevice RCD/RCBO için yazar); yoksa koruma kaydı yalnız RCBO/RCD ise
      let rid = c.rcdCatalogId || null;
      if (!rid && c.catalogId && typeof lookup === 'function') {
        let rec = null;
        try { rec = lookup(c.catalogId); } catch { rec = null; }
        if (rec?.kind === 'RCBO' || rec?.kind === 'RCD') rid = c.catalogId;
      }
      if (k && rid) add(`Şalt|Kaçak akım rölesi (KAK) ${k.IdN} mA ${k.type} tipi ${three ? '4P' : '2P'}`, rid);
    }
    if (lineName(pn.feeder) && lineId(pn.feeder)) add(`Kablolar|${normCable(lineName(pn.feeder))}`, lineId(pn.feeder));
    if (r?.main && pn.mainCatalogId) add(`Şalt|Pano ana şalteri 3x${r.main} A`, pn.mainCatalogId);
    if (pn.enclosureCatalogId) add('Pano|Dağıtım panosu', pn.enclosureCatalogId);
  }
  for (const e of inserts || []) if (e?.type === 'INSERT' && e.catalogId) add(`Semboller / bloklar|${blockKey(e.name)}`, e.catalogId);
  return out;
}

const has = (list, v) => Array.isArray(list) && v != null && list.some((x) => Math.abs(+x - v) < 1e-9);
/**
 * Açık başvurusu olmayan kalem için katalogda tahmin (jenerik/kullanıcı kayıtları): kablo seri+kesit(+damar), MCB eğri+In+kutup,
 * KAK tip+IΔn+kutup, ana şalter In+kutup (MCCB öncelikli, yoksa MCB). Pano, sembol ve kanal tahmin edilmez (tür belirsiz).
 * @param {object} hint itemHint
 * @param {object[]} records katalog kayıtları (öncelik sırasıyla: proje > kullanıcı > jenerik)
 */
export function guessCatalog(hint, records = []) {
  const recs = records || [];
  if (hint.type === 'cable' && hint.series && hint.S) {
    const f = fold(hint.series).replace(/[\s-]/g, '');
    return recs.find((r) => r.kind === 'CABLE' && fold(r.series || '').replace(/[\s-]/g, '') === f && Math.abs((+r.electrical?.S_mm2 || 0) - hint.S) < 1e-9
      && (!r.electrical?.cores?.length || has(r.electrical.cores, hint.cores))) || null;
  }
  if (hint.type === 'mcb' && hint.In) {
    return recs.find((r) => r.kind === 'MCB' && str(r.trip?.params?.curve).toUpperCase() === hint.curve && has(r.electrical?.In, hint.In) && (+r.electrical?.poles || 0) === hint.poles) || null;
  }
  if (hint.type === 'rcbo' && hint.In) {
    return recs.find((r) => r.kind === 'RCBO' && str(r.trip?.params?.curve).toUpperCase() === hint.curve && has(r.electrical?.In, hint.In) && str(r.electrical?.rcdType).toUpperCase() === hint.rcdType && has(r.electrical?.IdN_mA, hint.IdN) && (+r.electrical?.poles || 0) === hint.poles) || null;
  }
  if (hint.type === 'mccb' && hint.In) {
    return recs.find((r) => r.kind === 'MCCB' && has(r.electrical?.In, hint.In) && (+r.electrical?.poles || 0) === hint.poles) || null;
  }
  if (hint.type === 'rcd' && hint.IdN) {
    return recs.find((r) => r.kind === 'RCD' && str(r.electrical?.rcdType).toUpperCase() === hint.rcdType && has(r.electrical?.IdN_mA, hint.IdN) && (+r.electrical?.poles || 0) === hint.poles) || null;
  }
  if (hint.type === 'main' && hint.In) {
    const ok = (k) => (r) => r.kind === k && has(r.electrical?.In, hint.In) && (+r.electrical?.poles || 0) === hint.poles;
    return recs.find(ok('MCCB')) || recs.find(ok('MCB')) || null;
  }
  return null;
}

/** Nitelik tanımları: anahtar → [etiket, değer üreticisi(rec, hint)] (sıra = yazım sırası) */
const ATTRS = [
  ['kind', N_('Tür'), (r) => (r ? KINDS[r.kind] || r.kind : '')],
  ['maker', N_('Üretici'), (r) => r?.manufacturer || r?.commercial?.maker || ''],
  ['series', N_('Seri / tip'), (r, h) => r?.series || h.series || ''],
  ['partNo', N_('Ürün kodu'), (r) => r?.partNo || ''],
  ['orderNo', N_('Sipariş no'), (r) => r?.commercial?.orderNo || ''],
  ['poles', N_('Kutup sayısı'), (r, h) => { const p = h.poles || r?.electrical?.poles; return p ? `${p}P` : ''; }],
  ['curve', N_('Açma eğrisi'), (r, h) => h.curve || r?.trip?.params?.curve || ''],
  ['In', N_('Anma akımı'), (r, h) => (h.In ? `${nf(h.In)} A` : r?.electrical?.In?.length ? rangeText(r.electrical.In) : '')],
  ['Icn', N_('Kısa devre kesme kapasitesi (Icn)'), (r) => (r?.electrical?.Icn_kA != null ? `${nf(r.electrical.Icn_kA, 1)} kA` : '')],
  ['Icu', N_('Nihai kesme kapasitesi (Icu)'), (r) => (r?.electrical?.Icu_kA != null ? `${nf(r.electrical.Icu_kA, 1)} kA` : '')],
  ['Ics', N_('Servis kesme kapasitesi (Ics)'), (r) => (r?.electrical?.Ics_kA != null ? `${nf(r.electrical.Ics_kA, 1)} kA` : '')],
  ['IdN', N_('Anma kaçak akımı (IΔn)'), (r, h) => (h.IdN ? `${nf(h.IdN)} mA` : r?.electrical?.IdN_mA?.length ? rangeText(r.electrical.IdN_mA, 'mA') : '')],
  ['rcdType', N_('Kaçak akım tipi'), (r, h) => h.rcdType || r?.electrical?.rcdType || ''],
  ['Ue', N_('Anma çalışma gerilimi'), (r) => (r?.electrical?.Ue ? `${nf(r.electrical.Ue, 0)} V` : '')],
  ['cores', N_('Damar sayısı'), (r, h) => (h.cores ? String(h.cores) : r?.electrical?.cores?.length ? r.electrical.cores.join('/') : '')],
  ['S', N_('İletken kesiti'), (r, h) => { const s = h.S ?? r?.electrical?.S_mm2; return s ? `${nf(s)} mm²` : ''; }],
  ['mat', N_('İletken malzemesi'), (r) => ({ Cu: tOut('bakır (Cu)'), Al: tOut('alüminyum (Al)') }[r?.electrical?.mat] || '')],
  ['insulation', N_('Yalıtım'), (r) => r?.electrical?.insulation || ''],
  ['U0U', N_('Anma gerilimi (U0/U)'), (r) => r?.electrical?.U0U || ''],
  ['cls', N_('İletken sınıfı'), (r) => (r?.electrical?.conductorClass ? tOut('sınıf {v}', { v: r.electrical.conductorClass }) : '')],
  ['Tmax', N_('En yüksek iletken sıcaklığı'), (r) => (r?.electrical?.Tmax_C ? `${nf(r.electrical.Tmax_C, 0)} °C` : '')],
  ['Sr', N_('Anma gücü'), (r) => (r?.electrical?.Sr_kVA ? `${nf(r.electrical.Sr_kVA, 0)} kVA` : '')],
  ['uk', N_('Kısa devre gerilimi (uk)'), (r) => (r?.electrical?.uk_pct ? `${pctOut(nf(r.electrical.uk_pct, 1))}` : '')],
  ['P', N_('Güç'), (r) => (r?.electrical?.P_W ? `${nf(r.electrical.P_W, 1)} W` : '')],
  ['dims', N_('Boyutlar (G×Y×D)'), (r) => { const m = r?.mech; return m && (m.W || m.H) ? `${[m.W, m.H, m.D].filter((x) => x != null).map((x) => nf(x, 0)).join(' × ')} mm` : ''; }],
  ['std', N_('Standart'), (r) => r?.electrical?.std || ''],
];

/**
 * Katalog kaydı (ve kalem ipucu) → nitelik listesi. İpucu değerleri (kalemin kendi In / kesit / kutup değeri) kaydın aralığına
 * göre önceliklidir. Kayıt yoksa yalnız ipucundan okunabilenler döner (kaynak 'kalem').
 * @returns {{key, label, value, from: 'katalog'|'kalem'}[]}
 */
export function catalogAttributes(rec, hint = {}) {
  const out = [];
  for (const [key, label, fn] of ATTRS) {
    let v = '';
    try { v = str(fn(rec || null, hint || {})).trim(); } catch { v = ''; }
    if (v) out.push({ key, label: tOut(label), value: v, from: rec ? 'katalog' : 'kalem' });
  }
  return out;
}

// ---------------------------------------------------------------- şartname

const ci = (c) => { const i = CATS.indexOf(c); return i < 0 ? CATS.length : i; };
/** Kalemin bölümü: kategori listesi, tür listesi ya da kalem adında düzenli ifade; yoksa null */
function sectionOf(spec, line, hint) {
  for (const s of spec.sections) {
    if (s.cats.length && !s.cats.includes(line.cat)) continue;
    if (s.kinds.length && !s.kinds.includes(hint.type) && !s.kinds.includes(hint.sub || '')) continue;
    if (s.match && !new RegExp(s.match, 'i').test(line.item)) continue;
    if (!s.cats.length && !s.kinds.length && !s.match) continue;
    return s;
  }
  return null;
}

/**
 * Teknik şartname üretir.
 * @param {object} p
 * @param {object[]} [p.lines] computeCost().lines (verilmezse rows + state ile hesaplanır)
 * @param {object[]} [p.rows] costQuantities().rows
 * @param {object} [p.state] boqcost durumu (map, lists, …)
 * @param {object} p.spec normalizeSpec çıktısı
 * @param {Map<string,string[]>} [p.links] catalogLinks çıktısı
 * @param {(id: string) => object|null} [p.lookup] katalog kimliğinden kayıt
 * @param {object[]} [p.records] tahmin için katalog kayıtları (öncelik sırasıyla)
 * @param {object} [p.meta] {project, date, author, title, currency}
 * @returns {object} {title, meta, intro, general, sections, closing, items, warnings, counts}
 */
export function buildSpec(p = {}) {
  const spec = p.spec || normalizeSpec({}).spec;
  const meta = { project: '', date: '', author: '', title: '', ...(p.meta || {}) };
  const lines = p.lines || computeCost(p.rows || [], p.state || { lists: [], map: {} }).lines;
  const lists = p.state?.lists || [];
  const links = p.links || new Map();
  const lookup = typeof p.lookup === 'function' ? p.lookup : () => null;
  const mvars = { PROJE: meta.project || '—', TARIH: dateOut(meta.date), HAZIRLAYAN: meta.author || '', BASLIK: meta.title || '', PARA: meta.currency || '' };
  const fillMeta = (t) => fillTemplate(t, mvars);
  const secMap = new Map();
  const other = { id: 'diger', title: tOut('Diğer kalemler'), cats: [], kinds: [], match: '', intro: [], clauses: [], items: {} };
  // items: şartnameye giren kalem; mapped: pozu olan; complete: poz + katalog; unmapped: poz eşlenmemiş; missing: poz listede yok;
  // nocatalog: katalog kaydı yok; linked / guessed: katalog kaydı açık başvurudan / tahminden; skipped: MALIYET'te "hariç"
  const counts = { items: 0, mapped: 0, complete: 0, unmapped: 0, missing: 0, nocatalog: 0, skipped: 0, guessed: 0, linked: 0 };
  const warnings = [];
  const sorted = [...lines].sort((a, b) => ci(a.cat) - ci(b.cat) || a.cat.localeCompare(b.cat, 'tr') || a.item.localeCompare(b.item, 'tr', { numeric: true }));
  for (const L of sorted) {
    if (L.status === 'skip') { counts.skipped++; continue; }
    counts.items++;
    const hint = itemHint(L);
    // katalog: açık başvuru > tahmin
    let rec = null, recFrom = null, extra = 0;
    const ids = links.get(L.key) || [];
    for (const id of ids) { const r = lookup(id); if (r) { if (!rec) { rec = r; recFrom = 'bağlı'; } else extra++; } }
    if (!rec) { rec = guessCatalog(hint, p.records); if (rec) recFrom = 'tahmin'; }
    if (rec) { if (recFrom === 'bağlı') counts.linked++; else counts.guessed++; }
    // poz: MALIYET eşlemesi > katalog ticari poz_no
    let poz = '', pozDesc = '', pozFrom = null, listName = '';
    let status = 'ok';
    if (L.poz) { poz = L.poz; pozDesc = L.pozDesc || ''; pozFrom = 'eşleme'; listName = L.listName || ''; }
    else if (L.ref?.poz) {
      const hit = resolvePrice(lists, L.ref);
      if (hit) { poz = hit.item.poz; pozDesc = hit.item.desc; pozFrom = 'eşleme'; listName = hit.list.name; } else status = 'missing';
    }
    if (!poz && rec?.commercial?.poz_no) {
      poz = str(rec.commercial.poz_no); pozFrom = 'katalog';
      const hit = resolvePrice(lists, { poz });
      if (hit) { pozDesc = hit.item.desc; listName = hit.list.name; status = 'ok'; }
    }
    if (!poz && status !== 'missing') status = 'nopoz';
    const attrs = catalogAttributes(rec, hint);
    if (status === 'ok' && !rec) status = 'nocatalog';
    if (poz && status !== 'missing') counts.mapped++;
    if (status === 'nopoz') counts.unmapped++;
    if (status === 'missing') counts.missing++;
    if (!rec) counts.nocatalog++;
    if (status === 'ok') counts.complete++;
    const sec = sectionOf(spec, L, hint) || other;
    if (!secMap.has(sec.id)) secMap.set(sec.id, { sec, items: [] });
    const vars = {
      ...mvars, item: itemOut(L), cat: srcOut(L.cat), qty: nf(L.qty, 3), unit: unitLabelOut(L.unit), poz: poz || (status === 'missing' ? str(L.ref?.poz) : ''), pozDesc, list: listName, panels: Object.keys(L.byPanel || {}).join(', '),
      catId: rec?.id || '', catDesc: rec?.description || '', catFrom: recFrom || '', attrs: attrs.slice(0, spec.attrsLimit).map((a) => `${a.label}: ${a.value}`).join('; '),
    };
    for (const a of attrs) vars[`attr.${a.key}`] = a.value;
    const tpl = sec.items[hint.sub] || sec.items[hint.type] || (rec ? sec.items[str(rec.kind).toLowerCase()] : '') || sec.items.default || spec.itemDefault;
    const text = fillTemplate(tpl, vars);
    const warnKey = status === 'ok' ? null : status === 'nocatalog' ? 'nocatalog' : status;
    const warn = warnKey ? fillTemplate(spec.warnings[warnKey], vars) : null;
    // poz eşlenmemiş ama katalogsuz da olan kalem: iki uyarı
    const warn2 = (status === 'nopoz' || status === 'missing') && !rec ? fillTemplate(spec.warnings.nocatalog, vars) : null;
    const it = {
      key: L.key, cat: L.cat, item: L.item, qty: L.qty, unit: L.unit, byPanel: L.byPanel || {}, poz, pozDesc, pozFrom, listName, status,
      catalog: rec ? { id: rec.id, kind: rec.kind, description: rec.description || '', from: recFrom, more: extra } : null, attrs, hint, text, warn, warn2,
    };
    secMap.get(sec.id).items.push(it);
  }
  // bölüm sırası: şablon sırası, sonra "Diğer"
  const order = [...spec.sections.map((s) => s.id), other.id];
  const sections = [];
  let n = 0;
  const genN = spec.general.length;
  for (const id of order) {
    const g = secMap.get(id);
    if (!g) continue;
    n++;
    const no = String(genN + n);
    g.items.forEach((it, j) => {
      it.no = `${no}.${j + 1}`;
      if (it.warn) warnings.push({ no: it.no, key: it.key, cat: it.cat, item: it.item, kind: it.status, text: it.warn });
      if (it.warn2) warnings.push({ no: it.no, key: it.key, cat: it.cat, item: it.item, kind: 'nocatalog', text: it.warn2 });
    });
    sections.push({ no, id, title: g.sec.title, intro: g.sec.intro.map(fillMeta), clauses: g.sec.clauses.map(fillMeta), items: g.items });
  }
  const general = spec.general.map((b, i) => ({ no: String(i + 1), title: fillMeta(b.title), text: b.text.map(fillMeta) }));
  const closeStart = genN + sections.length;
  const closing = spec.closing.map((b, i) => ({ no: String(closeStart + i + 1), title: fillMeta(b.title), text: b.text.map(fillMeta) }));
  const items = sections.flatMap((s) => s.items);
  return { title: meta.title || tOut('TEKNİK ŞARTNAME'), meta, intro: spec.intro.map(fillMeta), general, sections, closing, items, warnings, counts };
}

// ---------------------------------------------------------------- çıktılar

/** Düz metin (UTF-8; numaralı maddeler) */
export function specText(res) {
  const out = [res.title, ''];
  if (res.meta.project) out.push(`${tOut('Proje')}: ${res.meta.project}`);
  if (res.meta.date) out.push(`${tOut('Tarih')}: ${dateOut(res.meta.date)}`);
  if (res.meta.project || res.meta.date) out.push('');
  for (const t of res.intro) out.push(t, '');
  const block = (b) => { out.push(`${b.no}. ${b.title}`); b.text.forEach((t, i) => out.push(`${b.no}.${i + 1}. ${t}`)); out.push(''); };
  res.general.forEach(block);
  for (const s of res.sections) {
    out.push(`${s.no}. ${s.title}`);
    for (const t of s.intro) out.push(t);
    s.clauses.forEach((t) => out.push(`  - ${t}`));
    for (const it of s.items) {
      out.push(`${it.no}. ${it.poz ? tOut('[Poz {poz}] ', { poz: it.poz }) : tOut('[Poz yok] ')}${it.text}`);
      if (it.warn) out.push(`    ${it.warn}`);
      if (it.warn2) out.push(`    ${it.warn2}`);
    }
    out.push('');
  }
  res.closing.forEach(block);
  if (res.warnings.length) { out.push(tOut('UYARILAR')); for (const w of res.warnings) out.push(`${w.no}: ${w.text}`); out.push(''); }
  return out.join('\n');
}

/**
 * Rapor satırları (registerReportSource "sartname"; forms/sartname/*.vform sütunları): uzun metinler sütun genişliğine
 * göre birden çok satıra bölünür (rapor motoru hücre içinde satır kaydırmaz).
 * Alanlar: no, poz, title, text, qty, unit, status, kind ('heading'|'clause'|'item'|'cont'|'warning'), catalogId
 * @param {{width?: number, pt?: number}} o text sütunu genişliği (mm) ve yazı boyutu (pt)
 */
export function specReportRows(res, { width = 150, pt = 7 } = {}) {
  const rows = [];
  const W = Math.max(20, width - 2.5);
  const push = (base, text) => {
    const parts = wrap(str(text), pt, W);
    parts.forEach((t, i) => rows.push(i === 0 ? { ...base, text: t } : { no: '', poz: '', title: '', text: t, qty: '', unit: '', status: '', kind: 'cont', catalogId: '' }));
  };
  const head = (no, title) => rows.push({ no, poz: '', title, text: '', qty: '', unit: '', status: '', kind: 'heading', catalogId: '' });
  for (const t of res.intro) push({ no: '', poz: '', title: '', qty: '', unit: '', status: '', kind: 'clause', catalogId: '' }, t);
  const block = (b) => { head(b.no, b.title); b.text.forEach((t, i) => push({ no: `${b.no}.${i + 1}`, poz: '', title: '', qty: '', unit: '', status: '', kind: 'clause', catalogId: '' }, t)); };
  res.general.forEach(block);
  for (const s of res.sections) {
    head(s.no, s.title);
    for (const t of [...s.intro, ...s.clauses]) push({ no: '', poz: '', title: '', qty: '', unit: '', status: '', kind: 'clause', catalogId: '' }, t);
    for (const it of s.items) {
      push({ no: it.no, poz: it.poz || '—', title: itemOut(it), qty: it.qty, unit: unitLabelOut(it.unit), status: it.status === 'ok' ? '' : '⚠', kind: 'item', catalogId: it.catalog?.id || '' }, it.text);
      for (const w of [it.warn, it.warn2].filter(Boolean)) push({ no: '', poz: '', title: '', qty: '', unit: '', status: '⚠', kind: 'warning', catalogId: '' }, w);
    }
  }
  res.closing.forEach(block);
  return rows;
}

/** XLSX/CSV tablosu: başlık + kalem başına bir satır (metin bölünmez) */
export function specTableRows(res) {
  const out = [[tOut('Madde'), tOut('Poz No'), tOut('Poz tanımı'), tOut('Kalem'), tOut('Miktar'), tOut('Birim'), tOut('Katalog kimliği'), tOut('Katalog kaynağı'), tOut('Teknik nitelikler'), tOut('Şartname metni'), tOut('Durum'), tOut('Uyarı')]];
  for (const it of res.items) {
    out.push([it.no, it.poz, it.pozDesc, itemOut(it), it.qty, unitLabelOut(it.unit), it.catalog?.id || '', it.catalog?.from || '', it.attrs.map((a) => `${a.label}: ${a.value}`).join('; '), it.text, SPEC_STATUS[it.status] ? tOut(SPEC_STATUS[it.status]) : it.status, [it.warn, it.warn2].filter(Boolean).join(' ')]);
  }
  return out;
}

/**
 * Şartname PDF'i (A4 dikey; bölüm yer imleri, kalem metinleri, uyarılar, ekte poz listesi).
 * @returns {Promise<Uint8Array>}
 */
export async function specPdf(res, { Doc = PdfDoc } = {}) {
  const D = new Doc({ header: `${res.meta.project ? res.meta.project + ' — ' : ''}${res.title}`, footer: tOut('VoltCAD teknik şartname{v}', { v: res.meta.date ? ' · ' + dateOut(res.meta.date) : '' }), title: res.title });
  D.bookmark(res.title, 0);
  D.heading(res.title, 1);
  const kv = [[tOut('Proje'), res.meta.project], [tOut('Tarih'), dateOut(res.meta.date)], [tOut('Hazırlayan'), res.meta.author]].filter(([, v]) => v);
  if (kv.length) D.kv(kv, 9, 30);
  for (const t of res.intro) D.para(t, 9);
  const block = (b) => { D.bookmark(`${b.no}. ${b.title}`, 1); D.heading(`${b.no}. ${b.title}`, 2); b.text.forEach((t, i) => D.para(`${b.no}.${i + 1}. ${t}`, 9)); };
  res.general.forEach(block);
  for (const s of res.sections) {
    D.bookmark(`${s.no}. ${s.title}`, 1);
    D.heading(`${s.no}. ${s.title}`, 2);
    for (const t of s.intro) D.para(t, 9);
    for (const t of s.clauses) D.para(`– ${t}`, 9, { indent: 3 });
    for (const it of s.items) {
      D.para(`${it.no}. ${it.poz ? tOut('[Poz {poz}] ', { poz: it.poz }) : tOut('[Poz yok] ')}${itemOut(it)}`, 9, { bold: true, gap: 0.6 });
      D.para(it.text, 9, { indent: 4, gap: it.warn ? 0.6 : 1.6 });
      for (const w of [it.warn, it.warn2].filter(Boolean)) D.para(w, 8.5, { indent: 4, color: '0.75 0.2 0.1' });
    }
  }
  res.closing.forEach(block);
  if (res.warnings.length) {
    D.bookmark(tOut('Uyarılar'), 1);
    D.heading(tOut('Uyarılar'), 2);
    for (const w of res.warnings) D.para(`${w.no}: ${w.text}`, 8.5, { color: '0.75 0.2 0.1' });
  }
  D.bookmark(tOut('Ek: poz listesi'), 1);
  D.heading(tOut('Ek: poz listesi'), 2);
  D.table([{ t: tOut('Madde'), w: 12 }, { t: tOut('Poz No'), w: 24 }, { t: tOut('Kalem'), w: 70 }, { t: tOut('Miktar'), w: 16, align: 'right' }, { t: tOut('Birim'), w: 12 }, { t: tOut('Durum'), w: 26 }],
    res.items.map((it) => [it.no, it.poz || '—', itemOut(it), nf(it.qty, 3), unitLabelOut(it.unit), it.status === 'ok' ? '' : tOut(SPEC_STATUS[it.status])]), { pt: 7.5 });
  return D.build();
}
