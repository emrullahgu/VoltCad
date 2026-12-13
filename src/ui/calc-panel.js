// Hesap sekmesi (sağ panel): gerilim düşümü, kompanzasyon, trafo kısa devre, topraklama direnci, Iz, ısıl dayanım.
// main.js'ten ayrıldı; uygulama nesnelerine ext-api host'u üzerinden erişir (h, $, fmt, toast, editor, app, modelDoc).
import { registry as EXT, getHost } from '../ext-api.js';
import { voltageDrop, minSection, SECTIONS, unitToMeter, rodResistance, rodResistanceDwight, parallelRods, meshResistance, thermalMinSection, thermalMaxCurrent, K_THERMAL } from '../calc.js';
import { requiredQc, tanOf, stepPlan, resonance, detuned, reactiveCheck, cosForRatio, REACTIVE_LIMITS } from '../compensation.js';
import { networkZ, transformerZ, cableZ, shortCircuit, add as zAdd } from '../sc60909.js';
import { izCorrected, minSectionForIn, IZ_SECTIONS, GROUP_MODES, isBuried, METHODS } from '../ampacity.js';
import { piecesOf } from '../modify.js';

// host kısayolları (çağrı anında çözülür)
const H = () => getHost();
const h = (...a) => H().h(...a);
const $ = (q) => H().$(q);
const fmt = (...a) => H().fmt(...a);
const toast = (...a) => H().toast(...a);
const selBox = () => H().app.selBox();
const proxy = (get) => new Proxy({}, { get: (_t, k) => { const o = get(); const v = o[k]; return typeof v === 'function' ? v.bind(o) : v; } });
const editor = proxy(() => H().editor);
const app = proxy(() => H().app);
const doc = proxy(() => H().modelDoc);

