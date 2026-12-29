// Dış alan aydınlatması (EN 12464-2) ve ışık kirliliği (CIE 150):
//   DISALAN (OUTDOORAREA)        — seçilen kapalı polyline(lar) dış görev alanı: EN 12464-2 ızgarası, Em / Emin / Uo,
//                                  GR (CIE 112 yöntemi; tüm ızgara gözlemcileri × bakış yönleri), profil denetimi ✓/✗
//   ISIKKIRLILIGI (OBTRUSIVELIGHT) — komşu mülk pencerelerinde Ev, pencereye doğru I, tesisin ULR'si; çevre bölgesi E0–E4
//                                  ve dönem (kısıtlama saatinden önce / sonra) kullanıcı seçer
//   DISKURAL (OUTDOORRULES)      — src/rules/en12464-2.json biçimindeki kural / sınır tablosunun proje kopyası (JSON)
// Hesap kodu: src/light/outdoor.js, src/light/obtrusive.js (saf). Armatür sahnesi YUZEYHESAP ile aynı kuralla
// (src/ext/lightcalc.js buildScene) bütün çizimden kurulur. Belge: docs/features/outdoor.md
// Kalıcılık: parametreler, kayıtlı sonuçlar ve kullanıcı kural tablosu proje eklenti verisinde extData('outdoor') (.vcad);
// çizime yazılan etiketler E-AYD-DIS katmanındaki TEXT / LINE nesneleridir (DXF'e olduğu gibi gider).
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerReportSection, registerLightReportPart, getHost, extData,
} from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import {
  computeOutdoor, outdoorRequirement, validateOutdoorRules, DEFAULT_OUTDOOR_RULES, DEFAULT_OUTDOOR_RULES_JSON, fmtGr,
} from '../light/outdoor.js';
import { computeObtrusive, normalizeObtrusiveRules, validateObtrusiveRules, DEFAULT_OBTRUSIVE, ZONES, PERIODS } from '../light/obtrusive.js';
import { _internal as LC } from './lightcalc.js';
import { uncheckedOf } from '../light/outdoor.js';
import { runNotes } from '../light/runfp.js';
import { hashStr } from '../light/scenes.js';
import { ensureUid } from '../uid.js';
import { freeName, replacedNote, resultKey, writeResults } from '../written.js';
import { kararImi, alanDenetimi } from '../karar.js';
import { linePath } from '../editor.js';
import { sectionVerdict } from '../rules/calcfind.js';
import { t, tOut, N_, numLocale, getLang, getOutLang, tn, tc, tcOut } from '../i18n.js';
import { tData, tName } from '../i18n-data.js';
import { autoNameOut, pctOut, todayIso } from '../i18nout.js';

export const LAYER = 'E-AYD-DIS';
const KEY = 'outdoor';
/** Başlangıç değerleri — PROJE KABULÜDÜR (standart değeri değildir) */
const DEFAULTS = {
  name: '', ref: '', Em: '', Uo: '', GRL: '', Ra: '', RaInst: '', z: 0, slope: 0, az: 0, spacing: 0, rho: 0.2, gr: true, eyeH: 1.5, step: 45,
  useMF: true, values: false, textH: 0.3,
};
const ODEFAULTS = { name: '', zone: 'E2', period: 'once', z0: 1, z1: 2.5, spacing: 0.5, face: 'auto', textH: 0.3 };
export const ASSUME_AREA = N_('Dış alan: yalnız doğrudan bileşen (yansıma, engel ve gölge yok). Izgara EN 12464-1 ile aynı bağıntı (p = 0,2·5^log10(d) ≤ 10 m, hücre en/boy ≤ 2), hesap noktaları hücre merkezleri, kenar bandı yok. Em bakım değeridir (FOTOMETRİ bakım faktörü uygulanır). GR = 27 + 24·log10(Lvl / Lve^0,9) (CIE 112 yöntemi; üs doğrulanmalı); Lvl = 10·Σ E_göz/θ² (θ ≥ 1,5°, θ ≤ 60°), Lve = 0,035·ρ·E_hav/π; gözlemci göz yüksekliği 1,5 m, bakış yatayın 2° altında, gözlemciler hesap ızgarası noktaları, yönler eşit açı adımı. Gereksinim profilleri yalnız KURGUSAL örnektir; gerçek değerler TS EN 12464-2\'den DISKURAL ile girilir.');
export const ASSUME_OBTR = N_('Işık kirliliği (CIE 150): pencere düzleminde (dışa dik) Ev, pencere noktalarına doğru her armatürün ışık şiddeti I (en büyüğü), ULR = yatayın üstüne çıkan akı / armatür akısı (kurulu duruşta, küresel ızgara tümlevi). Değerler yeni durumdadır (MF = 1, en elverişsiz durum); engel / gölge, yansıyan ışık (UFR) ve cephe / tabela parıltısı hesaplanmaz. Çevre bölgesi sınırları programla BOŞ gelir; kullanıcı TS EN 12464-2 / CIE 150\'den DISKURAL ile girer.');

// ---------------------------------------------------------------- saklama

function store() {
  const s = extData(KEY, { params: {}, oparams: {}, runs: [], obtr: [] });
  s.params = s.params && typeof s.params === 'object' ? s.params : {};
  s.oparams = s.oparams && typeof s.oparams === 'object' ? s.oparams : {};
  if (!Array.isArray(s.runs)) s.runs = [];
  if (!Array.isArray(s.obtr)) s.obtr = [];
  for (const [k, v] of Object.entries(DEFAULTS)) if (!(k in s.params)) s.params[k] = v;
  for (const [k, v] of Object.entries(ODEFAULTS)) if (!(k in s.oparams)) s.oparams[k] = v;
  return s;
}
registerExtBlank(KEY, store);
const save = () => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } };
const projData = () => { try { return getHost()?.project?.()?.ext?.[KEY] || null; } catch { return null; } };
/** Etkin kurallar: projede kullanıcı JSON'u varsa o (geçersiz alanlar şablondan), yoksa programla gelen şablon */
export function rulesNow() {
  const j = store().rules;
  return j ? validateOutdoorRules(j).rules : DEFAULT_OUTDOOR_RULES;
}
export function obtrusiveRulesNow() {
  const j = store().rules;
  return j ? normalizeObtrusiveRules(j) : DEFAULT_OBTRUSIVE;
}
const numOr = (v, d) => (v !== '' && v != null && Number.isFinite(+v) ? +v : d);
const fx = (v, d = 1, lang = getLang()) => (Number.isFinite(+v) && v != null ? (+v).toLocaleString(numLocale(lang), { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: false }) : '—');
const fo = (v, d) => fx(v, d, getOutLang()); // çizime yazılan değer: belge dili
const today = () => todayIso();
const modelDoc = (H = getHost()) => H?.modelDoc || H?.doc || null;
const ensureLayer = (doc) => { if (!doc.layers.has(LAYER)) doc.addLayer(LAYER, '#66ccff'); };
const textEnt = (text, x, y, th) => ({ type: 'TEXT', layer: LAYER, colorIndex: 256, text, startPoint: { x, y, z: 0 }, endPoint: { x, y, z: 0 }, textHeight: th, rotation: 0, xScale: 1, halign: 0, valign: 0, styleName: 'Standard' });
const isPoly = (e) => e?.type === 'LWPOLYLINE' || e?.type === 'POLYLINE2D';
const isClosedPoly = (e) => isPoly(e) && (e.flag & 1) && (e.vertices?.length || 0) >= 3;
const photMF = () => { const P = extData('photometry', { params: {} }).params || {}; return numOr(P.MF, 0.8); };

