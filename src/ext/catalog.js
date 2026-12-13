// Cihaz ve ürün kataloğu: "Katalog" sekmesi (arama/süzgeç), içe aktarma (CSV/XLSX sütun eşleme, ETIM xChange, BMEcat,
// VoltCAD paketi), akıllı nesneler (trafo, pano ana şalteri, devre koruma/kablo, sembol eklemeleri) ve kalıcılık.
// Saf mantık: src/catalog.js, src/catalog-import.js · Belgeler: docs/features/catalog.md, docs/formats/catalog.md
//   CATALOG, KATALOG                  Katalog sekmesini açar
//   CATIMPORT, KATALOGAL              dosyadan içe aktarma (CSV/XLSX → sütun eşleme penceresi)
//   CATEXPORT, KATALOGVER             katalog katmanını JSON paketi ya da CSV olarak dışa aktarır
//   CATASSIGN, KATALOGATA             seçili kaydı seçili sembol eklemelerine (INSERT) atar
//   CATINFO, KATALOGBILGI             seçili eklemelerin katalog kaydını gösterir
//   CATPLACE, KATALOGYERLESTIR        seçili kaydın sembolünü katalog kimliğiyle yerleştirir
//   CATSYNC, KATALOGESITLE            projedeki katalog başvurularını yeniden uygular (değerler katalogdan güncellenir)
//   CATCHECK, KATALOGDENETLE          katalog ve başvuru denetimi (geçersiz kayıt, eksik kimlik)
// Kalıcılık: proje katmanı pano projesinin eklenti verisinde (extData('catalog') → .vcad "panels" ve tarayıcı deposu);
// kullanıcı kütüphanesi IndexedDB'de ("voltcad-catalog"; masaüstünde de Electron'un IndexedDB'si); sembol eklemelerinin
// e.catalogId alanı .vcad'de doğrudan, DXF'te VOLTCAD XDATA'sında ("catid").
import {
  registerCommand, registerAction, registerMenuItem, registerTab, registerInit, registerXdataField, registerTxHook,
  registerReportSection, extData, getHost,
} from '../ext-api.js';
import {
  CatalogStore, CATALOG_SCHEMA, CATALOG_XKEY, KINDS, KIND_KEYS, LAYERS, LAYER_LABEL, CIRCUIT_DEVICE_KINDS, MAIN_DEVICE_KINDS, SYMBOL_FOR_KIND,
  validateRecord, recordSummary, applyTransformer, applyCable, applyDevice, applyMainDevice, syncProject, referencedIds,
  idbLibrary, memoryLibrary, makePackage, rangeText, poleLossOf,
} from '../catalog.js';
import { readCatalogFile, readXlsx, mapRows, guessMapping, catalogCsv, TARGET_FIELDS } from '../catalog-import.js';

const KEY = 'catalog';
const MAX_ROWS = 150;

/** Oturum durumu (testler de kullanır) */
export const S = {
  store: new CatalogStore(),
  lib: null, libReady: null, genericReady: null,
  sel: null, q: { text: '', kind: '', layer: '' },
  armed: null, panelEl: null, pdRef: null, loading: false,
};

// ---------------- jenerik kütüphane (Vite: tembel yüklenen JSON parçaları; Node testlerinde boş) ----------------
let GENERIC = {};
try { GENERIC = import.meta.glob('../../data/catalog/generic/*.json', { import: 'default' }); } catch { GENERIC = {}; }

/** Jenerik paketleri yükler. mods: {yol: paket | () => Promise<paket>} (testler doğrudan paket verir) */
export async function loadGeneric(mods = GENERIC) {
  for (const [p, m] of Object.entries(mods || {})) {
    try {
      const pkg = typeof m === 'function' ? await m() : m;
      const r = S.store.load('generic', pkg?.default ?? pkg);
      if (r.errors.length) console.warn(`Jenerik katalog ${p}: ${r.errors.length} geçersiz kayıt`, r.errors.slice(0, 3));
    } catch (err) { console.warn('Jenerik katalog yüklenemedi', p, err); }
  }
  rerender();
}

// ---------------- kullanıcı kütüphanesi ----------------
let libTimer = 0;
/** Kütüphane deposunu bağlar ve yükler (varsayılan IndexedDB; yoksa bellek) */
export async function initLibrary(lib = null) {
  S.lib = lib || (typeof indexedDB !== 'undefined' ? idbLibrary() : memoryLibrary());
  try {
    const pkg = await S.lib.load();
    if (pkg) { S.loading = true; try { S.store.load('user', pkg, { replace: true }); } finally { S.loading = false; } }
  } catch (err) { console.warn('Katalog kütüphanesi okunamadı', err); }
  rerender();
}
function saveLibrary() {
  clearTimeout(libTimer);
  libTimer = setTimeout(() => { S.lib?.save(S.store.exportPackage('user')).catch?.((err) => getHost()?.toast?.('Katalog kütüphanesi kaydedilemedi: ' + err.message, true)); }, 200);
}
/** Testler: bekleyen kütüphane kaydını hemen yazar */
export async function flushLibrary() { clearTimeout(libTimer); await S.lib?.save(S.store.exportPackage('user')); }

