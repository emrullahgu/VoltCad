// Otomatik devre (linye) oluşturma — AUTODEVRE — ve tesisat denetimi — TESISATDENETIM. Saf mantık (DOM yok).
//
// Gruplama: her kategori (aydınlatma / priz / trifaze priz) ayrı ele alınır, kategoriler asla aynı devrede karışmaz
// (trifaze priz 3 fazlı devre ister; tek fazlı prizlerle aynı devreye konmaz). Her devre pano
// noktasından başlar; kalan sembollerden güzergâh uzaklığına (dik açılı: |dx|+|dy|, doğrudan: √(dx²+dy²) — electrical.js
// routePoints ile aynı ölçü) göre en yakın olan zincire eklenir. Sıradaki en yakın sembol kullanıcının verdiği sembol adedi
// veya güç sınırını aşacaksa devre kapanır ve yeni devre yine panodan başlar. Eşit uzaklıkta x, sonra y, sonra kimlik
// sırası esas alınır: aynı girdi her zaman aynı sonucu verir (seçim sırasından bağımsız).
// Sınırlar ve sembol güçleri kullanıcı girdisidir (proje kabulü); bu modül hiçbir yönetmelik sınırı varsaymaz.
import { labelDrift, labelUpdates } from './routelabel.js';
import { panelStep } from './panelkeys.js';
import { ocsMatrix, ocsApply } from './ocs.js';
import {
  isLoadSymbol, typeKey, getAttr, setAttr, tagPanel, ensureAttdefs, collectCircuits, nestedCircuits, routePoints, polyLength, circuitKey,
  circuitOfRoute, routeLabels, labelKey, panelNames, newCircuitDefaults, lengthUnknown, symbolInfo, THREE_PHASE_KEYS, routeLengths, nestedRoutes, parsePowerW, powerText, powerGapTrace, offRoute, isRoutePoly, LINYE_LAYER, LOAD_CATS, drawingSnap, typeSummary, symbolPts,
} from './electrical.js';
import { computeProject, cableName, rowIssues, rowStatus, isBadIssue, panelStatus } from './panel.js';
import { loopMissText } from './rules/panel-level.js';
import { panelTopology } from './netgraph.js';
import { unitToMeter } from './calc.js';
import { t, tOut, N_, fmtNum, fmtNumOut, numLocale, localeNum } from './i18n.js';

export const CAT_LABEL = { aydinlatma: t('Aydınlatma'), priz: t('Priz'), priz3f: t('Trifaze priz') };
export const DEFAULT_CAT_ORDER = ['aydinlatma', 'priz', 'priz3f'];
/** Gruplama kategorisi: aydinlatma / priz / priz3f (trifaze priz, dinamik priz 'Trifaze' durumu dahil) */
export function planCat(e) {
  const t = typeKey(e);
  return THREE_PHASE_KEYS.has(t.key) ? 'priz3f' : t.cat;
}
/** Yeni devre cetvel varsayılanları: electrical.js newCircuitDefaults; trifaze priz devresi 3F, 5 damarlı kablo adı */
export function circuitDefaults(cat) {
  const d = newCircuitDefaults(new Set([cat === 'priz3f' ? 'priz' : cat]));
  return cat === 'priz3f' ? { ...d, phase: '3F', cable: cableName({ ...d, phase: '3F' }) } : d;
}
/**
 * Devre etiketine yazılacak kablo adı: cetvel satırı yoksa türün varsayılanı; varsa satırın kablosu — faz türü devreyle
 * uyuşmuyorsa applyCircuitKinds'in satıra yazacağı ad (aynı cableName hesabı), böylece etiket ile cetvel aynı kalır.
 */
export function circuitCable(row, cat) {
  if (!row) return circuitDefaults(cat).cable;
  const three = cat === 'priz3f';
  if (three === (row.phase === '3F')) return row.cable || circuitDefaults(cat).cable;
  return cableName({ ...row, phase: three ? '3F' : 'L1' });
}
const EPS = 1e-9;
const clone = (o) => structuredClone(o);
const nf = (v, d = 2) => (v == null || v === '' || !isFinite(+v) ? '?' : localeNum(+v, numLocale(), d));
const COLL = new Intl.Collator('tr', { numeric: true }); // localeCompare seçenekle her karşılaştırmada yeniden kurar
const natural = (a, b) => COLL.compare(String(a), String(b));

/** İki nokta arası güzergâh uzaklığı (routePoints ile aynı ölçü) */
export const routeDist = (a, b, ortho = true) => (ortho ? Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]) : Math.hypot(b[0] - a[0], b[1] - a[1]));
/** Noktayı orijin çevresinde döndürür (dik açılı güzergâhın eksenleri: etkin KKS / UCS açısı) */
const rot = (p, a) => (a ? [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)] : p);
/** Sembol adedi: dizi eklemede sütun × satır (collectCircuits ile aynı) */
export const symbolCount = (e) => Math.max(1, e.columnCount || 1) * Math.max(1, e.rowCount || 1);

/**
 * Seçimdeki yük sembollerinden gruplama girdisi.
 * @param {Map|object} power sembol türü anahtarı (typeKey) → güç [W/adet]
 * @returns {{items: {id, cat, key, label, pt, pts: her sembolün yeri, n, unitW, W}[], missing: {key, label, cat, n}[]}}
 */
export function loadItems(doc, ids, power) {
  const get = (k) => (power instanceof Map ? power.get(k) : power?.[k]);
  const items = [], missing = new Map();
  for (const id of ids) {
    const e = doc.items.get(id)?.e;
    if (!isLoadSymbol(e)) continue;
    const t = typeKey(e), n = symbolCount(e), pw = get(t.key);
    if (pw === '' || pw == null || !isFinite(+pw) || +pw < 0) {
      const m = missing.get(t.key) || { key: t.key, label: t.label, cat: planCat(e), n: 0 };
      m.n += n; missing.set(t.key, m);
      continue;
    }
    const pts = symbolPts(e);
    items.push({ id, cat: planCat(e), key: t.key, label: t.label, pt: pts[0], pts, n, unitW: +pw, W: +pw * n });
  }
  return { items, missing: [...missing.values()] };
}

const ptsOf = (i) => i.pts || [i.pt];
/** Noktalar içinde p'ye en yakını: {i, d} */
function nearestPt(p, l, ortho) { let b = 0, d = Infinity; for (let i = 0; i < l.length; i++) { const x = routeDist(p, l[i], ortho); if (x < d - EPS) { d = x; b = i; } } return { i: b, d }; }
const itemOrder = (a, b) => a.pt[0] - b.pt[0] || a.pt[1] - b.pt[1] || natural(a.id, b.id);

/**
 * Sembolleri devrelere ayırır (açgözlü en yakın komşu zinciri, her devre panodan başlar).
 * @param {object[]} items loadItems çıktısı
 * @param {number[]} start pano noktası [x, y]
 * @param {{limits: Object<string, {maxCount?: number, maxW?: number}>, ortho?: boolean, angle?: number, catOrder?: string[]}} opt
 *   limits[kategori]: boş / 0 olan sınır uygulanmaz; angle: dik açılı ölçünün eksen açısı [rad] (etkin KKS, varsayılan 0 = DKS)
 * @returns {{cat, items, ids, n, W, over: {count: boolean, W: boolean}|null}[]}
 */
