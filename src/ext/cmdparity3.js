// Komut denetimi, 3. bölüm: COPYM, MOCORO, EXTRIM, SPLINEDIT, -ARRAY, MULTIPLE, UCSICON, DXFIN, DXFOUT, IMPORT ve sistem değişkenleri
// UCSICON, THICKNESS, ELEVATION, WIPEOUTFRAME. Belge: docs/features/komut-denetimi.md
import { registerCommand, registerAction, registerTool, registerMenuItem, getHost } from '../ext-api.js';
import { SYSVARS } from '../sysvars.js';
import { t } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { gv, sv } from '../cmdvars.js';
import { msg } from '../commands/util.js';
import { copymTool, mocoroTool, extrimTool, classicArrayTool } from '../commands/express2.js';
import { splineditTool } from '../commands/splinedit.js';
import { setWipeoutFrames, frameDefault } from './geomtools.js';

const tools = [
  [['COPYM', 'COKLUKOPYA'], 'copym', copymTool, t('Çoklu kopya (Böl / Ölç / Yinele)')], [['MOCORO', 'TASIKOPYADONDUR'], 'mocoro', mocoroTool, t('Taşı, kopyala, döndür, ölçekle')],
  [['EXTRIM', 'YANKIRP'], 'extrim', extrimTool, t('Kenarın bir yanını kırp')], [['SPLINEDIT', 'SPE', 'SPLINEDUZENLE'], 'splinedit', splineditTool, t('Spline düzenle')],
  [['-ARRAY', '-AR', '-DIZI'], 'arraycl', classicArrayTool, null],
];
for (const [al, name, fn, label] of tools) { registerTool(name, fn); registerCommand(al, name); if (label) registerMenuItem({ label, kbd: al[0], run: () => getHost().editor.run(name) }); }

// ---------------------------------------------------------------- MULTIPLE: komutu Esc'e kadar yineler
/**
 * Yinelenen komut bitince (araç, seçim istemi ve LISP istemi kalmayınca) yeniden başlatılır. Yalnız etkileşimli komutlar yinelenir:
 * başlatıldığında istem göstermeyen komut (pencere, REGEN…) bir kez çalışır. Durduranlar: Esc, başka bir komut, belge değişimi.
 */