// ---------------- proje katmanı (pano projesinin eklenti verisi) ----------------
/** Proje katmanını, projenin eklenti verisiyle eşler (proje değiştiyse — .vcad açıldı — yeniden yükler) */
export function syncProjectLayer() {
  const H = getHost();
  if (!H?.project?.()) return;
  const pd = extData(KEY, { schema: CATALOG_SCHEMA, items: [] });
  if (S.pdRef === pd) return;
  S.pdRef = pd;
  S.loading = true;
  try {
    const r = S.store.load('project', Array.isArray(pd.items) ? pd.items : [], { replace: true });
    if (r.errors.length) H.toast?.(`Projedeki ${r.errors.length} katalog kaydı geçersiz (yok sayıldı)`, true);
  } catch (err) { S.store.clear('project'); console.warn('Proje kataloğu', err); } finally { S.loading = false; }
}
function writeProjectLayer() {
  const H = getHost();
  if (!H?.project?.()) return;
  const pd = extData(KEY, { schema: CATALOG_SCHEMA, items: [] });
  S.pdRef = pd;
  pd.schema = CATALOG_SCHEMA;
  pd.items = [...S.store.layers.project.values()].map((r) => structuredClone(r));
  try { H.saveProject?.(); } catch { /* yok say */ }
}
S.store.onChange((layer) => {
  if (S.loading) return;
  if (layer === 'user') saveLibrary();
  if (layer === 'project') writeProjectLayer();
  rerender();
});

/** Kimlikten kayıt (proje > kullanıcı > jenerik) */
export function lookup(id) { syncProjectLayer(); return S.store.get(id); }

// ---------------- kayıtlar ----------------
registerCommand(['CATALOG', 'KATALOG'], 'catalog');
registerCommand(['CATIMPORT', 'KATALOGAL', 'KATALOGICEAKTAR'], 'catimport');
registerCommand(['CATEXPORT', 'KATALOGVER', 'KATALOGDISAAKTAR'], 'catexport');
registerCommand(['CATASSIGN', 'KATALOGATA'], 'catassign');
registerCommand(['CATINFO', 'KATALOGBILGI'], 'catinfo');
registerCommand(['CATPLACE', 'KATALOGYERLESTIR'], 'catplace');
registerCommand(['CATSYNC', 'KATALOGESITLE'], 'catsync');
registerCommand(['CATCHECK', 'KATALOGDENETLE'], 'catcheck');

registerAction('catalog', () => showTab());
registerAction('catimport', () => { importFlow().catch((err) => getHost()?.toast?.('İçe aktarma: ' + err.message, true)); });
registerAction('catexport', () => { exportDialog(); });
registerAction('catassign', (ed) => { assignSelected(ed); });
registerAction('catinfo', (ed) => { infoSelected(ed); });
registerAction('catplace', (ed) => { placeSelected(ed); });
registerAction('catsync', (ed) => { const r = syncAll(); ed?.app?.message?.(r.text); });
registerAction('catcheck', () => { checkDialog(); });
registerMenuItem({ label: 'Cihaz kataloğu — CATALOG / KATALOG', kbd: 'KATALOG', run: () => getHost().editor.run('catalog') });
registerMenuItem({ label: 'Katalog içe aktar (CSV/XLSX/ETIM/BMEcat) — CATIMPORT', kbd: 'KATALOGAL', run: () => getHost().editor.run('catimport') });
registerMenuItem({ label: 'Katalog değerlerini projeye uygula — CATSYNC', kbd: 'KATALOGESITLE', run: () => getHost().editor.run('catsync') });
registerTab({ key: KEY, label: 'Katalog', render: (el) => renderTab(el) });

// sembol eklemelerinin katalog kimliği DXF'te (VOLTCAD XDATA)
registerXdataField({
  key: CATALOG_XKEY, label: 'Katalog kimliği',
  get: (e) => (e?.type === 'INSERT' && typeof e.catalogId === 'string' ? e.catalogId : ''),
  set: (e, v) => { if (typeof v === 'string' && v.trim()) e.catalogId = v.trim(); },
});

// "Sembolle yerleştir": silahlı sembol aracıyla eklenen INSERT'ler kimliği alır (aynı geri alma adımında)
registerTxHook({
  before: (doc, changes) => {
    const a = S.armed;
    if (!a) return;
    const ed = getHost()?.editor;
    if (ed && a.tool && ed.tool !== a.tool) { S.armed = null; return; }
    let hit = false;
    for (const c of changes) if (c.before == null && c.after?.type === 'INSERT' && c.after.name === a.block && !c.after.catalogId) { c.after.catalogId = a.id; hit = true; }
    if (hit && !a.tool) S.armed = null; // araç nesnesi bilinmiyorsa yalnız ilk yerleştirme
  },
});

registerInit((H) => {
  S.genericReady = loadGeneric().catch(() => {});
  S.libReady = initLibrary().catch(() => {});
  if (typeof window !== 'undefined' && H?.modelDoc?.on) H.modelDoc.on((k) => { if ((k === 'load' || k === 'change') && visible()) scheduleRender(); });
});

