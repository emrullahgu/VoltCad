// Ü3.9 Bloklar: BLOCK diyaloğu, INSERT diyaloğu + "Bloklar" paleti, ATTDEF, EATTEDIT, BATTMAN, ATTSYNC, BEDIT (BSAVE /
// BCLOSE), WBLOCK, PURGE diyaloğu ve AUDIT. Saf mantık src/block/*.js (tests/block-core.test.js, tests/block-tools.test.js).
// Belge: docs/features/blocks.md
//
// Komutlar (iç ad → takma adlar):
//   blockdlg   BLOCKDLG, BLOKDLG, BLOKDIYALOG      blok tanımla (baz noktası, nesneler koru/dönüştür/sil, açıklayıcı, birim, parçalanabilir)
//   insertdlg  INSERTDLG, BLOKEKLE, EKLEDLG        blok ekle (önizleme, ölçek/dönme, parçala, yinele, öznitelik değerleri)
//   attdef     ATTDEF, ATT, OZNTANIM               öznitelik tanımı
//   eattedit   EATTEDIT, OZNDUZENLE                eklemenin özniteliklerini düzenle (ATTEDIT: yalnız değerler, textedit.js)
//   battman    BATTMAN, OZNYONETICI                öznitelik yöneticisi (sıra, istem, varsayılan, kip, eşitle)
//   attsync    ATTSYNC, OZNESITLE                  seçili eklemelerin bloklarını (yoksa tümünü) tanımla eşitle
//   bedit      BEDIT, BE, BLOKDUZENLE              blok düzenleyici (yerinde)
//   bsave      BSAVE, BKAYDET                      blok düzenleyicide kaydet
//   bclose     BCLOSE, BKAPAT                      blok düzenleyiciyi kapat
//   wblock     WBLOCK, W, BLOKYAZ                  blok / seçim / tüm çizim → yeni .dxf / .vcad
//   purgedlg   PURGEDLG, ARINDIRDLG                kullanılmayanları önizleyerek temizle
//   audit      AUDIT, DENETLE                      denetim raporu + onarım
//   blockprops BLOCKPROPS, BLOKOZELLIK             blok tanımı özellikleri (açıklama, birim, parçalanabilir…)
// Çekirdek B / BLOCK, I / INSERT, PU / PURGE takma adları editor.js'te kalır (entegrasyon noktası: belge "Entegrasyon").
import { registerCommand, registerAction, registerMenuItem, registerTab, getSysvar, registerExploder, registerPrimFilter, registerTxHook,
  registerLoadHook, registerNativeHook, getHost, registerDocState, registry,
} from '../ext-api.js';
import {
  planBlock, planInsert, commitBlocks, makeAttdef, tagError, belowPoint, attdefList, attributedBlocks, userBlocks, reorderAttdefs, updateAttdef,
  removeAttdef, insertAttribs, editAttribs, suggestName, blockUsage, explodeGuard, withBlockProps, blockDeps, allocId,
  findBlockName, blockContains, syncAllChanges, changeCount, trackTag, insertValuesFor, editNum,
} from '../block/core.js';
import { flagRefs } from '../anno/insert.js'; // açıklayıcı işareti değişen blok
import { planStart, planSave, planDiscard, workingSet, trackChanges, sessionToNative, sessionFromNative, clearMarks } from '../block/bedit.js';
import { wblockNative, wblockDxf, wblockAllDxf, wblockFileName } from '../block/wblock.js';
import { insertFile } from './blockedit.js';
import { purgePreview, purgeApply, PURGE_KINDS } from '../block/purge.js';
import { auditReport, auditFix, auditElsewhere, elsewhereText, ISSUE_LABELS } from '../block/audit.js';
import { blockPreviewSvg, UNIT_NAMES } from '../palettes.js';
import { rebuildBlockRefs } from '../arrays.js';
import { encodeVcad } from '../vcadfile.js';
import { dxfVerOf, dxfVersion, idOfSaveFormat, formatLabel, lossLines } from '../savefmt.js';
import { satSolids, srcDxfVersion } from '../dxf/upgrade.js';
import { erasing, noteErased } from '../oops.js';
import { infAnchor } from '../infline.js'; // XLINE / RAY
import { t, tn, numLocale, parseNum } from '../i18n.js';
import { setPlacer, pushRecentBlock } from './contentsrc.js';
import { insertTool, askedAttdefs } from '../block/inserttool.js';
import { effectiveBlockName } from '../dxf/effname.js';
import { renderBlocksPalette } from './blockspalette.js';

// ---------------- kayıtlar (DOM'suz) ----------------
registerCommand(['BLOCKDLG', 'BLOKDLG', 'BLOKDIYALOG'], 'blockdlg');
registerCommand(['INSERTDLG', 'BLOKEKLE', 'EKLEDLG'], 'insertdlg');
registerCommand(['ATTDEF', 'ATT', 'OZNTANIM'], 'attdef');
registerCommand(['EATTEDIT', 'OZNDUZENLE'], 'eattedit');
registerCommand(['BATTMAN', 'OZNYONETICI'], 'battman');
registerCommand(['ATTSYNC', 'OZNESITLE'], 'attsync');
registerCommand(['BEDIT', 'BE', 'BLOKDUZENLE'], 'bedit');
registerCommand(['BSAVE', 'BKAYDET'], 'bsave');
registerCommand(['BCLOSE', 'BKAPAT'], 'bclose');
registerCommand(['WBLOCK', 'W', 'BLOKYAZ'], 'wblock');
registerCommand(['PURGEDLG', 'ARINDIRDLG'], 'purgedlg');
registerCommand(['AUDIT', 'DENETLE'], 'audit');
registerCommand(['BLOCKPROPS', 'BLOKOZELLIK'], 'blockprops');
registerAction('blockdlg', (ed) => blockDialog(ed));
registerAction('insertdlg', (ed) => insertDialog(ed));
registerAction('attdef', (ed) => attdefDialog(ed));
registerAction('eattedit', (ed) => eattedit(ed));
registerAction('battman', (ed) => battmanDialog(ed));
registerAction('attsync', (ed) => attsync(ed));
registerAction('bedit', (ed) => bedit(ed));
registerAction('bsave', (ed) => bsave(ed));
registerAction('bclose', (ed) => bclose(ed));
registerAction('wblock', (ed) => wblockDialog(ed));
registerAction('purgedlg', (ed) => purgeDialog(ed));
registerAction('audit', (ed) => auditDialog(ed));
registerAction('blockprops', (ed) => blockPropsDialog(ed));
registerMenuItem({ label: t('Blok tanımla (diyalog)…'), kbd: 'BLOCKDLG', run: () => getHost()?.editor.run('blockdlg') });
registerMenuItem({ label: t('Blok ekle (önizlemeli)…'), kbd: 'INSERTDLG', run: () => getHost()?.editor.run('insertdlg') });
registerMenuItem({ label: t('Öznitelik tanımla…'), kbd: 'ATTDEF', run: () => getHost()?.editor.run('attdef') });
registerMenuItem({ label: t('Öznitelik yöneticisi…'), kbd: 'BATTMAN', run: () => getHost()?.editor.run('battman') });
registerMenuItem({ label: t('Blok düzenleyici'), kbd: 'BEDIT', run: () => getHost()?.editor.run('bedit') });
registerMenuItem({ label: t('Bloğu / seçimi dosyaya yaz…'), kbd: 'WBLOCK', run: () => getHost()?.editor.run('wblock') });
registerMenuItem({ label: t('Kullanılmayanları önizleyerek temizle…'), kbd: 'PURGEDLG', run: () => getHost()?.editor.run('purgedlg') });
registerMenuItem({ label: t('Çizimi denetle ve onar…'), kbd: 'AUDIT', run: () => getHost()?.editor.run('audit') });
registerTab({ key: 'blocks', label: t('Bloklar'), render: (el) => renderPalette(el) });
// parçalanamaz blok (BLOCK diyaloğu "Parçalanabilir" kapalı): X / EXPLODE ve INSERT "Parçala" reddeder
registerExploder('INSERT', (doc, e) => explodeGuard(doc, e));
// BEDIT oturumunda düzenlenen bloğun eklemeleri gizlenir (çizim verisi değişmez)
registerPrimFilter((e, prims, doc) => (e?.type === 'INSERT' && doc === S.bedit?.doc && e.name === S.bedit.name && alive(S.bedit) ? [] : undefined));
// BEDIT çalışma kümesi: her yerel adımda üyelik izlenir (uzak eş adımlarında bu kanca çalışmaz)
registerTxHook({ before: (doc, changes) => { if (S.bedit?.doc === doc && alive(S.bedit)) trackChanges(doc, S.bedit, changes); } });
// DXF / DWG'de oturum bilgisi yoktur: açıkken yapılan kayda tanım BSAVE edilmiş hâliyle, çizim çalışma kopyaları olmadan yazılır.
// Bellekteki çizim ve oturum değişmez (yazıcı eşzamanlıdır; görünüm yazım bitince geri alınır).
registry.writeView = (doc, run) => {
  const s = S.bedit, p = s && s.model === doc && alive(s) ? planSave(s.doc, s) : null;
  if (!p || p.error) return run();
  const d = s.doc, { items, order } = d, gone = new Set(p.changes.filter((c) => !c.after).map((c) => c.id));
  d.items = new Map([...items].filter(([id]) => !gone.has(id))); d.order = order.filter((id) => !gone.has(id));
  if (p.edited) doc.blocks.set(s.name, p.def);
  try { return run(); } finally { d.items = items; d.order = order; doc.blocks.set(s.name, p.before); }
};
// Başka çizim açılınca oturum biter (uygulamada tek CadDocument vardır, dosya onun içine yüklenir). Açık oturumla
// kaydedilmiş ya da kurtarılmış .vcad'de oturum kaldığı yerden sürer.
registerLoadHook((db, doc) => { endSession(doc); });
registerNativeHook({
  key: 'bedit',
  save: (doc) => { const s = S.bedit; if (!s || s.model !== doc || !alive(s)) return undefined; const L = s.doc === doc ? null : (doc.layouts || []).find((x) => x._doc === s.doc); return { ...sessionToNative(s), ...(L ? { space: L.name } : {}) }; },
  load: (doc, data) => { endSession(doc); if (doc === getHost()?.modelDoc) resumeSession(doc, data); },
});

