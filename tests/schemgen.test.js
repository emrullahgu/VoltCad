// SEMAURET (E20): devre / motor listesinden şema sayfası üretimi — kural tablosu, sütun doluluğu, eşli kesinti noktaları,
// çapraz referans, tek geri alma, kilitli sayfa, kalıcılık (src/schemgen.js, src/schemgen-macros.js, src/ext/schemgen.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CadDocument } from '../src/document.js';
import { registry, setHost } from '../src/ext-api.js';
import { SCHEM_SYMBOLS, SCHEM_AUX_SYMBOLS, SYMBOLS, ensureSymbolBlock } from '../src/symbols.js';
import { FN_KINDS, functionKind, collectFunctions } from '../src/devices.js';
import { getTag, DT_TAG } from '../src/devtag.js';
import { buildSchemNet, netFindings } from '../src/schemnet.js';
import { crossrefFindings } from '../src/crossref.js';
import { parseVmac, serializeVmac, designationClashes } from '../src/macros.js';
import { examplePanel } from '../src/panel.js';
import {
  generate, planGeneration, applyGeneration, matchRule, resolveMacro, normalizeCircuit, normalizeSettings, normalizeRules, normalizeState,
  circuitsFromPanels, fillPages, macroSpan, scanGenerated, setPageLock, breakPairs, pageHash, parseMarker, busName, previewRows,
  interruptSide, DEFAULT_RULES, PAGE,
} from '../src/schemgen.js';
import { builtinMacros, BUS } from '../src/schemgen-macros.js';
import * as X from '../src/ext/schemgen.js';
import '../src/ext/refdes.js'; // sayfa kayıtlarının .vcad kancası (uygulamada otomatik yüklenir)

/** Kabul örneği: 6 motor (MCC-1) */
const SIX = [
  { panel: 'MCC-1', no: '1', name: 'Pompa 1', load: 'motor', pKw: 5.5 },
  { panel: 'MCC-1', no: '2', name: 'Pompa 2', load: 'motor', pKw: 7.5 },
  { panel: 'MCC-1', no: '3', name: 'Fan', load: 'motor', pKw: 11 },
  { panel: 'MCC-1', no: '4', name: 'Kompresör', load: 'motor', pKw: 15 },
  { panel: 'MCC-1', no: '5', name: 'Karıştırıcı', load: 'motor', pKw: 2.2 },
  { panel: 'MCC-1', no: '6', name: 'Besleme pompası', load: 'motor', pKw: 30, vfd: true },
];
const pdOf = (md, L) => md.paperDoc(L);
const ents = (pd) => [...pd.items.values()].map((it) => it.e);
const dtsOn = (md, L) => new Set(ents(pdOf(md, L)).filter((e) => e.type === 'INSERT').map((e) => getTag(e, DT_TAG)).filter(Boolean));
const fixedPid = () => { let i = 0; return () => `sgt${++i}`; };

// ---------------------------------------------------------------- semboller ve türler