export function planCircuits(items, start, { limits = {}, ortho = true, angle = 0, catOrder = DEFAULT_CAT_ORDER } = {}) {
  const present = [...new Set(items.map((i) => i.cat))];
  const cats = [...catOrder.filter((c) => present.includes(c)), ...present.filter((c) => !catOrder.includes(c)).sort()];
  const ang = ortho ? +angle || 0 : 0;
  const U = new Map(items.map((i) => [i, ptsOf(i).map((p) => rot(p, -ang))])); // KKS eksenlerinde konum (circuitRoute ile aynı hesap)
  const start0 = rot(start, -ang);
  const out = [];
  for (const cat of cats) {
    const rest = items.filter((i) => i.cat === cat).sort(itemOrder);
    const lim = limits[cat] || {};
    const maxN = +lim.maxCount > 0 ? +lim.maxCount : Infinity, maxW = +lim.maxW > 0 ? +lim.maxW : Infinity;
    while (rest.length) {
      const c = { cat, items: [], ids: [], n: 0, W: 0, over: null };
      let cur = start0;
      while (rest.length) {
        let bi = 0, bd = Infinity;
        for (let i = 0; i < rest.length; i++) { const { d } = nearestPt(cur, U.get(rest[i]), ortho); if (d < bd - EPS) { bd = d; bi = i; } }
        const it = rest[bi];
        const fits = c.n + it.n <= maxN && c.W + it.W <= maxW + EPS;
        if (!fits && c.items.length) break;
        rest.splice(bi, 1);
        c.items.push(it); c.ids.push(it.id); c.n += it.n; c.W += it.W;
        for (const l = [...U.get(it)]; l.length;) cur = l.splice(nearestPt(cur, l, ortho).i, 1)[0]; // dizi eklemede hat bütün sembolleri dolaşır
        // tek başına sınırı aşan sembol (ör. dizi ekleme) kendi devresine konur ve işaretlenir
        if (!fits) { c.over = { count: it.n > maxN, W: it.W > maxW + EPS }; break; }
      }
      out.push(c);
    }
  }
  return out;
}

/**
 * Devrenin linye güzergâhı (DEVRE komutu ile aynı: panodan en yakın komşu sırası, isteğe bağlı dik açılı).
 * angle ≠ 0 ise dik açılı parçalar etkin KKS eksenlerine paraleldir (noktalar −angle döndürülüp routePoints uygulanır,
 * sonuç geri döndürülür; sembol ve pano noktaları özgün koordinatlarıyla korunur).
 */
export function circuitRoute(start, items, ortho = true, angle = 0) {
  const pts = [...new Map(items.flatMap(ptsOf).map((p) => [p.join(','), p])).values()];
  const ang = ortho ? +angle || 0 : 0;
  if (!ang) return routePoints(start, pts, ortho);
  const src = [start, ...pts], loc = src.map((p) => rot(p, -ang));
  const back = new Map(loc.map((u, i) => [u.join(','), src[i]]));
  return routePoints(loc[0], loc.slice(1), true).map((u) => back.get(u.join(',')) || rot(u, ang));
}

/** 'başlangıç' numarasının son rakam grubu artırılır: 5 → 5, 6…; L08 → L08, L09, L10. Sayıyla bitmiyorsa veya sayı çok büyükse null */
export const MAX_CIRCUIT_NO = 1e9;
export function parseCircuitNo(s) {
  const m = /^(.*?)(\d+)$/.exec(String(s ?? '').trim());
  if (!m) return null;
  const n = parseInt(m[2], 10);
  // çok büyük sayılarda k++ kayan noktada ilerlemez (aynı numara tekrar eder): üst sınır
  return n <= MAX_CIRCUIT_NO ? { prefix: m[1], n, width: m[2].length } : null;
}
/** count adet devre numarası; isUsed(no) true olan numaralar atlanır */
export function circuitNumbers(startNo, count, isUsed = () => false) {
  const p = parseCircuitNo(startNo);
  if (!p) throw new Error(t('Başlangıç devre numarası {max} değerini aşmayan bir sayıyla bitmelidir (ör. 5, L01, A-3)', { max: fmtNum(MAX_CIRCUIT_NO, 0, { group: true }) }));
  const out = [];
  for (let k = p.n, guard = 0; out.length < count; k++) {
    if (++guard > 100000) throw new Error(t('Boş devre numarası bulunamadı'));
    const no = p.prefix + String(k).padStart(p.width, '0');
    if (!isUsed(no)) out.push(no);
  }
  return out;
}

/**
 * Panoda kullanılmış devre numaraları.
 * hard: çizimde (dağıtılacak semboller dışında) sembolü ya da yalnız güzergâhı / etiketi bulunan devreler (başka programın çiziminde
 *   üzerinden geçilmiş mevcut linye) — asla yeniden kullanılmaz: karışma olur, yeni devre eski güzergâhı silerdi;
 * soft: cetvelde satırı olan devreler — kullanıcı seçimine göre atlanır.
 */
export function usedNumbers(doc, pn, pano, planIds = new Set()) {
  const hard = new Set(), soft = new Set(), { circuits } = collectCircuits(doc);
  for (const k of routeIndex(doc, [pano]).keys()) if (!circuits.has(k) && k.startsWith(`${pano}/`)) hard.add(k.slice(pano.length + 1));
  for (const c of circuits.values()) if (c.pano === pano && c.ids.some((id) => !planIds.has(id))) hard.add(String(c.devre));
  for (const c of nestedCircuits(doc).values()) if (c.pano === pano) hard.add(String(c.devre)); // blok / dizi içindeki yükler de devreyi kullanır
  for (const r of pn?.circuits || []) soft.add(String(r.no));
  return { hard, soft };
}
/** Önerilen başlangıç numarası: panonun (cetvel + çizim) ilk boş tam sayısı */
export function suggestStartNo(doc, pn, pano) {
  const u = usedNumbers(doc, pn, pano);
  let k = 1; while (u.hard.has(String(k)) || u.soft.has(String(k))) k++;
  return String(k);
}

/** Çizimdeki linye güzergâhları ve etiketleri: 'PANO/DEVRE' → {routes: ids, labels: ids} (DEVRE komutunun tanıdığı biçimler) */
export function routeIndex(doc, panels = []) {
  const m = new Map();
  const get = (k) => { let r = m.get(k); if (!r) m.set(k, (r = { routes: [], labels: [] })); return r; };
  const labels = routeLabels(doc, panels), names = panelNames(doc, panels);
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    if (!e) continue;
    if (isRoutePoly(e)) { const k = circuitOfRoute(doc, e, labels); if (k) get(k).routes.push(id); }
    else if (e._circuitLabel) get(e._circuitLabel).labels.push(id);
    else if (e.type === 'TEXT' && e.layer === LINYE_LAYER) { const k = labelKey(e.text, names); if (k) get(k).labels.push(id); }
  }
  return m;
}

/** Yazının yaklaşık kapsayan kutusu (orta hizalı, taban çizgisi; genişlik ≈ 0,8·h·karakter, h büyük harf yüksekliği — yalnız çakışma önlemek için) */
export const CHAR_W = 0.8;
export function labelBox(x, y, ang, text, h) {
  const w = String(text).length * h * CHAR_W, c = Math.cos(ang), s = Math.sin(ang);
  const P = [[-w / 2, 0], [w / 2, 0], [w / 2, h], [-w / 2, h]].map(([u, v]) => [x + u * c - v * s, y + u * s + v * c]);
  return [Math.min(...P.map((p) => p[0])), Math.min(...P.map((p) => p[1])), Math.max(...P.map((p) => p[0])), Math.max(...P.map((p) => p[1]))];
}
const boxesOverlap = (A, B, m = 0) => A[0] < B[2] + m && B[0] < A[2] + m && A[1] < B[3] + m && B[1] < A[3] + m;

/**
 * Güzergâh + etiket varlıkları (DEVRE komutu ile aynı biçim: E-LINYE katmanı, _circuit / _circuitLabel, 'PANO/DEVRE  kablo').
 * Etiket en uzun parçanın ortasına, yazının üst yönünde 0,4·h kaydırılarak konur; avoid (kutu listesi) verilirse aynı
 * panodan çıkan güzergâhların ortak parçalarında etiketler üst üste binmesin diye (0,5·h boşlukla) sıradaki uzun parçalar / ¼, ¾ konumları denenir.
 */
