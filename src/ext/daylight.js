// Gün ışığı (Dalga 4, dl-ui): GUNISIGI / DAYLIGHT komutu ve paneli — ODA modellerinde gün ışığı faktörü (DF) ızgarası,
// yanlış renk ve eş-DF eğrileri (çizime), rapor (GUNISIGIRAPOR: PDF / CSV; proje raporu bölümü; AYDRAPOR kabulleri),
// kalıcılık (.vcad). Motor seçimi için kayıt noktası: ext-api registerDaylightEngine (yerleşik motor 'df-fast').
// Hesap kodu: src/daylight/df.js (+ df.worker.js), src/daylight/epwillum.js (Ev,d,med), src/light/falsecolor.js,
// src/light/isolux.js; rapor: src/ext/daylightreport.js. Belge: docs/features/daylight.md
//
// Kalıcılık: ayarlar extData('daylight') (proje → .vcad), sonuçlar .vcad docExt.daylight (registerNativeHook; alan Float32 +
// deflate). Motorun döndürdüğü başka veriler (ör. dl-dc'nin DC matrisi) SAKLANMAZ; yalnız beyaz listedeki alanlar yazılır.
// Bayatlama: oda parmak izi (geometri, ρ, açıklıklar) ve hesap ayarları imzası; bayat sonuç gösterilir ama işaretlenir.
// Hesap tamamen yereldir; ağ kullanılmaz. İklim verisi yalnız IKLIMVERISI'nden (ext-api getWeather) ya da elle Ev,d,med.
import {
  registerCommand, registerAction, registerMenuItem, registerNativeHook, registerReportSection, registerLightReportPart, getHost, extData,
  getRooms, getWeather, registerDaylightEngine, daylightEngines,
} from '../ext-api.js';
import { createDfClient, splitFluxIRC, averageDF, gridSpacing, dfStats, DF_DEFAULTS } from '../daylight/df.js';
import { daylightSeries, medianDiffuseIlluminance } from '../daylight/epwillum.js';
import { roomFingerprint } from '../light/radiosity.js';
import { gridField, parseLevels, isolines } from '../photometry.js';
import { makeScale, falseColorSolids, legendEntities, packField, unpackField, PALETTES, PALETTE_LABELS, niceStep } from '../light/falsecolor.js';
import { autoLevels, contourEntities } from '../light/isolux.js';
import { buildDaylightModel, buildDaylightPdf, daylightCsv, writeDaylightSection } from './daylightreport.js';
import { t, tn, tOut, N_, numLocale, parseNum } from '../i18n.js';

const KEY = 'daylight';
export const LAYER_COLOR = 'E-GUN-RENK';
export const LAYER_ISO = 'E-GUN-IZODF';
/** Eş-DF eğrilerinin varsayılan düzeyleri [%] (gösterim seçimi; standart eşiği değildir) */
export const DEFAULT_ISO_DF = Object.freeze([0.5, 1, 2, 3, 5, 10]);
export const SKIES = Object.freeze({ 'cie-overcast': N_('CIE kapalı gök (varsayılan)'), uniform: N_('Düzgün gök') });
export const UNITS = Object.freeze({ df: N_('Gün ışığı faktörü DF [%]'), lux: N_('Aydınlık düzeyi [lx] = DF · Ev,d,med / 100') });

/**
 * Ayar varsayılanları. Hesap ayarları (sig'e girer): engine, sky, spacing (0: otomatik), border, wp (0: oda çalışma düzlemi),
 * maintenance, frame, obstructionAngle, obstructionRatio, groundReflectance. Gösterim: unit, palette, scaleMax (0: otomatik),
 * steps, iso ('' otomatik), thresholds. İklim: climate {source: 'weather' | 'manual', manual}.
 */
export const DEFAULTS = Object.freeze({
  v: 1, engine: 'df-fast', sky: 'cie-overcast', spacing: 0, border: 0.5, wp: 0,
  maintenance: DF_DEFAULTS.maintenance, frame: DF_DEFAULTS.frame,
  obstructionAngle: 0, obstructionRatio: DF_DEFAULTS.obstructionRatio, groundReflectance: DF_DEFAULTS.groundReflectance,
  unit: 'df', palette: 'viridis', scaleMax: 0, steps: 0, iso: '', thresholds: [1, 2, 3],
  climate: Object.freeze({ source: 'weather', manual: '' }),
  rooms: Object.freeze({}),
});
const CALC_KEYS = ['engine', 'sky', 'spacing', 'border', 'wp', 'maintenance', 'frame', 'obstructionAngle', 'obstructionRatio', 'groundReflectance'];

// ---------------------------------------------------------------- hata ve küçük yardımcılar

