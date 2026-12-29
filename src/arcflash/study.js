// Ark parlaması çalışması: her bara × her işletme modu × (Ibf max / min) × (tam / azaltılmış Iarc) — saf mantık.
//
// Girdi:
//   sc     getShortCircuit() sonucu (src/net/shortcircuit.js scAnalyze): buses[{id, name, …}], modes[{id, name}],
//          perMode Map(modeId → {max: {buses: Map(id → {Ik3 [A], Un [V], Z1 {R, X}, infinite})}, min: {…}})
//   state  proje verisi "arcflash" (normalizeState): ayarlar + bara başına donanım / koruma / etiket bilgisi
//   tcc    TCC çalışmasının cihazları (src/tcc/*, voltcad.tcc/1) — açma süresi tmax(I) (en geç toplam açma)
//   mv     OG koruma (src/mvprot.js) cihazları — deviceTime(dev, I, 0, 'down') + kesici açma süresi
//   lookup katalog kimliği → kayıt (IEC TR 61641 internalArc beyanı için)
// Sonuç: satırlar, bara başına zarf (en büyük olay enerjisi, belirleyici mod/durum), DGUV ve DC sonuçları, bulgular.
import { arcFlash, suggestTypical, typicalFor, OPEN_AIR, calToJ, levelOf, boundaryForThreshold } from './ieee1584.js';
import { dguvAssess, dcDoan, defaultDguvSettings, upgradeDguvSettings, DGUV_REV } from './dguv.js';
import { tripModel, ownCurve } from '../tcc/devices.js';
import { srcMissText } from '../rules/panel-level.js';
import { deviceTime, parsePoints } from '../mvprot.js';
import { decimalSep, getOutLang, t, tOut, numIn } from '../i18n.js';
import { csvRow, csvCellQ } from '../csvout.js';
import { toOut } from '../i18nout.js';
import { alanDenetimi } from '../karar.js';

export const STATE_VERSION = 1;
export const PROT_SOURCES = { manual: t('Elle süre'), tcc: t('TCC cihazı (en geç açma eğrisi)'), mvprot: t('OG koruma rölesi / sigortası') };
export const DEFAULT_SETTINGS = () => ({
  capT: false, capT_s: 2, thresholdCal: 40, report: false, dguv: false, dguvSettings: null,
  engineer: '', company: '', useMin: true, labelLang: 'trEn', labelW: 148, labelH: 105,
});
export const DEFAULT_STATE = () => ({ version: STATE_VERSION, settings: DEFAULT_SETTINGS(), buses: {} });

const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);
const fin = (v) => typeof v === 'number' && Number.isFinite(v);

/** Bara ayarı varsayılanı (gerilime göre Tablo 8/10 tipik sınıfı; doğrulanmalı) */
export function defaultBusCfg(Un_V = 400) {
  const t = suggestTypical((+Un_V || 400) / 1000);
  return {
    on: true, typical: t.key, config: t.config, G: t.G, D: t.D, H: t.H, W: t.W, Dp: t.Dp, equipLabel: '',
    Un_V: '', Ibf_kA: '', // boş: kısa devre hesabından; dolu: elle (kısa devre sonucu yoksa gerekli)
    prot: { src: 'manual', id: '', t_s: '', ratio: '', tOpen_s: '' },
    approach: { limited_mm: '', restricted_mm: '' },
    dc: { on: false, V: '', Ibf_kA: '', T_s: '', box: true, boxFactor: 3 },
    iac: { Ip_kA: '', t_s: '', criteria: '' }, enclosureId: '',
    dguv: { kP: '', kT: '', tk_s: '' },
    note: '',
  };
}

/** Eksik alanları tamamlar (yerinde) */
export function normalizeState(st) {
  if (!st || typeof st !== 'object') st = DEFAULT_STATE();
  st.version = STATE_VERSION;
  st.settings = { ...DEFAULT_SETTINGS(), ...(st.settings && typeof st.settings === 'object' ? st.settings : {}) };
  if (!st.buses || typeof st.buses !== 'object' || Array.isArray(st.buses)) st.buses = {};
  for (const [k, b] of Object.entries(st.buses)) st.buses[k] = normalizeBusCfg(b);
  // Eski DGUV ayarı: kT bölen olarak yorumlanıyordu (anlamı tersti). Eski kT değerleri kullanılmaz, yeniden girilmesi istenir.
  if (st.settings.dguvSettings && st.settings.dguvSettings.rev !== DGUV_REV) {
    st.settings.dguvSettings = upgradeDguvSettings(st.settings.dguvSettings);
    for (const b of Object.values(st.buses)) if (num(b.dguv?.kT) > 0) { b.dguv.kTold = num(b.dguv.kT); b.dguv.kT = ''; }
  }
  return st;
}
export function normalizeBusCfg(b, Un_V = 400) {
  const d = defaultBusCfg(Un_V);
  const o = b && typeof b === 'object' ? b : {};
  for (const [k, v] of Object.entries(d)) {
    if (!(k in o) || o[k] == null) o[k] = structuredClone(v);
    else if (v && typeof v === 'object' && !Array.isArray(v)) { if (typeof o[k] !== 'object') o[k] = structuredClone(v); else for (const [kk, vv] of Object.entries(v)) if (!(kk in o[k])) o[k][kk] = vv; }
  }
  return o;
}
/** Tipik sınıf seçilince boyutları doldurur */
export function applyTypical(cfg, key) {
  const t = typicalFor(key);
  if (!t) return cfg;
  Object.assign(cfg, { typical: key, config: t.config, G: t.G, D: t.D, H: t.H, W: t.W, Dp: t.Dp });
  return cfg;
}

