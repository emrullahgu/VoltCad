// Hesap sekmesi (sağ panel): gerilim düşümü, kompanzasyon, trafo kısa devre, topraklama direnci, Iz, ısıl dayanım.
// main.js'ten ayrıldı; uygulama nesnelerine ext-api host'u üzerinden erişir (h, $, fmt, toast, editor, app, modelDoc).
import { boxMax } from './numinput.js';
import { isTiltedOcs, planeCopy } from '../ocs.js';
import { registry as EXT, getHost } from '../ext-api.js';
import { voltageDrop, minSection, SECTIONS, unitToMeter, rodResistance, rodResistanceDwight, parallelRods, meshResistance, thermalCheck, K_THERMAL } from '../calc.js';
import { requiredQc, tanOf, stepPlan, resonance, detuned, compInputError, reactiveCheck, cosForRatio, REACTIVE_LIMITS, HUGE } from '../compensation.js';
import { networkZ, CQ_MV, transformerZ, transformerIssue, cableZ, shortCircuit, add as zAdd } from '../sc60909.js';
import { izCorrected, izMissText, minSectionForIn, IZ_SECTIONS, GROUP_MODES, isBuried, METHODS } from '../ampacity.js';
import { adiabaticOk } from '../tcc/overlays.js';
import { piecesOf } from '../modify.js';
import { UNIT_NAMES } from '../units.js';
import { ensureUid } from '../uid.js';
import { given, posOf, cosGiven, lvVolt, uncheckedText } from '../verdict.js';
import { alanDenetimi, kararMetni } from '../karar.js';
import { isolateLtr } from './bidi.js';
import { noteHeight } from '../schemsize.js';
import { t, tn, tOut, fmtNum, fmtNumOut, numLocale, tc } from '../i18n.js';
import { pctUi } from '../i18nout.js';

// host kısayolları (çağrı anında çözülür)
const H = () => getHost();
const h = (...a) => H().h(...a);
const $ = (q) => H().$(q);
const fmt = (...a) => H().fmt(...a);
const toast = (...a) => H().toast(...a);
const show = (el, ...kids) => { el.replaceChildren(...kids); isolateLtr(el); };
const selBox = () => H().app.selBox();
const proxy = (get) => new Proxy({}, { get: (_t, k) => { const o = get(); const v = o[k]; return typeof v === 'function' ? v.bind(o) : v; }, set: (_t, k, v) => { get()[k] = v; return true; } }); // yazma da asıl nesneye gider
const editor = proxy(() => H().editor);
const app = proxy(() => H().app);
const doc = proxy(() => H().modelDoc);

// Üç sonuçlu yargı: eksik / geçersiz girdide yeşil ya da kırmızı değil, kehribar "kontrol edilemedi" (eksik girdinin adıyla)
const unkEl = (missing) => h('span', { style: 'color:var(--unchecked)', 'data-verdict': 'unchecked' }, uncheckedText(missing));
/** Yazılmış ama kullanılmayan alanların iletileri (alanDenetimi), her biri ayrı satır */
const badEls = (alanlar) => alanDenetimi(alanlar).map((m) => h('div', { style: 'color:var(--unchecked)', 'data-verdict': 'unchecked' }, `${kararMetni(null)}: ${m}`));
/** Adet alanı: 1 ya da daha büyük tam sayı (1,5 yuvarlanıp 2 kablo sayılmaz) */
const adet = (v, ust = Infinity) => Number.isInteger(+v) && +v >= 1 && +v <= ust;
const missOf = (list) => list.filter(([, ok]) => !ok).map(([n]) => n);
/** 0 < v ≤ max: max olabilirlik sınırıdır (program ölçütü, standart değeri değildir); üstü birim / yazım hatası sayılır */
const inMax = (v, max) => posOf(v) != null && +v <= max;

// ---------- Gerilim düşümü ----------
// L kutusu ölçülen / yazılan boydur (paysız); güzergâh payı yalnız hesapta, bir kez eklenir. Kullanılan boy sonuçta ve çizime yazılan notta yazılıdır.
const payUyar = (st) => alanDenetimi([[st.extra, t('Güzergâh payı [%]'), 0, 1000]]);
const hesapBoyu = (st) => +st.L * (1 + (+st.extra || 0) / 100);
const calcState = { phase: 3, U: 400, P: 10, I: '', cosphi: 0.9, L: 50, S: 4, mat: 'Cu', x: 0.08, parallel: 1, limit: 3, extra: 0, cable: 'NYY', cores: '' };
export function selectionLengthM(ids = editor.sel) {
  let L = 0, n = 0, skipped = 0;
  for (const id of ids) {
    const e = doc.items.get(id)?.e;
    const P = e && piecesOf(isTiltedOcs(e) ? planeCopy(e) : e); // eğik düzlemde gerçek uzunluk
    if (!P) { skipped++; continue; }
    n++;
    for (const pc of P.pieces) L += pc.k === 'L' ? Math.hypot(pc.b[0] - pc.a[0], pc.b[1] - pc.a[1]) : Math.abs(pc.sw) * pc.r;
  }
  return n ? { m: L * unitToMeter(doc.units), n, skipped } : null;
}
/** Ölçülecek nesne yok: hiç seçim yokken "önce seçin", seçim uygun değilken nedeni */
const noRoute = (ids) => toast([...ids].length ? t('Seçimde boyu ölçülebilen nesne yok; kablo güzergâhı olarak çizgi, polyline, yay ya da daire seçin') : t('Önce kablo güzergâhını (çizgi/polyline) seçin'), true);
/**
 * Devre güzergâhının boyu. Seçimde ölçülemeyen nesne varsa ve devrede kayıtlı boy varsa onay istenir (ask(ileti) → boolean).
 * @returns {Promise<{m, n, skipped}|null>} null: ölçülecek nesne yok ya da vazgeçildi (eski boy kalır)
 */
