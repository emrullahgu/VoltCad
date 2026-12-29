// FV string ataması, string kablo güzergâh tahmini ve metraj (Dalga 2e-8): saf, DOM'suz. Belge: docs/features/pvlayout.md
// Girdi: src/pv/layout.js layoutArray() sonucu (modüller yerel u/v ile, m) ve string düzeni (src/pv/strings.js tasarımından
// ya da elle: Ns, MPPT başına string, MPPT sayısı, evirici sayısı).
//
// Desenler (modül bağlantı sırası):
//   'serpentine' (yılan)  — her masada şeritler sırayla gidip döner (şerit 0 soldan sağa, şerit 1 sağdan sola …); masalar
//                            sıra boyunca, sıralar önden arkaya. String uçları çoğunlukla masanın aynı ucunda kalır.
//   'leapfrog'  (atlamalı) — şerit boyunca Ns'lik gruplar; grup içinde 1, 3, 5 … gidiş, … 6, 4, 2 dönüş: iki uç aynı
//                            noktada, dönüş kablosu gerekmez (modül kabloları iki modül aralığına yetmelidir).
//   'row'        (doğrusal) — şerit boyunca ardışık (uçlar uzak; karşılaştırma için).
// Kablo tahmini: güzergâh yerel çerçevede dik açılı (|Δu| + |Δv|: önce sıra boyunca kablo kanalı/ray, sonra ana hat),
// her uçta düşey iniş payı (riser) ve yüzde pay (slack). Modül kabloları (lead) erişimi aşan ardışık modüller arasına ek
// köprü kablosu konur; köprü masanın üstünde ray boyunca gider, şeritten şeride boyu plandaki değil eğik uzunluktur. Konnektör: her alan kablosunun iki ucu (tek parça sayısı); IEC 62852 uyumlu FV DC konnektör kabulü.
// Bu bir ön metrajdır: gerçek güzergâh, tava/kanal yeri ve kesit (2e-7 dccable) proje kararıdır.
import { t, tOut, N_, fmtNum, fmtNumOut } from '../i18n.js';
import { slopeRun } from './tableplane.js';

const fin = (v) => (v == null || v === '' || !Number.isFinite(+v) ? null : +v);

export const PATTERNS = ['serpentine', 'leapfrog', 'row'];
const PATTERN_SRC = { serpentine: N_('Yılan (şeritte gidiş-dönüş)'), leapfrog: N_('Atlamalı (1-3-5 … 6-4-2)'), row: N_('Doğrusal (şerit boyunca)') };
export const PATTERN_LABEL = { serpentine: t(PATTERN_SRC.serpentine), leapfrog: t(PATTERN_SRC.leapfrog), row: t(PATTERN_SRC.row) };

export const CABLING_DEFAULTS = Object.freeze({
  pattern: 'serpentine', leadReach: 2.4, riser: 1.0, slack: 0.05, connectorsPerCable: 2,
});

/**
 * String düzeni: strings.js tasarımı (normalizeDesign/checkDesign biçimi) ya da elle girdi.
 * @param {object} src {config:{mppts:[{ns,np}], nInv}} | {ns, stringsPerMppt, mppts, nInv}
 * @returns {{slots: {inv, mppt, ns, idx}[], ns, nStrings}}
 */
export function stringSlots(src = {}) {
  let mppts, nInv;
  if (Array.isArray(src?.config?.mppts)) {
    mppts = src.config.mppts.map((m) => ({ ns: Math.max(0, Math.round(+m.ns || 0)), np: Math.max(0, Math.round(+m.np || 0)) }));
    nInv = Math.max(1, Math.round(+src.config.nInv || 1));
  } else {
    const ns = Math.max(0, Math.round(fin(src.ns) ?? 0)), np = Math.max(0, Math.round(fin(src.stringsPerMppt) ?? 1));
    mppts = Array.from({ length: Math.max(1, Math.round(fin(src.mppts) ?? 1)) }, () => ({ ns, np }));
    nInv = Math.max(1, Math.round(fin(src.nInv) ?? 1));
  }
  const slots = [];
  for (let inv = 0; inv < nInv; inv++) mppts.forEach((m, k) => { for (let s = 0; s < m.np; s++) if (m.ns > 0) slots.push({ inv, mppt: k, ns: m.ns, idx: s }); });
  return { slots, ns: mppts.find((m) => m.ns > 0)?.ns || 0, nStrings: slots.length, nInv };
}