// ---------------- durum ----------------
const RECENT_KEY = 'voltcad.blocks.recent'; // S'den önce: loadRecent modül yüklenirken çalışır
const S = { bedit: null, lastIns: null, lastAttdef: null, recent: loadRecent(), palEl: null };
function loadRecent() { try { const v = JSON.parse(globalThis.localStorage?.getItem(RECENT_KEY) || '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 10) : []; } catch { return []; } }
function pushRecent(name) { pushRecentBlock(name); S.recent = [name, ...S.recent.filter((n) => n !== name)].slice(0, 10); try { globalThis.localStorage?.setItem(RECENT_KEY, JSON.stringify(S.recent)); } catch { /* yok say */ } }

// ---------------- BEDIT oturumunun geçerliliği ----------------
/** Oturum, başladığı yüklemeye mi ait: load / loadNative geri alma yığınını yeniler (kanca çalışmasa da ikinci güvence) */
const alive = (s) => !!s && s.model.undoStack === s.stack;
/** Geçerli oturum ya da null (bayat oturum düşürülür) */
function session() { if (S.bedit && !alive(S.bedit)) S.bedit = null; return S.bedit; }
/** doc'a yeni dosya yükleniyor: ona ait oturum ve önceki çizimden anımsananlar bırakılır */
function endSession(doc) {
  if (S.bedit && (S.bedit.model === doc || S.bedit.doc === doc)) S.bedit = null;
  if (doc === getHost()?.modelDoc) { S.lastIns = null; S.lastAttdef = null; }
}
function resumeSession(doc, data) {
  const L = data?.space ? (doc.layouts || []).find((x) => x.name === data.space) : null;
  const d = L ? doc.paperDoc(L) : data?.space ? null : doc;
  const s = d ? sessionFromNative(d, data) : null;
  clearMarks(doc, s?.key);
  if (!s) return;
  S.bedit = { ...s, doc: d, model: doc, stack: doc.undoStack };
  rebuildBlockRefs(d, [s.name]);
  setTimeout(() => { if (!session()) return; if (S.palEl) renderPalette(S.palEl); getHost()?.toast?.(t('Dosya blok düzenleyici açıkken kaydedilmiş: "{name}" düzenlemesi sürüyor — BSAVE ya da BCLOSE ile bitirin', { name: s.name })); }, 0);
}

// Ü5.9: açık blok düzenleme oturumu sekmesiyle birlikte saklanır
registerDocState({
  key: 'blocks',
  save: () => ({ bedit: session(), lastIns: S.lastIns, lastAttdef: S.lastAttdef }),
  restore: (doc, st) => { S.bedit = st?.bedit || null; S.lastIns = st?.lastIns || null; S.lastAttdef = st?.lastAttdef || null; },
});

// ---------------- yardımcılar ----------------
/** Model belgesi (pafta sekmesindeyken de): blok / katman tabloları ortaktır, kullanım model + paftalarda aranır */
export const modelOf = (ed) => { const m = getHost()?.modelDoc; return m && m.blocks === ed.doc.blocks ? m : ed.doc; };
const msg = (s, err = false) => { const H = getHost(); if (H?.app?.message) H.app.message(s, err); else H?.toast?.(s, err); };
const fmt = (v, d = 4) => (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d });
const num = (s, def = 0) => { const v = parseNum(String(s ?? '')); return Number.isFinite(v) ? v : def; };
const D2R = Math.PI / 180;
/**
 * Pencere sayı alanı: boş ya da geçersiz metin sayı sayılmaz (silinirken kalan "2" de alınmaz). Değer açılıştaki hâline döner,
 * alanın adı bad'e girer ve numsOk pencerenin onaylanmasını engeller.
 */
function numField(bad, label, v0, set, { ok = () => true, ...attrs } = {}) {
  return getHost().h('input', { type: 'text', value: editNum(v0), ...attrs, oninput: (e) => { const v = parseNum(String(e.target.value ?? '')); if (Number.isFinite(v) && ok(v)) { bad.delete(label); set(v); } else { bad.add(label); set(v0); } } });
}
const nonZero = (v) => v !== 0, above0 = (v) => v > 0;
function numsOk(bad, skip = () => false) {
  const l = [...bad].filter((x) => !skip(x));
  if (l.length) (getHost().toast || msg)(t('Eksik ya da geçersiz değer: {alanlar}', { alanlar: l.join(', ') }), true);
  return !l.length;
}
/** Seçili eklemenin bloğu (dinamik örnekte, *U…, kaynak blok); names'te yoksa null */
const selBlock = (ed, names) => { const e = ed.doc.items.get([...ed.sel][0])?.e, n = e?.type === 'INSERT' ? effectiveBlockName(ed.doc, e.name) : null; return names.includes(n) ? n : null; };
export function refresh(ed) {
  const H = getHost();
  for (const id of [...ed.sel]) if (!ed.doc.items.has(id)) ed.sel.delete(id);
  ed.selectionChanged?.(); H.renderer?.request?.(); H.renderLayers?.();
  if (S.palEl && !S.palEl.closest?.('.hidden')) renderPalette(S.palEl);
}
const onRestore = (ed) => () => setTimeout(() => refresh(ed), 0);
function payload(doc, name) {
  const b = doc.blocks.get(name);
  return { name, entities: b?.entities || [], deps: [...blockDeps(doc.blocks, [name])].filter((n) => n !== name).map((n) => doc.blocks.get(n)) };
}
function previewEl(doc, name, size = 96) {
  const H = getHost();
  const box = H.h('div', { class: 'vc-blk-prev', style: `width:${size}px;height:${size}px;color:inherit` });
  try { box.innerHTML = blockPreviewSvg(payload(doc, name), size); } catch { /* çizilemeyen blok */ } // SVG metinleri kaçışlı (palettes.js)
  return box;
}
const askPoint = (ed, prompt, base = null) => ed.ask('point', prompt, base).catch(() => null);
const askSel = (ed, prompt) => ed.askSelection(prompt);
function withDlg(cls, fn) {
  const H = getHost();
  const dlg = H.$?.('#dlg');
  if (cls) dlg?.classList.add(cls);
  return Promise.resolve(H.openDlg(fn)).finally(() => { if (cls) dlg?.classList.remove(cls); });
}
const row = (label, ...kids) => getHost().h('label', { class: 'row', style: 'gap:6px;align-items:center;margin:3px 0' }, getHost().h('span', { style: 'min-width:9em' }, label), ...kids);
const unitOptions = (h, cur) => Object.entries(UNIT_NAMES).filter(([k]) => +k <= 17 || +k === +cur).map(([k, v]) => h('option', { value: k, selected: +k === +cur }, `${v}`));
function pickInsert(ed, prompt, filter = () => true) {
  const ids = [...ed.sel].filter((id) => { const e = ed.doc.items.get(id)?.e; return e?.type === 'INSERT' && filter(e); });
  if (ids.length === 1) return Promise.resolve(ids[0]);
  return new Promise((resolve) => {
    ed.tool = {
      name: 'blockpick', picking: true, prompt,
      onPoint(p) {
        const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => it.e?.type === 'INSERT' && filter(it.e));
        if (id == null) { msg(t('Bu noktada uygun blok eklemesi yok')); return; }
        ed.finishTool(); resolve(id);
      },
      finish() { ed.finishTool(); resolve(null); },
      cancel() { resolve(null); },
    };
    ed.app.prompt(prompt); ed.app.onTool?.('blockpick'); ed.r.request();
  });
}

// ---------------- BLOCK diyaloğu ----------------
async function blockDialog(ed, st0 = null) {
  const H = getHost(), { h } = H, doc = ed.doc;
  const st = st0 || { name: suggestName(doc), base: null, ids: [...ed.sel], objects: 'convert', annotative: false, units: doc.units ?? 4, explodable: true, scaleUniform: false, description: '' };
  if (!st.base && st.ids.length) {
    // varsayılan baz noktası: seçimin sınır kutusunun sol alt köşesi
    let b = null;
    for (const id of st.ids) { const x = doc.items.get(id)?.bbox; if (x) b = b ? [Math.min(b[0], x[0]), Math.min(b[1], x[1])] : [x[0], x[1]]; }
    st.base = b || infAnchor(st.ids.map((id) => doc.items.get(id))) || [0, 0];
  }
  st.base = st.base || [0, 0];
  const bad = new Set(), bu = ed.toU?.(st.base) || [...st.base]; // alanlar UCS koordinatıdır (-BLOCK gibi); st.base dünya
  const baseIn = (i) => numField(bad, `${t('Baz noktası')} ${'XY'[i]}`, bu[i], (v) => { bu[i] = v; st.base = ed.toW?.(bu) || [...bu]; }, { style: 'width:8em' });
  const r = await withDlg(null, (f, resolve, close) => {
    const inp = (key, type = 'text', attrs = {}) => h('input', { type, value: String(st[key] ?? ''), ...attrs, oninput: (e) => { st[key] = type === 'checkbox' ? e.target.checked : e.target.value; } });
    const chk = (key, label, title = '') => h('label', { class: 'chk', title }, h('input', { type: 'checkbox', checked: !!st[key], onchange: (e) => { st[key] = e.target.checked; } }), ' ', label);
    const radio = (val, label) => h('label', { class: 'chk' }, h('input', { type: 'radio', name: 'vcobj', checked: st.objects === val, onchange: () => { st.objects = val; } }), ' ', label);
    const nameIn = h('input', { type: 'text', value: st.name, autofocus: true, list: 'vc-blk-names', oninput: (e) => { st.name = e.target.value; } });
    f.append(
      h('h2', {}, t('Blok tanımla (BLOCK)')),
      row(t('Ad'), nameIn, h('datalist', { id: 'vc-blk-names' }, ...userBlocks(doc).map((n) => h('option', { value: n })))),
      h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:4px 18px' },
        h('fieldset', {}, h('legend', {}, t('Baz noktası')),
          row('X', baseIn(0)),
          row('Y', baseIn(1)),
          h('button', { class: 'btn small', type: 'button', onclick: () => { resolve({ pick: 'base' }); close(); } }, t('Noktayı seç ⌖'))),
        h('fieldset', {}, h('legend', {}, t('Nesneler')),
          h('p', { class: 'muted', style: 'margin:2px 0' }, tn('{n} nesne seçili', st.ids.length)),
          h('button', { class: 'btn small', type: 'button', onclick: () => { resolve({ pick: 'objects' }); close(); } }, t('Nesne seç ⬚')),
          radio('retain', t('Koru (çizimde olduğu gibi kalsın)')), radio('convert', t('Bloğa dönüştür')), radio('delete', t('Sil'))),
        h('fieldset', {}, h('legend', {}, t('Davranış')),
          chk('annotative', t('Açıklayıcı (annotative)'), t('Ölçeğe göre boyutlanan blok işareti (AutoCAD uyumu)')),
          chk('scaleUniform', t('Eşit ölçekle'), t('Eklemede X, Y ve Z ölçeği eşit olur')),
          chk('explodable', t('Parçalanmaya izin ver'), t('Kapalıysa X / EXPLODE bu bloğun eklemelerini parçalamaz'))),
        h('fieldset', {}, h('legend', {}, t('Ayarlar')),
          row(t('Blok birimi'), h('select', { onchange: (e) => { st.units = +e.target.value; } }, ...unitOptions(h, st.units))),
          row(t('Açıklama'), inp('description', 'text', { style: 'width:16em' })))),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { if (!numsOk(bad)) return; resolve({ ok: true }); close(); } }, t('Tamam'))));
  });
  if (!r) return;
  if (r.pick === 'base') { const p = await askPoint(ed, t('BLOK — baz noktasını belirtin')); if (p) st.base = [p[0], p[1]]; blockDialog(ed, st); return; }
  if (r.pick === 'objects') { const ids = await askSel(ed, t('BLOK — nesneleri seçin, Enter ile bitirin')); if (ids) st.ids = ids; blockDialog(ed, st); return; }
  let redefine = false;
  const old = findBlockName(doc, st.name); // büyük/küçük harf duyarsız: "kapi" var olan "KAPI"yı yeniden tanımlar
  if (old != null) {
    if (beditName() === old) { msg(t('Blok düzenleyici açık: önce BSAVE ya da BCLOSE yapın'), true); return; } // BSAVE yeni tanımı ezerdi
    const dyn = doc.blocks.get(old)._vis?.states?.length ? ' ' + t('Blok dinamik: görünürlük durumları kaldırılır.') : '';
    if (!(await H.confirm(t('Blok yeniden tanımlansın mı?'), t('"{name}" bloğu zaten var. Yeniden tanımlanırsa bütün eklemeleri güncellenir.', { name: old }) + dyn, t('Yeniden tanımla')))) { blockDialog(ed, st); return; }
    redefine = true;
  }
  const p = planBlock(doc, { ...st, redefine, props: ed.newEntityProps(), newId: () => allocId(doc) });
  if (p.error) { msg(p.error, true); blockDialog(ed, st); return; }
  st.name = p.name;
  const fl = redefine && !doc.isPaper ? flagRefs(doc, st.name, p.before?.annotative, p.def.annotative) : { linked: new Map(), blocks: [] }; // açıklayıcı işareti değişti: eklemeler boyutunu korur
  erasing(doc, st.ids || [], () => commitBlocks(doc, t('Blok tanımla: {name}', { name: st.name }), [{ name: st.name, before: p.before, after: p.def }, ...fl.blocks], [...p.changes, ...(fl.linked.get(doc) || [])], { onRestore: onRestore(ed), model: modelOf(ed), linked: fl.linked })); // OOPS
  ed.sel.clear(); if (p.insId != null) ed.sel.add(p.insId);
  refresh(ed);
  pushRecent(st.name);
  msg(t('"{name}" bloğu {how} ({n} nesne)', { name: st.name, how: redefine ? t('yeniden tanımlandı') : t('oluşturuldu'), n: p.def.entities.length }));
}

