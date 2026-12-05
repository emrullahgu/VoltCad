// Şema makroları (.vmac) — kayıt, kütüphane ve yerleştirme arayüzü.
// Saf mantık: src/macros.js · Biçim: docs/formats/vmac.md · Belge: docs/features/vmac.md
//
// Komutlar (eylem kaydedicinin MAKROKAYDET / MAKROLAR adlarıyla çakışmasın diye "SEMAMAKRO" ve "VMAC" adları kullanılır):
//   VMACSAVE, SEMAMAKROKAYDET, VMACKAYDET          seçili şema parçasını .vmac makrosu olarak kaydet (taban noktası sorulur)
//   VMACINSERT, MAKROYERLES, SEMAMAKROYERLES, VMACYERLES   kütüphaneden makro yerleştir (DT yeniden numaralanır)
//   VMACLIB, MAKROKUTUPHANE, SEMAMAKROLAR           sağ panel → Makrolar sekmesi (kütüphane + yerleştirilmiş örnekler)
// Kütüphane kaynakları: jenerik örnekler (data/macros/generic/*.vmac, salt okunur), proje kütüphanesi (.vcad içinde, doc.vcVmac),
// kullanıcı kütüphanesi (bu bilgisayar, localStorage) ve .vmac dosyaları (aç / sürükle-bırak / kaydet).
// Kalıcılık: .vcad → docExt.vmac {lib, inst}; DXF → nesne başına VOLTCAD XDATA "vmac" (örnek kimliği). Proje kütüphanesi DXF'e
// yazılmaz (DXF yalnız çizimi taşır; makrolar .vmac dosyası olarak dışa aktarılır).
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerTab, registerNativeHook, registerLoadHook, registerXdataField,
  registerFileImporter, getHost,
} from '../ext-api.js';
import {
  captureMacro, parseVmac, serializeVmac, normalizeMacro, normalizeStore, loadLibrary, searchLibrary, planPlacement, addBlocks,
  instanceSignature, compareSignatures, connectionStatus, collectPlaceholders, resolveValues, previewPaths, placementMatrix, macroSummary,
  nextVariantKey, VMAC_EXT, VMAC_MIME,
} from '../macros.js';
import { buildSchemNet } from '../schemnet.js';
import { newId, linePath } from '../editor.js';
import { apply } from '../geometry.js';

// ---------------------------------------------------------------- kütüphane kaynakları

let GENERIC_RAW = {};
try { GENERIC_RAW = import.meta.glob('../../data/macros/generic/*.vmac', { query: '?raw', import: 'default', eager: true }); } catch { GENERIC_RAW = {}; }
const USER_KEY = 'voltcad.vmac.user';

/** Oturum durumu (testler de okur) */
export const S = { generic: null, genericErrors: [], pending: null, panelEl: null, lastPlace: null, q: '' };

/** Jenerik kütüphane (bir kez ayrıştırılır). raw: testte dosya içerikleri verilebilir */
export function genericLibrary(raw = null) {
  if (raw) { const r = loadLibrary(raw, 'generic'); S.generic = r.items; S.genericErrors = r.errors; }
  if (!S.generic) { const r = loadLibrary(GENERIC_RAW, 'generic'); S.generic = r.items; S.genericErrors = r.errors; if (r.errors.length) console.warn('Jenerik makrolar', r.errors); }
  return S.generic;
}
const modelDoc = () => getHost()?.modelDoc || null;
/** Proje deposu (doc.vcVmac; yoksa boş) */
export function store(md = modelDoc()) { return md?.vcVmac || { lib: [], inst: [] }; }
function setStore(md, v) { if (v && (v.lib.length || v.inst.length)) md.vcVmac = v; else delete md.vcVmac; }
const ls = () => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; } };
/** Kullanıcı kütüphanesi (bu bilgisayar) */
export function userMacros() {
  const L = ls();
  if (!L) return [];
  try { return normalizeStore({ lib: JSON.parse(L.getItem(USER_KEY) || '[]') }).lib; } catch { return []; }
}
function setUserMacros(list) { const L = ls(); if (!L) throw new Error('Kullanıcı kütüphanesi bu ortamda kullanılamıyor'); L.setItem(USER_KEY, JSON.stringify(list.map((m) => JSON.parse(serializeVmac(m))))); }
/** Tüm kütüphane: [{id, source: 'generic'|'project'|'user', macro}] */
export function library(md = modelDoc()) {
  const out = [...genericLibrary()];
  store(md).lib.forEach((m, i) => out.push({ id: `project:${i}`, source: 'project', macro: m }));
  userMacros().forEach((m, i) => out.push({ id: `user:${i}`, source: 'user', macro: m }));
  return out;
}
const SRC_LABEL = { generic: 'Jenerik örnek', project: 'Proje', user: 'Kullanıcı', file: 'Dosya' };

