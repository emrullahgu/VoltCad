// r6-blok — Blok komutlarının komut satırı biçimleri ve ad / görünüm komutları:
//   -INSERT · MINSERT · -BLOCK · -PURGE · RENAME · -RENAME · BASE · ATTDISP · BCOUNT · ATTIPEDIT
// Pencereli eşleri src/ext/blocks.js'tedir; yerleştirme aracı src/block/inserttool.js, ad değiştirme src/block/rename.js.
// Betikler ve LISP (command "-INSERT" …) aynı istemleri sırayla yanıtlar. Belge: docs/features/blocks.md
import { registerCommand, registerAction, registerTool, registerMenuItem, getHost } from '../ext-api.js';
import { SYSVARS } from '../sysvars.js';
import { gv } from '../cmdvars.js';
import { t, tn } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { askObjects } from '../commands/util.js';
import { wcmatch } from '../ops.js';
import { planBlock, commitBlocks, blockNameError, findBlockName, userBlocks, blockUsage } from '../block/core.js';
import { SYMBOLS, ensureSymbolBlock } from '../symbols.js';
import { erasing } from '../oops.js';
import { purgePreview, purgeApply } from '../block/purge.js';
import { effectiveBlockName } from '../dxf/effname.js';
import { RENAME_KINDS, renameNames, renameBatch, wildcardPairs } from '../block/rename.js';
import { isGroupOpen, undoBegin, undoEnd } from '../undomem.js';
import { renameStyle, errorText, findName } from '../dimstyle.js';
import { rename as renameLayerIn } from './layerpalette.js';
import { commitStyles } from './dimstyle.js';
import { insertFile } from './blockedit.js';
import { placeTool, modelOf, refresh, beditName, blockRenamed } from './blocks.js';

const msg = (ed, s, err = false) => ed.app?.message?.(s, err);
const YES = { key: 'Yes', tr: 'Evet' }, NO = { key: 'No', tr: 'Hayır' };
const YN = [YES, NO];
const DISP = [{ key: 'Normal', tr: 'Normal' }, { key: 'ON', tr: 'Açık' }, { key: 'OFF', tr: 'Kapalı' }];
const PURGE = [{ key: 'Blocks', tr: 'Bloklar' }, { key: 'LAyers', tr: 'Katmanlar' }, { key: 'LTypes', tr: 'Çizgi tipleri', id: 'linetypes' },
  { key: 'textSTyles', tr: 'Yazı stilleri', id: 'textStyles' }, { key: 'Dimstyles', tr: 'Ölçü stilleri', id: 'dimStyles' }, { key: 'Zero-length', tr: 'Sıfır uzunluklu', en: 'Zero-length geometry', id: 'zero' }, { key: 'All', tr: 'Tümü' }];
const RENAME = [{ key: 'Block', tr: 'Blok', id: 'blocks' }, { key: 'Dimstyle', tr: 'Ölçü stili', id: 'dimStyles' }, { key: 'LAyer', tr: 'Katman', id: 'layers' },
  { key: 'LType', tr: 'Çizgi tipi', id: 'ltypes' }, { key: 'Style', tr: 'Yazı stili', id: 'textStyles' }];
export const BLOCK_KW_SETS = [YN, DISP, PURGE, RENAME];

const show = (ed, title, lines) => { if (ed.app?.showText) ed.app.showText(title, lines.join('\n')); else msg(ed, lines.join(' | ')); };
/** "?" — blok listesi (kalıpla) */
function listBlocks(ed, tl, title, back) {
  const go = (pat) => {
    const u = blockUsage(modelOf(ed)), names = userBlocks(ed.doc).filter((n) => wcmatch(n, pat || '*'));
    show(ed, t('Tanımlı bloklar'), [...names.map((n) => { const x = u.get(n); return `${n}  —  ${tn('{n} ekleme', (x?.model || 0) + (x?.layouts || 0))}`; }), '', tn('{n} blok', names.length)]);
    back();
  };
  prompt(ed, tl, t('Listelenecek blokları girin'), { title, inputKind: 'string', spaces: true, defaultText: '*', onValue: go, onEnter: () => go('*') });
}

