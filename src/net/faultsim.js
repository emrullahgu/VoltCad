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
//      ile aynı olduğundan liste ETKI (src/netgraph.js impact / simulateOpen) ile aynıdır. Tek kaynaklı gözsüz (radyal) adada
//      topoloji yeniden kurulmaz: enerjisiz kalanlar mod ağacında açılan dalın alt ağacıdır (aynı sonuç, ağ taramasında O(N)).
//      Açmalardan sonra arıza noktası başka bir yoldan (paralel kaynak, kapalı kuplaj, gözlü işletme) hâlâ enerjiliyse o yolun
//      cihazları da değerlendirilir; açan yoksa arıza temizlenmez (ARIZA.ACMAYOK), açan varsa seçicilik 'belirsiz' (null) olur.
//      Besleme yolunda boyu / kesiti (bara kanalında X′ değeri) girilmemiş dal varsa kısa devre sonucu yalnız üst sınırdır
//      (cableMissing): daha küçük akımda açma süreleri uzar, sıra değişebilir → seçicilik ve temizleme null (kontrol edilemedi);
//      "hiçbir koruma açmıyor" ise üst sınırda bile geçerliyse kesindir.
//   7. Zaman çizelgesi: arıza (t = 0), açma bandı başlangıçları, açmalar, temizleme, açmayan cihazların geri dönmesi.
//
// Kabuller (belgede ayrıntılı): radyal akım kabulü — yol üzerindeki her cihazdan arıza akımının tamamı geçer (paralel kaynak
// ve motor katkısında üst cihazlar için üst sınır, seçicilik açısından güvenli taraf); cihaz modelleri ve toleranslar
// src/tcc ön ayarlarıdır; 80 ms altındaki çakışmada eğri karşılaştırması geçerli değildir (üretici tablosu gerekir).
import { topology, feedPath, NORMAL_MODE } from './opmodes.js';
import { solveMode, normalizeSc } from './shortcircuit.js';
import { netLabel } from './model.js';
import { panelTopology } from '../netgraph.js';
import { findRow } from '../loadwords.js';
import { computeProject, mainDeviceSel, mainOwnDevice } from '../panel.js';
import { rowOwnDevice } from '../selectivity.js';
import { CMIN } from '../ampacity.js';
import { tripModel, normalizeTccDevice, tccFromLegacy, deviceLabel } from '../tcc/devices.js';
import { evaluatePair, pairText } from '../tcc/coord.js';
import { selDeviceOf } from './dimension.js';
import P from '../../data/tcc/tolerance-presets.json' with { type: 'json' };
import { tOut, numLocale, localeNum, getOutLang, N_ } from '../i18n.js';
import * as i18n from '../i18n.js';
import { csvRow, csvCellQ } from '../csvout.js';

// Simülasyon iletileri (zaman çizelgesi, notlar, bulgular) hem diyalogda hem CSV'de görünür: varsayılan arayüz dili;
// CSV için simülasyon inOutLang(() => simulateFault(…)) ile belgenin çıktı dilinde üretilir.
let T_ = i18n.t;
const t = (msg, params) => T_(msg, params);
const nloc = () => numLocale(T_ === tOut ? getOutLang() : undefined);
export function inOutLang(fn) {
  const prev = T_;
  T_ = tOut;
  try { return fn(); } finally { T_ = prev; }
}

export const FAULTSIM_VERSION = 1;
export const FAULTSIM_KEY = 'faultsim';
/** Arıza durumları: tür ve kısa devre çözümündeki karşılığı */
export const FAULT_CASES = {
  Ik3max: { label: t('Ik3 maks (3 faz, cmax)'), q: 'Ik3', kase: 'max' },
  Ik3min: { label: t('Ik3 min (3 faz, cmin)'), q: 'Ik3', kase: 'min' },
  Ik1max: { label: t('Ik1 maks (faz-toprak, cmax)'), q: 'Ik1', kase: 'max' },
  Ik1min: { label: t('Ik1 min (faz-toprak, cmin)'), q: 'Ik1', kase: 'min' },
};
const CASE_LABEL = { Ik3max: N_('Ik3 maks (3 faz, cmax)'), Ik3min: N_('Ik3 min (3 faz, cmin)'), Ik1max: N_('Ik1 maks (faz-toprak, cmax)'), Ik1min: N_('Ik1 min (faz-toprak, cmin)') };
export const FAULT_CASE_KEYS = Object.keys(FAULT_CASES);
export const DEFAULT_CASES = ['Ik3max', 'Ik1min'];
/** Bulgu kodları (src/rules/faultsim.js aynı kodları kullanır) */
export const FAULT_CODES = {
  'ARIZA.SECICILIK': { severity: 'warning', title: t('Arızada üst kademe koruma da açıyor (seçicilik kaybı)'), clause: t('IEC 60364-5-53:2019 536.4 (seçicilik; eski baskıda 535.1 — baskıya göre doğrulanmalı)'), fix: t('Üst cihazın gecikme / ani açma ayarını yükseltin ya da alt cihazı küçültün (TCC penceresi ayar önerileri); üretici seçicilik tablosunu girin') },
  'ARIZA.ACMAYOK': { severity: 'error', title: t('Arızayı hiçbir koruma cihazı açmıyor'), clause: 'IEC 60364-4-41 411.3.2 / IEC 60364-4-43 434', fix: t('Koruma cihazının anma / ayar değerini düşürün ya da kablo kesitini büyütün (Ik min); BOYUTLANDIR ile denetleyin') },
  'ARIZA.VERI': { severity: 'unchecked', title: t('Arıza simülasyonu yapılamadı (eksik veri)'), clause: t('IEC 60909-0:2016; TCC cihaz verisi'), fix: t('Kaynak / kablo verisini (KISADEVRE) ve cihaz anma değerlerini tamamlayın ya da ARIZASIM penceresinde cihaz atayın') },
};
export const FAULT_CLAUSE = {
  sc: 'IEC 60909-0:2016 (7.2 Ik3, 7.5 Ik1)', sel: t('IEC 60364-5-53:2019 536.4 (eski baskıda 535.1)'), mcb: 'IEC 60898-1 8.6.1', tm: t('IEC 60947-2 7.2.1.2 / Tablo 6'),
};
/** Ayar varsayılanları (değiştirilebilir proje ayarı; standart değeri değildir) */
export const FAULTSIM_DEFAULTS = Object.freeze({ cases: DEFAULT_CASES, dt: 0, rule: true, scanBuses: true });