// ---------------------------------------------------------------- kalıcılık

registerNativeHook({
  key: 'vmac',
  save: (doc) => { const s = doc.vcVmac; return s && (s.lib?.length || s.inst?.length) ? JSON.parse(JSON.stringify({ lib: s.lib.map((m) => JSON.parse(serializeVmac(m))), inst: s.inst })) : undefined; },
  load: (doc, data) => { const s = data ? normalizeStore(data) : null; if (s && (s.lib.length || s.inst.length)) doc.vcVmac = s; else delete doc.vcVmac; },
});
registerLoadHook((db, doc) => { delete doc.vcVmac; });
registerXdataField({
  key: 'vmac', label: 'Şema makrosu örneği',
  get: (e) => (typeof e?._vmac === 'string' && /^[\w-]{1,40}$/.test(e._vmac) ? e._vmac : ''),
  set: (e, v) => { if (typeof v === 'string' && /^[\w-]{1,40}$/.test(v)) e._vmac = v; },
});
registerFileImporter(VMAC_EXT, async (name, buffer, ctx) => {
  const H = getHost();
  try {
    ctx?.ensureDrawing?.();
    const m = parseVmac(new Uint8Array(buffer));
    addToProject(m);
    H?.toast?.(`${name}: "${m.name}" proje makro kütüphanesine eklendi — yerleştirmek için MAKROYERLES`);
    schedulePanel();
  } catch (err) { H?.toast?.(`${name}: ${err.message}`, true); }
});

// ---------------------------------------------------------------- komutlar

registerCommand(['VMACSAVE', 'SEMAMAKROKAYDET', 'VMACKAYDET'], 'vmacsave');
registerCommand(['VMACINSERT', 'MAKROYERLES', 'SEMAMAKROYERLES', 'VMACYERLES'], 'vmacinsert');
registerCommand(['VMACLIB', 'MAKROKUTUPHANE', 'SEMAMAKROLAR'], 'vmaclib');
registerTool('vmacsave', (ed) => saveTool(ed), { needsSel: true });
registerAction('vmacinsert', () => guard(insertDialog, 'MAKROYERLES'));
registerAction('vmaclib', () => showPalette());
registerTool('vmacplace', (ed) => placeTool(ed));
registerMenuItem({ label: 'Şema makrosu kaydet (.vmac) — SEMAMAKROKAYDET', kbd: 'SEMAMAKROKAYDET', run: () => getHost().editor.run('VMACSAVE') });
registerMenuItem({ label: 'Şema makrosu yerleştir — MAKROYERLES', kbd: 'MAKROYERLES', run: () => getHost().editor.run('VMACINSERT') });
registerMenuItem({ label: 'Şema makro kütüphanesi — MAKROKUTUPHANE', kbd: 'MAKROKUTUPHANE', run: () => getHost().editor.run('VMACLIB') });
registerTab({ key: 'vmac', label: 'Makrolar', render: (el) => renderPalette(el) });

function guard(fn, name) {
  const H = getHost();
  Promise.resolve().then(fn).catch((err) => { console.error(err); H.toast(`${name}: ${err.message}`, true); });
}
function sized(H, width, build) {
  const dlg = H.$?.('#dlg');
  const prev = dlg?.style.width;
  if (dlg) dlg.style.width = width;
  return H.openDlg(build).finally(() => { if (dlg) dlg.style.width = prev; });
}