export async function routeLength(ids, old, ask) {
  const r = selectionLengthM(ids);
  if (!r) { noRoute(ids); return null; }
  if (r.skipped && +old > 0 && !(await ask(tn('Seçimdeki {n} nesne ölçülemedi; bulunan boy {m} m, kayıtlı boy {L} m. Yine de değiştirilsin mi?', r.skipped, { m: fmt(r.m, 1), L: fmt(old, 1) })))) return null;
  return r;
}
let calcKind = 'vd';
/** Hesap sekmesinde türü seçer (Ü5.4: GERILIMDUSUMU) */
export function showCalcKind(k) { calcKind = k; if (typeof document !== 'undefined') renderCalc(); }
export function renderCalc() {
  const box = $('#tab-calc');
  const kindSel = h('select', { onchange: (e) => { calcKind = e.target.value; renderCalc(); } },
    h('option', { value: 'vd', selected: calcKind === 'vd' }, t('Gerilim düşümü')), h('option', { value: 'comp', selected: calcKind === 'comp' }, t('Kompanzasyon (kvar)')), h('option', { value: 'sc', selected: calcKind === 'sc' }, t('Trafo kısa devre akımı')),
    h('option', { value: 'earth', selected: calcKind === 'earth' }, t('Topraklama direnci')), h('option', { value: 'therm', selected: calcKind === 'therm' }, t('Kısa devre ısıl dayanımı (S ≥ I√t/k)')), h('option', { value: 'iz', selected: calcKind === 'iz' }, t('Akım taşıma kapasitesi (Iz)')));
  for (const c of EXT.calcs) kindSel.append(h('option', { value: 'ext:' + c.key, selected: calcKind === 'ext:' + c.key }, c.label));
  { const xc = EXT.calcs.find((c) => 'ext:' + c.key === calcKind); if (xc) { box.replaceChildren(kindSel, xc.render()); return; } }
  if (calcKind === 'iz') { box.replaceChildren(kindSel, renderIz()); return; }
  if (calcKind === 'earth') { box.replaceChildren(kindSel, renderEarth()); return; }
  if (calcKind === 'therm') { box.replaceChildren(kindSel, renderThermal()); return; }
  if (calcKind === 'comp') { box.replaceChildren(kindSel, renderComp()); return; }
  if (calcKind === 'sc') { box.replaceChildren(kindSel, renderSc()); return; }
  const st = calcState;
  const res = h('div', { class: 'result' });
  const inp = (k, attrs = {}) => { const el = h('input', { type: 'number', step: 'any', max: boxMax(k), value: String(st[k]), ...attrs, oninput: (e) => { st[k] = e.target.value === '' ? '' : +e.target.value; update(); } }); return el; };
  const sel = (k, opts) => { const el = h('select', { onchange: (e) => { st[k] = isNaN(+e.target.value) ? e.target.value : +e.target.value; if (k === 'phase') { st.U = st.phase === 3 ? 400 : 230; uIn.value = String(st.U); } update(); } }); for (const [v, l] of opts) el.append(h('option', { value: String(v), selected: String(st[k]) === String(v) }, l)); return el; };
  const uIn = inp('U');
  const lIn = inp('L');
  const fromSel = h('button', { class: 'btn small', title: t('Seçili çizgi/polyline/yay uzunluklarının toplamı (çizim birimi → metre)'), onclick: () => {
    const bad = payUyar(st); // eksi pay boyu (ve %e değerini) küçültürdü
    if (bad.length) { toast(bad[0], true); return; }
    const r = selectionLengthM();
    if (!r) { noRoute(editor.sel); return; }
    st.L = +r.m.toFixed(2); lIn.value = String(st.L); update();
    toast(t('{n} nesne, {m} m{extra} (birim: {unit})', { n: r.n, m: fmt(r.m, 2), extra: st.extra ? ' ' + t('+ %{pct} pay', { pct: st.extra }) : '', unit: UNIT_NAMES[doc.units] || '?' }) + (r.skipped ? ' — ' + tn('{n} nesne ölçülemedi', r.skipped) : ''), !!r.skipped);
  } }, t('Seçimden al'));
  const grid = h('div', { class: 'prop-grid' });
  const add = (l, el) => grid.append(h('label', {}, l), el);
  add(t('Sistem'), sel('phase', [[3, t('3 faz (400 V)')], [1, t('1 faz (230 V)')]]));
  add(t('Gerilim U [V]'), uIn);
  add(t('Güç P [kW]'), inp('P'));
  add(t('veya Akım I [A]'), inp('I', { placeholder: t('P yerine') }));
  add('cos φ', inp('cosphi', { min: '0.1', max: '1', step: '0.01' }));
  add(t('Uzunluk L [m]'), h('div', { class: 'row' }, lIn, fromSel));
  add(t('Güzergâh payı [%]'), inp('extra'));
  add(t('İletken'), sel('mat', [['Cu', t('Bakır (k=56)')], ['Al', t('Alüminyum (k=35)')]]));
  add(t('Kesit S [mm²]'), sel('S', SECTIONS.map((s) => [s, fmtNum(s)])));
  add(t('Paralel kablo'), inp('parallel', { min: '1', step: '1' }));
  add(t("Reaktans x' [Ω/km]"), inp('x'));
  add(t('Sınır [%]'), inp('limit'));
  add(t('Kablo tipi'), h('input', { value: st.cable, oninput: (e) => { st.cable = e.target.value; update(); } }));
  const insertBtn = h('button', { class: 'btn small', onclick: () => insertCalcNote() }, t('Sonucu çizime yaz'));
  function update() {
    const byI = given(st.I) && +st.I !== 0;
    const miss = missOf([['U', lvVolt(st.U)], [t('P ya da I'), byI ? posOf(st.I) : posOf(st.P)], ['cos φ', cosGiven(st.cosphi)], ['L', posOf(st.L)], [t('Güzergâh payı [%]'), !payUyar(st).length], [t('Paralel kablo'), adet(st.parallel, 100)], [t('Sınır'), inMax(st.limit, 100)], ["x'", given(st.x) && +st.x >= 0]]);
    insertBtn.disabled = miss.length > 0;
    if (miss.length) { calcState.last = null; show(res, h('div', {}, unkEl(miss))); return; }
    const L = hesapBoyu(st), o = { ...st, L, I: byI ? st.I : 0, P: byI ? 0 : st.P };
    const r = voltageDrop(o);
    const ok = r.pct <= st.limit;
    const minS = minSection(o, st.limit);
    show(res,
      h('div', {}, `L  = ${+st.extra > 0 ? t('{L} m (güzergâh payı %{pct} dahil)', { L: fmt(L, 2), pct: fmt(st.extra, 2) }) : `${fmt(L, 2)} m`}`),
      h('div', {}, `I  = ${fmt(r.I, 2)} A   (P = ${fmt(r.P, 2)} kW)`),
      h('div', {}, `R  = ${fmt(r.R, 4)} Ω   X = ${fmt(r.X, 4)} Ω`),
      h('div', {}, `ΔU = ${fmt(r.dU, 2)} V`),
      h('div', {}, '%e = ', h('span', { class: ok ? 'ok' : 'bad' }, `${fmt(r.pct, 2)}  ${ok ? '≤' : '>'} ${pctUi(fmt(st.limit, 2))}  ${ok ? t('UYGUN') : t('UYGUN DEĞİL')}`)),
      h('div', {}, t('Sınırı sağlayan en küçük kesit: {section}', { section: minS ? fmtNum(minS) + ' mm²' : t('> {max} mm² (paralel kablo gerekir)', { max: SECTIONS.at(-1) }) })));
    calcState.last = { r, ok, minS, L };
  }
  update();
  box.replaceChildren(kindSel, grid, res, h('div', { class: 'row', style: 'margin-top:8px' }, insertBtn),
    h('p', { class: 'note' }, t("3F: ΔU = √3·I·L·(R'·cosφ + X'·sinφ), 1F: ΔU = 2·I·L·(R'·cosφ + X'·sinφ), R' = 1/(k·S). x'=0 için klasik %e = 100·P·L/(k·S·U²) (1F: 200·…). Elektrik İç Tesisleri Yönetmeliği: sayaçtan sonra aydınlatma ve priz %1,5, motor ve diğer güç %3; kendi trafosunun AG çıkışından aydınlatma/priz %6,5, motor/diğer %8 (proje şartnamesiyle doğrulayın). Pano cetvelinde sınırlar devre türüne göre otomatik uygulanır. Akım taşıma kapasitesi ve kısa devre kontrolü bu modülde yapılmaz.")));
}
const compState = { P: 100, c1: 0.75, c2: 0.98, n: 5, pat: '1:2:2', round: 2.5, Sk: '', Sr: '', uk: '', p: '0', Un: 400, Ur: '', ind: REACTIVE_LIMITS.ind, cap: REACTIVE_LIMITS.cap, Wa: '', Wri: '', Wrc: '' };
/** Ü8A reaktif ceza: kompanzasyon hesabını verilen girdilerle açar (Hesap sekmesi). o: compState alanları (P, c1, c2, n, pat, round, ind, cap, Wa, Wri, Wrc) */
export function openCompensation(o = {}) {
  for (const k of Object.keys(compState)) if (o[k] !== undefined && o[k] !== null) compState[k] = o[k];
  calcKind = 'comp';
  const tab = typeof document !== 'undefined' ? document.querySelector('.tab[data-tab="calc"]') : null;
  tab?.click();
  renderCalc();
}
function renderComp() {
  const st = compState, res = h('div', { class: 'result' });
  const inp = (k, a = {}) => h('input', { type: 'number', step: 'any', max: boxMax(k), value: String(st[k] ?? ''), ...a, oninput: (e) => { st[k] = e.target.value === '' ? '' : +e.target.value; upd(); } });
  const sel = (k, opts) => h('select', { onchange: (e) => { st[k] = e.target.value; upd(); } }, ...opts.map(([v, l]) => h('option', { value: v, selected: String(st[k]) === v }, l)));
  const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
  const add = (l, el) => g.append(h('label', {}, l), el);
  add(t('Aktif güç P [kW]'), inp('P')); add(t('Mevcut cos φ₁'), inp('c1', { step: '0.01' })); add(t('Hedef cos φ₂'), inp('c2', { step: '0.01' }));
  add(t('Kademe sayısı'), inp('n', { step: '1', min: '1' })); add(t('Kademe deseni'), sel('pat', [['1:1', '1:1:1:…'], ['1:2:2', '1:2:2:…'], ['1:2:4', '1:2:4:4:…']]));
  add(t('Birim adım yuvarlama [kvar]'), inp('round', { step: '0.5' }));
  add(t('Bara kısa devre gücü Sk [MVA] (boş: trafodan)'), inp('Sk')); add(t('Trafo Sr [kVA] / uk [%]'), h('div', { class: 'row' }, inp('Sr'), inp('uk')));
  add(t('Reaktör oranı p'), sel('p', [['0', t('Yok (düz kondansatör)')], ['5.67', pctUi(fmtNum(5.67))], ['7', pctUi(7)], ['14', pctUi(14)]]));
  add(t('Şebeke Un / kond. anma Ur [V]'), h('div', { class: 'row' }, inp('Un'), inp('Ur')));
  add(t('Reaktif sınır endüktif / kapasitif [%] (EPDK — doğrulayın)'), h('div', { class: 'row' }, inp('ind', { step: '0.5' }), inp('cap', { step: '0.5' })));
  add(t('Ölçülen enerji: aktif kWh / endüktif kvarh / kapasitif kvarh'), h('div', { class: 'row' }, inp('Wa', { placeholder: 'Wa' }), inp('Wri', { placeholder: 'Wri' }), inp('Wrc', { placeholder: 'Wrc' })));
  const limOk = (v) => inMax(v, 100); // boşaltılan sınır sessizce %20 / %15 sayılmaz
  function upd() {
    const bad = compInputError(st);
    if (bad) { show(res, h('div', { class: 'bad' }, bad)); return; }
    const Qc = requiredQc(+st.P, +st.c1, +st.c2);
    const Q1 = +st.P * tanOf(+st.c1);
    const plan = Qc > 0 ? stepPlan(Qc, st.pat, +st.n || 1, +st.round || 0) : null;
    const Sk = +st.Sk > 0 ? +st.Sk : +st.Sr > 0 && +st.uk > 0 ? (+st.Sr / 1000) * 100 / +st.uk : null;
    const p = +st.p || 0;
    const det = p > 0 ? detuned({ p, Un: +st.Un, Qr: 1, Ur: +st.Ur || 0 }) : null;
    const out = [
      Qc < 0 ? h('div', {}, t('Mevcut cos φ₁ hedefin üstünde: kompanzasyon gerekmez')) : '',
      h('div', {}, `Q₁ = P·tanφ₁ = ${fmt(Q1, 2)} kvar   Qc = P·(tanφ₁ − tanφ₂) = `, h('b', {}, `${fmt(Math.max(0, Qc), 2)} kvar`)),
      (() => { const ri = tanOf(+st.c2) * 100, lim = +st.ind; return h('div', {}, t('Hedefte endüktif reaktif / aktif oranı = tanφ₂ = '), !limOk(st.ind) ? unkEl([t('Reaktif sınır')]) : h('span', { class: ri <= lim + 1e-9 ? 'ok' : 'bad' }, `${pctUi(fmt(ri, 1))} ${ri <= lim + 1e-9 ? '≤' : '>'} ${pctUi(fmt(lim, 1))}`), !limOk(st.ind) ? '' : '  ' + t('(sınırı sağlayan en düşük cos φ₂ = {cos}; kompanzasyon kademesi ve yük değişimi için pay bırakın)', { cos: fmt(cosForRatio(lim), 3) })); })(),
    ];
    const rc = reactiveCheck({ Wa: st.Wa, Wri: st.Wri, Wrc: st.Wrc, ind: limOk(st.ind) ? +st.ind : null, cap: limOk(st.cap) ? +st.cap : null });
    if (rc) out.push(h('div', {}, t('Ölçülen oranlar: endüktif '), rc.okInd == null ? unkEl([rc.ri == null ? 'Wri' : t('Reaktif sınır')]) : h('span', { class: rc.okInd ? 'ok' : 'bad' }, `${pctUi(fmt(rc.ri, 1))} ${rc.okInd ? '≤' : '>'} ${pctUi(fmt(rc.ind, 1))}`), '   ' + t('kapasitif') + ' ', rc.okCap == null ? unkEl([rc.rc == null ? 'Wrc' : t('Reaktif sınır')]) : h('span', { class: rc.okCap ? 'ok' : 'bad' }, `${pctUi(fmt(rc.rc, 1))} ${rc.okCap ? '≤' : '>'} ${pctUi(fmt(rc.cap, 1))}`),
      rc.okCap === false ? '  — ' + t('aşırı kompanzasyon: düşük yükte kademeleri azaltın / sabit kondansatörü küçültün') : rc.okInd === false ? '  — ' + t('kompanzasyon yetersiz') : ''));
    if (plan) {
      out.push(h('div', {}, t('Kademeler: {steps} = {total} kvar   (birim {unit} kvar, {levels} kademe seviyesi, çözünürlük {resolution} kvar)', { steps: plan.steps.map((q) => fmt(q, 2)).join(' + '), total: fmt(plan.total, 2), unit: fmt(plan.unit, 2), levels: plan.levels, resolution: fmt(plan.resolution, 2) })));
      if (Sk) {
        const tb = h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, ...[t('Devredeki Q kvar'), 'h_r = √(Sk/Q)', 'f_r Hz', t('Durum')].map((x) => h('th', {}, x)))));
        const body = h('tbody'); let cum = 0;
        for (const q of plan.steps) { cum += q; const r = resonance(Sk, cum); body.append(h('tr', {}, h('td', { class: 'n' }, fmt(cum, 2)), h('td', { class: 'n' }, fmt(r.hr, 2)), h('td', { class: 'n' }, fmt(r.fr, 0)), h('td', {}, p > 0 ? h('span', { class: 'ok' }, t('filtreli (fr = {fr} Hz)', { fr: fmt(det.fr, 0) })) : r.near.length ? h('span', { class: 'bad' }, t('{harmonics}. harmoniğe yakın — rezonans riski', { harmonics: r.near.join(', ') })) : h('span', { class: 'ok' }, t('karakteristik harmoniklerden uzak'))))); }
        tb.append(body); out.push(h('div', {}, `Sk = ${fmt(Sk, 2)} MVA${+st.Sk > 0 ? '' : ' ' + t('(trafo: Sr·100/uk, şebeke empedansı ihmal)')}`), tb);
      }
    }
    const bos = { acik: true, bos: true }, yarim = (v) => (String(v ?? '').trim() ? { acik: true } : bos); // trafo verisi yarım kalırsa rezonans denetimi sessizce atlanmaz
    out.push(...badEls([[st.round, t('Birim adım yuvarlama [kvar]'), 0, 1000], [st.Sk, t('Bara kısa devre gücü Sk [MVA] (boş: trafodan)'), 0, 1e6, bos],
      [st.Sr, 'Trafo Sr [kVA]', 0, 1e6, yarim(st.uk)], [st.uk, 'uk [%]', 0, 100, yarim(st.Sr)], ...(p > 0 ? [[st.Ur, 'Ur [V]', 0, 1e5, bos]] : []), [st.Wa, 'Wa', 0, 1e12, { bos: !String(`${st.Wri ?? ''}${st.Wrc ?? ''}`).trim(), acik: true }],
      ...(st.Wa !== '' ? [] : [[st.Wri, 'Wri', 0, 1e12, { bos: true }], [st.Wrc, 'Wrc', 0, 1e12, { bos: true }]])]));
    if (det) {
      out.push(h('div', {}, t('Reaktör p = %{p}: fr = 50/√p = {fr} Hz (h = {hr}), kondansatör gerilimi Uc = Un/(1−p) = ', { p: fmt(p, 2), fr: fmt(det.fr, 1), hr: fmt(det.hr, 2) }), h('span', { class: !posOf(st.Ur) ? '' : det.ok ? 'ok' : 'bad' }, `${fmt(det.Uc, 1)} V${+st.Ur > 0 ? (det.ok ? ` ≤ Ur ${fmt(st.Ur, 0)} V` : ` > Ur ${fmt(st.Ur, 0)} V — ` + t('daha yüksek anma gerilimli kondansatör seçin')) : ''}`)));
      if (+st.Ur > 0 && plan) out.push(h('div', {}, t('Etiket gücü (Ur\'de) ihtiyacı: her kademe için Qr = Q·(1−p)·(Ur/Un)² → {steps} kvar', { steps: plan.steps.map((q) => fmt(q * (1 - p / 100) * (+st.Ur / (+st.Un || 400)) ** 2, 2)).join(' / ') })));
    }
    show(res, ...out);
  }
  upd();
  return h('div', {}, g, res, h('p', { class: 'note' }, t('h_r ≈ √(Sk/Qc) paralel rezonans yaklaşımıdır; 5, 7, 11, 13. harmoniklerin ±%10 yakınında uyarı verilir. Filtreli kademede fr = f/√p, Uc = Un/(1−p), verilen güç Q = Qr·(Un/Ur)²/(1−p). Reaktif oran kontrolü: endüktif oran = Wri/Wa, kapasitif oran = Wrc/Wa; varsayılan sınırlar (endüktif %20, kapasitif %15) EPDK tüketici mevzuatındaki değerler olarak girilmiştir — yürürlükteki yönetmelik ve dağıtım şirketi şartlarıyla doğrulayın. Harmonik ölçümü yapılmış tesislerde filtre seçimi ölçüme dayanmalıdır.')));
}

