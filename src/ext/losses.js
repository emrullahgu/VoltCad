// Kayıp / enerji verimliliği raporu (KAYIPRAPOR), trafo seçimi, TOC/PEI karşılaştırması ve temel jeneratör boyutlandırması.
// Hesap mantığı DOM'suzdur: src/losses.js (kayıplar, yıllık enerji) ve src/net/sources.js (seçim, TOC, PEI, jeneratör).
// Durum proje kapsamlı eklenti verisinde (project.ext.losses → .vcad) saklanır. Belge: docs/features/losses.md
import { boxMax } from '../ui/numinput.js';
import { buildNetGraph, powerMismatches, withLargerPower } from '../netgraph.js';
import { registerCommand, registerAction, registerMenuItem, registerCalc, registerReportSection, extData, getHost, lossLoadSource } from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import { networkLosses, fillDefaults, lossCsv, DEFAULTS, REFS, HOURS_YEAR, transformerEfficiency } from '../losses.js';
import { selectTransformer, compareAlternatives, capitalization, parseTierCsv, tierCheck, pei, sizeGenerator, SAMPLE_TIER_CSV, START_METHODS, loadKVA as runKVA, REFS as SREFS } from '../net/sources.js';
import { computeProject, isSpare, kindOf, noPower, supplyCos } from '../panel.js';
import { cosGiven } from '../verdict.js';
import { classify } from '../demand.js';
import { startMethodOf } from '../net/vfdload.js';
import { motorData, normalizeMsSettings, codeLetterSlr, MS_DEFAULTS } from '../net/motorstart.js';
import { t, tnOut, tn, tc, tOut, N_, numLocale, getOutLang } from '../i18n.js';
import { girilen, sayi } from '../karar.js';
import { toOut, pctOut, pctUi } from '../i18nout.js';
import { sectionVerdict, sectionFailed } from '../rules/calcfind.js';
import { lossesWithoutPrices } from '../commercial.js';
import { lostRouteNote } from '../autocircuit.js';

const KEY = 'losses';
let fallback = null;

/** Proje kapsamlı kayıp durumu (fillDefaults uygulanmış) */
export function lossState() {
  const H = getHost();
  if (!H?.project?.()) return fillDefaults(fallback ||= {});
  return fillDefaults(extData(KEY, {}));
}
registerExtBlank(KEY, lossState);
function project() { return getHost()?.project?.() || { list: [], source: null }; }
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };

/** Pano ısıl hesabında (PANOISI) tanımlı ana baralar → kayıp hesabına bara girdisi */
function busbarsFromThermal(P) {
  const th = P?.ext?.thermal?.panels;
  if (!th) return {};
  const out = {};
  for (const [name, st] of Object.entries(th)) {
    const b = st?.bus;
    if (!b?.on || !b.size) continue;
    const L = +b.L > 0 ? +b.L : (+st.W > 0 ? +st.W : 600) / 1000;
    out[name] = { size: b.size, n: +b.n || 1, L, kac: +b.kac > 0 ? +b.kac : 1, theta: 65 };
  }
  return out;
}

/** Pano listesi, cetvel / çizim güç farkında büyük güçle (fark yoksa aynı liste) */
function largerList(list) {
  const d = getHost()?.modelDoc || getHost()?.doc;
  if (!d || typeof d.items !== 'object') return list;
  try { return withLargerPower(list, powerMismatches(buildNetGraph(d, { list }))); } catch { return list; }
}
/**
 * Tüm hesap (test edilebilir): {res, net, sel, cmp, tiers, gen, src}
 * @param {object} ctx isteğe bağlı {list, res, source, st}
 */
export function computeAll(ctx = {}) {
  const P = project();
  const list0 = ctx.list || P.list || [], list = largerList(list0);
  const source = ctx.source !== undefined ? ctx.source : P.source;
  const st = fillDefaults(ctx.st || lossState());
  let res = list === list0 ? ctx.res || null : null;
  if (!res) { try { res = computeProject(list, source); } catch { res = new Map(); } }
  const lsrc = lossLoadSource({ list: list0, res, source });
  const net = networkLosses(list, res, st, { source, currentOf: lsrc?.currentOf, transformerKVA: lsrc?.transformerKVA, transformers: lsrc?.transformers, busbars: busbarsFromThermal(P), extraSources: ((getHost()?.modelDoc || getHost()?.doc)?.net?.sources || []).filter((s) => s.role !== 'backup').length });
  // currentLabel → rapor (çıktı dili), currentLabelUi → diyalog (arayüz dili); not (lsrc.note) bir ileti kimliğidir
  if (lsrc?.label) { net.currentLabel = lsrc.label + (lsrc.note ? tOut(lsrc.note) : ''); net.currentLabelUi = lsrc.label + (lsrc.note ? t(lsrc.note) : ''); }
  const tiers = parseTierCsv(st.tiers || '');
  // trafo seçimi
  const s = st.sel;
  const loadKVA = s.load === 'manual' ? +s.loadKVA : net.Sload;
  const capIn = { price: st.toc.price !== '' && st.toc.price != null ? st.toc.price : st.price, years: st.toc.years, rate: st.toc.rate, T: net.lf.T, LLF: net.lf.LLF, Tenergized: +st.Tenergized > 0 ? +st.Tenergized : net.lf.T };
  // pano: gücü o panonun toplam satırına giren devre; motorun kendi satırı vardır
  const doc = getHost()?.modelDoc || getHost()?.doc;
  net.lostL = doc?.order ? (T) => lostRouteNote(doc, list0, T) : () => ''; // silinen güzergâhın boyuyla hesaplanan devreler
  const noP = list.flatMap((pn) => noPower(pn).map((c) => ({ pano: genMotor(c) ? null : pn.name, no: `${pn.name}/${c.no}` })));
  if (noP.length) net.warnings.push(t(NO_POWER, { list: noP.map((x) => x.no).join(', ') }));
  const sel = s.load !== 'manual' && noP.length ? { ok: false, errors: [t('Trafo gücü kontrol edilemedi: panolardan alınan yük eksik. Güçleri PANO cetvelinde girin ya da yükü elle yazın')], warnings: [] } : loadKVA > 0 ? selectTransformer({ loadKVA, diversity: s.diversity, reserve: s.reserve, maxLoading: s.maxLoading, n: s.n, redundant: s.redundant, criterion: s.criterion, alternatives: st.alternatives, cap: capIn, tiers: tiers.rows }) : null;
  // TOC karşılaştırması (alternatifler)
  const betaElle = String(st.toc.beta ?? '').trim() !== ''; // yazılmış ama geçersiz β yükten bulunanla değiştirilmez (compareAlternatives bildirir)
  const nT = sayi(s.n), nOk = Number.isInteger(nT) && nT >= 1; // boş ya da kesirli trafo sayısı yuvarlanmaz: birim yük bilinmeden TOC sıralanmaz
  const Sload = betaElle || !nOk ? null : (loadKVA > 0 ? loadKVA * (+s.diversity > 0 ? Math.min(1, +s.diversity) : 1) / nT : null);
  const cmp = st.alternatives.length ? compareAlternatives(st.alternatives, { ...capIn, beta: betaElle ? st.toc.beta : 1, Sload, tiers: tiers.rows.length ? tiers.rows : null, errors: nOk || betaElle || !(loadKVA > 0) ? [] : [t('Paralel trafo sayısı 1 ya da daha büyük tam sayı olmalı ({n})', { n: String(s.n ?? '') })] }) : null;
  // mevcut trafo (kaynak tanımı)
  let cur = null;
  if (+source?.Sr > 0) {
    const P0 = +st.P0 > 0 ? +st.P0 : +source.P0 > 0 ? +source.P0 : null;
    const Pk = +source.Pk > 0 ? +source.Pk : null;
    cur = { Sr: +source.Sr, P0, Pk, pei: P0 && Pk ? pei({ Sr: +source.Sr, P0, Pk }) : null, tier: P0 && Pk && tiers.rows.length ? tierCheck({ Sr: +source.Sr, P0, Pk }, tiers.rows) : null };
  }
  const gen = st.gen.loads.length ? sizeGenerator({ ...st.gen, incomplete: [...new Set(st.gen.loads.flatMap((l) => genNoPower(l, noP)))] }) : null;
  // liste panolardan bir kez doldurulur; cetvel sonradan değiştiyse (yük, cos φ, verim, kalkış ya da yeni devre) seçilen güç eski yüke göredir
  if (gen) {
    gen.stale = !!st.gen.from && st.gen.from !== genLoadsSign(genLoadsFromPanels(list, res)); // elle yazılan liste karşılaştırılmaz
    const old = gen.stale ? genStaleLoads(st.gen.loads, list, res) : []; // gücü değişen ya da silinenler adıyla yazılır
    const yeni = gen.stale ? genNewLoads(st.gen.loads, list, res) : [];
    if (gen.stale && gen.warnings) gen.warnings.push(old.length ? staleText(old) : t('Yük listesi panolardan doldurulduktan sonra pano yükleri değişti: jeneratör gücü eski yüke göre hesaplandı — "{button}" ile yenileyin', { button: t('Panolardan doldur') }));
    if (yeni.length && gen.warnings) gen.warnings.push(t('Panolarda olup jeneratör listesinde olmayan yükler: {list}', { list: yeni.slice(0, 10).join('; ') + (yeni.length > 10 ? ` … (${yeni.length})` : '') }));
  }
  return { list, res, st, net, sel, cmp, tiers, cur, gen, source, loadKVA, capIn, noP };
}

