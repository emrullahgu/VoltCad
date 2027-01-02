// Rapor motoru: proje verisinden tablo raporları (cihaz listesi, malzeme listesi, içindekiler, sayfa listesi, pano
// cetvelleri, revizyon listesi; klemens planı ve kablo listesi için yer tutucu kaynaklar) — saf mantık, DOM yok.
// Kaynak: SIMARIS/EPLAN araştırma belgesi §4.6 (rapor şablonları) ve §5.2 satır 2c-12. Belge: docs/features/reports.md
// Arayüz: src/ext/reports.js (RAPORLAR / REPORTS). Şablonlar: forms/*.vform (JSON, şema "voltcad.vform/1").
//
// Tek sorgu katmanı (QElectroTech dersi): her rapor türü bir "kaynak"tır (satır üreticisi). Şablon (form) kaynağı, sütunları,
// süzgeci, sıralamayı, gruplamayı, sayfa çerçevesini ve üst/alt bilgi alanlarını tanımlar. Üst/alt bilgi ve antet değerleri
// FIELD sözdizimiyle yazılır (src/fields.js: %<PROJE>%, %<TARIH|dd.MM.yyyy>%, %<PAFTANO>%, %<OZEL:RAPOR>% …).
// Rapor sayfası bağlamında PAFTANO / PAFTASAYISI kitap (birleşik PDF) sayfa no / sayısı, PAFTA rapor başlığıdır; özel
// alanlar: OZEL:RAPOR (başlık), OZEL:RAPORSAYFA / OZEL:RAPORSAYFASAYISI (rapor içi sayfa), OZEL:KAYIT (satır sayısı).
//
// Çıktılar aynı sayfa çiziminden (ilkel listesi: çizgi, yazı, dolgu — mm) üretilir: PDF (yer imi + iç bağlantılar),
// çizim paftası (LINE/TEXT varlıkları), XLSX ve CSV (ham değerler).
import { evaluateTemplate } from './fields.js';
import { PdfDoc, textW, wrap } from './pdfdoc.js';
import { fitColumns } from './colfit.js';
import { round } from './report-round.js';
import { localizeForm } from './formtexts.js';
import { collectDevices, effectiveBlockName, getTag } from './devtag.js';
import { PAPERS, buildPdf, basePdfFonts } from './pdf.js';
import { listPages, pageDesignation, pageTypeOut } from './projstruct.js';
import { classInfo, natural, formatRefdes } from './refdes.js';
import { rowDeviceText } from './selectivity.js';
import { computeProject, computePanel, mainRcdLabel, KINDS as PANEL_KINDS, rcdLabel, rowIb, rowStatus, rowVerdictText } from './panel.js';
import { lineLen } from './boq.js';
import { cableShown } from './cabletext.js';
import { scheduleDrift, driftFor } from './autocircuit.js';
import { unitToMeter } from './calc.js';
import { diagramClassifier } from './diagsym.js';
import { KINDS as CAT_KINDS } from './catalog.js';
import { writeXlsx, toCsv } from './xlsx.js';
import { SYMBOLS } from './symbols.js';
import { parseMarker } from './schemgen.js';
import { isCableDef } from './cables.js';
import { panelCircuits } from './cabinet/schemdev.js';
import { t, tc, tOut, N_, numLocale, getOutLang, isRtl, tcOut, tnOut } from './i18n.js';
import { rowKey } from './loadwords.js';
import { toOut, dateOut, pctOut } from './i18nout.js';
import { curveShown } from './readmark.js';

export const VFORM_SCHEMA = 'voltcad.vform/1';
export const REPORT_LAYER = 'VC-RAPOR';
const PT = 72 / 25.4;
/** Yazı yüksekliği (mm, büyük harf) / punto: Helvetica büyük harf ≈ 0,718 em */
const CAP = 0.718 / PT;
/** Hücre içi satır aralığı (mm) ve yatay iç boşluk */
const lineStep = (pt) => pt * CAP * 1.65;
const CELL_PAD = 1.2;
/** Hücre metni → satırlar: sütuna sığmayan metin kesilmez, alta geçer (uzun sözcük bölünür) */
const cellLines = (s, pt, w, bold = false) => {
  s = str(s).replace(/[ \t]+/g, ' ');
  if (!s.includes('\n') && textW(s, pt, bold) <= w) return [s];
  return s.split(/\s*\n\s*/).flatMap((x) => (x ? wrap(x, pt, w, bold) : ['']));
};

const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
const str = (v) => (v == null ? '' : String(v));
const num = (v, d) => (Number.isFinite(+v) && v !== '' && v != null ? +v : d);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const trLower = (s) => str(s).toLocaleLowerCase('tr-TR');

// ---------------------------------------------------------------- şablon (.vform)

export const ALIGNS = ['left', 'center', 'right'];
export const FILTER_OPS = ['eq', 'ne', 'contains', 'notContains', 'startsWith', 'regex', 'gt', 'gte', 'lt', 'lte', 'empty', 'notEmpty', 'in'];
export const EXPORTS = ['pdf', 'layout', 'xlsx', 'csv'];

const DEFAULT_PAGE = { paper: 'A4', landscape: false, margin: [10, 10, 10, 20], rowH: 6, rowsPerPage: 0, fontPt: 8, headPt: 8, titlePt: 12 };
const DEFAULT_HEADER = { left: '%<PROJE>%', center: '', right: '%<TARIH>%' };
const DEFAULT_FOOTER = { left: '%<DOSYA>%', center: '%<OZEL:RAPOR>%', right: N_('Sayfa %<PAFTANO>% / %<PAFTASAYISI>%') };

