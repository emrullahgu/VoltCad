// Arıza simülasyonu ve seçicilik canlandırması (Dalga 3C, S10) — saf mantık, DOM yok.
// Arayüz: src/ext/faultsim.js (ARIZASIM) · Kural paketi: src/rules/faultsim.js · Belge: docs/features/faultsim.md
//
// Kullanıcının seçtiği düğümde (bara ya da devre ucu) bir arıza varsayılır ve şu zincir izlenir:
//   1. Arıza akımı: mevcut kısa devre çözücüsü (src/net/shortcircuit.js solveMode, IEC 60909-0:2016) ile seçili işletme
//      modunda Ik3 / Ik1 (en büyük: cmax, 20 °C; en küçük: cmin, θe). Akım elle de verilebilir.
//   2. Besleme yolu: işletme modu topolojisinden (src/net/opmodes.js topology / feedPath — SALT OKUNUR) kaynaktan arıza
//      noktasına kadar dallar; dalların şalterleri kaynaktan arızaya sıralı koruma cihazı listesidir.
//   3. Açma süreleri: her cihazın TCC açma modeli (src/tcc/devices.js tripModel) — arıza akımında en erken (tmin) ve en geç
//      (tmax) açma süresi. Cihaz kaydı sırası: kullanıcı ataması (project.ext.faultsim.devices, TCC çalışmasına bağlantı ya
//      da açık eğri kaydı) > satırın kendi TCC kaydı / katalog kaydı (src/net/dimension.js deviceOf) > standart model
//      (MCB IEC 60898-1 / kompakt şalter IEC 60947-2).
//   4. İlk açan: arıza akımında en geç açma süresi (tmax) en küçük olan cihaz (eşitlikte arızaya en yakın olan). Arıza en
//      geç tc = tmax(ilk açan) anında temizlenir.
//   5. Seçicilik: tmin(diğer) < tc + Δt olan cihaz da açabilir (bantlar örtüşür) — src/tcc/coord.js ile aynı ölçüt
//      ("alt cihazın en geç açma süresi + Δt < üst cihazın en erken açma süresi"). Üretici seçicilik tablosunda çift tam
//      seçici ya da Is ≥ arıza akımı ise tablo esas alınır (evaluatePair). Arızaya en yakın cihazın üstündeki bir cihaz
//      açıyorsa seçicilik kaybıdır: ARIZA.SECICILIK bulgusu.
//   6. Enerjisiz kalanlar: açan şalterler işletme moduna "açık" olarak eklenip topology() yeniden kurulur (enerjilendirme);
//      önce enerjili olup sonra enerjisiz kalan yükler ve baralar listelenir. Pano / devre şalterlerinin anahtarları netgraph
//      ile aynı olduğundan liste ETKI (src/netgraph.js impact / simulateOpen) ile aynıdır.
//   7. Zaman çizelgesi: arıza (t = 0), açma bandı başlangıçları, açmalar, temizleme, açmayan cihazların geri dönmesi.
//
// Kabuller (belgede ayrıntılı): radyal akım kabulü — yol üzerindeki her cihazdan arıza akımının tamamı geçer (paralel kaynak
// ve motor katkısında üst cihazlar için üst sınır, seçicilik açısından güvenli taraf); cihaz modelleri ve toleranslar
// src/tcc ön ayarlarıdır; 80 ms altındaki çakışmada eğri karşılaştırması geçerli değildir (üretici tablosu gerekir).
import { topology, feedPath, NORMAL_MODE } from './opmodes.js';
import { solveMode, normalizeSc } from './shortcircuit.js';
import { netLabel } from './model.js';
import { panelTopology } from '../netgraph.js';
import { computeProject, mainDevice } from '../panel.js';
import { tripModel, normalizeTccDevice, tccFromLegacy, tccFromCatalog, deviceLabel } from '../tcc/devices.js';
import { evaluatePair, pairText } from '../tcc/coord.js';
import { deviceOf } from './dimension.js';
import P from '../../data/tcc/tolerance-presets.json' with { type: 'json' };

