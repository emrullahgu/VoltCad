// Çizim sekmeleri (Ü5.9) — pano / hesap projesi (project) dosya başına saklanır. DOM yok; depo: localStorage benzeri nesne.
//
// .vcad projeyi kendi içinde taşır. DWG / DXF'te taşıyacak yer yoktur: eskiden tek "son proje" (voltcad.panels) hangi çizim
// açılırsa ona kalıyordu. Sekmelerle birlikte her çizimin projesi yoluna (yol yoksa adına) göre bu cihazda tutulur.
import { nameKey } from '../filename.js';
import { pathKey } from './model.js';

export const PROJECTS_KEY = 'voltcad.panels.byfile';
export const MAX_PROJECTS = 60;
const isDrawing = (n) => /\.(dwg|dxf)$/i.test(String(n || ''));

/** Çizimin proje anahtarları (açıldığı ve kaydedildiği dosya; ikisi de yoksa adı). .vcad ya da adsız çizim: boş */
export function projectKeys({ fileName, filePath, savePath } = {}) {
  const keys = [...new Set([filePath, savePath].filter(isDrawing).map(pathKey))];
  return keys.length ? keys : !filePath && isDrawing(fileName) ? ['ad:' + nameKey(fileName)] : [];
}
export function readProjects(store) {
  try { const o = JSON.parse(store.getItem(PROJECTS_KEY) || '{}'); return { owner: typeof o.owner === 'string' ? o.owner : null, map: o.map && typeof o.map === 'object' ? o.map : {} }; } catch { return { owner: null, map: {} }; }
}
/** Saklanan proje (yoksa null) */
export function projectFor(store, keys) {
  const { map } = readProjects(store);
  for (const k of keys) { const p = Object.hasOwn(map, k) ? map[k]?.p : null; if (p?.list?.length) return structuredClone(p); }
  return null;
}
/**
 * Projeyi saklar ve "voltcad.panels" kaydının sahibini yazar. blank: boş proje JSON'u — hiç kaydı olmayan çizim için yazılmaz.
 * Yer kalmazsa en eski kayıtlar düşer. Yazıldıysa / gerek yoksa true
 */
export function storeProject(store, keys, project, { blank = '', now = Date.now() } = {}) {
  const st = readProjects(store), json = JSON.stringify(project), owner = keys[0] || null;
  let dirty = st.owner !== owner;
  st.owner = owner;
  for (const k of keys) {
    const old = Object.hasOwn(st.map, k) ? JSON.stringify(st.map[k].p) : null;
    if (old === json || (old == null && json === blank)) continue;
    st.map[k] = { t: now, p: JSON.parse(json) }; dirty = true;
  }
  if (!dirty) return true;
  const order = Object.keys(st.map).sort((a, b) => st.map[a].t - st.map[b].t);
  while (order.length > MAX_PROJECTS) delete st.map[order.shift()];
  for (;;) {
    try { store.setItem(PROJECTS_KEY, JSON.stringify(st)); return true; } catch {
      const k = order.find((x) => !keys.includes(x));
      if (!k) return false;
      order.splice(order.indexOf(k), 1); delete st.map[k];
    }
  }
}

/** Boş alanlar atılmış kopya: pencere açılınca oluşan boş ayarlar değişiklik sayılmaz; açıkça yazılan 0 ve false sayılır */
function filled(x) {
  if (Array.isArray(x)) return x.length ? x.map((v) => filled(v) ?? null) : undefined;
  if (x && typeof x === 'object') { const e = Object.entries(x).map(([k, v]) => [k, filled(v)]).filter(([, v]) => v !== undefined); return e.length ? Object.fromEntries(e) : undefined; }
  return x === '' || x == null ? undefined : x;
}
/** Projenin .vcad'e yazılan içeriğinin imzası. Etkin pano (cur) görünümdür; kaynak penceresinin açılış değerleri (400 V, c = 1,1) değişiklik değildir */
export function projectSig(p) {
  if (!p) return 'null';
  const { list, cur, source, ...rest } = p, s = filled(source);
  if (s && +s.Ur === 400) delete s.Ur;
  if (s && +s.c === 1.1) delete s.c;
  return JSON.stringify([list, filled(s), filled(rest)]);
}