// ---------------------------------------------------------------- açma süresi
const noCurve = (d) => t('{dev}: ısıl bölgedeki açma süresi üreticiye özgüdür — üretici eğrisini girin', { dev: d.name });
/**
 * Bara koruma cihazının açma süresi (s). I_A: arıza akımı (bara gerilimi tarafında, A); ratio ile cihaz tarafına çevrilir.
 * Etiketin süresi toplam açma eğrisinden gelir: eğri girilmemişse ya da akımı kapsamıyorsa süre bilinmez (t_s null, noTrip yok → Ek B sınırı da
 * uygulanmaz). noTrip yalnız cihazın bu akımda açmadığı bilindiğinde verilir.
 * @returns {{t_s, source, note, noTrip?}|null}
 */
export function protectionTime(cfg, I_A, { tcc = [], mv = [], Un_V = null } = {}) {
  const p = cfg?.prot || {};
  if (p.src === 'manual') {
    const tm = num(p.t_s);
    return tm > 0 ? { t_s: tm, source: 'elle', note: t('Kullanıcı girdisi') } : null;
  }
  if (p.src === 'tcc') {
    const d = tcc.find((x) => x.id === p.id);
    if (!d) return { t_s: null, source: 'TCC', note: t('TCC cihazı bulunamadı') };
    const ratio = num(p.ratio, 1) || 1;
    const m = tripModel(d);
    if (!m.ok) return { t_s: null, source: `TCC: ${d.name}`, note: m.errors[0] || t('model hatası') };
    // termik bölgede yalnız uç noktalar standarttır, aradaki biçim program kabulüdür (iaFor / tripIa ile aynı ölçüt): etikete giren süre ondan okunmaz
    if (m.std && !m.dev.parametric.t6 && I_A * ratio >= m.pickHi && I_A * ratio < m.std.magHi) return { t_s: null, source: `TCC: ${d.name}`, note: noCurve(d) };
    let tm = m.tmax(I_A * ratio), past = '';
    if (m.model === 'FUSE' || m.model === 'POINTS' || ownCurve(m.dev)) {
      const mx = (m.dev.curves.max || []).filter((p) => p?.[0] > 0 && p[1] > 0), last = mx.length ? Math.max(...mx.map((p) => +p[0])) * (m.dev.curves.unit === 'xIn' ? m.dev.device.In : 1) : 0;
      if (!mx.length) return { t_s: null, source: `TCC: ${d.name}`, note: t('{dev}: toplam açma eğrisi girilmedi', { dev: d.name }) };
      // son noktanın ötesinde I²t uzatması kabuldür, süreyi olduğundan kısa verebilir: son noktanın süresi (üst sınır) alınır
      if (I_A * ratio > last) { tm = m.tmax(last); past = t(' (eğrinin son noktası {last} A: onun süresi alındı)', { last: Math.round(last) }); }
    }
    if (!fin(tm)) return { t_s: null, source: `TCC: ${d.name}`, note: t('{I_A} A\'de açma yok (eğri dışında)', { I_A: Math.round(I_A * ratio) }), noTrip: true };
    const tOpen = num(p.tOpen_s, 0);
    // eksi kesici süresi toplam süreyi (ve olay enerjisini) küçültürdü: süre belirsiz
    if (tOpen < 0) return { t_s: null, source: `TCC: ${d.name}`, note: t('kesici açma süresi eksi olamaz') };
    return { t_s: tm + tOpen, source: `TCC: ${d.name}`, note: `tmax(${Math.round(I_A * ratio)} A) = ${numIn(t, tm, 3)} s${past}${tOpen ? ` + ${numIn(t, tOpen)} s` : ''}` };
  }
  if (p.src === 'mvprot') {
    const d = mv.find((x) => x.id === p.id);
    if (!d) return { t_s: null, source: 'OG koruma', note: t('OG koruma cihazı bulunamadı') };
    let ratio = num(p.ratio);
    if (!(ratio > 0)) {
      if (!(num(d.U) > 0) || !(Un_V > 0)) return { t_s: null, source: `OG: ${d.name}`, note: t('{dev}: gerilim (kV) girilmedi', { dev: d.name }) }; // akım oranı bilinmez
      ratio = Un_V / (num(d.U) * 1000);
    }
    const r = deviceTime(d, I_A * ratio, 0, 'down');
    if (d.kind === 'lvcb' && d.type !== 'MCCB' && fin(r?.t) && r.t > 0.1 + 1e-9) return { t_s: null, source: `OG: ${d.name}`, note: noCurve(d) };
    const mx = d.kind === 'fuse' ? parsePoints(d.ptsMax) : null;
    const gap = r?.gap && (!mx || mx.pts.length < 2 || mx.errors.length) ? r.gap : null; // en erken eğrinin hatası toplam açma süresini etkilemez
    if (gap) return { t_s: null, source: `OG: ${d.name}`, note: gap };
    if (r?.t === Infinity && r.late) return { t_s: null, source: `OG: ${d.name}`, note: r.late }; // kademesi eksik röle: açmadığı kesin değil
    if (!fin(r?.t)) return { t_s: null, source: `OG: ${d.name}`, note: r?.reason || t('açma yok'), ...(r?.t === Infinity ? { noTrip: true } : {}) };
    const tOpen = num(p.tOpen_s, 0);
    // röle süresi tek başına toplam açma süresi değildir (IEEE 1584 6.9): kesici süresi yoksa süre belirsiz → hesap ve etiket yok
    if (d.kind === 'relay' && !(tOpen > 0)) return { t_s: null, source: `OG: ${d.name}`, note: t('kesici açma süresi girilmedi (yalnız röle süresi: {t_s} s)', { t_s: numIn(t, r.t, 3) }), noBreaker: true };
    const note = `${r.stage || ''} t(${Math.round(I_A * ratio)} A) = ${numIn(t, r.t, 3)} s${d.kind === 'relay' ? t(' + kesici {tOpen} s', { tOpen: numIn(t, tOpen) }) : ''}`;
    return { t_s: r.t + (d.kind === 'relay' ? tOpen : 0), source: `OG: ${d.name}`, note };
  }
  return null;
}

