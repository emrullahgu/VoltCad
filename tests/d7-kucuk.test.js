// rc.6 denemelerinden kalan küçük düzeltmeler: RDF tablosu seçimi, kapanan çizimin belleği, PANO'nun sahibi, sayı kutusu ayracı,
// AYDRAPOR'da kısmen eski oda, yardım araması sırası, odak çerçevesi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import v8 from 'node:v8';
import vm from 'node:vm';
import { setup, openDialog } from './_diyalog.js';
import { world, sleep } from './_sekme-world.js';
import { makeFinding } from '../src/rules.js';
import { ratingCheck, cabinetRulePack, analyzeCabinet, panelRating, summaryLines } from '../src/cabinet.js';
import { projectSig, projectKeys, ownerNote, NO_KEY, PROJECTS_KEY } from '../src/tabs/projects.js';
import { numLang, dotDecimal, installNumberInput } from '../src/ui/numinput.js';
import { assembleModel, buildLightReport, complianceRows } from '../src/light/lightreport.js';
import { createHelpSearcher } from '../src/agent/tools/help.js';
import { findHowtos, orderHelp } from '../src/help/howto.js';
import { setLang, parseNum } from '../src/i18n.js';
import { panelDialog, initPanelUI } from '../src/ui/panel-ui.js';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// L1'de 3 × 16 A: IEC 61439-2 RDF 0,9 → 48·0,9 = 43,2 A; IEC 61439-3 RDF 0,8 → 48·0,8 = 38,4 A. Devre sınırı 14,4 A / 12,8 A
const rows = (I = 5) => [1, 2, 3].map((no) => ({ no, phase: 'L1', kind: 'priz', InUsed: 16, I }));
const chk = (rt, I) => ratingCheck({}, { rows: rows(I), main: 63 }, rt);

test('RDF tablosu seçilmediyse: iki tablo aynı sonucu veriyorsa yazılır, ayrılıyorsa kontrol edilemedi', () => {
  const R = chk({ InA: 40 }); // 38,4 ≤ 40 < 43,2
  assert.equal(R.okInA, null); assert.ok(Math.abs(R.sumMax - 43.2) < 1e-9); assert.ok(Math.abs(R.alt.sumMax - 38.4) < 1e-9);
  assert.equal(chk({ InA: 45 }).okInA, true); assert.equal(chk({ InA: 38 }).okInA, false);
  assert.equal(chk({ InA: 40, rdfSel: true }).okInA, false); assert.equal(chk({ InA: 40, rdfTable: '61439-3' }).okInA, true);
  assert.equal(chk({ InA: 40, rdf: 0.8 }).okInA, true, 'elle RDF tabloya bağlı değil');
  assert.deepEqual(chk({ InA: 45 }, 13).items.map((x) => x.over), [null, null, null]); // 12,8 < 13 ≤ 14,4
  assert.deepEqual(chk({ InA: 45 }, 15).items.map((x) => x.over), [true, true, true]);
  assert.deepEqual(chk({ InA: 45 }, 12).items.map((x) => x.over), [false, false, false]);
});

