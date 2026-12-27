// Dış referans sembol işlemleri — saf mantık (DOM yok): referansı yeniden adlandırma ve tek tek sembol bağlama (XBIND).
// Veri modeli ve çekirdek: src/xref.js. Arayüz: src/ext/xref.js, src/ext/xrefdlg.js. Belge: docs/features/xref.md.
import {
  isXrefBlock, dependentsOf, renameRefs, renameLtypeStyles, renameHostRefs, bindTargetName, sanitizeName, referencesOf, pickLayerProps, xrefOfDependent, settleImage,
} from './xref.js';
import { blockRefName } from './blockref.js';
import { t } from './i18n.js';

const up = (s) => String(s || '').toUpperCase();
const hasCI = (map, n) => { const u = up(n); for (const k of map?.keys() || []) if (up(k) === u) return true; return false; };
const refill = (map, rows) => { map.clear(); for (const [k, v] of rows) map.set(k, v); };

/** Dış referans yeniden adlandırılabilir mi → hata metni | null */
export function xrefNameError(doc, name, to) {
  const b = doc.blocks.get(name);
  if (!isXrefBlock(b)) return t('"{name}" dış referansı yok', { name });
  if ([...referencesOf(doc, name).blocks].some((p) => isXrefBlock(doc.blocks.get(p)) || xrefOfDependent(doc, p))) return t('"{name}" iç içe dış referanstır; adı üst referans dosyasından gelir ve burada değiştirilemez', { name });
  if (!to || sanitizeName(to) !== to) return t('Geçersiz ad: {name} (< > / \\ " : ; ? * | , = ` kullanılamaz)', { name: to || '' });
  if (up(to) !== up(name)) {
    if (hasCI(doc.blocks, to)) return t('"{name}" adında blok zaten var', { name: to });
    if ([doc.layers, doc.blocks, doc.ltypes, doc.textStyles].some((m) => [...(m?.keys() || [])].some((k) => up(k).startsWith(up(to) + '|')))) return t('"{name}|…" adlı semboller zaten var; başka ad girin', { name: to });
  }
  return null;
}

/**
 * Referansı yeniden adlandırır: blok, bütün eklemeleri (model, paftalar, bloklar) ve bağımlı "AD|X" sembolleri birlikte; dosya
 * yolu değişmez. Tablo sırası ve kayıt kimlikleri korunur. xrefTransaction içinde çağrılır.
 * @returns {{changes: object[], linked: Map, newLayers: [eski, yeni][]}}
 */
export function renameXref(doc, name, to) {
  const err = xrefNameError(doc, name, to);
  if (err) throw new Error(err);
  if (name === to) return { changes: [], linked: new Map(), newLayers: [] };
  const D = dependentsOf(doc, name), nn = (k) => to + k.slice(name.length);
  const maps = { layers: new Map(D.layers.map((k) => [k, nn(k)])), blocks: new Map([[name, to], ...D.blocks.map((k) => [k, nn(k)])]), ltypes: new Map(), styles: new Map() };
  const tab = (map, keys, out) => {
    if (!keys.length) return;
    const set = new Set(keys);
    refill(map, [...map].map(([k, d]) => { if (!set.has(k)) return [k, d]; const n = nn(d.name || k); out.set(k, n); return [up(n), { ...d, name: n }]; }));
  };
  tab(doc.textStyles, D.styles, maps.styles);
  tab(doc.ltypes, D.ltypes, maps.ltypes);
  const own = (x) => ({ ...x, ...(x._xdep === name ? { _xdep: to } : {}) });
  refill(doc.layers, [...doc.layers].map(([k, L]) => (maps.layers.has(k) ? [maps.layers.get(k), own({ ...L, name: maps.layers.get(k) })] : [k, L])));
  const swap = (l) => (l?.includes(name) ? l.map((n) => (n === name ? to : n)) : l);
  refill(doc.blocks, [...doc.blocks].map(([k, b]) => {
    const x = b._xref;
    const x2 = isXrefBlock(b) && (x.nested?.includes(name) || x.parents?.includes(name) || (k === name && x.saved))
      ? { ...x, ...(x.nested ? { nested: swap(x.nested) } : {}), ...(x.parents ? { parents: swap(x.parents) } : {}), ...(x.via?.[name] !== undefined ? { via: Object.fromEntries(Object.entries(x.via).map(([q, v]) => [q === name ? to : q, v])) } : {}), ...(k === name && x.saved ? { saved: Object.fromEntries(Object.entries(x.saved).map(([q, v]) => [nn(q), v.lt && up(v.lt).startsWith(up(name) + '|') ? { ...v, lt: up(nn(v.lt)) } : v])) } : {}) } : x;
    if (!maps.blocks.has(k)) return [k, x2 === x ? b : { ...b, _xref: x2 }];
    const n = maps.blocks.get(k);
    return [n, own({ ...b, name: n, ...(x2 ? { _xref: x2 } : {}) })];
  }));
  const ref = renameHostRefs(doc, maps); // bağımlı blokların ve referansın kendi içeriği dahil
  return { ...ref, newLayers: [...maps.layers], ltypeMap: maps.ltypes };
}

