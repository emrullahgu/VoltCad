// Ü2.10a: pafta penceresine özgü katman dondurma ve geçersiz kılma — saf mantık, DOM yok.
// Model (pencere nesnesinde; geri alma ve .vcad pencereyle birlikte taşır):
//   vp.frozenLayers = ['KATMAN', …]                          pencerede dondurulan katmanlar
//   vp.layerOvr = {KATMAN: {color?, aci?, lt?, lw?, tr?}}    renk (#rrggbb + ACI), çizgi tipi (AD), kalınlık (370), saydamlık (%)
//   L.vpFrozenNew = true                                     yeni pencerelerde donuk (LAYER 70 bit 2, VPVISDFLT)
// Görüntü ve çizdirme aynı katman tablosunu (vpLayerMap) kullanır.
import { ACI } from './colors.js';

export const upName = (s) => String(s ?? '').trim().toUpperCase();
export const OVR_FIELDS = ['color', 'aci', 'lt', 'lw', 'tr'];

export const isVpFrozen = (vp, name) => { const u = upName(name); return !!vp?.frozenLayers?.some((n) => upName(n) === u); };
export const ovrOf = (vp, name) => vp?.layerOvr?.[upName(name)] || null;
/** Pencere başka çizime / paftaya kopyalanırken: find(ad) hedefteki katman adı ya da null (katman yok → ayarı taşınmaz). Anahtar yine BÜYÜK harftir */
export const mapOvr = (ovr, find) => Object.fromEntries(Object.entries(ovr).map(([n, o]) => [find(n), o]).filter(([n]) => n != null).map(([n, o]) => [upName(n), o]));
export const hasVpLayers = (vp) => !!(vp?.frozenLayers?.length || (vp?.layerOvr && Object.keys(vp.layerOvr).length));

// MSPACE: modeldeki seçim ve yakalama etkin pencerenin görünürlüğünü izler.
// Çizim ve çıktı kendi katman tablosunu kullanır.
const editing = new WeakMap();
export function setEditingViewport(doc, vp) {
  if (vp) editing.set(doc, vp);
  else editing.delete(doc);
}
export const editingFrozen = (doc, name) => isVpFrozen(editing.get(doc), name);

/** Pencerenin etkin katman tablosu: fark yoksa layers'ın kendisi, varsa donuk / geçersiz kılınan katmanların kopyalarıyla yeni tablo */
export function vpLayerMap(layers, vp) {
  if (!hasVpLayers(vp)) return layers;
  const fr = new Set((vp.frozenLayers || []).map(upName)), out = new Map();
  for (const [k, L] of layers) {
    const u = upName(L.name ?? k), o = vp.layerOvr?.[u], f = fr.has(u);
    if (!f && !o) { out.set(k, L); continue; }
    const c = { ...L };
    if (f) c.frozen = true;
    if (o) {
      if (o.color) { c.color = o.color; if (o.aci) c.aci = o.aci; else delete c.aci; }
      if (o.lt) c.lt = o.lt;
      if (o.lw != null) c.lw = o.lw < 0 ? null : o.lw; // −3: varsayılan kalınlık
      if (o.tr != null) c.transparency = o.tr;
    }
    out.set(k, c);
  }
  if (layers.walk) { out.walk = new Map(layers.walk); for (const u of fr) for (const k of out.keys()) if (upName(k) === u) out.walk.set(k, false); } // LAYWALK: pencerede donuk katman görünmez kalır
  return out;
}

/** fn çalışırken belgenin katman tablosunu pencereninkiyle değiştirir (hata olsa da geri alınır) */
export function withVpLayers(doc, vp, fn) {
  const eff = doc?.layers ? vpLayerMap(doc.layers, vp) : null;
  if (!eff || eff === doc.layers) return fn();
  const own = doc.layers;
  doc.layers = eff;
  try { return fn(); } finally { doc.layers = own; }
}

/** Pencere geçersiz kılmalarında kullanılan çizgi tipleri (yazıcılar LTYPE kaydını bunlar için de üretir) */
export function vpLtypes(doc) {
  const out = new Set();
  for (const L of doc?.layouts || []) for (const vp of L.viewports || []) for (const o of Object.values(vp.layerOvr || {})) {
    const n = upName(o?.lt);
    if (n && !['BYLAYER', 'BYBLOCK', 'CONTINUOUS'].includes(n) && doc.ltypes?.has(n)) out.add(n);
  }
  return out;
}

