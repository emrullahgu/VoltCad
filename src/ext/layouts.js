// Paftalar: LAYOUT komutu ve pafta sekmeleri (sağ tık menüsü, çift tıkla yeniden adlandırma, sürükleyerek sıralama).
// Saf mantık: src/layout/list.js, src/layout/names.js · belge: docs/features/pafta.md
import { registerCommand, registerTool, registerMenuItem, registerInit, getHost } from '../ext-api.js';
import { prompt, promptTool } from '../prompt.js';
import { layoutTemplateDoc, templateFileName } from '../layout/template.js';
import { writeDxf2004 } from '../dxf2004.js';
import { addLayout, renameLayout, deleteLayout, moveLayout, duplicateLayout } from '../layout/list.js';
import { copyName, findLayout, layoutNameError, nextLayoutName } from '../layout/names.js';
import { isReviewActive } from './review.js';
import { showMenu } from './ctxmenu.js';
import * as C from './contentsrc.js';
import { makeViewport } from './paper.js';
import { t, tn } from '../i18n.js';
import { listPages } from '../projstruct.js';

const H = () => getHost(), md = () => H().modelDoc, lays = () => md().layouts || (md().layouts = []);
const say = (m, bad = false) => H().app.message?.(m, bad);
const refresh = () => H().app.renderLayoutTabs?.();
const cur = () => H().renderer?.layout?.L || null;
/** İşlemi yazar; hata iletisi kullanıcıya gösterilir. Adım, kullanıcının bulunduğu alanın yığınına girer (Ctrl+Z orada çalışır) */
function op(fn) {
  if (isReviewActive()) { say(t('İnceleme modunda pafta değiştirilemez'), true); return null; }
  H().app.leaveMspace?.();
  try { const r = fn({ lead: H().editor.doc, refresh }); H().updateTitle?.(); return r; } catch (err) { say(err.message, true); return null; }
}
const go = (L) => { const i = lays().indexOf(L); if (i >= 0 && L !== cur()) H().app.setLayout(i); };

export const ops = {
  /** Boş A3 yatay pafta; kenardan 10 mm içeride, modeli sığdıran tek pencereyle (AutoCAD LAYOUTCREATEVIEWPORT) */
  create(name) {
    const viewports = [makeViewport([10, 10, 410, 287], md(), H().unitMm())];
    const L = op((o) => addLayout(md(), { name: String(name).trim(), min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports }, o));
    if (L) go(L);
    return L;
  },
  copy(L, name) { const N = op((o) => duplicateLayout(md(), L, name || copyName(lays(), L.name), o)); if (N) { go(N); say(t('Pafta kopyalandı: {name}', { name: N.name })); } return N; },
  rename(L, name) { return op((o) => renameLayout(md(), L, name, o)); },
  move(L, to) { return op((o) => moveLayout(md(), L, to, o)); },
  remove(L) {
    if (L === cur() && !isReviewActive()) H().app.setLayout(-1); // etkin pafta silinir: adım model yığınına yazılır
    const ok = op((o) => deleteLayout(md(), L, o));
    if (ok) say(t('Pafta silindi: {name} (Ctrl+Z geri getirir)', { name: L.name }));
    return ok;
  },
  /** Paftayı şablon dosyası olarak yazar (geçerli çizim değişmez) */
  async saveAs(L) {
    if (isReviewActive()) { say(t('İnceleme modunda kaydetme kapalı'), true); return null; }
    H().app.leaveMspace?.();
    return H().saveBlob(templateFileName(L, md().name || undefined), writeDxf2004(layoutTemplateDoc(md(), L)), 'application/dxf', [{ name: 'DXF', extensions: ['dxf'] }]);
  },
  /** Başka çizimin paftaları (şablon): kaynak seçilir, paftalar işaretlenir */
  async template() {
    if (isReviewActive()) { say(t('İnceleme modunda pafta değiştirilemez'), true); return; }
    const src = await C.pickSource();
    if (!src) return;
    const names = (src.doc.layouts || []).map((L) => L.name);
    if (!names.length) { say(t('Seçilen çizimde pafta yok'), true); return; }
    const pick = names.length === 1 ? names : await choose(src.name, names);
    if (!pick?.length) return;
    H().app.leaveMspace?.();
    const n = lays().length;
    if (C.importInto(src, 'layouts', pick)) { refresh(); go(lays()[n]); }
  },
};
function choose(file, names) {
  const { h, openDlg } = H();
  return openDlg((f, resolve, close) => {
    const cb = names.map((n) => h('input', { type: 'checkbox', checked: true, value: n }));
    f.append(h('h2', {}, t('Şablondan pafta')), h('p', { class: 'muted' }, file),
      h('div', { style: 'max-height:45vh;overflow:auto;display:flex;flex-direction:column;gap:4px' }, ...names.map((n, i) => h('label', { class: 'chk' }, cb[i], n))),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(names.filter((_, i) => cb[i].checked)); close(); } }, t('Ekle'))));
  });
}
function renameDialog(L) {
  if (isReviewActive()) return;
  const { h, openDlg } = H();
  openDlg((f, resolve, close) => {
    const inp = h('input', { value: L.name, autofocus: true, maxlength: 255 }), err = h('p', { class: 'muted', style: 'color:var(--danger)' });
    const ok = () => { const bad = layoutNameError(inp.value, lays(), L); if (bad) { err.textContent = bad; return; } resolve(true); close(); ops.rename(L, inp.value); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    f.append(h('h2', {}, t('Paftayı yeniden adlandır')), inp, err, h('div', { class: 'actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Tamam'))));
    setTimeout(() => inp.select?.(), 0);
  });
}