const slugId = (s) => str(s).toLocaleLowerCase('tr-TR').replace(/[çğıöşü]/g, (c) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' })[c]).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);

/** "a,-b" ya da [{field, dir}] → [{field, dir: 'asc'|'desc'}] */
export function normalizeSort(s) {
  const list = Array.isArray(s) ? s : typeof s === 'string' ? s.split(',') : s ? [s] : [];
  const out = [];
  for (const x of list) {
    if (typeof x === 'string') { const t = x.trim(); if (!t) continue; out.push(t[0] === '-' ? { field: t.slice(1), dir: 'desc' } : { field: t.replace(/^\+/, ''), dir: 'asc' }); }
    else if (isObj(x) && x.field) out.push({ field: str(x.field), dir: x.dir === 'desc' ? 'desc' : 'asc' });
  }
  return out;
}

/**
 * Şablonu doğrular ve tamamlar. Bilinmeyen alanlar atılır; hatalar errors'a yazılır (form yine döner, kullanılabilir olmayabilir).
 * @returns {{form: object, errors: string[], warnings: string[]}}
 */
export function normalizeForm(o, { sources = null } = {}) {
  const errors = [], warnings = [];
  if (!isObj(o)) return { form: null, errors: [t('Şablon bir JSON nesnesi olmalı')], warnings };
  if (o.schema && o.schema !== VFORM_SCHEMA) warnings.push(t('Bilinmeyen şema "{schema}" (beklenen {expected})', { schema: o.schema, expected: VFORM_SCHEMA }));
  const name = str(o.name || o.title || o.id).trim();
  const f = {
    schema: VFORM_SCHEMA, id: slugId(o.id || name) || 'rapor', name: name || tOut('Rapor'), title: str(o.title || name || tOut('RAPOR')),
    description: str(o.description), source: str(o.source).trim(), options: isObj(o.options) ? { ...o.options } : {},
    sample: !!o.sample,
  };
  if (!f.source) errors.push(t('"source" (veri kaynağı) gerekli'));
  else if (sources && !sources[f.source]) warnings.push(t('Kaynak "{source}" bu kurulumda yok (kayıt bekleniyor) — rapor boş çıkar', { source: f.source }));
  const pg = isObj(o.page) ? o.page : {};
  const paper = String(pg.paper || DEFAULT_PAGE.paper).toUpperCase();
  if (!PAPERS[paper]) warnings.push(t('Kâğıt "{paper}" tanınmadı, A4 kullanıldı', { paper: pg.paper }));
  const m = Array.isArray(pg.margin) && pg.margin.length === 4 && pg.margin.every((v) => Number.isFinite(+v)) ? pg.margin.map((v) => clamp(+v, 0, 60)) : DEFAULT_PAGE.margin.slice();
  f.page = {
    paper: PAPERS[paper] ? paper : 'A4', landscape: !!pg.landscape, margin: m,
    rowH: clamp(num(pg.rowH, DEFAULT_PAGE.rowH), 3, 40), rowsPerPage: Math.max(0, Math.round(num(pg.rowsPerPage, 0))),
    fontPt: clamp(num(pg.fontPt, DEFAULT_PAGE.fontPt), 4, 24), headPt: clamp(num(pg.headPt, DEFAULT_PAGE.headPt), 4, 24), titlePt: clamp(num(pg.titlePt, DEFAULT_PAGE.titlePt), 5, 36),
  };
  const fr = isObj(o.frame) ? o.frame : {};
  f.frame = {
    border: fr.border !== false,
    titleBlockH: clamp(num(fr.titleBlockH, 14), 6, 60),
    titleBlock: (Array.isArray(fr.titleBlock) ? fr.titleBlock : []).filter(isObj).slice(0, 12).map((c) => ({ label: str(c.label), value: str(c.value), w: Math.max(1, num(c.w, 1)) })),
  };
  const hf = (x, def) => (x === null ? { left: '', center: '', right: '' } : isObj(x) ? { left: str(x.left), center: str(x.center), right: str(x.right) } : { ...def });
  f.header = hf(o.header, DEFAULT_HEADER);
  // varsayılan metinler Türkçe saklanır, belge diline rapor üretilirken çevrilir (localizeForm): dil sonradan değişebilir
  f.footer = hf(o.footer, { ...DEFAULT_FOOTER, right: N_('Sayfa %<PAFTANO>% / %<PAFTASAYISI>%') });
  f.columns = (Array.isArray(o.columns) ? o.columns : []).filter((c) => isObj(c) && c.field).map((c) => ({
    field: str(c.field), header: str(c.header ?? c.field), w: Math.max(1, num(c.w, 20)), align: ALIGNS.includes(c.align) ? c.align : 'left',
    fmt: str(c.fmt), unit: str(c.unit), link: c.link === 'sheet' || c.link === 'page' ? c.link : null,
  }));
  if (!f.columns.length) errors.push(t('En az bir sütun ("columns": [{field, header, w}]) gerekli'));
  const g = typeof o.groupBy === 'string' ? { field: o.groupBy } : isObj(o.groupBy) ? o.groupBy : null;
  f.groupBy = g && g.field ? { field: str(g.field), label: str(g.label || '{value}'), newPage: !!g.newPage, bookmark: g.bookmark !== false, count: g.count !== false, subtotal: (Array.isArray(g.subtotal) ? g.subtotal : []).map(str) } : null;
  f.sort = normalizeSort(o.sort);
  f.filter = (Array.isArray(o.filter) ? o.filter : o.filter ? [o.filter] : []).filter((x) => isObj(x) && x.field).map((x) => {
    const op = FILTER_OPS.includes(x.op) ? x.op : 'eq';
    if (x.op && !FILTER_OPS.includes(x.op)) warnings.push(t('Filtre işleci "{op}" tanınmadı, "eq" kullanıldı', { op: x.op }));
    return { field: str(x.field), op, value: x.value };
  });
  f.totals = isObj(o.totals) ? { label: str(o.totals.label || N_('TOPLAM')), fields: (Array.isArray(o.totals.fields) ? o.totals.fields : []).map(str), count: !!o.totals.count } : null;
  f.export = (Array.isArray(o.export) ? o.export : EXPORTS).filter((x) => EXPORTS.includes(x));
  if (!f.export.length) f.export = EXPORTS.slice();
  f.notes = (Array.isArray(o.notes) ? o.notes : o.notes ? [o.notes] : []).map(str).filter(Boolean);
  f.empty = str(o.empty || N_('Kayıt yok'));
  return { form: f, errors, warnings };
}

/** .vform metni → {form, errors, warnings} (JSON hatası errors'a) */
export function parseVform(text, opt = {}) {
  let o;
  try { o = JSON.parse(String(text ?? '').replace(/^﻿/, '')); } catch (err) { return { form: null, errors: [t('JSON okunamadı: {message}', { message: err.message })], warnings: [] }; }
  return normalizeForm(o, opt);
}
/** Şablon → .vform metni (düzenli JSON) */
export const vformText = (form) => JSON.stringify({ ...form, schema: VFORM_SCHEMA }, null, 2) + '\n';

// ---------------------------------------------------------------- değer, süzgeç, sıralama, biçim

/** Satırdan alan ("a.b" yolu) */
export function fieldValue(row, path) {
  if (row == null) return undefined;
  if (Object.prototype.hasOwnProperty.call(row, path)) return row[path];
  let v = row;
  for (const k of String(path).split('.')) { if (v == null) return undefined; v = v[k]; }
  return v;
}
const isEmpty = (v) => v == null || v === '' || (Array.isArray(v) && !v.length);
const asNum = (v) => (typeof v === 'number' ? v : Number.isFinite(+String(v ?? '').replace(',', '.')) && String(v ?? '').trim() !== '' ? +String(v).replace(',', '.') : null);

/** Tek süzgeç koşulu */
export function matchFilter(row, c) {
  const v = fieldValue(row, c.field);
  switch (c.op) {
    case 'empty': return isEmpty(v);
    case 'notEmpty': return !isEmpty(v);
    case 'in': return (Array.isArray(c.value) ? c.value : [c.value]).some((x) => trLower(x) === trLower(v));
    case 'contains': return trLower(v).includes(trLower(c.value));
    case 'notContains': return !trLower(v).includes(trLower(c.value));
    case 'startsWith': return trLower(v).startsWith(trLower(c.value));
    case 'regex': { try { return new RegExp(str(c.value), 'i').test(str(v)); } catch { return false; } }
    case 'gt': case 'gte': case 'lt': case 'lte': {
      const a = asNum(v), b = asNum(c.value);
      if (a == null || b == null) return false;
      return c.op === 'gt' ? a > b : c.op === 'gte' ? a >= b : c.op === 'lt' ? a < b : a <= b;
    }
    case 'ne': return trLower(v) !== trLower(c.value);
    default: return trLower(v) === trLower(c.value);
  }
}
/** Değer karşılaştırma: sayılar sayısal, metin doğal sıra (Türkçe, "F2" < "F10"); boşlar sona */
export function compareValues(a, b) {
  const ea = isEmpty(a), eb = isEmpty(b);
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return natural(str(a), str(b));
}
export function sortRows(rows, sort) {
  if (!sort?.length) return rows.slice();
  return rows.map((r, i) => ({ r, i })).sort((x, y) => {
    for (const s of sort) {
      const a = fieldValue(x.r, s.field), b = fieldValue(y.r, s.field);
      if (isEmpty(a) !== isEmpty(b)) return isEmpty(a) ? 1 : -1; // boşlar her iki yönde sonda
      const c = compareValues(a, b);
      if (c) return s.dir === 'desc' ? -c : c;
    }
    return x.i - y.i;
  }).map((x) => x.r);
}

const NF = new Map(); // dil|ondalık → Intl.NumberFormat (binlerce satırda toLocaleString yavaş)
const nf = (v, d) => {
  const loc = numLocale(getOutLang()), k = `${loc}|${d}`;
  let f = NF.get(k);
  if (!f) NF.set(k, f = new Intl.NumberFormat(loc, { minimumFractionDigits: d, maximumFractionDigits: d }));
  return f.format(v);
};
/**
 * Hücre metni. fmt: '' (olduğu gibi; sayılar en çok 3 ondalık) | 'int' | 'num:N' | 'pct:N' | 'upper' | 'lower' | 'bool' |
 * 'list' (dizi → ", " ile) ; unit: boş olmayan değere eklenir.
 */
export function formatCell(v, col = {}) {
  if (isEmpty(v)) return '';
  const [k, a] = String(col.fmt || '').split(':');
  let s;
  if (Array.isArray(v)) s = v.map(str).join(', ');
  else if (k === 'int' && asNum(v) != null) s = nf(round(asNum(v), 0), 0);
  else if ((k === 'num' || k === 'pct') && asNum(v) != null) {
    const d = clamp(Math.round(num(a, 2)), 0, 8);
    s = nf(round(asNum(v), d), d); // dosyadaki (rawCell) ve toplamdaki değerle aynı yuvarlama
    if (k === 'pct') s = pctOut(s);
  }
  else if (k === 'upper') s = str(v).toLocaleUpperCase(numLocale(getOutLang()));
  else if (k === 'lower') s = str(v).toLocaleLowerCase(numLocale(getOutLang()));
  else if (k === 'bool') s = v ? tOut('evet') : tOut('hayır');
  else if (typeof v === 'number') s = Number.isFinite(v) ? v.toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: 3 }) : '';
  else if (typeof v === 'boolean') s = v ? tOut('evet') : tOut('hayır');
  else s = str(v);
  return col.unit && s ? `${s} ${col.unit}` : s;
}
/** Dışa aktarma (XLSX/CSV) değeri: sayılar sayı kalır, birim sütun başlığına yazılır */
export function rawCell(v, col = {}) {
  if (isEmpty(v)) return '';
  if (Array.isArray(v)) return v.map(str).join(', ');
  const k = String(col.fmt || '').split(':')[0];
  const a = String(col.fmt || '').split(':')[1];
  // sayısal biçimde değer raporda görünen hassasiyete yuvarlanır (int: tam sayı, num:N / pct:N: N ondalık)
  // biçimsiz sütunda sayı olduğu gibi aktarılır (3 ondalık yalnız görünen metinde: 0,0004 dosyada 0 olmamalı)
  const digits = k === 'int' ? 0 : k === 'num' || k === 'pct' ? clamp(Math.round(num(a, 2)), 0, 8) : null;
  if (typeof v === 'number') return !Number.isFinite(v) ? '' : digits != null ? round(v, digits) : Number.isInteger(v) ? v : +v.toPrecision(15);
  if ((k === 'int' || k === 'num' || k === 'pct') && asNum(v) != null) return round(asNum(v), digits);
  if (typeof v === 'boolean') return v ? tOut('evet') : tOut('hayır');
  return formatCell(v, { ...col, unit: '' });
}

// ---------------------------------------------------------------- veri kaynakları

const aspectsText = (p, only) => formatRefdes(p || {}, { only });
const catOf = (ctx, id) => { if (!id || typeof ctx.catalog !== 'function') return null; try { return ctx.catalog(id) || null; } catch { return null; } };

function deviceRows(ctx) {
  const doc = ctx.doc;
  if (!doc) return [];
  const data = ctx.data || {};
  let devs;
  try { devs = collectDevices(doc, data, { codeLevel: 2 }); } catch { devs = []; }
  const elemCat = new Map(); // cihaz → öğelerinin katalog kimlikleri (lamba / kontak bloğu ayrı parça olabilir)
  for (const d of devs) if (d.elementOf && d.e.catalogId) elemCat.set(d.elementOf, [...(elemCat.get(d.elementOf) || []), d.e.catalogId]);
  return devs.filter((d) => !d.elementOf).map((d) => { // aynı butonun NO + NC öğeleri tek cihazdır
    const [catalogId = '', ...parts] = new Set([d.e.catalogId, ...(elemCat.get(d) || [])].filter(Boolean));
    const rec = catOf(ctx, catalogId);
    const ci = classInfo(d.letters, data.classes) || classInfo(d.letters?.[0], data.classes);
    const pageNo = d.page ? d.page.no : '';
    const cell = d.cell ? `${d.cell.col}${d.cell.rowLabel}` : '';
    return {
      full: d.full || (d.dt ? d.dt : ''), dt: d.dt || '', fn: aspectsText(d.struct, ['==', '=']), loc: aspectsText(d.struct, ['++', '+']),
      structure: d.structKey, cls: d.letters, clsName: ci?.project ? ci.ad || '' : ci?.ad ? tOut(ci.ad) : '', block: effectiveBlockName(d.e) || d.e.name || '',
      page: pageNo, sheet: d.page && d.page.index >= 0 ? d.page.name : '', cell, address: pageNo ? `/${pageNo}${cell ? '.' + cell : ''}` : '',
      catalogId, parts, description: rec?.description || '', maker: rec?.commercial?.maker || '', orderNo: rec?.commercial?.orderNo || '',
      kind: rec?.kind || '', kindLabel: rec ? toOut(CAT_KINDS[rec.kind]) || rec.kind : '', locked: d.locked, space: d.space === 'model' ? tcOut('sekme', 'Model') : d.space,
      valid: d.valid, uid: d.e.uid || '', cap: str(getTag(d.e, 'KONTAKLAR')).trim(), cable: isCableDef(d.e), sgKey: parseMarker(d.e._sg)?.key || '', src: d, // src: bomRows (tek hat şeması ayrımı)
    };
  });
}

