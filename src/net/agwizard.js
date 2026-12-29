// AGTASARIM — ağ tasarım sihirbazı (Dalga 3D agtasarim; SIMARIS/EPLAN araştırması §5.3 S23) — saf mantık, DOM yok.
// Arayüz: src/ext/agtasarim.js (AGTASARIM / NETWIZARD) · Belge: docs/features/agtasarim.md · Testler: tests/agtasarim*.test.js
//
// Adımlar: kaynak → ana pano → beslemeler (tali panolar + devreler) → BOYUTLANDIR → rapor.
// Sihirbaz ayrı bir ağ editörü DEĞİLDİR: girdiyi mevcut veri yapılarına çevirir —
//   pano projesi {list, source} (src/panel.js newPanel alanları; elle kurulan proje ile birebir aynı alanlar),
//   doc.net (src/net/model.js normalizeNet: ek kaynak, CEP, kutup, işletme modları),
//   proje eklenti ayarları (project.ext.loadflow.vdRef, project.ext.dimension.dim.normProfile).
// Ağ modeli bu yapılardan her zamanki gibi türetilir (buildNetModel) — sihirbazla kurulan ağın BOYUTLANDIR sonucu, aynı
// alanlarla elle kurulan ağınkiyle aynıdır (test: tests/agtasarim.test.js).
//
// Başlangıç verileri (S23): S"kQ max / min [MVA], RQ/XQ, sistem tipi (IEC 60364-1 312.2), ΔU referansı (YUKAKISI vdRef),
// norm profili (TR-ETTY: İç Tesisler Yönetmeliği pano sınırları, IEC: IEC 60364-5-52 Ek G). Bunlar KULLANICI verisidir;
// varsayılanlar değiştirilebilir ürün kabulleridir (standart değeri değildir). Örnek şablon (WIZ_SAMPLE) KURGUSALDIR.
// Rapor: model özeti, işletme modları, kısa devre (IEC 60909-0, scAnalyze), BOYUTLANDIR, arıza simülasyonu (faultsim),
// VFD yükleri (vfdload), bara kanalı denetimi (busbar / busway) ve dengesiz akış (unbal1) sonuçları.
import { newPanel, computeProject } from '../panel.js';
import { SRC, TR } from '../netgraph.js';
import { buildNetModel, normalizeNet, modelSummary, SOURCE_KINDS, EARTHING, natural } from './model.js';
import { analyze, suggestModes, NORMAL_MODE } from './opmodes.js';
import { scAnalyze } from './shortcircuit.js';
import { dimensionProject, applyDimension, selectivityNames, summaryText as dimSummaryText, normalizeDimSettings } from './dimension.js';
import { scanFaults, prepareFaultSim, deviceResolver } from './faultsim.js';
import { vfdRows, vfdSummary } from './vfdload.js';
import { projectBusways } from './busway.js';
import { runUnbalanced } from './unbalrun.js';
import { VD_REFS } from './loadflow.js';
import { modePages, layerHex } from './views.js';
import { t, tOut, numLocale, localeNum, getOutLang } from '../i18n.js';
import { csvRow, csvCellQ } from '../csvout.js';

export const WIZ_VERSION = 1;
export const WIZ_KEY = 'agtasarim';
/** Sihirbaz adımları */
export const WIZ_STEPS = Object.freeze([
  { key: 'source', label: t('Kaynak') },
  { key: 'main', label: t('Ana pano') },
  { key: 'feeders', label: t('Beslemeler') },
  { key: 'dimension', label: 'BOYUTLANDIR' },
  { key: 'report', label: t('Rapor') },
]);
export const WIZ_STEP_KEYS = WIZ_STEPS.map((s) => s.key);
/** Sihirbazda seçilebilen kaynak türleri (asıl besleme) ve yedek kaynak türleri */
export const WIZ_SOURCE_KINDS = { mvtrafo: SOURCE_KINDS.mvtrafo, trafo: SOURCE_KINDS.trafo, grid: SOURCE_KINDS.grid };
export const WIZ_BACKUP_KINDS = { gen: SOURCE_KINDS.gen, ups: SOURCE_KINDS.ups };
/** Devre türleri için başlangıç değerleri (ÜRÜN KABULÜ; kullanıcı değiştirir) */
export const CIRCUIT_DEFAULTS = Object.freeze({
  aydinlatma: { phase: 'auto', cos: 0.95, S: 1.5, curve: 'B', rcd: true },
  priz: { phase: 'auto', cos: 0.9, S: 2.5, curve: 'B', rcd: true },
  motor: { phase: '3F', cos: 0.85, S: 4, curve: 'D', rcd: false, eta: 0.89, kst: 7 },
  diger: { phase: 'auto', cos: 0.9, S: 2.5, curve: 'C', rcd: true },
});
/** Devre satırına geçirilen ek alanlar (pano cetveli alanları; değer olduğu gibi kopyalanır) */
const ROW_PASS = ['eta', 'kst', 'start', 'startPrev', 'loadType', 'rcd6dc', 'pfIn', 'vfdSpec', 'In', 'devKind', 'Ii', 'catalogId', 'sizeLock', 'n', 'Spe', 'SN', 'i2t', 'ecl', 'Icn', 'tcc', 'ins', 'method', 'Iz', 'mat', 'busway', 'rcdIdn', 'rcdType'];
const FEEDER_PASS = ['Spe', 'SN', 'n', 'mat', 'busway', 'In', 'devKind', 'Ii', 'catalogId', 'sizeLock', 'curve', 'i2t', 'ecl', 'Icn', 'tcc', 'ins', 'method', 'Iz'];

