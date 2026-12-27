// Şema ağı (pin düzeyi potansiyel), klemens / fiş, kablo damarları ve tel numaralama — arayüz ve kayıtlar.
// Saf mantık: src/schemnet.js (ağ, potansiyel), src/terminals.js, src/cables.js, src/wirenum.js, src/schemrules.js (bulgular).
// Belge: docs/features/schemnet.md
//
// Komutlar:
//   POTENTIAL, POTANSIYEL, POT          potansiyeller, ayarlar (tel katmanları, tolerans), seçili tele potansiyel tanımı
//   TERMINALSTRIP, KLEMENS, KLEMENSDIZI klemens dizileri: klemens planı önizlemesi, seçili klemenslere DT / seviye / köprü /
//                                       tür / fiş, diziyi numarala
//   CABLE, KABLO                        seçili telleri bir kabloya (yeni ya da mevcut) ata — damarlar otomatik; kablo listesi
//   WIRENUM, TELNUM, TELNO              tel numaralama (sıralı / sayfa-sütun / potansiyel), etiket yerleşimi, yeniden numaralama
//   WIREPROP, TELOZELLIK                seçili tellerin rengi ve kesiti
//   SCHEMCHECK, SEMADENETIM             bulgular → MESAJLAR (paket "schemnet")
// Raporlar (src/reports.js kaynakları): terminals (klemens planı), cables (kablo listesi), cablecores (damar planı), wires (tel listesi).
import {
  registerCommand, registerAction, registerMenuItem, registerNativeHook, registerLoadHook, registerXdataField, registerReportSource, registerTxHook, getHost,
} from '../ext-api.js';
import { registerPack } from '../rules.js';
import {
  buildSchemNet, potentialRows, normalizeSettings, settingsDiffer, settingsOf, ensurePotBlock, potDefEntity, wireMid, isWire, layerMatcher,
  POT_TYPES, POT_TYPE_KEYS, COLORS, normColor,
} from '../schemnet.js';
import { collectStrips, terminalRows, stripSummary, planTerminalNumbers, terminalAttrChanges, TERMINAL_KINDS, GENDER_TR } from '../terminals.js';
import { collectCables, cableUsage, autoAssign, wireCableChanges, ensureCableBlock, cableDefEntity, coresText, lengthInput } from '../cables.js';
import { planWireNumbers, wireNumberChanges, normalizeOptions, SCHEMES, WNO_LAYER, defaultHeight } from '../wirenum.js';
import { schemModel, schemRows, SCHEMNET_PACK, setCatalogLookup } from '../schemrules.js';
import { setAttr, pinChanges, symbolSize } from '../devices.js';
import { commitAcross } from '../multicommit.js';
import { schemBomRows, plcBomRows } from '../schembom.js';
import { labelFollowChanges, cableFollowChanges } from '../wirelabels.js';
import { setBomProvider } from '../reports.js';
import { newUid } from '../uid.js';
import { newId } from '../editor.js';
import { lookup as catalogLookup } from './catalog.js';
import { t, tn, tOut, parseNum, tc, tcOut } from '../i18n.js';
import { sayi } from '../karar.js';

// ---------------------------------------------------------------- kalıcılık, kurallar, raporlar (DOM'suz)

registerNativeHook({
  key: 'schemnet',
  save: (doc) => (settingsDiffer(doc.vcSchemnet) ? normalizeSettings(doc.vcSchemnet) : undefined),
  load: (doc, data) => { if (data) doc.vcSchemnet = normalizeSettings(data); else delete doc.vcSchemnet; },
});
registerLoadHook((db, doc) => { delete doc.vcSchemnet; });

const WIRE_KEYS = { no: 40, color: 12, cs: 12, cable: 64, core: 24 };
/** Tel verisi doğrulama (bilinmeyen alanlar atılır; tümü dizgi, cs sayı olabilir) */
export function cleanWire(o) {
  if (!o || typeof o !== 'object') return null;
  const d = {};
  for (const [k, max] of Object.entries(WIRE_KEYS)) {
    const v = o[k];
    if (v == null || v === '') continue;
    if (k === 'cs' && Number.isFinite(+String(v).replace(',', '.'))) { d.cs = +String(v).replace(',', '.'); continue; }
    if (typeof v === 'string' || typeof v === 'number') d[k] = String(v).slice(0, max);
  }
  return Object.keys(d).length ? d : null;
}
registerXdataField({
  key: 'wire', label: t('Tel verisi (no, renk, kesit, kablo, damar)'),
  get: (e) => { const d = cleanWire(e?._wire); return d ? JSON.stringify(d) : ''; },
  set: (e, v) => { try { const d = cleanWire(JSON.parse(String(v))); if (d) e._wire = d; } catch { /* bozuk veri yok sayılır */ } },
});
registerXdataField({
  key: 'wno', label: t('Tel numarası etiketi'),
  get: (e) => (e?._wno != null && e.type === 'TEXT' ? String(e._wno).slice(0, 200) : ''),
  set: (e, v) => { if (typeof v === 'string' && v && v.length <= 200) e._wno = v; },
});
const lookup = (id) => { try { return catalogLookup(id); } catch { return null; } };
setCatalogLookup(lookup);
try { registerPack(SCHEMNET_PACK); } catch (err) { console.warn('Şema ağı kural paketi', err); }

