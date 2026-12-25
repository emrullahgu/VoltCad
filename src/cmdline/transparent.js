// Ü1.3 — şeffaf komut yığını (AutoCAD "'Z", "'P", "'CAL", "'DIST", "'LA", "'OSNAP", "'ORTHO" …). Ayrıntı: docs/features/pgp.md
//
// Çalışan bir komutun isteminde "'" önekli komut yazılınca dış komut askıya alınır (yığına konur), şeffaf komut çalışır;
// o bitince dış komut kaldığı istemden sürer ("ÇİZGİ komutu sürdürülüyor."). Şeffaf komutun istemleri ">>" ile başlar.
// Esc yalnız en üstteki şeffaf komutu iptal eder; dış komut sürer (ikinci Esc onu da iptal eder). Yeni bir komut
// (araç çubuğu) başlatılırsa yığının tamamı iptal edilir.
//
// Editor bağlantısı (src/editor.js): input() "'" önekli girdiyi runTransparent'a verir; finishTool() ve cancel()
// yığın doluyken resumeTransparent / cancelTransparent'ı çağırır. Hepsi ed.transStack üzerinde çalışır.
import { t } from '../i18n.js';
import { activeSpec } from '../prompt.js';
import { parseCommandWord } from './pgp.js';
import { SYSVARS } from '../sysvars.js';
import { restoreWindow } from '../selection.js';
import * as SO from '../selectobj.js'; // Ü3.2

/** Şeffaf çalışabilen iç komut adları (görünüm, sorgu, çizim yardımcısı, ayar). Sistem değişkeni adları (sv_*) da olur. */
export const TRANSPARENT = new Set([
  'zoom', 'zoomext', 'zoomin', 'zoomout', 'pan', 'pancl', 'redraw', 'dist', 'idpoint', 'cal', 'quickcalc',
  'layer', 'layercl', 'osnapdlg', 'osnapcmd', 'dsettingsdlg', 'orthocmd', 'snapcmd', 'gridcmd', 'units', 'unitscl',
  'properties', 'setvar', 'helpsearch', 'help', 'acadguide', 'shortcuts', 'measuregeom', 'navvcube', 'loupe', 'textstyle', 'ltypeinfo',
  // Ü5.1 paletler (src/ext/dock.js, cmdwrap.js, palettes.js): yalnız arayüzü değiştirir; kısayolları da komut sürerken çalışır
  'cleanscreenon', 'cleanscreenoff', 'cleanscreen', 'commandline', 'commandlinehide', 'hidepalettes', 'showpalettes', 'propertiesclose',
  'layerclose', 'toolpalettesclose', 'adcclose', 'qcclose', 'modules', 'dockreset', 'palettetransparency', 'palettes', 'adcenter', 'blockspalette', 'blockspaletteclose',
  'ribbon', 'ribbonclose', 'ribbonminimize', 'menubartoggle', 'keytips', 'toolbar', 'touchpalette', // Ü5.4 menü çubuğu ve şerit
]);
/** En çok iç içe şeffaf komut sayısı */
export const MAX_DEPTH = 4;

/** Komut satırı girdisi şeffaf komut sözdiziminde mi ("'Z", "'_ZOOM", "'-P", "'CAL", "'?") */
export const isTransparentInput = (str) => /^'[-_.]*(?:\?|[A-Za-z0-9$ÇĞİÖŞÜçğıöşü][-\w$ÇĞİÖŞÜçğıöşü]*)$/.test(String(str ?? '').trim());

export function isTransparentName(name) {
  const n = String(name || '');
  return TRANSPARENT.has(n) || n.startsWith('sv_') || n.startsWith('palet:');
}

/** Yığında şeffaf bir komut etkin mi (en üstteki araç dış komutlardan biri değil) */
export function transparentActive(ed) {
  const st = ed?.transStack;
  return !!(st?.length && !st.some((f) => f.tool && f.tool === ed.tool));
}

/** Komut adı (sürdürme iletisi için): istemdeki başlık ya da iç ad */
const toolTitle = (tool) => String(tool?.spec?.title || tool?.name || '').toLocaleUpperCase('tr-TR');

/** app.prompt'u bir kez sarar: şeffaf komutun istemine ">>" öneki (yapılandırılmış istemde tıklanabilir parçalar korunur) */
function installPromptPrefix(ed) {
  const app = ed.app;
  if (!app || app.__transPrompt) return;
  const orig = app.prompt;
  if (typeof orig !== 'function') return;
  app.prompt = function transPrompt(msg, spec) {
    if (typeof msg === 'string' && transparentActive(ed) && ed.tool && !msg.startsWith('>>')) {
      const pre = '>>'.repeat(ed.transStack.length);
      const s2 = spec && spec.text === msg && Array.isArray(spec.parts) ? { ...spec, text: pre + msg, parts: [{ s: pre }, ...spec.parts] } : spec;
      return orig.call(this, pre + msg, s2);
    }
    return orig.call(this, msg, spec);
  };
  app.__transPrompt = true;
}

