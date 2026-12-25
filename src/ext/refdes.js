// IEC 81346 cihaz kodu (refdes), proje yapı ağacı, sayfa üst verisi / ızgarası ve DT numaralama — arayüz ve kayıtlar.
// Saf mantık: src/refdes.js (sözdizimi), src/projstruct.js (yapı, sayfa, ızgara), src/devtag.js (etiket, numaralama),
// src/refdesdxf.js (DXF XRECORD). Belge: docs/features/refdes.md
//
// Komutlar:
//   PROJECTSTRUCTURE, YAPI, YAPIAGACI         proje yapısı paleti (sağ panel → Yapı)
//   SHEETPROPS, SAYFA, SAYFAOZELLIK           geçerli paftanın (ya da modelin) sayfa üst verisi ve ızgarası
//   DEVICETAGNUM, DTNUM, DTNUMARALA           cihaz etiketlerini otomatik numaralar / yeniden numaralar
//   DEVICETAG, DTATA, CIHAZKODU               seçili sembollere DT, işlev ve konum atar
//   DEVICETAGCHECK, DTDENETIM                 teklik ve biçim denetimi
import {
  registerCommand, registerAction, registerMenuItem, registerTab, registerNativeHook, registerDxfFinalizer, registerLoadHook,
  registerXdataField, registerInit, getHost, onActiveDoc,
} from '../ext-api.js';
import { parseRefdes, formatRefdes, inherit, classTable, classInfo, ASPECT_NAMES, ASPECT_KEYS, STRUCT_PREFIXES } from '../refdes.js';
import {
  ensureData, normalizeData, emptyData, upsertNode, removeNode, renameNode, renameInValue, structureTree, subtreeDevices,
  sheetMeta, setSheet, sheetStructure, pageDesignation, listPages, pageConflicts, orphanSheets, renameSheet, PAGE_TYPES, MODEL_SHEET,
  layoutRect, gridRect, gridEntities, GRID_LAYER, DEFAULT_GRID, GRID_LIMITS, cellAddress,
} from '../projstruct.js';
import {
  collectDevices, planNumbering, assignmentChanges, followerAssign, checkDevices, applyDeviceTag, renameChanges, deviceClass, getTag, effectiveBlockName,
  FORMATS, DEFAULT_OPTIONS, DT_TAG, FN_TAG, LOC_TAG, SYMBOL_CLASS,
} from '../devtag.js';
import { writeRefdesXrecord } from '../refdesdxf.js';
import { commitAcross } from '../multicommit.js';
import { newId } from '../editor.js';
import { t, tn } from '../i18n.js';
import { tData } from '../i18n-data.js';

// ---------------------------------------------------------------- kalıcılık (DOM'suz kayıtlar)

const hasData = (d) => d && (d.nodes?.length || Object.keys(d.sheets || {}).length || d.classes?.length || Object.keys(d.classMap || {}).length || Object.keys(d.dt || {}).length);
registerNativeHook({
  key: 'refdes',
  save: (doc) => (hasData(doc.vcRefdes) ? structuredClone(doc.vcRefdes) : undefined),
  load: (doc, data) => { if (data) doc.vcRefdes = normalizeData(data); else delete doc.vcRefdes; },
});
registerDxfFinalizer(writeRefdesXrecord);
registerLoadHook((db, doc) => { if (db?.refdes) doc.vcRefdes = normalizeData(db.refdes); else delete doc.vcRefdes; });
registerXdataField({ key: 'dtLock', label: t('DT kilidi'), get: (e) => (e?.type === 'INSERT' && e._dtLock ? '1' : ''), set: (e, v) => { if (v === '1') e._dtLock = true; } });
registerXdataField({ key: 'dtClass', label: t('DT sınıfı'), get: (e) => (e?.type === 'INSERT' && e._dtClass ? String(e._dtClass) : ''), set: (e, v) => { if (typeof v === 'string' && /^[A-Z]{1,3}$/.test(v)) e._dtClass = v; } });

// ---------------------------------------------------------------- komutlar

registerCommand(['PROJECTSTRUCTURE', 'YAPI', 'YAPIAGACI'], 'refdesTree');
registerCommand(['SHEETPROPS', 'SAYFA', 'SAYFAOZELLIK'], 'refdesSheet');
registerCommand(['DEVICETAGNUM', 'DTNUM', 'DTNUMARALA'], 'refdesNumber');
registerCommand(['DEVICETAG', 'DTATA', 'CIHAZKODU'], 'refdesTag');
registerCommand(['DEVICETAGCHECK', 'DTDENETIM'], 'refdesCheck');
registerAction('refdesTree', () => showPalette());
registerAction('refdesSheet', () => guard(() => sheetDialog(), 'SAYFA'));
registerAction('refdesNumber', () => guard(() => numberDialog(), 'DTNUM'));
registerAction('refdesTag', () => guard(() => tagDialog(), 'DTATA'), { needsSel: true });
registerAction('refdesCheck', () => guard(() => checkDialog(), 'DTDENETIM'));
registerMenuItem({ label: t('Proje yapısı (IEC 81346) — YAPI'), kbd: 'YAPI', run: () => getHost().editor.run('refdesTree') });
registerMenuItem({ label: t('Sayfa özellikleri ve ızgara — SAYFA'), kbd: 'SAYFA', run: () => getHost().editor.run('refdesSheet') });
registerMenuItem({ label: t('Cihaz etiketi numarala — DTNUM'), kbd: 'DTNUM', run: () => getHost().editor.run('refdesNumber') });
registerMenuItem({ label: t('Cihaz etiketi ata — DTATA'), kbd: 'DTATA', run: () => getHost().editor.run('refdesTag') });
registerMenuItem({ label: t('Cihaz etiketi denetimi — DTDENETIM'), kbd: 'DTDENETIM', run: () => getHost().editor.run('refdesCheck') });
registerTab({ key: 'refdes', label: t('Yapı'), render: (el) => renderPalette(el) });

let panelEl = null, refreshTimer = 0;
registerInit((H) => {
  const md = H.modelDoc;
  if (md?.on) onActiveDoc((k) => { if (k === 'change' || k === 'load') scheduleRefresh(); }, H);
});
function scheduleRefresh() {
  if (!panelEl || refreshTimer) return;
  refreshTimer = setTimeout(() => { refreshTimer = 0; if (panelEl?.isConnected && !panelEl.closest('.hidden')) renderPalette(panelEl); }, 250);
}

