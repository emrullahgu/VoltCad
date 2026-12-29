// rc.8 son küçük bulgular (rc8-deneme3: genel-1…10, elektrik-1, -2, -3, -5): her test düzeltmeden önce başarısızdı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { kur, dugme, bekle, anaPencere } from './_bosdeger.js';
import { registry, isExtStart } from '../src/ext-api.js';
import { importPoints } from '../src/pdfimport.js';
import { lostRows } from '../src/pv/numgroup.js';
import { sniffPoints, readPoints } from '../src/pv/terrainio.js';
import { newPanel, computeProject } from '../src/panel.js';
import { electricalReport } from '../src/elreport.js';
import { panelLevelIssues, wstWhyText } from '../src/rules/panel-level.js';
import { defaultState } from '../src/boqcost.js';
import { compute, addList } from '../src/ext/boqcost.js';
import { saveReport } from '../src/lossreport.js';
import { CadDocument } from '../src/document.js';
import { styleTable, defaultTableStyle } from '../src/table/model.js';
import * as i18n from '../src/i18n.js';
import { toOut } from '../src/i18nout.js';

const rd = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

// ---------------------------------------------------------------- genel-1, genel-7
const kot = (s) => { const r = importPoints(s), q = sniffPoints(s), p = readPoints(s, q.map, { sep: q.sep, header: q.header }); return { r, p, a: r.entities.filter((e) => e.type === 'POINT').map((e) => e.position.z), b: p.pts.map((x) => x.z) }; };
test('ondalık virgüllü dosyada "1.100" bin yüzdür: satır alınmaz, ileti satır numarasını ve nokta adını yazar', () => {
  const { r, p, a, b } = kot('A1;482000,91;4419999,50;1.098\nA2;482010,91;4419999,50;1.101\nA3;482010,91;4419999,50;999,30');
  assert.deepEqual(a, [999.3]); assert.deepEqual(b, [999.3]); assert.deepEqual(p.bad.map((x) => x.line), [1, 2]);
  assert.equal(r.bad, 2); assert.match(lostRows(r.badRows), /^2 satır alınmadı — satır 1 \(A1\), 2 \(A2\): sayılarda binlik ayracı var/);
});
test('ondalık noktalı dosya eskisi gibi okunur; hiçbir işaretten anlaşılamıyorsa satır alınmaz ve söylenir', () => {
  for (const s of ['A1 482000.91 4419999.50 1.100', '1,482000.5,4420000.5,1.100']) { const k = kot(s); assert.deepEqual(k.a, [1.1], s); assert.deepEqual(k.b, [1.1], s); assert.equal(k.r.note, ''); }
  const x = kot('A1;482000;4420000;951.234\nA2;482000;4420000;1.234'); assert.deepEqual(x.a, [951.234, 1.234]); assert.deepEqual(x.b, x.a);
  const u = kot('A1;482000;4420000;1.100\nA2;482000;4420000;951'); assert.deepEqual(u.a, [951]); assert.deepEqual(u.b, [951]);
  assert.match(lostRows(u.r.badRows), /satır 1 \(A1\): "1\.100" binlik mi ondalık mı, dosyadan anlaşılamıyor: binlikse 1100/); assert.match(u.p.bad[0].why, /anlaşılamıyor/);
  const n = kot('1;10.123;20.456;1.100'); assert.deepEqual(n.a, [1.1]); assert.match(n.r.note, /ondalıklı okundu/); assert.equal(n.p.note, n.r.note);
});

