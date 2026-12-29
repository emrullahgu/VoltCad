// GES / BESS (dağıtık üretim) bağlantı ön değerlendirmesi (Dalga 2e-10) — saf mantık, DOM yok.
// Ağ modeli: src/net/model.js (kaynak türleri 'pv' FV evirici, 'storage' depolama eviricisi) · modlar: src/net/opmodes.js
// Yük akışı: src/net/loadflow.js (buildLfNetwork + solveLoadFlow) · Kısa devre: src/net/shortcircuit.js (solveMode) ve
// src/sc60909.js (converterSource, faultCurrents) · Eşikler: src/net/dgregs.js + data/regs/tr-lisanssiz.json
// Arayüz: src/ext/gridconn.js (GESBAGLANTI) · Belge: docs/features/gridconn.md · Testler: tests/gridconn*.test.js
//
// Sorumluluk paylaşımı (araştırma belgesi 2026-12-01 §2.2.6): FV DC tarafı (Voc, string) src/pv/strings.js'tedir; bu modül
// yalnız AC bağlantı çalışmasını yapar ve evirici kısa devre katkısını invSC(src) ile kısa devre çekirdeğine verir.
//
// Durumlar (her biri faz bazında yük akışıdır; kaynak eviricileri sabit güç enjeksiyonudur, gerilim ayarlı kaynak DEĞİL):
//   ref     üretim yok, en düşük yük (minLoad %)                         → gerilim yükselmesinin referansı
//   maxgen  en yüksek üretim (FV tam güç, BESS seçilen kipte), en düşük yük → gerilim yükselmesi, ters güç, ihracat
//   normal  üretim yok, en yüksek yük (maxLoad %)                         → ters güç karşılaştırması (dal yönü)
//   charge  FV yok, BESS şarjda, en yüksek yük (yalnız depolama varsa)    → gerilim düşümü ve trafo yüklenmesi
//
// Bağıntılar (kendi türetimimiz; standart metni kopyalanmadı):
//   Gerilim yükselmesi (fazörsel): ΔU% = max_faz (Uop,maxgen − Uop,ref)   (Uop: anma faz-nötr gerilimine göre %)
//   Yaklaşık (doğrusal) karşılaştırma: ΔU% ≈ 100·(R·ΔP + X·ΔQ) / U²       (R, X: bağlantı noktasından kaynağa Thevenin;
//       ΔP, ΔQ: üretimle değişen ihraç gücü, şebekeye doğru +; Q > 0 kapasitif / aşırı uyarmalı çalışma)
//   OG bağlantı noktası (OG şebeke + trafo kaynağı): ZQ = U²/S"kQ,min (AG'ye indirgenmiş), XQ = ZQ/√(1 + (R/X)²) — aynı formül
//   Evirici kısa devre katkısı: akım sınırlı kaynak Ik = k·Ir, Ir = Sr/(√3·Ur) (3 faz) ya da Ir = Sr/U0 (tek faz; U0 faz-nötr:
//       Ur ≤ 250 V ise Ur faz-nötr kabul edilir, değilse U0 = Ur/√3); k ürün / kullanıcı verisidir (≈ 1,0–1,5),
//       IEC 60909-0:2016'daki tam dönüştürücülü santral birimi yaklaşımıyla aynı yapı (madde numarası doğrulanmalı);
//       ağ içi dağılım shortcircuit.js / sc60909.js faultCurrents süperpozisyonuyla
//   Ters güç: maxgen'de kaynak (trafo) P < 0 ya da dal yönünün normal duruma göre dönmesi
//   Sempatik açma (yönsüz koruma) göstergesi: dalın aşağısındaki eviricilerin Σ Ik sınırı > dal korumasının ani açma eşiği
//       (feeder.Ii, yoksa eğri alt sınırı m·In — IEC 60898-1 ani açma bölgeleri B 3–5, C 5–10, D 10–20·In; alt sınır alınır).
//       Σ Ik birkaç·In ise termik (dakika) bölgesindedir; arıza süresinde açma beklenmez, gösterge yalnız ani bölgeye bakar.
import P from '../../data/tcc/tolerance-presets.json' with { type: 'json' };
import * as X from './cmatrix.js';
import { buildLfNetwork, solveLoadFlow, summarize, normalizeLfSettings, pickMode, LF_SOLVERS, cableImpedance, sourceModel, X_DEFAULT } from './loadflow.js';
import { sourceZUnknown } from './eksikboy.js';
import { topology } from './opmodes.js';
import { powerMismatchText } from '../netgraph.js';
import { incomerSwitches, resolveBus, natural, SOURCE_KINDS } from './model.js';
import { solveMode, normalizeSc, scUpper, scUpperNote } from './shortcircuit.js';
import { converterSource } from '../sc60909.js';
import { DEFAULT_REGS, applyRegOverrides, normalizeRegOverrides, normalizeRegs, regClause, DURUM_TR } from './dgregs.js';
import { t, tOut, numLocale, getOutLang, decimalSep, tcOut } from '../i18n.js';
import { tName } from '../i18n-data.js';
import { csvRow, csvValue } from '../csvout.js';
import { toOut } from '../i18nout.js';

export const DG_VERSION = 1;
export const DG_KINDS = new Set(['pv', 'storage']);
export const BESS_MODES = { discharge: t('Deşarj (en kötü: üretimle birlikte)'), charge: t('Şarj (FV fazlasını depolar)'), idle: t('Boşta') };
export const Q_MODES = { cap: t('Kapasitif (Q verir — gerilimi yükseltir)'), ind: t('Endüktif (Q çeker — gerilimi düşürür)') };
export const CONNS = { '3F': t('3 faz'), L1: t('L1 (tek faz)'), L2: t('L2 (tek faz)'), L3: t('L3 (tek faz)') };
export const PCC_LEVELS = { auto: t('Otomatik (kaynak türünden)'), AG: 'AG', OG: t('OG (trafo OG tarafı, yaklaşık)') };
export const CASES = {
  ref: t('Üretim yok, en düşük yük'),
  maxgen: t('En yüksek üretim, en düşük yük'),
  normal: t('Üretim yok, en yüksek yük'),
  charge: t('Depolama şarjda, FV yok, en yüksek yük'),
};
export const DG_REFS = {
  rise: t('ΔU = (R·P + X·Q)/U² doğrusal yaklaşımı ve faz bazında yük akışı farkı'),
  inv: t('Evirici: akım sınırlı kaynak k·Ir (ürün verisi); IEC 60909-0:2016 tam dönüştürücülü birim yaklaşımı (madde numarası doğrulanmalı)'),
  sc: t('IEC 60909-0:2016 eşdeğer gerilim kaynağı + evirici süperpozisyonu'),
  en50160: t('EN 50160 AG besleme gerilimi değişimi Un ± %10 (madde 4.2.2, baskıya göre doğrulanmalı)'),
  disclaimer: t('Bağlantı Görüşü Ön Değerlendirmesi — resmî başvuru formu, bağlantı görüşü ya da mevzuat yorumu değildir; eşikler kullanıcı doğrulamalıdır.'),
};
/** Bulgu kodları → {severity, title, fix} (src/ext/gridconn.js kural paketi bunları kullanır) */
export const DG_CODES = {
  'GEN.NONE': { severity: 'info', title: t('Ağ modelinde FV / depolama kaynağı yok'), fix: t('AGMODELI ile FV evirici ya da depolama kaynağı ekleyin') },
  'GEN.INPUT': { severity: 'unchecked', title: t('Üretim kaynağında eksik / tutarsız veri'), fix: t('Kaynağın Sr, Ur ve bağlandığı barayı girin') },
  'GEN.ISLAND': { severity: 'error', title: t('Üretim kaynağı şebekeye bağlı değil'), fix: t('Giriş / kuplaj şalterlerini ve işletme modunu denetleyin; eviriciler ada işletmesi yapmaz') },
  'GEN.LF': { severity: 'error', title: t('Bağlantı yük akışı yakınsamadı'), fix: t('Kablo ve kaynak verilerini denetleyin') },
  'GEN.DU.PCC': { severity: 'error', title: t('Bağlantı noktasında gerilim yükselmesi sınırı aşıldı'), fix: t('Bağlantı kesitini artırın, evirici Q(U) / cos φ (endüktif) ayarı kullanın ya da ihracatı sınırlayın') },
  'GEN.U.MAX': { severity: 'warning', title: t('Bara gerilimi üst sınırı aşıldı (en yüksek üretim, en düşük yük)'), fix: t('Kablo kesitini artırın ya da evirici gücünü / Q ayarını değiştirin') },
  'GEN.U.MIN': { severity: 'warning', title: t('Bara gerilimi alt sınırın altında (depolama şarjı, en yüksek yük)'), fix: t('Şarj gücünü sınırlayın ya da besleme kesitini artırın') },
  'GEN.REV.TRAFO': { severity: 'info', title: t('Trafo / kaynak üzerinden ters güç akışı'), fix: t('Trafo korumasının ve sayaçların çift yönlü akışa uygunluğunu denetleyin') },
  'GEN.REV.LOAD': { severity: 'error', title: t('Ters güç akışında trafo / kaynak yüklenme sınırı aşıldı'), fix: t('Üretim gücünü ya da ihracatı sınırlayın') },
  'GEN.REV.FEEDER': { severity: 'info', title: t('Fider / besleme dalında güç yönü dönüyor'), fix: t('Yönsüz koruma, seçicilik ve kör bölge (blinding) etkisini değerlendirin') },
  'GEN.FEED': { severity: 'error', title: t('Üretim ya da şarj akımı besleme korumasını aşıyor'), fix: t('Besleme korumasını ve kablosunu evirici akımına göre büyütün ya da evirici / şarj gücünü sınırlayın') },
  'GEN.SYMP': { severity: 'warning', title: t('Sempatik açma riski (yönsüz koruma, ters yönde arıza akımı)'), fix: t('Yönlü koruma ya da ayar koordinasyonu değerlendirin') },
  'GEN.BLIND': { severity: 'info', title: t('Koruma kör bölgesi (blinding) payı'), fix: t('Üst koruma, evirici katkısını görmez: en küçük arıza akımı denetimini üretim yokken yapın') },
  'GEN.ICN': { severity: 'error', title: t('Evirici katkısıyla kesme kapasitesi aşıldı'), fix: t('Daha yüksek Icn / Icu cihaz ya da kaskad (üretici tablosu) seçin; evirici k değerini doğrulayın') },
  'GEN.ICN.PRE': { severity: 'warning', title: t('Kesme kapasitesi üretim olmadan da aşılıyor'), fix: t('Panonun Icn değerini denetleyin (KISADEVRE)') },
  'GEN.EXPORT': { severity: 'error', title: t('Şebekeye verilen güç ihracat sınırını aşıyor'), fix: t('İhracat sınırlama (sıfır / sınırlı ihracat) denetleyicisi ya da daha küçük evirici gücü') },
  'GEN.REG': { severity: 'warning', title: t('Bağlantı eşiği (kural kümesi) sağlanmadı'), fix: t('Kural kümesi değerini EDAŞ bağlantı görüşüyle doğrulayın; tasarımı düzeltin') },
  'GEN.REG.UNSET': { severity: 'unchecked', title: t('Kural kümesinde değeri girilmemiş denetim'), fix: t('GESBAGLANTI sekmesinde değeri girin ya da denetimi kapatın') },
};

