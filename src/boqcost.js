// Canlı metraj + maliyet (keşif) — saf mantık, DOM yok.
//   costQuantities(): METRAJ (src/boq.js) kalemlerini pano bazında dağılımıyla üretir (kablolar tip+boy, MCB, KAK, ana şalter,
//                     pano, semboller/bloklar — src/count.js sayım modeliyle —, kanal/boru katmanlarındaki doğrusal boylar, ek kalemler)
//   autoMatch():      kalemleri fiyat listesi pozlarıyla eşleştirme önerisi (Eşleşme sütunu ya da sözcük benzerliği)
//   computeCost():    miktar × (1 + fire) × birim fiyat × birim çarpanı × kur; işçilik payı; kategori/pano toplamları; KDV
// Arayüz: src/ext/boqcost.js · Fiyat listesi: src/prices.js · Belge: docs/features/boqcost.md
//
// Veri modeli fikri: IfcOpenShell ifc5d (LGPL-3.0-or-later) — maliyet çizelgesi (IfcCostSchedule) → maliyet kalemi (IfcCostItem)
// → miktar (IfcPhysicalQuantity) × birim değer (IfcCostValue). Yalnız fikir alınmıştır; kod kopyalanmamıştır.
import { computeProject, rcdShown, mainRcdLabel, panelNet } from './panel.js';
import { DYNAMIC_SYMBOLS, RENAMED_LABELS } from './symbols.js';
import { collectInstances, blockLabel, blockKey } from './count.js';
import { countedPanels, normCable, cableTitle, lineLen, lineName, hasLine, isRcbo, diagramFilter, diagramNotes, lineNotes, driftNotes, sourceDevices, sourceNotes, couplerDevices, couplerNotes, DEV_SYMBOLS } from './boq.js';
import { isMccbRow } from './selectivity.js';
import { spdOf } from './net/protection.js';

export const deviceName = (curve, In, three, row) => (isMccbRow({ ...row, InUsed: In }) ? `Kompakt şalter (MCCB) ${In} A ${three ? '3P' : '1P'}` : `Otomatik sigorta (MCB) ${curve}${In ?? '?'} A ${three ? '3P' : '1P'}`);
/** Kaçak akım korumalı otomat (tek cihaz) */
export const rcboName = (curve, In, three, k) => `Kaçak akım korumalı otomatik sigorta (RCBO) ${curve}${In ?? '?'} A ${k.IdN} mA ${k.type} tipi ${three ? '4P' : '2P'}`;
import { entLength } from './qprops.js';
import { unitToMeter } from './calc.js';
import { UNIT_METERS } from './units.js';
import { fold, unitFactor, unitKey, unitLabel, unitLabelOut, currencyCode, toCsv, csvNum, csvFull, isRowPoz } from './prices.js';
import { t, tOut, N_, withOutLang, getLang } from './i18n.js';
import { registry as EXT } from './ext-api.js';
import { effectiveBlockName } from './dxf/effname.js';
import { srcOut, itemOut, pctOut } from './i18nout.js';
import { round } from './report-round.js';
import { curveShown, rcdTypeShown } from './readmark.js';
export { round };

/** Kategori sırası (METRAJ ile aynı adlar) */
export const CATS = [N_('Kablolar'), N_('Şalt'), N_('Kaynak cihazları'), N_('Pano'), N_('Semboller / bloklar'), N_('Kanal / boru'), N_('FV yerleşimi'), N_('Yıldırımdan korunma (IEC 62305-3)'), N_('Ek kalemler')];
/** Panoya bağlanamayan miktarların toplandığı sütun */
export const UNASSIGNED = N_('(pano dışı)');
/** Kanal / boru: katman adı (büyük/küçük harf ve Türkçe karakter duyarsız düzenli ifade) → kalem adı */
export const DEFAULT_LINEAR_RULES = [
  { pattern: '^E[-_].*(KANAL|TAVA|TRAY)', label: N_('Kablo kanalı / tava') },
  { pattern: '^E[-_].*(BORU|SPIRAL|CONDUIT|PIPE)', label: N_('Boru') },
];

/** Varsayılan proje durumu (project.ext.boqcost) */
export function defaultState() {
  return {
    v: 1, lists: [], map: {}, extra: [], currency: 'TRY', vatOn: true, vatPct: 20, rates: {}, catWaste: {},
    nested: false, linear: true, linearRules: DEFAULT_LINEAR_RULES.map((r) => ({ ...r })), report: false, view: 'cat',
  };
}
const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);
const pctOrNull = (v) => { const x = num(v); return x == null || x < 0 || x > 100 ? null : x; };

/** Eksik alanları tamamlar, türleri düzeltir (eski / elle düzenlenmiş proje verisi için); aynı nesneyi döndürür */
export function normalizeState(st) {
  const d = defaultState();
  if (!st || typeof st !== 'object') return d;
  for (const [k, v] of Object.entries(d)) {
    const x = st[k];
    if (Array.isArray(v)) { if (!Array.isArray(x)) st[k] = v; }
    else if (typeof v === 'object') { if (!x || typeof x !== 'object' || Array.isArray(x)) st[k] = v; }
    else if (typeof v === 'boolean') st[k] = x == null ? v : !!x;
    else if (typeof v === 'number') st[k] = num(x, v);
    else st[k] = x == null ? v : String(x);
  }
  st.currency = currencyCode(st.currency, 'TRY');
  st.vatPct = Math.min(100, Math.max(0, num(st.vatPct, 20)));
  if (st.ratesBy != null && (typeof st.ratesBy !== 'object' || Array.isArray(st.ratesBy))) delete st.ratesBy; // öbür toplam para birimlerinin kurları (changeCurrency)
  st.lists = st.lists.filter((l) => l && typeof l === 'object' && Array.isArray(l.items));
  for (const l of st.lists) { l.id = String(l.id || ''); l.name = String(l.name || 'Fiyat listesi'); l.currency = currencyCode(l.currency, st.currency); }
  st.extra = st.extra.filter((x) => x && typeof x === 'object').map((x) => ({ id: String(x.id || ''), cat: String(x.cat || 'Ek kalemler'), item: String(x.item || ''), unit: String(x.unit || 'adet'), qty: num(x.qty, 0), panel: String(x.panel || '') }));
  for (const [k, m] of Object.entries(st.map)) {
    if (!m || typeof m !== 'object') { delete st.map[k]; continue; }
  }
  st.linearRules = st.linearRules.filter((r) => r && typeof r.pattern === 'string').map((r) => ({ pattern: r.pattern, label: String(r.label || r.pattern) }));
  return st;
}

