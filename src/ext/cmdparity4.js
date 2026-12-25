// Komut denetimi, 4. bölüm: ADDSELECTED, FILL, QTEXT, FASTSEL (FS), NUDGE (Ctrl + ok), eksik kısa adlar ve LISP rutinlerinin
// yazdığı değişkenler. Belge: docs/features/komut-denetimi.md
import { registerCommand, registerAction, registerTool, registerMenuItem, registerInit, getHost } from '../ext-api.js';
import { SYSVARS } from '../sysvars.js';
import { t, tn } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { gv, sv } from '../cmdvars.js';
import { msg, showSel } from '../commands/util.js';
import { translate } from '../geometry.js';
import { polySelect, ptsBox, rings } from '../selectgeom.js';
import { itemMiss } from '../infline.js';
import { isMod } from '../platform.js';
import { addSelectedTool } from '../commands/addselected.js';

const run = (n) => () => getHost().editor.run(n);

// ---------------------------------------------------------------- ADDSELECTED
registerTool('addselected', addSelectedTool);
registerCommand(['ADDSELECTED', 'SECILENIEKLE'], 'addselected');
registerMenuItem({ label: t('Seçileni ekle'), kbd: 'ADDSELECTED', run: run('addselected') });

// ---------------------------------------------------------------- FILL / QTEXT
const ONOFF = [{ key: 'ON', tr: 'AÇ', id: 'on' }, { key: 'OFF', tr: 'KAPAT', id: 'off' }];
export const CP4_SETS = [ONOFF];
for (const [title, name, v, al, note] of [['FILL', 'fillcmd', 'FILLMODE', 'DOLGU', t('Dolgu kapalı: taramalar gizlenir, dolu alanlar kenar çizgisiyle çizilir (ekran ve çıktı)')], ['QTEXT', 'qtextcmd', 'QTEXTMODE', 'HIZLIYAZI', t('Hızlı yazı açık: yazılar çerçeve olarak çizilir (ekran ve çıktı)')]]) {
  registerCommand([title, al], name);
  registerTool(name, (ed) => promptTool(ed, { start(tl) {
    prompt(ed, tl, t('Kip girin'), { title, or: false, inputKind: 'keyword', keywords: ONOFF, default: gv(ed, v) ? 'on' : 'off', onKeyword: (id) => {
      const on = id === 'on' ? 1 : 0; sv(ed, v, on); ed.finishTool(on === (v === 'QTEXTMODE' ? 1 : 0) ? note : '');
    } });
  } }));
}

// ---------------------------------------------------------------- FASTSEL: gösterilen nesneye değenler
SYSVARS.define('FSMODE', { type: 'int', scope: 'session', init: 0, default: 0, values: [0, 1], desc: t('FASTSEL (0 yalnız değenler, 1 zincirleme)') });
/** Nesneye değen ya da onu kesen nesneler; chain: bulunanlara değenler de (kendisi dahildir) */
export function touching(doc, id, chain = false) {
  const got = new Set([id]), queue = [id];
  for (let q = 0; q < queue.length; q++) {
    const paths = [];
    for (const p of doc.items.get(queue[q])?.prims || []) {
      if (!doc.primVisible(p)) continue;
      for (const { r, closed } of rings(p)) {
        const path = []; for (let i = 0; i < r.length; i += 2) path.push([r[i], r[i + 1]]);
        if (path.length > 1 && closed) path.push(path[0]);
        if (path.length > 1) paths.push(path);
      }
    }
    // büyük blokta adaylar her çizgi için değil, 64 çizgilik öbek için bir kez aranır
    for (let k = 0; k < paths.length; k += 64) {
      const part = paths.slice(k, k + 64), box = ptsBox(part.flat());
      const near = [...doc.query(...box)].filter((o) => !got.has(o) && !itemMiss(doc.items.get(o), ...box)); // XLINE / RAY'in kutusu yoktur
      const view = Object.create(doc, { query: { value: () => near } });
      if (near.length) for (const path of part) for (const o of polySelect(view, path, 'fence', null, got)) { got.add(o); if (chain) queue.push(o); }
    }
  }
  return [...got];
}
registerCommand(['FASTSEL', 'FS', 'DEGENLERISEC'], 'fastsel');
registerTool('fastsel', (ed) => {
  const pre = ed.sel.size === 1 ? [...ed.sel][0] : null;
  const go = (id) => { const l = touching(ed.doc, id, gv(ed, 'FSMODE') === 1); ed.finishTool(); showSel(ed, l); msg(ed, tn('{n} nesne seçildi', l.length)); };
  return promptTool(ed, {
    start(tl) { if (pre == null) prompt(ed, tl, t('Değenleri seçilecek nesneyi gösterin'), { title: 'FASTSEL', inputKind: 'pick', onEnter: () => ed.finishTool(), onPoint: (p) => { const id = ed.hitTest(p[0], p[1], ed.tol(8)); if (id != null) go(id); else msg(ed, t('Nesne bulunamadı'), true); } }); },
    autoRun: pre != null ? () => go(pre) : null,
  });
});
registerMenuItem({ label: t('Değenleri seç'), kbd: 'FASTSEL', run: run('fastsel') });

