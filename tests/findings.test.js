// Dalga 2c-14b: NETDENETIM, harmonik, koruma, yıldırım ve pano bulgularının kural motoru bulgu şemasına taşınması
// (src/rules/calc.js, calcfind.js, report.js, views.js; src/ext/findings.js, src/ext/impact.js, src/elreport.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, getPack, validatePack, findingId, newIgnoreStore, ignoreFinding, SEVERITIES } from '../src/rules.js';
import { analyze, harmonicsReport, DEFAULTS as HDEF, LAYER as HLAYER } from '../src/harmonics.js';
import { coordinate, exampleState } from '../src/mvprot.js';
import { separationDistance } from '../src/lightning.js';
import { harmFindings, protFindings, lpsFindings, reportFinding, CALC_CODES, LPS_LAYERS } from '../src/rules/calcfind.js';
import { registerCalcPacks, CALC_PACKS, lpsSepInputs, layerRefs } from '../src/rules/calc.js';
import { rowFindings, rowReportFinding, textFinding, issueFindings, findingLine, PANEL_CODES } from '../src/rules/report.js';
import { netFindings, findingSummary } from '../src/rules/views.js';
import { buildNetGraph } from '../src/netgraph.js';
import { examplePanel, computePanel, rowIssues } from '../src/panel.js';
import { CadDocument } from '../src/document.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { electricalReport } from '../src/elreport.js';
import { fixture } from './netgraph-fixtures.js';

registerCalcPacks();

const harmSample = () => ({
  ...structuredClone(HDEF), Qc: 300, RX: 0.1, IL: 900, PECR: 0.1, cableOf: 1,
  loads: [
    { name: 'Sürücü', n: 2, mode: 'I', I1: 250, cos: 0.95, spec: '6p', pct: {} },
    { name: 'LED', n: 1, mode: 'P', P: 60, cos: 0.9, spec: 'table', pct: { 3: 25, 5: 10, 9: 5 } },
  ],
});
const protSample = () => { const s = exampleState(); s.devices[0].ph.I2.Is = 30; return s; };
const lpsSample = () => ({
  cls: 'IV', hRod: 2, refZ: '', Hb: '', downMode: 'equal', kmKey: 'solid', km: '', kcMode: 'table', nDown: 4, kc: '', l: 18, dist: 0.5, report: true,
  last: {
    plan: { cls: 'III', R: 45, nRods: 4, heights: '2 m × 4', roofArea: 600, area: 125.11, ratio: 0.2085, pairs: 6, pairsBad: 4, refZ: 12, protected: false },
    section: { cls: 'III', R: 45, bridges: 1, nStruct: 2, nLps: 3, protected: false, height: 10 },
    mesh: { cls: 'II', w: 10, cells: 6, maxA: 10, maxB: 10, bad: 0, uncovered: 0, roofArea: 600, edgeRatio: 1, pass: true },
    down: { cls: 'III', P: 100, d: 15, nReq: 7, n: 5, mode: 'equal', maxGap: 14.29, Hb: 12 },
  },
});
const rec = () => { const log = []; return { log, heading: (t) => log.push(['h', t]), para: (t) => log.push(['p', t]), kv: () => {}, table: () => {}, space() {}, ensure() {}, rect() {}, text() {}, ml: 0, cw: 100, y: 200 }; };

test('paketler: geçerli, yerleşik, kod tablosuyla tutarlı; yinelenen kayıt zararsız', () => {
  assert.deepEqual(registerCalcPacks(), ['harm', 'prot', 'lps']);
  for (const p of CALC_PACKS) {
    const reg = getPack(p.id);
    assert.ok(reg?.builtin, p.id);
    assert.deepEqual(validatePack(reg), [], p.id);
    for (const r of reg.rules) {
      assert.ok(CALC_CODES[r.code], r.code);
      assert.ok(SEVERITIES.includes(r.severity));
      // uygunsuzluk (error) kodlarının hepsinde madde başvurusu var
      if (r.severity === 'error') assert.ok(r.clause.length > 5, `${r.code} maddesi`);
    }
  }
  assert.deepEqual(Object.keys(CALC_CODES).filter((c) => /^(HARM|PROT|LPS)\./.test(c)).sort(), CALC_PACKS.flatMap((p) => p.rules.map((r) => r.code)).sort());
});

