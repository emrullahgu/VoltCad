// R6 — FILTER (FI): birden çok ölçütle nesne seçimi (VE / VEYA / DEĞİL), adlandırılmış süzgeçler. Saf mantık:
// src/props/filterlist.js · belge: docs/features/ozellikler.md
import { registerCommand, registerAction, registerMenuItem, getHost } from '../ext-api.js';
import { t, tn } from '../i18n.js';
import { editorCtx } from '../props/registry.js';
import { fieldControl } from '../props/ui.js';
import { operatorsFor, scopeIds, typesIn, qprops } from '../props/qselect.js';
import { GROUPS, parseList, filterIds, itemText, savedFilters, storeFilters } from '../props/filterlist.js';
import { enterRuns } from '../ui/dialogs.js';

const say = (ed, m, err = false) => ed.app?.message?.(m, err);
let list = []; // oturum boyunca (AutoCAD gibi)

registerCommand(['FILTER', 'SUZGEC'], 'filter');
registerAction('filter', (ed) => openFilter(ed));

export async function openFilter(ed) {
  const H = getHost();
  if (!H?.openDlg) return null;
  const doc = ed.doc, ctx = editorCtx(ed), ids = scopeIds(doc, [], 'all'), { h } = H;
  if (!ids.length) { say(ed, t('Çizimde seçilebilir nesne yok.'), true); return null; }
  const S = { type: '', prop: '', op: '=', value: null, at: -1 };
  const dlg = H.$?.('#dlg');
  dlg?.classList.add('wide');
  let out;
  try {
    out = await H.openDlg((f, resolve, close) => {
      const box = h('select', { size: '9', 'aria-label': t('Süzgeç listesi'), style: 'width:100%', onchange: () => { S.at = box.selectedIndex; } });
      const draw = () => {
        let ind = 0;
        box.replaceChildren(...list.map((x, i) => { if (x.k === ')') ind--; const s = ' '.repeat(Math.max(0, ind) * 4) + itemText(x, doc); if (x.k === '(') ind++; return h('option', { selected: i === S.at }, s); }));
      };
      const typeSel = h('select', { 'aria-label': t('Nesne türü') }, h('option', { value: '' }, t('Bütün türler')), ...typesIn(doc, ids).map((x) => h('option', { value: x.type }, x.label)));
      const propSel = h('select', { 'aria-label': t('Özellikler') }), opSel = h('select', { 'aria-label': t('İşleç') }), valBox = h('span');
      let defs = [], bad = false;
      const drawValue = () => {
        const d0 = defs.find((d) => d.key === S.prop);
        bad = false;
        const ops = d0 ? operatorsFor(d0).filter(([k]) => k !== 'all') : [];
        if (!ops.some(([k]) => k === S.op)) S.op = ops[0]?.[0] || '=';
        opSel.replaceChildren(...ops.map(([k, l]) => h('option', { value: k, selected: k === S.op }, l)));
        if (!d0) { valBox.replaceChildren(); return; }
        const d = S.op === '*' || d0.kind === 'mtext' ? { ...d0, kind: 'text' } : d0;
        const first = doc.items.get(ids.find((id) => !S.type || doc.items.get(id).e.type === S.type)).e;
        const key = `${S.type}/${S.prop}/${d.kind}`;
        if (S.key !== key) { S.key = key; try { S.value = S.op === '*' ? '*' : (d0.qget || d0.get)(first, ctx); } catch { S.value = 0; } if (Number.isNaN(S.value)) S.value = 0; }
        valBox.replaceChildren(fieldControl(H, d, { value: S.value }, { doc, sample: first, ctx, onChange: (v) => { S.value = v; bad = false; if (d.kind === 'color') drawValue(); }, onBad: (q) => { if (q === true) drawValue(); else bad = true; } }));
      };
      const drawProps = () => {
        defs = qprops(doc, ids, S.type);
        if (!defs.some((d) => d.key === S.prop)) S.prop = S.type ? '' : defs[0]?.key || '';
        propSel.replaceChildren(...(S.type ? [h('option', { value: '', selected: !S.prop }, t('(yalnız tür)'))] : []), ...defs.map((d) => h('option', { value: d.key, selected: d.key === S.prop }, d.label)));
        drawValue();
      };
      typeSel.addEventListener('change', () => { S.type = typeSel.value; drawProps(); });
      propSel.addEventListener('change', () => { S.prop = propSel.value; drawValue(); });
      opSel.addEventListener('change', () => { S.op = opSel.value; drawValue(); });
      const btn = (label, fn, cls = 'btn small') => h('button', { type: 'button', class: cls, onclick: fn }, label);
      const crit = () => { if (bad) { H.toast(t('Geçersiz değer: {label}', { label: t('Değer') }), true); return null; } return { k: 'c', type: S.type, prop: S.prop, ...(S.prop ? { op: S.op, value: S.value } : {}) }; };
      const put = (x) => { if (!x) return; S.at = S.at >= 0 ? S.at + 1 : list.length; list.splice(S.at, 0, x); draw(); };
      const saved = savedFilters();
      const nameSel = h('select', { 'aria-label': t('Kayıtlı süzgeçler') });
      const drawSaved = (cur = '') => nameSel.replaceChildren(h('option', { value: '' }, t('(kayıtlı süzgeç)')), ...[...saved.keys()].map((n) => h('option', { value: n, selected: n === cur }, n)));
      nameSel.addEventListener('change', () => { const l = saved.get(nameSel.value); if (l) { list = structuredClone(l); S.at = -1; draw(); } });
      const nm = h('input', { type: 'text', placeholder: t('Süzgeç adı'), 'aria-label': t('Süzgeç adı') });
      const save = () => {
        const n = nm.value.trim();
        if (!n) { H.toast(t('Ad boş olamaz'), true); return; }
        try { if (!parseList(list).kids.length) throw new Error(t('Süzgeç listesi boş.')); } catch (err) { H.toast(err.message, true); return; }
        saved.set(n, structuredClone(list)); storeFilters(saved); drawSaved(n);
      };
      enterRuns(save, nm);
      const apply = (scope) => { let r; try { r = filterIds(doc, ed.sel, list, scope, ctx); } catch (err) { H.toast(err.message, true); return; } resolve(r); close(); };
      draw(); drawProps(); drawSaved();
      f.append(h('h2', {}, t('Nesne seçim süzgeçleri (FILTER)')), box,
        h('div', { class: 'row' }, btn(t('Satırı sil'), () => { if (S.at < 0 || S.at >= list.length) return; list.splice(S.at, 1); S.at = Math.min(S.at, list.length - 1); draw(); }), btn(t('Listeyi temizle'), () => { list = []; S.at = -1; draw(); }),
          ...GROUPS.map(([k, l]) => btn(`${l} (`, () => put({ k: '(', op: k }))), btn(') ' + t('grup sonu'), () => put({ k: ')' }))),
        h('div', { class: 'prop-grid' }, h('label', {}, t('Nesne türü')), typeSel, h('label', {}, t('Özellikler')), propSel, h('label', {}, t('İşleç')), opSel, h('label', {}, t('Değer')), valBox),
        h('div', { class: 'row' }, btn(t('Listeye ekle'), () => put(crit())), btn(t('Seçili satırla değiştir'), () => { const x = crit(); if (x && list[S.at]?.k === 'c') { list[S.at] = x; draw(); } })),
        h('div', { class: 'row' }, nameSel, nm, btn(t('Kaydet'), save), btn(t('Kayıtlıyı sil'), () => { if (saved.delete(nameSel.value)) { storeFilters(saved); drawSaved(); } })),
        h('p', { class: 'muted' }, t('Gruba alınmayan ölçütlerin hepsi birlikte aranır (VE).')),
        h('div', { class: 'actions' }, btn(t('İptal'), () => { resolve(null); close(); }, 'btn'), ...(ed.sel.size ? [btn(t('Seçim içinde uygula'), () => apply('sel'), 'btn')] : []), btn(t('Bütün çizime uygula'), () => apply('all'), 'btn primary')));
    });
  } finally { dlg?.classList.remove('wide'); }
  if (!Array.isArray(out)) return null;
  ed.sel.clear();
  for (const id of out) ed.sel.add(id);
  ed.selectionChanged();
  say(ed, tn('{n} öğe seçildi.', out.length));
  return out;
}
registerMenuItem({ label: t('Seçim süzgeci (FILTER)…'), cmd: 'FILTER', run: () => getHost().editor.run('FILTER') });