test('RDF tablosu: bulgu seçimi adıyla ister, hata yazmaz; eski projenin varsayılanı seçim sayılmaz ve projeyi değişmiş yapmaz', () => {
  const pn = { name: 'DP-1', feeder: {}, circuits: [], iec61439: { InA: 40, rdfTable: '61439-2' } }, sig = projectSig({ list: [structuredClone(pn)] });
  const run = () => { const A = analyzeCabinet({ pn, res: { rows: rows(13), main: 63, feeder: {} }, cab: {} }); return [A, A.findings.filter((f) => /^PANO\.IN[AC]$/.test(f.code))]; };
  const [A, f] = run();
  assert.deepEqual(f.map((x) => [x.code, x.severity]), [['PANO.INA', 'unchecked'], ['PANO.INC', 'unchecked']]);
  for (const x of f) { assert.match(x.message, /"RDF tablosu" seçin/); assert.equal(x.fix, '', 'karar yokken "InA büyütün" önerilmez'); }
  const rule = cabinetRulePack(() => ({ cab: {} })).rules.find((x) => x.code === 'PANO.INA'), [m] = rule.check({ pn, res: { rows: rows(13), main: 63, feeder: {} } }, {});
  assert.equal(makeFinding(m, rule).fix, ''); assert.equal(m.severity, 'unchecked');
  assert.match(f[0].message, /43,2 A.*38,4 A/); assert.ok(summaryLines(A).some((l) => /43,2 A \? InA/.test(l)));
  assert.equal(projectSig({ list: [pn] }), sig);
  panelRating(pn).rdfSel = true;
  assert.deepEqual(run()[1].map((x) => [x.code, x.severity]), [['PANO.INA', 'error']]);
});

test('kapanan çizim: komut önerisi dizini ve gizli katman paleti belgeyi bellekte tutmaz', async () => {
  v8.setFlagsFromString('--expose-gc'); const gc = vm.runInNewContext('gc');
  const cl = read('src/ext/cmdline.js'); assert.match(cl, /S\.indexDoc = doc && new WeakRef\(doc\)/);
  const host = setup([]); host.modelDoc = null;
  const { registry, setHost } = await import('../src/ext-api.js'), { h } = await import('./_dom.js'), { CadDocument } = await import('../src/document.js');
  const LP = await import('../src/ext/layerpalette.js');
  const box = h('div', {}); document.body.append(box);
  const put = (d) => { host.modelDoc = host.doc = host.editor.doc = d; setHost(host); registry.layersPalette.render(box); };
  let ref;
  (() => { const d = new CadDocument(); d.addLayer('ESKI', '#ff0000'); ref = new WeakRef(d); put(d); })();
  assert.ok(LP._state().ui); assert.ok(box.querySelectorAll('.lp-row').length > 1);
  box.classList.add('hidden'); // başka palet açıldı
  put(new CadDocument());
  assert.equal(box.childNodes.length ?? box.children.length, 0);
  for (let i = 0; i < 5 && ref.deref(); i++) { await sleep(20); gc(); }
  assert.equal(ref.deref(), undefined);
  box.classList.remove('hidden'); registry.layersPalette.render(box);
  assert.ok(box.querySelectorAll('.lp-row').length >= 1); assert.doesNotMatch(box.textContent, /ESKI/);
});

test('başlangıç ekranında PANO: panoların kime ait olduğu yazar; boş ya da bu oturumda girilen projede yazmaz', async () => {
  const w = world(); w.setProject({ list: [{ name: 'DP-7' }], cur: 0 });
  w.store.setItem(PROJECTS_KEY, JSON.stringify({ v: 2, owner: 'c:/is/villa.dxf', map: {} }));
  await sleep(5);
  assert.match(w.tabs.startNote(), /"villa\.dxf" çizimine aittir/); assert.match(ownerNote(NO_KEY), /önceki oturumda kullanılan çizime/); assert.equal(ownerNote(null), '');
  assert.match(ownerNote(projectKeys({ filePath: 'C:\\İş\\VİLLA {name} $&.dxf' })[0]), /"villa \{name\} \$&\.dxf" çizimine/);
  w.setProject({ list: [{ name: 'DP-8' }], cur: 0 }); assert.equal(w.tabs.startNote(), '', 'değiştirildi: yeni çizime geçer');
  w.setProject({ list: [{ name: 'DP-7' }], cur: 0 }); await w.open('A.dxf', 'C:/A.dxf'); assert.equal(w.tabs.startNote(), '', 'çizim açık');

  const { newPanel } = await import('../src/panel.js'), pn = newPanel('DP-7'), host = setup([pn]);
  const ctx = (note) => initPanelUI({ project: host.project(), current: pn, save() {}, ownerNote: () => note, projectResult: () => ({ rows: [], phases: {}, warnings: [] }), descendants: () => new Set() });
  ctx('KİMİN'); assert.match((await openDialog(host, () => { panelDialog(); })).querySelector('[data-owner]').textContent, /KİMİN/);
  ctx(''); assert.equal((await openDialog(host, () => { panelDialog(); })).querySelector('[data-owner]') ?? null, null);
});