function guard(fn, name) {
  const H = getHost();
  Promise.resolve().then(fn).catch((err) => { console.error(err); H.toast(`${name}: ${err.message}`, true); });
}
const data = () => ensureData(getHost().modelDoc);
const snap = (d) => normalizeData(structuredClone(d));
const curLayout = () => { const H = getHost(); return H.app.inLayout ? H.modelDoc.layouts?.[H.app.layoutIndex] || null : null; };
const blockOf = (e) => getHost().modelDoc.blocks.get(e?.name) || null;
/** Paftaya geç (model: -1): pafta sekmesindeki düğmeye tıklanır */
function gotoSheet(name) {
  const tabs = [...document.querySelectorAll('#layoutTabs .ltab')];
  const b = name === MODEL_SHEET ? tabs[0] : tabs.find((x) => x.textContent === name);
  b?.click();
}
function sized(H, width, build) {
  const dlg = H.$('#dlg');
  const prev = dlg.style.width;
  dlg.style.width = width;
  return H.openDlg(build).finally(() => { dlg.style.width = prev; });
}

/**
 * Çok belgeli işlem: her belgenin değişiklikleri kendi commit hattından geçer (geri alma yığını, işlem kancaları, commit
 * bildirimi / işlem günlüğü — src/multicommit.js). Geçerli belgedeki adım geri alınınca öteki belgelerdeki bağlı adımlar da
 * (hâlâ en üstteyseler) geri alınır. Yapı verisi önce/sonra anlık görüntüyle, geçerli belgenin adımında.
 * @param {Map<doc, change[]>} per
 * @param {{dataBefore?, dataAfter?, cmd?}} o
 */
function commitMulti(label, per, o = {}) {
  const H = getHost(), md = H.modelDoc, cur = H.doc;
  const withData = o.dataAfter !== undefined;
  const setData = (v) => { if (v && hasData(v)) md.vcRefdes = snap(v); else md.vcRefdes = emptyData(); };
  const side = (s) => {
    if (withData) setData(s === 'after' ? o.dataAfter : o.dataBefore);
    md.dirty = true;
    scheduleRefresh();
  };
  side('after');
  commitAcross(cur, per, label, { undo: () => side('before'), redo: () => side('after'), journal: { cmd: o.cmd || null } });
  H.renderer.request();
  scheduleRefresh();
}
/** Yapı verisini değiştiren işlem (tek geri alma adımı); fn(veri) false dönerse vazgeçilir */
function mutateData(label, fn, cmd = 'YAPI') {
  const before = snap(data());
  const work = snap(before);
  const extra = fn(work);
  if (extra === false) return false;
  commitMulti(label, extra instanceof Map ? extra : new Map(), { dataBefore: before, dataAfter: work, cmd });
  return true;
}

// ---------------------------------------------------------------- YAPI paleti

function showPalette() {
  const b = typeof document !== 'undefined' && document.querySelector('.tab[data-tab="x-refdes"]');
  if (b) b.click(); else if (panelEl) renderPalette(panelEl);
}

