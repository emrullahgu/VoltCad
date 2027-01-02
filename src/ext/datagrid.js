// VERITABLO: çizim verisinin tek sanal kaydırmalı ızgarada görüntülenmesi / düzenlenmesi + XLSX/TSV/CSV profilleri.
// Mantık: src/ui/grid.js (ızgara), src/datagrid.js (kaynaklar ve uygulama), src/xlsprofile.js (profiller, gidiş-dönüş)
// Belge: docs/features/datagrid.md
//   DATAGRID (VERITABLO, VTABLO)   veri tablosu penceresi: nesneler (türe göre), blok öznitelikleri, pano devreleri,
//                                  katalog kayıtları, rapor sorgusu sonuçları; değişiklikler TEK geri alma adımıyla uygulanır
//   ATTOUT (OZNDISA)               blok özniteliklerini sekmeli metin / XLSX olarak dışa aktarır (seçim varsa yalnız seçim)
//   ATTIN (OZNICE)                 düzenlenmiş tabloyu içe aktarır: önizleme → uygula (tek adım) ya da ızgarada incele
// Kalıcılık: proje eklenti verisi extData('datagrid') (.vcad): son kaynak, sütun genişlikleri ve sıralama, proje profilleri,
// formüller (formulas[kaynak anahtarı][satır anahtarı][sütun anahtarı]) ve hesap sütunları (calc[kaynak anahtarı]).
// Formül katmanı: src/formula/gridlayer.js (Dalga 3, docs/features/formula.md).
import { registerCommand, registerAction, registerMenuItem, registerExportItem, extData, getHost, getApi, registry } from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import { GridModel, createGrid } from '../ui/grid.js';
import {
  entitySource, entityTypes, attributeSource, attributeBlocks, entityOps, circuitSource, circuitPlan, applyCircuitPatches,
  catalogSource, catalogPlan, reportSource,
} from '../datagrid.js';
import {
  BUILTIN_PROFILES, normalizeProfile, exportWorkbook, exportTsv, exportCsv, readTable, readMeta, pickSheet, diffTable, diffSummary, SOURCE_KINDS,
} from '../xlsprofile.js';
import { XLSX_MIME } from '../xlsx.js';
import { buildReport } from '../reports.js';
import { describe } from '../ops.js';
import { KINDS as CAT_KINDS } from '../catalog.js';
import { S as CAT, syncProjectLayer } from './catalog.js';
import { allForms, reportContext } from './reports.js';
import { FormulaLayer, calcColumn } from '../formula/gridlayer.js';
import { parse } from '../formula/parser.js';
import { VC_FUNCTIONS } from './formula.js';
import { uiNotation, convertFormula, shownFormula } from '../formula/notation.js';
import { t, tn, numLocale, tc, fmtNum } from '../i18n.js';
import { enterRuns } from '../ui/dialogs.js';

const KEY = 'datagrid';
const KIND_LABEL = SOURCE_KINDS;

/** Proje durumu: {last: {kind, params}, layout: {kaynak anahtarı: {widths, sort}}, profiles: {id: profil}} */
export function state() {
  const st = extData(KEY, { last: { kind: 'attributes', params: {} }, layout: {}, profiles: {} });
  if (!st.last || !KIND_LABEL[st.last.kind]) st.last = { kind: 'attributes', params: {} };
  if (!st.layout || typeof st.layout !== 'object') st.layout = {};
  if (!st.profiles || typeof st.profiles !== 'object') st.profiles = {};
  if (!st.formulas || typeof st.formulas !== 'object') st.formulas = {};
  if (!st.calc || typeof st.calc !== 'object') st.calc = {};
  return st;
}
registerExtBlank(KEY, state);
/** Yerleşik + proje profilleri (aynı kimlikte proje profili kazanır) */
export function allProfiles() {
  const out = new Map(BUILTIN_PROFILES.map((p) => [p.id, p]));
  for (const [id, o] of Object.entries(state().profiles)) { try { out.set(id, { ...normalizeProfile({ ...o, id }), project: true }); } catch { /* geçersiz profil yok sayılır */ } }
  return out;
}

// ---------------- formül katmanı ----------------
/** Satır adları ([P1/3.Ib] gibi başvurular için) */
function rowNamesOf(kind) {
  if (kind === 'circuits') return (r) => [`${r.panel}/${r.c?.no ?? ''}`, String(r.c?.no ?? ''), r.key];
  if (kind === 'entities' || kind === 'attributes') return (r) => [r.uid, r.e?.handle != null ? String(r.e.handle) : null, r.key].filter(Boolean);
  if (kind === 'catalog') return (r) => [r.rec?.id, r.key].filter(Boolean);
  return (r) => [String(r.key)];
}
const ALIASES = { circuits: ['Devre', 'Circuit'], entities: ['Nesne', 'Entity'], attributes: ['Blok', 'Block'], catalog: ['Kayıt', 'Katalog', 'Record'], report: ['Rapor'] };

const showFx = (f) => shownFormula(f, uiNotation(), VC_FUNCTIONS);
/** Hesap sütunu tanımlarını kaynak için döndürür (geçersizler atılır) */
export function calcDefs(source, st = state()) {
  return (Array.isArray(st.calc[source.key]) ? st.calc[source.key] : []).filter((d) => d && d.key && d.formula);
}
/** Kaynak sütunları + hesap sütunları; layerRef.layer sonradan atanır */
export function gridColumns(source, defs, layerRef) {
  return [...source.columns, ...defs.map((d) => calcColumn(d, layerRef))];
}
/**
 * Modeli formül katmanına bağlar (kayıtlı formüller yüklenir; sonuçlar bekleyen düzenleme olur).
 * @returns {FormulaLayer}
 */
