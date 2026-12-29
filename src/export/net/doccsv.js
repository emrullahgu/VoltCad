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
import { findRow } from '../../loadwords.js';
import { deviceLabel, MODELS } from '../../tcc/devices.js';
import { N_, t, tOut, tcOut, numLocale, localeNum, getOutLang } from '../../i18n.js';
import { csvRow, csvCellQ } from '../../csvout.js';
// CSV dosyaya yazılır: başlık ve hücre metinleri tOut (belgenin çıktı dili). Şemadaki Türkçe etiketler ileti kimliğidir
// (N_ ile işaretli); başlık satırı docHeaders/docCsv'de çevrilir, şema dondurulmuş veri olarak kalır.

export const DOC_CSV_VERSION = 1;

/** Sütun şeması: liste → {title, columns: [{key, label}]} (etiket = CSV başlığı) */
export const DOC_CSV_SCHEMA = Object.freeze({
  devices: {
    title: N_('Türe göre cihaz listesi'),
    columns: [
      ['category', N_('Kategori')], ['id', N_('Kimlik')], ['label', N_('Cihaz')], ['bus', N_('Bara')], ['feeds', N_('Beslediği')], ['role', N_('Rol')],
      ['poles', N_('Kutup')], ['normal', N_('Normal durum')], ['locked', N_('Kilitli')], ['type', N_('Cihaz tipi')], ['In', 'In (A)'], ['data', N_('Cihaz verisi kaynağı')], ['note', N_('Not')],
    ],
  },
  settings: {
    title: N_('Koruma ayar listesi'),
    columns: [
      ['id', N_('Kimlik')], ['label', N_('Cihaz')], ['bus', N_('Bara')], ['model', N_('Model')], ['In', 'In (A)'], ['Ir', 'Ir (×In)'], ['tr', 'tr (s)'], ['Isd', 'Isd (×Ir)'],
      ['tsd', 'tsd (s)'], ['i2tS', 'S I²t'], ['Ii', 'Ii (×In)'], ['Ig', 'Ig (×In)'], ['tg', 'tg (s)'], ['curve', N_('Eğri / sınıf')], ['data', N_('Cihaz verisi kaynağı')], ['text', N_('Ayar özeti')],
    ],
  },
  shortcircuit: {
    title: N_('Kısa devre listesi (zarf)'),
    columns: [
      ['node', N_('Düğüm')], ['kind', N_('Tür')], ['bus', N_('Pano / bara')], ['Ik3max', 'I"k3 max (kA)'], ['ipmax', 'ip (kA)'], ['Ik2max', 'I"k2 max (kA)'], ['Ik1max', 'I"k1 max (kA)'],
      ['Ik3min', 'I"k3 min (kA)'], ['Ik1min', 'I"k1 min (kA)'], ['modeMax', N_('Belirleyici mod (max)')], ['modeMin', N_('Belirleyici mod (min)')], ['note', N_('Not')],
    ],
  },
  cables: {
    title: N_('Bara / kablo listesi'),
    columns: [
      ['id', N_('Dal')], ['kind', N_('Tür')], ['from', N_('Başlangıç düğümü')], ['to', N_('Bitiş')], ['medium', N_('İletim ortamı')], ['cable', N_('Kablo / tip')], ['n', N_('Paralel')], ['S', 'S (mm²)'],
      ['Spe', 'PE (mm²)'], ['mat', N_('İletken')], ['L', 'L (m)'], ['Ib', 'Ib (A)'], ['In', 'In (A)'], ['switches', N_('Şalterler')], ['note', N_('Not')],
    ],
  },
  selectivity: {
    title: N_('Seçicilik dokümanı'),
    columns: [['bus', N_('Pano')], ['up', N_('Üst cihaz')], ['down', N_('Alt cihaz')], ['level', N_('Seçicilik')], ['Is', 'Is (kA)'], ['Ikmax', N_('Ik maks (kA)')], ['text', N_('Açıklama')]],
  },
  unevaluated: {
    title: N_('Değerlendirilmeyen cihazlar'),
    columns: [['id', N_('Kimlik')], ['label', N_('Cihaz')], ['role', N_('Rol')], ['reason', N_('Neden')]],
  },
});
/** Liste anahtarları */
export const DOC_CSV_KINDS = Object.keys(DOC_CSV_SCHEMA);
/** Listenin başlık satırı (sütun etiketleri) */
const headOf = (c) => (c[0] === 'locked' ? tcOut('şalter', 'Kilitli') : tOut(c[1])); // katmanın ve pencerenin "Kilitli"si başka sözcük ister
export const docHeaders = (kind) => (DOC_CSV_SCHEMA[kind]?.columns || []).map(headOf);

const nf = (v, d = 3) => (v == null || v === '' || !Number.isFinite(+v) ? '' : localeNum(+v, numLocale(getOutLang()), d, false));
const kA = (v) => (v == null ? '' : nf(v / 1000, 3));

