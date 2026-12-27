// Cihaz / işlev modeli (IEC 81346 cihazı = bir DT; ana işlev + yan işlevler) — saf mantık, DOM yok.
// Arayüz: src/ext/devices.js · Çapraz referans: src/crossref.js · Belge: docs/features/devices.md
//
// Model (SIMARIS/EPLAN araştırması §3.1 E3, §4.1):
//   İşlev (function) = şemadaki bir INSERT: bobin, kontak, buton, lamba, motor, klemens, kesinti noktası …
//     Türü: nesnenin _fnKind alanı → proje blok eşlemesi (fnMap) → VoltCAD şema sembolünün `fn` alanı (src/symbols.js).
//     Öznitelikler (ATTRIB; DWG/DXF ile taşınır): DT (src/devtag.js, cihaz etiketi), BN (bağlantı noktası adları, "13-14"),
//     KONTAKLAR (ana işlevde kontak kapasitesi, "3P+2NO+2NC"), KESINTI (kesinti noktası adı), CREF (çapraz başvuru metni).
//   Cihaz (device) = aynı tam tanımı (yapı + DT, ör. "=AYD+TP1-K1") taşıyan işlevlerin kümesi. Ana işlev (bobin, buton,
//     lamba, motor) cihazı temsil eder; yan işlevler (kontaklar, klemensler) ona bağlanır. Parça bilgisi ana işlevdedir.
//   Kesinti noktaları ve PE sembolü cihaz değildir (kesinti noktaları adlarıyla eşleşir: src/crossref.js).
// Uç işaretleri (varsayılan) IEC 60947-1 Ek L'deki alışkanlığa göredir: bobin A1-A2, ana kontaklar 1-2 / 3-4 / 5-6,
// yardımcı kontaklarda ilk hane sıra no, ikinci hane işlev (açan 1-2, kapayan 3-4, değişken 1-2-4). Madde/ek no baskıya
// göre doğrulanmalıdır; numaralar proje kabulüdür ve BN özniteliğiyle elle değiştirilebilir.
import { insXY, ocsMatrix, planMul } from './ocs.js';
import { SCHEM_SYMBOLS, SCHEM_AUX_SYMBOLS } from './symbols.js';
import { t, tOut } from './i18n.js';
import { isCardPin } from './plc/marks.js';
import { getTag, productLevels, ownStructure, effectiveBlockName, DT_TAG, FN_TAG, LOC_TAG } from './devtag.js';
import { inherit, formatRefdes, natural, upCode } from './refdes.js';
import { sheetMeta, sheetStructure, layoutRect, gridRect, gridCell, pageOfModelPoint, MODEL_SHEET, DEFAULT_GRID } from './projstruct.js';

export const BN_TAG = 'BN';
export const CAP_TAG = 'KONTAKLAR';
export const CREF_TAG = 'CREF';
export const INT_TAG = 'KESINTI';
export const STAR_TAG = 'YILDIZ';

/**
 * İşlev türleri. main: cihazın ana işlevi olabilir · contact: kontak sınıfı (kapasite ve kontak görüntüsü) ·
 * pins: varsayılan uç adları · needsMain: ana işlev (bobin / buton) olmadan anlamsız (çapraz başvuru gerekir).
 */
