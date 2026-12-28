// Çapraz kontrolü pencereyi dondurmadan çalıştırır: çizim kısa dilimlerle düz listeye çevrilir, okuma ve karşılaştırma işçide yapılır.
// İşçi açılamazsa aynı adımlar burada, aralarında ekrana sıra verilerek yapılır (tek adım 40.000 nesnede bir saniyeyi bulabilir). DOM yok.
import { flattenSteps } from './flatten.js';
import { checkSteps, docSteps } from './read.js';
import { readProject } from './project.js';
import { finish } from './index.js';

const SLICE = 12, PART = 3000; // ms; bir iletideki öğe sayısı
const LISTS = ['texts', 'hs', 'vs', 'inserts', 'tables'];
const pause = () => new Promise((r) => { setTimeout(r, 0); });
const openWorker = () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: 'voltcad-capraz' });

/**
 * @param {object} doc çizim
 * @param {{panels?, source?, areas?, spaces?, raw?: boolean, onProgress?: (p: {stage: 'flatten'|'read'|'plan'|'compare', done?, total?, k?, n?}) => void, makeWorker?: Function|null}} o
 * raw: karşılaştırma yapılmaz, okunan belgeler döner (read.js docSteps; CIZIMDENPANO)
 * @returns {{done: Promise<object|null>, stop: Function}} done: crossCheck sonucu (durdurulduysa null); sonucun .slice alanı: ekranın en uzun beklediği süre (ms)
 */
export function startCheck(doc, { panels = null, source = null, areas = [], spaces = null, raw: docsOnly = false, onProgress = null, makeWorker = typeof Worker === 'function' ? openWorker : null } = {}) {
  let stopped = false, worker = null, release = null, slice = 0;
  const say = (p) => { if (!stopped) onProgress?.(p); };
  const timed = (fn) => { const t0 = performance.now(), v = fn(); slice = Math.max(slice, performance.now() - t0); return v; };
  /** Üreteci dilimlerle yürütür */
  const pump = async (g) => {
    for (;;) {
      const r = timed(() => { const t0 = performance.now(); let q; do q = g.next(); while (!q.done && performance.now() - t0 < SLICE); return q; });
      if (r.done) return r.value;
      say(r.value.stage ? r.value : { stage: 'flatten', ...r.value });
      await pause();
      if (stopped) return null;
    }
  };
  const inWorker = async (flat, go) => {
    const w = makeWorker();
    worker = w;
    let settle, fail;
    const answer = new Promise((res, rej) => { settle = release = res; fail = rej; });
    answer.catch(() => {}); // parçalar gönderilirken gelen hata aşağıda beklenir
    w.onmessage = ({ data }) => { if (data.result) settle(data.result); else if (data.error) fail(Object.assign(new Error(data.error), { inside: true })); else say(data); };
    w.onerror = (ev) => { ev?.preventDefault?.(); fail(new Error(ev?.message || 'worker')); };
    w.onmessageerror = () => fail(new Error('worker'));
    for (const S of flat) {
      const head = { ...S };
      for (const k of LISTS) head[k] = [];
      w.postMessage({ head });
      for (const key of LISTS) {
        for (let i = 0; i < S[key].length; i += PART) {
          timed(() => w.postMessage({ key, items: S[key].slice(i, i + PART) }));
          await pause();
          if (stopped) return null;
        }
      }
    }
    w.postMessage({ go });
    return answer;
  };
  const work = async () => {
    await pause(); // çağıran önce "çalışıyor" durumunu göstersin
    if (stopped) return null;
    const flat = await pump(flattenSteps(doc, spaces));
    if (stopped) return null;
    const go = { project: panels ? timed(() => readProject(panels, source)) : [], areas, ...(docsOnly ? { raw: true } : {}) };
    let raw = null;
    if (makeWorker) {
      try { raw = await inWorker(flat, go); } catch (err) { if (err.inside) throw err; if (!stopped) console.warn('Çapraz kontrol işçisi açılamadı', err); } finally { worker?.terminate(); worker = null; }
    }
    if (stopped) return null;
    raw ??= await pump((docsOnly ? docSteps : checkSteps)(flat, go));
    if (stopped || !raw) return null;
    const res = docsOnly ? raw : timed(() => finish(raw));
    res.slice = slice;
    return res;
  };
  const stop = () => { stopped = true; worker?.terminate(); worker = null; release?.(null); };
  return { done: work(), stop };
}