export function routeEntities(key, rp, { label = true, cable = '', textHeight = 1, avoid = null } = {}) {
  if (rp.length < 2 || !(polyLength(rp) > 0)) return [];
  const out = [{ type: 'LWPOLYLINE', layer: LINYE_LAYER, colorIndex: 256, flag: 0, _circuit: key, vertices: rp.map(([x, y]) => ({ x, y, bulge: 0 })) }];
  if (label) {
    const text = `${key}${cable ? '  ' + cable : ''}`, hgt = textHeight;
    const segs = [];
    for (let i = 1; i < rp.length; i++) { const L = Math.hypot(rp[i][0] - rp[i - 1][0], rp[i][1] - rp[i - 1][1]); if (L > EPS) segs.push({ i, L }); } // sıfır boylu parçaya etiket konmaz
    segs.sort((p, q) => q.L - p.L || p.i - q.i);
    const place = (i, t) => {
      const a = rp[i - 1], b = rp[i];
      let ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      if (ang > Math.PI / 2 + EPS) ang -= Math.PI; else if (ang < -Math.PI / 2 + EPS) ang += Math.PI; // soldan sağa / aşağıdan yukarı okunur
      const x = a[0] + (b[0] - a[0]) * t - Math.sin(ang) * hgt * 0.4, y = a[1] + (b[1] - a[1]) * t + Math.cos(ang) * hgt * 0.4;
      return { x, y, ang, box: labelBox(x, y, ang, text, hgt) };
    };
    let pick = null;
    if (avoid) for (const sg of segs) { for (const t of [0.5, 0.25, 0.75]) { const c = place(sg.i, t); if (!avoid.some((B) => boxesOverlap(B, c.box, hgt * 0.5))) { pick = c; break; } } if (pick) break; }
    pick = pick || place(segs[0].i, 0.5);
    avoid?.push(pick.box);
    out.push({ type: 'TEXT', layer: LINYE_LAYER, colorIndex: 256, _circuitLabel: key, ...(cable ? { _autoCable: cable } : {}), text, startPoint: { x: pick.x, y: pick.y }, endPoint: { x: pick.x, y: pick.y }, textHeight: hgt, rotation: pick.ang, xScale: 1, halign: 1, valign: 0 });
  }
  return out;
}

/**
 * Planı çizime uygulayan değişiklik listesi (tek doc.commit ile geri alınabilir).
 * - Sembollere PANO / DEVRE / GUC (W/adet) öznitelikleri
 * - Yeni devrelerin güzergâh + etiketi (aynı anahtarlı eski güzergâh/etiket silinir)
 * - Yeniden dağıtılan sembollerin eski devreleri: boşalan devrenin güzergâhı silinir; kalan sembolü olan devrenin
 *   güzergâhı (önceden varsa) eski güzergâhın başlangıç noktasından kalan sembollerle yeniden çizilir
 * @param {object[]} circuits planCircuits çıktısı; her birinde no (devre numarası) atanmış olmalı
 * @param {{pano, start, newId, ortho?, angle?, label?, textHeight?, rowOf?: (pano, no) => row|null, panoSymbolId?, keepHeight?}} o
 *   angle: dik açılı güzergâhın eksen açısı [rad] (etkin KKS; varsayılan 0)
 */
export function autoCircuitChanges(doc, circuits, { pano, start, newId, ortho = true, angle = 0, label = true, textHeight = 1, rowOf = () => null, panoSymbolId = null, keepHeight = false }) {
  if (typeof newId !== 'function') throw new Error('newId gerekli');
  const changes = [], deleted = new Set();
  const planIds = new Set(circuits.flatMap((c) => c.ids));
  const idx = routeIndex(doc, [pano]);
  const existing = collectCircuits(doc).circuits;
  const newKeys = new Set();
  const oldH = new Map(); // devre → silinen etiketin yazı boyu; keepHeight ile yenilenen etiket aynı boyda kalır
  for (const c of circuits) {
    const key = circuitKey(pano, c.no);
    if (newKeys.has(key)) throw new Error(t('Devre numarası iki kez kullanıldı: {key}', { key }));
    newKeys.add(key);
    const ex = existing.get(key);
    if (ex && ex.ids.some((id) => !planIds.has(id))) throw new Error(t('{key} devresinde dağıtılmayan semboller var; bu numara kullanılamaz', { key }));
  }
  const removeKey = (key) => {
    const r = idx.get(key);
    if (!r) return;
    for (const id of [...r.routes, ...r.labels]) {
      if (deleted.has(id) || !doc.items.has(id)) continue;
      const e = doc.items.get(id).e;
      if (keepHeight && e.type === 'TEXT' && !oldH.has(key)) oldH.set(key, e.textHeight);
      deleted.add(id); changes.push({ id, before: clone(e), after: null });
    }
  };
  const add = (ents) => { for (const e of ents) changes.push({ id: newId(), before: null, after: e }); };
  if (!doc.layers.has(LINYE_LAYER)) doc.addLayer(LINYE_LAYER, '#ff5050');

  // pano sembolü (kullanıcı gösterdiyse) PANO özniteliğiyle etiketlenir
  if (panoSymbolId != null && doc.items.has(panoSymbolId)) {
    const pb = doc.items.get(panoSymbolId).e, pe = clone(pb);
    tagPanel(doc, pe, pano);
    changes.push({ id: panoSymbolId, before: clone(pb), after: pe });
  }
  // sembol öznitelikleri
  const noBlock = new Set();
  for (const c of circuits) {
    for (const it of c.items) {
      const before = doc.items.get(it.id).e, e = clone(before);
      ensureAttdefs(doc, e.name);
      const ok = setAttr(doc, e, 'PANO', pano) & setAttr(doc, e, 'DEVRE', c.no) & setAttr(doc, e, 'GUC', powerText(it.unitW));
      if (!ok) noBlock.add(e.name);
      changes.push({ id: it.id, before: clone(before), after: e });
    }
  }
  if (noBlock.size) throw new Error(t('Öznitelik yazılamadı — blok tanımı bulunamadı: {names}', { names: [...noBlock].join(', ') }));
  // yeniden dağıtılan sembollerin eski devreleri: önce silinecekler belirlenir
  const emptied = [], redrawn = [], oldPanos = new Set(), redraw = [];
  for (const [key, c] of existing) {
    if (!c.ids.some((id) => planIds.has(id))) continue;
    oldPanos.add(c.pano);
    const rem = c.ids.map((id, i) => ({ id, pts: c.cells[i] })).filter((x) => !planIds.has(x.id));
    const r = idx.get(key);
    const firstRoute = r?.routes.map((id) => doc.items.get(id)?.e).find((e) => e?.vertices?.length);
    const hadLabel = !!r?.labels.length;
    removeKey(key);
    if (!rem.length) { if (!newKeys.has(key)) emptied.push(key); continue; }
    if (firstRoute) redraw.push({ key, c, rem, st: ocsApply(ocsMatrix(firstRoute), [firstRoute.vertices[0].x, firstRoute.vertices[0].y]), hadLabel });
  }
  for (const key of newKeys) removeKey(key);
  // çizimde kalan linye etiketleri: yeni etiketler bunların üzerine binmesin
  const avoid = [];
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    if (!e || deleted.has(id) || e.type !== 'TEXT' || e.layer !== LINYE_LAYER) continue;
    const p = (e.halign || e.valign ? e.endPoint : e.startPoint) || e.startPoint;
    if (!p) continue;
    const h = +e.textHeight || 1, ang = +e.rotation || 0, w = String(e.text || '').length * h * CHAR_W;
    const sh = e.halign === 1 || e.halign === 4 ? 0 : e.halign === 2 ? -w / 2 : w / 2; // sol / orta / sağ hizalı
    avoid.push(labelBox(p.x + sh * Math.cos(ang), p.y + sh * Math.sin(ang), ang, e.text || '', h));
  }
  for (const { key, c, rem, st, hadLabel } of redraw) {
    const cats = new Set(rem.map((x) => planCat(doc.items.get(x.id).e)));
    const cable = rowOf(c.pano, c.devre)?.cable || (cats.size === 1 ? circuitDefaults([...cats][0]) : newCircuitDefaults(cats)).cable;
    add(routeEntities(key, circuitRoute(st, rem, ortho, angle), { label: hadLabel, cable, textHeight: oldH.get(key) || textHeight, avoid }));
    redrawn.push(key);
  }
  // yeni devrelerin güzergâhı
  const routes = [];
  for (const c of circuits) {
    const key = circuitKey(pano, c.no);
    const rp = circuitRoute(start, c.items, ortho, angle);
    const cable = circuitCable(rowOf(pano, c.no), c.cat);
    const ents = routeEntities(key, rp, { label, cable, textHeight: oldH.get(key) || textHeight, avoid });
    add(ents);
    routes.push({ key, no: c.no, length: ents.length ? polyLength(rp) : 0, cable });
  }
  oldPanos.delete(pano);
  return { changes, routes, emptied: emptied.sort(natural), redrawn: redrawn.sort(natural), oldPanos: [...oldPanos].sort(natural) };
}

