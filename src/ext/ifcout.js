// IFC4 dışa aktarma + IDS doğrulama (Dalga 3D, ifcout) — arayüz. Saf mantık src/ifc/{collect,export,psets,ids,guid,stepwrite}.js;
// belge docs/features/ifcout.md
//   IFCVER / IFCEXPORT / IFCDISAKTAR / IFCDIŞAKTAR   ayar diyaloğu → IFC4 dosyası (armatür, priz, anahtar, pano + pano cetvelinden
//                                                     koruma cihazları, kablo, tava, mahal, VSOLID); kaydedilen dosya ifcin
//                                                     yükleyicisiyle (src/ifc/loader.js) yeniden açılıp sayımlar karşılaştırılır
//   IFCIDS / IDSDENETLE / IDSCHECK                   IDS dosyasıyla doğrulama: çizimin IFC4 çıktısı ya da seçilen bir IFC dosyası;
//                                                     rapor tablosu + CSV
// GlobalId'ler nesne UID'lerinden belirlenimci üretilir (aynı çizim → aynı GUID; src/ifc/guid.js). Ayarlar .vcad belge verisi
// 'ifcout' (registerNativeHook). İçe aktarılmış IFC modeli (ifcin) seçilirse kat adı / kotu ve koordinatlar o modele hizalanır
// (federasyon: çizim = IFC metre · k + öteleme yerleşiminin tersi).
import {
  registerCommand, registerAction, registerMenuItem, registerExportItem, registerNativeHook, getHost, ifcModels, ifcExportContributions,
} from '../ext-api.js';
import { collectExport, makeXf, parseBlockMap, DEFAULT_HEIGHTS } from '../ifc/collect.js';
import { exportIfc, verifyExport, productCounts, PRODUCT_CLASSES } from '../ifc/export.js';
import { validateIds, parseIds, idsReportCsv, webIfcCounts } from '../ifc/ids.js';
import { findWebIfc } from '../ifc/webifc.js';
import { CUSTOM_PSET, IFC_CLASSES } from '../ifc/psets.js';
import { computeProject } from '../panel.js';
import { _internal as IFCIN } from './ifc.js';
import { t, tn, tOut, numLocale } from '../i18n.js';

const docOf = (H = getHost()) => H?.modelDoc || H?.doc;
const say = (m, bad = false) => { const H = getHost(); if (H?.app?.message) H.app.message(m, bad); else H?.toast?.(m, bad); };
const fmtN = (v, d = 0) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(), { maximumFractionDigits: d }));
const num = (s, d) => { const tl = String(s ?? '').trim().replace(',', '.'); return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(tl) ? +tl : d; };

/**
 * Varsayılan ayarlar (proje kabulü). IFC'ye yazılan adlar (kat/bina/arsa) erişim anında belgenin çıktı dilinde
 * çözülür (getter): modül yüklenirken değerlendirilseydi çıktı dili çözücüsü henüz yokken hep Türkçe kalırdı.
 */
export const DEFAULTS = Object.freeze({
  get storey() { return { name: tOut('Kat 1'), elevation: 0 }; }, projectName: '', get buildingName() { return tOut('Bina'); }, get siteName() { return tOut('Arsa'); }, align: 'units', status: 'NEW',
  cableBody: 'mesh', customPset: CUSTOM_PSET, custom: true, types: true, circuits: true, onlyVisible: true,
  include: { devices: true, breakers: true, cables: true, trays: true, spaces: true, solids: true, unplacedPanels: true },
  heights: { ...DEFAULT_HEIGHTS }, blockMap: '',
});

