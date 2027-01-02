// Elektrik tesisat projesi: sembol öznitelikleri (PANO / DEVRE / GUC), devre (linye) atama, linye güzergâhı,
// çizimden pano cetveline aktarım.
//
// Veri modeli: tesisat sembolü = INSERT; blok tanımında ATTDEF PANO, DEVRE, GUC bulunur, eklemede ATTRIB olarak tutulur
// (DWG/DXF ile taşınır). DEVRE görünür (sembol yanında küçük devre numarası), PANO ve GUC görünmezdir.
// Linye güzergâhı: 'E-LINYE' katmanında LWPOLYLINE; ilişki _circuit alanında ('TP-1/3'), ayrıca güzergâh üzerinde etiket yazısı.
import { insXY, planAngle, ocsMatrix, ocsApply } from './ocs.js';
import { SYMBOLS, DYNAMIC_SYMBOLS } from './symbols.js';
import { polyLength as polyLen } from './gripedit.js';
import { withSection } from './cabletext.js';
import { blockEntities, insertCount, visState } from './count.js';
import { lowerFirst, fmtNum, t, tn, brokenDigits } from './i18n.js';
import { mul, translate, rotate, scale, apply, cellOffsets } from './geometry.js';
import { UNIT_METERS } from './units.js';
import { inFill } from './selectgeom.js';

export const ATTR_TAGS = ['PANO', 'DEVRE', 'GUC'];
export const LINYE_LAYER = 'E-LINYE';

/** Sembol adı → kategori ve etiket */
export function symbolInfo(name) {
  const s = SYMBOLS.find((x) => x.name === name);
  if (s) return { cat: s.cat, label: s.label };
  const d = DYNAMIC_SYMBOLS.find((x) => x.name === name);
  if (d) return { cat: d.cat, label: d.label.replace(' (dinamik)', '') };
  return null;
}
/** Yük taşıyan (güç verilebilen) kategoriler */
export const LOAD_CATS = new Set(['priz', 'aydinlatma']);
export const isLoadSymbol = (e) => e?.type === 'INSERT' && LOAD_CATS.has(symbolInfo(e.name)?.cat);

/** Varsayılan güçler (W) — proje kabulüdür, kullanıcı değiştirir. Boş: kullanıcı girmeli */
export const DEFAULT_POWER = { priz: 300 };

/** Sembol türü anahtarı (dinamik blokta durum dahil): güç tablosu ve açıklama için */
export function typeKey(e) {
  const d = DYNAMIC_SYMBOLS.find((x) => x.name === e.name);
  if (d) { const st = e._state || d.states[0][0]; return { key: `${e.name}|${st}`, label: `${d.label.replace(' (dinamik)', '')} — ${st}`, cat: d.cat }; }
  const i = symbolInfo(e.name);
  return { key: e.name, label: i?.label || e.name, cat: i?.cat || '' };
}

/** Blok tanımına PANO/DEVRE/GUC öznitelik tanımlarını ekler (yoksa) */
export function ensureAttdefs(doc, blockName) {
  const b = doc.blocks.get(blockName);
  if (!b) return null;
  const have = new Set((b.entities || []).filter((x) => x.type === 'ATTDEF').map((x) => x.tag));
  const mk = (tag, x, y, h, flags) => ({ type: 'ATTDEF', layer: '0', colorIndex: 0, tag, prompt: tag, text: '', startPoint: { x, y }, endPoint: { x, y }, textHeight: h, rotation: 0, xScale: 1, halign: 0, valign: 0, flags });
  const add = [['DEVRE', 0.45, 0.35, 0.28, 0], ['PANO', 0.45, -0.1, 0.2, 1], ['GUC', 0.45, -0.4, 0.2, 1]].filter(([tag]) => !have.has(tag)).map((x) => mk(...x));
  if (!add.length) return b;
  const next = { ...b, entities: [...(b.entities || []), ...add] }; // yeni tanım: yerinde eklenseydi geri alınamazdı (src/sidestate.js)
  doc.blocks.set(blockName, next);
  return next;
}

const attrText = (a) => (typeof a.text === 'object' ? a.text.text : a.text) ?? '';
export function getAttr(e, tag) { const a = (e.attribs || []).find((x) => x.tag === tag); return a ? attrText(a) : null; }

/** INSERT üzerinde özniteliği ayarlar; yoksa blok tanımındaki ATTDEF'ten (ekleme dönüşümüyle) oluşturur */
export function setAttr(doc, e, tag, value) {
  e.attribs = e.attribs || [];
  let a = e.attribs.find((x) => x.tag === tag);
  if (!a) {
    const b = doc.blocks.get(e.name);
    const def = b?.entities.find((x) => x.type === 'ATTDEF' && x.tag === tag);
    if (!def) return false;
    const bp = b.basePoint || { x: 0, y: 0 };
    const m = mul(translate(e.insertionPoint.x, e.insertionPoint.y), mul(rotate(e.rotation || 0), mul(scale(e.xScale ?? 1, e.yScale ?? 1), translate(-bp.x, -bp.y))));
    const dt = def.text && typeof def.text === 'object' ? def.text : def; // DXF / DWG'den okunan ATTDEF'in yazı alanları text nesnesindedir
    const [x, y] = ocsApply(ocsMatrix(e), apply(m, dt.startPoint.x, dt.startPoint.y)); // aynalı / eğik düzlemdeki blok: çizildiği yer
    let rot = planAngle(e, e.rotation || 0); if (ocsMatrix(e) && Math.cos(rot) < -1e-9) rot += Math.PI; // yazı okunur kalır
    // ters (180°) ya da yukarıdan aşağı okunacak yazı çevrilir; sağ üst köşesi eski başlangıcına bağlanır → aynı yerde durur, okunur
    const c = Math.cos(rot), s = Math.sin(rot), flip = c < -1e-9 || (c < 1e-9 && s < 0), h = dt.textHeight * Math.abs(e.yScale ?? 1), w = flip ? String(value).length * h * 0.8 : 0;
    const start = flip ? { x: x + w * c - h * s, y: y + w * s + h * c } : { x, y };
    a = { type: 'ATTRIB', layer: e.layer, colorIndex: 256, tag, text: '', startPoint: start, endPoint: { x, y }, textHeight: h, rotation: flip ? Math.atan2(-s, -c) : rot, xScale: 1, halign: flip ? 2 : 0, valign: flip ? 3 : 0, flags: def.flags || 0 };
    e.attribs.push(a);
  }
  if (typeof a.text === 'object') a.text.text = String(value); else a.text = String(value);
  return true;
}