export const FAULTSIM_VERSION = 1;
export const FAULTSIM_KEY = 'faultsim';
/** Arıza durumları: tür ve kısa devre çözümündeki karşılığı */
export const FAULT_CASES = {
  Ik3max: { label: 'Ik3 maks (3 faz, cmax)', q: 'Ik3', kase: 'max' },
  Ik3min: { label: 'Ik3 min (3 faz, cmin)', q: 'Ik3', kase: 'min' },
  Ik1max: { label: 'Ik1 maks (faz-toprak, cmax)', q: 'Ik1', kase: 'max' },
  Ik1min: { label: 'Ik1 min (faz-toprak, cmin)', q: 'Ik1', kase: 'min' },
};
export const FAULT_CASE_KEYS = Object.keys(FAULT_CASES);
export const DEFAULT_CASES = ['Ik3max', 'Ik1min'];
/** Bulgu kodları (src/rules/faultsim.js aynı kodları kullanır) */
export const FAULT_CODES = {
  'ARIZA.SECICILIK': { severity: 'warning', title: 'Arızada üst kademe koruma da açıyor (seçicilik kaybı)', clause: 'IEC 60364-5-53:2019 536.4 (seçicilik; eski baskıda 535.1 — baskıya göre doğrulanmalı); ölçüt: src/tcc/coord.js', fix: 'Üst cihazın gecikme / ani açma ayarını yükseltin ya da alt cihazı küçültün (TCC penceresi ayar önerileri); üretici seçicilik tablosunu girin' },
  'ARIZA.ACMAYOK': { severity: 'error', title: 'Arızayı hiçbir koruma cihazı açmıyor', clause: 'IEC 60364-4-41 411.3.2 / IEC 60364-4-43 434', fix: 'Koruma cihazının anma / ayar değerini düşürün ya da kablo kesitini büyütün (Ik min); BOYUTLANDIR ile denetleyin' },
  'ARIZA.VERI': { severity: 'unchecked', title: 'Arıza simülasyonu yapılamadı (eksik veri)', clause: 'IEC 60909-0:2016; TCC cihaz verisi', fix: 'Kaynak / kablo verisini (KISADEVRE) ve cihaz anma değerlerini tamamlayın ya da ARIZASIM penceresinde cihaz atayın' },
};
export const FAULT_CLAUSE = {
  sc: 'IEC 60909-0:2016 (7.2 Ik3, 7.5 Ik1)', sel: 'IEC 60364-5-53:2019 536.4 (eski baskıda 535.1)', mcb: 'IEC 60898-1 8.6.1', tm: 'IEC 60947-2 7.2.1.2 / Tablo 6',
};
/** Ayar varsayılanları (değiştirilebilir proje ayarı; standart değeri değildir) */
export const FAULTSIM_DEFAULTS = Object.freeze({ cases: DEFAULT_CASES, dt: 0, rule: true, scanBuses: true });

const num = (v) => (v === '' || v == null || !isFinite(+v) ? null : +v);
const pos = (v) => (num(v) > 0 ? +v : null);
const fin = (v) => typeof v === 'number' && isFinite(v);
const EPS = 1e-9;
const nfx = (v, d = 3) => (v == null || !isFinite(+v) ? '' : (+v).toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: d }));
export const fmtA = (I) => (I == null || !isFinite(I) ? '—' : I >= 1000 ? `${(+(I / 1000).toFixed(2)).toLocaleString('tr-TR')} kA` : `${Math.round(I).toLocaleString('tr-TR')} A`);
export const fmtT = (t) => (t == null ? '—' : !isFinite(t) ? 'açmaz' : t < 1 ? `${Math.round(t * 1000).toLocaleString('tr-TR')} ms` : `${(+t.toPrecision(3)).toLocaleString('tr-TR')} s`);

// ---------------------------------------------------------------- ayarlar (project.ext.faultsim)
/** Boş / eksik ayarı tamamlar; bilinmeyen alanları atar. Girdi değişmez. */
export function normalizeFaultSettings(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const cases = (Array.isArray(o.cases) ? o.cases : DEFAULT_CASES).filter((c, i, a) => FAULT_CASES[c] && a.indexOf(c) === i);
  const devices = {};
  if (o.devices && typeof o.devices === 'object') {
    for (const [k, v] of Object.entries(o.devices)) {
      if (!k || !v || typeof v !== 'object') continue;
      if (typeof v.tccId === 'string' && v.tccId) devices[k] = { tccId: v.tccId };
      else if (v.parametric || v.device || v.schema) devices[k] = normalizeTccDevice(v);
    }
  }
  const dt = num(o.dt);
  return {
    version: FAULTSIM_VERSION, cases: cases.length ? cases : [...DEFAULT_CASES], dt: dt != null && dt >= 0 && dt <= 2 ? dt : 0,
    rule: o.rule !== false, scanBuses: o.scanBuses !== false, devices, last: typeof o.last === 'string' ? o.last : '',
  };
}