// ---------------------------------------------------------------- elektrik-1, elektrik-3 = genel-4
const dv = (o = {}) => ({ no: '1', desc: 'Priz', kind: 'priz', phase: 'L1', P: 2, cos: 0.9, L: 20, cable: 'NYM 3x2,5', S: 2.5, mat: 'Cu', curve: 'B', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A', ...o });
const pano = (c, o = {}) => ({ ...newPanel(), feeder: { cable: 'NYY 5x16', L: 30, S: 16, mat: 'Cu' }, name: 'P1', supply: 'trafo', Ze: 0.2, Ik3: 5, Icn: 6, circuits: c, ...o });
const metin = async (list) => {
  let y = ''; const duz = (v) => (v && typeof v === 'object' ? Object.values(v).map(duz).join(' ') : String(v ?? '')) + '\n';
  class Doc { constructor() { return new Proxy(this, { get: (o, k) => (k === 'then' ? undefined : k === 'finish' || k === 'save' || k === 'build' ? () => new Uint8Array(1) : o[k] ?? ((...a) => { y += a.map(duz).join(' '); })), set: (o, k, v) => { o[k] = v; return true; } }); } }
  await electricalReport(list, {}, null, { Doc }); return y;
};
test('rapor: Σ%e açılımındaki parçalar aynı fazındır ve toplanır', async () => {
  const ana = pano([dv()], { name: 'ADP' }), kat = pano([dv({ P: 3.4, L: 35 }), dv({ no: '2', phase: 'L2', P: 1 })], { name: 'KAT', parent: 'ADP', supply: '' }), P = [ana, kat];
  const c = computeProject(P).get('ADP').rows.find((x) => x.virtual); assert.ok(c.cumPhase && c.pctMax > c.pct + 0.05, 'dengesiz tali pano beslemesi');
  const L = [...(await metin(P)).matchAll(/Σ%e = ([\d,]+)[^;)]*; en yüklü faz L\d: pano girişi ([\d,]+) \+ devre ([\d,]+)/g)].map((m) => m.slice(1).map((x) => +x.replace(',', '.')));
  assert.ok(L.length); for (const [t, a, b] of L) assert.ok(Math.abs(t - a - b) < 0.0021, `${a} + ${b} = ${t}`);
});
test('rapor: dayanımın denetlenememe nedeni PANO ve MESAJLAR metniyle aynıdır', async () => {
  const p = pano([dv()], { Ze: '', Ik3: '' }), w = computeProject([p]).get('P1').rows[0].wst; assert.equal(w.status, 'unchecked'); assert.notEqual(w.why, 'I2T');
  const s = (await metin([p])).split('\n').find((x) => /434\.5\.2\) 1 devrenin 1 tanesinde/.test(x));
  assert.ok(s.includes(`Nedeni: ${wstWhyText(w.why, i18n.tOut)} (1).`), s); assert.doesNotMatch(s, /enerji sınıfı/);
});

// ---------------------------------------------------------------- elektrik-2
test('fiyat listesi kaldırılmadan önce değişecek kalem sayısı ve ara toplam yazılır; değişen satır ayrıca gösterilir', async () => {
  const ek = (item, qty) => ({ id: item, cat: 'Ek kalemler', item, unit: 'm', qty, panel: '' }), csv = (...r) => ['Poz No;Tanım;Birim;Birim Fiyat', ...r].join('\n');
  const project = { list: [], cur: 0, source: null, ext: { boqcost: { ...defaultState(), vatOn: false, extra: [ek('Kablo', 100), ek('Boru', 10), ek('Buat', 1)] } } }, H = kur({ project });
  const el = H.h('div'); document.body.append(el); const ciz = () => { registry.tabs.find((x) => x.key === 'boqcost').render(el); return el; };
  addList(csv('K1;Kablo;m;30', 'K2;Boru;m;5'), 'fiyat'); await bekle(); addList(csv('K1;Kablo;m;33', 'K2;Boru;m;5'), 'fiyat2'); await bekle();
  if (H.form) dugme(H.form, /kalsın/).click(); await bekle();
  assert.equal(compute().cost.subtotal, 3050); ciz();
  H.onay = false; H.sorular.length = 0; dugme(el, /^Kaldır$/).click(); await bekle();
  assert.match(H.sorular[0], /Fiyatı değişecek kalem: 1\..*Ara toplam: 3\.050,00 TRY → 3\.350,00 TRY/); assert.equal(compute().cost.subtotal, 3050, 'vazgeçilince değişmez');
  assert.equal(el.querySelectorAll('[data-moved]').length, 0);
  H.onay = true; dugme(el, /^Kaldır$/).click(); await bekle(); ciz();
  assert.equal(compute().cost.subtotal, 3350);
  const m = el.querySelectorAll('[data-moved]'); assert.equal(m.length, 1); assert.match(m[0].textContent, /Fiyatı değişti: .*30.* → .*33/);
});