/** Belge ayarları (yoksa varsayılanlar) */
export function ifcoutSettings(doc) {
  if (!doc) return structuredClone(DEFAULTS);
  const s = doc._ifcout && typeof doc._ifcout === 'object' ? doc._ifcout : {};
  const out = { ...structuredClone(DEFAULTS), ...s };
  out.storey = { ...DEFAULTS.storey, ...(s.storey || {}) };
  out.include = { ...DEFAULTS.include, ...(s.include || {}) };
  out.heights = { ...DEFAULTS.heights, ...(s.heights || {}) };
  return out;
}
function sanitize(s) {
  const o = ifcoutSettings({ _ifcout: s });
  o.storey.name = String(o.storey.name || tOut('Kat 1')).slice(0, 64);
  o.storey.elevation = num(o.storey.elevation, 0);
  for (const k of Object.keys(o.heights)) o.heights[k] = Math.max(-50, Math.min(200, num(o.heights[k], DEFAULT_HEIGHTS[k] ?? 1)));
  if (!['mesh', 'swept', 'none'].includes(o.cableBody)) o.cableBody = 'mesh';
  o.customPset = String(o.customPset || CUSTOM_PSET).replace(/[^A-Za-z0-9_]/g, '').slice(0, 64) || CUSTOM_PSET;
  o.blockMap = String(o.blockMap || '').slice(0, 20000);
  return o;
}
registerNativeHook({
  key: 'ifcout',
  save: (doc) => (doc?._ifcout ? { v: 1, ...doc._ifcout } : undefined),
  load: (doc, data) => { if (!doc) return; if (data && typeof data === 'object') { const { v: _v, ...rest } = data; doc._ifcout = sanitize(rest); } else delete doc._ifcout; },
});

// ---------------------------------------------------------------- dışa aktarma

const baseName = (H) => String(docOf(H)?.name || 'cizim').replace(/\.[^.]+$/, '') || 'cizim';
/** İçe aktarılmış IFC modelinin (ifcin) kaydı */
const alignModel = (S, doc) => (S.align && S.align !== 'units' ? ifcModels({ doc }).find((m) => m.id === S.align) || null : null);

/**
 * Çizimi IFC4 metnine çevirir (dosyaya yazmaz).
 * @returns {{text, res, model, settings, expected}}
 */
export function buildIfc({ H = getHost(), settings = null, time = undefined } = {}) {
  const doc = docOf(H);
  if (!doc) throw new Error(t('Açık çizim yok'));
  const S = sanitize(settings || ifcoutSettings(doc));
  const am = alignModel(S, doc);
  const xf = makeXf({ unitMm: +H?.unitMm?.() || 1, place: am?.place || null });
  const warnings = [];
  const project = H?.project?.() || null;
  const model = collectExport(doc, {
    project, computeProject, xf, heights: S.heights, include: S.include, onlyVisible: S.onlyVisible, cableBody: S.cableBody, blockMap: parseBlockMap(S.blockMap, warnings),
  });
  const taken = new Set(model.items.map((i) => i.key));
  for (const it of ifcExportContributions({ doc, xf, heights: S.heights, project })) {
    if (taken.has(it.key)) { warnings.push(t('IFC katkısı atlandı: "{key}" anahtarı zaten kullanılıyor', { key: it.key })); continue; }
    taken.add(it.key);
    model.items.push(it);
  }
  let storey = S.storey;
  if (am) {
    const st = am.summary?.storeys?.find((x) => x.gid === S.alignStorey) || am.summary?.storeys?.[0];
    if (st) storey = { name: st.name, elevation: st.elevation, longName: st.longName || null };
  }
  const res = exportIfc(model, {
    seed: doc.uid || doc.name || 'voltcad', name: `${baseName(H)}.ifc`, time, projectName: S.projectName || baseName(H), buildingName: S.buildingName, siteName: S.siteName,
    storey, status: S.status, customPset: S.customPset, custom: S.custom, types: S.types, circuits: S.circuits,
  });
  res.warnings.unshift(...warnings, ...model.warnings);
  return { text: res.text, res, model, settings: S, expected: productCounts(res.products), storey };
}