function renderPalette(el) {
  panelEl = el;
  const H = getHost();
  if (!H?.modelDoc) return;
  const { h } = H;
  const md = H.modelDoc, d = data();
  let devs = [];
  try { devs = collectDevices(md, d, { codeLevel: d.dt?.codeLevel || 1 }); } catch (err) { console.warn('YAPI: cihazlar toplanamadı', err); }
  const pages = listPages(md, d, d.dt?.pageSort === 'structure' ? 'structure' : 'tab');
  const uses = [];
  for (const p of pages) for (const pre of STRUCT_PREFIXES) { const lv = sheetStructure(p.meta).aspects[pre]; if (lv) uses.push({ p: pre, code: lv.join('.'), kind: 'sheet', name: p.name }); }
  for (const dv of devs) for (const pre of STRUCT_PREFIXES) { const lv = dv.struct.aspects[pre]; if (lv) uses.push({ p: pre, code: lv.join('.'), kind: 'device' }); }
  const tree = structureTree(d, uses);
  const btn = (label, title, onclick, cls = 'btn') => h('button', { class: cls, type: 'button', title, onclick }, label);

  // yapı ağaçları
  const treeBox = h('div', { class: 'refdes-tree' });
  for (const pre of d.order.filter((p) => STRUCT_PREFIXES.includes(p))) {
    const roots = tree[pre] || [];
    const head = h('div', { class: 'row', style: 'align-items:center;gap:6px;margin-top:6px' },
      h('b', {}, `${pre} ${ASPECT_NAMES[pre]}`), btn('+', t('{aspect} kodu ekle', { aspect: ASPECT_NAMES[pre] }), () => nodeDialog(pre, null)));
    treeBox.append(head);
    if (!roots.length) { treeBox.append(h('div', { class: 'muted', style: 'margin-left:12px' }, '—')); continue; }
    const walk = (n, depth) => {
      const info = [n.desc, n.sheets.length ? tn('{n} sayfa', n.sheets.length) : '', subtreeDevices(n) ? tn('{n} cihaz', subtreeDevices(n)) : ''].filter(Boolean).join(' · ');
      const row = h('div', { class: 'row', style: `margin-left:${12 + depth * 14}px;align-items:center;gap:6px;cursor:pointer`, title: t('Düzenle'), onclick: () => nodeDialog(pre, n) },
        h('code', {}, `${pre}${n.code}`), h('span', { class: 'muted' }, info), n.declared ? null : h('span', { style: 'color:var(--warn)', title: t('Sayfa ya da cihazda kullanılıyor, yapı listesinde tanımlı değil') }, t('tanımsız')));
      treeBox.append(row);
      for (const s of n.sheets) treeBox.append(h('div', { style: `margin-left:${26 + depth * 14}px;cursor:pointer`, class: 'muted', title: t('Paftaya git'), onclick: () => gotoSheet(s) }, `▸ ${s}`));
      for (const c of n.children) walk(c, depth + 1);
    };
    for (const r of roots) walk(r, 0);
  }

  // sayfalar
  const conflicts = pageConflicts(md, d), orphans = orphanSheets(md, d);
  const pTable = h('table', { class: 'count-table' }, h('tr', {}, h('th', {}, t('No')), h('th', {}, t('Pafta')), h('th', {}, t('Yapı')), h('th', {}, t('Tür')), h('th', {}, t('Açıklama'))));
  for (const p of pages) {
    const st = formatRefdes(sheetStructure(p.meta), { order: d.order, style: d.style });
    pTable.append(h('tr', { style: 'cursor:pointer', title: t('Paftaya git (çift tık: SAYFA)'), onclick: () => gotoSheet(p.name), ondblclick: () => { gotoSheet(p.name); setTimeout(() => guard(() => sheetDialog(), 'SAYFA'), 50); } },
      h('td', {}, p.pageNo), h('td', {}, p.name), h('td', {}, st || '—'), h('td', {}, PAGE_TYPES[p.meta.type] || ''), h('td', {}, p.meta.desc || '')));
  }
  if (!pages.length) pTable.append(h('tr', {}, h('td', { colspan: '5', class: 'muted' }, t('Projede pafta yok (LAYOUTNEW ile ekleyin)'))));
  const sortSel = h('select', { onchange: () => mutateData(t('Sayfa sırası'), (w) => { w.dt = { ...w.dt, pageSort: sortSel.value }; }) },
    h('option', { value: 'tab', selected: d.dt?.pageSort !== 'structure' }, t('Sekme sırası')), h('option', { value: 'structure', selected: d.dt?.pageSort === 'structure' }, t('Yapı + sayfa no')));
  const warn = [];
  for (const c of conflicts) warn.push(h('div', { style: 'color:var(--danger)' }, t('Aynı sayfa tanımı {key}: {names}', { key: c.key, names: c.names.join(', ') })));
  if (orphans.length) warn.push(h('div', { style: 'color:var(--warn)' }, t('Paftası olmayan sayfa kaydı: {list}', { list: orphans.join(', ') }) + ' ',
    btn(t('Temizle'), t('Paftası silinmiş sayfa kayıtlarını sil'), () => mutateData(t('Sayfa kaydı temizle'), (w) => { for (const o of orphans) renameSheet(w, o, null); }))));

  // cihaz özeti
  const chk = checkDevices(devs);
  const devLine = h('div', { class: 'muted', style: 'margin-top:4px' },
    tn('{n} cihaz · {tagged} etiketli · {untagged} etiketsiz', devs.length, { tagged: devs.length - chk.missing.length, untagged: chk.missing.length })
    + (chk.duplicates.length ? tn(' · {n} çakışan tanım', chk.duplicates.length) : '') + (chk.invalid.length ? tn(' · {n} geçersiz', chk.invalid.length) : ''));

  // blok → sınıf eşlemesi
  const mapBox = renderClassMap(h, md, d);

  const styleSel = h('select', { onchange: () => mutateData(t('Tanımlayıcı yazımı'), (w) => { w.style = styleSel.value; }) },
    h('option', { value: 'dot', selected: d.style !== 'prefix' }, t('Noktalı (=A1.B2)')), h('option', { value: 'prefix', selected: d.style === 'prefix' }, t('Önekli (=A1=B2)')));

  el.replaceChildren(
    h('div', { class: 'section-title' }, t('Proje yapısı (IEC 81346)')),
    h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap' },
      btn(t('Sayfa…'), t('Geçerli paftanın sayfa özellikleri (SAYFA)'), () => H.editor.run('refdesSheet')),
      btn(t('Numarala…'), t('Cihaz etiketlerini numarala (DTNUM)'), () => H.editor.run('refdesNumber')),
      btn(t('Denetle…'), t('Teklik ve biçim denetimi (DTDENETIM)'), () => H.editor.run('refdesCheck'))),
    devLine, treeBox,
    h('div', { class: 'section-title', style: 'margin-top:10px' }, t('Sayfalar')),
    h('div', { class: 'row', style: 'gap:6px;align-items:center' }, h('span', {}, t('Sıra:')), sortSel), pTable, ...warn,
    h('div', { class: 'section-title', style: 'margin-top:10px' }, t('Sembol → sınıf eşlemesi')), mapBox,
    h('div', { class: 'section-title', style: 'margin-top:10px' }, t('Ayarlar')),
    h('div', { class: 'row', style: 'gap:6px;align-items:center' }, h('span', {}, t('Çok düzeyli yazım:')), styleSel),
  );
}

/** Sınıf adı: IEC 81346-2 tablosundan gelen ad arayüz dilinde, projede tanımlanan sınıf adı aynen */
function classText(code, own) {
  const ad = classInfo(code, own)?.ad || '';
  return (own || []).some((c) => c.kod === code) ? ad : tData(ad);
}

/** Çizimdeki blok türleri ve sınıf eşlemesi (proje eşlemesi → varsayılan) */
function renderClassMap(h, md, d) {
  const counts = new Map();
  const scan = (doc) => { for (const id of doc.order || []) { const e = doc.items.get(id)?.e; if (e?.type === 'INSERT' && !String(e.name).startsWith('*')) counts.set(e.name, (counts.get(e.name) || 0) + 1); } };
  scan(md);
  for (const L of md.layouts || []) { const pd = md.paperDoc(L); scan(pd); }
  const tbl = classTable();
  const codes = [...tbl.classes.map((c) => c.kod), ...tbl.subclasses.map((c) => c.kod), ...(d.classes || []).map((c) => c.kod)];
  const box = h('div', {});
  const names = [...counts.keys()].sort((a, b) => a.localeCompare(b, 'tr'));
  if (!names.length) { box.append(h('div', { class: 'muted' }, t('Çizimde sembol ya da blok yok. Sembol sekmesinden ya da I komutuyla ekleyin.'))); return box; }
  for (const n of names) {
    const own = Object.prototype.hasOwnProperty.call(d.classMap, n) ? d.classMap[n] : null;
    const def = SYMBOL_CLASS[effectiveBlockName({ type: 'INSERT', name: n })] || SYMBOL_CLASS[n] || '';
    const sel = h('select', {
      onchange: () => mutateData(t('Sınıf eşlemesi: {name}', { name: n }), (w) => { if (sel.value === '*') delete w.classMap[n]; else w.classMap[n] = sel.value === '-' ? '' : sel.value; }),
    }, h('option', { value: '*', selected: own == null }, def ? t('Varsayılan ({cls})', { cls: def }) : t('Varsayılan (cihaz değil)')),
    h('option', { value: '-', selected: own === '' }, t('Cihaz değil')),
    ...codes.map((c) => h('option', { value: c, selected: own === c }, `${c} — ${classText(c, d.classes)}`)));
    box.append(h('div', { class: 'row', style: 'gap:6px;align-items:center;justify-content:space-between' }, h('span', { title: n }, `${n} × ${counts.get(n)}`), sel));
  }
  return box;
}