// ---------------------------------------------------------------- uygulanabilir işlemler (testler de çağırır)

/** Proje kütüphanesine ekler (aynı ad varsa değiştirir) — tek geri alma adımı; dönüş: dizin */
export function addToProject(macro, H = getHost()) {
  const md = H.modelDoc;
  const m = normalizeMacro(macro);
  const before = md.vcVmac ? structuredClone(md.vcVmac) : undefined;
  const cur = store(md);
  const lib = [...cur.lib];
  const i = lib.findIndex((x) => x.name.toLocaleLowerCase('tr') === m.name.toLocaleLowerCase('tr'));
  if (i >= 0) lib[i] = m; else lib.push(m);
  const after = { lib, inst: [...cur.inst] };
  setStore(md, after);
  md.commit(`Makro kütüphanesi: ${m.name}`, [], { undo: () => { setStore(md, before ? structuredClone(before) : { lib: [], inst: [] }); schedulePanel(); }, redo: () => { setStore(md, structuredClone(after)); schedulePanel(); }, journal: { cmd: 'SEMAMAKROKAYDET' } });
  md.dirty = true;
  schedulePanel();
  return i >= 0 ? i : lib.length - 1;
}
/** Proje kütüphanesinden siler (tek geri alma adımı) */
export function removeFromProject(index, H = getHost()) {
  const md = H.modelDoc;
  const cur = store(md);
  if (!cur.lib[index]) return false;
  const before = structuredClone(cur);
  const after = { lib: cur.lib.filter((_, i) => i !== index), inst: [...cur.inst] };
  setStore(md, after);
  md.commit(`Makro silindi: ${before.lib[index].name}`, [], { undo: () => { setStore(md, structuredClone(before)); schedulePanel(); }, redo: () => { setStore(md, structuredClone(after)); schedulePanel(); } });
  md.dirty = true;
  schedulePanel();
  return true;
}
/** Kullanıcı kütüphanesine ekler / değiştirir */
export function addToUser(macro) {
  const m = normalizeMacro(macro);
  const list = userMacros();
  const i = list.findIndex((x) => x.name.toLocaleLowerCase('tr') === m.name.toLocaleLowerCase('tr'));
  if (i >= 0) list[i] = m; else list.push(m);
  setUserMacros(list);
  schedulePanel();
}

/**
 * Geçerli alandaki seçimden makro (yazmaz).
 * @param {{base, ids?, ...captureMacro seçenekleri}} opt
 */
export function captureSelection(opt = {}, H = getHost()) {
  const ids = opt.ids || [...H.editor.sel];
  if (!ids.length) throw new Error('Makroya alınacak nesneleri seçin');
  return captureMacro(H.modelDoc, H.doc, ids, opt);
}

/**
 * Makroyu geçerli alana yerleştirir (tek geri alma adımı; DT'ler yeniden numaralanır).
 * @param {object} macro
 * @param {{at, rotation?, scale?, variant?, valueSet?, values?, fixed?, potMap?}} opt
 * @returns {{plan, ids: number[], status: object[], check: object|null, text: string}}
 */