export const FN_KINDS = {
  coil: { label: t('Bobin'), short: t('Bobin'), main: true, pins: ['A1', 'A2'] },
  power: { label: t('Ana (güç) kontağı'), short: t('Ana'), contact: 'power', pins: ['1', '2'], needsMain: true },
  no: { label: t('Kapayan kontak (NO)'), short: 'NO', contact: 'no', pins: ['3', '4'], needsMain: true },
  nc: { label: t('Açan kontak (NC)'), short: 'NC', contact: 'nc', pins: ['1', '2'], needsMain: true },
  co: { label: t('Değişken kontak'), short: 'CO', contact: 'co', pins: ['1', '2', '4'], needsMain: true },
  pbno: { label: t('Buton (kapayan)'), short: t('Buton NO'), main: true, contact: 'no', pins: ['3', '4'] },
  pbnc: { label: t('Buton (açan)'), short: t('Buton NC'), main: true, contact: 'nc', pins: ['1', '2'] },
  lamp: { label: t('Sinyal lambası'), short: t('Lamba'), main: true, pins: ['X1', 'X2'] },
  motor: { label: t('Motor'), short: t('Motor'), main: true, pins: ['U1', 'V1', 'W1'] },
  terminal: { label: t('Klemens'), short: t('Klemens'), terminal: true, pins: [] },
  interrupt: { label: t('Kesinti noktası'), short: t('Kesinti'), nodevice: true, pins: ['1'] },
  pe: { label: t('Koruma iletkeni (PE)'), short: 'PE', nodevice: true, pins: ['PE'] },
  // d3b/schemgen: kesici / motor koruma şalterinin açtırma elemanı (kutupları power kontağıdır) ve frekans dönüştürücü (yük: aktarmaz)
  trip: { label: t('Koruma açtırma elemanı'), short: t('Açtırıcı'), main: true, pins: [] },
  drive: { label: t('Frekans dönüştürücü'), short: t('Sürücü'), main: true, pins: ['L1', 'L2', 'L3', 'U', 'V', 'W'] },
};
export const KIND_KEYS = Object.keys(FN_KINDS);
/** Çizime yazılan kısa tür adı (kontak görüntüsü TEXT'i): belgenin çıktı dili — FN_KINDS[].short arayüz dilindedir */
const SHORT_OUT = {
  coil: () => tOut('Bobin'),
  power: () => tOut('Ana'),
  no: () => 'NO',
  nc: () => 'NC',
  co: () => 'CO',
  pbno: () => tOut('Buton NO'),
  pbnc: () => tOut('Buton NC'),
  lamp: () => tOut('Lamba'),
  motor: () => tOut('Motor'),
  terminal: () => tOut('Klemens'),
  interrupt: () => tOut('Kesinti'),
  pe: () => 'PE',
  trip: () => tOut('Açtırıcı'),
  drive: () => tOut('Sürücü'),
};
export function fnShortOut(kind) { return SHORT_OUT[kind]?.() ?? FN_KINDS[kind]?.short ?? String(kind ?? ''); }

/** Kontak görüntüsü sırası */
export const CONTACT_ORDER = ['power', 'no', 'nc', 'co'];
/** Yardımcı kontak sıra noları paylaşılan kontak türleri (ana kontaklar kutup sırasıyla ayrı numaralanır) */
const AUX = new Set(['no', 'nc', 'co']);

const SYM = new Map([...SCHEM_SYMBOLS, ...SCHEM_AUX_SYMBOLS].map((s) => [s.name, s]));
/** Şema sembolü tanımı (pins, fn, cls) ya da null */
export const schemSymbol = (name) => SYM.get(name) || null;

// ---------------------------------------------------------------- tür ve uçlar

/**
 * INSERT'in işlev türü ya da null. Öncelik: _fnKind → proje eşlemesi (fnMap: {BLOK: tür | ''}) → şema sembolü.
 * @param {object} e
 * @param {object} [fnMap]
 */
export function functionKind(e, fnMap = null) {
  if (e?.type !== 'INSERT') return null;
  if (e._fnKind && FN_KINDS[e._fnKind]) return e._fnKind;
  const bn = effectiveBlockName(e);
  if (fnMap) for (const n of [e.name, bn]) if (n != null && Object.prototype.hasOwnProperty.call(fnMap, n)) return FN_KINDS[fnMap[n]] ? fnMap[n] : null;
  return SYM.get(bn)?.fn || SYM.get(e.name)?.fn || null;
}

/** BN özniteliği → uç adları ("13-14" / "13 14" / "13,14" → ['13','14']); boşsa [] */
export function parsePins(s) {
  const t = String(s ?? '').trim();
  if (!t) return [];
  return t.split(/[\s,;/]+|-/).map((x) => x.trim()).filter(Boolean);
}
/** Uç adları → BN metni ("13-14") */
export const pinsText = (pins) => (pins || []).filter((x) => x != null && x !== '').join('-');