/**
 * Satır nesnelerinden CSV (şema sütun sırası; şemada olmayan alanlar yazılmaz).
 * @param {string} kind DOC_CSV_KINDS · @param {object[]} rows · @param {{header?: boolean}} o
 */
export function docCsv(kind, rows, { header = true } = {}) {
  const S = DOC_CSV_SCHEMA[kind];
  if (!S) throw new Error(t('Bilinmeyen belge listesi: {kind}', { kind }));
  const lines = [];
  if (header) lines.push(csvRow(S.columns.map(headOf), csvCellQ));
  for (const r of rows || []) lines.push(csvRow(S.columns.map((c) => r[c[0]]), csvCellQ));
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
// CAT değerleri sıralama anahtarıdır (CAT_ORDER); satıra yazılırken tOut ile çevrilir
const CAT = { incomer: N_('Kaynak giriş şalteri'), coupling: N_('Kuplaj şalteri'), feeder: N_('Tali pano besleme şalteri'), main: N_('Pano ana şalteri'), circuit: N_('Devre koruma cihazı') };
const CAT_ORDER = ['Kaynak', ...Object.values(CAT)];
const ROLE_TR = { incomer: N_('kaynak girişi'), coupling: N_('kuplaj'), feeder: N_('besleme'), main: N_('ana'), circuit: N_('devre') };
const roleText = (role) => (ROLE_TR[role] ? tOut(ROLE_TR[role]) : role);
const stateTr = (s) => (s === 'open' ? tcOut('şalter', 'açık') : tcOut('şalter', 'kapalı'));
/** Cihaz verisi kaynağı hücresi: çözücünün 'yok' işareti çevrilir, diğer kaynak adları (katalog / proje) olduğu gibi */
const srcText = (s) => (s === 'yok' ? tOut('yok') : s);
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
    rows.push({ category: tcOut('elektrik', 'Kaynak'), id: sid, label: n.name, bus: buses, feeds: buses, role: n.role === 'backup' ? tOut('yedek') : tOut('asıl'), poles: '', normal: '', locked: '', type: SOURCE_KINDS[n.srcKind] || n.srcKind, In: nf(p.Sr ? (p.Sr * 1000) / (Math.sqrt(3) * (p.Ur ?? p.Un ?? 400)) : null, 1), data: n.project ? tOut('proje kaynağı') : tOut('ağ modeli (AGMODELI)'), note: `${n.earthing}${p.Sr ? ` · Sr ${nf(p.Sr, 0)} kVA` : ''}` });
  }
  const sws = [...M.switches.values()].sort((a, b) => CAT_ORDER.indexOf(CAT[a.role]) - CAT_ORDER.indexOf(CAT[b.role]) || natural(a.id, b.id));
  for (const sw of sws) {
    const e = switchEnds(M, sw);
    const r = safeResolve(resolver, sw.id);
    const dev = r.dev;
    rows.push({
      category: CAT[sw.role] ? tOut(CAT[sw.role]) : sw.role, id: sw.id, label: sw.label, bus: e.bus, feeds: e.feeds, role: roleText(sw.role), poles: sw.poles ?? '', normal: stateTr(sw.normal), locked: sw.locked ? tOut('evet') : '',
      type: dev ? (MODELS[dev.parametric?.model]?.label || dev.device?.type || '') : '', In: dev ? nf(dev.device?.In, 1) : '', data: srcText(r.source || ''), note: r.note || '',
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
      Ir: etu || tm ? nf(s.Ir, 3) : '', tr: etu ? nf(s.tr, 3) : '', Isd: etu ? nf(s.Isd, 3) : '', tsd: etu ? nf(s.tsd, 3) : '', i2tS: etu ? (s.i2tS ? tcOut('ayar', 'açık') : tcOut('ayar', 'kapalı')) : '',
      Ii: etu || tm ? nf(s.Ii, 3) : '', Ig: etu ? nf(s.Ig, 3) : '', tg: etu && s.Ig != null ? nf(s.tg, 3) : '',
      curve: m === 'MCB-60898' ? d.device.curve : m === 'FUSE' ? d.device.fuseClass : '', data: srcText(r.source || 'yok'), text: d ? deviceLabel(d) : r.note || tOut('cihaz verisi yok'),
    });
  }
  return rows;
}

