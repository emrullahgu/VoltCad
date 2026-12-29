// rc.8 ikinci deneme (elektrik): pencere açmak rapora örnek hesap koymaz, eksik girdi olumlu sonuç vermez, rapor MESAJLAR'daki öbür hataları sayar,
// tali besleme her yerde aynı %e değerini yazar, numarasız devrenin adı vardır, yetersiz bütün Icn'ler ve doğru öneriler yazılır.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { setup, openDialog, openTab, change, settle, registry } from './_diyalog.js';
import { dcRead, reportSection as dcReport } from '../src/ext/dcsys.js';
import { defaultState } from '../src/dc/study.js';
import { computeProject, newPanel, panelCsv, panelEntities, riserEntities, setPanelNet, setPanelSc, rowPctText } from '../src/panel.js';
import { analyze, normalizeState as hmNorm, DEFAULTS as HM, harmonicsReport, summaryLines } from '../src/harmonics.js';
import { harmFindings } from '../src/rules/calcfind.js';
import { resultNodes } from '../src/ext/harmonics.js';
import { normalizeEx, combineRequirement, checkEquipment } from '../src/atex.js';
import { auditDrawing } from '../src/atex-zones.js';
import { atexFindings } from '../src/rules/atex.js';
import { electricalReport } from '../src/elreport.js';
import { errorsOutsideReport } from '../src/rules/openerr.js';
import { evaluate, createContext } from '../src/rules.js';
import { icnBadText, icnDevText } from '../src/rules/panel-level.js';
import { buswayFix } from '../src/rules/busbar.js';
import { dimensionProject } from '../src/net/dimension.js';
import { evaluatePair, groundText } from '../src/tcc/coord.js';
import { newTccDevice } from '../src/tcc/devices.js';
import { normalizeNet } from '../src/net/model.js';
import { panelNetSc } from '../src/net/shortcircuit.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { t } from '../src/i18n.js';

for (const m of readdirSync(new URL('../src/ext/', import.meta.url)).filter((x) => /^(loadflow|motorstart|motordyn|unbal|harmflow|gridconn|rules|cabinet|busbar)\.js$/.test(x))) await import(`../src/ext/${m}`);
afterEach(() => { setPanelNet(null); setPanelSc(null); });

const doc = () => { const out = []; const f = (k) => (x) => { out.push(k === 'kv' || k === 'table' ? '' : String(x)); }; return { out, D: { heading: f('h'), para: f('p'), kv: (r) => out.push(r.map((x) => x.join(': ')).join('\n')), table: (c, r) => out.push(r.map((x) => (x.cells || x).join(' | ')).join('\n')) } }; };
const ac = (H, a) => openDialog(H, () => registry.actions[a](H.editor, H.app));
const kutu = (f) => f.querySelectorAll('label').find((l) => /raporuna ekle/.test(l.textContent)).querySelector('input');
const isaretle = async (i, v) => { i.checked = v; i.fire('change'); await settle(); };
const dc = (H) => { const w = doc(), ctx = { issues: [], findings: [] }; if (H.project().ext?.dcsys) dcReport(w.D, H.project().ext.dcsys, ctx); return { text: w.out.join('\n'), ctx }; };