const num = (v) => (v === '' || v == null || !isFinite(+v) ? null : +v);
const pos = (v) => (num(v) > 0 ? +v : null);
const fin = (v) => typeof v === 'number' && isFinite(v);
const EPS = 1e-9;
const nfx = (v, d = 3) => (v == null || v === '' || !isFinite(+v) ? '' : localeNum(+v, nloc(), d));
/** CSV'ye yazılan sayı: çıktı dili */
const nfxOut = (v, d = 3) => (v == null || v === '' || !isFinite(+v) ? '' : localeNum(+v, numLocale(getOutLang()), d, false));
// Çevirmen seçimi: aşağıdaki işlevler `const i18n = out ? I18N_OUT : I18N_UI` ile yerel `i18n` tanımlar; çıkarıcı `i18n.t('…')`
// çağrılarını anahtar olarak toplar, çalışma anında arayüz (t) ya da çıktı dili (tOut) seçilir.
const I18N_UI = i18n;
const I18N_OUT = { ...i18n, t: i18n.tOut, tn: i18n.tnOut, tc: i18n.tcOut };
/** Cihaz durumu metni (kod → metin). out: CSV/rapor (çıktı dili) */
export function devStatusText(code, p = {}, out = false) {
  const i18n = out ? I18N_OUT : I18N_UI;
  switch (code) {
    case 'first': return i18n.t('açar (ilk)');
    case 'noTripReturn': return i18n.t('açmaz (geri döner)');
    case 'noTrip': return i18n.t('açmaz');
    case 'tableSel': return i18n.t('açmaz (üretici tablosu: seçici)');
    case 'mayLoss': return i18n.t('açabilir (seçicilik kaybı)');
    case 'may': return i18n.t('açabilir');
    case 'feed': return i18n.t('açar ({feeds}. besleme yolu)', { feeds: p.feeds });
    case 'mayUncertain': return i18n.t('açabilir (belirsiz)');
    case 'uncertain': return i18n.t('belirsiz');
    case 'noData': return i18n.t('veri yok');
    default: return '—';
  }
}
const setSt = (d, code, p) => { d.st = code; d.stP = p; d.status = devStatusText(code, p); };
export const fmtA = (I) => (I == null || I === '' || !isFinite(I) ? '—' : I >= 1000 ? `${(+(I / 1000).toFixed(2)).toLocaleString(nloc())} kA` : `${Math.round(I).toLocaleString(nloc())} A`);
export const fmtT = (s) => (s == null ? '—' : !isFinite(s) ? t('açmaz') : s < 1 ? `${Math.round(s * 1000).toLocaleString(nloc())} ms` : `${(+s.toPrecision(3)).toLocaleString(nloc())} s`);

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
  const own = (row, In) => (row.tcc ? t('satır TCC kaydı') : rowOwnDevice(row, catalog, In) ? t('katalog') : t('standart model'));
  const cache = new Map();
  const resolve = (id) => {
    const ov = overrides?.[id];
    if (ov) {
      if (ov.tccId) {
        const d = (Array.isArray(tcc) ? tcc : []).find((x) => x?.id === ov.tccId);
        if (d) return { dev: normalizeTccDevice(JSON.parse(JSON.stringify(d))), source: t('TCC çalışması') };
        return { dev: null, source: t('yok'), note: t('Atanan TCC cihazı ({tccId}) çalışmada yok', { tccId: ov.tccId }) };
      }
      return { dev: normalizeTccDevice(JSON.parse(JSON.stringify(ov))), source: t('kullanıcı ataması') };
    }
    let m = /^M:(.+)$/.exec(id);
    if (m) {
      const pn = byName.get(m[1]);
      const In = pos(res?.get(m[1])?.main) ?? pos(pn?.mainIn);
      if (!pn || !In) return { dev: null, source: t('yok'), note: t('ana şalter anma akımı yok') };
      const d = mainOwnDevice(pn, In, catalog);
      if (d) return { dev: d, source: t('katalog') };
      return { dev: tccFromLegacy(mainDeviceSel(pn, In)), source: t('standart model') };
    }
    m = /^B:(.+?)\/→(.+)$/.exec(id);
    if (m) {
      const child = byName.get(m[2]);
      const v = res?.get(m[1])?.rows?.find((r) => r.virtual && r.no === '→' + m[2]);
      const f = child?.feeder || {};
      const row = v ? { ...v, devKind: f.devKind, Ii: f.Ii, catalogId: f.catalogId, tcc: f.tcc } : null;
      const In = pos(row?.InUsed) ?? pos(row?.In);
      if (!row || !In) return { dev: null, source: t('yok'), note: t('besleme şalteri anma akımı yok') };
      const d = selDeviceOf(row, { catalog, In });
      return d ? { dev: d, source: own(row, In) } : { dev: null, source: t('yok') };
    }
    m = /^B:(.+)\/([^/]+)$/.exec(id);
    if (m && byName.has(m[1])) {
      const row = findRow(res?.get(m[1])?.rows, m[2]);
      const In = pos(row?.InUsed) ?? pos(row?.In);
      if (!row || !In) return { dev: null, source: t('yok'), note: t('devre şalteri anma akımı yok') };
      const d = selDeviceOf(row, { catalog, In });
      return d ? { dev: d, source: own(row, In) } : { dev: null, source: t('yok') };
    }
    return { dev: null, source: t('yok'), note: t('cihaz atanmamış (kaynak giriş / kuplaj şalteri)') };
  };
  const get = (id) => {
    if (!cache.has(id)) { let r; try { r = resolve(id); } catch (err) { r = { dev: null, source: t('yok'), note: String(err?.message || err) }; } cache.set(id, r); }
    return cache.get(id);
  };
  return Object.assign(get, { panels: res }); // panels: pano sonuçları (girilen Ze: faultCurrent)
}