const scState = { Sn: 1000, U: 400, uk: 6, Pk: 0, Ssc: 0, c: 1.1, L: 0, S: 0 };
function renderSc() {
  const st = scState, res = h('div', { class: 'result' });
  const inp = (k, a = {}) => h('input', { type: 'number', step: 'any', max: boxMax(k), value: String(st[k] ?? ''), ...a, oninput: (e) => { st[k] = e.target.value === '' ? '' : +e.target.value; upd(); } });
  const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
  const cSel = h('select', { onchange: (e) => { st.c = +e.target.value; upd(); } }, h('option', { value: '1.1', selected: (st.c ?? 1.1) !== 1.05 }, (1.1).toLocaleString(numLocale(), { minimumFractionDigits: 2 })), h('option', { value: '1.05', selected: st.c === 1.05 }, (1.05).toLocaleString(numLocale(), { minimumFractionDigits: 2 })));
  g.append(h('label', {}, t('Trafo gücü SrT [kVA]')), inp('Sn'), h('label', {}, t('AG gerilimi U [V]')), inp('U'), h('label', {}, 'ukr [%]'), inp('uk'), h('label', {}, t('PkrT [kW] (0 = R ihmal)')), inp('Pk'),
    h('label', {}, t('OG S"kQ [MVA] (0 = sonsuz)')), inp('Ssc'), h('label', {}, 'cmax'), cSel, h('label', {}, t('Kablo L [m] (0 = bara)')), inp('L'), h('label', {}, t('Kablo S [mm²] (Cu)')), inp('S'));
  function upd() {
    if (posOf(st.U) == null) { show(res, h('div', {}, unkEl(['U']))); return; }
    const bad = badEls([[st.U, 'U [V]', 0, 1e6], [st.Pk, t('PkrT [kW] (0 = R ihmal)'), 0, 1e5], [st.Ssc, t('OG S"kQ [MVA] (0 = sonsuz)'), 0, 1e6], [st.L, t('Kablo L [m] (0 = bara)'), 0, 1e6], [st.S, t('Kablo S [mm²] (Cu)'), 0, 1e4, { acik: +st.L > 0 }]]);
    if (bad.length) { show(res, ...bad); return; }
    const c = st.c ?? 1.1, U = +st.U;
    const Q = networkZ({ SkQ: st.Ssc, Un: U, c: CQ_MV });
    const T = transformerZ({ Sr: st.Sn, uk: st.uk, Pk: st.Pk, Ur: U, cmax: c });
    if (!T) { show(res, h('div', {}, transformerIssue({ Sr: st.Sn, uk: st.uk, Pk: st.Pk }) ? t('trafo Pk ile uk bağdaşmıyor (RT ≥ ZT) — birimleri kontrol edin (Pk kW, uk %)') : t('Trafo gücü ve uk girin'))); return; }
    const bus = shortCircuit(zAdd(Q, T), { Un: U, c });
    const Zc = +st.L > 0 && +st.S > 0 ? cableZ({ L: st.L, S: st.S, x: 0.08 }) : null;
    const end = Zc ? shortCircuit(zAdd(zAdd(Q, T), Zc), { Un: U, c }) : null;
    const mo = (v) => fmt(v * 1000, 3);
    show(res,
      h('div', {}, `Ir = SrT/(√3·U) = ${fmt(T.Ir, 1)} A`),
      h('div', {}, `ZQ = ${Q.Z ? mo(Q.Z) + ' mΩ' : t('0 (sonsuz şebeke)')}   ZT = ${mo(T.ZT)} mΩ (RT ${mo(T.RT)}, XT ${mo(T.XT)})   KT = ${fmt(T.KT, 4)}`),
      h('div', {}, t('Trafo AG barası: I"k3 = '), h('b', {}, `${fmt(bus.Ik3 / 1000, 2)} kA`), `   κ = ${fmt(bus.kappa, 3)}   ip = ${fmt(bus.ip / 1000, 2)} kA`),
      end ? h('div', {}, t('{L} m, {S} mm² sonunda: I"k3 = ', { L: fmt(st.L, 0), S: fmt(st.S, 0) }), h('b', {}, `${fmt(end.Ik3 / 1000, 2)} kA`), `   κ = ${fmt(end.kappa, 3)}   ip = ${fmt(end.ip / 1000, 2)} kA`) : '');
  }
  upd();
  return h('div', {}, g, res, h('p', { class: 'note' }, t('IEC 60909-0 empedans yöntemi (uzak-jeneratör kısa devresi, en büyük akım): ZQ = cQ·Un²/S"kQ (cQ = 1,10: OG şebekesi; XQ = 0,995·ZQ, RQ = 0,1·XQ), ZT = ukr·Ur²/Sr, RT = PkrT·Ur²/Sr², KT = 0,95·cmax/(1+0,6·xT); kablo 20 °C, x′ = 0,08 Ω/km. Motor katkısı dahil değildir. Proje panoları için pano diyaloğundaki "Kaynak / trafo" zincirini kullanın.')));
}

