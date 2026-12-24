// Ü7 — bozuk / kötü niyetli çizim açılınca kullanıcıya bildirim (mantık: src/dwg/hardened.js).
//   - okunamadığı için atlanan varlıklar (db.warnings 'badEntity') ve geometrisi boş kalan nesneler ('badArray'): özgün
//     dosyanın üzerine kaydetmeden önce bilinmeli → kapatılana kadar duran diyalog (ileti kutusu tektir, 6 sn'de silinir
//     ve sonraki iletiyle ezilir)
// Blok açılım sınırına takılan (eksik ÇİZİLEN) nesneler burada bildirilmez: tek uyarı src/ext/tesslimit.js'tedir.
import { registerLoadHook, getHost } from '../ext-api.js';
import { t, tn } from '../i18n.js';

const count = (db, code) => (db?.warnings || []).filter((w) => w?.code === code).reduce((s, w) => s + (w.n || 0), 0);

/** Veri eksik okunduysa bildirilecek iletiler (saf; testler), önemli olan önce @returns {string[]} */
export function openGuardMessages(db) {
  const loss = [], bad = count(db, 'badEntity'), arr = count(db, 'badArray');
  if (bad) loss.push(tn('Dosya bozuk: {n} nesne okunamadı ve atlandı. Özgün dosyanın üzerine kaydetmek yerine farklı adla kaydedin.', bad, { n: bad }));
  if (arr) loss.push(tn('Dosya bozuk: {n} nesnenin geometrisi eksik ya da boş okundu. Özgün dosyanın üzerine kaydetmek yerine farklı adla kaydedin.', arr, { n: arr }));
  if ((db?.warnings || []).some((w) => w?.code === 'dxfCut')) loss.unshift(t('Dosyanın bir bölümü okunamadı: bozuk bir kayıttan sonraki nesneler eksik olabilir. Özgün dosyanın üzerine kaydetmek yerine farklı adla kaydedin.')); // src/dxf/stripunknown.js
  if ((db?.warnings || []).some((w) => w?.code === 'truncated')) loss.unshift(t('Dosya yarım: sonu eksik (EOF kaydı yok). İndirme ya da kopyalama tamamlanmamış olabilir; çizimin bir bölümü eksik. Dosyayı yeniden edinin ve bu kopyayı özgün dosyanın üzerine kaydetmeyin.')); // src/dxf/dxfend.js
  return loss;
}

/** Yükleme kancası çalışmadan okunan dosyalar (karşılaştırma, içerik, standart, yayın): dosya adıyla iletiler */
export const fileLoss = (name, db) => openGuardMessages(db).map((m) => `${name}: ${m}`);
/** … ve gösterimi; dönen söz bildirim kapanınca biter */
export async function noticeLoss(loss) { const H = getHost(); if (H && loss?.length) await showOpenGuard(loss, H); }

/** İletileri TEK bildirimde göster: kapatılana kadar duran diyalog (dönen söz kapanınca biter); diyalog açılamıyorsa ileti */
export function showOpenGuard(loss, H) {
  if (!loss.length) return;
  const busy = typeof document !== 'undefined' && document.querySelector?.('#dlg')?.open; // açık diyaloğun içeriği silinmesin
  if (H.openDlg && H.h && !busy) {
    try {
      const { h } = H;
      return H.openDlg((f, resolve, close) => {
        f.append(h('h2', {}, t('Dosya eksik okundu')), ...loss.map((m) => h('p', {}, m)),
          h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(true); close(); } }, t('Tamam'))));
      });
    } catch (err) { console.warn('Açılış koruması', err); }
  }
  H.toast?.(loss.join(' '), true);
}

registerLoadHook((db, doc) => {
  const loss = openGuardMessages(db);
  if (loss.length) setTimeout(() => {
    try {
      const H = getHost();
      if (H && doc === H.modelDoc) showOpenGuard(loss, H);
    } catch (err) { console.warn('Açılış koruması', err); }
  }, 0);
});