// ---------------------------------------------------------------- bara listesi
/** Çalışmaya giren baralar: kısa devre sonucundaki baralar + sc dışı kayıtlar (elle eklenen her bara, DC baralar, Ibf ve Un'u elle girilmiş baralar) */
export function studyBuses(sc, state) {
  const out = [];
  const seen = new Set();
  for (const b of sc?.buses || []) {
    seen.add(b.id);
    const a = b.atMax || null;
    out.push({ id: b.id, name: b.name, Un_V: a?.Un ?? null, sc: b });
  }
  for (const [id, cfg] of Object.entries(state?.buses || {})) {
    if (seen.has(id) || !(id.startsWith('M:') || cfg?.dc?.on || (num(cfg?.Ibf_kA) && num(cfg?.Un_V)))) continue; // boş alan barayı listeden düşürmez: eksiği yazılır
    out.push({ id, name: cfg.name || id, Un_V: num(cfg.Un_V), sc: null, manual: true });
  }
  return out;
}

/** Bara × mod × durum için Ibf listesi: [{modeId, modeName, kase, Ibf_kA, Un_V, RX}] */
export function ibfCases(bus, cfg, sc, { useMin = true } = {}) {
  const man = num(cfg?.Ibf_kA);
  if (man > 0) return [{ modeId: null, modeName: 'elle', kase: 'elle', Ibf_kA: man, Un_V: num(cfg.Un_V) ?? bus.Un_V ?? null, RX: null }];
  const out = [];
  if (!sc?.perMode) return out;
  const names = new Map((sc.modes || []).map((m) => [m.id, m.name || m.id]));
  for (const [mid, r] of sc.perMode) {
    for (const kase of useMin ? ['max', 'min'] : ['max']) {
      const b = r?.[kase]?.buses?.get?.(bus.id);
      if (!b) continue;
      const Un = num(cfg?.Un_V) ?? b.Un ?? bus.Un_V;
      // kaynak verisi yoksa (S"kQ girilmemiş) kablo sonundaki Ibf de yalnız üst sınırdır: açma süresi olduğundan kısa çıkar
      const inf = !!(b.infinite || b.noSource);
      if (inf || !(b.Ik3 > 0)) { out.push({ modeId: mid, modeName: names.get(mid) || mid, kase, Ibf_kA: null, Un_V: Un, infinite: inf }); continue; }
      const Z = b.Z1;
      out.push({ modeId: mid, modeName: names.get(mid) || mid, kase, Ibf_kA: b.Ik3 / 1000, missing: b.missing || [], Un_V: Un, RX: Z && Z.X > 0 ? Z.R / Z.X : null });
    }
  }
  return out;
}

// ---------------------------------------------------------------- çalışma
/**
 * @param {{sc, state, tcc?, mv?, lookup?}} input
 * @returns {{rows, buses, issues, settings}}
 */