/** Kayıtlı projenin (.vcad / sürüm) elle eklenen kalemleri; pano projesi hiç yoksa (DWG / DXF) null */
export const extrasOfNative = (native) => (native?.panels ? normalizeState({ extra: structuredClone(native.panels.ext?.boqcost?.extra || []) }).extra : null);

// ---------------------------------------------------------------- miktarlar

/** Kalem anahtarı (eşleme kaydı bu anahtarla tutulur; METRAJ kalem adına bağlıdır). Çevrilemeyen ikinci birimde sonuna birim eklenir. */
/** Kalemin fiyat eşlemesi: kendi anahtarı, yoksa önceki sürümde sayıldığı satırınki (r.from) */
export const mapOf = (map, r) => map?.[r.key] ?? (r.from ? map?.[r.from] : null) ?? null;
export const rowKey = (cat, item) => `${cat}|${item}`;

// rc.8'de tanınan birimler: satır anahtarı eskisi gibi yazıldığı biçimdedir (kayıtlı eşlemeler ve sözleşme kalemleri "…|ton")
const NEW_UNITS = new Set(['cm', 'mm', 'g', 't', 'cm2', 'lt']);
const rawUnit = (u) => fold(u).replace(/[\s.]/g, '').replace(/²/g, '2');
const INCOMPLETE = N_('Keşif eksik: metrajın bir bölümü alınamadı, tutarlar kesin değildir.');
function compileRules(rules, fail) {
  const out = [];
  for (const r of rules || []) {
    try { out.push({ re: new RegExp(fold(r.pattern), 'i'), label: r.label || r.pattern }); } catch { fail(N_('Kanal/boru kuralı geçersiz düzenli ifade: "{pattern}"'), { pattern: r.pattern }); }
  }
  return out;
}

/**
 * Pano bazında metraj kalemleri.
 * @param {object[]} list pano listesi
 * @param {CadDocument|null} doc
 * @param {object|null} src kaynak (trafo) verisi
 * @param {{nested?:boolean, linear?:boolean, linearRules?:object[], extra?:object[], project?:object}} o project: çizimin kendi pano projesi (eski sürüm karşılaştırmasında; verilmezse açık proje)
 * @returns {{rows: {key, cat, item, unit, qty, byPanel: Object<string, number>, note?}[], issues: string[], issuesOut: string[], notes: string[], notesOut: string[]}} issues: uyarılar (issuesOut: belge dilinde); notes: bilgi (şema sembolleri; notesOut: belge dilinde)
 */