/** Kapalı polyline → planda halka (metre, bulge korunur) */
function loopM(e, toM) {
  return LC.vertsOf(e).map((v) => ({ x: v.x * toM, y: v.y * toM, b: v.b }));
}
function centroidOf(e) {
  const v = LC.vertsOf(e);
  let x = 0, y = 0;
  for (const p of v) { x += p.x; y += p.y; }
  return [x / v.length, y / v.length];
}
/** Sahne (YUZEYHESAP kuralı): bütün çizimdeki armatürler */
function sceneOf(doc, MF) {
  return LC.buildScene(doc, MF);
}

/** Tipi çözülemeyen armatür hesaba katılmadıysa GR, Ev, I ve ULR eksik ışıkla bulunur: sağlanan sınır "kontrol edilemedi" olur, aşım kalır */
const eksikse = (res, skipped) => (skipped > 0 ? { ...res, skipped, ok: res.ok === true ? null : res.ok, checks: res.checks.map((c) => (c.ok === true ? { ...c, ok: null } : c)) } : res);

// ---------------------------------------------------------------- DISALAN çekirdeği

/**
 * Seçilen kapalı polyline'ların dış alan hesabı (diyalogsuz; testler ve diyalog kullanır).
 * @param {{doc}} ed @param {string[]} ids alan polyline kimlikleri @param {object} [over] parametre üzerine yazmaları
 *   (DEFAULTS anahtarları; write: true → çizime yaz + rapora kaydet, tek geri alma adımı)
 * @returns {{rows: {id, name, res, req}[], toM, nLum, MF, warnings, written?: number, removed?: number}}
 */
export function cmdOutdoor(ed, ids, over = {}) {
  const doc = ed.doc;
  const S = store();
  const P = { ...S.params, ...over };
  const items = (ids || []).map((id) => [id, doc.items.get(id)?.e]).filter(([, e]) => isClosedPoly(e));
  if (!items.length) throw new Error(t('Dış alan için kapalı polyline seçin'));
  const MF = P.useMF === false ? 1 : photMF();
  if (!(MF > 0 && MF <= 1)) throw new Error(t('Bakım faktörü 0 < MF ≤ 1 olmalı (FOTOMETRİ)'));
  const KOT = t('Yüzey kotu z [m] / eğim [°] / yükselen yön [°]'), GEREK = t('Gereksinim Em [lx] / Uo / GRL / Ra (boş: profilden)'), GOZ = t('Göz yüksekliği [m] / bakış açısı adımı [°]'), IST = { acik: true, bos: true };
  const bad = alanDenetimi([[P.z, KOT, -1000, 1e4], [P.slope, KOT, 0, 90], [P.az, KOT, -360, 360], [P.spacing, t('Izgara aralığı [m] (0: EN 12464-2 bağıntısı)'), 0, 1000], [P.Em, GEREK, 0, 1e5, IST], [P.Uo, GEREK, 0, 1, IST], [P.GRL, GEREK, 0, 100, IST], [P.Ra, GEREK, 0, 100, IST],
    [P.RaInst, t('Kurulu armatür Ra (boş: Ra gereksinimi kontrol edilemez)'), 0, 100, IST], ...(P.gr !== false ? [[P.rho, t('Alan yansıtması ρ (GR için Lve; proje kabulü)'), 0, 1, IST], [P.eyeH, GOZ, 0, 100, { acik: true }], [P.step, GOZ, 0, 180, { acik: true }]] : [])]);
  if (bad.length) throw new Error([...new Set(bad)].join('; '));
  const { scene, R, toM, ignNote, skipped } = sceneOf(doc, MF);
  const rules = rulesNow();
  const req = outdoorRequirement({ ref: P.ref, Em: P.Em, Uo: P.Uo, GRL: P.GRL, Ra: P.Ra }, rules);
  const warnings = [...(R.issues || [])];
  if (ignNote) warnings.push(ignNote);
  const rows = items.map(([id, e], i) => {
    const name = (P.name || tOut('Dış alan')) + (items.length > 1 ? ` ${i + 1}` : '');
    const res = computeOutdoor({ loops: [loopM(e, toM)], z: numOr(P.z, 0), slope: numOr(P.slope, 0), az: numOr(P.az, 0) }, scene, {
      rules, spacing: numOr(P.spacing, 0), req, rho: numOr(P.rho, NaN), gr: P.gr !== false, eyeH: numOr(P.eyeH, rules.gr.eyeH), step: numOr(P.step, rules.gr.step), Ra: P.RaInst, // kurulu Ra (gereksinim P.Ra → req.Ra)
    });
    return { id, e, name, res: eksikse(res, skipped), req };
  });
  const out = { rows, toM, nLum: scene.length, MF, warnings };
  if (P.write) Object.assign(out, writeOutdoor(doc, rows, toM, P, MF, scene.length));
  return out;
}

