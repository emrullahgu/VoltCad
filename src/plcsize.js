// Ön proje G/Ç sayımı ve kart boyutlandırma (IOSAYIM) — saf mantık, DOM yok.
// Tipik cihazlar (data/io-typicals.json: motor yol verici 2 DI + 1 DO …) × adet → G/Ç türü başına ihtiyaç; yedek oranı
// eklenip kart kanal sayısına yukarı yuvarlanır. Çizimden sayım: tipiklerin "match" alanı (blok adı / IEC 81346 sınıf
// harfleri) cihazlarla eşlenir. Belge: docs/features/plc.md · Testler: tests/plcsize.test.js
//
// Hesap (proje kabulü; standart formülü değildir):
//   ihtiyaç_k = Σ adet_i · sinyal_i,k          (k ∈ DI, DO, AI, AO)
//   yedekli_k = ⌈ihtiyaç_k · (1 + yedek/100) ⌉
//   kart_k    = ⌈ yedekli_k / kanal_k ⌉,  kurulu_k = kart_k · kanal_k,  gerçek yedek_k = (kurulu_k − ihtiyaç_k) / kurulu_k
import TYPICALS from '../data/io-typicals.json' with { type: 'json' };
import { collectDevices } from './devtag.js';
import { collectFunctions } from './devices.js';
import { IO_KINDS, capacity } from './plc.js';
import { tOut } from './i18n.js';

export const DEFAULT_TYPICALS = Object.freeze(TYPICALS);
export const typicalList = (set = TYPICALS) => (Array.isArray(set?.typicals) ? set.typicals : []);
export const typicalById = (id, set = TYPICALS) => typicalList(set).find((t) => t.id === id) || null;

/** Tipiğin G/Ç sayıları {DI, DO, AI, AO} */
export function typicalCounts(t) {
  const c = { DI: 0, DO: 0, AI: 0, AO: 0 };
  for (const s of t?.signals || []) if (c[s.kind] != null) c[s.kind]++;
  return c;
}

/**
 * G/Ç tahmini.
 * @param {{id?: string, qty: number, counts?: {DI, DO, AI, AO}, label?}[]} items  tipik kimliği ya da doğrudan sayılar
 * @param {{spare?: number, cardSizes?: {DI, DO, AI, AO}, typicals?}} opt
 * @returns {{rows: object[], need, withSpare, cards, installed, spareReal, total: {need, installed, cards}, spare, cardSizes, unknown: string[]}}
 */
export function estimateIO(items, opt = {}) {
  const set = opt.typicals || TYPICALS;
  const spare = Math.max(0, Math.min(500, Number.isFinite(+opt.spare) ? +opt.spare : (set.spare ?? 20)));
  const cardSizes = { ...(set.cardSizes || { DI: 16, DO: 16, AI: 8, AO: 4 }), ...(opt.cardSizes || {}) };
  const need = { DI: 0, DO: 0, AI: 0, AO: 0 }, rows = [], unknown = [];
  for (const it of items || []) {
    const qty = Math.max(0, Math.floor(+it.qty || 0));
    if (!qty) continue;
    const t = it.id ? typicalById(it.id, set) : null;
    if (it.id && !t && !it.counts) { unknown.push(it.id); continue; }
    const per = it.counts ? { DI: +it.counts.DI || 0, DO: +it.counts.DO || 0, AI: +it.counts.AI || 0, AO: +it.counts.AO || 0 } : typicalCounts(t);
    const sub = {};
    for (const k of IO_KINDS) { sub[k] = per[k] * qty; need[k] += sub[k]; }
    rows.push({ id: it.id || '', label: it.label || t?.label || it.id || tOut('Özel'), qty, per, sub });
  }
  const withSpare = {}, cards = {}, installed = {}, spareReal = {};
  for (const k of IO_KINDS) {
    withSpare[k] = Math.ceil(need[k] * (1 + spare / 100) - 1e-9);
    const sz = Math.max(1, Math.floor(+cardSizes[k] || 1));
    cards[k] = withSpare[k] ? Math.ceil(withSpare[k] / sz) : 0;
    installed[k] = cards[k] * sz;
    spareReal[k] = installed[k] ? ((installed[k] - need[k]) / installed[k]) * 100 : 0;
  }
  const sum = (o) => IO_KINDS.reduce((s, k) => s + o[k], 0);
  return { rows, need, withSpare, cards, installed, spareReal, spare, cardSizes, unknown, total: { need: sum(need), installed: sum(installed), cards: sum(cards) } };
}