/** Yapı düğümü ekle / düzenle / yeniden adlandır / sil */
function nodeDialog(pre, node) {
  const H = getHost(), { h } = H;
  return H.openDlg((f, resolve, close) => {
    const code = h('input', { value: node?.code || '', placeholder: t('ör. AYD ya da TP1.K2'), autofocus: true });
    const desc = h('input', { value: node?.desc || '', placeholder: t('Açıklama') });
    const msg = h('div', { class: 'muted' });
    const ok = () => {
      const c = code.value.trim();
      const p = parseRefdes(pre + c.replace(/^[=+&]+/, ''));
      if (!c || !p.ok) { msg.textContent = p.errors.map((x) => x.text).join('; ') || t('Kod girin'); msg.style.color = 'var(--danger)'; return; }
      const done = mutateData(node ? t('Yapı: {code}', { code: pre + node.code }) : t('Yapı: {code} ekle', { code: pre + c }), (w) => {
        if (node && node.code !== (p.aspects[pre] || []).join('.')) {
          const r = renameNode(w, pre, node.code, c);
          if (!r.ok) { msg.textContent = r.error; msg.style.color = 'var(--danger)'; return false; }
          // cihaz öznitelikleri de yeni kodu izler
          const devs = [...collectDevices(H.modelDoc, w), ...collectDevices(H.modelDoc, w, { subordinates: true })]; // kontaklar bobinden kopmaz
          const nc = (p.aspects[pre] || []).join('.');
          const per = renameChanges(devs, pre, (v) => renameInValue(v, pre, node.code, nc));
          const u = upsertNode(w, pre, nc, desc.value);
          if (!u.ok) { msg.textContent = u.error; return false; }
          return per;
        }
        const u = upsertNode(w, pre, c, desc.value);
        if (!u.ok) { msg.textContent = u.error; msg.style.color = 'var(--danger)'; return false; }
        if (u.node) u.node.desc = desc.value;
        return undefined;
      });
      if (done) { resolve(true); close(); }
    };
    const del = () => { mutateData(t('Yapı: {code} sil', { code: pre + node.code }), (w) => { removeNode(w, pre, node.code, true); }); resolve(true); close(); };
    f.append(h('h2', {}, `${ASPECT_NAMES[pre]} (${pre})`),
      h('div', { class: 'prop-grid' }, h('label', {}, t('Kod')), code, h('label', {}, t('Açıklama')), desc), msg,
      node ? h('p', { class: 'muted' }, t('Kodu değiştirirseniz alt düğümler, sayfa kayıtları ve cihaz öznitelikleri (ISLEV / KONUM) de güncellenir. Silmek yalnız yapı listesinden çıkarır.')) : '',
      h('div', { class: 'actions' },
        node && node.declared ? h('button', { class: 'btn', type: 'button', onclick: del }, t('Sil')) : null,
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Tamam'))));
  });
}

// ---------------------------------------------------------------- SAYFA

/** Yapı alanı için öneri listesi (datalist) */
function structInput(h, d, pre, value) {
  const id = `refdes-dl-${ASPECT_KEYS[pre]}`;
  const list = h('datalist', { id }, ...d.nodes.filter((n) => n.p === pre).map((n) => h('option', { value: pre + n.code }, n.desc)));
  const inp = h('input', { value: value || '', list: id, placeholder: `${pre}…` });
  return { inp, list };
}

async function sheetDialog() {
  const H = getHost(), { h } = H, md = H.modelDoc;
  const L = curLayout();
  const name = L ? L.name : MODEL_SHEET;
  const d = data();
  const idx = L ? md.layouts.indexOf(L) : 0;
  const meta = sheetMeta(d, name, idx);
  const fb = L ? layoutRect(L) || H.renderer.layout?.limits || [0, 0, 420, 297] : null;
  const res = await sized(H, 'min(620px, 96vw)', (f, resolve, close) => {
    const no = h('input', { value: meta.pageNo, autofocus: true, style: 'width:90px' });
    const desc = h('input', { value: meta.desc || '' });
    const type = h('select', {}, ...Object.entries(PAGE_TYPES).map(([k, v]) => h('option', { value: k, selected: meta.type === k }, v)));
    const rev = h('input', { value: meta.rev || '', style: 'width:90px' });
    const fields = {};
    const grid = h('div', { class: 'prop-grid' });
    for (const pre of STRUCT_PREFIXES) {
      const k = ASPECT_KEYS[pre];
      const { inp, list } = structInput(h, d, pre, meta[k]);
      fields[k] = inp;
      grid.append(h('label', {}, `${pre} ${ASPECT_NAMES[pre]}`), h('div', {}, inp, list));
    }
    const cols = h('input', { type: 'number', min: String(GRID_LIMITS.cols[0]), max: String(GRID_LIMITS.cols[1]), value: String(meta.grid?.cols ?? DEFAULT_GRID.cols), placeholder: String(DEFAULT_GRID.cols), style: 'width:70px' });
    const rows = h('input', { type: 'number', min: String(GRID_LIMITS.rows[0]), max: String(GRID_LIMITS.rows[1]), value: String(meta.grid?.rows ?? DEFAULT_GRID.rows), placeholder: String(DEFAULT_GRID.rows), style: 'width:70px' });
    const margin = h('input', { type: 'number', min: '0', step: 'any', value: String(meta.grid?.margin ?? ''), placeholder: '0', style: 'width:70px' });
    const useGrid = h('input', { type: 'checkbox', checked: !!meta.grid || !L });
    const hasRect = !!meta.grid?.rect;
    const area = h('select', {},
      hasRect ? h('option', { value: 'keep', selected: true }, t('Kayıtlı alan ({rect})', { rect: meta.grid.rect.map((v) => +v.toFixed(2)).join(', ') })) : null,
      L ? h('option', { value: 'limits', selected: !hasRect }, t('Pafta sınırı − kenar payı')) : null,
      h('option', { value: 'pick', selected: !L && !hasRect }, t('İki köşeyle göster')));
    const draw = h('input', { type: 'checkbox', checked: false });
    const preview = h('div', { class: 'muted' });
    const upd = () => {
      const st = { pageNo: no.value };
      for (const [k, inp] of Object.entries(fields)) st[k] = inp.value;
      const p = parseRefdes(Object.values(fields).map((i) => i.value.trim()).join(''));
      preview.textContent = p.ok || !Object.values(fields).some((i) => i.value.trim()) ? t('Sayfa tanımı: {page}', { page: pageDesignation(st, { style: d.style }) }) : t('Hata: {message}', { message: p.errors.map((x) => x.text).join('; ') });
      preview.style.color = p.ok ? '' : 'var(--danger)';
    };
    for (const i of [no, ...Object.values(fields)]) i.addEventListener('input', upd);
    upd();
    const ok = () => {
      for (const [k, inp] of Object.entries(fields)) {
        const v = inp.value.trim();
        if (!v) continue;
        const pre = Object.keys(ASPECT_KEYS).find((p) => ASPECT_KEYS[p] === k);
        const p = parseRefdes(v.startsWith(pre) ? v : pre + v.replace(/^[=+&-]+/, ''));
        if (!p.ok || Object.keys(p.aspects).some((x) => x !== pre)) { preview.textContent = t('{aspect}: geçersiz "{value}"', { aspect: ASPECT_NAMES[pre], value: v }); preview.style.color = 'var(--danger)'; return; }
      }
      const out = { pageNo: no.value.trim(), desc: desc.value, type: type.value, rev: rev.value.trim(), useGrid: useGrid.checked, area: area.value, draw: draw.checked, cols: +cols.value || DEFAULT_GRID.cols, rows: +rows.value || DEFAULT_GRID.rows, margin: +margin.value || 0 };
      for (const [k, inp] of Object.entries(fields)) out[k] = inp.value.trim();
      resolve(out); close();
    };
    f.append(h('h2', {}, L ? t('Sayfa — {name}', { name: L.name }) : t('Sayfa — Model alanı')),
      h('div', { class: 'prop-grid' }, h('label', {}, t('Sayfa no')), no, h('label', {}, t('Açıklama')), desc, h('label', {}, t('Sayfa türü')), type, h('label', {}, t('Revizyon')), rev),
      h('h3', {}, t('Yapı (cihazlar boş yönleri sayfadan devralır)')), grid, preview,
      h('h3', {}, t('Şema ızgarası (çapraz başvuru adresi)')),
      h('label', { class: 'row', style: 'gap:6px' }, useGrid, t('Izgara kullan')),
      h('div', { class: 'row', style: 'gap:8px;align-items:center;flex-wrap:wrap' }, t('Sütun (1…n)'), cols, t('Satır (A…)'), rows, t('Kenar payı'), margin),
      h('div', { class: 'row', style: 'gap:6px;align-items:center' }, t('Izgara alanı'), area),
      L ? h('label', { class: 'row', style: 'gap:6px' }, draw, t('Kenar etiketlerini paftaya çiz ({layer} katmanı yeniden kurulur)', { layer: GRID_LAYER })) : '',
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')), h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Tamam'))));
  });
  if (!res) return;
  let rect = meta.grid?.rect || null;
  if (res.useGrid && res.area === 'pick') {
    const ed = H.editor;
    let a, b;
    try { a = await ed.ask('point', t('SAYFA — Izgara alanının ilk köşesi')); if (!a) return; b = await ed.ask('point', t('SAYFA — Karşı köşe'), a); if (!b) return; } catch { return; }
    rect = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
    if (rect[2] - rect[0] <= 0 || rect[3] - rect[1] <= 0) { H.toast(t('Izgara alanı sıfır boyutlu'), true); return; }
  } else if (res.area === 'limits') rect = null;
  if (res.useGrid && !L && !rect) { H.toast(t('Model alanında ızgara için alan gösterilmeli'), true); return; }
  const patch = { pageNo: res.pageNo, desc: res.desc, type: res.type, rev: res.rev, grid: res.useGrid ? { cols: res.cols, rows: res.rows, margin: res.margin, ...(rect ? { rect } : {}) } : null };
  for (const k of Object.values(ASPECT_KEYS)) if (k !== 'prod') patch[k] = res[k] || '';
  // ızgara çizimi (yalnız paftada): eski VC-SAYFA-IZGARA nesneleri silinir, yenileri eklenir
  const per = new Map();
  if (L && res.draw && res.useGrid) {
    const pd = H.doc;
    const g = { cols: res.cols, rows: res.rows, margin: res.margin, ...(rect ? { rect } : {}) };
    const r = gridRect(g, fb);
    const ch = [];
    for (const id of pd.order) { const e = pd.items.get(id)?.e; if (e?.layer === GRID_LAYER) ch.push({ id, before: structuredClone(e), after: null }); }
    if (!pd.layers.has(GRID_LAYER)) pd.addLayer(GRID_LAYER, '#808080');
    for (const e of gridEntities(r, g)) ch.push({ id: newId(), before: null, after: e });
    per.set(pd, ch);
  }
  mutateData(t('SAYFA {name}', { name: L ? L.name : t('Model') }), (w) => { setSheet(w, name, patch); return per; }, 'SAYFA');
  H.renderLayers?.();
  H.toast(t('Sayfa {page} kaydedildi', { page: pageDesignation(sheetMeta(data(), name, idx), { style: data().style }) }));
}

