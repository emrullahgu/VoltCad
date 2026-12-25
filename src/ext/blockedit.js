// r6-blok — Blok düzenleme komutları:
//   INSERTFILE (DWG / DXF / VCAD dosyasının tamamını blok olarak ekle) · BLOCKREPLACE · XPLODE · NCOPY
//   -ATTDEF · -ATTEDIT · GATTE · -WBLOCK · REFEDIT (= BEDIT, yerinde) · REFCLOSE · REFSET
// Saf mantık src/block/refops.js; pencereli komutlar src/ext/blocks.js. Belge: docs/features/blocks.md
import { registerCommand, registerAction, registerTool, registerMenuItem, registerInit, getHost } from '../ext-api.js';
import { gv } from '../cmdvars.js';
import { t, tn } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { askObjects, angOpts, ucsA, D2R } from '../commands/util.js';
import { explodePlan } from '../commands/explode.js';
import { translate } from '../geometry.js';
import { effectiveBlockName } from '../dxf/effname.js';
import { transformEntity } from '../document.js';
import { setColor } from '../props/common.js';
import { tagError, makeAttdef, commitBlocks, findBlockName, userBlocks, allocId } from '../block/core.js';
import { planReplace, matchAttribs, editMatched, replaceText, setText, editableTags, fileBlockName, wholeAsBlock, nestedAt, applyProps, spacesWith } from '../block/refops.js';
import { wblockNative, wblockDxf, wblockAllDxf, wblockFileName } from '../block/wblock.js';
import { commitAcross } from '../multicommit.js';
import { stageTables } from '../tabletx.js';
import { isReviewActive } from './review.js';
import * as C from './contentsrc.js';
import { modelOf, refresh, beditName, beditSession, _bsave, _discardBedit, openBedit, refsetMembers } from './blocks.js';

const msg = (ed, s, err = false) => ed.app?.message?.(s, err);
const YN = [{ key: 'Yes', tr: 'Evet' }, { key: 'No', tr: 'Hayır' }];
const SCOPE = [{ key: 'All', tr: 'Tümü' }, { key: 'Select', tr: 'Seç' }];
const XP = [{ key: 'All', tr: 'Tümü' }, { key: 'Color', tr: 'Renk' }, { key: 'LAyer', tr: 'Katman' }, { key: 'LType', tr: 'Çizgi tipi' }, { key: 'Inherit', tr: 'Bloktan al', en: 'Inherit from parent block' }, { key: 'Explode', tr: 'Parçala' }];
const XPG = [{ key: 'Individually', tr: 'Tek tek', id: 'one' }, { key: 'Globally', tr: 'Birlikte', id: 'all' }];
const MODES = [{ key: 'Invisible', tr: 'Görünmez' }, { key: 'Constant', tr: 'Sabit' }, { key: 'Verify', tr: 'Doğrula' }, { key: 'Preset', tr: 'Ön ayarlı' }, { key: 'Lock', tr: 'Kilitle', en: 'Lock position' }];
const JS = [{ key: 'Justify', tr: 'Hizala' }, { key: 'Style', tr: 'sTil' }];
const JUST = [['Left', 'Sol', 0, 0], ['Center', 'Orta', 1, 0], ['Right', 'saĞ', 2, 0], ['Middle', 'orTala', 4, 0], ['TL', 'ÜSO', 0, 3], ['TC', 'ÜO', 1, 3], ['TR', 'ÜSA', 2, 3], ['ML', 'OSO', 0, 2], ['MC', 'OO', 1, 2], ['MR', 'OSA', 2, 2], ['BL', 'ASO', 0, 1], ['BC', 'AO', 1, 1], ['BR', 'ASA', 2, 1]]
  .map(([key, tr, h, v]) => ({ key, tr, h, v }));
const CR = [{ key: 'Change', tr: 'Değiştir', en: 'Change' }, { key: 'Replace', tr: 'Yenisini yaz', en: 'Replace' }];
const ATE = [{ key: 'Value', tr: 'Değer' }, { key: 'Position', tr: 'konUm' }, { key: 'Height', tr: 'Yükseklik' }, { key: 'Angle', tr: 'Açı' }, { key: 'Style', tr: 'sTil' }, { key: 'Layer', tr: 'Katman' }, { key: 'Color', tr: 'Renk' }, { key: 'Next', tr: 'soNraki' }];
const REFC = [{ key: 'Save', tr: 'Kaydet' }, { key: 'Discard', tr: 'Vazgeç', en: 'Discard reference changes' }];
const REFS = [{ key: 'Add', tr: 'Ekle' }, { key: 'Remove', tr: 'Çıkar' }];
export const BLOCKEDIT_KW_SETS = [YN, SCOPE, XP, XPG, MODES, JS, JUST, CR, ATE, REFC, REFS];