test('harmonik: rapor uygunsuzlukları bulgulardan, metinler ve sıra aynı; rapor dışı notlar yalnız palette', () => {
  const st = harmSample();
  const r = analyze(structuredClone(st));
  const issues = [], findings = [];
  harmonicsReport(rec(), structuredClone(st), { issues, findings });
  assert.ok(issues.some((t) => t.includes('rezonans')) && issues.some((t) => t.includes('TDD')), issues.join(' | '));
  assert.deepEqual(findings.map((x) => x.message), issues);
  assert.deepEqual(findings.map((x) => x.at), issues.map((_, i) => i));
  const rep = harmFindings(r, { report: true });
  assert.deepEqual(rep.map((x) => x.message), issues);
  assert.equal(rep.find((x) => x.code === 'HARM.RES').severity, 'warning');
  assert.match(rep.find((x) => x.code === 'HARM.TDD').clause, /IEEE 519-2022 5\.2, Tablo 2/);
  const all = harmFindings(r);
  assert.ok(all.length >= rep.length);
  assert.ok(all.filter((x) => x.code === 'HARM.NOTE').every((x) => x.severity === 'info'));
  // girdi hatası: rapor metni aynı, palette gerekçeli
  const bad = analyze({ Un: 400, src: 'sk', Sk: '', loads: [] });
  const iss2 = [];
  harmonicsReport(rec(), { Un: 400, src: 'sk', Sk: '', loads: [] }, { issues: iss2 });
  assert.deepEqual(iss2, ['Harmonik analizi: girdiler eksik/hatalı']);
  assert.equal(harmFindings(bad)[0].severity, 'unchecked');
  assert.match(harmFindings(bad)[0].message, /girdiler eksik\/hatalı \(/);
});

test('koruma: rapor bölümüyle aynı metin ve sıra; trafo kontrolü kodu ayrışır', async () => {
  const st = protSample();
  const coord = coordinate(structuredClone(st));
  const rep = protFindings(coord, { report: true });
  assert.ok(rep.some((x) => x.code === 'PROT.INRUSH' && /TR1 Mıknatıslanma/.test(x.message)), JSON.stringify(rep));
  assert.ok(rep.some((x) => x.code === 'PROT.CTI' && /OG trafo fideri → AG ana kesici rölesi, Ik maks: t_üst − t_alt = /.test(x.message)));
  assert.equal(new Set(rep.map((x) => x.key)).size, rep.length, 'anahtarlar benzersiz');
  // rapor bölümü (src/ext/mvprot.js) çıktısıyla birebir
  const { registry, setHost } = await import('../src/ext-api.js');
  const before = registry.reportSections.length;
  await import('../src/ext/mvprot.js');
  assert.equal(registry.reportSections.length, before + 1);
  const section = registry.reportSections[before];
  const proj = { list: [], ext: { mvprot: { ...structuredClone(st), report: true } } };
  setHost({ project: () => proj });
  const issues = [], findings = [];
  section(new PdfDoc({}), { issues, findings });
  setHost(null);
  assert.deepEqual(issues, rep.map((x) => x.message));
  assert.deepEqual(findings.map((x) => x.code), rep.map((x) => x.code));
});

test('yıldırım: rapor metinleri, ayırma mesafesi ve çıktı katmanları', () => {
  const st = lpsSample();
  const sep = separationDistance(lpsSepInputs(st));
  assert.ok(sep.ok && sep.pass === false); // s = 0,04·(0,44/0,5)·18 = 0,634 m > 0,5 m
  const fs = lpsFindings(st, sep);
  assert.deepEqual(fs.map((x) => x.message), [
    'Yıldırımdan korunma (plan): korunmayan çatı alanı 125,11 m²',
    'Yıldırımdan korunma (kesit): küre yapıya 2 yerde değiyor',
    'Yıldırımdan korunma: iniş sayısı 5 < gerekli 7',
    'Yıldırımdan korunma: ayırma mesafesi d = 0,5 m < s = 0,634 m',
  ]);
  assert.deepEqual(fs.map((x) => x.code), ['LPS.PLAN', 'LPS.SECT', 'LPS.DOWN', 'LPS.SEP']);
  assert.deepEqual(fs[0].data.layers, LPS_LAYERS['LPS.PLAN']);
  assert.match(fs[2].clause, /5\.3\.3, Tablo 4/);
  assert.match(fs[3].clause, /6\.3, denklem \(4\)/);
  assert.deepEqual(lpsFindings({ last: {} }, null), []);
});

test('kural motoru: proje verisinden bulgular, kararlı kimlik, proje değişmez, yok sayma, yakınlaştırma başvuruları', () => {
  const doc = new CadDocument();
  doc.addLayer?.('YK-KORUNMAYAN', '#ff0000');
  const [hatch] = doc.addEntities('x', [{ type: 'LINE', layer: 'YK-KORUNMAYAN', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 0 } }]);
  doc.addEntities('x', [{ type: 'LINE', layer: HLAYER, startPoint: { x: 0, y: 5, z: 0 }, endPoint: { x: 10, y: 5, z: 0 } }]);
  const project = { list: [], ext: { harmonics: harmSample(), mvprot: protSample(), lightning: lpsSample() } };
  const snap = JSON.stringify(project);
  const res = evaluate({ doc, project }, { packs: ['harm', 'prot', 'lps'] });
  assert.deepEqual(res.errors, []);
  assert.equal(JSON.stringify(project), snap, 'proje verisi değişmedi');
  const codes = new Set(res.findings.map((f) => f.code));
  for (const c of ['HARM.RES', 'HARM.TDD', 'PROT.CTI', 'PROT.INRUSH', 'LPS.PLAN', 'LPS.SECT', 'LPS.DOWN', 'LPS.SEP']) assert.ok(codes.has(c), c);
  const plan = res.findings.find((f) => f.code === 'LPS.PLAN');
  assert.equal(plan.pack, 'lps'); assert.equal(plan.source, 'lps'); assert.equal(plan.state, 'open');
  assert.match(plan.clause, /IEC 62305-3:2010/);
  assert.ok(plan.fix);
  assert.deepEqual(plan.refs.ents.map((r) => r.id), [hatch]);
  assert.equal(plan.id, findingId('LPS.PLAN', {}, 'plan'));
  const tdd = res.findings.find((f) => f.code === 'HARM.TDD');
  assert.equal(tdd.refs.ents.length, 1, 'E-HARMONIK katmanındaki çizim');
  // ikinci değerlendirme: aynı kimlikler (yok sayma listesi bununla tutulur)
  const res2 = evaluate({ doc, project }, { packs: ['harm', 'prot', 'lps'] });
  assert.deepEqual(res2.findings.map((f) => f.id).sort(), res.findings.map((f) => f.id).sort());
  const ign = newIgnoreStore();
  ignoreFinding(ign, tdd);
  const res3 = evaluate({ doc, project }, { packs: ['harm'], ignored: ign });
  assert.equal(res3.findings.find((f) => f.id === tdd.id).state, 'ignored');
  // düzeltilince "düzeldi"
  const fixed = structuredClone(project);
  fixed.ext.lightning.last.down.n = 7;
  const res4 = evaluate({ doc, project: fixed }, { packs: ['lps'], prev: res.findings.filter((f) => f.pack === 'lps') });
  assert.equal(res4.findings.find((f) => f.code === 'LPS.DOWN').state, 'fixed');
  // veri yoksa bulgu yok; boş harmonik durumu (yük yok) denetlenmez
  const none = evaluate({ project: { list: [], ext: { harmonics: structuredClone(HDEF), mvprot: { devices: [] }, lightning: { last: {} } } } }, { packs: ['harm', 'prot', 'lps'] });
  assert.equal(none.findings.length, 0);
  assert.deepEqual(none.errors, []);
  // kural kapatılabilir
  const off = evaluate({ doc, project }, { packs: ['lps'], disabledRules: new Set(['LPS.SEP']) });
  assert.ok(!off.findings.some((f) => f.code === 'LPS.SEP'));
});

