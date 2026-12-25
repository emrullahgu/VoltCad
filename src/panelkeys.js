// Pano adıyla anahtarlanan proje verisi (project.ext.<bölüm>.panels[ad]): bara, ısıl hesap, yerleşim, sanal kablolama…
import { own } from './safeobj.js';

const stores = (project) => Object.values(project?.ext || {}).map((x) => x?.panels).filter((m) => m && typeof m === 'object' && !Array.isArray(m));

// Panoya / devreye adıyla başvuran etüt ayarları: bara alanı ('MCC'), ağ kimliği ('P:MCC', 'M:MCC', 'B:ADP/→MCC', 'C:MCC/1') ya da devre
// anahtarı ('MCC/1'). Hak ediş, keşif ve fiyat kayıtları bilerek dışarıdadır: geçmiş ölçümün adı sonradan değişmez.
const REF_STORES = ['loadflow', 'motorstart', 'motordyn', 'flicker', 'harmflow', 'harmonics', 'gridconn', 'arcflash', 'faultsim', 'dimension', 'tcc', 'unbal'];
const BUS_FIELDS = new Set(['bus', 'pcc', 'panel']);
const setOwn = (o, k, value) => Object.defineProperty(o, k, { value, enumerable: true, configurable: true, writable: true });

/** Başvuru çevirici: (metin, alan adı) → yeni metin. names: projedeki bütün pano adları (yeni ad uygulanmadan önce), keys: panonun devre anahtarları */
function refMapper(from, to, names, keys) {
  // "A" değişirken "A/B" panosunun kimliklerine dokunulmaz
  const longer = names.filter((n) => n !== from && n.startsWith(`${from}/`));
  const head = (s) => s.startsWith(`${from}/`) && !longer.some((n) => s === n || s.startsWith(`${n}/`));
  const body = (s) => (head(s) ? to + s.slice(from.length) : s);
  return (s, field) => {
    if (BUS_FIELDS.has(field) && s === from) return to;
    if (keys.has(s)) return to + s.slice(from.length);
    const m = /^(P|M|B|C|I|circuit):(.*)$/s.exec(s);
    if (!m) return s;
    const [, k, id] = m;
    if (k === 'P' || k === 'M') return id === from ? `${k}:${to}` : s;
    if (k === 'I') return id.endsWith(`/${from}`) ? `I:${id.slice(0, -from.length)}${to}` : s;
    let v = body(id);
    if (k === 'B' && v.endsWith(`/→${from}`)) v = v.slice(0, -from.length) + to;
    return `${k}:${v}`;
  };
}
/** Değerler ve nesne anahtarları yerinde çevrilir */
function walkRefs(o, map, depth = 0) {
  if (!o || typeof o !== 'object' || depth > 12) return;
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (typeof v === 'string') { const n = map(v, k); if (n !== v) o[k] = n; } else walkRefs(v, map, depth + 1);
    if (Array.isArray(o)) continue;
    const nk = map(k, '');
    if (nk !== k) { const x = o[k]; delete o[k]; setOwn(o, nk, x); }
  }
}
function renameRefs(project, doc, from, to) {
  const list = project?.list || [], pn = list.find((p) => p.name === from || p.name === to);
  const keys = new Set([...(pn?.circuits || []).map((c) => `${from}/${c.no}`), ...list.filter((p) => p.parent === from || p.parent === to).map((p) => `${from}/→${p.name}`)]);
  const map = refMapper(from, to, list.map((p) => p.name), keys);
  for (const k of REF_STORES) walkRefs(own(project?.ext || {}, k), map);
  walkRefs(doc?._tray3d?.sel, map);
  walkRefs(doc?.vcSchemgen?.settings?.overrides, map);
  const net = doc?.net;
  if (!net) return;
  walkRefs(net, map);
  for (const c of net.couplings || []) for (const k of ['a', 'b']) if (c[k] === from) c[k] = to;
  for (const b of net.buses || []) if (b.name === from) b.name = to;
}

/**
 * Pano yeniden adlandırıldı: ayarları yeni ada taşınır (yeni adın sahipsiz eski kaydı varsa yerini alır); ağ modeli ve etütlerdeki
 * başvurular da yeni ada çevrilir (yoksa ikinci trafo, kompanzasyon ya da kilit sessizce hesaptan çıkardı).
 * doc: çizim (doc.net ağ modeli); üst panosu bu pano olan panoların parent alanını çağıran değiştirir.
 */
export function renamePanelData(project, from, to, doc = null) {
  if (!from || !to || from === to) return;
  renameRefs(project, doc, from, to);
  for (const m of stores(project)) {
    const v = own(m, from);
    if (v === undefined) continue;
    delete m[from];
    Object.defineProperty(m, to, { value: v, enumerable: true, configurable: true, writable: true }); // "__proto__" adı da güvenli
  }
}
/** Pano silindi: ayarları da silinir (yoksa raporda sahipsiz kalır) */
export function dropPanelData(project, name) { for (const m of stores(project)) if (own(m, name) !== undefined) delete m[name]; }
