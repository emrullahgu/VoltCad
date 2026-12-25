// Dosyadan gelen eğri derecesi, de Boor hesabında hem ayırma boyunu hem karesel iş yükünü belirler.
// .vcad'de sınırı aşan proje, belgeye dokunulmadan reddedilir. DWG / DXF'te yalnız o nesne ayıklanıp bildirilir (dropOverLimit):
// tek rakamı bozulmuş bir eğri yüzünden bütün çizim (KURTAR ile bile) açılamaz kalmasın.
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

/** DWG / DXF: sınırı aşan eğri ve taramaları çıkar @returns {number} çıkarılan nesne sayısı (model uzayı bloğunda da duran nesne bir kez) */
export function dropOverLimit(drawing) {
  const bad = new Set();
  const ok = (e) => {
    if (e?.type !== 'SPLINE' && e?.type !== 'HATCH') return true;
    try { checkDrawingLimits({ entities: [e] }); return true; } catch { bad.add(e.handle ?? e); return false; }
  };
  for (const o of [drawing, ...(drawing.blocks || [])]) if (o.entities?.some((e) => !ok(e))) o.entities = o.entities.filter(ok);
  return bad.size;
}