/** Kararlı kodlu hata (df.js dfError düzeni): .code, .i18nKey, .i18nParams */
export function dlError(code, key, params) {
  const e = new Error(t(key, params));
  e.code = code; e.i18nKey = key; e.i18nParams = params;
  return e;
}
const own = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);
const numIn = (v, lo, hi, def) => {
  const x = typeof v === 'string' ? parseNum(v) : Number(v);
  return Number.isFinite(x) && x >= lo && x <= hi ? x : def;
};
const fmtN = (v, d = 2) => (Number.isFinite(+v) ? (+v).toLocaleString(numLocale(), { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');

/** Ayarları temizler (bilinmeyen alan atılır, aralık dışı değer varsayılana döner). Saf; .vcad'den gelen veri için de. */
export function sanitizeSettings(src = {}) {
  const s = src && typeof src === 'object' ? src : {};
  const o = { v: 1 };
  o.engine = typeof s.engine === 'string' && /^[a-z0-9][a-z0-9._-]*$/i.test(s.engine) ? s.engine : DEFAULTS.engine;
  o.sky = own(SKIES, s.sky) ? s.sky : DEFAULTS.sky;
  o.spacing = numIn(s.spacing, 0, 10, DEFAULTS.spacing);
  o.border = numIn(s.border, 0, 5, DEFAULTS.border);
  o.wp = numIn(s.wp, 0, 10, DEFAULTS.wp);
  o.maintenance = numIn(s.maintenance, 0, 1, DEFAULTS.maintenance);
  o.frame = numIn(s.frame, 0, 1, DEFAULTS.frame);
  o.obstructionAngle = numIn(s.obstructionAngle, 0, 89, DEFAULTS.obstructionAngle);
  o.obstructionRatio = numIn(s.obstructionRatio, 0, 1, DEFAULTS.obstructionRatio);
  o.groundReflectance = numIn(s.groundReflectance, 0, 1, DEFAULTS.groundReflectance);
  o.unit = own(UNITS, s.unit) ? s.unit : DEFAULTS.unit;
  o.palette = typeof s.palette === 'string' && own(PALETTES, s.palette) ? s.palette : DEFAULTS.palette;
  o.scaleMax = numIn(s.scaleMax, 0, 1e6, DEFAULTS.scaleMax);
  o.steps = Math.round(numIn(s.steps, 0, 20, DEFAULTS.steps));
  o.iso = typeof s.iso === 'string' ? s.iso.slice(0, 200) : DEFAULTS.iso;
  const th = Array.isArray(s.thresholds) ? s.thresholds.map(Number).filter((x) => Number.isFinite(x) && x > 0 && x <= 100) : null;
  o.thresholds = th && th.length ? [...new Set(th)].sort((a, b) => a - b).slice(0, 8) : DEFAULTS.thresholds.slice();
  const c = s.climate && typeof s.climate === 'object' ? s.climate : {};
  o.climate = { source: c.source === 'manual' ? 'manual' : 'weather', manual: c.manual == null ? '' : String(c.manual).slice(0, 20) };
  // oda seçimi: odaId → {skip: true}; prototipsiz (oda kimliği serbest dizgi)
  const rooms = Object.create(null);
  if (s.rooms && typeof s.rooms === 'object') for (const k of Object.keys(s.rooms).slice(0, 2000)) if (s.rooms[k]?.skip) rooms[k] = { skip: true };
  o.rooms = rooms;
  return o;
}
/** Hesabı etkileyen ayarların imzası (gösterim ayarları girmez) */
export function settingsSig(s) {
  const c = sanitizeSettings(s);
  return CALC_KEYS.map((k) => `${k}=${typeof c[k] === 'number' ? +c[k].toPrecision(9) : c[k]}`).join(';');
}

let fallback = null;
/** Proje ayarları (yerinde temizlenir; host projesi yoksa oturum içi yedek) */
export function store() {
  const H = getHost();
  const cur = H?.project?.() ? extData(KEY, {}) : (fallback ||= {});
  const clean = sanitizeSettings(cur);
  for (const k of Object.keys(cur)) if (!own(clean, k)) delete cur[k];
  Object.assign(cur, clean);
  return cur;
}
const save = () => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } };
const mdoc = () => getHost()?.modelDoc || getHost()?.doc;

// ---------------------------------------------------------------- iklim (Ev,d,med)

const climateCache = new WeakMap(); // weather nesnesi → {Evdmed, hours}
/**
 * Dış yaygın aydınlık medyanı Ev,d,med (EN 17037:2018+A1:2021 Ek A, D = E / Ev,d,med; "gün ışığı saatlerinin yarısı"
 * yorumu dl-climate'tedir ve doğrulanmalıdır). Kaynak: elle girilen değer ya da IKLIMVERISI'ndeki iklim serisi.
 * @param {object} s ayarlar @param {{weather?: object|null}} [o] weather: getWeather() yanıtı (verilmezse sorulur)
 * @returns {{Evdmed:number, source:'manual'|'weather', name:string, hours:number}}
 * @throws dl/no-climate (iklim verisi yok), dl/manual (elle değer geçersiz), dl/climate (seri okunamadı)
 */
export function resolveClimate(s, o = {}) {
  const c = sanitizeSettings(s).climate;
  if (c.source === 'manual') {
    const v = parseNum(c.manual);
    if (!(Number.isFinite(v) && v > 0)) throw dlError('dl/manual', N_('Elle girilen Ev,d,med pozitif bir sayı olmalı (lx): "{value}"'), { value: c.manual });
    return { Evdmed: v, source: 'manual', name: t('elle girilen'), hours: 0 };
  }
  const W = own(o, 'weather') ? o.weather : getWeather({ doc: mdoc() });
  if (!W?.weather) throw dlError('dl/no-climate', N_('İklim verisi yok: IKLIMVERISI ile bir EPW / TMY dosyası yükleyin ya da GUNISIGI panelinde Ev,d,med değerini elle girin'));
  let r = climateCache.get(W.weather);
  if (!r) {
    try {
      const m = medianDiffuseIlluminance(daylightSeries(W.weather));
      r = { Evdmed: m.Evdmed, hours: m.hours };
    } catch (err) {
      throw dlError('dl/climate', N_('İklim verisinden Ev,d,med hesaplanamadı: {message}'), { message: err.i18nKey ? t(err.i18nKey, err.i18nParams) : err.message });
    }
    climateCache.set(W.weather, r);
  }
  if (!(r.Evdmed > 0)) throw dlError('dl/climate', N_('İklim verisinden Ev,d,med hesaplanamadı: {message}'), { message: t('yaygın aydınlık değeri yok') });
  return { Evdmed: r.Evdmed, source: 'weather', name: String(W.name || W.id || ''), hours: r.hours };
}

// ---------------------------------------------------------------- oda geometrisi (saf)

function signedArea(r) { let a = 0; for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; a += r[i] * r[j + 1] - r[j] * r[i + 1]; } return a / 2; }
function isConvex(r) {
  const n = r.length / 2;
  let sign = 0;
  for (let i = 0; i < n; i++) {
    const a = i * 2, b = ((i + 1) % n) * 2, c = ((i + 2) % n) * 2;
    const cr = (r[b] - r[a]) * (r[c + 1] - r[b + 1]) - (r[b + 1] - r[a + 1]) * (r[c] - r[b]);
    if (Math.abs(cr) < 1e-12) continue;
    const sg = Math.sign(cr);
    if (sign && sg !== sign) return false;
    sign = sg;
  }
  return true;
}
function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
  const u = L2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2)) : 0;
  return Math.hypot(px - ax - u * dx, py - ay - u * dy);
}