/** String adı: evirici, MPPT, sıra (çizimde pvString) */
export const slotId = (s) => `E${s.inv + 1}.M${s.mppt + 1}.S${s.idx + 1}`;

/** Modüllerin şerit-sıralı listeleri (yerleşim sırası) */
function lanes(layout) {
  const byId = layout.modules;
  const out = [];
  for (const row of layout.rows) {
    const tabs = row.tables.map((id) => layout.tables[id]);
    const maxLanes = Math.max(0, ...tabs.map((t) => t.lanes));
    for (let j = 0; j < maxLanes; j++) {
      const lane = [];
      for (const t of tabs) for (const mid of t.modules) { const m = byId[mid]; if (m.lane === j) lane.push(m); }
      lane.sort((a, b) => a.u - b.u);
      out.push({ row: row.index, lane: j, mods: lane });
    }
  }
  return out;
}

/** Desene göre modül bağlantı sırası (tek dizi) */
export function moduleOrder(layout, pattern = 'serpentine') {
  if (pattern === 'serpentine') {
    const out = [];
    for (const row of layout.rows) {
      for (const tid of row.tables) {
        const t = layout.tables[tid];
        const ms = t.modules.map((i) => layout.modules[i]);
        for (let j = 0; j < t.lanes; j++) {
          const lane = ms.filter((m) => m.lane === j).sort((a, b) => a.u - b.u);
          if (j % 2) lane.reverse();
          out.push(...lane);
        }
      }
    }
    return out;
  }
  // şeritler sırayla ters yönde birleştirilir (şerit geçişi aynı uçta olur)
  return lanes(layout).flatMap((l, i) => (i % 2 ? [...l.mods].reverse() : l.mods));
}

/** Atlamalı sıra: [0,1,2,3,4,5] → [0,2,4,5,3,1] */
export function leapfrogOrder(group) {
  const ev = group.filter((_, i) => i % 2 === 0), od = group.filter((_, i) => i % 2 === 1).reverse();
  return [...ev, ...od];
}

const manhattan = (a, b) => Math.abs(a.u - b.u) + Math.abs(a.v - b.v);
const GAP_EPS = 1e-6; // m: güzergâh toplamının yuvarlama artığı arazi boşluğu sayılmaz
/** Güzergâh işlevinin yanıtı → {len, gap}; ölçemediği hat düz hesapla ölçülür ve tamamı bilinmeyen (gap) sayılır */
function routed(route, a, b, kind, flat) {
  const r = route(a, b, kind), ok = Number.isFinite(r?.len) && r.len >= 0 && Number.isFinite(r.gap) && r.gap >= 0;
  if (ok) return { len: r.len, gap: r.gap > GAP_EPS ? r.gap : 0 };
  const len = flat(a, b);
  return { len, gap: Math.max(len, 2 * GAP_EPS) };
}

/**
 * String ataması ve kablo tahmini.
 * @param {object} layout layoutArray() sonucu
 * @param {object} plan stringSlots() girdisi (tasarım ya da elle)
 * @param {object} [opts] CABLING_DEFAULTS + targets: [[x,y]] evirici/toplama kutusu noktaları (dünya, m; evirici sırasıyla,
 *   eksikse sonuncusu) — yoksa yerleşimin ağırlık merkezi; taken: Set, aynı tasarımın başka yerleşimlerinde kurulu string adları;
 *   route: (a, b, kind) => {len, gap} arazi güzergâhı (a, b yerel {u, v}; kind 'jumper' | 'home'; gap = arazi verisi dışında kalıp planda
 *   ölçülen boy, m). Verilirse string ve toplamda gap yazılır; gap > 0 ise totals.longest = null, bulunan en uzun totals.longestPlan'dadır
 * @returns {{ok, strings, unassigned, totals, byInverter, notes, errors}}
 */