// ---------------------------------------------------------------- hazırlık
/** Modun kopyası, verilen şalterler açık */
export function withOpen(mode, ids) {
  const m = mode || NORMAL_MODE;
  const sw = { ...(m.sw || {}) };
  for (const id of ids) sw[id] = 'open';
  return { ...m, id: `${m.id}+ariza`, name: t('{name} (arıza sonrası)', { name: m.name }), sw, implicit: false };
}

// Radyal hızlı yol önbellekleri (topoloji / model başına bir kez; topology() her çağrıda yeni T döndürür)
const TREE = new WeakMap(); // T → {kids: Map, order: Map}
const SWBR = new WeakMap(); // M → şalter → dal kimlikleri
function treeOf(T) {
  let t = TREE.get(T);
  if (!t) {
    const kids = new Map(), order = new Map();
    for (const [k, p] of T.parent) { if (!kids.has(p.from)) kids.set(p.from, []); kids.get(p.from).push(k); }
    let i = 0;
    for (const k of T.energized) order.set(k, i++);
    t = { kids, order };
    TREE.set(T, t);
  }
  return t;
}
function branchesOfSwitch(M, id) {
  let m = SWBR.get(M);
  if (!m) {
    m = new Map();
    for (const [bid, b] of M.branches) for (const s of b.switches || []) { if (!m.has(s)) m.set(s, []); m.get(s).push(bid); }
    SWBR.set(M, m);
  }
  return m.get(id) || [];
}
/**
 * Radyal hızlı yol: açılan şalterlerin dalları yalnız tek kaynaklı, gözsüz (ağaç) adalarda ise enerjisiz kalanlar mod ağacında
 * o dalın alt ağacıdır (topology() yeniden kurulmaz). Koşul sağlanmazsa null (tam enerjilendirme).
 */
function radialOff(M, T, openIds) {
  const { kids } = treeOf(T);
  const off = new Set();
  for (const id of openIds) {
    for (const bid of branchesOfSwitch(M, id)) {
      if (!T.closed.has(bid)) continue; // modda zaten açık dal: etkisiz
      const b = M.branches.get(bid);
      const child = T.parent.get(b.b)?.branch === bid ? b.b : T.parent.get(b.a)?.branch === bid ? b.a : null;
      const isl = T.islands[T.islandOf.get(b.a)];
      if (!isl || isl.mesh || isl.sources.length > 1) return null;
      if (child == null) { if (isl.energized) return null; continue; } // enerjili ağaçta kapalı dal ağaçta olmalı
      const st = [child];
      while (st.length) { const k = st.pop(); if (off.has(k)) continue; off.add(k); for (const c of kids.get(k) || []) st.push(c); }
    }
  }
  return off;
}

/**
 * Enerjilendirme: açılan şalterlerden sonra enerjisiz kalanlar (modun temel durumuna göre).
 * Radyal (tek kaynaklı, gözsüz) adalarda mod ağacının alt ağacı kullanılır; paralel / gözlü adalarda topology() yeniden kurulur
 * (sonuç bağlam önbelleğinde açık şalter kümesine göre saklanabilir: o.cache).
 * @returns {{loads: string[], buses: string[], kW: number, T: object|null, fed: (k: string) => boolean}}
 *   T: tam enerjilendirmede yeni topoloji (radyal hızlı yolda null) · fed: düğüm açmalardan sonra hâlâ enerjili mi
 */
export function energize(M, mode, openIds, T0 = null, o = {}) {
  const base = T0 || topology(M, mode);
  if (!openIds?.length) return { loads: [], buses: [], kW: 0, T: base, fed: (k) => base.energized.has(k) };
  const key = [...new Set(openIds)].sort().join('\u0001');
  const cache = o.cache instanceof Map ? o.cache : null;
  if (cache?.has(key)) return cache.get(key);
  let res;
  const off = radialOff(M, base, openIds);
  if (off) {
    const { order } = treeOf(base);
    const ks = [...off].filter((k) => base.energized.has(k)).sort((a, b) => order.get(a) - order.get(b));
    const loads = [], buses = [];
    for (const k of ks) { const n = M.nodes.get(k); if (n?.kind === 'load') loads.push(k); else if (n?.kind === 'bus') buses.push(k); }
    const kW = loads.reduce((s, k) => s + (M.nodes.get(k).P || 0), 0);
    res = { loads, buses, kW, T: null, fed: (k) => base.energized.has(k) && !off.has(k) };
  } else {
    const T = topology(M, withOpen(mode, openIds));
    const loads = [], buses = [];
    for (const k of base.energized) {
      if (T.energized.has(k)) continue;
      const n = M.nodes.get(k);
      if (n?.kind === 'load') loads.push(k); else if (n?.kind === 'bus') buses.push(k);
    }
    const kW = loads.reduce((s, k) => s + (M.nodes.get(k).P || 0), 0);
    res = { loads, buses, kW, T, fed: (k) => T.energized.has(k) };
  }
  if (cache) cache.set(key, res);
  return res;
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
  const panels = new Map((o.project?.list || []).map((p) => [p?.name, p]));
  return { M, mode, T, sol, scError, settings, resolver, panelOf: (name) => panels.get(name) || null, modelOf, table: Array.isArray(o.table) ? o.table : [], dt: o.dt != null ? +o.dt || 0 : settings.dt, energizeCache: new Map() };
}