/**
 * Yeniden açma denetimi: yerleşik STEP okuyucu (tür sayıları, GlobalId, başvurular) + ifcin yükleyicisi (eleman / mahal
 * sayıları) + çalışma anında varsa web-ifc (tür sayıları).
 */
export async function reopenCheck(text, built, { client = null, webIfc = findWebIfc } = {}) {
  const v = verifyExport(text, built.expected);
  const out = { verify: v, loader: null, webifc: null, ok: v.ok };
  // yerleşik değerlendirici IfcSweptDiskSolid'i okumaz (ifcin §4): bu gövdeli kablolar ifcin sayımında beklenmez
  const byKey = new Map(built.model.items.map((i) => [i.key, i]));
  const withBody = built.res.products.filter((p) => { const b = byKey.get(p.key)?.body; return p.cls !== 'IfcSpace' && b && b.kind !== 'disk'; }).length;
  const spaces = built.res.products.filter((p) => p.cls === 'IfcSpace').length;
  try {
    const C = client || IFCIN.getClient();
    const key = `ifcout-check-${Date.now().toString(36)}`;
    const r = await C.load(key, new TextEncoder().encode(text).buffer, { name: 'ifcout', engine: 'builtin' });
    try { C.drop?.(key)?.catch?.(() => {}); } catch { /* yok say */ }
    const c = r.summary.counts;
    out.loader = { elements: c.elements, spaces: c.spaces, expectedElements: withBody, expectedSpaces: spaces, ok: c.elements === withBody && c.spaces === spaces, unsupported: r.summary.stats?.unsupported || {} };
    if (!out.loader.ok) out.ok = false;
  } catch (err) { out.loader = { error: err.message }; }
  try {
    const mod = typeof webIfc === 'function' ? await webIfc() : webIfc;
    if (mod) {
      const types = Object.keys(built.expected);
      const cnt = await webIfcCounts(new TextEncoder().encode(text), mod, types);
      const mism = types.filter((tl) => tl in cnt && cnt[tl] !== built.expected[tl]);
      out.webifc = { counts: cnt, mismatches: mism, ok: !mism.length };
      if (mism.length) out.ok = false;
    }
  } catch (err) { out.webifc = { error: err.message }; }
  return out;
}

function summaryText(built, chk) {
  const by = Object.entries(built.expected).map(([tl, n]) => `${tl.replace(/^IFC/, 'Ifc')} ${n}`).join(', ');
  const parts = [t('IFC4: {n} ürün ({by}), {n2} devre', { n: built.res.products.length, by: by || '—', n2: built.model.circuits.length })];
  if (chk) {
    parts.push(chk.verify.ok ? tn('yeniden açma: sayımlar eşit, {guidCount} GlobalId tekil', chk.verify.guidCount, { guidCount: chk.verify.guidCount }) : t('yeniden açma UYUMSUZ ({n} tür, {n2} çift GUID, {danglingRefs} kopuk başvuru)', { n: chk.verify.mismatches.length, n2: chk.verify.dupGuids.length, danglingRefs: chk.verify.danglingRefs }));
    if (chk.loader?.error) parts.push(t('ifcin yükleyici hatası: {error}', { error: chk.loader.error }));
    else if (chk.loader) parts.push(t('ifcin: {elements}/{expectedElements} eleman, {spaces}/{expectedSpaces} mahal', { elements: chk.loader.elements, expectedElements: chk.loader.expectedElements, spaces: chk.loader.spaces, expectedSpaces: chk.loader.expectedSpaces }));
    if (chk.webifc?.counts) parts.push(chk.webifc.ok ? t('web-ifc sayımları eşit') : t('web-ifc farkı: {mismatches}', { mismatches: chk.webifc.mismatches.join(', ') }));
  }
  return parts.join(' · ');
}

