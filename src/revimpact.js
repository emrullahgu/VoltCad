// Revizyon etki raporu (Ü8A, ürünleşme planı §7.2 madde 1) — saf mantık, DOM yok.
// Kayıt / arayüz: src/ext/revimpact.js · PDF: src/revimpactreport.js · belge: docs/features/revimpact.md · testler: tests/revimpact.test.js
//
// Bir çizimin / projenin iki revizyonunu (eski = referans, yeni = güncel) karşılaştırır ve şunları tek yapıda toplar:
//   drawing  çizim farkı (src/compare.js compareDocs; A = yeni, B = eski): tür sayıları + katman bazında dağılım
//   panels   pano cetveli farkı (comparePanels) + her iki tarafta computeProject sonuçları (kurulu/talep gücü, ana şalter,
//            besleme gerilim düşümü, en kötü Σ%e, Ik3, faz dengesizliği) ve devre bazında hesap sonucu farkı
//   cables   kablo / kesit değişiklikleri (devre ve pano beslemesi) ve yük değişince yetersiz kalan kesitler (S < Sgerekli)
//   loads    proje toplamı: kurulu güç ΣPk, talep gücü (kök panoların Pt toplamı)
//   boq      metraj / keşif farkı (src/boqcost.js costQuantities + src/progress/revdiff.js quantityDiff; fiyat verilirse tutar)
//   findings yeni çıkan ve giderilen pano uygunsuzlukları (src/rules.js "panel" paketi her iki revizyonda)
//   redo     yeniden yapılması gereken hesaplar / raporlar: değişen alan → hesap eşlemesi (FIELD_CALCS, PANEL_CALCS, katman
//            kuralları), her birinin gerekçe satırlarıyla
// Varsayım: eşleme pano adıyla, devre satırı devre numarasıyla yapılır (compare.js / autocircuit.js panelDiff ile aynı).
import { comparePanels, panelList, statsOf, KINDS } from './compare.js';
import { compareForRevision } from './revisions.js';
import { computeProject } from './panel.js';
import { costQuantities, computeCost, normalizeState as normalizeCost } from './boqcost.js';
import { quantityDiff, pricesFromCost, mergePrices } from './progress/revdiff.js';
import { evaluate } from './rules.js';
import { LINYE_LAYER } from './electrical.js';
import { TB_LAYER } from './titleblock.js';
import { tOut, tcOut, N_, numLocale, getOutLang } from './i18n.js';
import { csvRow } from './csvout.js';
import { srcOut, itemOut } from './i18nout.js';
import { unitLabelOut } from './prices.js';
import { cableShown } from './cabletext.js';

export const REVIMPACT_FORMAT = 'voltcad-revimpact';
export const REVIMPACT_VERSION = 1;

/** Yeniden yapılabilecek hesap / rapor kataloğu (sıra raporda korunur). cmd: ilgili VoltCAD komutu */
export const CALCS = Object.freeze([
  { id: 'panel', label: N_('Pano cetveli'), cmd: 'PANO' },
  { id: 'demand', label: N_('Kurulu / talep gücü ve ana şalter'), cmd: 'PANO' },
  { id: 'vd', label: N_('Gerilim düşümü (%e, Σ%e)'), cmd: 'PANO' },
  { id: 'iz', label: N_('Kablo akım taşıma kapasitesi (Iz′) ve kesit'), cmd: 'PANO' },
  { id: 'prot', label: N_('Koruma koordinasyonu (Ib ≤ In ≤ Iz′)'), cmd: 'PANO' },
  { id: 'loop', label: N_('Otomatik kesme / döngü empedansı (Zs)'), cmd: 'PANO' },
  { id: 'rcd', label: N_('Kaçak akım koruması (KAK)'), cmd: 'PANO' },
  { id: 'sc', label: N_('Kısa devre (IEC 60909) ve kesme kapasitesi'), cmd: 'KISADEVRE' },
  { id: 'sel', label: N_('Seçicilik'), cmd: 'SECICILIK' },
  { id: 'balance', label: N_('Faz dengesi'), cmd: 'PANO' },
  { id: 'motor', label: N_('Motor kalkışı'), cmd: 'MOTORKALKIS' },
  { id: 'singleline', label: N_('Tek hat / kolon şeması'), cmd: 'TEKHAT' },
  { id: 'lighting', label: N_('Aydınlatma hesabı'), cmd: 'AYDINLATMA' },
  { id: 'earthing', label: N_('Topraklama hesabı'), cmd: 'TOPRAKLAMA' },
  { id: 'boq', label: N_('Metraj'), cmd: 'METRAJ' },
  { id: 'cost', label: N_('Keşif / maliyet'), cmd: 'MALIYET' },
  { id: 'report', label: N_('İç tesisat hesap raporu'), cmd: 'RAPOR' },
  { id: 'sheets', label: N_('Paftalar ve revizyon tablosu'), cmd: 'REVIZYON' },
]);
export const CALC_IDS = CALCS.map((c) => c.id);
export const calcLabel = (id) => tOut(CALCS.find((c) => c.id === id)?.label || id);