test('semboller: eksik IEC 60617 sembolleri ve yeni işlev türleri (açtırıcı, sürücü)', () => {
  for (const n of ['VC_KESICI_KUTUP', 'VC_KONTAK_NO_GEC', 'VC_KONTAK_NC_GEC', 'VC_FREKANS_DONUSTURUCU']) {
    const s = SCHEM_SYMBOLS.find((x) => x.name === n);
    assert.ok(s, n);
    assert.ok(SYMBOLS.includes(s), `${n} sembol paletinde`);
    assert.ok(FN_KINDS[s.fn]);
  }
  const trip = SCHEM_AUX_SYMBOLS.find((x) => x.name === 'VC_KORUMA_TETIK');
  assert.ok(trip && SYMBOLS.includes(trip) && !SCHEM_SYMBOLS.includes(trip));
  assert.deepEqual(trip.pins, []);
  assert.equal(FN_KINDS.trip.main, true); assert.deepEqual(FN_KINDS.trip.pins, []);
  assert.equal(FN_KINDS.drive.main, true); assert.equal(FN_KINDS.drive.contact, undefined);
  assert.equal(functionKind({ type: 'INSERT', name: 'VC_KORUMA_TETIK' }), 'trip');
  assert.equal(functionKind({ type: 'INSERT', name: 'VC_FREKANS_DONUSTURUCU' }), 'drive');
  assert.equal(functionKind({ type: 'INSERT', name: 'VC_KESICI_KUTUP' }), 'power');
  // sürücü uçları: giriş L1 L2 L3 üstte, çıkış U V W altta
  const v = SCHEM_SYMBOLS.find((x) => x.name === 'VC_FREKANS_DONUSTURUCU');
  assert.deepEqual(v.pins.map((p) => p.n), ['L1', 'L2', 'L3', 'U', 'V', 'W']);
  // açtırıcının ucu yoktur: schemnet "uç geometrisi bilinmiyor" demez
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_KORUMA_TETIK');
  doc.addEntities('t', [{ type: 'INSERT', layer: 'E-KUMANDA', name: 'VC_KORUMA_TETIK', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 10, yScale: 10, attribs: [] }]);
  assert.equal(buildSchemNet(doc).noGeom.length, 0);
});

// ---------------------------------------------------------------- yerleşik makrolar

test('yerleşik makrolar: yer tutucular, baraya inen bağlantı noktaları, sütun genişliği, .vmac gidiş-dönüşü', () => {
  const M = builtinMacros();
  assert.deepEqual(Object.keys(M), ['dol', 'yd', 'vfd', 'feeder']);
  const phs = (m) => m.devices.map((d) => `${d.ph}:${d.kind}`).sort();
  assert.deepEqual(phs(M.dol), ['{=-F?}:trip', '{=-M?}:motor', '{=-Q?}:coil', '{=-S?:2}:pbno', '{=-S?}:pbnc'].sort());
  assert.ok(phs(M.yd).includes('{=-K?}:coil') && phs(M.yd).includes('{=-Q?:3}:coil'));
  assert.ok(phs(M.vfd).includes('{=-T?}:drive'));
  // bağlantı noktaları bara yüksekliklerinde ve bara adlarıyla
  const top = (m) => m.connections.filter((c) => c.y <= 0 && c.y >= BUS.PE).map((c) => `${c.x}@${c.y}:${c.pot}`);
  assert.deepEqual(top(M.dol), ['10@0:L1', '56@0:L1', '17@-5:L2', '24@-10:L3', '76@-15:N']);
  assert.deepEqual(top(M.feeder).slice(-2), ['30@-15:N', '36@-20:PE']);
  assert.deepEqual(Object.fromEntries(Object.entries(M).map(([k, m]) => [k, macroSpan(m).span])), { dol: 2, yd: 3, vfd: 2, feeder: 1 });
  for (const m of Object.values(M)) {
    const back = parseVmac(serializeVmac(m));
    assert.equal(back.entities.length, m.entities.length);
    assert.equal(back.source.includes('kurgusal'), true);
  }
});

// ---------------------------------------------------------------- kural tablosu