// Bayatlama (YUZEYHESAP ile aynı kural): kayıt, armatürlerin, alanın ve kural tablosunun parmak iziyle saklanır
// (fp = "armatürler.alan.kurallar"). İz tutmazsa sonuç aynı girdiyle yeniden hesaplanır; değer ya da karar değiştiyse kayıt bayattır.
const SRC_KEYS = ['ref', 'Em', 'Uo', 'GRL', 'Ra', 'RaInst', 'z', 'slope', 'az', 'spacing', 'rho', 'gr', 'eyeH', 'step', 'useMF'];
const OSRC_KEYS = ['zone', 'period', 'z0', 'z1', 'spacing', 'face'];
const pickP = (P, keys) => Object.fromEntries(keys.map((k) => [k, P[k] ?? '']));
const areaFp = (e, toM) => hashStr(JSON.stringify(loopM(e, toM).map((p) => [p.x, p.y, p.b || 0].map((v) => +(+v).toFixed(6)))));
const rulesFp = (r) => hashStr(JSON.stringify(r));
const yakin = (a, b) => (a == null || b == null ? (a ?? null) === (b ?? null) : Math.abs(a - b) <= 0.005 * Math.max(Math.abs(a), Math.abs(b), 1e-9));

/** Kayıtlar + stale (bayatlık nedeni) ya da unverified (iz taşımayan eski kayıt). tr: tOut (rapor) ya da t (pencere) */
export function checkedRecords(list, doc = modelDoc(), tr = tOut) {
  if (!Array.isArray(list) || !list.length) return [];
  if (!doc?.items) return list;
  const memo = {}, once = (k, fn) => (k in memo ? memo[k] : (memo[k] = fn()));
  return list.map((r) => {
    if (!r?.fp || !r.src?.P) return { ...r, unverified: true };
    const { P, lines, uid } = r.src, old = String(r.fp).split('.'), stale = (x) => ({ ...r, stale: x });
    try {
      let id = null;
      if (!lines) { for (const [k, it] of doc.items) if (it.e?.uid === uid && isClosedPoly(it.e)) { id = k; break; } if (id == null) return stale(tr('hesap alanı değişti')); }
      const MF = lines || P.useMF === false ? 1 : photMF();
      const now = [once(`s${MF}`, () => LC.sceneFp(sceneOf(doc, MF).scene, MF)), lines ? old[1] : areaFp(doc.items.get(id).e, getHost().unitMm() / 1000), rulesFp(lines ? obtrusiveRulesNow() : rulesNow())];
      const mf = !lines && Math.abs(MF - r.MF) > 1e-9;
      if (!mf && now.every((x, i) => x === old[i])) return r;
      let x;
      if (lines) x = obtrRecord(cmdObtrusive({ doc }, lines, { ...P, write: false }), P);
      else { const o = cmdOutdoor({ doc }, [id], { ...P, write: false }); x = runRecord(o.rows[0], P, o.MF, o.nLum, o.toM); }
      const same = (lines ? ['Ev', 'I', 'ULR'] : ['Em', 'Emin', 'Emax', 'GR']).every((k) => yakin(r[k], x[k])) && r.ok === x.ok && JSON.stringify((r.checks || []).map((c) => [c.key, c.ok])) === JSON.stringify(x.checks.map((c) => [c.key, c.ok]));
      if (same) return r;
      return stale([now[0] !== old[0] && tr('armatürler değişti'), now[1] !== old[1] && tr('hesap alanı değişti'), mf && tr('bakım faktörü değişti'), now[2] !== old[2] && tr('gereksinim değişti')].filter(Boolean).join(', '));
    } catch { return stale(tr('armatürler değişti')); }
  });
}

function runRecord(row, P, MF, nLum, toM) {
  const r = row.res, st = r.stats, g = r.gr;
  return {
    name: row.name, date: today(), ...(r.skipped ? { skipped: r.skipped } : {}), ref: row.req.ref, sample: row.req.sample, area: r.area, n: st.n, su: r.grid.su, sv: r.grid.sv, p: r.grid.p,
    Em: st.Em, Emin: st.Emin, Emax: st.Emax, Uo: st.Uo, g2: st.g2, Ehav: r.Ehav, rho: numOr(P.rho, null), MF, nLum,
    GR: g && Number.isFinite(g.max.GR) ? g.max.GR : null, GRaz: g ? g.max.az : null, GRobs: g ? { x: g.max.obs.x / toM, y: g.max.obs.y / toM } : null, Lve: g ? g.Lve : null, exp: g ? g.exp : null,
    req: { Em: row.req.Em, Uo: row.req.Uo, GRL: row.req.GRL, Ra: row.req.Ra },
    checks: r.checks.map((c) => ({ key: c.key, value: c.value, limit: c.limit, op: c.op, ok: c.ok })), ok: r.ok, warnings: r.warnings.slice(0, 6),
    src: { uid: row.e.uid || null, P: pickP(P, SRC_KEYS) },
  };
}

function writeOutdoor(doc, rows, toM, P, MF, nLum) {
  const S = store();
  const th = (+P.textH > 0 ? +P.textH : 0.3) / toM;
  const groups = [];
  for (const row of rows) {
    const ents = [];
    groups.push({ keys: [resultKey('disalan', ensureUid(row.e))], ents });
    const r = row.res, st = r.stats;
    const [cx, cy] = centroidOf(row.e);
    const lines = [
      row.name,
      `Em ${fo(st.Em, 1)} lx  Emin ${fo(st.Emin, 1)} lx  Uo ${fo(st.Uo, 2)}`,
      r.gr ? `GR ${fmtGr(r.gr.max.GR)}${row.req.GRL != null ? ` (GRL ${fo(row.req.GRL, 0)})` : ''}` : 'GR —',
      r.ok == null ? (r.checks.length ? tOut('EN 12464-2 profili: kontrol edilemedi (eksik: {list})', { list: uncheckedOf(r.checks).join(', ') }) : tOut('Denetim: —')) : r.ok ? tOut('EN 12464-2 profili: uygun') : tOut('EN 12464-2 profili: UYGUN DEĞİL'),
    ];
    lines.forEach((tt, k) => ents.push(textEnt(tt, cx, cy - k * th * 1.6, th)));
    if (P.values) {
      const vh = th * 0.6;
      r.grid.pts.forEach((p, k) => ents.push(textEnt(fo(r.values[k], 0), p.x / toM, p.y / toM, vh)));
    }
    if (r.gr) {
      const o = r.gr.max.obs, a = (r.gr.max.az * Math.PI) / 180, x = o.x / toM, y = o.y / toM;
      ents.push({ type: 'CIRCLE', layer: LAYER, colorIndex: 256, center: { x, y, z: 0 }, radius: th * 0.6 });
      ents.push({ type: 'LINE', layer: LAYER, colorIndex: 256, startPoint: { x, y, z: 0 }, endPoint: { x: x + Math.cos(a) * th * 4, y: y + Math.sin(a) * th * 4, z: 0 } });
    }
  }
  ensureLayer(doc);
  const { ids, removed } = writeResults(doc, t('Dış alan: {v}', { v: rows.map((r) => r.name).join(', ') }), groups);
  try { getHost()?.renderLayers?.(); } catch { /* yok say */ }
  const fpL = LC.sceneFp(sceneOf(doc, MF).scene, MF);
  for (const row of rows) {
    const rec = runRecord(row, P, MF, nLum, toM);
    rec.fp = [fpL, areaFp(row.e, toM), rulesFp(rulesNow())].join('.');
    S.runs = S.runs.filter((x) => x.name !== rec.name).concat(rec);
  }
  save();
  return { written: ids.length, removed };
}