const NO_POWER = N_('Gücü girilmemiş devreler: {list}. Pano toplamı eksik: kayıp, trafo yükü ve TOC yalnız alt sınırdır');
/** Listedeki yükün panodan eksik toplanan devreleri; kW elle değiştirildiyse eksik sayılmaz */
const genNoPower = (l, noP) => (l?.ref != null && +l.kW === +l.refKW ? noP.filter((x) => x.pano === l.ref || x.no === l.ref).map((x) => x.no) : []);
/** Listenin dilden bağımsız izi (yük adı çıktı dilindedir) */
export const genLoadsSign = (loads) => JSON.stringify(loads.map((l) => [l.kW, l.cos, l.eta ?? '', l.kst ?? '', !!l.motor, l.start ?? '', ...(l.startX != null ? [+(l.startX / (+l.kst || 7)).toFixed(4)] : l.startFactor != null ? [+(+l.startFactor).toFixed(4)] : [])])); // startX eski kaydın biçimiyle (kilitli rotor akımına oran) yazılır
/** Yol verici parametresi: yöntem → [pano satırı alanı, MOTORKALKIS ayarı] */
const START_PAR = { AT: ['startTap', 'atTap'], SS: ['startLim', 'ssLim'], VFD: ['vfdK', 'vfdK'] };
/** MOTORKALKIS'ın motor saydığı devre: motor ya da sürücülü yük (motor türünde değilse P şebekeden çekilen güçtür, η = 1) */
const genMotor = (c) => kindOf(c) === 'motor' || startMethodOf(c) === 'VFD';
/** Motor satırının MOTORKALKIS ile aynı kalkış verisi: {start, kst, startFactor? (× kilitli rotor), startX? (× anma)} — yalnız yöntemin genel katsayısı geçerli değilse yazılır */
function genStart(c, ms, run) {
  const m = startMethodOf(c), start = START_METHODS[m] ? m : 'DOL', par = START_PAR[start];
  const md = motorData({ ...c, start }, { conn: c.phase === '3F' ? '3F' : 'L1' }, ms);
  const kst = +c.kst > 0 ? +c.kst : +c.slr > 0 || codeLetterSlr(c.kstCode) != null ? +(md.kst || 0).toFixed(3) || '' : +c.kst || '';
  const given = par ? +c[par[0]] > 0 || ms[par[1]] !== MS_DEFAULTS[par[1]] : start === 'YD' && c.phase !== '3F';
  return { kst, start, ...(given && md.SLR > 0 ? (START_METHODS[start].x ? { startX: +(md.Sline / runKVA(run)).toFixed(6) } : { startFactor: +(md.Sline / md.SLR).toFixed(6) }) : {}) };
}
/** Panolardan jeneratör yük listesi (adlar projeye kaydedilir ve rapora yazılır → çıktı dili): motor devreleri ayrı, diğerleri pano başına toplam (talep katsayısıyla) */
export function genLoadsFromPanels(list, res = null) {
  const out = [], from = (ref, kW) => ({ ref, refKW: kW }); // alındığı pano / devre ve o andaki güç (genStaleLoads)
  const ms = normalizeMsSettings(getHost()?.project?.()?.ext?.motorstart);
  for (const pn of list) {
    let other = 0, S = 0, dem = 0, demS = 0, bad = null; // S, demS: kVA toplamı (cos φ güçle ağırlıklı ortalanırsa kVA eksik çıkar)
    const dm = res?.get?.(pn.name)?.demand || null, fOf = new Map((dm?.classes || []).map((c) => [c.cls, c.f])); // talep profili: her devre kendi sınıfının katsayısıyla
    for (const c of pn.circuits || []) {
      if (genMotor(c)) {
        const cs = supplyCos({ ...c, cos: +c.cos || 0.85 }), m = kindOf(c) === 'motor' ? c : { ...c, eta: 1 }; // girilmemiş verim ve cos φ boş kalır: sizeGenerator PANO / MOTORKALKIS kabulüyle hesaplar ve adıyla bildirir
        const l = { name: `${pn.name}/${c.no} ${c.desc || ''}`.trim(), kW: +c.P > 0 ? +c.P : isSpare(c) ? 0 : '', cos: +c.cos && !cosGiven(c.cos) ? c.cos : +c.cos || cs !== 0.85 ? +cs : '', eta: +m.eta || '', motor: true };
        out.push({ ...l, ...genStart(m, ms, l), ...from(`${pn.name}/${c.no}`, +c.P || 0) });
      }
      else if (+c.P > 0) {
        const P = +c.P, cos = +supplyCos(c) || 1; if (!cosGiven(c.cos)) bad ??= c.cos ?? ''; // girilmemiş ya da olanaksız: ortalamada kaybolmaz, sizeGenerator bildirir
        other += P; S += P / cos;
        if (dm) { const d = P * (fOf.get(classify(c, { panelClass: pn.demand?.cls })) ?? 1) * (dm.ks ?? 1); dem += d; demS += d / cos; }
      }
    }
    const ks = dm && other > 0 ? +(dem / other).toFixed(3) : +pn.ks > 0 ? +pn.ks : 1;
    // hiçbir devresinin gücü girilmemiş pano da listede görünür (kW boş); eksik devreler computeAll'da adıyla yazılır
    if (!(other > 0) && noPower(pn).some((c) => !genMotor(c))) out.push({ name: tOut('{name} diğer yükler (ks = {ks})', { name: pn.name, ks }), kW: '', cos: '', motor: false, ...from(pn.name, 0) });
    if (other > 0) out.push({ name: tOut('{name} diğer yükler (ks = {ks})', { name: pn.name, ks }), kW: +(dm ? dem : other * ks).toFixed(3), cos: bad ?? +(dem > 0 ? dem / demS : other / S).toFixed(4), motor: false, ...from(pn.name, +(dm ? dem : other * ks).toFixed(3)) });
  }
  return out;
}

