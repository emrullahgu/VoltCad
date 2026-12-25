// Ü2.10a: ikinci uyumluluk turunun okuma tarafı — saf mantık, DOM yok. Belge: docs/features/uyum-ikinci-tur-a.md
// VoltCAD'in modelinde karşılığı olmayan, yalnız kaydederken gereken tablo / nesne verisi tek yapıda toplanır (db.x2 → doc._x2):
//   layers / brs / lays : AD → {h, xd?, xdict?}   katman, blok kaydı ve LAYOUT'un yabancı XDATA'sı ile uzantı sözlüğü
//   objs                : uzantı sözlüklerinin nesne ağaçları (tutamaç → grup çiftleri), cls: gereken CLASS kayıtları
//   vps                 : tutamaç → VIEWPORT'un ham gövdesi · lh / lt / bh: katman / çizgi tipi / blok kaydı tutamacı → ad
//   ovr                 : [{layer, vp, kind, …}] pencere başına katman geçersiz kılmaları (ADSK_XREC_LAYER_*_OVR)
//   sort                : blok kaydı adı → [[nesne, sıra tutamacı], …] (SORTENTSTABLE)
//   eff                 : anonim blok adı → kaynak dinamik blok adı · dyn: dinamik blok tanımlarının adları
// DXF'te src/dxfpass.js taraması kayıtları buraya verir; DWG'de libredwg nesnelerinden (dwg_free öncesi) okunur.

import { viewFromPairs, sanitizeView } from '../views.js';
import { codeToTr } from '../layerstates.js';
const up = (s) => String(s ?? '').trim().toUpperCase();
const normH = (h) => { const s = up(h).replace(/^0+/, ''); return /^[0-9A-F]{1,16}$/.test(s) ? s : null; };
const decU = (s) => { const v = String(s ?? ''); return v.includes('\\U+') ? v.replace(/\\U\+([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))) : v; };
/** Ad anahtarı (kaçış çözülmüş, büyük harf) */
export const keyOf = (s) => up(decU(s));

/** Geçersiz kılma kayıtları: tür → {sözlük anahtarı, 102 grup adı, değer kodu} (ezdxf belgelerindeki gözlemle aynı yapı) */
export const OVR = {
  color: { key: 'ADSK_XREC_LAYER_COLOR_OVR', app: '{ADSK_LYR_COLOR_OVERRIDE', code: 420 },
  lt: { key: 'ADSK_XREC_LAYER_LINETYPE_OVR', app: '{ADSK_LYR_LINETYPE_OVERRIDE', code: 343 },
  lw: { key: 'ADSK_XREC_LAYER_LINEWT_OVR', app: '{ADSK_LYR_LINEWT_OVERRIDE', code: 91 },
  tr: { key: 'ADSK_XREC_LAYER_ALPHA_OVR', app: '{ADSK_LYR_ALPHA_OVERRIDE', code: 440 },
};
const OVR_KIND = new Map(Object.entries(OVR).map(([k, o]) => [o.key, k]));
export const SORT_KEY = 'ACAD_SORTENTS';
/** VoltCAD'in kendi yazdığı XDATA uygulamaları: kaynaktan taşınmaz (güncel değerle yeniden üretilir) */
const OWN_APPS = { layer: new Set(['VOLTCAD', 'ACCMTRANSPARENCY', 'ACAECLAYERSTANDARD']), br: new Set(['VOLTCAD']), lay: new Set(['VOLTCAD']), vp: new Set(['VOLTCAD']) };

/** Geçersiz kılma XRECORD'unun grupları → [{vp, value}] (335 pencere tutamacı, ardından değer; tutamaç değer: 343) */
export function ovrGroups(kind, pairs) {
  const o = OVR[kind], out = [];
  let vp = null, inG = false;
  for (const [c, v] of pairs || []) {
    if (c === 102) { const s = String(v).trim(); inG = s.startsWith('{'); vp = null; continue; }
    if (!inG) continue;
    if (c === 335 || (c === 330 && vp == null)) { vp = normH(v); continue; }
    if (c === o.code && vp) { out.push({ vp, value: o.code === 343 ? normH(v) : Number(v) }); vp = null; }
  }
  return out;
}