// rapor kaynakları: aynı rapor bağlamında (kitap) model bir kez kurulur
const rowCache = new WeakMap();
const rowsFor = (ctx) => {
  if (!ctx?.doc) return { terminals: [], cables: [], cablecores: [], wires: [] };
  const key = ctx;
  if (!rowCache.has(key)) rowCache.set(key, schemRows(schemModel(ctx.doc, { lookup })));
  return rowCache.get(key);
};
const F = (list) => list.map(([key, label]) => ({ key, label }));
// Malzeme listesi: klemens, fiş ve kablolar (sembol cihazlarının yanında; src/reports.js "bom")
setBomProvider((ctx, form) => [...schemBomRows(schemModel(ctx.doc, { lookup }), form?.options || {}), ...plcBomRows(ctx.doc.vcPlc, form?.options || {})]);
// Tel numarası etiketleri teli izler (taşıma, silme, kopyalama, bölme) — aynı geri alma adımında
registerTxHook({
  after: (doc, changes) => {
    const md = getHost()?.modelDoc;
    if (!md) return undefined;
    const ch = labelFollowChanges(doc, changes, { match: layerMatcher(settingsOf(md).wireLayers), newId });
    return ch.length ? ch : undefined;
  },
});
registerTxHook({ after: (doc, changes) => { const ch = cableFollowChanges(doc, changes); return ch.length ? ch : undefined; } }); // kopyalanan devrenin telleri kopya kabloya
registerReportSource('terminals', {
  get label() { return tOut('Klemens planı'); }, rows: (ctx) => rowsFor(ctx).terminals,
  get fields() { return F([['strip', tOut('Klemens dizisi')], ['no', tOut('Klemens')], ['level', tOut('Seviye')], ['kind', tOut('Tür')], ['bridge', tOut('Köprü')], ['inner', tOut('İç bağlantı')], ['outer', tOut('Dış bağlantı')], ['cable', tOut('Kablo')], ['core', tOut('Damar')], ['potential', tOut('Potansiyel')], ['plug', tOut('Fiş')], ['page', tOut('Sayfa')], ['address', tOut('Adres')]]); },
  get note() { return tOut('Çizimde klemens (VC_KLEMENS) yok.'); },
});
registerReportSource('cables', {
  get label() { return tOut('Kablo listesi'); }, rows: (ctx) => rowsFor(ctx).cables,
  get fields() { return F([['dt', tOut('Kablo')], ['type', tOut('Tip')], ['from', tcOut('tel ucu', 'Kaynak')], ['to', tcOut('tel ucu', 'Hedef')], ['length', tOut('Uzunluk (m)')], ['cores', tcOut('sayı', 'Damar')], ['used', tOut('Kullanılan')], ['free', tOut('Boş')], ['shield', tOut('Ekran')], ['partId', tOut('Katalog')], ['page', tOut('Sayfa')], ['address', tOut('Adres')]]); },
  get note() { return tOut('Çizimde kablo tanımı (KABLO) yok.'); },
});
registerReportSource('cablecores', {
  get label() { return tOut('Kablo damar planı'); }, rows: (ctx) => rowsFor(ctx).cablecores,
  get fields() { return F([['cable', tOut('Kablo')], ['type', tOut('Tip')], ['core', tOut('Damar')], ['color', tOut('Renk')], ['roleLabel', tOut('İşlev')], ['potential', tOut('Potansiyel')], ['wire', tOut('Tel no')], ['from', tcOut('tel ucu', 'Kaynak')], ['to', tcOut('tel ucu', 'Hedef')], ['used', tOut('Kullanılıyor')]]); },
  get note() { return tOut('Çizimde kablo tanımı (KABLO) yok.'); },
});
registerReportSource('wires', {
  get label() { return tOut('Tel listesi'); }, rows: (ctx) => rowsFor(ctx).wires,
  get fields() { return F([['no', tOut('Tel no')], ['from', tcOut('tel ucu', 'Kaynak')], ['to', tcOut('tel ucu', 'Hedef')], ['potential', tOut('Potansiyel')], ['color', tOut('Renk')], ['cs', tOut('Kesit (mm²)')], ['cable', tOut('Kablo')], ['core', tOut('Damar')], ['page', tOut('Sayfa')], ['address', tOut('Adres')]]); },
  get note() { return tOut('Tel katmanlarında tel yok (POTANSIYEL → ayarlar).'); },
});

// ---------------------------------------------------------------- komutlar

registerCommand(['POTENTIAL', 'POTANSIYEL', 'POT'], 'schemPotential');
registerCommand(['TERMINALSTRIP', 'KLEMENS', 'KLEMENSDIZI'], 'schemTerminals');
registerCommand(['CABLE', 'KABLO'], 'schemCable');
registerCommand(['WIRENUM', 'TELNUM', 'TELNO'], 'schemWireNum');
registerCommand(['WIREPROP', 'TELOZELLIK'], 'schemWireProp');
registerCommand(['SCHEMCHECK', 'SEMADENETIM'], 'schemCheck');
registerAction('schemPotential', () => guard(potDialog, 'POTANSIYEL'));
registerAction('schemTerminals', () => guard(termDialog, 'KLEMENS'));
registerAction('schemCable', () => guard(cableDialog, 'KABLO'));
registerAction('schemWireNum', () => guard(wireNumDialog, 'TELNUM'));
registerAction('schemWireProp', () => guard(wirePropDialog, 'TELOZELLIK'), { needsSel: true });
registerAction('schemCheck', () => guard(showFindings, 'SEMADENETIM'));
registerMenuItem({ label: t('Potansiyeller ve şema ağı — POTANSIYEL'), kbd: 'POTANSIYEL', run: () => getHost().editor.run('schemPotential') });
registerMenuItem({ label: t('Klemens dizileri ve fişler — KLEMENS'), kbd: 'KLEMENS', run: () => getHost().editor.run('schemTerminals') });
registerMenuItem({ label: t('Kablo tanımı ve damar ataması — KABLO'), kbd: 'KABLO', run: () => getHost().editor.run('schemCable') });
registerMenuItem({ label: t('Tel numaralama — TELNUM'), kbd: 'TELNUM', run: () => getHost().editor.run('schemWireNum') });
registerMenuItem({ label: t('Tel rengi / kesiti — TELOZELLIK'), kbd: 'TELOZELLIK', run: () => getHost().editor.run('schemWireProp') });