const COLORS = { RED: 1, YELLOW: 2, GREEN: 3, CYAN: 4, BLUE: 5, MAGENTA: 6, WHITE: 7, KIRMIZI: 1, SARI: 2, YESIL: 3, MAVI: 5, BEYAZ: 7, BYLAYER: 256, BYBLOCK: 0 };
/** "3" · "red" · "ByLayer" · "255,0,0" → renk alanları ya da null */
export function colorOf(s) {
  const k = String(s).trim().toUpperCase().replace(/İ/g, 'I').replace(/Ş/g, 'S'), rgb = /^(\d{1,3}),(\d{1,3}),(\d{1,3})$/.exec(k), o = {};
  const v = rgb && rgb.slice(1).every((x) => +x < 256) ? '#' + rgb.slice(1).map((x) => (+x).toString(16).padStart(2, '0')).join('') : k in COLORS ? COLORS[k] : /^\d+$/.test(k) && +k <= 256 ? +k : null;
  if (v == null) return null;
  setColor(o, v);
  return o;
}
/** Metin istemi; boş Enter def'i verir (def '' olabilir) */
const str = (ed, tl, title, text, def, done, o = {}) => prompt(ed, tl, text, { title, inputKind: 'string', spaces: true, ...(def ? { defaultText: def } : {}), onValue: (s) => done(String(s)), onEnter: () => done(def ?? ''), ...o });
const kw = (ed, tl, title, text, keywords, def, onKeyword) => prompt(ed, tl, text, { title, inputKind: 'keyword', keywords, default: def, onKeyword });
const styleOf = (doc, s) => [...doc.textStyles.values()].find((x) => x?.name?.toUpperCase() === String(s).trim().toUpperCase())?.name ?? null;
const layerOf = (doc, s) => [...doc.layers.keys()].find((n) => n.toUpperCase() === String(s).trim().toUpperCase()) ?? null;
const layerFree = (it, ed) => !!it && !ed.doc.isLocked?.(it);

// ---------------------------------------------------------------- INSERTFILE
/** Okunmuş çizimi (src) tek blok olarak yerleştirir. ask: aynı adlı blok varsa 'redefine' | 'keep' | null (vazgeç) */
export async function placeWhole(ed, src, { name = null, ask = askRedefine, opts = {} } = {}) {
  const as = name || fileBlockName(src.name), have = findBlockName(modelOf(ed), as);
  let redefine = false;
  if (have != null) {
    if (beditName() === have) { msg(ed, t('Blok düzenleyici açık: önce BSAVE ya da BCLOSE yapın'), true); return false; }
    const a = await ask(have);
    if (!a) return false;
    if (a === 'keep') return C.placeBlock(null, have, opts);
    redefine = true;
  }
  const w = wholeAsBlock(src.doc, as);
  if (w.error) { msg(ed, w.error, true); return false; }
  if (w.name !== as) msg(ed, t('Dosyada "{name}" adlı blok da var: dosyanın tamamı "{as}" adıyla eklenir', { name: as, as: w.name }));
  return C.placeBlock(src, w.name, { ...opts, redefine });
}
function askRedefine(name) {
  const H = getHost(), { h } = H;
  return Promise.resolve(H.openDlg((f, resolve, close) => {
    const b = (label, v, cls = 'btn') => h('button', { class: cls, type: 'button', onclick: () => { resolve(v); close(); } }, label);
    f.append(h('h2', {}, t('Blok yeniden tanımlansın mı?')), h('p', {}, t('"{name}" bloğu çizimde zaten var.', { name })),
      h('div', { class: 'actions' }, b(t('Vazgeç'), null), b(t('Çizimdeki tanımı kullan'), 'keep'), b(t('Yeniden tanımla'), 'redefine', 'btn primary')));
  }));
}
/** Dosya seçtirir (ya da güvenilen yoldan okur) ve yerleştirir */
export async function insertFile(ed, { path = null, name = null, opts = { askRot: true, askScale: true } } = {}) {
  if (isReviewActive()) { msg(ed, t('İnceleme modunda çizime içerik eklenemez'), true); return false; }
  try {
    let src = null;
    if (path) { try { src = await C.openPath(path, undefined, true); } catch { msg(ed, t('Dosya yolu doğrudan okunamadı: dosyayı pencereden seçin')); } }
    src ||= await C.pickSource(true);
    if (!src) return false;
    return await placeWhole(ed, src, { name, opts });
  } catch (err) { msg(ed, err.message, true); return false; }
}
registerCommand(['INSERTFILE', 'DOSYAEKLE', 'BLOKDOSYA'], 'insertfile');
registerAction('insertfile', (ed) => insertFile(ed));
registerMenuItem({ label: t('Dosyayı blok olarak ekle…'), kbd: 'INSERTFILE', run: () => getHost()?.editor.run('insertfile') });

