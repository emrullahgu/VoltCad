// Ağ dokümantasyon listeleri — CSV (Dalga 3D agtasarim; SIMARIS/EPLAN araştırması §5.3 S22'nin kalanı) — saf mantık, DOM yok.
// Arayüz: src/ext/agtasarim.js (AGBELGE / NETDOCCSV) · Belge: docs/features/agtasarim.md ("Belge CSV şeması")
//
// S22'nin çekirdeği (vcnet ara modeli; OpenDSS / pandapower / MATPOWER) src/export/net/{core,dss,pandapower,matpower}.js'te,
// işletme modları raporu src/net/opmodes.js modesCsv'de, ayrıntılı kısa devre raporu src/net/shortcircuit.js scCsv'de
// zaten vardır. Burada kalan düz (tek tablolu) listeler üretilir; her listenin sütunları DOC_CSV_SCHEMA'da SABİTTİR
// (başlık satırı = sütun etiketleri, aynı sıra). Şema sürümü DOC_CSV_VERSION; sütun eklemek sürümü artırır, mevcut sütunun
// adı / sırası değişmez (dış araçlar sütunu etiketle okuyabilir).
//
// Biçim: UTF-8 BOM, ';' ayraç, her hücre çift tırnaklı ("" kaçış), CRLF satır sonu. Sayılar tr-TR (ondalık virgül, binlik
// ayraçsız). Boş hücre = değer yok / uygulanamaz. Akımlar başlıkta belirtilen birimdedir (A ya da kA).
//
// Listeler:
//   devices      kategorize cihaz listesi: ağ modelindeki tüm şalterler (giriş, kuplaj, besleme, ana, devre) + kaynaklar
//   settings     koruma ayar listesi: cihaz başına TCC modeli ve L/S/I/G ayarları (src/net/faultsim.js deviceResolver ile
//                aynı çözümleme sırası: kullanıcı ataması > satır TCC kaydı / katalog > standart model)
//   shortcircuit kısa devre listesi (düz): bara ve devre ucu başına tüm etkin modların zarfı (scAnalyze)
//   cables       bara / kablo listesi: ağ modelindeki dallar (giriş, besleme, kuplaj, devre), ortam kablo ya da bara kanalı
//   selectivity  seçicilik dokümanı: değerlendirilen cihaz çiftleri (src/net/dimension.js selectivitySummary)
//   unevaluated  değerlendirilmeyen cihazlar: seçicilik çiftlerinde yer almayan şalterler ve nedeni
import { SOURCE_KINDS, branchType, natural } from '../../net/model.js';
import { deviceLabel, MODELS } from '../../tcc/devices.js';

export const DOC_CSV_VERSION = 1;

