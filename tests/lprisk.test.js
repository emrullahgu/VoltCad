// IEC 62305-2 yıldırım risk analizi (src/lightning/risk.js), FV SPD'ye aktarım (src/pv/spd.js), kural paketi ve arayüz kayıtları.
// Çözümlü örnekler: girdiler bu dosyadadır; beklenen değerler aşağıda adım adım EL HESABIYLA yazılmıştır (standart metni gömülmez).
// Örnek A, standardın Ek E'sindeki kır evi örneğinin geometrisini (15 × 20 × 6 m, NG = 4, yalnız) kullanır — AD ≈ 2,58·10³ m²,
// ND ≈ 1,03·10⁻² 1/yıl; diğer girdiler bu dosyada tanımlanmıştır ve sonuçlar ±%2 ile el hesabına eşittir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  riskR1, protectionSelection, riskOutcome, sampleInput, collectionAreaD, collectionAreaM, pldOf, pliOf, uwIndex, fmtE, RT_DEFAULT,
} from '../src/lightning/risk.js';
import { lpsSituation, requiredDcSpdType } from '../src/pv/spd.js';
import { lpsFromProject } from '../src/pv/elecdesign.js';
import { earthLpFindings } from '../src/rules/earthlp.js';
import { registry, setHost } from '../src/ext-api.js';

