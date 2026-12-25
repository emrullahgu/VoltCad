// Ü5.2 — Çalışma alanları (AutoCAD Workspaces): saf mantık, DOM yok. Ayrıntı: docs/features/workspaces.md
// Komutlar ve arayüz: src/ext/workspace.js. Palet düzeni: src/ui/dock/model.js. Durum çubuğu: src/cmdline/statusbar.js.
//
// Depo (localStorage 'voltcad.workspaces'):
//   { v, current: id, autosave: bool, label: bool, items: [{ id, name, hidden, data }] }
//   data: { layout: palet yerleşimi, status: { hidden: [durum çubuğunda gizlenen düğmeler] } }
//   items sırası menü sırasıdır. Yerleşik 'default' hep vardır; data null ise fabrika düzenidir.
//
// İşlevler depoyu yerinde değiştirir; ad hataları WsError (code) olarak fırlatılır, metni arayüz verir.
import { normalizeLayout, defaultLayout } from '../ui/dock/model.js';
import { ribbonPrefs } from '../ui/menu/model.js';

export const WS_KEY = 'voltcad.workspaces';
export const WS_VERSION = 1;
export const DEFAULT_ID = 'default';
export const MAX_NAME = 80;
export const MAX_ITEMS = 100;
export const PROFILE_FORMAT = 'voltcad-profile';
export const PROFILE_VERSION = 1;
export const PROFILE_MAX_BYTES = 2 * 1024 * 1024;

/** Yerleşik çalışma alanının her arayüz dilinde geçerli adları (betikler dilden bağımsız çalışsın) */
export const DEFAULT_ALIASES = Object.freeze(['Varsayılan', 'Drafting & Annotation', 'Default']);

export class WsError extends Error { constructor(code) { super(code); this.name = 'WsError'; this.code = code; } }

/** Yazılan ad: tırnaksız, tek boşluklu */
export const cleanName = (s) => String(s ?? '').normalize('NFC').trim().replace(/^"([^]*)"$/, '$1').replace(/\s+/g, ' ').trim();
/** Karşılaştırma: büyük/küçük harf ve i/ı ayrımı yok */
export const foldName = (s) => cleanName(s).toLocaleUpperCase('tr-TR').replace(/İ/g, 'I');

const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const statusOf = (s) => ({ hidden: Array.isArray(s?.hidden) ? [...new Set(s.hidden.filter((x) => typeof x === 'string' && x && x.length < 40))].slice(0, 64) : [] });
const barsOf = (b) => ({ menubar: b.menubar !== false, toolbar: b.toolbar !== false });

/** Anlık görüntü (derin kopya, doğrulanmış). Yüklü olmayan eklentinin paleti atılmaz; uygulanırken süzülür. */
export function makeData(layout, status, ribbon, bars) {
  const data = { layout: normalizeLayout(isObj(layout) ? JSON.parse(JSON.stringify(layout)) : null), status: statusOf(status) };
  if (isObj(ribbon)) data.ribbon = ribbonPrefs(ribbon); // eski profiller mevcut şeridi değiştirmez
  if (isObj(bars)) data.bars = barsOf(bars); // menü çubuğu ve sol araç çubuğu; eski kayıtlarda yoktur
  return data;
}
export const factoryData = ({ rtl = false, height } = {}) => ({ layout: defaultLayout({ rtl }), status: { hidden: [] }, ribbon: ribbonPrefs(null, { height }), bars: barsOf({}) });
const dataOf = (d) => (isObj(d) && isObj(d.layout) ? makeData(d.layout, d.status, d.ribbon, d.bars) : null);