// ---------------------------------------------------------------- genel-2
test('PROJEPAKET: hiç fiyat yoksa sıfır tutarlı maliyet dosyası girmez, elle eklenen kalem metrajdadır', async () => {
  const { makePackage } = await import('../src/ext/projpack.js'), { unzipSync } = await import('three/examples/jsm/libs/fflate.module.js');
  kur({ project: { list: [], cur: 0, source: null, ext: { boqcost: { ...defaultState(), extra: [{ id: 'a', cat: 'Ek kalemler', item: 'Kablo', unit: 'm', qty: 100, panel: '' }] } } } });
  const z = unzipSync((await makePackage({ keys: ['boq'], combined: false })).zip), ad = Object.keys(z);
  assert.ok(!ad.some((k) => /maliyet/.test(k)), ad.join()); assert.match(Buffer.from(z[ad.find((k) => /metraj\.csv/.test(k))]).toString('utf8'), /Kablo"?;"?100/);
});

// ---------------------------------------------------------------- genel-5
test('GESVERIM: hiç ayarlanmamış verim arazili yerleşimle ve sıra gölgesiyle başlar; seçilmiş ayar kalır', async () => {
  const PY = await import('../src/ext/pvyield.js'), Y = await import('../src/ext/pvlayout.js'), { extUnused } = await import('../src/extblank.js');
  const ac = (terrain, once) => {
    const H = kur(); H.editor.run = (n) => registry.actions[registry.commands[n] || n]?.(H.editor, H.app);
    const L = Y.newLayout([[[0, 0], [60, 0], [60, 40], [0, 40]]], 'Saha'); if (terrain) L.terrain = { id: 'x' };
    once?.(PY.yieldStore()); H.editor.run('GESVERIM'); return { H, s: PY.yieldStore() };
  };
  const { s } = ac(true); assert.equal(s.planeFrom, 'layout'); assert.equal(s.losses.shadingOn, true);
  assert.ok(isExtStart(s), 'pencereyi açmak projeyi değiştirmez'); assert.ok(extUnused('pvyield', s));
  s.planeFrom = 'weather'; assert.ok(!extUnused('pvyield', s), 'geri alınan öneri kullanıcı seçimidir');
  registry.actions[registry.commands.GESVERIM]?.(); assert.equal(PY.yieldStore().planeFrom, 'weather');
  assert.equal(ac(false).s.planeFrom, 'weather', 'düz yerleşim');
  const k = ac(true, (q) => { q.losses.soiling_pct = 7; }).s; assert.equal(k.planeFrom, 'weather'); assert.equal(k.losses.shadingOn, false);
});

// ---------------------------------------------------------------- genel-6
test('ön kontrol belgesi tek dilde: neden listesi, ayraç içindeki devreler de çıktı dilinde', async () => {
  for (const f of fs.readdirSync(new URL('../src/locales/en/', import.meta.url)).sort()) if (f.endsWith('.json') && !f.startsWith('_')) i18n.addCatalog('en', JSON.parse(rd('src/locales/en/' + f)));
  const list = [pano([dv(), dv({ no: '2', curve: 'Z' })], { Ze: '', Ik3: '' }), pano([dv(), dv({ no: '2', S: '' }), dv({ no: '3', curve: '' })], { name: 'P2' })], nf = (v) => String(v);
  const al = (t) => list.flatMap((p) => panelLevelIssues(p, computeProject(list).get(p.name), nf, t)).filter((x) => /UNK$/.test(x.code));
  const tr = al(i18n.t); assert.deepEqual([...new Set(tr.map((x) => x.code))].filter((c) => /WST|LOOP|ICN/.test(c)).sort(), ['PNL.ICNUNK', 'PNL.LOOPUNK', 'PNL.WSTUNK']);
  await i18n.setLang('en', { persist: false }); i18n.setOutLang('tr');
  try { assert.deepEqual(al(i18n.t).map((x) => toOut(x.text)), tr.map((x) => x.text)); } finally { i18n.setOutLang(null); await i18n.setLang('tr', { persist: false }); }
});

