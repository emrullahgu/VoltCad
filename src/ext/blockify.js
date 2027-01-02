// BLOKLAŞTIR (BLOCKIFY): patlatılmış sembol gruplarını bulup INSERT'e çevirme.
// Saf mantık: src/blockify.js · Belge: docs/features/blockify.md
//   BLOKLASTIR, BLOKLAŞTIR, BLOCKIFY        seçili nesneler örnek: (kütüphanede tanınmazsa baz noktası + blok adı) → arama
//   BLOKLASTIRTUMU, BLOCKIFYALL             kütüphane kipi: çizimdeki blok tanımları + 36 yerleşik sembol birlikte aranır
//                                           (önceden seçim varsa yalnız seçim içinde)
//   BLOKLASTIRUYGULA, BLOCKIFYAPPLY         önizlemedeki eşleşmeleri dönüştür (tek geri alma adımı)
//   BLOKLASTIRKAPAT, BLOCKIFYCLOSE          önizlemeyi kapat
// Önizleme: eşleşmeler yeşil, dönüştürülebilir şüpheliler turuncu, kısmi eşleşmeler kırmızı çerçeve (çizim üstünde kaplama);
// liste ve ayarlar "Bloklaştır" sekmesinde. Ayarlar .vcad'de belge verisi olarak saklanır (registerNativeHook 'blockify').
import { registerCommand, registerAction, registerTool, registerMenuItem, registerTab, registerNativeHook, getHost, onActiveDoc } from '../ext-api.js';
import {
  DEFAULTS, buildTemplate, buildIndex, blockify, libraryBlocks, identifyTemplate, planConversion, blockFromTemplate,
  templateSummary, REASON_LABEL, assignTexts, withAttdefs,
} from '../blockify.js';
import { rebuildBlockRefs } from '../arrays.js';
import { ensureSymbolBlock } from '../symbols.js';
import { freshIdentity } from '../dxfident.js';
import { newId } from '../editor.js';
import { apply } from '../geometry.js';
import { t, numLocale } from '../i18n.js';
import { blockText } from '../symtext.js';

/** Eşleşmenin gösterilen adı: VoltCAD sembolü arayüz dilinde, başka blokta kendi etiketi */
const shownLabel = (m) => { const s = blockText(m.name); return s === m.name ? m.label || m.name : s; };

/** Oturum durumu */
const S = {
  doc: null, mode: 'sample', template: null, ident: null, sampleIds: null, scopeIds: null, newBlock: null, name: '',
  result: null, accept: new Set(), opts: { ...DEFAULTS }, lastMs: 0, sampleEnts: null, base: null,
};
const OPT_KEYS = ['tol', 'mirror', 'scaleMin', 'scaleMax', 'attrs', 'attrRadius', 'sampleTextsAsAttr', 'interior', 'competitors', 'partial'];

// ---------------- kayıtlar ----------------
registerCommand(['BLOKLASTIR', 'BLOKLAŞTIR', 'BLOCKIFY'], 'blockify');
registerCommand(['BLOKLASTIRTUMU', 'BLOKLAŞTIRTÜMÜ', 'BLOCKIFYALL'], 'blockifyall');
registerCommand(['BLOKLASTIRUYGULA', 'BLOKLAŞTIRUYGULA', 'BLOCKIFYAPPLY'], 'blockifyapply');
registerCommand(['BLOKLASTIRKAPAT', 'BLOKLAŞTIRKAPAT', 'BLOCKIFYCLOSE'], 'blockifyclose');
registerAction('blockify', (ed) => startSample(ed), { needsSel: true });
registerAction('blockifyall', (ed) => startLibrary(ed));
registerAction('blockifyapply', (ed) => applyResult(ed));
registerAction('blockifyclose', (ed) => { clear(); ed.app.message?.(t('Bloklaştır önizlemesi kapatıldı')); });
registerTool('blockifybase', (ed) => baseTool(ed));
registerMenuItem({ label: t('Bloklaştır (seçimi örnek al) — BLOKLASTIR'), kbd: 'BLOKLASTIR', run: () => getHost().editor.run('blockify') });
registerMenuItem({ label: t('Bloklaştır (kütüphanedeki tüm semboller) — BLOCKIFYALL'), kbd: 'BLOKLASTIRTUMU', run: () => getHost().editor.run('blockifyall') });
registerTab({ key: 'blockify', label: t('Bloklaştır'), render: (el) => renderPanel(el) });
// belge kapsamlı ayarlar (.vcad docExt.blockify); varsayılandan farklı olanlar yazılır
registerNativeHook({
  key: 'blockify',
  save: (doc) => {
    const o = doc?._blockifyOpts;
    if (!o) return undefined;
    const out = {};
    for (const k of OPT_KEYS) {
      const v = o[k];
      if (v === DEFAULTS[k] || v == null) continue;
      if (typeof v === 'boolean') out[k] = v;
      else if (typeof v === 'number' && !Number.isNaN(v)) out[k] = v === Infinity ? null : v; // JSON'da Infinity yok → null
    }
    return Object.keys(out).length ? out : undefined;
  },
  load: (doc, data) => {
    if (!data || typeof data !== 'object') { if (doc) delete doc._blockifyOpts; return; }
    const o = {};
    for (const k of OPT_KEYS) if (k in data) o[k] = data[k] === null ? Infinity : data[k];
    doc._blockifyOpts = o;
  },
});