test('kural tablosu: yük türü + güç → DOL / Y-Δ / sürücü / besleme; elle seçim; kütüphane makrosu', () => {
  const st = (c) => matchRule(normalizeCircuit({ key: 'k', ...c }))?.start;
  assert.equal(st({ load: 'motor', pKw: 2.2 }), 'dol');
  assert.equal(st({ load: 'motor', pKw: 4 }), 'dol', 'eşik dahil');
  assert.equal(st({ load: 'pompa', pKw: 4.01 }), 'yd');
  assert.equal(st({ load: 'fan', pKw: 45 }), 'yd');
  assert.equal(st({ load: 'motor', pKw: 55 }), 'vfd');
  assert.equal(st({ load: 'motor', pKw: 3, vfd: true }), 'vfd');
  assert.equal(st({ load: 'motor', pKw: null }), 'feeder', 'gücü bilinmeyen motor eşik kuralına uymaz');
  assert.equal(st({ load: 'aydinlatma', pKw: 1 }), 'feeder');
  assert.equal(normalizeCircuit({ key: 'x', load: 'Pompa motoru' }).load, 'motor');
  // elle seçim kuralı aşar
  const M = builtinMacros();
  assert.equal(resolveMacro(normalizeCircuit({ key: 'a', load: 'motor', pKw: 2, start: 'yd' })).macro, M.yd);
  assert.equal(resolveMacro(normalizeCircuit({ key: 'a', load: 'motor', pKw: 2, start: 'skip' })).start, 'skip');
  // kütüphanedeki makro adıyla (jenerik DOL .vmac)
  const gen = parseVmac(readFileSync(new URL('../data/macros/generic/dol-yolverme.vmac', import.meta.url), 'utf8'));
  const rules = normalizeRules([{ when: { load: ['motor'] }, start: 'dol', macro: gen.name }]);
  const r = resolveMacro(normalizeCircuit({ key: 'a', load: 'motor', pKw: 1 }), rules, [gen]);
  assert.equal(r.macro, gen); assert.equal(r.source, 'library');
  const r2 = resolveMacro(normalizeCircuit({ key: 'a', load: 'motor', pKw: 1 }), normalizeRules([{ start: 'dol', macro: 'YOK BÖYLE' }]), []);
  assert.equal(r2.macro, M.dol); assert.match(r2.warning, /kütüphanede yok/);
  // bozuk kurallar atılır
  assert.equal(normalizeRules([null, { when: {} }, { start: 'dol', when: { pMax: '4,5' } }]).length, 1);
  assert.equal(normalizeRules([{ start: 'dol', when: { pMax: '4,5' } }])[0].when.pMax, 4.5);
  // önizleme
  const rows = previewRows(SIX);
  assert.deepEqual(rows.map((x) => x.start), ['yd', 'yd', 'yd', 'yd', 'dol', 'vfd']);
  assert.deepEqual(rows.map((x) => x.span), [3, 3, 3, 3, 2, 2]);
});

test('sütun doluluğu: sıra korunur, sığmayan yeni sayfaya geçer, grup değişince yeni sayfa', () => {
  const its = [3, 3, 3, 3, 2, 2].map((span, i) => ({ span, group: 'A', i }));
  const pages = fillPages(its, 8);
  assert.deepEqual(pages.map((p) => p.items.map((x) => x.i)), [[0, 1], [2, 3, 4], [5]]);
  assert.deepEqual(pages[1].items.map((x) => x.col), [1, 4, 7]);
  const g = fillPages([{ span: 1, group: 'A' }, { span: 1, group: 'B' }, { span: 9, group: 'B' }], 8);
  assert.equal(g.length, 3);
  assert.equal(g[2].used, 8, 'sütun sayısından geniş makro tüm sayfayı kaplar');
});

// ---------------------------------------------------------------- kabul: 6 motor → 3 sayfa

