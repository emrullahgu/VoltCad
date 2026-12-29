// VIEW (V) / -VIEW / VIEWGO: adlandırılmış görünümler. Mantık: src/views.js · Belge: docs/features/komut-denetimi.md
// Kalıcılık: .vcad (registerNativeHook 'views') ve DXF VIEW tablosu (yazıcı sonlandırıcısı + kaynak yama, src/dxf/patchwriter.js).
import { registerCommand, registerAction, registerTool, registerMenuItem, registerNativeHook, registerLoadHook, registerDxfFinalizer, getHost } from '../ext-api.js';
import { t, tn, tc, numIn } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { linePath } from '../editor.js';
import { viewsOf, viewKey, sanitizeView, validViewName, isPlanView, viewBox, viewRecord } from '../views.js';
import { keptViews } from '../dxf/styledicts.js';
import { enterRuns } from '../ui/dialogs.js';
import { putTable } from '../tablemerge.js';

export const VW = {
  list: { key: '?', tr: '?', id: 'list' }, delete: { key: 'Delete', tr: 'siL' }, restore: { key: 'Restore', tr: 'Geri çağır' },
  save: { key: 'Save', tr: 'Kaydet' }, window: { key: 'Window', tr: 'Pencere' }, yes: { key: 'Yes', tr: 'Evet' }, no: { key: 'No', tr: 'Hayır' },
};
export const VW_SETS = [[VW.list, VW.delete, VW.restore, VW.save, VW.window], [VW.yes, VW.no]];

const rootDoc = (ed) => { const md = getHost()?.modelDoc; return md && (ed.doc === md || ed.r?.layout || md.blocks === ed.doc.blocks) ? md : ed.doc; };
const inPaper = (ed) => !!ed.r?.layout && ed.doc !== getHost()?.modelDoc;

registerNativeHook({
  key: 'views',
  save: (doc) => (doc?.views instanceof Map && doc.views.size ? { v: 1, list: [...doc.views.values()] } : undefined),
  load: (doc, data) => { if (doc) doc.views = new Map((Array.isArray(data?.list) ? data.list : []).map(sanitizeView).filter(Boolean).map((v) => [viewKey(v.name), v])); },
});
registerLoadHook((db, doc) => { doc.views = new Map((db?.x2?.views || []).map(sanitizeView).filter(Boolean).map((v) => [viewKey(v.name), v])); });
registerDxfFinalizer((w) => {
  const vs = [...(w.doc?.views?.values?.() || [])];
  if (!vs.length) return;
  const own = w.tableRange('VIEW').h, have = keptViews(w); // değişmeyen kaynak kaydı özgün gövdesiyle yazılır (src/dxf/styledicts.js)
  w.addRecords('VIEW', vs.filter((v) => !have.has(viewKey(v.name))).map((v) => viewRecord(v, w.H(), own, w.num, w.enc)));
});

/** Görünüm tablosunu değiştirir (tek geri alma adımı); next null: sil */
export function setView(doc, name, next, label, lead = doc) {
  const k = viewKey(name), was = viewsOf(doc).get(k) ?? null;
  const put = (v) => { if (v) viewsOf(doc).set(k, v); else viewsOf(doc).delete(k); };
  put(next);
  lead.commit(label, [], { undo: () => put(was), redo: () => put(next) }); // paftada adım etkin sekmeye yazılır: U orada geri alır
  if (lead !== doc) doc.dirty = true;
}

export function saveCurrentView(ed, name, box = null) {
  const n = validViewName(name), r = ed.r;
  if (!n) { ed.app.message(t('Geçersiz görünüm adı: {name}', { name: String(name ?? '') }), true); return null; }
  const b = box || [r.view.cx - r.W / 2 / r.view.s, r.view.cy - r.H / 2 / r.view.s, r.view.cx + r.W / 2 / r.view.s, r.view.cy + r.H / 2 / r.view.s];
  const v = sanitizeView({ name: n, paper: inPaper(ed), cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2, w: Math.abs(b[2] - b[0]), h: Math.abs(b[3] - b[1]) });
  if (!v) { ed.app.message(t('Görünüm penceresi boş olamaz'), true); return null; }
  setView(rootDoc(ed), n, v, t('Görünüm kaydet'), ed.doc);
  ed.app.message(t('Görünüm kaydedildi: {name}', { name: n }));
  return v;
}

