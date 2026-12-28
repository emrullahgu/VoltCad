// Elektrik hesaplarında üç sonuçlu yargı: uygun / uygun değil / kontrol edilemedi.
// Eksik, boş ya da olanaksız girdi "uygun" sayılamaz; tam ve geçerli girdinin sayısı ve yargısı değişmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, examplePanel, computePanel, computeProject, rowIssues, rowStatus, panelStatus, panelCsv, rowLimits, setPanelNet } from '../src/panel.js';
import { evaluate } from '../src/rules.js';
import { izCorrected } from '../src/ampacity.js';
import { reactiveCheck } from '../src/compensation.js';
import { dimensionProject, dimensionPack } from '../src/net/dimension.js';
import { cableSize } from '../src/agent/tools/elec-size.js';
import { panelSchedule } from '../src/agent/tools/elec-panel.js';
import { runArcStudy, DEFAULT_STATE, normalizeBusCfg, normalizeState, protectionTime } from '../src/arcflash/study.js';
import { worstCaseBlock } from '../src/arcflash/labels.js';
import { dguvAssess } from '../src/arcflash/dguv.js';
import { riskR1, protectionSelection, sampleInput } from '../src/lightning/risk.js';
import { buswayCheck, SAMPLE_TYPES } from '../src/net/busway.js';
import { electricalReport } from '../src/elreport.js';
import { overall, judge, given, uncheckedText } from '../src/verdict.js';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { setHost, getHost } from '../src/ext-api.js';
import { showCalcKind, renderCalc } from '../src/ui/calc-panel.js';
import { newDevice } from '../src/mvprot.js';
import { hasPdftotext, tmpFile } from './_env.js';

