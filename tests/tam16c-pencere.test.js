// GPT tam denetim 16, bulgu 14-19: eğri birimi, ayrılmış kaynak adı, eklenen işletme modları, doluluk sınırı, eski ön kontrol, tablo onayı.
// Beklenen değerler elle hesaplanmıştır (yanlarında yazılı).
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog, settle, change, registry, El } from './_diyalog.js';
import { newPanel, examplePanel, computePanel } from '../src/panel.js';
import { CadDocument } from '../src/document.js';
import { frameEntities } from '../src/titleblock.js';
import { openWindow } from '../src/ext/tccview.js';
import { mergeCurveCsv, parseCurveCsv } from '../src/tcc/tables.js';
import { newTccDevice, tripModel } from '../src/tcc/devices.js';
import { WIZ_SAMPLE, buildWizardProject, mergeBuild, nameProblem } from '../src/net/agwizard.js';
import { buildNetModel, normalizeNet } from '../src/net/model.js';
import { modesOf, topology } from '../src/net/opmodes.js';
import '../src/ext/agtasarim.js';
import { trayDefine } from '../src/ext/sweeptray.js';
import { trayOf } from '../src/tray3d.js';
import { PC, runNow, _render } from '../src/ext/precheck.js';
import { RI } from '../src/ext/revimpact.js';
import '../src/ext/busbar.js';
import { commCfg } from '../src/ext/pvcomm.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';
import { _openDialog as reaktif } from '../src/ext/reactivepenalty.js';
import { analyzeReactive, normalizeTable, DEFAULT_TABLE, buildReactivePdf } from '../src/reactivepenalty.js';

const si = globalThis.setInterval;
globalThis.setInterval = (...a) => { const q = si(...a); q.unref?.(); return q; };
const btn = (box, re) => box.querySelectorAll('button').find((b) => re.test(b.textContent));
const pano = (name, o = {}) => Object.assign(newPanel(), { name, circuits: [] }, o);

// ---------------------------------------------------------------- 14
const csv = (text) => parseCurveCsv(text);
test('14: tek eğri içe aktarılınca iki eğri tek birimde kalır (iki yönde, In ile)', () => {
  // cihaz A birimli, In = 100 A; dosya ×In: 2×100 = 200 A, 5×100 = 500 A
  const a = mergeCurveCsv({ unit: 'A', min: [[200, 10], [500, 1]], max: [] }, csv('egri;I/xIn;t\nmax;2;20\nmax;5;2'), 100);
  assert.deepEqual(a.curves, { unit: 'A', min: [[200, 10], [500, 1]], max: [[200, 20], [500, 2]] });
  // ters yön: cihaz ×In, dosya A: 300/100 = 3
  const b = mergeCurveCsv({ unit: 'xIn', min: [], max: [[3, 8]] }, csv('min;300;4'), 100);
  assert.deepEqual(b.curves, { unit: 'xIn', min: [[3, 4]], max: [[3, 8]] });
  // yalnız max taşıyan ikinci dosya: eski max, min olur ve o da korunan eğridir
  assert.deepEqual(mergeCurveCsv({ unit: 'A', min: [], max: [[200, 10]] }, csv('xIn;t\n2;20'), 100).curves, { unit: 'A', min: [[200, 10]], max: [[200, 20]] });
  // iki eğri birden gelirse ya da cihaz boşsa dosyanın birimi geçerlidir, In gerekmez
  assert.deepEqual(mergeCurveCsv({ unit: 'A', min: [[1, 1]], max: [[2, 2]] }, csv('egri;xIn;t\nmin;2;5\nmax;2;9'), null).curves, { unit: 'xIn', min: [[2, 5]], max: [[2, 9]] });
  assert.equal(mergeCurveCsv({ unit: 'A', min: [], max: [] }, csv('xIn;t\n2;20'), null).curves.unit, 'xIn');
  for (const In of [0, null, '', undefined]) assert.match(mergeCurveCsv({ unit: 'A', min: [[200, 10]], max: [] }, csv('egri;xIn;t\nmax;2;20'), In).error, /In girilmemiş/);
});
test('14: pencere: 500 A\'de en geç açma 2 s kalır, en erken eğri kaybolmaz; In yoksa hiçbir şey değişmez', async () => {
  const host = setup([pano('DP')]), kaydet = document.createElement;
  const ac = async (In) => {
    const d = newTccDevice('POINTS', { In }); d.curves = { unit: 'A', min: [[200, 10], [500, 1]], max: [[200, 20], [500, 2]] };
    host.project().ext = { tcc: { devices: [d], Ik: { max: 3000, min: 100, from: 'elle', panel: '' } } };
    const box = await openDialog(host, openWindow), h = host.h;
    host.h = (tag, a, ...k) => { const e = h(tag, a, ...k); if (tag === 'input' && a?.type === 'file') e.click = () => { e.files = [{ name: 'e.csv', text: async () => 'egri;xIn;t\nmax;2;20\nmax;5;2' }]; e.onchange?.(); e.fire('change'); }; return e; };
    try { btn(box, /CSV içe aktar…/).fire('click'); await settle(); await settle(); } finally { host.h = h; document.createElement = kaydet; }
    return host.project().ext.tcc.devices[0];
  };
  const d = await ac(100);
  assert.equal(d.curves.unit, 'A'); assert.deepEqual(d.curves.max, [[200, 20], [500, 2]]); assert.equal(d.source.ref, 'e.csv');
  const M = tripModel(d); assert.ok(Math.abs(M.tmin(500) - 1) < 1e-6 && Math.abs(M.tmax(500) - 2) < 1e-6);
  host.bad.length = 0;
  const y = await ac(0);
  assert.equal(y.curves.unit, 'A'); assert.deepEqual(y.curves.max, [[200, 20], [500, 2]]); assert.notEqual(y.source.ref, 'e.csv'); assert.match(host.bad.join(), /In girilmemiş/);
});

