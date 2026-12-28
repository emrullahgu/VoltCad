// Linye etiketindeki kablo adı ↔ pano cetveli — saf mantık, DOM yok. Belge: docs/features/pano-tutarlilik.md
// DEVRE / AUTODEVRE 'PANO/DEVRE  kablo' (E-LINYE), güzergâh ölçümü 'PANO/DEVRE kablo L=… m' (E-KABLO-ETIKET) yazar. Programın yazdığı
// etikette _autoCable alanı kablo adını taşır: yazıdaki ad bundan farklıysa etiket elle değiştirilmiştir ve üzerine yazılmaz.
import { labelKey, panelNames, circuitKey, LINYE_LAYER } from './electrical.js';
import { parseCableText, cableShown } from './cabletext.js';
import { t, tOut, N_ } from './i18n.js';

const LAYERS = new Set([LINYE_LAYER, 'E-KABLO-ETIKET']);
const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const typeOf = (s) => (/\p{L}[\p{L}\p{N}-]+/u.exec(s)?.[0] || '').toUpperCase();
/** Yalnız kablo adından mı oluşuyor (not eklenmiş etiket elle yazılmış sayılır) */
function pure(s, p) {
  const tail = s.slice(p.end).replace(/\s*0[.,]6\s*\/\s*1\s*kV/i, '').trim();
  return /^[\p{L}\p{N}-]*\s*(?:\d+\s*[xX×*]\s*\(?\s*)*$/u.test(s.slice(0, p.at[0])) && (/^\)?$/.test(tail) || (p.n > 1 && /^\)?\s*[(（][^()（）]*[)）]$/.test(tail)));
}
/** Etiketteki kablo cetveldekinden farklı mı; ondalık ayırıcı, boşluk ve dil farkı (2,5 / 2.5) fark değildir */
function differs(a, b) {
  const p = parseCableText(a), q = parseCableText(b);
  if (!p || !q) return false;
  const x = typeOf(a), y = typeOf(b);
  return p.S !== q.S || p.n !== q.n || p.cores !== q.cores || String(p.extras) !== String(q.extras) || !!(x && y && !x.startsWith(y) && !y.startsWith(x));
}

