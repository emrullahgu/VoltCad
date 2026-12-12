// Cihaz seçimi (E12), şema kuralları / ERC (E13) ve revizyon yönetimi (E14) — arayüz ve kayıtlar.
// Saf mantık: src/devselect.js (+ src/catalog.js functionQuery), src/schemrules.js (ERC_PACK, ercMatrix), src/revisions.js,
// src/titleblock.js (revizyon satırları). Belge: docs/features/eplanrules.md
//
// Komutlar:
//   DEVSELECT, CIHAZSEC, CİHAZSEÇ, PARTSELECT   işlev gereksinimine göre katalog seçimi (seçili şema işlevi / pano devresi ya da elle)
//   -DEVSELECT, -CIHAZSEC                       komut satırı: "3p 16a 6ka" → en uygun 10 kayıt
//   SEMADENETIM (SCHEMCHECK → yalnız "schemnet") şema denetimi penceresi: şema bağlantı + ERC bulguları, ERC matrisi, uç tipleri
//   ERCMATRIS, ERCMATRIX, UCTIPI               ERC matrisi düzenleyicisi (aynı pencere, matris sekmesi)
//   REVISION, REVIZYON, REVİZYON               revizyon tamamla: sürüm farkı → değişiklik listesi, revizyon bulutu, antet satırı
//   REVREPORT, REVRAPOR                         revizyon raporu (değişiklik listesi PDF)
// Kalıcılık: .vcad docExt "erc" (matris değişiklikleri), "revisions" (revizyon kayıtları); bulut / satır nesnelerinin
// revizyon kimliği DXF'te VOLTCAD XDATA "revid". Antet satırları INSERT + ATTRIB (DWG/DXF ile taşınır; değerleri FIELD).
// Rapor kaynağı: revizyon_degisiklik (RAPORLAR şablonlarında değişiklik listesi).
import {
  registerCommand, registerAction, registerMenuItem, registerNativeHook, registerLoadHook, registerXdataField, registerReportSource, registerInit,
  registerTool, extData, getHost, getSysvar, registry,
} from '../ext-api.js';
import { registerPack } from '../rules.js';
import {
  ERC_PACK, ERC_TYPES, ERC_TYPE_LABEL, ERC_LEVELS, ERC_LEVEL_TR, ERC_CODES, ercMatrix, ercCell, ercPairKey, normalizeErcOverrides, ercOverridesDiffer,
  schemModel, pinTypeRows,
} from '../schemrules.js';
import {
  selectDevices, requirementFromDevice, requirementFromCircuit, requirementText, normalizeRequirement, parseRequirementText, failStats, resultText,
  ROLES, ROLE_KEYS, canApplyToCircuit,
} from '../devselect.js';
import { KINDS, recordSummary } from '../catalog.js';
import { projectModel } from '../devices.js';
import {
  makeRevision, planRevision, buildRevisionPdf, revisionCustomProps, reportEntry, revisionChangeRows, nextRevIndex, checkRevIndex,
  normalizeRevState, revStateOf, REV_LAYER, REV_LAYER_COLOR, CHANGE_FIELDS,
  compareForRevision, REV_BLOCKS, dropUnusedRevResources, restoreRevResources,
} from '../revisions.js';
import { docFromNative, panelsOfNative } from '../compare.js';
import { titleBlocksOf } from '../titleblock.js';
import { ensureData, setSheet } from '../projstruct.js';
import { listVersionsFor, loadVersion, saveVersion, defaultVersionName, listVersions } from '../versions.js';
import { idbStore, memoryStore } from '../histstore.js';
import { ensureUid } from '../uid.js';
import { commitAcross } from '../multicommit.js';
import { newId } from '../editor.js';
import { S as CAT, loadGeneric, applyToProject, syncProjectLayer } from './catalog.js';
import { updateFieldsNow } from './fields.js';