/** Varsayılan sihirbaz girdisi */
export const WIZ_DEFAULTS = Object.freeze({
  source: { kind: 'mvtrafo', SkQmax: 500, SkQmin: 250, RX: 0.1, Sr: 630, uk: 6, Pk: null, Ur: 400, earthing: 'TN-S' },
  backup: { on: false, kind: 'gen', name: 'G1', Sr: 250, xd2: 12, cosr: 0.8, Ilimit: 1.5, bus: '' },
  settings: { vdRef: 'lv', normProfile: 'TR-ETTY', applyDimension: true, views: ['device'] },
  main: { name: 'ADP', U: 400, ks: 0.8, feeder: { cable: 'NYY 4x(1x240)', L: 15, S: 240, mat: 'Cu', n: 1 }, circuits: [] },
  feeders: [],
});

const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);
const pos = (v, d = null) => (num(v) > 0 ? +v : d);
const str = (v, max = 80) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
const nameOk = (s) => /^[^\s/:>]{1,40}$/.test(s);
/** Ağ modelinin kendi kaynak kimlikleri (TR: proje trafosu, SRC: şebeke): bu adlı kaynak modele alınmaz (normalizeNet) */
const reserved = (s) => [SRC, TR].includes(str(s).toLocaleUpperCase('en-US'));
/** Sihirbazda yazılan pano (kind 'panel') ya da yedek kaynak ('source') adının reddedilme nedeni; uygunsa '' */
export function nameProblem(name, kind = 'panel') {
  const s = str(name, 200);
  if (!nameOk(s)) return t('Ad "{name}" kabul edilmedi: 1-40 karakter olmalı; boşluk, "/", ":" ve ">" içeremez. Eski ad korundu.', { name: s });
  return kind === 'source' && reserved(s) ? t('"{name}" adı yedek kaynağa verilemez: ağ modelinde projenin trafosu (TR) ve şebekesi (SRC) için ayrılmıştır. Başka ad verin (ör. G1).', { name: s }) : '';
}
const nf = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : localeNum(+v, numLocale(getOutLang()), d));

// ---------------------------------------------------------------- normalleştirme
function normCircuit(c, i) {
  const o = c && typeof c === 'object' ? c : {};
  const kind = CIRCUIT_DEFAULTS[o.kind] ? o.kind : 'priz';
  const D = CIRCUIT_DEFAULTS[kind];
  const out = {
    no: str(o.no, 12) || String(i + 1), desc: str(o.desc, 60), kind, phase: ['3F', 'L1', 'L2', 'L3'].includes(o.phase) ? o.phase : D.phase,
    P: Math.max(0, num(o.P, 0)), cos: Math.min(1, Math.max(0.1, num(o.cos, D.cos))), L: Math.max(0, num(o.L, 20)),
    S: pos(o.S, D.S), cable: str(o.cable, 60), curve: ['B', 'C', 'D', 'K', 'Z'].includes(o.curve) ? o.curve : D.curve, rcd: o.rcd == null ? D.rcd : !!o.rcd,
  };
  for (const k of ROW_PASS) if (o[k] != null && o[k] !== '') out[k] = clone(o[k]);
  if (kind === 'motor') { if (out.eta == null) out.eta = D.eta; if (out.kst == null) out.kst = D.kst; }
  return out;
}
function normFeeder(f, def) {
  const o = f && typeof f === 'object' ? f : {};
  const out = { cable: str(o.cable, 60) || def.cable, L: Math.max(0, num(o.L, def.L)), S: pos(o.S, def.S), mat: o.mat === 'Al' ? 'Al' : 'Cu', n: Math.max(1, Math.round(num(o.n, 1))) };
  for (const k of FEEDER_PASS) if (o[k] != null && o[k] !== '' && !(k in out)) out[k] = clone(o[k]);
  return out;
}
function normPanelIn(p, def, i) {
  const o = p && typeof p === 'object' ? p : {};
  const name = str(o.name, 40);
  return {
    name: nameOk(name) ? name : `${def.name || 'TP'}-${i + 1}`, parent: str(o.parent, 40), U: pos(o.U, 400), ks: Math.min(1, Math.max(0.05, num(o.ks, def.ks ?? 0.7))),
    feeder: normFeeder(o.feeder, def.feeder || { cable: 'NYY 5x16', L: 30, S: 16 }),
    circuits: (Array.isArray(o.circuits) ? o.circuits : []).slice(0, 400).map(normCircuit),
    ...(pos(o.mainIn) ? { mainIn: +o.mainIn } : {}),
  };
}

