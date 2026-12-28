// Web görüntüleyici: geç yüklenen modülü bekleyen komutlar. main.js toggle3D ile aynı davranış: beklerken "Yükleniyor…",
// başarısızsa ileti, komut yeniden verilince yeniden deneme. Yüklenirken aynı komut bir kez daha verilirse komut bir kez çalışır;
// başka bir komut başlatılmışsa geç gelen komut onu kesmez.
import { t } from '../i18n.js';
import { loadCompare } from './latecompare.js';
import { loadPatch } from './latepatch.js';

function busy(on) {
  if (typeof document === 'undefined') return;
  document.querySelector('#busy')?.classList.toggle('on', on);
  const el = document.querySelector('#busyText'); if (el && on) el.textContent = t('Yükleniyor…');
}

/** @param {() => Promise} load @param {(err) => string} failText @returns {(run: () => any) => Promise<boolean>} çalıştırıldı mı */
export function lateRunner(H, load, failText) {
  let waiting = null, next = null;
  return (run) => {
    next = run;
    return waiting ??= (async () => {
      const tool = H.editor?.tool ?? null;
      busy(true);
      try { await load(); } catch (err) { console.error(err); H.toast?.(failText(err), true); return false; } finally { busy(false); waiting = null; }
      if ((H.editor?.tool ?? null) !== tool) return false;
      next();
      return true;
    })();
  };
}

/** KARŞILAŞTIR, -KARŞILAŞTIR ve DOSYARAPORU: önce modül, sonra komutun kendisi */
export function installLateCommands(H, registry) {
  const A = registry.actions, T = registry.tools;
  const model = () => H.modelDoc || H.doc;
  if (typeof A.compare === 'function' && typeof T.comparecl === 'function') {
    let have = false;
    const go = lateRunner(H, async () => { await loadCompare(); have = true; }, (err) => t('Karşılaştırılamadı: {msg}', { msg: err.message }));
    const act = A.compare, tool = T.comparecl;
    A.compare = (...a) => (have ? act(...a) : go(() => act(...a)));
    delete T.comparecl;
    // araç eşzamanlı kurulur: yüklenene kadar eylemdir, yüklenince araç yerine döner ve komut yeniden çalışır
    A.comparecl = () => go(() => { delete A.comparecl; T.comparecl = tool; H.editor.run('-COMPARE'); });
  }
  if (typeof A.filereport === 'function') {
    const go = lateRunner(H, () => loadPatch(model()), (err) => t('Rapor oluşturulamadı: {msg}', { msg: err.message }));
    const act = A.filereport;
    A.filereport = (...a) => go(() => act(...a));
    for (const it of registry.menu) if (it?.kbd === 'DOSYARAPORU') it.run = A.filereport;
  }
}