function guard(fn, name) {
  const H = getHost();
  return Promise.resolve().then(fn).catch((err) => { console.error(err); H?.toast?.(`${name}: ${err.message}`, true); });
}
function sized(H, width, build) {
  const dlg = H.$?.('#dlg');
  const prev = dlg?.style.width;
  if (dlg) dlg.style.width = width;
  return H.openDlg(build).finally(() => { if (dlg) dlg.style.width = prev; });
}
const modelDoc = () => getHost()?.modelDoc || null;
const model = () => schemModel(modelDoc(), { lookup });
const done = (H) => { const md = modelDoc(); if (md) md.dirty = true; H.renderer?.request?.(); };

/** Geçerli alandaki seçili teller (ağ kaydı) */
export function selectedWires(sn, H = getHost()) {
  const sel = H?.editor?.sel;
  if (!sel?.size) return [];
  return sn.wires.filter((w) => w.doc === H.doc && sel.has(w.id));
}
/** Alanın sembol boyu (şema sembollerinin ortanca ölçeği; yoksa 10) */
function spaceSymbolSize(sn, d) {
  const s = sn.fns.filter((f) => f.doc === d).map((f) => symbolSize(f.e)).sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : 10;
}

/** Bulguları kural motorunda çalıştırıp Mesajlar paletini "schemnet" paketine süzer */
async function showFindings() {
  const H = getHost();
  try {
    const R = await import('./rules.js');
    const M = await import('./messages.js');
    R.runCheck?.();
    if (M.F) { M.F.pack = 'schemnet'; M.F.state = 'open'; }
    H.editor.run('messages');
  } catch (err) { console.warn('Mesajlar', err); }
}

// ---------------------------------------------------------------- uygulanabilir işlemler (testler de çağırır)

/** Ayarları tek geri alma adımıyla değiştirir */
export function applySettings(next, H = getHost()) {
  const md = modelDoc();
  const before = md.vcSchemnet ? structuredClone(md.vcSchemnet) : undefined;
  const after = settingsDiffer(next) ? normalizeSettings(next) : undefined;
  const setS = (v) => { if (v) md.vcSchemnet = structuredClone(v); else delete md.vcSchemnet; };
  if (JSON.stringify(before ?? null) === JSON.stringify(after ?? null)) return false;
  setS(after);
  commitAcross(H.doc, new Map(), t('POTANSIYEL: ayarlar'), { undo: () => setS(before), redo: () => setS(after), journal: { cmd: 'POTANSIYEL' } });
  done(H);
  return true;
}

/** Seçili telin başına potansiyel tanım noktası */
export function addPotentialDef(name, type = '', H = getHost()) {
  const nm = String(name ?? '').trim();
  if (!nm) throw new Error(t('Potansiyel adı boş'));
  const sn = buildSchemNet(modelDoc());
  const ws = selectedWires(sn, H);
  if (!ws.length) throw new Error(t('Bir tel seçin (tanım noktası telin başına konur)'));
  ensurePotBlock(H.doc);
  const w = ws[0];
  const e = potDefEntity(w.pts[0][0], w.pts[0][1], nm, POT_TYPES[type] ? type : '', spaceSymbolSize(sn, H.doc), setAttr);
  H.doc.commit(`POTANSIYEL: ${nm}`, [{ id: newId(), before: null, after: e }], { journal: { cmd: 'POTANSIYEL' } });
  done(H);
  return e;
}

/**
 * Seçili telleri kabloya atar (yeni kablo tanımı ya da mevcut kablo). Tek geri alma adımı.
 * @param {{cable?: object (collectCables kaydı), spec?: {dt, type, partId, length, shield, cores}}} o
 * @returns {{assigned: number, overflow: number, cable}}
 */