/**
 * ODA modelinden (getRooms; metre) gün ışığı hesabı girdisi: yerel çerçevede (oda sınırının sol alt köşesi başlangıç,
 * z döşemeden) pencere çokgenleri, ızgara alanı ve noktaları, BRE bölünmüş akı IRC ve Littlefair ortalama DF.
 * Yalnız "pencere" türündeki ve τ > 0 olan açıklıklar alınır; kapı ve açık geçiş (komşu hacme açılır) alınmaz.
 * @param {object} room src/light/room.js buildRoom odası @param {object} s ayarlar
 * @returns {{origin:[number,number], windows:object[], field:object, points:Float64Array, idx:Int32Array, wp:number,
 *   geometry:object, irc:number, C:number, G:number, avg:number, warnings:string[]}}
 */
export function roomDaylightGeometry(room, s = {}) {
  const S = sanitizeSettings(s);
  const ring = Array.from(room?.ring || []);
  if (ring.length < 6) throw dlError('dl/room', N_('Oda sınırı geçersiz: {name}'), { name: room?.name || '' });
  const H = Number(room.H);
  if (!(H > 0)) throw dlError('dl/room', N_('Oda sınırı geçersiz: {name}'), { name: room?.name || '' });
  const warnings = [];
  let ox = Infinity, oy = Infinity;
  for (let i = 0; i < ring.length; i += 2) { ox = Math.min(ox, ring[i]); oy = Math.min(oy, ring[i + 1]); }
  const loc = ring.map((v, i) => v - (i % 2 ? oy : ox));
  if (signedArea(loc) < 0) warnings.push(t('Oda sınırı saat yönünde — duvar numaraları ODA tanımındaki sırayla kullanıldı'));
  if (!isConvex(loc)) warnings.push(t('İçbükey oda: oda duvarlarının gölgesi gök bileşenine katılmaz (pencereyi göremeyen noktalar da gök görür) — sonuç iyimserdir'));
  const n = loc.length / 2;
  const rho = { ceil: Number(room.rho?.ceil ?? 0.7), wall: Number(room.rho?.wall ?? 0.5), floor: Number(room.rho?.floor ?? 0.2) };
  const wallRho = Array.from({ length: n }, (_, i) => (Number.isFinite(+room.wallRho?.[i]) ? +room.wallRho[i] : rho.wall));
  const edge = (i) => { const a = 2 * i, b = 2 * ((i + 1) % n); const dx = loc[b] - loc[a], dy = loc[b + 1] - loc[a + 1]; const L = Math.hypot(dx, dy); return { ax: loc[a], ay: loc[a + 1], ux: L > 0 ? dx / L : 0, uy: L > 0 ? dy / L : 0, L }; };
  const lens = Array.from({ length: n }, (_, i) => edge(i).L);
  const perim = lens.reduce((a, b) => a + b, 0);
  const floorA = Math.abs(signedArea(loc));
  const totalArea = 2 * floorA + perim * H;
  // pencereler
  const windows = [];
  const winWalls = new Set();
  let Aw = 0, kSum = 0, zSum = 0, glassR = 0, wallUnder = 0;
  for (const op of room.openings || []) {
    if (op.kind !== 'window') continue;
    const tau = Number(op.tau);
    if (!(tau > 0)) { warnings.push(t('"{name}" penceresinin geçirgenliği τ = 0 — atlandı', { name: op.name || '' })); continue; }
    const E = edge(op.wall);
    const z0 = Math.max(0, Number(op.sill) || 0), z1 = Math.min(H, Number(op.head) || 0);
    const w = Math.max(0, Math.min(E.L - (+op.offset || 0), Number(op.w) || 0));
    if (!(z1 > z0 && w > 1e-6)) continue;
    const o0 = Math.max(0, +op.offset || 0), o1 = o0 + w;
    const p0 = [E.ax + E.ux * o0, E.ay + E.uy * o0], p1 = [E.ax + E.ux * o1, E.ay + E.uy * o1];
    const k = tau * S.maintenance * S.frame;
    windows.push({ polygon: [[p0[0], p0[1], z0], [p1[0], p1[1], z0], [p1[0], p1[1], z1], [p0[0], p0[1], z1]], tau, maintenance: S.maintenance, frame: S.frame, name: op.name || '', wall: op.wall });
    const a = w * (z1 - z0);
    Aw += a; kSum += k * a; zSum += a * (z0 + z1) / 2;
    glassR += a * (Number.isFinite(+op.rho) ? +op.rho : 0.1); wallUnder += a * wallRho[op.wall];
    winWalls.add(op.wall);
  }
  if (winWalls.size > 1) warnings.push(t('Pencereler {n} duvarda: BRE R_fw / R_cw tek pencere duvarı varsayar — bütün pencere duvarları dışarıda bırakıldı (yaklaşık)', { n: winWalls.size }));
  const k = Aw > 0 ? kSum / Aw : 0;
  const zm = Aw > 0 ? zSum / Aw : H / 2;
  let wallSum = 0;
  for (let i = 0; i < n; i++) wallSum += lens[i] * H * wallRho[i];
  const meanReflectance = (floorA * rho.floor + floorA * rho.ceil + wallSum - wallUnder + glassR) / totalArea;
  let pNW = 0, rNW = 0;
  for (let i = 0; i < n; i++) if (!winWalls.has(i)) { pNW += lens[i]; rNW += lens[i] * wallRho[i]; }
  const rhoNW = pNW > 0 ? rNW / pNW : rho.wall;
  const lowW = pNW * zm, highW = pNW * (H - zm);
  const rfw = (floorA * rho.floor + lowW * rhoNW) / (floorA + lowW);
  const rcw = (floorA * rho.ceil + highW * rhoNW) / (floorA + highW);
  let irc = 0, C = 0, G = 0, avg = 0;
  if (Aw > 0) {
    const common = { windowArea: Aw, totalArea, meanReflectance, tau: 1, frame: 1, maintenance: k, obstructionAngle: S.obstructionAngle };
    ({ irc, C, G } = splitFluxIRC({ ...common, rfw, rcw, obstructionRatio: S.obstructionRatio, groundReflectance: S.groundReflectance }));
    avg = averageDF(common);
  } else warnings.push(t('Odada pencere yok — DF her noktada 0'));
  // ızgara (yerel metre); kenar şeridi maskelenir
  let x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < loc.length; i += 2) { x1 = Math.max(x1, loc[i]); y1 = Math.max(y1, loc[i + 1]); }
  const sp = S.spacing > 0 ? S.spacing : gridSpacing(Math.max(x1, y1));
  const field = gridField(loc, sp, { maxNodes: 40000 });
  const wp = S.wp > 0 ? S.wp : (Number.isFinite(+room.wp) && +room.wp >= 0 ? +room.wp : 0.85);
  if (!(wp < H)) throw dlError('dl/wp', N_('Çalışma düzlemi ({wp} m) oda yüksekliğinden ({H} m) küçük olmalı'), { wp, H });
  const idx = [];
  for (let j = 0; j < field.ny; j++) for (let i = 0; i < field.nx; i++) {
    const q = j * field.nx + i;
    if (!field.mask[q]) continue;
    const x = field.ox + field.sx * i, y = field.oy + field.sy * j;
    if (S.border > 0) {
      let d = Infinity;
      for (let e = 0; e < n && d >= S.border; e++) { const a = 2 * e, b = 2 * ((e + 1) % n); d = Math.min(d, distToSeg(x, y, loc[a], loc[a + 1], loc[b], loc[b + 1])); }
      if (d < S.border) { field.mask[q] = 0; continue; }
    }
    idx.push(q);
  }
  if (!idx.length) throw dlError('dl/grid-empty', N_('"{name}" odasında kenar şeridi ({border} m) dışında hesap noktası kalmadı — şeridi daraltın ya da aralığı küçültün'), { name: room.name || '', border: S.border });
  const points = new Float64Array(idx.length * 3);
  idx.forEach((q, m) => { const i = q % field.nx, j = (q - i) / field.nx; points[3 * m] = field.ox + field.sx * i; points[3 * m + 1] = field.oy + field.sy * j; points[3 * m + 2] = wp; });
  if ((room.obstacles || []).length) warnings.push(t('Oda içi engeller (mobilya, kolon) DF hesabına katılmaz'));
  return {
    origin: [ox, oy], windows, field, points, idx: Int32Array.from(idx), wp,
    geometry: { floorArea: floorA, totalArea, windowArea: Aw, meanReflectance, rfw, rcw, k, midHeight: zm, H, windowWalls: [...winWalls], spacing: sp, convex: isConvex(loc) },
    irc, C, G, avg, warnings,
  };
}

