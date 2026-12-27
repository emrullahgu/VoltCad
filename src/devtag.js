// Cihaz etiketi (DT, IEC 81346 ürün yönü "-F3") atama, otomatik numaralama, yeniden numaralama ve teklik denetimi —
// saf mantık, DOM yok. Arayüz: src/ext/refdes.js (DTATA, DTNUM, DTDENETIM) · Belge: docs/features/refdes.md
//
// Veri modeli: cihaz = sınıf harfi bulunan INSERT (sembol / blok). Öznitelikler (ATTRIB, DWG/DXF ile taşınır):
//   DT     ürün yönü, önekli ("-F3"); görünür
//   ISLEV  işlev yönleri ("=AYD" ya da "==P1=AYD"); boşsa sayfadan devralınır; görünmez
//   KONUM  konum yönleri ("+TP1" ya da "++B1+TP1"); boşsa sayfadan devralınır; görünmez
// Nesne alanları (.vcad'de nesneyle, DXF'te VOLTCAD XDATA'sında): _dtLock (numaralamada dokunulmaz), _dtClass (sınıf harfi).
// Tam tanımlayıcı = miras(sayfa yapısı, cihaz yapısı) + DT  → "=AYD+TP1-F3". Teklik bu tam tanımlayıcı üzerinden denetlenir.
import { insXY, ocsMatrix, ocsApply } from './ocs.js';
import { isFieldSymbol } from './plc/marks.js';
import { parseRefdes, formatRefdes, inherit, splitCode, natural, upCode, STRUCT_PREFIXES, letterStatus, compareRefdes } from './refdes.js';
import { DYNAMIC_SYMBOLS } from './symbols.js';
import { t } from './i18n.js';
import { SCHEM_SYMBOLS } from './symbols.js'; // d2y/devices
import { sheetMeta, sheetStructure, layoutRect, gridRect, gridCell, pageOfModelPoint, MODEL_SHEET } from './projstruct.js';

export const DT_TAG = 'DT';
export const FN_TAG = 'ISLEV';
export const LOC_TAG = 'KONUM';
export const DEVICE_TAGS = [DT_TAG, FN_TAG, LOC_TAG];

/**
 * VoltCAD sembollerinin varsayılan IEC 81346-2 sınıfı (iki harfli: ikinci harf yalnız "iki harf" düzeyinde kullanılır).
 * Proje kabulüdür; YAPI paletindeki blok eşlemesi bunu geçersiz kılar. Panolar konum (+) olduğundan cihaz sayılmaz.
 */
export const SYMBOL_CLASS = {
  VC_MCB: 'FC', VC_SIGORTA: 'FC', VC_KAK: 'F', VC_PARAFUDR: 'FA', VC_KONTAKTOR: 'QA',
  VC_MOTOR: 'MA', VC_TRAFO: 'TA', VC_AKIM_TRAFO: 'B', VC_KONDANSATOR: 'CA', VC_SAYAC: 'PG',
  VC_ANAHTAR: 'SF', VC_ANAHTAR_KOMUTATOR: 'SF', VC_ANAHTAR_VAVIEN: 'SF', VC_BUTON: 'SF',
  VC_ARMATUR_PANEL: 'EA', VC_ARMATUR_LINEER: 'EA', VC_SPOT: 'EA', VC_APLIK: 'EA', VC_ACIL_AYD: 'EA', VC_PROJEKTOR: 'EA',
  VC_PRIZ_TOPRAKLI: 'XD', VC_PRIZ_CIFT: 'XD', VC_PRIZ_ETANJ: 'XD', VC_PRIZ_TRIFAZE: 'XD', VC_BUAT: 'XD',
  VC_DATA: 'X', VC_TV: 'X', VC_TEL: 'X', VC_DUMAN: 'B', VC_ISI: 'B', VC_KAMERA: 'B',
  VC_TOPRAKLAMA: 'X', VC_TOPRAKLAMA_ELEKTROT: 'X',
};
// d2y/devices: IEC 60617 şema sembolleri. Ana işlevler (bobin, buton, lamba, motor) sınıf alır; yan işlevler (kontaklar,
// klemensler) ana işlevin DT'sini paylaştığından, kesinti noktası ve PE ise cihaz olmadığından burada cihaz sayılmaz
// (aksi hâlde aynı DT'li bobin ve kontaklar "çakışan tanım" olurdu). Nesnenin _fnKind alanı da aynı biçimde değerlendirilir.
export const SUBORDINATE_FN = new Set(['power', 'no', 'nc', 'co', 'terminal', 'interrupt', 'pe']);
for (const s of SCHEM_SYMBOLS) if (s.cls && !(s.name in SYMBOL_CLASS)) SYMBOL_CLASS[s.name] = s.cls;
const SUBORDINATE_BLOCKS = new Set(SCHEM_SYMBOLS.filter((s) => SUBORDINATE_FN.has(s.fn)).map((s) => s.name));
/** Ana işlevin DT'sini taşıyan yan işlevler (kontak, klemens; kesinti noktası ve PE hariç) — DTNUM'da cihazla birlikte taşınır */
const FOLLOW_FN = new Set(['power', 'no', 'nc', 'co', 'terminal']);
const FOLLOW_BLOCKS = new Set(SCHEM_SYMBOLS.filter((s) => FOLLOW_FN.has(s.fn)).map((s) => s.name));
const isFollower = (e) => e?.type === 'INSERT' && !e._dtClass && (e._fnKind ? FOLLOW_FN.has(e._fnKind) : FOLLOW_BLOCKS.has(effectiveBlockName(e)));

