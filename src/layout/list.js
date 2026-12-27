// Pafta listesi işlemleri (yeni, kopyala, yeniden adlandır, sil, sırala) — geri alınabilir, DOM yok. Belge: docs/features/pafta.md
//
// Paftalar commit değişikliklerine girmez; her işlem bir geri alma kancasıdır ve listeyi FARK olarak değiştirir (adım kaydedildikten
// sonra başka alanda yapılmış pafta işlemi bozulmaz). lead: adımın yazılacağı belge (etkin belge; etkin pafta siliniyorsa model).
// Pafta adına bağlı veriler birlikte taşınır: sayfa ayarı (doc._pageSetups.current), sayfa özellikleri (doc.vcRefdes.sheets).
import { copyLayout } from '../content.js';
import { copyName, findLayout, layoutNameError, renumber } from './names.js';
import { t } from '../i18n.js';
import { emptyData, sheetMeta } from '../projstruct.js';
import { docPageSetups } from '../plot/pagesetup.js';
import { registry as EXT } from '../ext-api.js';

// SAYFA ve PAGESETUP geri alırken tabloyu değiştirebilir. Her adımda güncel tabloyu bul.
const tables = (doc) => ({ pages: doc?._pageSetups?.current, sheets: doc?.vcRefdes?.sheets });
function takeKeys(doc, name) {
  const values = {};
  for (const [key, table] of Object.entries(tables(doc))) {
    if (!table || !Object.hasOwn(table, name)) continue;
    values[key] = table[name];
    delete table[name];
  }
  return values;
}
function putKeys(doc, name, values) {
  if (values.pages && !doc._pageSetups?.current) doc._pageSetups = docPageSetups(doc);
  if (values.sheets) (doc.vcRefdes ||= emptyData()).sheets ||= {};
  const current = tables(doc);
  for (const [key, value] of Object.entries(values)) {
    if (!current[key]) continue;
    Object.defineProperty(current[key], name, { value, enumerable: true, configurable: true, writable: true });
  }
}

/**
 * Numarası yazılmamış paftanın numarası sırasıdır. Araya giren pafta, yazılı bir numarayla (ör. üretilmiş şema sayfası) çakışıp çapraz
 * başvuruyu ("/2.4") iki sayfaya birden göstermesin: çakışan paftaya sıradaki boş numara yazılır.
 * @returns {() => void} yazılanı geri alan işlev
 */
function freeNumbers(doc) {
  const no = (L) => String(doc.vcRefdes?.sheets?.[L.name]?.pageNo ?? '').trim();
  const taken = new Set(doc.layouts.map(no).filter(Boolean)), done = [];
  if (taken.size) doc.layouts.forEach((L, i) => {
    let n = i + 1;
    if (no(L) || !taken.has(String(n))) return;
    while (taken.has(String(n))) n++; // sonraki numarasız paftalar da sırayla bakılır
    const had = Object.hasOwn(doc.vcRefdes.sheets, L.name);
    putKeys(doc, L.name, { sheets: { ...sheetMeta(doc.vcRefdes, L.name, i), pageNo: String(n) } });
    taken.add(String(n)); done.push([L, String(n), had]);
  });
  return () => { for (const [L, n, had] of done) { const s = doc.vcRefdes?.sheets; if (s?.[L.name]?.pageNo !== n) continue; if (had) s[L.name] = { ...s[L.name], pageNo: '' }; else delete s[L.name]; } };
}
/**
 * Paftaların geri alma yığını ayrıdır: üzerinde çalışılmış pafta, başka alanda GERİ AL ile içindekilerle birlikte yok olmaz
 * (src/document.js undo: hooks.veto)
 */
const used = (doc, L) => () => (doc.layouts.includes(L) && L._doc?.undoStack?.length ? t('"{n}" paftasında çizim var, oluşturulması geri alınmadı — silmek için -LAYOUT Sil, bu adımı atlamak için yeniden U', { n: L.name }) : null);
function tx(doc, lead, label, redo, undo, refresh, veto) {
  redo();
  const again = (f) => () => { f(); renumber(doc.layouts); doc.dirty = true; refresh?.(); };
  renumber(doc.layouts);
  lead.commit(label, [], { undo: again(undo), redo: again(redo), ...(veto ? { veto } : {}) });
  doc.dirty = true;
  refresh?.();
}
/** Pafta geri gelirken (geri al / yinele) adı bu arada başka paftaya verilmişse boş ad: iki alanın yığınları ayrıdır, yinelenen ad dosyayı bozar */
const free = (doc, L, name) => { const o = doc.layouts.filter((x) => x !== L); return findLayout(o, name) < 0 ? name : copyName(o, name); };
const put = (doc, L, at) => { const l = doc.layouts.filter((x) => x !== L); L.name = free(doc, L, L.name); l.splice(at < 0 || at > l.length ? l.length : at, 0, L); doc.layouts = l; };
const drop = (doc, L) => { doc.layouts = doc.layouts.filter((x) => x !== L); };

/**
 * Üretilen paftalar: listeyi next yapar, tek adım. Geri alınca yalnız eklenenler gider, silinenler yerine döner; bu arada yapılmış başka pafta kalır.
 * @returns {boolean} değişiklik oldu mu
 */