// rapor: kullanılan katalog kayıtlarının veri kaynakları ("standart noktalarla tahmin" / "üretici tablosu, tarih")
registerReportSection((D, ctx = {}) => {
  const H = getHost();
  const P = H?.project?.();
  if (!P) return;
  syncProjectLayer();
  const ids = referencedIds({ ...P, list: ctx.list || P.list, source: ctx.src ?? P.source }, modelInserts());
  if (!ids.length) return;
  D.heading('Katalog veri kaynakları', 2);
  D.kv(ids.map((id) => { const r = S.store.get(id); return [id, r ? `${r.description} — ${sourceText(r)}` : 'katalogda yok']; }));
  D.para('Jenerik kayıtlar standart noktalarına ve tipik değerlere dayanır; kesin değerlendirme için üretici verisi kullanılmalıdır.', 8);
});

// ---------------- yardımcılar ----------------
const nf = (v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : (+(+v).toFixed(d)).toLocaleString('tr-TR', { maximumFractionDigits: d }));
export function sourceText(r) {
  const s = r.source || {};
  const t = s.type === 'generic' ? 'jenerik' : s.type === 'import' ? 'içe aktarılmış' : 'kullanıcı';
  return `${t}${s.typical ? ', tipik değer' : ''}${s.ref ? ` — ${s.ref}` : ''}${s.date ? ` (${s.date})` : ''}`;
}
function modelInserts() {
  const d = getHost()?.modelDoc;
  if (!d) return [];
  const out = [];
  for (const id of d.order) { const e = d.items.get(id)?.e; if (e?.type === 'INSERT' && e.catalogId) out.push(e); }
  return out;
}
const visible = () => !!S.panelEl?.isConnected && S.panelEl.offsetParent !== null;
let renderTimer = 0;
function scheduleRender() { clearTimeout(renderTimer); renderTimer = setTimeout(() => rerender(), 250); }
function rerender() { if (S.panelEl && (typeof document === 'undefined' || S.panelEl.isConnected !== false)) { try { renderTab(S.panelEl); } catch (err) { console.warn('Katalog sekmesi', err); } } }
function showTab() {
  const b = typeof document !== 'undefined' && document.querySelector(`.tab[data-tab="x-${KEY}"]`);
  if (b) b.click(); else rerender();
}
function selectedInserts(ed) {
  const out = [];
  for (const id of ed?.sel || []) { const e = ed.doc.items.get(id)?.e; if (e?.type === 'INSERT') out.push({ id, e }); }
  return out;
}
function saveProject() { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }
const changeText = (ch) => ch.filter((c) => !/catalogId$/i.test(c.field)).map((c) => `${c.field} ${c.from === '' || c.from == null ? '—' : c.from} → ${c.to == null ? '—' : c.to}`).join(', ');

// ---------------- akıllı nesne işlemleri ----------------
/** Seçili kaydı seçili INSERT'lere atar (tek geri alma adımı); kaydı projeye gömer */
export function assignSelected(ed, id = S.sel) {
  const H = getHost();
  const ins = selectedInserts(ed);
  if (!id) { ed?.app?.message?.('Önce Katalog sekmesinde bir kayıt seçin', true); showTab(); return 0; }
  const rec = lookup(id);
  if (!rec) { ed?.app?.message?.(`Katalogda yok: ${id}`, true); return 0; }
  if (!ins.length) { ed?.app?.message?.('Katalog kaydı atanacak sembolleri (blok eklemeleri) seçin', true); return 0; }
  const changes = ins.filter(({ e }) => e.catalogId !== id).map(({ id: eid, e }) => ({ id: eid, before: structuredClone(e), after: { ...structuredClone(e), catalogId: id } }));
  if (changes.length) ed.doc.commit(`Katalog ata: ${id}`, changes);
  S.store.embed(id);
  H?.renderer?.request?.();
  ed?.app?.message?.(`${ins.length} sembole katalog kaydı atandı: ${rec.description}`);
  return changes.length;
}

function infoSelected(ed) {
  const ins = selectedInserts(ed).filter(({ e }) => e.catalogId);
  if (!ins.length) { showTab(); ed?.app?.message?.('Seçimde katalog kimliği taşıyan sembol yok'); return; }
  const ids = [...new Set(ins.map(({ e }) => e.catalogId))];
  S.sel = ids[0];
  showTab();
  ed?.app?.message?.(ids.map((id) => { const r = lookup(id); return r ? `${id}: ${r.description} (${recordSummary(r)})` : `${id}: katalogda yok`; }).join(' · '));
}

/** Seçili kaydın sembolünü (SYMBOL_FOR_KIND) yerleştirme aracı; eklenenler e.catalogId alır */
export function placeSelected(ed, id = S.sel) {
  const rec = id && lookup(id);
  if (!rec) { ed?.app?.message?.('Önce Katalog sekmesinde bir kayıt seçin', true); return false; }
  const block = SYMBOL_FOR_KIND[rec.kind];
  if (!block) { ed?.app?.message?.(`${KINDS[rec.kind]} için tanımlı sembol yok; bir bloğu seçip "Seçili sembollere ata" kullanın`, true); return false; }
  S.store.embed(id);
  const H = getHost();
  if (H?.app) H.app.activeSymbol = block;
  ed.run('symbol:' + block);
  S.armed = { id, block, tool: ed.tool || null };
  return true;
}