/** Numaralama biçim hazırları ({L} sınıf, {N} sayaç, {S} sayfa no, {C} sütun, {R} satır harfi; {N:2} iki haneli) */
export const FORMATS = {
  counter: { tpl: '{L}{N}', label: t('Sınıf + sayaç (F1, F2 …)') },
  pageCol: { tpl: '{S}{L}{C}', label: t('Sayfa + sınıf + sütun (3F4)') },
  letterPageCol: { tpl: '{L}{S}{C:2}', label: t('Sınıf + sayfa + iki haneli sütun (F304)') },
  letterPageCounter: { tpl: '{L}{S}{N:2}', label: t('Sınıf + sayfa + iki haneli sayaç (F301, F302 …)') },
};
export const DEFAULT_OPTIONS = { mode: 'new', tpl: FORMATS.counter.tpl, scope: 'structure', start: 1, step: 1, direction: 'col', fillGaps: true, codeLevel: 1, spaces: 'all' };

// ---------------------------------------------------------------- öznitelikler

const foldTag = (t) => String(t ?? '').toUpperCase();
const attrText = (a) => (typeof a?.text === 'object' ? a.text?.text : a?.text) ?? '';
/** INSERT özniteliği (etiket büyük/küçük harf duyarsız); yoksa null */
export function getTag(e, tag) {
  const T = foldTag(tag);
  const a = (e?.attribs || []).find((x) => x?.type !== 'ATTDEF' && foldTag(x?.tag) === T);
  return a ? String(attrText(a)) : null;
}
/** Blok tanımının yaklaşık yarı boyu (öznitelik konumu için; LINE/ARC/CIRCLE/LWPOLYLINE/TEXT taranır) */
export function blockHalfSize(block) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (p, r = 0) => { if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return; x0 = Math.min(x0, p.x - r); y0 = Math.min(y0, p.y - r); x1 = Math.max(x1, p.x + r); y1 = Math.max(y1, p.y + r); };
  for (const e of block?.entities || []) {
    if (e.type === 'LINE') { add(e.startPoint); add(e.endPoint); }
    else if (e.type === 'CIRCLE' || e.type === 'ARC') add(e.center, e.radius || 0);
    else if (e.type === 'LWPOLYLINE' || e.type === 'SOLID') for (const v of e.vertices || e.points || []) add(Array.isArray(v) ? { x: v[0], y: v[1] } : v);
    else if (e.type === 'TEXT' || e.type === 'MTEXT') add(e.startPoint || e.insertionPoint);
  }
  if (!Number.isFinite(x0)) return { w: 0.5, h: 0.5, cx: 0, cy: 0 };
  return { w: Math.max(0.05, (x1 - x0) / 2), h: Math.max(0.05, (y1 - y0) / 2), cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}
/**
 * INSERT'e öznitelik yazar (e yerinde değişir — çağıran klon üzerinde çalışmalı). Blok tanımında ATTDEF gerekmez.
 * Boş değer özniteliği kaldırır. Yeni DT sembolün sağ üstüne (ekleme dönüşümüyle) konur; ISLEV / KONUM görünmezdir.
 * @param {{block?, textHeight?}} opt
 */
export function setTag(e, tag, value, opt = {}) {
  const T = foldTag(tag);
  e.attribs = Array.isArray(e.attribs) ? e.attribs : [];
  const i = e.attribs.findIndex((x) => x?.type !== 'ATTDEF' && foldTag(x?.tag) === T);
  const v = value == null ? '' : String(value);
  if (!v) { if (i >= 0) e.attribs.splice(i, 1); return; }
  if (i >= 0) { const a = e.attribs[i]; if (typeof a.text === 'object' && a.text) a.text.text = v; else a.text = v; return; }
  const sx = e.xScale ?? 1, sy = e.yScale ?? 1, rot = e.rotation || 0;
  const hs = blockHalfSize(opt.block);
  const bp = opt.block?.basePoint || { x: 0, y: 0 };
  const idx = DEVICE_TAGS.indexOf(T);
  const th = +opt.textHeight > 0 ? +opt.textHeight : Math.max(0.05, 0.28 * Math.abs(sy) * Math.max(1, Math.min(hs.w, hs.h) / 0.4));
  // yerel konum: sağ üst köşe + satır (DT üstte, ISLEV / KONUM altında)
  const lx = hs.cx + hs.w + 0.1 - bp.x, ly = hs.cy + hs.h - bp.y - Math.max(0, idx) * 1.3 * (th / Math.max(1e-9, Math.abs(sy)));
  const c = Math.cos(rot), s = Math.sin(rot);
  const [x, y] = ocsApply(ocsMatrix(e), [e.insertionPoint.x + c * lx * sx - s * ly * sy, e.insertionPoint.y + s * lx * sx + c * ly * sy]);
  e.attribs.push({
    type: 'ATTRIB', layer: e.layer, colorIndex: 256, tag: T, text: v, startPoint: { x, y, z: 0 }, endPoint: { x, y, z: 0 },
    textHeight: th, rotation: 0, xScale: 1, halign: 0, valign: 0, flags: T === DT_TAG ? 0 : 1,
  });
}

