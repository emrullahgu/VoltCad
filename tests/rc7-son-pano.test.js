// rc.7 paket denemesi, hesap pencereleri: binlik noktalı sayı, pencerenin arkasında kalan bildirim, kuplajlı besleme, sigorta adı, hakediş, metraj
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installNumberInput } from '../src/ui/numinput.js';
import { raiseToast, watchToast } from '../src/ui/toasttop.js';
import { setLang } from '../src/i18n.js';

/** Chromium sayı kutusunun davranışı: tek ayraç kabul eder, value her zaman noktalıdır */
function kutu(o = {}) {
  let fn; const say = [], L = {}, olay = [];
  const root = { addEventListener: (k, f) => { fn = f; }, execCommand: (_c, _u, s) => { if (el.sec) { el.ham = ''; el.sec = false; } ekle(s); } };
  const el = { type: 'number', max: '', ham: '', sec: false, ...o, get value() { return this.ham.replace(',', '.').replace(/\.$/, ''); }, set value(v) { this.ham = String(v); }, select() { this.sec = true; },
    addEventListener: (k, f) => { L[k] = f; }, dispatchEvent: (e) => { olay.push(e.type); return true; } };
  const ekle = (s) => { for (const c of s) if (/\d|-/.test(c) || (/[.,]/.test(c) && !/[.,]/.test(el.ham))) el.ham += c; };
  const girdi = (data) => { let iptal = false; fn({ target: el, data, preventDefault: () => { iptal = true; } }); if (!iptal) ekle(data); };
  installNumberInput(root, {}, (m) => say.push(m));
  return { el, say, olay, yaz: (s) => { for (const c of s) girdi(c); }, yapistir: girdi, cik: () => { const f = L.change; delete L.change; f?.({ target: el }); return +el.value; } };
}
const oku = (s, o, tek) => { const k = kutu(o); if (tek) k.yapistir(s); else k.yaz(s); return [k.cik(), k.say.length]; };

test('sayı kutusu: binlik noktayla yazılan sayı 1000 kat küçülmez; yorum söylenir', () => {
  for (const tek of [false, true]) {
    assert.deepEqual(oku('1.600', {}, tek), [1600, 1]); assert.deepEqual(oku('1.250,5', {}, tek), [1250.5, 0]); assert.deepEqual(oku('1.250.000', {}, tek), [1250000, 0]);
    assert.deepEqual(oku('1,75', {}, tek), [1.75, 0]); assert.deepEqual(oku('1.75', {}, tek), [1.75, 0]); assert.deepEqual(oku('0.125', {}, tek), [0.125, 0]);
    assert.deepEqual(oku('1,600', {}, tek), [1.6, 0], 'virgül her zaman ondalık'); assert.deepEqual(oku('1.6005', {}, tek), [1.6005, 0]); assert.deepEqual(oku('0', {}, tek), [0, 0]);
    assert.deepEqual(oku('1.000', { max: '1' }, tek), [1, 0], 'üst sınır binliği dışlar (cos φ)');
  }
  assert.deepEqual(oku('1,250.5', {}, true), [1250.5, 0]);
  const k = kutu(); k.yaz('1.600'); k.cik(); assert.deepEqual(k.olay, ['input'], 'yazarken yapılan hesap yenilenir'); assert.match(k.say[0], /1\.600.*1600.*1,6/);
  try {
    setLang('en', { persist: false }); assert.deepEqual(oku('1,600'), [1600, 1]); assert.deepEqual(oku('1,250.5'), [1250.5, 0]); assert.deepEqual(oku('1.600'), [1.6, 0]);
    setLang('fr', { persist: false }); assert.deepEqual(oku('1.600'), [1.6, 0], 'Fransızcada nokta binlik değildir');
  } finally { setLang('tr', { persist: false }); }
});

