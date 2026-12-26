// Yalnız acil çalışan armatürün genel aydınlatma hesabından ayrılması (saf; görüntüleyicide de kalan lightcalc.js kullanır)
import { DYNAMIC_SYMBOLS } from '../symbols.js';
import { tn } from '../i18n.js';

/** Eklemenin etkin sembol adı (dinamik armatürde seçili durumun sembolü) */
export const effName = (e) => { const d = DYNAMIC_SYMBOLS.find((x) => x.name === e?.name); if (!d) return e?.name; const st = d.states.find(([n]) => n === e._state) || d.states[0]; return st[1]; };
/** Yalnız acil çalışan armatür sembolü: normal işletmede sönüktür, genel aydınlatma hesabına ve ızgarasına katılmaz (ACIL özniteliği taşıyan genel armatür katılır) */
export const isEmergencyOnly = (e) => e?.type === 'INSERT' && effName(e) === 'VC_ACIL_AYD';
/** Seçimde genel armatür de varsa yalnız acil çalışanlar düşer; yalnız acil armatür seçildiyse olduğu gibi kalır. @returns {{ids, dropped}} */
export function dropEmergency(ids, doc) {
  const keep = ids.filter((id) => !isEmergencyOnly(doc.items.get(id)?.e));
  return keep.length && keep.length < ids.length ? { ids: keep, dropped: ids.length - keep.length } : { ids, dropped: 0 };
}
export const droppedNote = (n) => tn('{n} acil armatür genel aydınlatma hesabına katılmadı (normal işletmede sönük) — acil düzeyler için ACILDENETIM', n);