// ---------------- INSERT diyaloğu ----------------
function defaultIns(doc, forced = null) {
  const names = userBlocks(doc);
  const last = S.lastIns;
  const name = forced && doc.blocks.has(forced) ? forced : last?.name && doc.blocks.has(last.name) ? last.name : S.recent.find((n) => doc.blocks.has(n)) || names[0] || '';
  return { pickPoint: true, x: 0, y: 0, sx: 1, sy: 1, sz: 1, uniform: true, rotDeg: 0, explode: false, repeat: false, unitScale: true, values: {}, ...(last || {}), name, values: insertValuesFor(last, name) };
}
async function insertDialog(ed, preset = null) {
  const H = getHost(), { h } = H, doc = ed.doc;
  const names = userBlocks(doc);
  if (!names.length) {
    msg(t('Çizimde blok tanımı yok — önce BLOCKDLG ile blok tanımlayın'), true);
    if (await withDlg(null, (f, resolve, close) => f.append(h('h2', {}, t('Blok ekle (INSERT)')), h('p', {}, t('Çizimde blok tanımı yok. Bir DWG / DXF / VCAD dosyasını blok olarak ekleyebilirsiniz.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Dosyadan ekle…')))))) insertFile(ed);
    return;
  }
  const st = { ...defaultIns(doc, preset?.name), ...(preset || {}) };
  let filter = '';
  const bad = new Set(), lbl = { x: `${t('Ekleme noktası')} X`, y: `${t('Ekleme noktası')} Y`, sx: t('X ölçeği'), sy: t('Y ölçeği'), sz: t('Z ölçeği'), rotDeg: t('Açı (°)') };
  const ready = () => numsOk(bad, (l) => (st.pickPoint && (l === lbl.x || l === lbl.y)) || (st.uniform && (l === lbl.sy || l === lbl.sz))); // kullanılmayan alan sorulmaz
  const r = await withDlg('wide', (f, resolve, close) => {
    const listEl = h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:6px;max-height:42vh;overflow:auto' });
    const prevEl = h('div', {});
    const attEl = h('div', {});
    const renderList = () => {
      const q = filter.toLocaleUpperCase('tr-TR');
      const recent = S.recent.filter((n) => doc.blocks.has(n));
      const ordered = [...recent, ...names.filter((n) => !recent.includes(n))].filter((n) => !q || n.toLocaleUpperCase('tr-TR').includes(q));
      listEl.replaceChildren(...ordered.slice(0, 300).map((n) => h('button', {
        type: 'button', class: 'btn' + (n === st.name ? ' primary' : ''), title: n, style: 'display:flex;flex-direction:column;align-items:center;padding:4px;min-height:120px',
        onclick: () => { st.name = n; st.values = {}; renderList(); renderSide(); }, ondblclick: () => { st.name = n; if (!ready()) return; resolve({ ok: true }); close(); },
      }, previewEl(doc, n, 80), h('span', { style: 'font-size:11px;word-break:break-all' }, (recent.includes(n) ? '★ ' : '') + n))));
    };
    const renderSide = () => {
      const blk = doc.blocks.get(st.name);
      const u = blockUsage(modelOf(ed)).get(st.name);
      prevEl.replaceChildren(previewEl(doc, st.name, 160), h('div', { class: 'muted', style: 'font-size:12px' },
        tn('{n} nesne', blk?.entities?.length || 0) + (u ? ' · ' + tn('{n} ekleme', u.model + u.layouts) : '') + (blk?.units ? ' · ' + t('birim: {u}', { u: UNIT_NAMES[blk.units] ?? blk.units }) : '')
        + (blk?.explodable === false ? ' · ' + t('parçalanamaz') : '') + (blk?.description ? ' · ' + blk.description : '')));
      const defs = attdefList(blk).filter((a) => !a.modes.constant);
      attEl.replaceChildren(...(defs.length ? [h('b', {}, t('Öznitelik değerleri')), ...defs.map((a) => row(a.prompt || a.tag,
        h('input', { type: 'text', value: st.values[a.key] ?? a.value, oninput: (e) => { st.values[a.key] = e.target.value; } })))] : []));
    };
    const numIn = (key, w = '6em') => numField(bad, lbl[key], st[key], (v) => { st[key] = v; }, { style: `width:${w}`, ...(key[0] === 's' ? { ok: nonZero } : {}) });
    const chk = (key, label, title = '') => h('label', { class: 'chk', title }, h('input', { type: 'checkbox', checked: !!st[key], onchange: (e) => { st[key] = e.target.checked; } }), ' ', label);
    renderList(); renderSide();
    f.append(
      h('h2', {}, t('Blok ekle (INSERT)')),
      h('div', { style: 'display:grid;grid-template-columns:2fr 1fr;gap:12px' },
        h('div', {}, h('input', { type: 'search', placeholder: t('Blok ara…'), autofocus: true, style: 'width:100%;margin-bottom:6px', oninput: (e) => { filter = e.target.value; renderList(); } }), listEl),
        h('div', {}, prevEl,
          h('fieldset', {}, h('legend', {}, t('Ekleme noktası')), chk('pickPoint', t('Ekranda belirt')), row('X', numIn('x', '8em')), row('Y', numIn('y', '8em'))),
          h('fieldset', {}, h('legend', {}, t('Ölçek ve dönme')), row('X', numIn('sx')), row('Y', numIn('sy')), row('Z', numIn('sz')), chk('uniform', t('Eşit ölçek')),
            row(t('Açı (°)'), numIn('rotDeg')), chk('unitScale', t('Blok birimini çizim birimine çevir'))),
          chk('explode', t('Parçala'), t('Blok tek tek nesneler olarak eklenir')),
          chk('repeat', t('Yinele'), t('Enter / Esc basılana kadar aynı bloğu tekrar tekrar yerleştir')),
          attEl)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', title: t('DWG, DXF ya da VCAD dosyasının tamamını blok olarak ekler'), onclick: () => { if (!ready()) return; resolve({ file: true }); close(); } }, t('Dosyadan ekle…')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { if (!ready()) return; resolve({ ok: true }); close(); } }, t('Ekle'))));
  });
  if (r?.file) { const { name, values, ...opts } = st; insertFile(ed, { opts }); return; } // penceredeki ölçek, açı ve seçenekler dosyaya uygulanır
  if (!r || !st.name) return;
  S.lastIns = { ...st };
  pushRecent(st.name);
  if (st.pickPoint) placeTool(ed, st); else { placeOne(ed, st, typedPt(ed, st)); }
}
/** Pencerede / palette yazılan ekleme noktası UCS koordinatıdır (açı da öyle) → dünya */
const typedPt = (ed, st) => ed.toW?.([st.x, st.y]) || [st.x, st.y];
function insOpts(ed, st, pt) {
  return { pt, sx: st.sx, sy: st.uniform ? st.sx : st.sy, sz: st.uniform ? st.sx : st.sz, uniform: st.uniform, rotation: (st.rotDeg || 0) * D2R + (ed.ucs?.a || 0), explode: st.explode,
    unitScale: st.unitScale, values: st.values, props: ed.newEntityProps(), base: st.base, rows: st.rows, cols: st.cols, rowSp: st.rowSp, colSp: st.colSp };
}
function placeOne(ed, st, pt, stage = null) {
  const doc = ed.doc;
  const p = planInsert(doc, st.name, insOpts(ed, st, pt));
  if (p.error) { msg(p.error, true); return false; }
  const label = t('Blok ekle: {name}', { name: st.name });
  let ids;
  if (stage?.pending) { // tanım ve ilk ekleme tek geri alma adımı
    const ch = p.entities.map((e) => ({ id: allocId(doc), before: null, after: structuredClone(e) }));
    stage.commit(doc, label, ch); ids = ch.map((c) => c.id);
  } else ids = doc.addEntities(label, p.entities);
  ed.sel.clear(); if (st.askAtts !== 'cl') for (const id of ids) ed.sel.add(id); // komut satırı eklemesi seçili kalmaz: sonraki komutun ön seçimi olurdu
  ed.selectionChanged?.();
  if (p.unitNote) msg(p.unitNote);
  return true;
}
/**
 * Önizlemeli yerleştirme aracı (src/block/inserttool.js). stage (Ü5.3, tabletx.js stageTables): başka çizimden gelen tanım;
 * ilk eklemeyle aynı adıma yazılır, hiç yerleşmeden vazgeçilirse geri alınır.
 */
export const placeTool = (ed, st, stage = null, o = {}) => insertTool(ed, st, { ...o,
  place: (s, pt) => placeOne(ed, s, pt, stage?.pending ? stage : null), drop: () => { if (stage?.pending) stage.revert(); } });
/** Bloklar ve Tasarım Merkezi paletlerinin yerleştirmesi (contentsrc.js): ekranda ya da verilen noktaya */
function placeFlow(ed, st, stage = null) {
  st = { ...st, askAtts: st.askAtts ?? true }; // öznitelik değerleri ATTREQ / ATTDIA'ya göre sorulur (AutoCAD)
  if (st.pickPoint) { placeTool(ed, st, stage); return !!ed.tool; }
  if (!st.explode && askedAttdefs(ed, ed.doc.blocks.get(st.name), { dialog: true }).length) { placeTool(ed, st, stage, { at: typedPt(ed, st) }); return true; }
  const ok = placeOne(ed, st, typedPt(ed, st), stage);
  if (!ok && stage?.pending) stage.revert();
  return ok;
}
setPlacer({ place: placeFlow, defaults: defaultIns, editing: () => beditName() });

// ---------------- ATTDEF ----------------
async function attdefDialog(ed) {
  const H = getHost(), { h } = H, doc = ed.doc;
  const last = S.lastAttdef;
  const st = { tag: '', prompt: '', value: '', invisible: false, constant: false, verify: false, preset: false, lockPosition: true, height: last?.textHeight || 2.5, rotDeg: 0, halign: 0, styleName: last?.styleName || '', below: !!last };
  const styles = [...(doc.textStyles?.values?.() || [])].map((s) => s?.name).filter((n) => n && !n.includes('|'));
  const bad = new Set();
  const r = await withDlg(null, (f, resolve, close) => {
    const err = h('p', { class: 'muted', style: 'color:var(--err,#f66);min-height:1.2em;margin:2px 0' });
    const inp = (key, attrs = {}) => h('input', { type: 'text', value: String(st[key]), ...attrs, oninput: (e) => { st[key] = e.target.value; } });
    const chk = (key, label, title = '', disabled = false) => h('label', { class: 'chk', title }, h('input', { type: 'checkbox', checked: !!st[key], disabled, onchange: (e) => { st[key] = e.target.checked; } }), ' ', label);
    f.append(
      h('h2', {}, t('Öznitelik tanımı (ATTDEF)')),
      h('div', { style: 'display:grid;grid-template-columns:1fr 1.4fr;gap:4px 18px' },
        h('fieldset', {}, h('legend', {}, t('Kip')),
          chk('invisible', t('Görünmez')), chk('constant', t('Sabit')), chk('verify', t('Doğrula')), chk('preset', t('Ön ayarlı')), chk('lockPosition', t('Konumu kilitle'))),
        h('fieldset', {}, h('legend', {}, t('Öznitelik')),
          row(t('Etiket'), inp('tag', { autofocus: true, style: 'width:14em' })), row(t('İstem'), inp('prompt', { style: 'width:14em' })), row(t('Varsayılan'), inp('value', { style: 'width:14em' }))),
        h('fieldset', {}, h('legend', {}, t('Ekleme noktası')),
          chk('below', t('Önceki özniteliğin altına hizala'), '', !last), h('p', { class: 'muted', style: 'font-size:11px;margin:2px 0' }, t('Kapalıysa nokta ekranda istenir.'))),
        h('fieldset', {}, h('legend', {}, t('Yazı')),
          row(t('Hizalama'), h('select', { onchange: (e) => { st.halign = +e.target.value; } }, ...[[0, t('Sol')], [1, t('Orta')], [2, t('Sağ')], [4, t('Ortala')]].map(([v, l]) => h('option', { value: v, selected: st.halign === v }, l)))),
          row(t('Yazı stili'), h('select', { onchange: (e) => { st.styleName = e.target.value; } }, h('option', { value: '' }, '—'), ...styles.map((s) => h('option', { value: s, selected: s === st.styleName }, s)))),
          row(t('Yükseklik'), numField(bad, t('Yükseklik'), st.height, (v) => { st.height = v; }, { style: 'width:7em', ok: above0 })),
          row(t('Açı (°)'), numField(bad, t('Açı (°)'), st.rotDeg, (v) => { st.rotDeg = v; }, { style: 'width:7em' })))),
      err,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { const e = tagError(st.tag); if (e) { err.textContent = e; return; } if (!numsOk(bad)) return; resolve({ ok: true }); close(); } }, t('Tamam'))));
  });
  if (!r) return;
  let pt;
  if (st.below && last) pt = belowPoint(last);
  else { const p = await askPoint(ed, t('ATTDEF "{tag}" — başlangıç noktası', { tag: st.tag.toUpperCase() })); if (!p) return; pt = [p[0], p[1]]; }
  const props = ed.newEntityProps(), under = st.below && last; // öncekinin altına: açı ve hizalama da ondan (-ATTDEF gibi)
  const a = makeAttdef({ tag: st.tag, prompt: st.prompt, value: st.value, modes: { invisible: st.invisible, constant: st.constant, verify: st.verify, preset: st.preset },
    lockPosition: st.lockPosition, pt, height: st.height, rotation: under ? last.rotation : st.rotDeg * D2R + (ed.ucs?.a || 0), halign: under ? last.halign : st.halign, styleName: st.styleName || undefined, layer: props.layer, colorIndex: props.colorIndex });
  doc.addEntities(t('Öznitelik tanımı: {tag}', { tag: a.tag }), [a]);
  S.lastAttdef = a;
  msg(t('"{tag}" öznitelik tanımı eklendi — BLOCKDLG ile bloğa katın', { tag: a.tag }));
}