// ---------------------------------------------------------------- sınıf

/** Dinamik blok örneğinin etkin durum bloğu (VC_DIN_KORUMA 'MCB' → VC_MCB); değilse kendi adı */
export function effectiveBlockName(e) {
  const d = DYNAMIC_SYMBOLS.find((x) => x.name === e?.name);
  if (!d) return e?.name;
  const st = d.states.find(([n]) => n === e._state) || d.states[0];
  return st[1];
}
/**
 * Cihazın sınıf harf kodu ya da null (cihaz değil). Öncelik: nesnenin _dtClass alanı → proje blok eşlemesi ('' = cihaz
 * değil) → VoltCAD sembol varsayılanı → (tanınmayan blokta) mevcut geçerli DT'nin harfleri. codeLevel 1: yalnız ana
 * sınıf harfi (DT'den okunan harfler olduğu gibi kalır). DT harfi sembol sınıfıyla uyuşmuyorsa DTDENETIM bildirir.
 */
export function deviceClass(e, data = null, codeLevel = 1) {
  if (e?.type !== 'INSERT') return null;
  if (e._fnKind ? SUBORDINATE_FN.has(e._fnKind) : SUBORDINATE_BLOCKS.has(effectiveBlockName(e))) return null; // d2y/devices
  const cut = (k) => (k ? (codeLevel >= 2 ? k : k[0]) : null);
  if (e._dtClass) return cut(upCode(e._dtClass).replace(/[^A-Z]/g, '')) || null;
  const map = data?.classMap || {};
  const bn = effectiveBlockName(e);
  for (const n of [e.name, bn]) if (n != null && Object.prototype.hasOwnProperty.call(map, n)) return map[n] ? cut(map[n]) : null;
  const def = SYMBOL_CLASS[bn] || SYMBOL_CLASS[e.name];
  if (def) return cut(def);
  const lv = productLevels(getTag(e, DT_TAG));
  if (lv) { const { letters } = splitCode(lv[lv.length - 1]); if (letters && letterStatus(letters[0]) !== 'unused') return letters; }
  return null;
}

// ---------------------------------------------------------------- cihaz toplama

/** Cihazın kendi yapısı (ISLEV + KONUM öznitelikleri) — ayrıştırılmış */
export function ownStructure(e) {
  const s = `${getTag(e, FN_TAG) || ''}${getTag(e, LOC_TAG) || ''}`.trim();
  if (!s) return { aspects: {}, terminal: null };
  const p = parseRefdes(s);
  const aspects = {};
  for (const k of STRUCT_PREFIXES) if (p.aspects[k]) aspects[k] = p.aspects[k];
  return { aspects, terminal: null };
}
/** DT özniteliği → ürün düzeyleri (önek eksikse eklenir): "-F3" / "F3" → ['F3'] ; geçersizse null */
export function productLevels(dt) {
  const s = String(dt ?? '').trim();
  if (!s) return null;
  const p = parseRefdes(s.startsWith('-') ? s : '-' + s);
  return p.ok && p.aspects['-']?.length && Object.keys(p.aspects).length === 1 && !p.terminal ? p.aspects['-'] : null;
}

/**
 * Projedeki cihazlar (model alanı + paftalar).
 * @param {object} doc  model belgesi (CadDocument)
 * @param {object} data proje yapı verisi (projstruct)
 * @param {{codeLevel?, spaces?: 'all'|'model'|string, ids?: Set<number>, subordinates?: boolean}} opt  spaces: pafta adı yalnız o
 *   paftayı tarar · subordinates: cihazlar yerine ana işlevin DT'sini taşıyan yan işlevler (kontak, klemens; letters '') —
 *   planNumbering'in followers seçeneği için
 * @returns {object[]} {doc, id, e, space, letters, dt, prod, locked, page: {name, index, no, meta}|null, cell, pt,
 *                      own, struct, structKey, full, valid}
 */
