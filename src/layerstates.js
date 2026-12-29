// Katman durumları (LAYER STATES), katman filtreleri (özellik / grup) ve hazır elektrik durumları — saf mantık (DOM'suz).
// Arayüz ve kayıtlar: src/ext/layerstates.js. Belge üzerinde tutulur:
//   doc.layerStates  : Map(ANAHTAR → durum)   durum = {name, desc, mask, current, layers: [{name, off, frozen, locked, plot, color, lt, lw, transparency}]}
//   doc.layerFilters : [{type:'prop'|'group', name, ...}]
// Model QCAD RLayerState (GPL-3.0-or-later, src/core/RLayerState.h) fikrinden yola çıkılarak bu proje için yeniden yazıldı
// (kod kopyalanmadı). AutoCAD uyumlu biçimler:
//   - DXF: LAYER tablosunun uzantı sözlüğü → ACAD_LAYERSTATES sözlüğü → durum başına XRECORD
//     (91 maske, 301 açıklama, 290, 302 geçerli katman; katman başına 330 katman tutamacı, 90 bayrak, 62 ACI, 92 gerçek renk,
//      370 kalınlık, 331 çizgi tipi tutamacı, 1 çizim stili, 440 saydamlık). Okurken 8 (katman adı) ve 6 (çizgi tipi adı) de kabul edilir.
//   - .las (LAYERSTATE dışa/içe aktarma): LAYERSTATEDICTIONARY / LAYERSTATE etiketli metin; katman başına 8 ad, 90, 62, 92, 370, 6, 2, 440.
// Grup kodlarının anlamı Autodesk'in yayımlanmış belgesinde yer almadığından topluluk gözlemlerine (AutoCAD 2024 çıktısı) dayanır.
import { ACI, ACI_TWIN, nearestAci, hexToRgb, rgbIntToHex, setLayerColor } from './colors.js';
import { t } from './i18n.js';

// ---------------- Maske bitleri (AutoCAD LayerStateMasks) ----------------
export const LS = { ON: 1, FROZEN: 2, LOCK: 4, PLOT: 8, NEWVPFREEZE: 16, COLOR: 32, LTYPE: 64, LWEIGHT: 128, PLOTSTYLE: 256, TRANSPARENCY: 1024 };
/** AutoCAD her durumda 512 bitini yazar; geri yükleme 65536 ekleyebilir — okurken yok sayılır */
const LS_ALWAYS = 512;
/** VoltCAD'in geri yükleyebildiği özellikler (arayüz sırası) */
export const LS_PROPS = [
  { bit: LS.ON, key: 'off', label: t('Açık/Kapalı') },
  { bit: LS.FROZEN, key: 'frozen', label: t('Dondurulmuş/Çözük') },
  { bit: LS.LOCK, key: 'locked', label: t('Kilitli/Kilitsiz') },
  { bit: LS.PLOT, key: 'plot', label: t('Çizdir') },
  { bit: LS.COLOR, key: 'color', label: t('Renk') },
  { bit: LS.LTYPE, key: 'lt', label: t('Çizgi tipi') },
  { bit: LS.LWEIGHT, key: 'lw', label: t('Çizgi kalınlığı') },
  { bit: LS.TRANSPARENCY, key: 'transparency', label: t('Saydamlık') },
];
export const MASK_ALL = LS_PROPS.reduce((m, p) => m | p.bit, 0);
/** Yeni durumda varsayılan maske: tüm özellikler */
export const DEFAULT_MASK = MASK_ALL;

/** Büyük/küçük harf ve Türkçe İ/ı duyarsız anahtar (AutoCAD katman adları harf duyarsızdır) */
export const fold = (s) => String(s ?? '').toUpperCase().replace(/İ/g, 'I');
/** Katman kimliği: harf duyarsız ama KABLO_I ≠ KABLO_İ, ı ≠ i (AutoCAD'de ayrı katmanlardır); fold yalnız yazılan adlar ve çakışma denetimi içindir */
export const layerKey = (s) => String(s ?? '').replace(/ı/g, '\uE001').replace(/İ/g, '\uE002').toUpperCase();

/** Katmanın durum kaydına giren özellikleri */
export function snapLayer(L) {
  return {
    off: !!L.off, frozen: !!L.frozen, locked: !!L.locked, plot: L.plot !== false,
    color: typeof L.color === 'string' && /^#[0-9a-f]{6}$/i.test(L.color) ? L.color.toLowerCase() : '#ffffff',
    lt: L.lt ? String(L.lt).toUpperCase() : '', lw: L.lw == null || !(L.lw >= 0) ? null : +L.lw,
    transparency: Math.max(0, Math.min(90, Math.round(+L.transparency || 0))),
    ...(ACI_TWIN.has(L.aci) && ACI[L.aci].toLowerCase() === String(L.color).toLowerCase() ? { aci: L.aci } : {}), // renkten geri bulunamayan indeks
  };
}