test('kabul: 6 motorlu örnekten 3 sayfa, kesinti noktaları eşli, CAPRAZREF bulgusu yok, tek geri alma', () => {
  const md = new CadDocument();
  const r = generate(md, { circuits: SIX }, { pid: fixedPid() });
  assert.equal(r.pages.length, 3);
  assert.deepEqual(r.pages.map((p) => p.circuits.length), [2, 3, 1]);
  assert.deepEqual(md.layouts.map((L) => L.name), ['SEMA-1', 'SEMA-2', 'SEMA-3']);
  assert.deepEqual(r.warnings, []);
  // sayfa kayıtları: ızgara ve sayfa no
  assert.deepEqual(md.layouts.map((L) => md.vcRefdes.sheets[L.name].pageNo), ['1', '2', '3']);
  assert.deepEqual(md.vcRefdes.sheets['SEMA-1'].grid, { cols: 8, rows: 6, rect: [...PAGE.rect] });
  // eşli kesinti noktaları
  const pairs = breakPairs(md, md.layouts);
  assert.equal(pairs.length, 2);
  for (const p of pairs) { assert.ok(p.ok, `${p.from} → ${p.to}`); assert.deepEqual(p.names, ['L1', 'L2', 'L3', 'N', 'PE']); }
  // her sayfada sol ve sağ kenarda beşer kesinti noktası
  for (const L of md.layouts) {
    const sides = ents(pdOf(md, L)).map(interruptSide).filter(Boolean);
    assert.equal(sides.filter((s) => s === 'L').length, 5); assert.equal(sides.filter((s) => s === 'R').length, 5);
  }
  // çapraz referans: hiç bulgu yok (bilgi dahil); kontak görüntüleri üretildi
  assert.deepEqual(crossrefFindings(md).map((f) => `${f.code} ${f.message}`), []);
  assert.ok(r.crossref.images >= 10);
  // schemnet: açık uç, boşta tel, kısa devre yok
  const nf = netFindings(buildSchemNet(md)).filter((f) => f.severity !== 'info');
  assert.deepEqual(nf.map((f) => `${f.code} ${f.message}`), []);
  // DT'ler tekil ve sıralı
  assert.deepEqual(designationClashes(md), []);
  const all = new Set(md.layouts.flatMap((L) => [...dtsOn(md, L)]));
  for (const dt of ['-F1', '-F6', '-Q1', '-Q12', '-K4', '-T1', '-M6', '-S12', '-P1']) assert.ok(all.has(dt), dt);
  assert.ok(!all.has('-F7'));
  // VFD sayfası: sürücü ve motor bağlı
  const fns = collectFunctions(md, md.vcRefdes);
  assert.equal(fns.filter((f) => f.kind === 'drive').length, 1);
  // tek geri alma adımı: hepsi geri gelir
  assert.equal(md.undoStack.length, 1);
  md.undo();
  assert.equal(md.layouts.length, 0);
  assert.equal(md.vcSchemgen, undefined);
  assert.equal(md.vcRefdes, undefined);
  md.redo();
  assert.equal(md.layouts.length, 3);
  assert.equal(scanGenerated(md).length, 3);
  assert.deepEqual(crossrefFindings(md), []);
});

// ---------------------------------------------------------------- yeniden üretim ve kilitli sayfa

test('yeniden üretim: elle değiştirilen sayfa korunur, devreleri yinelenmez; öteki sayfalar yenilenir, DT\'ler korunur', () => {
  const md = new CadDocument();
  generate(md, { circuits: SIX }, { pid: fixedPid() });
  const [L1, L2, L3] = md.layouts;
  const dts1 = dtsOn(md, L1), dts3 = dtsOn(md, L3);
  // ikinci sayfaya elle not ekle
  const pd2 = pdOf(md, L2);
  pd2.addEntities('not', [{ type: 'TEXT', layer: '0', text: 'Saha notu', startPoint: { x: 200, y: 100, z: 0 }, textHeight: 3 }]);
  const n2 = pd2.items.size;
  const scan = scanGenerated(md);
  assert.deepEqual(scan.map((p) => p.reason), ['', 'elle', '']);
  // yeniden üret (devre eklendi): sayfa 2 aynen kalır
  const more = [...SIX, { panel: 'MCC-1', no: '7', name: 'Aydınlatma', load: 'aydinlatma', pKw: 1.2 }];
  const r = generate(md, { circuits: more }, { pid: fixedPid(), lead: md });
  assert.deepEqual(r.kept, ['SEMA-2']);
  assert.deepEqual(r.removed.sort(), ['SEMA-1', 'SEMA-3']);
  assert.ok(md.layouts.includes(L2), 'kilitli pafta nesnesi aynı');
  assert.equal(pdOf(md, L2).items.size, n2, 'kilitli sayfaya yalnız CREF metni değişebilir, nesne eklenmez');
  assert.ok(!md.layouts.includes(L1) && !md.layouts.includes(L3));
  const keys = r.pages.flatMap((p) => p.circuits);
  assert.deepEqual(keys.sort(), ['MCC-1/1', 'MCC-1/2', 'MCC-1/6', 'MCC-1/7']);
  // sayfa no kilitli sayfayla çakışmaz
  assert.ok(!r.pages.some((p) => p.pageNo === '2'));
  // aynı devre aynı makroyla → aynı DT
  const newDts = new Set(md.layouts.filter((L) => L !== L2).flatMap((L) => [...dtsOn(md, L)]));
  for (const dt of [...dts1, ...dts3]) assert.ok(newDts.has(dt), `${dt} korunmalı`);
  assert.deepEqual(designationClashes(md), []);
  assert.deepEqual(crossrefFindings(md).map((f) => f.code), []);
  // geri al: önceki üç sayfa (aynı nesneler) geri gelir
  md.undo();
  assert.deepEqual(md.layouts, [L1, L2, L3]);
  assert.equal(scanGenerated(md).find((p) => p.L === L2).reason, 'elle');
});