const earthState = { rho: 100, L: 1.5, d: 0.0254, n: 1, eta: 0.8, A: 400, Lm: 200, target: 5 };
function renderEarth() {
  const st = earthState, res = h('div', { class: 'result' });
  const inp = (k, a = {}) => h('input', { type: 'number', step: 'any', max: boxMax(k), value: String(st[k]), ...a, oninput: (e) => { st[k] = e.target.value === '' ? '' : +e.target.value; upd(); } });
  const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
  const add = (l, el) => g.append(h('label', {}, l), el);
  add(t('Toprak özdirenci ρ [Ω·m]'), inp('rho')); add(t('Çubuk boyu L [m]'), inp('L')); add(t('Çubuk çapı d [m]'), inp('d', { step: '0.001' }));
  add(t('Paralel çubuk sayısı n'), inp('n', { step: '1', min: '1' })); add(t('Verim η (aralığa bağlı)'), inp('eta', { step: '0.05' }));
  add(t('Ağ alanı A [m²]'), inp('A')); add(t('Ağ iletken uzunluğu [m]'), inp('Lm')); add(t('Hedef R [Ω]'), inp('target'));
  function upd() {
    const missRod = missOf([['ρ', posOf(st.rho)], ['L', inMax(st.L, 1000)], ['d', posOf(st.d) && +st.d < 4 * +st.L], ['n', adet(st.n, 10000)], ['η', posOf(st.eta) && +st.eta <= 1], [t('Hedef R'), inMax(st.target, 1e4)]]);
    const missMesh = missOf([['ρ', posOf(st.rho)], ['A', inMax(st.A, 1e8)], [t('Ağ iletken uzunluğu'), inMax(st.Lm, HUGE)], [t('Hedef R'), inMax(st.target, 1e4)]]);
    const mesh = () => { const Rm = meshResistance(st.rho, st.A, st.Lm); return h('div', {}, t('Ağ (Laurent–Niemann): R = ρ/4·√(π/A) + ρ/L = '), h('span', { class: Rm <= st.target ? 'ok' : 'bad' }, `${fmt(Rm, 2)} Ω`)); };
    const meshEl = missMesh.length ? h('div', {}, t('Ağ (Laurent–Niemann): R = ρ/4·√(π/A) + ρ/L = '), unkEl(missMesh)) : mesh();
    if (missRod.length) { show(res, h('div', {}, t('Çubuk: '), unkEl(missRod)), meshEl); return; }
    const R1 = rodResistance(st.rho, st.L, st.d);
    const Rn = parallelRods(R1, Math.max(1, Math.round(st.n)), st.eta || 1);
    let need = 1; while (need < 200 && parallelRods(R1, need, st.eta || 1) > st.target) need++;
    show(res,
      h('div', {}, t('Tek çubuk (basitleştirilmiş): R₁ = ρ/(2πL)·ln(4L/d) = {R1} Ω', { R1: fmt(R1, 2) })),
      h('div', {}, t('Tek çubuk (Dwight): R = ρ/(2πL)·[ln(8L/d) − 1] = {Rd} Ω — basitleştirilmiş bağıntı %{pct} büyük (güvenli taraf); aşağıdaki çubuk sayısı basitleştirilmiş R₁ ile hesaplanır', { Rd: fmt(rodResistanceDwight(st.rho, st.L, st.d), 2), pct: fmt((R1 / rodResistanceDwight(st.rho, st.L, st.d) - 1) * 100, 1) })),
      h('div', {}, t('{n} çubuk: R ≈ R₁/(n·η) = ', { n: Math.round(st.n) }), h('span', { class: Rn <= st.target ? 'ok' : 'bad' }, `${fmt(Rn, 2)} Ω`)),
      h('div', {}, t('Hedef {target} Ω için (aynı η ile) ≈ {need} çubuk', { target: fmt(st.target, 2), need: need < 200 ? need : '>200' })),
      meshEl);
  }
  upd();
  return h('div', {}, g, res, h('p', { class: 'note' }, t('Bağıntılar homojen toprak için yaklaşıktır. η çubuk aralığı/boyu oranına göre değişir (aralık ≥ 2L için genellikle daha yüksek). ρ yerinde ölçümle (Wenner) belirlenmeli; sonuç ölçümle doğrulanmalı ve Elektrik Tesislerinde Topraklamalar Yönetmeliği sınırlarıyla karşılaştırılmalıdır.')));
}