// ---------------------------------------------------------------- ISIKKIRLILIGI çekirdeği

/** Seçimdeki pencere çizgileri: LINE ya da iki+ köşeli açık polyline (ilk iki köşe) → [[x,y],[x,y]] (çizim birimi) */
export function windowLinesOf(doc, ids) {
  const out = [];
  for (const id of ids || []) {
    const e = doc.items.get(id)?.e;
    if (!e) continue;
    if (e.type === 'LINE') out.push([[e.startPoint.x, e.startPoint.y], [e.endPoint.x, e.endPoint.y]]);
    else if (isPoly(e) && !(e.flag & 1) && (e.vertices?.length || 0) >= 2) { const g = LC.geomOf(e); if (g.line) out.push(g.line); }
  }
  return out;
}

/**
 * Işık kirliliği denetimi (diyalogsuz). lines: pencere doğruları (çizim birimi) [[x0,y0],[x1,y1]][]
 * over: ODEFAULTS anahtarları (zone, period, z0, z1, spacing, face, name, textH) + write
 */
export function cmdObtrusive(ed, lines, over = {}) {
  const doc = ed.doc;
  const S = store();
  const P = { ...S.oparams, ...over };
  if (!ZONES.includes(P.zone)) throw new Error(t('Çevre bölgesi {ZONES} olmalı', { ZONES: ZONES.join(' / ') }));
  const KOT = t('Pencere alt / üst kotu [m]'), bad = alanDenetimi([[P.z0, KOT, -100, 1000], [P.z1, KOT, -100, 1000], [P.spacing, t('Pencere ızgara aralığı [m]'), 0, 100, { acik: true }]]);
  if (bad.length) throw new Error([...new Set(bad)].join('; '));
  const z0 = numOr(P.z0, 1), z1 = numOr(P.z1, 2.5);
  if (!(z1 > z0)) throw new Error(t('Pencere üst kotu alt kotundan büyük olmalı'));
  const { scene, R, toM, ignNote, skipped } = sceneOf(doc, 1);
  lines = (lines || []).filter(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]) * toM > 1e-6); // sıfır boylu çizgi pencere değildir; çizime yazılan sonuç kendi çizgisinde kalır
  const windows = lines.map(([a, b], i) => ({ p0: [a[0] * toM, a[1] * toM], p1: [b[0] * toM, b[1] * toM], z0, z1, face: P.face || 'auto', name: `${P.name || tcOut('bina', 'Pencere')} ${i + 1}` }));
  const rules = obtrusiveRulesNow();
  const res = eksikse(computeObtrusive(scene, { windows, zone: P.zone, period: P.period, rules, spacing: numOr(P.spacing, 0.5) }), skipped);
  const warnings = [...res.warnings, ...(R.issues || [])];
  if (ignNote) warnings.push(ignNote);
  const out = { res, lines, toM, nLum: scene.length, warnings };
  if (P.write) out.written = writeObtrusive(doc, out, P);
  return out;
}

function obtrRecord(out, P) {
  const r = out.res, toM = out.toM;
  return {
    name: P.name || freeName(store().obtr, (v) => tOut('Işık kirliliği {v}', { v })), date: today(), ...(r.skipped ? { skipped: r.skipped } : {}), zone: r.zone.code, zoneName: r.zone.name, period: r.zone.period,
    limits: { Ev: r.zone.Ev, I: r.zone.I, ULR: r.zone.ULR }, Ev: Number.isFinite(r.Ev) ? r.Ev : null, I: Number.isFinite(r.I) ? r.I : null, ULR: r.ulr.ULR,
    up: r.ulr.up, total: r.ulr.total, nLum: out.nLum, z: [numOr(P.z0, 1), numOr(P.z1, 2.5)],
    windows: r.windows.map((w) => ({ name: w.name, EvMax: w.EvMax, EvAvg: w.EvAvg, Imax: w.Imax, lum: w.Ilum?.name || w.Ilum?.typeId || '', at: w.at ? { x: w.at.x / toM, y: w.at.y / toM, z: w.at.z } : null, ok: w.checks.some((c) => c.ok === false) ? false : w.checks.length && w.checks.every((c) => c.ok === true) ? true : null })),
    checks: r.checks.map((c) => ({ key: c.key, value: c.value, limit: c.limit, ok: c.ok })), ok: r.ok, warnings: out.warnings.slice(0, 6),
    src: { lines: out.lines, P: pickP(P, OSRC_KEYS) },
  };
}

function writeObtrusive(doc, out, P) {
  const S = store();
  const th = (+P.textH > 0 ? +P.textH : 0.3) / out.toM;
  const ents = [];
  out.res.windows.forEach((w, i) => {
    const [a, b] = out.lines[i];
    ents.push({ type: 'LINE', layer: LAYER, colorIndex: 256, startPoint: { x: a[0], y: a[1], z: 0 }, endPoint: { x: b[0], y: b[1], z: 0 } });
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    ents.push(textEnt(`${w.name}: Ev ${fo(w.EvMax, 2)} lx · I ${fo(w.Imax, 0)} cd`, mx + th, my + th, th));
  });
  const rec = obtrRecord(out, P);
  rec.fp = [LC.sceneFp(sceneOf(doc, 1).scene, 1), '', rulesFp(obtrusiveRulesNow())].join('.');
  if (out.lines.length) {
    const [a] = out.lines[0];
    ents.push(textEnt(`${rec.zone} (${PERIODS[rec.period]}) · ULR ${pctOut(fo(rec.ULR * 100, 2))}${rec.ok == null ? (rec.checks.some((c) => c.limit != null) ? tOut(' · kontrol edilemedi') : '') : rec.ok ? tOut(' · uygun') : tOut(' · UYGUN DEĞİL')}`, a[0] + th, a[1] - th * 2, th));
  }
  if (ents.length) {
    ensureLayer(doc);
    out.removed = writeResults(doc, t('Işık kirliliği: {name}', { name: rec.name }), [{ keys: [resultKey('isikkir', rec.name), resultKey('isikkir', out.lines)], ents }]).removed;
    try { getHost()?.renderLayers?.(); } catch { /* yok say */ }
  }
  S.obtr = S.obtr.filter((x) => x.name !== rec.name).concat(rec);
  save();
  return ents.length;
}

