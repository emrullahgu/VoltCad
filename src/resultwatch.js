// Saklanan denetim sonucunun eskidiğini izler: çizimde (model ya da pafta) yapılan her işlem, geri al / yinele ve pano projesindeki her
// değişiklik sonucu eskitir. Tam denetim yeniden çalıştırılmaz. Kullanan: src/ext/precheck.js, src/ext/revimpact.js (test: tests/tam16c-*.test.js)
import { registerCommitHook, registerInit, onActiveDoc, getHost } from './ext-api.js';
import { projSig, projectSaved } from './ext/rules.js'; // imzada yok sayma listesi (ext.rules) yoktur, ayrı izlenir

/**
 * @param {() => void} [onStale] sonuç eskiyince bir kez çağrılır
 * @param {() => any} [inputs] sonucu belirleyen öbür girdiler (profil, yok saymalar…); yalnız stale() sorulunca karşılaştırılır
 * @returns {{arm: (doc: object|null) => void, stale: () => boolean}} arm: sonuç şimdi, bu belgeyle üretildi (null: izleme)
 */
export function resultWatch(onStale, inputs = () => null) {
  let ref = null, old = false, proj = '', rest = ''; // ref: zayıf başvuru, kapatılan çizim bellekte tutulmaz
  const watched = () => ref?.deref() || null;
  // başka sekme etkinken proje ve ayarlar o sekmenindir: izlenen çizimin sonucu onlarla karşılaştırılmaz
  const active = () => { const h = getHost(), d = watched(); return !!d && (h?.modelDoc || h?.doc) === d; };
  const mark = () => { if (!watched() || old) return; old = true; try { onStale?.(); } catch (err) { console.warn('Eski sonuç uyarısı', err); } };
  const project = () => { if (!old && active() && projSig() !== proj) mark(); };
  const mine = (d) => { const w = old ? null : watched(); return !!w && (d === w || d?._model === w); };
  // quiet: yalnız pano projesini ya da UCS'yi taşıyan adım (src/sidestate.js); proje imzasıyla ayrıca karşılaştırılır
  registerCommitHook(({ doc: d, op }) => { if (mine(d) && !op?.hooks?.quiet) mark(); });
  registerInit((H) => onActiveDoc((kind, info, d) => { if (kind === 'change' && !info?.switch && mine(d)) queueMicrotask(check); }, H));
  projectSaved.add(project);
  const check = () => { if (!old && active() && (projSig() !== proj || JSON.stringify(inputs()) !== rest)) mark(); };
  return {
    arm(d) { ref = d ? new WeakRef(d) : null; old = false; if (d) { proj = projSig(); rest = JSON.stringify(inputs()); } },
    stale() { check(); return old; },
  };
}