// ---------- Gerilim düşümü ----------
const calcState = { phase: 3, U: 400, P: 10, I: '', cosphi: 0.9, L: 50, S: 4, mat: 'Cu', x: 0.08, parallel: 1, limit: 3, extra: 0, cable: 'NYY', cores: '' };
export function selectionLengthM() {
  let L = 0, n = 0;
  for (const id of editor.sel) {
    const e = doc.items.get(id)?.e;
    const P = e && piecesOf(e);
    if (!P) continue;
    n++;
    for (const pc of P.pieces) L += pc.k === 'L' ? Math.hypot(pc.b[0] - pc.a[0], pc.b[1] - pc.a[1]) : Math.abs(pc.sw) * pc.r;
  }
  return n ? { m: L * unitToMeter(doc.units), n } : null;
}
let calcKind = 'vd';
export function renderCalc() {
  const box = $('#tab-calc');
  const kindSel = h('select', { onchange: (e) => { calcKind = e.target.value; renderCalc(); } },
    h('option', { value: 'vd', selected: calcKind === 'vd' }, 'Gerilim düşümü'), h('option', { value: 'comp', selected: calcKind === 'comp' }, 'Kompanzasyon (kVAr)'), h('option', { value: 'sc', selected: calcKind === 'sc' }, 'Trafo kısa devre akımı'),
    h('option', { value: 'earth', selected: calcKind === 'earth' }, 'Topraklama direnci'), h('option', { value: 'therm', selected: calcKind === 'therm' }, 'Kısa devre ısıl dayanımı (S ≥ I√t/k)'), h('option', { value: 'iz', selected: calcKind === 'iz' }, 'Akım taşıma kapasitesi (Iz)'));
  for (const c of EXT.calcs) kindSel.append(h('option', { value: 'ext:' + c.key, selected: calcKind === 'ext:' + c.key }, c.label));
  { const xc = EXT.calcs.find((c) => 'ext:' + c.key === calcKind); if (xc) { box.replaceChildren(kindSel, xc.render()); return; } }
  if (calcKind === 'iz') { box.replaceChildren(kindSel, renderIz()); return; }
  if (calcKind === 'earth') { box.replaceChildren(kindSel, renderEarth()); return; }
  if (calcKind === 'therm') { box.replaceChildren(kindSel, renderThermal()); return; }
  if (calcKind === 'comp') { box.replaceChildren(kindSel, renderComp()); return; }
  if (calcKind === 'sc') { box.replaceChildren(kindSel, renderSc()); return; }
  const st = calcState;
  const res = h('div', { class: 'result' });
  const inp = (k, attrs = {}) => { const el = h('input', { type: 'number', step: 'any', value: String(st[k]), ...attrs, oninput: (e) => { st[k] = e.target.value === '' ? '' : +e.target.value; update(); } }); return el; };
  const sel = (k, opts) => { const el = h('select', { onchange: (e) => { st[k] = isNaN(+e.target.value) ? e.target.value : +e.target.value; if (k === 'phase') { st.U = st.phase === 3 ? 400 : 230; uIn.value = String(st.U); } update(); } }); for (const [v, l] of opts) el.append(h('option', { value: String(v), selected: String(st[k]) === String(v) }, l)); return el; };
  const uIn = inp('U');
  const lIn = inp('L');
  const fromSel = h('button', { class: 'btn small', title: 'Seçili çizgi/polyline/yay uzunluklarının toplamı (çizim birimi → metre)', onclick: () => {
    const r = selectionLengthM();
    if (!r) { toast('Önce kablo güzergâhını (çizgi/polyline) seçin', true); return; }
    st.L = +(r.m * (1 + (+st.extra || 0) / 100)).toFixed(2); lIn.value = String(st.L); update();
    toast(`${r.n} nesne, ${fmt(r.m, 2)} m${st.extra ? ` + %${st.extra} pay` : ''} (birim: ${editor.unitName() || '?'})`);
  } }, 'Seçimden al');
  const grid = h('div', { class: 'prop-grid' });
  const add = (l, el) => grid.append(h('label', {}, l), el);
  add('Sistem', sel('phase', [[3, '3 faz (400 V)'], [1, '1 faz (230 V)']]));
  add('Gerilim U [V]', uIn);
  add('Güç P [kW]', inp('P'));
  add('veya Akım I [A]', inp('I', { placeholder: 'P yerine' }));
  add('cos φ', inp('cosphi', { min: '0.1', max: '1', step: '0.01' }));
  add('Uzunluk L [m]', h('div', { class: 'row' }, lIn, fromSel));
  add('Güzergâh payı [%]', inp('extra'));
  add('İletken', sel('mat', [['Cu', 'Bakır (k=56)'], ['Al', 'Alüminyum (k=35)']]));
  add('Kesit S [mm²]', sel('S', SECTIONS.map((s) => [s, String(s).replace('.', ',')])));
  add('Paralel kablo', inp('parallel', { min: '1', step: '1' }));
  add("Reaktans x' [Ω/km]", inp('x'));
  add('Sınır [%]', inp('limit'));
  add('Kablo tipi', h('input', { value: st.cable, oninput: (e) => { st.cable = e.target.value; update(); } }));
  const insertBtn = h('button', { class: 'btn small', onclick: () => insertCalcNote() }, 'Sonucu çizime yaz');
  function update() {
    const o = { ...st, I: st.I || 0, P: st.I ? 0 : st.P };
    const r = voltageDrop(o);
    const ok = r.pct <= st.limit;
    const minS = minSection(o, st.limit);
    res.replaceChildren(
      h('div', {}, `I  = ${fmt(r.I, 2)} A   (P = ${fmt(r.P, 2)} kW)`),
      h('div', {}, `R  = ${fmt(r.R, 4)} Ω   X = ${fmt(r.X, 4)} Ω`),
      h('div', {}, `ΔU = ${fmt(r.dU, 2)} V`),
      h('div', {}, '%e = ', h('span', { class: ok ? 'ok' : 'bad' }, `${fmt(r.pct, 2)} %  ${ok ? '≤' : '>'} %${fmt(st.limit, 2)}  ${ok ? 'UYGUN' : 'UYGUN DEĞİL'}`)),
      h('div', {}, `Sınırı sağlayan en küçük kesit: ${minS ? String(minS).replace('.', ',') + ' mm²' : `> ${SECTIONS.at(-1)} mm² (paralel kablo gerekir)`}`));
    calcState.last = { r, ok, minS };
  }
  update();
  box.replaceChildren(kindSel, grid, res, h('div', { class: 'row', style: 'margin-top:8px' }, insertBtn),
    h('p', { class: 'note' }, "3F: ΔU = √3·I·L·(R'·cosφ + X'·sinφ), 1F: ΔU = 2·I·L·(R'·cosφ + X'·sinφ), R' = 1/(k·S). x'=0 için klasik %e = 100·P·L/(k·S·U²) (1F: 200·…). Elektrik İç Tesisleri Yönetmeliği: sayaçtan sonra aydınlatma ve priz %1,5, motor ve diğer güç %3; kendi trafosunun AG çıkışından aydınlatma/priz %6,5, motor/diğer %8 (proje şartnamesiyle doğrulayın). Pano cetvelinde sınırlar devre türüne göre otomatik uygulanır. Akım taşıma kapasitesi ve kısa devre kontrolü bu modülde yapılmaz."));
}
const compState = { P: 100, c1: 0.75, c2: 0.98, n: 5, pat: '1:2:2', round: 2.5, Sk: '', Sr: '', uk: '', p: '0', Un: 400, Ur: '', ind: REACTIVE_LIMITS.ind, cap: REACTIVE_LIMITS.cap, Wa: '', Wri: '', Wrc: '' };
function renderComp() {
  const st = compState, res = h('div', { class: 'result' });
  const inp = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(st[k] ?? ''), ...a, oninput: (e) => { st[k] = e.target.value === '' ? '' : +e.target.value; upd(); } });
  const sel = (k, opts) => h('select', { onchange: (e) => { st[k] = e.target.value; upd(); } }, ...opts.map(([v, l]) => h('option', { value: v, selected: String(st[k]) === v }, l)));
  const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
  const add = (l, el) => g.append(h('label', {}, l), el);
  add('Aktif güç P [kW]', inp('P')); add('Mevcut cos φ₁', inp('c1', { step: '0.01' })); add('Hedef cos φ₂', inp('c2', { step: '0.01' }));
  add('Kademe sayısı', inp('n', { step: '1', min: '1' })); add('Kademe deseni', sel('pat', [['1:1', '1:1:1:…'], ['1:2:2', '1:2:2:…'], ['1:2:4', '1:2:4:4:…']]));
  add('Birim adım yuvarlama [kVAr]', inp('round', { step: '0.5' }));
  add('Bara kısa devre gücü Sk [MVA] (boş: trafodan)', inp('Sk')); add('Trafo Sr [kVA] / uk [%]', h('div', { class: 'row' }, inp('Sr'), inp('uk')));
  add('Reaktör oranı p', sel('p', [['0', 'Yok (düz kondansatör)'], ['5.67', '%5,67'], ['7', '%7'], ['14', '%14']]));
  add('Şebeke Un / kond. anma Ur [V]', h('div', { class: 'row' }, inp('Un'), inp('Ur')));
  add('Reaktif sınır endüktif / kapasitif [%] (EPDK — doğrulayın)', h('div', { class: 'row' }, inp('ind', { step: '0.5' }), inp('cap', { step: '0.5' })));
  add('Ölçülen enerji: aktif kWh / endüktif kVArh / kapasitif kVArh', h('div', { class: 'row' }, inp('Wa', { placeholder: 'Wa' }), inp('Wri', { placeholder: 'Wri' }), inp('Wrc', { placeholder: 'Wrc' })));
  function upd() {
    const Qc = requiredQc(+st.P, +st.c1, +st.c2);
    const Q1 = +st.P * tanOf(+st.c1);
    const plan = Qc > 0 ? stepPlan(Qc, st.pat, +st.n || 1, +st.round || 0) : null;
    const Sk = +st.Sk > 0 ? +st.Sk : +st.Sr > 0 && +st.uk > 0 ? (+st.Sr / 1000) * 100 / +st.uk : null;
    const p = +st.p || 0;
    const det = p > 0 ? detuned({ p, Un: +st.Un || 400, Qr: 1, Ur: +st.Ur || 0 }) : null;
    const out = [
      h('div', {}, `Q₁ = P·tanφ₁ = ${fmt(Q1, 2)} kVAr   Qc = P·(tanφ₁ − tanφ₂) = `, h('b', {}, `${fmt(Qc, 2)} kVAr`)),
      (() => { const ri = tanOf(+st.c2) * 100, lim = +st.ind || REACTIVE_LIMITS.ind; return h('div', {}, `Hedefte endüktif reaktif / aktif oranı = tanφ₂ = `, h('span', { class: ri <= lim + 1e-9 ? 'ok' : 'bad' }, `%${fmt(ri, 1)} ${ri <= lim + 1e-9 ? '≤' : '>'} %${fmt(lim, 1)}`), `  (sınırı sağlayan en düşük cos φ₂ = ${fmt(cosForRatio(lim), 3)}; kompanzasyon kademesi ve yük değişimi için pay bırakın)`); })(),
    ];
    const rc = reactiveCheck({ Wa: st.Wa, Wri: st.Wri, Wrc: st.Wrc, ind: +st.ind || REACTIVE_LIMITS.ind, cap: +st.cap || REACTIVE_LIMITS.cap });
    if (rc) out.push(h('div', {}, 'Ölçülen oranlar: endüktif ', h('span', { class: rc.okInd ? 'ok' : 'bad' }, `%${fmt(rc.ri, 1)} ${rc.okInd ? '≤' : '>'} %${fmt(rc.ind, 1)}`), '   kapasitif ', h('span', { class: rc.okCap ? 'ok' : 'bad' }, `%${fmt(rc.rc, 1)} ${rc.okCap ? '≤' : '>'} %${fmt(rc.cap, 1)}`),
      !rc.okCap ? '  — aşırı kompanzasyon: düşük yükte kademeleri azaltın / sabit kondansatörü küçültün' : !rc.okInd ? '  — kompanzasyon yetersiz' : ''));
    if (plan) {
      out.push(h('div', {}, `Kademeler: ${plan.steps.map((q) => fmt(q, 2)).join(' + ')} = ${fmt(plan.total, 2)} kVAr   (birim ${fmt(plan.unit, 2)} kVAr, ${plan.levels} kademe seviyesi, çözünürlük ${fmt(plan.resolution, 2)} kVAr)`));
      if (Sk) {
        const tb = h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, ...['Devredeki Q kVAr', 'h_r = √(Sk/Q)', 'f_r Hz', 'Durum'].map((t) => h('th', {}, t)))));
        const body = h('tbody'); let cum = 0;
        for (const q of plan.steps) { cum += q; const r = resonance(Sk, cum); body.append(h('tr', {}, h('td', { class: 'n' }, fmt(cum, 2)), h('td', { class: 'n' }, fmt(r.hr, 2)), h('td', { class: 'n' }, fmt(r.fr, 0)), h('td', {}, p > 0 ? h('span', { class: 'ok' }, `filtreli (fr = ${fmt(det.fr, 0)} Hz)`) : r.near.length ? h('span', { class: 'bad' }, `${r.near.join(', ')}. harmoniğe yakın — rezonans riski`) : h('span', { class: 'ok' }, 'karakteristik harmoniklerden uzak')))); }
        tb.append(body); out.push(h('div', {}, `Sk = ${fmt(Sk, 2)} MVA${+st.Sk > 0 ? '' : ' (trafo: Sr·100/uk, şebeke empedansı ihmal)'}`), tb);
      }
    }
    if (det) {
      out.push(h('div', {}, `Reaktör p = %${fmt(p, 2)}: fr = 50/√p = ${fmt(det.fr, 1)} Hz (h = ${fmt(det.hr, 2)}), kondansatör gerilimi Uc = Un/(1−p) = `, h('span', { class: det.ok ? 'ok' : 'bad' }, `${fmt(det.Uc, 1)} V${+st.Ur > 0 ? (det.ok ? ` ≤ Ur ${fmt(st.Ur, 0)} V` : ` > Ur ${fmt(st.Ur, 0)} V — daha yüksek anma gerilimli kondansatör seçin`) : ''}`)));
      if (+st.Ur > 0 && plan) out.push(h('div', {}, `Etiket gücü (Ur'de) ihtiyacı: her kademe için Qr = Q·(1−p)·(Ur/Un)² → ${plan.steps.map((q) => fmt(q * (1 - p / 100) * (+st.Ur / (+st.Un || 400)) ** 2, 2)).join(' / ')} kVAr`));
    }
    res.replaceChildren(...out);
  }
  upd();
  return h('div', {}, g, res, h('p', { class: 'note' }, 'h_r ≈ √(Sk/Qc) paralel rezonans yaklaşımıdır; 5, 7, 11, 13. harmoniklerin ±%10 yakınında uyarı verilir. Filtreli kademede fr = f/√p, Uc = Un/(1−p), verilen güç Q = Qr·(Un/Ur)²/(1−p). Reaktif oran kontrolü: endüktif oran = Wri/Wa, kapasitif oran = Wrc/Wa; varsayılan sınırlar (endüktif %20, kapasitif %15) EPDK tüketici mevzuatındaki değerler olarak girilmiştir — yürürlükteki yönetmelik ve dağıtım şirketi şartlarıyla doğrulayın. Harmonik ölçümü yapılmış tesislerde filtre seçimi ölçüme dayanmalıdır.'));
}