// ---------------- Ad doğrulama ----------------
/** AutoCAD sembol adı kuralı: boş olamaz, < > / \ " : ; ? * | , = ` içeremez, 255 karakteri aşamaz. Hata metni ya da null. */
export function validateName(name) {
  const n = String(name ?? '').trim();
  if (!n) return t('Ad boş olamaz');
  if (n.length > 255) return t('Ad 255 karakterden uzun olamaz');
  if (/[<>/\\":;?*|,=`]/.test(n)) return t('Ad şu karakterleri içeremez: < > / \\ " : ; ? * | , = `');
  return null;
}

// ---------------- Durum deposu ----------------
export function statesOf(doc) {
  if (!(doc.layerStates instanceof Map)) doc.layerStates = new Map();
  return doc.layerStates;
}
export function listStates(doc) {
  return [...statesOf(doc).values()].sort((a, b) => a.name.localeCompare(b.name, 'tr', { numeric: true }));
}
export function getState(doc, name) { return statesOf(doc).get(fold(String(name ?? '').trim())) || null; }

/** Geçerli katman özelliklerinden durum üretir (belgeye eklemez) */
export function captureState(doc, name, { desc = '', mask = DEFAULT_MASK, current = null } = {}) {
  const layers = [...doc.layers.values()].map((L) => ({ name: L.name, ...snapLayer(L) }));
  return { name: String(name).trim(), desc: String(desc || ''), mask: (mask & MASK_ALL) || 0, current: current && doc.layers.has(current) ? current : null, layers };
}

/** Durumu kaydeder. overwrite=false iken aynı adda durum varsa hata fırlatır. */
export function saveState(doc, state, { overwrite = false } = {}) {
  const err = validateName(state?.name);
  if (err) throw new Error(err);
  const S = statesOf(doc), k = fold(state.name.trim());
  if (S.has(k) && !overwrite) throw new Error(t('"{name}" adında katman durumu var', { name: state.name }));
  const st = normalizeState(state);
  S.set(k, st);
  doc.dirty = true;
  return st;
}

export function deleteState(doc, name) {
  const S = statesOf(doc), k = fold(String(name ?? '').trim());
  if (!S.has(k)) return false;
  S.delete(k); doc.dirty = true;
  return true;
}

export function renameState(doc, oldName, newName) {
  const S = statesOf(doc), k = fold(String(oldName ?? '').trim());
  const st = S.get(k);
  if (!st) throw new Error(t('"{name}" katman durumu yok', { name: oldName }));
  const nn = String(newName ?? '').trim();
  const err = validateName(nn);
  if (err) throw new Error(err);
  const nk = fold(nn);
  if (nk !== k && S.has(nk)) throw new Error(t('"{name}" adında katman durumu var', { name: nn }));
  // sırayı koru (Map'te yeniden kur)
  const entries = [...S.entries()].map(([kk, v]) => (kk === k ? [nk, { ...v, name: nn }] : [kk, v]));
  S.clear(); for (const [kk, v] of entries) S.set(kk, v);
  doc.dirty = true;
  return S.get(nk);
}

/** Dış kaynaktan gelen (.vcad / .las / DXF) durumu güvenli biçime getirir */
export function normalizeState(s) {
  const seen = new Set();
  const layers = [];
  for (const L of Array.isArray(s?.layers) ? s.layers : []) {
    if (!L || L.name == null || String(L.name) === '') continue;
    const k = String(L.name); // birebir ad: KABLO_I ile KABLO_İ iki ayrı katmandır
    if (seen.has(k)) continue;
    seen.add(k);
    layers.push({ name: String(L.name), ...snapLayer(L) });
  }
  const mask = Number.isFinite(+s?.mask) ? (+s.mask & MASK_ALL) : DEFAULT_MASK;
  return { name: String(s?.name ?? '').trim(), desc: String(s?.desc ?? ''), mask, current: s?.current ? String(s.current) : null, layers };
}

// ---------------- Geri yükleme ----------------
const PROP_KEYS = LS_PROPS.map((p) => [p.bit, p.key]);

/**
 * Durumun belgeye uygulanması için katman düzenlemelerini hesaplar (uygulamaz).
 * @param {object} opts mask: geri yüklenecek özellikler (varsayılan durumun maskesi);
 *   offMissing: durumda olmayan katmanları kapat (AutoCAD "Turn off layers not found in layer state");
 *   setCurrent: durumun geçerli katmanını geçerli yap; currentLayer: şu anki geçerli katman.
 * @returns {{edits: Array<{name, before, after}>, current: string|null, missing: string[], keptThawed: string|null}}
 */
export function computeRestore(doc, state, { mask = state.mask, offMissing = false, setCurrent = true, currentLayer = null } = {}) {
  const edits = [];
  const docKeys = new Map([...doc.layers.keys()].map((n) => [layerKey(n), n]));
  const inDoc = (n) => (doc.layers.has(n) ? n : docKeys.get(layerKey(n))); // birebir ad önceliklidir
  const byName = new Map(); // çizimdeki katman → durum girdisi
  for (const L of state.layers) { const n = inDoc(L.name); if (n != null && (!byName.has(n) || L.name === n)) byName.set(n, L); }
  const missing = state.layers.filter((L) => inDoc(L.name) == null).map((L) => L.name);
  let current = currentLayer && doc.layers.has(currentLayer) ? currentLayer : null;
  if (setCurrent && state.current) {
    const hit = inDoc(state.current);
    if (hit && !hit.includes('|')) current = hit; // dış referans katmanı geçerli olamaz (AutoCAD)
  }
  let keptThawed = null;
  for (const L of doc.layers.values()) {
    const before = snapLayer(L);
    const after = { ...before };
    const s = byName.get(L.name);
    if (s) {
      for (const [bit, key] of PROP_KEYS) if (mask & bit) after[key] = s[key];
      if (mask & LS.COLOR) { if (s.aci) after.aci = s.aci; else delete after.aci; }
    } else if (offMissing) after.off = true;
    // geçerli katman dondurulamaz (AutoCAD kuralı)
    if (current && L.name === current && after.frozen) { after.frozen = false; keptThawed = L.name; }
    if (!sameSnap(before, after)) edits.push({ name: L.name, before, after });
  }
  return { edits, current, missing, keptThawed };
}

function sameSnap(a, b) {
  return a.off === b.off && a.frozen === b.frozen && a.locked === b.locked && a.plot === b.plot && a.color === b.color && a.aci === b.aci && a.lt === b.lt && a.lw === b.lw && a.transparency === b.transparency;
}

/** Düzenlemeleri uygular: side = 'after' (ileri) | 'before' (geri al) */
export function applyEdits(doc, edits, side = 'after') {
  for (const ed of edits) {
    const L = doc.layers.get(ed.name);
    if (!L) continue;
    const v = ed[side];
    L.off = v.off; L.frozen = v.frozen; L.locked = v.locked; setLayerColor(L, v.color, v.aci); L.lt = v.lt; L.lw = v.lw; L.transparency = v.transparency;
    if (v.plot === false) L.plot = false; else delete L.plot;
  }
}

/** Hangi düzenlemeler katmanı görünmez yaptı (seçimden düşürmek için) */
export function hiddenBy(edits, side = 'after') {
  return new Set(edits.filter((e) => e[side].off || e[side].frozen).map((e) => e.name));
}

// ---------------- AutoCAD joker eşleme (WCMATCH) ----------------
const ALPHA = 'A-Za-zÀ-ɏĞğİıŞşÇçÖöÜü';
function compileAlt(p) {
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '`' && i + 1 < p.length) { re += esc(p[++i]); continue; }
    if (c === '*') re += '.*';
    else if (c === '?') re += '.';
    else if (c === '#') re += '[0-9]';
    else if (c === '@') re += `[${ALPHA}]`;
    else if (c === '.') re += `[^${ALPHA}0-9]`;
    else if (c === '[') {
      const j = p.indexOf(']', i + 2);
      if (j < 0) { re += esc(c); continue; }
      let body = p.slice(i + 1, j); let neg = false;
      if (body[0] === '~' && body.length > 1) { neg = true; body = body.slice(1); }
      // a-z aralıkları korunur, diğer özel karakterler kaçırılır
      const cls = body.replace(/[\\\]^]/g, (m) => '\\' + m);
      re += `[${neg ? '^' : ''}${cls}]`;
      i = j;
    } else re += esc(c);
  }
  // Ters aralık ([Z-A]) gibi geçersiz sınıflar RegExp'te SyntaxError verir; AutoCAD WCMATCH bu durumda yalnızca eşleşmez → null
  try { return new RegExp(`^${re}$`, 's'); } catch { return null; }
}
const esc = (c) => c.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
function splitAlts(p) {
  const out = []; let cur = ''; let br = false;
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '`' && i + 1 < p.length) { cur += c + p[++i]; continue; }
    if (c === '[') br = true; else if (c === ']') br = false;
    if (c === ',' && !br) { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}