export function assignStrings(layout, plan, opts = {}) {
  const o = { ...CABLING_DEFAULTS, ...opts };
  const errors = [], notes = [];
  if (!layout?.ok) return { ok: false, errors: [t('Geçerli yerleşim yok')], notes, strings: [], unassigned: [], totals: null, byInverter: [] };
  const bos = [['leadReach', t('Modül kablosu erişimi [m]')], ['riser', t('Uç başına iniş payı [m]')]].filter(([k]) => fin(o[k]) == null).map((x) => x[1]);
  if (bos.length) return { ok: false, missing: true, errors: [t('Kablolama yapılamaz, girilmemiş: {list} (0 yazılabilir)', { list: bos.join(', ') })], notes, strings: [], unassigned: layout.modules.map((m) => m.id), totals: null, byInverter: [] };
  const S = stringSlots(plan);
  if (!S.nStrings) return { ok: false, errors: [t('String düzeni boş (Ns ≥ 1 ve MPPT başına en az bir string gerekir)')], notes, strings: [], unassigned: layout.modules.map((m) => m.id), totals: null, byInverter: [] };
  const slots = o.taken?.size ? S.slots.filter((s) => !o.taken.has(slotId(s))) : S.slots;
  if (slots.length < S.nStrings) notes.push(t('Tasarımın {n} stringi başka yerleşimlerde kurulu; bu yerleşimde kalan {m} string kurulur', { n: S.nStrings - slots.length, m: slots.length }));
  const pattern = PATTERNS.includes(o.pattern) ? o.pattern : 'serpentine';
  const order = moduleOrder(layout, pattern);
  // hedef noktalar (yerel)
  const F = layout.frame;
  const cu = Math.cos(F.thetaU), su = Math.sin(F.thetaU);
  const toLocal = (p) => ({ u: p[0] * cu + p[1] * su, v: -p[0] * su + p[1] * cu });
  let targets = (o.targets || []).filter((p) => Array.isArray(p) && Number.isFinite(+p[0]) && Number.isFinite(+p[1])).map(toLocal);
  if (!targets.length) {
    const n = layout.modules.length || 1;
    targets = [{ u: layout.modules.reduce((s, m) => s + m.u, 0) / n, v: layout.modules.reduce((s, m) => s + m.v, 0) / n }];
    notes.push(t('Evirici / toplama noktası verilmedi: yerleşimin ağırlık merkezi alındı'));
  }
  const tgt = (inv) => targets[Math.min(inv, targets.length - 1)];
  const reach = Math.max(0, fin(o.leadReach) ?? 0), riser = Math.max(0, fin(o.riser) ?? 0), k = 1 + Math.max(0, fin(o.slack) ?? 0);
  const cpc = Math.max(0, Math.round(fin(o.connectorsPerCable) ?? 2));
  const route = typeof o.route === 'function' ? o.route : null;
  const bridge = (p, q) => Math.abs(p.u - q.u) + slopeRun(layout, p, q);
  const strings = [];
  let pos = 0;
  for (const slot of slots) {
    if (pos + slot.ns > order.length) break;
    let grp = order.slice(pos, pos + slot.ns);
    pos += slot.ns;
    if (pattern === 'leapfrog') grp = leapfrogOrder(grp);
    const T = tgt(slot.inv);
    let jumper = 0, nJ = 0, maxGap = 0, gap = 0;
    const measure = (p, q, kind) => { const flat = kind === 'jumper' ? bridge : manhattan; if (!route) return flat(p, q); const r = routed(route, p, q, kind, flat); gap += r.gap; return r.len; };
    for (let i = 1; i < grp.length; i++) {
      const d = measure(grp[i - 1], grp[i], 'jumper');
      maxGap = Math.max(maxGap, d);
      if (d > reach + 1e-9) { jumper += d * k; nJ++; }
    }
    const a = grp[0], b = grp[grp.length - 1];
    const plus = (measure(a, T, 'home') + riser) * k, minus = (measure(b, T, 'home') + riser) * k;
    const id = slotId(slot);
    strings.push({ id, no: strings.length + 1, inv: slot.inv, mppt: slot.mppt, ns: slot.ns, modules: grp.map((m) => m.id), plus, minus, jumper, nJumpers: nJ, maxGap, total: plus + minus + jumper, connectors: (2 + nJ) * cpc, ends: [a.center, b.center], ...(route ? { gap } : {}) });
  }
  const assigned = new Set(strings.flatMap((s) => s.modules));
  const unassigned = layout.modules.filter((m) => !assigned.has(m.id)).map((m) => m.id);
  if (strings.length < slots.length) notes.push(t('Yerleşimde {length} modül var; düzen {v} modül istiyor — {v2} string kurulamadı', { length: layout.modules.length, v: slots.reduce((s, x) => s + x.ns, 0), v2: slots.length - strings.length }));
  if (unassigned.length) notes.push(t('{length} modül hiçbir stringe atanmadı (eksik string). Ns / string sayısını ya da yerleşimi uyarlayın', { length: unassigned.length }));
  if (pattern === 'leapfrog' && strings.some((s) => s.nJumpers)) notes.push(t('Atlamalı düzende bazı ardışık modüller arası modül kablosu erişimini aşıyor: ek köprü kablosu sayıldı'));
  const byInverter = [];
  for (const s of strings) {
    const b = (byInverter[s.inv] ||= { inv: s.inv, strings: 0, modules: 0, plus: 0, minus: 0, jumper: 0, connectors: 0 });
    b.strings++; b.modules += s.ns; b.plus += s.plus; b.minus += s.minus; b.jumper += s.jumper; b.connectors += s.connectors;
  }
  const sum = (f) => strings.reduce((q, s) => q + f(s), 0);
  const totals = {
    strings: strings.length, modules: assigned.size, unassigned: unassigned.length,
    homeRun: sum((s) => s.plus + s.minus), plus: sum((s) => s.plus), minus: sum((s) => s.minus), jumper: sum((s) => s.jumper),
    nJumpers: sum((s) => s.nJumpers), connectors: sum((s) => s.connectors),
    longest: strings.reduce((m, s) => Math.max(m, s.plus, s.minus), 0),
  };
  totals.dcCable = totals.homeRun + totals.jumper;
  if (route) {
    totals.gap = sum((s) => s.gap);
    if (totals.gap > 0) {
      Object.assign(totals, { longestPlan: totals.longest, longest: null });
      notes.push(t('Kablo güzergâhının {m} m bölümü arazi verisi dışında, planda ölçüldü: en uzun string hattı bilinmiyor', { m: fmtNum(totals.gap, 1) }));
    }
  }
  return { ok: true, errors, notes, pattern, strings, unassigned, totals, byInverter: byInverter.filter(Boolean), targets };
}

