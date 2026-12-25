// Pafta pencereleri kâğıt belgesinin öğeleri olarak: seçme, taşıma, silme, kopyalama, tutamaç, özellikler ve geri alma
// diğer nesnelerle aynı yoldan geçer. Belge: docs/features/pafta.md
//
//  - Gerçek liste layout.viewports'tur (kayıt, çizdirme, alanlar onu okur). Kâğıt belgesindeki (paperDoc) öğe aynı nesneye
//    başvurur; nesne KİMLİĞİ geri al / yinele boyunca korunur (VPLAYER vb. pencereye başvuruyla geri alır).
//  - VIEWPORT öğesi pd.items'tadır ama pd.order'da DEĞİLDİR: çizim sırası, DXF/DWG yazımı ve ortak çalışma sırası yalnız
//    kâğıt nesnelerini görür.
//  - layout.viewports doğrudan değiştirilirse (ortak çalışma, katman silme) loadVpItems çağrılır.
import { vpBox, setVpBox, clipItem, clipRing, clipCandidate } from './vp.js';

export const isVp = (e) => e?.type === 'VIEWPORT';

/** Pencere çerçevesinin ilkelleri: ekranda çizilir ve seçilir, çizdirilmez (noplot). Kırpılmış pencerede çerçeve sınır nesnesidir */
export function vpPrims(e, pd) {
  if (!(e.width > 0) || !(e.height > 0) || !e.viewportCenter) return [];
  if (e.clipUid && clipItem(pd, e)) return [];
  const [x0, y0, x1, y1] = vpBox(e);
  return [{ t: 'pl', pts: [x0, y0, x1, y0, x1, y1, x0, y1], closed: true, layer: e.layer || '0', color: null, noplot: true, vp: true }];
}

/**
 * Pencere katman ayarları (VPLAYER) modelin yığınına da yazılabilir ve katman adı değişince yerinde güncellenir. Onları değiştirmeyen
 * pencere adımı geri alınırken ya da yinelenirken adımdaki eski kopya geri gelmez, bugünkü ayar kalır.
 */
function keepLayers(ref, src, c) {
  if (ref === src || !c.before || !c.after) return;
  for (const k of ['frozenLayers', 'layerOvr']) {
    if (JSON.stringify(c.before[k]) !== JSON.stringify(c.after[k])) continue;
    if (ref[k] === undefined) delete src[k]; else src[k] = ref[k];
  }
}
function mirrorInto(ref, src) {
  if (ref === src) return;
  for (const k of Object.keys(ref)) delete ref[k];
  Object.assign(ref, src);
}

/** layout.viewports → pd öğeleri (ilk açılış ya da listenin dışarıdan değişmesi) */
export function loadVpItems(pd, L) {
  if (!L.viewports) L.viewports = [];
  if (!pd._vps) Object.defineProperty(pd, '_vps', { value: { L, refs: new Map() }, configurable: true });
  const S = pd._vps, want = new Set(L.viewports), have = new Map();
  S.L = L;
  for (const [id, it] of [...pd.items]) {
    if (!isVp(it.e)) continue;
    const ref = S.refs.get(id) || it.e;
    if (want.has(ref)) have.set(ref, id);
    else { const twin = L.viewports.find((v) => v.uid && v.uid === ref.uid && !have.has(v)); if (twin) { // aynı pencerenin yeni kaydı (ortak çalışma): başvuru korunur — MSPACE ve VPLAYER geri alması eski nesneyi tutar
      mirrorInto(ref, twin); L.viewports[L.viewports.indexOf(twin)] = ref; S.refs.set(id, ref); it.e = ref; have.set(ref, id);
    } else pd._dropItem(id); }
  }
  const old = new Map([...S.refs].map(([id, ref]) => [ref, id])); // geri gelen pencere eski kimliğini alır (geri alma kayıtları)
  for (const vp of L.viewports) {
    const id = have.get(vp);
    if (id != null) { pd.items.get(id).e = vp; pd._build(pd.items.get(id)); } else S.refs.set(pd._insert(vp, old.has(vp) && !pd.items.has(old.get(vp)) ? old.get(vp) : undefined).id, vp);
  }
}