test('bildirim açık pencerenin üstünde: üst katmana alınır, pencere yokken yerinde kalır', () => {
  const log = []; let acik = false, dinle;
  const doc = { querySelector: () => (acik ? {} : null), addEventListener: (k, f, c) => { assert.deepEqual([k, c], ['toggle', true]); dinle = f; } };
  const el = { a: {}, on: false, hasAttribute(k) { return k in this.a; }, removeAttribute(k) { delete this.a[k]; log.push('-'); }, setAttribute(k, v) { this.a[k] = v; }, showPopover() { assert.equal(this.a.popover, 'manual'); log.push('+'); }, classList: { contains: () => el.on } };
  raiseToast(el, doc); assert.deepEqual(log, []);
  acik = true; raiseToast(el, doc); raiseToast(el, doc); assert.deepEqual(log, ['+', '-', '+'], 'her ileti en üste');
  watchToast(el, doc); dinle({ newState: 'open', target: { tagName: 'DIALOG' } }); assert.equal(log.length, 3, 'ekranda ileti yok');
  el.on = true; dinle({ newState: 'open', target: { tagName: 'DIALOG' } }); assert.equal(log.length, 5);
  acik = false; raiseToast(el, doc); assert.equal('popover' in el.a, false);
});

// ---------------------------------------------------------------- kuplaj
const { cizim } = await import('./_senaryo.js');
const { getHost, setHost } = await import('../src/ext-api.js');
const { newPanel, computeProject, panelStatus, rowStatus, rowIssues } = await import('../src/panel.js');
const { normalizeNet } = await import('../src/net/model.js');
const { suggestModes } = await import('../src/net/opmodes.js');
const { commitNet, currentModel, netOf } = await import('../src/ext/netmodel.js');
const { runDimension } = await import('../src/ext/dimension.js');
await import('../src/ext/loadflow.js');
const SRC = { SkQ: 500, Sr: 630, uk: 6, Pk: 6.5, Ur: 400, c: 1.1 };
const pano = (name, x, circuits) => ({ ...newPanel(), name, supply: x?.parent ? '' : 'sayac', ks: 1, Icn: 50, method: 'E', ...x, circuits });
const yuk = (no, P, L, S, x = {}) => ({ no, desc: 'Isıtıcı', kind: 'diger', phase: '3F', P, cos: 1, L, S, cable: `NYY 5x${S}`, curve: 'B', In: 0, ...x });
const hat = (S, L, x = {}) => ({ cable: S >= 35 ? `NYY 4x${S}` : `NYY 5x${S}`, S, Spe: S, L, mat: 'Cu', ...x });
function proje(list, net) {
  const P = { cur: 0, ext: {}, source: SRC, list }, c = cizim();
  setHost({ ...getHost(), modelDoc: c.doc, project: () => P, setProject() {}, saveProject() {} });
  commitNet(normalizeNet(net), 'a');
  const m = () => computeProject(P.list, P.source), pn = (n) => P.list.find((p) => p.name === n);
  return { P, m, pn, st: (n) => panelStatus(pn(n), m().get(n)), modlar: () => { const n = netOf(); n.modes = suggestModes(currentModel()); commitNet(n, 'm'); return n.modes; } };
}

test('iki trafo + kuplaj, kapalı kuplaj modu yok: Σ%e ve besleme uygun görünmez; mod eklenince gerçek sonuç çıkar', () => {
  const O = proje([pano('ADP', { feeder: hat(70, 20) }, [yuk('1', 60, 10, 25)]), pano('ADP-B', { feeder: hat(70, 20) }, [yuk('1', 3, 5, 6), yuk('2', 8, 40, 6)])],
    { system: 'TN-S', sources: [{ id: 'TR2', kind: 'mvtrafo', name: 'TR2', bus: 'ADP-B', role: 'normal', params: { Ur: 400, SkQmax: 500, Sr: 630, uk: 6, Pk: 6.5 } }], couplings: [{ id: 'K1', name: 'K1', a: 'ADP', b: 'ADP-B', normal: 'open' }] });
  const r = O.m().get('ADP-B'), row = r.rows[1], d = runDimension({}).rows.find((x) => x.pano === 'ADP-B' && String(x.no) === '2');
  assert.equal(r.cumUnk, 'net'); assert.equal(row.cum, null); assert.equal(rowStatus(O.pn('ADP-B'), row), 'unchecked'); assert.notEqual(r.feedAmp.okIz, true);
  assert.equal(d.criteria.c4.status, 'unchecked'); assert.ok(d.criteria.c4.lines.concat(d.criteria.c4.hot || []).join().includes('K1'), JSON.stringify(d.criteria.c4)); assert.match(JSON.stringify(d.criteria.c4), /ISLETMEMODU/);
  O.modlar();
  const s = O.m().get('ADP-B'); assert.equal(s.cumUnk, null); assert.ok(s.rows[1].cum > r.cumFeed + r.rows[1].pct);
});