const izState = { ins: 'PVC', method: 'C', loaded: 3, ambient: 30, ground: 20, group: 1, groupMode: 'bunch', kgBuried: '', ksoil: '', S: 16, In: 63 };
function renderIz() {
  const st = izState, res = h('div', { class: 'result' });
  const inp = (k, a = {}) => h('input', { type: 'number', step: 'any', max: boxMax(k), value: String(st[k] ?? ''), ...a, oninput: (e) => { st[k] = e.target.value === '' ? '' : +e.target.value; upd(); } });
  const sel = (k, opts) => h('select', { onchange: (e) => { st[k] = isNaN(+e.target.value) ? e.target.value : +e.target.value; upd(); } }, ...opts.map(([v, l]) => h('option', { value: String(v), selected: String(st[k]) === String(v) }, l)));
  const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
  const add = (l, el) => g.append(h('label', {}, l), el);
  add(t('Yalıtım'), sel('ins', [['PVC', 'PVC 70 °C (NYM, NYY, H05VV)'], ['XLPE', 'XLPE/EPR 90 °C (N2XH, N2XY)']]));
  add(t('Döşeme'), sel('method', Object.entries(METHODS)));
  add(t('Yüklü iletken'), sel('loaded', [[2, t('2 (1 faz)')], [3, t('3 (3 faz)')]]));
  add(t('Hava sıcaklığı [°C] (A–F)'), inp('ambient'));
  add(t('Toprak sıcaklığı [°C] (D1, D2)'), inp('ground'));
  add(t('Gruplanan devre'), inp('group', { step: '1' }));
  add(t('Gruplama düzeni (A–F)'), sel('groupMode', Object.entries(GROUP_MODES)));
  add(t('Gömülü kg (B.52.18/19, elle)'), inp('kgBuried', { step: '0.01', placeholder: '1' }));
  add(t('Toprak kρ (B.52.16, elle)'), inp('ksoil', { step: '0.01', placeholder: t('1 (2,5 K·m/W)') }));
  add(t('Kesit S [mm²] (Cu)'), sel('S', IZ_SECTIONS.map((x) => [x, fmtNum(x)])));
  add(t('Koruma In [A]'), inp('In'));
  function upd() {
    const o = { ...st };
    const r = izCorrected(st.S, o);
    const need = posOf(st.In) ? minSectionForIn(st.In, o) : null;
    if (!r) { show(res, h('div', { class: 'bad' }, st.method === 'F' && st.S < 25 ? t('F yöntemi tablosu 25 mm² ve üstü içindir') : t('Bu koşullar için tablo değeri yok'))); return; }
    const bur = isBuried(st.method);
    // eksik gruplama / sıcaklık katsayısında Iz′ yalnız üst sınırdır: yetmiyorsa kesin uygunsuz, yetiyorsa denetlenemedi
    const missIz = missOf([['In', posOf(st.In)], [t('Gruplanan devre'), adet(st.group)], [bur ? t('Toprak sıcaklığı') : t('Hava sıcaklığı'), !(r.izMiss || []).includes(bur ? 'ground' : 'ambient')]]);
    for (const m of r.izMiss || []) if (m === 'kg' || m === 'ksoil') missIz.push(izMissText([m], t));
    if (r.kgMissing) missIz.push(t('kg (B.52.18/19)'));
    if (r.kgOut) missIz.push(t('kg (demette > 20 devre)'));
    const passIz = posOf(st.In) ? r.IzC >= st.In : null;
    show(res,
      h('div', {}, `Iz (${bur ? t('tablo, toprak 20 °C, 2,5 K·m/W') : t('tablo, hava 30 °C')}) = ${fmt(r.Iz, 1)} A   kθ = ${fmt(r.kt, 2)}   kg = ${fmt(r.kg, 2)}${bur ? `   kρ = ${fmt(r.ksoil, 2)}` : ''}`),
      r.kgMissing ? h('div', { style: 'color:var(--warn)' }, t('Gömülü gruplama katsayısı girilmedi: kg = 1 alındı (B.52.18/19 ile girin)')) : '',
      h('div', {}, `Iz′ = ${fmt(r.Iz, 1)} × ${fmt(r.kt, 2)} × ${fmt(r.kg, 2)}${bur ? ` × ${fmt(r.ksoil, 2)}` : ''} = `, passIz !== false && missIz.length ? h('span', {}, `${fmt(r.IzC, 1)} A  → `, unkEl(missIz)) : h('span', { class: passIz ? 'ok' : 'bad' }, `${fmt(r.IzC, 1)} A`), passIz !== false && missIz.length ? '' : `  → In ${fmt(st.In, 0)} A ${passIz ? '≤ Iz′ ' + t('UYGUN') : '> Iz′ ' + t('UYGUN DEĞİL')}`),
      posOf(st.In) ? h('div', {}, t('In = {In} A için en küçük kesit: {need} mm²', { In: fmt(st.In, 0), need: need ?? '>300' }) + (r.kgMissing || r.kgOut ? ' — ' + t('kg bilinmiyor, kesit daha büyük olabilir') : '')) : '');
  }
  upd();
  return h('div', {}, g, res, h('p', { class: 'note' }, t('IEC 60364-5-52, bakır iletken: A1, B1, B2, C, D1, D2 Tablo B.52.2–B.52.5; E, F Tablo B.52.10 (PVC) / B.52.12 (XLPE). Referans hava 30 °C, toprak 20 °C ve 2,5 K·m/W. kθ B.52.14 (hava) / B.52.15 (toprak), aradaki sıcaklıkta bir üst değer; kg B.52.17 (demet, tek sıra, delikli tava, merdiven tava); gömülüde kg (B.52.18/19) ve kρ (B.52.16) elle. Koşul: Ib ≤ In ≤ Iz′ (IEC 60898 MCB ve IEC 60947-2 şalterlerde I2 ≤ 1,45·Iz kendiliğinden sağlanır). Alüminyum ve 60 °C kauçuk (H05RN/H07RN) kablolar için üretici tablosu kullanılmalıdır.')));
}