export function collectDevices(doc, data, opt = {}) {
  const { codeLevel = 1, spaces = 'all' } = opt;
  const out = [];
  const layouts = doc.layouts || [];
  const modelMeta = data?.sheets?.[MODEL_SHEET] || null;
  const pageOf = (L, i) => ({ name: L.name, index: i, meta: sheetMeta(data, L.name, i), no: sheetMeta(data, L.name, i).pageNo });
  const visit = (d, space, L, li) => {
    for (const id of d.order || []) {
      const e = d.items.get(id)?.e;
      if (!e || e.type !== 'INSERT' || isFieldSymbol(e)) continue;
      const letters = opt.subordinates ? (isFollower(e) ? '' : null) : deviceClass(e, data, codeLevel); // d2y/devices
      if (letters == null || (!opt.subordinates && !letters)) continue;
      const [ix, iy] = insXY(e);
      let page = null, pt = [ix, iy], rect = null;
      if (L) { page = pageOf(L, li); rect = gridRect(page.meta.grid, layoutRect(L)); }
      else {
        const hit = pageOfModelPoint(layouts, ix, iy);
        if (hit) { page = pageOf(hit.layout, hit.index); pt = hit.paper; rect = gridRect(page.meta.grid, layoutRect(hit.layout)); }
        else if (modelMeta) { page = { name: MODEL_SHEET, index: -1, meta: sheetMeta(data, MODEL_SHEET, 0), no: sheetMeta(data, MODEL_SHEET, 0).pageNo }; rect = page.meta.grid?.rect || null; }
      }
      const cell = page ? gridCell(page.meta.grid || { cols: 8, rows: 6 }, rect, pt[0], pt[1]) : null;
      const dt = getTag(e, DT_TAG);
      const prod = productLevels(dt);
      const own = ownStructure(e);
      const struct = inherit(page ? sheetStructure(page.meta) : null, own);
      const structKey = formatRefdes(struct, { order: data?.order });
      const full = prod ? formatRefdes({ aspects: { ...struct.aspects, '-': prod } }, { order: data?.order }) : null;
      out.push({ doc: d, id, e, space, letters, dt, prod, locked: !!e._dtLock, page, cell, pt, own, struct, structKey, full, valid: !dt || !!prod });
    }
  };
  if (spaces === 'all' || spaces === 'model') visit(doc, 'model', null, -1);
  layouts.forEach((L, i) => {
    if (spaces !== 'all' && spaces !== L.name) return;
    const pd = typeof doc.paperDoc === 'function' ? doc.paperDoc(L) : L._doc;
    if (pd) visit(pd, L.name, L, i);
  });
  if (!opt.subordinates) markDevices(out, codeLevel, data);
  return opt.ids ? out.filter((d) => opt.ids.has(d.id)) : out;
}

/** Aynı DT altında tek cihazın öğeleri olabilen ana işlevler: buton öğeleri + ışıklı buton lambası; iki bobinli (kilitlemeli) röle; RCBO (termik / manyetik + IΔ açtırma) */
const ELEMENT_GROUP = { VC_BUTON_NO: 'S', VC_BUTON_NC: 'S', VC_LAMBA: 'S', VC_BOBIN: 'K', VC_KORUMA_TETIK: 'F', VC_KAK_TETIK: 'F' };
const elementGroup = (e) => (e._dtClass ? null : ELEMENT_GROUP[effectiveBlockName(e)] || null);
const pinSet = (e) => new Set(String(getTag(e, 'BN') ?? '').split(/[-–/,;\s]+/).map((x) => x.trim().toUpperCase()).filter(Boolean));
/** KONTAKLAR'dan kutup sayısı ("4P" → 4, "3P+N" → 4); yazılmamışsa null */
const poleCount = (e) => { const m = /(\d+)\s*[PG](\s*\+\s*N(?![A-Z]))?/.exec(upCode(String(getTag(e, 'KONTAKLAR') ?? ''))); return m ? +m[1] + (m[2] ? 1 : 0) : null; };
/**
 * Birlikte çizilmiş mi: aynı sayfada bitişik (≤ 1,5 sembol boyu; ayrı iki cihaz 2 boy arayla çizilir). SEMAURET'in ayrı devreleri
 * (_sg) hiç birleşmez; aynı devrede olmak da yetmez: 4P kesici ile ayrı 4P KAK'a aynı DT verilirse çakışma gizli kalırdı.
 */
function drawnTogether(a, b) {
  if (a.doc !== b.doc) return false;
  const ka = a.e._sg, kb = b.e._sg;
  if (ka && kb && ka !== kb && String(ka).includes(':') && String(kb).includes(':')) return false;
  const pa = a.e.insertionPoint && insXY(a.e), pb = b.e.insertionPoint && insXY(b.e), size = Math.max(Math.abs(a.e.xScale ?? 1), Math.abs(b.e.xScale ?? 1));
  return !!pa && !!pb && Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) <= 1.5 * size;
}
/**
 * İki sembol aynı cihazın ayrı öğeleri mi: uçları (BN) ayrık. Uç adı yazılmamışsa etiket eşitliği yetmez — yanlışlıkla aynı DT
 * verilmiş iki cihaz birleşip çakışma bulgusundan ve malzeme listesinden düşerdi: farklı buton sembolleri (NO + NC) birleşir;
 * RCBO açtırıcıları ile buton + lamba yalnız bitişik çizilmişse ve kutup sayısı / katalog kaydı çelişmiyorsa birleşir.
 */
export const sameDevice = (a, b) => { const k = elementsFit(a, b); return k === 'near' ? drawnTogether(a, b) : k; };
/** Konuma bakmadan uyum: true / false; 'near' → ayrıca bitişik çizilmiş olmalı */
function elementsFit(a, b) {
  const g = elementGroup(a.e);
  if (!g || g !== elementGroup(b.e)) return false;
  const pa = pinSet(a.e), pb = pinSet(b.e);
  if (pa.size && pb.size) return ![...pa].some((p) => pb.has(p));
  const na = effectiveBlockName(a.e), nb = effectiveBlockName(b.e);
  if (g === 'K' || na === nb) return false;
  if (g === 'S' && na !== 'VC_LAMBA' && nb !== 'VC_LAMBA') return true;
  const ca = poleCount(a.e), cb = poleCount(b.e);
  if (ca != null && cb != null && ca !== cb) return false;
  if (a.e.catalogId && b.e.catalogId && a.e.catalogId !== b.e.catalogId) return false;
  return 'near';
}
/**
 * Toplanan cihazları tamamlar:
 *  - elementOf: aynı tam tanımlı, uçları ayrık öğeler (NO + NC buton, ışıklı buton, iki bobinli röle) tek cihazdır; ilk öğe
 *    cihazı temsil eder, ötekiler elementOf ile ona bağlanır (çakışma, numaralama ve malzeme sayımı cihaz başınadır).
 *  - güç anahtarlayan bobin (kontaktör) IEC 81346-2'de Q sınıfıdır: -Q… etiketli bobin sınıf uyuşmazlığı sayılmaz.
 */