export function runArcStudy({ sc = null, state, tcc = [], mv = [], lookup = () => null } = {}) {
  const st = normalizeState(state ? state : DEFAULT_STATE());
  const S = st.settings;
  const rows = [], buses = [], issues = [];
  // text: dizgi ya da (T) => T('…', {…}) — işlev ise arayüz (t) ve çıktı (tOut; CSV / PDF) metni ayrı üretilir
  const issue = (code, severity, text, bus = null, data = {}) => issues.push({
    code, severity, text: typeof text === 'function' ? text(t) : text, textOut: typeof text === 'function' ? text(tOut) : text,
    busId: bus?.id ?? null, bus: bus?.name ?? null, data,
  });
  for (const bus of studyBuses(sc, st)) {
    const cfg = st.buses[bus.id] ? st.buses[bus.id] : normalizeBusCfg({}, bus.Un_V || 400);
    if (cfg.on === false) continue;
    const ent = { id: bus.id, name: bus.name, cfg, rows: [], unresolved: [], worst: null, dguv: null, dc: null, iac: null, configured: !!st.buses[bus.id] };
    buses.push(ent);
    // yazılmış ama olanaksız değer yerine kısa devre sonucu ya da varsayılan alınmaz: bara hesaplanmaz
    const dc = !!cfg.dc?.on, arti = { acik: true, bos: true };
    const girdi = (T) => alanDenetimi(dc ? (cfg.dc.box ? [[cfg.dc.boxFactor, T('Kutu çarpanı'), 1, 20]] : [])
      : [[cfg.Ibf_kA, T('Elle Ibf [kA] (boş: KISADEVRE)'), 0, 1000, arti], [cfg.Un_V, T('Elle Un [V] (boş: ağ modeli)'), 0, 1e6, arti],
        ...(cfg.prot?.src === 'manual' ? [] : [[cfg.prot?.ratio, T('Akım oranı (cihaz/bara)'), 0, 1e4, arti], [cfg.prot?.tOpen_s, T('Kesici açma süresi [s]'), 0, 10, { bos: true }]]),
        ...(S.capT ? [[S.capT_s, T('2 s sınırı'), 0, 60, { acik: true }]] : []), [S.thresholdCal, T('Kullanıcı eşiği [cal/cm²]'), 0, 1e4, { acik: true }],
        ...(S.dguv ? [[cfg.dguv?.kP, T('kP (boş: R/X\'ten)'), 0, 10, arti], [cfg.dguv?.tk_s, T('tk [s] (boş: koruma)'), 0, 60, arti]] : [])], T);
    if (girdi(t).length) { issue('ARC.GIRDI', 'unchecked', (T) => `${bus.name}: ${girdi(T).join('; ')}`, bus); continue; }
    // DC bara: Doan yöntemi (IEEE 1584 AC modeli uygulanmaz)
    if (cfg.dc?.on) {
      const r = dcDoan({ Vsys_V: num(cfg.dc.V), Ibf_kA: num(cfg.dc.Ibf_kA), T_s: num(cfg.dc.T_s), D_mm: num(cfg.D), box: !!cfg.dc.box, boxFactor: num(cfg.dc.boxFactor, 3) });
      ent.dc = r;
      if (!r.ok) issue('ARC.DC', 'unchecked', (T) => T('{name}: DC ark hesabı yapılamadı — {errors}', { name: bus.name, errors: r.errors.join('; ') }), bus);
      else if (r.E_cal > S.thresholdCal) issue('ARC.THRESH', 'warning', (T) => T('{name}: DC olay enerjisi {E_cal} cal/cm² > kullanıcı eşiği {thresholdCal} cal/cm² (yaygın uygulama — standart hükmü değildir)', { name: bus.name, E_cal: numIn(T, r.E_cal, 1), thresholdCal: numIn(T, S.thresholdCal) }), bus, { E_cal: r.E_cal });
      continue;
    }
    const cases = ibfCases(bus, cfg, sc, { useMin: S.useMin !== false });
    if (cases.some((c) => c.Ibf_kA != null && !(c.Un_V > 0))) { issue('ARC.GIRDI', 'unchecked', (T) => T('{name}: nominal gerilim Un girilmedi — hesaplanmadı, etiket üretilmez', { name: bus.name }), bus); continue; }
    if (!cases.length) { issue('ARC.NOSC', bus.manual ? 'unchecked' : 'info', (T) => T('{name}: kısa devre sonucu yok (KISADEVRE) ve elle Ibf girilmedi — hesaplanmadı', { name: bus.name }), bus); continue; }
    // kuplajın kapalı olduğu mod hesaplanmadı: bu baranın öteki uçtan beslendiği akım ve süre bilinmez, en kötü durum belirlenemez
    const cpl = num(cfg.Ibf_kA) > 0 ? [] : (bus.sc?.srcMiss || []).filter((s) => s.cpl);
    if (cpl.length) {
      ent.unresolved.push({ reason: 'mode', why: (T) => srcMissText(cpl, T) });
      issue('ARC.MOD', 'unchecked', (T) => T('{name}: {why} — en kötü durum belirlenemez, etiket üretilmez', { name: bus.name, why: srcMissText(cpl, T) }), bus);
    }
    for (const c of cases) {
      if (c.Ibf_kA == null) {
        // sonsuz kaynak: bara enerjili ama Ibf belirsiz → en kötü durum bilinemez (etiket / LISP değeri engellenir).
        // Ik3 = 0 (bu modda bara beslenmiyor) belirsizlik değildir, atlanır.
        if (c.infinite) {
          ent.unresolved.push({ modeId: c.modeId, modeName: c.modeName, kase: c.kase, reason: 'infinite' });
          issue('ARC.INF', 'unchecked', (T) => T('{name} ({modeName}, {kase}): sonsuz kaynak — Ibf belirsiz, hesaplanmadı (S"kQ girin); en kötü durum belirlenemez, etiket üretilmez', { name: bus.name, modeName: c.modeName, kase: c.kase }), bus);
        }
        continue;
      }
      // besleme yolunda boyu / kesiti girilmemiş kablo 0 ohm alındı: Ibf üst sınırdır, açma süresi olduğundan kısa çıkabilir
      if (c.missing?.length) {
        const list = c.missing.join(', ');
        ent.unresolved.push({ modeId: c.modeId, modeName: c.modeName, kase: c.kase, reason: 'missing', list });
        issue('ARC.EKSIK', 'unchecked', (T) => T('{name} ({modeName}, {kase}): kablo uzunluğu / kesiti girilmemiş ({list}) — Ibf yalnız üst sınır; en kötü durum belirlenemez, etiket üretilmez', { name: bus.name, modeName: c.modeName, kase: c.kase, list }), bus);
      }
      const Voc_kV = c.Un_V / 1000;
      const p = {
        config: cfg.config, Voc_kV, Ibf_kA: c.Ibf_kA, G_mm: num(cfg.G), D_mm: num(cfg.D), H_mm: num(cfg.H), W_mm: num(cfg.W), Dp_mm: num(cfg.Dp),
        tripTime: (Ia_kA) => protectionTime(cfg, Ia_kA * 1000, { tcc, mv, Un_V: c.Un_V }),
        capT_s: S.capT ? num(S.capT_s, 2) : null,
      };
      const res = arcFlash(p);
      const w = res.ok ? res[res.worst] : null;
      const row = {
        busId: bus.id, bus: bus.name, modeId: c.modeId, modeName: c.modeName, kase: c.kase, Un_V: c.Un_V, Ibf_kA: c.Ibf_kA, RX: c.RX, missing: c.missing || [],
        res, E_J: res.E, E_cal: res.E_cal, AFB_mm: res.AFB, T_ms: res.T_ms, Iarc_kA: w?.Iarc ?? res.Iarc?.Iarc ?? null,
        Tsource: w?.Tsource ?? res.full?.Tsource ?? '', Tnote: w?.Tnote ?? res.full?.Tnote ?? '', which: res.worst, inRange: res.inRange,
      };
      rows.push(row); ent.rows.push(row);
      if (!res.ok) { issue('ARC.NOTIME', 'unchecked', `${bus.name} (${c.modeName}, ${c.kase}): ${res.errors.join('; ')}`, bus); continue; }
      if (!res.inRange) issue('ARC.RANGE', 'warning', (T) => T('{name}: IEEE 1584-2018 model aralığı dışında — etiket üretilmez ({warnings})', { name: bus.name, warnings: res.warnings.join('; ') }), bus);
      for (const s of [res.full, res.reduced]) {
        if (s.noTrip && s.capped) issue('ARC.NOTRIP', 'warning', (T) => T('{name} ({modeName}, {kase}, {v} Iarc {Iarc} kA): koruma bu ark akımında açmıyor — kullanıcı seçimiyle {capT_s} s süre sınırı uygulandı (IEEE 1584 Ek B mühendislik kararı; zorunlu hüküm değildir)', { name: bus.name, modeName: c.modeName, kase: c.kase, v: s.which === 'full' ? T('tam') : T('azaltılmış'), Iarc: numIn(T, s.Iarc, 3), capT_s: numIn(T, S.capT_s) }), bus, { which: s.which, Iarc_kA: s.Iarc });
        const traw = s.T_raw_ms ?? s.T_ms;
        if (fin(traw) && traw > 2000) issue('ARC.T2S', 'warning', (T) => T('{name} ({modeName}, {kase}, {v} Iarc): ark süresi {traw} s > 2 s{v2}', { name: bus.name, modeName: c.modeName, kase: c.kase, v: s.which === 'full' ? T('tam') : T('azaltılmış'), traw: numIn(T, (traw / 1000), 2), v2: s.capped ? T(' — kullanıcı seçimiyle {capT_s} s\'de kesildi (IEEE 1584 Ek B mühendislik kararı; zorunlu hüküm değildir)', { capT_s: numIn(T, S.capT_s) }) : T(' — 2 s sınırı kullanıcı seçeneğidir (IEEE 1584 Ek B mühendislik kararı)') }), bus, { T_ms: traw, capped: s.capped });
      }
    }
    const ok = ent.rows.filter((r) => r.res.ok);
    ent.worst = ok.length ? ok.reduce((a, b) => (b.E_J > a.E_J ? b : a)) : null;
    const wr = ent.worst;
    if (wr) {
      if (wr.E_cal > S.thresholdCal) issue('ARC.THRESH', 'warning', (T) => T('{name}: olay enerjisi {E_cal} cal/cm² > kullanıcı eşiği {thresholdCal} cal/cm² (yaygın uygulama / kullanıcı eşiği — standart hükmü değildir)', { name: bus.name, E_cal: numIn(T, wr.E_cal, 1), thresholdCal: numIn(T, S.thresholdCal) }), bus, { E_cal: wr.E_cal });
      ent.thresholdBoundary_mm = boundaryForThreshold(wr.res, calToJ(S.thresholdCal));
      if (cfg.config !== 'VCB') issue('ARC.COEF', 'info', (T) => T('{name}: {config} katsayıları Ek D örnekleriyle sınanmadı — programdaki katsayıları IEEE 1584-2018 metniyle karşılaştırıp doğrulayın', { name: bus.name, config: cfg.config }), bus);
      if (S.dguv && levelOf(wr.Un_V / 1000) === 'lv') {
        // her işletme modu: güç modun en büyük akımıyla, tk modun bütün ark senaryolarının (en büyük / en küçük Ibf, tam / azaltılmış Iarc) en uzun açma
        // süresiyle (küçük ark akımında koruma geç açar). Süre gerçektir: Ek B sınırı DGUV'ye taşınmaz; açmayan ya da süresi bilinmeyen senaryoda tk yoktur
        const raw = (s) => (s?.capped ? s.T_raw_ms : s?.T_ms) ?? NaN;
        const assess = [...new Set(ent.rows.map((r) => r.modeId))].map((id) => {
          const rs = ent.rows.filter((r) => r.modeId === id), top = rs.reduce((a, b) => (b.Ibf_kA > a.Ibf_kA ? b : a)), tMs = Math.max(...rs.flatMap((r) => [raw(r.res.full), raw(r.res.reduced)]));
          const a = dguvAssess({ Un_V: top.Un_V, Ik3_kA: top.Ibf_kA, tk_s: num(cfg.dguv?.tk_s) ?? (fin(tMs) ? tMs / 1000 : null), a_mm: num(cfg.D), RX: top.RX, kP: num(cfg.dguv?.kP), kT: num(cfg.dguv?.kT), box: !OPEN_AIR.has(cfg.config), settings: S.dguvSettings || defaultDguvSettings() });
          a.missing = [...new Set(rs.flatMap((r) => r.missing))];
          // kesin yetersizlik en önde, sonra kontrol edilemeyen mod, en son en büyük enerji
          return { a, rank: !a.ok || a.missing.length ? 1 : a.classes.every((c) => c.pass === false) ? 2 : a.pick ? 0 : 1 };
        });
        const top = assess.reduce((a, b) => (b.rank > a.rank || (b.rank === a.rank && (b.a.W_LB_kJ ?? 0) > (a.a.W_LB_kJ ?? 0)) ? b : a));
        ent.dguv = top.a;
        // akımı bilinmeyen işletme modu varken "yeterli" denmez
        const open = top.rank === 0 && ent.unresolved.find((u) => u.reason === 'infinite' || u.reason === 'mode');
        if (open) ent.dguv = { ...top.a, ok: false, pick: null, classes: [], errors: [open.reason === 'mode' ? t('Kuplajın kapalı olduğu işletme modu hesaplanmadı: en kötü durum belirsiz') : t('Sonsuz kaynak: Ibf belirsiz')] };
        if (num(cfg.dguv?.kTold) > 0 && !(num(cfg.dguv?.kT) > 0)) issue('ARC.DGUV', 'warning', (T) => T('{name}: DGUV-I 203-077 — önceki kT = {kTold} değeri ters anlamda kullanılmıştı; kT = 1,0 (en olumsuz) alındı, kT değerini yeniden girin', { name: bus.name, kTold: numIn(T, cfg.dguv.kTold) }), bus);
        // Ibf yalnız üst sınırsa açma süresi (tk) alt sınır olabilir: beklenen ark enerjisi ve seçilen sınıf kesin değildir
        const undone = ent.dguv.missing.length ? missWhy(ent.dguv.missing) : !ent.dguv.ok ? ent.dguv.errors.join('; ') : !ent.dguv.pick && ent.dguv.classes.some((c) => c.pass == null) ? ent.dguv.warnings[0] : '';
        if (undone) issue('ARC.DGUV', 'unchecked', (T) => T('{name}: DGUV-I 203-077 değerlendirmesi kontrol edilemedi — {why}', { name: bus.name, why: typeof undone === 'function' ? undone(T) : undone }), bus);
        else if (!ent.dguv.pick) issue('ARC.DGUV', 'warning', (T) => T('{name}: DGUV-I 203-077 — beklenen ark enerjisi {W_LB_kJ} kJ, hiçbir kutu testi sınıfı (APC) yeterli değil', { name: bus.name, W_LB_kJ: numIn(T, ent.dguv.W_LB_kJ, 0) }), bus, { W_LB_kJ: ent.dguv.W_LB_kJ });
      }
    }
    // IEC TR 61641 iç ark beyanı (AG pano; ürün beyanı denetimi, hesap değildir)
    ent.missing = [...new Set(ent.rows.flatMap((r) => r.missing))];
    ent.iac = iacCheck(ent, cfg, lookup);
    for (const f of ent.iac.findings) issue(f.code, f.severity, (T) => `${bus.name}: ${T === tOut ? f.textOut ?? f.text : f.text}`, bus, f.data || {});
  }
  return { rows, buses, issues, settings: S };
}