export function placeMacro(macro, opt = {}, H = getHost()) {
  const md = H.modelDoc, sd = H.doc;
  const m = normalizeMacro(macro);
  const plan = planPlacement(md, sd, m, opt);
  if (!plan.inst.entities.length) throw new Error(`"${m.name}" makrosunda bu varyant / değerlerle yerleşecek nesne yok`);
  addBlocks(sd, plan.missingBlocks); // blok tanımları geri almada kalır (ensurePotBlock / sembol blokları gibi)
  const ids = plan.inst.entities.map(() => newId());
  const changes = plan.inst.entities.map((e, i) => ({ id: ids[i], before: null, after: e, keepUid: true }));
  const before = md.vcVmac ? structuredClone(md.vcVmac) : undefined;
  const cur = store(md);
  const rec = { id: plan.inst.instance, name: m.name, variant: plan.variant, valueSet: opt.valueSet ?? m.defaultValueSet ?? '', dts: plan.dtMap, space: sd === md ? 'Model' : (md.layouts || []).find((L) => L._doc === sd)?.name || '', at: [+opt.at?.x || 0, +opt.at?.y || 0], n: ids.length };
  const after = { lib: [...cur.lib], inst: [...cur.inst, rec].slice(-2000) };
  setStore(md, after);
  const dtText = Object.values(plan.dtMap).join(', ');
  sd.commit(`MAKROYERLES: ${m.name}${dtText ? ` (${dtText})` : ''}`, changes, {
    undo: () => { setStore(md, before ? structuredClone(before) : { lib: [], inst: [] }); schedulePanel(); },
    redo: () => { setStore(md, structuredClone(after)); schedulePanel(); },
    journal: { cmd: 'MAKROYERLES' },
  });
  md.dirty = true;
  H.renderer?.request?.();
  // bağlantı ve eş yapı denetimi (bilgi amaçlı)
  let status = [], check = null;
  try {
    const sn = buildSchemNet(md);
    status = connectionStatus(md, sd, plan.inst, sn);
    const ref = m.net?.[plan.variant];
    if (ref?.length) check = compareSignatures(ref, instanceSignature(md, plan.inst.instance, plan.dtMap, sn), { names: false });
  } catch (err) { console.warn('Makro denetimi', err); }
  const joined = status.filter((s) => s.joined).length;
  const text = `${m.name}: ${ids.length} nesne${dtText ? ` · ${dtText}` : ''}${status.length ? ` · ${joined}/${status.length} bağlantı noktası bağlı` : ''}${check ? (check.same ? ' · potansiyeller makroyla eş yapıda' : ' · dış bağlantılar bazı potansiyelleri birleştirdi') : ''}${plan.warnings.length ? ` · ${plan.warnings.length} uyarı` : ''}`;
  S.lastPlace = { plan, ids, status, check, text };
  schedulePanel();
  return S.lastPlace;
}

/** Yerleştirilmiş örneğin geçerli alandaki nesne kimlikleri */
export function instanceIds(instance, doc = getHost()?.doc) {
  const out = [];
  for (const id of doc?.order || []) if (doc.items.get(id)?.e?._vmac === instance) out.push(id);
  return out;
}

// ---------------------------------------------------------------- MAKROKAYDET (taban noktası + diyalog)

function saveTool(ed) {
  const ids = [...ed.sel];
  return {
    prompt: `SEMAMAKROKAYDET — ${ids.length} nesne: makronun taban (yerleştirme) noktasını gösterin (Esc: iptal)`,
    onPoint(p) {
      ed.finishTool('Taban noktası alındı');
      guard(() => saveDialog(ids, { x: p[0], y: p[1] }), 'SEMAMAKROKAYDET');
    },
    finish() { ed.finishTool('Makro kaydı iptal edildi'); },
  };
}