/** Sihirbaz girdisini doğrular, eksikleri tamamlar (girdi değişmez) */
export function normalizeWizard(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const D = WIZ_DEFAULTS;
  const s = o.source && typeof o.source === 'object' ? o.source : {};
  const kind = WIZ_SOURCE_KINDS[s.kind] ? s.kind : D.source.kind;
  const source = {
    kind, SkQmax: kind === 'trafo' ? null : pos(s.SkQmax, kind === 'grid' ? null : D.source.SkQmax), SkQmin: kind === 'trafo' ? null : pos(s.SkQmin, null),
    RX: Math.max(0, num(s.RX, D.source.RX)), // trafo verisi: boşaltılan alan (null) boş kalır, hiç yazılmamış (undefined) varsayılanla dolar
    Sr: kind === 'grid' || s.Sr === null ? null : pos(s.Sr, D.source.Sr), uk: kind === 'grid' || s.uk === null ? null : pos(s.uk, D.source.uk),
    Pk: kind === 'grid' ? null : pos(s.Pk, null), Ur: pos(s.Ur, D.source.Ur), earthing: EARTHING.includes(s.earthing) ? s.earthing : D.source.earthing,
  };
  if (source.SkQmin != null && source.SkQmax != null && source.SkQmin > source.SkQmax) source.SkQmin = source.SkQmax;
  const b = o.backup && typeof o.backup === 'object' ? o.backup : {};
  const bname = str(b.name, 40);
  const backup = {
    on: !!b.on, kind: WIZ_BACKUP_KINDS[b.kind] ? b.kind : D.backup.kind, name: nameOk(bname) ? bname : D.backup.name, Sr: pos(b.Sr, D.backup.Sr), xd2: pos(b.xd2, D.backup.xd2),
    cosr: Math.min(1, Math.max(0.1, num(b.cosr, D.backup.cosr))), Ilimit: pos(b.Ilimit, D.backup.Ilimit), bus: str(b.bus, 40),
  };
  const st = o.settings && typeof o.settings === 'object' ? o.settings : {};
  const settings = {
    vdRef: VD_REFS[st.vdRef] ? st.vdRef : D.settings.vdRef, normProfile: ['TR-ETTY', 'IEC'].includes(st.normProfile) ? st.normProfile : D.settings.normProfile,
    applyDimension: st.applyDimension !== false, views: (Array.isArray(st.views) ? st.views : D.settings.views).filter((v) => ['device', 'load', 'sc', 'energy'].includes(v)),
  };
  const main = normPanelIn(o.main || D.main, D.main, 0);
  main.parent = '';
  if (!nameOk(str(o.main?.name, 40))) main.name = D.main.name;
  const feeders = (Array.isArray(o.feeders) ? o.feeders : []).slice(0, 200).map((f, i) => normPanelIn(f, { name: 'TP', ks: 0.7, feeder: { cable: 'NYY 5x16', L: 30, S: 16 } }, i));
  return { version: WIZ_VERSION, source, backup, settings, main, feeders };
}

// ---------------------------------------------------------------- kablo etiketi
const sfmt = (S) => String(S).replace('.', ',');
/** Kablo etiketi: verilmemişse kesitten (3F: NYY 5x S / 4x S, 1F: NYM 3x S) */
export function defaultCable(row, three) {
  if (row.cable) return row.cable;
  return three ? `NYY ${row.kind === 'motor' ? 4 : 5}x${sfmt(row.S)}` : `NYM 3x${sfmt(row.S)}`;
}

// ---------------------------------------------------------------- kurulum
/**
 * Sihirbaz girdisinden pano projesi + ağ verisi + ayarlar.
 * @param {object} raw sihirbaz girdisi (normalizeWizard)
 * @param {{upTo?: string}} o upTo: yalnız bu adıma kadar olan veriler ('source' → ana pano devresiz, 'main' → tali panosuz)
 * @returns {{W, project: {list, source}, net, lf: {vdRef}, dim: {normProfile}, issues: object[]}}
 */
