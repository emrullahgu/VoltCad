// Çok belgeli (model + paftalar) tek işlem: her belgenin değişiklikleri KENDİ commit hattından geçer (geri alma yığını,
// işlem kancaları, UID damgası, commit bildirimi / işlem günlüğü). Geçerli belgedeki adım "öncü"dür: geri alındığında
// öteki belgelerdeki bağlı adımlar da geri alınır — ancak yalnız o belgede hâlâ en üstteki adımsa (sonradan o
// belgede yapılmış bir düzenleme varsa dokunulmaz; kullanıcı o alanda ayrıca geri alabilir). DOM'suz.

const LINKED = new WeakSet(), LEFT = new WeakSet(); // bağlı adımlar; geri alınırken bir parçası öteki sekmede kalan öncü adımlar
/** Az önce geri alınan adım yarım mı kaldı: işlemin öteki sekmedeki parçası duruyor (orada sonradan iş yapıldı ya da yalnız o sekmenin parçası geri alındı) */
export const undoneHalf = (doc) => { const op = doc?.redoStack?.at(-1); return !!op && (LINKED.has(op) || LEFT.has(op)); };

/**
 * @param {object} cur  geçerli belge (öncü adım burada)
 * @param {Map<object, object[]>} per  belge → [{id, before, after}]
 * @param {string} label
 * @param {{undo?: Function, redo?: Function, journal?: object}} hooks  öncü adımın nesne dışı durum kancaları
 * @returns {{linked: number, op: object|undefined}}  öteki belgelerde açılan adım sayısı; geçerli belgenin adımı
 */
export function commitAcross(cur, per, label, hooks = {}) {
  const linked = []; // [{doc, op, undone}]
  for (const [d, ch] of per) {
    if (d === cur || !ch?.length) continue;
    d.commit(label, ch, hooks.journal ? { journal: hooks.journal } : null);
    const op = d.undoStack[d.undoStack.length - 1];
    if (op && op.label === label) { linked.push({ doc: d, op, undone: false }); LINKED.add(op); }
  }
  const own = per.get(cur) || [];
  let op = null; // commit reddedilirse geri alma kancası hemen çağrılır
  op = cur.commit(label, own, {
    ...(hooks.journal ? { journal: hooks.journal } : {}),
    undo: () => {
      for (const l of [...linked].reverse()) {
        if (l.doc.undoStack[l.doc.undoStack.length - 1] === l.op) { l.doc.undo(); l.undone = true; } else l.undone = false;
      }
      if (op) { if (linked.some((l) => !l.undone && !l.doc.redoStack.includes(l.op))) LEFT.add(op); else LEFT.delete(op); }
      hooks.undo?.();
    },
    redo: () => {
      for (const l of linked) {
        if (l.undone && l.doc.redoStack[l.doc.redoStack.length - 1] === l.op) l.doc.redo();
        l.undone = false;
      }
      hooks.redo?.();
    },
  });
  return { linked: linked.length, op };
}