function markDevices(devs, codeLevel, data) {
  const heads = new Map(); // tam tanım → (öğe bileşimi → Set<{seq, m: cihaz[]}>); uyum bileşim başına bir kez sınanır (aynı etiketli binlerce kopya)
  let seq = 0;
  const sig = (d) => `${effectiveBlockName(d.e)}|${[...pinSet(d.e)].sort().join(',')}|${poleCount(d.e) ?? ''}|${d.e.catalogId || ''}`; // elementsFit'in baktığı her şey
  const dist = (a, b) => (a.doc === b.doc ? 0 : 1e12) + Math.hypot(a.pt[0] - b.pt[0], a.pt[1] - b.pt[1]);
  for (const d of devs) {
    if (!d.prod) continue;
    if (effectiveBlockName(d.e) === 'VC_BOBIN' && !d.e._dtClass && !Object.prototype.hasOwnProperty.call(data?.classMap || {}, 'VC_BOBIN')
      && splitCode(d.prod[d.prod.length - 1]).letters?.startsWith('Q')) d.letters = codeLevel >= 2 ? 'QA' : 'Q';
    if (!elementGroup(d.e)) continue;
    if (!heads.has(d.full)) heads.set(d.full, new Map());
    const comps = heads.get(d.full);
    let fit = null, from = null, bd = Infinity;
    for (const [key, set] of comps) {
      const sample = set.values().next().value;
      if (!sample) { comps.delete(key); continue; }
      const fits = sample.m.map((x) => elementsFit(x, d));
      if (fits.includes(false)) continue;
      const near = fits.includes('near'); // bitişiklik örnekten değil her adayın kendisinden sınanır
      for (const g of set) { if (near && !g.m.every((x) => sameDevice(x, d))) continue; const v = dist(g.m[0], d); if (v < bd || (v === bd && g.seq < fit.seq)) { bd = v; fit = g; from = set; } }
    }
    if (fit) { from.delete(fit); d.elementOf = fit.m[0]; } else fit = { seq: seq++, m: [] };
    fit.m.push(d);
    const key = fit.m.map(sig).sort().join('+');
    if (!comps.has(key)) comps.set(key, new Set());
    comps.get(key).add(fit);
  }
}

/** Numaralama sırası: sayfa sırası → (sütun yönü: sütun, yukarıdan aşağı, soldan sağa | satır yönü: satır, soldan sağa) */
export function deviceOrder(direction = 'col') {
  const pg = (d) => (d.page ? (d.page.index < 0 ? 1e6 : d.page.index) : 2e6);
  return (a, b) => {
    const p = pg(a) - pg(b);
    if (p) return p;
    if (direction === 'row') {
      return (a.cell?.row ?? 0) - (b.cell?.row ?? 0) || b.pt[1] - a.pt[1] || a.pt[0] - b.pt[0] || natural(a.space, b.space) || a.id - b.id;
    }
    return (a.cell?.col ?? 0) - (b.cell?.col ?? 0) || a.pt[0] - b.pt[0] || b.pt[1] - a.pt[1] || natural(a.space, b.space) || a.id - b.id;
  };
}

// ---------------------------------------------------------------- denetim

/**
 * Teklik ve biçim denetimi.
 * @returns {{duplicates: {full, items}[], invalid: {dev, text}[], mismatch: {dev, expected, got}[], missing: object[], ok: number}}
 */
export function checkDevices(devs) {
  const byFull = new Map(), invalid = [], mismatch = [], missing = [];
  let ok = 0;
  for (const d of devs) {
    if (!d.dt) { missing.push(d); continue; }
    if (!d.prod) { invalid.push({ dev: d, text: t('"{dt}" geçerli bir ürün tanımlayıcısı değil', { dt: d.dt }) }); continue; }
    const last = d.prod[d.prod.length - 1];
    const { letters } = splitCode(last);
    const fits = (x) => letters.startsWith(x.letters) || x.letters.startsWith(letters);
    // çok öğeli cihazda (ışıklı buton) öğelerden birinin sınıfı uyması yeter
    const head = d.elementOf || d;
    if (letters && d.letters && !fits(d) && !devs.some((x) => (x === head || x.elementOf === head) && x !== d && fits(x))) mismatch.push({ dev: d, expected: d.letters, got: letters });
    else if (letters && letterStatus(letters[0]) === 'unused') invalid.push({ dev: d, text: t('"{dt}": {letter} harfi kullanılmaz', { dt: d.dt, letter: letters[0] }) });
    if (d.elementOf) continue; // aynı cihazın öteki öğesi (ör. aynı butonun NC kontağı)
    if (!byFull.has(d.full)) byFull.set(d.full, []);
    byFull.get(d.full).push(d);
  }
  const duplicates = [];
  for (const [full, items] of byFull) { if (items.length > 1) duplicates.push({ full, items }); else ok++; }
  duplicates.sort((a, b) => compareRefdes(a.full, b.full));
  return { duplicates, invalid, mismatch, missing, ok };
}

