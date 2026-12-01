// VERITABLO: çizim verisinin tek sanal kaydırmalı ızgarada görüntülenmesi / düzenlenmesi + XLSX/TSV/CSV profilleri.
// Mantık: src/ui/grid.js (ızgara), src/datagrid.js (kaynaklar ve uygulama), src/xlsprofile.js (profiller, gidiş-dönüş)
// Belge: docs/features/datagrid.md
//   DATAGRID (VERITABLO, VTABLO)   veri tablosu penceresi: nesneler (türe göre), blok öznitelikleri, pano devreleri,
//                                  katalog kayıtları, rapor sorgusu sonuçları; değişiklikler TEK geri alma adımıyla uygulanır
//   ATTOUT (OZNDISA)               blok özniteliklerini sekmeli metin / XLSX olarak dışa aktarır (seçim varsa yalnız seçim)
//   ATTIN (OZNICE)                 düzenlenmiş tabloyu içe aktarır: önizleme → uygula (tek adım) ya da ızgarada incele
// Kalıcılık: proje eklenti verisi extData('datagrid') (.vcad): son kaynak, sütun genişlikleri ve sıralama, proje profilleri.
import { registerCommand, registerAction, registerMenuItem, registerExportItem, extData, getHost, getApi, registry } from '../ext-api.js';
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

const KEY = 'datagrid';
const KIND_LABEL = { ...SOURCE_KINDS, report: 'Rapor sorgusu' };

/** Proje durumu: {last: {kind, params}, layout: {kaynak anahtarı: {widths, sort}}, profiles: {id: profil}} */
export function state() {
  const st = extData(KEY, { last: { kind: 'attributes', params: {} }, layout: {}, profiles: {} });
  if (!st.last || !KIND_LABEL[st.last.kind]) st.last = { kind: 'attributes', params: {} };
  if (!st.layout || typeof st.layout !== 'object') st.layout = {};
  if (!st.profiles || typeof st.profiles !== 'object') st.profiles = {};
  return st;
}
/** Yerleşik + proje profilleri (aynı kimlikte proje profili kazanır) */
export function allProfiles() {
  const out = new Map(BUILTIN_PROFILES.map((p) => [p.id, p]));
  for (const [id, o] of Object.entries(state().profiles)) { try { out.set(id, { ...normalizeProfile({ ...o, id }), project: true }); } catch { /* geçersiz profil yok sayılır */ } }
  return out;
}

const guard = (fn, name) => Promise.resolve().then(fn).catch((err) => { console.error(err); getHost()?.toast?.(`${name}: ${err.message}`, true); return null; });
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
      if (!form) throw new Error('Rapor şablonu yok');
      return { ...reportSource(buildReport(form, reportContext(H), { sources: registry.reportSources || {} })), params: { form: form.id } };
    }
    default: throw new Error(`Bilinmeyen kaynak: ${kind}`);
  }
}

/**
 * Izgaradaki bekleyen değişiklikleri belgeye / projeye uygular (TEK geri alma adımı).
 * @returns {{ok: boolean, message: string, errors: {key, message}[]}}
 */