const SQ3 = Math.sqrt(3);
const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);
const pos = (v) => { const x = num(v); return x != null && x > 0 ? x : null; };
const clamp = (v, a, b, d) => { const n = num(v); return n == null ? d : Math.min(b, Math.max(a, n)); };
const nf = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(), { minimumFractionDigits: 0, maximumFractionDigits: d }));
const EPS_P = 0.01; // kW — ters güç algılama eşiği

// ---------------------------------------------------------------- ayarlar (project.ext.gridconn)
export const DG_DEFAULTS = Object.freeze({
  version: DG_VERSION,
  mode: null, // temel işletme modu (null: yük akışı ayarı / etkin mod)
  pcc: '', // bağlantı noktası barası ('' : proje kaynağının bağlantı noktası)
  pccLevel: 'auto',
  minLoad: 25, // % — en düşük yük (bağlı güce göre; pano ks ayrıca uygulanır)
  maxLoad: 100, // % — en yüksek yük
  exportLimit: null, // kW — bağlantı anlaşması ihracat sınırı (kural kümesindeki değerin önüne geçer)
  sources: {}, // {kaynakId: {on, P, pf, q, k, bess, Pch, conn, cable: {L, S, mat, n}}}
  regs: {}, // {denetimId: {value, enabled}}
  customRegs: null, // kullanıcı JSON kural kümesi (normalizeRegs çıktısı)
  report: true,
});
const normSrc = (v) => {
  const o = v && typeof v === 'object' ? v : {};
  const e = {
    on: o.on !== false,
    P: pos(o.P), pf: clamp(o.pf, 0.1, 1, 1), q: o.q === 'cap' ? 'cap' : 'ind',
    k: pos(o.k), bess: BESS_MODES[o.bess] ? o.bess : 'discharge', Pch: pos(o.Pch), conn: CONNS[o.conn] ? o.conn : '3F',
  };
  const c = o.cable && typeof o.cable === 'object' ? o.cable : null;
  if (c && (pos(c.L) || pos(c.S))) e.cable = { L: pos(c.L), S: pos(c.S), mat: c.mat === 'Al' ? 'Al' : 'Cu', n: Math.max(1, Math.round(num(c.n, 1))) };
  return e;
};
/** Ayarları doğrular / tamamlar (girdi değişmez) */
export function normalizeDg(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const r = {
    version: DG_VERSION,
    mode: o.mode == null || o.mode === '' ? null : String(o.mode),
    pcc: o.pcc == null ? '' : String(o.pcc).trim(),
    pccLevel: PCC_LEVELS[o.pccLevel] ? o.pccLevel : 'auto',
    minLoad: clamp(o.minLoad, 0, 200, DG_DEFAULTS.minLoad), maxLoad: clamp(o.maxLoad, 0, 200, DG_DEFAULTS.maxLoad),
    exportLimit: num(o.exportLimit) != null && +o.exportLimit >= 0 ? +o.exportLimit : null,
    sources: {}, regs: normalizeRegOverrides(o.regs), customRegs: null, report: o.report !== false,
  };
  if (o.sources && typeof o.sources === 'object') for (const [k, v] of Object.entries(o.sources)) if (k && v && typeof v === 'object') r.sources[String(k)] = normSrc(v);
  if (o.customRegs && typeof o.customRegs === 'object') { const n = normalizeRegs(o.customRegs).set; if (n.checks.length) r.customRegs = n; }
  return r;
}
/** Kaynağın ayarı (yoksa varsayılan) — anahtar: kaynak kimliği ('PV1') ya da düğüm kimliği ('SRC:PV1') */
export const srcCfg = (st, id) => st?.sources?.[String(id).replace(/^SRC:/, '')] || st?.sources?.[id] || normSrc({});

/** Etkin kural kümesi (kullanıcı kümesi ya da dağıtılan küme + değişiklikler) */
export function activeRegs(st) {
  return applyRegOverrides(st?.customRegs || DEFAULT_REGS, st?.regs || {});
}

// ---------------------------------------------------------------- kaynaklar
/** Modeldeki FV / depolama kaynak düğümleri */
export function dgSources(M) {
  return M.sources.map((id) => M.nodes.get(id)).filter((n) => n && DG_KINDS.has(n.srcKind));
}
/** Kaynağın bağlı olduğu bara (giriş dalının diğer ucu) */
export function dgBus(M, id) {
  for (const bid of M.adj.get(id) || []) { const b = M.branches.get(bid); if (b?.kind === 'incomer') return b.a === id ? b.b : b.a; }
  return null;
}

/** Tek faz bağlantıda faz-nötr gerilim [V]: Ur ≤ 250 V faz-nötr kabul edilir, değilse Ur/√3 (hat gerilimi girilmiş) */
export const phaseU = (U) => (+U <= 250 ? +U : +U / SQ3);

/**
 * Evirici kısa devre katkısı (2c-6'ya verilen değer). k: ayar > kaynak parametresi Ilimit > 1,5 (ürün varsayılanı).
 * Tek faz bağlantıda (cfg.conn L1/L2/L3) Ir = Sr/U0 (faz-nötr) — 3 faz bağıntısı Sr/(√3·Ur) burada yanlış (küçük) olurdu.
 * @returns {{Ir, k, Ilim, Ilim1, U, U0, single, Sr, note}|null}
 */
export function invSC(src, cfg = null) {
  const p = src?.params || {};
  const U = pos(p.Ur) ?? pos(p.Un) ?? 400;
  const k = pos(cfg?.k) ?? pos(p.Ilimit) ?? 1.5;
  const single = !!cfg?.conn && cfg.conn !== '3F';
  const c = converterSource({ Sr: p.Sr, Ur: U, Ilimit: k });
  if (!c) return null;
  const how = pos(cfg?.k) ? t('GESBAGLANTI ayarı') : pos(p.Ilimit) ? t('kaynak verisi') : t('varsayılan');
  if (!single) return { Ir: c.Ir, k, Ilim: c.Ilim, Ilim1: c.Ilim1, U, U0: U / SQ3, single: false, Sr: +p.Sr, note: `Ik = ${nf(k, 2)}·Ir (${how})` };
  const U0 = phaseU(U), Ir = (+p.Sr * 1e3) / U0;
  return { Ir, k, Ilim: k * Ir, Ilim1: k * Ir, U, U0, single: true, Sr: +p.Sr, note: t('Ik = {k}·Ir, tek faz {conn}: Ir = Sr/U0 ({how})', { k: nf(k, 2), conn: cfg.conn, how }) };
}

/**
 * Durum için evirici enjeksiyonu (şebekeye doğru +): {P kW, Q kvar}.
 *   FV: maxgen'de P = ayar P ?? Sr·cos φ (S = P/cos φ ≤ Sr olacak biçimde sınırlı), diğer durumlarda 0.
 *   Depolama: maxgen'de kipine göre (+P deşarj, −Pch şarj, 0 boşta); charge durumunda −Pch; diğerlerinde 0.
 *   Q = P·tan(acos cos φ); 'cap' +, 'ind' − (şarjda cos φ = 1 kabul).
 */
export function injection(src, cfg, kase) {
  const p = src?.params || {};
  const Sr = pos(p.Sr);
  if (!cfg?.on || !Sr) return { P: 0, Q: 0 };
  const pf = clamp(cfg.pf, 0.1, 1, 1);
  const Pmax = Math.min(pos(cfg.P) ?? Sr * pf, Sr * pf); // görünür güç S = P/cos φ ≤ Sr (P = Sr alınsa Q fazladan sayılır, endüktif ayarda yükselme düşük çıkardı)
  const Pch = Math.min(pos(cfg.Pch) ?? pos(cfg.P) ?? Sr * pf, Sr); // şarjda cos φ = 1 → Sr'ye kadar
  const qOf = (P) => { const q = P * Math.tan(Math.acos(pf)); return cfg.q === 'cap' ? q : -q; };
  if (src.srcKind === 'pv') return kase === 'maxgen' ? { P: Pmax, Q: qOf(Pmax) } : { P: 0, Q: 0 };
  if (kase === 'maxgen') {
    if (cfg.bess === 'discharge') return { P: Pmax, Q: qOf(Pmax) };
    if (cfg.bess === 'charge') return { P: -Pch, Q: 0 };
    return { P: 0, Q: 0 };
  }
  if (kase === 'charge') return { P: -Pch, Q: 0 };
  return { P: 0, Q: 0 };
}