/** Projeye uygulama: hedef {type:'source'} | {type:'main', panel} | {type:'feeder', panel} | {type:'circuit', panel, index, part:'device'|'cable'} */
export function applyToProject(id, target) {
  const H = getHost();
  const P = H?.project?.();
  const rec = lookup(id);
  if (!P || !rec) throw new Error(rec ? 'Pano projesi yok' : `Katalogda yok: ${id}`);
  const pn = target.panel != null ? P.list.find((p) => p.name === target.panel) : null;
  if (target.panel != null && !pn) throw new Error(`Pano yok: ${target.panel}`);
  const ch = [], warnings = [];
  if (target.type === 'source') { P.source = P.source || { SkQ: '', Sr: '', uk: '', Pk: '', Ur: 400, c: 1.1 }; applyTransformer(P.source, rec, ch); }
  else if (target.type === 'main') applyMainDevice(pn, rec, {}, ch);
  else if (target.type === 'feeder') { pn.feeder = pn.feeder || {}; applyCable(pn.feeder, rec, { phase: '3F', where: `Pano ${pn.name} besleme` }, ch); }
  else if (target.type === 'circuit') {
    const c = pn.circuits[target.index];
    if (!c) throw new Error('Devre yok');
    const W = `Pano ${pn.name} devre ${c.no}`;
    if (rec.kind === 'CABLE') applyCable(c, rec, { where: W }, ch); else applyDevice(c, rec, { where: W, warnings }, ch);
  } else throw new Error('Bilinmeyen hedef');
  S.store.embed(id);
  saveProject();
  ch.warnings = warnings; // uyumsuzluk uyarıları (ör. kutup sayısı – devre fazı)
  return ch;
}

/** Tüm başvuruları yeniden uygular */
export function syncAll() {
  const H = getHost();
  const P = H?.project?.();
  if (!P) return { changes: [], missing: [], warnings: [], text: 'Pano projesi yok' };
  syncProjectLayer();
  const r = syncProject(P, (id) => S.store.get(id));
  for (const id of r.used) S.store.embed(id);
  const insMissing = modelInserts().filter((e) => !S.store.get(e.catalogId)).length;
  if (r.changes.length) saveProject();
  const text = `Katalog eşitleme: ${r.changes.length} alan güncellendi${r.missing.length ? `, ${r.missing.length} başvuru katalogda yok` : ''}${insMissing ? `, ${insMissing} sembolün kaydı yok` : ''}${r.warnings.length ? `, ${r.warnings.length} uyarı (${r.warnings.map((w) => w.msg).join('; ')})` : ''}`;
  return { ...r, insMissing, text };
}

// ---------------- dosya seçme / kaydetme ----------------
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

/** İçe aktarma akışı: dosya → (tablo ise eşleme penceresi) → önizleme → katmana yükleme */
export async function importFlow(file = null) {
  const H = getHost();
  const f = file || await pickFile('.csv,.txt,.tsv,.xlsx,.json,.xml,.vcat', [{ name: 'Katalog (CSV, XLSX, ETIM xChange JSON, BMEcat XML, VoltCAD JSON)', extensions: ['csv', 'txt', 'tsv', 'xlsx', 'json', 'xml', 'vcat'] }]);
  if (!f) return null;
  const res = readCatalogFile(f.name, f.data, { sourceRef: f.name });
  if (res.type === 'table') return mappingDialog(f, res);
  return previewDialog(f.name, res);
}

function previewDialog(name, res) {
  const H = getHost(), { h } = H;
  return H.openDlg((f, resolve, close) => {
    let layer = 'user', conflict = 'replace';
    const fmt = { 'etim-xchange': 'ETIM xChange', bmecat: 'BMEcat', voltcad: 'VoltCAD paketi' }[res.format] || res.format;
    f.append(h('h2', {}, `Katalog içe aktar — ${name}`),
      h('p', {}, `${fmt}: ${res.records.length} geçerli kayıt${res.errors.length ? `, ${res.errors.length} hatalı` : ''}${res.warnings.length ? `, ${res.warnings.length} uyarı` : ''}.`),
      layerConflictRow(h, (v) => { layer = v; }, (v) => { conflict = v; }),
      recordsPreview(h, res.records), issuesList(h, res.errors, res.warnings),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'),
        h('button', { class: 'btn primary', type: 'button', disabled: !res.records.length, onclick: () => { const r = commitImport(res.records, layer, conflict); resolve(r); close(); } }, 'İçe aktar')));
  });
}