for (const [ad, komut, alan, deger, baslik] of [['DC kısa devre', 'dcshortcircuit', 'UnDC_V', '110', /IEC 61660-1/], ['Akü', 'batterysize', 'T_C', '5', /Akü boyutlandırma/]]) {
  test(`${ad} penceresi: açıp kapatmak kaydetmez, rapor kutusu kapalı gelir, örnek değerler söylenir`, async () => {
    await new Promise((r) => setTimeout(r, 300)); // önceki pencerenin gecikmeli kaydı
    const H = setup([newPanel()]); let kayit = 0; H.saveProject = () => { kayit++; };
    let f = await ac(H, komut);
    assert.equal(H.project().ext?.dcsys, undefined); assert.equal(kutu(f).checked, false); assert.match(f.textContent, /sayılar örnektir/);
    await new Promise((r) => setTimeout(r, 300)); assert.equal(kayit, 0);
    await change(f.querySelector(`[data-k="${alan}"]`), deger);
    assert.ok(H.project().ext.dcsys); assert.equal(dc(H).text, '', 'değer girmek rapora kendiliğinden eklemez'); assert.doesNotMatch(f.textContent, /sayılar örnektir/);
    await isaretle(kutu(f), true); assert.match(dc(H).text, baslik); assert.doesNotMatch(dc(H).text, /Örnek değerlerle/);
    f = await ac(H, komut); assert.equal(kutu(f).checked, true); assert.equal(f.querySelector(`[data-k="${alan}"]`).value, deger);
    // öbür çalışma açılınca rapora girmez
    const o = await ac(H, komut === 'batterysize' ? 'dcshortcircuit' : 'batterysize'); assert.equal(kutu(o).checked, false);
    const r = dc(H).text; assert.equal(/IEC 61660-1/.test(r) && /Akü boyutlandırma/.test(r), false);
  });
  test(`${ad}: örnek değerler bilerek rapora eklenirse sonuç kontrol edilemedi olur`, async () => {
    const H = setup([newPanel()]), f = await ac(H, komut); await isaretle(kutu(f), true);
    const r = dc(H); assert.match(r.text, /Örnek değerlerle hesaplandı/); assert.ok(r.ctx.findings.some((x) => x.severity === 'unchecked' && /Örnek değerlerle/.test(x.message)));
  });
}

test('eski DC kaydı: girilen veri raporda kalır, yalnız açılmış pencerenin örneği kalmaz', () => {
  const v1 = (fn = () => {}) => { const s = { ...defaultState(), version: 1, report: true, usedSc: true, usedBatt: true }; fn(s); return s; };
  const H = setup([newPanel()]); H.project().ext = { dcsys: v1() };
  assert.equal(dc(H).text, ''); assert.equal(dcRead().report, false);
  H.project().ext = { dcsys: v1((s) => { s.sc.sources[0].cells = 108; }) };
  assert.match(dc(H).text, /IEC 61660-1/); assert.doesNotMatch(dc(H).text, /Akü boyutlandırma/); assert.equal(dcRead().usedSc, true);
  H.project().ext = { dcsys: v1((s) => { s.sc.sources[0].cells = 108; s.report = false; }) }; assert.equal(dc(H).text, '');
});

test('ağ çalışması pencereleri de rapor kutusu kapalı başlar; eski kaydın seçimi değişmez', async () => {
  const H = setup([{ ...newPanel(), circuits: [] }]);
  for (const k of ['loadflow', 'motorstart', 'motordyn', 'flicker', 'unbal', 'harmflow', 'gridconn']) {
    const el = await openTab(k); assert.equal(H.project().ext?.[k]?.report, false, k); assert.equal(kutu(el).checked, false, k);
  }
  const { lfState } = await import('../src/ext/loadflow.js'); H.project().ext = { loadflow: { Uop: 102 } }; assert.equal(lfState().report, true);
});