export function costQuantities(all = [], doc = null, src = null, o = {}) {
  const { list, notes: bare } = countedPanels(all);
  const rows = new Map(), issues = [], issuesOut = [], notes = [], notesOut = [], fine = new Set(); // fine: birimi çevrilen satırlar (km'de 3 ondalık metreyi yutar)
  let incomplete = false;
  const issue = (s, p) => { issues.push(t(s, p)); issuesOut.push(tOut(s, p)); };
  const fail = (s, p) => { incomplete = true; issue(s, p); };
  const add = (cat, item, unit, qty, panel, note, id = item) => { // id: anahtardaki ad (kabloda normCable; kayıtlı eşlemeler korunur)
    if (!(qty > 0)) return;
    // aynı kalem başka birimle: aynı ölçüdeki miktarlar (m / km / 100 m, kg / t) satırın birimine çevrilip toplanır; çevrilemeyen birim ayrı satırdır.
    // İlk birim eski anahtarı korur (kayıtlı eşlemeler), sonraki birimlerin anahtarına birim eklenir (bütün uzunluklar: m).
    const base = rowKey(cat, id), joins = (x) => { const u = unitFactor(unit, x.unit); return u.ok && !u.warn; };
    let key = base, r = rows.get(key);
    if (r && !joins(r)) { key = `${base}|${NEW_UNITS.has(unitKey(unit)) ? rawUnit(unit) : unitFactor(unit, 'm').ok ? 'm' : unitKey(unit)}`; r = rows.get(key); }
    if (!r && key !== base) { r = [...rows.values()].find((x) => x.key.startsWith(`${base}|`) && joins(x)); key = r?.key ?? key; } // kg satırı varken t
    if (!r) rows.set(key, (r = { key, cat, item, unit, qty: 0, byPanel: {} }));
    else if (NEW_UNITS.has(unitKey(unit)) && r.key !== `${base}|${rawUnit(unit)}`) r.from ??= `${base}|${rawUnit(unit)}`; // rc.7'de ayrı satırdı: eşlemesi aranır
    const k = unitFactor(unit, r.unit).factor;
    qty *= k;
    if (k !== 1 || unitFactor(unit, 'm').factor > 1) fine.add(r); // elle km girilen satır da
    r.qty += qty;
    const p = panel || UNASSIGNED;
    r.byPanel[p] = (r.byPanel[p] || 0) + qty;
    if (note && !r.note) r.note = note;
  };
  // pano cetvelleri — METRAJ (src/boq.js projectBoq) ile aynı kalem adları ve kurallar
  let res = new Map();
  if (list.length) { try { res = computeProject(list, src); } catch (err) { fail(N_('Pano hesabı yapılamadı: {msg}'), { msg: err.message }); } }
  for (const pn of list) {
    const r = res.get(pn.name);
    for (const [ci, c] of (pn.circuits || []).entries()) {
      add('Kablolar', cableTitle(lineName(c)), 'm', lineLen(c), pn.name, undefined, normCable(lineName(c)));
      const row = r?.rows?.[ci];
      const In = row?.InUsed ?? (+c.In || null);
      const three = c.phase === '3F';
      const k = rcdShown(c), rcbo = isRcbo(c, In);
      add('Şalt', rcbo ? rcboName(curveShown(c), In, three, k) : deviceName(curveShown(c), In, three, c), 'adet', 1, pn.name);
      if (k && !rcbo) add('Şalt', `Kaçak akım rölesi (KAK) ${k.IdN} mA ${k.type} tipi ${three ? '4P' : '2P'}`, 'adet', 1, pn.name);
    }
    for (const v of r?.rows || []) if (v.virtual) add('Şalt', deviceName(curveShown(v, 'C'), v.InUsed, true, v), 'adet', 1, pn.name);
    if (hasLine(pn.feeder)) add('Kablolar', cableTitle(lineName(pn.feeder)), 'm', lineLen(pn.feeder), pn.name, t('pano besleme hatları dahil'), normCable(lineName(pn.feeder)));
    if (r?.main) add('Şalt', `Pano ana şalteri 3x${r.main} A`, 'adet', 1, pn.name);
    if (mainRcdLabel(pn)) add('Şalt', `Kaçak akım rölesi (KAK) ${+pn.mainRcd} mA ${rcdTypeShown(pn, 'mainRcdType')} tipi 4P (pano girişi)`, 'adet', 1, pn.name);
    if (spdOf(pn)) add('Şalt', `Aşırı gerilim koruma cihazı (SPD) Tip ${spdOf(pn).type}`, 'adet', 1, pn.name);
    add('Pano', 'Dağıtım panosu', 'adet', 1, pn.name);
  }
  // o.project verilmişse başka bir sürüm sayılıyordur: açık çizimin ağ modeli karışmaz
  const net = doc?.net ?? (o.project ? null : panelNet()), devs = sourceDevices(src, net), cps = couplerDevices(net);
  for (const c of cps) add('Şalt', c.item, 'adet', 1, '');
  for (const d of devs) {
    add('Kaynak cihazları', d.item, 'adet', 1, '');
    const sym = DEV_SYMBOLS[d.kind]?.[0]; // önceki sürümde plandaki sembolüyle sayılıyordu: o satıra verilmiş fiyat geçerli kalır (mapOf)
    if (sym) rows.get(rowKey('Kaynak cihazları', d.item)).from = rowKey('Semboller / bloklar', blockKey(sym));
  }
  notes.push(...bare(t), ...driftNotes(list, doc, t), ...lineNotes(list, t), ...sourceNotes(devs, o.extra, t), ...couplerNotes(cps, net, t)); notesOut.push(...bare(tOut), ...driftNotes(list, doc), ...lineNotes(list), ...sourceNotes(devs, o.extra), ...couplerNotes(cps, net));
  if (doc) {
    // semboller / bloklar — sayım modeli (src/count.js): MINSERT sütun×satır, isteğe bağlı iç içe bloklar, PANO özniteliği
    const names = new Set(list.map((p) => p.name));
    const dyn = new Map(DYNAMIC_SYMBOLS.map((d) => [d.name, d]));
    let inst = [];
    const { diag, skip: skipDiag } = diagramFilter(doc, all, devs);
    // eklenti metraj bölümleri (registerBoqSection: FV yerleşimi, yıldırımlık): METRAJ ile aynı kalemler, kaynak dilinde saklanır
    const own = new Set(), sections = (lang, use, n = 1) => { for (const fn of EXT.boqSections || []) { try { const r = lang ? withOutLang(lang, () => fn(doc, { project: o.project })) : fn(doc, { project: o.project }); if (r) use(r); } catch (err) { console.warn('Eklenti metraj bölümü', err); if (n < 1) fail(N_('Eklenti metraj bölümü alınamadı: {msg}'), { msg: err.message }); } } };
    sections('tr', (r) => {
      for (const x of r.rows || []) if (!x.info) add(x.cat || x.grp, x.item, x.unit, x.qty, '');
      for (const n of r.skipBlocks || []) own.add(n);
    }, 0);
    sections(getLang(), (r) => notes.push(...(r.notes || []))); sections(null, (r) => notesOut.push(...(r.notes || [])));
    const skip = (e, box) => (!box && own.has(effectiveBlockName(doc, e.name))) || skipDiag(e, box); // blok içindekini bölüm saymaz: iç içe sayımda kalır
    try { inst = collectInstances(doc, { nested: !!o.nested, states: true, attrs: ['PANO'], duplicates: false, exploded: false, skip }).instances; } catch (err) { fail(N_('Blok sayımı yapılamadı: {msg}'), { msg: err.message }); }
    for (const x of inst) {
      const d = dyn.get(x.name);
      const item = d ? `${blockLabel(x.name)} — ${x.state || d.states[0][0]}` : blockLabel(x.name);
      const pano = x.attrs?.PANO || '';
      add('Semboller / bloklar', item, 'adet', x.w, pano, null, d ? item : blockKey(x.name));
      if (pano && !names.has(pano) && !issues.some((s) => s.includes(`"${pano}"`))) issue(N_('Sembollerde PANO özniteliği "{pano}" projede tanımlı değil (ayrı sütunda gösterilir)'), { pano });
    }
    notes.push(...diagramNotes(diag, t)); notesOut.push(...diagramNotes(diag));
    // kanal / boru: kural eşleşen katmanlardaki doğrusal nesnelerin boyu (model uzayı, üst düzey)
    if (o.linear !== false) {
      const rules = compileRules(o.linearRules || DEFAULT_LINEAR_RULES, fail);
      const um = unitToMeter(doc.units ?? 4);
      let linNote = false;
      if (rules.length) {
        for (const id of doc.order) {
          const e = doc.items.get(id)?.e;
          if (!e || (e.type !== 'LINE' && e.type !== 'ARC' && e.type !== 'LWPOLYLINE' && e.type !== 'POLYLINE2D')) continue;
          const ly = fold(e.layer || '0');
          const rule = rules.find((r) => r.re.test(ly));
          if (!rule) continue;
          const L = entLength(e);
          if (L > 0 && !UNIT_METERS[doc.units ?? 4] && !linNote) { linNote = true; issue(N_('Çizimin birimi belirtilmemiş: kanal / boru boyları 1 birim = 1 mm sayılarak yazıldı, UNITS ile birimi seçin')); }
          if (L > 0) add('Kanal / boru', `${rule.label} — ${e.layer}`, 'm', L * um, '', t('çizimden (katman)'));
        }
      }
    }
  }
  for (const x of o.extra || []) if (x.item) add(x.cat || 'Ek kalemler', x.item, String(x.unit ?? '').trim() || 'adet', +x.qty || 0, x.panel || '', t('elle eklendi'));
  const ci = (c) => { const i = CATS.indexOf(c); return i < 0 ? CATS.length : i; };
  const out = [...rows.values()].sort((a, b) => ci(a.cat) - ci(b.cat) || a.cat.localeCompare(b.cat, 'tr') || a.item.localeCompare(b.item, 'tr', { numeric: true }));
  for (const r of out) { const d = fine.has(r) ? 6 : 3; r.qty = round(r.qty, d); for (const k of Object.keys(r.byPanel)) r.byPanel[k] = round(r.byPanel[k], d); }
  if (incomplete) issue(INCOMPLETE);
  return { rows: out, issues, issuesOut, notes, notesOut };
}