/** Pencerede katmanı dondur / çöz. Değiştiyse true */
export function setVpFrozen(vp, name, on) {
  const was = isVpFrozen(vp, name);
  if (was === !!on) return false;
  const u = upName(name), l = (vp.frozenLayers || []).filter((n) => upName(n) !== u);
  if (on) l.push(name);
  if (l.length) vp.frozenLayers = l; else delete vp.frozenLayers;
  return true;
}
/** Geçersiz kılma alanlarını değiştir (null → alan kalkar; patch null → katmanın tümü). Değiştiyse true */
export function setVpOverride(vp, name, patch) {
  const u = upName(name), was = JSON.stringify(vp.layerOvr?.[u] || {});
  const o = patch ? { ...(vp.layerOvr?.[u] || {}) } : {};
  for (const [k, v] of Object.entries(patch || {})) { if (!OVR_FIELDS.includes(k)) continue; if (v == null) delete o[k]; else o[k] = v; }
  if (patch && 'color' in patch && !('aci' in patch)) delete o.aci;
  if (JSON.stringify(o) === was) return false;
  const all = { ...(vp.layerOvr || {}) };
  if (Object.keys(o).length) all[u] = o; else delete all[u];
  if (Object.keys(all).length) vp.layerOvr = all; else delete vp.layerOvr;
  return true;
}
/** Katman adı değişti / silindi (now: null): tüm pencerelerde güncelle */
export function renameVpLayer(doc, old, now) {
  const u = upName(old);
  for (const L of doc?.layouts || []) for (const vp of L.viewports || []) {
    if (isVpFrozen(vp, old)) { vp.frozenLayers = vp.frozenLayers.filter((n) => upName(n) !== u); if (now) vp.frozenLayers.push(now); if (!vp.frozenLayers.length) delete vp.frozenLayers; }
    const o = vp.layerOvr?.[u];
    if (o) { const all = { ...vp.layerOvr }; delete all[u]; if (now) all[upName(now)] = o; if (Object.keys(all).length) vp.layerOvr = all; else delete vp.layerOvr; }
  }
}