export const XBIND_KINDS = ['layers', 'ltypes', 'styles', 'blocks'];
/** Bağlanabilecek bağımlı semboller: [{kind, key, name, xref}] (yüklü referanslar; anonim bloklar listelenmez) */
export function listDependents(doc) {
  const out = [];
  for (const [x, b] of doc.blocks) {
    if (!isXrefBlock(b)) continue;
    const D = dependentsOf(doc, x);
    for (const kind of XBIND_KINDS) for (const key of D[kind]) {
      const name = kind === 'ltypes' ? doc.ltypes.get(key).name || key : kind === 'styles' ? doc.textStyles.get(key).name || key : key;
      if (!name.slice(x.length + 1).startsWith('*')) out.push({ kind, key, name, xref: x });
    }
  }
  return out;
}

/**
 * XBIND: seçilen bağımlı semboller "AD|X" → "AD$0$X" adıyla çizimin kendi sembolü olarak eklenir; referans bağlı kalır ve kendi
 * sembollerini kullanmayı sürdürür. Bloğun kullandığı katman, çizgi tipi, yazı stili ve iç içe bloklar da birlikte gelir.
 * @param {{kind: string, key: string}[]} items
 * @returns {{made: {kind, from, name}[]}}
 */
export function xbindSymbols(doc, items) {
  const T = { layers: doc.layers, ltypes: doc.ltypes, styles: doc.textStyles, blocks: doc.blocks };
  const maps = { layers: new Map(), ltypes: new Map(), styles: new Map(), blocks: new Map() }, made = [];
  const have = {}, anon = new Map(), exists = (kind) => (q) => (have[kind] ||= new Set([...T[kind].keys()].map(up))).has(up(q));
  const need = (kind, n) => {
    const key = kind === 'ltypes' || kind === 'styles' ? up(n) : n;
    const x = n && String(n).includes('|') ? xrefOfDependent(doc, n) : null, src = x && T[kind]?.get(key);
    if (!src || maps[kind].has(key)) return;
    const full = src.name || key, tgt = bindTargetName(full.slice(x.length + 1), x, { exists: exists(kind), anon }).name;
    have[kind].add(up(tgt));
    maps[kind].set(key, tgt); // önce kaydedilir (döngü)
    made.push({ kind, from: full, name: tgt });
    if (kind === 'styles') T.styles.set(up(tgt), { ...src, name: tgt });
    else if (kind === 'ltypes') {
      for (const q of src.elems || []) need('styles', q.style);
      T.ltypes.set(up(tgt), { ...renameLtypeStyles({ ...src, name: tgt }, maps.styles), _keep: true }); // _keep: kullanılmasa da DXF'e yazılır
    } else if (kind === 'layers') {
      need('ltypes', src.lt);
      T.layers.set(tgt, { name: tgt, off: false, frozen: false, locked: false, ...pickLayerProps(src), ...(maps.ltypes.has(up(src.lt)) ? { lt: up(maps.ltypes.get(up(src.lt))) } : {}) });
    } else {
      const nb = { name: tgt, basePoint: src.basePoint, entities: [], _keep: true };
      T.blocks.set(tgt, nb);
      (src.entities || []).forEach(visit);
      nb.entities = (src.entities || []).map((e) => { const c = structuredClone(settleImage(renameRefs(e, maps))); for (const q of [c, ...(c.attribs || [])]) { delete q.uid; delete q.handle; } return c; });
    }
  };
  const visit = (e) => {
    if (!e) return;
    need('layers', e.layer); need('ltypes', e.lineType);
    need('styles', e.text && typeof e.text === 'object' ? e.text.styleName : /TEXT|ATT/.test(e.type) ? e.styleName : null);
    if (blockRefName(e)) need('blocks', e.name);
    (e.attribs || []).forEach(visit);
  };
  for (const { kind, key } of items) need(kind, key);
  return { made };
}