/** Güzergâhın noktaya uzaklığı (çizim birimi; yaylar kiriş sayılır) */
function distToRoute(e, [x, y]) {
  const M = ocsMatrix(e), v = (e.vertices || []).map((q) => ocsApply(M, [q.x, q.y]));
  let d = v.length ? Math.hypot(v[0][0] - x, v[0][1] - y) : Infinity;
  for (let i = 1; i < v.length; i++) {
    const [ax, ay] = v[i - 1], dx = v[i][0] - ax, dy = v[i][1] - ay, L = dx * dx + dy * dy, u = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0;
    d = Math.min(d, Math.hypot(ax + dx * u - x, ay + dy * u - y));
  }
  return d;
}
const onRoute = (e, p) => distToRoute(e, p) <= 1e-6 * Math.max(1, Math.abs(p[0]), Math.abs(p[1]));
function nearestRoute(doc, routes, e) {
  const q = (e.halign || e.valign ? e.endPoint : e.startPoint) || e.startPoint, p = ocsApply(ocsMatrix(e), [q?.x || 0, q?.y || 0]);
  return routes.reduce((b, id) => { const d = distToRoute(doc.items.get(id).e, p); return d < b.d ? { id, d } : b; }, { id: null, d: Infinity }).id;
}

/**
 * DEVRE ile başka devreye (keep) geçen sembollerin eski devreleri: eski güzergâh ve etiket silinir, kalan sembol varsa ilk güzergâhın başından
 * yeniden çizilir (AUTODEVRE ile aynı kural). Yapılmazsa kopyalanan dairenin güzergâhı kaynak devrenin boyuna eklenmiş kalır.
 * Kalan sembollerin hepsine, taşınan sembole uğramayan güzergâhla ulaşılıyorsa (kopyalanan daire) o güzergâhlar olduğu gibi kalır: elle çizilen yol bozulmaz.
 */
export function leftCircuitChanges(doc, ids, keep, { newId, ortho = true, textHeight = 1, keepHeight = true, rowOf = () => null, panels = [] }) {
  const moved = new Set(ids), idx = routeIndex(doc, panels), out = [];
  for (const [key, c] of collectCircuits(doc).circuits) {
    const r = idx.get(key);
    if (key === keep || !r?.routes.length || !c.ids.some((id) => moved.has(id))) continue;
    const first = r.routes.map((id) => doc.items.get(id).e).find((e) => e.vertices?.length);
    const rem = c.ids.map((id, i) => ({ id, pts: c.cells[i] })).filter((x) => !moved.has(x.id));
    const own = rem.length ? r.routes.filter((id) => !c.ids.some((s, i) => moved.has(s) && c.cells[i].some((p) => onRoute(doc.items.get(id).e, p)))) : [];
    const kept = own.length < r.routes.length && rem.every((x) => x.pts.every((p) => own.some((id) => onRoute(doc.items.get(id).e, p)))) ? new Set(own) : new Set();
    // etiket en yakın güzergâhınındır; kalan yolun tek etiketi silinmez
    if (kept.size) for (const id of r.labels) if (kept.has(nearestRoute(doc, r.routes, doc.items.get(id).e))) kept.add(id);
    for (const id of new Set([...r.routes, ...r.labels])) if (!kept.has(id)) out.push({ id, before: clone(doc.items.get(id).e), after: null });
    if (!rem.length || !first || kept.size) continue;
    const st = ocsApply(ocsMatrix(first), [first.vertices[0].x, first.vertices[0].y]);
    const cable = rowOf(c.pano, c.devre)?.cable || newCircuitDefaults(new Set(rem.map((x) => typeKey(doc.items.get(x.id).e).cat))).cable;
    const oldH = keepHeight ? r.labels.map((id) => +doc.items.get(id).e.textHeight).find((v) => v > 0) : 0; // yenilenen etiket boyunu korur
    for (const after of routeEntities(key, circuitRoute(st, rem, ortho), { label: !!r.labels.length, cable, textHeight: oldH || textHeight })) out.push({ id: newId(), before: null, after });
  }
  return out;
}

/**
 * Yalnız verilen (yeni) tek fazlı devreleri, mevcut devrelerin faz yüklerini sabit tutarak büyükten küçüğe
 * en az yüklü faza dağıtır (panel.js balancePhases ile aynı kural; eşitlikte L1 < L2 < L3).
 */
export function balanceNewPhases(pn, nos) {
  const isNew = new Set(nos.map(String));
  const load = { L1: 0, L2: 0, L3: 0 };
  for (const c of pn.circuits) {
    const P = +c.P || 0;
    if (c.phase === '3F') { load.L1 += P / 3; load.L2 += P / 3; load.L3 += P / 3; continue; }
    if (isNew.has(String(c.no))) continue;
    if (load[c.phase] !== undefined) load[c.phase] += P;
  }
  const singles = pn.circuits.filter((c) => isNew.has(String(c.no)) && c.phase !== '3F').sort((a, b) => (+b.P || 0) - (+a.P || 0));
  for (const c of singles) {
    const ph = ['L2', 'L3'].reduce((m, k) => (load[k] < load[m] - EPS ? k : m), 'L1');
    c.phase = ph; load[ph] += +c.P || 0;
  }
  return pn;
}

/**
 * Cetvel satırının faz türünü devre türüne uydurur (syncPanel yeni satırı L1 ve 3 damarlı açar):
 * - yeni eklenen trifaze priz satırı: 3F ve 5 damarlı kablo adı (circuitDefaults);
 * - dolu numarası kullanılan (güncellenen) satırda tür uyuşmazlığı: trifaze priz devresi 3F'e, tek fazlı devre 3F'ten
 *   L1'e alınır ve kablo adının damar sayısı düzeltilir (aksi hâlde Ib ve %e yanlış formülle hesaplanır).
 * Diğer alanlara (kesit, faz) dokunulmaz.
 * @returns {{no: string, from: string, to: string}[]} türü düzeltilen mevcut satırlar
 */
export function applyCircuitKinds(pn, circuits, addedNos) {
  const added = new Set(addedNos.map(String));
  const fixed = [];
  for (const c of circuits) {
    const row = pn.circuits.find((r) => String(r.no) === String(c.no));
    if (!row) continue;
    const three = c.cat === 'priz3f';
    if (added.has(String(c.no))) { if (three) Object.assign(row, { phase: '3F', cable: circuitDefaults('priz3f').cable }); continue; }
    if (three === (row.phase === '3F')) continue;
    fixed.push({ no: String(row.no), from: row.phase, to: three ? '3F' : 'L1' });
    row.phase = three ? '3F' : 'L1';
    row.cable = cableName(row);
  }
  return fixed;
}

// ---------------- Pano cetveli farkı (geri al / yinele) ----------------
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const byNo = (a, b) => natural(a.no, b.no);

/** Satır + aynı numaranın kaçıncı kez geçtiği: yinelenen ya da boş numaralı satırlar birbirine karışmasın */
const rowsNth = (rows) => { const n = new Map(); return (rows || []).map((r) => { const no = String(r.no), nth = n.get(no) || 0; n.set(no, nth + 1); return { r, no, nth, key: JSON.stringify([no, nth]) }; }); };

/** AUTODEVRE'nin pano cetvelinde yaptığı değişiklik: eklenen satırlar ve değişen alanlar (önce → sonra) */
export function panelDiff(before, after) {
  const b = new Map(rowsNth(before.circuits).map((x) => [x.key, x.r]));
  const added = [], changed = [], addedNth = [];
  for (const { r, no, nth, key } of rowsNth(after.circuits)) {
    const o = b.get(key);
    if (!o) { added.push(clone(r)); addedNth.push(nth); continue; }
    for (const k of new Set([...Object.keys(o), ...Object.keys(r)])) if (!same(o[k], r[k])) changed.push({ no, ...(nth ? { nth } : {}), field: k, from: clone(o[k]), to: clone(r[k]) });
  }
  const fa = before.feeder || {}, fb = after.feeder || {}, feeder = [...new Set([...Object.keys(fa), ...Object.keys(fb)])].filter((k) => !same(fa[k], fb[k])).map((k) => ({ field: k, from: clone(fa[k]), to: clone(fb[k]) }));
  return { name: after.name, added, changed, ...(addedNth.some(Boolean) ? { addedNth } : {}), ...(feeder.length ? { feeder } : {}) };
}
/**
 * Farkı geri alır (dir = 'undo') ya da yeniden uygular ('redo'). Yalnız AUTODEVRE'nin bıraktığı değerde duran alanlara
 * dokunulur: aradaki elle düzenlemeler korunur. Geri almada eklenen satırlar kaldırılır; başka yoldan değişmiş satır saklanır
 * ve yinelemede o hâliyle gelir. Numarayı sonradan almış başka satıra (çizimden gelmemiş) dokunulmaz.
 */
