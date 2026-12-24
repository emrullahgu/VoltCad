// Pafta listesi işlemleri (yeni, kopyala, yeniden adlandır, sil, sırala) — geri alınabilir, DOM yok. Belge: docs/features/pafta.md
//
// Paftalar commit değişikliklerine girmez; her işlem bir geri alma kancasıdır ve listeyi FARK olarak değiştirir (adım kaydedildikten
// sonra başka alanda yapılmış pafta işlemi bozulmaz). lead: adımın yazılacağı belge (etkin belge; etkin pafta siliniyorsa model).
// Pafta adına bağlı veriler birlikte taşınır: sayfa ayarı (doc._pageSetups.current), sayfa özellikleri (doc.vcRefdes.sheets).
import { copyLayout } from '../content.js';
import { copyName, findLayout, layoutNameError, renumber } from './names.js';
import { t } from '../i18n.js';

const stores = (doc) => [doc?._pageSetups?.current, doc?.vcRefdes?.sheets].filter((o) => o && typeof o === 'object');
function moveKeys(doc, from, to) { for (const o of stores(doc)) if (Object.hasOwn(o, from)) { o[to] = o[from]; delete o[from]; } }
function takeKeys(doc, name) { return stores(doc).filter((o) => Object.hasOwn(o, name)).map((o) => { const v = o[name]; delete o[name]; return [o, v]; }); }

function tx(doc, lead, label, redo, undo, refresh) {
  redo();
  const again = (f) => () => { f(); renumber(doc.layouts); doc.dirty = true; refresh?.(); };
  renumber(doc.layouts);
  lead.commit(label, [], { undo: again(undo), redo: again(redo) });
  doc.dirty = true;
  refresh?.();
}
/** Pafta geri gelirken (geri al / yinele) adı bu arada başka paftaya verilmişse boş ad: iki alanın yığınları ayrıdır, yinelenen ad dosyayı bozar */
const free = (doc, L, name) => { const o = doc.layouts.filter((x) => x !== L); return findLayout(o, name) < 0 ? name : copyName(o, name); };
const put = (doc, L, at) => { const l = doc.layouts.filter((x) => x !== L); L.name = free(doc, L, L.name); l.splice(at < 0 || at > l.length ? l.length : at, 0, L); doc.layouts = l; };
const drop = (doc, L) => { doc.layouts = doc.layouts.filter((x) => x !== L); };

/** Yeni pafta kaydı ekler (at: konum; varsayılan sona) */
export function addLayout(doc, L, { at = -1, lead = doc, label = t('Yeni pafta'), refresh } = {}) {
  doc.layouts ||= [];
  const err = layoutNameError(L.name, doc.layouts);
  if (err) throw new Error(err);
  L.entities ||= []; L.viewports ||= [];
  const i = at < 0 ? doc.layouts.length : at;
  tx(doc, lead, label, () => put(doc, L, i), () => drop(doc, L), refresh);
  return L;
}
export function renameLayout(doc, L, name, { lead = doc, refresh } = {}) {
  const to = String(name ?? '').trim(), from = L.name;
  if (to === from) return false;
  const err = layoutNameError(to, doc.layouts, L);
  if (err) throw new Error(err);
  const set = (b) => { const n = free(doc, L, b); if (n === L.name) return; moveKeys(doc, L.name, n); L.name = n; };
  tx(doc, lead, t('Pafta adı: {name}', { name: to }), () => set(to), () => set(from), refresh);
  return true;
}
export function deleteLayout(doc, L, { lead = doc, refresh } = {}) {
  const at = doc.layouts.indexOf(L);
  if (at < 0) return false;
  let kept = [];
  tx(doc, lead, t('Pafta sil: {name}', { name: L.name }), () => { drop(doc, L); kept = takeKeys(doc, L.name); }, () => { put(doc, L, at); for (const [o, v] of kept) o[L.name] = v; }, refresh);
  return true;
}
/** Sıra: to, paftanın yeni dizini */
export function moveLayout(doc, L, to, { lead = doc, refresh } = {}) {
  const from = doc.layouts.indexOf(L), n = Math.max(0, Math.min(doc.layouts.length - 1, to));
  if (from < 0 || from === n) return false;
  tx(doc, lead, t('Pafta sırası'), () => put(doc, L, n), () => put(doc, L, from), refresh);
  return true;
}
/** Paftanın kopyası (kâğıt nesneleri, pencereler, sayfa ayarı) kaynağın hemen sağına eklenir */
export function duplicateLayout(doc, L, name = copyName(doc.layouts, L.name), { lead = doc, refresh } = {}) {
  const err = layoutNameError(name, doc.layouts);
  if (err) throw new Error(err);
  const was = doc.layouts;
  copyLayout(doc, doc, L, name);
  const N = doc.layouts.at(-1);
  delete N.srcName;
  doc.layouts = was;
  const at = was.indexOf(L) + 1, extra = stores(doc).filter((o) => o[L.name] !== undefined).map((o) => [o, structuredClone(o[L.name])]);
  for (const x of extra) if (x[0] === doc.vcRefdes?.sheets && x[1]) delete x[1].pageNo; // sayfa numarası yinelenmez: sırası kullanılır
  tx(doc, lead, t('Pafta kopyala: {name}', { name }), () => { put(doc, N, at); for (const [o, v] of extra) o[N.name] = structuredClone(v); }, () => { drop(doc, N); for (const [o] of extra) delete o[N.name]; }, refresh);
  return N;
}