const req = combineRequirement([{ zone: '1', substance: { group: 'IIB', tclass: 'T3' } }]);
test('Ex: proje ortam sıcaklığı yokken sınırlı Ta aralığı uygun sayılmaz; olağan aralık kabulüyle yazılır', () => {
  const dar = normalizeEx('II 2G Ex db IIB T4 Gb -10°C ≤ Ta ≤ +40°C'), kod = (o) => checkEquipment(dar, req, o).issues.map((q) => [q.code, q.severity]);
  assert.deepEqual(kod({}), [['EX.TAVERI', 'unchecked']]); assert.deepEqual(kod({ ambient: { min: null, max: 35 } }), [['EX.TAVERI', 'unchecked']], 'alt sınır bilinmiyor');
  assert.deepEqual(kod({ ambient: { min: 0, max: null } }), []); assert.deepEqual(kod({ ambient: { min: 0, max: 50 } }), [['EX.TA', 'error']]);
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10]].map(([x, y]) => ({ x, y, bulge: 0 })), ins = (id, exMark) => ({ id, sheet: 'Model', e: { type: 'INSERT', name: 'VC_LAMBA', layer: '0', insertionPoint: { x: 5, y: 5 }, exMark } });
  const ents = [{ id: 'Z', sheet: 'Model', e: { type: 'LWPOLYLINE', layer: 'EX-BOLGE-1', flag: 1, vertices: sq, _exz: { s: 'A', z: '1', g: 'IIB', a: 280 } } }, ins('A', 'II 2G Ex db IIB T4 Gb -10°C ≤ Ta ≤ +40°C'), ins('B', 'II 2G Ex db IIB T4 Gb'), ins('C', 'II 2G Ex db IIB T4 Gb')];
  const a = auditDrawing({ entities: ents });
  assert.deepEqual(a.rows.map((r) => r.status), ['partial', 'ok', 'ok']); assert.match(a.rows[0].result, /Kontrol edilemedi: proje ortam sıcaklığı girilmedi/); assert.match(a.rows[1].result, /−20 … \+40 °C kabulüyle/);
  const F = atexFindings({ entities: ents, project: { ext: { atex: {} } } }).filter((x) => x.code === 'EX.TAVERI');
  assert.deepEqual(F.map((x) => x.severity).sort(), ['unchecked', 'warning'], 'kabul proje başına tek satır'); assert.match(F.find((x) => x.severity === 'warning').message, /girilmedi.*2 ekipman/);
  const dolu = auditDrawing({ entities: ents, ambient: { min: 0, max: 40 } }); assert.ok(dolu.rows.every((r) => r.result === 'Uygun'));
});

test('HARMONIK: IL ya da şebeke gücü yokken IEEE 519 yargısı verilmez; pencere, rapor, çizim ve MESAJLAR aynı', () => {
  setup();
  const st = (o) => hmNorm({ ...structuredClone(HM), Sn: 400, uk: 4, loads: [{ name: 'S', n: 1, mode: 'I', I1: 18, cos: 1, spec: '12p', pct: {} }], ...o });
  const bak = (o) => { const r = analyze(st(o)), w = doc(), ctx = { issues: [], findings: [] }; w.D.ensure = w.D.text = w.D.rect = () => {}; Object.assign(w.D, { ml: 0, cw: 180, y: 200 }); harmonicsReport(w.D, st(o), ctx); return { r, win: resultNodes(r).map((n) => n.textContent).join('\n'), rep: w.out.join('\n'), ctx, F: harmFindings(r) }; };
  for (const o of [{ SkQ: 250 }, { IL: 400 }, {}]) {
    const { r, win, rep, ctx, F } = bak(o); assert.equal(r.ieee.tddOk, null); assert.equal(r.ieee.indIok, null);
    assert.match(win, /TDD = .*KONTROL EDİLEMEDİ/); assert.match(rep, /TDD = .*KONTROL EDİLEMEDİ/); assert.doesNotMatch(rep, /TDD = .*— UYGUN/);
    assert.ok(F.some((x) => x.code === 'HARM.INPUT' && x.severity === 'unchecked')); assert.ok(ctx.findings.some((x) => x.code === 'HARM.INPUT'));
    assert.ok(summaryLines(r).some((s) => /KONTROL EDİLEMEDİ/.test(s)));
  }
  const tam = bak({ SkQ: 250, IL: 400 }); assert.equal(tam.r.ieee.tddOk, true); assert.equal(tam.r.ieee.thdvOk, true); assert.ok(!tam.F.some((x) => x.code === 'HARM.INPUT')); assert.match(tam.win, /TDD = .*UYGUN/);
  // şebeke gücü bilinmese de gevşek sınır bile aşılıyorsa sonuç kesindir
  const kotu = analyze(st({ IL: 20, loads: [{ name: 'S', n: 1, mode: 'I', I1: 18, cos: 1, spec: '6p', pct: {} }] })); assert.equal(kotu.ieee.tddOk, false);
});