async function saveDialog(ids, base) {
  const H = getHost(), { h } = H;
  const md = H.modelDoc;
  const proj = store(md).lib, user = userMacros();
  const res = await sized(H, '560px', (f, resolve, close) => {
    const name = h('input', { value: '', placeholder: 'ör. DOL yol verme 4 kW', style: 'width:100%', autofocus: true });
    const cat = h('input', { value: '', placeholder: 'ör. motor, priz, kumanda', style: 'width:100%' });
    const desc = h('textarea', { rows: 3, style: 'width:100%' });
    const vlabel = h('input', { value: 'Çok hatlı', style: 'width:100%' });
    const target = h('select', {}, h('option', { value: 'project' }, 'Proje kütüphanesi (.vcad içinde)'), h('option', { value: 'user' }, 'Kullanıcı kütüphanesi (bu bilgisayar)'), h('option', { value: 'file' }, '.vmac dosyası'));
    const into = h('select', {}, h('option', { value: '' }, '— yeni makro —'),
      ...proj.map((m, i) => h('option', { value: `project:${i}` }, `Proje: ${m.name} (${m.variants.length} varyant)`)),
      ...user.map((m, i) => h('option', { value: `user:${i}` }, `Kullanıcı: ${m.name} (${m.variants.length} varyant)`)));
    const ph = h('input', { type: 'checkbox', checked: true });
    const ks = h('input', { type: 'checkbox', checked: false });
    const info = h('div', { class: 'muted' });
    const upd = () => {
      const t = into.value;
      if (!t) { info.textContent = 'Yeni makro: tek varyant (A).'; return; }
      const m = t.startsWith('project:') ? proj[+t.slice(8)] : user[+t.slice(5)];
      info.textContent = `"${m.name}" makrosuna yeni varyant ${nextVariantKey(m)} olarak eklenir (aynı DT sınıfları aynı yer tutucuları paylaşır).`;
      if (!name.value) name.value = m.name;
    };
    into.onchange = upd; upd();
    f.append(h('h2', {}, `Şema makrosu kaydet — ${ids.length} nesne`),
      h('div', { class: 'prop-grid' }, h('label', {}, 'Ad'), name, h('label', {}, 'Kategori'), cat, h('label', {}, 'Açıklama'), desc,
        h('label', {}, 'Varyant adı'), vlabel, h('label', {}, 'Hedef'), target, h('label', {}, 'Varyant olarak ekle'), into),
      info,
      h('label', { class: 'row', style: 'gap:6px' }, ph, 'DT\'leri yer tutucuya çevir ({=-K?}: yerleştirmede yeniden numaralanır)'),
      h('label', { class: 'row', style: 'gap:6px' }, ks, 'Cihazların kendi ISLEV / KONUM özniteliklerini koru (kapalıysa hedef sayfanın yapısı geçerli)'),
      h('p', { class: 'muted' }, 'Kontak görüntüleri, çapraz başvuru metinleri ve tel numaraları makroya alınmaz; yerleştirmeden sonra CAPRAZREF / TELNUM yeniden üretir. Metinlerde {$AD} biçimindeki alanlar makro parametresi olur.'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Vazgeç'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ name: name.value.trim(), category: cat.value.trim(), desc: desc.value, vlabel: vlabel.value.trim(), target: target.value, into: into.value, placeholders: ph.checked, keepStructure: ks.checked }); close(); } }, 'Kaydet')));
  });
  if (!res) return;
  const intoM = res.into ? (res.into.startsWith('project:') ? proj[+res.into.slice(8)] : user[+res.into.slice(5)]) : null;
  const r = captureSelection({ ids, base, name: res.name || undefined, category: res.category, desc: res.desc, placeholders: res.placeholders, keepStructure: res.keepStructure, into: intoM, variant: { key: intoM ? nextVariantKey(intoM) : 'A', label: res.vlabel || undefined } }, H);
  const m = r.macro;
  if (res.target === 'project') addToProject(m, H);
  else if (res.target === 'user') addToUser(m);
  else await H.saveBlob(`${fileName(m.name)}.${VMAC_EXT}`, serializeVmac(m), VMAC_MIME, [{ name: 'VoltCAD şema makrosu', extensions: [VMAC_EXT] }]);
  const s = macroSummary(m);
  H.toast(`Makro "${m.name}": ${s.entities} nesne, ${s.devices} cihaz (${s.placeholders.join(' ') || 'yer tutucu yok'}), ${s.connections} bağlantı noktası${r.warnings.length ? ` — ${r.warnings.length} uyarı: ${r.warnings.slice(0, 2).join('; ')}` : ''}`);
}
const fileName = (s) => String(s || 'makro').replace(/[^\p{L}\p{N}_ -]+/gu, '_').trim().slice(0, 60) || 'makro';

// ---------------------------------------------------------------- MAKROYERLES (diyalog + nokta)

function pickFile(accept) {
  const desk = typeof window !== 'undefined' ? window.desktop : null;
  if (desk?.openFile) return desk.openFile([{ name: 'VoltCAD şema makrosu', extensions: [VMAC_EXT] }]).then((f) => (f ? new TextDecoder().decode(f.data) : null));
  if (typeof document === 'undefined') return Promise.resolve(null);
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept;
    i.onchange = async () => { const f = i.files?.[0]; res(f ? await f.text() : null); };
    i.click();
  });
}