// ---------------------------------------------------------------- BLOCKREPLACE
function applyReplace(ed, plan, label) {
  const md = modelOf(ed);
  if (plan.blockChanges.length) commitBlocks(ed.doc, label, plan.blockChanges, plan.per.get(ed.doc) || [], { onRestore: () => setTimeout(() => refresh(ed), 0), model: md, linked: plan.per });
  else commitAcross(ed.doc, plan.per, label);
  refresh(ed);
}
registerCommand(['BLOCKREPLACE', 'BLOKDEGISTIR', 'BLOKDEĞİŞTİR'], 'blockreplace');
registerTool('blockreplace', (ed) => !userBlocks(modelOf(ed)).length ? (msg(ed, t('Çizimde blok tanımı yok'), true), null) : promptTool(ed, { start(tl) {
  const title = 'BLOCKREPLACE', md = modelOf(ed);
  const askName = (text, def, then) => str(ed, tl, title, text, def, (s) => { const n = findBlockName(md, s.trim()); if (n == null || /^\*/.test(n)) { msg(ed, t('Blok yok: {name}', { name: s }), true); return; } then(n); });
  const pre = [...ed.sel].map((id) => ed.doc.items.get(id)?.e).filter((e) => e?.type === 'INSERT' && !/^\*/.test(e.name))[0]?.name;
  askName(t('Değiştirilecek bloğun adını girin'), pre, (from) => askName(t('Yerine konacak bloğun adını girin'), null, (to) => {
    const run = (ids) => {
      if (beditName()) { ed.finishTool(); msg(ed, t('Blok düzenleyici açık: önce BSAVE ya da BCLOSE yapın'), true); return; }
      const p = planReplace(md, from, to, ids ? { doc: ed.doc, ids } : {});
      if (p.error) { ed.finishTool(); msg(ed, p.error, true); return; }
      if (p.locked) msg(ed, tn('{n} ekleme kilitli katmanda: değiştirilmedi', p.locked), true);
      if (p.dyn) msg(ed, tn('{n} dinamik blok örneğinin parametresi değiştirilmiş: değiştirilmedi', p.dyn), true);
      if (!p.n) { ed.finishTool(p.locked || p.dyn ? null : t('"{name}" bloğunun değiştirilecek eklemesi yok', { name: from })); return; }
      applyReplace(ed, p, t('Blok değiştir: {from} → {to}', { from, to }));
      ed.finishTool(tn('{n} ekleme değiştirildi: {from} → {to}', p.n, { from, to }));
    };
    kw(ed, tl, title, t('Hangi eklemeler değişsin?'), SCOPE, 'all', (id) => {
      if (id === 'all') run(null);
      else askObjects(ed, tl, { title, filter: (it) => it?.e?.type === 'INSERT' && it.e.name === from && layerFree(it, ed), onDone: (ids) => (ids.length ? run(ids) : ed.finishTool()) });
    });
  }));
} }));

// ---------------------------------------------------------------- XPLODE
registerCommand(['XPLODE', 'XPARCALA', 'XPARÇALA'], 'xplode');
registerTool('xplode', (ed) => (ed.sel.size && ![...ed.sel].some((id) => layerFree(ed.doc.items.get(id), ed)) ? (msg(ed, tn('{n} nesne kilitli katmanda', ed.sel.size), true), null) : promptTool(ed, { start(tl) {
  const title = 'XPLODE';
  const ask = (text, done) => { // özellik seçimi → {color, layer, lineType} | {burst} | {}
    const o = {};
    const color = (then) => str(ed, tl, title, t('Yeni rengi girin'), 'ByLayer', (s) => { const c = colorOf(s); if (!c) { msg(ed, t('Geçersiz renk: {v}', { v: s }), true); return; } o.color = c; then(); });
    const lt = (then) => str(ed, tl, title, t('Çizgi tipi adını girin'), 'ByLayer', (s) => {
      const k = s.trim().toUpperCase(); if (!['BYLAYER', 'BYBLOCK', 'CONTINUOUS'].includes(k) && !ed.doc.ltypes.has(k)) { msg(ed, t('Çizgi tipi çizimde yok: {name}', { name: s }), true); return; }
      o.lineType = k === 'BYLAYER' ? '' : k; then(); });
    const layer = (then) => str(ed, tl, title, t('Katman adını girin'), ed.currentLayer, (s) => { const n = layerOf(ed.doc, s); if (n == null) { msg(ed, t('Katman çizimde yok: {name}', { name: s }), true); return; } o.layer = n; then(); });
    kw(ed, tl, title, text, XP, 'explode', (id) => {
      if (id === 'color') color(() => done(o)); else if (id === 'layer') layer(() => done(o)); else if (id === 'ltype') lt(() => done(o));
      else if (id === 'all') color(() => lt(() => layer(() => done(o))));
      else done(id === 'inherit' ? { inherit: true } : {});
    });
  };
  const finish = (ids, optOf) => {
    const { done, fail } = explodePlan(ed.doc, ids), bad = Object.values(fail).reduce((a, b) => a + b, 0);
    if (!done.length) { ed.finishTool(); msg(ed, t('Parçalanabilecek nesne yok (blok, polyline, ölçü, MTEXT, tarama...)'), true); return; }
    const ch = [], out = [];
    for (const d of done) {
      const o = optOf(d.id);
      if (o.inherit) for (const p of d.parts) { if (p.layer === '0') p.layer = d.before.layer; } // katman 0 / ByBlock devri explodeEntity'dedir
      ch.push({ id: d.id, before: d.before, after: null });
      for (const e of applyProps(d.parts, o)) { const id = allocId(ed.doc); out.push(id); ch.push({ id, before: null, after: e }); }
    }
    ed.doc.commit(t('Özellikli parçala (XPLODE)'), ch);
    ed.finishTool(t('{n} nesne parçalandı → {length} nesne', { n: done.length, length: out.length }) + (bad ? '; ' + tn('{n} nesne parçalanamadı', bad) : ''));
  };
  const ids = [...ed.sel].filter((id) => layerFree(ed.doc.items.get(id), ed)); // needsSel: seçim komuttan önce ya da Editor.run ile
  const all = () => ask(t('Parçalama seçeneğini girin'), (o) => finish(ids, () => o));
  if (ids.length === 1) { all(); return; }
  kw(ed, tl, title, tn('{n} nesne seçildi. Seçenek girin', ids.length), XPG, 'all', (g) => {
    if (g === 'all') { all(); return; }
    const m = new Map(), step = (i) => (i >= ids.length ? finish(ids, (id) => m.get(id)) : ask(`${t('Parçalama seçeneğini girin')} (${i + 1}/${ids.length})`, (o) => { m.set(ids[i], o); step(i + 1); }));
    step(0);
  });
} })), { needsSel: true });