/** Devre alanı → etkilenen hesaplar (bilinmeyen alan: pano cetveli + rapor) */
export const FIELD_CALCS = Object.freeze({
  P: ['demand', 'vd', 'iz', 'prot', 'balance', 'report'],
  cos: ['demand', 'vd', 'iz', 'prot', 'report'],
  kind: ['demand', 'vd', 'report'],
  eta: ['demand', 'motor', 'prot', 'report'], kst: ['motor', 'sel', 'report'],
  L: ['vd', 'loop', 'boq', 'cost', 'report'],
  cable: ['vd', 'iz', 'prot', 'loop', 'boq', 'cost', 'singleline', 'report'],
  S: ['vd', 'iz', 'prot', 'loop', 'boq', 'cost', 'singleline', 'report'],
  mat: ['vd', 'iz', 'loop', 'boq', 'cost', 'report'], n: ['vd', 'iz', 'loop', 'boq', 'cost', 'report'], Spe: ['loop', 'report'],
  ins: ['iz', 'prot', 'report'], method: ['iz', 'prot', 'report'], Iz: ['iz', 'prot', 'report'], group: ['iz', 'prot', 'report'],
  groundTemp: ['iz', 'prot', 'report'], ksoil: ['iz', 'prot', 'report'], kgBuried: ['iz', 'prot', 'report'],
  In: ['prot', 'loop', 'sel', 'singleline', 'boq', 'cost', 'report'],
  curve: ['prot', 'loop', 'sel', 'singleline', 'boq', 'cost', 'report'],
  devKind: ['prot', 'loop', 'sel', 'singleline', 'boq', 'cost', 'report'], Ii: ['loop', 'sel', 'report'],
  catalogId: ['prot', 'loop', 'motor', 'sel', 'sc', 'boq', 'cost', 'report'], tcc: ['prot', 'loop', 'motor', 'sel', 'sc', 'report'],
  rcd: ['rcd', 'loop', 'singleline', 'boq', 'cost', 'report'], rcdIdn: ['rcd', 'loop', 'boq', 'cost', 'report'], rcdType: ['rcd', 'boq', 'cost', 'report'], loadType: ['rcd', 'motor', 'report'], rcd6dc: ['rcd', 'report'],
  phase: ['balance', 'vd', 'singleline', 'boq', 'cost', 'report'],
  busway: ['vd', 'iz', 'sc', 'loop', 'boq', 'cost', 'singleline', 'report'],
  desc: ['singleline'], no: ['singleline'],
});
/** Pano alanı → etkilenen hesaplar (nokta yolu: feeder.S → 'feeder') */
export const PANEL_CALCS = Object.freeze({
  U: ['vd', 'sc', 'loop', 'demand', 'report'], U1: ['vd', 'loop', 'report'], x: ['vd', 'sc', 'report'],
  ks: ['demand', 'report'], demand: ['demand', 'report'], demandProfile: ['demand', 'report'],
  feeder: ['vd', 'iz', 'sc', 'loop', 'sel', 'boq', 'cost', 'singleline', 'report'],
  Ze: ['loop', 'sc', 'report'], Ik3: ['sc', 'report'], Icn: ['sc', 'report'],
  mainIn: ['demand', 'sel', 'prot', 'singleline', 'boq', 'cost', 'report'], mainKind: ['sel', 'singleline', 'boq', 'cost', 'report'],
  mainCurve: ['sel', 'singleline', 'report'], mainIi: ['sel', 'report'], mainIix: ['sel', 'report'], mainCatalogId: ['sel', 'sc', 'boq', 'cost', 'report'],
  mainRcd: ['rcd', 'singleline', 'boq', 'cost', 'report'], mainRcdType: ['rcd', 'boq', 'cost', 'report'],
  parent: ['demand', 'vd', 'sc', 'loop', 'sel', 'singleline', 'report'], supply: ['vd', 'report'],
  method: ['iz', 'prot', 'report'], ambient: ['iz', 'prot', 'report'], group: ['iz', 'prot', 'report'], groupMode: ['iz', 'prot', 'report'],
  groundTemp: ['iz', 'prot', 'report'], ksoil: ['iz', 'prot', 'report'], kgBuried: ['iz', 'prot', 'report'],
  limit: ['vd', 'report'], limitLight: ['vd', 'report'], limitSocket: ['vd', 'report'], limitMotor: ['vd', 'report'], limitTotal: ['vd', 'report'],
});
/** Devre kaldırılınca etkilenen hesaplar (vd: besleme yükü ve Σ%e değişir) */
const ROW_DEL_CALCS = ['panel', 'demand', 'vd', 'balance', 'sel', 'singleline', 'boq', 'cost', 'report'];
/** Devre eklenince: ayrıca yeni devrenin kendi denetimleri (kesit, koruma, Zs; KAK'lıysa KAK, motorsa kalkış) */
export const rowAddCalcs = (r) => [...ROW_DEL_CALCS, 'iz', 'prot', 'loop', ...(r?.rcd ? ['rcd'] : []), ...(r?.kind === 'motor' ? ['motor'] : [])];
/** Pano eklenip kaldırılınca etkilenen hesaplar */
const PANEL_ADD_CALCS = ['panel', 'demand', 'vd', 'iz', 'prot', 'loop', 'sc', 'sel', 'singleline', 'boq', 'cost', 'report'];