// ---------------------------------------------------------------- koruma cihazları
/**
 * Şalter kimliği → TCC cihaz kaydı çözücüsü (pano projesinden; anahtarlar netgraph / ağ modeli ile aynı):
 *   M:<pano>            pano ana şalteri (kullanılan In: computeProject; tür: mainKind / mainCurve / mainIi; katalog: mainCatalogId)
 *   B:<üst>/→<tali>     üst panodaki tali pano besleme şalteri (sanal satır: feeder.In ya da tali ana şalter In)
 *   B:<pano>/<devre>    devre şalteri (cetvel satırı: In / InUsed, curve, devKind, Ii, catalogId, tcc)
 *   diğer (Q:<kaynak>, kuplaj)  yalnız kullanıcı ataması
 * @param {{list, source}} project
 * @param {{catalog?: (id) => object, overrides?: object, tcc?: object[]}} o overrides: ayarların devices alanı
 * @returns {(swId: string) => {dev: object|null, source: string, note?: string}}
 */
export function deviceResolver(project, { catalog = null, overrides = null, tcc = [] } = {}) {
  const list = Array.isArray(project?.list) ? project.list : [];
  const byName = new Map(list.map((p) => [p?.name, p]));
  let res = null;
  try { res = computeProject(list, project?.source || null); } catch { res = null; }
  if (!res) {
    // besleme döngüsü (computeProject hata verir): döngüdeki panolar dışarıda bırakılarak yeniden hesaplanır
    try { const cyc = panelTopology(list).inCycle; res = computeProject(list.filter((pn) => !cyc.has(pn?.name)), project?.source || null); } catch { res = null; }
  }
  const cat = (id) => { if (!id || typeof catalog !== 'function') return null; try { return catalog(id) || null; } catch { return null; } };
  const cache = new Map();
  const resolve = (id) => {
    const ov = overrides?.[id];
    if (ov) {
      if (ov.tccId) {
        const d = (Array.isArray(tcc) ? tcc : []).find((x) => x?.id === ov.tccId);
        if (d) return { dev: normalizeTccDevice(JSON.parse(JSON.stringify(d))), source: 'TCC çalışması' };
        return { dev: null, source: 'yok', note: `Atanan TCC cihazı (${ov.tccId}) çalışmada yok` };
      }
      return { dev: normalizeTccDevice(JSON.parse(JSON.stringify(ov))), source: 'kullanıcı ataması' };
    }
    let m = /^M:(.+)$/.exec(id);
    if (m) {
      const pn = byName.get(m[1]);
      const In = pos(res?.get(m[1])?.main) ?? pos(pn?.mainIn);
      if (!pn || !In) return { dev: null, source: 'yok', note: 'ana şalter anma akımı yok' };
      const rec = cat(pn.mainCatalogId);
      const d = rec ? tccFromCatalog(rec, In) : null;
      if (d) return { dev: d, source: 'katalog' };
      return { dev: tccFromLegacy(mainDevice(pn, In)), source: 'standart model' };
    }
    m = /^B:(.+?)\/→(.+)$/.exec(id);
    if (m) {
      const child = byName.get(m[2]);
      const v = res?.get(m[1])?.rows?.find((r) => r.virtual && r.no === '→' + m[2]);
      const f = child?.feeder || {};
      const row = v ? { ...v, devKind: f.devKind, Ii: f.Ii, catalogId: f.catalogId, tcc: f.tcc } : null;
      const In = pos(row?.InUsed) ?? pos(row?.In);
      if (!row || !In) return { dev: null, source: 'yok', note: 'besleme şalteri anma akımı yok' };
      const d = deviceOf(row, { catalog, In });
      return d ? { dev: d, source: row.tcc ? 'satır TCC kaydı' : row.catalogId && cat(row.catalogId) ? 'katalog' : 'standart model' } : { dev: null, source: 'yok' };
    }
    m = /^B:(.+)\/([^/]+)$/.exec(id);
    if (m && byName.has(m[1])) {
      const row = res?.get(m[1])?.rows?.find((r) => !r.virtual && String(r.no) === m[2]);
      const In = pos(row?.InUsed) ?? pos(row?.In);
      if (!row || !In) return { dev: null, source: 'yok', note: 'devre şalteri anma akımı yok' };
      const d = deviceOf(row, { catalog, In });
      return d ? { dev: d, source: row.tcc ? 'satır TCC kaydı' : row.catalogId && cat(row.catalogId) ? 'katalog' : 'standart model' } : { dev: null, source: 'yok' };
    }
    return { dev: null, source: 'yok', note: 'cihaz atanmamış (kaynak giriş / kuplaj şalteri)' };
  };
  return (id) => {
    if (!cache.has(id)) { let r; try { r = resolve(id); } catch (err) { r = { dev: null, source: 'yok', note: String(err?.message || err) }; } cache.set(id, r); }
    return cache.get(id);
  };
}