test('layerRefs: büyük/küçük harf duyarsız, üst sınır', () => {
  const doc = new CadDocument();
  doc.addEntities('x', Array.from({ length: 5 }, (_, i) => ({ type: 'LINE', layer: 'yk-inis', startPoint: { x: i, y: 0, z: 0 }, endPoint: { x: i, y: 1, z: 0 } })));
  const ctx = { doc, entities: () => [...doc.order].map((id) => ({ e: doc.items.get(id).e, id, sheet: 'Model' })) };
  assert.equal(layerRefs(ctx, ['YK-INIS']).length, 5);
  assert.equal(layerRefs(ctx, ['YK-INIS'], 2).length, 2);
  assert.deepEqual(layerRefs({ doc: null }, ['YK-INIS']), []);
});

test('pano satırı: rowFindings = rowIssues (metin, sıra, uyarı); rapor satırı eski biçimde, maddeli', () => {
  const pn = examplePanel(); pn.name = 'TP-1';
  pn.circuits[1].In = 32; // 2,5 mm² için Iz′ yetersiz
  const res = computePanel(pn);
  let n = 0;
  for (const row of res.rows) {
    const a = rowIssues(pn, row), b = rowFindings(pn, row);
    assert.deepEqual(b.map((x) => x.message), a.map((x) => x.text));
    assert.deepEqual(b.map((x) => x.warn), a.map((x) => !!x.warn));
    n += b.length;
    const rf = rowReportFinding(pn, row, b);
    const bad = a.filter((x) => !x.warn);
    if (!bad.length) { assert.equal(rf, null); continue; }
    assert.equal(rf.message, `${pn.name} / ${row.virtual ? String(row.no).slice(1) + ' beslemesi' : 'devre ' + row.no} (${row.desc}): ${bad.map((x) => x.text).join(', ')}`);
    assert.ok(rf.clause.length > 0);
    assert.equal(rf.refs.panel, 'TP-1');
  }
  assert.ok(n > 0);
  const iz = rowFindings(pn, res.rows.find((r) => String(r.no) === '2'));
  assert.ok(iz.some((x) => x.code === 'PNL.IZ' && /433\.1/.test(x.clause)));
});