const dictPairs = (rec) => {
  const out = []; let key = null, on = false;
  for (const [c, v] of rec || []) {
    if (c === 100) { on = String(v).trim() === 'AcDbDictionary'; continue; }
    if (!on) continue;
    if (c === 3) key = String(v); else if ((c === 350 || c === 360) && key != null) { out.push([key, normH(v)]); key = null; }
  }
  return out;
};

/** SORTENTSTABLE kaydı → {br, pairs: [[nesne, sıra]]} */
export function sortRecord(rec) {
  let on = false, br = null, ent = null; const pairs = [];
  for (const [c, v] of rec || []) {
    if (c === 100) { on = true; continue; }
    if (!on) continue;
    if (c === 330 && br == null) br = normH(v);
    else if (c === 331) ent = normH(v);
    else if (c === 5 && ent) { const s = normH(v); if (s) pairs.push([ent, s]); ent = null; }
    else if (c === 1001) break;
  }
  return { br, pairs };
}

/** DXF taraması (src/dxfpass.js scanDxfPass): kayıtlar rec() ile gelir, finish() yapıyı döndürür */
export class X2Collector {
  constructor(splitRecord, xdataGroups, objectSubtree) {
    this.split = splitRecord; this.groups = xdataGroups; this.tree = objectSubtree;
    this.o = { layers: {}, brs: {}, lays: {}, vps: {}, lh: {}, lt: {}, bh: {}, objs: {}, cls: {}, ovr: [], sort: {}, eff: {}, dyn: [] };
  }
  foreign(xdata, kind) {
    const out = [];
    for (const g of this.groups(xdata)) {
      const app = up(g[0][1]);
      if (OWN_APPS[kind].has(app)) continue;
      if (kind === 'br' && app === 'ACAD' && g.some((p) => p[0] === 1000 && /^DesignCenter Data$/i.test(String(p[1]).trim()))) continue; // blok birimi: modelden yazılır
      out.push(...g);
    }
    return out;
  }
  rec(sec, t, r) {
    const { o } = this;
    if (sec === 'TABLES') {
      if (t === 'VIEW') { const v = viewFromPairs(this.split(r).body, decU); if (v) (o.views ||= []).push(v); return; } // adlandırılmış görünümler (src/ext/views.js)
      if (t !== 'LAYER' && t !== 'LTYPE' && t !== 'BLOCK_RECORD') return;
      const s = this.split(r), name = s.body.find((p) => p[0] === 2)?.[1];
      if (!s.handle || name == null) return;
      const nm = decU(name).trim();
      if (t === 'LTYPE') { o.lt[s.handle] = nm; return; }
      (t === 'LAYER' ? o.lh : o.bh)[s.handle] = nm;
      const x = { h: s.handle }, xd = this.foreign(s.xdata, t === 'LAYER' ? 'layer' : 'br');
      if (xd.length) x.xd = xd;
      if (s.xdict) x.xdict = s.xdict;
      if (x.xd || x.xdict) (t === 'LAYER' ? o.layers : o.brs)[up(nm)] = x;
    } else if (t === 'VIEWPORT' && (sec === 'ENTITIES' || sec === 'BLOCKS')) {
      const s = this.split(r);
      if (!s.handle) return;
      const x = { body: s.body.slice(1) }, xd = this.foreign(s.xdata, 'vp');
      if (xd.length) x.xd = xd;
      if (s.xdict) x.xdict = s.xdict;
      o.vps[s.handle] = x;
    }
  }
  finish(allObjs, classes) {
    const { o } = this;
    const get = (h) => (h ? allObjs.get(h) : null);
    for (const [h, r] of allObjs) {
      const t = up(r[0][1]);
      if (t === 'SORTENTSTABLE') { const s = sortRecord(r), nm = s.br && o.bh[s.br]; if (nm != null && s.pairs.length) o.sort[up(nm)] = s.pairs; }
      else if (t === 'LAYOUT') {
        const s = this.split(r), li = s.body.findIndex((p) => p[0] === 100 && String(p[1]).trim() === 'AcDbLayout');
        const name = li < 0 ? null : s.body.slice(li).find((p) => p[0] === 1)?.[1];
        if (name == null) continue;
        const x = { h, body: s.body.slice(1) }, xd = this.foreign(s.xdata, 'lay');
        if (xd.length) x.xd = xd;
        if (s.xdict) x.xdict = s.xdict;
        o.lays[keyOf(name)] = x;
      }
    }
    const take = (x, layer) => {
      const sub = this.tree(allObjs, x.xdict);
      if (!sub) { delete x.xdict; return; }
      const own = dictPairs(get(x.xdict));
      for (const [key, h] of own) {
        const kind = OVR_KIND.get(up(key));
        if (layer != null && kind && sub[h]) { for (const g of ovrGroups(kind, sub[h])) o.ovr.push({ layer, kind, ...g }); delete sub[h]; }
        else if (up(key) === SORT_KEY) delete sub[h];
        else if (up(key) === 'ACAD_ENHANCEDBLOCK') x.dyn = 1;
      }
      const n = Object.keys(sub).length;
      if (n <= 1 && own.length) { delete x.xdict; return; } // yalnız modelden yeniden üretilen girdiler vardı
      for (const [h, r] of Object.entries(sub)) { o.objs[h] = r; const t = up(r[0][1]); if (classes[t]) o.cls[t] = classes[t]; }
    };
    for (const [k, x] of Object.entries(o.layers)) if (x.xdict) take(x, k);
    for (const [k, x] of Object.entries(o.brs)) { if (x.xdict) take(x, null); if (x.dyn) o.dyn.push(k); }
    for (const x of Object.values(o.lays)) if (x.xdict) take(x, null);
    for (const x of Object.values(o.vps)) if (x.xdict) take(x, null);
    this.trueNames(o);
    return o;
  }
  /** Anonim blok → kaynak dinamik blok: blok kaydı XDATA'sı (AcDbBlockRepBTag 1005 / AcDbDynamicBlockTrueName 1000) */
  trueNames(o) {
    for (const [k, x] of Object.entries(o.brs)) {
      if (!k.startsWith('*')) continue;
      for (const g of this.groups(x.xd || [])) {
        const app = up(g[0][1]);
        const ref = app === 'ACDBBLOCKREPBTAG' ? o.bh[normH(g.find((p) => p[0] === 1005)?.[1])] : null;
        const nm = ref ?? (/^ACDBDYNAMICBLOCKTRUENAME2?$/.test(app) ? decU(g.find((p) => p[0] === 1000)?.[1] ?? '') : null);
        if (nm && !o.eff[k]) o.eff[k] = nm;
      }
    }
  }
  /** INSERT'in uzantı sözlüğünden (AcDbBlockRepresentation → AcDbRepData 340) kaynak blok — XDATA yoksa */
  insert(blockName, rep) { const k = up(blockName), nm = this.o.bh[rep]; if (k.startsWith('*') && nm && !this.o.eff[k]) this.o.eff[k] = nm; }
}