// ---------------------------------------------------------------- hazırlık
/** Modun kopyası, verilen şalterler açık */
export function withOpen(mode, ids) {
  const m = mode || NORMAL_MODE;
  const sw = { ...(m.sw || {}) };
  for (const id of ids) sw[id] = 'open';
  return { ...m, id: `${m.id}+ariza`, name: `${m.name} (arıza sonrası)`, sw, implicit: false };
}

/**
 * Enerjilendirme: açılan şalterlerden sonra enerjisiz kalanlar (modun temel durumuna göre).
 * @returns {{loads: string[], buses: string[], kW: number, T: object}}
 */
export function energize(M, mode, openIds, T0 = null) {
  const base = T0 || topology(M, mode);
  if (!openIds?.length) return { loads: [], buses: [], kW: 0, T: base };
  const T = topology(M, withOpen(mode, openIds));
  const loads = [], buses = [];
  for (const k of base.energized) {
    if (T.energized.has(k)) continue;
    const n = M.nodes.get(k);
    if (n?.kind === 'load') loads.push(k); else if (n?.kind === 'bus') buses.push(k);
  }
  const kW = loads.reduce((s, k) => s + (M.nodes.get(k).P || 0), 0);
  return { loads, buses, kW, T };
}

/**
 * Ortak hazırlık (bir mod için bir kez): topoloji, kısa devre çözümü, cihaz çözücüsü.
 * @param {object} M ağ modeli
 * @param {{mode?, project?, settings?: object, sc?: object, catalog?, tcc?: object[], table?: object[], resolver?}} o
 *   settings: normalizeFaultSettings biçimi · sc: kısa devre ayarları (doc.sc2) · table: TCC üretici seçicilik tablosu
 */
export function prepareFaultSim(M, o = {}) {
  const mode = o.mode || NORMAL_MODE;
  const T = o.T || topology(M, mode);
  const settings = normalizeFaultSettings(o.settings);
  let sol = null, scError = null;
  try { sol = o.solution || solveMode(M, mode, normalizeSc(o.sc), { T }); } catch (err) { scError = String(err?.message || err); }
  const resolver = o.resolver || deviceResolver(o.project || { list: [] }, { catalog: o.catalog || null, overrides: settings.devices, tcc: o.tcc || [] });
  const models = new Map();
  const modelOf = (dev) => {
    if (!dev) return null;
    const k = dev.id + '|' + JSON.stringify(dev.device) + '|' + JSON.stringify(dev.parametric);
    if (!models.has(k)) { let m = null; try { m = tripModel(dev); } catch { m = null; } models.set(k, m); }
    return models.get(k);
  };
  return { M, mode, T, sol, scError, settings, resolver, modelOf, table: Array.isArray(o.table) ? o.table : [], dt: o.dt != null ? +o.dt || 0 : settings.dt };
}

/** Düğümdeki arıza akımı (kısa devre çözümünden) */
export function faultCurrent(ctx, node, kase) {
  const C = FAULT_CASES[kase];
  const n = ctx.M.nodes.get(node);
  if (!C || !n || !ctx.sol) return { I: null, reason: ctx.scError ? `kısa devre hesabı: ${ctx.scError}` : 'kısa devre sonucu yok' };
  const where = n.kind === 'load' ? 'loads' : n.kind === 'bus' ? 'buses' : null;
  if (!where) return { I: null, reason: 'kaynak düğümünde arıza simüle edilmez' };
  const r = ctx.sol[C.kase][where].get(node);
  if (!r) return { I: null, reason: 'düğüm bu modda enerjisiz ya da kısa devre sonucu yok' };
  if (r.infinite) return { I: null, reason: 'sonsuz kaynak (S"kQ girilmemiş) — akım sonsuz kabul edildi' };
  const I = pos(r[C.q]);
  if (!I) {
    if (C.q === 'Ik3' && n.kind === 'load' && n.phases !== 3) return { I: null, reason: 'tek fazlı devre: üç faz arızası yok', skip: true };
    return { I: null, reason: C.q === 'Ik1' ? r.ik1Reason || 'faz-toprak akımı hesaplanamadı' : 'akım hesaplanamadı' };
  }
  return { I, r };
}