/**
 * Eski sürümlerde dönük ya da aynalı sembole baş aşağı yazılmış görünür PANO / DEVRE / GUC yazısı → aynı yerde okunur kopyası; gerekmiyorsa null.
 * Yalnız programın yazdığı biçim (sola hizalı, taban çizgisinde) ele alınır; elle hizalanmış ya da eğik düzlemdeki yazıya dokunulmaz.
 * DXF / DWG'den okunan öznitelikte yazı alanları a.text nesnesindedir (attrText gibi iki biçim de tanınır).
 */
export function uprightAttr(a) {
  const o = a?.text && typeof a.text === 'object' ? a.text : a;
  if (!ATTR_TAGS.includes(a?.tag) || (a.flags & 1) || a.isVisible === false || o.halign || o.valign || o.generationFlag || o.xScale < 0 || ocsMatrix(a) || ocsMatrix(o) || typeof o.text !== 'string' || !o.text.trim()) return null;
  const rot = +o.rotation || 0, c = Math.cos(rot), s = Math.sin(rot), h = +o.textHeight, p = o.startPoint;
  if (!(c < -1e-9 || (c < 1e-9 && s < 0)) || !(h > 0) || !Number.isFinite(p?.x) || !Number.isFinite(p.y)) return null;
  const w = o.text.length * h * 0.8 * (o.xScale || 1), q = { ...p, x: p.x + w * c - h * s, y: p.y + w * s + h * c };
  const n = { ...o, startPoint: q, endPoint: { ...p }, rotation: Math.atan2(-s, -c), halign: 2, valign: 3 };
  return o === a ? n : { ...a, text: n };
}

/** Pano sembolüne pano adı: blokta tanımlı öbür öznitelikler de boş olarak eklenir (AUDIT "eksik öznitelik" bulmasın) */
export function tagPanel(doc, e, pano) {
  ensureAttdefs(doc, e.name);
  for (const tag of ['DEVRE', 'GUC']) if (getAttr(e, tag) == null) setAttr(doc, e, tag, '');
  return setAttr(doc, e, 'PANO', pano);
}

/** Yeni devre varsayılanları (proje kabulü; cetvelde değiştirilebilir): aydınlatma 1,5 mm², diğer 2,5 mm²; her ikisinde 30 mA A tipi KAK */
export function newCircuitDefaults(cats) {
  const isLight = cats.has('aydinlatma') && !cats.has('priz');
  // aydınlatma son devrelerinde de 30 mA KAK varsayılan (konutlarda HD 60364-4-41:2017 411.3.4); gerekmeyen projede kaldırılabilir
  return isLight ? { kind: 'aydinlatma', cos: 0.95, cable: 'NYM 3x1,5', S: 1.5, rcd: true, rcdIdn: 30, rcdType: 'A' } : { kind: 'priz', cos: 0.9, cable: 'NYM 3x2,5', S: 2.5, rcd: true, rcdIdn: 30, rcdType: 'A' };
}

/** Üç fazlı priz sembolü türleri (typeKey anahtarı) */
export const THREE_PHASE_KEYS = new Set(['VC_PRIZ_TRIFAZE', 'VC_DIN_PRIZ|Trifaze']);

/**
 * GUC özniteliği metni → W ya da null (okunamadı). "300", "1,5", "1200 W", "1,2 kW", "1.200" (binlik ayırıcı), "1.200,5".
 * Birimsiz değer W'tır; "1.200" gibi üçlü gruplar binlik sayılır (1,2 W anlamsızdır), kW yazılmışsa ondalık sayılır.
 */
export function parsePowerW(text) {
  const m = /^([\d.,\s]*\d)\s*(k?w)?$/i.exec(String(text ?? '').trim());
  if (!m || brokenDigits(m[1])) return null; // "1 2" 12 W değildir
  let s = m[1].replace(/\s/g, '');
  const kw = /^k/i.test(m[2] || '');
  const dot = s.lastIndexOf('.'), com = s.lastIndexOf(',');
  if (dot >= 0 && com >= 0) { const dec = dot > com ? '.' : ',', th = dec === '.' ? ',' : '.'; s = s.split(th).join('').replace(dec, '.'); }
  else if (!kw && /^[1-9]\d{0,2}([.,]\d{3})+$/.test(s)) s = s.replace(/[.,]/g, '');
  else s = s.replace(',', '.');
  const v = Number(s) * (kw ? 1000 : 1);
  return Number.isFinite(v) ? v : null;
}