export function assignCable(o, H = getHost()) {
  const md = modelDoc();
  const M = schemModel(md, { lookup });
  const ws = selectedWires(M.sn, H);
  if (!ws.length) throw new Error(t('Kabloya atanacak telleri seçin'));
  const per = new Map();
  // diyalog eski modeldeki kablo kaydını verir: bu modeldeki karşılığı (UID / tam tanım / DT) — kullanım haritası nesne kimliğiyle çalışır
  const cur = o.cable ? (M.idx.resolve(o.cable.uid) || M.idx.resolve(o.cable.full) || M.idx.resolve(o.cable.dt) || o.cable) : null;
  let cable = cur, ref;
  if (!cable) {
    const spec = { ...o.spec, length: lengthInput(o.spec?.length) };
    if (!String(spec.dt || '').trim()) throw new Error(t('Kablo DT\'si gerekli (ör. -W1)'));
    ensureCableBlock(H.doc);
    const xs = ws.map((w) => wireMid(w.pts));
    const cx = xs.reduce((s, m) => s + m.x, 0) / xs.length, cy = xs.reduce((s, m) => s + m.y, 0) / xs.length;
    const e = cableDefEntity(cx, cy, spec, spaceSymbolSize(M.sn, H.doc), setAttr);
    e.uid = newUid();
    per.set(H.doc, [{ id: newId(), before: null, after: e, keepUid: true }]);
    // damarlar için geçici kayıt (aynı tip ayrıştırması)
    const tmp = collectCablesFromEntity(e, H.doc);
    cable = tmp;
    ref = e.uid;
  } else ref = cable.uid || cable.full || cable.dt;
  if (!cable.cores.length) throw new Error(t('{cable}: damarlar belirlenemedi — tip ("5G1,5") ya da DAMARLAR girin', { cable: cable.full || cable.dt || t('Kablo') }));
  // bu kabloda seçili olmayan tellerin dolu damarları korunur
  const keep = new Map();
  const sel = new Set(ws);
  if (cur) for (const [id, list] of M.usage.get(cur)?.cores || []) { const w = list.find((x) => !sel.has(x)); if (w) keep.set(id, w.signal); }
  const { assign, overflow } = autoAssign(cable, ws, { keep });
  for (const [d, ch] of wireCableChanges(assign, ref)) { if (!per.has(d)) per.set(d, []); per.get(d).push(...ch); }
  commitAcross(H.doc, per, `KABLO: ${cable.full || cable.dt || o.spec?.dt}`, { journal: { cmd: 'KABLO' } });
  done(H);
  return { assigned: assign.size, overflow: overflow.length, cable };
}
/** Yeni (henüz belgede olmayan) kablo nesnesinin damar kaydı */
function collectCablesFromEntity(e, d) {
  const fake = { order: [1], items: new Map([[1, { e }]]), layouts: [], blocks: d.blocks };
  return collectCables(fake, { lookup })[0];
}
/** Seçili tellerin kablo atamasını kaldırır */
export function unassignCable(H = getHost()) {
  const sn = buildSchemNet(modelDoc());
  const ws = selectedWires(sn, H).filter((w) => w.data?.cable);
  if (!ws.length) return 0;
  const per = wireCableChanges(new Map(ws.map((w) => [w, null])), null);
  commitAcross(H.doc, per, t('KABLO: atamayı kaldır'), { journal: { cmd: 'KABLO' } });
  done(H);
  return ws.length;
}

const selectedSignals = (sn, H) => new Set(selectedWires(sn, H).map((w) => w.signal));
/** Tel numaralama (tek geri alma adımı; ayarlar da aynı adımda saklanır) */
export function runWireNumbering(opt, H = getHost()) {
  const md = modelDoc();
  const o = normalizeOptions(opt);
  const sn = buildSchemNet(md);
  let only = null;
  if (opt?.selection) {
    only = selectedSignals(sn, H);
    if (!only.size) throw new Error(t('Yeniden numaralanacak telleri seçin'));
  }
  const plan = planWireNumbers(sn, { ...o, only: only || 'all' });
  const { per, stats } = wireNumberChanges(sn, plan, { newId });
  const before = md.vcSchemnet ? structuredClone(md.vcSchemnet) : undefined;
  const nextS = normalizeSettings({ ...(md.vcSchemnet || {}), wn: o });
  const after = settingsDiffer(nextS) ? nextS : undefined;
  const setS = (v) => { if (v) md.vcSchemnet = structuredClone(v); else delete md.vcSchemnet; };
  setS(after);
  if (!md.layers?.has?.(WNO_LAYER) && typeof md.addLayer === 'function') md.addLayer(WNO_LAYER, '#ffff00');
  commitAcross(H.doc, per, `TELNUM: ${SCHEMES[o.scheme].label}`, { undo: () => setS(before), redo: () => setS(after), journal: { cmd: 'TELNUM' } });
  done(H);
  return { ...stats, signals: plan.numbers.size, kept: plan.kept };
}

/** Seçili tellerin rengi / kesiti (boş = sil, undefined = dokunma) */
export function setWireProps(patch, H = getHost()) {
  const sn = buildSchemNet(modelDoc());
  const ws = selectedWires(sn, H);
  if (!ws.length) throw new Error(t('Tel seçin'));
  const per = new Map();
  for (const w of ws) {
    const it = w.doc.items.get(w.id);
    if (!it) continue;
    const before = structuredClone(it.e), after = structuredClone(it.e);
    const d = { ...(after._wire || {}) };
    if (patch.color !== undefined) { const c = normColor(patch.color); if (c) d.color = c; else delete d.color; }
    if (patch.cs !== undefined) { const v = parseNum(patch.cs); if (v > 0) d.cs = v; else delete d.cs; }
    const clean = cleanWire(d);
    if (clean) after._wire = clean; else delete after._wire;
    if (JSON.stringify(before._wire ?? null) === JSON.stringify(after._wire ?? null)) continue;
    if (!per.has(w.doc)) per.set(w.doc, []);
    per.get(w.doc).push({ id: w.id, before, after });
  }
  if (!per.size) return 0;
  commitAcross(H.doc, per, tn('TELOZELLIK: {n} tel', ws.length), { journal: { cmd: 'TELOZELLIK' } });
  done(H);
  return ws.length;
}

// ---------------------------------------------------------------- POTANSIYEL