test('aynı ana panonun iki tali panosu arasındaki kuplaj: neden doğru yazılır, "Önerilen modları ekle" gerçekten çözer', () => {
  const O = proje([pano('ADP', { feeder: hat(70, 20) }, [yuk('1', 5, 10, 6)]), pano('TP-2', { parent: 'ADP', feeder: hat(10, 20) }, [yuk('1', 11, 10, 6)]), pano('TP-3', { parent: 'ADP', feeder: hat(10, 20) }, [yuk('1', 6, 10, 6)])],
    { system: 'TN-S', couplings: [{ id: 'K1', name: 'K1', a: 'TP-2', b: 'TP-3', normal: 'open' }] });
  const A = O.m().get('ADP'), v = A.rows.find((x) => x.no === '→TP-2'), metin = [...rowIssues(O.pn('ADP'), v).map((i) => i.text), ...O.st('ADP').level.map((q) => q.text)].join('\n');
  assert.deepEqual(A.incomplete, []); assert.match(metin, /K1.*ISLETMEMODU/); assert.doesNotMatch(metin, /tali pano yükü|Yükü eksik/);
  assert.equal(O.st('ADP').status, 'unchecked'); assert.equal(rowStatus(O.pn('ADP'), v), 'unchecked'); assert.equal(rowStatus(O.pn('ADP'), A.rows[0]), 'ok', 'ana panonun kendi devresi etkilenmez');
  const d = runDimension({}).rows.find((x) => x.no === '→TP-2'); assert.equal(d.criteria.c1.status, 'unchecked'); assert.match(JSON.stringify(d.criteria), /ISLETMEMODU/); assert.doesNotMatch(JSON.stringify(d.criteria), /tali pano yükü/); assert.ok(d.criteria.c4.pct > 0);
  const M = O.modlar(); assert.equal(M.length, 3); assert.ok(M.slice(1).every((m) => m.sw['Q:K1'] === 'closed'));
  const B = O.m(); assert.equal(B.get('TP-2').netLoad.unk.length, 0); assert.ok(B.get('TP-3').netLoad.I > B.get('TP-3').It + 10, 'TP-3 beslemesi iki panoyu taşır'); assert.equal(B.get('TP-2').cumUnk, null);
  assert.equal(suggestModes(currentModel()).length, 3, 'yeniden önerince çoğalmaz');
});

test('TCC: kendiliğinden verilen ad anma akımını izler, kullanıcının adı kalır; eski kayıt da düzelir', async () => {
  const { newTccDevice, followName } = await import('../src/tcc/devices.js'), { normalizeStudy, runStudy, DEFAULT_STUDY } = await import('../src/tcc/study.js');
  const st = DEFAULT_STUDY(); st.devices = [newTccDevice('FUSE'), newTccDevice('FUSE'), newTccDevice('MCB-60898', { In: 16 }), newTccDevice('FUSE', { name: 'F1 gG 63 A giriş' })];
  [250, 16, 32, 100].forEach((In, i) => { st.devices[i].device.In = In; }); st.devices[2].device.curve = 'B';
  const n = normalizeStudy(st).devices.map((d) => d.name); assert.deepEqual(n, ['gG 250 A', 'gG 16 A', 'B32', 'F1 gG 63 A giriş']);
  assert.ok(runStudy(st).pairs.every((p) => p.up.name !== p.down.name));
  const d = newTccDevice('FUSE'); d.device.fuseClass = 'aM'; assert.equal(followName(d).name, 'aM 63 A');
});