const scState = { Sn: 1000, U: 400, uk: 6, Pk: 0, Ssc: 0, c: 1.1, L: 0, S: 0 };
function renderSc() {
  const st = scState, res = h('div', { class: 'result' });
  const inp = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(st[k] ?? ''), ...a, oninput: (e) => { st[k] = +e.target.value; upd(); } });
  const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
  const cSel = h('select', { onchange: (e) => { st.c = +e.target.value; upd(); } }, h('option', { value: '1.1', selected: (st.c ?? 1.1) !== 1.05 }, '1,10'), h('option', { value: '1.05', selected: st.c === 1.05 }, '1,05'));
  g.append(h('label', {}, 'Trafo gücü SrT [kVA]'), inp('Sn'), h('label', {}, 'AG gerilimi U [V]'), inp('U'), h('label', {}, 'ukr [%]'), inp('uk'), h('label', {}, 'PkrT [kW] (0 = R ihmal)'), inp('Pk'),
    h('label', {}, 'OG S"kQ [MVA] (0 = sonsuz)'), inp('Ssc'), h('label', {}, 'cmax'), cSel, h('label', {}, 'Kablo L [m] (0 = bara)'), inp('L'), h('label', {}, 'Kablo S [mm²] (Cu)'), inp('S'));
  function upd() {
    const c = st.c ?? 1.1, U = +st.U || 400;
    const Q = networkZ({ SkQ: st.Ssc, Un: U, c });
    const T = transformerZ({ Sr: st.Sn, uk: st.uk, Pk: st.Pk, Ur: U, cmax: c });
    if (!T) { res.replaceChildren(h('div', {}, 'Trafo gücü ve uk girin')); return; }
    const bus = shortCircuit(zAdd(Q, T), { Un: U, c });
    const Zc = +st.L > 0 && +st.S > 0 ? cableZ({ L: st.L, S: st.S, x: 0.08 }) : null;
    const end = Zc ? shortCircuit(zAdd(zAdd(Q, T), Zc), { Un: U, c }) : null;
    const mo = (v) => fmt(v * 1000, 3);
    res.replaceChildren(
      h('div', {}, `Ir = SrT/(√3·U) = ${fmt(T.Ir, 1)} A`),
      h('div', {}, `ZQ = ${Q.Z ? mo(Q.Z) + ' mΩ' : '0 (sonsuz şebeke)'}   ZT = ${mo(T.ZT)} mΩ (RT ${mo(T.RT)}, XT ${mo(T.XT)})   KT = ${fmt(T.KT, 4)}`),
      h('div', {}, 'Trafo AG barası: I"k3 = ', h('b', {}, `${fmt(bus.Ik3 / 1000, 2)} kA`), `   κ = ${fmt(bus.kappa, 3)}   ip = ${fmt(bus.ip / 1000, 2)} kA`),
      end ? h('div', {}, `${fmt(st.L, 0)} m, ${fmt(st.S, 0)} mm² sonunda: I"k3 = `, h('b', {}, `${fmt(end.Ik3 / 1000, 2)} kA`), `   κ = ${fmt(end.kappa, 3)}   ip = ${fmt(end.ip / 1000, 2)} kA`) : '');
  }
  upd();
  return h('div', {}, g, res, h('p', { class: 'note' }, 'IEC 60909-0 empedans yöntemi (uzak-jeneratör kısa devresi, en büyük akım): ZQ = c·Un²/S"kQ (XQ = 0,995·ZQ, RQ = 0,1·XQ), ZT = ukr·Ur²/Sr, RT = PkrT·Ur²/Sr², KT = 0,95·cmax/(1+0,6·xT); kablo 20 °C, x′ = 0,08 Ω/km. Motor katkısı dahil değildir. Proje panoları için pano diyaloğundaki "Kaynak / trafo" zincirini kullanın.'));
}

