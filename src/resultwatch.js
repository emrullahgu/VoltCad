// Saklanan denetim sonucunun eskidiğini izler: çizimde (model ya da pafta) yapılan her işlem, geri al / yinele ve pano projesindeki her
// değişiklik sonucu eskitir. Tam denetim yeniden çalıştırılmaz. Kullanan: src/ext/precheck.js, src/ext/revimpact.js (test: tests/tam16c-*.test.js)
import { registerCommitHook, registerInit, onActiveDoc } from './ext-api.js';
import { projSig, projectSaved } from './ext/rules.js'; // imzada yok sayma listesi (ext.rules) yoktur, ayrı izlenir

/**
 * @param {() => void} [onStale] sonuç eskiyince bir kez çağrılır
 * @param {() => any} [inputs] sonucu belirleyen öbür girdiler (profil, yok saymalar…); yalnız stale() sorulunca karşılaştırılır
 * @returns {{arm: (doc: object|null) => void, stale: () => boolean}} arm: sonuç şimdi, bu belgeyle üretildi (null: izleme)
 */
export function resultWatch(onStale, inputs = () => null) {
  let doc = null, old = false, proj = '', rest = '';
  const mark = () => { if (!doc || old) return; old = true; try { onStale?.(); } catch (err) { console.warn('Eski sonuç uyarısı', err); } };
  const project = () => { if (doc && !old && projSig() !== proj) mark(); };
  const mine = (d) => !!doc && (d === doc || d?._model === doc);
  // quiet: yalnız pano projesini ya da UCS'yi taşıyan adım (src/sidestate.js); proje imzasıyla ayrıca karşılaştırılır
  registerCommitHook(({ doc: d, op }) => { if (mine(d) && !op?.hooks?.quiet) mark(); });
  registerInit((H) => onActiveDoc((kind, info, d) => { if (kind === 'change' && !info?.switch && mine(d)) queueMicrotask(check); }, H));
  projectSaved.add(project);
  const check = () => { if (doc && !old && (projSig() !== proj || JSON.stringify(inputs()) !== rest)) mark(); };
  return {
    arm(d) { doc = d; old = false; if (d) { proj = projSig(); rest = JSON.stringify(inputs()); } },
    stale() { check(); return old; },
  };
}