// ---------------------------------------------------------------- NCOPY
/** Dış referans nesnesinin "XR|AD" katman / çizgi tipi / stil adlarını çizime bağlar (AutoCAD NCOPY Insert: önek atılır) */
function bindNames(doc, e) {
  const own = (s) => (typeof s === 'string' && s.includes('|') ? s.slice(s.indexOf('|') + 1) : s);
  const L = own(e.layer);
  if (L !== e.layer) { if (!doc.layers.has(L)) { const { handle, uid, ...r } = structuredClone(doc.layers.get(e.layer) || { color: '#ffffff' }); if (r.lt) r.lt = own(r.lt); doc.layers.set(L, { ...r, name: L }); } e.layer = L; }
  for (const [o, k, map] of [[e, 'lineType', doc.ltypes], [e, 'styleName', doc.textStyles]]) {
    const n = own(o[k]); if (n === o[k]) continue;
    const a = String(o[k]).toUpperCase(), b = String(n).toUpperCase(), rec = map.get(a);
    if (rec && !map.has(b)) { const { handle, uid, ...r } = structuredClone(rec); map.set(b, { ...r, ...(r.name != null ? { name: n } : {}) }); }
    o[k] = n;
  }
  return e;
}
registerCommand(['NCOPY', 'ICKOPYA', 'İÇKOPYA'], 'ncopy');
registerTool('ncopy', (ed) => {
  const title = 'NCOPY', got = [];
  let base = null;
  const add = (p) => {
    const tol = ed.tol(8), id = ed.hitTest(p[0], p[1], tol), e = ed.doc.items.get(id)?.e;
    const n = !e ? null : e.type === 'INSERT' ? nestedAt(ed.doc, e, p[0], p[1], tol) : structuredClone(e);
    if (!n) { msg(ed, t('Bu noktada nesne yok'), true); return; }
    delete n.handle; delete n.uid;
    if (got.some((x) => JSON.stringify(x) === JSON.stringify(n))) return; // aynı nesne ikinci kez seçildi
    got.push(n); msg(ed, tn('{n} nesne seçildi', got.length));
  };
  return promptTool(ed, {
    base: () => base,
    preview(ctx, r, c) { if (!base || !c) return; ctx.save(); ctx.strokeStyle = 'rgba(80,200,255,.85)'; ctx.beginPath(); ctx.moveTo(...r.toScreen(...base)); ctx.lineTo(...r.toScreen(c[0], c[1])); ctx.stroke(); ctx.restore(); },
    start(tl) {
      const put = (d) => {
        let stage = null;
        const ents = got.map((e) => { const c = structuredClone(e); transformEntity(c, translate(d[0], d[1])); return c; }), md = modelOf(ed);
        if (ents.some((e) => [e.layer, e.lineType, e.styleName].some((s) => String(s ?? '').includes('|')))) stage = stageTables({ doc: md, ed, refresh: () => refresh(ed) }, () => ents.forEach((e) => bindNames(md, e)));
        const label = t('İç nesne kopyala (NCOPY)'), ch = ents.map((e) => ({ id: allocId(ed.doc), before: null, after: e }));
        if (stage && !stage.empty) stage.commit(ed.doc, label, ch); else ed.doc.commit(label, ch);
        ed.finishTool(tn('{n} nesne kopyalandı', ents.length));
      };
      const pick = () => prompt(ed, tl, t('Kopyalanacak iç nesneleri seçin'), { title, onPoint: (p) => { add(p); pick(); }, onEnter: () => {
        if (!got.length) { ed.finishTool(); return; }
        prompt(ed, tl, t('Taban noktasını belirtin'), { title, defaultText: t('yerinde kopyala'), onEnter: () => put([0, 0]), onPoint: (b) => {
          base = [b[0], b[1]];
          prompt(ed, tl, t('İkinci noktayı belirtin'), { title, onEnter: () => put(base), onPoint: (q) => put([q[0] - base[0], q[1] - base[1]]) });
        } });
      } });
      pick();
    },
  });
});