// ---------------------------------------------------------------- 15
test('15: ayrılmış ad yedek kaynağa verilemez; kaynak sessizce kaybolmaz', () => {
  for (const name of ['TR', 'SRC', 'tr', 'src', ' Tr ']) {
    const B = buildWizardProject({ ...WIZ_SAMPLE, backup: { ...WIZ_SAMPLE.backup, name } });
    assert.ok(B.issues.some((i) => i.code === 'reservedName' && i.severity === 'error' && /ayrılmıştır/.test(i.text)), name);
    assert.ok(nameProblem(name, 'source')); assert.equal(nameProblem(name, 'panel'), ''); // pano adı çakışmaz (düğüm P:TR)
  }
  const B = buildWizardProject(WIZ_SAMPLE); assert.equal(B.net.sources.length, 1); assert.ok(!B.issues.some((i) => i.severity === 'error'));
  const kapali = buildWizardProject({ ...WIZ_SAMPLE, backup: { on: false, name: 'TR' } }); assert.ok(!kapali.issues.some((i) => i.code === 'reservedName'));
});
test('15: pencere: ayrılmış ve geçersiz ad reddedilir, eski ad kalır', async () => {
  const host = setup([pano('X')]);
  host.project().ext = { agtasarim: { wizard: structuredClone(WIZ_SAMPLE) } };
  const box = await openDialog(host, registry.actions.agtasarim);
  const alan = (v) => box.querySelectorAll('input').find((i) => i.value === v);
  for (const v of ['TR', 'src', 'G 1', '']) {
    host.bad.length = 0; const el = alan('G1'); await change(el, v); assert.equal(el.value, 'G1', v); assert.equal(host.bad.length, 1, v);
  }
  await change(alan('G1'), 'JEN-1'); assert.ok(alan('JEN-1'));
  btn(box, /^2. /).fire('click'); await settle();
  host.bad.length = 0; const ana = box.querySelectorAll('input').filter((i) => i.value === 'ADP')[1]; // ilki favori adı
  await change(ana, 'ANA PANO'); assert.equal(ana.value, 'ADP'); assert.match(host.bad.join(), /Eski ad korundu/);
});

