// Aydınlatma enerjisi: LPD, LENI (EN 15193-1 basit yöntem), devre bağlı yükü ve LED sürücü ani akımı.
// Saf mantık: src/light/energy.js · Belge: docs/features/lightenergy.md
//   LENI, AYDENERJI, AYDINLATMAENERJISI, LIGHTENERGY        bölgeler, armatür güçleri, sürücüler, varsayılan tabloları + LENI
//   AYDGUCYAZ, ARMATURGUCYAZ, ARMATÜRGÜÇYAZ, LUMPOWERWRITE   armatür gücünü GUC özniteliğine yazar (seçim ya da tümü; geri alınabilir)
//   SURUCUDENETIM, SÜRÜCÜDENETİM, ANIAKIM, INRUSHCHECK       devre bağlı yükü + MCB başına sürücü (ani akım) denetimi
//   LPD, GUCYOGUNLUGU, GÜÇYOĞUNLUĞU                          hesap sonuçlarının LPD listesi
// Kalıcılık: proje verisi extData('lightenergy') (.vcad). Armatür gücü GUC, sürücü SURUCU özniteliğinde (DWG/DXF ile taşınır).
// FOTOMETRİ sonucu registerLightResultHook ile alınır → LPD hesaplanır ve saklanır. Kural paketi 'aydinlatma-enerji'.
import { alanDenetimi, geriAl, kararImi, kararMetni } from '../karar.js';
import {
  registerCommand, registerAction, registerMenuItem, registerReportSection, registerLightResultHook, getHost, extData,
} from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import {
  DEFAULTS, LPD_LIMITS, SAMPLE_DRIVER, SAMPLE_PULSE_TABLE, CLAUSE, MCB_TRIP, LIMITS,
  defaultsTable, parseDefaultsJson, parseLpdLimitsJson, lpdProfiles, lpd, lpdCheck, instancesPower, normZone, leni,
  normDriver, driverKey, parseDriversJson, normInrushCfg, parsePulseTable, maxDriversPerMcb, circuitInrush, circuitLoads,
  electricalFindings, lpdFindings, fmtTr,
} from '../light/energy.js';
import { stateOf as sceneState, lumKind, recheckAll } from './scenes.js';
import { isEmergencyOnly } from '../light/emergonly.js';
import { lightStale, lightSrcNow } from './photometry.js';
import { runNotes } from '../light/runfp.js';
import { controlGroupOf, sanitizeLgrp } from '../light/scenes.js';
import { typesFromLibrary } from '../light/phfile.js';
import { resolveInstances, lampSetFlux, sanitizeOverride, attrOf, ATTR_TAGS } from '../light/illum.js';
import { luminairesFromInserts, ringArea } from '../photometry.js';
import { buildNetGraph } from '../netgraph.js';
import { commitPower, setLumPower } from '../autocircuit.js';
import { getAttr, parsePowerW, isLoadSymbol, circuitKey } from '../electrical.js';
import { registerPack, getPack, createContext } from '../rules.js';
import { validUid } from '../uid.js';
import { reportUnchecked, sectionVerdict } from '../rules/calcfind.js';
import { t, tn, tOut, N_, parseNum, tc, tcOut } from '../i18n.js';
import { tData } from '../i18n-data.js';
import { autoNameOut, pctOut, toOut, todayIso } from '../i18nout.js';

const KEY = 'lightenergy';
const DRIVER_TAGS = ['SURUCU', 'SÜRÜCÜ', 'DRIVER'];
/** Kabuller (N_ ile işaretli; arayüzde t(), raporda tOut()) */
const ASSUME = N_('LENI basit yöntemle hesaplanır (EN 15193-1:2017; madde numaraları ve varsayılan değerler doğrulanmalı): W_L = Σ Pn·FC·FO·(tD·FD + tN)/1000, W_P = Σ{Ppc·[ty − (tD + tN)] + Pem·te}/1000, LENI = (W_L + W_P)/A. Sahne programlı bölgede W_L = FC·Σ_s h_s·Σ_g P_g·p(k)/1000, p(k) = p0 + (1 − p0)·k. Pn armatür tipi gücüdür (kullanıcı değeri, yoksa fotometri dosyasındaki giriş gücü). Ani akım denetiminde aynı devredeki sürücülerin aynı anda anahtarlandığı (tepe akımlar toplanır) ve MCB anlık açma aralığının alt sınırına (B 3, C 5, D 10 × In) varıldığı kabul edilir; hat empedansının ani akımı azaltması yok sayılır (temkinli). Darbe süresi düzeltmesi yalnız kullanıcı / üretici verisiyle uygulanır.');

// ---------------- proje verisi ----------------
const STORE_INIT = () => ({ v: 1, zones: [], typeP: {}, typeDrv: {}, drivers: [], inrush: {}, defaultsUser: null, lpdUser: null, lpdProfile: '', results: [], tol: 0.05 });
/** Proje verisi (eksik alanlar tamamlanır) */
export function store() {
  const s = extData(KEY, STORE_INIT());
  const d = STORE_INIT();
  for (const k of Object.keys(d)) if (s[k] === undefined || (Array.isArray(d[k]) && !Array.isArray(s[k])) || (d[k] && typeof d[k] === 'object' && !Array.isArray(d[k]) && (typeof s[k] !== 'object' || Array.isArray(s[k])))) s[k] = d[k];
  return s;
}
registerExtBlank(KEY, store);
const H_ = () => getHost();
const mdoc = (H = H_()) => H?.modelDoc || H?.doc || null;
const save = () => { try { H_()?.saveProject?.(); } catch { /* yok say */ } };
const table = (S = store()) => defaultsTable(S.defaultsUser);
const lpdTable = (S = store()) => S.lpdUser || LPD_LIMITS;
const driverLib = (S = store()) => new Map(S.drivers.map((d) => [driverKey(d.id), d]));
function phStore() {
  const S = extData('photometry', { params: {}, runs: [], calc: {} });
  S.files = S.files || {}; S.types = S.types || []; S.blockMap = S.blockMap || {}; S.params = S.params || {};
  return S;
}

// ---------------- armatür gücü ve sürücü ----------------
/** Tip gücü [W]: kullanıcı değeri → fotometri dosyasındaki giriş gücü → null */
export function typePower(type, S = store()) {
  if (!type) return null;
  const u = S.typeP?.[type.id];
  if (u !== undefined && u !== '' && Number.isFinite(+u) && +u >= 0) return +u;
  const w = lampSetFlux(type.ph, type.lampSet ?? 0).watt;
  return w > 0 ? w : null;
}
function attrIn(chain, tags) {
  for (let i = chain.length - 1; i >= 0; i--) for (const t of tags) { const v = getAttr(chain[i] || {}, t); if (v != null && String(v).trim()) return String(v).trim(); }
  return '';
}
/**
 * Armatür (yaprak) sürücüsü: SURUCU özniteliği ("ID" ya da "ID*2") → tipe atanmış sürücü → null.
 * Çarpan ayracı yalnız '*' / '×' ya da iki yanı boşluklu ' x ' olabilir; "LCA-1X36" gibi x+rakamla biten kimlikler bölünmez.
 */
export function leafDriver(leaf, typeId, S = store()) {
  const a = attrIn(leaf.path || [], DRIVER_TAGS);
  if (a) {
    const m = /^(.+?)(?:\s*[*×]\s*|\s+[x]\s+)(\d+)$/i.exec(a);
    return m ? { id: driverKey(m[1]), n: Math.max(1, Math.min(64, +m[2])) } : { id: driverKey(a), n: 1 };
  }
  const t = typeId != null ? S.typeDrv?.[typeId] : null;
  if (t?.d) return { id: driverKey(t.d), n: Math.max(1, Math.min(64, Math.round(+t.n || 1))) };
  return null;
}

