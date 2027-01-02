// Aydınlatma tasarım raporu (AYDRAPOR) ve uygunluk tabloları — saf mantık, DOM yok. UI: src/ext/lightreport.js;
// belge: docs/features/lightreport.md.
//
// İki katman:
//   1) assembleModel(inputs): projede saklanan ham sonuçları (FOTOMETRİ koşuları, hesap yüzeyi sonuçları, son ızgara alanı,
//      UGR noktaları, bakım faktörü açılımı, acil aydınlatma denetimi, enerji kaynağı) tek bir rapor modeline çevirir ve
//      her mahal için gereksinimle karşılaştırır (✓ / ✗ / – hesaplanmadı).
//   2) buildLightReport(model): modeli PdfDoc sayfalarına dizer — kapak, "kullanılan motor ve kabuller", armatür listesi ve
//      veri sayfaları (polar LVK), mahal sayfaları (plan + sahte renk görüntüsü + sonuç ve uygunluk tabloları), acil
//      aydınlatma, enerji (LPD / LENI), sorumluluk notu.
//
// Uygunluk kuralları (karşılaştırma yönü; sınır değerleri kullanıcı tablosundan — src/rules/en12464-1.json profilleri):
//   Em ≥ Em,gerekli · Uo = Emin/Em ≥ Uo,gerekli · UGR ≤ UGRL · Ra ≥ Ra,gerekli · Ēz ≥ Ez,gerekli (EN 12464-1 tanımları;
//   madde atıfları: docs/features/lightreport.md "Standart madde atıfları"; kullanıcı tarafından doğrulanır). Değer hesaplanmamışsa "–" (karar yok),
//   gereksinim tanımlı değilse satır yazılmaz. Mahal kararı: en az bir denetim var ve hepsi ✓ ise ✓; biri ✗ ise ✗.
// Enerji: LPD = ΣP / A [W/m²]; normalize LPD = LPD / (Em / 100 lx) [W/(m²·100 lx)]. LENI (EN 15193-1) yalnız kayıtlı enerji
//   kaynağından (registerLightEnergySource) gelir; burada hesaplanmaz.
// Hiçbir standart metni ya da tablo değeri bu modülde yoktur; sayısal sınırlar kullanıcı/kurgusal örnek tablosundan okunur.
import { PdfDoc, textW } from '../pdfdoc.js';
import { polarData, DEFAULT_PAIRS, CURVE_STYLES } from './photometry-plot.js';
import { makeScale, rangeOf, rasterRGBA, legendTicks, legendBands, fmtVal, niceStep, colorAt } from './falsecolor.js';
import { lampSetFlux, lampSetScale, lampSetWarnings } from './illum.js';
import { typesFromLibrary } from './phfile.js';
import { luminousFlux } from '../photometry.js';
import { skippedNote } from './runfp.js';
import { DEFAULT_RULES_JSON } from './calcsurf.js';
import { sectionVerdict } from '../rules/calcfind.js';
import { N_, t, tOut, numLocale, getOutLang, tcOut } from '../i18n.js';
import { toOut, nameOut, autoNameOut, savedOut, clauseOut, pctOut, dateOut, dateTimeOut } from '../i18nout.js';

export const SCHEMA = 'voltcad.aydrapor/1';
export const LIMITS = Object.freeze({ imagePx: 640 });

/** Sorumluluk notu (rapor sonu ve kapak) — VoltCAD ekibinin kendi ifadesi */
export const RESPONSIBILITY = N_('Bu rapor bir tasarım yardımıdır. Hesaplar girilen fotometri dosyalarına, armatür konumlarına, bakım faktörüne ve proje kabullerine dayanır; sonuçlar yürürlükteki TS EN 12464-1, TS EN 1838 ve ilgili yönetmeliklere göre proje müellifi tarafından doğrulanmalıdır. Gereksinim tablosundaki değerler kullanıcı tarafından girilir ya da kurgusal örnektir; programla gelen değerler standart değeri değildir. Acil aydınlatma bir can güvenliği konusudur: Binaların Yangından Korunması Hakkında Yönetmelik, itfaiye onayı ve mühendis doğrulaması esastır.');
export const DIRECT_NOTE = N_('Yalnız doğrudan bileşen: tavan, duvar ve zemin yansımaları dahil değildir — sonuç gerçek aydınlık düzeyinin altında kalır.');
export const ENGINES = {
  direct: N_('Doğrudan bileşen (3B nokta kaynak, ters kare ve kosinüs kanunları; yansıma yok)'),
  indirect: N_('Doğrudan bileşen + dolaylı bileşen yaklaşımı (karşılıklı yansıma)'),
};
export const LPD_CALC_NOTE = N_('* Mahal sınırı bilinmiyor: ΣP hesaba katılan tüm armatürlerdir (sınır dışında kalıp katkı verenler dahil olabilir) — LPD üst değerdir.');
/** LPD hücresi: sınır bilinmiyorsa (*) */
const lpdText = (v, basis) => (v == null ? fmt(null) : `${fmt(v, 2)}${basis === 'calc' ? '*' : ''}`);
export const CHECK_LABELS = { Em: N_('Em (ortalama)'), Uo: N_('Uo = Emin / Em'), UGR: N_('UGR (en büyük)'), Ra: N_('Ra (renksel geriverim)'), Ez: N_('Ez ort. (silindirik)'), Emin: 'Emin' };

// ------------------------------------------------------------------ biçim

const fin = (v) => v != null && v !== '' && Number.isFinite(+v);
/** Sayı: belgenin çıktı dilinde (tr 1.234,5 · en 1,234.5), en çok d basamak */
export function fmt(v, d = 2) {
  if (!fin(v)) return '—';
  const p = 10 ** d, r = Math.round(+v * p) / p;
  return (Object.is(r, -0) ? 0 : r).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d });
}
/** ✓ / ✗ / – */
export const mark = (ok) => (ok === true ? '✓' : ok === false ? '✗' : '–');
const str = (v, n = 120) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
/** Ad karşılaştırma anahtarı: büyük harf; Türkçe i/ı/İ/I ayrımı yok sayılır ("Ofis" = "OFIS") */
const up = (s) => String(s ?? '').trim().toLocaleUpperCase('tr-TR').replace(/İ/g, 'I').replace(/\s+/g, ' ');

// ------------------------------------------------------------------ gereksinimler

/**
 * Kural tablosundaki etkinlik profilleri (ham JSON; calcsurf.normalizeRules yalnız Em/Uo'yu okur, burada ek alanlar da okunur):
 * {ref, ad, Em, Uo, UGRL, Ra, Ez, Em_duvar, Em_tavan, madde, ornek}. Eşanlamlılar: UGR_L, Ewall, Eceil.
 * @returns {Map<string, {ref, name, Em, Uo, UGRL, Ra, Ez, Ewall, Eceil, clause, sample}>} anahtar: büyük harf ref
 */
export function profileTable(rulesJson = DEFAULT_RULES_JSON) {
  const out = new Map();
  const list = Array.isArray(rulesJson?.profiller) ? rulesJson.profiller : [];
  const nv = (v) => (fin(v) ? +v : null);
  for (const p of list) {
    if (!p || typeof p.ref !== 'string' || !p.ref.trim()) continue;
    const r = {
      ref: p.ref.trim(), name: str(p.ad ?? p.name ?? p.ref, 80), Em: nv(p.Em), Uo: nv(p.Uo), UGRL: nv(p.UGRL ?? p.UGR_L), Ra: nv(p.Ra),
      Ez: nv(p.Ez), Ewall: nv(p.Em_duvar ?? p.Ewall), Eceil: nv(p.Em_tavan ?? p.Eceil), clause: str(p.madde ?? p.kaynak_madde ?? '', 120), sample: !!p.ornek,
    };
    out.set(up(r.ref), r);
  }
  return out;
}

/** Gereksinim birleştirme: önce açık değerler (o), sonra profil; null alan denetlenmez */
export function requirementOf(o = {}, profiles = null) {
  const prof = o.profile && profiles ? profiles.get(up(o.profile)) || null : null;
  const pick = (k) => (fin(o[k]) ? +o[k] : prof && fin(prof[k]) ? +prof[k] : null);
  return { profile: prof ? prof.ref : (o.profile ? str(o.profile, 24) : ''), profileName: prof?.name || '', sample: !!prof?.sample, clause: prof?.clause || '',
    missingProfile: !!(o.profile && profiles && !prof),
    Em: pick('Em'), Uo: pick('Uo'), UGRL: pick('UGRL'), Ra: pick('Ra'), Ez: pick('Ez') };
}

/**
 * Mahal değerlerini gereksinimle karşılaştırır.
 * @param {{Em?, Uo?, UGR?, Ra?, Ez?}} v hesaplanan değerler (null: hesaplanmadı)
 * @param {{Em?, Uo?, UGRL?, Ra?, Ez?}} req
 * @returns {{key, label, value, req, op, ok: boolean|null}[]} (gereksinimi olmayan ölçüt yazılmaz)
 */
export function checkRoom(v = {}, req = {}) {
  const out = [];
  const tol = 1e-9;
  const add = (key, val, rq, op) => {
    if (!fin(rq)) return;
    const has = fin(val);
    const ok = !has ? null : op === '≥' ? +val >= +rq * (1 - tol) - tol : +val <= +rq + tol;
    out.push({ key, label: CHECK_LABELS[key] ? tOut(CHECK_LABELS[key]) : key, value: has ? +val : null, req: +rq, op, ok });
  };
  add('Em', v.Em, req.Em, '≥');
  add('Uo', v.Uo, req.Uo, '≥');
  add('UGR', v.UGR, req.UGRL, '≤');
  add('Ra', v.Ra, req.Ra, '≥');
  add('Ez', v.Ez, req.Ez, '≥');
  return out;
}
/** Denetim listesinden karar: true (hepsi ✓), false (biri ✗), null (denetim yok ya da yalnız hesaplanmamış) */
export function verdict(checks) {
  if (!checks?.length) return null;
  if (checks.some((c) => c.ok === false)) return false;
  return checks.every((c) => c.ok === true) ? true : null;
}