// ---------------------------------------------------------------- 16
const ekle = (list, net, W = WIZ_SAMPLE) => { const B = buildWizardProject(W); const m = mergeBuild({ list: structuredClone(list), source: { Sr: 630, uk: 6, SkQ: 500 } }, net, B, { mode: 'append' }); assert.ok(m.ok); return m; };
const modelOf = (m) => buildNetModel({ project: m.project, net: m.net });
const besleyen = (M, mode, bus) => topology(M, mode).supply.get(bus);
test('16: eklenen ağ işletme modlarını getirir (acil: M:ADP açık, Q:G1 kapalı)', () => {
  const m = ekle([pano('ESKI')], null), M = modelOf(m), em = m.net.modes.find((x) => x.kind === 'emergency');
  assert.deepEqual([em.sw['M:ADP'], em.sw['Q:G1']], ['open', 'closed']);
  assert.equal(m.net.modes.find((x) => x.id === m.net.activeMode).kind, 'normal');
  assert.deepEqual(besleyen(M, em, 'P:ADP'), ['SRC:G1']); assert.deepEqual(besleyen(M, em, 'P:ESKI'), ['TR']); // öbür pano trafoda kalır
  assert.deepEqual(besleyen(M, m.net.modes[0], 'P:ADP'), ['TR']);
});
test('16: mevcut modların sonucu değişmez; çakışan kaynak, mod kimliği ve ad ayrılır', () => {
  const eskiNet = normalizeNet({ sources: [{ id: 'G1', kind: 'gen', name: 'G1', bus: 'ESKI', role: 'backup' }],
    switches: { 'M:ADP': { normal: 'open', locked: true } }, // silinmiş eski ADP'nin kaydı
    modes: [{ id: 'NORMAL', name: 'Normal işletme', kind: 'normal', sw: { 'Q:G1': 'open' } }, { id: 'EM-G1', name: 'G1 ile acil besleme', kind: 'emergency', sw: { 'M:ESKI': 'open', 'Q:G1': 'closed', 'M:ADP': 'open' } }], activeMode: 'EM-G1' });
  const m = ekle([pano('ESKI')], eskiNet), M = modelOf(m), id = (k) => m.net.modes.find((x) => x.id === k);
  assert.equal(m.net.activeMode, 'EM-G1'); assert.deepEqual(m.net.modes.map((x) => x.id), ['NORMAL', 'EM-G1', 'EM-G1-2']);
  assert.deepEqual(besleyen(M, id('EM-G1'), 'P:ESKI'), ['SRC:G1']); assert.deepEqual(besleyen(M, id('EM-G1'), 'P:ADP'), ['TR']);
  const y = id('EM-G1-2'); assert.equal(y.name, 'G1-2 ile acil besleme');
  assert.deepEqual([y.sw['Q:G1'], y.sw['Q:G1-2'], y.sw['M:ADP']], ['open', 'closed', 'open']);
  assert.deepEqual(besleyen(M, y, 'P:ADP'), ['SRC:G1-2']); assert.deepEqual(besleyen(M, y, 'P:ESKI'), ['TR']);
  for (const x of modesOf(M)) assert.ok(!topology(M, x).issues.some((i) => i.severity === 'error'), x.id);
});
test('16: aynı adlı başka mod varsa yeni mod ayrı adla gelir ve söylenir', () => {
  const m = ekle([pano('ESKI')], normalizeNet({ modes: [{ id: 'EM-G1', name: 'G1 ile acil besleme', kind: 'other', sw: {} }] }));
  assert.deepEqual(m.net.modes.map((x) => x.id), ['EM-G1', 'NORMAL', 'EM-G1-2']); assert.equal(m.net.modes[2].name, 'G1 ile acil besleme (2)');
  assert.ok(m.errors.some((e) => /işletme modu projede zaten var/.test(e))); assert.equal(m.net.activeMode, 'EM-G1');
});
test('16: 40 karakterli çakışan kaynak adı kaybolmaz; asıl besleme kaynağı mevcut giriş şalterini korur', () => {
  const ad = 'G'.repeat(40), W = { ...WIZ_SAMPLE, backup: { ...WIZ_SAMPLE.backup, name: ad } };
  const m = ekle([pano('ESKI')], normalizeNet({ sources: [{ id: ad, kind: 'gen', bus: 'ESKI' }, { id: 'S2', kind: 'grid', bus: 'ESKI', role: 'normal' }] }), W);
  assert.equal(m.net.sources.length, 3); assert.ok(modelOf(m).switches.has('Q:S2')); // iki kök olunca M:ESKI'yi devralmaz
});

