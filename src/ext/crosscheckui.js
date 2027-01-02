// Çapraz kontrol penceresi: CAPRAZKONTROL / CROSSCHECK. Plan, pano cetveli, tek hat şeması ve PANO verisi birbirini tutuyor mu; ne okundu, ne okunamadı.
// Çekirdek: src/crosscheck/ (okuma işçide: run.js) · görünüm, PDF, CSV: src/crosscheck/report.js · Belge: docs/features/capraz-kontrol.md
// Komut çizimi değiştirmez (inceleme modunda çalışır). "Biliniyor" işaretleri ve elle gösterilen alanlar proje verisindedir
// (project.ext.crosscheck), her biri bir geri alma adımıdır; inceleme modunda yazılmaz.
import { registerCommand, registerAction, registerMenuItem, registerTab, registerTool, registerCommitHook, registry, getHost } from '../ext-api.js';
import { startCheck } from '../crosscheck/run.js';
import { buildView, crosscheckCsv, buildCrosscheckPdf } from '../crosscheck/report.js';
import { AREA_KINDS } from '../crosscheck/read.js';
import { docStamp, stampValid, onDocLoad } from '../docstamp.js';
import { t, tn } from '../i18n.js';

const KEY = 'crosscheck', PAGE = 200;
const H = () => getHost();
const model = () => H()?.modelDoc || H()?.doc || null;
const msg = (s, err = false) => { const h = H(); if (h?.app?.message) h.app.message(s, err); else h?.toast?.(s, err); };
const docName = () => H()?.app?.fileName || model()?.name || '';
const baseName = (s) => String(s || 'cizim').replace(/\.[^.]+$/, '') || 'cizim';
const clone = (v) => (v == null ? null : structuredClone(v));

/** Oturum durumu. skip: bakılmayacak çizim alanları; ents: denetim anındaki pafta nesneleri (kimlik "pafta:sıra" → nesne); kind / name: gösterilecek alan */
export const CC = { res: null, meta: null, stamp: null, stale: false, sig: '', ents: null, run: null, skip: new Set(), panels: true, limit: {}, kind: 'schedule', name: '' };

// ---------------- proje verisi ----------------
/** {known: {kimlik: {at}}, areas: [{id, space, box, kind, name}]}; bozuk kayıt yok sayılır, okumak projeye yazmaz */
function stored() {
  const o = H()?.project?.()?.ext?.[KEY], known = o?.known && typeof o.known === 'object' ? o.known : {};
  const areas = (Array.isArray(o?.areas) ? o.areas : []).filter((a) => a?.id && AREA_KINDS.includes(a.kind) && Array.isArray(a.box) && a.box.length === 4 && a.box.every(Number.isFinite));
  return { known, areas };
}
const locked = () => !!registry.reviewActive?.();
/** Proje verisini bir geri alma adımıyla değiştirir; edit(kopya) */
function change(label, edit) {
  const h = H(), P = h?.project?.();
  if (locked()) { msg(t('İnceleme modunda işaret ve alan kaydedilmez.'), true); return false; }
  if (!P) { msg(t('Pano projesi yok: işaretler proje verisinde saklanır'), true); return false; }
  registry.sideState?.settle?.(h.doc); // bekleyen başka proje değişikliği kendi adımında kalsın
  const was = clone(P.ext?.[KEY]), now = { known: { ...stored().known }, areas: structuredClone(stored().areas) };
  edit(now);
  const put = (v) => {
    const p = H()?.project?.();
    if (!p) return;
    p.ext = p.ext || {};
    if (v == null) delete p.ext[KEY]; else p.ext[KEY] = clone(v);
    try { H().saveProject?.(); } catch { /* yok say */ }
    if (CC.res && JSON.stringify(stored().areas) !== CC.meta.areas) CC.stale = true;
    refresh();
  };
  const m = model(), dirty = m.dirty;
  put(now);
  h.doc.commit(label, [], { undo: () => put(was), redo: () => put(now), ownProject: true, quiet: true });
  m.dirty = dirty; // projenin kaydı ayrı izlenir (src/sidestate.js)
  return true;
}
const mark = (x, on) => change(on ? t('Çelişki: biliniyor') : t('Çelişki: biliniyor işareti kaldırıldı'), (o) => { if (on) o.known[x.id] = { at: new Date().toISOString().slice(0, 10) }; else delete o.known[x.id]; });

