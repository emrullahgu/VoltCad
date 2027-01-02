// Çizim sekmeleri (Ü5.9) — pano / hesap projesi (project) dosya başına saklanır. DOM yok; depo: localStorage benzeri nesne.
//
// .vcad projeyi kendi içinde taşır. DWG / DXF'te taşıyacak yer yoktur: eskiden tek "son proje" (voltcad.panels) hangi çizim
// açılırsa ona kalıyordu. Sekmelerle birlikte her çizimin projesi yoluna (yol yoksa adına) göre bu cihazda tutulur.
import { nameKey } from '../filename.js';
import { pathKey } from './model.js';
import { VD_DEFAULTS } from '../panel.js';
import { RATING_DEFAULTS } from '../cabinet.js';
import { extContent, isExtStart, extPart } from '../ext-api.js';
import { extUnused } from '../extblank.js';
import { t, N_ } from '../i18n.js';

export const PROJECTS_KEY = 'voltcad.panels.byfile';
export const NO_KEY = '-';
export const STORE_V = 2; // 2: yeni çizimin projesi dosya adıyla saklanmaz. Önceki sürümler saklardı; onların kaydında v yoktur
export const MAX_CHARS = 3e6; // bütün kayıtlar için üst sınır: aynı depodaki uygulama ayarlarına yer kalır
const isDrawing = (n) => /\.(dwg|dxf)$/i.test(String(n || ''));