/**
 * Ik1 min için panoya girilen Ze (BOYUTLANDIR kuralı: ağ döngüsü ile girilen değerin büyüğü geçerlidir). Girilen değer (ya da girilen
 * üst pano değerinden türeyen tali pano Ze'si) büyükse arıza akımı aradaki farkla küçülür; küçükse ağ değeri kalır, uyuşmazlık not edilir.
 * @returns {{I, r, note}|null} null: girilen değer yok, ağ sonucu olduğu gibi kullanılır
 */
function panelZe(ctx, n, r) {
  const name = n.kind === 'load' ? n.pano : n.panel, res = name ? ctx.resolver?.panels?.get(name) : null, pn = res && ctx.panelOf(name);
  if (!pn || !pos(res.Ze)) return null;
  const typedUp = (p, d = 0) => { const q = ctx.panelOf(p); return !!q && (ctx.resolver.panels.get(p)?.zeFrom === 'elle' || (d < 50 && !!q.parent && typedUp(q.parent, d + 1))); };
  if (!typedUp(name)) return null;
  const bus = ctx.sol.min.buses.get(`P:${name}`), V = CMIN * (pos(pn.U1) || 230), Ibus = pos(bus?.Ik1);
  if (bus?.sys === 'IT') return null; // Ze ikinci arıza döngüsüdür, tek arızanın akımı ondan bulunmaz
  const Znet = Ibus ? V / Ibus : bus?.infinite ? 0 : null, In = pos(r.Ik1);
  if (Znet == null || !(In || (r.infinite && n.kind === 'bus'))) return null;
  const nf = (v) => v.toLocaleString(nloc(), { maximumFractionDigits: 4 }), Zb = Math.max(Znet, res.Ze);
  const note = Znet && res.zeFrom === 'elle' && Math.abs(Znet - res.Ze) > 0.05 * Zb && (!(bus.noSource || bus.mvOnly) || Znet > res.Ze)
    ? t('{pano}: kısa devre hesabından Zb = {a} Ω, panoya girilen Ze = {b} Ω uyuşmuyor — otomatik kesmede büyük olan {c} Ω kullanıldı', { pano: name, a: nf(Znet), b: nf(res.Ze), c: nf(Zb) }) : null;
  if (res.Ze <= Znet) return note ? { I: In, r, note } : null;
  // girilen Ze kaynağı da içerir: kaynak verisi eksik olsa da akım yalnız üst sınır değildir
  return { I: V / ((In ? V / In : 0) + res.Ze - Znet), r: { ...r, noSource: false, mvOnly: false }, note };
}