// ---------------------------------------------------------------- genel-3, elektrik-5, genel-8
test('dar sayı kutuları tek kuralla genişler; seçim kutuları değerini gösterir', () => {
  assert.match(rd('src/style.css'), /\.numw :is\(span, div, td\) > input\[type=number\] \{ min-width: max\(5em, 58px\)/);
  for (const [f, n] of [['motorstart', 2], ['motordyn', 4], ['thermeq', 2], ['demand', 2]]) assert.equal(rd(`src/ext/${f}.js`).split(" numw'").length - 1, n, f);
  for (const f of ['motorstart', 'motordyn']) assert.doesNotMatch(rd(`src/ext/${f}.js`), /class: 'row', style: 'gap:6px;margin-bottom:6px' \}/, `${f}: düğme satırı kırılır`);
  const P = rd('src/ui/panel-ui.js'); assert.match(P, /eclSel\(pn, 'mainEcl', 54\)/); assert.match(P, /eclSel\(pn\.feeder, 'ecl', 54\)/); assert.match(P, /num\(pn\.feeder, 'Spe', 64\)/);
  assert.match(rd('src/ext/demand.js'), /'data-k': 'profile', style: 'grid-column:1\/-1'/); assert.match(rd('src/ext/busbar.js'), /catSel = \(it\) => h\('select', \{ style: 'max-width:26em'/);
});

// ---------------------------------------------------------------- genel-9
test('kayıt raporu: programın kurduğu Standard tablo stili kaybolan sayılmaz; kullanıcının stili sayılır', () => {
  const d = new CadDocument(); d.units = 4; styleTable(d); d.units = 6; assert.equal(saveReport(d).lost.TABLESTYLE, undefined);
  d.tableStyles.tbl.Benim = defaultTableStyle('Benim'); assert.equal(saveReport(d).lost.TABLESTYLE, 1);
  d.tableStyles.tbl.Standard.hm = 3.3; assert.equal(saveReport(d).lost.TABLESTYLE, 2, 'değiştirilen Standard');
});

// ---------------------------------------------------------------- genel-10
test('hesap raporu tarihi projeye üretimde yazılır ve sekmeye bildirilir; açıp kapatmak projeyi değiştirmez', async () => {
  const H = kur(), panelProject = { list: [pano([dv()])] }; let kayit = 0;
  const T = { t: i18n.t, tn: i18n.tn, numLocale: i18n.numLocale, getOutLang: i18n.getOutLang };
  const ac = anaPencere('reportDialog', { ...T, h: H.h, openDlg: H.openDlg, panelProject, savePanel: () => { kayit++; }, todayIso: () => '2026-12-29', outLangRow: () => [], ensureLanguage: async () => {}, electricalReport: async (l, m) => { panelProject.gorulen = m.date; return new Uint8Array(1); }, scheduleDrift: () => [], unitToMeter: () => 1, saveBlob: async () => true, toast() {}, doc: H.doc });
  ac(); dugme(H.form, /İptal/).click(); await bekle(); assert.equal(kayit, 0); assert.deepEqual(Object.keys(panelProject), ['list']);
  ac(); dugme(H.form, /PDF oluştur/).click(); await bekle(); assert.equal(kayit, 1); assert.match(panelProject.meta.date, /^\d/); assert.equal(panelProject.gorulen, panelProject.meta.date);
  ac(); dugme(H.form, /PDF oluştur/).click(); await bekle(); assert.equal(kayit, 1, 'aynı tarih yeniden kaydedilmez');
});
