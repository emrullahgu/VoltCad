// İkinci inceleyicinin 12–21. bulguları (bara kanalı akımı, sihirbaz sayımı, rapor sonucu, DXF açıklayıcı blok, PDF ölçeği, BMP, SHX önbelleği,
// onaylı hak ediş, ters yönlü karşılaştırma). Projeler KURGUSALDIR; beklenen değerler elle hesaplanmıştır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computeProject } from '../src/panel.js';
import { projectBusways, buswayRefFromType, normalizeBuswayType, buswayDrop } from '../src/net/busway.js';
import { buildWizardProject, wizardReport, WIZ_SAMPLE } from '../src/net/agwizard.js';
import { runUnbalanced } from '../src/net/unbalrun.js';
import { insulationOfRow } from '../src/losses.js';
import { sectionErrors } from '../src/rules/calcfind.js';
import { registry, setHost } from '../src/ext-api.js';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { CadDocument } from '../src/document.js';
import { parseDrawing } from '../src/parsecore.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { scaledDb } from '../src/viewer/pdfscale.js';
import { bmpOf, fromBmpOf } from '../src/raster/store.js';
import { registerShx, layoutShx, _resetShx } from '../src/shx/registry.js';
import { encodeShx } from '../src/shx/encode.js';
import { compareDocs, compareCsv } from '../src/compare.js';
import { changeRows } from '../src/revisions.js';

