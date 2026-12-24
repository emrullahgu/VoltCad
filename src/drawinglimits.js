// Dosyadan gelen eğri derecesi, de Boor hesabında hem ayırma boyunu hem karesel iş yükünü belirler.
// Sınırı aşan çizim, belgeye dokunulmadan ve işçi geometrisi kurulmadan reddedilir.
import { N_ } from './i18n.js';

export function checkSplineDegree(degree) {
  if (!Number.isInteger(degree) || degree < 1 || degree > 64) {
    throw new Error(N_('Eğri derecesi geçersiz ya da çok büyük. Çizim açılmadı.'));
  }
}

export function checkDrawingLimits(drawing) {
  const check = (entities) => {
    for (const e of entities || []) {
      if (e?.type === 'SPLINE') checkSplineDegree(e.degree || 3);
      if (e?.type !== 'HATCH' || !Array.isArray(e.boundaryPaths)) continue;
      for (const path of e.boundaryPaths) {
        if (!Array.isArray(path?.edges)) continue;
        for (const edge of path.edges) if (edge?.type === 4) checkSplineDegree(edge.degree || 3);
      }
    }
  };
  check(drawing.entities);
  for (const b of drawing.blocks || []) check(b.entities);
  for (const l of drawing.layouts || []) check(l.entities);
}