// ---------------------------------------------------------------- eşleştirme

const STOP = new Set(['kablo', 'kablosu', 'adet', 'ile', 've', 'icin', 'orn', 'ornek', 'tip', 'tipi', 'mm', 'mm2', 'the', 'and', 'of']);
/** Sözcük kümesi: katlanmış, "3x2.5" → "3x2,5", "30 mA" → "30ma", "A tipi" → "tip_a"; tek harfler atılır */
export function tokens(s) {
  const t = fold(s).replace(/[×*]/g, 'x').replace(/(\d)\.(\d)/g, '$1,$2').replace(/mm²|mm2/g, ' ')
    .replace(/(\d+(?:,\d+)?)\s*(ma|kw|kva|w|v|mm)\b/g, '$1$2').replace(/\b([a-z]{1,2})\s+tipi?\b/g, 'tip_$1');
  return new Set(t.split(/[^a-z0-9,_]+/).map((x) => x.replace(/^,+|,+$/g, '')).filter((x) => x.length > 1 && !STOP.has(x)));
}
const hasDigit = (s) => /\d/.test(s);
const squash = (s) => fold(s).replace(/(\d)\.(\d)/g, '$1,$2').replace(/[×*]/g, 'x').replace(/\s+/g, ' ').trim();

/**
 * Eşleşme sütunu: "a+b|c" → (a VE b) VEYA c (alt dizgi, Türkçe karakter/büyük-küçük harf duyarsız); "/…/" düzenli ifade.
 * @returns {boolean|null} null: kural yok
 */
export function matchRule(rule, text) {
  const r = String(rule || '').trim();
  if (!r) return null;
  const t = squash(text);
  const m = /^\/(.+)\/([a-z]*)$/i.exec(r);
  if (m) { try { return new RegExp(fold(m[1]), 'i').test(t); } catch { return false; } }
  return r.split('|').some((alt) => { const parts = alt.split('+').map(squash).filter(Boolean); return parts.length > 0 && parts.every((p) => hasPart(t, p)); });
}
const ALNUM = /[a-z0-9]/;
/**
 * Sözcük sınırlı alt dizgi araması: parçanın harf/rakamla biten ucu, metinde harf/rakamla sürmemeli
 * ('NYY 5x1' ⊄ 'NYY 5x10', 'B16' ⊄ 'B160'); rakamla biten uç ondalık virgülle de sürmemeli ('3x1' ⊄ '3x1,5').
 */
function hasPart(t, p) {
  const a = p[0], z = p[p.length - 1];
  for (let i = t.indexOf(p); i >= 0; i = t.indexOf(p, i + 1)) {
    const before = t[i - 1] || '', after = t[i + p.length] || '';
    if (ALNUM.test(a) && (ALNUM.test(before) || (/\d/.test(a) && before === ',' && /\d/.test(t[i - 2] || '')))) continue;
    if (ALNUM.test(z) && (ALNUM.test(after) || (/\d/.test(z) && after === ',' && /\d/.test(t[i + p.length + 1] || '')))) continue;
    return true;
  }
  return false;
}

const plainText = (s) => String(s ?? '').normalize('NFC').replace(/[\u2212\u2013\u2014]/g, '-').replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr-TR');
const sameText = (a, b) => !!plainText(a) && plainText(a) === plainText(b);
/** Kalem ↔ poz benzerliği (0–1; birebir ad 2). Eşleşme kuralı varsa yalnız o belirler; yoksa sayısal sözcükler zorunlu + Jaccard. */
export function matchScore(row, item) {
  const desc = RENAMED_LABELS.get(item.desc) ?? item.desc; // eski fiyat listesi sembolü eski adıyla yazar
  if (sameText(row.item, desc) && matchRule(item.match, `${row.item}`) !== false && unitFactor(row.unit, item.unit).ok) return 2; // birebir ad her benzerlikten ve kuraldan önce: "(+)" ile "(−)" sözcük karşılaştırmasında aynıdır
  // kural yalnız kalem adında aranır (kategori metni katılmaz: "Kanal / boru" kategorisi /boru/ kuralını her kanala eşlerdi)
  const rule = matchRule(item.match, `${row.item}`);
  if (rule != null) return rule ? 1 + Math.min(0.5, String(item.match).length / 200) : 0;
  const a = tokens(row.item), b = tokens(`${desc} ${item.poz}`);
  if (!a.size || !b.size) return 0;
  for (const x of a) if (hasDigit(x) && !b.has(x)) return 0;
  for (const x of b) if (x.startsWith('tip_') && !a.has(x) && [...a].some((y) => y.startsWith('tip_'))) return 0;
  let common = 0;
  for (const x of a) if (b.has(x)) common++;
  if (!common) return 0;
  const j = common / (a.size + b.size - common);
  const uk = unitFactor(row.unit, item.unit);
  return uk.ok ? j : j * 0.5;
}