/** Model çizimindeki üst düzey armatür eklemeleri */
function topLums(doc) {
  const out = [];
  for (const id of doc?.order || []) {
    const e = doc.items.get(id)?.e;
    if (e && lumKind(e, doc.blocks)) out.push({ id, e, uid: validUid(e.uid) ? e.uid : null });
  }
  return out;
}
const leavesOf = (e, blocks) => luminairesFromInserts([e], 0, { blocks, classify: (x) => lumKind(x, blocks) });
function circuitResolver(doc, G = undefined) {
  let graph = G;
  if (graph === undefined) { try { graph = buildNetGraph(doc, H_()?.project?.() || null); } catch { graph = null; } }
  const byUid = new Map();
  for (const n of graph?.nodes?.values?.() || []) if (n.kind === 'load' && n.uid && n.pano && n.devre) byUid.set(n.uid, { pano: n.pano, devre: n.devre });
  return (top) => byUid.get(top?.uid) || { pano: getAttr(top?.e || {}, 'PANO') || '', devre: getAttr(top?.e || {}, 'DEVRE') || '' };
}
const numAttr = (e, tag) => parsePowerW(getAttr(e || {}, tag));

/**
 * Çizimdeki armatürler: üst düzey ekleme başına {id, uid, e, pano, devre, n, P, unknownP, declared, drivers, noDriver, perLeafP}
 * @param {object} doc @param {{ids?: number[], G?: object}} o ids: yalnız bu eklemeler
 */
export function collectLums(doc, { ids = null, G = undefined } = {}) {
  const S = store();
  const { types } = typesFromLibrary(phStore());
  const P = phStore().params || {};
  const circ = circuitResolver(doc, G);
  const only = ids ? new Set(ids) : null;
  const out = [];
  for (const t of topLums(doc)) {
    if (only && !only.has(t.id)) continue;
    const leaves = leavesOf(t.e, doc.blocks);
    if (!leaves.length) continue;
    // tip çözümü FOTOMETRİ ile aynı kurallarla (ARMATURTIPI → öznitelik → blok eşlemesi → varsayılan); yaprak başına
    // ayrı çağrı: resolveInstances çözülemeyen yaprağı atladığından yaprak ↔ örnek eşlemesi böyle kesin kalır
    const rctx = { types, blockMap: phStore().blockMap, defaultType: P.defType, Hm: +P.Hm || 2.8, toM: 1, useElev: false };
    let Psum = 0, unknownP = 0, noDriver = 0;
    const drivers = {};
    // tipi atanmamış acil armatür projenin varsayılan (genel) tipine düşmez: gücü bilinmiyor sayılır
    const typed = !!(sanitizeOverride(t.e._illum)?.t || attrOf(t.e, ATTR_TAGS.type) || phStore().blockMap[t.e.name]?.type);
    const emNoType = isEmergencyOnly(t.e) && !typed;
    const leafTypes = leaves.map((leaf) => (types.length && !emNoType ? resolveInstances([leaf], rctx).instances[0] || null : null));
    leaves.forEach((leaf, i) => {
      const inst = leafTypes[i];
      const W = inst ? typePower(inst.type, S) : null;
      if (W != null) Psum += W; else unknownP++;
      const d = leafDriver(leaf, inst?.typeId ?? null, S);
      if (d) drivers[d.id] = (drivers[d.id] || 0) + d.n; else noDriver++;
    });
    const c = circ(t);
    const nArr = Math.max(1, t.e.columnCount || 1) * Math.max(1, t.e.rowCount || 1);
    const g = numAttr(t.e, 'GUC');
    out.push({
      id: t.id, uid: t.uid, e: t.e, pano: c.pano, devre: c.devre, n: leaves.length, P: unknownP === leaves.length ? null : Psum, unknownP,
      declared: g != null && g > 0 ? g * nArr : null, drivers, noDriver, nArr, typed: leafTypes.every((x) => x && x.src.type !== 'varsayılan'), typeIds: [...new Set(leafTypes.filter(Boolean).map((x) => x.typeId))],
    });
  }
  return out;
}

/** Proje panolarından devre MCB'si: (pano, devre) → {curve, In} | null */
export function mcbResolver(ctx) {
  let P = null;
  try { P = ctx?.panels?.() || null; } catch { P = null; }
  return (pano, devre) => {
    const res = P?.get?.(pano);
    const row = res?.rows?.find((r) => String(r.no) === String(devre));
    if (!row) return null;
    const In = +row.InUsed || +row.In || 0;
    const curve = String(row.curve || 'B').toUpperCase();
    return In > 0 && MCB_TRIP[curve] ? { curve, In } : null;
  };
}

/** Elektrik bağı + LPD bulguları (kural motoru ham bulguları) */
export function energyCheck(doc = mdoc(), ctx = null) {
  const S = store();
  const c = ctx || createContext({ doc, project: H_()?.project?.() || null });
  const out = [];
  // FOTOMETRİ tipi de sürücü de tanımlanmamışsa (özellik kullanılmıyor) elektrik bağı bulgusu üretilmez
  const engaged = S.drivers.length > 0 || Object.keys(S.typeP).length > 0 || typesFromLibrary(phStore()).types.length > 0;
  const G = engaged && typeof c.net === 'function' ? c.net() : undefined;
  const lums = engaged ? collectLums(doc, { G }) : [];
  if (lums.length) out.push(...electricalFindings(circuitLoads(lums), { lib: driverLib(S), mcbOf: mcbResolver(c), cfg: normInrushCfg(S.inrush), tol: +S.tol || 0.05 }));
  const res = freshLpd(S, doc, t), profs = lpdProfiles(lpdTable(S));
  out.push(...lpdFindings(res.filter((r) => !r.stale), profs, S.lpdProfile));
  for (const r of res) if (r.stale && profs[r.profile || S.lpdProfile]) out.push({ code: 'AYD.LPD', severity: 'unchecked', key: `lpd#${r.name}`, refs: { uids: [] }, clause: CLAUSE.lpd, message: t('{name}: LPD sınırı kontrol edilemedi — eksik: {list}', { name: r.name, list: `${t('BAYAT')} (${r.stale})` }), fix: t('FOTOMETRİ ile yeniden hesaplayın') });
  return out;
}

// ---------------- kural paketi ----------------
const PACK = {
  id: 'aydinlatma-enerji', name: t('Aydınlatma enerjisi ve sürücü ani akımı'), version: '1', source: 'lightenergy',
  desc: t('Armatür gücü ↔ GUC öznitelikleri (devre bağlı yükü), LED sürücü ani akımı → MCB başına sürücü sayısı, LPD sınırları (kullanıcı tablosu)'),
  rules: [{
    code: 'AYD', scope: 'project', severity: 'warning', title: t('Aydınlatma enerjisi / ani akım denetimi'), clause: CLAUSE.mcb,
    check: (t, ctx) => (ctx?.doc ? energyCheck(ctx.doc, ctx) : []),
  }],
};
try { if (!getPack(PACK.id)) registerPack(PACK); } catch (err) { console.warn('Aydınlatma enerjisi kural paketi', err); }