// ---------------------------------------------------------------- DTNUM

async function numberDialog(preset = {}) {
  const H = getHost(), { h } = H, md = H.modelDoc;
  const d = data();
  const saved = { ...DEFAULT_OPTIONS, ...(d.dt || {}), ...preset };
  const selIds = new Set([...H.editor.sel]);
  const L = curLayout();
  const res = await sized(H, 'min(860px, 97vw)', (f, resolve, close) => {
    const mode = h('select', {}, h('option', { value: 'new', selected: saved.mode === 'new' }, t('Yalnız etiketsiz cihazlar')),
      h('option', { value: 'dupes', selected: saved.mode === 'dupes' }, t('Yalnız çakışan / geçersiz etiketler')),
      h('option', { value: 'all', selected: saved.mode === 'all' }, t('Tümünü yeniden numarala (kilitliler hariç)')));
    const presetSel = h('select', {}, ...Object.entries(FORMATS).map(([k, v]) => h('option', { value: v.tpl, selected: saved.tpl === v.tpl }, v.label)), h('option', { value: '', selected: !Object.values(FORMATS).some((v) => v.tpl === saved.tpl) }, t('Özel şablon')));
    const tpl = h('input', { value: saved.tpl, style: 'width:140px', title: t('{L} sınıf, {N} sayaç, {N:2} iki haneli, {S} sayfa no, {C} sütun, {R} satır') });
    presetSel.addEventListener('change', () => { if (presetSel.value) tpl.value = presetSel.value; upd(); });
    const scope = h('select', {}, h('option', { value: 'structure', selected: saved.scope === 'structure' }, t('Yapı başına (=, + …)')),
      h('option', { value: 'project', selected: saved.scope === 'project' }, t('Tüm proje')), h('option', { value: 'page', selected: saved.scope === 'page' }, t('Sayfa başına')));
    const start = h('input', { type: 'number', min: '0', value: String(saved.start), placeholder: String(DEFAULT_OPTIONS.start), style: 'width:70px' });
    const step = h('input', { type: 'number', min: '1', value: String(saved.step), style: 'width:70px' });
    const dir = h('select', {}, h('option', { value: 'col', selected: saved.direction !== 'row' }, t('Sütun sütun (yukarıdan aşağı)')), h('option', { value: 'row', selected: saved.direction === 'row' }, t('Satır satır (soldan sağa)')));
    const gaps = h('input', { type: 'checkbox', checked: saved.fillGaps !== false });
    const level = h('select', {}, h('option', { value: '1', selected: +saved.codeLevel !== 2 }, t('Tek harf (F, Q, K)')), h('option', { value: '2', selected: +saved.codeLevel === 2 }, t('İki harf (FC, QA, KF)')));
    const where = h('select', {}, h('option', { value: 'all' }, t('Tüm proje (model + paftalar)')), h('option', { value: 'space' }, L ? t('Yalnız bu pafta ({name})', { name: L.name }) : t('Yalnız model alanı')),
      h('option', { value: 'sel', selected: selIds.size > 0, disabled: !selIds.size }, t('Yalnız seçim ({n})', { n: selIds.size })));
    const info = h('div', { class: 'muted' });
    const tbody = h('tbody');
    const table = h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, h('th', {}, t('Yer')), h('th', {}, t('Sayfa / hücre')), h('th', {}, t('Eski')), h('th', {}, t('Yeni')), h('th', {}, t('Tam tanım')))), tbody);
    let plan = null;
    const opts = () => ({ mode: mode.value, tpl: tpl.value.trim() || FORMATS.counter.tpl, scope: scope.value, start: start.value.trim() === '' ? DEFAULT_OPTIONS.start : +start.value, step: +step.value || 1, direction: dir.value, fillGaps: gaps.checked, codeLevel: +level.value });
    const upd = () => {
      const o = opts();
      const devs = collectDevices(md, d, { codeLevel: o.codeLevel });
      // kimlikler belgeye özgüdür: süzgeç belge + kimlik ile
      const only = where.value === 'sel' ? (x) => x.doc === H.doc && selIds.has(x.id) : where.value === 'space' ? (x) => x.doc === H.doc : null;
      plan = planNumbering(devs, { ...o, only, followers: collectDevices(md, d, { subordinates: true }) }); // yan işlevler (kontaklar) cihazla birlikte
      tbody.replaceChildren();
      for (const a of plan.assign.slice(0, 300)) {
        const full = formatRefdes({ aspects: { ...a.dev.struct.aspects, '-': a.dt.slice(1).split('.') } }, { order: d.order, style: d.style });
        tbody.append(h('tr', {}, h('td', {}, a.dev.space === 'model' ? 'Model' : a.dev.space), h('td', {}, a.dev.page ? `${a.dev.page.no}${a.dev.cell ? `.${a.dev.cell.col}${a.dev.cell.rowLabel}` : ''}` : '—'), h('td', {}, a.old || '—'), h('td', {}, a.dt), h('td', {}, full)));
      }
      if (!plan.assign.length) tbody.append(h('tr', {}, h('td', { colspan: '5', class: 'muted' }, t('Değişecek etiket yok'))));
      info.textContent = tn('{n} cihaz', devs.length) + ' · ' + tn('{n} etiket değişecek', plan.assign.length) + (plan.assign.length > 300 ? t(' (ilk 300 gösteriliyor)') : '') + (plan.skipped.length ? tn(' · {n} atlandı ({why})', plan.skipped.length, { why: [...new Set(plan.skipped.map((s) => s.why))].join(', ') }) : '');
    };
    for (const x of [mode, tpl, scope, start, step, dir, gaps, level, where]) { x.addEventListener('change', upd); x.addEventListener('input', upd); }
    upd();
    f.append(h('h2', {}, t('Cihaz etiketi numaralama (DTNUM)')),
      h('div', { class: 'prop-grid' }, h('label', {}, t('Kapsam')), where, h('label', {}, t('Hangi etiketler')), mode, h('label', {}, t('Biçim')), h('div', { class: 'row', style: 'gap:6px' }, presetSel, tpl),
        h('label', {}, t('Sayaç')), scope, h('label', {}, t('Başlangıç / adım')), h('div', { class: 'row', style: 'gap:6px' }, start, step), h('label', {}, t('Sıra')), dir, h('label', {}, t('Sınıf kodu')), level),
      h('label', { class: 'row', style: 'gap:6px' }, gaps, t('Boşlukları doldur (kapalıysa grubun en büyük numarasından devam)')),
      info, h('div', { style: 'max-height:42vh;overflow:auto' }, table),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ plan, opts: opts() }); close(); } }, t('Uygula'))));
  });
  if (!res || !res.plan) return;
  if (!res.plan.assign.length) { H.toast(t('Değişecek etiket yok')); mutateData(t('DTNUM ayarları'), (w) => { w.dt = { ...w.dt, ...res.opts }; }, 'DTNUM'); return; }
  const per = assignmentChanges(res.plan.assign, blockOf);
  mutateData(tn('DTNUM: {n} etiket', res.plan.assign.length), (w) => { w.dt = { ...w.dt, ...res.opts }; return per; }, 'DTNUM');
  H.toast(tn('{n} cihaz etiketi atandı', res.plan.assign.length));
}

