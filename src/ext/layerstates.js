// Katman durumları (LAYERSTATE), katman filtreleri ve hazır elektrik durumları — arayüz ve kayıtlar.
// Saf mantık: src/layerstates.js. DOM'a yalnız çalışma anında (getHost() hazırken) dokunulur.
//   LAYERSTATE, LAS, KATMANDURUM, KATMANDURUMU, KDURUM     durum yöneticisi (kaydet / geri yükle / sil / ad / içe-dışa aktar)
//   -LAYERSTATE, -LAS, -KATMANDURUM                        komut satırı sürümü (betik/LISP için): [?/Kaydet/Geri yükle/Sil/Ad/Hazır]
//   LAYERFILTER, LFILTER, KATMANFILTRE                     özellik / grup filtreleri
//   KUVVETLI, ZAYIF, AYDINLATMADURUM, ALTLIKSOLUK, ALTLIKNORMAL   hazır elektrik durumlarını doğrudan uygular
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerDxfFinalizer, registerLoadHook,
  registerNativeHook, registerLayerPanel, registerLayerRename, registerLispInstaller, getHost, registerDocState,
} from '../ext-api.js';
import {
  LS_PROPS, DEFAULT_MASK, MASK_ALL, captureState, saveState, deleteState, renameState, getState, listStates, computeRestore, computePreset,
  applyEdits, hiddenBy, PRESETS, getPreset, BUILTIN_FILTERS, filtersOf, saveFilter, deleteFilter, filterMatchAny, validateName,
  exportLas, parseLas, layerStatesDxfFinalizer, serializeLayerData, restoreLayerData, applyLoadedStates, fold, layerKey, renameLayerRefs,
} from '../layerstates.js';
import { sym } from '../lispbase.js';
import { t, tn, tc, numIn } from '../i18n.js';

// ---------------- Kayıtlar (DOM'suz) ----------------
registerDxfFinalizer(layerStatesDxfFinalizer);
registerLoadHook((db, doc) => applyLoadedStates(doc, db?.layerStates));
registerNativeHook({ key: 'layerstates', save: serializeLayerData, load: restoreLayerData });
// Katman yeniden adlandırılınca kayıtlı durumlar ve grup filtreleri yeni adı izler (durumlar model belgesinde tutulur)
registerLayerRename((doc, oldName, newName) => {
  const d = getHost()?.modelDoc || doc;
  renameLayerRefs(d, oldName, newName);
  if (d !== doc && (doc.layerStates || doc.layerFilters)) renameLayerRefs(doc, oldName, newName);
});

registerCommand(['LAYERSTATE', 'LAS', 'KATMANDURUM', 'KATMANDURUMU', 'KDURUM'], 'layerstate');
registerAction('layerstate', () => stateManager());
registerCommand(['-LAYERSTATE', '-LAS', '-KATMANDURUM', '-KATMANDURUMU'], 'layerstatecl');
registerTool('layerstatecl', (ed) => layerStateTool(ed));
registerCommand(['LAYERFILTER', 'LFILTER', 'KATMANFILTRE', 'KATMANFILTRESI'], 'layerfilter');
registerAction('layerfilter', () => filterManager());
const PRESET_CMDS = { kuvvetli: ['KUVVETLI', 'KUVVETLIAKIM'], zayif: ['ZAYIF', 'ZAYIFAKIM'], aydinlatma: ['AYDINLATMADURUM', 'AYDDURUM'], altlik: ['ALTLIKSOLUK'], normal: ['ALTLIKNORMAL'] };
for (const [key, names] of Object.entries(PRESET_CMDS)) {
  registerCommand(names, 'lspreset:' + key);
  registerAction('lspreset:' + key, () => applyPreset(key));
}

registerMenuItem({ label: t('Katman durumları…'), kbd: 'LAYERSTATE', run: () => stateManager() });
registerMenuItem({ label: t('Katman filtreleri…'), kbd: 'KATMANFILTRE', run: () => filterManager() });

// LISP: (vc:layerstate-restore "ad") (vc:layerstate-save "ad") (vc:layerstate-preset "kuvvetli") → T / nil
registerLispInstaller((lisp) => {
  if (typeof lisp?.def !== 'function') return;
  const T = sym('T');
  const str = (a) => (a == null ? '' : String(a));
  lisp.def('VC:LAYERSTATE-RESTORE', ([a]) => (restoreNamed(str(a)) ? T : null));
  lisp.def('VC:LAYERSTATE-SAVE', ([a]) => { try { saveCurrent(str(a), { overwrite: true }); return T; } catch (e) { msg(e.message, true); return null; } });
  lisp.def('VC:LAYERSTATE-PRESET', ([a]) => (applyPreset(str(a)) ? T : null));
  lisp.def('VC:LAYERSTATE-LIST', () => listStates(mdoc()).map((s) => s.name));
  // belgelenmiş AutoLISP adları; özellik maskesi verilmezse hepsi kaydedilir
  const names = () => listStates(mdoc()).map((s) => s.name);
  lisp.def('LAYERSTATE-GETNAMES', () => { const l = names(); return l.length ? l : null; });
  lisp.def('LAYERSTATE-HAS', ([a]) => (getState(mdoc(), str(a)) ? T : null));
  lisp.def('LAYERSTATE-SAVE', ([a]) => { try { saveCurrent(str(a), { overwrite: true }); return T; } catch { return null; } });
  lisp.def('LAYERSTATE-RESTORE', ([a]) => (getState(mdoc(), str(a)) && restoreNamed(str(a)) ? T : null));
  lisp.def('LAYERSTATE-DELETE', ([a]) => { try { return deleteState(mdoc(), str(a)) ? T : null; } catch { return null; } });
});