/** Çizimin proje anahtarları (açıldığı ve kaydedildiği dosya; ikisi de yoksa adı + tarayıcıdaki dosya kimliği). .vcad ya da adsız çizim: boş */
export function projectKeys({ fileName, filePath, savePath, fileId } = {}) {
  const keys = [...new Set([filePath, savePath].filter(isDrawing).map(pathKey))];
  return keys.length ? keys : !filePath && isDrawing(fileName) ? ['ad:' + nameKey(fileName) + (fileId ? '#' + fileId : '')] : [];
}
/** Kimliği tanınmayan dosyanın adıyla saklanmış projeler (yeniden eskiye): kullanıcıya sorulmadan kullanılmaz. others: başka dosya olduğu bilinen kimlikler */
export function projectsByName(store, fileName, others = []) {
  const [k0] = projectKeys({ fileName });
  if (!k0) return [];
  return Object.entries(readProjects(store).map).filter(([k, r]) => (k === k0 || (k.startsWith(k0 + '#') && !others.includes(k.slice(k0.length + 1)))) && r?.p?.list?.length)
    .map(([, r]) => r).sort((a, b) => (b.t || 0) - (a.t || 0));
}
export function readProjects(store) {
  try { const o = JSON.parse(store.getItem(PROJECTS_KEY) || '{}'); return { v: o.v || 0, owner: typeof o.owner === 'string' ? o.owner : null, map: o.map && typeof o.map === 'object' ? o.map : {} }; } catch { return { v: 0, owner: null, map: {} }; }
}
/** Çizim yokken PANO'da yazan sahiplik notu ('' : gerek yok). owner: çizimin anahtarı; NO_KEY (.vcad, yeni çizim) ad taşımaz */
export function ownerNote(owner) {
  if (!owner) return '';
  const name = owner === NO_KEY ? '' : owner.replace(/^ad:(.*\.\w+)#\w+$/, '$1').replace(/^ad:/, '').split('/').pop().replace(/i\u0307/g, 'i'), rest = t('Yeni çizim boş pano listesiyle başlar; burada değişiklik yaparsanız panolar yeni çizime geçer.');
  return `${name ? t('Açık çizim yok. Bu panolar önceki oturumdaki "{name}" çizimine aittir.', { name }) : t('Açık çizim yok. Bu panolar önceki oturumda kullanılan çizime aittir.')} ${rest}`;
}
/** Saklanan proje (yoksa null) */
export function projectFor(store, keys) {
  const { map } = readProjects(store);
  for (const k of keys) {
    const p = Object.hasOwn(map, k) ? map[k]?.p : null;
    if (!p?.list?.length) continue;
    const c = structuredClone(p); // a: saklanırken kendiliğinden oluşmuş durumda olan ayarlar; geri okununca da kullanıcı verisi sayılmaz
    for (const n of map[k].a || []) if (c.ext?.[n]) extPart(c.ext[n]);
    return c;
  }
  return null;
}
/**
 * Projeyi saklar ve "voltcad.panels" kaydının sahibini yazar. blank: boş proje JSON'u — hiç kaydı olmayan çizim için yazılmaz.
 * Başka çizimin kaydı hiçbir zaman silinmez (tek kopyadır). Yer yoksa yazılmaz → false: çağıran kullanıcıyı uyarır. Yazıldıysa / gerek yoksa true
 * owner: anahtarı olmayan çizimde (.vcad, yeni çizim) NO_KEY verilir; null, proje hiçbir çizimin değil demektir (başlangıç ekranı)
 */
export function storeProject(store, keys, project, { blank = '', now = Date.now(), owner = keys[0] || null } = {}) {
  const st = readProjects(store), json = JSON.stringify(project);
  const auto = Object.keys(project?.ext || {}).filter((n) => isExtStart(project.ext[n])); // projectFor
  let dirty = false;
  const moved = st.owner !== owner || st.v !== STORE_V;
  st.owner = owner; st.v = STORE_V;
  for (const k of keys) {
    const old = Object.hasOwn(st.map, k) ? JSON.stringify(st.map[k].p) : null;
    if (old === json || (old == null && json === blank)) continue;
    st.map[k] = { t: now, p: JSON.parse(json), ...(auto.length ? { a: auto } : {}) }; dirty = true;
  }
  if (!dirty && !moved) return true;
  const out = JSON.stringify(st);
  if (dirty && out.length > MAX_CHARS && out.length > (store.getItem(PROJECTS_KEY) || '').length) return false;
  try { store.setItem(PROJECTS_KEY, out); return true; } catch { return !dirty; }
}

/** Çizimin kayıtlarının şimdiki hâli: {anahtar → kayıt | null}. revertProjects'e {anahtar → {r: bu kayıt, p: sekmenin son yazdığı JSON}} verilir */
export function recordsOf(store, keys) { const { map } = readProjects(store); return Object.fromEntries(keys.map((k) => [k, Object.hasOwn(map, k) ? map[k] : null])); }
/** Kaydın içeriği hâlâ json ise işaretler. s: çizim kaydedildi, "Hayır, kaydetme" bu kaydı geri alamaz; h: dışa aktarılan kopyanın özeti (dosya
 *  sonradan değiştiyse açılışta sorulur); ikisi de yoksa kullanıcı "bu dosyanın" demiştir, özet silinir */
export function markRecord(store, keys, json, { s = 0, h = '', now = Date.now() } = {}) {
  const st = readProjects(store);
  let n = 0;
  for (const k of keys) {
    const r = Object.hasOwn(st.map, k) ? st.map[k] : null;
    if (!r || (h ? r.s : !s && !r.h) || JSON.stringify(r.p) !== json) continue;
    delete r.h; if (s) { r.s = 1; r.t = now; } if (h) r.h = h;
    n++;
  }
  if (n) try { store.setItem(PROJECTS_KEY, JSON.stringify(st)); } catch { /* yer yok: kayıt işaretsiz kalır */ }
}
/** "Hayır, kaydetme": kayıtlar eski hâline döner. Başka pencerenin arada yazdığı (p tutmaz) ya da kaydedilmiş (s) kayda ve öbür dosyalarınkine dokunulmaz */
export function revertProjects(store, base) {
  const st = readProjects(store);
  let n = 0;
  for (const [k, { r, p }] of Object.entries(base || {})) {
    if (Object.hasOwn(st.map, k) && (st.map[k].s || JSON.stringify(st.map[k].p) !== p)) continue;
    if (r) st.map[k] = r; else delete st.map[k];
    n++;
  }
  if (n) try { store.setItem(PROJECTS_KEY, JSON.stringify(st)); } catch { return 0; }
  return n;
}

/** Boş alanlar atılmış kopya: pencere açılınca oluşan boş ayarlar değişiklik sayılmaz; açıkça yazılan 0 ve false sayılır */
function filled(x) {
  if (Array.isArray(x)) return x.length ? x.map((v) => filled(v) ?? null) : undefined;
  if (x && typeof x === 'object') { const e = Object.entries(x).map(([k, v]) => [k, filled(v)]).filter(([, v]) => v !== undefined); return e.length ? Object.fromEntries(e) : undefined; }
  return x === '' || x == null ? undefined : x;
}
const LOGS = new Set(['dwgout', 'dwginplace']); // yalnız son DWG yazımının özeti: program yazar, kullanıcı verisi değildir
/** STANDARDS penceresinin boş hâli: başka oturumda saklanmış ya da .vcad'den okunmuş kayıtta da kullanıcı verisi değildir */
const blankStd = (k, v) => k === 'standards' && !!v && !v.files?.length && v.builtin !== false && !v.live && !Object.keys(v.ignored || {}).length;
/** PANO, pano yerleşimi ve boyutlandırma pencereleri panoya bu alanları açılırken ekler; uid iç kimliktir. Boş alanları filled() atar */
const withDefaults = (p) => (p && typeof p === 'object' ? Object.assign({ ...VD_DEFAULTS, mainRcdType: '', iec61439: null }, p, { mainRcdType: p.mainRcdType || 'A', iec61439: { ...RATING_DEFAULTS, ...p.iec61439 }, uid: null }) : p); // sıra sabit kalsın diye Object.assign
/** Projenin .vcad'e yazılan içeriğinin imzası. Kendiliğinden oluşan hesap ayarları (ext-api extData) sayılmaz. Etkin pano (cur) görünümdür; kaynak penceresinin açılış değerleri (400 V, c = 1,1) değişiklik değildir */
export function projectSig(p) {
  if (!p) return 'null';
  const { list, cur, source, ...rest } = p, s = filled(source);
  if (s && +s.Ur === 400) delete s.Ur;
  if (s && +s.c === 1.1) delete s.c;
  if (rest.ext) rest.ext = Object.fromEntries(Object.entries(rest.ext).filter(([k, v]) => !LOGS.has(k) && !blankStd(k, v)).map(([k, v]) => [k, extContent(v)]).filter(([, v]) => v !== undefined));
  return JSON.stringify([Array.isArray(list) ? list.map((p) => filled(withDefaults(p)) ?? null) : list, filled(s), filled(rest)]);
}

const some = (k) => (d) => d[k]?.length > 0;
/** Projenin adıyla söylenen bölümleri: [ad, {ext anahtarı: gerçekten verisi var mı | 1}, yalnız ayar mı] */
const PARTS = [
  [N_('arazi yüzeyleri'), { pvterrain: some('terrains') }],
  [N_('okunan parseller ve vaziyet planı'), { geomap: (d) => some('parcels')(d) || some('plans')(d) }],
  [N_('çapraz kontrol işaretleri ve alanları'), { crosscheck: 1 }],
  [N_('GES yerleşimleri'), { pvlayout: some('layouts') }],
  [N_('GES string tasarımları ve hesapları'), { pvstrings: some('designs'), pvelec: 1, pvcomm: 1, pvyield: 1, pvweather: some('sets') }],
  [N_('ilerleme ve hakediş kayıtları'), { progress: 1 }],
  [N_('keşif, maliyet ve şartname verisi'), { boqcost: 1, budget: 1 }],
  [N_('aydınlatma verisi'), Object.fromEntries(['photometry', 'ugr', 'lightcalc', 'lightreport', 'lightenergy', 'lightviz', 'maint', 'outdoor', 'gldf', 'radiosity', 'room'].map((k) => [k, 1]))],
  [N_('pano yerleşimi ve kablolaması'), { cabinet: 1, vwire: 1, cabviews: 1, thermal: 1 }],
  [N_('proje kataloğu'), { catalog: some('items') }],
  [N_('rapor ve revizyon bilgileri'), { reports: 1 }],
  [N_('yayın listesi ve tablo düzenleri'), { publish: 1, datagrid: 1 }, true],
];
const PLANE = { tilt: 30, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'ashrae', horizonDiffuse: false }; // src/ext/pvweather.js başlangıcı
/** Asıl verisi (yerleşim, iklim serisi) boşken de girilmiş olabilen ayarlar: konum, aralık ve güneş hesabı, düzlem */
const SIDE = { pvlayout: (d) => d.site?.lon != null || !!d.pitchCalc || !!d.sunCalc, pvweather: (d) => !!d.plane && Object.keys(PLANE).some((k) => d.plane[k] !== PLANE[k]) };
const NAMED = new Set(PARTS.flatMap(([, k]) => Object.keys(k)));
/** Projede gerçekten olan ve DXF / DWG'ye yazılmayan veri, adıyla (arayüz dilinde): {lost, settings}. blank: boş proje */
export function projectParts(p, blank) {
  const out = { lost: [], settings: [] };
  if (!p) return out;
  const { list, cur, source, meta, ext = {}, ...rest } = p, has = (x) => projectSig(x) !== projectSig({ list: [] });
  const live = Object.keys(ext).filter((k) => has({ list: [], ext: { [k]: ext[k] } }) && !extUnused(k, extContent(ext[k])));
  if (projectSig({ list, source }) !== projectSig({ list: blank?.list, source: blank?.source })) out.lost.push(t('pano cetvelleri, devreler ve pano hesap ayarları'));
  if (has({ list: [], meta: { ...meta, date: '' } }) || /* tarihi pencereler kendiliğinden yazar */ Object.keys(ext.fields?.custom || {}).length) out.lost.push(t('proje bilgileri (DWGPROPS)'));
  for (const [label, keys, set] of PARTS) if (live.some((k) => (keys[k] === 1 ? true : keys[k]?.(ext[k])))) out[set ? 'settings' : 'lost'].push(t(label));
  if (has({ list: [], ...rest }) || live.some((k) => !NAMED.has(k) && k !== 'fields')) out.lost.push(t('öbür hesap ayarları ve sonuçları'));
  else if (live.some((k) => SIDE[k]?.(ext[k]))) out.settings.push(t('öbür hesap ayarları ve sonuçları'));
  return out;
}