export function applyChanges(source, model, H = getHost()) {
  const changes = model.changes();
  if (!changes.length) return { ok: true, message: 'Uygulanacak değişiklik yok', errors: [] };
  const label = `VERITABLO: ${source.label}`;
  if (source.kind === 'entities' || source.kind === 'attributes') {
    const { ops, errors } = entityOps(source, changes);
    if (errors.length) return { ok: false, message: `${errors.length} satır uygulanamadı: ${errors[0].message}`, errors };
    const r = getApi().applyOps(ops, { label, cmd: 'VERITABLO' });
    if (!r.ok) return { ok: false, message: r.errors.map((e) => e.message).slice(0, 3).join('; '), errors: r.errors.map((e) => ({ key: ops[e.index]?.uid, message: e.message })) };
    return { ok: true, message: `Uygulandı (${describe(r.summary)}) — Geri Al (Ctrl+Z) tek adımda döndürür`, errors: [] };
  }
  if (source.kind === 'circuits') {
    const project = H.project?.();
    const { patches, errors } = circuitPlan(project, changes);
    if (errors.length) return { ok: false, message: errors[0].message, errors };
    const save = () => { try { H.saveProject?.(); } catch { /* yok say */ } };
    applyCircuitPatches(project, patches, 'after');
    save();
    H.modelDoc.commit(label, [], { undo: () => { applyCircuitPatches(project, patches, 'before'); save(); }, redo: () => { applyCircuitPatches(project, patches, 'after'); save(); } });
    return { ok: true, message: `${patches.length} devre güncellendi — Geri Al tek adımda döndürür`, errors: [] };
  }
  if (source.kind === 'catalog') {
    const { records, errors } = catalogPlan(source, changes);
    if (errors.length) return { ok: false, message: errors[0].message, errors };
    const put = (side) => { for (const r of side === 'after' ? records : [...records].reverse()) CAT.store.put(r.layer, side === 'after' ? r.after : r.before, { normalize: false }); };
    put('after');
    H.modelDoc.commit(label, [], { undo: () => put('before'), redo: () => put('after') });
    return { ok: true, message: `${records.length} katalog kaydı güncellendi`, errors: [] };
  }
  return { ok: false, message: 'Bu kaynak salt okunurdur', errors: [] };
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
const TABLE_FILTERS = [{ name: 'Tablo (XLSX, sekmeli metin, CSV)', extensions: ['xlsx', 'txt', 'tsv', 'csv'] }];
/** Kaynağın profili: seçili profil kaynağa uyuyorsa o, yoksa yerleşik / anlık profil */
function profileFor(source, profileId = null) {
  const all = allProfiles();
  const p = profileId && all.get(profileId);
  if (p && p.source === source.kind) return { ...p, params: source.params || p.params };
  const b = BUILTIN_PROFILES.find((x) => x.source === source.kind && (source.kind !== 'entities' || x.params.type === source.params?.type));
  return normalizeProfile({ ...(b || {}), id: b?.id || source.kind, name: b?.name || source.label, source: source.kind, params: source.params || {}, sheet: b?.sheet || KIND_LABEL[source.kind] });
}
async function saveTable(H, source, profile, fmt, value = null) {
  const base = `${baseName(H)}_${profile.id}`;
  if (fmt === 'xlsx') {
    const bytes = exportWorkbook(source, profile, { value });
    await H.saveBlob(`${base}.xlsx`, new Blob([bytes], { type: XLSX_MIME }), XLSX_MIME, [{ name: 'Excel çalışma kitabı', extensions: ['xlsx'] }]);
  } else if (fmt === 'csv') {
    await H.saveBlob(`${base}.csv`, exportCsv(source, profile, { value }), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
  } else {
    await H.saveBlob(`${base}.txt`, '﻿' + exportTsv(source, profile, { value }), 'text/plain', [{ name: 'Sekmeli metin (ATTOUT)', extensions: ['txt'] }]);
  }
  H.toast(`${source.rows.length} satır dışa aktarıldı (${fmt.toUpperCase()}, profil: ${profile.name})`);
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
  if (!source.editable) throw new Error(`${source.label}: salt okunur kaynak içe aktarılamaz`);
  profile = profile || profileFor(source);
  const sheet = pickSheet(wb.sheets, profile);
  if (!sheet) throw new Error('Tabloda veri sayfası yok');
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
  let source = null, model = null, grid = null;
  let armedClose = 0;
  let cleanup = () => {};
  return H.openDlg((f, resolve, close) => {
    const gridHost = h('div', { style: 'margin-top:6px' });
    const info = h('div', { class: 'muted', style: 'min-height:1.2em;font-size:12px' });
    const kindSel = h('select', { style: 'min-width:150px', title: 'Veri kaynağı' });
    const paramSel = h('select', { style: 'min-width:150px;max-width:260px', title: 'Tür / blok / pano / şablon' });
    const profSel = h('select', { style: 'min-width:160px;max-width:240px', title: 'XLSX/TSV profili (dışa/içe aktarma)' });
    const quick = h('input', { type: 'search', placeholder: 'Ara (tüm sütunlar)…', style: 'width:180px' });
    const selCb = h('input', { type: 'checkbox', checked: onlySel || undefined, disabled: selUids.length ? undefined : true });
    const editedCb = h('input', { type: 'checkbox' });
    const applyBtn = h('button', { class: 'btn primary', type: 'button' }, 'Uygula');
    const setInfo = (t, err = false) => { info.textContent = t || ''; info.style.color = err ? '#e5484d' : ''; };

    for (const [k, v] of Object.entries(KIND_LABEL)) kindSel.append(opt(h, k, v, k === kind));
    const fillParams = () => {
      paramSel.replaceChildren();
      const add = (v, l, s) => paramSel.append(opt(h, v, l, s));
      if (kind === 'entities') { add('*', 'Tüm türler', !params.type || params.type === '*'); for (const t of entityTypes(H.doc)) add(t.type, `${t.label} (${t.count})`, params.type === t.type); }
      else if (kind === 'attributes') { add('*', 'Tüm bloklar', !params.block || params.block === '*'); for (const b of attributeBlocks(H.doc)) add(b.name, `${b.name} (${b.count})`, params.block === b.name); }
      else if (kind === 'circuits') { add('', 'Tüm panolar', !params.panels); for (const pn of H.project?.()?.list || []) add(pn.name, pn.name, params.panels?.[0] === pn.name); }
      else if (kind === 'catalog') { add('', 'Tüm türler', !params.kind); for (const [k, l] of Object.entries(CAT_KINDS)) add(k, l, params.kind === k); }
      else if (kind === 'report') { for (const fm of allForms().values()) if (fm.id !== 'icindekiler') add(fm.id, fm.name, params.form === fm.id); }
      if (selCb.parentElement) selCb.parentElement.style.display = kind === 'entities' || kind === 'attributes' ? '' : 'none';
    };
    const fillProfiles = () => {
      profSel.replaceChildren(opt(h, '', '(otomatik profil)', !profileId));
      for (const p of allProfiles().values()) if (p.source === kind) profSel.append(opt(h, p.id, `${p.name}${p.project ? ' (proje)' : ''}`, p.id === profileId));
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
      applyBtn.textContent = n ? `Uygula (${n})` : 'Uygula';
      applyBtn.disabled = !n || !source?.editable;
    };

    /** Kaynağı (yeniden) kurar; sıralama / süzgeç / genişlikler korunur */
    const load = (pending = null) => {
      const keep = model ? { sort: model.sort, filters: model.filters, quick: model.quick } : null;
      const p = { ...params };
      if (onlySel && (kind === 'entities' || kind === 'attributes')) p.uids = selUids;
      try { source = buildSource(kind, p, H); } catch (err) { setInfo(err.message, true); return; }
      params = { ...(source.params || params) }; delete params.uids;
      const lay = st.layout[source.key] || {};
      for (const c of source.columns) if (lay.widths?.[c.key]) c.width = lay.widths[c.key];
      grid?.destroy();
      model = new GridModel({ columns: source.columns, rows: source.rows, onChange: (w) => { if (w === 'edit') updateApply(); } });
      if (keep && keep.sort.every((s) => model.colIndex(s.key) >= 0)) { model.filters = Object.fromEntries(Object.entries(keep.filters).filter(([k]) => model.colIndex(k) >= 0)); model.quick = keep.quick; model.setSort(keep.sort); }
      else if (lay.sort) model.setSort(lay.sort);
      if (editedCb.checked) model.setOnlyEdited(true);
      grid = createGrid(gridHost, model, {
        height: '62vh',
        onLayout: (w) => { const L = (st.layout[source.key] = st.layout[source.key] || {}); if (w) L.widths = w; L.sort = model.sort; H.saveProject?.(); },
        onActivate: (row) => { if (row?.id != null) showInDrawing([row]); },
      });
      if (pending?.length) {
        const r = model.applyBatch(pending.map((x) => ({ key: x.key, colKey: x.colKey, value: x.value })), 'İçe aktarma');
        grid.setStatus(`İçe aktarma: ${r.applied} hücre bekleyen değişiklik olarak yüklendi${r.errors.length ? `, ${r.errors.length} hata` : ''}`, !!r.errors.length);
      }
      st.last = { kind, params: { ...params } };
      setInfo(`${source.label} · ${source.rows.length.toLocaleString('tr-TR')} satır${source.editable ? '' : ' · salt okunur'}${onlySel && p.uids ? ' · yalnız seçili nesneler' : ''}${source.note ? ` · ${source.note}` : ''}`);
      updateApply(); fillProfiles();
      grid.focus();
    };

    const showInDrawing = (rows) => {
      if (!(source?.kind === 'entities' || source?.kind === 'attributes')) return;
      const ids = rows.map((r) => r?.id).filter((id) => id != null && H.doc.items.has(id));
      if (!ids.length) { setInfo('Çizimde gösterilecek nesne yok', true); return; }
      H.editor.sel.clear(); for (const id of ids) H.editor.sel.add(id);
      H.editor.selectionChanged?.();
      let bb = null;
      for (const id of ids) { const b = H.doc.items.get(id)?.bbox; if (!b) continue; bb = bb ? [Math.min(bb[0], b[0]), Math.min(bb[1], b[1]), Math.max(bb[2], b[2]), Math.max(bb[3], b[3])] : b.slice(); }
      if (bb) { const pad = Math.max(bb[2] - bb[0], bb[3] - bb[1]) * 0.15 || 1; H.renderer?.zoomBox?.([bb[0] - pad, bb[1] - pad, bb[2] + pad, bb[3] + pad]); }
      setInfo(`${ids.length} nesne çizimde seçildi`);
    };

    const doApply = () => {
      if (!model?.dirty) return;
      const r = applyChanges(source, model, H);
      if (!r.ok) { setInfo(r.message, true); grid?.setStatus(r.message, true); return; }
      H.toast(r.message);
      H.renderer?.request?.();
      load();
      grid?.setStatus(r.message);
    };
    const doImport = () => guard(async () => {
      const file = await pickFile('.xlsx,.txt,.tsv,.csv', TABLE_FILTERS);
      if (!file) return;
      const res = importDiff(file, { kind, params: null, profileId: profileId || null }, H);
      if (res.source.kind !== kind || JSON.stringify(res.source.params) !== JSON.stringify(source?.params)) {
        kind = res.source.kind; params = { ...(res.source.params || {}) }; delete params.uids; onlySel = false; selCb.checked = false;
        kindSel.value = kind; fillParams();
      }
      if (res.diff.missingMatch) { setInfo(res.diff.errors[0].message, true); return; }
      load(res.diff.edits);
      setInfo(`${file.name} (${res.sheetName}): ${diffSummary(res.diff)}${res.diff.errors.length ? ` — ilk hata: satır ${res.diff.errors[0].row}: ${res.diff.errors[0].message}` : ''}. İnceleyip "Uygula" ile tek adımda yazın.`, !!res.diff.errors.length);
    }, 'İçe aktarma');
    const doExport = (fmt) => guard(() => saveTable(H, source, profileFor(source, profileId), fmt, (row, col) => model.rowValue(row, col)), 'Dışa aktarma');
    const saveProfile = () => {
      const name = profName.value.trim();
      if (!name) { setInfo('Profil adı girin', true); return; }
      const id = name.toLocaleLowerCase('tr-TR').replace(/[^a-z0-9çğıöşü]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'profil';
      const visible = null; // tüm sütunlar (sütun seçimi: profil dosyası / ileride)
      try {
        const p = normalizeProfile({ id, name, source: kind, params: { ...params }, columns: visible, sheet: name.slice(0, 31) });
        st.profiles[id] = p; profileId = id; H.saveProject?.(); fillProfiles();
        setInfo(`Profil kaydedildi: ${name} (projede)`);
      } catch (err) { setInfo(err.message, true); }
    };
    const profName = h('input', { placeholder: 'Profil adı', style: 'width:140px' });

    kindSel.onchange = () => { kind = kindSel.value; params = {}; profileId = null; fillParams(); readParam(); load(); };
    paramSel.onchange = () => { readParam(); load(); };
    profSel.onchange = () => {
      profileId = profSel.value || null;
      const p = profileId && allProfiles().get(profileId);
      if (p && JSON.stringify(p.params || {}) !== JSON.stringify(params)) { params = { ...(p.params || {}) }; fillParams(); load(); }
    };
    selCb.onchange = () => { onlySel = selCb.checked; load(); };
    editedCb.onchange = () => { model?.setOnlyEdited(editedCb.checked); };
    let qt = 0;
    quick.oninput = () => { clearTimeout(qt); qt = setTimeout(() => model?.setQuickFilter(quick.value), 150); };
    quick.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); grid?.focus(); } });
    applyBtn.onclick = doApply;

    const btn = (label, title, fn, cls = 'btn small') => h('button', { class: cls, type: 'button', title, onclick: () => { fn(); if (grid) grid.request?.(); } }, label);
    const tryClose = () => {
      if (model?.dirty && Date.now() - armedClose > 4000) { armedClose = Date.now(); setInfo(`${model.editCount} bekleyen değişiklik uygulanmadı — atmak için yeniden Kapat'a basın (ya da Uygula).`, true); return; }
      resolve(null); close();
    };
    const onCancel = (e) => { if (model?.dirty && Date.now() - armedClose > 4000) { e.preventDefault(); tryClose(); } };
    dlg?.addEventListener('cancel', onCancel);
    cleanup = () => { dlg?.removeEventListener('cancel', onCancel); grid?.destroy(); };

    f.append(
      h('h2', { style: 'margin-bottom:4px' }, 'Veri tablosu (VERITABLO)'),
      h('div', { class: 'row', style: 'gap:8px;align-items:center;flex-wrap:wrap' },
        h('span', { class: 'muted' }, 'Kaynak'), kindSel, paramSel,
        h('label', { class: 'chk', title: selUids.length ? `${selUids.length} seçili nesne` : 'Çizimde seçim yok' }, selCb, 'Yalnız seçili'),
        quick, h('label', { class: 'chk' }, editedCb, 'Yalnız değişenler'),
        h('span', { style: 'flex:1' }),
        btn('↶', 'Geri al (Ctrl+Z) — bekleyen düzenlemeler', () => model?.undo()),
        btn('↷', 'Yinele (Ctrl+Y)', () => model?.redo()),
        btn('Aşağı doldur', 'Seçimin ilk satırını alttakilere kopyalar (Ctrl+D)', () => model?.fillDown()),
        btn('Özgün değer', 'Seçili hücrelerin bekleyen değişikliğini geri çevirir', () => model?.revertSelection()),
        btn('Çizimde göster', 'Seçili satırların nesnelerini seçer ve yakınlaştırır', () => showInDrawing(model?.selectedRows() || [])),
        btn('Yenile', 'Veriyi belgeden yeniden okur (bekleyen değişiklikler korunur)', () => { const p = model?.changes().flatMap((c) => Object.entries(c.fields).map(([colKey, v]) => ({ key: c.key, colKey, value: v.to }))) || []; load(p); })),
      gridHost, info,
      h('div', { class: 'row', style: 'gap:6px;align-items:center;flex-wrap:wrap;margin-top:6px' },
        h('span', { class: 'muted' }, 'Profil'), profSel,
        btn('XLSX dışa', 'Profil sayfası + _VoltCAD üst veri sayfası', () => doExport('xlsx')),
        btn('TXT dışa', 'Sekmeli metin (ATTOUT biçimi)', () => doExport('txt')),
        btn('CSV dışa', 'CSV (Excel Türkçe: ; ve ondalık virgül)', () => doExport('csv')),
        btn('İçe aktar…', 'XLSX / TXT / CSV: değişen hücreler bekleyen düzenleme olarak yüklenir', doImport),
        profName, btn('Profil kaydet', 'Geçerli kaynak ve parametrelerle proje profili', saveProfile)),
      h('p', { class: 'muted', style: 'margin:4px 0 0;font-size:11px' },
        'Klavye: oklar, Shift (genişlet), Ctrl (kenara), Enter/F2 düzenle, yazmaya başla, Del temizle, Ctrl+C/X/V (Excel ile), Ctrl+D aşağı doldur, Ctrl+Z/Y. Başlık: sırala (Shift: ikincil), kenar: genişlik. Süzgeç: metin, =tam, !içermez, >5, <=3, a*b, (boş). "Uygula" tüm değişiklikleri tek geri alma adımıyla yazar.'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { if (model?.dirty) { model.discard(); setInfo('Bekleyen değişiklikler atıldı'); } } }, 'Değişiklikleri at'),
        applyBtn,
        h('button', { class: 'btn', type: 'button', onclick: tryClose }, 'Kapat')));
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
  if (!source.rows.length) throw new Error('Öznitelikli blok bulunamadı');
  const profile = profileFor(source, 'oznitelik');
  return H.openDlg((f, resolve, close) => {
    const go = (fmt) => guard(async () => { await saveTable(H, source, profile, fmt); resolve(true); close(); }, 'ATTOUT');
    f.append(h2(H, 'Öznitelikleri dışa aktar (ATTOUT)'),
      H.h('p', { class: 'muted' }, `${source.rows.length} blok${uids.length ? ' (seçimden)' : ''}, ${source.tags.length} etiket: ${source.tags.slice(0, 12).join(', ')}${source.tags.length > 12 ? '…' : ''}. Eksik öznitelik "<>" yazılır. HANDLE / UID sütunlarını değiştirmeyin; ATTIN (OZNICE) ile geri alın.`),
      H.h('div', { class: 'actions' },
        H.h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'),
        H.h('button', { class: 'btn', type: 'button', onclick: () => go('txt') }, 'Sekmeli metin (.txt)'),
        H.h('button', { class: 'btn primary', type: 'button', onclick: () => go('xlsx') }, 'Excel (.xlsx)')));
  });
}
const h2 = (H, t) => H.h('h2', {}, t);