export function restoreView(ed, name) {
  const v = viewsOf(rootDoc(ed)).get(viewKey(name));
  const fail = (m) => { ed.app.message(m, true); return false; };
  if (!v) return fail(t('Görünüm bulunamadı: {name}', { name }));
  if (v.paper !== inPaper(ed)) return fail(v.paper ? t('Bu görünüm paftada kaydedilmiş; önce paftaya geçin') : t('Bu görünüm model alanında kaydedilmiş; önce Model sekmesine geçin'));
  if (!isPlanView(v)) return fail(t('3B ya da döndürülmüş görünüm 2B tuvalde geri çağrılamaz: {name}', { name: v.name }));
  ed.pushView?.();
  ed.r.zoomBox(viewBox(v), 0);
  ed.app.message(t('Geçerli görünüm: {name}', { name: v.name }));
  return true;
}

export function viewListText(doc) {
  const f = (n) => String(+n.toFixed(4)), l = [...viewsOf(doc).values()].sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  if (!l.length) return t('Kayıtlı görünüm yok');
  return l.map((v) => `${v.name}  —  ${v.paper ? t('Pafta') : tc('sekme', 'Model')}  ${t('merkez')} ${f(v.target[0] + v.cx)}, ${f(v.target[1] + v.cy)}  ${f(v.w)} × ${f(v.h)}`).join('\n');
}

export function viewTool(ed) {
  const title = '-VIEW', doc = rootDoc(ed);
  let tl, a = null;
  const ask = (text, o) => prompt(ed, tl, text, { title, ...o });
  const name = (text, fn) => ask(text, { inputKind: 'string', spaces: true, onEnter: () => ed.finishTool(), onValue: (s) => { fn(String(s).trim()); return true; } });
  /** Aynı adlı görünüm varsa sorar */
  const over = (n, go) => {
    if (!validViewName(n)) { ed.finishTool(); ed.app.message(t('Geçersiz görünüm adı: {name}', { name: n }), true); return; }
    if (!viewsOf(doc).has(viewKey(n))) { go(); return; }
    ask(t('"{name}" adlı görünüm var. Değiştirilsin mi?', { name: n }), { inputKind: 'keyword', keywords: VW_SETS[1], default: 'no', onKeyword: (k) => { if (k === 'yes') go(); else ed.finishTool(); } });
  };
  const run = {
    list: () => { const s = viewListText(doc); if (!ed.app.showText?.(t('Görünümler'), s)) ed.app.message(s); ed.finishTool(); },
    delete: () => name(t('Silinecek görünüm adları (virgülle ayırın)'), (s) => {
      const l = s.split(',').map((x) => x.trim()).filter((x) => viewsOf(doc).has(viewKey(x)));
      for (const x of l) setView(doc, x, null, t('Görünüm sil'), ed.doc);
      ed.finishTool(l.length ? tn('{n} görünüm silindi', l.length) : t('Görünüm bulunamadı: {name}', { name: s }));
    }),
    restore: () => name(t('Geri çağrılacak görünümün adı'), (s) => { ed.finishTool(); restoreView(ed, s); }),
    save: () => name(t('Geçerli görünümün kaydedileceği ad'), (s) => over(s, () => { ed.finishTool(); saveCurrentView(ed, s); })),
    window: () => name(t('Görünümün kaydedileceği ad'), (s) => over(s, () => ask(t('İlk köşeyi belirtin'), { onPoint: (p) => { a = p; ask(t('Karşı köşeyi belirtin'), { onPoint: (q) => {
      ed.finishTool(); saveCurrentView(ed, s, [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])]);
    } }); } }))),
  };
  return promptTool(ed, {
    start(tt) { tl = tt; ask(t('Seçenek girin'), { inputKind: 'keyword', keywords: VW_SETS[0], onEnter: () => ed.finishTool(), onKeyword: (id) => run[id]() }); },
    preview(ctx, r, c) { if (a) linePath(ctx, r, [a, [c[0], a[1]], c, [a[0], c[1]], a]); },
  });
}