// ---------------------------------------------------------------- numaralama

/** Şablon belirteçleri: {L} {N} {N:k} {S} {C} {C:k} {R} */
export function expandTemplate(tpl, v) {
  const pad = (x, k) => (k && x !== '\u0000' ? String(x).padStart(+k, '0') : String(x));
  return String(tpl).replace(/\{([LNSCR])(?::(\d))?\}/g, (_, t, k) => {
    if (t === 'L') return v.L ?? '';
    if (t === 'N') return pad(v.N ?? '', k);
    if (t === 'S') return v.S ?? '';
    if (t === 'C') return v.C == null ? '' : pad(v.C, k);
    if (t === 'R') return v.R ?? '';
    return '';
  });
}
const hasTok = (tpl, t) => new RegExp(`\\{${t}(?::\\d)?\\}`).test(tpl);
/** Sayfa no yalnız harf/rakam olarak (DT içine girer) */
const pageToken = (no) => upCode(String(no ?? '')).replace(/[^A-Z0-9]/g, '');

/**
 * Numaralama planı (değişiklik uygulanmaz).
 * @param {object[]} devs  collectDevices çıktısı (TÜM cihazlar; dokunulmayanlar dolu numaraları belirler)
 * @param {object} opt  DEFAULT_OPTIONS alanları + only?: Set<id> | (dev) => boolean (yalnız bunlar numaralanır; kimlikler
 *   belgeye özgü olduğundan çok belgeli projede işlev biçimi kullanılmalı)
 *   mode: 'new' DT'si olmayanlar · 'all' kilitsiz tümü · 'dupes' çakışan / geçersiz olanlar (ilk örnek korunur)
 *   scope: 'project' tek sayaç · 'structure' yapı (=, + …) başına · 'page' sayfa başına
 *   fillGaps: true → sayaç baştan başlar, dolu numaralar atlanır; false → grubun en büyük numarasından sonra devam
 *   followers: collectDevices(..., {subordinates: true}) çıktısı — yeniden numaralanan cihazın eski tam tanımını taşıyan yan
 *   işlevler (kontaklar, klemensler) yeni DT'yi alır (atamada follow: true). Aynı eski tanımı birden çok cihaz taşıyorsa
 *   (kopyalanmış devre) yan işlev en yakın cihaza gider: aynı belge ve sayfa, sonra sayfa farkı, sonra uzaklık. Kopyası
 *   olmayan (aynı uçlu ikincisi bulunmayan) kontak özgün cihazda kalır.
 * @returns {{assign: {dev, old, dt}[], skipped: {dev, why}[]}}
 */