// ---------------------------------------------------------------- DTATA

async function tagDialog() {
  const H = getHost(), { h } = H, doc = H.doc, md = H.modelDoc;
  const d = data();
  const ids = [...H.editor.sel].filter((id) => doc.items.get(id)?.e?.type === 'INSERT');
  if (!ids.length) { H.toast(t('Seçimde blok / sembol yok'), true); return; }
  const ents = ids.map((id) => doc.items.get(id).e);
  const one = ents.length === 1 ? ents[0] : null;
  const L = curLayout();
  const devs = collectDevices(md, d, { codeLevel: d.dt?.codeLevel || 1 });
  const mine = devs.filter((x) => x.doc === doc && ids.includes(x.id));
  const pageMeta = mine[0]?.page?.meta || (L ? sheetMeta(d, L.name, md.layouts.indexOf(L)) : null);
  const same = (tag) => { const v = new Set(ents.map((e) => getTag(e, tag) || '')); return v.size === 1 ? [...v][0] : null; };
  const res = await sized(H, 'min(560px, 96vw)', (f, resolve, close) => {
    const dt = h('input', { value: one ? getTag(one, DT_TAG) || '' : '', placeholder: one ? t('ör. {dt}', { dt: `-${deviceClass(one, d) || 'F'}1` }) : t('(çoklu seçimde değişmez)'), disabled: !one, autofocus: true });
    const fnI = structInput(h, d, '=', same(FN_TAG) ?? ''), locI = structInput(h, d, '+', same(LOC_TAG) ?? '');
    if (same(FN_TAG) == null) fnI.inp.placeholder = t('(farklı değerler — boş bırakılırsa değişmez)');
    if (same(LOC_TAG) == null) locI.inp.placeholder = t('(farklı değerler — boş bırakılırsa değişmez)');
    const clsAll = new Set(ents.map((e) => e._dtClass || '')), clsSame = clsAll.size === 1, clsV = clsSame ? [...clsAll][0] : '';
    const cls = h('input', { value: clsV, placeholder: !clsSame ? t('(farklı değerler — boş bırakılırsa değişmez)') : t('otomatik ({cls})', { cls: [...new Set(ents.map((e) => deviceClass(e, d) || '—'))].join(', ') }), style: 'width:120px' });
    const lockAll = ents.every((e) => e._dtLock), lockAny = ents.some((e) => e._dtLock);
    const lock = h('input', { type: 'checkbox', checked: lockAll });
    if (lockAny && !lockAll) lock.indeterminate = true;
    const msg = h('div', { class: 'muted' });
    const upd = () => {
      if (!one) { msg.textContent = tn('{n} sembol', ents.length); return; }
      const v = { dt: dt.value, fn: fnI.inp.value, loc: locI.inp.value };
      const tmp = structuredClone(one);
      const r = applyDeviceTag(tmp, v);
      if (!r.ok) { msg.textContent = r.errors.join(' · '); msg.style.color = 'var(--danger)'; return; }
      const own = parseRefdes(`${getTag(tmp, FN_TAG) || ''}${getTag(tmp, LOC_TAG) || ''}`);
      const st = inherit(pageMeta ? sheetStructure(pageMeta) : null, own);
      const prod = getTag(tmp, DT_TAG);
      const fp = prod ? { aspects: { ...st.aspects, '-': parseRefdes(prod).aspects['-'] || [] } } : null;
      const full = fp ? formatRefdes(fp, { order: d.order, style: d.style }) : '';
      const key = fp ? formatRefdes(fp, { order: d.order }) : ''; // collectDevices ile aynı (noktalı) karşılaştırma anahtarı
      const clash = !!key && devs.some((x) => x.full === key && !(x.doc === doc && x.id === ids[0]));
      const cell = mine[0]?.cell ? cellAddress(mine[0].page.meta, mine[0].cell) : '';
      msg.textContent = full ? t('Tam tanım: {full}', { full }) + (cell ? t('   ·   adres {cell}', { cell }) : '') + (clash ? t('   ·   UYARI: bu tanım başka bir sembolde de var') : '') : t('DT boş: etiket kaldırılır');
      msg.style.color = clash ? 'var(--warn)' : '';
    };
    for (const i of [dt, fnI.inp, locI.inp]) i.addEventListener('input', upd);
    upd();
    const ok = () => {
      const v = {};
      if (one) v.dt = dt.value;
      if (one || fnI.inp.value.trim() || same(FN_TAG) != null) v.fn = fnI.inp.value;
      if (one || locI.inp.value.trim() || same(LOC_TAG) != null) v.loc = locI.inp.value;
      if (!lock.indeterminate) v.lock = lock.checked;
      if (one || cls.value.trim() || clsSame) v.cls = cls.value;
      const r = applyDeviceTag(structuredClone(ents[0]), v);
      if (!r.ok) { msg.textContent = r.errors.join(' · '); msg.style.color = 'var(--danger)'; return; }
      resolve(v); close();
    };
    f.append(h('h2', {}, one ? t('Cihaz etiketi — {name}', { name: one.name }) : tn('Cihaz etiketi — {n} sembol', ents.length)),
      h('div', { class: 'prop-grid' }, h('label', {}, t('DT (ürün, -)')), dt, h('label', {}, t('= İşlev')), h('div', {}, fnI.inp, fnI.list), h('label', {}, t('+ Konum')), h('div', {}, locI.inp, locI.list),
        h('label', {}, t('Sınıf harfi')), cls, h('label', {}, t('Numaralamada kilitli')), lock),
      h('p', { class: 'muted' }, pageMeta ? t('Boş işlev / konum sayfadan devralınır ({struct}).', { struct: formatRefdes(sheetStructure(pageMeta), { style: d.style }) || t('sayfada yapı yok') }) : t('Boş işlev / konum sayfadan devralınır.')), msg,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')), h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Tamam'))));
  });
  if (!res) return;
  const changes = [];
  for (const id of ids) {
    const it = doc.items.get(id);
    if (!it) continue;
    const before = structuredClone(it.e), after = structuredClone(it.e);
    applyDeviceTag(after, res, { block: blockOf(after) });
    changes.push({ id, before, after });
  }
  const per = new Map([[doc, changes]]);
  // bobin / ana işlev yeniden adlandırılınca (tek seçim) ya da işlevi / konumu değişince (çoklu seçimde de) kontakları ve öteki
  // öğeleri, başka sayfalardakiler dahil, onu izler; seçimde olanlar zaten değişti
  const sel = new Set(changes.map((c) => c.id)), skipped = [], subs = collectDevices(md, d, { subordinates: true });
  for (const { id, after } of changes) {
    const dev = mine.find((x) => x.id === id);
    if (!dev) continue;
    const v = {};
    if ((getTag(after, FN_TAG) || '') !== (getTag(dev.e, FN_TAG) || '')) v.fn = res.fn;
    if ((getTag(after, LOC_TAG) || '') !== (getTag(dev.e, LOC_TAG) || '')) v.loc = res.loc;
    const moved = Object.keys(v).length > 0;
    const list = followerAssign(devs, subs, dev, getTag(after, DT_TAG), moved, skipped).filter((a) => !(a.dev.doc === doc && sel.has(a.dev.id)));
    const follow = assignmentChanges(list, blockOf);
    if (moved) for (const ch of follow.values()) for (const c of ch) applyDeviceTag(c.after, v, { block: blockOf(c.after) });
    for (const [fd, ch] of follow) per.set(fd, [...(per.get(fd) || []), ...ch]);
  }
  const left = skipped.filter((x) => !(x.dev.doc === doc && sel.has(x.dev.id))).length;
  commitMulti(tn('DTATA: {n} sembol', changes.length), per, { cmd: 'DTATA' });
  H.toast((one ? t('Etiket: {dt}', { dt: getTag(doc.items.get(ids[0]).e, DT_TAG) || t('(yok)') }) : tn('{n} sembol güncellendi', changes.length))
    + (left ? tn(' · {n} kilitli kontak / öğe eski etiketinde kaldı', left) : ''), left > 0);
}