const wcCache = new Map();
/** AutoCAD WCMATCH: `*` `?` `#` `@` `.` `[...]` `[~...]` `~desen` (değil) `,` (veya) `` ` `` (kaçış); harf duyarsız */
function compileWc(pattern) {
  const P = fold(pattern);
  let alts = wcCache.get(P);
  if (alts === undefined) {
    alts = splitAlts(P).map((a) => (a.startsWith('~') && a.length > 1 ? { neg: true, re: compileAlt(a.slice(1)) } : { neg: false, re: compileAlt(a) }));
    if (alts.some((a) => !a.re)) alts = null; // geçersiz desen: hiçbir şeyle eşleşmez (hata fırlatmaz)
    if (wcCache.size > 500) wcCache.clear();
    wcCache.set(P, alts);
  }
  return alts;
}
export function wcmatch(str, pattern) {
  const alts = compileWc(pattern);
  if (!alts) return false;
  const s = fold(str);
  return alts.some((a) => a.re.test(s) !== a.neg);
}
/**
 * Komut satırında yazılan katman adları / desenleri → listedeki adlar. Birebir ad (sonra harf duyarsız ad) desenden önce gelir:
 * "KAT.1" yalnız KAT.1'dir (KAT-1 değil), "E#1" de bulunur. Joker içermeyen ve eşleşmeyen ad boş döner.
 */