/** Kısa devre listesi (düz) satırları — scAnalyze sonucundan */
export function scRows(R) {
  const mn = (id) => (id == null ? '' : R.modes?.find((m) => m.id === id)?.name || id);
  const noSrc = (inf, v) => (inf && v == null ? tOut('kaynak verisi yok') : kA(v));
  const rows = [];
  for (const b of R?.buses || []) {
    if (!b.energizedIn?.length) { rows.push({ node: b.name, kind: tOut('bara'), bus: b.name, note: tOut('hiçbir modda enerjili değil') }); continue; }
    rows.push({ node: b.name, kind: tOut('bara'), bus: b.name, Ik3max: noSrc(b.infinite, b.Ik3max), ipmax: kA(b.ipmax), Ik2max: kA(b.Ik2max), Ik1max: kA(b.Ik1max), Ik3min: kA(b.Ik3min), Ik1min: kA(b.Ik1min), modeMax: mn(b.Ik3maxMode), modeMin: mn(b.Ik1minMode ?? b.Ik3minMode), note: b.infinite ? `${tOut('kaynak verisi yok')} — ${tOut('kontrol edilemedi')}` : b.atMin?.ik1Reason || '' });
  }
  for (const c of R?.circuits || []) {
    const name = `${c.name}${c.desc ? ' ' + c.desc : ''}`;
    if (!c.energizedIn?.length) { rows.push({ node: name, kind: tOut('devre ucu'), bus: c.pano, note: tOut('enerjisiz') }); continue; }
    rows.push({ node: name, kind: tOut('devre ucu'), bus: c.pano, Ik3max: noSrc(c.infinite, c.Ik3max), ipmax: kA(c.ipmax), Ik2max: kA(c.Ik2max), Ik1max: kA(c.Ik1max), Ik3min: kA(c.Ik3min), Ik1min: kA(c.Ik1min), modeMax: mn(c.Ik3maxMode), modeMin: mn(c.Ik1minMode ?? c.Ik3minMode), note: c.phases !== 3 ? tOut('tek fazlı devre') : '' });
  }
  return rows;
}

const KIND_TR = { incomer: N_('kaynak girişi'), feeder: N_('tali pano beslemesi'), coupling: N_('kuplaj'), circuit: N_('devre') };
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
      if (b.kind === 'circuit') { const n = M.nodes.get(b.b); const r = findRow(panelRes.get(n?.pano)?.rows, n?.devre); Ib = r?.I ?? null; In = r?.InUsed ?? r?.In ?? null; }
      else if (b.kind === 'feeder') { const child = M.nodes.get(b.b)?.panel, par = M.nodes.get(b.a)?.panel; const pr = panelRes.get(child); Ib = pr ? Math.max(pr.It || 0, pr.Imax || 0, pr.netLoad?.I || 0) : null; const v = panelRes.get(par)?.rows?.find((x) => x.virtual && x.no === '→' + child); In = v?.InUsed ?? v?.In ?? null; }
      else if (b.kind === 'incomer') { const pr = panelRes.get(M.nodes.get(b.b)?.panel); Ib = pr ? Math.max(pr.It || 0, pr.Imax || 0, pr.netLoad?.I || 0) : null; In = pr?.main ?? null; }
    }
    if (In == null && resolver && b.switches[0]) { const d = safeResolve(resolver, b.switches[0]).dev; if (d) In = d.device.In; }
    const bw = busway ? b.busway || {} : null;
    rows.push({
      id: b.id, kind: KIND_TR[b.kind] ? tOut(KIND_TR[b.kind]) : b.kind, from: nodeName(M, b.a), to: nodeName(M, b.b), medium: busway ? tOut('bara kanalı') : b.kind === 'coupling' ? tOut('kuplaj (bara bağlantısı)') : tOut('kablo'),
      cable: busway ? (bw.name || bw.type || '') : c.cable || '', n: busway ? '' : c.n ?? '', S: busway ? '' : nf(c.S, 1), Spe: busway ? '' : nf(c.Spe, 1), mat: busway ? '' : c.mat || '',
      L: nf(busway ? bw.L ?? c.L : c.L, 1), Ib: nf(Ib, 1), In: nf(In, 1), switches: b.switches.join(', '),
      note: b.kind === 'coupling' ? (b.dir === 'a2b' ? tOut('yönlü kuplaj') : '') : !busway && !c.S && b.kind !== 'incomer' ? tOut('kablo verisi yok') : '',
    });
  }
  return rows;
}

/** Seçicilik çifti satırları (dimension.selectivitySummary çıktısı) */
export function selectivityRows(pairs = []) {
  return (pairs || []).map((p) => ({ bus: p.pano, up: p.upOut ?? p.up, down: p.downOut ?? p.down, level: p.level, Is: p.Is == null ? '' : Number.isFinite(p.Is) ? kA(p.Is) : '∞', Ikmax: kA(p.Ikmax), text: p.textOut || p.text || '' }));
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
    if (sw.role === 'incomer') reason = tOut('kaynak giriş şalteri: üst koruma (OG / kaynak koruması) ağ modelinde yok — ARIZASIM ya da TCC çalışmasıyla değerlendirin');
    else if (sw.role === 'coupling') reason = tOut('kuplaj şalteri: seçicilik çifti tanımlı değil (cihaz ataması ARIZASIM ayarlarında)');
    else if (!r.dev) reason = r.note ? tOut('cihaz verisi yok ({note})', { note: r.note }) : tOut('cihaz verisi yok');
    else if (sw.role === 'circuit') reason = tOut('devre şalteri: pano ana şalteri modeli yok ya da anma akımı belirsiz');
    else reason = tOut('kontrol edilemedi (üst cihaz verisi yok)');
    rows.push({ id: sw.id, label: sw.label, role: roleText(sw.role), reason });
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