// ---------------------------------------------------------------- 17
async function tavaPenceresi() {
  const doc = new CadDocument(); doc.units = 4;
  doc.addEntities('t', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1000, y: 0, z: 0 } }]);
  const id = [...doc.items.keys()][0]; trayDefine(doc, [id], { w: 300, h: 60, kind: 'tava', name: 'T1', fill: 0.3 });
  const host = setup([pano('X')], doc); let done;
  host.openDlg = (fn) => new Promise((res) => { const f = new El('form'); document.body.append(f); fn(f, (v) => { done = v; res(v); }, () => {}); host.open = f; });
  const box = await openDialog(host, () => registry.actions.trayDefine({ ...host.editor, sel: new Set([id]) }));
  const alan = box.querySelectorAll('input'); // w, h, ad, doluluk, kot
  return { doc, id, host, alan, uygula: async () => { done = undefined; btn(box, /^Uygula$/).fire('click'); await settle(); return done; }, tava: () => trayOf(doc.items.get(id).e) };
}
test('17: okunamayan ya da sınır dışı doluluk reddedilir, %30 kalır; boş = proje sınırı', async () => {
  for (const v of ['30%', 'abc', '0', '150', '-5']) {
    const P = await tavaPenceresi(); P.alan[3].value = v;
    assert.equal(await P.uygula(), undefined, v); assert.equal(P.alan[3].value, '30', v); assert.equal(P.host.bad.length, 1, v); assert.equal(P.tava().fill, 0.3, v);
  }
  const a = await tavaPenceresi(); a.alan[3].value = ''; assert.ok(await a.uygula()); assert.equal(a.tava().fill, null);
  const b = await tavaPenceresi(); b.alan[3].value = '45'; await b.uygula(); assert.equal(b.tava().fill, 0.45); assert.deepEqual(b.host.bad, []);
});
test('17: aynı pencerenin genişlik, yükseklik ve kot alanları', async () => {
  for (const [i, v, once] of [[0, '', '300'], [0, '6000', '300'], [1, 'x', '60'], [4, '3m', '']]) {
    const P = await tavaPenceresi(); P.alan[i].value = v; assert.equal(await P.uygula(), undefined, v); assert.equal(P.alan[i].value, once); assert.equal(P.host.bad.length, 1);
  }
  const P = await tavaPenceresi(); P.alan[4].value = '2500'; const r = await P.uygula(); assert.equal(r.elev, 2500);
});