// ---------------- FOTOMETRİ sonucu → LPD ----------------
/** Hesap sonucundan LPD kaydı (null: alan yok) */
export function lpdFromResult(res, S = store()) {
  const toM = +res?.toM || 1;
  const A = Array.isArray(res?.ring) && res.ring.length >= 6 ? ringArea(res.ring) * toM * toM : null;
  if (!(A > 0)) return null;
  const pw = instancesPower(res.instances || [], (i) => typePower(i.type, S));
  const r = lpd({ P: pw.unknown === pw.n ? null : pw.P, A, Eavg: res.stats?.Eavg });
  return {
    name: String(res.name || res.source || t('Alan')).slice(0, LIMITS.name), source: res.source || '', date: todayIso(),
    n: pw.n, unknown: pw.unknown, P: r.P, A, Eavg: r.Eavg, lpd: r.lpd, lpdn: r.lpdn, measure: res.measure || 'Eh', ...(res.skipped > 0 ? { skipped: res.skipped } : {}), ...(res.src ? { src: res.src } : {}),
  };
}
/** LPD kayıtları + bayatlık: armatürler, alan ya da tip gücü sonradan değiştiyse stale nedeni */
export function freshLpd(S = store(), doc = mdoc(), tr = tOut) {
  return S.results.map((r) => {
    let stale = lightStale(r.src, doc, tr);
    if (!stale && r.src && doc) {
      const pw = instancesPower(lightSrcNow(r.src, doc), (i) => typePower(i.type, S)), P = pw.unknown === pw.n ? null : pw.P;
      if (pw.unknown !== r.unknown || Math.abs((P ?? 0) - (r.P ?? 0)) > 0.05) stale = tr(N_('armatür gücü {a} W → şimdi {b} W'), { a: fmtTr(r.P, 0), b: fmtTr(P, 0) });
    }
    return stale ? { ...r, stale } : r.src?.fp ? r : { ...r, unverified: true };
  });
}
/** Sınır denetimi; bayat kayıtta karar verilmez */
const lpdVerdict = (r, prof, tr = tOut) => { const c = lpdCheck(r, prof); return c && r.stale ? { ...c, ok: null, missing: [tr(N_('BAYAT'))] } : c; };
registerLightResultHook((res) => {
  const H = H_();
  if (!H?.project?.()) return;
  const S = store();
  const rec = lpdFromResult(res, S);
  if (!rec) return;
  S.results = S.results.filter((x) => x.name !== rec.name).concat(rec);
  save();
  if (rec.lpd != null) {
    const prof = lpdProfiles(lpdTable(S))[S.lpdProfile];
    const chk = lpdCheck(rec, prof);
    H.toast?.(t('{name}: Ptot {P} W · LPD {lpd} W/m²{lpdn}{unknown}{check}', { name: rec.name, P: fmtTr(rec.P, 0), lpd: fmtTr(rec.lpd, 2), lpdn: rec.lpdn != null ? ` · ${fmtTr(rec.lpdn, 2)} W/(m²·100 lx)` : '', unknown: rec.unknown ? tn(' ({n} armatürün gücü bilinmiyor)', rec.unknown) : '', check: chk ? (chk.ok ? ' ✓' : chk.ok === false ? t(' ✗ sınır aşıldı') : t(' ? sınır kontrol edilemedi: {list}', { list: chk.missing.join(', ') })) : '' }), chk ? !chk.ok : false);
  }
});

// ---------------- bölgeler ----------------
/** SAHNE çalışmalarından LENI bölgeleri (kontrol grubu başına anma gücü) */
export function zonesFromStudies(doc = mdoc()) {
  const st = sceneState(doc);
  const lums = collectLums(doc);
  const byUid = new Map(lums.filter((l) => l.uid).map((l) => [l.uid, l]));
  const out = [];
  for (const s of st.studies || []) {
    const A = ringArea(s.ring || []) * (s.toM || 1) * (s.toM || 1);
    const groups = new Map((s.groups || []).map((g) => [g.id, { id: g.id, name: g.name, P: 0, n: 0 }]));
    let Pn = 0, unknown = 0;
    for (const l of s.lums || []) {
      const L = byUid.get(l.uid);
      if (!L) { unknown++; continue; } // çalışmadaki armatür çizimde yok: gücü bilinmez, bölge gücü eksik kalır
      Pn += L.P || 0; unknown += L.unknownP || 0;
      // grup kimliği: elle grup (_lgrp.g) ya da devre — scenes.js controlGroupOf ile aynı kural
      const cg = controlGroupOf({ group: sanitizeLgrp(L.e?._lgrp)?.g, pano: L.pano, devre: L.devre });
      const rec = groups.get(cg.id) || { id: cg.id, name: cg.name, P: 0, n: 0 };
      rec.P += L.P || 0; rec.n += L.n; rec.unknown = (rec.unknown || 0) + (L.unknownP || 0); groups.set(cg.id, rec);
    }
    out.push(normZone({ id: `st:${s.id}`, name: s.name, A, Pn: unknown ? undefined : Pn, study: s.id, source: 'sahne', profile: 'buro', control: 'elle', daylight: 'yok', fc: 'yok', parasitic: 'yok', MF: s.params?.MF, groups: [...groups.values()], uids: (s.lums || []).map((l) => l.uid) }));
  }
  return out;
}