/** Sütun şeması: liste → {title, columns: [{key, label}]} (etiket = CSV başlığı) */
export const DOC_CSV_SCHEMA = Object.freeze({
  devices: {
    title: 'Kategorize cihaz listesi',
    columns: [
      ['category', 'Kategori'], ['id', 'Kimlik'], ['label', 'Cihaz'], ['bus', 'Bara'], ['feeds', 'Beslediği'], ['role', 'Rol'],
      ['poles', 'Kutup'], ['normal', 'Normal durum'], ['locked', 'Kilit'], ['type', 'Cihaz tipi'], ['In', 'In (A)'], ['data', 'Cihaz verisi kaynağı'], ['note', 'Not'],
    ],
  },
  settings: {
    title: 'Koruma ayar listesi',
    columns: [
      ['id', 'Kimlik'], ['label', 'Cihaz'], ['bus', 'Bara'], ['model', 'Model'], ['In', 'In (A)'], ['Ir', 'Ir (×In)'], ['tr', 'tr (s)'], ['Isd', 'Isd (×Ir)'],
      ['tsd', 'tsd (s)'], ['i2tS', 'S I²t'], ['Ii', 'Ii (×In)'], ['Ig', 'Ig (×In)'], ['tg', 'tg (s)'], ['curve', 'Eğri / sınıf'], ['data', 'Cihaz verisi kaynağı'], ['text', 'Ayar özeti'],
    ],
  },
  shortcircuit: {
    title: 'Kısa devre listesi (zarf)',
    columns: [
      ['node', 'Düğüm'], ['kind', 'Tür'], ['bus', 'Pano / bara'], ['Ik3max', 'I"k3 max (kA)'], ['ipmax', 'ip (kA)'], ['Ik2max', 'I"k2 max (kA)'], ['Ik1max', 'I"k1 max (kA)'],
      ['Ik3min', 'I"k3 min (kA)'], ['Ik1min', 'I"k1 min (kA)'], ['modeMax', 'Belirleyici mod (max)'], ['modeMin', 'Belirleyici mod (min)'], ['note', 'Not'],
    ],
  },
  cables: {
    title: 'Bara / kablo listesi',
    columns: [
      ['id', 'Dal'], ['kind', 'Tür'], ['from', 'Başlangıç'], ['to', 'Bitiş'], ['medium', 'Ortam'], ['cable', 'Kablo / tip'], ['n', 'Paralel'], ['S', 'S (mm²)'],
      ['Spe', 'PE (mm²)'], ['mat', 'İletken'], ['L', 'L (m)'], ['Ib', 'Ib (A)'], ['In', 'In (A)'], ['switches', 'Şalterler'], ['note', 'Not'],
    ],
  },
  selectivity: {
    title: 'Seçicilik dokümanı',
    columns: [['bus', 'Pano'], ['up', 'Üst cihaz'], ['down', 'Alt cihaz'], ['level', 'Seçicilik'], ['Is', 'Is (kA)'], ['Ikmax', 'Ik maks (kA)'], ['text', 'Açıklama']],
  },
  unevaluated: {
    title: 'Değerlendirilmeyen cihazlar',
    columns: [['id', 'Kimlik'], ['label', 'Cihaz'], ['role', 'Rol'], ['reason', 'Neden']],
  },
});
/** Liste anahtarları */
export const DOC_CSV_KINDS = Object.keys(DOC_CSV_SCHEMA);
/** Listenin başlık satırı (sütun etiketleri) */
export const docHeaders = (kind) => (DOC_CSV_SCHEMA[kind]?.columns || []).map((c) => c[1]);

const nf = (v, d = 3) => (v == null || v === '' || !Number.isFinite(+v) ? '' : (+v).toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: d, useGrouping: false }));
const kA = (v) => (v == null ? '' : nf(v / 1000, 3));
const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

/**
 * Satır nesnelerinden CSV (şema sütun sırası; şemada olmayan alanlar yazılmaz).
 * @param {string} kind DOC_CSV_KINDS · @param {object[]} rows · @param {{header?: boolean}} o
 */
export function docCsv(kind, rows, { header = true } = {}) {
  const S = DOC_CSV_SCHEMA[kind];
  if (!S) throw new Error(`Bilinmeyen belge listesi: ${kind}`);
  const lines = [];
  if (header) lines.push(S.columns.map((c) => cell(c[1])).join(';'));
  for (const r of rows || []) lines.push(S.columns.map((c) => cell(r[c[0]])).join(';'));
  return '﻿' + lines.join('\r\n');
}