// ---------------- yardımcılar ----------------
const nf = (v, d = 2) => (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d });
function currentOpts(doc) {
  const o = { ...DEFAULTS, ...S.opts, ...(doc?._blockifyOpts || {}) };
  S.opts = o;
  return o;
}
function saveOpts(doc) {
  if (!doc) return;
  const o = {};
  for (const k of OPT_KEYS) o[k] = S.opts[k];
  doc._blockifyOpts = o;
}
/** Eşleşmenin nesneleri aramadan beri değişmedi: taşınan nesnenin yerine eski yerinde blok çizilmez */
const unchanged = (doc, m) => m.ids.every((id) => doc?.items.has(id) && S.snap?.get(id) === JSON.stringify(doc.items.get(id).e));
/** Aramanın sonucunu değiştiren ayarlar: sonuç başka ayarlarla bulunduysa uygulanmaz */
const searchKey = (o) => ['tol', 'scaleMin', 'scaleMax', 'mirror', 'interior', 'competitors'].map((k) => String(o[k])).join('|');
const usable = (doc) => (it) => !doc.isLocked?.(it) && doc.isVisible?.(it) !== false;
function suggestName(doc) {
  let i = 1;
  while (doc.blocks.has(`BLOK_${i}`)) i++;
  return `BLOK_${i}`;
}
function showPanel() {
  const b = typeof document !== 'undefined' && document.querySelector('.tab[data-tab="x-blockify"]');
  if (b) b.click(); else if (panelEl) renderPanel(panelEl);
}
function clear() {
  S.result = null; S.template = null; S.ident = null; S.accept.clear(); S.newBlock = null;
  getHost()?.renderer?.request();
  if (panelEl) renderPanel(panelEl);
}
function selectIds(ids) {
  const ed = getHost().editor;
  ed.sel.clear();
  for (const id of ids) if (ed.doc.items.has(id)) ed.sel.add(id);
  ed.selectionChanged();
}
function zoomTo(m) {
  const H = getHost();
  const r = Math.max(m.radius * 2.5, 1e-6);
  H.renderer.zoomBox([m.center[0] - r, m.center[1] - r, m.center[0] + r, m.center[1] + r], 0.05);
}
function bboxCenter(ents) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const T = buildTemplate(ents);
  const b = T.bbox;
  if (Number.isFinite(b[0])) { x0 = b[0]; y0 = b[1]; x1 = b[2]; y1 = b[3]; }
  return Number.isFinite(x0) ? [(x0 + x1) / 2, (y0 + y1) / 2] : [0, 0];
}