/** Besleme yolu üzerindeki şalterler (kaynaktan arızaya sıralı): [{id, branch, role, label}] */
export function pathSwitches(M, T, node) {
  const path = feedPath(T, node);
  const out = [];
  for (const p of path) {
    if (!p.branch) continue;
    const b = M.branches.get(p.branch);
    for (const s of b?.switches || []) {
      const sw = M.switches.get(s);
      out.push({ id: s, branch: p.branch, role: sw?.role || '', label: sw?.label || s });
    }
  }
  return { path, switches: out };
}

// ---------------------------------------------------------------- tek durum
/**
 * Tek düğüm, tek arıza durumu (ya da elle akım).
 * @param {object} ctx prepareFaultSim çıktısı · @param {string} node ağ modeli düğümü (bara / yük)
 * @param {string} kase FAULT_CASES anahtarı ya da 'elle' · @param {{I?: number}} o elle akım (A)
 */
export function simulateCase(ctx, node, kase, o = {}) {
  const { M, T } = ctx;
  const n = M.nodes.get(node);
  const out = {
    node, kase, label: kase === 'elle' ? 'Elle girilen akım' : FAULT_CASES[kase]?.label || kase, I: null, reason: null, skip: false,
    devices: [], first: null, trips: [], clearTime: null, selective: null, nearest: null, timeline: [], deenergized: { loads: [], buses: [], kW: 0 },
    findings: [], notes: [], missing: [],
  };
  if (!n) { out.reason = 'düğüm modelde yok'; return out; }
  if (!T.energized.has(node)) { out.reason = 'düğüm bu işletme modunda enerjisiz'; return out; }
  if (kase === 'elle') { out.I = pos(o.I); if (!out.I) out.reason = 'elle akım girilmedi'; }
  else { const fc = faultCurrent(ctx, node, kase); out.I = fc.I; out.reason = fc.reason || null; out.skip = !!fc.skip; }
  const { switches } = pathSwitches(M, T, node);
  const I = out.I;
  // cihazlar
  for (let i = 0; i < switches.length; i++) {
    const s = switches[i];
    const r = ctx.resolver(s.id);
    const model = ctx.modelOf(r.dev);
    const d = { ...s, index: i, dev: r.dev, source: r.source, devNote: r.note || null, devLabel: r.dev ? deviceLabel(r.dev) : '', ok: !!model?.ok, model: model?.ok ? model : null, tmin: null, tmax: null, status: model?.ok ? '—' : 'veri yok', trips: false, first: false };
    if (r.dev && !model?.ok) d.devNote = model?.errors?.[0] || 'açma modeli kurulamadı';
    if (d.model && I) { d.tmin = d.model.tmin(I); d.tmax = d.model.tmax(I); d.status = fin(d.tmax) ? 'açabilir' : fin(d.tmin) ? 'belirsiz' : 'açmaz'; }
    out.devices.push(d);
    if (!d.model) out.missing.push(s.id);
  }
  if (!I) {
    if (!out.skip) out.findings.push(finding('ARIZA.VERI', M, node, kase, `${netLabel(M, node)} (${out.label}): ${out.reason || 'akım yok'}`));
    return out;
  }
  const modeled = out.devices.filter((d) => d.model);
  if (!modeled.length) {
    out.findings.push(finding('ARIZA.VERI', M, node, kase, `${netLabel(M, node)}: besleme yolunda açma modeli olan koruma cihazı yok`));
    return out;
  }
  const nearest = modeled[modeled.length - 1];
  out.nearest = nearest.id;
  const last = out.devices[out.devices.length - 1];
  if (last && !last.model) {
    out.findings.push(finding('ARIZA.VERI', M, node, kase, `${netLabel(M, node)}: arızaya en yakın şalter (${last.label}) için cihaz verisi yok — en yakın modelli cihaz ${nearest.label} esas alındı${last.devNote ? ` (${last.devNote})` : ''}`));
  }
  // ilk açan: en küçük tmax (eşitlikte arızaya en yakın)
  let first = null;
  for (const d of modeled) if (fin(d.tmax) && (!first || d.tmax < first.tmax - EPS || (Math.abs(d.tmax - first.tmax) <= EPS && d.index > first.index))) first = d;
  if (!first) {
    out.selective = null;
    out.findings.push(finding('ARIZA.ACMAYOK', M, node, kase, `${netLabel(M, node)}: ${out.label} = ${fmtA(I)} akımında besleme yolundaki hiçbir koruma cihazı kesin açmıyor (${modeled.map((d) => d.label).join(', ')})`, { I }));
    out.timeline = timeline(out, null);
    return out;
  }
  first.first = true; first.trips = true; first.status = 'açar (ilk)';
  out.first = first.id;
  const tc = first.tmax;
  out.clearTime = tc;
  const dt = ctx.dt || 0;
  // eşzamanlı açabilenler: tmin < tc + Δt (bant örtüşmesi); tablo seçiciyse açmaz
  for (const d of modeled) {
    if (d === first) continue;
    if (!(fin(d.tmin) && d.tmin < tc + dt - EPS)) { d.status = fin(d.tmin) ? 'açmaz (geri döner)' : 'açmaz'; continue; }
    // üst / alt çift: üretici seçicilik tablosu ve 80 ms notu (coord.js)
    const up = d.index < first.index ? d : first, dn = d.index < first.index ? first : d;
    let pair = null;
    try { pair = evaluatePair(up.model, dn.model, { Ikmax: I, dt, table: ctx.table, n: 200 }); } catch { pair = null; }
    d.pair = pair ? { level: pair.level, Is: pair.Is, basis: pair.basis, text: pairText(pair), below80: pair.below80 } : null;
    if (pair?.basis === 'tablo' && pair.table && (pair.table.total || (fin(pair.Is) && pair.Is >= I))) { d.status = 'açmaz (üretici tablosu: seçici)'; continue; }
    d.trips = true;
    d.status = d.index < nearest.index ? 'açabilir (seçicilik kaybı)' : 'açabilir';
    if (pair?.below80) out.notes.push(`${d.label}: çakışma 80 ms altında — eğri karşılaştırması geçerli değil, üretici seçicilik tablosu gerekir`);
  }
  const trips = out.devices.filter((d) => d.trips);
  out.trips = trips.map((d) => d.id);
  const upstreamTrips = trips.filter((d) => d.index < nearest.index);
  out.selective = upstreamTrips.length === 0;
  if (!nearest.trips) out.notes.push(`Arızaya en yakın koruma ${nearest.label} bu akımda ${fin(nearest.tmax) ? `${fmtT(nearest.tmax)} içinde açmadan önce` : 'hiç'} açmıyor — üst kademe temizliyor`);
  // enerjisiz kalanlar: açan şalterler açık → topology
  const E = energize(M, ctx.mode, out.trips, T);
  out.deenergized = { loads: E.loads, buses: E.buses, kW: E.kW };
  if (!out.selective) {
    // yalnız en yakın cihaz açsaydı (seçici durum) enerjisiz kalacaklar → seçicilik kaybının ek etkisi
    const S = energize(M, ctx.mode, [nearest.id], T);
    out.selectiveLoss = { loads: E.loads.filter((k) => !S.loads.includes(k)), kW: Math.max(0, E.kW - S.kW) };
    const names = upstreamTrips.map((d) => `${d.label}${d.pair ? ` [${d.pair.text}]` : ''}`).join('; ');
    const extra = out.selectiveLoss.loads.length
      ? ` — ek ${out.selectiveLoss.loads.length} devre enerjisiz (${nfx(out.selectiveLoss.kW)} kW)`
      : ' — aynı dal üzerinde: ek enerjisiz devre yok';
    const f = finding('ARIZA.SECICILIK', M, node, kase, `${netLabel(M, node)} (${out.label} = ${fmtA(I)}): en yakın koruma ${nearest.label}${nearest.trips ? '' : ' açmıyor'}; üst kademe de açıyor — ${names}${extra}`, { I, trips: out.trips, nearest: nearest.id, extraLoads: out.selectiveLoss.loads });
    if (!out.selectiveLoss.loads.length) f.severity = 'info'; // seri iki cihaz (besleme şalteri + tali ana şalter): kesinti aynı
    out.findings.push(f);
  }
  if (M.nodes.get(node)?.kind && T.islands[T.islandOf.get(node)]?.sources.length > 1) out.notes.push('Adada birden çok kaynak var: yol üzerindeki cihaz akımı arıza akımının tamamı alındı (üst cihazlar için üst sınır)');
  out.timeline = timeline(out, tc);
  return out;
}