// ------------------------------------------------------------------ enerji

/** LPD = P / A [W/m²] */
export function lpd(P, area) { return fin(P) && +area > 0 ? +P / +area : null; }
/** Normalize LPD = LPD / (Em / 100) [W/(m²·100 lx)] */
export function lpdNorm(P, area, Em) { const L = lpd(P, area); return L != null && +Em > 0 ? (L * 100) / +Em : null; }

// ------------------------------------------------------------------ geometri

/** Çokgen içinde mi (çift-tek kuralı; ring düz dizi [x0,y0,x1,y1,…]) */
export function inRing(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i], yi = ring[i + 1], xj = ring[j], yj = ring[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-30) + xi) inside = !inside;
  }
  return inside;
}
export function ringAreaFlat(r) { let a = 0; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += (r[j] - r[0] + (r[i] - r[0])) * (r[j + 1] - r[i + 1]); return Math.abs(a) / 2; }
const scaleRing = (r, k) => (Array.isArray(r) ? r.map((v) => +v * k).filter(Number.isFinite) : []);
/** Alanı (çizim birimi) metreye ölçekler */
export function fieldToM(field, toM) {
  if (!field) return null;
  return { ...field, sx: field.sx * toM, sy: field.sy * toM, ox: field.ox * toM, oy: field.oy * toM };
}

// ------------------------------------------------------------------ model

/** Armatür tipi kaydı (rapor) */
export function typeRecord(T) {
  const ph = T.ph, i = ph?.info || {};
  const ls = lampSetFlux(ph, T.lampSet);
  const lampFlux = ls.flux != null ? ls.flux * (T.fluxScale ?? 1) : null;
  // dosyadaki şiddetler 1. lamba setine göredir: seçili set (ya da 'sum') ve kullanıcı Φ ölçeği akıya ve Imax'a birlikte uygulanır
  const k = (ph?.absolute ? 1 : lampSetScale(ph, T.lampSet ?? 0)) * (T.fluxScale ?? 1); // mutlak fotometride de hesabın çarpanı (illum.js)
  let lumFlux = null;
  try { lumFlux = luminousFlux(ph) * k; } catch { lumFlux = null; }
  const set = Array.isArray(i.sets) && i.sets.length ? i.sets[Math.max(0, Math.min(i.sets.length - 1, T.lampSet === 'sum' ? 0 : +T.lampSet || 0))] : null;
  const watt = +ls.watt > 0 ? +ls.watt : null;
  const ra = fin(set?.cri) && +set.cri > 0 ? +set.cri : null;
  return {
    id: str(T.id, 24), name: str(T.name || i.lumName || T.file, 80), file: str(T.file, 80), format: ph?.format || '', maker: str(i.company || i.manufac || '', 60),
    lampFlux, lumFlux, watt, efficacy: watt && lumFlux ? lumFlux / watt : null, LOR: fin(i.LORL) ? +i.LORL : null,
    cct: str(set?.color || '', 20), ra, Imax: fin(ph?.Imax) ? +ph.Imax * k : null, sym: ph?.sym ?? null,
    emitL: fin(T.emitL) ? +T.emitL : null, emitW: fin(T.emitW) ? +T.emitW : null, absolute: !!ph?.absolute, fluxScale: T.fluxScale ?? 1,
    warnings: lampSetWarnings(ph, T.lampSet).map((w) => str(w, 160)), _T: T,
  };
}

/** Mahal içindeki armatür sayıları (tip kodu → adet) */
function countIn(lums, ring) {
  const m = new Map();
  for (const L of lums || []) if (!ring?.length || inRing(ring, L.x, L.y)) m.set(L.typeId, (m.get(L.typeId) || 0) + 1);
  return m;
}
function powerOf(counts, typeById) {
  let P = 0, known = true, n = 0;
  for (const [id, k] of counts) { const t = typeById.get(String(id)); n += k; if (t?.watt) P += t.watt * k; else known = false; }
  return { P: n && known ? P : null, n, partial: !known && n > 0 };
}
const TASK_ROLES = new Set(['task', 'surround', 'background']);
const minRa = (counts, typeById) => {
  let r = null;
  for (const [id] of counts) { const t = typeById.get(String(id)); if (t?.ra == null) return null; r = r == null ? t.ra : Math.min(r, t.ra); }
  return r;
};

const near = (a, b) => !fin(a) || !fin(b) || Math.abs(+a - +b) <= 1e-6 * Math.max(1, Math.abs(+a), Math.abs(+b));
/** Son ızgara (viz) kayıtlı sonuçla aynı hesap mı: istatistikler ve MF (viz.stats yoksa — eski kayıt — yalnız MF) */
export function sameCalc(viz, st, MF) {
  const v = viz?.stats;
  if (v && st && !(near(v.Eavg ?? v.Em, st.Em) && near(v.Emin, st.Emin) && near(v.Emax, st.Emax))) return false;
  return near(viz?.MF, MF);
}

/**
 * Ham proje verisinden rapor modeli.
 * @param {object} I
 *   I.project {name, location, owner, author, date, note, ref}
 *   I.photometry FOTOMETRİ proje verisi (extData('photometry'): types, files, runs, params)
 *   I.viz son ızgara alanı (lightviz: {name, source, ring (çizim birimi), field (çözülmüş, çizim birimi), insts (m), stats, MF, measure}) | null
 *   I.calcResults hesap yüzeyi sonuçları (lightcalc liveResults) · I.surfDefs {uid: {def, loops: [[x,y,…] m]}}
 *   I.lums [{x, y, z, typeId, rotZ}] (m; çizimdeki tüm armatürler) · I.toM çizim birimi → m
 *   I.ugr UGR proje verisi ({runs}) · I.maint bakım faktörü son açılımı ({lines, tablesLabel, verified}) · I.rulesJson kural tablosu
 *   I.emergency acil denetimi (ext/emergency analyze çıktısı) | null · I.energy kayıtlı enerji kaynağı yanıtı | null
 *   I.rooms mahal ayarları {ad: {profile, Em, Uo, UGRL, Ra, skip}} · I.parts eklenti katkıları [{key, label, engine?, assume?: string[]}]
 *   I.options {palette, images, typePages, roomPages, emergency, energy}
 */