const H = () => getHost();
const model = () => H()?.modelDoc || H()?.doc;
const msg = (s, err = false) => { const h = H(); if (h?.app?.message) h.app.message(s, err); else h?.toast?.(s, err); };
const docName = () => H()?.app?.fileName || model()?.name || '';
const baseName = (s) => String(s || 'cizim').replace(/\.(dwg|dxf|vcad)$/i, '').replace(/[<>\\/":;?*|=,`]/g, '_');
function guard(fn, name) {
  return Promise.resolve().then(fn).catch((err) => { console.error(err); msg(`${name}: ${err.message}`, true); return null; });
}
function sized(h0, width, build) {
  const dlg = h0.$?.('#dlg');
  const prev = dlg?.style?.width || '';
  if (dlg) dlg.style.width = width;
  return h0.openDlg(build).finally(() => { if (dlg) dlg.style.width = prev; });
}

// ================================================================ kalıcılık, kurallar, rapor kaynağı (DOM'suz)

try { registerPack(ERC_PACK); } catch (err) { console.warn('ERC kural paketi', err); }

registerNativeHook({
  key: 'erc',
  save: (doc) => (ercOverridesDiffer(doc.vcErc) ? normalizeErcOverrides(doc.vcErc) : undefined),
  load: (doc, data) => { if (data && ercOverridesDiffer(data)) doc.vcErc = normalizeErcOverrides(data); else delete doc.vcErc; },
});
registerNativeHook({
  key: 'revisions',
  save: (doc) => (doc.vcRevisions?.list?.length ? { v: 1, scheme: doc.vcRevisions.scheme || 'num', list: doc.vcRevisions.list } : undefined),
  load: (doc, data) => { if (data) doc.vcRevisions = normalizeRevState(data); else delete doc.vcRevisions; },
});
registerLoadHook((db, doc) => { delete doc.vcErc; delete doc.vcRevisions; });
registerXdataField({
  key: 'revid', label: 'Revizyon kimliği (bulut / antet satırı)',
  get: (e) => (typeof e?._revId === 'string' ? e._revId : ''),
  set: (e, v) => { if (typeof v === 'string' && /^[\w.-]{1,64}$/.test(v)) e._revId = v; },
});
registerReportSource('revizyon_degisiklik', {
  label: 'Revizyon değişiklik listesi',
  fields: CHANGE_FIELDS,
  rows: (ctx) => revisionChangeRows(revStateOf(ctx?.doc || model()).list),
  note: 'REVIZYON ile tamamlanan revizyonların değişiklik listesi (taban sürüme göre KARŞILAŞTIR farkı).',
});

// ================================================================ komutlar

registerCommand(['DEVSELECT', 'CIHAZSEC', 'CİHAZSEÇ', 'CIHAZSEÇ', 'PARTSELECT'], 'eplanDevSelect');
registerCommand(['-DEVSELECT', '-CIHAZSEC', '-CİHAZSEÇ'], 'eplanDevSelectCl');
registerCommand(['ERCMATRIS', 'ERCMATRIX', 'UCTIPI', 'UÇTİPİ'], 'eplanErcMatrix');
registerCommand(['REVISION', 'REVIZYON', 'REVİZYON'], 'eplanRevision');
registerCommand(['REVREPORT', 'REVRAPOR'], 'eplanRevReport');
registerAction('eplanDevSelect', () => guard(devSelectDialog, 'CIHAZSEC'));
registerAction('eplanErcMatrix', () => guard(() => schemRulesDialog('matrix'), 'ERCMATRIS'));
registerAction('eplanSchemRules', () => guard(() => schemRulesDialog('findings'), 'SEMADENETIM'));
registerAction('eplanRevision', () => guard(revisionDialog, 'REVIZYON'));
registerAction('eplanRevReport', () => guard(revReportDialog, 'REVRAPOR'));
// SEMADENETIM: src/ext/schemnet.js da kaydeder (yalnız "schemnet" paketi süzülü MESAJLAR). Eklentiler alfabetik yüklendiği için
// (eplanrules < schemnet) başlatmada bu eklentinin geniş penceresine (schemnet + ERC) bağlanır; SCHEMCHECK eski davranıştadır.
registerInit(() => { registry.commands.SEMADENETIM = 'eplanSchemRules'; registry.commands['ŞEMADENETİM'] = 'eplanSchemRules'; });
registerMenuItem({ label: 'Cihaz seçimi (işlev gereksinimi → katalog) — CIHAZSEC', kbd: 'CIHAZSEC', run: () => H().editor.run('eplanDevSelect') });
registerMenuItem({ label: 'Şema denetimi + ERC matrisi — SEMADENETIM', kbd: 'SEMADENETIM', run: () => H().editor.run('eplanSchemRules') });
registerMenuItem({ label: 'Revizyon tamamla (fark listesi, bulut, antet satırı) — REVIZYON', kbd: 'REVIZYON', run: () => H().editor.run('eplanRevision') });

// ================================================================ CIHAZSEC

async function catalogReady() {
  try { syncProjectLayer(); } catch { /* yok say */ }
  if (CAT.genericReady) await CAT.genericReady.catch(() => {});
  else if (!CAT.store.size('generic')) await loadGeneric().catch(() => {});
}

/** Seçimden gereksinim: seçili INSERT bir şema işlevine aitse cihazı (ana işlev / tüm işlevler) — {req, target, label, reason} */
export function requirementFromSelection(ed = H()?.editor) {
  const d = ed?.doc;
  if (!d || !ed.sel?.size) return { req: null, reason: 'Seçim yok' };
  const md = model();
  const pm = projectModel(md, md?.vcRefdes || null);
  for (const id of ed.sel) {
    const f = pm.fns.find((x) => x.doc === d && x.id === id);
    if (!f) continue;
    const dev = pm.devices.find((x) => x.functions.includes(f));
    if (!dev) return { req: null, reason: `${f.dt || f.block}: cihaza bağlı değil (DT verin)` };
    const r = requirementFromDevice(dev);
    return { ...r, dev, label: dev.full || dev.dt || f.block };
  }
  return { req: null, reason: 'Seçimde şema işlevi yok' };
}

/** Seçim sonucu (testler ve diyalog) */
export function selectFor(req, o = {}) { return selectDevices(CAT.store.entries(), req, o); }

/** Kaydı şema cihazının ana işlevine (yoksa seçili INSERT'lere) atar — tek geri alma adımı */
export function assignToTarget(rec, target, ed = H()?.editor) {
  const ents = [];
  if (target?.doc && target?.id != null) ents.push({ doc: target.doc, id: target.id });
  else for (const id of ed?.sel || []) { const e = ed.doc.items.get(id)?.e; if (e?.type === 'INSERT') ents.push({ doc: ed.doc, id }); }
  if (!ents.length) throw new Error('Atanacak sembol yok (şema işlevi ya da blok seçin)');
  const per = new Map();
  for (const { doc, id } of ents) {
    const e = doc.items.get(id)?.e;
    if (!e || e.catalogId === rec.id) continue;
    if (!per.has(doc)) per.set(doc, []);
    per.get(doc).push({ id, before: structuredClone(e), after: { ...structuredClone(e), catalogId: rec.id } });
  }
  CAT.store.embed(rec.id);
  if (!per.size) return 0;
  commitAcross(H().doc, per, `CIHAZSEC: ${rec.id}`, { journal: { cmd: 'CIHAZSEC' } });
  H().renderer?.request?.();
  return [...per.values()].reduce((n, l) => n + l.length, 0);
}

/** -CIHAZSEC metni → en uygun 10 kayıt (komut satırı iletisi) */
export async function devSelectText(txt) {
  await catalogReady();
  const req = parseRequirementText(txt);
  const r = selectFor(req, { limit: 10 });
  if (!r.results.length) msg(`Uygun kayıt yok (${requirementText(req)})${r.rejected.length ? ` — en sık eleyen: ${failStats(r.rejected).slice(0, 3).map((x) => x.key).join(', ')}` : ''}`, true);
  else msg(`${requirementText(req)} → ${r.results.length} uygun kayıt: ${r.results.map((x, i) => `${i + 1}) ${resultText(x)}`).join(' · ')}`);
  return r;
}
registerTool('eplanDevSelectCl', (ed) => ({
  prompt: '-CIHAZSEC gereksinim (ör. "3p 16a 6ka c", "kontaktör 3p ib=20 24vdc 1no 1nc"):',
  onPoint() { /* nokta beklenmiyor */ },
  onValue(s) {
    const t = String(s ?? '').trim();
    if (!t) return false;
    ed.finishTool();
    devSelectText(t).catch((err) => msg(err.message, true));
    return true;
  },
  finish() { ed.finishTool(); },
}));

async function devSelectDialog() {
  const h0 = H();
  if (!h0) return;
  await catalogReady();
  const { h } = h0;
  const sel = requirementFromSelection(h0.editor);
  const P = h0.project?.() || { list: [] };
  // hedef: seçili cihazın ana işlevi (belge + kimlik); yoksa "Ata" seçili sembollere uygular
  const st = { req: sel.req ? { ...sel.req } : { role: 'protect' }, target: sel.req && sel.target ? { doc: sel.target.doc, id: sel.target.id, label: sel.label } : null, circuit: null, showRejected: false };
  await sized(h0, 'min(980px, 96vw)', (f, resolve, close) => {
    const inputs = {};
    const fld = (k, label, attrs = {}) => { inputs[k] = h('input', { value: st.req[k] ?? '', style: 'width:80px', ...attrs }); return h('label', {}, label, inputs[k]); };
    const roleSel = h('select', { onchange: () => { st.req.role = roleSel.value || undefined; delete st.req.kind; draw(); } },
      h('option', { value: '' }, '(tüm türler)'), ...ROLE_KEYS.map((k) => h('option', { value: k, selected: st.req.role === k }, ROLES[k].label)));
    const ucType = h('select', {}, ...[['', '—'], ['AC', 'AC'], ['DC', 'DC'], ['ACDC', 'AC/DC']].map(([v, t]) => h('option', { value: v, selected: (st.req.UcType || '') === v }, t)));
    const circSel = h('select', { title: 'Pano devresinden gereksinim al (faz → kutup, In, eğri)' },
      h('option', { value: '' }, '(pano devresi seçin)'),
      ...P.list.flatMap((pn, pi) => (pn.circuits || []).map((c, ci) => h('option', { value: `${pi}|${ci}` }, `${pn.name} / ${c.no} ${c.desc || ''}`))));
    const rej = h('input', { type: 'checkbox', checked: st.showRejected, onchange: () => { st.showRejected = rej.checked; draw(); } });
    const out = h('div', { style: 'max-height:52vh;overflow:auto;margin-top:6px' });
    const readForm = () => {
      const o = { role: roleSel.value || undefined, UcType: ucType.value || undefined };
      for (const [k, el] of Object.entries(inputs)) o[k] = el.value;
      if (o.poles && /[,/]/.test(o.poles)) o.poles = o.poles.split(/[,/]/);
      st.req = normalizeRequirement(o);
    };
    const fromCircuit = () => {
      const [pi, ci] = String(circSel.value).split('|').map(Number);
      const pn = P.list[pi], c = pn?.circuits?.[ci];
      if (!c) return;
      const r = requirementFromCircuit(c);
      st.req = { ...r.req };
      st.circuit = { panel: pn.name, index: ci, label: `${pn.name} / ${c.no}` };
      st.target = null;
      roleSel.value = '';
      for (const [k, el] of Object.entries(inputs)) el.value = Array.isArray(st.req[k]) ? st.req[k].join('/') : st.req[k] ?? '';
      draw();
    };
    circSel.onchange = fromCircuit;
    function draw() {
      readForm();
      const r = selectFor(st.req);
      const btn = (label, title, onclick) => h('button', { class: 'btn small', type: 'button', title, onclick }, label);
      const rows = r.results.slice(0, 200).map((x, i) => h('tr', {},
        h('td', { style: 'text-align:right' }, String(i + 1)),
        h('td', { title: x.rec.id }, x.rec.description),
        h('td', {}, KINDS[x.rec.kind] || x.rec.kind),
        h('td', { style: 'text-align:right' }, x.In != null ? `${x.In} A` : '—'),
        h('td', { style: 'text-align:right' }, x.Icap != null ? `${x.Icap} kA` : '—'),
        h('td', { class: 'muted', style: 'white-space:normal' }, [recordSummary(x.rec), ...(x.reasons || [])].filter(Boolean).join(' · ')),
        h('td', { style: 'white-space:nowrap' },
          btn('Ata', st.target ? `${st.target.label} ana işlevine ata` : 'Seçili sembollere ata', () => { try { const n = assignToTarget(x.rec, st.target, h0.editor); msg(`${x.rec.id} atandı (${n} sembol)`); } catch (err) { msg(err.message, true); } }),
          st.circuit && canApplyToCircuit(x.rec) ? btn('Devreye', `${st.circuit.label} devresine uygula`, () => { try { const ch = applyToProject(x.rec.id, { type: 'circuit', panel: st.circuit.panel, index: st.circuit.index, part: 'device' }); msg(`${st.circuit.label}: ${ch.length} alan güncellendi${ch.warnings?.length ? ' — ' + ch.warnings.map((w) => w.msg).join('; ') : ''}`); } catch (err) { msg(err.message, true); } }) : null)));
      const fs = failStats(r.rejected);
      const rejRows = st.showRejected ? r.rejected.map((x) => h('tr', { class: 'muted' }, h('td', {}, '✕'), h('td', {}, x.rec.description), h('td', {}, KINDS[x.rec.kind] || x.rec.kind), h('td', { colspan: 4, style: 'white-space:normal' }, x.fails.map((c) => c.text).join(' · ')))) : [];
      out.replaceChildren(
        h('p', {}, h('b', {}, `${r.results.length} uygun kayıt`), ` — ${requirementText(st.req)}${r.rejected.length ? ` · elenen ${r.rejected.length}${fs.length ? ` (en sık: ${fs.slice(0, 3).map((x) => `${x.key} ${x.n}`).join(', ')})` : ''}` : ''}`),
        h('table', { class: 'grid' }, h('tr', {}, ...['#', 'Kayıt', 'Tür', 'In', 'Kesme', 'Özet / sıralama nedeni', ''].map((t) => h('th', {}, t))), ...rows, ...rejRows));
    }
    f.append(
      h('h2', {}, 'Cihaz seçimi (CIHAZSEC)'),
      h('p', { class: 'muted' }, sel.req ? `Gereksinim seçili şema cihazından alındı: ${sel.label}.` : `${sel.reason}. Gereksinimi elle girin ya da bir pano devresi seçin.`),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' }, h('label', {}, 'Rol', roleSel), circSel),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' },
        fld('In', 'In [A]'), fld('Ib', 'Ib [A]'), fld('Ik_kA', 'Ik [kA]'), fld('poles', 'Kutup', { title: '3 ya da 1/2' }), fld('curve', 'Eğri'), fld('Ue', 'Ue [V]')),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' },
        fld('Uc', 'Bobin Uc [V]'), h('label', {}, 'Uc türü', ucType), fld('NO', 'Yrd. NO'), fld('NC', 'Yrd. NC'), fld('IdN', 'IΔn [mA]'), fld('rcdType', 'KAK tipi'),
        h('button', { class: 'btn', type: 'button', onclick: draw }, 'Süz'), h('label', { class: 'chk' }, rej, 'Elenenleri göster')),
      out,
      h('p', { class: 'note' }, 'Sıralama: istenen akıma en yakın In, gereken en küçük kesme kapasitesi, fazla kutup / kontak az, fiyat, proje > kullanıcı > jenerik. Jenerik kayıtlar tipik değerdir; seçim mühendis onayı gerektirir.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Kapat')));
    for (const el of Object.values(inputs)) el.addEventListener?.('change', draw);
    ucType.onchange = draw;
    draw();
  });
}