/** Çizim katmanı kuralları: katman adı (büyük harf, Türkçe harfler sadeleştirilmiş) → hesaplar */
export const LAYER_RULES = Object.freeze([
  { re: /^E-AYD|AYDINLATMA|LIGHT/, calcs: ['lighting', 'demand', 'boq', 'cost', 'report'], why: N_('aydınlatma katmanında değişiklik') },
  { re: /^E-TOPRAK|TOPRAKLAMA|EARTH|PARAFUDR/, calcs: ['earthing', 'boq', 'cost', 'report'], why: N_('topraklama katmanında değişiklik') },
  { re: new RegExp('^' + LINYE_LAYER + '$'), calcs: ['panel', 'vd', 'loop', 'boq', 'cost'], why: N_('linye güzergâhı değişti (cetvel boyları çizimden güncellenmeli)') },
  { re: /^E-PRIZ|^E-PANO|^E-MOTOR|^E-GUC/, calcs: ['panel', 'demand', 'boq', 'cost'], why: N_('yük / pano sembollerinde değişiklik (cetvel çizimden güncellenmeli)') },
  { re: /^E-ZAYIF/, calcs: ['boq', 'cost'], why: N_('zayıf akım katmanında değişiklik') },
  { re: /^E-TEK-HAT|^E-KOLON/, calcs: ['singleline'], why: N_('tek hat / kolon şeması çiziminde değişiklik') },
]);
const TR_FOLD = { 'İ': 'I', 'ı': 'I', 'Ş': 'S', 'ş': 'S', 'Ğ': 'G', 'ğ': 'G', 'Ü': 'U', 'ü': 'U', 'Ö': 'O', 'ö': 'O', 'Ç': 'C', 'ç': 'C' };
export const foldLayer = (s) => String(s ?? '').replace(/[İıŞşĞğÜüÖöÇç]/g, (c) => TR_FOLD[c]).toUpperCase();

/** Devre alanlarının okunur adları (rapor dili) */
const FIELD_LABELS = {
  P: N_('Güç (kW)'), cos: 'cos φ', kind: N_('Tür'), eta: N_('Verim'), kst: 'Ist/In', L: N_('Boy (m)'), cable: N_('Kablo'), S: N_('Kesit (mm²)'),
  mat: N_('İletken'), n: N_('Paralel kablo'), Spe: N_('PE kesiti (mm²)'), method: N_('Döşeme yöntemi'), Iz: 'Iz (A)', In: N_('Sigorta In (A)'), curve: N_('Eğri'), devKind: N_('Kompakt şalter (MCCB)'), Ii: 'Ii (A)',
  rcd: N_('KAK'), rcdIdn: N_('KAK IΔn (mA)'), rcdType: N_('KAK tipi'), loadType: N_('Yük türü'), rcd6dc: N_('6 mA DC algılama'), phase: N_('Faz'), desc: N_('Açıklama'), no: N_('No'),
  U: N_('Gerilim U (V)'), U1: N_('Faz gerilimi U₀ (V)'), ks: N_('Eşzamanlılık katsayısı'), feeder: N_('Besleme hattı'), busway: N_('Bara kanalı'), Ze: 'Ze (Ω)', Ik3: 'Ik3 (kA)', Icn: 'Icn (kA)',
  mainIn: N_('Ana şalter In (A)'), mainKind: N_('Ana şalter tipi'), mainRcd: N_('Giriş KAK (mA)'), parent: N_('Üst pano'), supply: N_('Besleme şekli'),
};
export const fieldLabelOut = (k) => (k === 'curve' ? tcOut('açma', 'Eğri') : FIELD_LABELS[k] ? tOut(FIELD_LABELS[k]) : String(k));

const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
const fin = (v) => (Number.isFinite(+v) && v !== '' && v != null ? +v : null);
const r3 = (v) => (v == null ? null : Math.round(v * 1000) / 1000);
/** Sayı biçimi (rapor dili) */
export function fmtNum(v, d = 2) {
  if (v == null || !Number.isFinite(+v)) return '—';
  return (+v).toLocaleString(numLocale(getOutLang()), { minimumFractionDigits: 0, maximumFractionDigits: d });
}
/** Alan değeri (rapor dili, kısa) */
export function fmtVal(v) {
  if (v == null || v === '') return '—';
  if (typeof v === 'boolean') return v ? tOut('var') : tOut('yok');
  if (typeof v === 'number') return fmtNum(v, 3);
  if (isObj(v)) return Object.entries(v).filter(([, x]) => x !== '' && x != null && typeof x !== 'object').map(([k, x]) => `${k}=${typeof x === 'number' ? fmtNum(x, 3) : x}`).join(', ').slice(0, 80) || '—';
  return String(v).slice(0, 80);
}

// ---------------------------------------------------------------- hesap sonuçları

