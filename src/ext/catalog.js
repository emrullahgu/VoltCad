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
  registerReportSection, extData, getHost, onActiveDoc,
} from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import {
  CatalogStore, CATALOG_SCHEMA, CATALOG_XKEY, KINDS, KIND_KEYS, LAYERS, LAYER_LABEL, CIRCUIT_DEVICE_KINDS, MAIN_DEVICE_KINDS, SYMBOL_FOR_KIND,
  validateRecord, recordSummary, recordText, applyTransformer, applyCable, applyDevice, applyMainDevice, syncProject, referencedIds,
  idbLibrary, memoryLibrary, makePackage, rangeText, poleLossOf,
} from '../catalog.js';
import { readCatalogFile, readXlsx, mapRows, guessMapping, headerScale, catalogCsv, csvLoss, TARGET_FIELDS } from '../catalog-import.js';
import { setDeviceCatalog } from '../selectivity.js';
import { fieldEdits } from '../panelkeys.js';
import { t, tc, numLocale, tOut, fmtNum } from '../i18n.js';
import { tData } from '../i18n-data.js';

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
  S.libUnread = true; // okunana dek (masaüstünde depo gecikebilir) üzerine yazılmaz
  try {
    const pkg = await S.lib.load();
    if (pkg) { S.loading = true; try { S.store.load('user', pkg, { replace: true }); } finally { S.loading = false; } }
    S.libUnread = false;
  } catch (err) { console.warn('Katalog kütüphanesi okunamadı', err); } // okunamayan kütüphanenin üzerine yazılmaz
  rerender();
}
function saveLibrary() {
  clearTimeout(libTimer);
  if (S.libUnread) { getHost()?.toast?.(t('Katalog kütüphaneniz açılışta okunamadı; üzerine yazılmaması için bu değişiklik kalıcı kaydedilmedi. Programı yeniden başlatın.'), true); return; }
  libTimer = setTimeout(() => { S.lib?.save(S.store.exportPackage('user')).catch?.((err) => getHost()?.toast?.(t('Katalog kütüphanesi kaydedilemedi: {message}', { message: err.message }), true)); }, 200);
}
/** Testler: bekleyen kütüphane kaydını hemen yazar */
export async function flushLibrary() { clearTimeout(libTimer); if (!S.libUnread) await S.lib?.save(S.store.exportPackage('user')); }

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
    if (r.errors.length) H.toast?.(t('Projedeki {length} katalog kaydı geçersiz (yok sayıldı)', { length: r.errors.length }), true);
  } catch (err) { S.store.clear('project'); console.warn('Proje kataloğu', err); } finally { S.loading = false; }
}
registerExtBlank(KEY, () => extData(KEY, { schema: CATALOG_SCHEMA, items: [] }), (d) => ({ ...d, items: (d.items || []).filter((r) => JSON.stringify(r) !== JSON.stringify(S.store.layers.generic.get(r?.id))) })); // STRING'in kopyaladığı hazır kayıt her kurulumda vardır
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
setDeviceCatalog(lookup); // pano cetveli, BOYUTLANDIR, TCC ve ARIZASIM seçicilikte aynı kaydı kullanır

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
registerAction('catimport', () => { importFlow().catch((err) => getHost()?.toast?.(t('İçe aktarma: {message}', { message: err.message }), true)); });
registerAction('catexport', () => { exportDialog(); });
registerAction('catassign', (ed) => { assignSelected(ed); });
registerAction('catinfo', (ed) => { infoSelected(ed); });
registerAction('catplace', (ed) => { placeSelected(ed); });
registerAction('catsync', (ed) => { const r = syncAll(); ed?.app?.message?.(r.text); });
registerAction('catcheck', () => { checkDialog(); });
registerMenuItem({ label: t('Cihaz kataloğu — CATALOG / KATALOG'), kbd: 'KATALOG', run: () => getHost().editor.run('catalog') });
registerMenuItem({ label: t('Katalog içe aktar (CSV/XLSX/ETIM/BMEcat) — CATIMPORT'), kbd: 'KATALOGAL', run: () => getHost().editor.run('catimport') });
registerMenuItem({ label: t('Katalog değerlerini projeye uygula — CATSYNC'), kbd: 'KATALOGESITLE', run: () => getHost().editor.run('catsync') });
registerTab({ key: KEY, label: t('Katalog'), render: (el) => renderTab(el) });

// sembol eklemelerinin katalog kimliği DXF'te (VOLTCAD XDATA)
registerXdataField({
  key: CATALOG_XKEY, label: t('Katalog kimliği'),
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
  if (typeof window !== 'undefined' && H?.modelDoc?.on) onActiveDoc((k) => { if ((k === 'load' || k === 'change') && visible()) scheduleRender(); }, H);
});

