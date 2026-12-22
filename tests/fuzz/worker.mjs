// Fuzz işçisi (worker_threads): bir hedefin [from, from+count) durumlarını çalıştırır. Her durumdan önce sıra numarası
// ana iş parçacığına gönderilir; böylece eşzamanlı sonsuz döngü (askı) ya da bellek taşması (ERR_WORKER_OUT_OF_MEMORY)
// olduğunda ana taraf hangi durumun suçlu olduğunu bilir ve onu (hedef, tohum, sıra) üçlüsünden yeniden üretebilir.
import { parentPort, workerData } from 'node:worker_threads';
import { caseRng, classifyError } from './lib.mjs';
import { targetByName } from './targets.mjs';

const { target: name, seed, from = 0, count, maxCaseMs = 5000, sendInput = false } = workerData;
const post = (m) => parentPort.postMessage(m);
if (!process.env.FUZZ_VERBOSE) for (const k of ['log', 'warn', 'info', 'debug', 'error']) console[k] = () => {}; // ayrıştırıcı uyarıları (pdf.js, LibreDWG, belge) çıktıyı boğmasın
const T = targetByName(name);
if (!T) throw new Error(`bilinmeyen hedef: ${name}`);
globalThis.__fuzzStage = (s) => post({ type: 'stage', s });
const ctx = await T.setup();
const t0 = Date.now();
let slowest = 0;
for (let i = from; i < from + count; i++) {
  post({ type: 'case', i });
  const input = T.make(caseRng(seed, i), ctx);
  const ts = performance.now();
  let finding = null;
  try { await T.run(input, ctx); } catch (err) {
    const c = classifyError(err, { allowTypeError: !!T.allowTypeError });
    if (c) finding = { ...c, stack: String(err?.stack || '').split('\n').slice(0, 8).join('\n') };
  }
  const dt = performance.now() - ts;
  slowest = Math.max(slowest, dt);
  const limit = Math.min(maxCaseMs, (T.maxCaseMs || Infinity) * (+process.env.VC_TEST_TIME_FACTOR || 1));
  if (!finding && dt > limit) finding = { kind: 'slow', message: `${dt.toFixed(0)} ms > ${limit} ms` };
  if (finding) post({ type: 'finding', i, ...finding, input: sendInput ? input : undefined });
}
post({ type: 'done', cases: count, ms: Date.now() - t0, slowest });