// ---------------------------------------------------------------- DISALAN komutu

registerCommand(['DISALAN', 'DIŞALAN', 'DISALANHESAP', 'OUTDOORAREA', 'OUTDOOR'], 'outdoorarea');
registerAction('outdoorarea', (ed, app) => {
  if (app?.inLayout) { app.message(t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  const ids = [...ed.sel].filter((id) => isClosedPoly(ed.doc.items.get(id)?.e));
  if (!ids.length) { app?.message?.(t('Dış alan sınırı olarak kapalı polyline(lar) seçip DISALAN yazın'), true); return; }
  openAreaDialog(ed, ids);
}, { needsSel: true });
registerMenuItem({ label: t('Dış alan aydınlatması — EN 12464-2 + GR…'), kbd: 'DISALAN', run: () => getHost().editor.run('outdoorarea') });

function openAreaDialog(ed, ids) {
  const H = getHost(), { h } = H;
  const S = store(), P = S.params;
  const rules = rulesNow();
  if (!P.name) P.name = freeName(S.runs, (v) => tOut('Dış alan {v}', { v }));
  let last = null;
  H.openDlg((f, resolve, close) => {
    const out = h('div', { class: 'result' }, tn('{n} alan seçildi. “Hesapla”ya basın.', ids.length));
    const num = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(P[k] ?? ''), ...a, oninput: (e) => { P[k] = e.target.value === '' ? '' : +e.target.value; last = null; } });
    const chk = (k) => h('input', { type: 'checkbox', checked: P[k] !== false && !!P[k], onchange: (e) => { P[k] = e.target.checked; last = null; } });
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 280px 1fr' });
    const add = (l, el) => g.append(h('label', {}, l), el);
    add(t('Ad (rapor)'), h('input', { value: P.name, oninput: (e) => { P.name = e.target.value; } }));
    add(t('Görev profili (DISKURAL tablosu)'), h('select', { onchange: (e) => { P.ref = e.target.value; last = null; } },
      h('option', { value: '', selected: !P.ref }, t('— elle gereksinim —')),
      ...rules.profiles.map((p) => h('option', { value: p.ref, selected: P.ref === p.ref }, `${p.ref} — ${tName(p.name)}${p.sample ? t(' (KURGUSAL)') : ''}`))));
    add(t('Gereksinim Em [lx] / Uo / GRL / Ra (boş: profilden)'), h('span', { style: 'display:flex;gap:4px' }, num('Em', { style: 'width:70px', placeholder: 'Em' }), num('Uo', { style: 'width:60px', placeholder: 'Uo' }), num('GRL', { style: 'width:60px', placeholder: 'GRL' }), num('Ra', { style: 'width:60px', placeholder: 'Ra' })));
    add(t('Kurulu armatür Ra (boş: Ra gereksinimi kontrol edilemez)'), num('RaInst', { min: '0', max: '100', style: 'width:70px', placeholder: 'Ra' }));
    add(t('Yüzey kotu z [m] / eğim [°] / yükselen yön [°]'), h('span', { style: 'display:flex;gap:4px' }, num('z', { style: 'width:70px' }), num('slope', { style: 'width:60px' }), num('az', { style: 'width:60px' })));
    add(t('Izgara aralığı [m] (0: EN 12464-2 bağıntısı)'), num('spacing', { min: '0' }));
    add(t('Alan yansıtması ρ (GR için Lve; proje kabulü)'), num('rho', { min: '0', max: '1', step: '0.05' }));
    add(t('GR hesapla'), chk('gr'));
    add(t('Göz yüksekliği [m] / bakış açısı adımı [°]'), h('span', { style: 'display:flex;gap:4px' }, num('eyeH', { style: 'width:70px', min: '0' }), num('step', { style: 'width:70px', min: '1' })));
    add(t('FOTOMETRİ bakım faktörünü uygula (bakım değeri Em)'), chk('useMF'));
    add(t('Nokta değerlerini çizime yaz'), chk('values'));
    add(t('Yazı yüksekliği [m]'), num('textH', { min: '0', step: '0.05' }));
    const calc = () => {
      try {
        save();
        last = cmdOutdoor(ed, ids, {});
        out.replaceChildren(
          h('div', {}, t('{nLum} armatür, MF {MF}', { nLum: last.nLum, MF: fx(last.MF, 2) })),
          h('table', { class: 'tbl', style: 'font-size:12px' },
            h('tr', {}, ...[t('Alan'), 'A m²', t('Izgara'), 'Em lx', 'Emin', 'Uo', t('GR maks'), t('Sonuç')].map((tt) => h('th', {}, tt))),
            ...last.rows.map((row) => { const r = row.res, st = r.stats; return h('tr', {}, h('td', {}, row.name), h('td', {}, fx(r.area, 1)), h('td', {}, `${r.grid.nu}×${r.grid.nv} (${fx(r.grid.su, 2)}×${fx(r.grid.sv, 2)} m)`),
              h('td', {}, fx(st.Em, 1)), h('td', {}, fx(st.Emin, 1)), h('td', {}, fx(st.Uo, 2)), h('td', {}, r.gr ? `${fmtGr(r.gr.max.GR)} (${fx(r.gr.max.az, 0)}°)` : '—'),
              h('td', { class: r.ok === false ? 'bad' : '' }, r.ok == null ? (r.checks.length ? t('? kontrol edilemedi (eksik: {list})', { list: uncheckedOf(r.checks).join(', ') }) : '—') : r.ok ? `✓ ${t('uygun')}` : t('✗ uygun değil'))); })),
          ...last.rows.flatMap((row) => row.res.checks.map((c) => h('div', { class: c.ok === false ? 'bad' : 'muted' }, `${row.name}: ${c.label} ${c.value == null ? '—' : fx(c.value, c.key === 'Uo' ? 2 : 1)} ${c.op} ${fx(c.limit, c.key === 'Uo' ? 2 : 0)} ${kararImi(c.ok)}`))),
          ...[...new Set([...last.warnings, ...last.rows.flatMap((r) => r.res.warnings)])].slice(0, 8).map((w) => h('div', { class: 'bad' }, '⚠ ' + w)));
        return true;
      } catch (err) { last = null; out.replaceChildren(h('div', { class: 'bad' }, err.message)); return false; }
    };
    const write = () => {
      try {
        const r = cmdOutdoor(ed, ids, { write: true });
        H.toast(tn('Dış alan: {n} alan, {written} nesne {LAYER} katmanına yazıldı; sonuç rapora kaydedildi', r.rows.length, { written: r.written, LAYER }) + replacedNote(r.removed));
        P.name = '';
        save();
        resolve(r); close();
      } catch (err) { out.replaceChildren(h('div', { class: 'bad' }, err.message)); }
    };
    f.append(h('h2', {}, t('Dış alan aydınlatması — EN 12464-2 + GR')), g, out,
      h('p', { class: 'note' }, t(ASSUME_AREA)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { save(); resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn', type: 'button', onclick: calc }, t('Hesapla')),
        h('button', { class: 'btn primary', type: 'button', onclick: write }, t('Çizime yaz ve rapora kaydet'))));
    void last;
  });
}

// ---------------------------------------------------------------- ISIKKIRLILIGI komutu

let pendingWin = null; // [[p0, p1], ...] çizim birimi
registerCommand(['ISIKKIRLILIGI', 'IŞIKKİRLİLİĞİ', 'ISIKKIRLILIK', 'OBTRUSIVELIGHT', 'LIGHTPOLLUTION'], 'obtrusive');
registerAction('obtrusive', (ed, app) => {
  if (app?.inLayout) { app.message(t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  const lines = windowLinesOf(ed.doc, [...(ed.sel || [])]);
  if (lines.length) { openObtrusiveDialog(ed, lines); return; }
  pendingWin = [];
  ed.run('obtrusive_pick');
});
registerTool('obtrusive_pick', (ed) => {
  let p0 = null;
  return {
    prompt: t('ISIKKIRLILIGI — Pencerenin ilk ucu (Enter: pencere girmeden yalnız ULR)'),
    onPoint(p) {
      if (!pendingWin) pendingWin = [];
      if (!p0) { p0 = [p[0], p[1]]; ed.setPrompt(t('ISIKKIRLILIGI — Pencerenin ikinci ucu')); return; }
      pendingWin.push([p0, [p[0], p[1]]]);
      p0 = null;
      ed.setPrompt(tn('ISIKKIRLILIGI — {n} pencere; sonraki pencerenin ilk ucu (Enter: hesap)', pendingWin.length));
    },
    finish() {
      const lines = pendingWin || [];
      pendingWin = null;
      ed.finishTool();
      openObtrusiveDialog(ed, lines);
    },
    preview(ctx, r, cur) {
      for (const [a, b] of pendingWin || []) linePath(ctx, r, [a, b]);
      if (p0 && cur) linePath(ctx, r, [p0, [cur[0], cur[1]]]);
    },
  };
});
registerMenuItem({ label: t('Işık kirliliği — CIE 150 pencere Ev / I / ULR…'), kbd: 'ISIKKIRLILIGI', run: () => getHost().editor.run('obtrusive') });

function openObtrusiveDialog(ed, lines) {
  const H = getHost(), { h } = H;
  const S = store(), P = S.oparams;
  const rules = obtrusiveRulesNow();
  if (!P.name) P.name = freeName(S.obtr, (v) => tOut('Işık kirliliği {v}', { v }));
  H.openDlg((f, resolve, close) => {
    const out = h('div', { class: 'result' }, tn('{n} pencere. “Hesapla”ya basın.', lines.length));
    const num = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(P[k] ?? ''), ...a, oninput: (e) => { P[k] = e.target.value === '' ? '' : +e.target.value; } });
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 280px 1fr' });
    const add = (l, el) => g.append(h('label', {}, l), el);
    add(t('Ad (rapor)'), h('input', { value: P.name, oninput: (e) => { P.name = e.target.value; } }));
    add(t('Çevre bölgesi (kullanıcı seçer)'), h('select', { onchange: (e) => { P.zone = e.target.value; } },
      ...ZONES.map((z) => h('option', { value: z, selected: P.zone === z }, `${z} — ${tData(rules.zones.get(z)?.name) || z}`))));
    add(t('Dönem'), h('select', { onchange: (e) => { P.period = e.target.value; } },
      ...Object.entries(PERIODS).map(([k, l]) => h('option', { value: k, selected: P.period === k }, l))));
    add(t('Pencere alt / üst kotu [m]'), h('span', { style: 'display:flex;gap:4px' }, num('z0', { style: 'width:70px' }), num('z1', { style: 'width:70px' })));
    add(t('Pencere ızgara aralığı [m]'), num('spacing', { min: '0.05' }));
    add(t('Pencere yüzü'), h('select', { onchange: (e) => { P.face = e.target.value; } },
      ...[['auto', t('otomatik (armatürlere bakan yüz)')], ['right', t('çizginin sağı')], ['left', t('çizginin solu')]].map(([k, l]) => h('option', { value: k, selected: P.face === k }, l))));
    add(t('Yazı yüksekliği [m]'), num('textH', { min: '0', step: '0.05' }));
    const calc = () => {
      try {
        save();
        const r = cmdObtrusive(ed, lines, {});
        const z = r.res.zone;
        out.replaceChildren(
          h('div', {}, t('{nLum} armatür (MF = 1); bölge {code} — {name}, {v}', { nLum: r.nLum, code: z.code, name: tData(z.name), v: PERIODS[z.period] })),
          h('table', { class: 'tbl', style: 'font-size:12px' },
            h('tr', {}, ...[tc('bina', 'Pencere'), t('Ev maks lx'), t('Ev ort lx'), t('I maks cd'), t('Armatür')].map((tt) => h('th', {}, tt))),
            ...r.res.windows.map((w) => h('tr', {}, h('td', {}, w.name), h('td', {}, fx(w.EvMax, 2)), h('td', {}, fx(w.EvAvg, 2)), h('td', {}, fx(w.Imax, 0)), h('td', {}, w.Ilum?.name || w.Ilum?.typeId || '—')))),
          h('div', {}, t('ULR %{v} (yukarı {up} / toplam {total} lm)', { v: fx(r.res.ulr.ULR * 100, 2), up: fx(r.res.ulr.up, 0), total: fx(r.res.ulr.total, 0) })),
          ...r.res.checks.map((c) => h('div', { class: c.ok === false ? 'bad' : 'muted' }, `${c.label}: ${c.value == null ? '—' : fx(c.key === 'ULR' ? c.value * 100 : c.value, 2)}${c.key === 'ULR' ? ' %' : ''} ≤ ${c.limit == null ? t('sınır yok') : fx(c.key === 'ULR' ? c.limit * 100 : c.limit, 2)} ${kararImi(c.ok)}`)),
          ...r.warnings.slice(0, 6).map((w) => h('div', { class: 'bad' }, '⚠ ' + w)));
        return true;
      } catch (err) { out.replaceChildren(h('div', { class: 'bad' }, err.message)); return false; }
    };
    const write = () => {
      try {
        const r = cmdObtrusive(ed, lines, { write: true });
        H.toast(t('Işık kirliliği: {written} nesne {LAYER} katmanına yazıldı; sonuç rapora kaydedildi', { written: r.written, LAYER }) + replacedNote(r.removed));
        P.name = '';
        save();
        resolve(r); close();
      } catch (err) { out.replaceChildren(h('div', { class: 'bad' }, err.message)); }
    };
    f.append(h('h2', {}, t('Işık kirliliği — rahatsız edici ışık (CIE 150)')), g, out,
      h('p', { class: 'note' }, t(ASSUME_OBTR)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { save(); resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn', type: 'button', onclick: calc }, t('Hesapla')),
        h('button', { class: 'btn primary', type: 'button', onclick: write }, t('Çizime yaz ve rapora kaydet'))));
  });
}

// ---------------------------------------------------------------- DISKURAL (kural tablosu)

/** Kural JSON'unun tam denetimi (dış alan + ışık kirliliği bölümleri) */
export function validateAllRules(json) {
  const a = validateOutdoorRules(json);
  return { rules: a.rules, obtrusive: normalizeObtrusiveRules(json), errors: [...a.errors, ...validateObtrusiveRules(json)] };
}
/** Kullanıcı kural tablosunu projeye kaydeder (geçersizse hata fırlatır); null → şablona dön */
export function setRules(json) {
  const S = store();
  if (json == null) { delete S.rules; save(); return; }
  const { errors } = validateAllRules(json);
  if (errors.length) throw new Error(errors.join('; '));
  S.rules = json;
  save();
}

registerCommand(['DISKURAL', 'DIŞKURAL', 'EN12464-2', 'EN124642', 'OUTDOORRULES'], 'outdoorrules');
registerAction('outdoorrules', () => {
  const H = getHost(), { h } = H;
  const S = store();
  H.openDlg((f, resolve, close) => {
    const ta = h('textarea', { style: 'width:100%;height:360px;font-family:monospace;font-size:12px', spellcheck: false });
    ta.value = JSON.stringify(S.rules || DEFAULT_OUTDOOR_RULES_JSON, null, 2);
    const msg = h('div', { class: 'result' });
    const check = () => {
      let j;
      try { j = JSON.parse(ta.value); } catch (err) { msg.replaceChildren(h('div', { class: 'bad' }, t('JSON okunamadı: {message}', { message: err.message }))); return null; }
      const { rules, obtrusive, errors } = validateAllRules(j);
      const nz = [...obtrusive.zones.values()].filter((z) => z.ULR != null || z.Ev.once != null || z.I.once != null).length;
      msg.replaceChildren(errors.length ? h('div', { class: 'bad' }, errors.join('; '))
        : h('div', {}, tn('Geçerli · {n} profil · GR üssü {exp}{v} · sınır girilmiş bölge {nz}/5 · {v2} · {v3}', rules.profiles.length, { exp: rules.gr.exp, v: rules.gr.expVerified ? '' : t(' (doğrulanmamış)'), nz, v2: rules.verified ? t('dış alan doğrulandı') : t('dış alan DOĞRULANMAMIŞ'), v3: obtrusive.verified ? t('ışık kirliliği doğrulandı') : t('ışık kirliliği DOĞRULANMAMIŞ') })));
      return errors.length ? null : j;
    };
    f.append(h('h2', {}, t('EN 12464-2 / CIE 150 kural tablosu (dış alan, ışık kirliliği)')), ta, msg,
      h('p', { class: 'note' }, t('Programla gelen tabloda görev profilleri KURGUSAL örnektir ve çevre bölgesi sınırları boştur (null: denetim yapılmaz). Değerleri lisanslı TS EN 12464-2 / CIE 150 nüshasından girip "dogrulandi": true yapın. Tablo proje verisinde (.vcad) tutulur.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn', type: 'button', onclick: check }, t('Doğrula')),
        h('button', { class: 'btn', type: 'button', onclick: () => { ta.value = JSON.stringify(DEFAULT_OUTDOOR_RULES_JSON, null, 2); check(); } }, t('Şablona dön')),
        h('button', { class: 'btn', type: 'button', onclick: () => H.saveBlob?.('en12464-2-kurallar.json', ta.value, 'application/json', [{ name: 'JSON', extensions: ['json'] }]) }, t('JSON dışa aktar')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { const j = check(); if (!j) return; setRules(j); H.toast(t('Dış alan kural tablosu projeye kaydedildi')); resolve(true); close(); } }, t('Projeye kaydet'))));
    check();
  });
});
registerMenuItem({ label: t('EN 12464-2 / CIE 150 kural tablosu (JSON)…'), kbd: 'DISKURAL', run: () => getHost().editor.run('outdoorrules') });