export function buildWizardProject(raw, { upTo = 'report' } = {}) {
  const W = normalizeWizard(raw);
  const step = Math.max(0, WIZ_STEP_KEYS.indexOf(upTo));
  const issues = [];
  const issue = (code, severity, text) => issues.push({ code, severity, text, source: 'agtasarim' });
  const s = W.source;
  const supply = s.kind === 'grid' ? 'sayac' : 'trafo';
  const source = { SkQ: s.SkQmax, Sr: s.Sr, uk: s.uk, Pk: s.Pk, Ur: s.Ur, c: 1.1 };
  const mkPanel = (p, parent, withCircuits) => {
    const pn = newPanel();
    pn.name = p.name;
    if (parent) pn.parent = parent; else delete pn.parent;
    pn.U = p.U; pn.U1 = p.U === 400 ? 230 : Math.round(p.U / Math.sqrt(3));
    pn.ks = p.ks; pn.supply = supply;
    pn.feeder = { ...clone(p.feeder) };
    if (p.mainIn) pn.mainIn = p.mainIn;
    pn.circuits = withCircuits ? phaseAssign(p.circuits).map((c) => ({ ...c, cable: defaultCable(c, c.phase === '3F'), In: c.In ?? 0, ...(c.rcd ? { rcdIdn: c.rcdIdn ?? 30, rcdType: c.rcdType ?? 'A' } : {}) })) : [];
    return pn;
  };
  // devre numarası pano içinde benzersiz olmalı (ağ modeli C:<pano>/<no> kimliği; ikincisi modelden düşerdi)
  const dupCheck = (p) => {
    const seen = new Set(), dup = new Set();
    for (const c of p.circuits) { if (seen.has(c.no)) dup.add(c.no); seen.add(c.no); }
    if (dup.size) issue('dupCircuit', 'error', t('{name}: devre numarası birden çok kullanılmış ({v1}) — numaralar pano içinde benzersiz olmalı', { name: p.name, v1: [...dup].join(', ') }));
  };
  if (step >= 1) dupCheck(W.main);
  if (step >= 2) for (const f of W.feeders) dupCheck(f);
  if (s.kind === 'grid' && s.SkQmax == null) issue('noSkQ', 'warn', t('AG bağlantı noktası: S"kQ max girilmedi — kısa devre hesabı sonsuz güçlü şebeke kabul eder (I"k üst sınır); dağıtım şirketinin bildirdiği değeri girin'));
  if (s.kind !== 'grid' && !(s.Sr > 0 && s.uk > 0)) issue('noTrafo', 'warn', t('Trafo gücü Sr ya da uk girilmedi: kısa devre akımı kontrol edilemedi'));
  const list = [mkPanel(W.main, null, step >= 1)];
  const names = new Set([W.main.name]);
  if (step >= 2) {
    // tali panolar: üst pano yoksa ana panoya bağlanır; sıra üst panodan sonra (topolojik)
    const pending = W.feeders.slice();
    let guard = 0;
    while (pending.length && guard++ < 1000) {
      const i = pending.findIndex((f) => !f.parent || names.has(f.parent) || !W.feeders.some((g) => g.name === f.parent));
      if (i < 0) { for (const f of pending) issue('cycle', 'error', t('{name}: üst pano "{parent}" döngüye giriyor — tali pano eklenmedi', { name: f.name, parent: f.parent })); break; }
      const f = pending.splice(i, 1)[0];
      if (names.has(f.name)) { issue('dupName', 'error', t('"{name}" adı iki kez kullanılmış — ikincisi atlandı', { name: f.name })); continue; }
      let parent = f.parent || W.main.name;
      if (!names.has(parent)) { issue('unknownParent', 'warn', t('{name}: üst pano "{parent}" yok — {name2} panosuna bağlandı', { name: f.name, parent: f.parent, name2: W.main.name })); parent = W.main.name; }
      names.add(f.name);
      list.push(mkPanel(f, parent, true));
    }
  }
  // ağ verisi
  const net = normalizeNet({ system: s.earthing, grid: { earthing: s.earthing, params: { SkQmin: s.SkQmin, RX: s.RX } } });
  if (W.backup.on) {
    const B = W.backup;
    if (reserved(B.name)) issue('reservedName', 'error', nameProblem(B.name, 'source')); // kaynak modele girmezdi, yedek besleme hiç denetlenmezdi
    const bus = B.bus && names.has(B.bus) ? B.bus : W.main.name;
    if (B.bus && !names.has(B.bus)) issue('unknownBus', 'warn', t('Yedek kaynak barası "{bus}" yok — {name} barasına bağlandı', { bus: B.bus, name: W.main.name }));
    const params = B.kind === 'gen' ? { Sr: B.Sr, xd2: B.xd2, cosr: B.cosr, Ur: s.Ur } : { Sr: B.Sr, Ilimit: B.Ilimit, Ur: s.Ur };
    const tn = s.earthing === 'TN-S' || s.earthing === 'TN-C-S';
    net.sources.push({ id: B.name, kind: B.kind, name: B.name, bus, role: 'backup', earthing: s.earthing, nEarth: tn ? 'cep' : '', params, sw: { poles: tn ? 4 : null } });
    if (tn) {
      // çok kaynaklı TN-S: tek CEP ana panoda, kaynak giriş şalterleri 4 kutup (IEC 60364-4-44 444.4.6 / 444.4.7 — opmodes.js)
      net.grid.nEarth = 'cep';
      net.cep = { bus: W.main.name, note: t('AGTASARIM: ana pano PE barası') };
      net.switches[`M:${W.main.name}`] = { poles: 4 };
    }
  }
  const project = { list, source };
  const N = normalizeNet(net);
  if (W.backup.on) {
    // önerilen işletme modları: normal + yedek kaynakla acil besleme (opmodes.suggestModes)
    try { N.modes = suggestModes(buildNetModel({ project, net: N })); N.activeMode = N.modes[0]?.id ?? null; } catch (err) { issue('modes', 'warn', t('İşletme modları önerilemedi: {message}', { message: err.message })); }
  }
  if (step >= 1 && !W.main.circuits.length && !W.feeders.length) issue('empty', 'info', t('{name}: henüz devre ya da tali pano yok', { name: W.main.name }));
  return { W, project, net: normalizeNet(N), lf: { vdRef: W.settings.vdRef }, dim: { normProfile: W.settings.normProfile }, issues };
}

/**
 * Eklenen ağın işletme modlarını hedefe ekler (N yerinde değişir). Mevcut modların sonucu değişmez: eklenen şalterler onlarda normal
 * durumundadır. Eklenen modda ise mevcut şebeke normal işletme modundaki gibidir. Kimliği ya da adı çakışan mod yeniden adlandırılır.
 * @returns {string[]} yeniden adlandırma iletileri
 */