/** W → GUC metni: en çok 2 ondalık ("12.125" gibi üç haneli ondalık binlik sayılıp 1000 kat okunurdu) */
export const powerText = (W) => String(+(+W).toFixed(2));
/** Yeni yerleştirilen sembollere hesapta girilen gücü (W) yazar; bilinmeyen güç yazılmaz */
export function writePower(doc, ents, W) { if (W > 0) for (const e of ents) { ensureAttdefs(doc, e.name); setAttr(doc, e, 'GUC', powerText(W)); } }

/** Eklemedeki her sembolün yeri: dizi eklemede (MINSERT) sütun × satır nokta, ilki ekleme noktası */
export function symbolPts(e) {
  const p = insXY(e);
  return e.columnCount > 1 || e.rowCount > 1 ? [...cellOffsets(e)].map(([x, y]) => [p[0] + x, p[1] + y]) : [p];
}
export const circuitKey = (pano, devre) => `${pano}/${devre}`;

/**
 * Blok ya da ilişkili dizi içinde kalmış atanmış yük sembolleri: 'PANO/DEVRE' → {key, pano, devre, n, W, bad: gücü boş / okunamayan adet, ids: üst eklemeler}.
 * Devrenin yükü bunlarla daha büyüktür; bloğun kaç kez eklendiği devre sayısını da değiştirebileceğinden güçleri toplanmaz,
 * devre "kontrol edilemedi" sayılır (EXPLODE sonrası toplanır); W ve bad yalnız değişikliği görmek içindir (powerGapTrace). Dış referanslar başka çizimdir, bakılmaz.
 */
export function nestedCircuits(doc) {
  const out = new Map(), memo = new Map(), none = new Map();
  const inside = (e, stack) => { // bir eklemenin içindekiler: anahtar → [adet, W, gücü okunamayan adet]
    const b = doc.blocks.get(e.name);
    if (!b || b._xref || stack.includes(e.name)) return none;
    const mk = `${e.name}\n${visState(b, e)?.name ?? ''}`;
    if (memo.has(mk)) return memo.get(mk);
    const m = new Map(), put = (k, v, n) => m.set(k, (m.get(k) || [0, 0, 0]).map((a, i) => a + v[i] * n));
    for (const x of blockEntities(b, e)) {
      if (x?.type !== 'INSERT') continue;
      const n = insertCount(x);
      if (isLoadSymbol(x)) { const p = getAttr(x, 'PANO'), d = getAttr(x, 'DEVRE'); if (p && d) { const W = parsePowerW(getAttr(x, 'GUC')); put(JSON.stringify([p, d]), [1, W ?? 0, W == null ? 1 : 0], n); } } else for (const [k, v] of inside(x, [...stack, e.name])) put(k, v, n);
    }
    memo.set(mk, m);
    return m;
  };
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    if (e?.type !== 'INSERT' || isLoadSymbol(e)) continue;
    for (const [k, v] of inside(e, [])) {
      const [pano, devre] = JSON.parse(k), key = circuitKey(pano, devre), r = out.get(key) || { key, pano, devre, n: 0, W: 0, bad: 0, ids: [] }, n = insertCount(e);
      r.n += v[0] * n; r.W += v[1] * n; r.bad += v[2] * n; r.ids.push(id); out.set(key, r);
    }
  }
  return out;
}

/** Çizimdeki atanmış yük sembolleri: 'PANO/DEVRE' → {pano, devre, ids, W, badPower: gücü boş / okunamayan adet, types: Map(label → adet), pts: ekleme noktaları, cells: ekleme başına her sembolün yeri} */
export function collectCircuits(doc) {
  const m = new Map();
  const unassigned = [];
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    if (!isLoadSymbol(e)) continue;
    const pano = getAttr(e, 'PANO'), devre = getAttr(e, 'DEVRE');
    if (!pano || !devre) { unassigned.push(id); continue; }
    const k = circuitKey(pano, devre);
    const c = m.get(k) || { pano, devre, ids: [], W: 0, types: new Map(), cats: new Set(), pts: [], cells: [], keys: new Set(), badPower: 0 };
    const n = Math.max(1, e.columnCount || 1) * Math.max(1, e.rowCount || 1);
    const guc = getAttr(e, 'GUC'), W = parsePowerW(guc); // boş güç de bilinmiyordur: 0 sayılsaydı devrenin gücü eksik çıkardı
    c.ids.push(id); c.W += (W ?? 0) * n; if (W == null) c.badPower += n;
    const t = typeKey(e); c.types.set(t.label, (c.types.get(t.label) || 0) + n); c.cats.add(t.cat); c.keys.add(t.key);
    const at = symbolPts(e); c.pts.push(at[0]); c.cells.push(at);
    m.set(k, c);
  }
  return { circuits: m, unassigned };
}