// ---------------------------------------------------------------- motorlar

let dfClient = null;
const getClient = () => (dfClient ||= createDfClient());
registerDaylightEngine({
  id: 'df-fast', order: 0, label: N_('Hızlı DF (pencere tümlevi + BRE bölünmüş akı)'),
  note: N_('Gök bileşeni pencere çokgeni üzerinden tümlenir; iç yansıyan bileşen BRE bölünmüş akı ile oda boyunca düzgün alınır.'),
  run(job, ctx = {}) {
    const C = getClient();
    const j = C.grid({ points: job.points, normal: job.normal, windows: job.windows, irc: job.irc, opts: { sky: job.settings.sky, obstructionRatio: job.settings.obstructionRatio } },
      { onProgress: (p) => ctx.onProgress?.(p.done, p.total) });
    ctx.onCancel?.(() => j.cancel());
    return j.promise.then((r) => ({ values: r.df, sc: r.sc, erc: r.erc, irc: r.irc, mode: C.mode }));
  },
});

export function engineById(id) { return daylightEngines().find((e) => e.id === id) || null; }

/**
 * Bir odayı seçili motorla hesaplar.
 * @param {object} room @param {object} s ayarlar
 * @param {{engine?: object, climate?: object|null, weather?: object|null, onProgress?: Function, onCancel?: Function}} [o]
 * @returns {Promise<object>} sonuç {roomId, roomName, roomFp, sig, engine, at, origin, field (yerel metre, DF %), stats, avg,
 *   irc, C, G, geometry, warnings, note}
 */
export async function computeRoom(room, s, o = {}) {
  const S = sanitizeSettings(s);
  const eng = o.engine || engineById(S.engine);
  if (!eng) throw dlError('dl/engine', N_('Gün ışığı motoru bulunamadı: {id}'), { id: S.engine });
  let climate = o.climate ?? null;
  if (eng.needsClimate && !climate) climate = resolveClimate(S, own(o, 'weather') ? { weather: o.weather } : {}); // yoksa açık hata
  const g = roomDaylightGeometry(room, S);
  const k = g.idx.length;
  let values;
  let res = {};
  if (!g.windows.length) values = new Float64Array(k);
  else {
    const job = {
      room: { id: String(room.id ?? ''), name: room.name || '' }, points: g.points, normal: [0, 0, 1], windows: g.windows, irc: g.irc,
      geometry: g.geometry, settings: S, climate, north: 0,
    };
    res = (await eng.run(job, { onProgress: o.onProgress, onCancel: o.onCancel })) || {};
    values = res.values;
    if (!values || values.length !== k) throw dlError('dl/engine-result', N_('Gün ışığı motoru "{id}" {got} değer döndürdü, {n} bekleniyordu'), { id: eng.id, got: values?.length ?? 0, n: k });
  }
  const field = g.field;
  field.values.fill(NaN);
  for (let m = 0; m < k; m++) { const v = Number(values[m]); field.values[g.idx[m]] = Number.isFinite(v) ? v : NaN; }
  const vals = Array.from(g.idx, (q) => field.values[q]);
  return {
    v: 1, roomId: String(room.id ?? ''), roomName: room.name || '', roomFp: roomFingerprint(room), sig: settingsSig(S), engine: eng.id,
    at: new Date().toISOString().slice(0, 16).replace('T', ' '), origin: g.origin, field, stats: dfStats(vals, { thresholds: S.thresholds }),
    avg: g.avg, irc: g.irc, C: g.C, G: g.G, geometry: g.geometry, warnings: g.warnings, note: typeof res.note === 'string' ? res.note.slice(0, 300) : '',
    sky: S.sky,
  };
}