// Sembolden gelmeyen malzemeler (klemens, fiş, kablo): src/ext/schemnet.js şema ağından verir
let bomProvider = null;
/** fn: (ctx, form) => [{key, catalogId, description, kindLabel, qty, unit, tag}] — kaldırma işlevi döner */
export function setBomProvider(fn) { bomProvider = typeof fn === 'function' ? fn : null; return () => { if (bomProvider === fn) bomProvider = null; }; }
/** Kataloğa bağlanmamış sembolün malzeme adı: sembol adı + kontak kapasitesi (kontaktör ile röle ayrılsın) */
const BOM_NAMES = { VC_KORUMA_TETIK: N_('Devre kesici'), VC_KAK_TETIK: N_('Kaçak akım koruma şalteri'), VC_MOTOR_SEMA: N_('Motor') };
const symbolLabel = (d) => {
  const dev = d.block === 'VC_BOBIN' ? (/^Q/.test(d.cls) || /\d\s*P/i.test(d.cap) ? tOut('Kontaktör') : tOut('Röle')) : BOM_NAMES[d.block] ? tOut(BOM_NAMES[d.block]) : '';
  return dev ? [dev, d.cap].filter(Boolean).join(' ') : symbolName(d);
};
const symbolName = (d) => { const s = SYMBOLS.find((x) => x.name === d.block); return [s ? tOut(s.label) : d.block, d.cap].filter(Boolean).join(' '); };

function bomRows(ctx, form) {
  const groups = new Map();
  // side: 'sym' (çizim sembolü) | 'pan' (pano cetveli başvurusu) | 'more' (cetvel satırının cihazından fazlası: her zaman eklenir); iki taraf aynı cihazı anlatabilir → options.panelMerge
  const add = (key, base, qty, tag, side = 'sym') => {
    let g = groups.get(key);
    if (!g) { g = { ...base, qty: 0, tags: [], _q: { sym: 0, pan: 0, more: 0 } }; groups.set(key, g); }
    g._q[side] += qty;
    if (tag) g.tags.push(tag);
  };
  const recBase = (rec, id, unit = tOut('adet')) => ({
    catalogId: id, description: rec?.description || id, maker: rec?.commercial?.maker || '', orderNo: rec?.commercial?.orderNo || '',
    kind: rec?.kind || '', kindLabel: rec ? toOut(CAT_KINDS[rec.kind]) || rec.kind : '', unit: rec?.commercial?.unit || unit,
    origin: rec ? (rec.source?.type === 'generic' ? tOut('jenerik') : rec.source?.type === 'import' ? tOut('içe aktarılmış') : tOut('kullanıcı')) : tOut('katalogda yok'),
  });
  // SEMAURET koruma cihazı, cetvel satırındaki katalog kaydının aynısıdır: "katalog kaydı yok" diye ikinci kez sayılmaz
  const rowOf = new Map();
  for (const pn of ctx.project?.list || []) for (const [k, x] of panelCircuits(pn)) if (!rowOf.has(k)) rowOf.set(k, x.raw);
  const fromSchedule = (d) => { const c = d.sgKey && rowOf.get(d.sgKey); return (c && (d.block === 'VC_KORUMA_TETIK' ? c.catalogId : d.block === 'VC_KAK_TETIK' ? c.rcdCatalogId : '')) || ''; };
  // Programın tek hat şemasındaki sembol pano cetvelindeki cihazın gösterimidir (src/diagsym.js): ayrıca sayılmaz. Katalog kaydı girilmemiş
  // pano cihazı kaybolmasın diye aynı kalem adıyla cetvelden yazılır (aşağıda, shown)
  const classifiers = new Map(), shown = new Set(), schem = new Set();
  const inDiagram = (d) => {
    if (!form?.options?.panels) return false;
    const doc = d.src.doc;
    if (!classifiers.has(doc)) classifiers.set(doc, diagramClassifier(doc, ctx.project?.list));
    return classifiers.get(doc)(d.src.e) === 'diagram';
  };
  const noCat = (d) => ({ catalogId: '', description: tOut('{block} (katalog kaydı yok)', { block: symbolLabel(d) }), maker: '', orderNo: '', kind: '', kindLabel: d.clsName, unit: tOut('adet'), origin: tOut('sembol') });
  const seenRow = new Set(); // satırın cihazı bir kez cetvelden sayılır; kopyalanmış devrenin cihazı ayrı parçadır
  for (const d of deviceRows(ctx)) {
    if (d.cable && bomProvider) continue; // kablo tanımı: metrajı sağlayıcıdan gelir
    const linked = d.catalogId ? '' : fromSchedule(d);
    if (linked) {
      const k = `${d.sgKey}|${d.block}`, first = !seenRow.has(k);
      seenRow.add(k);
      add('c:' + linked, recBase(catOf(ctx, linked), linked), first && form?.options?.panels ? 0 : 1, d.full || d.dt, first ? 'sym' : 'more'); // ilkinin adedi cetvel satırından (aşağıda)
    }
    else if (d.catalogId) for (const id of [d.catalogId, ...d.parts]) add('c:' + id, recBase(catOf(ctx, id), id), 1, d.full || d.dt);
    else if (inDiagram(d)) shown.add(d);
    else if (form?.options?.uncataloged !== false) { if (d.sgKey) schem.add(`${d.sgKey}|${d.block}`); add(`b:${d.block}|${d.cap}`, noCat(d), 1, d.full || d.dt); }
  }
  if (bomProvider && ctx.doc) {
    let extra = [];
    try { extra = bomProvider(ctx, form) || []; } catch (err) { console.warn('Malzeme listesi: klemens / kablo', err); }
    for (const x of extra) {
      if (x.catalogId) add((x.metre ? 'm:' : 'c:') + x.catalogId, recBase(catOf(ctx, x.catalogId), x.catalogId, x.unit), x.qty, x.tag);
      else if (form?.options?.uncataloged !== false) add('x:' + x.key, { catalogId: '', description: x.description, maker: '', orderNo: '', kind: '', kindLabel: x.kindLabel || '', unit: x.unit || tOut('adet'), origin: tOut('sembol') }, x.qty, x.tag);
    }
  }
  if (form?.options?.panels) {
    // şemada çizilen türlerin (VC_MCB, VC_KAK) katalog kaydı olmayan pano cihazları; 'more': plandaki gerçek sembollere eklenir
    const base = new Map([...shown].map((d) => [d.block, d]));
    const open = (block, tag) => { const d = base.get(block); if (d && form.options.uncataloged !== false) add(`b:${block}|${d.cap}`, { ...noCat(d), origin: tOut('VoltCAD pano cetveli') }, 1, tag, 'more'); };
    for (const pn of ctx.project?.list || []) {
      if (!pn.mainCatalogId) open('VC_MCB', tOut('{name} ana şalter', { name: pn.name }));
      if (mainRcdLabel(pn)) open('VC_KAK', tOut('{name} ana KAK {mA} mA', { name: pn.name, mA: +pn.mainRcd }));
      if (pn.parent && ctx.project.list.some((p) => p.name === pn.parent)) {
        const tag = tOut('{name} → {child} besleme şalteri', { name: pn.parent, child: pn.name });
        if (pn.feeder?.catalogId) add('c:' + pn.feeder.catalogId, recBase(catOf(ctx, pn.feeder.catalogId), pn.feeder.catalogId), 1, tag, 'pan'); else open('VC_MCB', tag);
      }
      const keys = new Map([...panelCircuits(pn)].map(([k, x]) => [x.raw, k]));
      for (const [i, c] of (pn.circuits || []).entries()) {
        const key = keys.get(c), drawn = (b) => key && schem.has(`${key}|${b}`); // SEMAURET sembolü aynı cihazı zaten yazdıysa bir daha yazılmaz
        if (!c.catalogId && !drawn('VC_KORUMA_TETIK')) open('VC_MCB', `${pn.name}/${rowKey(c, i)}`);
        if (c.rcd && !c.rcdCatalogId && catOf(ctx, c.catalogId)?.kind !== 'RCBO' && !drawn('VC_KAK_TETIK')) open('VC_KAK', `${pn.name}/${rowKey(c, i)}`);
      }
      if (pn.mainCatalogId) add('c:' + pn.mainCatalogId, recBase(catOf(ctx, pn.mainCatalogId), pn.mainCatalogId), 1, tOut('{name} ana şalter', { name: pn.name }), 'pan');
      const line = (c) => (c?.busway ? (catOf(ctx, c.busway.type) ? c.busway.type : null) : c?.cableCatalogId); // bara kanalında atamadan önceki kablonun kaydı listeye girmez
      if (line(pn.feeder)) add('m:' + line(pn.feeder), recBase(catOf(ctx, line(pn.feeder)), line(pn.feeder), 'm'), lineLen(pn.feeder), tOut('{name} besleme', { name: pn.name }), 'pan');
      for (const [i, c] of (pn.circuits || []).entries()) {
        if (c.catalogId) add('c:' + c.catalogId, recBase(catOf(ctx, c.catalogId), c.catalogId), 1, `${pn.name}/${rowKey(c, i)}`, 'pan');
        if (c.rcdCatalogId && c.rcdCatalogId !== c.catalogId) add('c:' + c.rcdCatalogId, recBase(catOf(ctx, c.rcdCatalogId), c.rcdCatalogId), 1, `${pn.name}/${rowKey(c, i)}`, 'pan');
        if (line(c)) add('m:' + line(c), recBase(catOf(ctx, line(c)), line(c), 'm'), lineLen(c), `${pn.name}/${rowKey(c, i)}`, 'pan');
      }
    }
  }
  // Aynı katalog kimliği hem sembolde hem pano devresinde varsa: 'max' (varsayılan; tek hat sembolü ile devre aynı cihaz
  // sayılır → büyük olan taraf) ya da 'sum' (iki taraf ayrı cihazlar → toplam).
  const sum = form?.options?.panelMerge === 'sum';
  const maxTags = Math.max(1, num(form?.options?.maxTags, 12));
  return [...groups.values()].map(({ _q, ...g }) => {
    const qty = _q.more + (sum ? _q.sym + _q.pan : Math.max(_q.sym, _q.pan));
    const tags = g.tags.filter(Boolean).sort(natural);
    return { ...g, qty: +qty.toFixed(3), tagList: tags, tags: tags.length > maxTags ? `${tags.slice(0, maxTags).join(', ')} … (+${tags.length - maxTags})` : tags.join(', ') };
  });
}