/** Zaman çizelgesi olayları (zaman sıralı): fault, band, trip, clear, reset */
function timeline(out, tc) {
  const ev = [{ t: 0, kind: 'fault', text: `Arıza: ${out.label} = ${fmtA(out.I)}` }];
  for (const d of out.devices) {
    if (!d.model) continue;
    if (d.trips) {
      const t = d.first ? d.tmax : d.tmin;
      if (!d.first && fin(d.tmin)) ev.push({ t: d.tmin, kind: 'trip', sw: d.id, nonSelective: d.status.includes('seçicilik'), text: `${d.label} açabilir (bant başı ${fmtT(d.tmin)}${d.first ? '' : ', seçicilik kaybı'})` });
      if (d.first) {
        if (fin(d.tmin) && d.tmin < d.tmax - EPS) ev.push({ t: d.tmin, kind: 'band', sw: d.id, text: `${d.label} açma bandı başlıyor` });
        ev.push({ t, kind: 'trip', sw: d.id, first: true, text: `${d.label} açar (en geç ${fmtT(d.tmax)})` });
      }
    }
  }
  if (tc != null) {
    ev.push({ t: tc, kind: 'clear', text: `Arıza temizlendi (en geç ${fmtT(tc)})` });
    for (const d of out.devices) if (d.model && !d.trips) ev.push({ t: tc, kind: 'reset', sw: d.id, text: `${d.label} açmaz${fin(d.tmin) ? ` (en erken ${fmtT(d.tmin)})` : ''} — kapalı kalır` });
  }
  const ord = { fault: 0, band: 1, trip: 2, clear: 3, reset: 4 };
  return ev.sort((a, b) => a.t - b.t || ord[a.kind] - ord[b.kind]);
}