// ---------------------------------------------------------------- sonuç deposu ve .vcad

const RESULTS = new WeakMap(); // doc → Map(odaId → sonuç)
export function resultMap(doc) {
  let m = RESULTS.get(doc);
  if (!m) { m = new Map(); if (doc) RESULTS.set(doc, m); }
  return m;
}
const finiteOr = (v, d = null) => (Number.isFinite(+v) ? +v : d);
/** Yalnız beyaz listedeki alanlar (motorun ek verileri — DC matrisi vb. — yazılmaz) */
export function serializeResult(r) {
  const G = r.geometry || {};
  return {
    v: 1, roomId: String(r.roomId), roomName: String(r.roomName || '').slice(0, 200), roomFp: r.roomFp || null, sig: String(r.sig || ''),
    engine: String(r.engine || ''), at: String(r.at || ''), sky: String(r.sky || ''), origin: [finiteOr(r.origin?.[0], 0), finiteOr(r.origin?.[1], 0)],
    field: packField(r.field), avg: finiteOr(r.avg), irc: finiteOr(r.irc), C: finiteOr(r.C), G: finiteOr(r.G),
    geometry: Object.fromEntries(['floorArea', 'totalArea', 'windowArea', 'meanReflectance', 'rfw', 'rcw', 'k', 'midHeight', 'H', 'spacing'].map((k) => [k, finiteOr(G[k])])),
    thresholds: Object.keys(r.stats?.above || {}).map(Number).filter(Number.isFinite),
    warnings: (r.warnings || []).slice(0, 20).map((w) => String(w).slice(0, 300)), note: String(r.note || '').slice(0, 300),
  };
}
/** serializeResult tersi; geçersiz kayıt null */
export function restoreResult(d) {
  if (!d || typeof d !== 'object' || d.roomId == null || !d.field) return null;
  let field;
  try { field = unpackField(d.field); } catch { return null; }
  const vals = [];
  for (let i = 0; i < field.values.length; i++) if (field.mask[i] && Number.isFinite(field.values[i])) vals.push(field.values[i]);
  const th = Array.isArray(d.thresholds) ? d.thresholds.map(Number).filter((x) => Number.isFinite(x) && x > 0) : [];
  return {
    v: 1, roomId: String(d.roomId), roomName: String(d.roomName || ''), roomFp: d.roomFp || null, sig: String(d.sig || ''), engine: String(d.engine || ''),
    at: String(d.at || ''), sky: String(d.sky || ''), origin: [finiteOr(d.origin?.[0], 0), finiteOr(d.origin?.[1], 0)], field, stats: dfStats(vals, { thresholds: th }),
    avg: finiteOr(d.avg), irc: finiteOr(d.irc), C: finiteOr(d.C), G: finiteOr(d.G), geometry: d.geometry && typeof d.geometry === 'object' ? { ...d.geometry } : {},
    warnings: Array.isArray(d.warnings) ? d.warnings.map(String) : [], note: String(d.note || ''),
  };
}
registerNativeHook({
  key: KEY,
  save: (doc) => {
    const m = RESULTS.get(doc);
    if (!m?.size) return undefined;
    const list = [];
    for (const r of m.values()) { try { list.push(serializeResult(r)); } catch { /* yok say */ } }
    return list.length ? { v: 1, list } : undefined;
  },
  load: (doc, data) => {
    RESULTS.delete(doc);
    if (!Array.isArray(data?.list)) return;
    const m = resultMap(doc);
    for (const d of data.list.slice(0, 500)) { const r = restoreResult(d); if (r) m.set(r.roomId, r); }
  },
});

/** Güncel odalar id → oda */
function roomsById(doc) {
  const out = new Map();
  let rooms = [];
  try { rooms = getRooms({ doc }); } catch { rooms = []; }
  for (const r of rooms) out.set(String(r.id), r);
  return out;
}
/** Sonucun bayatlık nedeni ('' geçerli): oda silindi / değişti, hesap ayarları değişti */
export function staleReason(r, rooms, s = store()) {
  const room = rooms.get(String(r.roomId));
  if (!room) return N_('oda silindi');
  if (r.roomFp !== roomFingerprint(room)) return N_('oda değişti');
  if (r.sig !== settingsSig(s)) return N_('hesap ayarları değişti');
  return '';
}

// ---------------------------------------------------------------- gösterim (yanlış renk, eş-DF)

/** Sonucun gösterim değerleri: DF % ya da lx (= DF · Ev,d,med / 100; iklim yoksa açık hata) */
export function displayField(r, s, climate = null) {
  const S = sanitizeSettings(s);
  const f = r.field;
  if (S.unit !== 'lux') return { ...f, values: f.values };
  const c = climate || resolveClimate(S);
  return { ...f, values: Float64Array.from(f.values, (v) => (Number.isFinite(v) ? (v * c.Evdmed) / 100 : NaN)) };
}
/** Ortak renk ölçeği (bütün gösterilen odalar) */
export function scaleFor(fields, s) {
  const S = sanitizeSettings(s);
  let mx = 0;
  for (const f of fields) for (let i = 0; i < f.values.length; i++) if (f.mask[i] && Number.isFinite(f.values[i])) mx = Math.max(mx, f.values[i]);
  const max = S.scaleMax > 0 ? S.scaleMax : (mx > 0 ? Math.ceil(mx / niceStep(mx / 5)) * niceStep(mx / 5) : 1);
  return makeScale({ min: 0, max, steps: S.steps, palette: S.palette });
}
/** Eş-DF düzeyleri: kullanıcı listesi, yoksa DF'de DEFAULT_ISO_DF, lx'te otomatik (1–2–5) */
export function isoLevels(fields, s) {
  const S = sanitizeSettings(s);
  const user = parseLevels(S.iso);
  let mn = Infinity, mx = -Infinity, sum = 0, n = 0;
  for (const f of fields) for (let i = 0; i < f.values.length; i++) { const v = f.values[i]; if (f.mask[i] && Number.isFinite(v)) { mn = Math.min(mn, v); mx = Math.max(mx, v); sum += v; n++; } }
  if (!n) return [];
  const inRange = (L) => L > mn && L < mx;
  if (user.length) return user.filter(inRange).map((level) => ({ level, kind: 'nice' }));
  if (S.unit === 'df') return DEFAULT_ISO_DF.filter(inRange).map((level) => ({ level, kind: 'nice' }));
  return autoLevels({ Emin: mn, Emax: mx, Eavg: sum / n }, { withAvg: false });
}
/** Yerel metre alanı → çizim birimi alanı (öteleme + ölçek; değerler korunur) */
export function toDrawingField(f, origin, toM) {
  return { ...f, sx: f.sx / toM, sy: f.sy / toM, ox: (f.ox + origin[0]) / toM, oy: (f.oy + origin[1]) / toM };
}
/**
 * Çizim nesneleri: yanlış renk (SOLID hücreleri, E-GUN-RENK), eş-DF eğrileri (E-GUN-IZODF) ve lejant.
 * @param {object[]} results @param {object} s @param {{toM:number, color?:boolean, iso?:boolean, climate?:object}} o
 */