const potListText = (list) => list.map((p) => `${p.name}=${p.type}${p.color ? `=${p.color}` : ''}`).join('\n');
/** "L1=L\nN=N=BU" → [{name, type, color}] */
export function parsePotList(text) {
  return String(text ?? '').split(/\r?\n|;/).map((l) => l.trim()).filter(Boolean).map((l) => { const [name, type, color] = l.split('=').map((x) => x.trim()); return { name, type: (type || '').toUpperCase(), color }; });
}

async function potDialog() {
  const H = getHost(), { h } = H, md = modelDoc();
  const st = settingsOf(md);
  const sn = buildSchemNet(md);
  const rows = potentialRows(sn);
  const nSel = selectedWires(sn, H).length;
  const res = await sized(H, '680px', (f, resolve, close) => {
    const layers = h('input', { value: st.wireLayers.join(', '), style: 'width:100%' });
    const tol = h('input', { type: 'number', min: '0', step: 'any', value: st.tol ? String(st.tol) : '', placeholder: t('otomatik'), style: 'width:90px' });
    const transfer = h('input', { type: 'checkbox', checked: st.transfer });
    const list = h('textarea', { rows: '4', style: 'width:100%', placeholder: 'L1=L\nN=N\n24V=DCP\n0V=DCM' }, potListText(st.potentials));
    const pname = h('input', { placeholder: 'L1, N, 24V …', style: 'width:110px' });
    const ptype = h('select', {}, h('option', { value: '' }, t('(addan)')), ...POT_TYPE_KEYS.map((k) => h('option', { value: k }, POT_TYPES[k])));
    const td = (tt, s = '') => h('td', { style: `padding:1px 6px;${s}` }, tt == null ? '' : String(tt));
    const table = h('table', { style: 'width:100%;border-collapse:collapse;font-size:12px' },
      h('tr', {}, ...[t('Ad'), t('Tür'), t('Sinyal'), t('Uç'), t('Tel'), t('Adres'), t('Sorun')].map((x) => h('th', { style: 'text-align:left;padding:1px 6px' }, x))),
      ...rows.map((r) => h('tr', {}, td(r.name || t('(adsız)')), td(r.typeLabel), td(r.signals), td(r.pins), td(r.wires), td(r.address), td(r.conflict ? t('kısa devre: {conflict}', { conflict: r.conflict }) : '', 'color:var(--err, #d33)'))));
    const read = () => normalizeSettings({ ...st, wireLayers: layers.value.split(/[,;]+/), tol: +tol.value || 0, transfer: transfer.checked, potentials: parsePotList(list.value) });
    f.append(h('h2', {}, t('Potansiyeller (POTANSIYEL)')),
      h('p', { class: 'muted' }, t('{n} uç · {n2} tel · {n3} sinyal · {n4} potansiyel', { n: sn.pins.length, n2: sn.wires.length, n3: sn.signals.filter((s) => s.wires.length).length, n4: sn.potentials.length })),
      h('div', { style: 'max-height:32vh;overflow:auto' }, table),
      h('h3', {}, t('Ayarlar')),
      h('div', { class: 'prop-grid' }, h('label', {}, t('Tel katmanları')), layers, h('label', {}, t('Tolerans')), tol),
      h('label', { class: 'row', style: 'gap:6px' }, transfer, t('Kontaklar ve butonlar potansiyel aktarır (kapalıysa yalnız klemensler)')),
      h('label', {}, t('Potansiyel türleri (ad=tür[=renk]; tür: ') + POT_TYPE_KEYS.join(', ') + ')'), list,
      h('h3', {}, t('Tanım noktası')),
      h('div', { class: 'row', style: 'gap:6px;align-items:center' }, t('Ad'), pname, t('Tür'), ptype,
        h('button', { class: 'btn', type: 'button', disabled: !nSel, title: nSel ? '' : t('Önce bir tel seçin'), onclick: () => { resolve({ act: 'def', name: pname.value, type: ptype.value }); close(); } }, t('Seçili telin başına ekle{v}', { v: nSel ? '' : t(' (tel seçili değil)') }))),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve({ act: 'check' }); close(); } }, t('Denetle')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ act: 'save', settings: read() }); close(); } }, t('Ayarları kaydet'))));
  });
  if (!res) return;
  if (res.act === 'save') { H.toast(applySettings(res.settings) ? t('Şema ağı ayarları kaydedildi') : t('Ayarlar değişmedi')); return; }
  if (res.act === 'def') { addPotentialDef(res.name, res.type); H.toast(t('Potansiyel tanımı: {name}', { name: res.name })); return; }
  await showFindings();
}

// ---------------------------------------------------------------- KLEMENS