// ---------------------------------------------------------------- -INSERT, MINSERT
let lastInsert = null;
function insertCl(ed, multi) {
  const title = multi ? 'MINSERT' : '-INSERT';
  return promptTool(ed, { start(tl) {
    const ask = () => {
      const def = lastInsert && ed.doc.blocks.has(lastInsert) ? lastInsert : null;
      const go = (raw) => {
        const s = String(raw).trim();
        if (s === '?') { listBlocks(ed, tl, title, ask); return; }
        if (s === '~') { ed.finishTool(); ed.run('INSERTDLG'); return; }
        const explode = s.startsWith('*');
        if (explode && multi) { msg(ed, t('MINSERT ile eklenen blok parçalanamaz: adın başındaki * kabul edilmez'), true); return; }
        const eq = /^([^=]*)=(.*)$/.exec(explode ? s.slice(1) : s), file = eq ? eq[2].trim() : /[\\/]|\.(dwg|dxf|vcad)$/i.test(s) ? (explode ? s.slice(1) : s) : null;
        if (file != null) { // "ad=dosya", "ad=" ya da dosya yolu: dosyanın tamamı blok olur
          ed.finishTool();
          insertFile(ed, { path: file || null, name: eq?.[1].trim() || null, opts: { explode, askScale: explode ? true : 'xyz', askRot: true, uniform: false, repeat: false, askAtts: 'cl', askArray: multi } });
          return;
        }
        const want = explode ? s.slice(1) : s, sym = findBlockName(ed.doc, want) == null && SYMBOLS.find((x) => x.name === want.toUpperCase());
        if (sym) ensureSymbolBlock(ed.doc, sym.name); // hazır sembol: tanımı ilk kullanımda oluşur
        const name = findBlockName(ed.doc, want);
        if (name == null || /^\*/.test(name)) { msg(ed, t('Blok yok: {name}', { name: s }), true); return; }
        lastInsert = name;
        ed.finishTool();
        placeTool(ed, { name, sx: 1, sy: 1, sz: 1, rotDeg: 0, uniform: false, explode, repeat: false, unitScale: true, values: {},
          askScale: explode ? true : 'xyz', askRot: true, askAtts: 'cl', askArray: multi }, null, { title });
      };
      prompt(ed, tl, t('Blok adını (ya da dosya yolunu) girin veya [?]'), { title, inputKind: 'string', spaces: true, ...(def ? { defaultText: def, onEnter: () => go(def) } : {}), onValue: go });
    };
    ask();
  } });
}
registerCommand(['-INSERT', '-I', '-EKLE', '-BLOKEKLE'], '-insert');
registerTool('-insert', (ed) => insertCl(ed, false));
registerCommand(['MINSERT', 'COKLUEKLE', 'ÇOKLUEKLE'], 'minsert');
registerTool('minsert', (ed) => insertCl(ed, true));

// ---------------------------------------------------------------- -BLOCK
function blockCl(ed) {
  const title = '-BLOCK', doc = ed.doc, pre = [...ed.sel];
  return promptTool(ed, { start(tl) {
    let st = null;
    const make = (ids) => {
      const p = planBlock(doc, { ...st, ids, objects: 'delete', units: doc.units });
      if (p.error) { ed.finishTool(); msg(ed, p.error, true); return; }
      erasing(doc, ids, () => commitBlocks(doc, t('Blok tanımla: {name}', { name: p.name }), [{ name: p.name, before: p.before, after: p.def }], p.changes, { onRestore: () => refresh(ed), model: modelOf(ed) })); // OOPS ile döner
      ed.sel.clear(); refresh(ed); lastInsert = p.name;
      ed.finishTool(t('"{name}" bloğu {how} ({n} nesne)', { name: p.name, how: st.redefine ? t('yeniden tanımlandı') : t('oluşturuldu'), n: p.def.entities.length }));
    };
    const base = () => prompt(ed, tl, t('Ekleme taban noktasını belirtin'), { title, defaultText: '0,0', onPoint: (p) => pick([p[0], p[1], p[2] || 0]), onEnter: () => pick([0, 0]) });
    const pick = (base) => { st.base = base; if (pre.length) make(pre); else askObjects(ed, tl, { title, onDone: (ids) => (ids.length ? make(ids) : ed.finishTool()) }); };
    const ask = () => prompt(ed, tl, t('Blok adını girin veya [?]'), { title, inputKind: 'string', spaces: true, onValue: (raw) => {
      const s = String(raw).trim();
      if (s === '?') { listBlocks(ed, tl, title, ask); return; }
      const err = blockNameError(doc, s, { redefine: true });
      if (err) { msg(ed, err, true); return; }
      const old = findBlockName(doc, s);
      if (old != null && beditName() === old) { msg(ed, t('Blok düzenleyici açık: önce BSAVE ya da BCLOSE yapın'), true); return; }
      st = { name: s, redefine: old != null };
      if (old == null) { base(); return; }
      prompt(ed, tl, t('"{name}" bloğu zaten var. Yeniden tanımlansın mı?', { name: old }), { title, inputKind: 'keyword', keywords: YN, default: 'no', onKeyword: (id) => { if (id === 'yes') base(); else ask(); } });
    } });
    ask();
  } });
}
registerCommand(['-BLOCK', '-B', '-BLOK'], '-block');
registerTool('-block', blockCl);