/** CSV metninden başlık satırı (BOM ve tırnaklar atılır) — doğrulama / test */
export function csvHeader(text) {
  const first = String(text || '').replace(/^﻿/, '').split(/\r\n|\r|\n/)[0] || '';
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < first.length; i++) {
    const ch = first[i];
    if (q) { if (ch === '"' && first[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ';') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

// ---------------------------------------------------------------- satır üreticiler
const CAT = { incomer: 'Kaynak giriş şalteri', coupling: 'Kuplaj şalteri', feeder: 'Tali pano besleme şalteri', main: 'Pano ana şalteri', circuit: 'Devre koruma cihazı' };
const CAT_ORDER = ['Kaynak', ...Object.values(CAT)];
const ROLE_TR = { incomer: 'giriş', coupling: 'kuplaj', feeder: 'besleme', main: 'ana', circuit: 'devre' };
const stateTr = (s) => (s === 'open' ? 'açık' : 'kapalı');
const nodeName = (M, id) => M.nodes.get(id)?.name ?? id ?? '';
/** Şalterin bağlı olduğu bara (üst uç) ve beslediği düğüm (alt uç) */
function switchEnds(M, sw) {
  const b = M.branches.get(sw.branch);
  if (!b) return { bus: '', feeds: '' };
  if (sw.role === 'main') return { bus: nodeName(M, b.b), feeds: nodeName(M, b.b) };
  if (b.kind === 'coupling') return { bus: nodeName(M, b.a), feeds: nodeName(M, b.b) };
  return { bus: nodeName(M, b.kind === 'incomer' ? b.b : b.a), feeds: nodeName(M, b.kind === 'incomer' ? b.b : b.b) };
}
const safeResolve = (resolver, id) => { if (typeof resolver !== 'function') return { dev: null, source: 'yok' }; try { return resolver(id) || { dev: null, source: 'yok' }; } catch (err) { return { dev: null, source: 'yok', note: String(err?.message || err) }; } };

/**
 * Kategorize cihaz listesi satırları.
 * @param {object} M ağ modeli · @param {{resolver?: (swId) => {dev, source, note}}} o (faultsim.deviceResolver)
 */
export function deviceRows(M, { resolver = null } = {}) {
  const rows = [];
  for (const sid of M.sources) {
    const n = M.nodes.get(sid), p = n.params || {};
    const buses = (M.adj.get(sid) || []).map((b) => nodeName(M, M.branches.get(b).b)).join(', ');
    rows.push({ category: 'Kaynak', id: sid, label: n.name, bus: buses, feeds: buses, role: n.role === 'backup' ? 'yedek' : 'asıl', poles: '', normal: '', locked: '', type: SOURCE_KINDS[n.srcKind] || n.srcKind, In: nf(p.Sr ? (p.Sr * 1000) / (Math.sqrt(3) * (p.Ur ?? p.Un ?? 400)) : null, 1), data: n.project ? 'proje kaynağı' : 'ağ modeli (AGMODELI)', note: `${n.earthing}${p.Sr ? ` · Sr ${nf(p.Sr, 0)} kVA` : ''}` });
  }
  const sws = [...M.switches.values()].sort((a, b) => CAT_ORDER.indexOf(CAT[a.role]) - CAT_ORDER.indexOf(CAT[b.role]) || natural(a.id, b.id));
  for (const sw of sws) {
    const e = switchEnds(M, sw);
    const r = safeResolve(resolver, sw.id);
    const dev = r.dev;
    rows.push({
      category: CAT[sw.role] || sw.role, id: sw.id, label: sw.label, bus: e.bus, feeds: e.feeds, role: ROLE_TR[sw.role] || sw.role, poles: sw.poles ?? '', normal: stateTr(sw.normal), locked: sw.locked ? 'evet' : '',
      type: dev ? (MODELS[dev.parametric?.model]?.label || dev.device?.type || '') : '', In: dev ? nf(dev.device?.In, 1) : '', data: r.source || '', note: r.note || '',
    });
  }
  return rows;
}

/** Koruma ayar listesi satırları (cihaz verisi çözülemeyen şalterler de "yok" ile yazılır) */
export function settingsRows(M, { resolver = null, circuits = true } = {}) {
  const rows = [];
  const sws = [...M.switches.values()].filter((s) => circuits || s.role !== 'circuit').sort((a, b) => CAT_ORDER.indexOf(CAT[a.role]) - CAT_ORDER.indexOf(CAT[b.role]) || natural(a.id, b.id));
  for (const sw of sws) {
    const r = safeResolve(resolver, sw.id);
    const d = r.dev, s = d?.device?.settings || {};
    const m = d?.parametric?.model || '';
    const etu = m === 'ETU-LSIG', tm = m === 'TM-60947';
    rows.push({
      id: sw.id, label: sw.label, bus: switchEnds(M, sw).bus, model: d ? (MODELS[m]?.label || m) : '', In: d ? nf(d.device.In, 1) : '',
      Ir: etu || tm ? nf(s.Ir, 3) : '', tr: etu ? nf(s.tr, 3) : '', Isd: etu ? nf(s.Isd, 3) : '', tsd: etu ? nf(s.tsd, 3) : '', i2tS: etu ? (s.i2tS ? 'açık' : 'kapalı') : '',
      Ii: etu || tm ? nf(s.Ii, 3) : '', Ig: etu ? nf(s.Ig, 3) : '', tg: etu && s.Ig != null ? nf(s.tg, 3) : '',
      curve: m === 'MCB-60898' ? d.device.curve : m === 'FUSE' ? d.device.fuseClass : '', data: r.source || 'yok', text: d ? deviceLabel(d) : r.note || 'cihaz verisi yok',
    });
  }
  return rows;
}

/** Kısa devre listesi (düz) satırları — scAnalyze sonucundan */
export function scRows(R) {
  const mn = (id) => (id == null ? '' : R.modes?.find((m) => m.id === id)?.name || id);
  const kAi = (inf, v) => (inf && v == null ? '∞' : kA(v));
  const rows = [];
  for (const b of R?.buses || []) {
    if (!b.energizedIn?.length) { rows.push({ node: b.name, kind: 'bara', bus: b.name, note: 'hiçbir modda enerjili değil' }); continue; }
    rows.push({ node: b.name, kind: 'bara', bus: b.name, Ik3max: kAi(b.infinite, b.Ik3max), ipmax: kAi(b.infinite, b.ipmax), Ik2max: kAi(b.infinite, b.Ik2max), Ik1max: kA(b.Ik1max), Ik3min: kA(b.Ik3min), Ik1min: kA(b.Ik1min), modeMax: mn(b.Ik3maxMode), modeMin: mn(b.Ik1minMode ?? b.Ik3minMode), note: b.infinite ? 'sonsuz şebeke (S"kQ yok): en büyük akımlar ∞' : b.atMin?.ik1Reason || '' });
  }
  for (const c of R?.circuits || []) {
    const name = `${c.name}${c.desc ? ' ' + c.desc : ''}`;
    if (!c.energizedIn?.length) { rows.push({ node: name, kind: 'devre ucu', bus: c.pano, note: 'enerjisiz' }); continue; }
    rows.push({ node: name, kind: 'devre ucu', bus: c.pano, Ik3max: kAi(c.infinite, c.Ik3max), ipmax: kAi(c.infinite, c.ipmax), Ik2max: kAi(c.infinite, c.Ik2max), Ik1max: kA(c.Ik1max), Ik3min: kA(c.Ik3min), Ik1min: kA(c.Ik1min), modeMax: mn(c.Ik3maxMode), modeMin: mn(c.Ik1minMode ?? c.Ik3minMode), note: c.phases !== 3 ? 'tek fazlı devre' : '' });
  }
  return rows;
}

const KIND_TR = { incomer: 'kaynak girişi', feeder: 'tali pano beslemesi', coupling: 'kuplaj', circuit: 'devre' };
/**
 * Bara / kablo listesi satırları.
 * @param {object} M · @param {{panelRes?: Map (computeProject), resolver?}} o  panelRes: Ib (devre I, besleme It) ve In
 */
export function cableRows(M, { panelRes = null, resolver = null } = {}) {
  const order = { incomer: 0, coupling: 1, feeder: 2, circuit: 3 };
  const rows = [];
  const brs = [...M.branches.values()].sort((a, b) => order[a.kind] - order[b.kind] || natural(a.id, b.id));
  for (const b of brs) {
    const busway = branchType(b) === 'busway';
    const c = b.cable || {};
    let Ib = null, In = null;
    if (panelRes) {
      if (b.kind === 'circuit') { const n = M.nodes.get(b.b); const r = panelRes.get(n?.pano)?.rows?.find((x) => !x.virtual && String(x.no) === String(n?.devre)); Ib = r?.I ?? null; In = r?.InUsed ?? r?.In ?? null; }
      else if (b.kind === 'feeder') { const child = M.nodes.get(b.b)?.panel, par = M.nodes.get(b.a)?.panel; const pr = panelRes.get(child); Ib = pr?.It ?? null; const v = panelRes.get(par)?.rows?.find((x) => x.virtual && x.no === '→' + child); In = v?.InUsed ?? v?.In ?? null; }
      else if (b.kind === 'incomer') { const pr = panelRes.get(M.nodes.get(b.b)?.panel); Ib = pr?.It ?? null; In = pr?.main ?? null; }
    }
    if (In == null && resolver && b.switches[0]) { const d = safeResolve(resolver, b.switches[0]).dev; if (d) In = d.device.In; }
    const bw = busway ? b.busway || {} : null;
    rows.push({
      id: b.id, kind: KIND_TR[b.kind] || b.kind, from: nodeName(M, b.a), to: nodeName(M, b.b), medium: busway ? 'bara kanalı' : b.kind === 'coupling' ? 'kuplaj (bara bağlantısı)' : 'kablo',
      cable: busway ? (bw.name || bw.type || '') : c.cable || '', n: busway ? '' : c.n ?? '', S: busway ? '' : nf(c.S, 1), Spe: busway ? '' : nf(c.Spe, 1), mat: busway ? '' : c.mat || '',
      L: nf(busway ? bw.L ?? c.L : c.L, 1), Ib: nf(Ib, 1), In: nf(In, 1), switches: b.switches.join(', '),
      note: b.kind === 'coupling' ? (b.dir === 'a2b' ? 'yönlü kuplaj' : '') : !busway && !c.S && b.kind !== 'incomer' ? 'kablo verisi yok' : '',
    });
  }
  return rows;
}

/** Seçicilik çifti satırları (dimension.selectivitySummary çıktısı) */
export function selectivityRows(pairs = []) {
  return (pairs || []).map((p) => ({ bus: p.pano, up: p.up, down: p.down, level: p.level, Is: p.Is == null ? '' : Number.isFinite(p.Is) ? kA(p.Is) : '∞', Ikmax: kA(p.Ikmax), text: p.text || '' }));
}

/** Seçicilik çiftlerinin kapsadığı şalter kimlikleri */
export function coveredSwitches(pairs = []) {
  const out = new Set();
  for (const p of pairs || []) {
    if (!p?.pano) continue;
    const m = /^→(.+)$/.exec(String(p.no ?? ''));
    if (m) { out.add(`B:${p.pano}/→${m[1]}`); out.add(`M:${m[1]}`); }
    else { out.add(`B:${p.pano}/${p.no}`); out.add(`M:${p.pano}`); }
  }
  return out;
}

/**
 * Değerlendirilmeyen cihazlar: seçicilik çiftlerinde yer almayan şalterler.
 * @param {object} M · @param {object[]} pairs · @param {{resolver?}} o
 */
export function unevaluatedRows(M, pairs = [], { resolver = null } = {}) {
  const cov = coveredSwitches(pairs);
  const rows = [];
  for (const sw of [...M.switches.values()].sort((a, b) => CAT_ORDER.indexOf(CAT[a.role]) - CAT_ORDER.indexOf(CAT[b.role]) || natural(a.id, b.id))) {
    if (cov.has(sw.id)) continue;
    let reason;
    const r = safeResolve(resolver, sw.id);
    if (sw.role === 'incomer') reason = 'kaynak giriş şalteri: üst koruma (OG / kaynak koruması) ağ modelinde yok — ARIZASIM ya da TCC çalışmasıyla değerlendirin';
    else if (sw.role === 'coupling') reason = 'kuplaj şalteri: seçicilik çifti tanımlı değil (cihaz ataması ARIZASIM ayarlarında)';
    else if (!r.dev) reason = `cihaz verisi yok${r.note ? ` (${r.note})` : ''}`;
    else if (sw.role === 'circuit') reason = 'devre şalteri: pano ana şalteri modeli yok ya da anma akımı belirsiz';
    else reason = 'çift değerlendirilmedi (üst cihaz verisi yok)';
    rows.push({ id: sw.id, label: sw.label, role: ROLE_TR[sw.role] || sw.role, reason });
  }
  return rows;
}

// ---------------------------------------------------------------- kısayollar
/** Kategorize cihaz listesi CSV */
export const deviceListCsv = (M, o = {}) => docCsv('devices', deviceRows(M, o));
/** Koruma ayar listesi CSV */
export const settingsCsv = (M, o = {}) => docCsv('settings', settingsRows(M, o));
/** Kısa devre listesi (düz) CSV — scAnalyze sonucu */
export const scListCsv = (R) => docCsv('shortcircuit', scRows(R));
/** Bara / kablo listesi CSV */
export const cableListCsv = (M, o = {}) => docCsv('cables', cableRows(M, o));
/** Seçicilik dokümanı CSV (değerlendirilen çiftler) */
export const selectivityDocCsv = (pairs) => docCsv('selectivity', selectivityRows(pairs));
/** Değerlendirilmeyen cihazlar CSV */
export const unevaluatedCsv = (M, pairs, o = {}) => docCsv('unevaluated', unevaluatedRows(M, pairs, o));

/**
 * Tüm listeler (arayüz tek seferde indirir).
 * @param {{M, resolver?, panelRes?, sc?: object, pairs?: object[]}} o
 * @returns {{[kind]: string}} yalnız verisi olan listeler (sc yoksa kısa devre listesi yok)
 */
export function docBundle({ M, resolver = null, panelRes = null, sc = null, pairs = null } = {}) {
  const out = { devices: deviceListCsv(M, { resolver }), settings: settingsCsv(M, { resolver }), cables: cableListCsv(M, { panelRes, resolver }) };
  if (sc) out.shortcircuit = scListCsv(sc);
  if (pairs) { out.selectivity = selectivityDocCsv(pairs); out.unevaluated = unevaluatedCsv(M, pairs, { resolver }); }
  return out;
}