/** Fiyat listelerinde poz başvurusunu çözer: {list?, poz} → {item, list} | null (liste belirtilmemişse ilk bulunan) */
export function resolvePrice(lists, ref) {
  if (!ref?.poz) return null;
  const k = fold(ref.poz).trim();
  const order = ref.list ? [...lists.filter((l) => l.id === ref.list), ...(isRowPoz(k) ? [] : lists.filter((l) => l.id !== ref.list))] : lists; // "#12" başka listede başka malzemedir
  for (const l of order) { const it = l.items.find((x) => fold(x.poz).trim() === k); if (it) return { item: it, list: l }; }
  return null;
}

/** Poz bulunamadı ya da eşlemedeki listede değil: aynı numara başka listede bambaşka bir malzeme olabilir */
const otherList = (hit, ref) => !hit || !!(ref?.list && hit.list.id !== ref.list);
const samePoz = (a, b) => fold(a).trim() === fold(b).trim();
/**
 * Yüklü listenin (i) yerine yeni sürümünü koyar; eşlemeler poz numarasıyla korunur. Poz numarası olmayan satırın ("#12") eşlemesi
 * aynı tanım ve birimdeki tek satıra taşınır; böyle bir satır yoksa kaldırılır (fire kalır).
 * @returns {string[]} eşlemesi kaldırılan kalem anahtarları
 */
export function replaceList(st, i, list) {
  const old = st.lists[i], dropped = [];
  list.id = old.id;
  st.lists[i] = list;
  for (const [key, m] of Object.entries(st.map)) {
    if (m.list !== list.id || !isRowPoz(m.poz)) continue;
    const was = old.items.find((x) => samePoz(x.poz, m.poz));
    const hits = was ? list.items.filter((x) => samePoz(x.desc, was.desc) && unitKey(x.unit) === unitKey(was.unit)) : [];
    if (hits.length === 1) { st.map[key] = { ...m, poz: hits[0].poz }; continue; }
    const rest = { ...m };
    delete rest.poz; delete rest.list; delete rest.auto;
    st.map[key] = rest;
    dropped.push(key);
  }
  return dropped;
}
/** Listeyi (i) bir sıra öne alır: geçtiği listeye bağlı eşlemelerden pozu bu listede de fiyatlı olanlar artık bu listeyi kullanır */
export function raiseList(st, i) {
  if (!(i > 0 && i < st.lists.length)) return;
  const [up] = st.lists.splice(i, 1), over = st.lists[i - 1];
  st.lists.splice(i - 1, 0, up);
  for (const [key, m] of Object.entries(st.map)) if (m.list === over.id && !isRowPoz(m.poz) && up.items.some((x) => x.price != null && samePoz(x.poz, m.poz))) st.map[key] = { ...m, list: up.id };
}

/**
 * Keşifte kullanılan pozlardan, aynı numarayla başka listede farklı fiyatı olanlar (fiyatı boş ve numarasız satırlar sayılmaz).
 * Fiyatlar metraj birimine çevrilerek karşılaştırılır: 100 m'si 3 000 ile metresi 30 aynı fiyattır.
 * @param {object[]} lines computeCost().lines
 * @param {object[]} lists fiyat listeleri
 * @param {string|null} id yalnız bu listedeki farklar
 * @returns {{key: string, poz: string, used: object, usedList: object, other: object, otherList: object, same: boolean}[]} same: tanım ve birim de uyuyor
 */
export function priceConflicts(lines, lists, id = null) {
  const out = [];
  for (const L of lines) {
    const used = L.item_;
    if (!used || isRowPoz(used.poz)) continue;
    const usedList = lists.find((l) => l.items.includes(used));
    for (const l of lists) {
      if (l === usedList || (id != null && l.id !== id)) continue;
      const other = l.items.find((x) => x.price != null && samePoz(x.poz, used.poz));
      if (!other) continue;
      const ua = unitFactor(L.unit, used.unit || L.unit), ub = unitFactor(L.unit, other.unit || L.unit);
      const a = used.price == null ? null : used.price * ua.factor, b = other.price * ub.factor;
      if (a != null && ua.ok === ub.ok && (used.currency || usedList?.currency) === (other.currency || l.currency) && Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b))) continue;
      out.push({ key: L.key, ref: L.ref, poz: used.poz, used, usedList, other, otherList: l, same: (ub.ok || !ua.ok) && (samePoz(used.desc, other.desc) || matchScore({ item: used.desc, unit: L.unit }, { ...other, match: '' }) >= 0.5) });
    }
  }
  return out;
}
/** Seçilen kalemleri (keys) bu listenin fiyatına geçirir ve listeyi başa alır; seçilmeyenler bugünkü listelerinde kalır */
export function useList(st, id, conflicts, keys) {
  const i = st.lists.findIndex((l) => l.id === id);
  if (i < 0) return;
  const was = Object.entries(st.map).map(([key, m]) => [key, m, resolvePrice(st.lists, m)]);
  const [up] = st.lists.splice(i, 1);
  st.lists.unshift(up);
  // liste adı yazılmamış ya da listesi kaldırılmış eşleme sıraya göre çözülür: sıra değişince kaymasın
  for (const [key, m, hit] of was) if (hit && (!m.list || resolvePrice(st.lists, m)?.item !== hit.item)) st.map[key] = { ...m, list: hit.list.id };
  const pick = new Set(keys);
  for (const c of conflicts) if (c.otherList.id === id && pick.has(c.key)) st.map[c.key] = { ...(st.map[c.key] || c.ref || {}), poz: c.other.poz, list: id };
}
/** Farkların kısa imzası: kullanıcı "şimdiki fiyatlar kalsın" dedikten sonra bir fiyat değişirse yeniden sorulur */
export function conflictSig(conflicts) {
  let x = 0x811c9dc5;
  for (const c of JSON.stringify(conflicts.map((k) => [k.key, k.poz, k.usedList?.id, k.used.price, k.used.currency, k.used.unit, k.otherList.id, k.other.price, k.other.currency, k.other.unit]))) x = Math.imul(x ^ c.charCodeAt(0), 16777619) >>> 0;
  return x.toString(36);
}

