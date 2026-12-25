// İşçide geometri (d2/perfworker): GEOMWORKER sistem değişkeni (özellik bayrağı) ve PERFWORKER bilgi komutu.
// Saf mantık: src/perfworker.js · belge: docs/features/perfworker.md
import { registerCommand, registerTool, registerAction, registerSysvar, getHost } from '../ext-api.js';
import { setGeomWorker, geomStats } from '../perfworker.js';
import { sysvarTool } from './gaptol.js';
import { t, tn } from '../i18n.js';

const PREF_KEY = 'voltcad.geomworker';
const norm = (v) => {
  const s = String(v ?? '').trim(), n = s === '' ? NaN : Number(s.replace(',', '.')); // boş yanıt 0 (kapalı) değildir
  if (!Number.isInteger(n) || n < 0 || n > 2) throw new Error(t('GEOMWORKER 0, 1 ya da 2 olmalıdır (0: kapalı, 1: uyarlamalı, 2: tüm model işçide)'));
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
  desc: t('Büyük dosya açılışında tesselasyon ayrıştırma işçisinde (0: kapalı · 1: açık, uyarlamalı · 2: açık, tüm model beklenir)'),
  normalize: norm,
  onChange: (v) => { setGeomWorker(v); try { globalThis.localStorage?.setItem(PREF_KEY, String(v)); } catch { /* yok say */ } },
});
registerCommand(['GEOMWORKER', 'GEOISCI'], 'geomworker');
registerTool('geomworker', (ed) => sysvarTool(ed, 'GEOMWORKER'));

/** Son DWG/DXF açılışının işçi geometrisi özeti (tek satır) */
export function statsText(st) {
  if (!st) return t('Son açılışta işçi geometrisi kullanılmadı (GEOMWORKER=0, küçük/yerel dosya ya da işçi yanıtı yok).');
  const ms = (v) => (Number.isFinite(v) ? Math.round(v) : '-');
  const w = st.workerMs || {};
  return t('İşçi geometrisi: {taken}/{built} nesne hazır alındı', { taken: st.taken ?? st.accepted, built: st.built })
    + (Number.isFinite(st.n) && st.done < st.n ? t(' (işçi {done}/{n} kayda kadar ilerledi; kalanı ana iş parçacığında)', { done: st.done, n: st.n }) : '')
    + (st.failed ? t(', {failed} nesne ana iş parçacığında', { failed: st.failed }) : '')
    + (st.measuredEnts ? t('; yazı ölçümü {v} ({strings} dize)', { v: st.measureOk ? t('doğrulandı') : tn('FARKLI → ölçüme bağlı {n} nesne ana tarafta', st.measuredEnts), strings: st.strings }) : '')
    + t('; işçi {total} ms{v}, kopya {ser} ms, bekleme {waitMs} ms, bağlama {attachMs} ms', { total: ms(w.total), v: st.parts ? t(' ({parts} parça)', { parts: st.parts }) : '', ser: ms(w.ser), waitMs: ms(st.waitMs), attachMs: ms(st.attachMs) })
    + t('; sınırlar {v}; {v2} MB aktarıldı', { v: st.extentsReused ? t('işçiden') : t('ana tarafta'), v2: (st.bytes / 1048576).toFixed(1) })
    + (st.decodeError ? t('; ÇÖZME HATASI: {decodeError}', { decodeError: st.decodeError }) : '');
}
registerCommand(['PERFWORKER', 'ISCIBILGI'], 'perfworkerinfo');
registerAction('perfworkerinfo', () => {
  const H = getHost();
  const s = statsText(geomStats());
  if (H?.app?.message) H.app.message(s); else H?.toast?.(s);
});