// ---------------- Görünüm ----------------
/** "Panolardan doldur" ile alınmış, sonra panoda değişmiş ya da silinmiş yükler: [{name, from, to: kW | null}]. Listede elle değiştirilen güç sorun değildir. */
export function genStaleLoads(loads, list, res = null) {
  const now = new Map(genLoadsFromPanels(list, res).map((x) => [x.ref, x.kW]));
  return (loads || []).filter((l) => l?.ref != null && Math.abs((now.get(l.ref) ?? 0) - l.refKW) > 1e-3).map((l) => ({ name: l.ref || l.name, from: l.refKW, to: now.get(l.ref) ?? null }));
}
/** Panolarda gücü olan, listede satırı bulunmayan yükler (sonradan eklenen ya da listeden silinen); başvurusuz eski listede bilinmez */
export function genNewLoads(loads, list, res = null) {
  const has = new Set((loads || []).map((l) => l?.ref).filter((r) => r != null));
  return has.size ? genLoadsFromPanels(list, res).filter((x) => !(x.kW <= 0 && x.kW !== '') && !has.has(x.ref)).map((x) => x.name) : [];
}
const staleText = (list) => { const f = (v) => (v == null ? '—' : (+v).toLocaleString(numLocale(), { maximumFractionDigits: 2 })); return t('Jeneratör yükleri panolardan alındıktan sonra değişti: {list}. Sonuç eski yüklerle hesaplandı, "Panolardan doldur" ile yenileyin.', { list: list.map((x) => `${x.name} (${f(x.from)} → ${f(x.to)} kW)`).join('; ') }); };
/** Çevrilmiş cümlede \u0001 işaretinin yerine kalın değer koyar (cümleyi bölmeden satır içi biçim) */
const boldIn = (h, s, val) => { const i = s.indexOf('\u0001'); return i < 0 ? [s, ' ', h('b', {}, val)] : [s.slice(0, i), h('b', {}, val), s.slice(i + 1)]; };
const WARN = 'color:var(--warn)';
const CAP_STEP = N_('Kalkış kVA ölçütü: {name} en son yol alırken {Speak} kVA → jeneratör ≥ {Scap} kVA');
const KIND = { cable: N_('Kablolar'), device: N_('Çıkış cihazları'), feeder: N_('Kök besleme kabloları'), main: N_('Ana şalterler'), bus: N_('Baralar'), trafo: N_('Trafo') };

function view(focus = null) {
  const H = getHost(), { h, fmt } = H;
  const wrap = h('div', { 'data-loss': 'root' });
  const build = () => {
    const st = lossState();
    const out = h('div', { 'data-loss': 'out' });
    const update = () => { persist(); render(); };
    const num = (o, k, a = {}) => h('input', { type: 'number', step: 'any', value: o[k] === '' || o[k] == null ? '' : String(o[k]), 'data-k': k, ...a,
      onchange: (e) => { o[k] = e.target.value === '' ? '' : +e.target.value; update(); } });
    const txt = (o, k, a = {}) => h('input', { value: o[k] ?? '', 'data-k': k, ...a, onchange: (e) => { o[k] = e.target.value; update(); } });
    const sel = (o, k, opts, rebuild = false) => h('select', { 'data-k': k, onchange: (e) => { const v = e.target.value; o[k] = v !== '' && !isNaN(+v) ? +v : v; persist(); if (rebuild) build(); else render(); } },
      ...opts.map(([v, l]) => h('option', { value: String(v), selected: String(o[k]) === String(v) }, l)));
    const chk = (o, k, label, rebuild = false) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!o[k], 'data-k': k, onchange: (e) => { o[k] = e.target.checked; persist(); if (rebuild) build(); else render(); } }), label);
    const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
    const sec = (t, id) => g.append(h('div', { style: 'grid-column:1/-1;margin-top:6px;font-weight:700;font-size:12px', 'data-sec': id || '' }, t));
    const add = (l, el, title = null) => g.append(h('label', { title }, l), el);
    const full = (el) => g.append(h('div', { style: 'grid-column:1/-1' }, el));

    sec(t('Yük ve kayıp yük faktörü'), 'lf');
    add(t('Yöntem'), sel(st, 'mode', [['k', 'LF + k (LLF = k·LF + (1−k)·LF²)'], ['profile', t('Yük profili (saat × oran)')]], true));
    if (st.mode === 'profile') {
      const tb = h('tbody', {}, ...st.profile.map((r, i) => h('tr', {},
        h('td', {}, h('input', { type: 'number', step: 'any', min: '0', value: String(r.h ?? ''), style: 'width:70px', onchange: (e) => { const v = girilen(e.target, r.h, getHost().toast); if (v != null) { r.h = v; update(); } } })),
        h('td', {}, h('input', { type: 'number', step: 'any', min: '0', value: String(r.f ?? ''), style: 'width:60px', onchange: (e) => { const v = girilen(e.target, r.f, getHost().toast); if (v != null) { r.f = v; update(); } } })),
        h('td', {}, h('button', { class: 'btn small', type: 'button', onclick: () => { st.profile.splice(i, 1); persist(); build(); } }, '×')))));
      full(h('div', {}, h('table', { class: 'count-table', style: 'font-size:11px' }, h('thead', {}, h('tr', {}, h('th', {}, t('Saat/yıl')), h('th', {}, t('Yük / tepe')), h('th', {}, ''))), tb),
        h('button', { class: 'btn small', type: 'button', onclick: () => { st.profile.push({ h: 1000, f: 0.5 }); persist(); build(); } }, t('+ Basamak'))));
    } else {
      add(t('Yıllık yük faktörü LF'), num(st, 'LF', { min: '0', max: '1', step: '0.05' }), t('Ortalama yük / tepe yük'));
      add(t('k (LLF parametresi)'), num(st, 'k', { min: '0', max: '1', step: '0.05' }), t('LLF = k·LF + (1−k)·LF²; yaygın aralık 0,15…0,3 (kullanıcı parametresi)'));
    }
    add(t('Yıllık işletme süresi T [h]'), num(st, 'hours', { min: '1' }));
    add(t('Devre yükleme katsayısı (RDF)'), num(st, 'rdf', { min: '0', max: '1', step: '0.05' }), t('Devre akımı I = RDF·Ib (1: devreler Ib ile — güvenli taraf; tali pano beslemelerine uygulanmaz)'));
    sec(t('İletken sıcaklığı ve cihazlar'));
    add(t('İletken sıcaklığı'), sel(st, 'thetaMode', [['auto', t('Yükten tahmin: θ = θa + (θmax − θa)(I/Iz′)²')], ['fixed', t('Sabit θ')]], true));
    if (st.thetaMode === 'fixed') add('θ [°C]', num(st, 'theta'));
    add(t('Ana şalter kutup sayısı'), sel(st, 'mainPoles', [[3, t('3 kutup')], [4, t('4 kutup (nötr akım taşır)')]]));
    sec(t('Trafo kayıpları'));
    full(chk(st, 'includeTrafo', t('Trafo kayıplarını ekle (kaynak tanımındaki Sr ve Pk ile)')));
    add(t('Boşta kayıp P0 [kW]'), num(st, 'P0', { min: '0' }), t('Trafo etiketi / üretici verisi (kaynak tanımında P0 alanı yok)'));
    add(t('Trafo yükü eşzamanlılık katsayısı'), num(st, 'trafoKs', { min: '0', max: '1', step: '0.05' }), t('Kök panoların talep güçleri toplamına uygulanır'));
    add(t('Enerjili süre [h/yıl]'), num(st, 'Tenergized', { placeholder: 'T', min: '0' }), t('Boşta kayıp trafo enerjili olduğu sürece oluşur (boş: T)'));
    sec(t('Enerji maliyeti'));
    add(t('Enerji birim fiyatı [/kWh]'), num(st, 'price', { min: '0', placeholder: t('girilmedi') }), t('Kullanıcı verisi (tarife) — VoltCAD fiyat dağıtmaz'));
    add(t('Para birimi'), txt(st, 'currency', { style: 'width:60px' }));
    full(chk(st, 'report', t('Elektrik hesap raporuna ekle (3A. Ek hesaplar)')));
    add(t('Raporda en büyük kayıplı devre sayısı'), num(st, 'topN', { min: '1', step: '1' }));

    const render = () => { out.replaceChildren(...resultNodes(computeAll({ st: lossState() }), { update, build })); };
    wrap.replaceChildren(g, out, h('p', { class: 'note' }, t(NOTE, noteParams())));
    render();
    if (focus) setTimeout(() => wrap.querySelector?.(`[data-sec="${focus}"]`)?.scrollIntoView?.({ block: 'start' }), 0);
  };
  build();
  return wrap;
}