/** Linye güzergâhı: panodan başlayarak en yakın komşu sırası; dik açılı (önce yatay sonra düşey) ya da doğrudan */
export function routePoints(start, pts, ortho = true) {
  const rest = pts.map((p) => [...p]);
  const order = [start];
  let cur = start;
  while (rest.length) {
    let bi = 0, bd = Infinity;
    rest.forEach((p, i) => { const d = ortho ? Math.abs(p[0] - cur[0]) + Math.abs(p[1] - cur[1]) : Math.hypot(p[0] - cur[0], p[1] - cur[1]); if (d < bd) { bd = d; bi = i; } });
    cur = rest.splice(bi, 1)[0];
    order.push(cur);
  }
  if (!ortho) return order;
  const out = [order[0]];
  for (let i = 1; i < order.length; i++) {
    const a = out[out.length - 1], b = order[i];
    if (Math.abs(a[0] - b[0]) > 1e-9 && Math.abs(a[1] - b[1]) > 1e-9) out.push([b[0], a[1]]);
    out.push(b);
  }
  // ardışık aynı doğrultudaki ara noktaları sadeleştir
  const simp = [out[0]];
  for (let i = 1; i < out.length; i++) {
    const p = simp[simp.length - 1], q = out[i];
    if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-9) continue;
    if (simp.length >= 2 && i < out.length) {
      const o = simp[simp.length - 2];
      const cross = (p[0] - o[0]) * (q[1] - p[1]) - (p[1] - o[1]) * (q[0] - p[0]);
      const dot = (p[0] - o[0]) * (q[0] - p[0]) + (p[1] - o[1]) * (q[1] - p[1]);
      if (Math.abs(cross) < 1e-9 && dot > 0 && !pts.some((s) => Math.hypot(s[0] - p[0], s[1] - p[1]) < 1e-9)) simp.pop();
    }
    simp.push(q);
  }
  return simp;
}
export const polyLength = (pts) => { let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return L; };

/**
 * Etiket yazısındaki 'PANO/DEVRE' anahtarı ya da null. Etiketi yazan kod (autocircuit.js routeEntities) kablo adını iki
 * boşlukla ayırır; pano adında boşluk olabilir ("Zemin Kat/3  NYM 3x2,5").
 * names (panelNames) verilirse boşluklu ad yalnız gerçekten var olan panoda kabul edilir: katmandaki kablo yazısı
 * ("NYY 3x25/16") ya da not ("kesit 3/4") devre sayılıp güzergâhı asıl etiketinden almaz. Verilmezse yalnız yazım biçimine bakılır.
 */
export function labelKey(text, names = null) {
  const s = String(text ?? '').trim();
  if (names) {
    let best = null;
    for (const n of names) if (/\s/.test(n) && s.startsWith(`${n}/`) && n.length > (best?.length ?? 0) && /^\S/.test(s.slice(n.length + 1))) best = n;
    if (best) return circuitKey(best, /^\S+/.exec(s.slice(best.length + 1))[0]);
    const k = /^(\S+\/\S+)/.exec(s)?.[1] ?? null;
    return k && /^\d+x\d/i.test(k) && !names.has(k.slice(0, k.lastIndexOf('/'))) ? null : k; // "3x25/16" kablo kesitidir
  }
  const head = s.split(/\s{2,}/)[0];
  if (head !== s && /\/\S+$/.test(head) && !head.startsWith('/')) return head;
  return (/^(\S+\/\S+)/.exec(s) || /^(\S.*?\/\S+)$/.exec(s))?.[1] ?? null;
}
/** Var olan pano adları: çizimdeki sembollerin PANO özniteliği + extra (projedeki panolar) */
export function panelNames(doc, extra = []) {
  const out = new Set(Array.isArray(extra) || extra instanceof Set ? extra : []); // routeLengths(doc, 0.001) gibi eski çağrılar bozulmaz
  for (const id of doc.order) { const e = doc.items.get(id)?.e, p = e?.type === 'INSERT' ? getAttr(e, 'PANO') : null; if (p) out.add(p); }
  return out;
}
/**
 * Devre etiketleri: çok güzergâhlı taramada bir kez toplanır, circuitOfRoute'a verilir (yoksa her güzergâh bütün çizimi tarar).
 * panels: projedeki pano adları (çizimdekiler kendiliğinden katılır)
 */
export function routeLabels(doc, panels = []) {
  const out = [], names = panelNames(doc, panels);
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    if (e?.type !== 'TEXT' || e.layer !== LINYE_LAYER) continue;
    const key = labelKey(e.text, names), p = e.halign || e.valign ? e.endPoint : e.startPoint;
    if (!key || !p) continue;
    const [x, y] = ocsApply(ocsMatrix(e), [p.x, p.y]);
    out.push({ key, x, y, h: e.textHeight || 1 });
  }
  return out;
}

/** Güzergâh olabilecek çoklu çizgi: R12 DXF'ten ve eski çizimden açılanda tür POLYLINE2D'dir */
export const isRoutePoly = (e) => e?.type === 'LWPOLYLINE' || e?.type === 'POLYLINE2D';
/** Çizilen köşeler: spline uydurmalı çoklu çizginin çerçeve noktaları (köşe bayrağı 16) sayılmaz */
export const routeVerts = (e) => (e.vertices || []).filter((v) => !(v?.flag & 16));

/**
 * DWG/DXF'ten okunan çizimde _circuit bilgisi yoktur: E-LINYE katmanındaki polyline, üzerindeki
 * 'PANO/DEVRE' etiket yazısıyla (yazı yüksekliğinin 1,5 katı mesafe içinde) yeniden ilişkilendirilir.
 */
export function circuitOfRoute(doc, e, labels = null) {
  if (e._circuit) return e._circuit;
  if (e.layer !== LINYE_LAYER) return null;
  labels ||= routeLabels(doc);
  return labelledRoute(e, labels) || branchRoutes(doc, labels).get(e) || null;
}
const wcsVerts = (e) => { const M = ocsMatrix(e); return M ? routeVerts(e).map((q) => { const [x, y] = ocsApply(M, [q.x, q.y]); return { x, y }; }) : routeVerts(e); };
const segDist = (a, b, p) => { const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy, u = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0; return Math.hypot(a.x + dx * u - p.x, a.y + dy * u - p.y); };
const branchMemo = new WeakMap(); // etiket listesi (bir taramalık) → kollar
/**
 * Devre bilgisi olmayan çizimde etiket yalnız güzergâhın bir parçasındadır. Ucu yalnız bir devrenin etiketli güzergâhına (ya da onun koluna) değen
 * etiketsiz çoklu çizgi o devrenin koludur: sayılmazsa hat boyu sessizce kısalır. Güzergâhın başına (pano ucu) değen ayrı bir hattır.
 */