// ---------------------------------------------------------------- 18
const FULL = { PROJE: 'Konut', YER: 'Ada 1 Parsel 2', PAFTA_NO: '01', PAFTA_ADI: 'Zemin kat', OLCEK: '1/100', MUELLIF: 'Müh. A', YAPI_SAHIBI: 'B', TARIH: '2026-12-22', CIZEN: 'C', KONTROL: 'D', REV: '0' };
function temiz() {
  const d = new CadDocument(); d.units = 4; d.addLayer('E-LINYE', '#ff5050'); d.addLayer('E-PANO', '#ffffff');
  d.addEntities('t', [{ type: 'LINE', layer: 'E-LINYE', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1000, y: 0, z: 0 } }]);
  d.layouts.push({ name: 'Pafta1', entities: frameEntities(d, 420, 297, FULL), viewports: [{ viewportCenter: { x: 200, y: 150, z: 0 }, width: 200, height: 100, viewHeight: 10000, displayCenter: { x: 0, y: 0 } }] });
  const p = { ...examplePanel(), Ze: 0.2, Ik3: 5 }, r = computePanel(p).rows; p.circuits = p.circuits.map((c, i) => ({ ...c, In: r[i].InUsed, i2t: 20000 }));
  const host = setup([p], d); host.project().meta = { project: 'Konut', location: 'Ada 1', owner: 'B', author: 'Müh. A' };
  const el = new El('div'); document.body.append(el); _render(el); runNow({ quiet: true });
  return { d, host, el, eski: () => /sonuç eski/.test(el.textContent), yesil: () => el.querySelectorAll('b').some((b) => /\bok\b/.test(b.className || b.getAttribute?.('class') || '')) };
}
test('18: antet alanı silinince açık sekmedeki "hazır" sonucu eski olarak işaretlenir; yeniden kontrol temizler', () => {
  const T = temiz(); assert.equal(PC.res.status, 'ready'); assert.ok(!T.eski() && T.yesil());
  const pd = T.d.paperDoc(T.d.layouts[0]), it = [...pd.items.values()].find((x) => x.e.attribs?.some((a) => a.tag === 'YER')), e = structuredClone(it.e);
  e.attribs.find((a) => a.tag === 'YER').text = '';
  pd.commit('Antet', [{ id: it.id, before: it.e, after: e }]);
  assert.ok(T.eski() && !T.yesil()); assert.equal(PC.res.status, 'ready'); // denetim yeniden çalışmadı
  runNow({ quiet: true }); assert.ok(!T.eski()); assert.equal(PC.res.status, 'blocked');
});
test('18: proje, profil, yok sayma ve katman değişikliği de eskitir; değişiklik yoksa uyarı yok', () => {
  let T = temiz(); registry.rulesProject(); _render(T.el); assert.ok(!T.eski());
  T.host.project().list[0].Ze = 5; registry.rulesProject(); assert.ok(T.eski()); // kayıt kancası, sekme yeniden çizilmeden
  T = temiz(); T.host.project().ext = { precheck: { profiles: { edas: { titleRequired: ['PROJE'] } } } }; _render(T.el); assert.ok(T.eski());
  T = temiz(); (T.host.project().ext ||= {}).rules = { ignored: { 'X|1': { note: 'n' } } }; _render(T.el); assert.ok(T.eski());
  T = temiz(); T.d.layers.get('E-LINYE').frozen = true; _render(T.el); assert.ok(T.eski());
  T = temiz(); T.d.undo(); assert.ok(T.eski());
});
test('18: revizyon etki raporu: geçerli çizimle yapılan karşılaştırma eskiyince PDF yazılmaz', async () => {
  const { docStamp } = await import('../src/docstamp.js'), { _watch } = await import('../src/ext/revimpact.js'), T = temiz(), S = [];
  T.host.app.message = (m, bad) => { if (bad) S.push(m); };
  RI.last = { summary: '' }; RI.stamp = docStamp(T.d); _watch.arm(T.d);
  T.d.addEntities('t', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 9, y: 0, z: 0 } }]);
  registry.actions.revimpactpdf(); await settle(); assert.match(S.join(), /rapor eski/); RI.last = null;
});