function resultNodes(A, { update, build }) {
  const H = getHost(), { h, fmt } = H;
  const { net, st } = A;
  const cur = net.currency || 'TL';
  const money = (v) => (v == null ? '—' : `${fmt(v, 0)} ${cur}`);
  const out = [];
  const title = (t, id) => h('div', { style: 'margin-top:10px;font-weight:700', 'data-sec': id || '' }, t);
  // ---- özet ----
  out.push(title(t('Kayıp özeti (tepe yükte)'), 'sum'));
  out.push(h('div', {}, ...boldIn(h, net.pct != null ? t('Toplam kayıp P = {P} (talep gücünün %{pct}\'i)', { P: '\u0001', pct: fmt(net.pct, 2) }) : t('Toplam kayıp P = {P}', { P: '\u0001' }), `${fmt(net.totalW / 1000, 3)} kW`)));
  out.push(h('div', {}, t('Yıllık enerji kaybı E = '), h('b', {}, `${fmt(net.E, 0)} kWh`), t('  ·  maliyet {cost}', { cost: money(net.cost) })));
  out.push(h('div', { class: 'muted', style: 'font-size:11px' }, t('LF = {LF}, LLF = {LLF}{k}, T = {T} h · akımlar: {currents}', { LF: fmt(net.lf.LF, 3), LLF: fmt(net.lf.LLF, 3), k: net.lf.k != null ? ` (k = ${fmt(net.lf.k, 2)})` : t(' (yük profili)'), T: fmt(net.lf.T, 0), currents: net.currentSrc === 'loadflow' ? (net.currentLabelUi || net.currentLabel || t('yük akışı')) : t('devre Ib') })));
  out.push(h('div', {}, ...Object.entries(net.byKind).map(([k, v]) => h('span', { style: 'margin-right:12px' }, `${KIND[k] ? t(KIND[k]) : k}: ${fmt(v, 1)} W`))));
  if (net.trafo) {
    const tf = net.trafo;
    out.push(h('div', {}, t('Trafo {Sr} kVA: S = {S} kVA, β = %{beta}, P0 = {P0} kW, Pk·β² = {Pload} kW, η = %{eta}{betaOpt}; E0 = {E0} kWh, Eyük = {Ek} kWh', { Sr: fmt(tf.Sr, 0), S: fmt(tf.S, 1), beta: fmt(tf.beta * 100, 1), P0: fmt(tf.P0, 3), Pload: fmt(tf.Pload, 3), eta: fmt(tf.eta * 100, 2), betaOpt: tf.betaOpt != null ? `, βopt = √(P0/Pk) = ${pctUi(fmt(tf.betaOpt * 100, 0))}` : '', E0: fmt(tf.E0, 0), Ek: fmt(tf.Ek, 0) })));
    for (const x of tf.others) out.push(h('div', {}, t(OTHER, otherParams(x, fmt))));
  }
  for (const w of [net.lostL?.(t), ...net.warnings]) if (w) out.push(h('div', { style: WARN }, '⚠ ' + w));
  const csvBtn = h('button', { class: 'btn small', type: 'button', onclick: async () => { const name = (H.app?.fileName || 'proje').replace(/\.[^.]+$/, ''); await H.saveBlob(`${name}_kayiplar.csv`, lossCsv(net), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]); } }, t('Kayıp listesi CSV'));
  out.push(h('div', { class: 'row', style: 'margin-top:4px' }, csvBtn));
  // ---- devre tablosu ----
  if (net.circuits.length) {
    out.push(title(t('Devre kayıpları (büyükten küçüğe)')));
    out.push(h('div', { style: 'overflow:auto;max-height:36vh' }, h('table', { class: 'count-table', 'data-loss': 'circuits', style: 'font-size:11px' },
      h('thead', {}, h('tr', {}, ...[t('Pano / devre'), 'I A', 'θ °C', t('Kablo W'), t('Cihaz W'), 'P W', 'pv %', t('kWh/yıl')].map((x) => h('th', {}, x)))),
      h('tbody', {}, ...net.circuits.map((c) => h('tr', {},
        h('td', {}, `${c.panel} / ${c.virtual ? c.no.slice(1) + ' ' + t('besleme') : c.no + ' ' + c.desc}`), h('td', { style: 'text-align:right' }, fmt(c.I, 1)), h('td', { style: 'text-align:right' }, fmt(c.theta, 0)),
        h('td', { style: 'text-align:right' }, fmt(c.Pcable, 1)), h('td', { style: 'text-align:right' }, fmt(c.Pdev, 1)), h('td', { style: 'text-align:right' }, h('b', {}, fmt(c.P, 1))),
        h('td', { style: 'text-align:right' }, c.pct == null ? '—' : fmt(c.pct, 2)), h('td', { style: 'text-align:right' }, fmt(c.E, 0))))))));
    out.push(h('div', { class: 'muted', style: 'font-size:11px' }, t('pv %: devre kaybı / devrenin elektriksel gücü. Tali pano besleme satırları üst panoda gösterilir.')));
  }
  // ---- trafo seçimi ----
  const s = st.sel;
  out.push(title(t('Trafo seçimi'), 'trafo'));
  const g = h('div', { class: 'prop-grid' });
  const set = (o, k, v, rebuild = true) => { o[k] = v; persist(); if (rebuild) build(); else update(); };
  const numIn = (o, k, a = {}) => h('input', { type: 'number', step: 'any', max: boxMax(k), value: o[k] === '' || o[k] == null ? '' : String(o[k]), ...a, onchange: (e) => set(o, k, e.target.value === '' ? '' : +e.target.value) });
  const selIn = (o, k, opts) => h('select', { onchange: (e) => set(o, k, e.target.value) }, ...opts.map(([v, l]) => h('option', { value: String(v), selected: String(o[k]) === String(v) }, l)));
  g.append(h('label', {}, t('Yük')), selIn(s, 'load', [['auto', t('Panolardan (kök panolar, {Sload} kVA)', { Sload: fmt(net.Sload, 1) })], ['manual', t('Elle')]]));
  if (s.load === 'manual') g.append(h('label', {}, t('Yük gücü [kVA]')), numIn(s, 'loadKVA', { min: '0' }));
  g.append(h('label', {}, t('Eşzamanlılık kd')), numIn(s, 'diversity', { min: '0', max: '1', step: '0.05' }));
  g.append(h('label', {}, t('Yedek / büyüme payı [%]')), numIn(s, 'reserve', { min: '0' }));
  g.append(h('label', {}, t('En büyük yüklenme βmax [%]')), numIn(s, 'maxLoading', { min: '1' }));
  g.append(h('label', {}, t('Paralel trafo sayısı')), numIn(s, 'n', { min: '1', step: '1' }));
  g.append(h('div', { style: 'grid-column:1/-1' }, h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!s.redundant, onchange: (e) => set(s, 'redundant', e.target.checked) }), t('Yedekli (n−1): bir trafo devre dışıyken kalanlar yükü taşır'))));
  g.append(h('label', {}, t('Seçim ölçütü')), selIn(s, 'criterion', [['technical', t('Teknik (en küçük uygun Sr)')], ['toc', t('En düşük TOC (alternatifler arasından)')]]));
  out.push(g);
  const S = A.sel;
  if (!S) out.push(h('div', { class: 'muted' }, t('Yük gücü yok (pano yok ya da elle değer girilmedi).')));
  else if (!S.ok) out.push(...S.errors.map((e) => h('div', { class: 'bad' }, e)));
  else {
    out.push(h('div', {}, t('Sgerek = {load} × {kd} × (1 + {reserve}) = {Sreq} kVA; birim başına ≥ {SperUnit} kVA → ', { load: fmt(S.load, 1), kd: fmt(S.kd, 2), reserve: fmt(S.reserve, 2), Sreq: fmt(S.Sreq, 1), SperUnit: fmt(S.SperUnit, 1) }),
      h('b', { class: S.Sr ? 'ok' : 'bad' }, S.Sr ? `${S.n > 1 ? S.n + ' × ' : ''}${fmt(S.Sr, 0)} kVA${S.criterion === 'toc' ? ` (TOC: ${S.best.name})` : ''}` : t('uygun anma gücü yok')),
      S.beta != null ? t('  ·  normal işletmede β = %{beta}', { beta: fmt(S.beta * 100, 0) }) : ''));
    for (const w of S.warnings) out.push(h('div', { style: WARN }, '⚠ ' + w));
  }
  if (A.cur) {
    const c = A.cur;
    out.push(h('div', {}, t('Mevcut kaynak trafosu {Sr} kVA: ', { Sr: fmt(c.Sr, 0) }), c.pei != null ? `PEI = ${pctUi(fmt(c.pei * 100, 3))}` : t('PEI için P0 ve Pk gerekli'),
      c.tier ? h('span', { class: c.tier.ok === false ? 'bad' : c.tier.ok ? 'ok' : '' }, '  ·  ' + t('kademe: {v}', { v: tierText(c.tier, fmt) })) : ''));
  }
  // ---- TOC ----
  out.push(title(t('Alternatif trafolar — TOC = fiyat + A·P0 + B·Pk'), 'toc'));
  const tg = h('div', { class: 'prop-grid' });
  tg.append(h('label', {}, t('Değerlendirme süresi [yıl]')), numIn(st.toc, 'years', { min: '1' }));
  tg.append(h('label', {}, t('İskonto oranı [%]')), numIn(st.toc, 'rate', { min: '0' }));
  tg.append(h('label', {}, t('Enerji fiyatı [/kWh]')), numIn(st.toc, 'price', { placeholder: st.price === '' ? t('girilmedi') : t('rapor: {price}', { price: st.price }), min: '0' }));
  tg.append(h('label', { title: t('Boş: yük / Sr (trafo seçimindeki yükten)') }, t('Tepe yük oranı β (elle)')), numIn(st.toc, 'beta', { placeholder: t('yükten'), min: '0', step: '0.05' }));
  out.push(tg);
  const altRows = st.alternatives.map((a, i) => {
    const cell = (k, w = 64) => h('td', {}, h('input', { type: k === 'name' ? 'text' : 'number', step: 'any', value: a[k] ?? '', style: `width:${w}px`, onchange: (e) => set(a, k, k === 'name' ? e.target.value : e.target.value === '' ? '' : +e.target.value) }));
    return h('tr', {}, cell('name', 110), cell('Sr'), cell('P0'), cell('Pk'), cell('price', 80), h('td', {}, h('button', { class: 'btn small', type: 'button', onclick: () => { st.alternatives.splice(i, 1); persist(); build(); } }, '×')));
  });
  out.push(h('table', { class: 'count-table', 'data-loss': 'alts', style: 'font-size:11px' },
    h('thead', {}, h('tr', {}, ...[t('Ad'), 'Sr kVA', 'P0 kW', 'Pk kW', t('Fiyat'), ''].map((x) => h('th', {}, x)))), h('tbody', {}, ...altRows)));
  out.push(h('div', { class: 'row', style: 'gap:6px' },
    h('button', { class: 'btn small', type: 'button', onclick: () => { st.alternatives.push({ name: t('Seçenek {n}', { n: st.alternatives.length + 1 }), Sr: A.sel?.Sr || '', P0: '', Pk: '', price: '' }); persist(); build(); } }, t('+ Alternatif')),
    A.cur ? h('button', { class: 'btn small', type: 'button', onclick: () => { st.alternatives.push({ name: t('Mevcut kaynak trafosu'), Sr: A.cur.Sr, P0: A.cur.P0 ?? '', Pk: A.cur.Pk ?? '', price: '' }); persist(); build(); } }, t('+ Mevcut trafo')) : null));
  const C = A.cmp;
  if (C) {
    out.push(h('div', { class: 'muted', style: 'font-size:11px' }, `PVF = ${fmt(C.pvf, 3)}; A = ce·Tenerji·PVF, B = ce·T·LLF·β²·PVF`));
    out.push(h('div', { style: 'overflow:auto' }, h('table', { class: 'count-table', 'data-loss': 'toc', style: 'font-size:11px' },
      h('thead', {}, h('tr', {}, ...['#', t('Ad'), 'β %', 'A /kW', 'B /kW', 'A·P0', 'B·Pk', 'TOC', t('Fark'), 'η %', 'PEI %', tc('trafo verimlilik', 'Kademe')].map((x) => h('th', {}, x)))),
      h('tbody', {}, ...C.rows.map((r) => (r.ok ? h('tr', { style: r.rank === 1 ? 'font-weight:700' : r.overload ? 'opacity:max(.55, var(--dim-min))' : '' },
        h('td', {}, r.rank ?? (r.overload ? t('aşırı') : '')), h('td', {}, r.name), h('td', {}, fmt(r.beta * 100, 0)), h('td', {}, fmt(r.A, 0)), h('td', {}, fmt(r.B, 0)),
        h('td', {}, fmt(r.capP0, 0)), h('td', {}, fmt(r.capPk, 0)), h('td', {}, fmt(r.TOC, 0)), h('td', {}, r.delta == null ? '' : fmt(r.delta, 0)),
        h('td', {}, fmt(r.eta * 100, 2)), h('td', {}, r.pei == null ? '—' : fmt(r.pei * 100, 3)), h('td', {}, r.tier ? tierText(r.tier, fmt) : '—'))
        : h('tr', {}, h('td', {}, ''), h('td', {}, r.name), h('td', { colspan: '10', class: 'bad' }, r.error))))))));
    if (!(+capFrom(A) > 0)) out.push(h('div', { style: WARN }, t('⚠ Enerji fiyatı girilmedi: A = B = 0, TOC yalnız satın alma fiyatıdır')));
  }
  // ---- kademe tablosu ----
  out.push(title(t('Ekotasarım / verim kademe tablosu (kullanıcı verisi)'), 'tiers'));
  out.push(h('textarea', { rows: '4', style: 'width:100%;font-family:monospace;font-size:11px', placeholder: 'Sr_kVA;P0max_W;Pkmax_W;PEImin_pct;Kademe', onchange: (e) => { st.tiers = e.target.value; persist(); build(); } }, st.tiers || ''));
  out.push(h('div', { class: 'row', style: 'gap:6px' }, h('button', { class: 'btn small', type: 'button', onclick: () => { st.tiers = SAMPLE_TIER_CSV; persist(); build(); } }, t('Kurgusal örnek yükle')),
    h('span', { class: 'muted', style: 'font-size:11px' }, tn('{n} satır{errors} — {tiers}', A.tiers.rows.length, { errors: A.tiers.errors.length ? tn(' · {n} hata', A.tiers.errors.length) : '', tiers: SREFS.tiers }))));
  for (const e of A.tiers.errors.slice(0, 5)) out.push(h('div', { style: WARN }, '⚠ ' + e));
  // ---- jeneratör ----
  out.push(title(t('Jeneratör boyutlandırma (temel)'), 'gen'));
  const gs = st.gen;
  const gg = h('div', { class: 'prop-grid' });
  gg.append(h('label', {}, t('Eşzamanlılık kd')), numIn(gs, 'diversity', { min: '0', max: '1', step: '0.05' }));
  gg.append(h('label', {}, t('Sürekli yüklenme sınırı [%]')), numIn(gs, 'maxLoading', { min: '1' }));
  gg.append(h('label', { title: t('Geçici reaktans (p.u.) — üretici verisi; 0,25 kabul') }, "x′d [p.u.]"), numIn(gs, 'xd', { min: '0', step: '0.01' }));
  gg.append(h('label', { title: t('Proje şartnamesinden (ISO 8528-5 başarım sınıfı)') }, t('İzin verilen gerilim çökmesi [%]')), numIn(gs, 'dip', { min: '1' }));
  gg.append(h('label', { title: t('Kalkışta kısa süreli verilebilen kVA / anma kVA (üretici verisi)') }, t('Kalkış kVA kapasitesi [×Sr]')), numIn(gs, 'startCap', { min: '1', step: '0.1' }));
  out.push(gg);
  const gRows = gs.loads.map((l, i) => {
    const c = (k, w = 56, type = 'number') => h('td', {}, h('input', { type, step: 'any', max: boxMax(k), value: l[k] ?? '', style: `width:${w}px`, onchange: (e) => set(l, k, type === 'text' ? e.target.value : e.target.value === '' ? '' : +e.target.value) }));
    const kW = c('kW');
    if (genNoPower(l, A.noP).length) kW.append(h('span', { style: WARN }, ' ⚠ ' + t('eksik')));
    return h('tr', {}, c('name', 120, 'text'), kW, c('cos', 58),
      h('td', {}, h('input', { type: 'checkbox', checked: !!l.motor, onchange: (e) => set(l, 'motor', e.target.checked) })), c('eta', 58), c('kst', 48),
      h('td', {}, h('select', { style: 'min-width:110px', onchange: (e) => { delete l.startFactor; delete l.startX; set(l, 'start', e.target.value); } }, ...Object.entries(START_METHODS).map(([k, m]) => h('option', { value: k, selected: (l.start || 'DOL') === k }, m.label)))),
      h('td', {}, h('button', { class: 'btn small', type: 'button', onclick: () => { gs.loads.splice(i, 1); persist(); build(); } }, '×')));
  });
  out.push(h('div', { style: 'overflow:auto' }, h('table', { class: 'count-table', 'data-loss': 'gen', style: 'font-size:11px' },
    h('thead', {}, h('tr', {}, ...[t('Yük'), 'kW', 'cos φ', t('Motor'), 'η', 'Ist/In', t('Kalkış'), ''].map((x) => h('th', {}, x)))), h('tbody', {}, ...gRows))));
  out.push(h('div', { class: 'row', style: 'gap:6px' },
    h('button', { class: 'btn small', type: 'button', onclick: () => { gs.loads.push({ name: t('Yük'), kW: 10, cos: 0.9, motor: false }); persist(); build(); } }, t('+ Yük')),
    h('button', { class: 'btn small', type: 'button', title: t('Motor devreleri ayrı, diğer devreler pano başına ks ile toplam'), onclick: () => { gs.loads = genLoadsFromPanels(A.list, A.res); gs.from = genLoadsSign(gs.loads); persist(); build(); } }, t('Panolardan doldur'))));
  const G = A.gen;
  if (G && !G.ok) out.push(...G.errors.map((e) => h('div', { class: 'bad' }, e)));
  else if (G) {
    out.push(h('div', {}, t('Ssürekli = {Srun} kVA / {bmax} = {Scont} kVA', { Srun: fmt(G.Srun, 1), bmax: fmt(G.bmax, 2), Scont: fmt(G.Scont, 1) })));
    if (G.step) out.push(h('div', {}, t('En büyük kalkış basamağı: {name} — Skalkış = {Sstart} kVA ({method}); gerilim çökmesi ölçütü Sgen ≥ {Sdip} kVA; kalkış kVA ölçütü ≥ {Scap} kVA', { name: G.step.name, Sstart: fmt(G.step.Sstart, 1), method: START_METHODS[G.step.method]?.label, Sdip: fmt(G.Sdip, 1), Scap: fmt(G.Scap, 1) })));
    if (G.capStep !== G.step) out.push(h('div', {}, t(CAP_STEP, { name: G.capStep.name, Speak: fmt(G.Speak, 1), Scap: fmt(G.Scap, 1) })));
    out.push(h('div', {}, t('Belirleyici: {governing} → ', { governing: G.governing }), h('b', { class: !G.Sgen ? 'bad' : G.stale ? '' : 'ok' }, G.Sgen ? t('{Sgen} kVA jeneratör', { Sgen: fmt(G.Sgen, 0) }) : t('listede uygun anma yok')), G.Sgen && G.step ? t('  ·  seçilen güçte çökme ≈ %{dip}', { dip: fmt(G.dipAt * 100, 1) }) : ''));
    for (const w of G.warnings) out.push(h('div', { style: WARN }, '⚠ ' + w));
  }
  return out;
}
const capFrom = (A) => (A.capIn?.price === '' || A.capIn?.price == null ? 0 : +A.capIn.price);
function tierText(tr, fmt, out = false) {
  if (!tr) return '—';
  if (tr.outside) return tr.text;
  const parts = [];
  if (tr.okP0 != null) parts.push(`P0 ≤ ${fmt(tr.lim.P0max, 0)} W ${tr.okP0 ? '✓' : '✗'}`);
  if (tr.okPk != null) parts.push(`Pk ≤ ${fmt(tr.lim.Pkmax, 0)} W ${tr.okPk ? '✓' : '✗'}`);
  if (tr.okPei != null) parts.push(`PEI ≥ ${out ? pctOut(fmt(tr.lim.PEImin, 3)) : pctUi(fmt(tr.lim.PEImin, 3))} ${tr.okPei ? '✓' : '✗'}`);
  const interp = tr.interp ? (out ? tOut(' (ara değer)') : t(' (ara değer)')) : '';
  const list = parts.join(', ') || (out ? tOut('sınır yok') : t('sınır yok'));
  return `${tr.lim.label || ''}${interp}: ${list}`;
}