/** Yerleştirme diyaloğu; preset: {item} ile doğrudan bir makro seçili açılır */
async function insertDialog(preset = null) {
  const H = getHost(), { h } = H;
  let items = library();
  let cur = preset?.item || items[0] || null;
  if (!cur) throw new Error('Kütüphanede makro yok');
  const res = await sized(H, 'min(860px, calc(100vw - 24px))', (f, resolve, close) => {
    const q = h('input', { placeholder: 'Ara (ad, kategori)', value: S.q, style: 'width:100%' });
    const list = h('div', { style: 'max-height:52vh;overflow:auto;border:1px solid var(--line, #444);padding:4px' });
    const detail = h('div', { style: 'flex:1;min-width:0' });
    const st = { variant: cur.macro.defaultVariant, valueSet: cur.macro.defaultValueSet, values: {}, fixed: {}, potMap: {}, rotation: 0, scale: 1 };
    const pickItem = (it) => { cur = it; Object.assign(st, { variant: it.macro.defaultVariant, valueSet: it.macro.defaultValueSet, values: {}, fixed: {}, potMap: {} }); drawList(); drawDetail(); };
    const drawList = () => {
      S.q = q.value;
      const found = searchLibrary(items, q.value);
      list.replaceChildren(...found.map((it) => h('div', {
        class: 'row', style: `gap:6px;cursor:pointer;padding:2px 4px;${it === cur ? 'background:var(--sel, rgba(80,140,255,.25))' : ''}`, onclick: () => pickItem(it),
      }, h('span', { style: 'flex:1' }, it.macro.name), h('span', { class: 'muted' }, SRC_LABEL[it.source] || it.source))));
    };
    q.oninput = drawList;
    const drawDetail = () => {
      const m = cur.macro;
      const s = macroSummary(m);
      const vsel = h('select', { onchange: () => { st.variant = vsel.value; drawDetail(); } }, ...m.variants.map((v) => h('option', { value: v.key, selected: v.key === st.variant }, `${v.key} — ${v.label}`)));
      const ssel = h('select', { onchange: () => { st.valueSet = ssel.value; st.values = {}; drawDetail(); } }, h('option', { value: '' }, '— varsayılanlar —'), ...m.valueSets.map((x) => h('option', { value: x.key, selected: x.key === st.valueSet }, x.label)));
      const vals = resolveValues(m, st.valueSet, st.values);
      const params = m.params.map((p) => { const i = h('input', { value: String(vals[p.key] ?? ''), style: 'width:120px', oninput: () => { st.values[p.key] = i.value; } }); return [h('label', {}, `${p.label}${p.unit ? ` (${p.unit})` : ''}`), i]; }).flat();
      // DT önizlemesi (elle değiştirilebilir)
      let preview = {};
      try { preview = planPlacement(H.modelDoc, H.doc, m, { at: { x: 0, y: 0 }, variant: st.variant, valueSet: st.valueSet, values: st.values }).dtMap; } catch { preview = {}; }
      const phs = collectPlaceholders(m, st.variant, vals);
      const dts = phs.map((ph) => { const i = h('input', { value: st.fixed[ph] || '', placeholder: preview[ph] || '', style: 'width:90px', oninput: () => { st.fixed[ph] = i.value.trim(); } }); return [h('label', {}, h('code', {}, ph)), i]; }).flat();
      const pots = m.potentials.map((p) => { const i = h('input', { value: st.potMap[p] || '', placeholder: p, style: 'width:90px', oninput: () => { st.potMap[p] = i.value.trim(); } }); return [h('label', {}, `Potansiyel ${p}`), i]; }).flat();
      const rot = h('input', { type: 'number', value: String(st.rotation), step: '90', style: 'width:70px', oninput: () => { st.rotation = +rot.value || 0; } });
      const sc = h('input', { type: 'number', value: String(st.scale), step: '0.5', min: '0.01', style: 'width:70px', oninput: () => { st.scale = +sc.value > 0 ? +sc.value : 1; } });
      const btns = [];
      if (cur.source !== 'project') btns.push(h('button', { class: 'btn small', type: 'button', onclick: () => { addToProject(m, H); items = library(); H.toast(`"${m.name}" proje kütüphanesine kopyalandı`); drawList(); } }, 'Projeye kopyala'));
      if (cur.source === 'project') btns.push(h('button', { class: 'btn small', type: 'button', onclick: () => { removeFromProject(+cur.id.split(':')[1], H); items = library(); cur = items[0]; drawList(); drawDetail(); } }, 'Projeden sil'));
      btns.push(h('button', { class: 'btn small', type: 'button', onclick: () => H.saveBlob(`${fileName(m.name)}.${VMAC_EXT}`, serializeVmac(m), VMAC_MIME, [{ name: 'VoltCAD şema makrosu', extensions: [VMAC_EXT] }]) }, '.vmac kaydet'));
      detail.replaceChildren(
        h('h3', {}, m.name), h('p', { class: 'muted' }, `${SRC_LABEL[cur.source] || ''}${m.category ? ` · ${m.category}` : ''}${m.source ? ` · ${m.source}` : ''}`),
        m.desc ? h('p', {}, m.desc) : '',
        h('p', { class: 'muted' }, `${s.entities} nesne · ${s.devices} cihaz · ${s.connections} bağlantı noktası · ${Math.round(s.size[0])} × ${Math.round(s.size[1])} birim`),
        h('div', { class: 'prop-grid' }, h('label', {}, 'Varyant'), vsel, h('label', {}, 'Değer seti'), ssel, ...params,
          h('label', {}, 'Döndürme (°)'), rot, h('label', {}, 'Ölçek'), sc),
        phs.length ? h('p', { class: 'muted', style: 'margin-top:6px' }, 'Cihaz etiketleri (boş: sıradaki boş numara)') : '',
        h('div', { class: 'prop-grid' }, ...dts),
        pots.length ? h('p', { class: 'muted', style: 'margin-top:6px' }, 'Potansiyel eşleme (kesinti noktası / tanım adı; boş: aynı ad)') : '',
        h('div', { class: 'prop-grid' }, ...pots),
        h('div', { class: 'row', style: 'gap:6px;margin-top:6px' }, ...btns));
    };
    drawList(); drawDetail();
    f.append(h('h2', {}, 'Şema makrosu yerleştir (MAKROYERLES)'),
      h('div', { class: 'row', style: 'gap:10px;align-items:flex-start' },
        h('div', { style: 'width:260px;flex:none' }, q, list,
          h('button', { class: 'btn small', type: 'button', style: 'margin-top:4px', onclick: async () => {
            const t = await pickFile(`.${VMAC_EXT},.json`);
            if (!t) return;
            try { const m = parseVmac(t); const it = { id: `file:${m.name}`, source: 'file', macro: m }; items = [it, ...items]; pickItem(it); } catch (err) { H.toast(err.message, true); }
          } }, 'Dosyadan aç…')),
        detail),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Vazgeç'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ macro: cur.macro, opt: { ...st, values: { ...st.values }, fixed: { ...st.fixed }, potMap: { ...st.potMap }, rotation: (st.rotation * Math.PI) / 180 } }); close(); } }, 'Yerleştir…')));
  });
  if (!res) return;
  S.pending = res;
  H.editor.run('vmacplace');
}

function placeTool(ed) {
  const p = S.pending;
  const paths = p ? previewPaths(p.macro, p.opt.variant) : [];
  return {
    prompt: p ? `MAKROYERLES — "${p.macro.name}": yerleştirme noktasını gösterin · açı yazın (°) · Esc: iptal` : 'MAKROYERLES — önce makro seçin',
    onPoint(pt) {
      if (!S.pending) { ed.finishTool('Makro seçilmedi'); return; }
      try {
        const r = placeMacro(S.pending.macro, { ...S.pending.opt, at: { x: pt[0], y: pt[1] } });
        ed.finishTool(r.text);
        getHost()?.renderLayers?.();
        if (r.plan.warnings.length) getHost().toast(r.plan.warnings.join(' · '), true);
      } catch (err) { ed.finishTool(`MAKROYERLES: ${err.message}`); }
      S.pending = null;
    },
    onValue(s) {
      const a = parseFloat(String(s).replace(',', '.'));
      if (!Number.isFinite(a) || !S.pending) return false;
      S.pending.opt.rotation = (a * Math.PI) / 180;
      ed.app.message?.(`Döndürme ${a}°`);
      return true;
    },
    finish() { S.pending = null; ed.finishTool('Makro yerleştirme iptal edildi'); },
    preview(ctx, rr, c) {
      if (!S.pending) return;
      const m = placementMatrix({ x: c[0], y: c[1] }, S.pending.opt.rotation, S.pending.opt.scale);
      ctx.save(); ctx.setLineDash([4, 3]);
      for (const path of paths) linePath(ctx, rr, path.map(([x, y]) => apply(m, x, y)));
      ctx.restore();
    },
  };
}

// ---------------------------------------------------------------- Makrolar paleti

function showPalette() {
  const b = typeof document !== 'undefined' && document.querySelector('.tab[data-tab="x-vmac"]');
  if (b) b.click(); else if (S.panelEl) renderPalette(S.panelEl);
}
function schedulePanel() {
  if (!S.panelEl || S.refreshTimer || typeof setTimeout === 'undefined') return;
  S.refreshTimer = setTimeout(() => { S.refreshTimer = 0; if (S.panelEl?.isConnected && !S.panelEl.closest?.('.hidden')) renderPalette(S.panelEl); }, 300);
}
function renderPalette(el) {
  S.panelEl = el;
  const H = getHost();
  if (!H?.modelDoc) return;
  const { h } = H;
  const btn = (label, title, fn) => h('button', { class: 'btn small', type: 'button', title, onclick: fn }, label);
  const items = library();
  const groups = ['generic', 'project', 'user'].map((src) => [src, items.filter((x) => x.source === src)]).filter(([, l]) => l.length);
  const inst = store().inst;
  el.replaceChildren(
    h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
      btn('Yerleştir…', 'MAKROYERLES', () => H.editor.run('VMACINSERT')),
      btn('Seçimi kaydet…', 'SEMAMAKROKAYDET', () => H.editor.run('VMACSAVE'))),
    ...groups.flatMap(([src, list]) => [
      h('h4', { style: 'margin:8px 0 2px' }, `${SRC_LABEL[src]} (${list.length})`),
      ...list.map((it) => h('div', { class: 'row', style: 'gap:6px;align-items:center' },
        h('span', { style: 'flex:1', title: it.macro.desc || '' }, it.macro.name),
        h('span', { class: 'muted' }, `${it.macro.variants.length} varyant`),
        btn('Yerleştir', 'Bu makroyu yerleştir', () => guard(() => insertDialog({ item: it }), 'MAKROYERLES')))),
    ]),
    S.genericErrors.length ? h('p', { class: 'muted' }, `${S.genericErrors.length} jenerik makro okunamadı`) : '',
    h('h4', { style: 'margin:8px 0 2px' }, `Yerleştirilmiş örnekler (${inst.length})`),
    ...inst.slice(-50).reverse().map((r) => h('div', { class: 'row', style: 'gap:6px;align-items:center' },
      h('span', { style: 'flex:1' }, `${r.name} [${r.variant}]`), h('span', { class: 'muted' }, `${Object.values(r.dts).join(' ')} · ${r.space}`),
      btn('Seç', 'Geçerli alandaki nesneleri seç', () => {
        const ids = instanceIds(r.id);
        if (!ids.length) { H.toast('Örneğin nesneleri bu alanda değil (ya da silinmiş)', true); return; }
        H.editor.sel.clear(); for (const id of ids) H.editor.sel.add(id); H.editor.selectionChanged?.(); H.renderer?.request?.();
      }))));
}