// ---------------- Ortak yardımcılar ----------------
const H = () => getHost();
const mdoc = () => H().modelDoc || H().doc;
const msg = (s, err = false) => (H().app?.message ? H().app.message(s, err) : H().toast(s, err));

/** Düzenlemeleri tek geri al adımı olarak uygular (geçerli katman dahil) */
function commitEdits(r, label) {
  const host = H(), ed = host.editor, doc = mdoc();
  const prevCur = ed.currentLayer;
  const newCur = r.current && doc.layers.has(r.current) ? r.current : prevCur;
  if (!r.edits.length && newCur === prevCur) { msg(t('{label}: değişiklik yok', { label })); return false; }
  const run = (side) => {
    applyEdits(doc, r.edits, side);
    ed.currentLayer = side === 'after' ? newCur : prevCur;
    const hid = hiddenBy(r.edits, side);
    const lockd = new Set(r.edits.filter((e) => e[side].locked).map((e) => e.name));
    let changed = false;
    for (const id of [...ed.sel]) { const L = ed.doc.items.get(id)?.e.layer; if (hid.has(L) || lockd.has(L)) { ed.sel.delete(id); changed = true; } }
    if (changed) ed.selectionChanged?.();
    host.renderLayers?.(); host.renderer?.request?.();
  };
  run('after');
  ed.doc.commit(label, [], { undo: () => run('before'), redo: () => run('after') });
  return true;
}

export function restoreNamed(name, opts = {}) {
  const st = getState(mdoc(), name);
  if (!st) { msg(t('"{name}" katman durumu yok', { name }), true); return false; }
  return restoreState(st, opts);
}
function restoreState(st, { mask = st.mask, offMissing = false, setCurrent = true } = {}) {
  const r = computeRestore(mdoc(), st, { mask, offMissing, setCurrent, currentLayer: H().editor.currentLayer });
  const ok = commitEdits(r, t('Katman durumu: {name}', { name: st.name }));
  const notes = [];
  if (r.missing.length) notes.push(tn('{n} katman çizimde yok', r.missing.length));
  if (r.keptThawed) notes.push(t('geçerli katman "{keptThawed}" dondurulmadı', { keptThawed: r.keptThawed }));
  if (ok) msg(tn('"{name}" geri yüklendi — {n} katman değişti{notes}', r.edits.length, { name: st.name, notes: notes.length ? ' (' + notes.join(', ') + ')' : '' }));
  return ok;
}
function applyPreset(key) {
  const p = getPreset(key);
  if (!p) { msg(t('Hazır durum yok: {key}', { key }), true); return false; }
  const r = computePreset(mdoc(), p, { currentLayer: H().editor.currentLayer });
  const ok = commitEdits(r, t('Hazır durum: {name}', { name: p.name }));
  if (ok) msg(tn('{name}: {n} katman değişti{note}', r.edits.length, { name: p.name, note: r.keptThawed ? t(' (geçerli katman "{keptThawed}" dondurulmadı)', { keptThawed: r.keptThawed }) : '' }));
  return ok;
}
export function saveCurrent(name, { desc = '', mask = DEFAULT_MASK, overwrite = false } = {}) {
  const doc = mdoc();
  const st = saveState(doc, captureState(doc, name, { desc, mask, current: H().editor.currentLayer }), { overwrite });
  H().updateTitle?.();
  return st;
}

// ---------------- Katmanlar sekmesi: filtre seçici + hızlı durum ----------------
let activeFilter = '';
registerDocState({ key: 'layerfilter', save: () => activeFilter, restore: (doc, st) => { activeFilter = st || ''; } }); // Ü5.9: katman süzgeci çizimindir
function resolveFilter(key, doc) {
  if (!key) return null;
  if (key.startsWith('*')) return BUILTIN_FILTERS.find((b) => b.key === key) || null;
  if (key.startsWith('u:')) return filtersOf(doc).find((f) => fold(f.name) === fold(key.slice(2))) || null;
  return null;
}