/** INSERT uzantı sözlüğü → kaynak blok kaydının tutamacı (AcDbBlockRepresentation / AcDbRepData / 340) ya da null */
export function repBlockHandle(objs, xdict) {
  const get = (h) => (objs instanceof Map ? objs.get(h) : objs?.[h]);
  const rep = dictPairs(get(xdict)).find(([k]) => up(k) === 'ACDBBLOCKREPRESENTATION')?.[1];
  const data = rep && dictPairs(get(rep)).find(([k]) => up(k) === 'ACDBREPDATA')?.[1];
  const r = data && get(data);
  return r ? normH(r.find((p) => p[0] === 340)?.[1]) : null;
}

// ---------------------------------------------------------------- DWG (libredwg-web, dwg_free öncesi)

const hex = (v) => { if (v == null) return null; try { return normH((typeof v === 'object' && 'value' in v ? BigInt(v.value) : BigInt(v)).toString(16)); } catch { return null; } };
const MAX_SORT = 5e6;

/** XRECORD verisi (libredwg [{code, value}]) → DXF grup çiftleri; tanınmayan değer türünde null (kayıt taşınmaz, sayılır) */
function xrecPairs(data) {
  const out = [], num = (v) => (Number.isFinite(Number(v)) && v !== '' && typeof v !== 'object' ? String(Number(v)) : null);
  for (const q of data || []) {
    const c = Number(q?.code), v = q?.value;
    if (!Number.isInteger(c) || c < 0) return null;
    if (v && typeof v === 'object' && 'x' in v && ((c >= 10 && c <= 19) || (c >= 110 && c <= 119) || (c >= 210 && c <= 219))) {
      const p = [v.x, v.y, v.z ?? 0].map(num); if (p.includes(null)) return null;
      out.push([c, p[0]], [c + 10, p[1]], [c + 20, p[2]]);
    } else if ((c >= 320 && c <= 369) || (c >= 390 && c <= 399) || c === 480 || c === 481) { const h = typeof v === 'string' ? normH(v) : hex(v); out.push([c, h || '0']); }
    else if (c <= 9 || c === 100 || c === 102 || (c >= 300 && c <= 309) || (c >= 410 && c <= 419) || (c >= 430 && c <= 439) || (c >= 470 && c <= 479)) { if (typeof v !== 'string' || /[\r\n]/.test(v)) return null; out.push([c, v]); }
    else if (c >= 310 && c <= 319) {
      const h = v && typeof v === 'object' ? Array.from(v.length != null ? v : Object.values(v)).map((b) => (b & 255).toString(16).padStart(2, '0')).join('') : v;
      if (typeof h !== 'string' || !/^([0-9A-Fa-f]{2})*$/.test(h)) return null;
      out.push([c, h.toUpperCase()]);
    }
    else { const s = num(typeof v === 'bigint' || typeof v === 'boolean' ? Number(v) : v); if (s == null) return null; out.push([c, s]); }
  }
  return out;
}
const MAX_TREE = 20000;
/** DWG: katman / blok kaydı / LAYOUT uzantı sözlüklerinin DICTIONARY + XRECORD ağaçları (başka tür nesne: atlanır, o.dwgLost sayar) */
function dwgTrees(o, dicts, xrecs, lays) {
  o.dwgLost = 0;
  let left = MAX_TREE;
  const seen = new Set();
  const take = (h, owner, top) => {
    if (!h || seen.has(h) || left-- <= 0) return false;
    seen.add(h);
    const x = xrecs.get(h);
    if (x) {
      const p = xrecPairs(x.data); if (!p) { o.dwgLost++; return false; }
      o.objs[h] = [[0, 'XRECORD'], [5, h], [330, owner], [100, 'AcDbXrecord'], [280, String(Number(x.cloning) || 0)], ...p];
      return true;
    }
    const d = dicts.get(h); if (!d) { o.dwgLost++; return false; }
    const own = [];
    for (const [key, v] of Object.entries(d.entries || {})) {
      const k = up(key);
      if (top && (k === SORT_KEY || (top === 'layer' && OVR_KIND.has(k)))) continue; // modelden yeniden üretilir
      if (top === 'br' && k === 'ACAD_ENHANCEDBLOCK') continue; // dynObjs sayımında
      const c = normH(v);
      if (take(c, h, null)) own.push([3, key], [d.isHardOwner ? 360 : 350, c]);
    }
    if (top && !own.length) return false;
    o.objs[h] = [[0, 'DICTIONARY'], [5, h], [330, owner], [100, 'AcDbDictionary'], [280, d.isHardOwner ? '1' : '0'], [281, String(Number(d.cloningFlag) || 1)], ...own];
    return true;
  };
  for (const [h, d] of dicts) {
    const own = normH(d.ownerHandle), kind = o.lh[own] != null ? 'layer' : o.bh[own] != null ? 'br' : lays[own] != null ? 'lay' : null;
    if (!kind || !take(h, own, kind)) continue;
    const m = kind === 'layer' ? o.layers : kind === 'br' ? o.brs : o.lays, nm = up(kind === 'layer' ? o.lh[own] : kind === 'br' ? o.bh[own] : lays[own]);
    (m[nm] ||= { h: own }).xdict = h;
  }
}