function layerConflictRow(h, onLayer, onConflict) {
  return h('div', { class: 'prop-grid' },
    h('label', {}, 'Hedef'), h('select', { onchange: (e) => onLayer(e.target.value) }, h('option', { value: 'user', selected: true }, LAYER_LABEL.user), h('option', { value: 'project' }, `${LAYER_LABEL.project} (.vcad içinde)`)),
    h('label', {}, 'Aynı kimlik varsa'), h('select', { onchange: (e) => onConflict(e.target.value) }, h('option', { value: 'replace', selected: true }, 'Değiştir'), h('option', { value: 'skip' }, 'Atla'), h('option', { value: 'rename' }, 'Yeni kimlikle ekle')));
}
function recordsPreview(h, recs, n = 8) {
  if (!recs.length) return h('p', { class: 'muted' }, 'Geçerli kayıt yok.');
  return h('table', { class: 'count-table' },
    h('thead', {}, h('tr', {}, ...['Kimlik', 'Tür', 'Açıklama', 'Değerler'].map((t) => h('th', {}, t)))),
    h('tbody', {}, ...recs.slice(0, n).map((r) => h('tr', {}, h('td', {}, r.id), h('td', {}, r.kind), h('td', {}, r.description), h('td', {}, recordSummary(r)))),
      recs.length > n ? h('tr', {}, h('td', { colspan: '4', class: 'muted' }, `… ${recs.length - n} kayıt daha`)) : null));
}
function issuesList(h, errors, warnings, n = 12) {
  const items = [...errors.map((e) => ['bad', e]), ...warnings.map((w) => ['muted', w])];
  if (!items.length) return null;
  return h('details', { open: errors.length > 0 }, h('summary', {}, `Hatalar ve uyarılar (${items.length})`),
    ...items.slice(0, n).map(([cls, x]) => h('div', { class: cls, style: 'font-size:11px' }, `${x.row != null ? `satır ${x.row}` : x.where || ''}${x.id ? ` [${x.id}]` : ''}: ${x.msg}`)),
    items.length > n ? h('div', { class: 'muted' }, `… ${items.length - n} daha`) : null);
}

/** Kayıtları katmana yükler ve bildirir */
export function commitImport(records, layer = 'user', conflict = 'replace') {
  const H = getHost();
  if (layer === 'project') syncProjectLayer();
  const r = S.store.load(layer, records, { onConflict: conflict });
  H?.toast?.(`Katalog (${LAYER_LABEL[layer]}): ${r.added.length} eklendi, ${r.replaced.length} güncellendi${r.skipped.length ? `, ${r.skipped.length} atlandı` : ''}${r.errors.length ? `, ${r.errors.length} hatalı` : ''}`, !!r.errors.length);
  return r;
}

/** CSV/XLSX sütun eşleme penceresi */
function mappingDialog(file, table) {
  const H = getHost(), { h } = H;
  const dlg = H.$?.('#dlg');
  dlg?.classList?.add('wide');
  let rows = table.rows;
  let mapping = guessMapping(rows[0] || []);
  const st = { header: true, kind: '', layer: 'user', conflict: 'replace', ref: file.name, res: null };
  return H.openDlg((f, resolve, close) => {
    const mapBox = h('div'), prevBox = h('div');
    const fieldSel = (i) => h('select', { onchange: (e) => { mapping[i] = e.target.value ? { key: e.target.value, scale: 1 } : null; update(); } },
      h('option', { value: '' }, '— alınmaz —'),
      ...TARGET_FIELDS.map((fd) => h('option', { value: fd.key, selected: mapping[i]?.key === fd.key }, fd.label ?? fd.head)));
    function drawMap() {
      const head = rows[0] || [];
      const sample = rows.slice(st.header ? 1 : 0, (st.header ? 1 : 0) + 3);
      const n = Math.max(head.length, ...sample.map((r) => r.length), 0);
      mapBox.replaceChildren(h('table', { class: 'count-table' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Sütun'), h('th', {}, 'Örnek değerler'), h('th', {}, 'Katalog alanı'))),
        h('tbody', {}, ...Array.from({ length: n }, (_, i) => h('tr', {},
          h('td', {}, st.header ? String(head[i] ?? '') : `#${i + 1}`),
          h('td', { class: 'muted', style: 'font-size:11px' }, sample.map((r) => String(r[i] ?? '')).filter(Boolean).join(' · ').slice(0, 80)),
          h('td', {}, fieldSel(i)))))));
    }
    function update() {
      st.res = mapRows(rows, { mapping, header: st.header, kind: st.kind || null, sourceRef: st.ref, delimiter: table.delimiter });
      prevBox.replaceChildren(h('p', {}, `${st.res.records.length} geçerli kayıt${st.res.errors.length ? `, ${st.res.errors.length} hatalı satır` : ''}${st.res.warnings.length ? `, ${st.res.warnings.length} uyarı` : ''}`),
        recordsPreview(h, st.res.records), issuesList(h, st.res.errors, st.res.warnings));
      importBtn.disabled = !st.res.records.length;
    }
    const importBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => { const r = commitImport(st.res.records, st.layer, st.conflict); resolve(r); close(); } }, 'İçe aktar');
    const sheetSel = table.format === 'xlsx' && table.sheets?.length > 1
      ? h('select', { onchange: (e) => { const x = readXlsx(file.data, { sheet: +e.target.value }); rows = x.rows; mapping = guessMapping(rows[0] || []); drawMap(); update(); } }, ...table.sheets.map((s, i) => h('option', { value: String(i), selected: s === table.sheet }, s)))
      : null;
    f.append(h('h2', {}, `Katalog içe aktar — sütun eşleme (${file.name})`),
      h('div', { class: 'prop-grid' },
        sheetSel ? h('label', {}, 'Sayfa') : null, sheetSel,
        h('label', {}, 'İlk satır başlık'), h('input', { type: 'checkbox', checked: true, onchange: (e) => { st.header = e.target.checked; mapping = st.header ? guessMapping(rows[0] || []) : mapping; drawMap(); update(); } }),
        h('label', {}, 'Tür (sütun yoksa / kestirilemezse)'), h('select', { onchange: (e) => { st.kind = e.target.value; update(); } }, h('option', { value: '' }, 'açıklamadan kestir'), ...KIND_KEYS.map((k) => h('option', { value: k }, KINDS[k]))),
        h('label', {}, 'Veri kaynağı (rapora yazılır)'), h('input', { value: st.ref, oninput: (e) => { st.ref = e.target.value; update(); } })),
      layerConflictRow(h, (v) => { st.layer = v; }, (v) => { st.conflict = v; }),
      mapBox, prevBox,
      h('p', { class: 'note' }, 'XLSX doğrudan okunur (ilk sayfa ya da seçilen sayfa; biçim/formül yorumlanmaz). Excel\'de "CSV UTF-8" ile kaydedilmiş dosya da kabul edilir. Sayılarda ondalık virgül/nokta sütun bazında kestirilir; çok değerli alanlar (In, IΔn, damar) "6/10/16" biçiminde yazılabilir.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'), importBtn));
    drawMap(); update();
  }).then((r) => { dlg?.classList?.remove('wide'); return r; });
}