/** Çalışma modu: temel modun şalterleri + açık üretim kaynaklarının giriş şalterleri kapalı (diğerleri açık), paralele izinli */
export function studyMode(M, base, st, { gen = true } = {}) {
  const sw = { ...(base?.sw || {}) };
  for (const n of dgSources(M)) {
    const on = gen && srcCfg(st, n.id).on;
    for (const s of incomerSwitches(M, n.id)) sw[s] = on ? 'closed' : 'open';
  }
  return { ...base, id: `${base?.id || '_normal'}${gen ? '+gen' : '-gen'}`, name: `${base?.name || 'Normal'} ${gen ? t('+ üretim') : t('(üretim yok)')}`, sw, allowParallel: true, implicit: false, study: true };
}

// ---------------------------------------------------------------- yük akışı durumları
/**
 * Tek durum için yük akışı. Üretim kaynakları gerilim kaynağı listesinden çıkarılır ve sabit güç enjeksiyonu olur.
 * @returns {{kase, T, net, R, S, inj: Map, converged, issues}}
 */
export function runCase(M, mode, kase, { st = normalizeDg({}), lf = normalizeLfSettings({}), lookup = null, panelRes = null, T = null } = {}) {
  const Tp = T || topology(M, mode);
  const B = buildLfNetwork(M, Tp, lf, { lookup, panelRes });
  const dgIds = new Set(dgSources(M).map((n) => n.id));
  const lowCase = kase === 'ref' || kase === 'maxgen';
  const loadPct = (lowCase ? st.minLoad : st.maxLoad) / 100;
  const net = {
    nodes: B.net.nodes,
    sources: B.net.sources.filter((s) => !dgIds.has(s.id)),
    branches: B.net.branches.map((b) => b),
    // en düşük yük durumunda cetvel / çizim farkının KÜÇÜK gücü elverişsizdir (gerilim yükselmesi, ters güç)
    loads: B.net.loads.map((l) => { const q = lowCase && l.meta?.low != null ? loadPct * l.meta.low : loadPct; return { ...l, P: l.P * q, Q: l.Q * q }; }),
  };
  const zc = { theta: lf.thetaVd, rMode: lf.rMode, lookup };
  const inj = new Map();
  for (const n of dgSources(M)) {
    const cfg = srcCfg(st, n.id);
    if (!Tp.energized.has(n.id)) continue;
    // evirici bağlantı kablosu (giriş dalı)
    if (cfg.cable?.L && cfg.cable?.S) {
      const bid = (M.adj.get(n.id) || []).find((x) => M.branches.get(x)?.kind === 'incomer');
      const i = net.branches.findIndex((b) => b.id === bid);
      if (i >= 0) { const z = cableImpedance(cfg.cable, { ...zc, x: X_DEFAULT }); if (z.ok) net.branches[i] = { ...net.branches[i], Z: z.Z, Zn: z.Zn, meta: { ...(net.branches[i].meta || {}), cable: t('evirici kablosu {L} m {S} mm²', { L: nf(cfg.cable.L, 0), S: nf(cfg.cable.S, 1) }), L: cfg.cable.L, S: cfg.cable.S } }; }
    }
    const q = injection(n, cfg, kase);
    inj.set(n.id, q);
    if (!q.P && !q.Q) continue;
    const U = pos(n.params?.Ur) ?? pos(n.params?.Un) ?? 400;
    const conn = cfg.conn || '3F';
    net.loads.push({ id: `GEN:${n.id}`, node: n.id, conn, P: -q.P, Q: -q.Q, model: 'P', Unom: conn === '3F' ? U : phaseU(U), fixed: true, meta: { gen: true, name: n.name, source: n.id } });
  }
  const R = (LF_SOLVERS[lf.solver] || solveLoadFlow)(net, { maxIt: lf.maxIt, tol: lf.tol, diversity: lf.diversity });
  const u1 = new Map(net.loads.filter((l) => l.conn !== '3F' && !l.meta?.gen).map((l) => [l.node, l.Unom]));
  const S = summarize(R, { vdRef: 'nominal', U0: (k) => u1.get(k) ?? null });
  // devre (yük) kabloları bara gerilimini etkilemez; giriş / besleme kablosunun boyu yoksa bara sonuçları yalnız sınırdır
  const unknown = B.unknown.filter((u) => M.branches.get(u.id)?.kind !== 'circuit');
  return { kase, T: Tp, net, R, S, inj, converged: R.converged, issues: R.issues, unknown, cableIssues: B.issues.filter((i) => i.code === 'noImpedance' && unknown.some((u) => i.ids.includes(u.id))) };
}

/** Düğümden kaynağa Thevenin empedansı (kaynak iç Z + ağaç yolu; faz) */
export function pathZ(R, k) {
  let Z = X.C(), g = 0, cur = k;
  while (cur != null && g++ < 1e6) {
    const p = R.parent.get(cur);
    if (!p) { Z = X.add(Z, R.sources.get(cur)?.Z || X.C()); break; }
    Z = X.add(Z, R.branches.get(p.branch).Z);
    cur = p.from;
  }
  return Z;
}
/** Doğrusal gerilim yükselmesi yaklaşımı [%]: 100·(R·P + X·Q)/U² — P kW, Q kvar (şebekeye doğru +), R/X Ω, U V (hat) */
export const approxRise = ({ R, X: Xr, P, Q = 0, U = 400 }) => (100 * (R * P * 1e3 + Xr * Q * 1e3)) / (U * U);

const maxOf = (a) => (Array.isArray(a) && a.length ? Math.max(...a) : null);
const minOf = (a) => (Array.isArray(a) && a.length ? Math.min(...a) : null);

// ---------------------------------------------------------------- ana değerlendirme
/**
 * Bağlantı ön değerlendirmesi.
 * @param {{M, settings?, lfSettings?, scSettings?, lookup?, panelRes?: Map}} o
 * @returns {object} A (bkz. docs/features/gridconn.md "Sonuç yapısı")
 */