export function assembleModel(I = {}) {
  const toM = +I.toM > 0 ? +I.toM : 1;
  const opts = { palette: 'viridis', images: true, typePages: true, roomPages: true, emergency: true, energy: true, ...(I.options || {}) };
  const profiles = profileTable(I.rulesJson || DEFAULT_RULES_JSON);
  const rulesJ = I.rulesJson || DEFAULT_RULES_JSON;
  const roomCfg = I.rooms && typeof I.rooms === 'object' ? I.rooms : {};
  // yalnız kendi özellikleri: '__proto__' / 'constructor' adlı mahal kalıtılan özellik okumaz
  // hesap yüzeyinin ayarı yüzey UID'siyle ('uid:…') tutulur: adsız yüzeyin adı dile ve sıraya göre değişir; eski ayar adladır
  const cfgFor = (name, key = null) => { const k = key != null && Object.prototype.hasOwnProperty.call(roomCfg, key) ? key : name, c = Object.prototype.hasOwnProperty.call(roomCfg, k) ? roomCfg[k] : null; return c && typeof c === 'object' ? c : {}; };
  const warnings = [];
  // tipler
  let types = [];
  try {
    const r = typesFromLibrary(I.photometry || {});
    types = r.types.map(typeRecord);
    for (const e of r.errors) warnings.push(e);
  } catch (err) { warnings.push(tOut('Armatür tipleri okunamadı: {message}', { message: err.message })); }
  const typeById = new Map(types.map((t) => [t.id, t]));
  const lums = (I.lums || []).filter((L) => fin(L?.x) && fin(L?.y)).map((L) => ({ x: +L.x, y: +L.y, z: fin(L.z) ? +L.z : null, typeId: String(L.typeId ?? ''), rotZ: +L.rotZ || 0 }));
  // adetler: çizimdeki armatürlerden (yoksa FOTOMETRİ koşularından)
  const allCounts = countIn(lums, null);
  if (!allCounts.size) for (const r of I.photometry?.runs || []) for (const t of r.types || []) allCounts.set(String(t.id), Math.max(allCounts.get(String(t.id)) || 0, +t.n || 0));
  for (const t of types) t.count = allCounts.get(t.id) || 0;

  const ugrRuns = (I.ugr?.runs || []).map((r) => {
    const vals = (r.eyes || []).map((e) => e?.UGR).filter(fin).map(Number);
    return { stale: str(r.stale || '', 200), skipped: +r.skipped || 0, name: str(r.name, 80), max: vals.length ? Math.max(...vals) : null, below10: (r.eyes || []).length > 0 && !vals.length, n: (r.eyes || []).length, eyeH: r.eyeH, LbSrc: [...new Set((r.eyes || []).map((e) => e?.LbSrc).filter(Boolean))].join(', '), used: str(r.used, 80) };
  });
  const ugrUsed = new Set();
  const ugrFor = (name) => {
    const k = up(name);
    const hit = ugrRuns.filter((u) => up(u.name) === k);
    hit.forEach((u) => ugrUsed.add(u));
    if (!hit.length) return null;
    const vals = hit.map((u) => u.max).filter(fin);
    return { value: vals.length ? Math.max(...vals) : hit.some((u) => u.below10) ? 10 : null, runs: hit, stale: hit.find((u) => u.stale)?.stale || '', skipped: hit.reduce((s, u) => s + u.skipped, 0), below10: !vals.length && hit.some((u) => u.below10) };
  };

  const rooms = [], skipped = []; // skipped: ayarla rapora alınmayan mahaller
  const viz = I.viz && I.viz.field ? I.viz : null;
  const vizUsed = { v: false };
  // Son ızgara (lightviz.last) her "Hesapla"da güncellenir (kaydedilmeyen hesap da); yalnız kayıtlı sonuçla aynı hesapsa
  // kullanılır: ad (boş ad → "Alan", FOTOMETRİ kayıt adı), kaynak, Em / Emin / Emax ve MF eşleşmeli. Ölçek: saklanan viz.toM.
  const planFromViz = (name, src, st = null, MF = null) => {
    if (!viz || vizUsed.v || up(viz.name || (src === 'FOTOMETRI' ? 'Alan' : '')) !== up(name) || (src && viz.source && viz.source !== src)) return null;
    if (!sameCalc(viz, st, MF)) { warnings.push(tOut('{name}: son ızgara sonucu kayıtlı sonuçla eşleşmiyor (yeniden hesaplanmış, kaydedilmemiş) — plan görüntüsü konmadı', { name: str(name, 80) })); return null; }
    vizUsed.v = true;
    const vk = +viz.toM > 0 ? +viz.toM : toM;
    return {
      ring: scaleRing(viz.ring, vk), field: opts.images ? fieldToM(viz.field, vk) : null, measure: viz.measure || 'Eh',
      lums: (viz.insts || []).map((i) => ({ x: +i.x, y: +i.y, typeId: String(i.typeId ?? ''), rotZ: +i.rotZ || 0 })).filter((L) => fin(L.x) && fin(L.y)),
    };
  };
  const finishRoom = (R) => {
    const cfg = cfgFor(R.name, R.key);
    if (cfg.skip) { skipped.push({ key: R.key ?? null, name: R.name }); return; }
    const req = requirementOf({ profile: cfg.profile || R.profile || '', Em: cfg.Em ?? R.reqEm, Uo: cfg.Uo ?? R.reqUo, UGRL: cfg.UGRL, Ra: cfg.Ra, Ez: cfg.Ez }, profiles);
    if (req.missingProfile) warnings.push(tOut('{name}: profil "{profile}" kural tablosunda yok', { name: roomOut(R.name), profile: req.profile }));
    const u = ugrFor(R.name);
    R.ugr = u;
    const counts = R.plan?.lums?.length ? countIn(R.plan.lums, R.plan.ring?.length ? R.plan.ring : null) : R.counts || new Map();
    R.counts = counts;
    const pw = powerOf(counts, typeById);
    R.P = pw.P; R.powerPartial = pw.partial;
    if (!(R.nLum > 0)) R.nLum = pw.n;
    R.Ra = minRa(counts, typeById);
    // LPD tabanı: 'ring' mahal sınırı içindeki armatürler · 'calc' sınır bilinmiyor, hesaba katılan tüm armatürler (sınır dışı
    // katkı verenler dahil olabilir → üst değer) · 'task' görev alanı / yakın çevre / arka plan: mahal LPD'si değil, yazılmaz
    R.lpdBasis = TASK_ROLES.has(R.role) ? 'task' : R.plan?.ring?.length >= 6 ? 'ring' : 'calc';
    R.lpd = R.lpdBasis === 'task' ? null : lpd(R.P, R.area);
    R.lpdNorm = R.lpdBasis === 'task' ? null : lpdNorm(R.P, R.area, R.stats?.Em);
    R.req = req;
    R.checks = checkRoom({ Em: R.stats?.Em, Uo: R.stats?.Uo, UGR: u?.value ?? null, Ra: R.Ra, Ez: R.Ez ?? null }, req);
    if (u?.stale) {
      R.checks = R.checks.map((c) => (c.key === 'UGR' ? { ...c, ok: null } : c));
      warnings.push(tOut('{name}: UGR sonucu BAYAT ({why}) — UGRNOKTA ile yeniden hesaplayın', { name: roomOut(R.name), why: u.stale }));
    }
    // armatürlerin bir bölümü hesaba katılmadıysa sağlanan sınır kanıt değildir; aşım kalır
    if (R.skipped || u?.skipped) {
      R.checks = R.checks.map((c) => (c.ok === true && (R.skipped || c.key === 'UGR') ? { ...c, ok: null } : c));
      warnings.push(skippedNote([R.skipped && `${roomOut(R.name)} (${R.src}): ${R.skipped}`, u?.skipped && `${roomOut(R.name)} (UGRNOKTA): ${u.skipped}`].filter(Boolean)));
    }
    // gereksinimi olup denetlenmemiş çevre yüzeyi ve kural tablosunda bulunmayan profil de "kontrol edilemedi" sayılır
    const others = (R.surfaces || []).filter((s) => !s.main && (s.ok != null || s.reqEm != null || s.reqUo != null)).map((s) => ({ ok: s.ok }));
    if (req.missingProfile) others.push({ ok: null });
    if (R.checks.length && !fin(req.Em)) { others.push({ ok: null }); warnings.push(tOut('{name}: gerekli Em girilmemiş — uygunluk kontrol edilemedi', { name: roomOut(R.name) })); }
    // yüzeylerin yalnız bir bölümü eski: eskiler adıyla yazılır, güncel olanın satırı durur, odanın son kararı verilmez
    const stale = (R.surfaces || []).filter((s) => s.stale);
    R.old = stale.length < (R.surfaces || []).length ? stale.map((s) => ({ name: s.name, why: s.stale })) : [];
    if (R.stale) {
      R.checks = R.checks.map((c) => ({ ...c, ok: null })); others.push({ ok: null });
      if (!R.old.length) warnings.push(R.src === 'FOTOMETRİ' ? tOut('{name}: FOTOMETRİ sonucu BAYAT ({why}) — FOTOMETRİ ile yeniden hesaplayın', { name: roomOut(R.name), why: R.stale })
        : tOut('{name}: hesap yüzeyi sonucu BAYAT ({why}) — YUZEYHESAP ile yeniden hesaplayın', { name: roomOut(R.name), why: R.stale }));
    }
    const karar = verdict([...R.checks, ...others]);
    R.ok = R.old.length ? null : karar;
    R.fail = karar === false; // eski bölüm varken de geçerli: güncel sonuç bir gereksinimi sağlamıyor (adetlerde uygun değil sayılır)
    if (R.old.length) warnings.push(oldText(R));
    rooms.push(R);
  };
  // 1) FOTOMETRİ koşuları
  for (const r of I.photometry?.runs || []) {
    if (!r || !fin(r.Eavg)) continue;
    const plan = planFromViz(str(r.name || 'Alan', 80), 'FOTOMETRI', { Em: +r.Eavg, Emin: +r.Emin, Emax: +r.Emax }, fin(r.MF) ? +r.MF : null);
    const counts = new Map((r.types || []).map((t) => [String(t.id), +t.n || 0]));
    finishRoom({
      name: str(r.name || 'Alan', 80), src: 'FOTOMETRİ', date: str(r.date, 20), area: fin(r.area) ? +r.area : null, wp: fin(r.wp) ? +r.wp : null, MF: fin(r.MF) ? +r.MF : null,
      nLum: +r.nLum || 0, measure: str(r.measure || 'Eh', 8), h: fin(r.h) ? +r.h : null, hText: str(r.hText || '', 30), grid: fin(r.sx) ? tOut('{sx} × {sy} m, {n} nokta', { sx: fmt(r.sx, 2), sy: fmt(r.sy, 2), n: fmt(r.n, 0) }) : '',
      stats: { Em: +r.Eavg, Emin: +r.Emin, Emax: +r.Emax, Uo: +r.U0, g2: +r.g2 },
      surfaces: [{ name: str(r.name || 'Alan', 80), role: tOut('Mahal (FOTOMETRİ ızgarası)'), measure: str(r.measure || 'Eh', 8), n: r.n, Em: +r.Eavg, Emin: +r.Emin, Emax: +r.Emax, Uo: +r.U0, g2: +r.g2, reqEm: null, reqUo: null, ok: null, main: true }],
      plan, counts, typesText: str(r.lum || '', 160), stale: str(r.stale || '', 200), skipped: +r.skipped || 0,
    });
  }
  // 2) hesap yüzeyleri: görev alanı + çevresi bir mahal; diğer yatay/düşey yüzeyler kendi başına
  const res = (I.calcResults || []).filter((x) => x && fin(x.Em));
  const groups = new Map();
  for (const x of res) {
    const k = String(x.parent || x.uid);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(x);
  }
  const ROLE_TR = { free: tOut('Genel hesap yüzeyi'), room: tOut('Mahal / çalışma alanı'), task: tOut('Görev alanı'), surround: tOut('Yakın çevre'), background: tOut('Arka plan') };
  for (const [k, list] of groups) {
    const main = list.find((x) => !x.parent) || list[0];
    const sd = I.surfDefs?.[k] || null;
    const ring = sd?.loops?.[0] || [];
    const name = str(main.name || tOut('Yüzey'), 80);
    const plan = planFromViz(name, 'YUZEYHESAP', { Em: +main.Em, Emin: +main.Emin, Emax: +main.Emax }, fin(main.MF) ? +main.MF : null) || (ring.length >= 6 ? { ring, field: null, lums: lums.filter((L) => inRing(ring, L.x, L.y)), measure: main.measure } : null);
    const surfaces = [...list].sort((a, b) => (a.parent ? 1 : 0) - (b.parent ? 1 : 0)).map((x) => ({
      name: str(x.name, 80), role: ROLE_TR[x.role] || str(x.role, 30), measure: str(x.measure, 8), n: x.n, Em: x.Em, Emin: x.Emin, Emax: x.Emax, Uo: x.Uo, g2: x.g2,
      reqEm: fin(x.reqEm) ? +x.reqEm : null, reqUo: fin(x.reqUo) ? +x.reqUo : null, ok: x.ok == null || x.stale ? null : !!x.ok, main: x === main, stale: str(x.stale || '', 200), cell: fin(x.su) ? `${fmt(x.su, 2)} × ${fmt(x.sv, 2)}` : '',
    }));
    finishRoom({
      key: `uid:${k}`, name, src: 'YÜZEYHESAP', date: str(main.date, 20), area: fin(main.area) ? +main.area : ring.length ? ringAreaFlat(ring) : null, wp: sd?.def?.z ?? null, MF: fin(main.MF) ? +main.MF : null,
      nLum: plan?.lums?.length || 0, measure: str(main.measure, 8), grid: fin(main.su) ? tOut('{su} × {sv} m, {n} nokta', { su: fmt(main.su, 2), sv: fmt(main.sv, 2), n: fmt(main.n, 0) }) : '',
      stats: { Em: +main.Em, Emin: +main.Emin, Emax: +main.Emax, Uo: +main.Uo, g2: +main.g2 }, surfaces, plan,
      profile: sd?.def?.p || '', reqEm: fin(main.reqEm) ? +main.reqEm : undefined, reqUo: fin(main.reqUo) ? +main.reqUo : undefined,
      counts: plan?.lums ? countIn(plan.lums, ring.length ? ring : null) : new Map(), role: main.role, stale: str(main.stale || '', 200), skipped: Math.max(0, ...list.map((x) => +x.skipped || 0)),
    });
  }
  // parmak izi taşımayan eski kayıtlar: karar korunur ama güncelliği bilinmediği söylenir
  const eski = [['FOTOMETRİ', I.photometry?.runs], ['YUZEYHESAP', res], ['UGRNOKTA', I.ugr?.runs]].flatMap(([src, l]) => (l || []).filter((r) => r?.unverified && !r.parent).map((r) => `${roomOut(str(r.name || '—', 80))} (${src})`));
  if (eski.length) warnings.push(tOut('Eski sürümle kaydedilmiş sonuç; çizimle güncelliği kontrol edilemedi — yeniden hesaplayın: {list}', { list: eski.join('; ') }));
  // enerji
  let energy = null;
  if (opts.energy) {
    const ext = I.energy && Array.isArray(I.energy.rows) ? I.energy : null;
    const rows = ext ? ext.rows.map((r) => ({
      name: str(r.name, 80), area: fin(r.area) ? +r.area : null, P: fin(r.P) ? +r.P : null, LPD: fin(r.LPD) ? +r.LPD : lpd(r.P, r.area),
      LENI: fin(r.LENI) ? +r.LENI : null, limit: fin(r.limit) ? +r.limit : null, limitLabel: str(r.limitLabel || '', 40), ok: r.ok == null || r.stale ? null : !!r.ok, stale: str(r.stale || '', 200),
    })) : rooms.filter((R) => R.lpdBasis !== 'task').map((R) => ({ name: R.name, area: R.area, P: R.P, LPD: R.lpd, LPDn: R.lpdNorm, LENI: null, limit: null, ok: null, partial: R.powerPartial, basis: R.lpdBasis, stale: R.stale || '' }));
    energy = { rows, source: ext ? str(ext.label || ext.source || tOut('kayıtlı enerji kaynağı'), 80) : '', note: ext ? str(ext.note || '', 600) : '' };
  }
  // acil
  let emergency = null;
  if (opts.emergency && I.emergency?.results) {
    const E = I.emergency;
    emergency = {
      rulesLabel: str(tOut(E.rules?.surum || E.rulesLabel || ''), 80), verified: E.rules?.kullanici_dogruladi === true, nLum: +E.nLum || 0, at: str(E.at, 30),
      lines: E.lines || [], findings: (E.findings || []).map((f) => ({ severity: f.severity, message: str(f.message, 240), clause: str(f.clause, 40) })),
      glare: (E.results || []).filter((x) => x?.kind === 'glare').map((g) => ({ typeId: g.typeId, h: g.h, Imax: g.Imax, limit: g.limit, ok: g.ok ?? null })),
      issues: (E.issues || []).map((s) => str(s, 200)), stale: !!E.stale, error: str(E.error || '', 200),
      disclaimer: str(E.disclaimer || '', 600),
    };
  }
  // motor ve kabuller
  const parts = (I.parts || []).filter(Boolean);
  const engine = parts.find((p) => p.engine === 'indirect') ? 'indirect' : 'direct';
  const assumptions = [];
  if (engine === 'direct') assumptions.push(tOut(DIRECT_NOTE));
  for (const p of parts) for (const a of p.assume || []) assumptions.push(str(a, 600));
  const P0 = I.photometry?.params || {};
  const rulesLabel = str(nameOut(rulesJ?.etiket || ''), 120);
  const gridRule = rulesJ?.izgara ? tOut('p = {katsayi} · {taban}^log10(d) ≤ {p_ust_sinir_m} m; hücre en/boy ≤ {en_boy_orani_ust}; kenar bandı {kenar_bandi_m} m ({v})', { katsayi: fmt(rulesJ.izgara.katsayi ?? 0.2, 2), taban: fmt(rulesJ.izgara.taban ?? 5, 0), p_ust_sinir_m: fmt(rulesJ.izgara.p_ust_sinir_m ?? 10, 1), en_boy_orani_ust: fmt(rulesJ.izgara.en_boy_orani_ust ?? 2, 1), kenar_bandi_m: fmt(rulesJ.izgara.kenar_bandi_m ?? 0.5, 2), v: str(savedOut(rulesJ.izgara.madde || ''), 140) || tOut('madde doğrulanmalı') }) : '';
  const MFs = [...new Set(rooms.map((R) => R.MF).filter(fin))];
  return {
    schema: SCHEMA,
    project: { name: str(I.project?.name || tOut('Proje'), 120), location: str(I.project?.location, 120), owner: str(I.project?.owner, 120), author: str(I.project?.author, 120), date: str(I.project?.date, 30), note: str(I.project?.note, 1000), ref: str(I.project?.ref, 60) },
    engine, engineLabel: tOut(ENGINES[engine]), assumptions,
    MF: { values: MFs, maint: I.maint?.lines?.length ? { lines: I.maint.lines.map((l) => str(l, 300)), tablesLabel: str(I.maint.tablesLabel, 120), verified: !!I.maint.verified } : null },
    grid: { rule: gridRule, default: fin(P0.spacing) ? +P0.spacing : null, wp: fin(P0.wp) ? +P0.wp : null },
    rules: { label: rulesLabel, verified: rulesJ?.dogrulandi === true, profiles: [...profiles.values()] },
    types, rooms, skipped, unverified: eski, ugrOther: ugrRuns.filter((u) => !ugrUsed.has(u)), energy, emergency, warnings, options: opts,
    parts: parts.map((p) => ({ key: str(p.key, 40), label: str(p.label, 80) })),
  };
}