/** Bölgeyi hesap girdisine çevirir: sahne programı (zone.schedule [{scene: id, h}]) SAHNE çalışmasındaki sahnelerle çözülür */
function resolveZone(z, doc) {
  if (!z.schedule?.length || !z.study) return { ...z, schedule: null };
  const s = (sceneState(doc).studies || []).find((x) => x.id === z.study);
  if (!s) return { ...z, schedule: null, _issue: t('bağlı SAHNE çalışması yok — basit yöntem kullanıldı') };
  const missingScenes = z.schedule.filter((e) => !(s.scenes || []).some((x) => x.id === e.scene || x.name === e.scene)).map((e) => e.scene);
  if (missingScenes.length === z.schedule.length) return { ...z, schedule: null, _issue: t('programdaki sahneler SAHNE çalışmasında yok — basit yöntem kullanıldı') };
  const sched = z.schedule.map((e) => ({ scene: (s.scenes || []).find((x) => x.id === e.scene || x.name === e.scene), h: e.h })).filter((e) => e.scene);
  return { ...z, schedule: sched, missingScenes };
}
/** SAHNE'den alınan bölgenin grup güçleri çizimdeki armatürlerle aynı mı (elle değiştirilen Pn'ye bakılmaz); farklıysa uyarı metni */
function studyDrift(z, fresh, doc) {
  const s = z.study && (sceneState(doc).studies || []).find((x) => x.id === z.study), f = fresh.get(z.study);
  if (!s || !f) return '';
  const key = (g) => JSON.stringify((g || []).map((x) => [x.id, x.n, x.P == null ? null : +(+x.P).toFixed(3), x.unknown || 0]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
  if (!s.stale?.counts?.added && key(z.groups) === key(f.groups)) return '';
  return t('SAHNE çalışmasının armatürleri değişti; bölge eski armatür gücüyle ({P} W) hesaplandı: SAHNEHESAP çalıştırıp LENI penceresinde "{button}" düğmesine basın', { P: fmtTr((z.groups || []).reduce((q, g) => q + (+g.P || 0), 0), 0), button: t('SAHNE çalışmalarından bölge üret') });
}
/** FOTOMETRİ (LPD) sonucundan alınan bölgenin gücü çizimdeki armatürlerle aynı mı; farklıysa uyarı metni */
function photDrift(z, results) {
  const r = z.source === 'fotometri' && results.find((x) => x.name === z.name);
  if (!r) return '';
  if (r.stale) return `${t('BAYAT')} (${r.stale})`;
  return r.unknown > 0 || r.P == null || (z.Pn != null && Math.abs(r.P - z.Pn) <= 0.005 * Math.max(1, Math.abs(r.P))) ? ''
    : t('bölge gücü {a} W çizimdeki armatürlerle uyuşmuyor (şimdi {b} W) — LENI penceresinde bölgeleri yeniden üretin', { a: fmtTr(z.Pn, 0), b: fmtTr(r.P, 0) });
}
/** Projedeki bölgelerin LENI sonucu */
export function computeLeni(doc = mdoc(), S = store()) {
  const zones = S.zones.map((z) => resolveZone(z, doc));
  const r = leni(zones, { table: table(S) });
  const hasStudy = doc && S.zones.some((z) => z.study);
  if (hasStudy) recheckAll(doc);
  const fresh = new Map(hasStudy ? zonesFromStudies(doc).map((z) => [z.study, z]) : []);
  const lpdNow = S.zones.some((z) => z.source === 'fotometri') ? freshLpd(S, doc, t) : [];
  S.zones.forEach((z, i) => { const w = studyDrift(z, fresh, doc) || photDrift(z, lpdNow); if (w && r.zones[i]) { r.zones[i].issues.push(w); r.issues.push(`${z.name}: ${w}`); } });
  zones.forEach((z, i) => { if (z._issue) { r.zones[i].issues.push(z._issue); r.issues.push(`${z.name}: ${z._issue}`); } });
  return r;
}

// ---------------- GUC yazımı ----------------
/**
 * Armatür gücünü GUC özniteliğine yazar (tek geri alma adımı). Yalnız aydınlatma sembolleri (yük sembolü) yazılır;
 * dizi eklemesinde GUC = toplam / (satır × sütun) (electrical.js collectCircuits çarpanıyla tutarlı).
 * Cetveldeki devre gücü de aynı adımda güncellenir (autocircuit.js commitPower); elle yazılmış P korunur.
 * @returns {{written: number, skipped: number, unknown: number, rows: string[], kept: string[]}}
 */
export function writeLumPower(doc = mdoc(), ids = null) {
  const lums = collectLums(doc, { ids });
  const todo = new Map();
  let skipped = 0, unknown = 0;
  for (const L of lums) {
    if (!isLoadSymbol(L.e)) { skipped++; continue; }
    if (L.P == null || L.unknownP) { unknown++; continue; }
    const v = lumW(L);
    if (numAttr(L.e, 'GUC') === v) continue;
    todo.set(L.id, v);
  }
  if (!todo.size) return { written: 0, skipped, unknown, rows: [], kept: [] };
  const r = commitPower(H_(), doc, t('Armatür gücü → GUC ({length})', { length: todo.size }), todo);
  return { written: r.n, skipped, unknown, rows: r.rows, kept: r.kept };
}
const lumW = (L) => +(L.P / L.nArr).toFixed(1);
/**
 * Armatürü değişmiş ama sembol gücü eski kalmış devreler (autocircuit.js scheduleDrift). Yalnız tipi açıkça atanmış armatüre bakılır
 * (ARMATURTIPI, öznitelik ya da sembol → tip eşlemesi): projenin varsayılan tipi bütün sembollere güç önermesin.
 * Devrenin toplam farkı MESAJLAR'daki AYD.GUC sınırını (electricalFindings tol, varsayılan %5) aşmıyorsa bildirilmez; GUC boşsa hep bildirilir.
 */
export function lumPowerDiff(doc) {
  const out = new Map(), empty = new Set(), ext = H_()?.project?.()?.ext;
  if (!doc || doc.items !== mdoc()?.items || !ext?.photometry?.types?.length) return out;
  const had = KEY in ext, lums = collectLums(doc, { G: null });
  if (!had) delete ext[KEY]; // karşılaştırma proje verisine boş kayıt eklemesin
  for (const L of lums) {
    if (!L.typed || !L.pano || !L.devre || L.P == null || L.unknownP || !isLoadSymbol(L.e)) continue;
    const g = numAttr(L.e, 'GUC'), v = lumW(L);
    if (g != null && Math.abs(g - v) <= 0.051) continue;
    const k = circuitKey(L.pano, L.devre), d = out.get(k) || { ids: [], from: 0, to: 0 };
    if (!(g > 0)) empty.add(k);
    d.ids.push(L.id); d.from += (g || 0) * L.nArr; d.to += v * L.nArr;
    out.set(k, d);
  }
  const tol = +ext[KEY]?.tol || 0.05;
  for (const c of circuitLoads(lums).values()) {
    const k = circuitKey(c.pano, c.devre);
    if (out.has(k) && !empty.has(k) && !c.unknownP && Math.abs(c.declared - c.P) <= tol * Math.max(c.P, c.declared)) out.delete(k);
  }
  return out;
}
setLumPower(lumPowerDiff, (doc, ids) => writeText(writeLumPower(doc, ids)));

// ---------------- komutlar ----------------
registerCommand(['LENI', 'AYDENERJI', 'AYDENERJİ', 'AYDINLATMAENERJISI', 'AYDINLATMAENERJİSİ', 'LIGHTENERGY'], 'lightenergy');
registerCommand(['AYDGUCYAZ', 'AYDGÜÇYAZ', 'ARMATURGUCYAZ', 'ARMATÜRGÜÇYAZ', 'LUMPOWERWRITE'], 'lumpowerwrite');
registerCommand(['SURUCUDENETIM', 'SÜRÜCÜDENETİM', 'ANIAKIM', 'INRUSHCHECK'], 'inrushcheck');
registerCommand(['LPD', 'GUCYOGUNLUGU', 'GÜÇYOĞUNLUĞU', 'LPDLIST'], 'lpdlist');
registerMenuItem({ label: t('Aydınlatma enerjisi — LENI / LPD / sürücü ani akımı…'), kbd: 'LENI', run: () => H_().editor.run('lightenergy') });

/** Cetvelde ne olduğu: güncellenen devreler, elle yazıldığı için bırakılanlar */
const panelText = (r) => [r.rows.length ? t(' — cetvelde gücü güncellenen devreler: {list}', { list: r.rows.join(', ') }) : '', r.kept.length ? t(' — cetvelde gücü elle yazılmış ya da eksik olduğu için değiştirilmeyen devreler: {list}', { list: r.kept.join(', ') }) : ''].join('');
function writeText(r) {
  return r.written
    ? tn('{n} armatürün GUC özniteliği armatür gücüyle güncellendi{unknown}{panel}', r.written, { panel: panelText(r), unknown: r.unknown ? tn('; {n} armatürün gücü bilinmiyor', r.unknown) : '' })
    : t('Yazılacak GUC yok{unknown}', { unknown: r.unknown ? tn(' ({n} armatürün gücü bilinmiyor — LENI → armatür güçleri)', r.unknown) : '' });
}
registerAction('lumpowerwrite', (ed) => {
  const H = H_();
  const doc = mdoc(H);
  if (!doc) return;
  const sel = ed?.sel?.size ? [...ed.sel] : null;
  const r = writeLumPower(doc, sel);
  H.toast?.(writeText(r), !r.written && !!r.unknown);
});

/** Devre özeti satırları (rapor / diyalog) */
export function circuitSummary(doc = mdoc()) {
  const S = store();
  const ctx = createContext({ doc, project: H_()?.project?.() || null });
  const lums = collectLums(doc, { G: ctx.net() });
  const loads = circuitLoads(lums);
  const lib = driverLib(S), cfg = normInrushCfg(S.inrush), mcbOf = mcbResolver(ctx);
  const rows = [];
  for (const c of loads.values()) {
    if (!c.key) continue;
    const mcb = mcbOf(c.pano, c.devre);
    const r = circuitInrush(c, lib, mcb, cfg);
    rows.push({ key: c.key, pano: c.pano, devre: c.devre, n: c.n, P: c.P, unknownP: c.unknownP, declared: c.nDeclared ? c.declared : null, mcb, r, drivers: c.drivers });
  }
  rows.sort((a, b) => a.key.localeCompare(b.key, 'tr', { numeric: true }));
  return { rows, findings: electricalFindings(loads, { lib, mcbOf, cfg, tol: +S.tol || 0.05 }), devresiz: loads.get('')?.n || 0 };
}
const STATUS_TR = { ok: N_('uygun'), warn: N_('sınıra yakın'), fail: N_('AŞIM'), unchecked: N_('kontrol edilemedi'), nodata: N_('sürücü verisi yok'), none: '—' };

registerAction('inrushcheck', () => {
  const H = H_(), { h } = H;
  const doc = mdoc(H);
  if (!doc) return;
  const sum = circuitSummary(doc);
  if (!sum.rows.length) { H.toast?.(t('Devreye bağlı armatür yok (PANO / DEVRE öznitelikleri ya da AUTODEVRE)'), true); return; }
  const nBad = sum.findings.filter((f) => f.severity === 'error').length, nWarn = sum.findings.filter((f) => f.severity === 'warning').length;
  H.app?.message?.(t('Sürücü / bağlı yük denetimi: {circuits}, {errors}, {warnings} (MESAJLAR paletinde \'aydinlatma-enerji\' paketi)', { circuits: tn('{n} devre', sum.rows.length), errors: tn('{n} hata', nBad), warnings: tn('{n} uyarı', nWarn) }), nBad > 0);
  return H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, t('Aydınlatma devreleri — bağlı yük ve sürücü ani akımı')),
      h('table', { class: 'tbl', style: 'font-size:12px' },
        h('tr', {}, ...[t('Devre'), t('Armatür'), t('P armatür W'), 'GUC W', 'MCB', tc('aydınlatma', 'Sürücü'), 'ΣÎ A', t('Eşik A'), t('Oran'), t('Durum')].map((x) => h('th', {}, x))),
        ...sum.rows.map((x) => h('tr', { class: x.r.status === 'fail' ? 'bad' : '' },
          h('td', {}, x.key), h('td', {}, String(x.n)), h('td', {}, fmtTr(x.P, 1) + (x.unknownP ? ` (+${x.unknownP}?)` : '')), h('td', {}, x.declared == null ? '—' : fmtTr(x.declared, 1)),
          h('td', {}, x.mcb ? `${x.mcb.curve}${fmtTr(x.mcb.In, 1)}` : '?'), h('td', {}, Object.entries(x.drivers).map(([k, v]) => `${v}×${k}`).join(', ') || '—'),
          h('td', {}, fmtTr(x.r.Ipk, 1)), h('td', {}, fmtTr(x.r.Itrip, 1)), h('td', {}, x.r.ratio == null ? '—' : `%${fmtTr(100 * x.r.ratio, 0)}`), h('td', {}, (STATUS_TR[x.r.status] ? t(STATUS_TR[x.r.status]) : x.r.status))))),
      sum.devresiz ? h('div', { class: 'muted' }, tn('{n} armatür devresiz.', sum.devresiz)) : '',
      ...sum.findings.slice(0, 40).map((x) => h('div', { class: x.severity === 'error' ? 'bad' : 'muted' }, `• ${x.message}`)),
      h('p', { class: 'note' }, t(ASSUME)),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(sum); close(); } }, t('Kapat'))));
  });
});