/** Bulgu (ham; src/rules.js makeFinding biçimine uygun) */
function finding(code, M, node, kase, message, data = undefined) {
  const n = M.nodes.get(node) || {};
  const panel = n.kind === 'load' ? n.pano : n.kind === 'bus' ? n.panel || n.name : null;
  const refs = { uids: n.uid ? [n.uid] : [], panel: panel ?? null, circuit: n.kind === 'load' ? String(n.devre) : null, ents: [] };
  return { code, severity: FAULT_CODES[code].severity, message, key: `${node}|${kase}`, refs, clause: FAULT_CODES[code].clause, fix: FAULT_CODES[code].fix, mode: null, ...(data ? { data } : {}) };
}

// ---------------------------------------------------------------- düğüm ve ağ
/**
 * Düğümde arıza simülasyonu (ayarlardaki tüm durumlar ya da elle akım).
 * @param {object} M ağ modeli · @param {string} node · @param {object} o prepareFaultSim seçenekleri ya da {ctx} + {cases?, I?}
 * @returns {{node, label, kind, mode, cases: object[], findings: object[], worst: object|null}}
 */
export function simulateFault(M, node, o = {}) {
  const ctx = o.ctx || prepareFaultSim(M, o);
  const n = M.nodes.get(node);
  const cases = pos(o.I) ? ['elle'] : (o.cases || ctx.settings.cases);
  const res = cases.map((k) => simulateCase(ctx, node, k, { I: o.I }));
  for (const r of res) for (const f of r.findings) f.mode = ctx.mode.id;
  // en geniş etki: en çok enerjisiz yük (eşitlikte seçici olmayan)
  let worst = null;
  for (const r of res) if (r.first && (!worst || r.deenergized.loads.length > worst.deenergized.loads.length || (r.deenergized.loads.length === worst.deenergized.loads.length && worst.selective && !r.selective))) worst = r;
  return { node, label: n ? netLabel(M, node) : node, kind: n?.kind || null, mode: ctx.mode, cases: res, findings: res.flatMap((r) => r.findings), worst };
}

/** Düğüm seçimi: ağ modelinin enerjili yükleri (devre uçları) ve isteğe bağlı baralar */
export function faultNodes(M, T, { buses = true } = {}) {
  const out = [];
  for (const nd of M.nodes.values()) if ((nd.kind === 'load' || (buses && nd.kind === 'bus')) && T.energized.has(nd.id)) out.push(nd.id);
  return out;
}

/**
 * Ağ çapında tarama: her enerjili devre ucu (ve bara) için simulateFault. Bulgular kod + düğüm + durum ile tekilleşir.
 * @returns {{mode, rows: [{node, label, kind, cases}], findings: object[], counts: {nodes, nonSelective, noTrip, noData}}}
 */