export function applyPanelDiff(pn, d, dir) {
  const back = dir === 'undo';
  const find = (no, nth = 0) => pn.circuits.filter((r) => String(r.no) === no)[nth];
  for (const c of [...d.changed, ...(d.feeder || [])]) {
    const r = c.no == null ? (pn.feeder ||= {}) : find(c.no, c.nth); // no yoksa pano beslemesi (BOYUTLANDIR)
    if (!r) continue;
    const [from, to] = back ? [c.to, c.from] : [c.from, c.to];
    if (!same(r[c.field], from)) continue;
    if (to === undefined) delete r[c.field]; else r[c.field] = clone(to);
  }
  if (back) {
    d.taken = [];
    for (let k = d.added.length - 1; k >= 0; k--) { // sondan: yinelenen numarada eklenen satır öncekilerden sonradır
      const a = d.added[k], r = find(String(a.no), d.addedNth?.[k]);
      if (r && !(a._ciz?.P != null && r._ciz?.P == null)) d.taken[k] = clone(pn.circuits.splice(pn.circuits.indexOf(r), 1)[0]);
    }
  } else {
    d.added.forEach((a, k) => { if (!find(String(a.no), d.addedNth?.[k]) && (!d.taken || d.taken[k])) pn.circuits.push(clone(d.taken?.[k] || a)); });
    if (d.added.length) pn.circuits.sort(byNo); // yalnız değer değiştiyse kullanıcının satır sırası korunur
  }
  return pn;
}

/** H: {project(), saveProject()} (uzantı host'u ya da main.js bağlamı) */
/**
 * Çizim değişikliği + pano cetveli değişikliği tek geri alma adımında: mutate(panolar) commit'ten sonra cetvelleri
 * değiştirir; geri al / yinele yalnız bu farkı uygular (aradaki elle düzenlemeler korunur).
 */
export function commitWithPanels(H, doc, label, changes, names, mutate) {
  const pns = names.map((n) => H.project().list.find((p) => p.name === n)).filter(Boolean);
  const before = pns.map((p) => structuredClone(p));
  let diffs = [];
  const replay = (dir) => {
    const list = H.project()?.list || [];
    for (const d of diffs) { const p = list.find((x) => x === d.pn) || list.find((x) => x.name === d.name); if (p) applyPanelDiff(p, d, dir); }
    H.saveProject();
  };
  panelStep(doc, label, changes, { undo: () => replay('undo'), redo: () => replay('redo') });
  const result = mutate(pns);
  diffs = pns.map((p, i) => ({ ...panelDiff(before[i], p), pn: p })); // pn: pano sonradan yeniden adlandırılmış olabilir
  H.saveProject();
  return result;
}

/**
 * Sembol güçlerini (GUC) değiştirir ve cetveli çizimle aynı olan devrelerin P değerini aynı geri alma adımında yeni ΣGUC'a getirir.
 * Cetvelde elle yazılmış (çizimden farklı) P'ye dokunulmaz; gücü tam okunamayan devre de "Çizimden güncelle"ye bırakılır.
 * @param {Map<number, number>} watts nesne kimliği → adet başına W
 * @returns {{n: number, rows: string[], kept: string[]}} n: yazılan sembol; rows: P'si güncellenen, kept: elle yazıldığı için bırakılan devreler
 */
export function commitPower(H, doc, label, watts) {
  const kW = (c) => +(c.W / 1000).toFixed(3), old = collectCircuits(doc).circuits, rows = [], kept = [], changes = [];
  for (const id of watts.keys()) { const e = doc.items.get(id)?.e; if (e?.name) ensureAttdefs(doc, e.name); }
  for (const [id, W] of watts) {
    const e = doc.items.get(id)?.e, after = e && clone(e);
    if (after && setAttr(doc, after, 'GUC', powerText(W))) changes.push({ id, before: clone(e), after });
  }
  const has = (c) => c.ids.some((id) => watts.has(id)), names = [...new Set([...old.values()].filter(has).map((c) => c.pano))].filter((n) => H.project?.()?.list?.some((p) => p.name === n));
  if (changes.length) commitWithPanels(H, doc, label, changes, names, (pns) => {
    const now = collectCircuits(doc).circuits, nested = nestedCircuits(doc);
    for (const pn of pns) for (const r of pn.circuits || []) {
      const k = circuitKey(pn.name, r.no), a = old.get(k), b = now.get(k);
      if (!a || !b || !has(b) || kW(b) === +r.P) continue;
      if (b.badPower || nested.has(k) || r._ciz?.el?.P || +(+r.P || 0) !== kW(a)) { kept.push(`${pn.name}/${r.no}`); continue; }
      r.P = kW(b); if (r._ciz) r._ciz = { ...r._ciz, P: r.P }; /* çizimden geldi, elle yazılmış sayılmaz (syncPanel) */ delete r._gucEksik; delete r._gucIz; rows.push(`${pn.name}/${r.no}`);
    }
  });
  return { n: changes.length, rows, kept };
}

/**
 * Sembol türü değişen devrelerin kendiliğinden yazılmış açıklaması yenilenir (BLOCKREPLACE: cetvel ve rapor eski armatürü yazmasın).
 * Kullanıcının yazdığı açıklamaya, P'ye ve öbür alanlara dokunulmaz. keys: 'PANO/DEVRE' kümesi.
 * @returns {{n: number, replay: (dir: 'undo'|'redo') => void}} replay: çizim adımının geri al / yinele kancası
 */
export function refreshAutoDesc(H, doc, keys) {
  const list = H.project?.()?.list || [], circuits = list.length && keys.size ? collectCircuits(doc).circuits : new Map(), diffs = [];
  let n = 0;
  for (const pn of list) {
    const before = structuredClone(pn), n0 = n;
    for (const r of pn.circuits || []) {
      const k = circuitKey(pn.name, r.no), c = keys.has(k) && circuits.get(k);
      if (!c || r._autoDesc == null) continue;
      const s = typeSummary(c);
      if (r.desc === r._autoDesc && r.desc !== s) { r.desc = s; n++; }
      r._autoDesc = s;
    }
    if (n > n0) diffs.push({ ...panelDiff(before, pn), pn });
  }
  if (n) H.saveProject?.();
  return { n, replay: (dir) => {
    if (!diffs.length) return;
    const now = H.project()?.list || [];
    for (const d of diffs) { const p = now.find((x) => x === d.pn) || now.find((x) => x.name === d.name); if (p) applyPanelDiff(p, d, dir); }
    H.saveProject?.();
  } };
}

/** Pano cetvelini değiştirir (mutate(liste) → sonuç) ve programın yazdığı linye etiketlerini aynı geri alma adımında yeni kabloya getirir. @returns {{done, labels: {changes, skipped}}} */
export function commitCables(H, doc, label, mutate) {
  const list = H.project().list, trial = structuredClone(list);
  mutate(trial);
  if (same(list, trial)) return { done: mutate(list), labels: { changes: [], skipped: [] } };
  if (typeof doc?.items !== 'object') { const done = mutate(list); H.saveProject(); return { done, labels: { changes: [], skipped: [] } }; }
  const labels = labelUpdates(doc, trial, { before: list });
  return { done: commitWithPanels(H, doc, label, labels.changes, list.map((p) => p.name), () => mutate(list)), labels };
}

// ---------------- Tesisat denetimi ----------------