function safeCompute(list, src) {
  try { return { res: list.length ? computeProject(list, src) : new Map(), error: null }; }
  catch (err) { return { res: null, error: String(err?.message || err) }; }
}
/** Pano sonucu özeti (her iki taraf için aynı alanlar) */
export function panelSummary(res) {
  if (!res) return null;
  const real = (res.rows || []).filter((r) => !r.virtual);
  let maxPct = null, maxCum = null;
  for (const r of res.rows || []) {
    if (Number.isFinite(r.pct)) maxPct = Math.max(maxPct ?? -Infinity, r.pct);
    if (Number.isFinite(r.cum)) maxCum = Math.max(maxCum ?? -Infinity, r.cum);
  }
  return {
    Pk: r3(res.Pk), Pt: r3(res.Pt), It: r3(res.It), cos: r3(res.cos), main: fin(res.main), feedPct: r3(res.feed?.pct), cumFeed: r3(res.cumFeed),
    maxPct: r3(maxPct), maxCum: r3(maxCum), Ik3: r3(res.Ik3), Ze: r3(res.Ze), unbalance: r3(res.unbalance), circuits: real.length,
    Pinst: r3(real.reduce((s, r) => s + (+r.Pel || 0), 0)),
  };
}
/** Devre sonucu özeti */
export function rowSummary(row) {
  if (!row) return null;
  return {
    P: fin(row.P), Pel: r3(row.Pel), I: r3(row.I), cable: row.cable ?? '', S: fin(row.S), L: fin(row.L), In: fin(row.InUsed), curve: row.curve || '',
    pct: r3(row.pct), cum: r3(row.cum), IzC: r3(row.IzC), Sneed: fin(row.Sneed), okIz: row.okIz ?? null, loopOk: row.loop ? row.loop.ok ?? null : null,
  };
}
const SUMMARY_KEYS = ['Pk', 'Pt', 'It', 'main', 'feedPct', 'maxCum', 'Ik3', 'Ze', 'unbalance'];
export const SUMMARY_LABELS = {
  Pk: N_('Kurulu güç Pk (kW)'), Pt: N_('Talep gücü Pt (kW)'), It: N_('Talep akımı Ib (A)'), main: N_('Ana şalter (A)'), feedPct: N_('Besleme %e'),
  maxCum: N_('En kötü Σ%e'), Ik3: 'Ik3 (kA)', Ze: 'Ze (Ω)', unbalance: N_('Faz dengesizliği (%)'),
};
const changedNum = (a, b, tol = 1e-3) => (a == null) !== (b == null) || (a != null && Math.abs(a - b) > tol * Math.max(1, Math.abs(a)));

// ---------------------------------------------------------------- yardımcılar

const pathHead = (k) => String(k).split('.')[0];
const calcsForCircuitField = (f) => FIELD_CALCS[f] || ['panel', 'report'];
/** İç kayıt alanı (ör. AUTODEVRE'nin row._autoDesc'i): mühendislik verisi değildir, farka girmez */
const isInternal = (f) => pathHead(f).startsWith('_');
/** Pano farkı, iç kayıt alanları atılmış (geriye fark kalmayan pano listeden düşer) */
function panelChanges(listN, listO) {
  return comparePanels(listN, listO)
    .map((d) => ({ ...d, props: d.props.filter((p) => !isInternal(p.key)), rows: { ...d.rows, changed: d.rows.changed.filter((c) => !isInternal(c.field)) } }))
    .filter((d) => d.kind !== 'modified' || d.props.length || d.rows.added.length || d.rows.deleted.length || d.rows.changed.length);
}
/** Numaranın nth. geçişi (panelDiff nth): yinelenen devre numarasında ilk satırın sonucu ikincisine yazılmasın */
const nthRow = (rows, no, nth = 0) => (rows || []).filter((x) => x && !x.virtual && String(x.no) === String(no))[nth];
const calcsForPanelField = (f) => PANEL_CALCS[pathHead(f)] || ['panel', 'report'];

/** Gerekçe toplayıcı: calc → [{text, panel, circuit}] (yinelenen metin bir kez) */
function makeRedo() {
  const m = new Map();
  const add = (ids, text, refs = {}) => {
    for (const id of [].concat(ids)) {
      if (!CALC_IDS.includes(id)) continue;
      if (!m.has(id)) m.set(id, []);
      const L = m.get(id);
      if (L.length >= 200 || L.some((x) => x.text === text)) continue;
      L.push({ text, panel: refs.panel ?? null, circuit: refs.circuit != null ? String(refs.circuit) : null });
    }
  };
  const list = () => CALCS.filter((c) => m.has(c.id)).map((c) => ({ id: c.id, label: tOut(c.label), cmd: c.cmd, reasons: m.get(c.id) }));
  return { add, list, has: (id) => m.has(id) };
}

/** Hat adı: bara kanalında tip adı, kabloda kablo adı, o da yoksa kesit */
const lineText = (c) => cableShown(c, tOut) || (c?.S != null ? `${c.S} mm²` : '');
/** Bara kanalı kesitle karşılaştırılmaz (null): satırda kalan eski kablo kesiti yön göstermez */
const lineS = (c) => (c?.busway ? null : c?.S);
/** Kesit adını karşılaştırır: daha büyük / küçük / aynı kesit farklı tip */
function sectionDir(a, b) {
  const sa = fin(a), sb = fin(b);
  if (sa == null || sb == null || sa === sb) return 'type';
  return sb > sa ? 'up' : 'down';
}

// ---------------------------------------------------------------- ana işlev

/**
 * Revizyon etkisi.
 * @param {{old: {doc?, project?}, new: {doc?, project?}, cost?: object, prices?: Map, compare?: object, meta?: object}} input
 *   old / new: {doc: CadDocument (model), project: {list, source} pano projesi, extra?: o revizyonun elle eklenen metraj kalemleri
 *   (verilmezse cost'unkiler)}. cost: MALIYET durumu (project.ext.boqcost; fiyat ve
 *   keşif kuralları). prices: hazır fiyat haritası (anahtar → {price, poz}); verilirse cost'un fiyatlarından önce gelir.
 *   compare: compareDocs seçenekleri (tolerans vb.).
 * @returns {object} etki yapısı (bkz. dosya başı)
 */