/** PLOTSETTINGS yapısının (LibreDWG C yapısı, wasm32) alan yerleri: [bayt, tür, DXF kodu] — t: metin, s: uint16, d: double */
const PS_FIELDS = [[4, 't', 1], [8, 't', 2], [12, 't', 4], [24, 't', 6], [32, 'd', 40], [40, 'd', 41], [48, 'd', 42], [56, 'd', 43], [64, 'd', 44], [72, 'd', 45],
  [80, 'd', 46], [88, 'd', 47], [96, 'd', 48], [104, 'd', 49], [112, 'd', 140], [120, 'd', 141], [136, 'd', 142], [144, 'd', 143], [16, 's', 70], [128, 's', 72], [130, 's', 73], [132, 's', 74],
  [152, 't', 7], [156, 's', 75], [160, 'd', 147], [168, 'd', 148], [176, 'd', 149], [184, 's', 76], [186, 's', 77], [188, 's', 78]];
/** Gömülü yapıdaki PLOTSETTINGS (base) → AcDbPlotSettings grup çiftleri; değerler anlamsızsa (yapı farklıysa) null */
function plotStruct(lib, base, wide) {
  const W = lib.wasmInstance;
  const d = lib.dwg_ptr_to_double_array(base, 24), s = lib.dwg_ptr_to_uint16_t_array(base, 96), u = lib.dwg_ptr_to_uint32_t_array(base, 48);
  const str = (o) => {
    const p = u[o / 4];
    if (!p) return '';
    const v = wide ? lib.dwg_ptr_to_wchar_string_array(base + o, 1)?.[0] : W.UTF8ToString(p);
    return String(v ?? '');
  };
  const out = [];
  for (const [o, ty, code] of PS_FIELDS) {
    if (ty === 't') { const v = str(o); if (v.length > 2049 || /[\u0000-\u0008\u000a-\u001f\ufffd]/.test(v)) return null; out.push([code, v]); }
    else if (ty === 's') out.push([code, String(s[o / 2])]);
    else { const v = d[o / 8]; if (!Number.isFinite(v)) return null; out.push([code, String(v)]); }
  }
  const g = (c) => Number(out.find((p) => p[0] === c)[1]);
  if (g(72) > 2 || g(73) > 3 || g(74) > 5 || g(75) > 64 || g(44) < 0 || g(45) < 0 || g(44) > 1e7 || g(45) > 1e7 || g(142) < 0 || g(143) < 0) return null;
  return out;
}

