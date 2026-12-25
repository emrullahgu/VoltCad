// Bağımsız denetimde (tam girdi → her girdi sırayla boş / 0 / eksi / çok büyük) "uygun" kaldığı bulunan durumlar.
// Kural: olanaksız ya da silinmiş girdi "uygun" veremez; tam girdinin sayısı ve yargısı değişmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buswayCheck, normalizeBuswayStore, SAMPLE_TYPES } from '../src/net/busway.js';
import { riskR1, sampleInput } from '../src/lightning/risk.js';
import { dguvAssess } from '../src/arcflash/dguv.js';
import { arcFlash } from '../src/arcflash/ieee1584.js';
import { DEFAULT_STATE, iacCheck, runArcStudy } from '../src/arcflash/study.js';
import { worstCaseBlock } from '../src/arcflash/labels.js';
import { compInputError, reactiveCheck, STEP_MAX } from '../src/compensation.js';
import { izCorrected } from '../src/ampacity.js';
import { checkDesign, normalizeDesign } from '../src/pv/strings.js';
import { INV, MOD, SITE } from './pvstrings-fixtures.js';
import { sizeCable } from '../src/pv/dccable.js';
import { acSide, analyzePvElec, normalizeElec } from '../src/pv/elecdesign.js';
import { routeSamples } from '../src/light/emergency.js';
import { lumenCalc } from '../src/lighting.js';
import { getHost, setHost } from '../src/ext-api.js';
import { renderCalc, showCalcKind } from '../src/ui/calc-panel.js';

const yakin = (a, b, r = 1e-6) => assert.ok(Math.abs(a - b) <= Math.abs(b) * r, `${a} ≈ ${b}`);

test('bara kanalı: tam girdi elle hesapla aynı; olanaksız ya da silinmiş girdi genel sonucu "uygun" bırakmaz', () => {
  const bw = { ...SAMPLE_TYPES[1], kT: [[20, 1.1], [35, 1], [55, 0.8]] };
  const tam = { bw, L: 40, Ib: 400, cos: 0.9, U: 400, Ta: 35, kH: 1, kM: 1, duMax: 3, IkStart: 20, ipStart: 40, tk: 0.5, theta: 20 };
  const c = buswayCheck(tam);
  assert.equal(c.pass, true); assert.deepEqual(c.missing, []);
  yakin(c.drop.dU, Math.sqrt(3) * 400 * (0.0044 * 0.9 + 0.0024 * Math.sqrt(0.19)));
  for (const [o, ad] of [[{ cos: '' }, 'cos φ'], [{ cos: 85 }, 'cos φ'], [{ U: '' }, 'U'], [{ U: 1e9 }, 'U'], [{ Ta: '' }, 'Ta'], [{ Ta: 90 }, 'Ta'], [{ kH: -1 }, 'kH'], [{ kM: 0 }, 'kM'], [{ kH: 100 }, 'kH'],
    [{ duMax: 0 }, 'ΔU'], [{ duMax: -3 }, 'ΔU'], [{ duMax: 1e9 }, 'ΔU'], [{ tk: 0 }, 'tk'], [{ tk: -1 }, 'tk'], [{ theta: '' }, 'θ'], [{ bw: { ...bw, Icw: 25000 } }, 'Icw'], [{ bw: { ...bw, Icw: -25 } }, 'Icw'], [{ bw: { ...bw, Ipk: 52500 } }, 'Ipk']]) {
    const r = buswayCheck({ ...tam, ...o });
    assert.equal(r.pass, null, JSON.stringify(o)); assert.ok(r.missing.includes(ad), `${ad}: ${r.missing}`);
  }
  assert.equal(buswayCheck({ ...tam, Ta: '', Ib: 1000 }).pass, false, 'aşım yine kesin');
  assert.equal(buswayCheck({ ...tam, duMax: '' }).pass, true, 'boş ΔU sınırı: proje kuralı yok');
  const s = normalizeBuswayStore({ settings: { kH: -2, duMax: 0, tk: -1 } }).settings;
  assert.deepEqual([s.kH, s.kM, s.duMax, s.tk], [-2, 1, 0, -1]); // sessizce 1 / "denetlenmez" olmaz
});