export function assessDg({ M, settings = {}, lfSettings = {}, scSettings = null, lookup = null, panelRes = null, designs = [] } = {}) {
  const st = normalizeDg(settings);
  const lf = normalizeLfSettings(lfSettings);
  const regs = activeRegs(st);
  const issues = [];
  const seen = new Set();
  const issue = (code, text, ids = [], extra = {}) => {
    const k = `${code}|${text}`;
    if (seen.has(k)) return;
    seen.add(k);
    issues.push({ code, severity: extra.severity || DG_CODES[code]?.severity || 'warning', text, ids, source: 'gridconn', ...extra });
  };
  const byName = M.G?.topo?.byName || new Map();
  const base = pickMode(M, st.mode ?? lf.mode);
  const gens = dgSources(M);
  const A = { settings: st, lf, regs, mode: base, dg: [], cases: {}, buses: [], pcc: null, reverse: { sources: [], branches: [] }, sc: null, protection: [], export: null, checks: [], issues, totals: {} };
  if (!gens.length) { issue('GEN.NONE', t('Ağ modelinde FV evirici ya da depolama kaynağı yok — AGMODELI ile ekleyin')); return A; }

  // ---- kaynak tablosu
  for (const n of gens) {
    const cfg = srcCfg(st, n.id);
    const sc = invSC(n, cfg);
    const bus = dgBus(M, n.id);
    const Sr = pos(n.params?.Sr);
    const pf = clamp(cfg.pf, 0.1, 1, 1);
    const row = { id: n.id, name: n.name, kind: n.srcKind, kindLabel: SOURCE_KINDS[n.srcKind], on: cfg.on, Sr, U: sc?.U ?? pos(n.params?.Ur) ?? 400, conn: cfg.conn, pf, q: cfg.q, bess: n.srcKind === 'storage' ? cfg.bess : null, bus, busName: bus ? M.nodes.get(bus)?.name : null, Pmax: Sr ? Math.min(pos(cfg.P) ?? Sr * pf, Sr * pf) : null, Ir: sc?.Ir ?? null, k: sc?.k ?? null, Ilim: sc?.Ilim ?? null, single: !!sc?.single, U0: sc?.U0 ?? null, scNote: sc?.note || '' };
    A.dg.push(row);
    if (!Sr) { if (cfg.on) issue('GEN.INPUT', t('{name}: Sr (kVA) girilmemiş — üretim ve kısa devre katkısı hesaplanamadı', { name: n.name }), [n.id]); } // kapalı üretim hiçbir sonucu etkilemez
    else if (pos(cfg.P) && cfg.P > Sr + 1e-9 && pf === 1) issue('GEN.INPUT', t('{name}: ayarlanan P = {P} kW > Sr = {Sr} kVA — Sr ile sınırlandı', { name: n.name, P: nf(cfg.P, 1), Sr: nf(Sr, 1) }), [n.id], { severity: 'warning' });
    else if (pos(cfg.P) && cfg.P > Sr * pf + 1e-9) issue('GEN.INPUT', t('{name}: ayarlanan P = {P} kW, Sr·cos φ = {Pmax} kW sınırını aşıyor (Sr = {Sr} kVA) — {Pmax} kW ile hesaplandı', { name: n.name, P: nf(cfg.P, 1), Sr: nf(Sr, 1), Pmax: nf(Sr * pf, 1) }), [n.id], { severity: 'warning' });
    if (!bus) issue('GEN.INPUT', t('{name}: bağlandığı bara modelde yok', { name: n.name }), [n.id]);
  }
  const on = A.dg.filter((d) => d.on && d.Sr);
  A.noSr = A.dg.filter((d) => d.on && !d.Sr); // gücü bilinmeyen açık üretim: hesapta yok, ona bağlı hiçbir denetim "uygun" olamaz
  A.totals = { Sr: on.reduce((s, d) => s + d.Sr, 0), Pmax: on.reduce((s, d) => s + (d.Pmax || 0), 0), pv: on.filter((d) => d.kind === 'pv').reduce((s, d) => s + (d.Pmax || 0), 0), storage: on.filter((d) => d.kind === 'storage').reduce((s, d) => s + (d.Pmax || 0), 0) };

  // STRING tasarımlarındaki evirici gücü: evirici değişip ağ modeli eski kalırsa gerilim yükselmesi ve Ik eski güçle bulunur.
  // Tasarımlar seçenek de olabilir: hiçbir birleşimleri modeldeki toplamı vermiyorsa uyarılır (anma ya da en büyük güç, %1 pay)
  const pvSr = on.filter((d) => d.kind === 'pv').reduce((s, d) => s + d.Sr, 0), ds = designs.filter((d) => d?.kW?.some((x) => x > 0)).slice(0, 8);
  if (pvSr > 0 && ds.length) {
    let sums = [0];
    for (const d of ds) sums = [...sums, ...sums.flatMap((s) => [...new Set(d.kW.filter((x) => x > 0))].map((x) => s + x))];
    if (!sums.some((s) => s > 0 && Math.abs(s - pvSr) <= 0.01 * s)) issue('GEN.INPUT', t('Ağ modelindeki FV kaynakları {a} kVA, STRING tasarımlarının evirici gücü {b} kW ({list}): bağlantı hesabı tasarımdaki eviricilerle yapılmadı', { a: nf(pvSr, 1), b: nf(ds.reduce((s, d) => s + (d.kW[0] || 0), 0), 1), list: ds.map((d) => d.name).join(', ') }), on.filter((d) => d.kind === 'pv').map((d) => d.id));
  }

  // ---- yük akışı durumları
  const modeGen = studyMode(M, base, st, { gen: true });
  const T = topology(M, modeGen);
  for (const iss of T.issues) if (iss.code === 'lockedChanged') issue('GEN.ISLAND', iss.text, iss.ids, { severity: 'warning' });
  const kases = ['ref', 'maxgen', 'normal'];
  if (on.some((d) => d.kind === 'storage')) kases.push('charge');
  for (const k of kases) {
    try { A.cases[k] = runCase(M, modeGen, k, { st, lf, lookup, panelRes, T }); }
    catch (err) { issue('GEN.LF', t('{v1}: yük akışı hesaplanamadı — {message}', { v1: CASES[k], message: err.message })); }
  }
  for (const [k, c] of Object.entries(A.cases)) if (!c.converged) issue('GEN.LF', t('{v1}: yük akışı yakınsamadı', { v1: CASES[k] }));
  const G = A.cases.maxgen, Rf = A.cases.ref, Nm = A.cases.normal, Ch = A.cases.charge;
  if (!G || !Rf) return finish(A, regs, issue);
  for (const d of A.dg) {
    if (!d.on) continue;
    if (!T.energized.has(d.id)) { issue('GEN.ISLAND', t('{name}: bu işletme modunda enerjisiz (giriş şalteri açık ya da bara beslenmiyor)', { name: d.name }), [d.id]); continue; }
    if (!G.R.energized.has(d.id)) issue('GEN.ISLAND', t('{name}: şebeke (gerilim kaynağı) ile aynı adada değil — evirici ada işletmesi yapmaz, üretim hesaba katılmadı', { name: d.name }), [d.id]);
  }

  // ---- bara gerilimleri ve yükselme
  const rowOf = (S, id) => S?.nodes.get(id);
  for (const n of M.nodes.values()) {
    if (n.kind !== 'bus' && !(n.kind === 'source' && !DG_KINDS.has(n.srcKind))) continue;
    const g = rowOf(G.S, n.id), r = rowOf(Rf.S, n.id);
    if (!g?.energized || !r?.energized) continue;
    const rise = Math.max(...[0, 1, 2].map((i) => g.Uop[i] - r.Uop[i]));
    const row = { id: n.id, name: n.name, kind: n.kind, Un: pos(n.Un) ?? pos(n.params?.Ur) ?? pos(n.params?.Un) ?? 400, Uref: maxOf(r.Uop), Ugen: maxOf(g.Uop), rise, Unormal: minOf(rowOf(Nm?.S, n.id)?.Uop), Ucharge: minOf(rowOf(Ch?.S, n.id)?.Uop) };
    const Z = pathZ(G.R, n.id);
    row.R = Z.re; row.X = Z.im;
    A.buses.push(row);
  }
  A.buses.sort((a, b) => (a.kind === b.kind ? natural(a.name, b.name) : a.kind === 'source' ? -1 : 1));

  // ---- bağlantı noktası (PCC)
  let pccId = st.pcc ? resolveBus(M, st.pcc) : null;
  if (st.pcc && !pccId) issue('GEN.INPUT', t('Bağlantı noktası barası "{pcc}" modelde yok — proje kaynağının bağlantı noktası kullanıldı', { pcc: st.pcc }), [], { severity: 'warning' });
  if (!pccId) pccId = G.R.energized.has(M.defaultSource) ? M.defaultSource : (A.buses.find((b) => b.kind === 'source')?.id ?? null);
  const pccNode = pccId ? M.nodes.get(pccId) : null;
  const pccSrc = pccNode?.kind === 'source' ? pccNode : null;
  let level = st.pccLevel;
  if (level === 'auto') level = pccSrc && (pccSrc.srcKind === 'mvtrafo' || pccSrc.srcKind === 'trafo') ? 'OG' : 'AG';
  const pr = A.buses.find((b) => b.id === pccId) || null;
  const rootOf = pccId ? G.R.rootOf.get(pccId) : null;
  const sG = rootOf ? G.S.sources.get(rootOf) : null, sR = rootOf ? Rf.S.sources.get(rootOf) : null;
  const dP = sG && sR ? sR.P - sG.P : null, dQ = sG && sR ? sR.Q - sG.Q : null; // üretimle değişen ihraç (şebekeye doğru +)
  const Zp = pccId && G.R.energized.has(pccId) ? pathZ(G.R, pccId) : null;
  // kaynak düğümü ise S"k için bitişik bara; AG şebeke bağlantısında S"kQ doğrudan kaynak verisinden
  const busId = pccSrc ? (M.adj.get(pccId) || []).map((x) => M.branches.get(x)).find((b) => b?.kind === 'incomer')?.b ?? null : pccId;
  const SkSrc = pccSrc?.srcKind === 'grid' ? (pos(pccSrc.params?.SkQmin) ?? pos(pccSrc.params?.SkQmax)) : null;
  A.pcc = { id: pccId, busId, SkSrc, name: pccNode ? (pccSrc ? t('{name} bağlantı noktası', { name: pccNode.name }) : pccNode.name) : '—', level, Un: pr?.Un ?? 400, lv: pr ? { rise: pr.rise, Ugen: pr.Ugen, Uref: pr.Uref } : null, approx: null, mv: null, rise: null, dP, dQ, Z: Zp ? { R: Zp.re, X: Zp.im } : null };
  if (Zp && dP != null) A.pcc.approx = approxRise({ R: Zp.re, X: Zp.im, P: dP, Q: dQ, U: pr?.Un ?? 400 });
  const srcForMv = pccSrc || (rootOf ? M.nodes.get(rootOf) : null);
  if (level === 'OG') {
    const p = srcForMv?.params || {};
    const Sk = pos(p.SkQmin) ?? pos(p.SkQmax);
    if (srcForMv?.srcKind === 'mvtrafo' && Sk && sG && sR) {
      const U = pos(p.Ur) ?? 400, rx = num(p.RX) != null && +p.RX >= 0 ? +p.RX : 0.1;
      const Zq = (U * U) / (Sk * 1e6), Xq = Zq / Math.sqrt(1 + rx * rx), Rq = rx * Xq;
      const ePg = -sG.Semf.re / 1e3, eQg = -sG.Semf.im / 1e3, ePr = -sR.Semf.re / 1e3, eQr = -sR.Semf.im / 1e3;
      A.pcc.mv = { Sk, skMin: !!pos(p.SkQmin), R: Rq, X: Xq, dP: ePg - ePr, dQ: eQg - eQr, rise: approxRise({ R: Rq, X: Xq, P: ePg - ePr, Q: eQg - eQr, U }) };
      A.pcc.rise = A.pcc.mv.rise;
      if (!pos(p.SkQmin)) issue('GEN.INPUT', t('{name}: S"kQ min girilmemiş — OG gerilim yükselmesi S"kQ max ile (iyimser) hesaplandı', { name: srcForMv.name }), [srcForMv.id], { severity: 'info' });
    } else {
      A.pcc.rise = null;
      issue('GEN.INPUT', srcForMv?.srcKind === 'trafo' ? t('{name}: OG şebeke sonsuz güçlü kabul edilmiş (trafo kaynağı) — OG gerilim yükselmesi hesaplanamaz; S"kQ için kaynağı "OG şebeke + trafo" yapın', { name: srcForMv.name }) : t('OG bağlantı noktası için OG şebeke + trafo kaynağı ve S"kQ gerekir — OG gerilim yükselmesi hesaplanamadı'), srcForMv ? [srcForMv.id] : []);
    }
  } else {
    A.pcc.rise = pr?.rise ?? null;
    // AG şebeke kaynağında S"kQ yoksa yük akışı şebekeyi ideal (Z = 0) alır: kaynak bağlantı noktasında yükselme tam 0
    // çıkar ve denetim yanlışlıkla "uygun" görünür → hesaplanamadı; bara seçilmişse yalnız kablo payı (iyimser) uyarısı.
    const gp = srcForMv?.params || {};
    if (srcForMv?.srcKind === 'grid' && !pos(gp.SkQmin) && !pos(gp.SkQmax)) {
      A.pcc.noSk = true;
      if (pccSrc) {
        A.pcc.rise = null;
        A.pcc.note = t('hesaplanamadı — şebeke S"kQ girilmedi');
        issue('GEN.INPUT', t('{name}: AG şebeke S"kQ (min / max) girilmemiş — şebeke ideal (Z = 0) kabul edilir, bağlantı noktası gerilim yükselmesi hesaplanamadı; dağıtım şirketinden S"k ya da Ze alıp girin', { name: srcForMv.name }), [srcForMv.id]);
      } else issue('GEN.INPUT', t('{name}: AG şebeke S"kQ girilmemiş — {name2} yükselmesi yalnız kablo empedansıyla (iyimser, şebeke payı yok) hesaplandı', { name: srcForMv.name, name2: A.pcc.name }), [srcForMv.id], { severity: 'warning' });
    }
  }

  // ---- ters güç
  for (const [id, s] of G.S.sources) {
    const n = M.nodes.get(id);
    const nrm = Nm?.S.sources.get(id);
    A.reverse.sources.push({ id, name: n?.name || id, kind: n?.srcKind, P: s.P, Q: s.Q, kVA: s.kVA, Sr: s.Sr, loading: s.loadingMax, reverse: s.P < -EPS_P, Pnormal: nrm?.P ?? null, Pcharge: Ch?.S.sources.get(id)?.P ?? null, loadingCharge: Ch?.S.sources.get(id)?.loadingMax ?? null });
  }
  const dgDown = downstreamDg(G.R, A.dg.filter((d) => d.on));
  for (const [bid, b] of G.S.branches) {
    if (b.deenergized || b.kind === 'circuit') continue;
    const mb = M.branches.get(bid);
    if (!mb || (mb.kind === 'incomer' && DG_KINDS.has(M.nodes.get(mb.a)?.srcKind))) continue;
    const nb = Nm?.S.branches.get(bid);
    const Pn = nb && !nb.deenergized ? nb.P : null;
    const pn = mb.kind === 'feeder' ? byName.get(M.nodes.get(mb.b)?.panel) : null;
    const In = pn ? (pos(pn.feeder?.In) ?? pos(panelRes?.get?.(pn.name)?.main) ?? null) : null;
    const down = dgDown.get(bid) || [];
    // cetvel korumayı yalnız yükten seçer: üretimde ters, şarjda düz yönde akan akım ondan büyük olabilir
    const Inc = In ?? (mb.kind === 'incomer' ? pos(panelRes?.get?.(M.nodes.get(mb.b)?.panel)?.main) : null), Iof = (c) => { const x = c?.converged && c.S.branches.get(bid); return x && !x.deenergized ? maxOf(x.mag.slice(0, 3)) : 0; };
    const [Iw, kw] = Iof(Ch) > Iof(G) ? [Iof(Ch), 'charge'] : [Iof(G), 'maxgen'];
    if (Inc && down.length && Iw > Inc + 1e-9 && Iw > Iof(Nm)) issue('GEN.FEED', t('{name}: {durum} — akım {I} A > koruma In = {In} A', { name: b.name, durum: CASES[kw], I: nf(Iw, 1), In: nf(Inc, 0) }), [bid, mb.b], { data: { I: Iw, In: Inc } });
    const sumIlim = down.reduce((s, d) => s + (d.Ilim || 0), 0);
    A.reverse.branches.push({ id: bid, name: b.name, kind: b.kind, Pgen: b.P, Pnormal: Pn, Imax: maxOf(b.mag.slice(0, 3)), reverse: b.P < -EPS_P && (Pn == null || Pn > EPS_P), In, down: down.map((d) => d.id), sumIlim });
    if (down.length && mb.kind === 'feeder') {
      const pk = instPickup(pn?.feeder, In);
      A.protection.push({ id: bid, name: b.name, In, curve: pk.curve, Ipick: pk.I, pickFrom: pk.from, sumIlim, ratio: pk.I ? sumIlim / pk.I : null, ratioIn: In ? sumIlim / In : null, down: down.map((d) => d.name), risk: pk.I != null && sumIlim > pk.I });
    }
  }

  // ---- ihracat
  const flow = pccFlow(M, G, pccId);
  // bağlantı noktası seçilmemişse öteki şebeke kaynaklarının verdiği güç de bildirilir (hangisinin sınırlandığı bilinmez)
  const others = st.pcc && resolveBus(M, st.pcc) ? [] : [...G.S.sources].filter(([id, s]) => id !== pccId && GRID_KINDS.has(M.nodes.get(id)?.srcKind) && s.P < -EPS_P).map(([id, s]) => ({ id, name: M.nodes.get(id).name, P: -s.P }));
  // özet satırı: ayar ve açık kuralların en küçüğü (her kural ve ayar aşağıda kendi sınırıyla ayrıca denetlenir)
  const regLim = Math.min(...regs.checks.filter((c) => c.kind === 'exportLimit' && c.enabled && c.value != null).map((c) => c.value)), own = st.exportLimit != null && !(regLim < st.exportLimit);
  A.export = { P: flow.P, Q: flow.Q, why: flow.why || '', others, limit: own ? st.exportLimit : Number.isFinite(regLim) ? regLim : null, from: own ? 'ayar' : Number.isFinite(regLim) ? 'kural' : null };

  // ---- kısa devre: üretimsiz / üretimli
  A.sc = shortCircuitStudy(M, base, st, A, { scSettings, panelRes, byName, issue });

  // ---- bulgular (hesap)
  const differ = [...M.nodes.values()].filter((n) => n.powerMismatch).map((n) => ({ ck: n.name, ...n.powerMismatch }));
  if (differ.length) issue('GEN.INPUT', t('{text} (en düşük yükte küçük olan güç alındı)', { text: powerMismatchText(differ) }), [], { severity: 'warning' });
  for (const c of Object.values(A.cases)) for (const i of c.issues || []) if (i.code === 'lfSingular') issue('GEN.LF', i.text, i.ids);
  const cab = Object.values(A.cases).find((c) => c.unknown?.length);
  A.unknown = cab ? cab.unknown.map((u) => u.label) : [];
  A.unknownSrc = [...G.S.sources.keys()].map((id) => M.nodes.get(id)).filter((n) => n && !DG_KINDS.has(n.srcKind) && n.srcKind !== 'gen' && sourceZUnknown(n, sourceModel(n).Z)).map((n) => n.name);
  for (const i of cab?.cableIssues || []) issue('GEN.INPUT', i.text, i.ids);
  if (G.converged) for (const s of A.reverse.sources) if (s.reverse) issue('GEN.REV.TRAFO', t('{name}: en yüksek üretim / en düşük yükte ters güç akışı P = {v1} kW şebekeye{v2}', { name: s.name, v1: nf(-s.P, 1), v2: s.loading != null ? t(' (yüklenme %{loading})', { loading: nf(s.loading, 0) }) : '' }), [s.id], { data: { P: s.P, loading: s.loading } });
  if (G.converged && Nm?.converged !== false) for (const b of A.reverse.branches) if (b.reverse) issue('GEN.REV.FEEDER', t('{name}: güç yönü dönüyor (normal {Pnormal} kW → üretimde {Pgen} kW)', { name: b.name, Pnormal: nf(b.Pnormal, 1), Pgen: nf(b.Pgen, 1) }), [b.id], { data: { Pgen: b.Pgen, Pnormal: b.Pnormal } });
  for (const p of A.protection) if (p.risk) issue('GEN.SYMP', t('{name}: aşağıdaki eviricilerin ({down}) Σ Ik sınırı {sumIlim} A > besleme korumasının ani açma eşiği {Ipick} A ({pickFrom}) — başka fiderde arızada ters yönde ani açma olabilir', { name: p.name, down: p.down.join(', '), sumIlim: nf(p.sumIlim, 0), Ipick: nf(p.Ipick, 0), pickFrom: p.pickFrom }), [p.id], { data: { sumIlim: p.sumIlim, In: p.In, Ipick: p.Ipick } });
  return finish(A, regs, issue);
}