async function termDialog() {
  const H = getHost(), { h } = H;
  const M = model();
  const strips = M.strips;
  const selFns = M.sn.fns.filter((f) => f.def.terminal && f.doc === H.doc && H.editor.sel?.has(f.id));
  const sum = stripSummary(strips);
  const res = await sized(H, '760px', (f, resolve, close) => {
    const pick = h('select', {}, ...sum.map((s, i) => h('option', { value: String(i) }, `${s.key} — ${tn('{n} klemens', '{n} klemens', s.terminals)}${s.plug ? t(' · fiş ({plug})', { plug: s.plug }) : ''}${s.bridges ? t(' · {bridges} köprü', { bridges: s.bridges }) : ''}`)));
    const box = h('div', { style: 'max-height:36vh;overflow:auto' });
    const td = (tt) => h('td', { style: 'padding:1px 6px' }, tt == null ? '' : String(tt));
    const draw = () => {
      const s = strips[+pick.value];
      if (!s) { box.replaceChildren(h('p', { class: 'muted' }, t('Çizimde klemens yok. Semboller → Şema → "Klemens" yerleştirin; DT (-X1) ve numara (BN) verin.'))); return; }
      box.replaceChildren(h('table', { style: 'width:100%;border-collapse:collapse;font-size:12px' },
        h('tr', {}, ...[t('No'), t('Sv.'), t('Tür'), t('Köprü'), t('İç'), t('Dış'), t('Kablo'), t('Damar'), t('Potansiyel'), t('Adres')].map((x) => h('th', { style: 'text-align:left;padding:1px 6px' }, x))),
        ...terminalRows([s]).map((r) => h('tr', {}, td(r.no), td(r.level), td(r.kind), td(r.bridge), td(r.inner), td(r.outer), td(r.cable), td(r.core), td(r.potential), td(r.address)))));
    };
    pick.onchange = draw; draw();
    const start = h('input', { type: 'number', min: '0', value: '1', style: 'width:60px' });
    const missing = h('input', { type: 'checkbox' });
    const dt = h('input', { placeholder: '-X1', style: 'width:90px' });
    const level = h('input', { placeholder: '1', style: 'width:40px' });
    const bridge = h('input', { placeholder: 'A', style: 'width:50px' });
    const kind = h('select', {}, h('option', { value: '-' }, t('(dokunma)')), ...Object.entries(TERMINAL_KINDS).map(([k, v]) => h('option', { value: k }, v)));
    const plug = h('select', {}, h('option', { value: '-' }, t('(dokunma)')), h('option', { value: '' }, t('Fiş değil')), h('option', { value: 'E' }, t('Fiş — erkek')), h('option', { value: 'D' }, t('Fiş — dişi')));
    const pins = h('input', { placeholder: 'pin', style: 'width:50px' });
    const opt = (v) => (v.trim() === '' ? undefined : v.trim() === '-' ? '' : v.trim());
    f.append(h('h2', {}, t('Klemens dizileri (KLEMENS)')),
      h('p', { class: 'muted' }, t('{n} dizi · {n2} klemens · seçili {n3}', { n: strips.length, n2: strips.reduce((s, x) => s + x.terminals.length, 0), n3: selFns.length })),
      h('div', { class: 'row', style: 'gap:6px;align-items:center' }, tc('klemens', 'Dizi'), pick), box,
      h('div', { class: 'row', style: 'gap:6px;align-items:center;margin-top:6px' }, t('Numarala: başlangıç'), start, h('label', { class: 'row', style: 'gap:4px' }, missing, t('yalnız boşlar')),
        h('button', { class: 'btn', type: 'button', disabled: !strips.length, onclick: () => { if (sayi(start.value) == null) { H.toast(t('Başlangıç numarasını girin (0 yazılabilir)'), true); return; } resolve({ act: 'num', strip: +pick.value, start: +start.value, mode: missing.checked ? 'missing' : 'all' }); close(); } }, t('Diziyi numarala'))),
      h('h3', {}, t('Seçili klemenslere uygula ({n})', { n: selFns.length })),
      h('p', { class: 'muted' }, t('Boş alan değiştirilmez; "-" yazılırsa öznitelik silinir. Köprü: aynı dizide aynı değer = köprülü.')),
      h('div', { class: 'row', style: 'gap:6px;align-items:center;flex-wrap:wrap' }, 'DT', dt, t('Seviye'), level, t('Köprü'), bridge, t('Tür'), kind, plug, t('Pin sayısı'), pins,
        h('button', { class: 'btn', type: 'button', disabled: !selFns.length, onclick: () => {
          resolve({ act: 'attr', patch: { dt: opt(dt.value), level: opt(level.value), bridge: opt(bridge.value), kind: kind.value === '-' ? undefined : kind.value, plug: plug.value === '-' ? undefined : plug.value, pinCount: opt(pins.value) } }); close();
        } }, t('Uygula'))),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  });
  if (!res) return;
  if (res.act === 'num') {
    const plan = planTerminalNumbers(strips[res.strip], { start: res.start, mode: res.mode });
    if (!plan.length) { H.toast(t('KLEMENS: değişiklik yok')); return; }
    commitAcross(H.doc, pinChanges(plan), t('KLEMENS: {strip} numaralama', { strip: strips[res.strip].key || t('dizi') }), { journal: { cmd: 'KLEMENS' } });
    done(H); H.toast(tn('KLEMENS: {n} klemens numaralandı', plan.length));
  } else if (res.act === 'attr') {
    const per = terminalAttrChanges(selFns, res.patch);
    if (!per.size) { H.toast(t('KLEMENS: değişiklik yok')); return; }
    commitAcross(H.doc, per, tn('KLEMENS: {n} klemens', selFns.length), { journal: { cmd: 'KLEMENS' } });
    done(H); H.toast(tn('KLEMENS: {n} klemens güncellendi', selFns.length));
  }
}

// ---------------------------------------------------------------- KABLO

async function cableDialog() {
  const H = getHost(), { h } = H;
  const M = model();
  const ws = selectedWires(M.sn, H);
  const rows = schemRows(M).cables;
  const res = await sized(H, '720px', (f, resolve, close) => {
    const td = (tt) => h('td', { style: 'padding:1px 6px' }, tt == null ? '' : String(tt));
    const table = h('table', { style: 'width:100%;border-collapse:collapse;font-size:12px' },
      h('tr', {}, ...[t('Kablo'), t('Tip'), tc('tel ucu', 'Kaynak'), tc('tel ucu', 'Hedef'), t('Damar'), t('Uzunluk'), t('Adres')].map((x) => h('th', { style: 'text-align:left;padding:1px 6px' }, x))),
      ...rows.map((r) => h('tr', {}, td(r.dt), td(r.type), td(r.from), td(r.to), td(r.cores), td(r.length ?? ''), td(r.address))));
    const target = h('select', {}, h('option', { value: 'new' }, t('Yeni kablo')), ...M.cables.map((c, i) => h('option', { value: String(i) }, `${c.full || c.dt || c.key} — ${c.type || '?'}`)));
    const dt = h('input', { placeholder: '-W1', style: 'width:90px' });
    const type = h('input', { placeholder: 'H05VV-F 5G1,5', style: 'width:160px' });
    const part = h('input', { placeholder: t('katalog kimliği'), style: 'width:140px' });
    const len = h('input', { placeholder: 'm', style: 'width:60px' });
    const cores = h('input', { placeholder: t('(tipten)'), style: 'width:150px' });
    const shield = h('input', { type: 'checkbox' });
    const preview = h('div', { class: 'muted' });
    const upd = () => {
      const isNew = target.value === 'new';
      for (const x of [dt, type, part, len, cores, shield]) x.disabled = !isNew;
      if (!isNew) { const c = M.cables[+target.value]; preview.textContent = t('Damarlar: {cores}', { cores: c.cores.map((x) => x.id).join(' ') || t('(yok)') }); }
      else { const c = collectCablesFromEntity(cableDefEntity(0, 0, { dt: dt.value || '-W?', type: type.value, partId: part.value, cores: cores.value, shield: shield.checked }, 1, setAttr), H.doc); preview.textContent = t('Damarlar: {cores}', { cores: c.cores.map((x) => x.id).join(' ') || t('(belirlenemedi)') }) + (c.spec ? ` · ${coresText(c.spec)}` : ''); }
    };
    for (const x of [target, dt, type, part, cores, shield]) { x.oninput = upd; x.onchange = upd; }
    upd();
    f.append(h('h2', {}, t('Kablolar (KABLO)')),
      h('div', { style: 'max-height:30vh;overflow:auto' }, rows.length ? table : h('p', { class: 'muted' }, t('Kablo tanımı yok.'))),
      h('h3', {}, tn('Seçili teller → kablo ({n} tel)', ws.length)),
      h('div', { class: 'row', style: 'gap:6px;align-items:center;flex-wrap:wrap' }, t('Kablo'), target, 'DT', dt, t('Tip'), type, t('Katalog'), part, t('Uzunluk'), len,
        t('Damarlar'), cores, h('label', { class: 'row', style: 'gap:4px' }, shield, t('ekranlı'))),
      preview,
      h('p', { class: 'muted' }, t('Damarlar her sinyale bir damar olarak otomatik atanır: PE → yeşil-sarı, N → mavi, L1/L2/L3 → sıradaki faz damarları, ötekiler → sıradaki boş damar.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', disabled: !ws.some((w) => w.data?.cable), onclick: () => { resolve({ act: 'remove' }); close(); } }, t('Atamayı kaldır')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn primary', type: 'button', disabled: !ws.length, onclick: () => {
          if (target.value === 'new') { try { lengthInput(len.value); } catch (err) { H.toast(err.message, true); len.focus?.(); return; } }
          resolve(target.value === 'new' ? { act: 'assign', spec: { dt: dt.value.trim(), type: type.value.trim(), partId: part.value.trim(), length: len.value.trim(), cores: cores.value.trim(), shield: shield.checked } } : { act: 'assign', cable: M.cables[+target.value] });
          close();
        } }, t('Ata'))));
  });
  if (!res) return;
  if (res.act === 'remove') { H.toast(t('KABLO: {v} telin ataması kaldırıldı', { v: unassignCable() })); return; }
  const r = assignCable(res);
  H.toast(t('KABLO: {assigned} tel → {full}{v}', { assigned: r.assigned, full: r.cable.full || r.cable.dt || res.spec?.dt, v: r.overflow ? t(' · {overflow} bağlantıya damar kalmadı', { overflow: r.overflow }) : '' }), !!r.overflow);
}