test('yıldırım: olanaksız RT, nt, tz, LT, Hp hesaplanmaz; boş RT çizelge varsayılanıdır', () => {
  const f = (g) => { const x = sampleInput(); g(x); return riskR1(x); };
  const tam = f(() => {}); assert.equal(tam.ok, true); assert.equal(f((x) => { x.RT = ''; }).RT, 1e-5);
  yakin(tam.AD, 15 * 20 + 6 * 6 * 35 + Math.PI * 18 ** 2);
  for (const g of [(x) => { x.RT = 1e9; }, (x) => { x.RT = 0; }, (x) => { x.RT = -1e-5; }, (x) => { x.nt = 0; }, (x) => { x.nt = -4; }, (x) => { x.structure.Hp = -5; },
    (x) => { x.zones[0].tz = 0; }, (x) => { x.zones[0].tz = -1; }, (x) => { x.zones[0].LT = 0; }, (x) => { x.zones[0].LT = 5; }]) {
    const r = f(g); assert.equal(r.ok, false, g.toString()); assert.ok(r.errors.length); assert.notEqual(r.tolerable, true);
  }
});

test('ark: mm yerine başka birimde çalışma mesafesi, OG’de DGUV sınıfı ve eksik iç ark beyanı onaylanmaz', () => {
  const d = (o) => dguvAssess({ Un_V: 400, Ik3_kA: 10, tk_s: 0.1, a_mm: 300, kP: 0.2, ...o });
  yakin(d({}).W_LB_kJ, 138.564, 1e-5); assert.ok(d({}).pick);
  assert.equal(d({ a_mm: 1e6 }).ok, false); assert.equal(d({ Un_V: 6300, tk_s: 0.001 }).pick, null);
  const p = { config: 'VCB', Voc_kV: 0.4, Ibf_kA: 20, G_mm: 32, D_mm: 455, H_mm: 508, W_mm: 508, Dp_mm: 254, tripTime: () => ({ t_s: 0.05 }) };
  assert.equal(arcFlash(p).ok, true); assert.equal(arcFlash({ ...p, D_mm: 1e9 }).ok, false);
  const ent = { rows: [{ Un_V: 400, Ibf_kA: 20, res: { ok: true, full: { T_ms: 400 }, reduced: { T_ms: 400 } } }] };
  const kod = (iac) => iacCheck(ent, { iac }).findings.map((x) => `${x.code}:${x.severity}`);
  assert.deepEqual(kod({ Ip_kA: 50, t_s: 0.5 }), []);
  assert.deepEqual(kod({ Ip_kA: 50, t_s: '' }), ['ARC.IAC.VERI:unchecked']);
  assert.deepEqual(kod({ Ip_kA: 50, t_s: 300 }), ['ARC.IAC.VERI:unchecked']); // ms yazılmış
  assert.deepEqual(kod({ Ip_kA: 50000, t_s: 0.5 }), ['ARC.IAC.VERI:unchecked']); // A yazılmış
  assert.deepEqual(kod({ Ip_kA: 50, t_s: 0.3 }), ['ARC.IAC.T:warning']);
});

test('ark: besleme yolunda boyu girilmemiş kablo varsa bulgu çıkar ve etiket engellenir', () => {
  const kur = (missing) => {
    const b = { id: 'P:A', name: 'A', Ik3: 20000, Un: 400, Z1: { R: 0.002, X: 0.01 }, missing };
    const sc = { buses: [{ id: 'P:A', name: 'A', atMax: { Un: 400 } }], modes: [{ id: 'n', name: 'normal' }], perMode: new Map([['n', { max: { buses: new Map([['P:A', b]]) }, min: { buses: new Map([['P:A', b]]) } }]]) };
    const state = DEFAULT_STATE(); state.buses['P:A'] = { prot: { src: 'manual', t_s: 0.05 } };
    return runArcStudy({ sc, state });
  };
  const tam = kur([]), eksik = kur(['A besleme']);
  assert.ok(!tam.issues.some((i) => i.code === 'ARC.EKSIK')); assert.equal(worstCaseBlock(tam.buses[0]), null);
  assert.ok(eksik.issues.some((i) => i.code === 'ARC.EKSIK' && i.severity === 'unchecked' && /A besleme/.test(i.text)));
  assert.match(worstCaseBlock(eksik.buses[0]), /A besleme/);
});

test('kompanzasyon: reaktörlü kademede boş Un, sınırsız kademe ve silinmiş reaktif sınır', () => {
  const o = { P: 100, c1: 0.75, c2: 0.98, n: 5, p: 7, Un: 400 };
  assert.equal(compInputError(o), null); assert.equal(compInputError({ ...o, p: 0, Un: '' }), null);
  for (const b of [{ Un: '' }, { Un: 0 }, { Un: 1e9 }, { P: 1e9 }, { n: STEP_MAX + 1 }, { n: 1e9 }]) assert.ok(compInputError({ ...o, ...b }), JSON.stringify(b));
  const r = reactiveCheck({ Wa: 1000, Wri: 150, Wrc: 100, ind: null, cap: null });
  assert.equal(r.okInd, null); assert.equal(r.okCap, null);
});