const thermState = { I: 10, t: 0.1, kKey: 'Cu-PVC', S: 16 };
function renderThermal() {
  const st = thermState, res = h('div', { class: 'result' });
  const inp = (k, a = {}) => h('input', { type: 'number', step: 'any', max: boxMax(k), value: String(st[k]), ...a, oninput: (e) => { st[k] = e.target.value === '' ? '' : +e.target.value; upd(); } });
  const ksel = h('select', { onchange: (e) => { st.kKey = e.target.value; upd(); } }, ...Object.entries(K_THERMAL).map(([n, v]) => h('option', { value: n, selected: n === st.kKey }, `${n.replace('-', ' / ')} — k=${v}`)));
  const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
  const add = (l, el) => g.append(h('label', {}, l), el);
  add(t('Kısa devre akımı I [kA]'), inp('I')); add(t('Açma süresi t [s]'), inp('t', { step: '0.01' })); add(t('İletken / yalıtım'), ksel); add(t('Seçilen kesit S [mm²]'), inp('S'));
  function upd() {
    const miss = missOf([['I', posOf(st.I)], ['t', posOf(st.t)], ['S', inMax(st.S, 1e4)]]);
    if (miss.length) { show(res, h('div', {}, unkEl(miss))); return; }
    if (!adiabaticOk(st.t)) { show(res, h('div', {}, unkEl([t('t > 5 s: adyabatik bağıntı geçersiz')]))); return; }
    const { k, kMin, Smin, Imax, ok } = thermalCheck({ Ika: +st.I, t: +st.t, key: st.kKey, S: +st.S });
    const std = SECTIONS.find((s) => s >= Smin - 1e-9);
    show(res,
      h('div', {}, `S_min = I·√t / k = ${fmt(st.I * 1000, 0)}·√${fmt(st.t, 3)} / ${kMin} = ${fmt(Smin, 2)} mm²${ok == null ? ` (${t('kaba değer')})` : ''}  → ${tc('kesit', 'standart')} ${std ?? '>300'} mm²`),
      ok == null ? h('div', {}, unkEl([t('t < 0,1 s: koruma cihazının üretici I²t verisi gerekir (IEC 60364-4-43 434.5.2)')])) : h('div', {}, t('{S} mm² için izin verilen: ', { S: fmt(st.S, 1) }), h('span', { class: ok ? 'ok' : 'bad' }, `${fmt(Imax, 2)} kA (${fmt(st.t, 3)} s, k = ${k})`), '  ' + (ok ? t('UYGUN') : t('UYGUN DEĞİL'))));
  }
  upd();
  return h('div', {}, g, res, h('p', { class: 'note' }, t('Adyabatik bağıntı 0,1 s ≤ t ≤ 5 s için geçerlidir; daha kısa sürede cihazın geçirdiği I²t üretici verisinden alınır. k değerleri IEC 60364-4-43 (faz iletkenleri) içindir, PVC\'de 300 mm² üstünde 103 (Cu) / 68 (Al) kullanılır; koruma iletkenleri için IEC 60364-5-54 tablolarındaki k değerleri kullanılmalıdır. t, koruma cihazının akım-zaman eğrisinden okunmalıdır.')));
}