export function drawingEntities(results, s, { toM = 1, color = true, iso = true, climate = null } = {}) {
  const S = sanitizeSettings(s);
  if (!results.length) return [];
  const disp = results.map((r) => ({ r, f: displayField(r, S, climate) }));
  const scale = scaleFor(disp.map((d) => d.f), S);
  const levels = iso ? isoLevels(disp.map((d) => d.f), S) : [];
  const unit = S.unit === 'lux' ? 'lx' : '%';
  const ents = [];
  let bx = -Infinity, by0 = Infinity, by1 = -Infinity;
  for (const { r, f } of disp) {
    const F = toDrawingField(f, r.origin, toM);
    if (color) ents.push(...falseColorSolids(F, scale, { layer: LAYER_COLOR }));
    if (levels.length) ents.push(...contourEntities(isolines(F, levels.map((l) => l.level)).map((c, i) => ({ ...c, kind: levels[i].kind })), { layer: LAYER_ISO, textHeight: 0.12 / toM, unit, labels: true }));
    bx = Math.max(bx, F.ox + F.sx * (F.nx - 0.5)); by0 = Math.min(by0, F.oy - F.sy / 2); by1 = Math.max(by1, F.oy + F.sy * (F.ny - 0.5));
  }
  if (color && Number.isFinite(bx)) {
    const hgt = Math.min(5 / toM, Math.max(1.5 / toM, by1 - by0));
    ents.push(...legendEntities(scale, { at: [bx + 0.5 / toM, by0], width: 0.35 / toM, height: hgt, textHeight: 0.15 / toM, layer: LAYER_COLOR, title: S.unit === 'lux' ? tOut('E [lx]') : tOut('DF [%]') }));
  }
  return ents;
}

// ---------------------------------------------------------------- rapor modeli (daylightreport.js)

/** Rapor modeli: güncel belgedeki sonuçlar, ayarlar ve (varsa) iklim; boş belge de geçerli model verir */
export function currentReportModel(doc = mdoc()) {
  const s = store();
  const m = doc ? resultMap(doc) : new Map();
  const rooms = doc ? roomsById(doc) : new Map();
  let climate = null, climateError = '';
  try { climate = resolveClimate(s); } catch (err) { climateError = err.message; }
  const results = [...m.values()].map((r) => ({ ...r, stale: staleReason(r, rooms, s) }));
  return buildDaylightModel({ results, settings: s, climate, climateError, engines: daylightEngines() });
}

registerReportSection((D, ctx = {}) => {
  const doc = mdoc();
  if (!doc || !resultMap(doc).size) return;
  writeDaylightSection(D, currentReportModel(doc), { level: 2, f: ctx.f });
});
registerLightReportPart({
  key: 'daylight', label: t('Gün ışığı faktörü (GUNISIGI)'),
  assume: () => {
    const doc = mdoc();
    if (!doc || !resultMap(doc).size) return [];
    return currentReportModel(doc).rows.map((r) => tOut('{room}: gün ışığı faktörü ortalama %{mean}, en küçük %{min} ({engine}){stale}', { room: r.room, mean: r.meanTxt, min: r.minTxt, engine: r.engineLabel, stale: r.stale ? tOut(' — BAYAT: {reason}', { reason: tOut(r.stale) }) : '' }));
  },
});

// ---------------------------------------------------------------- GUNISIGI komutu ve paneli

const baseName = (H) => String(H?.app?.fileName || H?.modelDoc?.name || 'proje').replace(/\.[^.]+$/, '');
const toMOf = (H) => { const u = +H?.unitMm?.(); return u > 0 ? u / 1000 : 1; };