// ---------------------------------------------------------------- BASE, ATTDISP
/** Sistem değişkenini geri alınabilir adımla yazar */
function setVar(ed, name, v, label) {
  const ctx = SYSVARS.ctx || { editor: ed, app: ed.app, doc: ed.doc }, old = SYSVARS.get(name, ctx);
  const put = (x) => { SYSVARS.set(name, x, { ctx, source: 'setvar' }); ed.r?.request?.(); };
  if (JSON.stringify(old) === JSON.stringify(v)) return;
  put(v);
  ed.doc.commit(label, [], { undo: () => put(old), redo: () => put(v) });
  ed.doc.dirty = true; modelOf(ed).dirty = true;
}
registerCommand(['BASE', 'TABANNOKTASI'], 'base');
registerTool('base', (ed) => {
  if (ed.doc !== modelOf(ed)) { msg(ed, t('BASE yalnız model alanının taban noktasını ayarlar: Model sekmesine geçin'), true); return null; }
  // saklanan nokta dünya, gösterilen ve yazılan nokta UCS koordinatıdır
  const w = gv(ed, 'INSBASE'), show = (p) => ed.toU(p).map((v) => +v.toFixed(4) + 0), cur = [...show(w), +(w[2] || 0).toFixed(4)];
  const set = (p) => { setVar(ed, 'INSBASE', [p[0], p[1], p[2] || 0], t('Taban noktası')); const [x, y] = show(p); ed.finishTool(t('Taban noktası: {x}; {y}', { x, y })); };
  return promptTool(ed, { start: (tl) => prompt(ed, tl, t('Taban noktasını girin'), { title: 'BASE', defaultText: cur.join(','), onPoint: set, onEnter: () => ed.finishTool() }) });
});
registerCommand(['ATTDISP', 'OZNGORUNUM', 'ÖZNGÖRÜNÜM'], 'attdisp');
registerTool('attdisp', (ed) => {
  const ids = ['off', 'normal', 'on'];
  return promptTool(ed, { start: (tl) => prompt(ed, tl, t('Öznitelik görünürlüğünü seçin'), { title: 'ATTDISP', inputKind: 'keyword', or: false, keywords: DISP, default: ids[gv(ed, 'ATTMODE')] || 'normal',
    onKeyword: (id) => { setVar(ed, 'ATTMODE', ids.indexOf(id), t('Öznitelik görünümü')); ed.finishTool(); } }) });
});