/**
 * Eşlenmemiş kalemler için poz önerisi.
 * @param {object[]} rows costQuantities().rows
 * @param {object[]} lists fiyat listeleri
 * @param {object} map mevcut eşleme {rowKey: {poz, list, waste?, auto?, skip?}}
 * @param {{overwrite?: boolean, threshold?: number}} o overwrite: önceki otomatik eşlemeler de yeniden değerlendirilir (elle olanlar korunur)
 * @returns {{map: object, matched: {key, poz, score}[]}}
 */
export function autoMatch(rows, lists, map = {}, { overwrite = false, threshold = 0.5 } = {}) {
  const out = { ...map }, matched = [];
  for (const r of rows) {
    const cur = mapOf(out, r);
    if (cur?.skip) continue;
    // elle eşleme (auto değil) hiçbir koşulda değiştirilmez — poz bulunamasa da ('missing' uyarısı görünür kalır)
    if (cur?.poz && (!cur.auto || (!overwrite && !otherList(resolvePrice(lists, cur), cur)))) continue;
    let best = null;
    for (const l of lists) for (const it of l.items) {
      const s = matchScore(r, it);
      if (s >= threshold && (!best || s > best.score + 1e-9)) best = { score: s, item: it, list: l };
    }
    if (best) {
      out[r.key] = { ...(cur || {}), poz: best.item.poz, list: best.list.id, auto: true };
      matched.push({ key: r.key, poz: best.item.poz, score: best.score });
    }
  }
  return { map: out, matched };
}

// ---------------------------------------------------------------- maliyet

/**
 * Tutarın paylara göre kuruş hassasiyetinde dağıtımı (en büyük kalan yöntemi; toplam korunur).
 * @param {number} amount
 * @param {Object<string, number>} weights
 * @returns {Object<string, number>}
 */
export function allocate(amount, weights) {
  const keys = Object.keys(weights).filter((k) => weights[k] > 0);
  const W = keys.reduce((s, k) => s + weights[k], 0);
  const out = {};
  if (!keys.length || !(W > 0)) return out;
  const cents = Math.round(amount * 100);
  const raw = keys.map((k) => ({ k, v: (cents * weights[k]) / W }));
  let rest = cents;
  for (const r of raw) { r.f = Math.floor(r.v); rest -= r.f; }
  raw.sort((a, b) => (b.v - b.f) - (a.v - a.f));
  for (let i = 0; i < raw.length && rest > 0; i++, rest--) raw[i].f++;
  for (const r of raw) out[r.k] = r.f / 100;
  return out;
}

/** Kur: 1 birim `cur` kaç `base` eder (aynıysa 1; girilmemişse null) */
export function rateOf(st, cur) {
  if (!cur || cur === st.currency) return 1;
  const r = num(st.rates?.[cur]);
  return r > 0 ? r : null;
}

/** Toplam para birimini değiştirir. Kurlar eski birime göredir: onunla saklanır, yeni birimin (varsa) kendi kurları gelir */
export function changeCurrency(st, cur) {
  if (cur === st.currency) return;
  st.ratesBy = { ...(st.ratesBy || {}), [st.currency]: st.rates };
  st.rates = { ...(st.ratesBy[cur] || {}) };
  st.currency = cur;
}
/** 1 toplam para birimi kaç `to` eder: girilen kurun tersi ya da `to` birimindeyken girilmiş kur; bilinmiyorsa null */
export function rateTo(st, to) {
  if (!to || to === st.currency) return 1;
  const r = num(st.rates?.[to]), back = num(st.ratesBy?.[to]?.[st.currency]);
  return r > 0 ? 1 / r : back > 0 ? back : null;
}

/**
 * Maliyet.
 *   q′ = q × (1 + f/100)                     (f: fire %, öncelik: eşleme > poz > kategori varsayılanı > 0)
 *   T  = round₂(q′ × k_birim × P × kur)       (k_birim: m ↔ km ↔ 100 m çarpanı; P: poz birim fiyatı)
 *   işçilik = round₂(T × i/100), malzeme = T − işçilik   (i: pozun işçilik payı %; birim fiyat işçilik dahil kabul edilir)
 *   fire tutarı = T − round₂(q × k_birim × P × kur)
 *   KDV = round₂(Σ T × KDV%/100) (seçenek), genel toplam = Σ T + KDV
 * @param {object[]} rows costQuantities().rows
 * @param {object} st durum (normalizeState)
 * @param {object|null} q costQuantities() sonucu: notları (şema sembolleri) çıktılara taşınır
 */