export function planNumbering(devs, opt = {}) {
  const o = { ...DEFAULT_OPTIONS, ...opt };
  const tpl = String(o.tpl || FORMATS.counter.tpl);
  const start = Number.isFinite(+o.start) ? Math.max(0, Math.round(+o.start)) : 1;
  const step = Number.isFinite(+o.step) && +o.step >= 1 ? Math.round(+o.step) : 1;
  const sorted = devs.filter((d) => !d.elementOf).sort(deviceOrder(o.direction)); // cihazın öteki öğeleri ana öğeyi izler
  // hangi cihazlar numaralanacak
  const dupSet = new Set();
  if (o.mode === 'dupes') {
    const seen = new Map();
    for (const d of sorted) {
      if (d.dt && !d.prod) { dupSet.add(d); continue; }
      if (!d.full) continue;
      if (seen.has(d.full)) dupSet.add(d); else seen.set(d.full, d);
    }
  }
  const skipped = [];
  const inOnly = (d) => (typeof o.only === 'function' ? o.only(d) : o.only.has(d.id));
  const chosen = o.only ? new Set(devs.filter(inOnly).map((d) => d.elementOf || d)) : null; // öğelerden biri seçiliyse cihaz seçilidir
  const target = (d) => {
    if (chosen && !chosen.has(d)) return false;
    if (d.locked) { if (o.mode === 'all' || dupSet.has(d)) skipped.push({ dev: d, why: 'kilitli' }); return false; }
    if (o.mode === 'all') return true;
    if (o.mode === 'dupes') return dupSet.has(d);
    return !d.dt || !d.prod;
  };
  const todo = sorted.filter(target);
  const todoSet = new Set(todo);
  // dolu tam tanımlayıcılar (numaralanmayacak cihazlar). d.full projenin yön sırasıyla (data.order) yazılır; adaylar
  // varsayılan sırayla karşılaştırıldığından anahtar burada sıradan bağımsız (varsayılan sıra) yeniden kurulur
  const canon = (struct, prod) => formatRefdes({ aspects: { ...struct.aspects, '-': prod } });
  const taken = new Set();
  for (const d of devs) if (!todoSet.has(d.elementOf || d) && d.prod) taken.add(canon(d.struct, d.prod));
  const useN = hasTok(tpl, 'N');
  const groupKey = (d) => {
    const parts = [d.letters];
    if (o.scope === 'structure') parts.push(d.structKey);
    else if (o.scope === 'page') parts.push(d.page ? `${d.page.index}` : '-');
    if (hasTok(tpl, 'S') && o.scope !== 'page') parts.push(d.page ? `${d.page.index}` : '-');
    return parts.join('|');
  };
  const vars = (d) => ({ L: d.letters, S: d.page ? pageToken(d.page.no) : '', C: d.cell ? d.cell.col : null, R: d.cell ? d.cell.rowLabel : '' });
  // fillGaps=false: grubun mevcut en büyük sayacı (şablonla geri çözülebilen numaralar)
  const counters = new Map();
  if (useN && !o.fillGaps) {
    for (const d of devs) {
      if (todoSet.has(d) || !d.prod) continue;
      const v = vars(d);
      const re = new RegExp('^' + expandTemplate(tpl, { ...v, N: '\u0000' }).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace('\u0000', '(\\d+)') + '$');
      const m = re.exec(d.prod[d.prod.length - 1]);
      if (m) { const k = groupKey(d); counters.set(k, Math.max(counters.get(k) ?? -Infinity, +m[1] + step)); }
    }
  }
  const assign = [];
  const nextSuffix = new Map(); // {N}'siz şablon: taban başına sıradaki ek (.1, .2 …) — her cihazda baştan aramamak için
  for (const d of todo) {
    const v = vars(d);
    const parent = d.prod && d.prod.length > 1 ? d.prod.slice(0, -1) : [];
    const prodOf = (cand) => [...parent, ...cand.split('.')]; // nokta düzey ayırıcıdır ("3F4.1" → 3F4 altında 1)
    const fullOf = (prod) => canon(d.struct, prod);
    let dt = null;
    if (useN) {
      const k = groupKey(d);
      let n = counters.get(k) ?? start;
      for (let guard = 0; guard < 100000; guard++, n += step) {
        const cand = expandTemplate(tpl, { ...v, N: n });
        if (!taken.has(fullOf(prodOf(cand)))) { dt = cand; break; }
      }
      counters.set(k, n + step);
    } else {
      const base = expandTemplate(tpl, v);
      const bk = fullOf(prodOf(base));
      const i0 = nextSuffix.get(bk) ?? 0;
      for (let i = i0; i < i0 + 100000; i++) {
        const cand = i ? `${base}.${i}` : base;
        if (!taken.has(fullOf(prodOf(cand)))) { dt = cand; nextSuffix.set(bk, i + 1); break; }
      }
    }
    const prod = dt ? prodOf(dt) : null;
    if (!prod || !productLevels('-' + prod.join('.'))) { skipped.push({ dev: d, why: dt ? t('"{dt}" geçerli bir tanımlayıcı değil (şablonu denetleyin)', { dt }) : t('boş numara bulunamadı') }); continue; }
    taken.add(fullOf(prod));
    const text = '-' + prod.join('.');
    if (text !== d.dt) assign.push({ dev: d, old: d.dt, dt: text });
  }
  const elements = devs.filter((d) => d.elementOf);
  if ((o.followers?.length || elements.length) && assign.length) assign.push(...planFollowers(devs, assign, [...elements, ...(o.followers || [])], skipped, canon));
  return { assign, skipped };
}