// ---------------------------------------------------------------- NUDGE: Ctrl + ok tuşları
const DIRS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
/** Seçimi ekran doğrultusunda 2 piksel, yakalama (SNAP) açıksa yakalama aralığı kadar kaydırır. Kilitli katman atlanır. */
export function nudge(ed, dir) {
  if (ed.tool || ed.pendingCommand || !ed.sel.size) return false;
  const ids = [...ed.sel].filter((id) => { const it = ed.doc.items.get(id); return it && !ed.doc.isLocked(it); });
  if (!ids.length) { msg(ed, t('Seçilen nesneler kilitli katmanda'), true); return true; }
  const u = ed.snapMode && ed.snapUnit ? ed.snapUnit : [2 / ed.r.view.s, 2 / ed.r.view.s];
  ed.doc.transformIds(t('Taşı'), ids, translate(dir[0] * u[0], dir[1] * u[1]), false);
  ed.selectionChanged(); ed.r.request();
  if (ids.length < ed.sel.size) msg(ed, tn('{n} nesne kilitli katmanda', ed.sel.size - ids.length), true);
  return true;
}
registerInit((H) => {
  if (typeof window === 'undefined' || !H?.editor || !window.addEventListener) return;
  window.addEventListener('keydown', (e) => {
    const d = DIRS[e.key]; if (!d || !isMod(e) || e.altKey || e.shiftKey || e.defaultPrevented) return;
    const a = document.activeElement;
    if (document.querySelector?.('dialog[open]')) return;
    if (a && a !== document.body && a.id !== 'cad' && !(a.id === 'cmdInput' && !a.value)) return; // yazı alanı, palet, ağaç: tuş onlarındır
    if (nudge(H.editor, d)) e.preventDefault();
  });
});

// ---------------------------------------------------------------- kısa adlar
registerCommand(['QUICKCALCCLOSE'], 'qcclose_alias'); registerAction('qcclose_alias', (ed) => ed.run('QCCLOSE'));
registerCommand(['AI_DESELECT', 'SECIMIBIRAK'], 'deselect'); registerAction('deselect', (ed) => { ed.sel.clear(); ed.selectionChanged(); });
for (const [from, to] of [['RECTANGLE', 'RECTANG'], ['DDVIEW', 'VIEW'], ['DDINSERT', 'INSERT'], ['DDATTE', 'EATTEDIT'], ['RTPAN', 'PAN'], ['DDUNITS', 'UNITS'], ['DDGRIPS', 'OPTIONS'], ['DDSELECT', 'OPTIONS']]) {
  const n = 'alias_' + from.toLowerCase(); registerCommand([from], n); registerAction(n, (ed) => ed.run(to));
}

// ---------------------------------------------------------------- yalnız değer: LISP / betik uyumluluğu
const compat = (n, type, init, values, desc) => { if (!SYSVARS.has(n)) SYSVARS.define(n, { type, scope: 'session', init, default: init, ...(values ? { values } : {}), desc: t('{desc} — LISP / betik uyumluluğu için saklanır, davranışı değiştirmez', { desc }) }); };
export const VALUE_ONLY = ['PLINETYPE', 'SPLFRAME', 'SORTENTS', 'UCSFOLLOW', 'TEXTEVAL', 'ISAVEPERCENT', 'WHIPARC', 'ACADLSPASDOC', 'COORDS', 'AUDITCTL', 'DWGCHECK', 'XLOADCTL', 'DEMANDLOAD', 'RASTERPREVIEW', 'TREEDEPTH', 'INDEXCTL'];
compat('PLINETYPE', 'int', 2, [0, 1, 2], t('Polyline biçimi (her zaman hafif polyline)'));
compat('SPLFRAME', 'int', 0, [0, 1], t('Spline denetim çokgeni gösterimi'));
compat('SORTENTS', 'int', 127, null, t('Çizim sırası kullanımı'));
compat('UCSFOLLOW', 'int', 0, [0, 1], t('UCS değişince plan görünümü'));
compat('TEXTEVAL', 'int', 0, [0, 1], t('Yazı isteminde LISP değerlendirme'));
compat('ISAVEPERCENT', 'int', 50, null, t('Artımlı kayıt oranı'));
compat('WHIPARC', 'int', 0, [0, 1], t('Yay gösterim düzgünlüğü'));
compat('ACADLSPASDOC', 'int', 0, [0, 1], t('acad.lsp her çizimde yüklensin'));
compat('COORDS', 'int', 1, [0, 1, 2, 3], t('Koordinat göstergesi'));
compat('AUDITCTL', 'int', 0, [0, 1], t('AUDIT rapor dosyası'));
compat('DWGCHECK', 'int', 1, null, t('Açılışta dosya denetimi'));
compat('XLOADCTL', 'int', 2, [0, 1, 2], t('Dış başvuru isteğe bağlı yükleme'));
compat('DEMANDLOAD', 'int', 3, [0, 1, 2, 3], t('Eklenti isteğe bağlı yükleme'));
compat('RASTERPREVIEW', 'int', 1, [0, 1], t('Dosya önizleme resmi'));
compat('TREEDEPTH', 'int', 3020, null, t('Uzamsal dizin derinliği'));
compat('INDEXCTL', 'int', 0, [0, 1, 2, 3], t('Katman ve uzamsal dizin kaydı'));