test('sayı kutusu: ayraç arayüz dilinden; virgül ve nokta aynı değeri verir', () => {
  assert.equal(numLang(), null); assert.equal(dotDecimal('3,75'), null, 'Türkçe kutu virgülü kendisi okur');
  try {
    for (const l of ['en', 'ar', 'ja', 'zh-CN', 'ko']) { setLang(l, { persist: false }); assert.equal(numLang(), 'en', l); }
    let fn; const out = [], root = { addEventListener: (k, f) => { assert.equal(k, 'beforeinput'); fn = f; }, execCommand: (...a) => out.push(a[2]) };
    installNumberInput(root, {});
    const yaz = (data, type = 'number') => { let p = false; fn({ data, target: { type }, preventDefault: () => { p = true; } }); return p; };
    assert.ok(yaz(',')); assert.ok(yaz('3,75')); assert.ok(yaz('-0٫5')); assert.deepEqual(out, ['.', '3.75', '-0.5']);
    for (const d of ['.', '3.75', '1,234.5', '1,234,567', null]) assert.equal(yaz(d), false, String(d)); // belirsiz metne dokunulmaz
    assert.equal(yaz(',', 'text'), false);
    setLang('en', { persist: false }); out.length = 0; // bütün yapıştırılan "12,500" metin kutularındaki gibi okunur (parseNum): İngilizcede binlik
    for (const d of ['12,500', '-1,234', '0,125', '1234,567']) { assert.ok(yaz(d)); assert.equal(+out.at(-1), parseNum(d), d); }
    assert.deepEqual(out, ['12500', '-1234', '0.125', '1234.567']);
    for (const l of ['de', 'fr', 'ru']) { setLang(l, { persist: false }); assert.equal(numLang(), null, l); assert.equal(yaz('3,75'), false, l); }
  } finally { setLang('tr', { persist: false }); }
  assert.match(read('electron/main.cjs'), /enableBlinkFeatures: 'LangAttributeAwareFormControlUI'/); // lang özniteliği masaüstünde bununla geçerli
  for (const f of ['src/main.js', 'src/text/editorui.js', 'src/ext/cmdline.js']) assert.match(read(f), /numLang\(\)/, f);
});