test('Iz: olanaksız düşük ortam sıcaklığı en iyimser katsayıyı vermez', () => {
  assert.deepEqual(izCorrected(16, { method: 'C', ambient: -500 }).izMiss, ['ambient']);
  assert.deepEqual(izCorrected(16, { method: 'D1', ground: -500 }).izMiss, ['ground']);
  assert.equal(izCorrected(16, { method: 'C', ambient: -30 }).izUnk, false);
});

const tasarim = (ek = {}) => ({ module: { ...MOD, ...ek.module }, inverter: { ...INV, ...ek.inverter }, site: { ...SITE, ...ek.site }, opts: ek.opts, config: { ns: 18, np: 2, nInv: 1, ...ek.config } });

test('FV string: etkisiz bırakan sınır değerleri, olanaksız MPPT sayısı ve ters akım çarpanı', () => {
  assert.equal(checkDesign(tasarim()).ok, true);
  for (const ek of [{ inverter: { nMppt: 1e9 } }, { inverter: { Vdc_max_V: 1e9 } }, { inverter: { Isc_max_mppt_A: 1e9 } }, { inverter: { inputsPerMppt: [2, 1e9] } }, { module: { VsysMax_V: 1e9 } }, { site: { TambMax: 1e9 } }]) {
    const r = checkDesign(tasarim(ek)); assert.equal(r.ok, false, JSON.stringify(ek)); assert.match(r.errors.join(), /olanaksız büyük/);
  }
  for (const [v, b] of [[1e9, 1], [0, 1], [1.35, 1.35], ['', 1]]) assert.equal(normalizeDesign({ opts: { revFactor: v } }).opts.revFactor, b);
});

test('DC / AC kablo: 20’den çok devreli demet, %100 üstü sınır, ortamdan soğuk iletken, olanaksız cos φ', () => {
  const o = { Ireq: 20, Iop: 16, L: 30, U: 740, vdLimit: 1, S: 6, Tamb: 60, group: 1 };
  const tam = sizeCable(o); assert.equal(tam.ok, true);
  assert.equal(sizeCable({ ...o, group: 25 }).okIz, null); assert.notEqual(sizeCable({ ...o, group: 20, groupMode: 'bunch' }).okIz, null);
  assert.equal(sizeCable({ ...o, vdLimit: 1e9 }).okVd, null);
  yakin(sizeCable({ ...o, Tcond: -200 }).drop.pct, sizeCable({ ...o, Tcond: 60 }).drop.pct);
  const ac = { ...normalizeElec({}).ac, S: 16, L: 28 }, inv = { Iac_max_A: 72.2, Vac_V: 400, Pac_nom_W: 50000 };
  assert.ok(acSide(inv, 1, ac).vd > 1);
  for (const cosphi of [0, -1, 85]) assert.equal(acSide(inv, 1, { ...ac, cosphi }).vd, null, String(cosphi));
  assert.ok(acSide(inv, 1, { ...ac, group: 25 }).gap.length);
});

test('GESDC: harici yük ayırıcının yalnız biri (Ue ya da Ie) girilmişse öteki denetlenmiş sayılmaz', () => {
  const kod = (sw) => analyzePvElec(tasarim(), { sw: { integrated: false, ...sw } }, { sit: { lps: false } }).checks.filter((k) => k.code === 'PVE.SW.DATA').map((k) => k.ok);
  assert.deepEqual(kod({ Ue: 1100, Ie: 50 }), []);
  for (const sw of [{ Ue: 1100 }, { Ie: 50 }, {}, { Ue: 1e9, Ie: 50 }]) assert.deepEqual([...new Set(kod(sw))], [null], JSON.stringify(sw));
});

test('aydınlatma: olanaksız yol genişliği ve armatür adedi belleği doldurmaz, hata verir', () => {
  assert.throws(() => routeSamples([[0, 0], [12, 0]], 1e9), /olanaksız büyük/);
  assert.equal(routeSamples([[0, 0], [12, 0]], 5).n, 3);
  const o = { ring: [0, 0, 10, 0, 10, 6, 0, 6], toM: 1, H: 3, wp: 0.85, susp: 0, E: 500, phi: 4000, P: 36, UF: 0.6, MF: 0.8 };
  assert.equal(lumenCalc(o).N, 16); // 500·60 / (4000·0,6·0,8) = 15,6
  assert.equal(lumenCalc({ ...o, E: 1e9 }).N, null);
});