/**
 * KONTAKLAR kapasitesi ayrıştırma: "3P+2NO+1NC", "3G 1NA 1NK", "1CO" → {power, no, nc, co}; anlaşılamazsa null.
 * Harfler: P/G (ana kutup), NO/NA (kapayan), NC/NK (açan), CO/DK (değişken).
 */
export function parseCapacity(s) {
  const t = upCode(String(s ?? '')).replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const out = { power: 0, no: 0, nc: 0, co: 0 };
  const map = { P: 'power', G: 'power', NO: 'no', NA: 'no', NC: 'nc', NK: 'nc', CO: 'co', DK: 'co' };
  let hit = 0, rest = t;
  rest = rest.replace(/(\d+)\s*(NO|NA|NC|NK|CO|DK|P|G)(?![A-Z])/g, (m, n, k) => { out[map[k]] += +n; hit++; return ' '; });
  if (!hit || /[A-Z0-9]/.test(rest.replace(/[+,;x×/]/gi, ''))) return null;
  return out;
}
/** Kapasite metni: {power:3, no:2, nc:1} → "3P+2NO+1NC" */
export function capacityText(c) {
  if (!c) return '';
  return [['power', 'P'], ['no', 'NO'], ['nc', 'NC'], ['co', 'CO']].filter(([k]) => c[k] > 0).map(([k, l]) => `${c[k]}${l}`).join('+');
}

// ---------------------------------------------------------------- dönüşüm

/** INSERT dönüşümü (blok yerel → dünya): [a, b, c, d, e, f] */
export function insertMatrix(e, basePoint = { x: 0, y: 0 }) {
  const sx = e.xScale ?? 1, sy = e.yScale ?? 1, r = e.rotation || 0;
  const c = Math.cos(r), s = Math.sin(r);
  const ip = e.insertionPoint || { x: 0, y: 0 };
  const bx = basePoint?.x || 0, by = basePoint?.y || 0;
  // x' = ip + R·S·(p − bp)
  return planMul(ocsMatrix(e), [c * sx, s * sx, -s * sy, c * sy, ip.x - (c * sx * bx - s * sy * by), ip.y - (s * sx * bx + c * sy * by)]); // aynalı / eğik düzlem: çizildiği yer
}
export const applyM = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** Şema sembolü ucunun dünya konumu (uç adı ya da sırası); sembol bilinmiyorsa ekleme noktası */
export function pinWorld(e, which, basePoint) {
  const s = SYM.get(effectiveBlockName(e)) || SYM.get(e?.name);
  if (!s?.pins?.length) return insXY(e);
  const p = typeof which === 'number' ? s.pins[Math.max(0, Math.min(s.pins.length - 1, which))] : s.pins.find((q) => q.n === which) || s.pins[0];
  return applyM(insertMatrix(e, basePoint), p.x, p.y);
}
/** Sembol boyu (ekleme ölçeğinin mutlak ortalaması) */
export const symbolSize = (e) => Math.max(1e-9, (Math.abs(e?.xScale ?? 1) + Math.abs(e?.yScale ?? 1)) / 2);

// ---------------------------------------------------------------- toplama

const sheetName = (space) => (space === 'model' ? 'Model' : space);

/**
 * Projedeki işlevler (model alanı + paftalar).
 * @param {object} doc  model belgesi
 * @param {object} data proje yapı verisi (doc.vcRefdes; yoksa boş)
 * @param {{fnMap?: object, spaces?: 'all'|'model'|string}} opt
 * @returns {object[]} {doc, id, e, uid, space, sheet, kind, def, block, dt, prod, own, struct, structKey, full, page, cell, pt,
 *                      pins, bn, cref, name, order}
 */