/** IEC 60898-1 ani açma bölgelerinin ALT sınırı (×In): B 3–5, C 5–10, D 10–20 (K, Z üretici eğrileri için tipik alt değer) */
export const INST_LOW = Object.freeze(Object.fromEntries(Object.entries(P.mcb.mag).map(([k, m]) => [k, m[0]])));
/**
 * Besleme korumasının ani (manyetik / kısa gecikmeli) açma eşiği [A]: feeder.Ii (kullanıcı, A) > eğri alt sınırı·In.
 * Eğri girilmemişse C kabul edilir (panel.js sanal devre varsayılanı).
 */
export function instPickup(feeder, In) {
  const Ii = pos(feeder?.Ii);
  if (Ii) return { I: Ii, curve: feeder?.curve || null, from: t('Ii ayarı') };
  const curve = INST_LOW[feeder?.curve] ? feeder.curve : 'C';
  if (!pos(In)) return { I: null, curve, from: t('In yok') };
  return { I: INST_LOW[curve] * In, curve, from: t('{curve} eğrisi {v1}·In', { curve, v1: INST_LOW[curve] }) };
}

/** Şebeke bağlantısı olan kaynak türleri (jeneratör, KGK ve eviriciler değil) */
const GRID_KINDS = new Set(['mvtrafo', 'trafo', 'grid']);
/**
 * Yalnız seçilen bağlantı noktasından şebekeye doğru geçen işaretli güç [kW, kvar]. Kaynak düğümü (ya da onun beslediği tek bara): kaynağın gücü;
 * öbür bara: onu besleyen dalın bara ucundaki güç. Bara aşağısı başka bir yoldan da besleniyorsa (kapalı kuplaj, göz) sınır tek dal değildir: P null, neden `why`.
 */
export function pccFlow(M, { S, R }, id) {
  if (!id || !R.energized.has(id)) return { P: null, Q: null, why: t('bağlantı noktası enerjisiz') };
  const src = (s) => ({ P: 0 - s.P, Q: 0 - s.Q });
  if (S.sources.has(id)) return src(S.sources.get(id));
  const below = (k) => { for (let g = 0; k != null && g++ < 1e6; k = R.parent.get(k)?.from) if (k === id) return true; return false; };
  const cross = R.links.filter((l) => below(l.a) !== below(l.b));
  const p = R.parent.get(id), b = p && S.branches.get(p.branch);
  if (cross.length || !b) return { P: null, Q: null, why: t('{name} birden çok yoldan besleniyor ({list}) — bağlantı noktası olarak kaynağı seçin', { name: M.nodes.get(id)?.name || id, list: cross.map((l) => l.name || l.id).join(', ') }) };
  // kaynağın tek beslediği baraysa sınır kaynaktır; aynı kaynaktan beslenen başka kök pano varsa yalnız bu baranın dalı sayılır
  if (S.sources.has(p.from) && [...R.parent].every(([k, q]) => k === id || q?.from !== p.from)) return src(S.sources.get(p.from));
  return { P: -b.Sto.re / 1e3, Q: -b.Sto.im / 1e3 };
}