// ---------------------------------------------------------------- rapor

const fr = (v, d = 1) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d }));
/** Karar, kayıttaki denetim satırlarından yeniden kurulur (eski kayıtlarda denetlenmemiş Ra ile "uygun" yazılmış olabilir): true | false | null (denetlenemedi) | undefined (sınır yok) */
const karar = (r) => {
  const cs = Array.isArray(r.checks) ? r.checks : [];
  if (r.ok === false || cs.some((c) => c.ok === false)) return false;
  if (!cs.some((c) => c.limit != null)) return r.ok ? true : undefined;
  return cs.every((c) => c.ok === true) ? true : null;
};
const verdict = (r) => {
  if (r.stale) return tOut('BAYAT');
  const k = karar(r);
  return k === undefined ? '—' : k === false ? tOut('UYGUN DEĞİL') : k ? tOut('uygun') : tOut('kontrol edilemedi (eksik: {list})', { list: r.checks.filter((c) => c.ok !== true).map((c) => c.key).join(', ') });
};
const limTxt = (v, d = 1) => (v == null ? tOut('sınır yok') : fr(v, d));

/** Rapor satırları (testler ve iki rapor da kullanır) */
export function reportRows(data = projData()) {
  const runs = checkedRecords(data?.runs), obtr = checkedRecords(data?.obtr);
  return {
    runs, list: obtr,
    areas: runs.map((r) => [autoNameOut(r.name), r.ref || '—', fr(r.area, 1), fr(r.Em, 1), fr(r.Emin, 1), fr(r.Uo, 2), r.GR == null ? '—' : fmtGr(r.GR),
      `${fr(r.req?.Em, 0)} / ${fr(r.req?.Uo, 2)} / ${fr(r.req?.GRL, 0)}${r.req?.Ra != null ? ` / Ra ${fr(r.req.Ra, 0)}` : ''}`, verdict(r)]),
    obtr: obtr.map((o) => [autoNameOut(o.name), `${o.zone} ${o.period === 'sonra' ? tOut('(sonra)') : tOut('(önce)')}`, fr(o.Ev, 2), limTxt(o.limits?.Ev, 2), fr(o.I, 0), limTxt(o.limits?.I, 0),
      `${fr(o.ULR * 100, 2)} %`, o.limits?.ULR == null ? tOut('sınır yok') : `${fr(o.limits.ULR * 100, 2)} %`, verdict(o)]),
  };
}
const AREA_COLS = () => [{ t: tOut('Alan'), w: 18 }, { t: tOut('Profil'), w: 11 }, { t: 'A m²', w: 9, align: 'right' }, { t: 'Em lx', w: 9, align: 'right' }, { t: tOut('Emin'), w: 8, align: 'right' },
  { t: 'Uo', w: 7, align: 'right' }, { t: tOut('GR maks'), w: 8, align: 'right' }, { t: tOut('Gerekli Em / Uo / GRL'), w: 18, align: 'right' }, { t: tOut('Sonuç'), w: 12 }];