/** Ayar diyaloğu → seçilen ayarlar (iptal: null) */
export function exportDialog(H = getHost()) {
  const { h } = H;
  const doc = docOf(H);
  const S = ifcoutSettings(doc);
  const models = ifcModels({ doc });
  return H.openDlg((f, resolve, close) => {
    const inp = (v, attrs = {}) => h('input', { value: v ?? '', ...attrs });
    const nameIn = inp(S.storey.name), elevIn = inp(String(S.storey.elevation), { type: 'number', step: '0.01' });
    const projIn = inp(S.projectName, { placeholder: baseName(H) }), bldIn = inp(S.buildingName), siteIn = inp(S.siteName);
    const align = h('select', {}, h('option', { value: 'units', selected: S.align === 'units' }, t('Çizim birimleri (çizim orijini = IFC orijini)')),
      ...models.map((m) => h('option', { value: m.id, selected: S.align === m.id }, t('İçe aktarılan IFC modeline hizala: {name}', { name: m.name }))));
    const stSel = h('select', {}, ...(models.flatMap((m) => (m.summary?.storeys || []).map((st) => h('option', { value: `${m.id}|${st.gid}`, selected: S.alignStorey === st.gid }, t('{model} — {storey} (kot {elev} m)', { model: m.name, storey: st.name, elev: fmtN(st.elevation, 2) }))))));
    const chk = (on, label) => { const cb = h('input', { type: 'checkbox', checked: on !== false }); return { cb, el: h('label', { class: 'chk' }, cb, label) }; };
    const inc = {
      devices: chk(S.include.devices, t('Semboller (armatür, priz, anahtar, pano, sayaç, buat, dedektör)')), breakers: chk(S.include.breakers, t('Pano cetvelinden koruma cihazları')),
      cables: chk(S.include.cables, t('Linye güzergâhları → kablo')), trays: chk(S.include.trays, t('Tavalar')), spaces: chk(S.include.spaces, t('Odalar → IfcSpace')),
      solids: chk(S.include.solids, t('VSOLID katıları')), unplacedPanels: chk(S.include.unplacedPanels, t('Planda sembolü olmayan panolar (gövdesiz)')),
    };
    const hIn = Object.fromEntries(Object.keys(DEFAULT_HEIGHTS).map((k) => [k, inp(String(S.heights[k]), { type: 'number', step: '0.05', style: 'width:70px' })]));
    const H_LABEL = { light: t('Armatür'), outlet: t('Priz'), switch: t('Anahtar'), board: t('Pano (orta)'), cable: t('Kablo'), tray: t('Tava'), sensor: t('Dedektör'), meter: t('Sayaç'), junction: t('Buat'), camera: t('Kamera'), other: t('Diğer') };
    const status = h('select', {}, ...['NEW', 'EXISTING', 'TEMPORARY', 'DEMOLISH'].map((v) => h('option', { value: v, selected: S.status === v }, { NEW: t('Yeni'), EXISTING: t('Mevcut'), TEMPORARY: t('Geçici'), DEMOLISH: t('Sökülecek') }[v])));
    const cableBody = h('select', {}, h('option', { value: 'mesh', selected: S.cableBody === 'mesh' }, t('Üçgen ağ (sekizgen boru)')), h('option', { value: 'swept', selected: S.cableBody === 'swept' }, 'IfcSweptDiskSolid'), h('option', { value: 'none', selected: S.cableBody === 'none' }, t('Yalnız eksen')));
    const custom = chk(S.custom, t('VoltCAD özellik kümesi (devre, DT, katalog, UID)'));
    const psetIn = inp(S.customPset, { style: 'width:160px' });
    const types = chk(S.types, t('Tip nesneleri (IfcXxxType)')), circuits = chk(S.circuits, t('Devreler (IfcDistributionCircuit)')), vis = chk(S.onlyVisible, t('Kapalı / dondurulmuş katmanları atla'));
    const bmap = h('textarea', { rows: 4, style: 'width:100%', placeholder: 'BLOK_ADI = IfcLightFixture\nPRIZ_USB = IfcOutlet:POWEROUTLET' }, S.blockMap || '');
    bmap.value = S.blockMap || '';
    f.append(h('h2', {}, t('IFC4 dışa aktarma (elektrik nesneleri + mahaller)')),
      h('div', { class: 'row' }, h('label', {}, t('Kat adı'), nameIn), h('label', {}, t('Kat kotu (m)'), elevIn)),
      h('div', { class: 'row' }, h('label', {}, t('Proje'), projIn), h('label', {}, t('Bina'), bldIn), h('label', {}, t('Arsa'), siteIn)),
      h('label', {}, t('Koordinat'), align), models.length ? h('label', {}, t('Hizalanan kat (içe aktarılan modelden ad ve kot)'), stSel) : '',
      h('div', { class: 'row', style: 'flex-wrap:wrap' }, ...Object.values(inc).map((x) => x.el)),
      h('p', { class: 'muted' }, t('Montaj yükseklikleri (m, kat döşemesinden; nesnede yükselti / ARMATURTIPI kotu varsa o kullanılır; odadaki armatür varsayılan olarak tavana asılır):')),
      h('div', { class: 'row', style: 'flex-wrap:wrap' }, ...Object.entries(hIn).map(([k, el]) => h('label', {}, H_LABEL[k] || k, el))),
      h('div', { class: 'row' }, h('label', {}, t('Durum (Pset_*.Status)'), status), h('label', {}, t('Kablo gövdesi'), cableBody)),
      h('div', { class: 'row', style: 'flex-wrap:wrap' }, custom.el, h('label', {}, t('Küme adı'), psetIn), types.el, circuits.el, vis.el),
      h('details', {}, h('summary', {}, t('Blok eşlemesi (VoltCAD dışı bloklar)')), bmap,
        h('p', { class: 'note' }, t('Sınıflar: {v}. İsteğe bağlı tür: "Sınıf:TÜR" (ör. IfcOutlet:DATAOUTLET).', { v: Object.keys(IFC_CLASSES).join(', ') }))),
      h('p', { class: 'note' }, t('GlobalId nesne UID\'sinden türetilir: aynı çizim her dışa aktarmada aynı GUID\'leri verir. Gövdeler yer tutucu kutulardır (ürün geometrisi değildir). Tek hat şeması sembolleri yazılmaz; koruma cihazları pano cetvelinden gelir.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => {
          const [, stGid] = String(stSel.value || '').split('|');
          resolve({
            storey: { name: nameIn.value, elevation: elevIn.value }, projectName: projIn.value, buildingName: bldIn.value, siteName: siteIn.value, align: align.value, alignStorey: stGid || null,
            include: Object.fromEntries(Object.entries(inc).map(([k, x]) => [k, !!x.cb.checked])), heights: Object.fromEntries(Object.entries(hIn).map(([k, el]) => [k, el.value])),
            status: status.value, cableBody: cableBody.value, custom: !!custom.cb.checked, customPset: psetIn.value, types: !!types.cb.checked, circuits: !!circuits.cb.checked, onlyVisible: !!vis.cb.checked, blockMap: bmap.value,
          });
          close();
        } }, t('Dışa aktar'))));
  });
}