function appendModes(N, modes, model) {
  const out = [], had = N.modes.length > 0, normal = N.modes.find((m) => m.kind === 'normal');
  for (const m of modes) {
    // mevcut normal mod eklenen bölümde de aynı durumu veriyorsa ikinci bir normal mod gerekmez
    if (normal && m.kind === 'normal' && Object.entries(m.sw).every(([k, v]) => model.switches.get(k)?.normal === v)) continue;
    const c = { ...clone(m), sw: { ...(normal?.sw || {}), ...m.sw } };
    const free = (k, f) => { let i = 2, v = m[k]; while (N.modes.some((x) => x[k] === v)) v = f(m[k], i++); return v; };
    c.id = free('id', (s, i) => `${s}-${i}`);
    c.name = free('name', (s, i) => `${s} (${i})`);
    if (c.name !== m.name) out.push(t('"{name}" işletme modu projede zaten var — "{name2}" olarak eklendi', { name: m.name, name2: c.name }));
    N.modes.push(c);
  }
  if (!had) N.activeMode = N.modes[0]?.id ?? null;
  return out;
}

/** Yeni devre için pano içinde kullanılmayan numara (en büyük sayısal numara + 1) */
export function nextCircuitNo(circuits = []) {
  const used = new Set(circuits.map((c) => String(c?.no ?? '')));
  let k = circuits.reduce((m, c) => Math.max(m, /^\d+$/.test(String(c?.no ?? '')) ? +c.no : 0), 0) + 1;
  while (used.has(String(k))) k++;
  return String(k);
}
/**
 * Kaynak türünü değiştirir (yerinde). OG trafosu / trafo → AG bağlantı noktası (grid) geçişinde OG şebekesi için girilmiş
 * S"kQ (ör. 500 MVA) AG bağlantı noktasına taşınmaz (gerçekçi olmayan AG kısa devre akımı verirdi): S"kQ max / min boşaltılır,
 * kullanıcı dağıtım şirketinin bildirdiği değeri girer. Geri dönüşte boş S"kQ varsayılanla dolar (normalizeWizard).
 */
export function setSourceKind(W, kind) {
  const prev = W.source?.kind;
  W.source = { ...(W.source || {}), kind };
  if (kind !== prev && (kind === 'grid' || prev === 'grid')) { W.source.SkQmax = null; W.source.SkQmin = null; delete W.source.Sr; delete W.source.uk; }
  return W;
}

/** Tek fazlı "auto" devreleri L1 → L2 → L3 sırasıyla dağıtır (pano başına; 3F ve açık faz değişmez) */
export function phaseAssign(circuits) {
  let k = 0;
  return circuits.map((c) => (c.phase === 'auto' ? { ...c, phase: ['L1', 'L2', 'L3'][k++ % 3] } : { ...c }));
}

// ---------------------------------------------------------------- hesap
/** Kurulum için ağ modeli */
export const wizardModel = (B) => buildNetModel({ project: B.project, net: B.net });
/** BOYUTLANDIR için kısa devre sağlayıcısı (ext/dimension.js scProvider ile aynı yol: modlar zarfı) */
export function scProviderFor(net, scSettings = null) {
  return (proj) => {
    const M = buildNetModel({ project: proj, net });
    const A = analyze(M);
    return scAnalyze(M, { modes: A.modes, topo: A.topo, settings: scSettings });
  };
}
/**
 * BOYUTLANDIR (yinelemeli; işletme modları zarfıyla kısa devre). Proje değişmez; apply true ise sonuç kopyaya uygulanır.
 * @returns {{R, project}} project: uygulanmış kopya (apply false ise girdi kopyası)
 */
export function wizardDimension(B, { settings = {}, apply = true, catalog = null } = {}) {
  const project = clone(B.project);
  const st = normalizeDimSettings({ ...settings, normProfile: B.dim?.normProfile ?? settings.normProfile, scope: 'all' });
  const R = dimensionProject(project, { settings: st, net: B.net, sc: scProviderFor(B.net), catalog });
  if (apply) applyDimension(project, R);
  return { R, project };
}

const safe = (fn) => { try { return fn(); } catch (err) { return { error: String(err?.message || err) }; } };
/**
 * Rapor özeti: ağ modeli, işletme modları, kısa devre, BOYUTLANDIR, faultsim, vfdload, busbar, unbal1.
 * @param {{project, net}} B  (boyutlandırılmış proje önerilir) · @param {{dim?: object, catalog?, lfSettings?}} o
 */