/** Devreye ait çizim nesneleri: semboller + güzergâh + etiket */
export function circuitObjectIds(key, circuits, idx) {
  const r = idx.get(key);
  return [...(circuits.get(key)?.ids || []), ...(r?.routes || []), ...(r?.labels || [])];
}
/** Adı verilen panonun çizimdeki sembolleri */
export function panelSymbolIds(doc, name) {
  const out = [];
  for (const id of doc.order) { const e = doc.items.get(id)?.e; if (e?.type === 'INSERT' && symbolInfo(e.name)?.cat === 'pano' && getAttr(e, 'PANO') === name) out.push(id); }
  return out;
}

/** powerGaps satırının açıklaması (T: arayüz t, çıktı tOut) */
export const powerGapText = (g, T = t) => [g.bad ? T(N_('{n} sembolün gücü (GUC) boş ya da okunamıyor'), { n: g.bad }) : '', g.nested ? T(N_('{n} sembol blok ya da ilişkili dizi içinde (EXPLODE ile parçalayın)'), { n: g.nested }) : ''].filter(Boolean).join('; ');

/** Güzergâhın uğramadığı sembollerin açıklaması (T: arayüz t, çıktı tOut) */
export const offRouteText = (o, T = t) => [o.ids.length ? T(N_('{n} sembol linye güzergâhının dışında'), { n: o.ids.length }) : '', o.panel ? T(N_('güzergâh pano sembolüne varmıyor')) : ''].filter(Boolean).join('; ')
  + T(N_(' (L gerçek hat boyu değil; DEVRE ile güzergâhı yeniden çizin)'));

/** Cetvel satırının uygunsuzlukları: panel.js rowIssues (pano cetveli, rapor ve denetimde ortak ölçütler) */
export { rowIssues };

/**
 * Çizimdeki devrelerin cetvelle eşleşmesi: projedeki panonun cetvelinde satırı olmayan devreler ve P / L değeri
 * çizimden hesaplanan değerden farklı olan satırlar (syncPanel ile aynı hesap: P = ΣGUC/1000 kW;
 * L = güzergâh × m/birim × (1 + güzergâh payı/100) + düşey pay — unitM verilmezse L karşılaştırılmaz).
 */
export function unsyncedCircuits(doc, list, { unitM = null, circuits = collectCircuits(doc).circuits, idx = routeIndex(doc, list.map((p) => p.name)), nested = nestedCircuits(doc), routes = unitM > 0 ? routeLengths(doc, list.map((p) => p.name)) : null } = {}) {
  const out = [], noUnit = lengthUnknown(doc); // birimsiz çizimde boy karşılaştırılamaz
  const diffL = (pn, row, key) => {
    const r = noUnit ? 0 : routes?.get(key), L = r ? +((r * unitM) * (1 + (+pn.routeExtra || 0) / 100) + (+pn.vertical || 0)).toFixed(1) : null;
    return L != null && +row.L !== L ? [{ field: 'L', drawing: L, panel: +row.L || 0 }] : [];
  };
  for (const [key, c] of circuits) {
    const pn = list.find((p) => p.name === c.pano);
    if (!pn) continue; // projede olmayan pano ayrıca raporlanır
    const row = (pn.circuits || []).find((r) => String(r.no) === String(c.devre));
    const P = +(c.W / 1000).toFixed(3);
    const base = { key, pano: c.pano, devre: c.devre, ids: circuitObjectIds(key, circuits, idx) };
    if (!row) { out.push({ ...base, missing: true, diffs: [{ field: 'P', drawing: P, panel: null }] }); continue; }
    const diffs = [];
    // gücü tam okunamayan devrede çizim toplamı alt sınırdır: cetvel daha büyükse fark sayılmaz (auditInstallation powerGaps)
    if (c.badPower || nested.has(key) ? P > (+row.P || 0) : +row.P !== P) diffs.push({ field: 'P', drawing: P, panel: +row.P || 0 });
    diffs.push(...diffL(pn, row, key));
    if (diffs.length) out.push({ ...base, missing: false, diffs });
  }
  // sembollerinin hepsi blok / dizi içinde olan devre: gücü powerGaps'te, güzergâh boyu burada
  for (const [key, q] of nested) {
    const pn = circuits.has(key) ? null : list.find((p) => p.name === q.pano), row = pn?.circuits?.find((r) => String(r.no) === String(q.devre));
    const diffs = row ? diffL(pn, row, key) : [];
    if (diffs.length) out.push({ key, pano: q.pano, devre: q.devre, ids: [...q.ids, ...circuitObjectIds(key, circuits, idx)], missing: false, diffs });
  }
  return out.sort((a, b) => natural(a.pano, b.pano) || natural(a.devre, b.devre));
}

// ---- Cetvel çizimle uyumlu mu: cetvelden genel sonuç yazan her yer (PANO, rapor, CSV, çizilen cetvel, ONKONTROL, TESISATDENETIM) bunu kullanır ----

/** Atanmış armatür tipinin gücü sembollerdeki GUC'tan farklı devreler: fn(doc) → Map('PANO/DEVRE' → {ids, from, to} W); fix(doc, ids) → sonuç iletisi (src/ext/lightenergy.js) */
let lumPowerFn = null, lumFixFn = null;
export function setLumPower(fn, fix = null) { lumPowerFn = fn; lumFixFn = fix; }
export const fixLumPower = (doc, ids) => lumFixFn?.(doc, ids) || '';
const lumPowerOf = (doc) => { try { return lumPowerFn?.(doc) || new Map(); } catch (err) { console.warn('Armatür gücü', err); return new Map(); } };

/** Karşılaştırmanın çizim tarafı (pahalı bölüm); pencere yenilenirken bir kez alınıp scheduleDrift'e verilir */
export function drawingCircuits(doc, list) {
  const names = list.map((p) => p.name), snap = drawingSnap(doc, names);
  return { ...snap, off: offRoute(doc, snap.circuits, names), lum: lumPowerOf(doc) };
}
/** Çizimden aktarılmış olup çizimde sembolü kalmamış satırlar */
const staleRowsOf = (list, circuits, nested) => list.flatMap((pn) => (pn.circuits || []).filter((r) => { const k = circuitKey(pn.name, r.no); return r._autoDesc != null && !circuits.has(k) && !nested.has(k); })
  .map((r) => ({ pano: pn.name, no: String(r.no), desc: r.desc || '', P: +r.P || 0 })));

/**
 * Cetvelin çizimden farklı olduğu devreler ("Çizimden güncelle" yapılmamış). Boş dizi: genel sonuç çizim için de geçerlidir.
 * Fark sayılmaz: çizimde sembolü olmayan elle yazılmış satır, tali pano satırı, projede olmayan pano, güzergâhı olmayan devrenin
 * boyu, aynı eksik için onaylanmış ya da zaten "kontrol edilemedi" işaretli P (electrical.js markPowerGap).
 * off: güzergâhın uğramadığı semboller (electrical.js offRoute): cetveldeki L çizimle aynı olsa da hattın gerçek boyu değildir.
 * lum: armatür değişmiş, sembollerdeki güç eski kalmış (W); "Çizimden güncelle" düzeltmez, sembol gücü de yazılmalıdır.
 * lost: çizimden ölçülmüş L'nin güzergâhı silinmiş (eski boy, m); güzergâh yeniden çizilince ya da L elle yazılınca kalkar.
 * @returns {{pano, no: string, diffs: {field: 'P'|'L', drawing: number, panel: number}[], missing?: true, stale?: true, lost?: number, gap?: {bad: number, nested: number}, off?: {ids: string[], panel: boolean}, lum?: {ids: number[], from: number, to: number}}[]}
 */
