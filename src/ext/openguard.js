// Ü7 — bozuk / kötü niyetli çizim açılınca kullanıcıya bildirim (mantık: src/dwg/hardened.js).
//   - okunamadığı için atlanan varlıklar (db.warnings 'badEntity') ve geometrisi boş kalan nesneler ('badArray'): özgün
//     dosyanın üzerine kaydetmeden önce bilinmeli → kapatılana kadar duran diyalog (ileti kutusu tektir, 6 sn'de silinir
//     ve sonraki iletiyle ezilir)
//   - r6: onarılarak okunan / kesik dosya (db.damage, src/parsecore.js damageReport; .vcad: src/vcadrecover.js). Belge "hasarlı"
//     işaretlenir (doc._damaged): Kaydet her zaman yeni ad sorar, özgün dosyanın üzerine yazılamaz (src/savedrawing.js)
// Blok açılım sınırına takılan (eksik ÇİZİLEN) nesneler burada bildirilmez: tek uyarı src/ext/tesslimit.js'tedir.
import { registerLoadHook, registerNativeHook, getHost, registry } from '../ext-api.js';
import { t, tn } from '../i18n.js';

const count = (db, code) => (db?.warnings || []).filter((w) => w?.code === code).reduce((s, w) => s + (w.n || 0), 0);

/** Veri eksik okunduysa bildirilecek iletiler (saf; testler), önemli olan önce @returns {string[]} */
export function openGuardMessages(db, { side = false } = {}) { // side: çizime bağlanan / karşılaştırılan dosya
  const loss = [], bad = count(db, 'badEntity'), arr = count(db, 'badArray');
  if (db?.damage) loss.push(...damageMessages(db.damage, side));
  if (bad) loss.push(tn('Dosya bozuk: {n} nesne okunamadı ve atlandı. Özgün dosyanın üzerine kaydetmek yerine farklı adla kaydedin.', bad, { n: bad }));
  if (arr) loss.push(tn('Dosya bozuk: {n} nesnenin geometrisi eksik ya da boş okundu. Özgün dosyanın üzerine kaydetmek yerine farklı adla kaydedin.', arr, { n: arr }));
  if (!db?.damage?.dropped && (db?.warnings || []).some((w) => w?.code === 'dxfCut')) loss.unshift(t('Dosyanın bir bölümü okunamadı: bozuk bir kayıttan sonraki nesneler eksik olabilir. Özgün dosyanın üzerine kaydetmek yerine farklı adla kaydedin.')); // src/dxf/stripunknown.js
  if (!db?.damage?.truncated && (db?.warnings || []).some((w) => w?.code === 'truncated')) loss.unshift(t('Dosya yarım: sonu eksik (EOF kaydı yok). İndirme ya da kopyalama tamamlanmamış olabilir; çizimin bir bölümü eksik. Dosyayı yeniden edinin ve bu kopyayı özgün dosyanın üzerine kaydetmeyin.')); // src/dxf/dxfend.js
  if (!db?.damage?.chars && (db?.warnings || []).some((w) => w?.code === 'badChars')) loss.push(t('Dosyada çözülemeyen karakterler var. Bazı yazılar ya da adlar yanlış olabilir.')); // src/dxf/codepage.js
  return loss;
}

/** Yükleme kancası çalışmadan okunan dosyalar (karşılaştırma, içerik, standart, yayın): dosya adıyla iletiler */
export const fileLoss = (name, db) => openGuardMessages(db, { side: true }).map((m) => `${name}: ${m}`);
/** … ve gösterimi; dönen söz bildirim kapanınca biter */
export async function noticeLoss(loss) { const H = getHost(); if (H && loss?.length) await showOpenGuard(loss, H); }

