// Çizime yazılan hesap sonuçları (YUZEYHESAP, FOTOMETRI, UGRNOKTA, DISALAN …): aynı yüzeyin / alanın sonucu yeniden yazılınca
// önceki yazılar AYNI geri alma adımında silinir; eski "uygun" planda kalmaz. Saf mantık, DOM yok.
//
// Sahiplik: nesnenin _sonuc alanı, "|" ile ayrılmış anahtarlar (tür:özet). Yeni yazılanla ortak anahtarı olan nesne eskisidir.
// Kopyada bu alan silinir (dxfident.js freshIdentity): kopyalanan kattaki yazı özgün yüzeyin değildir.
// İşaretsiz eski yazı (0.9.0-rc.6 ve öncesi, ya da kopya): aynı katmanda, aynı türde ve yeni yazılanla tam aynı noktadaysa eskisidir.
import { newItemId } from './itemid.js';
import { hashStr } from './light/scenes.js';
import { registry, registerXdataField } from './ext-api.js';
import { t, tn } from './i18n.js';

export const RESULT_FLAG = '_sonuc';
registerXdataField({
  key: RESULT_FLAG, label: t('Hesap sonucu yazısı'),
  get: (e) => (typeof e?.[RESULT_FLAG] === 'string' ? e[RESULT_FLAG].slice(0, 250) : undefined),
  set: (e, v) => { if (typeof v === 'string' && v) e[RESULT_FLAG] = v; },
});
/** Sahiplik anahtarı: tür + kimliği oluşturan değerler */
export const resultKey = (kind, ...parts) => `${kind}:${hashStr(JSON.stringify(parts))}`;

const at = (e) => e.insertionPoint || e.startPoint || e.center || e.vertices?.[0] || null;
const spot = (e) => { const p = at(e); return p ? `${e.type}|${e.layer}|${(+p.x || 0).toFixed(4)}|${(+p.y || 0).toFixed(4)}|${e.vertices?.length || 0}` : ''; };
/** Program verisi taşıyan nesne (hesap yüzeyi, oda, kaçış yolu …) hiçbir zaman eski sonuç yazısı sayılmaz */
const plain = (e) => !e._calcsurf && !e._room && !e._acil && (e.type !== 'TEXT' && e.type !== 'MTEXT' || /\d/.test(e.text || ''));

/**
 * Sonuçları yazar. groups: [{keys: string[], ents: object[]}] — ents boş olabilir (sonucu artık olmayan yüzey: eski yazı silinir).
 * @returns {{ids: string[], removed: number}} ids: eklenenler; removed: silinen eski nesne sayısı
 */
export function writeResults(doc, label, groups) {
  const keys = new Set(groups.flatMap((g) => g.keys)), spots = new Set(), ids = [], add = [], gone = [];
  for (const g of groups) for (const e0 of g.ents) {
    const e = structuredClone(e0), id = newItemId();
    if (g.keys.length) { e[RESULT_FLAG] = g.keys.join('|'); const s = spot(e); if (s) spots.add(s); } // anahtarsız (hiçbir nesneye bağlı olmayan) yazı başkasının yerini almaz
    ids.push(id); add.push({ id, before: null, after: e });
  }
  for (const id of doc.order || []) {
    const e = doc.items.get(id)?.e;
    if (!e) continue;
    const f = e[RESULT_FLAG];
    if (f ? String(f).split('|').some((k) => keys.has(k)) : spots.has(spot(e)) && plain(e)) gone.push({ id, before: structuredClone(e), after: null });
  }
  if (gone.length || add.length) doc.commit(label, [...gone, ...add]);
  return { ids, removed: gone.length };
}
/** Kayıtlarda olmayan ilk sıradaki ad: kayıt silindikten sonra önerilen ad başka alanın kaydının ve yazısının yerine geçmesin */
export function freeName(runs, name) { let v = runs.length + 1; while (runs.some((r) => r.name === name(v))) v++; return name(v); }
/** Bildirimin sonuna eklenen not: silinen eski yazılar sessizce kaybolmaz */
export const replacedNote = (n) => (n ? tn(' — önceki sonucun {n} nesnesi kaldırıldı (geri alınabilir)', n) : '');
// Web görüntüleyicinin açılışta yüklediği modüller (lightcalc.js, calc-panel.js) bunu içe aktarmaz, kayıttan alır; görüntüleyicide çizime yazma yoktur
registry.results = { resultKey, writeResults, replacedNote };