export function attachFormulas(model, source, { formulas = null, calc = [], layerRef = { layer: null }, H = getHost() } = {}) {
  const st = state();
  const layer = new FormulaLayer(model, {
    locale: 'tr', notation: uiNotation(), formulas: formulas ?? st.formulas[source.key] ?? {}, calc, functions: VC_FUNCTIONS, host: H,
    rowNames: rowNamesOf(source.kind), aliases: ALIASES[source.kind] || [], rows: source.all || null, recalc: source.recalc || null,
  });
  layerRef.layer = layer;
  return layer;
}
/** Katmandaki formüller; yalnız seçili nesnelerle kurulmuş kaynakta (all yok) görünmeyen satırların kayıtlı formülleri de */
function allFormulas(source, layer) {
  const out = layer.serialize();
  if (source.params?.uids) for (const [k, m] of Object.entries(state().formulas[source.key] || {})) if (layer.rowIndexOfKey(k) < 0) out[k] = m;
  return out;
}
/** Katmandaki formülleri projeye yazar. Dönüş: geri al / yinele kancaları; formüller değişmediyse null */
export function persistFormulas(source, layer, H = getHost()) {
  const st = state(), key = source.key, old = st.formulas[key], f = allFormulas(source, layer);
  const put = (v) => { if (v && Object.keys(v).length) st.formulas[key] = structuredClone(v); else delete st.formulas[key]; H?.saveProject?.(); };
  put(f);
  layer.dirty = false;
  return JSON.stringify(old || {}) === JSON.stringify(f) ? null : { undo: () => put(old), redo: () => put(f) };
}
/** Formülleri değerlerle AYNI geri alma adımında kaydeder (step: applyChanges'in adımı; yoksa yeni adım): değer geri alınıp formül kalırsa sonraki Uygula onu yeniden yazardı */
export function saveFormulas(source, layer, step = null, H = getHost()) {
  const x = persistFormulas(source, layer, H);
  if (!x) return;
  if (!step) { docOf(source, H).commit(t('Tablo formülleri'), [], x); return; }
  const h = step.hooks;
  step.hooks = { ...h, undo: () => { h?.undo?.(); x.undo(); }, redo: () => { h?.redo?.(); x.redo(); } };
}
const docOf = (source, H) => (source.kind === 'entities' || source.kind === 'attributes' ? H.doc : H.modelDoc);
/**
 * Hesap sütunu ekler / değiştirir (formül doğrulanır).
 * @returns {{ok: boolean, error?: string, def?: object}}
 */
export function setCalcColumn(source, { key = null, label, formula, unit = '' }, H = getHost()) {
  const st = state();
  const f = String(formula || '').trim();
  let text = f.startsWith('=') ? f : '=' + f; // arayüz yazımıyla girilir, projede Türkçe yazım saklanır
  try { text = convertFormula(text, uiNotation(), 'tr', VC_FUNCTIONS); parse(text, { locale: 'tr', functions: VC_FUNCTIONS }); } catch (err) { return { ok: false, error: t('Formül: {msg}', { msg: err.message }) }; }
  const list = Array.isArray(st.calc[source.key]) ? st.calc[source.key] : (st.calc[source.key] = []);
  const name = String(label || '').trim() || t('Hesap {n}', { n: list.length + 1 });
  let def = key ? list.find((d) => d.key === key) : null;
  if (def) Object.assign(def, { label: name, formula: text, unit: unit || '' });
  else {
    let n = list.length + 1;
    while (list.some((d) => d.key === `fx:${n}`)) n++;
    def = { key: `fx:${n}`, label: name, formula: text, unit: unit || '' };
    list.push(def);
  }
  H?.saveProject?.();
  return { ok: true, def };
}
export function removeCalcColumn(source, key, H = getHost()) {
  const st = state();
  const list = st.calc[source.key];
  if (!Array.isArray(list)) return false;
  const i = list.findIndex((d) => d.key === key);
  if (i < 0) return false;
  list.splice(i, 1);
  if (!list.length) delete st.calc[source.key];
  H?.saveProject?.();
  return true;
}
/** Dışa aktarma için kaynak (hesap sütunları dahil) ve XLSX formül çağrısı */
export function exportView(source, layer) {
  const calcCols = layer ? layer.model.columns.filter((c) => c.calc) : [];
  const src = calcCols.length ? { ...source, columns: [...source.columns, ...calcCols] } : source;
  const formula = layer ? (row, col, cols) => layer.xlsxFormula(row, col, cols) : null;
  return { src, formula };
}

const guard = (fn, name) => Promise.resolve().then(fn).catch((err) => { console.error(err); getHost()?.toast?.(t('{name}: {msg}', { name, msg: err.message }), true); return null; });
const baseName = (H) => (H.app?.fileName || H.modelDoc?.name || 'proje').replace(/\.[^.]+$/, '');
/** Editörde seçili nesnelerin UID'leri */
function selectedUids(H) {
  const out = [];
  for (const id of H.editor?.sel || []) { const u = H.doc.items.get(id)?.e?.uid; if (u) out.push(u); }
  return out;
}

/**
 * Kaynak kurar.
 * @param {string} kind 'entities' | 'attributes' | 'circuits' | 'catalog' | 'report'
 * @param {object} params entities: {type, layer?, uids?}; attributes: {block, uids?}; circuits: {panels?}; catalog: {kind?}; report: {form}
 */
export function buildSource(kind, params = {}, H = getHost()) {
  switch (kind) {
    case 'entities': return entitySource(H.doc, { type: params.type || '*', layer: params.layer || null, uids: params.uids || null });
    case 'attributes': return attributeSource(H.doc, { block: params.block || '*', uids: params.uids || null });
    case 'circuits': return circuitSource(H.project?.() || { list: [] }, { panels: params.panels || null });
    case 'catalog': { try { syncProjectLayer(); } catch { /* proje yok */ } return catalogSource(CAT.store.entries(), { kind: params.kind || null }); }
    case 'report': {
      const forms = allForms();
      const form = forms.get(params.form) || [...forms.values()].find((f) => f.id !== 'icindekiler');
      if (!form) throw new Error(t('Rapor şablonu yok'));
      return { ...reportSource(buildReport(form, reportContext(H), { sources: registry.reportSources || {} })), params: { form: form.id } };
    }
    default: throw new Error(t('Bilinmeyen kaynak: {kind}', { kind }));
  }
}