/** Düğümdeki arıza akımı (kısa devre çözümünden; Ik1 min'de panoya girilen Ze de hesaba katılır) */
export function faultCurrent(ctx, node, kase) {
  const C = FAULT_CASES[kase];
  const n = ctx.M.nodes.get(node);
  if (!C || !n || !ctx.sol) return { I: null, reason: ctx.scError ? t('kısa devre hesabı: {scError}', { scError: ctx.scError }) : t('kısa devre sonucu yok') };
  const where = n.kind === 'load' ? 'loads' : n.kind === 'bus' ? 'buses' : null;
  if (!where) return { I: null, reason: t('kaynak düğümünde arıza simüle edilmez') };
  const r = ctx.sol[C.kase][where].get(node);
  if (!r) return { I: null, reason: t('düğüm bu modda enerjisiz ya da kısa devre sonucu yok') };
  const I = pos(r[C.q]);
  const z = kase === 'Ik1min' ? panelZe(ctx, n, r) : null;
  if (z) return { I: z.I, r: z.r, note: z.note };
  if (r.infinite) return { I: null, reason: t('sonsuz kaynak (S"kQ girilmemiş) — akım sonsuz kabul edildi') };
  if (!I) {
    if (C.q === 'Ik3' && n.kind === 'load' && n.phases !== 3) return { I: null, reason: t('tek fazlı devre: üç faz arızası yok'), skip: true };
    return { I: null, reason: C.q === 'Ik1' ? r.ik1Reason || t('faz-toprak akımı hesaplanamadı') : t('akım hesaplanamadı') };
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
    node, kase, label: kase === 'elle' ? t('Elle girilen akım') : CASE_LABEL[kase] ? t(CASE_LABEL[kase]) : kase, I: null, reason: null, skip: false,
    devices: [], first: null, trips: [], clearTime: null, cleared: null, feeds: 0, selective: null, nearest: null, timeline: [], deenergized: { loads: [], buses: [], kW: 0 },
    findings: [], notes: [], missing: [], cableMissing: [],
  };
  if (!n) { out.reason = t('düğüm modelde yok'); return out; }
  if (!T.energized.has(node)) { out.reason = t('düğüm bu işletme modunda enerjisiz'); return out; }
  if (kase === 'elle') { out.I = pos(o.I); if (!out.I) out.reason = t('elle akım girilmedi'); }
  else { const fc = faultCurrent(ctx, node, kase); out.I = fc.I; out.reason = fc.reason || null; out.skip = !!fc.skip; if (fc.note) out.notes.push(fc.note); out.cableMissing = [...(fc.r?.noSource || fc.r?.mvOnly ? [t('kaynak verisi yok')] : []), ...(fc.r?.missing || [])]; }
  const { switches } = pathSwitches(M, T, node);
  const I = out.I;
  // cihazlar
  for (let i = 0; i < switches.length; i++) {
    const d = deviceRow(ctx, switches[i], i, I, 1);
    out.devices.push(d);
    if (!d.model) out.missing.push(d.id);
  }
  if (!I) {
    if (!out.skip) out.findings.push(finding('ARIZA.VERI', M, node, kase, `${netLabel(M, node)} (${out.label}): ${out.reason || t('akım yok')}`));
    return out;
  }
  const modeled = out.devices.filter((d) => d.model);
  if (!modeled.length) {
    out.findings.push(finding('ARIZA.VERI', M, node, kase, `${t('{v1}: besleme yolunda açma modeli olan koruma cihazı yok', { v1: netLabel(M, node) })}${out.devices.length ? ` (${out.devices.map((d) => d.label).join(', ')})` : ''}`));
    return out;
  }
  const bound = out.cableMissing.length > 0; // akım yalnız üst sınır
  if (bound) out.findings.push(finding('ARIZA.VERI', M, node, kase, t('{v1} ({label}): besleme yolunda eksik veri ({list}) — {v2} yalnız üst sınır; açma süresi, seçicilik ve arızanın temizlenmesi kontrol edilemedi', { v1: netLabel(M, node), label: out.label, list: out.cableMissing.join(', '), v2: fmtA(I) }), { missing: out.cableMissing }));
  // verisi eksik olduğu için akıma katılamayan kaynak (paralel trafo): gerçek akım daha büyüktür, bulunan akımla "seçici" denmez
  const lost = kase === 'elle' ? [] : (ctx.sol?.issues || []).filter((i) => i.code === 'sourceData' && T.islandOf.get(i.ids?.[0]) === T.islandOf.get(node)).map((i) => M.nodes.get(i.ids[0])?.name || i.ids[0]);
  if (lost.length) out.findings.push(finding('ARIZA.VERI', M, node, kase, `${netLabel(M, node)} (${out.label}): ${t('Akımı hesaplanamayan ek kaynak: {list}. En büyük kısa devre akımı yalnız alt sınırdır', { list: [...new Set(lost)].join(', ') })}`));
  const nearest = modeled[modeled.length - 1];
  out.nearest = nearest.id;
  const last = out.devices[out.devices.length - 1];
  if (last && !last.model) {
    out.findings.push(finding('ARIZA.VERI', M, node, kase, t('{v1}: arızaya en yakın şalter ({label}) için cihaz verisi yok — en yakın modelli cihaz {label2} esas alındı{v2}', { v1: netLabel(M, node), label: last.label, label2: nearest.label, v2: last.devNote ? ` (${last.devNote})` : '' })));
  }
  let unclearedOn = null; // çok yönlü beslemede arızayı kesin açan koruması olmayan yolun cihazları
  // verisi olmayan her seri cihaz adıyla bildirilir (yalnız arızaya en yakın şalter eksikse yukarıdaki bulgu yeter): onun da açıp açmayacağı bilinmez
  const noData = () => {
    const L = out.devices.filter((d) => !d.model && !unclearedOn?.includes(d)); // unclearedOn: "arıza temizlenmiyor" bulgusunda adıyla yazılır
    if (!L.some((d) => d !== last) && !bound && !lost.length) return;
    if (L.length) out.findings.push(noDataFinding(M, node, kase, L));
  };
  // ilk açan: en küçük tmax (eşitlikte arızaya en yakın)
  let first = null;
  for (const d of modeled) if (fin(d.tmax) && (!first || d.tmax < first.tmax - EPS || (Math.abs(d.tmax - first.tmax) <= EPS && d.index > first.index))) first = d;
  if (!first) {
    out.selective = null;
    noData();
    out.findings.push(finding('ARIZA.ACMAYOK', M, node, kase, t('{v1}: {label} = {v2} akımında besleme yolundaki hiçbir koruma cihazı kesin açmıyor ({v3})', { v1: netLabel(M, node), label: out.label, v2: fmtA(I), v3: modeled.map((d) => d.label).join(', ') }), { I }));
    out.timeline = timeline(out, null);
    return out;
  }
  first.first = true; first.trips = true; setSt(first, 'first');
  out.first = first.id;
  const tc = first.tmax;
  out.clearTime = tc;
  const dt = ctx.dt || 0;
  // eşzamanlı açabilenler: tmin < tc + Δt (bant örtüşmesi); tablo seçiciyse açmaz
  for (const d of modeled) {
    if (d === first) continue;
    if (!(fin(d.tmin) && d.tmin < tc + dt - EPS)) { setSt(d, fin(d.tmin) ? 'noTripReturn' : 'noTrip'); continue; }
    // üst / alt çift: üretici seçicilik tablosu ve 80 ms notu (coord.js)
    const up = d.index < first.index ? d : first, dn = d.index < first.index ? first : d;
    let pair = null;
    try { pair = evaluatePair(up.model, dn.model, { Ikmax: I, dt, table: ctx.table, n: 200 }); } catch { pair = null; }
    d.pair = pair ? { level: pair.level, Is: pair.Is, basis: pair.basis, text: pairText(pair, { out: T_ === tOut }), below80: pair.below80 } : null;
    if (pair?.basis === 'tablo' && pair.table && (pair.table.total || (fin(pair.Is) && pair.Is >= I))) { setSt(d, 'tableSel'); continue; }
    d.trips = true;
    setSt(d, d.index < nearest.index ? 'mayLoss' : 'may');
    if (pair?.below80) out.notes.push(t('{label}: çakışma 80 ms altında — eğri karşılaştırması geçerli değil, üretici seçicilik tablosu gerekir', { label: d.label }));
  }
  const trips = out.devices.filter((d) => d.trips);
  out.trips = trips.map((d) => d.id);
  const upstreamTrips = trips.filter((d) => d.index < nearest.index);
  out.selective = upstreamTrips.length === 0;
  if (!nearest.trips) out.notes.push(t('Arızaya en yakın koruma {label} bu akımda {v1} açmıyor — üst kademe temizliyor', { label: nearest.label, v1: fin(nearest.tmax) ? t('{v1} içinde açmadan önce', { v1: fmtT(nearest.tmax) }) : t('hiç') }));
  // enerjisiz kalanlar: açan şalterler açık → enerjilendirme (radyal adada alt ağaç; paralel / gözlü adada topology)
  const ec = ctx.energizeCache;
  let E = energize(M, ctx.mode, out.trips, T, { cache: ec });
  out.feeds = 1;
  // Çok yönlü besleme (paralel kaynak, kapalı kuplaj, gözlü işletme): ilk yolun cihazları açtıktan sonra arıza noktası başka bir
  // yoldan hâlâ enerjiliyse o yolun cihazları da değerlendirilir (aynı radyal akım kabulüyle: yoldan arıza akımının tamamı geçer).
  // Yeni yolda açan cihaz yoksa arıza temizlenmez (ARIZA.ACMAYOK).
  while (E.fed(node) && out.feeds < 32) {
    out.feeds++;
    const T2 = E.T || topology(M, withOpen(ctx.mode, out.trips));
    const known = new Set(out.devices.map((d) => d.id));
    const cand = pathSwitches(M, T2, node).switches.filter((s) => !known.has(s.id)).map((s) => {
      const d = deviceRow(ctx, s, out.devices.length, I, out.feeds);
      out.devices.push(d);
      if (!d.model) out.missing.push(d.id);
      return d;
    });
    let f2 = null;
    for (const d of cand) if (d.model && fin(d.tmax) && (!f2 || d.tmax < f2.tmax - EPS || (Math.abs(d.tmax - f2.tmax) <= EPS && d.index > f2.index))) f2 = d;
    if (!f2) { unclearedOn = cand; break; }
    f2.trips = true; f2.feedTrip = true; setSt(f2, 'feed', { feeds: out.feeds });
    for (const d of cand) if (d !== f2 && d.model) setSt(d, fin(d.tmin) && d.tmin < f2.tmax + dt - EPS ? 'mayUncertain' : 'noTrip');
    out.trips.push(f2.id);
    if (f2.tmax > out.clearTime) out.clearTime = f2.tmax;
    E = energize(M, ctx.mode, out.trips, T, { cache: ec });
  }
  out.cleared = !E.fed(node);
  out.deenergized = { loads: E.loads, buses: E.buses, kW: E.kW };
  noData();
  if (bound || ((lost.length || out.missing.length) && out.selective)) out.selective = null;
  if (out.selective === false) {
    // yalnız en yakın cihaz açsaydı (seçici durum) enerjisiz kalacaklar → seçicilik kaybının ek etkisi
    const S = energize(M, ctx.mode, [nearest.id, ...out.devices.filter((d) => d.feedTrip).map((d) => d.id)], T, { cache: ec });
    out.selectiveLoss = { loads: E.loads.filter((k) => !S.loads.includes(k)), kW: Math.max(0, E.kW - S.kW) };
    const names = upstreamTrips.map((d) => `${d.label}${d.pair ? ` [${d.pair.text}]` : ''}`).join('; ');
    const extra = out.selectiveLoss.loads.length
      ? t(' — ek {length} devre enerjisiz ({v1} kW)', { length: out.selectiveLoss.loads.length, v1: nfx(out.selectiveLoss.kW) })
      : t(' — aynı dal üzerinde: ek enerjisiz devre yok');
    const f = finding('ARIZA.SECICILIK', M, node, kase, t('{v1} ({label} = {v2}): en yakın koruma {label2}{v3}; üst kademe de açıyor — {names}{extra}', { v1: netLabel(M, node), label: out.label, v2: fmtA(I), label2: nearest.label, v3: nearest.trips ? '' : t(' açmıyor'), names, extra }), { I, trips: out.trips, nearest: nearest.id, extraLoads: out.selectiveLoss.loads });
    if (!out.selectiveLoss.loads.length) f.severity = 'info'; // seri iki cihaz (besleme şalteri + tali ana şalter): kesinti aynı
    out.findings.push(f);
  }
  if (!out.cleared) {
    // arıza temizlenmedi: seçicilik değerlendirilemez
    out.selective = null;
    out.clearTime = null;
    const rest = (unclearedOn || []).map((d) => d.label);
    out.findings.push(finding('ARIZA.ACMAYOK', M, node, kase, t('{v1}: {label} = {v2} — {label2} açtıktan sonra arıza noktası {feeds}. besleme yolundan hâlâ besleniyor; bu yolda arızayı kesin açan koruma yok ({v3}) — arıza temizlenmiyor', { v1: netLabel(M, node), label: out.label, v2: fmtA(I), label2: first.label, feeds: out.feeds, v3: rest.length ? rest.join(', ') : t('yol üzerinde şalter yok') }), { I, trips: out.trips, feeds: out.feeds }));
  } else if (bound) {
    out.cleared = null;
    out.notes.push(t('Kısa devre akımı yalnız üst sınırdır ({list}): gerçek akım daha küçük, açma süreleri burada görünenden uzun olabilir', { list: out.cableMissing.join(', ') }));
  } else if (out.feeds > 1) {
    if (out.selective) out.selective = null; // akım yollara bölünür: radyal kabul altında seçicilik belirsiz
    out.notes.push(t('Arıza {feeds} besleme yolundan besleniyor: her yolda açan koruma değerlendirildi ({v1}); akımın yollara dağılımı hesaplanmadı (her yoldan arıza akımının tamamı geçtiği varsayıldı) — seçicilik sonucu belirsiz, temizleme süresi en geç açan yola göre', { feeds: out.feeds, v1: out.devices.filter((d) => d.trips).map((d) => d.label).join(', ') }));
  }
  if (M.nodes.get(node)?.kind && T.islands[T.islandOf.get(node)]?.sources.length > 1) out.notes.push(t('Adada birden çok kaynak var: yol üzerindeki cihaz akımı arıza akımının tamamı alındı (üst cihazlar için üst sınır)'));
  out.timeline = timeline(out, out.cleared ? out.clearTime : null);
  return out;
}