/** Dal → aşağısındaki (dal üzerinden şebekeye bağlanan) üretim kaynakları (yük akışı ağacından) */
function downstreamDg(R, dgs) {
  const out = new Map();
  for (const d of dgs) {
    if (!R.energized.has(d.id)) continue;
    let k = d.id, g = 0;
    while (k != null && g++ < 1e6) {
      const p = R.parent.get(k);
      if (!p) break;
      if (!out.has(p.branch)) out.set(p.branch, []);
      out.get(p.branch).push(d);
      k = p.from;
    }
  }
  return out;
}

/** Evirici katkısıyla kısa devre: aynı temel mod, üretim kaynakları açık / kapalı; pano Icn karşılaştırması */
function shortCircuitStudy(M, base, st, A, { scSettings, panelRes, byName, issue }) {
  const S = normalizeSc({ ...(scSettings || {}), conv: true });
  // k ayarı: kaynak parametresi Ilimit'in yerine (model kopyası; asıl model değişmez).
  // Tek faz evirici: çekirdek eviricileri dengeli 3 faz kaynak kabul eder; arızalı fazdaki akım k·Sr/U0 olacak biçimde
  // eşdeğer 3 faz kaynak verilir (Ur' = √3·U0, Sr' = 3·Sr → k·Sr'/(√3·Ur') = k·Sr/U0). Simetrik arızada tek fazın katkısını
  // üç faza birden yazan GÜVENLİ TARAF üst sınırıdır (Icn ve kör bölge denetimi için).
  const nodes = new Map(M.nodes);
  for (const d of A.dg) {
    const n = M.nodes.get(d.id);
    if (!n || !d.k) continue;
    const params = { ...n.params, Ilimit: d.k };
    if (d.single && d.Sr && d.U0) { params.Sr = 3 * d.Sr; params.Ur = SQ3 * d.U0; }
    nodes.set(d.id, { ...n, params });
  }
  const M2 = { ...M, nodes };
  let r0, r1;
  try {
    r0 = solveMode(M2, studyMode(M, base, st, { gen: false }), S);
    r1 = solveMode(M2, studyMode(M, base, st, { gen: true }), S);
  } catch (err) { issue('GEN.INPUT', t('Kısa devre hesaplanamadı: {message}', { message: err.message }), [], { severity: 'warning' }); return null; }
  const rows = [];
  for (const n of M.nodes.values()) {
    if (n.kind !== 'bus') continue;
    const a = r0.max.buses.get(n.id), b = r1.max.buses.get(n.id);
    if (!a && !b) continue;
    const pn = n.panel ? byName.get(n.panel) : null;
    const Icn = pn && pos(pn.Icn) ? Math.min(+pn.Icn, pos(panelRes?.get?.(pn.name)?.icnDev?.icn) ?? Infinity) : null; // kaydı daha düşük cihaz varsa o (PANO icnStatus)
    const Ik3a = a?.infinite ? null : a?.Ik3 ?? null, Ik3b = b?.infinite ? null : b?.Ik3 ?? null;
    const conv = b?.Ik3conv ?? 0;
    const over = (x, ik) => (Icn == null || ik == null ? null : ik / 1000 <= Icn + 1e-9 ? (panelRes?.get?.(pn.name)?.srcMiss?.length ? null : true) : scUpper(x) ? null : false); // şebeke ya da kablo verisi yokken akım yalnız üst sınırdır: aşım kanıtı değildir (PANO icnStatus 'upper' ile aynı)
    const row = {
      id: n.id, name: n.name, panel: n.panel || null, Ik3a, Ik3b, dIk: Ik3a != null && Ik3b != null ? Ik3b - Ik3a : null, ipa: a?.ip ?? null, ipb: b?.ip ?? null,
      Ik3conv: conv, convShare: Ik3b ? conv / Ik3b : null, Ik3minA: r0.min.buses.get(n.id)?.Ik3 ?? null, infinite: !!(a?.infinite || b?.infinite), Icn,
      upA: scUpper(a), upB: scUpper(b),
      okBefore: over(a, Ik3a), okAfter: over(b, Ik3b) === true && A.noSr.length ? null : over(b, Ik3b),
      contrib: (b?.contrib || []).filter((c) => DG_KINDS.has(M.nodes.get(c.id)?.srcKind)).map((c) => ({ id: c.id, name: M.nodes.get(c.id)?.name || c.id, I: c.I })),
    };
    rows.push(row);
    if (Icn != null && row.upB && Ik3b / 1000 > Icn + 1e-9) issue('GEN.INPUT', `${n.name}: ${t('Kesme kapasitesi kontrol edilemedi: Ik3 en çok {ik} kA, Icn değerini aşabilir', { ik: nf(Ik3b / 1000, 2) })} — ${scUpperNote(b, t)}`, [n.id]);
    if (row.okAfter === false) {
      if (row.okBefore === false) issue('GEN.ICN.PRE', t('{name}: I"k3 = {v1} kA üretim olmadan da Icn = {Icn} kA değerini aşıyor (üretimle {v2} kA)', { name: n.name, v1: nf(Ik3a / 1000, 2), Icn: nf(Icn, 1), v2: nf(Ik3b / 1000, 2) }), [n.id], { data: { Ik3a, Ik3b, Icn } });
      else issue('GEN.ICN', t('{name}: evirici katkısıyla I"k3 {v1} → {v2} kA > Icn = {Icn} kA', { name: n.name, v1: nf(Ik3a / 1000, 2), v2: nf(Ik3b / 1000, 2), Icn: nf(Icn, 1) }), [n.id], { data: { Ik3a, Ik3b, Icn } });
    }
    if (row.convShare != null && row.convShare >= 0.1) issue('GEN.BLIND', t('{name}: arıza akımının %{v1}\'i eviricilerden ({v2} kA) — üst koruma bu payı görmeyebilir', { name: n.name, v1: nf(row.convShare * 100, 0), v2: nf(conv / 1000, 2) }), [n.id], { data: { share: row.convShare } });
  }
  rows.sort((x, y) => natural(x.name, y.name));
  for (const i of [...r0.issues, ...r1.issues]) if (i.severity === 'error') issue('GEN.INPUT', t('Kısa devre: {text}', { text: i.text }), i.ids, { severity: 'warning' });
  return { settings: S, buses: rows, modes: [r0.mode, r1.mode] };
}