const NOTE = N_('Kayıplar tepe yükte hesaplanır ve yıllık enerjiye kayıp yük faktörüyle (LLF) çevrilir. Kablo: Σ I²·R(θ)·L, {resistance}; işletme sıcaklığı θ = θa + (θmax − θa)(I/Iz′)² ({insulation}). Cihaz: Σ Ppol·(I/In)² — ≤ 125 A {mcbLoss} üst sınırları, üstünde tipik değerler (kabul). Trafo: P0 + Pk·(S/Sr)² ({trafo}). {llf}. Yük akımları devre Ib değerleridir; YUKAKISI ayarlarında "KAYIPRAPOR akımlarını yük akışından al" seçiliyse yük akışı akımları kullanılır. Harmonik ek kayıpları ve deri etkisi (kablolarda) ihmal edilmiştir. PEI ve TOC: {pei}. Kademe tabloları kullanıcı verisidir; örnek tablo kurgusaldır.');
/** NOTE yer tutucuları (standart başvuruları) */
/** Ağ modelindeki öbür trafo satırı (x: networkLosses trafo.others kaydı) */
const OTHER = N_('{name} {Sr} kVA: S = {S} kVA, β = %{beta}, P0 = {P0} kW, Pk·β² = {Pload} kW; E = {E} kWh/yıl');
const otherParams = (x, f) => ({ name: x.name, Sr: f(x.Sr, 0), S: f(x.S, 1), beta: f(x.beta * 100, 1), P0: f(x.P0, 3), Pload: f(x.Pload, 3), E: f(x.E, 0) });
const noteParams = () => ({ resistance: REFS.resistance, insulation: REFS.insulation, mcbLoss: REFS.mcbLoss, trafo: REFS.trafo, llf: REFS.llf, pei: SREFS.pei });