/** Cihaz → eşleşen tipik (önce blok adı, sonra sınıf harfi önekiyle); yoksa null */
export function matchTypical(dev, set = TYPICALS) {
  const blocks = [dev.block, dev.name].filter(Boolean);
  for (const t of typicalList(set)) if (t.match?.blocks?.some((b) => blocks.includes(b))) return t;
  const L = String(dev.letters || '').toUpperCase();
  if (L) for (const t of typicalList(set)) if (t.match?.classes?.some((c) => { const C = String(c).toUpperCase(); return C.startsWith(L) || L.startsWith(C); })) return t;
  return null;
}

/**
 * Çizimden cihaz sayımı: sınıf harfli cihazlar + şema ana işlevleri, tam DT'ye göre tekilleştirilir (DT'siz semboller tek
 * tek sayılır). Her cihaz ilk eşleşen tipiğe yazılır.
 * @returns {{items: {id, qty, label}[], devices: {full, uid, block, letters, typical}[], unmatched: number}}
 */
export function countFromDrawing(doc, opt = {}) {
  const set = opt.typicals || TYPICALS;
  const data = doc?.vcRefdes || null;
  const seen = new Set(), devices = [];
  let unmatched = 0;
  const visit = (x) => {
    const key = x.full || x.at;
    if (seen.has(key)) return;
    seen.add(key);
    const t = matchTypical(x, set);
    if (!t) { unmatched++; return; }
    devices.push({ ...x, typical: t });
  };
  let fns = [], devs = [];
  try { fns = collectFunctions(doc, data); } catch { fns = []; }
  try { devs = collectDevices(doc, data); } catch { devs = []; }
  // önce şema ana işlevleri (bobin, buton, lamba, motor): DT'si aynı tek hat sembolü ikinci kez sayılmaz
  for (const f of fns) if (f.def?.main) visit({ full: f.full, at: `${f.space}#${f.id}`, uid: f.uid || '', block: f.block, name: f.e?.name, letters: '' });
  for (const d of devs) visit({ full: d.full, at: `${d.space}#${d.id}`, uid: d.e?.uid || '', block: d.e?.name, name: d.e?.name, letters: d.letters });
  const by = new Map();
  for (const d of devices) { const k = d.typical.id; by.set(k, (by.get(k) || 0) + 1); }
  const items = [...by].map(([id, qty]) => ({ id, qty, label: typicalById(id, set)?.label || id }));
  return { items, devices, unmatched };
}

/**
 * G/Ç bekleyen ama PLC modelinde hiçbir noktaya bağlanmamış cihazlar (kural PLC.UNASSIGNED).
 * @returns {{full, uid, typical, need}[]}
 */
export function unassignedDevices(doc, model, opt = {}) {
  if (!model?.cards?.length) return [];
  const linked = new Set((model.points || []).map((p) => p.device).filter(Boolean));
  const { devices } = countFromDrawing(doc, opt);
  return devices.filter((d) => d.full && !linked.has(d.full)).map((d) => ({ full: d.full, uid: d.uid, typical: d.typical, need: (d.typical.signals || []).length }));
}

/** Kurulu PLC modeliyle karşılaştırma: {DI: {need, installed, used, free}} */
export function compareWithModel(est, model) {
  const cap = capacity(model);
  const out = {};
  for (const k of IO_KINDS) {
    let installed = 0, used = 0;
    for (const s of Object.values(cap)) { installed += s[k]?.total || 0; used += s[k]?.used || 0; }
    out[k] = { need: est.need[k], withSpare: est.withSpare[k], installed, used, short: Math.max(0, est.withSpare[k] - installed) };
  }
  return out;
}

/** Tahmin → tablo satırları (CSV / rapor) */
export function estimateTable(est) {
  const head = [tOut('Tipik'), tOut('Adet'), 'DI', 'DO', 'AI', 'AO'];
  const rows = est.rows.map((r) => [r.label, r.qty, r.sub.DI, r.sub.DO, r.sub.AI, r.sub.AO]);
  rows.push([tOut('İhtiyaç'), '', est.need.DI, est.need.DO, est.need.AI, est.need.AO]);
  rows.push([tOut('Yedekli (+%{spare})', { spare: est.spare }), '', est.withSpare.DI, est.withSpare.DO, est.withSpare.AI, est.withSpare.AO]);
  rows.push([tOut('Kart sayısı'), '', est.cards.DI, est.cards.DO, est.cards.AI, est.cards.AO]);
  rows.push([tOut('Kart kanalı'), '', est.cardSizes.DI, est.cardSizes.DO, est.cardSizes.AI, est.cardSizes.AO]);
  rows.push([tOut('Kurulu kanal'), '', est.installed.DI, est.installed.DO, est.installed.AI, est.installed.AO]);
  rows.push([tOut('Gerçek yedek %'), '', ...IO_KINDS.map((k) => Math.round(est.spareReal[k] * 10) / 10)]);
  return [head, ...rows];
}