export function wizardReport(B, { dim = null, catalog = null, lfSettings = null } = {}) {
  const M = buildNetModel({ project: B.project, net: B.net });
  const A = analyze(M);
  const out = { model: modelSummary(M), issues: A.counts };
  out.modes = A.modes.map((m) => { const T = A.topo.get(m.id); return { id: m.id, name: m.name, kind: m.kind, kWOn: T.kWOn, kWOff: T.kWOff, off: T.loadsOff.length, parallel: T.islands.some((I) => I.parallel) }; });
  let sc = null;
  out.sc = safe(() => {
    sc = scAnalyze(M, { modes: A.modes, topo: A.topo });
    const ik3 = sc.buses.filter((b) => b.Ik3max != null).sort((a, b) => b.Ik3max - a.Ik3max)[0] || null;
    const ik1 = sc.circuits.filter((c) => c.Ik1min != null).sort((a, b) => a.Ik1min - b.Ik1min)[0] || null;
    return { maxIk3: ik3 ? { bus: ik3.name, kA: ik3.Ik3max / 1000, ip: ik3.ipmax != null ? ik3.ipmax / 1000 : null } : null, minIk1: ik1 ? { node: ik1.name, kA: ik1.Ik1min / 1000 } : null, issues: sc.counts };
  });
  out.dimension = dim ? { text: dimSummaryText(dim), counts: dim.counts, iterations: dim.iterations, changes: dim.changes.length, converged: dim.converged, selectivity: summarizeSel(dim.selectivity) } : null;
  out.faultsim = safe(() => {
    const ctx = prepareFaultSim(M, { mode: A.modes[0] || NORMAL_MODE, project: B.project, catalog, solution: sc?.perMode?.get((A.modes[0] || NORMAL_MODE).id) || undefined });
    const S = scanFaults(M, { ctx });
    return { mode: S.mode?.name || '', ...S.counts, findings: S.findings.length };
  });
  out.vfd = safe(() => { const rows = vfdRows(B.project.list); return { ...vfdSummary(rows), rows: rows.filter((r) => r.vfd).map((r) => `${r.pano}/${r.no}`) }; });
  out.busbar = safe(() => {
    let res = null;
    try { res = computeProject(B.project.list, B.project.source); } catch { res = null; }
    const bw = projectBusways(B.project, res);
    return { count: bw.length, failed: bw.filter((x) => x.check && x.check.pass === false).map((x) => x.label), unchecked: bw.filter((x) => x.check?.pass == null).map((x) => x.label), items: bw.map((x) => ({ label: x.label, pass: x.check?.pass ?? null, util: x.check?.rating?.util ?? null })) };
  });
  out.unbal = safe(() => {
    const U = runUnbalanced({ M, lfSettings: lfSettings || { vdRef: B.lf?.vdRef } });
    let vuf = null, at = null;
    for (const n of U.S?.nodes?.values?.() || []) if (n.energized && n.vuf != null && (vuf == null || n.vuf > vuf)) { vuf = n.vuf; at = n.name; }
    return { converged: !!U.R?.converged, maxVuf: vuf, at, findings: (U.issues || []).filter((i) => i.severity !== 'info').length };
  });
  return out;
}
function summarizeSel(pairs = []) {
  const by = { tam: 0, kısmi: 0, yok: 0, bilinmiyor: 0 };
  for (const p of pairs || []) by[p.level] = (by[p.level] || 0) + 1;
  return { pairs: (pairs || []).length, ...by, names: selectivityNames(pairs, { out: true }) };
}

/** Rapor özetinden okunur satırlar (komut satırı / iletişim kutusu / CSV) */
export function reportLines(rep) {
  const L = [];
  const m = rep.model || {};
  L.push(tOut('Ağ: {sources} kaynak, {buses} bara, {loads} devre, {kW} kW bağlı güç, {switches} şalter', { sources: m.sources ?? 0, buses: m.buses ?? 0, loads: m.loads ?? 0, kW: nf(m.kW, 1), switches: m.switches ?? 0 }));
  L.push(tOut('Bulgular: {error} hata, {warn} uyarı, {unchecked} kontrol edilemedi', { error: rep.issues?.error ?? 0, warn: rep.issues?.warn ?? 0, unchecked: rep.issues?.unchecked ?? 0 }));
  for (const md of rep.modes || []) L.push(tOut('Mod "{name}": enerjili {kWOn} kW, enerjisiz {off} devre{v1}', { name: md.name, kWOn: nf(md.kWOn, 1), off: md.off, v1: md.parallel ? tOut(', paralel çalışma') : '' }));
  if (rep.sc?.error) L.push(tOut('Kısa devre: hesaplanamadı ({error})', { error: rep.sc.error }));
  else if (rep.sc) L.push(tOut('Kısa devre (IEC 60909-0): en büyük I"k3 {v1} · en küçük I"k1 {v2}', { v1: rep.sc.maxIk3 ? `${nf(rep.sc.maxIk3.kA, 2)} kA (${rep.sc.maxIk3.bus})` : '—', v2: rep.sc.minIk1 ? `${nf(rep.sc.minIk1.kA, 3)} kA (${rep.sc.minIk1.node})` : '—' }));
  if (rep.dimension) L.push(tOut('BOYUTLANDIR: {text} · seçicilik: {tam} tam, {v1} kısmi, {yok} yok', { text: rep.dimension.counts ? dimSummaryText(rep.dimension, true) : rep.dimension.text, tam: rep.dimension.selectivity.tam, v1: rep.dimension.selectivity['kısmi'], yok: rep.dimension.selectivity.yok }), ...(rep.dimension.selectivity.names || []).map((x) => `  ${x.label}: ${x.list.join('; ')}`));
  if (rep.faultsim?.error) L.push(tOut('Arıza simülasyonu: {error}', { error: rep.faultsim.error }));
  else if (rep.faultsim) L.push(tOut('Arıza simülasyonu ({mode}): {nodes} düğüm, {nonSelective} seçici olmayan, {noTrip} açmayan, {noData} veri eksik', { mode: rep.faultsim.mode, nodes: rep.faultsim.nodes, nonSelective: rep.faultsim.nonSelective, noTrip: rep.faultsim.noTrip, noData: rep.faultsim.noData }));
  if (rep.vfd?.error) L.push(tOut('VFD yükleri: {error}', { error: rep.vfd.error }));
  else if (rep.vfd) L.push(tOut('VFD yükleri: {count} devre, {kW} kW{v1}', { count: rep.vfd.count, kW: nf(rep.vfd.kW, 1), v1: rep.vfd.rows?.length ? ` (${rep.vfd.rows.join(', ')})` : '' }));
  if (rep.busbar?.error) L.push(tOut('Bara kanalı: {error}', { error: rep.busbar.error }));
  else if (rep.busbar) L.push(tOut('Bara kanalı: {count} atama{v1}', { count: rep.busbar.count, v1: rep.busbar.failed.length ? tOut(', uygun olmayan: {list}', { list: rep.busbar.failed.join(', ') }) : rep.busbar.unchecked?.length ? tOut(', kontrol edilemeyen: {list}', { list: rep.busbar.unchecked.join(', ') }) : rep.busbar.count ? tOut(', tümü uygun') : '' }));
  if (rep.unbal?.error) L.push(tOut('Dengesiz akış: {error}', { error: rep.unbal.error }));
  else if (rep.unbal) L.push(tOut('Dengesiz akış: {v1} · en büyük VUF {v2} · {findings} bulgu', { v1: rep.unbal.converged ? tOut('yakınsadı') : tOut('YAKINSAMADI'), v2: rep.unbal.maxVuf != null ? `%${nf(rep.unbal.maxVuf, 2)} (${rep.unbal.at})` : '—', findings: rep.unbal.findings }));
  return L;
}
/** Rapor CSV (iki sütun: Bölüm; Sonuç) */
export function reportCsv(rep, { title = tOut('AGTASARIM raporu') } = {}) {
  const rows = [[title], [], [tOut('Bölüm'), tOut('Sonuç')], ...reportLines(rep).map((l) => { const i = l.indexOf(':'); return i > 0 ? [l.slice(0, i), l.slice(i + 1).trim()] : ['', l]; })];
  return '﻿' + rows.map((r) => csvRow(r, csvCellQ)).join('\r\n');
}