/** Onarım / kurtarma özeti (saf) @returns {string[]} */
export function damageMessages(d, side = false) {
  const L = [];
  if (d.kind === 'vcad') {
    if (d.truncated) L.push(tn('Proje dosyası yarım ya da bozuk: baştan {n} nesne kurtarıldı, dosyanın geri kalanı okunamadı.', d.kept, { n: d.kept }));
    if (d.crc?.length) L.push(t('Proje dosyasının içeriği bozulmuş (sağlama tutmuyor: {names}); çizimde yanlış veri olabilir.', { names: d.crc.slice(0, 3).join(', ') }));
    if (d.missing) L.push(tn('Projede {n} gömülü dosya eksik. Resimler ya da katı cisimler eksik görünebilir.', d.missing, { n: d.missing }));
    if (d.broken) L.push(tn('Dosya bozuk: {n} kayıt okunamadı ve atlandı (nesne, katman ya da başka bir tanım olabilir).', d.broken, { n: d.broken }));
    if (d.hollow) L.push(tn('Dosya bozuk: {n} nesnenin geometrisi eksik ya da boş okundu. Özgün dosyanın üzerine kaydetmek yerine farklı adla kaydedin.', d.hollow, { n: d.hollow }));
    if (d.chars) L.push(t('Dosyada çözülemeyen karakterler var. Bazı yazılar ya da adlar yanlış olabilir.'));
    if (d.mapping) L.push(t('Nesne kimlikleri tutarsız. Gruplar ya da kısıtlamalar eksik olabilir.'));
  } else {
    if (d.truncated) L.push(t('Dosyanın sonu eksik (yarım kopyalanmış ya da indirilmiş olabilir): yalnız okunabilen kısım açıldı.'));
    if (d.dropped) L.push(tn('Dosya bozuk: {n} kayıt okunamadı ve atlandı (nesne, katman ya da başka bir tanım olabilir).', d.dropped, { n: d.dropped }));
    if (d.unknown && !d.truncated) L.push(t('Dosyanın içindekiler tablosu bozuk: kayıtlar tek tek aranarak bulundu, eksik olabilir.'));
    if (d.badNumbers) L.push(tn('{n} nesnede okunamayan sayı var; yerine 0 yazıldı, geometrisini denetleyin.', d.badNumbers, { n: d.badNumbers }));
    if (d.headerLost) L.push(t('Çizim ayarları (birim, ölçek, geçerli katman) okunamadı; varsayılanlar kullanıldı.'));
    if (d.orphans) L.push(tn('{n} nesne bağlı olduğu bloğu bulunamadığı için gösterilemiyor.', d.orphans, { n: d.orphans }));
    if (d.owners) L.push(tn('{n} nesnenin bağlı olduğu blok dosyada tanımlı değil; dosyada bulunduğu yere kondu. Yerini denetleyin.', d.owners, { n: d.owners }));
    if (d.critical || d.classObjs) L.push(t('Dosyanın bir bölümü okunamadı; çizim eksik olabilir.'));
  }
  if (!side) L.push(t('Özgün dosya korunuyor: Kaydet yeni bir ad sorar. Varsa .bak yedeğini KURTAR komutuyla açıp karşılaştırın.'));
  return L;
}

/** Hasarlı belge: özgün dosyanın üzerine kaydedilmez */
function mark(doc, damage) {
  if (!doc) return;
  doc._damaged = damage || null;
  if (damage) doc.dirty = true; // kurtarılan içerik henüz hiçbir dosyada yok: kapatırken sorulsun
}
/** .vcad kurtarması (src/main.js openVcad): belge yüklendikten sonra çağrılır */
registry.vcadDamaged = (doc, damage) => { mark(doc, damage); notify(doc, damageMessages(damage)); };
registerNativeHook({ key: 'openguard', save: () => undefined, load: (doc) => mark(doc, null) });

/** KURTAR komutu sonucu kendi penceresinde birleştirir (src/ext/recover.js) */
export const guard = { take: null };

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
  mark(doc, db?.damage || (loss.length ? { kind: 'read' } : null));
  notify(doc, loss);
});
function notify(doc, loss) {
  if (guard.take) { guard.take(loss); return; }
  if (loss.length) setTimeout(() => {
    try {
      const H = getHost();
      if (H && doc === H.modelDoc) showOpenGuard(loss, H);
    } catch (err) { console.warn('Açılış koruması', err); }
  }, 0);
}