const dev = (o = {}) => ({ no: '1', desc: 'Yük', kind: 'diger', phase: 'L1', P: 1, cos: 1, L: 15, S: 2.5, mat: 'Cu', cable: 'NYM 3x2,5', curve: 'C', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A', ...o });
const pano = (o, circuits) => ({ ...newPanel(), name: 'A', sys: 'TN-S', supply: 'trafo', Icn: 10, Ze: 0.05, Ik3: 5, mainIn: 63, feeder: { cable: 'NYY 5x25', L: 5, S: 25, mat: 'Cu' }, ...o, circuits });
const raporla = async (P) => { const out = []; class D extends PdfDoc { para(s, ...a) { out.push(s); return super.para(s, ...a); } table(h, r, ...a) { out.push(...r.map((x) => (x.cells || x).join(' | '))); return super.table(h, r, ...a); } } await electricalReport(P.list, { date: '2026-12-29' }, P.source, { Doc: D }); return out; };

test('rapor sonucu, MESAJLAR\'da rapora girmeyen açık hataların sayısını yazar; hata yoksa yazmaz, kurallar ikinci kez çalışmaz', async () => {
  const { R, runCheck } = await import('../src/ext/rules.js');
  const H = setup([pano({ name: 'A' }, [dev({ desc: 'Yangın pompası', phase: '3F', cable: 'NYY 5x2,5' })])]), P = H.project();
  const n = errorsOutsideReport(evaluate(createContext({ doc: H.modelDoc, project: P }), {}).findings, P); assert.ok(n.length >= 1 && n.every((f) => f.pack === 'fire'), JSON.stringify(n.map((f) => f.code)));
  const satir = (o) => o.filter((s) => /MESAJLAR panelinde bu rapora dahil olmayan/.test(s));
  assert.match(satir(await raporla(P))[0], new RegExp(`dahil olmayan ${n.length} açık hata`)); assert.equal(R.everRun, false, 'canlı denetim başlatılmaz');
  runCheck({ quiet: true }); const at = R.at; assert.equal(satir(await raporla(P)).length, 1); assert.equal(R.at, at, 'güncel denetim yeniden kullanılır');
  P.list[0].circuits[0].desc = 'Priz'; R.stale = true; assert.equal(satir(await raporla(P)).length, 0);
  R.everRun = false; R.findings = [];
});

test('rapora eklenen çalışmanın hatası "dahil olmayan" sayılmaz', () => {
  const f = (pack, code, panel = null) => ({ pack, code, severity: 'error', state: 'open', message: 'x', refs: { panel } });
  const L = [f('panel', 'PNL.IZ', 'A'), f('fire', 'YANGIN.KABLO', 'A'), f('busbar', 'BARA.KANAL.IPK', 'A'), f('harm', 'HARM.TDD'), { ...f('fire', 'YANGIN.KABLO'), state: 'ignored' }, { ...f('fire', 'YANGIN.DU'), severity: 'warning' }];
  assert.deepEqual(errorsOutsideReport(L, { ext: {} }).map((x) => x.code), ['YANGIN.KABLO', 'BARA.KANAL.IPK', 'HARM.TDD']);
  assert.deepEqual(errorsOutsideReport(L, { ext: { busway: { report: true }, harmonics: { report: true } } }).map((x) => x.code), ['YANGIN.KABLO']);
});

const ikili = () => [pano({ name: 'A' }, [dev()]), pano({ name: 'T', parent: 'A', Ze: '', Ik3: '', mainIn: 32, feeder: { cable: 'NYY 5x6', L: 40, S: 6, mat: 'Cu', curve: 'C', In: 40 } }, [dev({ P: 3 }), dev({ no: '2', phase: 'L2', P: 1 })])];
test('dengesiz tali besleme: PANO, tek hat, cetvel, kolon şeması, CSV ve raporda aynı %e, fazıyla', async () => {
  const list = ikili(), H = setup(list), m = computeProject(list), r = m.get('A').rows.find((x) => x.virtual), f2 = (v) => v.toFixed(2).replace('.', ',').replace(/0$/, '');
  assert.ok(r.pctMax > r.pct + 0.01 && r.pctPh === 'L1'); const s = `${f2(r.pctMax)} L1`; assert.equal(rowPctText(r, f2), s);
  const yazi = (E) => E.filter((e) => /TEXT/.test(e.type)).map((e) => e.text), D = H.modelDoc;
  const A = yazi(panelEntities(D, list[0], [0, 0], 2.5, list).entities); assert.ok(A.some((x) => x.includes(`%e=${s}`))); assert.ok(A.includes(s));
  assert.ok(yazi(panelEntities(D, list[1], [0, 0], 2.5, list).entities).some((x) => x.includes(`%e=${s}`)), 'tali panonun kendi çizimi');
  const K = riserEntities(D, list, [0, 0], 2.5); assert.ok(yazi(K.entities || K).some((x) => x.includes(`%e=${s}`)));
  assert.ok(panelCsv(list[0], list).includes(f2(r.pctMax))); assert.ok((await raporla(H.project())).some((x) => /^· T \|/.test(x) && x.includes(`| ${s} |`)));
  const { panelDialog } = await import('../src/ui/panel-ui.js'); const f = await openDialog(H, () => panelDialog()); assert.match(f.textContent, new RegExp(`T .*%e ${s.replace(',', '[.,]')}`));
});

test('numarasız devrenin adı her yerde "?2"', async () => {
  const list = [pano({}, [dev(), dev({ no: '', desc: 'Kapı', kind: 'motor', phase: '3F', P: 2, cable: 'NYM 5x2,5' })])], H = setup(list), P = H.project();
  const F = evaluate(createContext({ doc: H.modelDoc, project: P }), {}).findings; assert.ok(F.some((f) => f.code === 'PNL.NONO' && f.refs.circuit === '?2')); assert.ok(!F.some((f) => f.refs.circuit === '' || /A\/[ :,]/.test(f.message)), JSON.stringify(F.filter((f) => /A\/[ :,]/.test(f.message)).map((f) => f.message)));
  assert.deepEqual(dimensionProject(P, { checkOnly: true, net: null }).rows.map((x) => x.no), ['1', '?2']);
  const rep = await raporla(P); assert.ok(rep.some((s) => /Devre \?2 — Kapı/.test(s))); assert.ok(!rep.some((s) => /Devre  ?—/.test(s)));
  assert.match(panelCsv(list[0], list), /^"?\?2"?;/m); const { motorRows } = await import('../src/ext/motorstart.js'); assert.equal(motorRows({ G: { topo: { byName: new Map([['A', list[0]]]) } } })[0].key, 'A/?2');
  const { panelDialog } = await import('../src/ui/panel-ui.js'); const f = await openDialog(H, () => panelDialog()); assert.match(f.textContent, /\?2: .*Devre numarası/); assert.doesNotMatch(f.textContent, /, , /);
});

test('kesme kapasitesi: yetersiz bütün şalterler Icn değeriyle yazılır', () => {
  const list = [pano({ Ik3: 6.54 }, [dev(), dev({ no: '3', Icn: 3 }), dev({ no: '4', Icn: 4.5 }), dev({ no: '5', Icn: 10 })])], r = computeProject(list).get('A'), m = icnBadText(list[0], r, (v) => String(v), t);
  assert.match(m, /girilen Icn: devre 3: 3 kA, devre 4: 4[.,]5 kA\)/); assert.doesNotMatch(m, /devre 5|, A: /);
  list[0].Icn = 6; assert.match(icnBadText(list[0], computeProject(list).get('A'), String, t), /devre 4: 4[.,]5 kA, A: 6 kA\)/);
  list[0].Icn = 10; list[0].circuits[2].Icn = 10; assert.match(icnDevText(list[0], computeProject(list).get('A'), t), /^ \(girilen Icn: devre 3\)$/);
});