/** DWG'de VoltCAD'in kaydedemeyeceği dinamik blok nesneleri (sayım) */
const DYN_TYPE = /^DWG_TYPE_(DYNAMICBLOCK|BLOCK(VISIBILITY|LINEAR|POLAR|XY|ROTATION|FLIP|ALIGNMENT|LOOKUP|BASEPOINT|POINT|ARRAY|MOVE|SCALE|STRETCH|GRIPLOCATION|PROPERTIES|USER|REPRESENTATION|PARAM))/;

/**
 * libredwg örneğinden x2 yapısı. db: convert() çıktısı. Her nesne ayrı ayrı korunur: okunamayan atlanır.
 * Dönüş: {layers…} + plots: AD → çiftler, plotX: AD → VoltCAD alanları (JSON), pages: [{name, pairs, x}], dynObjs: sayı
 */
export function x2FromLibredwg(lib, ptr, db, T, version = '', xd = null) {
  const o = { layers: {}, brs: {}, lays: {}, vps: {}, lh: {}, lt: {}, bh: {}, objs: {}, cls: {}, ovr: [], sort: {}, eff: {}, dyn: [], plots: {}, plotX: {}, pages: [], dynObjs: 0, dwg: true };
  const ent = (n) => db?.tables?.[n]?.entries || [];
  for (const [n, k] of [['LAYER', 'lh'], ['LTYPE', 'lt'], ['BLOCK_RECORD', 'bh']]) for (const l of ent(n)) { const h = normH(l?.handle); if (h && l.name != null) o[k][h] = String(l.name); }
  const dicts = new Map(), xrecs = new Map();
  for (const x of db?.objects?.DICTIONARY || []) { const h = normH(x?.handle); if (h) dicts.set(h, x); }
  for (const x of db?.objects?.XRECORD || []) { const h = normH(x?.handle); if (h) xrecs.set(h, x); }
  const insOf = new Map();
  const seeIns = (l) => { for (const e of l || []) if (e?.type === 'INSERT' && String(e.name || '').startsWith('*')) { const h = normH(e.handle); if (h) insOf.set(h, e.name); } };
  seeIns(db?.entities); for (const b of ent('BLOCK_RECORD')) seeIns(b.entities);
  const repRefs = []; // [INSERT'in blok adı, AcDbRepData tutamacı]
  for (const x of dicts.values()) {
    const own = normH(x.ownerHandle);
    for (const [key, v] of Object.entries(x.entries || {})) {
      const k = up(key), kind = OVR_KIND.get(k), h = normH(v);
      if (kind && o.lh[own]) {
        const pairs = (xrecs.get(h)?.data || []).map((q) => [Number(q.code), Number(q.code) >= 320 && Number(q.code) <= 369 ? (typeof q.value === 'string' ? q.value : hex(q.value)) : q.value]);
        for (const g of ovrGroups(kind, pairs)) o.ovr.push({ layer: up(o.lh[own]), kind, ...g });
      } else if (k === 'ACAD_ENHANCEDBLOCK' && o.bh[own]) o.dyn.push(up(o.bh[own]));
      else if (k === 'ACDBBLOCKREPRESENTATION' && insOf.has(own)) {
        const rd = Object.entries(dicts.get(h)?.entries || {}).find(([q]) => up(q) === 'ACDBREPDATA')?.[1];
        if (rd) repRefs.push([insOf.get(own), normH(rd)]);
      }
    }
  }
  dwgTrees(o, dicts, xrecs, Object.fromEntries((db?.objects?.LAYOUT || []).map((l) => [normH(l.handle), up(l.layoutName)])));
  const wide = version >= 'AC1021';
  // katman, blok kaydı ve LAYOUT'un XDATA'sı (ör. *U blokunun dinamik kaynağı: AcDbBlockRepBTag)
  const X = xd && new X2Collector(null, xd.groups, null);
  const seeXd = (obj, kind) => {
    if (!X) return;
    const q = lib.dwg_object_to_object(obj), tags = q ? xd.tags(lib.dwg_object_entity_get_xdata(q)) : [], h = tags.length && hex(lib.dwg_object_get_handle_object(obj));
    if (!h) return;
    const nm = kind === 'layer' ? o.lh[h] : kind === 'br' ? o.bh[h] : (db?.objects?.LAYOUT || []).find((l) => normH(l.handle) === h)?.layoutName;
    let f = X.foreign(tags, kind);
    if (kind === 'layer') { // saydamlık (1071) ve açıklama (ikinci dizgi); çatal yazıcı iki uygulamayı AcCmTransparency altında birleştirir
      const L = (db?.tables?.LAYER?.entries || []).find((l) => normH(l.handle) === h), g = xd.groups(tags), of = (app) => g.find((q) => up(q[0][1]) === app) || [];
      const tr = codeToTr(of('ACCMTRANSPARENCY').find((p) => p[0] === 1071)?.[1]), str = (app) => of(app).filter((p) => p[0] === 1000);
      if (tr && L) L.transparencyPct = tr;
      const ds = [str('ACAECLAYERSTANDARD'), str('ACCMTRANSPARENCY')].find((l) => l.length > 1);
      if (ds) { const d = decU(ds.at(-1)[1]).trim(); if (d && L) L.layerDescription = d; else if (wide) o.dwgLost++; }
    }
    if (wide) f = xd.groups(f).filter((g) => { const bad = g.some((p) => p[0] === 1000 && p[1] === ''); if (bad) o.dwgLost++; return !bad; }).flat(); // R2007+: libredwg metni boş döndürebiliyor; bozuk veri yazılmaz
    if (nm == null || !f.length) return;
    const m = kind === 'layer' ? o.layers : kind === 'br' ? o.brs : o.lays;
    (m[up(nm)] ||= { h }).xd = f;
  };
  const repIdx = new Map(repRefs.map(([n, h]) => [h, n]));
  const tn = Object.fromEntries(Object.entries(T).filter(([, v]) => typeof v === 'number').map(([k, v]) => [v, k]));
  const n = lib.dwg_get_num_objects(ptr);
  const refs = (tio, f, c) => { const p = lib.dwg_dynapi_entity_data(tio, f); return p ? (lib.dwg_ptr_to_object_ref_ptr_array(p, c) || []).map((q) => (q ? normH(lib.dwg_ref_get_id(q)) : null)) : []; };
  const pageX = (obj) => { try { const q = xd?.page && lib.dwg_object_to_object(obj); return q ? xd.page(lib.dwg_object_entity_get_xdata(q)) : ''; } catch { return ''; } }; // VoltCAD'in kendi sayfa ayarı alanları
  for (let i = 0; i < n; i++) {
    try {
      const obj = lib.dwg_get_object(ptr, i);
      if (!obj) continue;
      const nm = tn[lib.dwg_object_get_fixedtype(obj)] || '';
      const xk = nm === 'DWG_TYPE_LAYER' ? 'layer' : nm === 'DWG_TYPE_BLOCK_HEADER' ? 'br' : nm === 'DWG_TYPE_LAYOUT' ? 'lay' : null;
      if (xk) { try { seeXd(obj, xk); } catch { /* XDATA okunamadı */ } }
      if (nm === 'DWG_TYPE_VIEWPORT') { // r5-plot: burulma açısı (rad → derece)
        const a = Number(lib.dwg_dynapi_entity_data(lib.dwg_object_to_entity_tio(obj), 'VIEWTWIST'));
        if (Number.isFinite(a) && a) (o.vpTwist ||= {})[hex(lib.dwg_object_get_handle_object(obj))] = +((a * 180) / Math.PI).toFixed(9);
      } else if (nm === 'DWG_TYPE_SORTENTSTABLE') {
        const tio = lib.dwg_object_to_object_tio(obj), c = Number(lib.dwg_dynapi_entity_data(tio, 'num_ents')) || 0;
        const brName = o.bh[normH(lib.dwg_ref_get_id(lib.dwg_dynapi_entity_data(tio, 'block_owner')))];
        if (!(c > 0 && c <= MAX_SORT) || brName == null) continue;
        const es = refs(tio, 'ents', c), ss = refs(tio, 'sort_ents', c), pairs = [];
        for (let k = 0; k < c; k++) if (es[k] && ss[k]) pairs.push([es[k], ss[k]]);
        if (pairs.length) o.sort[up(brName)] = pairs;
      } else if (nm === 'DWG_TYPE_LAYOUT') {
        const tio = lib.dwg_object_to_object_tio(obj);
        if (lib.dwg_dynapi_entity_field_offset(tio, 'plotsettings') !== 8 || lib.dwg_dynapi_entity_field_offset(tio, 'layout_name') !== 208) continue; // başka derleme: yapı bilinmiyor
        const h = hex(lib.dwg_object_get_handle_object(obj)), lay = (db?.objects?.LAYOUT || []).find((l) => normH(l.handle) === h);
        const ps = lay && plotStruct(lib, tio + 8, wide);
        if (ps) { o.plots[up(lay.layoutName)] = ps; o.plotX[up(lay.layoutName)] = pageX(obj); }
      } else if (nm === 'DWG_TYPE_VIEW') { // adlandırılmış görünüm (src/ext/views.js)
        const tio = lib.dwg_object_to_object_tio(obj), g = (f) => { const r = lib.dwg_dynapi_entity_value(tio, f); return r?.success ? r.data : undefined; };
        const h = g('VIEWSIZE'), c = g('VIEWCTR'), v3 = (p) => (p ? [p.x, p.y, p.z] : undefined);
        const v = sanitizeView({ name: g('name'), paper: !!g('is_pspace'), cx: c?.x, cy: c?.y, h, w: h * g('aspect_ratio'), dir: v3(g('VIEWDIR')), target: v3(g('view_target')), lens: g('LENSLENGTH'), twist: g('VIEWTWIST') });
        if (v) (o.views ||= []).push(v);
      } else if (nm === 'DWG_TYPE_PLOTSETTINGS') {
        const tio = lib.dwg_object_to_object_tio(obj), ps = plotStruct(lib, tio, wide), name = ps?.find((p) => p[0] === 1)?.[1];
        if (name?.trim()) o.pages.push({ name, pairs: ps, x: pageX(obj) });
      } else if (DYN_TYPE.test(nm)) {
        o.dynObjs++;
        if (nm !== 'DWG_TYPE_BLOCKREPRESENTATION') continue;
        const bn = repIdx.get(hex(lib.dwg_object_get_handle_object(obj)));
        const src = bn && o.bh[normH(lib.dwg_ref_get_id(lib.dwg_dynapi_entity_data(lib.dwg_object_to_object_tio(obj), 'block')))];
        if (src && !o.eff[up(bn)]) o.eff[up(bn)] = src;
      }
    } catch { /* tek nesne okunamadı */ }
  }
  if (X) X.trueNames(o);
  return o;
}
