// rc.7 kapanış turu (hesap): güzergâh payı, raporda alt sınır akım, bölüm başlığı, mesnet hükmü, yalnız açılan pencereler
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog, settle, change, registry, h, El } from './_diyalog.js';
import { projectSaved } from '../src/ext-api.js';
import { projectSig } from '../src/tabs/projects.js';
import { CadDocument } from '../src/document.js';
import { newPanel, exampleCircuits, computeProject } from '../src/panel.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { busbarForces } from '../src/busbar-calc.js';
import { comparePanels } from '../src/compare.js';
import { getPack } from '../src/rules.js';
import { readdirSync, readFileSync } from 'node:fs';
import { setOutLang, addCatalog } from '../src/i18n.js';
import { showCalcKind, insertCalcNote } from '../src/ui/calc-panel.js';
import { assembleModel, lightReportPdf } from '../src/light/lightreport.js';
import { readPdf, allText } from './_pdfread.js';
import '../src/ext/pvcomm.js';
import '../src/ext/gridconn.js';
import '../src/ext/pvlayout.js';
import { cabinetOf, placeFrontView } from '../src/ext/cabinet.js';
import { renamePanel } from '../src/panelkeys.js';

const bekle = (ms) => new Promise((r) => { setTimeout(r, ms); });

test('gerilim düşümü: güzergâh payı sonuçta bir kez kullanılır; pencere ve çizimdeki not kullanılan boyu yazar', async () => {
  const doc = new CadDocument(), [id] = doc.addEntities('h', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 100000, y: 0 } }]);
  const H = setup([], doc); showCalcKind('vd'); await settle();
  const kok = document.querySelector('#tab-calc'), ins = kok.querySelectorAll('input'), L = ins[4], pay = ins[5];
  const s = () => kok.querySelector('.result').textContent, dugme = (re) => kok.querySelectorAll('button').find((b) => re.test(b.textContent));
  const yaz = async (l, p) => { await change(L, l); await change(pay, p); return s(); };
  assert.match(await yaz('100', '0'), /L {2}= 100(,0+)? m.*2,81 {2}≤ %3.*UYGUN/s);
  const r = await yaz('100', '10'); assert.match(r, /UYGUN DEĞİL/); assert.match(r, /L {2}= 110(,0+)? m \(güzergâh payı %10 dahil\)/);
  const pct = (x) => /%e = ([\d,]+)/.exec(x)[1]; assert.equal(pct(r), pct(await yaz('110', '0')));
  for (const p of ['-50', '']) { assert.match(await yaz('100', p), /KONTROL EDİLEMEDİ.*Güzergâh payı/s); assert.equal(dugme(/çizime yaz/).disabled, true); }
  // seçimden alınan boy paysızdır: iki kez basmak ya da payı sonradan değiştirmek payı katlamaz
  await yaz('1', '10'); H.editor.sel.add(id); dugme(/Seçimden/).click(); dugme(/Seçimden/).click();
  const net = +L.value; assert.match(s(), /güzergâh payı %10 dahil/); const a = pct(s()); await yaz(String(net * 1.1), '0'); assert.equal(pct(s()), a);
  await yaz('100', '10'); insertCalcNote();
  const not = [...doc.items.values()].map((x) => x.e).find((e) => e.type === 'MTEXT').text;
  assert.match(not, /L=110(,0)? m \(güzergâh payı %10 dahil\)/); assert.match(not, /UYGUN DEĞİL/);
  await yaz('50', '0');
});

test('PDF: ana başlık, ardından gelen alt başlık ve içerikten ayrı sayfada kalmaz', async () => {
  for (let y = 0; y < 60; y += 3) {
    const D = new PdfDoc({ title: 'x' }); D.y = D.mb + 6 + y;
    D.heading('3. Pano hesap cetvelleri'); D.heading('3.1 DP-1 panosu', 2); D.para('İçerik', 9);
    const r = await readPdf(await D.build()), nerede = (q) => r.pages.findIndex((p) => p.text.includes(q));
    assert.equal(nerede('cetvelleri'), nerede('DP-1'), `kalan ${y} mm`); assert.equal(nerede('DP-1'), nerede('İçerik'), `kalan ${y} mm`);
  }
});

test('bara kuvveti: mesnet dayanımı girilmemişse hüküm UYGUN ile başlamaz; sağlanmayan gerilme yine kesindir', () => {
  const o = { ip: 20, a: 0.1, l: 0.4, b: 40, d: 10, n: 1 };
  for (const Fsupport of ['', null, undefined]) { const r = busbarForces({ ...o, Fsupport }); assert.equal(r.pass, null); assert.match(r.missing.join(), /Mesnet dayanımı/); }
  assert.equal(busbarForces({ ...o, ip: 200 }).pass, false); assert.equal(busbarForces({ ...o, Fsupport: 1e5 }).pass, true);
});