test('toprak arızası: üst şalterin ani açması daha önce karışıyorsa G "tam seçici" denmez', () => {
  const ust = newTccDevice('ETU-LSIG', { In: 400, settings: { Ig: 0.6, tg: 0.4 } }), alt = newTccDevice('MCB-60898', { In: 25, curve: 'C' });
  const r = evaluatePair(ust, alt, { Ikmax: 13040, Ikearth: 13040 }); assert.equal(r.level, 'kısmi'); assert.equal(r.ground.level, 'kısmi'); assert.ok(r.ground.Is < 13040);
  assert.match(groundText(r.ground), /yalnız G kademesi seçici; üst cihazın faz açması .* değerinden sonra bu arızada da/); assert.doesNotMatch(groundText(r.ground), /tam seçici/);
  const k = evaluatePair(ust, alt, { Ikmax: 2000, Ikearth: 2000 }); assert.equal(k.level, 'tam'); assert.match(groundText(k.ground), /tam seçici/);
});

test('öneriler eksik verinin girildiği pencereyi söyler', async () => {
  assert.match(buswayFix(['kT']), /BARAKANALI.*kT/); assert.doesNotMatch(buswayFix(['kT']), /Icw|uzunlu/); assert.match(buswayFix(['Icw', 'Ik']), /Icw.*\. PANO penceresinde/); assert.equal(buswayFix([]), null);
  const { FINDING_CODES } = await import('../src/cabinet.js'); for (const k of ['PANO.FORM', 'PANO.IP', 'PANO.IK']) assert.match(FINDING_CODES[k].fix, /PANOYERLESIM penceresinde/);
  const H = setup([pano({ iec61439: { InA: 63 } }, [dev()])]), F = evaluate(createContext({ doc: H.modelDoc, project: H.project() }), {}).findings.filter((f) => f.code === 'PANO.ICW');
  for (const f of F) assert.doesNotMatch(String(f.fix), /Daha yüksek/);
});