// ---------------------------------------------------------------- çizim işlemleri (applyOps)
/**
 * Mod paftalarını applyOps işlem listesine çevirir (katmanlar + nesne ekleme). Önceki AGGORUNUM nesneleri (aynı pafta
 * anahtarı) silinir: yeniden üretim tek adımdır.
 * @param {object} M ağ modeli · @param {{views?, at?, unit?, existing?: string[] (silinecek UID'ler), hasLayer?: (ad) => boolean, lf?, sc?, modes?, project?}} o
 * @returns {{ops: object[], pages: object[]}}
 */
export function viewOps(M, o = {}) {
  const { pages } = modePages(M, { views: o.views, at: o.at, unit: o.unit, lf: o.lf, sc: o.sc, modes: o.modes, project: o.project, startPage: o.startPage });
  const ops = [];
  const layers = {};
  for (const p of pages) Object.assign(layers, p.layers);
  const has = typeof o.hasLayer === 'function' ? o.hasLayer : () => false;
  for (const name of Object.keys(layers)) if (!has(name)) ops.push({ op: 'layer', name, props: { color: layerHex(name) } });
  for (const u of o.existing || []) ops.push({ op: 'del', uid: u });
  for (const p of pages) for (const e of p.entities) ops.push({ op: 'add', entity: e });
  return { ops, pages };
}

/**
 * Kurulumu mevcut projeye birleştirir (yerinde). mode 'replace': proje ve ağ verisi kurulumla değiştirilir;
 * 'append': panolar eklenir (ad çakışması hata), ek kaynaklar / CEP / kutup ayarları eklenir.
 * @param {{list, source, ext?}} target pano projesi · @param {object|null} targetNet doc.net · @param {object} B kurulum
 * @returns {{ok, errors, project, net, added: string[]}}
 */