function pageRows(ctx, form) {
  if (!ctx.doc) return [];
  return listPages(ctx.doc, ctx.data || {}, form?.options?.by === 'structure' ? 'structure' : 'tab').map((p) => ({
    pageNo: p.pageNo, designation: pageDesignation(p.meta), name: p.name, desc: p.meta.desc || '', type: pageTypeOut(p.meta.type),
    rev: p.meta.rev || '', fn: [p.meta.fg, p.meta.fn].filter(Boolean).join(''), loc: [p.meta.site, p.meta.loc].filter(Boolean).join(''),
    sheet: p.name, index: p.index,
  }));
}

function tocRows(ctx) {
  if (Array.isArray(ctx.book?.toc)) return ctx.book.toc.map((e, i) => ({ no: i + 1, ...e }));
  // kitap dışında: çizim sayfaları (sayfa no = pafta sayfa no)
  return pageRows(ctx, {}).map((p, i) => ({ no: i + 1, title: p.desc || p.name, kind: tOut('Pafta'), page: p.pageNo, designation: p.designation, rev: p.rev, sheet: p.sheet }));
}

function panelRows(ctx) {
  const list = ctx.project?.list || [];
  if (!list.length) return [];
  let res;
  try { res = computeProject(list, ctx.project?.source || null); } catch { res = new Map(list.map((pn) => { try { return [pn, computePanel(pn)]; } catch { return [pn, null]; } })); } // pano nesnesiyle: aynı adlı panolar birbirini ezmez
  const drift = ctx.doc?.items ? scheduleDrift(ctx.doc, list, { unitM: unitToMeter(ctx.doc.units ?? 4) }) : [];
  const out = [];
  for (const pn of list) {
    const r = res.get(pn) || res.get(pn.name);
    if (!r) continue;
    const stale = driftFor(drift, list, pn).length > 0; // cetvel çizimle uyumsuz: sağlanan koşul "uygun" yazılmaz
    for (const c of r.rows || []) {
      const st = rowStatus(pn, c);
      const rec = catOf(ctx, c.catalogId);
      out.push({
<<<<<<< HEAD
        panel: pn.name, parent: pn.parent || '', no: rowKey(c), desc: str(c.desc), kind: c.virtual ? tOut('tali pano') : toOut(PANEL_KINDS[c.kind]) || '', phase: c.phase || '',
        P: num(c.P, null), Pel: num(c.Pel, null), cos: num(c.cos, null), I: num(rowIb(c), null), protection: c.mccb || c.IrUsed ? rowDeviceText(c) : `${c.curve || 'B'}${c.InUsed ?? ''}`, rcd: rcdLabel(c),
        cable: str(cableShown(c, tOut)), S: c.busway ? null : num(c.S, null), L: num(c.L, null), pct: num(c.pctMax ?? c.pct, null), cum: num(c.cumMax ?? c.cum, null),
=======
        panel: pn.name, parent: pn.parent || '', no: str(c.no), desc: str(c.desc), kind: c.virtual ? tOut('tali pano') : toOut(PANEL_KINDS[c.kind]) || '', phase: c.phase || '',
        P: num(c.P, null), Pel: num(c.Pel, null), cos: num(c.cos, null), I: num(rowIb(c), null), protection: c.mccb || c.IrUsed ? rowDeviceText(c) : `${curveShown(c)}${c.InUsed ?? ''}`, rcd: rcdLabel(c),
        cable: str(c.cable), S: num(c.S, null), L: num(c.L, null), pct: num(c.pct, null), cum: num(c.cum, null),
>>>>>>> 689be25f5fe4939f9147eb11e9273cee0f7d07b8
        okIz: c.okIz == null ? (c.spare ? '' : tOut('kontrol edilemedi')) : !c.okIz ? tOut('YETERSİZ') : stale ? tOut('kontrol edilemedi') : tOut('uygun'), result: rowVerdictText(stale && st === 'ok' ? 'unchecked' : st, c, tOut), catalogId: c.catalogId || '', description: rec?.description || '',
        panelPt: num(r.Pt, null), panelIt: num(r.It, null), panelMain: r.main ?? '',
      });
    }
  }
  return out;
}

function revisionRows(ctx) {
  const pages = ctx.doc ? pageRows(ctx, {}) : [];
  return (Array.isArray(ctx.revisions) ? ctx.revisions : []).filter(isObj).map((r) => {
    const rev = str(r.rev).trim();
    const sheets = pages.filter((p) => p.rev && p.rev === rev).map((p) => p.pageNo);
    return { rev, date: dateOut(r.date), desc: str(r.desc), by: str(r.by), checked: str(r.checked), approved: str(r.approved), pages: sheets.join(', ') };
  });
}

/**
 * Yerleşik kaynaklar. fields: şablon düzenleyicisinde önerilen alanlar. Kayıtlı (registerReportSource) kaynak aynı adı gölgeler.
 * terminals / cables / wires / cablecores yer tutucudur (gerçek kaynakları src/ext/schemnet.js kaydeder).
 */
export const SOURCES = {
  devices: {
    label: t('Cihaz listesi (DT)'), rows: deviceRows,
    fields: [['full', t('Tam tanımlayıcı')], ['dt', t('DT')], ['fn', t('İşlev (=)')], ['loc', t('Konum (+)')], ['cls', t('Sınıf')], ['clsName', t('Sınıf adı')], ['block', tc('rapor alanı', 'Sembol')], ['page', t('Sayfa')], ['address', t('Sayfa/ızgara')], ['catalogId', t('Katalog kimliği')], ['description', t('Açıklama')], ['maker', t('Üretici')], ['orderNo', t('Sipariş no')], ['kindLabel', t('Tür')]],
  },
  bom: {
    label: t('Malzeme listesi (katalog + DT)'), rows: bomRows,
    fields: [['catalogId', t('Katalog kimliği')], ['description', t('Açıklama')], ['maker', t('Üretici')], ['orderNo', t('Sipariş no')], ['kindLabel', t('Tür')], ['qty', t('Miktar')], ['unit', t('Birim')], ['tags', t('Tanımlayıcılar')], ['origin', t('Veri kaynağı')]],
  },
  pages: {
    label: t('Sayfa listesi'), rows: pageRows,
    fields: [['pageNo', t('Sayfa no')], ['designation', t('Sayfa tanımı')], ['name', t('Pafta')], ['desc', t('Açıklama')], ['type', t('Tür')], ['rev', t('Rev.')], ['fn', t('İşlev')], ['loc', t('Konum')]],
  },
  toc: {
    label: t('İçindekiler'), rows: tocRows,
    fields: [['no', t('Sıra')], ['title', t('Başlık')], ['kind', t('Tür')], ['page', t('Sayfa')], ['designation', t('Sayfa tanımı')], ['rev', t('Rev.')]],
  },
  panels: {
    label: t('Pano cetvelleri'), rows: panelRows,
    fields: [['panel', t('Pano')], ['no', t('Devre')], ['desc', t('Açıklama')], ['kind', t('Tür')], ['phase', t('Faz')], ['P', 'P (kW)'], ['Pel', 'Pel (kW)'], ['I', 'I (A)'], ['protection', t('Koruma')], ['rcd', t('KAK')], ['cable', t('Kablo')], ['L', 'L (m)'], ['pct', '%e'], ['okIz', t('Iz denetimi')], ['result', t('Sonuç')]],
  },
  revisions: {
    label: t('Revizyon listesi'), rows: revisionRows,
    fields: [['rev', t('Rev.')], ['date', t('Tarih')], ['desc', t('Açıklama')], ['by', t('Hazırlayan')], ['checked', t('Kontrol')], ['approved', t('Onay')], ['pages', t('Sayfalar')]],
  },
  table: {
    label: t('İçe aktarılan tablo (XLSX/CSV)'), rows: (ctx) => (Array.isArray(ctx.table) ? ctx.table : []),
    fields: [],
  },
  terminals: {
    label: t('Klemens planı (yer tutucu)'), rows: () => [], placeholder: true,
    note: t('Bu liste şema ağı modülü yüklenince çizimden dolar.'),
    fields: [['strip', t('Klemens dizisi')], ['no', t('Klemens')], ['inner', t('İç bağlantı')], ['outer', t('Dış bağlantı')], ['cable', t('Kablo')], ['core', t('Damar')]],
  },
  cables: {
    label: t('Kablo listesi (yer tutucu)'), rows: () => [], placeholder: true,
    note: t('Bu liste şema ağı modülü yüklenince çizimden dolar.'),
    fields: [['dt', t('Kablo')], ['type', t('Tip')], ['from', tc('tel ucu', 'Kaynak')], ['to', tc('tel ucu', 'Hedef')], ['length', t('Uzunluk (m)')], ['cores', tc('sayı', 'Damar')]],
  },
  // d2z/schemnet: tel listesi ve kablo damar planı (src/ext/schemnet.js registerReportSource ile dolar)
  wires: {
    label: t('Tel listesi (yer tutucu)'), rows: () => [], placeholder: true,
    note: t('Bu liste şema ağı modülü yüklenince çizimden dolar.'),
    fields: [['no', t('Tel no')], ['from', tc('tel ucu', 'Kaynak')], ['to', tc('tel ucu', 'Hedef')], ['potential', t('Potansiyel')], ['color', t('Renk')], ['cs', t('Kesit')], ['cable', t('Kablo')], ['core', t('Damar')], ['page', t('Sayfa')]],
  },
  cablecores: {
    label: t('Kablo damar planı (yer tutucu)'), rows: () => [], placeholder: true,
    note: t('Bu liste şema ağı modülü yüklenince çizimden dolar.'),
    fields: [['cable', t('Kablo')], ['core', t('Damar')], ['color', t('Renk')], ['roleLabel', t('İşlev')], ['potential', t('Potansiyel')], ['wire', t('Tel no')], ['from', tc('tel ucu', 'Kaynak')], ['to', tc('tel ucu', 'Hedef')]],
  },
};
for (const s of Object.values(SOURCES)) s.fields = s.fields.map(([key, label]) => ({ key, label }));