// ---------------- Hesap sekmesi, komutlar, menü ----------------
registerCalc({ key: 'losses', label: t('Kayıplar, trafo/jeneratör seçimi, TOC'), render: () => view() });

function openDialog(focus = null) {
  const H = getHost(), { h } = H;
  return H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, t('Kayıp ve enerji verimliliği raporu')),
      h('div', { style: 'max-height:70vh;overflow:auto;padding-right:6px' }, view(focus)),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
  });
}
registerCommand(['KAYIPRAPOR', 'KAYIPLAR', 'KAYIP', 'LOSSREPORT', 'ENERJIKAYIP'], 'lossreport');
registerAction('lossreport', () => openDialog());
registerCommand(['TRAFOSEC', 'XFMRSIZE'], 'trafosize');
registerAction('trafosize', () => openDialog('trafo'));
registerCommand(['JENSEC', 'JENERATORSEC', 'GENSIZE'], 'gensize');
registerAction('gensize', () => openDialog('gen'));
registerCommand(['TRAFOTOC', 'TOCKARSILASTIR', 'XFMRTOC'], 'trafotoc');
registerAction('trafotoc', () => openDialog('toc'));
registerMenuItem({ label: t('Kayıp raporu, trafo/jeneratör seçimi, TOC…'), kbd: 'KAYIPRAPOR', run: () => getHost().editor.run('KAYIPRAPOR') });