// ---------------- eski sonuç ----------------
/** Çizim adımı olmadan da değişebilen girdiler: pano verisi ve katman görünürlüğü (kapalı katman okunmaz) */
const signature = () => { const P = H()?.project?.(), m = model(); return JSON.stringify([P?.list || null, P?.source || null, [...(m?.layers?.values?.() || [])].filter((l) => l.off || l.frozen).map((l) => l.name)]); };
const mine = (doc) => { const m = CC.stamp?.doc; return !!m && (doc === m || doc?._model === m || (m.layouts || []).some((l) => l._doc === doc)); };
function outdate() {
  if (CC.run) CC.run.changed = true;
  if (!CC.res || CC.stale) return;
  CC.stale = true;
  queueMicrotask(refresh);
}
registerCommitHook(({ doc, op }) => { if (mine(doc) && !(op?.hooks?.quiet && !op.changes?.length && !op.ops)) outdate(); });
const watched = new WeakSet();
let timer = null;
function watch(doc) {
  if (!doc || watched.has(doc)) return;
  watched.add(doc);
  doc.on?.((kind) => { if (kind === 'change' && CC.res && !CC.stale && !timer) timer = setTimeout(() => { timer = null; checkSig(); }, 200); });
}
function checkSig() { if (CC.res && !CC.stale && CC.sig !== signature()) outdate(); }
function clear() { CC.run?.job.stop(); CC.run = CC.res = CC.meta = CC.stamp = CC.ents = null; CC.stale = false; CC.limit = {}; }
function onLoad() { clear(); CC.skip.clear(); queueMicrotask(refresh); }

// ---------------- çalıştırma ----------------
/** Pafta nesneleri, okuma anındaki sırayla (kimlik "pafta:sıra") */
const entsOf = (m) => new Map((m.layouts || []).map((l) => [l.name, l._doc ? l._doc.order.map((id) => l._doc.items.get(id)?.e) : [...(l.entities || [])]]));
const spacesOf = (m) => ['', ...(m?.layouts || []).map((l) => l.name)];
/** Denetimi başlatır; sonuç CC.res. o: startCheck seçenekleri (test) */
export async function start(o = {}) {
  const m = model();
  if (!m) return null;
  CC.run?.job.stop();
  const spaces = spacesOf(m).filter((s) => !CC.skip.has(s)), P = CC.panels ? H().project?.() : null;
  if (!spaces.length) { msg(t('Bakılacak en az bir çizim alanı seçin'), true); return null; }
  watch(m); onDocLoad(m, onLoad);
  const { areas } = stored(), sig = signature(), st = docStamp(m), at = Date.now();
  const ents = entsOf(m);
  const run = { changed: false, text: t('Çizim okunuyor…'), ratio: 0, job: null };
  CC.stamp = st;
  run.job = startCheck(m, { panels: P?.list || null, source: P?.source || null, areas, spaces, ...o, onProgress: (p) => progress(run, p) });
  CC.run = run;
  refresh();
  try {
    const res = await run.job.done;
    if (CC.run !== run) return null;
    CC.run = null;
    if (!res || !stampValid(st, model())) return null;
    Object.assign(CC, { res, stale: run.changed || sig !== signature(), sig, ents, limit: {}, meta: { at, file: docName(), spaces, panels: !!P, areas: JSON.stringify(areas) } });
    msg(`${t('Çapraz kontrol')}: ${res.text}`);
    return res;
  } catch (err) {
    if (CC.run === run) CC.run = null;
    msg(t('Çapraz kontrol tamamlanamadı: {message}', { message: err.message }), true);
    return null;
  } finally { refresh(); }
}
export function stop() {
  if (!CC.run) return;
  CC.run.job.stop(); CC.run = null;
  msg(t('Çapraz kontrol durduruldu'));
  refresh();
}
function progress(run, p) {
  if (CC.run !== run) return;
  run.text = { read: t('Cetvel ve şemalar okunuyor ({k}/{n})…', { k: p.k, n: p.n }), plan: t('Plan okunuyor…'), compare: t('Karşılaştırılıyor…') }[p.stage] || t('Çizim okunuyor…');
  run.ratio = p.stage === 'flatten' ? 0.3 * (p.done / (p.total || 1)) : p.stage === 'read' ? 0.3 + 0.5 * ((p.k - 1) / (p.n || 1)) : p.stage === 'plan' ? 0.8 : 0.9;
  if (bar) { bar.text.textContent = run.text; bar.el.value = run.ratio; }
}