test('GESTEST, GESTOPRAK, GESBAGLANTI, GESSIRA, güneş konumu: yalnız açmak projeyi değiştirmez, değer yazmak değiştirir', async () => {
  const { currentDesign } = await import('../src/ext/pvstrings.js');
  for (const k of ['pvcomm', 'pvearth', 'gridconn', 'pvpitch', 'pvsun']) {
    const H = setup([{ ...newPanel(), name: 'P1' }]); currentDesign(); H.project().ext = structuredClone(H.project().ext); // dosyadan açılmış gibi
    let kok = null; if (k === 'gridconn') { kok = new El('div'); document.body.append(kok); const el = h('button', { class: 'tab', 'data-tab': 'x-gridconn', onclick: () => registry.tabs.find((x) => x.key === k).render(kok) }); document.body.append(el); }
    const once = projectSig(H.project()); H.saveProject = () => projectSaved();
    await openDialog(H, () => { registry.actions[k](H.editor, H.app); }); kok ||= H.open; assert.ok(kok.querySelectorAll(k === 'pvearth' ? 'select' : 'input').length, k); await bekle(1300);
    assert.equal(projectSig(H.project()), once, k);
    if (k !== 'pvearth') await change(kok.querySelectorAll('input').find((i) => i.getAttribute('type') === 'number') || kok.querySelectorAll('input')[0], '7');
    else { const s = kok.querySelectorAll('select').find((x) => x.getAttribute('data-k') === 'frameBond'); s.value = 'yes'; s.fire('change'); }
    await bekle(300); assert.notEqual(projectSig(H.project()), once, `${k}: yazılan değer`);
  }
});

test('yalnız açılan pano yerleşimi bulgu üretmez; kullanıcı girince üretir', async () => {
  const pn = { ...newPanel(), name: 'P1', circuits: exampleCircuits() }, H = setup([pn]);
  const kural = () => { const res = computeProject([pn]).get('P1'); return getPack('cabinet').rules.flatMap((r) => r.check({ pn, res }, { doc: H.doc, project: H.project() }) || []); };
  await openDialog(H, () => { registry.actions.cabinet(); }); assert.ok(cabinetOf(pn, false)); assert.equal(kural().length, 0);
  // dosyadan yeniden açılınca da
  H.project().ext = structuredClone(H.project().ext); assert.equal(kural().length, 0);
  pn.iec61439.Icw = 0.1; assert.ok(kural().length, 'girilen anma değeri denetlenir'); pn.iec61439.Icw = '';
  H.doc.addEntities('x', [{ type: 'INSERT', layer: '0', name: 'X', cabinetPanel: 'P1', insertionPoint: { x: 0, y: 0 } }]); assert.ok(kural().length, 'çizime konan ön görünüş denetlenir');
});

test('ön görünüşü çizimde olan panonun bulguları ad değişince ve görünüş paftadayken de kalır', async () => {
  const pn = { ...newPanel(), name: 'P1', circuits: exampleCircuits() }, q = { ...newPanel(), name: 'P9', circuits: exampleCircuits() }, H = setup([pn, q]);
  const kural = (p) => { const res = computeProject([pn, q]).get(p.name); return getPack('cabinet').rules.flatMap((r) => r.check({ pn: p, res }, { doc: H.doc, project: H.project() }) || []).length; };
  await openDialog(H, () => { registry.actions.cabinet(); }); cabinetOf(q); assert.equal(kural(pn), 0);
  const { ids } = placeFrontView(H.doc, pn), n = kural(pn); assert.ok(n > 0); assert.equal(kural(q), 0, 'öbür pano yalnız açıldı');
  renamePanel({ project: H.project, doc: H.doc, pn, to: 'P2' }); assert.equal(kural(pn), n);
  H.doc.undo(); assert.equal(pn.name, 'P1'); assert.equal(kural(pn), n);
  const e = H.doc.items.get(ids[0]); H.doc.items.delete(ids[0]); assert.equal(kural(pn), n, 'görünüş paftada: yalnız blok tanımı bilinir'); H.doc.items.set(ids[0], e);
  H.doc.undo(); assert.equal(kural(pn), 0);
});

test('KARSILASTIR: panonun iç kimliği (uid) fark sayılmaz', () => {
  const p = { ...newPanel(), name: 'TP' }; assert.deepEqual(comparePanels({ list: [{ ...p, uid: 'a1' }] }, { list: [{ ...p, uid: 'b2' }] }), []);
  assert.equal(comparePanels({ list: [{ ...p, uid: 'a1', Icn: 10 }] }, { list: [p] })[0].props.length, 1);
});

test('AYDRAPOR İngilizce: programın verdiği "Alan 1" adı bütün tablolarda aynı', async () => {
  const run = (name) => ({ id: name, name, date: '1.1.2026', measure: 'Eh', n: 9, Eavg: 300, Emin: 200, Emax: 400, U0: 0.6, g2: 0.5, area: 20, P: 100, MF: 0.8, stale: 'x' });
  const U = new URL('../src/locales/en/', import.meta.url); addCatalog('en', Object.assign({}, ...readdirSync(U).filter((f) => f.endsWith('.json') && f[0] !== '_').map((f) => JSON.parse(readFileSync(new URL(f, U), 'utf8')))));
  setOutLang('en');
  try {
    const m = assembleModel({ project: { name: 'X' }, photometry: { runs: [run('Alan 1'), run('Alan Ofis')] } });
    const s = allText(await readPdf(await lightReportPdf(m))); assert.match(s, /Area 1/); assert.doesNotMatch(s, /Alan 1/); assert.match(s, /Alan Ofis/);
  } finally { setOutLang('tr'); }
});