// ---------------- EATTEDIT ----------------
async function eattedit(ed) {
  const doc = ed.doc;
  const id = await pickInsert(ed, t('EATTEDIT — öznitelikli bloğu seçin'), (e) => (e.attribs || []).some((a) => a && a.type !== 'ATTDEF'));
  if (id == null) return;
  const H = getHost(), { h } = H;
  if (doc.isLocked(doc.items.get(id))) { msg(t('Nesne kilitli katmanda; düzenlenemez'), true); return; } // ATTEDIT, -ATTEDIT ve GATTE gibi
  const e = doc.items.get(id).e;
  const rows = insertAttribs(doc, e).map((a) => ({ ...a, rotDeg: a.rotation / D2R }));
  if (!rows.length) { msg(t('Bu eklemede düzenlenecek öznitelik yok'), true); return; }
  const layers = [...doc.layers.keys()], bad = new Set();
  const r = await withDlg('wide', (f, resolve, close) => {
    const cell = (a, key, w) => h('input', { type: 'text', value: a[key], style: `width:${w}`, oninput: (ev) => { a[key] = ev.target.value; a._dirty = true; } });
    const numCell = (a, key, label, w, ok, attrs = {}) => numField(bad, `${a.tag} ${label}`, a[key], (v) => { a[key] = v; a._dirty = true; }, { style: `width:${w}`, ok, ...attrs });
    f.append(
      h('h2', {}, t('Öznitelikleri düzenle (EATTEDIT) — {name}', { name: e.name })),
      h('div', { style: 'overflow:auto;max-height:55vh' }, h('table', { class: 'count-table' },
        h('thead', {}, h('tr', {}, ...[t('Etiket'), t('İstem'), t('Değer'), t('Yükseklik'), t('Açı (°)'), t('Katman'), t('Renk'), t('Görünmez')].map((x) => h('th', {}, x)))),
        h('tbody', {}, ...rows.map((a) => h('tr', {},
          h('td', {}, a.tag), h('td', {}, a.prompt + (a.verify ? ' ✓' : '')), h('td', {}, cell(a, 'value', '16em')), h('td', {}, numCell(a, 'height', t('Yükseklik'), '5em', above0)), h('td', {}, numCell(a, 'rotDeg', t('Açı (°)'), '5em')),
          h('td', {}, h('select', { onchange: (ev) => { a.layer = ev.target.value; a._dirty = true; } }, ...layers.map((l) => h('option', { value: l, selected: l === a.layer }, l)))),
          h('td', {}, numCell(a, 'colorIndex', t('Renk'), '4.5em', (v) => Number.isInteger(v) && v >= 0 && v <= 256, { type: 'number', min: 0, max: 256 })),
          h('td', {}, h('input', { type: 'checkbox', checked: a.invisible, onchange: (ev) => { a.invisible = ev.target.checked; a._dirty = true; } }))))))),
      h('p', { class: 'muted', style: 'font-size:11px' }, t('✓: "Doğrula" kipli öznitelik — değeri kaydetmeden önce denetleyin.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { if (!numsOk(bad)) return; resolve({ ok: true }); close(); } }, t('Uygula'))));
  });
  if (!r) return;
  const edits = rows.filter((a) => a._dirty).map((a) => ({ i: a.i, value: a.value, height: a.height, rotation: a.rotDeg * D2R, layer: a.layer, colorIndex: a.colorIndex, invisible: a.invisible }));
  if (!edits.length) return;
  doc.commit(t('Öznitelik düzenle: {name}', { name: e.name }), [{ id, before: structuredClone(e), after: editAttribs(e, edits) }]);
  refresh(ed);
  msg(tn('{n} öznitelik güncellendi', edits.length));
}

// ---------------- BATTMAN ----------------
async function battmanDialog(ed, startName = null) {
  if (session()) { msg(t('Blok düzenleyici açık: önce BSAVE ya da BCLOSE yapın'), true); return; } // BSAVE eski ATTDEF kopyalarını yazıp yöneticideki değişikliği ezerdi
  const H = getHost(), { h } = H, doc = ed.doc;
  const names = userBlocks(doc);
  if (!names.length) { msg(t('Çizimde blok tanımı yok'), true); return; }
  let name = startName || selBlock(ed, names) || attributedBlocks(doc)[0] || names[0];
  let draft = doc.blocks.get(name), renames = {}, md = modelOf(ed), selTag = null, applyRefs = true, error = '';
  const work = new Map(), keep = () => { if (draft !== doc.blocks.get(name)) work.set(name, { draft, renames }); }; // başka bloğa geçince önceki bloğun değişiklikleri yitmez, Tamam hepsini yazar
  const reset = (n) => { keep(); name = n; ({ draft, renames } = work.get(n) || { draft: doc.blocks.get(n), renames: {} }); selTag = attdefList(draft)[0]?.tag || null; error = ''; };
  reset(name);
  const r = await withDlg('wide', (f, resolve, close) => {
    const render = () => {
      const L = attdefList(draft);
      const cur = L.find((x) => x.tag === selTag) || null;
      const move = (d) => { const tags = L.map((x) => x.tag); const i = tags.indexOf(selTag); const j = i + d; if (i < 0 || j < 0 || j >= tags.length) return; [tags[i], tags[j]] = [tags[j], tags[i]]; draft = reorderAttdefs(draft, tags); render(); };
      const patch = (p) => {
        try {
          const old = selTag;
          draft = updateAttdef(draft, old, p);
          const next = p.tag != null ? p.tag.trim().toUpperCase() : old;
          if (next !== old.toUpperCase()) renames = trackTag(renames, old, next);
          if (p.tag != null) selTag = next;
          error = '';
        } catch (err) { error = err.message; }
        render();
      };
      const modeChk = (k, label) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!cur?.modes[k], onchange: (e) => patch({ modes: { [k]: e.target.checked } }) }), ' ', label);
      const usage = blockUsage(md).get(name);
      f.replaceChildren(
        h('h2', {}, t('Öznitelik yöneticisi (BATTMAN)')),
        row(t('Blok'), h('select', { onchange: (e) => { reset(e.target.value); render(); } }, ...names.map((n) => h('option', { value: n, selected: n === name }, n + (attdefList(doc.blocks.get(n)).length ? ` (${attdefList(doc.blocks.get(n)).length})` : '')))),
          h('span', { class: 'muted' }, usage ? tn('{n} eklemede', usage.model + usage.layouts) : t('eklemesi yok'))),
        h('div', { style: 'display:grid;grid-template-columns:2fr 1fr;gap:12px' },
          h('div', { style: 'overflow:auto;max-height:45vh' }, L.length ? h('table', { class: 'count-table' },
            h('thead', {}, h('tr', {}, ...[t('Etiket'), t('İstem'), t('Varsayılan'), t('Kip')].map((x) => h('th', {}, x)))),
            h('tbody', {}, ...L.map((a) => h('tr', { style: a.tag === selTag ? 'background:var(--sel,rgba(80,160,255,.25));cursor:pointer' : 'cursor:pointer', onclick: () => { selTag = a.tag; render(); } },
              h('td', {}, a.tag), h('td', {}, a.prompt), h('td', {}, a.value),
              h('td', {}, [a.modes.invisible && t('G'), a.modes.constant && t('S'), a.modes.verify && t('D'), a.modes.preset && t('Ö')].filter(Boolean).join(' ')))))) : h('p', { class: 'muted' }, t('Bu blokta öznitelik tanımı yok (ATTDEF ile ekleyip BLOCKDLG / BEDIT ile bloğa katın).'))),
          h('div', {},
            h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap' },
              h('button', { class: 'btn small', type: 'button', disabled: !cur, onclick: () => move(-1) }, t('Yukarı ▲')),
              h('button', { class: 'btn small', type: 'button', disabled: !cur, onclick: () => move(1) }, t('Aşağı ▼')),
              h('button', { class: 'btn small', type: 'button', disabled: !cur, onclick: () => { draft = removeAttdef(draft, selTag); renames = trackTag(renames, selTag, null); selTag = attdefList(draft)[0]?.tag || null; render(); } }, t('Kaldır'))),
            cur ? h('fieldset', {}, h('legend', {}, t('Seçili öznitelik')),
              row(t('Etiket'), h('input', { type: 'text', value: cur.tag, style: 'width:10em', onchange: (e) => patch({ tag: e.target.value }) })),
              row(t('İstem'), h('input', { type: 'text', value: cur.prompt, style: 'width:10em', onchange: (e) => patch({ prompt: e.target.value }) })),
              row(t('Varsayılan'), h('input', { type: 'text', value: cur.value, style: 'width:10em', onchange: (e) => patch({ value: e.target.value }) })),
              row(t('Yükseklik'), h('input', { type: 'text', value: editNum(cur.def.textHeight || cur.def.text?.textHeight || 2.5), style: 'width:6em', onchange: (e) => patch({ height: num(e.target.value, 0) }) })),
              modeChk('invisible', t('Görünmez')), modeChk('constant', t('Sabit')), modeChk('verify', t('Doğrula')), modeChk('preset', t('Ön ayarlı'))) : null,
            error ? h('p', { style: 'color:var(--err,#f66)' }, error) : null,
            h('label', { class: 'chk', style: 'margin-top:8px' }, h('input', { type: 'checkbox', checked: applyRefs, onchange: (e) => { applyRefs = e.target.checked; } }), ' ', t('Değişiklikleri mevcut eklemelere uygula (eşitle)')))),
        h('div', { class: 'actions' },
          h('button', { class: 'btn', type: 'button', onclick: () => { resolve({ sync: true }); close(); }, title: t('Değişiklik yapmadan bu bloğun eklemelerini tanımla eşitle (ATTSYNC)') }, t('Eşitle')),
          h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
          h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ ok: true }); close(); } }, t('Tamam'))));
    };
    render();
  });
  if (!r) return;
  if (r.sync) { syncBlocks(ed, [name]); return; }
  keep();
  const names1 = work.size ? [...work.keys()] : [name], all = names1.join(', '), per = new Map();
  if (applyRefs) for (const k of names1) for (const [d, ch] of syncAllChanges(md, k, { blk: work.get(k)?.draft || doc.blocks.get(k), renames: work.get(k)?.renames || {} })) per.set(d, [...(per.get(d) || []), ...ch]);
  const n = changeCount(per);
  if (!work.size && !n) { msg(t('BATTMAN: değişiklik yok')); return; }
  commitBlocks(doc, t('Öznitelik yöneticisi: {name}', { name: all }), [...work].map(([k, w]) => ({ name: k, before: doc.blocks.get(k), after: w.draft })), per.get(doc) || [], { onRestore: onRestore(ed), model: md, linked: per });
  refresh(ed);
  msg(t('"{name}" öznitelikleri güncellendi', { name: all }) + (n ? ' · ' + tn('{n} ekleme eşitlendi', n) : '') + (applyRefs ? dynNote(md, names1) : ''));
}
/** Eşitlenemeyen dinamik blok örnekleri (*U…: öznitelikleri kendi anonim tanımındadır) sessiz geçilmez */
function dynNote(md, names) {
  const set = new Set(names);
  let n = 0;
  for (const l of [md, ...(md.layouts || [])].map((x) => (x.items || x._doc?.items ? [...(x.items || x._doc.items).values()].map((it) => it.e) : x.entities || []))) for (const e of l) if (e?.type === 'INSERT' && e.name?.[0] === '*' && e.attribs?.length && !set.has(e.name) && set.has(effectiveBlockName(md, e.name))) n++;
  return n ? ' · ' + tn('{n} dinamik blok örneğinin parametresi değiştirilmiş: değiştirilmedi', n) : '';
}
function syncBlocks(ed, names) {
  const doc = ed.doc, md = modelOf(ed);
  const per = syncAllChanges(md, names), n = changeCount(per); // model + bütün paftalar (antet blokları çoğunlukla paftadadır)
  if (!n && !names.some((x) => attdefList(doc.blocks.get(x)).length)) { msg(t('ATTSYNC: öznitelik tanımı olan blok yok'), true); return; }
  if (!n) { msg(t('ATTSYNC: eklemeler zaten tanımlarla aynı') + dynNote(md, names)); return; }
  commitBlocks(doc, t('Öznitelikleri eşitle'), [], per.get(doc) || [], { onRestore: onRestore(ed), model: md, linked: per });
  refresh(ed);
  msg(tn('ATTSYNC: {n} ekleme eşitlendi', n) + dynNote(md, names));
}
function attsync(ed) {
  const doc = ed.doc;
  const sel = [...ed.sel].map((id) => doc.items.get(id)?.e).filter((e) => e?.type === 'INSERT' && doc.blocks.has(e.name)).map((e) => e.name);
  syncBlocks(ed, sel.length ? [...new Set(sel)] : attributedBlocks(doc));
}