test('hakediş: fiyat farkı açık, endeks girilmemiş: tutar "kesin değil" yazar, F 0,00 görünmez; endeksle kesinleşir', async () => {
  const { normalizeProgress, defaultProgress, computeAll, progressCsv, setLocked, icmalRows } = await import('../src/progress/model.js'), { writeProgressSection } = await import('../src/progress/report.js'), { progressWorkbook } = await import('../src/progress/workbook.js').then((m) => ({ progressWorkbook: Object.values(m).find((f) => typeof f === 'function' && /book|xlsx/i.test(f.name)) }));
  const st = normalizeProgress({ ...defaultProgress(), contract: { items: [{ id: 'k', no: 1, poz: 'P1', desc: 'iş', unit: 'ad', qty: 100, price: 10 }], currency: 'TRY', frozenAt: '2026-12-01' },
    template: { vatPct: 20, esc: { on: true, B: 0.9, terms: [{ key: 'a', label: 'a', weight: 1, base: 100 }] }, deductions: [] }, periods: [{ id: 'd1', no: 1, date: '2026-12-20', cum: { k: 50.5 }, lines: [], esc: { idx: {} }, ded: {} }] });
  let res = computeAll(st), I = res.icmal[0];
  assert.equal(I.gaps.length, 1); assert.ok(I.escGap); assert.match(icmalRows(I).map(([l]) => l(I)).join('|'), /Fiyat farkı \(F\) — hesaplanmadı.*Ödenecek tutar — KESİN DEĞİL/);
  const csv = progressCsv(st, res, 0); assert.match(csv, /hesaplanmadı;[^\n]*—/); assert.match(csv, /KESİN DEĞİL/);
  const out = [], D = { heading() {}, kv() {}, para() {}, table: (_c, rows) => out.push(...rows.map((r) => (r.cells || r).join('|'))) }; writeProgressSection(D, st, res, 0, { full: false }); assert.ok(out.some((s) => /KESİN DEĞİL/.test(s)));
  assert.ok(progressWorkbook);
  st.periods[0].esc.idx.a = 120; res = computeAll(st); I = res.icmal[0]; assert.deepEqual(I.gaps, []); assert.equal(I.now.esc, 90.9); assert.equal(I.now.pay, 715.08);
  delete st.periods[0].esc.idx.a; setLocked(st, st.periods[0], true); I = computeAll(st).icmal[0]; assert.ok(I.frozen); assert.equal(I.gaps.length, 1, 'onaydan sonra da yazar');
});

test('METRAJ ve MALIYET: ağ modelindeki kuplaj şalteri kalem olur ve söylenir; kuplaj yoksa satır ve not yok', async () => {
  const { projectBoq } = await import('../src/boq.js'), { costQuantities } = await import('../src/boqcost.js');
  const list = [pano('ADP', { feeder: hat(70, 20) }, [yuk('1', 5, 10, 6)]), pano('ADP-B', { feeder: hat(70, 20) }, [yuk('1', 5, 10, 6)])];
  const net = { system: 'TN-S', sources: [{ id: 'TR2', kind: 'mvtrafo', name: 'TR2', bus: 'ADP-B', role: 'normal', params: { Sr: 630 } }], couplings: [{ id: 'K1', name: 'K1', a: 'ADP', b: 'ADP-B', poles: 4, normal: 'open' }] };
  const O = proje(list, net), doc = getHost().modelDoc, a = projectBoq(O.P.list, doc, SRC);
  const r = a.rows.find((x) => /Kuplaj/.test(x.item)); assert.deepEqual([r.qty, r.note], [1, 'K1']); assert.match(r.item, /4P/); assert.ok(a.notes.some((n) => /K1/.test(n)) && a.notes.some((n) => /TR2.*giriş şalter/.test(n)));
  const b = costQuantities(O.P.list, doc, SRC, {}), rows = b.rows || b.items; assert.ok(rows.some((x) => /Kuplaj şalteri/.test(x.item)), Object.keys(b).join());
  commitNet(normalizeNet({}), 'x'); assert.ok(!projectBoq(O.P.list, doc, SRC).rows.some((x) => /Kuplaj/.test(x.item)));
});

test('BOYUTLANDIR kablo adı: 4 damarlı motor hattı 5 damara dönmez; damarı yazılmamış hat 5 damarlı', async () => {
  const { cableLabel } = await import('../src/net/dimension.js');
  assert.equal(cableLabel('NYY 4x4', true, { S: 10 }), 'NYY 4x10'); assert.equal(cableLabel('NYY 3x25+16', true, { S: 35, Spe: 16 }), 'NYY 3x35+16'); assert.equal(cableLabel('NYY 4x16', true, { S: 25, Spe: 16 }), 'NYY 3x25+16');
  assert.equal(cableLabel('NYY 5x4', true, { S: 10 }), 'NYY 5x10'); assert.equal(cableLabel('NYY', true, { S: 10 }), 'NYY 5x10'); assert.equal(cableLabel('NYM 3x2,5', false, { S: 4 }), 'NYM 3x4');
});

