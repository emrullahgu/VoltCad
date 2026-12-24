// Ü5.5 — Tuval imleci (AutoCAD): nokta isteminde artı, nesne seçiminde seçim kutusu, boşta ikisi birden.
// CURSORSIZE (ekranın yüzdesi), PICKBOX (yarı boy, piksel), CURSORTYPE 1: işletim sistemi oku. Çizim kaplamasında çalışır.
import { SYSVARS } from '../sysvars.js';
import { aidAxes } from '../draftframe.js';
import './sysvars.js';

/**
 * Hangi parçalar çizilecek? Saf karar.
 * @param {{tool: boolean, pan: boolean, selecting: boolean, mouse: boolean, arrow: boolean}} s mouse: son işaretçi fare / kalem
 */
export function cursorParts({ tool, pan, selecting, mouse, arrow }) {
  if (pan) return { cross: false, box: false };
  if (selecting) return { cross: false, box: mouse }; // CURSORTYPE yalnız artıyı etkiler
  if (tool) return { cross: !(mouse && arrow), box: false }; // komut sürerken artı dokunmatikte de görünür
  return { cross: mouse && !arrow, box: mouse && !arrow };
}
/** Artı kolunun yarı uzunluğu (piksel); 100: tam ekran */
export const crossHalf = (size, W, H) => (size >= 100 ? 2 * Math.hypot(W, H) : Math.max(4, (size / 100) * Math.max(W, H)));

export function drawCursor(ctx, r, ed, selecting) {
  if (!ed.cursorScreen) return;
  const parts = cursorParts({
    tool: !!ed.tool, pan: ed.tool?.name === 'pan' || ed.drag?.kind === 'pan' || !!ed.app?.spaceDown, selecting: !!selecting,
    mouse: ed.pointerKind === 'mouse' || ed.pointerKind === 'pen', arrow: SYSVARS.get('CURSORTYPE') === 1,
  });
  if (!parts.cross && !parts.box) return;
  const [x0, y0] = parts.cross && ed.tool && !ed.snap?.far ? r.toScreen(ed.cursor[0], ed.cursor[1]) : ed.cursorScreen;
  const x = Math.round(x0) + 0.5, y = Math.round(y0) + 0.5;
  const b = SYSVARS.get('PICKBOX') ?? 3;
  ctx.save();
  ctx.setLineDash([]); ctx.lineWidth = 1;
  ctx.strokeStyle = r.colors?.cursor || (r.darkBg ? 'rgba(255,255,255,.8)' : 'rgba(0,0,0,.75)');
  ctx.beginPath();
  if (parts.box && b > 0) ctx.rect(x - b, y - b, 2 * b, 2 * b);
  if (parts.cross) {
    const L = crossHalf(SYSVARS.get('CURSORSIZE') ?? 5, r.W, r.H), g = parts.box ? b : 0, [a, b2] = aidAxes({ ucs: r.ucs, snapStyl: ed.snapStyl, isoPair: ed.isoPair, snapAng: ed.snapAng }); // r6: izometrik düzlem / SNAPANG
    for (const q of [a, b2, a + Math.PI, b2 + Math.PI]) { // UCS dönükse artı da döner
      const c = Math.cos(q), s = -Math.sin(q);
      ctx.moveTo(x + c * g, y + s * g); ctx.lineTo(x + c * L, y + s * L);
    }
  }
  ctx.stroke();
  ctx.restore();
}