test('rapor Sonuç: issueFindings sıra ve eşleme; düz metinler sınıflanır; findingLine maddeli', () => {
  const ctx = { issues: [], findings: [] };
  reportFinding(ctx, { code: 'PNL.ICN', severity: 'error', message: 'ADP: kesme kapasitesi', clause: PANEL_CODES['PNL.ICN'].clause });
  ctx.issues.push('Pano ısıl hesabı (TP-1): iç hava 52 °C > 40 °C'); // yalnız metin ekleyen eski bölüm
  ctx.issues.push('Topraklama ağı (IEEE 80): Em = 749,1 V > Edokunma,50 = 300 V');
  reportFinding(ctx, { code: 'LPS.DOWN', severity: 'error', message: 'Yıldırımdan korunma: iniş sayısı 1 < gerekli 2', clause: 'x' });
  ctx.issues.push('Tamamen bilinmeyen bölüm');
  const out = issueFindings(ctx.issues, ctx.findings);
  assert.deepEqual(out.map((x) => x.message), ctx.issues);
  assert.deepEqual(out.map((x) => x.code), ['PNL.ICN', 'THERM.TEMP', 'EARTH.TOUCH', 'LPS.DOWN', 'RPT']);
  assert.ok(!('at' in out[0]));
  assert.equal(findingLine(out[0]), `ADP: kesme kapasitesi [${PANEL_CODES['PNL.ICN'].clause}]`);
  assert.equal(findingLine(out[4]), 'Tamamen bilinmeyen bölüm');
  // sıra numarası kaymışsa metinle eşleşir
  const shifted = issueFindings(['b', 'a'], [{ message: 'a', code: 'A', at: 0 }, { message: 'b', code: 'B', at: 1 }]);
  assert.deepEqual(shifted.map((x) => x.code), ['B', 'A']);
  assert.equal(textFinding('Harmonik analizi: girdiler eksik/hatalı').severity, 'unchecked');
  assert.equal(textFinding('Harmonik: paralel rezonans h_r = 5').code, 'HARM.RES');
  assert.equal(textFinding('Ana bara (TP-1): I = 900 A > Iizin = 800 A').code, 'THERM.BUS');
});