const within = (a, b, tol = 0.02) => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${a} ≠ ${b} (±${tol * 100}%)`);

// ---------------- Örnek A: kır evi (tek bölge, iki hat, YKS yok) ----------------
const EXAMPLE_A = () => ({
  NG: 4, RT: 1e-5, special: false,
  structure: { L: 15, W: 20, H: 6, cd: 'isolated' },
  measures: { lps: 'none', peb: 'none' },
  nt: 4,
  zones: [{ name: 'Z1', nz: 4, tz: 8760, rt: 'agri', pta: 'none', ptu: 'none', rp: 'manual', rf: 'ord', hz: 'none', LT: 1e-2, LF: 'other', LO: 'none', spd: 'none', ks3: 'loop50', UW: 2.5 }],
  lines: [
    { name: 'Enerji', type: 'power', LL: 1000, ci: 'aerial', ce: 'rural', ct: 'lv', cld: 'aerial_unsh', shield: 'unsh', UW: 2.5 },
    { name: 'Haberleşme', type: 'telecom', LL: 1000, ci: 'buried', ce: 'rural', ct: 'lv', cld: 'buried_unsh', shield: 'unsh', UW: 1.5 },
  ],
});
// El hesabı:
//   AD = 15·20 + 2·18·35 + π·18² = 300 + 1260 + 1017,876 = 2577,876 m²;  ND = 4·2577,876·1·10⁻⁶ = 1,031150·10⁻²
//   LA = rt·LT = 10⁻²·10⁻² = 10⁻⁴;  LB = rp·rf·hz·LF = 0,5·10⁻²·1·10⁻² = 5·10⁻⁵
//   RA = ND·1·10⁻⁴ = 1,031150·10⁻⁶;  RB = ND·1·5·10⁻⁵ = 5,155752·10⁻⁷
//   enerji: NL = 4·(40·1000)·1·1·1·10⁻⁶ = 0,16;  haberleşme: NL = 4·40000·0,5·10⁻⁶ = 0,08;  PU = PV = 1
//   RU = (0,16 + 0,08)·10⁻⁴ = 2,4·10⁻⁵;  RV = 0,24·5·10⁻⁵ = 1,2·10⁻⁵
//   R1 = 1,031150·10⁻⁶ + 5,155752·10⁻⁷ + 2,4·10⁻⁵ + 1,2·10⁻⁵ = 3,754673·10⁻⁵ > 10⁻⁵
//   YKS IV + PEB 0,05: PA = PB = 0,2 → RA = 2,062301·10⁻⁷, RB = 1,031150·10⁻⁷; PU = PV = 0,05 → RU = 1,2·10⁻⁶, RV = 6·10⁻⁷
//   R1(IV) = 2,109345·10⁻⁶ ≤ 10⁻⁵ → önerilen sınıf IV
const A = { AD: 2577.876, ND: 1.031150e-2, RA: 1.031150e-6, RB: 5.155752e-7, RU: 2.4e-5, RV: 1.2e-5, R1: 3.754673e-5, R1IV: 2.109345e-6 };

test('örnek A: toplama alanı, olay sayısı ve RA, RB, RU, RV, R1 (±%2)', () => {
  const r = riskR1(EXAMPLE_A());
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  within(r.AD, A.AD); within(r.ND, A.ND);
  within(r.comp.RA, A.RA); within(r.comp.RB, A.RB); within(r.comp.RU, A.RU); within(r.comp.RV, A.RV);
  within(r.R1, A.R1);
  assert.equal(r.comp.RC, 0); assert.equal(r.comp.RM, 0); // LO = 0 ve "special" değil
  within(r.lines[0].NL, 0.16); within(r.lines[1].NL, 0.08); within(r.lines[0].NI, 16); within(r.lines[1].NI, 8);
  assert.equal(r.tolerable, false);
  within(r.RD + r.RI, r.R1);
});

test('örnek A: önlem seçimi YKS IV, R1(IV) ±%2; sonuç YK ve FV SPD\'ye aktarılır', () => {
  const s = protectionSelection(EXAMPLE_A());
  assert.equal(s.ok, true); assert.equal(s.required, true); assert.equal(s.cls, 'IV'); assert.equal(s.achieved, true);
  within(s.R1, A.R1IV);
  assert.match(s.text, /YKS sınıf IV/);
  const o = riskOutcome({ input: EXAMPLE_A() });
  assert.equal(o.cls, 'IV'); assert.equal(o.required, true); within(o.R1, A.R1);
  assert.equal(riskOutcome(null), null); assert.equal(riskOutcome({}), null);
  // FV SPD: YKS durumu bilinmiyorken risk YKS gerektiriyorsa YKS var → güvenli tarafta Tip 1
  const sit = lpsSituation({ risk: o });
  assert.equal(sit.lps, true); assert.equal(sit.cls, 'IV'); assert.match(sit.source, /62305-2/);
  assert.equal(requiredDcSpdType(sit).type, '1');
  // kullanıcının açık "YKS yok" seçimi önce gelir
  assert.equal(lpsSituation({ lps: false, risk: o }).lps, false);
  // ayırma mesafesi verisinde sınıf yoksa risk sınıfı kullanılır (IV → ki = 0,04)
  const sit2 = lpsSituation({ risk: o, sep: { kc: 0.44, km: 0.5, l: 10, dist: 2 } });
  within(sit2.s, 0.04 * (0.44 / 0.5) * 10); assert.equal(sit2.sepOk, true); assert.equal(requiredDcSpdType(sit2).type, '2');
  // proje üzerinden (GESDC lpsFromProject)
  const P = { ext: { lightning: { risk: { input: EXAMPLE_A() } } } };
  assert.equal(lpsFromProject(P, {}).lps, true);
  assert.equal(lpsFromProject({ ext: {} }, {}).lps, null); // eski davranış
});

test('kabul edilebilir durumda YKS gerekmez; mevcut YKS ile sınıf korunur', () => {
  const inp = EXAMPLE_A(); inp.lines = []; // hat yok → yalnız RA + RB
  const s = protectionSelection(inp);
  assert.equal(s.base.tolerable, true); assert.equal(s.required, false); assert.equal(s.cls, null);
  within(s.base.R1, A.RA + A.RB);
  inp.measures.lps = 'II';
  const s2 = protectionSelection(inp);
  assert.equal(s2.required, true); assert.equal(s2.cls, 'II');
  within(s2.base.comp.RB, A.ND * 0.05 * 5e-5);
});

// ---------------- Örnek B: patlama riski / hastane türü ("special"), RC, RM, RW, RZ ----------------
const EXAMPLE_B = () => ({
  NG: 2, special: true,
  structure: { L: 40, W: 20, H: 10, cd: 'same' },
  measures: { lps: 'III', peb: 'III-IV' },
  nt: 100,
  zones: [{ name: 'Z1', nz: 100, tz: 8760, rt: 'agri', pta: 'none', ptu: 'none', rp: 'auto', rf: 'ord', hz: 'avgpanic', LT: 1e-2, LF: 'hosp', LO: 'icu', spd: 'II', ks3: 'loop10', UW: 1.5, wm1: '', wm2: '' }],
  lines: [{ name: 'Enerji', type: 'power', LL: 500, ci: 'buried', ce: 'suburban', ct: 'lv', cld: 'buried_unsh', shield: 'unsh', UW: 2.5 }],
});
// El hesabı:
//   AD = 800 + 6·10·60 + 9π·100 = 7227,433;  ND = 2·7227,433·0,5·10⁻⁶ = 7,227433·10⁻³
//   AM = 2·500·60 + π·500² = 845398,16;  NM = 2·845398,16·10⁻⁶ = 1,690796
//   NL = 2·20000·0,5·0,5·10⁻⁶ = 0,01;  NI = 2·2·10⁶·0,25·10⁻⁶ = 1
//   LA = 10⁻⁴; LB = 0,2·10⁻²·5·0,1 = 10⁻³; LC = 10⁻²
//   RA = ND·0,1·10⁻⁴ = 7,227433·10⁻⁸;  RB = ND·0,1·10⁻³ = 7,227433·10⁻⁷;  RC = ND·0,02·10⁻² = 1,445487·10⁻⁶
//   PMS = (0,2/1,5)² = 0,0177778; PM = 0,02·PMS = 3,555556·10⁻⁴;  RM = NM·PM·10⁻² = 6,011719·10⁻⁶
//   RU = 0,01·0,05·10⁻⁴ = 5·10⁻⁸;  RV = 0,01·0,05·10⁻³ = 5·10⁻⁷;  RW = 0,01·0,02·10⁻² = 2·10⁻⁶;  RZ = 1·(0,02·0,3·1)·10⁻² = 6·10⁻⁵
//   R1 = 7,080241·10⁻⁵
const B = { ND: 7.227433e-3, NM: 1.690796, RA: 7.227433e-8, RB: 7.227433e-7, RC: 1.445487e-6, RM: 6.011719e-6, RU: 5e-8, RV: 5e-7, RW: 2e-6, RZ: 6e-5, R1: 7.080241e-5 };

test('örnek B: tüm bileşenler ve R1 (±%2); RC, RM, RW, RZ yalnız "special" ise R1\'e katılır', () => {
  const r = riskR1(EXAMPLE_B());
  assert.equal(r.ok, true);
  within(r.ND, B.ND); within(r.NM, B.NM);
  for (const k of ['RA', 'RB', 'RC', 'RM', 'RU', 'RV', 'RW', 'RZ']) within(r.comp[k], B[k]);
  within(r.R1, B.R1);
  within(r.zones[0].PMS, (0.2 / 1.5) ** 2);
  const inp = EXAMPLE_B(); inp.special = false; inp.zones[0].LO = 'none';
  within(riskR1(inp).R1, B.RA + B.RB + B.RU + B.RV);
  // g-tam19 bulgu 11: işaret boş ama LO > 0 → çelişki güvenli tarafta okunur, bileşenler yine katılır ve söylenir
  const inp2 = EXAMPLE_B(); inp2.special = false;
  const r2 = riskR1(inp2);
  within(r2.R1, B.R1);
  assert.ok(r2.warnings.some((w) => /LO > 0/.test(w)));
});

test('örnek B: sınıf I bile yetmez → ek önlem gerekir', () => {
  const s = protectionSelection(EXAMPLE_B());
  assert.equal(s.achieved, false); assert.equal(s.cls, 'I');
  // mevcut YKS III: daha zayıf sınıf (IV) denenmez / önerilmez
  assert.deepEqual(s.trials.map((t) => t.cls), ['III', 'II', 'I']);
  // sınıf I: PSPD = 0,01 → RZ = 1·0,01·0,3·10⁻² = 3·10⁻⁵
  within(s.trials[2].comp.RZ, 3e-5);
  assert.match(s.text, /ek önlemler/);
});

test('çok bölge, bitişik yapı ve hata/uyarılar', () => {
  const inp = EXAMPLE_A();
  inp.zones = [{ ...inp.zones[0], nz: 3 }, { ...inp.zones[0], name: 'Z2', nz: 1, tz: 4380 }];
  const r = riskR1(inp);
  // Z1 payı 3/4, Z2 payı 1/4·1/2 = 1/8 → RA toplam = ND·10⁻⁴·(0,75 + 0,125)
  within(r.comp.RA, A.ND * 1e-4 * 0.875);
  inp.lines[0].adj = { L: 10, W: 10, H: 5, cd: 'isolated' };
  const r2 = riskR1(inp);
  within(r2.lines[0].ADJ, collectionAreaD(10, 10, 5)); within(r2.lines[0].NDJ, 4 * collectionAreaD(10, 10, 5) * 1e-6);
  assert.ok(r2.comp.RU > r.comp.RU);
  assert.equal(riskR1({}).ok, false);
  assert.ok(riskR1({ ...EXAMPLE_A(), NG: 0 }).errors.some((e) => /NG/.test(e)));
  const w = riskR1({ ...EXAMPLE_A(), lines: [{ type: 'power' }] });
  assert.ok(w.warnings.some((x) => /LL = 1000/.test(x)));
});

test('katsayı yardımcıları: AD (çıkıntı), AM, PLD/PLI sütun seçimi, fmtE', () => {
  within(collectionAreaD(15, 20, 6, 30), 9 * Math.PI * 900); // çıkıntı alanı büyük
  within(collectionAreaM(10, 10), 2 * 500 * 20 + Math.PI * 250000);
  assert.equal(uwIndex(2), 1); assert.equal(uwIndex(0.5), 0); assert.equal(uwIndex(10), 4);
  assert.equal(pldOf('rs1', 4), 0.04); assert.equal(pldOf('unsh', 6), 1);
  assert.equal(pliOf('telecom', 1.5), 0.5); assert.equal(pliOf('power', 6), 0.1);
  assert.equal(fmtE(3.754673e-5), '3,75·10⁻⁵'); assert.equal(fmtE(3.754673e-5, 2, true), '3,75·10^-5');
  assert.equal(RT_DEFAULT.L1, 1e-5);
  assert.equal(riskR1(sampleInput()).ok, true); // kurgusal başlangıç verisi hesaplanabilir
});

test('kural paketi: LPR.RISK, LPR.CLASS, LPR.INPUT', () => {
  const P = { ext: { lightning: { cls: 'IV', risk: { input: EXAMPLE_A() } } } };
  let f = earthLpFindings(P);
  assert.ok(f.some((x) => x.code === 'LPR.RISK' && /R1 = 3,75·10⁻⁵/.test(x.message)), JSON.stringify(f));
  assert.ok(!f.some((x) => x.code === 'LPR.CLASS')); // IV gerekli, IV seçili
  // NG = 40 (10 kat): IV ve III yetmez, II gerekir (R1(II) = 0,103·(0,05·10⁻⁴ + 0,05·5·10⁻⁵) + 2,4·0,02·(10⁻⁴ + 5·10⁻⁵) ≈ 7,97·10⁻⁶)
  P.ext.lightning.risk.input.NG = 40;
  const s = protectionSelection(P.ext.lightning.risk.input);
  assert.equal(s.cls, 'II'); within(s.R1, 0.1031150 * (0.05 * 1e-4 + 0.05 * 5e-5) + 2.4 * 0.02 * (1e-4 + 5e-5));
  f = earthLpFindings(P);
  assert.ok(f.some((x) => x.code === 'LPR.CLASS' && /sınıf II/.test(x.message)), JSON.stringify(f));
  P.ext.lightning.risk.input = { NG: 0 };
  assert.ok(earthLpFindings(P).some((x) => x.code === 'LPR.INPUT'));
  assert.deepEqual(earthLpFindings({ ext: {} }), []);
});

test('arayüz kayıtları ve rapor bölümü (sahte host)', async () => {
  const before = registry.reportSections.length;
  const proj = { list: [], ext: {} };
  setHost({ project: () => proj, saveProject() {} });
  await import('../src/ext/earthlp.js');
  const c = registry.commands;
  assert.equal(c.YILDIRIMRISK, 'lprisk'); assert.equal(c.LPRISK, 'lprisk'); assert.equal(c.TOPRAKYONTEM, 'earthmethod'); assert.equal(c.EARTHMETHOD, 'earthmethod');
  assert.equal(typeof registry.actions.lprisk, 'function'); assert.equal(typeof registry.actions.earthmethod, 'function');
  assert.ok(registry.calcs.some((x) => x.key === 'lprisk'));
  const { getPack } = await import('../src/rules.js');
  assert.ok(getPack('earthlp'));
  // rapor: yalnız işaretliyse
  const section = registry.reportSections.find((fn, i) => i >= before && String(fn).includes('IEC 62305-2:2010 (insan'));
  assert.equal(typeof section, 'function');
  const rec = () => { const log = []; return { log, heading: (t) => log.push(['h', t]), para: (t) => log.push(['p', t]), kv: (p) => log.push(['kv', p]), table: (cols, rows) => log.push(['t', rows]), space() {} }; };
  let D = rec(); section(D, { issues: [] }); assert.equal(D.log.length, 0);
  proj.ext.lightning = { cls: 'III', risk: { input: EXAMPLE_A(), report: true } };
  const issues = [];
  D = rec(); section(D, { issues });
  assert.match(D.log[0][1], /IEC 62305-2/);
  const paras = D.log.filter((x) => x[0] === 'p').map((x) => x[1]);
  assert.ok(paras.some((t) => /^R1 = 3,75·10\^-5 > RT = 1·10\^-5/.test(t)), JSON.stringify(paras));
  assert.ok(paras.some((t) => /YKS sınıf IV/.test(t)));
  assert.ok(!paras.join(' ').match(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]/)); // PDF yazı tipinde üst simge yok
  assert.equal(issues.length, 1);
  // sınıf uygulama
  const ext = await import('../src/ext/earthlp.js');
  assert.equal(ext.applyRiskClass('II'), true); assert.equal(proj.ext.lightning.cls, 'II');
  assert.equal(ext.applyRiskClass('X'), false);
  setHost(null);
});