test('SEMAKILIT: açık kilit yeniden üretimde korur; kilit açılınca sayfa yenilenir; kilit geri alınabilir', () => {
  const md = new CadDocument();
  generate(md, { circuits: SIX }, { pid: fixedPid() });
  const L1 = md.layouts[0];
  assert.equal(setPageLock(md, L1, true), true);
  assert.equal(setPageLock(md, L1, true), false, 'zaten kilitli');
  const frame = ents(pdOf(md, L1)).find((e) => parseMarker(e._sg)?.locked);
  assert.ok(frame, 'antet çerçevesinde kilit işareti');
  assert.equal(scanGenerated(md)[0].reason, 'kilit');
  // içerik özeti kilit işaretinden etkilenmez
  assert.equal(pageHash(pdOf(md, L1)), md.vcSchemgen.pages[0].hash);
  const r = generate(md, { circuits: SIX }, { pid: fixedPid(), lead: md });
  assert.deepEqual(r.kept, ['SEMA-1']);
  assert.equal(r.pages.length, 2);
  assert.deepEqual(r.pages.flatMap((p) => p.circuits), ['MCC-1/3', 'MCC-1/4', 'MCC-1/5', 'MCC-1/6']);
  assert.deepEqual(crossrefFindings(md).map((f) => f.code), []);
  assert.ok(breakPairs(md, md.layouts).every((p) => p.ok));
  // kilidi aç → yeniden üretimde yenilenir
  assert.equal(setPageLock(md, L1, false), true);
  const r2 = generate(md, { circuits: SIX }, { pid: fixedPid(), lead: md });
  assert.deepEqual(r2.kept, []);
  assert.equal(r2.pages.length, 3);
  // kilit işlemi kendi belgesinde geri alınır
  const md2 = new CadDocument();
  generate(md2, { circuits: SIX.slice(0, 2) }, { pid: fixedPid() });
  const P = md2.layouts[0];
  setPageLock(md2, P, true);
  assert.equal(scanGenerated(md2)[0].reason, 'kilit');
  pdOf(md2, P).undo();
  assert.equal(scanGenerated(md2)[0].reason, '');
});

// ---------------------------------------------------------------- kalıcılık

