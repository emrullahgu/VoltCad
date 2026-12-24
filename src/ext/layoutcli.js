// Pafta ve pencere komutları komut satırından (AutoCAD sırası): MSPACE / PSPACE / MODEL, VPMAX / VPMIN, LAYOUT / -LAYOUT ve
// MVIEW seçenekleri. Pencere içinde çalışma: src/plot/floating.js. Belge: docs/features/pafta-pencere.md
import { registerCommand, registerTool, registerAction, registerInit, registerCommitHook, getHost } from '../ext-api.js';
import { prompt, promptTool, kwLabel } from '../prompt.js';
import { enterViewport, changeViewports } from '../plot/floating.js';
import { docPageSetups, setDocPageSetups } from '../plot/pagesetup.js';
import { freshIdentity } from '../dxfident.js';
import { newUid } from '../uid.js';
import { unitToMeter } from '../calc.js';
import { t, tn } from '../i18n.js';

const lc = (s) => String(s ?? '').toLocaleLowerCase('tr');
const say = (ed, s, err = false) => ed.app.message(s, err);

// ------------------------------------------------------------------ MSPACE / PSPACE / MODEL / VPMAX / VPMIN
const usable = (vp) => vp && vp.width > 0 && vp.height > 0 && vp.viewHeight > 0;
/** Son kullanılan pencere (pafta başına); yoksa ilk pencere */
const lastVp = new WeakMap();
function enter(ed, vp, opts) {
  if (Math.abs(vp.viewTwistAngle || vp.twistAngle || 0) > 1e-9) { say(ed, t('Dönük görünümlü pencerede model alanına girilemez; ölçek için VPS kullanın'), true); return null; }
  const L = ed.app.doc.layouts[ed.app.layoutIndex], F = enterViewport(ed, vp, opts);
  if (F) { lastVp.set(L, vp); say(ed, opts?.max ? t('Pencere büyütüldü — VPMIN ile paftaya dönün') : t('Model alanı (pencere içinde) — PSPACE ya da pencerenin dışına çift tık: kâğıt alanı')); }
  return F;
}
const curVp = (ed) => {
  const L = ed.app.doc.layouts?.[ed.app.layoutIndex], vps = (L?.viewports || []).filter(usable), l = lastVp.get(L);
  return vps.includes(l) ? l : vps[0];
};
function mspace(ed) {
  if (ed.app.floating) { say(ed, t('Zaten model alanındasınız')); return; }
  if (!ed.app.inLayout) { say(ed, t('MSPACE yalnız pafta sekmesinde kullanılır'), true); return; }
  const vp = curVp(ed);
  if (!vp) { say(ed, t('Paftada etkin pencere yok — MV ile pencere ekleyin'), true); return; }
  enter(ed, vp);
}
function pspace(ed) {
  if (ed.app.floating) { ed.app.floating.leave(); say(ed, t('Kâğıt alanı')); } else say(ed, ed.app.inLayout ? t('Zaten kâğıt alanındasınız') : t('PSPACE yalnız pafta sekmesinde kullanılır'), !ed.app.inLayout);
}
registerCommand(['MSPACE', 'MS', 'MODELALANI'], 'mspace'); registerAction('mspace', mspace);
registerCommand(['PSPACE', 'PS', 'KAGITALANI'], 'pspace'); registerAction('pspace', pspace);
registerCommand(['MODEL', 'MODELSEKMESI'], 'modeltab'); registerAction('modeltab', (ed) => { if (ed.app.floating || ed.app.inLayout) ed.app.setLayout?.(-1); });
registerCommand(['VPMAX', 'PENCEREBUYUT'], 'vpmax');
registerAction('vpmax', (ed) => {
  if (ed.app.floating?.max) return;
  const act = ed.app.floating?.vp;
  if (act) ed.app.floating.leave();
  const vp = act || (ed.app.inLayout ? curVp(ed) : null);
  if (!vp) { say(ed, t('VPMAX için pencereli bir pafta sekmesi açın'), true); return; }
  enter(ed, vp, { max: true });
});
registerCommand(['VPMIN', 'PENCEREKUCULT'], 'vpmin');
registerAction('vpmin', (ed) => { if (ed.app.floating?.max) ed.app.floating.leave(); else say(ed, t('Büyütülmüş pencere yok'), true); });
registerCommitHook(() => { getHost()?.app?.floating?.adopt(); });
registerInit((H) => {
  /** Çift tık (editor.js): pencerenin içi → o pencerenin model alanı, dışı → kâğıt alanı */
  H.app.mspaceAt = (sx, sy) => {
    const ed = H.editor;
    const F = H.app.floating;
    if (F?.max) return;
    if (F) F.leave();
    const [x, y] = H.renderer.toWorld(sx, sy), vp = ed.viewportAt(x, y);
    if (usable(vp)) enter(ed, vp);
  };
});