// ================================================================ SEMADENETIM / ERC matrisi

/** Matris hücresini değiştirir (tek geri alma adımı; 'default' → varsayılana döner) */
export function setErcCell(a, b, level, doc = model()) {
  const key = ercPairKey(a, b);
  const before = doc.vcErc ? structuredClone(doc.vcErc) : undefined;
  const next = normalizeErcOverrides(doc.vcErc);
  const def = ercMatrix(null).cells.get(key)?.level || 'ok';
  if (level === 'default' || level === def) delete next.matrix[key]; else if (ERC_LEVELS.includes(level)) next.matrix[key] = level; else return false;
  return applyErcOverrides(next, `ERC matrisi: ${key} → ${ERC_LEVEL_TR[level] || 'varsayılan'}`, before, doc);
}
/** Blok uç tipi eşlemesi (BLOK → 'OUT' | {uç: tip}); spec null → kaldır */
export function setErcBlock(block, spec, doc = model()) {
  const before = doc.vcErc ? structuredClone(doc.vcErc) : undefined;
  const next = normalizeErcOverrides(doc.vcErc);
  if (spec == null || spec === '') delete next.blocks[block]; else next.blocks[block] = spec;
  return applyErcOverrides(normalizeErcOverrides(next), `ERC blok uç tipi: ${block}`, before, doc);
}
export function resetErc(doc = model()) {
  const before = doc.vcErc ? structuredClone(doc.vcErc) : undefined;
  return applyErcOverrides({ matrix: {}, blocks: {} }, 'ERC matrisi: varsayılan', before, doc);
}
function applyErcOverrides(next, label, before, doc) {
  const after = ercOverridesDiffer(next) ? normalizeErcOverrides(next) : undefined;
  if (JSON.stringify(before ?? null) === JSON.stringify(after ?? null)) return false;
  const setS = (v) => { if (v) doc.vcErc = structuredClone(v); else delete doc.vcErc; };
  setS(after);
  commitAcross(H()?.doc || doc, new Map(), label, { undo: () => setS(before), redo: () => setS(after), journal: { cmd: 'ERCMATRIS' } });
  rerunRules();
  return true;
}
async function rerunRules() {
  try { const R = await import('./rules.js'); R.schedule?.(50); } catch { /* yok say */ }
}