const dv = (o = {}) => ({ no: '1', desc: 'Priz', kind: 'priz', phase: 'L1', P: 2, cos: 0.9, L: 20, cable: 'NYM 3x2,5', S: 2.5, mat: 'Cu', curve: 'B', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A', ...o });
const pano = (c, o = {}) => ({ ...newPanel(), feeder: { cable: 'NYY 5x16', L: 30, S: 16, mat: 'Cu' }, name: 'P1', supply: 'trafo', Ze: 0.2, Ik3: 5, Icn: 6, circuits: [].concat(c), ...o });
const satir = (c, o) => { const p = pano(c, o), res = computeProject([p]).get(p.name), row = res.rows[0]; return { p, res, row, st: rowStatus(p, row), issues: rowIssues(p, row) }; };
const codes = (p) => evaluate({ doc: null, project: { list: [p] } }, { packs: ['panel'] }).findings.map((f) => `${f.code}:${f.severity}`);
const near = (a, b, r = 1e-9) => assert.ok(Math.abs(a - b) <= Math.abs(b) * r, `${a} ≈ ${b}`);

test('ortak yargı: hiç denetim yoksa ya da biri yapılamadıysa "uygun" değil', () => {
  assert.equal(overall([]), null); assert.equal(overall([true, null]), null); assert.equal(overall([null, false]), false); assert.equal(overall([true, true]), true);
  assert.equal(judge(true, true), null); assert.equal(judge(false, true), false);
  for (const v of ['', ' ', null, undefined, NaN, Infinity, 'x']) assert.equal(given(v), false, String(v));
  assert.equal(given(0), true); assert.match(uncheckedText(['L']), /KONTROL EDİLEMEDİ.*L/);
});

test('yeni pano boş açılır, besleme türü sayaçtan sonra (Σ%e 1,5); örnek devreler yalnız açık istekle', () => {
  const p = newPanel();
  assert.deepEqual(p.circuits, []); assert.equal(p.supply, 'sayac');
  assert.equal(p.feeder.L, ''); // girilmemiş besleme boyu 30 m sayılmaz: Σ%e "kontrol edilemedi"
  assert.notEqual(panelStatus(p, computePanel({ ...p, circuits: [dv()] })).status, 'ok');
  assert.equal(panelStatus(p, computePanel(p)).status, 'empty');
  assert.ok(examplePanel().circuits.length > 0);
  // kayıtlı projenin besleme türü değişmez
  const row = { ...dv(), kind: 'diger' };
  const kayit = (supply) => JSON.parse(JSON.stringify({ ...pano(row), supply }));
  assert.equal(rowLimits(kayit('trafo'), row).limT, 8); assert.equal(rowLimits(kayit(''), row).limT, null); // eski dosya: alan yok / boş → sınır yok, değişmez
  assert.equal(rowLimits(newPanel(), dv()).limT, 1.5);
});

test('tam ve geçerli girdi: sayılar ve yargı aynen kalır', () => {
  const { row, st, p, res } = satir(dv());
  near(row.I, 2000 / (230 * 0.9)); assert.equal(st, 'ok'); assert.equal(row.loop.okAny, true);
  assert.equal(panelStatus(p, res).status, 'ok');
});

test('eksik hat boyu, güç, cos φ: satır "kontrol edilemedi", eksik girdinin adıyla', () => {
  for (const [o, re] of [[{ L: '' }, /boy/i], [{ L: 0 }, /boy/i], [{ P: '' }, /güç/], [{ cos: '' }, /cos/], [{ cos: 85 }, /cos/], [{ cos: 0 }, /cos/]]) {
    const { st, issues, p, res, row } = satir(dv(o));
    assert.equal(st, 'unchecked', JSON.stringify(o));
    assert.ok(issues.some((i) => i.unk && re.test(i.text)), JSON.stringify(issues));
    assert.equal(panelStatus(p, res).status, 'unchecked');
    const csv = panelCsv(p, [p]);
    assert.match(csv, /KONTROL EDİLEMEDİ/i); assert.doesNotMatch(csv.split('\n')[1], /"Uygun"/); if ('L' in o) assert.doesNotMatch(csv, /UYGUN \(MCB\)/);
    if (!('L' in o)) assert.equal(row.I, null);
  }
  // eksik girdi varken bile kesin uygunsuzluk uygunsuz kalır: In 32 A > Iz'
  assert.equal(satir(dv({ In: 40, L: '' })).st, 'bad');
});

test('Ze boş ya da 0: otomatik kesme kontrol edilemedi; tali panoda hat hesabı', () => {
  for (const Ze of ['', 0, -1]) {
    const { row, p } = satir(dv(), { Ze });
    assert.ok(!row.loop, String(Ze)); assert.ok(codes(p).some((c) => c.startsWith('PNL.LOOPUNK:unchecked')), codes(p).join());
  }
});

test('TT: KAK için RA·IΔn ≤ 50 V; TN kuralı uygulanmaz', () => {
  const tt = (o, c = {}) => satir(dv(c), { sys: 'TT', ...o });
  assert.equal(tt({ Ra: 100 }).row.loop.okAny, true); // 100·0,03 = 3 V
  const kotu = tt({ Ra: 2000 }); // 60 V > 50 V; TN ölçütü (≤ 230 V) uygun derdi
  assert.equal(kotu.row.loop.okAny, false); assert.equal(kotu.st, 'bad'); assert.match(kotu.issues.map((i) => i.text).join(), /50 V/);
  assert.ok(codes(tt({ Ra: '' }).p).some((c) => c.startsWith('PNL.LOOPUNK')));
  assert.notEqual(tt({ Ra: 100 }, { rcd: false }).row.loop?.okAny, true); // KAK yok
  // sistem çizimin ağ ayarından da gelir
  const geri = setPanelNet(() => ({ settings: { earthing: 'TT' } })); geri();
});

test('gömülü gruplama katsayısı eksik ve B.52.17 dışı devre sayısı: Iz yalnız üst sınır', () => {
  const g = satir(dv(), { method: 'D1', group: 4, kgBuried: '' });
  assert.equal(g.row.okIz, null); assert.equal(g.st, 'unchecked');
  assert.equal(satir(dv(), { method: 'D1', group: 4, kgBuried: 0.6 }).row.okIz !== null, true);
  assert.equal(izCorrected(2.5, { ins: 'PVC', method: 'C', loaded: 2, group: 21, groupMode: 'bunch' }).kgOut, true);
  assert.ok(!izCorrected(2.5, { ins: 'PVC', method: 'C', loaded: 2, group: 20, groupMode: 'bunch' }).kgOut);
});

test('kesme kapasitesi: amper olarak girilen Icn (6000) uygun sayılmaz; Ik3 yoksa denetlenemedi', () => {
  assert.ok(codes(pano(dv(), { Icn: 6000 })).some((c) => c.startsWith('PNL.ICNUNK:unchecked')));
  assert.ok(codes(pano(dv(), { Ik3: '' })).some((c) => c.startsWith('PNL.ICNUNK:unchecked')));
  assert.ok(codes(pano(dv(), { Ik3: 9 })).some((c) => c.startsWith('PNL.ICN:error')));
  assert.equal(panelSchedule({ list: [pano(dv(), { Icn: 6000 })] }, { panel: 'P1' }).panel.icn_ok, null);
  assert.equal(panelSchedule({ list: [pano(dv())] }, { panel: 'P1' }).panel.icn_ok, true);
});

test('ajan pano çizelgesi: eksik girdili satır verdict = unchecked, sayaçta ayrı', () => {
  const out = panelSchedule({ list: [pano([dv(), dv({ no: '2', L: '' })])] }, { panel: 'P1' });
  assert.deepEqual(out.rows.map((r) => r.verdict), ['ok', 'unchecked']);
  assert.notEqual(out.rows[1].ads_ok, true);
  assert.match(JSON.stringify(out), /1 devrede en az bir koşul kontrol edilemedi/);
});

test('elec_cable_size: otomatik kesme önerisi kendi denetimiyle çelişmez (reaktans dahil)', () => {
  let sinanan = 0;
  for (const L of [150, 450, 550, 575, 650]) {
    const out = cableSize({ I_A: 90, phase: '3F', L_m: L, cos_phi: 0.9, In_A: 100, curve: 'C', Ze_ohm: 0.02, vd_limit_pct: 20 });
    const rec = out.check_recommended;
    if (rec?.loop?.ok === false) assert.match(JSON.stringify(out), /Otomatik kesme .*sağlan(a)?mıyor/i, `L=${L}`);
    else sinanan++;
  }
  assert.ok(sinanan > 0);
});

test('boyutlandırma: eksik boy, güç, cos φ ve kg → ölçütler unchecked, kesit değişmez', () => {
  const D = (c, o) => dimensionProject({ list: [pano(c, o)] }, { sc: () => null }).rows[0];
  const L0 = D(dv({ L: '' })); assert.equal(L0.criteria.c3.status, 'unchecked'); assert.equal(L0.criteria.c4.status, 'unchecked'); assert.equal(L0.changed, false);
  for (const o of [{ P: '' }, { cos: '' }]) { const r = D(dv({ ...o, In: 0 })); assert.equal(r.criteria.c1.status, 'unchecked'); assert.equal(r.criteria.c4.status, 'unchecked'); assert.notEqual(r.status, 'ok'); assert.equal(r.changed, false); }
  assert.equal(D(dv(), { method: 'D1', group: 4, kgBuried: '' }).criteria.c1.status, 'unchecked');
  const tam = D(dv()); assert.notEqual(tam.criteria.c1.status, 'unchecked'); assert.equal(tam.criteria.c4.status, 'ok');
  const f = dimensionPack().rules[0].check(null, { project: { list: [pano(dv({ L: '' }))] } });
  assert.ok(f.some((x) => x.code === 'DIM.UNK' && x.severity === 'unchecked'));
});

test('boyutlandırma ölçüt 4: Σ%e en yüklü faza göre (dengesiz besleme)', () => {
  const ana = pano([], { name: 'ANA', supply: 'sayac' });
  const tali = pano([dv({ P: 6, cos: 1, L: 8, S: 6, In: 32, cable: 'NYM 3x6' })], { name: 'T', parent: 'ANA', Ze: '', supply: '', feeder: { cable: 'NYY 5x6', L: 25, S: 6, mat: 'Cu' } });
  const P = { list: [ana, tali] }, m = computeProject(P.list).get('T');
  const r = dimensionProject(P, { checkOnly: true, sc: () => null }).rows.find((x) => x.pano === 'T' && !x.virtual);
  near(r.criteria.c4.cum, m.rows[0].cumMax); assert.ok(m.rows[0].cumMax > m.rows[0].cum + 0.1);
});

test('reaktif oran: eksik okuma 0 sayılmaz', () => {
  const r = reactiveCheck({ Wa: 1000, Wri: '', Wrc: 100, ind: 20, cap: 15 });
  assert.equal(r.okInd, null); assert.equal(r.okCap, true);
  const e = reactiveCheck({ Wa: 1000, Wri: 150, Wrc: '', ind: 20, cap: 15 });
  assert.equal(e.okInd, true); assert.equal(e.okCap, null);
});

test('hesap raporu: eksik boyda genel sonuç uygun değil; TT panoda TN yazmaz', { skip: !hasPdftotext() }, async () => {
  const metin = async (p) => { const f = tmpFile('hesap-elektrik.pdf'); writeFileSync(f, await electricalReport([p])); return execFileSync('pdftotext', ['-enc', 'UTF-8', '-layout', f, '-']).toString().replace(/\s+/g, ' '); };
  const HEPSI = /Tüm panolar ve devreler için/;
  const ana = { mainIn: 25 }; // önerilen 10 A, 16 A'lik çıkıştan küçük kalır: o ayrı ve gerçek bir uygunsuzluktur (rules/panel-level.js mainCbText)
  assert.match(await metin(pano(dv(), ana)), HEPSI);
  const eksik = await metin(pano(dv({ L: '' }), ana));
  assert.doesNotMatch(eksik, HEPSI); assert.match(eksik, /kontrol edilemedi/i);
  const tt = await metin(pano(dv(), { ...ana, sys: 'TT', Ra: 2000 }));
  assert.match(tt, /TT sistemi/); assert.doesNotMatch(tt, /TN sistemi/); assert.doesNotMatch(tt, HEPSI);
});

test('ark: OG rölesinde kesici süresi yoksa süre belirsiz, etiket engellenir', () => {
  const role = newDevice('relay', 1); Object.assign(role, { id: 'r1', U: 10 }); role.ph.I1.on = false; role.ph.I2 = { on: true, Is: 500, t: 0.05 };
  const cfg = (o) => normalizeBusCfg({ prot: { src: 'mvprot', id: 'r1', ...o } }, 10000);
  const bos = protectionTime(cfg({}), 12000, { mv: [role], Un_V: 10000 });
  assert.equal(bos.t_s, null);
  const st = DEFAULT_STATE();
  st.buses.B = { ...cfg({}), name: 'B', Un_V: 10000, Ibf_kA: 12, config: 'VCB', G: 152, D: 914, H: 1143, W: 762, Dp: 762 };
  const R = runArcStudy({ state: st, mv: [role] });
  assert.ok(R.issues.some((i) => i.code === 'ARC.NOTIME')); assert.ok(worstCaseBlock(R.buses[0]));
});

test('DGUV-I 203-077: düzey = W_LP·(a/300)²·kT; eski ayarlardaki ters kT kullanılmaz', () => {
  const d = (o) => dguvAssess({ Un_V: 400, Ik3_kA: 10, tk_s: 0.1, a_mm: 300, RX: 0.2, ...o });
  const w = (r, k) => r.classes.find((c) => c.key === k).W_LBaeq_kJ;
  near(w(d({ kT: 1.5 }), 'APC2'), 480); near(w(d({ kT: 1.5 }), 'APC1'), 252); near(w(d({ kT: 1, a_mm: 500 }), 'APC1'), 466.67, 1e-4);
  assert.equal(d({}).kT, 1); assert.equal(d({ kT: 1.5 }).pick, 'APC2'); // 264 kJ
  assert.ok(d({ a_mm: 250 }).warnings.some((x) => /300 mm/.test(x)));
  const st = normalizeState({ settings: { dguvSettings: { classes: [{ key: 'APC1', label: 'a', W_LP_kJ: 158 }], a_test_mm: 300, kOpen: 2, kBox: 1.5, kT: 1.5, kPa: 0.29, kPb: 0.17 } }, buses: { x: { dguv: { kT: 2.4 } } } });
  assert.equal(st.settings.dguvSettings.kT, 1); assert.equal(st.buses.x.dguv.kT, ''); assert.equal(st.buses.x.dguv.kTold, 2.4);
});

test('yıldırım riski: kişi sayısı boş bölge riski sıfırlamaz', () => {
  const inp = sampleInput(); const tam = riskR1(inp); assert.equal(tam.ok, true);
  const bos = sampleInput(); bos.zones[0].nz = '';
  const r = protectionSelection(bos);
  if (bos.zones.length === 1) { near(r.base.R1, tam.R1); assert.equal(r.base.tolerable, tam.tolerable); } else assert.equal(r.ok, false);
  const iki = sampleInput(); iki.zones = [{ ...iki.zones[0] }, { ...iki.zones[0], name: 'Z2', nz: '' }];
  assert.equal(protectionSelection(iki).ok, false);
  const eksik = sampleInput(); eksik.zones[0].nz = 0;
  assert.equal(protectionSelection(eksik).ok, false); // toplam 0 < nt
});

test('bara kanalı: yapılamayan zorunlu denetim genel sonucu "uygun" yapmaz', () => {
  const bw = SAMPLE_TYPES[0];
  const bos = buswayCheck({ bw, L: 10 }); assert.equal(bos.ok, true); assert.equal(bos.pass, null); assert.ok(bos.missing.includes('Ib'));
  const tam = buswayCheck({ bw: { ...bw, Icw: 30, tcw: 1, Ipk: 63 }, L: 10, Ib: bw.In * 0.5, IkStart: 10, ipStart: 17 });
  assert.equal(tam.pass, true, JSON.stringify(tam.checks)); assert.deepEqual(tam.missing, []);
  assert.equal(buswayCheck({ bw, L: 10, Ib: bw.In * 3 }).pass, false);
});

// ---------------------------------------------------------------- Hesap sekmesi (sahte DOM)
function node(tag, attrs, ...kids) {
  const flat = (k) => k.flat().filter((x) => x != null && x !== '');
  return { tag, attrs: attrs || {}, value: attrs?.value ?? '', kids: flat(kids), replaceChildren(...k) { this.kids = flat(k); }, append(...k) { this.kids.push(...flat(k)); } };
}
const walk = (n, fn) => { if (n && typeof n === 'object') { fn(n); for (const k of n.kids) walk(k, fn); } };
const text = (n) => (typeof n === 'object' ? n.kids.map(text).join('') : String(n));
/** Türü açar, etiketli alanları değiştirir → {sonuç metni, yargı sınıfları, düğmeler} */
function hesap(tur, alan = {}) {
  const box = node('div'), once = getHost();
  setHost({ h: node, $: () => box, fmt: (v, d = 2) => String(+(+v).toFixed(d)), toast() {}, app: { selBox: () => null }, editor: {}, modelDoc: null });
  try {
    globalThis.document ??= undefined;
    showCalcKind(tur); renderCalc();
    const all = []; walk(box, (n) => all.push(n));
    const eski = [];
    for (const [ad, v] of Object.entries(alan)) {
      const g = all.find((n) => n.tag === 'label' && text(n) === ad); assert.ok(g, ad);
      const par = all.find((n) => n.kids.includes(g)); let el = par.kids[par.kids.indexOf(g) + 1]; if (el.tag !== 'input') walk(el, (n) => { if (n.tag === 'input' && el.tag !== 'input') el = n; });
      eski.push([el, el.value]); el.attrs.oninput({ target: { value: String(v) } });
    }
    const cls = [], btn = []; let res = '';
    walk(box, (n) => { if (n.attrs.class === 'result') { res = text(n); walk(n, (k) => { if (k.attrs.class === 'ok' || k.attrs.class === 'bad') cls.push(k.attrs.class); }); } if (n.tag === 'button') btn.push(!!n.disabled); });
    for (const [el, v] of eski) el.attrs.oninput({ target: { value: v } });
    return { res, cls, btn };
  } finally { setHost(once); }
}

test('Hesap sekmesi: eksik girdide yeşil yok, adıyla "kontrol edilemedi"; tam girdide yargı aynı', () => {
  assert.match(hesap('vd').res, /UYGUN/); assert.equal(hesap('vd').cls.length, 1);
  for (const [k, v] of [['Uzunluk L [m]', ''], ['Güç P [kW]', ''], ['cos φ', ''], ['cos φ', 85], ['Sınır [%]', '']]) { const r = hesap('vd', { [k]: v }); assert.match(r.res, /KONTROL EDİLEMEDİ/, k); assert.deepEqual(r.cls, [], k); }
  assert.ok(hesap('vd', { 'Uzunluk L [m]': '' }).btn.includes(true), 'çizime yazma kapalı');
  assert.equal(hesap('iz').cls.length, 1);
  assert.deepEqual(hesap('iz', { 'Koruma In [A]': '' }).cls, []);
  assert.equal(hesap('therm').cls.length, 1);
  for (const [k, v] of [['Kısa devre akımı I [kA]', ''], ['Açma süresi t [s]', ''], ['Açma süresi t [s]', 6]]) { const r = hesap('therm', { [k]: v }); assert.match(r.res, /KONTROL EDİLEMEDİ/); assert.deepEqual(r.cls, []); }
  assert.equal(hesap('earth').cls.length, 2);
  assert.equal(hesap('earth', { 'Toprak özdirenci ρ [Ω·m]': '' }).cls.length, 0);
});

test('geçersiz yazılmış ikincil girdi (x′, PE, IΔn, eğri, gerilim, düzeltme katsayısı) "uygun" vermez', () => {
  // K eğrisi artık 14,4·In (üretici belgelerindeki en yüksek değer) ile denetlenir ve uyarı verir: tests/d6-katalog.test.js
  for (const o of [{ x: -1 }, { x: 'abc' }, { Spe: -2.5 }, { curve: 'Q' }, { curve: '' }]) assert.notEqual(satir(dv(o)).st, 'ok', JSON.stringify(o));
  for (const o of [{ x: -1 }, { U1: 1e6 }, { U1: '' }, { ambient: '' }, { ambient: 'abc' }, { group: '' }, { group: -1 }]) assert.notEqual(satir(dv(), o).st, 'ok', JSON.stringify(o));
  for (const rcdIdn of ['', -30]) assert.equal(satir(dv({ rcdIdn }), { sys: 'TT', Ra: 20, Ze: '' }).st, 'unchecked', String(rcdIdn));
  const gom = { method: 'D1', group: 3, kgBuried: 0.7, ksoil: 1.1 };
  assert.equal(satir(dv(), gom).st, 'ok');
  for (const o of [{ kgBuried: 70 }, { kgBuried: -1 }, { ksoil: 25 }]) assert.equal(satir(dv(), { ...gom, ...o }).st, 'unchecked', JSON.stringify(o));
  assert.deepEqual(izCorrected(16, { method: 'C', ambient: '', group: '' }).izMiss, ['ambient', 'group']);
  assert.deepEqual(izCorrected(16, { method: 'C' }).izMiss, []); // alanı hiç olmayan eski kayıt: tablo referansı
});

test('üst panodan türetilen Ze: besleme kesiti ya da boyu eksikse alt pano "uygun" değil', () => {
  const kur = (f) => {
    const ana = { ...pano([]), name: 'ANA' }, alt = { ...pano(dv()), parent: 'ANA', supply: '', Ze: '', feeder: { cable: 'NYY 4x10', L: 5, S: 10, mat: 'Cu', ...f } };
    return panelStatus(alt, computeProject([ana, alt]).get('P1')).status;
  };
  assert.equal(kur({}), 'ok');
  for (const f of [{ L: '' }, { L: -5 }, { S: '' }, { S: 0 }, { Spe: -10 }]) assert.notEqual(kur(f), 'ok', JSON.stringify(f));
});

test('boyutlandırma: aynı eksik girdilerde ölçüt "kontrol edilemedi"', () => {
  const D = (c, o = {}) => dimensionProject({ list: [pano(dv(c), o)] }, { sc: () => null }).rows[0].criteria;
  assert.deepEqual([D().c1.status, D().c3.status, D().c4.status], ['ok', 'ok', 'ok']);
  for (const [k, c, o] of [['c1', {}, { ambient: '' }], ['c1', {}, { group: '' }], ['c3', { x: -1 }, {}], ['c4', { x: -1 }, {}], ['c3', { curve: '' }, {}], ['c3', {}, { U1: '' }], ['c3', { rcdIdn: '' }, { sys: 'TT', Ra: 20, Ze: '' }]]) assert.equal(D(c, o)[k].status, 'unchecked', JSON.stringify([k, c, o]));
});

test('DGUV: kT 1–2,4 dışında hesap yok; a < 300 mm iken "yeterli" denmez, aşılan enerji yine yetersiz', () => {
  const d = (o) => dguvAssess({ Un_V: 400, Ik3_kA: 10, tk_s: 0.1, a_mm: 300, RX: 0.2, ...o });
  for (const kT of [24, 0.5, -1, NaN]) assert.equal(d({ kT }).ok, false, String(kT));
  assert.equal(d({ kT: 2.4 }).ok, true); assert.equal(d({ kT: null }).kT, 1);
  assert.ok(d().classes.some((c) => c.pass === true));
  const yakin = d({ a_mm: 290 });
  assert.ok(yakin.classes.every((c) => c.pass !== true)); assert.equal(yakin.pick, null); assert.ok(yakin.classes.some((c) => c.pass === null));
  assert.ok(d({ a_mm: 290, tk_s: 10 }).classes.every((c) => c.pass === false));
});

test('yıldırım: yarım komşu yapı ve V yazılmış UW hesaplanmaz; hat tanımlanmamışsa yazılır', () => {
  const inp = (f) => { const x = sampleInput(); f(x); return riskR1(x); };
  assert.equal(inp(() => {}).ok, true);
  assert.equal(inp((x) => { x.lines[0].adj = { L: 20, W: '', H: 10, cd: 'isolated' }; }).ok, false);
  assert.equal(inp((x) => { x.lines[0].adj = { L: '', W: '', H: '', cd: 'isolated' }; }).ok, true);
  assert.equal(inp((x) => { x.lines[0].UW = 2500; }).ok, false); assert.equal(inp((x) => { x.zones[0].UW = 2500; }).ok, false);
  const once = inp(() => {}).warnings.length; assert.equal(inp((x) => { x.lines = []; }).warnings.length, once + 1);
});

test('bara kanalı: sıfır ya da eksi akım denetlenmiş sayılmaz', () => {
  for (const Ib of [0, -5, '', null]) { const c = buswayCheck({ bw: SAMPLE_TYPES[0], L: 10, Ib, IkStart: 5, ipStart: 8 }); assert.equal(c.rating.ok, null, String(Ib)); assert.notEqual(c.pass, true); }
});

test('besleme boyu girilmemiş panoda çıktı %e = 0 yazmaz', () => {
  const p = pano(dv(), { feeder: { cable: 'NYY 5x16', L: '', S: 16, mat: 'Cu' } });
  assert.match(panelCsv(p, [p]), /"Kaynaktan Σ%e \(pano girişi\)";"—"/);
  assert.notEqual(panelStatus(p, computeProject([p]).get('P1')).status, 'ok');
});
