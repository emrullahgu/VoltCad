// 3B görünüm komutları (docs/features/model3d.md): VPOINT (hazır görünüş ya da bakış doğrultusu), HIDE (gizli çizgi stili),
// SHADEMODE / VISUALSTYLES (VSCURRENT ile aynı). Çizim değişince açık 3B görünüm kamerası bozulmadan yenilenir.
import { registerCommand, registerTool, registerMenuItem, registerView3DAddon, registerCommitHook, getHost } from '../ext-api.js';
import { prompt, promptTool } from '../prompt.js';
import { t } from '../i18n.js';

let viewer = null, timer = 0, told = null;
/** Bu süreden uzun kurulan modelde kendiliğinden yenileme yapılmaz ("Yenile" düğmesi kullanılır) */
export const AUTO_LIMIT_MS = 1500;
registerView3DAddon((v) => { viewer = v; return {}; });

/** Değişiklikten sonra beklenecek süre (ms); null: kendiliğinden yenileme yok */
export const refreshDelay = (ms) => (ms > AUTO_LIMIT_MS ? null : Math.max(120, Math.min(1000, ms * 2)));
registerCommitHook(({ doc }) => {
  // süre görüntüleyicinin son kurulumundan okunur: başka (küçük) çizim açılınca ya da "Yenile" kısa sürünce yenileme geri gelir
  const H = getHost(), d = refreshDelay(viewer?.buildMs || 0);
  if (!viewer || !H?.editor?.app?.in3D || viewer.doc !== doc) return;
  clearTimeout(timer);
  if (d == null) {
    if (told !== doc) H.editor.app.message?.(t('3B model büyük: değişiklikler kendiliğinden çizilmeyecek, "Yenile" düğmesini kullanın'));
    told = doc;
    return;
  }
  told = null;
  timer = setTimeout(() => {
    if (!H.editor.app.in3D || viewer.doc !== doc) return;
    try { viewer.refresh(doc); } catch (err) { console.error(err); }
  }, d);
});

async function open3D(ed, fn) {
  ed.finishTool();
  if (!ed.app.in3D) await ed.app.toggle3D?.(true);
  if (viewer && ed.app.in3D) fn(viewer); else ed.app.message(t('3B görünüm açılamadı'), true);
}

export const KW_VIEWS = [
  { key: 'Top', tr: 'Üst', id: 'top' }, { key: 'BOttom', tr: 'Alt', id: 'bottom' }, { key: 'Front', tr: 'ÖN', id: 'front' }, { key: 'BAck', tr: 'ARka', id: 'back' },
  { key: 'Left', tr: 'SOl', id: 'left' }, { key: 'Right', tr: 'SAğ', id: 'right' }, { key: 'SW', en: 'SW isometric', tr: 'GB', id: 'iso' }, { key: 'SE', en: 'SE isometric', tr: 'GD', id: 'isoSE' },
  { key: 'NE', en: 'NE isometric', tr: 'KD', id: 'isoNE' }, { key: 'NW', en: 'NW isometric', tr: 'KB', id: 'isoNW' },
];
registerCommand(['VPOINT', 'DDVPOINT', '3BGORUNUS', '3BGÖRÜNÜŞ'], 'vpoint3d');
registerTool('vpoint3d', (ed) => promptTool(ed, {
  start(tl) {
    prompt(ed, tl, t('Bakış doğrultusunu belirtin (x,y,z)'), {
      title: 'VPOINT', keywords: KW_VIEWS, default: 'iso', onKeyword: (k) => { open3D(ed, (v) => v.view(k)); },
      onPoint: (p) => {
        if (!(p.length > 2) || !(Math.hypot(p[0], p[1], p[2]) > 0)) { ed.app.message(t('Bakış doğrultusu üç bileşenle yazılır (ör. 1,-1,1)'), true); return; }
        open3D(ed, (v) => v.view([p[0], p[1], p[2]]));
      },
    });
  },
}));
registerCommand(['HIDE', 'GIZLE3B', 'GİZLE3B'], 'hide3d');
registerTool('hide3d', (ed) => {
  const tl = { prompt: 'HIDE' };
  queueMicrotask(() => { if (ed.tool === tl) open3D(ed, (v) => { v.setStyle('hidden'); ed.app.message(t('3B: gizli çizgiler kapalı (VSCURRENT ile değiştirilir)')); }); });
  return tl;
});
registerCommand(['SHADEMODE', 'VISUALSTYLES', '-VISUALSTYLES'], 'm3dVs');
registerMenuItem({ label: t('3B: Hazır görünüşler (VPOINT)'), kbd: 'VPOINT', run: () => getHost().editor.run('VPOINT') });
registerMenuItem({ label: t('3B: Gizli çizgi görünümü (HIDE)'), kbd: 'HIDE', run: () => getHost().editor.run('HIDE') });