// ---------------------------------------------------------------- LAYOUT
export const LAYOUT_KEYS = {
  copy: { key: 'Copy', tr: 'Kopyala', id: 'copy' }, del: { key: 'Delete', tr: 'siL', id: 'del' }, new: { key: 'New', tr: 'Yeni', id: 'new' }, tpl: { key: 'Template', tr: 'şaBlon', id: 'tpl' },
  saveas: { key: 'SAveas', tr: 'Farklı kaydet', id: 'saveas' },
  ren: { key: 'Rename', tr: 'yeniden Adlandır', id: 'ren' }, move: { key: 'Move', tr: 'Taşı', id: 'move' }, set: { key: 'Set', tr: 'Geç', id: 'set' }, list: { key: '?', tr: '?', id: 'list' },
};
registerTool('layout', (ed) => promptTool(ed, { start(z) {
  const title = 'LAYOUT', end = () => { if (ed.tool === z) ed.finishTool(); };
  const askName = (text, def, next) => prompt(ed, z, text, { title, inputKind: 'string', spaces: true, ...(def ? { default: def } : {}), onValue: (s) => { next(s); return true; }, onEnter: () => { if (def) next(def); else end(); return true; } });
  const which = (text, next, model = null) => askName(text, cur()?.name || lays()[0]?.name, (s) => { if (model && /^model$/i.test(s.trim())) { model(); return; } const i = findLayout(lays(), s); if (i < 0) say(t('Pafta bulunamadı: {name}', { name: s }), true); else next(lays()[i]); });
  const fresh = (s, next) => { const bad = layoutNameError(s, lays()); if (bad) say(bad, true); else next(s); };
  prompt(ed, z, t('Pafta seçeneği girin'), { title, or: false, inputKind: 'keyword', keywords: Object.values(LAYOUT_KEYS), default: 'set', onKeyword: (id) => {
    if (id === 'new') askName(t('Yeni paftanın adı'), nextLayoutName(lays()), (s) => fresh(s, () => { end(); ops.create(s); }));
    else if (id === 'tpl') { end(); ops.template().catch((err) => say(err.message, true)); }
    else if (!lays().length) { say(t('Çizimde pafta yok'), true); end(); }
    else if (id === 'list') {
      for (const p of listPages(md(), md().vcRefdes)) {
        say(`${p.index + 1}. ${p.name} — ${t('Sayfa no')} ${p.pageNo} — ${tn('{n} pencere', p.layout.viewports.length)}`);
      }
      end();
    }
    else if (id === 'copy') which(t('Kopyalanacak pafta'), (L) => askName(t('Kopyanın adı'), copyName(lays(), L.name), (s) => fresh(s, () => { end(); ops.copy(L, s); })));
    else if (id === 'saveas') which(t('Şablon olarak kaydedilecek pafta'), (L) => { end(); ops.saveAs(L).catch((err) => say(err.message, true)); });
    else if (id === 'del') which(t('Silinecek pafta'), (L) => { end(); ops.remove(L); });
    else if (id === 'ren') which(t('Yeniden adlandırılacak pafta'), (L) => askName(t('Yeni ad'), L.name, (s) => { const bad = layoutNameError(s, lays(), L); if (bad) say(bad, true); else { end(); ops.rename(L, s); } }));
    else if (id === 'move') which(t('Taşınacak pafta'), (L) => prompt(ed, z, t('Yeni sıra no'), { title, inputKind: 'int', default: lays().indexOf(L) + 1, onValue: (n) => { end(); ops.move(L, n - 1); return true; } }));
    else which(t('Geçilecek pafta'), (L) => { end(); go(L); }, () => { end(); if (H().renderer?.layout) H().app.setLayout(-1); }); // AutoCAD: Set isteminde "Model" model alanına geçer
    return true;
  } });
} }));
registerCommand(['LAYOUT', '-LAYOUT', 'PAFTALAR'], 'layout');
registerMenuItem({ label: t('Paftalar: kopyala, adlandır, sırala, sil, şablondan al — LAYOUT'), kbd: 'LAYOUT', run: () => H().editor.run('layout') });