/** d2y/devices: yeniden numaralanan cihazların yan işlevlerinin atamaları (planNumbering followers) */
function planFollowers(devs, assign, followers, skipped, canon) {
  const newDt = new Map(assign.map((a) => [a.dev, a.dt]));
  const byOld = new Map(); // eski kanonik tam tanım → bu tanımı taşıyan tüm cihazlar (yeniden numaralanan + korunan)
  for (const d of devs) {
    if (!d.prod || d.elementOf) continue;
    const k = canon(d.struct, d.prod);
    if (!byOld.has(k)) byOld.set(k, []);
    byOld.get(k).push(d);
  }
  const pg = (x) => (x.page ? x.page.index : -2);
  const dist = (a, b) => (a.doc === b.doc ? 0 : 1e12) + Math.abs(pg(a) - pg(b)) * 1e9 + Math.hypot(a.pt[0] - b.pt[0], a.pt[1] - b.pt[1]);
  const nearest = (f, cands) => cands.reduce((a, b) => (dist(f, b) < dist(f, a) ? b : a));
  // aynı uçlu (BN) yan işlevler: kopyası olmayan kontak özgün cihazındır (en eski kimlik; kopya sonra eklenir) — kopyalanan bobine
  // daha yakın diye başka röleye geçmez. Kopyaları varsa en yakın cihaza; ikisi aynı cihaza düşüyorsa ekleniş sırasıyla eşlenir
  const owner = new Map(), groups = new Map(), old = (a, b) => a.id - b.id;
  for (const f of followers) {
    if (!f.prod || f.elementOf || !pinSet(f.e).size) continue;
    const k = `${canon(f.struct, f.prod)}|${effectiveBlockName(f.e)}|${[...pinSet(f.e)].sort().join(',')}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(f);
  }
  for (const list of groups.values()) {
    const cands = byOld.get(canon(list[0].struct, list[0].prod));
    if (!cands || cands.length < 2 || list.length > cands.length) continue;
    const near = list.map((f) => nearest(f, cands));
    if (list.length > 1 ? new Set(near).size === list.length : near[0].id < list[0].id) continue; // tek kontak, yanındaki cihazdan sonra çizildiyse onundur
    const byAge = [...cands].sort(old);
    [...list].sort(old).forEach((f, i) => owner.set(f, byAge[i]));
  }
  const out = [];
  for (const f of followers) {
    if (!f.prod) continue;
    const cands = byOld.get(canon(f.struct, f.prod));
    if (!cands || !cands.some((d) => newDt.has(d))) continue;
    const best = f.elementOf || owner.get(f) || nearest(f, cands);
    const dt = newDt.get(best);
    if (!dt || dt === f.dt) continue;
    if (f.locked) { skipped.push({ dev: f, why: t('kilitli yan işlev') }); continue; }
    out.push({ dev: f, old: f.dt, dt, follow: true });
  }
  return out;
}

/**
 * Plan → belge değişiklikleri (belge başına [{id, before, after}]); öznitelik yoksa oluşturulur.
 * @param {{dev, dt}[]} assign
 * @param {(e) => object|null} blockOf  INSERT'in blok tanımı (öznitelik konumu için)
 * @returns {Map<doc, change[]>}
 */
export function assignmentChanges(assign, blockOf = () => null, textHeight = null) {
  const per = new Map();
  for (const a of assign) {
    const it = a.dev.doc.items.get(a.dev.id);
    if (!it) continue;
    const before = structuredClone(it.e), after = structuredClone(it.e);
    setTag(after, DT_TAG, a.dt, { block: blockOf(it.e), textHeight });
    if (!per.has(a.dev.doc)) per.set(a.dev.doc, []);
    per.get(a.dev.doc).push({ id: a.dev.id, before, after });
  }
  return per;
}

/**
 * Tek cihaza elle etiket: DT, işlev ve konum alanları ile kilit / sınıf (e yerinde değişir — klon üzerinde çağırın).
 * @param {{dt?, fn?, loc?, lock?, cls?}} v  fn: "=AYD" / "==P1=AYD"; loc: "+TP1"; boş: sayfadan devral
 * @returns {{ok, errors: string[]}}
 */
export function applyDeviceTag(e, v, opt = {}) {
  const errors = [];
  if (v.dt != null && String(v.dt).trim()) {
    const lv = productLevels(v.dt);
    if (!lv) errors.push(t('DT "{dt}" geçersiz (ör. -F3)', { dt: v.dt }));
  }
  const chk = (val, allowed, name) => {
    const s = String(val ?? '').trim();
    if (!s) return '';
    const p = parseRefdes(s);
    if (!p.ok) { errors.push(`${name}: ${p.errors.map((x) => x.text).join('; ')}`); return null; }
    if (Object.keys(p.aspects).some((k) => !allowed.includes(k)) || p.terminal) { errors.push(t('{name} yalnız {prefixes} önekleri içerebilir', { name, prefixes: allowed.join(' / ') })); return null; }
    return formatRefdes(p);
  };
  const fn = chk(v.fn, ['==', '='], t('İşlev')), loc = chk(v.loc, ['++', '+'], t('Konum'));
  if (errors.length) return { ok: false, errors };
  if (v.dt !== undefined) setTag(e, DT_TAG, String(v.dt ?? '').trim() ? '-' + productLevels(v.dt).join('.') : '', opt);
  if (v.fn !== undefined) setTag(e, FN_TAG, fn, opt);
  if (v.loc !== undefined) setTag(e, LOC_TAG, loc, opt);
  if (v.lock !== undefined) { if (v.lock) e._dtLock = true; else delete e._dtLock; }
  if (v.cls !== undefined) { const c = upCode(String(v.cls ?? '')).replace(/[^A-Z]/g, '').slice(0, 3); if (c) e._dtClass = c; else delete e._dtClass; }
  return { ok: true, errors: [] };
}

/**
 * Elle etiket değişiminde (DTATA) cihazın öteki işlevleri: aynı eski tam tanımlı kontaklar, klemensler ve öteki öğeler yeni
 * DT'yi alır (kontaklar bobinden kopmaz). Aynı eski tanımı başka bir cihaz da taşıyorsa yan işlev en yakın cihaza aittir.
 * @returns {{dev, old, dt}[]}  assignmentChanges girdisi (dev'in kendisi hariç)
 */
export function followerAssign(devs, followers, dev, dt) {
  if (!dev?.prod || dev.elementOf || !dt || dt === dev.dt) return [];
  const canon = (struct, prod) => formatRefdes({ aspects: { ...struct.aspects, '-': prod } });
  return planFollowers(devs, [{ dev, old: dev.dt, dt }], [...devs.filter((d) => d.elementOf), ...followers], [], canon);
}

/** Cihaz özniteliklerinde yön kodu yeniden adlandırma değişiklikleri (YAPI'da düğüm adı değişince) */
export function renameChanges(devs, p, rename) {
  const per = new Map();
  const tag = p === '=' || p === '==' ? FN_TAG : LOC_TAG;
  for (const d of devs) {
    const cur = getTag(d.e, tag);
    if (!cur) continue;
    const nv = rename(cur);
    if (nv == null || nv === cur) continue;
    const before = structuredClone(d.e), after = structuredClone(d.e);
    setTag(after, tag, nv);
    if (!per.has(d.doc)) per.set(d.doc, []);
    per.get(d.doc).push({ id: d.id, before, after });
  }
  return per;
}