/** Izgaranın kaynağı: seçim / pano yalnız gösterilen satırları daraltır, satır numaraları ve formüller bütün satırlara (all) göredir */
function visibleSource(kind, params, H) {
  const { uids, panels, ...rest } = params;
  const src = buildSource(kind, rest, H), sub = uids ? new Set(uids) : panels ? new Set(panels) : null;
  return sub ? { ...src, all: src.rows, rows: src.rows.filter((r) => sub.has(uids ? r.uid : r.panel)), params: { ...src.params, ...(uids ? { uids } : { panels }) } } : src;
}

/**
 * Izgaradaki bekleyen değişiklikleri belgeye / projeye uygular (TEK geri alma adımı).
 * @returns {{ok: boolean, message: string, errors: {key, message}[]}}
 */
export function applyChanges(source, model, H = getHost()) {
  const changes = model.changes();
  if (!changes.length) return { ok: true, message: t('Uygulanacak değişiklik yok'), errors: [] };
  const label = `VERITABLO: ${source.label}`;
  if (source.kind === 'entities' || source.kind === 'attributes') {
    const { ops, errors } = entityOps(source, changes);
    if (errors.length) return { ok: false, message: t('{n} satır uygulanamadı: {msg}', { n: errors.length, msg: errors[0].message }), errors };
    const r = getApi().applyOps(ops, { label, cmd: 'VERITABLO' });
    if (!r.ok) return { ok: false, message: r.errors.map((e) => e.message).slice(0, 3).join('; '), errors: r.errors.map((e) => ({ key: ops[e.index]?.uid, message: e.message })) };
    return { ok: true, message: t('Uygulandı ({summary}) — Geri Al (Ctrl+Z) tek adımda döndürür', { summary: describe(r.summary) }), errors: [] };
  }
  if (source.kind === 'circuits') {
    const project = H.project?.();
    const { patches, errors } = circuitPlan(project, changes);
    if (errors.length) return { ok: false, message: errors[0].message, errors };
    const save = () => { try { H.saveProject?.(); } catch { /* yok say */ } };
    const D = H.modelDoc, net0 = D.net ?? null, net1 = applyCircuitPatches(project, patches, 'after', net0, D);
    const put = (side, net) => { applyCircuitPatches(project, patches, side, null, D); if (net1 !== net0) D.net = net; save(); };
    if (net1 !== net0) D.net = net1;
    save();
    D.commit(label, [], { undo: () => put('before', net0), redo: () => put('after', net1) });
    const gone = patches.filter((p) => +p.prev.Iz > 0 && !(+p.set.Iz > 0)).map((p) => `${p.set.no ?? project.list[p.pi].circuits[p.ci].no} (${fmtNum(+p.prev.Iz)} A)`);
    const let0 = patches.filter((p) => +p.prev.i2t > 0 && 'i2t' in p.set && p.set.i2t === undefined).map((p) => String(p.set.no ?? project.list[p.pi].circuits[p.ci].no));
    const cat0 = patches.filter((p) => p.set.catalogId && ['ecl', 'Icn'].some((k) => p.prev[k] && k in p.set && p.set[k] === undefined)).map((p) => String(p.set.no ?? project.list[p.pi].circuits[p.ci].no));
    return { ok: true, message: t('{n} devre güncellendi — Geri Al tek adımda döndürür', { n: patches.length }) + (let0.length ? ` · ${t('Elle girilen I²t önceki şaltere aitti, silindi: {list}. Yeni şalterin değerini PANO penceresinde girin.', { list: let0.join(', ') })}` : '') + (cat0.length ? ` · ${t('Enerji sınıfı ve Icn önceki katalog kaydına aitti, silindi: {list}', { list: cat0.join(', ') })}` : '') + (gone.length ? ` · ${t('Elle girilen Iz′ önceki kabloya aitti, silindi: {list}. Al iletkende ve tabloda olmayan kabloda yeni değeri girin.', { list: gone.join(', ') })}` : ''), errors: [] };
  }
  if (source.kind === 'catalog') {
    const { records, errors } = catalogPlan(source, changes);
    if (errors.length) return { ok: false, message: errors[0].message, errors };
    const put = (side) => { for (const r of side === 'after' ? records : [...records].reverse()) CAT.store.put(r.layer, side === 'after' ? r.after : r.before, { normalize: false }); };
    put('after');
    H.modelDoc.commit(label, [], { undo: () => put('before'), redo: () => put('after') });
    return { ok: true, message: t('{n} katalog kaydı güncellendi', { n: records.length }), errors: [] };
  }
  return { ok: false, message: t('Bu kaynak salt okunurdur'), errors: [] };
}

// ---------------- dosya ----------------
async function pickFile(accept, filters) {
  const desk = typeof window !== 'undefined' ? window.desktop : null;
  if (desk?.openFile) { const f = await desk.openFile(filters); return f ? { name: f.name, data: f.data } : null; }
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept;
    i.onchange = async () => { const f = i.files?.[0]; res(f ? { name: f.name, data: await f.arrayBuffer() } : null); };
    i.click();
  });
}
const TABLE_FILTERS = [{ name: t('Tablo (XLSX, sekmeli metin, CSV)'), extensions: ['xlsx', 'txt', 'tsv', 'csv'] }];
/** Kaynağın profili: seçili profil kaynağa uyuyorsa o, yoksa yerleşik / anlık profil */
export function profileFor(source, profileId = null) {
  const all = allProfiles();
  const p = profileId && all.get(profileId);
  if (p && p.source === source.kind) return { ...p, params: source.params || p.params };
  const b = BUILTIN_PROFILES.find((x) => x.source === source.kind && (source.kind !== 'entities' || x.params.type === source.params?.type));
  return normalizeProfile({ ...(b || {}), id: b?.id || source.kind, name: b?.name || source.label, source: source.kind, params: source.params || {}, sheet: b?.sheet });
}
async function saveTable(H, source0, profile, fmt, value = null, layer = null) {
  const base = `${baseName(H)}_${profile.id}`;
  const { src: source, formula } = exportView(source0, layer);
  if (fmt === 'xlsx') {
    const bytes = exportWorkbook(source, profile, { value, formula });
    if (await H.saveBlob(`${base}.xlsx`, new Blob([bytes], { type: XLSX_MIME }), XLSX_MIME, [{ name: t('Excel çalışma kitabı'), extensions: ['xlsx'] }]) === null) return;
  } else if (fmt === 'csv') {
    if (await H.saveBlob(`${base}.csv`, exportCsv(source, profile, { value }), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]) === null) return;
  } else {
    if (await H.saveBlob(`${base}.txt`, '﻿' + exportTsv(source, profile, { value }), 'text/plain', [{ name: t('Sekmeli metin (ATTOUT)'), extensions: ['txt'] }]) === null) return;
  }
  H.toast(t('{n} satır dışa aktarıldı ({fmt}, profil: {profile})', { n: source.rows.length, fmt: fmt.toUpperCase(), profile: profile.name }));
}