// ---------------------------------------------------------------- TELNUM

async function wireNumDialog() {
  const H = getHost(), { h } = H, md = modelDoc();
  const st = settingsOf(md);
  const o = normalizeOptions(st.wn || {});
  const sn = buildSchemNet(md);
  const nSel = selectedWires(sn, H).length;
  const res = await sized(H, '560px', (f, resolve, close) => {
    const scheme = h('select', {}, ...Object.entries(SCHEMES).map(([k, v]) => h('option', { value: k, selected: k === o.scheme }, v.label)));
    const fmt = h('input', { value: o.format, placeholder: SCHEMES[o.scheme].format, style: 'width:140px' });
    const unnamed = h('input', { value: o.unnamed, placeholder: '{N}', style: 'width:100px' });
    const start = h('input', { type: 'number', min: '0', value: String(o.start), style: 'width:70px' });
    const keep = h('input', { type: 'checkbox', checked: o.keep });
    const place = h('select', {}, h('option', { value: 'wire', selected: o.place === 'wire' }, t('Her tele etiket')), h('option', { value: 'signal', selected: o.place === 'signal' }, t('Sinyal başına bir etiket')), h('option', { value: 'none', selected: o.place === 'none' }, t('Etiket yok (yalnız veri)')));
    const height = h('input', { type: 'number', min: '0', step: 'any', value: o.height ? String(o.height) : '', placeholder: t('otomatik'), style: 'width:80px' });
    const onlySel = h('input', { type: 'checkbox', disabled: !nSel });
    const preview = h('div', { class: 'muted', style: 'max-height:24vh;overflow:auto' });
    const read = () => ({ scheme: scheme.value, format: fmt.value.trim(), unnamed: unnamed.value.trim(), start: +start.value, keep: keep.checked, place: place.value, height: +height.value || 0 });
    const upd = () => {
      fmt.placeholder = SCHEMES[scheme.value].format;
      if (sayi(start.value) == null) { preview.replaceChildren(h('div', { style: 'color:var(--warn,#c80)' }, t('Başlangıç numarasını girin (0 yazılabilir)'))); return; }
      const only = onlySel.checked ? selectedSignals(sn, H) : null, plan = planWireNumbers(sn, { ...read(), only });
      const list = [...plan.numbers].filter(([s]) => s.wires.length && (!only || only.has(s))).slice(0, 60);
      preview.replaceChildren(...(plan.warnings || []).map((tt) => h('div', { style: 'color:var(--warn,#c80)' }, t('Uyarı: {msg}', { msg: tt }))),
        ...list.map(([s, no]) => h('div', {}, `${no || '—'} · ${s.name || t('adsız')} · ${[...new Set(s.pins.map((p) => p.ref))].slice(0, 4).join(', ')}`)));
    };
    for (const x of [scheme, fmt, unnamed, start, keep, onlySel]) { x.oninput = upd; x.onchange = upd; }
    upd();
    f.append(h('h2', {}, t('Tel numaralama (TELNUM)')),
      h('p', { class: 'muted' }, t('{n} sinyal · {n2} tel. Belirteçler: {N} sayaç, {n} alt sayaç, {POT} potansiyel, {S} sayfa, {C} sütun, {R} satır.', { n: sn.signals.filter((s) => s.wires.length).length, n2: sn.wires.length })),
      h('div', { class: 'prop-grid' }, h('label', {}, tc('numaralama', 'Şema')), scheme, h('label', {}, t('Biçim')), fmt, h('label', {}, t('Adsız biçimi')), unnamed, h('label', {}, t('Başlangıç')), start,
        h('label', {}, t('Etiket')), place, h('label', {}, t('Yazı yüksekliği')), height),
      h('label', { class: 'row', style: 'gap:6px' }, keep, t('Mevcut numaraları koru (yalnız yenilere numara ver)')),
      h('label', { class: 'row', style: 'gap:6px' }, onlySel, t('Yalnız seçili teller ({nSel})', { nSel })),
      preview,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { if (sayi(start.value) == null) { H.toast(t('Başlangıç numarasını girin (0 yazılabilir)'), true); return; } resolve({ ...read(), selection: onlySel.checked }); close(); } }, t('Numarala'))));
  });
  if (!res) return;
  const r = runWireNumbering(res);
  H.toast(t('TELNUM: {signals} sinyal, {wires} tel güncellendi · etiket +{labelsAdded} / −{labelsRemoved} / ~{labelsChanged}{v}', { signals: r.signals, wires: r.wires, labelsAdded: r.labelsAdded, labelsRemoved: r.labelsRemoved, labelsChanged: r.labelsChanged, v: r.kept ? t(' · {n} korundu', { n: r.kept }) : '' }));
}