export function scheduleDrift(doc, list = [], { unitM = null, snap = drawingCircuits(doc, list), unsynced = null } = {}) {
  const { circuits, nested } = snap, out = new Map();
  for (const u of unsynced || unsyncedCircuits(doc, list, { ...snap, unitM, idx: new Map(), routes: unitM > 0 ? snap.routes : null })) out.set(u.key, { pano: u.pano, no: String(u.devre), diffs: u.missing ? [] : u.diffs, ...(u.missing ? { missing: true } : {}) });
  for (const key of new Set([...circuits.keys(), ...nested.keys()])) {
    const c = circuits.get(key), q = nested.get(key);
    if (!c?.badPower && !q) continue;
    const { pano, devre } = c || q, pn = list.find((p) => p.name === pano);
    if (!pn) continue;
    const row = (pn.circuits || []).find((r) => String(r.no) === String(devre));
    if (row && row._gucIz === powerGapTrace(key, c, q)) continue; // eksik cetvele işlenmiş: satır kendisi denetlenemez ya da P onaylı
    out.set(key, { pano, no: String(devre), diffs: [], ...out.get(key), ...(row ? {} : { missing: true }), gap: { bad: c?.badPower || 0, nested: q?.n || 0 } });
  }
  for (const [key, o] of snap.off || []) {
    const { pano, devre } = circuits.get(key);
    if (list.some((p) => p.name === pano)) out.set(key, { pano, no: String(devre), diffs: [], ...out.get(key), off: o });
  }
  for (const [key, lum] of snap.lum || []) {
    const c = circuits.get(key);
    if (c && list.some((p) => p.name === c.pano)) out.set(key, { pano: c.pano, no: String(c.devre), diffs: [], ...out.get(key), lum });
  }
  for (const { key, pano, devre, L } of lostRoutes(doc, list, snap, unitM)) out.set(key, { pano, no: String(devre), diffs: [], ...out.get(key), lost: L });
  for (const s of staleRowsOf(list, circuits, nested)) out.set(circuitKey(s.pano, s.no), { pano: s.pano, no: s.no, diffs: [], stale: true });
  return [...out.values()].sort((a, b) => natural(a.pano, b.pano) || natural(a.no, b.no));
}
/** Çizimden ölçülmüş boyun güzergâhı artık yok; elle yazılmış boy kullanıcınındır. Aynı boyuyla blok ya da dış referans içinde duran güzergâh silinmiş değildir */
function lostRoutes(doc, list, { circuits, nested, routes }, unitM) {
  const out = [];
  let inBlk = null;
  if (routes) for (const key of new Set([...circuits.keys(), ...nested.keys()])) {
    const { pano, devre } = circuits.get(key) || nested.get(key), row = routes.get(key) ? null : list.find((p) => p.name === pano)?.circuits?.find((r) => String(r.no) === String(devre)), z = row?._ciz;
    if (!(z?.L > 0 && +row.L === z.L && !z.el?.L)) continue;
    inBlk ??= nestedRoutes(doc, list.map((p) => p.name));
    if ([...(inBlk.get(key) || [])].some((v) => !(z.r > 0) || !(unitM > 0) || Math.abs(v * unitM - z.r) <= 0.01 * z.r + 0.01)) continue;
    out.push({ key, pano, devre, L: z.L });
  }
  return out;
}
/** L değeri silinen güzergâhın boyu olan devreler, tek satır ('' : yok): cetveldeki L ile hesaplayan BOYUTLANDIR ve kayıp hesabı söyler */
export function lostRouteNote(doc, list, T = t) {
  return driftNote(lostRoutes(doc, list, drawingSnap(doc, list.map((p) => p.name)), unitToMeter(doc.units ?? 4)).map((x) => ({ pano: x.pano, no: String(x.devre), diffs: [], lost: x.L })), T);
}
/** Panonun sonucunu etkileyen farklar: aynı besleme ağacındaki panolar (tali pano talebi ve üst panonun Σ%e'si taşınır) */
export function driftFor(drift, list, pn) {
  const root = (p) => { for (const seen = new Set(); p; seen.add(p), p = list.find((x) => x.name === p.parent)) { if (seen.has(p)) return null; if (!list.some((x) => x.name === p.parent)) break; } return p; }; // null: besleme döngüsü
  const tree = root(pn), ok = new Set(list.filter((p) => p === pn || root(p) === tree).map((p) => p.name));
  return drift.filter((d) => ok.has(d.pano));
}
const DRIFT_ROWS = 6, DRIFT_PANELS = 8;
/** PANO penceresindeki düğme: sembol ve cetvel gücünü armatürün gücüne getirir */
export const LUM_BUTTON = N_('Armatür gücüyle güncelle');
/** Yalnız güzergâhı bozuk devreler: "Çizimden güncelle" düzeltmez */
export const routeOnly = (drift) => drift.length > 0 && drift.every((d) => (d.off || d.lost) && !d.lum && !d.diffs.length && !d.missing && !d.gap);
const lumOnly = (d) => !!d.lum && !d.off && !d.lost && !d.diffs.length && !d.missing && !d.gap;
/** Pano başına bir satır: "TP-1: 1 (P cetvelde …), 2 (…)"; uzun liste kısaltılır. brief: yalnız numaralar. T: arayüz t, çıktı tOut */
export function driftLines(drift, T = t, { brief = false } = {}) {
  const f = (v, d) => (T === tOut ? fmtNumOut : fmtNum)(v, d), by = new Map();
  for (const d of drift) by.set(d.pano, [...(by.get(d.pano) || []), d]);
  const why = (d) => [
    d.missing ? T(N_('cetvelde satırı yok')) : '', d.stale ? T(N_('çizimde sembolü yok; gerekmiyorsa cetvelden silin')) : '',
    ...d.diffs.map((x) => (x.field === 'P' ? T(N_('P cetvelde {panel} kW, çizimde {drawing} kW'), { panel: f(x.panel, 3), drawing: f(x.drawing, 3) }) : T(N_('L cetvelde {panel} m, çizimde {drawing} m'), { panel: f(x.panel, 1), drawing: f(x.drawing, 1) }))),
    d.gap ? powerGapText(d.gap, T) : '', d.off ? offRouteText(d.off, T) : '', d.lost ? T(N_('çizimde güzergâhı yok, L = {L} m silinen güzergâhın boyu: DEVRE ile yeniden çizin ya da L değerini elle girin'), { L: f(d.lost, 1) }) : '', d.lum ? T(N_('armatürlerin gücü {to} W, sembollerde {from} W: "{button}"'), { to: f(d.lum.to, 1), from: f(d.lum.from, 1), button: T(LUM_BUTTON) }) : '',
  ].filter(Boolean).join('; ');
  const out = [...by].slice(0, DRIFT_PANELS).map(([pano, ds]) => `${pano}: ${[...ds.slice(0, DRIFT_ROWS).map((d) => (brief ? d.no : `${d.no} (${why(d)})`)), ...(ds.length > DRIFT_ROWS ? [T(N_('ve {n} devre daha'), { n: ds.length - DRIFT_ROWS })] : [])].join(', ')}`);
  if (by.size > DRIFT_PANELS) out.push(T(N_('ve {n} pano daha'), { n: by.size - DRIFT_PANELS }));
  return out;
}
/** Listenin başlığı: genel sonucun yerine yazılır */
export const driftHead = (T = t, drift = []) => routeOnly(drift) ? T(N_('Cetvel çizimle uyumlu değil, genel sonuç kontrol edilemedi. Şu devrelerin güzergâhını düzeltin:')) : T(N_('Cetvel çizimle uyumlu değil, genel sonuç kontrol edilemedi. PANO penceresinde bu panoları açıp "{button}" düğmesine basın:'), { button: T(drift.length && drift.every(lumOnly) ? LUM_BUTTON : N_('Çizimden güncelle')) });
/** Tek satırlık not (CSV ve çizilen cetvel; çıktı dili); fark yoksa '' */
export const driftNote = (drift, T = tOut) => {
  // güzergâhı eski yerinde kalan devreyi "Çizimden güncelle" düzeltmez: ayrı söylenir
  const off = drift.filter((d) => d.off), lost = drift.filter((d) => d.lost), lum = drift.filter((d) => d.lum), rest = drift.filter((d) => (!d.off && !d.lum && !d.lost) || d.diffs.length || d.missing || d.gap), list = (x) => driftLines(x, T, { brief: true }).join('; ');
  return [
    rest.length ? T(N_('cetvel çizimle uyumlu değil ({list}); PANO penceresinde "{button}" düğmesine basın'), { list: list(rest), button: T(N_('Çizimden güncelle')) }) : '',
    off.length ? T(N_('sembolleri güzergâhından uzakta kalan devreler ({list}): L geçersiz, güzergâhı DEVRE ile yeniden çizin'), { list: list(off) }) : '',
    driftLines(lost.map((d) => ({ ...d, diffs: [], missing: 0, gap: 0, off: 0, lum: 0 })), T).join('; '),
    lum.length ? T(N_('armatür değişmiş, sembol ve cetvel gücü eski kalan devreler ({list}); PANO penceresinde "{button}" düğmesine basın'), { list: list(lum), button: T(LUM_BUTTON) }) : '',
  ].filter(Boolean).join('; ');
};

