// İşçide geometri (d2/perfworker): GEOMWORKER sistem değişkeni (özellik bayrağı) ve PERFWORKER bilgi komutu.
// Saf mantık: src/perfworker.js · belge: docs/features/perfworker.md
import { registerCommand, registerTool, registerAction, registerSysvar, getHost } from '../ext-api.js';
import { setGeomWorker, geomStats } from '../perfworker.js';
import { sysvarTool } from './gaptol.js';

const PREF_KEY = 'voltcad.geomworker';
const norm = (v) => {
  const n = Number(String(v ?? '').trim().replace(',', '.'));
  if (!Number.isInteger(n) || n < 0 || n > 2) throw new Error('GEOMWORKER 0, 1 ya da 2 olmalıdır (0: kapalı, 1: uyarlamalı, 2: tüm model işçide)');
  return n;
};
function loadPref() {
  try { const s = globalThis.localStorage?.getItem(PREF_KEY); if (s != null) return norm(s); } catch { /* yok say */ }
  return 2;
}
const init = loadPref();
setGeomWorker(init);
registerSysvar('GEOMWORKER', {
  init, type: 'int',
  desc: 'Büyük dosya açılışında tesselasyon ayrıştırma işçisinde (0: kapalı · 1: açık, uyarlamalı · 2: açık, tüm model beklenir)',
  normalize: norm,
  onChange: (v) => { setGeomWorker(v); try { globalThis.localStorage?.setItem(PREF_KEY, String(v)); } catch { /* yok say */ } },
});
registerCommand(['GEOMWORKER', 'GEOISCI'], 'geomworker');
registerTool('geomworker', (ed) => sysvarTool(ed, 'GEOMWORKER'));

/** Son DWG/DXF açılışının işçi geometrisi özeti (tek satır) */
export function statsText(st) {
  if (!st) return 'Son açılışta işçi geometrisi kullanılmadı (GEOMWORKER=0, küçük/yerel dosya ya da işçi yanıtı yok).';
  const ms = (v) => (Number.isFinite(v) ? Math.round(v) : '-');
  const w = st.workerMs || {};
  return `İşçi geometrisi: ${st.taken ?? st.accepted}/${st.built} nesne hazır alındı`
    + (Number.isFinite(st.n) && st.done < st.n ? ` (işçi ${st.done}/${st.n} kayda kadar ilerledi; kalanı ana iş parçacığında)` : '')
    + (st.failed ? `, ${st.failed} nesne ana iş parçacığında` : '')
    + (st.measuredEnts ? `; yazı ölçümü ${st.measureOk ? 'doğrulandı' : 'FARKLI → ölçüme bağlı ' + st.measuredEnts + ' nesne ana tarafta'} (${st.strings} dize)` : '')
    + `; işçi ${ms(w.total)} ms${st.parts ? ` (${st.parts} parça)` : ''}, kopya ${ms(w.ser)} ms, bekleme ${ms(st.waitMs)} ms, bağlama ${ms(st.attachMs)} ms`
    + `; sınırlar ${st.extentsReused ? 'işçiden' : 'ana tarafta'}; ${(st.bytes / 1048576).toFixed(1)} MB aktarıldı`
    + (st.decodeError ? `; ÇÖZME HATASI: ${st.decodeError}` : '');
}
registerCommand(['PERFWORKER', 'ISCIBILGI'], 'perfworkerinfo');
registerAction('perfworkerinfo', () => {
  const H = getHost();
  const s = statsText(geomStats());
  if (H?.app?.message) H.app.message(s); else H?.toast?.(s);
});