function exportDialog() {
  const H = getHost(), { h } = H;
  syncProjectLayer();
  H.openDlg((f, resolve, close) => {
    let layer = S.store.size('user') ? 'user' : 'project', fmt = 'json';
    const go = () => {
      const recs = layer === 'results' ? S.store.search(queryNow()).map((x) => x.rec) : [...S.store.layers[layer].values()];
      if (!recs.length) { H.toast('Dışa aktarılacak kayıt yok', true); return; }
      const base = `katalog_${layer}`;
      if (fmt === 'csv') H.saveBlob(`${base}.csv`, catalogCsv(recs), 'text/csv', [{ name: 'CSV', extensions: ['csv'] }]);
      else H.saveBlob(`${base}.json`, JSON.stringify(makePackage(recs, { name: `VoltCAD katalog — ${LAYER_LABEL[layer] || 'arama sonucu'}` }), null, 1), 'application/json', [{ name: 'VoltCAD katalog (JSON)', extensions: ['json'] }]);
      resolve(null); close();
    };
    f.append(h('h2', {}, 'Katalog dışa aktar'),
      h('div', { class: 'prop-grid' },
        h('label', {}, 'Kayıtlar'), h('select', { onchange: (e) => { layer = e.target.value; } },
          ...LAYERS.map((l) => h('option', { value: l, selected: l === layer }, `${LAYER_LABEL[l]} (${S.store.size(l)})`)), h('option', { value: 'results' }, 'Sekmedeki arama sonucu')),
        h('label', {}, 'Biçim'), h('select', { onchange: (e) => { fmt = e.target.value; } }, h('option', { value: 'json', selected: true }, 'VoltCAD JSON paketi (voltcad.catalog/1)'), h('option', { value: 'csv' }, 'CSV (Excel, ; ayraçlı)'))),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'), h('button', { class: 'btn primary', type: 'button', onclick: go }, 'Kaydet')));
  });
}

/** Denetim: geçersiz kayıtlar ve eksik başvurular */
export function checkCatalog() {
  syncProjectLayer();
  const bad = [];
  for (const { rec, layer } of S.store.entries()) { const v = validateRecord(rec); if (!v.ok || v.warnings.length) bad.push({ id: rec.id, layer, errors: v.errors, warnings: v.warnings }); }
  const P = getHost()?.project?.();
  const missing = referencedIds(P || {}, modelInserts()).filter((id) => !S.store.get(id));
  return { bad, missing };
}
function checkDialog() {
  const H = getHost(), { h } = H;
  const r = checkCatalog();
  H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, 'Katalog denetimi'),
      h('p', {}, `${S.store.size()} kayıt; ${r.bad.filter((b) => b.errors.length).length} hatalı, ${r.bad.filter((b) => !b.errors.length).length} uyarılı; ${r.missing.length} başvuru katalogda yok.`),
      r.missing.length ? h('div', { class: 'bad' }, `Eksik kimlikler: ${r.missing.join(', ')}`) : null,
      ...r.bad.slice(0, 40).map((b) => h('div', { style: 'font-size:11px' }, h('b', {}, `${b.id} [${LAYER_LABEL[b.layer]}] `),
        ...b.errors.map((e) => h('span', { class: 'bad' }, `${e.path} ${e.msg}; `)), ...b.warnings.map((w) => h('span', { class: 'muted' }, `${w.path} ${w.msg}; `)))),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, 'Kapat')));
  });
}

// ---------------- sekme ----------------
const queryNow = () => ({ text: S.q.text, kind: S.q.kind || null, layer: S.q.layer || null });

