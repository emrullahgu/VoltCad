// Ü3.6 — QSELECT (hızlı seçim penceresi) ve SELECTSIMILAR (benzerini seç). Saf mantık: src/props/qselect.js ·
// ayrıntı: docs/features/ozellikler.md
import { registerCommand, registerAction, registerTool, registerSysvar, getHost, getSysvar, setSysvar } from '../ext-api.js';
import { t, tn } from '../i18n.js';
import { promptTool } from '../prompt.js';
import { editorCtx } from '../props/registry.js';
import { pickMany, pickPreview } from '../props/picker.js';
import { fieldControl } from '../props/ui.js';
import { common } from '../props/model.js';
import { operatorsFor, scopeIds, typesIn, qprops, qselect, similarIds, SIMILAR_BITS, SIMILAR_DEFAULT } from '../props/qselect.js';

const say = (ed, m, err = false) => ed.app?.message?.(m, err);
export function setSelection(ed, ids) {
  ed.sel.clear();
  for (const id of ids) ed.sel.add(id);
  ed.selectionChanged();
}

// ------------------------------------------------------------------ QSELECT
const last = { scope: 'all', type: '', prop: 'color', op: '=', include: true, append: false }; // oturum boyunca (AutoCAD gibi)
registerCommand(['QSELECT', 'HIZLISEC'], 'qselect'); // çekirdek takma adları da aynı ada gider (editor.js COMMANDS)
registerAction('qselect', (ed) => { openQselect(ed); });

export function openQselect(ed, keep = null) {
  const H = getHost();
  if (!H?.openDlg) return null;
  if (!scopeIds(ed.doc, [], 'all').length) { say(ed, t('QSELECT için çizimde en az bir nesne olmalı.'), true); return null; }
  const S = { ...last, ...keep }, { h } = H, doc = ed.doc, ctx = editorCtx(ed);
  if (!keep) S.scope = 'sel'; // AutoCAD: seçim varken varsayılan kapsam geçerli seçimdir
  if (!ed.sel.size) S.scope = 'all';
  return H.openDlg((f, resolve, close) => {
    const scopeSel = h('select', { 'aria-label': t('Uygulanacak yer') }), typeSel = h('select', { 'aria-label': t('Nesne türü') });
    const propSel = h('select', { size: '8', 'aria-label': t('Özellikler') }), opSel = h('select', { 'aria-label': t('İşleç') }), valBox = h('div');
    const radio = (on) => h('input', { type: 'radio', name: 'vc-qs-inc', style: 'width:auto', checked: on });
    const inc = radio(S.include), exc = radio(!S.include);
    const app = h('input', { type: 'checkbox', style: 'width:auto', checked: S.append });
    const pickBtn = h('button', { type: 'button', class: 'btn small', onclick: () => { resolve('pick'); close(); } }, t('Nesne seç…'));
    let ids = [], defs = [], bad = false;
    /** Listeyi doldurur; geçerli değer yoksa ilk öğe. Dönüş: seçilen değer */
    const fill = (sel, list, cur) => {
      const v = list.some(([k]) => k === cur) ? cur : list[0]?.[0];
      sel.replaceChildren(...list.map(([k, l]) => h('option', { value: k, selected: k === v }, l)));
      return v;
    };
    const drawValue = () => {
      const def = defs.find((d) => d.key === S.prop);
      bad = false;
      S.op = fill(opSel, operatorsFor(def), S.op);
      if (!def || S.op === 'all') { valBox.replaceChildren(h('input', { type: 'text', disabled: true, 'aria-label': t('Değer') })); return; }
      const d = S.op === '*' || def.kind === 'mtext' ? { ...def, kind: 'text' } : def; // joker ve çok satırlı metin: tek satır
      const vkey = `${S.type}/${def.key}/${d.kind}`, ents = ids.map((id) => doc.items.get(id).e).filter((e) => !S.type || e.type === S.type);
      if (S.vkey !== vkey) { // yeni özellik: kapsamın ortak değeri, yoksa ilk nesneninki
        const get = (e) => (def.qget || def.get)(e, ctx), c = common(ents.slice(0, 2000), get);
        S.value = S.op === '*' ? '*' : c.value !== undefined ? c.value : c.none ? 0 : get(ents[0]);
        if (Number.isNaN(S.value)) S.value = 0;
        S.vkey = vkey;
      }
      valBox.replaceChildren(fieldControl(H, d, { value: S.value }, { doc, sample: ents[0], ctx,
        onChange: (v) => { S.value = v; bad = false; if (d.kind === 'color') drawValue(); }, onBad: (quiet) => { if (quiet === true) drawValue(); else bad = true; } }));
    };
    const drawProps = () => { defs = qprops(doc, ids, S.type); S.prop = fill(propSel, defs.map((d) => [d.key, d.label]), S.prop); drawValue(); };
    const drawAll = () => {
      scopeSel.disabled = pickBtn.disabled = S.append; // ekleme: kapsam bütün çizim (AutoCAD)
      S.scope = fill(scopeSel, [['all', t('Bütün çizim')], ...(ed.sel.size ? [['sel', t('Geçerli seçim')]] : [])], S.append ? 'all' : S.scope);
      ids = scopeIds(doc, ed.sel, S.scope);
      S.type = fill(typeSel, [['', t('Çoklu')], ...typesIn(doc, ids).map((x) => [x.type, x.label])], S.type);
      drawProps();
    };
    scopeSel.addEventListener('change', () => { S.scope = scopeSel.value; drawAll(); });
    typeSel.addEventListener('change', () => { S.type = typeSel.value; drawProps(); });
    propSel.addEventListener('change', () => { S.prop = propSel.value; drawValue(); });
    opSel.addEventListener('change', () => { S.op = opSel.value; drawValue(); });
    app.addEventListener('change', () => { S.append = app.checked; drawAll(); });
    f.addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (bad) { H.toast(t('Geçersiz değer: {label}', { label: t('Değer') }), true); return; }
      S.include = inc.checked;
      let out;
      try { out = qselect(doc, ed.sel, S, ctx); } catch (err) { H.toast(err.message, true); return; }
      Object.assign(last, S);
      resolve(out); close();
    });
    drawAll();
    f.append(h('h2', {}, t('Hızlı seçim (QSELECT)')),
      h('div', { class: 'prop-grid' },
        h('label', {}, t('Uygulanacak yer')), h('div', { class: 'row' }, scopeSel, pickBtn),
        h('label', {}, t('Nesne türü')), typeSel, h('label', {}, t('Özellikler')), propSel,
        h('label', {}, t('İşleç')), opSel, h('label', {}, t('Değer')), valBox,
        h('label', {}, t('Nasıl uygulanacak')), h('div', {}, h('label', { class: 'chk' }, inc, t('Yeni seçim kümesine dahil et')), h('label', { class: 'chk' }, exc, t('Yeni seçim kümesinden hariç tut')))),
      h('label', { class: 'chk' }, app, t('Geçerli seçim kümesine ekle')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'submit' }, t('Tamam'))));
  }).then(async (r) => {
    if (r === 'pick') {
      const ids = await ed.askSelection(t('Nesneleri seçin, ardından Enter’a basın (Esc: iptal)'));
      if (ids?.length) setSelection(ed, ids);
      return openQselect(ed, { ...S, scope: 'sel' });
    }
    if (!Array.isArray(r)) return null;
    setSelection(ed, r);
    say(ed, tn('{n} öğe seçildi.', r.length));
    return r;
  });
}