export function collectFunctions(doc, data, opt = {}) {
  const { fnMap = null, spaces = 'all' } = opt;
  const out = [];
  const layouts = doc?.layouts || [];
  const modelMeta = data?.sheets?.[MODEL_SHEET] || null;
  const pageOf = (L, i) => { const meta = sheetMeta(data, L.name, i); return { name: L.name, index: i, meta, no: meta.pageNo }; };
  const visit = (d, space, L, li) => {
    for (const id of d?.order || []) {
      const e = d.items.get(id)?.e;
      if (!e || e.type !== 'INSERT') continue;
      const kind = functionKind(e, fnMap);
      if (!kind) continue;
      const [ix, iy] = insXY(e);
      let page = null, pt = [ix, iy], rect = null;
      if (L) { page = pageOf(L, li); rect = gridRect(page.meta.grid, layoutRect(L)); }
      else {
        const hit = pageOfModelPoint(layouts, ix, iy);
        if (hit) { page = pageOf(hit.layout, hit.index); pt = hit.paper; rect = gridRect(page.meta.grid, layoutRect(hit.layout)); }
        else if (modelMeta) { const meta = sheetMeta(data, MODEL_SHEET, 0); page = { name: MODEL_SHEET, index: -1, meta, no: meta.pageNo }; rect = meta.grid?.rect || null; }
      }
      const cell = page ? gridCell(page.meta.grid || DEFAULT_GRID, rect, pt[0], pt[1]) : null;
      const dt = getTag(e, DT_TAG);
      const prod = productLevels(dt);
      const own = ownStructure(e);
      const struct = inherit(page ? sheetStructure(page.meta) : null, own);
      const structKey = formatRefdes(struct, { order: data?.order });
      const full = prod ? formatRefdes({ aspects: { ...struct.aspects, '-': prod } }, { order: data?.order }) : null;
      const bn = getTag(e, BN_TAG);
      out.push({
        doc: d, id, e, uid: e.uid || null, space, sheet: sheetName(space), kind, def: FN_KINDS[kind], block: effectiveBlockName(e),
        dt, prod, own, struct, structKey, full, page, cell, pt,
        bn, pins: parsePins(bn), cref: getTag(e, CREF_TAG), name: (getTag(e, INT_TAG) || '').trim(),
      });
    }
  };
  if (spaces === 'all' || spaces === 'model') visit(doc, 'model', null, -1);
  layouts.forEach((L, i) => {
    if (spaces !== 'all' && spaces !== L.name) return;
    const pd = typeof doc.paperDoc === 'function' ? doc.paperDoc(L) : L._doc;
    if (pd) visit(pd, L.name, L, i);
  });
  return out;
}

/** Sayfa sırası → sütun → y azalan → x artan → alan → kimlik (DT numaralama sırasıyla uyumlu) */
export function functionOrder(a, b) {
  const pg = (d) => (d.page ? (d.page.index < 0 ? 1e6 : d.page.index) : 2e6);
  return pg(a) - pg(b) || (a.cell?.col ?? 0) - (b.cell?.col ?? 0) || a.pt[0] - b.pt[0] || b.pt[1] - a.pt[1] || natural(a.space, b.space) || a.id - b.id;
}

/**
 * İşlevleri cihazlara gruplar.
 * @returns {{devices: object[], byKey: Map, unassigned: object[], interrupts: object[], pe: object[]}}
 *   device: {key, full, dt, prod, structKey, functions, mains, main, contacts, terminals, capacity, capText}
 */