// ---------------- örnek kipi ----------------
function startSample(ed) {
  const doc = ed.doc;
  const ids = [...ed.sel].filter((id) => doc.items.has(id));
  const ents = ids.map((id) => doc.items.get(id).e);
  const o = currentOpts(doc);
  S.doc = doc; S.mode = 'sample'; S.sampleIds = ids; S.sampleEnts = ents; S.scopeIds = null;
  const T0 = buildTemplate(ents, { sampleTextsAsAttr: o.sampleTextsAsAttr });
  if (T0.error) { ed.app.message?.(t('BLOKLAŞTIR: {error}', { error: T0.error }), true); return; }
  const library = libraryBlocks(doc);
  const ident = identifyTemplate(T0, library, o);
  if (ident) {
    S.ident = ident; S.template = ident.T; S.newBlock = null; S.name = ident.name;
    ed.app.message?.(t('BLOKLAŞTIR: örnek "{label}" bloğuyla aynı — çizimde aranıyor…', { label: shownLabel(ident) }));
    runSearch();
    return;
  }
  ed.sel.clear(); ed.selectionChanged();
  ed.run('blockifybase');
}

function baseTool(ed) {
  const center = bboxCenter(S.sampleEnts || []);
  const tv = {
    prompt: t('BLOKLAŞTIR — {length} nesne; yeni bloğun baz (ekleme) noktası <sınır kutusu ortası>:', { length: S.sampleIds?.length || 0 }),
    base: () => center,
    onPoint(p) { finish(p); },
    finish() { finish(center); },
  };
  let done = false;
  async function finish(p) {
    if (done) return; done = true;
    ed.finishTool();
    const doc = ed.doc;
    const name = await ed.app.askName?.(t('Yeni blok adı (örnekten)'), suggestName(doc));
    if (!name) { ed.app.message?.(t('BLOKLAŞTIR iptal edildi')); return; }
    if (doc.blocks.has(name)) { ed.app.message?.(t('"{name}" adında blok zaten var — başka ad verin', { name }), true); return; }
    const o = currentOpts(doc);
    const T = buildTemplate(S.sampleEnts, { base: p, name, label: name, sampleTextsAsAttr: o.sampleTextsAsAttr });
    if (T.error) { ed.app.message?.(t('BLOKLAŞTIR: {error}', { error: T.error }), true); return; }
    const notes = [];
    if (T.skipped.length) notes.push(t('{length} desteklenmeyen nesne örneğe katılmadı ({v})', { length: T.skipped.length, v: [...new Set(T.skipped.map((x) => x.type))].join(', ') }));
    if (T.geomN === 1) notes.push(t('Örnek tek geometrik nesne: aynı türdeki her nesne aday olur — sonuçları önizlemede denetleyin'));
    if (notes.length) getHost().toast(notes.join('\n')); // tek bildirim: ikincisi birincisini silerdi
    S.template = T; S.name = name; S.base = p;
    S.newBlock = blockFromTemplate(T, name);
    runSearch();
  }
  return tv;
}

// ---------------- kütüphane kipi ----------------
function startLibrary(ed) {
  const doc = ed.doc;
  S.doc = doc; S.mode = 'library'; S.template = null; S.ident = null; S.newBlock = null; S.name = '';
  S.scopeIds = ed.sel.size ? [...ed.sel] : null;
  runSearch();
}

// ---------------- arama + önizleme ----------------
function runSearch() {
  const H = getHost();
  const doc = S.doc || H.doc;
  const o = currentOpts(doc);
  const t0 = performance.now();
  let res;
  try {
    res = blockify(doc, {
      ...o, mode: S.mode, template: S.template, ids: S.scopeIds || undefined, filter: usable(doc),
      library: libraryBlocks(doc),
    });
  } catch (err) {
    console.error(err);
    H.toast(t('BLOKLAŞTIR hatası: {message}', { message: err.message }), true);
    return;
  }
  S.lastMs = performance.now() - t0;
  S.result = res; S.key = searchKey(o);
  S.snap = new Map([...res.matches, ...res.suspicious].flatMap((m) => m.ids).map((id) => [id, JSON.stringify(doc.items.get(id)?.e)]));
  S.accept.clear();
  H.renderer.request();
  const nS = res.suspicious.length;
  H.editor.app.message?.(t('BLOKLAŞTIR: {length} eşleşme{v}{v2} — "Bloklaştır" sekmesinden uygulayın (BLOKLASTIRUYGULA)', { length: res.matches.length, v: nS ? t(', {nS} şüpheli', { nS }) : '', v2: res.truncated ? t(' (süre sınırı — kapsamı daraltın)') : '' }));
  showPanel();
}