function branchRoutes(doc, labels) {
  if (branchMemo.has(labels)) return branchMemo.get(labels);
  const out = new Map(), own = [], rest = [], tol = new Map();
  branchMemo.set(labels, out);
  for (const p of labels) tol.set(p.key, Math.max(tol.get(p.key) || 0, p.h * 0.02));
  if (doc && labels.length) for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    if (!isRoutePoly(e) || e._circuit || e.layer !== LINYE_LAYER) continue;
    const v = wcsVerts(e), key = v.length > 1 ? labelledRoute(e, labels) : null;
    if (key) own.push({ v, key }); else if (v.length > 1) rest.push({ e, v });
  }
  for (let grew = own.length > 0; grew && rest.length;) {
    const add = [];
    for (const r of rest) {
      const keys = new Set();
      for (const o of own) for (const p of [r.v[0], r.v.at(-1)]) {
        const near = tol.get(o.key);
        if (!o.branch && Math.hypot(o.v[0].x - p.x, o.v[0].y - p.y) <= near) continue;
        if (o.v.some((b, i) => i && segDist(o.v[i - 1], b, p) <= near)) keys.add(o.key);
      }
      if (keys.size) { r.done = true; if (keys.size === 1) { const [key] = keys; out.set(r.e, key); add.push({ v: r.v, key, branch: true }); } }
    }
    own.push(...add); grew = add.length > 0;
    for (let i = rest.length - 1; i >= 0; i--) if (rest[i].done) rest.splice(i, 1);
  }
  return out;
}
function labelledRoute(e, labels) {
  const v = wcsVerts(e);
  let best = null, bd = Infinity, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const q of v) { if (q.x < x0) x0 = q.x; if (q.x > x1) x1 = q.x; if (q.y < y0) y0 = q.y; if (q.y > y1) y1 = q.y; }
  for (const p of labels) {
    // güzergâhın kutusu şimdiye dek bulunan en yakın etiketten uzaksa parçalara bakılmaz (sonuç aynı; pay: yuvarlama)
    if (Math.max(x0 - p.x, p.x - x1, y0 - p.y, p.y - y1) > bd * (1 + 1e-9) + 1e-6) continue;
    for (let i = 1; i < v.length; i++) {
      const d = segDist(v[i - 1], v[i], p);
      if (d < bd) { bd = d; best = p; }
    }
  }
  return best && bd <= best.h * 1.5 ? best.key : null;
}

/** Çizimdeki linye güzergâh uzunlukları (çizim birimi): 'PANO/DEVRE' → uzunluk */
export function routeLengths(doc, panels = []) {
  const m = new Map(), labels = routeLabels(doc, panels);
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    if (!isRoutePoly(e)) continue;
    const key = circuitOfRoute(doc, e, labels);
    if (!key) continue;
    m.set(key, (m.get(key) || 0) + polyLen(e.type === 'LWPOLYLINE' ? e : { ...e, vertices: routeVerts(e) })); // yay parçaları (bulge) gerçek uzunluğuyla
  }
  return m;
}

/** Blok ya da dış referans içindeki güzergâhlar: 'PANO/DEVRE' → eklemelerdeki uzunluklar (çizim birimi). Boyu ölçülmez; yalnız silinmiş sayılmasın diye aranır */
export function nestedRoutes(doc, panels = []) {
  const memo = new Map(), out = new Map(), put = (m, k, v) => m.set(k, (m.get(k) || new Set()).add(v));
  const inside = (name, stack) => {
    if (memo.has(name)) return memo.get(name);
    const m = new Map(), ents = stack.includes(name) ? [] : doc.blocks.get(name)?.entities || [];
    for (const [k, v] of routeLengths({ blocks: doc.blocks, order: ents.map((_, i) => i), items: new Map(ents.map((e, i) => [i, { e }])) }, panels)) put(m, k, v);
    for (const e of ents) if (e?.type === 'INSERT') for (const [k, s] of inside(e.name, [...stack, name])) for (const v of s) put(m, k, v * Math.abs(e.xScale || 1));
    memo.set(name, m);
    return m;
  };
  for (const id of doc.order) { const e = doc.items.get(id)?.e; if (e?.type === 'INSERT' && !isLoadSymbol(e)) for (const [k, s] of inside(e.name, [])) for (const v of s) put(out, k, v * Math.abs(e.xScale || 1)); }
  return out;
}

/**
 * Güzergâhın uğramadığı semboller (sembol ya da pano sonradan taşınmış, kopyalanmış): güzergâh boyu gerçek hattın boyu değildir.
 * Yalnız programın çizdiği biçimdeki güzergâha bakılır (_circuit alanlı ya da devrenin sembollerinin en az yarısı köşesinde); elle çizilmiş
 * ortak hat, sembole kadar gitmese de bildirilmez. Sınır: sembolün kendi büyüklüğü.
 * @returns {Map<string, {ids: string[], panel: boolean}>} 'PANO/DEVRE' → uğranmayan yük sembolleri; panel: güzergâh pano sembolüne varmıyor
 */