export const STRUCT_DEFAULTS = Object.freeze({ railsPerLane: 2, supportSpacing: 2.5, hookSpacing: 1.2, railOverhang: 0.05 });

/**
 * Taşıyıcı (konstrüksiyon) metrajı: ray boyu, uç/ara kelepçe, ayak (zemin/düz çatı) ya da çatı kancası (çatı düzleminde).
 * Varsayımlar: her modül şeridinin altında railsPerLane ray, masa genişliği boyunca (iki uçta railOverhang taşma);
 * ayak sayısı masa başına ceil(genişlik / ayak aralığı) + 1; kanca sayısı ray başına ceil(ray / kanca aralığı) + 1.
 */
export function structureBoq(layout, mount = 'flat', opts = {}) {
  const o = { ...STRUCT_DEFAULTS, ...opts };
  const rpl = Math.max(1, Math.round(fin(o.railsPerLane) ?? 2));
  let rail = 0, endC = 0, midC = 0, supports = 0, hooks = 0, rails = 0;
  for (const t of layout?.tables || []) {
    const L = t.w + 2 * Math.max(0, fin(o.railOverhang) ?? 0);
    rails += t.lanes * rpl;
    rail += t.lanes * rpl * L;
    endC += t.lanes * 2 * rpl; // her şerit: iki uçta, her ray hattında (modül kenarı başına)
    midC += t.lanes * rpl * Math.max(0, t.cols - 1);
    if (mount === 'inplane') hooks += t.lanes * rpl * (Math.ceil(L / Math.max(0.1, fin(o.hookSpacing) ?? 1.2)) + 1);
    else supports += Math.ceil(t.w / Math.max(0.1, fin(o.supportSpacing) ?? 2.5)) + 1;
  }
  return { rails, railLength: rail, endClamps: endC, midClamps: midC, supports, hooks, tables: layout?.tables?.length || 0 };
}

/**
 * Metraj satırları (boq.js biçimi: {grp, item, qty, unit, note}); metinler belgenin çıktı dilinde. kind: 'module' → modül satırı.
 * @param {object} L {name, layout, cabling, structure, mount, moduleLabel, terrain}; terrain yalnız arazili yerleşimde:
 *   {legs: [{len, n}], legN, legSum, drive, lack, hint, volume, gap} (src/ext/pvlayout.js summary)
 */