test('elektrik hesap raporu: Sonuç listesi bulgulardan (metin aynı + madde), eklenti bölümleriyle', async () => {
  const lines = [];
  const orig = PdfDoc.prototype.para;
  PdfDoc.prototype.para = function (t, ...a) { lines.push(String(t)); return orig.call(this, t, ...a); };
  try {
    const a = examplePanel(); a.name = 'ADP'; a.Ze = 0.2; a.Ik3 = 8; a.Icn = 6;
    const b = examplePanel(); b.name = 'TP-1'; b.parent = 'ADP'; b.feeder = { cable: 'NYY 5x10', L: 30, S: 10, mat: 'Cu' };
    b.circuits[1].In = 32;
    const bytes = await electricalReport([a, b], { project: 'Bulgu' });
    assert.equal(String.fromCharCode(...bytes.slice(0, 5)), '%PDF-');
  } finally { PdfDoc.prototype.para = orig; }
  const i = lines.findIndex((t) => /uygunsuzluk tespit edilmiştir/.test(t));
  assert.ok(i >= 0, lines.slice(-10).join('\n'));
  const n = +/^(\d+) uygunsuzluk/.exec(lines[i])[1];
  const bullets = lines.slice(i + 1, i + 1 + n);
  assert.ok(bullets.every((t) => t.startsWith('• ')));
  const icn = bullets.find((t) => t.startsWith('• ADP: kesme kapasitesi Ik3 8 kA > Icn 6 kA'));
  assert.ok(icn && icn.includes('[IEC 60364-4-43 434.5.1'), icn);
  const iz = bullets.find((t) => /TP-1 \/ devre 2 .*In 32 A > Iz/.test(t));
  assert.ok(iz && /\[.*IEC 60364-4-43 433\.1/.test(iz), iz);
});

test('NETDENETIM görünümü: netFindings = net paketi (kod, kimlik, başvuru), sıra G.issues', () => {
  const fx = fixture();
  const G = buildNetGraph(fx.doc, fx.project);
  const list = netFindings(G);
  assert.equal(list.length, G.issues.length);
  assert.deepEqual(list.map((f) => f.message), G.issues.map((i) => i.text));
  assert.ok(list.every((f) => /^NET\./.test(f.code) && f.pack === 'net' && f.state === 'open'));
  const ev = evaluate({ doc: fx.doc, project: fx.project, net: G }, { packs: ['net'] });
  assert.deepEqual(new Set(list.map((f) => f.id)), new Set(ev.findings.map((f) => f.id)));
  // eski diyalogdaki seçim başvuruları (bulgunun kendi + düğümlerin nesneleri) korunur
  G.issues.forEach((iss, k) => {
    const old = new Set([...iss.refs, ...iss.keys.flatMap((key) => G.nodes.get(key)?.refs || [])].map((r) => `${r.sheet}#${r.id}`));
    const now = new Set(list[k].refs.ents.map((r) => `${r.sheet}#${r.id}`));
    assert.deepEqual(now, old, iss.text);
  });
  const ign = newIgnoreStore();
  ignoreFinding(ign, list[0]);
  assert.equal(netFindings(G, { ignored: ign })[0].state, 'ignored');
  const s = findingSummary(list);
  assert.equal(s.counts.open, list.length);
  assert.ok(s.text.length > 0);
});

test('NETDENETIM diyaloğu: bulgu kodu, öneri ve "Yok say" düğmesi; MESAJLAR ile ortak yok sayma', async () => {
  const { registry, setHost } = await import('../src/ext-api.js');
  await import('../src/ext/impact.js');
  const { ignoreStore } = await import('../src/ext/rules.js');
  const fx = fixture();
  const dialogs = [], msgs = [];
  const h = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat() });
  const ed = { doc: fx.doc, sel: new Set(), selectionChanged() {}, finishTool() {}, run(name) { const n = registry.commands[String(name).toUpperCase()] || name; registry.actions[n]?.(this, {}); } };
  const H = {
    app: { inLayout: false, message: (m) => msgs.push(m) }, editor: ed, renderer: { request() {}, zoomBox() {} },
    doc: fx.doc, modelDoc: fx.doc, h, $: () => ({ style: {} }), toast: (m) => msgs.push(m),
    openDlg: (build) => new Promise((resolve) => { const f = { items: [], append(...x) { this.items.push(...x); } }; build(f, resolve, () => {}); dialogs.push(f); resolve(null); }),
    project: () => fx.project, saveProject() {}, saveBlob() {}, fmt: String,
  };
  ed.app = H.app;
  setHost(H);
  try {
    ed.run('NETDENETIM');
    await new Promise((r) => setTimeout(r, 0)); await new Promise((r) => setTimeout(r, 0));
    const text = (n) => (n == null ? '' : typeof n === 'string' ? n : Array.isArray(n) ? n.map(text).join('') : (n.kids || []).map(text).join(''));
    const dlg = dialogs.at(-1);
    assert.ok(dlg);
    const t = text(dlg.items);
    assert.match(t, /Bağlantı denetimi — \d+ hata/);
    assert.match(t, /NET\.[A-Z]+/);
    assert.match(t, /Öneri: /);
    // "Yok say" düğmesi ortak listeye yazar
    const find = (n, pred) => { if (!n || typeof n !== 'object') return null; if (pred(n)) return n; for (const k of n.kids || []) { const r = find(k, pred); if (r) return r; } return null; };
    const btn = dlg.items.map((x) => find(x, (n) => n.tag === 'button' && text(n) === 'Yok say')).find(Boolean);
    assert.ok(btn);
    btn.attrs.onclick();
    const st = ignoreStore(H);
    assert.equal(Object.keys(st.items).length, 1);
    assert.match(Object.keys(st.items)[0], /^NET\./);
    await new Promise((r) => setTimeout(r, 0)); await new Promise((r) => setTimeout(r, 0));
    // yeniden açılan diyalogda bulgu "yok sayıldı" ve "Geri al" düğmeli
    assert.match(text(dialogs.at(-1).items), /yok sayıldı/);
    assert.ok(dialogs.at(-1).items.map((x) => find(x, (n) => n.tag === 'button' && text(n) === 'Geri al')).find(Boolean));
  } finally { setHost(null); }
});