export function buildDevices(fns) {
  const byKey = new Map(), unassigned = [], interrupts = [], pe = [];
  for (const f of [...fns].sort(functionOrder)) {
    if (f.kind === 'interrupt') { interrupts.push(f); continue; }
    if (f.kind === 'pe') { pe.push(f); continue; }
    if (!f.full) { unassigned.push(f); continue; }
    let d = byKey.get(f.full);
    if (!d) { d = { key: f.full, full: f.full, dt: f.dt, prod: f.prod, structKey: f.structKey, functions: [], mains: [], main: null, contacts: [], terminals: [], capacity: null, capText: '' }; byKey.set(f.full, d); }
    d.functions.push(f);
    if (f.def.main) d.mains.push(f);
    if (f.def.terminal) d.terminals.push(f);
    else if (f.def.contact && !f.def.main) d.contacts.push(f);
  }
  for (const d of byKey.values()) {
    // ana işlev: önce bobin, sonra butonlar, sonra kontak kapasitesi yazılı açtırma elemanı (RCBO: iki eleman), sonra öteki ana işlevler (sırayla ilki)
    d.main = d.mains.find((f) => f.kind === 'coil') || d.mains.find((f) => f.kind === 'pbno' || f.kind === 'pbnc') || d.mains.find((f) => f.kind === 'trip' && getTag(f.e, CAP_TAG)?.trim()) || d.mains[0] || null;
    const capSrc = d.mains.map((f) => getTag(f.e, CAP_TAG)).find((x) => x && x.trim());
    d.capText = capSrc ? capSrc.trim() : '';
    d.capacity = parseCapacity(capSrc);
  }
  const devices = [...byKey.values()].sort((a, b) => functionOrder(a.main || a.functions[0], b.main || b.functions[0]) || natural(a.full, b.full));
  return { devices, byKey, unassigned, interrupts, pe };
}

/** Proje modeli: işlevler + cihazlar */
export function projectModel(doc, data, opt = {}) {
  const fns = collectFunctions(doc, data || doc?.vcRefdes || null, opt);
  return { fns, ...buildDevices(fns) };
}

/** Kontak sayımı (ana işlev olan butonlar hariç yan kontaklar): {power, no, nc, co} */
export function contactCounts(dev) {
  const c = { power: 0, no: 0, nc: 0, co: 0 };
  for (const f of dev.contacts) c[f.def.contact]++;
  return c;
}
/** Kapasiteyi aşan kontak türleri: [{kind, used, cap}] */
export function capacityExcess(dev) {
  if (!dev.capacity) return [];
  const used = contactCounts(dev);
  return CONTACT_ORDER.filter((k) => used[k] > dev.capacity[k]).map((k) => ({ kind: k, used: used[k], cap: dev.capacity[k] }));
}
/** Aynı uç adını taşıyan işlevler (cihaz içinde): [{pin, fns}] */
export function pinClashes(dev) {
  const m = new Map();
  for (const f of dev.functions) {
    const pins = f.def.terminal ? (f.pins.length ? [f.pins[0]] : []) : f.pins;
    for (const p of new Set(pins)) { if (!m.has(p)) m.set(p, []); m.get(p).push(f); }
  }
  return [...m].filter(([, v]) => v.length > 1).map(([pin, fns]) => ({ pin, fns }));
}

// ---------------------------------------------------------------- uç numaralama

/** Yardımcı kontak uçları: sıra no n, tür → ['n3','n4'] … */
export function auxPins(kind, n) {
  if (kind === 'no' || kind === 'pbno') return [`${n}3`, `${n}4`];
  if (kind === 'nc' || kind === 'pbnc') return [`${n}1`, `${n}2`];
  if (kind === 'co') return [`${n}1`, `${n}2`, `${n}4`];
  return null;
}
/** Yardımcı kontak uç adlarından sıra no ("13-14" → 1; "21-22" → 2); çözülemezse null */
export function auxSeq(pins) {
  const m = /^(\d+)[1-4]$/.exec(String(pins?.[0] ?? ''));
  return m ? +m[1] : null;
}
/** Ana kontak uçlarından kutup sırası ("3-4" → 2); çözülemezse null */
export function powerPole(pins) {
  const a = parseInt(pins?.[0], 10);
  return Number.isFinite(a) && a > 0 && a % 2 === 1 && String(pins?.[0]) === String(a) ? (a + 1) / 2 : null;
}

/**
 * Eksik (ya da tümü) uç adlarının planı. Yardımcı kontaklarda sıra no cihaz içinde paylaşılır; ana kontaklar kutup sırası
 * alır; bobin / lamba / motor varsayılan adları; klemensler dizi (cihaz) içinde sıradaki boş numara. PLC kart ucu
 * numaralanmaz: adı PLC modelinden gelir (src/plc/pages.js channelValues).
 * @param {object[]} devices  buildDevices(...).devices
 * @param {{mode?: 'missing'|'all', only?: (fn) => boolean}} opt
 * @returns {{fn, old, bn}[]}
 */