export function offRoute(doc, circuits = collectCircuits(doc).circuits, panels = []) {
  const out = new Map(), segs = new Map(), labels = routeLabels(doc, panels);
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e, key = isRoutePoly(e) ? circuitOfRoute(doc, e, labels) : null;
    if (!key || !circuits.has(key)) continue;
    const M = ocsMatrix(e), v = routeVerts(e).map((q) => [...ocsApply(M, [q.x, q.y]), q.bulge || 0]), r = segs.get(key) || { s: [], v: [], own: true };
    if ((e.flag & 1) && v.length > 2) v.push(v[0]);
    v.forEach((p, i) => { r.v.push(p); if (i) r.s.push([v[i - 1], p]); });
    r.own &&= !!e._circuit; segs.set(key, r);
  }
  if (!segs.size) return out;
  const size = (id, at = []) => { // dizi eklemede kutunun hücre yayılımı çıkarılır: sınır tek sembolün büyüklüğüdür
    const b = doc.items.get(id)?.bbox, span = (k) => { let a = Infinity, z = -Infinity; for (const p of at) { a = Math.min(a, p[k]); z = Math.max(z, p[k]); } return at.length ? z - a : 0; };
    const w = b ? Math.max(b[2] - b[0] - span(0), b[3] - b[1] - span(1)) : 0; return w > 0 && Number.isFinite(w) ? w : Math.abs(doc.items.get(id)?.e.xScale || 1);
  };
  const dist = (s, [x, y]) => Math.min(...s.map(([a, b]) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy, u = L ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L)) : 0;
    return Math.max(0, Math.hypot(a[0] + dx * u - x, a[1] + dy * u - y) - (Math.abs(a[2]) * Math.sqrt(L)) / 2); // yay parçası kirişinden en çok sehim kadar uzaktır
  }));
  const pans = new Map(); // pano adı → çizimdeki pano sembolleri
  for (const id of doc.order) { const e = doc.items.get(id)?.e, p = e?.type === 'INSERT' && symbolInfo(e.name)?.cat === 'pano' ? getAttr(e, 'PANO') : null; if (p) pans.set(p, [...(pans.get(p) || []), id]); }
  for (const [key, r] of segs) {
    const c = circuits.get(key), at = c.ids.map((id, i) => size(id, c.cells[i]));
    if (!r.s.length || (!r.own && c.cells.filter((l, i) => l.some((p) => r.v.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) <= at[i] * 1e-3))).length * 2 < c.ids.length)) continue;
    const ids = c.ids.filter((_, i) => c.cells[i].some((p) => dist(r.s, p) > at[i])), pn = pans.get(c.pano);
    const panel = r.own && !!pn && !pn.some((id) => dist(r.s, insXY(doc.items.get(id).e)) <= size(id));
    if (ids.length || panel) out.set(key, { ids, panel });
  }
  return out;
}
/** Devrenin içerik özeti (cetveldeki kendiliğinden yazılan açıklama): "18 LED panel armatür, 2 priz"; c: collectCircuits kaydı */
export const typeSummary = (c) => [...c.types].map(([k, n]) => `${n} ${lowerFirst(k)}`).join(', ');
/** Cetvelle karşılaştırılan çizim tarafı (pahalı bölüm: bütün çizim taranır); names: projedeki pano adları */
export const drawingSnap = (doc, names) => ({ circuits: collectCircuits(doc).circuits, nested: nestedCircuits(doc), routes: routeLengths(doc, names) });

/** Pano sembolünün yeri (PANO özniteliği eşleşen pano kategorisindeki ekleme) */
export function panelLocation(doc, name) {
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    if (e?.type === 'INSERT' && symbolInfo(e.name)?.cat === 'pano' && getAttr(e, 'PANO') === name) return insXY(e);
  }
  return null;
}

/** Gösterilen noktadaki pano sembolü: çizgisi ya da dolgusu, yoksa kapalı çerçevesinin boş içi (tali panonun yarısı boştur); dönüş: nesne no ya da null */
export function panelAt(ed, [x, y]) {
  const ok = (it) => it?.e.type === 'INSERT' && symbolInfo(it.e.name)?.cat === 'pano', hit = ed.hitTest(x, y, ed.tol(10), ok);
  if (hit != null) return hit;
  const far = (id) => { const [a, b] = insXY(ed.doc.items.get(id).e); return Math.hypot(a - x, b - y); };
  return [...ed.doc.query(x, y, x, y)].filter((id) => {
    const it = ed.doc.items.get(id);
    return ok(it) && ed.doc.isVisible(it) && !ed.doc.isLocked(it) && it.prims.some((p) => p.t === 'pl' && p.closed && inFill(x, y, [p.pts]));
  }).sort((a, b) => far(a) - far(b))[0] ?? null;
}

/** En az yüklü faz (yeni tek fazlı devre için) */
export function lightestPhase(pn) {
  const s = { L1: 0, L2: 0, L3: 0 };
  for (const c of pn.circuits) if (s[c.phase] != null) s[c.phase] += Math.max(+c.P || 0, 1e-6);
  return Object.keys(s).sort((a, b) => s[a] - s[b])[0];
}

/** Blok / dizi içindeki semboller bildirimi */
export const nestedText = (no, n) => t('{no}: {n} sembol blok ya da ilişkili dizi içinde, gücü P değerine katılmadı (EXPLODE ile parçalayıp yeniden güncelleyin)', { no, n });

/**
 * Gücü tam bilinmeyen devrede kullanıcının elle yazdığı P (cetvel penceresi _gucEksik'i -1 yapar; başka yoldan değişen P işaretten
 * farklıdır) aynı eksik sürdükçe geçerlidir: _gucIz eksiğin izidir; sembol, güç ya da sayı değişince P yeniden denetlenemez olur.
 * W: bilinen toplam (kW); P bundan küçükse onay sayılmaz (P yükseltilmeden ÖNCE çağrılır). Dönüş: P onaylı mı.
 */