/** Besleme yolundaki bir şalterin cihaz satırı (açma modeli ve arıza akımında tmin / tmax) */
function deviceRow(ctx, s, index, I, feed) {
  const r = ctx.resolver(s.id);
  const model = ctx.modelOf(r.dev);
  const d = { ...s, index, feed, dev: r.dev, source: r.source, devNote: r.note || null, devLabel: r.dev ? deviceLabel(r.dev) : '', ok: !!model?.ok, model: model?.ok ? model : null, tmin: null, tmax: null, st: model?.ok ? null : 'noData', stP: undefined, status: model?.ok ? '—' : devStatusText('noData'), trips: false, first: false };
  if (r.dev && !model?.ok) d.devNote = model?.errors?.[0] || t('açma modeli kurulamadı');
  if (d.model && I) { d.tmin = d.model.tmin(I); d.tmax = d.model.tmax(I); setSt(d, fin(d.tmax) ? 'may' : fin(d.tmin) ? 'uncertain' : 'noTrip'); }
  return d;
}

/** Zaman çizelgesi olayları (zaman sıralı): fault, band, trip, clear, fed (temizlenmedi), reset */
function timeline(out, tc) {
  const i18n = T_ === tOut ? I18N_OUT : I18N_UI;
  const ev = [{ t: 0, kind: 'fault', text: t('Arıza: {label} = {v1}', { label: out.label, v1: fmtA(out.I) }) }];
  let lastTrip = 0;
  for (const d of out.devices) {
    if (!d.model) continue;
    if (d.trips) {
      if (d.feedTrip) {
        ev.push({ t: d.tmax, kind: 'trip', sw: d.id, feed: d.feed, text: i18n.t('{label} açar ({feed}. besleme yolu, en geç {v1})', { label: d.label, feed: d.feed, v1: fmtT(d.tmax) }) });
        lastTrip = Math.max(lastTrip, d.tmax);
        continue;
      }
      const t = d.first ? d.tmax : d.tmin;
      if (!d.first && fin(d.tmin)) ev.push({ t: d.tmin, kind: 'trip', sw: d.id, nonSelective: d.st === 'mayLoss', text: i18n.t('{label} açabilir (bant başı {v1}{v2})', { label: d.label, v1: fmtT(d.tmin), v2: d.first ? '' : i18n.t(', seçicilik kaybı') }) });
      if (d.first) {
        if (fin(d.tmin) && d.tmin < d.tmax - EPS) ev.push({ t: d.tmin, kind: 'band', sw: d.id, text: i18n.t('{label} açma bandı başlıyor', { label: d.label }) });
        ev.push({ t, kind: 'trip', sw: d.id, first: true, text: i18n.t('{label} açar (en geç {v1})', { label: d.label, v1: fmtT(d.tmax) }) });
        lastTrip = Math.max(lastTrip, d.tmax);
      }
    }
  }
  if (tc != null) {
    ev.push({ t: tc, kind: 'clear', text: t('Arıza temizlendi (en geç {v1})', { v1: fmtT(tc) }) });
    for (const d of out.devices) if (d.model && !d.trips) ev.push({ t: tc, kind: 'reset', sw: d.id, text: t('{label} açmaz{v1} — kapalı kalır', { label: d.label, v1: fin(d.tmin) ? t(' (en erken {v1})', { v1: fmtT(d.tmin) }) : '' }) });
  } else if (out.cleared === false) {
    ev.push({ t: lastTrip, kind: 'fed', text: t('Arıza TEMİZLENMEDİ: {feeds}. besleme yolundan beslenmeye devam ediyor', { feeds: out.feeds }) });
  }
  const ord = { fault: 0, band: 1, trip: 2, clear: 3, fed: 3, reset: 4 };
  return ev.sort((a, b) => a.t - b.t || ord[a.kind] - ord[b.kind]);
}