// ---------------------------------------------------------------- -ATTDEF
const defM = { modes: { invisible: false, constant: false, verify: false, preset: false }, lock: true, height: 0, style: '', just: 'Left' };
registerCommand(['-ATTDEF', '-OZNTANIM', '-ÖZNTANIM'], '-attdef');
registerTool('-attdef', (ed) => promptTool(ed, { start(tl) {
  const title = '-ATTDEF', st = { modes: { ...defM.modes }, lock: defM.lock, just: 'Left', style: defM.style || gv(ed, 'TEXTSTYLE') || '' };
  const h0 = defM.height || +gv(ed, 'TEXTSIZE') || 2.5;
  const flag = (b) => (b ? t('E') : t('H'));
  const modes = () => prompt(ed, tl, t('Kipler: Görünmez={i} Sabit={c} Doğrula={v} Ön ayarlı={p} Konum kilitli={l}. Değiştirilecek kipi girin', { i: flag(st.modes.invisible), c: flag(st.modes.constant), v: flag(st.modes.verify), p: flag(st.modes.preset), l: flag(st.lock) }), {
    title, inputKind: 'keyword', keywords: MODES, defaultText: t('bitti'), onEnter: tag, onKeyword: (id) => { if (id === 'lock') st.lock = !st.lock; else st.modes[id] = !st.modes[id]; modes(); } });
  const tag = () => str(ed, tl, title, t('Öznitelik etiketini girin'), null, (s) => { const e = tagError(s); if (e) { msg(ed, e, true); return; } st.tag = s; if (st.modes.constant) value(); else str(ed, tl, title, t('Öznitelik istemini girin'), '', (p) => { st.prompt = p; value(); }); });
  const value = () => str(ed, tl, title, st.modes.constant ? t('Sabit öznitelik değerini girin') : t('Varsayılan öznitelik değerini girin'), '', (v) => { st.value = v; point(); });
  const point = () => prompt(ed, tl, t('Yazının başlangıç noktasını belirtin'), { title, keywords: JS, onPoint: (p) => { st.pt = [p[0], p[1]]; height(); }, onKeyword: (id) => {
    if (id === 'justify') prompt(ed, tl, t('Hizalama seçeneğini girin'), { title, inputKind: 'keyword', or: false, keywords: JUST, onKeyword: (k) => { st.just = JUST.find((j) => j.key.toLowerCase() === k)?.key || 'Left'; point(); } });
    else str(ed, tl, title, t('Yazı stili adını girin'), st.style, (s) => { const n = styleOf(ed.doc, s); if (!n) { msg(ed, t('Yazı stili çizimde yok: {name}', { name: s }), true); return; } st.style = n; point(); });
  } });
  const height = () => {
    const fixed = [...ed.doc.textStyles.values()].find((s) => s?.name === st.style)?.height;
    if (fixed > 0) { st.height = fixed; angle(); return; } // sabit yükseklikli stil: yükseklik sorulmaz (AutoCAD)
    prompt(ed, tl, t('Yüksekliği belirtin'), { title, inputKind: 'real', positive: true, points: true, default: h0, onValue: (v) => { st.height = v; angle(); }, onPoint: (p) => { const d = Math.hypot(p[0] - st.pt[0], p[1] - st.pt[1]); if (d > 0) { st.height = d; angle(); } } });
  };
  const angle = () => prompt(ed, tl, t('Yazının dönme açısını belirtin'), { ...angOpts(ed, tl, { title, default: 0, onValue: () => {} }), onEnter: () => put(ucsA(ed)), onValue: (d) => put(d * D2R + ucsA(ed)), onPoint: (p) => put(Math.atan2(p[1] - st.pt[1], p[0] - st.pt[0])) });
  const put = (rotation) => {
    const j = JUST.find((x) => x.key === st.just), p = ed.newEntityProps();
    const a = makeAttdef({ tag: st.tag, prompt: st.prompt, value: st.value, modes: st.modes, lockPosition: st.lock, pt: st.pt, height: st.height, rotation, halign: j.h, valign: j.v, styleName: st.style || undefined, layer: p.layer, colorIndex: p.colorIndex });
    if (p.color != null) a.color = p.color;
    ed.doc.addEntities(t('Öznitelik tanımı: {tag}', { tag: a.tag }), [a]);
    Object.assign(defM, { modes: { ...st.modes }, lock: st.lock, height: st.height, style: st.style });
    ed.finishTool(t('"{tag}" öznitelik tanımı eklendi — BLOCKDLG ile bloğa katın', { tag: a.tag }));
  };
  modes();
} }));