const OBTR_COLS = () => [{ t: tOut('Ad'), w: 16 }, { t: tOut('Bölge'), w: 10 }, { t: 'Ev lx', w: 9, align: 'right' }, { t: tOut('Ev sınır'), w: 9, align: 'right' }, { t: 'I cd', w: 9, align: 'right' },
  { t: tOut('I sınır'), w: 9, align: 'right' }, { t: 'ULR', w: 9, align: 'right' }, { t: tOut('ULR sınır'), w: 10, align: 'right' }, { t: tOut('Sonuç'), w: 12 }];

function renderReport(D, { pt = 7.5, assumptions = true, ctx = null } = {}) {
  const rows = reportRows();
  const rules = rulesNow(), orules = obtrusiveRulesNow();
  // karar metni tablodakiyle aynı kurala dayanır (verdict); bayat ve izsiz kayıt runNotes'ta
  const yargi = (l, title) => {
    const ad = (k) => l.filter((r) => !r.stale && karar(r) === k && (k === false || !(r.unverified || r.skipped > 0))).map((r) => autoNameOut(r.name) || '—');
    if (ctx) sectionVerdict(ctx, title, { bad: ad(false), unk: ad(null) });
  };
  if (rows.areas.length) {
    D.heading(tOut('Dış alan aydınlatması — EN 12464-2 ve GR'), 2);
    D.para(tOut('GR = 27 + 24 x log10(Lvl / Lve^{exp}); Lvl = 10 x Σ E_göz / θ², Lve = 0,035 x ρ x E_hav / π. Kural tablosu: {label}{v}{v2}.', { exp: rules.gr.exp, label: rules.label || tOut('kullanıcı'), v: rules.verified ? '' : tOut(' (DOĞRULANMAMIŞ — TS EN 12464-2 ile kontrol edilmelidir)'), v2: rules.gr.expVerified ? '' : tOut('; GR üssü doğrulanmalıdır') }), 9);
    D.table(AREA_COLS(), rows.areas, { pt });
    runNotes(D, rows.runs, ctx, tOut('Dış alan aydınlatması — EN 12464-2 ve GR')); yargi(rows.runs, tOut('Dış alan aydınlatması — EN 12464-2 ve GR'));
  }
  if (rows.obtr.length) {
    D.heading(tOut('Işık kirliliği — rahatsız edici ışık (CIE 150)'), 2);
    D.para(tOut('Ev: pencere düzleminde dik aydınlık düzeyi (en büyük), I: pencereye doğru armatür ışık şiddeti (en büyük), ULR: tesisin yukarı ışık oranı. Sınır tablosu{v}; bölge kullanıcı seçimidir.', { v: orules.verified ? '' : tOut(' DOĞRULANMAMIŞ') }), 9);
    D.table(OBTR_COLS(), rows.obtr, { pt });
    runNotes(D, rows.list, ctx, tOut('Işık kirliliği — rahatsız edici ışık (CIE 150)')); yargi(rows.list, tOut('Işık kirliliği — rahatsız edici ışık (CIE 150)'));
  }
  if (assumptions && (rows.areas.length || rows.obtr.length)) D.para(tOut('Kabuller: {text}', { text: (rows.areas.length ? tOut(ASSUME_AREA) + ' ' : '') + (rows.obtr.length ? tOut(ASSUME_OBTR) : '') }), 8.5, { color: '0.3 0.3 0.35' });
}
const hasData = () => { const d = projData(); return !!(d && ((d.runs?.length || 0) + (d.obtr?.length || 0))); };

// Elektrik hesap raporu "Ek hesaplar"
registerReportSection((D, ctx) => { if (hasData()) renderReport(D, { ctx }); });

// AYDRAPOR katkısı: kabuller + (veri varsa) ayrı sayfa. render getter'ı veri yokken undefined döner (boş sayfa açılmaz).
registerLightReportPart({
  key: 'outdoor', label: t('Dış alan (EN 12464-2) ve ışık kirliliği (CIE 150)'),
  assume: () => {
    const d = projData();
    if (!d) return [];
    const out = [];
    if (d.runs?.length) out.push(tOut(ASSUME_AREA));
    if (d.obtr?.length) out.push(tOut(ASSUME_OBTR));
    return out;
  },
  get render() { return hasData() ? (D) => renderReport(D, { assumptions: false }) : undefined; },
});

// test / iç kullanım
export const _internal = { store, loopM, DEFAULTS, ODEFAULTS, renderReport, hasData };