export function computeCost(rows, st, q = null) {
  const lines = [], cats = new Map(), panels = new Map(), unconverted = {};
  let subtotal = 0, waste = 0, labor = 0, nMapped = 0, nUnmapped = 0, nSkipped = 0, nProblem = 0;
  for (const r of rows) {
    const m = mapOf(st.map, r);
    const L = { ...r, ref: m, status: 'unmapped', warnings: [], warningsOut: [], amount: 0, wasteAmount: 0, labor: 0, material: 0, qtyGross: r.qty, wastePct: 0 };
    lines.push(L);
    if (m?.skip) { L.status = 'skip'; nSkipped++; continue; }
    const hit = resolvePrice(st.lists || [], m);
    if (!hit) {
      if (m?.poz) { L.status = 'missing'; L.warnings.push(t('"{poz}" pozu yüklü fiyat listelerinde yok', { poz: m.poz })); L.warningsOut.push(tOut('"{poz}" pozu yüklü fiyat listelerinde yok', { poz: m.poz })); nProblem++; } else nUnmapped++;
      continue;
    }
    nMapped++;
    const it = hit.item;
    L.item_ = it; L.listName = hit.list.name; L.poz = it.poz; L.pozDesc = it.desc; L.priceUnit = it.unit || r.unit; L.unitPrice = it.price; L.currency = it.currency || hit.list.currency;
    L.wastePct = pctOrNull(m.waste) ?? pctOrNull(it.waste) ?? pctOrNull(st.catWaste?.[r.cat]) ?? 0;
    L.laborPct = pctOrNull(it.labor) ?? 0;
    L.qtyGross = r.qty * (1 + L.wastePct / 100);
    if (otherList(hit, m)) { L.otherList = true; const p = { poz: it.poz, list: hit.list.name }; L.warnings.push(t('"{poz}" pozu seçilen listede yok: "{list}" listesindeki aynı numaralı pozun fiyatı kullanıldı, denetleyin', p)); L.warningsOut.push(tOut('"{poz}" pozu seçilen listede yok: "{list}" listesindeki aynı numaralı pozun fiyatı kullanıldı, denetleyin', p)); }
    const uf = unitFactor(r.unit, L.priceUnit);
    L.factor = uf.factor;
    if (!uf.ok) { L.warnings.push(t('Birim uyumsuz: metraj {u1}, poz {u2} (1:1 alındı)', { u1: unitLabel(r.unit), u2: unitLabel(L.priceUnit) })); L.warningsOut.push(tOut('Birim uyumsuz: metraj {u1}, poz {u2} (1:1 alındı)', { u1: unitLabelOut(r.unit), u2: unitLabelOut(L.priceUnit) })); }
    else if (uf.warn) { L.warnings.push(t('Birim: {u1} ↔ {u2} 1:1 alındı', { u1: unitLabel(r.unit), u2: unitLabel(L.priceUnit) })); L.warningsOut.push(tOut('Birim: {u1} ↔ {u2} 1:1 alındı', { u1: unitLabelOut(r.unit), u2: unitLabelOut(L.priceUnit) })); }
    if (it.price == null) { L.status = 'noprice'; L.warnings.push(t('Pozun birim fiyatı boş')); L.warningsOut.push(tOut('Pozun birim fiyatı boş')); nProblem++; continue; }
    const rate = rateOf(st, L.currency);
    L.rate = rate;
    const gross = L.qtyGross * uf.factor * it.price, net = r.qty * uf.factor * it.price;
    if (rate == null) {
      L.status = 'norate'; L.warnings.push(t('{from} → {to} kuru girilmemiş (toplama katılmadı)', { from: L.currency, to: st.currency })); L.warningsOut.push(tOut('{from} → {to} kuru girilmemiş (toplama katılmadı)', { from: L.currency, to: st.currency })); nProblem++;
      unconverted[L.currency] = round((unconverted[L.currency] || 0) + gross, 2);
      L.amountForeign = round(gross, 2);
      continue;
    }
    L.status = uf.ok ? 'ok' : 'warn';
    L.amount = round(gross * rate, 2);
    L.wasteAmount = round(L.amount - round(net * rate, 2), 2);
    L.labor = round(L.amount * L.laborPct / 100, 2);
    L.material = round(L.amount - L.labor, 2);
    subtotal += L.amount; waste += L.wasteAmount; labor += L.labor;
    const c = cats.get(r.cat) || { cat: r.cat, amount: 0, waste: 0, labor: 0, material: 0, n: 0 };
    c.amount += L.amount; c.waste += L.wasteAmount; c.labor += L.labor; c.material += L.material; c.n++;
    cats.set(r.cat, c);
    L.byPanelAmount = allocate(L.amount, r.byPanel || { [UNASSIGNED]: r.qty });
    for (const [p, a] of Object.entries(L.byPanelAmount)) {
      const P = panels.get(p) || { panel: p, amount: 0, cats: {} };
      P.amount += a; P.cats[r.cat] = (P.cats[r.cat] || 0) + a;
      panels.set(p, P);
    }
  }
  const fix = (o) => { for (const k of ['amount', 'waste', 'labor', 'material']) if (k in o) o[k] = round(o[k], 2); return o; };
  const ci = (c) => { const i = CATS.indexOf(c); return i < 0 ? CATS.length : i; };
  const byCat = [...cats.values()].map(fix).sort((a, b) => ci(a.cat) - ci(b.cat) || a.cat.localeCompare(b.cat, 'tr'));
  const byPanel = [...panels.values()].map((p) => { p.amount = round(p.amount, 2); for (const k of Object.keys(p.cats)) p.cats[k] = round(p.cats[k], 2); return p; })
    .sort((a, b) => (a.panel === UNASSIGNED) - (b.panel === UNASSIGNED) || a.panel.localeCompare(b.panel, 'tr', { numeric: true }));
  subtotal = round(subtotal, 2);
  const vatPct = st.vatOn ? num(st.vatPct, 0) : 0;
  const vat = round(subtotal * vatPct / 100, 2);
  return {
    lines, byCat, byPanel, currency: st.currency, subtotal, waste: round(waste, 2), labor: round(labor, 2), material: round(subtotal - labor, 2),
    vatOn: !!st.vatOn, vatPct, vat, total: round(subtotal + vat, 2), unconverted,
    counts: { rows: rows.length, mapped: nMapped, unmapped: nUnmapped, skipped: nSkipped, problems: nProblem },
    notes: q?.notesOut || [], issues: q?.issuesOut || [],
  };
}