/** Seçili dönüşüm listesi: tüm eşleşmeler + onaylanan şüpheliler */
function selectedList() {
  const r = S.result;
  if (!r) return [];
  return [...r.matches, ...r.suspicious.filter((s) => s.convertible && S.accept.has(s.key))];
}

function applyResult(ed) {
  const H = getHost();
  const doc = S.doc || ed.doc;
  if (!S.result || doc !== ed.doc) { ed.app.message?.(t('Önce BLOKLASTIR ile arama yapın'), true); return; }
  const list = selectedList().filter((m) => unchanged(doc, m));
  if (!list.length) { ed.app.message?.(t('Dönüştürülecek eşleşme yok'), true); return; }
  const o = currentOpts(doc);
  if (S.key !== searchKey(o)) { ed.app.message?.(t('Ayarlar aramadan sonra değişti: önce "Yeniden ara" düğmesine basın'), true); return; }
  // blok tanımları: yeni (örnekten) ya da yerleşik sembol (çizimde yoksa) — geri almada kaldırılır
  const addBlocks = [];
  if (S.newBlock && !doc.blocks.has(S.newBlock.name)) {
    const b = structuredClone(S.newBlock);
    for (const e of b.entities) freshIdentity(doc, e, { uid: true });
    addBlocks.push(b);
  }
  const tmp = { blocks: new Map() };
  for (const m of list) if (!doc.blocks.has(m.name) && !addBlocks.some((b) => b.name === m.name) && !tmp.blocks.has(m.name)) {
    const b = ensureSymbolBlock(tmp, m.name);
    if (b) addBlocks.push(b);
  }
  const plan = planConversion(doc, list, { ...o, newId, filter: usable(doc), textIds: S.scopeIds || undefined });
  if (!plan.inserts.length) { ed.app.message?.(t('Nesneler değişmiş — yeniden arayın'), true); return; }
  // ATTRIB etiketleri için eksik ATTDEF'ler blok tanımına eklenir (yetim öznitelik kalmaz); mevcut tanım değişirse geri alınır
  const swapBlocks = []; // [eski, yeni]
  const fresh = (old, nb) => { for (const e of nb.entities.slice((old.entities || []).length)) freshIdentity(doc, e, { uid: true }); return nb; };
  for (const [name, defs] of plan.attdefs || []) {
    const k = addBlocks.findIndex((b) => b.name === name);
    if (k >= 0) { const nb = withAttdefs(addBlocks[k], defs); if (nb) addBlocks[k] = fresh(addBlocks[k], nb); continue; }
    const old = doc.blocks.get(name);
    const nb = withAttdefs(old, defs);
    if (nb) swapBlocks.push([old, fresh(old, nb)]);
  }
  for (const b of addBlocks) doc.blocks.set(b.name, b);
  for (const [, nb] of swapBlocks) doc.blocks.set(nb.name, nb);
  const swapped = swapBlocks.map(([, nb]) => nb.name);
  if (swapped.length) rebuildBlockRefs(doc, swapped);
  const hooks = addBlocks.length || swapBlocks.length ? {
    undo: () => {
      for (const b of addBlocks) if (doc.blocks.get(b.name) === b) doc.blocks.delete(b.name);
      for (const [old, nb] of swapBlocks) if (doc.blocks.get(nb.name) === nb) doc.blocks.set(nb.name, old);
      if (swapped.length) rebuildBlockRefs(doc, swapped);
    },
    redo: () => {
      for (const b of addBlocks) doc.blocks.set(b.name, b);
      for (const [, nb] of swapBlocks) doc.blocks.set(nb.name, nb);
      if (swapped.length) rebuildBlockRefs(doc, swapped);
    },
  } : null;
  const names = [...new Set(list.map((m) => shownLabel(m)))];
  doc.commit(t('Bloklaştır: {length} ekleme ({v}{v2})', { length: plan.inserts.length, v: names.slice(0, 3).join(', '), v2: names.length > 3 ? '…' : '' }), plan.changes, hooks);
  selectIds(plan.inserts);
  H.toast(t('{length} blok eklendi, {entities} nesne kaldırıldı{v} — tek adımda geri alınabilir', { length: plan.inserts.length, entities: plan.entities, v: plan.texts ? t(', {texts} yazı öznitelik oldu', { texts: plan.texts }) : '' }));
  S.result = null; S.accept.clear();
  H.renderer.request();
  if (panelEl) renderPanel(panelEl);
}