// rapor: kullanılan katalog kayıtlarının veri kaynakları ("standart noktalarla tahmin" / "üretici tablosu, tarih")
registerReportSection((D, ctx = {}) => {
  const H = getHost();
  const P = H?.project?.();
  if (!P) return;
  syncProjectLayer();
  const ids = referencedIds({ ...P, list: ctx.list || P.list, source: ctx.src ?? P.source }, modelInserts(), (id) => !!S.store.get(id));
  if (!ids.length) return;
  D.heading(tOut('Katalog veri kaynakları'), 2);
  D.kv(ids.map((id) => { const r = S.store.get(id); return [id, r ? `${r.description} — ${sourceText(r, true)}` : tOut('katalogda yok')]; }));
  D.para(tOut('Jenerik kayıtlar standart noktalarına ve tipik değerlere dayanır; kesin değerlendirme için üretici verisi kullanılmalıdır.'), 8);
});

// ---------------- yardımcılar ----------------
const nf = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d }));
/** out: true → belgenin çıktı dili (rapor) */
export function sourceText(r, out = false) {
  const s = r.source || {};
  const tv = s.type === 'generic' ? (out ? tOut('jenerik') : t('jenerik')) : s.type === 'import' ? (out ? tOut('içe aktarılmış') : t('içe aktarılmış')) : (out ? tOut('kullanıcı') : t('kullanıcı'));
  const typ = s.typical ? (out ? tOut(', tipik değer') : t(', tipik değer')) : '';
  return `${tv}${typ}${s.ref ? ` — ${out || s.type === 'import' ? s.ref : tData(s.ref)}` : ''}${s.date ? ` (${s.date})` : ''}`;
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
/** Değişen alanların pencerelerdeki adları (src/catalog.js setF / clrF) */
const FIELD_NAME = {
  mainKind: t('Ana şalter tipi'), mainCurve: t('Ana şalter eğrisi'), mainIn: t('Ana şalter In (A)'), mainIi: t('Ana şalter Ii (A)'), mainIix: t('Ana şalter Ii (×In)'),
  In: 'In (A)', curve: tc('açma', 'Eğri'), Icn: 'Icn (kA)', ecl: t('Enerji sınıfı'), i2t: 'I²t (A²s)', mainEcl: t('Ana şalter enerji sınıfı'), mainI2t: t('Ana şalter I²t (A²s)'), rcd: t('KAK'), rcdIdn: 'IΔn (mA)', rcdType: t('KAK tipi'),
  S: 'S (mm²)', mat: t('İletken'), cable: t('Kablo'), Spe: 'S_PE (mm²)', Iz: 'Iz′ (A)', Sr: 'Sr (kVA)', uk: 'uk (%)', Pk: 'Pk (kW)', P0: 'P0 (kW)', Ur: 'Ur (V)',
};
const fieldVal = (v) => (v === '' || v == null ? '—' : v === true ? t('var') : v === false ? t('yok') : typeof v === 'number' ? fmtNum(v) : String(v));
/** Uygulanan katalog kaydının bildirimi: yalnız görünen alanlar sayılır (kaydın kimliği alan değildir) */
export function changeText(ch) {
  const L = ch.filter((c) => !/catalogId$/i.test(c.field));
  if (!L.length) return ch.length ? t('Katalog kaydı bağlandı; değerler zaten aynı') : t('Değerler zaten katalogla aynı');
  return t('Katalogdan {chCount} alan güncellendi: {ch}', { chCount: L.length, ch: L.map((c) => `${FIELD_NAME[c.field] || c.field} ${fieldVal(c.from)} → ${fieldVal(c.to)}`).join(', ') });
}

// ---------------- akıllı nesne işlemleri ----------------
/** Seçili kaydı seçili INSERT'lere atar (tek geri alma adımı); kaydı projeye gömer */
export function assignSelected(ed, id = S.sel) {
  const H = getHost();
  const ins = selectedInserts(ed);
  if (!id) { ed?.app?.message?.(t('Önce Katalog sekmesinde bir kayıt seçin'), true); showTab(); return 0; }
  const rec = lookup(id);
  if (!rec) { ed?.app?.message?.(t('Katalogda yok: {id}', { id }), true); return 0; }
  if (!ins.length) { ed?.app?.message?.(t('Katalog kaydı atanacak sembolleri (blok eklemeleri) seçin'), true); return 0; }
  const changes = ins.filter(({ e }) => e.catalogId !== id).map(({ id: eid, e }) => ({ id: eid, before: structuredClone(e), after: { ...structuredClone(e), catalogId: id } }));
  if (changes.length) ed.doc.commit(t('Katalog ata: {id}', { id }), changes);
  S.store.embed(id);
  H?.renderer?.request?.();
  ed?.app?.message?.(t('{insCount} sembole katalog kaydı atandı: {description}', { insCount: ins.length, description: recordText(rec) }));
  return changes.length;
}

function infoSelected(ed) {
  const ins = selectedInserts(ed).filter(({ e }) => e.catalogId);
  if (!ins.length) { showTab(); ed?.app?.message?.(t('Seçimde katalog kimliği taşıyan sembol yok')); return; }
  const ids = [...new Set(ins.map(({ e }) => e.catalogId))];
  S.sel = ids[0];
  showTab();
  ed?.app?.message?.(ids.map((id) => { const r = lookup(id); return r ? `${id}: ${recordText(r)} (${recordSummary(r)})` : t('{id}: katalogda yok', { id }); }).join(' · '));
}

/** Seçili kaydın sembolünü (SYMBOL_FOR_KIND) yerleştirme aracı; eklenenler e.catalogId alır */
export function placeSelected(ed, id = S.sel) {
  const rec = id && lookup(id);
  if (!rec) { ed?.app?.message?.(t('Önce Katalog sekmesinde bir kayıt seçin'), true); return false; }
  const block = SYMBOL_FOR_KIND[rec.kind];
  if (!block) { ed?.app?.message?.(t('{v} için tanımlı sembol yok; bir bloğu seçip "Seçili sembollere ata" kullanın', { v: KINDS[rec.kind] }), true); return false; }
  S.store.embed(id);
  const H = getHost();
  if (H?.app) H.app.activeSymbol = block;
  ed.run('symbol:' + block);
  S.armed = { id, block, tool: ed.tool || null };
  return true;
}

/** Katalogdan panoya yazılan alanlar tek geri alma adımıdır; projeye gömülen kayıt kalır */
const panelEdits = (H) => fieldEdits({ project: () => H.project?.(), doc: H.modelDoc || null, save: saveProject });

/** Projeye uygulama: hedef {type:'source'} | {type:'main', panel} | {type:'feeder', panel} | {type:'circuit', panel, index, part:'device'|'cable'} */
export function applyToProject(id, target) {
  const H = getHost();
  const P = H?.project?.();
  const rec = lookup(id);
  if (!P || !rec) throw new Error(rec ? t('Pano projesi yok') : t('Katalogda yok: {id}', { id }));
  const pn = target.panel != null ? P.list.find((p) => p.name === target.panel) : null;
  if (target.panel != null && !pn) throw new Error(t('Pano yok: {panel}', { panel: target.panel }));
  const ch = [], warnings = [], edits = panelEdits(H);
  if (target.type === 'source') { P.source = P.source || { SkQ: '', Sr: '', uk: '', Pk: '', Ur: 400, c: 1.1 }; applyTransformer(P.source, rec, ch); }
  else if (target.type === 'main') applyMainDevice(pn, rec, {}, ch);
  else if (target.type === 'feeder') { pn.feeder = pn.feeder || {}; applyCable(pn.feeder, rec, { phase: '3F', where: t('Pano {name} besleme', { name: pn.name }) }, ch); }
  else if (target.type === 'circuit') {
    const c = pn.circuits[target.index];
    if (!c) throw new Error(t('Devre yok'));
    const W = t('Pano {name} devre {no}', { name: pn.name, no: c.no });
    if (rec.kind === 'CABLE') applyCable(c, rec, { where: W }, ch); else applyDevice(c, rec, { where: W, warnings }, ch);
  } else throw new Error(t('Bilinmeyen hedef'));
  const iz = ch.find((x) => x.field === 'Iz' && x.to == null);
  if (iz) warnings.push({ where: iz.where, msg: t('Elle girilen Iz′ = {iz} A önceki kabloya aitti, silindi. Al iletkende ve tabloda olmayan kabloda yeni değeri girin.', { iz: fmtNum(iz.from) }) });
  S.store.embed(id);
  saveProject();
  edits.commit(t('Katalog kaydı uygulandı: {id}', { id }));
  ch.warnings = warnings; // uyumsuzluk uyarıları (ör. kutup sayısı – devre fazı)
  return ch;
}

/** Tüm başvuruları yeniden uygular */
export function syncAll() {
  const H = getHost();
  const P = H?.project?.();
  if (!P) return { changes: [], missing: [], warnings: [], text: t('Pano projesi yok') };
  syncProjectLayer();
  const edits = panelEdits(H), r = syncProject(P, (id) => S.store.get(id));
  for (const id of r.used) S.store.embed(id);
  const insMissing = modelInserts().filter((e) => !S.store.get(e.catalogId)).length;
  if (r.changes.length) { saveProject(); edits.commit(t('Katalog değerlerini projeye uygula — CATSYNC')); }
  const text = t('Katalog eşitleme: {length} alan güncellendi{v}{v2}{v3}', { length: r.changes.length, v: r.missing.length ? t(', {length} başvuru katalogda yok', { length: r.missing.length }) : '', v2: insMissing ? t(', {insMissing} sembolün kaydı yok', { insMissing }) : '', v3: r.warnings.length ? t(', {length} uyarı ({v})', { length: r.warnings.length, v: r.warnings.map((w) => w.msg).join('; ') }) : '' });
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
  const f = file || await pickFile('.csv,.txt,.tsv,.xlsx,.json,.xml,.vcat', [{ name: t('Katalog (CSV, XLSX, ETIM xChange JSON, BMEcat XML, VoltCAD JSON)'), extensions: ['csv', 'txt', 'tsv', 'xlsx', 'json', 'xml', 'vcat'] }]);
  if (!f) return null;
  const res = readCatalogFile(f.name, f.data, { sourceRef: f.name });
  if (res.type === 'table') return mappingDialog(f, res);
  return previewDialog(f.name, res);
}

function previewDialog(name, res) {
  const H = getHost(), { h } = H;
  return H.openDlg((f, resolve, close) => {
    let layer = 'user', conflict = 'replace';
    const fmt = { 'etim-xchange': 'ETIM xChange', bmecat: 'BMEcat', voltcad: t('VoltCAD paketi') }[res.format] || res.format;
    f.append(h('h2', {}, t('Katalog içe aktar — {name}', { name })),
      h('p', {}, t('{fmt}: {length} geçerli kayıt{v}{v2}.', { fmt, length: res.records.length, v: res.errors.length ? t(', {length} hatalı', { length: res.errors.length }) : '', v2: res.warnings.length ? t(', {length} uyarı', { length: res.warnings.length }) : '' })),
      layerConflictRow(h, (v) => { layer = v; }, (v) => { conflict = v; }),
      recordsPreview(h, res.records), issuesList(h, res.errors, res.warnings),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', disabled: !res.records.length, onclick: () => { const r = commitImport(res.records, layer, conflict); resolve(r); close(); } }, t('İçe aktar'))));
  });
}

function layerConflictRow(h, onLayer, onConflict) {
  return h('div', { class: 'prop-grid' },
    h('label', {}, t('Hedef')), h('select', { onchange: (e) => onLayer(e.target.value) }, h('option', { value: 'user', selected: true }, LAYER_LABEL.user), h('option', { value: 'project' }, t('{project} (.vcad içinde)', { project: LAYER_LABEL.project }))),
    h('label', {}, t('Aynı kimlik varsa')), h('select', { onchange: (e) => onConflict(e.target.value) }, h('option', { value: 'replace', selected: true }, t('Değiştir')), h('option', { value: 'skip' }, t('Atla')), h('option', { value: 'rename' }, t('Yeni kimlikle ekle'))));
}
function recordsPreview(h, recs, n = 8) {
  if (!recs.length) return h('p', { class: 'muted' }, t('Geçerli kayıt yok.'));
  return h('table', { class: 'count-table' },
    h('thead', {}, h('tr', {}, ...[t('Kimlik'), t('Tür'), t('Açıklama'), t('Değerler')].map((tv) => h('th', {}, tv)))),
    h('tbody', {}, ...recs.slice(0, n).map((r) => h('tr', {}, h('td', {}, r.id), h('td', {}, r.kind), h('td', {}, recordText(r)), h('td', {}, recordSummary(r)))),
      recs.length > n ? h('tr', {}, h('td', { colspan: '4', class: 'muted' }, t('… {v} kayıt daha', { v: recs.length - n }))) : null));
}
function issuesList(h, errors, warnings, n = 12) {
  const items = [...errors.map((e) => ['bad', e]), ...warnings.map((w) => ['muted', w])];
  if (!items.length) return ''; // append() null'ı "null" yazar
  return h('details', { open: errors.length > 0 }, h('summary', {}, t('Hatalar ve uyarılar ({itemsCount})', { itemsCount: items.length })),
    ...items.slice(0, n).map(([cls, x]) => h('div', { class: cls, style: 'font-size:11px' }, `${x.row != null ? t('satır {row}', { row: x.row }) : x.where || ''}${x.id ? ` [${x.id}]` : ''}: ${x.msg}`)),
    items.length > n ? h('div', { class: 'muted' }, t('… {v} daha', { v: items.length - n })) : null);
}

/** Kayıtları katmana yükler ve bildirir */
export function commitImport(records, layer = 'user', conflict = 'replace') {
  const H = getHost();
  if (layer === 'project') syncProjectLayer();
  const r = S.store.load(layer, records, { onConflict: conflict });
  H?.toast?.(t('Katalog ({v}): {length} eklendi, {length2} güncellendi{v2}{v3}', { v: LAYER_LABEL[layer], length: r.added.length, length2: r.replaced.length, v2: r.skipped.length ? t(', {length} atlandı', { length: r.skipped.length }) : '', v3: r.errors.length ? t(', {length} hatalı', { length: r.errors.length }) : '' }), !!r.errors.length);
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
    const fieldSel = (i) => h('select', { onchange: (e) => { const k = e.target.value, sc = k ? (st.header ? headerScale(rows[0]?.[i], k) : 1) : null; mapping[i] = k && sc != null ? { key: k, scale: sc } : null; if (k && sc == null) { e.target.value = ''; H.toast(t('"{head}" sütununun birimi bu alana çevrilemez', { head: rows[0]?.[i] }), true); } update(); } },
      h('option', { value: '' }, t('— alınmaz —')),
      ...TARGET_FIELDS.map((fd) => h('option', { value: fd.key, selected: mapping[i]?.key === fd.key }, fd.label ?? fd.head)));
    function drawMap() {
      const head = rows[0] || [];
      const sample = rows.slice(st.header ? 1 : 0, (st.header ? 1 : 0) + 3);
      const n = Math.max(head.length, ...sample.map((r) => r.length), 0);
      mapBox.replaceChildren(h('table', { class: 'count-table' },
        h('thead', {}, h('tr', {}, h('th', {}, t('Sütun')), h('th', {}, t('Örnek değerler')), h('th', {}, t('Katalog alanı')))),
        h('tbody', {}, ...Array.from({ length: n }, (_, i) => h('tr', {},
          h('td', {}, st.header ? String(head[i] ?? '') : `#${i + 1}`),
          h('td', { class: 'muted', style: 'font-size:11px' }, sample.map((r) => String(r[i] ?? '')).filter(Boolean).join(' · ').slice(0, 80)),
          h('td', {}, fieldSel(i)))))));
    }
    function update() {
      st.res = mapRows(rows, { mapping, header: st.header, kind: st.kind || null, sourceRef: st.ref, delimiter: table.delimiter });
      prevBox.replaceChildren(h('p', {}, t('{length} geçerli kayıt{v}{v2}', { length: st.res.records.length, v: st.res.errors.length ? t(', {length} hatalı satır', { length: st.res.errors.length }) : '', v2: st.res.warnings.length ? t(', {length} uyarı', { length: st.res.warnings.length }) : '' })),
        recordsPreview(h, st.res.records), issuesList(h, st.res.errors, st.res.warnings));
      importBtn.disabled = !st.res.records.length;
    }
    const importBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => { const r = commitImport(st.res.records, st.layer, st.conflict); resolve(r); close(); } }, t('İçe aktar'));
    const sheetSel = table.format === 'xlsx' && table.sheets?.length > 1
      ? h('select', { onchange: (e) => { const x = readXlsx(file.data, { sheet: +e.target.value }); rows = x.rows; mapping = guessMapping(rows[0] || []); drawMap(); update(); } }, ...table.sheets.map((s, i) => h('option', { value: String(i), selected: s === table.sheet }, s)))
      : null;
    f.append(h('h2', {}, t('Katalog içe aktar — sütun eşleme ({name})', { name: file.name })),
      h('div', { class: 'prop-grid' },
        sheetSel ? h('label', {}, t('Sayfa')) : null, sheetSel,
        h('label', {}, t('İlk satır başlık')), h('input', { type: 'checkbox', checked: true, onchange: (e) => { st.header = e.target.checked; mapping = st.header ? guessMapping(rows[0] || []) : mapping; drawMap(); update(); } }),
        h('label', {}, t('Tür (sütun yoksa / kestirilemezse)')), h('select', { onchange: (e) => { st.kind = e.target.value; update(); } }, h('option', { value: '' }, t('açıklamadan kestir')), ...KIND_KEYS.map((k) => h('option', { value: k }, KINDS[k]))),
        h('label', {}, t('Veri kaynağı (rapora yazılır)')), h('input', { value: st.ref, oninput: (e) => { st.ref = e.target.value; update(); } })),
      layerConflictRow(h, (v) => { st.layer = v; }, (v) => { st.conflict = v; }),
      mapBox, prevBox,
      h('p', { class: 'note' }, t('XLSX doğrudan okunur (ilk sayfa ya da seçilen sayfa; biçim/formül yorumlanmaz). Excel\'de "CSV UTF-8" ile kaydedilmiş dosya da kabul edilir. Sayılarda ondalık virgül/nokta sütun bazında kestirilir; çok değerli alanlar (In, IΔn, damar) "6/10/16" biçiminde yazılabilir.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), importBtn));
    drawMap(); update();
  }).then((r) => { dlg?.classList?.remove('wide'); return r; });
}

function exportDialog() {
  const H = getHost(), { h } = H;
  syncProjectLayer();
  H.openDlg((f, resolve, close) => {
    let layer = S.store.size('user') ? 'user' : 'project', fmt = 'json', warned = '';
    const lossBox = h('div');
    const go = () => {
      const recs = layer === 'results' ? S.store.search(queryNow()).map((x) => x.rec) : [...S.store.layers[layer].values()];
      if (!recs.length) { H.toast(t('Dışa aktarılacak kayıt yok'), true); return; }
      const loss = fmt === 'csv' ? Object.entries(csvLoss(recs)).map(([k, n]) => `${k} (${n})`).join(', ') : '';
      if (loss && warned !== layer) { // ikinci "Kaydet" CSV'yi yine de yazar
        warned = layer;
        lossBox.replaceChildren(h('p', { class: 'bad' }, t('CSV şu bilgileri taşımaz (parantezde kayıt sayısı): {list}. Dosya geri alındığında bu bilgiler eksik olur, akü ve doğrultucu gibi kayıtlar hiç alınamayabilir. Hepsini saklamak için biçim olarak JSON seçin; yine de CSV istiyorsanız yeniden "{button}" düğmesine basın.', { list: loss, button: t('Kaydet') })));
        return;
      }
      const base = `katalog_${layer}`;
      if (fmt === 'csv') H.saveBlob(`${base}.csv`, catalogCsv(recs), 'text/csv', [{ name: 'CSV', extensions: ['csv'] }]);
      else H.saveBlob(`${base}.json`, JSON.stringify(makePackage(recs, { name: tOut('VoltCAD katalog — {name}', { name: LAYER_LABEL[layer] || tOut('arama sonucu') }) }), null, 1), 'application/json', [{ name: t('VoltCAD katalog (JSON)'), extensions: ['json'] }]);
      resolve(null); close();
    };
    f.append(h('h2', {}, t('Katalog dışa aktar')),
      h('div', { class: 'prop-grid' },
        h('label', {}, t('Kayıtlar')), h('select', { onchange: (e) => { layer = e.target.value; warned = ''; lossBox.replaceChildren(); } },
          ...LAYERS.map((l) => h('option', { value: l, selected: l === layer }, `${LAYER_LABEL[l]} (${S.store.size(l)})`)), h('option', { value: 'results' }, t('Sekmedeki arama sonucu'))),
        h('label', {}, t('Biçim')), h('select', { onchange: (e) => { fmt = e.target.value; warned = ''; lossBox.replaceChildren(); } }, h('option', { value: 'json', selected: true }, t('VoltCAD JSON paketi (voltcad.catalog/1)')), h('option', { value: 'csv' }, t('CSV (Excel, ; ayraçlı)')))), lossBox,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'button', onclick: go }, t('Kaydet'))));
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
    f.append(h('h2', {}, t('Katalog denetimi')),
      h('p', {}, t('{v} kayıt; {v2} hatalı, {v3} uyarılı; {length} başvuru katalogda yok.', { v: S.store.size(), v2: r.bad.filter((b) => b.errors.length).length, v3: r.bad.filter((b) => !b.errors.length).length, length: r.missing.length })),
      r.missing.length ? h('div', { class: 'bad' }, t('Eksik kimlikler: {v}', { v: r.missing.join(', ') })) : '',
      ...r.bad.slice(0, 40).map((b) => h('div', { style: 'font-size:11px' }, h('b', {}, `${b.id} [${LAYER_LABEL[b.layer]}] `),
        ...b.errors.map((e) => h('span', { class: 'bad' }, `${e.path} ${e.msg}; `)), ...b.warnings.map((w) => h('span', { class: 'muted' }, `${w.path} ${w.msg}; `)))),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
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
  const listBox = h('div', { style: 'max-height:45vh;overflow:auto' }), detailBox = h('div'); // liste kendi içinde kayar: ayrıntı ve düğmeler hemen altında kalır
  const counts = LAYERS.map((l) => `${LAYER_LABEL[l].toLocaleLowerCase(numLocale())} ${S.store.size(l)}`).join(', ');

  const search = h('input', { value: S.q.text, placeholder: t('Ara: c16, 30ma, 2,5mm2, 630kva, parça no…'), style: 'flex:1;min-width:120px', oninput: (e) => { S.q.text = e.target.value; drawList(); } });
  const kindSel = h('select', { onchange: (e) => { S.q.kind = e.target.value; drawList(); } }, h('option', { value: '' }, t('Tüm türler')), ...KIND_KEYS.map((k) => h('option', { value: k, selected: S.q.kind === k }, KINDS[k])));
  const layerSel = h('select', { onchange: (e) => { S.q.layer = e.target.value; drawList(); } }, h('option', { value: '' }, t('Tüm kaynaklar')), ...LAYERS.map((l) => h('option', { value: l, selected: S.q.layer === l }, LAYER_LABEL[l])));

  function drawList() {
    const res = S.store.search(queryNow());
    const shown = res.slice(0, MAX_ROWS), at = listBox.scrollTop;
    listBox.replaceChildren(
      h('div', { class: 'muted', style: 'font-size:11px;margin:2px 0' }, t('{resCount} sonuç{v} · katalog: {counts}', { resCount: res.length, v: res.length > MAX_ROWS ? t(' (ilk {n})', { n: MAX_ROWS }) : '', counts })),
      h('table', { class: 'count-table' }, h('tbody', {}, ...shown.map(({ rec, layer }) => h('tr', {
        class: rec.id === S.sel ? 'sel' : '', title: `${rec.id}\n${sourceText(rec)}`,
        style: rec.id === S.sel ? 'background:var(--accent-bg, rgba(88,166,255,.15))' : '',
        onclick: () => { S.sel = rec.id; drawList(); drawDetail(); },
        ondblclick: () => { S.sel = rec.id; placeSelected(ed); },
      }, h('td', {}, rec.kind), h('td', {}, recordText(rec), h('div', { class: 'muted', style: 'font-size:11px' }, recordSummary(rec))), h('td', { class: 'muted' }, layer === 'generic' ? t('jen.') : layer === 'user' ? t('kull.') : t('proje')))))));
    listBox.scrollTop = at;
  }

  function drawDetail() {
    const rec = S.sel && S.store.get(S.sel);
    if (!rec) { detailBox.replaceChildren(h('p', { class: 'muted' }, t('Bir kayda tıklayın (çift tık: sembolle yerleştir).'))); return; }
    const layer = S.store.layerOf(rec.id);
    const v = validateRecord(rec);
    const el2 = rec.electrical || {};
    const kv = [];
    const add = (k, val) => { if (val != null && val !== '' && val !== '—') kv.push(h('label', {}, k), h('div', { class: 'ro' }, String(val))); };
    add(t('Kimlik'), rec.id); add(t('Tür'), KINDS[rec.kind]); add(t('Üretici / parça no'), [rec.manufacturer, rec.partNo].filter(Boolean).join(' · '));
    add(t('Sınıf'), [rec.classification?.etim && `ETIM ${rec.classification.etim}${rec.classification.etimVersion ? ` (${rec.classification.etimVersion})` : ''}`, rec.classification?.eclass && `ECLASS ${rec.classification.eclass}`].filter(Boolean).join(' · '));
    if (el2.In) add('In', rangeText(el2.In));
    if (el2.poles) add(t('Kutup'), el2.poles);
    if (rec.trip?.params?.curve) add(tc('açma', 'Eğri'), rec.trip.params.curve);
    if (el2.Icn_kA != null) add('Icn', `${nf(el2.Icn_kA, 1)} kA`);
    if (el2.Icu_kA != null) add('Icu / Ics', `${nf(el2.Icu_kA, 1)} / ${nf(el2.Ics_kA, 1)} kA`);
    if (el2.IdN_mA) add('IΔn', `${rangeText(el2.IdN_mA, 'mA')}${el2.rcdType ? t(' tip {rcdType}', { rcdType: el2.rcdType }) : ''}`);
    if (el2.S_mm2) add(t('Kesit'), `${nf(el2.S_mm2)} mm² ${el2.mat || 'Cu'}${el2.cores ? t(' · damar {v}', { v: el2.cores.join('/') }) : ''}`);
    if (el2.R20_ohm_km) add('R20 / X', `${nf(el2.R20_ohm_km, 4)} / ${nf(el2.X_ohm_km, 3)} Ω/km`);
    if (el2.Sr_kVA) add('Sr / uk', `${nf(el2.Sr_kVA, 0)} kVA / %${nf(el2.uk_pct, 1)}`);
    if (el2.Pk_W != null) add('Pk / P0', `${nf(el2.Pk_W, 0)} / ${nf(el2.P0_W, 0)} W`);
    if (el2.In?.length && rec.losses) add(t('Kayıp (In)'), `${nf(poleLossOf(rec, el2.In[0]), 1)}…${nf(poleLossOf(rec, el2.In[el2.In.length - 1]), 1)} ${t('W/kutup')}`);
    if (rec.mech?.W) add(t('Ölçü (G×Y×D)'), `${nf(rec.mech.W, 1)} × ${nf(rec.mech.H, 0)} × ${nf(rec.mech.D, 0)} mm`);
    if (el2.std) add(t('Standart'), tData(el2.std));
    add(t('Kaynak'), sourceText(rec));
    add(t('Katman'), LAYER_LABEL[layer]);

    const P = H.project?.();
    const panels = P?.list || [];
    const panelSel = h('select', {}, ...panels.map((p, i) => h('option', { value: p.name, selected: i === (P.cur || 0) }, p.name)));
    const circSel = h('select', {});
    const fillCirc = () => { const pn = panels.find((p) => p.name === panelSel.value); circSel.replaceChildren(...(pn?.circuits || []).map((c, i) => h('option', { value: String(i) }, `${c.no} ${c.desc || ''}`))); };
    panelSel.onchange = fillCirc; fillCirc();
    const run = (target) => {
      try { const ch = applyToProject(rec.id, target); const warn = ch.warnings?.length ? t(' — uyarı: {v}', { v: ch.warnings.map((w) => w.msg).join('; ') }) : ''; H.toast(changeText(ch) + warn, !!warn); } catch (err) { H.toast(err.message, true); }
    };
    const isDev = CIRCUIT_DEVICE_KINDS.includes(rec.kind) || MAIN_DEVICE_KINDS.includes(rec.kind); // projeye uygulanabilir koruma cihazı
    const nIns = selectedInserts(ed).length;
    const actions = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin:6px 0' },
      SYMBOL_FOR_KIND[rec.kind] ? btn(t('Sembolle yerleştir'), t('Türün sembolünü çizer; eklenenler katalog kimliğini taşır (CATPLACE)'), () => placeSelected(ed), 'btn small primary') : null,
      btn(t('Seçili sembollere ata{v}', { v: nIns ? ` (${nIns})` : '' }), t('Seçili blok eklemelerine katalog kimliği (CATASSIGN)'), () => assignSelected(ed)),
      rec.kind === 'TRAFO' ? btn(t('Kaynağa (trafo) uygula'), t('Sr, uk, Pk, P0 ve AG gerilimi proje kaynağına yazılır (IEC 60909 zinciri)'), () => run({ type: 'source' })) : null,
      layer !== 'project' ? btn(t('Projeye göm'), t('.vcad dosyasına kopyalanır'), () => S.store.embed(rec.id)) : null,
      layer !== 'user' ? btn(t('Kütüphaneye kopyala'), t('Kullanıcı kütüphanesine kopyalar'), () => { try { S.store.put('user', { ...structuredClone(rec), source: { ...rec.source, type: rec.source?.type === 'generic' ? 'user' : rec.source?.type } }); H.toast(t('Kütüphaneye kopyalandı')); } catch (err) { H.toast(err.message, true); } }) : null,
      layer !== 'generic' ? btn(t('Sil'), t('{v} katmanından siler', { v: LAYER_LABEL[layer] }), () => { S.store.remove(layer, rec.id); }) : null);
    const projRows = panels.length && (isDev || rec.kind === 'CABLE') ? h('div', { class: 'prop-grid' },
      h('label', {}, t('Pano')), panelSel, h('label', {}, t('Devre')), circSel,
      h('label', {}, t('Uygula')), h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px' },
        rec.kind === 'CABLE' || CIRCUIT_DEVICE_KINDS.includes(rec.kind) ? btn(rec.kind === 'CABLE' ? t('Devre kablosu') : t('Devre koruması'), t('Seçili devreye uygular'), () => run({ type: 'circuit', panel: panelSel.value, index: +circSel.value })) : null,
        rec.kind === 'CABLE' ? btn(t('Pano besleme kablosu'), '', () => run({ type: 'feeder', panel: panelSel.value })) : null,
        MAIN_DEVICE_KINDS.includes(rec.kind) ? btn(t('Pano ana şalteri'), '', () => run({ type: 'main', panel: panelSel.value })) : null)) : null;
    detailBox.replaceChildren(
      h('div', { class: 'section-title' }, recordText(rec)),
      h('div', { class: 'prop-grid' }, ...kv),
      !v.ok || v.warnings.length ? h('div', { style: 'font-size:11px' }, ...v.errors.map((e) => h('div', { class: 'bad' }, `${e.path} ${e.msg}`)), ...v.warnings.map((w) => h('div', { class: 'muted' }, `${w.path} ${w.msg}`))) : '',
      actions, projRows);
  }

  el.replaceChildren(
    h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap' }, search, kindSel, layerSel),
    h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin:6px 0' },
      btn(t('İçe aktar…'), t('CSV, XLSX, ETIM xChange (JSON), BMEcat (XML), VoltCAD JSON — CATIMPORT'), () => importFlow().catch((err) => H.toast(t('İçe aktarma: {message}', { message: err.message }), true)), 'btn small primary'),
      btn(t('Dışa aktar…'), t('JSON paketi ya da CSV — CATEXPORT'), () => exportDialog()),
      btn(t('Eşitle'), t('Projedeki katalog başvurularını yeniden uygular — CATSYNC'), () => H.toast(syncAll().text)),
      btn(t('Denetle'), t('Geçersiz kayıtlar ve eksik başvurular — CATCHECK'), () => checkDialog())),
    listBox, detailBox);
  drawList(); drawDetail();
}