export function boqRows({ name = 'FV', layout, cabling, structure, mount = 'flat', moduleLabel = tOut('FV modülü'), group = null, terrain = null } = {}) {
  const grp = group || tOut('FV yerleşimi — {name}', { name });
  const pcs = tOut('adet');
  const rows = [];
  if (!layout?.ok) return rows;
  const r1 = (v) => +(+v).toFixed(1);
  rows.push({ grp, item: moduleLabel, kind: 'module', qty: layout.totals.modules, unit: pcs, note: layout.totals.kWp != null ? `${fmtNumOut(layout.totals.kWp, 1, { group: true })} kWp` : '' });
  for (const [k, v] of Object.entries(layout.totals.tableSizes || {}).sort((a, b) => b[0].localeCompare(a[0], 'tr', { numeric: true }))) rows.push({ grp, item: mount === 'inplane' ? tOut('Taşıyıcı masa {k} (sütun × şerit), çatı düzleminde', { k }) : tOut('Taşıyıcı masa {k} (sütun × şerit), eğimli sehpa', { k }), qty: v, unit: pcs });
  const S = structure || structureBoq(layout, mount);
  if (S.railLength) rows.push({ grp, item: tOut('Montaj rayı'), qty: r1(S.railLength), unit: 'm', note: tOut('{n} parça hat', { n: S.rails }) });
  if (S.endClamps) rows.push({ grp, item: tOut('Modül uç kelepçesi'), qty: S.endClamps, unit: pcs });
  if (S.midClamps) rows.push({ grp, item: tOut('Modül ara kelepçesi'), qty: S.midClamps, unit: pcs });
  if (S.supports) rows.push({ grp, item: tOut('Sehpa ayağı (ön-arka dikme çifti)'), qty: S.supports, unit: pcs });
  if (terrain?.legN) {
    const lack = terrain.lack ? tOut('açıklık, en az boy ya da ayak yeri girilmedi: boylar geçicidir') : '', note = [tOut('sehpa ayağı satırındaki dikmeler'), terrain.drive == null ? tOut('yalnız üst boy, çakma derinliği girilmedi') : tOut('çakma derinliği {v} m dahil', { v: fmtNumOut(terrain.drive, 2) }), lack].filter(Boolean).join('; ');
    for (const c of terrain.legs || []) rows.push({ grp, item: tOut('Dikme, boy {len} m sınıfı', { len: fmtNumOut(c.len, 2) }), qty: c.n, unit: pcs, note });
    rows.push({ grp, item: tOut('Dikme toplam boyu'), qty: r1(terrain.legSum), unit: 'm', note, ...(terrain.legs?.length ? { info: true } : {}) }); // sınıf satırları varsa aynı dikmeler maliyete iki kez girmesin
  }
  if (S.hooks) rows.push({ grp, item: tOut('Çatı kancası / bağlantı elemanı'), qty: S.hooks, unit: pcs });
  if (cabling?.ok) {
    const T = cabling.totals, gapNote = terrain?.gap > 0 ? { note: tOut('hatların toplam {m} m bölümü arazi verisi dışında, planda ölçüldü', { m: fmtNumOut(terrain.gap, 1) }) } : {};
    rows.push({ grp, item: tOut('String sayısı'), kind: 'count', qty: T.strings, unit: pcs, note: PATTERN_SRC[cabling.pattern] ? tOut(PATTERN_SRC[cabling.pattern]) : '' });
    rows.push({ grp, item: tOut('FV DC kablo — string ana hat (+)'), qty: r1(T.plus), unit: 'm', ...gapNote });
    rows.push({ grp, item: tOut('FV DC kablo — string ana hat (−)'), qty: r1(T.minus), unit: 'm', ...gapNote });
    if (T.jumper > 0) rows.push({ grp, item: tOut('FV DC kablo — modül arası köprü'), qty: r1(T.jumper), unit: 'm', note: tOut('{n} köprü', { n: T.nJumpers }) });
    rows.push({ grp, item: tOut('FV DC konnektör (tek parça, alan montajı)'), qty: T.connectors, unit: pcs, note: tOut('IEC 62852; aynı üretici ve tipte eşleşmiş çiftler kullanılmalı') });
  }
  // kazı ve dolgu malzeme değildir: bilgi satırı, maliyete girmez
  const earth = (item, qty, note) => rows.push({ grp, item, qty: r1(qty), unit: 'm³', note, info: true }), H = terrain?.hint, V = terrain?.volume;
  if (H?.cut != null) { const note = tOut('kaba ipucu, tesviye projesi değildir'); earth(tOut('Kazı, ayak çevresinde'), H.cut, note); earth(tOut('Dolgu, ayak çevresinde'), H.fill, note); }
  if (V?.cut != null) { const note = V.state === true ? tOut('mevcut zemin: {name}', { name: V.name }) : tOut('mevcut zemin: {name}; hacim kısmi ya da taslaktır', { name: V.name }); earth(tOut('Kazı, mevcut zeminden yerleşim yüzeyine'), V.cut, note); earth(tOut('Dolgu, mevcut zeminden yerleşim yüzeyine'), V.fill, note); }
  return rows;
}