// ---------------------------------------------------------------- -ATTEDIT, GATTE
const lockedNote = (ed, list) => { const n = new Set(list.map((x) => x.doc.items.get(x.id))).size; if (n) msg(ed, tn('{n} ekleme kilitli katmanda: değiştirilmedi', n), true); };
const total = (per) => [...per.values()].reduce((s, c) => s + c.length, 0);
function commitEdit(ed, per, label) { if (total(per)) { commitAcross(ed.doc, per, label); refresh(ed); } return total(per); }
registerCommand(['-ATTEDIT', '-OZNDUZENLE', '-ÖZNDÜZENLE'], '-attedit');
registerTool('-attedit', (ed) => promptTool(ed, { start(tl) {
  const title = '-ATTEDIT', md = modelOf(ed), hasAtt = (e) => e?.type === 'INSERT' && !!e.attribs?.length;
  const specs = (then) => str(ed, tl, title, t('Blok adı kalıbını girin'), '*', (block) => str(ed, tl, title, t('Öznitelik etiketi kalıbını girin'), '*', (tag) => str(ed, tl, title, t('Öznitelik değeri kalıbını girin (boş değer: \\)'), '*', (value) => then({ block, tag, value }))));
  const select = (f, then) => askObjects(ed, tl, { title, text: t('Öznitelikli blokları seçin'), filter: (it) => hasAtt(it?.e) && layerFree(it, ed), onDone: (ids) => { const m = matchAttribs([ed.doc], { ...f, ids }); if (!m.length) { ed.finishTool(); msg(ed, t('Koşula uyan öznitelik yok'), true); return; } msg(ed, tn('{n} öznitelik seçildi', m.length)); then(m); } });
  const strings = (then) => str(ed, tl, title, t('Değiştirilecek metni girin'), '', (from) => str(ed, tl, title, t('Yeni metni girin'), '', (to) => then(from, to)));
  const global = () => kw(ed, tl, title, t('Yalnız ekranda seçilen öznitelikler mi değişsin?'), YN, 'yes', (vis) => specs((f) => {
    const run = (hits) => strings((from, to) => { const n = commitEdit(ed, editMatched(hits, replaceText(from, to)), t('Öznitelikleri toplu düzenle')); ed.finishTool(tn('{n} eklemenin öznitelikleri değişti', n)); });
    if (vis === 'yes') { select(f, run); return; }
    const locked = [], hits = matchAttribs([ed.doc, ...spacesWith(md, hasAtt).filter((d) => d !== ed.doc)], { ...f, locked }); // model + bütün paftalar
    lockedNote(ed, locked);
    if (!hits.length) { ed.finishTool(); msg(ed, t('Koşula uyan öznitelik yok'), true); return; }
    msg(ed, tn('{n} öznitelik seçildi', hits.length)); run(hits);
  }));
  const single = () => specs((f) => select(f, (hits) => {
    let i = 0, n = 0;
    const next = () => { if (++i >= hits.length) ed.finishTool(tn('{n} değişiklik yapıldı', n)); else one(); };
    const set = (fn) => { n += commitEdit(ed, editMatched([hits[i]], fn), t('Öznitelik düzenle: {name}', { name: hits[i].tag })); one(); };
    const one = () => {
      const a = ed.doc.items.get(hits[i].id)?.e?.attribs?.[hits[i].i];
      if (!a) { next(); return; }
      const tx = a.text && typeof a.text === 'object' ? a.text : a, p0 = (tx.halign || tx.valign) && tx.endPoint ? tx.endPoint : tx.startPoint;
      prompt(ed, tl, t('{tag} = "{value}" ({i}/{n}). Seçenek girin', { tag: a.tag, value: tx.text ?? '', i: i + 1, n: hits.length }), { title, inputKind: 'keyword', keywords: ATE, default: 'next', onKeyword: (id) => {
        if (id === 'next') next();
        else if (id === 'value') kw(ed, tl, title, t('Değer nasıl değişsin?'), CR, 'replace', (c) => (c === 'change' ? strings((x, y) => set(replaceText(x, y))) : str(ed, tl, title, t('Yeni öznitelik değerini girin'), '', (v) => set(setText(v)))));
        else if (id === 'position') prompt(ed, tl, t('Yeni yazı noktasını belirtin'), { title, defaultText: t('değişmez'), onEnter: one, onPoint: (p) => { const k = tx.extrusionDirection?.z < -0.5 ? -1 : 1; set((x) => transformEntity(x, translate(p[0] - k * p0.x, p[1] - p0.y))); } });
        else if (id === 'height') prompt(ed, tl, t('Yeni yüksekliği girin'), { title, inputKind: 'real', positive: true, default: tx.textHeight || 2.5, onValue: (v) => set((x, y) => { y.textHeight = v; }) });
        else if (id === 'angle') prompt(ed, tl, t('Yeni açıyı girin'), { title, inputKind: 'real', default: +((tx.rotation || 0) / D2R).toFixed(6), onValue: (v) => set((x, y) => { y.rotation = v * D2R; }) });
        else if (id === 'style') str(ed, tl, title, t('Yazı stili adını girin'), tx.styleName, (s) => { const m = styleOf(ed.doc, s); if (!m) { msg(ed, t('Yazı stili çizimde yok: {name}', { name: s }), true); return; } set((x, y) => { y.styleName = m; }); });
        else if (id === 'layer') str(ed, tl, title, t('Katman adını girin'), a.layer, (s) => { const m = layerOf(ed.doc, s); if (m == null) { msg(ed, t('Katman çizimde yok: {name}', { name: s }), true); return; } set((x) => { x.layer = m; }); });
        else str(ed, tl, title, t('Yeni rengi girin'), 'ByLayer', (s) => { const c = colorOf(s); if (!c) { msg(ed, t('Geçersiz renk: {v}', { v: s }), true); return; } set((x) => { delete x.color; Object.assign(x, c); }); });
      } });
    };
    one();
  }));
  kw(ed, tl, title, t('Öznitelikler tek tek mi düzenlensin?'), YN, 'yes', (id) => (id === 'yes' ? single() : global()));
} }));