// ---------------- çizimde göster ----------------
/** Çizim alanına geçer; '' model */
function goSpace(space) {
  const h = H(), m = model(), i = space ? (m.layouts || []).findIndex((l) => l.name === space) : -1;
  if (space && i < 0) return false;
  const there = space ? h.app?.inLayout && h.app.layoutIndex === i && h.doc !== m : !h.app?.inLayout && h.doc === m;
  if (!there) h.app?.setLayout?.(i);
  return true;
}
/** Sonuçtaki kimlik → {space, id | e} */
function locate(id, ents = CC.ents) {
  if (model().items.has(id)) return { space: '', id };
  const k = typeof id === 'string' ? id.lastIndexOf(':') : -1;
  if (k < 0) return null;
  const space = id.slice(0, k), e = ents?.get(space)?.[+id.slice(k + 1)];
  return e ? { space, e } : null;
}
/** Nesneleri seçer ve yakınlaşır; gerekirse paftasına geçer. Nesnesi olmayan belgede kutusuna yakınlaşır */
export function show(ids, box = null, space = '', from = CC) { // from: {stamp, ents} başka okumanın sonucu (CIZIMDENPANO)
  if (!stampValid(from.stamp, model())) { if (from === CC) { clear(); refresh(); } return 0; }
  const h = H(), at = ids.map((id) => locate(id, from.ents)).filter(Boolean), gone = () => { msg(t('Nesne artık çizimde yok: denetimi yenileyin'), true); return 0; };
  if (!at.length && (ids.length || !box)) return gone();
  const cur = h.app?.inLayout ? model().layouts?.[h.app.layoutIndex]?.name : '', to = !at.length ? space : at.some((x) => x.space === cur) ? cur : at[0].space;
  if (!goSpace(to)) { msg(t('{space} paftası artık yok', { space: to }), true); return 0; }
  const d = h.doc, here = at.filter((x) => x.space === to), want = new Set(here.map((x) => x.e).filter(Boolean)), uids = new Set([...want].map((e) => e.uid).filter(Boolean));
  const got = here.filter((x) => x.id != null && d.items.has(x.id)).map((x) => x.id);
  if (want.size) for (const [id, it] of d.items) if (want.has(it.e) || uids.has(it.e?.uid)) got.push(id);
  if (!got.length && at.length) return gone();
  h.editor.sel.clear();
  for (const id of got) h.editor.sel.add(id);
  h.editor.selectionChanged?.();
  const b = got.length ? got.map((id) => d.items.get(id).bbox).filter(Boolean).reduce((p, q) => (p ? [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[2], q[2]), Math.max(p[3], q[3])] : [...q]), null) : [...box];
  if (b) h.renderer.zoomBox(b, 0.2);
  h.renderer.request?.();
  if (got.length) msg(tn('{n} nesne seçildi', got.length));
  return got.length || 1;
}

// ---------------- elle gösterilen alan ----------------
const kindName = (k) => ({ schedule: t('pano cetveli'), diagram: t('tek hat şeması'), skip: t('okunmayacak alan') }[k]);
function areaTool(ed, kind = null, done = addArea) {
  let a = null;
  return {
    prompt: t('Alanın ilk köşesi ({kind}):', { kind: kindName(kind || CC.kind) }),
    onPoint(p) {
      if (!a) { a = p; ed.setPrompt(t('Karşı köşe:')); return; }
      if (Math.abs(p[0] - a[0]) < 1e-9 || Math.abs(p[1] - a[1]) < 1e-9) { msg(t('Pencere alanı sıfır — farklı bir köşe seçin'), true); return; }
      ed.finishTool();
      done([Math.min(a[0], p[0]), Math.min(a[1], p[1]), Math.max(a[0], p[0]), Math.max(a[1], p[1])]);
    },
    preview(ctx, r, c) {
      if (!a || !c) return;
      const [x0, y0] = r.toScreen(a[0], a[1]), [x1, y1] = r.toScreen(c[0], c[1]);
      ctx.save(); ctx.setLineDash([6, 4]); ctx.strokeStyle = '#00c8ff'; ctx.strokeRect(Math.min(x0, x1) + 0.5, Math.min(y0, y1) + 0.5, Math.abs(x1 - x0), Math.abs(y1 - y0)); ctx.restore();
    },
  };
}
/** Alanı projeye yazar ve denetimi yeniden çalıştırır (o: test) */
export function addArea(box, kind = CC.kind, name = CC.name.trim(), o = {}, run = start) {
  const h = H(), m = model(), space = h.doc === m ? '' : (m.layouts || []).find((l) => l._doc === h.doc)?.name;
  if (space == null) { msg(t('Alan yalnız model alanında ya da bir paftada gösterilebilir'), true); return null; }
  const ok = change(t('Çapraz kontrol: elle gösterilen alan'), (q) => {
    const n = Math.max(0, ...q.areas.map((x) => +/\d+$/.exec(x.id)?.[0] || 0)) + 1;
    q.areas.push({ id: `A${n}`, space, box, kind, ...(name && kind !== 'skip' ? { name } : {}) });
  });
  if (!ok) return null;
  CC.name = '';
  CC.skip.delete(space);
  return run(o);
}
const dropArea = (id) => { if (change(t('Çapraz kontrol: alan kaldırıldı'), (o) => { o.areas = o.areas.filter((a) => a.id !== id); }) && CC.res) start(); };