/** Kaynak bul: kayıtlı (extra) önce, sonra yerleşik */
export function resolveSource(key, extra = null) {
  return (extra && extra[key]) || SOURCES[key] || null;
}

// ---------------------------------------------------------------- rapor (veri + sayfalama)

/** Sütun başlığı metni (birim eklenmiş) */
const headerText = (c) => c.header + (c.unit && !c.header.includes(c.unit) ? ` (${c.unit})` : '');

/** Sayfa geometrisi (mm, alt-sol orijin): kâğıt, tablo alanı, satır sayısı */
export function geometry(form) {
  let [W, H] = PAPERS[form.page.paper] || PAPERS.A4;
  if (!form.page.landscape) [W, H] = [Math.min(W, H), Math.max(W, H)];
  else [W, H] = [Math.max(W, H), Math.min(W, H)];
  const [mt, mr, mb, ml] = form.page.margin;
  const x0 = ml, x1 = W - mr, top = H - mt, bottom = mb;
  const hasHead = !!(form.header.left || form.header.center || form.header.right);
  const hasFoot = !!(form.footer.left || form.footer.center || form.footer.right);
  const headH = hasHead ? 7 : 0, footH = hasFoot ? 6 : 0;
  const tbH = form.frame.titleBlock.length ? form.frame.titleBlockH : 0;
  const titleH = form.title ? Math.max(8, form.page.titlePt * 0.55) : 0;
  const rowH = form.page.rowH;
  const wt = form.columns.reduce((s, c) => s + c.w, 0) || 1, hpt = form.page.headPt;
  const headLines = form.columns.map((c) => cellLines(headerText(c), hpt, Math.max(1, (c.w / wt) * (x1 - x0) - CELL_PAD * 2), true));
  const hn = Math.max(1, ...headLines.map((l) => l.length));
  const colH = Math.max(rowH * 1.25, rowH * 1.25 + (hn - 1) * lineStep(hpt) - (hn > 1 ? rowH * 0.25 : 0));
  const tableTop = top - headH - titleH;
  const tableBottom = bottom + tbH + footH;
  const fit = Math.max(1, Math.floor((tableTop - colH - tableBottom - 0.5) / rowH));
  const rows = form.page.rowsPerPage > 0 ? Math.min(form.page.rowsPerPage, fit) : fit;
  return { W, H, x0, x1, top, bottom, headH, footH, tbH, titleH, rowH, colH, headLines, tableTop, tableBottom, rows };
}

/** Sığmayan sözcük / tutar varsa dar sütunları genişletir (colfit.js); ağırlıkların toplamı korunur, taşma yoksa form aynen döner */
function fitForm(form, items) {
  const g = geometry(form), width = g.x1 - g.x0, tot = form.columns.reduce((s, c) => s + c.w, 0) || 1, pt = Math.max(form.page.fontPt, form.page.headPt);
  const ws = fitColumns(form.columns.map((c) => ({ t: headerText(c), w: c.w, align: c.align })), items.filter((x) => x.type !== 'group').map((x) => ({ cells: x.cells, bold: x.type !== 'row' })),
    { width, pad: CELL_PAD * 2 + 0.05, measure: (s, b) => textW(s, pt, b) });
  return ws.every((w, i) => Math.abs(w - (form.columns[i].w * width) / tot) < 1e-6) ? form : { ...form, columns: form.columns.map((c, i) => ({ ...c, w: (ws[i] * tot) / width })) };
}

/** Sütun genişlikleri (mm): oransal w değerleri tablo genişliğine ölçeklenir */
export function columnWidths(form, g = geometry(form)) {
  const tot = form.columns.reduce((s, c) => s + c.w, 0) || 1;
  return form.columns.map((c) => (c.w / tot) * (g.x1 - g.x0));
}

/**
 * Raporu hesaplar: satırlar → süzgeç → sıralama → gruplama → sayfalama.
 * @param {object} form normalizeForm çıktısı
 * @param {object} ctx  {doc, data, project, catalog(id), revisions, now, book?}
 * @param {{sources?: object}} opt sources: kayıtlı kaynaklar (registry.reportSources)
 * @returns {{form, source, rows, items, pages, pageCount, notes, geometry}}
 *   items: {type: 'row', cells, raw, row} | {type: 'group', text, key, count} | {type: 'subtotal'|'total', cells, raw}
 */
export function buildReport(form, ctx = {}, opt = {}) {
  form = localizeForm(form);
  const src = resolveSource(form.source, opt.sources);
  const notes = [...form.notes];
  let rows = [];
  if (!src) notes.push(tOut('Veri kaynağı "{source}" yok.', { source: form.source }));
  else {
    try { rows = (src.rows(ctx, form) || []).filter(isObj); } catch (err) { notes.push(tOut('Kaynak hatası: {message}', { message: err.message })); rows = []; }
    if (src.note && !rows.length) notes.push(toOut(src.note));
  }
  for (const c of form.filter) rows = rows.filter((r) => matchFilter(r, c));
  const sort = form.groupBy ? [{ field: form.groupBy.field, dir: 'asc' }, ...form.sort.filter((s) => s.field !== form.groupBy.field)] : form.sort;
  // grup alanı açık sıralamada desc ise ona uy
  const gs = form.groupBy && form.sort.find((s) => s.field === form.groupBy.field);
  if (gs) sort[0] = gs;
  rows = sortRows(rows, sort);
  const cols = form.columns;
  if (form.groupBy) {
    // doğal sıralama "01" ile "1", "A" ile "a" değerlerini eşit sayar: iç içe girip aynı grubu iki kez açmasın
    const by = new Map();
    for (const r of rows) { const k = str(fieldValue(r, form.groupBy.field)); const l = by.get(k); if (l) l.push(r); else by.set(k, [r]); }
    rows = [...by.values()].flat();
  }
  // birim sütun başlığında yazılır; hücreye eklenmez
  const cellsOf = (r) => cols.map((c) => formatCell(fieldValue(r, c.field), { ...c, unit: '' }));
  const items = [];
  const pushRows = (list) => { for (const r of list) items.push({ type: 'row', cells: cellsOf(r), raw: cols.map((c) => rawCell(fieldValue(r, c.field), c)), row: r }); };
  /** Toplam satırı: toplanan sütunlar + etiket (ilk toplanan sütundan önceki en geniş metin sütununda) */
  const sumItem = (type, label, list, fields, count) => {
    const firstSum = cols.findIndex((c) => fields.includes(c.field));
    const before = cols.map((c, i) => ({ c, i })).filter((x) => (firstSum < 0 || x.i < firstSum) && !fields.includes(x.c.field));
    const li = before.length ? before.reduce((a, b) => (b.c.w > a.c.w ? b : a)).i : 0;
    const raw = cols.map((c) => {
      if (!fields.includes(c.field)) return '';
      let s = 0, mag = 0, any = false;
      // PDF'deki satırları veya Excel'deki sayı hücrelerini toplayan kişi aynı sonucu görmeli.
      for (const r of list) { const v = asNum(fieldValue(r, c.field)); if (v != null) { const x = rawCell(v, c); s += x; mag += Math.abs(x); any = true; } }
      // ikili kayan nokta artığı (0,1 + 0,2 = 0,30000000000000004) toplamın büyüklüğüne göre atılır
      if (mag > 0 && Number.isFinite(mag)) s = +s.toFixed(clamp(14 - Math.ceil(Math.log10(mag)), 0, 100));
      return any ? rawCell(s, c) : '';
    });
    // boş hücre toplamda 0 sayılmış olur (boyu girilmemiş kablo): toplam satırında yazılır
    const empty = list.filter((r) => fields.some((k) => cols.some((c) => c.field === k) && asNum(fieldValue(r, k)) == null)).length;
    const text = `${label}${count ? ` (${list.length})` : ''}${empty ? ` — ${tnOut('{n} satırda değer yok', empty)}` : ''}`;
    if (!fields.includes(cols[li]?.field)) raw[li] = text;
    items.push({ type, raw, cells: raw.map((v, i) => (i === li && v === text ? v : formatCell(v, { ...cols[i], unit: '' }))) });
  };
  if (form.groupBy) {
    const g = form.groupBy;
    let cur = null, list = [];
    const counts = new Map();
    for (const r of rows) { const k = str(fieldValue(r, g.field)); counts.set(k, (counts.get(k) || 0) + 1); }
    const flush = () => { if (!list.length) return; pushRows(list); if (g.subtotal.length) sumItem('subtotal', tOut('Ara toplam'), list, g.subtotal, false); list = []; };
    for (const r of rows) {
      const key = str(fieldValue(r, g.field));
      if (cur === null || key !== cur) {
        flush();
        cur = key;
        const n = counts.get(key);
        const text = g.label.replace(/\{value\}/g, key || '—').replace(/\{count\}/g, String(n));
        items.push({ type: 'group', key, text: g.count && !g.label.includes('{count}') ? `${text} (${n})` : text, count: n, newPage: g.newPage, bookmark: g.bookmark });
      }
      list.push(r);
    }
    flush();
  } else pushRows(rows);
  if (form.totals && rows.length) sumItem('total', form.totals.label, rows, form.totals.fields, form.totals.count);
  form = fitForm(form, items);
  const geo = geometry(form);
  // satır yüksekliği (birim: tek satırlık satır) hücre sarmasından
  const ws = columnWidths(form, geo).map((w) => Math.max(1, w - CELL_PAD * 2)), pt = form.page.fontPt, step = lineStep(pt) / geo.rowH;
  for (const it of items) {
    it.lines = it.type === 'group' ? [cellLines(it.text, pt, geo.x1 - geo.x0 - CELL_PAD * 2, true)]
      : it.cells.map((c, i) => cellLines(c, pt, ws[i], it.type !== 'row'));
    it.h = 1 + (Math.max(1, ...it.lines.map((l) => l.length)) - 1) * step;
  }
  const pages = paginate(items, geo.rows, { step });
  // notlar: son sayfaya sığmayanlar ek sayfalara yazılır (atılmaz)
  const noteW = geo.x1 - geo.x0 - CELL_PAD * 2, tall = geo.tableTop - geo.tableBottom;
  const noteLines = notes.flatMap((n) => wrap(tOut('Not: {text}', { text: n }), 7, noteW));
  const used = geo.colH + geo.rowH * (pages[pages.length - 1].reduce((s, it) => s + (it.h || 1), 0) || 1);
  const room = (free) => Math.max(0, Math.floor((free - 4 - 7 * CAP) / NOTE_STEP) + 1);
  const notePages = pages.map(() => []);
  let left = noteLines.slice();
  notePages[notePages.length - 1] = left.splice(0, room(tall - used));
  while (left.length) { pages.push([]); notePages.push(left.splice(0, Math.max(1, room(tall)))); }
  return { form, source: src, rows, items, pages, notePages, pageCount: pages.length, notes, geometry: geo };
}
const NOTE_STEP = 7 * CAP * 1.8;