/** Rapor motoru / elektrik raporu için düz uygunluk satırları */
export function complianceRows(model) {
  const out = [];
  for (const R of model?.rooms || []) {
    const c = Object.fromEntries((R.checks || []).map((x) => [x.key, x]));
    const cell = (k, d) => (c[k] ? `${fmt(c[k].value, d)} ${mark(c[k].ok)} (${c[k].op} ${fmt(c[k].req, d)})` : '');
    out.push({
      room: R.name, source: R.src, area: R.area, Em: R.stats?.Em, Emin: R.stats?.Emin, Uo: R.stats?.Uo, g2: R.stats?.g2, UGR: R.ugr?.value ?? null, Ra: R.Ra, LPD: R.lpd,
      profile: R.req?.profile || '', reqEm: R.req?.Em, reqUo: R.req?.Uo, reqUGRL: R.req?.UGRL, reqRa: R.req?.Ra,
      EmCheck: cell('Em', 0), UoCheck: cell('Uo', 2), UGRCheck: cell('UGR', 1), RaCheck: cell('Ra', 0), result: mark(roomResult(R)), resultText: R.stale || R.old?.length ? tOut('BAYAT') : R.ok === true ? tOut('uygun') : R.ok === false ? tOut('UYGUN DEĞİL') : tOut('kontrol edilemedi'),
    });
  }
  return out;
}

// ------------------------------------------------------------------ PDF çizim yardımcıları

const hexRgb = (h) => { const s = String(h).replace('#', ''); return [0, 2, 4].map((i) => (parseInt(s.slice(i, i + 2), 16) / 255).toFixed(3)).join(' '); };
const rgbStr = (c) => c.map((v) => (v / 255).toFixed(3)).join(' ');
const GREY = '0.35 0.35 0.4', OKC = '0.05 0.5 0.2', BADC = '0.78 0.1 0.1';
const markColor = (ok) => (ok === true ? OKC : ok === false ? BADC : GREY);

/** Akışta h mm yer ayırır; çizim alanının sol-alt köşesi ve genişliği */
function figure(D, h) {
  D.ensure(h);
  const top = D.y;
  D.y -= h;
  return { x: D.ml, y: top - h, w: D.cw, h, top };
}

/**
 * Polar LVK diyagramı (vektörel). P: polarData; (cx, cy) merkez, R yarıçap [mm].
 */
export function drawPolar(D, P, cx, cy, R) {
  const D2R = Math.PI / 180;
  for (let g = 0; g <= 180; g += 15) {
    const major = g % 30 === 0;
    for (const sd of g === 0 || g === 180 ? [1] : [1, -1]) {
      const x = sd * Math.sin(g * D2R), y = -Math.cos(g * D2R);
      D.path([[cx, cy], [cx + x * R, cy + y * R]], { w: major ? 0.18 : 0.1, stroke: major ? '0.7 0.7 0.7' : '0.87 0.87 0.87' });
      if (major) D.text(cx + x * R * 1.1, cy + y * R * 1.1 - 1, `${g}°`, 6, { align: 'center', color: GREY });
    }
  }
  for (const v of P.axis.rings) {
    const r = (v / P.axis.max) * R;
    D.circle(cx, cy, r, { w: v === P.axis.max ? 0.2 : 0.12, stroke: v === P.axis.max ? '0.55 0.55 0.55' : '0.78 0.78 0.78' });
    D.text(cx + 0.8, cy + r + 0.6, fmtVal(v), 5.5, { color: GREY });
  }
  P.curves.forEach((c, i) => {
    const st = CURVE_STYLES[i % CURVE_STYLES.length];
    D.path(c.pts.map((p) => [cx + p[0] * R, cy + p[1] * R]), { w: 0.45, stroke: hexRgb(st.stroke), dash: st.dash ? st.dash.split(' ').map((v) => +v * 0.35) : null });
  });
  D.text(cx - R, cy + R - 2, P.unit, 7, { bold: true });
  // lejant
  P.curves.forEach((c, i) => {
    const st = CURVE_STYLES[i % CURVE_STYLES.length];
    const ly = cy - R - 8 - Math.floor(i / 2) * 4.5, lx = cx - R + (i % 2) * R;
    D.path([[lx, ly + 1], [lx + 8, ly + 1]], { w: 0.6, stroke: hexRgb(st.stroke), dash: st.dash ? st.dash.split(' ').map((v) => +v * 0.35) : null });
    D.text(lx + 10, ly, tOut('{label} (sağ C{v}, sol C{v2})', { label: c.label, v: c.pair[0], v2: c.pair[1] }), 6.5);
  });
}