/** Bulgu (ham; src/rules.js makeFinding biçimine uygun) */
function finding(code, M, node, kase, message, data = undefined, key = `${node}|${kase}`) {
  const n = M.nodes.get(node) || {};
  const panel = n.kind === 'load' ? n.pano : n.kind === 'bus' ? n.panel || n.name : null;
  const refs = { uids: n.uid ? [n.uid] : [], panel: panel ?? null, circuit: n.kind === 'load' ? String(n.devre) : null, ents: [] };
  return { code, severity: FAULT_CODES[code].severity, message, key, refs, clause: FAULT_CODES[code].clause, fix: FAULT_CODES[code].fix, mode: null, ...(data ? { data } : {}) };
}

/** Açma verisi olmayan cihazlar (devs: {id, label, devNote}); aynı nedenli cihazlar birlikte yazılır */
function noDataFinding(M, node, kase, devs) {
  const by = new Map();
  for (const d of devs) by.set(d.devNote || '', [...(by.get(d.devNote || '') || []), d.label]);
  const list = [...by].map(([note, l]) => l.join(', ') + (note ? ` (${note})` : '')).join('; ');
  return finding('ARIZA.VERI', M, node, kase, t('Açma verisi olmayan koruma cihazı: {list} — açıp açmayacağı bilinmiyor, beslediği yolda seçicilik kontrol edilemedi', { list }), { devices: devs.map((d) => d.id), noData: devs.map(({ id, label, devNote }) => ({ id, label, devNote })) }, `cihaz|${devs.map((d) => d.id).sort().join(',')}`);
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
  const rows = [], findings = [], seen = new Set(), noData = new Map(); // noData: açma verisi olmayan cihazlar; ağ taramasında hepsi tek bulgudur
  let first = null;
  for (const k of nodes) {
    const r = simulateFault(M, k, { ctx, cases: o.cases });
    rows.push({ node: k, label: r.label, kind: r.kind, cases: r.cases });
    for (const f of r.findings) { if (f.data?.noData) { first ||= { f, i: findings.length }; for (const d of f.data.noData) noData.set(d.id, d); continue; } const id = f.code + '|' + f.key; if (seen.has(id)) continue; seen.add(id); findings.push(f); }
  }
  if (first) findings.splice(first.i, 0, { ...first.f, ...(({ message, data, key }) => ({ message, data, key }))(noDataFinding(M, '', '', [...noData.values()])) });
  const counts = {
    nodes: rows.length,
    nonSelective: rows.filter((r) => r.cases.some((c) => c.selective === false)).length,
    unchecked: rows.filter((r) => r.cases.some((c) => !c.skip && c.selective == null && (!c.I || c.first) && c.cleared !== false)).length,
    noTrip: findings.filter((f) => f.code === 'ARIZA.ACMAYOK').length,
    noData: findings.filter((f) => f.code === 'ARIZA.VERI').length,
  };
  return { mode: ctx.mode, rows, findings, counts };
}