/** Kâğıt belgesindeki değişiklikten sonra: pd öğeleri → layout.viewports (başvurular ve sıra korunur), kırpma sınırını izle */
export function syncVpItems(pd, changes) {
  const S = pd._vps;
  if (!S) return;
  const list = S.L.viewports;
  let touched = false;
  for (const c of changes) {
    if (!isVp(c.before) && !isVp(c.after)) continue;
    touched = true;
    const it = pd.items.get(c.id);
    if (!isVp(it?.e)) { const ref = S.refs.get(c.id), i = ref ? list.indexOf(ref) : -1; if (i >= 0) { c.vpAt = i; list.splice(i, 1); } continue; }
    const ref = S.refs.get(c.id);
    if (ref) { keepLayers(ref, it.e, c); mirrorInto(ref, it.e); it.e = ref; } else S.refs.set(c.id, it.e);
    if (!list.includes(it.e)) list.splice(c.vpAt >= 0 ? Math.min(c.vpAt, list.length) : list.length, 0, it.e);
  }
  relinkCopies(pd, changes, list);
  // sınır nesnesi değişti: pencere dikdörtgeni sınırın kutusuna uyar (yalnız taşındıysa içerik de taşınır)
  if (!changes.some((c) => c.before?.uid || c.after?.uid)) return;
  const uids = new Set(changes.flatMap((c) => [c.before?.uid, c.after?.uid]).filter(Boolean));
  for (const vp of list) {
    if (!vp.clipUid || !(uids.has(vp.clipUid) || (touched && uids.has(vp.uid)))) continue;
    followClip(pd, vp);
    for (const it of pd.items.values()) if (it.e === vp) { pd._build(it); break; }
  }
}
/** Kopyalanan kırpılmış pencere, aynı adımda kopyalanan sınıra bağlanır; sınır kopyalanmadıysa dikdörtgen olur */
function relinkCopies(pd, changes, list) {
  const free = new Set(changes.filter((c) => !c.before && c.after && clipCandidate(c.after)));
  for (const c of changes) {
    if (c.before || !isVp(c.after) || !c.after.clipUid) continue;
    const vp = pd.items.get(c.id)?.e;
    if (!isVp(vp)) continue;
    const own = clipItem(pd, vp);
    if (own && !list.some((v) => v !== vp && v.clipUid === vp.clipUid)) continue;
    const b = vpBox(vp), eps = 1e-6 * Math.max(1, vp.width, vp.height);
    let hit = null;
    for (const f of free) { const q = pd.items.get(f.id)?.bbox; if (q && q.every((v, i) => Math.abs(v - b[i]) <= eps)) { hit = f; break; } }
    if (!hit) hit = turnedClip(pd, vp, list.find((v) => v !== vp && v.clipUid === vp.clipUid), own, free);
    if (hit) free.delete(hit);
    vp.clipUid = c.after.clipUid = hit ? pd.items.get(hit.id).e.uid : null;
    pd._build(pd.items.get(c.id));
  }
}
/** Döndürülmüş / eğik aynalanmış kopya: sınırın kutusu değişir, noktalarının pencere merkezine uzaklıkları (ölçek oranıyla) değişmez */
function turnedClip(pd, vp, src, own, free) {
  const from = src && own ? clipRing(pd, src) : null;
  if (!from) return null;
  const far = (r, c, k) => { const D = []; for (let i = 0; i < r.length; i += 2) D.push(Math.hypot(r[i] - c.x, r[i + 1] - c.y) * k); return D.sort((p, q) => p - q); };
  const k = Math.sqrt((vp.width * vp.height) / (src.width * src.height)), want = far(from, src.viewportCenter, k), eps = 1e-6 * Math.max(1, vp.width, vp.height);
  for (const f of free) {
    const it = pd.items.get(f.id), r = it?.e.uid && it.e.type === own.e.type ? clipRing(pd, { clipUid: it.e.uid }) : null;
    if (r?.length === from.length && far(r, vp.viewportCenter, 1).every((d, i) => Math.abs(d - want[i]) <= eps)) return f;
  }
  return null;
}
export function followClip(pd, vp) {
  const r = clipRing(pd, vp);
  if (!r) return false;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); }
  const b = vpBox(vp), eps = 1e-9 * Math.max(1, Math.abs(x0), Math.abs(x1), Math.abs(y0), Math.abs(y1));
  if ([x0, y0, x1, y1].every((v, i) => Math.abs(v - b[i]) <= eps)) return false;
  const moved = Math.abs((x1 - x0) - vp.width) <= eps && Math.abs((y1 - y0) - vp.height) <= eps;
  return setVpBox(vp, [x0, y0, x1, y1], { follow: moved });
}

/** Pencere öğelerinin kimlikleri (liste sırasıyla) */
export function vpIds(pd) {
  if (!pd?._vps) return [];
  const by = new Map(); for (const [id, it] of pd.items) if (isVp(it.e)) by.set(it.e, id);
  return pd._vps.L.viewports.map((v) => by.get(v)).filter((x) => x != null);
}
export function vpIdOf(pd, vp) { for (const [id, it] of pd?.items || []) if (it.e === vp) return id; return null; }
/** Pencere(ler)i geri alınabilir biçimde değiştirir: fn(kopya, pencere) */
export function editVps(pd, label, vps, fn) {
  const ch = [];
  for (const vp of vps) {
    const id = vpIdOf(pd, vp);
    if (id == null) continue;
    const before = structuredClone(vp), after = structuredClone(vp);
    if (fn(after, vp) === false || JSON.stringify(before) === JSON.stringify(after)) continue;
    ch.push({ id, before, after });
  }
  if (ch.length) pd.commit(label, ch);
  return ch.length;
}

/** Seçim genişletme: kırpılmış pencere ile sınır nesnesi birlikte seçilir (AutoCAD gibi). Değişiklik yoksa null */
export function expandClip(pd, ids) {
  const vps = pd?._vps?.L.viewports?.filter((v) => v.clipUid);
  if (!vps?.length) return null;
  const set = new Set(ids), n = set.size;
  for (const vp of vps) {
    const b = clipItem(pd, vp)?.id, a = vpIdOf(pd, vp);
    if (b == null || a == null) continue;
    if (set.has(a)) set.add(b); else if (set.has(b)) set.add(a);
  }
  return set.size > n ? [...set] : null;
}