/** Eksik kablo verisi gerekçesi (T: arayüz / çıktı çevirmeni) */
const missWhy = (list) => (T) => T('kablo verisi eksik ({list}): arıza akımı yalnız üst sınır', { list: list.join(', ') });

/**
 * IEC TR 61641 iç ark beyanı denetimi: beyan (Ip [kA], t [s], ölçüt) — bara ayarı ya da katalog kaydının internalArc alanı.
 * Ik3max > Ip → hata; ark süresi (en kötü senaryo) > t → uyarı; AG panoda beyan yok → bilgi.
 */
export function iacCheck(ent, cfg, lookup = () => null) {
  const findings = [];
  // text: arayüz dili, textOut: çıktı dili (CSV / PDF)
  const add = (code, severity, fn, data) => findings.push({ code, severity, text: fn(t), textOut: fn(tOut), ...(data ? { data } : {}) });
  const Un = ent.worst?.Un_V ?? ent.rows[0]?.Un_V ?? null;
  if (Un != null && Un > 1000) return { decl: null, findings };
  let decl = null;
  if (num(cfg.iac?.Ip_kA) > 0) decl = { Ip_kA: num(cfg.iac.Ip_kA), t_s: num(cfg.iac.t_s), criteria: cfg.iac.criteria || '', from: 'elle' };
  else if (cfg.enclosureId) {
    let rec = null;
    try { rec = lookup(cfg.enclosureId); } catch { rec = null; }
    const ia = rec?.internalArc || rec?.['x-internalArc'];
    if (ia && num(ia.Ip_kA) > 0) decl = { Ip_kA: num(ia.Ip_kA), t_s: num(ia.t_s), criteria: ia.criteria || '', from: `katalog ${cfg.enclosureId}` };
  }
  if (!ent.rows.length) return { decl, findings };
  if (!decl) {
    // yarım beyan: süre / ölçüt yazılmış ya da Ip geçersiz → "beyan yok" bilgisi yetmez
    const typed = [cfg.iac?.Ip_kA, cfg.iac?.t_s, cfg.iac?.criteria].some((v) => v != null && String(v).trim() !== '');
    if (typed) add('ARC.IAC.VERI', 'unchecked', (T) => T('IEC TR 61641: iç ark beyanının {v} değeri eksik ya da olanaksız ({from}) — kontrol edilemedi', { v: 'Ip [kA]', from: 'elle' }));
    else add('ARC.IAC.NODATA', 'info', (T) => T('IEC TR 61641 iç ark beyanı yok (pano üreticisinin test beyanını girin ya da katalog kaydına IAC ekleyin)'));
    return { decl, findings };
  }
  // beyan eksik ya da olanaksızsa (Ip A, t_s ms olarak yazılmış) ilgili denetim yapılmış sayılmaz; sınırlar olabilirlik ölçütüdür
  const ipOk = decl.Ip_kA <= 1000, tOk = decl.t_s > 0 && decl.t_s <= 10;
  if (!ipOk || !tOk) add('ARC.IAC.VERI', 'unchecked', (T) => T('IEC TR 61641: iç ark beyanının {v} değeri eksik ya da olanaksız ({from}) — kontrol edilemedi', { v: [!ipOk && 'Ip [kA]', !tOk && 't [s]'].filter(Boolean).join(', '), from: decl.from }));
  // boyu / kesiti girilmemiş kablo: Ibf yalnız üst sınır, açma süresi alt sınır olabilir. Üst sınır bile Ip'yi aşmıyorsa akım
  // denetimi, alt sınır bile t'yi aşıyorsa süre denetimi kesin sayılmaz; süre ters zaman eğrisinde yalnız uzar.
  const miss = [...new Set(ent.rows.flatMap((r) => r.missing || []))];
  if (miss.length) add('ARC.IAC.VERI', 'unchecked', (T) => T('IEC TR 61641: iç ark denetimi kontrol edilemedi — {why}', { why: missWhy(miss)(T) }));
  const IkMax = Math.max(...ent.rows.filter((r) => fin(r.Ibf_kA)).map((r) => r.Ibf_kA));
  const IkSure = Math.max(...ent.rows.filter((r) => fin(r.Ibf_kA) && !r.missing?.length).map((r) => r.Ibf_kA)); // yalnız kesin akımlar
  if (fin(IkMax) && IkMax > decl.Ip_kA && IkSure > decl.Ip_kA) add('ARC.IAC.IP', 'error', (T) => T('IEC TR 61641: Ik3max {IkMax} kA > beyan edilen iç ark test akımı Ip {Ip_kA} kA ({from})', { IkMax: numIn(T, IkMax, 2), Ip_kA: numIn(T, decl.Ip_kA), from: decl.from }), { IkMax, Ip: decl.Ip_kA });
  const tMax = Math.max(...ent.rows.filter((r) => r.res.ok).flatMap((r) => [r.res.full?.T_raw_ms ?? r.res.full?.T_ms, r.res.reduced?.T_raw_ms ?? r.res.reduced?.T_ms]).filter(fin));
  if (tOk && fin(tMax) && tMax / 1000 > decl.t_s) add('ARC.IAC.T', 'warning', (T) => T('IEC TR 61641: açma süresi {tMax} s > beyan edilen ark süresi {t_s} s ({from})', { tMax: numIn(T, (tMax / 1000), 3), t_s: numIn(T, decl.t_s), from: decl.from }), { t: tMax / 1000, tDecl: decl.t_s });
  // Ek B sınırı yalnız kişinin maruz kalma süresidir: koruma açmıyorsa ark sürer, beyan edilen süre aşılır
  if (tOk && ent.rows.some((r) => r.res.full?.noTrip || r.res.reduced?.noTrip)) add('ARC.IAC.T', 'warning', (T) => T('IEC TR 61641: koruma ark akımında açmıyor, ark beyan edilen {t_s} s içinde sönmez ({from})', { t_s: numIn(T, decl.t_s), from: decl.from }), { t: null, tDecl: decl.t_s });
  return { decl, findings };
}

