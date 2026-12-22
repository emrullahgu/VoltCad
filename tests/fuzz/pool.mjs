// Fuzz işçisini bekçiyle (watchdog) çalıştırır: ilerleme iletisi `hangMs` boyunca gelmezse işçi sonlandırılır ve son
// durum "hang" bulgusu olur; işçi bellek sınırını (memMb) aşarsa "oom". Bulgu sonrası kalan durumlarla devam edilebilir.
import { Worker } from 'node:worker_threads';

const WORKER = new URL('./worker.mjs', import.meta.url);

function runOnce({ target, seed, from, count, maxCaseMs, hangMs, memMb, stackMb, sendInput }) {
  return new Promise((resolve) => {
    const findings = [];
    let last = from - 1, stage = '', done = null, timer = null, settled = false;
    const w = new Worker(WORKER, { workerData: { target, seed, from, count, maxCaseMs, sendInput }, resourceLimits: { maxOldGenerationSizeMb: memMb, stackSizeMb: stackMb } });
    const finish = (extra) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (extra) findings.push(extra);
      w.terminate().catch(() => {});
      resolve({ findings, done, last });
    };
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => finish({ type: 'finding', kind: stage === 'libredwg' ? 'wasm-hang' : 'hang', i: last, message: `${hangMs} ms içinde ilerleme yok` }), hangMs); };
    arm();
    w.on('message', (m) => {
      if (m.type === 'case') { last = m.i; stage = ''; arm(); } else if (m.type === 'stage') stage = m.s;
      else if (m.type === 'finding') findings.push(m);
      else if (m.type === 'done') { done = m; finish(); }
    });
    w.on('error', (err) => finish({ type: 'finding', kind: err?.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'oom' : 'crash', i: last, message: String(err?.message || err) }));
    w.on('exit', (code) => { if (!settled) finish(done ? null : { type: 'finding', kind: 'crash', i: last, message: `işçi çıktı (kod ${code})` }); });
  });
}

/**
 * @param {{target: string, seed: number, from?: number, count: number, maxCaseMs?: number, hangMs?: number, memMb?: number, stackMb?: number, sendInput?: boolean, resume?: boolean}} o
 *   resume: askı/çökme sonrası sonraki durumdan yeni işçiyle devam et
 * @returns {Promise<{findings: object[], cases: number, ms: number, slowest: number}>}
 */
export async function runTarget(o) {
  const opt = { from: 0, maxCaseMs: 5000, hangMs: 20000, memMb: 512, stackMb: 1, sendInput: false, resume: true, ...o };
  const end = opt.from + opt.count;
  const findings = [];
  let from = opt.from, ms = 0, slowest = 0;
  const t0 = Date.now();
  while (from < end) {
    const r = await runOnce({ ...opt, from, count: end - from });
    findings.push(...r.findings);
    if (r.done) { slowest = Math.max(slowest, r.done.slowest); break; }
    if (r.last < from) break; // hiç durum başlamadı: hedefin kurulumu hata verdi (bulgu yukarıda); yinelemek sonsuz döngü olurdu
    if (!opt.resume) break;
    from = Math.max(from, r.last + 1);
  }
  ms = Date.now() - t0;
  return { findings, cases: end - opt.from, ms, slowest };
}