// ---------------------------------------------------------------- sekmeler
function tabMenu(L, x, y) {
  const i = lays().indexOf(L), ed = H().editor, n = lays().length, ro = isReviewActive();
  showMenu(x, y, [
    { label: t('Yeni pafta…'), disabled: ro, run: () => H().app.layoutNew?.() }, { label: t('Şablondan pafta…'), disabled: ro, run: () => ops.template().catch((err) => say(err.message, true)) }, '-',
    ...(L ? [
      { label: t('Yeniden adlandır…'), disabled: ro, run: () => renameDialog(L) }, { label: t('Kopyasını oluştur'), disabled: ro, run: () => ops.copy(L) },
      { label: t('Şablon olarak kaydet…'), disabled: ro, run: () => ops.saveAs(L).catch((err) => say(err.message, true)) },
      { label: t('Sayfa…'), disabled: ro, run: () => { go(L); H().app.leaveMspace?.(); ed.run('refdesSheet'); } },
      { label: t('Sola taşı'), disabled: ro || i <= 0, run: () => ops.move(L, i - 1) }, { label: t('Sağa taşı'), disabled: ro || i >= n - 1, run: () => ops.move(L, i + 1) }, { label: t('Sil'), disabled: ro, run: () => ops.remove(L) }, '-',
      { label: t('Sayfa ayarı…'), disabled: ro, run: () => { go(L); ed.run('pagesetup'); } }, { label: t('Çizdir…'), disabled: ro, run: () => { go(L); ed.run('plot'); } },
    ] : [{ label: t('Bütün paftaları yayımla…'), disabled: ro || !n, run: () => ed.run('publish') }]),
  ], { above: true });
}
function bindTabs(bar) {
  if (!bar || bar._layouts) return;
  bar._layouts = true;
  const at = (e) => { const b = e.target.closest?.('[data-i]'); return b ? { b, i: +b.dataset.i, L: lays()[+b.dataset.i] || null } : null; };
  let drag = null;
  bar.addEventListener('contextmenu', (e) => { const x = at(e); e.preventDefault(); tabMenu(x?.L || null, e.clientX, e.clientY); });
  bar.addEventListener('dblclick', (e) => { const x = at(e); if (x?.L) renameDialog(x.L); });
  bar.addEventListener('dragstart', (e) => { const x = at(e); if (!x?.L || isReviewActive()) { e.preventDefault(); return; } drag = x.L; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', x.L.name); });
  const side = (e, b) => { const r = b.getBoundingClientRect(); return e.clientX > r.left + r.width / 2 ? 1 : 0; };
  const clear = () => { for (const b of bar.querySelectorAll('.drop-l, .drop-r')) b.classList.remove('drop-l', 'drop-r'); };
  bar.addEventListener('dragover', (e) => { const x = at(e); if (!drag || !x?.L) return; e.preventDefault(); clear(); x.b.classList.add(side(e, x.b) ? 'drop-r' : 'drop-l'); });
  bar.addEventListener('dragleave', clear);
  bar.addEventListener('dragend', () => { clear(); drag = null; });
  bar.addEventListener('drop', (e) => { const x = at(e), L = drag; clear(); drag = null; if (!L || !x?.L) return; e.preventDefault(); const from = lays().indexOf(L), k = x.i + side(e, x.b); ops.move(L, k > from ? k - 1 : k); });
}
registerInit((host) => { if (host.app && typeof document !== 'undefined') setTimeout(() => bindTabs(document.getElementById?.('layoutTabs')), 0); });