const yakin = (a, b, e, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a}, beklenen ${b} ± ${e}`);

// ---------------------------------------------------------------- 12
const KANAL = normalizeBuswayType({ id: 'SINAMA-250', name: 'SINAMA 250', In: 250, R20: 0.2, X: 0.1, Icw: 50, tcw: 1, Ipk: 105 });
function tekFazli(fazlar, { duMax = null, eksik = false } = {}) {
  const ana = Object.assign(newPanel(), { name: 'ADP', circuits: [] }), k = Object.assign(newPanel(), { name: 'KAT', parent: 'ADP', ks: 1 });
  k.feeder = { ...k.feeder, L: 20, mat: 'Cu', busway: buswayRefFromType(KANAL) };
  k.circuits = fazlar.map(([phase, P], i) => ({ no: String(i + 1), desc: 'Isıtıcı', kind: 'diger', phase, P, cos: 1, L: 10, S: 95, In: 400, curve: 'C' }));
  if (eksik) k.circuits.push({ no: '9', desc: 'Gücü yok', kind: 'diger', phase: 'L1', P: null, cos: 1, L: 10, S: 95, In: 400 });
  return { list: [ana, k], source: { SkQ: 500, Sr: 1000, uk: 6, Pk: 10.5, Ur: 400, c: 1.1 }, ext: { busway: { settings: { duMax } } } };
}
const kanal = (P, degis = (m) => m) => { const m = computeProject(P.list, P.source); degis(m); return projectBusways(P, m)[0].check; };

test('bara kanalı beslemesi en yüklü fazın akımıyla denetlenir', () => {
  // elle: 69 kW yalnız L1'de, cos φ = 1: I = 69 000/230 = 300 A > 250 A. Dengeli ortalama 69 000/(√3·400) = 99,6 A idi ("uygun").
  const c = kanal(tekFazli([['L1', 69]]));
  yakin(c.rating.Ib, 300, 0.01); assert.equal(c.checks.rating, false); assert.equal(c.pass, false);
  // dengeli yük: aynı güç üç faza bölünür → faz başına 23 000/230 = 100 A, uygun kalır
  const d = kanal(tekFazli([['L1', 23], ['L2', 23], ['L3', 23]]));
  yakin(d.rating.Ib, 100, 0.01); assert.equal(d.pass, true);
});

test('bara kanalı beslemesi: ΔU en yüklü fazda ve nötr dönüşüyle', () => {
  // elle: 46 kW yalnız L1: I = 200 A ≤ 250 A. R = 0,2 mΩ/m·20 m = 4 mΩ (20 °C). Dönüş nötrden: ΔU = 2·200·0,004 = 1,6 V; /230,94 V = %0,693.
  // Dengeli 66,4 A ile yazılan eski değer: √3·66,4·0,004/400 = %0,115
  const c = kanal(tekFazli([['L1', 46]], { duMax: 0.5 }));
  yakin(c.rating.Ib, 200, 0.01); assert.equal(c.checks.rating, true);
  yakin(c.drop.pct, 0.693, 0.005); assert.equal(c.checks.drop, false); assert.equal(c.pass, false);
  // dengeli yükte bağıntı aynen: √3·99,593 A·0,004·100/400 = %0,1725
  yakin(kanal(tekFazli([['L1', 23], ['L2', 23], ['L3', 23]])).drop.pct, 0.1725, 1e-4);
});

test('bara kanalı beslemesi: işletme modunun akımı; hesaplanamayan akım "uygun" vermez, kanıtlı aşımı da silmez', () => {
  const P = tekFazli([['L1', 23], ['L2', 23], ['L3', 23]]); // 100 A
  const mod = (netLoad) => kanal(P, (m) => { m.get('KAT').netLoad = netLoad; });
  let c = mod({ I: 260, unk: [], mode: { name: 'Kuplaj' } }); assert.equal(c.checks.rating, false); yakin(c.rating.Ib, 260, 1e-9);
  c = mod({ I: 120, unk: [{ k: 'off', list: ['Kuplaj'] }] }); assert.equal(c.checks.rating, null); assert.equal(c.pass, null); assert.ok(c.missing.includes('Ib'));
  c = mod({ I: 260, unk: [{ k: 'off', list: ['Kuplaj'] }] }); assert.equal(c.checks.rating, false); assert.equal(c.pass, false);
  // gücü girilmemiş devre: bilinen yük alt sınırdır
  c = kanal(tekFazli([['L1', 23], ['L2', 23], ['L3', 23]], { eksik: true })); assert.equal(c.checks.rating, null);
  c = kanal(tekFazli([['L1', 69]], { eksik: true })); assert.equal(c.checks.rating, false, '300 A zaten aşıyor');
});

// ---------------------------------------------------------------- 13
test('AG tasarım sihirbazı: dengesiz akış bulguları sayılır', () => {
  const W = JSON.parse(JSON.stringify(WIZ_SAMPLE)), B = buildWizardProject(W);
  // bütün tek fazlı yükler L1'e
  for (const p of B.project.list) for (const c of p.circuits) if (/^L[123]$/.test(c.phase)) { c.phase = 'L1'; c.P = 14; c.L = 120; }
  const rep = wizardReport(B, {});
  assert.equal(rep.unbal.error, undefined);
  assert.ok(rep.unbal.findings > 0, `bulgu ${rep.unbal.findings}, VUF ${rep.unbal.maxVuf}`);
});

// ---------------------------------------------------------------- 14
test('kayıp hesabı: paralel önekli kablonun yalıtımı', () => {
  const ins = (cable) => insulationOfRow({ cable });
  assert.deepEqual(['2x(N2XH 5x120)', '2 x (YXV 4x95)', '2x(H07RN-F 4x16)', '3x(1x240)+1x120 mm² N2XY', 'NYY 4x16', '2x(NYY 4x95)'].map(ins), ['XLPE', 'XLPE', 'R60', 'XLPE', 'PVC', 'PVC']);
  // elle: bakırda R(90)/R(70) = (1 + 0,00393·70)/(1 + 0,00393·50) = 1,2751/1,1965 = 1,0657 → eski kayıp %6,2 düşüktü
  yakin((1 + 0.00393 * 70) / (1 + 0.00393 * 50), 1.0657, 1e-4);
});

// ---------------------------------------------------------------- 15
test('ark parlaması raporu: denetlenemeyen bara rapor sonucuna girer', async () => {
  const save = registry.reportSections.splice(0);
  await import('../src/ext/arcflash.js');
  const ark = registry.reportSections.splice(0).at(-1); registry.reportSections.push(...save);
  const kos = (buses) => {
    const ctx = { issues: [], findings: [] }, D = new Proxy({}, { get: () => () => {} });
    const p = { list: [Object.assign(newPanel(), { name: 'ADP' })], source: { SkQ: 500, Sr: 1000, uk: 6, Pk: 10.5, Ur: 400, c: 1.1 }, ext: { arcflash: { settings: { report: true }, buses } } };
    setHost({ project: () => p });
    try { ark(D, ctx); } finally { setHost(null); }
    return ctx;
  };
  let c = kos({ 'P:ADP': { Ibf_kA: 20, Un_V: -400 } });
  assert.ok(c.findings.some((f) => f.code === 'ARC.GIRDI' && f.severity === 'unchecked'), JSON.stringify(c));
  assert.ok(c.issues.length > 0);
  // aynı eksik çok barada: sonuç listesinde kod başına tek satır, sayısıyla
  c = kos(Object.fromEntries(['A', 'B', 'C'].map((n) => [`P:${n}`, { Ibf_kA: 20, Un_V: -400 }]))); assert.equal(c.issues.length, 1); assert.match(c.issues[0], /\(\+2\)$/);
  // koruması olmayan bara: açma süresi bilinmez, olay enerjisi hesaplanamaz
  c = kos({ 'P:ADP': { Ibf_kA: 20, Un_V: 400, prot: { src: 'none' } } });
  assert.ok(c.findings.some((f) => f.severity === 'unchecked'), JSON.stringify(c));
});

test('rapor bölümü: eksik veri bulgusu "kontrol edilemedi" olarak sonuca girer, uyarı ve bilgi girmez', () => {
  const ctx = { issues: [], findings: [] };
  sectionErrors(ctx, 'Yük akışı', ['error', 'unchecked', 'warning', 'info'].map((severity) => ({ severity, text: severity })));
  assert.deepEqual(ctx.findings.map((f) => [f.severity, f.message]), [['error', 'Yük akışı: error'], ['unchecked', 'Yük akışı: unchecked']]);
  assert.equal(ctx.issues.length, 2);
});

// ---------------------------------------------------------------- 16
const lib = await LibreDwg.create();
const oku = (data, name = 'a.dxf') => { const b = Buffer.from(data), d = new CadDocument(); d.load(parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), name); return d; };
const nesneler = (d) => JSON.stringify([...d.items.values()].map(({ e }) => { const { uid, handle, ownerBlockRecordSoftId, ...r } = e; return r; }));

test('DXF: AutoCAD\'in açıklayıcı blok işareti okunur; yazılıp okununca nesneler ve işaret aynı kalır', async () => {
  const P = (x, y) => ({ x, y, z: 0 }), d = new CadDocument();
  for (const n of ['ACIK', 'DUZ']) d.blocks.set(n, { name: n, basePoint: P(0, 0), entities: [{ type: 'LINE', layer: '0', startPoint: P(0, 0), endPoint: P(3, 0) }] });
  d.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: P(1, 2), endPoint: P(30, 4) }, ...['ACIK', 'DUZ'].map((name) => ({ type: 'INSERT', layer: '0', name, insertionPoint: P(5, 5), xScale: 1, yScale: 1, zScale: 1, rotation: 0 }))]);
  let s = writeDxf2004(d); if (typeof s !== 'string') s = new TextDecoder().decode(s);
  // AutoCAD'in yazdığı biçim: BLOCK_RECORD kaydının sonunda 1001 AcadAnnotative
  const N = s.includes('\r\n') ? '\r\n' : '\n', re = /(\n *2\r?\nACIK\r?\n[\s\S]*?)(?=\r?\n *0\r?\n[A-Z])/;
  const at = s.indexOf('BLOCK_RECORD'), kuyruk = s.slice(at).replace(re, (m) => [m, '1001', 'AcadAnnotative', '1000', 'AnnotativeData', '1002', '{', '1070', '1', '1070', '1', '1002', '}'].join(N));
  const acad = s.slice(0, at) + kuyruk; assert.notEqual(acad, s);
  const r = oku(acad);
  assert.equal(r.blocks.get('ACIK').annotative, true); assert.ok(!r.blocks.get('DUZ').annotative);
  for (const o of [{}, { patch: false }]) {
    const z = oku(writeDxf2004(r, o));
    assert.equal(z.blocks.get('ACIK').annotative, true); assert.ok(!z.blocks.get('DUZ').annotative);
    assert.equal(nesneler(z), nesneler(r));
    // işaret kaldırılır: AutoCAD'in kendi işareti dosyada kalsa da geri gelmez
    const k = oku(acad); k.blocks.set('ACIK', { ...k.blocks.get('ACIK'), annotative: undefined });
    assert.ok(!oku(writeDxf2004(k, o)).blocks.get('ACIK').annotative);
  }
});

// ---------------------------------------------------------------- 17
test('görüntüleyici: PDF ölçeği verilince kesik çizgi tipleri kalır', () => {
  const d = new CadDocument(), L = { name: 'PDF_DASH_1', pattern: [3, -2] };
  d.load({ header: {}, blocks: [], layers: [], entities: [{ type: 'LINE', layer: '0', lineType: 'PDF_DASH_1', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 0 } }], ltypeDefs: new Map([['PDF_DASH_1', L]]) }, 'a.pdf');
  const once = d.ltypes.get('PDF_DASH_1'); assert.ok(once);
  d.load(scaledDb(d, 50), 'a.pdf');
  assert.deepEqual(d.ltypes.get('PDF_DASH_1'), once);
  assert.equal([...d.items.values()][0].e.endPoint.x, 500);
});

// ---------------------------------------------------------------- 18
test('BMP: yalnız bmpOf\'un kendi biçimi doğrudan okunur, yabancı dosya tuvale kalır', () => {
  const rgba = Uint8Array.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 9, 8, 7, 128]);
  const b = bmpOf({ w: 2, h: 2, rgba }); assert.deepEqual(fromBmpOf(b), { w: 2, h: 2, rgba });
  const boz = (at, v, n = 4) => { const x = b.slice(), d = new DataView(x.buffer); n === 2 ? d.setUint16(at, v, true) : d.setUint32(at, v, true); return fromBmpOf(x); };
  assert.equal(boz(28, 24, 2), null, '24 bit'); // yukarıdan aşağı yazılmış 24 bit BMP (108 baytlık başlık, veri 122'de)
  assert.equal(boz(54, 0xff0000), null, 'BGRA maskesi'); assert.equal(boz(30, 0), null, 'maskesiz'); assert.equal(boz(10, 0x17a), null, 'veri 378\'de (alt bayt 122)');
  assert.equal(fromBmpOf(b.slice(0, 130)), null, 'yarım dosya'); assert.equal(fromBmpOf(b.slice(0, 20)), null, 'kısa');
});

// ---------------------------------------------------------------- 19
test('SHX: aynı yazının yatay ve dikey dizimi ayrı saklanır', () => {
  _resetShx();
  // V: 14 (yalnız dikey) + 8 (5, 5), sonra 0x10 (1 birim sağa): yatay ilerleme 1, dikey (6, 5)
  registerShx('dikey.shx', encodeShx({ kind: 'shapes', name: 'dikey', above: 6, below: 2, shapes: [{ code: 86, name: 'V', spec: [14, 8, 5, 5, 0x10] }] }));
  try {
    const y = layoutShx('dikey.shx', '', 'VV'), v = layoutShx('dikey.shx', '', 'VV', { vertical: true });
    assert.equal(y.width, 2); assert.notDeepEqual(v.paths, y.paths);
    assert.equal(layoutShx('dikey.shx', '', 'VV'), y); // önbellek yine çalışır
  } finally { _resetShx(); }
});

// ---------------------------------------------------------------- 21
test('karşılaştırma: ters yönde blok nesne sayısı eski → yeni yazılır (CSV ve değişiklik listesi)', () => {
  const blok = (n) => { const d = new CadDocument(); d.blocks.set('PRIZ', { name: 'PRIZ', basePoint: { x: 0, y: 0 }, entities: Array.from({ length: n }, (_, i) => ({ type: 'LINE', layer: '0', startPoint: { x: i, y: 0 }, endPoint: { x: i, y: 5 } })) }); return d; };
  const a = blok(3), b = blok(5); // reverse: A eski (3 nesne), B yeni (5 nesne)
  for (const [reverse, bek] of [[false, '5 → 3'], [true, '3 → 5']]) {
    const r = compareDocs(a, b, { reverse });
    assert.match(compareCsv(r), new RegExp(`nesne sayısı ${bek}`)); assert.match(changeRows(r).find((x) => x.group === 'block').detail, new RegExp(`nesne sayısı ${bek}`));
  }
});

// ---------------------------------------------------------------- 20
test('onaylı hak ediş: kümülatifi değiştiren düğmeler gösterilmez; ataşman onaylı miktarı yazar', async () => {
  const [{ manualItem }, { defaultProgress, normalizeProgress, computeAll, setLocked }, { progressSheets }] = await Promise.all([import('../src/progress/contract.js'), import('../src/progress/model.js'), import('../src/progress/workbook.js')]);
  const st = normalizeProgress(defaultProgress());
  st.contract.items.push(manualItem({ poz: 'ORN-1', desc: 'kablo', unit: 'm', qty: 100, price: 10 }));
  const id = st.contract.items[0].id; st.periods.push({ no: 1, cum: { [id]: 50 } }); normalizeProgress(st);
  setLocked(st, st.periods[0], true);
  st.periods[0].cum[id] = 80; // eski sürümde "Metrajdan" onaydan sonra yazabiliyordu: icmal 50, ataşman 80 diyordu
  const ata = progressSheets(st, computeAll(st), { upTo: 0 }).find((s) => /^Ataşman/.test(s.name));
  const q = ata.rows.flat().map((c) => c?.v ?? c).filter((v) => v === 50 || v === 80);
  assert.deepEqual(q, [50]);
  // arayüz: düğmeler yalnız onaylanmamış dönemde
  await import('../src/ext/progress.js');
  const tab = registry.tabs.find((x) => x.key === 'progress');
  const dugme = (ac) => {
    const out = [], h = (tag, at = {}, ...ch) => { const n = { tag, at, ch: ch.flat(9), append(...x) { this.ch.push(...x.flat(9)); }, replaceChildren(...x) { this.ch = x.flat(9); }, addEventListener() {}, setAttribute() {}, style: {}, classList: { add() {}, toggle() {} }, querySelector: () => null }; return n; };
    const project = { list: [], ext: { progress: st } }, doc = new CadDocument();
    setHost({ project: () => project, editor: { sel: new Set(), doc }, doc, modelDoc: doc, toast() {}, saveProject() {}, h });
    const gez = (n) => { if (!n || typeof n !== 'object') return; if (n.tag === 'button') out.push(n.ch.filter((x) => typeof x === 'string').join('')); (n.ch || []).forEach(gez); };
    const el = h('div');
    try { tab.render(el); const tikla = (n) => { if (!n || typeof n !== 'object') return; if (n.tag === 'tr' && n.at.onclick && /ORN-1/.test(n.at.title || '')) n.at.onclick(); (n.ch || []).forEach(tikla); }; if (ac) tikla(el); gez(el); } finally { setHost(null); }
    return ['Metrajdan', 'Katmandan', 'Seçimden'].filter((x) => out.includes(x));
  };
  st.contract.items[0].key = 'k';
  assert.deepEqual(dugme(true), []);
  setLocked(st, st.periods[0], false); assert.deepEqual(dugme(false), ['Metrajdan', 'Katmandan', 'Seçimden']);
});

test('kablo adı: tip kodundaki "2X" paralel sayısı değildir; çizgiyle bağlı ad okunur; uzunluk damar sayılmaz', async () => {
  const { parseCableText: p, applyCableText, stripParallel } = await import('../src/cabletext.js');
  const { parseCable } = await import('../src/tray3d.js');
  const oku = (s) => { const q = p(s); return q && [q.n, q.cores, q.S, ...q.extras]; };
  // NFA2X, 2XY, 2XSY tek kablodur: n = 2 okunsaydı akım kapasitesi iki kat çıkardı
  assert.deepEqual(oku('NFA2X 4x25'), [1, 4, 25]); assert.deepEqual(oku('2XY 4x16'), [1, 4, 16]); assert.deepEqual(oku('2XSY 1x95'), [1, 1, 95]);
  const c = { cable: '2XY 4x16', S: 10 }; applyCableText(c, 'NYY 4x10'); assert.deepEqual([c.S, c.n], [16, undefined]);
  assert.equal(stripParallel('2XY 4x16'), '2XY 4x16');
  for (const s of ['2xNYY 4x16', '2x NYY 4x16', '2XNYY 4x16', '2x(NYY 4x16)', 'NYY 2x(4x16)', '2x(4x16) NYY']) assert.deepEqual(oku(s), [2, 4, 16], s);
  for (const s of ['NYY-4x16', 'NYY_4x16', 'NYY:4x16', 'NYY/4x16', 'VV22-4x16', 'A1-4x16']) { assert.deepEqual(oku(s), [1, 4, 16], s); assert.equal(parseCable(s).S, 16, s); }
  assert.deepEqual(oku('ZR-YJV22-0.6/1kV-3x95+1x50'), [1, 3, 95, 50]);
  assert.deepEqual(oku('NYY 4x16/25m'), [1, 4, 16]); assert.deepEqual(oku('NYY 4x16 / 25 m'), [1, 4, 16]); assert.deepEqual(oku('NYCY 4x16/16 mm²'), [1, 4, 16, 16]);
  assert.deepEqual(oku('2x4x(1x240) N2XH'), [2, 4, 240]);
});
