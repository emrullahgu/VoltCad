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
export const hasVpLayers = (vp) => !!(vp?.frozenLayers?.length || (vp?.layerOvr && Object.keys(vp.layerOvr).length));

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