// ---------------- kaplama ----------------
function drawOverlay(ctx, r) {
  const H = getHost();
  const R = S.result;
  if (!H || !R || H.doc !== S.doc) return;
  const quad = (m) => {
    const b = m.T.bbox;
    const pad = Math.max((b[2] - b[0]), (b[3] - b[1])) * 0.08;
    return [[b[0] - pad, b[1] - pad], [b[2] + pad, b[1] - pad], [b[2] + pad, b[3] + pad], [b[0] - pad, b[3] + pad]].map(([x, y]) => r.toScreen(...apply(m.H, x, y)));
  };
  const draw = (m, stroke, fill, dash = []) => {
    const q = quad(m);
    if (q.every(([x, y]) => x < -50 || y < -50 || x > r.W + 50 || y > r.H + 50)) return;
    ctx.beginPath(); q.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath();
    ctx.setLineDash(dash); ctx.strokeStyle = stroke; ctx.fillStyle = fill; ctx.fill(); ctx.stroke();
  };
  ctx.save();
  ctx.lineWidth = 1.5;
  let n = 0;
  for (const m of R.matches) { if (++n > 20000) break; draw(m, 'rgba(40,200,90,.95)', 'rgba(40,200,90,.12)'); }
  for (const s of R.suspicious) {
    if (++n > 20000) break;
    if (s.convertible) draw(s, S.accept.has(s.key) ? 'rgba(40,200,90,.95)' : 'rgba(255,165,0,.95)', 'rgba(255,165,0,.10)', [5, 3]);
    else draw(s, 'rgba(255,77,79,.95)', 'rgba(255,77,79,.10)', [2, 3]);
  }
  ctx.restore();
}