// ---------------------------------------------------------------- TELOZELLIK

async function wirePropDialog() {
  const H = getHost(), { h } = H;
  const sn = buildSchemNet(modelDoc());
  const ws = selectedWires(sn, H);
  if (!ws.length) {
    const match = layerMatcher(settingsOf(modelDoc()).wireLayers);
    const any = [...(H.editor.sel || [])].some((id) => H.doc.items.get(id)?.e && ['LINE', 'LWPOLYLINE', 'POLYLINE2D', 'POLYLINE'].includes(H.doc.items.get(id).e.type) && !isWire(H.doc.items.get(id).e, match));
    H.toast(any ? t('TELOZELLIK: seçili çizgiler tel katmanında değil (POTANSIYEL → tel katmanları)') : t('TELOZELLIK: tel seçin'), true);
    return;
  }
  const res = await sized(H, '420px', (f, resolve, close) => {
    const color = h('select', {}, h('option', { value: '-' }, t('(dokunma)')), h('option', { value: '' }, t('(sil)')), ...Object.entries(COLORS).map(([k, v]) => h('option', { value: k }, `${k} — ${v}`)));
    const cs = h('input', { placeholder: t('mm² (boş: dokunma, 0: sil)'), style: 'width:160px' });
    f.append(h('h2', {}, tn('Tel özellikleri — {n} tel', ws.length)),
      h('div', { class: 'prop-grid' }, h('label', {}, t('Renk')), color, h('label', {}, t('Kesit')), cs),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ color: color.value === '-' ? undefined : color.value, cs: cs.value.trim() === '' ? undefined : cs.value.trim() }); close(); } }, t('Uygula'))));
  });
  if (!res) return;
  const n = setWireProps(res);
  H.toast(n ? tn('TELOZELLIK: {n} tel', n) : t('TELOZELLIK: değişiklik yok'));
}

// testler için
export { GENDER_TR, defaultHeight };