registerCommand(['GATTE', 'TOPLUOZN', 'TOPLUÖZN'], 'gatte');
registerTool('gatte', (ed) => promptTool(ed, { start(tl) {
  const title = 'GATTE', md = modelOf(ed);
  const go = (name) => {
    const tags = editableTags(md.blocks.get(name));
    if (!tags.length) { ed.finishTool(); msg(ed, t('Bu blokta öznitelik tanımı yok: {name}', { name }), true); return; }
    const tag = (s) => {
      const T = tags.find((x) => x.toUpperCase() === s.trim().toUpperCase());
      if (!T) { msg(ed, t('Etiket bulunamadı: {tag}', { tag: s }), true); return; }
      str(ed, tl, title, t('Yeni öznitelik değerini girin'), '', (v) => {
        const run = (hits) => ed.finishTool(tn('{n} eklemenin özniteliği güncellendi', commitEdit(ed, editMatched(hits, setText(v)), t('Toplu öznitelik: {tag}', { tag: T }))));
        const is = (e) => e?.type === 'INSERT' && effectiveBlockName(md, e.name) === name, locked = [], pick = (docs, ids) => matchAttribs(docs, { ids, ...(ids ? {} : { locked }) }).filter((x) => is(x.doc.items.get(x.id).e) && x.tag.toUpperCase() === T.toUpperCase());
        const all = pick([ed.doc, ...spacesWith(md, is).filter((d) => d !== ed.doc)]);
        lockedNote(ed, locked.filter((x) => is(x.doc.items.get(x.id).e) && x.tag.toUpperCase() === T.toUpperCase()));
        kw(ed, tl, title, tn('{n} ekleme bulundu. Hepsi değişsin mi?', all.length), YN, 'yes', (y) => (y === 'yes' ? run(all) : askObjects(ed, tl, { title, filter: (it) => is(it?.e), onDone: (ids) => (ids.length ? run(pick([ed.doc], ids)) : ed.finishTool()) })));
      });
    };
    if (tags.length === 1) tag(tags[0]); else str(ed, tl, title, t('Etiketi girin ({tags})', { tags: tags.join(', ') }), tags[0], tag);
  };
  const pre = [...ed.sel].map((id) => ed.doc.items.get(id)?.e).find((e) => e?.type === 'INSERT' && e.attribs?.length && editableTags(md.blocks.get(e.name)).length);
  if (pre) { go(effectiveBlockName(md, pre.name)); return; }
  const BN = [{ key: 'Block', tr: 'Blok adı', en: 'Block name' }];
  prompt(ed, tl, t('Öznitelikli bloğu seçin'), { title, keywords: BN, onKeyword: () => str(ed, tl, title, t('Blok adını girin'), null, (s) => { const n = findBlockName(md, s.trim()); if (n == null) { msg(ed, t('Blok yok: {name}', { name: s }), true); return; } go(n); }),
    onPoint: (p) => { const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => it.e?.type === 'INSERT' && !!it.e.attribs?.length); if (id == null) { msg(ed, t('Bu noktada uygun blok eklemesi yok')); return; } go(effectiveBlockName(md, ed.doc.items.get(id).e.name)); } });
} }));