export function revisionImpact(input = {}, opts = {}) {
  const t0 = Date.now();
  const O = input.old || {}, N = input.new || {};
  const projO = O.project || null, projN = N.project || null;
  const redo = makeRedo();
  const warnings = [];
  // Pano projesi yalnız bir tarafta varsa (ör. eski revizyon DWG / DXF) karşılaştırma yapılamaz: tüm tesisat "eklendi" görünürdü.
  // Boş pano listesi ({list: []}) "proje yok" değildir: orada panolar gerçekten eklenmiştir.
  const panelsSkipped = !projO !== !projN;
  if (panelsSkipped) warnings.push(projN ? tOut('Eski revizyonda pano projesi yok (DWG / DXF): pano, yük, uygunsuzluk ve cetvel metrajı karşılaştırılmadı')
    : tOut('Yeni revizyonda pano projesi yok: pano, yük, uygunsuzluk ve cetvel metrajı karşılaştırılmadı'));
  const listO = panelsSkipped ? [] : panelList(projO), listN = panelsSkipped ? [] : panelList(projN);

  // ---- çizim farkı
  let drawing = null;
  if (O.doc && N.doc) {
    let res = null;
    try { res = compareForRevision(N.doc, O.doc, { ...(input.compare || {}), panels: false }); }
    catch (err) { warnings.push(tOut('Çizim karşılaştırılamadı: {msg}', { msg: err.message })); }
    if (res) {
      const byLayer = new Map();
      for (const it of res.items) {
        const L = String(it.layer ?? '0');
        let x = byLayer.get(L);
        if (!x) byLayer.set(L, (x = { layer: L, added: 0, deleted: 0, modified: 0, moved: 0, props: 0, total: 0 }));
        x[it.kind]++; x.total++;
      }
      const layers = [...byLayer.values()].sort((a, b) => b.total - a.total || a.layer.localeCompare(b.layer, 'tr'));
      const stats = res.stats || statsOf(res);
      drawing = { stats, counts: res.counts, layers, layerDefs: res.layers, blocks: res.blocks, total: res.items.length, tol: res.tol, items: opts.keepItems ? res.items : undefined };
      for (const L of layers) {
        const f = foldLayer(L.layer);
        for (const rule of LAYER_RULES) if (rule.re.test(f)) redo.add(rule.calcs, tOut('{layer}: {why} ({n} nesne)', { layer: L.layer, why: tOut(rule.why), n: L.total }));
      }
      if (res.items.length || res.layers.length || res.blocks.length) redo.add('sheets', tOut('Çizimde {n} nesne farkı: paftalara revizyon satırı / bulutu eklenmeli', { n: res.items.length }));
      if (layers.some((L) => foldLayer(L.layer) === foldLayer(TB_LAYER))) redo.add('sheets', tOut('Pafta çerçevesi / antet değişti: antet alanlarını kontrol edin'));
    }
  } else if (O.doc || N.doc) warnings.push(tOut('Çizim yalnız bir revizyonda var: çizim farkı atlandı'));

  // ---- pano farkı + hesap sonuçları
  const cO = safeCompute(listO, projO?.source || null), cN = safeCompute(listN, projN?.source || null);
  if (cO.error) warnings.push(tOut('Eski revizyonda pano hesabı yapılamadı: {msg}', { msg: cO.error }));
  if (cN.error) warnings.push(tOut('Yeni revizyonda pano hesabı yapılamadı: {msg}', { msg: cN.error }));
  const pdiff = panelChanges(listN, listO);
  const byNameO = new Map(listO.map((p) => [String(p.name), p])), byNameN = new Map(listN.map((p) => [String(p.name), p]));
  const panels = [], cables = [];
  for (const d of pdiff) {
    const name = String(d.name);
    const pO = byNameO.get(name), pN = byNameN.get(name);
    const sO = panelSummary(cO.res?.get?.(name)), sN = panelSummary(cN.res?.get?.(name));
    const entry = { name, kind: d.kind, props: d.props, rows: { added: d.rows.added, deleted: d.rows.deleted, changed: d.rows.changed }, before: sO, after: sN, circuits: [] };
    const refs = { panel: name };
    if (d.kind === 'added') redo.add(PANEL_ADD_CALCS, tOut('{panel}: yeni pano eklendi', refs), refs);
    else if (d.kind === 'deleted') redo.add(PANEL_ADD_CALCS, tOut('{panel}: pano kaldırıldı', refs), refs);
    for (const p of d.props) {
      redo.add(calcsForPanelField(p.key), tOut('{panel}: {field} {from} → {to}', { panel: name, field: fieldLabelOut(pathHead(p.key)), from: fmtVal(p.from), to: fmtVal(p.to) }), refs);
      if (pathHead(p.key) === 'feeder') {
        const a = p.from || {}, b = p.to || {};
        if (lineText(a) !== lineText(b) || String(a.cable ?? '') !== String(b.cable ?? '') || fin(a.S) !== fin(b.S)) cables.push({ panel: name, circuit: null, desc: tOut('Besleme hattı'), from: lineText(a), to: lineText(b), Sfrom: fin(lineS(a)), Sto: fin(lineS(b)), dir: sectionDir(lineS(a), lineS(b)), feeder: true });
      }
    }
    for (const r of d.rows.added) redo.add(rowAddCalcs(r), tOut('{panel}/{no}: devre eklendi ({desc}, {P} kW)', { panel: name, no: r.no ?? '?', desc: r.desc || '—', P: fmtNum(fin(r.P)) }), { panel: name, circuit: r.no });
    for (const r of d.rows.deleted) redo.add(ROW_DEL_CALCS, tOut('{panel}/{no}: devre kaldırıldı ({desc}, {P} kW)', { panel: name, no: r.no ?? '?', desc: r.desc || '—', P: fmtNum(fin(r.P)) }), { panel: name, circuit: r.no });
    // değişen satırlar: alan → hesap; kablo listesi
    const byNo = new Map();
    for (const c of d.rows.changed) { const k = JSON.stringify([c.no, c.nth || 0]); if (!byNo.has(k)) byNo.set(k, []); byNo.get(k).push(c); }
    for (const chs of byNo.values()) {
      const { no, nth } = chs[0];
      const rowO = nthRow(cO.res?.get?.(name)?.rows, no, nth), rowN = nthRow(cN.res?.get?.(name)?.rows, no, nth);
      const cref = { panel: name, circuit: no };
      for (const c of chs) redo.add(calcsForCircuitField(c.field), tOut('{panel}/{no}: {field} {from} → {to}', { panel: name, no, field: fieldLabelOut(c.field), from: fmtVal(c.from), to: fmtVal(c.to) }), cref);
      const cab = chs.find((c) => c.field === 'cable'), sec = chs.find((c) => c.field === 'S' || c.field === 'busway');
      if (cab || sec) {
        const cO2 = nthRow(pO?.circuits, no, nth), cN2 = nthRow(pN?.circuits, no, nth);
        cables.push({ panel: name, circuit: String(no), desc: cN2?.desc || cO2?.desc || '', from: lineText(cO2), to: lineText(cN2), Sfrom: fin(lineS(cO2)), Sto: fin(lineS(cN2)), dir: sectionDir(lineS(cO2), lineS(cN2)), feeder: false });
      }
      entry.circuits.push({ no: String(no), desc: rowN?.desc || rowO?.desc || '', fields: chs.map((c) => ({ field: c.field, from: c.from, to: c.to })), before: rowSummary(rowO), after: rowSummary(rowN) });
    }
    // pano sonuç özetleri değiştiyse (alan değişmeden de değişebilir: üst pano, kaynak) → ilgili hesap
    if (sO && sN) {
      if (changedNum(sO.Ik3, sN.Ik3) || changedNum(sO.Ze, sN.Ze)) redo.add(['sc', 'loop'], tOut('{panel}: Ik3 {a} → {b} kA, Ze {za} → {zb} Ω', { panel: name, a: fmtNum(sO.Ik3, 2), b: fmtNum(sN.Ik3, 2), za: fmtNum(sO.Ze, 3), zb: fmtNum(sN.Ze, 3) }), refs);
      if (changedNum(sO.main, sN.main)) redo.add(['sel', 'singleline', 'boq'], tOut('{panel}: ana şalter {a} A → {b} A', { panel: name, a: fmtNum(sO.main, 0), b: fmtNum(sN.main, 0) }), refs);
    }
    panels.push(entry);
  }
  // alanı değişmeyen ama sonucu değişen panolar (ör. üst panonun beslemesi değişti): yalnız özet satırı
  for (const [name] of byNameN) {
    if (!byNameO.has(name) || panels.some((p) => p.name === name)) continue;
    const sO = panelSummary(cO.res?.get?.(name)), sN = panelSummary(cN.res?.get?.(name));
    if (!sO || !sN || !SUMMARY_KEYS.some((k) => changedNum(sO[k], sN[k]))) continue;
    panels.push({ name, kind: 'result', props: [], rows: { added: [], deleted: [], changed: [] }, before: sO, after: sN, circuits: [] });
    redo.add(['vd', 'sc', 'loop', 'report'], tOut('{panel}: cetvel aynı, sonuçları üst pano / kaynak değişikliğiyle değişti', { panel: name }), { panel: name });
  }

  // otomatik seçilen sigorta (In = 0) değiştiyse: cetvelde In alanı aynı kalır ama Zs sınırı, koruma ve seçicilik değişir
  for (const pn of listN) {
    const name = String(pn.name), rowsO = cO.res?.get?.(name)?.rows;
    if (!rowsO) continue;
    const typed = new Set((pdiff.find((d) => String(d.name) === name)?.rows.changed || []).filter((c) => c.field === 'In').map((c) => JSON.stringify([String(c.no), c.nth || 0])));
    const seen = new Map();
    for (const row of cN.res?.get?.(name)?.rows || []) {
      if (row.virtual) continue;
      const nth = seen.get(String(row.no)) || 0; seen.set(String(row.no), nth + 1);
      if (typed.has(JSON.stringify([String(row.no), nth]))) continue;
      const old = nthRow(rowsO, row.no, nth);
      if (!old || fin(old.InUsed) === fin(row.InUsed)) continue;
      redo.add(FIELD_CALCS.In, tOut('{panel}/{no}: In {a} → {b} A (otomatik)', { panel: name, no: row.no, a: fmtNum(fin(old.InUsed), 0), b: fmtNum(fin(row.InUsed), 0) }), { panel: name, circuit: row.no });
    }
  }

  // yük değişince kesiti yetersiz kalan devreler (yeni revizyonda S < Sgerekli)
  const undersized = [];
  for (const pn of listN) {
    const res = cN.res?.get?.(String(pn.name));
    for (const row of res?.rows || []) {
      if (row.virtual || row.busway || !(row.Sneed > 0) || !(+row.S > 0) || row.Sneed <= +row.S + 1e-9) continue;
      const rowOld = cO.res?.get?.(String(pn.name))?.rows?.find((x) => !x.virtual && String(x.no) === String(row.no));
      const wasOk = !rowOld || !(rowOld.Sneed > +rowOld.S + 1e-9);
      if (!wasOk) continue; // eski revizyonda da yetersizdi: yeni sorun değil (bulgu listesinde görünür)
      undersized.push({ panel: String(pn.name), circuit: String(row.no), desc: row.desc || '', S: +row.S, Sneed: row.Sneed, cable: row.cable || '' });
      redo.add(['iz', 'vd'], tOut('{panel}/{no}: kesit {S} mm² artık yetersiz (gereken {need} mm²)', { panel: pn.name, no: row.no, S: fmtNum(+row.S), need: fmtNum(row.Sneed) }), { panel: pn.name, circuit: row.no });
    }
  }

  // ---- proje toplamları
  const totals = (list, comp) => {
    if (!comp.res) return null;
    let Pinst = 0, Pt = 0, n = 0;
    const names = new Set(list.map((p) => String(p.name)));
    for (const pn of list) {
      const r = comp.res.get(String(pn.name));
      if (!r) continue;
      n += (r.rows || []).filter((x) => !x.virtual).length;
      Pinst += (r.rows || []).filter((x) => !x.virtual).reduce((s, x) => s + (+x.Pel || 0), 0);
      if (!pn.parent || !names.has(String(pn.parent))) Pt += +r.Pt || 0;
    }
    return { panels: list.length, circuits: n, Pinst: r3(Pinst), Pt: r3(Pt) };
  };
  const loads = panelsSkipped ? { before: null, after: null } : { before: totals(listO, cO), after: totals(listN, cN) };
  if (loads.before && loads.after) {
    loads.dPinst = r3(loads.after.Pinst - loads.before.Pinst);
    loads.dPt = r3(loads.after.Pt - loads.before.Pt);
    loads.pctPt = loads.before.Pt > 0 ? r3(loads.dPt / loads.before.Pt * 100) : null;
  }

  // ---- metraj / keşif farkı
  let boq = null;
  try {
    const cs = normalizeCost(input.cost ? JSON.parse(JSON.stringify(input.cost)) : null);
    const qo = { nested: cs.nested, linear: cs.linear, linearRules: cs.linearRules };
    const bothDocs = !!(O.doc && N.doc); // çizim yalnız bir taraftaysa sembol / kanal metrajı da karşılaştırılamaz
    const qO = costQuantities(listO, bothDocs ? O.doc : null, projO?.source || null, { ...qo, extra: O.extra || cs.extra, project: projO || {} });
    const qN = costQuantities(listN, bothDocs ? N.doc : null, projN?.source || null, { ...qo, extra: N.extra || cs.extra, project: projN || {} });
    let prices = input.prices instanceof Map ? new Map(input.prices) : new Map();
    if (input.cost) {
      // yalnız eski revizyonda olan kalemler (kablo tipi değişti, devre kalktı) de fiyatlanır; yoksa eski tutar eksik kalırdı
      const inNew = new Set(qN.rows.map((r) => r.key + '|' + r.unit));
      const eski = qO.rows.filter((r) => !inNew.has(r.key + '|' + r.unit)); // aynı kalemin birimi değiştiyse eski birimin fiyatı da gerekir
      prices = mergePrices(prices, pricesFromCost(computeCost(qN.rows, cs)), pricesFromCost(computeCost(eski, cs)));
    }
    boq = quantityDiff(qO.rows, qN.rows, { prices });
    boq.currency = cs.currency || '';
    boq.issues = [...new Set([...(qO.issues || []), ...(qN.issues || [])])].slice(0, 20);
    if (boq.rows.length) {
      redo.add('boq', tOut('Metraj: {a} kalem eklendi, {c} değişti, {r} kalktı', { a: boq.counts.added, c: boq.counts.changed, r: boq.counts.removed }));
      redo.add('cost', boq.totals.pct != null ? tOut('Keşif tutarı {d} {cur} değişti (%{pct})', { d: fmtNum(boq.totals.d), cur: boq.currency, pct: fmtNum(boq.totals.pct) }) : tOut('Metraj değişti: keşif yeniden fiyatlanmalı'));
    }
  } catch (err) { warnings.push(tOut('Metraj farkı hesaplanamadı: {msg}', { msg: err.message })); }

  // ---- yeni / giderilen uygunsuzluklar (pano kural paketi)
  let findings = null;
  if (listO.length || listN.length) {
    try {
      const ev = (list, src, doc) => evaluate({ doc: null, project: { list, source: src } }, { packs: ['panel'], keepFixed: false }).findings.filter((f) => f.severity === 'error' || f.severity === 'dimfail' || f.severity === 'warning');
      const fO = ev(listO, projO?.source || null), fN = ev(listN, projN?.source || null);
      const idsO = new Set(fO.map((f) => f.id)), idsN = new Set(fN.map((f) => f.id));
      const pick = (f) => ({ id: f.id, code: f.code, severity: f.severity, message: f.message, panel: f.refs.panel, circuit: f.refs.circuit });
      findings = { added: fN.filter((f) => !idsO.has(f.id)).map(pick), resolved: fO.filter((f) => !idsN.has(f.id)).map(pick), before: fO.length, after: fN.length };
      for (const f of findings.added) redo.add('report', tOut('Yeni uygunsuzluk {code}: {msg}', { code: f.code, msg: f.message }), { panel: f.panel, circuit: f.circuit });
    } catch (err) { warnings.push(tOut('Uygunsuzluk karşılaştırması yapılamadı: {msg}', { msg: err.message })); }
  }

  // rapor: herhangi bir hesap yeniden yapılacaksa iç tesisat raporu da yenilenmeli
  const calcHit = ['demand', 'vd', 'iz', 'prot', 'loop', 'rcd', 'sc', 'sel', 'balance', 'motor', 'lighting', 'earthing'].filter((id) => redo.has(id));
  if (calcHit.length) redo.add('report', tOut('{n} hesap yeniden yapılacak: rapor ve ekleri yenilenmeli', { n: calcHit.length }));

  const out = {
    format: REVIMPACT_FORMAT, version: REVIMPACT_VERSION,
    meta: { ...(input.meta || {}) },
    drawing, panelsSkipped, panels, cables, undersized, loads, boq, findings,
    redo: redo.list(), warnings,
    ms: 0,
  };
  out.summary = impactSummary(out);
  out.ms = Date.now() - t0;
  return out;
}