/** Görünüm yöneticisi: listele, git, yeni (geçerli ekran), yeniden adlandır, sil */
export function viewDialog(ed, H = getHost()) {
  const { h } = H, doc = rootDoc(ed);
  return H.openDlg((f, resolve, close) => {
    const box = h('select', { size: 12, style: 'width:100%;font-family:inherit' }), info = h('p', { class: 'muted' }), nameIn = h('input', { style: 'width:220px', placeholder: t('Görünüm adı') });
    const cur = () => viewsOf(doc).get(box.value) || null;
    const show = () => { const v = cur(); info.textContent = v ? `${v.paper ? t('Pafta') : tc('sekme', 'Model')} · ${numIn(t, +v.w.toFixed(3))} × ${numIn(t, +v.h.toFixed(3))}${isPlanView(v) ? '' : ' · 3B'}` : t('Kayıtlı görünüm yok'); if (v) nameIn.value = v.name; };
    const render = (sel) => { box.replaceChildren(...[...viewsOf(doc)].sort((a, b) => a[1].name.localeCompare(b[1].name, 'tr')).map(([k, v]) => h('option', { value: k, selected: k === sel }, v.name))); show(); };
    box.addEventListener('change', show);
    const go = () => { const v = cur(); if (v && restoreView(ed, v.name)) { resolve(true); close(); } };
    box.addEventListener('dblclick', go);
    const say = (m) => { info.textContent = m; };
    const add = () => {
      const n = validViewName(nameIn.value);
      if (!n) { say(t('Geçersiz görünüm adı: {name}', { name: nameIn.value })); return; }
      if (viewsOf(doc).has(viewKey(n))) { say(t('"{name}" adlı görünüm zaten var', { name: n })); return; }
      if (saveCurrentView(ed, n)) render(viewKey(n));
    };
    enterRuns(add, nameIn);
    const ren = () => {
      const v = cur(), n = validViewName(nameIn.value);
      if (!v || !n || n === v.name) return;
      if (viewKey(n) !== viewKey(v.name) && viewsOf(doc).has(viewKey(n))) { say(t('"{name}" adlı görünüm zaten var', { name: n })); return; }
      const m = viewsOf(doc), was = new Map(m), put = (src) => putTable(m, src === was ? next : was, src);
      m.delete(viewKey(v.name)); m.set(viewKey(n), { ...v, name: n });
      const next = new Map(m);
      ed.doc.commit(t('Görünümü yeniden adlandır'), [], { undo: () => put(was), redo: () => put(next) });
      doc.dirty = true;
      render(viewKey(n));
    };
    const del = () => { const v = cur(); if (v) { setView(doc, v.name, null, t('Görünüm sil'), ed.doc); nameIn.value = ''; render(); } };
    const b = (tt, fn, cls = 'btn small') => h('button', { class: cls, type: 'button', onclick: fn }, tt);
    f.append(h('h2', {}, t('Görünüm yöneticisi (VIEW)')), box, info,
      h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' }, nameIn, b(t('Geçerli ekranı kaydet'), add), b(t('Yeniden adlandır'), ren), b(t('Sil'), del)),
      h('div', { class: 'actions' }, b(t('Kapat'), () => { resolve(null); close(); }, 'btn'), b(t('Görünüme git'), go, 'btn primary')));
    render();
  });
}

registerTool('viewcl', viewTool);
registerCommand(['-VIEW', '-V', '-GORUNUM'], 'viewcl');
registerAction('viewmgr', (ed) => { const H = getHost(); if (H?.openDlg) viewDialog(ed, H); else ed.run('viewcl'); });
registerCommand(['VIEW', 'V', 'GORUNUM'], 'viewmgr');
registerAction('viewgo', async (ed) => { let s; try { s = await ed.ask('string', t('VIEWGO — Geri çağrılacak görünümün adı'), null, { spaces: true }); } catch { return; } if (String(s ?? '').trim()) restoreView(ed, String(s).trim()); });
registerCommand(['VIEWGO'], 'viewgo');
registerMenuItem({ label: t('Adlandırılmış görünümler…'), kbd: 'VIEW', run: () => getHost().editor.run('viewmgr') });