/** Şema bulgu özeti: kurallar çalıştırılır; {schem, erc} paket başına şiddet sayıları ve ERC bulguları */
export async function schemSummary() {
  const R = await import('./rules.js');
  R.runCheck?.({ quiet: true });
  const all = R.R?.findings || [];
  const cnt = (pack) => { const c = { error: 0, warning: 0, info: 0, unchecked: 0 }; for (const x of all) if (x.pack === pack && x.state === 'open' && c[x.severity] != null) c[x.severity]++; return c; };
  return { schem: cnt('schemnet'), erc: cnt('erc'), ercFindings: all.filter((x) => x.pack === 'erc' && x.state === 'open'), R };
}

async function schemRulesDialog(tab = 'findings') {
  const h0 = H();
  if (!h0 || !model()) return;
  const { h } = h0;
  let cur = tab;
  await sized(h0, 'min(1040px, 97vw)', (f, resolve, close) => {
    const body = h('div', { style: 'max-height:62vh;overflow:auto' });
    const tabs = h('div', { class: 'row', style: 'gap:4px' });
    const tabBtn = (k, label) => h('button', { class: `btn small${cur === k ? ' primary' : ''}`, type: 'button', onclick: () => { cur = k; draw(); } }, label);
    const sevTxt = (c) => `${c.error} hata, ${c.warning} uyarı, ${c.info} bilgi${c.unchecked ? `, ${c.unchecked} denetlenmedi` : ''}`;
    async function drawFindings() {
      const S = await schemSummary();
      const M = await import('./messages.js');
      const open = (pack) => { if (M.F) { M.F.pack = pack; M.F.state = 'open'; } resolve(null); close(); h0.editor.run('messages'); };
      body.replaceChildren(
        h('p', {}, h('b', {}, 'Şema bağlantıları: '), sevTxt(S.schem), ' · ', h('b', {}, 'ERC: '), sevTxt(S.erc)),
        h('div', { class: 'row', style: 'gap:6px' },
          h('button', { class: 'btn small', type: 'button', onclick: () => open('erc') }, 'MESAJLAR — ERC'),
          h('button', { class: 'btn small', type: 'button', onclick: () => open('schemnet') }, 'MESAJLAR — şema bağlantıları'),
          h('button', { class: 'btn small', type: 'button', onclick: () => open('') }, 'MESAJLAR — tümü')),
        S.ercFindings.length ? h('table', { class: 'grid' }, h('tr', {}, h('th', {}, 'Kod'), h('th', {}, 'Şiddet'), h('th', {}, 'İleti')),
          ...S.ercFindings.slice(0, 200).map((x) => h('tr', { style: 'cursor:pointer', title: x.fix || '', onclick: () => { M.goTo?.(x); } }, h('td', {}, x.code), h('td', {}, x.severity), h('td', { style: 'white-space:normal' }, x.message))))
          : h('p', { class: 'muted' }, 'ERC bulgusu yok.'));
    }
    function drawMatrix() {
      const Mx = ercMatrix(model());
      const lvlColor = { ok: '', info: 'background:rgba(80,140,255,.18)', warning: 'background:rgba(255,190,0,.25)', error: 'background:rgba(255,70,60,.28)' };
      const head = h('tr', {}, h('th', {}, ''), ...ERC_TYPES.map((t) => h('th', { title: ERC_TYPE_LABEL[t], style: 'writing-mode:vertical-rl;transform:rotate(180deg);font-size:11px' }, ERC_TYPE_LABEL[t])));
      const rows = ERC_TYPES.map((a, i) => h('tr', {}, h('th', { style: 'text-align:left;font-size:11px' }, ERC_TYPE_LABEL[a]),
        ...ERC_TYPES.map((b, j) => {
          if (j < i) return h('td', { class: 'muted' }, '');
          const c = ercCell(Mx, a, b);
          const s = h('select', { title: `${ERC_TYPE_LABEL[a]} ↔ ${ERC_TYPE_LABEL[b]}${c.code ? ` (${c.code})` : ''}${c.changed ? ' — projeye özel' : ''}`, style: `${lvlColor[c.level]};${c.changed ? 'outline:2px solid #2f9bff' : ''};font-size:11px`, onchange: () => { setErcCell(a, b, s.value); drawMatrix(); } },
            ...ERC_LEVELS.map((lv) => h('option', { value: lv, selected: c.level === lv }, lv === 'ok' ? '·' : ERC_LEVEL_TR[lv][0])));
          return h('td', {}, s);
        })));
      const blocks = Object.entries(Mx.overrides.blocks);
      const bName = h('input', { placeholder: 'Blok adı', style: 'width:160px' });
      const bSpec = h('input', { placeholder: 'OUT ya da 1=OUT 2=PAS', style: 'width:200px' });
      body.replaceChildren(
        h('p', { class: 'muted' }, 'Hücre: aynı hattaki iki uç tipinin sonucu (· uygun, B bilgi, U uyarı, H hata). Mavi çerçeve: projeye özel. Değişiklikler geri alınabilir ve .vcad ile saklanır.'),
        h('table', { class: 'grid' }, head, ...rows),
        h('h3', {}, 'Blok uç tipi eşlemesi'),
        h('p', { class: 'muted' }, 'Bir bloğun tüm eklemeleri için uç tipi (UCTUR özniteliği eklemede önceliklidir).'),
        blocks.length ? h('table', { class: 'grid' }, ...blocks.map(([b, sp]) => h('tr', {}, h('td', {}, b), h('td', {}, typeof sp === 'string' ? sp : Object.entries(sp).map(([p, t]) => `${p}=${t}`).join(' ')), h('td', {}, h('button', { class: 'btn small', type: 'button', onclick: () => { setErcBlock(b, null); drawMatrix(); } }, '✕'))))) : null,
        h('div', { class: 'row', style: 'gap:6px' }, bName, bSpec, h('button', { class: 'btn small', type: 'button', onclick: () => {
          const nm = bName.value.trim();
          if (!nm) return;
          const t = bSpec.value.trim();
          const spec = /[=:]/.test(t) ? Object.fromEntries(t.split(/\s+/).map((x) => x.split(/[=:]/)).filter((p) => p.length === 2)) : t;
          if (!setErcBlock(nm, spec)) msg('Geçersiz uç tipi', true);
          drawMatrix();
        } }, 'Ekle')),
        h('div', { class: 'row', style: 'gap:6px;margin-top:6px' }, h('button', { class: 'btn small', type: 'button', onclick: () => { resetErc(); drawMatrix(); } }, 'Varsayılana dön')));
    }
    function drawPins() {
      let rows = [];
      try { const M = schemModel(model()); rows = pinTypeRows(M.sn, ercMatrix(model())); } catch (err) { body.replaceChildren(h('p', {}, `Şema ağı kurulamadı: ${err.message}`)); return; }
      const byType = new Map();
      for (const r of rows) byType.set(r.type, (byType.get(r.type) || 0) + 1);
      body.replaceChildren(
        h('p', {}, [...byType].map(([t, n]) => `${ERC_TYPE_LABEL[t] || t}: ${n}`).join(' · ') || 'Şema ucu yok'),
        h('table', { class: 'grid' }, h('tr', {}, ...['Uç', 'Sembol', 'Pafta', 'Tip', 'UCTUR'].map((t) => h('th', {}, t))),
          ...rows.filter((r) => r.type !== 'PAS' || r.attr).slice(0, 500).map((r) => h('tr', {}, h('td', {}, r.ref), h('td', {}, r.block || ''), h('td', {}, r.sheet || ''), h('td', {}, r.label), h('td', {}, r.attr)))),
        h('p', { class: 'note' }, 'Yalnız pasif olmayan ya da UCTUR öznitelikli uçlar listelenir. Ucun tipini değiştirmek için sembole UCTUR özniteliği ekleyin (ör. "CIKIS", "A1=GIRIS A2=PASIF").'));
    }
    function draw() {
      tabs.replaceChildren(tabBtn('findings', 'Bulgular'), tabBtn('matrix', 'ERC matrisi'), tabBtn('pins', 'Uç tipleri'));
      if (cur === 'matrix') drawMatrix(); else if (cur === 'pins') drawPins(); else drawFindings().catch((err) => body.replaceChildren(h('p', {}, err.message)));
    }
    f.append(h('h2', {}, 'Şema denetimi (SEMADENETIM)'), tabs, body,
      h('p', { class: 'note' }, `ERC kodları: ${Object.keys(ERC_CODES).join(', ')}.`),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Kapat')));
    draw();
  });
}

// ================================================================ REVIZYON

let storeP = null;
/** Sürüm deposu (SURUM ile aynı: IndexedDB, yoksa bellek) */
export function versionStore() {
  if (storeP) return storeP;
  storeP = (async () => {
    if (typeof globalThis.indexedDB === 'undefined') return memoryStore();
    const s = idbStore();
    try { await s.keys('versions', 'm/'); return s; } catch { return memoryStore(); }
  })();
  return storeP;
}
export function _setVersionStore(s) { storeP = Promise.resolve(s); }
const docKey = () => { const d = model(); return d ? ensureUid(d) : ''; };

/** Antetlerdeki geçerli REV değeri (ilk antet) */
export function currentAntetRev(md = model()) {
  for (const L of md?.layouts || []) {
    const pd = md.paperDoc ? md.paperDoc(L) : L._doc;
    const a = pd && titleBlocksOf(pd).antets[0]?.e;
    const v = a?.attribs?.find((x) => x.tag === 'REV');
    if (v) return String(typeof v.text === 'object' ? v.text?.text : v.text ?? '').trim();
  }
  return '';
}
/** Antetli paftalar */
export function antetSheets(md = model()) {
  return (md?.layouts || []).filter((L) => { const pd = md.paperDoc ? md.paperDoc(L) : L._doc; return pd && titleBlocksOf(pd).antets.length > 0; }).map((L) => L.name);
}

const customProps = () => { const d = extData('fields', { custom: {} }); if (!d.custom || typeof d.custom !== 'object') d.custom = {}; return d.custom; };
const reportState = () => { const st = extData('reports', { selected: [], toc: true, drawings: false, title: '', revisions: [], forms: {} }); if (!Array.isArray(st.revisions)) st.revisions = []; return st; };

/**
 * Revizyonu tamamlar (tek geri alma adımı). form: {rev, date, desc, by, checked, approved, clouds, sheets, base: {id, name, t} | null}
 * native: taban sürümün .vcad anlık görüntüsü (yoksa yalnız antet satırı). Dönüş: {rev (kayıt), res, plan}
 */
export function completeRevision(form, native = null) {
  const h0 = H(), md = model();
  if (!md) throw new Error('Çizim yok');
  const st = revStateOf(md);
  const rev = checkRevIndex(form.rev || nextRevIndex(st.list, currentAntetRev(md), st.scheme));
  if (st.list.some((r) => r.rev === rev)) throw new Error(`Revizyon ${rev} zaten tamamlanmış`);
  let res = null;
  if (native) {
    const other = docFromNative(native, form.base?.name || 'taban');
    res = compareForRevision(md, other, { panelsA: h0.project?.() || null, panelsB: panelsOfNative(native) });
  }
  const r = makeRevision({ ...form, rev, res });
  r.seq = (st.list.reduce((m, x) => Math.max(m, x.seq || 0), 0) || 0) + 1;
  // bu revizyonun yeni oluşturduğu kaynaklar (geri almada kullanılmıyorsa kaldırılır)
  const blocksBefore = new Set(REV_BLOCKS.filter((n) => md.blocks.has(n)));
  const plan = planRevision(md, r, { items: res?.items || [], clouds: form.clouds !== false, sheets: form.sheets || null, newId });
  const created = { layer: plan.clouds && !md.layers.has(plan.layer) ? plan.layer : null, blocks: REV_BLOCKS.filter((n) => !blocksBefore.has(n) && md.blocks.has(n)) };
  r.clouds = plan.clouds;
  r.sheets = [...new Set(plan.rows.map((x) => x.sheet))];
  if (!plan.rows.length && !plan.clouds && !res) throw new Error('Antetli pafta yok ve taban sürüm seçilmedi: revizyon satırı eklenecek yer yok');
  if (plan.clouds && !md.layers.has(plan.layer)) md.addLayer(plan.layer, REV_LAYER_COLOR);
  // nesne dışı durum: kayıt listesi, özel özellikler (alan değerleri), RAPORLAR revizyon listesi, pafta revizyon indeksleri
  const props = revisionCustomProps(r);
  const cp = customProps();
  const propsBefore = Object.fromEntries(Object.keys(props).map((k) => [k, Object.prototype.hasOwnProperty.call(cp, k) ? cp[k] : undefined]));
  const data = ensureData(md);
  const sheetBefore = Object.fromEntries(r.sheets.map((s) => [s, data.sheets?.[s]?.rev ?? '']));
  const apply = () => {
    const s = revStateOf(md);
    if (!s.list.some((x) => x.id === r.id)) s.list.push(r);
    const c = customProps();
    Object.assign(c, props);
    const rs = reportState();
    if (!rs.revisions.some((x) => x.rev === r.rev)) rs.revisions.push(reportEntry(r));
    for (const s2 of r.sheets) setSheet(ensureData(md), s2, { rev: r.rev });
  };
  const revert = () => {
    const s = revStateOf(md);
    s.list = s.list.filter((x) => x.id !== r.id);
    const c = customProps();
    for (const [k, v] of Object.entries(propsBefore)) { if (v === undefined) delete c[k]; else c[k] = v; }
    const rs = reportState();
    rs.revisions = rs.revisions.filter((x) => x.rev !== r.rev);
    for (const [s2, v] of Object.entries(sheetBefore)) setSheet(ensureData(md), s2, { rev: v });
  };
  apply();
  let dropped = null; // geri almada kaldırılan kaynaklar: {layer: katman nesnesi, blocks: [tanım]}
  const dropRes = () => {
    const saved = { layer: created.layer ? structuredClone(md.layers.get(created.layer) || null) : null, blocks: created.blocks.map((n) => structuredClone(md.blocks.get(n))).filter(Boolean) };
    const d = dropUnusedRevResources(md, created);
    dropped = { layer: d.layer ? saved.layer : null, blocks: saved.blocks.filter((b) => d.blocks.includes(b.name)) };
  };
  const restoreRes = () => { if (dropped) restoreRevResources(md, dropped); dropped = null; };
  commitAcross(h0.doc || md, plan.per, `REVIZYON ${r.rev}`, {
    undo: () => { revert(); dropRes(); afterChange(); }, redo: () => { restoreRes(); apply(); afterChange(); }, journal: { cmd: 'REVIZYON' },
  });
  afterChange();
  return { rev: r, res, plan };
}
function afterChange() {
  try { updateFieldsNow('manual'); } catch { /* yok say */ }
  try { H()?.saveProject?.(); } catch { /* yok say */ }
  H()?.renderLayers?.();
  H()?.renderer?.request?.();
}

/** Revizyon raporu PDF'ini kaydeder */
export async function exportRevisionPdf(r, md = model()) {
  const meta = H()?.project?.()?.meta || {};
  const bytes = await buildRevisionPdf(r, { project: meta.project || baseName(docName()), file: docName(), history: revStateOf(md).list });
  await H().saveBlob(`${baseName(docName())}_revizyon_${String(r.rev).replace(/[^\w.-]/g, '_')}.pdf`, bytes, 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
  return bytes;
}

async function revisionDialog() {
  const h0 = H(), md = model();
  if (!h0 || !md) return;
  const { h } = h0;
  const store = await versionStore();
  const versions = await listVersionsFor(store, docKey(), docName()).catch(() => []);
  const st = revStateOf(md);
  const sheets = antetSheets(md);
  const r = await sized(h0, 'min(900px, 96vw)', (f, resolve, close) => {
    const baseSel = h('select', {}, h('option', { value: '' }, '(taban sürüm yok — yalnız antet satırı)'),
      ...versions.map((m, i) => h('option', { value: m.id, selected: i === 0 }, `${m.name} — ${new Date(m.t).toLocaleString('tr-TR')}${m.user ? ' · ' + m.user : ''}`)));
    const revIn = h('input', { value: nextRevIndex(st.list, currentAntetRev(md), st.scheme), style: 'width:70px' });
    const dateIn = h('input', { value: new Date().toLocaleDateString('tr-TR'), style: 'width:100px' });
    const descIn = h('input', { value: '', style: 'width:100%', placeholder: 'Revizyon açıklaması (antet satırına yazılır)' });
    const byIn = h('input', { value: getSysvar('LOGINNAME', '') || '', style: 'width:120px' });
    const chkIn = h('input', { value: '', style: 'width:120px' });
    const apIn = h('input', { value: '', style: 'width:120px' });
    const clouds = h('input', { type: 'checkbox', checked: true });
    const saveVer = h('input', { type: 'checkbox', checked: true });
    const pdf = h('input', { type: 'checkbox', checked: true });
    const sheetBoxes = sheets.map((s) => ({ s, el: h('input', { type: 'checkbox', checked: true }) }));
    const prev = h('div', { style: 'max-height:30vh;overflow:auto' });
    const preview = async () => {
      const m = versions.find((x) => x.id === baseSel.value);
      if (!m) { prev.replaceChildren(h('p', { class: 'muted' }, 'Taban sürüm seçilmedi: değişiklik listesi ve bulut olmaz, yalnız antet satırı eklenir.')); return; }
      prev.replaceChildren(h('p', { class: 'muted' }, 'Karşılaştırılıyor…'));
      try {
        const native = await loadVersion(store, m.id);
        const res = compareForRevision(md, docFromNative(native, m.name), { panelsA: h0.project?.() || null, panelsB: panelsOfNative(native) });
        const rows = makeRevision({ rev: revIn.value || '0', res }).changes;
        prev.replaceChildren(h('p', {}, h('b', {}, `${rows.length} değişiklik`), ` — ${res.stats ? Object.entries(res.stats).filter(([k, v]) => v && ['added', 'deleted', 'modified', 'moved', 'props'].includes(k)).map(([k, v]) => `${k} ${v}`).join(', ') : ''}`),
          h('table', { class: 'grid' }, h('tr', {}, ...['No', 'Değişiklik', 'Nesne', 'Katman', 'Ayrıntı'].map((t) => h('th', {}, t))),
            ...rows.slice(0, 60).map((c) => h('tr', {}, h('td', {}, String(c.n)), h('td', {}, c.kindLabel), h('td', {}, c.object), h('td', {}, c.layer), h('td', { style: 'white-space:normal' }, c.detail)))));
      } catch (err) { prev.replaceChildren(h('p', {}, `Karşılaştırılamadı: ${err.message}`)); }
    };
    baseSel.onchange = preview;
    const ok = () => {
      try { checkRevIndex(revIn.value); } catch (err) { msg(err.message, true); return; }
      resolve({
        baseId: baseSel.value || null, rev: revIn.value.trim(), date: dateIn.value, desc: descIn.value, by: byIn.value, checked: chkIn.value, approved: apIn.value,
        clouds: clouds.checked, sheets: sheetBoxes.filter((x) => x.el.checked).map((x) => x.s), saveVersion: saveVer.checked, pdf: pdf.checked,
      });
      close();
    };
    f.append(h('h2', {}, 'Revizyon tamamla (REVIZYON)'),
      h('p', { class: 'muted' }, `Geçerli çizim, seçilen adlandırılmış sürümle (SURUM) karşılaştırılır; farklar değişiklik listesi olur, değişiklik kümelerine revizyon bulutu (${REV_LAYER} katmanı) ve antetli paftalara revizyon satırı eklenir. Tek geri alma adımıdır.${st.list.length ? ` Önceki revizyonlar: ${st.list.map((x) => x.rev).join(', ')}.` : ''}`),
      h('label', {}, 'Taban sürüm', baseSel),
      versions.length ? null : h('p', { class: 'note' }, 'Bu çizimin kayıtlı sürümü yok: önce SURUM ile bir sürüm kaydedin (ör. "Rev 0 — onaylı").'),
      h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' }, h('label', {}, 'Rev.', revIn), h('label', {}, 'Tarih', dateIn), h('label', {}, 'Hazırlayan', byIn), h('label', {}, 'Kontrol', chkIn), h('label', {}, 'Onay', apIn)),
      h('label', {}, 'Açıklama', descIn),
      h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap' }, h('label', { class: 'chk' }, clouds, 'Revizyon bulutu'), h('label', { class: 'chk' }, saveVer, 'Sonra sürüm kaydet ("Rev …")'), h('label', { class: 'chk' }, pdf, 'Değişiklik listesi PDF')),
      sheets.length ? h('div', {}, h('div', { class: 'muted' }, 'Antet satırı eklenecek paftalar:'), h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' }, ...sheetBoxes.map((x) => h('label', { class: 'chk' }, x.el, x.s)))) : h('p', { class: 'note' }, 'Antetli pafta yok (ANTET ile ekleyin): revizyon satırı eklenmez.'),
      prev,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'), h('button', { class: 'btn primary', type: 'button', onclick: ok }, 'Revizyonu tamamla')));
    preview();
  });
  if (!r) return;
  const meta = r.baseId ? versions.find((m) => m.id === r.baseId) : null;
  const native = meta ? await loadVersion(store, meta.id) : null;
  const out = completeRevision({ ...r, base: meta ? { id: meta.id, name: meta.name, t: meta.t } : null }, native);
  msg(`Revizyon ${out.rev.rev} tamamlandı: ${out.rev.changes.length} değişiklik, ${out.plan.clouds} bulut, ${out.plan.rows.length} antet satırı${out.plan.skipped.length ? ` (antetsiz: ${out.plan.skipped.join(', ')})` : ''} — geri almak için U`);
  if (r.saveVersion) {
    try {
      const nm = `Rev ${out.rev.rev}`;
      const taken = await listVersions(store, docKey()).catch(() => []);
      const name = taken.some((m) => m.name === nm) ? defaultVersionName(taken) : nm;
      const native2 = md.toNative({ panels: h0.project?.() ?? null, app: 'VoltCAD', saved: new Date().toISOString() });
      await saveVersion(store, native2, { name, desc: out.rev.desc, user: out.rev.by, fileName: docName(), docKey: docKey() });
    } catch (err) { console.warn('Revizyon sürümü kaydedilemedi', err); msg(`Sürüm kaydedilemedi: ${err.message}`, true); }
  }
  if (r.pdf) await exportRevisionPdf(out.rev, md).catch((err) => msg(`PDF oluşturulamadı: ${err.message}`, true));
}

async function revReportDialog() {
  const h0 = H(), md = model();
  if (!h0 || !md) return;
  const list = revStateOf(md).list;
  if (!list.length) { msg('Tamamlanmış revizyon yok (REVIZYON)', true); return; }
  const { h } = h0;
  const r = await h0.openDlg((f, resolve, close) => {
    const sel = h('select', {}, ...list.slice().reverse().map((x) => h('option', { value: x.id }, `Rev ${x.rev} — ${x.date} — ${x.desc || ''} (${x.changes.length} değişiklik)`)));
    f.append(h('h2', {}, 'Revizyon raporu (REVRAPOR)'), h('label', {}, 'Revizyon', sel),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(list.find((x) => x.id === sel.value)); close(); } }, 'PDF kaydet')));
  });
  if (r) await exportRevisionPdf(r, md);
}

export { devSelectDialog as _devSelectDialog, schemRulesDialog as _schemRulesDialog, revisionDialog as _revisionDialog };