/**
 * Tablo dosyasını okuyup kaynağa göre fark çıkarır. Üst veri sayfası varsa kaynak türü / parametreler oradan alınır.
 * @returns {{diff, source, profile, meta, sheetName}}
 */
export function importDiff(file, { kind = null, params = null, profileId = null } = {}, H = getHost()) {
  const wb = readTable(file.name, file.data);
  const meta = readMeta(wb.sheets);
  const all = allProfiles();
  let profile = (profileId && all.get(profileId)) || (meta?.profile && all.get(meta.profile)) || null;
  const k = (meta && KIND_LABEL[meta.source] && meta.source) || kind || profile?.source || 'attributes';
  if (profile && profile.source !== k) profile = null;
  const p = { ...(profile?.params || {}), ...(meta?.params || {}), ...(params || {}) };
  if (!meta && !params) delete p.uids; // elle hazırlanmış tablo: tüm belge
  const source = buildSource(k, p, H);
  if (!source.editable) throw new Error(t('{label}: salt okunur kaynak içe aktarılamaz', { label: source.label }));
  profile = profile || profileFor(source);
  const sheet = pickSheet(wb.sheets, profile);
  if (!sheet) throw new Error(t('Tabloda veri sayfası yok'));
  return { diff: diffTable(source, sheet.rows), source, profile, meta, sheetName: sheet.name };
}

// ---------------- pencere ----------------
const opt = (h, value, label, sel) => h('option', { value, selected: sel ? true : undefined }, label);

/**
 * VERITABLO penceresi.
 * @param {{kind?, params?, onlySel?, pending?: {key, colKey, value}[], note?: string}} o
 */