/** Ü5.3 katman paletinin süzgeç ağacı (src/ext/layerpalette.js) */
export const layerFilterKey = () => { if (activeFilter && !resolveFilter(activeFilter, mdoc())) activeFilter = ''; return activeFilter; };
export function setLayerFilter(key) { activeFilter = key || ''; H()?.renderLayers?.(); }

registerLayerPanel({
  filter: (L, ctx) => {
    // renderLayers içinde çağrılır: filtre hatası katman listesini kırmasın (katmanı göster)
    try {
      const f = resolveFilter(activeFilter, mdoc());
      return !f || filterMatchAny(L, f, { counts: ctx.counts });
    } catch (err) { console.warn('Katman filtresi hatası', err); return true; }
  },
  render: (ctx) => {
    const host = H(); if (!host) return null;
    const { h } = host, doc = mdoc();
    if (activeFilter && !resolveFilter(activeFilter, doc)) activeFilter = '';
    const fsel = h('select', { title: t('Katman filtresi (özellik / grup)'), style: 'flex:1;min-width:0', onchange: (e) => {
      if (e.target.value === '#edit') { e.target.value = activeFilter; filterManager(); return; }
      activeFilter = e.target.value; host.renderLayers?.();
    } },
    h('option', { value: '' }, t('Tüm katmanlar')),
    h('optgroup', { label: t('Hazır filtreler') }, ...BUILTIN_FILTERS.map((b) => h('option', { value: b.key }, b.name))),
    filtersOf(doc).length ? h('optgroup', { label: t('Kullanıcı filtreleri') }, ...filtersOf(doc).map((f) => h('option', { value: 'u:' + f.name }, `${f.type === 'group' ? '▣' : '⚲'} ${f.name}${f.invert ? t(' (ters)') : ''}`))) : null,
    h('option', { value: '#edit' }, t('Filtreleri düzenle…')));
    fsel.value = activeFilter;
    const states = listStates(doc);
    const ssel = h('select', { title: t('Katman durumu / hazır elektrik durumu uygula (Ctrl+Z ile geri alınır)'), style: 'flex:1;min-width:0', onchange: (e) => {
      const v = e.target.value; e.target.value = '';
      if (v.startsWith('p:')) applyPreset(v.slice(2));
      else if (v.startsWith('s:')) restoreNamed(v.slice(2));
      else if (v === '#mgr') stateManager();
    } },
    h('option', { value: '' }, t('Durum uygula…')),
    h('optgroup', { label: t('Hazır elektrik durumları') }, ...PRESETS.map((p) => h('option', { value: 'p:' + p.key, title: p.desc }, p.name))),
    states.length ? h('optgroup', { label: t('Kayıtlı durumlar') }, ...states.map((s) => h('option', { value: 's:' + s.name, title: s.desc }, s.name))) : null,
    h('option', { value: '#mgr' }, t('Katman durumları yöneticisi…')));
    ssel.value = '';
    const shown = [...doc.layers.values()].filter((L) => { const f = resolveFilter(activeFilter, doc); return !f || filterMatchAny(L, f, { counts: ctx.counts }); }).length;
    return h('div', {},
      h('div', { class: 'layer-tools' }, fsel, ssel),
      activeFilter ? h('p', { class: 'muted', style: 'font-size:11px;margin:-4px 0 6px' }, tn('Filtre: {shown}/{n} katman', doc.layers.size, { shown })) : null);
  },
});

// ---------------- LAYERSTATE yöneticisi ----------------
function injectStyle() {
  if (document.getElementById('vc-layerstates-css')) return;
  const css = `
.vc-ls-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr); gap: 12px; }
@media (max-width: 640px) { .vc-ls-grid { grid-template-columns: minmax(0, 1fr); } }
.vc-ls label { min-width: 0; }
.vc-ls-list { width: 100%; min-height: 180px; }
.vc-ls-sec { border: 1px solid var(--line); border-radius: var(--radius); padding: 8px; margin-top: 8px; }
.vc-ls-sec h3 { margin: 0 0 6px; font-size: 12px; color: var(--muted); font-weight: 600; }
.vc-ls-props { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 8px; }
.vc-ls-btns { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.vc-ls-lay { max-height: 180px; overflow: auto; border: 1px solid var(--line); border-radius: 6px; padding: 4px 8px; }
.vc-ls-note { font-size: 11px; }
`;
  document.head.append(Object.assign(document.createElement('style'), { id: 'vc-layerstates-css', textContent: css }));
}

/** Paylaşılan #dlg genişletilir; kapanınca eski genişliğe döner */
function openSized(host, build, width = 'min(760px, calc(100vw - 24px))') {
  const dlg = host.$?.('#dlg');
  const prev = dlg?.style.width;
  if (dlg) dlg.style.width = width;
  return host.openDlg(build).finally(() => { if (dlg) dlg.style.width = prev; });
}

function pickFile(accept) {
  return new Promise((res) => {
    const i = Object.assign(document.createElement('input'), { type: 'file', accept });
    i.onchange = async () => { const f = i.files?.[0]; if (!f) return res(null); res({ name: f.name, text: await f.text() }); };
    i.click();
  });
}