export function planPinNumbers(devices, opt = {}) {
  const mode = opt.mode === 'all' ? 'all' : 'missing';
  const out = [];
  for (const d of devices) {
    const todo = (f) => !isCardPin(f.e) && (!opt.only || opt.only(f)) && (mode === 'all' || !f.pins.length);
    const fns = [...d.functions].sort(functionOrder);
    // dolu sıra noları / kutuplar / klemens noları
    const usedSeq = new Set(), usedPole = new Set(), usedTerm = new Set();
    for (const f of fns) {
      if (todo(f)) continue;
      if (AUX.has(f.def.contact) || f.kind === 'pbno' || f.kind === 'pbnc') { const s = auxSeq(f.pins); if (s != null) usedSeq.add(s); }
      else if (f.kind === 'power') { const p = powerPole(f.pins); if (p != null) usedPole.add(p); }
      else if (f.def.terminal && f.pins[0]) usedTerm.add(String(f.pins[0]));
    }
    let seq = 1, pole = 1, term = 1;
    for (const f of fns) {
      if (!todo(f)) continue;
      let pins = null;
      if (f.def.contact && (AUX.has(f.def.contact))) {
        while (usedSeq.has(seq)) seq++;
        pins = auxPins(f.kind === 'pbno' || f.kind === 'pbnc' ? f.kind : f.def.contact, seq);
        usedSeq.add(seq);
      } else if (f.kind === 'power') {
        while (usedPole.has(pole)) pole++;
        pins = [String(2 * pole - 1), String(2 * pole)];
        usedPole.add(pole);
      } else if (f.def.terminal) {
        while (usedTerm.has(String(term))) term++;
        pins = [String(term)];
        usedTerm.add(String(term));
      } else if (f.def.pins?.length) pins = [...f.def.pins];
      if (!pins) continue;
      const bn = pinsText(pins);
      if (bn !== (f.bn || '')) out.push({ fn: f, old: f.bn || '', bn });
    }
  }
  return out;
}

// ---------------------------------------------------------------- öznitelik yazımı

const foldTag = (t) => String(t ?? '').toUpperCase();
/**
 * INSERT'e öznitelik yazar / siler (e yerinde değişir — klon üzerinde çağırın). Yeni öznitelik sembol yerel koordinatında
 * verilen noktaya (ekleme dönüşümüyle) konur; mevcut olanın konumu ve görünürlüğü korunur.
 * @param {{local?: [x, y], halign?: number, valign?: number, height?: number, hidden?: boolean, basePoint?}} opt
 *   height: sembol boyuna oranla yazı yüksekliği (varsayılan 0,16)
 */
export function setAttr(e, tag, value, opt = {}) {
  const T = foldTag(tag);
  e.attribs = Array.isArray(e.attribs) ? e.attribs : [];
  const i = e.attribs.findIndex((x) => x?.type !== 'ATTDEF' && foldTag(x?.tag) === T);
  const v = value == null ? '' : String(value);
  if (!v) { if (i >= 0) { e.attribs.splice(i, 1); return true; } return false; }
  if (i >= 0) {
    const a = e.attribs[i];
    const cur = typeof a.text === 'object' && a.text ? a.text.text : a.text;
    if (cur === v) return false;
    if (typeof a.text === 'object' && a.text) a.text.text = v; else a.text = v;
    return true;
  }
  const [lx, ly] = opt.local || [0.3, 0];
  const [x, y] = applyM(insertMatrix(e, opt.basePoint), lx, ly);
  const th = (opt.height ?? 0.16) * symbolSize(e);
  const ha = opt.halign ?? 0, va = opt.valign ?? 2;
  e.attribs.push({
    type: 'ATTRIB', layer: e.layer, colorIndex: 256, tag: T, text: v, startPoint: { x, y, z: 0 }, endPoint: { x, y, z: 0 },
    textHeight: th, rotation: 0, xScale: 1, halign: ha, valign: va, flags: opt.hidden ? 1 : 0,
  });
  return true;
}
/** Öznitelik yerleşimleri (sembol yerel koordinatı): BN sağ orta, CREF sol orta (sağa hizalı), KONTAKLAR görünmez */
export const ATTR_PLACE = {
  [BN_TAG]: { local: [0.3, -0.08], halign: 0, valign: 2, height: 0.13 },
  [CREF_TAG]: { local: [-0.3, -0.08], halign: 2, valign: 2, height: 0.15 },
  [CAP_TAG]: { local: [0.3, -0.3], halign: 0, valign: 2, height: 0.12, hidden: true },
  [INT_TAG]: { local: [0.18, 0.3], halign: 0, valign: 2, height: 0.16 },
};