const earthState = { rho: 100, L: 1.5, d: 0.0254, n: 1, eta: 0.8, A: 400, Lm: 200, target: 5 };
function renderEarth() {
  const st = earthState, res = h('div', { class: 'result' });
  const inp = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(st[k]), ...a, oninput: (e) => { st[k] = +e.target.value; upd(); } });
  const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
  const add = (l, el) => g.append(h('label', {}, l), el);
  add('Toprak özdirenci ρ [Ω·m]', inp('rho')); add('Çubuk boyu L [m]', inp('L')); add('Çubuk çapı d [m]', inp('d', { step: '0.001' }));
  add('Paralel çubuk sayısı n', inp('n', { step: '1', min: '1' })); add('Verim η (aralığa bağlı)', inp('eta', { step: '0.05' }));
  add('Ağ alanı A [m²]', inp('A')); add('Ağ iletken uzunluğu [m]', inp('Lm')); add('Hedef R [Ω]', inp('target'));
  function upd() {
    const R1 = rodResistance(st.rho, st.L, st.d);
    const Rn = parallelRods(R1, Math.max(1, Math.round(st.n)), st.eta || 1);
    const Rm = meshResistance(st.rho, st.A, st.Lm);
    let need = 1; while (need < 200 && parallelRods(R1, need, st.eta || 1) > st.target) need++;
    res.replaceChildren(
      h('div', {}, `Tek çubuk (basitleştirilmiş): R₁ = ρ/(2πL)·ln(4L/d) = ${fmt(R1, 2)} Ω`),
      h('div', {}, `Tek çubuk (Dwight): R = ρ/(2πL)·[ln(8L/d) − 1] = ${fmt(rodResistanceDwight(st.rho, st.L, st.d), 2)} Ω — basitleştirilmiş bağıntı %${fmt((R1 / rodResistanceDwight(st.rho, st.L, st.d) - 1) * 100, 1)} büyük (güvenli taraf); aşağıdaki çubuk sayısı basitleştirilmiş R₁ ile hesaplanır`),
      h('div', {}, `${Math.round(st.n)} çubuk: R ≈ R₁/(n·η) = `, h('span', { class: Rn <= st.target ? 'ok' : 'bad' }, `${fmt(Rn, 2)} Ω`)),
      h('div', {}, `Hedef ${fmt(st.target, 2)} Ω için (aynı η ile) ≈ ${need < 200 ? need : '>200'} çubuk`),
      h('div', {}, 'Ağ (Laurent–Niemann): R = ρ/4·√(π/A) + ρ/L = ', h('span', { class: Rm <= st.target ? 'ok' : 'bad' }, `${fmt(Rm, 2)} Ω`)));
  }
  upd();
  return h('div', {}, g, res, h('p', { class: 'note' }, 'Bağıntılar homojen toprak için yaklaşıktır. η çubuk aralığı/boyu oranına göre değişir (aralık ≥ 2L için genellikle daha yüksek). ρ yerinde ölçümle (Wenner) belirlenmeli; sonuç ölçümle doğrulanmalı ve Elektrik Tesislerinde Topraklamalar Yönetmeliği sınırlarıyla karşılaştırılmalıdır.'));
}

