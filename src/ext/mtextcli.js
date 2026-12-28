// -MTEXT: çok satırlı yazı, metin komut satırından (AutoCAD: her Enter bir paragraf, boş Enter bitirir)
import { registerCommand, registerTool } from '../ext-api.js';
import { prompt, promptTool } from '../prompt.js';
import { askMtextCorner, newMtextOpts, mtextFields } from '../text/mtextopts.js';
import { currentTextStyle, currentStyleRec } from '../text/curstyle.js';
import { t } from '../i18n.js';

registerCommand(['-MTEXT', '-T', '-MT', '-COKYAZI'], 'mtextcl');
registerTool('mtextcl', (ed) => {
  const title = t('ÇOK SATIRLI YAZI'), o = newMtextOpts(), lines = [];
  let tl, c1 = null, box = null;
  const text = () => prompt(ed, tl, t('Yazı (boş Enter: bitir)'), { title: 'MTEXT', inputKind: 'string', spaces: true, onValue: (v) => { lines.push(v); text(); return true; }, onEnter: () => { done(); return true; } });
  function done() {
    if (!lines.length) { ed.finishTool(); return; }
    const height = o.height || (o.style ? ed.doc.textStyles?.get(o.style.toUpperCase()) : currentStyleRec(ed.doc))?.fixedHeight || ed.defaultTextHeight();
    // yazılan biçim kodları (\P, \H…) AutoCAD'deki gibi geçerlidir
    const e = { type: 'MTEXT', ...ed.newEntityProps(), insertionPoint: { x: box.x, y: box.y, z: 0 }, textHeight: height, rectWidth: box.width, attachmentPoint: 1, text: lines.join('\\P'), rotation: ed.ucs?.a || 0, styleName: currentTextStyle(ed.doc), lineSpacing: 1, ...mtextFields(o) };
    ed.app.textHeight = height;
    ed.doc.addEntities(t('Çok satırlı yazı'), [e]);
    ed.finishTool(t('Çok satırlı yazı eklendi'));
  }
  return promptTool(ed, {
    base: () => (box ? null : c1),
    preview(ctx, r, c) {
      if (!c1 || box || !c) return;
      const [x0, y0] = r.toScreen(c1[0], c1[1]), [x1, y1] = r.toScreen(c[0], c[1]);
      ctx.save(); ctx.strokeStyle = 'rgba(47,124,246,.9)'; ctx.setLineDash([5, 4]); ctx.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); ctx.restore();
    },
    start(tt) { tl = tt; prompt(ed, tl, t('İlk köşeyi belirtin'), { title, onPoint: (p) => { c1 = p; askMtextCorner(ed, tl, title, p, o, (b) => { box = b; text(); }); } }); },
  });
});