/**
 * Sayfalama: grup başlığı sayfa sonunda yalnız kalmaz; newPage grupları yeni sayfada başlar. Boş rapor bir sayfadır.
 * Öğe yüksekliği it.h (birim: tek satırlık satır, yoksa 1). Sayfadan uzun satır, satırları (it.lines) bölünerek
 * sonraki sayfada sürer ({cont: true} parçaları yalnız pages içindedir; items değişmez).
 */
export function paginate(items, perPage, { step = 0 } = {}) {
  const n = Math.max(1, perPage | 0);
  const pages = [[]], E = 1e-6;
  let used = 0;
  const open = () => { pages.push([]); used = 0; };
  for (let i = 0; i < items.length; i++) {
    const it = items[i], next = items[i + 1];
    let h = it.h || 1;
    const has = pages[pages.length - 1].length > 0;
    // grup başlığı ardından gelen satırla birlikte sığmalı (satır sayfadan uzunsa yalnız ilk parçası)
    const need = it.type === 'group' && next ? h + Math.min(next.h || 1, Math.max(1, n - h)) : h;
    if (has && ((it.type === 'group' && it.newPage) || (used + need > n + E && (h <= n + E || used > n - 1 + E)))) open();
    if (step > 0 && it.lines && h > n - used + E) {
      let from = 0;
      const total = Math.max(1, ...it.lines.map((l) => l.length));
      while (from < total) {
        const take = Math.max(1, Math.floor((n - used - 1 + E) / step) + 1);
        const part = { ...it, cont: from > 0, more: from + take < total, lines: it.lines.map((l) => l.slice(from, from + take)) };
        h = part.h = 1 + (Math.min(take, total - from) - 1) * step;
        pages[pages.length - 1].push(part); used += h; from += take;
        if (from < total) open();
      }
      continue;
    }
    pages[pages.length - 1].push(it); used += h;
  }
  return pages;
}

// ---------------------------------------------------------------- sayfa çizimi (ilkeller)

/** Metni genişliğe sığdırır (sonuna "…") */
export function fitText(s, pt, maxW, bold = false) {
  s = str(s).replace(/\s*\n\s*/g, ' ');
  if (maxW <= 0) return '';
  if (textW(s, pt, bold) <= maxW) return s;
  let lo = 0, hi = s.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (textW(s.slice(0, mid) + '…', pt, bold) <= maxW) lo = mid; else hi = mid - 1; }
  return lo ? s.slice(0, lo).trimEnd() + '…' : '';
}

/** Tek satırlık alan: sığmazsa önce punto küçülür (en çok %35), sonra "…" ile kısalır */
function fitShrink(s, pt, maxW, bold = false) {
  s = str(s).replace(/\s*\n\s*/g, ' ');
  const w = textW(s, pt, bold), k = w > maxW && maxW > 0 ? Math.max(0.65, (maxW / w) * 0.995) : 1;
  return [fitText(s, pt * k, maxW, bold), pt * k];
}

/** Alan değerlendirme bağlamı (rapor sayfası) */
export function fieldContext(base, info) {
  const b = base || {};
  return {
    ...b, reportDates: true, now: b.now instanceof Date ? b.now : new Date(), file: b.file || { name: '', path: null }, project: b.project || {},
    custom: { ...(b.custom || {}), RAPOR: info.title, RAPORADI: info.name, RAPORSAYFA: String(info.page), RAPORSAYFASAYISI: String(info.pages), KAYIT: String(info.records ?? '') },
    sheet: { name: info.title, number: info.bookPage, count: info.bookPages }, scales: [],
  };
}
const evalField = (tpl, ctx) => (tpl ? evaluateTemplate(tpl, ctx).text : '');

/**
 * Bir rapor sayfasının ilkelleri (mm): {t:'line', x1,y1,x2,y2,w} | {t:'text', x,y,s,pt,bold,align} | {t:'rect', x,y,w,h,fill}
 * ve bağlantı alanları ({x,y,w,h, target: {sheet}|{bookPage}}), yer imi y'leri.
 * @param {object} rep buildReport çıktısı
 * @param {number} pi rapor içi sayfa indeksi
 * @param {{base?, bookPage?, bookPages?}} o base: alan bağlamı (file, project, custom, now)
 */
export function drawPage(rep, pi, o = {}) {
  const { form } = rep, g = rep.geometry;
  const prims = [], links = [], marks = [];
  const line = (x1, y1, x2, y2, w = 0.18) => prims.push({ t: 'line', x1, y1, x2, y2, w });
  const text = (x, y, s, pt, opt = {}) => { if (s !== '' && s != null) prims.push({ t: 'text', x, y, s: str(s), pt, bold: !!opt.bold, align: opt.align || 'left' }); };
  const ctx = fieldContext(o.base, { title: form.title, name: form.name, page: pi + 1, pages: rep.pageCount, records: rep.rows.length, bookPage: o.bookPage ?? pi + 1, bookPages: o.bookPages ?? rep.pageCount });
  const { x0, x1, top, bottom } = g;
  const fpt = form.page.fontPt, hpt = form.page.headPt;
  const cap = (pt) => pt * CAP;
  // çerçeve
  if (form.frame.border) { line(x0, bottom, x1, bottom, 0.35); line(x1, bottom, x1, top, 0.35); line(x1, top, x0, top, 0.35); line(x0, top, x0, bottom, 0.35); }
  // üst bilgi
  const band = (y0, h, hf, pt) => {
    const ty = y0 + (h - cap(pt)) / 2, w3 = (x1 - x0 - 4) / 3;
    text(x0 + 2, ty, ...fitShrink(evalField(hf.left, ctx), pt, hf.center ? w3 : (x1 - x0 - 4) * 0.62));
    text((x0 + x1) / 2, ty, ...fitShrink(evalField(hf.center, ctx), pt, w3), { align: 'center' });
    text(x1 - 2, ty, ...fitShrink(evalField(hf.right, ctx), pt, hf.center ? w3 : (x1 - x0 - 4) * 0.36), { align: 'right' });
  };
  if (g.headH) { band(top - g.headH, g.headH, form.header, 7.5); line(x0, top - g.headH, x1, top - g.headH, 0.25); }
  if (g.titleH) {
    const ty = top - g.headH - g.titleH + (g.titleH - cap(form.page.titlePt)) / 2;
    text(x0 + 2, ty, ...fitShrink(form.title, form.page.titlePt, x1 - x0 - 24, true), { bold: true });
    if (rep.pageCount > 1) text(x1 - 2, ty, `${pi + 1}/${rep.pageCount}`, 7.5, { align: 'right' });
  }
  // tablo
  const ws = columnWidths(form, g);
  const pad = CELL_PAD;
  let y = g.tableTop;
  const colX = [x0];
  ws.forEach((w) => colX.push(colX[colX.length - 1] + w));
  // tek satır dikey ortalı; çok satırlı satırda hücreler üstten hizalı
  const cellText = (cells, y0, h, pt, bold) => {
    const n = Math.max(1, ...cells.map((l) => l.length)), ls = lineStep(pt);
    const y1 = y0 + (h - cap(pt) - (n - 1) * ls) / 2 + (n - 1) * ls;
    cells.forEach((l, i) => {
      const al = form.columns[i].align;
      const tx = al === 'right' ? colX[i + 1] - pad : al === 'center' ? (colX[i] + colX[i + 1]) / 2 : colX[i] + pad;
      l.forEach((s, k) => text(tx, y1 - k * ls, s, pt, { bold, align: al }));
    });
  };
  const page = rep.pages[pi] || [];
  const noteOnly = pi > 0 && !page.length;
  if (!noteOnly) {
  prims.push({ t: 'rect', x: x0, y: y - g.colH, w: x1 - x0, h: g.colH, fill: '0.86 0.9 0.96' });
  line(x0, y, x1, y, 0.3);
  cellText(g.headLines, y - g.colH, g.colH, hpt, true);
  y -= g.colH;
  line(x0, y, x1, y, 0.3);
  const rowTop = y;
  page.forEach((it, k) => {
    const rh = g.rowH * (it.h || 1), yb = y - rh;
    if (it.type === 'group') {
      prims.push({ t: 'rect', x: x0, y: yb, w: x1 - x0, h: rh, fill: '0.93 0.94 0.96' });
      const lines = it.lines?.[0] || [it.text];
      const ls = lineStep(fpt), ty = yb + (rh - cap(fpt) + (lines.length - 1) * ls) / 2;
      lines.forEach((s, i) => text(x0 + pad, ty - i * ls, s, fpt, { bold: true }));
      if (it.bookmark && !it.cont) marks.push({ title: it.text, y: y });
      line(x0, yb, x1, yb, 0.15);
    } else {
      if (it.type === 'total' || it.type === 'subtotal') prims.push({ t: 'rect', x: x0, y: yb, w: x1 - x0, h: rh, fill: '0.95 0.95 0.95' });
      else if (k % 2) prims.push({ t: 'rect', x: x0, y: yb, w: x1 - x0, h: rh, fill: '0.975 0.98 0.985' });
      cellText(it.lines, yb, rh, fpt, it.type !== 'row');
      line(x0, yb, x1, yb, it.type === 'total' ? 0.3 : 0.12);
      if (it.type === 'row') {
        const r = it.row || {};
        if (r._bookPage != null) links.push({ x: x0, y: yb, w: x1 - x0, h: rh, target: { bookPage: r._bookPage } });
        else form.columns.forEach((c, i) => {
          if (c.link === 'sheet' && r.sheet) links.push({ x: colX[i], y: yb, w: ws[i], h: rh, target: { sheet: r.sheet } });
        });
      }
    }
    y = yb;
  });
  if (!page.length) { text(x0 + pad, y - g.rowH + (g.rowH - cap(fpt)) / 2, form.empty, fpt); y -= g.rowH; line(x0, y, x1, y, 0.12); }
  // sütun çizgileri (grup satırları dışında tam boy)
  for (let i = 0; i < colX.length; i++) {
    if (i === 0 || i === colX.length - 1) { line(colX[i], g.tableTop, colX[i], y, 0.25); continue; }
    line(colX[i], g.tableTop, colX[i], rowTop, 0.15);
    let yy = rowTop;
    for (const it of page) { const yb = yy - g.rowH * (it.h || 1); if (it.type !== 'group') line(colX[i], yy, colX[i], yb, 0.15); yy = yb; }
  }
  }
  // notlar (son sayfa ve gerekirse ek sayfalar)
  (rep.notePages?.[pi] || []).forEach((s, k) => text(x0 + pad, y - 3 - cap(7) - k * NOTE_STEP, s, 7));
  // alt bilgi + antet
  if (g.footH) { const fy = bottom + g.tbH; line(x0, fy + g.footH, x1, fy + g.footH, 0.25); band(fy, g.footH, form.footer, 7); }
  if (g.tbH) {
    const tb = form.frame.titleBlock, tot = tb.reduce((s, c) => s + c.w, 0);
    line(x0, bottom + g.tbH, x1, bottom + g.tbH, 0.3);
    let x = x0;
    tb.forEach((c, i) => {
      const w = (c.w / tot) * (x1 - x0);
      if (i) line(x, bottom, x, bottom + g.tbH, 0.2);
      text(x + 1.5, bottom + g.tbH - 1.5 - cap(5.5), ...fitShrink(c.label, 5.5, w - 3));
      text(x + 1.5, bottom + 2.2, ...fitShrink(evalField(c.value, ctx), 8.5, w - 3, true), { bold: true });
      x += w;
    });
  }
  if (isRtl(getOutLang())) mirrorX(g.W, prims, links);
  return { W: g.W, H: g.H, prims, links, marks };
}