test('çizime konan cetvel: uzun denetim satırı tablo genişliğinde bölünür', async () => {
  const { panelEntities, examplePanel } = await import('../src/panel.js'), { CadDocument } = await import('../src/document.js'), { textUnits } = await import('../src/pdftext.js');
  const p = examplePanel(); p.circuits.forEach((c) => { c.L = ''; c.P = ''; }); const h = 2.5, E = panelEntities(new CadDocument(), p, [0, 0], h, [p], null).entities;
  const cizgi = E.filter((e) => e.type === 'LINE' && Math.abs(e.startPoint.y - e.endPoint.y) < 1e-9), tw = Math.max(...cizgi.map((e) => Math.abs(e.endPoint.x - e.startPoint.x)));
  const i = E.findIndex((e) => e.type === 'TEXT' && /^Denetim:/.test(e.text)); assert.ok(i > 0); assert.ok(E.filter((e) => e.type === 'TEXT' && /^ {4}\S/.test(e.text)).length > 0, 'bölündü');
  for (const e of E) if (e.type === 'TEXT' && (/^Denetim:/.test(e.text) || /^ {4}\S/.test(e.text))) assert.ok((textUnits(e.text) / 1000) * (e.textHeight / 0.718) <= tw * 1.02, e.text);
});

test('"Çizimden güncelle": değişiklik yoksa devre sırası da değişmez', async () => {
  const { syncPanel } = await import('../src/electrical.js'), { CadDocument } = await import('../src/document.js');
  const p = pano('X', {}, [yuk('50', 1, 5, 2.5), yuk('6', 1, 5, 2.5)]), r = syncPanel(p, new CadDocument(), 0.001, {});
  assert.deepEqual([r.added, r.changes, p.circuits.map((c) => c.no)], [[], [], ['50', '6']]);
});

test('kaynakta S"kQ ve PkrT boşken yapılan kabul pencerede ve raporda yazar', async () => {
  const { srcAssumeText } = await import('../src/rules/panel-level.js'), { t } = await import('../src/i18n.js'), p = () => [pano('A', { feeder: hat(70, 10) }, [yuk('1', 5, 10, 6)])];
  const r = computeProject(p(), { Sr: 400, uk: 4, Ur: 400, c: 1.1, SkQ: '', Pk: '' }).get('A'); assert.match(srcAssumeText(r, t), /S"kQ girilmedi.*PkrT girilmedi/);
  assert.equal(srcAssumeText(computeProject(p(), { ...SRC }).get('A'), t), ''); assert.equal(srcAssumeText(computeProject(p(), null).get('A'), t), '');
});

test('komut arama kutusu: gündelik sözcük o işin komutunu öne getirir', async () => {
  const { hintFirst } = await import('../src/cmdline/wordhints.js'), { resolveCommand } = await import('../src/editor.js');
  const E = ['MSPACE', 'EXTRUDE', 'DEVRE', 'PANO'].map((primary) => ({ primary })), R = [{ entry: E[0] }, { entry: E[2] }], ad = (q, f) => hintFirst(E, R, q, resolveCommand, f).map((r) => r.entry.primary);
  assert.deepEqual(ad('priz'), ['DEVRE', 'MSPACE']); assert.deepEqual(ad('kaçak akım'), ['PANO', 'MSPACE', 'DEVRE']); assert.deepEqual(ad('çizgi'), ['MSPACE', 'DEVRE']);
  assert.deepEqual(ad('priz', (e) => e.primary !== 'DEVRE'), ['MSPACE', 'DEVRE'], 'inceleme süzgeci');
});

test('PANO: yüzde ve katsayı kutusunda "1.600" / "1.000" ondalık kalır (sınır %1600, cos φ 1000 olmaz); güçte binliktir', async () => {
  const { boxMax } = await import('../src/ui/numinput.js');
  assert.deepEqual([boxMax('limitTotal'), boxMax('cos'), boxMax('uk'), boxMax('P'), boxMax('toString')], [100, 1, 100, null, null]);
  assert.deepEqual(oku('1.600', { max: String(boxMax('limitTotal')) }), [1.6, 0]); assert.deepEqual(oku('4.000', { max: String(boxMax('uk')) }), [4, 0]); assert.deepEqual(oku('1.600', { max: boxMax('P') }), [1600, 1]);
  const { readFileSync } = await import('node:fs');
  for (const f of ['ui/panel-ui.js', 'ui/calc-panel.js', 'ext/dcsys.js', 'ext/gridconn.js', 'ext/losses.js', 'ext/mvprot.js', 'ext/tccview.js', 'ext/harmonics.js', 'ext/pvyield.js', 'main.js']) assert.match(readFileSync(new URL('../src/' + f, import.meta.url), 'utf8'), /max: boxMax\(k\)/, f);
});