// ---------------- Elektrik hesap raporu ----------------
const OK = '0.05 0.5 0.2', BAD = '0.78 0.1 0.1', WARNC = '0.55 0.4 0.05';
/** Rapor bölümü (test edilebilir: ctx.list / ctx.res / ctx.src verilir) */
export function reportSection(D, ctx = {}) {
  const raw = getHost()?.project?.()?.ext?.[KEY];
  if (!raw?.report) return;
  const bare = !!ctx.meta?.noPrices; // PROJEPAKET, keşif bölümü seçilmedi: fiyat ve teklif karşılaştırması yazılmaz
  const f = ctx.f || ((v, d = 2) => (v == null || v === '' || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d })));
  const calc = (st) => computeAll({ list: ctx.list, res: ctx.res, source: ctx.src !== undefined ? ctx.src : undefined, st });
  const A = calc(bare ? lossesWithoutPrices(raw) : raw);
  if (bare && raw.sel?.criterion === 'toc' && raw.alternatives?.length) { const s = calc(raw).sel; if (s?.criterion === 'toc') A.sel = { ...s, criterion: '' }; } // tam rapordaki güç, teklif adı olmadan
  const { net, st } = A;
  const cur = net.currency || 'TL';
  D.heading(tOut('Kayıplar ve enerji verimliliği'), 2);
  D.kv([
    [tOut('Toplam kayıp (tepe)'), `${f(net.totalW / 1000, 3)} kW${net.pct != null ? tOut(' — talep gücünün %{pct}\'i', { pct: f(net.pct, 2) }) : ''}`],
    [tOut('Yıllık enerji kaybı'), `${f(net.E, 0)} kWh${net.cost != null ? tOut(' — {cost} {cur}/yıl ({price} {cur}/kWh)', { cost: f(net.cost, 0), cur, price: f(net.price, 4) }) : bare ? '' : tOut(' (enerji fiyatı girilmedi)')}`],
    [tOut('Yük faktörleri'), `LF = ${f(net.lf.LF, 3)}, LLF = ${f(net.lf.LLF, 3)}${net.lf.k != null ? ` (LLF = k·LF + (1−k)·LF², k = ${f(net.lf.k, 2)})` : tOut(' (yük profilinden)')}, T = ${f(net.lf.T, 0)} h`],
    [tOut('Akım kaynağı'), net.currentSrc === 'loadflow' ? (net.currentLabel || tOut('yük akışı')) : tOut('devre Ib, RDF = {rdf}', { rdf: f(net.rdf, 2) })],
    [tOut('İletken sıcaklığı'), net.thetaMode === 'auto' ? 'θ = θa + (θmax − θa)(I/Iz′)²' : tOut('sabit {theta} °C', { theta: f(st.theta, 0) })],
  ], 8.5, 40);
  const kinds = Object.entries(net.byKind).map(([k, v]) => [KIND[k] ? tOut(KIND[k]) : k, f(v, 1)]);
  if (kinds.length) D.table([{ t: tOut('Kayıp grubu'), w: 60 }, { t: 'P W', w: 40, align: 'right' }], kinds, { pt: 7.6 });
  const top = net.circuits.slice(0, Math.max(1, Math.round(+st.topN || 15)));
  if (top.length) {
    D.table([{ t: tOut('Pano / devre'), w: 40 }, { t: 'I A', w: 10, align: 'right' }, { t: 'θ °C', w: 9, align: 'right' }, { t: 'P W', w: 13, align: 'right' }, { t: 'pv %', w: 10, align: 'right' }, { t: tOut('kWh/yıl'), w: 18, align: 'right' }],
      top.map((c) => [`${c.panel} / ${c.virtual ? c.no.slice(1) + ' ' + tOut('besleme') : (c.no + ' ' + c.desc).trim()}`, f(c.I, 1), f(c.theta, 0), f(c.P, 1), c.pct == null ? '' : f(c.pct, 2), f(c.E, 0)]), { pt: 7.2 });
  }
  if (net.trafo) {
    const tf = net.trafo;
    D.para(tOut('Trafo {Sr} kVA: S = {S} kVA (β = %{beta}); P = P0 + Pk·β² = {P0} + {Pk}·{b}² = {P} kW; η = %{eta}{opt}{pei}.', { Sr: f(tf.Sr, 0), S: f(tf.S, 1), beta: f(tf.beta * 100, 1), P0: f(tf.P0, 3), Pk: f(tf.Pk, 3), b: f(tf.beta, 3), P: f(tf.P, 3), eta: f(tf.eta * 100, 2), opt: tf.betaOpt != null ? tOut('; en yüksek verim β = √(P0/Pk) = %{opt}', { opt: f(tf.betaOpt * 100, 0) }) : '', pei: A.cur?.pei != null ? `; PEI = %${f(A.cur.pei * 100, 3)}` : '' }), 8.5);
    for (const x of tf.others) D.para(tOut(OTHER, otherParams(x, f)), 8.5);
    if (A.cur?.tier && A.cur.tier.ok === false) ctx.issues?.push(tOut('Trafo {Sr} kVA kullanıcı kademe tablosunu sağlamıyor ({tier})', { Sr: f(tf.Sr, 0), tier: tierText(A.cur.tier, f, true) }));
    if (tf.beta > 1) ctx.issues?.push(tOut('Trafo aşırı yüklü: β = %{beta}', { beta: f(tf.beta * 100, 0) }));
  }
  if (A.sel?.ok && A.sel.Sr) D.para(tOut('Trafo seçimi: Sgerek = {load} kVA × kd {kd} × (1 + {reserve}) = {Sreq} kVA, βmax = %{bmax}{redundant} → {count}{Sr} kVA{criterion}.', { load: f(A.sel.load, 1), kd: f(A.sel.kd, 2), reserve: f(A.sel.reserve, 2), Sreq: f(A.sel.Sreq, 1), bmax: f(A.sel.bmax * 100, 0), redundant: A.sel.redundant ? tOut(', n−1 yedekli') : '', count: A.sel.n > 1 ? A.sel.n + ' × ' : '', Sr: f(A.sel.Sr, 0), criterion: A.sel.criterion === 'toc' ? tOut(' (en düşük TOC: {name})', { name: A.sel.best.name }) : '' }), 8.5, { bold: true });
  for (const w of A.sel?.warnings || []) D.para(tOut('Uyarı: {text}', { text: toOut(w) }), 7.8, { color: WARNC, gap: 0.3 });
  if (A.sel && !A.sel.Sr) sectionFailed(ctx, `${tOut('Trafo seçimi')}: ${[...A.sel.errors, ...A.sel.warnings].map((w) => toOut(w)).join('; ')}`);
  if (A.cmp?.rows?.length) {
    D.table([{ t: '#', w: 5 }, { t: tOut('Alternatif'), w: 27 }, { t: 'Sr kVA', w: 10, align: 'right' }, { t: 'P0/Pk kW', w: 14, align: 'right' }, { t: tOut('Fiyat'), w: 13, align: 'right' }, { t: 'TOC', w: 15, align: 'right' }, { t: 'PEI %', w: 16, align: 'right' }],
      A.cmp.rows.map((r) => (r.ok ? [String(r.rank ?? (r.overload ? '!' : '')), r.name, f(r.Sr, 0), `${f(r.P0, 2)} / ${f(r.Pk, 2)}`, f(r.price, 0), f(r.TOC, 0), r.pei == null ? '' : f(r.pei * 100, 3)] : ['', r.name, '', '', '', r.error.split('; ').map((x) => toOut(x)).join('; '), ''])), { pt: 7.2 });
    if (!(+capFrom(A) > 0)) D.para(tOut('⚠ Enerji fiyatı girilmedi: A = B = 0, TOC yalnız satın alma fiyatıdır'), 7.8, { color: WARNC, gap: 0.3 });
    D.para(tnOut('TOC = fiyat + A·P0 + B·Pk; PVF = {pvf} ({years} yıl, %{rate}); A = ce·Tenerji·PVF, B = ce·T·LLF·β²·PVF.', +st.toc.years, { pvf: f(A.cmp.pvf, 3), years: f(st.toc.years, 0), rate: f(st.toc.rate, 1) }), 7.6, { color: '0.3 0.3 0.35' });
  }
  if (A.gen?.ok) D.para(tOut('Jeneratör: sürekli {Scont} kVA{step} → {size} (belirleyici: {governing}).', { Scont: f(A.gen.Scont, 1), step: A.gen.step ? tOut(', en büyük kalkış basamağı {Sstart} kVA (çökme ölçütü ≥ {Sdip} kVA)', { Sstart: f(A.gen.step.Sstart, 1), Sdip: f(A.gen.Sdip, 1) }) : '', size: A.gen.Sgen ? f(A.gen.Sgen, 0) + ' kVA' : tOut('uygun anma yok'), governing: A.gen.governing }), 8.5, { bold: true, color: !A.gen.Sgen ? BAD : A.gen.stale ? WARNC : OK });
  if (A.gen?.ok) sectionVerdict(ctx, tOut('Jeneratör'), { bad: [!A.gen.Sgen && tOut('uygun anma yok')], stale: [A.gen.Sgen && A.gen.stale && tOut('yük listesi panolardan alındıktan sonra değişti')] });
  if (A.gen && !A.gen.ok) sectionFailed(ctx, `${tOut('Jeneratör')}: ${A.gen.errors.map((w) => toOut(w)).join('; ')}`);
  if (A.gen?.ok && A.gen.capStep !== A.gen.step) D.para(tOut(CAP_STEP, { name: A.gen.capStep.name, Speak: f(A.gen.Speak, 1), Scap: f(A.gen.Scap, 1) }), 8.5);
  for (const w of A.gen?.ok ? A.gen.warnings : []) D.para(tOut('Uyarı: {text}', { text: toOut(w) }), 7.8, { color: WARNC, gap: 0.3 });
  if (net.lostL(tOut)) D.para(tOut('Uyarı: {text}', { text: net.lostL(tOut) }), 7.8, { color: WARNC, gap: 0.3 });
  for (const w of net.warnings) D.para(tOut('Uyarı: {text}', { text: toOut(w) }), 7.8, { color: WARNC, gap: 0.3 });
  D.para(tOut(NOTE, noteParams()), 7.4, { color: '0.3 0.3 0.35' });
}
registerReportSection(reportSection);

// iç kullanım (testler)
export const _internal = { busbarsFromThermal, DEFAULTS, HOURS_YEAR, capitalization, transformerEfficiency };