// ---------------- dışa aktarma ----------------
/** Pencerede görünen sonucun girdileri: rapor yeniden denetlemez, sonuç eskiyse bunu yazar */
const viewArgs = () => { checkSig(); return { ...CC.meta, known: stored().known, stale: CC.stale }; };
export async function exportAs(kind) {
  if (!CC.res || !stampValid(CC.stamp, model())) { msg(t('Önce denetimi başlatın'), true); return; }
  const o = viewArgs(), name = `${baseName(CC.meta.file)}_capraz_kontrol.${kind}`;
  if (kind === 'csv') await H().saveBlob(name, crosscheckCsv(CC.res, o), 'text/csv;charset=utf-8', [{ name: 'CSV', extensions: ['csv'] }]);
  else await H().saveBlob(name, await buildCrosscheckPdf(CC.res, o), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
}
const doExport = (kind) => exportAs(kind).catch((err) => msg(t('Dosya yazılamadı: {message}', { message: err.message }), true));

// ---------------- sekme ----------------
let panelEl = null, bar = null;
function refresh() { if (panelEl && panelEl.isConnected !== false) { try { render(panelEl); } catch (err) { console.warn('Çapraz kontrol sekmesi', err); } } }
function showTab() {
  const b = typeof document !== 'undefined' && document.querySelector(`.tab[data-tab="x-${KEY}"]`);
  if (b) b.click(); else refresh();
}
const STATUS_COLOR = { ok: 'inherit', part: 'var(--warn)', none: 'var(--danger, #d32f2f)', skip: 'var(--muted, #888)' };
const SEV_COLOR = { 1: 'var(--danger, #d32f2f)', 2: 'var(--warn)', 3: 'var(--muted, #888)' };
const LINE = 'padding:3px 0;border-bottom:1px solid var(--line, #3334)', ROW = 'gap:4px;align-items:center';

function render(el) {
  panelEl = el; bar = null;
  const h0 = H(), m = model();
  if (!h0 || !m) return;
  const { h } = h0, btn = (label, title, onclick, o = {}) => h('button', { class: 'btn small', type: 'button', title, onclick, ...o }, label);
  onDocLoad(m, onLoad); watch(m);
  if (CC.stamp && !stampValid(CC.stamp, m)) clear();
  checkSig();
  const open = new Set([...(el.querySelectorAll?.('details') || [])].filter((d) => d.open).map((d) => d.dataset.k)), top = el.scrollTop;
  const fold = (k, title, ...kids) => h('details', { 'data-k': k, open: open.has(k) }, h('summary', { style: 'cursor:pointer' }, title), ...kids);
  const head = (s) => h('h4', { style: 'margin:8px 0 2px' }, s);
  const busy = !!CC.run, ro = locked(), { areas } = stored(), roText = t('İnceleme modunda işaret ve alan kaydedilmez.');
  el.textContent = '';
  el.append(h('p', { class: 'note cc-notice', style: 'margin:0 0 6px;font-weight:600' }, t('Deneme: sonuç elle denetimin yerine geçmez')));

  // çizim ve bakılacak yerler
  const F = registry.fileTabs, tabs = F?.tabs || [], unnamed = t('Adsız çizim');
  const file = tabs.length > 1
    ? h('select', { class: 'cc-file', title: t('Denetlenecek çizim'), disabled: busy, onchange: (e) => { const x = tabs[+e.target.value]; if (x && x !== F.active) F.switchTo(x); } }, ...tabs.map((x, i) => h('option', { value: String(i), selected: x === F.active }, F.info(x).name || unnamed)))
    : h('span', {}, docName() || unnamed);
  const check = (label, on, set) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: on, disabled: busy, onchange: (e) => set(e.target.checked) }), label);
  el.append(h('div', { class: 'row', style: `flex-wrap:wrap;${ROW}` }, h('span', { class: 'muted' }, t('Çizim')), file),
    h('div', { class: 'cc-spaces', style: 'max-height:9em;overflow:auto;margin:4px 0' },
      ...spacesOf(m).map((s) => check(s || t('Model alanı'), !CC.skip.has(s), (on) => { if (on) CC.skip.delete(s); else CC.skip.add(s); })),
      check(t('PANO verisi'), CC.panels, (on) => { CC.panels = on; })));
  el.append(h('div', { class: 'row', style: `flex-wrap:wrap;margin-bottom:6px;${ROW}` },
    busy ? btn(t('Durdur'), t('Denetimi durdurur; önceki sonuç kalır'), stop) : btn(CC.res ? t('Yeniden başlat') : t('Başlat'), 'CAPRAZKONTROL', () => { start(); }, { class: 'btn small primary' }),
    CC.res && !busy ? btn('PDF', t('Sonucun listesi (PDF)'), () => doExport('pdf')) : null, CC.res && !busy ? btn('CSV', t('Sonucun listesi (CSV)'), () => doExport('csv')) : null));
  if (busy) {
    bar = { text: h('span', {}, CC.run.text), el: h('progress', { max: 1, value: CC.run.ratio, style: 'width:100%' }) };
    el.append(h('div', { class: 'cc-run' }, bar.text, bar.el));
  }

  // elle gösterme
  const pick = h('select', { title: t('Alanda ne var'), disabled: ro, onchange: (e) => { CC.kind = e.target.value; } }, ...AREA_KINDS.map((k) => h('option', { value: k, selected: k === CC.kind }, kindName(k))));
  const goArea = (a) => { if (!goSpace(a.space)) { msg(t('{space} paftası artık yok', { space: a.space }), true); return; } H().renderer.zoomBox(a.box, 0.2); H().renderer.request?.(); };
  el.append(fold('area', `${t('Alanı elle göster')}${areas.length ? ` (${areas.length})` : ''}`,
    h('p', { class: 'muted', style: 'margin:4px 0' }, t('Bir cetvel ya da şema bulunamadıysa veya yanlış okunduysa çevresine pencere çizin ve ne olduğunu seçin. Alanın içi yalnız böyle okunur.')),
    h('div', { class: 'row', style: `flex-wrap:wrap;${ROW}` }, pick,
      h('input', { type: 'text', class: 'cc-name', placeholder: t('Pano adı (isteğe bağlı)'), value: CC.name, disabled: ro, oninput: (e) => { CC.name = e.target.value; } }),
      btn(t('Pencere çiz…'), ro ? roText : t('Çizimde iki köşe seçin'), () => h0.editor.run('crosscheckarea'), { disabled: ro || busy })),
    ...areas.map((a) => h('div', { class: 'row cc-area', style: ROW }, h('span', { style: 'flex:1' }, [kindName(a.kind), a.name, a.space || t('Model alanı')].filter(Boolean).join(' · ')),
      btn(t('Git'), t('Alana yakınlaşır'), () => goArea(a)), btn(t('Kaldır'), t('Alan kendiliğinden okumaya döner'), () => dropArea(a.id), { disabled: ro || busy })))));

  if (!CC.res) {
    if (!busy) el.append(h('p', { class: 'muted' }, t('Plan, pano cetveli, tek hat şeması ve PANO verisi okunup karşılaştırılır. Çizim değişmez, hiçbir şey dışarı gönderilmez.')));
    el.scrollTop = top;
    return;
  }
  const V = buildView(CC.res, viewArgs()), go = (s) => (s.ids.length || s.box ? btn(t('Çizimde göster'), t('Nesneleri seçer ve yakınlaşır'), () => show(s.ids, s.box, s.space)) : null);
  if (V.stale) el.append(h('p', { class: 'bad cc-stale', style: 'font-weight:600' }, V.stale));
  // 1. belgeler
  el.append(head(t('Okunan ve okunamayan belgeler')), h('div', { class: 'cc-count' }, [V.count, V.absent].filter(Boolean).join(' ')),
    ...V.docs.map((d) => h('div', { class: 'cc-doc', style: LINE },
      h('div', { class: 'row', style: ROW }, h('span', { style: 'flex:1' }, h('b', {}, d.name), ` ${[d.what, d.place, d.rows ? tn('{n} satır', d.rows) : ''].filter(Boolean).join(' · ')}`), h('span', { class: 'cc-status', style: `color:${STATUS_COLOR[d.status]}` }, d.statusText), go(d)),
      d.why ? h('div', { class: 'muted', style: 'font-size:90%' }, d.why) : null)));
  // 2. özet
  el.append(h('div', { class: 'result cc-summary', style: 'margin:8px 0' }, h('b', { class: V.conflicts.length ? 'bad' : '' }, V.summary), h('div', { class: 'muted', style: 'font-size:90%' }, `${V.at} · ${V.file || unnamed} · ${V.scope}`)));
  // 3. çelişkiler
  const sides = (x) => x.sides.map((s) => h('div', { class: 'row cc-side', style: `margin-left:10px;${ROW}` }, h('span', { style: 'flex:1' }, `${s.label}: `, h('b', {}, s.text), ' ', h('span', { class: 'muted' }, `(${s.conf})`)), go(s)));
  const some = (k, list, one) => { const n = CC.limit[k] || PAGE; return [...list.slice(0, n).map(one), list.length > n ? btn(tn('{n} madde daha göster', list.length - n), '', () => { CC.limit[k] = n + PAGE; render(el); }) : null].filter(Boolean); };
  const item = (x) => h('div', { class: 'cc-conflict', style: LINE },
    h('div', {}, h('span', { style: `color:${SEV_COLOR[x.severity]}` }, `${x.severityText} · ${x.conf} · `), x.message), ...sides(x),
    h('div', { style: 'margin-left:10px' }, x.known ? btn(t('İşareti kaldır'), ro ? roText : t('Çelişki yeniden listeye girer'), () => mark(x, false), { disabled: ro }) : btn(t('Biliniyor'), ro ? roText : t('Projede saklanır; değerlerden biri değişince çelişki geri gelir'), () => mark(x, true), { disabled: ro })));
  if (V.conflicts.length) el.append(head(t('Çelişkiler')), ...some('c', V.conflicts, item));
  if (V.known.length) el.append(fold('known', `${t('Biliniyor olarak işaretlenenler')} (${V.known.length})`, ...some('k', V.known, item)));
  // 4. karşılaştırılamayanlar
  if (V.unknown.length) {
    el.append(head(t('Karşılaştırılamayanlar')));
    for (const g of V.unknown) el.append(fold(`u-${g.reason}`, `${g.text}: ${tn('{n} madde', g.items.length)}`, ...some(`u-${g.reason}`, g.items, (x) => h('div', { class: 'cc-unknown', style: LINE }, x.message, ...sides(x)))));
  }
  el.scrollTop = top;
}
registerTab({ key: KEY, label: t('Çapraz kontrol'), render: (el) => { try { render(el); } catch (err) { console.warn('Çapraz kontrol sekmesi', err); el.textContent = t('Çapraz kontrol sekmesi çizilemedi: {message}', { message: err.message }); } } });

registerCommand(['CAPRAZKONTROL', 'ÇAPRAZKONTROL', 'CROSSCHECK'], 'crosscheck');
registerAction('crosscheck', () => showTab());
registerTool('crosscheckarea', (ed) => areaTool(ed));
registerMenuItem({ label: t('Çapraz kontrol: plan, cetvel ve tek hat birbirini tutuyor mu (deneme)…'), kbd: 'CAPRAZKONTROL', run: () => getHost()?.editor.run('crosscheck') });

export { render as _render, areaTool as _areaTool };
// CIZIMDENPANO (src/ext/readpanels.js) aynı alan işaretlerini ve çizimde göstermeyi kullanır
export { stored as _stored, change as _change, goSpace as _goSpace, entsOf as _entsOf, spacesOf as _spacesOf, locate as _locate, kindName as _kindName };
