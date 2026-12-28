// Ü1.9 — Tuval bağlam menüleri (AutoCAD SHORTCUTMENU): saf mantık, DOM yok. Ayrıntı: docs/features/context-menus.md
// Arayüz: src/ext/ctxmenu.js (menüyü çizer, eylemleri çalıştırır). Testler: tests/u1-menu.test.js.
//
//   menuMode(st)                  'default' (boşta) | 'edit' (seçim var) | 'command' (komut sürüyor)
//   buildCanvasMenu(mode, ctx)    menü öğeleri (AutoCAD sırası). Öğe: {id, label, act?, items?, disabled?, checked?, bold?, kbd?}
//                                 ya da '-' (ayraç). act: {type:'run', cmd} | {type:'input', text} | {type:'keyword', submit}
//                                 | {type:'fill', text} | {type:'enter'} | {type:'cancel'} | {type:'ui', name} | {type:'tool', fn}
//   recentInputs(mode, history, max, isCmd)  "Son girdiler" alt menüsü: boşta/seçimde komutlar, komut içinde değer ve noktalar
//   commandDisplayName(id, tables)  iç eylem adından kullanıcının bildiği komut adı ("Tekrarla LINE", SNAPCMD değil)
//   rmbFromBits / bitsFromRmb     Seçenekler › Sağ tık özelleştirme penceresi ↔ SHORTCUTMENU bitleri
//
// Etiketler AutoCAD'deki karşılıklarıdır; komut adları (COPYCLIP, ISOLATEOBJECTS…) AutoCAD'in İngilizce adlarıdır.
// Henüz olmayan komutun öğesi gri görünür (ctx.has false); komut gelince kendiliğinden etkinleşir.
import { t, tc, N_ } from '../i18n.js';
import { SCM } from '../cmdkeys.js';

export { SCM };

/** Sağ tık anındaki duruma göre menü türü (AutoCAD: Default / Edit / Command mode) */
export function menuMode(st = {}) {
  if (st.tool) return 'command';
  return st.selection ? 'edit' : 'default';
}

/** Baştaki/sondaki ve art arda gelen ayraçları ayıklar; boş alt menüleri atar */
export function tidy(items) {
  const out = [];
  for (const it of items) {
    if (!it) continue;
    if (it === '-') { if (out.length && out.at(-1) !== '-') out.push('-'); continue; }
    if (it.items) { const sub = tidy(it.items); if (!sub.length) continue; out.push({ ...it, items: sub, disabled: !!it.disabled || sub.every((x) => x === '-' || x.disabled) }); continue; }
    out.push(it);
  }
  while (out.at(-1) === '-') out.pop();
  return out;
}