/**
 * Tesisat denetimi.
 * @param {{list: object[], source?: object}} project pano projesi
 * @param {{unitM?: number}} opt çizim birimi → m (verilirse cetvel boyları da çizimle karşılaştırılır)
 * @returns {{unassigned: {ids, count}, unknownPanels: object[], noRoute: object[], orphanRoutes: object[], offRoutes: {key, pano, devre, ids, off}[], unsynced: object[], labels: object[], staleRows: object[], drift: object[], powerGaps: {key, pano, devre, ids, bad: number, nested: number}[], badRows: object[], error: string|null, total: number}}
 */
export function auditInstallation(doc, project, { unitM = null } = {}) {
  const list = project?.list || [];
  const names = panelTopology(list).names; // pano adları: src/netgraph.js besleme ağacı
  const { circuits, unassigned } = collectCircuits(doc);
  const idx = routeIndex(doc, names), nested = nestedCircuits(doc), routes = unitM > 0 ? routeLengths(doc, list.map((p) => p.name)) : null;
  const count = (ids) => ids.reduce((s, id) => s + symbolCount(doc.items.get(id).e), 0);
  const out = { unassigned: { ids: unassigned, count: count(unassigned) }, unknownPanels: [], noRoute: [], orphanRoutes: [], offRoutes: [], unsynced: [], labels: [], staleRows: [], drift: [], powerGaps: [], badRows: [], uncheckedRows: [], error: null, total: 0, scope: null };

  // projede olmayan PANO adları (yük ve pano sembolleri)
  const unk = new Map();
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    if (e?.type !== 'INSERT') continue;
    const cat = symbolInfo(e.name)?.cat;
    if (!LOAD_CATS.has(cat) && cat !== 'pano') continue;
    const p = getAttr(e, 'PANO');
    if (!p || names.has(p)) continue;
    const u = unk.get(p) || { pano: p, ids: [], loads: 0, panels: 0, devre: new Set() };
    u.ids.push(id);
    if (cat === 'pano') u.panels++; else { u.loads += symbolCount(e); const d = getAttr(e, 'DEVRE'); if (d) u.devre.add(d); }
    unk.set(p, u);
  }
  out.unknownPanels = [...unk.values()].map((u) => ({ ...u, devre: [...u.devre].sort(natural) })).sort((a, b) => natural(a.pano, b.pano));

  // güzergâhı olmayan devreler / sembolü olmayan güzergâhlar
  for (const [key, c] of circuits) if (!idx.get(key)?.routes.length) out.noRoute.push({ key, pano: c.pano, devre: c.devre, ids: c.ids, n: count(c.ids) });
  out.noRoute.sort((a, b) => natural(a.pano, b.pano) || natural(a.devre, b.devre));
  for (const [key, r] of idx) if (!circuits.has(key) && !nested.has(key)) out.orphanRoutes.push({ key, ids: [...r.routes, ...r.labels], routes: r.routes.length, labels: r.labels.length });
  out.orphanRoutes.sort((a, b) => natural(a.key, b.key));

  // çizimde olup cetvele aktarılmamış / cetveli güncel olmayan devreler
  out.unsynced = unsyncedCircuits(doc, list, { unitM, circuits, idx, nested, routes });
  out.labels = labelDrift(doc, list);
  const off = offRoute(doc, circuits, list.map((p) => p.name));
  for (const [key, o] of off) { const c = circuits.get(key); out.offRoutes.push({ key, pano: c.pano, devre: c.devre, ids: o.ids.length ? o.ids : panelSymbolIds(doc, c.pano), off: o }); }
  out.offRoutes.sort((a, b) => natural(a.pano, b.pano) || natural(a.devre, b.devre));
  out.drift = scheduleDrift(doc, list, { unitM, snap: { circuits, nested, routes: routes || routeLengths(doc, list.map((p) => p.name)), off, lum: lumPowerOf(doc) }, unsynced: out.unsynced });

  // gücü boş / okunamayan ya da blok / dizi içinde kalan sembolü olan devreler: P yalnız alt sınırdır
  for (const key of new Set([...circuits.keys(), ...nested.keys()])) {
    const c = circuits.get(key), q = nested.get(key);
    if (!c?.badPower && !q) continue;
    const { pano, devre } = c || q, bad = c?.badPower ? c.ids.filter((id) => parsePowerW(getAttr(doc.items.get(id).e, 'GUC')) == null) : [];
    out.powerGaps.push({ key, pano, devre, ids: [...bad, ...(q?.ids || [])], bad: c?.badPower || 0, nested: q?.n || 0 });
  }
  out.powerGaps.sort((a, b) => natural(a.pano, b.pano) || natural(a.devre, b.devre));

  // cetvele çizimden aktarılmış ama çizimde sembolü kalmamış devreler
  out.staleRows = staleRowsOf(list, circuits, nested);

  // cetvelde uygunsuz devreler (computeProject: In ≥ Ib, In ≤ Iz′, %e, Σ%e, otomatik kesme)
  let res = null;
  try { res = computeProject(list, project?.source || null); } catch (err) { out.error = err.message; }
  if (res) {
    for (const pn of list) {
      const r = res.get(pn.name);
      for (const row of r?.rows || []) {
        const issues = rowIssues(pn, row);
        const st = rowStatus(pn, row, issues);
        if (st !== 'bad' && st !== 'unchecked') continue;
        const key = row.virtual ? null : circuitKey(pn.name, row.no);
        // eksik veri uygunsuzluk değildir ama "sorun yok" da denmez: ayrı listelenir
        const list = st === 'bad' ? issues.filter((i) => isBadIssue(i) || i.unk) : [...issues.filter((i) => i.unk), ...(row.loopMiss && row.loopMiss !== 'L' ? [{ kind: 'loop', unk: true, text: t('Otomatik kesme kontrol edilemedi: {list}', { list: loopMissText(row.loopMiss, t, row.altMiss) }) }] : [])];
        (st === 'bad' ? out.badRows : out.uncheckedRows).push({ pano: pn.name, no: String(row.no), desc: row.desc || '', virtual: !!row.virtual, issues: list, key, ids: row.virtual ? panelSymbolIds(doc, String(row.no).slice(1)) : circuitObjectIds(key, circuits, idx) });
      }
      // pano düzeyi (kesme kapasitesi, besleme kablosu …); satırlarda zaten söylenen otomatik kesme yinelenmez
      if (r?.rows?.length) for (const q of panelStatus(pn, r).level) if (q.code !== 'PNL.LOOPUNK') (q.bad ? out.badRows : out.uncheckedRows).push({ pano: pn.name, no: '', desc: '', virtual: false, issues: [{ kind: q.code, ...(q.bad ? {} : { unk: true }), text: q.text }], key: null, ids: panelSymbolIds(doc, pn.name) });
    }
  }
  // her bölümün denetlediği öğe sayısı: 0 ise o bölüm için "tümü uygun" denmez
  const keys = new Set([...circuits.keys(), ...nested.keys()]);
  out.scope = { loads: unassigned.length + keys.size, panos: keys.size + unassigned.length + out.unknownPanels.length, circuits: keys.size, routes: idx.size, synced: list.reduce((n, p) => n + (p.circuits || []).filter((r) => r._autoDesc != null).length, 0), rows: res ? [...res.values()].reduce((n, r) => n + (r?.rows || []).filter((x) => !x.spare).length, 0) : 0 };
  out.empty = !Object.values(out.scope).some((n) => n > 0) && !out.error;
  out.total = (unassigned.length ? 1 : 0) + out.unknownPanels.length + out.noRoute.length + out.orphanRoutes.length + out.offRoutes.length + out.unsynced.length + out.labels.length + out.staleRows.length + out.powerGaps.length + out.badRows.length + (out.error ? 1 : 0);
  return out;
}