/** Sonuç tablosu (CSV / rapor) satırları */
export const RESULT_COLS = [t('Bara'), t('Mod'), t('Durum'), 'Un [V]', 'Ibf [kA]', 'Iarc [kA]', t('Senaryo'), 'T [ms]', t('Süre kaynağı'), 'E [J/cm²]', 'E [cal/cm²]', 'AFB [mm]', t('Aralıkta'), t('Yöntem')];
/** CSV başlığı: belgenin çıktı dilinde (arayüz tablosu RESULT_COLS'u kullanır) */
const resultColsOut = () => [tOut('Bara'), tOut('Mod'), tOut('Durum'), 'Un [V]', 'Ibf [kA]', 'Iarc [kA]', tOut('Senaryo'), 'T [ms]', tOut('Süre kaynağı'), 'E [J/cm²]', 'E [cal/cm²]', 'AFB [mm]', tOut('Aralıkta'), tOut('Yöntem')];
/** @param {{out?: boolean}} o out: dosyaya yazılacak (çıktı dili) — varsayılan arayüz dili */
export function resultRows(R, { out = false } = {}) {
  const ds = out ? decimalSep(getOutLang()) : decimalSep();
  const f = (v, d = 2) => (v == null || v === '' || !fin(v) ? '' : (+v).toFixed(d).replace('.', ds));
  const ac = R.rows.map((r) => [r.bus, r.modeName, r.kase, f(r.Un_V, 0), `${r.missing?.length ? '≤ ' : ''}${f(r.Ibf_kA, 3)}`, f(r.Iarc_kA, 3), r.which === 'reduced' ? (out ? tOut('azaltılmış') : t('azaltılmış')) : r.which === 'full' ? (out ? tOut('tam') : t('tam')) : '', f(r.T_ms, 1), r.Tsource, f(r.E_J, 2), f(r.E_cal, 2), f(r.AFB_mm, 0), r.inRange ? (out ? tOut('evet') : t('evet')) : (out ? tOut('hayır') : t('hayır')), ['IEEE 1584-2018', r.res.config].filter(Boolean).join(', ')]);
  // DC baralar (Doan): mod, durum ve senaryo yok; gerilim, akım ve süre bara girdisidir
  const dc = R.buses.filter((b) => b.dc).map((b) => { const q = b.cfg.dc, r = b.dc; return [b.name, 'DC', '', f(num(q.V), 0), f(num(q.Ibf_kA), 3), f(r.Iarc_kA, 3), '', f(num(q.T_s) == null ? null : num(q.T_s) * 1000, 1), out ? tOut('elle') : t('elle'), f(r.E_J, 2), f(r.E_cal, 2), f(r.AFB_mm, 0), '', `Doan${r.factor > 1 ? ` ×${String(r.factor).replace('.', ds)}` : ''}`]; });
  return [...ac, ...dc];
}
/** CSV (; ayraçlı, UTF-8 BOM) */
export function arcCsv(R, { title = null } = {}) {
  title = title ?? tOut('VoltCAD ark parlaması çalışması (IEEE 1584-2018)');
  const lines = [csvCellQ(title), csvRow(resultColsOut(), csvCellQ), ...resultRows(R, { out: true }).map((r) => csvRow(r, csvCellQ))];
  if (R.issues.length) { lines.push(''); lines.push(csvCellQ(tOut('Bulgular'))); for (const i of R.issues) lines.push(csvRow([i.severity, i.code, i.textOut ?? toOut(i.text)], csvCellQ)); }
  return '﻿' + lines.join('\r\n');
}