// ---------------- BEDIT ----------------
async function bedit(ed, preset = null) {
  const H = getHost(), { h } = H, doc = ed.doc;
  if (session()) { msg(t('Blok düzenleyici zaten açık: "{name}" — BSAVE / BCLOSE', { name: S.bedit.name }), true); return; }
  const selIns = [...ed.sel].map((id) => [id, doc.items.get(id)?.e]).filter(([, e]) => e?.type === 'INSERT' && doc.blocks.has(e.name));
  let name = null, ins = null, insId = null;
  if (selIns.length === 1) { [insId, ins] = selIns[0]; name = ins.name; }
  if (!name || preset?.confirm) {
    const names = userBlocks(doc);
    if (!names.length) { msg(t('Çizimde blok tanımı yok'), true); return; }
    let cur = names.includes(name) ? name : names[0];
    const r = await withDlg(null, (f, resolve, close) => {
      const prev = h('div', {}, previewEl(doc, cur, 160));
      f.append(h('h2', {}, t('Blok düzenleyici (BEDIT)')),
        h('div', { class: 'row', style: 'gap:12px;align-items:flex-start' },
          h('select', { size: 12, style: 'min-width:16em', onchange: (e) => { cur = e.target.value; prev.replaceChildren(previewEl(doc, cur, 160)); }, ondblclick: () => { resolve(cur); close(); } },
            ...names.map((n) => h('option', { value: n, selected: n === cur }, n))), prev),
        h('p', { class: 'muted', style: 'font-size:12px' }, t('İpucu: bir blok eklemesi seçip BEDIT yazarsanız blok yerinde (eklemenin konumunda) açılır.')),
        h('div', { class: 'actions' },
          h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
          h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(cur); close(); } }, t('Düzenle'))));
    });
    if (!r) return;
    if (r !== name) ins = insId = null; // listeden başka blok seçildi: kendi koordinatlarında açılır
    name = r;
  }
  startBedit(ed, name, ins, insId);
}
/** Verilen eklemenin bloğunu yerinde açar; confirm: önce blok listesi penceresi (çift tık) */
export function openBedit(ed, id, o = null) {
  ed.sel.clear(); ed.sel.add(id); ed.selectionChanged?.();
  return bedit(ed, o);
}
/** REFSET: çizim nesnelerini açık bloğun çalışma kümesine katar / çıkarır (tek geri alma adımı) → değişen nesne sayısı */
export function refsetMembers(ed, ids, add) {
  const s = sessionHere(ed);
  if (!s) return 0;
  const set = new Set(workingSet(s.doc, s)), pick = ids.filter((id) => s.doc.items.has(id) && set.has(id) !== add);
  if (!pick.length) return 0;
  const mark = (on) => { for (const id of pick) if (on) s.members.add(id); else s.members.delete(id); };
  const ch = pick.map((id) => { const before = structuredClone(s.doc.items.get(id).e), after = structuredClone(before); if (add) { after._bedit = s.key; if (!s.src?.has(id) && before._bout !== s.key) after._bjoin = true; } else { delete after._bedit; delete after._bjoin; if (s.src?.has(id)) after._bout = s.key; } if (add) delete after._bout; return { id, before, after }; });
  if (add && pick.some((id) => { const e = s.doc.items.get(id).e; return e.type === 'INSERT' && blockContains(s.doc.blocks, e.name, s.name); })) { msg(t('"{name}" bloğu kendisini içeremez (döngüsel başvuru)', { name: s.name }), true); return 0; }
  mark(add);
  s.leaving = add ? null : new Set(pick);
  s.doc.commit(add ? t('Bloğa kat: {name}', { name: s.name }) : t('Bloktan çıkar: {name}', { name: s.name }), ch, { undo: () => mark(!add), redo: () => mark(add) });
  s.leaving = null;
  refresh(ed);
  return pick.length;
}
/** Kaydet / kapat için geçerli oturum: yoksa ya da başka alandaysa ileti verip null döner */
function sessionHere(ed) {
  const s = session();
  if (!s) { msg(t('Blok düzenleyici açık değil (BEDIT)'), true); return null; }
  if (ed.doc !== s.doc) { msg(t('Blok düzenleyici başka bir alanda (model / pafta) açık — o sekmeye geçin'), true); return null; }
  return s;
}
function bsave(ed) {
  const s = sessionHere(ed);
  if (!s) return false;
  const p = planSave(s.doc, s);
  if (p.error) { msg(p.error, true); return false; }
  const doc = s.doc;
  S.bedit = null;
  rebuildBlockRefs(doc, [s.name]);
  commitBlocks(doc, t('Blok kaydet: {name}', { name: s.name }), [{ name: s.name, before: p.before, after: p.def }], p.changes, {
    model: s.model,
    onRestore: (side) => { if (side === 'undo') { S.bedit = s; rebuildBlockRefs(doc, [s.name]); } else { S.bedit = null; rebuildBlockRefs(doc, [s.name]); } setTimeout(() => refresh(ed), 0); },
  });
  refresh(ed);
  msg(t('"{name}" bloğu kaydedildi ({n} nesne)', { name: s.name, n: p.count }) + (p.tagsChanged ? ' · ' + t('öznitelik tanımları değişti — eklemeleri eşitlemek için ATTSYNC') : ''));
  return true;
}
async function bclose(ed) {
  const s = sessionHere(ed);
  if (!s) return;
  const H = getHost(), { h } = H;
  const choice = await withDlg(null, (f, resolve, close) => {
    f.append(h('h2', {}, t('Blok düzenleyiciyi kapat')), h('p', {}, t('"{name}" bloğundaki değişiklikler kaydedilsin mi?', { name: s.name })),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve('discard'); close(); } }, t('Kaydetme')),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve('save'); close(); } }, t('Kaydet'))));
  });
  if (!choice || session() !== s) return;
  if (choice === 'save') bsave(ed); else discardBedit(ed);
}
function discardBedit(ed) {
  const s = sessionHere(ed);
  if (!s) return;
  const doc = s.doc;
  const p = planDiscard(doc, s);
  S.bedit = null;
  rebuildBlockRefs(doc, [s.name]);
  doc.commit(t('Blok düzenleyici kapatıldı: {name}', { name: s.name }), p.changes, {
    undo: () => { S.bedit = s; rebuildBlockRefs(doc, [s.name]); }, redo: () => { S.bedit = null; rebuildBlockRefs(doc, [s.name]); },
  });
  refresh(ed);
  msg(t('Blok düzenleyici kapatıldı — "{name}" değişmedi', { name: s.name }));
}