export function openDataGrid(o = {}) {
  const H = getHost(), { h } = H;
  const st = state();
  const dlg = H.$?.('#dlg');
  const prevW = dlg?.style?.width;
  if (dlg?.style) dlg.style.width = 'min(1500px, 98vw)';
  const selUids = selectedUids(H);
  let kind = o.kind || st.last.kind;
  let params = { ...(o.params || st.last.params || {}) };
  delete params.uids;
  let onlySel = o.onlySel ?? (selUids.length > 0 && (kind === 'entities' || kind === 'attributes'));
  let profileId = null;
  let source = null, model = null, grid = null, layer = null;
  let armedClose = 0, armedDrop = '', paramWas = '';
  let cleanup = () => {};
  return H.openDlg((f, resolve, close) => {
    const gridHost = h('div', { style: 'margin-top:6px' });
    const info = h('div', { class: 'muted', style: 'min-height:1.2em;font-size:12px' });
    const kindSel = h('select', { style: 'min-width:150px', title: t('Veri kaynağı') });
    const paramSel = h('select', { style: 'min-width:150px;max-width:260px', title: t('Tür / blok / pano / şablon') });
    const profSel = h('select', { style: 'min-width:160px;max-width:240px', title: t('XLSX/TSV profili (dışa/içe aktarma)') });
    const quick = h('input', { type: 'search', placeholder: t('Ara (tüm sütunlar)…'), style: 'width:180px' });
    const selCb = h('input', { type: 'checkbox', checked: onlySel || undefined, disabled: selUids.length ? undefined : true });
    const editedCb = h('input', { type: 'checkbox' });
    const applyBtn = h('button', { class: 'btn primary', type: 'button' }, t('Uygula'));
    const setInfo = (tv, err = false) => { info.textContent = tv || ''; info.style.color = err ? 'var(--danger)' : ''; };

    for (const [k, v] of Object.entries(KIND_LABEL)) kindSel.append(opt(h, k, v, k === kind));
    const fillParams = () => {
      paramSel.replaceChildren();
      const add = (v, l, s) => paramSel.append(opt(h, v, l, s));
      if (kind === 'entities') { add('*', t('Tüm türler'), !params.type || params.type === '*'); for (const tv of entityTypes(H.doc)) add(tv.type, `${tv.label} (${tv.count})`, params.type === tv.type); }
      else if (kind === 'attributes') { add('*', t('Tüm bloklar'), !params.block || params.block === '*'); for (const b of attributeBlocks(H.doc)) add(b.name, `${b.name} (${b.count})`, params.block === b.name); }
      else if (kind === 'circuits') { add('', t('Tüm panolar'), !params.panels); for (const pn of H.project?.()?.list || []) add(pn.name, pn.name, params.panels?.[0] === pn.name); }
      else if (kind === 'catalog') { add('', t('Tüm türler'), !params.kind); for (const [k, l] of Object.entries(CAT_KINDS)) add(k, l, params.kind === k); }
      else if (kind === 'report') { for (const fm of allForms().values()) if (fm.id !== 'icindekiler') add(fm.id, fm.name, params.form === fm.id); }
      if (selCb.parentElement) selCb.parentElement.style.display = kind === 'entities' || kind === 'attributes' ? '' : 'none';
    };
    const fillProfiles = () => {
      profSel.replaceChildren(opt(h, '', t('(otomatik profil)'), !profileId));
      for (const p of allProfiles().values()) if (p.source === kind) profSel.append(opt(h, p.id, p.project ? t('{name} (proje)', { name: p.name }) : p.name, p.id === profileId));
    };
    const readParam = () => {
      const v = paramSel.value;
      if (kind === 'entities') params = { type: v || '*' };
      else if (kind === 'attributes') params = { block: v || '*' };
      else if (kind === 'circuits') params = v ? { panels: [v] } : {};
      else if (kind === 'catalog') params = v ? { kind: v } : {};
      else if (kind === 'report') params = { form: v };
    };
    const updateApply = () => {
      const n = model?.editCount || 0;
      const fd = !!layer?.dirty;
      applyBtn.textContent = n ? t('Uygula ({n})', { n }) : fd ? t('Uygula (formüller)') : t('Uygula');
      applyBtn.disabled = !(n && source?.editable) && !fd;
    };

    /** Kaynağı (yeniden) kurar; sıralama / süzgeç / genişlikler korunur */
    const load = (pending = null, formulas = null) => {
      const keep = model ? { sort: model.sort, filters: model.filters, quick: model.quick } : null;
      const p = { ...params };
      if (onlySel && (kind === 'entities' || kind === 'attributes')) p.uids = selUids;
      try { source = visibleSource(kind, p, H); } catch (err) { setInfo(err.message, true); return; }
      params = { ...(source.params || params) }; delete params.uids;
      const lay = st.layout[source.key] || {};
      for (const c of source.columns) if (lay.widths?.[c.key]) c.width = lay.widths[c.key];
      grid?.destroy();
      layer?.detach();
      const defs = calcDefs(source, st), layerRef = { layer: null, shown: showFx };
      for (const d of defs) if (lay.widths?.[d.key]) d.width = lay.widths[d.key];
      model = new GridModel({ columns: gridColumns(source, defs, layerRef), rows: source.rows, onChange: (w) => { if (w === 'edit') updateApply(); } });
      layer = attachFormulas(model, source, { formulas, calc: defs, layerRef, H });
      const fxEd = model.editCount;
      if (keep && keep.sort.every((s) => model.colIndex(s.key) >= 0)) { model.filters = Object.fromEntries(Object.entries(keep.filters).filter(([k]) => model.colIndex(k) >= 0)); model.quick = keep.quick; model.setSort(keep.sort); }
      else if (lay.sort) model.setSort(lay.sort);
      if (editedCb.checked) model.setOnlyEdited(true);
      grid = createGrid(gridHost, model, {
        ...layer.gridOptions(),
        height: '62vh',
        onLayout: (w) => { const L = (st.layout[source.key] = st.layout[source.key] || {}); if (w) L.widths = w; L.sort = model.sort; H.saveProject?.(); },
        onActivate: (row) => { if (row?.id != null) showInDrawing([row]); },
      });
      if (pending?.length) {
        const r = model.applyBatch(pending.map((x) => ({ key: x.key, colKey: x.colKey, value: x.value })), t('İçe aktarma'));
        grid.setStatus(t('İçe aktarma: {n} hücre bekleyen değişiklik olarak yüklendi{err}', { n: r.applied, err: r.errors.length ? t(', {n} hata', { n: r.errors.length }) : '' }), !!r.errors.length);
      }
      st.last = { kind, params: { ...params } };
      armedDrop = ''; paramWas = paramSel.value;
      const fx = layer.formulaCount, nLocked = source.locked ? source.rows.filter(source.locked).length : 0;
      setInfo(t('{label} · {n} satır', { label: source.label, n: source.rows.length.toLocaleString(numLocale()) }) + (source.editable ? '' : t(' · salt okunur')) + (onlySel && p.uids ? t(' · yalnız seçili nesneler') : '') + (nLocked ? ' · ' + tn('{n} nesne kilitli katmanda', nLocked) : '') + (fx ? (fxEd ? t(' · {fx} formül ({n} hücre yeniden hesaplandı, bekleyen)', { fx, n: fxEd }) : t(' · {fx} formül', { fx })) : '') + (layer.loadErrors.length ? t(' · {n} formül okunamadı', { n: layer.loadErrors.length }) : '') + (source.note ? ` · ${source.note}` : ''));
      updateApply(); fillProfiles(); fillCalc();
      grid.focus();
    };

    const showInDrawing = (rows) => {
      if (!(source?.kind === 'entities' || source?.kind === 'attributes')) return;
      const ids = rows.map((r) => r?.id).filter((id) => id != null && H.doc.items.has(id));
      if (!ids.length) { setInfo(t('Çizimde gösterilecek nesne yok'), true); return; }
      H.editor.sel.clear(); for (const id of ids) H.editor.sel.add(id);
      H.editor.selectionChanged?.();
      let bb = null;
      for (const id of ids) { const b = H.doc.items.get(id)?.bbox; if (!b) continue; bb = bb ? [Math.min(bb[0], b[0]), Math.min(bb[1], b[1]), Math.max(bb[2], b[2]), Math.max(bb[3], b[3])] : b.slice(); }
      if (bb) { const pad = Math.max(bb[2] - bb[0], bb[3] - bb[1]) * 0.15 || 1; H.renderer?.zoomBox?.([bb[0] - pad, bb[1] - pad, bb[2] + pad, bb[3] + pad]); }
      setInfo(t('{n} nesne çizimde seçildi', { n: ids.length }));
    };

    const doApply = () => {
      if (!model?.dirty) {
        if (layer?.dirty) { saveFormulas(source, layer, null, H); setInfo(t('Formüller projeye kaydedildi')); updateApply(); }
        return;
      }
      const D = docOf(source, H), top = D.undoStack.at(-1), r = applyChanges(source, model, H), step = D.undoStack.at(-1);
      if (!r.ok) { setInfo(r.message, true); grid?.setStatus(r.message, true); return; }
      if (layer) saveFormulas(source, layer, step === top ? null : step, H);
      H.toast(r.message);
      H.renderer?.request?.();
      load();
      grid?.setStatus(r.message);
    };
    const doImport = () => guard(async () => {
      const file = await pickFile('.xlsx,.txt,.tsv,.csv', TABLE_FILTERS);
      if (!file) return;
      const res = importDiff(file, { kind, params: null, profileId: profileId || null }, H);
      if (res.diff.missingMatch) { setInfo(res.diff.errors[0].message, true); return; }
      const same = res.source.key === source?.key; // aynı kaynak: önceki bekleyen değişiklikler dosyadakilerle birleşir
      if (!same && !mayDrop('import:' + file.name)) return;
      if (res.source.kind !== kind || JSON.stringify(res.source.params) !== JSON.stringify(source?.params)) {
        kind = res.source.kind; params = { ...(res.source.params || {}) }; delete params.uids; onlySel = false; selCb.checked = false;
        kindSel.value = kind; fillParams();
      }
      if (same) reloadKeep(res.diff.edits); else load(res.diff.edits);
      setInfo(t('{file} ({sheet}): {summary}{err}. İnceleyip "Uygula" ile tek adımda yazın.', { file: file.name, sheet: res.sheetName, summary: diffSummary(res.diff), err: res.diff.errors.length ? t(' — ilk hata: satır {row}: {msg}', { row: res.diff.errors[0].row, msg: res.diff.errors[0].message }) : '' }), !!res.diff.errors.length);
    }, t('İçe aktarma'));
    const doExport = (fmt) => guard(() => saveTable(H, source, profileFor(source, profileId), fmt, (row, col) => model.rowValue(row.next && !col.calc && !col.derived ? { ...row, c: row.next } : row, col), layer), t('Dışa aktarma'));
    const saveProfile = () => {
      const name = profName.value.trim();
      if (!name) { setInfo(t('Profil adı girin'), true); return; }
      const id = name.toLocaleLowerCase('tr-TR').replace(/[^a-z0-9çğıöşü]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'profil';
      const visible = null; // tüm sütunlar (sütun seçimi: profil dosyası / ileride)
      try {
        const p = normalizeProfile({ id, name, source: kind, params: { ...params }, columns: visible, sheet: name.slice(0, 31) });
        st.profiles[id] = p; profileId = id; H.saveProject?.(); fillProfiles();
        setInfo(t('Profil kaydedildi: {name} (projede)', { name }));
      } catch (err) { setInfo(err.message, true); }
    };
    const profName = h('input', { placeholder: t('Profil adı'), style: 'width:140px' });

    // hesap sütunları (salt okunur, satır başına aynı formül; projede kaynak anahtarıyla saklanır)
    const calcSel = h('select', { style: 'min-width:150px;max-width:220px', title: t('Hesap sütunu') });
    const calcName = h('input', { placeholder: t('Sütun adı'), style: 'width:110px' });
    const calcFx = h('input', { placeholder: showFx('=[Ib]*1,25'), style: 'width:260px', spellcheck: 'false', title: t('Satır formülü: [alan] aynı satır, A2 göreli (her satırda kayar), $A$2 mutlak') });
    const calcUnit = h('input', { placeholder: tc('ölçü birimi', 'birim'), style: 'width:56px' });
    const reloadKeep = (extra = []) => {
      const fx = layer ? allFormulas(source, layer) : null;
      const p = model?.changes().flatMap((c) => Object.entries(c.fields).filter(([colKey]) => !fx?.[c.key]?.[colKey]).map(([colKey, v]) => ({ key: c.key, colKey, value: v.to }))) || [];
      const wasDirty = !!layer?.dirty;
      load([...p, ...extra], fx);
      if (wasDirty && layer) { layer.dirty = true; updateApply(); }
    };
    const fillCalc = () => {
      const defs = source ? calcDefs(source, st) : [];
      calcSel.replaceChildren(opt(h, '', t('(yeni hesap sütunu)'), true), ...defs.map((d) => opt(h, d.key, `${d.label} ${showFx(d.formula)}`, false)));
      calcName.value = ''; calcFx.value = ''; calcUnit.value = '';
    };
    calcSel.onchange = () => {
      const d = source && calcDefs(source, st).find((x) => x.key === calcSel.value);
      calcName.value = d?.label || ''; calcFx.value = showFx(d?.formula || ''); calcUnit.value = d?.unit || '';
    };
    const saveCalc = () => {
      if (!source) return;
      const r = setCalcColumn(source, { key: calcSel.value || null, label: calcName.value, formula: calcFx.value, unit: calcUnit.value }, H);
      if (!r.ok) { setInfo(r.error, true); return; }
      reloadKeep();
      setInfo(t('Hesap sütunu kaydedildi: {label} {formula}', { label: r.def.label, formula: showFx(r.def.formula) }));
    };
    const delCalc = () => {
      if (!source || !calcSel.value) return;
      if (removeCalcColumn(source, calcSel.value, H)) { reloadKeep(); setInfo(t('Hesap sütunu silindi')); }
    };
    const calcRow = h('div', { class: 'row', style: 'gap:6px;align-items:center;flex-wrap:wrap;margin-top:4px' },
      h('span', { class: 'muted', title: t('Formüllü salt okunur sütun (XLSX\'e formül olarak yazılır)') }, t('ƒx Hesap sütunu')), calcSel, calcName, calcFx, calcUnit,
      h('button', { class: 'btn small', type: 'button', onclick: saveCalc }, t('Kaydet')),
      h('button', { class: 'btn small', type: 'button', onclick: delCalc }, t('Sil')));

    /** Bekleyen değişiklik kaynakla birlikte gidecekse ilk seferde uyarır, kutuyu geri alır; aynı seçim yinelenince geçer (yüklemede hesaplanan formül sonuçları sayılmaz) */
    function mayDrop(what, revert = () => {}) {
      if (!(model?.dirty && model.canUndo) && !layer?.dirty) return true;
      const key = `${what}|${model.editCount}`;
      if (armedDrop === key) return true;
      armedDrop = key; revert();
      setInfo(model.dirty ? t('{n} bekleyen değişiklik uygulanmadı — atmak için aynı seçimi yineleyin (ya da Uygula).', { n: model.editCount }) : t('Formül değişiklikleri uygulanmadı — atmak için aynı seçimi yineleyin (ya da Uygula).'), true);
      return false;
    }
    kindSel.onchange = () => { if (!mayDrop('kind:' + kindSel.value, () => { kindSel.value = kind; })) return; kind = kindSel.value; params = {}; profileId = null; fillParams(); readParam(); load(); };
    paramSel.onchange = () => { if (!mayDrop('param:' + paramSel.value, () => { paramSel.value = paramWas; })) return; readParam(); load(); };
    profSel.onchange = () => {
      const id = profSel.value || null, p = id && allProfiles().get(id);
      if (p && JSON.stringify(p.params || {}) !== JSON.stringify(params) && !mayDrop('prof:' + id, () => { profSel.value = profileId || ''; })) return;
      profileId = id;
      if (p && JSON.stringify(p.params || {}) !== JSON.stringify(params)) { params = { ...(p.params || {}) }; fillParams(); load(); }
    };
    selCb.onchange = () => {
      if (selCb.checked && model && source) { // gizlenecek satırlardaki düzenlemeler sorulmadan atılmaz
        const left = new Set(buildSource(kind, { ...params, uids: selUids }, H).rows.map((r) => String(r.key)));
        const gone = [...model.edits.keys(), ...(layer?.dirty ? Object.keys(layer.serialize()) : [])].some((k) => !left.has(String(k)));
        if (gone && !mayDrop('sel', () => { selCb.checked = false; })) return;
      }
      onlySel = selCb.checked; reloadKeep();
    };
    editedCb.onchange = () => { grid?.whenClosed('_edited', () => model.setOnlyEdited(editedCb.checked)); };
    let qt = 0;
    quick.oninput = () => { clearTimeout(qt); qt = setTimeout(() => grid?.whenClosed('_quick', () => model.setQuickFilter(quick.value)), 150); };
    quick.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); grid?.focus(); } });
    applyBtn.onclick = doApply;
    enterRuns(saveCalc, calcName, calcFx, calcUnit); enterRuns(saveProfile, profName);

    const btn = (label, title, fn, cls = 'btn small') => h('button', { class: cls, type: 'button', title, onclick: () => { fn(); if (grid) grid.request?.(); } }, label);
    const tryClose = () => {
      if ((model?.dirty || layer?.dirty) && Date.now() - armedClose > 4000) { armedClose = Date.now(); setInfo(model.dirty ? t('{n} bekleyen değişiklik uygulanmadı — atmak için yeniden Kapat\'a basın (ya da Uygula).', { n: model.editCount }) : t('Formül değişiklikleri uygulanmadı — atmak için yeniden Kapat\'a basın (ya da Uygula).'), true); return; }
      resolve(null); close();
    };
    const onCancel = (e) => { if ((model?.dirty || layer?.dirty) && Date.now() - armedClose > 4000) { e.preventDefault(); tryClose(); } };
    dlg?.addEventListener('cancel', onCancel);
    cleanup = () => { dlg?.removeEventListener('cancel', onCancel); grid?.destroy(); };

    f.append(
      h('h2', { style: 'margin-bottom:4px' }, t('Veri tablosu (VERITABLO)')),
      h('div', { class: 'row', style: 'gap:8px;align-items:center;flex-wrap:wrap' },
        h('span', { class: 'muted' }, t('Kaynak')), kindSel, paramSel,
        h('label', { class: 'chk', title: selUids.length ? t('{n} seçili nesne', { n: selUids.length }) : t('Çizimde seçim yok') }, selCb, t('Yalnız seçili')),
        quick, h('label', { class: 'chk' }, editedCb, t('Yalnız değişenler')),
        h('span', { style: 'flex:1' }),
        btn('↶', t('Geri al (Ctrl+Z) — bekleyen düzenlemeler'), () => model?.undo()),
        btn('↷', t('Yinele (Ctrl+Y)'), () => model?.redo()),
        btn(t('Aşağı doldur'), t('Seçimin ilk satırını alttakilere kopyalar (Ctrl+D)'), () => model?.fillDown()),
        btn(t('Özgün değer'), t('Seçili hücrelerin bekleyen değişikliğini geri çevirir'), () => model?.revertSelection()),
        btn(t('Çizimde göster'), t('Seçili satırların nesnelerini seçer ve yakınlaştırır'), () => showInDrawing(model?.selectedRows() || [])),
        btn(t('Yenile'), t('Veriyi belgeden yeniden okur (bekleyen değişiklikler ve formüller korunur)'), () => reloadKeep())),
      gridHost, info, calcRow,
      h('div', { class: 'row', style: 'gap:6px;align-items:center;flex-wrap:wrap;margin-top:6px' },
        h('span', { class: 'muted' }, t('Profil')), profSel,
        btn(t('XLSX dışa'), t('Profil sayfası + _VoltCAD üst veri sayfası'), () => doExport('xlsx')),
        btn(t('TXT dışa'), t('Sekmeli metin (ATTOUT biçimi)'), () => doExport('txt')),
        btn(t('CSV dışa'), t('CSV (Excel Türkçe: ; ve ondalık virgül)'), () => doExport('csv')),
        btn(t('İçe aktar…'), t('XLSX / TXT / CSV: değişen hücreler bekleyen düzenleme olarak yüklenir'), doImport),
        profName, btn(t('Profil kaydet'), t('Geçerli kaynak ve parametrelerle proje profili'), saveProfile)),
      h('p', { class: 'muted', style: 'margin:4px 0 0;font-size:11px' },
        t('Klavye: oklar, Shift (genişlet), Ctrl (kenara), Enter/F2 düzenle, yazmaya başla, Del temizle, Ctrl+C/X/V (Excel ile), Ctrl+D aşağı doldur, Ctrl+Z/Y. Başlık: sırala (Shift: ikincil), kenar: genişlik. Filtre: metin, =tam, !içermez, >5, <=3, a*b, (boş). Formül: "=" ile başlayın (=[Ib]*1,25 ; =TOPLA(G2:G20) ; =EĞER([P]>3;"T";"M")); \'= düz metindir. "Uygula" tüm değişiklikleri tek geri alma adımıyla yazar.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { if (model?.dirty || layer?.dirty) { model.discard(); load(); setInfo(t('Bekleyen değişiklikler ve kaydedilmemiş formüller atıldı')); } } }, t('Değişiklikleri at')),
        applyBtn,
        h('button', { class: 'btn', type: 'button', onclick: tryClose }, t('Kapat'))));
    fillParams();
    if (!paramSel.value && paramSel.options.length) paramSel.selectedIndex = 0;
    readParam();
    load(o.pending || null);
    if (o.note) setInfo(o.note);
  }).finally(() => { cleanup(); H.saveProject?.(); if (dlg?.style) dlg.style.width = prevW; });
}