registerAction('lpdlist', () => {
  const H = H_(), { h } = H;
  const S = store();
  if (!S.results.length) { H.toast?.(t('LPD sonucu yok — FOTOMETRİ ile bir alan hesaplayın'), true); return; }
  const prof = lpdProfiles(lpdTable(S))[S.lpdProfile];
  return H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, t('Aydınlatma güç yoğunluğu (LPD)')),
      lpdTableEl(h, freshLpd(S, mdoc(H), t), prof),
      h('p', { class: 'note' }, t('LPD = ΣP / A; normalize LPD = ΣP / (A · Ē/100). Sınır profili: {profile}.', { profile: prof ? `${prof.ad || S.lpdProfile}${prof.kaynak ? ` (${prof.kaynak})` : ''}` : t('seçili değil (VoltCAD sınır değeri dağıtmaz)') })),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  });
});
function lpdTableEl(h, results, prof) {
  return h('table', { class: 'tbl', style: 'font-size:12px' },
    h('tr', {}, ...[t('Alan'), t('Armatür'), 'ΣP W', 'A m²', 'Ē lx', 'LPD W/m²', 'W/(m²·100 lx)', t('Sınır')].map((x) => h('th', {}, x))),
    ...results.map((r) => { const c = lpdVerdict(r, prof, t); return h('tr', { class: c?.ok === false ? 'bad' : '' },
      h('td', {}, r.stale ? `${r.name} ⚠ ${t('BAYAT')} (${r.stale})` : r.unverified ? `${r.name} ⚠ ${t('güncelliği kontrol edilemedi (eski sürümün kaydı)')}` : r.name), h('td', {}, `${r.n}${r.unknown ? t(' ({unknown} güç ?)', { unknown: r.unknown }) : ''}`), h('td', {}, fmtTr(r.P, 0)), h('td', {}, fmtTr(r.A, 2)), h('td', {}, fmtTr(r.Eavg, 0)),
      h('td', {}, fmtTr(r.lpd, 2)), h('td', {}, fmtTr(r.lpdn, 2)), h('td', { title: c?.missing?.join(', ') || '' }, c ? kararImi(c.ok) + (c.ok === null ? ` ${t('eksik: {list}', { list: c.missing.join(', ') })}` : '') : '—')); }));
}

// ---------------- LENI diyaloğu ----------------
const num = (v) => { const s = String(v ?? '').trim(); const x = parseNum(s); return s === '' ? '' : Number.isFinite(x) ? x : ''; };
function optionsOf(obj, key) { return Object.entries(obj || {}).filter(([k]) => !k.startsWith('_')).map(([k, v]) => [k, tData(v?.ad || k), v?.[key]]); }

/** Sahne programı metni "Tam ışık=2000; Akşam=500" → {list: [{scene, h}], bad: okunamayan parçalar} */
function readSchedule(text) {
  const list = [], bad = [];
  for (const p of String(text ?? '').split(/[;\n]+/)) {
    if (!p.trim()) continue;
    const [a, b, ...more] = p.split('=');
    const x = { scene: a.trim(), h: parseNum(String(b ?? '')) };
    if (x.scene && x.h > 0 && !more.length) list.push(x); else bad.push(p.trim());
  }
  return { list, bad };
}
/** Sahne programı metni "Tam ışık=2000; Akşam=500" ↔ [{scene, h}] (yalnız okunabilen parçalar) */
export function parseSchedule(text) { return readSchedule(text).list; }
const scheduleText = (sch, study) => (sch || []).map((e) => `${(study?.scenes || []).find((s) => s.id === e.scene)?.name || e.scene}=${e.h}`).join('; ');

