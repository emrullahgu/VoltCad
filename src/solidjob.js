// Uzun süren katı işlemi (kernel3d işçisi) için ortak komut aracı davranışı: hesap sürerken Esc işi keser, sonuç yazılmaz;
// iş bitmeden başlatılan yeni komut da eski işi iptal eder. Kullanan: src/ext/solid3d.js, solid3dcmds.js, sweeptray.js
import { sharedKernel } from './kernel3d/api.js';
import { t } from './i18n.js';

/** Komut işlevlerinin iptal dönüşü */
export const cancelled = (name) => ({ ok: false, cancelled: true, ids: [], msg: t('{name} iptal edildi', { name }) });
export const isAborted = (signal) => signal?.aborted === true;

/** İşçinin denetlediği ağ, kaynak nesnelerin yerine geçmeden önce kapalı ve pozitif hacimli olmalı. */
export function checkedResult(r) {
  if (!r.closed) throw new Error(t('sonuç su geçirmez değil'));
  if (!(r.volume > 0 && Number.isFinite(r.volume))) throw new Error(t('Katı hacmi geçersiz'));
  return r;
}

/**
 * İşi etkin araca bağlar. tool null ise (eylemden gelen komut) bekleme aracı kurulur.
 * @param {(signal: AbortSignal) => Promise<{ok, msg, cancelled?}>} job
 * @param {(ed, r) => void} report  sonuç iletisi ve seçimi
 * @param {{stop?: () => void}} o  işçiyi durduran işlev (varsayılan: katı çekirdeği)
 */
export function runSolidJob(ed, tool, name, job, report, { stop = () => sharedKernel().cancel?.() } = {}) {
  const own = !tool;
  if (own) { tool = { name: 'solidjob', prompt: '' }; ed.tool = tool; ed.app?.onTool?.('solidjob'); }
  const ctl = new AbortController();
  tool.busy = true;
  tool.base = () => null; tool.preview = undefined;
  tool.onPoint = () => {}; tool.onValue = () => true; tool.finish = () => {};
  tool.cancel = () => { ctl.abort(); stop(); ed.app?.message?.(cancelled(name).msg); };
  ed.setPrompt?.(t('{name} — hesaplanıyor… (Esc: iptal)', { name }));
  const done = (r) => {
    if (ctl.signal.aborted || r?.cancelled) return; // iletisi verildi; bu arada başlayan araca dokunulmaz
    if (ed.tool === tool) ed.finishTool?.();
    report(ed, r);
  };
  return Promise.resolve().then(() => ctl.signal.aborted ? cancelled(name) : job(ctl.signal)).then(done, (err) => done({ ok: false, ids: [], msg: `${name}: ${err?.message || err}` }));
}