// ---------------------------------------------------------------- DTDENETIM

async function checkDialog() {
  const H = getHost(), { h } = H, md = H.modelDoc;
  const d = data();
  const devs = collectDevices(md, d, { codeLevel: d.dt?.codeLevel || 1 });
  const r = checkDevices(devs);
  const sel = (list) => {
    const here = list.filter((x) => x.doc === H.doc);
    H.editor.sel.clear(); for (const x of here) H.editor.sel.add(x.id); H.editor.selectionChanged();
    const other = list.length - here.length;
    H.toast(tn('{n} sembol seçildi', here.length) + (other ? tn(' · {n} tanesi başka alanda ({where})', other, { where: [...new Set(list.filter((x) => x.doc !== H.doc).map((x) => (x.space === 'model' ? t('Model') : x.space)))].join(', ') }) : ''));
  };
  const where = (x) => `${x.space === 'model' ? t('Model') : x.space}${x.page ? ' · ' + t('s.{no}', { no: x.page.no }) + (x.cell ? ` ${x.cell.col}${x.cell.rowLabel}` : '') : ''}`;
  const go = await H.openDlg((f, resolve, close) => {
    const list = h('div', { style: 'max-height:55vh;overflow:auto' });
    const sec = (title, rows) => { if (!rows.length) return; list.append(h('h3', {}, title)); for (const x of rows) list.append(x); };
    sec(t('Çakışan tanımlar ({n})', { n: r.duplicates.length }), r.duplicates.map((g) => h('div', { class: 'row', style: 'gap:6px;align-items:center' }, h('code', {}, g.full), h('span', { class: 'muted' }, `× ${g.items.length} — ${g.items.map(where).join('; ')}`), h('button', { class: 'btn', type: 'button', onclick: () => sel(g.items) }, t('Seç')))));
    sec(t('Geçersiz ({n})', { n: r.invalid.length }), r.invalid.map((x) => h('div', { class: 'row', style: 'gap:6px' }, h('span', {}, x.text), h('span', { class: 'muted' }, where(x.dev)), h('button', { class: 'btn', type: 'button', onclick: () => sel([x.dev]) }, t('Seç')))));
    sec(t('Sınıf uyuşmazlığı ({n})', { n: r.mismatch.length }), r.mismatch.map((x) => h('div', { class: 'row', style: 'gap:6px' }, h('span', {}, t('{dt}: sembol sınıfı {cls}', { dt: x.dev.dt, cls: x.expected })), h('span', { class: 'muted' }, where(x.dev)), h('button', { class: 'btn', type: 'button', onclick: () => sel([x.dev]) }, t('Seç')))));
    if (r.missing.length) list.append(h('h3', {}, t('Etiketsiz cihaz ({n})', { n: r.missing.length })), h('button', { class: 'btn', type: 'button', onclick: () => sel(r.missing) }, t('Bu alandakileri seç')));
    if (!r.duplicates.length && !r.invalid.length && !r.mismatch.length && !r.missing.length) list.append(h('p', {}, devs.length ? tn('{n} cihaz denetlendi: sorun yok.', devs.length) : t('Çizimde etiketli cihaz sembolü yok: denetlenecek bir şey yok.')));
    const pc = pageConflicts(md, d);
    if (pc.length) sec(t('Aynı sayfa tanımı ({n})', { n: pc.length }), pc.map((c) => h('div', {}, `${c.key}: ${c.names.join(', ')}`)));
    f.append(h('h2', {}, t('Cihaz etiketi denetimi (DTDENETIM)')), h('p', { class: 'muted' }, tn('{n} cihaz · {ok} tekil etiket', devs.length, { ok: r.ok })), list,
      h('div', { class: 'actions' },
        r.duplicates.length || r.invalid.length ? h('button', { class: 'btn', type: 'button', onclick: () => { resolve('fix'); close(); } }, t('Çakışanları yeniden numarala…')) : null,
        r.missing.length ? h('button', { class: 'btn', type: 'button', onclick: () => { resolve('new'); close(); } }, t('Etiketsizleri numarala…')) : null,
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  });
  if (go === 'fix') await numberDialog({ mode: 'dupes' });
  else if (go === 'new') await numberDialog({ mode: 'new' });
}