function renderTab(el) {
  S.panelEl = el;
  const H = getHost();
  if (!H) return;
  syncProjectLayer();
  const { h } = H, ed = H.editor;
  const btn = (label, title, onclick, cls = 'btn small') => h('button', { class: cls, type: 'button', title, onclick }, label);
  const listBox = h('div'), detailBox = h('div');
  const counts = LAYERS.map((l) => `${LAYER_LABEL[l].toLocaleLowerCase('tr')} ${S.store.size(l)}`).join(', ');

  const search = h('input', { value: S.q.text, placeholder: 'Ara: c16, 30ma, 2,5mm2, 630kva, parça no…', style: 'flex:1;min-width:120px', oninput: (e) => { S.q.text = e.target.value; drawList(); } });
  const kindSel = h('select', { onchange: (e) => { S.q.kind = e.target.value; drawList(); } }, h('option', { value: '' }, 'Tüm türler'), ...KIND_KEYS.map((k) => h('option', { value: k, selected: S.q.kind === k }, KINDS[k])));
  const layerSel = h('select', { onchange: (e) => { S.q.layer = e.target.value; drawList(); } }, h('option', { value: '' }, 'Tüm kaynaklar'), ...LAYERS.map((l) => h('option', { value: l, selected: S.q.layer === l }, LAYER_LABEL[l])));

  function drawList() {
    const res = S.store.search(queryNow());
    const shown = res.slice(0, MAX_ROWS);
    listBox.replaceChildren(
      h('div', { class: 'muted', style: 'font-size:11px;margin:2px 0' }, `${res.length} sonuç${res.length > MAX_ROWS ? ` (ilk ${MAX_ROWS})` : ''} · katalog: ${counts}`),
      h('table', { class: 'count-table' }, h('tbody', {}, ...shown.map(({ rec, layer }) => h('tr', {
        class: rec.id === S.sel ? 'sel' : '', title: `${rec.id}\n${sourceText(rec)}`,
        style: rec.id === S.sel ? 'background:var(--accent-bg, rgba(88,166,255,.15))' : '',
        onclick: () => { S.sel = rec.id; drawList(); drawDetail(); },
        ondblclick: () => { S.sel = rec.id; placeSelected(ed); },
      }, h('td', {}, rec.kind), h('td', {}, rec.description, h('div', { class: 'muted', style: 'font-size:11px' }, recordSummary(rec))), h('td', { class: 'muted' }, layer === 'generic' ? 'jen.' : layer === 'user' ? 'kull.' : 'proje'))))));
  }

  function drawDetail() {
    const rec = S.sel && S.store.get(S.sel);
    if (!rec) { detailBox.replaceChildren(h('p', { class: 'muted' }, 'Bir kayda tıklayın (çift tık: sembolle yerleştir).')); return; }
    const layer = S.store.layerOf(rec.id);
    const v = validateRecord(rec);
    const el2 = rec.electrical || {};
    const kv = [];
    const add = (k, val) => { if (val != null && val !== '' && val !== '—') kv.push(h('label', {}, k), h('div', { class: 'ro' }, String(val))); };
    add('Kimlik', rec.id); add('Tür', KINDS[rec.kind]); add('Üretici / parça no', [rec.manufacturer, rec.partNo].filter(Boolean).join(' · '));
    add('Sınıf', [rec.classification?.etim && `ETIM ${rec.classification.etim}${rec.classification.etimVersion ? ` (${rec.classification.etimVersion})` : ''}`, rec.classification?.eclass && `ECLASS ${rec.classification.eclass}`].filter(Boolean).join(' · '));
    if (el2.In) add('In', rangeText(el2.In));
    if (el2.poles) add('Kutup', el2.poles);
    if (rec.trip?.params?.curve) add('Eğri', rec.trip.params.curve);
    if (el2.Icn_kA != null) add('Icn', `${nf(el2.Icn_kA, 1)} kA`);
    if (el2.Icu_kA != null) add('Icu / Ics', `${nf(el2.Icu_kA, 1)} / ${nf(el2.Ics_kA, 1)} kA`);
    if (el2.IdN_mA) add('IΔn', `${rangeText(el2.IdN_mA, 'mA')}${el2.rcdType ? ` tip ${el2.rcdType}` : ''}`);
    if (el2.S_mm2) add('Kesit', `${nf(el2.S_mm2)} mm² ${el2.mat || 'Cu'}${el2.cores ? ` · damar ${el2.cores.join('/')}` : ''}`);
    if (el2.R20_ohm_km) add('R20 / X', `${nf(el2.R20_ohm_km, 4)} / ${nf(el2.X_ohm_km, 3)} Ω/km`);
    if (el2.Sr_kVA) add('Sr / uk', `${nf(el2.Sr_kVA, 0)} kVA / %${nf(el2.uk_pct, 1)}`);
    if (el2.Pk_W != null) add('Pk / P0', `${nf(el2.Pk_W, 0)} / ${nf(el2.P0_W, 0)} W`);
    if (el2.In?.length && rec.losses) add('Kayıp (In)', `${nf(poleLossOf(rec, el2.In[0]), 1)}…${nf(poleLossOf(rec, el2.In[el2.In.length - 1]), 1)} W/kutup`);
    if (rec.mech?.W) add('Ölçü (G×Y×D)', `${nf(rec.mech.W, 1)} × ${nf(rec.mech.H, 0)} × ${nf(rec.mech.D, 0)} mm`);
    if (el2.std) add('Standart', el2.std);
    add('Kaynak', sourceText(rec));
    add('Katman', LAYER_LABEL[layer]);

    const P = H.project?.();
    const panels = P?.list || [];
    const panelSel = h('select', {}, ...panels.map((p, i) => h('option', { value: p.name, selected: i === (P.cur || 0) }, p.name)));
    const circSel = h('select', {});
    const fillCirc = () => { const pn = panels.find((p) => p.name === panelSel.value); circSel.replaceChildren(...(pn?.circuits || []).map((c, i) => h('option', { value: String(i) }, `${c.no} ${c.desc || ''}`))); };
    panelSel.onchange = fillCirc; fillCirc();
    const run = (target) => {
      try { const ch = applyToProject(rec.id, target); const warn = ch.warnings?.length ? ` — uyarı: ${ch.warnings.map((w) => w.msg).join('; ')}` : ''; H.toast((ch.length ? `Katalogdan ${ch.length} alan güncellendi: ${changeText(ch)}` : 'Değerler zaten katalogla aynı') + warn, !!warn); } catch (err) { H.toast(err.message, true); }
    };
    const isDev = CIRCUIT_DEVICE_KINDS.includes(rec.kind) || MAIN_DEVICE_KINDS.includes(rec.kind); // projeye uygulanabilir koruma cihazı
    const nIns = selectedInserts(ed).length;
    const actions = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin:6px 0' },
      SYMBOL_FOR_KIND[rec.kind] ? btn('Sembolle yerleştir', 'Türün sembolünü çizer; eklenenler katalog kimliğini taşır (CATPLACE)', () => placeSelected(ed), 'btn small primary') : null,
      btn(`Seçili sembollere ata${nIns ? ` (${nIns})` : ''}`, 'Seçili blok eklemelerine katalog kimliği (CATASSIGN)', () => assignSelected(ed)),
      rec.kind === 'TRAFO' ? btn('Kaynağa (trafo) uygula', 'Sr, uk, Pk, P0 ve AG gerilimi proje kaynağına yazılır (IEC 60909 zinciri)', () => run({ type: 'source' })) : null,
      layer !== 'project' ? btn('Projeye göm', '.vcad dosyasına kopyalanır', () => S.store.embed(rec.id)) : null,
      layer !== 'user' ? btn('Kütüphaneye kopyala', 'Kullanıcı kütüphanesine (IndexedDB) kopyalar', () => { try { S.store.put('user', { ...structuredClone(rec), source: { ...rec.source, type: rec.source?.type === 'generic' ? 'user' : rec.source?.type } }); H.toast('Kütüphaneye kopyalandı'); } catch (err) { H.toast(err.message, true); } }) : null,
      layer !== 'generic' ? btn('Sil', `${LAYER_LABEL[layer]} katmanından siler`, () => { S.store.remove(layer, rec.id); }) : null);
    const projRows = panels.length && (isDev || rec.kind === 'CABLE') ? h('div', { class: 'prop-grid' },
      h('label', {}, 'Pano'), panelSel, h('label', {}, 'Devre'), circSel,
      h('label', {}, 'Uygula'), h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px' },
        rec.kind === 'CABLE' || CIRCUIT_DEVICE_KINDS.includes(rec.kind) ? btn(rec.kind === 'CABLE' ? 'Devre kablosu' : 'Devre koruması', 'Seçili devreye uygular', () => run({ type: 'circuit', panel: panelSel.value, index: +circSel.value })) : null,
        rec.kind === 'CABLE' ? btn('Pano besleme kablosu', '', () => run({ type: 'feeder', panel: panelSel.value })) : null,
        MAIN_DEVICE_KINDS.includes(rec.kind) ? btn('Pano ana şalteri', '', () => run({ type: 'main', panel: panelSel.value })) : null)) : null;
    detailBox.replaceChildren(
      h('div', { class: 'section-title' }, rec.description),
      h('div', { class: 'prop-grid' }, ...kv),
      !v.ok || v.warnings.length ? h('div', { style: 'font-size:11px' }, ...v.errors.map((e) => h('div', { class: 'bad' }, `${e.path} ${e.msg}`)), ...v.warnings.map((w) => h('div', { class: 'muted' }, `${w.path} ${w.msg}`))) : null,
      actions, projRows);
  }

  el.replaceChildren(
    h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap' }, search, kindSel, layerSel),
    h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin:6px 0' },
      btn('İçe aktar…', 'CSV, XLSX, ETIM xChange (JSON), BMEcat (XML), VoltCAD JSON — CATIMPORT', () => importFlow().catch((err) => H.toast('İçe aktarma: ' + err.message, true)), 'btn small primary'),
      btn('Dışa aktar…', 'JSON paketi ya da CSV — CATEXPORT', () => exportDialog()),
      btn('Eşitle', 'Projedeki katalog başvurularını yeniden uygular — CATSYNC', () => H.toast(syncAll().text)),
      btn('Denetle', 'Geçersiz kayıtlar ve eksik başvurular — CATCHECK', () => checkDialog())),
    listBox, detailBox);
  drawList(); drawDetail();
}