/** Sahte renk ölçeği (alan değerlerinden) */
export function fieldScale(field, palette = 'viridis') {
  const vals = [];
  for (let i = 0; i < field.values.length; i++) if (field.mask[i] && Number.isFinite(field.values[i])) vals.push(field.values[i]);
  const r = rangeOf(vals, { mode: 'linear', fromZero: true });
  return makeScale({ min: r.min, max: r.max, mode: 'linear', palette });
}

/** Alanın raster görüntüsü (RGBA; alan dışı saydam), en uzun kenar ≤ LIMITS.imagePx piksel */
export function fieldImage(field, S) {
  const k = Math.max(1, Math.min(8, Math.floor(LIMITS.imagePx / Math.max(field.nx, field.ny, 1))));
  const r = rasterRGBA(field, S, { k, maxPx: LIMITS.imagePx * LIMITS.imagePx });
  return { w: r.w, h: r.h, rgba: r.data };
}

/**
 * Mahal planı: sahte renk görüntüsü (varsa), sınır, armatürler (tip kodu), ölçek çubuğu ve lejant.
 * plan: {ring (m), field (m) | null, lums [{x, y, typeId, rotZ}]} ; kutu (x, y, w, h) mm
 * @returns {boolean} görüntü gömüldü mü
 */
export function drawPlan(D, plan, box, { palette = 'viridis', legend = true } = {}) {
  const ring = plan?.ring || [];
  const F = plan?.field || null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const ext = (x, y) => { if (fin(x) && fin(y)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } };
  for (let i = 0; i < ring.length; i += 2) ext(ring[i], ring[i + 1]);
  if (F) { ext(F.ox - F.sx / 2, F.oy - F.sy / 2); ext(F.ox + F.sx * (F.nx - 0.5), F.oy + F.sy * (F.ny - 0.5)); }
  for (const L of plan?.lums || []) ext(L.x, L.y);
  if (!Number.isFinite(x0)) return false;
  const legW = F && legend ? 24 : 0;
  const bw = Math.max(x1 - x0, 1e-6), bh = Math.max(y1 - y0, 1e-6);
  const aw = box.w - legW - 4, ah = box.h - 10;
  const s = Math.min(aw / bw, ah / bh) * 0.96;
  const ox = box.x + (aw - bw * s) / 2, oy = box.y + 8 + (ah - bh * s) / 2;
  const X = (x) => ox + (x - x0) * s, Y = (y) => oy + (y - y0) * s;
  D.path([[box.x, box.y], [box.x + box.w, box.y], [box.x + box.w, box.y + box.h], [box.x, box.y + box.h]], { w: 0.15, stroke: '0.75 0.75 0.78', close: true });
  let img = false, S = null;
  if (F) {
    try {
      S = fieldScale(F, palette);
      const im = fieldImage(F, S);
      const fx = F.ox - F.sx / 2, fy = F.oy - F.sy / 2;
      img = D.image(X(fx), Y(fy), F.sx * F.nx * s, F.sy * F.ny * s, im);
    } catch { img = false; }
  }
  if (ring.length >= 6) D.path(Array.from({ length: ring.length / 2 }, (_, i) => [X(ring[2 * i]), Y(ring[2 * i + 1])]), { w: 0.4, stroke: '0.1 0.1 0.12', close: true });
  const lums = plan?.lums || [];
  const r = Math.max(0.7, Math.min(2, (Math.min(bw, bh) * s) / 40));
  const label = lums.length <= 80;
  for (const L of lums) {
    const cx = X(L.x), cy = Y(L.y);
    D.circle(cx, cy, r, { w: 0.25, stroke: '0 0 0', fill: '1 1 1' });
    D.path([[cx - r * 0.7, cy - r * 0.7], [cx + r * 0.7, cy + r * 0.7]], { w: 0.18 });
    D.path([[cx - r * 0.7, cy + r * 0.7], [cx + r * 0.7, cy - r * 0.7]], { w: 0.18 });
    if (label && L.typeId) D.text(cx + r + 0.4, cy + r * 0.2, L.typeId, 5.5, { color: '0.15 0.15 0.5' });
  }
  // ölçek çubuğu
  const len = niceStep(bw / 4);
  const sx0 = box.x + 3, sy0 = box.y + 3;
  D.path([[sx0, sy0], [sx0 + len * s, sy0]], { w: 0.5 });
  D.path([[sx0, sy0 - 0.8], [sx0, sy0 + 0.8]], { w: 0.3 });
  D.path([[sx0 + len * s, sy0 - 0.8], [sx0 + len * s, sy0 + 0.8]], { w: 0.3 });
  D.text(sx0 + len * s + 1.5, sy0 - 1, `${fmt(len, 2)} m`, 6.5);
  // lejant
  if (S && legend) {
    const lx = box.x + box.w - legW + 3, lh = box.h - 18, ly = box.y + 9;
    for (const b of legendBands(S, 40)) D.rect(lx, ly + b.t0 * lh, 5, Math.max(0.05, (b.t1 - b.t0) * lh + 0.05), rgbStr(b.c));
    D.path([[lx, ly], [lx + 5, ly], [lx + 5, ly + lh], [lx, ly + lh]], { w: 0.15, close: true });
    for (const t of legendTicks(S, 6)) { D.path([[lx + 5, ly + t.t * lh], [lx + 6.2, ly + t.t * lh]], { w: 0.15 }); D.text(lx + 7, ly + t.t * lh - 1, fmtVal(t.v), 6); }
    D.text(lx, ly + lh + 3, `${plan.measure || 'E'} [lx]`, 6.5, { bold: true });
  }
  return img;
}

// ------------------------------------------------------------------ PDF düzeni

/** Bir bölümü eski mahalin iletisi; güncel bölümün bilinen uygunsuzluğu da yazılır */
/** Programın verdiği ad ("Alan 1") belge dilinde; kullanıcının verdiği ada dokunulmaz */
const roomOut = autoNameOut;
const oldText = (R) => (R.fail ? tOut('{name}: bir bölümü BAYAT; güncel sonuç gerekli değeri sağlamıyor (uygun değil) — YUZEYHESAP ile yeniden hesaplayın: {list}', { name: roomOut(R.name), list: oldList(R) })
  : tOut('{name}: bir bölümü BAYAT, son karar verilmedi — YUZEYHESAP ile yeniden hesaplayın: {list}', { name: roomOut(R.name), list: oldList(R) }));
/** Mahalin gösterilen sonucu: bilinen uygunsuzluk, son karar verilmese de ✗ */
export const roomResult = (R) => (R.fail ? false : R.ok);
/**
 * Kapaktaki genel sonuç: mahal sayıları ve mahal dışındaki denetimler (acil aydınlatma, enerji sınırı, mahale bağlanmamış UGR,
 * güncel olmayan ya da güncelliği bilinmeyen kayıt). Elektrik raporunun "4. Sonuç" kuralı: ok yalnız her şey denetlenip sağlandıysa true.
 * @param {object} M assembleModel sonucu  @param {Function} T çevirmen (belge: tOut, pencere: t)
 * @returns {{ok: boolean|null, nOk: number, nBad: number, bad: string[], unk: string[]}}
 */
export function coverResult(M, T = tOut) {
  const rooms = M.rooms || [], nOk = rooms.filter((R) => R.ok === true).length, nBad = rooms.filter((R) => roomResult(R) === false).length, bad = [], unk = [];
  const few = (list) => { const l = [...new Set(list.filter(Boolean))]; return l.slice(0, 3).join('; ') + (l.length > 3 ? ` (+${l.length - 3})` : ''); };
  const add = (to, key, title, list) => { if (list.length) to.push(T(key, { title, list: few(list) })); };
  const NO = N_('{title}: uygun değil — {list}'), UNK = N_('{title}: kontrol edilemedi — {list}'), OLD = N_('{title}: sonuç güncel değil, yeniden hesaplayın — {list}');
  const names = (list) => list.map((x) => roomOut(x.name)), E = M.emergency;
  if (E) {
    const title = T(N_('Acil aydınlatma')), sev = (s) => (E.findings || []).filter((f) => s.includes(f.severity)).map((f) => toOut(f.message)), lines = (ok) => (E.lines || []).filter((l) => l.ok === ok).map((l) => l.text);
    const no = sev(['error', 'warning']), q = sev(['unchecked']);
    add(bad, NO, title, no.length ? no : lines(false));
    add(unk, UNK, title, E.error ? [E.error] : q.length ? q : lines(null));
    if (E.stale) add(unk, OLD, title, ['ACILDENETIM']);
  }
  const en = M.energy?.source ? M.energy.rows : [], enT = T(N_('Enerji'));
  add(bad, NO, enT, names(en.filter((r) => r.ok === false)));
  add(unk, OLD, enT, names(en.filter((r) => r.stale)));
  add(unk, UNK, enT, names(en.filter((r) => r.limit != null && r.ok == null && !r.stale)));
  const old = (R) => R.stale || R.old?.length;
  for (const src of new Set(rooms.map((R) => R.src))) add(unk, OLD, src, names(rooms.filter((R) => R.src === src && old(R))));
  add(unk, OLD, 'UGRNOKTA', names((M.ugrOther || []).filter((u) => u.stale)));
  add(unk, UNK, T(N_('Mahaller')), names(rooms.filter((R) => roomResult(R) == null && !old(R))));
  add(unk, UNK, T(N_('Eski sürümün kaydı, güncelliği bilinmiyor')), M.unverified || []);
  return { ok: nBad || bad.length ? false : !rooms.length || nOk < rooms.length || unk.length ? null : true, nOk, nBad, bad, unk };
}
const oldList = (R) => R.old.map((x) => `${roomOut(x.name)} (${x.why})`).join('; ');
/** Eski sonuç içeren tablo ve sayfanın altındaki uyarı */
function staleNote(D, rooms) {
  const old = rooms.filter((R) => R.stale && !R.old?.length);
  if (old.length) D.para(tOut('BAYAT sonuç: çizim hesaptan sonra değişti, değerler eski duruma aittir — yeniden hesaplayın: {list}', { list: old.map((R) => `${roomOut(R.name)} (${R.stale})`).join('; ') }), 8.8, { bold: true, color: BADC });
  for (const R of rooms) if (R.old?.length) D.para(oldText(R), 8.8, { bold: true, color: BADC });
}
const chk = (c, d) => (c ? `${fmt(c.value, d)} ${c.op} ${fmt(c.req, d)}` : '—');