// ---------------------------------------------------------------- -WBLOCK
registerCommand(['-WBLOCK', '-BLOKYAZ'], '-wblock');
registerTool('-wblock', (ed) => promptTool(ed, { start(tl) {
  const title = '-WBLOCK', md = modelOf(ed);
  const write = async (file, o) => {
    ed.finishTool();
    if (o.source === 'all' && beditSession()) { msg(ed, t('Blok düzenleyici açık: önce BSAVE ya da BCLOSE yapın (düzenleme kopyaları dosyaya yazılmasın)'), true); return; }
    const w = wblockNative(o.source === 'all' ? md : ed.doc, o);
    if (w.error) { msg(ed, w.error, true); return; }
    try { if (!(await getHost().saveBlob(file + '.dxf', o.source === 'all' ? wblockAllDxf(md) : wblockDxf(w.native, file + '.dxf'), 'application/dxf', [{ name: 'DXF', extensions: ['dxf'] }]))) return; } catch (err) { msg(ed, t('WBLOCK yazılamadı: {msg}', { msg: err.message }), true); return; }
    if (o.source === 'objects') { ed.doc.deleteIds(t('WBLOCK: nesneler silindi'), o.ids.filter((id) => ed.doc.items.has(id))); refresh(ed); } // AutoCAD: seçilen nesneler çizimden kalkar (OOPS / Geri al)
    msg(ed, t('WBLOCK: {n} nesne, {b} iç blok, {l} katman yazıldı', { n: w.stats.entities, b: w.stats.blocks, l: w.stats.layers }));
  };
  str(ed, tl, title, t('Çıktı dosyasının adını girin'), wblockFileName({ source: 'objects' }, md.name), (f0) => {
    const file = wblockFileName({ source: 'block', name: f0.trim().split(/[\\/]/).pop().replace(/\.(dxf|dwg|vcad)$/i, '') });
    str(ed, tl, title, t('Var olan bloğun adını girin (=: dosya adıyla aynı blok, *: tüm çizim)'), t('yeni çizim tanımla'), (s) => {
      if (s === '*') { write(file, { source: 'all' }); return; }
      const n = findBlockName(md, s === '=' ? file : s.trim());
      if (n == null || /^\*/.test(n)) { msg(ed, t('Blok yok: {name}', { name: s === '=' ? file : s }), true); return; }
      write(file, { source: 'block', name: n });
    }, { onEnter: () => prompt(ed, tl, t('Taban noktasını belirtin'), { title, onPoint: (p) => askObjects(ed, tl, { title, onDone: (ids) => (ids.length ? write(file, { source: 'objects', ids, base: [p[0], p[1]] }) : ed.finishTool()) }) }) });
  });
} }));

// ---------------------------------------------------------------- REFEDIT, REFCLOSE, REFSET
registerCommand(['REFEDIT', 'YERINDEBLOK', 'YERİNDEBLOK'], 'refedit');
registerTool('refedit', (ed) => {
  const ok = (e) => e?.type === 'INSERT' && ed.doc.blocks.has(e.name);
  const sel = [...ed.sel].filter((id) => ok(ed.doc.items.get(id)?.e));
  if (sel.length === 1) { openBedit(ed, sel[0]); return null; }
  return promptTool(ed, { start: (tl) => prompt(ed, tl, t('Düzenlenecek blok eklemesini seçin'), { title: 'REFEDIT', onEnter: () => ed.finishTool(), onPoint: (p) => {
    const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => ok(it.e));
    if (id == null) { msg(ed, t('Bu noktada uygun blok eklemesi yok')); return; }
    ed.finishTool(); openBedit(ed, id);
  } }) });
});
registerCommand(['REFCLOSE', 'YERINDEKAPAT', 'YERİNDEKAPAT'], 'refclose');
registerTool('refclose', (ed) => {
  if (!beditSession()) { msg(ed, t('Blok düzenleyici açık değil (BEDIT)'), true); return null; }
  return promptTool(ed, { start: (tl) => kw(ed, tl, 'REFCLOSE', t('Blok değişikliklerini kaydet ya da vazgeç'), REFC, 'save', (id) => { ed.finishTool(); if (id === 'save') _bsave(ed); else _discardBedit(ed); }) });
});
registerCommand(['REFSET', 'BLOKKUMESI', 'BLOKKÜMESİ'], 'refset');
registerTool('refset', (ed) => {
  const s = beditSession();
  if (!s || s.doc !== ed.doc) { msg(ed, t('Blok düzenleyici açık değil (BEDIT)'), true); return null; }
  return promptTool(ed, { start: (tl) => kw(ed, tl, 'REFSET', t('Nesneler bloğa eklensin mi, bloktan çıkarılsın mı?'), REFS, 'add', (id) => askObjects(ed, tl, { title: 'REFSET', filter: (it) => layerFree(it, ed), onDone: (ids) => {
    const n = refsetMembers(ed, ids, id === 'add');
    ed.finishTool(id === 'add' ? tn('{n} nesne bloğa katıldı', n) : tn('{n} nesne bloktan çıkarıldı', n));
  } })) });
});

// ---------------------------------------------------------------- çift tık
// AutoCAD: özniteliksiz blokta çift tık blok düzenleyiciyi önerir (öznitelikli blok: textedit.js / EATTEDIT)
registerInit((H) => {
  const app = H.app;
  if (!app) return;
  const prev = app.editEntity;
  app.editEntity = (id) => {
    const ed = H.editor, doc = ed?.doc, e = doc?.items.get(id)?.e, b = e?.type === 'INSERT' && !e.attribs?.length && !e._table && !/^\*/.test(e.name) ? doc.blocks.get(e.name) : null;
    if (!b || b.xref || b._xref || b.flags & 4 || b._vis?.states?.length || b._countTable || isReviewActive() || beditSession()) return prev?.(id);
    ed.sel.clear(); ed.sel.add(id); ed.selectionChanged?.();
    return openBedit(ed, id, { confirm: true });
  };
});