/** Geçersiz ad kodu | null. Yasak karakterler AutoCAD simge tablosu kurallarıdır */
export function nameProblem(S, name, exceptId = null) {
  const n = cleanName(name);
  if (!n) return 'empty';
  if (n.length > MAX_NAME) return 'long';
  if (/[<>/\\":;?*|=`\u0000-\u001f]/.test(n)) return 'chars';
  const hit = findWs(S, n);
  return hit && hit.id !== exceptId ? 'exists' : null;
}

/** Kayıtlı (güvenilmeyen) depoyu doğrular; bozuk öğeler atılır. defaultName: yerleşik alanın arayüz dilindeki adı */
export function normalizeStore(raw, { defaultName = DEFAULT_ALIASES[0] } = {}) {
  const def = { id: DEFAULT_ID, name: defaultName, hidden: false, data: null };
  const S = { v: WS_VERSION, current: DEFAULT_ID, autosave: false, label: false, items: [def] };
  if (!isObj(raw) || raw.v !== WS_VERSION) return S;
  const ids = new Set();
  let at = 0; // yerleşik alanın menüdeki sırası
  for (const it of Array.isArray(raw.items) ? raw.items : []) {
    if (!isObj(it) || typeof it.id !== 'string' || ids.has(it.id) || (S.items.length >= MAX_ITEMS && it.id !== DEFAULT_ID)) continue; // yerleşik alanın yeri baştan sayılıdır: sonda dursa da düzeni atılmaz
    const data = dataOf(it.data);
    if (it.id === DEFAULT_ID) { Object.assign(def, { hidden: !!it.hidden, data }); at = S.items.length - 1; }
    else {
      if (!/^w\d{1,6}$/.test(it.id) || !data || nameProblem(S, it.name)) continue;
      S.items.push({ id: it.id, name: cleanName(it.name), hidden: !!it.hidden, data });
    }
    ids.add(it.id);
  }
  S.items.shift();
  S.items.splice(at, 0, def);
  S.current = S.items.some((x) => x.id === raw.current) ? raw.current : DEFAULT_ID;
  S.autosave = raw.autosave === true;
  S.label = raw.label === true;
  return S;
}

export const byId = (S, id) => S.items.find((x) => x.id === id) || null;
export const currentWs = (S) => byId(S, S.current) || byId(S, DEFAULT_ID);
/** Ada göre bulur (yerleşik alan her dildeki adıyla bulunur) */
export function findWs(S, name) {
  const f = foldName(name);
  if (!f) return null;
  const user = S.items.find((x) => x.id !== DEFAULT_ID && foldName(x.name) === f);
  if (user) return user;
  const def = byId(S, DEFAULT_ID);
  return [def.name, ...DEFAULT_ALIASES].some((a) => foldName(a) === f) ? def : null;
}

function newId(S) { let n = 1; while (byId(S, 'w' + n)) n++; return 'w' + n; }
function add(S, name, data, hidden = false) {
  if (S.items.length >= MAX_ITEMS) throw new WsError('full');
  const w = { id: newId(S), name: cleanName(name), hidden, data };
  S.items.push(w);
  return w;
}

/** Görüntüyü bu adla kaydeder ve geçerli yapar; ad varsa üstüne yazar (onay arayüzün işi). */
export function saveAs(S, name, data) {
  let w = findWs(S, name);
  if (w) w.data = data;
  else {
    const p = nameProblem(S, name);
    if (p) throw new WsError(p);
    w = add(S, name, data);
  }
  S.current = w.id;
  return w;
}

/**
 * Çalışma alanına geçer. WSAUTOSAVE açıkken ayrılınan alanın değişiklikleri kaydedilir (AutoCAD); geçerli alan yeniden
 * seçilirse kaydedilmez, kayıtlı hâline döner.
 * @param {() => object} snapshot o anki düzen
 * @returns {object} uygulanacak görüntü
 */
export function switchTo(S, id, snapshot, opts) {
  const w = byId(S, id);
  if (!w) throw new WsError('missing');
  if (S.autosave && id !== S.current) currentWs(S).data = snapshot();
  S.current = id;
  return w.data ? dataOf(w.data) : factoryData(opts);
}

/** Yerleşik alanı fabrika düzenine döndürüp ona geçer; kullanıcı alanlarına dokunmaz */
export function resetDefault(S, snapshot, opts) {
  if (S.autosave && S.current !== DEFAULT_ID) currentWs(S).data = snapshot();
  byId(S, DEFAULT_ID).data = null;
  S.current = DEFAULT_ID;
  return factoryData(opts);
}

export function rename(S, id, name) {
  const w = byId(S, id);
  if (!w) throw new WsError('missing');
  if (id === DEFAULT_ID) throw new WsError('builtin');
  const p = nameProblem(S, name, id);
  if (p) throw new WsError(p);
  w.name = cleanName(name);
  return w;
}
/** Geçerli ve yerleşik alan silinemez (AutoCAD geçerli alanı sildirmez) */
export function remove(S, id) {
  if (!byId(S, id)) throw new WsError('missing');
  if (id === DEFAULT_ID) throw new WsError('builtin');
  if (id === S.current) throw new WsError('current');
  S.items = S.items.filter((x) => x.id !== id);
}

// ---------------------------------------------------------------- profil dosyası (JSON)
/** live: o anki (kaydedilmemiş olabilen) düzen */
export function exportProfile(S, live) {
  return JSON.stringify({
    format: PROFILE_FORMAT, version: PROFILE_VERSION,
    current: S.current, autosave: S.autosave, label: S.label, live,
    workspaces: S.items.map((w) => ({ id: w.id, name: w.name, hidden: w.hidden, data: w.data })),
  }, null, 1);
}
/** Profil metnini okur. Hata: WsError 'json' | 'format' | 'version' */
export function parseProfile(text) {
  let o;
  try { o = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch { throw new WsError('json'); }
  if (!isObj(o) || o.format !== PROFILE_FORMAT || !Array.isArray(o.workspaces)) throw new WsError('format');
  if (o.version !== PROFILE_VERSION) throw new WsError('version');
  const store = normalizeStore({ v: WS_VERSION, current: o.current, autosave: o.autosave, label: o.label, items: o.workspaces });
  return { store, live: dataOf(o.live), dropped: o.workspaces.length - store.items.length + (o.workspaces.some((w) => w?.id === DEFAULT_ID) ? 0 : 1) };
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** İçe aktarmada içeriği farklı olan aynı adlı alanlar: [{in, own}] */
export function profileConflicts(S, P) {
  const out = [];
  for (const w of P.store.items) {
    const own = w.id === DEFAULT_ID ? byId(S, DEFAULT_ID) : findWs(S, w.name);
    if (own?.data && w.data && !same(own.data, w.data)) out.push({ in: w, own });
  }
  return out;
}
/**
 * Profili depoya katar. replace: çakışan aynı adlı alan değiştirilir; değilse "Ad (2)" gibi depoda ve dosyada boş bir adla eklenir.
 * activate: dosyadaki geçerli alan, otomatik kayıt ve etiket ayarı alınır.
 * @returns {{added: number, replaced: number, apply: object|null}} apply: uygulanacak görüntü (activate)
 */
export function mergeProfile(S, P, { replace = false, activate = false, rtl = false, height } = {}) {
  let added = 0, replaced = 0;
  // eşler aktarmadan önce belirlenir: bu aktarmada eklenen "Ad (2)" dosyadaki sonraki alanla eşleşip ezilmesin
  const owns = new Map(P.store.items.map((w) => [w.id, w.id === DEFAULT_ID ? byId(S, DEFAULT_ID) : findWs(S, w.name)]));
  const map = new Map(), clash = new Set(profileConflicts(S, P).map((c) => c.in.id));
  const fresh = P.store.items.filter((w) => w.data && (clash.has(w.id) ? !replace : !owns.get(w.id))).length;
  if (S.items.length + fresh > MAX_ITEMS) throw new WsError('full'); // yarım aktarma olmasın
  for (const w of P.store.items) {
    const own = owns.get(w.id);
    if (own && !(clash.has(w.id) && !replace)) {
      if (w.data && !same(own.data, w.data)) { own.data = w.data; replaced++; }
      map.set(w.id, own.id);
      continue;
    }
    const base = w.id === DEFAULT_ID ? own.name : w.name;
    let name = base;
    for (let n = 2; findWs(S, name) || (n > 2 && findWs(P.store, name)); n++) name = `${base.slice(0, MAX_NAME - 6)} (${n})`;
    map.set(w.id, add(S, name, w.data, w.hidden).id);
    added++;
  }
  if (!activate) return { added, replaced, apply: null };
  S.current = map.get(P.store.current) || DEFAULT_ID;
  S.autosave = P.store.autosave;
  S.label = P.store.label;
  return { added, replaced, apply: P.live || currentWs(S).data || factoryData({ rtl, height }) };
}
