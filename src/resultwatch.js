// Saklanan denetim sonucunun eskidiğini izler: çizimde (model ya da pafta) yapılan her işlem, geri al / yinele ve pano projesindeki her
// değişiklik sonucu eskitir. Tam denetim yeniden çalıştırılmaz. Kullanan: src/ext/precheck.js, src/ext/revimpact.js, src/ui/studytab.js (test: tests/tam16c-*.test.js)
import { registerCommitHook, registerInit, onActiveDoc, getHost } from './ext-api.js';
import { projectSig } from './tabs/projects.js';

export const projSig = () => { try { const p = getHost()?.project?.(); return projectSig(p?.ext ? { ...p, ext: { ...p.ext, rules: undefined } } : p); } catch { return ''; } }; // ext.rules: yok sayma listesi, denetim girdisi değil
/** Proje kaydını dinleyen saklı sonuçlar (src/ext/rules.js rulesProject çağırır) */
export const projectSaved = new Set();

/**
 * @param {() => void} [onStale] sonuç eskiyince bir kez çağrılır
 * @param {() => any} [inputs] sonucu belirleyen öbür girdiler (profil, yok saymalar…); yalnız stale() sorulunca karşılaştırılır
 * @param {{uses?: (op: object) => boolean, sig?: () => string}} [o] uses: çizim adımı sonucu etkiler mi (yoksa her adım); sig: proje imzası (yoksa bütün proje)
 * @returns {{arm: (doc: object|null) => void, stale: () => boolean}} arm: sonuç şimdi, bu belgeyle üretildi (null: izleme)
 */
export function resultWatch(onStale, inputs = () => null, { uses = () => true, sig = projSig } = {}) {
  let doc = null, old = false, proj = '', rest = '';
  const mark = () => { if (!doc || old) return; old = true; try { onStale?.(); } catch (err) { console.warn('Eski sonuç uyarısı', err); } };
  const project = () => { if (doc && !old && sig() !== proj) mark(); };
  const mine = (d) => !!doc && (d === doc || d?._model === doc);
  // quiet: yalnız pano projesini ya da UCS'yi taşıyan adım (src/sidestate.js); proje imzasıyla ayrıca karşılaştırılır
  registerCommitHook(({ doc: d, op }) => { if (!mine(d) || op?.hooks?.quiet) return; if (uses(op)) mark(); else check(); });
  registerInit((H) => onActiveDoc((kind, info, d) => { if (kind === 'change' && !info?.switch && mine(d)) queueMicrotask(check); }, H));
  projectSaved.add(project);
  const check = () => { if (doc && !old && (sig() !== proj || JSON.stringify(inputs()) !== rest)) mark(); };
  return {
    arm(d) { doc = d; old = false; if (d) { proj = sig(); rest = JSON.stringify(inputs()); } },
    stale() { check(); return old; },
  };
}