registerCommand(['GUNISIGI', 'GÜNIŞIĞI', 'GUNISIGIFAKTORU', 'DAYLIGHT', 'DAYLIGHTFACTOR'], 'daylight');
registerAction('daylight', (ed, app) => {
  if (app?.inLayout) { app.message(t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return undefined; }
  const H = getHost(), { h } = H;
  const doc = ed.doc;
  let rooms = [];
  try { rooms = getRooms({ doc }); } catch (err) { app.message(err.message, true); return undefined; }
  if (!rooms.length) { app.message(t('Çizimde oda yok — önce ODA ile oda, ODAACIKLIK ile pencere tanımlayın'), true); return undefined; }
  const S = store();
  let busy = false;
  const cancels = [];
  return H.openDlg((f, resolve, close) => {
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 300px 1fr' });
    const add = (l, el) => g.append(h('label', {}, l), el);
    const num = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(S[k]), ...a, oninput: (e) => { S[k] = e.target.value === '' ? DEFAULTS[k] : +e.target.value; } });
    const sel = (k, opts, onch = null) => h('select', { onchange: (e) => { S[k] = e.target.value; onch?.(); } }, ...Object.entries(opts).map(([v, l]) => h('option', { value: v, selected: S[k] === v }, l)));
    const engOpts = Object.fromEntries(daylightEngines().map((e) => [e.id, t(e.label) + (e.needsClimate ? t(' (iklim verisi gerekir)') : '')]));
    add(t('Motor'), sel('engine', engOpts));
    add(t('Gök'), sel('sky', Object.fromEntries(Object.entries(SKIES).map(([k, v]) => [k, t(v)]))));
    add(t('Izgara aralığı [m] (0: otomatik)'), num('spacing', { min: '0', step: '0.05' }));
    add(t('Duvardan kenar şeridi [m]'), num('border', { min: '0', step: '0.1' }));
    add(t('Çalışma düzlemi [m] (0: ODA tanımındaki)'), num('wp', { min: '0', step: '0.05' }));
    add(t('Bakım katsayısı M (camın kirlenmesi)'), num('maintenance', { min: '0', max: '1', step: '0.05' }));
    add(t('Çerçeve katsayısı (cam / açıklık alanı)'), num('frame', { min: '0', max: '1', step: '0.05' }));
    add(t('Dış engel açısı α [°] (IRC ve ortalama DF için)'), num('obstructionAngle', { min: '0', max: '89', step: '1' }));
    add(t('Engel parıltı oranı r (doğrulanmalı)'), num('obstructionRatio', { min: '0', max: '1', step: '0.05' }));
    add(t('Dış zemin yansıtması ρ_zemin (doğrulanmalı)'), num('groundReflectance', { min: '0', max: '1', step: '0.05' }));
    // iklim
    const climStatus = h('span', { class: 'muted' }, '');
    const refreshClimate = () => {
      try { const c = resolveClimate(S); climStatus.textContent = t('Ev,d,med = {v} lx ({src})', { v: fmtN(c.Evdmed, 0), src: c.source === 'manual' ? t('elle girilen') : c.name || t('iklim verisi') }); climStatus.className = 'muted'; }
      catch (err) { climStatus.textContent = err.message; climStatus.className = 'bad'; }
    };
    add(t('Ev,d,med kaynağı'), h('select', { onchange: (e) => { S.climate.source = e.target.value; refreshClimate(); } },
      h('option', { value: 'weather', selected: S.climate.source === 'weather' }, t('İklim verisi (IKLIMVERISI)')),
      h('option', { value: 'manual', selected: S.climate.source === 'manual' }, t('Elle girilen değer'))));
    add(t('Elle Ev,d,med [lx]'), h('input', { value: S.climate.manual, oninput: (e) => { S.climate.manual = e.target.value; refreshClimate(); } }));
    add(t('İklim durumu'), climStatus);
    // gösterim
    add(t('Gösterim birimi'), sel('unit', Object.fromEntries(Object.entries(UNITS).map(([k, v]) => [k, t(v)]))));
    add(t('Renk paleti'), sel('palette', PALETTE_LABELS));
    add(t('Ölçek üst sınırı (0: otomatik)'), num('scaleMax', { min: '0', step: 'any' }));
    add(t('Renk kademesi (0: sürekli)'), num('steps', { min: '0', max: '20', step: '1' }));
    add(t('Eş-DF düzeyleri (boş: otomatik; ör. 1; 2; 5)'), h('input', { value: S.iso, oninput: (e) => { S.iso = e.target.value; } }));
    add(t('Alan payı eşikleri [%] (ör. 1; 2; 3)'), h('input', { value: S.thresholds.join('; '), oninput: (e) => { const v = parseLevels(e.target.value); if (v.length) S.thresholds = v.slice(0, 8); } }));
    const roomBox = h('div', {}, ...rooms.map((r) => h('label', { style: 'display:block' },
      h('input', { type: 'checkbox', checked: !S.rooms[String(r.id)]?.skip, onchange: (e) => { if (e.target.checked) delete S.rooms[String(r.id)]; else S.rooms[String(r.id)] = { skip: true }; } }),
      ' ' + t('{name} — pencere {n}', { name: r.name, n: (r.openings || []).filter((o) => o.kind === 'window').length }))));
    add(t('Odalar'), roomBox);
    const bar = h('progress', { max: '1', value: '0', style: 'width:100%' });
    const status = h('div', { class: 'muted' }, t('“Hesapla”ya basın. Hesap yereldir; çizim verisi makineden çıkmaz.'));
    const out = h('div', { class: 'result' });
    const btnRun = h('button', { class: 'btn primary', type: 'button', onclick: () => run() }, t('Hesapla'));
    const btnCancel = h('button', { class: 'btn', type: 'button', disabled: true, onclick: () => { for (const c of cancels.splice(0)) { try { c(); } catch { /* yok say */ } } } }, t('İptal'));
    const btnColor = h('button', { class: 'btn', type: 'button', onclick: () => draw({ color: true, iso: false }) }, t('Yanlış renk çiz'));
    const btnIso = h('button', { class: 'btn', type: 'button', onclick: () => draw({ color: false, iso: true }) }, t('Eş-DF eğrileri çiz'));
    const btnPdf = h('button', { class: 'btn', type: 'button', onclick: () => exportReport('pdf') }, t('Rapor (PDF)'));
    const btnCsv = h('button', { class: 'btn', type: 'button', onclick: () => exportReport('csv') }, 'CSV');
    const render = () => {
      const m = resultMap(doc), byId = roomsById(doc);
      const rows = [...m.values()].map((r) => {
        const st = staleReason(r, byId, S);
        return h('tr', {}, h('td', {}, r.roomName), h('td', {}, t(engineById(r.engine)?.label || r.engine)), h('td', {}, String(r.stats.count)),
          h('td', {}, fmtN(r.stats.mean)), h('td', {}, fmtN(r.stats.median)), h('td', {}, fmtN(r.stats.min)), h('td', {}, fmtN(r.stats.uniformity)),
          h('td', {}, fmtN(r.avg)), h('td', {}, S.thresholds.map((th) => (r.stats.above?.[th] != null ? `≥${th}: ${fmtN(100 * r.stats.above[th], 0)}%` : '')).filter(Boolean).join(' ')),
          h('td', st ? { class: 'bad' } : {}, st ? t('bayat: {reason}', { reason: t(st) }) : r.at));
      });
      out.replaceChildren(rows.length
        ? h('table', { class: 'tbl', style: 'font-size:12px' },
          h('tr', {}, ...[t('Oda'), t('Motor'), t('Nokta'), t('DF ort. %'), t('DF ortanca %'), t('DF min %'), t('min/ort'), t('Littlefair ort. %'), t('Alan payı'), t('Durum')].map((x) => h('th', {}, x))), ...rows)
        : h('div', { class: 'muted' }, t('Henüz gün ışığı sonucu yok.')));
    };
    const run = async () => {
      if (busy) return;
      const list = rooms.filter((r) => !S.rooms[String(r.id)]?.skip);
      if (!list.length) { H.toast(t('Oda seçin'), true); return; }
      const eng = engineById(S.engine);
      if (!eng) { status.textContent = t('Gün ışığı motoru bulunamadı: {id}', { id: S.engine }); status.className = 'bad'; return; }
      let climate = null;
      if (eng.needsClimate) { try { climate = resolveClimate(S); } catch (err) { status.textContent = err.message; status.className = 'bad'; return; } }
      busy = true; btnRun.disabled = true; btnCancel.disabled = false; status.className = 'muted';
      save();
      const m = resultMap(doc);
      const warns = [];
      try {
        for (let i = 0; i < list.length; i++) {
          const room = list[i];
          status.textContent = t('{name}: hesaplanıyor ({i}/{n})…', { name: room.name, i: i + 1, n: list.length });
          const r = await computeRoom(room, S, {
            engine: eng, climate,
            onCancel: (fn) => cancels.push(fn),
            onProgress: (done, total) => { bar.value = String((i + (total > 0 ? done / total : 0)) / list.length); },
          });
          cancels.length = 0;
          m.set(r.roomId, r);
          for (const w of r.warnings) warns.push(`${room.name}: ${w}`);
        }
        bar.value = '1';
        status.textContent = tn('{n} oda hesaplandı.', '{n} oda hesaplandı.', list.length, { n: list.length }) + (warns.length ? ' ' + warns.slice(0, 6).join(' · ') : '');
        doc.dirty = true;
        save();
      } catch (err) {
        status.textContent = err.name === 'AbortError' ? t('İptal edildi') : t('Hata: {message}', { message: err.i18nKey ? t(err.i18nKey, err.i18nParams) : err.message });
        status.className = err.name === 'AbortError' ? 'muted' : 'bad';
      } finally {
        busy = false; btnRun.disabled = false; btnCancel.disabled = true; cancels.length = 0;
        render();
      }
    };
    const draw = (o) => {
      const list = [...resultMap(doc).values()];
      if (!list.length) { H.toast(t('Çizilecek sonuç yok — önce hesaplayın'), true); return; }
      let ents;
      try { ents = drawingEntities(list, S, { toM: toMOf(H), ...o }); } catch (err) { status.textContent = err.message; status.className = 'bad'; return; }
      if (!ents.length) { H.toast(t('Çizilecek nesne yok (eş-DF düzeyi aralıkta değil)'), true); return; }
      if (o.color && !doc.layers.has(LAYER_COLOR)) doc.addLayer(LAYER_COLOR, '#7fbfff');
      if (o.iso && !doc.layers.has(LAYER_ISO)) doc.addLayer(LAYER_ISO, '#ffff00');
      doc.addEntities(o.color ? t('Gün ışığı yanlış renk') : t('Eş-DF eğrileri'), ents);
      H.renderLayers?.();
      H.toast(tn('{n} nesne çizildi', '{n} nesne çizildi', ents.length, { n: ents.length }));
    };
    const exportReport = async (kind) => {
      try {
        const M = currentReportModel(doc);
        if (kind === 'csv') await H.saveBlob?.(`${baseName(H)}_gunisigi.csv`, daylightCsv(M), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
        else {
          const bytes = await buildDaylightPdf(M, { fields: true });
          await H.saveBlob?.(`${baseName(H)}_gunisigi_raporu.pdf`, typeof Blob !== 'undefined' ? new Blob([bytes], { type: 'application/pdf' }) : bytes, 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
        }
      } catch (err) { status.textContent = t('Hata: {message}', { message: err.message }); status.className = 'bad'; }
    };
    f.append(h('h2', {}, t('Gün ışığı faktörü (GUNISIGI)')), g, bar, status, out,
      h('p', { class: 'note' }, t('DF, CIE kapalı gökte iç aydınlık düzeyinin engelsiz dış yatay aydınlık düzeyine oranıdır. Sonuçlar tasarım aşaması içindir, sertifikalı değildir. EN 17037 değerlendirmesi ayrı birimdedir.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { for (const c of cancels.splice(0)) { try { c(); } catch { /* yok say */ } } save(); resolve(null); close(); } }, t('Kapat')),
        btnCsv, btnPdf, btnIso, btnColor, btnCancel, btnRun));
    refreshClimate();
    render();
  });
});
registerMenuItem({ label: t('Gün ışığı faktörü — DF ızgarası, yanlış renk, eş-DF, rapor…'), kbd: 'GUNISIGI', run: () => getHost().editor.run('daylight') });

registerCommand(['GUNISIGIRAPOR', 'GÜNIŞIĞIRAPOR', 'DAYLIGHTREPORT'], 'daylightreport');
registerAction('daylightreport', async () => {
  const H = getHost();
  const M = currentReportModel();
  const bytes = await buildDaylightPdf(M, { fields: true });
  await H?.saveBlob?.(`${baseName(H)}_gunisigi_raporu.pdf`, typeof Blob !== 'undefined' ? new Blob([bytes], { type: 'application/pdf' }) : bytes, 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
  return bytes;
});

// test / iç kullanım
export const _internal = { store, resultMap, roomsById, staleReason, computeRoom, roomDaylightGeometry, resolveClimate, currentReportModel, getClient, resetFallback: () => { fallback = null; } };
