// VERITABLO veri kaynakları — saf mantık (DOM yok). Izgara modeli: src/ui/grid.js · Arayüz: src/ext/datagrid.js
// Belge: docs/features/datagrid.md
//
// Kaynak (tabular view) biçimi: {kind, key, label, columns: [ızgara sütunu + xh? (XLSX başlığı)], rows: [{key, …}],
//   match: [[sütun anahtarı, …], …] (XLSX/TSV içe aktarımında satır eşleme seçenekleri, sırayla denenir),
//   editable: boolean, note?}
// Düzenlemelerin uygulanması kaynağa göre değişir; hepsi TEK geri alma adımıdır:
//   entities / attributes → entityOps(): işlem API'si ops listesi ({op:'mod', uid, entity}) → src/ops.js applyOps
//   circuits              → circuitPlan(): pano devresi alan yamaları (geri al/yinele kancasıyla uygulanır)
//   catalog               → catalogPlan(): proje / kullanıcı katalog kayıtları (önce / sonra)
//   report                → salt okunur (rapor sorgusu sonucu)
import { qpModel, TYPE_TR, entLength, entArea } from './qprops.js';
import { wcmatch, layerNameOk } from './ops.js';
import { KINDS as PANEL_KINDS, computeProject, computePanel, RCD_TYPES } from './panel.js';
import { validateRecord, KINDS as CAT_KINDS, LAYER_LABEL } from './catalog.js';
import { fieldValue } from './reports.js';
import { sameValue } from './ui/grid.js';
import { renumberCircuitData, renumberDocData } from './panelkeys.js';
import { LOAD_TYPES, LOAD_TYPE_LABEL } from './net/protection.js';
import { t, tc } from './i18n.js';

const clone = (o) => (o == null ? o : structuredClone(o));
const isObj = (o) => o != null && typeof o === 'object' && !Array.isArray(o);

/** AutoCAD ATTOUT kuralı: blokta bulunmayan öznitelik hücresi "<>" yazılır ve içe aktarımda yok sayılır */
export const MISSING = '<>';

// ---------------------------------------------------------------- yardımcılar

const upTag = (s) => String(s ?? '').trim().toLocaleUpperCase('tr-TR');
const attrText = (a) => String((isObj(a?.text) ? a.text?.text : a?.text) ?? '');
/** INSERT'in öznitelikleri (ATTDEF değil): Map(ETİKET → {index, text}) — aynı etiketin ilki */
export function attribMap(e) {
  const m = new Map();
  (e?.attribs || []).forEach((a, index) => {
    if (!a || a.type === 'ATTDEF') return;
    const T = upTag(a.tag);
    if (T && !m.has(T)) m.set(T, { index, text: attrText(a) });
  });
  return m;
}
/** Öznitelik metnini değiştirir (e yerinde; nesne biçimli metin korunur). Etiket yoksa false. */
export function setAttribText(e, tag, value) {
  const T = upTag(tag);
  const a = (e?.attribs || []).find((x) => x && x.type !== 'ATTDEF' && upTag(x.tag) === T);
  if (!a) return false;
  const v = value == null ? '' : String(value);
  if (isObj(a.text)) a.text.text = v; else a.text = v;
  return true;
}

/** Nesne katman adı doğrulaması (ızgara sütunu validate) */
const layerValid = (v) => (String(v).trim() === '' ? t('boş olamaz') : layerNameOk(String(v)) ? null : t('geçersiz katman adı (< > / \\ " : ; ? * | = , ` yasak)'));
const colorValid = (v) => (Number.isInteger(v) && v >= 0 && v <= 256 ? null : t('0–256 (0: BLOK, 256: KATMAN)'));
const unitLabel = (u) => (u === 'deg' ? '°' : u === 'A' ? t('birim²') : u === 'L' ? t('birim') : '');

/** Yinelenen kaynak satırı (UID'siz nesneler düzenlenemez) */
function itemsOf(doc) {
  const out = [];
  if (!doc?.order) return out;
  for (const id of doc.order) { const it = doc.items.get(id); if (it?.e) out.push({ id, e: it.e }); }
  return out;
}