/** Diyalog sonucunu belgeye yazar (bir sonraki dışa aktarma ve .vcad için) */
export function storeSettings(doc, r) {
  if (!doc || !r) return null;
  doc._ifcout = sanitize(r);
  doc.dirty = true;
  return doc._ifcout;
}

async function saveText(H, name, text, mime, label, ext) {
  const blob = new Blob([text], { type: mime });
  if (H?.saveBlob) return H.saveBlob(name, blob, mime, [{ name: label, extensions: [ext] }]);
  return null;
}

/** IFCVER akışı: diyalog → dışa aktarma → kaydet → yeniden açma denetimi */
export async function runExport({ H = getHost(), ask = true } = {}) {
  const doc = docOf(H);
  if (!doc) { say(t('Açık çizim yok'), true); return null; }
  if (ask) { const r = await exportDialog(H); if (!r) return null; storeSettings(doc, r); }
  const built = buildIfc({ H });
  if (!built.res.products.length) { say(t('Dışa aktarılacak elektrik nesnesi / mahal bulunamadı'), true); return built; }
  const p = await saveText(H, `${baseName(H)}.ifc`, built.text, 'application/x-step', t('IFC4 modeli'), 'ifc');
  const chk = await reopenCheck(built.text, built);
  built.check = chk;
  if (p === null && H?.saveBlob) return built; // kayıt penceresinde vazgeçildi
  say(`${summaryText(built, chk)}${p ? t(' · kaydedildi: {path}', { path: typeof p === 'string' ? p : `${baseName(H)}.ifc` }) : ''}${built.res.warnings.length ? ` · ${built.res.warnings.slice(0, 3).join('; ')}` : ''}`, !chk.ok);
  return built;
}

