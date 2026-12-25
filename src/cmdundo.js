// Komut = tek geri alma adımı (AutoCAD: LINE ile çizilen on parça, OFFSET/TRIM/COPY'nin yinelenen sonuçları tek U ile
// geri alınır). Komut sürerken adımlar ayrı durur (komut içi "Geri al" onları tek tek kullanır); komut bitince ya da Esc ile
// kesilince birleştirilir. Yalnız araç açan komutlar izlenir: panel açan komuttan sonraki bağımsız tutamaç / özellik
// düzenlemeleri birleşmez. Editor kancaları: run() → beginCommandUndo, finishTool()/cancel() → endCommandUndo.
import { mergeSince } from './undomem.js';

export function beginCommandUndo(ed) {
  const doc = ed.doc, st = doc?.undoStack;
  ed._cmdUndo = Array.isArray(st) ? { doc, stack: st, top: st.at(-1) } : null;
}

export function endCommandUndo(ed) {
  const u = ed._cmdUndo;
  if (!u) return;
  ed._cmdUndo = null;
  mergeSince(u.doc, u.stack, u.top);
}

/** Ctrl+Z: "Geri al" seçeneği olan istemde (ÇİZGİ, POLYLINE, ÖTELE…) komutu kesmeden son adımı, boşta son komutu geri alır */
export function undoKey(ed) {
  const o = ed.tool && ed.promptOptions().find((x) => x.kw?.id === 'undo');
  if (o) ed.chooseKeyword(o.submit); else ed.run('U');
}