function propChecks(h, mask, enabledMask = MASK_ALL) {
  const boxes = LS_PROPS.map((p) => {
    const cb = h('input', { type: 'checkbox', checked: !!(mask & p.bit), disabled: !(enabledMask & p.bit) });
    return { p, cb, el: h('label', { class: 'chk', title: enabledMask & p.bit ? '' : t('Bu özellik durumda kayıtlı değil') }, cb, p.label) };
  });
  return { el: h('div', { class: 'vc-ls-props' }, ...boxes.map((b) => b.el)), mask: () => boxes.reduce((m, b) => (b.cb.checked && !b.cb.disabled ? m | b.p.bit : m), 0) };
}

function stateManager() {
  const host = H(); if (!host) return;
  injectStyle();
  const { h } = host, doc = mdoc();
  let selName = listStates(doc)[0]?.name || null;
  let mode = null; // null | 'new' | 'edit' | 'rename'
  openSized(host, (f, resolve, close) => {
    f.classList.add('vc-ls');
    f.addEventListener('submit', (ev) => ev.preventDefault());
    const body = h('div');
    const err = (m) => host.toast(m, true);
    const render = () => {
      const states = listStates(doc);
      if (selName && !getState(doc, selName)) selName = states[0]?.name || null;
      const st = selName ? getState(doc, selName) : null;
      const list = h('select', { class: 'vc-ls-list', size: 9, onchange: (e) => { selName = e.target.value; mode = null; render(); }, ondblclick: () => { if (st) { restore(); } } },
        ...states.map((s) => h('option', { value: s.name, title: s.desc || '' }, s.desc ? `${s.name} — ${s.desc}` : s.name)));
      if (st) list.value = st.name;
      // sağ taraf: seçili durum + geri yükleme seçenekleri
      let right;
      let restore = () => {};
      if (mode === 'new' || mode === 'edit') {
        const isNew = mode === 'new';
        const nm = h('input', { value: isNew ? '' : st.name, placeholder: t('Durum adı'), autofocus: true, disabled: !isNew });
        const ds = h('input', { value: isNew ? '' : st.desc, placeholder: t('Açıklama (isteğe bağlı)') });
        const pc = propChecks(h, isNew ? DEFAULT_MASK : st.mask);
        const save = () => {
          const name = isNew ? nm.value.trim() : st.name;
          const e = validateName(name); if (e) return err(e);
          if (isNew && getState(doc, name)) return err(t('"{name}" adında durum var — Güncelle ile üzerine yazın', { name }));
          try {
            if (isNew) saveCurrent(name, { desc: ds.value, mask: pc.mask() });
            else { const s = getState(doc, name); s.desc = ds.value; s.mask = pc.mask(); doc.dirty = true; }
          } catch (x) { return err(x.message); }
          selName = name; mode = null; render(); host.renderLayers?.();
          msg(isNew ? t('Katman durumu kaydedildi: {name}', { name }) : t('Katman durumu düzenlendi: {name}', { name }));
        };
        nm.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
        right = h('div', {},
          h('div', { class: 'vc-ls-sec' }, h('h3', {}, isNew ? t('Yeni durum (geçerli katman ayarlarından)') : t('Düzenle: {name}', { name: st.name })),
            h('label', {}, t('Ad'), nm), h('label', {}, t('Açıklama'), ds),
            h('h3', { style: 'margin-top:8px' }, isNew ? t('Kaydedilecek özellikler') : t('Geri yüklenecek özellikler (durum maskesi)')), pc.el,
            isNew ? h('p', { class: 'muted vc-ls-note' }, tn('{n} katmanın durumu ve geçerli katman ({currentLayer}) kaydedilir.', doc.layers.size, { currentLayer: host.editor.currentLayer })) : null,
            h('div', { class: 'vc-ls-btns' }, h('button', { class: 'btn small primary', type: 'button', onclick: save }, t('Kaydet')), h('button', { class: 'btn small', type: 'button', onclick: () => { mode = null; render(); } }, t('Vazgeç')))));
      } else if (mode === 'rename' && st) {
        const nm = h('input', { value: st.name, autofocus: true });
        const ok = () => { try { renameState(doc, st.name, nm.value); selName = nm.value.trim(); mode = null; render(); host.renderLayers?.(); } catch (x) { err(x.message); } };
        nm.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
        right = h('div', { class: 'vc-ls-sec' }, h('h3', {}, t('Yeniden adlandır: {name}', { name: st.name })), nm,
          h('div', { class: 'vc-ls-btns' }, h('button', { class: 'btn small primary', type: 'button', onclick: ok }, t('Uygula')), h('button', { class: 'btn small', type: 'button', onclick: () => { mode = null; render(); } }, t('Vazgeç'))));
      } else if (st) {
        const present = new Set([...doc.layers.keys()].map(layerKey));
        const missing = st.layers.filter((L) => !present.has(layerKey(L.name)));
        const pc = propChecks(h, st.mask, st.mask);
        const offMissing = h('input', { type: 'checkbox' });
        const setCur = h('input', { type: 'checkbox', checked: !!st.current });
        restore = () => {
          if (restoreState(st, { mask: pc.mask(), offMissing: offMissing.checked, setCurrent: setCur.checked })) { resolve(true); close(); }
        };
        const vis = st.layers.filter((L) => !L.off && !L.frozen).length;
        right = h('div', {},
          h('div', { class: 'vc-ls-sec' }, h('h3', {}, st.name),
            st.desc ? h('p', { class: 'muted', style: 'margin:0 0 4px' }, st.desc) : null,
            h('p', { class: 'muted vc-ls-note', style: 'margin:0' }, tn('{n} katman ({vis} görünür){current}{missing}', st.layers.length, { vis, current: st.current ? t(' · geçerli: {current}', { current: st.current }) : '', missing: missing.length ? tn(' · {n} katman çizimde yok', missing.length) : '' })),
            h('details', {}, h('summary', { class: 'muted vc-ls-note' }, t('Katmanlar')),
              h('div', { class: 'vc-ls-lay' }, ...st.layers.map((L) => h('div', { class: 'vc-ls-note', style: present.has(layerKey(L.name)) ? '' : 'opacity:max(.5, var(--dim-min))' },
                `${L.name}: ${L.off ? tc('katman', 'kapalı') : tc('katman', 'açık')}${L.frozen ? t(', dondurulmuş') : ''}${L.locked ? t(', kilitli') : ''}, ${L.color}, ${L.lt || 'CONTINUOUS'}, ${L.lw == null ? t('varsayılan') : numIn(t, L.lw / 100, 2) + ' mm'}${L.transparency ? `, %${L.transparency}` : ''}`))))),
          h('div', { class: 'vc-ls-sec' }, h('h3', {}, t('Geri yüklenecek özellikler')), pc.el,
            h('label', { class: 'chk' }, offMissing, t('Durumda bulunmayan katmanları kapat')),
            h('label', { class: 'chk' }, setCur, t('Geçerli katmanı da geri yükle')),
            h('div', { class: 'vc-ls-btns' }, h('button', { class: 'btn small primary', type: 'button', onclick: () => restore() }, t('Geri yükle')))));
      } else {
        right = h('div', { class: 'vc-ls-sec' }, h('p', { class: 'muted' }, t('Çizimde kayıtlı katman durumu yok. "Yeni…" ile geçerli katman ayarlarını adlandırılmış durum olarak kaydedin ya da hazır elektrik durumlarından birini uygulayın.')));
      }
      const exportLasFile = async (list) => {
        if (!list.length) return err(t('Dışa aktarılacak durum yok'));
        await host.saveBlob(`${list.length === 1 ? list[0].name : 'katman-durumlari'}.las`.replace(/[\\/:*?"<>|]/g, '_'), exportLas(list), 'text/plain', [{ name: t('Katman durumu'), extensions: ['las'] }]);
      };
      const overwrite = h('input', { type: 'checkbox' });
      const importLas = async () => {
        const file = await pickFile('.las,.LAS');
        if (!file) return;
        let got;
        try { got = parseLas(file.text); } catch (x) { return err(t('Okunamadı: {message}', { message: x.message })); }
        if (!got.length) return err(t('Dosyada katman durumu bulunamadı'));
        let n = 0;
        for (const s of got) {
          let name = s.name;
          if (getState(doc, name) && !overwrite.checked) { let k = 2; while (getState(doc, `${s.name} (${k})`)) k++; name = `${s.name} (${k})`; }
          try { saveState(doc, { ...s, name }, { overwrite: true }); n++; selName = name; } catch (x) { err(`${s.name}: ${x.message}`); }
        }
        mode = null; render(); host.renderLayers?.();
        msg(tn('{name}: {n} katman durumu içe aktarıldı', n, { name: file.name }));
      };
      const btn = (label, title, onclick, cls = 'btn small', dis = false) => h('button', { class: cls, type: 'button', title, disabled: dis, onclick }, label);
      body.replaceChildren(
        h('div', { class: 'vc-ls-grid' },
          h('div', {}, list,
            h('div', { class: 'vc-ls-btns' },
              btn(t('Yeni…'), t('Geçerli katman ayarlarını yeni durum olarak kaydet'), () => { mode = 'new'; render(); }),
              btn(t('Güncelle'), t('Seçili durumu geçerli katman ayarlarıyla yeniden kaydet (ad, açıklama ve maske korunur)'), () => {
                try { saveCurrent(st.name, { desc: st.desc, mask: st.mask, overwrite: true }); msg(t('Güncellendi: {name}', { name: st.name })); render(); } catch (x) { err(x.message); }
              }, 'btn small', !st),
              btn(t('Düzenle…'), t('Açıklama ve geri yüklenecek özellikler'), () => { mode = 'edit'; render(); }, 'btn small', !st),
              btn(t('Ad…'), t('Yeniden adlandır'), () => { mode = 'rename'; render(); }, 'btn small', !st),
              btn(t('Sil'), t('Seçili durumu sil'), () => { if (deleteState(doc, st.name)) { msg(t('Silindi: {name}', { name: st.name })); selName = null; mode = null; render(); host.renderLayers?.(); } }, 'btn small danger', !st)),
            h('div', { class: 'vc-ls-btns' },
              btn(t('İçe aktar (.las)…'), t('AutoCAD katman durumu dosyası'), importLas),
              btn(t('Dışa aktar'), t('Seçili durumu .las olarak kaydet'), () => exportLasFile(st ? [st] : []), 'btn small', !st),
              btn(t('Tümünü dışa aktar'), t('Tüm durumları tek .las dosyasına'), () => exportLasFile(listStates(doc)), 'btn small', !states.length)),
            h('label', { class: 'chk' }, overwrite, t('İçe aktarırken aynı adlı durumların üzerine yaz')),
            h('div', { class: 'vc-ls-sec' }, h('h3', {}, t('Hazır elektrik durumları')),
              h('div', { class: 'vc-ls-btns' }, ...PRESETS.map((p) => btn(p.name, p.desc, () => { if (applyPreset(p.key)) { resolve(true); close(); } }))),
              h('p', { class: 'muted vc-ls-note', style: 'margin:6px 0 0' }, t('E-… katman adlarına göre (sembol katmanları: E-PRIZ, E-AYDINLATMA, E-PANO, E-ZAYIF-AKIM…). Ctrl+Z ile geri alınır.')))),
          right));
      body.querySelector('[autofocus]')?.focus();
    };
    render();
    f.append(h('h2', {}, t('Katman durumları (LAYERSTATE)')), body,
      h('p', { class: 'muted vc-ls-note' }, t('Durumlar çizimle birlikte .vcad ve DXF 2004 (ACAD_LAYERSTATES) içinde saklanır. Geri yükleme tek adımda Ctrl+Z ile geri alınır.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  }).then(() => host.editor.canvas?.focus?.());
}

// ---------------- Filtre yöneticisi ----------------
function filterManager() {
  const host = H(); if (!host) return;
  injectStyle();
  const { h } = host, doc = mdoc();
  let edit = null; // {orig: ad|null, f: filtre}
  openSized(host, (f, resolve, close) => {
    f.classList.add('vc-ls');
    f.addEventListener('submit', (ev) => ev.preventDefault());
    const body = h('div');
    const err = (m) => host.toast(m, true);
    const tri = (v) => { const s = h('select', {}, h('option', { value: '' }, t('Önemsiz')), h('option', { value: '1' }, t('Evet')), h('option', { value: '0' }, t('Hayır'))); s.value = v === true ? '1' : v === false ? '0' : ''; return s; };
    const triVal = (s) => (s.value === '1' ? true : s.value === '0' ? false : null);
    const render = () => {
      const list = filtersOf(doc);
      const rows = list.map((x) => h('div', { style: 'display:flex;align-items:center;gap:6px;margin:2px 0' },
        h('span', { style: 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis' }, t('{kind}: {name}{inv}', { kind: x.type === 'group' ? t('▣ Grup') : t('⚲ Özellik'), name: x.name, inv: x.invert ? t(' (ters)') : '' })),
        h('button', { class: 'btn small', type: 'button', onclick: () => { activeFilter = 'u:' + x.name; host.renderLayers?.(); resolve(true); close(); } }, t('Uygula')),
        h('button', { class: 'btn small', type: 'button', onclick: () => { edit = { orig: x.name, f: structuredClone(x) }; render(); } }, t('Düzenle')),
        h('button', { class: 'btn small danger', type: 'button', onclick: () => { deleteFilter(doc, x.name); if (activeFilter === 'u:' + x.name) activeFilter = ''; render(); host.renderLayers?.(); } }, t('Sil'))));
      let form = null;
      if (edit) {
        const F = edit.f;
        const nm = h('input', { value: F.name || '', placeholder: t('Filtre adı'), autofocus: true });
        const inv = h('input', { type: 'checkbox', checked: !!F.invert });
        let collect;
        if (F.type === 'group') {
          const chosen = new Set((F.layers || []).map(layerKey));
          const q = h('input', { placeholder: t('Katman ara…') });
          const box = h('div', { class: 'vc-ls-lay' });
          const cbs = [];
          const names = [...doc.layers.keys()].sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }));
          for (const n of names) { const cb = h('input', { type: 'checkbox', checked: chosen.has(layerKey(n)) }); cbs.push([n, cb]); box.append(h('label', { class: 'chk', 'data-n': n }, cb, n)); }
          // çizimde artık olmayan üyeler korunur
          const gone = (F.layers || []).filter((n) => !doc.layers.has(n) && !names.some((x) => layerKey(x) === layerKey(n)));
          q.addEventListener('input', () => { const qv = q.value.toLocaleLowerCase('tr'); for (const el of box.children) el.style.display = !qv || el.dataset.n.toLocaleLowerCase('tr').includes(qv) ? '' : 'none'; });
          const fromSel = h('button', { class: 'btn small', type: 'button', title: t('Seçili nesnelerin katmanlarını işaretle'), onclick: () => {
            const ls = new Set([...host.editor.sel].map((id) => host.editor.doc.items.get(id)?.e.layer).filter(Boolean));
            if (!ls.size) return err(t('Önce nesne seçin'));
            for (const [n, cb] of cbs) if (ls.has(n)) cb.checked = true;
          } }, t('Seçimden ekle'));
          collect = () => ({ type: 'group', name: nm.value, invert: inv.checked, layers: [...cbs.filter(([, cb]) => cb.checked).map(([n]) => n), ...gone] });
          form = h('div', { class: 'vc-ls-sec' }, h('h3', {}, edit.orig ? t('Grup filtresi: {orig}', { orig: edit.orig }) : t('Yeni grup filtresi')), h('label', {}, t('Ad'), nm),
            h('div', { class: 'layer-tools', style: 'margin-top:6px' }, q, fromSel), box, gone.length ? h('p', { class: 'muted vc-ls-note' }, tn('Çizimde olmayan {n} üye korunur.', gone.length)) : null);
        } else {
          const r = F.rules || {};
          const i = (k, ph, title) => h('input', { value: r[k] || '', placeholder: ph, title });
          const fName = i('name', 'E-PANO*,E-PRIZ*', t('Ad deseni (AutoCAD joker: * ? # @ . [..] ~ ,)')), fColor = i('color', '1,3,#ff8000', t('ACI numarası ya da #onaltılı, virgülle'));
          const fLt = i('lt', 'DASHED,HIDDEN*', t('Çizgi tipi deseni')), fLw = i('lw', t('0.25 ya da varsayılan'), t('Çizgi kalınlığı (mm)')), fTr = i('transparency', '>=50', t('Saydamlık %: 0, >=50, <>0…'));
          const fOn = tri(r.on), fFr = tri(r.frozen), fLk = tri(r.locked), fUs = tri(r.used), fPl = tri(r.plot), fDs = i('desc', '*', t('Açıklama deseni (AutoCAD joker: * ? # @ . [..] ~ ,)'));
          collect = () => ({ type: 'prop', name: nm.value, invert: inv.checked, rules: { name: fName.value, color: fColor.value, lt: fLt.value, lw: fLw.value, transparency: fTr.value, on: triVal(fOn), frozen: triVal(fFr), locked: triVal(fLk), used: triVal(fUs), plot: triVal(fPl), desc: fDs.value } });
          form = h('div', { class: 'vc-ls-sec' }, h('h3', {}, edit.orig ? t('Özellik filtresi: {orig}', { orig: edit.orig }) : t('Yeni özellik filtresi')), h('label', {}, t('Ad'), nm),
            h('div', { class: 'row' }, h('label', {}, t('Katman adı'), fName), h('label', {}, t('Renk'), fColor)),
            h('div', { class: 'row' }, h('label', {}, t('Çizgi tipi'), fLt), h('label', {}, t('Kalınlık'), fLw), h('label', {}, t('Saydamlık'), fTr)),
            h('div', { class: 'row' }, h('label', {}, t('Açık'), fOn), h('label', {}, t('Dondurulmuş'), fFr), h('label', {}, tc('katman', 'Kilitli'), fLk), h('label', {}, t('Çizdir'), fPl), h('label', {}, tc('katman', 'Kullanılan'), fUs)),
            h('label', {}, t('Açıklama'), fDs),
            h('p', { class: 'muted vc-ls-note' }, t('Boş alanlar koşul değildir; dolu koşulların hepsi sağlanmalıdır (VE). Ad deseninde virgül VEYA, ~ DEĞİL anlamındadır.')));
        }
        form.append(h('label', { class: 'chk' }, inv, t('Filtreyi ters çevir')),
          h('div', { class: 'vc-ls-btns' },
            h('button', { class: 'btn small primary', type: 'button', onclick: () => {
              try {
                const saved = saveFilter(doc, collect(), edit.orig);
                if (edit.orig && activeFilter === 'u:' + edit.orig) activeFilter = 'u:' + saved.name;
                edit = null; render(); host.renderLayers?.();
              } catch (x) { err(x.message); }
            } }, t('Kaydet')),
            h('button', { class: 'btn small', type: 'button', onclick: () => { edit = null; render(); } }, t('Vazgeç'))));
      }
      body.replaceChildren(
        rows.length ? h('div', {}, ...rows) : h('p', { class: 'muted' }, t('Kullanıcı filtresi yok. Hazır filtreler (kullanılan, elektrik E-*, altlık, kapalı/dondurulmuş) Katmanlar sekmesindeki listededir.')),
        h('div', { class: 'vc-ls-btns' },
          h('button', { class: 'btn small', type: 'button', onclick: () => { edit = { orig: null, f: { type: 'prop', name: '', rules: {} } }; render(); } }, t('Yeni özellik filtresi')),
          h('button', { class: 'btn small', type: 'button', onclick: () => { edit = { orig: null, f: { type: 'group', name: '', layers: [] } }; render(); } }, t('Yeni grup filtresi')),
          activeFilter ? h('button', { class: 'btn small', type: 'button', onclick: () => { activeFilter = ''; host.renderLayers?.(); render(); } }, t('Filtreyi kaldır')) : null),
        form || '');
      body.querySelector('[autofocus]')?.focus();
    };
    render();
    f.append(h('h2', {}, t('Katman filtreleri')), body,
      h('p', { class: 'muted vc-ls-note' }, t('Filtreler çizimle birlikte .vcad dosyasında saklanır; yalnız Katmanlar sekmesindeki listeyi süzer (katmanları kapatmaz).')),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  }).then(() => host.editor.canvas?.focus?.());
}

// ---------------- -LAYERSTATE (komut satırı) ----------------
const up = (s) => String(s).trim().toLocaleUpperCase('tr-TR').replace(/İ/g, 'I');
const OPT = {
  list: /^(\?|LISTE)$/,
  save: /^(S|K|SAVE|KAYDET)$/,
  restore: /^(R|G|RESTORE|GERI|GERIYUKLE|GERI YUKLE)$/,
  del: /^(D|SI|DELETE|SIL)$/,
  name: /^(N|A|NAME|AD|YENIDENADLANDIR)$/,
  preset: /^(H|P|HAZIR|PRESET)$/,
};
function layerStateTool(ed) {
  const MAIN = t('-KATMANDURUM — Seçenek [?/Kaydet(S)/Geri yükle(R)/Sil(D)/Ad(N)/Hazır(H)]');
  const tool = {
    step: 'main', op: null, old: null,
    prompt: MAIN,
    get spaces() { return tool.step === 'newname' || (tool.step === 'name' && tool.op !== 'preset'); }, // Ü1.1: durum adında Boşluk = metin
    onValue(s) {
      const v = up(s), raw = String(s).trim();
      if (tool.step === 'main') {
        if (OPT.list.test(v)) {
          const st = listStates(mdoc());
          msg(st.length ? t('Katman durumları ({length}): {list} — hazır: {presets}', { length: st.length, list: st.map((x) => x.name).join(', '), presets: PRESETS.map((p) => p.name).join(', ') }) : t('Kayıtlı katman durumu yok — hazır: {presets}', { presets: PRESETS.map((p) => p.name).join(', ') }));
          return true;
        }
        for (const op of ['save', 'restore', 'del', 'name', 'preset']) {
          if (OPT[op].test(v)) {
            tool.op = op; tool.step = 'name';
            ed.setPrompt({ save: t('Kaydedilecek durumun adı'), restore: t('Geri yüklenecek durumun adı'), del: t('Silinecek durumun adı'), name: t('Yeniden adlandırılacak durumun adı'), preset: t('Hazır durum [{keys}]', { keys: PRESETS.map((p) => p.key).join('/') }) }[op]);
            return true;
          }
        }
        return false;
      }
      if (tool.step === 'name') {
        if (!raw) return false;
        const doc = mdoc();
        try {
          if (tool.op === 'save') {
            const ow = !!getState(doc, raw);
            saveCurrent(raw, { overwrite: true });
            ed.finishTool(ow ? t('Katman durumu güncellendi: {raw}', { raw }) : t('Katman durumu kaydedildi: {raw}', { raw })); return true;
          }
          if (tool.op === 'restore') { ed.finishTool(); restoreNamed(raw); return true; }
          if (tool.op === 'preset') { ed.finishTool(); applyPreset(raw); return true; }
          if (tool.op === 'del') { const ok = deleteState(doc, raw); ed.finishTool(ok ? t('Silindi: {raw}', { raw }) : t('"{raw}" katman durumu yok', { raw })); return true; }
          if (tool.op === 'name') {
            if (!getState(doc, raw)) { msg(t('"{raw}" katman durumu yok', { raw }), true); return true; }
            tool.old = raw; tool.step = 'newname'; ed.setPrompt(t('"{raw}" için yeni ad', { raw })); return true;
          }
        } catch (x) { msg(x.message, true); return true; }
      }
      if (tool.step === 'newname') {
        if (!raw) return false;
        try { renameState(mdoc(), tool.old, raw); ed.finishTool(t('Yeniden adlandırıldı: {old} → {raw}', { old: tool.old, raw })); } catch (x) { msg(x.message, true); }
        return true;
      }
      return false;
    },
    finish() { ed.finishTool(); },
  };
  return tool;
}
