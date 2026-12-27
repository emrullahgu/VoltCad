// Uzun süren katı işlemi (kernel3d işçisi) için ortak komut aracı davranışı: hesap sürerken Esc işi keser, sonuç yazılmaz;
// iş bitmeden başlatılan yeni komut da eski işi iptal eder. Kullanan: src/ext/solid3d.js, solid3dcmds.js, sweeptray.js
import { sharedKernel } from './kernel3d/api.js';
import { meshBBox, meshVolume } from './kernel3d/mesh.js';
import { t } from './i18n.js';

/** Komut işlevlerinin iptal dönüşü */
export const cancelled = (name) => ({ ok: false, cancelled: true, ids: [], msg: t('{name} iptal edildi', { name }) });
export const isAborted = (signal) => signal?.aborted === true;

/** İşçinin denetlediği ağ, kaynak nesnelerin yerine geçmeden önce kapalı ve pozitif hacimli olmalı. */
export function checkedResult(r) {
  if (!r.closed) throw new Error(t('sonuç kapalı bir hacim olmadı (yüzeylerde açıklık kaldı)'));
  if (!(r.volume > 0 && Number.isFinite(r.volume))) throw new Error(t('Katı hacmi geçersiz'));
  return r;
}

/**
 * Kapalı parçalardan ikisi ortak hacim paylaşıyor mu (paylaşırsa birleşik ağın hacmi o kısmı iki kez sayar).
 * skip(i, j): bakılmayacak çift; nested: biri ötekinin tümüyle içindeyse (boşluk) kesişme sayılmaz.
 */
export async function partsOverlap(parts, { skip = null, nested = false, kernel = sharedKernel(), signal = null } = {}) {
  const box = parts.map(meshBBox), vol = parts.map((m) => Math.abs(meshVolume(m)));
  for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
    if ([0, 1, 2].some((k) => Math.min(box[i][k + 3], box[j][k + 3]) <= Math.max(box[i][k], box[j][k])) || skip?.(i, j)) continue;
    signal?.throwIfAborted();
    const v = (await kernel.run('boolean', { kind: 'intersect', meshes: [parts[i], parts[j]] })).volume, min = Math.min(vol[i], vol[j]);
    if (v > 1e-5 * min && !(nested && v >= min * (1 - 1e-5))) return true;
  }
  return false;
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
