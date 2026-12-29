// rc.8 teslim öncesi son bağımsız denetim: her test onarımdan önce başarısızdı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, computeCost, priceConflicts, useList } from '../src/boqcost.js';
import { normalizeState, defaultState as dcDefault } from '../src/dc/study.js';
import { importPoints } from '../src/pdfimport.js';
import { newPanel, computeProject, panelEntities, sizeCircuits } from '../src/panel.js';
import { CadDocument } from '../src/document.js';
import { electricalReport } from '../src/elreport.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { panelSuggestions } from '../src/agent/tools/elec-panel.js';

test('fiyat listesi geçişi: listesi kaldırılmış eşlemenin fiyatı seçilmeden değişmez', () => {
  const L = (id, ...items) => ({ id, name: id, currency: 'TRY', items: items.map(([poz, price]) => ({ poz, desc: poz, unit: 'm', price, currency: 'TRY' })) });
  const st = { ...defaultState(), vatOn: false, map: { a: { poz: 'K1', list: 'A' }, b: { poz: 'K2', list: 'SİLİNDİ', waste: 5 } }, lists: [L('A', ['K1', 30], ['K2', 10]), L('B', ['K1', 33], ['K2', 90])] };
  const rows = ['a', 'b'].map((key) => ({ key, cat: 'Kablolar', item: key, unit: 'm', qty: 10, byPanel: {} })), sum = () => computeCost(rows, st).lines.map((x) => x.amount);
  assert.deepEqual(sum(), [300, 105]);
  useList(st, 'B', priceConflicts(computeCost(rows, st).lines, st.lists, 'B'), ['a']); // K2 işaretlenmedi
  assert.deepEqual(sum(), [330, 105]); assert.equal(st.map.b.waste, 5);
});

test('eski DC çalışması: yalnız adı değiştirilmiş kaynak ya da periyot da kullanıcı verisidir, bölümü rapordan çıkmaz', () => {
  const eski = (f = () => {}) => { const s = structuredClone(dcDefault()); Object.assign(s, { version: 1, report: true, usedSc: true, usedBatt: true }); f(s); const r = normalizeState(s); return [r.usedSc, r.usedBatt]; };
  assert.deepEqual(eski(), [false, false]);
  assert.deepEqual(eski((s) => { s.sc.sources[0].name = 'Trafo merkezi aküsü'; }), [true, false]);
  assert.deepEqual(eski((s) => { s.batt.periods[1].label = 'Röle ve SCADA'; }), [false, true]);
});

test('koordinat içe aktarma: binlik ayraçlı satır alınmaz ve sayılır; kot sessizce 0, sütun sessizce kaymış olmaz', () => {
  const pts = (r) => r.entities.filter((e) => e.type === 'POINT').map((e) => Object.values(e.position));
  let r = importPoints('N1;482000,91;4419999,50;999,30\nN2;482009,46;4419999,80;1.000,21'); assert.equal(r.bad, 1); assert.deepEqual(pts(r), [[482000.91, 4419999.5, 999.3]]);
  r = importPoints('1;482.000,92;4419999,50;100'); assert.equal(r.bad, 1); assert.equal(r.count, 0); // önceden x = 4419999,5 y = 100
  r = importPoints('N1\t482,000.92\t4,419,999.50\t1,000.21'); assert.equal(r.bad, 1);
  r = importPoints('1,500,200,12\nN3;482000,91;4419999,50\n2 482000,91 4419999,50 950,123 direk'); assert.equal(r.bad, 0); assert.deepEqual(pts(r), [[500, 200, 12], [482000.91, 4419999.5, 0], [482000.91, 4419999.5, 950.123]]);
});

test('rapor ve çizim: besleme satırında %e ile Σ%e aynı fazın değeridir; açıklama bunu söyler', async () => {
  const pn = { ...newPanel(), name: 'DP', feeder: { L: 30, S: 10, cable: 'NYY 5x10' }, circuits: [{ no: '1', desc: 'Priz', kind: 'priz', phase: 'L2', P: 3, cos: 0.9, L: 10, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16 }] }, out = [];
  class D extends PdfDoc { para(s, ...a) { out.push(String(s)); return super.para(s, ...a); } kv(r, ...a) { out.push(...r.map((x) => x.join(' = '))); return super.kv(r, ...a); } }
  const b = computeProject([pn]).get('DP'); assert.ok(b.cumFeedMax > b.cumFeed + 0.005);
  await electricalReport([pn], { date: '2026-12-29' }, null, { Doc: D });
  const s = out.find((x) => /^Besleme = /.test(x)), [, a, c] = /%e = ([\d,]+ L2), .*Σ%e = ([\d,]+ L2)$/.exec(s) || []; assert.ok(a && a === c, s);
  assert.ok(!out.some((x) => /Besleme %e dengeli yük içindir/.test(x)));
  const yazi = panelEntities(new CadDocument(), pn, [0, 0], 2.5, [pn]), txt = JSON.stringify(yazi); assert.ok(txt.includes(`kaynaktan Σ%e=${a}`), txt.slice(0, 400));
});

test('numarasız devrenin kesit önerisi kablosuyla döner', () => {
  const pn = { ...newPanel(), name: 'P', circuits: [{ no: '', desc: 'Priz', kind: 'priz', phase: 'L1', P: 3.5, cos: 0.9, L: 80, cable: 'NYM 3x1,5', S: 1.5, curve: 'B', In: 16 }] };
  assert.equal(sizeCircuits(structuredClone(pn))[0].no, '?1');
  assert.match(panelSuggestions(pn, ['size']).size[0].cable, /NYM 3x/);
});

test('HARMONIK: IL girilmemişken sınırı aşan satır hiçbir yerde "aşıldı" diye işaretlenmez; IL girilince işaretlenir', async () => {
  const { analyze, spectrumSvg, harmonicEntities, harmonicsReport } = await import('../src/harmonics.js');
  const bak = async (IL) => {
    const st = { Un: 400, f: 50, src: 'trafo', Sn: 400, uk: 4, SkQ: 250, IL, loads: [{ name: 'Y', n: 1, mode: 'I', I1: 100, cos: 1, spec: '12p' }] }, r = analyze(st), renk = [];
    class D extends PdfDoc { table(c, rows, ...a) { for (const x of rows) if (x.colors) renk.push(x.colors[3]); return super.table(c, rows, ...a); } }
    const d = new D({}); await d.init?.(); harmonicsReport(d, st);
    return [r.rows.some((x) => x.lim != null && x.pctIL > x.lim), r.ieee.indIok, /AŞILDI/.test(spectrumSvg(r)), / !"/.test(JSON.stringify(harmonicEntities(r))), renk.some(Boolean)];
  };
  assert.deepEqual(await bak(''), [true, null, false, false, false]);
  assert.deepEqual(await bak(100), [true, false, true, true, true]);
});

test('rapor dışındaki hata sayısı: "FV dizi 1" raporda diye "FV dizi 10" hatası gizlenmez', async () => {
  const { errorsOutsideReport } = await import('../src/rules/openerr.js');
  const p = { ext: { pvstrings: { designs: [{ id: 'a', name: 'FV dizi 1', report: true }, { id: 'b', name: 'FV dizi 10' }] } } }, f = (m) => ({ pack: 'pv', code: 'PV.X', severity: 'error', state: 'open', message: m, refs: {} });
  assert.deepEqual(errorsOutsideReport([f('FV dizi 1: Voc yüksek'), f('FV dizi 10: Voc yüksek'), { ...f('FV dizi 10: akım'), state: 'ignored' }], p).map((x) => x.message), ['FV dizi 10: Voc yüksek']);
});