function markPowerGap(row, W, iz) {
  const P = +row.P || 0, ok = row._gucIz === iz && P > 0 && P >= W && +(row._gucEksik ?? -1) !== P;
  if (ok) delete row._gucEksik; else row._gucEksik = Math.max(P, W);
  row._gucIz = iz;
  return ok;
}
/** Devredeki eksiğin izi (row._gucIz); c: collectCircuits kaydı (yoksa yük yalnız blok içindedir), q: nestedCircuits kaydı (blok içindeki güç değişince de onay düşer) */
export const powerGapTrace = (key, c, q) => JSON.stringify([...(c ? [key, c.badPower, q?.n || 0, c.W, [...c.keys].sort(), [...c.types.values()].reduce((s, n) => s + n, 0)] : [key, 0, q?.n || 0]), ...(q ? [{ W: +q.W.toFixed(3), bad: q.bad }] : [])]);
const clearPowerGap = (row) => { delete row._gucEksik; delete row._gucIz; };

/** Çizim birimi metreye çevrilemiyor (birimsiz çizim): güzergâh boyu bilinmez. mm varsayılsaydı metre çiziminde 60 m'lik hat 0,1 m olur, %e "uygun" çıkardı */
export const lengthUnknown = (doc) => !UNIT_METERS[doc?.units ?? 4];
export const lengthUnknownText = () => t('çizimin birimi belirtilmemiş, güzergâh boyları cetvele aktarılmadı: UNITS ile birimi seçip yeniden güncelleyin ya da L değerini elle girin');

/**
 * Çizimden pano cetveline aktarım.
 * - Sembolü olan her devre için P = ΣGUC, açıklama = içerik özeti (elle değiştirilmişse korunur), faz/kablo korunur
 * - Gücü boş / okunamayan ya da blok / dizi içinde kalan sembolü olan devrede P yalnız alt sınırdır: küçültülmez, satıra
 *   _gucEksik = P yazılır ve devre "kontrol edilemedi" sayılır (panel.js); P elle yazılınca ya da eksik giderilince kalkar
 * - Güzergâhı olan devrelerde L = güzergâh × m/birim × (1 + pay%) + düşey pay (m); birimsiz çizimde L'ye dokunulmaz, bildirilir
 * - Cetvelde olmayan devre numaraları yeni satır olarak eklenir (kategoriye göre varsayılan kesit)
 * panels: projedeki pano adları (güzergâh etiketinde boşluklu pano adı için).
 * autoPhase: yeni tek fazlı satır en az yüklü faza yazılır (kapalıysa L1).
 * snap: çizim tarafı (drawingSnap); çok pano birden güncellenirken bir kez okunur, verilmezse çizim taranır.
 * Satırda _ciz = {P, L, r}: çizimden gelen son değerler (r: paysız güzergâh, m). Cetveldeki P / L bundan farklıysa elle yazılmıştır.
 * _ciz.el = {P?, L?}: değer elle yazıldı (markHand); çizimdekiyle rastlantı sonucu aynı çıksa da öyle kalır, ancak çizimdeki değer alınınca kalkar.
 * hand: elle yazılmış değer — 'take' çizimdekiyle değişir; 'keep' korunur; 'same' çizimdeki karşılığı son aktarımdan beri değişmediyse
 * korunur (DEVRE / AUTODEVRE: başka devreye dokunan komut elle yazılanı silmez). Korunan değer changes'ta söylenir.
 * @returns {{changes: string[], added: string[], stale: string[], hand: {no, field: 'P'|'L', from: number, to: number}[]}} hand: çizimden gelmediği hâlde çizimdekinden farklı olan değerler
 */