// ---------------------------------------------------------------- kural kümesi denetimleri
/** Sonucu kablo empedansına bağlı denetimler */
const CABLE_KINDS = new Set(['voltageRise', 'busUmax', 'busUmin', 'scRatio', 'skShare']);
function finish(A, regs, addIssue) {
  // Bağlantı noktası S"k,min [MVA]: OG'de S"kQ (min, yoksa max); AG'de baranın üretimsiz en küçük I"k3'ü (yoksa en büyük) → √3·Un·I"k
  const pccSk = () => {
    const p = A.pcc;
    if (!p?.id) return null;
    if (p.level === 'OG') return p.mv?.Sk ?? null;
    if (p.SkSrc) return p.SkSrc;
    if (p.noSk) return null; // ideal şebeke: S"k sonsuz — oran denetimleri anlamsız
    const row = A.sc?.buses.find((b) => b.id === p.busId);
    const Ik = row?.Ik3minA ?? row?.Ik3a;
    return Ik ? (SQ3 * (p.Un || 400) * Ik) / 1e6 : null;
  };
  const tot = A.totals;
  // evirici yalnız bağlı olduğu trafonun gücüyle karşılaştırılır; kapalı kuplajla paralel trafolar birlikte. En yüksek oranlı grup
  const trafoGroup = () => {
    const L = A.reverse.sources.filter((x) => x.kind === 'mvtrafo' || x.kind === 'trafo'), R = A.cases.maxgen?.R;
    if (L.length < 2 || !R) return L[0]?.Sr ? { Sr: L[0].Sr, dg: tot.Sr } : null;
    const g = new Map(L.map((x) => [x.id, x.id]));
    for (const l of R.links) { const a = g.get(R.rootOf.get(l.a)), b = g.get(R.rootOf.get(l.b)); if (a && b && a !== b) for (const [k, v] of g) if (v === b) g.set(k, a); }
    const rows = [...new Set(g.values())].map((k) => ({ L: L.filter((x) => g.get(x.id) === k), dg: A.dg.filter((d) => d.on && d.Sr && g.get(R.rootOf.get(d.id)) === k).reduce((s, d) => s + d.Sr, 0) })).map((x) => ({ ...x, Sr: x.L.reduce((s, y) => s + (y.Sr || 0), 0), eksik: x.dg > 0 ? x.L.filter((y) => !y.Sr) : [] }));
    // gücü girilmemiş trafoya bağlı evirici varsa o grubun payı bilinmez: öbür gruplar sağlasa da "uygun" denmez
    return { ...(rows.filter((x) => x.Sr && !x.eksik.length).sort((x, y) => y.dg / y.Sr - x.dg / x.Sr)[0] || { Sr: null }), eksik: rows.flatMap((x) => x.eksik) };
  };
  const noSrNote = () => t('evirici gücü Sr girilmemiş: {list}', { list: A.noSr.map((d) => d.name).join(', ') });
  // ihracat: null = bağlantı noktasındaki güç bulunamadı ya da sınırın hangi noktada olduğu belirsiz (neden: A.export.why)
  const flowWhy = A.export?.why || '', said = new Set();
  const exportOk = (lim) => {
    const E = A.export, sum = Math.max(0, E.P ?? 0) + E.others.reduce((s, x) => s + x.P, 0);
    if (E.P != null && E.P > lim + 1e-9) return false;
    // neden her sınırda ayrı bulunur: küçük sınırdaki belirsizlik büyük sınırı "kontrol edilemedi" yapmaz
    const why = flowWhy || (E.P != null && E.others.length && sum > lim + 1e-9 ? t('bağlantı noktası seçilmedi; {list} üzerinden de şebekeye güç veriliyor', { list: E.others.map((x) => `${x.name} (${nf(x.P, 1)} kW)`).join(', ') }) : '') || (A.noSr.length ? noSrNote() : '');
    if (E.P != null && !why) return true;
    E.why = why;
    if (!said.has(why)) { said.add(why); addIssue('GEN.INPUT', t('İhracat sınırı kontrol edilemedi: {why}', { why }), A.pcc?.id ? [A.pcc.id] : []); }
    return null;
  };
  /** Birden çok sınırın ortak yargısı: aşım kesindir, bilinmeyen varken "uygun" olmaz (a: önceki, ilkinde undefined) */
  const worst = (a, b) => (a === false || b === false ? false : a === null || b == null ? null : true);
  const lfOpen = Object.values(A.cases || {}).some((c) => !c.converged), LF_KIND = new Set(['voltageRise', 'busUmax', 'busUmin', 'reverseTrafo', 'exportLimit']);
  for (const c of regs.checks) {
    const out = { id: c.id, kind: c.kind, label: c.label, unit: c.unit, value: c.value, enabled: c.enabled, severity: c.severity, durum: c.durum, overridden: !!c.overridden, clause: regClause(c), clauseOut: regClause(c, { out: true }), level: c.level, actual: null, ok: null, note: '' };
    // CSV ve rapor kural kümesinin kendi metnini taşır; arayüz diline çevrilmiş ad / dayanak yalnız ekrandadır (textOut)
    const label = tName(c.label);
    const issue = (code, text, ids, extra) => addIssue(code, text, ids, { ...extra, textOut: text.replace(`${c.id} ${label}`, () => `${c.id} ${c.label}`).replace(out.clause, () => out.clauseOut) });
    A.checks.push(out);
    if (!c.enabled) { out.note = t('kapalı'); continue; }
    if (lfOpen && LF_KIND.has(c.kind)) { out.note = t('yük akışı yakınsamadı — kontrol edilemedi'); continue; } // bulgu: GEN.LF
    const needValue = c.kind !== 'exportLimit';
    if (needValue && c.value == null) { out.note = t('değer girilmedi'); issue('GEN.REG.UNSET', t('{id} {label}: değer girilmemiş ({v1}) — kontrol edilemedi', { id: c.id, label: label, v1: DURUM_TR[c.durum] || c.durum }), [], { rule: c.id, optional: `${c.id} ${c.label}` }); continue; }
    const fail = (text, ids = []) => { out.ok = false; issue('GEN.REG', `${c.id} ${label}: ${text} [${out.clause}]`, ids, { severity: c.severity, rule: c.id, clause: out.clause }); };
    switch (c.kind) {
      // kurulu güç eşikleri evirici anma gücü Sr ile karşılaştırılır (ayarlanan P ya da Sr·cos φ değil: cos φ düşürmek ya da
      // P'yi kısmak büyük eviriciyi eşiğin altına indirmez)
      case 'singlePhaseMax': {
        const one = A.dg.filter((d) => d.on && d.conn !== '3F' && d.Sr);
        out.actual = one.length ? Math.max(...one.map((d) => d.Sr)) : 0;
        out.ok = true;
        for (const d of one) if (d.Sr > c.value + 1e-9) fail(t('{name} tek faz ({conn}) kurulu güç Sr = {Sr} kVA > {value} kW', { name: d.name, conn: d.conn, Sr: nf(d.Sr, 1), value: nf(c.value, 1) }), [d.id]);
        break;
      }
      case 'lvMaxPower':
        out.actual = tot.Sr;
        if (A.pcc?.level !== 'AG') { out.note = t('bağlantı OG seviyesinde — uygulanmadı'); break; }
        out.ok = tot.Sr <= c.value + 1e-9;
        if (!out.ok) fail(t('toplam kurulu güç ΣSr = {Sr} kVA > {value} kW — OG seviyesinden bağlantı gerekebilir', { Sr: nf(tot.Sr, 1), value: nf(c.value, 1) }));
        break;
      case 'trafoShare': {
        const g = trafoGroup(), Sr = g?.Sr, unk = g?.eksik?.length ? t('trafo gücü Sr girilmemiş: {list}', { list: g.eksik.map((x) => x.name).join(', ') }) : '';
        if (!Sr) { out.note = unk || t('trafo kaynağı yok'); break; }
        out.actual = (100 * g.dg) / Sr;
        out.ok = out.actual <= c.value + 1e-9;
        if (out.ok && unk) { out.ok = null; out.note = unk; }
        if (out.ok === false) fail(t('ΣSr = {Sr} kVA, trafo {Sr2} kVA\'nın %{actual}\'i > %{value}', { Sr: nf(g.dg, 1), Sr2: nf(Sr, 0), actual: nf(out.actual, 1), value: nf(c.value, 1) }));
        break;
      }
      case 'voltageRise': {
        if ((A.pcc?.level || 'AG') !== c.level) { out.note = t('bağlantı noktası {v1} seviyesinde — uygulanmadı', { v1: A.pcc?.level || '—' }); break; }
        out.actual = A.pcc?.rise ?? null;
        if (out.actual == null) { out.note = A.pcc?.note || t('hesaplanamadı'); break; }
        out.ok = out.actual <= c.value + 1e-9;
        if (!out.ok) { out.ok = false; issue('GEN.DU.PCC', t('{name}: üretimden kaynaklanan gerilim yükselmesi %{actual} > %{value} ({level}) [{clause}]', { name: A.pcc.name, actual: nf(out.actual, 2), value: nf(c.value, 2), level: c.level, clause: out.clause }), A.pcc.id ? [A.pcc.id] : [], { severity: c.severity, rule: c.id, clause: out.clause }); }
        break;
      }
      case 'busUmax': {
        const bad = A.buses.filter((b) => b.Ugen != null && b.Ugen > c.value + 1e-9);
        out.actual = A.buses.length ? Math.max(...A.buses.map((b) => b.Ugen ?? -Infinity)) : null;
        out.ok = !bad.length;
        for (const b of bad) { issue('GEN.U.MAX', t('{name}: en yüksek üretim / en düşük yükte U = %{Ugen} > %{value} [{clause}]', { name: b.name, Ugen: nf(b.Ugen, 2), value: nf(c.value, 1), clause: out.clause }), [b.id], { severity: c.severity, rule: c.id }); }
        break;
      }
      case 'busUmin': {
        if (!A.cases.charge) { out.note = t('depolama yok — uygulanmadı'); break; }
        const bad = A.buses.filter((b) => b.Ucharge != null && b.Ucharge < c.value - 1e-9);
        const vals = A.buses.map((b) => b.Ucharge).filter((v) => v != null);
        out.actual = vals.length ? Math.min(...vals) : null;
        out.ok = !bad.length;
        for (const b of bad) issue('GEN.U.MIN', t('{name}: depolama şarjı + en yüksek yükte U = %{Ucharge} < %{value} [{clause}]', { name: b.name, Ucharge: nf(b.Ucharge, 2), value: nf(c.value, 1), clause: out.clause }), [b.id], { severity: c.severity, rule: c.id });
        break;
      }
      case 'reverseTrafo': {
        const rev = A.reverse.sources.filter((s) => s.reverse && s.loading != null);
        out.actual = rev.length ? Math.max(...rev.map((s) => s.loading)) : 0;
        out.ok = true;
        for (const s of rev) if (s.loading > c.value + 1e-9) { out.ok = false; issue('GEN.REV.LOAD', t('{name}: ters güçte yüklenme %{loading} > %{value} [{clause}]', { name: s.name, loading: nf(s.loading, 0), value: nf(c.value, 0), clause: out.clause }), [s.id], { severity: c.severity, rule: c.id }); }
        const ch = A.reverse.sources.filter((s) => s.loadingCharge != null && s.loadingCharge > c.value + 1e-9);
        for (const s of ch) { out.ok = false; issue('GEN.REV.LOAD', t('{name}: depolama şarjı + en yüksek yükte yüklenme %{loadingCharge} > %{value}', { name: s.name, loadingCharge: nf(s.loadingCharge, 0), value: nf(c.value, 0) }), [s.id], { severity: c.severity, rule: c.id }); }
        break;
      }
      case 'exportLimit': {
        // kuralın kendi değeri; boşsa bağlantı anlaşması (GESBAGLANTI ayarı)
        const own = c.value != null, lim = own ? c.value : A.export ? A.settings?.exportLimit : null;
        out.value = lim;
        out.actual = A.export?.P ?? null;
        if (lim == null) { out.note = t('ihracat sınırı girilmedi'); issue('GEN.REG.UNSET', t('{id} {label}: değer girilmemiş — kontrol edilemedi', { id: c.id, label: label }), [], { rule: c.id, optional: `${c.id} ${c.label}` }); break; }
        if (!A.export) { out.note = t('hesaplanamadı'); break; }
        out.ok = exportOk(lim); out.note = out.ok === null ? A.export.why : '';
        A.export.ok = worst(A.export.ok, out.ok); if (!own) A.export.checkedBy = c.id; // checkedBy: ayarı denetleyen satır
        if (out.ok === false) issue('GEN.EXPORT', t('Bağlantı noktasından şebekeye {P} kW > ihracat sınırı {lim} kW ({v1})', { P: nf(A.export.P, 1), lim: nf(lim, 1), v1: own ? `${c.id}, ${out.clause}` : t('GESBAGLANTI ayarı') }), A.pcc?.id ? [A.pcc.id] : [], { severity: c.severity, rule: c.id });
        break;
      }
      case 'scRatio': {
        const Sk = pccSk();
        if (!Sk || !tot.Sr) { out.miss = !Sk; out.note = t('S"k ya da ΣSr yok'); break; }
        out.actual = (Sk * 1e3) / tot.Sr;
        out.ok = out.actual >= c.value - 1e-9;
        if (!out.ok) fail(`S"k / ΣSr = ${nf(out.actual, 1)} < ${nf(c.value, 1)} (S"k ≈ ${nf(Sk, 2)} MVA)`);
        break;
      }
      case 'skShare': {
        const Sk = pccSk();
        if (!Sk) { out.miss = true; out.note = t('S"k yok'); break; }
        out.actual = (100 * tot.Sr) / (Sk * 1e3);
        out.ok = out.actual <= c.value + 1e-9;
        if (!out.ok) fail(`ΣSr / S"k = %${nf(out.actual, 2)} > %${nf(c.value, 2)}`);
        break;
      }
      default: break;
    }
    // gücü girilmemiş açık evirici hesapta yok: toplam güç, yükselme, ters güç ve ihracat yalnız alt sınır, S"k / ΣSr yalnız üst sınırdır (aşım kesin)
    const noSr = c.kind === 'singlePhaseMax' ? A.noSr.some((d) => d.conn !== '3F') : c.kind === 'busUmin' ? A.noSr.some((d) => d.kind === 'storage') : A.noSr.length > 0;
    if (noSr && (out.ok === true || (out.ok === null && ((c.kind === 'scRatio' && !tot.Sr) || (c.kind === 'busUmin' && !A.cases.charge))))) { out.ok = null; out.note = noSrNote(); }
    // boyu / kesiti girilmemiş giriş ya da besleme kablosu 0 Ω alındı: gerilim sapması ve S"k olduğundan iyi çıkar
    if (out.ok === true && A.unknown?.length && CABLE_KINDS.has(c.kind)) { out.ok = null; out.note = t('kablo uzunluğu / kesiti girilmemiş: {list}', { list: A.unknown.join(', ') }); }
    // kaynak ideal alındı: yükselme ve gerilim olduğundan küçük (OG bağlantı noktasındaki yükselme S"kQ'dan hesaplanır, trafo verisi gerekmez)
    else if (out.ok === true && A.unknownSrc?.length && CABLE_KINDS.has(c.kind) && !(c.kind === 'voltageRise' && A.pcc?.level === 'OG')) { out.ok = null; out.miss = true; out.note = t('kaynak verisi girilmemiş (trafo Sr, uk ya da S"kQ): {list}', { list: A.unknownSrc.join(', ') }); }
  }
  // GESBAGLANTI ihracat sınırı ayarı kural satırından bağımsızdır: satır kapalıysa ya da kullanıcı kümesinde exportLimit
  // satırı yoksa da denetlenir (ayar sessizce yok sayılmaz)
  if (!lfOpen && A.export && A.export.checkedBy == null && A.settings?.exportLimit != null) {
    const lim = A.settings.exportLimit;
    const ok = exportOk(lim);
    A.export.ok = worst(A.export.ok, ok);
    A.export.checkedBy = 'ayar';
    if (ok === false) addIssue('GEN.EXPORT', t('Bağlantı noktasından şebekeye {P} kW > ihracat sınırı {lim} kW (GESBAGLANTI ayarı)', { P: nf(A.export.P, 1), lim: nf(lim, 1) }), A.pcc?.id ? [A.pcc.id] : []);
  }
  const sev ={ error: 0, warning: 1, unchecked: 2, info: 3 };
  A.issues.sort((a, b) => (sev[a.severity] ?? 9) - (sev[b.severity] ?? 9));
  A.counts = A.issues.reduce((m, i) => { m[i.severity] = (m[i.severity] || 0) + 1; return m; }, { error: 0, warning: 0, unchecked: 0, info: 0 });
  return A;
}