// ---------------------------------------------------------------- IDS

function pickTextFile(exts, label) {
  const desk = typeof window !== 'undefined' ? window.desktop : null;
  const dec = (d) => new TextDecoder().decode(d instanceof Uint8Array ? d : new Uint8Array(d));
  if (desk?.openFile) return desk.openFile([{ name: label, extensions: exts }]).then((f) => (f ? { name: f.name, text: dec(f.data) } : null));
  if (typeof document === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = exts.map((e) => `.${e}`).join(',');
    inp.onchange = async () => { const f = inp.files?.[0]; resolve(f ? { name: f.name, text: await f.text() } : null); };
    inp.click();
  });
}

const idsVerdict = (rep) => (rep.verdict === 'pass' ? t('GEÇTİ') : rep.verdict === 'fail' ? t('KALDI') : t('KONTROL EDİLEMEDİ'));
/** Rapor diyaloğu */
export function idsReportDialog(rep, H = getHost(), { idsName = '', ifcName = '' } = {}) {
  const { h } = H;
  return H.openDlg((f, resolve, close) => {
    const rows = rep.specs.map((s) => h('details', { open: s.status === 'fail' },
      h('summary', {}, `${s.status === 'pass' ? '✔' : s.status === 'skip' ? '–' : '✘'} ${s.identifier ? `${s.identifier} ` : ''}${s.name} — ${s.status === 'pass' ? t('GEÇTİ') : s.status === 'skip' ? t('ATLANDI') : t('KALDI')} (${s.passed}/${s.applicable})`),
      s.note ? h('p', { class: 'muted' }, s.note) : null,
      s.failures.length ? h('table', { class: 'grid' }, h('tr', {}, h('th', {}, t('Sınıf')), h('th', {}, t('Ad')), h('th', {}, 'GlobalId'), h('th', {}, t('Neden'))),
        ...s.failures.slice(0, 100).map((x) => h('tr', {}, h('td', {}, x.type), h('td', {}, x.name), h('td', {}, x.guid), h('td', {}, x.reasons.join(' · '))))) : null));
    f.append(h('h2', {}, t('IDS doğrulama — {v}', { v: idsVerdict(rep) })),
      h('p', { class: 'muted' }, t('{v} · {ifcName} ({schema}) · {n} geçti, {n2} kaldı, {n3} atlandı', { v: rep.title || idsName, ifcName, schema: rep.schema, n: rep.specs.filter((s) => s.status === 'pass').length, n2: rep.specs.filter((s) => s.status === 'fail').length, n3: rep.specs.filter((s) => s.status === 'skip').length })),
      h('div', { style: 'max-height:460px;overflow:auto' }, ...rows),
      h('p', { class: 'note' }, t('Yerleşik doğrulayıcı IDS 1.0 ölçüt türlerinin (facet) yalnız bir bölümünü destekler; resmî denetim için IfcOpenShell ifctester kullanın.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { saveText(H, `${String(ifcName || 'ids').replace(/\.[^.]+$/, '')}_ids.csv`, '﻿' + idsReportCsv(rep), 'text/csv', 'CSV', 'csv'); } }, t('CSV olarak kaydet')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  });
}

/**
 * IFCIDS akışı.
 * @param {{idsText?: string, ifcText?: string, source?: 'drawing'|'file'}} o (verilmezse dosya seçilir / sorulur)
 */
export async function runIds({ H = getHost(), idsText = null, idsName = '', ifcText = null, ifcName = '', source = null, dialog = true } = {}) {
  if (idsText == null) {
    const f = await pickTextFile(['ids', 'xml'], t('IDS (bilgi teslim belirtimi)'));
    if (!f) return null;
    idsText = f.text; idsName = f.name;
  }
  let ids;
  try { ids = parseIds(idsText); } catch (err) { say(t('IDS okunamadı: {message}', { message: err.message }), true); return null; }
  if (ifcText == null) {
    let src = source;
    if (!src) {
      const { h } = H;
      src = await H.openDlg((f, resolve, close) => {
        f.append(h('h2', {}, `IDS: ${ids.title || idsName}`), h('p', { class: 'muted' }, tn('{n} belirtim. Hangi IFC doğrulansın?', ids.specs.length)),
          h('div', { class: 'actions' },
            h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
            h('button', { class: 'btn', type: 'button', onclick: () => { resolve('file'); close(); } }, t('IFC dosyası seç…')),
            h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve('drawing'); close(); } }, t('Bu çizimin IFC4 çıktısı'))));
      });
      if (!src) return null;
    }
    if (src === 'drawing') { const b = buildIfc({ H }); ifcText = b.text; ifcName = `${baseName(H)}.ifc`; } else {
      const f = await pickTextFile(['ifc'], t('IFC modeli'));
      if (!f) return null;
      ifcText = f.text; ifcName = f.name;
    }
  }
  let rep;
  try { rep = validateIds(ids, ifcText); } catch (err) { say(t('IDS doğrulaması yapılamadı: {message}', { message: err.message }), true); return null; }
  const nP = rep.specs.filter((s) => s.status === 'pass').length, nF = rep.specs.filter((s) => s.status === 'fail').length, nS = rep.specs.filter((s) => s.status === 'skip').length;
  say(t('IDS {v}: {v2} — {nP} belirtim geçti, {nF} kaldı, {nS} atlandı ({ifcName})', { v: idsVerdict(rep), v2: ids.title || idsName, nP, nF, nS, ifcName }), !rep.ok);
  if (dialog) idsReportDialog(rep, H, { idsName, ifcName });
  return rep;
}

// ---------------------------------------------------------------- kayıtlar

registerCommand(['IFCVER', 'IFCEXPORT', 'IFCDISAKTAR', 'IFCDIŞAKTAR'], 'ifcExport');
registerCommand(['IFCIDS', 'IDSDENETLE', 'IDSCHECK'], 'ifcIds');
registerAction('ifcExport', async () => { try { await runExport(); } catch (err) { say(t('IFC dışa aktarılamadı: {message}', { message: err.message }), true); } });
registerAction('ifcIds', async () => { try { await runIds(); } catch (err) { say(t('IDS doğrulaması: {message}', { message: err.message }), true); } });
registerExportItem({ label: t('IFC4 — elektrik nesneleri + mahaller (IFCVER)…'), kbd: 'IFCVER', run: () => getHost().editor.run('IFCVER') });
registerMenuItem({ label: t('IFC4 dışa aktar — elektrik nesneleri, mahaller (IFCVER)…'), kbd: 'IFCVER', run: () => getHost().editor.run('IFCVER') });
registerMenuItem({ label: t('IDS ile IFC doğrula (IFCIDS)…'), kbd: 'IFCIDS', run: () => getHost().editor.run('IFCIDS') });

export const _internal = { sanitize, PRODUCT_CLASSES };