/** Sağdan sola belge: sayfa düzeni yatay aynalanır (ilk sütun sağda); yazılar aynalanmaz, hizası döner */
function mirrorX(W, prims, links) {
  const flip = { left: 'right', right: 'left', center: 'center' };
  for (const p of prims) {
    if (p.t === 'line') { p.x1 = W - p.x1; p.x2 = W - p.x2; } else if (p.t === 'rect') p.x = W - p.x - p.w; else { p.x = W - p.x; p.align = flip[p.align]; }
  }
  for (const l of links) l.x = W - l.x - l.w;
}

// ---------------------------------------------------------------- rapor kitabı (birleşik çıktı)

/**
 * Birden çok raporu tek kitapta birleştirir: [içindekiler] + raporlar + [paftalar]. İçindekiler sayfa numaraları ve
 * bağlantıları kitap sayfasına göredir. Sayfa sayıları buildReport'ta hücre sarmasıyla birlikte hesaplanır.
 * @param {object[]} forms     rapor şablonları (sıralı)
 * @param {object} ctx         veri bağlamı (buildReport)
 * @param {{tocForm?, drawings?: {sheet, title, pageNo?}[], sources?}} opt  drawings: kitaba eklenecek paftalar (her biri 1 sayfa)
 * @returns {{parts: {kind, title, rep?, start, count, sheet?}[], pageCount, outline, sheetPage: Map}}
 */
export function composeBook(forms, ctx = {}, opt = {}) {
  const reps = forms.map((f) => buildReport(f, ctx, opt));
  const drawings = (opt.drawings || []).filter((d) => d && d.sheet);
  let tocRep = null;
  const parts = [];
  const entries = [...reps.map((r) => ({ kind: tOut('Rapor'), title: r.form.title, rep: r })), ...drawings.map((d) => ({ kind: tOut('Pafta'), title: d.title || d.sheet, sheet: d.sheet, pageNo: d.pageNo }))];
  let total = 0;
  const place = (p) => { for (const e of entries) { e.start = p; e.count = e.rep ? e.rep.pageCount : 1; p += e.count; } total = p; };
  place(0);
  if (opt.tocForm) {
    // içindekilerin sayfa sayısı kendi satırlarına (sarma, sayfa no basamakları) bağlıdır: varsayılan sayı tutana dek gerçek satırlarla kurulur
    for (let n = 1, i = 0; i < 10; i++, n = tocRep.pageCount) {
      place(n);
      const toc = entries.map((e) => ({ title: e.title, kind: e.kind, page: e.start + 1, designation: e.pageNo ? `/${e.pageNo}` : '', sheet: e.sheet || '', _bookPage: e.start }));
      tocRep = buildReport(opt.tocForm, { ...ctx, book: { toc } }, opt);
      if (tocRep.pageCount === n) break;
    }
    parts.push({ kind: 'toc', title: tocRep.form.title, rep: tocRep, start: 0, count: tocRep.pageCount });
  }
  const sheetPage = new Map(entries.filter((e) => e.sheet).map((e) => [e.sheet, e.start]));
  for (const e of entries) parts.push(e.rep ? { kind: 'report', title: e.title, rep: e.rep, start: e.start, count: e.count } : { kind: 'drawing', title: e.title, sheet: e.sheet, start: e.start, count: 1 });
  return { parts, pageCount: total, sheetPage };
}

/** Kitap ana hattı (yer imleri): rapor başlıkları (grup başlıkları alt düzey), paftalar "Paftalar" altında */
function bookOutline(parts, drawn) {
  const out = [];
  const draw = [];
  for (const p of parts) {
    if (p.kind === 'drawing') { draw.push({ title: p.title, page: p.start }); continue; }
    const node = { title: p.title, page: p.start, children: [] };
    for (const d of drawn.get(p) || []) for (const m of d.marks) node.children.push({ title: m.title, page: d.page, y: m.y * PT });
    out.push(node);
  }
  if (draw.length) out.push({ title: tOut('Paftalar'), page: draw[0].page, children: draw });
  return out;
}

/**
 * Kitabın PDF'i. drawingPages: paftaların çizdirilmiş sayfa nesneleri (pdf.js plotPages) — parts sırasıyla.
 * @returns {Promise<Uint8Array>}
 */
export async function bookPdf(book, { base = null, title = tOut('VoltCAD rapor'), drawingPages = [] } = {}) {
  const all = [];
  const drawn = new Map();
  let di = 0;
  for (const part of book.parts) {
    if (part.kind === 'drawing') {
      const pg = drawingPages[di++];
      all.push(pg || await blankPage(part.title));
      continue;
    }
    const pages = [];
    for (let i = 0; i < part.rep.pageCount; i++) pages.push({ page: part.start + i, ...drawPage(part.rep, i, { base, bookPage: part.start + i + 1, bookPages: book.pageCount }) });
    drawn.set(part, pages);
    all.push(...await renderPrims(pages, book));
  }
  return buildPdf(all, title, { outline: bookOutline(book.parts, drawn), fonts: drawingPages.fonts || [], base: await basePdfFonts(all) });
}

/** Tek raporun PDF'i (kitap olmadan) */
export async function reportPdf(rep, { base = null } = {}) {
  return bookPdf({ parts: [{ kind: 'report', title: rep.form.title, rep, start: 0, count: rep.pageCount }], pageCount: rep.pageCount, sheetPage: new Map() }, { base, title: rep.form.title });
}

async function blankPage(title) {
  const D = new PdfDoc({ W: 297, H: 210, chrome: false, title });
  D.text(20, 105, tOut('{title} — pafta yazdırılamadı', { title }), 12);
  return (await D.render()).pages[0];
}

/** İlkel sayfaları PDF sayfa nesnelerine çevirir (bağlantılar kitap sayfasına) */
async function renderPrims(pages, book) {
  if (!pages.length) return [];
  const D = new PdfDoc({ W: pages[0].W, H: pages[0].H, chrome: false, margin: [0, 0, 0, 0] });
  pages.forEach((pg, i) => {
    if (i) D.newPage();
    for (const p of pg.prims) {
      if (p.t === 'rect') D.rect(p.x, p.y, p.w, p.h, p.fill);
      else if (p.t === 'line') D.line(p.x1, p.y1, p.x2, p.y2, p.w);
      else if (p.t === 'text') D.text(p.x, p.y, p.s, p.pt, { bold: p.bold, align: p.align });
    }
    for (const l of pg.links) {
      const target = l.target.bookPage != null ? l.target.bookPage : book.sheetPage?.get(l.target.sheet);
      if (Number.isInteger(target) && target !== pg.page) D.link(l.x, l.y, l.w, l.h, { page: target - pages[0].page });
    }
  });
  // bağlantı hedefleri kitaptaki mutlak sayfaya kaydırılır (render pageOffset)
  return (await D.render(pages[0].page)).pages;
}

// ---------------------------------------------------------------- çizim paftası (LINE / TEXT)

/**
 * Sayfa ilkellerini kâğıt alanı varlıklarına çevirir (mm = kâğıt birimi). Dolgular çizilmez (yalnız çizgi ve yazı).
 * @returns {object[]} LINE / TEXT varlıkları (katman REPORT_LAYER)
 */