// ---------------- ATTOUT / ATTIN ----------------
async function attOut(H = getHost()) {
  const uids = selectedUids(H);
  const source = buildSource('attributes', { block: '*', uids: uids.length ? uids : null }, H);
  if (!source.rows.length) throw new Error(t('Öznitelikli blok bulunamadı'));
  const profile = profileFor(source, 'oznitelik');
  return H.openDlg((f, resolve, close) => {
    const go = (fmt) => guard(async () => { await saveTable(H, source, profile, fmt); resolve(true); close(); }, 'ATTOUT');
    f.append(h2(H, t('Öznitelikleri dışa aktar (ATTOUT)')),
      H.h('p', { class: 'muted' }, t('{n} blok{sel}, {count} etiket: {tags}. Eksik öznitelik "<>" yazılır. HANDLE / UID sütunlarını değiştirmeyin; ATTIN (OZNICE) ile geri alın.', { n: source.rows.length, sel: uids.length ? t(' (seçimden)') : '', count: source.tags.length, tags: source.tags.slice(0, 12).join(', ') + (source.tags.length > 12 ? '…' : '') })),
      H.h('div', { class: 'actions' },
        H.h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        H.h('button', { class: 'btn', type: 'button', onclick: () => go('txt') }, t('Sekmeli metin (.txt)')),
        H.h('button', { class: 'btn primary', type: 'button', onclick: () => go('xlsx') }, 'Excel (.xlsx)')));
  });
}
const h2 = (H, tv) => H.h('h2', {}, tv);