const NUMERIC = /^[-+#@*]?\s*[\d.,]|^[@#*]|^<|^\(/; // sayı, koordinat (1,2 · @5<45 · #0,0), açı kilidi, LISP ifadesi

/**
 * "Son girdiler": boşta ve seçimde son komutlar; komut içinde son yazılan değerler (nokta, mesafe, açı).
 * Geçmişte istem yanıtları da durur (anahtar sözcük K/U, yazı içeriği, katman adı): boşta/seçimde yalnız isCmd'nin
 * tanıdığı girdiler listelenir (AutoCAD Recent Input yalnız son komutları gösterir; "C" gibi bir yanıt CIRCLE çalıştırmasın).
 * @param {'default'|'edit'|'command'} mode
 * @param {string[]} history komut satırı geçmişi (en yeni önde)
 * @param {number} [max]
 * @param {(s:string)=>boolean} [isCmd] boşta/seçimde girdi bilinen bir komut mu (verilmezse süzülmez)
 */
export function recentInputs(mode, history = [], max = 10, isCmd = null) {
  const seen = new Set(), out = [];
  for (const raw of history || []) {
    const s = String(raw ?? '').trim();
    if (!s || seen.has(s.toUpperCase())) continue;
    const numeric = NUMERIC.test(s);
    if ((mode === 'command') !== numeric) continue;
    if (mode !== 'command' && isCmd && !isCmd(s)) continue;
    seen.add(s.toUpperCase());
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * İç eylem adından komut adı (AutoCAD "Repeat LINE" küresel adı gösterir). tables: takma ad → iç ad tabloları
 * (COMMANDS, eklenti kayıtları; kayıt sırası korunur). Sıra: iç adın büyük harflisi kayıtlı takma adsa o (line → LINE);
 * değilse 4+ harfli ilk takma ad (snapcmd → SNAP, cloud → REVCLOUD, agentChat → AJAN); o da yoksa ilk takma ad (zoomext → ZE);
 * hiçbiri yoksa commandLabel (LISP C:FOO → FOO).
 * @param {string} id @param {Array<Record<string,string>>} [tables]
 */
export function commandDisplayName(id, tables = []) {
  const s = String(id ?? '').trim();
  if (!s) return '';
  const up = s.toUpperCase();
  const aliases = [];
  for (const tb of tables || []) for (const [a, v] of Object.entries(tb || {})) if (v === s) aliases.push(a);
  if (aliases.includes(up)) return up;
  return aliases.find((a) => /^[A-Z]{4,}$/.test(a)) || aliases[0] || commandLabel(s);
}

/** Komutun gösterim adı (AutoCAD "Repeat LINE"): iç ad büyük harfle; LISP C: öneki atılır */
export function commandLabel(cmd) {
  const s = String(cmd ?? '').trim();
  if (!s) return '';
  return (s.toUpperCase().startsWith('C:') ? s.slice(2) : s).toUpperCase();
}

const run = (cmd) => ({ type: 'run', cmd });
const ui = (name) => ({ type: 'ui', name });

/** AutoCAD "Clipboard" alt menüsü (komutlar: src/ext/clipboard.js) */
function clipboardMenu(ctx) {
  const sel = (ctx.selCount | 0) > 0, has = ctx.has || (() => false);
  const it = (id, label, cmd, kbd, needSel) => ({ id, label, kbd, act: run(cmd), disabled: !has(cmd) || (needSel && !sel) });
  return {
    id: 'clipboard', label: t('Kes / kopyala / yapıştır'), items: [
      it('cutclip', t('Kes'), 'CUTCLIP', 'Ctrl+X', true),
      it('copyclip', t('Kopyala'), 'COPYCLIP', 'Ctrl+C', true),
      it('copybase', t('Baz noktasıyla kopyala'), 'COPYBASE', 'Ctrl+Shift+C', true),
      it('pasteclip', t('Yapıştır'), 'PASTECLIP', 'Ctrl+V', false),
      it('pasteblock', t('Blok olarak yapıştır'), 'PASTEBLOCK', 'Ctrl+Shift+V', false),
      it('pasteorig', t('Asıl koordinatlara yapıştır'), 'PASTEORIG', '', false),
    ],
  };
}

/** AutoCAD "Isolate" alt menüsü */
function isolateMenu(ctx) {
  const sel = (ctx.selCount | 0) > 0, has = ctx.has || (() => false);
  return {
    id: 'isolate', label: t('Yalıt'), items: [
      { id: 'isolateobjects', label: t('Nesneleri yalıt'), act: run('ISOLATEOBJECTS'), disabled: !sel || !has('ISOLATEOBJECTS') },
      { id: 'hideobjects', label: t('Nesneleri gizle'), act: run('HIDEOBJECTS'), disabled: !sel || !has('HIDEOBJECTS') },
      { id: 'unisolateobjects', label: t('Nesne yalıtımını sonlandır'), act: run('UNISOLATEOBJECTS'), disabled: !has('UNISOLATEOBJECTS') },
    ],
  };
}

function repeatItem(ctx) {
  if (!ctx.last) return null;
  const name = typeof ctx.cmdName === 'function' ? ctx.cmdName(ctx.last) : commandLabel(ctx.last);
  return { id: 'repeat', label: t('Tekrarla {cmd}', { cmd: name || commandLabel(ctx.last) }), act: run(ctx.last), bold: true };
}

function recentMenu(mode, ctx) {
  const list = recentInputs(mode, ctx.history, 10, mode === 'command' ? null : ctx.has || (() => false));
  return {
    id: 'recent', label: t('Son girdiler'), disabled: !list.length,
    items: list.map((s, i) => ({ id: 'recent:' + i, label: s, act: { type: 'input', text: s } })), // komut satırına yazılmış gibi
  };
}

function undoItems(ctx) {
  return [
    { id: 'undo', label: ctx.undoLabel ? t('Geri al: {l}', { l: ctx.undoLabel }) : t('Geri al'), kbd: 'Ctrl+Z', act: run('U'), disabled: !ctx.canUndo },
    { id: 'redo', label: t('Yinele'), kbd: 'Ctrl+Y', act: run('REDO'), disabled: !ctx.canRedo },
  ];
}

function toolsTail(ctx) {
  const has = ctx.has || (() => false);
  return [
    { id: 'qselect', label: t('Hızlı seçim…'), act: run('QSELECT'), disabled: !has('QSELECT') },
    { id: 'quickcalc', label: t('Hızlı hesap'), kbd: 'Ctrl+8', act: run('QUICKCALC'), disabled: !has('QUICKCALC') },
    { id: 'find', label: t('Bul…'), kbd: 'Ctrl+F', act: ui('find') },
  ];
}

/** Komut istemindeki seçenekler (Ü1.2 yapılandırılmış istem ya da eski istem metninden ayrıştırılan) */
function optionItems(ctx) {
  return (ctx.options || []).map((o, i) => ({
    id: 'opt:' + i, label: o.label, kbd: o.short && o.short !== o.label ? o.short : '', bold: !!o.isDefault,
    act: o.submit ? { type: 'keyword', submit: o.submit } : o.kind === 'prefix' ? { type: 'fill', text: o.key } : { type: 'input', text: o.key },
  }));
}

/** Komut içinde "Yakalama geçersiz kılmaları" (AutoCAD Snap Overrides): tek seferlik nesne yakalama */
export const SNAP_OVERRIDES = Object.freeze([
  ['TT', N_('Geçici iz noktası')], ['FROM', N_('Bazdan')], ['M2P', N_('İki nokta ortası')], '-',
  ['END', N_('Uç nokta')], ['MID', N_('Orta nokta')], ['INT', N_('Kesişim')], ['APP', N_('Görünür kesişim')], ['EXT', N_('Uzantı')], '-',
  ['CEN', N_('Merkez')], ['GCEN', N_('Geometrik merkez')], ['QUA', N_('Çeyrek')], ['TAN', N_('Teğet')], '-',
  ['PER', N_('Dik')], ['PAR', N_('Paralel')], ['NOD', N_('Düğüm')], ['INS', N_('Ekleme noktası')], ['NEA', N_('En yakın')], '-',
  ['NONE', N_('Yok')],
]);
function snapOverrideMenu() {
  return {
    id: 'snapov', label: t('Yakalama geçersiz kılmaları'),
    items: SNAP_OVERRIDES.map((x) => (x === '-' ? '-' : { id: 'snap:' + x[0], label: x[0] === 'NOD' ? tc('yakalama', 'Düğüm') : t(x[1]), kbd: x[0], act: { type: 'input', text: x[0] } })),
  };
}

/**
 * Tuval bağlam menüsü.
 * @param {'default'|'edit'|'command'} mode
 * @param {{last?: string|null, history?: string[], has?: (cmd:string)=>boolean, cmdName?: (id:string)=>string, selCount?: number, canUndo?: boolean,
 *   undoLabel?: string, canRedo?: boolean, options?: Array, pointPrompt?: boolean}} ctx
 */
export function buildCanvasMenu(mode, ctx = {}) {
  const has = ctx.has || (() => false);
  if (mode === 'command') {
    return tidy([
      { id: 'enter', label: t('Enter'), act: { type: 'enter' }, bold: true },
      { id: 'cancel', label: t('İptal'), kbd: 'Esc', act: { type: 'cancel' } },
      recentMenu('command', ctx),
      '-',
      ...(ctx.toolItems || []), // Ü3.3: aracın kendi öğeleri (sıcak tutamaç kipleri)
      '-',
      ...optionItems(ctx),
      '-',
      ctx.pointPrompt ? snapOverrideMenu() : null,
    ]);
  }
  if (mode === 'edit') {
    return tidy([
      repeatItem(ctx),
      recentMenu('edit', ctx),
      '-',
      clipboardMenu(ctx),
      isolateMenu(ctx),
      '-',
      { id: 'erase', label: t('Sil'), kbd: 'Del', act: run('ERASE') },
      { id: 'move', label: t('Taşı'), act: run('MOVE') },
      { id: 'copy', label: t('Seçimi kopyala'), act: run('COPY') },
      { id: 'scale', label: t('Ölçekle'), act: run('SCALE') },
      { id: 'rotate', label: t('Döndür'), act: run('ROTATE') },
      { id: 'draworder', label: t('Çizim sırası'), items: [
        { id: 'draworder:front', label: t('En üste getir'), act: ui('draworder:front') },
        { id: 'draworder:back', label: t('En alta gönder'), act: ui('draworder:back') },
      ] },
      { id: 'group', label: t('Grup'), items: [
        { id: 'group:make', label: t('Grup'), act: run('GROUP'), disabled: !has('GROUP') },
        { id: 'group:ungroup', label: t('Grubu çöz'), act: run('UNGROUP'), disabled: !has('UNGROUP') },
      ] },
      '-',
      { id: 'addselected', label: t('Seçileni ekle'), act: run('ADDSELECTED'), disabled: (ctx.selCount | 0) !== 1 || !has('ADDSELECTED') },
      { id: 'selectsimilar', label: t('Benzerini seç'), act: run('SELECTSIMILAR'), disabled: !has('SELECTSIMILAR') },
      { id: 'deselect', label: t('Tümünün seçimini kaldır'), act: ui('deselect') },
      '-',
      ...toolsTail(ctx),
      '-',
      { id: 'properties', label: t('Özellikler'), kbd: 'Ctrl+1', act: ui('properties') },
      { id: 'qprops', label: t('Hızlı özellikler'), act: run('QPROPS'), disabled: !has('QPROPS') },
    ]);
  }
  return tidy([
    repeatItem(ctx),
    recentMenu('default', ctx),
    '-',
    clipboardMenu(ctx),
    isolateMenu(ctx),
    '-',
    ...undoItems(ctx),
    { id: 'pan', label: t('Kaydır'), act: run('PAN') },
    { id: 'zoom', label: t('Yakınlaştır'), act: run('ZOOM') },
    '-',
    ...toolsTail(ctx),
    { id: 'options', label: t('Seçenekler…'), act: run('OPTIONS'), disabled: !has('OPTIONS') },
  ]);
}

// ------------------------------------------------------------------ Seçenekler › Sağ tık özelleştirme
/**
 * SHORTCUTMENU bitlerinden pencere durumu.
 * @returns {{enabled: boolean, timed: boolean, defaultMenu: boolean, editMenu: boolean, command: 'enter'|'always'|'options'}}
 */
export function rmbFromBits(bits) {
  const b = Number(bits) | 0;
  return {
    enabled: b !== 0,
    timed: !!(b & SCM.TIMED),
    defaultMenu: !!(b & SCM.DEFAULT),
    editMenu: !!(b & SCM.EDIT),
    command: b & SCM.COMMAND ? 'always' : b & SCM.COMMAND_OPTIONS ? 'options' : 'enter',
  };
}

/** Pencere durumundan SHORTCUTMENU (enabled false → 0: her yerde Enter) */
export function bitsFromRmb(o = {}) {
  if (!o.enabled) return 0;
  let b = 0;
  if (o.timed) b |= SCM.TIMED;
  if (o.defaultMenu) b |= SCM.DEFAULT;
  if (o.editMenu) b |= SCM.EDIT;
  if (o.command === 'always') b |= SCM.COMMAND;
  else if (o.command === 'options') b |= SCM.COMMAND_OPTIONS;
  return b;
}