// ---------------- panel ----------------
let panelEl = null;
function renderPanel(el) {
  panelEl = el;
  const H = getHost();
  if (!H) return;
  const { h } = H;
  const doc = H.doc;
  const o = currentOpts(doc);
  el.replaceChildren();
  const btn = (label, title, onclick, cls = 'btn small') => h('button', { class: cls, type: 'button', title, onclick }, label);
  el.append(h('div', { class: 'section-title' }, t('Bloklaştır — parçalanmış sembolleri bloğa çevir')));
  el.append(h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap' },
    btn(t('Seçimi örnek al'), t('Seçili nesneler örnek: aynı şekiller (döndürülmüş, ölçeklenmiş, aynalanmış) aranır (BLOKLASTIR)'), () => H.editor.run('blockify')),
    btn(t('Kütüphanedekilerin tümü'), t('Çizimdeki blok tanımları + yerleşik semboller birlikte aranır (BLOCKIFYALL)'), () => H.editor.run('blockifyall')),
    S.result ? btn(t('Kapat'), t('Önizlemeyi kaldır'), () => clear()) : null));
  // ayarlar
  const num = (key, label, title, step, scaleK = 1) => h('label', { title }, label, h('input', {
    type: 'number', step, min: '0', style: 'width:6em', value: Number.isFinite(o[key]) && o[key] > 0 ? String(+(o[key] * scaleK).toPrecision(6)) : '',
    onchange: (e) => { const v = +e.target.value; S.opts[key] = e.target.value === '' ? DEFAULTS[key] : v / scaleK; saveOpts(doc); if (S.result) renderPanel(el); },
  }));
  const chk = (key, label, title) => h('label', { class: 'chk', title }, h('input', { type: 'checkbox', checked: !!o[key], onchange: (e) => { S.opts[key] = e.target.checked; saveOpts(doc); if (S.result) renderPanel(el); } }), label);
  const stale = !!S.result && S.key !== searchKey(o);
  el.append(h('details', { open: !S.result || stale },
    h('summary', { class: 'muted', style: 'cursor:pointer' }, t('Ayarlar')),
    h('div', { class: 'prop-grid', style: 'margin-top:6px;gap:4px' },
      num('tol', t('Tolerans %'), t('Sembol boyuna göre konum/yarıçap toleransı (varsayılan %0,2)'), 'any', 100),
      num('scaleMin', t('En küçük ölçek'), t('Boş: sınırsız'), 'any'),
      num('scaleMax', t('En büyük ölçek'), t('Boş: sınırsız'), 'any'),
      num('attrRadius', t('Yazı arama payı'), t('Yazı, sembol sınır yarıçapı × (1 + pay) içindeyse öznitelik olur'), 'any')),
    h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px;margin-top:4px' },
      chk('mirror', t('Aynalı kopyalar'), t('Aynalanmış (yansımalı) kopyalar da aranır')),
      chk('attrs', t('Yakın yazılar → öznitelik'), t('Eşleşmenin yakınındaki TEXT nesneleri INSERT özniteliği (ATTRIB) olur')),
      chk('sampleTextsAsAttr', t('Örnek yazıları öznitelik'), t('Örnekteki yazılar sabit değil: ATTDEF olur; farklı yazılı kopyalar da bulunur (yeni örnek seçiminde geçerli)')),
      chk('interior', t('İçinde fazla nesne → şüpheli'), t('Sembolün sınırı içinde ek nesne varsa eşleşme şüpheli listesine alınır')),
      chk('competitors', t('Büyük sembolün parçası → şüpheli'), t('Örnek, kütüphanedeki daha büyük bir sembolün parçası olarak bulunduysa şüpheli listesine alınır'))),
    S.result ? btn(t('Yeniden ara'), t('Ayarlarla yeniden ara'), () => runSearch()) : null));
  const R = S.result;
  if (!R) {
    el.append(h('p', { class: 'note' }, t('Parçalanmış (EXPLODE) bir sembolün nesnelerini seçip BLOKLASTIR yazın: çizimdeki tüm kopyaları — döndürülmüş, ölçeklenmiş, aynalanmış — bulunur, önizlemede yeşil gösterilir ve tek geri alma adımıyla bloğa çevrilir. Kısmen silinmiş ya da başka bir sembolün parçası olan eşleşmeler ayrı "şüpheli" listesinde kalır.')));
    return;
  }
  if (stale) el.append(h('p', { class: 'bad' }, t('Ayarlar aramadan sonra değişti: önce "Yeniden ara" düğmesine basın')));
  const T = S.template;
  el.append(h('p', { class: 'muted' },
    S.mode === 'library' ? t('Kütüphane modu: {length} şablon{v}', { length: R.templates.length, v: S.scopeIds ? t(' · seçim ({length} nesne)', { length: S.scopeIds.length }) : t(' · tüm çizim') })
      : `${S.ident ? t('Tanınan blok: {label}', { label: shownLabel(S.ident) }) : t('Yeni blok: {name}', { name: S.name })} · ${templateSummary(T)}`,
    h('br'), t('{length} eşleşme · {length2} şüpheli · {lastMs} ms{v}', { length: R.matches.length, length2: R.suspicious.length, lastMs: nf(S.lastMs, 0), v: R.truncated ? t(' · süre sınırı aşıldı') : '' })));
  const list = selectedList();
  const texts = o.attrs ? assignTexts(doc, list, { ...o, filter: usable(doc), textIds: S.scopeIds || undefined }) : new Map();
  const nText = [...texts.values()].reduce((s, a) => s + a.length, 0);
  el.append(h('div', { class: 'row', style: 'gap:4px;margin:6px 0' },
    btn(t('Uygula ({listCount})', { listCount: list.length }), t('Eşleşmeleri bloğa çevir — tek geri alma adımı'), () => H.editor.run('blockifyapply'), 'btn primary'),
    nText ? h('span', { class: 'muted' }, t('{nText} yazı öznitelik olacak', { nText })) : null));
  // eşleşmeler (ada göre)
  const groups = new Map();
  for (const m of R.matches) { const g = groups.get(m.name) || { label: shownLabel(m), items: [] }; g.items.push(m); groups.set(m.name, g); }
  const ml = h('div', { class: 'find-results' });
  for (const g of groups.values()) {
    ml.append(h('div', { class: 'row', style: 'gap:4px;align-items:center' },
      h('button', { style: 'flex:1;min-width:0', title: t('Hepsini seç'), onclick: () => selectIds(g.items.flatMap((m) => m.ids)) }, `✔ ${g.label}`, h('small', {}, ` × ${g.items.length}`))));
    for (const m of g.items.slice(0, 200)) {
      ml.append(h('div', { class: 'row', style: 'gap:4px;padding-left:12px' },
        h('button', { style: 'flex:1;min-width:0', title: t('Göster ve seç'), onclick: () => { zoomTo(m); selectIds(m.ids); } },
          h('small', {}, t('({v}; {v2}) · {v3}° · ölçek {s}{v4}', { v: nf(m.pt[0]), v2: nf(m.pt[1]), v3: nf(m.rot * 180 / Math.PI, 1), s: nf(m.s, 3), v4: m.mir ? t(' · aynalı') : '' })))));
    }
  }
  el.append(h('details', { open: true }, h('summary', { class: 'section-title', style: 'cursor:pointer' }, t('Eşleşmeler — {length}', { length: R.matches.length })), ml));
  // şüpheliler
  if (R.suspicious.length) {
    const sl = h('div', { class: 'find-results' });
    for (const s of R.suspicious.slice(0, 500)) {
      const cb = s.convertible ? h('input', { type: 'checkbox', title: t('Yine de dönüştür'), checked: S.accept.has(s.key), onchange: (e) => { if (e.target.checked) S.accept.add(s.key); else S.accept.delete(s.key); H.renderer.request(); renderPanel(el); } }) : null;
      sl.append(h('div', { class: 'row', style: 'gap:4px;align-items:center' }, cb,
        h('button', { style: 'flex:1;min-width:0', title: t('Göster ve seç'), onclick: () => { zoomTo(s); selectIds(s.ids); } },
          `⚠ ${shownLabel(s)} — ${REASON_LABEL[s.reason] || s.reason}`, h('small', {}, ` ${s.detail}`))));
    }
    const tek = R.suspicious.filter((s) => s.reason === 'tek');
    el.append(h('details', { open: true }, h('summary', { class: 'section-title', style: 'cursor:pointer' }, t('Şüpheli — {length}', { length: R.suspicious.length })), sl,
      tek.length ? btn(t('Tek nesnelilerin tümünü onayla ({tekCount})', { tekCount: tek.length }), t('Tek nesneli sembol eşleşmeleri (ör. Buat = tek daire) çizimdeki her benzer nesneyi kapsar; önizlemede denetledikten sonra onaylayın'),
        () => { for (const s of tek) S.accept.add(s.key); H.renderer.request(); renderPanel(el); }) : null,
      h('p', { class: 'note' }, t('Kısmi eşleşmeler (kırmızı) dönüştürülmez. Turuncu olanlar işaretlenirse "Uygula" ile birlikte dönüştürülür. Tek nesneli semboller (ör. tek daire) kütüphane modunda kendiliğinden dönüştürülmez.'))));
  }
}

// ---------------- başlatma ----------------
let tries = 0;
function init() {
  const H = getHost();
  if (!H || !H.renderer || !H.modelDoc) { if (++tries < 400) setTimeout(init, 25); return; }
  const prev = H.renderer.overlay;
  H.renderer.overlay = (ctx, r) => { prev?.(ctx, r); try { drawOverlay(ctx, r); } catch { /* yok say */ } };
  onActiveDoc((k) => {
    if (k === 'load') { S.result = null; S.template = null; S.opts = { ...DEFAULTS }; }
    if (k === 'change' && S.result) { // nesneler değiştiyse önizlemedeki geçersiz eşleşmeler düşer
      const doc = S.doc;
      const ok = (m) => unchanged(doc, m);
      S.result.matches = S.result.matches.filter(ok);
      S.result.suspicious = S.result.suspicious.filter(ok);
      if (panelEl && panelEl.isConnected && !panelEl.classList.contains('hidden')) renderPanel(panelEl);
    }
  }, H);
}
if (typeof window !== 'undefined' && typeof document !== 'undefined') setTimeout(init, 0);