async function attIn(H = getHost()) {
  const file = await pickFile('.xlsx,.txt,.tsv,.csv', TABLE_FILTERS);
  if (!file) return null;
  const res = importDiff(file, { kind: 'attributes', params: { block: '*' } }, H);
  const d = res.diff;
  if (d.missingMatch) throw new Error(d.errors[0].message);
  return H.openDlg((f, resolve, close) => {
    const { h } = H;
    const errs = d.errors.slice(0, 8).map((e) => h('li', {}, t('Satır {row}: {msg}', { row: e.row, msg: e.message })));
    const apply = () => guard(() => {
      const model = new GridModel({ columns: res.source.columns, rows: res.source.rows });
      model.applyBatch(d.edits.map((x) => ({ key: x.key, colKey: x.colKey, value: x.value })));
      const r = applyChanges(res.source, model, H);
      if (!r.ok) throw new Error(r.message);
      H.toast(r.message); H.renderer?.request?.(); resolve(true); close();
    }, 'ATTIN');
    const review = () => { resolve(true); close(); setTimeout(() => openDataGrid({ kind: res.source.kind, params: { ...res.source.params, uids: undefined }, onlySel: false, pending: d.edits, note: `${file.name}: ${diffSummary(d)}` }), 0); };
    f.append(h2(H, t('Öznitelikleri içe aktar (ATTIN) — {file}', { file: file.name })),
      h('p', {}, diffSummary(d)),
      d.unknownKeys.length ? h('p', { class: 'muted' }, t('Belgede bulunmayan satırlar: {list}', { list: d.unknownKeys.slice(0, 6).map((x) => `${x.row} (${x.key})`).join(', ') + (d.unknownKeys.length > 6 ? '…' : '') })) : '',
      errs.length ? h('ul', { class: 'err', style: 'font-size:12px' }, ...errs) : '',
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn', type: 'button', onclick: review, disabled: d.edits.length ? undefined : true }, t('Izgarada incele')),
        h('button', { class: 'btn primary', type: 'button', onclick: apply, disabled: d.edits.length ? undefined : true }, t('Uygula ({n} hücre, tek adım)', { n: d.edits.length }))));
  });
}