const izState = { ins: 'PVC', method: 'C', loaded: 3, ambient: 30, ground: 20, group: 1, groupMode: 'bunch', kgBuried: '', ksoil: '', S: 16, In: 63 };
function renderIz() {
  const st = izState, res = h('div', { class: 'result' });
  const inp = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(st[k] ?? ''), ...a, oninput: (e) => { st[k] = e.target.value === '' ? '' : +e.target.value; upd(); } });
  const sel = (k, opts) => h('select', { onchange: (e) => { st[k] = isNaN(+e.target.value) ? e.target.value : +e.target.value; upd(); } }, ...opts.map(([v, l]) => h('option', { value: String(v), selected: String(st[k]) === String(v) }, l)));
  const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
  const add = (l, el) => g.append(h('label', {}, l), el);
  add('Yalıtım', sel('ins', [['PVC', 'PVC 70 °C (NYM, NYY, H05VV)'], ['XLPE', 'XLPE/EPR 90 °C (N2XH, N2XY)']]));
  add('Döşeme', sel('method', Object.entries(METHODS)));
  add('Yüklü iletken', sel('loaded', [[2, '2 (1 faz)'], [3, '3 (3 faz)']]));
  add('Hava sıcaklığı [°C] (A–F)', inp('ambient'));
  add('Toprak sıcaklığı [°C] (D1, D2)', inp('ground'));
  add('Gruplanan devre', inp('group', { step: '1' }));
  add('Gruplama düzeni (A–F)', sel('groupMode', Object.entries(GROUP_MODES)));
  add('Gömülü kg (B.52.18/19, elle)', inp('kgBuried', { step: '0.01', placeholder: '1' }));
  add('Toprak kρ (B.52.16, elle)', inp('ksoil', { step: '0.01', placeholder: '1 (2,5 K·m/W)' }));
  add('Kesit S [mm²] (Cu)', sel('S', IZ_SECTIONS.map((x) => [x, String(x).replace('.', ',')])));
  add('Koruma In [A]', inp('In'));
  function upd() {
    const o = { ...st };
    const r = izCorrected(st.S, o);
    const need = minSectionForIn(st.In, o);
    if (!r) { res.replaceChildren(h('div', { class: 'bad' }, st.method === 'F' && st.S < 25 ? 'F yöntemi tablosu 25 mm² ve üstü içindir' : 'Bu koşullar için tablo değeri yok')); return; }
    const bur = isBuried(st.method);
    res.replaceChildren(
      h('div', {}, `Iz (tablo, ${bur ? 'toprak 20 °C, 2,5 K·m/W' : 'hava 30 °C'}) = ${fmt(r.Iz, 1)} A   kθ = ${fmt(r.kt, 2)}   kg = ${fmt(r.kg, 2)}${bur ? `   kρ = ${fmt(r.ksoil, 2)}` : ''}`),
      r.kgMissing ? h('div', { style: 'color:#d29922' }, 'Gömülü gruplama katsayısı girilmedi: kg = 1 alındı (B.52.18/19 ile girin)') : '',
      h('div', {}, `Iz′ = ${fmt(r.Iz, 1)} × ${fmt(r.kt, 2)} × ${fmt(r.kg, 2)}${bur ? ` × ${fmt(r.ksoil, 2)}` : ''} = `, h('span', { class: r.IzC >= st.In ? 'ok' : 'bad' }, `${fmt(r.IzC, 1)} A`), `  → In ${fmt(st.In, 0)} A ${r.IzC >= st.In ? '≤ Iz′ UYGUN' : '> Iz′ UYGUN DEĞİL'}`),
      h('div', {}, `In = ${fmt(st.In, 0)} A için en küçük kesit: ${need ?? '>300'} mm²`));
  }
  upd();
  return h('div', {}, g, res, h('p', { class: 'note' }, 'IEC 60364-5-52, bakır iletken: A1, B1, B2, C, D1, D2 Tablo B.52.2–B.52.5; E, F Tablo B.52.10 (PVC) / B.52.12 (XLPE). Referans hava 30 °C, toprak 20 °C ve 2,5 K·m/W. kθ B.52.14 (hava) / B.52.15 (toprak), aradaki sıcaklıkta bir üst değer; kg B.52.17 (demet, tek sıra, delikli tava, merdiven tava); gömülüde kg (B.52.18/19) ve kρ (B.52.16) elle. Koşul: Ib ≤ In ≤ Iz′ (IEC 60898 MCB ve IEC 60947-2 şalterlerde I2 ≤ 1,45·Iz kendiliğinden sağlanır). Alüminyum ve 60 °C kauçuk (H05RN/H07RN) kablolar için üretici tablosu kullanılmalıdır.'));
}

