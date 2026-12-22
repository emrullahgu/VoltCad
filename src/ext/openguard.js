// Ü7 — bozuk / kötü niyetli çizim açılınca kullanıcıya bildirim (mantık: src/dwg/hardened.js, src/geometry.js TESS_LIMITS).
//   - okunamadığı için atlanan varlık sayısı (db.warnings 'badEntity'): özgün dosyanın üzerine kaydetmeden önce bilinmeli
//   - blok açılım bütçesi aşıldığı için görünümü eksik çizilen nesneler (nesnenin kendisi belgede tam korunur)
import { registerLoadHook, registerNativeHook, getHost } from '../ext-api.js';
import { tn } from '../i18n.js';

/** Bildirilecek iletiler (saf; testler) */
export function openGuardMessages(db, doc) {
  const out = [];
  const bad = (db?.warnings || []).filter((w) => w?.code === 'badEntity').reduce((s, w) => s + (w.n || 0), 0);
  if (bad) out.push(tn('Dosya bozuk: {n} nesne okunamadı ve atlandı. Özgün dosyanın üzerine kaydetmek yerine farklı adla kaydedin.', bad, { n: bad }));
  let cut = 0;
  for (const it of doc?.items?.values?.() || []) if (it.prims?.truncated) cut++;
  if (cut) out.push(tn('{n} blok eklemesi çok fazla çizim öğesi üretiyor; görünümü (ve çıktısı) kısaltıldı. Nesnenin kendisi değişmedi.', cut, { n: cut }));
  return out;
}

function announce(db, doc) {
  setTimeout(() => {
    try {
      const H = getHost();
      if (!H?.toast || doc !== H.modelDoc) return;
      for (const m of openGuardMessages(db, doc)) H.toast(m, true);
    } catch (err) { console.warn('Açılış koruması', err); }
  }, 0);
}
registerLoadHook((db, doc) => announce(db, doc));
registerNativeHook({ key: 'openguard', save: () => undefined, load: (doc) => announce(null, doc) });