export function scanFaults(M, o = {}) {
  const ctx = o.ctx || prepareFaultSim(M, o);
  const nodes = o.nodes || faultNodes(M, ctx.T, { buses: o.buses ?? ctx.settings.scanBuses });
  const rows = [], findings = [], seen = new Set();
  for (const k of nodes) {
    const r = simulateFault(M, k, { ctx, cases: o.cases });
    rows.push({ node: k, label: r.label, kind: r.kind, cases: r.cases });
    for (const f of r.findings) { const id = f.code + '|' + f.key; if (seen.has(id)) continue; seen.add(id); findings.push(f); }
  }
  const counts = {
    nodes: rows.length,
    nonSelective: rows.filter((r) => r.cases.some((c) => c.selective === false)).length,
    noTrip: findings.filter((f) => f.code === 'ARIZA.ACMAYOK').length,
    noData: findings.filter((f) => f.code === 'ARIZA.VERI').length,
  };
  return { mode: ctx.mode, rows, findings, counts };
}

// ---------------------------------------------------------------- rapor
const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
/** Simülasyon raporu (';' ayraçlı, UTF-8 BOM) */
export function faultCsv(M, R) {
  const rows = [['Arıza simülasyonu ve seçicilik'], ['Arıza noktası', R.label], ['İşletme modu', R.mode?.name || ''], []];
  for (const c of R.cases) {
    rows.push([c.label, c.I ? `${nfx(c.I / 1000)} kA` : c.reason || '—'], ['Seçici', c.selective == null ? '—' : c.selective ? 'evet' : 'HAYIR'], ['Temizleme süresi (s)', c.clearTime == null ? '' : nfx(c.clearTime, 4)]);
    rows.push(['Şalter', 'Rol', 'Cihaz', 'Cihaz kaynağı', 'tmin (s)', 'tmax (s)', 'Durum']);
    for (const d of c.devices) rows.push([d.label, d.role, d.devLabel || d.devNote || '', d.source, fin(d.tmin) ? nfx(d.tmin, 4) : d.tmin == null ? '' : 'açmaz', fin(d.tmax) ? nfx(d.tmax, 4) : d.tmax == null ? '' : 'açmaz', d.status]);
    rows.push(['Zaman (s)', 'Olay']);
    for (const e of c.timeline) rows.push([nfx(e.t, 4), e.text]);
    rows.push(['Enerjisiz kalan devreler', c.deenergized.loads.map((k) => netLabel(M, k)).join('; ')], ['Enerjisiz bağlı güç (kW)', nfx(c.deenergized.kW)]);
    for (const nt of c.notes) rows.push(['Not', nt]);
    rows.push([]);
  }
  if (R.findings.length) { rows.push(['BULGULAR'], ['Kod', 'Açıklama']); for (const f of R.findings) rows.push([f.code, f.message]); }
  return '﻿' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n');
}

/** Tarama raporu (';' ayraçlı, UTF-8 BOM) */
export function scanCsv(M, S) {
  const rows = [['Ağ çapında arıza / seçicilik taraması'], ['İşletme modu', S.mode?.name || ''], ['Düğüm', S.counts.nodes], ['Seçici olmayan düğüm', S.counts.nonSelective], []];
  rows.push(['Düğüm', 'Durum', 'Akım (kA)', 'İlk açan', 'Açanlar', 'Temizleme (s)', 'Seçici', 'Enerjisiz devre']);
  for (const r of S.rows) for (const c of r.cases) {
    const lab = (id) => M.switches.get(id)?.label || id;
    rows.push([r.label, c.label, c.I ? nfx(c.I / 1000) : c.reason || '', c.first ? lab(c.first) : '', c.trips.map(lab).join('; '), c.clearTime == null ? '' : nfx(c.clearTime, 4), c.selective == null ? '' : c.selective ? 'evet' : 'HAYIR', c.deenergized.loads.length]);
  }
  rows.push([], ['BULGULAR'], ['Kod', 'Açıklama']);
  for (const f of S.findings) rows.push([f.code, f.message]);
  return '﻿' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n');
}

/** Ön ayar notu (belge / arayüz) */
export const PRESET_NOTE = `Cihaz modelleri: MCB ani açma ${P.mcb.tInstMin}…${P.mcb.tInstMax} s, kompakt şalter ani açma ${P.tm.tInstMin}…${P.tm.tInstMax} s (data/tcc/tolerance-presets.json — düzenlenebilir proje kabulü)`;