// ---------------------------------------------------------------- rapor
/** Seçicilik eksik veri yüzünden mi bilinmiyor */
const unkSel = (c) => c.cableMissing.length || (c.first && c.missing.length);
/** Simülasyon raporu (';' ayraçlı, UTF-8 BOM) */
export function faultCsv(M, R) {
  const rows = [[tOut('Arıza simülasyonu ve seçicilik')], [tOut('Arıza noktası'), R.label], [tOut('İşletme modu'), R.mode?.name || ''], []];
  for (const c of R.cases) {
    rows.push([c.label, c.I ? `${c.cableMissing.length ? '≤ ' : ''}${nfxOut(c.I / 1000)} kA` : c.reason || '—'], [tOut('Seçici'), c.selective == null ? (unkSel(c) ? tOut('kontrol edilemedi') : '—') : c.selective ? tOut('evet') : tOut('HAYIR')], [tOut('Arıza temizlendi'), c.cleared == null ? (c.cableMissing.length ? tOut('kontrol edilemedi') : '—') : c.cleared ? tOut('evet') : tOut('HAYIR')], [tOut('Temizleme süresi (s)'), c.clearTime == null ? '' : `${c.cableMissing.length ? '≥ ' : ''}${nfxOut(c.clearTime, 4)}`]);
    rows.push([tOut('Şalter'), tOut('Rol'), tOut('Cihaz'), tOut('Cihaz kaynağı'), 'tmin (s)', 'tmax (s)', tOut('Durum')]);
    for (const d of c.devices) rows.push([d.label, d.role, d.devLabel || d.devNote || '', d.source, fin(d.tmin) ? nfxOut(d.tmin, 4) : d.tmin == null ? '' : tOut('açmaz'), fin(d.tmax) ? nfxOut(d.tmax, 4) : d.tmax == null ? '' : tOut('açmaz'), devStatusText(d.st, d.stP, true)]);
    rows.push([tOut('Zaman (s)'), tOut('Olay')]);
    for (const e of c.timeline) rows.push([nfxOut(e.t, 4), e.text]);
    rows.push([tOut('Enerjisiz kalan devreler'), c.deenergized.loads.map((k) => netLabel(M, k)).join('; ')], [tOut('Enerjisiz bağlı güç (kW)'), nfxOut(c.deenergized.kW)]);
    for (const nt of c.notes) rows.push([tOut('Not'), nt]);
    rows.push([]);
  }
  if (R.findings.length) { rows.push([tOut('BULGULAR')], [tOut('Kod'), tOut('Açıklama')]); for (const f of R.findings) rows.push([f.code, f.message]); }
  return '﻿' + rows.map((r) => csvRow(r, csvCellQ)).join('\r\n');
}

/** Tarama raporu (';' ayraçlı, UTF-8 BOM) */
export function scanCsv(M, S) {
  const rows = [[tOut('Ağ çapında arıza / seçicilik taraması')], [tOut('İşletme modu'), S.mode?.name || ''], [tOut('Düğüm'), S.counts.nodes], [tOut('Seçici olmayan düğüm'), S.counts.nonSelective], [tOut('Seçiciliği kontrol edilemeyen düğüm'), S.counts.unchecked], []];
  rows.push([tOut('Düğüm'), tOut('Durum'), tOut('Akım (kA)'), tOut('İlk açan'), tOut('Açanlar'), tOut('Temizleme (s)'), tOut('Seçici'), tOut('Enerjisiz devre')]);
  for (const r of S.rows) for (const c of r.cases) {
    const lab = (id) => M.switches.get(id)?.label || id;
    rows.push([r.label, c.label, c.I ? `${c.cableMissing.length ? '≤ ' : ''}${nfxOut(c.I / 1000)}` : c.reason || '', c.first ? lab(c.first) : '', c.trips.map(lab).join('; '), c.clearTime == null ? '' : `${c.cableMissing.length ? '≥ ' : ''}${nfxOut(c.clearTime, 4)}`, c.selective == null ? (unkSel(c) ? tOut('kontrol edilemedi') : '') : c.selective ? tOut('evet') : tOut('HAYIR'), c.deenergized.loads.length]);
  }
  rows.push([], [tOut('BULGULAR')], [tOut('Kod'), tOut('Açıklama')]);
  for (const f of S.findings) rows.push([f.code, f.message]);
  return '﻿' + rows.map((r) => csvRow(r, csvCellQ)).join('\r\n');
}

/** Ön ayar notu (belge / arayüz) */
export const PRESET_NOTE = t('Cihaz modelleri: MCB ani açma {tInstMin}…{tInstMax} s, kompakt şalter ani açma {tInstMin2}…{tInstMax2} s (düzenlenebilir proje kabulü)', { tInstMin: i18n.fmtNum(P.mcb.tInstMin), tInstMax: i18n.fmtNum(P.mcb.tInstMax), tInstMin2: i18n.fmtNum(P.tm.tInstMin), tInstMax2: i18n.fmtNum(P.tm.tInstMax) });