const thermState = { I: 10, t: 0.1, kKey: 'Cu-PVC', S: 16 };
function renderThermal() {
  const st = thermState, res = h('div', { class: 'result' });
  const inp = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(st[k]), ...a, oninput: (e) => { st[k] = +e.target.value; upd(); } });
  const ksel = h('select', { onchange: (e) => { st.kKey = e.target.value; upd(); } }, ...Object.entries(K_THERMAL).map(([n, v]) => h('option', { value: n, selected: n === st.kKey }, `${n.replace('-', ' / ')} — k=${v}`)));
  const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
  const add = (l, el) => g.append(h('label', {}, l), el);
  add('Kısa devre akımı I [kA]', inp('I')); add('Açma süresi t [s]', inp('t', { step: '0.01' })); add('İletken / yalıtım', ksel); add('Seçilen kesit S [mm²]', inp('S'));
  function upd() {
    const k = K_THERMAL[st.kKey];
    const Smin = thermalMinSection(st.I, st.t, k);
    const Imax = thermalMaxCurrent(st.S, st.t, k);
    const std = SECTIONS.find((s) => s >= Smin - 1e-9);
    res.replaceChildren(
      h('div', {}, `S_min = I·√t / k = ${fmt(st.I * 1000, 0)}·√${fmt(st.t, 3)} / ${k} = ${fmt(Smin, 2)} mm²  → standart ${std ?? '>300'} mm²`),
      h('div', {}, `${fmt(st.S, 1)} mm² için izin verilen: `, h('span', { class: Imax >= st.I ? 'ok' : 'bad' }, `${fmt(Imax, 2)} kA (${fmt(st.t, 3)} s)`), Imax >= st.I ? '  UYGUN' : '  UYGUN DEĞİL'));
  }
  upd();
  return h('div', {}, g, res, h('p', { class: 'note' }, 'Adyabatik bağıntı t ≤ 5 s için geçerlidir. k değerleri IEC 60364-4-43 (faz iletkenleri) içindir; koruma iletkenleri için IEC 60364-5-54 tablolarındaki k değerleri kullanılmalıdır. t, koruma cihazının akım-zaman eğrisinden okunmalıdır.'));
}