// ---------------------------------------------------------------- nesneler (türe göre)

/**
 * Belgedeki nesne türleri ve sayıları (VERITABLO tür listesi).
 * @returns {{type, label, count}[]} çok olandan aza
 */
export function entityTypes(doc) {
  const m = new Map();
  for (const { e } of itemsOf(doc)) m.set(e.type, (m.get(e.type) || 0) + 1);
  return [...m].map(([type, count]) => ({ type, label: TYPE_TR[type] || type, count })).sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
}

const qpOf = (row) => { if (!row._qp) { try { row._qp = qpModel([row.e]); } catch { row._qp = { fields: [] }; } } return row._qp; };
const qpField = (row, key) => qpOf(row).fields.find((f) => f.key === key);

/**
 * Nesne kaynağı. type: tür kalıbı ('LINE', 'TEXT,MTEXT', '*'); layer: katman kalıbı; uids: yalnız bu UID'ler (seçim).
 * Tek tür seçildiğinde o türün Hızlı Özellikler alanları (qprops.js) sütun olur ve düzenlenebilir.
 */
export function entitySource(doc, { type = '*', layer = null, uids = null } = {}) {
  const only = uids ? new Set(uids) : null;
  const rows = [];
  for (const { id, e } of itemsOf(doc)) {
    if (type && type !== '*' && !wcmatch(e.type, type)) continue;
    if (layer && !wcmatch(e.layer ?? '0', layer)) continue;
    if (only && !only.has(e.uid)) continue;
    rows.push({ key: e.uid || `#${id}`, id, uid: e.uid || '', e });
  }
  const noUid = (row) => !row.uid;
  const columns = [
    { key: 'uid', label: 'UID', xh: 'UID', type: 'text', readOnly: true, width: 120 },
    { key: 'handle', label: t('Tutamaç'), xh: 'HANDLE', type: 'text', readOnly: true, width: 70, get: (r) => (r.e.handle != null ? String(r.e.handle) : '') },
    { key: 'type', label: t('Tür'), xh: 'TYPE', type: 'text', readOnly: true, width: 100, get: (r) => TYPE_TR[r.e.type] || r.e.type },
    { key: 'layer', label: t('Katman'), xh: 'LAYER', type: 'text', width: 120, readOnly: noUid, get: (r) => r.e.layer ?? '0', validate: layerValid },
    { key: 'color', label: t('Renk'), xh: 'COLOR', type: 'int', width: 60, readOnly: noUid, get: (r) => (r.e.colorIndex >= 0 && r.e.colorIndex <= 256 ? r.e.colorIndex : 256), validate: colorValid, title: t('ACI renk numarası (256: KATMAN, 0: BLOK)') },
  ];
  const single = type && type !== '*' && !/[*?,#@~]/.test(type);
  if (single) {
    // tür alanları: ilk nesnenin alan listesi (aynı türün tümü aynı alanları verir; değişken olanlar — MTEXT biçimli metin — satırda salt okunur)
    const sample = rows.find((r) => qpOf(r).fields.length);
    for (const f of sample ? qpOf(sample).fields : []) {
      if (f.key === 'layer' || f.key === 'color') continue;
      const num = f.kind === 'num' || (f.kind === 'ro' && typeof f.value === 'number');
      columns.push({
        key: `qp:${f.key}`, label: f.label, xh: `${f.label} [qp:${f.key}]`, unit: unitLabel(f.unit), width: num ? 90 : f.kind === 'text' || f.kind === 'mtext' ? 200 : 90,
        type: f.kind === 'bool' ? 'bool' : num ? 'num' : 'text', digits: num ? 4 : null, nullable: f.kind === 'ro',
        readOnly: f.kind === 'ro' ? true : (r) => noUid(r) || !qpField(r, f.key)?.set,
        get: (r) => { const g = qpField(r, f.key); return g ? g.value : undefined; },
        validate: f.valid ? (v, r) => { const g = r ? qpField(r, f.key) : f; return g?.valid && !g.valid(v) ? t('geçersiz değer') : null; } : null,
        qpKey: f.key,
      });
    }
  } else {
    columns.push({ key: 'len', label: t('Uzunluk'), xh: 'LENGTH', type: 'num', digits: 4, nullable: true, readOnly: true, width: 90, get: (r) => entLength(r.e) });
    columns.push({ key: 'area', label: t('Alan'), xh: 'AREA', type: 'num', digits: 4, nullable: true, readOnly: true, width: 90, get: (r) => entArea(r.e) });
  }
  return {
    kind: 'entities', key: `entities:${type || '*'}`, label: t('Nesneler — {type}', { type: single ? TYPE_TR[type] || type : t('tüm türler') }), columns, rows,
    match: [['uid'], ['handle']], editable: true, params: { type, layer, uids: only ? [...only] : null },
  };
}

// ---------------------------------------------------------------- blok öznitelikleri (ATTOUT / ATTIN benzeri)

/** Öznitelikli blok adları ve sayıları */
export function attributeBlocks(doc) {
  const m = new Map();
  for (const { e } of itemsOf(doc)) {
    if (e.type !== 'INSERT') continue;
    if (!attribMap(e).size) continue;
    m.set(e.name, (m.get(e.name) || 0) + 1);
  }
  return [...m].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
}

/**
 * Blok öznitelikleri kaynağı: öznitelik taşıyan INSERT'ler; her etiket bir sütun (blok tanımındaki ATTDEF sırası, sonra
 * karşılaşma sırası). Satırda olmayan etiket "<>" görünür ve salt okunurdur (AutoCAD ATTOUT/ATTIN kuralı).
 * @param {{block?: string, uids?: string[], tags?: string[]}} o  block: blok adı kalıbı (wcmatch)
 */
export function attributeSource(doc, { block = '*', uids = null, tags = null } = {}) {
  const only = uids ? new Set(uids) : null;
  const rows = [];
  const order = [];
  const seen = new Set();
  const addTag = (T) => { if (T && !seen.has(T)) { seen.add(T); order.push(T); } };
  const defsDone = new Set();
  for (const { id, e } of itemsOf(doc)) {
    if (e.type !== 'INSERT') continue;
    if (block && block !== '*' && !wcmatch(e.name, block)) continue;
    if (only && !only.has(e.uid)) continue;
    const am = attribMap(e);
    if (!am.size) continue;
    if (!defsDone.has(e.name)) {
      defsDone.add(e.name);
      for (const d of doc.blocks?.get?.(e.name)?.entities || []) if (d?.type === 'ATTDEF') addTag(upTag(d.tag));
    }
    for (const T of am.keys()) addTag(T);
    rows.push({ key: e.uid || `#${id}`, id, uid: e.uid || '', e, attrs: am });
  }
  const tagList = Array.isArray(tags) && tags.length ? tags.map(upTag).filter((t) => seen.has(t)) : order;
  const noUid = (row) => !row.uid;
  const columns = [
    { key: 'handle', label: t('Tutamaç'), xh: 'HANDLE', type: 'text', readOnly: true, width: 70, get: (r) => (r.e.handle != null ? String(r.e.handle) : '') },
    { key: 'block', label: t('Blok'), xh: 'BLOCKNAME', type: 'text', readOnly: true, width: 130, get: (r) => r.e.name || '' },
    { key: 'uid', label: 'UID', xh: 'UID', type: 'text', readOnly: true, width: 120 },
    { key: 'layer', label: t('Katman'), xh: 'LAYER', type: 'text', width: 110, readOnly: noUid, get: (r) => r.e.layer ?? '0', validate: layerValid },
    ...tagList.map((T) => ({
      key: `tag:${T}`, label: T, xh: T, tag: T, type: 'text', width: 120,
      get: (r) => (r.attrs.has(T) ? r.attrs.get(T).text : MISSING),
      readOnly: (r) => noUid(r) || !r.attrs.has(T),
      validate: (v) => (v === MISSING ? t('"<>" yalnız eksik öznitelik işaretidir') : null),
    })),
  ];
  return {
    kind: 'attributes', key: `attributes:${block || '*'}`, label: t('Blok öznitelikleri — {block}', { block: block && block !== '*' ? block : t('tüm bloklar') }), columns, rows,
    match: [['uid'], ['handle']], editable: true, params: { block, uids: only ? [...only] : null }, tags: tagList,
  };
}

/**
 * Izgara değişiklikleri (GridModel.changes()) → işlem API'si ops listesi (nesne ve öznitelik kaynakları).
 * Her nesne için TEK {op:'mod', uid, entity} üretilir; geçersiz alanlar errors'a yazılır, nesne atlanır.
 * @returns {{ops: object[], errors: {key, message}[], count: number}}
 */
export function entityOps(source, changes) {
  const ops = [], errors = [];
  const colBy = new Map(source.columns.map((c) => [c.key, c]));
  for (const ch of changes || []) {
    const row = ch.row;
    if (!row?.uid) { errors.push({ key: ch.key, message: t('UID\'siz nesne düzenlenemez') }); continue; }
    const e = clone(row.e);
    let bad = null;
    // katman / renk önce, sonra tür alanları sütun sırasıyla (ör. çember: yarıçap, çap… sonuncusu geçerli)
    const keys = Object.keys(ch.fields).sort((a, b) => source.columns.findIndex((c) => c.key === a) - source.columns.findIndex((c) => c.key === b));
    for (const k of keys) {
      const v = ch.fields[k].to;
      const col = colBy.get(k);
      if (!col) { bad = t('bilinmeyen sütun {key}', { key: k }); break; }
      if (k === 'layer') { const m = layerValid(v); if (m) { bad = t('Katman: {msg}', { msg: m }); break; } e.layer = String(v); }
      else if (k === 'color') { if (colorValid(v)) { bad = t('Renk: 0–256'); break; } e.colorIndex = v; delete e.color; }
      else if (col.tag) { if (v === MISSING) continue; if (!setAttribText(e, col.tag, v)) { bad = t('{tag}: blokta bu öznitelik yok', { tag: col.tag }); break; } }
      else if (col.qpKey) {
        const f = qpModel([e]).fields.find((x) => x.key === col.qpKey);
        if (!f?.set) { bad = t('{col}: düzenlenemez', { col: col.label }); break; }
        if (f.valid && !f.valid(v)) { bad = t('{col}: geçersiz değer', { col: col.label }); break; }
        try { f.set(e, v); } catch (err) { bad = `${col.label}: ${err.message}`; break; }
      } else { bad = t('{col}: salt okunur', { col: col.label || k }); break; }
    }
    if (bad) { errors.push({ key: ch.key, message: bad }); continue; }
    ops.push({ op: 'mod', uid: row.uid, entity: e });
  }
  return { ops, errors, count: ops.length };
}

// ---------------------------------------------------------------- pano devreleri

const PHASES = ['L1', 'L2', 'L3', '3F'];
const CURVE_OPTS = ['B', 'C', 'D', 'K', 'Z'];
const pos0 = (v) => (v == null || v >= 0 ? null : t('0 veya büyük olmalı'));
const frac = (v) => (v == null || (v > 0 && v <= 1) ? null : t('0 < değer ≤ 1'));

/** Devre alanları (sütun anahtarı = devre nesnesi alanı) */
/** xh: XLSX başlığı — sabit Türkçe (dilden bağımsız; içe aktarmada sütun eşleme anahtarı), label arayüz dilinde */
export const CIRCUIT_FIELDS = [
  { key: 'no', label: t('Devre'), xh: 'Devre', type: 'text', width: 60, validate: (v) => (String(v).trim() ? null : t('boş olamaz')) },
  { key: 'desc', label: t('Açıklama'), xh: 'Açıklama', type: 'text', width: 180 },
  { key: 'kind', label: t('Tür'), xh: 'Tür', type: 'enum', width: 120, options: Object.entries(PANEL_KINDS).map(([value, label]) => ({ value, label })), nullable: true },
  { key: 'phase', label: t('Faz'), xh: 'Faz', type: 'enum', width: 55, options: PHASES },
  { key: 'P', label: 'P', unit: 'kW', type: 'num', width: 70, min: 0 },
  { key: 'cos', label: 'cos φ', type: 'num', width: 60, validate: frac },
  { key: 'eta', label: 'η', type: 'num', width: 55, nullable: true, validate: frac, title: t('Motor verimi (boş: varsayılan)') },
  { key: 'kst', label: 'Ist/In', type: 'num', width: 60, nullable: true, validate: pos0, title: t('Motor kalkış akımı oranı (boş: varsayılan)') },
  { key: 'L', label: 'L', unit: 'm', type: 'num', width: 60, min: 0 },
  { key: 'cable', label: t('Kablo'), xh: 'Kablo', type: 'text', width: 110 },
  { key: 'S', label: 'S', unit: 'mm²', type: 'num', width: 60, validate: (v) => (v > 0 ? null : t('sıfırdan büyük olmalı')) },
  { key: 'mat', label: t('İletken'), xh: 'İletken', type: 'enum', width: 60, options: ['Cu', 'Al'], nullable: true },
  { key: 'curve', label: tc('açma', 'Eğri'), xh: 'Eğri', type: 'enum', width: 50, options: CURVE_OPTS },
  { key: 'In', label: 'In', unit: 'A', type: 'num', width: 55, min: 0, title: t('0: otomatik (sonraki standart değer)') },
  { key: 'rcd', label: t('KAK'), xh: 'KAK', type: 'bool', width: 45 },
  { key: 'rcdIdn', label: 'IΔn', unit: 'mA', type: 'num', width: 55, nullable: true, validate: pos0 },
  { key: 'rcdType', label: t('KAK tipi'), xh: 'KAK tipi', type: 'enum', width: 60, options: RCD_TYPES, nullable: true },
  { key: 'loadType', label: LOAD_TYPE_LABEL, xh: 'Yük türü', type: 'enum', width: 120, options: Object.entries(LOAD_TYPES).map(([value, label]) => ({ value, label })), nullable: true, title: t('KAK tipi denetiminde kullanılan yük türü (boş: açıklamadan)') },
  { key: 'rcd6dc', label: t('6 mA DC algılama'), xh: '6 mA DC algılama', type: 'bool', width: 60, title: t('Araç şarjında: cihazda 6 mA DC algılama var (RDC-DD); A tipi KAK yeterli sayılır. Cihaz belgesiyle doğrulayın') },
  { key: 'catalogId', label: t('Katalog'), xh: 'Katalog', type: 'text', width: 120 },
];

/**
 * Pano devreleri kaynağı (proje: {list: [pano]}); hesap sütunları (I, In, %e, Iz denetimi) salt okunurdur ve
 * computeProject ile bir kez hesaplanır. panels: yalnız bu panolar.
 */
export function circuitSource(project, { panels = null } = {}) {
  const list = project?.list || [];
  let res = null;
  try { res = computeProject(list, project?.source || null); } catch { res = new Map(list.map((pn) => { try { return [pn.name, computePanel(pn)]; } catch { return [pn.name, null]; } })); }
  const only = panels ? new Set(panels) : null;
  const rows = [];
  list.forEach((pn, pi) => {
    if (only && !only.has(pn.name)) return;
    const calc = res?.get?.(pn.name)?.rows || [];
    (pn.circuits || []).forEach((c, ci) => {
      rows.push({ key: `${pi}|${ci}`, pi, ci, panel: pn.name, c, calc: calc[ci] || null });
    });
  });
  const columns = [
    { key: 'panel', label: t('Pano'), xh: 'PANO', type: 'text', readOnly: true, width: 80 },
    ...CIRCUIT_FIELDS.map((f) => ({ ...f, xh: (f.xh ?? f.label) + (f.unit ? ` [${f.unit}]` : ''), get: (r) => { const v = r.c[f.key]; return f.type === 'num' ? (v === '' || v == null || !Number.isFinite(+v) ? (f.nullable ? null : 0) : +v) : f.type === 'bool' ? !!v : f.type === 'enum' ? (v === '' ? null : v ?? null) : v ?? ''; } })),
    { key: 'calc:I', label: 'Ib', unit: 'A', xh: 'Ib [A]', type: 'num', digits: 2, readOnly: true, nullable: true, width: 60, get: (r) => r.calc?.I ?? null },
    { key: 'calc:InUsed', label: t('In (seçilen)'), unit: 'A', xh: 'In seçilen [A]', type: 'num', readOnly: true, nullable: true, width: 70, get: (r) => r.calc?.InUsed ?? null },
    { key: 'calc:pct', label: '%e', xh: '%e', type: 'num', digits: 2, readOnly: true, nullable: true, width: 55, get: (r) => r.calc?.pct ?? null },
    { key: 'calc:okIz', label: 'Iz', xh: 'Iz denetimi', type: 'text', readOnly: true, width: 70, get: (r) => (!r.calc || (r.calc.okIz == null && r.calc.spare) ? '' : r.calc.okIz == null ? t('kontrol edilemedi') : r.calc.okIz ? t('uygun') : t('YETERSİZ')) },
  ];
  return {
    kind: 'circuits', key: 'circuits', label: t('Pano devreleri'), columns, rows, match: [['panel', 'no']], editable: true,
    params: { panels: only ? [...only] : null },
  };
}

/**
 * Devre değişiklikleri → alan yamaları. Aynı panoda yinelenen devre numarası hata verir.
 * @returns {{patches: {pi, ci, panel, set: object, prev: object}[], errors: {key, message}[]}}
 */
export function circuitPlan(project, changes) {
  const list = project?.list || [];
  const patches = [], errors = [];
  const nos = new Map(); // pi → Map(ci → no) (son durum)
  const noOf = (pi, ci) => { const m = nos.get(pi); return m && m.has(ci) ? m.get(ci) : String(list[pi]?.circuits?.[ci]?.no ?? ''); };
  for (const ch of changes || []) {
    const { pi, ci } = ch.row || {};
    const c = list[pi]?.circuits?.[ci];
    if (!c) { errors.push({ key: ch.key, message: t('devre bulunamadı (proje değişmiş olabilir)') }); continue; }
    const set = {}, prev = {};
    for (const [k, { to }] of Object.entries(ch.fields)) {
      if (!CIRCUIT_FIELDS.some((f) => f.key === k)) { errors.push({ key: ch.key, message: t('{col}: salt okunur', { col: k }) }); continue; }
      set[k] = to == null ? '' : k === 'no' ? String(to).trim() : to;
      prev[k] = Object.prototype.hasOwnProperty.call(c, k) ? clone(c[k]) : undefined;
    }
    if (!Object.keys(set).length) continue;
    if ('no' in set) { if (!nos.has(pi)) nos.set(pi, new Map()); nos.get(pi).set(ci, set.no); }
    patches.push({ pi, ci, panel: list[pi].name, set, prev });
  }
  // yinelenen devre numarası (son durumda)
  for (const pi of nos.keys()) {
    const cs = list[pi].circuits || [];
    const seen = new Map();
    cs.forEach((_, ci) => { const n = noOf(pi, ci); if (n) { if (seen.has(n)) errors.push({ key: `${pi}|${ci}`, message: t('{panel}: "{no}" devre numarası yineleniyor', { panel: list[pi].name, no: n }) }); else seen.set(n, ci); } });
  }
  return { patches, errors };
}
/** Yamaları uygular (side 'after') ya da geri alır ('before'); devre nesneleri yerinde değişir (pano arayüzü başvuruları korunur). net: doc.net; doc: çizimdeki devre seçimleri için; dönüş: yeni ağ verisi (numara değişmediyse aynı nesne) */
export function applyCircuitPatches(project, patches, side = 'after', net = null, doc = null) {
  const list = project?.list || [];
  const nos = new Map(); // pano → eski no → yeni no (numaraya bağlı hesap ayarları birlikte taşınır; geri alınabilir)
  for (const p of side === 'after' ? patches : [...patches].reverse()) {
    const c = list[p.pi]?.circuits?.[p.ci];
    if (!c) continue;
    const src = side === 'after' ? p.set : p.prev;
    if ('no' in src) { const n = list[p.pi].name; if (!nos.has(n)) nos.set(n, new Map()); nos.get(n).set(String(c.no ?? ''), String(src.no ?? '')); }
    for (const [k, v] of Object.entries(src)) { if (v === undefined) delete c[k]; else c[k] = clone(v); }
  }
  for (const [n, m] of nos) { net = renumberCircuitData(project, n, m, net); renumberDocData(doc, project, n, m); }
  return net;
}

// ---------------------------------------------------------------- katalog

const catGet = (path) => (r) => { let o = r.rec; for (const p of path) o = o?.[p]; return o ?? null; };
/** Katalog sütunları: [anahtar, etiket (arayüz), yol, tür, genişlik, XLSX başlığı (sabit, dilden bağımsız: içe aktarma eşlemesi)] */
const CAT_COLS = [
  ['description', t('Açıklama'), ['description'], 'text', 260, 'Açıklama'],
  ['manufacturer', t('Üretici'), ['manufacturer'], 'text', 120, 'Üretici'],
  ['partNo', t('Parça no'), ['partNo'], 'text', 120, 'Parça no'],
  ['series', t('Seri'), ['series'], 'text', 100, 'Seri'],
  ['maker', t('Tedarikçi'), ['commercial', 'maker'], 'text', 110, 'Tedarikçi'],
  ['orderNo', t('Sipariş no'), ['commercial', 'orderNo'], 'text', 110, 'Sipariş no'],
  ['price', t('Fiyat'), ['commercial', 'price'], 'num', 80, 'Fiyat'],
  ['currency', t('Para birimi'), ['commercial', 'currency'], 'text', 70, 'Para birimi'],
  ['unit', t('Birim'), ['commercial', 'unit'], 'text', 60, 'Birim'],
  ['poz_no', t('Poz no'), ['commercial', 'poz_no'], 'text', 100, 'Poz no'],
];
/**
 * Katalog kaydı kaynağı (CatalogStore.entries()); jenerik kayıtlar salt okunurdur (proje / kullanıcı katmanı düzenlenir).
 * @param {{rec, layer}[]} entries
 */
export function catalogSource(entries, { kind = null } = {}) {
  const rows = (entries || []).filter((x) => x?.rec && (!kind || x.rec.kind === kind)).map(({ rec, layer }) => ({ key: rec.id, rec, layer }));
  const ro = (r) => r.layer === 'generic';
  const columns = [
    { key: 'id', label: t('Kimlik'), xh: 'ID', type: 'text', readOnly: true, width: 160, get: (r) => r.rec.id },
    { key: 'layer', label: t('Katman'), xh: 'KATMAN', type: 'text', readOnly: true, width: 90, get: (r) => LAYER_LABEL[r.layer] || r.layer },
    { key: 'kind', label: t('Tür'), xh: 'TUR', type: 'text', readOnly: true, width: 70, get: (r) => r.rec.kind, title: Object.entries(CAT_KINDS).map(([k, v]) => `${k}: ${v}`).join(', ') },
    ...CAT_COLS.map(([key, label, path, type, width, xh]) => ({
      key, label, xh, type, width, readOnly: ro, get: catGet(path), nullable: type === 'num',
      validate: key === 'description' ? (v) => (String(v).trim() ? null : t('boş olamaz')) : type === 'num' ? (v) => (v == null || v >= 0 ? null : t('negatif olamaz')) : null,
      path,
    })),
    { key: 'tags', label: t('Etiketler'), xh: 'Etiketler', type: 'text', width: 140, readOnly: ro, get: (r) => (Array.isArray(r.rec.tags) ? r.rec.tags.join(', ') : ''), title: t('Virgülle ayrılmış') },
  ];
  return { kind: 'catalog', key: `catalog:${kind || '*'}`, label: t('Katalog kayıtları'), columns, rows, match: [['id']], editable: true, params: { kind } };
}

/**
 * Katalog değişiklikleri → kayıt önce/sonra çiftleri (validateRecord ile doğrulanır; geçersiz kayıt atlanır).
 * @returns {{records: {layer, before, after}[], errors: {key, message}[]}}
 */
export function catalogPlan(source, changes) {
  const records = [], errors = [];
  const colBy = new Map(source.columns.map((c) => [c.key, c]));
  for (const ch of changes || []) {
    const { rec, layer } = ch.row || {};
    if (!rec) continue;
    if (layer === 'generic') { errors.push({ key: ch.key, message: t('jenerik kayıt salt okunurdur (önce projeye/kütüphaneye kopyalayın)') }); continue; }
    const after = clone(rec);
    for (const [k, { to }] of Object.entries(ch.fields)) {
      const col = colBy.get(k);
      if (k === 'tags') { after.tags = String(to ?? '').split(/[,;]/).map((s) => s.trim()).filter(Boolean); continue; }
      if (!col?.path) continue;
      let o = after;
      for (let i = 0; i < col.path.length - 1; i++) { const p = col.path[i]; if (!isObj(o[p])) o[p] = {}; o = o[p]; }
      const leaf = col.path[col.path.length - 1];
      const v = typeof to === 'string' ? to.trim() : to;
      if (v === '' || v == null) { if (leaf === 'description') o[leaf] = ''; else delete o[leaf]; } else o[leaf] = v;
    }
    const v = validateRecord(after);
    if (!v.ok) { errors.push({ key: ch.key, message: `${rec.id}: ${v.errors.slice(0, 2).map((x) => `${x.path} ${x.msg}`).join('; ')}` }); continue; }
    records.push({ layer, before: clone(rec), after });
  }
  return { records, errors };
}

// ---------------------------------------------------------------- rapor sorgusu (salt okunur)

/** buildReport çıktısı → salt okunur kaynak (şablon sütunları; tümü sayı olan sütun sayısal) */
export function reportSource(rep) {
  const cols = rep?.form?.columns || [];
  const rows = (rep?.rows || []).map((r, i) => ({ key: i, r }));
  const columns = cols.map((c, i) => {
    let allNum = rows.length > 0, any = false;
    for (const x of rows) { const v = fieldValue(x.r, c.field); if (v == null || v === '') continue; any = true; if (typeof v !== 'number') { allNum = false; break; } }
    const num = allNum && any;
    return { key: `f${i}:${c.field}`, label: c.header || c.field, xh: c.header || c.field, unit: c.unit || '', type: num ? 'num' : 'text', readOnly: true, nullable: true, width: Math.max(60, Math.min(320, (c.w || 20) * 5)), get: (x) => { const v = fieldValue(x.r, c.field); return num ? v : v == null ? '' : typeof v === 'boolean' ? (v ? t('evet') : t('hayır')) : String(v); } };
  });
  return { kind: 'report', key: `report:${rep?.form?.id || ''}`, label: t('Rapor sorgusu — {name}', { name: rep?.form?.name || '' }), columns, rows, match: [], editable: false, note: (rep?.notes || []).join(' · ') };
}

/** Düz tablo (başlık satırı + satırlar) → salt okunur kaynak (ör. içe aktarılan dosya önizlemesi) */
export function tableSource(table, label = t('Tablo')) {
  const [head = [], ...body] = table || [];
  const columns = head.map((h, i) => ({ key: `c${i}`, label: String(h ?? t('Sütun {n}', { n: i + 1 })), type: 'text', readOnly: true, width: 110, get: (r) => (r.v[i] == null ? '' : String(r.v[i])) }));
  return { kind: 'table', key: 'table', label, columns, rows: body.map((v, i) => ({ key: i, v })), match: [], editable: false };
}

/** İki değer ızgara anlamında eşit mi (dışa aktarma karşılaştırmaları için) */
export const same = sameValue;