// ------------------------------------------------------------------ SELECTSIMILAR
registerSysvar('SELECTSIMILARMODE', { type: 'int', init: SIMILAR_DEFAULT, min: 0, max: 255, scope: 'registry', desc: t('SELECTSIMILAR ölçütleri: 1 renk, 2 katman, 4 çizgi tipi, 8 çizgi tipi ölçeği, 16 çizgi kalınlığı, 32 çizdirme stili, 64 nesne stili, 128 ad') });
export function selectSimilar(ed, seeds) {
  const ids = similarIds(ed.doc, seeds, getSysvar('SELECTSIMILARMODE', SIMILAR_DEFAULT));
  setSelection(ed, [...new Set([...seeds, ...ids])]);
  say(ed, tn('{n} öğe seçildi.', ed.sel.size));
}
/** Ayarlar penceresi (hangi özellikler eşleşince benzer sayılır) */
export function similarSettings() {
  const H = getHost();
  if (!H?.openDlg) return Promise.resolve(null);
  const { h } = H, mode = getSysvar('SELECTSIMILARMODE', SIMILAR_DEFAULT);
  return H.openDlg((f, resolve, close) => {
    const boxes = SIMILAR_BITS.map(([b, l]) => [b, h('input', { type: 'checkbox', style: 'width:auto', checked: !!(mode & b) }), l]);
    f.addEventListener('submit', (ev) => { ev.preventDefault(); const v = boxes.reduce((m, [b, c]) => m | (c.checked ? b : 0), 0); setSysvar('SELECTSIMILARMODE', v); resolve(v); close(); });
    f.append(h('h2', {}, t('Benzerini seç — ayarlar')), h('p', { class: 'muted' }, t('Aynı türdeki nesneler şu özellikleri de eşleşiyorsa benzer sayılır:')),
      ...boxes.map(([, c, l]) => h('label', { class: 'chk' }, c, l)),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'submit' }, t('Tamam'))));
  });
}
registerCommand(['SELECTSIMILAR', 'BENZERSEC', 'BENZERİNİSEÇ'], 'selectsimilar');
registerAction('selectsimilar', (ed) => {
  const ids = [...ed.sel].filter((id) => ed.doc.items.has(id));
  if (ids.length) selectSimilar(ed, ids); else ed.run('selectsimilarpick'); // önceden seçim varsa hemen uygulanır
});
registerTool('selectsimilarpick', (ed) => {
  let z = null;
  const ask = () => pickMany(ed, z, {
    title: 'SELECTSIMILAR', text: t('Nesneleri seçin'), keywords: [{ key: 'SEttings', tr: 'Ayarlar', id: 'settings', alias: ['S'] }],
    onKeyword: () => { similarSettings().then(() => { if (ed.tool === z) ask(); }); return true; },
    onDone: (ids) => { ed.finishTool(); if (ids.length) selectSimilar(ed, ids); },
  });
  return promptTool(ed, { start: (x) => { z = x; ask(); }, preview: pickPreview(() => z) });
});