// ---------------------------------------------------------------- düzenleme (VPLAYER komutu ve katman paneli)
const cut = (vp) => ({ fr: vp.frozenLayers ? [...vp.frozenLayers] : null, ov: vp.layerOvr ? structuredClone(vp.layerOvr) : null });
/** Bütün pencerelerin katman ayarları + katmanların "yeni pencerede donuk" bayrağı (nesne kimlikleri korunur) */
export function vpLayerSnapshot(doc) {
  const vps = (doc?.layouts || []).flatMap((L) => (L.viewports || []).map((vp) => ({ vp, ...cut(vp) })));
  return { vps, doc, fresh: [...(doc?.layers || [])].map(([n, L]) => [n, !!L.vpFrozenNew]) }; // ad ile: başka bir komut katman nesnesini kopyasıyla değiştirebilir
}
/** names: yalnız bu katmanların ayarı geri yazılır; başka alanın yığınında sonradan değişen katmanlar bugünkü hâliyle kalır */
export function restoreVpLayers(s, names = null) {
  const only = names && new Set(names.map(upName));
  for (const { vp, fr, ov, set = only } of s.vps) {
    const other = (n) => !!set && !set.has(upName(n)), pickOther = (o) => Object.entries(o || {}).filter(([n]) => other(n));
    const f0 = (vp.frozenLayers || []).filter(other), o0 = pickOther(vp.layerOvr);
    const f = JSON.stringify(f0) === JSON.stringify((fr || []).filter(other)) ? [...(fr || [])] : [...f0, ...(fr || []).filter((n) => !other(n))];
    const o = JSON.stringify(o0) === JSON.stringify(pickOther(ov)) ? structuredClone(ov || {}) : { ...Object.fromEntries(o0), ...structuredClone(Object.fromEntries(Object.entries(ov || {}).filter(([n]) => !other(n)))) };
    if (f.length) vp.frozenLayers = f; else delete vp.frozenLayers;
    if (Object.keys(o).length) vp.layerOvr = o; else delete vp.layerOvr;
  }
  for (const [n, on] of s.fresh) { if (only && !only.has(upName(n))) continue; const L = s.doc.layers.get(n); if (!L) continue; if (on) L.vpFrozenNew = true; else delete L.vpFrozenNew; }
}
/** mutate() → değişen (pencere, katman) sayısı. Tek geri alma adımı; değişiklik yoksa adım açılmaz */
export function editVpLayers(model, active, label, mutate, refresh = () => {}) {
  const before = vpLayerSnapshot(model), n = mutate();
  if (!n) return 0;
  const after = vpLayerSnapshot(model);
  // Farklı paftaların geri alma yığınları bağımsızdır. Yalnız bu işlemin değiştirdiği kayıtları geri yaz.
  const changed = new Map(before.vps.map((v, i) => { // pencere → değişen katmanlar (aynı pencerenin öteki katmanları başka yığında değişmiş olabilir)
    const next = after.vps[i];
    if (JSON.stringify([v.fr, v.ov]) === JSON.stringify([next.fr, next.ov])) return [v.vp, new Set()];
    const was = new Set((v.fr || []).map(upName)), now = new Set((next.fr || []).map(upName));
    const all = new Set([...(v.fr || []), ...(next.fr || []), ...Object.keys(v.ov || {}), ...Object.keys(next.ov || {})].map(upName));
    return [v.vp, new Set([...all].filter((u) => was.has(u) !== now.has(u) || JSON.stringify(v.ov?.[u]) !== JSON.stringify(next.ov?.[u])))];
  }).filter(([, set]) => set.size));
  const fresh = new Set(before.fresh.filter(([, on], i) => on !== after.fresh[i][1]).map(([name]) => name));
  for (const state of [before, after]) {
    state.vps = state.vps.filter((v) => changed.has(v.vp)).map((v) => ({ ...v, set: changed.get(v.vp) }));
    state.fresh = state.fresh.filter(([name]) => fresh.has(name));
  }
  refresh();
  active.commit(label, [], { undo: () => { restoreVpLayers(before); refresh(); }, redo: () => { restoreVpLayers(after); refresh(); } });
  return n;
}
/**
 * op: freeze | thaw | reset (donukluk VPVISDFLT varsayılanına döner, AutoCAD Reset) | props (patch; null değer: katmanın kendi değeri) | clear (geçersiz kılmaları kaldır)
 * names: katman adları (belgedeki yazımıyla)
 */
export function applyVpOp(doc, vps, names, op, patch = null) {
  let n = 0;
  for (const vp of vps) for (const nm of names) {
    const ch = op === 'freeze' ? setVpFrozen(vp, nm, true) : op === 'thaw' ? setVpFrozen(vp, nm, false)
      : op === 'reset' ? setVpFrozen(vp, nm, !!doc.layers.get(nm)?.vpFrozenNew) : op === 'clear' ? setVpOverride(vp, nm, null) : setVpOverride(vp, nm, patch);
    if (ch) n++;
  }
  return n;
}
export function setFrozenNew(doc, names, on) {
  let n = 0;
  for (const nm of names) { const L = doc.layers.get(nm); if (L && !!L.vpFrozenNew !== !!on) { if (on) L.vpFrozenNew = true; else delete L.vpFrozenNew; n++; } }
  return n;
}
/** Yeni açılan pencereye VPVISDFLT: "yeni pencerede donuk" katmanlar dondurulur */
export function initVpLayers(doc, vp) { for (const L of doc?.layers?.values() || []) if (L.vpFrozenNew) setVpFrozen(vp, L.name, true); return vp; }

const hex6 = (n) => '#' + (n & 0xffffff).toString(16).padStart(6, '0');
/** Ham renk (420, üst bayt tür: C3 ACI, C2 gerçek renk) → {color, aci?} ya da null (Katmandan / Bloktan) */
export function rawToColor(v) {
  const n = Number(v) >>> 0, t = n >>> 24;
  if (t === 0xc3) { const a = n & 0xff; return a >= 1 && a <= 255 ? { color: ACI[a], aci: a } : null; }
  return t === 0xc2 ? { color: hex6(n) } : null;
}
export function colorToRaw(o) {
  if (o.aci >= 1 && o.aci <= 255 && ACI[o.aci].toLowerCase() === String(o.color).toLowerCase()) return (0xc3000000 | o.aci) | 0;
  return (0xc2000000 | parseInt(String(o.color).slice(1), 16)) | 0;
}