test('Ze jeneratörle çalışmadan geliyorsa PANO, rapor ve CSV işletme modunu yazar', async () => {
  const N = normalizeNet({ grid: { earthing: 'TN-S' }, sources: [{ id: 'JEN', kind: 'gen', bus: 'A', earthing: 'TN-S', params: { Sr: 100 } }], modes: [{ id: 'N', name: 'Normal', kind: 'normal', sw: {} }, { id: 'J', name: 'Jeneratörle', kind: 'emergency', sw: { 'Q:JEN': 'closed', 'M:A': 'open' } }] });
  const list = [pano({ Ze: '', Ik3: '' }, [dev()])], src = { kind: 'trafo', Sr: 400, uk: 4, Pk: 4.6, SkQ: 500, Ur: 400, c: 1.1 }, H = setup(list), P = H.project(); P.source = src;
  const tek = computeProject(list, src).get('A'); assert.equal(tek.zeMode, undefined);
  setPanelNet(() => N); setPanelSc((l, s) => panelNetSc(l, s, N)); const r = computeProject(list, src).get('A');
  assert.ok(r.Ze > 1.5 * tek.Ze, `${r.Ze} / ${tek.Ze}`); assert.equal(r.zeMode, 'Jeneratörle'); assert.match(panelCsv(list[0], list, src), /işletme modu: Jeneratörle/);
});