export const STATUS_TEXT = { ok: '', warn: N_('birim uyumsuz'), unmapped: N_('eşlenmedi'), missing: N_('poz bulunamadı'), noprice: N_('fiyat yok'), norate: N_('kur yok'), skip: N_('hariç') };

/** Maliyet CSV'si (Excel; ; ayraçlı, UTF-8 BOM, ondalık virgül) */
export function costCsv(cost, { title = tOut('Keşif / maliyet özeti'), notes = [] } = {}) {
  const cur = cost.currency;
  const R = [[title], ...(cost.issues || []).map((s) => [tOut('Uyarı'), s]), [],
    [tOut('Kategori'), tOut('Kalem'), tOut('Miktar'), tOut('Birim'), tOut('Poz No'), tOut('Poz tanımı'), tOut('Fiyat listesi'), tOut('Fire %'), tOut('Miktar (fire dahil)'), tOut('Fiyat birimi'), tOut('Birim fiyat'), tOut('Para birimi'), tOut('Kur'), tOut('Tutar ({cur})', { cur }), tOut('İşçilik ({cur})', { cur }), tOut('Malzeme ({cur})', { cur }), tOut('Durum')]];
  for (const L of cost.lines) {
    R.push([srcOut(L.cat), itemOut(L), csvNum(L.qty, 6), unitLabelOut(L.unit), L.poz || L.ref?.poz || '', L.pozDesc || '', L.listName || '', L.poz ? csvNum(L.wastePct, 2) : '', L.poz ? csvNum(L.qtyGross, round(L.qty, 3) === L.qty ? 3 : 6) : '',
      L.poz ? unitLabelOut(L.priceUnit) : '', L.unitPrice != null ? csvFull(L.unitPrice) : '', L.currency || '', L.rate != null && L.currency !== cur ? csvNum(L.rate, 6) : '',
      L.status === 'ok' || L.status === 'warn' ? csvNum(L.amount) : L.amountForeign != null ? `(${csvNum(L.amountForeign)} ${L.currency})` : '',
      L.status === 'ok' || L.status === 'warn' ? csvNum(L.labor) : '', L.status === 'ok' || L.status === 'warn' ? csvNum(L.material) : '',
      [STATUS_TEXT[L.status] ? tOut(STATUS_TEXT[L.status]) : '', ...(L.warningsOut || L.warnings)].filter(Boolean).join('; ')]);
  }
  R.push([], [tOut('Kategori toplamları'), '', '', '', '', '', '', '', '', '', '', '', '', tOut('Tutar ({cur})', { cur }), tOut('İşçilik ({cur})', { cur }), tOut('Malzeme ({cur})', { cur }), tOut('Fire payı ({cur})', { cur })]);
  for (const c of cost.byCat) R.push([srcOut(c.cat), '', '', '', '', '', '', '', '', '', '', '', '', csvNum(c.amount), csvNum(c.labor), csvNum(c.material), csvNum(c.waste)]);
  if (cost.byPanel.length) {
    R.push([], [tOut('Pano toplamları'), '', '', '', '', '', '', '', '', '', '', '', '', tOut('Tutar ({cur})', { cur })]);
    for (const p of cost.byPanel) R.push([p.panel === UNASSIGNED ? tOut(UNASSIGNED) : p.panel, '', '', '', '', '', '', '', '', '', '', '', '', csvNum(p.amount)]);
  }
  R.push([], [tOut('Ara toplam (fire dahil)'), '', '', '', '', '', '', '', '', '', '', '', '', csvNum(cost.subtotal)],
    ['  ' + tOut('içinde fire payı'), '', '', '', '', '', '', '', '', '', '', '', '', csvNum(cost.waste)],
    ['  ' + tOut('içinde işçilik'), '', '', '', '', '', '', '', '', '', '', '', '', csvNum(cost.labor)]);
  if (cost.vatOn) R.push([`${tOut('KDV')} ${pctOut(csvNum(cost.vatPct))}`, '', '', '', '', '', '', '', '', '', '', '', '', csvNum(cost.vat)]);
  R.push([tOut('Genel toplam'), '', '', '', '', '', '', '', '', '', '', '', '', csvNum(cost.total)]);
  for (const [c, v] of Object.entries(cost.unconverted)) R.push([tOut('Kuru girilmeyen ({cur})', { cur: c }), '', '', '', '', '', '', '', '', '', '', '', '', `${csvNum(v)} ${c}`]);
  const all = [...(cost.notes || []), ...notes.map((n) => tOut(n))];
  if (all.length) { R.push([]); for (const n of all) R.push([tOut('Not'), n]); }
  return toCsv(R);
}

/** Rapor/arayüz için sabit notlar (kabuller) */
export const COST_NOTES = [
  N_('Miktarlar METRAJ kurallarıyla (pano cetvelleri ve çizimdeki bloklar) hesaplanmıştır; kablo boylarına pano içi bağlantı payı eklenmemiştir.'),
  N_('Birim fiyatlar kullanıcının yüklediği fiyat listesindendir ve işçilik dahil kabul edilir; işçilik payı yalnız dökümdür (toplama ayrıca eklenmez).'),
  N_('Fire, satın alınacak miktarı artırır: q′ = q·(1 + fire/100). Satır tutarları kuruşa yuvarlanıp toplanmıştır.'),
  N_('KDV oranı kullanıcı girdisidir (3065 sayılı KDV Kanunu md. 28: oranlar Cumhurbaşkanı kararıyla belirlenir); güncel oran proje tarihinde doğrulanmalıdır.'),
];