async function attIn(H = getHost()) {
  const file = await pickFile('.xlsx,.txt,.tsv,.csv', TABLE_FILTERS);
  if (!file) return null;
  const res = importDiff(file, { kind: 'attributes', params: { block: '*' } }, H);
  const d = res.diff;
  if (d.missingMatch) throw new Error(d.errors[0].message);
  return H.openDlg((f, resolve, close) => {
    const { h } = H;
    const errs = d.errors.slice(0, 8).map((e) => h('li', {}, `Satır ${e.row}: ${e.message}`));
    const apply = () => guard(() => {
      const model = new GridModel({ columns: res.source.columns, rows: res.source.rows });
      model.applyBatch(d.edits.map((x) => ({ key: x.key, colKey: x.colKey, value: x.value })));
      const r = applyChanges(res.source, model, H);
      if (!r.ok) throw new Error(r.message);
      H.toast(r.message); H.renderer?.request?.(); resolve(true); close();
    }, 'ATTIN');
    const review = () => { resolve(true); close(); setTimeout(() => openDataGrid({ kind: res.source.kind, params: { ...res.source.params, uids: undefined }, onlySel: false, pending: d.edits, note: `${file.name}: ${diffSummary(d)}` }), 0); };
    f.append(h2(H, `Öznitelikleri içe aktar (ATTIN) — ${file.name}`),
      h('p', {}, diffSummary(d)),
      d.unknownKeys.length ? h('p', { class: 'muted' }, `Belgede bulunmayan satırlar: ${d.unknownKeys.slice(0, 6).map((x) => `${x.row} (${x.key})`).join(', ')}${d.unknownKeys.length > 6 ? '…' : ''}`) : null,
      errs.length ? h('ul', { class: 'err', style: 'font-size:12px' }, ...errs) : null,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'),
        h('button', { class: 'btn', type: 'button', onclick: review, disabled: d.edits.length ? undefined : true }, 'Izgarada incele'),
        h('button', { class: 'btn primary', type: 'button', onclick: apply, disabled: d.edits.length ? undefined : true }, `Uygula (${d.edits.length} hücre, tek adım)`)));
  });
}

// ---------------- komutlar ----------------
registerCommand(['DATAGRID', 'VERITABLO', 'VTABLO'], 'dataGrid');
registerAction('dataGrid', () => guard(() => openDataGrid(), 'VERITABLO'));
registerCommand(['ATTOUT', 'OZNDISA'], 'dataAttOut');
registerAction('dataAttOut', () => guard(() => attOut(), 'ATTOUT'));
registerCommand(['ATTIN', 'OZNICE'], 'dataAttIn');
registerAction('dataAttIn', () => guard(() => attIn(), 'ATTIN'));
registerMenuItem({ label: 'Veri tablosu (nesneler, öznitelikler, devreler, katalog) — VERITABLO', kbd: 'VERITABLO', run: () => getHost().editor.run('dataGrid') });
registerMenuItem({ label: 'Öznitelikleri içe aktar (XLSX/TXT) — OZNICE', kbd: 'OZNICE', run: () => getHost().editor.run('dataAttIn') });
registerExportItem({ label: 'Blok öznitelikleri (XLSX / TXT) — OZNDISA', kbd: 'OZNDISA', run: () => getHost().editor.run('dataAttOut') });
