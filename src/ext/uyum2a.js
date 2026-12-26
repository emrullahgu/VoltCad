// Ü2.10a ikinci uyumluluk turu — bağlantı: yükleme / .vcad / katman adı kancaları.
// Mantık: src/dxf/x2scan.js (okuma), x2model.js, x2write.js (yazma), src/vplayers.js. Belge: docs/features/uyum-ikinci-tur-a.md
import { registerLoadHook, registerNativeHook, registerLayerRename } from '../ext-api.js';
import { applyX2, x2State, x2Diff } from '../dxf/x2model.js';
import { renameVpLayer, upName } from '../vplayers.js';
import { docPageSetups, normalizePageSetup } from '../plot/pagesetup.js';
import { unitToMeter } from '../calc.js';

/** Yükleme sonu durumu: çizim sırası değişikliği (tam yazım) ve sayfa ayarlarının yükleme anındaki hali */
export function sealX2(doc, pages = true) {
  doc._x2Base = x2State(doc);
  if (!pages || !doc._x2?.pages) return;
  const st = docPageSetups(doc), m = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [upName(k), normalizePageSetup(v)]));
  doc._x2.pages.base = { unitMm: unitToMeter(doc.units) * 1000, cur: m(st.current), named: m(st.named) };
}
// Yükleme sonu görüntüsü 'load' olayında alınır; belge imzasını aynı olayda daha önce alan dinleyici (dwginplace.js → toNative)
// eksik görüntü görmesin diye save() bekleyen görüntüyü kendisi tamamlar.
const waiting = new WeakMap(), watched = new WeakSet();
const settle = (doc) => { const p = waiting.get(doc); if (p === undefined) return; waiting.delete(doc); sealX2(doc, p); };
function onLoaded(doc, pages) {
  doc._x2Base = null;
  waiting.set(doc, pages);
  if (typeof doc.on !== 'function') { settle(doc); return; }
  if (!watched.has(doc)) { watched.add(doc); doc.on((k) => { if (k === 'load') settle(doc); }); }
}

registerLoadHook((db, doc) => {
  applyX2(db, doc);
  onLoaded(doc, true);
});

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** .vcad'den gelen veri: eksik / bozuk alanlar boş yapıyla tamamlanır */
export function sanitizeX2(d) {
  if (!isObj(d)) return null;
  const o = {};
  for (const k of ['layers', 'brs', 'lays', 'vps', 'lh', 'lt', 'bh', 'objs', 'cls', 'eff']) o[k] = isObj(d[k]) ? d[k] : {};
  for (const k of ['dyn', 'hadSort', 'sortCh']) o[k] = Array.isArray(d[k]) ? d[k].filter((s) => typeof s === 'string') : [];
  o.ovr = [];
  for (const k of ['layers', 'brs', 'lays', 'vps']) for (const [n, x] of Object.entries(o[k])) if (!isObj(x) || (k === 'vps' && !Array.isArray(x.body))) delete o[k][n];
  const pairs = (r) => Array.isArray(r) && r.every((p) => Array.isArray(p) && p.length >= 2 && Number.isInteger(p[0]) && (typeof p[1] === 'string' || typeof p[1] === 'number'));
  for (const [h, r] of Object.entries(o.objs)) if (!pairs(r) || !r.length) delete o.objs[h];
  for (const [t, r] of Object.entries(o.cls)) if (!pairs(r) || !r.length) delete o.cls[t];
  for (const k of ['lh', 'lt', 'bh', 'eff']) for (const [n, s] of Object.entries(o[k])) if (typeof s !== 'string') delete o[k][n];
  for (const k of ['layers', 'brs', 'lays', 'vps']) for (const x of Object.values(o[k])) {
    if (x.xd !== undefined && !(pairs(x.xd) && x.xd[0]?.[0] === 1001)) delete x.xd;
    if (x.xdict !== undefined && typeof x.xdict !== 'string') delete x.xdict;
    if (x.body !== undefined && !pairs(x.body)) x.body = [];
  }
  const p = isObj(d.pages) ? d.pages : {}, pg = { cur: isObj(p.cur) ? p.cur : {}, named: isObj(p.named) ? p.named : {} };
  for (const m of [pg.cur, pg.named]) for (const [n, v] of Object.entries(m)) if (!Array.isArray(v) || !v.every((q) => Array.isArray(q))) delete m[n];
  if (isObj(p.base)) pg.base = { unitMm: Number(p.base.unitMm) || 1, cur: isObj(p.base.cur) ? p.base.cur : {}, named: isObj(p.base.named) ? p.base.named : {} };
  o.pages = pg;
  if (Number.isFinite(d.dynObjs)) o.dynObjs = d.dynObjs;
  if (d.dwg) o.dwg = true;
  if (d.dwgLost >= 0 && Number.isFinite(d.dwgLost)) o.dwgLost = d.dwgLost; // kayıp raporu .vcad'den sonra da söyler (src/lossreport.js)
  return o;
}

registerNativeHook({
  key: 'x2',
  save: (doc) => {
    if (doc) settle(doc);
    const x = doc?._x2, ch = x2Diff(doc, doc?._x2Base)?.order || [];
    if (!x) return ch.length ? { sortCh: ch } : undefined;
    return { ...x, sortCh: [...new Set([...(x.sortCh || []), ...ch])] };
  },
  load: (doc, data) => {
    if (!doc) return;
    doc._x2 = sanitizeX2(data);
    onLoaded(doc, false);
  },
});

registerLayerRename((doc, old, now) => {
  renameVpLayer(doc, old, now);
  const x = doc?._x2, a = upName(old), b = upName(now);
  if (!x || a === b) return;
  if (x.layers[a] && !x.layers[b]) { x.layers[b] = x.layers[a]; delete x.layers[a]; }
  for (const [h, n] of Object.entries(x.lh)) if (upName(n) === a) x.lh[h] = now;
  delete x._inv;
});