test('kalıcılık: .vcad gidiş-dönüşü kilitsiz kalır; DXF benzeri (kayıtsız) yüklemede sayfalar işaretlerden tanınır', () => {
  const md = new CadDocument();
  generate(md, { circuits: SIX }, { pid: fixedPid() });
  const nat = JSON.parse(JSON.stringify(md.toNative()));
  assert.ok(nat.docExt.schemgen, 'docExt.schemgen yazıldı');
  const back = new CadDocument();
  back.loadNative(nat, 'x.vcad');
  assert.equal(back.vcSchemgen.pages.length, 3);
  assert.deepEqual(scanGenerated(back).map((p) => p.reason), ['', '', ''], 'özet .vcad gidiş-dönüşünde kararlı');
  assert.deepEqual(crossrefFindings(back), []);
  // DXF benzeri: kayıt yok, pafta işareti yok — nesne işaretleri (XDATA) kalır
  delete back.vcSchemgen;
  for (const L of back.layouts) delete L._vcSchem;
  const sc = scanGenerated(back);
  assert.equal(sc.length, 3);
  assert.deepEqual(sc.map((p) => p.circuits.length), [2, 3, 1]);
  assert.deepEqual(sc.map((p) => p.locked), [false, false, false]);
  // işaretsiz (kullanıcı) nesnesi olan sayfa kilitli sayılır
  pdOf(back, back.layouts[2]).addEntities('el', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 1, z: 0 } }]);
  assert.equal(scanGenerated(back)[2].reason, 'elle');
  const r = generate(back, { circuits: SIX }, { pid: fixedPid(), lead: back });
  assert.deepEqual(r.kept, ['SEMA-3']);
  assert.deepEqual(r.pages.flatMap((p) => p.circuits).length, 5);
  // durum doğrulama
  assert.deepEqual(normalizeState({ pages: [{ pid: 'kötü pid!' }, { pid: 'ok', circuits: [{ key: 'a', dts: { '{=-Q?}': '-Q1', bad: 'x' } }] }] }).pages.map((p) => [p.pid, Object.keys(p.circuits[0].dts)]), [['ok', ['{=-Q?}']]]);
  assert.deepEqual(parseMarker('sg1:MCC-1/2'), { pid: 'sg1', locked: false, key: 'MCC-1/2' });
  assert.equal(parseMarker('a b'), null);
});

// ---------------------------------------------------------------- pano projesi ve gruplar

test('pano projesinden devreler; her pano ayrı bara zinciri (adlarda pano kodu); ayarlar', () => {
  const a = examplePanel(); a.name = 'TP-1';
  const b = examplePanel(); b.name = 'TP-2';
  b.circuits = [{ no: '1', desc: 'Pompa', kind: 'motor', P: 7.5, In: 15 }, { no: '2', desc: 'Pompa yedek', P: 2.2 }];
  const cs = circuitsFromPanels([a, b], { overrides: { 'TP-1/3': { start: 'skip' } } });
  assert.equal(cs.length, 6);
  assert.deepEqual(cs.map((c) => c.load), ['aydinlatma', 'priz', 'diger', 'motor', 'motor', 'motor']);
  assert.equal(cs.find((c) => c.key === 'TP-1/3').start, 'skip');
  assert.equal(circuitsFromPanels([a, b], { only: ['TP-2'] }).length, 2);
  const md = new CadDocument();
  const r = generate(md, { circuits: cs }, { pid: fixedPid() });
  assert.deepEqual(r.skipped.map((s) => s.c.key), ['TP-1/3']);
  assert.deepEqual(r.pages.map((p) => p.group), ['TP-1', 'TP-2']);
  const names = (L) => [...new Set(ents(pdOf(md, L)).filter((e) => interruptSide(e)).map((e) => getTag(e, 'KESINTI')))].sort();
  assert.deepEqual(names(md.layouts[0]), ['L1-TP1', 'L2-TP1', 'L3-TP1', 'N-TP1', 'PE-TP1']);
  assert.deepEqual(names(md.layouts[1]), ['L1-TP2', 'L2-TP2', 'L3-TP2', 'N-TP2', 'PE-TP2']);
  assert.deepEqual(crossrefFindings(md).map((f) => f.code), []);
  assert.equal(busName('L1', 'TP-1', false), 'L1');
  // tek zincir (byPanel kapalı) ve besleme devreleri kapalı
  const md2 = new CadDocument();
  const r2 = generate(md2, { circuits: cs, settings: { byPanel: false, feeders: false, prefix: 'KUM', startPage: 10 } }, { pid: fixedPid() });
  assert.deepEqual(r2.pages.map((p) => p.name), ['KUM10']);
  assert.equal(r2.pages[0].circuits.length, 3);
  assert.equal(md2.vcSchemgen.settings.prefix, 'KUM');
  // ayar doğrulama
  const s = normalizeSettings({ prefix: 'A/B<', startPage: -3, fn: '=KUM', loc: 'yanlış', overrides: { x: { start: 'yd', vfd: 'evet' }, y: { start: 'bilinmeyen' } } });
  assert.equal(s.prefix, 'AB'); assert.equal(s.startPage, 1); assert.equal(s.fn, '=KUM'); assert.equal(s.loc, '');
  assert.deepEqual(s.overrides, { x: { start: 'yd' } });
});