/**
 * Şeffaf komutu çalıştırır. raw: "'Z", "'_ZOOM", "'CAL" … Dönüş: true (girdi işlendi).
 * resolve(raw): iç komut adı (Editor.run ile aynı çözüm; test için verilebilir).
 */
export function runTransparent(ed, raw, resolve) {
  const pw = parseCommandWord(raw);
  const app = ed.app;
  const name = resolve ? resolve(pw.word) : pw.word;
  if (!isTransparentName(name) && !SYSVARS.has(pw.up)) { app.message?.(t('** Bu komut şeffaf olarak kullanılamaz **'), true); return true; }
  ed.transStack ||= [];
  if (ed.transStack.length >= MAX_DEPTH) { app.message?.(t('** Şeffaf komutlar en çok {n} düzey iç içe kullanılabilir **', { n: MAX_DEPTH }), true); return true; }
  installPromptPrefix(ed);
  // pending: TAŞI/KOPYALA… "Nesneleri seçin:" istemi; lispSelect: LISP ssget seçimi (Enter şeffaf komuta gitsin)
  const frame = { tool: ed.tool, pending: ed.pendingCommand || null, lispSelect: ed.lispSelect || null, lastCommand: ed.lastCommand, selWin: ed.selWin || null, ss: ed.ss || null };
  ed.transStack.push(frame);
  const depth = ed.transStack.length;
  ed.tool = null; // run() dış komutu iptal etmesin
  ed.pendingCommand = null;
  ed.lispSelect = null;
  ed.ss = null; // Ü3.2: seçim oturumu (kip, Undo, süren çit/çokgen) askıda
  ed.selWin = null; // Ü3.1: açık seçim penceresi askıda (karşı köşe şeffaf komuttan sonra verilir)
  ed._transRun = true;
  try { ed.run(pw.word); } finally { ed._transRun = false; }
  ed.lastCommand = frame.lastCommand; // şeffaf komut "son komut" olmaz (Enter dış komutu tekrarlar)
  if (ed.transStack.length < depth) return true; // çalışırken zaten sürdürüldü
  if (!ed.tool || ed.tool === frame.tool) { resumeTransparent(ed, null, { quiet: true }); return true; } // anında biten (ORTHO, diyalog)
  ed.tool._transparent = depth;
  ed.setPrompt?.(ed.tool.prompt); // ">>" önekiyle yeniden göster
  return true;
}

/**
 * Şeffaf komut bitti: dış komut kaldığı yerden sürer. Dönüş: true (bir düzey geri dönüldü).
 * msg: şeffaf komutun bitiş iletisi (önce gösterilir).
 */
export function resumeTransparent(ed, msg = null, { quiet = false } = {}) {
  const st = ed.transStack;
  if (!st?.length) return false;
  const f = st.pop();
  const app = ed.app;
  if (msg) app.message?.(msg);
  ed.tool = f.tool || null;
  ed.pendingCommand = f.pending;
  ed.lispSelect = f.lispSelect || null;
  ed.ss = f.ss || null;
  if (ed.tool) {
    app.onTool?.(ed.tool.name);
    app.prompt?.(ed.tool.prompt, activeSpec(ed.tool));
    if (!quiet) app.message?.(t('{cmd} komutu sürdürülüyor.', { cmd: toolTitle(ed.tool) }));
  } else {
    app.onTool?.(null);
    SO.showPrompt(ed);
    restoreWindow(ed, f.selWin);
  }
  if (ed.tool && SO.isSelecting(ed)) { SO.showPrompt(ed); restoreWindow(ed, f.selWin); }
  ed.r?.request?.();
  return true;
}

/**
 * Esc (silent=false): yalnız en üstteki şeffaf komut iptal edilir, dış komut sürer → true.
 * Yeni komut başlarken (silent=true): bütün yığın iptal edilir → false (Editor.cancel olağan işine devam eder).
 */
export function cancelTransparent(ed, silent = false) {
  const st = ed.transStack;
  if (!st?.length) return false;
  if (!silent) {
    SO.abort(ed);
    try { ed.tool?.cancel?.(); } catch { /* yok say */ }
    ed.drag = null;
    resumeTransparent(ed, null, { quiet: true });
    return true;
  }
  try { ed.tool?.cancel?.(); } catch { /* yok say */ }
  let lispSel = null;
  while (st.length) { const f = st.pop(); if (f.lispSelect) lispSel = f.lispSelect; try { f.tool?.cancel?.(); } catch { /* yok say */ } }
  ed.tool = null;
  ed.lispSelect = lispSel; // şeffaf komut yokken olduğu gibi: yeni komut LISP seçimini kapatmaz
  return false;
}