registerAction('lightenergy', () => openLeniDialog());
export function openLeniDialog() {
  const H = H_(), { h } = H;
  const doc = mdoc(H);
  const S = store();
  return H.openDlg((f, resolve, close) => {
    const out = h('div', { class: 'result' });
    const zonesBox = h('div', {}), typesBox = h('div', {}), drvBox = h('div', {}), tabBox = h('div', {});
    const T = () => table(S);
    // --- bölgeler
    const renderZones = () => {
      const tb = T();
      const prof = optionsOf(tb.bina_tipleri, 'tD'), ctrl = optionsOf(tb.FO?.secenekler, 'FOC'), dl = optionsOf(tb.FD?.kontrol, 'FDC'), fcm = optionsOf(tb.FC?.yontemler);
      const studies = sceneState(doc).studies || [];
      const sel = (z, k, opts, def) => h('select', { onchange: (e) => { z[k] = e.target.value; save(); } }, ...opts.map(([v, lbl]) => h('option', { value: v, selected: (z[k] || def) === v }, lbl)));
      const inp = (z, k, w = 60, ph = '') => h('input', { value: z[k] ?? '', placeholder: ph, style: `width:${w}px`, onchange: (e) => { const v = num(e.target.value); if (v === '' && String(e.target.value).trim()) { H.toast?.(t('Sayı değil: {sv}', { sv: e.target.value }), true); e.target.value = z[k] ?? ''; return; } if (v === '') delete z[k]; else z[k] = v; save(); } });
      const rows = S.zones.map((z, i) => h('tr', {},
        h('td', {}, h('input', { value: z.name, style: 'width:110px', onchange: (e) => { z.name = e.target.value.trim() || z.name; save(); } })),
        h('td', {}, inp(z, 'A', 60)), h('td', {}, inp(z, 'Pn', 60, z.groups ? t('grup Σ') : '')),
        h('td', {}, sel(z, 'profile', prof, 'buro')), h('td', {}, inp(z, 'tD', 50, t('tip'))), h('td', {}, inp(z, 'tN', 50, t('tip'))),
        h('td', {}, sel(z, 'control', ctrl, 'elle')), h('td', {}, inp(z, 'FA', 40, t('tip'))),
        h('td', {}, sel(z, 'daylight', dl, 'yok')), h('td', {}, inp(z, 'FDS', 40, '0')), h('td', {}, inp(z, 'AD', 50, 'A')),
        h('td', {}, sel(z, 'fc', fcm, 'yok')), h('td', {}, inp(z, 'MF', 40)), h('td', {}, inp(z, 'FC', 40, t('elle'))),
        h('td', {}, sel(z, 'parasitic', [['yok', t('yok')], ['guc', t('güç (Ppc, Pem)')], ['varsayilan', t('varsayılan kWh/m²')]], 'yok')), h('td', {}, inp(z, 'Ppc', 40)), h('td', {}, inp(z, 'Pem', 40)),
        h('td', {}, z.study ? h('input', { value: scheduleText(z.schedule, studies.find((s) => s.id === z.study)), placeholder: t('Sahne=saat; …'), style: 'width:140px',
          onchange: (e) => { const st = studies.find((s) => s.id === z.study), p = readSchedule(e.target.value);
            if (p.bad.length) { e.target.value = scheduleText(z.schedule, st); H.toast?.(t('Sahne programı okunamadı: {list} — "Sahne=saat" biçiminde, saati 0\'dan büyük yazın. Eski program korundu.', { list: p.bad.join('; ') }), true); return; }
            z.schedule = p.list.map((x) => ({ scene: st?.scenes?.find((s) => s.name === x.scene)?.id || x.scene, h: x.h })); save(); } }) : '—'),
        h('td', {}, h('button', { class: 'btn small', type: 'button', onclick: () => { S.zones.splice(i, 1); save(); renderZones(); } }, t('Sil')))));
      zonesBox.replaceChildren(h('h3', {}, t('Bölgeler (LENI)')),
        h('table', { class: 'tbl', style: 'font-size:11px' },
          h('tr', {}, ...[t('Ad'), 'A m²', 'Pn W', t('Bina tipi'), 'tD h', 'tN h', t('Doluluk kontrolü'), 'FA', t('Gün ışığı'), 'FD,S', 'A_D m²', 'FC', 'MF', t('FC elle'), t('Parazitik'), 'Ppc W', 'Pem W', t('Sahne programı'), ''].map((x) => h('th', {}, x))), ...rows),
        h('div', { class: 'row' },
          h('button', { class: 'btn small', type: 'button', onclick: () => { if (S.zones.length >= LIMITS.zones) return; S.zones.push(normZone({ name: tc('aydınlatma', 'Bölge {n}', { n: S.zones.length + 1 }), profile: 'buro', control: 'elle', daylight: 'yok', fc: 'yok', parasitic: 'yok' }, S.zones.length)); save(); renderZones(); } }, t('Bölge ekle')),
          h('button', { class: 'btn small', type: 'button', onclick: () => { const n = addStudyZones(doc, S); H.toast?.(n ? tn('{n} bölge SAHNE çalışmalarından eklendi / güncellendi', n) : t('SAHNE çalışması yok'), !n); renderZones(); } }, t('SAHNE çalışmalarından bölge üret')),
          h('button', { class: 'btn small', type: 'button', onclick: () => { const n = addResultZones(S); H.toast?.(n ? tn('{n} bölge FOTOMETRİ sonuçlarından eklendi', n) : t('FOTOMETRİ sonucu yok'), !n); renderZones(); } }, t('FOTOMETRİ sonuçlarından bölge üret'))));
    };
    // --- armatür tipleri: güç ve sürücü
    const renderTypes = () => {
      const { types } = typesFromLibrary(phStore());
      const rows = types.map((ty) => {
        const fw = lampSetFlux(ty.ph, ty.lampSet ?? 0).watt;
        const d = S.typeDrv[ty.id] || {};
        return h('tr', {}, h('td', {}, ty.id), h('td', {}, ty.ph?.info?.lumName || ty.file || ''), h('td', {}, fw > 0 ? fmtTr(fw, 1) : '—'),
          h('td', {}, h('input', { value: S.typeP[ty.id] ?? '', placeholder: fw > 0 ? t('dosya') : t('gerekli'), style: 'width:60px', onchange: (e) => { const v = num(e.target.value); if (String(e.target.value).trim() && !(v !== '' && v >= 0 && v <= 1e5)) { geriAl(e.target, S.typeP[ty.id], H.toast, 'P [W]'); return; } if (v === '') delete S.typeP[ty.id]; else S.typeP[ty.id] = v; save(); } })),
          h('td', {}, h('select', { onchange: (e) => { const v = e.target.value; if (!v) delete S.typeDrv[ty.id]; else S.typeDrv[ty.id] = { d: v, n: d.n || 1 }; save(); } },
            h('option', { value: '', selected: !d.d }, t('(yok)')), ...S.drivers.map((x) => h('option', { value: x.id, selected: d.d === x.id }, x.id)))),
          h('td', {}, h('input', { value: d.n ?? 1, style: 'width:40px', onchange: (e) => { const v = num(e.target.value); if (!(Number.isInteger(v) && v >= 1 && v <= 64)) { geriAl(e.target, d.n ?? 1, H.toast, 'n'); return; } if (S.typeDrv[ty.id]) { S.typeDrv[ty.id].n = v; save(); } } })));
      });
      typesBox.replaceChildren(h('h3', {}, t('Armatür tipleri — güç ve sürücü')),
        types.length ? h('table', { class: 'tbl', style: 'font-size:12px' }, h('tr', {}, ...[t('Tip'), t('Armatür'), t('Dosya gücü W'), t('Güç W (kullanıcı)'), tc('aydınlatma', 'Sürücü'), t('Sürücü/armatür')].map((x) => h('th', {}, x))), ...rows)
          : h('div', { class: 'muted' }, t('Armatür tipi yok — FOTOMETRİ ile fotometri dosyası yükleyin.')),
        h('div', { class: 'muted' }, t('Armatür başına farklı sürücü için SURUCU özniteliği ("ID" ya da "ID*2") kullanılabilir; tip atamasından önce gelir.')));
    };
    // --- sürücü kütüphanesi ve ani akım ayarları
    const renderDrivers = () => {
      const cfg = normInrushCfg(S.inrush);
      const ta = h('textarea', { rows: 4, style: 'width:100%', placeholder: '[{"id":"SRC1","name":"…","Ipeak":25,"tw":250,"P":36,"standby":0.4,"maxPerMcb":{"B16":20}}]' });
      const msg = h('div', { class: 'muted' });
      drvBox.replaceChildren(h('h3', {}, t('LED sürücüleri (kullanıcı verisi) ve ani akım ayarları')),
        S.drivers.length ? h('table', { class: 'tbl', style: 'font-size:12px' },
          h('tr', {}, ...[t('Kimlik'), t('Ad'), 'Îpeak A', t('Darbe µs'), 'P W', t('Bekleme W'), t('Üretici tablosu'), t('B16 / C16 en çok'), ''].map((x) => h('th', {}, x))),
          ...S.drivers.map((d, i) => h('tr', {}, h('td', {}, d.id), h('td', {}, d.name || ''), h('td', {}, fmtTr(d.Ipeak, 1)), h('td', {}, fmtTr(d.tw, 0)), h('td', {}, fmtTr(d.P, 1)), h('td', {}, fmtTr(d.standby, 2)),
            h('td', {}, d.maxPerMcb ? Object.entries(d.maxPerMcb).map(([k, v]) => `${k}: ${v}`).join(', ') : '—'),
            h('td', {}, ['B', 'C'].map((c) => { const m = maxDriversPerMcb(d, { curve: c, In: 16 }, cfg); return `${c}16: ${m.n ?? '?'}${m.by === 'uretici' ? t(' (üretici)') : ''}`; }).join(' · ')),
            h('td', {}, h('button', { class: 'btn small', type: 'button', onclick: () => { S.drivers.splice(i, 1); save(); renderDrivers(); renderTypes(); } }, t('Sil'))))))
          : h('div', { class: 'muted' }, t('Sürücü tanımlı değil — ani akım denetimi yapılamaz.')),
        ta,
        h('div', { class: 'row' },
          h('button', { class: 'btn small', type: 'button', onclick: () => {
            const r = parseDriversJson(ta.value);
            for (const d of r.drivers) { const k = S.drivers.findIndex((x) => x.id === d.id); if (k >= 0) S.drivers[k] = d; else if (S.drivers.length < LIMITS.drivers) S.drivers.push(d); }
            save(); msg.textContent = tn('{n} sürücü eklendi{errors}', r.drivers.length, { errors: r.errors.length ? t('; hatalar: {list}', { list: r.errors.slice(0, 3).join('; ') }) : '' }); renderDrivers(); renderTypes();
          } }, t('JSON sürücüleri ekle')),
          h('button', { class: 'btn small', type: 'button', onclick: () => { const d = normDriver(SAMPLE_DRIVER).driver; if (d && !S.drivers.some((x) => x.id === d.id)) S.drivers.push(d); save(); renderDrivers(); renderTypes(); } }, t('Kurgusal örnek sürücü ekle'))),
        msg,
        h('div', { class: 'prop-grid', style: 'grid-template-columns: 320px 1fr' },
          h('label', {}, t('Darbe süresi düzeltmesi k(tw) "µs=k; …" (boş: temkinli k = 1)')),
          h('input', { value: (S.inrush.pulse && typeof S.inrush.pulse === 'string') ? S.inrush.pulse : (cfg.pulse.length > 1 || cfg.pulse[0]?.[1] !== 1 ? cfg.pulse.map((r) => `${r[0]}=${r[1]}`).join('; ') : ''), placeholder: t('örnek (kurgusal): {sample}', { sample: SAMPLE_PULSE_TABLE.map((r) => `${r[0]}=${r[1]}`).join('; ') }),
            onchange: (e) => { S.inrush.pulse = parsePulseTable(e.target.value); save(); renderDrivers(); } }),
          h('label', {}, t('Darbe tablosu üretici / ölçüm verisinden (aşım = hata)')),
          h('input', { type: 'checkbox', checked: !!S.inrush.pulseUser, onchange: (e) => { S.inrush.pulseUser = e.target.checked; save(); } }),
          h('label', {}, t('Uyarı eşiği (oran, 0–1)')),
          h('input', { value: cfg.warn, style: 'width:60px', onchange: (e) => { const v = num(e.target.value); if (alanDenetimi([[v, 'warn', 0, 1, { acik: true }]]).length) { geriAl(e.target, cfg.warn, H.toast, 'warn'); return; } S.inrush.warn = v; save(); } }),
          h('label', {}, t('GUC karşılaştırma toleransı (oran)')),
          h('input', { value: S.tol, style: 'width:60px', onchange: (e) => { const v = num(e.target.value); if (!(v > 0 && v < 1)) { geriAl(e.target, S.tol, H.toast, 'tol'); return; } S.tol = v; save(); } })));
    };
    // --- tablolar (JSON)
    const renderTables = () => {
      const tb = T();
      const profs = lpdProfiles(lpdTable(S));
      const ta = h('textarea', { rows: 3, style: 'width:100%', placeholder: t('en15193-defaults.json biçiminde (yalnız değişen alanlar yeterli) ya da lpd-limits.json biçiminde JSON') });
      const msg = h('div', { class: 'muted' });
      tabBox.replaceChildren(h('h3', {}, t('Varsayılan ve sınır tabloları')),
        h('div', {}, t('EN 15193 varsayılanları: {state}', { state: S.defaultsUser ? t('kullanıcı tablosu (varsayılanın üstüne birleştirildi)') : `${tData(tb.surum)} — kullanici_dogruladi: false` })),
        h('div', {}, t('LPD sınırları: {state} · ', { state: S.lpdUser ? t('kullanıcı tablosu') : t('varsayılan BOŞ (VoltCAD sınır değeri dağıtmaz)') }),
          h('select', { onchange: (e) => { S.lpdProfile = e.target.value; save(); } }, h('option', { value: '', selected: !S.lpdProfile }, t('(denetim yok)')),
            ...Object.entries(profs).map(([k, p]) => h('option', { value: k, selected: S.lpdProfile === k }, p.ad || k)))),
        ta,
        h('div', { class: 'row' },
          h('button', { class: 'btn small', type: 'button', onclick: () => { const r = parseDefaultsJson(ta.value); if (r.errors.length) msg.textContent = t('Yüklenemedi: {errors}', { errors: r.errors.slice(0, 3).join('; ') }); else { S.defaultsUser = r.user; save(); msg.textContent = t('EN 15193 kullanıcı tablosu yüklendi'); renderTables(); renderZones(); } } }, t('EN 15193 tablosu yükle')),
          h('button', { class: 'btn small', type: 'button', onclick: () => { const r = parseLpdLimitsJson(ta.value); if (r.errors.length) msg.textContent = t('Yüklenemedi: {errors}', { errors: r.errors.slice(0, 3).join('; ') }); else { S.lpdUser = r.table; save(); msg.textContent = t('LPD sınır tablosu yüklendi'); renderTables(); } } }, t('LPD sınır tablosu yükle')),
          h('button', { class: 'btn small', type: 'button', onclick: () => { S.defaultsUser = null; S.lpdUser = null; S.lpdProfile = ''; save(); msg.textContent = t('Gömülü tablolara dönüldü'); renderTables(); renderZones(); } }, t('Gömülü tablolara dön'))),
        msg);
    };
    const calc = () => {
      const r = computeLeni(doc, S);
      out.replaceChildren(leniTableEl(h, r),
        !r.complete ? h('div', { class: 'bad' }, t('LENI kontrol edilemedi: en az bir bölgenin girdisi eksik ya da geçersiz.')) : '',
        ...r.issues.slice(0, 20).map((x) => h('div', { class: 'bad' }, `⚠ ${x}`)));
      return r;
    };
    renderZones(); renderTypes(); renderDrivers(); renderTables();
    f.append(h('h2', {}, t('Aydınlatma enerjisi — LENI (EN 15193-1 basit yöntem), LPD, sürücüler')), zonesBox, out, typesBox, drvBox, tabBox,
      h('p', { class: 'note' }, t(ASSUME)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { save(); resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn', type: 'button', onclick: () => { save(); close(); H.editor?.run?.('inrushcheck'); } }, t('Bağlı yük / ani akım denetimi')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { save(); calc(); } }, t('LENI hesapla'))));
  });
}
function leniTableEl(h, r) {
  return h('table', { class: 'tbl', style: 'font-size:12px' },
    h('tr', {}, ...[t('Bölge'), t('Yöntem'), 'A m²', 'Pn W', 'LPD W/m²', 'tD/tN h', 'FO', 'FD', 'FC', 'W_L kWh/a', 'W_P kWh/a', 'LENI kWh/(m²·a)'].map((t) => h('th', {}, t))),
    ...r.zones.map((z) => h('tr', {}, h('td', {}, z.name), h('td', {}, z.method === 'program' ? t('sahne programı') : t('basit')), h('td', {}, fmtTr(z.A, 1)), h('td', {}, fmtTr(z.Pn, 0)), h('td', {}, fmtTr(z.lpd, 2)),
      h('td', {}, z.method === 'program' ? `Σ ${fmtTr(z.opHours, 0)}` : `${fmtTr(z.tD, 0)}/${fmtTr(z.tN, 0)}`), h('td', {}, fmtTr(z.FO, 3)), h('td', {}, fmtTr(z.FD, 3)), h('td', {}, fmtTr(z.FC, 3)),
      h('td', {}, fmtTr(z.WL, 1)), h('td', {}, fmtTr(z.WP, 1)), h('td', {}, fmtTr(z.LENI, 2)))),
    h('tr', {}, h('td', {}, h('b', {}, t('Toplam'))), h('td', {}, ''), h('td', {}, fmtTr(r.A, 1)), h('td', {}, fmtTr(r.Pn, 0)), h('td', {}, r.A > 0 && r.Pn != null ? fmtTr(r.Pn / r.A, 2) : '—'), h('td', {}, ''), h('td', {}, ''), h('td', {}, ''), h('td', {}, ''),
      h('td', {}, fmtTr(r.WL, 1)), h('td', {}, fmtTr(r.WP, 1)), h('td', {}, h('b', {}, fmtTr(r.LENI, 2)))));
}

/** SAHNE çalışmalarından bölgeler: aynı çalışmanın bölgesi güncellenir (kullanıcı alanları korunur) → eklenen / güncellenen sayısı */
export function addStudyZones(doc = mdoc(), S = store()) {
  const zs = zonesFromStudies(doc);
  for (const z of zs) {
    const cur = S.zones.find((x) => x.study === z.study);
    if (cur) { cur.A = z.A; if (z.Pn != null) cur.Pn = z.Pn; else delete cur.Pn; cur.groups = z.groups; cur.uids = z.uids; if (!cur.MF && z.MF) cur.MF = z.MF; }
    else if (S.zones.length < LIMITS.zones) S.zones.push(z);
  }
  if (zs.length) save();
  return zs.length;
}
/** FOTOMETRİ (LPD) sonuçlarından bölgeler (aynı adlı bölge varsa A ve Pn güncellenir) */
export function addResultZones(S = store()) {
  let n = 0;
  for (const r of S.results) {
    if (!(r.A > 0)) continue;
    const cur = S.zones.find((x) => x.source === 'fotometri' && x.name === r.name);
    const P = r.unknown > 0 ? null : r.P; // gücü bilinmeyen armatür varsa kısmi toplam Pn sayılmaz
    if (cur) { cur.A = r.A; if (P != null) cur.Pn = P; else delete cur.Pn; n++; continue; }
    if (S.zones.length >= LIMITS.zones) break;
    S.zones.push(normZone({ name: r.name, A: r.A, Pn: P ?? undefined, source: 'fotometri', profile: 'buro', control: 'elle', daylight: 'yok', fc: 'yok', parasitic: 'yok' }, S.zones.length));
    n++;
  }
  if (n) save();
  return n;
}

// ---------------- rapor bölümü ----------------
registerReportSection((D, ctx) => {
  const H = H_();
  if (!H?.project?.()) return;
  const S = store();
  const doc = mdoc(H);
  const f = ctx?.f || ((v, d = 2) => fmtTr(v, d));
  const hasZones = S.zones.length > 0, hasRes = S.results.length > 0;
  let sum = null;
  try { sum = S.drivers.length && doc ? circuitSummary(doc) : null; } catch { sum = null; }
  if (!hasZones && !hasRes && !sum?.rows?.length) return;
  D.heading(tOut('Aydınlatma enerjisi — LENI, LPD ve sürücü ani akımı'), 2);
  if (hasZones) {
    const r = computeLeni(doc, S);
    const tb = table(S);
    D.para(tOut('LENI (EN 15193-1:2017 basit yöntem; {surum}): W_L = Σ Pn·FC·FO·(tD·FD + tN)/1000, W_P = Σ{Ppc·[ty − (tD + tN)] + Pem·te}/1000, LENI = (W_L + W_P)/A [kWh/(m²·a)]. Varsayılan değerler doğrulanmalıdır.', { surum: tb.surum }), 9);
    D.table([{ t: tOut('Bölge'), w: 16 }, { t: tOut('Yöntem'), w: 9 }, { t: 'A m²', w: 8, align: 'right' }, { t: 'Pn W', w: 8, align: 'right' }, { t: 'tD/tN h', w: 11, align: 'right' }, { t: 'FO', w: 6, align: 'right' },
      { t: 'FD', w: 6, align: 'right' }, { t: 'FC', w: 6, align: 'right' }, { t: 'W_L kWh/a', w: 10, align: 'right' }, { t: 'W_P kWh/a', w: 9, align: 'right' }, { t: 'LENI', w: 8, align: 'right' }],
    [...r.zones.map((z) => [autoNameOut(z.name), z.method === 'program' ? tOut('program') : tOut('basit'), f(z.A, 1), f(z.Pn, 0), z.method === 'program' ? `Σ ${f(z.opHours, 0)}` : `${f(z.tD, 0)}/${f(z.tN, 0)}`, f(z.FO, 3), f(z.FD, 3), f(z.FC, 3), f(z.WL, 1), f(z.WP, 1), f(z.LENI, 2)]),
      [tOut('Toplam'), '', f(r.A, 1), f(r.Pn, 0), '', '', '', '', f(r.WL, 1), f(r.WP, 1), f(r.LENI, 2)]], { pt: 7.5 });
    if (!r.complete) { const x = tOut('LENI hesaplanamadı: en az bir bölgenin girdisi eksik ya da geçersiz (ayrıntı uyarılarda).'); D.para(x, 9, { color: '0.6 0.2 0.1' }); reportUnchecked(ctx, x); }
    if (r.issues.length) D.para(tOut('Uyarılar: {list}', { list: r.issues.map((x) => { const z = r.zones.find((q) => q.name && x.startsWith(`${q.name}: `)); return z ? `${autoNameOut(z.name)}: ${toOut(x.slice(z.name.length + 2))}` : toOut(x); }).join('; ') }), 8.5, { color: '0.6 0.2 0.1' });
  }
  if (hasRes) {
    const results = freshLpd(S, doc), LPD = tOut('Aydınlatma güç yoğunluğu (LPD)');
    const prof = lpdProfiles(lpdTable(S))[S.lpdProfile];
    D.para(tOut('Aydınlatma güç yoğunluğu: LPD = ΣP/A [W/m²], normalize LPD = ΣP/(A·Ē/100) [W/(m²·100 lx)]. Sınır: {profile}.', { profile: prof ? `${prof.ad || S.lpdProfile}${prof.kaynak ? ` (${prof.kaynak})` : ''}` : tOut('tanımlanmadı') }), 9);
    D.table([{ t: tOut('Alan'), w: 20 }, { t: tOut('Armatür'), w: 8, align: 'right' }, { t: 'ΣP W', w: 10, align: 'right' }, { t: 'A m²', w: 10, align: 'right' }, { t: 'Ē lx', w: 9, align: 'right' }, { t: 'LPD W/m²', w: 10, align: 'right' }, { t: 'W/(m²·100 lx)', w: 12, align: 'right' }, { t: tOut('Sınır'), w: 11 }],
      results.map((x) => { const c = lpdVerdict(x, prof); return [autoNameOut(x.name), `${x.n}${x.unknown ? '*' : ''}`, f(x.P, 0), f(x.A, 2), f(x.Eavg, 0), f(x.lpd, 2), f(x.lpdn, 2), c ? (c.ok === false ? tOut('AŞIM') : kararMetni(c.ok, { out: true })) : '—']; }), { pt: 7.5 });
    runNotes(D, results, ctx, LPD);
    sectionVerdict(ctx, LPD, { bad: results.filter((x) => lpdVerdict(x, prof)?.ok === false).map((x) => autoNameOut(x.name)) });
    const eksik = results.map((x) => [x, lpdVerdict(x, prof)]).filter(([, c]) => c?.ok === null);
    sectionVerdict(ctx, LPD, { unk: eksik.filter(([x]) => !x.stale).map(([x, c]) => `${autoNameOut(x.name)} (${c.missing.join(', ')})`) }); // bayat olan yukarıda
    if (eksik.length) D.para(tOut('Kontrol edilemeyen LPD sınırları: {list}', { list: eksik.map(([x, c]) => `${autoNameOut(x.name)} (${c.missing.join(', ')})`).join('; ') }), 8.5, { color: '0.6 0.2 0.1' });
  }
  if (sum?.rows?.length) {
    D.para(tOut('Aydınlatma devreleri — bağlı yük ve LED sürücü ani akımı. Açma eşiği Î = √2·m_min·In·k(tw) ({mcb}); ΣÎ: aynı devredeki sürücülerin tepe ani akımları toplamı (aynı anda anahtarlama kabulü).', { mcb: CLAUSE.mcb }), 9);
    D.table([{ t: tOut('Devre'), w: 12 }, { t: tOut('Armatür'), w: 8, align: 'right' }, { t: 'P W', w: 9, align: 'right' }, { t: 'GUC W', w: 9, align: 'right' }, { t: 'MCB', w: 8 }, { t: tcOut('aydınlatma', 'Sürücü'), w: 18 }, { t: 'ΣÎ A', w: 8, align: 'right' }, { t: tOut('Eşik A'), w: 8, align: 'right' }, { t: tOut('Oran'), w: 7, align: 'right' }, { t: tOut('Durum'), w: 12 }],
      sum.rows.map((x) => [x.key, f(x.n, 0), f(x.P, 1), x.declared == null ? '—' : f(x.declared, 1), x.mcb ? `${x.mcb.curve}${f(x.mcb.In, 1)}` : '?', Object.entries(x.drivers).map(([k, v]) => `${v}×${k}`).join(', ') || '—',
        f(x.r.Ipk, 1), f(x.r.Itrip, 1), x.r.ratio == null ? '—' : `${pctOut(f(100 * x.r.ratio, 0))}`, STATUS_TR[x.r.status] ? tOut(STATUS_TR[x.r.status]) : x.r.status]), { pt: 7.5 });
    const devre = (...s) => sum.rows.filter((x) => s.includes(x.r.status)).map((x) => x.key);
    sectionVerdict(ctx, tOut('Aydınlatma devreleri — bağlı yük ve sürücü ani akımı'), { bad: devre('fail'), unk: devre('unchecked', 'nodata') });
  }
  D.para(tOut('Kabuller: {text}', { text: tOut(ASSUME) }), 8.5, { color: '0.3 0.3 0.35' });
});

export { ASSUME, DEFAULTS as EN15193_DEFAULTS };