// ---------------------------------------------------------------- -PURGE
function purgeCl(ed) {
  const title = '-PURGE', md = modelOf(ed);
  const ctx = () => ({ currentLayer: ed.currentLayer, keepBlocks: beditName() ? [beditName()] : [] });
  const total = { blocks: 0, layers: 0, linetypes: 0, textStyles: 0, dimStyles: 0, geometry: 0 };
  return promptTool(ed, { start(tl) {
    const apply = (sel, geometry = false) => {
      const r = purgeApply(md, sel, { ...ctx(), geometry, lead: ed.doc, onRestore: () => refresh(ed) });
      if (r) { for (const k of Object.keys(r.counts)) total[k] += r.counts[k]; total.geometry += r.geometry; }
    };
    const done = () => {
      refresh(ed); ed.finishTool();
      msg(ed, Object.values(total).some(Boolean) ? t('PURGE: {b} blok, {l} katman, {lt} çizgi tipi, {s} yazı stili, {g} nesne temizlendi', { b: total.blocks, l: total.layers, lt: total.linetypes, s: total.textStyles, g: total.geometry }) + (total.dimStyles ? ' · ' + tn('{n} ölçü stili', total.dimStyles) : '') : t('PURGE: temizlenecek bir şey yok'));
    };
    const pick = (kinds, pats) => {
      const all = purgePreview(md, ctx()).purgeable, hit = (n) => pats.some((p) => wcmatch(n, p));
      return kinds.flatMap((k) => all[k].filter(hit).map((n) => [k, n]));
    };
    const verify = (kinds, pats) => {
      const list = pick(kinds, pats);
      prompt(ed, tl, t('Temizlenecek her ad doğrulansın mı?'), { title, inputKind: 'keyword', keywords: YN, default: 'yes', onKeyword: (id) => {
        const sel = {}, add = ([k, n]) => (sel[k] ||= []).push(n);
        if (id === 'no') { list.forEach(add); if (list.length) apply(sel); done(); return; }
        const step = (i) => {
          if (i >= list.length) { if (Object.keys(sel).length) apply(sel); done(); return; }
          prompt(ed, tl, t('{kind} "{name}" temizlensin mi?', { kind: t({ blocks: 'Blok', layers: 'Katman', linetypes: 'Çizgi tipi', textStyles: 'Yazı stili', dimStyles: 'Ölçü stili' }[list[i][0]]), name: list[i][1] }), {
            title, inputKind: 'keyword', keywords: YN, default: 'no', onKeyword: (y) => { if (y === 'yes') add(list[i]); step(i + 1); } });
        };
        step(0);
      } });
    };
    prompt(ed, tl, t('Temizlenecek kullanılmayan nesnelerin türünü girin'), { title, inputKind: 'keyword', or: false, keywords: PURGE, onKeyword: (id) => {
      if (id === 'zero') { apply({}, true); done(); return; }
      const kinds = id === 'all' ? ['blocks', 'layers', 'linetypes', 'textStyles', 'dimStyles'] : [id];
      prompt(ed, tl, t('Temizlenecek adları girin'), { title, inputKind: 'string', spaces: true, defaultText: '*', onEnter: () => verify(kinds, ['*']), onValue: (s) => verify(kinds, s.split(',').map((x) => x.trim()).filter(Boolean)) });
    } });
  } });
}
registerCommand(['-PURGE', '-ARINDIR'], '-purge');
registerTool('-purge', purgeCl);