/** Çizimdeki kablo adı taşıyan linye etiketleri (kullanılan blokların içindekiler dahil: id = null, block = ad) */
export function cableLabels(doc, list) {
  const out = [], names = panelNames(doc, list.map((p) => p.name)), blocks = new Set();
  const take = (e, id, block) => {
    if (e?.type === 'INSERT' && !blocks.has(e.name)) { blocks.add(e.name); return; }
    if (e?.type !== 'TEXT' || !LAYERS.has(e.layer)) return;
    const s = String(e.text ?? ''), key = e._circuitLabel && s.startsWith(e._circuitLabel) && /^\s/.test(s.slice(e._circuitLabel.length)) ? e._circuitLabel : labelKey(s, names);
    const m = key && s.startsWith(key) ? /^(\s+)(.*?)(\s+L=[\d.,\s'’]+m)?\s*$/.exec(s.slice(key.length)) : null, p = m && parseCableText(m[2]);
    if (!p) return;
    out.push({ id, block, key, sep: m[1], cable: m[2], tail: m[3] || '', auto: e._autoCable == null ? null : flat(e._autoCable) === flat(m[2]), pure: pure(m[2], p), locked: !!doc.layers.get(e.layer)?.locked });
  };
  for (const id of doc.order) take(doc.items.get(id)?.e, id, null);
  for (const name of blocks) for (const e of doc.blocks.get(name)?.entities || []) take(e, null, name); // Set gezilirken büyür: iç içe bloklar da taranır
  return out;
}

/** Cetveldeki kablodan farklı etiketler: [{…etiket, pano, no, panel: cetveldeki ad, hand: elle yazılmış}] */
export function labelDrift(doc, list, labels = cableLabels(doc, list)) {
  const rows = new Map();
  for (const p of list) for (const c of p.circuits || []) { const k = circuitKey(p.name, c.no), r = rows.get(k) || { pano: p.name, no: String(c.no), cables: [] }; r.cables.push(cableShown(c, tOut) || ''); rows.set(k, r); }
  // yinelenen numara: etiket satırlardan birine uyuyorsa fark sayılmaz; uymuyorsa hangisinin doğru olduğu bilinmez (dup), yalnız bildirilir
  for (const r of rows.values()) { r.dup = r.cables.length > 1; r.panel = [...new Set(r.cables.filter(Boolean))].join(' / '); }
  return labels.filter((l) => rows.get(l.key)?.cables.every((c) => differs(l.cable, c))).map((l) => ({ ...l, ...rows.get(l.key), hand: l.auto == null ? !l.pure : !l.auto }));
}

/**
 * Etiketleri cetvele getiren değişiklikler (doc.commit). before: değişiklikten önceki pano listesi verilirse yalnız kablosu
 * o listeye göre değişen devreler işlenir ve işaretsiz (eski) etiket ancak eski kablo adını birebir taşıyorsa programın sayılır.
 */
export function labelUpdates(doc, list, { before = null } = {}) {
  const old = before && new Map(before.flatMap((p) => (p.circuits || []).map((c) => [circuitKey(p.name, c.no), [c.cable, cableShown(c, tOut)].map(flat)])));
  const changes = [], skipped = [];
  for (const d of labelDrift(doc, list)) {
    if (old && old.get(d.key)?.includes(flat(d.panel))) continue;
    if (d.id == null || d.locked || d.dup || (old && d.auto == null ? !old.get(d.key)?.includes(flat(d.cable)) : d.hand)) { skipped.push(d); continue; }
    const e = doc.items.get(d.id).e;
    changes.push({ id: d.id, before: structuredClone(e), after: { ...structuredClone(e), text: `${d.key}${d.sep}${d.panel}${d.tail}`, _autoCable: d.panel } });
  }
  return { changes, skipped };
}

/** "TP-1/3: çizimdeki etikette …, cetvelde …"; T: arayüz t, çıktı tOut */
export function labelText(d, T = t) {
  const why = [d.block != null ? T(N_('blok içinde')) : '', d.locked ? T(N_('kilitli katman')) : '', d.hand ? T(N_('elle yazılmış')) : ''].filter(Boolean).join(', ');
  return T(N_('{key}: çizimdeki etikette {label}, cetvelde {panel}'), { key: d.key, label: d.cable, panel: d.panel }) + (why ? ` (${why})` : '');
}
export const labelTitle = (T = t) => T(N_('Linye etiketi cetveldeki kablodan farklı'));
export const labelFix = (T = t) => T(N_('PANO penceresinde "{button}" düğmesine basın; blok içindeki, kilitli katmandaki ve elle yazılmış etiketleri siz düzeltin'), { button: T(N_('Çizimden güncelle')) });

const PLACED = new Set(['E-TEK-HAT', 'E-CETVEL', 'E-KOLON', 'E-METRAJ']);
/** Çizime (model ya da pafta) yerleştirilmiş tek hat, cetvel, kolon şeması ya da metraj tablosu var mı: bunlar kendiliğinden yenilenmez */
export function hasPlacedSchedule(doc) {
  const seen = new Set(); // blok yapılmış şema da sayılır
  const hit = (e) => { if (e?.type !== 'INSERT') return e?.type === 'TEXT' && PLACED.has(e.layer); if (seen.has(e.name)) return false; seen.add(e.name); return (doc.blocks.get(e.name)?.entities || []).some(hit); };
  return doc.order.some((id) => hit(doc.items.get(id)?.e)) || (doc.layouts || []).some((L) => (L._doc ? [...L._doc.items.values()].some((it) => hit(it.e)) : (L.entities || []).some(hit)));
}
/** Uygulamadan sonraki bildirim eki */
export function labelReport(doc, { changes, skipped }) {
  return [changes.length ? t('Güncellenen linye etiketi: {n}', { n: changes.length }) : '',
    skipped.length ? t('Güncellenmeyen etiketler: {list}', { list: skipped.slice(0, 6).map((d) => labelText(d)).join('; ') + (skipped.length > 6 ? ' …' : '') }) : '',
    hasPlacedSchedule(doc) ? t('Çizime yerleştirilmiş tek hat şeması, cetvel, kolon şeması ya da metraj eski değerleri gösterir: tek hat, cetvel ve kolon şemasını SEMAGUNCELLE ile yerinde yenileyin; metraj tablosunu silip yeniden yerleştirin') : ''].filter(Boolean).join('. ');
}