// ---------------- WBLOCK ----------------
/** WBLOCK'un DXF sürümü: SAVEFORMAT (DXF R12 ve VCAD seçiliyse DXF 2004) */
export const wblockVer = () => dxfVerOf(idOfSaveFormat(getSysvar('SAVEFORMAT', 'DXF2004'))) || 'AC1018';
async function wblockDialog(ed, st0 = null) {
  const H = getHost(), { h } = H, doc = ed.doc;
  const names = userBlocks(doc);
  const st = st0 || { source: ed.sel.size ? 'objects' : names.length ? 'block' : 'all', name: names[0] || '', ids: [...ed.sel], base: [0, 0], format: 'dxf', objects: 'retain' };
  const dxfLabel = () => formatLabel('dxf2004', (st.source === 'all' && srcDxfVersion(modelOf(ed))) || wblockVer()) + ' (.dxf)'; // DXF'ten açılan çizimin tamamı kendi sürümüyle yazılır (wblockAllDxf)
  const r = await withDlg(null, (f, resolve, close) => {
    const dxfOpt = h('option', { value: 'dxf', selected: st.format === 'dxf' }, dxfLabel()), source = (v) => { st.source = v; dxfOpt.textContent = dxfLabel(); };
    const radio = (val, label, dis = false) => h('label', { class: 'chk' }, h('input', { type: 'radio', name: 'vcwsrc', disabled: dis, checked: st.source === val, onchange: () => { source(val); } }), ' ', label);
    f.append(
      h('h2', {}, t('Dosyaya yaz (WBLOCK)')),
      h('fieldset', {}, h('legend', {}, t('Kaynak')),
        radio('block', t('Blok'), !names.length), h('select', { disabled: !names.length, onchange: (e) => { st.name = e.target.value; source('block'); } }, ...names.map((n) => h('option', { value: n, selected: n === st.name }, n))),
        radio('objects', tn('Nesneler ({n} seçili)', st.ids.length)), radio('all', t('Tüm çizim (model + paftalar; yalnız kullanılan tanımlar)'))),
      h('fieldset', {}, h('legend', {}, t('Nesneler için')),
        row(t('Baz noktası'), h('span', {}, `${fmt(st.base[0])}, ${fmt(st.base[1])}`), h('button', { class: 'btn small', type: 'button', onclick: () => { resolve({ pick: 'base' }); close(); } }, t('Seç ⌖'))),
        h('button', { class: 'btn small', type: 'button', onclick: () => { resolve({ pick: 'objects' }); close(); } }, t('Nesne seç ⬚')),
        h('label', { class: 'chk' }, h('input', { type: 'radio', name: 'vcwobj', checked: st.objects === 'retain', onchange: () => { st.objects = 'retain'; } }), ' ', t('Çizimde koru')),
        h('label', { class: 'chk' }, h('input', { type: 'radio', name: 'vcwobj', checked: st.objects === 'delete', onchange: () => { st.objects = 'delete'; } }), ' ', t('Çizimden sil'))),
      row(t('Biçim'), h('select', { onchange: (e) => { st.format = e.target.value; } },
        dxfOpt, h('option', { value: 'vcad', selected: st.format === 'vcad' }, t('VoltCAD projesi (.vcad)')))),
      h('p', { class: 'muted', style: 'font-size:12px' }, t('Dosya yalnız bu cihaza kaydedilir; hiçbir veri ağa gönderilmez.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ ok: true }); close(); } }, t('Kaydet…'))));
  });
  if (!r) return;
  if (r.pick === 'base') { const p = await askPoint(ed, t('WBLOCK — baz noktası')); if (p) st.base = [p[0], p[1]]; wblockDialog(ed, st); return; }
  if (r.pick === 'objects') { const ids = await askSel(ed, t('WBLOCK — nesneleri seçin, Enter ile bitirin')); if (ids) { st.ids = ids; st.source = 'objects'; } wblockDialog(ed, st); return; }
  const md = modelOf(ed), all = st.source === 'all';
  if (all && session()) { msg(t('Blok düzenleyici açık: önce BSAVE ya da BCLOSE yapın (düzenleme kopyaları dosyaya yazılmasın)'), true); return; }
  const w = wblockNative(all ? md : doc, st);
  if (w.error) { msg(w.error, true); return; }
  if (all && H.project?.()) w.native.panels = H.project(); // pano projesi (.vcad kaydındaki gibi)
  const base = wblockFileName(st, doc.name);
  let path, acis = 0, ver = '';
  try {
    if (st.format === 'vcad') { const pack = encodeVcad(w.native); path = await H.saveBlob(base + '.vcad', pack.data, pack.mime, [{ name: t('VoltCAD projesi'), extensions: ['vcad'] }]); }
    else { const text = all ? wblockAllDxf(md, wblockVer()) : wblockDxf(w.native, base + '.dxf', wblockVer()); acis = satSolids(text); ver = dxfVersion(text); path = await H.saveBlob(base + '.dxf', text, 'application/dxf', [{ name: 'DXF', extensions: ['dxf'] }]); }
  } catch (err) { msg(t('WBLOCK yazılamadı: {msg}', { msg: err.message }), true); return; }
  if (!path) return;
  const kept = st.source === 'objects' && st.objects === 'delete' ? eraseWritten(ed, st.ids) : '';
  msg(wblockMsg(w, ver, acis) + kept, acis > 0 || !!kept);
}
/** Dosyaya yazılan nesneleri çizimden siler (OOPS ile döner); kilitli katmandakiler kalır → ileti eki. Pafta penceresi dosyaya yazılmaz, paftada kalır */
export function eraseWritten(ed, ids) {
  const doc = ed.doc, all = ids.filter((id) => doc.items.has(id) && doc.items.get(id).e.type !== 'VIEWPORT'), free = all.filter((id) => !doc.isLocked(doc.items.get(id)));
  if (free.length) noteErased(doc, doc.deleteIds(t('WBLOCK: nesneler silindi'), free));
  refresh(ed);
  return free.length < all.length ? ' · ' + tn('{n} nesne kilitli katmanda', all.length - free.length) : '';
}
/** WBLOCK / -WBLOCK sonucu: yazılanlar, sürüm ve dosyaya girmeyen katılar */
export const wblockMsg = (w, ver, acis) => t('WBLOCK: {n} nesne, {b} iç blok, {l} katman yazıldı', { n: w.stats.entities, b: w.stats.blocks, l: w.stats.layers }) + (w.stats.layouts ? ' · ' + tn('{n} pafta', w.stats.layouts) : '') + (ver ? ' · ' + formatLabel('dxf2004', ver) : '') + lossLines({ acis }).lost.map((x) => ' · ' + x).join('');

// ---------------- PURGE diyaloğu ----------------
async function purgeDialog(ed) {
  const H = getHost(), { h } = H, md = modelOf(ed);
  const editing = session()?.name ?? null; // BEDIT'te açık blok ve içindekiler temizlenmez (yoksa BSAVE yapılamazdı)
  const ctx = { currentLayer: ed.currentLayer, keepBlocks: editing ? [editing] : [] };
  const pv = purgePreview(md, { ...ctx, geometry: true });
  const sel = Object.fromEntries(PURGE_KINDS.map(({ key }) => [key, new Set(pv.purgeable[key])]));
  let geometry = !!(pv.geometry?.zero || pv.geometry?.emptyText), showInUse = false;
  const r = await withDlg('wide', (f, resolve, close) => {
    const render = () => {
      const total = PURGE_KINDS.reduce((s, { key }) => s + pv.purgeable[key].length, 0);
      const chosen = PURGE_KINDS.reduce((s, { key }) => s + sel[key].size, 0);
      const group = ({ key, label }) => {
        const list = pv.purgeable[key];
        return h('details', { open: list.length > 0 && list.length <= 60 },
          h('summary', {}, h('label', { class: 'chk', style: 'display:inline-flex' }, h('input', { type: 'checkbox', disabled: !list.length, checked: list.length > 0 && sel[key].size === list.length, onchange: (e) => { sel[key] = new Set(e.target.checked ? list : []); render(); } }), ' ', `${t(label)} (${list.length})`)),
          h('div', { style: 'margin-left:22px;columns:3 14em' }, ...list.map((n) => h('label', { class: 'chk', style: 'display:flex' }, h('input', { type: 'checkbox', checked: sel[key].has(n), onchange: (e) => { if (e.target.checked) sel[key].add(n); else sel[key].delete(n); render(); } }), ' ', n))));
      };
      const reasonTxt = { zero: t('0 katmanı'), defpoints: 'DEFPOINTS', current: t('geçerli katman'), xref: t('dış başvuru'), used: '' };
      f.replaceChildren(
        h('h2', {}, t('Kullanılmayanları temizle (PURGE)')),
        h('p', { class: 'muted' }, tn('{n} temizlenebilir tanım bulundu. İç içe kullanılmayanlar dahildir; işlem tek adımda geri alınır.', total)),
        h('div', { style: 'overflow:auto;max-height:46vh' }, ...PURGE_KINDS.map(group)),
        pv.geometry ? h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: geometry, disabled: !(pv.geometry.zero || pv.geometry.emptyText), onchange: (e) => { geometry = e.target.checked; render(); } }), ' ',
          t('Sıfır uzunluklu geometri ({z}) ve boş yazılar ({e})', { z: pv.geometry.zero, e: pv.geometry.emptyText })) : '',
        h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: showInUse, onchange: (e) => { showInUse = e.target.checked; render(); } }), ' ', t('Temizlenemeyenleri göster')),
        showInUse ? h('div', { style: 'overflow:auto;max-height:24vh' }, h('table', { class: 'count-table' },
          h('thead', {}, h('tr', {}, h('th', {}, t('Tür')), h('th', {}, t('Ad')), h('th', {}, t('Neden')))),
          h('tbody', {},
            ...pv.inUse.blocks.map((b) => h('tr', {}, h('td', {}, t('Blok')), h('td', {}, b.name), h('td', {}, t('{m} model, {l} pafta, {n} iç içe başvuru', { m: b.model, l: b.layouts, n: b.nested }) + (b.name === editing ? ' · ' + t('blok düzenleyicide açık') : '')))),
            ...pv.inUse.layers.map((l) => h('tr', {}, h('td', {}, t('Katman')), h('td', {}, l.name), h('td', {}, reasonTxt[l.reason] || tn('{n} nesne', l.count))))))) : '',
        h('div', { class: 'actions' },
          h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
          h('button', { class: 'btn', type: 'button', disabled: !total && !geometry, onclick: () => { for (const { key } of PURGE_KINDS) sel[key] = new Set(pv.purgeable[key]); resolve({ ok: true }); close(); } }, t('Tümünü temizle')),
          h('button', { class: 'btn primary', type: 'button', disabled: !chosen && !geometry, onclick: () => { resolve({ ok: true }); close(); } }, t('Seçileni temizle ({n})', { n: chosen }))));
    };
    render();
  });
  if (!r) return;
  const res = purgeApply(md, Object.fromEntries(PURGE_KINDS.map(({ key }) => [key, [...sel[key]]])), { ...ctx, geometry, lead: ed.doc, onRestore: onRestore(ed) });
  refresh(ed);
  if (!res) { msg(t('PURGE: temizlenecek bir şey yok')); return; }
  msg(t('PURGE: {b} blok, {l} katman, {lt} çizgi tipi, {s} yazı stili, {g} nesne temizlendi', { b: res.counts.blocks, l: res.counts.layers, lt: res.counts.linetypes, s: res.counts.textStyles, g: res.geometry }) + (res.counts.dimStyles ? ' · ' + tn('{n} ölçü stili', res.counts.dimStyles) : ''));
}