export function repeatCommand(ed, name) {
  stopRepeat(ed);
  const doc = ed.doc, own = {}, idle = () => !ed.tool && !ed.pendingCommand && !ed.lispSelect;
  let depth = 0, due = false, starting = false;
  const S = ed._multiple = { name, stop() { if (ed._multiple !== S) return; ed._multiple = null; for (const [k, f] of Object.entries(own)) if (f) ed[k] = f; else delete ed[k]; } };
  const start = () => {
    due = false;
    if (ed._multiple !== S) return;
    if (ed.doc !== doc) { S.stop(); return; }
    starting = true;
    try { ed.run(name); } finally { starting = false; }
    ed.lastCommand = name;
    if (idle()) S.stop();
  };
  const settle = () => { if (due || starting || depth || ed._multiple !== S || !idle()) return; due = true; queueMicrotask(() => { if (due && idle()) start(); due = false; }); };
  const wrap = (k, fn) => { own[k] = Object.hasOwn(ed, k) ? ed[k] : null; const base = ed[k].bind(ed); ed[k] = (...a) => fn(base, a); };
  const nest = (base, a) => { depth++; try { return base(...a); } finally { depth--; settle(); } };
  wrap('finishTool', nest); wrap('enter', nest);
  wrap('input', (base, a) => { if (due && idle()) start(); return nest(base, a); }); // betik: sıradaki belirteç yinelenen komutundur
  wrap('cancel', (base, a) => { if (!a[0]) S.stop(); return base(...a); });
  wrap('run', (base, a) => { if (!starting && !depth) S.stop(); return base(...a); });
  start();
}
export const stopRepeat = (ed) => ed._multiple?.stop();
registerCommand(['MULTIPLE', 'COKLU'], 'multiple');
registerTool('multiple', (ed) => promptTool(ed, { start(tl) {
  prompt(ed, tl, t('Yinelenecek komutun adını girin'), { title: 'MULTIPLE', inputKind: 'string', onEnter: () => ed.finishTool(), onValue: (s) => {
    const n = String(s).trim();
    ed.finishTool();
    if (n && !/^[._'-]*(MULTIPLE|COKLU)$/i.test(n)) repeatCommand(ed, n);
    return true;
  } });
} }));

// ---------------------------------------------------------------- UCSICON
SYSVARS.define('UCSICON', { type: 'int', scope: 'registry', init: 3, values: [0, 1, 2, 3], desc: t('UCS simgesi (1 görünür, +2 olabiliyorsa orijinde)'), onChange: () => getHost()?.editor?.r?.requestOverlay?.() });
const UI = { on: { key: 'ON', tr: 'AÇ', id: 'on' }, off: { key: 'OFF', tr: 'KAPAT', id: 'off' }, noorigin: { key: 'Noorigin', tr: 'Köşede' }, origin: { key: 'ORigin', tr: 'ORijinde' } };
export const CP3_SETS = [[UI.on, UI.off, UI.noorigin, UI.origin], [{ key: 'Pdf', tr: 'Pdf' }, { key: 'Dxf', en: 'Dxf / dwg', tr: 'Dxf / dwg' }, { key: 'Ifc', tr: 'Ifc' }]];
registerCommand(['UCSICON', 'UCSSIMGE'], 'ucsicon');
registerTool('ucsicon', (ed) => promptTool(ed, { start(tl) {
  const v = gv(ed, 'UCSICON');
  prompt(ed, tl, t('Bir seçenek girin'), { title: 'UCSICON', or: false, inputKind: 'keyword', keywords: CP3_SETS[0], default: v & 1 ? 'on' : 'off', onKeyword: (id) => {
    sv(ed, 'UCSICON', { on: v | 1, off: v & ~1, origin: v | 2, noorigin: v & ~2 }[id]); ed.finishTool(); ed.r.requestOverlay?.();
  } });
} }));

// ---------------------------------------------------------------- DXFIN / DXFOUT / IMPORT
registerCommand(['DXFIN'], 'fileopen');
registerCommand(['DXFOUT', 'DXFYAZ'], 'dxfout');
registerAction('dxfout', (ed, app) => { const s = (app || getHost()?.app)?.fileOps?.saver; if (!s) { msg(ed, t('Bu ortamda dosya işlemi yok.'), true); return undefined; } return s.exportCopy('dxf2004'); });
registerCommand(['IMPORT', 'IMP', 'ICEAKTAR'], 'importcmd');
registerTool('importcmd', (ed) => promptTool(ed, { start(tl) {
  prompt(ed, tl, t('İçe aktarılacak dosya türünü girin'), { title: 'IMPORT', inputKind: 'keyword', keywords: CP3_SETS[1], default: 'pdf', onKeyword: (id) => { ed.finishTool(); ed.run({ pdf: 'PDFICEAKTAR', dxf: 'OPEN', ifc: 'IFCAL' }[id]); } });
} }));

// ---------------------------------------------------------------- WIPEOUTFRAME (çizimdeki bütün maskeler; geri alınabilir)
SYSVARS.define('WIPEOUTFRAME', {
  type: 'int', scope: 'session', init: 1, default: 1, values: [0, 1], desc: t('Maske (WIPEOUT) çerçeveleri (0 gizli, 1 görünür ve yazdırılır)'),
  get: (c) => { const d = c?.editor?.doc || c?.doc; return d ? (frameDefault(d) ? 1 : 0) : undefined; },
  set: (v, c) => { const d = c?.editor?.doc || c?.doc; if (d) setWipeoutFrames(d, v === 1); },
});