// ---------------------------------------------------------------- RENAME
/** Her tür için tek giriş → hata metni ya da null */
export function renameAny(ed, kind, from, to) {
  const md = modelOf(ed), name = String(to ?? '').trim();
  const find = (l) => l.find((n) => n === from) ?? l.find((n) => n.toUpperCase() === String(from).toUpperCase());
  const old = find(renameNames(md, kind));
  if (!old) return t('Yeniden adlandırılamaz ya da bulunamadı: {name}', { name: from });
  if (!name) return t('Geçersiz ad: {name}', { name });
  if (old === name) return null;
  if (kind === 'layers') return renameLayerIn(old, name, ed) ? null : t('Katman yeniden adlandırılamadı: {name}', { name: old });
  if (kind === 'dimStyles') {
    const state = structuredClone(md._dimStyles), k = findName(state.tbl, old), r = renameStyle(state.tbl, k, name);
    if (r.error) return errorText(r.error);
    if (state.cur === r.from) state.cur = r.name;
    commitStyles(ed, md, state, { label: t('Yeniden adlandır: {from} → {to}', { from: old, to: r.name }), renames: [[r.from, r.name]] });
    return null;
  }
  return renameDefs(ed, kind, [[old, name]]).error || null;
}
/** Blok / çizgi tipi / yazı stili adları (tek geçiş, tek geri alma adımı) */
function renameDefs(ed, kind, pairs, label) {
  if (kind === 'blocks' && beditName()) return { done: 0, error: t('Blok düzenleyici açık: önce BSAVE ya da BCLOSE yapın') };
  const onSide = (fwd, old, name) => { blockRenamed(...(fwd ? [old, name] : [name, old])); if (lastInsert === (fwd ? old : name)) lastInsert = fwd ? name : old; };
  return renameBatch({ model: modelOf(ed), active: ed.doc, refresh: () => refresh(ed), ...(kind === 'blocks' ? { onSide } : {}) }, kind, pairs, label);
}
/** Joker de kabul eder; hepsi TEK geri alma adımı → {n, error} (error: atlanan adların ilk nedeni) */
export function renameMany(ed, kind, from, to) {
  const pairs = wildcardPairs(renameNames(modelOf(ed), kind), from, to);
  if (!pairs) { const error = renameAny(ed, kind, from, to); return { n: error ? 0 : 1, error }; }
  if (!pairs.length) return { n: 0, error: t('Yeniden adlandırılamaz ya da bulunamadı: {name}', { name: from }) };
  if (kind !== 'layers' && kind !== 'dimStyles') { const r = renameDefs(ed, kind, pairs, t('Yeniden adlandır: {from} → {to}', { from, to })); return { n: r.done, error: r.error || null }; }
  const own = !isGroupOpen(ed.doc);
  let n = 0, error = null;
  if (own) undoBegin(ed.doc, t('Yeniden adlandır: {from} → {to}', { from, to }));
  try { for (const [a, b] of pairs) { if (a === b) continue; const e = renameAny(ed, kind, a, b); if (e) error ||= e; else n++; } } finally { if (own) undoEnd(ed.doc); }
  return { n, error };
}
registerCommand(['-RENAME', '-YENIDENADLANDIR', '-YENİDENADLANDIR'], '-rename');
registerTool('-rename', (ed) => promptTool(ed, { start(tl) {
  const title = '-RENAME';
  prompt(ed, tl, t('Yeniden adlandırılacak nesne türünü girin'), { title, inputKind: 'keyword', or: false, keywords: RENAME, onKeyword: (kind) => {
    const askOld = () => prompt(ed, tl, t('Eski adı girin'), { title, inputKind: 'string', spaces: true, onValue: (from) => {
      if (!/[*?]/.test(from) && !renameNames(modelOf(ed), kind).some((n) => n.toUpperCase() === from.toUpperCase())) { msg(ed, t('Yeniden adlandırılamaz ya da bulunamadı: {name}', { name: from }), true); return; }
      prompt(ed, tl, t('Yeni adı girin'), { title, inputKind: 'string', spaces: true, onValue: (to) => {
        const r = renameMany(ed, kind, from, to);
        if (r.error) msg(ed, r.error, true);
        if (r.error && !r.n) return;
        ed.finishTool(/[*?]/.test(from) ? tn('{n} ad değiştirildi: {from} → {to}', r.n, { from, to }) : t('Yeniden adlandırıldı: {from} → {to}', { from, to }));
      } });
    } });
    askOld();
  } });
} }));