function insertCalcNote() {
  const st = calcState, r = st.last?.r;
  if (!r) return;
  const b = selBox();
  const ext = doc.extents();
  const at = b ? [b[2], b[3]] : ext ? [ext[0], ext[3]] : [0, 0];
  const hgt = app.textHeight || editor.defaultTextHeight();
  const name = 'E-HESAP';
  if (!doc.layers.has(name)) doc.addLayer(name, '#00ff7f');
  const lines = [
    `${st.cable} ${st.parallel > 1 ? st.parallel + 'x(' : ''}${st.phase === 3 ? (st.cores || '4x') : (st.cores || '3x')}${String(st.S).replace('.', ',')}${st.parallel > 1 ? ')' : ''} mm² ${st.mat}`,
    `L=${fmt(st.L, 1)} m  P=${fmt(r.P, 2)} kW  I=${fmt(r.I, 1)} A  cosφ=${fmt(st.cosphi, 2)}`,
    `ΔU=${fmt(r.dU, 2)} V  %e=${fmt(r.pct, 2)} (sınır %${fmt(st.limit, 2)}) ${st.last.ok ? 'UYGUN' : 'UYGUN DEĞİL'}`,
  ];
  doc.addEntities('Gerilim düşümü notu', [{ type: 'MTEXT', layer: name, colorIndex: 256, insertionPoint: { x: at[0] + hgt, y: at[1] + hgt * 4 }, textHeight: hgt, rectWidth: 0, attachmentPoint: 1, text: lines.join('\\P'), rotation: 0, lineSpacing: 1 }]);
  toast('Hesap notu E-HESAP katmanına eklendi');
}