// ------------------------------------------------------------------ -LAYOUT
const BAD = /[<>/\\":;?*|,=`]/;
export function layoutNameError(doc, name, self = null) {
  const n = String(name || '').trim();
  if (!n) return t('Pafta adı boş olamaz');
  if (n.length > 255 || BAD.test(n)) return t('Geçersiz pafta adı: {n}', { n });
  if (lc(n) === 'model' || (doc.layouts || []).some((L) => L !== self && lc(L.name) === lc(n))) return t('Bu adda bir pafta zaten var: {n}', { n });
  return null;
}
const findLayout = (doc, name) => (doc.layouts || []).findIndex((L) => lc(L.name) === lc(String(name).trim()));
const freeName = (doc) => { for (let i = 1; ; i++) if (!layoutNameError(doc, `Layout${i}`)) return `Layout${i}`; };
const copyName = (doc, n, self = null) => { const b = n.replace(/ \(\d+\)$/, ''); for (let i = 2; ; i++) if (!layoutNameError(doc, `${b} (${i})`, self)) return `${b} (${i})`; };
/** Geri al / yinele ile dönen ad: boştaysa kendisi, başka pafta almışsa "ad (2)" (dosyada aynı adlı iki pafta olamaz) */
const nameFor = (doc, n, self) => ((doc.layouts || []).some((L) => L !== self && lc(L.name) === lc(n)) ? copyName(doc, n, self) : n);

/** Pafta listesi / adı değişikliği: komutun yazıldığı sekmenin yığınında tek geri alma adımı. Etkin pafta silinir ya da geri alınırsa model sekmesine dönülür */
function commitLayouts(app, label, redo, undo, veto = undefined) {
  const doc = app.doc;
  const wrap = (fn) => () => {
    const cur = app.floating ? doc.layouts[app.floating.index] : app.inLayout ? doc.layouts[app.layoutIndex] : null;
    if (cur) app.floating?.leave({ record: false }); // geri al / yinele içinden yeni adım yazılmaz
    fn();
    if (cur) { const i = doc.layouts.indexOf(cur); if (i < 0) app.setLayout?.(-1); else { app.layoutIndex = i; if (app.renderer.layout) app.renderer.layout.name = cur.name; } }
    app.renderLayoutTabs?.();
  };
  const u = wrap(undo), r = wrap(redo);
  app.floating?.leave();
  r();
  app.editor.doc.commit(label, [], { undo: u, redo: r, veto });
  doc.dirty = true;
}
/** Listeye L ekler (at: sıra) ya da listeden çıkarır. Geri alma yalnız L'yi etkiler: arada başka yoldan eklenen paftalar kalır */
function commitOne(app, label, L, add, at = Infinity, from = '') { // from: sayfa ayarı kopyalanacak pafta
  const doc = app.doc;
  let keys = add ? (from ? takeKeys(doc, from) : {}) : null; // yeni pafta, aynı adlı silinmiş paftanın sayfa ayarını devralmaz
  const put = () => { if (doc.layouts?.includes(L)) return; const l = (doc.layouts || []).filter((x) => x !== L); doc.layouts = l; L.name = nameFor(doc, L.name, L); l.splice(Math.min(at, l.length), 0, L); putKeys(doc, L.name, keys); };
  const drop = () => { doc.layouts = (doc.layouts || []).filter((x) => x !== L); keys = takeKeys(doc, L.name); putKeys(doc, L.name, {}); };
  // paftaların geri alma yığını ayrıdır: üzerinde çalışılmış pafta, modelde U ile içindekilerle birlikte yok olmaz
  const veto = () => (doc.layouts?.includes(L) && L._doc?.undoStack?.length ? t('"{n}" paftasında çizim var, oluşturulması geri alınmadı — silmek için -LAYOUT Sil, bu adımı atlamak için yeniden U', { n: L.name }) : null);
  let gone = false; // başka sekmenin adımıyla zaten silinmiş pafta: geri al bir şey yapmaz, yinele de onu geri getirmez
  if (add) commitLayouts(app, label, () => { if (!gone) put(); }, () => { gone = !doc.layouts?.includes(L); if (!gone && !veto()) drop(); }, veto); else commitLayouts(app, label, drop, put);
}

/** Boş pafta: A3 yatay, kenardan 10 mm içeride tek pencere (AutoCAD LAYOUTCREATEVIEWPORT gibi), model sınırları sığar */
export function newLayout(doc, name) {
  const [W, H] = [420, 297], width = W - 20, height = H - 20, ext = doc.extents?.() || [0, 0, width, height], mm = unitToMeter(doc.units) * 1000;
  const need = Math.max(((ext[2] - ext[0]) * mm) / width, ((ext[3] - ext[1]) * mm) / height);
  const N = [1, 2, 5, 10, 20, 25, 50, 75, 100, 200, 250, 500, 1000, 2000, 5000].find((s) => s >= need) || Math.ceil(need) || 1;
  const vp = { type: 'VIEWPORT', viewportCenter: { x: W / 2, y: H / 2, z: 0 }, width, height, status: 2, viewportId: 0,
    displayCenter: { x: (ext[0] + ext[2]) / 2, y: (ext[1] + ext[3]) / 2 }, viewHeight: (height * N) / mm, targetPoint: { x: 0, y: 0, z: 0 } };
  return { name, tab: Math.max(0, ...(doc.layouts || []).map((L) => L.tab || 0)) + 1, min: { x: 0, y: 0 }, max: { x: W, y: H }, entities: [], viewports: [vp] };
}
export function copyOfLayout(doc, L, name) {
  const src = L._doc ? L._doc.order.map((id) => L._doc.items.get(id).e) : L.entities || [];
  const { _doc, entities, viewports, srcName, handle, uid, br, _vcReport, ...rest } = L;
  const vps = (viewports || []).map((v) => { const c = structuredClone(v); delete c.handle; delete c.ownerBlockRecordSoftId; if (c.uid) c.uid = newUid(); return c; });
  return { ...structuredClone(rest), name, tab: Math.max(0, ...doc.layouts.map((x) => x.tab || 0)) + 1, entities: src.map((e) => { const c = freshIdentity(doc, structuredClone(e), { uid: true }); delete c._srcUid; return c; }), viewports: vps };
}
/** Ada bağlı veriler (sayfa ayarı, pano sayfa bilgisi): paftayla birlikte taşınır, kopyalanır, silinir ve geri gelir */
function takeKeys(doc, name) {
  const ps = docPageSetups(doc).current[name], sh = doc.vcRefdes?.sheets?.[name];
  return structuredClone({ ps, sh });
}
function putKeys(doc, name, { ps, sh }) {
  const st = structuredClone(docPageSetups(doc));
  if (ps || st.current[name]) { if (ps) st.current[name] = structuredClone(ps); else delete st.current[name]; setDocPageSetups(doc, st); }
  if (sh) ((doc.vcRefdes ||= {}).sheets ||= {})[name] = structuredClone(sh); else if (doc.vcRefdes?.sheets) delete doc.vcRefdes.sheets[name];
}
/** Pafta adını değiştirir. Paftaların geri alma yığınları ayrıdır: arada alınmış ad ikinci kez verilmez */
function rename(doc, L, name) {
  const k = takeKeys(doc, L.name);
  putKeys(doc, L.name, {});
  L.name = nameFor(doc, name, L);
  putKeys(doc, L.name, k);
}

const OPTS = [
  { key: 'Copy', tr: 'Kopyala', id: 'copy' }, { key: 'Delete', tr: 'siL', id: 'delete' }, { key: 'New', tr: 'Yeni', id: 'new' },
  { key: 'Rename', tr: 'yenidenAdlandır', id: 'rename' }, { key: 'Set', tr: 'Geçerli', id: 'set' }, { key: '?', tr: '?', id: 'list' },
];
registerCommand(['-LAYOUT', 'LAYOUT', 'LO'], 'layoutcl');
registerTool('layoutcl', (ed) => {
  const app = ed.app, doc = app.doc, title = t('PAFTA');
  let tl;
  const cur = () => doc.layouts?.[app.floating ? app.floating.index : app.layoutIndex]?.name || '';
  const ask = (text, def, next, bad) => {
    const take = (v) => { const e = bad?.(v); if (e) { say(ed, e, true); ask(text, def, next, bad); } else next(v.trim()); return true; };
    prompt(ed, tl, text, { title, inputKind: 'string', spaces: true, defaultText: def || undefined, onValue: take, onEnter: () => (def ? take(def) : false) });
  };
  const known = (v) => (findLayout(doc, v) < 0 ? (lc(v) === 'model' ? t('Model sekmesi silinemez, kopyalanamaz ve yeniden adlandırılamaz') : t('Pafta bulunamadı: {n}', { n: v })) : null);
  const pick = (text, next) => ask(text, cur() || doc.layouts?.[0]?.name, (n) => next(findLayout(doc, n)), known);
  const finish = (s) => { ed.finishTool(s); };
  const run = {
    new: () => ask(t('Yeni pafta adı'), freeName(doc), (n) => { commitOne(app, t('Yeni pafta'), newLayout(doc, n), true); finish(t('Pafta oluşturuldu: {n}', { n })); }, (v) => layoutNameError(doc, v)),
    copy: () => pick(t('Kopyalanacak paftanın adı'), (i) => {
      const L = doc.layouts[i];
      ask(t('Kopyanın adı'), copyName(doc, L.name), (n) => { const c = copyOfLayout(doc, L, n); commitOne(app, t('Pafta kopyala'), c, true, i + 1, L.name); finish(t('Pafta kopyalandı: {n}', { n })); }, (v) => layoutNameError(doc, v));
    }),
    delete: () => pick(t('Silinecek paftanın adı'), (i) => { const L = doc.layouts[i]; commitOne(app, t('Pafta sil'), L, false, i); finish(t('Pafta silindi: {n}', { n: L.name })); }),
    rename: () => pick(t('Yeniden adlandırılacak pafta'), (i) => {
      const L = doc.layouts[i], old = L.name;
      ask(t('Paftanın yeni adı'), '', (n) => { commitLayouts(app, t('Pafta adı'), () => rename(doc, L, n), () => rename(doc, L, old)); finish(t('Pafta adı değişti: {a} → {b}', { a: old, b: n })); }, (v) => layoutNameError(doc, v, L));
    }),
    set: () => ask(t('Geçerli yapılacak pafta'), cur() || doc.layouts?.[0]?.name || 'Model', (n) => { const i = findLayout(doc, n); finish(); app.setLayout?.(i); }, (v) => (lc(v) === 'model' ? null : known(v))),
    list: () => { const rows = ['Model', ...(doc.layouts || []).map((L) => L.name)]; finish(tn('{n} pafta: {l}', rows.length - 1, { l: rows.slice(1).join(', ') || '—' })); },
  };
  return promptTool(ed, { start(tt) {
    tl = tt;
    prompt(ed, tl, t('Pafta seçeneğini girin'), { title, inputKind: 'keyword', keywords: OPTS, default: 'set', onKeyword: (id) => run[id](), onEnter: () => { run.set(); return true; } });
  } });
});

// ------------------------------------------------------------------ MVIEW
const MV = [
  { key: 'Fit', tr: 'Sığdır', id: 'fit' }, { key: 'Lock', tr: 'Kilitle', id: 'lock' }, { key: '2', tr: '2', id: '2' }, { key: '3', tr: '3', id: '3' }, { key: '4', tr: '4', id: '4' },
];
/** Kutuyu n pencereye böler (AutoCAD varsayılanları: 2 Dikey, 3 Sağ) */
export function splitBox([x0, y0, x1, y1], how) {
  const xm = (x0 + x1) / 2, ym = (y0 + y1) / 2, w3 = (x1 - x0) / 3, h3 = (y1 - y0) / 3;
  return {
    '2v': [[x0, y0, xm, y1], [xm, y0, x1, y1]], '2h': [[x0, ym, x1, y1], [x0, y0, x1, ym]],
    '3v': [0, 1, 2].map((i) => [x0 + i * w3, y0, x0 + (i + 1) * w3, y1]), '3h': [2, 1, 0].map((i) => [x0, y0 + i * h3, x1, y0 + (i + 1) * h3]),
    '3a': [[x0, ym, x1, y1], [x0, y0, xm, ym], [xm, y0, x1, ym]], '3b': [[x0, y0, x1, ym], [x0, ym, xm, y1], [xm, ym, x1, y1]],
    '3l': [[x0, y0, xm, y1], [xm, ym, x1, y1], [xm, y0, x1, ym]], '3r': [[xm, y0, x1, y1], [x0, ym, xm, y1], [x0, y0, xm, ym]],
    '4': [[x0, ym, xm, y1], [xm, ym, x1, y1], [x0, y0, xm, ym], [xm, y0, x1, ym]],
  }[how];
}
registerCommand(['-VPORTS'], 'mview'); // MVIEW, MV, PENCERE: çekirdek (editor.js)
registerTool('mview', (ed) => {
  const title = t('GÖRÜNÜM PENCERESİ'), app = ed.app, s = { a: null, how: null };
  let tl;
  const paper = () => { const r = ed.r.layout?.limits || [0, 0, 420, 297], m = Math.min(r[2] - r[0], r[3] - r[1]) * 0.03; return [r[0] + m, r[1] + m, r[2] - m, r[3] - m]; };
  const make = (b) => {
    const boxes = s.how ? splitBox(b, s.how) : [b];
    if (!(b[2] - b[0] > 0 && b[3] - b[1] > 0)) { ed.finishTool(); return; }
    for (const [x0, y0, x1, y1] of boxes) app.addViewport?.({ type: 'VIEWPORT', viewportCenter: { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: 0 }, width: x1 - x0, height: y1 - y0, status: 2, viewportId: 0 });
    ed.finishTool();
  };
  const second = () => prompt(ed, tl, t('Karşı köşeyi belirtin'), { title, onPoint: (p) => make([Math.min(s.a[0], p[0]), Math.min(s.a[1], p[1]), Math.max(s.a[0], p[0]), Math.max(s.a[1], p[1])]) });
  const corner = () => prompt(ed, tl, s.how ? t('İlk köşeyi belirtin') : t('Pencerenin köşesini belirtin'), { title, keywords: s.how ? [MV[0]] : MV, defaultText: kwLabel(MV[0]),
    onPoint: (p) => { s.a = p; second(); }, onEnter: () => { make(paper()); return true; }, onKeyword: (id) => opts[id]() });
  const kw = (text, keywords, def, next) => prompt(ed, tl, text, { title, inputKind: 'keyword', keywords, defaultText: kwLabel(keywords.find((k) => k.id === def)), onKeyword: next, onEnter: () => { next(def); return true; } });
  const HV = [{ key: 'Horizontal', tr: 'Yatay', id: 'h' }, { key: 'Vertical', tr: 'Dikey', id: 'v' }];
  const opts = {
    fit: () => make(paper()),
    2: () => kw(t('Pencere düzenini girin'), HV, 'v', (id) => { s.how = '2' + id; corner(); }),
    3: () => kw(t('Pencere düzenini girin'), [...HV, { key: 'Above', tr: 'Üst', id: 'a' }, { key: 'Below', tr: 'alT', id: 'b' }, { key: 'Left', tr: 'Sol', id: 'l' }, { key: 'Right', tr: 'saĞ', id: 'r' }], 'r', (id) => { s.how = '3' + id; corner(); }),
    4: () => { s.how = '4'; corner(); },
    lock: () => kw(t('Pencere görünümü kilidi'), [{ key: 'ON', tr: 'Açık', id: 'on' }, { key: 'OFF', tr: 'Kapalı', id: 'off' }], 'on', (id) => {
      const on = id === 'on';
      const set = (vps) => { changeViewports(app, ed, t('Pencere kilidi'), () => { for (const v of vps) v.locked = on; }); ed.finishTool(on ? tn('{n} pencere kilitlendi', vps.length) : tn('{n} pencerenin kilidi açıldı', vps.length)); };
      const all = () => app.doc.layouts[app.layoutIndex].viewports.filter(usable);
      prompt(ed, tl, t('Pencerenin içine tıklayın'), { title, keywords: [{ key: 'ALL', tr: 'Tümü', id: 'all' }], onKeyword: () => set(all()),
        onPoint: (p) => { const vp = ed.viewportAt(p[0], p[1]); if (vp) set([vp]); else say(ed, t('Pencere bulunamadı')); } });
    }),
  };
  return promptTool(ed, { base: () => s.a, start(tt) { tl = tt; corner(); } });
});