// ---------------------------------------------------------------- 19
async function reaktifPencere() {
  const host = setup([pano('X')]); let kayit = 0; host.saveProject = () => { kayit++; };
  host.project().ext = { reactive: { rows: [{ period: 'Ocak', Wa: 1000, Wri: 180, Wrc: 0 }], table: { ...structuredClone(DEFAULT_TABLE), verified: true, groups: [{ key: 'a', label: 'A', limits: null, priceInd: 2, priceCap: 3 }, { key: 'b', label: 'B', limits: { ind: 33, cap: 20 }, priceInd: 2, priceCap: 3 }, { key: 'c', label: 'C', limits: null, priceInd: 2, priceCap: 3 }] }, group: 'a' } };
  const box = await openDialog(host, reaktif), st = host.project().ext.reactive;
  const say = () => box.querySelectorAll('input').filter((i) => i.type === 'number' || i.getAttribute?.('type') === 'number');
  return { host, box, st, say, sel: () => box.querySelectorAll('select'), kutu: () => box.querySelectorAll('input').find((i) => i.type === 'checkbox' || i.getAttribute?.('type') === 'checkbox'), kayit: () => kayit };
}
test('19: sınır, bedellendirme, fiyat, başka değerli grup ve para birimi onayı düşürür; öneri ayarı ve fatura satırı düşürmez', async () => {
  const dene = async (ad, fn, beklenen) => {
    const P = await reaktifPencere(); assert.equal(P.st.table.verified, true); assert.doesNotMatch(P.box.textContent, /DOĞRULANMALI/);
    await fn(P); assert.equal(P.st.table.verified, beklenen, ad); assert.equal(/DOĞRULANMALI/.test(P.box.textContent), !beklenen, ad); assert.equal(!!P.kutu().checked, beklenen, ad);
    return P;
  };
  const P = await dene('sınır', async (p) => { p.alan = p.say()[0]; p.alan.value = '25'; p.alan.fire('input'); }, false);
  assert.equal(P.st.table.limits.ind, 25); assert.equal(P.say()[0], P.alan); assert.equal(P.kayit(), 1); // alan yerinde (odak kaybolmaz), sınır ve onay tek kayıtta: tek geri alma adımı
  for (const i of [1, 2, 3]) await dene(`alan ${i}`, (p) => change(p.say()[i], '7'), false);
  await dene('bedellendirme', (p) => change(p.sel()[1], 'excess'), false);
  await dene('grup b', (p) => change(p.sel()[0], 'b'), false);
  await dene('grup c (aynı sınır ve fiyat)', (p) => change(p.sel()[0], 'c'), true);
  await dene('para birimi', (p) => change(p.box.querySelectorAll('input').find((i) => i.value === 'TL'), 'EUR'), false);
  await dene('fatura satırı', (p) => change(p.say()[4], '2000'), true);
  const Q = await reaktifPencere(); await change(Q.say()[0], '25');
  const A = analyzeReactive({ rows: Q.st.rows, table: Q.st.table, group: 'a' }); assert.ok(A.advice.includes('verifyTable')); assert.ok((await buildReactivePdf(A, {})).length > 1000);
  Q.kutu().checked = true; Q.kutu().fire('change'); await settle(); assert.equal(Q.st.table.verified, true); assert.doesNotMatch(Q.box.textContent, /DOĞRULANMALI/);
});
test('19: varsayılana dönen geçersiz değer doğrulanmış sayılmaz; geçerli tablo onaylı kalır', () => {
  const v = (o) => normalizeTable({ verified: true, limits: { ind: 20, cap: 15 }, billing: 'all', ...o }).verified;
  assert.equal(v({}), true); assert.equal(v({ groups: [{ key: 'a', priceInd: null, priceCap: '' }] }), true);
  assert.equal(v({ limits: { ind: 250, cap: 15 } }), false); assert.equal(v({ limits: { ind: null, cap: 15 } }), false); assert.equal(v({ billing: 'xyz' }), false);
  assert.equal(v({ groups: [{ key: 'a', priceInd: -1 }] }), false); assert.equal(v({ groups: [{ key: 'a', limits: { ind: 'x', cap: 1 } }] }), false);
});
test('19 (aynı neden): yangın kuralı değeri değişince "yönetmelikle doğruladım" onayı düşer', async () => {
  for (const [alan, v] of [['duMax', '4'], ['thetaFire', '900']]) {
    const host = setup([pano('X')]), box = await openDialog(host, registry.actions.firerule), al = (k) => box.querySelector(`[data-fr="${k}"]`);
    const onay = al('verified'); onay.checked = true; onay.fire('change'); await settle();
    const kural = () => Object.values(host.project().ext).find((x) => x && 'thetaFire' in x);
    assert.equal(kural().verified, true, alan);
    await change(al(alan), v); assert.equal(kural()[alan], +v); assert.equal(kural().verified, false, alan); assert.ok(!al('verified').checked);
  }
});
test('19 (aynı neden): FV yalıtım sınırı değişince "sınırları doğruladım" onayı düşer', async () => {
  const host = setup([pano('X')]);
  host.project().ext = { pvstrings: { v: 1, cur: 'fv-1', designs: [{ id: 'fv-1', name: 'A', module: { ...MOD, cellsSeries: 108 }, inverter: { ...INV }, site: { ...SITE }, config: { ns: 18, np: 2, nInv: 1, mpptsUsed: 1 } }] } };
  const box = await openDialog(host, registry.actions.pvcomm), chk = box.querySelector('[data-k="risoVerified"]'), riso = () => commCfg('fv-1').riso;
  chk.checked = true; chk.fire('change'); await settle(); assert.equal(riso().verified, true);
  await change(box.querySelector('[data-pvc="riso"]').querySelectorAll('input').find((i) => i.attrs?.['data-k'] === 'min' || i.getAttribute?.('data-k') === 'min'), '2');
  assert.ok(riso().rows.some((r) => r.min === 2)); assert.equal(riso().verified, false); assert.ok(!chk.checked);
});