/** Notun yazdığı son sonuç (sınama) */
export const calcNoteState = () => calcState;
/** n satırlık notun üst kenarı: son satırın tabanı y'nin 2 yazı boyu üstünde kalır (y'deki ölçü çizgisinin yazısına değmez). Satır aralığı 5/3 boy */
export const calcNoteTop = (y, n, hgt) => y + hgt * (3 + (n - 1) * 5 / 3);

export function insertCalcNote() {
  const st = calcState, r = st.last?.r;
  if (!r) return;
  const b = selBox();
  const ext = doc.extents();
  const at = b ? [b[2], b[3]] : ext ? [ext[0], ext[3]] : [0, 0];
  const hgt = noteHeight(editor, doc);
  const name = 'E-HESAP';
  if (!doc.layers.has(name)) doc.addLayer(name, '#00ff7f');
  // çizime yazılan not: sayılar çıktı dilinde (tr'de fmt ile aynı: gruplu)
  const fo = (v, d) => fmtNumOut(v, d, { group: true });
  const lines = [
    `${st.cable} ${st.parallel > 1 ? st.parallel + 'x(' : ''}${st.phase === 3 ? (st.cores || '4x') : (st.cores || '3x')}${fmtNumOut(st.S)}${st.parallel > 1 ? ')' : ''} mm² ${st.mat}`,
    `L=${+st.extra > 0 ? tOut('{L} m (güzergâh payı %{pct} dahil)', { L: fo(st.last.L ?? hesapBoyu(st), 1), pct: fo(st.extra, 2) }) : `${fo(st.L, 1)} m`}  P=${fo(r.P, 2)} kW  I=${fo(r.I, 1)} A  cosφ=${fo(st.cosphi, 2)}`,
    tOut('ΔU={dU} V  %e={pct} (sınır %{limit}) {verdict}', { dU: fo(r.dU, 2), pct: fo(r.pct, 2), limit: fo(st.limit, 2), verdict: st.last.ok ? tOut('UYGUN') : tOut('UYGUN DEĞİL') }),
  ];
  // güzergâh seçiliyse not onundur: yeniden hesaplanıp yazılınca eskisi (eski "UYGUN") aynı adımda kalkar; seçimsiz not hiçbir nesneye bağlı değildir
  const src = [...editor.sel].map((id) => doc.items.get(id)?.e).filter(Boolean).map(ensureUid).sort();
  const W = EXT.results, note = [{ type: 'MTEXT', layer: name, colorIndex: 256, insertionPoint: { x: at[0] + hgt, y: calcNoteTop(at[1], lines.length, hgt) }, textHeight: hgt, rectWidth: 0, attachmentPoint: 1, text: lines.join('\\P'), rotation: 0, lineSpacing: 1 }];
  let old = '';
  if (W) old = W.replacedNote(W.writeResults(doc, t('Gerilim düşümü notu'), [{ keys: src.length ? [W.resultKey('dU', src)] : [], ents: note }]).removed); else doc.addEntities(t('Gerilim düşümü notu'), note); // src/written.js
  toast(t('Hesap notu {layer} katmanına eklendi', { layer: name }) + old);
}