export function pageEntities(pg, layer = REPORT_LAYER) {
  const E = [];
  for (const p of pg.prims) {
    // kalın çizgiler (çerçeve, başlık) 0,35 mm: lineweight LW_TABLE indeksi 9 (src/geometry.js); ötekiler katmandan
    if (p.t === 'line') E.push({ type: 'LINE', layer, colorIndex: 256, ...(p.w >= 0.25 ? { lineweight: 9 } : {}), startPoint: { x: +p.x1.toFixed(4), y: +p.y1.toFixed(4), z: 0 }, endPoint: { x: +p.x2.toFixed(4), y: +p.y2.toFixed(4), z: 0 } });
    else if (p.t === 'text') {
      const ha = p.align === 'right' ? 2 : p.align === 'center' ? 1 : 0;
      const pt = { x: +p.x.toFixed(4), y: +p.y.toFixed(4), z: 0 };
      E.push({ type: 'TEXT', layer, colorIndex: 256, text: p.s, startPoint: pt, endPoint: pt, textHeight: +(p.pt * CAP).toFixed(3), rotation: 0, xScale: 1, halign: ha, valign: 0 });
    }
  }
  return E;
}

/** Raporun tüm sayfaları → pafta tanımları [{name, W, H, entities}] */
export function reportLayouts(rep, { base = null, prefix = null } = {}) {
  const pre = prefix || `RAPOR ${rep.form.id.toUpperCase()}`;
  const out = [];
  for (let i = 0; i < rep.pageCount; i++) {
    const pg = drawPage(rep, i, { base });
    out.push({ name: rep.pageCount > 1 ? `${pre} ${i + 1}` : pre, W: pg.W, H: pg.H, entities: pageEntities(pg) });
  }
  return out;
}
/** Rapor paftası adı mı (yeniden üretimde eskiler silinir) */
export const isReportLayoutName = (name, rep, prefix = null) => {
  const pre = prefix || `RAPOR ${rep.form.id.toUpperCase()}`;
  return name === pre || new RegExp(`^${pre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\d+$`).test(String(name));
};

/**
 * Pafta üretilmiş bir rapor paftası mı? Öncelik `_vcReport` işaretidir (.vcad'de korunur). İşaret yoksa (DXF/DWG'den
 * yeniden açılmış) ad yedeği yalnız bilinen şablon kimliklerinin ad deseniyle (`RAPOR <KİMLİK>[ n]`) ve içerik
 * rapor paftasına benziyorsa geçerlidir: görünüm penceresi yok, tüm varlıklar REPORT_LAYER katmanında. Böylece kullanıcının
 * "RAPOR 1" gibi adlandırdığı çizim paftaları rapor sayılmaz (kitaptan düşmez, yeniden üretimde silinmez).
 * @param {object} L pafta
 * @param {Iterable<string>} ids bilinen şablon kimlikleri (ad yedeği için; yoksa yalnız işaret)
 */
export function isGeneratedReportLayout(L, ids = null) {
  if (!L) return false;
  if (L._vcReport) return true;
  if (!ids) return false;
  const name = String(L.name || '');
  let hit = false;
  for (const id of ids) if (id && isReportLayoutName(name, null, `RAPOR ${String(id).toUpperCase()}`)) { hit = true; break; }
  if (!hit) return false;
  if ((L.viewports || []).length) return false;
  // kâğıt dokümanı açılmışsa güncel varlıklar oradadır (öğe sarmalayıcısı {e})
  const ents = L._doc?.items ? [...L._doc.items.values()].map((it) => it?.e || it) : L.entities || [];
  return ents.length > 0 && ents.every((e) => e && e.layer === REPORT_LAYER);
}

// ---------------------------------------------------------------- tablo dışa aktarma

/** Rapor → tablo satırları (başlık + veri + grup/ara toplam satırları); dışa aktarma için ham değerler */
export function reportTable(rep, { groups = true } = {}) {
  const cols = rep.form.columns;
  const head = cols.map((c) => c.header + (c.unit && !c.header.includes(c.unit) ? ` (${c.unit})` : ''));
  const rows = [head], styles = {};
  for (const it of rep.items) {
    if (it.type === 'group') { if (!groups) continue; styles[rows.length] = 2; rows.push([it.text]); }
    else if (it.type === 'row') rows.push(it.raw.slice());
    else { styles[rows.length] = 1; rows.push(it.raw.map((v) => v ?? '')); }
  }
  return { rows, styles, widths: cols.map((c) => Math.max(6, Math.round(c.w * 0.9))) };
}
/** Raporlar → XLSX baytları (rapor başına bir sayfa) */
export function reportsXlsx(reps, meta = {}) {
  return writeXlsx(reps.map((rep) => {
    const t = reportTable(rep);
    const rows = t.rows.slice();
    if (rep.notes.length) { rows.push([]); for (const n of rep.notes) rows.push([tOut('Not: {text}', { text: n })]); }
    return { name: rep.form.title || rep.form.name, rows, header: 1, widths: t.widths, styles: t.styles, wrap: true, autoFilter: !rep.form.groupBy, filterRows: rep.rows.length };
  }), meta);
}
/** Rapor → CSV metni (';' ayırıcı, BOM) */
export function reportCsv(rep, opt = {}) {
  const t = reportTable(rep, opt);
  const rows = t.rows.slice();
  if (rep.notes.length) { rows.push([]); for (const n of rep.notes) rows.push([tOut('Not'), n]); }
  return toCsv(rows, opt);
}

/**
 * İçe aktarılan basit tablo (ilk satır başlık) → {form, table}: "table" kaynağıyla rapor/pafta üretmek için.
 * Sütun genişliği içerikten; sayısal sütunlar sağa yaslanır.
 */
export function tableReport(rows, { title = tOut('TABLO'), name = tOut('İçe aktarılan tablo'), landscape = null } = {}) {
  const list = (rows || []).filter((r) => Array.isArray(r));
  const head = (list[0] || []).map((h, i) => str(h).trim() || tOut('Sütun {n}', { n: i + 1 }));
  const body = list.slice(1);
  const n = body.reduce((m, r) => (r.length > m ? r.length : m), Math.max(head.length, 1)); // büyük tablolarda yayma (spread) argüman sınırını aşar
  while (head.length < n) head.push(tOut('Sütun {n}', { n: head.length + 1 }));
  const table = body.map((r) => Object.fromEntries(head.map((_, i) => [`c${i}`, r[i] ?? ''])));
  const numeric = head.map((_, i) => body.length > 0 && body.every((r) => r[i] === '' || r[i] == null || typeof r[i] === 'number'));
  const widths = head.map((h, i) => clamp(Math.max(str(h).length, ...body.slice(0, 200).map((r) => str(r[i]).length)) + 2, 6, 60));
  const tot = widths.reduce((s, w) => s + w, 0);
  const { form } = normalizeForm({
    id: 'tablo', name, title, source: 'table',
    page: { paper: 'A4', landscape: landscape ?? tot > 110, rowH: 5.5, fontPt: 7.5, headPt: 7.5 },
    frame: { titleBlock: [] },
    columns: head.map((h, i) => ({ field: `c${i}`, header: h, w: widths[i], align: numeric[i] ? 'right' : 'left' })),
  });
  return { form, table };
}

// ---------------------------------------------------------------- çizim paftası çizdirme yardımcıları (PUBLISH ile aynı kurallar)

/** Kâğıt boyutu seçimi: w × h (mm) içeriği alan en küçük A serisi kâğıt */
export function paperFor(w, h) {
  const land = w >= h;
  const big = Math.max(w, h), small = Math.min(w, h);
  for (const k of ['A4', 'A3', 'A2', 'A1', 'A0']) { const [a, b] = PAPERS[k]; if (a >= big - 0.5 && b >= small - 0.5) return { paper: k, landscape: land }; }
  return { paper: 'A0', landscape: land };
}
/** Paftanın çizdirme penceresi: içerik + görünüm pencereleri; pafta sınırları içeriği kapsıyorsa sınırlar (main.js layoutLimits ile aynı) */
export function layoutWindow(L, pd) {
  let b = pd?.extents ? pd.extents(false) : null;
  const add = (x0, y0, x1, y1) => { b = b ? [Math.min(b[0], x0), Math.min(b[1], y0), Math.max(b[2], x1), Math.max(b[3], y1)] : [x0, y0, x1, y1]; };
  for (const vp of L.viewports || []) if (vp.viewportCenter) add(vp.viewportCenter.x - vp.width / 2, vp.viewportCenter.y - vp.height / 2, vp.viewportCenter.x + vp.width / 2, vp.viewportCenter.y + vp.height / 2);
  if (L.min && L.max && L.max.x > L.min.x && L.max.y > L.min.y) {
    const lim = [L.min.x, L.min.y, L.max.x, L.max.y];
    if (!b || (lim[0] <= b[0] + 1e-6 && lim[1] <= b[1] + 1e-6 && lim[2] >= b[2] - 1e-6 && lim[3] >= b[3] - 1e-6)) return lim;
  }
  return b || [0, 0, 420, 297];
}

// ---------------------------------------------------------------- revizyon listesi verisi

/** Revizyon kaydını doğrular */
export function normalizeRevision(r) {
  if (!isObj(r)) return null;
  const rev = str(r.rev).trim().slice(0, 16);
  if (!rev) return null;
  return { rev, date: str(r.date).trim().slice(0, 32), desc: str(r.desc), by: str(r.by), checked: str(r.checked), approved: str(r.approved) };
}
/** Tablo satırları (XLSX/CSV içe aktarma) → revizyon kayıtları. Başlık satırı tanınırsa sütunlar eşlenir. */
export function revisionsFromTable(rows) {
  const list = (rows || []).filter((r) => Array.isArray(r) && r.some((c) => str(c).trim()));
  if (!list.length) return [];
  const keys = { rev: /^rev/i, date: /tarih|date/i, desc: /a[cç][ıi]klama|desc|konu/i, by: /haz[ıi]rlayan|by|[çc]izen/i, checked: /kontrol|check/i, approved: /onay|appr/i };
  const head = list[0].map((c) => str(c));
  const map = {};
  for (const [k, rx] of Object.entries(keys)) { const i = head.findIndex((h) => rx.test(h)); if (i >= 0) map[k] = i; }
  const hasHead = map.rev != null;
  const order = ['rev', 'date', 'desc', 'by', 'checked', 'approved'];
  const body = hasHead ? list.slice(1) : list;
  return body.map((r) => normalizeRevision(Object.fromEntries(order.map((k, i) => [k, r[hasHead ? map[k] ?? -1 : i] ?? ''])))).filter(Boolean);
}