export function mergeBuild(target, targetNet, B, { mode = 'replace', project = null } = {}) {
  const src = project || B.project;
  const errors = [];
  const T = target && typeof target === 'object' ? target : { list: [] };
  if (mode === 'append') {
    const have = new Set((T.list || []).map((p) => p.name));
    for (const p of src.list) if (have.has(p.name)) errors.push(t('"{name}" panosu projede zaten var', { name: p.name }));
    if (errors.length) return { ok: false, errors, project: T, net: targetNet, added: [] };
    const N = normalizeNet(targetNet);
    // ikinci kök pano gelince asıl besleme kaynağı mevcut panonun ana şalterini devralırdı (model.js): bugünkü giriş şalteri sabitlenir
    if (N.sources.some((s) => s.role === 'normal' && !s.sw.id)) {
      const M = buildNetModel({ project: { list: T.list || [], source: T.source }, net: N });
      for (const s of N.sources) if (s.role === 'normal' && !s.sw.id && M.switches.has(`Q:${s.id}`)) s.sw.id = `Q:${s.id}`;
    }
    const added = normalizeNet(B.net);
    const ids = new Set([...N.sources.map((s) => s.id), ...N.couplings.map((c) => c.id)]);
    for (const c of added.sources) {
      const s = { id: c.id };
      if (ids.has(c.id)) {
        let k = 2;
        const stem = s.id.slice(0, 36); // kimlik en çok 40 karakterdir: uzun ada eklenen sıra numarası kaynağı düşürmesin
        while (ids.has(`${stem}-${k}`)) k++;
        c.id = `${stem}-${k}`; if (c.name === s.id) c.name = c.id;
        errors.push(t('"{id}" kaynak kimliği ağ modelinde zaten var — "{id2}" olarak eklendi', { id: s.id, id2: c.id }));
      }
      ids.add(c.id);
      N.sources.push(clone(c));
    }
    const M = buildNetModel({ project: { list: src.list, source: src.source }, net: added });
    // silinmiş bir panodan / kaynaktan kalan eski kayıt, aynı adlı yeni şalteri açık ya da kilitli göstermesin
    for (const k of M.switches.keys()) { delete N.switches[k]; for (const m of N.modes) delete m.sw[k]; }
    Object.assign(N.switches, clone(B.net.switches));
    // kaynağın kimliği değiştiyse modlar yeni kimlikle yeniden kurulur (şalter Q:<kimlik>, ad "<kaynak> ile acil besleme")
    errors.push(...appendModes(N, added.sources.some((s, i) => s.id !== B.net.sources[i].id) ? suggestModes(M) : added.modes, M));
    if (!N.cep.bus && B.net.cep.bus) N.cep = clone(B.net.cep);
    if (!N.system) N.system = B.net.system;
    // ağ (şebeke) verisi: hedefte boş olan alanlar sihirbazdan; dolu ve farklıysa korunur, uyarılır
    const gp = N.grid.params || (N.grid.params = {}), wp = B.net.grid?.params || {};
    for (const k of ['SkQmin', 'RX']) {
      if (wp[k] == null) continue;
      if (gp[k] == null) gp[k] = wp[k];
      else if (+gp[k] !== +wp[k]) errors.push(t('Şebeke {k} mevcut projede {v1} — korunur (sihirbaz raporu {v2} ile hesaplandı)', { k, v1: gp[k], v2: wp[k] }));
    }
    if (!N.grid.earthing && B.net.grid?.earthing) N.grid.earthing = B.net.grid.earthing;
    T.list = [...(T.list || []), ...clone(src.list)];
    if (!T.source || !(+T.source.Sr > 0 || +T.source.SkQ > 0)) T.source = clone(src.source);
    else {
      const a = T.source, b = src.source || {};
      const diff = ['Sr', 'uk', 'SkQ', 'Ur'].filter((k) => b[k] != null && a[k] != null && +a[k] !== +b[k]);
      if (diff.length) errors.push(t('Mevcut proje kaynağı korunur ({v1}); sihirbaz raporu {v2} ile hesaplandı — sonuçlar rapordan farklı olabilir', { v1: diff.map((k) => `${k} ${a[k]}`).join(', '), v2: diff.map((k) => `${k} ${b[k]}`).join(', ') }));
    }
    return { ok: true, errors, project: T, net: normalizeNet(N), added: src.list.map((p) => p.name) };
  }
  T.list = clone(src.list);
  T.source = clone(src.source);
  T.cur = 0;
  return { ok: true, errors, project: T, net: normalizeNet(clone(B.net)), added: src.list.map((p) => p.name) };
}

// ---------------------------------------------------------------- şablonlar / favoriler
/**
 * KURGUSAL örnek şablon (gerçek proje / üretici verisi değildir): 630 kVA trafo, ana pano, iki tali pano, VFD'li pompa,
 * isteğe bağlı jeneratör.
 */
export const WIZ_SAMPLE = Object.freeze({
  name: t('Örnek bina (KURGUSAL)'),
  source: { kind: 'mvtrafo', SkQmax: 500, SkQmin: 250, RX: 0.1, Sr: 630, uk: 6, Ur: 400, earthing: 'TN-S' },
  backup: { on: true, kind: 'gen', name: 'G1', Sr: 200, xd2: 12, cosr: 0.8 },
  settings: { vdRef: 'lv', normProfile: 'TR-ETTY', applyDimension: true, views: ['device', 'energy'] },
  main: {
    name: 'ADP', U: 400, ks: 0.8, feeder: { cable: 'NYY 4x(1x240)', L: 12, S: 240, mat: 'Cu', n: 1 },
    circuits: [
      { desc: t('Hidrofor pompası (VFD)'), kind: 'motor', phase: '3F', P: 7.5, L: 35, start: 'VFD' },
      { desc: t('Asansör'), kind: 'motor', phase: '3F', P: 11, L: 45 },
    ],
  },
  feeders: [
    { name: 'KAT-1', ks: 0.7, feeder: { cable: 'NYY 5x16', L: 40, S: 16 }, circuits: [{ desc: t('Aydınlatma'), kind: 'aydinlatma', P: 1.2, L: 30 }, { desc: t('Priz'), kind: 'priz', P: 2.5, L: 25 }, { desc: t('Klima'), kind: 'diger', P: 3, L: 20 }] },
    { name: 'KAT-2', ks: 0.7, feeder: { cable: 'NYY 5x16', L: 55, S: 16 }, circuits: [{ desc: t('Aydınlatma'), kind: 'aydinlatma', P: 1.2, L: 30 }, { desc: t('Priz'), kind: 'priz', P: 2.5, L: 25 }] },
  ],
});
/** Favori listesini doğrular: [{name, data}] (ad benzersiz, en çok 50) */
export function normalizeFavorites(raw) {
  const out = [], seen = new Set();
  for (const f of Array.isArray(raw) ? raw : []) {
    const name = str(f?.name, 60);
    if (!name || seen.has(name) || !f.data || typeof f.data !== 'object') continue;
    seen.add(name);
    out.push({ name, data: normalizeWizard(f.data) });
    if (out.length >= 50) break;
  }
  return out.sort((a, b) => natural(a.name, b.name));
}