export function replaceLayouts(doc, next, { lead = doc, label, refresh } = {}) {
  const was = [...(doc.layouts || [])], add = next.filter((L) => !was.includes(L)), del = was.filter((L) => !next.includes(L)).map((L) => [L, was.indexOf(L)]);
  if (!add.length && !del.length) return false;
  const vetoes = add.map((L) => used(doc, L));
  let again = false;
  tx(doc, lead, label, () => { doc.layouts = [...doc.layouts.filter((L) => !del.some(([x]) => x === L)), ...add.filter((L) => !doc.layouts.includes(L))]; if (again) for (const L of add) L.name = free(doc, L, L.name); again = true; },
    () => { doc.layouts = doc.layouts.filter((L) => !add.includes(L) || L._doc?.undoStack?.length); for (const [L, i] of del) put(doc, L, i); },
    refresh, () => vetoes.map((f) => f()).find(Boolean) || null);
  return true;
}

/** Yeni pafta kaydı ekler (at: konum; varsayılan sona) */
export function addLayout(doc, L, { at = -1, lead = doc, label = t('Yeni pafta'), refresh } = {}) {
  doc.layouts ||= [];
  const err = layoutNameError(L.name, doc.layouts);
  if (err) throw new Error(err);
  L.entities ||= []; L.viewports ||= [];
  const i = at < 0 ? doc.layouts.length : at, veto = used(doc, L);
  let keys = {}; // bu paftaya sonradan verilen sayfa ayarı: geri alınca kalkar, aynı adlı başka paftaya geçmez
  let gone = false; // başka alanın adımıyla zaten silinmiş pafta: geri al bir şey yapmaz, yinele de onu geri getirmez
  let unNo = () => {};
  tx(doc, lead, label, () => { if (gone) return; put(doc, L, i); putKeys(doc, L.name, keys); unNo = freeNumbers(doc); }, () => { gone = !doc.layouts.includes(L); if (gone || veto()) return; unNo(); drop(doc, L); keys = takeKeys(doc, L.name); }, refresh, veto);
  return L;
}
export function renameLayout(doc, L, name, { lead = doc, refresh } = {}) {
  const to = String(name ?? '').trim(), from = L.name;
  if (to === from) return false;
  const err = layoutNameError(to, doc.layouts, L);
  if (err) throw new Error(err);
  const set = (b) => { const n = free(doc, L, b); if (n === L.name) return; const o = L.name; putKeys(doc, n, takeKeys(doc, o)); L.name = n; for (const fn of EXT.layoutRename || []) { try { fn(doc, o, n); } catch (e) { console.warn('Pafta adı kancası', e); } } };
  tx(doc, lead, t('Pafta adı: {name}', { name: to }), () => set(to), () => set(from), refresh);
  return true;
}
export function deleteLayout(doc, L, { lead = doc, refresh } = {}) {
  const at = doc.layouts.indexOf(L);
  if (at < 0) return false;
  let kept, unNo;
  tx(doc, lead, t('Pafta sil: {name}', { name: L.name }), () => { drop(doc, L); kept = takeKeys(doc, L.name); unNo = freeNumbers(doc); }, () => { unNo(); put(doc, L, at); putKeys(doc, L.name, kept); }, refresh);
  return true;
}
/** Sıra: to, paftanın yeni dizini */
export function moveLayout(doc, L, to, { lead = doc, refresh } = {}) {
  const from = doc.layouts.indexOf(L), n = Math.max(0, Math.min(doc.layouts.length - 1, to));
  if (from < 0 || from === n) return false;
  let unNo;
  tx(doc, lead, t('Pafta sırası'), () => { put(doc, L, n); unNo = freeNumbers(doc); }, () => { unNo(); put(doc, L, from); }, refresh);
  return true;
}
/** Paftanın kopyası (kâğıt nesneleri, pencereler, sayfa ayarı) kaynağın hemen sağına eklenir */
export function duplicateLayout(doc, L, name = copyName(doc.layouts, L.name), { lead = doc, refresh } = {}) {
  const err = layoutNameError(name, doc.layouts);
  if (err) throw new Error(err);
  const was = doc.layouts;
  copyLayout(doc, doc, L, name);
  const N = doc.layouts.at(-1);
  doc.layouts = was;
  const at = was.indexOf(L) + 1;
  const veto = used(doc, N);
  let extra = {}, gone = false; // gone: bkz. addLayout
  for (const [key, table] of Object.entries(tables(doc))) {
    if (table && Object.hasOwn(table, L.name)) extra[key] = structuredClone(table[L.name]);
  }
  if (extra.sheets) delete extra.sheets.pageNo; // sayfa numarası yinelenmez: sırası, doluysa sıradaki boş numara kullanılır
  let unNo = () => {};
  tx(doc, lead, t('Pafta kopyala: {name}', { name }), () => { if (gone) return; put(doc, N, at); putKeys(doc, N.name, extra); unNo = freeNumbers(doc); }, () => { gone = !doc.layouts.includes(N); if (gone || veto()) return; unNo(); drop(doc, N); extra = takeKeys(doc, N.name); }, refresh, veto);
  return N;
}
