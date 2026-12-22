// Ü7 — bozuk / kötü niyetli çizim açılınca kullanıcıya bildirim (mantık: src/dwg/hardened.js, src/geometry.js TESS_LIMITS).
//   - okunamadığı için atlanan varlıklar (db.warnings 'badEntity') ve geometrisi boş kalan nesneler ('badArray'): özgün
//     dosyanın üzerine kaydetmeden önce bilinmeli → kapatılana kadar duran diyalog (ileti kutusu tektir, 6 sn'de silinir
//     ve sonraki iletiyle ezilir)
//   - blok açılım bütçesi aşıldığı için görünümü eksik çizilen nesneler (nesnenin kendisi belgede tam korunur) → ileti
import { registerLoadHook, registerNativeHook, registerView3DAddon, getHost } from '../ext-api.js';
import { t, tn } from '../i18n.js';
import { cutNote3D } from '../model3d.js';

const count = (db, code) => (db?.warnings || []).filter((w) => w?.code === code).reduce((s, w) => s + (w.n || 0), 0);

/**
 * Bildirilecek iletiler (saf; testler), önemli olan önce.
 * @returns {{loss: string[], display: string[]}} loss: veri eksik okundu; display: yalnız görünüm kısaldı
 */
export function openGuardMessages(db, doc) {
  const loss = [], display = [];
  const bad = count(db, 'badEntity'), arr = count(db, 'badArray');
  if (bad) loss.push(tn('Dosya bozuk: {n} nesne okunamadı ve atlandı. Özgün dosyanın üzerine kaydetmek yerine farklı adla kaydedin.', bad, { n: bad }));
  if (arr) loss.push(tn('Dosya bozuk: {n} nesnenin geometrisi eksik ya da boş okundu. Özgün dosyanın üzerine kaydetmek yerine farklı adla kaydedin.', arr, { n: arr }));
  let cut = 0;
  for (const it of doc?.items?.values?.() || []) if (it.prims?.truncated) cut++;
  if (cut) display.push(tn('{n} blok eklemesi çok fazla çizim öğesi üretiyor; görünümü (ve çıktısı) kısaltıldı. Nesnenin kendisi değişmedi.', cut, { n: cut }));
  return { loss, display };
}

/** İletileri göster: veri kaybı varsa diyalog (açılamıyorsa tek ileti), yoksa ileti. Hepsi TEK bildirimde birleşir. */
export function showOpenGuard({ loss, display }, H) {
  const all = [...loss, ...display];
  if (!all.length) return;
  const busy = typeof document !== 'undefined' && document.querySelector?.('#dlg')?.open; // açık diyaloğun içeriği silinmesin
  if (loss.length && H.openDlg && H.h && !busy) {
    try {
      const { h } = H;
      H.openDlg((f, resolve, close) => {
        f.append(h('h2', {}, t('Dosya eksik okundu')), ...all.map((m) => h('p', {}, m)),
          h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(true); close(); } }, t('Tamam'))));
      });
      return;
    } catch (err) { console.warn('Açılış koruması', err); }
  }
  H.toast?.(all.join(' '), true);
}

function announce(db, doc) {
  setTimeout(() => {
    try {
      const H = getHost();
      if (!H || doc !== H.modelDoc) return;
      showOpenGuard(openGuardMessages(db, doc), H);
    } catch (err) { console.warn('Açılış koruması', err); }
  }, 0);
}
registerLoadHook((db, doc) => announce(db, doc));
registerNativeHook({ key: 'openguard', save: () => undefined, load: (doc) => announce(null, doc) });
// 3B görünüm: açılış iletisi (src/main.js) ve ACIS özetinden (2,5 sn) sonra
registerView3DAddon((viewer) => ({
  onBuild() { const m = cutNote3D(viewer?.stats); if (m) setTimeout(() => getHost()?.toast?.(m, true), 5000); },
}));