// ---------------------------------------------------------------- CSV
const fx = (v, d = 3) => (v == null || v === '' || !Number.isFinite(+v) ? '' : (+v).toFixed(d).replace('.', decimalSep(getOutLang())));
const SEV_TR = () => ({ error: tOut('Hata'), warning: tOut('Uyarı'), unchecked: tOut('Kontrol edilemedi'), info: tOut('Bilgi') });
/** Sonuç CSV (noktalı virgül, ondalık virgül; UTF-8 BOM) */
export function dgCsv(A) {
  const rows = [];
  rows.push([tOut('VoltCAD — Bağlantı Görüşü Ön Değerlendirmesi (GES / BESS)'), A.mode?.name || '', tOut('en düşük yük %{minLoad}', { minLoad: csvValue(A.settings.minLoad) }), tOut('en yüksek yük %{maxLoad}', { maxLoad: csvValue(A.settings.maxLoad) })]);
  rows.push([REFS_LINE]);
  rows.push([]);
  rows.push([tOut('Üretim kaynakları'), tOut('Tür'), tOut('Bara'), 'Sr kVA', 'Pmax kW', 'cos φ', 'Q', tOut('Bağlantı'), tOut('BESS modu'), 'Ir A', 'k', tOut('Ik sınırı A')]);
  for (const d of A.dg) rows.push([d.name, toOut(d.kindLabel) || d.kind, d.busName || '', fx(d.Sr, 1), fx(d.Pmax, 1), fx(d.pf, 3), d.q, d.conn, d.bess || '', fx(d.Ir, 1), fx(d.k, 2), fx(d.Ilim, 1)]);
  rows.push([]);
  const p = A.pcc;
  if (p) {
    rows.push([tcOut('şebeke', 'Bağlantı noktası'), p.name, p.level, tOut('ΔU (seçilen) %{rise}', { rise: fx(p.rise, 3) }), tOut('AG fazörsel %{rise}', { rise: fx(p.lv?.rise, 3) }), tOut('yaklaşık %{approx}', { approx: fx(p.approx, 3) }), tOut('OG yaklaşık %{rise}', { rise: fx(p.mv?.rise, 3) }), `ΔP ${fx(p.dP, 2)} kW`, `ΔQ ${fx(p.dQ, 2)} kvar`]);
    rows.push([]);
  }
  rows.push([tOut('Baralar'), 'U ref %', tOut('U üretim %'), tOut('ΔU yükselme %'), tOut('U normal (min) %'), tOut('U şarj (min) %'), 'R Ω', 'X Ω']);
  for (const b of A.buses) rows.push([b.name, fx(b.Uref, 2), fx(b.Ugen, 2), fx(b.rise, 3), fx(b.Unormal, 2), fx(b.Ucharge, 2), fx(b.R, 5), fx(b.X, 5)]);
  rows.push([]);
  rows.push([tOut('Kaynaklar (ters güç)'), tOut('P üretimde kW'), 'Q kvar', 'S kVA', 'Sr kVA', tOut('yüklenme %'), tOut('P normal kW'), tOut('P şarj kW'), tOut('ters akış')]);
  for (const s of A.reverse.sources) rows.push([s.name, fx(s.P, 2), fx(s.Q, 2), fx(s.kVA, 2), fx(s.Sr, 0), fx(s.loading, 1), fx(s.Pnormal, 2), fx(s.Pcharge, 2), s.reverse ? tOut('evet') : tOut('hayır')]);
  rows.push([tOut('Dallar'), tOut('P normal kW'), tOut('P üretimde kW'), 'I max A', 'In A', tOut('Σ Ik evirici (aşağı) A'), tOut('yön dönüyor')]);
  for (const b of A.reverse.branches) rows.push([b.name, fx(b.Pnormal, 2), fx(b.Pgen, 2), fx(b.Imax, 1), fx(b.In, 0), fx(b.sumIlim, 1), b.reverse ? tOut('evet') : tOut('hayır')]);
  if (A.export) rows.push([tOut('İhracat (bağlantı noktası)'), `P ${A.export.P == null ? '—' : fx(A.export.P, 2)} kW`, `Q ${A.export.Q == null ? '—' : fx(A.export.Q, 2)} kvar`, tOut('sınır {limit} kW', { limit: fx(A.export.limit, 1) }), ...(A.export.why ? [toOut(A.export.why)] : [])]);
  rows.push([]);
  if (A.sc) {
    rows.push([tOut('Kısa devre (I"k3 max)'), tOut('üretimsiz kA'), tOut('üretimli kA'), tOut('artış kA'), tOut('ip üretimli kA'), tOut('evirici payı %'), 'Icn kA', tOut('Icn uygun (önce/sonra)')]);
    for (const b of A.sc.buses) rows.push([b.name, `${b.upA && b.Ik3a != null ? '≤ ' : ''}${fx(b.Ik3a / 1000, 3)}`, `${b.upB && b.Ik3b != null ? '≤ ' : ''}${fx(b.Ik3b / 1000, 3)}`, fx(b.dIk / 1000, 3), `${b.upB && b.ipb != null ? '≤ ' : ''}${fx(b.ipb / 1000, 3)}`, fx(b.convShare == null ? null : b.convShare * 100, 1), fx(b.Icn, 1), `${b.okBefore == null ? '—' : b.okBefore ? tOut('evet') : tOut('HAYIR')} / ${b.okAfter == null ? '—' : b.okAfter ? tOut('evet') : tOut('HAYIR')}`]);
    rows.push([]);
  }
  rows.push([tOut('Kural kümesi'), A.regs?.name || '', A.regs?.date || '', A.regs?.status || '']);
  rows.push([tOut('Denetim'), tOut('Açıklama'), tOut('Sınır'), tOut('Birim'), tOut('Bulunan'), tOut('Sonuç'), tOut('Durum'), tOut('Dayanak')]);
  for (const c of A.checks) rows.push([c.id, toOut(c.label), fx(c.value, 3), c.unit, fx(c.actual, 3), !c.enabled ? tOut('kapalı') : c.ok == null ? (toOut(c.note) || tOut('kontrol edilemedi')) : c.ok ? tOut('uygun') : tOut('UYGUN DEĞİL'), DURUM_TR[c.durum] || c.durum, c.clauseOut ?? c.clause]);
  rows.push([]);
  for (const i of A.issues) rows.push([tOut('Bulgu'), SEV_TR()[i.severity] || i.severity, i.code, toOut(i.textOut ?? i.text)]);
  rows.push([DG_REFS.disclaimer]);
  return '﻿' + rows.map((r) => csvRow(r)).join('\r\n') + '\r\n';
}
const REFS_LINE = `${DG_REFS.rise}; ${DG_REFS.inv}; ${DG_REFS.sc}`;