// ---------------- AUDIT ----------------
async function auditDialog(ed) {
  const H = getHost(), { h } = H, doc = ed.doc;
  const rep = auditReport(doc), others = elsewhereText(auditElsewhere(modelOf(ed), doc, rep)); // rapor etkin alanındır
  const r = await withDlg('wide', (f, resolve, close) => {
    const rows = [
      ...rep.rows.map((x) => [x.label, x.fixLabel, String(x.count), t('onarılır')]),
      ...rep.blocks.map((i) => [t(ISSUE_LABELS[i.code]), i.desc, '1', i.fixable ? t('onarılır') : t('yalnız rapor')]),
    ];
    f.append(
      h('h2', {}, t('Çizim denetimi (AUDIT)')),
      h('p', { class: 'muted' }, t('{name}: {n} sorun, {f} onarılabilir. Onarım tek adımda geri alınır.', { name: doc.name, n: rep.total, f: rep.fixable })),
      rows.length ? h('div', { style: 'overflow:auto;max-height:52vh' }, h('table', { class: 'count-table' },
        h('thead', {}, h('tr', {}, ...[t('Denetim'), t('Bulgu'), t('Sayı'), t('Eylem')].map((x) => h('th', {}, x)))),
        h('tbody', {}, ...rows.map((c) => h('tr', {}, ...c.map((x, i) => h('td', i === 2 ? { class: 'n' } : {}, x)))))))
        : h('p', {}, h('b', {}, others ? t('Bu alanda sorun bulunamadı') : t('Sorun bulunamadı ✓'))),
      others ? h('p', {}, h('b', {}, others)) : '',
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn primary', type: 'button', disabled: !rep.fixable, onclick: () => { resolve({ fix: true }); close(); } }, t('Onar ({n})', { n: rep.fixable }))));
  });
  if (!r?.fix) return;
  const res = auditFix(doc, { onRestore: onRestore(ed), model: modelOf(ed) });
  refresh(ed);
  msg((res ? t('AUDIT: {b} blok düzeltmesi, {e} nesne düzeltmesi — tek adımda geri alınır', { b: res.blocks, e: res.entities }) : t('AUDIT: onarılacak sorun yok')) + (others ? ' · ' + others : ''), !!others);
}

// ---------------- blok özellikleri ----------------
async function blockPropsDialog(ed, name0 = null) {
  const H = getHost(), { h } = H, doc = ed.doc;
  const names = userBlocks(doc);
  if (!names.length) { msg(t('Çizimde blok tanımı yok'), true); return; }
  let name = name0 || selBlock(ed, names) || names[0];
  const load = (n) => { const b = doc.blocks.get(n) || {}; return { description: b.description || '', units: b.units || 0, explodable: b.explodable !== false, scaleUniform: !!b.scaleUniform, annotative: !!b.annotative }; };
  let st = load(name);
  const r = await withDlg(null, (f, resolve, close) => {
    const render = () => {
      const chk = (key, label) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!st[key], onchange: (e) => { st[key] = e.target.checked; } }), ' ', label);
      f.replaceChildren(h('h2', {}, t('Blok özellikleri')),
        row(t('Blok'), h('select', { onchange: (e) => { name = e.target.value; st = load(name); render(); } }, ...names.map((n) => h('option', { value: n, selected: n === name }, n)))),
        h('div', { style: 'display:flex;gap:12px' }, previewEl(doc, name, 120), h('div', {},
          row(t('Açıklama'), h('input', { type: 'text', value: st.description, style: 'width:16em', oninput: (e) => { st.description = e.target.value; } })),
          row(t('Blok birimi'), h('select', { onchange: (e) => { st.units = +e.target.value; } }, ...unitOptions(h, st.units))),
          chk('annotative', t('Açıklayıcı (annotative)')), chk('scaleUniform', t('Eşit ölçekle')), chk('explodable', t('Parçalanmaya izin ver')))),
        h('div', { class: 'actions' },
          h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
          h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ ok: true }); close(); } }, t('Tamam'))));
    };
    render();
  });
  if (!r) return;
  const before = doc.blocks.get(name);
  const after = withBlockProps(before, st);
  if (JSON.stringify(after) === JSON.stringify(before)) return;
  commitBlocks(doc, t('Blok özellikleri: {name}', { name }), [{ name, before, after }], [], { onRestore: onRestore(ed), model: modelOf(ed) });
  refresh(ed);
  msg(t('"{name}" özellikleri güncellendi', { name }) + (after.annotative && !before?.annotative ? ' — ' + t('açıklayıcı: tanım kâğıt milimetresi sayılır, yeni eklemeler geçerli ek açıklama ölçeğiyle büyütülür; var olan eklemeler değişmez') : ''));
}