// ---------------- komutlar ----------------
registerCommand(['DATAGRID', 'VERITABLO', 'VTABLO', 'DATAEXTRACTION', 'EATTEXT'], 'dataGrid'); // AutoCAD adları: nesne / öznitelik verisi → XLSX, CSV
registerAction('dataGrid', () => guard(() => openDataGrid(), 'VERITABLO'));
registerCommand(['ATTOUT', 'OZNDISA'], 'dataAttOut');
registerAction('dataAttOut', () => guard(() => attOut(), 'ATTOUT'));
registerCommand(['ATTIN', 'OZNICE'], 'dataAttIn');
registerAction('dataAttIn', () => guard(() => attIn(), 'ATTIN'));
registerMenuItem({ label: t('Veri tablosu (nesneler, öznitelikler, devreler, katalog) — VERITABLO'), kbd: 'VERITABLO', run: () => getHost().editor.run('dataGrid') });
registerMenuItem({ label: t('Öznitelikleri içe aktar (XLSX/TXT) — OZNICE'), kbd: 'OZNICE', run: () => getHost().editor.run('dataAttIn') });
registerExportItem({ label: t('Blok öznitelikleri (XLSX / TXT) — OZNDISA'), kbd: 'OZNDISA', run: () => getHost().editor.run('dataAttOut') });