test('AYDRAPOR: yüzeylerin bir bölümü eskiyse adı yazılır, odaya son karar verilmez', async () => {
  const S = [
    { uid: 'T1', name: 'Masa', role: 'task', measure: 'Eh', n: 20, Em: 560, Emin: 420, Emax: 650, Uo: 0.75, g2: 0.65, area: 4, reqEm: 500, reqUo: 0.6, ok: true, MF: 0.8 },
    { uid: 'T1:s', parent: 'T1', name: 'Yakın', role: 'surround', measure: 'Eh', n: 30, Em: 250, Emin: 80, Emax: 400, Uo: 0.32, g2: 0.2, reqEm: 300, reqUo: 0.4, ok: false },
    { uid: 'T1:b', parent: 'T1', name: 'Arka', role: 'background', measure: 'Eh', n: 30, Em: 150, Emin: 80, Emax: 200, Uo: 0.5, g2: 0.4, reqEm: 100, reqUo: 0.1, ok: true },
  ];
  const model = (stale) => assembleModel({ calcResults: S.map((x) => ({ ...x, ...(stale.includes(x.name) ? { stale: 'armatürler değişti', ok: null } : {}) })), surfDefs: {}, lums: [], photometry: { runs: [] }, options: {} });
  assert.equal(model([]).rooms[0].ok, false, 'güncel: yakın çevre uygun değil');
  const M = model(['Arka']), R = M.rooms[0]; // yakın çevre hâlâ uygun değil, yine de son karar yok
  assert.equal(R.ok, null); assert.deepEqual(R.old, [{ name: 'Arka', why: 'armatürler değişti' }]);
  assert.ok(M.warnings.some((w) => /Masa: bir bölümü BAYAT.*Arka \(armatürler değişti\)/.test(w))); assert.ok(!M.warnings.some((w) => /Yakın/.test(w)));
  assert.equal(complianceRows(M)[0].resultText, 'BAYAT');
  assert.deepEqual(R.surfaces.map((s) => s.ok), [true, false, null], 'güncel yüzeylerin satırı kalır');
  const M2 = model(['Masa']); assert.equal(M2.rooms[0].ok, null); assert.ok(M2.warnings.some((w) => /bir bölümü BAYAT.*Masa \(/.test(w)));
  const all = model(['Masa', 'Yakın', 'Arka']); assert.equal(all.rooms[0].ok, null); assert.deepEqual(all.rooms[0].old, []); assert.ok(all.warnings.some((w) => /hesap yüzeyi sonucu BAYAT/.test(w)));
  assert.ok((await buildLightReport(M).build()).length > 1000);
});

test('yardım araması: önce komutun sayfası, sonra o komutla yapılan iş, en sonda yalnız anan işler', () => {
  const s = createHelpSearcher(JSON.parse(read('src/agent/help-index.json')));
  assert.equal(s.search('HATCH')[0].file, 'docs/features/hatch2.md'); // "| **H / BH / HATCH** |" satırı da komutu tanımlar
  const g = findHowtos('PANO'); assert.ok(g.length > 1);
  const L = orderHelp('PANO', g, s.search('PANO', { limit: 10 }).filter((r) => !/nasil-yapilir/.test(r.file)), (c) => c === 'PANO');
  assert.equal(L[0].doc.file, 'docs/features/pano-tutarlilik.md');
  const i = L.findIndex((x) => x.guide), at = (t) => L.findIndex((x) => x.guide?.title === t);
  assert.equal(L[i].guide.title, 'Pano cetveli ve tek hat şeması'); assert.ok(L.slice(0, i).every((x) => x.doc.level >= 3));
  assert.ok(at('Sembolleri devreye bağla') > L.findLastIndex((x) => x.doc)); assert.equal(L.filter((x) => x.guide).length, g.length, 'hiçbir iş düşmez');
  const q = 'gerilim düşümü', T = orderHelp(q, findHowtos(q), s.search(q)); assert.equal(T[0].guide.title, 'Gerilim düşümü ve kablo kesiti'); // konu araması
});

test('kaydırma alanının odak çerçevesi içeriğin dışında çizilir', () => {
  assert.match(read('src/style.css'), /:where\(\.dlg div:focus-visible\) \{ outline-offset: 3px; \}/);
});

test('dar ekranda sekme düzeni: içerik sekme görünür olduktan sonra çizilir (gizli katman paleti boşaltıldığı için boş kalmasın)', () => {
  const src = read('src/main.js'), fn = src.slice(src.indexOf('function showTab(name) {'), src.indexOf('// Katmanlar: palet'));
  const body = (id, hidden) => ({ id, dataset: {}, hidden, classList: { toggle(c, on) { if (c === 'hidden') this.o.hidden = on; } } });
  const all = [body('tab-layers', true), body('tab-props', false)]; for (const b of all) b.classList.o = b;
  let seen = null;
  new Function('app', 'document', 'window', '$', 'renderTab', `${fn}; showTab('layers');`)({}, { querySelectorAll: (q) => (q === '.tab-body' ? all : []) }, { matchMedia: () => ({ matches: false }) }, () => null, () => { seen = all[0].hidden; });
  assert.equal(seen, false); assert.equal(all[1].hidden, true);
});