// ---- Hesap sekmesi (sahte DOM)
const duz = (k) => k.flat().filter((x) => x != null && x !== '');
const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, value: attrs?.value ?? '', kids: duz(kids), replaceChildren(...k) { this.kids = duz(k); }, append(...k) { this.kids.push(...duz(k)); } });
const gez = (n, fn) => { if (n && typeof n === 'object') { fn(n); for (const k of n.kids) gez(k, fn); } };
const yazi = (n) => (typeof n === 'object' ? n.kids.map(yazi).join('') : String(n));
/** alan: { 'etiket': değer | [değer, …] } (aynı satırdaki alanlar sırayla) → {res, cls} */
function hesap(tur, alan = {}) {
  const box = node('div'), once = getHost();
  setHost({ h: node, $: () => box, fmt: (v, d = 2) => String(+(+v).toFixed(d)), toast() {}, app: { selBox: () => null }, editor: {}, modelDoc: null });
  try {
    globalThis.document ??= undefined;
    showCalcKind(tur); renderCalc();
    let grid; gez(box, (n) => { if (n.attrs.class === 'prop-grid') grid = n; });
    const eski = [];
    for (const [ad, v] of Object.entries(alan)) {
      const i = grid.kids.findIndex((n) => n.tag === 'label' && yazi(n) === ad); assert.ok(i >= 0, ad);
      const el = []; gez(grid.kids[i + 1], (n) => { if (n.tag === 'input' || n.tag === 'select') el.push(n); });
      [].concat(v).forEach((x, j) => { const cb = el[j].attrs.oninput || el[j].attrs.onchange; eski.push([cb, el[j].tag === 'select' ? '0' : el[j].value]); cb({ target: { value: String(x) } }); });
    }
    const cls = []; let res = '';
    gez(box, (n) => { if (n.attrs.class === 'result') { res = yazi(n); gez(n, (k) => { if (k.attrs.class === 'ok' || k.attrs.class === 'bad') cls.push(k.attrs.class); }); } });
    for (const [cb, v] of eski.reverse()) cb({ target: { value: v } });
    return { res, cls };
  } finally { setHost(once); }
}

test('Hesap sekmesi: olanaksız büyüklükte yeşil yok, tam girdide yargı aynı', () => {
  const vd = { 'Sınır [%]': 5 };
  assert.deepEqual(hesap('vd', vd).cls, ['ok']); assert.match(hesap('vd', vd).res, /ΔU = 5\.63 V/);
  for (const o of [{ 'Gerilim U [V]': 1e9 }, { 'Paralel kablo': 1e9 }, { 'Sınır [%]': 1e9 }]) { const r = hesap('vd', { ...vd, ...o }); assert.deepEqual(r.cls, [], JSON.stringify(o)); assert.match(r.res, /KONTROL EDİLEMEDİ/); }
  assert.deepEqual(hesap('iz', { 'Hava sıcaklığı [°C] (A–F)': -500 }).cls, []);
  assert.deepEqual(hesap('therm', { 'Seçilen kesit S [mm²]': 1e9 }).cls, []);
  assert.deepEqual(hesap('earth', { 'Hedef R [Ω]': 1e9 }).cls, []);
  const sinir = 'Reaktif sınır endüktif / kapasitif [%] (EPDK — doğrulayın)', olcum = { 'Ölçülen enerji: aktif kWh / endüktif kVArh / kapasitif kVArh': [1000, 150, 100] };
  assert.deepEqual(hesap('comp', olcum).cls, ['bad', 'ok', 'ok']); // tan(acos 0,98) = %20,3 > %20
  for (const v of ['', 0, 1e9]) { const r = hesap('comp', { ...olcum, [sinir]: [v, v] }); assert.deepEqual(r.cls, [], String(v)); assert.match(r.res, /KONTROL EDİLEMEDİ.*Reaktif sınır/); }
  const re = { 'Reaktör oranı p': '7', 'Şebeke Un / kond. anma Ur [V]': [400, 440] };
  assert.match(hesap('comp', re).res, /430\.1 V ≤ Ur 440 V/);
  assert.doesNotMatch(hesap('comp', { ...re, 'Şebeke Un / kond. anma Ur [V]': ['', 440] }).res, /≤ Ur/);
});