test('plan uygulanmadan önce belge değişmez; işlev yapısı (=) sayfa kaydına yazılır', () => {
  const md = new CadDocument();
  const plan = planGeneration(md, { circuits: SIX.slice(0, 1), settings: { fn: '=KUM' } }, { pid: fixedPid() });
  assert.equal(md.layouts.length, 0);
  assert.equal(md.undoStack.length, 0);
  applyGeneration(md, plan);
  assert.equal(md.vcRefdes.sheets['SEMA-1'].fn, '=KUM');
  assert.deepEqual(crossrefFindings(md).map((f) => f.code), []);
  assert.deepEqual(DEFAULT_RULES.map((r) => r.start), ['vfd', 'dol', 'yd', 'vfd', 'feeder']);
});

// ---------------------------------------------------------------- eklenti

function host(md, panels = []) {
  const app = { inLayout: false, layoutIndex: -1, setLayout(i) { this.inLayout = i >= 0; this.layoutIndex = i; }, renderLayoutTabs() {} };
  const H = {
    app, modelDoc: md, get doc() { return app.inLayout ? md.paperDoc(md.layouts[app.layoutIndex]) : md; },
    editor: { sel: new Set() }, renderer: { request() {} }, toast() {}, project: () => ({ list: panels }),
  };
  setHost(H);
  return H;
}

test('eklenti: komutlar, kalıcılık kancası, XDATA alanı; SEMAURET ve SEMAKILIT arayüzsüz', () => {
  for (const c of ['SCHEMGEN', 'SEMAURET', 'SEMAOLUSTUR', 'SCHEMLOCK', 'SEMAKILIT']) assert.ok(registry.commands[c], c);
  assert.ok(registry.actions.schemgen && registry.actions.schemlock);
  assert.ok(registry.nativeHooks.some((k) => k.key === 'schemgen'));
  const xf = registry.xdataFields.find((f) => f.key === 'schemgen');
  const e = {}; xf.set(e, 'sg1:TP-1/4'); assert.equal(e._sg, 'sg1:TP-1/4'); xf.set(e, 'kötü değer'); assert.equal(e._sg, 'sg1:TP-1/4');
  const md = new CadDocument();
  const pn = examplePanel(); pn.name = 'TP-1';
  const H = host(md, [pn]);
  const r = X.runGenerate({}, H);
  assert.equal(r.pages.length, 1);
  assert.match(r.text, /1 sayfa \(4 devre\)/);
  assert.match(r.text, /çapraz referans temiz/);
  // etkin pafta yenilenecekse Model'e geçilir; kilitli sayfadan çalıştırınca öncü adım o paftadadır
  H.app.setLayout(0);
  const r2 = X.runGenerate({}, H);
  assert.equal(H.app.inLayout, false);
  assert.equal(r2.lead, md);
  H.app.setLayout(0);
  assert.equal(X.toggleLock(true, H), true);
  const pd = H.doc;
  const r3 = X.runGenerate({}, H);
  assert.deepEqual(r3.kept, [md.layouts[0].name]);
  assert.equal(r3.lead, pd);
  assert.throws(() => X.runGenerate({ circuits: [] }, host(new CadDocument(), [])), /devre yok/);
});

test('SEMAKILIT: bir sayfanın kilidini geri almak öteki sayfanın sonradan konan kilidini bozmaz', () => {
  const md = new CadDocument();
  generate(md, { circuits: SIX }, { pid: fixedPid() });
  const [A, B] = md.layouts, lock = () => md.vcSchemgen.pages.map((p) => p.locked);
  setPageLock(md, A, true); setPageLock(md, B, true);
  pdOf(md, A).undo();
  assert.deepEqual(lock(), [false, true, false]);
  pdOf(md, A).redo();
  assert.deepEqual(lock(), [true, true, false]);
});
