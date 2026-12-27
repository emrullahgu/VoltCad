// Komut = tek geri alma adımı (AutoCAD: LINE ile çizilen on parça, OFFSET/TRIM/COPY'nin yinelenen sonuçları tek U ile
// geri alınır). Komut sürerken adımlar ayrı durur (komut içi "Geri al" onları tek tek kullanır); komut bitince ya da Esc ile
// kesilince birleştirilir. Yalnız araç açan komutlar izlenir: panel açan komuttan sonraki bağımsız tutamaç / özellik
// düzenlemeleri birleşmez. Editor kancaları: run() → beginCommandUndo, finishTool()/cancel() → endCommandUndo.
import { mergeSince, holdSteps, releaseSteps } from './undomem.js';
import { registry as EXT } from './ext-api.js';
import * as SEL from './selection.js';
import * as SO from './selectobj.js';
import { softRequest } from './render/surface.js';
import { t } from './i18n.js';

export function beginCommandUndo(ed) {
  const doc = ed.doc, st = doc?.undoStack;
  if (ed._cmdUndo) releaseSteps(ed._cmdUndo.doc);
  if (Array.isArray(st)) holdSteps(doc);
  ed._cmdUndo = Array.isArray(st) ? { doc, stack: st, top: st.at(-1) } : null;
}

export function endCommandUndo(ed) {
  const u = ed._cmdUndo;
  if (!u) return;
  ed._cmdUndo = null;
  if (u.doc.undoStack === u.stack) EXT.sideState?.settle(u.doc); // komutun açtığı katman, değiştirdiği değişken: aynı adım
  mergeSince(u.doc, u.stack, u.top);
  releaseSteps(u.doc);
}

/**
 * Ctrl+Z ve Geri al düğmeleri. AutoCAD'de ikisi de etkin isteme "_U" yazmaktır: komut sürerken yalnız o komutun son adımı geri
 * alınır, komuttan önceki çizime dokunulmaz ve komut kesilmez. Sıra: açık seçim penceresi / alt istem bırakılır → istemin
 * "Geri al" seçeneği (seçim isteminde son seçim) → aracın undoStep() işlevi (seçeneği istem API'siyle vermeyen araçlar; false: geri alınacak adım yok) → ileti.
 * Boşta son komutu geri alır.
 */
export function undoKey(ed) {
  const picking = SO.isSelecting(ed) || !ed.tool;
  if (picking && SEL.windowActive(ed)) { SEL.dropWindow(ed); softRequest(ed.r); return; }
  if (!ed.tool && !SO.currentSpec(ed)) { ed.run('U'); return; }
  const o = ed.promptOptions().find((x) => x.kw?.id === 'undo');
  if (o) { ed.chooseKeyword(o.submit); return; }
  if (picking && SO.dropMethod(ed)) { softRequest(ed.r); return; }
  const tool = ed.tool;
  if (tool?.undoStep && tool.undoStep() !== false) { softRequest(ed.r); return; }
  if (tool && !tool.onPoint && !tool.onValue) { // girdi beklemeyen araç (KAYDIR)
    if (ed.transStack?.length) { ed.finishTool(); undoKey(ed); } else ed.run('U'); // şeffaf 'P: biter, dış komutun son adımı alınır
    return;
  }
  ed.app.message?.(t('Bu istemde geri alınacak adım yok. Önceki komutları geri almak için önce komutu bitirin.'), true);
}
/** Ctrl+Y ve Yinele düğmeleri: komut sürerken önceki çizim yinelenmez ve komut kesilmez (AutoCAD: YİNELE komut isteminde çalışır) */
export function redoKey(ed) {
  if (SO.isSelecting(ed) || ed.tool?.onPoint || ed.tool?.onValue || ed.transStack?.length) { ed.app.message?.(t('Komut sürerken yinelenemez. Önce komutu bitirin.'), true); return; }
  ed.run('redo');
}
/** Düğme, menü ve dokunmatik komutları: "U" ve "REDO" Ctrl+Z ve Ctrl+Y ile aynı işi yapar, ötekiler olduğu gibi çalışır */
export function runButton(ed, cmd) { if (/^(U|undo)$/.test(cmd)) undoKey(ed); else if (/^redo$/i.test(cmd)) redoKey(ed); else ed.run(cmd); }