/**
 * Rapor PDF düzeni. opts.parts: [{key, label, render: (D, ctx) => void}] (eklenti sayfaları).
 * @returns {PdfDoc}
 */
export function buildLightReport(model, opts = {}) {
  const M = model || assembleModel({});
  const P = M.project || {};
  const D = new PdfDoc({ header: tOut('{name} — Aydınlatma Tasarım Raporu', { name: P.name || tOut('Proje') }), footer: [P.author, dateOut(P.date), 'VoltCAD'].filter(Boolean).join(' · '), title: tOut('{name} aydınlatma raporu', { name: P.name || tOut('Proje') }) });
  const pal = M.options?.palette || 'viridis';
  const rooms = M.rooms || [];
  const C = coverResult(M), { nOk, nBad } = C;

  // ---------- kapak ----------
  D.bookmark(tOut('Kapak'), 0);
  D.space(34);
  D.para(tOut('AYDINLATMA'), 22, { bold: true, gap: 2 });
  D.para(tOut('TASARIM RAPORU'), 22, { bold: true, gap: 10 });
  D.kv([[tOut('Proje'), P.name || '—'], [tOut('Yer'), P.location || '—'], [tOut('Yapı sahibi / işveren'), P.owner || '—'], [tOut('Hazırlayan'), P.author || '—'], [tOut('Tarih'), dateOut(P.date) || '—'], ...(P.ref ? [[tOut('Rapor no'), P.ref]] : []),
    [tOut('Hesap motoru'), M.engineLabel || tOut(ENGINES.direct)], [tOut('Kapsam'), tOut('{v} armatür tipi, {length} mahal / hesap alanı{v2}{v3}', { v: (M.types || []).length, length: rooms.length, v2: M.emergency ? tOut(', acil aydınlatma') : '', v3: M.energy?.rows?.length ? tOut(', enerji') : '' })]], 11, 48);
  if (rooms.length) {
    D.space(3);
    D.para(tOut('Uygunluk özeti: {nOk} mahal uygun ✓, {nBad} mahal uygun değil ✗, {length} mahal kontrol edilemedi (gereksinim ya da değer eksik).', { nOk, nBad, length: rooms.length - nOk - nBad }), 10.5, { bold: true, color: markColor(C.ok) });
  }
  for (const s of C.bad) D.para('✗ ' + s, 9.5, { bold: true, color: BADC, gap: 0.8 });
  for (const s of C.unk) D.para('? ' + s, 9.5, { bold: true, color: GREY, gap: 0.8 });
  if (M.skipped?.length) D.para(tOut('Rapora alınmayan mahaller (kullanıcı ayarı): {list}', { list: M.skipped.map((s) => roomOut(s.name)).join('; ') }), 9.5, { color: GREY });
  if (P.note) { D.space(3); D.para(P.note, 10); }
  D.space(8);
  D.para(tOut(RESPONSIBILITY), 8.5, { color: '0.3 0.3 0.35' });

  // ---------- 1. motor ve kabuller ----------
  D.newPage();
  D.bookmark(tOut('1. Proje ve kabuller'), 0);
  D.heading(tOut('1. Proje, kullanılan motor ve kabuller'));
  const kv = [
    [tOut('Kullanılan motor'), M.engineLabel || tOut(ENGINES.direct)],
    [tOut('Dolaylı bileşen'), M.engine === 'indirect' ? tOut('dahil (yaklaşık; kabuller aşağıda)') : tOut('dahil değil — sonuçlar gerçek değerin altında kalır')],
    [tOut('Bakım faktörü MF'), M.MF?.values?.length ? M.MF.values.map((v) => fmt(v, 2)).join(' / ') + tOut(' (mahal sonuçlarındaki değerler)') : '—'],
    [tOut('Hesap ızgarası'), M.grid?.rule || '—'],
  ];
  if (fin(M.grid?.default)) kv.push([tOut('FOTOMETRİ ızgara aralığı'), tOut('{default} m (proje kabulü)', { default: fmt(M.grid.default, 2) })]);
  if (fin(M.grid?.wp)) kv.push([tOut('Çalışma düzlemi'), tOut('{wp} m (proje kabulü)', { wp: fmt(M.grid.wp, 2) })]);
  kv.push([tOut('Gereksinim tablosu'), `${nameOut(M.rules?.label) || tOut('kullanıcı tablosu')}${M.rules?.verified ? tOut(' (kullanıcı doğruladı)') : tOut(' — DOĞRULANMAMIŞ: değerler TS EN 12464-1 ile kontrol edilmelidir')}`]);
  D.kv(kv, 9.5, 52);
  if (M.MF?.maint) {
    D.heading(tOut('Bakım faktörü açılımı (CIE 97:2005 yöntemi)'), 3);
    D.para('MF = LLMF · LSF · LMF · RSMF', 9);
    for (const l of M.MF.maint.lines) D.para(l, 8.5, { indent: 3, gap: 0.6 });
    D.para(tOut('Tablolar: {label}{v}', { label: M.MF.maint.tablesLabel || '—', v: M.MF.maint.verified ? tOut(' (kullanıcı doğruladı)') : tOut(' — doğrulanmamış örnek değerler') }), 8.5, { color: GREY });
  }
  D.heading(tOut('Kabuller'), 3);
  const assume = [...(M.assumptions || []),
    tOut('Aydınlık düzeyi E = MF · Σ k_i · I_i(C, γ) · cos ε_i / d_i² (nokta kaynak; ışık yayan alan, hesap noktası 5 × boyuttan yakınsa alt kaynaklara bölünür).'),
    tOut('Em: ızgara noktalarının aritmetik ortalaması; Uo = Emin / Em; g2 = Emin / Emax (TS EN 12464-1 tanımları). UGR: CIE 117 bağıntısı (UGRNOKTA sonuçları).'),
    tOut('Engel ve gölgelenme dikkate alınmaz. Fotometri dosyası ve armatür konumları kullanıcı girdisidir.'),
    tOut('Gereksinim değerleri mahal ayarından ya da kural tablosundaki profilden alınır; "–" değer hesaplanmadığı için karar verilemediğini gösterir.')];
  for (const a of assume) D.para('• ' + a, 8.8, { indent: 2, gap: 0.8 });
  if (M.rules?.profiles?.length) {
    D.heading(tOut('Kural tablosu profilleri'), 3);
    D.table([{ t: tOut('Ref.'), w: 12 }, { t: tOut('Ad'), w: 40 }, { t: tOut('Em lx'), w: 9, align: 'right' }, { t: 'Uo', w: 7, align: 'right' }, { t: 'UGRL', w: 8, align: 'right' }, { t: 'Ra', w: 7, align: 'right' }, { t: tOut('Not'), w: 17 }],
      M.rules.profiles.map((p) => [p.ref, nameOut(p.name), fmt(p.Em, 0), fmt(p.Uo, 2), fmt(p.UGRL, 0), fmt(p.Ra, 0), p.sample ? tOut('kurgusal örnek') : clauseOut(p.clause || '')]), { pt: 7.5 });
  }
  if (M.warnings?.length) { D.heading(tOut('Uyarılar'), 3); for (const w of M.warnings) D.para('! ' + toOut(w), 8.5, { color: BADC, gap: 0.6 }); }

  // ---------- 2. armatürler ----------
  const types = M.types || [];
  if (types.length) {
    D.newPage();
    D.bookmark(tOut('2. Armatürler'), 0);
    D.heading(tOut('2. Armatür listesi'));
    D.table([{ t: tOut('Kod'), w: 7 }, { t: tOut('Armatür'), w: 30 }, { t: tOut('Adet'), w: 7, align: 'right' }, { t: tOut('Φ lamba lm'), w: 11, align: 'right' }, { t: tOut('Φ armatür lm'), w: 12, align: 'right' },
      { t: tOut('P W'), w: 8, align: 'right' }, { t: tOut('η lm/W'), w: 9, align: 'right' }, { t: 'CCT', w: 8 }, { t: 'Ra', w: 6, align: 'right' }],
    types.map((t) => [t.id, `${t.name}${t.file && t.file !== t.name ? ` (${t.file})` : ''}`, fmt(t.count, 0), t.absolute ? tOut('mutlak') : fmt(t.lampFlux, 0), fmt(t.lumFlux, 0), fmt(t.watt, 1), fmt(t.efficacy, 1), t.cct || '—', fmt(t.ra, 0)]), { pt: 7.5 });
    D.para(tOut('Φ armatür: ışık dağılımının küresel integrali (I · sin γ, dγ ve dC üzerinden). η = Φ armatür / P. Güç ve renk verisi fotometri dosyasındaki (EULUMDAT lamba seti / IES) değerlerdir.'), 8, { color: GREY });
    if (M.options?.typePages !== false) {
      for (const t of types) {
        D.newPage();
        D.bookmark(`${t.id} — ${t.name}`, 1);
        D.heading(tOut('Armatür veri sayfası — {id}: {name}', { id: t.id, name: t.name }), 2);
        D.kv([[tOut('Dosya / biçim'), `${t.file || '—'} (${t.format || '—'})`], ...(t.maker ? [[tOut('Üretici (dosyadan)'), t.maker]] : []),
          [tOut('Lamba akısı'), t.absolute ? tOut('mutlak fotometri') : `${fmt(t.lampFlux, 0)} lm${t.fluxScale !== 1 ? tOut(' (kullanıcı ölçeği {fluxScale})', { fluxScale: fmt(t.fluxScale, 4) }) : ''}`],
          [tOut('Armatür akısı (dağılımdan)'), `${fmt(t.lumFlux, 0)} lm${t.LOR != null ? ` · LOR ${pctOut(fmt(t.LOR, 1))}` : ''}`],
          [tOut('Güç / etkinlik'), `${fmt(t.watt, 1)} W / ${fmt(t.efficacy, 1)} lm/W`], [tOut('Renk sıcaklığı / Ra'), `${t.cct || '—'} / ${fmt(t.ra, 0)}`],
          ['Imax', `${fmt(t.Imax, 0)} cd`], [tOut('Işık yayan alan'), t.emitL || t.emitW ? `${fmt(t.emitL, 3)} × ${fmt(t.emitW, 3)} m` : '—'], [tOut('Projedeki adet'), fmt(t.count, 0)]], 9, 52);
        for (const w of t.warnings || []) D.para('! ' + toOut(w), 8, { color: BADC, gap: 0.4 });
        if (t._T?.ph) {
          try {
            const Pd = polarData(t._T.ph, { pairs: DEFAULT_PAIRS, unit: 'cdklm', type: t._T, step: 2 });
            const fg = figure(D, 112);
            D.text(fg.x, fg.top - 3, tOut('Işık dağılım eğrisi (polar LVK)'), 9, { bold: true });
            drawPolar(D, Pd, fg.x + fg.w / 2, fg.y + 62, 42);
            D.text(fg.x + fg.w / 2, fg.y + 2, tOut('{unit} ({basis}); γ = 0° aşağı', { unit: Pd.unit, basis: Pd.basis }), 6.5, { align: 'center', color: GREY });
          } catch (err) { D.para(tOut('Polar eğri çizilemedi: {message}', { message: err.message }), 8.5, { color: BADC }); }
        }
      }
    }
  }

  // ---------- 3. mahaller ----------
  if (rooms.length) {
    D.newPage();
    D.bookmark(tOut('3. Mahaller'), 0);
    D.heading(tOut('3. Mahaller — sonuç ve uygunluk özeti'));
    D.table([{ t: tcOut('aydınlatma', 'Mahal'), w: 24 }, { t: tOut('Alan m²'), w: 9, align: 'right' }, { t: tOut('Em lx'), w: 9, align: 'right' }, { t: 'Uo', w: 7, align: 'right' }, { t: 'UGR', w: 7, align: 'right' },
      { t: 'Ra', w: 6, align: 'right' }, { t: 'LPD W/m²', w: 10, align: 'right' }, { t: tOut('Profil'), w: 11 }, { t: tOut('Sonuç'), w: 8, align: 'center' }],
    rooms.map((R) => {
      const colors = []; colors[8] = markColor(roomResult(R));
      return { cells: [roomOut(R.name), fmt(R.area, 1), fmt(R.stats?.Em, 0), fmt(R.stats?.Uo, 2), R.ugr?.below10 ? '<10' : fmt(R.ugr?.value, 1), fmt(R.Ra, 0), lpdText(R.lpd, R.lpdBasis), R.req?.profile || '—', R.stale || R.old?.length ? tOut('BAYAT') + (R.fail ? ' ✗' : '') : mark(R.ok)], colors };
    }), { pt: 7.5 });
    staleNote(D, rooms);
    D.para(tOut('✓ uygun · ✗ uygun değil · – kontrol edilemedi (gereksinim tanımlı değil ya da değer hesaplanmadı). Ayrıntı ve gerekli değerler mahal sayfalarındadır.'), 8, { color: GREY });
    if (rooms.some((R) => R.lpd != null && R.lpdBasis === 'calc')) D.para(tOut(LPD_CALC_NOTE), 8, { color: GREY });
    if (M.options?.roomPages !== false) {
      rooms.forEach((R, idx) => {
        D.newPage();
        D.bookmark(roomOut(R.name), 1);
        D.heading(`3.${idx + 1} ${roomOut(R.name)}`, 2);
        D.kv([[tOut('Kaynak'), tOut('{src} hesabı{v}', { src: R.src, v: R.date ? ` (${dateOut(R.date)})` : '' })], [tOut('Alan'), `${fmt(R.area, 2)} m²`], [tOut('Çalışma düzlemi / ölçü'), `${fmt(R.wp, 2)} m / ${R.measure || 'Eh'}`],
          [tOut('Bakım faktörü MF'), fmt(R.MF, 2)], [tOut('Armatür'), tOut('{nLum} adet{v}', { nLum: fmt(R.nLum, 0), v: R.counts?.size ? ` (${[...R.counts].map(([k, v]) => `${k} ×${v}`).join(', ')})` : R.typesText ? ` (${R.typesText})` : '' })],
          ...(R.grid ? [[tOut('Izgara'), R.grid]] : []), [tOut('Gereksinim profili'), R.req?.profile ? `${R.req.profile}${R.req.profileName ? ` — ${nameOut(R.req.profileName)}` : ''}${R.req.sample ? tOut(' (kurgusal örnek)') : ''}` : tOut('atanmamış')]], 9, 46);
        staleNote(D, [R]);
        if (R.plan) {
          const fg = figure(D, 92);
          const img = drawPlan(D, R.plan, { x: fg.x, y: fg.y, w: fg.w, h: fg.h - 2 }, { palette: pal });
          D.para(tOut('Plan: mahal sınırı, armatürler (tip kodu){v}; hesap çerçevesinde.', { v: img ? tOut(' ve sahte renkli aydınlık düzeyi (son ızgara hesabı)') : '' }), 7.5, { color: GREY });
        }
        D.heading(tOut('Hesap yüzeyleri'), 3);
        D.table([{ t: tOut('Yüzey'), w: 24 }, { t: tOut('Tür'), w: 16 }, { t: tcOut('büyüklük', 'Ölçü'), w: 7 }, { t: tOut('Em lx'), w: 8, align: 'right' }, { t: 'Emin', w: 8, align: 'right' }, { t: 'Emax', w: 8, align: 'right' },
          { t: 'Uo', w: 6, align: 'right' }, { t: 'g2', w: 6, align: 'right' }, { t: tOut('Gerekli Em / Uo'), w: 12, align: 'right' }, { t: '', w: 8, align: 'center' }],
        (R.surfaces || []).map((s) => {
          const okS = s.main ? R.checks?.filter((c) => c.key === 'Em' || c.key === 'Uo') : null;
          const ok = s.main ? verdict(okS) : s.ok;
          const rEm = s.main ? R.req?.Em : s.reqEm, rUo = s.main ? R.req?.Uo : s.reqUo;
          const cells = [roomOut(s.name), s.role, s.measure, fmt(s.Em, 1), fmt(s.Emin, 1), fmt(s.Emax, 1), fmt(s.Uo, 2), fmt(s.g2, 2), rEm != null || rUo != null ? `${fmt(rEm, 0)} / ${fmt(rUo, 2)}` : '—', s.stale ? tOut('BAYAT') : mark(ok)];
          const colors = []; colors[9] = markColor(ok);
          return { cells, colors };
        }), { pt: 7.5 });
        D.heading(tOut('Uygunluk'), 3);
        if (R.checks?.length) {
          D.table([{ t: tOut('Ölçüt'), w: 30 }, { t: tOut('Hesaplanan'), w: 14, align: 'right' }, { t: tOut('Koşul'), w: 18, align: 'center' }, { t: tOut('Sonuç'), w: 10, align: 'center' }],
            R.checks.map((c) => { const d = c.key === 'Uo' ? 2 : c.key === 'UGR' ? 1 : 0; const colors = []; colors[3] = markColor(c.ok); return { cells: [c.label, c.value == null ? tOut('hesaplanmadı') : fmt(c.value, d), `${c.op} ${fmt(c.req, d)}`, mark(c.ok)], colors }; }), { pt: 8 });
          D.para(tOut('Sonuç: {v}', { v: R.ok === true ? tOut('UYGUN ✓') : roomResult(R) === false ? tOut('UYGUN DEĞİL ✗') : tOut('KONTROL EDİLEMEDİ –') }), 10, { bold: true, color: markColor(roomResult(R)) });
        } else D.para(tOut('Bu mahal için gereksinim tanımlı değil (profil atanmamış) — uygunluk kontrol edilemedi. AYDRAPOR iletişim kutusunda mahale profil ya da değer atayın.'), 8.8, { color: GREY });
        if (R.ugr?.runs?.length) D.para(tOut('UGR noktaları: {v}', { v: R.ugr.runs.map((u) => tOut('{name} ({n} nokta, en büyük {v}{v2})', { name: roomOut(u.name), n: u.n, v: u.below10 ? '<10' : fmt(u.max, 1), v2: u.LbSrc ? `, Lb: ${u.LbSrc}` : '' })).join('; ') }), 8.5);
        if (R.lpd != null) D.para(tOut('Güç yoğunluğu: ΣP = {P} W → LPD = {lpd} W/m²{v}', { P: fmt(R.P, 1), lpd: lpdText(R.lpd, R.lpdBasis), v: R.lpdNorm != null ? `, ${fmt(R.lpdNorm, 2)} W/(m²·100 lx)` : '' }), 8.5);
        if (R.lpd != null && R.lpdBasis === 'calc') D.para(tOut(LPD_CALC_NOTE), 8, { color: GREY });
        else if (R.lpdBasis === 'task' && R.P != null) D.para(tOut('Görev alanı / çevre yüzeyi: üstündeki armatürler ΣP = {P} W — mahal güç yoğunluğu (LPD) değildir, enerji tablosuna alınmadı.', { P: fmt(R.P, 1) }), 8.5, { color: GREY });
        if (M.engine === 'direct') D.para(tOut(DIRECT_NOTE), 8, { color: GREY });
      });
    }
    if (M.ugrOther?.length) {
      D.heading(tOut('Mahale bağlanmamış UGR noktaları'), 2);
      D.table([{ t: tOut('Ad'), w: 20 }, { t: tOut('Nokta'), w: 8, align: 'right' }, { t: tOut('UGR maks'), w: 10, align: 'right' }, { t: tOut('Armatür'), w: 30 }, { t: tOut('Lb kaynağı'), w: 22 }],
        M.ugrOther.map((u) => [roomOut(u.name), fmt(u.n, 0), u.below10 ? '<10' : fmt(u.max, 1), u.used || '—', u.LbSrc || '—']), { pt: 7.5 });
    }
  }

  // ---------- 4. acil ----------
  const E = M.emergency;
  if (E) {
    D.newPage();
    D.bookmark(tOut('4. Acil aydınlatma'), 0);
    D.heading(tOut('4. Acil aydınlatma (EN 1838)'));
    D.kv([[tOut('Sınır tablosu'), `${E.rulesLabel || '—'}${E.verified ? tOut(' (kullanıcı doğruladı)') : tOut(' — doğrulanmamış')}`], [tOut('Acil armatür'), fmt(E.nLum, 0)], [tOut('Denetim zamanı'), dateTimeOut(E.at) || '—']], 9, 46);
    if (E.lines?.length) {
      D.table([{ t: tOut('Denetim'), w: 80 }, { t: tOut('Sonuç'), w: 10, align: 'center' }], E.lines.map((l) => { const colors = []; colors[1] = markColor(l.ok); return { cells: [l.text, mark(l.ok)], colors }; }), { pt: 7.8 });
    } else D.para(tOut('Etiketli kaçış yolu / anti-panik / yüksek risk alanı yok.'), 9);
    if (E.glare?.length) {
      D.table([{ t: tOut('Tip'), w: 10 }, { t: 'h m', w: 8, align: 'right' }, { t: tOut('Imax cd'), w: 10, align: 'right' }, { t: tOut('Sınır cd'), w: 10, align: 'right' }, { t: tOut('Kamaşma'), w: 10, align: 'center' }],
        E.glare.map((g) => { const colors = []; colors[4] = markColor(g.ok); return { cells: [g.typeId, fmt(g.h, 2), fmt(g.Imax, 0), fmt(g.limit, 0), mark(g.ok)], colors }; }), { pt: 7.8 });
    }
    const bad = (E.findings || []).filter((f) => f.severity !== 'info');
    if (bad.length) { D.heading(tOut('Bulgular'), 3); for (const f of bad) D.para(`• ${toOut(f.message)}${f.clause ? ` [${clauseOut(f.clause)}]` : ''}`, 8.5, { indent: 2, gap: 0.5, color: f.severity === 'error' ? BADC : GREY }); }
    for (const s of E.issues || []) D.para('! ' + toOut(s), 8, { color: GREY, gap: 0.4 });
    D.para(tOut('Not: {text}', { text: E.disclaimer || tOut(RESPONSIBILITY) }), 8.5, { color: '0.3 0.3 0.35' });
  }

  // ---------- 5. enerji ----------
  const EN = M.energy;
  if (EN?.rows?.length) {
    D.newPage();
    D.bookmark(tOut('5. Enerji'), 0);
    D.heading(tOut('5. Enerji — güç yoğunluğu (LPD) ve LENI'));
    const hasLeni = EN.rows.some((r) => r.LENI != null);
    D.table([{ t: tcOut('aydınlatma', 'Mahal'), w: 26 }, { t: tOut('Alan m²'), w: 10, align: 'right' }, { t: 'ΣP W', w: 10, align: 'right' }, { t: 'LPD W/m²', w: 11, align: 'right' }, { t: 'W/(m²·100 lx)', w: 13, align: 'right' },
      ...(hasLeni ? [{ t: tOut('LENI kWh/(m²·a)'), w: 14, align: 'right' }] : []), { t: tOut('Sınır'), w: 10, align: 'right' }, { t: '', w: 5, align: 'center' }],
    EN.rows.map((r) => {
      const cells = [roomOut(r.name), fmt(r.area, 1), r.P == null ? (r.partial ? tOut('güç eksik') : '—') : fmt(r.P, 1), lpdText(r.LPD, r.basis), fmt(r.LPDn, 2), ...(hasLeni ? [fmt(r.LENI, 1)] : []), r.limit != null ? `${fmt(r.limit, 2)}${r.limitLabel ? ' ' + r.limitLabel : ''}` : '—', mark(r.ok)];
      const colors = []; colors[cells.length - 1] = markColor(r.ok);
      return { cells, colors };
    }), { pt: 7.5 });
    staleNote(D, EN.rows);
    D.para(tOut('LPD = ΣP / A; normalize LPD = LPD / (Em / 100 lx). Güç, fotometri dosyasındaki armatür (lamba seti) gücüdür; sürücü kayıpları dosyada yoksa dahil değildir. ΣP mahal sınırı içindeki armatürlerdir; görev alanı / yakın çevre yüzeyleri mahal olmadığından tabloya alınmaz.'), 8, { color: GREY });
    if (EN.rows.some((r) => r.basis === 'calc' && r.LPD != null)) D.para(tOut(LPD_CALC_NOTE), 8, { color: GREY });
    D.para(EN.source ? tOut('LENI ve sınırlar: {source}. {note}', { source: EN.source, note: EN.note }) : tOut('LENI (TS EN 15193-1) bu raporda hesaplanmadı — enerji birimi (LENI komutu) kayıtlıysa sonuçları buraya eklenir.'), 8, { color: GREY });
  }

  // ---------- eklenti sayfaları ----------
  for (const part of opts.parts || []) {
    if (typeof part?.render !== 'function') continue;
    try { D.newPage(); D.bookmark(part.label || part.key || tOut('Ek'), 0); part.render(D, { model: M, fmt, mark }); } catch (err) { D.para(tOut('Bölüm oluşturulamadı ({key}): {message}', { key: part.key || '', message: err.message }), 8.5, { color: BADC }); }
  }

  // ---------- sorumluluk ----------
  D.heading(tOut('Sorumluluk notu'));
  D.bookmark(tOut('Sorumluluk notu'), 0);
  D.para(tOut(RESPONSIBILITY), 9);
  D.para(tOut('Rapor VoltCAD ile oluşturuldu ({SCHEMA}). Ticari aydınlatma yazılımlarının rapor şablonları kullanılmamıştır; düzen VoltCAD\'e özgüdür.', { SCHEMA }), 8, { color: GREY });
  return D;
}