/** Değişiklik var mı (çizim, pano, metraj) */
export function hasChanges(imp) {
  return !!(imp && ((imp.drawing && (imp.drawing.total || imp.drawing.layerDefs?.length || imp.drawing.blocks?.length)) || imp.panels?.length || imp.boq?.rows?.length));
}

/** Tek satırlık özet (rapor dili) */
export function impactSummary(imp) {
  if (!hasChanges(imp)) return imp?.panelsSkipped ? tOut('Çizimde fark bulunmadı; pano verisi karşılaştırılmadı.') : tOut('İki revizyon arasında fark bulunmadı.');
  const parts = [];
  if (imp.drawing?.total) parts.push(tOut('{n} çizim nesnesi değişti', { n: imp.drawing.total }));
  const np = imp.panels.filter((p) => p.kind !== 'result').length;
  if (np) {
    const nr = imp.panels.reduce((s, p) => s + p.rows.added.length + p.rows.deleted.length + new Set(p.rows.changed.map((c) => c.no)).size, 0);
    parts.push(tOut('{np} panoda {nr} devre değişikliği', { np, nr }));
  }
  if (imp.cables.length) parts.push(tOut('{n} kablo / kesit değişikliği', { n: imp.cables.length }));
  if (imp.loads?.dPt != null && Math.abs(imp.loads.dPt) > 1e-6) parts.push(tOut('talep gücü {sign}{d} kW', { sign: imp.loads.dPt > 0 ? '+' : '', d: fmtNum(imp.loads.dPt) }));
  if (imp.boq?.totals?.pct != null && Math.abs(imp.boq.totals.d) > 0.005) parts.push(tOut('keşif {sign}{d} {cur} (%{pct})', { sign: imp.boq.totals.d > 0 ? '+' : '', d: fmtNum(imp.boq.totals.d), cur: imp.boq.currency || '', pct: fmtNum(imp.boq.totals.pct) }));
  const nRedo = imp.redo.filter((r) => r.id !== 'sheets').length;
  if (nRedo) parts.push(tOut('{n} hesap / rapor yenilenmeli', { n: nRedo }));
  if (imp.panelsSkipped) parts.push(tOut('pano verisi karşılaştırılmadı'));
  return parts.join(' · ') + '.';
}

/** CSV (; ayraçlı, rapor dili): yeniden yapılacaklar + kablo değişiklikleri + metraj farkı */
export function impactCsv(imp) {
  const R = [[tOut('Bölüm'), tcOut('etki', 'Konu'), tOut('Pano'), tOut('Devre'), tOut('Ayrıntı')]];
  for (const c of imp.redo) for (const r of c.reasons) R.push([tOut('Yeniden yapılacak'), c.label, r.panel ?? '', r.circuit ?? '', r.text]);
  for (const c of imp.cables) R.push([tOut('Kablo'), c.desc, c.panel, c.circuit ?? '', `${c.from} → ${c.to}`]);
  for (const r of imp.boq?.rows || []) R.push([tOut('Metraj'), `${srcOut(r.cat)} / ${itemOut(r)}`, '', '', `${fmtNum(r.qOld, 3)} → ${fmtNum(r.qNew, 3)} ${unitLabelOut(r.unit)}${r.dAmt != null ? ` (Δ ${fmtNum(r.dAmt)} ${imp.boq.currency || ''})` : ''}`]);
  return '\ufeff' + R.map((row) => csvRow(row)).join('\r\n') + '\r\n';
}

export { KINDS };