// ---------------- "Bloklar" paleti (Ü5.3: src/ext/blockspalette.js) ----------------
function renderPalette(el) {
  S.palEl = el;
  const H = getHost();
  if (!H) return;
  renderBlocksPalette(el, {
    session: () => (session() ? { name: S.bedit.name, n: S.bedit.doc === H.doc ? workingSet(H.doc, S.bedit).length : 0 } : null),
    edit: (name) => { const ed = H.editor; ed.sel.clear(); ed.selectionChanged?.(); startBedit(ed, name); },
    props: (name) => blockPropsDialog(H.editor, name),
    dialog: (name) => insertDialog(H.editor, { name }),
  });
}
function startBedit(ed, name, ins = null, insId = null) {
  const H = getHost(), doc = ed.doc;
  if (session()) { msg(t('Blok düzenleyici zaten açık: "{name}" — BSAVE / BCLOSE', { name: S.bedit.name }), true); return false; }
  const md = modelOf(ed);
  const p = planStart(doc, name, { ins, insId, newId: () => allocId(doc) });
  if (p.error) { msg(p.error, true); return false; }
  const sess = { ...p.session, doc, model: md, stack: md.undoStack };
  const activate = (on) => { S.bedit = on ? sess : null; rebuildBlockRefs(doc, [name]); H.renderer?.request?.(); if (S.palEl) renderPalette(S.palEl); };
  activate(true);
  doc.commit(t('Blok düzenleyici: {name}', { name }), p.changes, { undo: () => activate(false), redo: () => activate(true) });
  ed.sel.clear(); for (const id of p.session.ids) ed.sel.add(id); ed.selectionChanged?.();
  let bb = null;
  for (const id of p.session.ids) { const x = doc.items.get(id)?.bbox; if (x) bb = bb ? [Math.min(bb[0], x[0]), Math.min(bb[1], x[1]), Math.max(bb[2], x[2]), Math.max(bb[3], x[3])] : [...x]; }
  if (bb && !p.session.inPlace) H.renderer?.zoomBox?.(bb, 0.2);
  msg(t('BLOK DÜZENLEYİCİ "{name}" açık{how} — olağan araçlarla düzenleyin; BSAVE: kaydet, BCLOSE: kapat', { name, how: p.session.inPlace ? t(' (yerinde)') : '' }));
  H.toast?.(t('Blok düzenleyici: "{name}" — bloğun eklemeleri düzenleme bitene kadar gizli. Oturumda çizilen yeni nesneler bloğa katılır.', { name }));
  return true;
}

// ---------------- test / entegrasyon için ----------------
/** Etkin BEDIT oturumu (salt okunur bakış) */
export const beditSession = () => session();
/** Blok düzenleyicide açık bloğun adı ya da null */
export const beditName = () => session()?.name ?? null;
/** RENAME: anımsanan adlar da değişir (son ekleme, son kullanılanlar) */
export function blockRenamed(from, to) { S.recent = S.recent.map((n) => (n === from ? to : n)); if (S.lastIns?.name === from) S.lastIns = { ...S.lastIns, name: to }; }
export const recentBlocks = () => [...S.recent];
export { startBedit as _startBedit, discardBedit as _discardBedit, bsave as _bsave, bclose as _bclose, placeOne as _placeOne, defaultIns as _defaultIns, purgeDialog as _purgeDialog, battmanDialog as _battmanDialog, blockDialog as _blockDialog };