/** Rapor PDF baytları */
export async function lightReportPdf(model, opts = {}) { return buildLightReport(model, opts).build(); }

/** Elektrik hesap raporu bölümü (registerReportSection): kısa uygunluk özeti */
export function reportSection(D, model, f = fmt, ctx = null) {
  const rooms = model?.rooms || [];
  if (!rooms.length) return false;
  D.heading(tOut('Aydınlatma — mahal uygunluk özeti (TS EN 12464-1 gereksinim tablosuna göre)'), 2);
  D.para(tOut('Hesap motoru: {engineLabel}. Gereksinim tablosu: {label}{v}. Ayrıntılı rapor: AYDRAPOR komutu.', { engineLabel: model.engineLabel, label: nameOut(model.rules?.label) || '—', v: model.rules?.verified ? '' : tOut(' (DOĞRULANMAMIŞ)') }), 8.8);
  D.table([{ t: tcOut('aydınlatma', 'Mahal'), w: 24 }, { t: tOut('Em lx'), w: 9, align: 'right' }, { t: tOut('Gerekli Em'), w: 10, align: 'right' }, { t: 'Uo', w: 7, align: 'right' }, { t: tOut('Gerekli Uo'), w: 9, align: 'right' },
    { t: 'UGR / UGRL', w: 11, align: 'right' }, { t: 'LPD W/m²', w: 10, align: 'right' }, { t: tOut('Sonuç'), w: 8, align: 'center' }],
  rooms.map((R) => {
    const c = Object.fromEntries((R.checks || []).map((x) => [x.key, x]));
    const colors = []; colors[7] = markColor(roomResult(R));
    return { cells: [roomOut(R.name), f(R.stats?.Em, 0), f(R.req?.Em, 0), f(R.stats?.Uo, 2), f(R.req?.Uo, 2), `${R.ugr?.below10 ? '<10' : f(R.ugr?.value, 1)} / ${f(R.req?.UGRL, 0)}`, R.lpd == null ? f(null) : `${f(R.lpd, 2)}${R.lpdBasis === 'calc' ? '*' : ''}`, mark(roomResult(R))], colors };
  }), { pt: 7.5 });
  staleNote(D, rooms);
  // YUZEYHESAP, FOTOMETRİ ve UGR bölümlerinin sonuca adıyla yazdığı yüzey, bayat ya da eksik armatürlü sonuç burada yinelenmez
  const olc = (R, ok) => (R.checks || []).filter((c) => c.ok === ok && !((c.key === 'Em' || c.key === 'Uo') && ok === false && R.surfaces?.some((s) => s.main && s.ok === false))
    && !(ok == null && (R.stale || R.skipped || (c.key === 'UGR' && (R.ugr?.stale || R.ugr?.skipped))))).map((c) => c.key);
  const say = (ok) => rooms.map((R) => [R, [...olc(R, ok), ...(ok == null && R.checks?.length && !R.stale && (R.req?.missingProfile || !fin(R.req?.Em)) ? [tOut('Gerekli Em')] : [])]]).filter((x) => x[1].length).map(([R, k]) => `${roomOut(R.name)} (${[...new Set(k)].join(', ')})`);
  if (ctx) sectionVerdict(ctx, tOut('Aydınlatma — mahal uygunluk özeti (TS EN 12464-1 gereksinim tablosuna göre)'), { bad: say(false), unk: say(null) });
  if (rooms.some((R) => R.lpd != null && R.lpdBasis === 'calc')) D.para(tOut(LPD_CALC_NOTE), 8, { color: GREY });
  if (model.engine === 'direct') D.para(tOut(DIRECT_NOTE), 8, { color: GREY });
  return true;
}

export const _internal = { chk, textW, colorAt, figure };