/**
 * İşlevi cihaza bağlama değişiklikleri: DT yazılır; cihazın yapısı işlevin sayfasından farklıysa ISLEV / KONUM açıkça
 * yazılır (işlev başka yapıdaki sayfada da aynı cihaza bağlanır).
 * @param {object[]} fns  collectFunctions kayıtları
 * @param {{dt: string, struct?: {aspects}}} target  hedef cihaz: DT ("-K1") ve tam yapısı
 * @param {{pins?: Map<fn, string>, force?: boolean}} opt  pins: aynı adımda yazılacak uç adları (BN)
 * @returns {Map<doc, change[]>}
 */
export function assignChanges(fns, target, opt = {}) {
  const per = new Map();
  const lv = productLevels(target.dt);
  if (!lv) throw new Error(t('DT "{dt}" geçersiz (ör. -K1)', { dt: target.dt }));
  const dtText = '-' + lv.join('.');
  const fnPart = formatRefdes({ aspects: pick(target.struct?.aspects, ['==', '=']) });
  const locPart = formatRefdes({ aspects: pick(target.struct?.aspects, ['++', '+']) });
  for (const f of fns) {
    const it = f.doc.items.get(f.id);
    if (!it) continue;
    const before = structuredClone(it.e), after = structuredClone(it.e);
    setAttr(after, DT_TAG, dtText, { local: [0.3, 0.3], halign: 0, valign: 2, height: 0.18 });
    if (target.struct) {
      const pageStruct = f.page ? sheetStructure(f.page.meta) : { aspects: {} };
      const pf = formatRefdes({ aspects: pick(pageStruct.aspects, ['==', '=']) }), pl = formatRefdes({ aspects: pick(pageStruct.aspects, ['++', '+']) });
      setAttr(after, FN_TAG, fnPart === pf ? '' : fnPart, { hidden: true });
      setAttr(after, LOC_TAG, locPart === pl ? '' : locPart, { hidden: true });
    }
    if (opt.pins?.has(f)) setAttr(after, BN_TAG, opt.pins.get(f), ATTR_PLACE[BN_TAG]);
    if (JSON.stringify(before) === JSON.stringify(after) && !opt.force) continue;
    if (!per.has(f.doc)) per.set(f.doc, []);
    per.get(f.doc).push({ id: f.id, before, after });
  }
  return per;
}
function pick(asp, keys) { const o = {}; for (const k of keys) if (asp?.[k]?.length) o[k] = asp[k]; return o; }

/** Uç numarası planı → belge değişiklikleri (Map<doc, change[]>) */
export function pinChanges(plan) {
  const per = new Map();
  for (const p of plan) {
    const it = p.fn.doc.items.get(p.fn.id);
    if (!it) continue;
    const before = structuredClone(it.e), after = structuredClone(it.e);
    setAttr(after, BN_TAG, p.bn, ATTR_PLACE[BN_TAG]);
    if (!per.has(p.fn.doc)) per.set(p.fn.doc, []);
    per.get(p.fn.doc).push({ id: p.fn.id, before, after });
  }
  return per;
}