registerCommand(['RENAME', 'YENIDENADLANDIR', 'YENİDENADLANDIR'], 'rename');
registerAction('rename', (ed) => renameDialog(ed));
async function renameDialog(ed) {
  const H = getHost();
  if (!H?.openDlg) { ed.run('-RENAME'); return; }
  const { h } = H, md = modelOf(ed);
  let kind = 'blocks', old = '';
  await H.openDlg((f, resolve, close) => {
    const list = h('select', { size: 12, style: 'width:100%;min-width:16em', onchange: (e) => { pick(e.target.value); } });
    const oldEl = h('input', { type: 'text', style: 'width:20em', oninput: (e) => { old = e.target.value.trim(); } });
    const newEl = h('input', { type: 'text', style: 'width:20em', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault?.(); apply(); } } });
    const err = h('p', { style: 'color:var(--err,#f66);min-height:1.2em;margin:4px 0' });
    const pick = (n) => { old = n; oldEl.value = n; newEl.value = n; err.textContent = ''; newEl.focus?.(); newEl.select?.(); };
    const fill = () => { const names = renameNames(md, kind); list.replaceChildren(...names.map((n) => h('option', { value: n, selected: n === old }, n))); };
    const apply = () => {
      const to = newEl.value.trim();
      if (!old) { err.textContent = t('Listeden bir ad seçin'); return false; }
      if (to === old) return true;
      const r = renameMany(ed, kind, old, to);
      err.textContent = r.error || '';
      if (r.error) { if (r.n) fill(); return false; }
      if (/[*?]/.test(old)) { msg(ed, tn('{n} ad değiştirildi: {from} → {to}', r.n, { from: old, to })); old = oldEl.value = newEl.value = ''; fill(); return true; }
      old = to; oldEl.value = to; fill();
      return true;
    };
    fill();
    f.append(
      h('h2', {}, t('Yeniden adlandır (RENAME)')),
      h('div', { style: 'display:grid;grid-template-columns:1fr 1.4fr;gap:10px' },
        h('label', {}, t('Nesne türü'), h('select', { size: 12, style: 'width:100%', onchange: (e) => { kind = e.target.value; old = ''; oldEl.value = ''; newEl.value = ''; err.textContent = ''; fill(); } },
          ...RENAME_KINDS.map((k) => h('option', { value: k.id, selected: k.id === kind }, t(k.label))))),
        h('label', {}, t('Adlar'), list)),
      h('label', { class: 'row', style: 'gap:6px;align-items:center;margin:6px 0' }, h('span', { style: 'min-width:7em' }, t('Eski ad')), oldEl),
      h('label', { class: 'row', style: 'gap:6px;align-items:center;margin:6px 0' }, h('span', { style: 'min-width:7em' }, t('Yeni ad')), newEl,
        h('button', { class: 'btn small', type: 'button', onclick: apply }, t('Yeniden adlandır'))),
      err,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { if (!old || apply()) { resolve(true); close(); } } }, t('Tamam'))));
  });
}
registerMenuItem({ label: t('Yeniden adlandır…'), kbd: 'RENAME', run: () => getHost()?.editor.run('rename') });

// ---------------------------------------------------------------- BCOUNT, ATTIPEDIT
/** Seçimdeki (yoksa etkin alandaki bütün) blok eklemelerinin sayısı: ad → adet. MINSERT / dizi hücreleri tek tek sayılır */
export function countBlocks(doc, ids) {
  const m = new Map();
  for (const id of ids) {
    const e = doc.items.get(id)?.e;
    if (e?.type !== 'INSERT') continue;
    const n = effectiveBlockName(doc, e.name);
    m.set(n, (m.get(n) || 0) + Math.max(1, e.columnCount || 1) * Math.max(1, e.rowCount || 1));
  }
  return new Map([...m].sort((a, b) => a[0].localeCompare(b[0], 'tr', { numeric: true })));
}
registerCommand(['BCOUNT', 'BLOKSAY'], 'bcount');
registerTool('bcount', (ed) => promptTool(ed, { start(tl) {
  askObjects(ed, tl, { title: 'BCOUNT', text: t('Nesneleri seçin <tüm çizim>'), filter: (it) => it?.e?.type === 'INSERT', onDone: (sel) => {
    const m = countBlocks(ed.doc, sel.length ? sel : ed.doc.order);
    ed.finishTool();
    if (!m.size) { msg(ed, t('Blok eklemesi yok')); return; }
    const w = Math.max(...[...m.keys()].map((n) => n.length));
    show(ed, t('Blok sayımı (BCOUNT)'), [...[...m].map(([n, c]) => `${n.padEnd(w + 2, '.')} ${c}`), '', tn('{n} ekleme', [...m.values()].reduce((a, b) => a + b, 0))]);
  } });
} }));
registerCommand(['ATTIPEDIT', 'OZNYERINDE', 'ÖZNYERİNDE'], 'attedit');