export function namesMatching(names, text) {
  const all = [...names], one = (p) => (all.includes(p) ? p : all.find((n) => fold(n) === fold(p)));
  const s = String(text ?? '').trim(), whole = one(s);
  if (whole !== undefined) return [whole];
  const hit = new Set();
  for (const p of splitAlts(s).map((x) => x.trim()).filter(Boolean)) {
    const n = one(p);
    if (n !== undefined) hit.add(n); else if (/[*?#@~[`]/.test(p)) for (const k of all) if (wcmatch(k, p)) hit.add(k);
  }
  return all.filter((n) => hit.has(n));
}
/** Desen geçerli mi (ör. [Z-A] ters aralığı geçersizdir) */
export function wcValid(pattern) { return compileWc(pattern) !== null; }

// ---------------- Katman filtreleri ----------------
/**
 * Özellik filtresi: {type:'prop', name, invert?, rules:{name?, desc?, color?, on?, frozen?, locked?, plot?, lt?, lw?, transparency?, used?}}
 *   name/desc/lt: joker deseni; color: "1,3,#ff8000" (ACI ya da onaltılı, virgülle); on/frozen/locked/used: true|false|null(önemsiz);
 *   lw: "0.25" mm, "25" (mm×100) ya da "varsayılan"; transparency: "0", ">=50", "<>0" gibi.
 * Grup filtresi: {type:'group', name, invert?, layers:[katman adları]}
 */
export function filterMatch(L, f, { counts = null } = {}) {
  if (!f) return true;
  let ok;
  if (f.type === 'group') {
    ok = groupSet(f).has(layerKey(L.name));
  } else {
    const r = f.rules || {};
    ok = true;
    if (ok && r.name) ok = wcmatch(L.name, r.name);
    if (ok && r.on != null) ok = !L.off === !!r.on;
    if (ok && r.frozen != null) ok = !!L.frozen === !!r.frozen;
    if (ok && r.locked != null) ok = !!L.locked === !!r.locked;
    if (ok && r.plot != null) ok = (L.plot !== false) === !!r.plot;
    if (ok && r.desc) ok = wcmatch(L.desc || '', r.desc);
    if (ok && r.used != null && counts) ok = (counts.get(L.name) || 0) > 0 === !!r.used;
    if (ok && r.color) ok = colorMatch(L.color, r.color);
    if (ok && r.lt) ok = wcmatch(L.lt || 'CONTINUOUS', r.lt);
    if (ok && r.lw != null && String(r.lw).trim() !== '') ok = lwMatch(L.lw, r.lw);
    if (ok && r.transparency != null && String(r.transparency).trim() !== '') ok = numMatch(+L.transparency || 0, r.transparency);
  }
  return f.invert ? !ok : ok;
}

// Grup filtresinin harf duyarsız üye kümesi dizi başına önbelleğe alınır (her katmanda yeniden kurulmasın: O(katman × üye) yerine O(katman + üye)).
// Dizi yerinde büyütülür/küçültülürse uzunluk farkı önbelleği tazeler; saveFilter ve renameLayerRefs yeni dizi atar.
const groupCache = new WeakMap();
const EMPTY = new Set();
function groupSet(f) {
  const arr = f.layers;
  if (!Array.isArray(arr)) return EMPTY;
  let c = groupCache.get(arr);
  if (!c || c.n !== arr.length) { c = { n: arr.length, set: new Set(arr.map(layerKey)) }; groupCache.set(arr, c); }
  return c.set;
}

function colorMatch(hex, spec) {
  const c = String(hex || '').toLowerCase();
  return String(spec).split(/[,;\s]+/).filter(Boolean).some((t) => {
    if (/^#?[0-9a-f]{6}$/i.test(t) && (t.startsWith('#') || /[a-f]/i.test(t))) return c === ('#' + t.replace('#', '')).toLowerCase();
    const n = parseInt(t, 10);
    return n >= 1 && n <= 255 && ACI[n].toLowerCase() === c;
  });
}
function lwMatch(lw, spec) {
  const s = String(spec).trim().toLocaleLowerCase('tr');
  if (/^(varsay[ıi]lan|default|-3)$/.test(s)) return lw == null;
  const v = +s.replace(',', '.');
  if (!Number.isFinite(v)) return true;
  const hund = v < 3 && /[.,]/.test(s) ? Math.round(v * 100) : Math.round(v); // 0.25 mm → 25
  return lw === hund;
}
export function numMatch(v, spec) {
  const m = String(spec).trim().replace(',', '.').match(/^(<=|>=|<>|!=|<|>|=)?\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return true;
  const x = +m[2];
  switch (m[1]) {
    case '<': return v < x; case '>': return v > x; case '<=': return v <= x; case '>=': return v >= x;
    case '<>': case '!=': return v !== x;
    default: return v === x;
  }
}

/** Hazır (silinemez) filtreler — AutoCAD "All Used Layers" + elektrik projeleri için */
export const BUILTIN_FILTERS = [
  { key: '*used', type: 'prop', name: t('Kullanılan katmanlar'), rules: { used: true } },
  { key: '*unused', type: 'prop', name: t('Kullanılmayan katmanlar'), rules: { used: false } },
  { key: '*elec', type: 'prop', name: t('Elektrik katmanları (E-*)'), rules: { name: 'E-*' } },
  { key: '*base', type: 'prop', name: t('Altlık katmanları (E-* dışı)'), rules: { name: '~E-*' } },
  { key: '*hidden', type: 'prop', name: t('Kapalı veya dondurulmuş'), rules: { name: '*' }, any: [{ on: false }, { frozen: true }] },
];
/** Hazır filtrelerdeki "any" (VEYA) koşulunu da değerlendiren eşleme */
export function filterMatchAny(L, f, ctx) {
  if (!f) return true;
  if (f.any) {
    const ok = f.any.some((r) => filterMatch(L, { type: 'prop', rules: r }, ctx));
    return f.invert ? !ok : ok;
  }
  return filterMatch(L, f, ctx);
}

export function filtersOf(doc) {
  if (!Array.isArray(doc.layerFilters)) doc.layerFilters = [];
  return doc.layerFilters;
}

export function normalizeFilter(f) {
  if (!f || !f.name) return null;
  const name = String(f.name).trim();
  if (!name) return null;
  if (f.type === 'group') return { type: 'group', name, invert: !!f.invert, layers: [...new Set((f.layers || []).map(String))] };
  const r = f.rules || {};
  const tri = (v) => (v === true || v === false ? v : null);
  const str = (v) => (v == null ? '' : String(v));
  return { type: 'prop', name, invert: !!f.invert, rules: { name: str(r.name), color: str(r.color), on: tri(r.on), frozen: tri(r.frozen), locked: tri(r.locked), used: tri(r.used), lt: str(r.lt), lw: str(r.lw), transparency: str(r.transparency), ...(tri(r.plot) == null ? {} : { plot: r.plot }), ...(r.desc ? { desc: str(r.desc) } : {}) } };
}

export function saveFilter(doc, f, oldName = null) {
  const n = normalizeFilter(f);
  if (!n) throw new Error(t('Filtre adı boş olamaz'));
  const err = validateName(n.name);
  if (err) throw new Error(err);
  if (n.type === 'prop') {
    if (n.rules.name && !wcValid(n.rules.name)) throw new Error(t('Geçersiz ad deseni: {pattern}', { pattern: n.rules.name }));
    if (n.rules.desc && !wcValid(n.rules.desc)) throw new Error(t('Geçersiz açıklama deseni: {pattern}', { pattern: n.rules.desc }));
    if (n.rules.lt && !wcValid(n.rules.lt)) throw new Error(t('Geçersiz çizgi tipi deseni: {pattern}', { pattern: n.rules.lt }));
  }
  const list = filtersOf(doc);
  const oi = oldName != null ? list.findIndex((x) => fold(x.name) === fold(oldName)) : -1;
  const clash = list.findIndex((x) => fold(x.name) === fold(n.name));
  if (clash >= 0 && clash !== oi) throw new Error(t('"{name}" adında filtre var', { name: n.name }));
  if (BUILTIN_FILTERS.some((b) => fold(b.name) === fold(n.name))) throw new Error(t('Bu ad hazır bir filtreye ait'));
  if (oi >= 0) list[oi] = n; else list.push(n);
  doc.dirty = true;
  return n;
}

export function deleteFilter(doc, name) {
  const list = filtersOf(doc);
  const i = list.findIndex((x) => fold(x.name) === fold(name));
  if (i < 0) return false;
  list.splice(i, 1); doc.dirty = true;
  return true;
}

/** Grup filtresindeki ve kayıtlı durumlardaki katman adını izler (katman yeniden adlandırılınca; registerLayerRename kancasıyla çağrılır) */
export function renameLayerRefs(doc, oldName, newName) {
  const same = (n) => n === oldName || (layerKey(n) === layerKey(oldName) && !doc.layers.has(n));
  for (const f of filtersOf(doc)) if (f.type === 'group') f.layers = f.layers.map((n) => (same(n) ? newName : n));
  for (const s of statesOf(doc).values()) {
    for (const L of s.layers) if (same(L.name)) L.name = newName;
    if (s.current && same(s.current)) s.current = newName;
  }
}

// ---------------- Hazır elektrik durumları ----------------
// symbols.js katman adları: E-PRIZ, E-AYDINLATMA, E-PANO, E-ZAYIF-AKIM, E-TEK-HAT, E-TOPRAKLAMA; diğer modüller:
// E-LINYE, E-KABLO-ETIKET, E-KOLON, E-CETVEL, E-METRAJ, E-HESAP, E-AYD-HESAP. Kurallar sırayla denenir, ilk eşleşen uygulanır;
// hiçbir kurala uymayan katmana dokunulmaz.
export const WEAK_PATTERN = 'E-ZAYIF*,E-ZA-*,E-DATA*,E-TEL*,E-TV*,E-UYDU*,E-CCTV*,E-KAMERA*,E-YANGIN*,E-ALARM*,E-GUVENLIK*,E-INTERKOM*,E-DIAFON*,E-SES*,E-ANONS*,E-BMS*,E-KARTLI*,E-NETWORK*,E-FIBER*';
export const LIGHT_PATTERN = 'E-AYD*,E-ARMATUR*,E-ACIL*,E-LINYE*,E-PANO*,E-KABLO-ETIKET*,E-TEK-HAT*';
export const PRESETS = [
  { key: 'kuvvetli', name: t('Kuvvetli akım'), desc: t('Zayıf akım katmanları kapanır, diğer E-* katmanları açılır; altlığa dokunulmaz'),
    rules: [{ match: WEAK_PATTERN, set: { off: true } }, { match: 'E-*', set: { off: false, frozen: false } }] },
  { key: 'zayif', name: t('Zayıf akım'), desc: t('Yalnız zayıf akım (data, TV, CCTV, yangın, ses…) E-* katmanları açık; altlığa dokunulmaz'),
    rules: [{ match: WEAK_PATTERN, set: { off: false, frozen: false } }, { match: 'E-*', set: { off: true } }] },
  { key: 'aydinlatma', name: t('Aydınlatma'), desc: t('Aydınlatma, linye, pano, tek hat ve kablo etiketi açık; priz ve zayıf akım kapalı'),
    rules: [{ match: LIGHT_PATTERN, set: { off: false, frozen: false } }, { match: 'E-*', set: { off: true } }] },
  { key: 'altlik', name: t('Altlık soluk'), desc: t('E-* dışındaki (mimari) katmanlar %70 saydam ve kilitli; E-* katmanları opak ve kilitsiz'),
    rules: [{ match: 'E-*', set: { transparency: 0, locked: false } }, { match: '*', set: { transparency: 70, locked: true } }] },
  { key: 'normal', name: t('Altlık normal'), desc: t('Tüm katmanlar açık, çözük, kilitsiz ve opak'),
    rules: [{ match: '*', set: { off: false, frozen: false, locked: false, transparency: 0 } }] },
];

export function getPreset(key) { return PRESETS.find((p) => p.key === key || fold(p.name) === fold(key)) || null; }

/** Hazır durumun düzenlemeleri (computeRestore ile aynı biçim) */
export function computePreset(doc, preset, { currentLayer = null } = {}) {
  const edits = [];
  let keptThawed = null;
  for (const L of doc.layers.values()) {
    const rule = preset.rules.find((r) => wcmatch(L.name, r.match));
    if (!rule) continue;
    const before = snapLayer(L);
    const after = { ...before, ...rule.set };
    if (currentLayer && L.name === currentLayer && after.frozen) { after.frozen = false; keptThawed = L.name; }
    if (!sameSnap(before, after)) edits.push({ name: L.name, before, after });
  }
  return { edits, current: currentLayer, missing: [], keptThawed };
}

// ---------------- Renk / saydamlık / kalınlık kodlaması ----------------
/** 440: 0 = opak; aksi halde 0x02000000 | alfa (alfa = 255·(1 − t/100)) */
export function trToCode(t) {
  const v = Math.max(0, Math.min(90, +t || 0));
  if (!v) return 0;
  return 0x02000000 | Math.floor(255 * (100 - v) / 100); // AutoCAD: %50 → 127
}
export function codeToTr(c) {
  const n = Number(c) >>> 0;
  if (!(n & 0x02000000)) return 0;
  const a = n & 0xff;
  const t = Math.round((1 - a / 255) * 100);
  return Math.max(0, Math.min(90, t));
}
/** {aci, tc}: tc = 92 gerçek renk (0xC2RRGGBB, işaretli 32 bit) ya da null */
export function colorCodes(hex) {
  const h = /^#[0-9a-f]{6}$/i.test(hex) ? hex.toLowerCase() : '#ffffff';
  const aci = h === '#000000' ? 7 : nearestAci(h);
  if (ACI[aci].toLowerCase() === h) return { aci, tc: null };
  const [r, g, b] = hexToRgb(h);
  return { aci, tc: (0xc2000000 | (r << 16) | (g << 8) | b) | 0 };
}
function colorFrom(aci, tc) {
  const t = tc == null ? null : Number(tc) >>> 0;
  if (t != null && (t >>> 24) === 0xc2) return rgbIntToHex(t);
  const a = Math.abs(parseInt(aci, 10));
  return a >= 1 && a <= 255 ? ACI[a] : '#ffffff';
}
const lwFrom = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) && n >= 0 ? n : null; };
const flagsOf = (L) => (L.off ? 1 : 0) | (L.frozen ? 2 : 0) | (L.locked ? 4 : 0) | (L.plot !== false ? 8 : 0);
const ltDxf = (lt) => (!lt || lt === 'CONTINUOUS' ? 'Continuous' : lt === 'BYLAYER' ? 'ByLayer' : lt === 'BYBLOCK' ? 'ByBlock' : lt);

/** DXF metin kodlaması: ASCII dışı → \U+XXXX (dxf2004.js ile aynı) */
export const encDxf = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7e]/g, (c) => '\\U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
export const decDxf = (s) => String(s ?? '').replace(/\\U\+([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

// ---------------- .las (LAYERSTATE dışa / içe aktarma) ----------------
export function exportLas(states) {
  const P = [[0, 'LAYERSTATEDICTIONARY']];
  for (const s of states) {
    P.push([0, 'LAYERSTATE'], [1, encDxf(s.name)], [91, String((s.mask & MASK_ALL) | LS_ALWAYS)], [301, encDxf(s.desc || '')], [290, '0'], [302, encDxf(s.current || '0')]);
    for (const L of s.layers) {
      const { aci, tc } = L.aci ? { aci: L.aci, tc: null } : colorCodes(L.color);
      P.push([8, encDxf(L.name)], [90, String(flagsOf(L))], [62, String(aci)]);
      if (tc != null) P.push([92, String(tc)]);
      P.push([370, String(L.lw != null ? L.lw : -3)], [6, encDxf(ltDxf(L.lt))], [2, `Color_${aci}`], [440, String(trToCode(L.transparency))]);
    }
  }
  return P.map(([c, v]) => `${String(c).padStart(3, ' ')}\r\n${v}`).join('\r\n') + '\r\n';
}

/** .las metnini durumlara çevirir (bilinmeyen kodlar ve LAYERSTATEPROPERTIES gibi ek bölümler atlanır) */
export function parseLas(text) {
  const lines = String(text ?? '').replace(/^﻿/, '').split(/\r\n|\r|\n/);
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const c = parseInt(lines[i].trim(), 10);
    if (!Number.isFinite(c)) { i--; continue; } // boş satır kayması
    pairs.push([c, lines[i + 1]]);
  }
  const out = [];
  let cur = null, L = null, inState = false;
  const endLayer = () => { if (cur && L) cur.layers.push(L); L = null; };
  for (const [c, v] of pairs) {
    if (c === 0) {
      endLayer();
      inState = v.trim().toUpperCase() === 'LAYERSTATE';
      if (inState) { cur = { name: '', desc: '', mask: DEFAULT_MASK, current: null, layers: [], _tc: null }; out.push(cur); }
      continue;
    }
    if (!inState || !cur) continue;
    if (c === 8) { endLayer(); L = { name: decDxf(v), _aci: 7, _tc: null }; continue; }
    if (!L) {
      if (c === 1) cur.name = decDxf(v).trim();
      else if (c === 91) cur.mask = (parseInt(v, 10) || 0) & MASK_ALL;
      else if (c === 301) cur.desc = decDxf(v);
      else if (c === 302) cur.current = decDxf(v).trim() || null;
      continue;
    }
    applyLayerCode(L, c, v, null);
  }
  endLayer();
  return out.filter((s) => s.name).map((s) => normalizeState(finishLayers(s)));
}

function applyLayerCode(L, c, v, ltByHandle) {
  switch (c) {
    case 90: { const f = parseInt(v, 10) || 0; L.off = !!(f & 1); L.frozen = !!(f & 2); L.locked = !!(f & 4); L.plot = !!(f & 8); break; }
    case 62: L._aci = v; break;
    case 92: L._tc = v; break;
    case 420: L._tc = (0xc2000000 | (parseInt(v, 10) & 0xffffff)) | 0; break;
    case 370: L.lw = lwFrom(v); break;
    case 6: L.lt = decDxf(v).toUpperCase(); break;
    case 331: if (ltByHandle) { const n = ltByHandle.get(String(v).toUpperCase()); if (n != null) L.lt = String(n).toUpperCase(); } break;
    case 440: L.transparency = codeToTr(v); break;
    default: break;
  }
}
function finishLayers(s) {
  s.layers = s.layers.map((L) => {
    const { _aci, _tc, ...rest } = L;
    const lt = rest.lt === 'CONTINUOUS' || rest.lt === 'BYLAYER' ? '' : rest.lt;
    const a = _tc == null ? Math.abs(parseInt(_aci, 10)) : 0;
    return { ...rest, lt: lt || '', color: colorFrom(_aci, _tc), ...(ACI_TWIN.has(a) ? { aci: a } : {}) };
  });
  return s;
}

// ---------------- DXF: XRECORD ↔ durum ----------------
const pairOf = (g) => (Array.isArray(g) ? [+g[0], g[1]] : [+g.code, g.value]);

/**
 * XRECORD veri listesi (libredwg biçimi [{code, value}] ya da [[code, value]]) → durum.
 * Katman girdisi 330 (tutamaç) ya da 8 (ad) ile başlar. libredwg DXF okuyucusu XRECORD içindeki 330/331 tutamaçlarını
 * düşürdüğünden, tutamaçsız girdiler 90 koduyla ayrılır ve adları `index` (VoltCAD'in VOLTCAD_LAYERSTATES kaydı:
 * [{name, lt}] aynı sırada) ile eşlenir — yalnız girdi sayısı tutuyorsa. Adı bulunamayan girdi atlanır.
 */
export function stateFromXrecord(name, data, { layerByHandle = new Map(), ltByHandle = new Map(), index = null } = {}) {
  const st = { name: decDxf(name), desc: '', mask: DEFAULT_MASK, current: null, layers: [] };
  const pairs = (data || []).map(pairOf);
  // girdi sayısı (adlı ya da adsız)
  let blocks = 0, open = false, seen90 = false;
  for (const [c] of pairs) {
    if (c === 330 || c === 8) { blocks++; open = true; seen90 = false; } else if (c === 90) { if (!open || seen90) { blocks++; open = true; } seen90 = true; }
  }
  const idx = Array.isArray(index) && index.length === blocks ? index : null;
  let L = null, k = -1;
  const endLayer = () => { if (L && L.name) st.layers.push(L); L = null; };
  const start = (n) => { endLayer(); k++; L = { name: n || idx?.[k]?.name || '', _aci: 7, _tc: null, _lt: false }; };
  for (const [c, v] of pairs) {
    if (c === 330 || c === 8) { start(c === 8 ? decDxf(v) : layerByHandle.get(String(v).toUpperCase())); continue; }
    if (c === 90 && (!L || L._90)) start(null);
    if (!L) {
      if (c === 91) st.mask = (parseInt(v, 10) || 0) & MASK_ALL;
      else if (c === 301) st.desc = decDxf(v);
      else if (c === 302) st.current = decDxf(v).trim() || null;
      continue;
    }
    if (c === 90) L._90 = true;
    if (c === 6 || (c === 331 && ltByHandle.has(String(v).toUpperCase()))) L._lt = true;
    applyLayerCode(L, c, v, ltByHandle);
  }
  endLayer();
  // çizgi tipi tutamacı okunamadıysa dizin kaydındaki ad; o da yoksa çizgi tipi geri yüklenmez (yanlışlıkla Continuous yapmamak için)
  for (const L of st.layers) {
    if (L._lt) continue;
    const ix = idx?.find((x) => x.name === L.name) ?? idx?.find((x) => layerKey(x.name) === layerKey(L.name)) ?? null;
    if (ix && ix.lt != null) L.lt = String(ix.lt).toUpperCase(); else st.mask &= ~LS.LTYPE;
  }
  for (const L of st.layers) { delete L._90; delete L._lt; }
  return normalizeState(finishLayers(st));
}

/** Durum → XRECORD gövdesi (100 AcDbXrecord sonrası). layerHandle/ltHandle: ad → tutamaç (yoksa katman atlanır) */
export function xrecordPairs(state, { layerHandle, ltHandle }) {
  const P = [[280, '1'], [91, String((state.mask & MASK_ALL) | LS_ALWAYS)], [301, encDxf(state.desc || '')], [290, '0'], [302, encDxf(state.current || '0')]];
  for (const L of state.layers) {
    const h = layerHandle(L.name);
    if (!h) continue; // çizimde olmayan katman: AutoCAD biçimi katmanı tutamaçla bağlar
    const { aci, tc } = L.aci ? { aci: L.aci, tc: null } : colorCodes(L.color);
    P.push([330, h], [90, String(flagsOf(L))], [62, String(aci)]);
    if (tc != null) P.push([92, String(tc)]);
    P.push([370, String(L.lw != null ? L.lw : -3)]);
    const lh = ltHandle(L.lt || 'CONTINUOUS') || ltHandle('CONTINUOUS');
    if (lh) P.push([331, lh]);
    P.push([1, `Color_${aci}`], [440, String(trToCode(L.transparency))]);
  }
  return P;
}

/** VoltCAD dizin sözlüğü (adlandırılmış nesne sözlüğünde): AutoCAD bilmediği girdiyi olduğu gibi korur ve yok sayar */
export const INDEX_DICT = 'VOLTCAD_LAYERSTATES';
/** Dizin XRECORD gövdesi: 280 1, 1 durum adı, katman başına 3 ad + 6 çizgi tipi (ACAD_LAYERSTATES girdi sırasıyla; libredwg XRECORD içindeki 8 ve 330–369 kodlarını düşürdüğünden 3 kullanılır) */
export function indexPairs(state, layers) {
  return [[280, '1'], [1, encDxf(state.name)], ...layers.flatMap((L) => [[3, encDxf(L.name)], [6, encDxf(ltDxf(L.lt))]])];
}
function indexFromPairs(pairs) {
  const out = [];
  for (const [c, v] of pairs) {
    if (c === 3) out.push({ name: decDxf(v), lt: null });
    else if (c === 6 && out.length) { const lt = decDxf(v).toUpperCase(); out[out.length - 1].lt = lt === 'CONTINUOUS' || lt === 'BYLAYER' ? '' : lt; }
  }
  return out;
}

/** libredwg nesnelerinden (DICTIONARY + XRECORD) durum listesi — çalışan iş parçacığında kullanılır */
export function layerStatesFromLibredwg(objects, tables) {
  try {
    const dicts = objects?.DICTIONARY || [];
    const xrecs = new Map((objects?.XRECORD || []).map((x) => [String(x.handle).toUpperCase(), x]));
    if (!xrecs.size) return [];
    const layerByHandle = new Map((tables?.LAYER?.entries || []).map((l) => [String(l.handle).toUpperCase(), l.name]));
    const ltByHandle = new Map((tables?.LTYPE?.entries || []).map((l) => [String(l.handle).toUpperCase(), l.name]));
    const dictOf = (key) => {
      for (const d of dicts) {
        const h = Object.entries(d.entries || {}).find(([k]) => String(k).toUpperCase() === key)?.[1];
        if (h) { const x = dicts.find((y) => String(y.handle).toUpperCase() === String(h).toUpperCase()); if (x) return x; }
      }
      return null;
    };
    // VoltCAD dizin kaydı: durum adı → [{name, lt}] (ACAD_LAYERSTATES girdileriyle aynı sırada)
    const indexes = new Map();
    for (const [name, xh] of Object.entries(dictOf(INDEX_DICT)?.entries || {})) {
      const x = xrecs.get(String(xh).toUpperCase());
      if (x) indexes.set(fold(decDxf(name)), indexFromPairs((x.data || []).map(pairOf)));
    }
    const out = [];
    const seen = new Set();
    for (const [name, xh] of Object.entries(dictOf('ACAD_LAYERSTATES')?.entries || {})) {
      const x = xrecs.get(String(xh).toUpperCase());
      if (!x || seen.has(fold(name))) continue;
      seen.add(fold(name));
      const st = stateFromXrecord(name, x.data, { layerByHandle, ltByHandle, index: indexes.get(fold(decDxf(name))) });
      if (st.name && st.layers.length) out.push(st);
      else if (st.name) console.warn(`Katman durumu "${st.name}": katmanlar tanımlanamadı, atlandı`);
    }
    return out;
  } catch { return []; } // okunamazsa çizim yine açılır
}

// ---------------- DXF 2004 yazımı (registerDxfFinalizer) ----------------
/** LAYER tablosuna uzantı sözlüğü, OBJECTS'e ACAD_LAYERSTATES sözlüğü ve XRECORD'lar ekler */
export function layerStatesDxfFinalizer(w) {
  const doc = w.doc;
  const states = doc?.layerStates instanceof Map ? listStates(doc) : [];
  if (!states.length) return;
  const { P, find, H } = w;
  const ts = find((p, i) => p[0] === 0 && p[1] === 'TABLE' && P[i + 1]?.[0] === 2 && P[i + 1][1] === 'LAYER');
  if (ts < 0) return;
  const te = find((p) => p[0] === 0 && p[1] === 'ENDTAB', ts);
  const tHi = find((p, i) => p[0] === 5 && i > ts, ts);
  if (tHi < 0 || tHi > te) return;
  // tablo başlığında zaten uzantı sözlüğü varsa (şablon değişirse) dokunma
  if (P[tHi + 1]?.[0] === 102 && P[tHi + 1][1] === '{ACAD_XDICTIONARY') return;
  const tableH = P[tHi][1];
  // katman ve çizgi tipi tutamaçları (ad → tutamaç)
  const recHandles = (type, from, to) => {
    const m = new Map();
    for (let i = from; i < to; i++) {
      if (P[i][0] !== 0 || P[i][1] !== type) continue;
      let h = null, n = null;
      for (let j = i + 1; j < to && P[j][0] !== 0; j++) { if (P[j][0] === 5 && h == null) h = P[j][1]; else if (P[j][0] === 2 && n == null) n = P[j][1]; }
      if (h && n != null) m.set(layerKey(decDxf(n)), h).set('=' + decDxf(n), h); // '=': birebir ad
    }
    return m;
  };
  const lyH = recHandles('LAYER', ts, te);
  const lts = find((p, i) => p[0] === 0 && p[1] === 'TABLE' && P[i + 1]?.[1] === 'LTYPE');
  const ltH = lts >= 0 ? recHandles('LTYPE', lts, find((p) => p[0] === 0 && p[1] === 'ENDTAB', lts)) : new Map();
  const os = find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'OBJECTS');
  if (os < 0) return;
  // adlandırılmış nesne sözlüğü (OBJECTS'in ilk DICTIONARY'si, sahibi 0)
  const nod = find((p, i) => p[0] === 0 && p[1] === 'DICTIONARY', os);
  const nodH = nod >= 0 && P[nod + 1]?.[0] === 5 ? P[nod + 1][1] : null;
  const layerHandle = (n) => lyH.get('=' + n) ?? lyH.get(layerKey(n)), ltHandle = (n) => ltH.get('=' + n) ?? ltH.get(layerKey(n));
  const xd = H(), lsd = H(), ixd = nodH ? H() : null;
  const recs = states.map((s) => ({ s, h: H(), ih: ixd ? H() : null }));
  const objs = [
    [0, 'DICTIONARY'], [5, xd], [330, tableH], [100, 'AcDbDictionary'], [280, '1'], [281, '1'], [3, 'ACAD_LAYERSTATES'], [350, lsd],
    [0, 'DICTIONARY'], [5, lsd], [102, '{ACAD_REACTORS'], [330, xd], [102, '}'], [330, xd], [100, 'AcDbDictionary'], [281, '1'],
    ...recs.flatMap(({ s, h }) => [[3, encDxf(s.name)], [350, h]]),
    ...recs.flatMap(({ s, h }) => [[0, 'XRECORD'], [5, h], [102, '{ACAD_REACTORS'], [330, lsd], [102, '}'], [330, lsd], [100, 'AcDbXrecord'],
      ...xrecordPairs(s, { layerHandle, ltHandle })]),
  ];
  if (ixd) {
    for (const p of [[0, 'DICTIONARY'], [5, ixd], [102, '{ACAD_REACTORS'], [330, nodH], [102, '}'], [330, nodH], [100, 'AcDbDictionary'], [281, '1'],
      ...recs.flatMap(({ s, ih }) => [[3, encDxf(s.name)], [350, ih]]),
      ...recs.flatMap(({ s, ih }) => [[0, 'XRECORD'], [5, ih], [102, '{ACAD_REACTORS'], [330, ixd], [102, '}'], [330, ixd], [100, 'AcDbXrecord'],
        ...indexPairs(s, s.layers.filter((L) => layerHandle(L.name)))])]) objs.push(p);
  }
  // ekleme sırası: önce OBJECTS sonu, sonra (daha önceki konumlar) NOD girdisi ve LAYER tablo başlığı
  const oe = find((p) => p[0] === 0 && p[1] === 'ENDSEC', os);
  const tail = P.splice(oe); for (const l of [objs, tail]) for (const p of l) P.push(p); // splice(…objs) çok katmanlı çizimde yığını taşırırdı
  if (ixd) { let k = nod + 1; while (k < P.length && P[k][0] !== 0) k++; P.splice(k, 0, [3, INDEX_DICT], [350, ixd]); }
  P.splice(tHi + 1, 0, [102, '{ACAD_XDICTIONARY'], [360, xd], [102, '}']);
}

// ---------------- .vcad (belge kapsamlı veri) ----------------
export function serializeLayerData(doc) {
  const states = doc.layerStates instanceof Map ? listStates(doc) : [];
  const filters = Array.isArray(doc.layerFilters) ? doc.layerFilters : [];
  if (!states.length && !filters.length) return undefined;
  return { states: structuredClone(states), filters: structuredClone(filters) };
}
export function restoreLayerData(doc, data) {
  const S = new Map();
  for (const s of data?.states || []) { const n = normalizeState(s); if (n.name && !validateName(n.name)) S.set(fold(n.name), n); }
  doc.layerStates = S;
  doc.layerFilters = (data?.filters || []).map(normalizeFilter).filter(Boolean);
}
/** DWG/DXF yükleme kancası: dosyadaki durumlar; filtreler sıfırlanır */
export function applyLoadedStates(doc, list) {
  restoreLayerData(doc, { states: list || [], filters: [] });
}