/** Çizimde ölçülen güzergâh (m) → cetvelin L değeri: güzergâh payı % ve düşey pay m */
export const lineShare = (m, extraPct, vertical) => +(m * (1 + (+extraPct || 0) / 100) + (+vertical || 0)).toFixed(1);
export function syncPanel(pn, doc, unitM, { extraPct = 0, vertical = 0, autoPhase = false, panels = [], snap = drawingSnap(doc, [pn.name, ...panels]), hand: mode = 'take' } = {}) {
  const { circuits, routes, nested } = snap;
  const hand = [], changes = [], added = [], noUnit = lengthUnknown(doc);
  let skippedL = false;
  const num = (v) => fmtNum(v) || '—'; // arayüz dilinde ondalık ayırıcı
  const set = (row, field, to, now) => { // now: _ciz'e yazılacak çizim değerleri
    const { el, ...z } = row._ciz || {}, cur = +row[field], typed = cur > 0 && cur !== to && (z[field] !== cur || !!el?.[field]), unit = field === 'P' ? 'kW' : 'm';
    const own = typed || (cur > 0 && cur === to && (!!el?.[field] || (z[field] != null && z[field] !== cur && now[field] === to))); // önceki çizim değerinden farklıydı: elle yazılmıştı
    const mark = (on) => { const e = { ...el }; if (on) e[field] = true; else delete e[field]; row._ciz = { ...z, ...now, ...(Object.keys(e).length ? { el: e } : {}) }; };
    mark(own);
    if (typed) hand.push({ no: String(row.no), field, from: cur, to });
    if (typed && (mode === 'keep' || (mode === 'same' && z[field] != null && Object.entries(now).every(([k, v]) => k === 'L' || z[k] === v)))) changes.push(t('{no}: elle yazılmış {alan} korundu ({elle}; çizimde {cizim})', { no: row.no, alan: field, elle: `${num(cur)} ${unit}`, cizim: `${num(to)} ${unit}` }));
    else if (+row[field] !== to) { changes.push(`${row.no}: ${field} ${num(row[field])} → ${num(to)} ${unit}`); row[field] = to; mark(false); }
  };
  const syncL = (row, key) => {
    const r = routes.get(key);
    if (!r) return;
    if (noUnit) { skippedL = true; return; }
    const L = lineShare(r * unitM, extraPct, vertical);
    set(row, 'L', L, { L, r: +(r * unitM).toFixed(2) });
  };
  for (const c of circuits.values()) {
    if (c.pano !== pn.name) continue;
    let row = pn.circuits.find((x) => String(x.no) === String(c.devre));
    if (!row) {
      row = { no: String(c.devre), desc: '', phase: 'L1', P: 0, L: 0, curve: 'B', In: 0, ...newCircuitDefaults(c.cats) };
      if ([...c.keys].some((k) => THREE_PHASE_KEYS.has(k))) { row.phase = '3F'; row.cable = withSection(row.cable, { S: row.S, three: true }); }
      else if (autoPhase) row.phase = lightestPhase(pn);
      pn.circuits.push(row); added.push(row.no);
    }
    const summary = typeSummary(c);
    const P = +(c.W / 1000).toFixed(3);
    const key = circuitKey(pn.name, c.devre), inBlk = nested.get(key)?.n || 0, gap = c.badPower || inBlk;
    const known = gap ? markPowerGap(row, P, powerGapTrace(key, c, nested.get(key))) : false;
    if (!gap) clearPowerGap(row);
    const Pn = gap ? Math.max(+row.P || 0, P) : P; // eksikte bilinen toplam alt sınırdır
    set(row, 'P', Pn, { P });
    if (inBlk && !known) changes.push(nestedText(row.no, inBlk));
    if (c.badPower && !known) changes.push(t('{no}: {n} sembolün gücü boş ya da okunamadı; P = {P} kW eksik olabilir', { no: row.no, n: c.badPower, P: num(row.P) }));
    if (!row.desc || row.desc === row._autoDesc) { row.desc = summary; }
    row._autoDesc = summary;
    syncL(row, key);
  }
  // sembolü kalmamış (silinmiş, geri alınmış, başka devreye taşınmış) satırlar: silinmez, bildirilir
  for (const [k, q] of nested) {
    if (q.pano !== pn.name || circuits.has(k)) continue;
    const row = pn.circuits.find((x) => String(x.no) === String(q.devre));
    if (!row || !markPowerGap(row, 0, powerGapTrace(k, null, q))) changes.push(nestedText(q.devre, q.n));
    if (row) syncL(row, k); // sembollerin hepsi blok / dizi içinde olsa da güzergâh ölçülür
  }
  // eksiğin nedeni olan semboller silinmiş ya da başka devreye taşınmış
  for (const r of pn.circuits) { const k = circuitKey(pn.name, r.no); if (!circuits.has(k) && !nested.has(k)) clearPowerGap(r); }
  const stale = pn.circuits.filter((r) => r._autoDesc != null && !circuits.has(circuitKey(pn.name, r.no)) && !nested.has(circuitKey(pn.name, r.no))).map((r) => String(r.no));
  if (skippedL) changes.push(lengthUnknownText());
  if (stale.length) changes.push(t('Çizimde sembolü kalmayan devreler: {list}', { list: stale.join(', ') }));
  if (added.length) pn.circuits.sort((a, b) => String(a.no).localeCompare(String(b.no), 'tr', { numeric: true }));
  return { changes, added, stale, hand };
}

/** Cetvelde elle yazılan P / L: çizimden güncelleme bu değeri sormadan değiştirmez */
export function markHand(row, field) { if (field === 'P' || field === 'L') row._ciz = { ...row._ciz, el: { ...row._ciz?.el, [field]: true } }; }

/** Elle yazılmış değerlere ne olduğu (korundu ya da çizimdekiyle değişti): [{name, changes, hand}] → satırlar */
export const handLines = (list) => list.flatMap(({ name, changes, hand }) => changes.filter((c) => hand.some((x) => c.startsWith(`${x.no}: `))).map((c) => `${name}/${c}`));

/**
 * Cetveli çizimden güncellemeden önce: elle yazılmış P / L değişecekse sorar. run(hand) → sonuç; sorulacak değer yoksa hemen çalışır.
 * @param {(hand: string) => {name?: string, hand: object[]}[]} trial panoların kopyasında deneme
 */
export async function syncAsking(trial, confirm, run) {
  const num = (v) => fmtNum(v) || '—', by = trial.flatMap(({ name, hand }) => hand.map((x) => `${name ? `${name}/` : ''}${x.no}: ${x.field} ${num(x.from)} → ${num(x.to)} ${x.field === 'P' ? 'kW' : 'm'}`));
  if (!by.length) return run('take');
  const more = by.length - 12, list = by.slice(0, 12).join('; ') + (more > 0 ? `; ${tn('ve {n} değer daha', more)}` : '');
  const a = await confirm(t('Cetveli çizimden güncelle'), `${t('Cetveldeki şu değerler çizimden gelmiyor, çizimdekiyle değişecek: {list}.', { list })} ${t('Korunan değer çizimden farklı kaldıkça panonun genel sonucu "kontrol edilemedi" olur.')}`, t('Elle yazılanı koru'), t('Çizimdekini al'));
  return a ? run(a === 'alt' ? 'take' : 'keep') : undefined;
}
